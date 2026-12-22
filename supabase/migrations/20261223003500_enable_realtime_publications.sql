-- FitBee: Ensure all synced tables are included in supabase_realtime publication

DO $$
DECLARE
  tbl text;
  tables text[] := ARRAY[
    'profiles',
    'nutrition_logs',
    'meal_entries',
    'workout_logs',
    'workout_log_sets',
    'workout_templates',
    'daily_walking_logs',
    'weight_logs',
    'sleep_sessions',
    'timeline_entries',
    'active_timeline_sessions',
    'habits',
    'habit_sessions',
    'habit_logs',
    'active_habit_sessions'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = tbl
    ) AND NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;
