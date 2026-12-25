import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Habit, HabitLog, HabitSession, Profile } from '../../types/database.types';
import {
  calculateAllHabitStreaks,
  fetchArchivedHabits,
  fetchHabitDataForDate,
  fetchUserHabits,
  toggleChecklistHabit,
} from '../../services/habitService';
import { formatDateKey } from '../../services/streakService';
import { useClock } from '../../hooks/useClock';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { CreateHabitModal } from './CreateHabitModal';
import { EditHabitModal } from './EditHabitModal';
import { ArchivedHabitsModal } from './ArchivedHabitsModal';
import { TodayFocusRail, formatTimerClock } from './hitlist/TodayFocusRail';
import { HitlistAnalyticsPane } from './hitlist/HitlistAnalyticsPane';
import { useActiveTimerController } from './hitlist/useActiveTimerController';
import './hitlist/dailyHitlist.css';

export { formatTimerClock };

export function getOrdinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

interface DailyHitlistPageProps {
  profile: Profile;
  onBack: () => void;
}

export const DailyHitlistPage: React.FC<DailyHitlistPageProps> = ({ profile, onBack }) => {
  const { now } = useClock();
  const todayKey = formatDateKey(now);

  const [habits, setHabits] = useState<Habit[]>([]);
  const [todayLogs, setTodayLogs] = useState<Record<string, HabitLog>>({});
  const [todaySessions, setTodaySessions] = useState<Record<string, HabitSession[]>>({});
  const [streaksMap, setStreaksMap] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [focusedHabitId, setFocusedHabitId] = useState<string>('');
  const [refreshTrigger, setRefreshTrigger] = useState<number>(0);

  const [isCreateModalOpen, setIsCreateModalOpen] = useState<boolean>(false);
  const [isArchiveModalOpen, setIsArchiveModalOpen] = useState<boolean>(false);
  const [archivedCount, setArchivedCount] = useState<number>(0);
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const prevDateKeyRef = useRef<string>(todayKey);

  const loadAllData = useCallback(async () => {
    try {
      const [userHabits, archivedList] = await Promise.all([
        fetchUserHabits(profile.id),
        fetchArchivedHabits(profile.id),
      ]);
      setHabits(userHabits);
      setArchivedCount(archivedList.length);
      setFocusedHabitId((curr) =>
        curr && userHabits.some((h) => h.id === curr) ? curr : userHabits[0]?.id || ''
      );

      const todayData = await fetchHabitDataForDate(profile.id, todayKey);
      setTodayLogs(todayData.logs);
      setTodaySessions(todayData.sessions);

      const streakResults = await calculateAllHabitStreaks(userHabits, profile.id, now);
      const streaks: Record<string, number> = {};
      userHabits.forEach((h) => {
        streaks[h.id] = streakResults[h.id]?.currentStreak ?? 0;
      });
      setStreaksMap(streaks);
    } catch (err) {
      console.error('Failed to load Habits Tracker data:', err);
    } finally {
      setLoading(false);
    }
  }, [profile.id, todayKey, now]);

  const bumpRefresh = useCallback(() => {
    void loadAllData();
    setRefreshTrigger((n) => n + 1);
  }, [loadAllData]);

  const timerCtrl = useActiveTimerController({
    userId: profile.id,
    habits,
    todayKey,
    onSessionsMutated: bumpRefresh,
  });

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  useEffect(() => {
    const sync = () => {
      void loadAllData();
    };
    window.addEventListener(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, sync);
    window.addEventListener(REALTIME_EVENTS.HABIT_LOGS_UPDATED, sync);
    window.addEventListener(REALTIME_EVENTS.HABITS_UPDATED, sync);
    return () => {
      window.removeEventListener(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, sync);
      window.removeEventListener(REALTIME_EVENTS.HABIT_LOGS_UPDATED, sync);
      window.removeEventListener(REALTIME_EVENTS.HABITS_UPDATED, sync);
    };
  }, [loadAllData]);

  // Reload on local midnight rollover cleanly
  useEffect(() => {
    if (prevDateKeyRef.current !== todayKey) {
      prevDateKeyRef.current = todayKey;
      bumpRefresh();
    }
  }, [todayKey, bumpRefresh]);

  const handleToggleChecklist = async (habitId: string) => {
    const currentlyDone = Boolean(todayLogs[habitId]?.is_completed);
    try {
      const updatedLog = await toggleChecklistHabit(profile.id, habitId, todayKey, !currentlyDone);
      setTodayLogs((prev) => ({ ...prev, [habitId]: updatedLog }));
      bumpRefresh();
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

  const focusedHabit =
    habits.find((h) => h.id === focusedHabitId) ||
    habits.find((h) => h.id === timerCtrl.activeTimer?.habitId) ||
    habits[0] ||
    null;

  if (loading) {
    return (
      <div className="hitlist-page" style={{ padding: '48px 24px', textAlign: 'center', color: 'var(--fb-text-secondary)' }}>
        Loading Habits Tracker...
      </div>
    );
  }

  return (
    <div className="hitlist-page fitbee-page-enter">
      {/* Top Action Header */}
      <div className="hitlist-topbar">
        <div>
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
              fontSize: 13.5,
              fontWeight: 650,
              color: 'var(--fb-text-secondary)',
              padding: 0,
              marginBottom: 8,
            }}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            Back to Routine
          </button>

          <h1 style={{ fontSize: 25, fontWeight: 800, color: 'var(--fb-text)', margin: 0, letterSpacing: '-0.02em' }}>
            Habits Tracker
          </h1>
          <p style={{ fontSize: 13, color: 'var(--fb-text-secondary)', margin: '3px 0 0', fontWeight: 500 }}>
            {formattedToday}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            id="archived-habits-btn"
            type="button"
            onClick={() => setIsArchiveModalOpen(true)}
            style={{
              padding: '9px 14px',
              borderRadius: 999,
              border: '1px solid var(--fb-border-strong)',
              backgroundColor: 'var(--fb-surface)',
              color: 'var(--fb-text-secondary)',
              fontSize: 13,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              cursor: 'pointer',
            }}
          >
            <span>Archived{archivedCount > 0 ? ` (${archivedCount})` : ''}</span>
          </button>

          <button
            id="add-habit-plus-btn"
            type="button"
            onClick={() => setIsCreateModalOpen(true)}
            style={{
              padding: '10px 16px',
              borderRadius: 999,
              border: 'none',
              backgroundColor: 'var(--fb-accent)',
              color: 'var(--fb-accent-on)',
              fontSize: 13.5,
              fontWeight: 750,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              cursor: 'pointer',
              boxShadow: 'var(--fb-shadow-sm)',
            }}
          >
            <span style={{ fontSize: 17, lineHeight: 1 }}>+</span>
            <span>New Habit</span>
          </button>
        </div>
      </div>

      {habits.length === 0 ? (
        <div
          className="hd-card"
          style={{
            padding: '44px 24px',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 14,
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
            <h3 style={{ fontSize: 17, fontWeight: 750, color: 'var(--fb-text)', margin: 0 }}>
              Create your first daily habit
            </h3>
            <p style={{ fontSize: 13, color: 'var(--fb-text-secondary)', margin: '6px 0 0', maxWidth: 340 }}>
              Track personal checklists or timed deep-work targets with 4-tier heatmaps and session analytics.
            </p>
          </div>
          <button
            id="create-first-habit-btn"
            type="button"
            onClick={() => setIsCreateModalOpen(true)}
            style={{
              padding: '11px 22px',
              borderRadius: 12,
              border: 'none',
              backgroundColor: 'var(--fb-accent)',
              color: 'var(--fb-accent-on)',
              fontSize: 14,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            + Create First Habit
          </button>
        </div>
      ) : (
        /* Persistent 2-Pane Split Command Center (>=768px) / Clean Stack (<768px) */
        <div className="hitlist-workspace">
          <TodayFocusRail
            userId={profile.id}
            todayKey={todayKey}
            habits={habits}
            todayLogs={todayLogs}
            todaySessions={todaySessions}
            streaksMap={streaksMap}
            focusedHabitId={focusedHabit?.id || ''}
            onSelectHabit={setFocusedHabitId}
            onEditHabit={setEditingHabit}
            onToggleChecklist={(id) => void handleToggleChecklist(id)}
            activeTimer={timerCtrl.activeTimer}
            liveElapsedSeconds={timerCtrl.liveElapsedSeconds}
            pacerPreset={timerCtrl.pacerPreset}
            onChangePacer={timerCtrl.setPacerPreset}
            sessionNote={timerCtrl.sessionNote}
            onChangeSessionNote={timerCtrl.setSessionNote}
            isStartingHabitId={timerCtrl.isStartingHabitId}
            isStoppingHabitId={timerCtrl.isStoppingHabitId}
            pendingConfirmShortStop={timerCtrl.pendingConfirmShortStop}
            timerError={timerCtrl.timerError}
            onStartTimer={(id) => void timerCtrl.handleStart(id)}
            onPauseTimer={() => void timerCtrl.handlePause()}
            onResumeTimer={() => void timerCtrl.handleResume()}
            onStopTimer={(force) => void timerCtrl.handleStop(force)}
            onDiscardCurrent={() => void timerCtrl.discardCurrent()}
            onSessionsMutated={bumpRefresh}
          />

          {focusedHabit && (
            <HitlistAnalyticsPane
              userId={profile.id}
              habits={habits}
              focusedHabit={focusedHabit}
              currentDate={now}
              liveTodayBonusSeconds={
                timerCtrl.activeTimer?.habitId === focusedHabit.id
                  ? timerCtrl.todayLiveElapsedSeconds
                  : 0
              }
              onSelectFocusedHabit={setFocusedHabitId}
              onDataMutated={bumpRefresh}
              refreshTrigger={refreshTrigger}
            />
          )}
        </div>
      )}

      {/* Undo Discard <10s Toast */}
      {timerCtrl.discardedToast && (
        <div className="hitlist-toast" role="status">
          <span>Discarded {timerCtrl.discardedToast.durationSeconds}s accidental start</span>
          <button
            type="button"
            onClick={() => void timerCtrl.handleKeepDiscarded()}
            style={{
              border: 'none',
              background: 'var(--fb-accent)',
              color: 'var(--fb-accent-on)',
              padding: '4px 10px',
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Keep anyway
          </button>
          <button
            type="button"
            onClick={timerCtrl.dismissDiscardedToast}
            style={{ border: 'none', background: 'transparent', color: 'var(--fb-text-muted)', fontSize: 16, cursor: 'pointer' }}
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}

      {/* Archived Habits Modal */}
      {isArchiveModalOpen && (
        <ArchivedHabitsModal
          isOpen={isArchiveModalOpen}
          onClose={() => setIsArchiveModalOpen(false)}
          userId={profile.id}
          onRestored={(restored) => {
            setHabits((prev) => (prev.some((h) => h.id === restored.id) ? prev : [...prev, restored]));
            setFocusedHabitId(restored.id);
            bumpRefresh();
          }}
          onPermanentlyDeleted={() => {
            bumpRefresh();
          }}
        />
      )}

      {/* Create Habit Modal */}
      {isCreateModalOpen && (
        <CreateHabitModal
          isOpen={isCreateModalOpen}
          onClose={() => setIsCreateModalOpen(false)}
          userId={profile.id}
          onHabitCreated={(newHabit) => {
            setHabits((prev) => [...prev, newHabit]);
            setFocusedHabitId(newHabit.id);
            bumpRefresh();
          }}
        />
      )}

      {/* Edit Habit Modal */}
      {editingHabit && (
        <EditHabitModal
          isOpen={Boolean(editingHabit)}
          onClose={() => setEditingHabit(null)}
          habit={editingHabit}
          userId={profile.id}
          onHabitUpdated={(updated) => {
            setHabits((prev) => prev.map((h) => (h.id === updated.id ? updated : h)));
            bumpRefresh();
          }}
          onHabitDeleted={(habitId) => {
            setHabits((prev) => prev.filter((h) => h.id !== habitId));
            if (timerCtrl.activeTimer?.habitId === habitId) {
              void timerCtrl.discardCurrent();
            }
            bumpRefresh();
          }}
        />
      )}
    </div>
  );
};
