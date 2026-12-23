import React, { useMemo, useState, useEffect, useCallback } from 'react';
import { ProgressRing } from './ProgressRing';
import { RollingRhythmCard } from './RollingRhythmCard';
import { Profile, NutritionLog, DailyWalkingLog, MealEntry } from '../../types/database.types';
import { getDailyWalkingLog } from '../../services/walkingService';
import { getDaysSinceLastWeightUpdate } from '../../services/nutritionTargetService';
import { useClock } from '../../hooks/useClock';
import { formatDateKey } from '../../utils/formatters';
import { NotificationPromptBanner } from './NotificationPromptBanner';
import { useTheme } from '../../services/themeService';
import './home.css';

interface HomeDashboardProps {
  profile: Profile;
  todayNutrition: NutritionLog | null;
  todayMeals?: MealEntry[];
  onResumeOnboarding?: () => void;
  onNavigateSettings: () => void;
  onNavigateWalking?: () => void;
  onNavigateMeal?: () => void;
  onNavigateWorkout?: () => void;
  onNavigateSleep?: () => void;
}

function getGreeting(d: Date): string {
  const hour = d.getHours();
  if (hour < 12) return 'Good Morning';
  if (hour < 17) return 'Good Afternoon';
  return 'Good Evening';
}

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  profile,
  todayNutrition,
  todayMeals = [],
  onResumeOnboarding,
  onNavigateSettings,
  onNavigateWalking,
  onNavigateMeal,
  onNavigateWorkout,
  onNavigateSleep,
}) => {
  const { now } = useClock();
  const { resolvedTheme, setTheme } = useTheme();
  const dateStr = useMemo(() => formatDateKey(now), [now]);
  const greeting = useMemo(() => getGreeting(now), [now]);
  const formattedDate = useMemo(
    () =>
      now.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }),
    [now]
  );
  const displayName = profile.display_name || 'there';

  // Walking activity state
  const [walkingLog, setWalkingLog] = useState<DailyWalkingLog | null>(null);

  const loadWalking = useCallback(async () => {
    if (!profile.id) return;
    try {
      const data = await getDailyWalkingLog(profile.id, dateStr);
      setWalkingLog(data);
    } catch (err) {
      console.error('Failed to load walking activity on home:', err);
    }
  }, [profile.id, dateStr]);

  useEffect(() => {
    loadWalking();

    const handleSync = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      loadWalking();
    };
    window.addEventListener('fitbee:walking_updated', handleSync);
    window.addEventListener('fitbee:workout_updated', handleSync);
    window.addEventListener('focus', handleSync);
    document.addEventListener('visibilitychange', handleSync);
    return () => {
      window.removeEventListener('fitbee:walking_updated', handleSync);
      window.removeEventListener('fitbee:workout_updated', handleSync);
      window.removeEventListener('focus', handleSync);
      document.removeEventListener('visibilitychange', handleSync);
    };
  }, [loadWalking]);

  // Bi-weekly weight check-in reminder state
  const [daysSinceWeightUpdate, setDaysSinceWeightUpdate] = useState<number>(0);

  useEffect(() => {
    if (profile.id) {
      getDaysSinceLastWeightUpdate(profile.id, profile.updated_at).then((days) => {
        setDaysSinceWeightUpdate(days);
      });
    }
  }, [profile.id, profile.updated_at, now]);

  // Current nutrition from today's log (INTAKE — unchanged and uncapped)
  const currentCalories = todayNutrition?.total_calories || 0;
  const currentProtein = todayNutrition?.total_protein || 0;
  const currentCarbs = todayNutrition?.total_carbs || 0;
  const currentFat = todayNutrition?.total_fat || 0;

  // Walking expenditure
  const walkingCalories = walkingLog?.calories_burned || 0;
  const netAdjustedCalories = Math.max(0, currentCalories - walkingCalories);

  // Goals from profile (set by Gemini after onboarding)
  const goalCalories = profile.target_calories || 2000;
  const goalProtein = profile.target_protein || 120;
  const goalCarbs = profile.target_carbs || 250;
  const goalFat = profile.target_fat || 55;

  const remainingCalories = goalCalories - currentCalories;
  const isOverCalories = remainingCalories < 0;
  const todayLoggingStatus = todayNutrition?.logging_status || 'unlogged';
  const isOffGridToday = todayMeals.length === 0 && todayLoggingStatus === 'unable_to_log';
  const isFastedToday = todayMeals.length === 0 && todayLoggingStatus === 'fasted';
  const isPartialToday = todayMeals.length > 0 && todayLoggingStatus === 'partial';

  const macroCards = [
    {
      key: 'protein',
      label: 'Protein',
      current: currentProtein,
      goal: goalProtein,
      color: 'var(--fb-macro-protein)',
    },
    {
      key: 'carbs',
      label: 'Carbs',
      current: currentCarbs,
      goal: goalCarbs,
      color: 'var(--fb-macro-carbs)',
    },
    {
      key: 'fat',
      label: 'Fat',
      current: currentFat,
      goal: goalFat,
      color: 'var(--fb-macro-fat)',
    },
  ];

  return (
    <div className="fb-page-container">
      {/* ── Mobile Top Bar (hidden on >= 768px where DesktopSidebar lives) ── */}
      <div className="hd-topbar">
        <div className="hd-logo">
          <div className="hd-logo-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" />
              <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" />
            </svg>
          </div>
          <span className="hd-logo-text">FitBee</span>
        </div>

        <div className="hd-topbar-actions">
          <button
            type="button"
            className="hd-topbar-theme-btn"
            onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            aria-label={resolvedTheme === 'dark' ? 'Switch to Botanical Light theme' : 'Switch to Forest Dark theme'}
            title={resolvedTheme === 'dark' ? 'Switch to Botanical Light' : 'Switch to Forest Dark'}
          >
            {resolvedTheme === 'dark' ? (
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
            ) : (
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
              </svg>
            )}
          </button>
          <button
            type="button"
            className="hd-topbar-avatar"
            onClick={onNavigateSettings}
            aria-label="Open Profile and Nutrition Targets"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
          </button>
        </div>
      </div>

      {/* ── Greeting & Desktop Action Strip ── */}
      <div className="hd-header-strip">
        <div>
          <div className="hd-greeting-pill">
            <span>{greeting}</span>
            <span aria-hidden="true">·</span>
            <span>{formattedDate}</span>
          </div>
          <h1 className="hd-greeting-name">Welcome back, {displayName}</h1>
        </div>

        <div className="hd-header-cta-row">
          <button
            type="button"
            className="hd-btn-secondary"
            onClick={onNavigateSettings}
          >
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
            Edit Targets
          </button>
          {onNavigateMeal && (
            <button
              type="button"
              className="hd-btn-primary"
              onClick={onNavigateMeal}
            >
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              Log Meal
            </button>
          )}
        </div>
      </div>

      {/* ── Onboarding banner (if skipped) ── */}
      {onResumeOnboarding && (
        <div className="hd-onboarding-banner">
          <button type="button" onClick={onResumeOnboarding}>
            <span>Complete your onboarding to personalize your experience</span>
            <span style={{ fontWeight: 700 }}>Continue →</span>
          </button>
        </div>
      )}

      {/* ── Device-aware Push Notification Prompt Banner ── */}
      <NotificationPromptBanner userId={profile.id} />

      {/* ── 2-Week Weight Check-In Reminder Card ── */}
      {daysSinceWeightUpdate >= 14 && (
        <div className="hd-checkin-banner">
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flex: '1 1 280px' }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 11,
                background: 'var(--fb-accent-soft)',
                border: '1px solid var(--fb-accent-soft-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--fb-accent-text)',
                flexShrink: 0,
              }}
            >
              <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z" />
                <line x1="16" y1="8" x2="2" y2="22" />
                <line x1="17.5" y1="15" x2="9" y2="15" />
              </svg>
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h4 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--fb-text)' }}>
                  Bi-Weekly Check-in Due
                </h4>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: 'var(--fb-accent-soft)',
                    color: 'var(--fb-accent-text)',
                  }}
                >
                  {daysSinceWeightUpdate} days
                </span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--fb-text-secondary)', lineHeight: 1.45 }}>
                It's been {daysSinceWeightUpdate} days since your last weight check-in. Update your weight in Profile to recalibrate targets.
              </p>
            </div>
          </div>

          <button
            type="button"
            className="hd-btn-primary"
            onClick={onNavigateSettings}
          >
            Update Weight in Profile
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      )}

      {/* ── Main Responsive Dashboard Bento Grid ── */}
      <div className="fb-home-grid">
        {/* Left Column: Hero Nutrition + Quick Meals */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="hd-nutrition-card">
            <div className="hd-card">
              <div className="hd-card-header-row">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <h2 className="hd-card-title">Today's Nutrition</h2>
                    {isOffGridToday && (
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: '2px 9px',
                          borderRadius: 999,
                          background: 'var(--fb-surface-2)',
                          border: '1px solid var(--fb-border-strong)',
                          color: 'var(--fb-text-secondary)',
                        }}
                      >
                        Off-grid today
                      </span>
                    )}
                    {isFastedToday && (
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: '2px 9px',
                          borderRadius: 999,
                          background: 'rgba(99, 102, 241, 0.16)',
                          border: '1px solid rgba(99, 102, 241, 0.35)',
                          color: '#818CF8',
                        }}
                      >
                        Fasting today
                      </span>
                    )}
                    {isPartialToday && (
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: '2px 9px',
                          borderRadius: 999,
                          background: 'var(--fb-warning-bg)',
                          border: '1px solid var(--fb-warning-border)',
                          color: 'var(--fb-warning-text)',
                        }}
                      >
                        Partial log
                      </span>
                    )}
                  </div>
                  <p className="hd-card-subtitle">
                    {isOffGridToday
                      ? 'Marked Unable to log — excluded from averages'
                      : isFastedToday
                      ? 'Declared fast (0 kcal)'
                      : isPartialToday
                      ? 'Incomplete day — excluded from averages'
                      : 'Daily intake progress against active goals'}
                  </p>
                </div>
                {onNavigateMeal && (
                  <button type="button" className="hd-link-btn" onClick={onNavigateMeal}>
                    {isOffGridToday ? 'Update →' : 'Details →'}
                  </button>
                )}
              </div>

              <div className="hd-nutrition-hero" style={{ opacity: isOffGridToday ? 0.52 : 1, transition: 'opacity 180ms ease' }}>
                {/* Primary Calorie Progress Ring */}
                <div className="hd-hero-ring-wrap">
                  <ProgressRing
                    current={currentCalories}
                    goal={goalCalories}
                    label="Calories"
                    unit="kcal"
                    size={136}
                    color="var(--fb-macro-cal)"
                    animationDelay={150}
                  />
                  <div
                    className="hd-remaining-pill"
                    style={{
                      backgroundColor: isOverCalories ? 'var(--fb-warning-bg)' : 'var(--fb-accent-soft)',
                      color: isOverCalories ? 'var(--fb-warning-text)' : 'var(--fb-accent-text)',
                      border: `1px solid ${isOverCalories ? 'var(--fb-warning-border)' : 'var(--fb-accent-soft-border)'}`,
                    }}
                  >
                    {isOverCalories
                      ? `+${Math.abs(remainingCalories)} kcal over`
                      : `${remainingCalories} kcal remaining`}
                  </div>
                </div>

                {/* Horizontal Macro Sub-Cards */}
                <div className="hd-macros-column">
                  <div className="fb-macros-trio">
                    {macroCards.map((m) => {
                      const pct = m.goal > 0 ? Math.round((m.current / m.goal) * 100) : 0;
                      const fillPct = Math.min(100, pct);
                      return (
                        <div key={m.key} className="hd-macro-tile">
                          <span className="hd-macro-pct" style={{ color: m.color }}>
                            {pct}%
                          </span>
                          <span className="hd-macro-name">{m.label}</span>
                          <span className="hd-macro-val">{Math.round(m.current)}g</span>
                          <div className="hd-macro-track">
                            <div
                              className="hd-macro-fill"
                              style={{ width: `${fillPct}%`, backgroundColor: m.color }}
                            />
                          </div>
                          <span className="hd-macro-goal">/ {m.goal}g</span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Quick Calorie Ratio Bar */}
                  <div className="fb-subtile" style={{ padding: '11px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>Food Intake Goal</div>
                      <div style={{ fontSize: 14, fontWeight: 750, color: 'var(--fb-text)', marginTop: 1, fontVariantNumeric: 'tabular-nums' }}>
                        {currentCalories.toLocaleString()} / {goalCalories.toLocaleString()} kcal
                      </div>
                    </div>
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        color: 'var(--fb-accent-text)',
                        backgroundColor: 'var(--fb-accent-soft)',
                        padding: '4px 10px',
                        borderRadius: 999,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {goalCalories > 0 ? Math.round((currentCalories / goalCalories) * 100) : 0}%
                    </span>
                  </div>
                </div>
              </div>

              {/* Net Adjusted Calories & Daily Walking Shortcut */}
              <button
                type="button"
                className="hd-walking-strip"
                data-interactive={onNavigateWalking ? 'true' : 'false'}
                onClick={onNavigateWalking}
                disabled={!onNavigateWalking}
                style={{ cursor: onNavigateWalking ? 'pointer' : 'default' }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 650, color: 'var(--fb-text)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span>Net adjusted calories</span>
                    {onNavigateWalking && (
                      <span style={{ fontSize: 11.5, fontWeight: 650, color: 'var(--fb-accent-text)' }}>
                        {walkingCalories > 0 ? 'Edit walking →' : '+ Log walking →'}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--fb-text-secondary)', marginTop: 2 }}>
                    {walkingCalories > 0 ? (
                      <>
                        <span>{currentCalories} kcal consumed</span>
                        <span style={{ margin: '0 4px' }}>−</span>
                        <span style={{ color: 'var(--fb-accent-text)', fontWeight: 600 }}>~{walkingCalories} kcal walking</span>
                      </>
                    ) : (
                      <span>Actual food intake (no walking logged today)</span>
                    )}
                  </div>
                </div>

                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--fb-accent-text)', fontVariantNumeric: 'tabular-nums' }}>
                    ~{netAdjustedCalories} kcal
                  </div>
                  {walkingCalories > 0 && (
                    <div style={{ fontSize: 11, color: 'var(--fb-accent-text)', fontWeight: 600, marginTop: 1 }}>
                      Walking −{walkingCalories} kcal
                    </div>
                  )}
                </div>
              </button>
            </div>
          </div>

          {/* Quick Meals Card */}
          <div className="hd-card">
            <div className="hd-card-header-row" style={{ marginBottom: 14 }}>
              <div>
                <h2 className="hd-card-title">Today's Meals</h2>
                <p className="hd-card-subtitle">
                  {todayMeals.length === 0
                    ? 'Nothing logged yet today'
                    : `${todayMeals.length} ${todayMeals.length === 1 ? 'meal' : 'meals'} logged today`}
                </p>
              </div>
              {onNavigateMeal && (
                <button type="button" className="hd-link-btn" onClick={onNavigateMeal}>
                  {todayMeals.length > 0 ? 'View All →' : 'Open Log Meal →'}
                </button>
              )}
            </div>

            <div className="hd-meals-mini-grid">
              {todayMeals.slice(0, 2).map((meal, idx) => {
                const title =
                  meal.raw_text && meal.raw_text.trim() && meal.raw_text !== 'Custom Logged Meal'
                    ? meal.raw_text.split('\n')[0]
                    : `Meal ${idx + 1}`;
                return (
                  <button
                    key={meal.id || idx}
                    type="button"
                    className="hd-meal-mini-tile"
                    onClick={onNavigateMeal}
                    disabled={!onNavigateMeal}
                  >
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', width: '100%' }}>
                      {title}
                    </div>
                    <div>
                      <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--fb-accent-text)', fontVariantNumeric: 'tabular-nums' }}>
                        {meal.calories} <span style={{ fontSize: 11, fontWeight: 500 }}>kcal</span>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--fb-text-muted)', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>
                        P {meal.protein}g · C {meal.carbs}g · F {meal.fat}g
                      </div>
                    </div>
                  </button>
                );
              })}

              {onNavigateMeal && (
                <button
                  type="button"
                  className="hd-meal-add-tile"
                  onClick={onNavigateMeal}
                >
                  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" />
                    <line x1="12" y1="8" x2="12" y2="16" />
                    <line x1="8" y1="12" x2="16" y2="12" />
                  </svg>
                  <span>Log Meal</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Calm Rolling 7-Day Rhythm (replaces brittle Workout/Meal streaks) */}
        <div>
          <RollingRhythmCard
            profile={profile}
            onNavigateWorkout={onNavigateWorkout}
            onNavigateMeal={onNavigateMeal}
            onNavigateSleep={onNavigateSleep}
          />
        </div>
      </div>
    </div>
  );
};
