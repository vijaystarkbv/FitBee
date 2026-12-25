import React from 'react';
import { DayAnalyticsCell, MonthlyHabitAnalytics } from './hitlistTypes';

interface BotanicalHeatmapCalendarProps {
  analytics: MonthlyHabitAnalytics;
  selectedDateStr: string;
  currentDate: Date;
  liveTodayBonusSeconds?: number;
  loading?: boolean;
  onSelectDate: (dateStr: string) => void;
  onMonthChange: (year: number, month: number) => void;
}

const WEEKDAY_HEADERS = ['M', 'T', 'W', 'TH', 'F', 'S', 'SU'];

export const BotanicalHeatmapCalendar: React.FC<BotanicalHeatmapCalendarProps> = ({
  analytics,
  selectedDateStr,
  currentDate,
  liveTodayBonusSeconds = 0,
  loading = false,
  onSelectDate,
  onMonthChange,
}) => {
  const { year, month, days } = analytics;
  const isChecklist = analytics.habitType === 'CHECKLIST';

  const firstDay = new Date(year, month, 1);
  const startOffset = (firstDay.getDay() + 6) % 7;

  const matrix: Array<Array<DayAnalyticsCell | null>> = [];
  let row: Array<DayAnalyticsCell | null> = [];
  for (let i = 0; i < startOffset; i++) row.push(null);

  for (const cell of days) {
    row.push(cell);
    if (row.length === 7) {
      matrix.push(row);
      row = [];
    }
  }
  if (row.length > 0) {
    while (row.length < 7) row.push(null);
    matrix.push(row);
  }

  const todayYear = currentDate.getFullYear();
  const todayMonth = currentDate.getMonth();
  const isCurrentOrFutureMonth = year > todayYear || (year === todayYear && month >= todayMonth);

  const handlePrev = () => {
    const nextM = month === 0 ? 11 : month - 1;
    const nextY = month === 0 ? year - 1 : year;
    onMonthChange(nextY, nextM);
  };

  const handleNext = () => {
    if (isCurrentOrFutureMonth) return;
    const nextM = month === 11 ? 0 : month + 1;
    const nextY = month === 11 ? year + 1 : year;
    onMonthChange(nextY, nextM);
  };

  const fullMonthLabel = new Date(year, month, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  return (
    <div
      className="hd-card"
      style={{
        padding: '16px 16px 14px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: 12,
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 750, color: 'var(--fb-text)' }}>
            {fullMonthLabel}
          </h3>
          <span style={{ fontSize: 11.5, color: 'var(--fb-text-muted)' }}>
            Tap any day to inspect or backfill
          </span>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            aria-label="Previous month"
            onClick={handlePrev}
            style={{
              width: 34,
              height: 34,
              borderRadius: '50%',
              border: '1px solid var(--fb-border)',
              background: 'var(--fb-surface-2)',
              color: 'var(--fb-text-secondary)',
              fontSize: 14,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            ←
          </button>
          <button
            type="button"
            aria-label="Next month"
            disabled={isCurrentOrFutureMonth}
            onClick={handleNext}
            style={{
              width: 34,
              height: 34,
              borderRadius: '50%',
              border: '1px solid var(--fb-border)',
              background: 'var(--fb-surface-2)',
              color: 'var(--fb-text-secondary)',
              fontSize: 14,
              fontWeight: 700,
              cursor: isCurrentOrFutureMonth ? 'default' : 'pointer',
              opacity: isCurrentOrFutureMonth ? 0.35 : 1,
            }}
          >
            →
          </button>
        </div>
      </div>

      {/* Weekday Row */}
      <div className="hitlist-cal-weekdays">
        {WEEKDAY_HEADERS.map((h) => (
          <div
            key={h}
            style={{
              textAlign: 'center',
              fontSize: 10.5,
              fontWeight: 750,
              color: 'var(--fb-text-muted)',
              letterSpacing: '0.04em',
            }}
          >
            {h}
          </div>
        ))}
      </div>

      {/* Days Matrix */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 5,
          opacity: loading ? 0.65 : 1,
          transition: 'opacity 150ms ease',
        }}
      >
        {matrix.map((weekRow, rIdx) => (
          <div key={rIdx} className="hitlist-cal-row">
            {weekRow.map((cell, cIdx) => {
              if (!cell) {
                return <div key={cIdx} style={{ aspectRatio: '1 / 1', maxHeight: 44 }} />;
              }

              // Apply live active timer overlay if viewing Today
              const effectiveActual =
                cell.isToday && !isChecklist && liveTodayBonusSeconds > 0
                  ? cell.actualSeconds + liveTodayBonusSeconds
                  : cell.actualSeconds;
              const effectiveRatio =
                cell.targetSeconds > 0 ? effectiveActual / cell.targetSeconds : 0;

              let effectiveTier = cell.tier;
              if (cell.isToday && !isChecklist && liveTodayBonusSeconds > 0) {
                if (effectiveRatio >= 1.25) effectiveTier = 4;
                else if (effectiveRatio >= 1) effectiveTier = 3;
                else if (effectiveRatio >= 0.5) effectiveTier = 2;
                else if (effectiveRatio > 0) effectiveTier = 1;
              }

              const isSelected = cell.dateStr === selectedDateStr;
              const showProgressArc = !isChecklist && effectiveTier === 2;
              const arcCircumference = 2 * Math.PI * 16;
              const arcOffset =
                arcCircumference * (1 - Math.min(0.99, Math.max(0.05, effectiveRatio)));

              return (
                <button
                  key={cell.dateStr}
                  id={`habit-calendar-cell-${cell.dateStr}`}
                  type="button"
                  disabled={cell.isFuture}
                  data-tier={cell.isPaused ? 0 : effectiveTier}
                  onClick={() => !cell.isFuture && onSelectDate(cell.dateStr)}
                  title={
                    cell.isFuture
                      ? `${cell.dateStr}: Upcoming`
                      : cell.isPaused
                      ? `${cell.dateStr}: Paused / Archived (not counted as missed)`
                      : `${cell.dateStr}: ${Math.round(effectiveRatio * 100)}% of target`
                  }
                  style={cell.isPaused ? { opacity: 0.42, borderStyle: 'dashed' } : undefined}
                  className={`hitlist-day-cell${cell.isFuture ? ' hitlist-day-cell--future' : ''}${
                    cell.isToday ? ' hitlist-day-cell--today' : ''
                  }${isSelected ? ' hitlist-day-cell--selected' : ''}`}
                >
                  {showProgressArc && (
                    <svg className="hitlist-day-arc" viewBox="0 0 36 36">
                      <circle
                        cx="18"
                        cy="18"
                        r="16"
                        fill="none"
                        stroke="var(--fb-heat-arc)"
                        strokeWidth="2.4"
                        strokeDasharray={arcCircumference}
                        strokeDashoffset={arcOffset}
                        strokeLinecap="round"
                        transform="rotate(-90 18 18)"
                      />
                    </svg>
                  )}
                  {effectiveTier === 4 && !isChecklist && (
                    <span className="hitlist-overdrive-dot" title=">125% Overdrive day" />
                  )}
                  <span style={{ position: 'relative', zIndex: 1 }}>{cell.dayOfMonth}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {/* Clean Legend */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '8px 14px',
          paddingTop: 10,
          borderTop: '1px solid var(--fb-border)',
          fontSize: 11,
          fontWeight: 600,
          color: 'var(--fb-text-secondary)',
        }}
      >
        {!isChecklist ? (
          <>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--fb-heat-1)' }} />
              1–49%
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--fb-heat-2)', border: '1.5px solid var(--fb-heat-arc)' }} />
              50–99%
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--fb-heat-3)' }} />
              Goal 100%+
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--fb-heat-4)' }} />
              Overdrive 125%+
            </span>
          </>
        ) : (
          <>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--fb-streak)' }} />
              Completed
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--fb-heat-0)', border: '1px solid var(--fb-border)' }} />
              Missed / Rest
            </span>
          </>
        )}
      </div>
    </div>
  );
};
