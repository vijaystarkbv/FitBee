import { Habit, HabitLog, HabitSession, HabitTrackingPeriod } from '../../../types/database.types';

export type FocusPacerPreset = null | 25 | 45 | 90;
export type HeatTier = 0 | 1 | 2 | 3 | 4;

export interface DayAnalyticsCell {
  dateStr: string;
  dayOfMonth: number;
  date: Date;
  actualSeconds: number;
  targetSeconds: number;
  completionRatio: number;
  isCompleted: boolean;
  isFuture: boolean;
  isToday: boolean;
  isPaused?: boolean; // Inside an archived gap / before first tracking period
  tier: HeatTier;
  log: HabitLog | null;
  sessions: HabitSession[];
}

export interface MonthlyHabitAnalytics {
  habitId: string;
  habitType: Habit['type'];
  year: number;
  month: number; // 0-indexed (0 = Jan, 11 = Dec)
  daysInMonth: number;
  activeEligibleDays: number; // Days inside active tracking periods (excludes archived gaps)
  trackingPeriods: HabitTrackingPeriod[];
  isCurrentMonth: boolean;
  monthLabel: string; // e.g., "Nov 2026"
  days: DayAnalyticsCell[];
  kpis: {
    goalStreak: number;
    bestStreak: number;
    activeDays: number;
    goalHitDays: number;
    totalSeconds: number;
    prevMonthTotalSeconds: number;
    deltaPctVsPrevMonth: number | null;
    peakFocusHourRange: string | null;
    avgSessionSeconds: number;
    totalSessionsCount: number;
  };
  chartMaxSeconds: number;
  targetSeconds: number;
}

export interface SevenDayRhythmPoint {
  dateStr: string;
  dayShortLabel: string; // M, T, W, TH, F, S, SU
  completedRatio: number; // 0..1 average across active habits
  completedCount: number;
  totalHabitsCount: number;
  isToday: boolean;
}

export interface DiscardedSessionSnapshot {
  habit: Habit;
  dateStr: string;
  startedAtIso: string;
  endedAtIso: string;
  durationSeconds: number;
  note: string | null;
}
