CREATE OR REPLACE FUNCTION public.update_modified_column()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $function$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_and_record_notification(
  p_user_id uuid,
  p_local_date text,
  p_slot_time text,
  p_notification_state text,
  p_intensity text,
  p_message_id text,
  p_title text,
  p_body text,
  p_delivered_devices integer,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $function$
DECLARE
  v_count INT;
  v_existing_id UUID;
  v_new_id UUID;
  v_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_setting('role', true));
BEGIN
  IF v_role IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'Unauthorized: service_role required';
  END IF;

  SELECT id INTO v_existing_id
  FROM public.notification_logs
  WHERE user_id = p_user_id
    AND local_date = p_local_date
    AND slot_time = p_slot_time;

  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'already_sent_for_slot',
      'existing_log_id', v_existing_id
    );
  END IF;

  SELECT COUNT(*) INTO v_count
  FROM public.notification_logs
  WHERE user_id = p_user_id
    AND local_date = p_local_date;

  IF v_count >= 5 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'daily_limit_reached',
      'count', v_count
    );
  END IF;

  INSERT INTO public.notification_logs (
    user_id, local_date, slot_time, notification_state, intensity,
    message_id, title, body, delivered_devices_count, metadata
  ) VALUES (
    p_user_id, p_local_date, p_slot_time, p_notification_state, p_intensity,
    p_message_id, p_title, p_body, p_delivered_devices, p_metadata
  )
  RETURNING id INTO v_new_id;

  RETURN jsonb_build_object(
    'allowed', true,
    'log_id', v_new_id,
    'count', v_count + 1
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_active_push_subscriptions(p_user_id uuid)
RETURNS TABLE(id uuid, endpoint text, p256dh text, auth text)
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
  SELECT ps.id, ps.endpoint, ps.p256dh, ps.auth
  FROM public.push_subscriptions ps
  WHERE ps.user_id = p_user_id
    AND ps.is_active = true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.deactivate_push_endpoint(p_endpoint text)
RETURNS void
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

  UPDATE public.push_subscriptions
  SET is_active = false, updated_at = NOW()
  WHERE endpoint = p_endpoint;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_notification_cron_candidates()
RETURNS TABLE(
  user_id uuid,
  timezone text,
  notifications_enabled boolean,
  habit_notifications_enabled boolean,
  food_notifications_enabled boolean,
  workout_notifications_enabled boolean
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
    COALESCE(us.timezone, 'UTC') as timezone,
    us.notifications_enabled,
    us.habit_notifications_enabled,
    us.food_notifications_enabled,
    us.workout_notifications_enabled
  FROM public.user_settings us
  WHERE us.notifications_enabled = true
    AND EXISTS (
      SELECT 1 FROM public.push_subscriptions ps
      WHERE ps.user_id = us.user_id AND ps.is_active = true
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_user_notification_raw_state(
  p_user_id uuid,
  p_local_date text,
  p_weekday text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $function$
DECLARE
  v_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_setting('role', true));
  v_tz TEXT := 'UTC';
  v_total_habits INT := 0;
  v_completed_habits INT := 0;
  v_habit_pending BOOLEAN := false;

  v_is_scheduled BOOLEAN := false;
  v_is_completed BOOLEAN := false;
  v_workout_pending BOOLEAN := false;

  v_nut_log RECORD;
  v_prof RECORD;
  v_ver RECORD;
  v_t_cal NUMERIC := 2000;
  v_t_pro NUMERIC := 120;
  v_t_carb NUMERIC := 250;
  v_t_fat NUMERIC := 55;
  v_cal_score NUMERIC := 0;
  v_pro_score NUMERIC := 0;
  v_carb_score NUMERIC := 0;
  v_fat_score NUMERIC := 0;
  v_overall_score NUMERIC := 0;
  v_food_pending BOOLEAN := true;
  v_current_calories NUMERIC := 0;
  v_current_protein NUMERIC := 0;
  v_current_carbs NUMERIC := 0;
  v_current_fat NUMERIC := 0;
  v_is_logged_today BOOLEAN := false;
  v_is_targets_met BOOLEAN := false;
BEGIN
  IF v_role = 'anon' OR (v_role = 'authenticated' AND auth.uid() IS DISTINCT FROM p_user_id) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT COALESCE(NULLIF(timezone, ''), 'UTC') INTO v_tz
  FROM public.user_settings
  WHERE user_id = p_user_id;
  v_tz := COALESCE(v_tz, 'UTC');

  SELECT COUNT(*) INTO v_total_habits
  FROM public.habits
  WHERE user_id = p_user_id AND is_active = true AND notifications_enabled = true;

  IF v_total_habits > 0 THEN
    SELECT COUNT(DISTINCT hl.habit_id) INTO v_completed_habits
    FROM public.habit_logs hl
    JOIN public.habits h ON h.id = hl.habit_id
    WHERE hl.user_id = p_user_id
      AND hl.date = p_local_date
      AND hl.is_completed = true
      AND h.is_active = true
      AND h.notifications_enabled = true;

    v_habit_pending := (v_completed_habits < v_total_habits);
  ELSE
    v_habit_pending := false;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.workout_template_versions
    WHERE user_id = p_user_id
      AND (effective_from AT TIME ZONE v_tz)::date <= p_local_date::date
      AND (effective_to IS NULL OR (effective_to AT TIME ZONE v_tz)::date > p_local_date::date)
      AND LOWER(p_weekday) = ANY(SELECT LOWER(x) FROM unnest(scheduled_days) AS x)
  ) INTO v_is_scheduled;

  IF v_is_scheduled THEN
    SELECT EXISTS (
      SELECT 1 FROM public.workout_logs wl
      WHERE wl.user_id = p_user_id
        AND COALESCE(wl.status, 'completed') = 'completed'
        AND (COALESCE(wl.start_time, wl.logged_at) AT TIME ZONE v_tz)::date = p_local_date::date
        AND EXISTS (SELECT 1 FROM public.workout_log_sets wls WHERE wls.workout_log_id = wl.id)
    ) INTO v_is_completed;

    v_workout_pending := NOT v_is_completed;
  ELSE
    v_workout_pending := false;
  END IF;

  SELECT target_calories, target_protein, target_carbs, target_fat
  INTO v_prof
  FROM public.profiles
  WHERE id = p_user_id;

  SELECT calories, protein, carbs, fat
  INTO v_ver
  FROM public.nutrition_target_versions
  WHERE user_id = p_user_id
    AND (effective_from AT TIME ZONE v_tz)::date <= p_local_date::date
    AND (effective_to IS NULL OR (effective_to AT TIME ZONE v_tz)::date > p_local_date::date)
  ORDER BY effective_from DESC
  LIMIT 1;

  v_t_cal := COALESCE(NULLIF(v_ver.calories, 0), NULLIF(v_prof.target_calories, 0), 2000);
  v_t_pro := COALESCE(NULLIF(v_ver.protein, 0), NULLIF(v_prof.target_protein, 0), 120);
  v_t_carb := COALESCE(NULLIF(v_ver.carbs, 0), NULLIF(v_prof.target_carbs, 0), 250);
  v_t_fat := COALESCE(NULLIF(v_ver.fat, 0), NULLIF(v_prof.target_fat, 0), 55);

  SELECT * INTO v_nut_log
  FROM public.nutrition_logs
  WHERE user_id = p_user_id AND date = p_local_date::date;

  IF v_nut_log IS NOT NULL THEN
    v_current_calories := COALESCE(v_nut_log.total_calories, 0);
    v_current_protein := COALESCE(v_nut_log.total_protein, 0);
    v_current_carbs := COALESCE(v_nut_log.total_carbs, 0);
    v_current_fat := COALESCE(v_nut_log.total_fat, 0);
    v_is_logged_today := (v_current_calories > 0 OR v_current_protein > 0 OR v_current_carbs > 0 OR v_current_fat > 0);

    IF v_is_logged_today THEN
      v_cal_score := GREATEST(0, LEAST(100, ROUND((1 - ABS(v_current_calories - v_t_cal) / v_t_cal) * 100)));
      v_pro_score := GREATEST(0, LEAST(100, ROUND((1 - ABS(v_current_protein - v_t_pro) / v_t_pro) * 100)));
      v_carb_score := GREATEST(0, LEAST(100, ROUND((1 - ABS(v_current_carbs - v_t_carb) / v_t_carb) * 100)));
      v_fat_score := GREATEST(0, LEAST(100, ROUND((1 - ABS(v_current_fat - v_t_fat) / v_t_fat) * 100)));
      v_overall_score := ROUND(v_cal_score * 0.4 + v_pro_score * 0.3 + v_carb_score * 0.15 + v_fat_score * 0.15);
      v_is_targets_met := (v_overall_score >= 85);
    END IF;
    v_food_pending := NOT v_is_targets_met;
  ELSE
    v_food_pending := true;
  END IF;

  RETURN jsonb_build_object(
    'habitPending', v_habit_pending,
    'foodPending', v_food_pending,
    'workoutPending', v_workout_pending,
    'habitDetails', jsonb_build_object(
      'totalHabits', v_total_habits,
      'completedHabits', v_completed_habits,
      'incompleteHabits', GREATEST(0, v_total_habits - v_completed_habits)
    ),
    'workoutDetails', jsonb_build_object(
      'isScheduledToday', v_is_scheduled,
      'isCompletedToday', v_is_completed
    ),
    'foodDetails', jsonb_build_object(
      'isLoggedToday', v_is_logged_today,
      'isTargetsMet', v_is_targets_met,
      'currentCalories', v_current_calories
    )
  );
END;
$function$;
