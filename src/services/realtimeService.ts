import { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabaseClient';

export const REALTIME_EVENTS = {
  HABITS_UPDATED: 'fitbee:habits_updated',
  HABIT_SESSIONS_UPDATED: 'fitbee:habit_sessions_updated',
  ACTIVE_TIMER_UPDATED: 'fitbee:active_timer_updated',
  HABIT_LOGS_UPDATED: 'fitbee:habit_logs_updated',
  WALKING_UPDATED: 'fitbee:walking_updated',
  WORKOUT_UPDATED: 'fitbee:workout_updated',
  NUTRITION_UPDATED: 'fitbee:nutrition_updated',
  WEIGHT_UPDATED: 'fitbee:weight_updated',
  SLEEP_UPDATED: 'fitbee:sleep_updated',
  TIMELINE_UPDATED: 'fitbee:timeline_updated',
  TASKS_UPDATED: 'fitbee:tasks_updated',
  PROFILE_UPDATED: 'fitbee:profile_updated',
} as const;

let currentChannel: RealtimeChannel | null = null;
let currentUserId: string | null = null;
let currentChannelStatus: string = 'INIT';
let subscriberCount = 0;

/**
 * Dispatches a custom window event for decoupled UI component reactivity.
 */
export function dispatchSyncEvent(eventName: string, detail: any = {}) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(eventName, { detail }));
  }
}

/**
 * Initializes a user-scoped Realtime channel.
 * Listens only to rows matching user_id = userId.
 * Subscribers strictly update local React state / memory cache and NEVER write back to Supabase.
 */
export function initRealtime(userId: string): () => void {
  if (!userId) return () => { };

  if (currentChannel && currentUserId === userId) {
    const channelRef = currentChannel;
    subscriberCount += 1;
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      subscriberCount = Math.max(0, subscriberCount - 1);
      if (subscriberCount === 0 && currentChannel === channelRef) {
        cleanupRealtime();
      }
    };
  }

  // Teardown previous channel if switching users or uninitialized
  if (currentChannel) {
    cleanupRealtime();
  }

  currentUserId = userId;
  subscriberCount = 1;
  const channelName = `realtime:fitbee_user_${userId}_${Date.now()}`;

  const channel = supabase.channel(channelName);

  // 1. Habit definitions
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'habits',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.HABITS_UPDATED, { payload, userId });
    }
  );

  // 2. Habit timer sessions (completed)
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'habit_sessions',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, { payload, userId });
    }
  );

  // 2b. Active Habit Sessions (Live timer state synchronization across devices)
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'active_habit_sessions',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.ACTIVE_TIMER_UPDATED, { payload, userId });
    }
  );

  // 3. Habit daily completion logs
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'habit_logs',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.HABIT_LOGS_UPDATED, { payload, userId });
    }
  );

  // 4. Daily walking logs
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'daily_walking_logs',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.WALKING_UPDATED, { payload, userId, data: payload.new });
    }
  );

  // 5. Workout logs
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'workout_logs',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.WORKOUT_UPDATED, { payload, userId });
    }
  );

  // 6. Nutrition logs
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'nutrition_logs',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.NUTRITION_UPDATED, { payload, userId });
    }
  );

  // 6b. Meal entries (Individual meal entries synchronization across devices)
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'meal_entries',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.NUTRITION_UPDATED, { payload, userId });
    }
  );

  // 7. Weight logs
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'weight_logs',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.WEIGHT_UPDATED, { payload, userId });
    }
  );

  // 8. Sleep sessions
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'sleep_sessions',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.SLEEP_UPDATED, { payload, userId });
    }
  );

  // 9. Daily Timeline entries & active timers
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'timeline_entries',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { payload, userId });
    }
  );

  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'active_timeline_sessions',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.TIMELINE_UPDATED, { payload, userId });
    }
  );

  // 10. Workout sets (no user_id column — RLS scopes events strictly to authenticated user)
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'workout_log_sets',
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.WORKOUT_UPDATED, { payload, userId });
    }
  );

  // 11. Workout templates
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'workout_templates',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.WORKOUT_UPDATED, { payload, userId });
    }
  );

  // 12. Profile updates (onboarding status, calorie targets, streaks)
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'profiles',
      filter: `id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.PROFILE_UPDATED, { payload, userId });
    }
  );

  // 13. Daily Tasks & Occurrences
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'tasks',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.TASKS_UPDATED, { payload, userId });
    }
  );

  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'task_day_occurrences',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.TASKS_UPDATED, { payload, userId });
    }
  );

  // 14. Habit tracking periods
  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'habit_tracking_periods',
      filter: `user_id=eq.${userId}`,
    },
    (payload) => {
      dispatchSyncEvent(REALTIME_EVENTS.HABITS_UPDATED, { payload, userId });
    }
  );

  channel.subscribe((status, err) => {
    currentChannelStatus = status;
    if (status === 'SUBSCRIBED') {
      // Channel active
    } else if (err) {
      console.warn('Realtime subscription issue:', err);
    }
  });

  currentChannel = channel;
  let disposed = false;

  return () => {
    if (disposed) return;
    disposed = true;
    subscriberCount = Math.max(0, subscriberCount - 1);
    if (subscriberCount === 0 && currentChannel === channel) {
      cleanupRealtime();
    }
  };
}

/**
 * Re-establishes the Realtime WebSocket channel if a mobile/laptop wake dropped it silently.
 */
export function ensureRealtimeConnected(userId: string): void {
  if (!userId) return;
  const healthy =
    currentChannel &&
    currentUserId === userId &&
    (currentChannelStatus === 'SUBSCRIBED' || currentChannelStatus === 'JOINING');
  if (!healthy) {
    if (currentChannel) {
      supabase.removeChannel(currentChannel);
      currentChannel = null;
      currentUserId = null;
    }
    initRealtime(userId);
  }
}

/**
 * Manually cleans up current Realtime channel on logout.
 */
export function cleanupRealtime(): void {
  subscriberCount = 0;
  currentChannelStatus = 'CLOSED';
  if (currentChannel) {
    supabase.removeChannel(currentChannel);
    currentChannel = null;
    currentUserId = null;
  }
}
