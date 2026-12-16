import React, { useState, useEffect, useCallback } from 'react';
import { Profile } from '../../types/database.types';
import {
  getWeekBoundaries,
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

interface WorkoutAnalysisSectionProps {
  profile: Profile;
  onViewWorkoutProgress: () => void;
  onViewWorkoutHistory: () => void;
  onStartExtraWorkout?: () => void;
}

export const WorkoutAnalysisSection: React.FC<WorkoutAnalysisSectionProps> = ({
  profile,
  onViewWorkoutProgress,
  onViewWorkoutHistory,
  onStartExtraWorkout,
}) => {
  const { now } = useClock();

  // Weekly boundaries around current clock
  const { monday, sunday, days } = getWeekBoundaries(now);
  const mondayStr = formatDateKey(monday);
  const sundayStr = formatDateKey(sunday);

  // Previous week boundaries for relative baseline comparison
  const prevMonday = new Date(monday);
  prevMonday.setDate(monday.getDate() - 7);
  const prevSunday = new Date(sunday);
  prevSunday.setDate(sunday.getDate() - 7);
  const prevMondayStr = formatDateKey(prevMonday);
  const prevSundayStr = formatDateKey(prevSunday);
  const todayKey = formatDateKey(now);

  const [loading, setLoading] = useState<boolean>(true);
  const [analysis, setAnalysis] = useState<WorkoutWeekAnalysis | null>(null);

  // Expanded category: null | 'improved' | 'neutral' | 'decreased'
  const [expandedCategory, setExpandedCategory] = useState<'improved' | 'neutral' | 'decreased' | null>(null);

  const loadWeeklyData = useCallback(async () => {
    setLoading(true);
    try {
      const [plannedSchedule, currentLogs, prevLogs, masterMap, templateVersions, tmplRes] = await Promise.all([
        fetchUserPlannedSchedule(profile.id),
        fetchWorkoutLogsForRange(profile.id, mondayStr, sundayStr),
        fetchWorkoutLogsForRange(profile.id, prevMondayStr, prevSundayStr),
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

      const result = calculateWeeklyWorkoutAnalysis(
        days,
        currentLogs,
        prevLogs,
        plannedSchedule,
        now,
        masterMap,
        templateVersions,
        profile.id,
        fallbackTemplateDays
      );

      setAnalysis(result);
    } catch (err) {
      console.error('Failed to load weekly workout analysis:', err);
    } finally {
      setLoading(false);
    }
  }, [profile.id, mondayStr, sundayStr, prevMondayStr, prevSundayStr, todayKey]);

  useEffect(() => {
    loadWeeklyData();
  }, [loadWeeklyData]);

  const toggleCategory = (cat: 'improved' | 'neutral' | 'decreased') => {
    setExpandedCategory((prev) => (prev === cat ? null : cat));
  };

  const getFilteredExercises = (cat: 'improved' | 'neutral' | 'decreased'): ExercisePerformanceComparison[] => {
    if (!analysis) return [];
    return analysis.exerciseComparisons.filter((ex) => ex.classification === cat);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* ── Section Header ── */}
      <div>
        <span
          style={{
            fontSize: 12,
            fontWeight: 750,
            textTransform: 'uppercase',
            letterSpacing: '0.08em',
            color: 'var(--fb-streak)',
          }}
        >
          Workout Logs
        </span>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 2 }}>
          <h2 style={{ fontSize: 20, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
            Workout Activity
          </h2>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>
            {analysis?.dateRangeLabel || 'This Week'}
          </span>
        </div>
      </div>

      {/* ── Main Workout Analysis Card ── */}
      <div
        className="fb-card"
        style={{
          padding: 24,
        }}
      >
        {loading ? (
          <div style={{ padding: '36px 0', textAlign: 'center', color: 'var(--fb-text-secondary)', fontSize: 14 }}>
            Loading weekly workout analysis...
          </div>
        ) : !analysis ? (
          <div style={{ padding: '24px', textAlign: 'center', color: 'var(--fb-text-secondary)' }}>
            Unable to load workout analysis.
          </div>
        ) : (
          <div>
            <div className="fb-two-col-grid" style={{ alignItems: 'start' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {/* ── 1. Weekly Workout Activity Dots ── */}
                <div
                  style={{
                    backgroundColor: 'var(--fb-surface-2)',
                    borderRadius: 16,
                    padding: '16px 14px',
                    border: '1px solid var(--fb-border)',
                  }}
                >
                  {/* Day Dots Grid */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(7, 1fr)',
                      textAlign: 'center',
                      gap: 4,
                      marginBottom: 10,
                    }}
                  >
                    {analysis.days.map((d, idx) => {
                      let dotColor = 'var(--fb-surface-subtle)';
                      let dotBorder = '1px solid var(--fb-border)';

                      if (d.status === 'COMPLETED') {
                        dotColor = 'var(--fb-streak)';
                        dotBorder = 'none';
                      } else if (d.status === 'EXTRA') {
                        dotColor = 'var(--fb-info)';
                        dotBorder = 'none';
                      } else if (d.status === 'MISSED') {
                        dotColor = 'var(--fb-surface)';
                        dotBorder = '2px solid var(--fb-danger)';
                      } else if (d.status === 'PENDING') {
                        dotColor = 'var(--fb-warning-soft)';
                        dotBorder = '2px solid var(--fb-warning)';
                      } else if (d.status === 'UPCOMING' || d.isPlanned) {
                        dotColor = 'var(--fb-surface)';
                        dotBorder = '2px solid var(--fb-streak)';
                      }

                      return (
                        <div
                          key={idx}
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: 8,
                          }}
                        >
                          {/* Circle Indicator */}
                          <div
                            style={{
                              width: 16,
                              height: 16,
                              borderRadius: '50%',
                              backgroundColor: dotColor,
                              border: dotBorder,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              transition: 'all 200ms ease',
                            }}
                          />
                          {/* Day Label */}
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 700,
                              color: d.isPlanned ? 'var(--fb-text)' : 'var(--fb-text-muted)',
                            }}
                          >
                            {d.dayLabel}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Legend & Summary text */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingTop: 10,
                      borderTop: '1px dashed var(--fb-border)',
                      fontSize: 11,
                      fontWeight: 600,
                      color: 'var(--fb-text-secondary)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {analysis.plannedDaysCount === 0 ? (
                        <span>○ No routine scheduled</span>
                      ) : (
                        <>
                          <span>🟠 Workout day</span>
                          <span>·</span>
                          <span>○ Non-workout day</span>
                        </>
                      )}
                    </div>
                    {analysis.extraWorkoutsCount > 0 && (
                      <span style={{ color: 'var(--fb-info)' }}>🔵 Extra ({analysis.extraWorkoutsCount})</span>
                    )}
                  </div>

                  {/* Planned vs Completed Stats */}
                  <div style={{ marginTop: 12, display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                    <div>
                      <div style={{ fontSize: 16, fontWeight: 750, color: 'var(--fb-text)' }}>
                        {analysis.totalWorkouts} {analysis.totalWorkouts === 1 ? 'workout' : 'workouts'}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--fb-text-secondary)', marginTop: 1 }}>
                        {analysis.plannedDaysCount === 0
                          ? 'No planned workout schedule'
                          : `${analysis.completedPlannedCount} / ${analysis.plannedDaysCount} planned workouts completed`}
                      </div>
                    </div>

                    {onStartExtraWorkout && (
                      <button
                        type="button"
                        onClick={onStartExtraWorkout}
                        style={{
                          height: 32,
                          padding: '0 12px',
                          borderRadius: 999,
                          backgroundColor: 'var(--fb-info-soft)',
                          border: '1px solid var(--fb-info-border)',
                          color: 'var(--fb-info)',
                          fontFamily: 'inherit',
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                          flexShrink: 0,
                          transition: 'all 180ms ease',
                        }}
                      >
                        <span>+ Extra Workout</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* ── 3. Summary Metrics: Workouts, Exercises, Sets ── */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: 10,
                  }}
                >
                  <div
                    style={{
                      backgroundColor: 'var(--fb-surface-2)',
                      borderRadius: 14,
                      padding: '12px 10px',
                      border: '1px solid var(--fb-border)',
                      textAlign: 'center',
                    }}
                  >
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', textTransform: 'uppercase' }}>
                      Workouts
                    </span>
                    <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--fb-text)', marginTop: 2 }}>
                      {analysis.totalWorkouts}
                    </div>
                  </div>

                  <div
                    style={{
                      backgroundColor: 'var(--fb-surface-2)',
                      borderRadius: 14,
                      padding: '12px 10px',
                      border: '1px solid var(--fb-border)',
                      textAlign: 'center',
                    }}
                  >
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', textTransform: 'uppercase' }}>
                      Exercises
                    </span>
                    <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--fb-text)', marginTop: 2 }}>
                      {analysis.totalExercises}
                    </div>
                  </div>

                  <div
                    style={{
                      backgroundColor: 'var(--fb-surface-2)',
                      borderRadius: 14,
                      padding: '12px 10px',
                      border: '1px solid var(--fb-border)',
                      textAlign: 'center',
                    }}
                  >
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', textTransform: 'uppercase' }}>
                      Sets
                    </span>
                    <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--fb-text)', marginTop: 2 }}>
                      {analysis.totalSets}
                    </div>
                  </div>
                </div>

                {/* ── 5. Navigation Action Buttons ── */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <button
                    type="button"
                    onClick={onViewWorkoutProgress}
                    style={{
                      width: '100%',
                      height: 46,
                      borderRadius: 14,
                      backgroundColor: 'var(--fb-surface-2)',
                      border: '1px solid var(--fb-border)',
                      color: 'var(--fb-text)',
                      fontFamily: 'inherit',
                      fontSize: 14,
                      fontWeight: 650,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '0 16px',
                      transition: 'all 180ms cubic-bezier(0.4, 0, 0.2, 1)',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.backgroundColor = 'var(--fb-surface-hover)';
                      e.currentTarget.style.transform = 'translateY(-1px)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = 'var(--fb-surface-2)';
                      e.currentTarget.style.transform = 'translateY(0)';
                    }}
                  >
                    <span>View workout progress</span>
                    <span style={{ color: 'var(--fb-streak)', fontSize: 16 }}>→</span>
                  </button>

                  <button
                    type="button"
                    onClick={onViewWorkoutHistory}
                    style={{
                      width: '100%',
                      height: 46,
                      borderRadius: 14,
                      backgroundColor: 'var(--fb-surface-2)',
                      border: '1px solid var(--fb-border)',
                      color: 'var(--fb-text)',
                      fontFamily: 'inherit',
                      fontSize: 14,
                      fontWeight: 650,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '0 16px',
                      transition: 'all 180ms cubic-bezier(0.4, 0, 0.2, 1)',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.backgroundColor = 'var(--fb-surface-hover)';
                      e.currentTarget.style.transform = 'translateY(-1px)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = 'var(--fb-surface-2)';
                      e.currentTarget.style.transform = 'translateY(0)';
                    }}
                  >
                    <span>View workout history</span>
                    <span style={{ color: 'var(--fb-streak)', fontSize: 16 }}>→</span>
                  </button>
                </div>
              </div>

              {/* Right Column: Weekly Performance Graph + Breakdown Pills */}
              <div>
                <div style={{ marginBottom: 18 }}>
                  <div style={{ marginBottom: 12 }}>
                    <h3 style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
                      Weekly Performance
                    </h3>
                    <p style={{ fontSize: 12, color: 'var(--fb-text-secondary)', margin: '2px 0 0' }}>
                      {analysis.isBaselineOnly
                        ? 'Baseline week (100%) — establishing initial performance'
                        : 'Progressive overload relative to previous week baseline'}
                    </p>
                  </div>

                  <WorkoutPerformanceGraph
                    dayPoints={analysis.dayPoints}
                    isBaselineOnly={analysis.isBaselineOnly}
                  />
                </div>

                <div>
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Performance Breakdown
                  </span>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginTop: 8 }}>
                    <button
                      type="button"
                      onClick={() => toggleCategory('improved')}
                      style={{
                        padding: '10px 10px',
                        borderRadius: 12,
                        border: expandedCategory === 'improved' ? '2px solid var(--fb-success)' : '1px solid var(--fb-border)',
                        backgroundColor: expandedCategory === 'improved' ? 'var(--fb-success-soft)' : 'var(--fb-surface-2)',
                        color: 'var(--fb-success-text)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 2,
                        transition: 'all 180ms ease',
                      }}
                    >
                      <span style={{ fontSize: 15, fontWeight: 800 }}>↑ {analysis.improvedCount}</span>
                      <span style={{ fontSize: 11, fontWeight: 600 }}>improved</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleCategory('neutral')}
                      style={{
                        padding: '10px 10px',
                        borderRadius: 12,
                        border: expandedCategory === 'neutral' ? '2px solid var(--fb-text-muted)' : '1px solid var(--fb-border)',
                        backgroundColor: expandedCategory === 'neutral' ? 'var(--fb-surface-subtle)' : 'var(--fb-surface-2)',
                        color: 'var(--fb-text-secondary)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 2,
                        transition: 'all 180ms ease',
                      }}
                    >
                      <span style={{ fontSize: 15, fontWeight: 800 }}>→ {analysis.neutralCount}</span>
                      <span style={{ fontSize: 11, fontWeight: 600 }}>unchanged</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleCategory('decreased')}
                      style={{
                        padding: '10px 10px',
                        borderRadius: 12,
                        border: expandedCategory === 'decreased' ? '2px solid var(--fb-danger)' : '1px solid var(--fb-border)',
                        backgroundColor: expandedCategory === 'decreased' ? 'var(--fb-danger-soft)' : 'var(--fb-surface-2)',
                        color: 'var(--fb-danger-text)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 2,
                        transition: 'all 180ms ease',
                      }}
                    >
                      <span style={{ fontSize: 15, fontWeight: 800 }}>↓ {analysis.decreasedCount}</span>
                      <span style={{ fontSize: 11, fontWeight: 600 }}>decreased</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {expandedCategory && (
              <div style={{ marginTop: 20, paddingTop: 18, borderTop: '1px solid var(--fb-border)', animation: 'fadeIn 200ms ease' }}>
                <ExerciseDetailBarChart
                  exercises={getFilteredExercises(expandedCategory)}
                  type={expandedCategory}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
