import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Profile } from '../../../types/database.types';
import {
  ExerciseFocusSeries,
  fetchAllExerciseFocusSeries,
  fetchMonthlyWorkoutHistory,
  findLatestWorkoutDate,
  formatDateKey,
  MonthlyWorkoutSummary,
  WorkoutDayStatus,
} from '../../../services/workoutHistoryService';
import { REALTIME_EVENTS } from '../../../services/realtimeService';
import { useClock } from '../../../hooks/useClock';
import {
  ArrowRightIcon,
  BarChartIcon,
  CalendarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DumbbellIcon,
  TrendDownIcon,
  TrendFlatIcon,
  TrendUpIcon,
} from '../icons/HabitsIcons';
import './macroAnalysis.css';

interface WorkoutUnifiedWorkspaceProps {
  profile: Profile;
  initialTab: 'sessions' | 'exercises';
  onBackToAnalysis: () => void;
}

const WEEK_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function getCalendarCellClass(status: WorkoutDayStatus, isPartiallyCompleted?: boolean): string {
  if (status === 'COMPLETED') return isPartiallyCompleted ? 'is-partial' : 'is-in-band';
  if (status === 'MISSED') return 'is-missed';
  if (status === 'EXTRA') return 'is-extra';
  return '';
}

function getDayStatusBadge(status: WorkoutDayStatus, isPartiallyCompleted?: boolean): {
  label: string;
  bg: string;
  border: string;
  color: string;
} {
  if (status === 'COMPLETED') {
    return {
      label: isPartiallyCompleted ? 'Partial Session' : 'Completed Planned',
      bg: isPartiallyCompleted ? 'var(--fb-warning-bg)' : 'var(--fb-success-bg)',
      border: isPartiallyCompleted ? 'var(--fb-warning-border)' : 'var(--fb-success-border)',
      color: isPartiallyCompleted ? 'var(--fb-warning-text)' : 'var(--fb-success-text)',
    };
  }
  if (status === 'EXTRA') {
    return {
      label: 'Extra Workout',
      bg: 'var(--fb-info-bg)',
      border: 'var(--fb-info-border)',
      color: 'var(--fb-info-text)',
    };
  }
  if (status === 'MISSED') {
    return {
      label: 'Missed Planned',
      bg: 'var(--fb-danger-bg)',
      border: 'var(--fb-danger-border)',
      color: 'var(--fb-danger-text)',
    };
  }
  return {
    label: status === 'UPCOMING' ? 'Upcoming' : status === 'PENDING' ? 'Scheduled Today' : 'Rest Day',
    bg: 'var(--fb-surface-2)',
    border: 'var(--fb-border)',
    color: 'var(--fb-text-muted)',
  };
}

export const WorkoutUnifiedWorkspace: React.FC<WorkoutUnifiedWorkspaceProps> = ({
  profile,
  initialTab,
  onBackToAnalysis,
}) => {
  const { now: currentDate, todayKey } = useClock();

  const [activeTab, setActiveTab] = useState<'sessions' | 'exercises'>(initialTab);
  const [viewMonthDate, setViewMonthDate] = useState<Date>(
    () => new Date(currentDate.getFullYear(), currentDate.getMonth(), 1)
  );
  const [monthlySummary, setMonthlySummary] = useState<MonthlyWorkoutSummary | null>(null);
  const [latestWorkoutDate, setLatestWorkoutDate] = useState<string | null>(null);
  const [selectedDateStr, setSelectedDateStr] = useState<string | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(true);

  const [exerciseCatalog, setExerciseCatalog] = useState<ExerciseFocusSeries[]>([]);
  const [exercisesLoading, setExercisesLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [selectedExerciseKey, setSelectedExerciseKey] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const year = viewMonthDate.getFullYear();
  const month = viewMonthDate.getMonth();
  const isCurrentOrFutureMonth =
    year > currentDate.getFullYear() ||
    (year === currentDate.getFullYear() && month >= currentDate.getMonth());

  const loadMonthSessions = useCallback(async () => {
    if (!profile?.id) return;
    setSessionsLoading(true);
    try {
      const endOfTodayMonth = formatDateKey(
        new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0)
      );
      const [summary, latestDate] = await Promise.all([
        fetchMonthlyWorkoutHistory(profile.id, year, month, [], currentDate),
        findLatestWorkoutDate(profile.id, endOfTodayMonth),
      ]);
      setMonthlySummary(summary);
      setLatestWorkoutDate(latestDate);
    } catch (err) {
      console.error('Error loading monthly workout workspace:', err);
    } finally {
      setSessionsLoading(false);
    }
  }, [profile?.id, year, month, currentDate]);

  const loadExerciseFocus = useCallback(async () => {
    if (!profile?.id) return;
    setExercisesLoading(true);
    try {
      const catalog = await fetchAllExerciseFocusSeries(profile.id);
      setExerciseCatalog(catalog);
    } catch (err) {
      console.error('Error loading exercise focus catalog:', err);
    } finally {
      setExercisesLoading(false);
    }
  }, [profile?.id]);

  useEffect(() => {
    loadMonthSessions();
  }, [loadMonthSessions]);

  useEffect(() => {
    loadExerciseFocus();
  }, [loadExerciseFocus]);

  useEffect(() => {
    const handler = () => {
      loadMonthSessions();
      loadExerciseFocus();
    };
    window.addEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handler);
    return () => window.removeEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handler);
  }, [loadMonthSessions, loadExerciseFocus]);

  // Strict-month array of dates
  const monthDates = useMemo(() => {
    const count = new Date(year, month + 1, 0).getDate();
    return Array.from({ length: count }, (_, idx) => {
      const d = new Date(year, month, idx + 1);
      return { date: d, dateStr: formatDateKey(d), dayNumber: idx + 1 };
    });
  }, [year, month]);

  // Auto-select latest logged day in month or today
  useEffect(() => {
    if (!monthlySummary || monthDates.length === 0) return;
    const exists = monthDates.some((m) => m.dateStr === selectedDateStr);
    if (!exists) {
      const latestInMonth = [...monthDates]
        .reverse()
        .find((m) => {
          const entry = monthlySummary.dailyMap[m.dateStr];
          return entry?.log && (entry.log.workout_log_sets || []).length > 0;
        });
      const todayInMonth = monthDates.find((m) => m.dateStr === todayKey);
      setSelectedDateStr((latestInMonth || todayInMonth || monthDates[0]).dateStr);
    }
  }, [monthlySummary, monthDates, selectedDateStr, todayKey]);

  const selectedDayInfo = useMemo(() => {
    if (!monthlySummary || !selectedDateStr) return null;
    const meta = monthDates.find((m) => m.dateStr === selectedDateStr) || monthDates[0];
    const entry = monthlySummary.dailyMap[meta.dateStr];
    return { meta, entry };
  }, [monthlySummary, monthDates, selectedDateStr]);

  const selectedDayIdx = useMemo(() => {
    if (!selectedDayInfo) return -1;
    return monthDates.findIndex((m) => m.dateStr === selectedDayInfo.meta.dateStr);
  }, [monthDates, selectedDayInfo]);

  // Group sets by exercise for the Day Inspector
  const inspectorExercises = useMemo(() => {
    const sets = selectedDayInfo?.entry?.log?.workout_log_sets || [];
    const groups: { name: string; sets: any[]; volumeKg: number }[] = [];
    const byName: Record<string, number> = {};

    [...sets]
      .sort((a: any, b: any) => (Number(a.set_number) || 0) - (Number(b.set_number) || 0))
      .forEach((s: any) => {
        const name = s.exercise_name || 'Exercise';
        if (byName[name] === undefined) {
          byName[name] = groups.length;
          groups.push({ name, sets: [], volumeKg: 0 });
        }
        const idx = byName[name];
        groups[idx].sets.push(s);
        const w = Number(s.weight_kg) || 0;
        const r = Number(s.reps_completed) || 0;
        if (w > 0 && r > 0) groups[idx].volumeKg += Math.round(w * r);
      });

    return groups;
  }, [selectedDayInfo]);

  // Categories and filtered list for Tab 2
  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    exerciseCatalog.forEach((ex) => {
      if (ex.category) set.add(ex.category);
    });
    return Array.from(set);
  }, [exerciseCatalog]);

  const filteredExercises = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return exerciseCatalog.filter((ex) => {
      if (categoryFilter !== 'All' && ex.category !== categoryFilter) return false;
      if (q && !ex.exerciseName.toLowerCase().includes(q) && !ex.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [exerciseCatalog, searchQuery, categoryFilter]);

  useEffect(() => {
    if (filteredExercises.length === 0) return;
    const stillVisible = filteredExercises.some((ex) => ex.exerciseKey === selectedExerciseKey);
    if (!stillVisible) {
      setSelectedExerciseKey(filteredExercises[0].exerciseKey);
    }
  }, [filteredExercises, selectedExerciseKey]);

  const focusedExercise = useMemo(() => {
    return (
      filteredExercises.find((ex) => ex.exerciseKey === selectedExerciseKey) ||
      filteredExercises[0] ||
      null
    );
  }, [filteredExercises, selectedExerciseKey]);

  const monthTitle = viewMonthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const leadingBlanks = (new Date(year, month, 1).getDay() + 6) % 7;

  const canJumpToLatestWorkoutMonth = useMemo(() => {
    if (sessionsLoading || !monthlySummary || !latestWorkoutDate) return false;
    if (monthlySummary.setsCompleted > 0) return false;
    return !latestWorkoutDate.startsWith(`${year}-${String(month + 1).padStart(2, '0')}`);
  }, [sessionsLoading, monthlySummary, latestWorkoutDate, year, month]);

  const handleJumpToLatestWorkoutMonth = () => {
    if (!latestWorkoutDate) return;
    const [y, m] = latestWorkoutDate.split('-').map(Number);
    setViewMonthDate(new Date(y, (m || 1) - 1, 1));
    setSelectedDateStr(latestWorkoutDate);
  };

  return (
    <div className="fb-history-page">
      {/* Top Bar */}
      <div className="fb-workspace-topbar">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
          <button type="button" className="fb-ghost-pill-btn" onClick={onBackToAnalysis}>
            <ChevronLeftIcon size={15} />
            <span>Back to Analysis</span>
          </button>

          <div>
            <p className="fb-analysis-eyebrow">Training Analytics</p>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: 'var(--fb-text)' }}>
              Workout Workspace
            </h1>
          </div>
        </div>

        {/* Unified 2-Tab Switcher */}
        <div className="fb-segmented-pills" role="tablist" aria-label="Workout workspace tabs">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'sessions'}
            className={`fb-segmented-pill ${activeTab === 'sessions' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('sessions')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <CalendarIcon size={13} />
            <span>Sessions &amp; Calendar</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'exercises'}
            className={`fb-segmented-pill ${activeTab === 'exercises' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('exercises')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <BarChartIcon size={13} />
            <span>Exercise Progress &amp; Focus</span>
          </button>
        </div>
      </div>

      {activeTab === 'sessions' ? (
        <>
          {/* Month Controls & Empty Banner */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginBottom: 14,
            }}
          >
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: 'var(--fb-text)' }}>
              {monthTitle}
            </h2>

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

          {canJumpToLatestWorkoutMonth && latestWorkoutDate && (
            <div className="fb-jump-banner">
              <span>No workout sets recorded in {monthTitle}.</span>
              <button
                type="button"
                className="fb-jump-action-btn"
                onClick={handleJumpToLatestWorkoutMonth}
              >
                <span>
                  Jump to latest workout month (
                  {new Date(
                    Number(latestWorkoutDate.slice(0, 4)),
                    Number(latestWorkoutDate.slice(5, 7)) - 1,
                    1
                  ).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
                  )
                </span>
                <ArrowRightIcon size={13} />
              </button>
            </div>
          )}

          {/* Monthly KPIs */}
          {monthlySummary && (
            <div className="fb-kpi-strip" style={{ marginBottom: 18 }}>
              <div className="fb-kpi-tile">
                <div className="fb-kpi-label">Workouts Completed</div>
                <div className="fb-kpi-value">{monthlySummary.workoutsCompleted}</div>
                <div className="fb-kpi-sub">
                  {monthlySummary.plannedWorkouts > 0
                    ? `of ${monthlySummary.plannedWorkouts} scheduled`
                    : 'Logged sessions'}
                </div>
              </div>

              <div className="fb-kpi-tile">
                <div className="fb-kpi-label">Schedule Adherence</div>
                <div className="fb-kpi-value">{monthlySummary.completionRate}%</div>
                <div className="fb-kpi-sub">Completed vs planned</div>
              </div>

              <div className="fb-kpi-tile">
                <div className="fb-kpi-label">Sets Logged</div>
                <div className="fb-kpi-value">{monthlySummary.setsCompleted}</div>
                <div className="fb-kpi-sub">Total working sets</div>
              </div>

              <div className="fb-kpi-tile">
                <div className="fb-kpi-label">Unique Exercises</div>
                <div className="fb-kpi-value">{monthlySummary.exercisesPerformed}</div>
                <div className="fb-kpi-sub">Distinct movements</div>
              </div>
            </div>
          )}

          {/* 2-Pane Sessions & Calendar */}
          {sessionsLoading && !monthlySummary ? (
            <div
              className="fb-analysis-card"
              style={{ textAlign: 'center', padding: '52px 24px', color: 'var(--fb-text-muted)' }}
            >
              Loading workout sessions…
            </div>
          ) : monthlySummary ? (
            <div className="fb-macro-workspace-grid">
              {/* Left Pane: Strict-Month Workout Calendar */}
              <div className="fb-analysis-card">
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                    gap: 6,
                    marginBottom: 8,
                    textAlign: 'center',
                  }}
                >
                  {WEEK_HEADERS.map((h) => (
                    <div
                      key={h}
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: 'var(--fb-text-muted)',
                        textTransform: 'uppercase',
                      }}
                    >
                      {h}
                    </div>
                  ))}
                </div>

                <div className="fb-cal-grid">
                  {Array.from({ length: leadingBlanks }).map((_, i) => (
                    <div key={`wb-${i}`} aria-hidden="true" />
                  ))}

                  {monthDates.map(({ dateStr, dayNumber }) => {
                    const entry = monthlySummary.dailyMap[dateStr];
                    const status: WorkoutDayStatus = entry?.status || 'NONE';
                    const setsCount = entry?.log?.workout_log_sets?.length || 0;
                    const isSelected = selectedDayInfo?.meta.dateStr === dateStr;
                    const isToday = dateStr === todayKey;
                    const cls = getCalendarCellClass(status, entry?.isPartiallyCompleted);

                    return (
                      <button
                        key={dateStr}
                        type="button"
                        onClick={() => setSelectedDateStr(dateStr)}
                        className={`fb-cal-cell ${cls} ${isSelected ? 'is-selected' : ''} ${
                          dateStr > todayKey ? 'is-future' : ''
                        }`}
                        style={
                          status === 'EXTRA'
                            ? { background: 'var(--fb-info-bg)' }
                            : undefined
                        }
                        aria-label={`${dateStr}: ${setsCount} sets (${status})`}
                      >
                        <span
                          style={{
                            fontSize: 13,
                            fontWeight: isToday || isSelected ? 800 : 700,
                            color: isToday ? 'var(--fb-primary)' : 'var(--fb-text)',
                            lineHeight: 1,
                          }}
                        >
                          {dayNumber}
                        </span>
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            color: setsCount > 0 ? 'var(--fb-text-secondary)' : 'var(--fb-text-muted)',
                            lineHeight: 1.1,
                          }}
                        >
                          {setsCount > 0 ? `${setsCount}s` : status === 'MISSED' ? 'missed' : '—'}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 12,
                    marginTop: 14,
                    paddingTop: 12,
                    borderTop: '1px solid var(--fb-border)',
                    fontSize: 11.5,
                    color: 'var(--fb-text-secondary)',
                  }}
                >
                  <span className="fb-dot-legend">
                    <span className="fb-dot" style={{ background: 'var(--fb-success)' }} />
                    Completed
                  </span>
                  <span className="fb-dot-legend">
                    <span className="fb-dot" style={{ background: 'var(--fb-info)' }} />
                    Extra Workout
                  </span>
                  <span className="fb-dot-legend">
                    <span className="fb-dot" style={{ background: 'var(--fb-warning)' }} />
                    Partial
                  </span>
                  <span className="fb-dot-legend">
                    <span className="fb-dot" style={{ background: 'var(--fb-danger)' }} />
                    Missed
                  </span>
                </div>
              </div>

              {/* Right Pane: Inline Session & Sets Inspector */}
              <aside className="fb-workspace-inspector" aria-label="Selected workout day details">
                {selectedDayInfo ? (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: 10,
                        marginBottom: 12,
                      }}
                    >
                      <div>
                        <p className="fb-analysis-eyebrow">Session Inspector</p>
                        <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                          {selectedDayInfo.meta.date.toLocaleDateString('en-US', {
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
                          disabled={selectedDayIdx <= 0}
                          onClick={() => {
                            if (selectedDayIdx > 0) setSelectedDateStr(monthDates[selectedDayIdx - 1].dateStr);
                          }}
                          aria-label="Previous day"
                        >
                          <ChevronLeftIcon size={14} />
                        </button>
                        <button
                          type="button"
                          className="fb-week-nav-btn"
                          disabled={selectedDayIdx < 0 || selectedDayIdx >= monthDates.length - 1}
                          onClick={() => {
                            if (selectedDayIdx >= 0 && selectedDayIdx < monthDates.length - 1) {
                              setSelectedDateStr(monthDates[selectedDayIdx + 1].dateStr);
                            }
                          }}
                          aria-label="Next day"
                        >
                          <ChevronRightIcon size={14} />
                        </button>
                      </div>
                    </div>

                    {(() => {
                      const st = selectedDayInfo.entry?.status || 'NONE';
                      const pill = getDayStatusBadge(st, selectedDayInfo.entry?.isPartiallyCompleted);
                      return (
                        <div style={{ marginBottom: 14 }}>
                          <span
                            style={{
                              display: 'inline-flex',
                              padding: '4px 10px',
                              borderRadius: 999,
                              fontSize: 11.5,
                              fontWeight: 700,
                              background: pill.bg,
                              border: `1px solid ${pill.border}`,
                              color: pill.color,
                            }}
                          >
                            {pill.label}
                          </span>
                        </div>
                      );
                    })()}

                    {inspectorExercises.length > 0 ? (
                      <>
                        <div
                          style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            gap: 8,
                            marginBottom: 14,
                            fontSize: 12,
                          }}
                        >
                          {selectedDayInfo.entry?.log?.day_name && (
                            <span className="fb-macro-chip">{selectedDayInfo.entry.log.day_name}</span>
                          )}
                          <span className="fb-macro-chip">
                            <DumbbellIcon size={12} style={{ color: 'var(--fb-primary)' }} />
                            {inspectorExercises.length} exercises ·{' '}
                            {selectedDayInfo.entry?.log?.workout_log_sets?.length || 0} sets
                          </span>
                          {inspectorExercises.reduce((s, g) => s + g.volumeKg, 0) > 0 && (
                            <span className="fb-macro-chip">
                              {inspectorExercises
                                .reduce((s, g) => s + g.volumeKg, 0)
                                .toLocaleString()}{' '}
                              kg total
                            </span>
                          )}
                        </div>

                        <div className="fb-meal-list">
                          {inspectorExercises.map((grp) => (
                            <div key={grp.name} className="fb-meal-item">
                              <div
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  gap: 8,
                                  marginBottom: 8,
                                }}
                              >
                                <span style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--fb-text)' }}>
                                  {grp.name}
                                </span>
                                {grp.volumeKg > 0 && (
                                  <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--fb-text-secondary)' }}>
                                    {grp.volumeKg.toLocaleString()} kg
                                  </span>
                                )}
                              </div>

                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                {grp.sets.map((s: any, idx: number) => {
                                  const w = Number(s.weight_kg) || 0;
                                  const r = Number(s.reps_completed) || 0;
                                  const sec = Number(s.duration_seconds) || 0;
                                  const text =
                                    sec > 0 && r <= 0
                                      ? `${sec}s`
                                      : w > 0
                                      ? `${w}kg × ${r}`
                                      : `${r} reps`;
                                  return (
                                    <span key={s.id || idx} className="fb-macro-chip">
                                      S{s.set_number || idx + 1}: {text}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div
                        style={{
                          background: 'var(--fb-surface-2)',
                          border: '1px dashed var(--fb-border)',
                          borderRadius: 14,
                          padding: '22px 14px',
                          textAlign: 'center',
                          color: 'var(--fb-text-muted)',
                          fontSize: 12.5,
                        }}
                      >
                        No workout sets logged on this date.
                      </div>
                    )}
                  </>
                ) : null}
              </aside>
            </div>
          ) : null}
        </>
      ) : (
        /* TAB 2: Exercise Progress & Focus */
        <>
          {exercisesLoading ? (
            <div
              className="fb-analysis-card"
              style={{ textAlign: 'center', padding: '52px 24px', color: 'var(--fb-text-muted)' }}
            >
              Loading exercise progression history…
            </div>
          ) : exerciseCatalog.length === 0 ? (
            <div
              className="fb-analysis-card"
              style={{ textAlign: 'center', padding: '48px 24px', color: 'var(--fb-text-muted)' }}
            >
              Log workout sets across sessions to unlock per-exercise trend charts and PR tracking.
            </div>
          ) : (
            <div className="fb-workout-focus-grid">
              {/* Left Pane: Search + Filter + Exercise Catalog */}
              <div className="fb-analysis-card">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search exercises…"
                  aria-label="Search exercises"
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: 11,
                    border: '1px solid var(--fb-border)',
                    background: 'var(--fb-surface-2)',
                    color: 'var(--fb-text)',
                    fontSize: 13,
                    marginBottom: 10,
                    boxSizing: 'border-box',
                  }}
                />

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`fb-segmented-pill ${categoryFilter === cat ? 'is-active' : ''}`}
                      style={{
                        border: '1px solid var(--fb-border)',
                        background: categoryFilter === cat ? 'var(--fb-primary-soft)' : 'var(--fb-surface-2)',
                        color: categoryFilter === cat ? 'var(--fb-primary)' : 'var(--fb-text-secondary)',
                      }}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="fb-exercise-scroll-list">
                  {filteredExercises.map((ex) => {
                    const isSelected = focusedExercise?.exerciseKey === ex.exerciseKey;
                    return (
                      <button
                        key={ex.exerciseKey}
                        type="button"
                        onClick={() => setSelectedExerciseKey(ex.exerciseKey)}
                        className={`fb-exercise-list-item ${isSelected ? 'is-selected' : ''}`}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 8,
                            marginBottom: 4,
                          }}
                        >
                          <span style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--fb-text)' }}>
                            {ex.exerciseName}
                          </span>
                          <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--fb-primary)' }}>
                            {ex.prLabel}
                          </span>
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: 11.5,
                            color: 'var(--fb-text-secondary)',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          <span>
                            {ex.category} · {ex.modality}
                          </span>
                          <span>
                            {ex.sessionsCount} {ex.sessionsCount === 1 ? 'session' : 'sessions'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right Pane: Focused Exercise Trend Chart & History */}
              {focusedExercise && (
                <div className="fb-analysis-card">
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: 10,
                      marginBottom: 14,
                    }}
                  >
                    <div>
                      <p className="fb-analysis-eyebrow">
                        {focusedExercise.category} · {focusedExercise.modality}
                      </p>
                      <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: 'var(--fb-text)' }}>
                        {focusedExercise.exerciseName}
                      </h2>
                    </div>

                    {focusedExercise.deltaVsPreviousPct !== null && (
                      <span
                        className="fb-macro-chip"
                        style={{
                          color:
                            focusedExercise.deltaVsPreviousPct >= 3
                              ? 'var(--fb-success-text)'
                              : focusedExercise.deltaVsPreviousPct <= -3
                              ? 'var(--fb-danger-text)'
                              : 'var(--fb-text-secondary)',
                        }}
                      >
                        {focusedExercise.deltaVsPreviousPct >= 3 ? (
                          <TrendUpIcon size={13} />
                        ) : focusedExercise.deltaVsPreviousPct <= -3 ? (
                          <TrendDownIcon size={13} />
                        ) : (
                          <TrendFlatIcon size={13} />
                        )}
                        {focusedExercise.deltaVsPreviousPct > 0
                          ? `+${focusedExercise.deltaVsPreviousPct}%`
                          : `${focusedExercise.deltaVsPreviousPct}%`}{' '}
                        vs last session
                      </span>
                    )}
                  </div>

                  {/* Quick Stats */}
                  <div className="fb-kpi-strip" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
                    <div className="fb-kpi-tile">
                      <div className="fb-kpi-label">Personal Best</div>
                      <div className="fb-kpi-value" style={{ fontSize: 16 }}>
                        {focusedExercise.prLabel}
                      </div>
                    </div>
                    <div className="fb-kpi-tile">
                      <div className="fb-kpi-label">Latest Session</div>
                      <div className="fb-kpi-value" style={{ fontSize: 15 }}>
                        {focusedExercise.latestSummary}
                      </div>
                    </div>
                    <div className="fb-kpi-tile">
                      <div className="fb-kpi-label">Logged History</div>
                      <div className="fb-kpi-value" style={{ fontSize: 16 }}>
                        {focusedExercise.sessionsCount}{' '}
                        {focusedExercise.sessionsCount === 1 ? 'session' : 'sessions'}
                      </div>
                    </div>
                  </div>

                  {/* Historical Spark / Trend SVG */}
                  {(() => {
                    const recentPoints = focusedExercise.points.slice(-12);
                    const vals = recentPoints.map((p) =>
                      focusedExercise.modality === 'weighted'
                        ? p.bestWeightKg || p.score
                        : focusedExercise.modality === 'timed'
                        ? p.totalSeconds
                        : p.totalReps
                    );
                    const rawMin = Math.min(...vals);
                    const rawMax = Math.max(...vals);
                    const isFlat = rawMax === rawMin;
                    const padMargin = Math.max(1, Math.round(rawMax * 0.2));
                    const minV = isFlat ? Math.max(0, rawMin - padMargin) : rawMin;
                    const maxV = isFlat ? rawMax + padMargin : rawMax;
                    const span = Math.max(1, maxV - minV);
                    const w = 560;
                    const h = 150;
                    const pL = 42;
                    const pR = 18;
                    const pT = 18;
                    const pB = 26;
                    const cW = w - pL - pR;
                    const cH = h - pT - pB;

                    const coords = recentPoints.map((pt, i) => {
                      const x =
                        recentPoints.length === 1
                          ? pL + cW / 2
                          : pL + (i / (recentPoints.length - 1)) * cW;
                      const v = vals[i];
                      const norm = isFlat ? 0.5 : (v - minV) / span;
                      const y = pT + cH - norm * cH;
                      return { x, y, v, pt };
                    });

                    const pathD = coords
                      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
                      .join(' ');

                    return (
                      <div className="fb-chart-shell" style={{ marginBottom: 14 }}>
                        <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--fb-text-secondary)', marginBottom: 6 }}>
                          {focusedExercise.modality === 'weighted'
                            ? 'Peak Working Weight (kg) — Recent Sessions'
                            : focusedExercise.modality === 'timed'
                            ? 'Total Hold Time (sec) — Recent Sessions'
                            : 'Total Reps per Session — Recent Sessions'}
                        </div>
                        <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 'auto', maxHeight: 165, display: 'block' }}>
                          <line x1={pL} y1={pT} x2={w - pR} y2={pT} stroke="var(--fb-border)" strokeDasharray="2 4" />
                          <line
                            x1={pL}
                            y1={pT + cH}
                            x2={w - pR}
                            y2={pT + cH}
                            stroke="var(--fb-border)"
                          />
                          <text x={pL - 6} y={pT + 4} textAnchor="end" fontSize={10} fill="var(--fb-text-muted)">
                            {Math.round(maxV)}
                          </text>
                          <text
                            x={pL - 6}
                            y={pT + cH + 3}
                            textAnchor="end"
                            fontSize={10}
                            fill="var(--fb-text-muted)"
                          >
                            {Math.round(minV)}
                          </text>

                          {coords.length >= 2 && (
                            <path
                              d={pathD}
                              fill="none"
                              stroke="var(--fb-primary)"
                              strokeWidth={2.5}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          )}

                          {coords.map((c) => (
                            <g key={c.pt.dateStr}>
                              <circle
                                cx={c.x}
                                cy={c.y}
                                r={4.5}
                                fill="var(--fb-surface)"
                                stroke="var(--fb-primary)"
                                strokeWidth={2.3}
                              />
                              <text
                                x={c.x}
                                y={h - 6}
                                textAnchor="middle"
                                fontSize={9.5}
                                fill="var(--fb-text-muted)"
                              >
                                {c.pt.dateStr.slice(5)}
                              </text>
                            </g>
                          ))}
                        </svg>
                      </div>
                    );
                  })()}

                  {/* Session-by-session breakdown */}
                  <div className="fb-meal-list">
                    {[...focusedExercise.points].reverse().map((pt) => (
                      <div key={pt.dateStr} className="fb-meal-item">
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 8,
                            marginBottom: 6,
                          }}
                        >
                          <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--fb-text)' }}>
                            {pt.dateStr} · {pt.workoutLabel}
                          </span>
                          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-primary)' }}>
                            {pt.summaryText}
                          </span>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {pt.sets.map((s) => (
                            <span key={s.setNumber} className="fb-macro-chip">
                              S{s.setNumber}:{' '}
                              {s.seconds && !s.reps
                                ? `${s.seconds}s`
                                : s.weight
                                ? `${s.weight}kg × ${s.reps || 0}`
                                : `${s.reps || 0} reps`}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
