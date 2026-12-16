import { supabase } from './supabaseClient';
import { clock } from './clock';
import { Profile } from '../types/database.types';
import {
  getUserNutritionTargets,
  calculateNutritionTargetsScore,
} from './nutritionHistoryService';
import {
  getUserTemplateVersions,
  getActiveTemplateVersionForDateSync,
} from './workoutTemplateVersionService';
import {
  calculateWorkoutDayCompletion,
  fetchWorkoutLogsForRange,
} from './workoutHistoryService';

export type StreakDayStatus = 'FULL' | 'PARTIAL' | 'MISSED' | 'FROZEN';

export interface DayStreakInfo {
  dateStr: string; // YYYY-MM-DD
  dayLabel: string; // M, T, W, TH, F, S, SU
  isToday: boolean;
  isFuture: boolean;
  isStreak: boolean;
  status: StreakDayStatus;
  workoutComplete: boolean;
  nutritionComplete: boolean;
  nutritionScore: number;
  isRestDay: boolean;
  isFrozen: boolean;
}

export interface StreakSummary {
  currentStreak: number;
  longestStreak: number;
  todayIsStreak: boolean;
  todayStatus: StreakDayStatus;
  todayWorkoutComplete: boolean;
  todayNutritionComplete: boolean;
  todayNutritionScore: number;
  todayIsRestDay: boolean;
  weeklyDays: DayStreakInfo[];
  streakMap: Record<string, DayStreakInfo>;
  freezeCount: number;
  frozenDates: string[];
  missedDayEligibleForFreeze: string | null; // Date string of missed day that can be saved by freeze
  consecutivePartialDays: number;
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT_DAY_LABELS = ['SU', 'M', 'T', 'W', 'TH', 'F', 'S'];

// Format Date object to YYYY-MM-DD
export function formatDateKey(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Storage helpers for streak freeze persistence
function getLocalFreezeData(userId: string): {
  freezeCount: number;
  frozenDates: string[];
  milestonesAwarded: number;
  declinedDates: string[];
} {
  try {
    const raw = localStorage.getItem(`fitbee_freeze_data_${userId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        freezeCount: Number(parsed.freezeCount) || 0,
        frozenDates: Array.isArray(parsed.frozenDates) ? parsed.frozenDates : [],
        milestonesAwarded: Number(parsed.milestonesAwarded) || 0,
        declinedDates: Array.isArray(parsed.declinedDates) ? parsed.declinedDates : [],
      };
    }
  } catch (e) {
    console.warn('Could not parse local freeze data:', e);
  }
  return { freezeCount: 0, frozenDates: [], milestonesAwarded: 0, declinedDates: [] };
}

function saveLocalFreezeData(
  userId: string,
  data: {
    freezeCount: number;
    frozenDates: string[];
    milestonesAwarded: number;
    declinedDates: string[];
  }
) {
  try {
    localStorage.setItem(`fitbee_freeze_data_${userId}`, JSON.stringify(data));
  } catch (e) {
    console.warn('Could not save local freeze data:', e);
  }
}

/**
 * Consumes 1 streak freeze to preserve streak on a missed day
 */
export async function consumeStreakFreeze(
  profile: Profile,
  missedDateStr: string,
  options?: { freezeCount?: number; milestonesEarned?: number }
): Promise<{ success: boolean; newFreezeCount: number }> {
  const userId = profile.id;
  const local = getLocalFreezeData(userId);

  let dbFreezeCount = profile.streak_freeze_count ?? local.freezeCount;
  let dbFrozenDates = profile.frozen_dates ?? local.frozenDates;
  let milestonesAwarded = profile.streak_milestones_awarded ?? local.milestonesAwarded;
  let dbDeclinedDates = profile.declined_freeze_dates ?? local.declinedDates;

  try {
    const { data: freshProfile } = await supabase
      .from('profiles')
      .select('streak_freeze_count, frozen_dates, streak_milestones_awarded, declined_freeze_dates')
      .eq('id', userId)
      .maybeSingle();
    if (freshProfile) {
      dbFreezeCount = freshProfile.streak_freeze_count ?? dbFreezeCount;
      dbFrozenDates = freshProfile.frozen_dates ?? dbFrozenDates;
      milestonesAwarded = freshProfile.streak_milestones_awarded ?? milestonesAwarded;
      dbDeclinedDates = freshProfile.declined_freeze_dates ?? dbDeclinedDates;
    }
  } catch (_) {}

  const effectiveMilestones = Math.max(milestonesAwarded, options?.milestonesEarned ?? milestonesAwarded);
  const availableFreezeCount = Math.max(dbFreezeCount, options?.freezeCount ?? dbFreezeCount);

  if (availableFreezeCount <= 0) {
    return { success: false, newFreezeCount: 0 };
  }

  const newCount = availableFreezeCount - 1;
  const newFrozenDates = Array.from(new Set([...dbFrozenDates, missedDateStr]));
  const newDeclinedDates = dbDeclinedDates.filter((d) => d !== missedDateStr);

  // Update local storage
  saveLocalFreezeData(userId, {
    freezeCount: newCount,
    frozenDates: newFrozenDates,
    milestonesAwarded: effectiveMilestones,
    declinedDates: newDeclinedDates,
  });

  // Update Supabase profiles cleanly on explicit user freeze action
  try {
    await supabase
      .from('profiles')
      .update({
        streak_freeze_count: newCount,
        frozen_dates: newFrozenDates,
        streak_milestones_awarded: effectiveMilestones,
        declined_freeze_dates: newDeclinedDates,
      })
      .eq('id', userId);
  } catch (err) {
    console.warn('Could not update profile freeze count in Supabase (will use local fallback):', err);
  }

  return { success: true, newFreezeCount: newCount };
}

/**
 * Declines using a streak freeze for a missed day
 */
export async function declineStreakFreeze(profile: Profile, missedDateStr: string): Promise<void> {
  const userId = profile.id;
  const local = getLocalFreezeData(userId);
  const existingDeclined = profile.declined_freeze_dates ?? local.declinedDates;
  const newDeclined = Array.from(new Set([...existingDeclined, missedDateStr]));

  saveLocalFreezeData(userId, {
    ...local,
    declinedDates: newDeclined,
  });

  try {
    await supabase
      .from('profiles')
      .update({
        declined_freeze_dates: newDeclined,
      })
      .eq('id', userId);
  } catch (err) {
    console.warn('Could not sync declined streak freeze to Supabase:', err);
  }
}

/**
 * Sets workout completion override for testing purposes
 */
export function setWorkoutCompletionForTesting(dateStr: string, complete: boolean | null): void {
  if (!import.meta.env.DEV) return;
  try {
    if (complete === null) {
      localStorage.removeItem(`fitbee_test_workout_${dateStr}`);
    } else {
      localStorage.setItem(`fitbee_test_workout_${dateStr}`, complete ? 'true' : 'false');
    }
  } catch (e) {
    console.warn('Could not set test workout completion:', e);
  }
}

/**
 * Calculates user streak data derived from real Supabase historical logs and application clock.
 * Incorporates target proximity scoring, 4-day partial grace period, and streak freeze rules.
 */
export async function getStreakSummary(profile: Profile): Promise<StreakSummary> {
  const userId = profile.id;
  const now = clock.now();
  const todayStr = formatDateKey(now);

  // Freeze state resolution (Read fresh freeze columns from profiles with local fallback — never write during read)
  const local = getLocalFreezeData(userId);
  let dbFreezeCount = profile.streak_freeze_count ?? local.freezeCount;
  let frozenDates = profile.frozen_dates ?? local.frozenDates;
  let milestonesAwarded = profile.streak_milestones_awarded ?? local.milestonesAwarded;
  let dbDeclinedDates = profile.declined_freeze_dates ?? [];

  try {
    const { data: freezeProfile, error: freezeErr } = await supabase
      .from('profiles')
      .select('streak_freeze_count, frozen_dates, streak_milestones_awarded, declined_freeze_dates')
      .eq('id', userId)
      .maybeSingle();

    if (!freezeErr && freezeProfile) {
      dbFreezeCount = freezeProfile.streak_freeze_count ?? dbFreezeCount;
      frozenDates = freezeProfile.frozen_dates ?? frozenDates;
      milestonesAwarded = freezeProfile.streak_milestones_awarded ?? milestonesAwarded;
      dbDeclinedDates = freezeProfile.declined_freeze_dates ?? dbDeclinedDates;
    }
  } catch (_) {}

  const declinedDates = new Set<string>([...local.declinedDates, ...dbDeclinedDates]);

  // 1. Fetch template versions & earliest user activity to size lookback >60 days safely
  const [templateVersions, { data: earliestNutRow }, { data: earliestWorkoutRow }] =
    await Promise.all([
      getUserTemplateVersions(userId),
      supabase
        .from('nutrition_logs')
        .select('date')
        .eq('user_id', userId)
        .order('date', { ascending: true })
        .limit(1)
        .maybeSingle(),
      supabase
        .from('workout_logs')
        .select('start_time')
        .eq('user_id', userId)
        .not('start_time', 'is', null)
        .order('start_time', { ascending: true })
        .limit(1)
        .maybeSingle(),
    ]);

  // 2. Fetch full lookback window (>60 days up to 365 days based on earliest logged activity)
  let earliestMs = Infinity;
  if (earliestNutRow?.date) {
    const t = new Date(`${earliestNutRow.date}T12:00:00`).getTime();
    if (!Number.isNaN(t)) earliestMs = Math.min(earliestMs, t);
  }
  if (earliestWorkoutRow?.start_time) {
    const t = new Date(earliestWorkoutRow.start_time).getTime();
    if (!Number.isNaN(t)) earliestMs = Math.min(earliestMs, t);
  }
  const historySpanDays = Number.isFinite(earliestMs)
    ? Math.ceil((now.getTime() - earliestMs) / 86400000) + 2
    : 60;
  const lookbackDays = Math.max(60, Math.min(365, historySpanDays));
  const startDate = new Date(now);
  startDate.setDate(startDate.getDate() - lookbackDays);
  const startDateStr = formatDateKey(startDate);

  const [{ data: nutritionLogs, error: nutritionErr }, { data: walkingLogs, error: walkingErr }] =
    await Promise.all([
      supabase
        .from('nutrition_logs')
        .select('*')
        .eq('user_id', userId)
        .gte('date', startDateStr)
        .lte('date', todayStr),
      supabase
        .from('daily_walking_logs')
        .select('date, calories_burned')
        .eq('user_id', userId)
        .gte('date', startDateStr)
        .lte('date', todayStr),
    ]);

  if (nutritionErr) {
    throw new Error(`Could not load nutrition logs for streak calculation: ${nutritionErr.message}`);
  }
  if (walkingErr) {
    console.warn('Could not load walking logs for streak summary:', walkingErr.message);
  }

  const nutritionMap: Record<string, any> = {};
  (nutritionLogs || []).forEach((log: any) => {
    nutritionMap[log.date] = log;
  });

  const walkingMap: Record<string, number> = {};
  (walkingLogs || []).forEach((w: any) => {
    walkingMap[w.date] = Number(w.calories_burned) || 0;
  });

  // 3. Fetch workout logs & sets across full lookback range
  const workoutLogs = await fetchWorkoutLogsForRange(userId, startDateStr, todayStr, undefined, true);

  const workoutLogsByDate: Record<string, any[]> = {};
  (workoutLogs || []).forEach((log: any) => {
    if (log.start_time) {
      const logDate = formatDateKey(new Date(log.start_time));
      if (!workoutLogsByDate[logDate]) {
        workoutLogsByDate[logDate] = [];
      }
      workoutLogsByDate[logDate].push(log);
    }
  });

  // Target nutrition values from profile
  const targets = getUserNutritionTargets(profile);

  // 4. Build daily info across lookback range up to today
  const dailyRawList: {
    date: Date;
    dateStr: string;
    dayLabel: string;
    isToday: boolean;
    isFuture: boolean;
    restDay: boolean;
    workoutComplete: boolean;
    nutritionComplete: boolean;
    nutritionScore: number;
    isFrozen: boolean;
    rawStatus: StreakDayStatus;
  }[] = [];

  for (let i = lookbackDays; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const dateStr = formatDateKey(d);
    const isToday = dateStr === todayStr;
    const isFuture = d > now && !isToday;

    // Resolve template version effective on this date
    const activeVersion = getActiveTemplateVersionForDateSync(userId, d, templateVersions);
    const hasActiveTemplate = activeVersion !== null;
    const weekdayName = WEEKDAY_NAMES[d.getDay()].toLowerCase();
    const scheduledDays = (activeVersion?.scheduled_days || []).map((x) => x.toLowerCase());
    const isScheduledWorkoutDay = hasActiveTemplate && scheduledDays.includes(weekdayName);
    const restDay = hasActiveTemplate && !isScheduledWorkoutDay;

    const dayWorkoutLogs = workoutLogsByDate[dateStr] || [];
    const workoutCompletion = calculateWorkoutDayCompletion(
      d,
      activeVersion,
      dayWorkoutLogs,
      !isFuture
    );

    // Support test override strictly in DEV builds
    const testOverride =
      import.meta.env.DEV && typeof window !== 'undefined'
        ? localStorage.getItem(`fitbee_test_workout_${dateStr}`)
        : null;
    const hasSatisfiedWorkout =
      testOverride !== null ? testOverride === 'true' : workoutCompletion.isCompleted;
    const hasAnyWorkout = workoutCompletion.hasAnyWorkout;

    // Nutrition requirement: overall Nutrition Targets score >= 85%
    const nutLog = nutritionMap[dateStr];
    let nutritionScore = 0;
    let nutritionComplete = false;

    if (nutLog) {
      const walkingBurn = walkingMap[dateStr] || 0;
      const scoreResult = calculateNutritionTargetsScore(
        {
          calories: Number(nutLog.total_calories) || 0,
          protein: Number(nutLog.total_protein) || 0,
          carbs: Number(nutLog.total_carbs) || 0,
          fat: Number(nutLog.total_fat) || 0,
        },
        targets,
        walkingBurn
      );
      nutritionScore = scoreResult.overallScore;
      nutritionComplete = scoreResult.isCompleted;
    }

    const isFrozen = frozenDates.includes(dateStr);
    const dayIndex = d.getDay();
    const dayLabel = SHORT_DAY_LABELS[dayIndex];

    // Determine initial daily status
    let status: StreakDayStatus = 'MISSED';

    if (isFrozen) {
      status = 'FROZEN';
    } else if (hasActiveTemplate) {
      if (isScheduledWorkoutDay) {
        // Scheduled workout day: both needed for FULL, either for PARTIAL
        if (hasSatisfiedWorkout && nutritionComplete) {
          status = 'FULL';
        } else if (hasSatisfiedWorkout || nutritionComplete) {
          status = 'PARTIAL';
        } else {
          status = 'MISSED';
        }
      } else {
        // Scheduled rest day: completing nutrition satisfies the day (FULL).
        // Extra workout with missed nutrition is PARTIAL.
        // Neither completed is MISSED (no free streak for doing nothing).
        if (nutritionComplete) {
          status = 'FULL';
        } else if (hasAnyWorkout) {
          status = 'PARTIAL';
        } else {
          status = 'MISSED';
        }
      }
    } else {
      // Prior to template creation: real logged activity counts, no free passes
      if (nutritionComplete && hasAnyWorkout) {
        status = 'FULL';
      } else if (nutritionComplete || hasAnyWorkout) {
        status = 'PARTIAL';
      } else {
        status = 'MISSED';
      }
    }

    const isWorkoutCompletedForDay = isScheduledWorkoutDay
      ? hasSatisfiedWorkout
      : hasAnyWorkout || restDay;

    dailyRawList.push({
      date: d,
      dateStr,
      dayLabel,
      isToday,
      isFuture,
      restDay,
      workoutComplete: isWorkoutCompletedForDay,
      nutritionComplete,
      nutritionScore,
      isFrozen,
      rawStatus: status,
    });
  }

  // 5. Evaluate Chronological Streak & 4-Day Partial Grace
  const streakMap: Record<string, DayStreakInfo> = {};
  let runningStreak = 0;
  let consecutivePartial = 0;
  let longestStreak = 0;
  let missedDayEligibleForFreeze: string | null = null;

  for (let i = 0; i < dailyRawList.length; i++) {
    const item = dailyRawList[i];
    const {
      dateStr,
      dayLabel,
      isToday,
      isFuture,
      restDay,
      workoutComplete,
      nutritionComplete,
      nutritionScore,
      isFrozen,
      rawStatus,
    } = item;

    let status: StreakDayStatus = rawStatus;
    let countsTowardStreak = false;

    if (status === 'FROZEN') {
      countsTowardStreak = true;
      runningStreak++;
      consecutivePartial = 0; // Freeze saves streak and resets partial count
    } else if (status === 'FULL') {
      countsTowardStreak = true;
      runningStreak++;
      consecutivePartial = 0; // Full day resets partial grace counter
    } else if (status === 'PARTIAL') {
      consecutivePartial++;
      if (consecutivePartial <= 4) {
        countsTowardStreak = true;
        runningStreak++;
      } else {
        // 5th consecutive partial day breaks the streak!
        countsTowardStreak = false;
        runningStreak = 0;
        consecutivePartial = 0;
        status = 'MISSED';
      }
    } else {
      // Neither completed -> MISSED
      countsTowardStreak = false;

      // Only prompt to freeze if yesterday broke an active streak (never stale or multi-day gaps)
      const isYesterday = i === dailyRawList.length - 2;
      if (isYesterday && runningStreak > 0 && !declinedDates.has(dateStr)) {
        missedDayEligibleForFreeze = dateStr;
      }

      runningStreak = 0;
      consecutivePartial = 0;
    }

    if (runningStreak > longestStreak) {
      longestStreak = runningStreak;
    }

    streakMap[dateStr] = {
      dateStr,
      dayLabel,
      isToday,
      isFuture,
      isStreak: !isFuture && countsTowardStreak,
      status,
      workoutComplete,
      nutritionComplete,
      nutritionScore,
      isRestDay: restDay,
      isFrozen,
    };
  }

  // 6. Current active streak determination
  const todayInfo = streakMap[todayStr];
  let currentStreak = 0;

  // If today is completed (FULL, PARTIAL <= 4, or FROZEN), currentStreak is runningStreak
  // If today is not completed yet (MISSED so far today), check streak up to yesterday!
  if (todayInfo?.isStreak) {
    currentStreak = runningStreak;
  } else {
    // Re-evaluate streak ending at yesterday
    let testStreak = 0;
    for (let i = 0; i < dailyRawList.length - 1; i++) {
      const item = dailyRawList[i];
      const info = streakMap[item.dateStr];
      if (info.isStreak) {
        testStreak++;
      } else {
        testStreak = 0;
      }
    }
    currentStreak = testStreak;
  }

  // 7. Milestone Award System: 1 freeze per 25 completed streak days (pure in-memory calculation)
  const effectiveMaxStreak = Math.max(currentStreak, longestStreak);
  const totalMilestonesEarned = Math.floor(effectiveMaxStreak / 25);
  const unclaimedMilestones = Math.max(0, totalMilestonesEarned - milestonesAwarded);
  const freezeCount = dbFreezeCount + unclaimedMilestones;

  // Determine if missed day should trigger freeze prompt modal
  // Eligible if: freezeCount > 0, missedDay is identified, and wasn't declined
  const eligiblePrompt =
    freezeCount > 0 &&
    missedDayEligibleForFreeze !== null &&
    !declinedDates.has(missedDayEligibleForFreeze)
      ? missedDayEligibleForFreeze
      : null;

  // 8. Build current week's 7 days (Monday to Sunday)
  const currentDayOfWeek = now.getDay();
  const distanceToMonday = currentDayOfWeek === 0 ? 6 : currentDayOfWeek - 1;
  const mondayDate = new Date(now);
  mondayDate.setDate(mondayDate.getDate() - distanceToMonday);

  const weeklyDays: DayStreakInfo[] = [];
  for (let i = 0; i < 7; i++) {
    const wDate = new Date(mondayDate);
    wDate.setDate(wDate.getDate() + i);
    const dateStr = formatDateKey(wDate);
    const dayIndex = wDate.getDay();
    const dayLabel = SHORT_DAY_LABELS[dayIndex];
    const isToday = dateStr === todayStr;
    const isFuture = wDate > now && !isToday;

    const existing = streakMap[dateStr];
    if (existing) {
      weeklyDays.push(existing);
    } else {
      const wVersion = getActiveTemplateVersionForDateSync(userId, wDate, templateVersions);
      const hasWTemplate = wVersion !== null;
      const wWeekday = WEEKDAY_NAMES[wDate.getDay()].toLowerCase();
      const wIsScheduled = hasWTemplate && (wVersion.scheduled_days || []).map(x => x.toLowerCase()).includes(wWeekday);
      const restDay = hasWTemplate && !wIsScheduled;
      weeklyDays.push({
        dateStr,
        dayLabel,
        isToday,
        isFuture,
        isStreak: false,
        status: 'MISSED',
        workoutComplete: restDay,
        nutritionComplete: false,
        nutritionScore: 0,
        isRestDay: restDay,
        isFrozen: false,
      });
    }
  }

  return {
    currentStreak,
    longestStreak,
    todayIsStreak: Boolean(todayInfo?.isStreak),
    todayStatus: todayInfo?.status || 'MISSED',
    todayWorkoutComplete: Boolean(todayInfo?.workoutComplete),
    todayNutritionComplete: Boolean(todayInfo?.nutritionComplete),
    todayNutritionScore: todayInfo?.nutritionScore || 0,
    todayIsRestDay: Boolean(todayInfo?.isRestDay),
    weeklyDays,
    streakMap,
    freezeCount,
    frozenDates,
    missedDayEligibleForFreeze: eligiblePrompt,
    consecutivePartialDays: consecutivePartial,
  };
}
