/**
 * FitBee Push Notification Client Service
 *
 * Manages:
 * - Service worker registration (/sw.js)
 * - Dynamic VAPID public key fetching from Worker
 * - PushManager subscription lifecycle with user ownership checks
 * - Syncing subscriptions & timezone with Supabase
 */

import { supabase } from './supabaseClient';
import { UserNotificationSettings } from './notificationEngine';

let cachedVapidPublicKey: string | null = null;

export async function getVapidPublicKey(): Promise<string | null> {
  if (cachedVapidPublicKey) return cachedVapidPublicKey;
  try {
    const res = await fetch('/api/notifications/vapid-public-key');
    if (res.ok) {
      const data = await res.json();
      if (data?.publicKey) {
        cachedVapidPublicKey = String(data.publicKey).trim();
        return cachedVapidPublicKey;
      }
    }
  } catch (err) {
    console.warn('Could not fetch VAPID public key from local API:', err);
  }
  return null;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isPushNotificationSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function getNotificationPermissionState(): NotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'default';
  }
  return Notification.permission;
}

function getBrowserTimezone(): string {
  return (typeof Intl !== 'undefined' && Intl.DateTimeFormat().resolvedOptions().timeZone) || 'UTC';
}

export async function getUserNotificationPreferences(userId: string): Promise<UserNotificationSettings> {
  const detectedTz = getBrowserTimezone();

  if (!userId) {
    return {
      user_id: '',
      notifications_enabled: false,
      habit_notifications_enabled: true,
      food_notifications_enabled: true,
      workout_notifications_enabled: true,
      timezone: detectedTz,
      habit_reminder_hour: null,
      food_reminder_hour: null,
      workout_reminder_hour: null,
      quiet_hours_start: null,
      quiet_hours_end: null,
    };
  }

  try {
    const { data, error } = await supabase
      .from('user_settings')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (!error && data) {
      // Auto-sync browser timezone if user traveled or row still defaults to UTC
      if (detectedTz && detectedTz !== 'UTC' && data.timezone !== detectedTz) {
        supabase
          .from('user_settings')
          .update({ timezone: detectedTz, updated_at: new Date().toISOString() })
          .eq('user_id', userId)
          .then();
      }

      return {
        user_id: userId,
        notifications_enabled: Boolean(data.notifications_enabled),
        habit_notifications_enabled: data.habit_notifications_enabled !== false,
        food_notifications_enabled: data.food_notifications_enabled !== false,
        workout_notifications_enabled: data.workout_notifications_enabled !== false,
        timezone: detectedTz || data.timezone || 'UTC',
        habit_reminder_hour: data.habit_reminder_hour ?? null,
        food_reminder_hour: data.food_reminder_hour ?? null,
        workout_reminder_hour: data.workout_reminder_hour ?? null,
        quiet_hours_start: data.quiet_hours_start ?? null,
        quiet_hours_end: data.quiet_hours_end ?? null,
      };
    }

    const defaultSettings = {
      user_id: userId,
      theme: 'light',
      notifications_enabled: true,
      habit_notifications_enabled: true,
      food_notifications_enabled: true,
      workout_notifications_enabled: true,
      timezone: detectedTz,
    };

    const { data: created } = await supabase
      .from('user_settings')
      .upsert(defaultSettings, { onConflict: 'user_id' })
      .select('*')
      .maybeSingle();

    if (created) {
      return {
        user_id: userId,
        notifications_enabled: Boolean(created.notifications_enabled),
        habit_notifications_enabled: created.habit_notifications_enabled !== false,
        food_notifications_enabled: created.food_notifications_enabled !== false,
        workout_notifications_enabled: created.workout_notifications_enabled !== false,
        timezone: created.timezone || detectedTz,
        habit_reminder_hour: created.habit_reminder_hour ?? null,
        food_reminder_hour: created.food_reminder_hour ?? null,
        workout_reminder_hour: created.workout_reminder_hour ?? null,
        quiet_hours_start: created.quiet_hours_start ?? null,
        quiet_hours_end: created.quiet_hours_end ?? null,
      };
    }
  } catch (err) {
    console.warn('Could not load user notification preferences:', err);
  }

  return {
    user_id: userId,
    notifications_enabled: false,
    habit_notifications_enabled: true,
    food_notifications_enabled: true,
    workout_notifications_enabled: true,
    timezone: detectedTz,
    habit_reminder_hour: null,
    food_reminder_hour: null,
    workout_reminder_hour: null,
    quiet_hours_start: null,
    quiet_hours_end: null,
  };
}

export async function updateUserNotificationPreferences(
  userId: string,
  updates: Partial<UserNotificationSettings>
): Promise<boolean> {
  if (!userId) return false;

  try {
    const payload: any = {
      user_id: userId,
      updated_at: new Date().toISOString(),
    };

    if (updates.notifications_enabled !== undefined) payload.notifications_enabled = updates.notifications_enabled;
    if (updates.habit_notifications_enabled !== undefined) payload.habit_notifications_enabled = updates.habit_notifications_enabled;
    if (updates.food_notifications_enabled !== undefined) payload.food_notifications_enabled = updates.food_notifications_enabled;
    if (updates.workout_notifications_enabled !== undefined) payload.workout_notifications_enabled = updates.workout_notifications_enabled;
    if (updates.timezone !== undefined) payload.timezone = updates.timezone;
    if (updates.habit_reminder_hour !== undefined) payload.habit_reminder_hour = updates.habit_reminder_hour;
    if (updates.food_reminder_hour !== undefined) payload.food_reminder_hour = updates.food_reminder_hour;
    if (updates.workout_reminder_hour !== undefined) payload.workout_reminder_hour = updates.workout_reminder_hour;
    if (updates.quiet_hours_start !== undefined) payload.quiet_hours_start = updates.quiet_hours_start;
    if (updates.quiet_hours_end !== undefined) payload.quiet_hours_end = updates.quiet_hours_end;

    const { error } = await supabase
      .from('user_settings')
      .upsert(payload, { onConflict: 'user_id' });

    if (error) {
      console.error('Failed to update notification settings:', error);
      return false;
    }

    return true;
  } catch (err) {
    console.error('Error saving notification preferences:', err);
    return false;
  }
}

/**
 * Checks whether the current browser device has an active PushManager subscription
 * owned by the specified userId (preventing cross-account push hijacking).
 */
export async function isCurrentDeviceRegistered(userId?: string): Promise<boolean> {
  if (!isPushNotificationSupported()) return false;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) return false;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return false;
    if (!userId) return true;

    const { data, error } = await supabase
      .from('push_subscriptions')
      .select('id, is_active')
      .eq('user_id', userId)
      .eq('endpoint', subscription.endpoint)
      .maybeSingle();

    return !error && Boolean(data?.is_active);
  } catch (err) {
    console.warn('Error checking device push registration:', err);
    return false;
  }
}

/**
 * Registers the Service Worker (/sw.js), subscribes with server VAPID public key,
 * and ensures user_settings.timezone + notifications_enabled are synced.
 */
export async function registerPushSubscription(userId: string): Promise<boolean> {
  if (!isPushNotificationSupported() || !userId) {
    return false;
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return false;
    }

    const vapidPublicKey = await getVapidPublicKey();
    if (!vapidPublicKey) {
      console.error('Push subscription unavailable: server VAPID public key missing.');
      return false;
    }

    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;

    const convertedKey = urlBase64ToUint8Array(vapidPublicKey);
    let subscription = await registration.pushManager.getSubscription();

    // If existing subscription belongs to a rotated VAPID key, unsubscribe and re-subscribe cleanly
    if (subscription?.options?.applicationServerKey) {
      const existingKey = new Uint8Array(subscription.options.applicationServerKey);
      const keysMatch =
        existingKey.length === convertedKey.length &&
        existingKey.every((b, idx) => b === convertedKey[idx]);
      if (!keysMatch) {
        await subscription.unsubscribe().catch(() => {});
        subscription = null;
      }
    }

    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedKey as unknown as BufferSource,
      });
    }

    const subJson = subscription.toJSON();
    const endpoint = subscription.endpoint;
    const p256dh = subJson.keys?.p256dh;
    const auth = subJson.keys?.auth;

    if (!endpoint || !p256dh || !auth) {
      console.warn('Incomplete push subscription payload received');
      return false;
    }

    const ua = navigator.userAgent;
    let deviceType = 'desktop';
    if (/tablet|ipad|playbook|silk/i.test(ua)) {
      deviceType = 'tablet';
    } else if (/Mobile|Android|iP(hone|od)/i.test(ua)) {
      deviceType = 'mobile';
    }

    const { error } = await supabase
      .from('push_subscriptions')
      .upsert(
        {
          user_id: userId,
          endpoint,
          p256dh,
          auth,
          user_agent: ua,
          device_type: deviceType,
          is_active: true,
          last_seen_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'endpoint' }
      );

    if (error) {
      console.error('Failed to save push subscription to Supabase:', error);
      return false;
    }

    // Ensure user_settings exists with current browser timezone & notifications enabled
    await updateUserNotificationPreferences(userId, {
      notifications_enabled: true,
      timezone: getBrowserTimezone(),
    });

    try {
      localStorage.setItem('fitbee_push_endpoint_' + userId, endpoint);
      localStorage.removeItem('fitbee_push_unregistered_' + userId);
    } catch {}

    return true;
  } catch (err) {
    console.error('Error during push registration:', err);
    return false;
  }
}

export async function unsubscribePush(userId: string): Promise<boolean> {
  if (!isPushNotificationSupported() || !userId) return false;

  try {
    let endpoint: string | null = null;
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration) {
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        endpoint = subscription.endpoint;
        try {
          await subscription.unsubscribe();
        } catch (unsubErr) {
          console.warn('Push subscription unsubscribe warning:', unsubErr);
        }
      }
    }

    if (!endpoint) {
      try {
        endpoint = localStorage.getItem('fitbee_push_endpoint_' + userId);
      } catch {}
    }

    if (endpoint) {
      await supabase
        .from('push_subscriptions')
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq('endpoint', endpoint)
        .eq('user_id', userId);
    }

    try {
      localStorage.removeItem('fitbee_push_endpoint_' + userId);
      localStorage.setItem('fitbee_push_unregistered_' + userId, 'true');
    } catch {}

    return true;
  } catch (err) {
    console.error('Error unsubscribing push notification:', err);
    return false;
  }
}
