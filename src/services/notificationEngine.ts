/**
 * FitBee Context-Aware Notification Decision Engine
 *
 * Implements:
 * - Local timezone & evaluation window resolution (08:00, 12:00, 15:00, 19:00, 22:00)
 * - Raw daily state calculation (Habits, Food, Workout)
 * - User preference filtering
 * - Mandatory category combination logic (single combined notification)
 * - Time-based and context-aware intensity scaling (CALM, NUDGE, CHAOS)
 * - Non-gendered, varied message selection
 * - 5/day hard limit & idempotency verification
 */

import { supabase } from './supabaseClient';
import {
  NotificationState,
  NotificationIntensity,
  NotificationMessageItem,
  selectNotificationMessage,
} from './notificationMessages';
import { calculateNutritionTargetsScore, getUserNutritionTargets } from './nutritionHistoryService';
import { Profile } from '../types/database.types';
import {
  getUserTemplateVersions,
  getActiveTemplateVersionForDateSync,
} from './workoutTemplateVersionService';
import {
  calculateWorkoutDayCompletion,
  fetchWorkoutLogsForRange,
} from './workoutHistoryService';

export const EVALUATION_SLOTS = ['08:00', '12:00', '15:00', '19:00', '22:00'] as const;
export type EvaluationSlot = (typeof EVALUATION_SLOTS)[number];

export const DEFAULT_NOTIFICATION_SLOTS: Record<number, EvaluationSlot> = {
  8: '08:00',
  12: '12:00',
  15: '15:00',
  19: '19:00',
  22: '22:00',
};

export function isHourInQuietHours(
  hour: number,
  quietStart?: number | null,
  quietEnd?: number | null
): boolean {
  if (typeof quietStart !== 'number' || typeof quietEnd !== 'number') return false;
  if (quietStart === quietEnd) return false;
  if (quietStart < quietEnd) {
    return hour >= quietStart && hour < quietEnd;
  }
  return hour >= quietStart || hour < quietEnd;
}

export interface UserNotificationSettings {
  user_id: string;
  notifications_enabled: boolean;
  habit_notifications_enabled: boolean;
  food_notifications_enabled: boolean;
  workout_notifications_enabled: boolean;
  timezone: string;
  habit_reminder_hour?: number | null;
  food_reminder_hour?: number | null;
  workout_reminder_hour?: number | null;
  quiet_hours_start?: number | null;
  quiet_hours_end?: number | null;
}

export interface UserLocalTimeInfo {
  localDate: string; // YYYY-MM-DD
  localTime: string; // HH:mm
  hour: number;
  minute: number;
  weekdayName: string; // 'Monday', 'Tuesday', etc.
  currentSlot: EvaluationSlot | null;
}

export interface RawCategoryState {
  habitPending: boolean;
  foodPending: boolean;
  workoutPending: boolean;
  habitDetails: {
    totalHabits: number;
    completedHabits: number;
    incompleteHabits: number;
  };
  workoutDetails: {
    isScheduledToday: boolean;
    isCompletedToday: boolean;
  };
  foodDetails: {
    isLoggedToday: boolean;
    isTargetsMet: boolean;
    currentCalories: number;
  };
}

export interface NotificationEvaluationResult {
  shouldSend: boolean;
  userId: string;
  localDate: string;
  slot: EvaluationSlot | string;
  state: NotificationState | 'NONE';
  intensity: NotificationIntensity;
  message?: NotificationMessageItem;
  deepLinkUrl: string;
  reason?: string;
  pendingCategories: ('HABIT' | 'FOOD' | 'WORKOUT')[];
}


/**
 * Resolves user local date, time, weekday, and matching evaluation slot based on their timezone.
 */
export function getUserLocalTimeInfo(timezone: string = 'UTC', baseDate: Date = new Date()): UserLocalTimeInfo {
  let tz = timezone || 'UTC';
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
  } catch (_) {
    tz = 'UTC';
  }

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'long',
  });

  const parts = formatter.formatToParts(baseDate);
  const partMap: Record<string, string> = {};
  for (const part of parts) {
    partMap[part.type] = part.value;
  }

  const year = partMap.year;
  const month = partMap.month;
  const day = partMap.day;
  const hour = parseInt(partMap.hour || '0', 10) % 24;
  const minute = parseInt(partMap.minute || '0', 10);
  const weekdayName = partMap.weekday || 'Monday';

  const localDate = `${year}-${month}-${day}`;
  const localTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

  // Match slot: within the evaluation window
  let currentSlot: EvaluationSlot | null = null;
  if (hour === 8) currentSlot = '08:00';
  else if (hour === 12) currentSlot = '12:00';
  else if (hour === 15) currentSlot = '15:00';
  else if (hour === 19) currentSlot = '19:00';
  else if (hour === 22) currentSlot = '22:00';

  return {
    localDate,
    localTime,
    hour,
    minute,
    weekdayName,
    currentSlot,
  };
}

/**
 * Determines notification intensity from evaluation slot and local time.
 */
export function getIntensityForSlot(slot: EvaluationSlot | string, hour?: number): NotificationIntensity {
  if (slot === '22:00' || (hour !== undefined && hour >= 21)) {
    return 'CHAOS';
  }
  if (slot === '15:00' || slot === '19:00' || (hour !== undefined && hour >= 14 && hour < 21)) {
    return 'NUDGE';
  }
  return 'CALM';
}

/**
 * Deep link target based on final combined notification state.
 */
export function getDeepLinkForState(state: NotificationState | 'NONE'): string {
  switch (state) {
    case 'HABIT':
      return '/?tab=habits';
    case 'FOOD':
      return '/?tab=meal';
    case 'WORKOUT':
      return '/?tab=workout';
    case 'HABIT_FOOD':
    case 'HABIT_WORKOUT':
    case 'FOOD_WORKOUT':
    case 'HABIT_FOOD_WORKOUT':
    default:
      return '/?tab=home';
  }
}

/**
 * Calculates start and end of user's local calendar day in UTC ISO format.
 */
export function getLocalDayBoundaries(localDate: string, timezone: string = 'UTC'): { startIso: string; endIso: string } {
  try {
    const [y, m, d] = localDate.split('-').map(Number);
    const refUtc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    const tzStr = timezone || 'UTC';
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tzStr,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(refUtc);

    let tzYear = y;
    let tzMonth = m;
    let tzDay = d;
    let tzHour = 12;
    let tzMinute = 0;
    let tzSecond = 0;
    for (const p of parts) {
      if (p.type === 'year') tzYear = parseInt(p.value, 10);
      if (p.type === 'month') tzMonth = parseInt(p.value, 10);
      if (p.type === 'day') tzDay = parseInt(p.value, 10);
      if (p.type === 'hour') tzHour = parseInt(p.value, 10) % 24;
      if (p.type === 'minute') tzMinute = parseInt(p.value, 10);
      if (p.type === 'second') tzSecond = parseInt(p.value, 10);
    }
    const tzWallUtcMs = Date.UTC(tzYear, tzMonth - 1, tzDay, tzHour, tzMinute, tzSecond);
    const offsetMs = tzWallUtcMs - refUtc.getTime();

    const startUtc = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - offsetMs);
    const endUtc = new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999) - offsetMs);

    return {
      startIso: startUtc.toISOString(),
      endIso: endUtc.toISOString(),
    };
  } catch {
    return {
      startIso: `${localDate}T00:00:00.000Z`,
      endIso: `${localDate}T23:59:59.999Z`,
    };
  }
}

/**
 * Calculates raw daily pending state for Habits, Food, and Workout.
 * Uses existing Supabase tables and models as the canonical source of truth.
 */
export async function calculateRawDailyState(
  userId: string,
  localDate: string,
  _weekdayName?: string,
  profile?: Profile | null,
  _timezone: string = 'UTC',
  client?: any
): Promise<RawCategoryState> {
  const db = client || supabase;

  // 0. Attempt atomic, RLS-unblocked RPC check (authoritative server-side evaluation)
  try {
    const weekday =
      _weekdayName ||
      new Date(localDate + 'T12:00:00Z').toLocaleDateString('en-US', {
        weekday: 'long',
        timeZone: 'UTC',
      });
    const { data: rawRpc, error: rpcErr } = await db.rpc('get_user_notification_raw_state', {
      p_user_id: userId,
      p_local_date: localDate,
      p_weekday: weekday,
    });

    if (!rpcErr && rawRpc) {
      return {
        habitPending: Boolean(rawRpc.habitPending),
        foodPending: Boolean(rawRpc.foodPending),
        workoutPending: Boolean(rawRpc.workoutPending),
        habitDetails: rawRpc.habitDetails || { totalHabits: 0, completedHabits: 0, incompleteHabits: 0 },
        workoutDetails: rawRpc.workoutDetails || { isScheduledToday: false, isCompletedToday: false },
        foodDetails: rawRpc.foodDetails || { isLoggedToday: false, isTargetsMet: false, currentCalories: 0 },
      };
    }
  } catch (err) {
    console.warn('RPC get_user_notification_raw_state failed, using table fallback:', err);
  }

  // ─────────────────────────────────────────────────────────────
  // 1. HABITS (Fallback)
  // ─────────────────────────────────────────────────────────────
  let habitPending = false;
  let totalHabits = 0;
  let completedHabits = 0;

  try {
    const { data: habits } = await db
      .from('habits')
      .select('id, is_active, notifications_enabled, reminder_hour')
      .eq('user_id', userId)
      .eq('is_active', true);

    const notifHabits = (habits || []).filter((h: any) => Boolean(h.notifications_enabled));
    totalHabits = notifHabits.length;

    if (totalHabits > 0) {
      const { data: logs } = await db
        .from('habit_logs')
        .select('habit_id, is_completed')
        .eq('user_id', userId)
        .eq('date', localDate);

      const completedSet = new Set<string>();
      (logs || []).forEach((l: any) => {
        if (l.is_completed) completedSet.add(l.habit_id);
      });

      completedHabits = notifHabits.filter((h: any) => completedSet.has(h.id)).length;
      // Pending if any active habit with notifications enabled is not completed today
      habitPending = completedHabits < totalHabits;
    } else {
      // User has no active habits with notifications enabled -> never send habit notification
      habitPending = false;
    }
  } catch (err) {
    console.warn('Error evaluating habits for notification:', err);
  }

  // ─────────────────────────────────────────────────────────────
  // 2. FOOD / NUTRITION
  // ─────────────────────────────────────────────────────────────
  let foodPending = true;
  let isLoggedToday = false;
  let isTargetsMet = false;
  let currentCalories = 0;

  try {
    const { data: nutLog } = await db
      .from('nutrition_logs')
      .select('*')
      .eq('user_id', userId)
      .eq('date', localDate)
      .maybeSingle();

    if (nutLog) {
      currentCalories = Number(nutLog.total_calories) || 0;
      isLoggedToday = currentCalories > 0 || (Number(nutLog.total_protein) || 0) > 0;

      if (profile) {
        const targets = getUserNutritionTargets(profile, localDate);
        const scoreResult = calculateNutritionTargetsScore(
          {
            calories: currentCalories,
            protein: Number(nutLog.total_protein) || 0,
            carbs: Number(nutLog.total_carbs) || 0,
            fat: Number(nutLog.total_fat) || 0,
          },
          targets
        );

        isTargetsMet = scoreResult.isCompleted;
        if (isTargetsMet) {
          foodPending = false;
        }
      }
    } else {
      // No log created yet -> food logging is pending
      foodPending = true;
    }
  } catch (err) {
    console.warn('Error evaluating nutrition for notification:', err);
  }

  // ─────────────────────────────────────────────────────────────
  // 3. WORKOUT
  // ─────────────────────────────────────────────────────────────
  let workoutPending = false;
  let isScheduledToday = false;
  let isCompletedToday = false;

  try {
    const versions = await getUserTemplateVersions(userId, db);
    const [y, m, dayNum] = localDate.split('-').map(Number);
    const targetDate = new Date(y, m - 1, dayNum);
    const activeVersion = getActiveTemplateVersionForDateSync(userId, targetDate, versions);

    const workoutLogs = await fetchWorkoutLogsForRange(userId, localDate, localDate, db);
    const completion = calculateWorkoutDayCompletion(targetDate, activeVersion, workoutLogs, true);

    isScheduledToday = completion.isScheduled;
    isCompletedToday = completion.isCompleted;
    workoutPending = isScheduledToday && !isCompletedToday;
  } catch (err) {
    console.warn('Error evaluating workout for notification:', err);
  }

  return {
    habitPending,
    foodPending,
    workoutPending,
    habitDetails: {
      totalHabits,
      completedHabits,
      incompleteHabits: Math.max(0, totalHabits - completedHabits),
    },
    workoutDetails: {
      isScheduledToday,
      isCompletedToday,
    },
    foodDetails: {
      isLoggedToday,
      isTargetsMet,
      currentCalories,
    },
  };
}

/**
 * Combines category pending states according to the mandatory combination rules.
 */
export function resolveCombinedNotificationState(
  habitActive: boolean,
  foodActive: boolean,
  workoutActive: boolean
): NotificationState | 'NONE' {
  if (habitActive && foodActive && workoutActive) {
    return 'HABIT_FOOD_WORKOUT';
  }
  if (habitActive && workoutActive) {
    return 'HABIT_WORKOUT';
  }
  if (habitActive && foodActive) {
    return 'HABIT_FOOD';
  }
  if (foodActive && workoutActive) {
    return 'FOOD_WORKOUT';
  }
  if (habitActive) {
    return 'HABIT';
  }
  if (foodActive) {
    return 'FOOD';
  }
  if (workoutActive) {
    return 'WORKOUT';
  }
  return 'NONE';
}

/**
 * Evaluates the full context-aware notification decision for a user.
 */
export async function evaluateNotificationDecision(
  userId: string,
  slotOverride?: EvaluationSlot | string,
  profileOverride?: Profile | null,
  recentMessageIds: string[] = [],
  client?: any
): Promise<NotificationEvaluationResult> {
  const db = client || supabase;

  // 1. Fetch user notification settings
  const { data: settingsRow } = await db
    .from('user_settings')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  const settings: UserNotificationSettings = {
    user_id: userId,
    notifications_enabled: settingsRow ? Boolean(settingsRow.notifications_enabled) : true,
    habit_notifications_enabled: settingsRow ? Boolean(settingsRow.habit_notifications_enabled) : true,
    food_notifications_enabled: settingsRow ? Boolean(settingsRow.food_notifications_enabled) : true,
    workout_notifications_enabled: settingsRow ? Boolean(settingsRow.workout_notifications_enabled) : true,
    timezone: settingsRow?.timezone || 'UTC',
    habit_reminder_hour: settingsRow?.habit_reminder_hour ?? null,
    food_reminder_hour: settingsRow?.food_reminder_hour ?? null,
    workout_reminder_hour: settingsRow?.workout_reminder_hour ?? null,
    quiet_hours_start: settingsRow?.quiet_hours_start ?? null,
    quiet_hours_end: settingsRow?.quiet_hours_end ?? null,
  };

  if (
    !settings.notifications_enabled ||
    (!settings.habit_notifications_enabled &&
      !settings.food_notifications_enabled &&
      !settings.workout_notifications_enabled)
  ) {
    return {
      shouldSend: false,
      userId,
      localDate: '',
      slot: slotOverride || '08:00',
      state: 'NONE',
      intensity: 'CALM',
      deepLinkUrl: '/?tab=home',
      reason: 'All notification categories or master switch are disabled.',
      pendingCategories: [],
    };
  }

  // 2. Resolve local timezone & candidate slot
  const timeInfo = getUserLocalTimeInfo(settings.timezone);
  const slot = slotOverride || timeInfo.currentSlot || '08:00';
  const slotHour = parseInt(String(slot).split(':')[0] || '', 10);
  const evalHour = Number.isFinite(slotHour) ? slotHour : timeInfo.hour;
  const intensity = getIntensityForSlot(slot, evalHour);

  if (!slotOverride && isHourInQuietHours(evalHour, settings.quiet_hours_start, settings.quiet_hours_end)) {
    return {
      shouldSend: false,
      userId,
      localDate: timeInfo.localDate,
      slot,
      state: 'NONE',
      intensity,
      deepLinkUrl: '/?tab=home',
      reason: 'User is currently in configured quiet hours.',
      pendingCategories: [],
    };
  }

  // 3. Fetch profile if not provided
  let profile = profileOverride;
  if (!profile) {
    const { data: prof } = await db.from('profiles').select('*').eq('id', userId).maybeSingle();
    profile = prof;
  }

  // 4. Calculate raw daily state from database
  const rawState = await calculateRawDailyState(userId, timeInfo.localDate, timeInfo.weekdayName, profile, settings.timezone, db);

  // 5. Apply user preferences + per-category / per-habit preferred hour filter
  const isDefaultSlot = Boolean(DEFAULT_NOTIFICATION_SLOTS[evalHour]);
  let habitDueThisHour =
    settings.habit_reminder_hour == null ? isDefaultSlot : settings.habit_reminder_hour === evalHour;

  if (!habitDueThisHour && settings.habit_notifications_enabled) {
    const { data: customHabitHours } = await db
      .from('habits')
      .select('id')
      .eq('user_id', userId)
      .eq('is_active', true)
      .eq('notifications_enabled', true)
      .eq('reminder_hour', evalHour)
      .limit(1);
    if (customHabitHours && customHabitHours.length > 0) {
      habitDueThisHour = true;
    }
  }

  const foodDueThisHour =
    settings.food_reminder_hour == null ? isDefaultSlot : settings.food_reminder_hour === evalHour;
  const workoutDueThisHour =
    settings.workout_reminder_hour == null ? isDefaultSlot : settings.workout_reminder_hour === evalHour;

  const habitActive = rawState.habitPending && settings.habit_notifications_enabled && (Boolean(slotOverride) ? (habitDueThisHour || !isDefaultSlot ? habitDueThisHour : true) : habitDueThisHour);
  const foodActive = rawState.foodPending && settings.food_notifications_enabled && (Boolean(slotOverride) ? (foodDueThisHour || !isDefaultSlot ? foodDueThisHour : true) : foodDueThisHour);
  const workoutActive = rawState.workoutPending && settings.workout_notifications_enabled && (Boolean(slotOverride) ? (workoutDueThisHour || !isDefaultSlot ? workoutDueThisHour : true) : workoutDueThisHour);

  const pendingCategories: ('HABIT' | 'FOOD' | 'WORKOUT')[] = [];
  if (habitActive) pendingCategories.push('HABIT');
  if (foodActive) pendingCategories.push('FOOD');
  if (workoutActive) pendingCategories.push('WORKOUT');

  // 6. Resolve single combined notification state
  const state = resolveCombinedNotificationState(habitActive, foodActive, workoutActive);

  if (state === 'NONE') {
    return {
      shouldSend: false,
      userId,
      localDate: timeInfo.localDate,
      slot,
      state: 'NONE',
      intensity,
      deepLinkUrl: '/?tab=home',
      reason: 'No pending items remain or all relevant items are completed.',
      pendingCategories: [],
    };
  }

  // 7. Check server-side daily cap (Hard Maximum 5 per account per local calendar day)
  const { count: dailyCount } = await db
    .from('notification_logs')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('local_date', timeInfo.localDate);

  if ((dailyCount || 0) >= 5) {
    return {
      shouldSend: false,
      userId,
      localDate: timeInfo.localDate,
      slot,
      state,
      intensity,
      deepLinkUrl: getDeepLinkForState(state),
      reason: `Daily notification limit reached (${dailyCount}/5 sent today).`,
      pendingCategories,
    };
  }

  // 8. Check duplicate for same slot today
  const { data: existingSlotLog } = await db
    .from('notification_logs')
    .select('id')
    .eq('user_id', userId)
    .eq('local_date', timeInfo.localDate)
    .eq('slot_time', String(slot))
    .maybeSingle();

  if (existingSlotLog) {
    return {
      shouldSend: false,
      userId,
      localDate: timeInfo.localDate,
      slot,
      state,
      intensity,
      deepLinkUrl: getDeepLinkForState(state),
      reason: `Notification already delivered for slot ${slot} on ${timeInfo.localDate}.`,
      pendingCategories,
    };
  }

  // 9. Check real streak days & select non-repeating message
  let activeStreakDays = 0;
  try {
    const { data: recentActive } = await db
      .from('habit_logs')
      .select('date')
      .eq('user_id', userId)
      .eq('is_completed', true)
      .gte('date', timeInfo.localDate)
      .limit(1);
    if (recentActive && recentActive.length > 0) {
      activeStreakDays = 1;
    }
  } catch (_) {}

  const message = selectNotificationMessage(state, intensity, recentMessageIds, activeStreakDays);
  const deepLinkUrl = getDeepLinkForState(state);

  return {
    shouldSend: true,
    userId,
    localDate: timeInfo.localDate,
    slot,
    state,
    intensity,
    message,
    deepLinkUrl,
    pendingCategories,
  };
}
