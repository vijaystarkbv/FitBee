import React, { useState, useEffect, useCallback } from 'react';
import { Profile, NutritionLog, DailyWalkingLog } from '../../types/database.types';
import { formatDateKey } from '../../services/streakService';
import {
  getUserNutritionTargets,
  calculateNutritionTargetsScore,
} from '../../services/nutritionHistoryService';
import { getDailyWalkingLog } from '../../services/walkingService';
import { NutritionAnalysisSection } from './NutritionAnalysisSection';
import { NutritionHistoryPage } from './NutritionHistoryPage';
import { WorkoutHistoryPage } from './WorkoutHistoryPage';
import { WorkoutProgressPage } from './WorkoutProgressPage';
import { ExtraWorkoutFlow } from '../Workout/ExtraWorkoutFlow';
import { DailyHitlistPage } from './DailyHitlistPage';
import { HitlistPreviewCard } from './hitlist/HitlistPreviewCard';
import { DailyTasksPage } from '../Tasks/DailyTasksPage';
import { TaskPreviewCard } from '../Tasks/TaskPreviewCard';
import { fetchTasksDayBundle } from '../../services/taskService';
import { SleepTrackingPage } from '../Sleep/SleepTrackingPage';
import { SleepPreviewCard } from '../Sleep/SleepPreviewCard';
import { DailyTimelinePage } from '../Timeline/DailyTimelinePage';
import { TimelinePreviewCard } from '../Timeline/TimelinePreviewCard';
import {
  buildTimelineDayView,
  fetchActiveTimelineSessions,
  fetchTimelineDayData,
} from '../../services/timelineService';
import { fetchSleepSessionsByWakeDateRange } from '../../services/sleepService';
import { fetchUserHabits, fetchHabitDataForDate } from '../../services/habitService';
import { Habit, HabitLog, HabitSession, SleepSession } from '../../types/database.types';
import { useClock } from '../../hooks/useClock';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import '../Home/home.css';

interface HabitsPageProps {
  profile: Profile;
  todayNutrition: NutritionLog | null;
  onBackToHome: () => void;
  onNavigateWorkout?: () => void;
  onNavigateMeal?: (dateStr?: string) => void;
  resetSignal?: number;
  initialShortcut?: 'hitlist' | 'tasks' | 'sleep' | 'timeline' | 'timeline_analytics' | null;
  onConsumeShortcut?: () => void;
  onSubRouteChange?: (subRoute: 'main' | 'daily_hitlist' | 'tasks' | 'sleep' | 'timeline' | 'timeline_analytics') => void;
}

export const HabitsPage: React.FC<HabitsPageProps> = ({
  profile,
  todayNutrition,
  onBackToHome,
  onNavigateMeal,
  resetSignal = 0,
  initialShortcut = null,
  onConsumeShortcut,
  onSubRouteChange,
}) => {
  const { now } = useClock();
  const todayKey = formatDateKey(now);
  const [loading, setLoading] = useState<boolean>(true);

  // Daily Hitlist Preview State
  const [hitlistHabits, setHitlistHabits] = useState<Habit[]>([]);
  const [hitlistLogs, setHitlistLogs] = useState<Record<string, HabitLog>>({});
  const [hitlistSessions, setHitlistSessions] = useState<Record<string, HabitSession[]>>({});
  const [todaySleepSessions, setTodaySleepSessions] = useState<SleepSession[]>([]);
  const [todayTimelineSummary, setTodayTimelineSummary] = useState<{
    recordedSeconds: number;
    downtimeSeconds: number;
    hasActiveTimer: boolean;
  }>({ recordedSeconds: 0, downtimeSeconds: 0, hasActiveTimer: false });
  const [todayWalking, setTodayWalking] = useState<DailyWalkingLog | null>(null);
  const [todayTaskSummary, setTodayTaskSummary] = useState<{
    completedToday: number;
    totalScheduledToday: number;
    overdueCount: number;
    pendingDeadlineCount: number;
    unfinishedPastCount: number;
  }>({ completedToday: 0, totalScheduledToday: 0, overdueCount: 0, pendingDeadlineCount: 0, unfinishedPastCount: 0 });

  // Main navigation state: 'habit' (Routine) | 'analysis'
  const [activeTab, setActiveTab] = useState<'habit' | 'analysis'>('habit');
  // Sub-view navigation state
  const [subView, setSubView] = useState<
    | 'main'
    | 'nutrition_history'
    | 'workout_history'
    | 'workout_progress'
    | 'extra_workout'
    | 'daily_hitlist'
    | 'tasks'
    | 'sleep'
    | 'timeline'
  >('main');

  // Touch coordinates for mobile horizontal swipe
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [touchStartY, setTouchStartY] = useState<number | null>(null);

  const loadHitlistPreview = useCallback(async () => {
    try {
      const userHabits = await fetchUserHabits(profile.id);
      setHitlistHabits(userHabits);
      const data = await fetchHabitDataForDate(profile.id, todayKey);
      setHitlistLogs(data.logs);
      setHitlistSessions(data.sessions);
    } catch (err) {
      console.warn('Could not load hitlist preview in Habits tab:', err);
    }
  }, [profile.id, todayKey]);

  const loadSleepPreview = useCallback(async () => {
    if (!profile?.id) return;
    try {
      const rows = await fetchSleepSessionsByWakeDateRange(profile.id, todayKey, todayKey);
      setTodaySleepSessions(rows);
    } catch (_) {}
  }, [profile?.id, todayKey]);

  const loadTimelinePreview = useCallback(async () => {
    if (!profile?.id) return;
    try {
      const [dayData, timers] = await Promise.all([
        fetchTimelineDayData(profile.id, todayKey),
        fetchActiveTimelineSessions(profile.id),
      ]);
      const view = buildTimelineDayView({ dateStr: todayKey, ...dayData });
      setTodayTimelineSummary({
        recordedSeconds: view.totals.recordedActivityPrimarySeconds,
        downtimeSeconds: view.totals.downtimePrimarySeconds,
        hasActiveTimer: timers.length > 0,
      });
    } catch (_) {}
  }, [profile?.id, todayKey]);

  const loadWalking = useCallback(async () => {
    if (!profile?.id) return;
    try {
      const wLog = await getDailyWalkingLog(profile.id, todayKey);
      setTodayWalking(wLog);
    } catch (_) {}
  }, [profile?.id, todayKey]);

  const loadTasksPreview = useCallback(async () => {
    if (!profile?.id) return;
    try {
      const b = await fetchTasksDayBundle(profile.id, todayKey, todayKey);
      const overdue =
        b.scheduled.filter((x) => x.isOverdue).length +
        b.deadlineTasks.filter((x) => x.isOverdue).length;
      const pendingDeadlines = b.deadlineTasks.filter((x) => x.task.status === 'pending').length;
      setTodayTaskSummary({
        completedToday: b.stats.completedScheduled,
        totalScheduledToday: b.stats.totalScheduled,
        overdueCount: overdue,
        pendingDeadlineCount: pendingDeadlines,
        unfinishedPastCount: b.unresolvedPast.length,
      });
    } catch (_) {}
  }, [profile?.id, todayKey]);

  useEffect(() => {
    let alive = true;
    const loadAllHabits = async () => {
      try {
        await Promise.all([
          loadHitlistPreview(),
          loadSleepPreview(),
          loadTimelinePreview(),
          loadWalking(),
          loadTasksPreview(),
        ]);
      } finally {
        if (alive) setLoading(false);
      }
    };
    loadAllHabits();

    const handleSync = () => {
      loadHitlistPreview();
      loadSleepPreview();
      loadTimelinePreview();
      loadWalking();
      loadTasksPreview();
    };

    window.addEventListener(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.HABIT_LOGS_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.HABITS_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.WALKING_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.SLEEP_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.TIMELINE_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.TASKS_UPDATED, handleSync);

    return () => {
      alive = false;
      window.removeEventListener(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.HABIT_LOGS_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.HABITS_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.WALKING_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.SLEEP_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.TIMELINE_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.TASKS_UPDATED, handleSync);
    };
  }, [loadHitlistPreview, loadSleepPreview, loadTimelinePreview, loadWalking, loadTasksPreview]);

  const [timelineInitialView, setTimelineInitialView] = useState<'day' | 'analytics'>('day');

  useEffect(() => {
    if (resetSignal > 0) {
      setSubView('main');
      setTimelineInitialView('day');
      onSubRouteChange?.('main');
    }
  }, [resetSignal, onSubRouteChange]);

  useEffect(() => {
    if (initialShortcut === 'hitlist') {
      setActiveTab('habit');
      setSubView('daily_hitlist');
      onSubRouteChange?.('daily_hitlist');
      onConsumeShortcut?.();
    } else if (initialShortcut === 'tasks') {
      setActiveTab('habit');
      setSubView('tasks');
      onSubRouteChange?.('tasks');
      onConsumeShortcut?.();
    } else if (initialShortcut === 'sleep') {
      setActiveTab('habit');
      setSubView('sleep');
      onSubRouteChange?.('sleep');
      onConsumeShortcut?.();
    } else if (initialShortcut === 'timeline') {
      setActiveTab('habit');
      setTimelineInitialView('day');
      setSubView('timeline');
      onSubRouteChange?.('timeline');
      onConsumeShortcut?.();
    } else if (initialShortcut === 'timeline_analytics') {
      setActiveTab('habit');
      setTimelineInitialView('analytics');
      setSubView('timeline');
      onSubRouteChange?.('timeline_analytics');
      onConsumeShortcut?.();
    }
  }, [initialShortcut, onConsumeShortcut, onSubRouteChange]);

  const formattedToday = now.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  // Current nutrition from today's log
  const currentCalories = todayNutrition?.total_calories || 0;
  const currentProtein = todayNutrition?.total_protein || 0;
  const currentCarbs = todayNutrition?.total_carbs || 0;
  const currentFat = todayNutrition?.total_fat || 0;
  const walkingBurn = todayWalking?.calories_burned || 0;

  // Strict targets from user profile
  const targets = getUserNutritionTargets(profile);
  const goalCalories = targets.calories;
  const goalProtein = targets.protein;
  const goalCarbs = targets.carbs;
  const goalFat = targets.fat;
  // Touch walkingBurn so TS stays clean (unused after removing checklist banner)
  void walkingBurn;
  void calculateNutritionTargetsScore;

  // Horizontal swipe gesture detection for mobile
  const handleTouchStart = (e: React.TouchEvent) => {
    setTouchStartX(e.touches[0].clientX);
    setTouchStartY(e.touches[0].clientY);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX === null || touchStartY === null) return;
    const deltaX = e.changedTouches[0].clientX - touchStartX;
    const deltaY = e.changedTouches[0].clientY - touchStartY;

    // Must be predominantly horizontal swipe with distance > 45px
    if (Math.abs(deltaX) > 45 && Math.abs(deltaX) > Math.abs(deltaY) * 1.5) {
      if (deltaX < 0 && activeTab === 'habit') {
        // Swiped left -> advance to Analysis
        setActiveTab('analysis');
      } else if (deltaX > 0 && activeTab === 'analysis') {
        // Swiped right -> back to Habit
        setActiveTab('habit');
      }
    }

    setTouchStartX(null);
    setTouchStartY(null);
  };

  // If user opened dedicated History or Progress view
  if (subView === 'nutrition_history') {
    return (
      <NutritionHistoryPage
        profile={profile}
        onBackToAnalysis={() => setSubView('main')}
        onEditDayMeals={onNavigateMeal ? (dateStr) => onNavigateMeal(dateStr) : undefined}
      />
    );
  }

  if (subView === 'workout_history') {
    return (
      <WorkoutHistoryPage
        profile={profile}
        onBackToAnalysis={() => setSubView('main')}
      />
    );
  }

  if (subView === 'workout_progress') {
    return (
      <WorkoutProgressPage
        profile={profile}
        onBackToAnalysis={() => setSubView('main')}
      />
    );
  }

  if (subView === 'extra_workout') {
    return (
      <ExtraWorkoutFlow
        onBack={() => setSubView('main')}
        onComplete={() => {
          setSubView('main');
        }}
      />
    );
  }

  if (subView === 'daily_hitlist') {
    return (
      <DailyHitlistPage
        profile={profile}
        onBack={() => {
          setSubView('main');
          onSubRouteChange?.('main');
          loadHitlistPreview();
        }}
      />
    );
  }

  if (subView === 'tasks') {
    return (
      <DailyTasksPage
        profile={profile}
        onBack={() => {
          setSubView('main');
          onSubRouteChange?.('main');
          void loadTasksPreview();
        }}
      />
    );
  }

  if (subView === 'sleep') {
    return (
      <SleepTrackingPage
        profile={profile}
        onBack={() => {
          setSubView('main');
          onSubRouteChange?.('main');
          loadSleepPreview();
        }}
      />
    );
  }

  if (subView === 'timeline') {
    return (
      <DailyTimelinePage
        profile={profile}
        initialViewMode={timelineInitialView}
        onOpenSleep={() => {
          setSubView('sleep');
          onSubRouteChange?.('sleep');
        }}
        onViewModeChange={(mode) => {
          setTimelineInitialView(mode);
          onSubRouteChange?.(mode === 'analytics' ? 'timeline_analytics' : 'timeline');
        }}
        onBack={() => {
          setSubView('main');
          setTimelineInitialView('day');
          onSubRouteChange?.('main');
          loadTimelinePreview();
        }}
      />
    );
  }

  if (loading) {
    return (
      <div className="fb-page-container" style={{ padding: '48px 24px', textAlign: 'center', color: 'var(--fb-text-secondary)' }}>
        Loading Routine &amp; Analysis...
      </div>
    );
  }

  return (
    <div
      className="fb-page-container fitbee-page-enter habits-page-safe-pad"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >

      {/* ── Back to Home button ── */}
      <button
        type="button"
        onClick={onBackToHome}
        style={{
          background: 'none',
          border: 'none',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontFamily: 'inherit',
          fontSize: 14,
          fontWeight: 500,
          color: '#6B7280',
          padding: 0,
          marginBottom: 20,
        }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M19 12H5M12 19l-7-7 7-7" />
        </svg>
        Back
      </button>

      {/* ── Page Header ── */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          marginBottom: 24,
        }}
      >
        <div>
          <h1 style={{ fontSize: 26, fontWeight: 700, color: 'var(--fb-text)', margin: 0, letterSpacing: '-0.02em' }}>
            Routine &amp; Consistency
          </h1>
          <p style={{ fontSize: 13.5, color: 'var(--fb-text-secondary)', margin: '4px 0 0', fontWeight: 500 }}>
            {formattedToday}
          </p>
        </div>

        {/* ── Segmented Two-State Tab Navigation (Habit | Analysis) ── */}
        <div
          style={{
            display: 'flex',
            backgroundColor: 'var(--fb-surface-subtle)',
            border: '1px solid var(--fb-border)',
            borderRadius: 14,
            padding: 4,
            minWidth: 260,
            maxWidth: 340,
            width: '100%',
            position: 'relative',
          }}
          role="tablist"
          aria-label="Habits or Analysis views"
        >
          {/* Habit Tab Button */}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'habit'}
            onClick={() => setActiveTab('habit')}
            style={{
              flex: 1,
              height: 38,
              borderRadius: 10,
              border: 'none',
              backgroundColor: activeTab === 'habit' ? 'var(--fb-surface)' : 'transparent',
              color: activeTab === 'habit' ? 'var(--fb-text)' : 'var(--fb-text-secondary)',
              fontWeight: activeTab === 'habit' ? 700 : 550,
              fontSize: 14,
              cursor: 'pointer',
              fontFamily: 'inherit',
              boxShadow: activeTab === 'habit' ? 'var(--fb-shadow-sm)' : 'none',
              transition: 'all 180ms cubic-bezier(0.4, 0, 0.2, 1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            <span>Routine</span>
          </button>

          {/* Analysis Tab Button */}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'analysis'}
            onClick={() => setActiveTab('analysis')}
            style={{
              flex: 1,
              height: 38,
              borderRadius: 10,
              border: 'none',
              backgroundColor: activeTab === 'analysis' ? 'var(--fb-surface)' : 'transparent',
              color: activeTab === 'analysis' ? 'var(--fb-text)' : 'var(--fb-text-secondary)',
              fontWeight: activeTab === 'analysis' ? 700 : 550,
              fontSize: 14,
              cursor: 'pointer',
              fontFamily: 'inherit',
              boxShadow: activeTab === 'analysis' ? 'var(--fb-shadow-sm)' : 'none',
              transition: 'all 180ms cubic-bezier(0.4, 0, 0.2, 1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            <span>Analysis</span>
          </button>
        </div>
      </div>

      {/* ── View 1: Routine Hub (Daily Tasks + Habits Tracker + Daily Timeline + Sleep) ── */}
      {activeTab === 'habit' && (
        <div className="fb-two-col-grid" style={{ animation: 'fadeIn 220ms cubic-bezier(0.4, 0, 0.2, 1)' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* ── Daily Tasks (One-time tasks, deadlines & carry-forward) ── */}
          <TaskPreviewCard
            completedToday={todayTaskSummary.completedToday}
            totalScheduledToday={todayTaskSummary.totalScheduledToday}
            overdueCount={todayTaskSummary.overdueCount}
            pendingDeadlineCount={todayTaskSummary.pendingDeadlineCount}
            unfinishedPastCount={todayTaskSummary.unfinishedPastCount}
            onOpen={() => {
              setSubView('tasks');
              onSubRouteChange?.('tasks');
            }}
          />

          {/* ── Habits Tracker Card (recurring daily habits) ── */}
          <HitlistPreviewCard
            userId={profile.id}
            currentDate={now}
            habits={hitlistHabits}
            logs={hitlistLogs}
            sessions={hitlistSessions}
            onOpenWorkspace={() => {
              setSubView('daily_hitlist');
              onSubRouteChange?.('daily_hitlist');
            }}
            onRefresh={() => {
              void loadHitlistPreview();
            }}
          />

          <div className="fb-hub-preview-grid" style={{ marginTop: 14 }}>
            <TimelinePreviewCard
              recordedSeconds={todayTimelineSummary.recordedSeconds}
              downtimeSeconds={todayTimelineSummary.downtimeSeconds}
              hasActiveTimer={todayTimelineSummary.hasActiveTimer}
              onOpen={() => {
                setTimelineInitialView('day');
                setSubView('timeline');
                onSubRouteChange?.('timeline');
              }}
            />
            <SleepPreviewCard
              todaySessions={todaySleepSessions}
              onOpen={() => {
                setSubView('sleep');
                onSubRouteChange?.('sleep');
              }}
            />
          </div>
          </div>

          {/* Right column on Desktop: Today's Macronutrients Card */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div className="hd-card" style={{ padding: 22 }}>
              <h2 className="hd-card-title" style={{ marginBottom: 16 }}>
                Today's Macronutrients
              </h2>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <MacroBar label="Calories" current={currentCalories} goal={goalCalories} unit="kcal" color="var(--fb-macro-cal)" />
                <MacroBar label="Protein" current={currentProtein} goal={goalProtein} unit="g" color="var(--fb-macro-protein)" />
                <MacroBar label="Carbs" current={currentCarbs} goal={goalCarbs} unit="g" color="var(--fb-macro-carbs)" />
                <MacroBar label="Fat" current={currentFat} goal={goalFat} unit="g" color="var(--fb-macro-fat)" />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── View 2: Analysis Content ── */}
      {activeTab === 'analysis' && (
        <div style={{ animation: 'fadeIn 220ms cubic-bezier(0.4, 0, 0.2, 1)' }}>
          <NutritionAnalysisSection
            profile={profile}
            onViewMoreHistory={() => setSubView('nutrition_history')}
            onViewWorkoutProgress={() => setSubView('workout_progress')}
            onViewWorkoutHistory={() => setSubView('workout_history')}
            onStartExtraWorkout={() => setSubView('extra_workout')}
          />
        </div>
      )}
    </div>
  );
};

const MacroBar: React.FC<{ label: string; current: number; goal: number; unit: string; color: string }> = ({
  label,
  current,
  goal,
  unit,
  color,
}) => {
  const percent = goal > 0 ? Math.round((current / goal) * 100) : 0;
  const visualFill = Math.min(100, percent);
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 600, color: 'var(--fb-text)', marginBottom: 6 }}>
        <span>{label}</span>
        <span style={{ color: 'var(--fb-text-secondary)' }}>
          <strong style={{ color: 'var(--fb-text)' }}>{current}</strong> / {goal} {unit} ({percent}%)
        </span>
      </div>
      <div style={{ height: 8, borderRadius: 4, backgroundColor: 'var(--fb-surface-subtle)', overflow: 'hidden' }}>
        <div
          style={{
            height: '100%',
            width: `${visualFill}%`,
            backgroundColor: color,
            borderRadius: 4,
            transition: 'width 300ms ease',
          }}
        />
      </div>
    </div>
  );
};
