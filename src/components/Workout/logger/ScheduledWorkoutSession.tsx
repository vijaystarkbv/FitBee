import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../../services/supabaseClient';
import { clock } from '../../../services/clock';
import {
  UserWorkoutExercise,
  WorkoutTemplateDay,
} from '../../../types/database.types';
import {
  buildInitialSessionSets,
  fetchExerciseBenchmarks,
} from '../../../services/workoutHistoryService';
import { classifyExerciseMode } from '../../../services/workoutModeClassifier';
import {
  ExerciseBenchmark,
  SessionExercise,
  SessionSet,
  WorkoutFinishPayload,
  WorkoutPersistenceAdapter,
} from './workoutLogger.types';
import { WorkoutFocusSession } from './WorkoutFocusSession';

export interface SavedSetSnapshot {
  id?: string;
  setNumber: number;
  weight: number;
  reps: number;
  timeSeconds: number;
  isCompleted: boolean;
}

interface ScheduledWorkoutSessionProps {
  templateId: string;
  templateName: string;
  selectedDay: WorkoutTemplateDay | null;
  exercises: UserWorkoutExercise[];
  isCurrentDayWorkout: boolean;
  initialWorkoutLogId: string | null;
  initialStartTime: Date | null;
  initialSavedSetsMap: Record<string, SavedSetSnapshot[]>;
  onOpenDayList: () => void;
  onClose: () => void;
}

export const ScheduledWorkoutSession: React.FC<ScheduledWorkoutSessionProps> = ({
  templateId,
  templateName,
  selectedDay,
  exercises,
  isCurrentDayWorkout,
  initialWorkoutLogId,
  initialStartTime,
  initialSavedSetsMap,
  onOpenDayList,
  onClose,
}) => {
  const workoutLogIdRef = useRef<string | null>(initialWorkoutLogId);
  const creatingLogPromiseRef = useRef<Promise<string | null> | null>(null);
  const startedAtMsRef = useRef<number>(
    initialStartTime ? initialStartTime.getTime() : clock.now().getTime()
  );

  const [loadingBenchmarks, setLoadingBenchmarks] = useState<boolean>(true);
  const [benchmarks, setBenchmarks] = useState<Record<string, ExerciseBenchmark>>({});
  const [sessionExercises, setSessionExercises] = useState<SessionExercise[]>([]);

  useEffect(() => {
    workoutLogIdRef.current = initialWorkoutLogId;
    creatingLogPromiseRef.current = null;
    startedAtMsRef.current = initialStartTime ? initialStartTime.getTime() : clock.now().getTime();
  }, [initialWorkoutLogId, initialStartTime, selectedDay?.id]);

  // Batch fetch historical benchmarks + merge saved today sets + prefill cleanly
  useEffect(() => {
    let cancelled = false;

    const hydrateSession = async () => {
      setLoadingBenchmarks(true);
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const exIds = exercises
          .map((item) => item.exercise_id || item.exercise?.id)
          .filter(Boolean) as string[];

        const bmMap = session?.user
          ? await fetchExerciseBenchmarks(session.user.id, exIds, initialWorkoutLogId)
          : {};

        if (cancelled) return;

        const built: SessionExercise[] = exercises
          .filter((item) => Boolean(item.exercise))
          .map((item) => {
            const master = item.exercise!;
            const exId = item.exercise_id || master.id;
            const trackingType = master.tracking_type === 'timer' ? 'timer' : 'reps';
            const mode = classifyExerciseMode(master);

            const savedRaw = initialSavedSetsMap[exId] || [];
            const savedTodaySets: SessionSet[] = savedRaw.map((s) => ({
              localId: `${exId}-set-${s.setNumber}`,
              dbId: s.id,
              setNumber: s.setNumber,
              weightKg: s.weight ?? 0,
              reps: trackingType === 'timer' ? null : s.reps ?? 10,
              durationSeconds: trackingType === 'timer' ? s.timeSeconds ?? 60 : null,
              targetReps: trackingType === 'timer' ? null : item.target_reps || 10,
              targetDurationSeconds:
                trackingType === 'timer' ? item.target_time_seconds || 60 : null,
              completed: Boolean(s.isCompleted),
              isPrefilled: false,
            }));

            const targetSets = Math.max(1, item.target_sets || 3);
            const targetReps = item.target_reps || 10;
            const targetTimeSec = item.target_time_seconds || 60;
            const defaultWeight = item.default_weight_kg || 0;

            return {
              exerciseId: exId,
              master,
              mode,
              muscleGroupLabel:
                master.primary_muscles?.[0] || master.exercise_category || 'General',
              restSeconds: (item as any).rest_seconds || 60,
              defaultWeightKg: defaultWeight,
              sets: buildInitialSessionSets({
                exerciseId: exId,
                trackingType,
                targetSets,
                targetReps,
                targetDurationSeconds: targetTimeSec,
                defaultWeightKg: defaultWeight,
                savedTodaySets,
                benchmark: bmMap[exId],
              }),
            };
          });

        setBenchmarks(bmMap);
        setSessionExercises(built);
      } catch (err) {
        console.error('Error hydrating workout session:', err);
      } finally {
        if (!cancelled) setLoadingBenchmarks(false);
      }
    };

    hydrateSession();
    return () => {
      cancelled = true;
    };
  }, [exercises, initialWorkoutLogId, initialSavedSetsMap, selectedDay?.id]);

  // Lazy shared workout_logs creator guarded by single-flight Promise ref
  const ensureWorkoutLogId = useCallback(async (): Promise<string | null> => {
    if (workoutLogIdRef.current) return workoutLogIdRef.current;
    if (creatingLogPromiseRef.current) return creatingLogPromiseRef.current;

    const promise = (async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session?.user) return null;
        const logStart = initialStartTime || new Date(startedAtMsRef.current);
        startedAtMsRef.current = logStart.getTime();

        const { data: newLog, error } = await supabase
          .from('workout_logs')
          .insert({
            user_id: session.user.id,
            template_id: templateId,
            template_day_id: selectedDay?.id || null,
            template_name: templateName || 'Workout Routine',
            day_name: selectedDay?.day_name || selectedDay?.name || 'Training Day',
            start_time: logStart.toISOString(),
            status: 'in_progress',
          })
          .select('id')
          .single();

        if (error) {
          console.error('Error creating workout log:', error);
          return null;
        }
        workoutLogIdRef.current = newLog.id;
        return newLog.id as string;
      } finally {
        creatingLogPromiseRef.current = null;
      }
    })();

    creatingLogPromiseRef.current = promise;
    return promise;
  }, [clock, initialStartTime, selectedDay, templateId, templateName]);

  const adapter: WorkoutPersistenceAdapter = useMemo(
    () => ({
      readOnly: !isCurrentDayWorkout,
      sessionTitle: selectedDay?.day_name || selectedDay?.name || 'Training Day',
      sessionSubtitle: templateName || 'Workout Routine',
      badgeText: isCurrentDayWorkout ? 'Active Session' : 'Routine Preview (View Only)',
      finishButtonLabel: 'Finish Workout',
      initialStartedAtMs: startedAtMsRef.current,
      hasLoggedData: Boolean(workoutLogIdRef.current),

      onToggleSetComplete: async (exercise, updatedSet) => {
        const isTimer = exercise.master.tracking_type === 'timer';
        const exName =
          exercise.master.exercise_name || exercise.master.name || 'Exercise';

        if (!updatedSet.completed) {
          if (updatedSet.dbId) {
            const { error } = await supabase
              .from('workout_log_sets')
              .delete()
              .eq('id', updatedSet.dbId);
            if (error) {
              console.error('Error deleting unchecked set:', error);
              return { error: error.message };
            }
          }
          return { dbId: undefined };
        }

        const logId = await ensureWorkoutLogId();
        if (!logId) {
          return { error: 'Could not initialize workout log' };
        }

        if (updatedSet.dbId) {
          const { error } = await supabase
            .from('workout_log_sets')
            .update({
              set_number: updatedSet.setNumber,
              weight_kg: updatedSet.weightKg,
              reps_completed: isTimer ? null : updatedSet.reps ?? 0,
              duration_seconds: isTimer ? updatedSet.durationSeconds ?? 60 : null,
            })
            .eq('id', updatedSet.dbId);
          if (error) {
            console.error('Error updating completed set:', error);
            return { error: error.message };
          }
          return { dbId: updatedSet.dbId };
        }

        const { data, error } = await supabase
          .from('workout_log_sets')
          .insert({
            workout_log_id: logId,
            exercise_id: exercise.exerciseId,
            exercise_name: exName,
            set_number: updatedSet.setNumber,
            weight_kg: updatedSet.weightKg,
            reps_completed: isTimer ? null : updatedSet.reps ?? 0,
            duration_seconds: isTimer ? updatedSet.durationSeconds ?? 60 : null,
          })
          .select('id')
          .single();

        if (error) {
          console.error('Error inserting completed set:', error);
          return { error: error.message };
        }
        return { dbId: data?.id };
      },

      onUpdateCompletedSet: async (exercise, updatedSet) => {
        if (!updatedSet.dbId) return;
        const isTimer = exercise.master.tracking_type === 'timer';
        const { error } = await supabase
          .from('workout_log_sets')
          .update({
            weight_kg: updatedSet.weightKg,
            reps_completed: isTimer ? null : updatedSet.reps ?? 0,
            duration_seconds: isTimer ? updatedSet.durationSeconds ?? 60 : null,
          })
          .eq('id', updatedSet.dbId);
        if (error) console.error('Failed to sync completed set edit:', error);
      },

      onDeleteSet: async (_exercise, deletedSet, renumberedRemainingSets) => {
        if (deletedSet.dbId) {
          await supabase.from('workout_log_sets').delete().eq('id', deletedSet.dbId);
        }
        const updates = renumberedRemainingSets.filter((s) => Boolean(s.dbId));
        if (updates.length > 0) {
          await Promise.all(
            updates.map((s) =>
              supabase
                .from('workout_log_sets')
                .update({ set_number: s.setNumber })
                .eq('id', s.dbId!)
            )
          );
        }
      },

      onResetFirstSet: async (_exercise, deletedSet) => {
        if (deletedSet.dbId) {
          await supabase.from('workout_log_sets').delete().eq('id', deletedSet.dbId);
        }
      },

      onFinishSession: async (summary: WorkoutFinishPayload) => {
        const activeId = workoutLogIdRef.current || (await ensureWorkoutLogId());
        if (activeId) {
          const endNow = clock.now();
          await supabase
            .from('workout_logs')
            .update({
              end_time: endNow.toISOString(),
              status: 'completed',
              duration_seconds: summary.elapsedSeconds,
            })
            .eq('id', activeId);
        }
        onClose();
      },

      onQuitSession: async (action, summary) => {
        if (!isCurrentDayWorkout) {
          onOpenDayList();
          return;
        }
        const activeId = workoutLogIdRef.current;
        if (activeId && (action === 'discard' || summary.completedSetsCount === 0)) {
          try {
            await supabase
              .from('workout_log_sets')
              .delete()
              .eq('workout_log_id', activeId);
            await supabase.from('workout_logs').delete().eq('id', activeId);
          } catch (err) {
            console.error('Failed to discard workout log:', err);
          }
        } else if (action === 'save_exit' && activeId && summary.completedSetsCount > 0) {
          try {
            const endNow = clock.now();
            await supabase
              .from('workout_logs')
              .update({
                end_time: endNow.toISOString(),
                status: 'completed',
                duration_seconds: summary.elapsedSeconds,
              })
              .eq('id', activeId);
          } catch (err) {
            console.error('Failed to save workout on exit:', err);
          }
        }
        onClose();
      },
    }),
    [
      ensureWorkoutLogId,
      isCurrentDayWorkout,
      onClose,
      onOpenDayList,
      selectedDay,
      templateName,
    ]
  );

  if (loadingBenchmarks) {
    return (
      <div className="fb-page-container" style={{ textAlign: 'center', padding: 60 }}>
        <p style={{ color: 'var(--fb-text-secondary)' }}>Loading workout history & sets...</p>
      </div>
    );
  }

  return (
    <div className="fb-page-container fitbee-page-enter">
      <WorkoutFocusSession
        key={`${selectedDay?.id || 'day'}-${isCurrentDayWorkout}`}
        initialExercises={sessionExercises}
        benchmarks={benchmarks}
        adapter={adapter}
        onBackOverride={!isCurrentDayWorkout ? onOpenDayList : undefined}
        headerActions={
          <button
            type="button"
            className="fb-logger-icon-btn"
            onClick={onOpenDayList}
            title="View all days in this workout plan"
          >
            All Days
          </button>
        }
      />
    </div>
  );
};
