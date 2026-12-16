-- 1. Cleanly close stale in_progress workout_logs
UPDATE public.workout_logs wl
SET status = 'completed',
    end_time = COALESCE(wl.end_time, wl.updated_at, wl.start_time, wl.logged_at)
WHERE wl.status = 'in_progress'
  AND EXISTS (
    SELECT 1 FROM public.workout_log_sets wls WHERE wls.workout_log_id = wl.id
  );

UPDATE public.workout_logs wl
SET status = 'abandoned'
WHERE wl.status = 'in_progress'
  AND NOT EXISTS (
    SELECT 1 FROM public.workout_log_sets wls WHERE wls.workout_log_id = wl.id
  );

-- 2. Add cron candidates v2 RPC including user reminder hours and quiet hours
CREATE OR REPLACE FUNCTION public.get_notification_cron_candidates_v2()
RETURNS TABLE(
  user_id uuid,
  timezone text,
  notifications_enabled boolean,
  habit_notifications_enabled boolean,
  food_notifications_enabled boolean,
  workout_notifications_enabled boolean,
  habit_reminder_hour integer,
  food_reminder_hour integer,
  workout_reminder_hour integer,
  quiet_hours_start integer,
  quiet_hours_end integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $function$
DECLARE
  v_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_setting('role', true));
BEGIN
  IF v_role IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'Unauthorized: service_role required';
  END IF;

  RETURN QUERY
  SELECT
    us.user_id,
    COALESCE(NULLIF(us.timezone, ''), 'UTC') AS timezone,
    COALESCE(us.notifications_enabled, false) AS notifications_enabled,
    us.habit_notifications_enabled,
    us.food_notifications_enabled,
    us.workout_notifications_enabled,
    us.habit_reminder_hour,
    us.food_reminder_hour,
    us.workout_reminder_hour,
    us.quiet_hours_start,
    us.quiet_hours_end
  FROM public.user_settings us
  WHERE COALESCE(us.notifications_enabled, false) = true
    AND EXISTS (
      SELECT 1 FROM public.push_subscriptions ps
      WHERE ps.user_id = us.user_id AND ps.is_active = true
    );
END;
$function$;
