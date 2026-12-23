import React, { useCallback, useEffect, useState } from 'react';
import { Profile } from '../../types/database.types';
import { supabase } from '../../services/supabaseClient';
import {
  fetchNutritionLogsRange,
  formatDateKey,
  getEffectiveMealDayStatus,
} from '../../services/nutritionHistoryService';
import { fetchSleepSessionsByWakeDateRange, formatSleepDuration } from '../../services/sleepService';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { useClock } from '../../hooks/useClock';
import { DumbbellIcon, MoonIcon, UtensilsIcon } from '../Habits/icons/HabitsIcons';

interface RollingRhythmCardProps {
  profile: Profile;
  onNavigateWorkout?: () => void;
  onNavigateMeal?: () => void;
  onNavigateSleep?: () => void;
}

interface DayDot {
  dateStr: string;
  label: string;
  hasWorkout: boolean;
  mealState: 'logged' | 'partial' | 'unable_to_log' | 'fasted' | 'unlogged';
  sleepSeconds: number;
}

interface RhythmSummary {
  days: DayDot[];
  workoutCount: number;
  mealsLoggedCount: number;
  mealsOffGridCount: number;
  avgSleepSeconds: number;
  sleepDaysCount: number;
}

export const RollingRhythmCard: React.FC<RollingRhythmCardProps> = ({
  profile,
  onNavigateWorkout,
  onNavigateMeal,
  onNavigateSleep,
}) => {
  const { now, todayKey } = useClock();
  const [summary, setSummary] = useState<RhythmSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const loadRhythm = useCallback(async () => {
    if (!profile?.id) return;
    try {
      const daysList: Date[] = [];
      for (let i = 6; i >= 0; i--) {
        daysList.push(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
      }
      const startKey = formatDateKey(daysList[0]);
      const endKey = formatDateKey(daysList[daysList.length - 1]);
      const startIso = new Date(
        daysList[0].getFullYear(),
        daysList[0].getMonth(),
        daysList[0].getDate(),
        0,
        0,
        0,
        0
      ).toISOString();
      const endIso = new Date(
        daysList[6].getFullYear(),
        daysList[6].getMonth(),
        daysList[6].getDate(),
        23,
        59,
        59,
        999
      ).toISOString();

      const [workoutsRes, nutritionMap, sleepSessions] = await Promise.all([
        supabase
          .from('workout_logs')
          .select('logged_at, status')
          .eq('user_id', profile.id)
          .gte('logged_at', startIso)
          .lte('logged_at', endIso),
        fetchNutritionLogsRange(profile.id, startKey, endKey, false),
        fetchSleepSessionsByWakeDateRange(profile.id, startKey, endKey),
      ]);

      const workoutDates = new Set<string>();
      for (const w of workoutsRes.data || []) {
        if (w.status && w.status !== 'completed') continue;
        if (w.logged_at) {
          workoutDates.add(formatDateKey(new Date(w.logged_at)));
        }
      }

      const sleepByDay: Record<string, number> = {};
      for (const s of sleepSessions) {
        sleepByDay[s.wake_date] = (sleepByDay[s.wake_date] || 0) + (s.duration_seconds || 0);
      }

      let workoutCount = 0;
      let mealsLoggedCount = 0;
      let mealsOffGridCount = 0;
      let sleepSum = 0;
      let sleepDaysCount = 0;

      const dots: DayDot[] = daysList.map((dt) => {
        const dk = formatDateKey(dt);
        const hasWorkout = workoutDates.has(dk);
        const mealState = getEffectiveMealDayStatus(nutritionMap[dk]);
        const sleepSec = sleepByDay[dk] || 0;

        if (hasWorkout) workoutCount += 1;
        if (mealState === 'logged' || mealState === 'fasted') mealsLoggedCount += 1;
        if (mealState === 'unable_to_log') mealsOffGridCount += 1;
        if (sleepSec > 0) {
          sleepSum += sleepSec;
          sleepDaysCount += 1;
        }

        return {
          dateStr: dk,
          label: dt.toLocaleDateString('en-US', { weekday: 'narrow' }),
          hasWorkout,
          mealState,
          sleepSeconds: sleepSec,
        };
      });

      setSummary({
        days: dots,
        workoutCount,
        mealsLoggedCount,
        mealsOffGridCount,
        avgSleepSeconds: sleepDaysCount > 0 ? Math.round(sleepSum / sleepDaysCount) : 0,
        sleepDaysCount,
      });
    } catch (err) {
      console.warn('Could not load 7-day rhythm:', err);
    } finally {
      setLoading(false);
    }
  }, [profile?.id, todayKey]);

  useEffect(() => {
    loadRhythm();
    const handler = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      loadRhythm();
    };
    window.addEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handler);
    window.addEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handler);
    window.addEventListener(REALTIME_EVENTS.SLEEP_UPDATED, handler);
    return () => {
      window.removeEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handler);
      window.removeEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handler);
      window.removeEventListener(REALTIME_EVENTS.SLEEP_UPDATED, handler);
    };
  }, [loadRhythm]);

  return (
    <div className="hd-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h2 className="hd-card-title" style={{ margin: 0 }}>
          Last 7 Days
        </h2>
        <p className="hd-card-subtitle" style={{ margin: '3px 0 0' }}>
          Calm rolling snapshot — rest &amp; off-grid days never reset you to zero.
        </p>
      </div>

      {loading || !summary ? (
        <div style={{ padding: '20px 0', textAlign: 'center', fontSize: 13, color: 'var(--fb-text-muted)' }}>
          Loading 7-day snapshot…
        </div>
      ) : (
        <>
          {/* 3 Calm Metric Rows */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <button
              type="button"
              onClick={onNavigateWorkout}
              disabled={!onNavigateWorkout}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '12px 14px',
                borderRadius: 14,
                border: '1px solid var(--fb-border)',
                background: 'var(--fb-surface-2)',
                cursor: onNavigateWorkout ? 'pointer' : 'default',
                textAlign: 'left',
                fontFamily: 'inherit',
                width: '100%',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ width: 32, height: 32, borderRadius: 9, background: 'var(--fb-accent-soft)', color: 'var(--fb-accent-text)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                  <DumbbellIcon size={16} />
                </span>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-text)' }}>Workouts</div>
                  <div style={{ fontSize: 11.5, color: 'var(--fb-text-muted)' }}>Completed sessions</div>
                </div>
              </div>
              <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--fb-text)', fontVariantNumeric: 'tabular-nums' }}>
                {summary.workoutCount} <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-muted)' }}>/ 7d</span>
              </div>
            </button>

            <button
              type="button"
              onClick={onNavigateMeal}
              disabled={!onNavigateMeal}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '12px 14px',
                borderRadius: 14,
                border: '1px solid var(--fb-border)',
                background: 'var(--fb-surface-2)',
                cursor: onNavigateMeal ? 'pointer' : 'default',
                textAlign: 'left',
                fontFamily: 'inherit',
                width: '100%',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ width: 32, height: 32, borderRadius: 9, background: 'rgba(249, 115, 22, 0.14)', color: '#F97316', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                  <UtensilsIcon size={16} />
                </span>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-text)' }}>Meals Tracked</div>
                  <div style={{ fontSize: 11.5, color: 'var(--fb-text-muted)' }}>
                    {summary.mealsOffGridCount > 0
                      ? `${summary.mealsOffGridCount} off-grid (excluded)`
                      : 'Complete days logged'}
                  </div>
                </div>
              </div>
              <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--fb-text)', fontVariantNumeric: 'tabular-nums' }}>
                {summary.mealsLoggedCount} <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-muted)' }}>/ 7d</span>
              </div>
            </button>

            <button
              type="button"
              onClick={onNavigateSleep}
              disabled={!onNavigateSleep}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '12px 14px',
                borderRadius: 14,
                border: '1px solid var(--fb-border)',
                background: 'var(--fb-surface-2)',
                cursor: onNavigateSleep ? 'pointer' : 'default',
                textAlign: 'left',
                fontFamily: 'inherit',
                width: '100%',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ width: 32, height: 32, borderRadius: 9, background: 'rgba(99, 102, 241, 0.16)', color: '#818CF8', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                  <MoonIcon size={16} />
                </span>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-text)' }}>Avg Sleep</div>
                  <div style={{ fontSize: 11.5, color: 'var(--fb-text-muted)' }}>
                    {summary.sleepDaysCount > 0 ? `${summary.sleepDaysCount} days logged` : 'No sleep logged yet'}
                  </div>
                </div>
              </div>
              <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--fb-text)', fontVariantNumeric: 'tabular-nums' }}>
                {summary.sleepDaysCount > 0 ? formatSleepDuration(summary.avgSleepSeconds) : '—'}
              </div>
            </button>
          </div>

          {/* 7-Day Minimal Dot Strip */}
          <div
            style={{
              paddingTop: 12,
              borderTop: '1px solid var(--fb-border)',
              display: 'grid',
              gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
              gap: 4,
              textAlign: 'center',
            }}
          >
            {summary.days.map((d) => {
              const isToday = d.dateStr === todayKey;
              return (
                <div key={d.dateStr} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: isToday ? 800 : 600, color: isToday ? 'var(--fb-accent-text)' : 'var(--fb-text-muted)' }}>
                    {d.label}
                  </span>
                  <div style={{ display: 'flex', gap: 3 }}>
                    <span
                      title={d.hasWorkout ? 'Workout logged' : 'Rest / no workout'}
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: d.hasWorkout ? 'var(--fb-accent)' : 'var(--fb-border-strong)',
                        opacity: d.hasWorkout ? 1 : 0.4,
                      }}
                    />
                    <span
                      title={
                        d.mealState === 'logged'
                          ? 'Meals logged'
                          : d.mealState === 'partial'
                          ? 'Partial meal log'
                          : d.mealState === 'unable_to_log'
                          ? 'Unable to log'
                          : d.mealState === 'fasted'
                          ? 'Fasted'
                          : 'No meal log'
                      }
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background:
                          d.mealState === 'logged'
                            ? '#F97316'
                            : d.mealState === 'partial'
                            ? '#EAB308'
                            : d.mealState === 'fasted'
                            ? '#6366F1'
                            : d.mealState === 'unable_to_log'
                            ? '#94A3B8'
                            : 'var(--fb-border-strong)',
                        opacity: d.mealState === 'unlogged' ? 0.4 : 1,
                      }}
                    />
                    <span
                      title={d.sleepSeconds > 0 ? formatSleepDuration(d.sleepSeconds) : 'No sleep logged'}
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: d.sleepSeconds > 0 ? '#6366F1' : 'var(--fb-border-strong)',
                        opacity: d.sleepSeconds > 0 ? 1 : 0.4,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
