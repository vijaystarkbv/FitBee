import React from 'react';
import type {
  WorkoutChartMetric,
  WorkoutDayActivityBar,
  WorkoutDayStatus,
} from '../../../services/workoutHistoryService';
import { DumbbellIcon } from '../icons/HabitsIcons';

interface WorkoutBarChartProps {
  days: WorkoutDayActivityBar[];
  metric: WorkoutChartMetric;
  onChangeMetric: (m: WorkoutChartMetric) => void;
  selectedDateStr: string | null;
  onSelectDate: (dateStr: string) => void;
}

function getMetricValue(day: WorkoutDayActivityBar, metric: WorkoutChartMetric): number {
  if (metric === 'volume') return day.volumeKg;
  if (metric === 'duration') return day.durationMinutes;
  return day.setsCount;
}

function formatMetricValue(val: number, metric: WorkoutChartMetric): string {
  if (metric === 'volume') return `${val.toLocaleString()} kg`;
  if (metric === 'duration') return `${val}m`;
  return String(val);
}

function getBarFill(day: WorkoutDayActivityBar): string {
  if (day.status === 'EXTRA') return 'var(--fb-info)';
  if (day.isPartiallyCompleted) return 'var(--fb-warning)';
  if (day.setsCount > 0) return 'var(--fb-accent)';
  return 'var(--fb-border)';
}

function getStatusPill(status: WorkoutDayStatus, isPartiallyCompleted: boolean): {
  label: string;
  color: string;
  bg: string;
  border: string;
} {
  if (status === 'COMPLETED') {
    return {
      label: isPartiallyCompleted ? 'Partial Session' : 'Completed',
      color: isPartiallyCompleted ? 'var(--fb-warning-text)' : 'var(--fb-success-text)',
      bg: isPartiallyCompleted ? 'var(--fb-warning-bg)' : 'var(--fb-success-bg)',
      border: isPartiallyCompleted ? 'var(--fb-warning-border)' : 'var(--fb-success-border)',
    };
  }
  if (status === 'EXTRA') {
    return {
      label: 'Extra Session',
      color: 'var(--fb-info-text)',
      bg: 'var(--fb-info-bg)',
      border: 'var(--fb-info-border)',
    };
  }
  if (status === 'MISSED') {
    return {
      label: 'Missed Planned',
      color: 'var(--fb-danger-text)',
      bg: 'var(--fb-danger-bg)',
      border: 'var(--fb-danger-border)',
    };
  }
  if (status === 'PENDING') {
    return {
      label: 'Scheduled Today',
      color: 'var(--fb-primary)',
      bg: 'var(--fb-primary-soft)',
      border: 'var(--fb-primary)',
    };
  }
  return {
    label: status === 'UPCOMING' ? 'Upcoming' : 'Rest Day',
    color: 'var(--fb-text-muted)',
    bg: 'var(--fb-surface-2)',
    border: 'var(--fb-border)',
  };
}

export const WorkoutBarChart: React.FC<WorkoutBarChartProps> = ({
  days,
  metric,
  onChangeMetric,
  selectedDateStr,
  onSelectDate,
}) => {
  const values = days.map((d) => getMetricValue(d, metric));
  const maxVal = values.reduce((m, v) => Math.max(m, v), 0);
  const nonZeroValues = values.filter((v) => v > 0);
  const avgActiveVal =
    nonZeroValues.length > 0
      ? Math.round(nonZeroValues.reduce((s, v) => s + v, 0) / nonZeroValues.length)
      : 0;

  const minFloor = metric === 'volume' ? 500 : metric === 'duration' ? 30 : 12;
  const rawMax = Math.max(maxVal, minFloor);
  const stepRound = metric === 'volume' ? 200 : metric === 'duration' ? 10 : 4;
  const yMax = Math.ceil((rawMax * 1.15) / stepRound) * stepRound;

  const width = 620;
  const height = 156;
  const padLeft = metric === 'volume' ? 46 : 38;
  const padRight = 14;
  const padTop = 20;
  const padBottom = 26;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const slotW = days.length > 0 ? chartW / days.length : chartW;
  const barW = Math.max(18, Math.min(32, slotW * 0.44));

  const yForValue = (val: number) => {
    const clamped = Math.max(0, Math.min(val, yMax));
    return padTop + chartH - (clamped / yMax) * chartH;
  };

  const avgY = avgActiveVal > 0 ? yForValue(avgActiveVal) : null;
  const ticks = [0, Math.round(yMax / 2), yMax];

  const activeDay =
    days.find((d) => d.dateStr === selectedDateStr) ||
    [...days].reverse().find((d) => d.setsCount > 0) ||
    days[0] ||
    null;

  const activePill = activeDay
    ? getStatusPill(activeDay.status, activeDay.isPartiallyCompleted)
    : null;

  return (
    <div className="fb-chart-shell">
      {/* Metric Toggle Header */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          marginBottom: 10,
        }}
      >
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-text-secondary)' }}>
          Daily{' '}
          {metric === 'sets' ? 'Completed Sets' : metric === 'volume' ? 'Training Volume (kg)' : 'Session Duration (min)'}
        </span>

        <div className="fb-segmented-pills" role="tablist" aria-label="Workout chart metric">
          {[
            { id: 'sets' as WorkoutChartMetric, label: 'Sets' },
            { id: 'volume' as WorkoutChartMetric, label: 'Volume (kg)' },
            { id: 'duration' as WorkoutChartMetric, label: 'Duration (min)' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={metric === opt.id}
              className={`fb-segmented-pill ${metric === opt.id ? 'is-active' : ''}`}
              onClick={() => onChangeMetric(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* SVG Bar Chart */}
      <div className="fb-chart-svg-wrap">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="fb-chart-svg"
          role="img"
          aria-label="Weekly workout bar chart"
        >
          {ticks.map((tickVal) => {
            const y = yForValue(tickVal);
            return (
              <g key={tickVal}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="var(--fb-border)"
                  strokeWidth={tickVal === 0 ? 1.2 : 0.8}
                  strokeDasharray={tickVal === 0 ? undefined : '2 4'}
                  opacity={tickVal === 0 ? 0.9 : 0.65}
                />
                <text
                  x={padLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize={11}
                  fontWeight={600}
                  fill="var(--fb-text-muted)"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {tickVal}
                </text>
              </g>
            );
          })}

          {/* Weekly active-day average dashed line */}
          {avgY !== null && avgActiveVal > 0 && (
            <g>
              <line
                x1={padLeft}
                y1={avgY}
                x2={width - padRight}
                y2={avgY}
                stroke="var(--fb-accent)"
                strokeWidth={1.25}
                strokeDasharray="5 4"
                opacity={0.75}
              />
              {(() => {
                const avgText = `Avg ${formatMetricValue(avgActiveVal, metric)}`;
                const pillW = Math.min(148, avgText.length * 6.9 + 16);
                const pillY = Math.max(2, avgY - 18);
                return (
                  <>
                    <rect
                      x={width - padRight - pillW}
                      y={pillY}
                      width={pillW}
                      height={17}
                      rx={5}
                      fill="var(--fb-surface)"
                      stroke="var(--fb-border-strong, var(--fb-border))"
                      strokeWidth={0.9}
                    />
                    <text
                      x={width - padRight - 8}
                      y={pillY + 12}
                      textAnchor="end"
                      fontSize={10.5}
                      fontWeight={700}
                      fill="var(--fb-accent-text, var(--fb-accent))"
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {avgText}
                    </text>
                  </>
                );
              })()}
            </g>
          )}

          {days.map((day, idx) => {
            const cx = padLeft + idx * slotW + slotW / 2;
            const x = cx - barW / 2;
            const baseZeroY = padTop + chartH;
            const val = getMetricValue(day, metric);
            const hasActivity = val > 0;
            const barH = hasActivity ? Math.max(4, (Math.min(val, yMax) / yMax) * chartH) : 0;
            const topY = baseZeroY - barH;
            const isSelected = activeDay?.dateStr === day.dateStr;

            return (
              <g
                key={day.dateStr}
                className="fb-chart-day-col"
                onClick={() => onSelectDate(day.dateStr)}
                role="button"
                tabIndex={0}
                aria-label={`${day.fullLabel}: ${day.setsCount} sets, ${day.volumeKg} kg, ${day.durationMinutes} min`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectDate(day.dateStr);
                  }
                }}
              >
                <rect x={padLeft + idx * slotW} y={padTop} width={slotW} height={chartH + padBottom} fill="transparent" />

                {hasActivity ? (
                  <>
                    <rect
                      x={x}
                      y={topY}
                      width={barW}
                      height={barH}
                      rx={5}
                      fill={getBarFill(day)}
                      opacity={!activeDay || isSelected ? 1 : 0.72}
                    />
                    <text
                      x={cx}
                      y={Math.max(13, topY - 5)}
                      textAnchor="middle"
                      fontSize={10.5}
                      fontWeight={isSelected ? 800 : 700}
                      fill={isSelected ? 'var(--fb-text)' : 'var(--fb-text-secondary)'}
                      style={{
                        fontVariantNumeric: 'tabular-nums',
                        paintOrder: 'stroke',
                        stroke: 'var(--fb-surface-2)',
                        strokeWidth: 4,
                        strokeLinejoin: 'round',
                      }}
                    >
                      {metric === 'volume' ? val.toLocaleString() : formatMetricValue(val, metric)}
                    </text>
                  </>
                ) : (
                  <rect
                    x={x}
                    y={baseZeroY - 3}
                    width={barW}
                    height={3}
                    rx={1.5}
                    fill={
                      day.status === 'MISSED'
                        ? 'var(--fb-danger)'
                        : isSelected
                        ? 'var(--fb-accent)'
                        : 'var(--fb-border-strong, var(--fb-border))'
                    }
                    opacity={
                      day.status === 'MISSED'
                        ? 0.8
                        : isSelected
                        ? 0.85
                        : day.isFuture
                        ? 0.3
                        : 0.65
                    }
                  />
                )}

                <rect
                  className="fb-chart-focus-ring"
                  x={cx - 17}
                  y={height - 20}
                  width={34}
                  height={16}
                  rx={8}
                  fill={isSelected ? 'var(--fb-accent-soft)' : 'transparent'}
                  stroke={isSelected ? 'var(--fb-accent-soft-border)' : 'transparent'}
                  strokeWidth={0.9}
                />

                <text
                  x={cx}
                  y={height - 8.5}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={isSelected || day.isToday ? 800 : 600}
                  fill={
                    isSelected
                      ? 'var(--fb-accent-text, var(--fb-accent))'
                      : day.isToday
                      ? 'var(--fb-text)'
                      : 'var(--fb-text-muted)'
                  }
                >
                  {day.shortLabel}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected Day Readout Strip */}
      {activeDay && (
        <div className="fb-chart-readout">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 800, color: 'var(--fb-text)' }}>{activeDay.fullLabel}</span>
            {activePill && (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: activePill.bg,
                  border: `1px solid ${activePill.border}`,
                  color: activePill.color,
                }}
              >
                {activePill.label}
              </span>
            )}
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>
              {activeDay.workoutLabel}
            </span>
          </div>

          {activeDay.setsCount > 0 ? (
            <div className="fb-readout-macros">
              <span className="fb-macro-chip">
                <DumbbellIcon size={12} style={{ color: 'var(--fb-primary)' }} />
                {activeDay.setsCount} sets · {activeDay.exercisesCount} exercises
              </span>
              {activeDay.volumeKg > 0 && (
                <span className="fb-macro-chip">{activeDay.volumeKg.toLocaleString()} kg volume</span>
              )}
              {activeDay.durationMinutes > 0 && (
                <span className="fb-macro-chip">{activeDay.durationMinutes} min</span>
              )}
            </div>
          ) : (
            <span style={{ fontSize: 12, color: 'var(--fb-text-muted)' }}>
              {activeDay.status === 'MISSED'
                ? 'Scheduled workout had no logged sets'
                : 'No sets logged on this day'}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
