import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Profile } from '../../types/database.types';
import {
  buildTimelineDayView,
  fetchTimelineRangeData,
  formatTimelineDuration,
  getDayLocalBounds,
  TimelineDayView,
} from '../../services/timelineService';
import {
  getSavedAutoHarmonize,
  getSavedTimelinePaletteId,
  resolveTimelineColor,
  TIMELINE_THEME_EVENT,
  TimelinePaletteId,
} from '../../services/timelineColorService';
import { useTheme } from '../../services/themeService';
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

type ColorResolveOpts = {
  themeMode: 'dark' | 'light';
  paletteId: TimelinePaletteId;
  autoHarmonize: boolean;
};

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

function formatSharePct(valueSec: number, denomSec: number): string {
  if (!valueSec || valueSec <= 0 || !denomSec || denomSec <= 0) return '0%';
  const raw = (valueSec / denomSec) * 100;
  if (raw < 1) return '<1%';
  return `${Math.round(raw)}%`;
}

interface StackedSeg {
  key: string;
  name: string;
  color: string;
  seconds: number;
}

interface DayPartBucket {
  id: string;
  label: string;
  rangeLabel: string;
  segments: StackedSeg[];
  totalSeconds: number;
}

function computeDayPartsByCategory(
  dayView: TimelineDayView,
  includeSleep: boolean,
  colorOpts: ColorResolveOpts
): DayPartBucket[] {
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
    const byCat = new Map<string, StackedSeg>();

    for (const blk of dayView.primaryBlocks) {
      const isSleep = blk.source === 'sleep' || blk.categoryName.toLowerCase() === 'sleep';
      if (isSleep && !includeSleep) continue;
      const oStart = Math.max(bStart, blk.displayStartMs);
      const oEnd = Math.min(bEnd, blk.displayEndMs);
      if (oEnd <= oStart) continue;
      const overlapSec = Math.round((oEnd - oStart) / 1000);
      // Analytics always rolls up by Category color (ignoring per-entry overrides for coherent legends)
      const color = resolveTimelineColor(blk.colorToken, blk.categoryName, colorOpts).solid;

      const existing = byCat.get(blk.categoryName);
      if (existing) {
        existing.seconds += overlapSec;
      } else {
        byCat.set(blk.categoryName, {
          key: blk.categoryName,
          name: blk.categoryName,
          color,
          seconds: overlapSec,
        });
      }
    }

    const segments = Array.from(byCat.values()).sort((a, b) => b.seconds - a.seconds);
    const totalSeconds = segments.reduce((sum, s) => sum + s.seconds, 0);
    return {
      id: d.id,
      label: d.label,
      rangeLabel: d.rangeLabel,
      segments,
      totalSeconds,
    };
  });
}

function getDayCategorySegments(
  dayView: TimelineDayView,
  includeSleep: boolean,
  colorOpts: ColorResolveOpts
): StackedSeg[] {
  const byCat = new Map<string, StackedSeg>();
  for (const blk of dayView.primaryBlocks) {
    const isSleep = blk.source === 'sleep' || blk.categoryName.toLowerCase() === 'sleep';
    if (isSleep && !includeSleep) continue;
    const color = resolveTimelineColor(blk.colorToken, blk.categoryName, colorOpts).solid;
    const existing = byCat.get(blk.categoryName);
    if (existing) {
      existing.seconds += blk.durationSeconds;
    } else {
      byCat.set(blk.categoryName, {
        key: blk.categoryName,
        name: blk.categoryName,
        color,
        seconds: blk.durationSeconds,
      });
    }
  }
  // Render Sleep at the bottom of the stack for calm visual anchoring
  return Array.from(byCat.values()).sort((a, b) => {
    const aSleep = a.name.toLowerCase() === 'sleep' ? -1 : 0;
    const bSleep = b.name.toLowerCase() === 'sleep' ? -1 : 0;
    if (aSleep !== bSleep) return aSleep - bSleep;
    return b.seconds - a.seconds;
  });
}

export const TimelineAnalyticsView: React.FC<TimelineAnalyticsViewProps> = ({
  profile,
  onBack,
  onSelectDate,
}) => {
  const { todayKey } = useClock();
  const { resolvedTheme } = useTheme();
  const themeMode: 'dark' | 'light' = resolvedTheme === 'light' ? 'light' : 'dark';
  const [paletteId, setPaletteId] = useState<TimelinePaletteId>(() => getSavedTimelinePaletteId(profile?.id));
  const [autoHarmonize, setAutoHarmonize] = useState<boolean>(() => getSavedAutoHarmonize(profile?.id));

  useEffect(() => {
    setPaletteId(getSavedTimelinePaletteId(profile?.id));
    setAutoHarmonize(getSavedAutoHarmonize(profile?.id));
  }, [profile?.id]);

  useEffect(() => {
    const onTheme = () => {
      setPaletteId(getSavedTimelinePaletteId(profile?.id));
      setAutoHarmonize(getSavedAutoHarmonize(profile?.id));
    };
    window.addEventListener(TIMELINE_THEME_EVENT, onTheme);
    return () => window.removeEventListener(TIMELINE_THEME_EVENT, onTheme);
  }, [profile?.id]);

  const colorOpts = useMemo<ColorResolveOpts>(
    () => ({ themeMode, paletteId, autoHarmonize }),
    [themeMode, paletteId, autoHarmonize]
  );

  const [rangeMode, setRangeMode] = useState<RangeMode>('7d');
  const [lensMode, setLensMode] = useState<LensMode>('waking');
  const [dayViews, setDayViews] = useState<TimelineDayView[]>([]);
  const [loading, setLoading] = useState(true);
  const [hoveredDay, setHoveredDay] = useState<TimelineDayView | null>(null);

  const dayCount = rangeMode === '1d' ? 1 : rangeMode === '7d' ? 7 : 30;
  const includeSleep = lensMode === 'full_24h';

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
    const trackedViews = dayViews.filter((v) => v.primaryBlocks.length > 0);
    const trackedCount = trackedViews.length;
    const avgDenomDays = Math.max(1, trackedCount > 0 ? trackedCount : dayCount);

    let recordedPrimary = 0;
    let downtimePrimary = 0;
    let sleepClock = 0;
    let hitlistClock = 0;
    let backgroundTotal = 0;
    let trackedWindowSec = 0;
    let trackedUnknownSec = 0;

    const byCat = new Map<
      string,
      { name: string; colorToken: string; color: string; dedicated: number; concurrent: number }
    >();

    for (const v of dayViews) {
      const isTracked = v.primaryBlocks.length > 0;
      if (isTracked) {
        trackedWindowSec += v.totals.primaryOccupiedSeconds + v.totals.unknownSeconds;
        trackedUnknownSec += v.totals.unknownSeconds;
      }

      recordedPrimary += v.totals.recordedActivityPrimarySeconds;
      downtimePrimary += v.totals.downtimePrimarySeconds;
      sleepClock += v.totals.sleepClockSeconds;
      hitlistClock += v.totals.hitlistClockSeconds;
      backgroundTotal += v.totals.backgroundConcurrentSeconds;

      for (const c of v.totals.categoryBreakdown) {
        const color = resolveTimelineColor(c.colorToken, c.name, colorOpts).solid;
        if (!byCat.has(c.name)) {
          byCat.set(c.name, {
            name: c.name,
            colorToken: c.colorToken,
            color,
            dedicated: 0,
            concurrent: 0,
          });
        }
        const acc = byCat.get(c.name)!;
        acc.dedicated += c.dedicatedSeconds;
        acc.concurrent += c.concurrentSeconds;
      }
    }

    // Fallback when 0 days are tracked so division stays safe
    const effectiveWindowSec =
      trackedWindowSec > 0
        ? trackedWindowSec
        : dayViews.reduce((s, v) => s + v.totals.primaryOccupiedSeconds + v.totals.unknownSeconds, 0);
    const effectiveUnknownSec =
      trackedCount > 0 ? trackedUnknownSec : effectiveWindowSec;
    const effectiveWakingWindowSec = Math.max(1, effectiveWindowSec - sleepClock);

    const activeNonSleep = Math.max(0, recordedPrimary - sleepClock);
    const rows = Array.from(byCat.values())
      .filter((r) => (includeSleep ? true : r.name.toLowerCase() !== 'sleep'))
      .sort((a, b) => b.dedicated + b.concurrent - (a.dedicated + a.concurrent));

    const loggedSumForLens = rows.reduce((sum, r) => sum + r.dedicated, 0);
    const lensDenominator =
      lensMode === 'full_24h'
        ? Math.max(1, effectiveWindowSec)
        : lensMode === 'waking'
        ? effectiveWakingWindowSec
        : Math.max(1, loggedSumForLens);

    const maxRowSec = Math.max(1, ...rows.map((r) => r.dedicated));

    const sleepCatRow = byCat.get('Sleep');
    const downtimeCatRow = byCat.get('Downtime');
    const sleepColor =
      sleepCatRow?.color || resolveTimelineColor('indigo', 'sleep', colorOpts).solid;
    const downtimeColor =
      downtimeCatRow?.color || resolveTimelineColor('brown', 'downtime', colorOpts).solid;

    return {
      trackedCount,
      avgDenomDays,
      recordedPrimary,
      activeNonSleep,
      downtimePrimary,
      sleepClock,
      hitlistClock,
      backgroundTotal,
      effectiveWindowSec,
      effectiveWakingWindowSec,
      effectiveUnknownSec,
      lensDenominator,
      maxRowSec,
      rows,
      sleepColor,
      downtimeColor,
    };
  }, [dayViews, lensMode, includeSleep, dayCount, colorOpts]);

  // Day-part breakdown for single-day ("Today") view — colored by actual category!
  const todayDayParts = useMemo(() => {
    if (rangeMode !== '1d' || dayViews.length === 0) return [];
    return computeDayPartsByCategory(dayViews[0], includeSleep, colorOpts);
  }, [rangeMode, dayViews, includeSleep, colorOpts]);

  // Dynamic Y-axis scaling
  const chartAxisMaxHrs = useMemo(() => {
    if (lensMode === 'full_24h') return 24;
    if (lensMode === 'waking') return 18;
    const maxSec = dayViews.reduce((mx, v) => {
      const act = Math.max(0, v.totals.recordedActivityPrimarySeconds - v.totals.sleepClockSeconds);
      return Math.max(mx, act + v.totals.downtimePrimarySeconds);
    }, 0);
    return Math.max(4, Math.ceil(maxSec / 3600 / 2) * 2);
  }, [lensMode, dayViews]);

  const breakdownHeading =
    lensMode === 'full_24h'
      ? aggregated.trackedCount > 0 && dayCount > 1
        ? `Share of ${aggregated.trackedCount} Tracked ${aggregated.trackedCount === 1 ? 'Day' : 'Days'}`
        : 'Share of Full 24h'
      : lensMode === 'waking'
      ? aggregated.trackedCount > 0 && dayCount > 1
        ? `Share of Waking Hours (${aggregated.trackedCount} ${aggregated.trackedCount === 1 ? 'day' : 'days'})`
        : 'Share of Waking Hours'
      : 'Share of Logged Time';

  // Coverage strip segments (honest 100% overview of tracked window)
  const coverageStrip = useMemo(() => {
    const denom = aggregated.lensDenominator;
    const sleepPct = includeSleep ? (aggregated.sleepClock / denom) * 100 : 0;
    const activePct = (aggregated.activeNonSleep / denom) * 100;
    const downPct = (aggregated.downtimePrimary / denom) * 100;
    const unknownPct = lensMode === 'logged_only' ? 0 : Math.max(0, 100 - sleepPct - activePct - downPct);
    return { sleepPct, activePct, downPct, unknownPct };
  }, [aggregated, includeSleep, lensMode]);

  const activePrimaryForLens = includeSleep
    ? aggregated.recordedPrimary
    : aggregated.activeNonSleep;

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
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: 'var(--fb-text)' }}>
                Timeline Analytics
              </h1>
              {!loading && dayCount > 1 && (
                <span
                  style={{
                    fontSize: 11.5,
                    fontWeight: 700,
                    padding: '3px 9px',
                    borderRadius: 999,
                    background: 'var(--fb-surface-2)',
                    border: '1px solid var(--fb-border)',
                    color: 'var(--fb-text-secondary)',
                  }}
                >
                  {aggregated.trackedCount} of {dayCount} days tracked
                </span>
              )}
            </div>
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

      {/* Lens-Consistent KPI Ribbon (all % divide by exact lensDenominator) */}
      <div className="fb-kpi-strip" style={{ marginBottom: 18 }}>
        <div className="fb-kpi-tile">
          <div className="fb-tl-kpi-head">
            <div className="fb-kpi-label">{includeSleep ? 'Recorded Time' : 'Active Time'}</div>
            <span className="fb-tl-kpi-icon" style={{ background: 'var(--fb-accent-soft)', color: 'var(--fb-accent-text)' }}>
              <ClockIcon size={13} />
            </span>
          </div>
          <div className="fb-kpi-value">{formatTimelineDuration(activePrimaryForLens)}</div>
          <div className="fb-kpi-sub">
            {includeSleep
              ? `${formatTimelineDuration(aggregated.sleepClock)} sleep · ${formatTimelineDuration(aggregated.activeNonSleep)} active`
              : `${formatSharePct(aggregated.activeNonSleep, aggregated.lensDenominator)} · ${formatTimelineDuration(
                  Math.round(aggregated.activeNonSleep / aggregated.avgDenomDays)
                )}/tracked day`}
          </div>
        </div>

        <div className="fb-kpi-tile">
          <div className="fb-tl-kpi-head">
            <div className="fb-kpi-label">Downtime</div>
            <span className="fb-tl-kpi-icon" style={{ background: 'rgba(161, 98, 7, 0.18)', color: 'var(--fb-text-secondary)' }}>
              <MoonIcon size={13} />
            </span>
          </div>
          <div className="fb-kpi-value">{formatTimelineDuration(aggregated.downtimePrimary)}</div>
          <div className="fb-kpi-sub">
            {aggregated.trackedCount > 0 && dayCount > 1
              ? `${formatTimelineDuration(Math.round(aggregated.downtimePrimary / aggregated.avgDenomDays))}/tracked day`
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
              : formatTimelineDuration(aggregated.effectiveUnknownSec)}
          </div>
          <div className="fb-kpi-sub">
            {lensMode === 'logged_only'
              ? 'Not part of logged ratio'
              : `${formatSharePct(aggregated.effectiveUnknownSec, aggregated.lensDenominator)} of ${
                  includeSleep ? 'tracked 24h' : 'waking hours'
                }`}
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
          {/* Left: Single-Day Day-Part OR Multi-Day Category-Colored Stacked Bars */}
          <div className="fb-tl-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
              <div>
                <p className="fb-analysis-eyebrow">
                  {rangeMode === '1d' ? 'Day-Part Breakdown' : 'Daily Trend'}
                </p>
                <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 800, color: 'var(--fb-text)' }}>
                  {rangeMode === '1d'
                    ? 'Today by Time of Day'
                    : `Past ${dayCount} Days (${includeSleep ? 'Full 24h' : lensMode === 'waking' ? 'Waking Hours' : 'Logged Only'})`}
                </h2>
              </div>
              {rangeMode !== '1d' && hoveredDay && (
                <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--fb-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                  {formatShortDate(hoveredDay.dateStr)}:{' '}
                  {formatTimelineDuration(
                    Math.max(0, hoveredDay.totals.recordedActivityPrimarySeconds - hoveredDay.totals.sleepClockSeconds)
                  )}{' '}
                  active
                  {includeSleep && hoveredDay.totals.sleepClockSeconds > 0
                    ? ` · ${formatTimelineDuration(hoveredDay.totals.sleepClockSeconds)} sleep`
                    : ''}
                </span>
              )}
            </div>

            {rangeMode === '1d' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {todayDayParts.map((dp) => {
                  const total = 6 * 3600;
                  return (
                    <div key={dp.id}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 5, fontVariantNumeric: 'tabular-nums' }}>
                        <span>
                          <strong style={{ color: 'var(--fb-text)' }}>{dp.label}</strong>{' '}
                          <span style={{ color: 'var(--fb-text-muted)', fontSize: 11.5 }}>{dp.rangeLabel}</span>
                        </span>
                        <span style={{ fontWeight: 700, color: 'var(--fb-text-secondary)' }}>
                          {dp.totalSeconds > 0 ? formatTimelineDuration(dp.totalSeconds) : 'Unlogged'}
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
                        {dp.segments.map((seg) => (
                          <div
                            key={seg.key}
                            title={`${seg.name}: ${formatTimelineDuration(seg.seconds)}`}
                            style={{ width: `${(seg.seconds / total) * 100}%`, background: seg.color }}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="fb-chart-shell">
                <svg viewBox="0 0 600 210" className="fb-chart-svg" role="img" aria-label="Daily timeline allocation by category">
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
                    const segs = getDayCategorySegments(v, includeSleep, colorOpts);

                    let cursorY = 172;
                    const rects = segs.map((seg) => {
                      const rawH = (seg.seconds / axisSec) * chartH;
                      const h = Math.max(0, Math.min(cursorY - 20, rawH));
                      const y = cursorY - h;
                      cursorY = y;
                      return { ...seg, y, h };
                    });

                    const showLabel =
                      dayCount <= 7 || idx === 0 || idx === dayViews.length - 1 || idx % 5 === 0;
                    const dateLbl = formatShortDate(v.dateStr);
                    const isHovered = hoveredDay?.dateStr === v.dateStr;
                    const tooltipLines = segs.map((s) => `${s.name}: ${formatTimelineDuration(s.seconds)}`).join(', ');

                    return (
                      <g
                        key={v.dateStr}
                        style={{ cursor: onSelectDate ? 'pointer' : 'default' }}
                        onMouseEnter={() => setHoveredDay(v)}
                        onMouseLeave={() => setHoveredDay(null)}
                        onClick={() => onSelectDate?.(v.dateStr)}
                      >
                        <title>{segs.length > 0 ? `${dateLbl} — ${tooltipLines}` : `${dateLbl}: No logs`}</title>
                        <rect
                          x={x}
                          y={20}
                          width={barW}
                          height={chartH}
                          rx={5}
                          fill="var(--fb-surface-subtle)"
                          opacity={isHovered ? 0.65 : 0.35}
                        />
                        {rects.map((r) =>
                          r.h > 0 ? (
                            <rect
                              key={r.key}
                              x={x}
                              y={r.y}
                              width={barW}
                              height={r.h}
                              rx={2.5}
                              fill={r.color}
                              opacity={isHovered ? 1 : 0.92}
                            />
                          ) : null
                        )}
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

            {/* Dynamic Category-Matched Legend (One Color = One Meaning!) */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 14, fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>
              {aggregated.rows.map((r) => (
                <span key={r.name} className="fb-dot-legend">
                  <span className="fb-dot" style={{ background: r.color }} />
                  {r.name}
                </span>
              ))}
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

          {/* Right: Coverage Strip + Relative-Proportional Category Breakdown */}
          <div className="fb-tl-card">
            <p className="fb-analysis-eyebrow">Category Distribution</p>
            <h2 style={{ margin: '0 0 10px', fontSize: 16.5, fontWeight: 800, color: 'var(--fb-text)' }}>
              {breakdownHeading}
            </h2>

            {/* Full-width Time Coverage Strip */}
            {aggregated.trackedCount > 0 && (
              <div style={{ marginBottom: 14 }}>
                <div
                  style={{
                    height: 10,
                    borderRadius: 999,
                    background: 'var(--fb-surface-subtle)',
                    border: '1px solid var(--fb-border)',
                    overflow: 'hidden',
                    display: 'flex',
                  }}
                >
                  {coverageStrip.sleepPct > 0 && (
                    <div
                      title={`Sleep ${formatSharePct(aggregated.sleepClock, aggregated.lensDenominator)}`}
                      style={{ width: `${coverageStrip.sleepPct}%`, background: aggregated.sleepColor }}
                    />
                  )}
                  {coverageStrip.activePct > 0 && (
                    <div
                      title={`Active ${formatSharePct(aggregated.activeNonSleep, aggregated.lensDenominator)}`}
                      style={{ width: `${coverageStrip.activePct}%`, background: 'var(--fb-accent)' }}
                    />
                  )}
                  {coverageStrip.downPct > 0 && (
                    <div
                      title={`Downtime ${formatSharePct(aggregated.downtimePrimary, aggregated.lensDenominator)}`}
                      style={{ width: `${coverageStrip.downPct}%`, background: aggregated.downtimeColor }}
                    />
                  )}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--fb-text-muted)', marginTop: 5, fontVariantNumeric: 'tabular-nums' }}>
                  <span>
                    {lensMode === 'logged_only'
                      ? '100% logged waking activities'
                      : `${formatSharePct(
                          (includeSleep ? aggregated.sleepClock : 0) +
                            aggregated.activeNonSleep +
                            aggregated.downtimePrimary,
                          aggregated.lensDenominator
                        )} tracked · ${formatSharePct(
                          aggregated.effectiveUnknownSec,
                          aggregated.lensDenominator
                        )} open`}
                  </span>
                  <span>
                    {dayCount > 1 && aggregated.trackedCount > 0
                      ? `Avg over ${aggregated.trackedCount} tracked ${aggregated.trackedCount === 1 ? 'day' : 'days'}`
                      : ''}
                  </span>
                </div>
              </div>
            )}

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
                  const pctStr = formatSharePct(r.dedicated, aggregated.lensDenominator);
                  // Scale bar width relative to the largest visible category (no identical 2% stubs!)
                  const barPct = Math.max(4, Math.round((r.dedicated / aggregated.maxRowSec) * 100));
                  const perTrackedDayAvg =
                    dayCount > 1 ? Math.round(r.dedicated / aggregated.avgDenomDays) : 0;
                  return (
                    <div key={r.name} style={{ fontVariantNumeric: 'tabular-nums' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, gap: 8 }}>
                        <span style={{ fontWeight: 700, color: 'var(--fb-text)', display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                          <span style={{ width: 9, height: 9, borderRadius: 3, background: r.color, flexShrink: 0 }} />
                          {r.name}
                        </span>
                        <span style={{ color: 'var(--fb-text-secondary)', fontWeight: 700, textAlign: 'right' }}>
                          {formatTimelineDuration(r.dedicated)} ({pctStr})
                          {perTrackedDayAvg > 0 && ` · ${formatTimelineDuration(perTrackedDayAvg)}/d`}
                          {r.concurrent > 0 && ` · +${formatTimelineDuration(r.concurrent)} bg`}
                        </span>
                      </div>
                      <div className="fb-progress-track">
                        <div className="fb-progress-fill" style={{ width: `${barPct}%`, background: r.color }} />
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
