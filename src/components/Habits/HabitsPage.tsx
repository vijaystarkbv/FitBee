import React, { useState, useEffect, useCallback } from 'react';
import { Profile, NutritionLog, DailyWalkingLog } from '../../types/database.types';
import { getStreakSummary, StreakSummary, formatDateKey } from '../../services/streakService';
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
  onNavigateMeal?: () => void;
  resetSignal?: number;
  initialShortcut?: 'hitlist' | 'sleep' | 'timeline' | 'timeline_analytics' | null;
  onConsumeShortcut?: () => void;
  onSubRouteChange?: (subRoute: 'main' | 'daily_hitlist' | 'sleep' | 'timeline' | 'timeline_analytics') => void;
}

export const HabitsPage: React.FC<HabitsPageProps> = ({
  profile,
  todayNutrition,
  onBackToHome,
  onNavigateWorkout,
  onNavigateMeal,
  resetSignal = 0,
  initialShortcut = null,
  onConsumeShortcut,
  onSubRouteChange,
}) => {
  const { now } = useClock();
  const todayKey = formatDateKey(now);
  const [summary, setSummary] = useState<StreakSummary | null>(null);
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

  // Main navigation state: 'habit' | 'analysis'
  const [activeTab, setActiveTab] = useState<'habit' | 'analysis'>('habit');
  // Sub-view navigation state
  const [subView, setSubView] = useState<
    | 'main'
    | 'nutrition_history'
    | 'workout_history'
    | 'workout_progress'
    | 'extra_workout'
    | 'daily_hitlist'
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

  const fetchStreak = useCallback(async () => {
    try {
      const data = await getStreakSummary(profile);
      setSummary(data);
    } catch (err) {
      console.error('Failed to load streak summary for Habits page:', err);
    } finally {
      setLoading(false);
    }
  }, [profile?.id, todayKey]);

  useEffect(() => {
    fetchStreak();
    loadHitlistPreview();
    loadSleepPreview();
    loadTimelinePreview();
    loadWalking();

    const handleSync = () => {
      fetchStreak();
      loadHitlistPreview();
      loadSleepPreview();
      loadTimelinePreview();
      loadWalking();
    };

    window.addEventListener(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.HABIT_LOGS_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.HABITS_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.WALKING_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.SLEEP_UPDATED, handleSync);
    window.addEventListener(REALTIME_EVENTS.TIMELINE_UPDATED, handleSync);

    return () => {
      window.removeEventListener(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.HABIT_LOGS_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.HABITS_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.WALKING_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.SLEEP_UPDATED, handleSync);
      window.removeEventListener(REALTIME_EVENTS.TIMELINE_UPDATED, handleSync);
    };
  }, [fetchStreak, loadHitlistPreview, loadSleepPreview, loadTimelinePreview, loadWalking]);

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

  // Overall 4-metric target completion score using net calories (food - walking burn)
  const nutritionScoreResult = calculateNutritionTargetsScore(
    {
      calories: currentCalories,
      protein: currentProtein,
      carbs: currentCarbs,
      fat: currentFat,
    },
    targets,
    walkingBurn
  );
  const nutritionTargetPercentage = nutritionScoreResult.overallScore;
  const isNutritionComplete = nutritionScoreResult.isCompleted;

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
          fetchStreak();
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
        Loading Habits & Streak Progress...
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
            Daily Habits & Consistency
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
            <span>Habit</span>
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

      {/* ── View 1: Habit Content (Unchanged logic, responsive 2-col desktop layout) ── */}
      {activeTab === 'habit' && (
        <div className="fb-two-col-grid" style={{ animation: 'fadeIn 220ms cubic-bezier(0.4, 0, 0.2, 1)' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Habit Completion Status Banner */}
          {summary && (() => {
            const isFrozen = summary.todayStatus === 'FROZEN';
            const isPartial = summary.todayStatus === 'PARTIAL';
            const isFull = summary.todayStatus === 'FULL';

            const bannerBg = isFrozen
              ? 'var(--fb-info-soft)'
              : isFull || isPartial
                ? 'var(--fb-success-soft)'
                : 'var(--fb-warning-soft)';
            const bannerBorder = isFrozen
              ? 'var(--fb-info-border)'
              : isFull || isPartial
                ? 'var(--fb-success-border)'
                : 'var(--fb-warning-border)';
            const badgeBg = isFrozen
              ? 'var(--fb-info)'
              : isFull || isPartial
                ? 'var(--fb-accent)'
                : 'var(--fb-warning)';
            const badgeColor = isFrozen || isFull || isPartial ? 'var(--fb-accent-on)' : '#FFFFFF';
            const titleText = isFrozen
              ? 'Streak Freeze Active'
              : isFull
                ? "Today's Habits Completed!"
                : isPartial
                  ? 'Partial Credit Today (Grace)'
                  : 'Habits In Progress';
            const subtitleText = isFrozen
              ? 'A Streak Freeze protected your streak for today.'
              : isFull
                ? summary.todayIsRestDay
                  ? 'Streak day awarded for rest & meeting your nutrition targets.'
                  : 'Streak day awarded for completing workout & nutrition targets.'
                : isPartial
                  ? 'Partial progress kept your streak alive today — complete remaining goals for full credit.'
                  : summary.todayIsRestDay
                    ? "Today is a scheduled rest day — hit your nutrition targets to secure today's streak."
                    : "Complete your workout and daily nutrition goals to secure today's streak.";

            return (
              <div
                style={{
                  backgroundColor: bannerBg,
                  borderRadius: 16,
                  padding: '16px 18px',
                  border: `1px solid ${bannerBorder}`,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 14,
                }}
              >
                <div
                  style={{
                    width: 42,
                    height: 42,
                    flexShrink: 0,
                    borderRadius: 12,
                    backgroundColor: badgeBg,
                    color: badgeColor,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {isFrozen ? (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="12" y1="2" x2="12" y2="22" />
                      <path d="M20 16l-4-4 4-4" />
                      <path d="M4 8l4 4-4 4" />
                      <path d="M16 4l-4 4-4-4" />
                      <path d="M8 20l4-4 4 4" />
                    </svg>
                  ) : isFull ? (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  ) : isPartial ? (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" stroke="none" />
                    </svg>
                  ) : (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                    </svg>
                  )}
                </div>

                <div>
                  <h3 style={{ fontSize: 15.5, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
                    {titleText}
                  </h3>
                  <p style={{ fontSize: 13, color: 'var(--fb-text-secondary)', margin: '2px 0 0' }}>
                    {subtitleText}
                  </p>
                </div>
              </div>
            );
          })()}

          {/* Daily Checklist Card */}
          <div className="hd-card" style={{ padding: 22 }}>
            <h2 className="hd-card-title" style={{ marginBottom: 16 }}>
              Today's Habit Checklist
            </h2>

            {/* Habit 1: Workout / Rest Day */}
            <div
              role={onNavigateWorkout ? 'button' : undefined}
              tabIndex={onNavigateWorkout ? 0 : undefined}
              onClick={() => onNavigateWorkout?.()}
              onKeyDown={(e) => {
                if (onNavigateWorkout && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onNavigateWorkout();
                }
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '14px 16px',
                borderRadius: 12,
                backgroundColor: 'var(--fb-surface-2)',
                marginBottom: 12,
                border: '1px solid var(--fb-border)',
                cursor: onNavigateWorkout ? 'pointer' : 'default',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
                <div style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: 'var(--fb-accent-soft)', color: 'var(--fb-accent-text)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M6 12h12" />
                    <path d="M4 8v8" />
                    <path d="M20 8v8" />
                  </svg>
                </div>
                <div style={{ minWidth: 0 }}>
                  <p style={{ fontSize: 15, fontWeight: 650, color: 'var(--fb-text)', margin: 0 }}>
                    {summary?.todayIsRestDay ? 'Scheduled Rest Day' : 'Workout Session'}
                  </p>
                  <p style={{ fontSize: 12, color: 'var(--fb-text-secondary)', margin: '2px 0 0' }}>
                    {summary?.todayIsRestDay
                      ? 'Rest & recovery automatically satisfies workout requirement'
                      : 'Complete all exercises for today\'s routine'}
                  </p>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                <div
                  style={{
                    padding: '4px 10px',
                    borderRadius: 999,
                    backgroundColor: summary?.todayWorkoutComplete ? 'var(--fb-success-soft)' : 'var(--fb-surface-subtle)',
                    border: summary?.todayWorkoutComplete ? '1px solid var(--fb-success-border)' : '1px solid var(--fb-border)',
                    color: summary?.todayWorkoutComplete ? 'var(--fb-success-text)' : 'var(--fb-text-muted)',
                    fontSize: 12,
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {summary?.todayWorkoutComplete ? '✓ Satisfied' : 'Pending'}
                </div>
                {onNavigateWorkout && (
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-accent-text)', whiteSpace: 'nowrap' }}>Go →</span>
                )}
              </div>
            </div>

            {/* Habit 2: Nutrition Targets */}
            <div
              role={onNavigateMeal ? 'button' : undefined}
              tabIndex={onNavigateMeal ? 0 : undefined}
              onClick={() => onNavigateMeal?.()}
              onKeyDown={(e) => {
                if (onNavigateMeal && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onNavigateMeal();
                }
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '14px 16px',
                borderRadius: 12,
                backgroundColor: 'var(--fb-surface-2)',
                border: '1px solid var(--fb-border)',
                cursor: onNavigateMeal ? 'pointer' : 'default',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
                <div style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: 'var(--fb-accent-soft)', color: 'var(--fb-accent-text)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M18 2v6a3 3 0 0 1-3 3 3 3 0 0 1-3-3V2" />
                    <path d="M15 2v18" />
                    <line x1="6" y1="2" x2="6" y2="22" />
                    <line x1="3" y1="2" x2="9" y2="2" />
                    <line x1="3" y1="6" x2="9" y2="6" />
                  </svg>
                </div>
                <div style={{ minWidth: 0 }}>
                  <p style={{ fontSize: 15, fontWeight: 650, color: 'var(--fb-text)', margin: 0 }}>
                    Nutrition Targets
                  </p>
                  <p style={{ fontSize: 12, color: 'var(--fb-text-secondary)', margin: '2px 0 0' }}>
                    Finished {nutritionTargetPercentage}% of today's target
                    {walkingBurn > 0 ? ` (Net ${nutritionScoreResult.netCalories} kcal)` : ''}
                  </p>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                <div
                  style={{
                    padding: '4px 10px',
                    borderRadius: 999,
                    backgroundColor: isNutritionComplete ? 'var(--fb-success-soft)' : 'var(--fb-surface-subtle)',
                    border: isNutritionComplete ? '1px solid var(--fb-success-border)' : '1px solid var(--fb-border)',
                    color: isNutritionComplete ? 'var(--fb-success-text)' : 'var(--fb-text-muted)',
                    fontSize: 12,
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {isNutritionComplete ? '✓ Met' : 'Incomplete'}
                </div>
                {onNavigateMeal && (
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-accent-text)', whiteSpace: 'nowrap' }}>Go →</span>
                )}
              </div>
            </div>
          </div>

          {/* ── Actionable Daily Hitlist Card ── */}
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
