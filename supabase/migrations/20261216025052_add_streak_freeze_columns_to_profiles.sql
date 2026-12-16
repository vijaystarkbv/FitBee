ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS streak_freeze_count integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS frozen_dates text[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS streak_milestones_awarded integer DEFAULT 0;
