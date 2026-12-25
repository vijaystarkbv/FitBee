import { supabase } from './supabaseClient';
import { Habit, HabitType, HabitSession, HabitLog, ActiveHabitSession, HabitTrackingPeriod } from '../types/database.types';
import { formatDateKey } from './streakService';
import { clock } from './clock';
import { dispatchSyncEvent, REALTIME_EVENTS } from './realtimeService';
import {
  DayAnalyticsCell,
  HeatTier,
  MonthlyHabitAnalytics,
  SevenDayRhythmPoint,
} from '../components/Habits/hitlist/hitlistTypes';

const LOCAL_STORAGE_PREFIX = 'FITBEE_HABIT_STORE_';

interface LocalHabitStore {
  habits: Habit[];
  sessions: HabitSession[];
  logs: HabitLog[];
}

const memoryStore: Record<string, LocalHabitStore> = {};

function getLocalStore(userId: string): LocalHabitStore {
  if (typeof localStorage === 'undefined') {
    if (!memoryStore[userId]) {
      memoryStore[userId] = { habits: [], sessions: [], logs: [] };
    }
    return memoryStore[userId];
  }
  try {
    const raw = localStorage.getItem(`${LOCAL_STORAGE_PREFIX}${userId}`);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch (err) {
    console.warn('Could not read habit store from localStorage:', err);
  }
  return { habits: [], sessions: [], logs: [] };
}

function saveLocalStore(userId: string, store: LocalHabitStore): void {
  if (typeof localStorage === 'undefined') {
    memoryStore[userId] = store;
    return;
  }
  try {
    localStorage.setItem(`${LOCAL_STORAGE_PREFIX}${userId}`, JSON.stringify(store));
  } catch (err) {
    console.warn('Could not save habit store to localStorage:', err);
  }
}


// ─────────────────────────────────────────────────────────────
// Format Helpers
// ─────────────────────────────────────────────────────────────

export function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return '0h 00m';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const padM = m < 10 ? `0${m}` : `${m}`;
  return `${h}h ${padM}m`;
}

export function formatDurationShort(seconds: number): string {
  if (!seconds || seconds <= 0) return '0m';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

export function formatTimeAmPm(isoString: string): string {
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch (_) {
    return '';
  }
}

export function formatHourLabel(hour: number): string {
  const period = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:00 ${period}`;
}

// ─────────────────────────────────────────────────────────────
// Habit CRUD
// ─────────────────────────────────────────────────────────────

export async function fetchUserHabits(userId: string): Promise<Habit[]> {
  const local = getLocalStore(userId);
  try {
    const { data, error } = await supabase
      .from('habits')
      .select('*')
      .eq('user_id', userId)
      .eq('is_active', true)
      .order('created_at', { ascending: true });

    if (!error && data) {
      // Sync local store
      local.habits = data;
      saveLocalStore(userId, local);
      return data;
    }
  } catch (err) {
    console.warn('Using local store for habits:', err);
  }

  return local.habits.filter((h) => h.is_active);
}

export async function createHabit(
  userId: string,
  data: {
    name: string;
    type: HabitType;
    targetHours?: number;
    targetMinutes?: number;
    notifications_enabled?: boolean;
    reminder_hour?: number | null;
  }
): Promise<Habit> {
  const targetSeconds =
    data.type === 'DURATION'
      ? Math.max(0, Number(data.targetHours || 0) * 3600 + Number(data.targetMinutes || 0) * 60)
      : null;

  const nowIso = clock.now().toISOString();
  const notificationsEnabled = Boolean(data.notifications_enabled);
  const reminderHour = notificationsEnabled ? (data.reminder_hour ?? null) : null;

  const newHabit: Habit = {
    id: generateUUID(),
    user_id: userId,
    name: data.name.trim(),
    type: data.type,
    target_duration_seconds: targetSeconds,
    notifications_enabled: notificationsEnabled,
    reminder_hour: reminderHour,
    is_active: true,
    created_at: nowIso,
    updated_at: nowIso,
  };

  // Persist locally
  const local = getLocalStore(userId);
  local.habits.push(newHabit);
  saveLocalStore(userId, local);

  // Attempt Supabase insert
  try {
    const { data: dbData, error } = await supabase
      .from('habits')
      .insert({
        id: newHabit.id,
        user_id: newHabit.user_id,
        name: newHabit.name,
        type: newHabit.type,
        target_duration_seconds: newHabit.target_duration_seconds,
        notifications_enabled: newHabit.notifications_enabled,
        reminder_hour: newHabit.reminder_hour,
        is_active: newHabit.is_active,
        created_at: newHabit.created_at,
        updated_at: newHabit.updated_at,
      })
      .select()
      .single();

    if (!error && dbData) {
      // Open the initial tracking period cleanly
      const todayKey = formatDateKey(clock.now());
      await supabase.from('habit_tracking_periods').insert({
        user_id: userId,
        habit_id: dbData.id,
        started_date: todayKey,
        ended_date: null,
      });

      const latestLocal = getLocalStore(userId);
      const localIdx = latestLocal.habits.findIndex((h) => h.id === newHabit.id);
      if (localIdx !== -1) {
        latestLocal.habits[localIdx] = dbData;
        saveLocalStore(userId, latestLocal);
      }
      dispatchSyncEvent(REALTIME_EVENTS.HABITS_UPDATED, { userId, action: 'create', habitId: dbData.id });
      return dbData;
    }
  } catch (err) {
    console.warn('Could not insert habit into Supabase, using local:', err);
  }

  dispatchSyncEvent(REALTIME_EVENTS.HABITS_UPDATED, { userId, action: 'create', habitId: newHabit.id });
  return newHabit;
}

export async function updateHabit(
  userId: string,
  habitId: string,
  data: {
    name?: string;
    targetHours?: number;
    targetMinutes?: number;
    notifications_enabled?: boolean;
    reminder_hour?: number | null;
  }
): Promise<Habit | null> {
  const local = getLocalStore(userId);
  const idx = local.habits.findIndex((h) => h.id === habitId);
  if (idx === -1) return null;

  const existingHabit = local.habits[idx];
  const targetUpdated =
    existingHabit.type === 'DURATION' &&
    (data.targetHours !== undefined || data.targetMinutes !== undefined);

  const targetSeconds =
    targetUpdated
      ? Math.max(0, Number(data.targetHours || 0) * 3600 + Number(data.targetMinutes || 0) * 60)
      : existingHabit.target_duration_seconds;

  const notificationsEnabled =
    data.notifications_enabled !== undefined ? data.notifications_enabled : existingHabit.notifications_enabled;

  const nextReminderHour = !notificationsEnabled
    ? null
    : data.reminder_hour !== undefined
      ? data.reminder_hour
      : (existingHabit.reminder_hour ?? null);

  const nowIso = clock.now().toISOString();
  const updated: Habit = {
    ...existingHabit,
    ...(data.name !== undefined && { name: data.name.trim() }),
    target_duration_seconds: targetSeconds,
    notifications_enabled: notificationsEnabled,
    reminder_hour: nextReminderHour,
    updated_at: nowIso,
  };

  local.habits[idx] = updated;
  saveLocalStore(userId, local);

  try {
    await supabase
      .from('habits')
      .update({
        name: updated.name,
        target_duration_seconds: updated.target_duration_seconds,
        notifications_enabled: updated.notifications_enabled,
        reminder_hour: updated.reminder_hour,
        updated_at: updated.updated_at,
      })
      .eq('id', habitId)
      .eq('user_id', userId);
  } catch (err) {
    console.warn('Could not update habit in Supabase, using local:', err);
  }

  // Recompute today's habit_logs completion when a timed habit's target changes
  if (targetUpdated) {
    const todayStr = formatDateKey(clock.now());
    let actualSecondsToday = 0;
    let existingLog: HabitLog | null = null;

    try {
      const [sessRes, logRes] = await Promise.all([
        supabase
          .from('habit_sessions')
          .select('duration_seconds')
          .eq('user_id', userId)
          .eq('habit_id', habitId)
          .eq('date', todayStr),
        supabase
          .from('habit_logs')
          .select('*')
          .eq('user_id', userId)
          .eq('habit_id', habitId)
          .eq('date', todayStr)
          .maybeSingle(),
      ]);

      if (!sessRes.error && sessRes.data) {
        actualSecondsToday = sessRes.data.reduce((sum, s) => sum + (s.duration_seconds || 0), 0);
      } else {
        actualSecondsToday = local.sessions
          .filter((s) => s.habit_id === habitId && s.date === todayStr)
          .reduce((sum, s) => sum + (s.duration_seconds || 0), 0);
      }

      if (!logRes.error && logRes.data) {
        existingLog = logRes.data;
      } else {
        existingLog = local.logs.find((l) => l.habit_id === habitId && l.date === todayStr) || null;
      }
    } catch (_) {
      actualSecondsToday = local.sessions
        .filter((s) => s.habit_id === habitId && s.date === todayStr)
        .reduce((sum, s) => sum + (s.duration_seconds || 0), 0);
      existingLog = local.logs.find((l) => l.habit_id === habitId && l.date === todayStr) || null;
    }

    if (existingLog || actualSecondsToday > 0) {
      const nextIsCompleted =
        targetSeconds !== null && targetSeconds > 0 && actualSecondsToday >= targetSeconds;
      const logId = existingLog?.id || generateUUID();
      const updatedLog: HabitLog = {
        id: logId,
        user_id: userId,
        habit_id: habitId,
        date: todayStr,
        is_completed: nextIsCompleted,
        target_duration_seconds: targetSeconds,
        actual_duration_seconds: actualSecondsToday,
        completed_at: nextIsCompleted ? (existingLog?.completed_at || nowIso) : null,
        created_at: existingLog?.created_at || nowIso,
        updated_at: nowIso,
      };

      const freshLocal = getLocalStore(userId);
      const localLogIdx = freshLocal.logs.findIndex((l) => l.habit_id === habitId && l.date === todayStr);
      if (localLogIdx !== -1) {
        freshLocal.logs[localLogIdx] = updatedLog;
      } else {
        freshLocal.logs.push(updatedLog);
      }
      saveLocalStore(userId, freshLocal);

      try {
        await supabase.from('habit_logs').upsert(
          {
            id: updatedLog.id,
            user_id: userId,
            habit_id: habitId,
            date: todayStr,
            is_completed: updatedLog.is_completed,
            target_duration_seconds: updatedLog.target_duration_seconds,
            actual_duration_seconds: updatedLog.actual_duration_seconds,
            completed_at: updatedLog.completed_at,
            updated_at: updatedLog.updated_at,
          },
          { onConflict: 'habit_id,date' }
        );
      } catch (err) {
        console.warn('Could not sync updated habit_logs completion:', err);
      }
    }
  }

  return updated;
}

export async function deleteHabit(userId: string, habitId: string): Promise<void> {
  // Archive habit atomically (preserves ALL logs, sessions, and Timeline history; closes period; clears active timer)
  const todayStr = formatDateKey(clock.now());
  const local = getLocalStore(userId);
  const idx = local.habits.findIndex((h) => h.id === habitId);
  if (idx !== -1) {
    local.habits[idx].is_active = false;
    local.habits[idx].archived_at = clock.now().toISOString();
    saveLocalStore(userId, local);
  }

  try {
    const { error } = await supabase.rpc('archive_habit_atomic', {
      p_habit_id: habitId,
      p_today_date: todayStr,
    });
    if (error) {
      console.warn('archive_habit_atomic RPC fallback:', error);
      await Promise.all([
        supabase
          .from('habits')
          .update({
            is_active: false,
            archived_at: clock.now().toISOString(),
            updated_at: clock.now().toISOString(),
          })
          .eq('id', habitId)
          .eq('user_id', userId),
        supabase
          .from('active_habit_sessions')
          .delete()
          .eq('user_id', userId)
          .eq('habit_id', habitId),
      ]);
    }
  } catch (err) {
    console.warn('Could not archive habit in Supabase:', err);
  }

  dispatchSyncEvent(REALTIME_EVENTS.HABITS_UPDATED, { userId, action: 'archive', habitId });
  dispatchSyncEvent(REALTIME_EVENTS.ACTIVE_TIMER_UPDATED, { userId, habitId });
}

export async function fetchArchivedHabits(userId: string): Promise<Habit[]> {
  try {
    const { data, error } = await supabase
      .from('habits')
      .select('*')
      .eq('user_id', userId)
      .eq('is_active', false)
      .order('archived_at', { ascending: false, nullsFirst: false });

    if (!error && data) {
      return data as Habit[];
    }
  } catch (err) {
    console.warn('Error fetching archived habits:', err);
  }
  return [];
}

export async function fetchHabitTrackingPeriods(
  userId: string,
  habitId?: string
): Promise<HabitTrackingPeriod[]> {
  try {
    let query = supabase
      .from('habit_tracking_periods')
      .select('*')
      .eq('user_id', userId)
      .order('started_date', { ascending: true });
    if (habitId) {
      query = query.eq('habit_id', habitId);
    }
    const { data, error } = await query;
    if (!error && data) return data as HabitTrackingPeriod[];
  } catch (err) {
    console.warn('Could not fetch habit tracking periods:', err);
  }
  return [];
}

export function isDateInTrackingPeriods(
  dateStr: string,
  periods: HabitTrackingPeriod[]
): boolean {
  if (!periods || periods.length === 0) return true; // Legacy fallback when no period rows exist
  return periods.some(
    (p) => dateStr >= p.started_date && (p.ended_date === null || dateStr <= p.ended_date)
  );
}

export async function restoreHabit(userId: string, habitId: string): Promise<Habit | null> {
  const todayStr = formatDateKey(clock.now());
  const { data, error } = await supabase.rpc('restore_habit_atomic', {
    p_habit_id: habitId,
    p_today_date: todayStr,
  });

  if (error || !data) {
    throw new Error(error?.message || 'Could not restore archived habit.');
  }

  const restored = data as Habit;
  const local = getLocalStore(userId);
  const idx = local.habits.findIndex((h) => h.id === restored.id);
  if (idx !== -1) {
    local.habits[idx] = restored;
  } else {
    local.habits.push(restored);
  }
  saveLocalStore(userId, local);

  dispatchSyncEvent(REALTIME_EVENTS.HABITS_UPDATED, { userId, action: 'restore', habitId: restored.id });
  return restored;
}

export async function fetchHabitCascadeCounts(
  userId: string,
  habitId: string
): Promise<{ logsCount: number; sessionsCount: number }> {
  const [logsRes, sessionsRes] = await Promise.all([
    supabase
      .from('habit_logs')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('habit_id', habitId),
    supabase
      .from('habit_sessions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('habit_id', habitId),
  ]);
  return {
    logsCount: logsRes.count || 0,
    sessionsCount: sessionsRes.count || 0,
  };
}

export interface ArchivedHabitSummaryStats {
  trackedDays: number;
  completedDays: number;
  totalSeconds: number;
  sessionsCount: number;
  periods: HabitTrackingPeriod[];
  logs: HabitLog[];
  sessions: HabitSession[];
}

export async function fetchArchivedHabitStats(
  userId: string,
  habitId: string
): Promise<ArchivedHabitSummaryStats> {
  const [logsRes, sessionsRes, periods] = await Promise.all([
    supabase
      .from('habit_logs')
      .select('*')
      .eq('user_id', userId)
      .eq('habit_id', habitId)
      .order('date', { ascending: false }),
    supabase
      .from('habit_sessions')
      .select('*')
      .eq('user_id', userId)
      .eq('habit_id', habitId)
      .order('started_at', { ascending: false }),
    fetchHabitTrackingPeriods(userId, habitId),
  ]);

  const logs = (logsRes.data || []) as HabitLog[];
  const sessions = (sessionsRes.data || []) as HabitSession[];
  const daySet = new Set<string>();
  let completedDays = 0;
  let totalSeconds = 0;

  logs.forEach((l) => {
    if (l.is_completed || (l.actual_duration_seconds || 0) > 0) daySet.add(l.date);
    if (l.is_completed) completedDays += 1;
  });
  sessions.forEach((s) => {
    daySet.add(s.date);
    totalSeconds += s.duration_seconds || 0;
  });
  if (totalSeconds === 0) {
    totalSeconds = logs.reduce((sum, l) => sum + (l.actual_duration_seconds || 0), 0);
  }

  return {
    trackedDays: daySet.size,
    completedDays,
    totalSeconds,
    sessionsCount: sessions.length,
    periods,
    logs,
    sessions,
  };
}

export async function permanentlyDeleteHabit(userId: string, habitId: string): Promise<void> {
  const { error } = await supabase
    .from('habits')
    .delete()
    .eq('id', habitId)
    .eq('user_id', userId);

  if (error) {
    throw new Error(error.message || 'Could not permanently delete habit.');
  }

  const local = getLocalStore(userId);
  local.habits = local.habits.filter((h) => h.id !== habitId);
  local.logs = local.logs.filter((l) => l.habit_id !== habitId);
  local.sessions = local.sessions.filter((s) => s.habit_id !== habitId);
  saveLocalStore(userId, local);

  dispatchSyncEvent(REALTIME_EVENTS.HABITS_UPDATED, { userId, action: 'permanent_delete', habitId });
  dispatchSyncEvent(REALTIME_EVENTS.HABIT_LOGS_UPDATED, { userId, habitId });
  dispatchSyncEvent(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, { userId, habitId });
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId, reason: 'habit_deleted' });
}

export async function deleteChecklistHabitLog(
  userId: string,
  habitId: string,
  dateStr: string
): Promise<void> {
  const { error } = await supabase
    .from('habit_logs')
    .delete()
    .eq('user_id', userId)
    .eq('habit_id', habitId)
    .eq('date', dateStr);

  if (error) {
    throw new Error(error.message || 'Could not remove habit log.');
  }

  const local = getLocalStore(userId);
  local.logs = local.logs.filter((l) => !(l.habit_id === habitId && l.date === dateStr));
  saveLocalStore(userId, local);

  dispatchSyncEvent(REALTIME_EVENTS.HABIT_LOGS_UPDATED, { habitId, dateStr });
}

// ─────────────────────────────────────────────────────────────
// Daily Progress & Sessions
// ─────────────────────────────────────────────────────────────

export interface DailyHabitData {
  logs: Record<string, HabitLog>; // habitId -> HabitLog
  sessions: Record<string, HabitSession[]>; // habitId -> HabitSession[]
}

export async function fetchHabitDataForDate(userId: string, dateStr: string): Promise<DailyHabitData> {
  const local = getLocalStore(userId);
  const result: DailyHabitData = { logs: {}, sessions: {} };

  try {
    const [logsRes, sessionsRes] = await Promise.all([
      supabase.from('habit_logs').select('*').eq('user_id', userId).eq('date', dateStr),
      supabase.from('habit_sessions').select('*').eq('user_id', userId).eq('date', dateStr).order('session_index', { ascending: true }),
    ]);

    if (!logsRes.error && logsRes.data) {
      logsRes.data.forEach((log) => {
        result.logs[log.habit_id] = log;
      });
    } else {
      local.logs.filter((l) => l.date === dateStr).forEach((log) => {
        result.logs[log.habit_id] = log;
      });
    }

    if (!sessionsRes.error && sessionsRes.data) {
      sessionsRes.data.forEach((s) => {
        if (!result.sessions[s.habit_id]) result.sessions[s.habit_id] = [];
        result.sessions[s.habit_id].push(s);
      });
    } else {
      local.sessions.filter((s) => s.date === dateStr).forEach((s) => {
        if (!result.sessions[s.habit_id]) result.sessions[s.habit_id] = [];
        result.sessions[s.habit_id].push(s);
      });
    }
  } catch (err) {
    console.warn('Error fetching habit date data, using local:', err);
    local.logs.filter((l) => l.date === dateStr).forEach((log) => {
      result.logs[log.habit_id] = log;
    });
    local.sessions.filter((s) => s.date === dateStr).forEach((s) => {
      if (!result.sessions[s.habit_id]) result.sessions[s.habit_id] = [];
      result.sessions[s.habit_id].push(s);
    });
  }

  return result;
}

export async function toggleChecklistHabit(
  userId: string,
  habitId: string,
  dateStr: string,
  isCompleted: boolean
): Promise<HabitLog> {
  const local = getLocalStore(userId);
  const existingIdx = local.logs.findIndex((l) => l.habit_id === habitId && l.date === dateStr);

  const habit = local.habits.find((h) => h.id === habitId);
  const targetSnapshot = habit ? habit.target_duration_seconds : null;

  const nowIso = clock.now().toISOString();
  const updatedLog: HabitLog = {
    id: existingIdx !== -1 ? local.logs[existingIdx].id : generateUUID(),
    user_id: userId,
    habit_id: habitId,
    date: dateStr,
    is_completed: isCompleted,
    target_duration_seconds: targetSnapshot,
    actual_duration_seconds: 0,
    completed_at: isCompleted ? nowIso : null,
    created_at: existingIdx !== -1 ? local.logs[existingIdx].created_at : nowIso,
    updated_at: nowIso,
  };

  if (existingIdx !== -1) {
    local.logs[existingIdx] = updatedLog;
  } else {
    local.logs.push(updatedLog);
  }
  saveLocalStore(userId, local);

  try {
    await supabase.from('habit_logs').upsert(
      {
        id: updatedLog.id,
        user_id: userId,
        habit_id: habitId,
        date: dateStr,
        is_completed: isCompleted,
        target_duration_seconds: targetSnapshot,
        actual_duration_seconds: 0,
        completed_at: updatedLog.completed_at,
        updated_at: updatedLog.updated_at,
      },
      { onConflict: 'habit_id,date' }
    );
  } catch (err) {
    console.warn('Could not upsert checklist log to Supabase:', err);
  }

  dispatchSyncEvent(REALTIME_EVENTS.HABIT_LOGS_UPDATED, { habitId, dateStr });
  return updatedLog;
}

export function generateUUID(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    try {
      return crypto.randomUUID();
    } catch (_) {}
  }
  // RFC4122 v4 UUID fallback (ensures valid Postgres UUID)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// ─────────────────────────────────────────────────────────────
// Active Habit Sessions (Cross-Device Realtime Timers)
// ─────────────────────────────────────────────────────────────

export async function fetchActiveHabitSession(
  userId: string,
  habitId: string
): Promise<ActiveHabitSession | null> {
  try {
    const { data, error } = await supabase
      .from('active_habit_sessions')
      .select('*')
      .eq('user_id', userId)
      .eq('habit_id', habitId)
      .maybeSingle();

    if (!error && data) {
      return data as ActiveHabitSession;
    }
  } catch (err) {
    console.warn('Error fetching active habit session:', err);
  }
  return null;
}

export async function fetchAllActiveHabitSessions(
  userId: string
): Promise<ActiveHabitSession[]> {
  try {
    const { data, error } = await supabase
      .from('active_habit_sessions')
      .select('*')
      .eq('user_id', userId);

    if (!error && data) {
      return data as ActiveHabitSession[];
    }
  } catch (err) {
    console.warn('Error fetching all active habit sessions:', err);
  }
  return [];
}

export async function startHabitSession(
  userId: string,
  habitId: string,
  dateStr: string,
  startedAtIso?: string,
  note?: string | null
): Promise<ActiveHabitSession> {
  const nowIso = startedAtIso || clock.now().toISOString();
  const sessionRow = {
    user_id: userId,
    habit_id: habitId,
    date: dateStr,
    status: 'RUNNING' as const,
    started_at: nowIso,
    accumulated_seconds: 0,
    last_resumed_at: nowIso,
    note: note?.trim() ? note.trim() : null,
    updated_at: nowIso,
  };

  const { data, error } = await supabase
    .from('active_habit_sessions')
    .upsert(sessionRow, { onConflict: 'user_id,habit_id' })
    .select('*')
    .single();

  if (error) {
    console.error('Error starting active habit session:', error);
    throw error;
  }
  dispatchSyncEvent(REALTIME_EVENTS.ACTIVE_TIMER_UPDATED, { habitId, action: 'start' });
  return data as ActiveHabitSession;
}

export async function updateActiveHabitSessionNote(
  userId: string,
  habitId: string,
  note: string | null
): Promise<void> {
  const cleaned = note?.trim() ? note.trim() : null;
  const { error } = await supabase
    .from('active_habit_sessions')
    .update({ note: cleaned, updated_at: clock.now().toISOString() })
    .eq('user_id', userId)
    .eq('habit_id', habitId);

  if (error) {
    console.warn('Could not update active habit session note:', error);
  }
}

export async function discardActiveHabitSession(
  userId: string,
  habitId: string,
  activeSessionId?: string
): Promise<void> {
  let query = supabase
    .from('active_habit_sessions')
    .delete()
    .eq('user_id', userId);

  if (activeSessionId) {
    query = query.eq('id', activeSessionId);
  } else {
    query = query.eq('habit_id', habitId);
  }

  const { error } = await query;
  if (error) {
    console.error('Error discarding active habit session:', error);
    throw error;
  }
  dispatchSyncEvent(REALTIME_EVENTS.ACTIVE_TIMER_UPDATED, { habitId, action: 'discard' });
}

export async function pauseHabitSession(
  userId: string,
  habitId: string
): Promise<ActiveHabitSession | null> {
  const { data: current, error: fetchErr } = await supabase
    .from('active_habit_sessions')
    .select('*')
    .eq('user_id', userId)
    .eq('habit_id', habitId)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!current) return null;
  if (current.status === 'PAUSED') return current as ActiveHabitSession;

  let delta = 0;
  const now = clock.now();
  if (current.last_resumed_at) {
    const lastResumedMs = new Date(current.last_resumed_at).getTime();
    delta = Math.max(0, Math.floor((now.getTime() - lastResumedMs) / 1000));
  }
  const newAccumulated = (current.accumulated_seconds || 0) + delta;
  const nowIso = now.toISOString();

  const { data, error } = await supabase
    .from('active_habit_sessions')
    .update({
      status: 'PAUSED',
      accumulated_seconds: newAccumulated,
      last_resumed_at: null,
      updated_at: nowIso,
    })
    .eq('id', current.id)
    .select('*')
    .single();

  if (error) {
    console.error('Error pausing active habit session:', error);
    throw error;
  }
  dispatchSyncEvent(REALTIME_EVENTS.ACTIVE_TIMER_UPDATED, { habitId, action: 'pause' });
  return data as ActiveHabitSession;
}

export async function resumeHabitSession(
  userId: string,
  habitId: string
): Promise<ActiveHabitSession | null> {
  const nowIso = clock.now().toISOString();
  const { data, error } = await supabase
    .from('active_habit_sessions')
    .update({
      status: 'RUNNING',
      last_resumed_at: nowIso,
      updated_at: nowIso,
    })
    .eq('user_id', userId)
    .eq('habit_id', habitId)
    .select('*')
    .single();

  if (error) {
    console.error('Error resuming active habit session:', error);
    throw error;
  }
  dispatchSyncEvent(REALTIME_EVENTS.ACTIVE_TIMER_UPDATED, { habitId, action: 'resume' });
  return data as ActiveHabitSession;
}

export async function stopHabitSession(
  userId: string,
  habitId: string,
  endedAtIso?: string,
  activeSessionId?: string
): Promise<{ session: HabitSession | null; log: HabitLog | null }> {
  const endedIso = endedAtIso || clock.now().toISOString();

  // 1. Call atomic server function stop_active_habit_session with active session id for idempotency
  const { data, error } = await supabase.rpc('stop_active_habit_session', {
    p_user_id: userId,
    p_habit_id: habitId,
    p_ended_at: endedIso,
    p_active_session_id: activeSessionId || null,
  });

  if (error) {
    console.error('Error in stop_active_habit_session RPC:', error);
    throw error;
  }

  if (data && data.success) {
    const session = (data.session as HabitSession) || null;
    const log = (data.log as HabitLog) || null;

    if (session) {
      const local = getLocalStore(userId);
      const existingIdx = local.sessions.findIndex((s) => s.id === session.id);
      if (existingIdx !== -1) {
        local.sessions[existingIdx] = session;
      } else {
        local.sessions.push(session);
      }

      if (log) {
        const logIdx = local.logs.findIndex((l) => l.habit_id === habitId && l.date === log.date);
        if (logIdx !== -1) {
          local.logs[logIdx] = log;
        } else {
          local.logs.push(log);
        }
      }
      saveLocalStore(userId, local);
    }

    return { session, log };
  }

  return { session: null, log: null };
}

export async function stopHabitSessionWithNote(
  userId: string,
  habitId: string,
  endedAtIso?: string,
  activeSessionId?: string,
  note?: string | null,
  startedAtIso?: string
): Promise<{ session: HabitSession | null; log: HabitLog | null }> {
  const result = await stopHabitSession(userId, habitId, endedAtIso, activeSessionId);
  const cleanedNote = note?.trim() ? note.trim() : null;

  if (cleanedNote && result.session) {
    try {
      // Update both the returned session and any midnight-split slice sharing the same start window
      if (startedAtIso) {
        await supabase
          .from('habit_sessions')
          .update({ note: cleanedNote })
          .eq('user_id', userId)
          .eq('habit_id', habitId)
          .gte('started_at', startedAtIso)
          .lte('ended_at', endedAtIso || result.session.ended_at);
      } else {
        await supabase
          .from('habit_sessions')
          .update({ note: cleanedNote })
          .eq('id', result.session.id);
      }
      result.session.note = cleanedNote;

      const local = getLocalStore(userId);
      const localIdx = local.sessions.findIndex((s) => s.id === result.session!.id);
      if (localIdx !== -1) {
        local.sessions[localIdx] = { ...local.sessions[localIdx], note: cleanedNote };
        saveLocalStore(userId, local);
      }
    } catch (err) {
      console.warn('Session saved, but note update failed:', err);
    }
  }

  dispatchSyncEvent(REALTIME_EVENTS.ACTIVE_TIMER_UPDATED, { habitId, action: 'stop' });
  dispatchSyncEvent(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, { habitId });
  dispatchSyncEvent(REALTIME_EVENTS.HABIT_LOGS_UPDATED, { habitId });

  return result;
}

/**
 * Recomputes a date's habit_logs row directly from its habit_sessions sum
 * (or deletes the log row cleanly if 0 sessions remain).
 */
export async function recalculateHabitDayLog(
  userId: string,
  habit: Pick<Habit, 'id' | 'type' | 'target_duration_seconds'>,
  dateStr: string
): Promise<{ actualSeconds: number; isCompleted: boolean }> {
  if (habit.type === 'CHECKLIST') {
    const { data } = await supabase
      .from('habit_logs')
      .select('*')
      .eq('user_id', userId)
      .eq('habit_id', habit.id)
      .eq('date', dateStr)
      .maybeSingle();
    return {
      actualSeconds: data?.is_completed ? 1 : 0,
      isCompleted: Boolean(data?.is_completed),
    };
  }

  const [{ data: sessionsData, error: sessErr }, { data: existingLog }] = await Promise.all([
    supabase
      .from('habit_sessions')
      .select('*')
      .eq('user_id', userId)
      .eq('habit_id', habit.id)
      .eq('date', dateStr)
      .order('started_at', { ascending: true }),
    supabase
      .from('habit_logs')
      .select('*')
      .eq('user_id', userId)
      .eq('habit_id', habit.id)
      .eq('date', dateStr)
      .maybeSingle(),
  ]);

  const local = getLocalStore(userId);
  const sessions: HabitSession[] =
    !sessErr && sessionsData
      ? (sessionsData as HabitSession[])
      : local.sessions.filter((s) => s.habit_id === habit.id && s.date === dateStr);

  // Sync local.sessions for this date
  local.sessions = [
    ...local.sessions.filter((s) => !(s.habit_id === habit.id && s.date === dateStr)),
    ...sessions,
  ];

  const todayStr = formatDateKey(clock.now());
  const targetSeconds = Math.max(
    60,
    dateStr === todayStr
      ? habit.target_duration_seconds ?? existingLog?.target_duration_seconds ?? 1800
      : existingLog?.target_duration_seconds ?? habit.target_duration_seconds ?? 1800
  );

  const actualSeconds = sessions.reduce((sum, s) => sum + Math.max(0, s.duration_seconds || 0), 0);
  const isCompleted = targetSeconds > 0 && actualSeconds >= targetSeconds;
  const nowIso = clock.now().toISOString();

  if (sessions.length === 0 || actualSeconds <= 0) {
    await supabase
      .from('habit_logs')
      .delete()
      .eq('user_id', userId)
      .eq('habit_id', habit.id)
      .eq('date', dateStr);

    local.logs = local.logs.filter((l) => !(l.habit_id === habit.id && l.date === dateStr));
    saveLocalStore(userId, local);
  } else {
    const completedAt = isCompleted
      ? existingLog?.completed_at || sessions[sessions.length - 1]?.ended_at || nowIso
      : null;

    const { data: upsertedLog, error: upsertErr } = await supabase
      .from('habit_logs')
      .upsert(
        {
          id: existingLog?.id || generateUUID(),
          user_id: userId,
          habit_id: habit.id,
          date: dateStr,
          is_completed: isCompleted,
          target_duration_seconds: targetSeconds,
          actual_duration_seconds: actualSeconds,
          completed_at: completedAt,
          updated_at: nowIso,
        },
        { onConflict: 'habit_id,date' }
      )
      .select('*')
      .single();

    if (!upsertErr && upsertedLog) {
      const idx = local.logs.findIndex((l) => l.habit_id === habit.id && l.date === dateStr);
      if (idx !== -1) local.logs[idx] = upsertedLog as HabitLog;
      else local.logs.push(upsertedLog as HabitLog);
    }
    saveLocalStore(userId, local);
  }

  dispatchSyncEvent(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, { habitId: habit.id, dateStr });
  dispatchSyncEvent(REALTIME_EVENTS.HABIT_LOGS_UPDATED, { habitId: habit.id, dateStr });

  return { actualSeconds, isCompleted };
}

export async function createManualHabitSession(params: {
  userId: string;
  habit: Pick<Habit, 'id' | 'type' | 'target_duration_seconds'>;
  dateStr: string;
  startedAtIso: string;
  endedAtIso: string;
  durationSeconds: number;
  note?: string | null;
}): Promise<HabitSession> {
  const { userId, habit, dateStr, startedAtIso, endedAtIso, durationSeconds, note } = params;
  const safeDuration = Math.max(1, Math.round(durationSeconds));

  const { data: existingRows } = await supabase
    .from('habit_sessions')
    .select('session_index')
    .eq('user_id', userId)
    .eq('habit_id', habit.id)
    .eq('date', dateStr)
    .order('session_index', { ascending: false })
    .limit(1);

  const nextIndex = (existingRows?.[0]?.session_index || 0) + 1;
  const nowIso = clock.now().toISOString();
  const newRow = {
    id: generateUUID(),
    user_id: userId,
    habit_id: habit.id,
    date: dateStr,
    session_index: nextIndex,
    started_at: startedAtIso,
    ended_at: endedAtIso,
    duration_seconds: safeDuration,
    note: note?.trim() ? note.trim() : null,
    created_at: nowIso,
  };

  const { data, error } = await supabase
    .from('habit_sessions')
    .insert(newRow)
    .select('*')
    .single();

  if (error) {
    console.error('Error creating manual habit session:', error);
    throw error;
  }

  await recalculateHabitDayLog(userId, habit, dateStr);
  return data as HabitSession;
}

export async function updateHabitSession(params: {
  userId: string;
  habit: Pick<Habit, 'id' | 'type' | 'target_duration_seconds'>;
  sessionId: string;
  originalDateStr: string;
  newDateStr?: string;
  startedAtIso: string;
  endedAtIso: string;
  durationSeconds: number;
  note?: string | null;
}): Promise<void> {
  const {
    userId,
    habit,
    sessionId,
    originalDateStr,
    newDateStr,
    startedAtIso,
    endedAtIso,
    durationSeconds,
    note,
  } = params;
  const targetDate = newDateStr || originalDateStr;
  const safeDuration = Math.max(1, Math.round(durationSeconds));

  const { error } = await supabase
    .from('habit_sessions')
    .update({
      date: targetDate,
      started_at: startedAtIso,
      ended_at: endedAtIso,
      duration_seconds: safeDuration,
      note: note?.trim() ? note.trim() : null,
    })
    .eq('id', sessionId)
    .eq('user_id', userId);

  if (error) {
    console.error('Error updating habit session:', error);
    throw error;
  }

  await recalculateHabitDayLog(userId, habit, targetDate);
  if (targetDate !== originalDateStr) {
    await recalculateHabitDayLog(userId, habit, originalDateStr);
  }
}

export async function deleteHabitSession(params: {
  userId: string;
  habit: Pick<Habit, 'id' | 'type' | 'target_duration_seconds'>;
  sessionId: string;
  dateStr: string;
}): Promise<void> {
  const { userId, habit, sessionId, dateStr } = params;

  const { error } = await supabase
    .from('habit_sessions')
    .delete()
    .eq('id', sessionId)
    .eq('user_id', userId);

  if (error) {
    console.error('Error deleting habit session:', error);
    throw error;
  }

  const local = getLocalStore(userId);
  local.sessions = local.sessions.filter((s) => s.id !== sessionId);
  saveLocalStore(userId, local);

  await recalculateHabitDayLog(userId, habit, dateStr);
}

// ─────────────────────────────────────────────────────────────
// Streak Calculation (Per Habit, Binary, Strict Target)
// ─────────────────────────────────────────────────────────────

function parseDateStrToEpochDay(dateStr: string): number | null {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
  const [y, m, d] = parts;
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

/**
 * Computes current (strictly inside the active tracking period) and all-time best
 * consecutive completion streaks from a habit's logs.
 */
export function computeHabitStreakFromLogs(
  allLogs: HabitLog[],
  currentDate: Date,
  activePeriodStartDate?: string | null
): { currentStreak: number; bestStreak: number } {
  const completionMap = new Map<string, boolean>();
  allLogs.forEach((l) => {
    completionMap.set(l.date, Boolean(l.is_completed));
  });

  const todayStr = formatDateKey(currentDate);
  const todayCompleted = Boolean(completionMap.get(todayStr));

  // Determine current streak strictly within the currently active tracking period
  let currentStreak = 0;
  const checkDate = new Date(currentDate);
  const allowDate = (dStr: string) =>
    !activePeriodStartDate || dStr >= activePeriodStartDate;

  if (todayCompleted && allowDate(todayStr)) {
    currentStreak = 1;
    checkDate.setDate(checkDate.getDate() - 1);
  } else {
    checkDate.setDate(checkDate.getDate() - 1);
    const yStr = formatDateKey(checkDate);
    if (!allowDate(yStr) || !completionMap.get(yStr)) {
      currentStreak = 0;
    }
  }

  if (
    (todayCompleted && allowDate(todayStr)) ||
    (allowDate(formatDateKey(checkDate)) && completionMap.get(formatDateKey(checkDate)))
  ) {
    while (true) {
      const dStr = formatDateKey(checkDate);
      if (allowDate(dStr) && completionMap.get(dStr)) {
        currentStreak++;
        checkDate.setDate(checkDate.getDate() - 1);
      } else {
        break;
      }
    }
  }

  // Calculate all-time best streak historically across all tracking periods using DST-safe epoch days
  let bestStreak = currentStreak;
  const sortedDates = Array.from(completionMap.keys()).sort();
  let tempStreak = 0;
  let prevEpochDay: number | null = null;

  for (const dStr of sortedDates) {
    const isComp = completionMap.get(dStr);
    const epochDay = parseDateStrToEpochDay(dStr);
    if (epochDay === null) continue;

    if (isComp) {
      if (prevEpochDay !== null && epochDay - prevEpochDay === 1) {
        tempStreak++;
      } else {
        tempStreak = 1;
      }
      prevEpochDay = epochDay;
      if (tempStreak > bestStreak) bestStreak = tempStreak;
    } else {
      tempStreak = 0;
      prevEpochDay = null;
    }
  }

  return { currentStreak, bestStreak };
}

export async function calculateHabitStreak(
  habit: Habit,
  userId: string,
  currentDate: Date
): Promise<{ currentStreak: number; bestStreak: number }> {
  const local = getLocalStore(userId);
  let allLogs: HabitLog[] = [];
  let periods: HabitTrackingPeriod[] = [];

  try {
    const [logsRes, periodRows] = await Promise.all([
      supabase
        .from('habit_logs')
        .select('*')
        .eq('habit_id', habit.id)
        .eq('user_id', userId),
      fetchHabitTrackingPeriods(userId, habit.id),
    ]);

    periods = periodRows;
    if (!logsRes.error && logsRes.data) {
      allLogs = logsRes.data;
    } else {
      allLogs = local.logs.filter((l) => l.habit_id === habit.id);
    }
  } catch (_) {
    allLogs = local.logs.filter((l) => l.habit_id === habit.id);
  }

  const openPeriod = periods.find((p) => p.ended_date === null);
  const activeStart = habit.is_active ? openPeriod?.started_date || null : '9999-12-31';
  return computeHabitStreakFromLogs(allLogs, currentDate, activeStart);
}

/**
 * Fetches logs & tracking periods once for all supplied habits and computes current & best streaks.
 */
export async function calculateAllHabitStreaks(
  habits: Habit[],
  userId: string,
  currentDate: Date
): Promise<Record<string, { currentStreak: number; bestStreak: number }>> {
  const result: Record<string, { currentStreak: number; bestStreak: number }> = {};
  if (habits.length === 0) return result;

  const habitIds = habits.map((h) => h.id);
  const local = getLocalStore(userId);
  let allLogs: HabitLog[] = [];
  let allPeriods: HabitTrackingPeriod[] = [];

  try {
    const [logsRes, periodRows] = await Promise.all([
      supabase
        .from('habit_logs')
        .select('*')
        .eq('user_id', userId)
        .in('habit_id', habitIds),
      fetchHabitTrackingPeriods(userId),
    ]);

    allPeriods = periodRows;
    if (!logsRes.error && logsRes.data) {
      allLogs = logsRes.data;
    } else {
      allLogs = local.logs.filter((l) => habitIds.includes(l.habit_id));
    }
  } catch (_) {
    allLogs = local.logs.filter((l) => habitIds.includes(l.habit_id));
  }

  const logsByHabit = new Map<string, HabitLog[]>();
  allLogs.forEach((log) => {
    const list = logsByHabit.get(log.habit_id) || [];
    list.push(log);
    logsByHabit.set(log.habit_id, list);
  });

  habits.forEach((h) => {
    const openPeriod = allPeriods.find((p) => p.habit_id === h.id && p.ended_date === null);
    const activeStart = h.is_active ? openPeriod?.started_date || null : '9999-12-31';
    result[h.id] = computeHabitStreakFromLogs(logsByHabit.get(h.id) || [], currentDate, activeStart);
  });

  return result;
}

// ─────────────────────────────────────────────────────────────
// Monthly Calendar History
// ─────────────────────────────────────────────────────────────

export interface HabitMonthDayDetail {
  dateStr: string;
  date: Date;
  isStreakDay: boolean;
  log: HabitLog | null;
  sessions: HabitSession[];
}

export async function fetchHabitMonthHistory(
  userId: string,
  habitId: string,
  year: number,
  month: number // 0-indexed (0 = Jan, 8 = Sep)
): Promise<Record<string, HabitMonthDayDetail>> {
  const local = getLocalStore(userId);
  const result: Record<string, HabitMonthDayDetail> = {};

  const daysInMonth = new Date(year, month + 1, 0).getDate();

  // Initialize all days of month
  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(year, month, day);
    const dateStr = formatDateKey(d);
    result[dateStr] = {
      dateStr,
      date: d,
      isStreakDay: false,
      log: null,
      sessions: [],
    };
  }

  const startDateStr = formatDateKey(new Date(year, month, 1));
  const endDateStr = formatDateKey(new Date(year, month, daysInMonth));

  let monthLogs: HabitLog[] = [];
  let monthSessions: HabitSession[] = [];

  try {
    const [lRes, sRes] = await Promise.all([
      supabase
        .from('habit_logs')
        .select('*')
        .eq('user_id', userId)
        .eq('habit_id', habitId)
        .gte('date', startDateStr)
        .lte('date', endDateStr),
      supabase
        .from('habit_sessions')
        .select('*')
        .eq('user_id', userId)
        .eq('habit_id', habitId)
        .gte('date', startDateStr)
        .lte('date', endDateStr)
        .order('session_index', { ascending: true }),
    ]);

    if (!lRes.error && lRes.data) {
      monthLogs = lRes.data;
    } else {
      monthLogs = local.logs.filter(
        (l) => l.habit_id === habitId && l.date >= startDateStr && l.date <= endDateStr
      );
    }

    if (!sRes.error && sRes.data) {
      monthSessions = sRes.data;
    } else {
      monthSessions = local.sessions.filter(
        (s) => s.habit_id === habitId && s.date >= startDateStr && s.date <= endDateStr
      );
    }
  } catch (_) {
    monthLogs = local.logs.filter(
      (l) => l.habit_id === habitId && l.date >= startDateStr && l.date <= endDateStr
    );
    monthSessions = local.sessions.filter(
      (s) => s.habit_id === habitId && s.date >= startDateStr && s.date <= endDateStr
    );
  }

  monthLogs.forEach((l) => {
    if (result[l.date]) {
      result[l.date].log = l;
      result[l.date].isStreakDay = l.is_completed;
    }
  });

  monthSessions.forEach((s) => {
    if (result[s.date]) {
      result[s.date].sessions.push(s);
    }
  });

  return result;
}

// ─────────────────────────────────────────────────────────────
// 4-Week Progress History (M-SU line graphs, weekly totals)
// ─────────────────────────────────────────────────────────────

export interface HabitWeekDayPoint {
  dateStr: string;
  dayLabel: string; // M, T, W, TH, F, S, SU
  fullDayName: string;
  hours: number; // e.g. 3.5 for 3h 30m
  seconds: number;
  isFuture: boolean;
  isToday: boolean;
  isCompleted: boolean;
}

export interface HabitWeekData {
  weekIndex: number; // 1, 2, 3, 4
  weekLabel: string; // e.g. "Aug 17 – Aug 23, 2026"
  startDate: string;
  endDate: string;
  isCurrentWeek: boolean;
  days: HabitWeekDayPoint[];
  totalSeconds: number;
  totalHours: number;
  totalMinutes: number;
}

const DAY_LABELS = ['M', 'T', 'W', 'TH', 'F', 'S', 'SU'];
const FULL_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export async function fetchHabitFourWeekHistory(
  userId: string,
  habitId: string,
  referenceDate: Date
): Promise<HabitWeekData[]> {
  const local = getLocalStore(userId);
  const todayStr = formatDateKey(referenceDate);

  // Find Monday of the current week
  // In JS getDay(): 0 is Sunday, 1 is Monday... 6 is Saturday
  const currentDayOfWeek = referenceDate.getDay();
  // Monday distance: 0 (Sun) -> 6 days back, 1 (Mon) -> 0 days, 2 (Tue) -> 1 day...
  const distanceToMonday = (currentDayOfWeek + 6) % 7;

  const currentMonday = new Date(referenceDate);
  currentMonday.setDate(currentMonday.getDate() - distanceToMonday);
  currentMonday.setHours(0, 0, 0, 0);

  // We want 4 weeks:
  // Week 1: Monday 3 weeks ago
  // Week 2: Monday 2 weeks ago
  // Week 3: Monday 1 week ago
  // Week 4: Current Monday
  const weekStartMondays: Date[] = [];
  for (let i = 3; i >= 0; i--) {
    const m = new Date(currentMonday);
    m.setDate(m.getDate() - i * 7);
    weekStartMondays.push(m);
  }

  const earliestDateStr = formatDateKey(weekStartMondays[0]);
  const latestSunday = new Date(currentMonday);
  latestSunday.setDate(latestSunday.getDate() + 6);
  const latestDateStr = formatDateKey(latestSunday);

  // Fetch all sessions and logs in range
  let allSessions: HabitSession[] = [];
  let allLogs: HabitLog[] = [];

  try {
    const [sRes, lRes] = await Promise.all([
      supabase
        .from('habit_sessions')
        .select('*')
        .eq('user_id', userId)
        .eq('habit_id', habitId)
        .gte('date', earliestDateStr)
        .lte('date', latestDateStr),
      supabase
        .from('habit_logs')
        .select('*')
        .eq('user_id', userId)
        .eq('habit_id', habitId)
        .gte('date', earliestDateStr)
        .lte('date', latestDateStr),
    ]);

    if (!sRes.error && sRes.data) {
      allSessions = sRes.data;
    } else {
      allSessions = local.sessions.filter(
        (s) => s.habit_id === habitId && s.date >= earliestDateStr && s.date <= latestDateStr
      );
    }

    if (!lRes.error && lRes.data) {
      allLogs = lRes.data;
    } else {
      allLogs = local.logs.filter(
        (l) => l.habit_id === habitId && l.date >= earliestDateStr && l.date <= latestDateStr
      );
    }
  } catch (_) {
    allSessions = local.sessions.filter(
      (s) => s.habit_id === habitId && s.date >= earliestDateStr && s.date <= latestDateStr
    );
    allLogs = local.logs.filter(
      (l) => l.habit_id === habitId && l.date >= earliestDateStr && l.date <= latestDateStr
    );
  }

  // Map duration per date
  const durationMap = new Map<string, number>();
  allSessions.forEach((s) => {
    durationMap.set(s.date, (durationMap.get(s.date) || 0) + s.duration_seconds);
  });

  const completionMap = new Map<string, boolean>();
  allLogs.forEach((l) => {
    completionMap.set(l.date, l.is_completed);
  });

  const weeks: HabitWeekData[] = [];

  weekStartMondays.forEach((monday, idx) => {
    const weekIndex = idx + 1;
    const sunday = new Date(monday);
    sunday.setDate(sunday.getDate() + 6);

    const isCurrentWeek = idx === 3;
    const days: HabitWeekDayPoint[] = [];
    let totalSeconds = 0;

    for (let d = 0; d < 7; d++) {
      const dayDate = new Date(monday);
      dayDate.setDate(dayDate.getDate() + d);
      const dStr = formatDateKey(dayDate);
      const isToday = dStr === todayStr;
      const isFuture = isCurrentWeek && dayDate > referenceDate && !isToday;

      // Actual accumulated seconds
      const seconds = isFuture ? 0 : durationMap.get(dStr) || 0;
      const hours = Math.round((seconds / 3600) * 100) / 100; // 2 decimal precision

      if (!isFuture) {
        totalSeconds += seconds;
      }

      days.push({
        dateStr: dStr,
        dayLabel: DAY_LABELS[d],
        fullDayName: FULL_DAYS[d],
        hours,
        seconds,
        isFuture,
        isToday,
        isCompleted: Boolean(completionMap.get(dStr)),
      });
    }

    const startMonthStr = monday.toLocaleDateString('en-US', { month: 'short' });
    const endMonthStr = sunday.toLocaleDateString('en-US', { month: 'short' });
    const yearStr = sunday.getFullYear();
    const weekLabel =
      startMonthStr === endMonthStr
        ? `${startMonthStr} ${monday.getDate()} – ${sunday.getDate()}, ${yearStr}`
        : `${startMonthStr} ${monday.getDate()} – ${endMonthStr} ${sunday.getDate()}, ${yearStr}`;

    const totalHours = Math.floor(totalSeconds / 3600);
    const totalMinutes = Math.floor((totalSeconds % 3600) / 60);

    weeks.push({
      weekIndex,
      weekLabel,
      startDate: formatDateKey(monday),
      endDate: formatDateKey(sunday),
      isCurrentWeek,
      days,
      totalSeconds,
      totalHours,
      totalMinutes,
    });
  });

  return weeks;
}

export interface HabitMonthWeeklyData extends HabitWeekData {
  hasData: boolean;
  loggedCount: number;
}

/**
 * Fetches month-based weekly history for a habit (aligned with Nutrition & Workout History)
 */
export async function fetchHabitMonthWeeklyHistory(
  userId: string,
  habitId: string,
  year: number,
  month: number, // 0-indexed
  referenceDate: Date
): Promise<HabitMonthWeeklyData[]> {
  const local = getLocalStore(userId);
  const todayStr = formatDateKey(referenceDate);

  const firstOfMonth = new Date(year, month, 1);
  const lastOfMonth = new Date(year, month + 1, 0);

  // Generate weeks touching this month (identical to buildMonthWeeklySummaries in nutritionHistoryService)
  let currentRef = new Date(firstOfMonth);
  const weekBoundariesList: { monday: Date; sunday: Date }[] = [];

  while (currentRef <= lastOfMonth) {
    const d = new Date(currentRef);
    const dayOfWeek = d.getDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diffToMonday, 0, 0, 0, 0);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 23, 59, 59, 999);

    weekBoundariesList.push({ monday, sunday });
    currentRef = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + 1);
  }

  if (weekBoundariesList.length === 0) return [];

  const earliestDateStr = formatDateKey(weekBoundariesList[0].monday);
  const latestDateStr = formatDateKey(weekBoundariesList[weekBoundariesList.length - 1].sunday);

  // Fetch all sessions and logs in range
  let allSessions: HabitSession[] = [];
  let allLogs: HabitLog[] = [];

  try {
    const [sRes, lRes] = await Promise.all([
      supabase
        .from('habit_sessions')
        .select('*')
        .eq('user_id', userId)
        .eq('habit_id', habitId)
        .gte('date', earliestDateStr)
        .lte('date', latestDateStr),
      supabase
        .from('habit_logs')
        .select('*')
        .eq('user_id', userId)
        .eq('habit_id', habitId)
        .gte('date', earliestDateStr)
        .lte('date', latestDateStr),
    ]);

    if (!sRes.error && sRes.data) {
      allSessions = sRes.data;
    } else {
      allSessions = local.sessions.filter(
        (s) => s.habit_id === habitId && s.date >= earliestDateStr && s.date <= latestDateStr
      );
    }

    if (!lRes.error && lRes.data) {
      allLogs = lRes.data;
    } else {
      allLogs = local.logs.filter(
        (l) => l.habit_id === habitId && l.date >= earliestDateStr && l.date <= latestDateStr
      );
    }
  } catch (_) {
    allSessions = local.sessions.filter(
      (s) => s.habit_id === habitId && s.date >= earliestDateStr && s.date <= latestDateStr
    );
    allLogs = local.logs.filter(
      (l) => l.habit_id === habitId && l.date >= earliestDateStr && l.date <= latestDateStr
    );
  }

  const durationMap = new Map<string, number>();
  allSessions.forEach((s) => {
    durationMap.set(s.date, (durationMap.get(s.date) || 0) + s.duration_seconds);
  });

  const completionMap = new Map<string, boolean>();
  allLogs.forEach((l) => {
    completionMap.set(l.date, l.is_completed);
  });

  const weeks: HabitMonthWeeklyData[] = [];

  weekBoundariesList.forEach(({ monday, sunday }, idx) => {
    const weekIndex = idx + 1;
    const startStr = formatDateKey(monday);
    const endStr = formatDateKey(sunday);
    const isCurrentWeek = todayStr >= startStr && todayStr <= endStr;

    const days: HabitWeekDayPoint[] = [];
    let totalSeconds = 0;
    let loggedCount = 0;

    for (let d = 0; d < 7; d++) {
      const dayDate = new Date(monday);
      dayDate.setDate(dayDate.getDate() + d);
      const dStr = formatDateKey(dayDate);
      const isToday = dStr === todayStr;
      const isFuture = dayDate > referenceDate && !isToday;

      const seconds = isFuture ? 0 : durationMap.get(dStr) || 0;
      const hours = Math.round((seconds / 3600) * 100) / 100;
      const isCompleted = Boolean(completionMap.get(dStr));

      if (!isFuture) {
        totalSeconds += seconds;
      }

      // Check if this day has habit activity: either duration recorded or habit completed / logged
      const hasDayData = (!isFuture && seconds > 0) || isCompleted;
      if (hasDayData) {
        loggedCount++;
      }

      days.push({
        dateStr: dStr,
        dayLabel: DAY_LABELS[d],
        fullDayName: FULL_DAYS[d],
        hours,
        seconds,
        isFuture,
        isToday,
        isCompleted,
      });
    }

    const startMonthStr = monday.toLocaleDateString('en-US', { month: 'short' });
    const endMonthStr = sunday.toLocaleDateString('en-US', { month: 'short' });
    const weekLabel =
      startMonthStr === endMonthStr
        ? `Week ${weekIndex} (${startMonthStr} ${monday.getDate()} – ${sunday.getDate()})`
        : `Week ${weekIndex} (${startMonthStr} ${monday.getDate()} – ${endMonthStr} ${sunday.getDate()})`;

    const totalHours = Math.floor(totalSeconds / 3600);
    const totalMinutes = Math.floor((totalSeconds % 3600) / 60);

    weeks.push({
      weekIndex,
      weekLabel,
      startDate: startStr,
      endDate: endStr,
      isCurrentWeek,
      days,
      totalSeconds,
      totalHours,
      totalMinutes,
      loggedCount,
      hasData: loggedCount > 0,
    });
  });

  return weeks;
}

// ─────────────────────────────────────────────────────────────
// Redesigned 4-Tier Botanical Heatmap + Monthly Bar Analytics
// ─────────────────────────────────────────────────────────────

export function computeHeatTier(ratio: number, isChecklist: boolean): HeatTier {
  if (ratio <= 0) return 0;
  if (isChecklist) return ratio >= 1 ? 3 : 0;
  if (ratio < 0.5) return 1;
  if (ratio < 1) return 2;
  if (ratio <= 1.25) return 3;
  return 4;
}

function formatHourWindow(startHour24: number): string {
  const endHour24 = (startHour24 + 2) % 24;
  const fmt = (h: number) => {
    const period = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:00 ${period}`;
  };
  return `${fmt(startHour24)} – ${fmt(endHour24)}`;
}

export async function fetchHabitMonthlyAnalytics(
  userId: string,
  habit: Habit,
  year: number,
  month: number, // 0-indexed (0 = Jan, 11 = Dec)
  currentDate: Date
): Promise<MonthlyHabitAnalytics> {
  const isChecklist = habit.type === 'CHECKLIST';
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevYear = month === 0 ? year - 1 : year;
  const prevMonth = month === 0 ? 11 : month - 1;
  const daysInPrevMonth = new Date(prevYear, prevMonth + 1, 0).getDate();

  const prevStartStr = formatDateKey(new Date(prevYear, prevMonth, 1));
  const currEndStr = formatDateKey(new Date(year, month, daysInMonth));
  const todayStr = formatDateKey(currentDate);

  const isCurrentMonth =
    year === currentDate.getFullYear() && month === currentDate.getMonth();
  const monthLabel = new Date(year, month, 1).toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
  });

  const local = getLocalStore(userId);
  let rangeLogs: HabitLog[] = [];
  let rangeSessions: HabitSession[] = [];
  let trackingPeriods: HabitTrackingPeriod[] = [];
  let streakInfo = { currentStreak: 0, bestStreak: 0 };

  try {
    const [logsRes, sessionsRes, streakRes, periodRows] = await Promise.all([
      supabase
        .from('habit_logs')
        .select('*')
        .eq('user_id', userId)
        .eq('habit_id', habit.id)
        .gte('date', prevStartStr)
        .lte('date', currEndStr),
      isChecklist
        ? Promise.resolve({ data: [] as HabitSession[], error: null })
        : supabase
            .from('habit_sessions')
            .select('*')
            .eq('user_id', userId)
            .eq('habit_id', habit.id)
            .gte('date', prevStartStr)
            .lte('date', currEndStr)
            .order('started_at', { ascending: true }),
      calculateHabitStreak(habit, userId, currentDate),
      fetchHabitTrackingPeriods(userId, habit.id),
    ]);

    trackingPeriods = periodRows;

    rangeLogs =
      !logsRes.error && logsRes.data
        ? (logsRes.data as HabitLog[])
        : local.logs.filter(
            (l) => l.habit_id === habit.id && l.date >= prevStartStr && l.date <= currEndStr
          );

    rangeSessions =
      !sessionsRes.error && sessionsRes.data
        ? (sessionsRes.data as HabitSession[])
        : local.sessions.filter(
            (s) => s.habit_id === habit.id && s.date >= prevStartStr && s.date <= currEndStr
          );

    streakInfo = streakRes;
  } catch (err) {
    console.warn('Error fetching monthly analytics, using local store:', err);
    rangeLogs = local.logs.filter(
      (l) => l.habit_id === habit.id && l.date >= prevStartStr && l.date <= currEndStr
    );
    rangeSessions = local.sessions.filter(
      (s) => s.habit_id === habit.id && s.date >= prevStartStr && s.date <= currEndStr
    );
  }

  const logByDate = new Map<string, HabitLog>();
  rangeLogs.forEach((l) => logByDate.set(l.date, l));

  const sessionsByDate = new Map<string, HabitSession[]>();
  rangeSessions.forEach((s) => {
    const arr = sessionsByDate.get(s.date) || [];
    arr.push(s);
    sessionsByDate.set(s.date, arr);
  });

  const baseTargetSec = isChecklist
    ? 1
    : Math.max(60, habit.target_duration_seconds || 3600);

  // Previous month total for delta comparison
  let prevMonthTotalSeconds = 0;
  for (let d = 1; d <= daysInPrevMonth; d++) {
    const pStr = formatDateKey(new Date(prevYear, prevMonth, d));
    const pLog = logByDate.get(pStr);
    if (isChecklist) {
      if (pLog?.is_completed) prevMonthTotalSeconds += 1;
    } else {
      const pSess = sessionsByDate.get(pStr) || [];
      const sumSess = pSess.reduce((acc, s) => acc + (s.duration_seconds || 0), 0);
      prevMonthTotalSeconds += sumSess > 0 ? sumSess : pLog?.actual_duration_seconds || 0;
    }
  }

  // Current month strictly 1..daysInMonth
  const days: DayAnalyticsCell[] = [];
  let activeDays = 0;
  let activeEligibleDays = 0;
  let goalHitDays = 0;
  let totalSeconds = 0;
  let maxDailyActual = 0;
  const hourBuckets = new Array<number>(24).fill(0);
  const currMonthSessions: HabitSession[] = [];

  for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
    const dObj = new Date(year, month, dayNum);
    const dStr = formatDateKey(dObj);
    const isToday = dStr === todayStr;
    const isFuture = dStr > todayStr;
    const log = logByDate.get(dStr) || null;
    const daySessions = (sessionsByDate.get(dStr) || []).sort(
      (a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime()
    );
    const hasActivity = Boolean(log?.is_completed) || (log?.actual_duration_seconds || 0) > 0 || daySessions.length > 0;
    const isPaused = !isFuture && trackingPeriods.length > 0 && !isDateInTrackingPeriods(dStr, trackingPeriods) && !hasActivity;

    const dayTarget = isChecklist
      ? 1
      : Math.max(60, log?.target_duration_seconds ?? baseTargetSec);

    let actualSeconds = 0;
    let isCompleted = false;

    if (!isFuture) {
      if (!isPaused) activeEligibleDays += 1;
      if (isChecklist) {
        isCompleted = Boolean(log?.is_completed);
        actualSeconds = isCompleted ? 1 : 0;
      } else {
        const sumSess = daySessions.reduce((acc, s) => acc + (s.duration_seconds || 0), 0);
        actualSeconds = sumSess > 0 ? sumSess : log?.actual_duration_seconds || 0;
        isCompleted = Boolean(log?.is_completed) || (dayTarget > 0 && actualSeconds >= dayTarget);
      }

      if (actualSeconds > 0) activeDays += 1;
      if (isCompleted) goalHitDays += 1;
      totalSeconds += actualSeconds;
      if (actualSeconds > maxDailyActual) maxDailyActual = actualSeconds;

      daySessions.forEach((s) => {
        currMonthSessions.push(s);
        const h = new Date(s.started_at).getHours();
        if (h >= 0 && h < 24) {
          hourBuckets[h] += s.duration_seconds || 0;
        }
      });
    }

    const completionRatio = dayTarget > 0 ? actualSeconds / dayTarget : 0;
    const tier = computeHeatTier(completionRatio, isChecklist);

    days.push({
      dateStr: dStr,
      dayOfMonth: dayNum,
      date: dObj,
      actualSeconds,
      targetSeconds: dayTarget,
      completionRatio,
      isCompleted,
      isFuture,
      isToday,
      isPaused,
      tier,
      log,
      sessions: daySessions,
    });
  }

  let peakFocusHourRange: string | null = null;
  if (!isChecklist && currMonthSessions.length > 0) {
    let bestStartHour = -1;
    let bestWindowSum = 0;
    for (let h = 0; h < 24; h++) {
      const windowSum = hourBuckets[h] + hourBuckets[(h + 1) % 24];
      if (windowSum > bestWindowSum) {
        bestWindowSum = windowSum;
        bestStartHour = h;
      }
    }
    if (bestStartHour >= 0 && bestWindowSum > 0) {
      peakFocusHourRange = formatHourWindow(bestStartHour);
    }
  }

  const avgSessionSeconds =
    !isChecklist && currMonthSessions.length > 0
      ? Math.round(totalSeconds / currMonthSessions.length)
      : 0;

  const deltaPctVsPrevMonth =
    prevMonthTotalSeconds > 0
      ? Math.round(((totalSeconds - prevMonthTotalSeconds) / prevMonthTotalSeconds) * 100)
      : null;

  const chartMaxSeconds = isChecklist
    ? 1.25
    : Math.max(baseTargetSec * 1.2, maxDailyActual * 1.1, 3600);

  return {
    habitId: habit.id,
    habitType: habit.type,
    year,
    month,
    daysInMonth,
    activeEligibleDays,
    trackingPeriods,
    isCurrentMonth,
    monthLabel,
    days,
    kpis: {
      goalStreak: streakInfo.currentStreak,
      bestStreak: streakInfo.bestStreak,
      activeDays,
      goalHitDays,
      totalSeconds,
      prevMonthTotalSeconds,
      deltaPctVsPrevMonth,
      peakFocusHourRange,
      avgSessionSeconds,
      totalSessionsCount: currMonthSessions.length,
    },
    chartMaxSeconds,
    targetSeconds: baseTargetSec,
  };
}

/**
 * Fetches 7-day rolling hitlist momentum (for HabitsPage actionable preview strip)
 */
export async function fetchHitlistSevenDayRhythm(
  userId: string,
  habits: Habit[],
  currentDate: Date
): Promise<SevenDayRhythmPoint[]> {
  const shortDays = ['SU', 'M', 'T', 'W', 'TH', 'F', 'S'];
  const points: SevenDayRhythmPoint[] = [];
  if (!userId || habits.length === 0) return points;

  const todayStr = formatDateKey(currentDate);
  const startDate = new Date(currentDate);
  startDate.setDate(startDate.getDate() - 6);
  const startStr = formatDateKey(startDate);

  const local = getLocalStore(userId);
  let logs: HabitLog[] = [];
  try {
    const { data, error } = await supabase
      .from('habit_logs')
      .select('*')
      .eq('user_id', userId)
      .gte('date', startStr)
      .lte('date', todayStr);

    logs =
      !error && data
        ? (data as HabitLog[])
        : local.logs.filter((l) => l.date >= startStr && l.date <= todayStr);
  } catch {
    logs = local.logs.filter((l) => l.date >= startStr && l.date <= todayStr);
  }

  const logLookup = new Map<string, HabitLog>();
  logs.forEach((l) => logLookup.set(`${l.habit_id}_${l.date}`, l));

  for (let i = 0; i < 7; i++) {
    const d = new Date(startDate);
    d.setDate(startDate.getDate() + i);
    const dStr = formatDateKey(d);

    let doneCount = 0;
    let ratioSum = 0;
    for (const h of habits) {
      const log = logLookup.get(`${h.id}_${dStr}`);
      if (log?.is_completed) {
        doneCount += 1;
        ratioSum += 1;
      } else if (h.type === 'DURATION' && log && (log.actual_duration_seconds || 0) > 0) {
        const tgt = log.target_duration_seconds || h.target_duration_seconds || 3600;
        ratioSum += Math.min(1, log.actual_duration_seconds / Math.max(60, tgt));
      }
    }

    points.push({
      dateStr: dStr,
      dayShortLabel: shortDays[d.getDay()],
      completedRatio: habits.length > 0 ? ratioSum / habits.length : 0,
      completedCount: doneCount,
      totalHabitsCount: habits.length,
      isToday: dStr === todayStr,
    });
  }

  return points;
}

