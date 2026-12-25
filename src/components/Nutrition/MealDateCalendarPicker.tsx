import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NutritionLoggingStatus } from '../../types/database.types';
import { fetchMonthNutritionCalendarSummary } from '../../services/nutritionService';
import { formatDateKey } from '../../services/streakService';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { PortalModal } from '../common/PortalModal';
import './nutrition.css';

interface MealDateCalendarPickerProps {
  userId?: string;
  selectedDateStr: string;
  maxDateStr: string;
  todayStr: string;
  yesterdayStr: string;
  isOpen: boolean;
  onClose: () => void;
  onSelectDate: (dateStr: string) => void;
  /** 'popover' anchors beneath a desktop trigger & uses bottom sheet on mobile; 'modal' always uses PortalModal */
  mode?: 'popover' | 'modal';
  title?: string;
  /** Optional ref to trigger container so outside clicks on the trigger toggle instead of immediately closing+reopening */
  anchorRef?: React.RefObject<HTMLElement | null>;
}

const WEEK_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function parseDateKeyLocal(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function getStatusDotColor(status: NutritionLoggingStatus, calories: number): string | null {
  if (status === 'fasted') return '#818CF8';
  if (status === 'unable_to_log') return 'var(--fb-text-muted)';
  if (status === 'partial') return 'var(--fb-warning)';
  if (status === 'logged' || calories > 0) return 'var(--fb-success)';
  return null;
}

export const MealDateCalendarPicker: React.FC<MealDateCalendarPickerProps> = ({
  userId,
  selectedDateStr,
  maxDateStr,
  todayStr,
  yesterdayStr,
  isOpen,
  onClose,
  onSelectDate,
  mode = 'popover',
  title = 'Select Date',
  anchorRef,
}) => {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  const [viewMonth, setViewMonth] = useState<Date>(() => {
    const dt = parseDateKeyLocal(selectedDateStr || todayStr);
    return new Date(dt.getFullYear(), dt.getMonth(), 1);
  });

  const [dayStatuses, setDayStatuses] = useState<
    Record<string, { calories: number; status: NutritionLoggingStatus }>
  >({});
  const [loadingMonth, setLoadingMonth] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Sync viewed month when reopened
  useEffect(() => {
    if (!isOpen) return;
    const dt = parseDateKeyLocal(selectedDateStr || todayStr);
    setViewMonth(new Date(dt.getFullYear(), dt.getMonth(), 1));
  }, [isOpen, selectedDateStr, todayStr]);

  const year = viewMonth.getFullYear();
  const month = viewMonth.getMonth();

  const maxDate = useMemo(() => parseDateKeyLocal(maxDateStr), [maxDateStr]);
  const isNextMonthDisabled =
    year > maxDate.getFullYear() ||
    (year === maxDate.getFullYear() && month >= maxDate.getMonth());

  const loadMonth = useCallback(async () => {
    if (!isOpen || !userId) return;
    setLoadingMonth(true);
    try {
      const map = await fetchMonthNutritionCalendarSummary(userId, year, month);
      setDayStatuses(map);
    } finally {
      setLoadingMonth(false);
    }
  }, [isOpen, userId, year, month]);

  useEffect(() => {
    loadMonth();
  }, [loadMonth]);

  useEffect(() => {
    if (!isOpen) return;
    const onSync = () => loadMonth();
    window.addEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, onSync);
    return () => window.removeEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, onSync);
  }, [isOpen, loadMonth]);

  // Outside click + Escape dismissal for desktop popover mode
  const usePortal = mode === 'modal' || isMobile;
  useEffect(() => {
    if (!isOpen || usePortal) return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popoverRef.current && popoverRef.current.contains(target)) return;
      if (anchorRef?.current && anchorRef.current.contains(target)) return;
      onClose();
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };

    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [isOpen, usePortal, onClose, anchorRef]);

  const monthLabel = viewMonth.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  const daysInMonth = useMemo(
    () => new Date(year, month + 1, 0).getDate(),
    [year, month]
  );

  // Strict Mon=0..Sun=6 leading blanks (matches NutritionMonthCalendar & Sleep Calendar)
  const leadingBlanks = useMemo(
    () => (new Date(year, month, 1).getDay() + 6) % 7,
    [year, month]
  );

  const cells = useMemo(() => {
    return Array.from({ length: daysInMonth }, (_, i) => {
      const dayNumber = i + 1;
      const dt = new Date(year, month, dayNumber);
      const dateStr = formatDateKey(dt);
      const meta = dayStatuses[dateStr];
      return {
        dateStr,
        dayNumber,
        isFuture: dateStr > maxDateStr,
        isToday: dateStr === todayStr,
        isSelected: dateStr === selectedDateStr,
        calories: meta?.calories || 0,
        status: meta?.status || ('unlogged' as NutritionLoggingStatus),
      };
    });
  }, [daysInMonth, year, month, dayStatuses, maxDateStr, todayStr, selectedDateStr]);

  if (!isOpen) return null;

  const calendarBody = (
    <div className={`nut-cal-card ${usePortal ? (isMobile ? 'is-sheet' : 'is-modal') : 'is-popover'}`} ref={popoverRef}>
      {isMobile && usePortal && <div className="fb-sheet-handle" aria-hidden="true" />}

      {/* Header */}
      <div className="nut-cal-header">
        <div>
          <span className="nut-cal-eyebrow">{title}</span>
          <h4 className="nut-cal-month-title">{monthLabel}</h4>
        </div>

        <div className="nut-cal-nav-group">
          <button
            type="button"
            className="nut-cal-nav-btn"
            aria-label="Previous month"
            onClick={() => setViewMonth(new Date(year, month - 1, 1))}
          >
            ‹
          </button>
          <button
            type="button"
            className="nut-cal-nav-btn"
            aria-label="Next month"
            disabled={isNextMonthDisabled}
            onClick={() => setViewMonth(new Date(year, month + 1, 1))}
          >
            ›
          </button>
          {usePortal && (
            <button
              type="button"
              className="nut-cal-nav-btn"
              aria-label="Close calendar"
              onClick={onClose}
            >
              ×
            </button>
          )}
        </div>
      </div>

      {/* Weekday Row */}
      <div className="nut-cal-weekdays">
        {WEEK_HEADERS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>

      {/* Day Grid */}
      <div className={`nut-cal-grid ${loadingMonth ? 'is-loading' : ''}`}>
        {Array.from({ length: leadingBlanks }).map((_, i) => (
          <div key={`blank-${i}`} aria-hidden="true" />
        ))}

        {cells.map((cell) => {
          const dotColor = getStatusDotColor(cell.status, cell.calories);
          const statusTitle =
            cell.status === 'fasted'
              ? 'Fasted'
              : cell.status === 'unable_to_log'
              ? 'Unable to log'
              : cell.status === 'partial'
              ? `${cell.calories} kcal (partial)`
              : cell.calories > 0
              ? `${cell.calories} kcal logged`
              : 'No meals logged';

          return (
            <button
              key={cell.dateStr}
              type="button"
              disabled={cell.isFuture}
              title={`${cell.dateStr}: ${statusTitle}`}
              aria-label={`${cell.dateStr}, ${statusTitle}`}
              aria-pressed={cell.isSelected}
              className={`nut-cal-cell ${cell.isSelected ? 'is-selected' : ''} ${
                cell.isToday ? 'is-today' : ''
              } ${cell.isFuture ? 'is-future' : ''}`}
              onClick={() => {
                onSelectDate(cell.dateStr);
                onClose();
              }}
            >
              <span className="nut-cal-day-num">{cell.dayNumber}</span>
              <span
                className="nut-cal-dot"
                style={{
                  background: dotColor || 'transparent',
                }}
                aria-hidden="true"
              />
            </button>
          );
        })}
      </div>

      {/* Legend */}
      <div className="nut-cal-legend">
        <span className="nut-cal-legend-item">
          <span className="nut-cal-legend-dot" style={{ background: 'var(--fb-success)' }} />
          Logged
        </span>
        <span className="nut-cal-legend-item">
          <span className="nut-cal-legend-dot" style={{ background: 'var(--fb-warning)' }} />
          Partial
        </span>
        <span className="nut-cal-legend-item">
          <span className="nut-cal-legend-dot" style={{ background: '#818CF8' }} />
          Fast
        </span>
        <span className="nut-cal-legend-item">
          <span className="nut-cal-legend-dot" style={{ background: 'var(--fb-text-muted)' }} />
          Off
        </span>
      </div>

      {/* Quick Footer */}
      <div className="nut-cal-footer">
        <button
          type="button"
          className={`nut-cal-quick-btn ${selectedDateStr === yesterdayStr ? 'is-active' : ''}`}
          onClick={() => {
            onSelectDate(yesterdayStr);
            onClose();
          }}
        >
          Yesterday
        </button>
        <button
          type="button"
          className={`nut-cal-quick-btn is-accent ${selectedDateStr === todayStr ? 'is-active' : ''}`}
          onClick={() => {
            onSelectDate(todayStr);
            onClose();
          }}
        >
          Today
        </button>
      </div>
    </div>
  );

  if (usePortal) {
    return (
      <PortalModal
        isOpen={isOpen}
        onClose={onClose}
        ariaLabel={title}
        align={isMobile ? 'bottom' : 'center'}
        zIndex={1350}
      >
        {calendarBody}
      </PortalModal>
    );
  }

  return calendarBody;
};
