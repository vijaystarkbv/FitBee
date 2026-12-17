import { supabase } from './supabaseClient';
import type { OnboardingFormState } from '../types/fitness.types';
import type { GeminiMacroEstimationResponse, GeminiMealParseResponse, GeminiParsedMealItem } from '../types/gemini.types';
import { formatStatementsForPrompt, PREDEFINED_STATEMENTS } from './nutritionStatementLibrary';
import type { GeminiTaskMode } from './geminiModelRouter';

// Helper to strip markdown code blocks / surrounding prose if returned by Gemini
function cleanJsonResponseText(text: string): string {
  if (!text) return '';
  let cleaned = text.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  if (!cleaned.startsWith('{') && !cleaned.startsWith('[')) {
    const objStart = cleaned.indexOf('{');
    const objEnd = cleaned.lastIndexOf('}');
    if (objStart !== -1 && objEnd > objStart) {
      cleaned = cleaned.slice(objStart, objEnd + 1);
    }
  }
  return cleaned;
}

function parseNumericField(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const num = parseFloat(val.replace(/[^\d.-]/g, ''));
    return Number.isFinite(num) ? num : 0;
  }
  return 0;
}

export function getMinCalorieFloor(gender?: string | null): number {
  const g = (gender || 'other').toLowerCase();
  if (g === 'female') return 1200;
  if (g === 'male') return 1500;
  return 1350;
}

export interface GeminiImagePayload {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: string; // raw base64 without data: prefix
}

export interface GeminiContentRequest {
  prompt: string;
  image?: GeminiImagePayload;
  taskMode?: GeminiTaskMode;
}

/**
 * Executes a Gemini model call via the server-side /api/gemini endpoint
 * Includes Supabase user JWT + timeout + HTTP status preservation + smart model routing.
 */
async function generateContent(input: string | GeminiContentRequest): Promise<string> {
  const reqPayload: GeminiContentRequest =
    typeof input === 'string' ? { prompt: input, taskMode: 'text_only' } : input;

  const { data: { session } } = await supabase.auth.getSession();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (session?.access_token) {
    headers['Authorization'] = `Bearer ${session.access_token}`;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 38000);
  try {
    const response = await fetch('/api/gemini', {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        prompt: reqPayload.prompt,
        ...(reqPayload.image ? { image: reqPayload.image } : {}),
        ...(reqPayload.taskMode ? { taskMode: reqPayload.taskMode } : {}),
        responseMimeType: 'application/json',
      }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const err: any = new Error(errorData?.error || `Gemini API request failed with status ${response.status}`);
      err.status = response.status;
      throw err;
    }

    const data = await response.json();
    if (!data?.text) {
      throw new Error('Gemini API returned an empty response.');
    }

    return data.text;
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      const timeoutErr: any = new Error('AI request timed out. Please try again or enter items manually.');
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * FitBee Physiological Constants
 */
export const KCAL_PER_KG_WEIGHT = 7700; // Standard energy equivalent assumption (~3500 kcal/lb)

export const ACTIVITY_MULTIPLIERS: Record<string, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
};

// Target weekly bodyweight change rates (as fraction of total bodyweight)
export const BODYWEIGHT_CHANGE_RATES = {
  fat_loss: { default: 0.005, min: 0.005, max: 0.010 }, // ~0.5% default, roughly 0.5% - 1.0% per week
  muscle_gain: { default: 0.003, min: 0.0025, max: 0.0050 }, // ~0.3% default starting point, roughly 0.25% - 0.5% per week (overall bodyweight gain, not guaranteed muscle tissue)
  maintenance: { default: 0.0 },
  improve_fitness: { default: 0.0 },
};

// Goal-specific protein multipliers (g/kg bodyweight)
export const PROTEIN_MULTIPLIERS: Record<string, number> = {
  lose_fat: 2.0,      // 1.8 - 2.2 g/kg (prefer higher end to protect lean tissue in deficit)
  lose_weight: 2.0,
  gain_muscle: 1.9,   // 1.6 - 2.2 g/kg (practical default ~1.8 - 2.0 g/kg for hypertrophy support)
  gain_weight: 1.9,
  maintain_weight: 1.8, // 1.6 - 2.0 g/kg
  improve_fitness: 1.8, // 1.6 - 2.0 g/kg (recovery and athletic performance)
};

// Goal-specific dietary fat multipliers (g/kg bodyweight)
export const FAT_MULTIPLIERS: Record<string, number> = {
  lose_fat: 0.8,
  lose_weight: 0.8,
  gain_muscle: 0.85,
  gain_weight: 0.85,
  maintain_weight: 0.85,
  improve_fitness: 0.85,
};

export const MIN_FAT_GRAMS = 30; // Absolute hormonal health floor
export const MIN_CARBS_GRAMS = 50; // Performance & cellular function floor

export type DeterministicTargetsInput = Pick<OnboardingFormState, 'gender' | 'age' | 'height_cm' | 'weight_kg'> & Partial<OnboardingFormState>;

/**
 * Deterministic calculation engine using Mifflin-St Jeor + Rate of Bodyweight Change rules.
 * Serves as both the authoritative calculation logic and fallback when offline.
 */
export function calculateDeterministicTargets(data: DeterministicTargetsInput): GeminiMacroEstimationResponse {
  const { weight_kg, target_weight_kg, goal, activity_level = 'moderate', gender, age, height_cm } = data;

  // Sanity check input bounds
  const validWeight = Math.max(30, Math.min(weight_kg || 70, 300));
  const validHeight = Math.max(100, Math.min(height_cm || 170, 250));
  const validAge = Math.max(12, Math.min(age || 25, 100));

  // 1. Mifflin-St Jeor BMR
  let bmr: number;
  if (gender === 'male') {
    bmr = 10 * validWeight + 6.25 * validHeight - 5 * validAge + 5;
  } else if (gender === 'female') {
    bmr = 10 * validWeight + 6.25 * validHeight - 5 * validAge - 161;
  } else {
    // Other / unspecified: average of male and female offsets
    bmr = 10 * validWeight + 6.25 * validHeight - 5 * validAge - 78;
  }

  // 2. Activity Multiplier -> TDEE (Maintenance)
  const actMultiplier = ACTIVITY_MULTIPLIERS[activity_level] || 1.55;
  const tdee = bmr * actMultiplier;

  // 3. Goal-specific Rate of Bodyweight Change -> Daily Energy Adjustment
  const goalStr = (goal as string) || 'maintain_weight';
  let targetCalories = tdee;

  if (goalStr === 'lose_fat' || goalStr === 'lose_weight') {
    // Default ~0.5% bodyweight loss/week (range 0.5% - 1.0%), modest deficit ~10% - 20% below TDEE
    const weeklyWeightLossKg = validWeight * BODYWEIGHT_CHANGE_RATES.fat_loss.default;
    const rawDeficit = (weeklyWeightLossKg * KCAL_PER_KG_WEIGHT) / 7;
    const minDeficit = tdee * 0.10;
    const maxDeficit = Math.min(tdee * 0.20, 1000);
    const boundedDeficit = Math.min(Math.max(rawDeficit, minDeficit), maxDeficit);
    targetCalories = tdee - boundedDeficit;
  } else if (goalStr === 'gain_muscle' || goalStr === 'gain_weight') {
    // Starting target around 0.3% bodyweight gain/week (range 0.25% - 0.5%, overall bodyweight gain)
    // If target weight is only slightly above current weight (<= 1.5kg), use lower end of surplus
    const isTargetClose = target_weight_kg && (target_weight_kg - validWeight > 0) && (target_weight_kg - validWeight <= 1.5);
    const weeklyRate = isTargetClose ? 0.0025 : BODYWEIGHT_CHANGE_RATES.muscle_gain.default;
    const weeklyWeightGainKg = validWeight * weeklyRate;
    const rawSurplus = (weeklyWeightGainKg * KCAL_PER_KG_WEIGHT) / 7;
    // Modest surplus: roughly +5% to +15% above TDEE, capped at 500 kcal/day
    const minSurplus = tdee * 0.05;
    const maxSurplus = Math.min(tdee * 0.15, 500);
    const boundedSurplus = Math.min(Math.max(rawSurplus, minSurplus), maxSurplus);
    targetCalories = tdee + boundedSurplus;
  } else if (goalStr === 'improve_fitness') {
    // Performance/fitness-support goal: ~0% bodyweight change, around maintenance
    // Modest adjustment if activity level is high
    targetCalories = activity_level === 'active' ? tdee * 1.05 : tdee;
  } else {
    // maintain_weight: ~0% bodyweight change, around maintenance (TDEE)
    targetCalories = tdee;
  }

  // Calorie floor safeguards
  const minCalorieFloor = getMinCalorieFloor(gender);
  targetCalories = Math.max(targetCalories, minCalorieFloor);

  // 4. Goal-Aware Protein Target
  const proteinMultiplier = PROTEIN_MULTIPLIERS[goalStr] || 1.8;
  let protein_g = validWeight * proteinMultiplier;
  // Protein bounds: minimum 50g or 1.2 g/kg, maximum 250g or 3.0 g/kg
  protein_g = Math.min(Math.max(protein_g, 50, validWeight * 1.2), 250, validWeight * 3.0);

  // 5. Dietary Fat Target (with percentage and hormonal floor checks)
  const fatMultiplier = FAT_MULTIPLIERS[goalStr] || 0.85;
  let fat_g = validWeight * fatMultiplier;
  // Ensure fat is between 20% and 35% of total calories
  const minFatFromCal = (targetCalories * 0.20) / 9;
  const maxFatFromCal = (targetCalories * 0.35) / 9;
  fat_g = Math.max(MIN_FAT_GRAMS, Math.min(fat_g, maxFatFromCal), minFatFromCal);

  // 6. Carbohydrates as Remaining Energy
  let remainingCal = targetCalories - (protein_g * 4) - (fat_g * 9);
  let carbs_g = remainingCal / 4;

  // If carbs are under floor, adjust fat towards floor to safely accommodate carbohydrates
  if (carbs_g < MIN_CARBS_GRAMS) {
    const neededCal = (MIN_CARBS_GRAMS - carbs_g) * 4;
    const reducibleFatCal = Math.max(0, (fat_g - MIN_FAT_GRAMS) * 9);
    const fatCalToReduce = Math.min(neededCal, reducibleFatCal);
    fat_g -= fatCalToReduce / 9;
    remainingCal = targetCalories - (protein_g * 4) - (fat_g * 9);
    carbs_g = Math.max(MIN_CARBS_GRAMS, remainingCal / 4);
  }

  // 7. Final Practical Rounding (Calories to nearest 10, Macros to whole grams)
  const finalCalories = Math.round(targetCalories / 10) * 10;
  const finalProtein = Math.round(protein_g);
  const finalFat = Math.round(fat_g);
  const finalCarbs = Math.round(carbs_g);

  return {
    calories: finalCalories,
    protein: finalProtein,
    carbs: finalCarbs,
    fat: finalFat,
    tdee: Math.round(tdee),
    recommended_template_name:
      (data.training_location === 'home' || data.training_location === 'both')
        ? (data.has_dumbbells ? 'Home Dumbbell Split' : 'Home Bodyweight Basics')
        : 'Gym Foundation',
  };
}

/**
 * 1. Initial User Target Estimation during Onboarding
 *
 * Uses FitBee individualized rate-of-bodyweight-change health rules:
 *   - Muscle Gain (gain_muscle): ~0.25% - 0.5%/week bodyweight trend (~0.3% default starting point), modest surplus (+5% - +15% of TDEE), 1.6 - 2.2 g/kg protein
 *   - Fat Loss (lose_fat): ~0.5% - 1.0%/week bodyweight trend (~0.5% default), modest deficit (10% - 20% of TDEE), 1.8 - 2.2 g/kg protein
 *   - Maintain (maintain_weight): ~0% bodyweight change, balanced nutrition around maintenance/TDEE, 1.6 - 2.0 g/kg protein
 *   - Improve Fitness (improve_fitness): ~0% bodyweight change, performance-focused around maintenance/TDEE with activity adjustments, 1.6 - 2.0 g/kg protein
 */
export async function estimateUserTargets(
  onboardingData: OnboardingFormState
): Promise<GeminiMacroEstimationResponse> {
  // ── Build equipment string ──
  const equipmentList = (onboardingData.equipment || []).length > 0
    ? onboardingData.equipment.join(', ')
    : 'None';

  const equipmentDetailsStr = Object.entries(onboardingData.equipmentDetails || {})
    .map(([name, detail]) => {
      const parts: string[] = [name];
      if (detail?.max_weight_kg) parts.push(`max ${detail.max_weight_kg}kg`);
      if (detail?.resistance_level) parts.push(`resistance: ${detail.resistance_level}`);
      return parts.join(' ');
    })
    .join('; ') || 'N/A';

  try {

    const goalDescriptions: Record<string, string> = {
      gain_muscle: 'Muscle Gain (gain_muscle) — targeted bodyweight gain (~0.25% - 0.5%/week, ~0.3% default starting point) to support hypertrophy and strength without excessive fat gain',
      gain_weight: 'Weight Gain (gain_muscle) — targeted bodyweight gain (~0.25% - 0.5%/week, ~0.3% default starting point) to support hypertrophy and strength',
      lose_fat: 'Fat Loss (lose_fat) — targeted bodyweight loss (~0.5% - 1.0%/week, ~0.5% default) with modest sustainable deficit (10% - 20%) while protecting lean muscle mass',
      lose_weight: 'Weight Loss (lose_fat) — targeted bodyweight loss (~0.5% - 1.0%/week, ~0.5% default) with modest sustainable deficit (10% - 20%) while protecting lean muscle mass',
      maintain_weight: 'Maintain Weight (maintain_weight) — maintain current bodyweight (~0% change) with balanced nutrition around maintenance/TDEE',
      improve_fitness: 'Improve Fitness (improve_fitness) — performance and athletic support goal around maintenance/TDEE (~0% change), prioritizing training fuel and recovery',
    };
    const goalText = goalDescriptions[onboardingData.goal as string] || onboardingData.goal;

    const prompt = `
You are FitBee's precision nutrition estimator.
Estimate realistic, highly personalized daily calorie and macronutrient targets based on the user's complete profile.
The numbers must be tailored recommendations reasoning across all profile factors together, NOT rigid universal formulas.

### 1. ESTIMATING MAINTENANCE (TDEE)
- Base Metabolic Rate (BMR) via Mifflin-St Jeor:
  * Male: 10 * weight_kg + 6.25 * height_cm - 5 * age + 5
  * Female: 10 * weight_kg + 6.25 * height_cm - 5 * age - 161
  * Other: 10 * weight_kg + 6.25 * height_cm - 5 * age - 78
- Activity Multiplier for maintenance calories (TDEE):
  * sedentary = 1.2, light = 1.375, moderate = 1.55, active = 1.725

### 2. GOAL-SPECIFIC GUIDELINES (Use as guidelines for reasoning, NOT universal fixed formulas):

* GAIN MUSCLE (gain_muscle):
  - Target bodyweight trend: ~0.25% to 0.5% bodyweight gain per week (use ~0.3%/week as the normal/default starting point).
  - IMPORTANT: This represents overall bodyweight gain, NOT guaranteed muscle-tissue gain. Do NOT make claims of guaranteed muscle gain per month (such as claiming a fixed 1.3 kg muscle/month).
  - Calorie approach: Modest surplus, roughly +5% to +15% above estimated maintenance calories.
    * Prefer the lower/middle part of this range (+5% to +10%) if the target weight is only slightly above current weight, or for older users or lower activity.
    * Avoid blindly applying a fixed +300 kcal to every user.
  - Protein: 1.6 to 2.2 g/kg bodyweight/day (practical default around 1.8 to 2.0 g/kg).
  - Fat: Nutritionally reasonable (0.8 to 1.0 g/kg, 20% to 35% of total calories). Carbs make up the remaining calories to fuel training.

* LOSE FAT (lose_fat):
  - Target bodyweight trend: ~0.5% to 1.0% bodyweight loss per week (use ~0.5%/week as the conservative default).
  - Do NOT automatically choose the most aggressive rate.
  - Calorie approach: Modest deficit, roughly 10% to 20% below estimated maintenance calories.
    * Choose the deficit based on current weight, target weight, age, sex, and activity level.
    * If target weight is substantially lower, avoid creating an excessively aggressive deficit just because the delta is large.
    * Avoid blindly applying a fixed -500 kcal deficit to everyone.
  - Protein: 1.8 to 2.2 g/kg bodyweight/day (prefer the higher end to protect lean muscle in a deficit).
  - Fat: Nutritionally adequate (0.8 to 1.0 g/kg, 20% to 35% of calories, minimum 30g). Carbs fill the remaining calories.

* MAINTAIN WEIGHT (maintain_weight):
  - Target bodyweight trend: ~0% bodyweight change/week.
  - Calorie approach: Around estimated maintenance (TDEE). Do NOT intentionally create a significant surplus or deficit.
  - Protein: 1.6 to 2.0 g/kg bodyweight/day (default ~1.8 g/kg).
  - Fat: Reasonable (0.8 to 1.0 g/kg, 20% to 35% of calories), carbs fill the rest.

* IMPROVE FITNESS (improve_fitness):
  - Treat primarily as a performance/fitness-support goal, NOT a weight-loss goal.
  - Target bodyweight trend: ~0% bodyweight change/week.
  - Calorie approach: Around estimated maintenance (TDEE). If activity level is high (e.g., active) and indicates greater energy requirements, make a modest upward adjustment rather than forcing strict maintenance.
  - Protein: 1.6 to 2.0 g/kg bodyweight/day (default ~1.8 g/kg).
  - Prioritize sufficient carbohydrates to support activity, training, and glycogen replenishment after protein and fat are accounted for.

### 3. IMPORTANT PERSONALIZATION & HOLISTIC REASONING
Use all profile data together:
- Sex & Age: Consider age and sex when deciding how aggressive the surplus or deficit should be.
- Current Weight vs. Target Weight:
  * If current and target weight are effectively the same (delta < 1 kg), prioritize maintenance/performance rather than forcing weight change.
  * If gaining muscle but target weight is only slightly above current weight, use a gentle surplus (+5% to +8%).
  * If losing fat and target weight is far below, keep the deficit sustainable (10% to 18%) rather than extreme.
- Activity Level & Training Context: Account for energy burn and prioritize carbs when training volume is high.
- The final numbers should be personalized estimates, not rigid promises.

### 4. SAFETY FLOORS & CONSTRAINTS
- Calorie floors: Absolute minimum 1200 kcal/day for females, 1500 kcal/day for males, 1350 kcal/day for other.
- Fat floor: Minimum 30g/day (and between 20% and 35% of total calories).
- Carbohydrate floor: Minimum 50g/day.
- Practical rounding: Round calories to nearest 10 kcal, protein, carbs, and fat to whole grams.

USER PROFILE:
- Sex / Gender: ${onboardingData.gender}
- Age: ${onboardingData.age} years
- Height: ${onboardingData.height_cm} cm
- Current Weight: ${onboardingData.weight_kg} kg
- Target Weight: ${onboardingData.target_weight_kg || onboardingData.weight_kg} kg
- Goal: ${goalText}
- Activity Level: ${onboardingData.activity_level} (sedentary / light / moderate / active)
- Training Location: ${onboardingData.training_location}
- Equipment Available: ${equipmentList}
- Equipment Details: ${equipmentDetailsStr}

Return ONLY a JSON object with these exact keys:
{
  "calories": <integer daily calories rounded to nearest 10>,
  "protein": <integer daily protein in grams>,
  "carbs": <integer daily carbohydrates in grams>,
  "fat": <integer daily fat in grams>
}

Do not include any other text. Return only the JSON object.
`;

    const rawText = await generateContent(prompt);
    const cleanedText = cleanJsonResponseText(rawText);
    const parsed = JSON.parse(cleanedText);

    // Validate parsed numbers against safety thresholds & goal/TDEE invariants
    const cal = Number(parsed.calories);
    const pro = Number(parsed.protein);
    const car = Number(parsed.carbs);
    const fat = Number(parsed.fat);

    if (isNaN(cal) || cal < 1000 || isNaN(pro) || pro < 40 || isNaN(car) || car < 30 || isNaN(fat) || fat < 20) {
      console.warn('Gemini returned out-of-bound nutrition targets, falling back to deterministic calculations.');
      return calculateDeterministicTargets(onboardingData);
    }

    const det = calculateDeterministicTargets(onboardingData);
    const validated = validateAndEnforceRecommendationInvariants({
      profile: {
        sex: onboardingData.gender,
        gender: onboardingData.gender,
        age: onboardingData.age || 25,
        height: onboardingData.height_cm || 170,
        current_weight: onboardingData.weight_kg || 70,
        target_weight: onboardingData.target_weight_kg || onboardingData.weight_kg,
        goal: onboardingData.goal,
        activity_level: onboardingData.activity_level || 'moderate',
      },
      tdee: det.tdee || 2000,
      recommended_calories: cal,
      recommended_protein_g: pro,
      recommended_carbs_g: car,
      recommended_fat_g: fat,
      statement_ids: ['calories_on_track'],
    });

    return {
      calories: validated.recommended_calories,
      protein: validated.recommended_protein_g,
      carbs: validated.recommended_carbs_g,
      fat: validated.recommended_fat_g,
      tdee: det.tdee,
      recommended_template_name: det.recommended_template_name,
    };
  } catch (error: any) {
    console.error('Gemini Target Estimation Error:', error);
    console.warn('Falling back to deterministic macro estimation after Gemini error.');
    return calculateDeterministicTargets(onboardingData);
  }
}

/**
 * 2. Natural Language & Multimodal Food Meal Parser
 * Supports:
 * - text_only -> routes to fast Free-Tier Lite models
 * - image_only -> routes to strongest Free-Tier multimodal reasoning model (e.g. 4-hydrogen)
 * - image_and_text -> routes to balanced Flash models combining plate scale + user overrides
 */
export interface MultimodalMealInput {
  description?: string;
  image?: GeminiImagePayload;
}

export interface MultimodalMealParseResult extends GeminiMealParseResponse {
  mealSummaryLabel: string;
}

export async function parseMealMultimodal(
  input: MultimodalMealInput
): Promise<MultimodalMealParseResult> {
  const cleanDesc = (input.description || '').trim();
  const hasText = cleanDesc.length > 0;
  const hasImage = Boolean(input.image);

  if (!hasText && !hasImage) {
    throw new Error('Enter a meal description or attach a food photo.');
  }

  const taskMode: GeminiTaskMode = hasImage && hasText ? 'image_and_text' : hasImage ? 'image_only' : 'text_only';

  let prompt: string;
  if (hasImage && hasText) {
    prompt = `
You are a precision food nutrition analyzer combining visual plate inspection with user notes.
Analyze the attached meal photo AND the user's description together.
- Use the photo to identify every visible item, side dish, piece count, and approximate bowl/plate volume/grams.
- Treat the user's written notes as authoritative ground truth for cooking method, hidden fats/oils/ghee/sugar, exact ingredient type, and portion eaten.

User Notes: "${cleanDesc}"

Output strict JSON matching:
{
  "is_food_present": true,
  "meal_title": "Short 3-6 word meal summary",
  "foods": [
    {
      "name": "Exact Food Name",
      "quantity": "Estimated portion (e.g., 2 medium ~80g, 1 bowl ~220g)",
      "calories": number (integer kcal),
      "protein": number (integer g),
      "carbs": number (integer g),
      "fat": number (integer g)
    }
  ],
  "totals": {
    "calories": number,
    "protein": number,
    "carbs": number,
    "fat": number
  }
}
If the image contains no recognizable food or drink at all, return {"is_food_present": false, "meal_title": "No food detected", "foods": [], "totals": {"calories": 0, "protein": 0, "carbs": 0, "fat": 0}}.
`;
  } else if (hasImage) {
    prompt = `
You are a precision visual food nutrition analyzer.
Examine the attached photo carefully: identify every distinct food or beverage item on the plate/bowl/cup, estimate realistic portion quantities using plate/utensil proportions as spatial scale, and compute calories and macronutrients per item.

Output strict JSON matching:
{
  "is_food_present": true,
  "meal_title": "Short descriptive meal title (e.g., Chicken Curry & 2 Rotis)",
  "foods": [
    {
      "name": "Exact Food Name",
      "quantity": "Estimated portion (e.g., 1 bowl ~200g, 2 rotis)",
      "calories": number (integer kcal),
      "protein": number (integer g),
      "carbs": number (integer g),
      "fat": number (integer g)
    }
  ],
  "totals": {
    "calories": number,
    "protein": number,
    "carbs": number,
    "fat": number
  }
}
If the image contains no recognizable food or drink at all, return {"is_food_present": false, "meal_title": "No food detected", "foods": [], "totals": {"calories": 0, "protein": 0, "carbs": 0, "fat": 0}}.
`;
  } else {
    prompt = `
You are a precision food nutrition database parser.
Parse the user's meal description text into itemized food entries and calculate macro totals.

Meal Description: "${cleanDesc}"

Output JSON schema strictly matching:
{
  "meal_title": "Short meal title",
  "foods": [
    {
      "name": "Exact Food Name",
      "quantity": "Exact Portion Quantity (e.g., 2 medium / 250ml / 150g)",
      "calories": number (integer calories in kcal),
      "protein": number (integer protein in grams),
      "carbs": number (integer carbohydrates in grams),
      "fat": number (integer fat in grams)
    }
  ],
  "totals": {
    "calories": number (sum of calories),
    "protein": number (sum of protein),
    "carbs": number (sum of carbs),
    "fat": number (sum of fat)
  }
}
`;
  }

  try {
    const rawText = await generateContent({
      prompt,
      image: input.image,
      taskMode,
    });
    const cleanedText = cleanJsonResponseText(rawText);

    if (!cleanedText) {
      throw new Error('Gemini API returned an empty response.');
    }

    const parsedRaw = JSON.parse(cleanedText);
    if (parsedRaw?.is_food_present === false) {
      throw new Error('No recognizable food found in the photo. Please take a clearer meal photo or add text notes.');
    }

    const rawFoods = parsedRaw?.foods || parsedRaw?.items || (Array.isArray(parsedRaw) ? parsedRaw : []);

    if (!Array.isArray(rawFoods) || rawFoods.length === 0) {
      throw new Error('Gemini API did not detect any food items.');
    }

    const foods: GeminiParsedMealItem[] = rawFoods.map((f: any) => {
      const protein = Math.max(0, Math.round(parseNumericField(f.protein ?? f.protein_g ?? f.proteins ?? 0)));
      const carbs = Math.max(0, Math.round(parseNumericField(f.carbs ?? f.carbs_g ?? f.carbohydrates ?? 0)));
      const fat = Math.max(0, Math.round(parseNumericField(f.fat ?? f.fat_g ?? f.fats ?? 0)));
      let calories = Math.max(0, Math.round(parseNumericField(f.calories ?? f.cal ?? 0)));
      const macroCalories = protein * 4 + carbs * 4 + fat * 9;
      if (calories === 0 && macroCalories > 0) {
        calories = macroCalories;
      }
      return {
        name: String(f.name || f.food || f.item || 'Food Item'),
        quantity: String(f.quantity || f.portion || f.amount || '1 serving'),
        calories,
        protein,
        carbs,
        fat,
      };
    });

    const totals = {
      calories: foods.reduce((sum, item) => sum + item.calories, 0),
      protein: foods.reduce((sum, item) => sum + item.protein, 0),
      carbs: foods.reduce((sum, item) => sum + item.carbs, 0),
      fat: foods.reduce((sum, item) => sum + item.fat, 0),
    };

    const inferredTitle =
      typeof parsedRaw?.meal_title === 'string' && parsedRaw.meal_title.trim()
        ? parsedRaw.meal_title.trim()
        : foods.map((f) => f.name).slice(0, 3).join(', ');

    const mealSummaryLabel = hasText
      ? cleanDesc
      : inferredTitle || 'Photo Meal Entry';

    return { foods, totals, mealSummaryLabel };
  } catch (error: any) {
    console.error('Gemini Meal Parsing Error details:', error);

    let userFriendlyError = 'Failed to parse meal.';

    if (error instanceof SyntaxError) {
      userFriendlyError = `Gemini response could not be parsed as valid JSON: ${error.message}`;
    } else if (error?.status === 503 || error?.message?.includes('503') || error?.message?.includes('not configured')) {
      userFriendlyError = 'AI meal parsing service is currently unavailable. Please enter items manually.';
    } else if (error?.message?.includes('QUOTA_EXCEEDED') || error?.status === 429) {
      userFriendlyError = 'Gemini API Rate Limit / Quota Exceeded. Please wait a moment and try again.';
    } else if (error?.message) {
      userFriendlyError = `Gemini API Error: ${error.message}`;
    } else {
      userFriendlyError = `Gemini API Error: ${String(error)}`;
    }

    throw new Error(userFriendlyError);
  }
}

export async function parseMealText(mealDescription: string): Promise<GeminiMealParseResponse> {
  const res = await parseMealMultimodal({ description: mealDescription });
  return { foods: res.foods, totals: res.totals };
}

import type { WeeklyAdherenceSummary } from './nutritionHistoryService';

export interface LongitudinalRecommendationInput {
  profile: {
    sex?: string;
    gender?: string;
    age: number;
    height: number;
    current_weight: number;
    target_weight?: number;
    goal: string;
    activity_level: string;
  };
  active_target: {
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    source: 'onboarding' | 'gemini_recommendation' | 'user_override';
  };
  recent_updates: Array<{
    date: string;
    weight: number;
    previous_weight?: number;
    target_calories_at_time: number;
    target_protein_at_time: number;
    target_carbs_at_time: number;
    target_fat_at_time: number;
    target_source_at_time?: string;
    user_action?: string;
  }>;
  adherence_history?: WeeklyAdherenceSummary[];
}

export interface LongitudinalRecommendationResult {
  recommended_calories: number;
  recommended_protein_g: number;
  recommended_carbs_g: number;
  recommended_fat_g: number;
  statement_ids: string[];
}

export type GoalDirection = 'WEIGHT_LOSS' | 'WEIGHT_GAIN' | 'MAINTENANCE' | 'FITNESS_RECOMP';

/**
 * Authoritative Single Source of Truth for Goal Direction.
 * Never infer goal direction from the final calorie number.
 */
export function resolveGoalDirection(goal?: string): GoalDirection {
  const g = (goal || '').toLowerCase().trim();
  if (
    g === 'gain_muscle' ||
    g === 'gain_weight' ||
    g.includes('gain') ||
    g.includes('hypertrophy') ||
    g.includes('muscle')
  ) {
    return 'WEIGHT_GAIN';
  }
  if (
    g === 'lose_fat' ||
    g === 'lose_weight' ||
    g.includes('lose') ||
    g.includes('lean') ||
    g.includes('deficit')
  ) {
    return 'WEIGHT_LOSS';
  }
  if (g === 'improve_fitness' || g.includes('fitness') || g.includes('energy')) {
    return 'FITNESS_RECOMP';
  }
  return 'MAINTENANCE';
}

/**
 * Strict invariant verification and repair layer.
 * Guarantees that neither Gemini nor fallbacks can ever produce a calorie target or statements
 * contradictory to the user's authoritative goal direction.
 */
export function validateAndEnforceRecommendationInvariants(params: {
  profile: {
    sex?: string;
    gender?: string;
    age: number;
    height: number;
    current_weight: number;
    target_weight?: number;
    goal: string;
    activity_level: string;
  };
  tdee: number;
  recommended_calories: number;
  recommended_protein_g: number;
  recommended_carbs_g: number;
  recommended_fat_g: number;
  statement_ids: string[];
}): LongitudinalRecommendationResult {
  const { profile, tdee } = params;
  let calories = Math.round(params.recommended_calories);
  let protein = Math.round(params.recommended_protein_g);
  let fat = Math.round(params.recommended_fat_g);
  let carbs = Math.round(params.recommended_carbs_g);
  let statementIds = [...(params.statement_ids || [])];

  const direction = resolveGoalDirection(profile.goal);
  const userSex = (profile.sex || profile.gender || 'other').toLowerCase();
  const minFloor = getMinCalorieFloor(userSex);
  const currentWeight = Math.max(30, Number(profile.current_weight) || 70);

  // ── 1. Invariant: Goal Direction vs Calories & TDEE ──
  if (direction === 'WEIGHT_GAIN') {
    // For WEIGHT_GAIN, calories MUST NOT be below TDEE!
    // Minimum surplus is at least +3% to +5% above TDEE, or TDEE + 50 kcal.
    const minGainCalories = Math.max(minFloor, Math.round(tdee * 1.03));
    if (calories < minGainCalories) {
      console.warn(
        `FitBee Guardrail: Calorie target ${calories} was below required gain threshold (${minGainCalories}) for goal ${profile.goal}. Repaired to surplus.`
      );
      calories = Math.max(minGainCalories, Math.round(tdee * 1.05));
    }

    // Invariant: Filter out conflicting weight-loss statement IDs
    const forbiddenForGain = new Set([
      'calories_decrease',
      'fat_loss_sustainable',
      'calories_deficit_sustainable',
      'calories_maintain_tdee',
    ]);
    statementIds = statementIds.filter((id) => !forbiddenForGain.has(id));

    // Ensure at least one gain-aligned statement
    const hasGainStatement = statementIds.some(
      (id) => id === 'calories_increase' || id === 'muscle_gain_sustainable' || id === 'calories_surplus_controlled' || id === 'calories_slight_trim'
    );
    if (!hasGainStatement) {
      statementIds.unshift(calories > tdee + 150 ? 'calories_increase' : 'muscle_gain_sustainable');
    }
  } else if (direction === 'WEIGHT_LOSS') {
    // For WEIGHT_LOSS, calories MUST be in a deficit below TDEE!
    // Minimum deficit is at least -50 kcal below TDEE, bounded down to minFloor.
    const maxLossCalories = Math.max(minFloor, Math.round(tdee - 50));
    if (calories > maxLossCalories) {
      console.warn(
        `FitBee Guardrail: Calorie target ${calories} was above deficit threshold (${maxLossCalories}) for goal ${profile.goal}. Repaired to deficit.`
      );
      calories = Math.max(minFloor, Math.round(tdee * 0.85));
    }

    // Invariant: Filter out conflicting weight-gain statement IDs
    const forbiddenForLoss = new Set([
      'calories_increase',
      'muscle_gain_sustainable',
      'calories_surplus_controlled',
      'calories_slight_trim',
      'calories_maintain_tdee',
    ]);
    statementIds = statementIds.filter((id) => !forbiddenForLoss.has(id));

    // Ensure at least one loss-aligned statement
    const hasLossStatement = statementIds.some(
      (id) => id === 'calories_decrease' || id === 'fat_loss_sustainable' || id === 'calories_deficit_sustainable'
    );
    if (!hasLossStatement) {
      statementIds.unshift('fat_loss_sustainable');
    }
  } else {
    // MAINTENANCE or FITNESS_RECOMP: Must be near TDEE
    if (Math.abs(calories - tdee) > 250) {
      calories = Math.round(tdee);
    }
    const forbiddenForMaint = new Set(['calories_decrease', 'calories_increase', 'fat_loss_sustainable', 'muscle_gain_sustainable']);
    statementIds = statementIds.filter((id) => !forbiddenForMaint.has(id));
    if (statementIds.length === 0) {
      statementIds.push('calories_maintain_tdee', 'protein_appropriate');
    }
  }

  // ── 2. Invariant: Macro Floors & Mathematical Consistency ──
  // Protein: between 1.4 and 2.6 g/kg
  const minProtein = Math.max(50, Math.round(currentWeight * 1.4));
  const maxProtein = Math.max(minProtein, Math.round(currentWeight * 2.6));
  protein = Math.min(Math.max(protein, minProtein), maxProtein);

  // Fat: 20% to 35% of calories, minimum 30g
  const minFat = Math.max(MIN_FAT_GRAMS, Math.round((calories * 0.20) / 9));
  const maxFat = Math.max(minFat, Math.round((calories * 0.35) / 9));
  fat = Math.min(Math.max(fat, minFat), maxFat);

  // Carbs: Recomputed to perfectly absorb remaining energy
  const remainingCal = calories - (protein * 4) - (fat * 9);
  carbs = Math.max(MIN_CARBS_GRAMS, Math.round(remainingCal / 4));

  // Round calories to nearest 10 for clean UX
  calories = Math.round((protein * 4 + carbs * 4 + fat * 9) / 10) * 10;

  // Enforce 1-3 statement IDs
  const finalStatementIds = statementIds.filter((id) => Boolean(PREDEFINED_STATEMENTS[id])).slice(0, 3);
  if (finalStatementIds.length === 0) {
    finalStatementIds.push('calories_on_track', 'protein_appropriate');
  }

  return {
    recommended_calories: calories,
    recommended_protein_g: protein,
    recommended_carbs_g: carbs,
    recommended_fat_g: fat,
    statement_ids: finalStatementIds,
  };
}

/**
 * Deterministic fallback for longitudinal recommendations when Gemini is offline or unavailable.
 */
export function fallbackLongitudinalRecommendation(
  input: LongitudinalRecommendationInput
): LongitudinalRecommendationResult {
  const { profile, active_target, recent_updates, adherence_history } = input;
  const userSex = (profile.sex || profile.gender || 'other').toLowerCase();
  const goal = profile.goal || 'maintain_weight';
  const currentWeight = profile.current_weight || 70;

  // Calculate baseline targets for current weight
  const baseline = calculateDeterministicTargets({
    gender: (userSex === 'male' || userSex === 'female') ? userSex : 'other',
    age: profile.age || 25,
    height_cm: profile.height || 170,
    weight_kg: currentWeight,
    target_weight_kg: profile.target_weight,
    goal: goal as any,
    activity_level: (profile.activity_level as any) || 'moderate',
  });

  const statement_ids: string[] = [];
  let recommended_calories = baseline.calories;
  let recommended_protein_g = baseline.protein;
  let recommended_carbs_g = baseline.carbs;
  let recommended_fat_g = baseline.fat;
  const baselineTdee = baseline.tdee || (userSex === 'female' ? 1800 : 2200);

  // Check adherence context if available
  const hasAdherence = adherence_history && adherence_history.length > 0;
  const isInsufficientOrLowAdherence = hasAdherence && adherence_history.every(
    (w) => w.classification === 'INSUFFICIENT_DATA' || w.classification === 'LOW_ADHERENCE' || w.classification === 'PARTIAL_ADHERENCE'
  );

  if (!recent_updates || recent_updates.length <= 1) {
    statement_ids.push('insufficient_history', 'calories_on_track', 'protein_appropriate');
  } else if (isInsufficientOrLowAdherence) {
    // CRITICAL GUARDRAIL: Do not adjust target solely from weight change if user did not follow the plan!
    recommended_calories = active_target.calories;
    recommended_protein_g = active_target.protein_g;
    recommended_carbs_g = active_target.carbs_g;
    recommended_fat_g = active_target.fat_g;

    const isAllMissingData = adherence_history.every((w) => w.classification === 'INSUFFICIENT_DATA');
    if (isAllMissingData) {
      statement_ids.push('insufficient_logging_data', 'keep_target_collect_data');
    } else {
      statement_ids.push('insufficient_adherence', 'keep_target_collect_data');
    }
  } else {
    // User followed plan with high adherence (or adherence data not passed)
    const latest = recent_updates[recent_updates.length - 1];
    const prev = recent_updates[recent_updates.length - 2] || latest;
    const delta = latest.weight - (prev.weight || latest.weight);

    const baseCal = active_target.calories > 0 ? active_target.calories : baseline.calories;
    const minFloor = getMinCalorieFloor(userSex);
    if (goal === 'lose_fat' || goal === 'lose_weight') {
      if (delta > 0.2) {
        statement_ids.push('progress_opposite_goal', 'calories_decrease', 'protein_appropriate');
        recommended_calories = Math.max(baseCal - 100, minFloor);
      } else if (delta >= -0.1) {
        statement_ids.push('progress_slower', 'calories_decrease', 'protein_appropriate');
        recommended_calories = Math.max(baseCal - 100, minFloor);
      } else if (delta < -1.2) {
        statement_ids.push('progress_faster', 'calories_increase', 'fat_loss_sustainable');
        recommended_calories = Math.min(baseCal + 100, Math.round(baselineTdee * 0.95));
      } else {
        statement_ids.push('high_adherence_on_track', 'progress_on_track', 'calories_on_track');
        recommended_calories = baseCal;
      }
    } else if (goal === 'gain_muscle' || goal === 'gain_weight') {
      if (delta < -0.2) {
        statement_ids.push('progress_opposite_goal', 'calories_increase', 'protein_appropriate');
        recommended_calories = baseCal + 150;
      } else if (delta <= 0.05) {
        statement_ids.push('progress_plateau', 'calories_increase', 'protein_appropriate');
        recommended_calories = baseCal + 100;
      } else if (delta > 0.8) {
        statement_ids.push('progress_faster', 'calories_slight_trim', 'muscle_gain_sustainable');
        recommended_calories = Math.max(baseCal - 100, Math.round(baselineTdee * 1.03));
      } else {
        statement_ids.push('high_adherence_on_track', 'progress_on_track', 'calories_on_track');
        recommended_calories = baseCal;
      }
    } else {
      recommended_calories = baseCal;
      if (Math.abs(delta) < 0.5) {
        statement_ids.push('stable_trend', 'calories_maintain_tdee', 'protein_appropriate');
      } else {
        statement_ids.push('calories_maintain_tdee', 'protein_appropriate');
      }
    }

    // Re-adjust carbs for calorie change
    const remainingCal = recommended_calories - (recommended_protein_g * 4) - (recommended_fat_g * 9);
    recommended_carbs_g = Math.max(MIN_CARBS_GRAMS, Math.round(remainingCal / 4));
  }

  // Preserve user custom macro ratios if previous source was user_override and calories match reasonably
  if (active_target.source === 'user_override') {
    statement_ids.push('carbs_adjusted');
  }

  // Guarantee strict invariants
  return validateAndEnforceRecommendationInvariants({
    profile: {
      sex: userSex,
      gender: userSex,
      age: profile.age || 25,
      height: profile.height || 170,
      current_weight: currentWeight,
      target_weight: profile.target_weight,
      goal,
      activity_level: profile.activity_level || 'moderate',
    },
    tdee: baselineTdee,
    recommended_calories,
    recommended_protein_g,
    recommended_carbs_g,
    recommended_fat_g,
    statement_ids,
  });
}

/**
 * Recommends longitudinal nutrition targets based on user profile and up to 6 recent check-ins.
 *
 * CRITICAL TOKEN CONSERVATION DESIGN:
 * Gemini outputs ZERO natural language text. It returns strictly a compact JSON with
 * recommended calories/macros and 1-3 statement_ids from the predefined FitBee library.
 * "Gemini chooses, FitBee speaks."
 */
export async function recommendLongitudinalTargets(
  input: LongitudinalRecommendationInput
): Promise<LongitudinalRecommendationResult> {
  try {
    const { profile, active_target, recent_updates, adherence_history } = input;
    const userSex = profile.sex || profile.gender || 'unspecified';

    // Format recent updates chronologically (oldest to newest, max 6)
    const updatesList = (recent_updates || []).slice(-6);
    const updatesFormatted = updatesList.length > 0
      ? updatesList.map((u, idx) => {
          const deltaStr = u.previous_weight !== undefined
            ? ` (${u.weight >= u.previous_weight ? '+' : ''}${(u.weight - u.previous_weight).toFixed(1)}kg vs previous)`
            : '';
          const actionStr = u.user_action ? `, Action: ${u.user_action}` : '';
          const sourceStr = u.target_source_at_time ? `, Source: ${u.target_source_at_time}` : '';
          return `Check-in ${idx + 1} [${u.date}]: Weight: ${u.weight}kg${deltaStr}, Target: ${u.target_calories_at_time}kcal (P:${u.target_protein_at_time}g, C:${u.target_carbs_at_time}g, F:${u.target_fat_at_time}g${sourceStr}${actionStr})`;
        }).join('\n')
      : 'No prior historical check-ins (initial weight update event).';

    // Format weekly adherence summaries chronologically
    const adherenceFormatted = (adherence_history && adherence_history.length > 0)
      ? adherence_history.map((w) => {
          return `Week ${w.weekIndex} [${w.startDate} to ${w.endDate}]:
- Target: ${w.targetCalories} kcal (P: ${w.targetProtein}g, C: ${w.targetCarbs}g, F: ${w.targetFat}g)
- Actual Logged Intake: ${w.daysLogged > 0 ? `${w.actualAvgCalories} kcal/day (P: ${w.actualAvgProtein}g, C: ${w.actualAvgCarbs}g, F: ${w.actualAvgFat}g)` : 'No nutrition logged'}
- Calorie Adherence: ${w.adherencePercentStr}
- Logging Coverage: ${w.daysLogged}/${w.daysInWeek} days logged
- Adherence Classification: ${w.classification}`;
        }).join('\n\n')
      : 'No weekly nutrition adherence history available.';

    const statementsList = formatStatementsForPrompt();

    const prompt = `
You are FitBee's precision nutrition intelligence engine.
Analyze the user's profile, active nutrition targets, recent bodyweight check-in history, and weekly nutrition adherence to recommend updated daily targets.

USER PROFILE:
- Sex: ${userSex}
- Age: ${profile.age}
- Height: ${profile.height} cm
- Current Weight: ${profile.current_weight} kg
- Target Weight: ${profile.target_weight ? `${profile.target_weight} kg` : 'Not specified'}
- Goal: ${profile.goal}
- Activity Level: ${profile.activity_level}

ACTIVE NUTRITION TARGET:
- Calories: ${active_target.calories} kcal
- Protein: ${active_target.protein_g} g
- Carbs: ${active_target.carbs_g} g
- Fat: ${active_target.fat_g} g
- Target Source: ${active_target.source} (${active_target.source === 'user_override' ? 'User manually customized this target' : 'Generated by FitBee'})

RECENT CHECK-IN HISTORY (Oldest to Newest, max 6):
${updatesFormatted}

NUTRITION ADHERENCE HISTORY (All weeks within evaluation period):
${adherenceFormatted}

PHYSIOLOGICAL & ADHERENCE RULES (CRITICAL):
1. EVALUATE NUTRITION ADHERENCE BEFORE RECALIBRATING TARGETS:
   - Do NOT evaluate a calorie target solely from bodyweight change!
   - First determine whether the user actually followed the recommended target during the evaluation period.
   - If weekly adherence is 'INSUFFICIENT_DATA', 'LOW_ADHERENCE', or 'PARTIAL_ADHERENCE' (e.g. intake substantially differed from target or few days were logged):
     DO NOT change the calorie target solely because weight changed! The user did not test the target sufficiently.
     Select 'insufficient_adherence' or 'insufficient_logging_data' and 'keep_target_collect_data', and KEEP recommended_calories = active target calories (${active_target.calories}).
   - If weekly adherence is 'HIGH_ADHERENCE' (user actually followed the plan within ~90%-110%):
     a) Progress on track: If weight change matches expected rate (e.g. steady +0.2-0.3kg/wk for gain, -0.5% to 1.0% for loss), select 'high_adherence_on_track' and 'calories_on_track', and MAINTAIN the current target.
     b) Progress too fast: If gaining or losing materially faster than intended despite high adherence, recommend a modest adjustment (e.g. reduce calories by 100-200 kcal for gaining too fast, select 'progress_faster' and 'calories_decrease' or 'calories_slight_trim').
     c) Progress too slow / plateaued: If weight is stuck or moving opposite to goal despite high adherence, evaluate an adjustment (e.g. increase calories by 100-200 kcal to overcome plateau, select 'progress_plateau' or 'progress_slower' and 'calories_increase').

2. MISSING DATA HANDLING:
   - Days with no logs are NOT zero intake. They represent missing data.
   - If logging coverage is low (<4 days per week), classify as unreliable evidence and maintain current target.

3. HISTORICAL TARGET CHANGES:
   - If target calories changed between weeks, evaluate each week against its specific applicable target rather than retroactively applying the current target.

4. SAFE NUTRITIONAL FLOORS:
   - Female minimum: 1,200 kcal; Male minimum: 1,500 kcal.
   - Fat minimum: 30g (hormonal floor) and 20%-35% of calories.
   - Carbs minimum: 50g.
   - Protein: 1.6 - 2.2 g/kg of current bodyweight.

TOKEN RESTRICTION (CRITICAL):
DO NOT write any explanation sentences, paragraphs, markdown commentary, or analysis text.
FitBee speaks to the user using predefined statements. You only choose the IDs.

OUTPUT SCHEMA (JSON ONLY):
{
  "recommended_calories": number,
  "recommended_protein_g": number,
  "recommended_carbs_g": number,
  "recommended_fat_g": number,
  "statement_ids": ["id1", "id2"]
}

Select 1 to 3 statement_ids from this PREDEFINED STATEMENTS list:
${statementsList}
`;

    const rawText = await generateContent(prompt);
    const cleanedText = cleanJsonResponseText(rawText);

    if (!cleanedText) {
      throw new Error('Gemini returned an empty response.');
    }

    const parsed = JSON.parse(cleanedText);

    const rawCalories = Math.round(Number(parsed.recommended_calories || active_target.calories));
    const rawProtein = Math.round(Number(parsed.recommended_protein_g || active_target.protein_g));
    const rawCarbs = Math.round(Number(parsed.recommended_carbs_g || active_target.carbs_g));
    const rawFat = Math.round(Number(parsed.recommended_fat_g || active_target.fat_g));

    // Validate statement_ids against library
    const rawIds: string[] = Array.isArray(parsed.statement_ids) ? parsed.statement_ids : [];
    const validIds = rawIds.filter((id) => Boolean(PREDEFINED_STATEMENTS[id]));

    // Application-Level Guardrail Enforcement:
    // If adherence is INSUFFICIENT_DATA or LOW_ADHERENCE / PARTIAL_ADHERENCE across the period,
    // the target cannot be reliably evaluated and must NOT be recalibrated!
    const hasAdherence = adherence_history && adherence_history.length > 0;
    const isAllInsufficientOrLow = hasAdherence && adherence_history.every(
      (w) => w.classification === 'INSUFFICIENT_DATA' || w.classification === 'LOW_ADHERENCE' || w.classification === 'PARTIAL_ADHERENCE'
    );

    let finalCalories = rawCalories;
    let finalProtein = rawProtein;
    let finalCarbs = rawCarbs;
    let finalFat = rawFat;
    let finalStatementIds = [...validIds];

    if (isAllInsufficientOrLow) {
      const hasInsufficientStatement = finalStatementIds.some((id) =>
        ['insufficient_adherence', 'insufficient_logging_data', 'keep_target_collect_data'].includes(id)
      );
      if (!hasInsufficientStatement) {
        const isDataMissing = adherence_history.every((w) => w.classification === 'INSUFFICIENT_DATA');
        finalStatementIds = [
          isDataMissing ? 'insufficient_logging_data' : 'insufficient_adherence',
          'keep_target_collect_data',
        ];
      }
      return {
        recommended_calories: active_target.calories,
        recommended_protein_g: active_target.protein_g,
        recommended_carbs_g: active_target.carbs_g,
        recommended_fat_g: active_target.fat_g,
        statement_ids: finalStatementIds.slice(0, 3),
      };
    }

    // Baseline calculation to obtain authoritative TDEE
    const baseline = calculateDeterministicTargets({
      gender: (userSex === 'male' || userSex === 'female') ? userSex : 'other',
      age: profile.age || 25,
      height_cm: profile.height || 170,
      weight_kg: profile.current_weight || 70,
      target_weight_kg: profile.target_weight,
      goal: profile.goal as any,
      activity_level: (profile.activity_level as any) || 'moderate',
    });
    const authoritativeTdee = baseline.tdee || (userSex === 'female' ? 1800 : 2200);

    // Filter, validate, and enforce application business rules
    return validateAndEnforceRecommendationInvariants({
      profile: {
        sex: userSex,
        gender: userSex,
        age: profile.age || 25,
        height: profile.height || 170,
        current_weight: profile.current_weight || 70,
        target_weight: profile.target_weight,
        goal: profile.goal,
        activity_level: profile.activity_level || 'moderate',
      },
      tdee: authoritativeTdee,
      recommended_calories: finalCalories,
      recommended_protein_g: finalProtein,
      recommended_carbs_g: finalCarbs,
      recommended_fat_g: finalFat,
      statement_ids: finalStatementIds,
    });
  } catch (error: any) {
    console.warn('FitBee: Gemini longitudinal recommendation error, falling back to deterministic calculation:', error?.message || error);
    return fallbackLongitudinalRecommendation(input);
  }
}

