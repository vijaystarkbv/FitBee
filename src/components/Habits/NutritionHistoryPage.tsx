import React, { useState, useEffect, useCallback } from 'react';
import { Profile, NutritionLog } from '../../types/database.types';
import {
  UserNutritionTargets,
  getUserNutritionTargets,
  fetchNutritionLogsRange,
  buildMonthWeeklySummaries,
  WeekSummary,
  formatDateKey,
} from '../../services/nutritionHistoryService';
import { NutritionCalendar } from './NutritionCalendar';
import { NutritionDayDetailModal } from './NutritionDayDetailModal';
import { WeeklyCalorieChart } from './WeeklyCalorieChart';
import { useClock } from '../../hooks/useClock';

interface NutritionHistoryPageProps {
  profile: Profile;
  onBackToAnalysis: () => void;
}

export const NutritionHistoryPage: React.FC<NutritionHistoryPageProps> = ({
  profile,
  onBackToAnalysis,
}) => {
  const { now } = useClock();
  const todayDateStr = formatDateKey(now);

  // Resolve date-versioned targets for today
  const targets: UserNutritionTargets = getUserNutritionTargets(profile, todayDateStr);

  // Active viewing month initialized from centralized clock
  const [viewDate, setViewDate] = useState<Date>(() => new Date(now.getFullYear(), now.getMonth(), 1));
  const [nutritionMap, setNutritionMap] = useState<Record<string, NutritionLog>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState<{ date: Date; log: NutritionLog | null } | null>(null);

  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const isNextMonthDisabled =
    year > now.getFullYear() || (year === now.getFullYear() && month >= now.getMonth());

  // Load data for the selected month (+ padding days for complete weeks)
  const loadMonthData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      // Fetch from 7 days before start of month to 7 days after end of month to cover all boundary weeks
      const startDate = new Date(year, month, -6);
      const endDate = new Date(year, month + 1, 7);

      const startStr = formatDateKey(startDate);
      const endStr = formatDateKey(endDate);

      const logs = await fetchNutritionLogsRange(profile.id, startStr, endStr, true);
      setNutritionMap(logs);
    } catch (err: any) {
      console.error('Failed to load month nutrition history:', err);
      setLoadError(err?.message || 'Unable to load nutrition records. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [profile.id, year, month]);

  useEffect(() => {
    loadMonthData();
  }, [loadMonthData]);

  // Month navigation handlers
  const handlePrevMonth = () => {
    setViewDate((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    if (isNextMonthDisabled) return;
    setViewDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };

  // Build weekly summaries for this month (with date-versioned targets)
  const weeklySummaries: WeekSummary[] = buildMonthWeeklySummaries(year, month, nutritionMap, targets, profile);

  const monthTitle = viewDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  return (
    <div className="fb-page-container fitbee-page-enter">
      {/* ── Back button ── */}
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
          marginBottom: 18,
        }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M19 12H5M12 19l-7-7 7-7" />
        </svg>
        Back to Analysis
      </button>

      {/* ── Page Header ── */}
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ fontSize: 26, fontWeight: 700, color: 'var(--fb-text)', margin: 0, letterSpacing: '-0.02em' }}>
          Nutrition History
        </h1>
        <p style={{ fontSize: 13.5, color: 'var(--fb-text-secondary)', margin: '4px 0 0', fontWeight: 500 }}>
          Monthly breakdown & consistency calendar for {monthTitle}
        </p>
      </div>

      {loadError && (
        <div
          style={{
            backgroundColor: 'var(--fb-danger-soft)',
            border: '1px solid var(--fb-danger-border)',
            color: 'var(--fb-danger-text)',
            borderRadius: 14,
            padding: '12px 16px',
            marginBottom: 18,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            fontSize: 13,
          }}
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={loadMonthData}
            style={{
              backgroundColor: 'var(--fb-surface)',
              border: '1px solid var(--fb-danger-border)',
              color: 'var(--fb-danger-text)',
              borderRadius: 8,
              padding: '5px 10px',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div style={{ padding: '48px 0', textAlign: 'center', color: 'var(--fb-text-secondary)' }}>
          Loading nutrition records for {monthTitle}...
        </div>
      ) : (
        <div className="fb-two-col-grid" style={{ alignItems: 'start' }}>
          {/* ── Section 1: Monthly Calendar ── */}
          <div>
            <NutritionCalendar
              viewDate={viewDate}
              onPrevMonth={handlePrevMonth}
              onNextMonth={handleNextMonth}
              isNextMonthDisabled={isNextMonthDisabled}
              nutritionMap={nutritionMap}
              targets={targets}
              profile={profile}
              todayDateStr={todayDateStr}
              onSelectDate={(date, log) => setSelectedDay({ date, log })}
            />
          </div>

          {/* ── Section 2: Weekly Summaries in Month ── */}
          <div style={{ marginBottom: 16 }}>
            <h2
              style={{
                fontSize: 12.5,
                fontWeight: 700,
                color: 'var(--fb-text-secondary)',
                textTransform: 'uppercase',
                letterSpacing: '0.07em',
                margin: '0 0 14px',
              }}
            >
              Weekly Breakdowns
            </h2>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {(() => {
                const activeWeeks = weeklySummaries.filter(
                  (w) =>
                    w.hasLogs &&
                    (w.days.some(
                      (d) =>
                        d.date.getMonth() === month &&
                        Boolean(
                          d.log &&
                            ((d.log.total_calories ?? 0) > 0 ||
                              (d.log.total_protein ?? 0) > 0 ||
                              (d.log.total_carbs ?? 0) > 0 ||
                              (d.log.total_fat ?? 0) > 0)
                        )
                    ) ||
                      w.days[3]?.date.getMonth() === month)
                );
                const hasInactiveWeeks = activeWeeks.length > 0 && activeWeeks.length < weeklySummaries.length;
                const inactiveCount = weeklySummaries.length - activeWeeks.length;

                if (activeWeeks.length === 0) {
                  return (
                    <div className="fitbee-empty-month-state">
                      No data was logged this month.
                    </div>
                  );
                }

                return (
                  <>
                    {activeWeeks.map((week) => (
                      <div
                        key={week.weekIndex}
                        className="fb-card fitbee-card-interactive"
                        style={{
                          padding: 20,
                        }}
                      >
                        {/* Week Header */}
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            marginBottom: 14,
                            paddingBottom: 10,
                            borderBottom: '1px solid var(--fb-border)',
                          }}
                        >
                          <h3 style={{ fontSize: 16, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
                            {week.label}
                          </h3>
                          <span
                            style={{
                              fontSize: 12,
                              fontWeight: 600,
                              color: 'var(--fb-accent-text)',
                              backgroundColor: 'var(--fb-accent-soft)',
                              border: '1px solid var(--fb-accent-soft-border)',
                              padding: '4px 8px',
                              borderRadius: 8,
                            }}
                          >
                            {week.loggedCount} {week.loggedCount === 1 ? 'day' : 'days'} logged
                          </span>
                        </div>

                        <div>
                          {/* Macro Average Stats Grid */}
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'repeat(4, 1fr)',
                              gap: 8,
                              marginBottom: 16,
                            }}
                          >
                            {/* Calories */}
                            <div
                              style={{
                                backgroundColor: 'var(--fb-surface-2)',
                                border: '1px solid var(--fb-border)',
                                borderRadius: 12,
                                padding: '10px 8px',
                                textAlign: 'center',
                              }}
                            >
                              <div style={{ fontSize: 11, color: 'var(--fb-text-secondary)', fontWeight: 600 }}>Calories</div>
                              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fb-text)', marginTop: 2 }}>
                                {week.avgCalories}
                              </div>
                              <div style={{ fontSize: 10, color: 'var(--fb-accent-text)', fontWeight: 600, marginTop: 1 }}>
                                avg kcal
                              </div>
                            </div>

                            {/* Protein */}
                            <div
                              style={{
                                backgroundColor: 'var(--fb-surface-2)',
                                border: '1px solid var(--fb-border)',
                                borderRadius: 12,
                                padding: '10px 8px',
                                textAlign: 'center',
                              }}
                            >
                              <div style={{ fontSize: 11, color: 'var(--fb-text-secondary)', fontWeight: 600 }}>Protein</div>
                              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fb-text)', marginTop: 2 }}>
                                {week.avgProtein}g
                              </div>
                              <div style={{ fontSize: 10, color: 'var(--fb-macro-protein)', fontWeight: 600, marginTop: 1 }}>
                                {week.proteinPercent}%
                              </div>
                            </div>

                            {/* Carbs */}
                            <div
                              style={{
                                backgroundColor: 'var(--fb-surface-2)',
                                border: '1px solid var(--fb-border)',
                                borderRadius: 12,
                                padding: '10px 8px',
                                textAlign: 'center',
                              }}
                            >
                              <div style={{ fontSize: 11, color: 'var(--fb-text-secondary)', fontWeight: 600 }}>Carbs</div>
                              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fb-text)', marginTop: 2 }}>
                                {week.avgCarbs}g
                              </div>
                              <div style={{ fontSize: 10, color: 'var(--fb-macro-carbs)', fontWeight: 600, marginTop: 1 }}>
                                {week.carbsPercent}%
                              </div>
                            </div>

                            {/* Fat */}
                            <div
                              style={{
                                backgroundColor: 'var(--fb-surface-2)',
                                border: '1px solid var(--fb-border)',
                                borderRadius: 12,
                                padding: '10px 8px',
                                textAlign: 'center',
                              }}
                            >
                              <div style={{ fontSize: 11, color: 'var(--fb-text-secondary)', fontWeight: 600 }}>Fat</div>
                              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fb-text)', marginTop: 2 }}>
                                {week.avgFat}g
                              </div>
                              <div style={{ fontSize: 10, color: 'var(--fb-macro-fat)', fontWeight: 600, marginTop: 1 }}>
                                {week.fatPercent}%
                              </div>
                            </div>
                          </div>

                          {/* Weekly Trend Chart */}
                          <WeeklyCalorieChart
                            days={week.days}
                            targetCalories={targets.calories}
                            todayDateStr={todayDateStr}
                          />
                        </div>
                      </div>
                    ))}

                    {/* Concise note for remaining empty weeks if some had no data */}
                    {hasInactiveWeeks && (
                      <div className="fitbee-remaining-weeks-empty">
                        The other {inactiveCount === 1 ? 'week had' : 'weeks had'} no data.
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ── Day Detail Modal ── */}
      {selectedDay && (
        <NutritionDayDetailModal
          date={selectedDay.date}
          dateStr={formatDateKey(selectedDay.date)}
          log={selectedDay.log}
          targets={getUserNutritionTargets(profile, formatDateKey(selectedDay.date))}
          profile={profile}
          userId={profile.id}
          onClose={() => setSelectedDay(null)}
        />
      )}
    </div>
  );
};
