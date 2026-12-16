-- Additive migration: optional notes/tags on active & completed habit sessions + monthly analytics index
ALTER TABLE public.habit_sessions
  ADD COLUMN IF NOT EXISTS note text DEFAULT NULL;

ALTER TABLE public.active_habit_sessions
  ADD COLUMN IF NOT EXISTS note text DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_habit_sessions_user_habit_date
  ON public.habit_sessions (user_id, habit_id, date);
