-- 1. Add timestamps to nutrition_logs
ALTER TABLE public.nutrition_logs
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now());

-- 2. Add preferred reminder hours & quiet hours for hourly cron scheduling
ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS habit_reminder_hour integer CHECK (habit_reminder_hour IS NULL OR (habit_reminder_hour >= 0 AND habit_reminder_hour <= 23)),
  ADD COLUMN IF NOT EXISTS food_reminder_hour integer CHECK (food_reminder_hour IS NULL OR (food_reminder_hour >= 0 AND food_reminder_hour <= 23)),
  ADD COLUMN IF NOT EXISTS workout_reminder_hour integer CHECK (workout_reminder_hour IS NULL OR (workout_reminder_hour >= 0 AND workout_reminder_hour <= 23)),
  ADD COLUMN IF NOT EXISTS quiet_hours_start integer CHECK (quiet_hours_start IS NULL OR (quiet_hours_start >= 0 AND quiet_hours_start <= 23)),
  ADD COLUMN IF NOT EXISTS quiet_hours_end integer CHECK (quiet_hours_end IS NULL OR (quiet_hours_end >= 0 AND quiet_hours_end <= 23));

ALTER TABLE public.habits
  ADD COLUMN IF NOT EXISTS reminder_hour integer CHECK (reminder_hour IS NULL OR (reminder_hour >= 0 AND reminder_hour <= 23));

-- 3. Add missing covering indexes on foreign keys
CREATE INDEX IF NOT EXISTS idx_exercise_favorites_exercise_id ON public.exercise_favorites(exercise_id);
CREATE INDEX IF NOT EXISTS idx_meal_entries_nutrition_log_id ON public.meal_entries(nutrition_log_id);
CREATE INDEX IF NOT EXISTS idx_weight_logs_user_id ON public.weight_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_workout_logs_template_day_id ON public.workout_logs(template_day_id);
CREATE INDEX IF NOT EXISTS idx_workout_template_days_template_id ON public.workout_template_days(template_id);
CREATE INDEX IF NOT EXISTS idx_workout_template_exercises_template_day_id ON public.workout_template_exercises(template_day_id);
CREATE INDEX IF NOT EXISTS idx_workout_template_versions_template_id ON public.workout_template_versions(template_id);
CREATE INDEX IF NOT EXISTS idx_workout_templates_forked_from_template_id ON public.workout_templates(forked_from_template_id);
