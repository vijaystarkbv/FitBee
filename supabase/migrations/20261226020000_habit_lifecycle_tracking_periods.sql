-- Habits Tracker Lifecycle: archived_at timestamp + habit_tracking_periods table
-- Backfills existing habits cleanly with zero data loss.

ALTER TABLE public.habits
  ADD COLUMN IF NOT EXISTS archived_at timestamptz NULL;

CREATE TABLE IF NOT EXISTS public.habit_tracking_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  habit_id uuid NOT NULL REFERENCES public.habits(id) ON DELETE CASCADE,
  started_date text NOT NULL,
  ended_date text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT habit_tracking_periods_valid_dates CHECK (ended_date IS NULL OR ended_date >= started_date)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_habit_tracking_periods_one_open
  ON public.habit_tracking_periods (habit_id)
  WHERE ended_date IS NULL;

CREATE INDEX IF NOT EXISTS idx_habit_tracking_periods_user_habit
  ON public.habit_tracking_periods (user_id, habit_id, started_date ASC);

ALTER TABLE public.habit_tracking_periods ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'habit_tracking_periods'
      AND policyname = 'Users can manage own habit tracking periods'
  ) THEN
    CREATE POLICY "Users can manage own habit tracking periods"
      ON public.habit_tracking_periods
      FOR ALL
      TO authenticated
      USING ((SELECT auth.uid()) = user_id)
      WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
          SELECT 1 FROM public.habits h
          WHERE h.id = habit_tracking_periods.habit_id
            AND h.user_id = (SELECT auth.uid())
        )
      );
  END IF;
END $$;

-- Backfill one tracking period per existing habit using earliest log/session date or created_at
INSERT INTO public.habit_tracking_periods (user_id, habit_id, started_date, ended_date)
SELECT
  h.user_id,
  h.id,
  LEAST(
    to_char(h.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
    coalesce((SELECT min(hl.date) FROM public.habit_logs hl WHERE hl.habit_id = h.id), to_char(h.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')),
    coalesce((SELECT min(hs.date) FROM public.habit_sessions hs WHERE hs.habit_id = h.id), to_char(h.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD'))
  ) AS started_date,
  CASE WHEN h.is_active THEN NULL ELSE to_char(coalesce(h.archived_at, h.updated_at, now()) AT TIME ZONE 'UTC', 'YYYY-MM-DD') END AS ended_date
FROM public.habits h
WHERE NOT EXISTS (
  SELECT 1 FROM public.habit_tracking_periods p WHERE p.habit_id = h.id
);

-- Atomic Archive Habit RPC (sets is_active=false, archived_at, closes active period, clears live timer)
CREATE OR REPLACE FUNCTION public.archive_habit_atomic(
  p_habit_id uuid,
  p_today_date text
)
RETURNS public.habits
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_habit public.habits;
  v_open_start text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  UPDATE public.habits
  SET is_active = false,
      archived_at = now(),
      updated_at = now()
  WHERE id = p_habit_id
    AND user_id = v_user_id
  RETURNING * INTO v_habit;

  IF v_habit.id IS NULL THEN
    RAISE EXCEPTION 'Habit not found.';
  END IF;

  SELECT started_date INTO v_open_start
  FROM public.habit_tracking_periods
  WHERE habit_id = p_habit_id AND user_id = v_user_id AND ended_date IS NULL
  LIMIT 1;

  IF v_open_start IS NOT NULL THEN
    UPDATE public.habit_tracking_periods
    SET ended_date = greatest(v_open_start, p_today_date)
    WHERE habit_id = p_habit_id
      AND user_id = v_user_id
      AND ended_date IS NULL;
  ELSE
    -- Ensure at least one closed period exists even if legacy row had none
    IF NOT EXISTS (
      SELECT 1 FROM public.habit_tracking_periods WHERE habit_id = p_habit_id AND user_id = v_user_id
    ) THEN
      INSERT INTO public.habit_tracking_periods (user_id, habit_id, started_date, ended_date)
      VALUES (
        v_user_id,
        p_habit_id,
        least(to_char(v_habit.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD'), p_today_date),
        p_today_date
      );
    END IF;
  END IF;

  DELETE FROM public.active_habit_sessions
  WHERE habit_id = p_habit_id AND user_id = v_user_id;

  RETURN v_habit;
END;
$$;

GRANT EXECUTE ON FUNCTION public.archive_habit_atomic(uuid, text) TO authenticated;

-- Atomic Restore Habit RPC (reactivates existing habit ID; reopens same-day period or starts a new one)
CREATE OR REPLACE FUNCTION public.restore_habit_atomic(
  p_habit_id uuid,
  p_today_date text
)
RETURNS public.habits
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_habit public.habits;
  v_latest_period public.habit_tracking_periods;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  UPDATE public.habits
  SET is_active = true,
      archived_at = NULL,
      updated_at = now()
  WHERE id = p_habit_id
    AND user_id = v_user_id
  RETURNING * INTO v_habit;

  IF v_habit.id IS NULL THEN
    RAISE EXCEPTION 'Habit not found.';
  END IF;

  -- If there is already an open period, leave it untouched
  IF EXISTS (
    SELECT 1 FROM public.habit_tracking_periods
    WHERE habit_id = p_habit_id AND user_id = v_user_id AND ended_date IS NULL
  ) THEN
    RETURN v_habit;
  END IF;

  SELECT * INTO v_latest_period
  FROM public.habit_tracking_periods
  WHERE habit_id = p_habit_id AND user_id = v_user_id
  ORDER BY started_date DESC, created_at DESC
  LIMIT 1;

  -- Same-day archive -> restore: reopen existing period cleanly
  IF v_latest_period.id IS NOT NULL AND v_latest_period.ended_date >= p_today_date THEN
    UPDATE public.habit_tracking_periods
    SET ended_date = NULL
    WHERE id = v_latest_period.id;
  ELSE
    INSERT INTO public.habit_tracking_periods (user_id, habit_id, started_date, ended_date)
    VALUES (v_user_id, p_habit_id, p_today_date, NULL);
  END IF;

  RETURN v_habit;
END;
$$;

GRANT EXECUTE ON FUNCTION public.restore_habit_atomic(uuid, text) TO authenticated;
