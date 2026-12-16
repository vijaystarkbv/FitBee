import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Profile } from '../../types/database.types';
import {
  ExerciseLastSessionComparison,
  ExerciseProgressStatus,
  fetchWeeklyWorkoutActivityV2,
  findLatestWorkoutDate,
  formatDateKey,
  getWeekBoundaries,
  WorkoutChartMetric,
  WorkoutWeekActivityV2,
} from '../../services/workoutHistoryService';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { useClock } from '../../hooks/useClock';
import { WorkoutBarChart } from './analysis/WorkoutBarChart';
import {
  ArrowRightIcon,
  BarChartIcon,
  CalendarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DumbbellIcon,
  PlusIcon,
  TargetIcon,
  TrendDownIcon,
  TrendFlatIcon,
  TrendUpIcon,
} from './icons/HabitsIcons';
import './analysis/macroAnalysis.css';

interface WorkoutAnalysisSectionProps {
  profile: Profile;
  onViewWorkoutProgress: () => void;
  onViewWorkoutHistory: () => void;
  onStartExtraWorkout: () => void;
}

type ProgressFilter = 'all' | 'progressed' | 'maintained' | 'lower';

function addDays(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta);
}

function parseDateKey(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function formatWeekLabel(monday: Date, sunday: Date, isCurrentWeek: boolean): string {
  if (isCurrentWeek) return 'This Week';
  const m1 = monday.toLocaleDateString('en-US', { month: 'short' });
  const m2 = sunday.toLocaleDateString('en-US', { month: 'short' });
  return m1 === m2
    ? `${m1} ${monday.getDate()} – ${sunday.getDate()}`
    : `${m1} ${monday.getDate()} – ${m2} ${sunday.getDate()}`;
}

function formatShortDate(dateStr: string): string {
  return parseDateKey(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function getStatusBadge(comp: ExerciseLastSessionComparison): {
  label: string;
  bg: string;
  border: string;
  color: string;
  Icon: React.FC<{ size?: number; style?: React.CSSProperties }>;
} {
  if (comp.status === 'progressed') {
    return {
      label: comp.deltaPct !== null ? `+${comp.deltaPct}%` : 'Progressed',
      bg: 'var(--fb-success-bg)',
      border: 'var(--fb-success-border)',
      color: 'var(--fb-success-text)',
      Icon: TrendUpIcon,
    };
  }
  if (comp.status === 'lower') {
    return {
      label: comp.deltaPct !== null ? `${comp.deltaPct}%` : 'Lower',
      bg: 'var(--fb-danger-bg)',
      border: 'var(--fb-danger-border)',
      color: 'var(--fb-danger-text)',
      Icon: TrendDownIcon,
    };
  }
  if (comp.status === 'maintained') {
    return {
      label: comp.deltaPct !== null ? `${comp.deltaPct > 0 ? '+' : ''}${comp.deltaPct}%` : 'Maintained',
      bg: 'var(--fb-surface-2)',
      border: 'var(--fb-border)',
      color: 'var(--fb-text-secondary)',
      Icon: TrendFlatIcon,
    };
  }
  return {
    label: 'First Log',
    bg: 'var(--fb-primary-soft)',
    border: 'var(--fb-primary)',
    color: 'var(--fb-primary)',
    Icon: TargetIcon,
  };
}

function matchesFilter(status: ExerciseProgressStatus, filter: ProgressFilter): boolean {
  if (filter === 'all') return true;
  return status === filter;
}

export const WorkoutAnalysisSection: React.FC<WorkoutAnalysisSectionProps> = ({
  profile,
  onViewWorkoutProgress,
  onViewWorkoutHistory,
  onStartExtraWorkout,
}) => {
  const { now: currentDate, todayKey } = useClock();

  const [weekRefDate, setWeekRefDate] = useState<Date>(() => new Date(currentDate));
  const [metric, setMetric] = useState<WorkoutChartMetric>('sets');
  const [selectedDateStr, setSelectedDateStr] = useState<string | null>(null);
  const [progressFilter, setProgressFilter] = useState<ProgressFilter>('all');
  const [activity, setActivity] = useState<WorkoutWeekActivityV2 | null>(null);
  const [latestWorkoutDate, setLatestWorkoutDate] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const currentWeekBounds = useMemo(() => getWeekBoundaries(currentDate), [currentDate]);
  const weekBounds = useMemo(() => getWeekBoundaries(weekRefDate), [weekRefDate]);

  const currentWeekMondayStr = formatDateKey(currentWeekBounds.monday);
  const weekMondayStr = formatDateKey(weekBounds.monday);
  const weekSundayStr = formatDateKey(weekBounds.sunday);
  const isCurrentWeek = weekMondayStr === currentWeekMondayStr;

  const loadWorkoutWeek = useCallback(async () => {
    if (!profile?.id) return;
    setLoading(true);
    try {
      const [data, latestDate] = await Promise.all([
        fetchWeeklyWorkoutActivityV2(profile.id, weekRefDate, currentDate),
        findLatestWorkoutDate(profile.id, formatDateKey(currentWeekBounds.sunday)),
      ]);
      setActivity(data);
      setLatestWorkoutDate(latestDate);
    } catch (err) {
      console.error('Error loading workout weekly activity:', err);
    } finally {
      setLoading(false);
    }
  }, [profile?.id, weekRefDate, currentDate, currentWeekBounds.sunday]);

  useEffect(() => {
    loadWorkoutWeek();
  }, [loadWorkoutWeek]);

  useEffect(() => {
    const handler = () => loadWorkoutWeek();
    window.addEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handler);
    return () => window.removeEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handler);
  }, [loadWorkoutWeek]);

  // Select best default day when week changes
  useEffect(() => {
    if (!activity) return;
    const exists = activity.days.some((d) => d.dateStr === selectedDateStr);
    if (!exists) {
      const latestInWeek = [...activity.days].reverse().find((d) => d.setsCount > 0);
      const todayInWeek = activity.days.find((d) => d.dateStr === todayKey);
      setSelectedDateStr((latestInWeek || todayInWeek || activity.days[0])?.dateStr || null);
    }
  }, [activity, selectedDateStr, todayKey]);

  const filteredComparisons = useMemo(() => {
    if (!activity) return [];
    return activity.comparisons.filter((c) => matchesFilter(c.status, progressFilter));
  }, [activity, progressFilter]);

  const canJumpToLatest =
    !loading &&
    activity !== null &&
    activity.totalSets === 0 &&
    latestWorkoutDate !== null &&
    (latestWorkoutDate < weekMondayStr || latestWorkoutDate > weekSundayStr);

  const handleJumpToLatest = () => {
    if (!latestWorkoutDate) return;
    setWeekRefDate(parseDateKey(latestWorkoutDate));
    setSelectedDateStr(latestWorkoutDate);
  };

  return (
    <section className="fb-analysis-card" aria-label="Workout Activity weekly analysis">
      {/* Header */}
      <div className="fb-analysis-header">
        <div>
          <p className="fb-analysis-eyebrow">Workout Logs</p>
          <h3 className="fb-analysis-title">Workout Activity</h3>
        </div>

        <div className="fb-analysis-controls">
          <div className="fb-week-switcher" role="group" aria-label="Workout week selector">
            <button
              type="button"
              className="fb-week-nav-btn"
              onClick={() => setWeekRefDate((prev) => addDays(prev, -7))}
              aria-label="Previous week"
            >
              <ChevronLeftIcon size={15} />
            </button>
            <span className="fb-week-label">
              {formatWeekLabel(weekBounds.monday, weekBounds.sunday, isCurrentWeek)}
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

          <button type="button" className="fb-ghost-pill-btn" onClick={onViewWorkoutHistory}>
            <CalendarIcon size={14} />
            <span>History</span>
          </button>

          <button type="button" className="fb-ghost-pill-btn" onClick={onViewWorkoutProgress}>
            <BarChartIcon size={14} />
            <span>Progress</span>
          </button>
        </div>
      </div>

      {/* Empty Week Jump Banner */}
      {canJumpToLatest && latestWorkoutDate && (
        <div className="fb-jump-banner">
          <span>
            No sets logged during {formatWeekLabel(weekBounds.monday, weekBounds.sunday, isCurrentWeek)}.
          </span>
          <button type="button" className="fb-jump-action-btn" onClick={handleJumpToLatest}>
            <span>Jump to latest workout ({formatShortDate(latestWorkoutDate)})</span>
            <ArrowRightIcon size={13} />
          </button>
        </div>
      )}

      {/* 4-KPI Summary Strip */}
      {activity && (
        <div className="fb-kpi-strip">
          <div className="fb-kpi-tile">
            <div className="fb-kpi-label">Sessions</div>
            <div className="fb-kpi-value">{activity.totalSessions}</div>
            <div className="fb-kpi-sub">
              {activity.plannedDaysCount > 0
                ? `${activity.completedPlannedCount}/${activity.plannedDaysCount} planned${
                    activity.extraWorkoutsCount > 0 ? ` · +${activity.extraWorkoutsCount} extra` : ''
                  }`
                : `${activity.totalExercises} distinct exercises`}
            </div>
          </div>

          <div className="fb-kpi-tile">
            <div className="fb-kpi-label">Total Sets</div>
            <div className="fb-kpi-value">{activity.totalSets}</div>
            <div className="fb-kpi-sub">
              {activity.totalExercises > 0
                ? `Across ${activity.totalExercises} exercises`
                : 'No working sets'}
            </div>
          </div>

          <div className="fb-kpi-tile">
            <div className="fb-kpi-label">Training Volume</div>
            <div className="fb-kpi-value">
              {activity.totalVolumeKg > 0 ? `${activity.totalVolumeKg.toLocaleString()} kg` : '—'}
            </div>
            <div className="fb-kpi-sub">Weighted load × reps</div>
          </div>

          <div className="fb-kpi-tile">
            <div className="fb-kpi-label">Active Time</div>
            <div className="fb-kpi-value">
              {activity.totalDurationMinutes > 0 ? `${activity.totalDurationMinutes} min` : '—'}
            </div>
            <div className="fb-kpi-sub">Combined session duration</div>
          </div>
        </div>
      )}

      {/* 7-Day Workout Bar Chart (Sets | Volume | Duration) */}
      {loading ? (
        <div
          style={{
            height: 220,
            borderRadius: 16,
            background: 'var(--fb-surface-2)',
            border: '1px solid var(--fb-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--fb-text-muted)',
            fontSize: 13,
            marginBottom: 16,
          }}
        >
          Loading workout activity…
        </div>
      ) : activity ? (
        <div style={{ marginBottom: 18 }}>
          <WorkoutBarChart
            days={activity.days}
            metric={metric}
            onChangeMetric={setMetric}
            selectedDateStr={selectedDateStr}
            onSelectDate={setSelectedDateStr}
          />
        </div>
      ) : null}

      {/* Always-Visible Exercise Progression List (vs. Last Performed Session) */}
      {activity && (
        <div>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginBottom: 12,
            }}
          >
            <div>
              <p className="fb-analysis-eyebrow">vs. Last Performed Session</p>
              <h4 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, color: 'var(--fb-text)' }}>
                Exercise Progression ({activity.comparisons.length})
              </h4>
            </div>

            {activity.comparisons.length > 0 && (
              <div className="fb-segmented-pills" role="tablist" aria-label="Filter exercise progression">
                {(
                  [
                    { id: 'all', label: `All (${activity.countsByStatus.all})` },
                    { id: 'progressed', label: `Progressed (${activity.countsByStatus.progressed})` },
                    { id: 'maintained', label: `Maintained (${activity.countsByStatus.maintained})` },
                    { id: 'lower', label: `Lower (${activity.countsByStatus.lower})` },
                  ] as { id: ProgressFilter; label: string }[]
                ).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    role="tab"
                    aria-selected={progressFilter === pill.id}
                    className={`fb-segmented-pill ${progressFilter === pill.id ? 'is-active' : ''}`}
                    onClick={() => setProgressFilter(pill.id)}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {filteredComparisons.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {filteredComparisons.map((comp) => {
                const badge = getStatusBadge(comp);
                const StatusIcon = badge.Icon;

                return (
                  <div
                    key={comp.exerciseKey}
                    style={{
                      background: 'var(--fb-surface-2)',
                      border: '1px solid var(--fb-border)',
                      borderRadius: 14,
                      padding: '12px 14px',
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div style={{ minWidth: 200, flex: '1 1 240px' }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 7, marginBottom: 4 }}>
                        <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--fb-text)' }}>
                          {comp.exerciseName}
                        </span>
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            padding: '2px 7px',
                            borderRadius: 999,
                            background: 'var(--fb-surface)',
                            border: '1px solid var(--fb-border)',
                            color: 'var(--fb-text-secondary)',
                          }}
                        >
                          {comp.category} · {comp.modality}
                        </span>
                      </div>

                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--fb-text-secondary)',
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        <span style={{ fontWeight: 700, color: 'var(--fb-text)' }}>
                          This session ({formatShortDate(comp.currentDateStr)}):
                        </span>{' '}
                        {comp.currentSummary}
                        {comp.previousSummary && comp.previousDateStr && (
                          <span style={{ color: 'var(--fb-text-muted)' }}>
                            {' '}
                            · Prev ({formatShortDate(comp.previousDateStr)}): {comp.previousSummary}
                          </span>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {comp.currentVolumeKg > 0 && (
                        <span className="fb-macro-chip">
                          <DumbbellIcon size={12} style={{ color: 'var(--fb-primary)' }} />
                          {comp.currentVolumeKg.toLocaleString()} kg
                        </span>
                      )}

                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '4px 10px',
                          borderRadius: 999,
                          fontSize: 11.5,
                          fontWeight: 700,
                          background: badge.bg,
                          border: `1px solid ${badge.border}`,
                          color: badge.color,
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        <StatusIcon size={13} />
                        <span>{badge.label}</span>
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              style={{
                background: 'var(--fb-surface-2)',
                border: '1px dashed var(--fb-border)',
                borderRadius: 14,
                padding: '18px 14px',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                fontSize: 12.5,
                color: 'var(--fb-text-muted)',
              }}
            >
              <span>
                {activity.comparisons.length === 0
                  ? 'No workout exercises logged in this week.'
                  : 'No exercises match the selected filter.'}
              </span>

              {isCurrentWeek && activity.comparisons.length === 0 && (
                <button type="button" className="fb-jump-action-btn" onClick={onStartExtraWorkout}>
                  <PlusIcon size={13} />
                  <span>Log Extra Workout</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
