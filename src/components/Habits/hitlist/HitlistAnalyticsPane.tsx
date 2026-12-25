import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Habit } from '../../../types/database.types';
import {
  fetchHabitMonthlyAnalytics,
  formatDuration,
  formatDurationShort,
} from '../../../services/habitService';
import { formatDateKey } from '../../../services/streakService';
import { REALTIME_EVENTS } from '../../../services/realtimeService';
import { MonthlyHabitAnalytics } from './hitlistTypes';
import { BotanicalHeatmapCalendar } from './BotanicalHeatmapCalendar';
import { DayInspectorPanel } from './DayInspectorPanel';
import { MonthlyDailyBarChart } from './MonthlyDailyBarChart';
import { CheckSquareIcon, FlameIcon, StopwatchIcon } from '../icons/HabitsIcons';

interface HitlistAnalyticsPaneProps {
  userId: string;
  habits: Habit[];
  focusedHabit: Habit;
  currentDate: Date;
  liveTodayBonusSeconds: number;
  onSelectFocusedHabit: (habitId: string) => void;
  onDataMutated: () => void;
  refreshTrigger: number;
}

export const HitlistAnalyticsPane: React.FC<HitlistAnalyticsPaneProps> = ({
  userId,
  habits,
  focusedHabit,
  currentDate,
  liveTodayBonusSeconds,
  onSelectFocusedHabit,
  onDataMutated,
  refreshTrigger,
}) => {
  const todayStr = formatDateKey(currentDate);
  const [viewYear, setViewYear] = useState<number>(currentDate.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(currentDate.getMonth());
  const [selectedDateStr, setSelectedDateStr] = useState<string>(todayStr);
  const [analytics, setAnalytics] = useState<MonthlyHabitAnalytics | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const requestNonceRef = useRef<number>(0);

  const loadAnalytics = useCallback(async () => {
    const myNonce = ++requestNonceRef.current;
    setLoading(true);
    try {
      const data = await fetchHabitMonthlyAnalytics(
        userId,
        focusedHabit,
        viewYear,
        viewMonth,
        currentDate
      );
      if (myNonce !== requestNonceRef.current) return; // Drop stale rapid-switch fetches
      setAnalytics(data);

      // Keep selectedDateStr within viewed month cleanly
      const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-`;
      setSelectedDateStr((curr) => {
        if (curr.startsWith(monthPrefix)) return curr;
        if (viewYear === currentDate.getFullYear() && viewMonth === currentDate.getMonth()) {
          return todayStr;
        }
        // Prefer last active day in past month, else 1st of month
        const lastActive = [...data.days].reverse().find((d) => d.actualSeconds > 0);
        return lastActive ? lastActive.dateStr : data.days[0]?.dateStr || `${monthPrefix}01`;
      });
    } catch (err) {
      if (myNonce === requestNonceRef.current) {
        console.error('Failed to load monthly habit analytics:', err);
      }
    } finally {
      if (myNonce === requestNonceRef.current) {
        setLoading(false);
      }
    }
  }, [userId, focusedHabit, viewYear, viewMonth, currentDate, todayStr]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, refreshTrigger]);

  useEffect(() => {
    const sync = () => void loadAnalytics();
    window.addEventListener(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, sync);
    window.addEventListener(REALTIME_EVENTS.HABIT_LOGS_UPDATED, sync);
    return () => {
      window.removeEventListener(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, sync);
      window.removeEventListener(REALTIME_EVENTS.HABIT_LOGS_UPDATED, sync);
    };
  }, [loadAnalytics]);

  const handleMonthChange = (nextY: number, nextM: number) => {
    setViewYear(nextY);
    setViewMonth(nextM);
  };

  const selectedDayCell =
    analytics?.days.find((d) => d.dateStr === selectedDateStr) || null;

  const isChecklist = focusedHabit.type === 'CHECKLIST';
  const liveBonus =
    analytics?.isCurrentMonth && !isChecklist ? liveTodayBonusSeconds : 0;

  return (
    <section className="hitlist-analytics-pane" aria-label="Habit Consistency & Analytics">
      {/* Habit Selector Switcher (when > 1 habit exists, or header bar showing focused habit) */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div className="hitlist-habit-tabs" role="tablist" aria-label="Inspect habit history">
          {habits.map((h) => {
            const active = h.id === focusedHabit.id;
            return (
              <button
                key={h.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`hitlist-habit-tab${active ? ' hitlist-habit-tab--active' : ''}`}
                onClick={() => onSelectFocusedHabit(h.id)}
              >
                {h.type === 'DURATION' ? (
                  <StopwatchIcon size={14} />
                ) : (
                  <CheckSquareIcon size={14} />
                )}
                <span>{h.name}</span>
              </button>
            );
          })}
        </div>

        {analytics && (
          <span style={{ fontSize: 12, fontWeight: 650, color: 'var(--fb-text-muted)' }}>
            Best streak: <strong style={{ color: 'var(--fb-text)' }}>{analytics.kpis.bestStreak}d</strong>
          </span>
        )}
      </div>

      {/* Lifecycle Tracking Periods Breakdown (shown when habit was archived & restarted) */}
      {analytics && analytics.trackingPeriods.length > 1 && (
        <div className="hd-card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: 11, fontWeight: 750, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--fb-text-muted)', marginBottom: 8 }}>
            Lifecycle History ({analytics.trackingPeriods.length} Tracking Periods)
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {analytics.trackingPeriods.map((p, idx) => (
              <div
                key={p.id}
                style={{
                  fontSize: 12,
                  padding: '6px 10px',
                  borderRadius: 10,
                  background: p.ended_date === null ? 'var(--fb-accent-soft)' : 'var(--fb-surface-2)',
                  border: `1px solid ${p.ended_date === null ? 'var(--fb-accent-soft-border)' : 'var(--fb-border)'}`,
                  color: p.ended_date === null ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)',
                  fontWeight: 650,
                }}
              >
                Period {idx + 1}: {p.started_date} → {p.ended_date || 'Present'}
              </div>
            ))}
          </div>
          <div style={{ fontSize: 11, color: 'var(--fb-text-muted)', marginTop: 6 }}>
            Archived pauses between periods are excluded from missed days and Current Streak. All-time Best Streak remains preserved.
          </div>
        </div>
      )}

      {/* KPI Strip (Goal Streak, Active Days, Goal Hits, Monthly Volume) */}
      {analytics && (
        <div className="hitlist-kpi-grid">
          <div className="hitlist-kpi-card">
            <span className="hitlist-kpi-label">Goal Streak</span>
            <span className="hitlist-kpi-val" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <FlameIcon size={18} style={{ color: 'var(--fb-warning)' }} />
              {analytics.kpis.goalStreak} day{analytics.kpis.goalStreak === 1 ? '' : 's'}
            </span>
            <span className="hitlist-kpi-sub">100% daily goal</span>
          </div>

          <div className="hitlist-kpi-card">
            <span className="hitlist-kpi-label">Active Days</span>
            <span className="hitlist-kpi-val">
              {analytics.kpis.activeDays} / {analytics.activeEligibleDays > 0 ? analytics.activeEligibleDays : analytics.daysInMonth}
            </span>
            <span className="hitlist-kpi-sub">
              {analytics.activeEligibleDays > 0 && analytics.activeEligibleDays < analytics.daysInMonth
                ? `Tracked days in ${analytics.monthLabel}`
                : `Showed up in ${analytics.monthLabel}`}
            </span>
          </div>

          <div className="hitlist-kpi-card">
            <span className="hitlist-kpi-label">Goal Hits</span>
            <span className="hitlist-kpi-val">
              {analytics.kpis.goalHitDays} / {analytics.daysInMonth}
            </span>
            <span className="hitlist-kpi-sub">
              {analytics.kpis.activeDays > 0
                ? `${Math.round((analytics.kpis.goalHitDays / analytics.kpis.activeDays) * 100)}% of active days`
                : 'No logs yet'}
            </span>
          </div>

          <div className="hitlist-kpi-card">
            <span className="hitlist-kpi-label">
              {isChecklist ? 'Monthly Done' : 'Monthly Volume'}
            </span>
            <span className="hitlist-kpi-val">
              {isChecklist
                ? `${analytics.kpis.totalSeconds} days`
                : formatDurationShort(analytics.kpis.totalSeconds + liveBonus)}
            </span>
            <span className="hitlist-kpi-sub">
              {analytics.kpis.deltaPctVsPrevMonth !== null
                ? `${analytics.kpis.deltaPctVsPrevMonth >= 0 ? '+' : ''}${analytics.kpis.deltaPctVsPrevMonth}% vs prev mo`
                : isChecklist
                ? `${formatDuration(0)} target baseline`
                : 'First logged month'}
            </span>
          </div>
        </div>
      )}

      {/* Middle Row: 4-Tier Botanical Heatmap Calendar | Inline Selected Day Inspector */}
      {analytics && (
        <div className="hitlist-cal-inspector-grid">
          <BotanicalHeatmapCalendar
            analytics={analytics}
            selectedDateStr={selectedDateStr}
            currentDate={currentDate}
            liveTodayBonusSeconds={liveBonus}
            loading={loading}
            onSelectDate={setSelectedDateStr}
            onMonthChange={handleMonthChange}
          />

          <DayInspectorPanel
            userId={userId}
            habit={focusedHabit}
            dayCell={selectedDayCell}
            liveTodayBonusSeconds={liveBonus}
            onMutated={() => {
              void loadAnalytics();
              onDataMutated();
            }}
          />
        </div>
      )}

      {/* Unified Monthly Daily Bar Chart (Strictly scoped 1..daysInMonth) */}
      {analytics && (
        <MonthlyDailyBarChart
          analytics={analytics}
          selectedDateStr={selectedDateStr}
          liveTodayBonusSeconds={liveBonus}
          onSelectDate={setSelectedDateStr}
        />
      )}
    </section>
  );
};
