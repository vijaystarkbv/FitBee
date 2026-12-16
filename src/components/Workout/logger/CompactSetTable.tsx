import React, { useMemo, useState } from 'react';
import {
  ExerciseBenchmark,
  SessionExercise,
  SessionSet,
} from './workoutLogger.types';
import {
  formatLastSetSummary,
  getExercisePRSetIds,
} from '../../../services/workoutModeClassifier';
import { NumericStepInput } from './NumericStepInput';

interface CompactSetTableProps {
  exercise: SessionExercise;
  benchmark?: ExerciseBenchmark;
  readOnly?: boolean;
  onUpdateSetField: (setLocalId: string, patch: Partial<SessionSet>) => void;
  onToggleSetComplete: (setLocalId: string) => void;
  onAddSet: () => void;
  onDeleteSet: (setLocalId: string) => void;
  onResetFirstSet: () => void;
  onApplyBatchWeightDelta: (deltaKg: number) => void;
  onMatchLastSession: () => void;
}

export const CompactSetTable: React.FC<CompactSetTableProps> = ({
  exercise,
  benchmark,
  readOnly = false,
  onUpdateSetField,
  onToggleSetComplete,
  onAddSet,
  onDeleteSet,
  onResetFirstSet,
  onApplyBatchWeightDelta,
  onMatchLastSession,
}) => {
  const isBodyweightMode = exercise.mode === 'bodyweight';
  const hasAnyWeight = useMemo(() => {
    const inSets = exercise.sets.some((s) => s.weightKg > 0);
    const inHist = Boolean(benchmark?.lastSets?.some((s) => s.weightKg > 0));
    return inSets || inHist;
  }, [exercise.sets, benchmark]);

  const [manualWeightShown, setManualWeightShown] = useState<boolean>(hasAnyWeight);
  const showWeightCol = !isBodyweightMode || manualWeightShown || hasAnyWeight;

  const { prSetLocalIds } = useMemo(
    () => getExercisePRSetIds(exercise, benchmark),
    [exercise, benchmark]
  );

  const lastSets = benchmark?.lastSets || [];
  const hasIncompleteSets = exercise.sets.some((s) => !s.completed);

  const getLastForRow = (setNum: number) => {
    if (lastSets.length === 0) return undefined;
    return lastSets.find((l) => l.setNumber === setNum) || lastSets[lastSets.length - 1];
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Overload & History Summary Toolbar */}
      <div className="fb-overload-bar">
        <div className="fb-overload-summary">
          {benchmark?.hasHistory ? (
            <>
              <span style={{ fontWeight: 700, color: 'var(--fb-text)' }}>Prior Best:</span>
              {benchmark.bestWeightKg > 0 ? (
                <span>{benchmark.bestWeightKg} kg peak</span>
              ) : (
                <span>{benchmark.bestBodyweightReps} reps max</span>
              )}
              {lastSets.length > 0 && (
                <span style={{ color: 'var(--fb-text-muted)' }}>
                  · Last:{' '}
                  {formatLastSetSummary(lastSets[0], exercise.master.tracking_type || 'reps')}
                </span>
              )}
            </>
          ) : (
            <span style={{ color: 'var(--fb-text-muted)' }}>
              First logged session for this movement — setting your baseline
            </span>
          )}
        </div>

        {!readOnly && (
          <div className="fb-overload-actions">
            {isBodyweightMode && !hasAnyWeight && (
              <button
                type="button"
                className="fb-chip-btn"
                onClick={() => setManualWeightShown((prev) => !prev)}
              >
                {manualWeightShown ? 'Hide Weight' : '+ Add Weight'}
              </button>
            )}

            {showWeightCol && hasIncompleteSets && (
              <>
                <button
                  type="button"
                  className="fb-chip-btn fb-chip-btn--accent"
                  onClick={() => onApplyBatchWeightDelta(1)}
                  title="Add 1 kg to upcoming sets"
                >
                  +1 kg
                </button>
                <button
                  type="button"
                  className="fb-chip-btn fb-chip-btn--accent"
                  onClick={() => onApplyBatchWeightDelta(2.5)}
                  title="Add 2.5 kg to upcoming sets"
                >
                  +2.5 kg
                </button>
              </>
            )}

            {benchmark?.hasHistory && lastSets.length > 0 && hasIncompleteSets && (
              <button
                type="button"
                className="fb-chip-btn"
                onClick={onMatchLastSession}
                title="Reset uncompleted sets to last session's numbers"
              >
                Match Last
              </button>
            )}
          </div>
        )}
      </div>

      {/* Table Header & Rows */}
      <div className="fb-set-table-wrap">
        <div
          className={`fb-set-table-header${
            !showWeightCol ? ' fb-set-table-header--bodyweight' : ''
          }`}
        >
          <span>Set</span>
          <span>Last</span>
          {showWeightCol && <span>Weight (kg)</span>}
          <span>Reps</span>
          <span style={{ textAlign: 'center' }}>{readOnly ? 'Target' : 'Done'}</span>
          <span />
        </div>

        {exercise.sets.map((set, idx) => {
          const hist = getLastForRow(set.setNumber);
          const lastText = formatLastSetSummary(
            hist,
            exercise.master.tracking_type || 'reps'
          );
          const isPR = prSetLocalIds.has(set.localId);
          const mutedPrefill = Boolean(set.isPrefilled && !set.completed);

          return (
            <div
              key={set.localId}
              className={`fb-set-row${
                !showWeightCol ? ' fb-set-row--bodyweight' : ''
              }${set.completed ? ' fb-set-row--completed' : ''}`}
            >
              {/* Set # + PR Indicator */}
              <div className="fb-set-num-cell">
                <span>{set.setNumber}</span>
                {isPR && <span className="fb-pr-badge">PR</span>}
              </div>

              {/* Last Benchmark */}
              <div className="fb-last-cell" title={lastText}>
                {lastText}
              </div>

              {/* Weight Input (Optional on Bodyweight) */}
              {showWeightCol &&
                (readOnly ? (
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--fb-text)' }}>
                    {set.weightKg > 0 ? `${set.weightKg} kg` : 'BW / 0 kg'}
                  </div>
                ) : (
                  <NumericStepInput
                    value={set.weightKg}
                    step={2.5}
                    min={0}
                    max={999}
                    allowDecimal
                    isPrefilled={mutedPrefill}
                    disabled={set.isSaving}
                    ariaLabel={`Set ${set.setNumber} weight kg`}
                    onChange={(next) =>
                      onUpdateSetField(set.localId, {
                        weightKg: next,
                        isPrefilled: false,
                      })
                    }
                  />
                ))}

              {/* Reps Input */}
              {readOnly ? (
                <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--fb-text)' }}>
                  {set.reps ?? set.targetReps ?? 10} reps
                </div>
              ) : (
                <NumericStepInput
                  value={set.reps ?? set.targetReps ?? 10}
                  step={1}
                  min={0}
                  max={500}
                  allowDecimal={false}
                  isPrefilled={mutedPrefill}
                  disabled={set.isSaving}
                  ariaLabel={`Set ${set.setNumber} reps`}
                  onChange={(next) =>
                    onUpdateSetField(set.localId, {
                      reps: next,
                      isPrefilled: false,
                    })
                  }
                />
              )}

              {/* Complete Checkbox / Target Badge */}
              {readOnly ? (
                <div style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--fb-text-muted)' }}>
                  —
                </div>
              ) : (
                <button
                  type="button"
                  className={`fb-set-check-btn${
                    set.completed ? ' fb-set-check-btn--done' : ''
                  }`}
                  onClick={() => onToggleSetComplete(set.localId)}
                  disabled={Boolean(set.isSaving)}
                  aria-label={
                    set.completed
                      ? `Uncheck Set ${set.setNumber}`
                      : `Complete Set ${set.setNumber}`
                  }
                >
                  {set.isSaving ? (
                    <span style={{ fontSize: 11, fontWeight: 700 }}>...</span>
                  ) : (
                    <svg
                      width="17"
                      height="17"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  )}
                </button>
              )}

              {/* Row Reset / Delete */}
              {readOnly ? (
                <span />
              ) : idx === 0 ? (
                <button
                  type="button"
                  className="fb-set-action-icon"
                  onClick={onResetFirstSet}
                  title="Reset Set 1"
                  aria-label="Reset Set 1"
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                    <path d="M3 3v5h5" />
                  </svg>
                </button>
              ) : (
                <button
                  type="button"
                  className="fb-set-action-icon"
                  onClick={() => onDeleteSet(set.localId)}
                  title={`Remove Set ${set.setNumber}`}
                  aria-label={`Remove Set ${set.setNumber}`}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6l-1 14H6L5 6" />
                  </svg>
                </button>
              )}
            </div>
          );
        })}

        {!readOnly && (
          <div className="fb-table-footer">
            <button type="button" className="fb-add-set-btn" onClick={onAddSet}>
              <span>+ Add Set</span>
            </button>
            <span style={{ fontSize: 11.5, color: 'var(--fb-text-muted)' }}>
              {exercise.sets.some((s) => s.isPrefilled && !s.completed)
                ? 'Dashed values are prefilled from your last workout'
                : 'Tap check when set is completed'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
