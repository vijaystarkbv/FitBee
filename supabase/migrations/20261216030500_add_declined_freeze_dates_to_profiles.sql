-- Track declined Streak Freeze dates across devices on public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS declined_freeze_dates text[] DEFAULT '{}';
