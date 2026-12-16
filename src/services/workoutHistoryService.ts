import { supabase } from './supabaseClient';
import { MasterExercise } from '../types/database.types';
import {
  ExerciseBenchmark,
  LastSessionSetBenchmark,
  SessionSet,
} from '../components/Workout/logger/workoutLogger.types';
import {
  getUserTemplateVersions,
  getActiveTemplateVersionForDateSync,
  getEffectiveScheduleForDateSync,
} from './workoutTemplateVersionService';

export type WorkoutDayStatus = 'COMPLETED' | 'MISSED' | 'REST' | 'EXTRA' | 'PENDING' | 'UPCOMING' | 'NONE';

export interface SetDataItem {
  setNumber: number;
  weight?: number;
  reps?: number;
  seconds?: number;
}

export interface ExercisePerformanceComparison {
  exerciseId: string;
  exerciseName: string;
  category: string;
  trackingType: 'reps' | 'timer';
  isWeighted: boolean;
  previousScore: number;
  currentScore: number;
  performancePct: number;
  classification: 'improved' | 'neutral' | 'decreased';
  displayText: string;
  currentSummary: string;
  previousSummary: string;
  changeExplanation: string;
  prevSetsList: SetDataItem[];
  currSetsList: SetDataItem[];
  historicalTrend?: number[];
}


export interface DayPerformancePoint {
  dateStr: string;
  dayName: string;
  dayOfWeek: number; // 0=Sun, 1=Mon...
  dayLabel: string; // 'M', 'T', 'W', etc.
  performancePct: number;
  comparableExerciseCount: number;
  isComparable: boolean;
  exerciseNames: string[];
}

export interface DayWorkoutSummary {
  date: Date;
  dateStr: string;
  dayLabel: string; // M, T, W, TH, F, S, SU
  fullDayName: string;
  isPlanned: boolean;
  isCompleted: boolean;
  isExtra: boolean;
  isPastOrToday: boolean;
  status: WorkoutDayStatus;
  log: any | null;
}

export interface WorkoutWeekAnalysis {
  monday: Date;
  sunday: Date;
  dateRangeLabel: string;
  days: DayWorkoutSummary[];
  plannedDaysCount: number;
  completedPlannedCount: number;
  extraWorkoutsCount: number;
  totalWorkouts: number;
  totalExercises: number;
  totalSets: number;
  dayPoints: DayPerformancePoint[];
  hasComparableData: boolean;
  isBaselineOnly: boolean;
  improvedCount: number;
  neutralCount: number;
  decreasedCount: number;
  exerciseComparisons: ExercisePerformanceComparison[];
}

export interface MonthlyWorkoutSummary {
  year: number;
  month: number;
  monthLabel: string;
  workoutsCompleted: number;
  plannedWorkouts: number;
  completionRate: number;
  exercisesPerformed: number;
  setsCompleted: number;
  dailyMap: Record<
    string,
    {
      status: WorkoutDayStatus;
      log: any | null;
      isPlanned: boolean;
      isPartiallyCompleted?: boolean;
      completedCount?: number;
      totalCount?: number;
    }
  >;
}

export const SHORT_WEEKDAY_LABELS = ['SU', 'M', 'T', 'W', 'TH', 'F', 'S'];
export const FULL_WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

export interface WorkoutDayCompletionResult {
  isScheduled: boolean;
  totalScheduledExercises: number;
  requiredExercises: number;
  completedScheduledExercises: number;
  completionPercentage: number;
  isCompleted: boolean;
  isFullyCompleted: boolean;
  isPartiallyCompleted: boolean;
  hasAnyWorkout: boolean;
  isExtraOnly: boolean;
  status: WorkoutDayStatus;
  scheduledDayName: string | null;
  scheduledExerciseNames: string[];
  completedExerciseNames: string[];
  extraExerciseNames: string[];
}

/**
 * Authoritative Canonical Workout Completion Calculator.
 * Evaluates whether logged workout activity sufficiently fulfills the scheduled workout template for a date.
 * Rule:
 * - 85% threshold with standard rounding (0.1-0.4 down, 0.5-0.9 up):
 *   requiredExercises = Math.max(1, Math.round(totalScheduledExercises * 0.85))
 *   (e.g., 8 exercises -> 7; 3 exercises -> 3; 4 exercises -> 3).
 * - Matches exercises using stable master exercise IDs (with name fallback).
 * - Extra unrelated exercises do not satisfy the template, nor do they hurt completion.
 */
export function calculateWorkoutDayCompletion(
  targetDate: Date,
  activeVersion: any | null,
  dayLogs: any[],
  isPastOrToday: boolean,
  fallbackTemplateDays?: any[],
  isToday = false
): WorkoutDayCompletionResult {
  const dayOfWeek = targetDate.getDay();
  const weekdayName = FULL_WEEKDAY_NAMES[dayOfWeek].toLowerCase();

  const hasActiveTemplate = activeVersion !== null;
  if (!hasActiveTemplate) {
    const hasSets = (dayLogs || []).some(
      (l) => l.workout_log_sets && l.workout_log_sets.length > 0
    );
    return {
      isScheduled: false,
      totalScheduledExercises: 0,
      requiredExercises: 0,
      completedScheduledExercises: 0,
      completionPercentage: 0,
      isCompleted: false,
      isFullyCompleted: false,
      isPartiallyCompleted: false,
      hasAnyWorkout: hasSets,
      isExtraOnly: hasSets,
      status: hasSets ? 'EXTRA' : 'NONE',
      scheduledDayName: null,
      scheduledExerciseNames: [],
      completedExerciseNames: [],
      extraExerciseNames: [],
    };
  }

  const scheduledDays = (activeVersion.scheduled_days || []).map((d: string) => d.trim().toLowerCase());
  const isScheduled = scheduledDays.includes(weekdayName);

  if (!isScheduled) {
    const hasSets = (dayLogs || []).some(
      (l) => l.workout_log_sets && l.workout_log_sets.length > 0
    );
    return {
      isScheduled: false,
      totalScheduledExercises: 0,
      requiredExercises: 0,
      completedScheduledExercises: 0,
      completionPercentage: 0,
      isCompleted: false,
      isFullyCompleted: false,
      isPartiallyCompleted: false,
      hasAnyWorkout: hasSets,
      isExtraOnly: hasSets,
      status: hasSets ? 'EXTRA' : 'REST',
      scheduledDayName: null,
      scheduledExerciseNames: [],
      completedExerciseNames: [],
      extraExerciseNames: [],
    };
  }

  // Scheduled day: Resolve required exercises from days_config
  const dayConfig = (activeVersion.days_config || []).find(
    (d: any) => d.day_name && d.day_name.trim().toLowerCase() === weekdayName && d.is_enabled !== false
  );

  let scheduledExercises = dayConfig?.exercises || [];
  if (scheduledExercises.length === 0 && fallbackTemplateDays && fallbackTemplateDays.length > 0) {
    const fbDay = fallbackTemplateDays.find(
      (d: any) => (d.day_name || d.name || '').trim().toLowerCase() === weekdayName
    );
    if (fbDay && fbDay.workout_template_exercises) {
      scheduledExercises = fbDay.workout_template_exercises;
    }
  }

  const scheduledExIdSet = new Set<string>();
  const scheduledExNameMap = new Map<string, string>(); // lowercaseName -> displayName
  const scheduledNamesList: string[] = [];

  scheduledExercises.forEach((e: any) => {
    if (e.exercise_id) scheduledExIdSet.add(e.exercise_id);
    const dName =
      e.master_exercises?.exercise_name ||
      e.exercise?.exercise_name ||
      e.exercise_name ||
      e.name ||
      '';
    if (dName) {
      const lower = dName.trim().toLowerCase();
      scheduledExNameMap.set(lower, dName);
      if (!scheduledNamesList.includes(dName)) scheduledNamesList.push(dName);
    }
  });

  const totalScheduledExercises = Math.max(
    scheduledExIdSet.size,
    scheduledNamesList.length
  );

  // Rounding threshold:
  // Math.round(totalScheduledExercises * 0.85):
  // 0.1-0.4 rounds down, 0.5-0.9 rounds up
  // E.g., 8 * 0.85 = 6.8 -> 7; 3 * 0.85 = 2.55 -> 3; 4 * 0.85 = 3.4 -> 3
  const requiredExercises =
    totalScheduledExercises > 0 ? Math.max(1, Math.round(totalScheduledExercises * 0.85)) : 0;

  // Extract completed sets and exercises from dayLogs
  const loggedExIds = new Set<string>();
  const loggedExNames = new Map<string, string>(); // lower -> display

  (dayLogs || []).forEach((l) => {
    (l.workout_log_sets || []).forEach((s: any) => {
      const hasReps = s.reps_completed !== null && Number(s.reps_completed) > 0;
      const hasTime = s.duration_seconds !== null && Number(s.duration_seconds) > 0;
      const hasWeight = Number(s.weight_kg) > 0;
      const isValidSet = hasReps || hasTime || hasWeight || Boolean(s.id);

      if (isValidSet) {
        if (s.exercise_id) loggedExIds.add(s.exercise_id);
        const name = (s.exercise_name || '').trim();
        if (name) loggedExNames.set(name.toLowerCase(), name);
      }
    });
  });

  // Match logged exercises against scheduled template exercises
  const completedNames: string[] = [];
  const extraNames: string[] = [];

  if (scheduledExIdSet.size > 0) {
    scheduledExercises.forEach((e: any) => {
      const exId = e.exercise_id;
      const dName =
        e.master_exercises?.exercise_name ||
        e.exercise?.exercise_name ||
        e.exercise_name ||
        e.name ||
        exId;
      if (exId && loggedExIds.has(exId)) {
        if (!completedNames.includes(dName)) completedNames.push(dName);
      } else if (dName && loggedExNames.has(dName.trim().toLowerCase())) {
        if (!completedNames.includes(dName)) completedNames.push(dName);
      }
    });
  } else {
    scheduledNamesList.forEach((name) => {
      if (loggedExNames.has(name.toLowerCase())) {
        if (!completedNames.includes(name)) completedNames.push(name);
      }
    });
  }

  // Find extra exercises performed that are not in the template
  loggedExNames.forEach((dName, lower) => {
    if (!scheduledExNameMap.has(lower) && !completedNames.includes(dName)) {
      extraNames.push(dName);
    }
  });

  const completedScheduledExercises = completedNames.length;
  const completionPercentage =
    totalScheduledExercises > 0
      ? Math.min(100, Math.round((completedScheduledExercises / totalScheduledExercises) * 100))
      : 0;

  const isCompleted =
    totalScheduledExercises > 0 && completedScheduledExercises >= requiredExercises;
  const isFullyCompleted =
    totalScheduledExercises > 0 && completedScheduledExercises >= totalScheduledExercises;
  const isPartiallyCompleted = isCompleted && !isFullyCompleted;

  const hasAnyWorkout = loggedExIds.size > 0 || loggedExNames.size > 0;
  const isExtraOnly = hasAnyWorkout && completedScheduledExercises === 0;

  let status: WorkoutDayStatus = 'REST';
  if (isCompleted) {
    status = 'COMPLETED';
  } else if (isExtraOnly) {
    status = 'EXTRA';
  } else if (isToday) {
    status = 'PENDING';
  } else if (!isPastOrToday) {
    status = 'UPCOMING';
  } else {
    status = 'MISSED';
  }

  return {
    isScheduled: true,
    totalScheduledExercises,
    requiredExercises,
    completedScheduledExercises,
    completionPercentage,
    isCompleted,
    isFullyCompleted,
    isPartiallyCompleted,
    hasAnyWorkout,
    isExtraOnly,
    status,
    scheduledDayName: dayConfig?.day_name || weekdayName,
    scheduledExerciseNames: scheduledNamesList,
    completedExerciseNames: completedNames,
    extraExerciseNames: extraNames,
  };
}

/**
 * Format a Date object to 'YYYY-MM-DD'
 */
export function formatDateKey(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Gets Monday-to-Sunday boundaries for any date.
 */
export function getWeekBoundaries(centerDate: Date): { monday: Date; sunday: Date; days: Date[] } {
  const d = new Date(centerDate.getFullYear(), centerDate.getMonth(), centerDate.getDate());
  const dayOfWeek = d.getDay();
  // Monday is 1; if Sunday (0), diff is -6
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

  const monday = new Date(d);
  monday.setDate(d.getDate() + diffToMonday);
  monday.setHours(0, 0, 0, 0);

  const days: Date[] = [];
  for (let i = 0; i < 7; i++) {
    const day = new Date(monday);
    day.setDate(monday.getDate() + i);
    day.setHours(0, 0, 0, 0);
    days.push(day);
  }

  const sunday = new Date(days[6]);
  sunday.setHours(23, 59, 59, 999);

  return { monday, sunday, days };
}

/**
 * Format date range label: "Sep 1 – Sep 7" or "Aug 31 – Sep 6, 2026"
 */
export function formatWeekDateRange(monday: Date, sunday: Date, includeYear = false): string {
  const startMonth = monday.toLocaleDateString('en-US', { month: 'short' });
  const endMonth = sunday.toLocaleDateString('en-US', { month: 'short' });
  const yearStr = sunday.getFullYear();

  if (startMonth === endMonth) {
    return includeYear
      ? `${startMonth} ${monday.getDate()} – ${sunday.getDate()}, ${yearStr}`
      : `${startMonth} ${monday.getDate()} – ${sunday.getDate()}`;
  }
  return includeYear
    ? `${startMonth} ${monday.getDate()} – ${endMonth} ${sunday.getDate()}, ${yearStr}`
    : `${startMonth} ${monday.getDate()} – ${endMonth} ${sunday.getDate()}`;
}

/**
 * Fetch the user's current planned template schedule (enabled weekday names like ['Monday', 'Wednesday', 'Friday']).
 * Returns empty array [] if user has not created any workout templates.
 */
export async function fetchUserPlannedSchedule(userId: string): Promise<string[]> {
  if (!userId) return [];
  try {
    const { data: templates, error } = await supabase
      .from('workout_templates')
      .select('id, name, workout_template_days(id, day_name, is_enabled)')
      .eq('user_id', userId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false });

    if (error || !templates || templates.length === 0) {
      return []; // NO TEMPLATE = NO WORKOUT SCHEDULE = NO PLANNED DAYS
    }

    const activeTemplate = templates[0];
    const enabledDays: string[] = [];
    (activeTemplate.workout_template_days || []).forEach((d: any) => {
      if (d.is_enabled && d.day_name) {
        enabledDays.push(d.day_name.trim());
      }
    });

    return enabledDays;
  } catch (err) {
    console.error('Failed to fetch user planned schedule:', err);
    return [];
  }
}

/**
 * Fetch the user's historical planned template schedule effective on a specific date.
 * Returns empty array [] if no template was effective on that date.
 */
export async function fetchUserPlannedScheduleForDate(
  userId: string,
  targetDate: Date | string
): Promise<string[]> {
  if (!userId || !targetDate) return [];
  const versions = await getUserTemplateVersions(userId);
  return getEffectiveScheduleForDateSync(userId, targetDate, versions);
}

/**
 * Fetch workout logs with all sets for a given date range.
 */
export async function fetchWorkoutLogsForRange(
  userId: string,
  startDateStr: string,
  endDateStr: string,
  client?: any,
  throwOnError: boolean = false
): Promise<any[]> {
  const db = client || supabase;
  try {
    // Buffer query range by 1 day on either side to safely encompass all timezones
    const [sYear, sMonth, sDay] = startDateStr.split('-').map(Number);
    const paddedStart = new Date(sYear, sMonth - 1, sDay - 1);
    const paddedStartStr = formatDateKey(paddedStart);

    const [eYear, eMonth, eDay] = endDateStr.split('-').map(Number);
    const paddedEnd = new Date(eYear, eMonth - 1, eDay + 1);
    const paddedEndStr = formatDateKey(paddedEnd);

    const { data, error } = await db
      .from('workout_logs')
      .select(`
        *,
        workout_log_sets (
          id,
          exercise_id,
          exercise_name,
          set_number,
          weight_kg,
          reps_completed,
          duration_seconds
        )
      `)
      .eq('user_id', userId)
      .gte('start_time', `${paddedStartStr}T00:00:00.000Z`)
      .lte('start_time', `${paddedEndStr}T23:59:59.999Z`)
      .order('start_time', { ascending: true });

    if (error) {
      console.error('Error fetching workout logs range:', error);
      if (throwOnError) throw error;
      return [];
    }

    // Filter in memory using local calendar date so timezone offsets never clip records
    return ((data || []) as any[]).filter((log: any) => {
      if (!log.start_time) return false;
      const logLocalDate = formatDateKey(new Date(log.start_time));
      return logLocalDate >= startDateStr && logLocalDate <= endDateStr;
    });
  } catch (err) {
    console.error('Failed to fetch workout logs range:', err);
    if (throwOnError) throw err;
    return [];
  }
}

/**
 * Fetch all master exercises for tracking_type lookup
 */
export async function fetchMasterExercisesMap(): Promise<Record<string, MasterExercise>> {
  try {
    const { data } = await supabase.from('master_exercises').select('*');
    const map: Record<string, MasterExercise> = {};
    (data || []).forEach((ex: any) => {
      map[ex.id] = ex;
      if (ex.exercise_name) {
        map[ex.exercise_name.toLowerCase().trim()] = ex;
      }
    });
    return map;
  } catch (err) {
    console.error('Failed to load master exercises map:', err);
    return {};
  }
}

/**
 * Weighted exercise performance score:
 * Sum of Epley estimated 1RM across valid sets:
 * Performance Score = Σ weight × (1 + reps / 30)
 */
export function calculateWeightedExerciseScore(sets: any[]): number {
  let score = 0;
  for (const s of sets) {
    const weight = Number(s.weight_kg) || 0;
    const reps = Number(s.reps_completed) || 0;
    if (weight > 0 && reps > 0) {
      score += weight * (1 + reps / 30);
    }
  }
  return score;
}

/**
 * Rep-based exercise performance score:
 * Sum of total reps across valid sets.
 */
export function calculateRepExerciseScore(sets: any[]): number {
  let totalReps = 0;
  for (const s of sets) {
    const reps = Number(s.reps_completed) || 0;
    if (reps > 0) {
      totalReps += reps;
    }
  }
  return totalReps;
}

/**
 * Timed exercise performance score:
 * Sum of total duration seconds across valid sets.
 */
export function calculateTimedExerciseScore(sets: any[]): number {
  let totalSec = 0;
  for (const s of sets) {
    const sec = Number(s.duration_seconds) || 0;
    if (sec > 0) {
      totalSec += sec;
    }
  }
  return totalSec;
}

/**
 * Compute performance score for an exercise's completed sets.
 */
export function calculateExercisePerformanceScore(
  sets: any[],
  trackingType: 'reps' | 'timer',
  isWeighted: boolean
): number {
  if (!sets || sets.length === 0) return 0;
  if (trackingType === 'timer') {
    return calculateTimedExerciseScore(sets);
  }
  if (isWeighted) {
    const weightedScore = calculateWeightedExerciseScore(sets);
    if (weightedScore > 0) return weightedScore;
  }
  return calculateRepExerciseScore(sets);
}

/**
 * Generate human-readable summary string for sets (e.g. "3 sets · 54 reps" or "12 kg · 3 sets · 10 reps")
 */
export function formatSetsSummary(
  sets: any[],
  trackingType: 'reps' | 'timer',
  isWeighted: boolean
): string {
  if (!sets || sets.length === 0) return '0 sets';
  const setCount = sets.length;

  if (trackingType === 'timer') {
    const totalSec = calculateTimedExerciseScore(sets);
    if (totalSec >= 60) {
      const mins = Math.floor(totalSec / 60);
      const remSec = totalSec % 60;
      return remSec > 0 ? `${setCount} sets · ${mins}m ${remSec}s` : `${setCount} sets · ${mins} min`;
    }
    return `${setCount} sets · ${totalSec} sec`;
  }

  if (isWeighted) {
    const allWeights = sets.map((s) => Number(s.weight_kg) || 0);
    const positiveWeights = allWeights.filter((w) => w > 0);
    const allReps = sets.map((s) => Number(s.reps_completed) || 0);
    const avgReps =
      allReps.length > 0
        ? Math.round(allReps.reduce((a, b) => a + b, 0) / allReps.length)
        : 0;

    if (positiveWeights.length > 0) {
      const minPos = Math.min(...positiveWeights);
      const maxPos = Math.max(...positiveWeights);
      const hasZeroWeightSet = positiveWeights.length < sets.length;
      const uniformReps = allReps.every((r) => r === allReps[0]);

      if (!hasZeroWeightSet && maxPos - minPos < 0.05 && uniformReps) {
        return `${Math.round(minPos * 10) / 10} kg · ${setCount} sets · ${avgReps} reps`;
      }

      if (sets.length <= 4) {
        return sets
          .map((s) => `${Math.round((Number(s.weight_kg) || 0) * 10) / 10}kg×${Number(s.reps_completed) || 0}`)
          .join(' · ');
      }

      const avgWeight =
        Math.round((positiveWeights.reduce((a, b) => a + b, 0) / positiveWeights.length) * 10) / 10;
      return `${avgWeight} kg (${positiveWeights.length}/${setCount} weighted) · ${avgReps} reps`;
    }
  }

  const totalReps = calculateRepExerciseScore(sets);
  return `${setCount} sets · ${totalReps} reps`;
}

/**
 * Generate human-readable explanation of actual performance change (reps, weight, timer, sets)
 */
export function generateExerciseChangeExplanation(
  prevSets: any[],
  currSets: any[],
  trackingType: 'reps' | 'timer',
  isWeighted: boolean,
  classification: 'improved' | 'neutral' | 'decreased'
): string {
  if (classification === 'neutral') {
    return '→ Essentially unchanged';
  }

  // 1. Timer-based
  if (trackingType === 'timer') {
    const prevTotal = calculateTimedExerciseScore(prevSets);
    const currTotal = calculateTimedExerciseScore(currSets);
    const deltaSec = currTotal - prevTotal;
    const deltaSets = currSets.length - prevSets.length;
    let prefix = '';
    if (deltaSets !== 0) {
      prefix = `${deltaSets > 0 ? '↑ +' : '↓ '}${deltaSets} ${Math.abs(deltaSets) === 1 ? 'set' : 'sets'} · `;
    }
    if (deltaSec > 0) {
      return `${prefix}↑ +${deltaSec} total seconds vs previous week`;
    } else if (deltaSec < 0) {
      return `${prefix}↓ -${Math.abs(deltaSec)} total seconds vs previous week`;
    }
    return prefix ? prefix.replace(/ · $/, '') : '→ Essentially unchanged';
  }

  // 2. Weighted exercises
  if (isWeighted) {
    const prevWeights = prevSets.map((s) => Number(s.weight_kg) || 0).filter((w) => w > 0);
    const currWeights = currSets.map((s) => Number(s.weight_kg) || 0).filter((w) => w > 0);
    const prevAvgWeight = prevWeights.length > 0 ? prevWeights.reduce((a, b) => a + b, 0) / prevWeights.length : 0;
    const currAvgWeight = currWeights.length > 0 ? currWeights.reduce((a, b) => a + b, 0) / currWeights.length : 0;
    const deltaWeight = Math.round((currAvgWeight - prevAvgWeight) * 10) / 10;

    const prevReps = calculateRepExerciseScore(prevSets);
    const currReps = calculateRepExerciseScore(currSets);
    const deltaReps = currReps - prevReps;
    const deltaSets = currSets.length - prevSets.length;

    if (deltaWeight > 0 && deltaReps > 0) {
      return `↑ +${deltaWeight} kg · +${deltaReps} total reps`;
    }
    if (deltaWeight > 0 && deltaReps === 0) {
      return `↑ +${deltaWeight} kg at the same reps`;
    }
    if (deltaWeight > 0 && deltaReps < 0) {
      return `↑ Higher working weight: +${deltaWeight} kg · ↓ -${Math.abs(deltaReps)} reps`;
    }
    if (deltaWeight === 0 && deltaReps > 0) {
      if (currSets.length === prevSets.length && deltaReps % currSets.length === 0) {
        return `↑ +${deltaReps / currSets.length} reps per set at the same weight`;
      }
      return `↑ +${deltaReps} total reps at the same weight`;
    }
    if (deltaWeight < 0 && deltaReps < 0) {
      return `↓ -${Math.abs(deltaWeight)} kg · -${Math.abs(deltaReps)} reps`;
    }
    if (deltaWeight < 0 && deltaReps >= 0) {
      return `↓ -${Math.abs(deltaWeight)} kg${deltaReps > 0 ? ` · +${deltaReps} reps` : ' at same reps'}`;
    }
    if (deltaWeight === 0 && deltaReps < 0) {
      if (currSets.length === prevSets.length && Math.abs(deltaReps) % currSets.length === 0) {
        return `↓ -${Math.abs(deltaReps) / currSets.length} reps per set vs previous week`;
      }
      return `↓ -${Math.abs(deltaReps)} total reps vs previous week`;
    }
    if (deltaSets !== 0) {
      return `${deltaSets > 0 ? '↑ +' : '↓ '}${deltaSets} ${Math.abs(deltaSets) === 1 ? 'set' : 'sets'}`;
    }
    return '→ Essentially unchanged';
  }

  // 3. Bodyweight / Rep-based
  const prevReps = calculateRepExerciseScore(prevSets);
  const currReps = calculateRepExerciseScore(currSets);
  const deltaReps = currReps - prevReps;
  const deltaSets = currSets.length - prevSets.length;

  if (deltaSets !== 0) {
    const setWord = Math.abs(deltaSets) === 1 ? 'set' : 'sets';
    const setPart = `${deltaSets > 0 ? '↑ +' : '↓ '}${deltaSets} ${setWord}`;
    if (deltaReps !== 0) {
      return `${setPart} · ${deltaReps > 0 ? '+' : '-'}${Math.abs(deltaReps)} total reps`;
    }
    return setPart;
  }

  if (deltaReps > 0) {
    if (currSets.length === prevSets.length && deltaReps % currSets.length === 0) {
      return `↑ +${deltaReps / currSets.length} reps per set vs previous week`;
    }
    return `↑ +${deltaReps} total reps vs previous week`;
  } else if (deltaReps < 0) {
    if (currSets.length === prevSets.length && Math.abs(deltaReps) % currSets.length === 0) {
      return `↓ -${Math.abs(deltaReps) / currSets.length} reps per set vs previous week`;
    }
    return `↓ -${Math.abs(deltaReps)} total reps vs previous week`;
  }

  return '→ Essentially unchanged';
}

/**
 * Compare two sets of exercise logs between weeks.
 * Returns relative percentage: (currentScore / previousScore) * 100
 */
export function compareExercisePerformance(
  prevSets: any[],
  currSets: any[],
  exerciseName: string,
  exerciseId: string,
  category: string,
  trackingType: 'reps' | 'timer'
): ExercisePerformanceComparison | null {
  if (!prevSets || prevSets.length === 0 || !currSets || currSets.length === 0) {
    return null; // No valid comparison possible
  }

  const hasWeight =
    currSets.some((s) => Number(s.weight_kg) > 0) || prevSets.some((s) => Number(s.weight_kg) > 0);
  const isWeighted = trackingType === 'reps' && hasWeight;

  const prevScore = calculateExercisePerformanceScore(prevSets, trackingType, isWeighted);
  const currScore = calculateExercisePerformanceScore(currSets, trackingType, isWeighted);

  if (prevScore <= 0 || currScore <= 0) {
    return null;
  }

  const performancePct = Math.round((currScore / prevScore) * 100);
  const diffPct = performancePct - 100;

  let classification: 'improved' | 'neutral' | 'decreased' = 'neutral';
  let displayText = '→ No significant change';

  if (diffPct >= 3) {
    classification = 'improved';
    displayText = isWeighted ? `↑ ${diffPct}% performance` : `↑ ${diffPct}% vs previous week`;
  } else if (diffPct <= -3) {
    classification = 'decreased';
    displayText = isWeighted ? `↓ ${Math.abs(diffPct)}% performance` : `↓ ${Math.abs(diffPct)}% vs previous week`;
  }

  const changeExplanation = generateExerciseChangeExplanation(
    prevSets,
    currSets,
    trackingType,
    isWeighted,
    classification
  );

  const prevSetsList: SetDataItem[] = (prevSets || []).map((s, idx) => ({
    setNumber: s.set_number || idx + 1,
    weight: Number(s.weight_kg) > 0 ? Number(s.weight_kg) : undefined,
    reps: Number(s.reps_completed) > 0 ? Number(s.reps_completed) : undefined,
    seconds: Number(s.duration_seconds) > 0 ? Number(s.duration_seconds) : undefined,
  }));

  const currSetsList: SetDataItem[] = (currSets || []).map((s, idx) => ({
    setNumber: s.set_number || idx + 1,
    weight: Number(s.weight_kg) > 0 ? Number(s.weight_kg) : undefined,
    reps: Number(s.reps_completed) > 0 ? Number(s.reps_completed) : undefined,
    seconds: Number(s.duration_seconds) > 0 ? Number(s.duration_seconds) : undefined,
  }));

  return {
    exerciseId,
    exerciseName,
    category,
    trackingType,
    isWeighted,
    previousScore: Math.round(prevScore * 10) / 10,
    currentScore: Math.round(currScore * 10) / 10,
    performancePct,
    classification,
    displayText,
    changeExplanation,
    prevSetsList,
    currSetsList,
    currentSummary: formatSetsSummary(currSets, trackingType, isWeighted),
    previousSummary: formatSetsSummary(prevSets, trackingType, isWeighted),
  };
}


/**
 * Main weekly workout analysis generator.
 * Respects relative weekly baseline (Week 1 = 100%, Week 2 vs Week 1, Week 3 vs Week 2).
 */
export function calculateWeeklyWorkoutAnalysis(
  currentWeekDays: Date[],
  currentWeekLogs: any[],
  previousWeekLogs: any[],
  plannedWeekdays: string[],
  clockNow: Date,
  masterMap: Record<string, MasterExercise> = {},
  templateVersions: any[] = [],
  userId?: string,
  fallbackTemplateDays?: any[]
): WorkoutWeekAnalysis {
  const monday = currentWeekDays[0];
  const sunday = currentWeekDays[6];
  const dateRangeLabel = formatWeekDateRange(monday, sunday, false);

  const clockDateStr = formatDateKey(clockNow);

  // Filter logs to valid workout sessions that actually recorded completed sets
  const validCurrentLogs = currentWeekLogs.filter(
    (l) => l.workout_log_sets && l.workout_log_sets.length > 0
  );
  const validPreviousLogs = previousWeekLogs.filter(
    (l) => l.workout_log_sets && l.workout_log_sets.length > 0
  );

  // Group current valid logs by date string
  const currLogsByDate: Record<string, any[]> = {};
  validCurrentLogs.forEach((log) => {
    if (log.start_time) {
      const key = formatDateKey(new Date(log.start_time));
      if (!currLogsByDate[key]) currLogsByDate[key] = [];
      currLogsByDate[key].push(log);
    }
  });

  // Build daily summaries for Monday to Sunday
  let plannedCount = 0;
  let completedPlannedCount = 0;
  let extraWorkoutsCount = 0;
  let totalWorkouts = 0;

  const daySummaries: DayWorkoutSummary[] = currentWeekDays.map((d) => {
    const dateStr = formatDateKey(d);
    const dayOfWeek = d.getDay();
    const fullDayName = FULL_WEEKDAY_NAMES[dayOfWeek];
    const dayLabel = SHORT_WEEKDAY_LABELS[dayOfWeek];
    const logsForDay = currLogsByDate[dateStr] || [];
    const hasWorkout = logsForDay.length > 0;
    const isPastOrToday = dateStr <= clockDateStr;

    const activeVersion = userId
      ? getActiveTemplateVersionForDateSync(userId, d, templateVersions)
      : templateVersions.length > 0
      ? templateVersions.find((v: any) => {
          const from = new Date(v.effective_from).getTime();
          const to = v.effective_to ? new Date(v.effective_to).getTime() : Infinity;
          const t = d.getTime();
          return t >= from && t < to;
        }) || templateVersions[templateVersions.length - 1]
      : plannedWeekdays.length > 0
      ? ({
          id: 'fallback',
          user_id: userId || '',
          template_id: 'fallback',
          effective_from: new Date(0).toISOString(),
          effective_to: null,
          scheduled_days: plannedWeekdays,
          days_config: (fallbackTemplateDays || []).map((fd: any) => ({
            id: fd.id,
            day_name: fd.day_name || fd.name || '',
            is_enabled: fd.is_enabled !== false,
            order_index: fd.order_index ?? 0,
            exercises: (fd.workout_template_exercises || []).map((fe: any) => ({
              id: fe.id,
              exercise_id: fe.exercise_id,
              order_index: fe.order_index ?? 0,
              target_sets: fe.target_sets ?? 3,
              target_reps: fe.target_reps ?? 10,
            })),
          })),
        } as any)
      : null;

    const compResult = calculateWorkoutDayCompletion(
      d,
      activeVersion,
      logsForDay,
      isPastOrToday,
      fallbackTemplateDays,
      dateStr === clockDateStr
    );

    const isPlanned = compResult.isScheduled;
    if (isPlanned) plannedCount++;

    const isCompleted = compResult.isCompleted;
    if (isCompleted) completedPlannedCount++;

    const isExtra = compResult.status === 'EXTRA';
    if (isExtra) extraWorkoutsCount++;

    if (hasWorkout) {
      totalWorkouts += logsForDay.length;
    }

    const status = compResult.status;

    return {
      date: d,
      dateStr,
      dayLabel,
      fullDayName,
      isPlanned,
      isCompleted,
      isExtra,
      isPastOrToday,
      status,
      log:
        logsForDay.length > 0
          ? {
              ...(logsForDay.find((l) => l.workout_log_sets && l.workout_log_sets.length > 0) || logsForDay[0]),
              workout_log_sets: logsForDay.flatMap((l) => l.workout_log_sets || []),
            }
          : null,
    };
  });

  // Group all sets by exercise for current week
  const currSetsByEx: Record<string, { exerciseName: string; sets: any[] }> = {};
  let totalExercisesSet = new Set<string>();
  let totalSetsCount = 0;

  validCurrentLogs.forEach((l) => {
    (l.workout_log_sets || []).forEach((s: any) => {
      totalSetsCount++;
      const exName = s.exercise_name || 'Exercise';
      totalExercisesSet.add(exName);
      if (!currSetsByEx[exName]) {
        currSetsByEx[exName] = { exerciseName: exName, sets: [] };
      }
      currSetsByEx[exName].sets.push(s);
    });
  });

  // Group all sets by exercise for previous week
  const prevSetsByEx: Record<string, { exerciseName: string; sets: any[] }> = {};
  validPreviousLogs.forEach((l) => {
    (l.workout_log_sets || []).forEach((s: any) => {
      const exName = s.exercise_name || 'Exercise';
      if (!prevSetsByEx[exName]) {
        prevSetsByEx[exName] = { exerciseName: exName, sets: [] };
      }
      prevSetsByEx[exName].sets.push(s);
    });
  });

  // Compare each exercise between previous and current week
  const exerciseComparisons: ExercisePerformanceComparison[] = [];
  let improvedCount = 0;
  let neutralCount = 0;
  let decreasedCount = 0;

  Object.keys(currSetsByEx).forEach((exName) => {
    const currData = currSetsByEx[exName];
    const prevData = prevSetsByEx[exName];

    if (!prevData || prevData.sets.length === 0) {
      // New exercise or no prior comparison: exclude from comparison, NEVER 0%!
      return;
    }

    // Resolve master exercise metadata
    const lowerName = exName.toLowerCase().trim();
    const masterEx = masterMap[lowerName];
    const trackingType = masterEx?.tracking_type || 'reps';
    const category = masterEx?.exercise_category || 'Training';
    const exId = masterEx?.id || exName;

    const comp = compareExercisePerformance(
      prevData.sets,
      currData.sets,
      exName,
      exId,
      category,
      trackingType
    );

    if (comp) {
      exerciseComparisons.push(comp);
      if (comp.classification === 'improved') improvedCount++;
      else if (comp.classification === 'neutral') neutralCount++;
      else if (comp.classification === 'decreased') decreasedCount++;
    }
  });

  // Calculate day performance points:
  // "one point per comparable workout day"
  // Each workout day gets ONE point by averaging comparable exercises on that day.
  const isBaselineOnly = validPreviousLogs.length === 0;
  const dayPoints: DayPerformancePoint[] = [];

  currentWeekDays.forEach((d) => {
    const dateStr = formatDateKey(d);
    const dayOfWeek = d.getDay();
    const dayLabel = SHORT_WEEKDAY_LABELS[dayOfWeek];
    const logsForDay = currLogsByDate[dateStr] || [];


    if (logsForDay.length === 0) {
      // Rest or non-workout day: no point generated
      return;
    }

    // Collect all sets for this specific day
    const daySetsByEx: Record<string, any[]> = {};
    logsForDay.forEach((l) => {
      (l.workout_log_sets || []).forEach((s: any) => {
        const name = s.exercise_name || 'Exercise';
        if (!daySetsByEx[name]) daySetsByEx[name] = [];
        daySetsByEx[name].push(s);
      });
    });

    const dayExNames = Object.keys(daySetsByEx);
    if (dayExNames.length === 0) return;

    if (isBaselineOnly) {
      // Week 1 (no prior week): establishes 100% baseline
      dayPoints.push({
        dateStr,
        dayName: FULL_WEEKDAY_NAMES[dayOfWeek],
        dayOfWeek,
        dayLabel,
        performancePct: 100,
        comparableExerciseCount: dayExNames.length,
        isComparable: true,
        exerciseNames: dayExNames,
      });
      return;
    }

    // Calculate performance for each comparable exercise performed today
    const dayPcts: number[] = [];
    dayExNames.forEach((name) => {
      const prev = prevSetsByEx[name];
      if (prev && prev.sets.length > 0) {
        const lowerName = name.toLowerCase().trim();
        const masterEx = masterMap[lowerName];
        const trackingType = masterEx?.tracking_type || 'reps';
        const hasWeight =
          daySetsByEx[name].some((s) => Number(s.weight_kg) > 0) ||
          prev.sets.some((s) => Number(s.weight_kg) > 0);
        const isWeighted = trackingType === 'reps' && hasWeight;

        const prevScore = calculateExercisePerformanceScore(prev.sets, trackingType, isWeighted);
        const currScore = calculateExercisePerformanceScore(daySetsByEx[name], trackingType, isWeighted);

        if (prevScore > 0 && currScore > 0) {
          const pct = Math.round((currScore / prevScore) * 100);
          dayPcts.push(pct);
        }
      }
    });

    // If there is at least one comparable exercise, plot the day's average point
    if (dayPcts.length > 0) {
      const avgDayPct = Math.round(dayPcts.reduce((a, b) => a + b, 0) / dayPcts.length);
      dayPoints.push({
        dateStr,
        dayName: FULL_WEEKDAY_NAMES[dayOfWeek],
        dayOfWeek,
        dayLabel,
        performancePct: avgDayPct,
        comparableExerciseCount: dayPcts.length,
        isComparable: true,
        exerciseNames: dayExNames,
      });
    }
  });

  const hasComparableData = dayPoints.length > 0;

  return {
    monday,
    sunday,
    dateRangeLabel,
    days: daySummaries,
    plannedDaysCount: plannedCount,
    completedPlannedCount,
    extraWorkoutsCount,
    totalWorkouts,
    totalExercises: totalExercisesSet.size,
    totalSets: totalSetsCount,
    dayPoints,
    hasComparableData,
    isBaselineOnly,
    improvedCount,
    neutralCount,
    decreasedCount,
    exerciseComparisons,
  };
}

/**
 * Fetch monthly workout summary and day-by-day calendar data.
 */
export async function fetchMonthlyWorkoutHistory(
  userId: string,
  year: number,
  month: number, // 0-based
  _plannedWeekdays: string[],
  clockNow: Date
): Promise<MonthlyWorkoutSummary> {
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);

  const startStr = formatDateKey(firstDay);
  const endStr = formatDateKey(lastDay);
  const clockDateStr = formatDateKey(clockNow);

  const monthLabel = firstDay.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const [logs, versions, tmplRes] = await Promise.all([
    fetchWorkoutLogsForRange(userId, startStr, endStr),
    getUserTemplateVersions(userId),
    supabase
      .from('workout_templates')
      .select('id, workout_template_days(id, day_name, is_enabled, workout_template_exercises(*, master_exercises(*)))')
      .eq('user_id', userId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(1),
  ]);

  const fallbackTemplateDays = tmplRes?.data?.[0]?.workout_template_days || [];

  const logsByDate: Record<string, any[]> = {};
  let totalSetsCount = 0;
  const uniqueExercises = new Set<string>();

  logs.forEach((log) => {
    if (log.start_time) {
      const dateKey = formatDateKey(new Date(log.start_time));
      if (!logsByDate[dateKey]) logsByDate[dateKey] = [];
      logsByDate[dateKey].push(log);
    }
    (log.workout_log_sets || []).forEach((s: any) => {
      totalSetsCount++;
      if (s.exercise_name) uniqueExercises.add(s.exercise_name);
    });
  });

  const daysInMonth = lastDay.getDate();
  let workoutsCompleted = 0;
  let plannedWorkouts = 0;
  const dailyMap: Record<
    string,
    {
      status: WorkoutDayStatus;
      log: any | null;
      isPlanned: boolean;
      isPartiallyCompleted?: boolean;
      completedCount?: number;
      totalCount?: number;
    }
  > = {};

  for (let d = 1; d <= daysInMonth; d++) {
    const curDate = new Date(year, month, d);
    const dateStr = formatDateKey(curDate);

    // Determine the template version active on THIS specific calendar date
    const activeVersion = getActiveTemplateVersionForDateSync(userId, curDate, versions);
    const isPastOrToday = dateStr <= clockDateStr;
    const dayLogs = logsByDate[dateStr] || [];

    const compResult = calculateWorkoutDayCompletion(
      curDate,
      activeVersion,
      dayLogs,
      isPastOrToday,
      fallbackTemplateDays,
      dateStr === clockDateStr
    );

    if (compResult.isScheduled && (dateStr < clockDateStr || compResult.isCompleted)) {
      plannedWorkouts++;
    }

    if (compResult.isCompleted || compResult.status === 'EXTRA') {
      workoutsCompleted++;
    }

    dailyMap[dateStr] = {
      status: compResult.status,
      log:
        dayLogs.length > 0
          ? {
              ...(dayLogs.find((l) => l.workout_log_sets && l.workout_log_sets.length > 0) || dayLogs[0]),
              workout_log_sets: dayLogs.flatMap((l) => l.workout_log_sets || []),
            }
          : null,
      isPlanned: compResult.isScheduled,
      isPartiallyCompleted: compResult.isPartiallyCompleted,
      completedCount: compResult.completedScheduledExercises,
      totalCount: compResult.totalScheduledExercises,
    };
  }

  const completionRate =
    plannedWorkouts > 0 ? Math.min(100, Math.round((workoutsCompleted / plannedWorkouts) * 100)) : 100;

  return {
    year,
    month,
    monthLabel,
    workoutsCompleted,
    plannedWorkouts,
    completionRate,
    exercisesPerformed: uniqueExercises.size,
    setsCompleted: totalSetsCount,
    dailyMap,
  };
}

export type WorkoutChartMetric = 'sets' | 'volume' | 'duration';
export type WorkoutModality = 'weighted' | 'bodyweight' | 'timed';
export type ExerciseProgressStatus = 'progressed' | 'maintained' | 'lower' | 'baseline';

export interface WorkoutDayActivityBar {
  dateStr: string;
  shortLabel: string;
  fullLabel: string;
  status: WorkoutDayStatus;
  isPlanned: boolean;
  isPartiallyCompleted: boolean;
  isToday: boolean;
  isFuture: boolean;
  sessionsCount: number;
  setsCount: number;
  volumeKg: number;
  durationMinutes: number;
  exercisesCount: number;
  workoutLabel: string;
  exerciseNames: string[];
}

export interface ExerciseLastSessionComparison {
  exerciseKey: string;
  exerciseId: string;
  exerciseName: string;
  category: string;
  trackingType: 'reps' | 'timer';
  modality: WorkoutModality;
  status: ExerciseProgressStatus;
  deltaPct: number | null;
  metricLabel: string;
  currentDateStr: string;
  previousDateStr: string | null;
  currentSummary: string;
  previousSummary: string | null;
  currentVolumeKg: number;
  previousVolumeKg: number | null;
  currentScore: number;
  previousScore: number | null;
  currentSets: SetDataItem[];
  previousSets: SetDataItem[];
}

export interface WorkoutWeekActivityV2 {
  monday: Date;
  sunday: Date;
  mondayStr: string;
  sundayStr: string;
  dateRangeLabel: string;
  days: WorkoutDayActivityBar[];
  plannedDaysCount: number;
  completedPlannedCount: number;
  extraWorkoutsCount: number;
  totalSessions: number;
  totalSets: number;
  totalVolumeKg: number;
  totalDurationMinutes: number;
  totalExercises: number;
  comparisons: ExerciseLastSessionComparison[];
  countsByStatus: {
    all: number;
    progressed: number;
    maintained: number;
    lower: number;
    baseline: number;
  };
}

export interface ExerciseTimelinePoint {
  dateStr: string;
  workoutLabel: string;
  setsCount: number;
  bestWeightKg: number;
  totalVolumeKg: number;
  totalReps: number;
  totalSeconds: number;
  score: number;
  summaryText: string;
  sets: SetDataItem[];
}

export interface ExerciseFocusSeries {
  exerciseKey: string;
  exerciseId: string;
  exerciseName: string;
  category: string;
  trackingType: 'reps' | 'timer';
  modality: WorkoutModality;
  sessionsCount: number;
  latestDateStr: string;
  prValue: number;
  prLabel: string;
  latestSummary: string;
  deltaVsPreviousPct: number | null;
  points: ExerciseTimelinePoint[];
}

function getExerciseNormalizedKey(exerciseId?: string | null, exerciseName?: string | null): string {
  if (exerciseName && exerciseName.trim()) {
    return exerciseName.toLowerCase().trim();
  }
  return (exerciseId || 'unknown').toLowerCase().trim();
}

function computeLogDurationMinutes(log: any): number {
  const explicit = Number(log?.duration_seconds) || 0;
  if (explicit > 0) return Math.max(1, Math.round(explicit / 60));

  if (log?.start_time && log?.end_time) {
    const startMs = new Date(log.start_time).getTime();
    const endMs = new Date(log.end_time).getTime();
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      return Math.max(1, Math.round((endMs - startMs) / 60000));
    }
  }

  const setsDuration = (log?.workout_log_sets || []).reduce(
    (s: number, setItem: any) => s + (Number(setItem?.duration_seconds) || 0),
    0
  );
  if (setsDuration > 0) return Math.max(1, Math.round(setsDuration / 60));

  const setCount = (log?.workout_log_sets || []).length;
  return setCount > 0 ? Math.max(5, setCount * 3) : 0;
}

function resolveExerciseModality(
  sets: any[],
  otherSets: any[],
  masterEx?: MasterExercise
): { trackingType: 'reps' | 'timer'; modality: WorkoutModality } {
  const allSets = [...sets, ...otherSets];
  const hasReps = allSets.some((s) => (Number(s?.reps_completed) || 0) > 0);
  const hasTimer = allSets.some((s) => (Number(s?.duration_seconds) || 0) > 0);
  const hasWeight = allSets.some((s) => (Number(s?.weight_kg) || 0) > 0);

  let trackingType: 'reps' | 'timer' = masterEx?.tracking_type || 'reps';
  if (!masterEx?.tracking_type && hasTimer && !hasReps) {
    trackingType = 'timer';
  }

  if (trackingType === 'timer') {
    return { trackingType: 'timer', modality: 'timed' };
  }
  return {
    trackingType: 'reps',
    modality: hasWeight ? 'weighted' : 'bodyweight',
  };
}

function toSetDataItems(sets: any[]): SetDataItem[] {
  return [...(sets || [])]
    .sort((a, b) => (Number(a?.set_number) || 0) - (Number(b?.set_number) || 0))
    .map((s, idx) => ({
      setNumber: Number(s?.set_number) || idx + 1,
      weight: (Number(s?.weight_kg) || 0) > 0 ? Number(s.weight_kg) : undefined,
      reps: (Number(s?.reps_completed) || 0) > 0 ? Number(s.reps_completed) : undefined,
      seconds: (Number(s?.duration_seconds) || 0) > 0 ? Number(s.duration_seconds) : undefined,
    }));
}

function computeSetsVolumeKg(sets: any[]): number {
  return Math.round(
    (sets || []).reduce((sum, s) => {
      const w = Number(s?.weight_kg) || 0;
      const r = Number(s?.reps_completed) || 0;
      return w > 0 && r > 0 ? sum + w * r : sum;
    }, 0)
  );
}

/**
 * Pure deterministic builder for Milestone 3 Workout Activity weekly chart + "vs. Last Performed Session"
 * comparisons across weighted, 0 kg bodyweight, and timed hold modalities.
 */
export function buildWeeklyWorkoutActivityV2FromData(params: {
  weekDays: Date[];
  allCandidateLogs: any[];
  clockNow: Date;
  masterMap?: Record<string, MasterExercise>;
  templateVersions?: any[];
  userId?: string;
  fallbackTemplateDays?: any[];
}): WorkoutWeekActivityV2 {
  const {
    weekDays,
    allCandidateLogs,
    clockNow,
    masterMap = {},
    templateVersions = [],
    userId,
    fallbackTemplateDays = [],
  } = params;

  const monday = weekDays[0];
  const sunday = weekDays[6];
  const mondayStr = formatDateKey(monday);
  const sundayStr = formatDateKey(sunday);
  const clockDateStr = formatDateKey(clockNow);
  const dateRangeLabel = formatWeekDateRange(monday, sunday, false);

  const validLogs = (allCandidateLogs || [])
    .filter((l) => Boolean(l?.start_time) && Array.isArray(l?.workout_log_sets) && l.workout_log_sets.length > 0)
    .sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime());

  const weekLogs = validLogs.filter((l) => {
    const dk = formatDateKey(new Date(l.start_time));
    return dk >= mondayStr && dk <= sundayStr;
  });

  const weekLogsByDate: Record<string, any[]> = {};
  weekLogs.forEach((l) => {
    const dk = formatDateKey(new Date(l.start_time));
    if (!weekLogsByDate[dk]) weekLogsByDate[dk] = [];
    weekLogsByDate[dk].push(l);
  });

  let plannedDaysCount = 0;
  let completedPlannedCount = 0;
  let extraWorkoutsCount = 0;
  let totalSessions = 0;
  let totalSets = 0;
  let totalVolumeKg = 0;
  let totalDurationMinutes = 0;
  const uniqueWeekExercises = new Set<string>();

  const days: WorkoutDayActivityBar[] = weekDays.map((d) => {
    const dateStr = formatDateKey(d);
    const dayLogs = weekLogsByDate[dateStr] || [];
    const activeVersion = userId
      ? getActiveTemplateVersionForDateSync(userId, d, templateVersions)
      : null;

    const compResult = calculateWorkoutDayCompletion(
      d,
      activeVersion,
      dayLogs,
      dateStr <= clockDateStr,
      fallbackTemplateDays,
      dateStr === clockDateStr
    );

    if (compResult.isScheduled) plannedDaysCount += 1;
    if (compResult.isCompleted) completedPlannedCount += 1;
    if (compResult.status === 'EXTRA') extraWorkoutsCount += 1;

    const daySets = dayLogs.flatMap((l) => l.workout_log_sets || []);
    const dayVol = computeSetsVolumeKg(daySets);
    const dayDur = dayLogs.reduce((s, l) => s + computeLogDurationMinutes(l), 0);
    const exNameSet = new Set<string>();
    daySets.forEach((s: any) => {
      const name = s?.exercise_name || masterMap[s?.exercise_id]?.exercise_name;
      if (name) {
        exNameSet.add(name);
        uniqueWeekExercises.add(name.toLowerCase().trim());
      }
    });

    totalSessions += dayLogs.length;
    totalSets += daySets.length;
    totalVolumeKg += dayVol;
    totalDurationMinutes += dayDur;

    const workoutLabel =
      dayLogs.length > 0
        ? dayLogs
            .map((l) => l.day_name || l.template_name || 'Workout')
            .filter(Boolean)
            .slice(0, 2)
            .join(' + ')
        : compResult.isScheduled
        ? 'Planned Workout'
        : 'Rest Day';

    return {
      dateStr,
      shortLabel: d.toLocaleDateString('en-US', { weekday: 'short' }),
      fullLabel: d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }),
      status: compResult.status,
      isPlanned: compResult.isScheduled,
      isPartiallyCompleted: compResult.isPartiallyCompleted,
      isToday: dateStr === clockDateStr,
      isFuture: dateStr > clockDateStr,
      sessionsCount: dayLogs.length,
      setsCount: daySets.length,
      volumeKg: dayVol,
      durationMinutes: dayDur,
      exercisesCount: exNameSet.size,
      workoutLabel,
      exerciseNames: Array.from(exNameSet),
    };
  });

  // Build ordered per-exercise session history across validLogs (up to sundayStr)
  interface ExerciseSessionEntry {
    dateStr: string;
    startMs: number;
    exerciseId: string;
    exerciseName: string;
    sets: any[];
  }

  const historyByExKey: Record<string, ExerciseSessionEntry[]> = {};
  validLogs.forEach((log) => {
    const dateStr = formatDateKey(new Date(log.start_time));
    if (dateStr > sundayStr) return;
    const startMs = new Date(log.start_time).getTime();

    const perLogByKey: Record<string, { exerciseId: string; exerciseName: string; sets: any[] }> = {};
    (log.workout_log_sets || []).forEach((s: any) => {
      const exId = s?.exercise_id || '';
      const masterEx = masterMap[exId] || (s?.exercise_name ? masterMap[s.exercise_name.toLowerCase().trim()] : undefined);
      const displayName = s?.exercise_name || masterEx?.exercise_name || 'Exercise';
      const key = getExerciseNormalizedKey(exId, displayName);
      if (!perLogByKey[key]) {
        perLogByKey[key] = { exerciseId: exId, exerciseName: displayName, sets: [] };
      }
      perLogByKey[key].sets.push(s);
    });

    Object.entries(perLogByKey).forEach(([key, group]) => {
      if (!historyByExKey[key]) historyByExKey[key] = [];
      historyByExKey[key].push({
        dateStr,
        startMs,
        exerciseId: group.exerciseId,
        exerciseName: group.exerciseName,
        sets: group.sets,
      });
    });
  });

  const comparisons: ExerciseLastSessionComparison[] = [];
  const countsByStatus = { all: 0, progressed: 0, maintained: 0, lower: 0, baseline: 0 };

  Object.entries(historyByExKey).forEach(([key, entries]) => {
    // Only include exercises performed at least once inside [mondayStr, sundayStr]
    const weekEntries = entries.filter((e) => e.dateStr >= mondayStr && e.dateStr <= sundayStr);
    if (weekEntries.length === 0) return;

    const latest = weekEntries[weekEntries.length - 1];
    const priorEntries = entries.filter((e) => e.startMs < latest.startMs);
    const previous = priorEntries.length > 0 ? priorEntries[priorEntries.length - 1] : null;

    const masterEx =
      masterMap[latest.exerciseId] || masterMap[latest.exerciseName.toLowerCase().trim()];
    const { trackingType, modality } = resolveExerciseModality(
      latest.sets,
      previous?.sets || [],
      masterEx
    );
    const isWeighted = modality === 'weighted';

    const currentScore = calculateExercisePerformanceScore(latest.sets, trackingType, isWeighted);
    const previousScore = previous
      ? calculateExercisePerformanceScore(previous.sets, trackingType, isWeighted)
      : null;

    const currentVolumeKg = computeSetsVolumeKg(latest.sets);
    const previousVolumeKg = previous ? computeSetsVolumeKg(previous.sets) : null;

    let status: ExerciseProgressStatus = 'baseline';
    let deltaPct: number | null = null;
    if (previousScore !== null && previousScore > 0 && currentScore > 0) {
      deltaPct = Math.round(((currentScore - previousScore) / previousScore) * 100);
      if (deltaPct >= 3) status = 'progressed';
      else if (deltaPct <= -3) status = 'lower';
      else status = 'maintained';
    }

    const metricLabel =
      modality === 'weighted'
        ? 'Weighted (Est. 1RM & Volume)'
        : modality === 'timed'
        ? 'Timed Hold'
        : 'Bodyweight Reps';

    countsByStatus.all += 1;
    countsByStatus[status] += 1;

    comparisons.push({
      exerciseKey: key,
      exerciseId: latest.exerciseId,
      exerciseName: latest.exerciseName,
      category: masterEx?.exercise_category || 'Strength',
      trackingType,
      modality,
      status,
      deltaPct,
      metricLabel,
      currentDateStr: latest.dateStr,
      previousDateStr: previous?.dateStr || null,
      currentSummary: formatSetsSummary(latest.sets, trackingType, isWeighted),
      previousSummary: previous ? formatSetsSummary(previous.sets, trackingType, isWeighted) : null,
      currentVolumeKg,
      previousVolumeKg,
      currentScore: Math.round(currentScore * 10) / 10,
      previousScore: previousScore !== null ? Math.round(previousScore * 10) / 10 : null,
      currentSets: toSetDataItems(latest.sets),
      previousSets: previous ? toSetDataItems(previous.sets) : [],
    });
  });

  // Sort progressed first, then lower, then maintained, then baseline
  const orderRank: Record<ExerciseProgressStatus, number> = {
    progressed: 0,
    lower: 1,
    maintained: 2,
    baseline: 3,
  };
  comparisons.sort((a, b) => orderRank[a.status] - orderRank[b.status] || a.exerciseName.localeCompare(b.exerciseName));

  return {
    monday,
    sunday,
    mondayStr,
    sundayStr,
    dateRangeLabel,
    days,
    plannedDaysCount,
    completedPlannedCount,
    extraWorkoutsCount,
    totalSessions,
    totalSets,
    totalVolumeKg,
    totalDurationMinutes,
    totalExercises: uniqueWeekExercises.size,
    comparisons,
    countsByStatus,
  };
}

/**
 * Finds the most recent local YYYY-MM-DD workout date with >= 1 logged set.
 */
export async function findLatestWorkoutDate(
  userId: string,
  beforeDateStr?: string
): Promise<string | null> {
  if (!userId) return null;
  try {
    let query = supabase
      .from('workout_logs')
      .select('id,start_time,workout_log_sets(id)')
      .eq('user_id', userId)
      .order('start_time', { ascending: false })
      .limit(20);

    if (beforeDateStr) {
      const [y, m, d] = beforeDateStr.split('-').map(Number);
      const pad = new Date(y, (m || 1) - 1, (d || 1) + 1);
      query = query.lte('start_time', `${formatDateKey(pad)}T23:59:59.999Z`);
    }

    const { data, error } = await query;
    if (error || !data) return null;

    for (const log of data as any[]) {
      if (!log?.start_time) continue;
      if (!Array.isArray(log.workout_log_sets) || log.workout_log_sets.length === 0) continue;
      const dk = formatDateKey(new Date(log.start_time));
      if (!beforeDateStr || dk <= beforeDateStr) {
        return dk;
      }
    }
    return null;
  } catch (err) {
    console.error('Error finding latest workout date:', err);
    return null;
  }
}

/**
 * Loads Workout Activity V2 with single batched historical lookback for "vs. Last Performed Session".
 */
export async function fetchWeeklyWorkoutActivityV2(
  userId: string,
  weekRefDate: Date,
  clockNow: Date
): Promise<WorkoutWeekActivityV2> {
  const { days: weekDays, sunday } = getWeekBoundaries(weekRefDate);
  const paddedEnd = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + 1);

  const [logsRes, masterMap, templateVersions, tmplRes] = await Promise.all([
    supabase
      .from('workout_logs')
      .select(`
        *,
        workout_log_sets (
          id,
          exercise_id,
          exercise_name,
          set_number,
          weight_kg,
          reps_completed,
          duration_seconds
        )
      `)
      .eq('user_id', userId)
      .lte('start_time', `${formatDateKey(paddedEnd)}T23:59:59.999Z`)
      .order('start_time', { ascending: false })
      .limit(90),
    fetchMasterExercisesMap(),
    getUserTemplateVersions(userId),
    supabase
      .from('workout_templates')
      .select('id, workout_template_days(id, day_name, is_enabled, workout_template_exercises(*, master_exercises(*)))')
      .eq('user_id', userId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(1),
  ]);

  const allCandidateLogs = (logsRes?.data || []) as any[];
  const fallbackTemplateDays = tmplRes?.data?.[0]?.workout_template_days || [];

  return buildWeeklyWorkoutActivityV2FromData({
    weekDays,
    allCandidateLogs,
    clockNow,
    masterMap,
    templateVersions,
    userId,
    fallbackTemplateDays,
  });
}

/**
 * Pure builder for Tab 2 ("Exercise Progress & Focus") across historical workout logs.
 */
export function buildExerciseFocusCatalog(
  logs: any[],
  masterMap: Record<string, MasterExercise> = {}
): ExerciseFocusSeries[] {
  const validLogs = (logs || [])
    .filter((l) => Boolean(l?.start_time) && Array.isArray(l?.workout_log_sets) && l.workout_log_sets.length > 0)
    .sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime());

  const byKey: Record<
    string,
    {
      exerciseId: string;
      exerciseName: string;
      category: string;
      rawSessions: { dateStr: string; workoutLabel: string; sets: any[] }[];
    }
  > = {};

  validLogs.forEach((log) => {
    const dateStr = formatDateKey(new Date(log.start_time));
    const workoutLabel = log.day_name || log.template_name || 'Workout';
    const perLog: Record<string, { exerciseId: string; exerciseName: string; sets: any[] }> = {};

    (log.workout_log_sets || []).forEach((s: any) => {
      const exId = s?.exercise_id || '';
      const masterEx =
        masterMap[exId] || (s?.exercise_name ? masterMap[s.exercise_name.toLowerCase().trim()] : undefined);
      const displayName = s?.exercise_name || masterEx?.exercise_name || 'Exercise';
      const key = getExerciseNormalizedKey(exId, displayName);
      if (!perLog[key]) {
        perLog[key] = { exerciseId: exId, exerciseName: displayName, sets: [] };
      }
      perLog[key].sets.push(s);
    });

    Object.entries(perLog).forEach(([key, grp]) => {
      const masterEx =
        masterMap[grp.exerciseId] || masterMap[grp.exerciseName.toLowerCase().trim()];
      if (!byKey[key]) {
        byKey[key] = {
          exerciseId: grp.exerciseId,
          exerciseName: grp.exerciseName,
          category: masterEx?.exercise_category || 'Strength',
          rawSessions: [],
        };
      }
      byKey[key].rawSessions.push({ dateStr, workoutLabel, sets: grp.sets });
    });
  });

  const series: ExerciseFocusSeries[] = [];

  Object.entries(byKey).forEach(([key, grp]) => {
    const allSets = grp.rawSessions.flatMap((s) => s.sets);
    const masterEx = masterMap[grp.exerciseId] || masterMap[grp.exerciseName.toLowerCase().trim()];
    const { trackingType, modality } = resolveExerciseModality(allSets, [], masterEx);
    const isWeighted = modality === 'weighted';

    const points: ExerciseTimelinePoint[] = grp.rawSessions.map((sess) => {
      const bestWeightKg = sess.sets.reduce((m, s) => Math.max(m, Number(s?.weight_kg) || 0), 0);
      const totalVolumeKg = computeSetsVolumeKg(sess.sets);
      const totalReps = sess.sets.reduce((sum, s) => sum + (Number(s?.reps_completed) || 0), 0);
      const totalSeconds = sess.sets.reduce((sum, s) => sum + (Number(s?.duration_seconds) || 0), 0);
      const score = Math.round(calculateExercisePerformanceScore(sess.sets, trackingType, isWeighted) * 10) / 10;

      return {
        dateStr: sess.dateStr,
        workoutLabel: sess.workoutLabel,
        setsCount: sess.sets.length,
        bestWeightKg,
        totalVolumeKg,
        totalReps,
        totalSeconds,
        score,
        summaryText: formatSetsSummary(sess.sets, trackingType, isWeighted),
        sets: toSetDataItems(sess.sets),
      };
    });

    if (points.length === 0) return;

    const prValue =
      modality === 'weighted'
        ? points.reduce((m, p) => Math.max(m, p.bestWeightKg), 0)
        : modality === 'timed'
        ? points.reduce((m, p) => Math.max(m, p.totalSeconds), 0)
        : points.reduce((m, p) => Math.max(m, p.totalReps), 0);

    const prLabel =
      modality === 'weighted'
        ? `${prValue} kg peak`
        : modality === 'timed'
        ? `${prValue}s total`
        : `${prValue} reps/session`;

    const latest = points[points.length - 1];
    const prev = points.length >= 2 ? points[points.length - 2] : null;
    const deltaVsPreviousPct =
      prev && prev.score > 0 ? Math.round(((latest.score - prev.score) / prev.score) * 100) : null;

    series.push({
      exerciseKey: key,
      exerciseId: grp.exerciseId,
      exerciseName: grp.exerciseName,
      category: grp.category,
      trackingType,
      modality,
      sessionsCount: points.length,
      latestDateStr: latest.dateStr,
      prValue,
      prLabel,
      latestSummary: latest.summaryText,
      deltaVsPreviousPct,
      points,
    });
  });

  series.sort((a, b) => b.sessionsCount - a.sessionsCount || b.latestDateStr.localeCompare(a.latestDateStr));
  return series;
}

export async function fetchAllExerciseFocusSeries(userId: string): Promise<ExerciseFocusSeries[]> {
  if (!userId) return [];
  const [logsRes, masterMap] = await Promise.all([
    supabase
      .from('workout_logs')
      .select(`
        id,
        start_time,
        day_name,
        template_name,
        workout_log_sets (
          id,
          exercise_id,
          exercise_name,
          set_number,
          weight_kg,
          reps_completed,
          duration_seconds
        )
      `)
      .eq('user_id', userId)
      .order('start_time', { ascending: false })
      .limit(120),
    fetchMasterExercisesMap(),
  ]);

  return buildExerciseFocusCatalog((logsRes?.data || []) as any[], masterMap);
}

/**
 * Save an Extra Workout session without touching user templates.
 */
export async function saveExtraWorkoutSession(
  userId: string,
  workoutDate: Date,
  durationSeconds: number,
  notes: string | null,
  exerciseSets: Array<{
    exerciseId: string;
    exerciseName: string;
    setNumber: number;
    weightKg: number;
    repsCompleted: number | null;
    durationSeconds: number | null;
  }>
): Promise<any> {
  const startTime = new Date(workoutDate);
  const endTime = new Date(startTime.getTime() + durationSeconds * 1000);

  const { data: newLog, error: logErr } = await supabase
    .from('workout_logs')
    .insert({
      user_id: userId,
      template_id: null,
      template_day_id: null,
      template_name: 'Extra Workout',
      day_name: 'Extra Workout',
      start_time: startTime.toISOString(),
      end_time: endTime.toISOString(),
      duration_seconds: durationSeconds,
      status: 'completed',
      notes: notes || 'Extra workout completed',
    })
    .select()
    .single();

  if (logErr) throw logErr;

  if (exerciseSets.length > 0) {
    const rows = exerciseSets.map((s) => ({
      workout_log_id: newLog.id,
      exercise_id: s.exerciseId,
      exercise_name: s.exerciseName,
      set_number: s.setNumber,
      weight_kg: s.weightKg,
      reps_completed: s.repsCompleted,
      duration_seconds: s.durationSeconds,
    }));

    const { error: setsErr } = await supabase.from('workout_log_sets').insert(rows);
    if (setsErr) throw setsErr;
  }

  return newLog;
}

/**
 * Fetches prior session sets and all-time peak benchmarks for a list of exercise IDs
 * in a single batched Supabase query (excluding any active in-progress workoutLogId).
 */
export async function fetchExerciseBenchmarks(
  userId: string,
  exerciseIds: string[],
  excludeWorkoutLogId?: string | null
): Promise<Record<string, ExerciseBenchmark>> {
  const uniqueIds = Array.from(new Set(exerciseIds.filter(Boolean)));
  if (!userId || uniqueIds.length === 0) return {};

  try {
    let query = supabase
      .from('workout_log_sets')
      .select(`
        exercise_id,
        set_number,
        weight_kg,
        reps_completed,
        duration_seconds,
        workout_log_id,
        workout_logs!inner (
          id,
          user_id,
          start_time,
          logged_at,
          status
        )
      `)
      .eq('workout_logs.user_id', userId)
      .in('exercise_id', uniqueIds);

    if (excludeWorkoutLogId) {
      query = query.neq('workout_log_id', excludeWorkoutLogId);
    }

    const { data, error } = await query;
    if (error || !data) {
      if (error) console.error('Failed to fetch exercise benchmarks:', error);
      return {};
    }

    // Group rows by exercise_id -> workout_log_id so we preserve NULL status rows safely in memory
    type GroupedLog = {
      workoutLogId: string;
      timestampMs: number;
      isoDate: string | null;
      sets: LastSessionSetBenchmark[];
    };

    const byExercise = new Map<string, Map<string, GroupedLog>>();

    for (const raw of data as any[]) {
      const parentLog = Array.isArray(raw.workout_logs) ? raw.workout_logs[0] : raw.workout_logs;
      if (!parentLog || parentLog.status === 'abandoned') continue;

      const exId = raw.exercise_id as string;
      const logId = raw.workout_log_id as string;
      if (!exId || !logId) continue;

      const isoDate = (parentLog.start_time || parentLog.logged_at || null) as string | null;
      const ts = isoDate ? new Date(isoDate).getTime() : 0;

      let logsMap = byExercise.get(exId);
      if (!logsMap) {
        logsMap = new Map<string, GroupedLog>();
        byExercise.set(exId, logsMap);
      }

      let group = logsMap.get(logId);
      if (!group) {
        group = { workoutLogId: logId, timestampMs: ts, isoDate, sets: [] };
        logsMap.set(logId, group);
      }

      group.sets.push({
        setNumber: Number(raw.set_number) || group.sets.length + 1,
        weightKg: Number(raw.weight_kg) || 0,
        reps: raw.reps_completed !== null && raw.reps_completed !== undefined ? Number(raw.reps_completed) : null,
        durationSeconds:
          raw.duration_seconds !== null && raw.duration_seconds !== undefined
            ? Number(raw.duration_seconds)
            : null,
      });
    }

    const result: Record<string, ExerciseBenchmark> = {};

    for (const exId of uniqueIds) {
      const logsMap = byExercise.get(exId);
      if (!logsMap || logsMap.size === 0) {
        result[exId] = {
          exerciseId: exId,
          lastPlayedAt: null,
          lastSets: [],
          bestWeightKg: 0,
          bestVolumeSetScore: 0,
          bestBodyweightReps: 0,
          bestDurationSeconds: 0,
          hasHistory: false,
        };
        continue;
      }

      const sortedLogs = Array.from(logsMap.values()).sort((a, b) => b.timestampMs - a.timestampMs);
      const latestLog = sortedLogs[0];
      const lastSets = [...latestLog.sets].sort((a, b) => a.setNumber - b.setNumber);

      let bestWeightKg = 0;
      let bestVolumeSetScore = 0;
      let bestBodyweightReps = 0;
      let bestDurationSeconds = 0;
      let hasAnyValidSet = false;

      for (const log of sortedLogs) {
        for (const s of log.sets) {
          const reps = s.reps ?? 0;
          const secs = s.durationSeconds ?? 0;
          const weight = s.weightKg || 0;
          if (reps <= 0 && secs <= 0 && weight <= 0) continue;

          hasAnyValidSet = true;

          if (weight > 0 && (reps > 0 || secs > 0)) {
            if (weight > bestWeightKg) bestWeightKg = weight;
            if (reps > 0) {
              const volScore = weight * reps;
              if (volScore > bestVolumeSetScore) bestVolumeSetScore = volScore;
            }
          }

          if (weight === 0 && reps > bestBodyweightReps) {
            bestBodyweightReps = reps;
          }

          if (secs > bestDurationSeconds) {
            bestDurationSeconds = secs;
          }
        }
      }

      result[exId] = {
        exerciseId: exId,
        lastPlayedAt: latestLog.isoDate,
        lastSets,
        bestWeightKg,
        bestVolumeSetScore,
        bestBodyweightReps,
        bestDurationSeconds,
        hasHistory: hasAnyValidSet,
      };
    }

    return result;
  } catch (err) {
    console.error('Error building exercise benchmarks:', err);
    return {};
  }
}

/**
 * Merges saved today sets (if resuming) + template targets + historical last-session prefill
 * without ever overwriting sets already saved in the active session.
 */
export function buildInitialSessionSets(params: {
  exerciseId: string;
  trackingType: 'reps' | 'timer';
  targetSets: number;
  targetReps: number;
  targetDurationSeconds: number;
  defaultWeightKg: number;
  savedTodaySets?: SessionSet[];
  benchmark?: ExerciseBenchmark;
}): SessionSet[] {
  const {
    exerciseId,
    trackingType,
    targetSets,
    targetReps,
    targetDurationSeconds,
    defaultWeightKg,
    savedTodaySets,
    benchmark,
  } = params;

  const isTimer = trackingType === 'timer';
  const count = Math.max(1, targetSets, savedTodaySets?.length || 0);
  const lastSets = benchmark?.lastSets || [];
  const savedByNum = new Map<number, SessionSet>();
  (savedTodaySets || []).forEach((s) => savedByNum.set(s.setNumber, s));

  const merged: SessionSet[] = [];
  for (let i = 0; i < count; i++) {
    const setNum = i + 1;
    const saved = savedByNum.get(setNum);
    if (saved) {
      merged.push({
        ...saved,
        localId: `${exerciseId}-set-${setNum}`,
        isPrefilled: false,
      });
      continue;
    }

    const hist =
      lastSets.length > 0
        ? lastSets.find((l) => l.setNumber === setNum) || lastSets[lastSets.length - 1]
        : undefined;

    if (hist) {
      const hasValidHist = isTimer
        ? (hist.durationSeconds ?? 0) > 0
        : (hist.reps ?? 0) > 0 || hist.weightKg > 0;
      if (hasValidHist) {
        merged.push({
          localId: `${exerciseId}-set-${setNum}`,
          setNumber: setNum,
          weightKg: hist.weightKg ?? defaultWeightKg ?? 0,
          reps: isTimer ? null : hist.reps ?? targetReps,
          durationSeconds: isTimer ? hist.durationSeconds ?? targetDurationSeconds : null,
          targetReps: isTimer ? null : targetReps,
          targetDurationSeconds: isTimer ? targetDurationSeconds : null,
          completed: false,
          isPrefilled: true,
        });
        continue;
      }
    }

    merged.push({
      localId: `${exerciseId}-set-${setNum}`,
      setNumber: setNum,
      weightKg: defaultWeightKg || 0,
      reps: isTimer ? null : targetReps,
      durationSeconds: isTimer ? targetDurationSeconds : null,
      targetReps: isTimer ? null : targetReps,
      targetDurationSeconds: isTimer ? targetDurationSeconds : null,
      completed: false,
      isPrefilled: false,
    });
  }

  return merged;
}
