import React from 'react';
import { SessionExercise } from './workoutLogger.types';

interface MobileSessionHeaderProps {
  exercises: SessionExercise[];
  selectedExerciseId: string;
  readOnly?: boolean;
  showTimerDrawer: boolean;
  onToggleTimerDrawer: () => void;
  onSelectExercise: (exerciseId: string) => void;
  restTimerSlot?: React.ReactNode;
}

export const MobileSessionHeader: React.FC<MobileSessionHeaderProps> = ({
  exercises,
  selectedExerciseId,
  readOnly = false,
  showTimerDrawer,
  onToggleTimerDrawer,
  onSelectExercise,
  restTimerSlot,
}) => {
  const doneExercises = exercises.filter(
    (ex) => ex.sets.length > 0 && ex.sets.every((s) => s.completed)
  ).length;

  return (
    <div className="fb-mobile-header">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-text-secondary)' }}>
          {readOnly
            ? `${exercises.length} exercises in routine`
            : `${doneExercises}/${exercises.length} exercises completed`}
        </span>

        {!readOnly && (
          <button
            type="button"
            className={`fb-chip-btn${showTimerDrawer ? ' fb-chip-btn--accent' : ''}`}
            onClick={onToggleTimerDrawer}
          >
            {showTimerDrawer ? 'Hide Rest Timer' : 'Rest Timer'}
          </button>
        )}
      </div>

      {/* Horizontal Exercise Pill Strip */}
      <div className="fb-mobile-stepper-scroll" role="tablist" aria-label="Exercises">
        {exercises.map((ex, idx) => {
          const isActive = ex.exerciseId === selectedExerciseId;
          const isDone = ex.sets.length > 0 && ex.sets.every((s) => s.completed);
          const exName = ex.master.exercise_name || ex.master.name || `Ex ${idx + 1}`;
          const doneSets = ex.sets.filter((s) => s.completed).length;

          return (
            <button
              key={ex.exerciseId}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`fb-mobile-pill${isActive ? ' fb-mobile-pill--active' : ''}${
                isDone ? ' fb-mobile-pill--done' : ''
              }`}
              onClick={() => onSelectExercise(ex.exerciseId)}
            >
              <span>{isDone ? '✓' : `${idx + 1}.`}</span>
              <span>{exName}</span>
              {!readOnly && (
                <span style={{ opacity: 0.75, fontSize: 11 }}>
                  {doneSets}/{ex.sets.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Expandable Mobile Rest Timer (kept mounted while active so countdown persists cleanly) */}
      {!readOnly && (
        <div style={{ display: showTimerDrawer ? 'block' : 'none' }}>
          {restTimerSlot}
        </div>
      )}
    </div>
  );
};
