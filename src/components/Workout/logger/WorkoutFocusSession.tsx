import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExerciseBenchmark,
  SessionExercise,
  SessionSet,
  WorkoutFinishPayload,
  WorkoutPersistenceAdapter,
} from './workoutLogger.types';
import {
  buildWorkoutFinishPayload,
  formatClockTimer,
} from '../../../services/workoutModeClassifier';
import { RestTimer } from '../../common/RestTimer';
import { ExerciseQueueSidebar } from './ExerciseQueueSidebar';
import { MobileSessionHeader } from './MobileSessionHeader';
import { ExerciseFocusCard } from './ExerciseFocusCard';
import { WorkoutSummaryModal } from './WorkoutSummaryModal';
import './workoutLogger.css';

interface WorkoutFocusSessionProps {
  initialExercises: SessionExercise[];
  benchmarks: Record<string, ExerciseBenchmark>;
  adapter: WorkoutPersistenceAdapter;
  onBackOverride?: () => void;
  headerActions?: React.ReactNode;
}

export const WorkoutFocusSession: React.FC<WorkoutFocusSessionProps> = ({
  initialExercises,
  benchmarks,
  adapter,
  onBackOverride,
  headerActions,
}) => {
  const [exercises, setExercises] = useState<SessionExercise[]>(initialExercises);

  // Choose first incomplete exercise on resume/load so user drops right back where they left off
  const [selectedExerciseId, setSelectedExerciseId] = useState<string>(() => {
    const firstIncomplete = initialExercises.find((ex) =>
      ex.sets.some((s) => !s.completed)
    );
    return firstIncomplete?.exerciseId || initialExercises[0]?.exerciseId || '';
  });

  // Responsive check so only a SINGLE RestTimer component ever mounts at once
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const handleChange = () => setIsDesktop(mq.matches);
    handleChange();
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  // Session Elapsed Wall Clock
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(() =>
    Math.max(0, Math.floor((Date.now() - adapter.initialStartedAtMs) / 1000))
  );
  useEffect(() => {
    if (adapter.readOnly) return;
    const tick = () => {
      setElapsedSeconds(
        Math.max(0, Math.floor((Date.now() - adapter.initialStartedAtMs) / 1000))
      );
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [adapter.readOnly, adapter.initialStartedAtMs]);

  // Rest Timer state (auto-triggered on set check-off)
  const [restTrigger, setRestTrigger] = useState<number>(0);
  const [restDuration, setRestDuration] = useState<number>(60);
  const [showMobileTimerDrawer, setShowMobileTimerDrawer] = useState<boolean>(false);

  // Modals
  const [summaryPayload, setSummaryPayload] = useState<WorkoutFinishPayload | null>(null);
  const [isFinishing, setIsFinishing] = useState(false);
  const [showQuitModal, setShowQuitModal] = useState(false);

  // Debounce timers & flush callbacks for editing already-completed sets
  const debounceTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pendingFlushesRef = useRef<Record<string, () => Promise<void>>>({});
  useEffect(() => {
    return () => {
      Object.values(debounceTimersRef.current).forEach(clearTimeout);
    };
  }, []);

  const flushPendingUpdates = async () => {
    Object.values(debounceTimersRef.current).forEach(clearTimeout);
    debounceTimersRef.current = {};
    const callbacks = Object.values(pendingFlushesRef.current);
    pendingFlushesRef.current = {};
    if (callbacks.length > 0) {
      await Promise.all(callbacks.map((fn) => fn()));
    }
  };

  // Keep synced if parent swaps initialExercises cleanly (keyed resets also reset cleanly)
  useEffect(() => {
    setExercises(initialExercises);
    setSelectedExerciseId((curr) => {
      if (curr && initialExercises.some((ex) => ex.exerciseId === curr)) return curr;
      const firstInc = initialExercises.find((ex) => ex.sets.some((s) => !s.completed));
      return firstInc?.exerciseId || initialExercises[0]?.exerciseId || '';
    });
  }, [initialExercises]);

  const selectedIdx = useMemo(() => {
    const idx = exercises.findIndex((ex) => ex.exerciseId === selectedExerciseId);
    return idx >= 0 ? idx : 0;
  }, [exercises, selectedExerciseId]);

  const activeExercise = exercises[selectedIdx] || exercises[0];

  const completedSetsCount = useMemo(
    () =>
      exercises.reduce(
        (sum, ex) => sum + ex.sets.filter((s) => s.completed).length,
        0
      ),
    [exercises]
  );

  const nextIncompleteExercise = useMemo(() => {
    if (!activeExercise) return null;
    for (let i = selectedIdx + 1; i < exercises.length; i++) {
      if (exercises[i].sets.some((s) => !s.completed)) return exercises[i];
    }
    for (let i = 0; i < selectedIdx; i++) {
      if (exercises[i].sets.some((s) => !s.completed)) return exercises[i];
    }
    return null;
  }, [exercises, selectedIdx, activeExercise]);

  const allWorkoutExercisesDone = useMemo(
    () =>
      exercises.length > 0 &&
      exercises.every((ex) => ex.sets.length > 0 && ex.sets.every((s) => s.completed)),
    [exercises]
  );

  const handleUpdateSetField = (
    exerciseId: string,
    setLocalId: string,
    patch: Partial<SessionSet>
  ) => {
    let completedSetSnapshot: SessionSet | null = null;
    let exerciseSnapshot: SessionExercise | null = null;

    setExercises((prev) =>
      prev.map((ex) => {
        if (ex.exerciseId !== exerciseId) return ex;
        const nextSets = ex.sets.map((s) => {
          if (s.localId !== setLocalId) return s;
          const updated = { ...s, ...patch };
          if (updated.completed) completedSetSnapshot = updated;
          return updated;
        });
        const nextEx = { ...ex, sets: nextSets };
        if (completedSetSnapshot) exerciseSnapshot = nextEx;
        return nextEx;
      })
    );

    if (completedSetSnapshot && exerciseSnapshot && adapter.onUpdateCompletedSet) {
      const exRef = exerciseSnapshot;
      const setRef = completedSetSnapshot;
      if (debounceTimersRef.current[setLocalId]) {
        clearTimeout(debounceTimersRef.current[setLocalId]);
      }
      const flushFn = async () => {
        delete debounceTimersRef.current[setLocalId];
        delete pendingFlushesRef.current[setLocalId];
        await adapter.onUpdateCompletedSet?.(exRef, setRef);
      };
      pendingFlushesRef.current[setLocalId] = flushFn;
      debounceTimersRef.current[setLocalId] = setTimeout(() => {
        void flushFn();
      }, 380);
    }
  };

  const handleToggleSetComplete = async (
    exerciseId: string,
    setLocalId: string,
    overridePatch?: Partial<SessionSet>
  ) => {
    const targetEx = exercises.find((ex) => ex.exerciseId === exerciseId);
    const targetSet = targetEx?.sets.find((s) => s.localId === setLocalId);
    if (!targetEx || !targetSet || targetSet.isSaving) return;

    const nextCompleted = overridePatch ? true : !targetSet.completed;
    const optimisticSet: SessionSet = {
      ...targetSet,
      ...overridePatch,
      completed: nextCompleted,
      isPrefilled: false,
      isSaving: true,
    };

    const nextSetsForEx = targetEx.sets.map((s) =>
      s.localId === setLocalId ? optimisticSet : s
    );
    const nextEx: SessionExercise = { ...targetEx, sets: nextSetsForEx };

    // Optimistic update
    setExercises((prev) => prev.map((ex) => (ex.exerciseId === exerciseId ? nextEx : ex)));

    // Auto-start rest timer when completing a set (excluding mobile auto-popup annoyance if mobility stretch)
    if (nextCompleted && !targetSet.completed) {
      setRestDuration(targetEx.restSeconds || 60);
      setRestTrigger((t) => t + 1);
      if (!isDesktop && targetEx.mode !== 'mobility') {
        setShowMobileTimerDrawer(true);
      }
    }

    const res = await adapter.onToggleSetComplete(nextEx, optimisticSet, nextSetsForEx);

    setExercises((prev) =>
      prev.map((ex) => {
        if (ex.exerciseId !== exerciseId) return ex;
        return {
          ...ex,
          sets: ex.sets.map((s) => {
            if (s.localId !== setLocalId) return s;
            if (res.error) {
              return { ...targetSet, isSaving: false };
            }
            return {
              ...s,
              dbId: nextCompleted ? res.dbId ?? s.dbId : undefined,
              isSaving: false,
            };
          }),
        };
      })
    );
  };

  const handleAddSet = (exerciseId: string) => {
    setExercises((prev) =>
      prev.map((ex) => {
        if (ex.exerciseId !== exerciseId) return ex;
        const last = ex.sets[ex.sets.length - 1];
        const nextNum = ex.sets.length + 1;
        const isTimer = ex.master.tracking_type === 'timer';
        const newSet: SessionSet = {
          localId: `${exerciseId}-set-${nextNum}-${Date.now()}`,
          setNumber: nextNum,
          weightKg: last ? last.weightKg : ex.defaultWeightKg || 0,
          reps: isTimer ? null : last?.reps ?? last?.targetReps ?? 10,
          durationSeconds: isTimer
            ? last?.durationSeconds ?? last?.targetDurationSeconds ?? 60
            : null,
          targetReps: last?.targetReps,
          targetDurationSeconds: last?.targetDurationSeconds,
          completed: false,
          isPrefilled: false,
        };
        return { ...ex, sets: [...ex.sets, newSet] };
      })
    );
  };

  const handleDeleteSet = async (exerciseId: string, setLocalId: string) => {
    const targetEx = exercises.find((ex) => ex.exerciseId === exerciseId);
    if (!targetEx || targetEx.sets.length <= 1) return;
    const deletedSet = targetEx.sets.find((s) => s.localId === setLocalId);
    if (!deletedSet) return;

    const renumbered = targetEx.sets
      .filter((s) => s.localId !== setLocalId)
      .map((s, idx) => ({
        ...s,
        setNumber: idx + 1,
      }));

    setExercises((prev) =>
      prev.map((ex) => (ex.exerciseId === exerciseId ? { ...ex, sets: renumbered } : ex))
    );

    if (adapter.onDeleteSet) {
      await adapter.onDeleteSet({ ...targetEx, sets: renumbered }, deletedSet, renumbered);
    }
  };

  const handleResetFirstSet = async (exerciseId: string) => {
    const targetEx = exercises.find((ex) => ex.exerciseId === exerciseId);
    const set1 = targetEx?.sets[0];
    if (!targetEx || !set1) return;

    const isTimer = targetEx.master.tracking_type === 'timer';
    const resetSet: SessionSet = {
      ...set1,
      dbId: undefined,
      weightKg: targetEx.defaultWeightKg || 0,
      reps: isTimer ? null : set1.targetReps ?? 10,
      durationSeconds: isTimer ? set1.targetDurationSeconds ?? 60 : null,
      completed: false,
      isPrefilled: false,
    };

    setExercises((prev) =>
      prev.map((ex) =>
        ex.exerciseId === exerciseId
          ? { ...ex, sets: [resetSet, ...ex.sets.slice(1)] }
          : ex
      )
    );

    if (adapter.onResetFirstSet) {
      await adapter.onResetFirstSet(targetEx, set1, resetSet);
    }
  };

  const handleApplyBatchWeightDelta = (exerciseId: string, deltaKg: number) => {
    setExercises((prev) =>
      prev.map((ex) => {
        if (ex.exerciseId !== exerciseId) return ex;
        return {
          ...ex,
          sets: ex.sets.map((s) =>
            s.completed
              ? s
              : {
                  ...s,
                  weightKg: Math.max(0, Math.round((s.weightKg + deltaKg) * 100) / 100),
                  isPrefilled: false,
                }
          ),
        };
      })
    );
  };

  const handleMatchLastSession = (exerciseId: string) => {
    const bm = benchmarks[exerciseId];
    if (!bm?.lastSets?.length) return;
    setExercises((prev) =>
      prev.map((ex) => {
        if (ex.exerciseId !== exerciseId) return ex;
        const isTimer = ex.master.tracking_type === 'timer';
        return {
          ...ex,
          sets: ex.sets.map((s) => {
            if (s.completed) return s;
            const hist =
              bm.lastSets.find((l) => l.setNumber === s.setNumber) ||
              bm.lastSets[bm.lastSets.length - 1];
            if (!hist) return s;
            return {
              ...s,
              weightKg: hist.weightKg,
              reps: isTimer ? null : hist.reps ?? s.reps,
              durationSeconds: isTimer ? hist.durationSeconds ?? s.durationSeconds : null,
              isPrefilled: true,
            };
          }),
        };
      })
    );
  };

  const openFinishRecap = () => {
    const payload = buildWorkoutFinishPayload(exercises, benchmarks, elapsedSeconds);
    setSummaryPayload(payload);
  };

  const confirmFinish = async () => {
    if (!summaryPayload) return;
    setIsFinishing(true);
    try {
      await flushPendingUpdates();
      await adapter.onFinishSession(summaryPayload);
      setSummaryPayload(null);
    } finally {
      setIsFinishing(false);
    }
  };

  const handleBackClick = () => {
    if (onBackOverride) {
      onBackOverride();
      return;
    }
    if (adapter.readOnly || (completedSetsCount === 0 && !adapter.hasLoggedData)) {
      const emptySummary = buildWorkoutFinishPayload(exercises, benchmarks, elapsedSeconds);
      adapter.onQuitSession('discard', emptySummary);
      return;
    }
    setShowQuitModal(true);
  };

  const singleRestTimer = !adapter.readOnly ? (
    <RestTimer
      key={`rest-${restDuration}-${isDesktop ? 'd' : 'm'}`}
      defaultSeconds={restDuration}
      autoStartTrigger={restTrigger}
    />
  ) : null;

  return (
    <div className="fb-logger-root">
      {/* Top Action Bar */}
      <header className="fb-logger-topbar">
        <div className="fb-logger-topbar-left">
          <button
            type="button"
            className="fb-logger-icon-btn"
            onClick={handleBackClick}
            aria-label="Back"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            <span>Back</span>
          </button>

          <div className="fb-logger-title-group">
            <h1 className="fb-logger-title">{adapter.sessionTitle}</h1>
            {(adapter.sessionSubtitle || adapter.badgeText) && (
              <p className="fb-logger-subtitle">
                {[adapter.badgeText, adapter.sessionSubtitle].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
        </div>

        <div className="fb-logger-topbar-right">
          {headerActions}

          {!adapter.readOnly && (
            <>
              <div className="fb-logger-clock-pill" title="Session elapsed time">
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: 'var(--fb-accent)',
                  }}
                />
                <span>{formatClockTimer(elapsedSeconds)}</span>
              </div>

              <button
                type="button"
                className="fb-logger-finish-btn"
                onClick={openFinishRecap}
                disabled={completedSetsCount === 0}
                title={
                  completedSetsCount === 0
                    ? 'Complete at least 1 set to finish'
                    : 'Review & save workout'
                }
              >
                {adapter.finishButtonLabel || 'Finish Workout'}
              </button>
            </>
          )}
        </div>
      </header>

      {/* Mobile Sticky Exercise Stepper Header (< 768px) */}
      {!isDesktop && (
        <MobileSessionHeader
          exercises={exercises}
          selectedExerciseId={activeExercise?.exerciseId || ''}
          readOnly={adapter.readOnly}
          showTimerDrawer={showMobileTimerDrawer}
          onToggleTimerDrawer={() => setShowMobileTimerDrawer((p) => !p)}
          onSelectExercise={setSelectedExerciseId}
          restTimerSlot={singleRestTimer}
        />
      )}

      {/* Main Split Workspace */}
      <div className="fb-logger-shell">
        {isDesktop && (
          <ExerciseQueueSidebar
            exercises={exercises}
            selectedExerciseId={activeExercise?.exerciseId || ''}
            benchmarks={benchmarks}
            readOnly={adapter.readOnly}
            onSelectExercise={setSelectedExerciseId}
            restTimerSlot={singleRestTimer}
          />
        )}

        <main className="fb-focus-workspace">
          {activeExercise ? (
            <ExerciseFocusCard
              exercise={activeExercise}
              exerciseIndex={selectedIdx}
              totalExercises={exercises.length}
              benchmark={benchmarks[activeExercise.exerciseId]}
              readOnly={adapter.readOnly}
              nextIncompleteExercise={nextIncompleteExercise}
              allWorkoutExercisesDone={allWorkoutExercisesDone}
              hasAnyLoggedSets={completedSetsCount > 0}
              onSelectExercise={setSelectedExerciseId}
              onFinishWorkout={openFinishRecap}
              onUpdateSetField={handleUpdateSetField}
              onToggleSetComplete={handleToggleSetComplete}
              onAddSet={handleAddSet}
              onDeleteSet={handleDeleteSet}
              onResetFirstSet={handleResetFirstSet}
              onApplyBatchWeightDelta={handleApplyBatchWeightDelta}
              onMatchLastSession={handleMatchLastSession}
            />
          ) : (
            <div className="fb-focus-card" style={{ textAlign: 'center', padding: 36 }}>
              <p style={{ margin: 0, color: 'var(--fb-text-muted)' }}>
                No exercises scheduled for this workout day.
              </p>
            </div>
          )}
        </main>
      </div>

      {/* Finish Workout Summary Recap Modal */}
      {summaryPayload && (
        <WorkoutSummaryModal
          summary={summaryPayload}
          submitting={isFinishing}
          allowOptionalNotes={adapter.allowOptionalNotes}
          notes={adapter.notes}
          onNotesChange={adapter.onNotesChange}
          onConfirmFinish={confirmFinish}
          onCancel={() => setSummaryPayload(null)}
        />
      )}

      {/* Quit Confirmation Modal */}
      {showQuitModal && (
        <div className="fb-logger-modal-overlay" role="dialog" aria-modal="true" aria-label="Leave Workout">
          <div className="fb-logger-modal">
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Leave Workout Session?</h3>
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--fb-text-secondary)' }}>
              You have {completedSetsCount} completed set{completedSetsCount === 1 ? '' : 's'} logged.
              Would you like to save your progress or discard this session?
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                className="fb-logger-finish-btn"
                onClick={async () => {
                  setShowQuitModal(false);
                  await flushPendingUpdates();
                  adapter.onQuitSession(
                    'save_exit',
                    buildWorkoutFinishPayload(exercises, benchmarks, elapsedSeconds)
                  );
                }}
              >
                Save Progress & Exit
              </button>
              <button
                type="button"
                className="fb-logger-icon-btn"
                style={{
                  justifyContent: 'center',
                  color: 'var(--fb-danger-text)',
                  borderColor: 'var(--fb-danger-border)',
                  background: 'var(--fb-danger-bg)',
                }}
                onClick={() => {
                  setShowQuitModal(false);
                  adapter.onQuitSession(
                    'discard',
                    buildWorkoutFinishPayload(exercises, benchmarks, elapsedSeconds)
                  );
                }}
              >
                Discard Session
              </button>
              <button
                type="button"
                className="fb-logger-icon-btn"
                style={{ justifyContent: 'center' }}
                onClick={() => setShowQuitModal(false)}
              >
                Continue Working Out
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
