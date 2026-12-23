import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { DailyWalkingLog, NutritionLog, Profile } from '../../types/database.types';
import {
  calculateWeeklyAverages,
  classifyNutritionDayStatus,
  computeStackedMacroSegments,
  fetchNutritionLogsRange,
  findLatestLoggedNutritionDate,
  formatDateKey,
  getEffectiveMealDayStatus,
  getUserNutritionTargets,
  getWeekBoundaries,
  isLoggedNutritionDay,
} from '../../services/nutritionHistoryService';
import { fetchDailyWalkingLogsRange } from '../../services/walkingService';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { useClock } from '../../hooks/useClock';
import { WorkoutAnalysisSection } from './WorkoutAnalysisSection';
import { StackedMacroBarChart, StackedMacroBarDay } from './analysis/StackedMacroBarChart';
import {
  ArrowRightIcon,
  CalendarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FootprintsIcon,
} from './icons/HabitsIcons';
import './analysis/macroAnalysis.css';

interface NutritionAnalysisSectionProps {
  profile: Profile;
  onViewMoreHistory: () => void;
  onViewWorkoutProgress: () => void;
  onViewWorkoutHistory: () => void;
  onStartExtraWorkout: () => void;
}

function addDays(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta);
}

function parseDateKey(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function formatWeekRangeLabel(monday: Date, sunday: Date, isCurrentWeek: boolean): string {
  if (isCurrentWeek) return 'This Week';
  const m1 = monday.toLocaleDateString('en-US', { month: 'short' });
  const m2 = sunday.toLocaleDateString('en-US', { month: 'short' });
  return m1 === m2
    ? `${m1} ${monday.getDate()} – ${sunday.getDate()}`
    : `${m1} ${monday.getDate()} – ${m2} ${sunday.getDate()}`;
}

export const NutritionAnalysisSection: React.FC<NutritionAnalysisSectionProps> = ({
  profile,
  onViewMoreHistory,
  onViewWorkoutProgress,
  onViewWorkoutHistory,
  onStartExtraWorkout,
}) => {
  const { now: currentDate, todayKey } = useClock();

  const [weekRefDate, setWeekRefDate] = useState<Date>(() => new Date(currentDate));
  const [nutritionMap, setNutritionMap] = useState<Record<string, NutritionLog>>({});
  const [walkingMap, setWalkingMap] = useState<Record<string, DailyWalkingLog>>({});
  const [latestLoggedDate, setLatestLoggedDate] = useState<string | null>(null);
  const [selectedDateStr, setSelectedDateStr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const currentWeekBounds = useMemo(() => getWeekBoundaries(currentDate), [currentDate]);
  const weekBounds = useMemo(() => getWeekBoundaries(weekRefDate), [weekRefDate]);

  const currentWeekMondayStr = formatDateKey(currentWeekBounds.monday);
  const weekMondayStr = formatDateKey(weekBounds.monday);
  const weekSundayStr = formatDateKey(weekBounds.sunday);
  const isCurrentWeek = weekMondayStr === currentWeekMondayStr;

  const loadWeekData = useCallback(async () => {
    if (!profile?.id) return;
    setLoading(true);
    try {
      const [logs, walkLogs, latestDate] = await Promise.all([
        fetchNutritionLogsRange(profile.id, weekMondayStr, weekSundayStr, false),
        fetchDailyWalkingLogsRange(profile.id, weekMondayStr, weekSundayStr),
        findLatestLoggedNutritionDate(profile.id, formatDateKey(currentWeekBounds.sunday)),
      ]);
      setNutritionMap(logs);
      setWalkingMap(walkLogs);
      setLatestLoggedDate(latestDate);
    } catch (err) {
      console.error('Error loading macro week logs:', err);
    } finally {
      setLoading(false);
    }
  }, [profile?.id, weekMondayStr, weekSundayStr, currentWeekBounds.sunday]);

  useEffect(() => {
    loadWeekData();
  }, [loadWeekData]);

  useEffect(() => {
    const handler = () => loadWeekData();
    window.addEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handler);
    window.addEventListener(REALTIME_EVENTS.WALKING_UPDATED, handler);
    return () => {
      window.removeEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handler);
      window.removeEventListener(REALTIME_EVENTS.WALKING_UPDATED, handler);
    };
  }, [loadWeekData]);

  // Build normalized 7-day models (honest status preserved; 0-kcal shell rows excluded)
  const dayModels = useMemo(() => {
    return weekBounds.days.map((d) => {
      const dateStr = formatDateKey(d);
      const rawLog = nutritionMap[dateStr] || null;
      const effStatus = getEffectiveMealDayStatus(rawLog);
      const validLog = isLoggedNutritionDay(rawLog) ? rawLog : null;
      const walkLog = walkingMap[dateStr] || null;
      const dayTargets = getUserNutritionTargets(profile, dateStr);
      const statusDetails = classifyNutritionDayStatus(rawLog, dayTargets);
      const segments = computeStackedMacroSegments(validLog);

      return {
        date: d,
        dateStr,
        shortLabel: d.toLocaleDateString('en-US', { weekday: 'short' }),
        fullLabel: d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }),
        log: validLog,
        rawLog,
        loggingStatus: effStatus,
        walkLog,
        targets: dayTargets,
        statusDetails,
        segments,
        isLogged: Boolean(validLog),
        isToday: dateStr === todayKey,
        isFuture: dateStr > todayKey,
        walkingSteps: walkLog ? Number(walkLog.steps) || 0 : 0,
        walkingCalories: walkLog ? Number(walkLog.calories_burned) || 0 : 0,
      };
    });
  }, [weekBounds.days, nutritionMap, walkingMap, profile, todayKey]);

  // Keep selectedDateStr sensible for the active week
  useEffect(() => {
    const inWeek = dayModels.some((d) => d.dateStr === selectedDateStr);
    if (!inWeek) {
      const latestInWeek = [...dayModels].reverse().find((d) => d.isLogged);
      const todayInWeek = dayModels.find((d) => d.isToday);
      setSelectedDateStr((latestInWeek || todayInWeek || dayModels[0])?.dateStr || null);
    }
  }, [dayModels, selectedDateStr]);

  const weeklyTargets = useMemo(() => {
    const n = dayModels.length || 1;
    return {
      calories: Math.round(dayModels.reduce((s, d) => s + d.targets.calories, 0) / n),
      protein: Math.round(dayModels.reduce((s, d) => s + d.targets.protein, 0) / n),
      carbs: Math.round(dayModels.reduce((s, d) => s + d.targets.carbs, 0) / n),
      fat: Math.round(dayModels.reduce((s, d) => s + d.targets.fat, 0) / n),
    };
  }, [dayModels]);

  const avgs = useMemo(
    () =>
      calculateWeeklyAverages(
        dayModels.map((d) => d.rawLog),
        weeklyTargets
      ),
    [dayModels, weeklyTargets]
  );

  // Determine honest baseline (Goal vs Logged Avg Baseline when user has no target set)
  const hasExplicitGoal = weeklyTargets.calories > 0;
  const baselineCalories = hasExplicitGoal ? weeklyTargets.calories : avgs.avgCalories;
  const baselineLabel = hasExplicitGoal
    ? `Goal ${weeklyTargets.calories.toLocaleString()} kcal`
    : avgs.hasLogs
    ? `Logged Avg ${avgs.avgCalories.toLocaleString()} kcal`
    : 'No Goal Set';

  // Macro % split of calories over the week
  const macroShares = useMemo(() => {
    const pKcal = avgs.avgProtein * 4;
    const cKcal = avgs.avgCarbs * 4;
    const fKcal = avgs.avgFat * 9;
    const total = pKcal + cKcal + fKcal;
    if (total <= 0) return { p: 0, c: 0, f: 0 };
    const p = Math.round((pKcal / total) * 100);
    const c = Math.round((cKcal / total) * 100);
    const f = Math.max(0, 100 - p - c);
    return { p, c, f };
  }, [avgs]);

  // Walking totals for the week
  const walkingSummary = useMemo(() => {
    let totalBurn = 0;
    let totalSteps = 0;
    let loggedDaysWithWalk = 0;
    let netSumOnNutritionDays = 0;

    dayModels.forEach((d) => {
      if (d.walkingCalories > 0 || d.walkingSteps > 0) {
        totalBurn += d.walkingCalories;
        totalSteps += d.walkingSteps;
      }
      if (d.isLogged) {
        netSumOnNutritionDays += d.segments.totalKcal - d.walkingCalories;
        if (d.walkingCalories > 0) loggedDaysWithWalk += 1;
      }
    });

    const avgNet = avgs.loggedCount > 0 ? Math.round(netSumOnNutritionDays / avgs.loggedCount) : null;
    return { totalBurn, totalSteps, loggedDaysWithWalk, avgNet };
  }, [dayModels, avgs.loggedCount]);

  const chartDays: StackedMacroBarDay[] = useMemo(
    () =>
      dayModels.map((d) => ({
        dateStr: d.dateStr,
        shortLabel: d.shortLabel,
        fullLabel: d.fullLabel,
        segments: d.segments,
        targetCalories: d.targets.calories,
        statusColor: d.statusDetails.color,
        loggingStatus: d.loggingStatus,
        isLogged: d.isLogged,
        isToday: d.isToday,
        isFuture: d.isFuture,
        walkingSteps: d.walkingSteps,
        walkingCalories: d.walkingCalories,
      })),
    [dayModels]
  );

  const canJumpToLatest =
    !loading &&
    !avgs.hasLogs &&
    latestLoggedDate !== null &&
    (latestLoggedDate < weekMondayStr || latestLoggedDate > weekSundayStr);

  const handleJumpToLatest = () => {
    if (!latestLoggedDate) return;
    setWeekRefDate(parseDateKey(latestLoggedDate));
    setSelectedDateStr(latestLoggedDate);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <section className="fb-analysis-card" aria-label="Macro Logs weekly analysis">
        {/* Header Row */}
        <div className="fb-analysis-header">
          <div>
            <p className="fb-analysis-eyebrow">Nutrition Logs</p>
            <h3 className="fb-analysis-title">Macro Logs</h3>
          </div>

          <div className="fb-analysis-controls">
            <div className="fb-week-switcher" role="group" aria-label="Week selector">
              <button
                type="button"
                className="fb-week-nav-btn"
                onClick={() => setWeekRefDate((prev) => addDays(prev, -7))}
                aria-label="Previous week"
              >
                <ChevronLeftIcon size={15} />
              </button>
              <span className="fb-week-label">
                {formatWeekRangeLabel(weekBounds.monday, weekBounds.sunday, isCurrentWeek)}
              </span>
              <button
                type="button"
                className="fb-week-nav-btn"
                onClick={() => setWeekRefDate((prev) => addDays(prev, 7))}
                disabled={isCurrentWeek}
                aria-label="Next week"
              >
                <ChevronRightIcon size={15} />
              </button>
            </div>

            <button
              type="button"
              className="fb-ghost-pill-btn"
              onClick={onViewMoreHistory}
            >
              <CalendarIcon size={14} />
              <span>Monthly History</span>
            </button>
          </div>
        </div>

        {/* Empty Week Helper Banner */}
        {!loading && !avgs.hasLogs && (
          <div className="fb-jump-banner">
            <span>
              No meals logged during {formatWeekRangeLabel(weekBounds.monday, weekBounds.sunday, isCurrentWeek)}.
              Placeholder 0-kcal days are excluded from averages.
            </span>
            {canJumpToLatest && latestLoggedDate && (
              <button
                type="button"
                className="fb-jump-action-btn"
                onClick={handleJumpToLatest}
              >
                <span>
                  Jump to latest logged week (
                  {parseDateKey(latestLoggedDate).toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                  })}
                  )
                </span>
                <ArrowRightIcon size={13} />
              </button>
            )}
          </div>
        )}

        {/* 4-KPI Summary Strip */}
        <div className="fb-kpi-strip">
          <div className="fb-kpi-tile">
            <div className="fb-kpi-label">Avg Daily Intake</div>
            <div className="fb-kpi-value">
              {avgs.hasLogs ? `${avgs.avgCalories.toLocaleString()} kcal` : '—'}
            </div>
            <div className="fb-kpi-sub">
              {!avgs.hasLogs
                ? hasExplicitGoal
                  ? `Goal ${weeklyTargets.calories.toLocaleString()} kcal`
                  : 'No logged days'
                : hasExplicitGoal
                ? `${avgs.calPercent}% of ${weeklyTargets.calories.toLocaleString()} goal`
                : 'Logged Avg Baseline'}
            </div>
          </div>

          <div className="fb-kpi-tile">
            <div className="fb-kpi-label">Avg Protein</div>
            <div className="fb-kpi-value" style={{ color: avgs.hasLogs ? 'var(--fb-macro-protein)' : 'var(--fb-text)' }}>
              {avgs.hasLogs ? `${avgs.avgProtein} g` : '—'}
            </div>
            <div className="fb-kpi-sub">
              {avgs.hasLogs
                ? weeklyTargets.protein > 0
                  ? `${avgs.proteinPercent}% of ${weeklyTargets.protein} g target`
                  : `${macroShares.p}% of intake energy`
                : '0 g target avg'}
            </div>
          </div>

          <div className="fb-kpi-tile">
            <div className="fb-kpi-label">Carbs &amp; Fat Avg</div>
            <div className="fb-kpi-value">
              {avgs.hasLogs ? `${avgs.avgCarbs}g / ${avgs.avgFat}g` : '—'}
            </div>
            <div className="fb-kpi-sub">
              {avgs.hasLogs
                ? `${macroShares.c}% Carbs · ${macroShares.f}% Fat`
                : 'Unlogged week'}
            </div>
          </div>

          <div className="fb-kpi-tile">
            <div className="fb-kpi-label">Consistency &amp; Burn</div>
            <div className="fb-kpi-value">{avgs.loggedCount} / 7 days</div>
            <div className="fb-kpi-sub" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {walkingSummary.totalBurn > 0 ? (
                <>
                  <FootprintsIcon size={12} style={{ color: 'var(--fb-primary)', flexShrink: 0 }} />
                  <span>
                    −{walkingSummary.totalBurn.toLocaleString()} kcal walk
                    {walkingSummary.avgNet !== null ? ` · Net ${walkingSummary.avgNet.toLocaleString()}` : ''}
                  </span>
                </>
              ) : (
                <span>Strictly non-zero logs</span>
              )}
            </div>
          </div>
        </div>

        {/* Energy Distribution Split Ribbon */}
        {avgs.hasLogs && (
          <div className="fb-macro-ribbon">
            <div className="fb-macro-ribbon-bar" aria-label="Calorie share by macronutrient">
              <div style={{ width: `${macroShares.p}%`, background: 'var(--fb-macro-protein)' }} />
              <div style={{ width: `${macroShares.c}%`, background: 'var(--fb-macro-carbs)' }} />
              <div style={{ width: `${macroShares.f}%`, background: 'var(--fb-macro-fat)' }} />
            </div>
            <div className="fb-macro-ribbon-legend">
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: 'var(--fb-macro-protein)' }} />
                Protein {macroShares.p}%
              </span>
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: 'var(--fb-macro-carbs)' }} />
                Carbs {macroShares.c}%
              </span>
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: 'var(--fb-macro-fat)' }} />
                Fat {macroShares.f}%
              </span>
            </div>
          </div>
        )}

        {/* 7-Day Stacked Macro Bar Chart + Interactive Readout */}
        {loading ? (
          <div
            style={{
              height: 228,
              borderRadius: 16,
              background: 'var(--fb-surface-2)',
              border: '1px solid var(--fb-border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--fb-text-muted)',
              fontSize: 13,
            }}
          >
            Loading macro analytics…
          </div>
        ) : (
          <StackedMacroBarChart
            days={chartDays}
            baselineCalories={baselineCalories}
            baselineLabel={baselineLabel}
            selectedDateStr={selectedDateStr}
            onSelectDate={(dateStr) => setSelectedDateStr(dateStr)}
          />
        )}
      </section>

      {/* Workout Activity Card below */}
      <WorkoutAnalysisSection
        profile={profile}
        onViewWorkoutProgress={onViewWorkoutProgress}
        onViewWorkoutHistory={onViewWorkoutHistory}
        onStartExtraWorkout={onStartExtraWorkout}
      />
    </div>
  );
};
