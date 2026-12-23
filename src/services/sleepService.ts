import { supabase } from './supabaseClient';
import { SleepSession, SleepSource } from '../types/database.types';
import { formatDateKey } from './streakService';
import { dispatchSyncEvent, REALTIME_EVENTS } from './realtimeService';

const SLEEP_LOCAL_PREFIX = 'FITBEE_SLEEP_STORE_';
const SLEEP_GOAL_PREFIX = 'FITBEE_SLEEP_GOAL_HOURS_';

export const DEFAULT_SLEEP_GOAL_HOURS = 8;

export const SLEEP_QUALITY_LABELS: Record<number, string> = {
  1: 'Restless',
  2: 'Poor',
  3: 'Fair',
  4: 'Good',
  5: 'Restorative',
};

export function formatSleepQuality(rating: number | null | undefined): string {
  if (!rating || rating < 1) return '';
  const clamped = Math.min(5, Math.max(1, Math.round(rating)));
  const label = SLEEP_QUALITY_LABELS[clamped] || '';
  return label ? `${clamped}/5 · ${label}` : `${clamped}/5`;
}

export function getSleepGoalHours(userId?: string | null): number {
  if (!userId || typeof localStorage === 'undefined') return DEFAULT_SLEEP_GOAL_HOURS;
  try {
    const raw = Number(localStorage.getItem(`${SLEEP_GOAL_PREFIX}${userId}`));
    if (Number.isFinite(raw) && raw >= 5 && raw <= 12) return raw;
  } catch {
    // ignore
  }
  return DEFAULT_SLEEP_GOAL_HOURS;
}

export function setSleepGoalHours(userId: string, hours: number): number {
  const clamped = Math.min(12, Math.max(5, Math.round(hours * 2) / 2));
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(`${SLEEP_GOAL_PREFIX}${userId}`, String(clamped));
    } catch {
      // ignore
    }
  }
  return clamped;
}

/**
 * Returns existing sleep sessions whose interval overlaps [candidateStartIso, candidateEndIso).
 */
export function findOverlappingSleepSessions(
  candidateStartIso: string,
  candidateEndIso: string,
  existingSessions: SleepSession[],
  excludeId?: string | null
): SleepSession[] {
  const cStart = new Date(candidateStartIso).getTime();
  const cEnd = new Date(candidateEndIso).getTime();
  if (!Number.isFinite(cStart) || !Number.isFinite(cEnd) || cEnd <= cStart) return [];
  return existingSessions.filter((s) => {
    if (excludeId && s.id === excludeId) return false;
    const sStart = new Date(s.started_at).getTime();
    const sEnd = new Date(s.ended_at).getTime();
    return Number.isFinite(sStart) && Number.isFinite(sEnd) && cStart < sEnd && cEnd > sStart;
  });
}

function formatMinutesOfDay(mins: number): string {
  const wrapped = ((Math.round(mins) % 1440) + 1440) % 1440;
  const h24 = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

export interface SleepRhythmStats {
  avgBedtimeLabel: string | null;
  avgWakeTimeLabel: string | null;
  daysLoggedInWindow: number;
  windowTotalSec: number;
  weeklyBalanceSeconds: number;
  targetHours: number;
}

/**
 * Computes bedtime/wake-time averages (circular mean across midnight) from main night sleep
 * sessions, plus sleep balance against target over logged days in the last 7-day window.
 */
export function computeSleepRhythmStats(
  sessions: SleepSession[],
  targetHours: number = DEFAULT_SLEEP_GOAL_HOURS,
  referenceDateKey?: string
): SleepRhythmStats {
  const nightSessions = sessions.filter((s) => isNightSleepSession(s));
  let bedSin = 0;
  let bedCos = 0;
  let wakeSin = 0;
  let wakeCos = 0;

  for (const s of nightSessions) {
    const start = new Date(s.started_at);
    const end = new Date(s.ended_at);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
    const startMin = start.getHours() * 60 + start.getMinutes();
    const endMin = end.getHours() * 60 + end.getMinutes();
    const sRad = (startMin / 1440) * Math.PI * 2;
    const eRad = (endMin / 1440) * Math.PI * 2;
    bedSin += Math.sin(sRad);
    bedCos += Math.cos(sRad);
    wakeSin += Math.sin(eRad);
    wakeCos += Math.cos(eRad);
  }

  let avgBedtimeLabel: string | null = null;
  let avgWakeTimeLabel: string | null = null;
  if (nightSessions.length > 0) {
    const bedAngle = Math.atan2(bedSin, bedCos);
    const bedMin = ((bedAngle / (Math.PI * 2)) * 1440 + 1440) % 1440;
    const wakeAngle = Math.atan2(wakeSin, wakeCos);
    const wakeMin = ((wakeAngle / (Math.PI * 2)) * 1440 + 1440) % 1440;
    avgBedtimeLabel = formatMinutesOfDay(bedMin);
    avgWakeTimeLabel = formatMinutesOfDay(wakeMin);
  }

  // Last 7 days ending at referenceDateKey (or today)
  const ref = referenceDateKey
    ? (() => {
        const [y, m, d] = referenceDateKey.split('-').map(Number);
        return new Date(y, (m || 1) - 1, d || 1);
      })()
    : new Date();
  const minDate = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - 6);
  const minKey = formatDateKey(minDate);
  const maxKey = formatDateKey(ref);

  const byDay: Record<string, number> = {};
  let windowTotalSec = 0;
  for (const s of sessions) {
    if (s.wake_date >= minKey && s.wake_date <= maxKey) {
      byDay[s.wake_date] = (byDay[s.wake_date] || 0) + s.duration_seconds;
      windowTotalSec += s.duration_seconds;
    }
  }
  const daysLoggedInWindow = Object.keys(byDay).length;
  const targetSecForLogged = daysLoggedInWindow * targetHours * 3600;
  const weeklyBalanceSeconds = daysLoggedInWindow > 0 ? windowTotalSec - targetSecForLogged : 0;

  return {
    avgBedtimeLabel,
    avgWakeTimeLabel,
    daysLoggedInWindow,
    windowTotalSec,
    weeklyBalanceSeconds,
    targetHours,
  };
}

export function getElapsedDaysInMonth(year: number, month: number, today: Date): number {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  if (year < today.getFullYear() || (year === today.getFullYear() && month < today.getMonth())) {
    return daysInMonth;
  }
  if (year === today.getFullYear() && month === today.getMonth()) {
    return Math.max(1, Math.min(daysInMonth, today.getDate()));
  }
  return daysInMonth;
}

function getLocalSleep(userId: string): SleepSession[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`${SLEEP_LOCAL_PREFIX}${userId}`);
    return raw ? (JSON.parse(raw) as SleepSession[]) : [];
  } catch {
    return [];
  }
}

function saveLocalSleep(userId: string, sessions: SleepSession[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${SLEEP_LOCAL_PREFIX}${userId}`, JSON.stringify(sessions));
  } catch {
    // ignore storage quota errors
  }
}

export function computeWakeDateKey(endedAtIso: string): string {
  const d = new Date(endedAtIso);
  if (Number.isNaN(d.getTime())) {
    return formatDateKey(new Date());
  }
  return formatDateKey(d);
}

export function computeSleepDurationSeconds(startedAtIso: string, endedAtIso: string): number {
  const startMs = new Date(startedAtIso).getTime();
  const endMs = new Date(endedAtIso).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;
  return Math.round((endMs - startMs) / 1000);
}

export function isNightSleepSession(session: Pick<SleepSession, 'started_at' | 'ended_at' | 'duration_seconds'>): boolean {
  const start = new Date(session.started_at);
  const end = new Date(session.ended_at);
  const crossesMidnight = formatDateKey(start) !== formatDateKey(end);
  return crossesMidnight || session.duration_seconds >= 4 * 3600;
}

export function formatSleepDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return '0h 00m';
  const totalMinutes = Math.round(seconds / 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function formatSleepTimeShort(isoString: string): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatSleepDateRangeLabel(startedAtIso: string, endedAtIso: string): string {
  const start = new Date(startedAtIso);
  const end = new Date(endedAtIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '';
  const startKey = formatDateKey(start);
  const endKey = formatDateKey(end);
  const sTime = formatSleepTimeShort(startedAtIso);
  const eTime = formatSleepTimeShort(endedAtIso);
  if (startKey === endKey) {
    return `${sTime} – ${eTime}`;
  }
  const sDay = start.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const eDay = end.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${sTime} (${sDay}) – ${eTime} (${eDay})`;
}

export interface UpsertSleepInput {
  started_at: string;
  ended_at: string;
  quality_rating?: number | null;
  notes?: string | null;
  source?: SleepSource;
}

export async function fetchSleepSessionsByWakeDateRange(
  userId: string,
  startDateStr: string,
  endDateStr: string
): Promise<SleepSession[]> {
  if (!userId) return [];
  const { data, error } = await supabase
    .from('sleep_sessions')
    .select('*')
    .eq('user_id', userId)
    .gte('wake_date', startDateStr)
    .lte('wake_date', endDateStr)
    .order('started_at', { ascending: true });

  if (error) {
    console.warn('Error fetching sleep sessions by wake date range:', error);
    return getLocalSleep(userId).filter((s) => s.wake_date >= startDateStr && s.wake_date <= endDateStr);
  }

  const rows = (data || []) as SleepSession[];
  // Merge into local cache cleanly
  const existing = getLocalSleep(userId).filter(
    (s) => s.wake_date < startDateStr || s.wake_date > endDateStr
  );
  saveLocalSleep(userId, [...existing, ...rows]);
  return rows;
}

/**
 * Fetches sleep sessions whose clock interval overlaps [windowStartIso, windowEndIso).
 * Used by Daily Timeline so cross-midnight sessions render cleanly on BOTH days.
 */
export async function fetchSleepSessionsOverlappingWindow(
  userId: string,
  windowStartIso: string,
  windowEndIso: string
): Promise<SleepSession[]> {
  if (!userId) return [];
  const { data, error } = await supabase
    .from('sleep_sessions')
    .select('*')
    .eq('user_id', userId)
    .lt('started_at', windowEndIso)
    .gt('ended_at', windowStartIso)
    .order('started_at', { ascending: true });

  if (error) {
    console.warn('Error fetching overlapping sleep sessions:', error);
    const wStart = new Date(windowStartIso).getTime();
    const wEnd = new Date(windowEndIso).getTime();
    return getLocalSleep(userId).filter((s) => {
      const a = new Date(s.started_at).getTime();
      const b = new Date(s.ended_at).getTime();
      return a < wEnd && b > wStart;
    });
  }

  return (data || []) as SleepSession[];
}

export async function createSleepSession(
  userId: string,
  input: UpsertSleepInput
): Promise<SleepSession> {
  const duration_seconds = computeSleepDurationSeconds(input.started_at, input.ended_at);
  if (duration_seconds <= 0) {
    throw new Error('Wake time must be after sleep start time.');
  }
  const wake_date = computeWakeDateKey(input.ended_at);
  const nowIso = new Date().toISOString();

  const payload = {
    user_id: userId,
    started_at: input.started_at,
    ended_at: input.ended_at,
    duration_seconds,
    wake_date,
    quality_rating:
      input.quality_rating !== undefined && input.quality_rating !== null
        ? Math.min(5, Math.max(1, Math.round(input.quality_rating)))
        : null,
    notes: input.notes?.trim() ? input.notes.trim() : null,
    source: input.source || 'sleep_tracker',
    updated_at: nowIso,
  };

  const { data, error } = await supabase
    .from('sleep_sessions')
    .insert(payload)
    .select('*')
    .single();

  if (error) {
    throw new Error(error.message || 'Failed to save sleep session.');
  }

  const created = data as SleepSession;
  const cached = getLocalSleep(userId).filter((s) => s.id !== created.id);
  saveLocalSleep(userId, [...cached, created]);

  dispatchSyncEvent(REALTIME_EVENTS.SLEEP_UPDATED, { userId, session: created });
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId, reason: 'sleep_created' });
  return created;
}

export async function updateSleepSession(
  userId: string,
  sessionId: string,
  patch: Partial<UpsertSleepInput>
): Promise<SleepSession> {
  const { data: existingData, error: fetchErr } = await supabase
    .from('sleep_sessions')
    .select('*')
    .eq('id', sessionId)
    .eq('user_id', userId)
    .single();

  if (fetchErr || !existingData) {
    throw new Error('Sleep session not found.');
  }

  const existing = existingData as SleepSession;
  const started_at = patch.started_at ?? existing.started_at;
  const ended_at = patch.ended_at ?? existing.ended_at;
  const duration_seconds = computeSleepDurationSeconds(started_at, ended_at);
  if (duration_seconds <= 0) {
    throw new Error('Wake time must be after sleep start time.');
  }
  const wake_date = computeWakeDateKey(ended_at);

  const updates = {
    started_at,
    ended_at,
    duration_seconds,
    wake_date,
    quality_rating:
      patch.quality_rating === undefined
        ? existing.quality_rating
        : patch.quality_rating === null
        ? null
        : Math.min(5, Math.max(1, Math.round(patch.quality_rating))),
    notes:
      patch.notes === undefined
        ? existing.notes
        : patch.notes?.trim()
        ? patch.notes.trim()
        : null,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from('sleep_sessions')
    .update(updates)
    .eq('id', sessionId)
    .eq('user_id', userId)
    .select('*')
    .single();

  if (error) {
    throw new Error(error.message || 'Failed to update sleep session.');
  }

  const updated = data as SleepSession;
  const cached = getLocalSleep(userId).map((s) => (s.id === updated.id ? updated : s));
  saveLocalSleep(userId, cached);

  dispatchSyncEvent(REALTIME_EVENTS.SLEEP_UPDATED, { userId, session: updated });
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId, reason: 'sleep_updated' });
  return updated;
}

export async function deleteSleepSession(userId: string, sessionId: string): Promise<void> {
  const { error } = await supabase
    .from('sleep_sessions')
    .delete()
    .eq('id', sessionId)
    .eq('user_id', userId);

  if (error) {
    throw new Error(error.message || 'Failed to delete sleep session.');
  }

  const cached = getLocalSleep(userId).filter((s) => s.id !== sessionId);
  saveLocalSleep(userId, cached);

  dispatchSyncEvent(REALTIME_EVENTS.SLEEP_UPDATED, { userId, deletedId: sessionId });
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId, reason: 'sleep_deleted' });
}

export interface MonthlySleepSummary {
  year: number;
  month: number;
  daysLogged: number;
  totalSleepSeconds: number;
  avgDailySleepSeconds: number;
  avgQualityRating: number | null;
  totalNapsCount: number;
  totalNapSeconds: number;
  dailyTotalsSeconds: Record<string, number>;
  sessionsByWakeDate: Record<string, SleepSession[]>;
}

export function buildMonthlySleepSummary(
  year: number,
  month: number,
  sessions: SleepSession[]
): MonthlySleepSummary {
  const prefix = `${year}-${String(month + 1).padStart(2, '0')}-`;
  const dailyTotalsSeconds: Record<string, number> = {};
  const sessionsByWakeDate: Record<string, SleepSession[]> = {};
  let totalSleepSeconds = 0;
  let totalNapsCount = 0;
  let totalNapSeconds = 0;
  let qualitySum = 0;
  let qualityCount = 0;

  for (const s of sessions) {
    if (!s.wake_date.startsWith(prefix)) continue;
    if (!sessionsByWakeDate[s.wake_date]) sessionsByWakeDate[s.wake_date] = [];
    sessionsByWakeDate[s.wake_date].push(s);

    dailyTotalsSeconds[s.wake_date] = (dailyTotalsSeconds[s.wake_date] || 0) + s.duration_seconds;
    totalSleepSeconds += s.duration_seconds;

    if (!isNightSleepSession(s)) {
      totalNapsCount += 1;
      totalNapSeconds += s.duration_seconds;
    }
    if (s.quality_rating !== null && s.quality_rating >= 1) {
      qualitySum += s.quality_rating;
      qualityCount += 1;
    }
  }

  const daysLogged = Object.keys(dailyTotalsSeconds).length;
  return {
    year,
    month,
    daysLogged,
    totalSleepSeconds,
    avgDailySleepSeconds: daysLogged > 0 ? Math.round(totalSleepSeconds / daysLogged) : 0,
    avgQualityRating: qualityCount > 0 ? Number((qualitySum / qualityCount).toFixed(1)) : null,
    totalNapsCount,
    totalNapSeconds,
    dailyTotalsSeconds,
    sessionsByWakeDate,
  };
}
