import { supabase } from './supabaseClient';
import { SleepSession, SleepSource } from '../types/database.types';
import { formatDateKey } from './streakService';
import { dispatchSyncEvent, REALTIME_EVENTS } from './realtimeService';

const SLEEP_LOCAL_PREFIX = 'FITBEE_SLEEP_STORE_';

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
