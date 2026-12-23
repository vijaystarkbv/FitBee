import React from 'react';
import type { StackedMacroSegments } from '../../../services/nutritionHistoryService';
import type { NutritionLoggingStatus } from '../../../types/database.types';
import { FootprintsIcon } from '../icons/HabitsIcons';

export interface StackedMacroBarDay {
  dateStr: string;
  shortLabel: string;
  fullLabel: string;
  segments: StackedMacroSegments;
  targetCalories: number;
  statusColor?: string;
  loggingStatus?: NutritionLoggingStatus;
  isLogged: boolean;
  isToday?: boolean;
  isFuture?: boolean;
  walkingSteps?: number;
  walkingCalories?: number;
}

interface StackedMacroBarChartProps {
  days: StackedMacroBarDay[];
  baselineCalories: number;
  baselineLabel: string;
  selectedDateStr: string | null;
  onSelectDate: (dateStr: string) => void;
  compact?: boolean;
}

function getStatusBadgeLabel(
  totalKcal: number,
  targetKcal: number,
  isLogged: boolean,
  loggingStatus?: NutritionLoggingStatus
): { text: string; tone: string } {
  if (loggingStatus === 'unable_to_log') return { text: 'Unable to log · excl. from avg', tone: 'var(--fb-text-secondary)' };
  if (loggingStatus === 'fasted') return { text: 'Fasted (0 kcal)', tone: '#818CF8' };
  if (loggingStatus === 'partial' && isLogged) return { text: 'Partial log · excl. from avg', tone: 'var(--fb-warning-text)' };
  if (!isLogged) return { text: 'No meals logged', tone: 'var(--fb-text-muted)' };
  if (targetKcal <= 0) return { text: 'Logged', tone: 'var(--fb-primary)' };
  const ratio = totalKcal / targetKcal;
  if (ratio >= 0.9 && ratio <= 1.1) return { text: 'Within target band', tone: 'var(--fb-success-text)' };
  if (ratio >= 0.75 && ratio <= 1.25) return { text: ratio < 1 ? 'Slightly under' : 'Slightly over', tone: 'var(--fb-warning-text)' };
  return { text: ratio < 1 ? 'Well under target' : 'Over target', tone: 'var(--fb-danger-text)' };
}

export const StackedMacroBarChart: React.FC<StackedMacroBarChartProps> = ({
  days,
  baselineCalories,
  baselineLabel,
  selectedDateStr,
  onSelectDate,
  compact = false,
}) => {
  const maxDayKcal = days.reduce((max, d) => Math.max(max, d.segments.totalKcal), 0);
  const rawMax = Math.max(maxDayKcal, baselineCalories, 1600);
  const yMax = Math.ceil((rawMax * 1.12) / 200) * 200;

  const width = 620;
  const height = compact ? 136 : 158;
  const padLeft = 44;
  const padRight = 14;
  const padTop = 20;
  const padBottom = 26;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const slotW = days.length > 0 ? chartW / days.length : chartW;
  const barW = compact
    ? Math.max(6, Math.min(12, slotW * 0.64))
    : Math.max(18, Math.min(32, slotW * 0.44));

  const yForKcal = (kcal: number) => {
    const clamped = Math.max(0, Math.min(kcal, yMax));
    return padTop + chartH - (clamped / yMax) * chartH;
  };

  const baselineY = baselineCalories > 0 ? yForKcal(baselineCalories) : null;
  const gridTicks = [0, Math.round(yMax / 2), yMax];

  const activeDay =
    days.find((d) => d.dateStr === selectedDateStr) ||
    [...days].reverse().find((d) => d.isLogged) ||
    days[0] ||
    null;

  const showCompactLabel = (idx: number, total: number) => {
    if (!compact) return true;
    const dayNum = idx + 1;
    return dayNum === 1 || dayNum === 5 || dayNum === 10 || dayNum === 15 || dayNum === 20 || dayNum === 25 || dayNum === total;
  };

  const activeBadge = activeDay
    ? getStatusBadgeLabel(
        activeDay.segments.totalKcal,
        activeDay.targetCalories || baselineCalories,
        activeDay.isLogged,
        activeDay.loggingStatus
      )
    : null;

  const activeNetKcal =
    activeDay && activeDay.isLogged
      ? Math.round(activeDay.segments.totalKcal - (activeDay.walkingCalories || 0))
      : null;

  return (
    <div className="fb-chart-shell">
      <div className="fb-chart-svg-wrap">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className={`fb-chart-svg ${compact ? 'is-compact' : ''}`}
          role="img"
          aria-label="Stacked daily macronutrient calorie chart"
        >
          {/* Horizontal grid lines */}
          {gridTicks.map((tickVal) => {
            const y = yForKcal(tickVal);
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

          {/* Baseline / Goal line */}
          {baselineY !== null && baselineCalories > 0 && (
            <g>
              <line
                x1={padLeft}
                y1={baselineY}
                x2={width - padRight}
                y2={baselineY}
                stroke="var(--fb-accent)"
                strokeWidth={1.35}
                strokeDasharray="5 4"
                opacity={0.85}
              />
              <rect
                x={width - padRight - Math.min(176, baselineLabel.length * 6.8 + 16)}
                y={Math.max(2, baselineY - 18)}
                width={Math.min(176, baselineLabel.length * 6.8 + 16)}
                height={17}
                rx={5}
                fill="var(--fb-surface)"
                stroke="var(--fb-border-strong, var(--fb-border))"
                strokeWidth={0.9}
              />
              <text
                x={width - padRight - 8}
                y={Math.max(14, baselineY - 6)}
                textAnchor="end"
                fontSize={10.5}
                fontWeight={700}
                fill="var(--fb-accent-text, var(--fb-accent))"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {baselineLabel}
              </text>
            </g>
          )}

          {/* Day columns */}
          {days.map((day, idx) => {
            const cx = padLeft + idx * slotW + slotW / 2;
            const x = cx - barW / 2;
            const isSelected = activeDay?.dateStr === day.dateStr;
            const baseZeroY = padTop + chartH;

            const seg = day.segments;
            const totalH = day.isLogged && seg.totalKcal > 0 ? Math.max(3, (Math.min(seg.totalKcal, yMax) / yMax) * chartH) : 0;

            // Compute individual stacked pixel heights summing to totalH cleanly
            let pH = 0;
            let cH = 0;
            let fH = 0;
            let uH = 0;
            if (totalH > 0) {
              if (seg.unattributedKcal > 0) {
                uH = totalH;
              } else {
                const denom = seg.proteinKcal + seg.carbsKcal + seg.fatKcal || 1;
                pH = (seg.proteinKcal / denom) * totalH;
                cH = (seg.carbsKcal / denom) * totalH;
                fH = Math.max(0, totalH - pH - cH);
              }
            }

            const pY = baseZeroY - pH;
            const cY = pY - cH;
            const fY = cY - fH;
            const topY = baseZeroY - totalH;

            const clipId = `bar-clip-${compact ? 'm' : 'w'}-${day.dateStr}`;

            return (
              <g
                key={day.dateStr}
                className="fb-chart-day-col"
                onClick={() => onSelectDate(day.dateStr)}
                role="button"
                tabIndex={0}
                aria-label={`${day.fullLabel}: ${day.isLogged ? `${seg.totalKcal} kcal` : 'No meals logged'}`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectDate(day.dateStr);
                  }
                }}
              >
                {/* Invisible wider hit target */}
                <rect x={padLeft + idx * slotW} y={padTop} width={slotW} height={chartH + padBottom} fill="transparent" />

                {day.isLogged && totalH > 0 ? (
                  <>
                    <defs>
                      <clipPath id={clipId}>
                        <rect
                          x={x}
                          y={topY}
                          width={barW}
                          height={totalH}
                          rx={compact ? 3 : 5}
                        />
                      </clipPath>
                    </defs>
                    <g clipPath={`url(#${clipId})`} opacity={day.loggingStatus === 'partial' ? 0.45 : !activeDay || isSelected ? 1 : 0.72}>
                      {uH > 0 ? (
                        <rect x={x} y={topY} width={barW} height={uH} fill="var(--fb-macro-cal)" />
                      ) : (
                        <>
                          {pH > 0 && <rect x={x} y={pY} width={barW} height={pH + 0.5} fill="var(--fb-macro-protein)" />}
                          {cH > 0 && <rect x={x} y={cY} width={barW} height={cH + 0.5} fill="var(--fb-macro-carbs)" />}
                          {fH > 0 && <rect x={x} y={fY} width={barW} height={fH + 0.5} fill="var(--fb-macro-fat)" />}
                        </>
                      )}
                    </g>
                    {day.loggingStatus === 'partial' && (
                      <rect
                        x={x}
                        y={topY}
                        width={barW}
                        height={totalH}
                        rx={compact ? 3 : 5}
                        fill="none"
                        stroke="var(--fb-warning)"
                        strokeWidth={1.3}
                        strokeDasharray="3 2"
                      />
                    )}
                  </>
                ) : day.loggingStatus === 'unable_to_log' || day.loggingStatus === 'fasted' ? (
                  <rect
                    x={x}
                    y={baseZeroY - 8}
                    width={barW}
                    height={8}
                    rx={4}
                    fill={day.loggingStatus === 'fasted' ? 'rgba(99, 102, 241, 0.35)' : 'rgba(148, 163, 184, 0.35)'}
                    stroke={day.loggingStatus === 'fasted' ? '#6366F1' : '#94A3B8'}
                    strokeWidth={1}
                  />
                ) : (
                  /* Unlogged or 0-kcal shell day: clean muted tick on baseline */
                  <rect
                    x={x}
                    y={baseZeroY - 3}
                    width={barW}
                    height={3}
                    rx={1.5}
                    fill={isSelected ? 'var(--fb-accent)' : 'var(--fb-border-strong, var(--fb-border))'}
                    opacity={isSelected ? 0.85 : day.isFuture ? 0.3 : 0.65}
                  />
                )}

                {/* Weekly top calorie value label with crisp background halo so Goal line never slices through digits */}
                {!compact && day.isLogged && (isSelected || days.length <= 7) && (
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
                    {seg.totalKcal}
                  </text>
                )}

                {/* Selected label pill + keyboard focus ring + X-axis label */}
                {showCompactLabel(idx, days.length) && (
                  <>
                    <rect
                      className="fb-chart-focus-ring"
                      x={cx - (compact ? 11 : 17)}
                      y={height - 20}
                      width={compact ? 22 : 34}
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
                      fontSize={compact ? 10 : 11}
                      fontWeight={isSelected || day.isToday ? 800 : 600}
                      fill={
                        isSelected
                          ? 'var(--fb-accent-text, var(--fb-accent))'
                          : day.isToday
                          ? 'var(--fb-text)'
                          : 'var(--fb-text-muted)'
                      }
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {day.shortLabel}
                    </text>
                  </>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Interactive Selected-Day Readout Strip */}
      {activeDay && (
        <div className="fb-chart-readout">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 800, color: 'var(--fb-text)' }}>{activeDay.fullLabel}</span>
            {activeBadge && (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'var(--fb-surface-2)',
                  border: '1px solid var(--fb-border)',
                  color: activeBadge.tone,
                }}
              >
                {activeBadge.text}
              </span>
            )}
          </div>

          {activeDay.isLogged ? (
            <div className="fb-readout-macros">
              <span style={{ fontWeight: 800, color: 'var(--fb-text)' }}>
                {activeDay.segments.totalKcal.toLocaleString()}
                {(activeDay.targetCalories || baselineCalories) > 0 && (
                  <span style={{ fontWeight: 600, color: 'var(--fb-text-muted)' }}>
                    {' '}
                    / {(activeDay.targetCalories || baselineCalories).toLocaleString()} kcal
                  </span>
                )}
                {!(activeDay.targetCalories || baselineCalories) && ' kcal'}
              </span>

              <span className="fb-macro-chip">
                <span className="fb-dot" style={{ background: 'var(--fb-macro-protein)' }} />
                P {activeDay.segments.proteinGrams}g ({activeDay.segments.proteinSharePct}%)
              </span>
              <span className="fb-macro-chip">
                <span className="fb-dot" style={{ background: 'var(--fb-macro-carbs)' }} />
                C {activeDay.segments.carbsGrams}g ({activeDay.segments.carbsSharePct}%)
              </span>
              <span className="fb-macro-chip">
                <span className="fb-dot" style={{ background: 'var(--fb-macro-fat)' }} />
                F {activeDay.segments.fatGrams}g ({activeDay.segments.fatSharePct}%)
              </span>

              {(activeDay.walkingCalories || 0) > 0 && activeNetKcal !== null && (
                <span className="fb-macro-chip" title="Logged daily walking burn subtracted from intake">
                  <FootprintsIcon size={12} style={{ color: 'var(--fb-primary)' }} />
                  −{activeDay.walkingCalories} kcal · Net {activeNetKcal.toLocaleString()}
                </span>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--fb-text-muted)', fontSize: 12 }}>
              <span>
                {activeDay.loggingStatus === 'unable_to_log'
                  ? 'Marked Unable to log — not counted as 0 kcal'
                  : activeDay.loggingStatus === 'fasted'
                  ? 'Marked Fasted (0 kcal)'
                  : 'No meals logged on this day'}
              </span>
              {(activeDay.walkingCalories || 0) > 0 && (
                <span className="fb-macro-chip">
                  <FootprintsIcon size={12} style={{ color: 'var(--fb-primary)' }} />
                  {(activeDay.walkingSteps || 0).toLocaleString()} steps (−{activeDay.walkingCalories} kcal)
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
