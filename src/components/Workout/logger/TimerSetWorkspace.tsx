import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExerciseBenchmark,
  SessionExercise,
  SessionSet,
} from './workoutLogger.types';
import {
  formatClockTimer,
  formatLastSetSummary,
  getExercisePRSetIds,
} from '../../../services/workoutModeClassifier';
import { NumericStepInput } from './NumericStepInput';

interface TimerSetWorkspaceProps {
  exercise: SessionExercise;
  benchmark?: ExerciseBenchmark;
  readOnly?: boolean;
  isFocusedExercise?: boolean;
  onUpdateSetField: (setLocalId: string, patch: Partial<SessionSet>) => void;
  onToggleSetComplete: (setLocalId: string, overridePatch?: Partial<SessionSet>) => void;
  onAddSet: () => void;
  onDeleteSet: (setLocalId: string) => void;
}

const RING_RADIUS = 68;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export const TimerSetWorkspace: React.FC<TimerSetWorkspaceProps> = ({
  exercise,
  benchmark,
  readOnly = false,
  isFocusedExercise = true,
  onUpdateSetField,
  onToggleSetComplete,
  onAddSet,
  onDeleteSet,
}) => {
  const firstIncompleteIdx = useMemo(() => {
    const idx = exercise.sets.findIndex((s) => !s.completed);
    return idx >= 0 ? idx : 0;
  }, [exercise.sets]);

  const [selectedIdx, setSelectedIdx] = useState<number>(firstIncompleteIdx);
  const safeIdx = Math.min(selectedIdx, Math.max(0, exercise.sets.length - 1));
  const activeSet = exercise.sets[safeIdx];

  const hasWeightedHold = useMemo(
    () =>
      exercise.sets.some((s) => s.weightKg > 0) ||
      Boolean(benchmark?.lastSets?.some((s) => s.weightKg > 0)),
    [exercise.sets, benchmark]
  );
  const [showLoadInput, setShowLoadInput] = useState<boolean>(hasWeightedHold);

  // Per-set wall-clock timer accumulation so navigating/pausing preserves hold duration
  const [isRunning, setIsRunning] = useState(false);
  const anchorMsRef = useRef<number | null>(null);
  const accumulatedMsBySetRef = useRef<Record<string, number>>({});
  const [elapsedSecondsDisplay, setElapsedSecondsDisplay] = useState<number>(0);

  const activeLocalId = activeSet?.localId || '';
  const targetSeconds = Math.max(5, activeSet?.targetDurationSeconds ?? activeSet?.durationSeconds ?? 60);

  // Sync display when switching active set
  useEffect(() => {
    setIsRunning(false);
    anchorMsRef.current = null;
    const savedMs = accumulatedMsBySetRef.current[activeLocalId] ?? 0;
    setElapsedSecondsDisplay(Math.floor(savedMs / 1000));
  }, [activeLocalId]);

  // Pause cleanly if exercise loses focus in desktop/mobile queue
  useEffect(() => {
    if (!isFocusedExercise && isRunning) {
      if (anchorMsRef.current !== null && activeLocalId) {
        const delta = Date.now() - anchorMsRef.current;
        const nextAcc = (accumulatedMsBySetRef.current[activeLocalId] || 0) + delta;
        accumulatedMsBySetRef.current[activeLocalId] = nextAcc;
        setElapsedSecondsDisplay(Math.floor(nextAcc / 1000));
      }
      anchorMsRef.current = null;
      setIsRunning(false);
    }
  }, [isFocusedExercise, isRunning, activeLocalId]);

  useEffect(() => {
    if (!isRunning || !activeLocalId) return;
    if (anchorMsRef.current === null) {
      anchorMsRef.current = Date.now();
    }

    const tick = () => {
      if (anchorMsRef.current === null) return;
      const totalMs =
        (accumulatedMsBySetRef.current[activeLocalId] || 0) +
        (Date.now() - anchorMsRef.current);
      setElapsedSecondsDisplay(Math.floor(totalMs / 1000));
    };

    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [isRunning, activeLocalId]);

  const handleToggleRun = () => {
    if (!activeSet || readOnly) return;
    if (isRunning) {
      if (anchorMsRef.current !== null) {
        const nextAcc =
          (accumulatedMsBySetRef.current[activeLocalId] || 0) +
          (Date.now() - anchorMsRef.current);
        accumulatedMsBySetRef.current[activeLocalId] = nextAcc;
        setElapsedSecondsDisplay(Math.floor(nextAcc / 1000));
      }
      anchorMsRef.current = null;
      setIsRunning(false);
    } else {
      anchorMsRef.current = Date.now();
      setIsRunning(true);
    }
  };

  const handleResetTimer = () => {
    if (!activeLocalId) return;
    anchorMsRef.current = null;
    accumulatedMsBySetRef.current[activeLocalId] = 0;
    setIsRunning(false);
    setElapsedSecondsDisplay(0);
  };

  const handleLogTimerSet = () => {
    if (!activeSet || readOnly) return;
    let totalSeconds = elapsedSecondsDisplay;
    if (isRunning && anchorMsRef.current !== null) {
      const nextAcc =
        (accumulatedMsBySetRef.current[activeLocalId] || 0) +
        (Date.now() - anchorMsRef.current);
      accumulatedMsBySetRef.current[activeLocalId] = nextAcc;
      totalSeconds = Math.floor(nextAcc / 1000);
    }
    anchorMsRef.current = null;
    setIsRunning(false);

    // If user didn't start the live ring and tapped "Complete Set" directly, use the set's target/edited duration
    const finalSeconds =
      totalSeconds > 0
        ? totalSeconds
        : Math.max(1, activeSet.durationSeconds ?? targetSeconds);

    onToggleSetComplete(activeSet.localId, {
      durationSeconds: finalSeconds,
      isPrefilled: false,
    });

    // Advance selection smoothly to next incomplete set
    const nextIdx = exercise.sets.findIndex(
      (s, i) => i !== safeIdx && !s.completed
    );
    if (nextIdx >= 0) {
      setSelectedIdx(nextIdx);
    }
  };

  const { prSetLocalIds } = useMemo(
    () => getExercisePRSetIds(exercise, benchmark),
    [exercise, benchmark]
  );

  const progressRatio = Math.min(1, elapsedSecondsDisplay / targetSeconds);
  const strokeOffset = RING_CIRCUMFERENCE * (1 - progressRatio);
  const isOverTarget = elapsedSecondsDisplay >= targetSeconds;

  if (!activeSet) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Benchmark & Optional Weighted Load Toolbar */}
      <div className="fb-overload-bar">
        <div className="fb-overload-summary">
          {benchmark?.hasHistory && benchmark.bestDurationSeconds > 0 ? (
            <>
              <span style={{ fontWeight: 700, color: 'var(--fb-text)' }}>Longest Hold:</span>
              <span>{benchmark.bestDurationSeconds}s</span>
            </>
          ) : (
            <span style={{ color: 'var(--fb-text-muted)' }}>
              Target hold: {targetSeconds}s per set
            </span>
          )}
        </div>

        {!readOnly && (
          <div className="fb-overload-actions">
            {!hasWeightedHold && (
              <button
                type="button"
                className="fb-chip-btn"
                onClick={() => setShowLoadInput((prev) => !prev)}
              >
                {showLoadInput ? 'Hide Added Load' : '+ Added Load (kg)'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Stopwatch Ring + Set List */}
      <div className="fb-timer-workspace">
        <div>
          <div className="fb-timer-ring-box">
            <svg width="170" height="170" viewBox="0 0 160 160" className="fb-timer-ring-svg">
              <circle
                cx="80"
                cy="80"
                r={RING_RADIUS}
                fill="none"
                stroke="var(--fb-ring-track)"
                strokeWidth="10"
              />
              <circle
                cx="80"
                cy="80"
                r={RING_RADIUS}
                fill="none"
                stroke={isOverTarget ? 'var(--fb-success)' : 'var(--fb-accent)'}
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={strokeOffset}
                style={{ transition: 'stroke-dashoffset 200ms linear, stroke 200ms ease' }}
              />
            </svg>
            <div className="fb-timer-ring-center">
              <span className="fb-timer-readout">
                {formatClockTimer(readOnly ? targetSeconds : elapsedSecondsDisplay)}
              </span>
              <span className="fb-timer-sub">
                {readOnly
                  ? `Set ${activeSet.setNumber} target`
                  : isOverTarget && elapsedSecondsDisplay > targetSeconds
                  ? `+${elapsedSecondsDisplay - targetSeconds}s over ${targetSeconds}s`
                  : `Set ${activeSet.setNumber} · Goal ${targetSeconds}s`}
              </span>
            </div>
          </div>

          {!readOnly && (
            <div className="fb-timer-controls">
              <button
                type="button"
                className="fb-chip-btn fb-chip-btn--accent"
                onClick={handleToggleRun}
              >
                {isRunning ? 'Pause Hold' : elapsedSecondsDisplay > 0 ? 'Resume Hold' : 'Start Hold'}
              </button>
              <button type="button" className="fb-chip-btn" onClick={handleResetTimer}>
                Reset
              </button>
              <button
                type="button"
                className="fb-logger-finish-btn"
                style={{ padding: '6px 14px', fontSize: 12.5 }}
                onClick={handleLogTimerSet}
                disabled={Boolean(activeSet.isSaving)}
              >
                {activeSet.completed ? 'Update Hold' : `Log Set ${activeSet.setNumber}`}
              </button>
            </div>
          )}
        </div>

        {/* Clickable Set Selector & Manual Duration/Weight Overrides */}
        <div className="fb-timer-sets-list">
          {exercise.sets.map((s, idx) => {
            const hist =
              benchmark?.lastSets?.find((l) => l.setNumber === s.setNumber) ||
              benchmark?.lastSets?.[benchmark.lastSets.length - 1];
            const isActive = idx === safeIdx;
            const isPR = prSetLocalIds.has(s.localId);

            return (
              <div
                key={s.localId}
                className={`fb-timer-set-pill${isActive ? ' fb-timer-set-pill--active' : ''}${
                  s.completed ? ' fb-timer-set-pill--done' : ''
                }`}
                onClick={() => setSelectedIdx(idx)}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontWeight: 750, fontSize: 13 }}>Set {s.setNumber}</span>
                    {isPR && <span className="fb-pr-badge">PR</span>}
                    {s.completed && (
                      <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--fb-success-text)' }}>
                        ✓ Logged
                      </span>
                    )}
                  </div>
                  <span style={{ fontSize: 11.5, color: 'var(--fb-text-muted)' }}>
                    Last: {formatLastSetSummary(hist, 'timer')}
                  </span>
                </div>

                <div
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {showLoadInput && !readOnly && (
                    <div style={{ width: 92 }}>
                      <NumericStepInput
                        value={s.weightKg}
                        step={2.5}
                        min={0}
                        max={300}
                        allowDecimal
                        ariaLabel={`Set ${s.setNumber} added kg`}
                        onChange={(next) =>
                          onUpdateSetField(s.localId, { weightKg: next, isPrefilled: false })
                        }
                      />
                    </div>
                  )}

                  {readOnly ? (
                    <span style={{ fontSize: 13, fontWeight: 700 }}>
                      {s.durationSeconds ?? 60}s
                      {s.weightKg > 0 ? ` · ${s.weightKg}kg` : ''}
                    </span>
                  ) : (
                    <div style={{ width: 98 }}>
                      <NumericStepInput
                        value={s.durationSeconds ?? 60}
                        step={5}
                        min={1}
                        max={3600}
                        ariaLabel={`Set ${s.setNumber} seconds`}
                        isPrefilled={Boolean(s.isPrefilled && !s.completed)}
                        onChange={(next) =>
                          onUpdateSetField(s.localId, {
                            durationSeconds: next,
                            isPrefilled: false,
                          })
                        }
                      />
                    </div>
                  )}

                  {!readOnly && (
                    <button
                      type="button"
                      className={`fb-set-check-btn${s.completed ? ' fb-set-check-btn--done' : ''}`}
                      onClick={() => onToggleSetComplete(s.localId)}
                      aria-label={s.completed ? `Uncheck Set ${s.setNumber}` : `Complete Set ${s.setNumber}`}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    </button>
                  )}

                  {!readOnly && idx > 0 && (
                    <button
                      type="button"
                      className="fb-set-action-icon"
                      onClick={() => onDeleteSet(s.localId)}
                      aria-label={`Remove Set ${s.setNumber}`}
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
              style={{ alignSelf: 'flex-start', marginTop: 2 }}
              onClick={onAddSet}
            >
              + Add Set
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
