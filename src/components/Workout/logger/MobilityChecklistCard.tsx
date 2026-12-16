import React, { useEffect, useRef, useState } from 'react';
import { SessionExercise, SessionSet } from './workoutLogger.types';
import { NumericStepInput } from './NumericStepInput';
import { findExerciseDetail } from '../../../data/exerciseDetailData';

interface MobilityChecklistCardProps {
  exercise: SessionExercise;
  readOnly?: boolean;
  onUpdateSetField: (setLocalId: string, patch: Partial<SessionSet>) => void;
  onToggleSetComplete: (setLocalId: string, overridePatch?: Partial<SessionSet>) => void;
  onAddSet: () => void;
  onDeleteSet: (setLocalId: string) => void;
}

export const MobilityChecklistCard: React.FC<MobilityChecklistCardProps> = ({
  exercise,
  readOnly = false,
  onUpdateSetField,
  onToggleSetComplete,
  onAddSet,
  onDeleteSet,
}) => {
  const isTimer = exercise.master.tracking_type === 'timer';
  const exName = exercise.master.exercise_name || exercise.master.name || '';
  const detail = exName ? findExerciseDetail(exName) : null;
  const primaryCue = detail?.tips?.[0] || detail?.howToPerform?.[0] || exercise.master.beginner_tips;

  const [countingSetId, setCountingSetId] = useState<string | null>(null);
  const [countdownLeft, setCountdownLeft] = useState<number>(0);
  const targetEndRef = useRef<number | null>(null);
  const onCompleteRef = useRef(onToggleSetComplete);
  onCompleteRef.current = onToggleSetComplete;

  useEffect(() => {
    if (!countingSetId) return;
    const id = setInterval(() => {
      if (targetEndRef.current === null) return;
      const rem = Math.max(0, Math.ceil((targetEndRef.current - Date.now()) / 1000));
      setCountdownLeft(rem);
      if (rem <= 0) {
        const doneId = countingSetId;
        targetEndRef.current = null;
        setCountingSetId(null);
        onCompleteRef.current(doneId);
      }
    }, 200);
    return () => clearInterval(id);
  }, [countingSetId]);

  const startHold = (set: SessionSet) => {
    if (countingSetId === set.localId) {
      targetEndRef.current = null;
      setCountingSetId(null);
      return;
    }
    const sec = Math.max(5, set.durationSeconds ?? 30);
    targetEndRef.current = Date.now() + sec * 1000;
    setCountdownLeft(sec);
    setCountingSetId(set.localId);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {primaryCue && (
        <div className="fb-overload-bar">
          <div className="fb-overload-summary">
            <span style={{ fontWeight: 700, color: 'var(--fb-accent-text)' }}>Mobility Focus:</span>
            <span>{primaryCue}</span>
          </div>
        </div>
      )}

      <div className="fb-mobility-list">
        {exercise.sets.map((set, idx) => {
          const isHolding = countingSetId === set.localId;
          const unitVal = isTimer ? set.durationSeconds ?? 30 : set.reps ?? 10;

          return (
            <div
              key={set.localId}
              className={`fb-mobility-row${set.completed ? ' fb-mobility-row--done' : ''}`}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 13.5, fontWeight: 750, color: 'var(--fb-text)' }}>
                  {isTimer ? `Hold ${set.setNumber}` : `Round ${set.setNumber}`}
                </span>
                <span style={{ fontSize: 12, color: 'var(--fb-text-muted)' }}>
                  {isTimer ? `${unitVal}s controlled hold` : `${unitVal} smooth reps`}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {!readOnly && (
                  <div style={{ width: 96 }}>
                    <NumericStepInput
                      value={unitVal}
                      step={isTimer ? 5 : 1}
                      min={1}
                      max={600}
                      ariaLabel={`Round ${set.setNumber} ${isTimer ? 'seconds' : 'reps'}`}
                      onChange={(next) =>
                        onUpdateSetField(
                          set.localId,
                          isTimer ? { durationSeconds: next } : { reps: next }
                        )
                      }
                    />
                  </div>
                )}

                {!readOnly && isTimer && !set.completed && (
                  <button
                    type="button"
                    className="fb-chip-btn fb-chip-btn--accent"
                    onClick={() => startHold(set)}
                  >
                    {isHolding ? `${countdownLeft}s · Stop` : `Start ${unitVal}s`}
                  </button>
                )}

                {!readOnly ? (
                  <button
                    type="button"
                    className={`fb-set-check-btn${set.completed ? ' fb-set-check-btn--done' : ''}`}
                    style={{ width: 'auto', padding: '0 12px', gap: 6 }}
                    onClick={() => onToggleSetComplete(set.localId)}
                    disabled={Boolean(set.isSaving)}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    <span style={{ fontSize: 12, fontWeight: 700 }}>
                      {set.completed ? 'Done' : 'Check'}
                    </span>
                  </button>
                ) : (
                  <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-text-secondary)' }}>
                    {isTimer ? `${unitVal}s` : `${unitVal} reps`}
                  </span>
                )}

                {!readOnly && idx > 0 && (
                  <button
                    type="button"
                    className="fb-set-action-icon"
                    onClick={() => onDeleteSet(set.localId)}
                    aria-label={`Remove round ${set.setNumber}`}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6l-1 14H6L5 6" />
                    </svg>
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {!readOnly && (
          <button
            type="button"
            className="fb-add-set-btn"
            style={{ alignSelf: 'flex-start' }}
            onClick={onAddSet}
          >
            + Add Round
          </button>
        )}
      </div>
    </div>
  );
};
