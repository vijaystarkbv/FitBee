import React from 'react';
import { WorkoutDayStatus, formatDateKey } from '../../services/workoutHistoryService';

interface WorkoutCalendarProps {
  viewDate: Date;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  isNextMonthDisabled?: boolean;
  dailyMap: Record<
    string,
    {
      status: WorkoutDayStatus;
      log: any | null;
      isPlanned: boolean;
      isPartiallyCompleted?: boolean;
      completedCount?: number;
      totalCount?: number;
    }
  >;
  todayDateStr: string;
  onSelectDate: (
    date: Date,
    status: WorkoutDayStatus,
    isPlanned: boolean,
    log: any | null,
    isPartiallyCompleted?: boolean,
    completedCount?: number,
    totalCount?: number
  ) => void;
}

const WEEK_HEADERS = ['M', 'T', 'W', 'TH', 'F', 'S', 'SU'];

export const WorkoutCalendar: React.FC<WorkoutCalendarProps> = ({
  viewDate,
  onPrevMonth,
  onNextMonth,
  isNextMonthDisabled = false,
  dailyMap,
  todayDateStr,
  onSelectDate,
}) => {
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();

  const monthName = viewDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  // 1st of month and last day of month
  const firstDayOfMonth = new Date(year, month, 1);
  const lastDayOfMonth = new Date(year, month + 1, 0);

  // Day of week for 1st of month: 0=Sun, 1=Mon...
  let startCol = firstDayOfMonth.getDay() - 1;
  if (startCol === -1) startCol = 6; // Sunday becomes index 6

  const daysInMonth = lastDayOfMonth.getDate();

  // Create grid matrix
  const matrix: (Date | null)[][] = [];
  let currentRow: (Date | null)[] = Array(startCol).fill(null);

  for (let d = 1; d <= daysInMonth; d++) {
    const dateObj = new Date(year, month, d);
    currentRow.push(dateObj);

    if (currentRow.length === 7) {
      matrix.push(currentRow);
      currentRow = [];
    }
  }

  if (currentRow.length > 0) {
    while (currentRow.length < 7) {
      currentRow.push(null);
    }
    matrix.push(currentRow);
  }

  // Capsule status styling definitions:
  // COMPLETED = 🟢 Soft green
  // MISSED = 🔴 Soft red
  // EXTRA = 🔵 Soft blue
  // REST = ⚪ Soft neutral
  const getStatusStyles = (status: WorkoutDayStatus) => {
    switch (status) {
      case 'COMPLETED':
        return {
          bg: 'var(--fb-success-soft)',
          text: 'var(--fb-success-text)',
          dot: 'var(--fb-success)',
          label: 'Completed planned workout',
        };
      case 'MISSED':
        return {
          bg: 'var(--fb-danger-soft)',
          text: 'var(--fb-danger-text)',
          dot: 'var(--fb-danger)',
          label: 'Missed planned workout',
        };
      case 'EXTRA':
        return {
          bg: 'var(--fb-info-soft)',
          text: 'var(--fb-info)',
          dot: 'var(--fb-info)',
          label: 'Extra workout',
        };
      case 'PENDING':
        return {
          bg: 'var(--fb-warning-soft)',
          text: 'var(--fb-warning)',
          dot: 'var(--fb-warning)',
          label: 'Scheduled for today',
        };
      case 'UPCOMING':
        return {
          bg: 'var(--fb-info-soft)',
          text: 'var(--fb-info)',
          dot: '#38BDF8',
          label: 'Upcoming scheduled workout',
        };
      case 'NONE':
        return {
          bg: 'transparent',
          text: 'var(--fb-text-muted)',
          dot: 'transparent',
          label: 'No workout schedule',
        };
      case 'REST':
      default:
        return {
          bg: 'var(--fb-surface-2)',
          text: 'var(--fb-text-secondary)',
          dot: 'var(--fb-border-strong)',
          label: 'Rest day',
        };
    }
  };

  return (
    <div
      className="fb-card"
      style={{
        padding: '22px 20px',
      }}
    >
      {/* Month Header Navigation */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 18,
          padding: '0 4px',
        }}
      >
        <h3 style={{ fontSize: 18, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
          {monthName}
        </h3>

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            onClick={onPrevMonth}
            style={{
              width: 38,
              height: 38,
              borderRadius: '50%',
              border: '1px solid var(--fb-border)',
              backgroundColor: 'var(--fb-surface-2)',
              color: 'var(--fb-text)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              fontSize: 15,
              fontWeight: 600,
              transition: 'all 180ms ease',
            }}
            aria-label="Previous month"
          >
            ←
          </button>
          <button
            type="button"
            onClick={onNextMonth}
            disabled={isNextMonthDisabled}
            style={{
              width: 38,
              height: 38,
              borderRadius: '50%',
              border: '1px solid var(--fb-border)',
              backgroundColor: 'var(--fb-surface-2)',
              color: isNextMonthDisabled ? 'var(--fb-text-muted)' : 'var(--fb-text)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: isNextMonthDisabled ? 'not-allowed' : 'pointer',
              opacity: isNextMonthDisabled ? 0.45 : 1,
              fontSize: 15,
              fontWeight: 600,
              transition: 'all 180ms ease',
            }}
            aria-label="Next month"
          >
            →
          </button>
        </div>
      </div>

      {/* Weekday Column Headers (M, T, W, TH, F, S, SU) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(7, 1fr)',
          textAlign: 'center',
          marginBottom: 10,
        }}
      >
        {WEEK_HEADERS.map((h, i) => (
          <div
            key={i}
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

      {/* Monthly Grid with Seamless Continuous Streak Capsules */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {matrix.map((row, rowIndex) => {
          // Pre-compute cell data for this row
          const cells = row.map((cellDate, colIndex) => {
            if (!cellDate) {
              return {
                cellDate: null,
                colIndex,
                status: 'REST' as WorkoutDayStatus,
                isPlanned: false,
                log: null,
                dateStr: '',
                isToday: false,
                dayNum: 0,
                ariaLabel: '',
              };
            }

            const dateStr = formatDateKey(cellDate);
            const isToday = dateStr === todayDateStr;
            const dayNum = cellDate.getDate();
            const dayInfo = dailyMap[dateStr] || { status: 'REST', log: null, isPlanned: false };
            const status = dayInfo.status;
            const isPlanned = dayInfo.isPlanned;
            const log = dayInfo.log;
            const isPartiallyCompleted = dayInfo.isPartiallyCompleted;
            const completedCount = dayInfo.completedCount;
            const totalCount = dayInfo.totalCount;

            const fullDateLabel = cellDate.toLocaleDateString('en-US', {
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            });
            const styles = getStatusStyles(status);
            const ariaLabel = `${fullDateLabel}, workout status: ${styles.label}`;

            return {
              cellDate,
              colIndex,
              status,
              isPlanned,
              log,
              isPartiallyCompleted,
              completedCount,
              totalCount,
              dateStr,
              isToday,
              dayNum,
              ariaLabel,
            };
          });

          // Detect consecutive active status runs in this row (COMPLETED, MISSED, EXTRA, REST)
          interface CapsuleRun {
            startCol: number;
            endCol: number;
            status: WorkoutDayStatus;
          }

          const runs: CapsuleRun[] = [];
          let currentRun: CapsuleRun | null = null;

          for (let col = 0; col < 7; col++) {
            const cell = cells[col];
            if (cell.cellDate !== null) {
              if (currentRun && currentRun.status === cell.status) {
                currentRun.endCol = col;
              } else {
                if (currentRun) runs.push(currentRun);
                currentRun = {
                  startCol: col,
                  endCol: col,
                  status: cell.status,
                };
              }
            } else {
              if (currentRun) {
                runs.push(currentRun);
                currentRun = null;
              }
            }
          }
          if (currentRun) runs.push(currentRun);

          return (
            <div
              key={rowIndex}
              style={{
                position: 'relative',
                display: 'grid',
                gridTemplateColumns: 'repeat(7, 1fr)',
                height: 48,
              }}
            >
              {/* Layer 1: Seamless Continuous Capsule Spans */}
              {runs.map((run, runIndex) => {
                if (run.status === 'NONE') return null;
                const styles = getStatusStyles(run.status);
                const leftPercent = (run.startCol / 7) * 100;
                const widthPercent = ((run.endCol - run.startCol + 1) / 7) * 100;

                return (
                  <div
                    key={`run-${rowIndex}-${runIndex}`}
                    style={{
                      position: 'absolute',
                      top: 2,
                      bottom: 2,
                      left: `calc(${leftPercent}% + 2px)`,
                      width: `calc(${widthPercent}% - 4px)`,
                      backgroundColor: styles.bg,
                      borderRadius: 22,
                      zIndex: 1,
                      pointerEvents: 'none',
                    }}
                  />
                );
              })}

              {/* Layer 2: Interactive Day Cells (Touch Target >= 44x44px) */}
              {cells.map((cell, colIndex) => {
                if (!cell.cellDate) {
                  return <div key={`empty-${colIndex}`} style={{ minWidth: 44, minHeight: 44 }} />;
                }

                const styles = getStatusStyles(cell.status);

                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    onClick={() =>
                      onSelectDate(
                        cell.cellDate!,
                        cell.status,
                        cell.isPlanned,
                        cell.log,
                        cell.isPartiallyCompleted,
                        cell.completedCount,
                        cell.totalCount
                      )
                    }
                    aria-label={cell.ariaLabel}
                    style={{
                      position: 'relative',
                      zIndex: 2,
                      width: '100%',
                      height: '100%',
                      minWidth: 44,
                      minHeight: 44,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: 'transparent',
                      border: cell.isToday ? '2px solid var(--fb-accent)' : 'none',
                      borderRadius: 22,
                      cursor: 'pointer',
                      padding: 0,
                      margin: 0,
                      outline: 'none',
                      transition: 'transform 150ms ease',
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: cell.isToday ? 800 : 650,
                        color: styles.text,
                        lineHeight: 1,
                      }}
                    >
                      {cell.dayNum}
                    </span>

                    {/* Tiny Status Indicator Dot */}
                    <span
                      style={{
                        width: 4,
                        height: 4,
                        borderRadius: '50%',
                        backgroundColor: styles.dot,
                        marginTop: 4,
                      }}
                    />
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
};
