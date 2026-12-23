ALTER TABLE public.nutrition_logs
  ADD COLUMN IF NOT EXISTS logging_status text NOT NULL DEFAULT 'unlogged';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'nutrition_logs_logging_status_check'
  ) THEN
    ALTER TABLE public.nutrition_logs
      ADD CONSTRAINT nutrition_logs_logging_status_check
      CHECK (logging_status IN ('unlogged', 'logged', 'partial', 'unable_to_log', 'fasted'));
  END IF;
END $$;

UPDATE public.nutrition_logs
  SET logging_status = 'logged'
  WHERE logging_status = 'unlogged'
    AND (
      COALESCE(total_calories, 0) > 0
      OR COALESCE(total_protein, 0) > 0
      OR COALESCE(total_carbs, 0) > 0
      OR COALESCE(total_fat, 0) > 0
    );
