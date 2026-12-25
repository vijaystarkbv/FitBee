import { supabase } from './supabaseClient';
import {
  MealEntry,
  NutritionLog,
  NutritionLoggingStatus,
  ParsedFoodItem,
  PinnedMeal,
} from '../types/database.types';
import { getTodayDateString } from '../utils/formatters';
import { dispatchSyncEvent, REALTIME_EVENTS } from './realtimeService';

export function normalizeMealKey(rawText: string): string {
  return String(rawText || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function sanitizeFoods(parsedFoods: ParsedFoodItem[]): ParsedFoodItem[] {
  return (parsedFoods || []).map((f) => ({
    name: String(f.name || 'Food Item'),
    quantity: String(f.quantity || '1 serving'),
    calories: Math.max(0, Math.round(Number(f.calories) || 0)),
    protein: Math.max(0, Math.round(Number(f.protein) || 0)),
    carbs: Math.max(0, Math.round(Number(f.carbs) || 0)),
    fat: Math.max(0, Math.round(Number(f.fat) || 0)),
  }));
}

function sanitizeTotals(totals: { calories: number; protein: number; carbs: number; fat: number }) {
  return {
    calories: Math.max(0, Math.round(Number(totals.calories) || 0)),
    protein: Math.max(0, Math.round(Number(totals.protein) || 0)),
    carbs: Math.max(0, Math.round(Number(totals.carbs) || 0)),
    fat: Math.max(0, Math.round(Number(totals.fat) || 0)),
  };
}

/**
 * Authoritatively re-sums meal_entries into nutrition_logs for a given date via Postgres RPC.
 */
export async function syncNutritionLogTotals(
  dateStr: string,
  statusHint?: NutritionLoggingStatus | null
): Promise<NutritionLog> {
  const { data, error } = await supabase.rpc('sync_nutrition_log_totals', {
    p_date: dateStr,
    p_status_hint: statusHint || null,
  });

  if (error || !data) {
    console.error('Error syncing nutrition log totals via RPC:', error);
    throw error || new Error('Failed to sync nutrition log totals.');
  }

  return data as NutritionLog;
}

/**
 * Fetches a single date's nutrition log (nullable when never created) and its meal entries.
 */
export async function fetchNutritionDayBundle(
  userId: string,
  dateStr: string
): Promise<{ log: NutritionLog | null; meals: MealEntry[] }> {
  if (!userId) return { log: null, meals: [] };
  const { data: log, error } = await supabase
    .from('nutrition_logs')
    .select('*')
    .eq('user_id', userId)
    .eq('date', dateStr)
    .maybeSingle();

  if (error) {
    console.error('Error fetching nutrition log for date:', dateStr, error);
    return { log: null, meals: [] };
  }
  if (!log) return { log: null, meals: [] };

  const meals = await getTodayMeals(log.id);
  return { log: log as NutritionLog, meals };
}

/**
 * Fetches lightweight daily logging statuses & calorie totals for a calendar month
 * so the Log Meals themed date picker shows accurate Botanical/Forest status dots.
 */
export async function fetchMonthNutritionCalendarSummary(
  userId: string,
  year: number,
  month: number
): Promise<Record<string, { calories: number; status: NutritionLoggingStatus }>> {
  if (!userId) return {};
  const pad = (n: number) => String(n).padStart(2, '0');
  const lastDay = new Date(year, month + 1, 0).getDate();
  const startStr = `${year}-${pad(month + 1)}-01`;
  const endStr = `${year}-${pad(month + 1)}-${pad(lastDay)}`;

  const { data, error } = await supabase
    .from('nutrition_logs')
    .select('date, total_calories, logging_status')
    .eq('user_id', userId)
    .gte('date', startStr)
    .lte('date', endStr);

  if (error || !data) return {};

  const out: Record<string, { calories: number; status: NutritionLoggingStatus }> = {};
  for (const row of data as Array<{
    date: string;
    total_calories: number | null;
    logging_status: NutritionLoggingStatus | null;
  }>) {
    const cal = Number(row.total_calories) || 0;
    const rawStatus = row.logging_status || (cal > 0 ? 'logged' : 'unlogged');
    out[row.date] = { calories: cal, status: rawStatus };
  }
  return out;
}

/**
 * Gets or creates today's (or target date's) nutrition log row for the user.
 * Concurrency-safe: handles parallel invocations without unique constraint conflicts.
 */
export async function getOrCreateTodayNutritionLog(
  userId: string,
  targetDateStr?: string
): Promise<NutritionLog> {
  const targetDate = targetDateStr || getTodayDateString();

  // 1. Check existing record
  const { data: existing, error: selectErr } = await supabase
    .from('nutrition_logs')
    .select('*')
    .eq('user_id', userId)
    .eq('date', targetDate)
    .maybeSingle();

  if (existing) return existing;

  // 2. Concurrency-safe insert / upsert on conflict (user_id, date)
  const { data: created, error: insertErr } = await supabase
    .from('nutrition_logs')
    .upsert(
      {
        user_id: userId,
        date: targetDate,
        total_calories: 0,
        total_protein: 0,
        total_carbs: 0,
        total_fat: 0,
      },
      { onConflict: 'user_id,date', ignoreDuplicates: true }
    )
    .select('*')
    .maybeSingle();

  if (created) return created;

  // 3. Fallback: if ignoreDuplicates suppressed insertion because another concurrent request
  // created it in the exact same millisecond, fetch that created row
  const { data: fallback, error: fallbackErr } = await supabase
    .from('nutrition_logs')
    .select('*')
    .eq('user_id', userId)
    .eq('date', targetDate)
    .single();

  if (fallback) return fallback;
  if (fallbackErr) throw fallbackErr;
  if (insertErr) throw insertErr;
  if (selectErr) throw selectErr;
  throw new Error(`Failed to get or create nutrition log for user ${userId} on ${targetDate}`);
}

/**
 * Saves a new meal entry and authoritatively updates the daily nutrition log aggregates
 * via Postgres RPC so totals and logging_status never drift.
 */
export async function saveMealEntry(
  nutritionLogId: string,
  rawText: string,
  parsedFoods: ParsedFoodItem[],
  totals: { calories: number; protein: number; carbs: number; fat: number },
  userId?: string,
  dateStr?: string
): Promise<MealEntry> {
  let resolvedUserId = userId;
  if (!resolvedUserId) {
    try {
      const { data: authData } = await supabase.auth.getUser();
      resolvedUserId = authData?.user?.id;
    } catch (_) {}
  }

  const safeTotals = sanitizeTotals(totals);
  const safeFoods = sanitizeFoods(parsedFoods);

  const insertPayload: Record<string, any> = {
    nutrition_log_id: nutritionLogId,
    raw_text: rawText.trim() || 'Custom Logged Meal',
    calories: safeTotals.calories,
    protein: safeTotals.protein,
    carbs: safeTotals.carbs,
    fat: safeTotals.fat,
    parsed_breakdown: safeFoods,
  };
  if (resolvedUserId) {
    insertPayload.user_id = resolvedUserId;
  }

  const { data: meal, error } = await supabase
    .from('meal_entries')
    .insert(insertPayload)
    .select('*')
    .single();

  if (error) {
    console.error('Error inserting meal_entry:', error);
    throw error;
  }

  let resolvedDate = dateStr;
  if (!resolvedDate) {
    const { data: parentLog } = await supabase
      .from('nutrition_logs')
      .select('date')
      .eq('id', nutritionLogId)
      .maybeSingle();
    resolvedDate = parentLog?.date;
  }

  if (resolvedDate) {
    await syncNutritionLogTotals(resolvedDate, null);
  }

  dispatchSyncEvent(REALTIME_EVENTS.NUTRITION_UPDATED, {
    userId: resolvedUserId,
    date: resolvedDate,
    action: 'save',
  });
  return meal as MealEntry;
}

/**
 * Updates an existing meal entry (title, foods, totals) and authoritatively re-sums that day.
 */
export async function updateMealEntry(
  mealId: string,
  dateStr: string,
  updates: {
    raw_text: string;
    parsed_breakdown: ParsedFoodItem[];
    totals: { calories: number; protein: number; carbs: number; fat: number };
  }
): Promise<{ meal: MealEntry; log: NutritionLog }> {
  const safeTotals = sanitizeTotals(updates.totals);
  const safeFoods = sanitizeFoods(updates.parsed_breakdown);

  const { data: meal, error } = await supabase
    .from('meal_entries')
    .update({
      raw_text: updates.raw_text.trim() || 'Logged Meal',
      calories: safeTotals.calories,
      protein: safeTotals.protein,
      carbs: safeTotals.carbs,
      fat: safeTotals.fat,
      parsed_breakdown: safeFoods,
    })
    .eq('id', mealId)
    .select('*')
    .single();

  if (error || !meal) {
    console.error('Error updating meal_entry:', error);
    throw error || new Error('Failed to update meal entry.');
  }

  const log = await syncNutritionLogTotals(dateStr, null);
  dispatchSyncEvent(REALTIME_EVENTS.NUTRITION_UPDATED, {
    date: dateStr,
    action: 'update',
    mealId,
  });
  return { meal: meal as MealEntry, log };
}

/**
 * Deletes a meal entry and authoritatively re-sums that day
 * (auto-resets logging_status to 'unlogged' when the last meal is deleted).
 */
export async function deleteMealEntry(
  mealId: string,
  dateStr: string
): Promise<NutritionLog> {
  const { error } = await supabase
    .from('meal_entries')
    .delete()
    .eq('id', mealId);

  if (error) {
    console.error('Error deleting meal_entry:', error);
    throw error;
  }

  const log = await syncNutritionLogTotals(dateStr, null);
  dispatchSyncEvent(REALTIME_EVENTS.NUTRITION_UPDATED, {
    date: dateStr,
    action: 'delete',
    mealId,
  });
  return log;
}

/**
 * Atomically moves a meal entry from its current date to targetDateStr and re-sums BOTH days.
 */
export async function moveMealEntryToDate(
  mealId: string,
  targetDateStr: string
): Promise<{
  meal: MealEntry;
  sourceLog: NutritionLog;
  targetLog: NutritionLog;
  previousTargetStatus: NutritionLoggingStatus;
}> {
  const { data, error } = await supabase.rpc('move_meal_entry_to_date', {
    p_meal_id: mealId,
    p_target_date: targetDateStr,
  });

  if (error || !data) {
    console.error('Error moving meal entry:', error);
    throw error || new Error('Failed to move meal to another date.');
  }

  const payload = data as {
    meal: MealEntry;
    source_log: NutritionLog;
    target_log: NutritionLog;
    previous_target_status: NutritionLoggingStatus;
  };

  dispatchSyncEvent(REALTIME_EVENTS.NUTRITION_UPDATED, {
    date: targetDateStr,
    sourceDate: payload.source_log?.date,
    action: 'move',
    mealId,
  });

  return {
    meal: payload.meal,
    sourceLog: payload.source_log,
    targetLog: payload.target_log,
    previousTargetStatus: payload.previous_target_status || 'unlogged',
  };
}

/**
 * Explicitly sets a day's meal logging status ('unlogged' | 'logged' | 'partial' | 'unable_to_log' | 'fasted')
 * without forcing fake 0 kcal days into nutrition averages.
 */
export async function setNutritionDayLoggingStatus(
  userId: string,
  dateStr: string,
  status: NutritionLoggingStatus
): Promise<NutritionLog> {
  const updated = await syncNutritionLogTotals(dateStr, status);
  dispatchSyncEvent(REALTIME_EVENTS.NUTRITION_UPDATED, { userId, date: dateStr, status });
  return updated;
}

/**
 * Fetches recent distinct meal entries for Quick Re-Log.
 */
export async function getRecentMealEntries(userId: string, limit = 6): Promise<MealEntry[]> {
  if (!userId) return [];
  try {
    const { data, error } = await supabase
      .from('meal_entries')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(Math.max(limit * 4, 24));

    if (error || !data) return [];

    const seen = new Set<string>();
    const distinct: MealEntry[] = [];
    for (const entry of data as MealEntry[]) {
      const key = normalizeMealKey(entry.raw_text);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      distinct.push(entry);
      if (distinct.length >= limit) break;
    }
    return distinct;
  } catch (err) {
    console.warn('Failed to load recent meal entries:', err);
    return [];
  }
}

/**
 * Fetches frequently eaten distinct meals (ranked by occurrence count across recent history).
 */
export async function getFrequentMealEntries(
  userId: string,
  limit = 6
): Promise<Array<{ entry: MealEntry; count: number; mealKey: string }>> {
  if (!userId) return [];
  try {
    const { data, error } = await supabase
      .from('meal_entries')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(200);

    if (error || !data) return [];

    const counts = new Map<string, { entry: MealEntry; count: number; mealKey: string }>();
    for (const entry of data as MealEntry[]) {
      const key = normalizeMealKey(entry.raw_text);
      if (!key) continue;
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, { entry, count: 1, mealKey: key });
      }
    }

    return Array.from(counts.values())
      .filter((x) => x.count >= 2)
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  } catch (err) {
    console.warn('Failed to load frequent meal entries:', err);
    return [];
  }
}

/**
 * Fetches user's synced pinned meal staples from Supabase.
 */
export async function getPinnedMeals(userId: string): Promise<PinnedMeal[]> {
  if (!userId) return [];
  const { data, error } = await supabase
    .from('pinned_meals')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) {
    console.warn('Error loading pinned meals:', error);
    return [];
  }
  return (data || []) as PinnedMeal[];
}

/**
 * Pins or unpins a meal staple in Supabase (synced across devices).
 */
export async function togglePinMeal(
  userId: string,
  meal: Pick<MealEntry, 'raw_text' | 'calories' | 'protein' | 'carbs' | 'fat' | 'parsed_breakdown'>,
  currentlyPinned: boolean
): Promise<boolean> {
  const mealKey = normalizeMealKey(meal.raw_text);
  if (!mealKey) return false;

  if (currentlyPinned) {
    const { error } = await supabase
      .from('pinned_meals')
      .delete()
      .eq('user_id', userId)
      .eq('meal_key', mealKey);
    if (error) throw error;
    dispatchSyncEvent(REALTIME_EVENTS.NUTRITION_UPDATED, { userId, action: 'unpin', mealKey });
    return false;
  }

  const safeTotals = sanitizeTotals(meal);
  const safeFoods = sanitizeFoods(meal.parsed_breakdown);
  const { error } = await supabase.from('pinned_meals').upsert(
    {
      user_id: userId,
      meal_key: mealKey,
      raw_text: meal.raw_text.trim(),
      calories: safeTotals.calories,
      protein: safeTotals.protein,
      carbs: safeTotals.carbs,
      fat: safeTotals.fat,
      parsed_breakdown: safeFoods,
    },
    { onConflict: 'user_id,meal_key' }
  );
  if (error) throw error;
  dispatchSyncEvent(REALTIME_EVENTS.NUTRITION_UPDATED, { userId, action: 'pin', mealKey });
  return true;
}

/**
 * Fetches all meal entries for a specific daily nutrition log
 */
export async function getTodayMeals(nutritionLogId: string): Promise<MealEntry[]> {
  const { data, error } = await supabase
    .from('meal_entries')
    .select('*')
    .eq('nutrition_log_id', nutritionLogId)
    .order('created_at', { ascending: true }); // Oldest top, newest bottom

  if (error) {
    console.error('Error fetching today meals:', error);
    return [];
  }

  return data || [];
}

/**
 * Recalculates single food item macros when user edits quantity (ratio math)
 */
export function recalculateFoodItemMacro(
  originalItem: ParsedFoodItem,
  newQuantityStr: string
): ParsedFoodItem {
  const oldNumMatch = originalItem.quantity.match(/[\d.]+/);
  const newNumMatch = newQuantityStr.match(/[\d.]+/);

  const baseCal = Number(originalItem.calories) || 0;
  const baseP = Number(originalItem.protein) || 0;
  const baseC = Number(originalItem.carbs) || 0;
  const baseF = Number(originalItem.fat) || 0;

  if (!oldNumMatch || !newNumMatch) {
    return {
      ...originalItem,
      quantity: newQuantityStr,
      calories: baseCal,
      protein: baseP,
      carbs: baseC,
      fat: baseF,
    };
  }

  const oldVal = parseFloat(oldNumMatch[0]);
  const newVal = parseFloat(newNumMatch[0]);

  if (isNaN(oldVal) || isNaN(newVal) || oldVal === 0) {
    return { ...originalItem, quantity: newQuantityStr };
  }

  const ratio = newVal / oldVal;

  return {
    ...originalItem,
    quantity: newQuantityStr,
    calories: Math.round(baseCal * ratio),
    protein: Math.round(baseP * ratio),
    carbs: Math.round(baseC * ratio),
    fat: Math.round(baseF * ratio),
  };
}
