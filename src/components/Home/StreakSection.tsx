import React, { useState, useEffect, useCallback } from 'react';
import { Profile } from '../../types/database.types';
import {
  getStreakSummary,
  StreakSummary,
  formatDateKey,
  consumeStreakFreeze,
  declineStreakFreeze,
} from '../../services/streakService';
import { StreakCalendar } from './StreakCalendar';
import { StreakFreezeModal } from './StreakFreezeModal';
import { useClock } from '../../hooks/useClock';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { REALTIME_EVENTS } from '../../services/realtimeService';

interface StreakSectionProps {
  profile: Profile;
}

export const StreakSection: React.FC<StreakSectionProps> = ({ profile }) => {
  const { now } = useClock(); // Re-evaluates when Dev Time Machine shifts date
  const todayKey = formatDateKey(now);
  const [summary, setSummary] = useState<StreakSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showCalendar, setShowCalendar] = useState<boolean>(false);

  const fetchStreak = useCallback(async () => {
    try {
      setLoadError(null);
      const data = await getStreakSummary(profile);
      setSummary(data);
    } catch (err) {
      console.error('Failed to calculate streak data:', err);
      setLoadError('Could not load streak summary right now.');
    } finally {
      setLoading(false);
    }
  }, [profile?.id, todayKey]);

  useEffect(() => {
    fetchStreak();

    const handleStreakSync = () => {
      fetchStreak();
    };

    window.addEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handleStreakSync);
    window.addEventListener(REALTIME_EVENTS.WALKING_UPDATED, handleStreakSync);
    window.addEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handleStreakSync);

    return () => {
      window.removeEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handleStreakSync);
      window.removeEventListener(REALTIME_EVENTS.WALKING_UPDATED, handleStreakSync);
      window.removeEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handleStreakSync);
    };
  }, [fetchStreak]);

  const handleUseFreeze = async () => {
    if (!summary?.missedDayEligibleForFreeze) return;
    await consumeStreakFreeze(profile, summary.missedDayEligibleForFreeze, {
      freezeCount: summary.freezeCount,
      milestonesEarned: Math.floor(Math.max(summary.currentStreak, summary.longestStreak) / 25),
    });
    await fetchStreak();
  };

  const handleDeclineFreeze = async () => {
    if (!summary?.missedDayEligibleForFreeze) return;
    await declineStreakFreeze(profile, summary.missedDayEligibleForFreeze);
    await fetchStreak();
  };

  if (loading) {
    return (
      <div className="hd-streak-section">
        <div className="hd-card" style={{ padding: 24, textAlign: 'center', color: 'var(--fb-text-muted)' }}>
          Loading streak progress...
        </div>
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="hd-streak-section">
        <div className="hd-card" style={{ padding: 24, textAlign: 'center', color: 'var(--fb-danger-text)' }}>
          <p style={{ margin: '0 0 10px', fontSize: 13 }}>{loadError || 'Could not load streak progress.'}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void fetchStreak();
            }}
            style={{
              padding: '6px 14px',
              borderRadius: 8,
              border: '1px solid var(--fb-danger-border)',
              background: 'var(--fb-danger-bg)',
              color: 'var(--fb-danger-text)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="hd-streak-section">
      {/* Freeze Prompt Modal if a missed day is eligible to be saved */}
      {summary.missedDayEligibleForFreeze && (
        <StreakFreezeModal
          missedDateStr={summary.missedDayEligibleForFreeze}
          freezeCount={summary.freezeCount}
          onUseFreeze={handleUseFreeze}
          onDecline={handleDeclineFreeze}
        />
      )}

      <div className="hd-card" style={{ padding: '22px 20px' }}>
      {/* CSS Micro-animation keyframe for checkmark bounce */}
      <style>{`
        @keyframes streakCheckBounce {
          0% { transform: scale(0.6); opacity: 0; }
          50% { transform: scale(1.18); }
          100% { transform: scale(1); opacity: 1; }
        }
      `}</style>

      {/* ── Section Header ── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 18,
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 10,
                backgroundColor: summary.currentStreak > 0 ? 'rgba(217, 119, 63, 0.14)' : 'var(--fb-surface-subtle)',
                color: summary.currentStreak > 0 ? '#D9773F' : 'var(--fb-text-muted)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              aria-hidden="true"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
              </svg>
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h2 className="hd-card-title" style={{ margin: 0 }}>
                  {summary.currentStreak} {summary.currentStreak === 1 ? 'Day' : 'Days'} Streak
                </h2>

                {/* Freeze Counter Badge if user has available freezes */}
                {summary.freezeCount > 0 && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      backgroundColor: 'var(--fb-info-bg)',
                      border: '1px solid var(--fb-info-border)',
                      color: 'var(--fb-info-text)',
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: 10,
                    }}
                    title="Earned streak freeze available"
                  >
                    <span>❄️</span>
                    <span>{summary.freezeCount}</span>
                  </span>
                )}
              </div>
              <p className="hd-card-subtitle" style={{ margin: '2px 0 0' }}>
                Workout + Nutrition target consistency
              </p>
            </div>
          </div>
        </div>

        {/* Calendar History Toggle Icon Button */}
        <button
          type="button"
          onClick={() => setShowCalendar((prev) => !prev)}
          style={{
            width: 40,
            height: 40,
            borderRadius: 12,
            backgroundColor: showCalendar ? 'var(--fb-accent)' : 'var(--fb-surface-subtle)',
            color: showCalendar ? 'var(--fb-accent-on)' : 'var(--fb-text-secondary)',
            border: '1px solid var(--fb-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            transition: 'all 180ms ease',
          }}
          aria-label="Toggle streak calendar history"
        >
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="3" y1="10" x2="21" y2="10" />
          </svg>
        </button>
      </div>

      {/* ── Weekly 7-Day Streak Row ── */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(7, 1fr)',
          gap: 8,
          textAlign: 'center',
        }}
      >
        {summary.weeklyDays.map((day) => {
          // Determine styling based on daily status
          let badgeBg = 'var(--fb-surface-subtle)';
          let badgeColor = 'var(--fb-text-secondary)';
          let badgeShadow = 'none';

          if (day.status === 'FROZEN') {
            badgeBg = 'linear-gradient(180deg, #7BAAF0 0%, #6B9FE8 100%)';
            badgeColor = '#FFFFFF';
            badgeShadow = '0 4px 12px rgba(107, 159, 232, 0.25)';
          } else if (day.status === 'FULL') {
            badgeBg = 'linear-gradient(180deg, #E0824B 0%, #D9773F 100%)';
            badgeColor = '#FFFFFF';
            badgeShadow = '0 4px 12px rgba(217, 119, 63, 0.25)';
          } else if (day.status === 'PARTIAL' && day.isStreak) {
            badgeBg = 'linear-gradient(180deg, #EFB37D 0%, #E8A66A 100%)';
            badgeColor = '#451A03';
            badgeShadow = '0 3px 10px rgba(232, 166, 106, 0.22)';
          } else if (day.isToday) {
            badgeBg = 'var(--fb-accent-soft)';
            badgeColor = 'var(--fb-accent-text)';
          } else if (day.isFuture) {
            badgeColor = 'var(--fb-text-muted)';
          }

          return (
            <div
              key={day.dateStr}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 6,
                opacity: day.isFuture && !day.isStreak ? 0.55 : 1,
              }}
            >
              {/* Day Badge */}
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                  background: badgeBg,
                  color: badgeColor,
                  fontSize: day.isStreak ? 15 : 13,
                  fontWeight: day.isStreak || day.isToday ? 750 : 600,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: day.isToday ? '1.8px solid var(--fb-accent)' : '1px solid var(--fb-border)',
                  transition: 'all 200ms ease',
                  animation: day.isStreak ? 'streakCheckBounce 280ms cubic-bezier(0.16, 1, 0.3, 1)' : 'none',
                  boxShadow: badgeShadow,
                }}
              >
                {day.status === 'FROZEN' ? (
                  <span>❄️</span>
                ) : day.status === 'FULL' ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                ) : day.status === 'PARTIAL' && day.isStreak ? (
                  <span style={{ fontSize: 13, fontWeight: 800 }}>⚡</span>
                ) : (
                  day.dayLabel
                )}
              </div>

              {/* Today Indicator Dot / Label */}
              <span
                style={{
                  fontSize: 10,
                  fontWeight: day.isToday ? 750 : 500,
                  color: day.isToday ? 'var(--fb-accent-text)' : 'var(--fb-text-muted)',
                  textTransform: 'uppercase',
                }}
              >
                {day.isToday ? 'Today' : day.dayLabel}
              </span>
            </div>
          );
        })}
      </div>

      {/* Consistency Breakdown Strip inside Streak Card */}
      <div
        style={{
          marginTop: 18,
          paddingTop: 14,
          borderTop: '1px solid var(--fb-border)',
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: 10,
        }}
      >
        <div className="fb-subtile" style={{ padding: '10px 12px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-muted)' }}>Today's Workout</div>
          <div
            style={{
              fontSize: 13,
              fontWeight: 700,
              color: summary.todayWorkoutComplete ? 'var(--fb-success-text)' : 'var(--fb-text)',
              marginTop: 2,
            }}
          >
            {summary.todayWorkoutComplete
              ? summary.todayIsRestDay
                ? '✓ Rest Day'
                : '✓ Completed'
              : 'Pending'}
          </div>
        </div>
        <div className="fb-subtile" style={{ padding: '10px 12px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-muted)' }}>Nutrition Target</div>
          <div
            style={{
              fontSize: 13,
              fontWeight: 700,
              color: summary.todayNutritionComplete ? 'var(--fb-success-text)' : 'var(--fb-text)',
              marginTop: 2,
            }}
          >
            {summary.todayNutritionComplete ? '✓ On Track' : `${summary.todayNutritionScore || 0}% score`}
          </div>
        </div>
      </div>

      {/* ── Sliding Calendar History View ── */}
      {showCalendar && (
        <ErrorBoundary fallback={<div style={{ padding: 16, textAlign: 'center', color: 'var(--fb-text-muted)', fontSize: 13 }}>Unable to display calendar history.</div>}>
          <StreakCalendar streakMap={summary.streakMap || {}} />
        </ErrorBoundary>
      )}
      </div>
    </div>
  );
};
