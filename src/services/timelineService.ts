import { supabase } from './supabaseClient';
import {
  ActiveTimeSegment,
  ActiveTimelineSession,
  Habit,
  HabitSession,
  SleepSession,
  TimelineCategory,
  TimelineEntry,
  TimelineEntryKind,
  TimelineLayer,
  TimelinePreset,
  TimelineRecordingMethod,
} from '../types/database.types';
import { formatDateKey } from './streakService';
import {
  createSleepSession,
  deleteSleepSession,
  fetchSleepSessionsOverlappingWindow,
  updateSleepSession,
} from './sleepService';
import { dispatchSyncEvent, REALTIME_EVENTS } from './realtimeService';

export const CATEGORY_COLOR_SWATCHES: Array<{
  token: string;
  label: string;
  solid: string;
  soft: string;
  text: string;
}> = [
  { token: 'blue', label: 'Blue', solid: '#3B82F6', soft: 'rgba(59, 130, 246, 0.16)', text: 'var(--fb-text)' },
  { token: 'teal', label: 'Teal', solid: '#14B8A6', soft: 'rgba(20, 184, 166, 0.16)', text: 'var(--fb-text)' },
  { token: 'green', label: 'Green', solid: '#22C55E', soft: 'rgba(34, 197, 94, 0.16)', text: 'var(--fb-text)' },
  { token: 'orange', label: 'Orange', solid: '#F97316', soft: 'rgba(249, 115, 22, 0.16)', text: 'var(--fb-text)' },
  { token: 'yellow', label: 'Yellow', solid: '#EAB308', soft: 'rgba(234, 179, 8, 0.18)', text: 'var(--fb-text)' },
  { token: 'sky', label: 'Sky', solid: '#0EA5E9', soft: 'rgba(14, 165, 233, 0.16)', text: 'var(--fb-text)' },
  { token: 'purple', label: 'Purple', solid: '#A855F7', soft: 'rgba(168, 85, 247, 0.16)', text: 'var(--fb-text)' },
  { token: 'pink', label: 'Pink', solid: '#EC4899', soft: 'rgba(236, 72, 153, 0.16)', text: 'var(--fb-text)' },
  { token: 'red', label: 'Red', solid: '#EF4444', soft: 'rgba(239, 68, 68, 0.16)', text: 'var(--fb-text)' },
  { token: 'brown', label: 'Brown', solid: '#A16207', soft: 'rgba(161, 98, 7, 0.18)', text: 'var(--fb-text)' },
  { token: 'gray', label: 'Gray', solid: '#94A3B8', soft: 'rgba(148, 163, 184, 0.18)', text: 'var(--fb-text-secondary)' },
  { token: 'indigo', label: 'Indigo', solid: '#6366F1', soft: 'rgba(99, 102, 241, 0.18)', text: 'var(--fb-text)' },
];

export const DEFAULT_TIMELINE_CATEGORIES: Array<{
  name: string;
  color_token: string;
  icon_key: string;
  system_key: string;
  sort_order: number;
}> = [
  { name: 'Education', color_token: 'teal', icon_key: 'book', system_key: 'education', sort_order: 1 },
  { name: 'Work', color_token: 'blue', icon_key: 'briefcase', system_key: 'work', sort_order: 2 },
  { name: 'Exercise', color_token: 'green', icon_key: 'dumbbell', system_key: 'exercise', sort_order: 3 },
  { name: 'Entertainment', color_token: 'purple', icon_key: 'play', system_key: 'entertainment', sort_order: 4 },
  { name: 'Meals', color_token: 'orange', icon_key: 'utensils', system_key: 'meals', sort_order: 5 },
  { name: 'Social', color_token: 'pink', icon_key: 'users', system_key: 'social', sort_order: 6 },
  { name: 'Travel', color_token: 'sky', icon_key: 'compass', system_key: 'travel', sort_order: 7 },
  { name: 'Personal', color_token: 'red', icon_key: 'user', system_key: 'personal', sort_order: 8 },
  { name: 'Sleep', color_token: 'indigo', icon_key: 'moon', system_key: 'sleep', sort_order: 9 },
  { name: 'Downtime', color_token: 'brown', icon_key: 'hourglass', system_key: 'downtime', sort_order: 10 },
  { name: 'Other', color_token: 'gray', icon_key: 'tag', system_key: 'other', sort_order: 11 },
];

/**
 * Resolves a canonical, collision-free plain color for both built-in and custom categories.
 * Keeps legacy DB tokens visually separated without requiring a destructive migration.
 */
export function resolveCategoryColorVar(
  colorToken?: string | null,
  categoryNameOrKey?: string | null
): {
  solid: string;
  soft: string;
  text: string;
  token: string;
} {
  const byToken = (tok: string) => {
    const sw = CATEGORY_COLOR_SWATCHES.find((c) => c.token === tok) || CATEGORY_COLOR_SWATCHES[0];
    return { solid: sw.solid, soft: sw.soft, text: sw.text, token: sw.token };
  };

  // Explicit new plain-color token always wins (lets users recolor built-ins!)
  const explicitMatch = CATEGORY_COLOR_SWATCHES.find((c) => c.token === colorToken);
  if (explicitMatch) {
    return { solid: explicitMatch.solid, soft: explicitMatch.soft, text: explicitMatch.text, token: explicitMatch.token };
  }

  // Automatic de-duplication for legacy tokens stored in older DB rows
  const key = (categoryNameOrKey || '').trim().toLowerCase();
  if (key === 'sleep') return byToken('indigo');
  if (key === 'education') return byToken('teal');
  if (key === 'work') return byToken('blue');
  if (key === 'exercise') return byToken('green');
  if (key === 'meals') return byToken('orange');
  if (key === 'travel') return byToken('sky');
  if (key === 'entertainment') return byToken('purple');
  if (key === 'social') return byToken('pink');
  if (key === 'personal') return byToken('red');
  if (key === 'downtime') return byToken('brown');
  if (key === 'other') return byToken('gray');
  if (key.includes('fresh') || key.includes('breakfast') || key.includes('morning')) return byToken('yellow');

  // Backward-compatible mapping for legacy tokens on custom categories
  switch (colorToken) {
    case 'protein':
      return byToken('teal');
    case 'carbs':
    case 'amber':
      return byToken('orange');
    case 'fat':
    case 'plum':
      return byToken('purple');
    case 'success':
    case 'mint':
      return byToken('green');
    case 'warning':
      return byToken('yellow');
    case 'danger':
    case 'coral':
      return byToken('red');
    case 'info':
      return byToken('sky');
    case 'streak':
    case 'moss':
      return byToken('pink');
    case 'muted':
    case 'slate':
      return byToken('gray');
    case 'accent':
    case 'sage':
    default:
      return byToken('blue');
  }
}

export function getDayLocalBounds(dateStr: string): { start: Date; end: Date; startMs: number; endMs: number } {
  const [y, m, d] = dateStr.split('-').map(Number);
  const start = new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
  const end = new Date(y, (m || 1) - 1, (d || 1) + 1, 0, 0, 0, 0);
  return { start, end, startMs: start.getTime(), endMs: end.getTime() };
}

export function formatTimelineDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return '0m';
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${Math.max(1, m)}m`;
}

export function formatClockTime(msOrIso: number | string): string {
  const d = new Date(msOrIso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
}

// ─────────────────────────────────────────────────────────────
// Categories & Presets CRUD
// ─────────────────────────────────────────────────────────────

export async function ensureAndFetchCategories(userId: string): Promise<TimelineCategory[]> {
  if (!userId) return [];
  const { data, error } = await supabase
    .from('timeline_categories')
    .select('*')
    .eq('user_id', userId)
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  if (error) {
    console.warn('Error fetching timeline categories:', error);
    return [];
  }

  if (data && data.length > 0) {
    return data as TimelineCategory[];
  }

  // First visit: seed defaults safely
  const rowsToInsert = DEFAULT_TIMELINE_CATEGORIES.map((c) => ({
    user_id: userId,
    name: c.name,
    color_token: c.color_token,
    icon_key: c.icon_key,
    system_key: c.system_key,
    is_default: true,
    sort_order: c.sort_order,
  }));

  const { data: inserted, error: insErr } = await supabase
    .from('timeline_categories')
    .insert(rowsToInsert)
    .select('*');

  if (insErr || !inserted || inserted.length === 0) {
    // Re-fetch in case a concurrent tab seeded them
    const { data: retry } = await supabase
      .from('timeline_categories')
      .select('*')
      .eq('user_id', userId)
      .order('sort_order', { ascending: true });
    return (retry || []) as TimelineCategory[];
  }

  return (inserted as TimelineCategory[]).sort((a, b) => a.sort_order - b.sort_order);
}

export async function updateCategoryColor(
  userId: string,
  categoryId: string,
  colorToken: string
): Promise<void> {
  const { error } = await supabase
    .from('timeline_categories')
    .update({ color_token: colorToken })
    .eq('id', categoryId)
    .eq('user_id', userId);
  if (error) throw new Error(error.message || 'Could not update category color.');
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId });
}

export async function createCustomCategory(
  userId: string,
  name: string,
  colorToken: string
): Promise<TimelineCategory> {
  const cleanName = name.trim();
  if (!cleanName) throw new Error('Category name is required.');

  const { data, error } = await supabase
    .from('timeline_categories')
    .insert({
      user_id: userId,
      name: cleanName,
      color_token: colorToken || 'accent',
      icon_key: 'tag',
      system_key: null,
      is_default: false,
      sort_order: 50,
    })
    .select('*')
    .single();

  if (error) throw new Error(error.message || 'Could not create category.');
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId });
  return data as TimelineCategory;
}

export async function fetchTimelinePresets(userId: string): Promise<TimelinePreset[]> {
  if (!userId) return [];
  const { data, error } = await supabase
    .from('timeline_presets')
    .select('*')
    .eq('user_id', userId)
    .order('name', { ascending: true });
  if (error) {
    console.warn('Error fetching timeline presets:', error);
    return [];
  }
  return (data || []) as TimelinePreset[];
}

export async function createTimelinePreset(
  userId: string,
  input: {
    name: string;
    category_id: string | null;
    default_duration_seconds?: number | null;
    default_layer?: TimelineLayer;
  }
): Promise<TimelinePreset> {
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error('Preset name is required.');
  const { data, error } = await supabase
    .from('timeline_presets')
    .insert({
      user_id: userId,
      name: cleanName,
      category_id: input.category_id,
      default_duration_seconds: input.default_duration_seconds ?? null,
      default_layer: input.default_layer || 'primary',
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message || 'Could not save preset.');
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId });
  return data as TimelinePreset;
}

export async function deleteTimelinePreset(userId: string, presetId: string): Promise<void> {
  const { error } = await supabase
    .from('timeline_presets')
    .delete()
    .eq('id', presetId)
    .eq('user_id', userId);
  if (error) throw new Error(error.message || 'Could not delete preset.');
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId });
}

// ─────────────────────────────────────────────────────────────
// Projected Day Block Model & Deterministic 24-Hour Math
// ─────────────────────────────────────────────────────────────

export type TimelineBlockSource = 'timeline' | 'hitlist' | 'sleep';

export interface ProjectedTimelineBlock {
  blockId: string;
  source: TimelineBlockSource;
  sourceId: string;
  title: string;
  categoryId: string | null;
  categoryName: string;
  categorySystemKey: string | null;
  colorToken: string;
  entryKind: TimelineEntryKind; // 'activity' | 'downtime'
  layer: TimelineLayer; // 'primary' | 'background'
  recordingMethod: string;
  originalStartedAt: string;
  originalEndedAt: string;
  // Clipped to the displayed local day [00:00..24:00)
  displayStartMs: number;
  displayEndMs: number;
  durationSeconds: number;
  continuedFromPrevDay: boolean;
  continuesToNextDay: boolean;
  isSegmentOfPausedSession: boolean;
  notes: string | null;
  habitId?: string;
  sleepQuality?: number | null;
}

export interface TimelineGap {
  startMs: number;
  endMs: number;
  durationSeconds: number;
}

export interface TimelineDayTotals {
  recordedActivityPrimarySeconds: number;
  downtimePrimarySeconds: number;
  unknownSeconds: number; // Strictly 86400 - primaryOccupied
  backgroundConcurrentSeconds: number;
  sleepClockSeconds: number;
  hitlistClockSeconds: number;
  primaryOccupiedSeconds: number;
  categoryBreakdown: Array<{
    key: string;
    name: string;
    colorToken: string;
    dedicatedSeconds: number;
    concurrentSeconds: number;
  }>;
}

export interface TimelineDayView {
  dateStr: string;
  primaryBlocks: ProjectedTimelineBlock[];
  backgroundBlocks: ProjectedTimelineBlock[];
  gaps: TimelineGap[];
  unplacedHitlistSessions: Array<{ session: HabitSession; habitName: string; categoryName: string }>;
  totals: TimelineDayTotals;
}

function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i];
    const last = merged[merged.length - 1];
    if (s <= last[1]) {
      last[1] = Math.max(last[1], e);
    } else {
      merged.push([s, e]);
    }
  }
  return merged;
}

function resolveCategoryForHabit(
  habit: Habit | undefined,
  categories: TimelineCategory[]
): TimelineCategory | undefined {
  if (habit?.timeline_category_key) {
    const match = categories.find((c) => c.system_key === habit.timeline_category_key);
    if (match) return match;
  }
  const n = (habit?.name || '').toLowerCase();
  if (/study|read|learn|course|exam|book|class/.test(n)) {
    return categories.find((c) => c.system_key === 'education');
  }
  if (/work|code|program|project|office|meeting/.test(n)) {
    return categories.find((c) => c.system_key === 'work');
  }
  if (/gym|run|walk|workout|exercise|sport|badminton|yoga/.test(n)) {
    return categories.find((c) => c.system_key === 'exercise');
  }
  return categories.find((c) => c.system_key === 'personal') || categories[0];
}

function clipSegmentsToDay(
  origStartIso: string,
  origEndIso: string,
  activeSegments: ActiveTimeSegment[] | null | undefined,
  dayStartMs: number,
  dayEndMs: number
): Array<{ startMs: number; endMs: number; isSeg: boolean }> {
  if (Array.isArray(activeSegments) && activeSegments.length > 0) {
    const out: Array<{ startMs: number; endMs: number; isSeg: boolean }> = [];
    for (const seg of activeSegments) {
      const a = new Date(seg.started_at).getTime();
      const b = new Date(seg.ended_at).getTime();
      if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) continue;
      const cs = Math.max(a, dayStartMs);
      const ce = Math.min(b, dayEndMs);
      if (ce > cs) {
        out.push({ startMs: cs, endMs: ce, isSeg: activeSegments.length > 1 });
      }
    }
    if (out.length > 0) return out;
  }

  const a = new Date(origStartIso).getTime();
  const b = new Date(origEndIso).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return [];
  const cs = Math.max(a, dayStartMs);
  const ce = Math.min(b, dayEndMs);
  return ce > cs ? [{ startMs: cs, endMs: ce, isSeg: false }] : [];
}

/**
 * Pure deterministic builder for a strict 24-hour local Daily Timeline view.
 * - Slices cross-midnight activities cleanly at [00:00, 24:00)
 * - Uses active_segments to honor timer pauses without inventing fake overlaps
 * - Separates Primary (strict 24.0h ledger) vs Background (concurrent)
 * - Separates Recorded Activity vs explicit Downtime vs Unknown gaps
 */
export function buildTimelineDayView(params: {
  dateStr: string;
  entries: TimelineEntry[];
  sleepSessions: SleepSession[];
  habitSessions: HabitSession[];
  habits: Habit[];
  categories: TimelineCategory[];
  minGapSeconds?: number;
}): TimelineDayView {
  const {
    dateStr,
    entries,
    sleepSessions,
    habitSessions,
    habits,
    categories,
    minGapSeconds = 300,
  } = params;

  const { startMs: dayStartMs, endMs: dayEndMs } = getDayLocalBounds(dateStr);
  const catById = new Map(categories.map((c) => [c.id, c]));
  const sleepCat = categories.find((c) => c.system_key === 'sleep');
  const downtimeCat = categories.find((c) => c.system_key === 'downtime');
  const habitById = new Map(habits.map((h) => [h.id, h]));

  const allBlocks: ProjectedTimelineBlock[] = [];

  // 1. Standalone Timeline Entries (activities & explicit downtime)
  for (const e of entries) {
    const cat =
      (e.category_id && catById.get(e.category_id)) ||
      (e.entry_kind === 'downtime' ? downtimeCat : undefined);
    const origStartMs = new Date(e.started_at).getTime();
    const origEndMs = new Date(e.ended_at).getTime();
    const clipped = clipSegmentsToDay(e.started_at, e.ended_at, e.active_segments, dayStartMs, dayEndMs);

    clipped.forEach((seg, idx) => {
      allBlocks.push({
        blockId: `tl:${e.id}:${idx}`,
        source: 'timeline',
        sourceId: e.id,
        title: e.title || (e.entry_kind === 'downtime' ? 'Downtime' : cat?.name || 'Activity'),
        categoryId: e.category_id,
        categoryName: e.entry_kind === 'downtime' ? 'Downtime' : cat?.name || 'Other',
        categorySystemKey: e.entry_kind === 'downtime' ? 'downtime' : cat?.system_key || null,
        colorToken: e.entry_kind === 'downtime' ? 'muted' : cat?.color_token || 'accent',
        entryKind: e.entry_kind,
        layer: e.layer,
        recordingMethod: e.recording_method,
        originalStartedAt: e.started_at,
        originalEndedAt: e.ended_at,
        displayStartMs: seg.startMs,
        displayEndMs: seg.endMs,
        durationSeconds: Math.round((seg.endMs - seg.startMs) / 1000),
        continuedFromPrevDay: idx === 0 && origStartMs < dayStartMs,
        continuesToNextDay: idx === clipped.length - 1 && origEndMs > dayEndMs,
        isSegmentOfPausedSession: seg.isSeg,
        notes: e.notes,
      });
    });
  }

  // 2. Sleep Tracking Sessions (strictly bidirectional single source of truth)
  for (const s of sleepSessions) {
    const origStartMs = new Date(s.started_at).getTime();
    const origEndMs = new Date(s.ended_at).getTime();
    const clipped = clipSegmentsToDay(s.started_at, s.ended_at, null, dayStartMs, dayEndMs);
    const isNight = formatDateKey(new Date(s.started_at)) !== formatDateKey(new Date(s.ended_at)) || s.duration_seconds >= 4 * 3600;

    clipped.forEach((seg, idx) => {
      allBlocks.push({
        blockId: `sleep:${s.id}:${idx}`,
        source: 'sleep',
        sourceId: s.id,
        title: isNight ? 'Night Sleep' : 'Nap',
        categoryId: sleepCat?.id || null,
        categoryName: 'Sleep',
        categorySystemKey: 'sleep',
        colorToken: sleepCat?.color_token || 'info',
        entryKind: 'activity',
        layer: 'primary',
        recordingMethod: s.source,
        originalStartedAt: s.started_at,
        originalEndedAt: s.ended_at,
        displayStartMs: seg.startMs,
        displayEndMs: seg.endMs,
        durationSeconds: Math.round((seg.endMs - seg.startMs) / 1000),
        continuedFromPrevDay: idx === 0 && origStartMs < dayStartMs,
        continuesToNextDay: idx === clipped.length - 1 && origEndMs > dayEndMs,
        isSegmentOfPausedSession: false,
        notes: s.notes,
        sleepQuality: s.quality_rating,
      });
    });
  }

  // 3. Hitlist Sessions (projected onto Timeline with pause segments & unplaced support)
  const unplacedHitlistSessions: Array<{ session: HabitSession; habitName: string; categoryName: string }> = [];
  for (const hs of habitSessions) {
    const habit = habitById.get(hs.habit_id);
    const mappedCat = resolveCategoryForHabit(habit, categories);
    if (hs.is_unplaced) {
      if (hs.date === dateStr) {
        unplacedHitlistSessions.push({
          session: hs,
          habitName: habit?.name || 'Habit Session',
          categoryName: mappedCat?.name || 'Personal',
        });
      }
      continue;
    }

    const origStartMs = new Date(hs.started_at).getTime();
    const origEndMs = new Date(hs.ended_at).getTime();
    const clipped = clipSegmentsToDay(hs.started_at, hs.ended_at, hs.active_segments, dayStartMs, dayEndMs);

    clipped.forEach((seg, idx) => {
      allBlocks.push({
        blockId: `hitlist:${hs.id}:${idx}`,
        source: 'hitlist',
        sourceId: hs.id,
        title: habit?.name || 'Hitlist Session',
        categoryId: mappedCat?.id || null,
        categoryName: mappedCat?.name || 'Personal',
        categorySystemKey: mappedCat?.system_key || 'personal',
        colorToken: mappedCat?.color_token || 'accent',
        entryKind: 'activity',
        layer: 'primary',
        recordingMethod: 'hitlist',
        originalStartedAt: hs.started_at,
        originalEndedAt: hs.ended_at,
        displayStartMs: seg.startMs,
        displayEndMs: seg.endMs,
        durationSeconds: Math.round((seg.endMs - seg.startMs) / 1000),
        continuedFromPrevDay: idx === 0 && origStartMs < dayStartMs,
        continuesToNextDay: idx === clipped.length - 1 && origEndMs > dayEndMs,
        isSegmentOfPausedSession: seg.isSeg,
        notes: hs.note || null,
        habitId: hs.habit_id,
      });
    });
  }

  const primaryBlocks = allBlocks
    .filter((b) => b.layer === 'primary')
    .sort((a, b) => a.displayStartMs - b.displayStartMs);
  const backgroundBlocks = allBlocks
    .filter((b) => b.layer === 'background')
    .sort((a, b) => a.displayStartMs - b.displayStartMs);

  // Merge Primary intervals to guarantee strict local-day ledger math (DST-safe: 23h/24h/25h)
  const dayLengthSeconds = Math.max(1, Math.round((dayEndMs - dayStartMs) / 1000));
  const mergedPrimary = mergeIntervals(primaryBlocks.map((b) => [b.displayStartMs, b.displayEndMs]));
  const primaryOccupiedSeconds = Math.round(
    mergedPrimary.reduce((sum, [s, e]) => sum + (e - s), 0) / 1000
  );
  const unknownSeconds = Math.max(0, dayLengthSeconds - primaryOccupiedSeconds);

  // Compute open Unknown gaps
  const gaps: TimelineGap[] = [];
  let cursor = dayStartMs;
  for (const [s, e] of mergedPrimary) {
    if (s - cursor >= minGapSeconds * 1000) {
      gaps.push({
        startMs: cursor,
        endMs: s,
        durationSeconds: Math.round((s - cursor) / 1000),
      });
    }
    cursor = Math.max(cursor, e);
  }
  if (dayEndMs - cursor >= minGapSeconds * 1000) {
    gaps.push({
      startMs: cursor,
      endMs: dayEndMs,
      durationSeconds: Math.round((dayEndMs - cursor) / 1000),
    });
  }

  // Category & Classification totals (dedicated Primary vs concurrent Background)
  const catTotals = new Map<
    string,
    { key: string; name: string; colorToken: string; dedicatedSeconds: number; concurrentSeconds: number }
  >();
  let recordedActivityPrimarySeconds = 0;
  let downtimePrimarySeconds = 0;
  let sleepClockSeconds = 0;
  let hitlistClockSeconds = 0;
  let backgroundConcurrentSeconds = 0;

  for (const b of primaryBlocks) {
    if (b.entryKind === 'downtime') {
      downtimePrimarySeconds += b.durationSeconds;
    } else {
      recordedActivityPrimarySeconds += b.durationSeconds;
    }
    if (b.source === 'sleep') sleepClockSeconds += b.durationSeconds;
    if (b.source === 'hitlist') hitlistClockSeconds += b.durationSeconds;

    const k = b.categoryName;
    if (!catTotals.has(k)) {
      catTotals.set(k, {
        key: k,
        name: b.categoryName,
        colorToken: b.colorToken,
        dedicatedSeconds: 0,
        concurrentSeconds: 0,
      });
    }
    catTotals.get(k)!.dedicatedSeconds += b.durationSeconds;
  }

  for (const b of backgroundBlocks) {
    backgroundConcurrentSeconds += b.durationSeconds;
    const k = b.categoryName;
    if (!catTotals.has(k)) {
      catTotals.set(k, {
        key: k,
        name: b.categoryName,
        colorToken: b.colorToken,
        dedicatedSeconds: 0,
        concurrentSeconds: 0,
      });
    }
    catTotals.get(k)!.concurrentSeconds += b.durationSeconds;
  }

  const categoryBreakdown = Array.from(catTotals.values()).sort(
    (a, b) => b.dedicatedSeconds + b.concurrentSeconds - (a.dedicatedSeconds + a.concurrentSeconds)
  );

  return {
    dateStr,
    primaryBlocks,
    backgroundBlocks,
    gaps,
    unplacedHitlistSessions,
    totals: {
      recordedActivityPrimarySeconds,
      downtimePrimarySeconds,
      unknownSeconds,
      backgroundConcurrentSeconds,
      sleepClockSeconds,
      hitlistClockSeconds,
      primaryOccupiedSeconds,
      categoryBreakdown,
    },
  };
}

// ─────────────────────────────────────────────────────────────
// Range Loaders (for Daily View & Weekly/Monthly Analytics)
// ─────────────────────────────────────────────────────────────

export async function fetchTimelineDayData(userId: string, dateStr: string): Promise<{
  entries: TimelineEntry[];
  sleepSessions: SleepSession[];
  habitSessions: HabitSession[];
  habits: Habit[];
  categories: TimelineCategory[];
  presets: TimelinePreset[];
}> {
  const { start, end } = getDayLocalBounds(dateStr);
  return fetchTimelineRangeData(userId, start.toISOString(), end.toISOString(), dateStr, dateStr);
}

export async function fetchTimelineRangeData(
  userId: string,
  windowStartIso: string,
  windowEndIso: string,
  startDateStr: string,
  endDateStr: string
): Promise<{
  entries: TimelineEntry[];
  sleepSessions: SleepSession[];
  habitSessions: HabitSession[];
  habits: Habit[];
  categories: TimelineCategory[];
  presets: TimelinePreset[];
}> {
  if (!userId) {
    return { entries: [], sleepSessions: [], habitSessions: [], habits: [], categories: [], presets: [] };
  }

  const [entriesRes, sleepSessions, habitSessionsRes, habitsRes, categories, presets] = await Promise.all([
    supabase
      .from('timeline_entries')
      .select('*')
      .eq('user_id', userId)
      .lt('started_at', windowEndIso)
      .gt('ended_at', windowStartIso)
      .order('started_at', { ascending: true }),
    fetchSleepSessionsOverlappingWindow(userId, windowStartIso, windowEndIso),
    supabase
      .from('habit_sessions')
      .select('*')
      .eq('user_id', userId)
      .or(
        `and(started_at.lt.${windowEndIso},ended_at.gt.${windowStartIso}),and(is_unplaced.eq.true,date.gte.${startDateStr},date.lte.${endDateStr})`
      )
      .order('started_at', { ascending: true }),
    supabase.from('habits').select('*').eq('user_id', userId),
    ensureAndFetchCategories(userId),
    fetchTimelinePresets(userId),
  ]);

  return {
    entries: (entriesRes.data || []) as TimelineEntry[],
    sleepSessions,
    habitSessions: (habitSessionsRes.data || []) as HabitSession[],
    habits: (habitsRes.data || []) as Habit[],
    categories,
    presets,
  };
}

// ─────────────────────────────────────────────────────────────
// Entry Creation, Update, Delete (with Bidirectional Sleep Rule)
// ─────────────────────────────────────────────────────────────

export interface CreateTimelineEntryInput {
  category_id: string | null;
  category_system_key?: string | null;
  preset_id?: string | null;
  title: string;
  entry_kind: TimelineEntryKind;
  layer: TimelineLayer;
  recording_method: TimelineRecordingMethod;
  started_at: string;
  ended_at: string;
  duration_seconds?: number;
  active_segments?: ActiveTimeSegment[] | null;
  target_countdown_seconds?: number | null;
  notes?: string | null;
}

export async function createTimelineRecord(
  userId: string,
  input: CreateTimelineEntryInput
): Promise<{ kind: 'sleep'; record: SleepSession } | { kind: 'timeline'; record: TimelineEntry }> {
  const startMs = new Date(input.started_at).getTime();
  const endMs = new Date(input.ended_at).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new Error('End time must be after start time.');
  }

  // Bidirectional Sleep Rule: anything saved under Sleep creates a real sleep_sessions row
  if (input.category_system_key === 'sleep') {
    const sleep = await createSleepSession(userId, {
      started_at: input.started_at,
      ended_at: input.ended_at,
      quality_rating: null,
      notes: input.notes || null,
      source: 'timeline',
    });
    return { kind: 'sleep', record: sleep };
  }

  const computedDuration =
    input.duration_seconds && input.duration_seconds > 0
      ? Math.round(input.duration_seconds)
      : Math.max(60, Math.round((endMs - startMs) / 1000));

  const { data, error } = await supabase
    .from('timeline_entries')
    .insert({
      user_id: userId,
      category_id: input.category_id,
      preset_id: input.preset_id || null,
      title: input.title.trim() || (input.entry_kind === 'downtime' ? 'Downtime' : 'Activity'),
      entry_kind: input.entry_kind,
      layer: input.layer,
      recording_method: input.recording_method,
      started_at: input.started_at,
      ended_at: input.ended_at,
      duration_seconds: computedDuration,
      active_segments: input.active_segments || null,
      target_countdown_seconds: input.target_countdown_seconds ?? null,
      notes: input.notes?.trim() || null,
    })
    .select('*')
    .single();

  if (error) throw new Error(error.message || 'Could not save activity.');
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId });
  return { kind: 'timeline', record: data as TimelineEntry };
}

export async function updateTimelineBlock(
  userId: string,
  block: ProjectedTimelineBlock,
  patch: {
    title: string;
    category_id: string | null;
    category_system_key: string | null;
    entry_kind: TimelineEntryKind;
    layer: TimelineLayer;
    started_at: string;
    ended_at: string;
    notes: string | null;
    convertHitlistToStandalone?: boolean;
  }
): Promise<void> {
  const startMs = new Date(patch.started_at).getTime();
  const endMs = new Date(patch.ended_at).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new Error('End time must be after start time.');
  }
  const duration_seconds = Math.max(60, Math.round((endMs - startMs) / 1000));

  if (block.source === 'sleep') {
    await updateSleepSession(userId, block.sourceId, {
      started_at: patch.started_at,
      ended_at: patch.ended_at,
      notes: patch.notes,
    });
    return;
  }

  if (block.source === 'hitlist') {
    if (patch.convertHitlistToStandalone) {
      // Unlink: delete from habit_sessions (recalculates habit_logs) and insert standalone timeline_entries
      await deleteHitlistSessionFromTimeline(userId, block.sourceId, block.habitId);
      await createTimelineRecord(userId, {
        category_id: patch.category_id,
        category_system_key: patch.category_system_key,
        title: patch.title,
        entry_kind: patch.entry_kind,
        layer: patch.layer,
        recording_method: 'converted_from_hitlist',
        started_at: patch.started_at,
        ended_at: patch.ended_at,
        duration_seconds,
        notes: patch.notes,
      });
      return;
    }

    const { error } = await supabase
      .from('habit_sessions')
      .update({
        started_at: patch.started_at,
        ended_at: patch.ended_at,
        duration_seconds,
        note: patch.notes?.trim() || null,
        active_segments: null,
      })
      .eq('id', block.sourceId)
      .eq('user_id', userId);
    if (error) throw new Error(error.message || 'Could not update Hitlist session.');

    if (block.habitId) {
      await recalculateHabitLogFromSessions(userId, block.habitId, formatDateKey(new Date(patch.started_at)));
    }
    dispatchSyncEvent(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, { userId });
    dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId });
    return;
  }

  // Standalone timeline_entries row
  if (patch.category_system_key === 'sleep') {
    // Reclassified into Sleep -> migrate cleanly to sleep_sessions
    await supabase.from('timeline_entries').delete().eq('id', block.sourceId).eq('user_id', userId);
    await createSleepSession(userId, {
      started_at: patch.started_at,
      ended_at: patch.ended_at,
      quality_rating: null,
      notes: patch.notes,
      source: 'timeline',
    });
    return;
  }

  const { error } = await supabase
    .from('timeline_entries')
    .update({
      title: patch.title.trim() || (patch.entry_kind === 'downtime' ? 'Downtime' : 'Activity'),
      category_id: patch.category_id,
      entry_kind: patch.entry_kind,
      layer: patch.layer,
      started_at: patch.started_at,
      ended_at: patch.ended_at,
      duration_seconds,
      active_segments: null,
      notes: patch.notes?.trim() || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', block.sourceId)
    .eq('user_id', userId);
  if (error) throw new Error(error.message || 'Could not update timeline entry.');
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId });
}

async function recalculateHabitLogFromSessions(userId: string, habitId: string, dateStr: string): Promise<void> {
  const { data: sessions } = await supabase
    .from('habit_sessions')
    .select('duration_seconds')
    .eq('user_id', userId)
    .eq('habit_id', habitId)
    .eq('date', dateStr);

  const totalSec = (sessions || []).reduce((sum, s: any) => sum + (Number(s.duration_seconds) || 0), 0);
  const { data: habit } = await supabase
    .from('habits')
    .select('target_duration_seconds')
    .eq('id', habitId)
    .eq('user_id', userId)
    .maybeSingle();

  const targetSec = Number(habit?.target_duration_seconds) || 0;
  const isCompleted = targetSec > 0 ? totalSec >= targetSec : totalSec > 0;

  await supabase
    .from('habit_logs')
    .update({
      actual_duration_seconds: totalSec,
      is_completed: isCompleted,
      completed_at: isCompleted ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('habit_id', habitId)
    .eq('date', dateStr);

  dispatchSyncEvent(REALTIME_EVENTS.HABIT_LOGS_UPDATED, { userId });
}

export async function deleteHitlistSessionFromTimeline(
  userId: string,
  sessionId: string,
  habitId?: string
): Promise<void> {
  const { data: row } = await supabase
    .from('habit_sessions')
    .select('habit_id,date')
    .eq('id', sessionId)
    .eq('user_id', userId)
    .maybeSingle();

  const { error } = await supabase
    .from('habit_sessions')
    .delete()
    .eq('id', sessionId)
    .eq('user_id', userId);
  if (error) throw new Error(error.message || 'Could not delete Hitlist session.');

  const hId = habitId || row?.habit_id;
  if (hId && row?.date) {
    await recalculateHabitLogFromSessions(userId, hId, String(row.date));
  }
  dispatchSyncEvent(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, { userId });
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId });
}

export async function deleteTimelineBlock(userId: string, block: ProjectedTimelineBlock): Promise<void> {
  if (block.source === 'sleep') {
    await deleteSleepSession(userId, block.sourceId);
    return;
  }
  if (block.source === 'hitlist') {
    await deleteHitlistSessionFromTimeline(userId, block.sourceId, block.habitId);
    return;
  }
  const { error } = await supabase
    .from('timeline_entries')
    .delete()
    .eq('id', block.sourceId)
    .eq('user_id', userId);
  if (error) throw new Error(error.message || 'Could not delete entry.');
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId });
}

// ─────────────────────────────────────────────────────────────
// Active Live Timers (Method A / Method C Countdown / Method D Quick Stopwatch)
// ─────────────────────────────────────────────────────────────

export async function fetchActiveTimelineSessions(userId: string): Promise<ActiveTimelineSession[]> {
  if (!userId) return [];
  const { data, error } = await supabase
    .from('active_timeline_sessions')
    .select('*')
    .eq('user_id', userId)
    .order('started_at', { ascending: false });
  if (error) {
    console.warn('Error fetching active timeline sessions:', error);
    return [];
  }
  return (data || []) as ActiveTimelineSession[];
}

export function getActiveSessionElapsedSeconds(session: ActiveTimelineSession, nowMs: number = Date.now()): number {
  let elapsed = Number(session.accumulated_seconds) || 0;
  if (session.status === 'RUNNING' && session.last_resumed_at) {
    const resumedMs = new Date(session.last_resumed_at).getTime();
    if (Number.isFinite(resumedMs) && nowMs > resumedMs) {
      elapsed += Math.floor((nowMs - resumedMs) / 1000);
    }
  }
  return Math.max(0, elapsed);
}

export async function startActiveTimelineSession(
  userId: string,
  input: {
    category_id: string | null;
    preset_id?: string | null;
    title: string | null;
    entry_kind: TimelineEntryKind;
    layer: TimelineLayer;
    recording_method: 'activity_timer' | 'stopwatch' | 'countdown';
    target_countdown_seconds?: number | null;
    autoStopExistingPrimary?: boolean;
  }
): Promise<{ started: ActiveTimelineSession; autoStoppedTitle: string | null }> {
  let autoStoppedTitle: string | null = null;
  const nowIso = new Date().toISOString();

  // Default single primary live timer handoff
  if (input.layer === 'primary' && input.autoStopExistingPrimary !== false) {
    const active = await fetchActiveTimelineSessions(userId);
    const existingPrimary = active.find((a) => a.layer === 'primary');
    if (existingPrimary) {
      autoStoppedTitle = existingPrimary.title || 'Previous activity';
      const elapsed = getActiveSessionElapsedSeconds(existingPrimary);
      if (elapsed >= 30) {
        // Guard overdue countdowns against logging hours of accidental overrun during auto-handoff
        let safeEndIso = nowIso;
        if (
          existingPrimary.recording_method === 'countdown' &&
          existingPrimary.target_countdown_seconds &&
          elapsed > existingPrimary.target_countdown_seconds
        ) {
          const plannedEndMs =
            new Date(existingPrimary.started_at).getTime() +
            existingPrimary.target_countdown_seconds * 1000;
          if (plannedEndMs < Date.now()) {
            safeEndIso = new Date(plannedEndMs).toISOString();
          }
        }
        await stopActiveTimelineSession(userId, existingPrimary, {
          endedAtIso: safeEndIso,
          title: existingPrimary.title || 'Quick Activity',
          category_id: existingPrimary.category_id,
          category_system_key: null,
          entry_kind: existingPrimary.entry_kind,
          layer: existingPrimary.layer,
          notes: existingPrimary.notes,
        });
      } else {
        await discardActiveTimelineSession(userId, existingPrimary.id);
      }
    }
  }

  const { data, error } = await supabase
    .from('active_timeline_sessions')
    .insert({
      user_id: userId,
      category_id: input.category_id,
      preset_id: input.preset_id || null,
      title: input.title,
      entry_kind: input.entry_kind,
      layer: input.layer,
      recording_method: input.recording_method,
      status: 'RUNNING',
      started_at: nowIso,
      last_resumed_at: nowIso,
      accumulated_seconds: 0,
      active_segments: [],
      target_countdown_seconds: input.target_countdown_seconds ?? null,
    })
    .select('*')
    .single();

  if (error) throw new Error(error.message || 'Could not start timer.');
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId });
  return { started: data as ActiveTimelineSession, autoStoppedTitle };
}

export async function pauseActiveTimelineSession(
  userId: string,
  session: ActiveTimelineSession
): Promise<ActiveTimelineSession> {
  if (session.status === 'PAUSED') return session;
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const chunkStart = session.last_resumed_at || session.started_at;
  const chunkSec = Math.max(0, Math.floor((nowMs - new Date(chunkStart).getTime()) / 1000));
  const nextSegments: ActiveTimeSegment[] = [
    ...(Array.isArray(session.active_segments) ? session.active_segments : []),
    ...(chunkSec > 0 ? [{ started_at: chunkStart, ended_at: nowIso }] : []),
  ];

  const { data, error } = await supabase
    .from('active_timeline_sessions')
    .update({
      status: 'PAUSED',
      accumulated_seconds: (session.accumulated_seconds || 0) + chunkSec,
      last_resumed_at: null,
      active_segments: nextSegments,
      updated_at: nowIso,
    })
    .eq('id', session.id)
    .eq('user_id', userId)
    .select('*')
    .single();

  if (error) throw new Error(error.message || 'Could not pause timer.');
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId });
  return data as ActiveTimelineSession;
}

export async function resumeActiveTimelineSession(
  userId: string,
  session: ActiveTimelineSession
): Promise<ActiveTimelineSession> {
  if (session.status === 'RUNNING') return session;
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('active_timeline_sessions')
    .update({
      status: 'RUNNING',
      last_resumed_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', session.id)
    .eq('user_id', userId)
    .select('*')
    .single();

  if (error) throw new Error(error.message || 'Could not resume timer.');
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId });
  return data as ActiveTimelineSession;
}

export async function stopActiveTimelineSession(
  userId: string,
  session: ActiveTimelineSession,
  finalize: {
    endedAtIso: string;
    title: string;
    category_id: string | null;
    category_system_key: string | null;
    entry_kind: TimelineEntryKind;
    layer: TimelineLayer;
    notes?: string | null;
  }
): Promise<void> {
  const endMs = new Date(finalize.endedAtIso).getTime();
  const segs: ActiveTimeSegment[] = [...(Array.isArray(session.active_segments) ? session.active_segments : [])];
  let totalSec = session.accumulated_seconds || 0;

  if (session.status === 'RUNNING' && session.last_resumed_at) {
    const rMs = new Date(session.last_resumed_at).getTime();
    if (endMs > rMs) {
      segs.push({ started_at: session.last_resumed_at, ended_at: finalize.endedAtIso });
      totalSec += Math.round((endMs - rMs) / 1000);
    }
  }

  // Clamp if user trimmed end time earlier than last segment
  const finalSegments = segs
    .filter((s) => new Date(s.started_at).getTime() < endMs)
    .map((s) => ({
      started_at: s.started_at,
      ended_at: new Date(s.ended_at).getTime() > endMs ? finalize.endedAtIso : s.ended_at,
    }));

  const finalDuration =
    finalSegments.length > 0
      ? Math.max(
          60,
          Math.round(
            finalSegments.reduce(
              (sum, s) => sum + (new Date(s.ended_at).getTime() - new Date(s.started_at).getTime()) / 1000,
              0
            )
          )
        )
      : Math.max(60, totalSec);

  const safeStartIso =
    finalSegments[0]?.started_at ||
    (new Date(session.started_at).getTime() < endMs
      ? session.started_at
      : new Date(endMs - finalDuration * 1000).toISOString());

  await createTimelineRecord(userId, {
    category_id: finalize.category_id,
    category_system_key: finalize.category_system_key,
    preset_id: session.preset_id,
    title: finalize.title,
    entry_kind: finalize.entry_kind,
    layer: finalize.layer,
    recording_method: session.recording_method,
    started_at: safeStartIso,
    ended_at: finalize.endedAtIso,
    duration_seconds: finalDuration,
    active_segments: finalSegments.length > 0 ? finalSegments : null,
    target_countdown_seconds: session.target_countdown_seconds,
    notes: finalize.notes || session.notes,
  });

  await discardActiveTimelineSession(userId, session.id);
}

export async function discardActiveTimelineSession(userId: string, sessionId: string): Promise<void> {
  await supabase.from('active_timeline_sessions').delete().eq('id', sessionId).eq('user_id', userId);
  dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { userId });
}
