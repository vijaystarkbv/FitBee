import React, { useState, useEffect, useCallback } from 'react';
import { Profile } from '../../types/database.types';
import {
  formatDateKey,
  fetchUserPlannedSchedule,
  fetchWorkoutLogsForRange,
  fetchMasterExercisesMap,
  calculateWeeklyWorkoutAnalysis,
  WorkoutWeekAnalysis,
  ExercisePerformanceComparison,
} from '../../services/workoutHistoryService';
import { getUserTemplateVersions } from '../../services/workoutTemplateVersionService';
import { supabase } from '../../services/supabaseClient';
import { WorkoutPerformanceGraph } from './WorkoutPerformanceGraph';
import { ExerciseDetailBarChart } from './ExerciseDetailBarChart';
import { useClock } from '../../hooks/useClock';

interface WorkoutProgressPageProps {
  profile: Profile;
  onBackToAnalysis: () => void;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const WorkoutProgressPage: React.FC<WorkoutProgressPageProps> = ({
  profile,
  onBackToAnalysis,
}) => {
  const { now } = useClock();
  const [selectedYear, setSelectedYear] = useState<number>(now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth());

  const [loading, setLoading] = useState<boolean>(true);
  const [weeklyAnalyses, setWeeklyAnalyses] = useState<WorkoutWeekAnalysis[]>([]);

  // Track expanded category per week card: { [weekIdx]: 'improved' | 'neutral' | 'decreased' | null }
  const [expandedPerWeek, setExpandedPerWeek] = useState<Record<number, 'improved' | 'neutral' | 'decreased' | null>>({});

  const todayKey = formatDateKey(now);

  useEffect(() => {
    setExpandedPerWeek({});
  }, [selectedYear, selectedMonth]);

  const loadMonthWeeks = useCallback(async () => {
    setLoading(true);
    try {
      const [plannedSchedule, masterMap, templateVersions, tmplRes] = await Promise.all([
        fetchUserPlannedSchedule(profile.id),
        fetchMasterExercisesMap(),
        getUserTemplateVersions(profile.id),
        supabase
          .from('workout_templates')
          .select('id, workout_template_days(id, day_name, is_enabled, workout_template_exercises(*, master_exercises(*)))')
          .eq('user_id', profile.id)
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .limit(1),
      ]);
      const fallbackTemplateDays = tmplRes?.data?.[0]?.workout_template_days || [];

      // Calculate all weeks touching this month
      const firstOfMonth = new Date(selectedYear, selectedMonth, 1);
      const lastOfMonth = new Date(selectedYear, selectedMonth + 1, 0);

      // Find first Monday on or before firstOfMonth
      const firstMonday = new Date(firstOfMonth);
      const dayOfWeek = firstMonday.getDay();
      const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      firstMonday.setDate(firstMonday.getDate() + diffToMonday);
      firstMonday.setHours(0, 0, 0, 0);

      // Include 1 preceding week so Week 0 compares cleanly against the prior week
      const priorMonday = new Date(firstMonday);
      priorMonday.setDate(firstMonday.getDate() - 7);

      // Generate week intervals
      const weeks: { monday: Date; sunday: Date; days: Date[] }[] = [];
      let curMonday = new Date(firstMonday);

      while (curMonday <= lastOfMonth) {
        const curDays: Date[] = [];
        for (let i = 0; i < 7; i++) {
          const d = new Date(curMonday);
          d.setDate(curMonday.getDate() + i);
          d.setHours(0, 0, 0, 0);
          curDays.push(d);
        }
        const curSunday = new Date(curDays[6]);
        curSunday.setHours(23, 59, 59, 999);

        weeks.push({ monday: curMonday, sunday: curSunday, days: curDays });

        // Next week Monday
        const nextM = new Date(curMonday);
        nextM.setDate(curMonday.getDate() + 7);
        curMonday = nextM;
      }

      // Fetch logs from prior week through end of final touching week
      const overallStartStr = formatDateKey(priorMonday);
      const overallEndStr = formatDateKey(weeks[weeks.length - 1].sunday);

      const allLogs = await fetchWorkoutLogsForRange(profile.id, overallStartStr, overallEndStr);

      const priorSunday = new Date(firstMonday);
      priorSunday.setDate(firstMonday.getDate() - 1);
      const priorStartStr = formatDateKey(priorMonday);
      const priorEndStr = formatDateKey(priorSunday);
      const priorWeekLogs = allLogs.filter((l) => {
        if (!l.start_time) return false;
        const logDate = formatDateKey(new Date(l.start_time));
        return logDate >= priorStartStr && logDate <= priorEndStr;
      });

      // Group logs by week
      const weekLogsList: any[][] = weeks.map((w) => {
        const mStr = formatDateKey(w.monday);
        const sStr = formatDateKey(w.sunday);
        return allLogs.filter((l) => {
          if (!l.start_time) return false;
          const logDate = formatDateKey(new Date(l.start_time));
          return logDate >= mStr && logDate <= sStr;
        });
      });

      // Build sequential comparisons; attribute boundary weeks only if they have sets inside selectedMonth (or Thu belongs to selectedMonth)
      const monthPrefix = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}`;
      const analyses: WorkoutWeekAnalysis[] = [];
      for (let i = 0; i < weeks.length; i++) {
        const currentLogs = weekLogsList[i];
        const prevLogs = i > 0 ? weekLogsList[i - 1] : priorWeekLogs;
        const hasLogInsideSelectedMonth = currentLogs.some((l) => {
          if (!l.start_time || !l.workout_log_sets?.length) return false;
          return formatDateKey(new Date(l.start_time)).startsWith(monthPrefix);
        });
        const isThursdayInSelectedMonth = weeks[i].days[3].getMonth() === selectedMonth;
        if (!hasLogInsideSelectedMonth && !isThursdayInSelectedMonth) {
          continue;
        }

        const analysis = calculateWeeklyWorkoutAnalysis(
          weeks[i].days,
          currentLogs,
          prevLogs,
          plannedSchedule,
          now,
          masterMap,
          templateVersions,
          profile.id,
          fallbackTemplateDays
        );

        analyses.push(analysis);
      }

      // Display weeks chronologically from month's starting week to ending week
      setWeeklyAnalyses(analyses);
    } catch (err) {
      console.error('Failed to load monthly workout progress:', err);
    } finally {
      setLoading(false);
    }
  }, [profile.id, selectedYear, selectedMonth, todayKey]);

  useEffect(() => {
    loadMonthWeeks();
  }, [loadMonthWeeks]);

  const toggleWeekCategory = (weekIdx: number, cat: 'improved' | 'neutral' | 'decreased') => {
    setExpandedPerWeek((prev) => ({
      ...prev,
      [weekIdx]: prev[weekIdx] === cat ? null : cat,
    }));
  };

  return (
    <div className="fb-page-container fitbee-page-enter">
      {/* ── Back Navigation Button ── */}
      <button
        type="button"
        onClick={onBackToAnalysis}
        style={{
          background: 'none',
          border: 'none',
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          fontFamily: 'inherit',
          fontSize: 14,
          fontWeight: 600,
          color: 'var(--fb-text-secondary)',
          padding: 0,
          marginBottom: 16,
        }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
          <polyline points="15 18 9 12 15 6" />
        </svg>
        <span>Back to Analysis</span>
      </button>

      {/* ── Page Title ── */}
      <div style={{ marginBottom: 22 }}>
        <h1 style={{ fontSize: 26, fontWeight: 800, color: 'var(--fb-text)', margin: 0, letterSpacing: '-0.02em' }}>
          Workout Progress
        </h1>
        <p style={{ fontSize: 13.5, color: 'var(--fb-text-secondary)', margin: '4px 0 0', fontWeight: 500 }}>
          Sequential weekly progressive overload analysis
        </p>
      </div>

      <div className="fb-two-col-grid" style={{ alignItems: 'start' }}>
        {/* Left Column on Desktop: Month Selector Grid */}
        <div>
          <div
            className="fb-card"
            style={{
              padding: 16,
            }}
          >
            {/* Year Row */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, padding: '0 4px' }}>
              <button
                type="button"
                className="fitbee-icon-btn"
                onClick={() => setSelectedYear((y) => y - 1)}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: '50%',
                  border: '1px solid var(--fb-border)',
                  backgroundColor: 'var(--fb-surface-2)',
                  color: 'var(--fb-text)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                ←
              </button>
              <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)' }}>{selectedYear}</span>
              <button
                type="button"
                className="fitbee-icon-btn"
                disabled={selectedYear >= now.getFullYear()}
                onClick={() => {
                  if (selectedYear >= now.getFullYear()) return;
                  const nextYr = selectedYear + 1;
                  setSelectedYear(nextYr);
                  if (nextYr === now.getFullYear() && selectedMonth > now.getMonth()) {
                    setSelectedMonth(now.getMonth());
                  }
                }}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: '50%',
                  border: '1px solid var(--fb-border)',
                  backgroundColor: 'var(--fb-surface-2)',
                  color: selectedYear >= now.getFullYear() ? 'var(--fb-text-muted)' : 'var(--fb-text)',
                  opacity: selectedYear >= now.getFullYear() ? 0.45 : 1,
                  cursor: selectedYear >= now.getFullYear() ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 13,
                  fontWeight: 600,
                }}
                aria-label="Next year"
              >
                →
              </button>
            </div>

            {/* 12 Months Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
              {MONTH_NAMES.map((name, idx) => {
                const isSelected = selectedMonth === idx;
                const isCurrentMonth = now.getFullYear() === selectedYear && now.getMonth() === idx;
                const isFutureMonth =
                  selectedYear > now.getFullYear() ||
                  (selectedYear === now.getFullYear() && idx > now.getMonth());

                return (
                  <button
                    key={name}
                    type="button"
                    disabled={isFutureMonth}
                    onClick={() => setSelectedMonth(idx)}
                    style={{
                      padding: '9px 4px',
                      borderRadius: 10,
                      border: isSelected ? '1.5px solid var(--fb-streak)' : '1px solid transparent',
                      backgroundColor: isSelected ? 'var(--fb-streak-soft)' : isCurrentMonth ? 'var(--fb-surface-subtle)' : 'transparent',
                      color: isFutureMonth ? 'var(--fb-text-muted)' : isSelected ? 'var(--fb-streak)' : 'var(--fb-text)',
                      opacity: isFutureMonth ? 0.4 : 1,
                      fontFamily: 'inherit',
                      fontSize: 12,
                      fontWeight: isSelected ? 750 : 500,
                      cursor: isFutureMonth ? 'not-allowed' : 'pointer',
                      textAlign: 'center',
                      transition: 'all 150ms ease',
                    }}
                  >
                    {name.slice(0, 3)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Column on Desktop: Weekly Progression Cards */}
        <div>
          {loading ? (
            <div style={{ padding: '40px 0', textAlign: 'center', color: 'var(--fb-text-secondary)', fontSize: 14 }}>
              Loading monthly progression...
            </div>
          ) : (() => {
            const activeWeeks = weeklyAnalyses.filter((w) => w.totalWorkouts > 0);
            const hasInactiveWeeks = activeWeeks.length > 0 && activeWeeks.length < weeklyAnalyses.length;
            const inactiveCount = weeklyAnalyses.length - activeWeeks.length;

            if (activeWeeks.length === 0) {
              return (
                <div className="fitbee-empty-month-state">
                  No data was logged this month.
                </div>
              );
            }

            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {activeWeeks.map((weekAnalysis, weekIdx) => {
                  const expandedCat = expandedPerWeek[weekIdx] || null;
                  const filteredEx: ExercisePerformanceComparison[] = expandedCat
                    ? weekAnalysis.exerciseComparisons.filter((e) => e.classification === expandedCat)
                    : [];

                  return (
                    <div
                      key={weekAnalysis.dateRangeLabel}
                      className="fb-card fitbee-card-interactive"
                      style={{
                        padding: 22,
                      }}
                    >
                      {/* Week Header */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'baseline',
                          justifyContent: 'space-between',
                          marginBottom: 12,
                          paddingBottom: 10,
                          borderBottom: '1px solid var(--fb-border)',
                        }}
                      >
                        <div>
                          <h3 style={{ fontSize: 16, fontWeight: 750, color: 'var(--fb-text)', margin: 0 }}>
                            {weekAnalysis.dateRangeLabel}
                          </h3>
                          <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-muted)' }}>
                            {weekAnalysis.isBaselineOnly
                              ? 'Baseline week (100%)'
                              : 'Relative vs previous week baseline'}
                          </span>
                        </div>

                        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-streak)' }}>
                          {weekAnalysis.totalWorkouts} {weekAnalysis.totalWorkouts === 1 ? 'workout' : 'workouts'}
                        </span>
                      </div>

                      {/* Performance Graph */}
                      <div style={{ marginBottom: 16 }}>
                        <WorkoutPerformanceGraph
                          dayPoints={weekAnalysis.dayPoints}
                          isBaselineOnly={weekAnalysis.isBaselineOnly}
                        />
                      </div>

                      {/* Performance Category Pills */}
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                        <button
                          type="button"
                          className="fitbee-btn"
                          onClick={() => toggleWeekCategory(weekIdx, 'improved')}
                          style={{
                            padding: '9px 6px',
                            borderRadius: 12,
                            border: expandedCat === 'improved' ? '2px solid var(--fb-success)' : '1px solid var(--fb-border)',
                            backgroundColor: expandedCat === 'improved' ? 'var(--fb-success-soft)' : 'var(--fb-surface-2)',
                            color: 'var(--fb-success-text)',
                            cursor: 'pointer',
                            fontSize: 12,
                            fontWeight: 700,
                          }}
                        >
                          ↑ {weekAnalysis.improvedCount} improved
                        </button>

                        <button
                          type="button"
                          className="fitbee-btn"
                          onClick={() => toggleWeekCategory(weekIdx, 'neutral')}
                          style={{
                            padding: '9px 6px',
                            borderRadius: 12,
                            border: expandedCat === 'neutral' ? '2px solid var(--fb-text-muted)' : '1px solid var(--fb-border)',
                            backgroundColor: expandedCat === 'neutral' ? 'var(--fb-surface-subtle)' : 'var(--fb-surface-2)',
                            color: 'var(--fb-text-secondary)',
                            cursor: 'pointer',
                            fontSize: 12,
                            fontWeight: 700,
                          }}
                        >
                          → {weekAnalysis.neutralCount} neutral
                        </button>

                        <button
                          type="button"
                          className="fitbee-btn"
                          onClick={() => toggleWeekCategory(weekIdx, 'decreased')}
                          style={{
                            padding: '9px 6px',
                            borderRadius: 12,
                            border: expandedCat === 'decreased' ? '2px solid var(--fb-danger)' : '1px solid var(--fb-border)',
                            backgroundColor: expandedCat === 'decreased' ? 'var(--fb-danger-soft)' : 'var(--fb-surface-2)',
                            color: 'var(--fb-danger-text)',
                            cursor: 'pointer',
                            fontSize: 12,
                            fontWeight: 700,
                          }}
                        >
                          ↓ {weekAnalysis.decreasedCount} decreased
                        </button>
                      </div>

                      {/* Expanded Exercise Detail Bar Charts */}
                      {expandedCat && (
                        <div style={{ marginTop: 14, animation: 'fadeIn 200ms ease' }}>
                          <ExerciseDetailBarChart exercises={filteredEx} type={expandedCat} />
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Concise note for remaining empty weeks if some had no data */}
                {hasInactiveWeeks && (
                  <div className="fitbee-remaining-weeks-empty">
                    The other {inactiveCount === 1 ? 'week had' : 'weeks had'} no data.
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
};
