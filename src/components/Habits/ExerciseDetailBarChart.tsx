import React from 'react';
import { ExercisePerformanceComparison, SetDataItem } from '../../services/workoutHistoryService';

interface ExerciseDetailBarChartProps {
  exercises: ExercisePerformanceComparison[];
  type: 'improved' | 'neutral' | 'decreased';
}

export const ExerciseDetailBarChart: React.FC<ExerciseDetailBarChartProps> = ({
  exercises,
  type,
}) => {
  if (exercises.length === 0) {
    return (
      <div
        style={{
          padding: '20px 16px',
          textAlign: 'center',
          color: 'var(--fb-text-muted)',
          fontSize: 13,
          backgroundColor: 'var(--fb-surface-2)',
          borderRadius: 14,
          border: '1px dashed var(--fb-border-strong)',
        }}
      >
        No exercises in this category for this week.
      </div>
    );
  }

  // Brand colors matched to WorkoutPerformanceGraph:
  // Previous week baseline = Red/Coral (var(--fb-danger))
  // Current week = Blue (var(--fb-info))
  const prevBarColor = 'var(--fb-danger)';
  const currBarColor = 'var(--fb-info)';

  const badgeTheme = {
    improved: { bg: 'var(--fb-success-soft)', color: 'var(--fb-success-text)', border: 'var(--fb-success-border)' },
    neutral: { bg: 'var(--fb-surface-subtle)', color: 'var(--fb-text-secondary)', border: 'var(--fb-border)' },
    decreased: { bg: 'var(--fb-danger-soft)', color: 'var(--fb-danger-text)', border: 'var(--fb-danger-border)' },
  }[type];

  // Helper to render set data items as subtle inline data markers (NO BRACKETS, NO SLASHES)
  const renderSetsData = (sets: SetDataItem[], trackingType: 'reps' | 'timer', isWeighted: boolean) => {
    if (!sets || sets.length === 0) {
      return <span style={{ color: 'var(--fb-text-muted)', fontSize: 12 }}>No sets recorded</span>;
    }

    // Timer: e.g. 3 sets  45s  50s  45s
    if (trackingType === 'timer') {
      return (
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <span style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)', marginRight: 2 }}>{sets.length} sets</span>
          {sets.map((s, idx) => (
            <span
              key={idx}
              style={{
                padding: '2px 7px',
                backgroundColor: 'var(--fb-surface-subtle)',
                borderRadius: 6,
                fontSize: 11,
                fontWeight: 600,
                color: 'var(--fb-text)',
                lineHeight: 1.3,
              }}
            >
              {s.seconds || 0}s
            </span>
          ))}
        </div>
      );
    }

    // Weighted exercises: e.g. 50 kg × 10  50 kg × 10  50 kg × 8
    if (isWeighted) {
      return (
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          {sets.map((s, idx) => (
            <span
              key={idx}
              style={{
                padding: '2px 8px',
                backgroundColor: 'var(--fb-surface-subtle)',
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 600,
                color: 'var(--fb-text)',
                lineHeight: 1.3,
              }}
            >
              {s.weight && s.weight > 0 ? `${s.weight} kg × ${s.reps || 0}` : `BW × ${s.reps || 0}`}
            </span>
          ))}
        </div>
      );
    }

    // Bodyweight / Rep-based: e.g. 3 sets · 10 · 10 · 8 reps
    return (
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
        <span style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)', marginRight: 2 }}>{sets.length} sets</span>
        {sets.map((s, idx) => (
          <span
            key={idx}
            style={{
              padding: '2px 8px',
              backgroundColor: 'var(--fb-surface-subtle)',
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 600,
              color: 'var(--fb-text)',
              lineHeight: 1.3,
            }}
          >
            {s.reps || 0} reps
          </span>
        ))}
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* ── Top Legend ── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          padding: '2px 4px 6px',
          fontSize: 11.5,
          fontWeight: 600,
          color: 'var(--fb-text-secondary)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span
            style={{
              width: 12,
              height: 12,
              borderRadius: 3,
              backgroundColor: prevBarColor,
              display: 'inline-block',
            }}
          />
          <span>Previous Week (100%)</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span
            style={{
              width: 12,
              height: 12,
              borderRadius: 3,
              backgroundColor: currBarColor,
              display: 'inline-block',
            }}
          />
          <span>Current Week</span>
        </div>
      </div>

      {/* ── Responsive Grid: 2 Exercises Per Row on Desktop/Tablet, 1 on Mobile ── */}
      <div className="exercise-comparison-grid">

        {exercises.map((ex) => {
          // Dynamic linear scale ceiling (clean multiples of 25 or 50)
          const maxScale = Math.max(150, Math.ceil((ex.performancePct + 20) / 50) * 50);
          const chartHeight = 110; // px
          const barWidth = 26; // px

          // Proportional bar heights on the same linear scale
          const prevBarHeight = Math.max(4, Math.round((100 / maxScale) * chartHeight));
          const currBarHeight =
            ex.performancePct > 0
              ? Math.max(4, Math.round((ex.performancePct / maxScale) * chartHeight))
              : 0;

          // Linear quartile ticks (evenly spaced vertically)
          const uniqueTicks = [
            maxScale,
            Math.round(maxScale * 0.75),
            Math.round(maxScale * 0.5),
            Math.round(maxScale * 0.25),
            0,
          ];
          const baselineBottomPx = Math.round((100 / maxScale) * chartHeight);

          return (
            <div
              key={ex.exerciseId || ex.exerciseName}
              style={{
                backgroundColor: 'var(--fb-surface)',
                borderRadius: 16,
                padding: '16px 18px',
                border: '1px solid var(--fb-border)',
                boxShadow: 'var(--fb-shadow-sm)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
              }}
            >
              {/* ── Exercise Card Header ── */}
              <div style={{ marginBottom: 14 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <div>
                    <h4 style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
                      {ex.exerciseName}
                    </h4>
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-muted)' }}>
                      {ex.category} · {ex.trackingType === 'timer' ? 'Timer' : ex.isWeighted ? 'Weighted' : 'Bodyweight'}
                    </span>
                  </div>

                  {/* Relative Performance Badge */}
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 800,
                      padding: '3px 8px',
                      borderRadius: 8,
                      backgroundColor: badgeTheme.bg,
                      color: badgeTheme.color,
                      border: `1px solid ${badgeTheme.border}`,
                      flexShrink: 0,
                    }}
                  >
                    {ex.performancePct}%
                  </span>
                </div>
              </div>

              {/* ── Vertical Grouped Bar Chart (NO internal horizontal grid lines) ── */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-end',
                  height: chartHeight + 36, // room for top value labels and bottom axis
                  marginBottom: 14,
                  padding: '4px 0 2px',
                  position: 'relative',
                }}
              >
                {/* Left Y-Axis Labels */}
                <div
                  style={{
                    width: 42,
                    height: chartHeight,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    alignItems: 'flex-end',
                    paddingRight: 8,
                    borderRight: '1.5px solid var(--fb-border-strong)',
                    flexShrink: 0,
                    userSelect: 'none',
                  }}
                >
                  {uniqueTicks.map((tickVal) => (
                    <span
                      key={tickVal}
                      style={{
                        fontSize: 9.5,
                        fontWeight: tickVal === 100 ? 700 : 500,
                        color: tickVal === 100 ? 'var(--fb-danger)' : 'var(--fb-text-muted)',
                        lineHeight: 1,
                      }}
                    >
                      {tickVal}%
                    </span>
                  ))}
                </div>

                {/* Bars Area with subtle 100% baseline guide */}
                <div
                  style={{
                    flex: 1,
                    height: chartHeight,
                    position: 'relative',
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'flex-end',
                    borderBottom: '1.5px solid var(--fb-border-strong)',
                    paddingBottom: 0,
                  }}
                >
                  <div
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      bottom: baselineBottomPx,
                      borderTop: '1px dashed rgba(201, 106, 106, 0.35)',
                      pointerEvents: 'none',
                    }}
                  />
                  {/* The Two Bars Group */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'flex-end',
                      gap: 8,
                    }}
                  >
                    {/* Previous Week Bar (Blue) */}
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                      }}
                    >
                      {/* Value above bar */}
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          color: prevBarColor,
                          marginBottom: 3,
                          lineHeight: 1,
                        }}
                      >
                        100%
                      </span>
                      {/* Vertical bar */}
                      <div
                        style={{
                          width: barWidth,
                          height: prevBarHeight,
                          backgroundColor: prevBarColor,
                          borderRadius: '5px 5px 0 0',
                          transition: 'height 250ms ease',
                        }}
                      />
                      {/* X-axis label below bar */}
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          color: 'var(--fb-text-secondary)',
                          marginTop: 4,
                        }}
                      >
                        Prev
                      </span>
                    </div>

                    {/* Current Week Bar (Red/Coral) */}
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                      }}
                    >
                      {/* Value above bar */}
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 800,
                          color: currBarColor,
                          marginBottom: 3,
                          lineHeight: 1,
                        }}
                      >
                        {ex.performancePct}%
                      </span>
                      {/* Vertical bar */}
                      <div
                        style={{
                          width: barWidth,
                          height: currBarHeight,
                          backgroundColor: currBarColor,
                          borderRadius: '5px 5px 0 0',
                          transition: 'height 250ms ease',
                        }}
                      />
                      {/* X-axis label below bar */}
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 700,
                          color: currBarColor,
                          marginTop: 4,
                        }}
                      >
                        Curr
                      </span>
                    </div>

                  </div>
                </div>
              </div>

              {/* ── Human-Readable Sets Breakdown & Explanation (Below Graph) ── */}
              <div
                style={{
                  backgroundColor: 'var(--fb-surface-2)',
                  borderRadius: 14,
                  padding: '12px 14px',
                  border: '1px solid var(--fb-border)',
                  marginTop: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                {/* Previous Week Sets */}
                <div>
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      color: 'var(--fb-text-muted)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                      display: 'block',
                      marginBottom: 3,
                    }}
                  >
                    Previous
                  </span>
                  {renderSetsData(ex.prevSetsList, ex.trackingType, ex.isWeighted)}
                </div>

                {/* Current Week Sets */}
                <div>
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      color: 'var(--fb-text-muted)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                      display: 'block',
                      marginBottom: 3,
                    }}
                  >
                    Current
                  </span>
                  {renderSetsData(ex.currSetsList, ex.trackingType, ex.isWeighted)}
                </div>

                {/* Actual Change Explanation Badge */}
                <div
                  style={{
                    paddingTop: 8,
                    borderTop: '1px dashed var(--fb-border)',
                    marginTop: 2,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 750,
                      color: badgeTheme.color,
                    }}
                  >
                    {ex.changeExplanation || ex.displayText}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
