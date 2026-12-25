-- Pinned Meal Staples (synced across devices) + authoritative nutrition log re-sum
-- and atomic cross-date meal move RPCs.

CREATE TABLE IF NOT EXISTS public.pinned_meals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  meal_key text NOT NULL,
  raw_text text NOT NULL,
  calories integer NOT NULL DEFAULT 0,
  protein integer NOT NULL DEFAULT 0,
  carbs integer NOT NULL DEFAULT 0,
  fat integer NOT NULL DEFAULT 0,
  parsed_breakdown jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pinned_meals_user_key_unique UNIQUE (user_id, meal_key)
);

CREATE INDEX IF NOT EXISTS idx_pinned_meals_user_created
  ON public.pinned_meals (user_id, created_at DESC);

ALTER TABLE public.pinned_meals ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'pinned_meals'
      AND policyname = 'Users can manage own pinned meals'
  ) THEN
    CREATE POLICY "Users can manage own pinned meals"
      ON public.pinned_meals
      FOR ALL
      TO authenticated
      USING ((SELECT auth.uid()) = user_id)
      WITH CHECK ((SELECT auth.uid()) = user_id);
  END IF;
END $$;

-- Authoritatively re-sums meal_entries into nutrition_logs and applies
-- honest logging_status transitions for a given date.
CREATE OR REPLACE FUNCTION public.sync_nutrition_log_totals(
  p_date date,
  p_status_hint text DEFAULT NULL
)
RETURNS public.nutrition_logs
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_log public.nutrition_logs;
  v_sum_cal integer := 0;
  v_sum_p integer := 0;
  v_sum_c integer := 0;
  v_sum_f integer := 0;
  v_count integer := 0;
  v_next_status text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  INSERT INTO public.nutrition_logs (
    user_id, date, total_calories, total_protein, total_carbs, total_fat, logging_status, updated_at
  ) VALUES (
    v_user_id, p_date, 0, 0, 0, 0, 'unlogged', now()
  )
  ON CONFLICT (user_id, date) DO NOTHING;

  SELECT * INTO v_log
  FROM public.nutrition_logs
  WHERE user_id = v_user_id AND date = p_date
  FOR UPDATE;

  SELECT
    coalesce(sum(calories), 0)::integer,
    coalesce(sum(protein), 0)::integer,
    coalesce(sum(carbs), 0)::integer,
    coalesce(sum(fat), 0)::integer,
    count(*)::integer
  INTO v_sum_cal, v_sum_p, v_sum_c, v_sum_f, v_count
  FROM public.meal_entries
  WHERE nutrition_log_id = v_log.id
    AND user_id = v_user_id;

  IF v_count = 0 THEN
    IF p_status_hint IN ('unable_to_log', 'fasted', 'unlogged') THEN
      v_next_status := p_status_hint;
    ELSIF v_log.logging_status IN ('logged', 'partial') THEN
      v_next_status := 'unlogged';
    ELSE
      v_next_status := coalesce(v_log.logging_status, 'unlogged');
    END IF;
  ELSE
    IF p_status_hint IN ('logged', 'partial') THEN
      v_next_status := p_status_hint;
    ELSIF v_log.logging_status = 'partial' THEN
      v_next_status := 'partial';
    ELSE
      v_next_status := 'logged';
    END IF;
  END IF;

  UPDATE public.nutrition_logs
  SET total_calories = v_sum_cal,
      total_protein = v_sum_p,
      total_carbs = v_sum_c,
      total_fat = v_sum_f,
      logging_status = v_next_status,
      updated_at = now()
  WHERE id = v_log.id
  RETURNING * INTO v_log;

  RETURN v_log;
END;
$$;

GRANT EXECUTE ON FUNCTION public.sync_nutrition_log_totals(date, text) TO authenticated;

-- Atomically moves a meal_entry from its current day to p_target_date
-- and re-sums BOTH days in one transaction.
CREATE OR REPLACE FUNCTION public.move_meal_entry_to_date(
  p_meal_id uuid,
  p_target_date date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_meal public.meal_entries;
  v_source_log public.nutrition_logs;
  v_target_log public.nutrition_logs;
  v_updated_source public.nutrition_logs;
  v_updated_target public.nutrition_logs;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  -- Allow +1 day buffer for far-east timezones relative to DB UTC date; UI enforces local today.
  IF p_target_date > (CURRENT_DATE + 1) THEN
    RAISE EXCEPTION 'Cannot move meals to a future date.';
  END IF;

  SELECT * INTO v_meal
  FROM public.meal_entries
  WHERE id = p_meal_id AND user_id = v_user_id
  FOR UPDATE;

  IF v_meal.id IS NULL THEN
    RAISE EXCEPTION 'Meal entry not found.';
  END IF;

  SELECT * INTO v_source_log
  FROM public.nutrition_logs
  WHERE id = v_meal.nutrition_log_id AND user_id = v_user_id;

  IF v_source_log.id IS NULL THEN
    RAISE EXCEPTION 'Source nutrition log not found.';
  END IF;

  IF v_source_log.date = p_target_date THEN
    RETURN jsonb_build_object(
      'meal', to_jsonb(v_meal),
      'source_log', to_jsonb(v_source_log),
      'target_log', to_jsonb(v_source_log),
      'previous_target_status', v_source_log.logging_status
    );
  END IF;

  INSERT INTO public.nutrition_logs (
    user_id, date, total_calories, total_protein, total_carbs, total_fat, logging_status, updated_at
  ) VALUES (
    v_user_id, p_target_date, 0, 0, 0, 0, 'unlogged', now()
  )
  ON CONFLICT (user_id, date) DO NOTHING;

  SELECT * INTO v_target_log
  FROM public.nutrition_logs
  WHERE user_id = v_user_id AND date = p_target_date
  FOR UPDATE;

  UPDATE public.meal_entries
  SET nutrition_log_id = v_target_log.id
  WHERE id = v_meal.id AND user_id = v_user_id
  RETURNING * INTO v_meal;

  v_updated_source := public.sync_nutrition_log_totals(v_source_log.date, NULL);
  v_updated_target := public.sync_nutrition_log_totals(p_target_date, NULL);

  RETURN jsonb_build_object(
    'meal', to_jsonb(v_meal),
    'source_log', to_jsonb(v_updated_source),
    'target_log', to_jsonb(v_updated_target),
    'previous_target_status', v_target_log.logging_status
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.move_meal_entry_to_date(uuid, date) TO authenticated;
