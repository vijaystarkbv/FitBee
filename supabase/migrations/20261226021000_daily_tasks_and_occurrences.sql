-- Daily Tasks & Calendar: canonical tasks table + immutable task_day_occurrences ledger
-- Supports day-assigned tasks, pure deadline tasks, both dates, selective carry-forward,
-- undo carry-forward, and Drop / Won't Do without rewriting historical days.

CREATE TABLE IF NOT EXISTS public.tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  notes text NULL,
  due_date date NULL,
  current_scheduled_date date NULL,
  status text NOT NULL DEFAULT 'pending',
  completed_at timestamptz NULL,
  completed_on_date date NULL,
  carry_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tasks_status_check CHECK (status IN ('pending', 'completed', 'dropped')),
  CONSTRAINT tasks_carry_count_non_neg CHECK (carry_count >= 0)
);

CREATE INDEX IF NOT EXISTS idx_tasks_user_status_due
  ON public.tasks (user_id, status, due_date);

CREATE INDEX IF NOT EXISTS idx_tasks_user_scheduled
  ON public.tasks (user_id, current_scheduled_date);

ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'tasks'
      AND policyname = 'Users can manage own tasks'
  ) THEN
    CREATE POLICY "Users can manage own tasks"
      ON public.tasks
      FOR ALL
      TO authenticated
      USING ((SELECT auth.uid()) = user_id)
      WITH CHECK ((SELECT auth.uid()) = user_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.task_day_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  scheduled_date date NOT NULL,
  day_status text NOT NULL DEFAULT 'pending',
  carried_from_date date NULL,
  carried_to_date date NULL,
  acted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT task_day_occurrences_unique UNIQUE (task_id, scheduled_date),
  CONSTRAINT task_day_occurrences_status_check CHECK (
    day_status IN ('pending', 'completed', 'carried_forward', 'dropped')
  )
);

CREATE INDEX IF NOT EXISTS idx_task_occ_user_date
  ON public.task_day_occurrences (user_id, scheduled_date);

CREATE INDEX IF NOT EXISTS idx_task_occ_task_date
  ON public.task_day_occurrences (task_id, scheduled_date ASC);

ALTER TABLE public.task_day_occurrences ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'task_day_occurrences'
      AND policyname = 'Users can manage own task day occurrences'
  ) THEN
    CREATE POLICY "Users can manage own task day occurrences"
      ON public.task_day_occurrences
      FOR ALL
      TO authenticated
      USING ((SELECT auth.uid()) = user_id)
      WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
          SELECT 1 FROM public.tasks t
          WHERE t.id = task_day_occurrences.task_id
            AND t.user_id = (SELECT auth.uid())
        )
      );
  END IF;
END $$;

-- Atomically carries forward a task occurrence from p_from_date -> p_to_date.
-- Leaves source occurrence immutable as 'carried_forward' and NEVER changes due_date.
CREATE OR REPLACE FUNCTION public.carry_forward_task_atomic(
  p_task_id uuid,
  p_from_date date,
  p_to_date date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_task public.tasks;
  v_src public.task_day_occurrences;
  v_dst public.task_day_occurrences;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_to_date <= p_from_date THEN
    RAISE EXCEPTION 'Destination date must be after the source date.';
  END IF;

  SELECT * INTO v_task
  FROM public.tasks
  WHERE id = p_task_id AND user_id = v_user_id
  FOR UPDATE;

  IF v_task.id IS NULL THEN
    RAISE EXCEPTION 'Task not found.';
  END IF;

  IF v_task.status <> 'pending' THEN
    RAISE EXCEPTION 'Only pending tasks can be carried forward.';
  END IF;

  SELECT * INTO v_src
  FROM public.task_day_occurrences
  WHERE task_id = p_task_id
    AND scheduled_date = p_from_date
    AND user_id = v_user_id
  FOR UPDATE;

  IF v_src.id IS NULL THEN
    RAISE EXCEPTION 'Source task occurrence not found.';
  END IF;

  IF v_src.day_status <> 'pending' THEN
    RAISE EXCEPTION 'This day entry has already been acted on.';
  END IF;

  -- Mark original day strictly immutable as carried_forward
  UPDATE public.task_day_occurrences
  SET day_status = 'carried_forward',
      carried_to_date = p_to_date,
      acted_at = now()
  WHERE id = v_src.id
  RETURNING * INTO v_src;

  -- Create or reopen destination occurrence with explicit carried_from_date pointer
  INSERT INTO public.task_day_occurrences (
    user_id, task_id, scheduled_date, day_status, carried_from_date, carried_to_date, acted_at
  ) VALUES (
    v_user_id, p_task_id, p_to_date, 'pending', p_from_date, NULL, NULL
  )
  ON CONFLICT (task_id, scheduled_date) DO UPDATE
  SET day_status = 'pending',
      carried_from_date = EXCLUDED.carried_from_date,
      carried_to_date = NULL,
      acted_at = NULL
  RETURNING * INTO v_dst;

  UPDATE public.tasks
  SET current_scheduled_date = p_to_date,
      carry_count = carry_count + 1,
      updated_at = now()
  WHERE id = p_task_id
  RETURNING * INTO v_task;

  RETURN jsonb_build_object(
    'task', to_jsonb(v_task),
    'source_occurrence', to_jsonb(v_src),
    'target_occurrence', to_jsonb(v_dst)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.carry_forward_task_atomic(uuid, date, date) TO authenticated;

-- Atomically undoes a carry-forward while the target occurrence is still pending.
CREATE OR REPLACE FUNCTION public.undo_carry_forward_task_atomic(
  p_task_id uuid,
  p_target_date date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_task public.tasks;
  v_dst public.task_day_occurrences;
  v_src public.task_day_occurrences;
  v_from_date date;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_task
  FROM public.tasks
  WHERE id = p_task_id AND user_id = v_user_id
  FOR UPDATE;

  IF v_task.id IS NULL THEN
    RAISE EXCEPTION 'Task not found.';
  END IF;

  SELECT * INTO v_dst
  FROM public.task_day_occurrences
  WHERE task_id = p_task_id
    AND scheduled_date = p_target_date
    AND user_id = v_user_id
  FOR UPDATE;

  IF v_dst.id IS NULL OR v_dst.carried_from_date IS NULL THEN
    RAISE EXCEPTION 'No carry-forward record to undo on this date.';
  END IF;

  IF v_dst.day_status <> 'pending' THEN
    RAISE EXCEPTION 'Cannot undo after completing or dropping this day entry.';
  END IF;

  v_from_date := v_dst.carried_from_date;

  DELETE FROM public.task_day_occurrences WHERE id = v_dst.id;

  UPDATE public.task_day_occurrences
  SET day_status = 'pending',
      carried_to_date = NULL,
      acted_at = NULL
  WHERE task_id = p_task_id
    AND scheduled_date = v_from_date
    AND user_id = v_user_id
  RETURNING * INTO v_src;

  UPDATE public.tasks
  SET current_scheduled_date = v_from_date,
      carry_count = greatest(0, carry_count - 1),
      updated_at = now()
  WHERE id = p_task_id
  RETURNING * INTO v_task;

  RETURN jsonb_build_object(
    'task', to_jsonb(v_task),
    'restored_occurrence', to_jsonb(v_src)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.undo_carry_forward_task_atomic(uuid, date) TO authenticated;
