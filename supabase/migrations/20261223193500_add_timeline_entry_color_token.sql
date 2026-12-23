ALTER TABLE public.timeline_entries
  ADD COLUMN IF NOT EXISTS color_token text;
