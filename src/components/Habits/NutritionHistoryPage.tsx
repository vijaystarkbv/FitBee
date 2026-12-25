import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Profile, NutritionLoggingStatus } from '../../types/database.types';
import {
  fetchMonthlyNutritionAnalytics,
  findLatestLoggedNutritionDate,
  formatDateKey,
  getEffectiveMealDayStatus,
  isLoggedNutritionDay,
  MonthlyNutritionAnalytics,
  MonthlyNutritionDayCell,
} from '../../services/nutritionHistoryService';
import { setNutritionDayLoggingStatus } from '../../services/nutritionService';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { useClock } from '../../hooks/useClock';
import { StackedMacroBarChart, StackedMacroBarDay } from './analysis/StackedMacroBarChart';
import { NutritionMonthCalendar } from './analysis/NutritionMonthCalendar';
import {
  ArrowRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FootprintsIcon,
  UtensilsIcon,
} from './icons/HabitsIcons';
import './analysis/macroAnalysis.css';

interface NutritionHistoryPageProps {
  profile: Profile;
  onBackToAnalysis: () => void;
  onEditDayMeals?: (dateStr: string) => void;
}

function formatMealTime(isoString: string): string {
  try {
    const dt = new Date(isoString);
    return dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}

function getInspectorStatusBadge(cell: MonthlyNutritionDayCell, hasExplicitGoal: boolean): {
  label: string;
  bg: string;
  border: string;
  color: string;
} {
  if (!cell.log) {
    return {
      label: 'No meals logged',
      bg: 'var(--fb-surface-2)',
      border: 'var(--fb-border)',
      color: 'var(--fb-text-muted)',
    };
  }
  if (cell.statusDetails.status === 'UNABLE_TO_LOG') {
    return {
      label: 'Unable to log · excl. from avg',
      bg: 'var(--fb-surface-2)',
      border: 'var(--fb-border-strong)',
      color: 'var(--fb-text-secondary)',
    };
  }
  if (cell.statusDetails.status === 'FASTED') {
    return {
      label: 'Fasted (0 kcal)',
      bg: 'rgba(99, 102, 241, 0.14)',
      border: 'rgba(99, 102, 241, 0.35)',
      color: '#818CF8',
    };
  }
  if (cell.statusDetails.status === 'PARTIAL_LOG') {
    return {
      label: 'Partial log · excl. from avg',
      bg: 'var(--fb-warning-bg)',
      border: 'var(--fb-warning-border)',
      color: 'var(--fb-warning-text)',
    };
  }
  if (!hasExplicitGoal) {
    return {
      label: 'Logged Day',
      bg: 'var(--fb-primary-soft)',
      border: 'var(--fb-primary)',
      color: 'var(--fb-primary)',
    };
  }
  if (cell.isInTargetBand || cell.statusDetails.status === 'HIT_MOST') {
    return {
      label: 'On Target (±10%)',
      bg: 'var(--fb-success-bg)',
      border: 'var(--fb-success-border)',
      color: 'var(--fb-success-text)',
    };
  }
  if (cell.statusDetails.status === 'PARTIAL') {
    return {
      label: 'Partial Adherence',
      bg: 'var(--fb-warning-bg)',
      border: 'var(--fb-warning-border)',
      color: 'var(--fb-warning-text)',
    };
  }
  return {
    label: 'Off Target',
    bg: 'var(--fb-danger-bg)',
    border: 'var(--fb-danger-border)',
    color: 'var(--fb-danger-text)',
  };
}

export const NutritionHistoryPage: React.FC<NutritionHistoryPageProps> = ({
  profile,
  onBackToAnalysis,
  onEditDayMeals,
}) => {
  const { now: currentDate, todayKey } = useClock();

  const [viewMonthDate, setViewMonthDate] = useState<Date>(
    () => new Date(currentDate.getFullYear(), currentDate.getMonth(), 1)
  );
  const [analytics, setAnalytics] = useState<MonthlyNutritionAnalytics | null>(null);
  const [latestLoggedDate, setLatestLoggedDate] = useState<string | null>(null);
  const [selectedDateStr, setSelectedDateStr] = useState<string | null>(null);
  const [expandedMealIds, setExpandedMealIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);

  const year = viewMonthDate.getFullYear();
  const month = viewMonthDate.getMonth();
  const isCurrentOrFutureMonth =
    year > currentDate.getFullYear() ||
    (year === currentDate.getFullYear() && month >= currentDate.getMonth());

  const loadMonthData = useCallback(async () => {
    if (!profile?.id) return;
    setLoading(true);
    try {
      const endOfTodayMonth = formatDateKey(
        new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0)
      );
      const [monthly, latestDate] = await Promise.all([
        fetchMonthlyNutritionAnalytics(profile.id, year, month, profile, todayKey),
        findLatestLoggedNutritionDate(profile.id, endOfTodayMonth),
      ]);
      setAnalytics(monthly);
      setLatestLoggedDate(latestDate);
    } catch (err) {
      console.error('Error loading monthly nutrition workspace:', err);
    } finally {
      setLoading(false);
    }
  }, [profile, year, month, todayKey, currentDate]);

  useEffect(() => {
    loadMonthData();
  }, [loadMonthData]);

  useEffect(() => {
    const handler = () => loadMonthData();
    window.addEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handler);
    window.addEventListener(REALTIME_EVENTS.WALKING_UPDATED, handler);
    return () => {
      window.removeEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handler);
      window.removeEventListener(REALTIME_EVENTS.WALKING_UPDATED, handler);
    };
  }, [loadMonthData]);

  // Select default day when month analytics finish loading
  useEffect(() => {
    if (!analytics || analytics.days.length === 0) return;
    const stillExists = analytics.days.some((d) => d.dateStr === selectedDateStr);
    if (!stillExists) {
      const latestLoggedInMonth = [...analytics.days].reverse().find((d) => d.log !== null);
      const todayInMonth = analytics.days.find((d) => d.dateStr === todayKey);
      setSelectedDateStr((latestLoggedInMonth || todayInMonth || analytics.days[0]).dateStr);
    }
  }, [analytics, selectedDateStr, todayKey]);

  const selectedCell = useMemo(() => {
    if (!analytics || analytics.days.length === 0) return null;
    return (
      analytics.days.find((d) => d.dateStr === selectedDateStr) ||
      [...analytics.days].reverse().find((d) => d.log !== null) ||
      analytics.days[0]
    );
  }, [analytics, selectedDateStr]);

  const selectedIdx = useMemo(() => {
    if (!analytics || !selectedCell) return -1;
    return analytics.days.findIndex((d) => d.dateStr === selectedCell.dateStr);
  }, [analytics, selectedCell]);

  const chartDays: StackedMacroBarDay[] = useMemo(() => {
    if (!analytics) return [];
    return analytics.days.map((d) => ({
      dateStr: d.dateStr,
      shortLabel: String(d.dayNumber),
      fullLabel: d.date.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }),
      segments: d.segments,
      targetCalories: d.targets.calories,
      statusColor: d.statusDetails.color,
      loggingStatus: getEffectiveMealDayStatus(d.log),
      isLogged: isLoggedNutritionDay(d.log),
      isToday: d.dateStr === todayKey,
      isFuture: d.isFuture,
      walkingSteps: d.walkingLog?.steps || 0,
      walkingCalories: d.walkingCalories,
    }));
  }, [analytics, todayKey]);

  const monthTitle = viewMonthDate.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  const canJumpToLatestMonth = useMemo(() => {
    if (loading || !analytics || analytics.loggedDaysCount > 0 || !latestLoggedDate) return false;
    return !latestLoggedDate.startsWith(`${year}-${String(month + 1).padStart(2, '0')}`);
  }, [loading, analytics, latestLoggedDate, year, month]);

  const handleJumpToLatestMonth = () => {
    if (!latestLoggedDate) return;
    const [y, m] = latestLoggedDate.split('-').map(Number);
    setViewMonthDate(new Date(y, (m || 1) - 1, 1));
    setSelectedDateStr(latestLoggedDate);
  };

  const baselineLabel = analytics
    ? analytics.targetBaseline.isLoggedAvgFallback
      ? analytics.avgCalories > 0
        ? `Logged Avg ${analytics.avgCalories.toLocaleString()} kcal`
        : 'No Goal Set'
      : `Goal ${analytics.targetBaseline.calories.toLocaleString()} kcal`
    : '';

  const inspectorBadge = selectedCell
    ? getInspectorStatusBadge(selectedCell, !(analytics?.targetBaseline.isLoggedAvgFallback ?? false))
    : null;

  const toggleMealExpand = (mealId: string) => {
    setExpandedMealIds((prev) => ({ ...prev, [mealId]: !prev[mealId] }));
  };

  return (
    <div className="fb-history-page">
      {/* Top Bar */}
      <div className="fb-workspace-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            type="button"
            className="fb-ghost-pill-btn"
            onClick={onBackToAnalysis}
          >
            <ChevronLeftIcon size={15} />
            <span>Back to Analysis</span>
          </button>

          <div>
            <p className="fb-analysis-eyebrow">Nutrition History</p>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: 'var(--fb-text)' }}>
              {monthTitle}
            </h1>
          </div>
        </div>

        <div className="fb-week-switcher">
          <button
            type="button"
            className="fb-week-nav-btn"
            onClick={() => setViewMonthDate(new Date(year, month - 1, 1))}
            aria-label="Previous month"
          >
            <ChevronLeftIcon size={15} />
          </button>
          <span className="fb-week-label">{monthTitle}</span>
          <button
            type="button"
            className="fb-week-nav-btn"
            onClick={() => setViewMonthDate(new Date(year, month + 1, 1))}
            disabled={isCurrentOrFutureMonth}
            aria-label="Next month"
          >
            <ChevronRightIcon size={15} />
          </button>
        </div>
      </div>

      {/* Empty Month Quick Jump */}
      {canJumpToLatestMonth && latestLoggedDate && (
        <div className="fb-jump-banner">
          <span>
            No meals were logged in {monthTitle} (0-kcal placeholder days are hidden).
          </span>
          <button
            type="button"
            className="fb-jump-action-btn"
            onClick={handleJumpToLatestMonth}
          >
            <span>
              Jump to latest logged month (
              {new Date(
                Number(latestLoggedDate.slice(0, 4)),
                Number(latestLoggedDate.slice(5, 7)) - 1,
                1
              ).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
              )
            </span>
            <ArrowRightIcon size={13} />
          </button>
        </div>
      )}

      {/* Monthly KPI Ribbon */}
      {analytics && (
        <div className="fb-kpi-strip" style={{ marginBottom: 18 }}>
          <div className="fb-kpi-tile">
            <div className="fb-kpi-label">Days Logged</div>
            <div className="fb-kpi-value">
              {analytics.loggedDaysCount} / {analytics.totalDaysInMonth}
            </div>
            <div className="fb-kpi-sub">Non-zero meal logs only</div>
          </div>

          <div className="fb-kpi-tile">
            <div className="fb-kpi-label">Within ±10% Band</div>
            <div className="fb-kpi-value">
              {analytics.loggedDaysCount > 0 ? `${analytics.daysInTargetBand} days` : '—'}
            </div>
            <div className="fb-kpi-sub">
              {analytics.targetBaseline.isLoggedAvgFallback
                ? 'vs. Logged Avg Baseline'
                : `vs. ${analytics.targetBaseline.calories.toLocaleString()} kcal goal`}
            </div>
          </div>

          <div className="fb-kpi-tile">
            <div className="fb-kpi-label">Monthly Avg Macros</div>
            <div className="fb-kpi-value">
              {analytics.loggedDaysCount > 0 ? `${analytics.avgCalories.toLocaleString()} kcal` : '—'}
            </div>
            <div className="fb-kpi-sub">
              {analytics.loggedDaysCount > 0
                ? `${analytics.avgProtein}P (${analytics.proteinPctOfKcal}%) · ${analytics.avgCarbs}C · ${analytics.avgFat}F`
                : 'No logged intake'}
            </div>
          </div>

          <div className="fb-kpi-tile">
            <div className="fb-kpi-label">Walking Burn &amp; Net</div>
            <div className="fb-kpi-value">
              {analytics.totalWalkingCalories > 0
                ? `−${analytics.totalWalkingCalories.toLocaleString()} kcal`
                : '0 kcal'}
            </div>
            <div className="fb-kpi-sub">
              {analytics.totalWalkingSteps > 0
                ? `${analytics.totalWalkingSteps.toLocaleString()} steps${
                    analytics.avgNetCalories !== null ? ` · Avg Net ${analytics.avgNetCalories.toLocaleString()}` : ''
                  }`
                : 'No walking logged'}
            </div>
          </div>
        </div>
      )}

      {/* 2-Pane Workspace */}
      {loading && !analytics ? (
        <div
          className="fb-analysis-card"
          style={{ textAlign: 'center', padding: '56px 24px', color: 'var(--fb-text-muted)' }}
        >
          Loading monthly nutrition history…
        </div>
      ) : analytics ? (
        <div className="fb-macro-workspace-grid">
          {/* LEFT PANE: Calendar + 30-Day Stacked Macro Trend Strip */}
          <div className="fb-workspace-left">
            <NutritionMonthCalendar
              year={year}
              month={month}
              days={analytics.days}
              selectedDateStr={selectedCell?.dateStr || null}
              todayDateStr={todayKey}
              onSelectDate={(dateStr) => setSelectedDateStr(dateStr)}
              onPrevMonth={() => setViewMonthDate(new Date(year, month - 1, 1))}
              onNextMonth={() => setViewMonthDate(new Date(year, month + 1, 1))}
              isNextMonthDisabled={isCurrentOrFutureMonth}
            />

            <div className="fb-analysis-card">
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  marginBottom: 12,
                }}
              >
                <div>
                  <p className="fb-analysis-eyebrow">30-Day Distribution</p>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--fb-text)' }}>
                    Daily Stacked Calories
                  </h3>
                </div>
                <div className="fb-macro-ribbon-legend">
                  <span className="fb-dot-legend">
                    <span className="fb-dot" style={{ background: 'var(--fb-macro-protein)' }} />
                    Protein
                  </span>
                  <span className="fb-dot-legend">
                    <span className="fb-dot" style={{ background: 'var(--fb-macro-carbs)' }} />
                    Carbs
                  </span>
                  <span className="fb-dot-legend">
                    <span className="fb-dot" style={{ background: 'var(--fb-macro-fat)' }} />
                    Fat
                  </span>
                </div>
              </div>

              <StackedMacroBarChart
                days={chartDays}
                baselineCalories={analytics.targetBaseline.calories}
                baselineLabel={baselineLabel}
                selectedDateStr={selectedCell?.dateStr || null}
                onSelectDate={(dateStr) => setSelectedDateStr(dateStr)}
                compact
              />
            </div>
          </div>

          {/* RIGHT PANE: Inline Day Inspector (Zero Modals) */}
          <aside className="fb-workspace-inspector" aria-label="Selected day nutrition inspector">
            {selectedCell ? (
              <>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: 10,
                    marginBottom: 14,
                  }}
                >
                  <div>
                    <p className="fb-analysis-eyebrow">Day Inspector</p>
                    <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                      {selectedCell.date.toLocaleDateString('en-US', {
                        weekday: 'long',
                        month: 'short',
                        day: 'numeric',
                      })}
                    </h3>
                  </div>

                  <div className="fb-week-switcher">
                    <button
                      type="button"
                      className="fb-week-nav-btn"
                      disabled={selectedIdx <= 0}
                      onClick={() => {
                        if (selectedIdx > 0) setSelectedDateStr(analytics.days[selectedIdx - 1].dateStr);
                      }}
                      aria-label="Previous day"
                    >
                      <ChevronLeftIcon size={14} />
                    </button>
                    <button
                      type="button"
                      className="fb-week-nav-btn"
                      disabled={selectedIdx < 0 || selectedIdx >= analytics.days.length - 1}
                      onClick={() => {
                        if (selectedIdx >= 0 && selectedIdx < analytics.days.length - 1) {
                          setSelectedDateStr(analytics.days[selectedIdx + 1].dateStr);
                        }
                      }}
                      aria-label="Next day"
                    >
                      <ChevronRightIcon size={14} />
                    </button>
                  </div>
                </div>

                {inspectorBadge && (
                  <div style={{ marginBottom: 14 }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        padding: '4px 10px',
                        borderRadius: 999,
                        fontSize: 11.5,
                        fontWeight: 700,
                        background: inspectorBadge.bg,
                        border: `1px solid ${inspectorBadge.border}`,
                        color: inspectorBadge.color,
                      }}
                    >
                      {inspectorBadge.label}
                    </span>
                  </div>
                )}

                {/* Day Calorie & Macro Breakdown */}
                {selectedCell.log ? (
                  <div
                    style={{
                      background: 'var(--fb-surface-2)',
                      border: '1px solid var(--fb-border)',
                      borderRadius: 14,
                      padding: 14,
                      marginBottom: 14,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'baseline',
                        justifyContent: 'space-between',
                        marginBottom: 10,
                      }}
                    >
                      <span style={{ fontSize: 22, fontWeight: 800, color: 'var(--fb-text)', fontVariantNumeric: 'tabular-nums' }}>
                        {selectedCell.segments.totalKcal.toLocaleString()} kcal
                      </span>
                      {selectedCell.targets.calories > 0 && (
                        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>
                          Target {selectedCell.targets.calories.toLocaleString()} kcal
                        </span>
                      )}
                    </div>

                    {/* Macro Progress Bars */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {[
                        {
                          label: 'Protein',
                          actual: selectedCell.segments.proteinGrams,
                          target: selectedCell.targets.protein,
                          pctShare: selectedCell.segments.proteinSharePct,
                          color: 'var(--fb-macro-protein)',
                        },
                        {
                          label: 'Carbs',
                          actual: selectedCell.segments.carbsGrams,
                          target: selectedCell.targets.carbs,
                          pctShare: selectedCell.segments.carbsSharePct,
                          color: 'var(--fb-macro-carbs)',
                        },
                        {
                          label: 'Fat',
                          actual: selectedCell.segments.fatGrams,
                          target: selectedCell.targets.fat,
                          pctShare: selectedCell.segments.fatSharePct,
                          color: 'var(--fb-macro-fat)',
                        },
                      ].map((row) => {
                        const pct =
                          row.target > 0
                            ? Math.min(100, Math.round((row.actual / row.target) * 100))
                            : row.pctShare;
                        return (
                          <div key={row.label} style={{ fontVariantNumeric: 'tabular-nums' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                              <span style={{ fontWeight: 700, color: 'var(--fb-text)' }}>
                                {row.label} · {row.pctShare}%
                              </span>
                              <span style={{ fontWeight: 700, color: 'var(--fb-text-secondary)' }}>
                                {row.actual}g
                                {row.target > 0 ? ` / ${row.target}g` : ''}
                              </span>
                            </div>
                            <div className="fb-progress-track">
                              <div
                                className="fb-progress-fill"
                                style={{ width: `${pct}%`, background: row.color }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div
                    style={{
                      background: 'var(--fb-surface-2)',
                      border: '1px dashed var(--fb-border)',
                      borderRadius: 14,
                      padding: '16px 14px',
                      textAlign: 'center',
                      color: 'var(--fb-text-muted)',
                      fontSize: 12.5,
                      marginBottom: 14,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      alignItems: 'center',
                    }}
                  >
                    <span>
                      {selectedCell.statusDetails.status === 'UNABLE_TO_LOG'
                        ? 'Marked Unable to log — excluded from averages.'
                        : selectedCell.statusDetails.status === 'FASTED'
                        ? 'Declared Fasted (0 kcal) — included in averages.'
                        : 'No meals recorded on this date.'}
                    </span>
                    {!selectedCell.isFuture && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>
                        {(['unable_to_log', 'fasted'] as NutritionLoggingStatus[]).map((st) => {
                          const cur = getEffectiveMealDayStatus(selectedCell.log);
                          const active = cur === st;
                          const next: NutritionLoggingStatus = active ? 'unlogged' : st;
                          return (
                            <button
                              key={st}
                              type="button"
                              onClick={async () => {
                                await setNutritionDayLoggingStatus(profile.id, selectedCell.dateStr, next);
                                await loadMonthData();
                              }}
                              style={{
                                border: `1px solid ${active ? 'var(--fb-accent)' : 'var(--fb-border)'}`,
                                background: active ? 'var(--fb-accent-soft)' : 'var(--fb-surface)',
                                color: active ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)',
                                fontSize: 11.5,
                                fontWeight: 700,
                                padding: '5px 10px',
                                borderRadius: 999,
                                cursor: 'pointer',
                              }}
                            >
                              {st === 'unable_to_log'
                                ? active
                                  ? '✓ Unable to log'
                                  : 'Mark Unable to log'
                                : active
                                ? '✓ Fasted'
                                : 'Mark Fasted'}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {selectedCell.log && isLoggedNutritionDay(selectedCell.log) && !selectedCell.isFuture && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
                    <button
                      type="button"
                      onClick={async () => {
                        const cur = getEffectiveMealDayStatus(selectedCell.log);
                        await setNutritionDayLoggingStatus(
                          profile.id,
                          selectedCell.dateStr,
                          cur === 'partial' ? 'logged' : 'partial'
                        );
                        await loadMonthData();
                      }}
                      style={{
                        border: `1px solid ${
                          getEffectiveMealDayStatus(selectedCell.log) === 'partial'
                            ? 'var(--fb-warning-border)'
                            : 'var(--fb-border)'
                        }`,
                        background:
                          getEffectiveMealDayStatus(selectedCell.log) === 'partial'
                            ? 'var(--fb-warning-bg)'
                            : 'var(--fb-surface-2)',
                        color:
                          getEffectiveMealDayStatus(selectedCell.log) === 'partial'
                            ? 'var(--fb-warning-text)'
                            : 'var(--fb-text-secondary)',
                        fontSize: 11.5,
                        fontWeight: 700,
                        padding: '5px 10px',
                        borderRadius: 999,
                        cursor: 'pointer',
                      }}
                    >
                      {getEffectiveMealDayStatus(selectedCell.log) === 'partial'
                        ? '✓ Partial log (excl. from avg)'
                        : 'Mark as partial'}
                    </button>
                  </div>
                )}

                {/* Walking & Net Calorie Balance */}
                {selectedCell.walkingLog && (selectedCell.walkingLog.steps > 0 || selectedCell.walkingCalories > 0) && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      background: 'var(--fb-surface-2)',
                      border: '1px solid var(--fb-border)',
                      borderRadius: 12,
                      padding: '10px 12px',
                      marginBottom: 16,
                      fontSize: 12.5,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <FootprintsIcon size={15} style={{ color: 'var(--fb-primary)' }} />
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--fb-text)' }}>
                          {selectedCell.walkingLog.steps.toLocaleString()} steps (
                          {Number(selectedCell.walkingLog.distance_km).toFixed(1)} km)
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>
                          Walking burn −{selectedCell.walkingCalories} kcal
                        </div>
                      </div>
                    </div>

                    {selectedCell.netCalories !== null && (
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--fb-text-muted)', textTransform: 'uppercase' }}>
                          Net
                        </div>
                        <div style={{ fontWeight: 800, color: 'var(--fb-primary)' }}>
                          {selectedCell.netCalories.toLocaleString()} kcal
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Logged Meal Entries List */}
                <div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginBottom: 10,
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12.5,
                        fontWeight: 800,
                        color: 'var(--fb-text)',
                      }}
                    >
                      <UtensilsIcon size={14} style={{ color: 'var(--fb-primary)' }} />
                      <span>Meals ({selectedCell.mealEntries.length})</span>
                    </span>
                    {onEditDayMeals && !selectedCell.isFuture && (
                      <button
                        type="button"
                        onClick={() => onEditDayMeals(selectedCell.dateStr)}
                        style={{
                          border: '1px solid var(--fb-accent-soft-border)',
                          background: 'var(--fb-accent-soft)',
                          color: 'var(--fb-accent-text)',
                          fontSize: 11.5,
                          fontWeight: 700,
                          padding: '5px 10px',
                          borderRadius: 999,
                          cursor: 'pointer',
                        }}
                      >
                        + Add / Edit Meals →
                      </button>
                    )}
                  </div>

                  {selectedCell.mealEntries.length > 0 ? (
                    <div className="fb-meal-list">
                      {selectedCell.mealEntries.map((meal) => {
                        const isExpanded = Boolean(expandedMealIds[meal.id]);
                        const items = Array.isArray(meal.parsed_breakdown) ? meal.parsed_breakdown : [];
                        return (
                          <div key={meal.id} className="fb-meal-item">
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'flex-start',
                                gap: 8,
                                marginBottom: 6,
                              }}
                            >
                              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-text)', lineHeight: 1.35 }}>
                                {meal.raw_text || 'Logged Meal'}
                              </div>
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 600,
                                  color: 'var(--fb-text-muted)',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {formatMealTime(meal.created_at)}
                              </span>
                            </div>

                            <div className="fb-readout-macros" style={{ justifyContent: 'space-between' }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                <span className="fb-macro-chip">{Math.round(meal.calories)} kcal</span>
                                <span className="fb-macro-chip">
                                  <span className="fb-dot" style={{ background: 'var(--fb-macro-protein)' }} />
                                  {Math.round(meal.protein)}g P
                                </span>
                                <span className="fb-macro-chip">
                                  <span className="fb-dot" style={{ background: 'var(--fb-macro-carbs)' }} />
                                  {Math.round(meal.carbs)}g C
                                </span>
                                <span className="fb-macro-chip">
                                  <span className="fb-dot" style={{ background: 'var(--fb-macro-fat)' }} />
                                  {Math.round(meal.fat)}g F
                                </span>
                              </div>

                              {items.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => toggleMealExpand(meal.id)}
                                  style={{
                                    border: 'none',
                                    background: 'transparent',
                                    color: 'var(--fb-primary)',
                                    fontSize: 11.5,
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    padding: '2px 4px',
                                  }}
                                >
                                  {isExpanded ? 'Hide items' : `${items.length} items`}
                                </button>
                              )}
                            </div>

                            {isExpanded && items.length > 0 && (
                              <div
                                style={{
                                  marginTop: 8,
                                  paddingTop: 8,
                                  borderTop: '1px solid var(--fb-border)',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: 4,
                                }}
                              >
                                {items.map((item, idx) => (
                                  <div
                                    key={item.id || `${meal.id}-item-${idx}`}
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      gap: 8,
                                      fontSize: 11.5,
                                      color: 'var(--fb-text-secondary)',
                                      fontVariantNumeric: 'tabular-nums',
                                    }}
                                  >
                                    <span>
                                      {item.name}
                                      {item.quantity ? ` (${item.quantity})` : ''}
                                    </span>
                                    <span style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                                      {Math.round(item.calories)} kcal · {Math.round(item.protein)}P
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div style={{ fontSize: 12, color: 'var(--fb-text-muted)' }}>
                      {selectedCell.log
                        ? 'Summary totals recorded without itemized meal entries.'
                        : 'Select any highlighted date on the calendar or bar strip to inspect meal details.'}
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </aside>
        </div>
      ) : null}
    </div>
  );
};
