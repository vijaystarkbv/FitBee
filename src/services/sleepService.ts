import { supabase } from './supabaseClient';
import { SleepAwakeSegment, SleepSession, SleepSource } from '../types/database.types';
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
  5: 'Great',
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
  avgBedtimeMinutes: number | null;
  avgWakeMinutes: number | null;
  avgSleepEfficiencyPct: number | null;
  daysLoggedInWindow: number;
  windowTotalSec: number;
  weeklyBalanceSeconds: number;
  targetHours: number;
}

export function getSleepInBedSeconds(session: Pick<SleepSession, 'started_at' | 'ended_at'>): number {
  const s = new Date(session.started_at).getTime();
  const e = new Date(session.ended_at).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0;
  return Math.round((e - s) / 1000);
}

export function normalizeAwakeSegments(
  segments: SleepAwakeSegment[] | null | undefined
): SleepAwakeSegment[] {
  if (!Array.isArray(segments)) return [];
  return segments
    .filter((seg) => {
      if (!seg?.started_at || !seg?.ended_at) return false;
      const a = new Date(seg.started_at).getTime();
      const b = new Date(seg.ended_at).getTime();
      return Number.isFinite(a) && Number.isFinite(b) && b > a;
    })
    .map((seg) => ({
      started_at: new Date(seg.started_at).toISOString(),
      ended_at: new Date(seg.ended_at).toISOString(),
    }))
    .sort((a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime());
}

export function sumAwakeSegmentSeconds(segments: SleepAwakeSegment[] | null | undefined): number {
  return normalizeAwakeSegments(segments).reduce((sum, seg) => {
    const a = new Date(seg.started_at).getTime();
    const b = new Date(seg.ended_at).getTime();
    return sum + Math.round((b - a) / 1000);
  }, 0);
}

export function getSleepAwakeSeconds(
  session: Pick<SleepSession, 'awake_segments' | 'awake_seconds'>
): number {
  const segs = normalizeAwakeSegments(session.awake_segments);
  if (segs.length > 0) return sumAwakeSegmentSeconds(segs);
  return Math.max(0, Math.round(Number(session.awake_seconds) || 0));
}

export function getSleepEfficiencyPct(
  session: Pick<SleepSession, 'started_at' | 'ended_at' | 'duration_seconds'>
): number | null {
  const inBed = getSleepInBedSeconds(session);
  if (inBed <= 0) return null;
  const pct = (Math.max(0, session.duration_seconds) / inBed) * 100;
  return Math.min(100, Math.max(0, Math.round(pct)));
}

/**
 * Derives asleep complement intervals from [startedAtIso, endedAtIso) minus awake_segments.
 */
export function deriveAsleepSegments(
  startedAtIso: string,
  endedAtIso: string,
  awakeSegments: SleepAwakeSegment[] | null | undefined
): Array<{ started_at: string; ended_at: string }> {
  const startMs = new Date(startedAtIso).getTime();
  const endMs = new Date(endedAtIso).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];

  const validAwake = normalizeAwakeSegments(awakeSegments)
    .map((seg) => ({
      s: Math.max(startMs, new Date(seg.started_at).getTime()),
      e: Math.min(endMs, new Date(seg.ended_at).getTime()),
    }))
    .filter((seg) => seg.e > seg.s)
    .sort((a, b) => a.s - b.s);

  if (validAwake.length === 0) {
    return [{ started_at: new Date(startMs).toISOString(), ended_at: new Date(endMs).toISOString() }];
  }

  const out: Array<{ started_at: string; ended_at: string }> = [];
  let cursor = startMs;
  for (const w of validAwake) {
    if (w.s > cursor) {
      out.push({ started_at: new Date(cursor).toISOString(), ended_at: new Date(w.s).toISOString() });
    }
    cursor = Math.max(cursor, w.e);
  }
  if (cursor < endMs) {
    out.push({ started_at: new Date(cursor).toISOString(), ended_at: new Date(endMs).toISOString() });
  }
  return out;
}

/**
 * Resolves an HH:MM clock time inside a <=20h sleep envelope [sessionStartMs, sessionEndMs].
 */
export function resolveClockWithinSleepWindow(
  hhmm: string,
  sessionStartMs: number,
  afterMs?: number
): string {
  const [hh, mm] = hhmm.split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) {
    return new Date(afterMs ?? sessionStartMs).toISOString();
  }
  const anchor = new Date(afterMs ?? sessionStartMs);
  const candidate = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), hh, mm, 0, 0);
  const threshold = afterMs !== undefined ? afterMs + 60_000 : sessionStartMs;
  if (candidate.getTime() < threshold) {
    candidate.setDate(candidate.getDate() + 1);
  }
  return candidate.toISOString();
}

export interface MergeableSleepPair {
  first: SleepSession;
  second: SleepSession;
  gapSeconds: number;
  combinedSpanSeconds: number;
}

/**
 * Finds pairs of sleep sessions separated by < 3 hours whose combined span is <= 20 hours.
 */
export function findMergeableSleepPairs(sessions: SleepSession[]): MergeableSleepPair[] {
  const sorted = [...sessions].sort(
    (a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime()
  );
  const pairs: MergeableSleepPair[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const first = sorted[i];
    const second = sorted[i + 1];
    const fStart = new Date(first.started_at).getTime();
    const fEnd = new Date(first.ended_at).getTime();
    const sStart = new Date(second.started_at).getTime();
    const sEnd = new Date(second.ended_at).getTime();
    if (![fStart, fEnd, sStart, sEnd].every(Number.isFinite)) continue;
    const gapSeconds = Math.round((sStart - fEnd) / 1000);
    const combinedSpanSeconds = Math.round((Math.max(fEnd, sEnd) - fStart) / 1000);
    if (gapSeconds >= 0 && gapSeconds < 3 * 3600 && combinedSpanSeconds <= 20 * 3600) {
      pairs.push({ first, second, gapSeconds, combinedSpanSeconds });
    }
  }
  return pairs;
}

/**
 * Computes bedtime/wake-time averages (circular mean across midnight) from main night sleep
 * sessions, sleep efficiency (night sessions only), and 7-day sleep balance against goal.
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
  let effSumInBed = 0;
  let effSumAsleep = 0;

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

    const inBed = getSleepInBedSeconds(s);
    if (inBed > 0) {
      effSumInBed += inBed;
      effSumAsleep += Math.max(0, Math.min(inBed, s.duration_seconds));
    }
  }

  let avgBedtimeLabel: string | null = null;
  let avgWakeTimeLabel: string | null = null;
  let avgBedtimeMinutes: number | null = null;
  let avgWakeMinutes: number | null = null;
  if (nightSessions.length > 0) {
    const bedAngle = Math.atan2(bedSin, bedCos);
    const bedMin = ((bedAngle / (Math.PI * 2)) * 1440 + 1440) % 1440;
    const wakeAngle = Math.atan2(wakeSin, wakeCos);
    const wakeMin = ((wakeAngle / (Math.PI * 2)) * 1440 + 1440) % 1440;
    avgBedtimeMinutes = Math.round(bedMin);
    avgWakeMinutes = Math.round(wakeMin);
    avgBedtimeLabel = formatMinutesOfDay(bedMin);
    avgWakeTimeLabel = formatMinutesOfDay(wakeMin);
  }

  const avgSleepEfficiencyPct =
    effSumInBed > 0 ? Math.min(100, Math.max(0, Math.round((effSumAsleep / effSumInBed) * 100))) : null;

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
    avgBedtimeMinutes,
    avgWakeMinutes,
    avgSleepEfficiencyPct,
    daysLoggedInWindow,
    windowTotalSec,
    weeklyBalanceSeconds,
    targetHours,
  };
}

/**
 * Rhythm-smart Night preset default: rolling 7-day circular-mean bedtime/wake time
 * rounded to 15 minutes, falling back to 11:00 PM + sleepGoalHours when no night logs exist.
 */
export function computeSmartNightDefaults(
  sessions: SleepSession[],
  wakeDateKey: string,
  sleepGoalHours: number = DEFAULT_SLEEP_GOAL_HOURS
): { start: Date; end: Date; usedRhythm: boolean } {
  const [wy, wm, wd] = wakeDateKey.split('-').map(Number);
  const wakeBase = new Date(wy, (wm || 1) - 1, wd || 1);
  const minKey = formatDateKey(new Date(wakeBase.getFullYear(), wakeBase.getMonth(), wakeBase.getDate() - 7));
  const recentNights = sessions.filter(
    (s) => isNightSleepSession(s) && s.wake_date >= minKey && s.wake_date <= wakeDateKey
  );
  const pool = recentNights.length > 0 ? recentNights : sessions.filter((s) => isNightSleepSession(s)).slice(-7);

  if (pool.length === 0) {
    const start = new Date(wakeBase.getFullYear(), wakeBase.getMonth(), wakeBase.getDate() - 1, 23, 0);
    const end = new Date(start.getTime() + sleepGoalHours * 3600 * 1000);
    return { start, end, usedRhythm: false };
  }

  let bedSin = 0;
  let bedCos = 0;
  let wakeSin = 0;
  let wakeCos = 0;
  for (const s of pool) {
    const st = new Date(s.started_at);
    const en = new Date(s.ended_at);
    if (Number.isNaN(st.getTime()) || Number.isNaN(en.getTime())) continue;
    const sRad = ((st.getHours() * 60 + st.getMinutes()) / 1440) * Math.PI * 2;
    const eRad = ((en.getHours() * 60 + en.getMinutes()) / 1440) * Math.PI * 2;
    bedSin += Math.sin(sRad);
    bedCos += Math.cos(sRad);
    wakeSin += Math.sin(eRad);
    wakeCos += Math.cos(eRad);
  }

  const round15 = (mins: number) => Math.round((((mins % 1440) + 1440) % 1440) / 15) * 15 % 1440;
  const bedMin = round15((Math.atan2(bedSin, bedCos) / (Math.PI * 2)) * 1440);
  const wakeMin = round15((Math.atan2(wakeSin, wakeCos) / (Math.PI * 2)) * 1440);

  const end = new Date(wakeBase.getFullYear(), wakeBase.getMonth(), wakeBase.getDate(), Math.floor(wakeMin / 60), wakeMin % 60);
  const start = new Date(wakeBase.getFullYear(), wakeBase.getMonth(), wakeBase.getDate(), Math.floor(bedMin / 60), bedMin % 60);
  if (start.getTime() >= end.getTime()) {
    start.setDate(start.getDate() - 1);
  }
  return { start, end, usedRhythm: true };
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
  awake_segments?: SleepAwakeSegment[];
  awake_seconds?: number;
  replace_overlapping_ids?: string[];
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

export async function saveSleepSessionAtomic(
  userId: string,
  input: UpsertSleepInput & { session_id?: string | null }
): Promise<SleepSession> {
  const inBedSec = computeSleepDurationSeconds(input.started_at, input.ended_at);
  if (inBedSec <= 0) {
    throw new Error('Wake time must be after sleep start time.');
  }
  const cleanSegments = normalizeAwakeSegments(input.awake_segments);
  const awakeSeconds =
    cleanSegments.length > 0
      ? sumAwakeSegmentSeconds(cleanSegments)
      : Math.max(0, Math.round(Number(input.awake_seconds) || 0));

  if (inBedSec - awakeSeconds < 300) {
    throw new Error('Net sleep must be at least 5 minutes.');
  }

  const wake_date = computeWakeDateKey(input.ended_at);
  const replaceIds = (input.replace_overlapping_ids || []).filter(Boolean);

  const { data, error } = await supabase.rpc('save_sleep_session_atomic', {
    p_session_id: input.session_id || null,
    p_started_at: input.started_at,
    p_ended_at: input.ended_at,
    p_wake_date: wake_date,
    p_quality_rating:
      input.quality_rating !== undefined && input.quality_rating !== null
        ? Math.min(5, Math.max(1, Math.round(input.quality_rating)))
        : null,
    p_notes: input.notes?.trim() ? input.notes.trim() : null,
    p_source: input.source || 'sleep_tracker',
    p_awake_segments: cleanSegments,
    p_awake_seconds: awakeSeconds,
    p_replace_overlapping_ids: replaceIds,
  });

  if (error || !data) {
    throw new Error(error?.message || 'Failed to save sleep session.');
  }

  const saved = data as SleepSession;
  const replaceSet = new Set(replaceIds);
  const cached = getLocalSleep(userId).filter((s) => s.id !== saved.id && !replaceSet.has(s.id));
  saveLocalSleep(userId, [...cached, saved]);

  dispatchSyncEvent(REALTIME_EVENTS.SLEEP_UPDATED, { userId, session: saved });
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, {
    userId,
    reason: input.session_id ? 'sleep_updated' : 'sleep_created',
  });
  return saved;
}

export async function mergeSleepSessionsAtomic(
  userId: string,
  firstId: string,
  secondId: string,
  wakeDate?: string
): Promise<SleepSession> {
  const { data, error } = await supabase.rpc('merge_sleep_sessions_atomic', {
    p_first_id: firstId,
    p_second_id: secondId,
    p_wake_date: wakeDate || null,
  });

  if (error || !data) {
    throw new Error(error?.message || 'Could not merge sleep sessions.');
  }

  const merged = data as SleepSession;
  const cached = getLocalSleep(userId).filter(
    (s) => s.id !== firstId && s.id !== secondId && s.id !== merged.id
  );
  saveLocalSleep(userId, [...cached, merged]);

  dispatchSyncEvent(REALTIME_EVENTS.SLEEP_UPDATED, { userId, session: merged });
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId, reason: 'sleep_merged' });
  return merged;
}

export async function createSleepSession(
  userId: string,
  input: UpsertSleepInput
): Promise<SleepSession> {
  return saveSleepSessionAtomic(userId, { ...input, session_id: null });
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

  return saveSleepSessionAtomic(userId, {
    session_id: sessionId,
    started_at,
    ended_at,
    quality_rating:
      patch.quality_rating === undefined ? existing.quality_rating : patch.quality_rating,
    notes: patch.notes === undefined ? existing.notes : patch.notes,
    source: existing.source,
    awake_segments:
      patch.awake_segments === undefined
        ? normalizeAwakeSegments(existing.awake_segments)
        : patch.awake_segments,
    awake_seconds:
      patch.awake_seconds === undefined
        ? existing.awake_seconds || 0
        : patch.awake_seconds,
    replace_overlapping_ids: patch.replace_overlapping_ids,
  });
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
  totalInBedSeconds: number;
  totalAwakeSeconds: number;
  avgDailySleepSeconds: number;
  avgQualityRating: number | null;
  totalNapsCount: number;
  totalNapSeconds: number;
  dailyTotalsSeconds: Record<string, number>;
  dailyInBedSeconds: Record<string, number>;
  dailyAwakeSeconds: Record<string, number>;
  sessionsByWakeDate: Record<string, SleepSession[]>;
}

export function buildMonthlySleepSummary(
  year: number,
  month: number,
  sessions: SleepSession[]
): MonthlySleepSummary {
  const prefix = `${year}-${String(month + 1).padStart(2, '0')}-`;
  const dailyTotalsSeconds: Record<string, number> = {};
  const dailyInBedSeconds: Record<string, number> = {};
  const dailyAwakeSeconds: Record<string, number> = {};
  const sessionsByWakeDate: Record<string, SleepSession[]> = {};
  let totalSleepSeconds = 0;
  let totalInBedSeconds = 0;
  let totalAwakeSeconds = 0;
  let totalNapsCount = 0;
  let totalNapSeconds = 0;
  let qualitySum = 0;
  let qualityCount = 0;

  for (const s of sessions) {
    if (!s.wake_date.startsWith(prefix)) continue;
    if (!sessionsByWakeDate[s.wake_date]) sessionsByWakeDate[s.wake_date] = [];
    sessionsByWakeDate[s.wake_date].push(s);

    const inBed = getSleepInBedSeconds(s);
    const awake = getSleepAwakeSeconds(s);
    dailyTotalsSeconds[s.wake_date] = (dailyTotalsSeconds[s.wake_date] || 0) + s.duration_seconds;
    dailyInBedSeconds[s.wake_date] = (dailyInBedSeconds[s.wake_date] || 0) + inBed;
    dailyAwakeSeconds[s.wake_date] = (dailyAwakeSeconds[s.wake_date] || 0) + awake;
    totalSleepSeconds += s.duration_seconds;
    totalInBedSeconds += inBed;
    totalAwakeSeconds += awake;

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
    totalInBedSeconds,
    totalAwakeSeconds,
    avgDailySleepSeconds: daysLogged > 0 ? Math.round(totalSleepSeconds / daysLogged) : 0,
    avgQualityRating: qualityCount > 0 ? Number((qualitySum / qualityCount).toFixed(1)) : null,
    totalNapsCount,
    totalNapSeconds,
    dailyTotalsSeconds,
    dailyInBedSeconds,
    dailyAwakeSeconds,
    sessionsByWakeDate,
  };
}
