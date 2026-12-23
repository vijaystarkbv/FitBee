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
import { ChevronLeftIcon, ClockIcon, HourglassIcon, MoonIcon, TargetIcon } from '../Habits/icons/HabitsIcons';
import '../Habits/analysis/macroAnalysis.css';
import './timeline.css';

interface TimelineAnalyticsViewProps {
  profile: Profile;
  onBack: () => void;
  onSelectDate?: (dateStr: string) => void;
}

type RangeMode = '1d' | '7d' | '30d';
type LensMode = 'full_24h' | 'waking' | 'logged_only';

const SLEEP_COLOR = '#6C7AE0';
const DOWNTIME_COLOR = '#7C8A82';

function buildDateKeys(endDateStr: string, count: number): string[] {
  const [y, m, d] = endDateStr.split('-').map(Number);
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const dt = new Date(y, (m || 1) - 1, (d || 1) - i);
    out.push(formatDateKey(dt));
  }
  return out;
}

function formatShortDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

interface DayPartBucket {
  id: string;
  label: string;
  rangeLabel: string;
  activeSeconds: number;
  sleepSeconds: number;
  downtimeSeconds: number;
  unknownSeconds: number;
}

function computeDayParts(dayView: TimelineDayView): DayPartBucket[] {
  const { startMs: dayStartMs } = getDayLocalBounds(dayView.dateStr);
  const defs = [
    { id: 'night', label: 'Night', rangeLabel: '12 AM – 6 AM', startH: 0, endH: 6 },
    { id: 'morning', label: 'Morning', rangeLabel: '6 AM – 12 PM', startH: 6, endH: 12 },
    { id: 'afternoon', label: 'Afternoon', rangeLabel: '12 PM – 6 PM', startH: 12, endH: 18 },
    { id: 'evening', label: 'Evening', rangeLabel: '6 PM – 12 AM', startH: 18, endH: 24 },
  ];

  return defs.map((d) => {
    const bStart = dayStartMs + d.startH * 3600 * 1000;
    const bEnd = dayStartMs + d.endH * 3600 * 1000;
    const totalSec = Math.round((bEnd - bStart) / 1000);
    let activeSeconds = 0;
    let sleepSeconds = 0;
    let downtimeSeconds = 0;

    for (const blk of dayView.primaryBlocks) {
      const oStart = Math.max(bStart, blk.displayStartMs);
      const oEnd = Math.min(bEnd, blk.displayEndMs);
      if (oEnd <= oStart) continue;
      const overlapSec = Math.round((oEnd - oStart) / 1000);
      if (blk.source === 'sleep' || blk.categoryName.toLowerCase() === 'sleep') {
        sleepSeconds += overlapSec;
      } else if (blk.entryKind === 'downtime') {
        downtimeSeconds += overlapSec;
      } else {
        activeSeconds += overlapSec;
      }
    }

    const occupied = Math.min(totalSec, activeSeconds + sleepSeconds + downtimeSeconds);
    return {
      id: d.id,
      label: d.label,
      rangeLabel: d.rangeLabel,
      activeSeconds,
      sleepSeconds,
      downtimeSeconds,
      unknownSeconds: Math.max(0, totalSec - occupied),
    };
  });
}

export const TimelineAnalyticsView: React.FC<TimelineAnalyticsViewProps> = ({
  profile,
  onBack,
  onSelectDate,
}) => {
  const { todayKey } = useClock();

  const [rangeMode, setRangeMode] = useState<RangeMode>('7d');
  const [lensMode, setLensMode] = useState<LensMode>('waking');
  const [dayViews, setDayViews] = useState<TimelineDayView[]>([]);
  const [loading, setLoading] = useState(true);
  const [hoveredDay, setHoveredDay] = useState<TimelineDayView | null>(null);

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
      setHoveredDay(null);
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

    const activeNonSleep = Math.max(0, recordedPrimary - sleepClock);
    const includeSleep = lensMode === 'full_24h';

    const rows = Array.from(byCat.values())
      .filter((r) => (includeSleep ? true : r.name.toLowerCase() !== 'sleep'))
      .sort((a, b) => b.dedicated + b.concurrent - (a.dedicated + a.concurrent));

    const totalWindowSec = dayViews.reduce(
      (sum, v) => sum + v.totals.primaryOccupiedSeconds + v.totals.unknownSeconds,
      0
    );
    const loggedSumForLens = rows.reduce((sum, r) => sum + r.dedicated, 0);
    const lensPrimaryActivity = includeSleep ? recordedPrimary : activeNonSleep;
    const denominator =
      lensMode === 'full_24h'
        ? Math.max(1, totalWindowSec)
        : lensMode === 'waking'
        ? Math.max(1, totalWindowSec - sleepClock)
        : Math.max(1, loggedSumForLens);

    return {
      recordedPrimary,
      activeNonSleep,
      lensPrimaryActivity,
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

  // Day-part breakdown for single-day ("Today") view
  const todayDayParts = useMemo(() => {
    if (rangeMode !== '1d' || dayViews.length === 0) return [];
    return computeDayParts(dayViews[0]);
  }, [rangeMode, dayViews]);

  // Dynamic Y-axis scaling for Logged Only lens
  const chartAxisMaxHrs = useMemo(() => {
    if (lensMode === 'full_24h') return 24;
    if (lensMode === 'waking') return 18;
    const maxSec = dayViews.reduce((mx, v) => {
      const act = Math.max(0, v.totals.recordedActivityPrimarySeconds - v.totals.sleepClockSeconds);
      return Math.max(mx, act + v.totals.downtimePrimarySeconds);
    }, 0);
    return Math.max(4, Math.ceil((maxSec / 3600) / 2) * 2);
  }, [lensMode, dayViews]);

  const breakdownHeading =
    lensMode === 'full_24h'
      ? rangeMode === '1d'
        ? 'Share of Full 24h'
        : `Share of ${dayCount}-Day Time`
      : lensMode === 'waking'
      ? rangeMode === '1d'
        ? 'Share of Waking Hours'
        : `Share of ${dayCount}-Day Waking Time`
      : 'Share of Logged Waking Time';

  const avgDailySuffix = dayCount > 1;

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

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 10, fontWeight: 800, color: 'var(--fb-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Time Range
            </span>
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
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 10, fontWeight: 800, color: 'var(--fb-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Analysis Lens
            </span>
            <div className="fb-segmented-pills" role="tablist" aria-label="Analysis lens">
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
      </div>

      {/* Lens-Aware KPI Ribbon */}
      <div className="fb-kpi-strip" style={{ marginBottom: 18 }}>
        <div className="fb-kpi-tile">
          <div className="fb-tl-kpi-head">
            <div className="fb-kpi-label">
              {lensMode === 'full_24h' ? 'Recorded Time' : 'Active Time'}
            </div>
            <span className="fb-tl-kpi-icon" style={{ background: 'var(--fb-accent-soft)', color: 'var(--fb-accent-text)' }}>
              <ClockIcon size={13} />
            </span>
          </div>
          <div className="fb-kpi-value">{formatTimelineDuration(aggregated.lensPrimaryActivity)}</div>
          <div className="fb-kpi-sub">
            {lensMode === 'full_24h'
              ? `${formatTimelineDuration(aggregated.sleepClock)} sleep · ${formatTimelineDuration(aggregated.activeNonSleep)} active`
              : `${formatTimelineDuration(Math.round(aggregated.activeNonSleep / dayCount))}/day avg (excl. sleep)`}
          </div>
        </div>

        <div className="fb-kpi-tile">
          <div className="fb-tl-kpi-head">
            <div className="fb-kpi-label">Downtime</div>
            <span className="fb-tl-kpi-icon" style={{ background: 'rgba(124, 138, 130, 0.18)', color: 'var(--fb-text-secondary)' }}>
              <MoonIcon size={13} />
            </span>
          </div>
          <div className="fb-kpi-value">{formatTimelineDuration(aggregated.downtimePrimary)}</div>
          <div className="fb-kpi-sub">
            {avgDailySuffix
              ? `${formatTimelineDuration(Math.round(aggregated.downtimePrimary / dayCount))}/day avg`
              : 'Explicit unstructured rest'}
          </div>
        </div>

        <div className="fb-kpi-tile">
          <div className="fb-tl-kpi-head">
            <div className="fb-kpi-label">
              {lensMode === 'logged_only' ? 'Sleep Excluded' : 'Unknown / Unlogged'}
            </div>
            <span className="fb-tl-kpi-icon" style={{ background: 'var(--fb-surface-subtle)', color: 'var(--fb-text-muted)' }}>
              <HourglassIcon size={13} />
            </span>
          </div>
          <div className="fb-kpi-value">
            {lensMode === 'logged_only'
              ? formatTimelineDuration(aggregated.sleepClock)
              : formatTimelineDuration(aggregated.unknownTotal)}
          </div>
          <div className="fb-kpi-sub">
            {lensMode === 'logged_only'
              ? 'Not part of logged ratio'
              : `${Math.round((aggregated.unknownTotal / Math.max(1, aggregated.totalWindowSec)) * 100)}% of total window`}
          </div>
        </div>

        <div className="fb-kpi-tile">
          <div className="fb-tl-kpi-head">
            <div className="fb-kpi-label">Hitlist Focus</div>
            <span className="fb-tl-kpi-icon" style={{ background: 'var(--fb-success-bg)', color: 'var(--fb-success-text)' }}>
              <TargetIcon size={13} />
            </span>
          </div>
          <div className="fb-kpi-value">{formatTimelineDuration(aggregated.hitlistClock)}</div>
          <div className="fb-kpi-sub">
            {aggregated.backgroundTotal > 0
              ? `+${formatTimelineDuration(aggregated.backgroundTotal)} background`
              : 'Synced from Hitlist'}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="fb-tl-card" style={{ padding: '44px 20px', textAlign: 'center', color: 'var(--fb-text-muted)' }}>
          Loading time distribution…
        </div>
      ) : (
        <div className="fb-tl-grid">
          {/* Left: Single-Day Day-Part Breakdown OR Multi-Day Allocation Stacked Bars */}
          <div className="fb-tl-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 12 }}>
              <div>
                <p className="fb-analysis-eyebrow">
                  {rangeMode === '1d' ? 'Day-Part Breakdown' : 'Daily Trend'}
                </p>
                <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 800, color: 'var(--fb-text)' }}>
                  {rangeMode === '1d'
                    ? 'Today by Time of Day'
                    : `Past ${dayCount} Days (${lensMode === 'full_24h' ? 'Full 24h' : lensMode === 'waking' ? 'Waking Hours' : 'Logged Only'})`}
                </h2>
              </div>
              {rangeMode !== '1d' && hoveredDay && (
                <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--fb-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                  {formatShortDate(hoveredDay.dateStr)}:{' '}
                  {formatTimelineDuration(
                    Math.max(0, hoveredDay.totals.recordedActivityPrimarySeconds - hoveredDay.totals.sleepClockSeconds)
                  )}{' '}
                  active
                  {lensMode === 'full_24h' && hoveredDay.totals.sleepClockSeconds > 0
                    ? ` · ${formatTimelineDuration(hoveredDay.totals.sleepClockSeconds)} sleep`
                    : ''}
                </span>
              )}
            </div>

            {rangeMode === '1d' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {todayDayParts.map((dp) => {
                  const total = 6 * 3600;
                  const sleepPct = lensMode === 'full_24h' ? (dp.sleepSeconds / total) * 100 : 0;
                  const activePct = (dp.activeSeconds / total) * 100;
                  const downPct = (dp.downtimeSeconds / total) * 100;
                  const loggedSum = dp.activeSeconds + dp.downtimeSeconds + (lensMode === 'full_24h' ? dp.sleepSeconds : 0);
                  return (
                    <div key={dp.id}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 5, fontVariantNumeric: 'tabular-nums' }}>
                        <span>
                          <strong style={{ color: 'var(--fb-text)' }}>{dp.label}</strong>{' '}
                          <span style={{ color: 'var(--fb-text-muted)', fontSize: 11.5 }}>{dp.rangeLabel}</span>
                        </span>
                        <span style={{ fontWeight: 700, color: 'var(--fb-text-secondary)' }}>
                          {loggedSum > 0 ? formatTimelineDuration(loggedSum) : 'Unlogged'}
                        </span>
                      </div>
                      <div
                        style={{
                          height: 16,
                          borderRadius: 8,
                          background: 'var(--fb-surface-subtle)',
                          border: '1px solid var(--fb-border)',
                          overflow: 'hidden',
                          display: 'flex',
                        }}
                      >
                        {sleepPct > 0 && <div style={{ width: `${sleepPct}%`, background: SLEEP_COLOR, opacity: 0.9 }} />}
                        {activePct > 0 && <div style={{ width: `${activePct}%`, background: 'var(--fb-accent)' }} />}
                        {downPct > 0 && <div style={{ width: `${downPct}%`, background: DOWNTIME_COLOR }} />}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="fb-chart-shell">
                <svg viewBox="0 0 600 210" className="fb-chart-svg" role="img" aria-label="Daily timeline allocation">
                  <line x1={40} y1={20} x2={586} y2={20} stroke="var(--fb-border)" strokeDasharray="2 4" />
                  <line x1={40} y1={96} x2={586} y2={96} stroke="var(--fb-border)" strokeDasharray="2 4" />
                  <line x1={40} y1={172} x2={586} y2={172} stroke="var(--fb-border)" />
                  <text x={32} y={24} textAnchor="end" fontSize={10.5} fill="var(--fb-text-muted)">{chartAxisMaxHrs}h</text>
                  <text x={32} y={100} textAnchor="end" fontSize={10.5} fill="var(--fb-text-muted)">{chartAxisMaxHrs / 2}h</text>
                  <text x={32} y={176} textAnchor="end" fontSize={10.5} fill="var(--fb-text-muted)">0h</text>

                  {dayViews.map((v, idx) => {
                    const slotW = (586 - 40) / Math.max(1, dayViews.length);
                    const barW = dayCount === 30 ? Math.max(8, slotW * 0.62) : Math.min(34, slotW * 0.56);
                    const cx = 40 + idx * slotW + slotW / 2;
                    const x = cx - barW / 2;
                    const chartH = 152;
                    const axisSec = chartAxisMaxHrs * 3600;

                    const sleepSec = lensMode === 'full_24h' ? v.totals.sleepClockSeconds : 0;
                    const activeNonSleep = Math.max(0, v.totals.recordedActivityPrimarySeconds - v.totals.sleepClockSeconds);
                    const downSec = v.totals.downtimePrimarySeconds;

                    const sleepH = Math.min(chartH, (sleepSec / axisSec) * chartH);
                    const activeH = Math.min(chartH - sleepH, (activeNonSleep / axisSec) * chartH);
                    const downH = Math.min(chartH - sleepH - activeH, (downSec / axisSec) * chartH);
                    const ySleep = 172 - sleepH;
                    const yAct = ySleep - activeH;
                    const yDown = yAct - downH;

                    const showLabel =
                      dayCount <= 7 || idx === 0 || idx === dayViews.length - 1 || idx % 5 === 0;
                    const dateLbl = formatShortDate(v.dateStr);
                    const isHovered = hoveredDay?.dateStr === v.dateStr;

                    return (
                      <g
                        key={v.dateStr}
                        style={{ cursor: onSelectDate ? 'pointer' : 'default' }}
                        onMouseEnter={() => setHoveredDay(v)}
                        onMouseLeave={() => setHoveredDay(null)}
                        onClick={() => onSelectDate?.(v.dateStr)}
                      >
                        <title>
                          {dateLbl}: {formatTimelineDuration(activeNonSleep)} active
                          {sleepSec > 0 ? `, ${formatTimelineDuration(sleepSec)} sleep` : ''}
                          {downSec > 0 ? `, ${formatTimelineDuration(downSec)} downtime` : ''}
                        </title>
                        {/* Subtle empty-day slot track for spatial grounding */}
                        <rect
                          x={x}
                          y={20}
                          width={barW}
                          height={chartH}
                          rx={5}
                          fill="var(--fb-surface-subtle)"
                          opacity={isHovered ? 0.65 : 0.35}
                        />
                        {sleepH > 0 && <rect x={x} y={ySleep} width={barW} height={sleepH} rx={3} fill={SLEEP_COLOR} opacity={0.9} />}
                        {activeH > 0 && <rect x={x} y={yAct} width={barW} height={activeH} rx={3} fill="var(--fb-accent)" />}
                        {downH > 0 && <rect x={x} y={yDown} width={barW} height={downH} rx={3} fill={DOWNTIME_COLOR} />}
                        {showLabel && (
                          <text
                            x={cx}
                            y={192}
                            textAnchor="middle"
                            fontSize={10.5}
                            fontWeight={isHovered ? 800 : 600}
                            fill={isHovered ? 'var(--fb-accent)' : 'var(--fb-text-muted)'}
                          >
                            {dateLbl}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 14, fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: 'var(--fb-accent)' }} />
                Active Time
              </span>
              {lensMode === 'full_24h' && (
                <span className="fb-dot-legend">
                  <span className="fb-dot" style={{ background: SLEEP_COLOR }} />
                  Sleep
                </span>
              )}
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: DOWNTIME_COLOR }} />
                Downtime
              </span>
              {lensMode !== 'logged_only' && (
                <span className="fb-dot-legend">
                  <span
                    className="fb-dot"
                    style={{
                      background: 'rgba(161, 176, 167, 0.25)',
                      border: '1.5px dashed #A1B0A7',
                    }}
                  />
                  Unknown (open space)
                </span>
              )}
            </div>
          </div>

          {/* Right: Dedicated vs Concurrent Category Breakdown */}
          <div className="fb-tl-card">
            <p className="fb-analysis-eyebrow">Category Distribution</p>
            <h2 style={{ margin: '0 0 12px', fontSize: 16.5, fontWeight: 800, color: 'var(--fb-text)' }}>
              {breakdownHeading}
            </h2>

            {aggregated.rows.length === 0 ? (
              <div
                style={{
                  padding: '20px 14px',
                  borderRadius: 12,
                  border: '1px dashed var(--fb-border)',
                  background: 'var(--fb-surface-2)',
                  fontSize: 12.5,
                  color: 'var(--fb-text-secondary)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  alignItems: 'flex-start',
                }}
              >
                <span>
                  {lensMode !== 'full_24h' && aggregated.sleepClock > 0
                    ? `${formatTimelineDuration(aggregated.sleepClock)} of sleep is excluded in ${
                        lensMode === 'waking' ? 'Waking Hours' : 'Logged Only'
                      } lens. No waking activities logged in this period yet.`
                    : 'No timeline entries logged in this period yet.'}
                </span>
                {lensMode !== 'full_24h' && aggregated.sleepClock > 0 && (
                  <button
                    type="button"
                    className="fb-tl-gap-btn"
                    onClick={() => setLensMode('full_24h')}
                  >
                    View Full 24h (incl. Sleep)
                  </button>
                )}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                {aggregated.rows.map((r) => {
                  const colors = resolveCategoryColorVar(r.colorToken, r.name);
                  const pct = Math.min(100, Math.round((r.dedicated / aggregated.denominator) * 100));
                  const perDayAvg = dayCount > 1 ? Math.round(r.dedicated / dayCount) : 0;
                  return (
                    <div key={r.name} style={{ fontVariantNumeric: 'tabular-nums' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, gap: 8 }}>
                        <span style={{ fontWeight: 700, color: 'var(--fb-text)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ width: 9, height: 9, borderRadius: 3, background: colors.solid, flexShrink: 0 }} />
                          {r.name}
                        </span>
                        <span style={{ color: 'var(--fb-text-secondary)', fontWeight: 700, textAlign: 'right' }}>
                          {formatTimelineDuration(r.dedicated)} ({pct}%)
                          {perDayAvg > 0 && ` · ${formatTimelineDuration(perDayAvg)}/d`}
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
