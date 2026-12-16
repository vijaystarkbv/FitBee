import { supabase } from './supabaseClient';
import { Habit, HabitType, HabitSession, HabitLog, ActiveHabitSession } from '../types/database.types';
import { formatDateKey } from './streakService';
import { clock } from './clock';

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
      const latestLocal = getLocalStore(userId);
      const localIdx = latestLocal.habits.findIndex((h) => h.id === newHabit.id);
      if (localIdx !== -1) {
        latestLocal.habits[localIdx] = dbData;
        saveLocalStore(userId, latestLocal);
      }
      return dbData;
    }
  } catch (err) {
    console.warn('Could not insert habit into Supabase, using local:', err);
  }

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
  // Soft delete to preserve historical sessions & streak integrity, and clear active timer
  const local = getLocalStore(userId);
  const idx = local.habits.findIndex((h) => h.id === habitId);
  if (idx !== -1) {
    local.habits[idx].is_active = false;
    saveLocalStore(userId, local);
  }

  try {
    await Promise.all([
      supabase
        .from('habits')
        .update({ is_active: false, updated_at: clock.now().toISOString() })
        .eq('id', habitId)
        .eq('user_id', userId),
      supabase
        .from('active_habit_sessions')
        .delete()
        .eq('user_id', userId)
        .eq('habit_id', habitId),
    ]);
  } catch (err) {
    console.warn('Could not deactivate habit / clear active timer in Supabase:', err);
  }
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
  startedAtIso?: string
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
  return data as ActiveHabitSession;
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
 * Computes current and best consecutive completion streaks from a habit's logs.
 */
export function computeHabitStreakFromLogs(
  allLogs: HabitLog[],
  currentDate: Date
): { currentStreak: number; bestStreak: number } {
  const completionMap = new Map<string, boolean>();
  allLogs.forEach((l) => {
    completionMap.set(l.date, Boolean(l.is_completed));
  });

  const todayStr = formatDateKey(currentDate);
  const todayCompleted = Boolean(completionMap.get(todayStr));

  // Determine current streak without discarding bestStreak when currentStreak === 0
  let currentStreak = 0;
  const checkDate = new Date(currentDate);

  if (todayCompleted) {
    currentStreak = 1;
    checkDate.setDate(checkDate.getDate() - 1);
  } else {
    checkDate.setDate(checkDate.getDate() - 1);
    if (!completionMap.get(formatDateKey(checkDate))) {
      currentStreak = 0;
    }
  }

  if (todayCompleted || completionMap.get(formatDateKey(checkDate))) {
    while (true) {
      const dStr = formatDateKey(checkDate);
      if (completionMap.get(dStr)) {
        currentStreak++;
        checkDate.setDate(checkDate.getDate() - 1);
      } else {
        break;
      }
    }
  }

  // Calculate best streak historically using DST-safe UTC epoch days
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

  try {
    const { data, error } = await supabase
      .from('habit_logs')
      .select('*')
      .eq('habit_id', habit.id)
      .eq('user_id', userId);

    if (!error && data) {
      allLogs = data;
    } else {
      allLogs = local.logs.filter((l) => l.habit_id === habit.id);
    }
  } catch (_) {
    allLogs = local.logs.filter((l) => l.habit_id === habit.id);
  }

  return computeHabitStreakFromLogs(allLogs, currentDate);
}

/**
 * Fetches logs once for all supplied habits and computes current & best streaks in memory.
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

  try {
    const { data, error } = await supabase
      .from('habit_logs')
      .select('*')
      .eq('user_id', userId)
      .in('habit_id', habitIds);

    if (!error && data) {
      allLogs = data;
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
    result[h.id] = computeHabitStreakFromLogs(logsByHabit.get(h.id) || [], currentDate);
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

