import React from 'react';
import {
  ExerciseBenchmark,
  SessionExercise,
  SessionSet,
} from './workoutLogger.types';
import { getModeBadgeLabel } from '../../../services/workoutModeClassifier';
import { InlineFormGuide } from './InlineFormGuide';
import { CompactSetTable } from './CompactSetTable';
import { TimerSetWorkspace } from './TimerSetWorkspace';
import { MobilityChecklistCard } from './MobilityChecklistCard';

interface ExerciseFocusCardProps {
  exercise: SessionExercise;
  exerciseIndex: number;
  totalExercises: number;
  benchmark?: ExerciseBenchmark;
  readOnly?: boolean;
  nextIncompleteExercise?: SessionExercise | null;
  allWorkoutExercisesDone?: boolean;
  hasAnyLoggedSets?: boolean;
  onSelectExercise: (exerciseId: string) => void;
  onFinishWorkout?: () => void;
  onUpdateSetField: (exerciseId: string, setLocalId: string, patch: Partial<SessionSet>) => void;
  onToggleSetComplete: (
    exerciseId: string,
    setLocalId: string,
    overridePatch?: Partial<SessionSet>
  ) => void;
  onAddSet: (exerciseId: string) => void;
  onDeleteSet: (exerciseId: string, setLocalId: string) => void;
  onResetFirstSet: (exerciseId: string) => void;
  onApplyBatchWeightDelta: (exerciseId: string, deltaKg: number) => void;
  onMatchLastSession: (exerciseId: string) => void;
}

export const ExerciseFocusCard: React.FC<ExerciseFocusCardProps> = ({
  exercise,
  exerciseIndex,
  totalExercises,
  benchmark,
  readOnly = false,
  nextIncompleteExercise,
  allWorkoutExercisesDone = false,
  hasAnyLoggedSets = false,
  onSelectExercise,
  onFinishWorkout,
  onUpdateSetField,
  onToggleSetComplete,
  onAddSet,
  onDeleteSet,
  onResetFirstSet,
  onApplyBatchWeightDelta,
  onMatchLastSession,
}) => {
  const exName = exercise.master.exercise_name || exercise.master.name || 'Exercise';
  const doneCount = exercise.sets.filter((s) => s.completed).length;
  const allSetsDone = exercise.sets.length > 0 && doneCount === exercise.sets.length;

  return (
    <section className="fb-focus-card" aria-label={`Active exercise: ${exName}`}>
      {/* Card Header */}
      <div className="fb-focus-header">
        <div className="fb-focus-title-wrap">
          <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--fb-text-muted)', marginBottom: 4 }}>
            Exercise {exerciseIndex + 1} of {totalExercises} · {exercise.muscleGroupLabel}
          </div>
          <div className="fb-focus-title-row">
            <h2 className="fb-focus-exercise-name">{exName}</h2>
            <span className="fb-meta-chip fb-meta-chip--mode">
              {getModeBadgeLabel(exercise.mode)}
            </span>
          </div>
          <div className="fb-focus-badges">
            {exercise.master.difficulty && (
              <span className="fb-meta-chip">{exercise.master.difficulty}</span>
            )}
            {exercise.master.equipment_required && (
              <span className="fb-meta-chip">{exercise.master.equipment_required}</span>
            )}
            {exercise.master.workout_location && (
              <span className="fb-meta-chip">{exercise.master.workout_location}</span>
            )}
            {!readOnly && (
              <span className="fb-meta-chip">
                {doneCount}/{exercise.sets.length} sets done
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Inline Collapsible Form Video & Cues */}
      <InlineFormGuide key={exercise.exerciseId} master={exercise.master} defaultOpen={false} />

      {/* Adaptive Mode Renderer */}
      {exercise.mode === 'timer' && (
        <TimerSetWorkspace
          exercise={exercise}
          benchmark={benchmark}
          readOnly={readOnly}
          isFocusedExercise
          onUpdateSetField={(setId, patch) => onUpdateSetField(exercise.exerciseId, setId, patch)}
          onToggleSetComplete={(setId, override) =>
            onToggleSetComplete(exercise.exerciseId, setId, override)
          }
          onAddSet={() => onAddSet(exercise.exerciseId)}
          onDeleteSet={(setId) => onDeleteSet(exercise.exerciseId, setId)}
        />
      )}

      {exercise.mode === 'mobility' && (
        <MobilityChecklistCard
          exercise={exercise}
          readOnly={readOnly}
          onUpdateSetField={(setId, patch) => onUpdateSetField(exercise.exerciseId, setId, patch)}
          onToggleSetComplete={(setId, override) =>
            onToggleSetComplete(exercise.exerciseId, setId, override)
          }
          onAddSet={() => onAddSet(exercise.exerciseId)}
          onDeleteSet={(setId) => onDeleteSet(exercise.exerciseId, setId)}
        />
      )}

      {(exercise.mode === 'weighted' || exercise.mode === 'bodyweight') && (
        <CompactSetTable
          exercise={exercise}
          benchmark={benchmark}
          readOnly={readOnly}
          onUpdateSetField={(setId, patch) => onUpdateSetField(exercise.exerciseId, setId, patch)}
          onToggleSetComplete={(setId) => onToggleSetComplete(exercise.exerciseId, setId)}
          onAddSet={() => onAddSet(exercise.exerciseId)}
          onDeleteSet={(setId) => onDeleteSet(exercise.exerciseId, setId)}
          onResetFirstSet={() => onResetFirstSet(exercise.exerciseId)}
          onApplyBatchWeightDelta={(delta) =>
            onApplyBatchWeightDelta(exercise.exerciseId, delta)
          }
          onMatchLastSession={() => onMatchLastSession(exercise.exerciseId)}
        />
      )}

      {/* Smooth Progression Banner when all sets for this exercise are finished */}
      {!readOnly && allSetsDone && (
        <div className="fb-next-banner">
          <div>
            <strong style={{ display: 'block', fontSize: 13.5 }}>
              {allWorkoutExercisesDone
                ? 'Every exercise in this session is complete!'
                : `All sets completed for ${exName}`}
            </strong>
            <span style={{ fontSize: 12, opacity: 0.85 }}>
              {nextIncompleteExercise
                ? `Up next: ${
                    nextIncompleteExercise.master.exercise_name ||
                    nextIncompleteExercise.master.name
                  }`
                : 'Ready to wrap up and save your session recap.'}
            </span>
          </div>

          {nextIncompleteExercise ? (
            <button
              type="button"
              className="fb-logger-finish-btn"
              onClick={() => onSelectExercise(nextIncompleteExercise.exerciseId)}
            >
              Next: {nextIncompleteExercise.master.exercise_name || nextIncompleteExercise.master.name} →
            </button>
          ) : (
            onFinishWorkout &&
            hasAnyLoggedSets && (
              <button
                type="button"
                className="fb-logger-finish-btn"
                onClick={onFinishWorkout}
              >
                Finish Workout ✓
              </button>
            )
          )}
        </div>
      )}
    </section>
  );
};
