import { buildPushPayload, PushMessage, PushSubscription, VapidKeys } from '@block65/webcrypto-web-push';
import { createClient } from '@supabase/supabase-js';
import {
  evaluateNotificationDecision,
  getUserLocalTimeInfo,
  EvaluationSlot,
  DEFAULT_NOTIFICATION_SLOTS,
  isHourInQuietHours,
} from './services/notificationEngine';
import {
  buildGenerationConfig,
  DiscoveredGeminiModel,
  filterAndRankFreeModels,
  GeminiTaskMode,
  inferTaskMode,
} from './services/geminiModelRouter';

export interface Env {
  ASSETS: {
    fetch: (request: Request | string) => Promise<Response>;
  };
  GEMINI_API_KEY?: string;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  CRON_SECRET?: string;
  ALLOW_DEV_NOTIF_TEST?: string;
}

export interface ScheduledEvent {
  cron: string;
  scheduledTime: number;
  type: string;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<any>): void;
  passThroughOnException(): void;
}

const DEFAULT_VAPID_SUBJECT = 'mailto:support@fitbee.com';
const DEFAULT_SUPABASE_URL = 'https://rbbaqzpfimffcgixyukr.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_L9KrnrVHAkBfHOPospS55A_cQOTr8II';

const CATALOG_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const CATALOG_CACHE_KEY = 'https://fitbee.internal/v1beta-models-catalog-v1';
const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BASE64_CHARS = 1_400_000; // ~1 MB binary payload guard for Workers Free CPU/RAM

let isolateModelCatalog: { models: DiscoveredGeminiModel[]; expiresAt: number } | null = null;
const deadModelsInIsolate = new Set<string>();
const cooldownUntilInIsolate = new Map<string, number>();

const ALLOWED_ORIGINS = new Set([
  'https://fitbee.veyro.workers.dev',
]);

function isAllowedOrigin(origin: string | null): origin is string {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('Origin');
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin',
  };
  if (isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(request: Request, data: any, status: number = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...getCorsHeaders(request),
    },
  });
}

class UpstreamGeminiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function fetchLiveGeminiCatalog(apiKey: string): Promise<DiscoveredGeminiModel[]> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      method: 'GET',
      headers: {
        'x-goog-api-key': apiKey,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      return [];
    }
    const payload: any = await res.json();
    if (!Array.isArray(payload?.models)) return [];
    return payload.models.map((m: any) => ({
      name: String(m?.name || ''),
      supportedGenerationMethods: Array.isArray(m?.supportedGenerationMethods)
        ? m.supportedGenerationMethods
        : [],
      displayName: m?.displayName,
    }));
  } catch {
    return [];
  } finally {
    clearTimeout(timeoutId);
  }
}

async function getCachedGeminiCatalog(
  apiKey: string,
  forceRefresh: boolean = false
): Promise<DiscoveredGeminiModel[]> {
  const now = Date.now();
  if (!forceRefresh && isolateModelCatalog && isolateModelCatalog.expiresAt > now) {
    return isolateModelCatalog.models;
  }

  const edgeCache = typeof caches !== 'undefined' ? (caches as any).default : null;
  if (!forceRefresh && edgeCache) {
    try {
      const cachedRes = await edgeCache.match(CATALOG_CACHE_KEY);
      if (cachedRes) {
        const cachedModels = (await cachedRes.json()) as DiscoveredGeminiModel[];
        if (Array.isArray(cachedModels) && cachedModels.length > 0) {
          isolateModelCatalog = { models: cachedModels, expiresAt: now + CATALOG_TTL_MS };
          return cachedModels;
        }
      }
    } catch {
      // Ignore edge cache read failures
    }
  }

  const freshModels = await fetchLiveGeminiCatalog(apiKey);
  if (freshModels.length > 0) {
    isolateModelCatalog = { models: freshModels, expiresAt: now + CATALOG_TTL_MS };
    if (edgeCache) {
      try {
        await edgeCache.put(
          CATALOG_CACHE_KEY,
          new Response(JSON.stringify(freshModels), {
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'public, max-age=21600',
            },
          })
        );
      } catch {
        // Ignore edge cache write failures
      }
    }
    return freshModels;
  }

  return isolateModelCatalog?.models || [];
}

interface CallGeminiInput {
  apiKey: string;
  prompt: string;
  image?: { mimeType: string; data: string };
  taskMode: GeminiTaskMode;
  responseMimeType?: string;
  ctx?: ExecutionContext;
}

/**
 * Smart Free-Tier Gemini Orchestra:
 * - Discovers active Google AI Studio models dynamically (2-tier cache)
 * - Routes strictly through Free-Tier eligible models tailored by taskMode
 * - Uses `x-goog-api-key` header (required for modern `AQ.` keys + clean logs)
 * - Distinguishes dead 404/410, rate-limited 429, and bad-payload 400 cleanly
 */
async function callGemini(input: CallGeminiInput): Promise<{ text: string; modelUsed: string }> {
  const { apiKey, prompt, image, taskMode, responseMimeType = 'application/json', ctx } = input;
  const catalog = await getCachedGeminiCatalog(apiKey);
  const rankedModels = filterAndRankFreeModels(
    catalog,
    taskMode,
    deadModelsInIsolate,
    cooldownUntilInIsolate
  );

  // Keep total wall-clock inside 24s so mobile client 38s timeout never clips fallbacks
  const candidateQueue = rankedModels.slice(0, 4);
  const overallDeadline = Date.now() + 24000;
  const hasMedia = Boolean(image);
  const parts: any[] = [];
  if (prompt) {
    parts.push({ text: prompt });
  }
  if (image) {
    parts.push({
      inlineData: {
        mimeType: image.mimeType,
        data: image.data,
      },
    });
  }

  let lastError: UpstreamGeminiError | null = null;
  let triggeredRefresh = false;

  for (const modelName of candidateQueue) {
    const remainingMs = overallDeadline - Date.now();
    if (remainingMs < 1500) break;

    const perModelTimeoutMs = Math.min(8500, remainingMs);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), perModelTimeoutMs);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: buildGenerationConfig(modelName, hasMedia, taskMode, responseMimeType),
        }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        const status = response.status;
        console.error(`Gemini model ${modelName} error (${status})`);
        lastError = new UpstreamGeminiError(
          `Gemini model ${modelName} returned HTTP ${status}: ${errBody}`,
          status
        );

        // Fail fast on global key errors
        if (status === 400 && /API_KEY_INVALID|API key not valid/i.test(errBody)) {
          throw lastError;
        }

        // Fail fast on genuinely malformed image/prompt payloads (except config-knob mismatches)
        if (status === 400) {
          const isConfigKnobIssue = /thinkingConfig|thinkingLevel|thinkingBudget|mediaResolution/i.test(errBody);
          if (!isConfigKnobIssue) {
            throw lastError;
          }
          continue;
        }

        // Retired/removed model -> blacklist in isolate + refresh catalog in background
        if (status === 404 || status === 410) {
          deadModelsInIsolate.add(modelName);
          if (!triggeredRefresh && ctx?.waitUntil) {
            triggeredRefresh = true;
            ctx.waitUntil(getCachedGeminiCatalog(apiKey, true));
          }
          continue;
        }

        // Quota/Entitlement hit -> put into short or 30m cooldown and step immediately
        if (status === 429 || status === 403) {
          const isDailyOrZeroLimit = /limit:\s*0|PerDay|daily|RPD/i.test(errBody);
          cooldownUntilInIsolate.set(
            modelName,
            Date.now() + (isDailyOrZeroLimit ? 30 * 60 * 1000 : 60 * 1000)
          );
          continue;
        }

        continue;
      }

      const data: any = await response.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) {
        return { text, modelUsed: modelName };
      }
      lastError = new UpstreamGeminiError(`Gemini model ${modelName} returned empty candidate text`, 502);
    } catch (err: any) {
      if (err instanceof UpstreamGeminiError && err.status === 400) {
        throw err;
      }
      const isAbort = err?.name === 'AbortError';
      if (isAbort) {
        // Put hung/stalled model in a 5-minute cooldown so subsequent requests skip straight to healthy models
        cooldownUntilInIsolate.set(modelName, Date.now() + 5 * 60 * 1000);
      }
      lastError = new UpstreamGeminiError(
        isAbort ? `Gemini model ${modelName} timed out` : err?.message || String(err),
        isAbort ? 504 : 502
      );
      continue;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  throw lastError || new UpstreamGeminiError('All available free-tier Gemini models failed to respond', 502);
}

/**
 * Creates a privileged Supabase client using SUPABASE_SERVICE_ROLE_KEY.
 * Fails explicitly if the service role key is not configured.
 */
function getWorkerServiceSupabase(env: Env) {
  const url = env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey || serviceKey.trim() === '') {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured on the Worker.');
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Verifies a user's Supabase Bearer JWT and returns their authenticated user record.
 */
async function verifyRequestUser(request: Request, env: Env) {
  const authHeader = request.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;

  const url = env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const anonKey = env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;
  const authClient = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const { data: { user }, error } = await authClient.auth.getUser(token);
  if (error || !user) return null;
  return user;
}

/**
 * Sends a Web Push payload to an individual PushSubscription via RFC 8291 / 8292.
 */
async function sendWebPushNotification(
  subscription: { endpoint: string; p256dh: string; auth: string },
  payloadData: {
    title: string;
    body: string;
    icon?: string;
    badge?: string;
    tag?: string;
    data?: any;
  },
  vapid: VapidKeys
): Promise<{ success: boolean; statusCode: number; expired?: boolean; error?: string }> {
  try {
    const message: PushMessage = {
      data: JSON.stringify({
        title: payloadData.title,
        body: payloadData.body,
        icon: payloadData.icon || '/icons/icon-192.png',
        badge: payloadData.badge || '/icons/badge-72.png',
        tag: payloadData.tag || 'fitbee-notification',
        data: payloadData.data || {},
      }),
      options: { ttl: 3600, urgency: 'high' },
    };

    const pushSub: PushSubscription = {
      endpoint: subscription.endpoint,
      expirationTime: null,
      keys: { auth: subscription.auth, p256dh: subscription.p256dh },
    };

    const pushPayload = await buildPushPayload(message, pushSub, vapid);
    const pushRes = await fetch(subscription.endpoint, {
      method: pushPayload.method,
      headers: pushPayload.headers,
      body: pushPayload.body,
    });

    if (!pushRes.ok) {
      const errText = await pushRes.text().catch(() => '');
      return {
        success: false,
        statusCode: pushRes.status,
        expired: pushRes.status === 404 || pushRes.status === 410,
        error: errText,
      };
    }

    return { success: true, statusCode: pushRes.status };
  } catch (err: any) {
    return {
      success: false,
      statusCode: 500,
      error: err?.message || String(err),
    };
  }
}

/**
 * Atomically reserves notification quota/slot BEFORE dispatching Web Push to prevent concurrent duplicates.
 */
async function dispatchUserPush(
  env: Env,
  userId: string,
  notification: {
    localDate: string;
    slotTime: string;
    state: string;
    intensity: string;
    messageId: string;
    title: string;
    body: string;
    deepLinkUrl: string;
    metadata?: any;
  }
): Promise<{
  allowed: boolean;
  reason?: string;
  deliveredCount: number;
  totalSubscriptions: number;
}> {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) {
    return {
      allowed: false,
      reason: 'VAPID push keys are not configured on the Worker.',
      deliveredCount: 0,
      totalSubscriptions: 0,
    };
  }

  const supabase = getWorkerServiceSupabase(env);
  const vapid: VapidKeys = {
    subject: env.VAPID_SUBJECT || DEFAULT_VAPID_SUBJECT,
    publicKey,
    privateKey,
  };

  // 1. Fetch active push subscriptions for user via privileged RPC
  const { data: subs, error: subsError } = await supabase.rpc(
    'get_active_push_subscriptions',
    { p_user_id: userId }
  );

  if (subsError || !subs || subs.length === 0) {
    return {
      allowed: false,
      reason: 'No active push subscriptions found for user.',
      deliveredCount: 0,
      totalSubscriptions: 0,
    };
  }

  // 2. Reserve slot & 5/day cap BEFORE sending push (prevents concurrent cron double-delivery)
  if (!notification.metadata?.manualTest) {
    const { data: rpcResult, error: rpcError } = await supabase.rpc(
      'check_and_record_notification',
      {
        p_user_id: userId,
        p_local_date: notification.localDate,
        p_slot_time: notification.slotTime,
        p_notification_state: notification.state,
        p_intensity: notification.intensity,
        p_message_id: notification.messageId,
        p_title: notification.title,
        p_body: notification.body,
        p_delivered_devices: subs.length,
        p_metadata: {
          deepLinkUrl: notification.deepLinkUrl,
          ...notification.metadata,
        },
      }
    );

    if (rpcError || rpcResult?.allowed === false) {
      return {
        allowed: false,
        reason: rpcError?.message || rpcResult?.reason || 'Notification suppressed by quota/slot guard.',
        deliveredCount: 0,
        totalSubscriptions: subs.length,
      };
    }
  }

  // 3. Dispatch push in parallel to all active endpoints
  let deliveredCount = 0;
  const expiredEndpoints: string[] = [];

  const pushPromises = (subs as any[]).map(async (sub) => {
    const res = await sendWebPushNotification(
      { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
      {
        title: notification.title,
        body: notification.body,
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-72.png',
        data: {
          url: notification.deepLinkUrl,
          state: notification.state,
          intensity: notification.intensity,
          slot: notification.slotTime,
          messageId: notification.messageId,
          ...notification.metadata,
        },
      },
      vapid
    );

    if (res.success) {
      deliveredCount++;
    } else if (res.expired) {
      expiredEndpoints.push(sub.endpoint);
    }
  });

  await Promise.allSettled(pushPromises);

  if (expiredEndpoints.length > 0) {
    await Promise.allSettled(
      expiredEndpoints.map((ep) =>
        supabase.rpc('deactivate_push_endpoint', { p_endpoint: ep })
      )
    );
  }

  return {
    allowed: deliveredCount > 0,
    reason: deliveredCount === 0 ? 'All push subscription delivery attempts failed.' : undefined,
    deliveredCount,
    totalSubscriptions: subs.length,
  };
}

/**
 * Hourly Cron Job: Evaluates notification eligibility across users and delivers pushes.
 */
async function runScheduledNotifications(env: Env): Promise<{
  processedUsers: number;
  sentCount: number;
  skippedCount: number;
  errors: any[];
}> {
  const results = {
    processedUsers: 0,
    sentCount: 0,
    skippedCount: 0,
    errors: [] as any[],
  };

  try {
    const supabase = getWorkerServiceSupabase(env);

    // Fetch eligible candidates (preferring v2 with reminder/quiet hours)
    let userSettingsList: any[] | null = null;
    const v2Res = await supabase.rpc('get_notification_cron_candidates_v2');
    if (!v2Res.error && v2Res.data) {
      userSettingsList = v2Res.data as any[];
    } else {
      const v1Res = await supabase.rpc('get_notification_cron_candidates');
      if (v1Res.error || !v1Res.data) {
        results.errors.push(v1Res.error || v2Res.error || 'Failed to fetch notification candidates');
        return results;
      }
      userSettingsList = v1Res.data as any[];
    }

    for (const settings of userSettingsList) {
      try {
        if (
          !settings.habit_notifications_enabled &&
          !settings.food_notifications_enabled &&
          !settings.workout_notifications_enabled
        ) {
          results.skippedCount++;
          continue;
        }

        const timeInfo = getUserLocalTimeInfo(settings.timezone);
        const currentHour = timeInfo.hour;

        if (isHourInQuietHours(currentHour, settings.quiet_hours_start, settings.quiet_hours_end)) {
          results.skippedCount++;
          continue;
        }

        // Check whether this hour matches default smart slots, category reminder hour, or any habit reminder hour
        const candidateHours = new Set<number>(Object.keys(DEFAULT_NOTIFICATION_SLOTS).map(Number));
        if (typeof settings.habit_reminder_hour === 'number') candidateHours.add(settings.habit_reminder_hour);
        if (typeof settings.food_reminder_hour === 'number') candidateHours.add(settings.food_reminder_hour);
        if (typeof settings.workout_reminder_hour === 'number') candidateHours.add(settings.workout_reminder_hour);

        let habitHoursMatch = false;
        const { data: userHabits } = await supabase
          .from('habits')
          .select('reminder_hour')
          .eq('user_id', settings.user_id)
          .eq('is_active', true)
          .eq('notifications_enabled', true);

        (userHabits || []).forEach((h: any) => {
          if (typeof h.reminder_hour === 'number') {
            candidateHours.add(h.reminder_hour);
            if (h.reminder_hour === currentHour) habitHoursMatch = true;
          }
        });

        if (!candidateHours.has(currentHour) && !habitHoursMatch) {
          results.skippedCount++;
          continue;
        }

        const matchingSlot: EvaluationSlot | string =
          DEFAULT_NOTIFICATION_SLOTS[currentHour] || `${String(currentHour).padStart(2, '0')}:00`;

        results.processedUsers++;

        // Fetch recent message IDs for rotation
        const { data: recentLogs } = await supabase
          .from('notification_logs')
          .select('message_id')
          .eq('user_id', settings.user_id)
          .order('created_at', { ascending: false })
          .limit(10);

        const recentMessageIds = (recentLogs || []).map((r: any) => r.message_id).filter(Boolean);

        const evaluation = await evaluateNotificationDecision(
          settings.user_id,
          matchingSlot,
          undefined,
          recentMessageIds,
          supabase
        );

        if (!evaluation.shouldSend || !evaluation.message) {
          results.skippedCount++;
          continue;
        }

        const dispatchRes = await dispatchUserPush(env, settings.user_id, {
          localDate: evaluation.localDate,
          slotTime: String(evaluation.slot),
          state: evaluation.state,
          intensity: evaluation.intensity,
          messageId: evaluation.message.id,
          title: evaluation.message.title,
          body: evaluation.message.body,
          deepLinkUrl: evaluation.deepLinkUrl,
          metadata: {
            pendingCategories: evaluation.pendingCategories,
          },
        });

        if (dispatchRes.allowed && dispatchRes.deliveredCount > 0) {
          results.sentCount++;
        } else {
          results.skippedCount++;
        }
      } catch (userErr: any) {
        results.errors.push({
          userId: settings.user_id,
          error: userErr?.message || String(userErr),
        });
      }
    }
  } catch (cronErr: any) {
    results.errors.push(cronErr?.message || String(cronErr));
  }

  return results;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // ── Handle CORS Preflight ──
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: getCorsHeaders(request),
      });
    }

    // ── Route: GET /api/notifications/vapid-public-key ──
    if (url.pathname === '/api/notifications/vapid-public-key') {
      const publicKey = env.VAPID_PUBLIC_KEY?.trim();
      if (!publicKey) {
        return jsonResponse(request, { error: 'VAPID public key is not configured.' }, 503);
      }
      return jsonResponse(request, { publicKey });
    }

    // ── Route: POST /api/notifications/evaluate (Authenticated User Only) ──
    if (url.pathname === '/api/notifications/evaluate') {
      if (request.method !== 'POST') {
        return jsonResponse(request, { error: 'Method not allowed' }, 405);
      }

      try {
        const user = await verifyRequestUser(request, env);
        if (!user) {
          return jsonResponse(request, { error: 'Authentication required.' }, 401);
        }

        const body: any = await request.json().catch(() => ({}));
        if (body?.userId && body.userId !== user.id) {
          return jsonResponse(request, { error: 'Forbidden: userId mismatch.' }, 403);
        }

        const userId = user.id;
        const serviceClient = getWorkerServiceSupabase(env);
        const slotOverride = typeof body?.slotOverride === 'string' ? body.slotOverride : undefined;
        const sendPush = Boolean(body?.sendPush);
        const allowCustomTestPayload = env.ALLOW_DEV_NOTIF_TEST === 'true';
        const testPayload = allowCustomTestPayload ? body?.testPayload : undefined;

        const evaluation = await evaluateNotificationDecision(userId, slotOverride, undefined, [], serviceClient);

        let pushResult: any = null;

        if (sendPush) {
          const title = testPayload?.title || evaluation.message?.title || 'FitBee Check-in 🐝';
          const messageBody = testPayload?.body || evaluation.message?.body || 'Stay on track with your goals today!';
          const messageId = evaluation.message?.id || 'test_manual_push';

          pushResult = await dispatchUserPush(env, userId, {
            localDate: evaluation.localDate,
            slotTime: String(evaluation.slot),
            state: evaluation.state,
            intensity: evaluation.intensity,
            messageId,
            title,
            body: messageBody,
            deepLinkUrl: evaluation.deepLinkUrl,
            metadata: {
              manualTest: Boolean(body?.testPayload),
              pendingCategories: evaluation.pendingCategories,
            },
          });
        }

        return jsonResponse(request, {
          success: true,
          evaluation,
          pushResult,
        });
      } catch (err: any) {
        console.error('Error evaluating notifications:', err);
        return jsonResponse(
          request,
          {
            error: 'Failed to evaluate notifications',
            details: err?.message || String(err),
          },
          500
        );
      }
    }

    // ── Route: POST /api/notifications/cron (Secret-Protected) ──
    if (url.pathname === '/api/notifications/cron') {
      if (request.method !== 'POST') {
        return jsonResponse(request, { error: 'Method not allowed' }, 405);
      }

      const cronSecret = env.CRON_SECRET?.trim();
      if (!cronSecret) {
        return jsonResponse(request, { error: 'Cron endpoint is not configured.' }, 503);
      }

      const authHeader = request.headers.get('Authorization') || '';
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (!token || token !== cronSecret) {
        return jsonResponse(request, { error: 'Unauthorized.' }, 401);
      }

      try {
        const cronResult = await runScheduledNotifications(env);
        return jsonResponse(request, {
          success: true,
          cronResult,
        });
      } catch (err: any) {
        return jsonResponse(
          request,
          {
            error: 'Failed to execute scheduled notification runner',
            details: err?.message || String(err),
          },
          500
        );
      }
    }

    // ── API Route: /api/gemini (Authenticated User Only) ──
    if (url.pathname === '/api/gemini' || url.pathname === '/api/gemini/') {
      if (request.method !== 'POST') {
        return jsonResponse(request, { error: 'Method not allowed' }, 405);
      }

      const user = await verifyRequestUser(request, env);
      if (!user) {
        return jsonResponse(request, { error: 'Authentication required.' }, 401);
      }

      const apiKey = env.GEMINI_API_KEY;
      if (!apiKey || apiKey.trim() === '' || apiKey.includes('placeholder')) {
        return jsonResponse(request, { error: 'Gemini service is not configured on the server.' }, 503);
      }

      try {
        const body: any = await request.json();
        const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
        const responseMimeType =
          typeof body?.responseMimeType === 'string' ? body.responseMimeType : 'application/json';

        const rawImage = body?.image;
        let image: { mimeType: string; data: string } | undefined;
        if (rawImage !== undefined && rawImage !== null) {
          const mimeType = typeof rawImage?.mimeType === 'string' ? rawImage.mimeType.trim().toLowerCase() : '';
          const data = typeof rawImage?.data === 'string' ? rawImage.data.trim() : '';
          if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType) || !data) {
            return jsonResponse(request, { error: 'Unsupported or empty image payload.' }, 400);
          }
          if (data.length > MAX_IMAGE_BASE64_CHARS) {
            return jsonResponse(request, { error: 'Image exceeds 1 MB optimized upload limit.' }, 413);
          }
          image = { mimeType, data };
        }

        if (!prompt && !image) {
          return jsonResponse(request, { error: 'Either prompt text or a meal photo is required.' }, 400);
        }
        if (prompt.length > 25000) {
          return jsonResponse(request, { error: 'Prompt exceeds maximum allowed length.' }, 413);
        }

        const requestedMode = body?.taskMode;
        const taskMode: GeminiTaskMode =
          requestedMode === 'text_only' || requestedMode === 'image_only' || requestedMode === 'image_and_text'
            ? requestedMode
            : inferTaskMode(Boolean(prompt), Boolean(image));

        const { text, modelUsed } = await callGemini({
          apiKey,
          prompt,
          image,
          taskMode,
          responseMimeType,
          ctx,
        });
        return jsonResponse(request, { text, modelUsed, taskMode }, 200);
      } catch (err: any) {
        console.error('FitBee Worker Gemini API error:', err?.message || 'Unknown error');
        const upstreamStatus = typeof err?.status === 'number' ? err.status : 502;
        const status = upstreamStatus === 429 || upstreamStatus === 503 || upstreamStatus === 504 ? upstreamStatus : 502;
        return jsonResponse(
          request,
          {
            error:
              status === 429
                ? 'QUOTA_EXCEEDED: Gemini API rate limit exceeded.'
                : status === 503
                ? 'Gemini service is temporarily unavailable.'
                : 'Failed to generate response from AI service.',
            details: String(err?.message || '').replace(/[a-zA-Z0-9_-]{35,}/g, '[REDACTED]'),
          },
          status
        );
      }
    }

    // ── Static Assets & SPA Routing fallback ──
    return env.ASSETS.fetch(request);
  },

  /**
   * Hourly Cloudflare Cron Trigger (triggers: { crons: ["0 * * * *"] })
   */
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduledNotifications(env));
  },
};
