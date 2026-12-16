import React, { useState, useEffect, useCallback } from 'react';
import { Profile } from '../../types/database.types';
import {
  fetchUserPlannedSchedule,
  fetchMonthlyWorkoutHistory,
  MonthlyWorkoutSummary,
  WorkoutDayStatus,
  formatDateKey,
} from '../../services/workoutHistoryService';
import { WorkoutCalendar } from './WorkoutCalendar';
import { WorkoutDayDetailModal } from './WorkoutDayDetailModal';
import { useClock } from '../../hooks/useClock';

interface WorkoutHistoryPageProps {
  profile: Profile;
  onBackToAnalysis: () => void;
}

export const WorkoutHistoryPage: React.FC<WorkoutHistoryPageProps> = ({
  profile,
  onBackToAnalysis,
}) => {
  const { now } = useClock();
  const todayDateStr = formatDateKey(now);

  // Month navigation state
  const [viewDate, setViewDate] = useState<Date>(new Date(now.getFullYear(), now.getMonth(), 1));
  const [summary, setSummary] = useState<MonthlyWorkoutSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  // Selected Day Modal state
  const [selectedDayModal, setSelectedDayModal] = useState<{
    date: Date;
    status: WorkoutDayStatus;
    isPlanned: boolean;
    log: any | null;
    isPartiallyCompleted?: boolean;
    completedCount?: number;
    totalCount?: number;
  } | null>(null);

  const loadMonthlyData = useCallback(async () => {
    setLoading(true);
    try {
      const plannedSchedule = await fetchUserPlannedSchedule(profile.id);
      const data = await fetchMonthlyWorkoutHistory(
        profile.id,
        viewDate.getFullYear(),
        viewDate.getMonth(),
        plannedSchedule,
        now
      );
      setSummary(data);
    } catch (err) {
      console.error('Failed to load monthly workout history:', err);
    } finally {
      setLoading(false);
    }
  }, [profile.id, viewDate.getFullYear(), viewDate.getMonth(), now]);

  useEffect(() => {
    loadMonthlyData();
  }, [loadMonthlyData]);

  const isNextMonthDisabled =
    viewDate.getFullYear() > now.getFullYear() ||
    (viewDate.getFullYear() === now.getFullYear() && viewDate.getMonth() >= now.getMonth());

  const handlePrevMonth = () => {
    setViewDate((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    if (isNextMonthDisabled) return;
    setViewDate((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1));
  };

  const handleSelectDate = (
    date: Date,
    status: WorkoutDayStatus,
    isPlanned: boolean,
    log: any | null,
    isPartiallyCompleted?: boolean,
    completedCount?: number,
    totalCount?: number
  ) => {
    setSelectedDayModal({
      date,
      status,
      isPlanned,
      log,
      isPartiallyCompleted,
      completedCount,
      totalCount,
    });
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
          Workout History
        </h1>
        <p style={{ fontSize: 13.5, color: 'var(--fb-text-secondary)', margin: '4px 0 0', fontWeight: 500 }}>
          Monthly workout logs and scheduled routine tracking
        </p>
      </div>

      <div className="fb-two-col-grid" style={{ alignItems: 'start' }}>
        {/* Left column on Desktop: Monthly Summary + Legend */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* ── Monthly Summary Card ── */}
          <div
            className="fb-card"
            style={{
              padding: '22px 20px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 14 }}>
              <h2 style={{ fontSize: 18, fontWeight: 750, color: 'var(--fb-text)', margin: 0 }}>
                {summary?.monthLabel || 'Monthly Summary'}
              </h2>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-streak)' }}>
                {summary?.completionRate ?? 0}% completed
              </span>
            </div>

            {loading ? (
              <div style={{ padding: '20px 0', textAlign: 'center', color: 'var(--fb-text-secondary)', fontSize: 13 }}>
                Loading monthly summary...
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {/* Workouts Completed / Planned */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    backgroundColor: 'var(--fb-surface-2)',
                    padding: '12px 14px',
                    borderRadius: 12,
                    border: '1px solid var(--fb-border)',
                  }}
                >
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>
                    Workouts completed
                  </span>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
                    <span style={{ fontSize: 16, fontWeight: 800, color: 'var(--fb-text)' }}>
                      {summary?.workoutsCompleted ?? 0}
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--fb-text-secondary)' }}>
                      / {summary?.plannedWorkouts ?? 0} planned
                    </span>
                  </div>
                </div>

                {/* Exercises Performed & Sets Completed */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
                  <div
                    style={{
                      backgroundColor: 'var(--fb-surface-2)',
                      padding: '12px 14px',
                      borderRadius: 12,
                      border: '1px solid var(--fb-border)',
                      textAlign: 'center',
                    }}
                  >
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', textTransform: 'uppercase' }}>
                      Exercises performed
                    </span>
                    <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--fb-text)', marginTop: 2 }}>
                      {summary?.exercisesPerformed ?? 0}
                    </div>
                  </div>

                  <div
                    style={{
                      backgroundColor: 'var(--fb-surface-2)',
                      padding: '12px 14px',
                      borderRadius: 12,
                      border: '1px solid var(--fb-border)',
                      textAlign: 'center',
                    }}
                  >
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', textTransform: 'uppercase' }}>
                      Sets completed
                    </span>
                    <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--fb-text)', marginTop: 2 }}>
                      {summary?.setsCompleted ?? 0}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* ── Calendar Status Legend ── */}
          <div
            className="fb-card"
            style={{
              padding: '16px 20px',
            }}
          >
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Calendar Status
            </span>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10, marginTop: 12 }}>
              {/* Completed Planned */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    backgroundColor: 'var(--fb-success)',
                    display: 'inline-block',
                  }}
                />
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text)' }}>
                  Completed workout
                </span>
              </div>

              {/* Missed Planned */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    backgroundColor: 'var(--fb-danger)',
                    display: 'inline-block',
                  }}
                />
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text)' }}>
                  Missed planned
                </span>
              </div>

              {/* Extra Workout */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    backgroundColor: 'var(--fb-info)',
                    display: 'inline-block',
                  }}
                />
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text)' }}>
                  Extra workout
                </span>
              </div>

              {/* Pending Today / Upcoming */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    backgroundColor: 'var(--fb-warning)',
                    display: 'inline-block',
                  }}
                />
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text)' }}>
                  Pending today
                </span>
              </div>

              {/* Upcoming Scheduled */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    backgroundColor: '#38BDF8',
                    display: 'inline-block',
                  }}
                />
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text)' }}>
                  Upcoming planned
                </span>
              </div>

              {/* Rest Day */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    backgroundColor: 'var(--fb-border-strong)',
                    display: 'inline-block',
                  }}
                />
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text)' }}>
                  Rest / no workout
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right column on Desktop: Monthly Calendar with Seamless Capsules */}
        <div>
          <WorkoutCalendar
            viewDate={viewDate}
            onPrevMonth={handlePrevMonth}
            onNextMonth={handleNextMonth}
            isNextMonthDisabled={isNextMonthDisabled}
            dailyMap={summary?.dailyMap || {}}
            todayDateStr={todayDateStr}
            onSelectDate={handleSelectDate}
          />
        </div>
      </div>

      {/* ── Day Detail Modal ── */}
      {selectedDayModal && (
        <WorkoutDayDetailModal
          isOpen={Boolean(selectedDayModal)}
          onClose={() => setSelectedDayModal(null)}
          date={selectedDayModal.date}
          status={selectedDayModal.status}
          isPlanned={selectedDayModal.isPlanned}
          log={selectedDayModal.log}
          isPartiallyCompleted={selectedDayModal.isPartiallyCompleted}
          completedCount={selectedDayModal.completedCount}
          totalCount={selectedDayModal.totalCount}
        />
      )}
    </div>
  );
};
