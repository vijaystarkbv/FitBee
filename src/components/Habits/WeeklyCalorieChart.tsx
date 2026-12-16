import React, { useState, useId } from 'react';
import { DayMacroSummary } from '../../services/nutritionHistoryService';

interface WeeklyCalorieChartProps {
  days: DayMacroSummary[];
  targetCalories: number;
  todayDateStr: string;
}

export const WeeklyCalorieChart: React.FC<WeeklyCalorieChartProps> = ({
  days,
  targetCalories,
  todayDateStr,
}) => {
  const gradId = useId();
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  // Collect calories values for scaling
  const loggedCalories = days
    .map((d) => (d.log && d.log.total_calories > 0 ? d.log.total_calories : null))
    .filter((v): v is number => v !== null);

  // Determine chart vertical range (always >= 200 to avoid 0/0 NaN coordinates)
  const maxCal = Math.max(targetCalories * 1.2, ...(loggedCalories.length > 0 ? loggedCalories : [targetCalories]));
  const maxY = Math.max(200, Math.ceil(maxCal / 200) * 200);
  const minY = 0;

  // Chart coordinates
  const width = 420;
  const height = 190;
  const paddingLeft = 44;
  const paddingRight = 22;
  const paddingTop = 26;
  const paddingBottom = 38;

  const chartWidth = width - paddingLeft - paddingRight;
  const chartHeight = height - paddingTop - paddingBottom;
  const chartBottom = height - paddingBottom;

  const getX = (index: number) => paddingLeft + index * (chartWidth / 6);
  const getY = (val: number) => chartBottom - ((val - minY) / (maxY - minY)) * chartHeight;

  const targetY = getY(targetCalories);

  // Points with coordinates
  const points = days.map((d, index) => {
    const hasLog = Boolean(d.log && d.log.total_calories > 0);
    const calories = hasLog && d.log ? d.log.total_calories : 0;
    const x = getX(index);
    const y = getY(calories);
    const isToday = d.dateStr === todayDateStr;

    return {
      ...d,
      index,
      x,
      y,
      hasLog,
      calories,
      isToday,
    };
  });

  // Build SVG path for valid points
  const validPoints = points.filter((p) => p.hasLog);

  let pathD = '';
  if (validPoints.length > 1) {
    pathD = `M ${validPoints[0].x} ${validPoints[0].y}`;
    for (let i = 1; i < validPoints.length; i++) {
      // Smooth curve or clean connected line
      const prev = validPoints[i - 1];
      const curr = validPoints[i];
      const cx = (prev.x + curr.x) / 2;
      pathD += ` C ${cx} ${prev.y}, ${cx} ${curr.y}, ${curr.x} ${curr.y}`;
    }
  } else if (validPoints.length === 1) {
    pathD = `M ${validPoints[0].x} ${validPoints[0].y} L ${validPoints[0].x} ${validPoints[0].y}`;
  }

  // Gradient area under curve
  let areaD = '';
  if (validPoints.length > 1) {
    const first = validPoints[0];
    const last = validPoints[validPoints.length - 1];
    areaD = `${pathD} L ${last.x} ${chartBottom} L ${first.x} ${chartBottom} Z`;
  }

  // Grid levels (e.g. 0, midpoint, target, maxY)
  const midCal = Math.round(maxY / 2);
  const gridLevels = [
    { val: maxY, y: getY(maxY), label: `${maxY}` },
    { val: midCal, y: getY(midCal), label: `${midCal}` },
    { val: 0, y: chartBottom, label: '0' },
  ];

  const activePoint = hoveredIndex !== null ? points[hoveredIndex] : null;

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        boxSizing: 'border-box',
        backgroundColor: 'var(--fb-surface-2)',
        border: '1px solid var(--fb-border)',
        borderRadius: 16,
        padding: '16px 10px 10px',
        userSelect: 'none',
      }}
    >
      {/* Tooltip Overlay */}
      {activePoint && (
        <div
          style={{
            position: 'absolute',
            left: `${(activePoint.x / width) * 100}%`,
            top: 6,
            transform: 'translateX(-50%)',
            backgroundColor: 'var(--fb-surface)',
            color: 'var(--fb-text)',
            border: '1px solid var(--fb-border-strong)',
            fontSize: 12,
            fontWeight: 600,
            padding: '4px 10px',
            borderRadius: 10,
            whiteSpace: 'nowrap',
            boxShadow: 'var(--fb-shadow-md)',
            pointerEvents: 'none',
            zIndex: 10,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            transition: 'all 120ms ease',
          }}
        >
          <span>{activePoint.fullDayName}:</span>
          <span style={{ color: activePoint.hasLog ? 'var(--fb-accent-text)' : 'var(--fb-text-muted)' }}>
            {activePoint.hasLog ? `${activePoint.calories.toLocaleString()} kcal` : 'No meal log'}
          </span>
        </div>
      )}

      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
        onMouseLeave={() => setHoveredIndex(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--fb-accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--fb-accent)" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Horizontal Background Grid Lines */}
        {gridLevels.map((lvl) => (
          <g key={lvl.val}>
            <line
              x1={paddingLeft}
              y1={lvl.y}
              x2={width - paddingRight}
              y2={lvl.y}
              stroke="var(--fb-chart-grid)"
              strokeWidth="1"
            />
            <text
              x={paddingLeft - 8}
              y={lvl.y + 3.5}
              textAnchor="end"
              fill="var(--fb-text-muted)"
              fontSize="10"
              fontFamily="'Inter', sans-serif"
              fontWeight="500"
            >
              {lvl.label}
            </text>
          </g>
        ))}

        {/* Calorie Target Reference Line */}
        {targetCalories > 0 && targetY >= paddingTop && targetY <= chartBottom && (
          <g>
            <line
              x1={paddingLeft}
              y1={targetY}
              x2={width - paddingRight}
              y2={targetY}
              stroke="var(--fb-accent)"
              strokeOpacity="0.65"
              strokeWidth="1.5"
              strokeDasharray="4 3"
            />
            {/* Target Pill Label on Right */}
            <rect
              x={width - paddingRight - 66}
              y={targetY - 10}
              width="66"
              height="20"
              rx="6"
              fill="var(--fb-surface)"
              stroke="var(--fb-accent-soft-border)"
              strokeWidth="1"
            />
            <text
              x={width - paddingRight - 33}
              y={targetY + 3.5}
              textAnchor="middle"
              fill="var(--fb-accent-text)"
              fontSize="9"
              fontFamily="'Inter', sans-serif"
              fontWeight="700"
            >
              {targetCalories} kcal
            </text>
          </g>
        )}

        {/* Gradient Area under Path */}
        {areaD && <path d={areaD} fill={`url(#${gradId})`} />}

        {/* Connected Line Path */}
        {pathD && (
          <path
            d={pathD}
            fill="none"
            stroke="var(--fb-accent)"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Interactive Column Hover Strips & Points */}
        {points.map((p) => {
          const isHovered = hoveredIndex === p.index;

          return (
            <g
              key={p.index}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHoveredIndex(p.index)}
              onTouchStart={() => setHoveredIndex(p.index)}
            >
              {/* Invisible touch/hover target column (min 44px wide) */}
              <rect
                x={p.x - 22}
                y={paddingTop}
                width="44"
                height={chartHeight + paddingBottom}
                fill="transparent"
              />

              {/* Hover vertical subtle guide */}
              {isHovered && (
                <line
                  x1={p.x}
                  y1={paddingTop}
                  x2={p.x}
                  y2={chartBottom}
                  stroke="var(--fb-accent)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                  opacity="0.5"
                />
              )}

              {/* Data Point Dot */}
              {p.hasLog ? (
                <g>
                  {/* Outer pulse when active */}
                  {isHovered && (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r="10"
                      fill="var(--fb-accent)"
                      fillOpacity="0.22"
                    />
                  )}
                  {/* Point circle */}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isHovered ? 6 : 4.5}
                    fill="var(--fb-accent)"
                    stroke="var(--fb-surface-2)"
                    strokeWidth="2"
                    style={{ transition: 'r 150ms ease' }}
                  />
                </g>
              ) : (
                /* No Log indicator marker on the baseline */
                <g>
                  <circle
                    cx={p.x}
                    cy={chartBottom}
                    r="3.5"
                    fill="var(--fb-border-strong)"
                    stroke="var(--fb-surface-2)"
                    strokeWidth="1.5"
                  />
                </g>
              )}

              {/* Day Label below axis (M, T, W, TH, F, S, SU) */}
              <g>
                {p.isToday && (
                  <rect
                    x={p.x - 12}
                    y={chartBottom + 10}
                    width="24"
                    height="18"
                    rx="6"
                    fill="var(--fb-accent)"
                  />
                )}
                <text
                  x={p.x}
                  y={chartBottom + (p.isToday ? 22.5 : 22)}
                  textAnchor="middle"
                  fill={p.isToday ? 'var(--fb-accent-on)' : isHovered ? 'var(--fb-text)' : 'var(--fb-text-secondary)'}
                  fontSize={p.isToday ? '10' : '11'}
                  fontFamily="'Inter', sans-serif"
                  fontWeight={p.isToday || isHovered ? '700' : '500'}
                >
                  {p.dayLabel}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
