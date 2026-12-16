import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Profile, Habit, HabitLog, HabitSession } from '../../types/database.types';
import {
  fetchUserHabits,
  fetchHabitDataForDate,
  toggleChecklistHabit,
  calculateHabitStreak,
  calculateAllHabitStreaks,
  formatDuration,
  formatDurationShort,
  formatTimeAmPm,
  fetchAllActiveHabitSessions,
  startHabitSession,
  pauseHabitSession,
  resumeHabitSession,
  stopHabitSession,
} from '../../services/habitService';
import { clock } from '../../services/clock';
import { formatDateKey } from '../../services/streakService';
import { useClock } from '../../hooks/useClock';
import { CreateHabitModal } from './CreateHabitModal';
import { EditHabitModal } from './EditHabitModal';
import { HabitStreakCalendar } from './HabitStreakCalendar';
import { HabitFourWeekChart } from './HabitFourWeekChart';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import '../Home/home.css';

export function formatTimerClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

export function getOrdinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

interface DailyHitlistPageProps {
  profile: Profile;
  onBack: () => void;
}

interface ActiveTimerState {
  habitId: string;
  status: 'running' | 'paused';
  startedAt: string; // ISO string
  accumulatedSeconds: number; // Seconds prior to current unpaused interval
  lastTickTimestamp: number; // ms timestamp of last resume
  dateKey: string; // YYYY-MM-DD
  activeSessionId?: string; // Authoritative DB UUID from active_habit_sessions
}

const TIMER_STORAGE_KEY_PREFIX = 'fitbee_active_habit_timer_';

function getStoredTimer(userId: string, _todayKey?: string): ActiveTimerState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${TIMER_STORAGE_KEY_PREFIX}${userId}`);
    if (raw) {
      const parsed: ActiveTimerState = JSON.parse(raw);
      if (parsed.habitId) {
        return parsed;
      }
    }
  } catch (_) {}
  return null;
}

function saveStoredTimer(userId: string, timer: ActiveTimerState | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!timer) {
      localStorage.removeItem(`${TIMER_STORAGE_KEY_PREFIX}${userId}`);
    } else {
      localStorage.setItem(`${TIMER_STORAGE_KEY_PREFIX}${userId}`, JSON.stringify(timer));
    }
  } catch (_) {}
}

function calculateCurrentElapsed(timer: ActiveTimerState | null): number {
  if (!timer) return 0;
  if (timer.status === 'paused') return timer.accumulatedSeconds;
  const nowMs = Date.now();
  const delta = Math.max(0, Math.floor((nowMs - timer.lastTickTimestamp) / 1000));
  return timer.accumulatedSeconds + delta;
}

export const DailyHitlistPage: React.FC<DailyHitlistPageProps> = ({ profile, onBack }) => {
  const { now } = useClock();
  const todayKey = formatDateKey(now);

  const [habits, setHabits] = useState<Habit[]>([]);
  const [todayLogs, setTodayLogs] = useState<Record<string, HabitLog>>({});
  const [todaySessions, setTodaySessions] = useState<Record<string, HabitSession[]>>({});
  const [streaksMap, setStreaksMap] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState<boolean>(true);

  // Accordion: which habit's streak history is expanded
  const [expandedHabitId, setExpandedHabitId] = useState<string | null>(null);
  const [habitMonthViews, setHabitMonthViews] = useState<Record<string, { year: number; month: number }>>({});

  // Modal states
  const [isCreateModalOpen, setIsCreateModalOpen] = useState<boolean>(false);
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);

  // Active Live Timer State (Persisted in localStorage with timestamp deltas)
  const [activeTimer, setActiveTimerState] = useState<ActiveTimerState | null>(() =>
    getStoredTimer(profile.id, todayKey)
  );
  const [liveElapsedSeconds, setLiveElapsedSeconds] = useState<number>(() =>
    calculateCurrentElapsed(getStoredTimer(profile.id, todayKey))
  );
  const [isStartingHabitId, setIsStartingHabitId] = useState<string | null>(null);
  const [isStoppingHabitId, setIsStoppingHabitId] = useState<string | null>(null);
  const [stopError, setStopError] = useState<string | null>(null);
  const [errorHabitId, setErrorHabitId] = useState<string | null>(null);

  const setActiveTimer = (timer: ActiveTimerState | null) => {
    setActiveTimerState(timer);
    saveStoredTimer(profile.id, timer);
  };

  const timerIntervalRef = useRef<any>(null);

  // Track previous dateKey to detect midnight reset
  const prevDateKeyRef = useRef<string>(todayKey);

  // ─────────────────────────────────────────────────────────────
  // Load Habits & Today's Data
  // ─────────────────────────────────────────────────────────────
  const loadAllData = useCallback(async () => {
    try {
      const userHabits = await fetchUserHabits(profile.id);
      setHabits(userHabits);

      const todayData = await fetchHabitDataForDate(profile.id, todayKey);
      setTodayLogs(todayData.logs);
      setTodaySessions(todayData.sessions);

      // Compute streaks for all habits in a single batched query
      const streakResults = await calculateAllHabitStreaks(userHabits, profile.id, now);
      const streaks: Record<string, number> = {};
      userHabits.forEach((h) => {
        streaks[h.id] = streakResults[h.id]?.currentStreak ?? 0;
      });
      setStreaksMap(streaks);
    } catch (err) {
      console.error('Failed to load Daily Hitlist data:', err);
    } finally {
      setLoading(false);
    }
  }, [profile.id, todayKey, now]);

  // Load active timer from Supabase active_habit_sessions (preserving cross-midnight timers)
  const loadActiveTimer = useCallback(async () => {
    try {
      const activeSessions = await fetchAllActiveHabitSessions(profile.id);
      const currentActive = activeSessions[0] || null;
      if (currentActive) {
        const timerState: ActiveTimerState = {
          habitId: currentActive.habit_id,
          status: currentActive.status === 'RUNNING' ? 'running' : 'paused',
          startedAt: currentActive.started_at,
          accumulatedSeconds: currentActive.accumulated_seconds || 0,
          lastTickTimestamp: currentActive.last_resumed_at
            ? new Date(currentActive.last_resumed_at).getTime()
            : clock.now().getTime(),
          dateKey: currentActive.date,
          activeSessionId: currentActive.id,
        };
        setActiveTimer(timerState);
        setLiveElapsedSeconds(calculateCurrentElapsed(timerState));
      } else {
        setActiveTimer(null);
        setLiveElapsedSeconds(0);
      }
    } catch (err) {
      console.warn('Could not load active habit session from DB:', err);
    }
  }, [profile.id]);

  useEffect(() => {
    loadAllData();
    loadActiveTimer();
  }, [loadAllData, loadActiveTimer]);

  // Listen for cross-device Realtime updates to habits, logs, and timer sessions
  useEffect(() => {
    const handleHabitsSync = () => {
      loadAllData();
      loadActiveTimer();
    };

    const handleActiveTimerSync = (event: any) => {
      const payload = event?.detail?.payload;
      if (!payload) {
        loadActiveTimer();
        return;
      }

      if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
        const row = payload.new;
        if (row) {
          const timerState: ActiveTimerState = {
            habitId: row.habit_id,
            status: row.status === 'RUNNING' ? 'running' : 'paused',
            startedAt: row.started_at,
            accumulatedSeconds: row.accumulated_seconds || 0,
            lastTickTimestamp: row.last_resumed_at
              ? new Date(row.last_resumed_at).getTime()
              : clock.now().getTime(),
            dateKey: row.date,
            activeSessionId: row.id,
          };
          setActiveTimer(timerState);
          setLiveElapsedSeconds(calculateCurrentElapsed(timerState));
        }
      } else if (payload.eventType === 'DELETE') {
        if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
        setActiveTimer(null);
        setLiveElapsedSeconds(0);
        loadAllData();
      }
    };

    window.addEventListener(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, handleHabitsSync);
    window.addEventListener(REALTIME_EVENTS.HABIT_LOGS_UPDATED, handleHabitsSync);
    window.addEventListener(REALTIME_EVENTS.HABITS_UPDATED, handleHabitsSync);
    window.addEventListener(REALTIME_EVENTS.ACTIVE_TIMER_UPDATED, handleActiveTimerSync);

    return () => {
      window.removeEventListener(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, handleHabitsSync);
      window.removeEventListener(REALTIME_EVENTS.HABIT_LOGS_UPDATED, handleHabitsSync);
      window.removeEventListener(REALTIME_EVENTS.HABITS_UPDATED, handleHabitsSync);
      window.removeEventListener(REALTIME_EVENTS.ACTIVE_TIMER_UPDATED, handleActiveTimerSync);
    };
  }, [loadAllData, loadActiveTimer]);

  // ─────────────────────────────────────────────────────────────
  // Midnight Reset Handling: Reload fresh data without killing active timer
  // ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (prevDateKeyRef.current !== todayKey) {
      // Date changed (crossed 12:00 AM midnight or time machine shifted)
      prevDateKeyRef.current = todayKey;
      // Reload fresh data for the new day while keeping any live active timer intact
      loadAllData();
      loadActiveTimer();
    }
  }, [todayKey, loadAllData, loadActiveTimer]);

  // ─────────────────────────────────────────────────────────────
  // Live Timer Interval & Background/Visibility Sync
  // ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const syncTime = () => {
      if (activeTimer) {
        setLiveElapsedSeconds(calculateCurrentElapsed(activeTimer));
      }
    };

    syncTime();

    if (activeTimer && activeTimer.status === 'running') {
      timerIntervalRef.current = setInterval(syncTime, 500);
    } else {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    }

    // Immediately recalculate on returning from background or focusing window
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncTime();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', syncTime);

    return () => {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', syncTime);
    };
  }, [activeTimer]);

  // ─────────────────────────────────────────────────────────────
  // Timer Actions: Start, Pause, Resume, Stop
  // ─────────────────────────────────────────────────────────────
  const handleStartTimer = async (habitId: string) => {
    if (isStartingHabitId || isStoppingHabitId) return;

    if (activeTimer && activeTimer.habitId !== habitId) {
      const stoppedOk = await handleStopTimer();
      if (!stoppedOk) return;
    }

    const startedIso = clock.now().toISOString();
    const newTimer: ActiveTimerState = {
      habitId,
      status: 'running',
      startedAt: startedIso,
      accumulatedSeconds: 0,
      lastTickTimestamp: clock.now().getTime(),
      dateKey: todayKey,
    };
    setIsStartingHabitId(habitId);
    setActiveTimer(newTimer);
    setLiveElapsedSeconds(0);
    setStopError(null);
    setErrorHabitId(null);

    try {
      const persisted = await startHabitSession(profile.id, habitId, todayKey, startedIso);
      if (persisted?.id) {
        setActiveTimer({
          ...newTimer,
          activeSessionId: persisted.id,
        });
      }
    } catch (err) {
      console.error('Failed to persist start session to Supabase:', err);
      setActiveTimer(null);
      setLiveElapsedSeconds(0);
      setErrorHabitId(habitId);
      setStopError('Could not start timer session. Please check your connection and try again.');
    } finally {
      setIsStartingHabitId(null);
    }
  };

  const handlePauseTimer = async () => {
    if (!activeTimer || activeTimer.status !== 'running' || isStartingHabitId || isStoppingHabitId) return;
    const prevTimer = activeTimer;
    const nowMs = clock.now().getTime();
    const delta = Math.max(0, Math.floor((nowMs - activeTimer.lastTickTimestamp) / 1000));
    const newAccum = activeTimer.accumulatedSeconds + delta;

    const pausedTimer: ActiveTimerState = {
      ...activeTimer,
      status: 'paused',
      accumulatedSeconds: newAccum,
      lastTickTimestamp: nowMs,
    };
    setActiveTimer(pausedTimer);
    setLiveElapsedSeconds(newAccum);
    setStopError(null);
    setErrorHabitId(null);

    try {
      await pauseHabitSession(profile.id, activeTimer.habitId);
    } catch (err) {
      console.error('Failed to persist pause session to Supabase:', err);
      setActiveTimer(prevTimer);
      setLiveElapsedSeconds(calculateCurrentElapsed(prevTimer));
      setErrorHabitId(prevTimer.habitId);
      setStopError('Could not pause timer. Check your connection and try again.');
    }
  };

  const handleResumeTimer = async () => {
    if (!activeTimer || activeTimer.status !== 'paused' || isStartingHabitId || isStoppingHabitId) return;
    const prevTimer = activeTimer;
    const resumedTimer: ActiveTimerState = {
      ...activeTimer,
      status: 'running',
      lastTickTimestamp: clock.now().getTime(),
    };
    setActiveTimer(resumedTimer);
    setLiveElapsedSeconds(resumedTimer.accumulatedSeconds);
    setStopError(null);
    setErrorHabitId(null);

    try {
      await resumeHabitSession(profile.id, activeTimer.habitId);
    } catch (err) {
      console.error('Failed to persist resume session to Supabase:', err);
      setActiveTimer(prevTimer);
      setLiveElapsedSeconds(calculateCurrentElapsed(prevTimer));
      setErrorHabitId(prevTimer.habitId);
      setStopError('Could not resume timer. Check your connection and try again.');
    }
  };

  const handleStopTimer = async (): Promise<boolean> => {
    if (!activeTimer || isStoppingHabitId || isStartingHabitId === activeTimer.habitId) return false;

    const timerToStop = activeTimer;
    const habitId = timerToStop.habitId;
    const endedIso = clock.now().toISOString();

    setIsStoppingHabitId(habitId);
    setStopError(null);
    setErrorHabitId(null);

    try {
      // Pass activeSessionId to guarantee database-level 1:1 idempotent stop
      const { session, log } = await stopHabitSession(
        profile.id,
        habitId,
        endedIso,
        timerToStop.activeSessionId
      );

      // Only reset timer once server persistence is confirmed!
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      setActiveTimer(null);
      setLiveElapsedSeconds(0);

      if (session) {
        setTodaySessions((prev) => {
          const prevList = prev[habitId] || [];
          if (prevList.some((s) => s.id === session.id)) return prev;
          return {
            ...prev,
            [habitId]: [...prevList, session],
          };
        });
        if (log) {
          setTodayLogs((prev) => ({
            ...prev,
            [habitId]: log,
          }));
        }

        // Refresh streak in background
        const currentHabit = habits.find((h) => h.id === habitId);
        if (currentHabit) {
          calculateHabitStreak(currentHabit, profile.id, now).then(({ currentStreak }) => {
            setStreaksMap((prev) => ({ ...prev, [habitId]: currentStreak }));
          });
        }
      }
      return true;
    } catch (err: any) {
      console.error('Failed to stop habit session:', err);
      // PRESERVE TIMER STATE ON FAILURE so user never loses their tracked time!
      setErrorHabitId(habitId);
      setStopError('Could not save session. Your active timer was preserved. Please tap Stop again.');
      return false;
    } finally {
      setIsStoppingHabitId(null);
    }
  };

  // ─────────────────────────────────────────────────────────────
  // Checklist Toggle
  // ─────────────────────────────────────────────────────────────
  const handleToggleChecklist = async (habitId: string) => {
    const currentLog = todayLogs[habitId];
    const newStatus = !currentLog?.is_completed;
    const activeDateKey = formatDateKey(now);

    // Optimistic UI update
    setTodayLogs((prev) => ({
      ...prev,
      [habitId]: {
        ...(prev[habitId] || {
          id: `tmp_${Date.now()}`,
          user_id: profile.id,
          habit_id: habitId,
          date: activeDateKey,
          target_duration_seconds: null,
          actual_duration_seconds: 0,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
        is_completed: newStatus,
        completed_at: newStatus ? new Date().toISOString() : null,
      },
    }));

    try {
      await toggleChecklistHabit(profile.id, habitId, activeDateKey, newStatus);
      await loadAllData();
    } catch (err) {
      console.error('Failed to toggle checklist habit:', err);
    }
  };

  const formattedToday = now.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  if (loading) {
    return (
      <div className="fb-page-container" style={{ padding: '48px 24px', textAlign: 'center', color: 'var(--fb-text-secondary)' }}>
        Loading Your Daily Hitlist...
      </div>
    );
  }

  return (
    <div className="fb-page-container fitbee-page-enter">
      {/* ── Back to Habit Tab Button ── */}
      <button
        type="button"
        onClick={onBack}
        style={{
          background: 'none',
          border: 'none',
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          fontFamily: 'inherit',
          fontSize: 14,
          fontWeight: 600,
          color: 'var(--fb-text-secondary)',
          padding: 0,
          marginBottom: 18,
        }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M19 12H5M12 19l-7-7 7-7" />
        </svg>
        Back to Habits
      </button>

      {/* ── Header with + Button ── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 22 }}>
        <div>
          <h1 style={{ fontSize: 26, fontWeight: 750, color: 'var(--fb-text)', margin: 0, letterSpacing: '-0.02em' }}>
            Your Daily Hitlist
          </h1>
          <p style={{ fontSize: 13.5, color: 'var(--fb-text-secondary)', margin: '4px 0 0', fontWeight: 500 }}>
            {formattedToday}
          </p>
        </div>

        <button
          id="add-habit-plus-btn"
          type="button"
          onClick={() => setIsCreateModalOpen(true)}
          title="Create Daily Habit"
          style={{
            width: 42,
            height: 42,
            borderRadius: '50%',
            border: 'none',
            backgroundColor: 'var(--fb-accent)',
            color: 'var(--fb-accent-on)',
            fontSize: 22,
            fontWeight: 500,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            boxShadow: 'var(--fb-shadow-sm)',
            transition: 'all 120ms ease',
          }}
        >
          +
        </button>
      </div>

      {/* ── Empty State (Section 2) ── */}
      {habits.length === 0 ? (
        <div
          className="hd-card"
          style={{
            padding: '40px 24px',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 14,
            marginBottom: 24,
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 14,
              backgroundColor: 'var(--fb-accent-soft)',
              border: '1px solid var(--fb-accent-soft-border)',
              color: 'var(--fb-accent-text)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 11l3 3L22 4" />
              <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
            </svg>
          </div>

          <div>
            <h3 style={{ fontSize: 17, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
              Create daily checklist habit
            </h3>
            <p style={{ fontSize: 13, color: 'var(--fb-text-secondary)', margin: '6px 0 0', maxWidth: 320 }}>
              Build daily consistency with personal checklist tasks or cumulative timed goals.
            </p>
          </div>

          <button
            id="create-first-habit-btn"
            type="button"
            onClick={() => setIsCreateModalOpen(true)}
            style={{
              marginTop: 4,
              padding: '12px 24px',
              borderRadius: 12,
              border: 'none',
              backgroundColor: 'var(--fb-accent)',
              color: 'var(--fb-accent-on)',
              fontSize: 14,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              boxShadow: 'var(--fb-shadow-sm)',
              transition: 'all 150ms ease',
            }}
          >
            <span style={{ fontSize: 18, lineHeight: 1 }}>+</span>
            <span>Create First Habit</span>
          </button>
        </div>
      ) : (
        /* ── Active Hitlist Tasks (Section 3, 10, 11, 12, 13) ── */
        <div className="fb-cards-auto-grid" style={{ marginBottom: 32, alignItems: 'start' }}>
          {habits.map((habit) => {
            const isTimed = habit.type === 'DURATION';
            const log = todayLogs[habit.id];
            const sessions = todaySessions[habit.id] || [];

            // Cumulative duration logged today
            const loggedDuration = sessions.reduce((acc, s) => acc + s.duration_seconds, 0);
            const targetDuration = habit.target_duration_seconds || 0;

            const isThisTimerActive = activeTimer?.habitId === habit.id;
            const currentLiveSessionSeconds = isThisTimerActive ? liveElapsedSeconds : 0;
            const isStartPending = isStartingHabitId === habit.id;

            // Keep green completion badge strictly synchronized with saved Today's Total
            const isTargetReached = isTimed
              ? (targetDuration > 0 && loggedDuration >= targetDuration)
              : Boolean(log?.is_completed);
            const liveMeetsTarget =
              isTimed && targetDuration > 0 && !isTargetReached && loggedDuration + currentLiveSessionSeconds >= targetDuration;

            return (
              <div
                key={habit.id}
                className="hd-card"
                style={{
                  padding: '18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                  border: isTargetReached ? '1.5px solid var(--fb-success-border)' : '1px solid var(--fb-border)',
                  backgroundColor: isTargetReached ? 'var(--fb-success-soft)' : 'var(--fb-surface)',
                  transition: 'border-color 200ms ease',
                }}
              >
                {/* Top Row: Habit Name & Edit Button */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 18, color: 'var(--fb-accent-text)' }}>{isTimed ? '⏱️' : '✓'}</span>
                    <div>
                      <h3 style={{ fontSize: 16, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
                        {habit.name}
                      </h3>
                      <p style={{ fontSize: 12, color: 'var(--fb-text-secondary)', margin: '2px 0 0' }}>
                        {isTimed ? `Daily target: ${formatDuration(targetDuration)}` : 'Checklist task'}
                      </p>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {isTargetReached && (
                      <span
                        style={{
                          padding: '3px 9px',
                          borderRadius: 999,
                          backgroundColor: 'var(--fb-success-soft)',
                          color: 'var(--fb-success-text)',
                          fontSize: 11,
                          fontWeight: 750,
                          border: '1px solid var(--fb-success-border)',
                        }}
                      >
                        ✓ {isTimed ? 'Daily target completed' : 'Completed'}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditingHabit(habit)}
                      title="Edit Habit"
                      style={{
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        padding: 4,
                        color: 'var(--fb-text-muted)',
                        fontSize: 14,
                      }}
                    >
                      ✏️
                    </button>
                  </div>
                </div>

                {/* Body: Checklist or Timed Controls */}
                {!isTimed ? (
                  /* ── Checklist Task UI ── */
                  <div
                    onClick={() => handleToggleChecklist(habit.id)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '10px 12px',
                      backgroundColor: isTargetReached ? 'var(--fb-success-soft)' : 'var(--fb-surface-2)',
                      borderRadius: 12,
                      cursor: 'pointer',
                      userSelect: 'none',
                      border: isTargetReached ? '1px solid var(--fb-success-border)' : '1px solid var(--fb-border)',
                    }}
                  >
                    <div
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: 6,
                        border: isTargetReached ? '2px solid var(--fb-success)' : '2px solid var(--fb-border-strong)',
                        backgroundColor: isTargetReached ? 'var(--fb-success)' : 'var(--fb-surface)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#FFFFFF',
                        fontSize: 14,
                        fontWeight: 800,
                        transition: 'all 150ms ease',
                      }}
                    >
                      {isTargetReached ? '✓' : ''}
                    </div>
                    <span
                      style={{
                        fontSize: 14,
                        fontWeight: 600,
                        color: isTargetReached ? 'var(--fb-success-text)' : 'var(--fb-text-secondary)',
                        textDecoration: isTargetReached ? 'line-through' : 'none',
                      }}
                    >
                      {isTargetReached ? 'Completed today' : 'Tap to mark as completed'}
                    </span>
                  </div>
                ) : (
                  /* ── Timed Task UI with Start / Pause / Stop & Today's Sessions ── */
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {/* Daily Progress & Goal Readout */}
                    <div>
                      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 6 }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>
                            Today's Total:
                          </span>
                          <span style={{ fontSize: 17, fontWeight: 800, color: isTargetReached ? 'var(--fb-success-text)' : 'var(--fb-text)' }}>
                            {formatDuration(loggedDuration)}
                          </span>
                          <span style={{ fontSize: 13, color: 'var(--fb-text-muted)', fontWeight: 600 }}>
                            / {formatDuration(targetDuration)}
                          </span>
                        </div>

                        <span style={{ fontSize: 11, color: 'var(--fb-text-secondary)', fontWeight: 600 }}>
                          {sessions.length} session{sessions.length === 1 ? '' : 's'} completed
                        </span>
                      </div>

                      {/* Progress Fill Bar */}
                      <div style={{ height: 6, backgroundColor: 'var(--fb-surface-subtle)', borderRadius: 3, overflow: 'hidden' }}>
                        <div
                          style={{
                            height: '100%',
                            width: `${Math.min(100, targetDuration > 0 ? (loggedDuration / targetDuration) * 100 : 0)}%`,
                            backgroundColor: isTargetReached ? 'var(--fb-success)' : 'var(--fb-accent)',
                            borderRadius: 3,
                            transition: 'width 250ms ease',
                          }}
                        />
                      </div>
                    </div>

                    {/* ── Active Session Timer Display & Controls ── */}
                    <div
                      style={{
                        backgroundColor: 'var(--fb-surface-2)',
                        border: isThisTimerActive
                          ? (activeTimer?.status === 'running' ? '1.5px solid var(--fb-accent)' : '1.5px solid var(--fb-warning)')
                          : '1px solid var(--fb-border)',
                        borderRadius: 14,
                        padding: '16px 14px',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 10,
                        transition: 'border-color 200ms ease',
                      }}
                    >
                      {/* Subtitle / Status */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {isThisTimerActive ? (
                          isStartPending ? (
                            <span style={{ fontSize: 11, fontWeight: 750, color: 'var(--fb-accent-text)', letterSpacing: '0.04em' }}>
                              ⏳ STARTING SESSION...
                            </span>
                          ) : liveMeetsTarget ? (
                            <span style={{ fontSize: 11, fontWeight: 750, color: 'var(--fb-success-text)', letterSpacing: '0.04em' }}>
                              🎯 TARGET REACHED — TAP STOP TO SAVE
                            </span>
                          ) : activeTimer?.status === 'running' ? (
                            <span style={{ fontSize: 11, fontWeight: 750, color: 'var(--fb-accent-text)', letterSpacing: '0.04em' }}>
                              ● SESSION IN PROGRESS
                            </span>
                          ) : (
                            <span style={{ fontSize: 11, fontWeight: 750, color: 'var(--fb-warning)', letterSpacing: '0.04em' }}>
                              ⏸ SESSION PAUSED
                            </span>
                          )
                        ) : (
                          <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--fb-text-muted)', letterSpacing: '0.06em' }}>
                            LIVE SESSION TIMER
                          </span>
                        )}
                      </div>

                      {/* 00:00:00 Large Clock Display (tabular-nums) */}
                      <div
                        style={{
                          fontSize: 34,
                          fontWeight: 800,
                          color: isThisTimerActive ? 'var(--fb-text)' : 'var(--fb-text-secondary)',
                          fontVariantNumeric: 'tabular-nums',
                          letterSpacing: '0.04em',
                          lineHeight: 1,
                        }}
                      >
                        {formatTimerClock(currentLiveSessionSeconds)}
                      </div>

                      {/* Timer Control Buttons */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', marginTop: 2 }}>
                        {!isThisTimerActive ? (
                          /* Idle State: Start Session Button */
                          <button
                            type="button"
                            disabled={Boolean(isStartingHabitId || isStoppingHabitId)}
                            onClick={() => handleStartTimer(habit.id)}
                            style={{
                              flex: 1,
                              padding: '11px 16px',
                              borderRadius: 12,
                              border: 'none',
                              backgroundColor: 'var(--fb-accent)',
                              color: 'var(--fb-accent-on)',
                              fontSize: 13,
                              fontWeight: 700,
                              cursor: isStartingHabitId || isStoppingHabitId ? 'not-allowed' : 'pointer',
                              opacity: isStartingHabitId || isStoppingHabitId ? 0.65 : 1,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 6,
                              boxShadow: 'var(--fb-shadow-sm)',
                              transition: 'all 150ms ease',
                            }}
                          >
                            <span>▶</span>
                            <span>Start Session</span>
                          </button>
                        ) : (
                          /* Active State: Pause/Resume + Red Stop Button */
                          <>
                            {activeTimer?.status === 'running' ? (
                              <button
                                type="button"
                                disabled={isStartPending || isStoppingHabitId === habit.id}
                                onClick={handlePauseTimer}
                                style={{
                                  flex: 1,
                                  padding: '11px 14px',
                                  borderRadius: 12,
                                  border: '1.5px solid var(--fb-border-strong)',
                                  backgroundColor: 'var(--fb-surface)',
                                  color: 'var(--fb-text)',
                                  fontSize: 13,
                                  fontWeight: 700,
                                  cursor: isStartPending || isStoppingHabitId === habit.id ? 'not-allowed' : 'pointer',
                                  opacity: isStartPending || isStoppingHabitId === habit.id ? 0.6 : 1,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: 6,
                                  transition: 'all 150ms ease',
                                }}
                              >
                                <span>⏸</span>
                                <span>Pause</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isStartPending || isStoppingHabitId === habit.id}
                                onClick={handleResumeTimer}
                                style={{
                                  flex: 1,
                                  padding: '11px 14px',
                                  borderRadius: 12,
                                  border: 'none',
                                  backgroundColor: 'var(--fb-accent)',
                                  color: 'var(--fb-accent-on)',
                                  fontSize: 13,
                                  fontWeight: 700,
                                  cursor: isStartPending || isStoppingHabitId === habit.id ? 'not-allowed' : 'pointer',
                                  opacity: isStartPending || isStoppingHabitId === habit.id ? 0.6 : 1,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: 6,
                                  boxShadow: 'var(--fb-shadow-sm)',
                                  transition: 'all 150ms ease',
                                }}
                              >
                                <span>▶</span>
                                <span>Resume</span>
                              </button>
                            )}

                            {/* Separate Red Stop Button */}
                            <button
                              type="button"
                              onClick={() => void handleStopTimer()}
                              disabled={isStartPending || isStoppingHabitId === habit.id}
                              style={{
                                padding: '11px 20px',
                                borderRadius: 12,
                                border: 'none',
                                backgroundColor: isStartPending || isStoppingHabitId === habit.id ? 'var(--fb-text-muted)' : 'var(--fb-danger)',
                                color: '#FFFFFF',
                                fontSize: 13,
                                fontWeight: 700,
                                cursor: isStartPending || isStoppingHabitId === habit.id ? 'not-allowed' : 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 6,
                                boxShadow: isStartPending || isStoppingHabitId === habit.id ? 'none' : '0 2px 6px rgba(220, 38, 38, 0.25)',
                                transition: 'all 150ms ease',
                                opacity: isStartPending || isStoppingHabitId === habit.id ? 0.7 : 1,
                              }}
                            >
                              <span>{isStoppingHabitId === habit.id ? '⏳' : '⏹'}</span>
                              <span>{isStoppingHabitId === habit.id ? 'Saving...' : 'Stop'}</span>
                            </button>
                          </>
                        )}
                      </div>

                      {/* Timer Action Error Notice (shown even if start failed before active) */}
                      {(isThisTimerActive || errorHabitId === habit.id) && stopError && errorHabitId === habit.id && (
                        <div
                          style={{
                            width: '100%',
                            padding: '8px 12px',
                            backgroundColor: 'var(--fb-danger-soft)',
                            border: '1px solid var(--fb-danger-border)',
                            borderRadius: 8,
                            color: 'var(--fb-danger-text)',
                            fontSize: 12,
                            fontWeight: 500,
                            textAlign: 'center',
                          }}
                        >
                          {stopError}
                        </div>
                      )}
                    </div>

                    {/* ── Today's Logged Sessions List (Below Timer) ── */}
                    <div style={{ marginTop: 2 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                        <span style={{ fontSize: 11, fontWeight: 750, color: 'var(--fb-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                          Today's Sessions
                        </span>
                        {sessions.length > 0 && (
                          <span style={{ fontSize: 11, color: 'var(--fb-text-muted)', fontWeight: 600 }}>
                            {sessions.length} recorded
                          </span>
                        )}
                      </div>

                      {sessions.length === 0 ? (
                        <div
                          style={{
                            padding: '10px 12px',
                            backgroundColor: 'var(--fb-surface-2)',
                            borderRadius: 10,
                            border: '1px dashed var(--fb-border-strong)',
                            textAlign: 'center',
                            color: 'var(--fb-text-muted)',
                            fontSize: 12,
                          }}
                        >
                          No completed sessions today yet. Start the timer above to log a session.
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {sessions.map((s, idx) => (
                            <div
                              key={s.id || idx}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                padding: '8px 12px',
                                backgroundColor: 'var(--fb-surface-2)',
                                borderRadius: 10,
                                border: '1px solid var(--fb-border)',
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 750,
                                    color: 'var(--fb-accent-text)',
                                    backgroundColor: 'var(--fb-accent-soft)',
                                    padding: '2px 7px',
                                    borderRadius: 6,
                                  }}
                                >
                                  {getOrdinal(s.session_index || idx + 1)} log
                                </span>
                                {s.started_at && s.ended_at && (
                                  <span style={{ fontSize: 11, color: 'var(--fb-text-secondary)', fontWeight: 500 }}>
                                    {formatTimeAmPm(s.started_at)} – {formatTimeAmPm(s.ended_at)}
                                  </span>
                                )}
                              </div>

                              <span
                                style={{
                                  fontSize: 13,
                                  fontWeight: 750,
                                  color: 'var(--fb-text)',
                                  fontVariantNumeric: 'tabular-nums',
                                }}
                              >
                                {formatDurationShort(s.duration_seconds)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ── Streaks Section (Section 18, 19, 20) ── */}
      {habits.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ marginBottom: 14 }}>
            <span
              style={{
                fontSize: 12,
                fontWeight: 750,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                color: 'var(--fb-accent-text)',
              }}
            >
              Personal Habit Streaks
            </span>
            <h2 style={{ fontSize: 20, fontWeight: 750, color: 'var(--fb-text)', margin: '2px 0 0' }}>
              Streaks
            </h2>
            <p style={{ fontSize: 13, color: 'var(--fb-text-secondary)', margin: '2px 0 0' }}>
              Requires 100% daily target completion. Tap a habit to inspect its calendar & 4-week progress.
            </p>
          </div>

          <div className="fb-cards-auto-grid" style={{ alignItems: 'start' }}>
            {habits.map((habit) => {
              const streakDays = streaksMap[habit.id] || 0;
              const isExpanded = expandedHabitId === habit.id;

              return (
                <div
                  key={habit.id}
                  id={`habit-streak-card-${habit.name.toLowerCase().replace(/\s+/g, '-')}`}
                  className="hd-card"
                  style={{
                    padding: '16px 18px',
                    cursor: 'pointer',
                    transition: 'all 200ms ease',
                    border: isExpanded ? '1.5px solid var(--fb-accent)' : '1px solid var(--fb-border)',
                    gridColumn: isExpanded ? '1 / -1' : undefined,
                  }}
                  onClick={() => setExpandedHabitId(isExpanded ? null : habit.id)}
                >
                  {/* Streak Card Header */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ fontSize: 18, color: 'var(--fb-accent-text)' }}>{habit.type === 'DURATION' ? '⏱️' : '✓'}</span>
                      <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--fb-text)' }}>
                        {habit.name}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '4px 10px',
                          borderRadius: 999,
                          backgroundColor: streakDays > 0 ? 'var(--fb-streak-soft)' : 'var(--fb-surface-subtle)',
                          color: streakDays > 0 ? 'var(--fb-streak)' : 'var(--fb-text-muted)',
                          fontSize: 13,
                          fontWeight: 750,
                          border: streakDays > 0 ? '1px solid var(--fb-warning-border)' : '1px solid var(--fb-border)',
                        }}
                      >
                        <span>🔥</span>
                        <span>{streakDays} day{streakDays !== 1 ? 's' : ''}</span>
                      </div>

                      <span style={{ fontSize: 14, color: 'var(--fb-text-muted)', transform: isExpanded ? 'rotate(180deg)' : 'none', transition: 'transform 200ms ease' }}>
                        ▼
                      </span>
                    </div>
                  </div>

                  {/* ── Expanded Section: Month Calendar & Weekly Progress (Side-by-side on Desktop) ── */}
                  {isExpanded && (() => {
                    const habitMonth = habitMonthViews[habit.id] || {
                      year: now.getFullYear(),
                      month: now.getMonth(),
                    };

                    return (
                      <div
                        className="fb-two-col-grid"
                        style={{
                          marginTop: 18,
                          paddingTop: 18,
                          borderTop: '1px solid var(--fb-border)',
                          alignItems: 'start',
                          animation: 'fadeInUp 250ms cubic-bezier(0.16, 1, 0.3, 1)',
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {/* 1. Monthly Calendar */}
                        <div>
                          <HabitStreakCalendar
                            habit={habit}
                            userId={profile.id}
                            currentDate={now}
                            viewYear={habitMonth.year}
                            viewMonth={habitMonth.month}
                            onMonthChange={(year, month) => {
                              setHabitMonthViews((prev) => ({
                                ...prev,
                                [habit.id]: { year, month },
                              }));
                            }}
                          />
                        </div>

                        {/* 2. Month-Based Weekly Progress */}
                        <div>
                          <HabitFourWeekChart
                            habit={habit}
                            userId={profile.id}
                            currentDate={now}
                            year={habitMonth.year}
                            month={habitMonth.month}
                          />
                        </div>
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Create Habit Modal ── */}
      {isCreateModalOpen && (
        <CreateHabitModal
          isOpen={isCreateModalOpen}
          onClose={() => setIsCreateModalOpen(false)}
          userId={profile.id}
          onHabitCreated={(newHabit) => {
            setHabits((prev) => [...prev, newHabit]);
            loadAllData();
          }}
        />
      )}

      {/* ── Edit Habit Modal ── */}
      {editingHabit && (
        <EditHabitModal
          isOpen={Boolean(editingHabit)}
          onClose={() => setEditingHabit(null)}
          habit={editingHabit}
          userId={profile.id}
          onHabitUpdated={(updated) => {
            setHabits((prev) => prev.map((h) => (h.id === updated.id ? updated : h)));
            loadAllData();
          }}
          onHabitDeleted={(habitId) => {
            setHabits((prev) => prev.filter((h) => h.id !== habitId));
            if (expandedHabitId === habitId) setExpandedHabitId(null);
            if (activeTimer?.habitId === habitId) {
              if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
              setActiveTimer(null);
              setLiveElapsedSeconds(0);
            }
            loadAllData();
          }}
        />
      )}
    </div>
  );
};
