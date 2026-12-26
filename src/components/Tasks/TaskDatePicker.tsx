import React, { useEffect, useMemo, useState } from 'react';
import { formatDateKey } from '../../services/streakService';
import { shiftTaskDateKey } from '../../services/taskService';
import { PortalModal } from '../common/PortalModal';
import './tasks.css';

interface TaskDatePickerQuickOption {
  label: string;
  dateStr: string;
}

interface TaskDatePickerProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  selectedDateStr: string | null;
  todayStr: string;
  minDateStr?: string;
  quickOptions?: TaskDatePickerQuickOption[];
  allowClear?: boolean;
  onSelectDate: (dateStr: string | null) => void;
}

const WEEK_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function parseDateKeyLocal(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function getNextMondayKey(fromDateStr: string): string {
  const dt = parseDateKeyLocal(fromDateStr);
  const day = dt.getDay(); // 0=Sun..6=Sat
  const delta = day === 0 ? 1 : 8 - day;
  return shiftTaskDateKey(fromDateStr, delta);
}

export const TaskDatePicker: React.FC<TaskDatePickerProps> = ({
  isOpen,
  onClose,
  title,
  selectedDateStr,
  todayStr,
  minDateStr,
  quickOptions,
  allowClear = false,
  onSelectDate,
}) => {
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  const [viewMonth, setViewMonth] = useState<Date>(() => {
    const base = parseDateKeyLocal(selectedDateStr || minDateStr || todayStr);
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const base = parseDateKeyLocal(selectedDateStr || minDateStr || todayStr);
    setViewMonth(new Date(base.getFullYear(), base.getMonth(), 1));
  }, [isOpen, selectedDateStr, minDateStr, todayStr]);

  const year = viewMonth.getFullYear();
  const month = viewMonth.getMonth();
  const monthLabel = viewMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const daysInMonth = useMemo(() => new Date(year, month + 1, 0).getDate(), [year, month]);
  const leadingBlanks = useMemo(() => (new Date(year, month, 1).getDay() + 6) % 7, [year, month]);

  const isPrevMonthDisabled = useMemo(() => {
    if (!minDateStr) return false;
    const minDt = parseDateKeyLocal(minDateStr);
    return year < minDt.getFullYear() || (year === minDt.getFullYear() && month <= minDt.getMonth());
  }, [minDateStr, year, month]);

  if (!isOpen) return null;

  return (
    <PortalModal
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel={title}
      align={isMobile ? 'bottom' : 'center'}
      zIndex={1400}
    >
      <div
        className={`fb-task-picker-card${isMobile ? ' is-sheet' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {isMobile && <div className="fb-task-sheet-handle" aria-hidden="true" />}

        <div className="fb-task-picker-header">
          <div>
            <span className="fb-task-eyebrow">{title}</span>
            <h4 className="fb-task-picker-month">{monthLabel}</h4>
          </div>
          <div className="fb-task-picker-nav">
            <button
              type="button"
              className="fb-task-cal-nav-btn"
              disabled={isPrevMonthDisabled}
              aria-label="Previous month"
              onClick={() => setViewMonth(new Date(year, month - 1, 1))}
            >
              ‹
            </button>
            <button
              type="button"
              className="fb-task-cal-nav-btn"
              aria-label="Next month"
              onClick={() => setViewMonth(new Date(year, month + 1, 1))}
            >
              ›
            </button>
            <button
              type="button"
              className="fb-task-close-btn"
              aria-label="Close calendar"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </div>

        {quickOptions && quickOptions.length > 0 && (
          <div className="fb-task-picker-quick">
            {quickOptions.map((opt) => {
              const disabled = Boolean(minDateStr && opt.dateStr < minDateStr);
              const active = selectedDateStr === opt.dateStr;
              return (
                <button
                  key={opt.label}
                  type="button"
                  disabled={disabled}
                  className={`fb-task-pill-btn${active ? ' is-active' : ''}`}
                  onClick={() => {
                    onSelectDate(opt.dateStr);
                    onClose();
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}

        <div className="fb-tasks-cal-weekdays">
          {WEEK_HEADERS.map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>

        <div className="fb-tasks-cal-grid">
          {Array.from({ length: leadingBlanks }).map((_, i) => (
            <div key={`p-${i}`} aria-hidden="true" />
          ))}

          {Array.from({ length: daysInMonth }, (_, i) => {
            const dayNum = i + 1;
            const dateStr = formatDateKey(new Date(year, month, dayNum));
            const disabled = Boolean(minDateStr && dateStr < minDateStr);
            const isSelected = selectedDateStr === dateStr;
            const isToday = dateStr === todayStr;
            return (
              <button
                key={dateStr}
                type="button"
                disabled={disabled}
                aria-pressed={isSelected}
                className={`fb-task-picker-day${isSelected ? ' is-selected' : ''}${isToday ? ' is-today' : ''}${disabled ? ' is-disabled' : ''}`}
                onClick={() => {
                  onSelectDate(dateStr);
                  onClose();
                }}
              >
                {dayNum}
              </button>
            );
          })}
        </div>

        {allowClear && selectedDateStr && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 6, borderTop: '1px solid var(--fb-border)' }}>
            <button
              type="button"
              className="fb-task-pill-btn is-danger"
              onClick={() => {
                onSelectDate(null);
                onClose();
              }}
            >
              Remove Date
            </button>
          </div>
        )}
      </div>
    </PortalModal>
  );
};
