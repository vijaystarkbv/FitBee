import React from 'react';
import { MonthDayTaskSummary } from '../../services/taskService';
import { formatDateKey } from '../../services/streakService';
import './tasks.css';

interface TasksMonthCalendarProps {
  year: number;
  month: number;
  selectedDateStr: string;
  todayStr: string;
  summaries: Record<string, MonthDayTaskSummary>;
  onSelectDate: (dateStr: string) => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
}

const WEEK_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const TasksMonthCalendar: React.FC<TasksMonthCalendarProps> = ({
  year,
  month,
  selectedDateStr,
  todayStr,
  summaries,
  onSelectDate,
  onPrevMonth,
  onNextMonth,
}) => {
  const firstDay = new Date(year, month, 1);
  const leadingBlanks = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthLabel = firstDay.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  return (
    <div className="fb-tasks-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
        <div>
          <span style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--fb-text-muted)' }}>
            Tasks Calendar
          </span>
          <h3 style={{ margin: '1px 0 0', fontSize: 16.5, fontWeight: 800, color: 'var(--fb-text)' }}>
            {monthLabel}
          </h3>
        </div>
        <div style={{ display: 'inline-flex', gap: 6 }}>
          <button
            type="button"
            className="nut-cal-nav-btn"
            aria-label="Previous month"
            onClick={onPrevMonth}
          >
            ‹
          </button>
          <button
            type="button"
            className="nut-cal-nav-btn"
            aria-label="Next month"
            onClick={onNextMonth}
          >
            ›
          </button>
        </div>
      </div>

      <div className="fb-tasks-cal-weekdays">
        {WEEK_HEADERS.map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>

      <div className="fb-tasks-cal-grid">
        {Array.from({ length: leadingBlanks }).map((_, i) => (
          <div key={`tb-${i}`} aria-hidden="true" />
        ))}

        {Array.from({ length: daysInMonth }, (_, idx) => {
          const dayNum = idx + 1;
          const dateStr = formatDateKey(new Date(year, month, dayNum));
          const sum = summaries[dateStr];
          const isSelected = dateStr === selectedDateStr;
          const isToday = dateStr === todayStr;

          let toneClass = '';
          if (sum && sum.totalScheduled > 0) {
            if (sum.completed === sum.totalScheduled) toneClass = 'is-all-done';
            else if (sum.completed > 0) toneClass = 'is-partial';
            else if (sum.carriedForward > 0 && sum.pending === 0) toneClass = 'is-carried-only';
            else toneClass = 'is-incomplete';
          }

          const pipColor = sum?.hasOverdueDeadline
            ? 'var(--fb-danger)'
            : sum?.hasIncompleteDeadlineDue
            ? 'var(--fb-accent)'
            : null;

          return (
            <button
              key={dateStr}
              type="button"
              onClick={() => onSelectDate(dateStr)}
              className={`fb-tasks-cal-cell ${toneClass} ${isSelected ? 'is-selected' : ''}`}
              title={
                sum
                  ? `${dateStr}: ${sum.completed}/${sum.totalScheduled} done${sum.carriedForward ? `, ${sum.carriedForward} carried` : ''}${sum.hasOverdueDeadline ? ' · Overdue deadline' : ''}`
                  : dateStr
              }
            >
              {pipColor && (
                <span className="fb-tasks-cal-pip" style={{ background: pipColor }} aria-hidden="true" />
              )}
              <span
                style={{
                  fontSize: 12.5,
                  fontWeight: isToday || isSelected ? 800 : 650,
                  color: isToday ? 'var(--fb-accent)' : 'var(--fb-text)',
                  lineHeight: 1,
                }}
              >
                {dayNum}
              </span>
              <span style={{ fontSize: 9.5, fontWeight: 700, color: 'var(--fb-text-secondary)', lineHeight: 1 }}>
                {sum && sum.totalScheduled > 0 ? `${sum.completed}/${sum.totalScheduled}` : ''}
              </span>
            </button>
          );
        })}
      </div>

      {/* Calm 2-layer legend */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 12px', marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--fb-border)', fontSize: 11, color: 'var(--fb-text-secondary)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--fb-success-bg)', border: '1px solid var(--fb-success)' }} />
          All done
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--fb-accent-soft)', border: '1px solid var(--fb-accent)' }} />
          Partial
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--fb-warning-bg)', border: '1px solid var(--fb-warning)' }} />
          Pending
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--fb-danger)' }} />
          Overdue due
        </span>
      </div>
    </div>
  );
};
