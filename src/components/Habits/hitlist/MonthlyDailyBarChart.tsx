import React from 'react';
import { formatDuration, formatDurationShort } from '../../../services/habitService';
import { DayAnalyticsCell, MonthlyHabitAnalytics } from './hitlistTypes';

interface MonthlyDailyBarChartProps {
  analytics: MonthlyHabitAnalytics;
  selectedDateStr: string;
  liveTodayBonusSeconds?: number;
  onSelectDate: (dateStr: string) => void;
}

export const MonthlyDailyBarChart: React.FC<MonthlyDailyBarChartProps> = ({
  analytics,
  selectedDateStr,
  liveTodayBonusSeconds = 0,
  onSelectDate,
}) => {
  const { days, daysInMonth, chartMaxSeconds, targetSeconds, habitType, kpis } = analytics;
  const isChecklist = habitType === 'CHECKLIST';

  const selectedCell: DayAnalyticsCell | undefined =
    days.find((d) => d.dateStr === selectedDateStr) || days.find((d) => d.isToday) || days[days.length - 1];

  const getEffectiveActual = (cell: DayAnalyticsCell) =>
    cell.isToday && !isChecklist && liveTodayBonusSeconds > 0
      ? cell.actualSeconds + liveTodayBonusSeconds
      : cell.actualSeconds;

  const selectedActual = selectedCell ? getEffectiveActual(selectedCell) : 0;
  const targetBottomPct = Math.min(92, (targetSeconds / chartMaxSeconds) * 100);

  return (
    <div className="hd-card" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Context-Aware Header + Selected Day Readout */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 750, color: 'var(--fb-text)' }}>
            Daily Output — {analytics.monthLabel}
          </h3>
          <span style={{ fontSize: 12, color: 'var(--fb-text-secondary)' }}>
            {selectedCell
              ? isChecklist
                ? `Day ${selectedCell.dayOfMonth}: ${selectedCell.isCompleted ? 'Completed' : 'Missed'}`
                : `Day ${selectedCell.dayOfMonth}: ${formatDuration(selectedActual)} (${Math.round((selectedActual / Math.max(1, selectedCell.targetSeconds)) * 100)}%) · ${selectedCell.sessions.length} session${selectedCell.sessions.length === 1 ? '' : 's'}`
              : 'Tap any bar to inspect day'}
          </span>
        </div>

        <span
          className="hitlist-num"
          style={{
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--fb-accent-text)',
            background: 'var(--fb-accent-soft)',
            border: '1px solid var(--fb-accent-soft-border)',
            padding: '4px 10px',
            borderRadius: 999,
          }}
        >
          {isChecklist
            ? `${kpis.goalHitDays} / ${daysInMonth} days done`
            : `${formatDuration(kpis.totalSeconds + (analytics.isCurrentMonth ? liveTodayBonusSeconds : 0))} total`}
        </span>
      </div>

      {/* Unified Days 1..daysInMonth Vertical Bar Stage (Zero negative spline dips, zero cross-month bleed) */}
      <div>
        <div
          className="hitlist-barchart-stage"
          style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(0, 1fr))` }}
        >
          {/* Dashed Target Line */}
          <div className="hitlist-barchart-target-line" style={{ bottom: `${targetBottomPct}%` }}>
            <span className="hitlist-barchart-target-label">
              {isChecklist ? 'Goal' : `Target ${formatDurationShort(targetSeconds)}`}
            </span>
          </div>

          {days.map((cell) => {
            const actual = getEffectiveActual(cell);
            const heightPct = cell.isFuture
              ? 0
              : actual <= 0
              ? 0
              : Math.max(4, Math.min(100, (actual / chartMaxSeconds) * 100));

            const ratio = cell.targetSeconds > 0 ? actual / cell.targetSeconds : 0;
            const fillColor = cell.isFuture
              ? 'transparent'
              : actual <= 0
              ? 'var(--fb-heat-0)'
              : ratio >= 1.25
              ? 'var(--fb-heat-4)'
              : ratio >= 1
              ? 'var(--fb-streak)'
              : ratio >= 0.5
              ? 'var(--fb-heat-2)'
              : 'var(--fb-heat-1)';

            const isSelected = cell.dateStr === selectedDateStr;

            return (
              <button
                key={cell.dateStr}
                type="button"
                disabled={cell.isFuture}
                onClick={() => !cell.isFuture && onSelectDate(cell.dateStr)}
                className={`hitlist-bar-col${isSelected ? ' hitlist-bar-col--selected' : ''}`}
                aria-label={`Day ${cell.dayOfMonth}`}
                title={
                  isChecklist
                    ? `${cell.dateStr}: ${cell.isCompleted ? 'Completed' : 'Missed'}`
                    : `${cell.dateStr}: ${formatDuration(actual)}`
                }
              >
                <div
                  className="hitlist-bar-fill"
                  style={{
                    height: actual > 0 ? `${heightPct}%` : '4px',
                    backgroundColor: fillColor,
                    opacity: cell.isFuture ? 0.2 : 1,
                  }}
                />
              </button>
            );
          })}
        </div>

        {/* Exact Grid-Aligned Axis Labels (1, 8, 15, 22, last) */}
        <div
          className="hitlist-num"
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${daysInMonth}, minmax(0, 1fr))`,
            gap: 3,
            fontSize: 10.5,
            color: 'var(--fb-text-muted)',
            marginTop: 5,
            textAlign: 'center',
          }}
        >
          {days.map((cell) => {
            const showTick =
              cell.dayOfMonth === 1 ||
              cell.dayOfMonth === 8 ||
              cell.dayOfMonth === 15 ||
              cell.dayOfMonth === 22 ||
              cell.dayOfMonth === daysInMonth;
            return (
              <span
                key={`tick-${cell.dayOfMonth}`}
                style={{
                  fontWeight: cell.dateStr === selectedDateStr ? 800 : 500,
                  color: cell.dateStr === selectedDateStr ? 'var(--fb-accent)' : 'var(--fb-text-muted)',
                }}
              >
                {showTick ? cell.dayOfMonth : ''}
              </span>
            );
          })}
        </div>
      </div>

      {/* Insight Footer */}
      {!isChecklist && (kpis.peakFocusHourRange || kpis.avgSessionSeconds > 0) && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 12,
            paddingTop: 8,
            borderTop: '1px solid var(--fb-border)',
            fontSize: 12,
            color: 'var(--fb-text-secondary)',
          }}
        >
          {kpis.peakFocusHourRange && (
            <span>
              Peak focus window:{' '}
              <strong style={{ color: 'var(--fb-text)' }}>{kpis.peakFocusHourRange}</strong>
            </span>
          )}
          {kpis.avgSessionSeconds > 0 && (
            <span>
              Avg block:{' '}
              <strong style={{ color: 'var(--fb-text)' }}>
                {formatDurationShort(kpis.avgSessionSeconds)}
              </strong>{' '}
              ({kpis.totalSessionsCount} sessions)
            </span>
          )}
        </div>
      )}
    </div>
  );
};
