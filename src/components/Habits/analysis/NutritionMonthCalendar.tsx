import React from 'react';
import type { MonthlyNutritionDayCell } from '../../../services/nutritionHistoryService';
import { ChevronLeftIcon, ChevronRightIcon } from '../icons/HabitsIcons';

interface NutritionMonthCalendarProps {
  year: number;
  month: number;
  days: MonthlyNutritionDayCell[];
  selectedDateStr: string | null;
  todayDateStr: string;
  onSelectDate: (dateStr: string) => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  isNextMonthDisabled?: boolean;
}

const WEEK_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function getCellToneClass(cell: MonthlyNutritionDayCell): string {
  if (!cell.log) return '';
  if (cell.statusDetails.status === 'UNABLE_TO_LOG' || cell.statusDetails.status === 'FASTED') return '';
  if (cell.statusDetails.status === 'PARTIAL_LOG') return 'is-partial';
  if (cell.isInTargetBand || cell.statusDetails.status === 'HIT_MOST') return 'is-in-band';
  if (cell.statusDetails.status === 'PARTIAL') return 'is-partial';
  return 'is-missed';
}

export const NutritionMonthCalendar: React.FC<NutritionMonthCalendarProps> = ({
  year,
  month,
  days,
  selectedDateStr,
  todayDateStr,
  onSelectDate,
  onPrevMonth,
  onNextMonth,
  isNextMonthDisabled = false,
}) => {
  const firstDay = new Date(year, month, 1);
  const monthLabel = firstDay.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  // Strict-month alignment: Mon=0..Sun=6 blank slots before day 1
  const leadingBlanks = (firstDay.getDay() + 6) % 7;

  return (
    <div className="fb-analysis-card">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 14,
        }}
      >
        <div>
          <p className="fb-analysis-eyebrow">Strict Month Adherence</p>
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
            {monthLabel}
          </h3>
        </div>

        <div className="fb-week-switcher">
          <button
            type="button"
            className="fb-week-nav-btn"
            onClick={onPrevMonth}
            aria-label="Previous month"
          >
            <ChevronLeftIcon size={15} />
          </button>
          <button
            type="button"
            className="fb-week-nav-btn"
            onClick={onNextMonth}
            disabled={isNextMonthDisabled}
            aria-label="Next month"
          >
            <ChevronRightIcon size={15} />
          </button>
        </div>
      </div>

      {/* Weekday headers */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
          gap: 6,
          marginBottom: 8,
          textAlign: 'center',
        }}
      >
        {WEEK_HEADERS.map((h) => (
          <div
            key={h}
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: 'var(--fb-text-muted)',
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
            }}
          >
            {h}
          </div>
        ))}
      </div>

      {/* Strict 1..daysInMonth grid */}
      <div className="fb-cal-grid">
        {Array.from({ length: leadingBlanks }).map((_, i) => (
          <div key={`blank-${i}`} aria-hidden="true" />
        ))}

        {days.map((cell) => {
          const isSelected = cell.dateStr === selectedDateStr;
          const isToday = cell.dateStr === todayDateStr;
          const hasWalking = (cell.walkingCalories || 0) > 0;
          const toneClass = getCellToneClass(cell);

          return (
            <button
              key={cell.dateStr}
              type="button"
              onClick={() => onSelectDate(cell.dateStr)}
              className={`fb-cal-cell ${toneClass} ${isSelected ? 'is-selected' : ''} ${
                cell.isFuture ? 'is-future' : ''
              }`}
              aria-label={`${cell.fullDayName} ${cell.dayNumber}: ${
                cell.log ? `${cell.segments.totalKcal} kcal` : 'No meals logged'
              }`}
            >
              {hasWalking && (
                <span
                  title={`${(cell.walkingLog?.steps || 0).toLocaleString()} steps`}
                  style={{
                    position: 'absolute',
                    top: 5,
                    right: 5,
                    width: 5,
                    height: 5,
                    borderRadius: '50%',
                    background: 'var(--fb-primary)',
                  }}
                />
              )}

              <span
                style={{
                  fontSize: 13,
                  fontWeight: isToday || isSelected ? 800 : 700,
                  color: isToday ? 'var(--fb-primary)' : 'var(--fb-text)',
                  lineHeight: 1,
                }}
              >
                {cell.dayNumber}
              </span>

              <span
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  color:
                    cell.statusDetails.status === 'FASTED'
                      ? '#818CF8'
                      : cell.statusDetails.status === 'UNABLE_TO_LOG'
                      ? 'var(--fb-text-secondary)'
                      : cell.log
                      ? 'var(--fb-text-secondary)'
                      : 'var(--fb-text-muted)',
                  lineHeight: 1.1,
                }}
              >
                {cell.statusDetails.status === 'UNABLE_TO_LOG'
                  ? 'Off'
                  : cell.statusDetails.status === 'FASTED'
                  ? 'Fast'
                  : cell.log
                  ? `${cell.segments.totalKcal}`
                  : '—'}
              </span>
            </button>
          );
        })}
      </div>

      {/* Compact color key */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          marginTop: 14,
          paddingTop: 12,
          borderTop: '1px solid var(--fb-border)',
          fontSize: 11.5,
          color: 'var(--fb-text-secondary)',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          <span className="fb-dot-legend">
            <span className="fb-dot" style={{ background: 'var(--fb-success)' }} />
            On target
          </span>
          <span className="fb-dot-legend">
            <span className="fb-dot" style={{ background: 'var(--fb-warning)' }} />
            Partial
          </span>
          <span className="fb-dot-legend">
            <span className="fb-dot" style={{ background: 'var(--fb-danger)' }} />
            Off target
          </span>
          <span className="fb-dot-legend">
            <span className="fb-dot" style={{ background: '#94A3B8' }} />
            Off (Unable)
          </span>
          <span className="fb-dot-legend">
            <span className="fb-dot" style={{ background: '#6366F1' }} />
            Fast
          </span>
        </div>
        <span className="fb-dot-legend">
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: 'var(--fb-primary)',
            }}
          />
          Walking logged
        </span>
      </div>
    </div>
  );
};
