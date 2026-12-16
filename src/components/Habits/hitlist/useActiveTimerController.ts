import { useCallback, useEffect, useRef, useState } from 'react';
import { Habit } from '../../../types/database.types';
import {
  createManualHabitSession,
  discardActiveHabitSession,
  fetchAllActiveHabitSessions,
  pauseHabitSession,
  resumeHabitSession,
  startHabitSession,
  stopHabitSessionWithNote,
  updateActiveHabitSessionNote,
} from '../../../services/habitService';
import { clock } from '../../../services/clock';
import { formatDateKey } from '../../../services/streakService';
import { REALTIME_EVENTS } from '../../../services/realtimeService';
import { DiscardedSessionSnapshot, FocusPacerPreset } from './hitlistTypes';
import { playFocusBlockChime, unlockFocusChime } from './focusChime';

export interface ActiveTimerState {
  habitId: string;
  status: 'running' | 'paused';
  startedAt: string;
  accumulatedSeconds: number;
  lastTickTimestamp: number;
  dateKey: string;
  activeSessionId?: string;
  note?: string | null;
}

const TIMER_STORAGE_PREFIX = 'fitbee_active_habit_timer_';
const PACER_STORAGE_PREFIX = 'fitbee_habit_pacer_';

function loadStoredTimer(userId: string): ActiveTimerState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${TIMER_STORAGE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveTimerState;
    return parsed?.habitId ? parsed : null;
  } catch {
    return null;
  }
}

function saveStoredTimer(userId: string, timer: ActiveTimerState | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!timer) localStorage.removeItem(`${TIMER_STORAGE_PREFIX}${userId}`);
    else localStorage.setItem(`${TIMER_STORAGE_PREFIX}${userId}`, JSON.stringify(timer));
  } catch {
    // ignore storage quota errors
  }
}

function loadStoredPacer(userId: string, habitId: string): FocusPacerPreset {
  if (typeof window === 'undefined' || !habitId) return null;
  try {
    const raw = localStorage.getItem(`${PACER_STORAGE_PREFIX}${userId}_${habitId}`);
    if (raw === '25' || raw === '45' || raw === '90') return Number(raw) as FocusPacerPreset;
  } catch {
    // ignore
  }
  return null;
}

function saveStoredPacer(userId: string, habitId: string, preset: FocusPacerPreset): void {
  if (typeof window === 'undefined' || !habitId) return;
  try {
    if (preset === null) localStorage.removeItem(`${PACER_STORAGE_PREFIX}${userId}_${habitId}`);
    else localStorage.setItem(`${PACER_STORAGE_PREFIX}${userId}_${habitId}`, String(preset));
  } catch {
    // ignore
  }
}

export function computeElapsedFromTimer(timer: ActiveTimerState | null): number {
  if (!timer) return 0;
  if (timer.status === 'paused') return timer.accumulatedSeconds;
  const delta = Math.max(0, Math.floor((Date.now() - timer.lastTickTimestamp) / 1000));
  return timer.accumulatedSeconds + delta;
}

/**
 * Splits running elapsed seconds at local midnight so live Today progress never shows yesterday's tail
 */
export function getTodaySliceOfElapsed(timer: ActiveTimerState | null, todayKey: string): number {
  if (!timer) return 0;
  const total = computeElapsedFromTimer(timer);
  if (timer.dateKey === todayKey) return total;
  // Started on an earlier local date: count seconds since local 00:00:00 today if still running
  if (timer.status === 'paused') return 0;
  const midnightToday = new Date(`${todayKey}T00:00:00`);
  const resumeMs = timer.lastTickTimestamp;
  if (midnightToday.getTime() > resumeMs) {
    return Math.max(0, Math.floor((Date.now() - midnightToday.getTime()) / 1000));
  }
  return total;
}

export function useActiveTimerController(params: {
  userId: string;
  habits: Habit[];
  todayKey: string;
  onSessionsMutated?: () => void;
}) {
  const { userId, habits, todayKey, onSessionsMutated } = params;

  const [activeTimer, setActiveTimerState] = useState<ActiveTimerState | null>(() =>
    loadStoredTimer(userId)
  );
  const [liveElapsedSeconds, setLiveElapsedSeconds] = useState<number>(() =>
    computeElapsedFromTimer(loadStoredTimer(userId))
  );
  const [pacerPreset, setPacerPresetState] = useState<FocusPacerPreset>(() => {
    const stored = loadStoredTimer(userId);
    return stored ? loadStoredPacer(userId, stored.habitId) : null;
  });

  const [sessionNote, setSessionNoteState] = useState<string>(() => loadStoredTimer(userId)?.note || '');
  const [isStartingHabitId, setIsStartingHabitId] = useState<string | null>(null);
  const [isStoppingHabitId, setIsStoppingHabitId] = useState<string | null>(null);
  const [pendingConfirmShortStop, setPendingConfirmShortStop] = useState<{
    habitId: string;
    elapsedSeconds: number;
  } | null>(null);
  const [discardedToast, setDiscardedToast] = useState<DiscardedSessionSnapshot | null>(null);
  const [timerError, setTimerError] = useState<string | null>(null);

  const chimeFiredRef = useRef<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setActiveTimer = useCallback(
    (next: ActiveTimerState | null) => {
      setActiveTimerState(next);
      saveStoredTimer(userId, next);
    },
    [userId]
  );

  const syncFromDb = useCallback(async () => {
    if (!userId) return;
    try {
      const sessions = await fetchAllActiveHabitSessions(userId);
      const current = sessions[0] || null;
      if (current) {
        const next: ActiveTimerState = {
          habitId: current.habit_id,
          status: current.status === 'RUNNING' ? 'running' : 'paused',
          startedAt: current.started_at,
          accumulatedSeconds: current.accumulated_seconds || 0,
          lastTickTimestamp: current.last_resumed_at
            ? new Date(current.last_resumed_at).getTime()
            : clock.now().getTime(),
          dateKey: current.date,
          activeSessionId: current.id,
          note: current.note || '',
        };
        setActiveTimer(next);
        setLiveElapsedSeconds(computeElapsedFromTimer(next));
        setSessionNoteState(current.note || '');
        setPacerPresetState(loadStoredPacer(userId, current.habit_id));
      } else {
        setActiveTimer(null);
        setLiveElapsedSeconds(0);
      }
    } catch (err) {
      console.warn('Could not sync active timer from DB:', err);
    }
  }, [userId, setActiveTimer]);

  useEffect(() => {
    syncFromDb();
  }, [syncFromDb]);

  useEffect(() => {
    const handleActiveEvent = () => {
      void syncFromDb();
    };
    window.addEventListener(REALTIME_EVENTS.ACTIVE_TIMER_UPDATED, handleActiveEvent);
    return () => window.removeEventListener(REALTIME_EVENTS.ACTIVE_TIMER_UPDATED, handleActiveEvent);
  }, [syncFromDb]);

  // Live tick + focus-block pacer chime check
  useEffect(() => {
    const tick = () => {
      if (!activeTimer) return;
      const secs = computeElapsedFromTimer(activeTimer);
      setLiveElapsedSeconds(secs);

      if (
        pacerPreset &&
        activeTimer.status === 'running' &&
        secs >= pacerPreset * 60
      ) {
        const chimeKey = `${activeTimer.activeSessionId || activeTimer.startedAt}_${pacerPreset}`;
        if (chimeFiredRef.current !== chimeKey) {
          chimeFiredRef.current = chimeKey;
          playFocusBlockChime();
        }
      }
    };

    tick();
    let intervalId: ReturnType<typeof setInterval> | undefined;
    if (activeTimer?.status === 'running') {
      intervalId = setInterval(tick, 500);
    }

    const onFocus = () => tick();
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('focus', onFocus);
    return () => {
      if (intervalId) clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('focus', onFocus);
    };
  }, [activeTimer, pacerPreset]);

  const setPacerPreset = useCallback(
    (habitId: string, preset: FocusPacerPreset) => {
      unlockFocusChime();
      chimeFiredRef.current = null;
      setPacerPresetState(preset);
      saveStoredPacer(userId, habitId, preset);
    },
    [userId]
  );

  const setSessionNote = useCallback(
    (nextNote: string) => {
      setSessionNoteState(nextNote);
      if (activeTimer) {
        const updated = { ...activeTimer, note: nextNote };
        setActiveTimer(updated);
        if (noteDebounceRef.current) clearTimeout(noteDebounceRef.current);
        noteDebounceRef.current = setTimeout(() => {
          void updateActiveHabitSessionNote(userId, activeTimer.habitId, nextNote);
        }, 450);
      }
    },
    [activeTimer, setActiveTimer, userId]
  );

  const discardCurrent = useCallback(
    async (elapsedAtStop: number) => {
      if (!activeTimer) return;
      const habit = habits.find((h) => h.id === activeTimer.habitId);
      const snapshot: DiscardedSessionSnapshot | null = habit
        ? {
            habit,
            dateStr: activeTimer.dateKey || formatDateKey(clock.now()),
            startedAtIso: activeTimer.startedAt,
            endedAtIso: clock.now().toISOString(),
            durationSeconds: Math.max(1, elapsedAtStop),
            note: sessionNote.trim() || null,
          }
        : null;

      setIsStoppingHabitId(activeTimer.habitId);
      try {
        await discardActiveHabitSession(userId, activeTimer.habitId, activeTimer.activeSessionId);
        setActiveTimer(null);
        setLiveElapsedSeconds(0);
        setSessionNoteState('');
        setPendingConfirmShortStop(null);

        if (snapshot && elapsedAtStop < 10) {
          setDiscardedToast(snapshot);
          if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
          toastTimerRef.current = setTimeout(() => setDiscardedToast(null), 6500);
        }
        onSessionsMutated?.();
      } catch (err: any) {
        setTimerError(err?.message || 'Could not discard timer.');
      } finally {
        setIsStoppingHabitId(null);
      }
    },
    [activeTimer, habits, sessionNote, setActiveTimer, userId, onSessionsMutated]
  );

  const commitStop = useCallback(
    async (timerToStop: ActiveTimerState, noteText: string) => {
      const endedIso = clock.now().toISOString();
      setIsStoppingHabitId(timerToStop.habitId);
      setTimerError(null);
      try {
        await stopHabitSessionWithNote(
          userId,
          timerToStop.habitId,
          endedIso,
          timerToStop.activeSessionId,
          noteText,
          timerToStop.startedAt
        );
        setActiveTimer(null);
        setLiveElapsedSeconds(0);
        setSessionNoteState('');
        setPendingConfirmShortStop(null);
        onSessionsMutated?.();
        return true;
      } catch (err: any) {
        setTimerError(err?.message || 'Failed to save session. Please try Stop again.');
        return false;
      } finally {
        setIsStoppingHabitId(null);
      }
    },
    [setActiveTimer, userId, onSessionsMutated]
  );

  const handleStop = useCallback(
    async (forceSave = false) => {
      if (!activeTimer || isStoppingHabitId) return false;
      const elapsed = computeElapsedFromTimer(activeTimer);

      if (!forceSave) {
        if (elapsed < 10) {
          await discardCurrent(elapsed);
          return true;
        }
        if (elapsed < 60) {
          // Pause while user chooses Save vs Discard for 10s-59s session
          if (activeTimer.status === 'running') {
            await pauseHabitSession(userId, activeTimer.habitId).catch(() => {});
            setActiveTimer({
              ...activeTimer,
              status: 'paused',
              accumulatedSeconds: elapsed,
            });
          }
          setPendingConfirmShortStop({ habitId: activeTimer.habitId, elapsedSeconds: elapsed });
          return false;
        }
      }

      return commitStop(activeTimer, sessionNote);
    },
    [activeTimer, isStoppingHabitId, discardCurrent, userId, setActiveTimer, commitStop, sessionNote]
  );

  const handleStart = useCallback(
    async (habitId: string, presetOverride?: FocusPacerPreset) => {
      if (isStartingHabitId || isStoppingHabitId) return;
      unlockFocusChime();
      setTimerError(null);
      setPendingConfirmShortStop(null);
      setDiscardedToast(null);

      if (activeTimer && activeTimer.habitId !== habitId) {
        const ok = await handleStop(true);
        if (!ok) return;
      }

      if (presetOverride !== undefined) {
        setPacerPreset(habitId, presetOverride);
      } else {
        setPacerPresetState(loadStoredPacer(userId, habitId));
      }

      const nowDate = clock.now();
      const startedIso = nowDate.toISOString();
      const optimistic: ActiveTimerState = {
        habitId,
        status: 'running',
        startedAt: startedIso,
        accumulatedSeconds: 0,
        lastTickTimestamp: nowDate.getTime(),
        dateKey: todayKey,
        note: sessionNote || null,
      };
      setIsStartingHabitId(habitId);
      setActiveTimer(optimistic);
      setLiveElapsedSeconds(0);
      chimeFiredRef.current = null;

      try {
        const saved = await startHabitSession(userId, habitId, todayKey, startedIso, sessionNote);
        if (saved?.id) {
          setActiveTimer({ ...optimistic, activeSessionId: saved.id });
        }
      } catch (err: any) {
        setTimerError(err?.message || 'Could not start timer.');
        setActiveTimer(null);
      } finally {
        setIsStartingHabitId(null);
      }
    },
    [
      activeTimer,
      handleStop,
      isStartingHabitId,
      isStoppingHabitId,
      sessionNote,
      setActiveTimer,
      setPacerPreset,
      todayKey,
      userId,
    ]
  );

  const handlePause = useCallback(async () => {
    if (!activeTimer || activeTimer.status !== 'running') return;
    const elapsed = computeElapsedFromTimer(activeTimer);
    setActiveTimer({ ...activeTimer, status: 'paused', accumulatedSeconds: elapsed });
    setLiveElapsedSeconds(elapsed);
    try {
      await pauseHabitSession(userId, activeTimer.habitId);
    } catch (err) {
      console.warn('Pause sync error:', err);
    }
  }, [activeTimer, setActiveTimer, userId]);

  const handleResume = useCallback(async () => {
    if (!activeTimer || activeTimer.status !== 'paused') return;
    unlockFocusChime();
    const nowMs = clock.now().getTime();
    setActiveTimer({ ...activeTimer, status: 'running', lastTickTimestamp: nowMs });
    setPendingConfirmShortStop(null);
    try {
      await resumeHabitSession(userId, activeTimer.habitId);
    } catch (err) {
      console.warn('Resume sync error:', err);
    }
  }, [activeTimer, setActiveTimer, userId]);

  const handleKeepDiscarded = useCallback(async () => {
    if (!discardedToast) return;
    const snap = discardedToast;
    setDiscardedToast(null);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    await createManualHabitSession({
      userId,
      habit: snap.habit,
      dateStr: snap.dateStr,
      startedAtIso: snap.startedAtIso,
      endedAtIso: snap.endedAtIso,
      durationSeconds: snap.durationSeconds,
      note: snap.note,
    });
    onSessionsMutated?.();
  }, [discardedToast, userId, onSessionsMutated]);

  return {
    activeTimer,
    liveElapsedSeconds,
    todayLiveElapsedSeconds: getTodaySliceOfElapsed(activeTimer, todayKey),
    pacerPreset,
    setPacerPreset,
    sessionNote,
    setSessionNote,
    isStartingHabitId,
    isStoppingHabitId,
    pendingConfirmShortStop,
    discardedToast,
    dismissDiscardedToast: () => setDiscardedToast(null),
    handleKeepDiscarded,
    timerError,
    handleStart,
    handlePause,
    handleResume,
    handleStop,
    discardCurrent: () =>
      discardCurrent(computeElapsedFromTimer(activeTimer)),
  };
}
