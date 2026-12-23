import { supabase } from './supabaseClient';
import { NutritionLog, NutritionLoggingStatus, MealEntry, Profile, DailyWalkingLog } from '../types/database.types';
import { getActiveTargetForDateSync } from './nutritionTargetService';
import { fetchDailyWalkingLogsRange } from './walkingService';

export interface UserNutritionTargets {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

export type NutritionDayStatus = 'HIT_MOST' | 'PARTIAL' | 'MISSED' | 'NO_LOG' | 'PARTIAL_LOG' | 'UNABLE_TO_LOG' | 'FASTED';

export interface DayStatusDetails {
  status: NutritionDayStatus;
  label: string;
  color: string;
  bgTint: string;
  borderTint: string;
}

export interface DayMacroSummary {
  date: Date;
  dateStr: string; // YYYY-MM-DD
  dayLabel: string; // M, T, W, TH, F, S, SU
  fullDayName: string; // Monday, Tuesday...
  log: NutritionLog | null;
  statusDetails: DayStatusDetails;
}

export interface WeekSummary {
  weekIndex: number; // 1-based index in month
  label: string; // e.g. "Week 1: Sep 1 – Sep 6"
  startDate: Date;
  endDate: Date;
  days: DayMacroSummary[];
  hasLogs: boolean;
  loggedCount: number;
  avgCalories: number;
  avgProtein: number;
  avgCarbs: number;
  avgFat: number;
  calPercent: number;
  proteinPercent: number;
  carbsPercent: number;
  fatPercent: number;
}

export interface WeeklyAverages {
  hasLogs: boolean;
  loggedCount: number;
  avgCalories: number;
  avgProtein: number;
  avgCarbs: number;
  avgFat: number;
  calPercent: number;
  proteinPercent: number;
  carbsPercent: number;
  fatPercent: number;
}

export type AdherenceClassification = 'HIGH_ADHERENCE' | 'PARTIAL_ADHERENCE' | 'LOW_ADHERENCE' | 'INSUFFICIENT_DATA';

export interface WeeklyAdherenceSummary {
  weekIndex: number;
  weekLabel: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  daysLogged: number;
  daysInWeek: number;
  targetCalories: number;
  targetProtein: number;
  targetCarbs: number;
  targetFat: number;
  actualAvgCalories: number;
  actualAvgProtein: number;
  actualAvgCarbs: number;
  actualAvgFat: number;
  calorieAdherenceRatio: number;
  proteinAdherenceRatio: number;
  carbsAdherenceRatio: number;
  fatAdherenceRatio: number;
  adherencePercentStr: string;
  classification: AdherenceClassification;
}

const SHORT_DAY_LABELS = ['SU', 'M', 'T', 'W', 'TH', 'F', 'S'];
const FULL_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Formats a Date object to YYYY-MM-DD string
 */
export function formatDateKey(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Strict target resolution rule:
 * - If dateStr is provided and user has historical target versions, resolves target active on that date.
 * - If user has completed onboarding, ALWAYS use the values from profile.
 * - Only if onboarding was NOT completed, use preset onboarding defaults.
 */
export function getUserNutritionTargets(profile: Profile, dateStr?: string): UserNutritionTargets {
  if (profile?.id && dateStr) {
    const versioned = getActiveTargetForDateSync(profile.id, dateStr, profile);
    const hasProfileGoal = Number(profile.target_calories) > 0;
    if (versioned.versionId || hasProfileGoal) {
      return {
        calories: versioned.calories,
        protein: versioned.protein,
        carbs: versioned.carbs,
        fat: versioned.fat,
      };
    }
    if (profile.onboarding_completed) {
      return {
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
      };
    }
  }

  if (profile.onboarding_completed) {
    return {
      calories: Number(profile.target_calories) || 0,
      protein: Number(profile.target_protein) || 0,
      carbs: Number(profile.target_carbs) || 0,
      fat: Number(profile.target_fat) || 0,
    };
  }

  return {
    calories: Number(profile.target_calories) || 2500,
    protein: Number(profile.target_protein) || 140,
    carbs: Number(profile.target_carbs) || 320,
    fat: Number(profile.target_fat) || 65,
  };
}

/**
 * Calculates Monday 00:00:00 and Sunday 23:59:59 around referenceDate
 */
export function getWeekBoundaries(referenceDate: Date): { monday: Date; sunday: Date; days: Date[] } {
  const d = new Date(referenceDate);
  const dayOfWeek = d.getDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diffToMonday, 0, 0, 0, 0);
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 23, 59, 59, 999);

  const days: Date[] = [];
  for (let i = 0; i < 7; i++) {
    const dayDate = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    days.push(dayDate);
  }

  return { monday, sunday, days };
}

/**
 * Threshold for a day to qualify as Nutrition Targets completed for streak and consistency purposes.
 * Centralized constant as required by system design.
 */
export const NUTRITION_TARGET_COMPLETION_THRESHOLD = 85;

/**
 * Calculates deterministic proximity score (0-100%) for a single nutrient metric.
 * Uses target proximity rather than "more is always better":
 * - If intake <= target: score = round((actual / target) * 100)
 * - If intake > target: penalize overshoot symmetrically: max(0, round((1 - (ratio - 1)) * 100))
 * Example: 90% intake -> 90%. 110% intake -> 90%. 150% intake -> 50%. 200% intake -> 0%.
 */
export function calculateMetricProximityScore(actual: number, target: number): number {
  if (target <= 0) {
    return actual === 0 ? 100 : 0;
  }
  const ratio = actual / target;
  if (ratio <= 1.0) {
    return Math.max(0, Math.min(100, Math.round(ratio * 100)));
  }
  const overshoot = ratio - 1.0;
  return Math.max(0, Math.min(100, Math.round((1.0 - overshoot) * 100)));
}

export interface NutritionTargetsScoreResult {
  caloriesScore: number;
  proteinScore: number;
  carbsScore: number;
  fatScore: number;
  overallScore: number;
  isCompleted: boolean;
  netCalories: number;
  foodCalories: number;
  walkingBurnCalories: number;
}

/**
 * Calculates overall daily Nutrition Targets completion score across all 4 metrics:
 * Calories (evaluated as net energy: food intake minus walking calories burned),
 * Protein, Carbs, and Fat.
 * Returns individual proximity scores and their balanced average.
 */
export function calculateNutritionTargetsScore(
  actual: { calories: number; protein: number; carbs: number; fat: number },
  targets: UserNutritionTargets,
  walkingBurnCalories: number = 0
): NutritionTargetsScoreResult {
  const targetCal = targets.calories > 0 ? targets.calories : 2000;
  const targetP = targets.protein > 0 ? targets.protein : 120;
  const targetC = targets.carbs > 0 ? targets.carbs : 250;
  const targetF = targets.fat > 0 ? targets.fat : 55;

  const foodCal = actual.calories || 0;
  const burn = Math.max(0, walkingBurnCalories || 0);
  const netCalories = Math.max(0, foodCal - burn);

  // Evaluate calorie adherence strictly on food intake; walking burn is tracked separately.
  const caloriesScore = calculateMetricProximityScore(foodCal, targetCal);
  const proteinScore = calculateMetricProximityScore(actual.protein || 0, targetP);
  const carbsScore = calculateMetricProximityScore(actual.carbs || 0, targetC);
  const fatScore = calculateMetricProximityScore(actual.fat || 0, targetF);

  const overallScore = Math.round((caloriesScore + proteinScore + carbsScore + fatScore) / 4);
  const isCompleted = overallScore >= NUTRITION_TARGET_COMPLETION_THRESHOLD;

  return {
    caloriesScore,
    proteinScore,
    carbsScore,
    fatScore,
    overallScore,
    isCompleted,
    netCalories,
    foodCalories: foodCal,
    walkingBurnCalories: burn,
  };
}

export type MetricClassification = 'HIT' | 'PARTIAL' | 'MISSED';

/**
 * Evaluates the relative ratio R = actual / target for a specific nutrient metric.
 * Uses product-level classification boundaries:
 * - Within target (HIT)
 * - Moderately outside target (PARTIAL)
 * - Significantly outside target (MISSED)
 */
export function classifyNutrientRatio(
  ratio: number,
  metric: 'calories' | 'protein' | 'carbs' | 'fat'
): MetricClassification {
  if (ratio <= 0) return 'MISSED';

  switch (metric) {
    case 'calories':
      if (ratio >= 0.90 && ratio <= 1.08) return 'HIT';
      if ((ratio >= 0.80 && ratio < 0.90) || (ratio > 1.08 && ratio <= 1.15)) return 'PARTIAL';
      return 'MISSED';

    case 'protein':
      if (ratio >= 0.90 && ratio <= 1.15) return 'HIT';
      if ((ratio >= 0.75 && ratio < 0.90) || (ratio > 1.15 && ratio <= 1.30)) return 'PARTIAL';
      return 'MISSED';

    case 'carbs':
      if (ratio >= 0.85 && ratio <= 1.12) return 'HIT';
      if ((ratio >= 0.70 && ratio < 0.85) || (ratio > 1.12 && ratio <= 1.22)) return 'PARTIAL';
      return 'MISSED';

    case 'fat':
      if (ratio >= 0.85 && ratio <= 1.15) return 'HIT';
      if ((ratio >= 0.70 && ratio < 0.85) || (ratio > 1.15 && ratio <= 1.25)) return 'PARTIAL';
      return 'MISSED';
  }
}

/**
 * Classifies a day's nutrition based on target proximity.
 * Target proximity measures how close the logged intake is to targets (neither severely under nor over).
 * Uses purely user-specific targets and relative ratios (R = actual / userTarget).
 */
export function getEffectiveMealDayStatus(
  log: NutritionLog | null | undefined
): NutritionLoggingStatus {
  if (!log) return 'unlogged';
  const explicit = log.logging_status;
  const hasIntake =
    (Number(log.total_calories) || 0) > 0 ||
    (Number(log.total_protein) || 0) > 0 ||
    (Number(log.total_carbs) || 0) > 0 ||
    (Number(log.total_fat) || 0) > 0;

  if (explicit === 'partial') return hasIntake ? 'partial' : 'unable_to_log';
  if (explicit === 'unable_to_log') return hasIntake ? 'partial' : 'unable_to_log';
  if (explicit === 'fasted') return 'fasted';
  if (hasIntake) return 'logged';
  return 'unlogged';
}

export function classifyNutritionDayStatus(
  log: NutritionLog | null | undefined,
  targets: UserNutritionTargets
): DayStatusDetails {
  const effective = getEffectiveMealDayStatus(log);
  if (effective === 'unable_to_log') {
    return {
      status: 'UNABLE_TO_LOG',
      label: 'Unable to log',
      color: '#94A3B8',
      bgTint: 'var(--fb-surface-2)',
      borderTint: 'var(--fb-border-strong)',
    };
  }
  if (effective === 'fasted') {
    return {
      status: 'FASTED',
      label: 'Fasted (0 kcal)',
      color: '#6366F1',
      bgTint: 'rgba(99, 102, 241, 0.14)',
      borderTint: 'rgba(99, 102, 241, 0.35)',
    };
  }
  if (effective === 'partial') {
    return {
      status: 'PARTIAL_LOG',
      label: 'Partial log',
      color: '#D97706',
      bgTint: 'var(--fb-warning-bg)',
      borderTint: 'var(--fb-warning-border)',
    };
  }
  // If no log exists or all values are 0 without meals (exclude 0-kcal shell rows)
  if (!log || !isLoggedNutritionDay(log)) {
    return {
      status: 'NO_LOG',
      label: 'No log',
      color: '#9CA3AF',
      bgTint: '#F3F4F6',
      borderTint: '#E5E7EB',
    };
  }

  const cals = Number(log.total_calories) || 0;
  const p = Number(log.total_protein) || 0;
  const c = Number(log.total_carbs) || 0;
  const f = Number(log.total_fat) || 0;

  const scoreResult = calculateNutritionTargetsScore(
    { calories: cals, protein: p, carbs: c, fat: f },
    targets
  );

  const targetCal = targets.calories > 0 ? targets.calories : 2000;
  const targetP = targets.protein > 0 ? targets.protein : 120;
  const targetC = targets.carbs > 0 ? targets.carbs : 250;
  const targetF = targets.fat > 0 ? targets.fat : 55;

  const rCals = cals / targetCal;
  const rP = p / targetP;
  const rC = c / targetC;
  const rF = f / targetF;

  // Relative ratio classification for each metric
  const calClass = classifyNutrientRatio(rCals, 'calories');
  const pClass = classifyNutrientRatio(rP, 'protein');
  const cClass = classifyNutrientRatio(rC, 'carbs');
  const fClass = classifyNutrientRatio(rF, 'fat');

  const calsHit = calClass === 'HIT';
  const calsPartial = calClass === 'PARTIAL';

  const macroHitCount = (pClass === 'HIT' ? 1 : 0) + (cClass === 'HIT' ? 1 : 0) + (fClass === 'HIT' ? 1 : 0);
  const metricAcceptableCount =
    (calClass !== 'MISSED' ? 1 : 0) +
    (pClass !== 'MISSED' ? 1 : 0) +
    (cClass !== 'MISSED' ? 1 : 0) +
    (fClass !== 'MISSED' ? 1 : 0);

  // 1. "Hit most targets" (Green, #5E9F76)
  // Calories MUST be in Hit Target Range (90%-108%) AND at least 2 of 3 macros in Hit Target Range (or overall score >= 85%)
  if (calsHit && (macroHitCount >= 2 || scoreResult.overallScore >= NUTRITION_TARGET_COMPLETION_THRESHOLD)) {
    return {
      status: 'HIT_MOST',
      label: 'Hit most targets',
      color: '#5E9F76',
      bgTint: '#E6F4EA',
      borderTint: '#A7F3D0',
    };
  }

  // 2. "Partially hit targets" (Yellow/Amber, #D97706)
  // Calories in Partial Range (e.g. 2600 kcal on 2300 target = 113%) OR at least 2 metrics in Target/Partial bounds (overall score >= 60%)
  if (calsPartial || scoreResult.overallScore >= 60 || metricAcceptableCount >= 2) {
    return {
      status: 'PARTIAL',
      label: 'Partially hit targets',
      color: '#D97706',
      bgTint: '#FEF3C7',
      borderTint: '#FDE68A',
    };
  }

  // 3. "Significantly missed" (Red, #C96A6A)
  return {
    status: 'MISSED',
    label: 'Significantly missed',
    color: '#C96A6A',
    bgTint: '#FDE8E8',
    borderTint: '#FCA5A5',
  };
}

export interface StackedMacroSegments {
  proteinKcal: number;
  carbsKcal: number;
  fatKcal: number;
  unattributedKcal: number;
  totalKcal: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  proteinSharePct: number;
  carbsSharePct: number;
  fatSharePct: number;
}

export interface MonthlyNutritionDayCell {
  date: Date;
  dateStr: string;
  dayNumber: number;
  dayLabel: string;
  fullDayName: string;
  log: NutritionLog | null;
  walkingLog: DailyWalkingLog | null;
  mealEntries: MealEntry[];
  mealCount: number;
  targets: UserNutritionTargets;
  statusDetails: DayStatusDetails;
  segments: StackedMacroSegments;
  walkingCalories: number;
  netCalories: number | null;
  isInTargetBand: boolean;
  isFuture: boolean;
}

export interface MonthlyTargetBaseline extends UserNutritionTargets {
  isLoggedAvgFallback: boolean;
}

export interface MonthlyNutritionAnalytics {
  year: number;
  month: number;
  firstDateStr: string;
  lastDateStr: string;
  totalDaysInMonth: number;
  days: MonthlyNutritionDayCell[];
  loggedDaysCount: number;
  daysInTargetBand: number;
  avgCalories: number;
  avgProtein: number;
  avgCarbs: number;
  avgFat: number;
  proteinPctOfKcal: number;
  carbsPctOfKcal: number;
  fatPctOfKcal: number;
  targetBaseline: MonthlyTargetBaseline;
  totalWalkingSteps: number;
  totalWalkingCalories: number;
  walkingDaysCount: number;
  avgNetCalories: number | null;
}

/**
 * Strict logged-day predicate: true when the day has actual food intake (> 0 kcal/macros).
 * Used for displaying bars and meal entries (including 'partial' logs).
 */
export function isLoggedNutritionDay(
  log: NutritionLog | null | undefined
): log is NutritionLog {
  if (!log) return false;
  return (
    (Number(log.total_calories) || 0) > 0 ||
    (Number(log.total_protein) || 0) > 0 ||
    (Number(log.total_carbs) || 0) > 0 ||
    (Number(log.total_fat) || 0) > 0
  );
}

/**
 * Average-eligible predicate: strictly includes complete 'logged' days and explicit 'fasted' days.
 * Excludes 'unlogged', 'unable_to_log', and 'partial' days so averages stay honest.
 */
export function isAverageEligibleNutritionDay(
  log: NutritionLog | null | undefined
): log is NutritionLog {
  if (!log) return false;
  const eff = getEffectiveMealDayStatus(log);
  return eff === 'logged' || eff === 'fasted';
}

function nutritionLogScore(log: NutritionLog): number {
  const eff = getEffectiveMealDayStatus(log);
  const statusBonus =
    eff === 'logged'
      ? 2_000_000
      : eff === 'partial'
      ? 1_500_000
      : eff === 'fasted' || eff === 'unable_to_log'
      ? 500_000
      : 0;
  return (
    statusBonus +
    (Number(log.total_calories) || 0) +
    (Number(log.total_protein) || 0) +
    (Number(log.total_carbs) || 0) +
    (Number(log.total_fat) || 0)
  );
}

/**
 * Deduplicates duplicate same-day nutrition rows, preferring non-zero / richer logs.
 */
export function pickBestNutritionLog(
  existing: NutritionLog | undefined,
  candidate: NutritionLog
): NutritionLog {
  if (!existing) return candidate;
  const existingScore = nutritionLogScore(existing);
  const candidateScore = nutritionLogScore(candidate);
  if (candidateScore > existingScore) return candidate;
  if (candidateScore < existingScore) return existing;

  const existingUpdated = existing.updated_at || existing.created_at || '';
  const candidateUpdated = candidate.updated_at || candidate.created_at || '';
  return candidateUpdated >= existingUpdated ? candidate : existing;
}

/**
 * Normalizes stacked Protein (4 kcal/g), Carbs (4 kcal/g), Fat (9 kcal/g) segments
 * proportionally so the stacked bar height aligns cleanly with total_calories.
 */
export function computeStackedMacroSegments(
  log: NutritionLog | null | undefined
): StackedMacroSegments {
  if (!isLoggedNutritionDay(log)) {
    return {
      proteinKcal: 0,
      carbsKcal: 0,
      fatKcal: 0,
      unattributedKcal: 0,
      totalKcal: 0,
      proteinGrams: 0,
      carbsGrams: 0,
      fatGrams: 0,
      proteinSharePct: 0,
      carbsSharePct: 0,
      fatSharePct: 0,
    };
  }

  const proteinGrams = Math.max(0, Number(log.total_protein) || 0);
  const carbsGrams = Math.max(0, Number(log.total_carbs) || 0);
  const fatGrams = Math.max(0, Number(log.total_fat) || 0);

  const pRaw = proteinGrams * 4;
  const cRaw = carbsGrams * 4;
  const fRaw = fatGrams * 9;
  const rawSum = pRaw + cRaw + fRaw;

  const loggedCalories = Math.max(0, Number(log.total_calories) || 0);
  const totalKcal = Math.round(loggedCalories > 0 ? loggedCalories : rawSum);

  if (rawSum <= 0) {
    return {
      proteinKcal: 0,
      carbsKcal: 0,
      fatKcal: 0,
      unattributedKcal: totalKcal,
      totalKcal,
      proteinGrams: Math.round(proteinGrams),
      carbsGrams: Math.round(carbsGrams),
      fatGrams: Math.round(fatGrams),
      proteinSharePct: 0,
      carbsSharePct: 0,
      fatSharePct: 0,
    };
  }

  const proteinKcal = (pRaw / rawSum) * totalKcal;
  const carbsKcal = (cRaw / rawSum) * totalKcal;
  const fatKcal = Math.max(0, totalKcal - proteinKcal - carbsKcal);

  const proteinSharePct = Math.round((pRaw / rawSum) * 100);
  const carbsSharePct = Math.round((cRaw / rawSum) * 100);
  const fatSharePct = Math.max(0, 100 - proteinSharePct - carbsSharePct);

  return {
    proteinKcal,
    carbsKcal,
    fatKcal,
    unattributedKcal: 0,
    totalKcal,
    proteinGrams: Math.round(proteinGrams),
    carbsGrams: Math.round(carbsGrams),
    fatGrams: Math.round(fatGrams),
    proteinSharePct,
    carbsSharePct,
    fatSharePct,
  };
}

/**
 * Calculates macro averages strictly over actual logged days.
 * Missing days and 0-kcal shell rows are NOT treated as 0g.
 */
export function calculateWeeklyAverages(
  logs: (NutritionLog | null | undefined)[],
  targets: UserNutritionTargets
): WeeklyAverages {
  const validLogs = logs.filter(isAverageEligibleNutritionDay);

  if (validLogs.length === 0) {
    return {
      hasLogs: false,
      loggedCount: 0,
      avgCalories: 0,
      avgProtein: 0,
      avgCarbs: 0,
      avgFat: 0,
      calPercent: 0,
      proteinPercent: 0,
      carbsPercent: 0,
      fatPercent: 0,
    };
  }

  const count = validLogs.length;
  const sumCal = validLogs.reduce((acc, l) => acc + (Number(l.total_calories) || 0), 0);
  const sumP = validLogs.reduce((acc, l) => acc + (Number(l.total_protein) || 0), 0);
  const sumC = validLogs.reduce((acc, l) => acc + (Number(l.total_carbs) || 0), 0);
  const sumF = validLogs.reduce((acc, l) => acc + (Number(l.total_fat) || 0), 0);

  const avgCalories = Math.round(sumCal / count);
  const avgProtein = Math.round(sumP / count);
  const avgCarbs = Math.round(sumC / count);
  const avgFat = Math.round(sumF / count);

  const calPercent = targets.calories > 0 ? Math.round((avgCalories / targets.calories) * 100) : 0;
  const proteinPercent = targets.protein > 0 ? Math.round((avgProtein / targets.protein) * 100) : 0;
  const carbsPercent = targets.carbs > 0 ? Math.round((avgCarbs / targets.carbs) * 100) : 0;
  const fatPercent = targets.fat > 0 ? Math.round((avgFat / targets.fat) * 100) : 0;

  return {
    hasLogs: true,
    loggedCount: count,
    avgCalories,
    avgProtein,
    avgCarbs,
    avgFat,
    calPercent,
    proteinPercent,
    carbsPercent,
    fatPercent,
  };
}

/**
 * Fetches nutrition logs between startDateStr and endDateStr (inclusive),
 * deduplicating multiple rows on the same date safely.
 */
export async function fetchNutritionLogsRange(
  userId: string,
  startDateStr: string,
  endDateStr: string,
  throwOnError = false
): Promise<Record<string, NutritionLog>> {
  if (!userId || !startDateStr || !endDateStr) return {};

  const { data, error } = await supabase
    .from('nutrition_logs')
    .select('*')
    .eq('user_id', userId)
    .gte('date', startDateStr)
    .lte('date', endDateStr)
    .order('date', { ascending: true });

  if (error) {
    console.error('Error fetching nutrition logs range:', error);
    if (throwOnError) throw error;
    return {};
  }

  const map: Record<string, NutritionLog> = {};
  (data || []).forEach((log: NutritionLog) => {
    if (!log?.date) return;
    map[log.date] = pickBestNutritionLog(map[log.date], log);
  });
  return map;
}

/**
 * Finds the most recent date with actual logged nutrition (> 0 kcal or macros).
 */
export async function findLatestLoggedNutritionDate(
  userId: string,
  beforeDateStr?: string
): Promise<string | null> {
  if (!userId) return null;

  let query = supabase
    .from('nutrition_logs')
    .select('date,total_calories,total_protein,total_carbs,total_fat')
    .eq('user_id', userId)
    .or('total_calories.gt.0,total_protein.gt.0,total_carbs.gt.0,total_fat.gt.0')
    .order('date', { ascending: false })
    .limit(1);

  if (beforeDateStr) {
    query = query.lte('date', beforeDateStr);
  }

  const { data, error } = await query;
  if (error) {
    console.error('Error finding latest logged nutrition date:', error);
    return null;
  }

  return data && data.length > 0 && data[0]?.date ? String(data[0].date) : null;
}

/**
 * Fetches all meal entries for a specific nutrition log
 */
export async function fetchMealEntriesForLog(nutritionLogId: string): Promise<MealEntry[]> {
  const { data, error } = await supabase
    .from('meal_entries')
    .select('*')
    .eq('nutrition_log_id', nutritionLogId)
    .order('created_at', { ascending: true });

  if (error) {
    console.error('Error fetching meal entries:', error);
    return [];
  }

  return data || [];
}

/**
 * Groups a month into Monday–Sunday weeks with averages and day summaries
 */
export function buildMonthWeeklySummaries(
  year: number,
  month: number, // 0-indexed (0 = Jan, 8 = Sep)
  nutritionMap: Record<string, NutritionLog>,
  targets: UserNutritionTargets,
  profile?: Profile
): WeekSummary[] {
  const firstOfMonth = new Date(year, month, 1);
  const lastOfMonth = new Date(year, month + 1, 0);

  const summaries: WeekSummary[] = [];
  let currentRef = new Date(firstOfMonth);
  let weekIndex = 1;

  while (currentRef <= lastOfMonth) {
    const { monday, sunday, days } = getWeekBoundaries(currentRef);

    // Build day summaries for this week
    const daySummaries: DayMacroSummary[] = days.map((d) => {
      const dateStr = formatDateKey(d);
      const log = nutritionMap[dateStr] || null;
      const dayTargets = profile ? getUserNutritionTargets(profile, dateStr) : targets;
      const statusDetails = classifyNutritionDayStatus(log, dayTargets);
      const dayOfWeek = d.getDay();

      return {
        date: d,
        dateStr,
        dayLabel: SHORT_DAY_LABELS[dayOfWeek],
        fullDayName: FULL_DAY_NAMES[dayOfWeek],
        log,
        statusDetails,
      };
    });

    const weekLogs = daySummaries.map((d) => d.log);
    const effectiveTargets = profile
      ? (() => {
          const dayTargets = days.map((d) => getUserNutritionTargets(profile, formatDateKey(d)));
          const n = dayTargets.length || 1;
          return {
            calories: Math.round(dayTargets.reduce((s, t) => s + t.calories, 0) / n),
            protein: Math.round(dayTargets.reduce((s, t) => s + t.protein, 0) / n),
            carbs: Math.round(dayTargets.reduce((s, t) => s + t.carbs, 0) / n),
            fat: Math.round(dayTargets.reduce((s, t) => s + t.fat, 0) / n),
          };
        })()
      : targets;
    const avgs = calculateWeeklyAverages(weekLogs, effectiveTargets);

    // Friendly date label (e.g. "Sep 1 – Sep 6")
    const startMonthStr = monday.toLocaleDateString('en-US', { month: 'short' });
    const endMonthStr = sunday.toLocaleDateString('en-US', { month: 'short' });
    const label =
      startMonthStr === endMonthStr
        ? `Week ${weekIndex} (${startMonthStr} ${monday.getDate()} – ${sunday.getDate()})`
        : `Week ${weekIndex} (${startMonthStr} ${monday.getDate()} – ${endMonthStr} ${sunday.getDate()})`;

    summaries.push({
      weekIndex,
      label,
      startDate: monday,
      endDate: sunday,
      days: daySummaries,
      ...avgs,
    });

    weekIndex++;
    // Advance currentRef to the following Monday
    currentRef = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + 1);
  }

  return summaries;
}

/**
 * Calculates compact weekly nutrition adherence summaries for an evaluation period.
 * Strictly adheres to:
 * - Slicing period into weekly evaluation segments matching check-in interval
 * - Resolving applicable targets per week (preserving historical target adjustments)
 * - Filtering strictly for logged days (unlogged days are NOT treated as 0g)
 * - Computing uncapped adherence ratios (e.g. 114.5% if overeating)
 * - Deterministic product classification: HIGH_ADHERENCE, PARTIAL_ADHERENCE, LOW_ADHERENCE, INSUFFICIENT_DATA
 */
export async function calculateWeeklyAdherenceSummaries(
  userId: string,
  startDateStr: string,
  endDateStr: string,
  profile: Profile,
  preloadedNutritionMap?: Record<string, NutritionLog>
): Promise<WeeklyAdherenceSummary[]> {
  if (!startDateStr || !endDateStr) return [];

  // Ensure chronological order
  let startStr = startDateStr;
  let endStr = endDateStr;
  if (startStr > endStr) {
    const tmp = startStr;
    startStr = endStr;
    endStr = tmp;
  }

  // Fetch nutrition logs for range if not pre-provided
  const nutritionMap = preloadedNutritionMap || (await fetchNutritionLogsRange(userId, startStr, endStr));

  // Build daily calendar list from startStr to endStr
  const [sy, sm, sd] = startStr.split('-').map(Number);
  const [ey, em, ed] = endStr.split('-').map(Number);

  const curDate = new Date(sy, sm - 1, sd);
  const finalDate = new Date(ey, em - 1, ed);

  const allDateKeys: string[] = [];
  while (curDate <= finalDate) {
    allDateKeys.push(formatDateKey(curDate));
    curDate.setDate(curDate.getDate() + 1);
  }

  if (allDateKeys.length === 0) return [];

  // Chunk dates into 7-day segments
  const chunks: string[][] = [];
  for (let i = 0; i < allDateKeys.length; i += 7) {
    chunks.push(allDateKeys.slice(i, i + 7));
  }

  const summaries: WeeklyAdherenceSummary[] = [];

  chunks.forEach((chunkDates, index) => {
    const weekIndex = index + 1;
    const weekStart = chunkDates[0];
    const weekEnd = chunkDates[chunkDates.length - 1];
    const daysInWeek = chunkDates.length;

    // Collect valid logs for chunk
    const validLogs: NutritionLog[] = [];
    let targetCalSum = 0;
    let targetPSum = 0;
    let targetCSum = 0;
    let targetFSum = 0;

    chunkDates.forEach((dStr) => {
      const dayTarget = getUserNutritionTargets(profile, dStr);
      targetCalSum += dayTarget.calories || 2000;
      targetPSum += dayTarget.protein || 120;
      targetCSum += dayTarget.carbs || 250;
      targetFSum += dayTarget.fat || 55;

      const log = nutritionMap[dStr];
      if (
        log &&
        ((log.total_calories ?? 0) > 0 ||
          (log.total_protein ?? 0) > 0 ||
          (log.total_carbs ?? 0) > 0 ||
          (log.total_fat ?? 0) > 0)
      ) {
        validLogs.push(log);
      }
    });

    const daysLogged = validLogs.length;

    // Averages for target across chunk
    const targetCalories = Math.round(targetCalSum / daysInWeek);
    const targetProtein = Math.round(targetPSum / daysInWeek);
    const targetCarbs = Math.round(targetCSum / daysInWeek);
    const targetFat = Math.round(targetFSum / daysInWeek);

    // Actual averages strictly over days logged
    let actualAvgCalories = 0;
    let actualAvgProtein = 0;
    let actualAvgCarbs = 0;
    let actualAvgFat = 0;

    if (daysLogged > 0) {
      const sumCal = validLogs.reduce((acc, l) => acc + (Number(l.total_calories) || 0), 0);
      const sumP = validLogs.reduce((acc, l) => acc + (Number(l.total_protein) || 0), 0);
      const sumC = validLogs.reduce((acc, l) => acc + (Number(l.total_carbs) || 0), 0);
      const sumF = validLogs.reduce((acc, l) => acc + (Number(l.total_fat) || 0), 0);

      actualAvgCalories = Math.round(sumCal / daysLogged);
      actualAvgProtein = Math.round(sumP / daysLogged);
      actualAvgCarbs = Math.round(sumC / daysLogged);
      actualAvgFat = Math.round(sumF / daysLogged);
    }

    // Adherence ratios (uncapped)
    const calorieAdherenceRatio = targetCalories > 0 ? actualAvgCalories / targetCalories : 1;
    const proteinAdherenceRatio = targetProtein > 0 ? actualAvgProtein / targetProtein : 1;
    const carbsAdherenceRatio = targetCarbs > 0 ? actualAvgCarbs / targetCarbs : 1;
    const fatAdherenceRatio = targetFat > 0 ? actualAvgFat / targetFat : 1;

    const adherencePercentStr = `${(calorieAdherenceRatio * 100).toFixed(1)}%`;

    // Classification
    // Insufficient if 0 days logged or fewer than half the days in segment (minimum 4 for full week)
    const minRequiredDays = Math.min(4, Math.ceil(daysInWeek / 2));
    let classification: AdherenceClassification = 'INSUFFICIENT_DATA';

    if (daysLogged === 0 || daysLogged < minRequiredDays) {
      classification = 'INSUFFICIENT_DATA';
    } else if (calorieAdherenceRatio >= 0.90 && calorieAdherenceRatio <= 1.10) {
      classification = 'HIGH_ADHERENCE';
    } else if (
      (calorieAdherenceRatio >= 0.80 && calorieAdherenceRatio < 0.90) ||
      (calorieAdherenceRatio > 1.10 && calorieAdherenceRatio <= 1.25)
    ) {
      classification = 'PARTIAL_ADHERENCE';
    } else {
      classification = 'LOW_ADHERENCE';
    }

    const weekLabel = `Week ${weekIndex} (${weekStart} to ${weekEnd})`;

    summaries.push({
      weekIndex,
      weekLabel,
      startDate: weekStart,
      endDate: weekEnd,
      daysLogged,
      daysInWeek,
      targetCalories,
      targetProtein,
      targetCarbs,
      targetFat,
      actualAvgCalories,
      actualAvgProtein,
      actualAvgCarbs,
      actualAvgFat,
      calorieAdherenceRatio: Number(calorieAdherenceRatio.toFixed(3)),
      proteinAdherenceRatio: Number(proteinAdherenceRatio.toFixed(3)),
      carbsAdherenceRatio: Number(carbsAdherenceRatio.toFixed(3)),
      fatAdherenceRatio: Number(fatAdherenceRatio.toFixed(3)),
      adherencePercentStr,
      classification,
    });
  });

  return summaries;
}

/**
 * Pure deterministic builder for strict-month nutrition + walking + meal entry analytics.
 * Guarantees zero cross-month bleed and excludes 0-kcal shell rows from logged counts & averages.
 */
export function buildMonthlyNutritionAnalyticsFromData(params: {
  year: number;
  month: number;
  todayDateStr: string;
  profile: Profile;
  nutritionMap: Record<string, NutritionLog>;
  walkingMap: Record<string, DailyWalkingLog>;
  mealEntriesByLogId: Record<string, MealEntry[]>;
}): MonthlyNutritionAnalytics {
  const { year, month, todayDateStr, profile, nutritionMap, walkingMap, mealEntriesByLogId } = params;
  const firstOfMonth = new Date(year, month, 1);
  const lastOfMonth = new Date(year, month + 1, 0);
  const firstDateStr = formatDateKey(firstOfMonth);
  const lastDateStr = formatDateKey(lastOfMonth);
  const totalDaysInMonth = lastOfMonth.getDate();

  const days: MonthlyNutritionDayCell[] = [];
  const loggedLogs: NutritionLog[] = [];
  let daysInTargetBand = 0;
  let totalTargetCalSum = 0;
  let totalTargetPSum = 0;
  let totalTargetCSum = 0;
  let totalTargetFSum = 0;

  let totalWalkingSteps = 0;
  let totalWalkingCalories = 0;
  let walkingDaysCount = 0;
  let netCalLoggedSum = 0;

  for (let d = 1; d <= totalDaysInMonth; d++) {
    const dateObj = new Date(year, month, d);
    const dateStr = formatDateKey(dateObj);
    const dayOfWeek = dateObj.getDay();
    const rawLog = nutritionMap[dateStr] || null;
    const effStatus = getEffectiveMealDayStatus(rawLog);
    const hasIntake = isLoggedNutritionDay(rawLog);
    const hasDisplayableLog =
      hasIntake || effStatus === 'unable_to_log' || effStatus === 'fasted';
    const validLog = hasDisplayableLog ? rawLog : null;
    const walkingLog = walkingMap[dateStr] || null;
    const mealEntries = hasIntake && rawLog ? mealEntriesByLogId[rawLog.id] || [] : [];
    const targets = getUserNutritionTargets(profile, dateStr);
    const statusDetails = classifyNutritionDayStatus(validLog, targets);
    const segments = computeStackedMacroSegments(hasIntake ? rawLog : null);

    const walkingCalories = walkingLog ? Math.max(0, Number(walkingLog.calories_burned) || 0) : 0;
    const walkingSteps = walkingLog ? Math.max(0, Number(walkingLog.steps) || 0) : 0;
    if (walkingLog && (walkingSteps > 0 || walkingCalories > 0)) {
      totalWalkingSteps += walkingSteps;
      totalWalkingCalories += walkingCalories;
      walkingDaysCount += 1;
    }

    const netCalories = hasIntake ? Math.round(segments.totalKcal - walkingCalories) : null;

    let isInTargetBand = false;
    if (effStatus === 'logged' && hasIntake && targets.calories > 0) {
      const ratio = segments.totalKcal / targets.calories;
      isInTargetBand = ratio >= 0.9 && ratio <= 1.1;
      if (isInTargetBand) daysInTargetBand += 1;
    }

    if (isAverageEligibleNutritionDay(rawLog)) {
      loggedLogs.push(rawLog);
      netCalLoggedSum += segments.totalKcal - walkingCalories;
    }

    totalTargetCalSum += targets.calories;
    totalTargetPSum += targets.protein;
    totalTargetCSum += targets.carbs;
    totalTargetFSum += targets.fat;

    days.push({
      date: dateObj,
      dateStr,
      dayNumber: d,
      dayLabel: SHORT_DAY_LABELS[dayOfWeek],
      fullDayName: FULL_DAY_NAMES[dayOfWeek],
      log: validLog,
      walkingLog,
      mealEntries,
      mealCount: mealEntries.length,
      targets,
      statusDetails,
      segments,
      walkingCalories,
      netCalories,
      isInTargetBand,
      isFuture: dateStr > todayDateStr,
    });
  }

  const loggedDaysCount = loggedLogs.length;
  const sumCal = loggedLogs.reduce((s, l) => s + (Number(l.total_calories) || 0), 0);
  const sumP = loggedLogs.reduce((s, l) => s + (Number(l.total_protein) || 0), 0);
  const sumC = loggedLogs.reduce((s, l) => s + (Number(l.total_carbs) || 0), 0);
  const sumF = loggedLogs.reduce((s, l) => s + (Number(l.total_fat) || 0), 0);

  const avgCalories = loggedDaysCount > 0 ? Math.round(sumCal / loggedDaysCount) : 0;
  const avgProtein = loggedDaysCount > 0 ? Math.round(sumP / loggedDaysCount) : 0;
  const avgCarbs = loggedDaysCount > 0 ? Math.round(sumC / loggedDaysCount) : 0;
  const avgFat = loggedDaysCount > 0 ? Math.round(sumF / loggedDaysCount) : 0;

  const pKcal = avgProtein * 4;
  const cKcal = avgCarbs * 4;
  const fKcal = avgFat * 9;
  const macroKcalSum = pKcal + cKcal + fKcal;

  const proteinPctOfKcal = macroKcalSum > 0 ? Math.round((pKcal / macroKcalSum) * 100) : 0;
  const carbsPctOfKcal = macroKcalSum > 0 ? Math.round((cKcal / macroKcalSum) * 100) : 0;
  const fatPctOfKcal = macroKcalSum > 0 ? Math.max(0, 100 - proteinPctOfKcal - carbsPctOfKcal) : 0;

  const avgTargetCal = totalDaysInMonth > 0 ? Math.round(totalTargetCalSum / totalDaysInMonth) : 0;
  const hasExplicitGoal = avgTargetCal > 0;
  const targetBaseline: MonthlyTargetBaseline = hasExplicitGoal
    ? {
        calories: avgTargetCal,
        protein: Math.round(totalTargetPSum / totalDaysInMonth),
        carbs: Math.round(totalTargetCSum / totalDaysInMonth),
        fat: Math.round(totalTargetFSum / totalDaysInMonth),
        isLoggedAvgFallback: false,
      }
    : {
        calories: avgCalories,
        protein: avgProtein,
        carbs: avgCarbs,
        fat: avgFat,
        isLoggedAvgFallback: true,
      };

  // If no explicit goal exists, compute days within ±10% of logged avg baseline only when loggedDaysCount >= 2
  if (!hasExplicitGoal && avgCalories > 0 && loggedDaysCount > 0) {
    daysInTargetBand = 0;
    days.forEach((cell) => {
      if (cell.log) {
        const r = cell.segments.totalKcal / avgCalories;
        cell.isInTargetBand = r >= 0.9 && r <= 1.1;
        if (cell.isInTargetBand) daysInTargetBand += 1;
      }
    });
  }

  const avgNetCalories = loggedDaysCount > 0 ? Math.round(netCalLoggedSum / loggedDaysCount) : null;

  return {
    year,
    month,
    firstDateStr,
    lastDateStr,
    totalDaysInMonth,
    days,
    loggedDaysCount,
    daysInTargetBand,
    avgCalories,
    avgProtein,
    avgCarbs,
    avgFat,
    proteinPctOfKcal,
    carbsPctOfKcal,
    fatPctOfKcal,
    targetBaseline,
    totalWalkingSteps,
    totalWalkingCalories,
    walkingDaysCount,
    avgNetCalories,
  };
}

/**
 * Fetches strict-month nutrition logs, walking logs, and all meal_entries in 3 batched queries.
 */
export async function fetchMonthlyNutritionAnalytics(
  userId: string,
  year: number,
  month: number,
  profile: Profile,
  todayDateStr: string
): Promise<MonthlyNutritionAnalytics> {
  const firstOfMonth = new Date(year, month, 1);
  const lastOfMonth = new Date(year, month + 1, 0);
  const firstDateStr = formatDateKey(firstOfMonth);
  const lastDateStr = formatDateKey(lastOfMonth);

  const [nutritionMap, walkingMap] = await Promise.all([
    fetchNutritionLogsRange(userId, firstDateStr, lastDateStr, false),
    fetchDailyWalkingLogsRange(userId, firstDateStr, lastDateStr),
  ]);

  const validLogIds = Object.values(nutritionMap)
    .filter(isLoggedNutritionDay)
    .map((l) => l.id)
    .filter(Boolean);

  const mealEntriesByLogId: Record<string, MealEntry[]> = {};
  if (validLogIds.length > 0) {
    const { data, error } = await supabase
      .from('meal_entries')
      .select('*')
      .in('nutrition_log_id', validLogIds)
      .order('created_at', { ascending: true });

    if (error) {
      console.error('Error fetching monthly meal entries batch:', error);
    } else if (data) {
      (data as MealEntry[]).forEach((entry) => {
        if (!entry?.nutrition_log_id) return;
        if (!mealEntriesByLogId[entry.nutrition_log_id]) {
          mealEntriesByLogId[entry.nutrition_log_id] = [];
        }
        mealEntriesByLogId[entry.nutrition_log_id].push(entry);
      });
    }
  }

  return buildMonthlyNutritionAnalyticsFromData({
    year,
    month,
    todayDateStr,
    profile,
    nutritionMap,
    walkingMap,
    mealEntriesByLogId,
  });
}
