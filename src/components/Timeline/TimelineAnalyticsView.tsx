import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Profile } from '../../types/database.types';
import {
  buildTimelineDayView,
  fetchTimelineRangeData,
  formatTimelineDuration,
  getDayLocalBounds,
  resolveCategoryColorVar,
  TimelineDayView,
} from '../../services/timelineService';
import { formatDateKey } from '../../services/streakService';
import { useClock } from '../../hooks/useClock';
import { ChevronLeftIcon } from '../Habits/icons/HabitsIcons';
import '../Habits/analysis/macroAnalysis.css';
import './timeline.css';

interface TimelineAnalyticsViewProps {
  profile: Profile;
  onBack: () => void;
}

type RangeMode = '1d' | '7d' | '30d';
type LensMode = 'full_24h' | 'waking' | 'logged_only';

function buildDateKeys(endDateStr: string, count: number): string[] {
  const [y, m, d] = endDateStr.split('-').map(Number);
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const dt = new Date(y, (m || 1) - 1, (d || 1) - i);
    out.push(formatDateKey(dt));
  }
  return out;
}

export const TimelineAnalyticsView: React.FC<TimelineAnalyticsViewProps> = ({ profile, onBack }) => {
  const { todayKey } = useClock();

  const [rangeMode, setRangeMode] = useState<RangeMode>('7d');
  const [lensMode, setLensMode] = useState<LensMode>('waking');
  const [dayViews, setDayViews] = useState<TimelineDayView[]>([]);
  const [loading, setLoading] = useState(true);

  const dayCount = rangeMode === '1d' ? 1 : rangeMode === '7d' ? 7 : 30;

  const loadAnalytics = useCallback(async () => {
    if (!profile?.id) return;
    setLoading(true);
    try {
      const dateKeys = buildDateKeys(todayKey, dayCount);
      const startDateStr = dateKeys[0];
      const endDateStr = dateKeys[dateKeys.length - 1];
      const winStart = getDayLocalBounds(startDateStr).start.toISOString();
      const winEnd = getDayLocalBounds(endDateStr).end.toISOString();

      const rangeData = await fetchTimelineRangeData(
        profile.id,
        winStart,
        winEnd,
        startDateStr,
        endDateStr
      );

      const views = dateKeys.map((dk) =>
        buildTimelineDayView({
          dateStr: dk,
          entries: rangeData.entries,
          sleepSessions: rangeData.sleepSessions,
          habitSessions: rangeData.habitSessions,
          habits: rangeData.habits,
          categories: rangeData.categories,
        })
      );
      setDayViews(views);
    } catch (err) {
      console.warn('Error loading timeline analytics:', err);
    } finally {
      setLoading(false);
    }
  }, [profile?.id, todayKey, dayCount]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const aggregated = useMemo(() => {
    let recordedPrimary = 0;
    let downtimePrimary = 0;
    let unknownTotal = 0;
    let sleepClock = 0;
    let hitlistClock = 0;
    let backgroundTotal = 0;

    const byCat = new Map<
      string,
      { name: string; colorToken: string; dedicated: number; concurrent: number }
    >();

    for (const v of dayViews) {
      recordedPrimary += v.totals.recordedActivityPrimarySeconds;
      downtimePrimary += v.totals.downtimePrimarySeconds;
      unknownTotal += v.totals.unknownSeconds;
      sleepClock += v.totals.sleepClockSeconds;
      hitlistClock += v.totals.hitlistClockSeconds;
      backgroundTotal += v.totals.backgroundConcurrentSeconds;

      for (const c of v.totals.categoryBreakdown) {
        if (!byCat.has(c.name)) {
          byCat.set(c.name, { name: c.name, colorToken: c.colorToken, dedicated: 0, concurrent: 0 });
        }
        const acc = byCat.get(c.name)!;
        acc.dedicated += c.dedicatedSeconds;
        acc.concurrent += c.concurrentSeconds;
      }
    }

    const rows = Array.from(byCat.values())
      .filter((r) => (lensMode === 'full_24h' ? true : r.name.toLowerCase() !== 'sleep'))
      .sort((a, b) => b.dedicated + b.concurrent - (a.dedicated + a.concurrent));

    const totalWindowSec = dayViews.reduce(
      (sum, v) => sum + v.totals.primaryOccupiedSeconds + v.totals.unknownSeconds,
      0
    );
    const loggedSumForLens = rows.reduce((sum, r) => sum + r.dedicated, 0);
    const denominator =
      lensMode === 'full_24h'
        ? Math.max(1, totalWindowSec)
        : lensMode === 'waking'
        ? Math.max(1, totalWindowSec - sleepClock)
        : Math.max(1, loggedSumForLens);

    return {
      recordedPrimary,
      downtimePrimary,
      unknownTotal,
      sleepClock,
      hitlistClock,
      backgroundTotal,
      totalWindowSec,
      denominator,
      rows,
    };
  }, [dayViews, lensMode]);

  return (
    <div className="fb-tl-page">
      {/* Header */}
      <div className="fb-workspace-topbar">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
          <button type="button" className="fb-ghost-pill-btn" onClick={onBack}>
            <ChevronLeftIcon size={15} />
            <span>Back to Timeline</span>
          </button>
          <div>
            <p className="fb-analysis-eyebrow">Time Awareness</p>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: 'var(--fb-text)' }}>
              Timeline Analytics
            </h1>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <div className="fb-segmented-pills" role="tablist" aria-label="Time range">
            {([
              { id: '1d', label: 'Today' },
              { id: '7d', label: '7 Days' },
              { id: '30d', label: '30 Days' },
            ] as { id: RangeMode; label: string }[]).map((r) => (
              <button
                key={r.id}
                type="button"
                role="tab"
                aria-selected={rangeMode === r.id}
                className={`fb-segmented-pill ${rangeMode === r.id ? 'is-active' : ''}`}
                onClick={() => setRangeMode(r.id)}
              >
                {r.label}
              </button>
            ))}
          </div>

          <div className="fb-segmented-pills" role="tablist" aria-label="Analytics lens">
            {([
              { id: 'full_24h', label: 'Full 24h' },
              { id: 'waking', label: 'Waking Hours' },
              { id: 'logged_only', label: 'Logged Only' },
            ] as { id: LensMode; label: string }[]).map((l) => (
              <button
                key={l.id}
                type="button"
                role="tab"
                aria-selected={lensMode === l.id}
                className={`fb-segmented-pill ${lensMode === l.id ? 'is-active' : ''}`}
                onClick={() => setLensMode(l.id)}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* KPI Ribbon */}
      <div className="fb-kpi-strip" style={{ marginBottom: 18 }}>
        <div className="fb-kpi-tile">
          <div className="fb-kpi-label">Recorded Activity</div>
          <div className="fb-kpi-value">{formatTimelineDuration(aggregated.recordedPrimary)}</div>
          <div className="fb-kpi-sub">
            {formatTimelineDuration(aggregated.sleepClock)} sleep · {formatTimelineDuration(aggregated.hitlistClock)} hitlist
          </div>
        </div>
        <div className="fb-kpi-tile">
          <div className="fb-kpi-label">Downtime</div>
          <div className="fb-kpi-value">{formatTimelineDuration(aggregated.downtimePrimary)}</div>
          <div className="fb-kpi-sub">Explicit unstructured time</div>
        </div>
        <div className="fb-kpi-tile">
          <div className="fb-kpi-label">Unknown / Unlogged</div>
          <div className="fb-kpi-value">{formatTimelineDuration(aggregated.unknownTotal)}</div>
          <div className="fb-kpi-sub">Neutral open canvas</div>
        </div>
        <div className="fb-kpi-tile">
          <div className="fb-kpi-label">Concurrent Layer</div>
          <div className="fb-kpi-value">{formatTimelineDuration(aggregated.backgroundTotal)}</div>
          <div className="fb-kpi-sub">Tracked separately</div>
        </div>
      </div>

      {loading ? (
        <div className="fb-tl-card" style={{ padding: '44px 20px', textAlign: 'center', color: 'var(--fb-text-muted)' }}>
          Loading time distribution…
        </div>
      ) : (
        <div className="fb-tl-grid">
          {/* Left: Daily Allocation Stacked Bars */}
          <div className="fb-tl-card">
            <p className="fb-analysis-eyebrow">Daily Trend</p>
            <h2 style={{ margin: '0 0 12px', fontSize: 16.5, fontWeight: 800, color: 'var(--fb-text)' }}>
              {rangeMode === '1d' ? 'Today’s Allocation' : `Past ${dayCount} Days`}
            </h2>

            <div className="fb-chart-shell">
              <svg viewBox="0 0 600 155" className="fb-chart-svg" role="img" aria-label="Daily timeline allocation">
                <line x1={38} y1={18} x2={586} y2={18} stroke="var(--fb-border)" strokeDasharray="2 4" />
                <line x1={38} y1={72} x2={586} y2={72} stroke="var(--fb-border)" strokeDasharray="2 4" />
                <line x1={38} y1={126} x2={586} y2={126} stroke="var(--fb-border)" />
                <text x={30} y={22} textAnchor="end" fontSize={10} fill="var(--fb-text-muted)">24h</text>
                <text x={30} y={76} textAnchor="end" fontSize={10} fill="var(--fb-text-muted)">12h</text>
                <text x={30} y={130} textAnchor="end" fontSize={10} fill="var(--fb-text-muted)">0h</text>

                {dayViews.map((v, idx) => {
                  const slotW = (586 - 38) / Math.max(1, dayViews.length);
                  const barW = dayCount === 30 ? Math.max(6, slotW * 0.65) : Math.min(30, slotW * 0.56);
                  const cx = 38 + idx * slotW + slotW / 2;
                  const x = cx - barW / 2;
                  const sleepH = (v.totals.sleepClockSeconds / 86400) * 108;
                  const activeNonSleep = Math.max(0, v.totals.recordedActivityPrimarySeconds - v.totals.sleepClockSeconds);
                  const activeH = (activeNonSleep / 86400) * 108;
                  const downH = (v.totals.downtimePrimarySeconds / 86400) * 108;
                  const ySleep = 126 - sleepH;
                  const yAct = ySleep - activeH;
                  const yDown = yAct - downH;

                  const showLabel =
                    dayCount <= 7 || idx === 0 || idx === dayViews.length - 1 || idx % 5 === 0;

                  return (
                    <g key={v.dateStr}>
                      {sleepH > 0 && <rect x={x} y={ySleep} width={barW} height={sleepH} fill="var(--fb-info)" opacity={0.82} />}
                      {activeH > 0 && <rect x={x} y={yAct} width={barW} height={activeH} fill="var(--fb-accent)" />}
                      {downH > 0 && <rect x={x} y={yDown} width={barW} height={downH} fill="var(--fb-border-strong)" />}
                      {showLabel && (
                        <text x={cx} y={144} textAnchor="middle" fontSize={10} fill="var(--fb-text-muted)">
                          {v.dateStr.slice(5)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 12, fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: 'var(--fb-accent)' }} />
                Recorded Activity
              </span>
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: 'var(--fb-info)' }} />
                Sleep
              </span>
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: 'var(--fb-border-strong)' }} />
                Downtime
              </span>
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: 'transparent', border: '1px dashed var(--fb-border-strong)' }} />
                Unknown (open space)
              </span>
            </div>
          </div>

          {/* Right: Dedicated vs Concurrent Category Breakdown */}
          <div className="fb-tl-card">
            <p className="fb-analysis-eyebrow">Category Distribution</p>
            <h2 style={{ margin: '0 0 12px', fontSize: 16.5, fontWeight: 800, color: 'var(--fb-text)' }}>
              {lensMode === 'full_24h'
                ? 'Share of Full 24h'
                : lensMode === 'waking'
                ? 'Share of Waking Hours'
                : 'Share of Logged Time'}
            </h2>

            {aggregated.rows.length === 0 ? (
              <p style={{ fontSize: 12.5, color: 'var(--fb-text-muted)' }}>
                No timeline entries logged in this period yet.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                {aggregated.rows.map((r) => {
                  const colors = resolveCategoryColorVar(r.colorToken);
                  const pct = Math.min(100, Math.round((r.dedicated / aggregated.denominator) * 100));
                  return (
                    <div key={r.name} style={{ fontVariantNumeric: 'tabular-nums' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, gap: 8 }}>
                        <span style={{ fontWeight: 700, color: 'var(--fb-text)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ width: 8, height: 8, borderRadius: 2, background: colors.solid }} />
                          {r.name}
                        </span>
                        <span style={{ color: 'var(--fb-text-secondary)', fontWeight: 700 }}>
                          {formatTimelineDuration(r.dedicated)} ({pct}%)
                          {r.concurrent > 0 && ` · +${formatTimelineDuration(r.concurrent)} bg`}
                        </span>
                      </div>
                      <div className="fb-progress-track">
                        <div className="fb-progress-fill" style={{ width: `${Math.max(2, pct)}%`, background: colors.solid }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
