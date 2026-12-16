import React, { useMemo, useRef, useState } from 'react';
import { supabase } from '../../services/supabaseClient';
import { MasterExercise } from '../../types/database.types';
import { ExerciseLibraryFlow } from './ExerciseLibrary/ExerciseLibraryFlow';
import {
  buildInitialSessionSets,
  fetchExerciseBenchmarks,
  saveExtraWorkoutSession,
} from '../../services/workoutHistoryService';
import { classifyExerciseMode } from '../../services/workoutModeClassifier';
import { useClock } from '../../hooks/useClock';
import {
  ExerciseBenchmark,
  SessionExercise,
  WorkoutFinishPayload,
  WorkoutPersistenceAdapter,
} from './logger/workoutLogger.types';
import { WorkoutFocusSession } from './logger/WorkoutFocusSession';
import './ExerciseLibrary/exerciseLibrary.css';

interface ExtraWorkoutFlowProps {
  onBack: () => void;
  onComplete: () => void;
}

export const ExtraWorkoutFlow: React.FC<ExtraWorkoutFlowProps> = ({ onBack, onComplete }) => {
  const { now } = useClock();

  const [step, setStep] = useState<'select' | 'perform'>('select');
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [sessionExercises, setSessionExercises] = useState<SessionExercise[]>([]);
  const [benchmarks, setBenchmarks] = useState<Record<string, ExerciseBenchmark>>({});
  const [loading, setLoading] = useState<boolean>(false);
  const [notes, setNotes] = useState<string>('');
  const startedAtMsRef = useRef<number>(Date.now());

  const handleExercisesSelected = async (names: string[]) => {
    const uniqueNames = Array.from(new Set(names.filter(Boolean)));
    if (uniqueNames.length === 0) return;

    setLoading(true);
    try {
      const [{ data, error }, { data: authData }] = await Promise.all([
        supabase.from('master_exercises').select('*').in('exercise_name', uniqueNames),
        supabase.auth.getSession(),
      ]);

      if (error) throw error;

      const exerciseMap = new Map<string, MasterExercise>();
      (data || []).forEach((ex: MasterExercise) => {
        const key = (ex.exercise_name || ex.name || '').trim().toLowerCase();
        if (key && !exerciseMap.has(key)) {
          exerciseMap.set(key, ex);
        }
      });

      const matchedMasters: MasterExercise[] = [];
      const validNames: string[] = [];

      uniqueNames.forEach((name) => {
        const ex = exerciseMap.get(name.trim().toLowerCase());
        if (ex) {
          matchedMasters.push(ex);
          validNames.push(ex.exercise_name || name);
        }
      });

      const userId = authData?.session?.user?.id;
      const bmMap = userId
        ? await fetchExerciseBenchmarks(
            userId,
            matchedMasters.map((m) => m.id)
          )
        : {};

      const mappedSession: SessionExercise[] = matchedMasters.map((ex) => {
        const mode = classifyExerciseMode(ex);
        const trackingType = ex.tracking_type === 'timer' ? 'timer' : 'reps';
        const bm = bmMap[ex.id];
        return {
          exerciseId: ex.id,
          master: ex,
          mode,
          muscleGroupLabel: ex.primary_muscles?.[0] || ex.exercise_category || 'General',
          restSeconds: 60,
          defaultWeightKg: 0,
          sets: buildInitialSessionSets({
            exerciseId: ex.id,
            trackingType,
            targetSets: 3,
            targetReps: 10,
            targetDurationSeconds: 60,
            defaultWeightKg: 0,
            benchmark: bm,
          }),
        };
      });

      startedAtMsRef.current = Date.now();
      setSelectedNames(validNames);
      setBenchmarks(bmMap);
      setSessionExercises(mappedSession);
      setStep('perform');
    } catch (err) {
      console.error('Failed to load selected exercises for extra workout:', err);
      alert('Failed to load selected exercises. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const commitExtraSession = async (summary: WorkoutFinishPayload) => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user) throw new Error('Not authenticated');

    const allSetsToSave: Array<{
      exerciseId: string;
      exerciseName: string;
      setNumber: number;
      weightKg: number;
      repsCompleted: number | null;
      durationSeconds: number | null;
    }> = [];

    summary.exercises.forEach((ex) => {
      const isTimer = ex.master.tracking_type === 'timer';
      const exName = ex.master.exercise_name || ex.master.name || 'Exercise';
      let loggedSeq = 1;
      ex.sets.forEach((s) => {
        if (!s.completed) return;
        allSetsToSave.push({
          exerciseId: ex.exerciseId,
          exerciseName: exName,
          setNumber: loggedSeq++,
          weightKg: s.weightKg,
          repsCompleted: isTimer ? null : s.reps ?? 0,
          durationSeconds: isTimer ? s.durationSeconds ?? 60 : null,
        });
      });
    });

    await saveExtraWorkoutSession(
      session.user.id,
      now,
      summary.elapsedSeconds,
      notes.trim() || 'Extra workout completed',
      allSetsToSave
    );
    onComplete();
  };

  const adapter: WorkoutPersistenceAdapter = useMemo(
    () => ({
      readOnly: false,
      sessionTitle: 'One-Day Extra Workout',
      sessionSubtitle: `${sessionExercises.length} exercise${
        sessionExercises.length === 1 ? '' : 's'
      }`,
      badgeText: 'Extra Session',
      finishButtonLabel: 'Save Workout',
      allowOptionalNotes: true,
      notes,
      onNotesChange: setNotes,
      initialStartedAtMs: startedAtMsRef.current,
      onToggleSetComplete: async () => ({}),
      onFinishSession: async (summary) => {
        try {
          await commitExtraSession(summary);
        } catch (err) {
          console.error('Failed to save extra workout:', err);
          alert('Failed to save workout. Please try again.');
        }
      },
      onQuitSession: async (action, summary) => {
        if (action === 'save_exit' && summary.completedSetsCount > 0) {
          try {
            await commitExtraSession(summary);
            return;
          } catch (err) {
            console.error('Failed to save extra workout on exit:', err);
            alert('Failed to save workout. Please try again.');
            return;
          }
        }
        onBack();
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessionExercises.length, notes]
  );

  if (loading) {
    return (
      <div className="fb-page-container" style={{ textAlign: 'center', padding: 60 }}>
        <p style={{ color: 'var(--fb-text-secondary)' }}>Loading workout session...</p>
      </div>
    );
  }

  if (step === 'select') {
    return (
      <ExerciseLibraryFlow
        onBackToWorkout={onBack}
        mode="select"
        maxSelection={4}
        onSelectMultipleForTemplate={handleExercisesSelected}
        initialSelectedExercises={selectedNames}
      />
    );
  }

  return (
    <div className="fb-page-container fitbee-page-enter" style={{ paddingBottom: 80 }}>
      <WorkoutFocusSession
        key={`extra-${selectedNames.join(',')}`}
        initialExercises={sessionExercises}
        benchmarks={benchmarks}
        adapter={adapter}
        headerActions={
          <button
            type="button"
            className="fb-logger-icon-btn"
            onClick={() => setStep('select')}
          >
            Edit Exercises
          </button>
        }
      />
    </div>
  );
};
