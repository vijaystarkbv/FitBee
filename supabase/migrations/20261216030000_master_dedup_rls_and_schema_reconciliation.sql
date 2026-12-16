-- ============================================================================
-- FitBee Master Reconciliation, Deduplication, RLS & RPC Hardening Migration
-- Note: Contains DELETE / DROP / REVOKE statements; run via Supabase CLI or SQL Editor.
-- ============================================================================

BEGIN;

-- 1. Reconcile schema columns missing from earlier migration files
ALTER TABLE public.workout_templates
  ADD COLUMN IF NOT EXISTS user_display_name text;

ALTER TABLE public.workout_logs
  ADD COLUMN IF NOT EXISTS template_day_id uuid,
  ADD COLUMN IF NOT EXISTS start_time timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS end_time timestamptz,
  ADD COLUMN IF NOT EXISTS status text DEFAULT 'in_progress',
  ADD COLUMN IF NOT EXISTS duration_seconds integer,
  ADD COLUMN IF NOT EXISTS template_name text,
  ADD COLUMN IF NOT EXISTS day_name text,
  ADD COLUMN IF NOT EXISTS user_display_name text;

ALTER TABLE public.workout_log_sets
  ADD COLUMN IF NOT EXISTS duration_seconds integer,
  ADD COLUMN IF NOT EXISTS exercise_name text;

ALTER TABLE public.workout_log_sets
  ALTER COLUMN reps_completed DROP NOT NULL;

ALTER TABLE public.workout_log_sets
  DROP CONSTRAINT IF EXISTS workout_log_sets_reps_completed_check;
ALTER TABLE public.workout_log_sets
  ADD CONSTRAINT workout_log_sets_reps_completed_check CHECK (reps_completed IS NULL OR reps_completed >= 0);

-- Ensure EX0398 exists in fresh builds
INSERT INTO public.master_exercises (
  exercise_code, exercise_name, exercise_category, difficulty, workout_location,
  equipment_required, primary_muscles, secondary_muscles, tracking_type
)
VALUES (
  'EX0398', 'Band Kickback (Triceps)', 'Strength', 'Advanced', 'Home Equipment',
  'Resistance Band', ARRAY['Triceps']::text[], ARRAY[]::text[], 'reps'
)
ON CONFLICT (exercise_code) DO NOTHING;

-- 2. Constraints & Foreign Keys
UPDATE public.meal_entries me
SET user_id = nl.user_id
FROM public.nutrition_logs nl
WHERE me.nutrition_log_id = nl.id
  AND me.user_id IS NULL;

ALTER TABLE public.meal_entries
  ALTER COLUMN user_id SET NOT NULL;

ALTER TABLE public.workout_logs
  DROP CONSTRAINT IF EXISTS workout_logs_status_check;
ALTER TABLE public.workout_logs
  ADD CONSTRAINT workout_logs_status_check CHECK (status IN ('in_progress', 'completed', 'abandoned'));

ALTER TABLE public.workout_logs
  DROP CONSTRAINT IF EXISTS workout_logs_template_day_id_fkey;
ALTER TABLE public.workout_logs
  ADD CONSTRAINT workout_logs_template_day_id_fkey
  FOREIGN KEY (template_day_id) REFERENCES public.workout_template_days(id) ON DELETE SET NULL;

ALTER TABLE public.nutrition_target_versions
  DROP CONSTRAINT IF EXISTS nutrition_target_versions_source_check;
ALTER TABLE public.nutrition_target_versions
  ADD CONSTRAINT nutrition_target_versions_source_check CHECK (
    source IN (
      'onboarding',
      'gemini_recommendation',
      'manual_user_edit',
      'user_override',
      'system_invariant_repair',
      'system_recalculation'
    )
  );

ALTER TABLE public.nutrition_progress_updates
  DROP CONSTRAINT IF EXISTS nutrition_progress_updates_user_action_check;
ALTER TABLE public.nutrition_progress_updates
  ADD CONSTRAINT nutrition_progress_updates_user_action_check CHECK (
    user_action IN (
      'pending',
      'accepted',
      'rejected',
      'manual_override',
      'accepted_recommendation',
      'kept_previous',
      'customized'
    )
  );

-- Delete empty abandoned workout logs (> 1 day old or status = 'abandoned')
DELETE FROM public.workout_logs wl
WHERE wl.status = 'abandoned'
  AND NOT EXISTS (SELECT 1 FROM public.workout_log_sets wls WHERE wls.workout_log_id = wl.id);

-- 3. Merge & Deduplicate master_exercises cleanly by exercise_code
DO $$
DECLARE
  rec RECORD;
  v_old_id UUID;
  v_new_id UUID;
BEGIN
  FOR rec IN
    SELECT * FROM (VALUES
      ('EX0158', 'EX0007'), -- Arm Circles
      ('EX0233', 'EX0398'), -- Band Kickback (Triceps)
      ('EX0156', 'EX0051'), -- Bear Crawl
      ('EX0303', 'EX0051'), -- Bear Crawl
      ('EX0155', 'EX0302'), -- Bear Crawl Hold
      ('EX0101', 'EX0299'), -- Bird Dog
      ('EX0185', 'EX0137'), -- Cable Face Pull
      ('EX0194', 'EX0108'), -- Chin-up
      ('EX0221', 'EX0058'), -- Close-Grip Push-up
      ('EX0196', 'EX0113'), -- Commando Pull-up
      ('EX0157', 'EX0052'), -- Crab Walk
      ('EX0304', 'EX0052'), -- Crab Walk
      ('EX0222', 'EX0059'), -- Diamond Push-up
      ('EX0200', 'EX0255'), -- Hammer Curl
      ('EX0148', 'EX0064'), -- Hindu Push-up
      ('EX0223', 'EX0064'), -- Hindu Push-up
      ('EX0146', 'EX0063'), -- Pike Push-up
      ('EX0276', 'EX0154'), -- Plank Shoulder Tap
      ('EX0159', 'EX0008'), -- Reverse Arm Circles
      ('EX0099', 'EX0278'), -- Reverse Plank
      ('EX0187', 'EX0092'), -- Single Arm Cable Press
      ('EX0376', 'EX0382'), -- Standing Hamstring Curl
      ('EX0094', 'EX0301'), -- Superman Hold
      ('EX0160', 'EX0010'), -- Wall Angels
      ('EX0144', 'EX0053'), -- Wall Push-up
      ('EX0218', 'EX0053')  -- Wall Push-up
    ) AS m(old_code, new_code)
  LOOP
    SELECT id INTO v_old_id FROM public.master_exercises WHERE exercise_code = rec.old_code;
    SELECT id INTO v_new_id FROM public.master_exercises WHERE exercise_code = rec.new_code;

    IF v_old_id IS NOT NULL AND v_new_id IS NOT NULL AND v_old_id <> v_new_id THEN
      UPDATE public.workout_log_sets
      SET exercise_id = v_new_id
      WHERE exercise_id = v_old_id;

      UPDATE public.workout_template_exercises
      SET exercise_id = v_new_id
      WHERE exercise_id = v_old_id;

      DELETE FROM public.exercise_favorites ef_old
      WHERE ef_old.exercise_id = v_old_id
        AND EXISTS (
          SELECT 1 FROM public.exercise_favorites ef_new
          WHERE ef_new.user_id = ef_old.user_id AND ef_new.exercise_id = v_new_id
        );

      UPDATE public.exercise_favorites
      SET exercise_id = v_new_id
      WHERE exercise_id = v_old_id;

      UPDATE public.workout_template_versions
      SET days_config = replace(days_config::text, v_old_id::text, v_new_id::text)::jsonb
      WHERE days_config::text LIKE '%' || v_old_id::text || '%';

      DELETE FROM public.master_exercises WHERE id = v_old_id;
    END IF;
  END LOOP;
END $$;

-- Deduplicate any same-(template_day_id, exercise_id) rows created by merging
DELETE FROM public.workout_template_exercises wte
WHERE wte.id IN (
  SELECT id FROM (
    SELECT id,
           ROW_NUMBER() OVER (PARTITION BY template_day_id, exercise_id ORDER BY order_index ASC, created_at ASC) AS rn
    FROM public.workout_template_exercises
  ) ranked
  WHERE ranked.rn > 1
);

-- Renumber order_index sequentially per template_day_id
WITH reordered AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY template_day_id ORDER BY order_index ASC, created_at ASC) - 1 AS new_order
  FROM public.workout_template_exercises
)
UPDATE public.workout_template_exercises wte
SET order_index = reordered.new_order
FROM reordered
WHERE wte.id = reordered.id
  AND wte.order_index IS DISTINCT FROM reordered.new_order;

ALTER TABLE public.master_exercises
  DROP CONSTRAINT IF EXISTS master_exercises_exercise_name_key;
ALTER TABLE public.master_exercises
  ADD CONSTRAINT master_exercises_exercise_name_key UNIQUE (exercise_name);

-- 4. Harden stop_active_habit_session (auth.uid() check, search_path, cross-midnight split)
CREATE OR REPLACE FUNCTION public.stop_active_habit_session(
  p_user_id uuid,
  p_habit_id uuid,
  p_ended_at timestamp with time zone DEFAULT timezone('utc'::text, now()),
  p_active_session_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $function$
DECLARE
  v_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_setting('role', true));
  v_tz TEXT := 'UTC';
  v_active RECORD;
  v_target_seconds INT;
  v_final_duration INT;
  v_additional_seconds INT := 0;
  v_session_index INT;
  v_date TEXT;
  v_end_local_date TEXT;
  v_midnight_utc TIMESTAMPTZ;
  v_day1_duration INT := 0;
  v_day2_duration INT := 0;
  v_total_today_duration INT;
  v_is_completed BOOLEAN;
  v_saved_session RECORD;
  v_saved_log RECORD;
BEGIN
  IF v_role = 'anon' OR (v_role = 'authenticated' AND auth.uid() IS DISTINCT FROM p_user_id) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF p_active_session_id IS NOT NULL THEN
    SELECT * INTO v_saved_session
    FROM public.habit_sessions
    WHERE id = p_active_session_id AND user_id = p_user_id;

    IF v_saved_session IS NOT NULL THEN
      SELECT * INTO v_saved_log
      FROM public.habit_logs
      WHERE user_id = p_user_id AND habit_id = p_habit_id AND date = v_saved_session.date;

      RETURN jsonb_build_object(
        'success', true,
        'already_stopped', true,
        'session', row_to_json(v_saved_session),
        'log', row_to_json(v_saved_log)
      );
    END IF;
  END IF;

  IF p_active_session_id IS NOT NULL THEN
    SELECT * INTO v_active
    FROM public.active_habit_sessions
    WHERE id = p_active_session_id AND user_id = p_user_id
    FOR UPDATE;
  END IF;

  IF v_active IS NULL THEN
    SELECT * INTO v_active
    FROM public.active_habit_sessions
    WHERE user_id = p_user_id AND habit_id = p_habit_id
    FOR UPDATE;
  END IF;

  IF v_active IS NULL THEN
    SELECT * INTO v_saved_session
    FROM public.habit_sessions
    WHERE user_id = p_user_id AND habit_id = p_habit_id
    ORDER BY created_at DESC
    LIMIT 1;

    IF v_saved_session IS NOT NULL AND v_saved_session.ended_at >= (p_ended_at - INTERVAL '2 minutes') THEN
      SELECT * INTO v_saved_log
      FROM public.habit_logs
      WHERE user_id = p_user_id AND habit_id = p_habit_id AND date = v_saved_session.date;

      RETURN jsonb_build_object(
        'success', true,
        'already_stopped', true,
        'session', row_to_json(v_saved_session),
        'log', row_to_json(v_saved_log)
      );
    END IF;

    RETURN jsonb_build_object('success', false, 'reason', 'no_active_session');
  END IF;

  SELECT COALESCE(NULLIF(timezone, ''), 'UTC') INTO v_tz
  FROM public.user_settings
  WHERE user_id = p_user_id;
  v_tz := COALESCE(v_tz, 'UTC');

  v_date := v_active.date;
  v_end_local_date := to_char(p_ended_at AT TIME ZONE v_tz, 'YYYY-MM-DD');

  IF v_active.status = 'RUNNING' AND v_active.last_resumed_at IS NOT NULL THEN
    v_additional_seconds := GREATEST(0, EXTRACT(EPOCH FROM (p_ended_at - v_active.last_resumed_at))::INT);
  END IF;
  v_final_duration := v_active.accumulated_seconds + v_additional_seconds;

  IF v_final_duration <= 0 THEN
    DELETE FROM public.active_habit_sessions WHERE id = v_active.id;
    RETURN jsonb_build_object('success', true, 'duration_seconds', 0, 'session', null, 'log', null);
  END IF;

  SELECT target_duration_seconds INTO v_target_seconds
  FROM public.habits
  WHERE id = p_habit_id AND user_id = p_user_id;

  v_midnight_utc := ((v_date::date + 1)::timestamp AT TIME ZONE v_tz);

  IF v_end_local_date > v_date
     AND v_active.status = 'RUNNING'
     AND v_active.last_resumed_at IS NOT NULL
     AND v_active.last_resumed_at < v_midnight_utc
     AND p_ended_at > v_midnight_utc THEN
    v_day1_duration := v_active.accumulated_seconds + GREATEST(0, EXTRACT(EPOCH FROM (v_midnight_utc - v_active.last_resumed_at))::INT);
    v_day2_duration := GREATEST(0, EXTRACT(EPOCH FROM (p_ended_at - v_midnight_utc))::INT);

    IF v_day1_duration > 0 THEN
      SELECT COALESCE(MAX(session_index), 0) + 1 INTO v_session_index
      FROM public.habit_sessions
      WHERE user_id = p_user_id AND habit_id = p_habit_id AND date = v_date;

      INSERT INTO public.habit_sessions (
        id, user_id, habit_id, date, session_index, started_at, ended_at, duration_seconds, created_at
      ) VALUES (
        v_active.id, p_user_id, p_habit_id, v_date, v_session_index, v_active.started_at, v_midnight_utc, v_day1_duration, v_midnight_utc
      )
      ON CONFLICT (id) DO UPDATE SET
        ended_at = EXCLUDED.ended_at,
        duration_seconds = EXCLUDED.duration_seconds;

      SELECT COALESCE(SUM(duration_seconds), 0) INTO v_total_today_duration
      FROM public.habit_sessions
      WHERE user_id = p_user_id AND habit_id = p_habit_id AND date = v_date;

      v_is_completed := (v_target_seconds IS NOT NULL AND v_target_seconds > 0 AND v_total_today_duration >= v_target_seconds);

      INSERT INTO public.habit_logs (
        user_id, habit_id, date, is_completed, target_duration_seconds, actual_duration_seconds, completed_at, updated_at
      ) VALUES (
        p_user_id, p_habit_id, v_date, v_is_completed, v_target_seconds, v_total_today_duration,
        CASE WHEN v_is_completed THEN v_midnight_utc ELSE NULL END, v_midnight_utc
      )
      ON CONFLICT (habit_id, date) DO UPDATE SET
        is_completed = EXCLUDED.is_completed,
        target_duration_seconds = EXCLUDED.target_duration_seconds,
        actual_duration_seconds = EXCLUDED.actual_duration_seconds,
        completed_at = CASE WHEN EXCLUDED.is_completed THEN COALESCE(public.habit_logs.completed_at, EXCLUDED.completed_at) ELSE NULL END,
        updated_at = EXCLUDED.updated_at;
    END IF;

    IF v_day2_duration > 0 THEN
      SELECT COALESCE(MAX(session_index), 0) + 1 INTO v_session_index
      FROM public.habit_sessions
      WHERE user_id = p_user_id AND habit_id = p_habit_id AND date = v_end_local_date;

      INSERT INTO public.habit_sessions (
        id, user_id, habit_id, date, session_index, started_at, ended_at, duration_seconds, created_at
      ) VALUES (
        gen_random_uuid(), p_user_id, p_habit_id, v_end_local_date, v_session_index, v_midnight_utc, p_ended_at, v_day2_duration, p_ended_at
      )
      RETURNING * INTO v_saved_session;

      SELECT COALESCE(SUM(duration_seconds), 0) INTO v_total_today_duration
      FROM public.habit_sessions
      WHERE user_id = p_user_id AND habit_id = p_habit_id AND date = v_end_local_date;

      v_is_completed := (v_target_seconds IS NOT NULL AND v_target_seconds > 0 AND v_total_today_duration >= v_target_seconds);

      INSERT INTO public.habit_logs (
        user_id, habit_id, date, is_completed, target_duration_seconds, actual_duration_seconds, completed_at, updated_at
      ) VALUES (
        p_user_id, p_habit_id, v_end_local_date, v_is_completed, v_target_seconds, v_total_today_duration,
        CASE WHEN v_is_completed THEN p_ended_at ELSE NULL END, p_ended_at
      )
      ON CONFLICT (habit_id, date) DO UPDATE SET
        is_completed = EXCLUDED.is_completed,
        target_duration_seconds = EXCLUDED.target_duration_seconds,
        actual_duration_seconds = EXCLUDED.actual_duration_seconds,
        completed_at = CASE WHEN EXCLUDED.is_completed THEN COALESCE(public.habit_logs.completed_at, EXCLUDED.completed_at) ELSE NULL END,
        updated_at = EXCLUDED.updated_at
      RETURNING * INTO v_saved_log;
    END IF;
  ELSE
    SELECT COALESCE(MAX(session_index), 0) + 1 INTO v_session_index
    FROM public.habit_sessions
    WHERE user_id = p_user_id AND habit_id = p_habit_id AND date = v_date;

    INSERT INTO public.habit_sessions (
      id, user_id, habit_id, date, session_index, started_at, ended_at, duration_seconds, created_at
    ) VALUES (
      v_active.id, p_user_id, p_habit_id, v_date, v_session_index, v_active.started_at, p_ended_at, v_final_duration, p_ended_at
    )
    ON CONFLICT (id) DO UPDATE SET
      ended_at = EXCLUDED.ended_at,
      duration_seconds = EXCLUDED.duration_seconds
    RETURNING * INTO v_saved_session;

    SELECT COALESCE(SUM(duration_seconds), 0) INTO v_total_today_duration
    FROM public.habit_sessions
    WHERE user_id = p_user_id AND habit_id = p_habit_id AND date = v_date;

    v_is_completed := (v_target_seconds IS NOT NULL AND v_target_seconds > 0 AND v_total_today_duration >= v_target_seconds);

    INSERT INTO public.habit_logs (
      user_id, habit_id, date, is_completed, target_duration_seconds, actual_duration_seconds, completed_at, updated_at
    ) VALUES (
      p_user_id, p_habit_id, v_date, v_is_completed, v_target_seconds, v_total_today_duration,
      CASE WHEN v_is_completed THEN p_ended_at ELSE NULL END, p_ended_at
    )
    ON CONFLICT (habit_id, date) DO UPDATE SET
      is_completed = EXCLUDED.is_completed,
      target_duration_seconds = EXCLUDED.target_duration_seconds,
      actual_duration_seconds = EXCLUDED.actual_duration_seconds,
      completed_at = CASE WHEN EXCLUDED.is_completed THEN COALESCE(public.habit_logs.completed_at, EXCLUDED.completed_at) ELSE NULL END,
      updated_at = EXCLUDED.updated_at
    RETURNING * INTO v_saved_log;
  END IF;

  DELETE FROM public.active_habit_sessions WHERE id = v_active.id;

  RETURN jsonb_build_object(
    'success', true,
    'session', row_to_json(v_saved_session),
    'log', row_to_json(v_saved_log)
  );
END;
$function$;

-- 5. Revoke anon / public execute on all SECURITY DEFINER RPCs
REVOKE ALL ON FUNCTION public.check_and_record_notification(uuid, text, text, text, text, text, text, text, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_record_notification(uuid, text, text, text, text, text, text, text, integer, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.get_active_push_subscriptions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_active_push_subscriptions(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.deactivate_push_endpoint(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deactivate_push_endpoint(text) TO service_role;

REVOKE ALL ON FUNCTION public.get_notification_cron_candidates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_notification_cron_candidates() TO service_role;

REVOKE ALL ON FUNCTION public.get_notification_cron_candidates_v2() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_notification_cron_candidates_v2() TO service_role;

REVOKE ALL ON FUNCTION public.get_user_notification_raw_state(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_notification_raw_state(uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rls_auto_enable() TO service_role;

REVOKE ALL ON FUNCTION public.stop_active_habit_session(uuid, uuid, timestamp with time zone, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stop_active_habit_session(uuid, uuid, timestamp with time zone, uuid) TO authenticated, service_role;

-- 6. Optimize & Harden RLS policies across all tables (TO authenticated, (select auth.uid()), no duplicates)
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can view own profile" ON public.profiles FOR SELECT TO authenticated USING ((SELECT auth.uid()) = id);
CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = id);
CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = id) WITH CHECK ((SELECT auth.uid()) = id);

DROP POLICY IF EXISTS "Users can manage own settings" ON public.user_settings;
CREATE POLICY "Users can manage own settings" ON public.user_settings FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can view own equipment" ON public.user_equipment;
DROP POLICY IF EXISTS "Users can insert own equipment" ON public.user_equipment;
DROP POLICY IF EXISTS "Users can update own equipment" ON public.user_equipment;
DROP POLICY IF EXISTS "Users can delete own equipment" ON public.user_equipment;
CREATE POLICY "Users can manage own equipment" ON public.user_equipment FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can view own weight logs" ON public.weight_logs;
DROP POLICY IF EXISTS "Users can insert own weight logs" ON public.weight_logs;
DROP POLICY IF EXISTS "Users can update own weight logs" ON public.weight_logs;
DROP POLICY IF EXISTS "Users can delete own weight logs" ON public.weight_logs;
CREATE POLICY "Users can manage own weight logs" ON public.weight_logs FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Allow read access to master exercises" ON public.master_exercises;
CREATE POLICY "Allow read access to master exercises" ON public.master_exercises FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Users can view accessible workout templates" ON public.workout_templates;
DROP POLICY IF EXISTS "Users can manage their own workout templates" ON public.workout_templates;
CREATE POLICY "Users can view accessible workout templates" ON public.workout_templates FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()) OR template_type = 'system' OR user_id IS NULL);
CREATE POLICY "Users can insert own workout templates" ON public.workout_templates FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY "Users can update own workout templates" ON public.workout_templates FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY "Users can delete own workout templates" ON public.workout_templates FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Users can view accessible template days" ON public.workout_template_days;
DROP POLICY IF EXISTS "Users can manage their own template days" ON public.workout_template_days;
CREATE POLICY "Users can view accessible template days" ON public.workout_template_days FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.workout_templates wt WHERE wt.id = workout_template_days.template_id AND (wt.user_id = (SELECT auth.uid()) OR wt.template_type = 'system' OR wt.user_id IS NULL)));
CREATE POLICY "Users can insert own template days" ON public.workout_template_days FOR INSERT TO authenticated WITH CHECK (EXISTS (SELECT 1 FROM public.workout_templates wt WHERE wt.id = workout_template_days.template_id AND wt.user_id = (SELECT auth.uid())));
CREATE POLICY "Users can update own template days" ON public.workout_template_days FOR UPDATE TO authenticated USING (EXISTS (SELECT 1 FROM public.workout_templates wt WHERE wt.id = workout_template_days.template_id AND wt.user_id = (SELECT auth.uid()))) WITH CHECK (EXISTS (SELECT 1 FROM public.workout_templates wt WHERE wt.id = workout_template_days.template_id AND wt.user_id = (SELECT auth.uid())));
CREATE POLICY "Users can delete own template days" ON public.workout_template_days FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM public.workout_templates wt WHERE wt.id = workout_template_days.template_id AND wt.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "Users can view accessible template exercises" ON public.workout_template_exercises;
DROP POLICY IF EXISTS "Users can manage their own template exercises" ON public.workout_template_exercises;
CREATE POLICY "Users can view accessible template exercises" ON public.workout_template_exercises FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.workout_template_days wtd JOIN public.workout_templates wt ON wt.id = wtd.template_id WHERE wtd.id = workout_template_exercises.template_day_id AND (wt.user_id = (SELECT auth.uid()) OR wt.template_type = 'system' OR wt.user_id IS NULL)));
CREATE POLICY "Users can insert own template exercises" ON public.workout_template_exercises FOR INSERT TO authenticated WITH CHECK (EXISTS (SELECT 1 FROM public.workout_template_days wtd JOIN public.workout_templates wt ON wt.id = wtd.template_id WHERE wtd.id = workout_template_exercises.template_day_id AND wt.user_id = (SELECT auth.uid())));
CREATE POLICY "Users can update own template exercises" ON public.workout_template_exercises FOR UPDATE TO authenticated USING (EXISTS (SELECT 1 FROM public.workout_template_days wtd JOIN public.workout_templates wt ON wt.id = wtd.template_id WHERE wtd.id = workout_template_exercises.template_day_id AND wt.user_id = (SELECT auth.uid()))) WITH CHECK (EXISTS (SELECT 1 FROM public.workout_template_days wtd JOIN public.workout_templates wt ON wt.id = wtd.template_id WHERE wtd.id = workout_template_exercises.template_day_id AND wt.user_id = (SELECT auth.uid())));
CREATE POLICY "Users can delete own template exercises" ON public.workout_template_exercises FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM public.workout_template_days wtd JOIN public.workout_templates wt ON wt.id = wtd.template_id WHERE wtd.id = workout_template_exercises.template_day_id AND wt.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "Users can manage own workout logs" ON public.workout_logs;
CREATE POLICY "Users can manage own workout logs" ON public.workout_logs FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can manage own workout log sets" ON public.workout_log_sets;
CREATE POLICY "Users can manage own workout log sets" ON public.workout_log_sets FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.workout_logs wl WHERE wl.id = workout_log_sets.workout_log_id AND wl.user_id = (SELECT auth.uid()))) WITH CHECK (EXISTS (SELECT 1 FROM public.workout_logs wl WHERE wl.id = workout_log_sets.workout_log_id AND wl.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "Users can view own nutrition logs" ON public.nutrition_logs;
DROP POLICY IF EXISTS "Users can manage own nutrition logs" ON public.nutrition_logs;
CREATE POLICY "Users can manage own nutrition logs" ON public.nutrition_logs FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can manage own meal entries" ON public.meal_entries;
DROP POLICY IF EXISTS "Users can manage own meal entries direct" ON public.meal_entries;
CREATE POLICY "Users can manage own meal entries" ON public.meal_entries FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.nutrition_logs nl WHERE nl.id = meal_entries.nutrition_log_id AND nl.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "Users can manage their own exercise favorites" ON public.exercise_favorites;
CREATE POLICY "Users can manage their own exercise favorites" ON public.exercise_favorites FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can manage their own habits" ON public.habits;
CREATE POLICY "Users can manage their own habits" ON public.habits FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can manage their own habit sessions" ON public.habit_sessions;
CREATE POLICY "Users can manage their own habit sessions" ON public.habit_sessions FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can manage their own active habit sessions" ON public.active_habit_sessions;
CREATE POLICY "Users can manage their own active habit sessions" ON public.active_habit_sessions FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can manage their own habit logs" ON public.habit_logs;
CREATE POLICY "Users can manage their own habit logs" ON public.habit_logs FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can manage their own daily walking logs" ON public.daily_walking_logs;
CREATE POLICY "Users can manage their own daily walking logs" ON public.daily_walking_logs FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can manage own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can manage own push subscriptions" ON public.push_subscriptions FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can view own notification logs" ON public.notification_logs;
CREATE POLICY "Users can view own notification logs" ON public.notification_logs FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can manage their own workout template versions" ON public.workout_template_versions;
CREATE POLICY "Users can manage their own workout template versions" ON public.workout_template_versions FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can manage their own target versions" ON public.nutrition_target_versions;
CREATE POLICY "Users can manage their own target versions" ON public.nutrition_target_versions FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can manage their own progress updates" ON public.nutrition_progress_updates;
CREATE POLICY "Users can manage their own progress updates" ON public.nutrition_progress_updates FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

COMMIT;
