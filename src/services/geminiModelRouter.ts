export type GeminiTaskMode = 'text_only' | 'image_only' | 'image_and_text';

export interface DiscoveredGeminiModel {
  name: string; // normalized short ID without "models/" prefix
  supportedGenerationMethods?: string[];
  displayName?: string;
}

export const EMERGENCY_BOOTSTRAP_MODELS: Record<GeminiTaskMode, string[]> = {
  text_only: ['gemini-flash-lite-latest', 'gemini-flash-latest'],
  image_only: ['gemini-flash-latest', 'gemini-flash-lite-latest'],
  image_and_text: ['gemini-flash-latest', 'gemini-flash-lite-latest'],
};

const NON_GENERATIVE_RE =
  /(-tts|-live|-transcribe|-image|nano-banana|embedding|imagen|veo|lyria|aqa|robotics|computer-use|decision|genie|omni|native-audio|translate)/i;

// Paid-only frontier tiers on Google AI Studio (0 Free Tier RPD)
const PAID_ONLY_RE = /(-pro\b|gemini-4-carbon|gemini-4-neon|gemini-4-argon|deep-think|\bultra\b)/i;

// Hard retired / dead legacy models
const RETIRED_RE = /^gemini-(1\.0|1\.5|2\.0)-/i;

export function normalizeModelId(rawName: string): string {
  return String(rawName || '')
    .trim()
    .replace(/^models\//i, '');
}

/**
 * Extracts sortable numeric version from model names like:
 * - gemini-4-hydrogen -> 4.0
 * - gemini-4.2-flash -> 4.2
 * - gemini-3.8-flash -> 3.8
 * - gemini-3.5-flash-lite -> 3.5
 * - gemini-2.5-flash-lite -> 2.5
 */
export function parseModelVersionScore(modelId: string): number {
  const m = modelId.match(/gemini-(\d+)(?:\.(\d+))?/i);
  if (!m) return 0;
  const major = Number(m[1]) || 0;
  const minor = Number(m[2] || 0);
  return major * 100 + minor;
}

export function isExperimentalOrPreview(modelId: string): boolean {
  return /-(exp|preview|experimental)\b/i.test(modelId) || /-\d{4,}$/i.test(modelId);
}

export function isRollingAlias(modelId: string): boolean {
  return /-latest$/i.test(modelId);
}

export function classifyModelFamily(
  modelId: string
): 'lite' | 'flash' | 'hydrogen' | 'other' {
  const lower = modelId.toLowerCase();
  if (lower.includes('flash-lite') || lower.includes('helium')) return 'lite';
  if (lower.includes('hydrogen')) return 'hydrogen';
  if (lower.includes('flash')) return 'flash';
  return 'other';
}

/**
 * Strictly filters `/v1beta/models` down to active, Free-Tier-eligible multimodal/text
 * models capable of `generateContent` JSON extraction, and ranks them by taskMode.
 */
export function filterAndRankFreeModels(
  rawModels: DiscoveredGeminiModel[],
  taskMode: GeminiTaskMode,
  deadModels?: ReadonlySet<string>,
  cooldownUntilByModel?: ReadonlyMap<string, number>,
  nowMs: number = Date.now()
): string[] {
  const uniqueIds = new Set<string>();

  for (const m of rawModels || []) {
    const id = normalizeModelId(m?.name);
    if (!id || !id.toLowerCase().startsWith('gemini-')) continue;

    if (
      Array.isArray(m.supportedGenerationMethods) &&
      m.supportedGenerationMethods.length > 0 &&
      !m.supportedGenerationMethods.includes('generateContent')
    ) {
      continue;
    }

    if (NON_GENERATIVE_RE.test(id)) continue;
    if (PAID_ONLY_RE.test(id)) continue;
    if (RETIRED_RE.test(id)) continue;
    if (deadModels?.has(id)) continue;
    if (classifyModelFamily(id) === 'other') continue;

    uniqueIds.add(id);
  }

  // Drop legacy gemini-2.5-* models when 3.x+ exists (2.5-flash reroutes to 3.5-flash-lite
  // and 2.5-flash-lite returns 404 on newer Google AI Studio projects)
  const hasGen3OrNewer = Array.from(uniqueIds).some((id) => parseModelVersionScore(id) >= 300);
  if (hasGen3OrNewer) {
    for (const id of Array.from(uniqueIds)) {
      if (id.startsWith('gemini-2.5-')) {
        uniqueIds.delete(id);
      }
    }
  }

  const tierWeight = (id: string): number => {
    const fam = classifyModelFamily(id);
    const lower = id.toLowerCase();
    // Stalled 3.5-3.8 non-lite non-preview Flash endpoints hang >15s on Free Tier; demote behind Hydrogen/Preview/Lite
    const isLegacyNonPreviewFlash3 = /^gemini-3\.[5-8]-flash$/i.test(lower);

    if (taskMode === 'text_only') {
      if (fam === 'lite' && !isRollingAlias(id)) return isExperimentalOrPreview(id) ? 1 : 0;
      if (fam === 'lite' && isRollingAlias(id)) return 2;
      if (lower === 'gemini-3-flash-preview') return 3;
      if (fam === 'hydrogen') return 4;
      if (fam === 'flash' && !isLegacyNonPreviewFlash3 && !isRollingAlias(id)) return 5;
      return isLegacyNonPreviewFlash3 ? 7 : 6;
    }

    if (taskMode === 'image_only') {
      // Strongest fast Free multimodal model first -> 3-flash-preview -> Lite -> slow Flash fallback
      if (fam === 'hydrogen') return isExperimentalOrPreview(id) ? 1 : 0;
      if (lower === 'gemini-3-flash-preview') return 2;
      if (fam === 'flash' && !isLegacyNonPreviewFlash3 && !isRollingAlias(id)) return 3;
      if (fam === 'lite' && !isRollingAlias(id)) return isExperimentalOrPreview(id) ? 5 : 4;
      if (fam === 'lite' && isRollingAlias(id)) return 6;
      return isLegacyNonPreviewFlash3 ? 8 : 7;
    }

    // image_and_text: Fast multimodal Preview / Hydrogen / Lite split before stalled Flash-only endpoints
    if (lower === 'gemini-3-flash-preview') return 0;
    if (fam === 'hydrogen') return isExperimentalOrPreview(id) ? 2 : 1;
    if (fam === 'flash' && !isLegacyNonPreviewFlash3 && !isRollingAlias(id)) return 3;
    if (fam === 'lite' && !isRollingAlias(id)) return isExperimentalOrPreview(id) ? 5 : 4;
    if (fam === 'lite' && isRollingAlias(id)) return 6;
    return isLegacyNonPreviewFlash3 ? 8 : 7;
  };

  const candidates = Array.from(uniqueIds);
  candidates.sort((a, b) => {
    const rankDiff = tierWeight(a) - tierWeight(b);
    if (rankDiff !== 0) return rankDiff;

    // Higher semantic version wins within same tier
    const verDiff = parseModelVersionScore(b) - parseModelVersionScore(a);
    if (verDiff !== 0) return verDiff;

    return a.localeCompare(b);
  });

  // Push models currently in 429 cooldown to the end (or filter out active healthy first)
  const healthy: string[] = [];
  const cooledDown: string[] = [];
  for (const id of candidates) {
    const until = cooldownUntilByModel?.get(id) ?? 0;
    if (until > nowMs) {
      cooledDown.push(id);
    } else {
      healthy.push(id);
    }
  }

  const ordered = [...healthy, ...cooledDown];
  if (ordered.length > 0) return ordered;

  return [...EMERGENCY_BOOTSTRAP_MODELS[taskMode]];
}

/**
 * Builds REST `:generateContent` `generationConfig` cleanly across Gemini 2.5, 3.x, and 4.x models.
 * Avoids cross-generation HTTP 400 traps (e.g. `thinkingLevel: MINIMAL` fails on 4-hydrogen/3.8-flash;
 * `thinkingBudget` fails on 4-hydrogen and 3.5-flash-lite).
 */
export function buildGenerationConfig(
  modelId: string,
  hasMedia: boolean,
  _taskMode: GeminiTaskMode,
  responseMimeType: string = 'application/json'
): Record<string, unknown> {
  const id = normalizeModelId(modelId).toLowerCase();
  const cfg: Record<string, unknown> = {
    responseMimeType: responseMimeType || 'application/json',
  };

  if (hasMedia) {
    // Global generationConfig.mediaResolution works across 2.5, 3.x, and 4 models without 400s
    cfg.mediaResolution = 'MEDIA_RESOLUTION_MEDIUM';
  }

  if (id.startsWith('gemini-2.5')) {
    cfg.thinkingConfig = { thinkingBudget: 0 };
  } else if (
    id.includes('flash-lite') ||
    id.includes('helium') ||
    id.startsWith('gemini-3.5') ||
    id.startsWith('gemini-3.6')
  ) {
    cfg.thinkingConfig = { thinkingLevel: 'MINIMAL' };
  } else {
    // Keep LOW thinking level across Hydrogen/3-flash-preview so vision responses stay fast (<6s)
    cfg.thinkingConfig = {
      thinkingLevel: 'LOW',
    };
  }

  return cfg;
}

export function inferTaskMode(hasPromptText: boolean, hasImage: boolean): GeminiTaskMode {
  if (hasImage && hasPromptText) return 'image_and_text';
  if (hasImage) return 'image_only';
  return 'text_only';
}
