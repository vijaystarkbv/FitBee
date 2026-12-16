-- Ensures public.master_exercises exists prior to 20260803_master_exercise_library.sql
CREATE TABLE IF NOT EXISTS public.master_exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exercise_code text NOT NULL UNIQUE,
  exercise_name text NOT NULL,
  exercise_category text NOT NULL,
  exercise_group text,
  difficulty text NOT NULL CHECK (difficulty IN ('Beginner', 'Intermediate', 'Advanced')),
  workout_location text NOT NULL CHECK (workout_location IN ('Home', 'Home Equipment', 'Gym')),
  equipment_required text NOT NULL,
  primary_muscles text[] DEFAULT '{}'::text[],
  secondary_muscles text[] DEFAULT '{}'::text[],
  breathing text,
  tempo text,
  movement_pattern text,
  exercise_type text,
  animation_key text,
  animation_status text,
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.master_exercises ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read access to master exercises" ON public.master_exercises;
CREATE POLICY "Allow read access to master exercises"
  ON public.master_exercises
  FOR SELECT
  USING (true);
