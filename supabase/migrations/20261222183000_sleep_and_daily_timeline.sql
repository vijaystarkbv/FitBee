-- FitBee: Sleep Tracking & Daily Timeline (additive, backwards-compatible)

-- 1. Sleep Tracking Sessions (Wake-day attributed; manual v1, no manual sleep stages)
CREATE TABLE IF NOT EXISTS public.sleep_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL,
  duration_seconds integer NOT NULL CHECK (duration_seconds > 0),
  wake_date date NOT NULL,
  quality_rating smallint CHECK (quality_rating IS NULL OR (quality_rating >= 1 AND quality_rating <= 5)),
  notes text,
  source text NOT NULL DEFAULT 'sleep_tracker' CHECK (source IN ('sleep_tracker', 'timeline')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sleep_sessions_time_order CHECK (ended_at > started_at)
);

CREATE INDEX IF NOT EXISTS idx_sleep_sessions_user_wake_date
  ON public.sleep_sessions (user_id, wake_date DESC);
CREATE INDEX IF NOT EXISTS idx_sleep_sessions_user_started_at
  ON public.sleep_sessions (user_id, started_at DESC);

ALTER TABLE public.sleep_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own sleep_sessions" ON public.sleep_sessions;
CREATE POLICY "Users can view own sleep_sessions"
  ON public.sleep_sessions FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own sleep_sessions" ON public.sleep_sessions;
CREATE POLICY "Users can insert own sleep_sessions"
  ON public.sleep_sessions FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own sleep_sessions" ON public.sleep_sessions;
CREATE POLICY "Users can update own sleep_sessions"
  ON public.sleep_sessions FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own sleep_sessions" ON public.sleep_sessions;
CREATE POLICY "Users can delete own sleep_sessions"
  ON public.sleep_sessions FOR DELETE USING (auth.uid() = user_id);

-- 2. Daily Timeline Categories (default + user-created)
CREATE TABLE IF NOT EXISTS public.timeline_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  color_token text NOT NULL DEFAULT 'accent',
  icon_key text NOT NULL DEFAULT 'clock',
  system_key text,
  is_default boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_timeline_categories_user_lower_name
  ON public.timeline_categories (user_id, lower(name));
CREATE INDEX IF NOT EXISTS idx_timeline_categories_user_sort
  ON public.timeline_categories (user_id, sort_order);

ALTER TABLE public.timeline_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own timeline_categories" ON public.timeline_categories;
CREATE POLICY "Users can view own timeline_categories"
  ON public.timeline_categories FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own timeline_categories" ON public.timeline_categories;
CREATE POLICY "Users can insert own timeline_categories"
  ON public.timeline_categories FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own timeline_categories" ON public.timeline_categories;
CREATE POLICY "Users can update own timeline_categories"
  ON public.timeline_categories FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own timeline_categories" ON public.timeline_categories;
CREATE POLICY "Users can delete own timeline_categories"
  ON public.timeline_categories FOR DELETE USING (auth.uid() = user_id);

-- 3. Daily Timeline Activity Presets (NOT habits — reusable labels only)
CREATE TABLE IF NOT EXISTS public.timeline_presets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category_id uuid REFERENCES public.timeline_categories(id) ON DELETE SET NULL,
  name text NOT NULL,
  default_duration_seconds integer,
  default_layer text NOT NULL DEFAULT 'primary' CHECK (default_layer IN ('primary', 'background')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_timeline_presets_user_name
  ON public.timeline_presets (user_id, name);

ALTER TABLE public.timeline_presets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own timeline_presets" ON public.timeline_presets;
CREATE POLICY "Users can view own timeline_presets"
  ON public.timeline_presets FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own timeline_presets" ON public.timeline_presets;
CREATE POLICY "Users can insert own timeline_presets"
  ON public.timeline_presets FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own timeline_presets" ON public.timeline_presets;
CREATE POLICY "Users can update own timeline_presets"
  ON public.timeline_presets FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own timeline_presets" ON public.timeline_presets;
CREATE POLICY "Users can delete own timeline_presets"
  ON public.timeline_presets FOR DELETE USING (auth.uid() = user_id);

-- 4. Standalone Daily Timeline Entries (Recorded Activity + Explicit Downtime)
CREATE TABLE IF NOT EXISTS public.timeline_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category_id uuid REFERENCES public.timeline_categories(id) ON DELETE SET NULL,
  preset_id uuid REFERENCES public.timeline_presets(id) ON DELETE SET NULL,
  title text NOT NULL,
  entry_kind text NOT NULL DEFAULT 'activity' CHECK (entry_kind IN ('activity', 'downtime')),
  layer text NOT NULL DEFAULT 'primary' CHECK (layer IN ('primary', 'background')),
  recording_method text NOT NULL DEFAULT 'manual'
    CHECK (recording_method IN ('activity_timer', 'stopwatch', 'countdown', 'manual', 'converted_from_hitlist')),
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL,
  duration_seconds integer NOT NULL CHECK (duration_seconds > 0),
  active_segments jsonb,
  target_countdown_seconds integer,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT timeline_entries_time_order CHECK (ended_at > started_at)
);

CREATE INDEX IF NOT EXISTS idx_timeline_entries_user_started_at
  ON public.timeline_entries (user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_timeline_entries_user_ended_at
  ON public.timeline_entries (user_id, ended_at DESC);

ALTER TABLE public.timeline_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own timeline_entries" ON public.timeline_entries;
CREATE POLICY "Users can view own timeline_entries"
  ON public.timeline_entries FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own timeline_entries" ON public.timeline_entries;
CREATE POLICY "Users can insert own timeline_entries"
  ON public.timeline_entries FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own timeline_entries" ON public.timeline_entries;
CREATE POLICY "Users can update own timeline_entries"
  ON public.timeline_entries FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own timeline_entries" ON public.timeline_entries;
CREATE POLICY "Users can delete own timeline_entries"
  ON public.timeline_entries FOR DELETE USING (auth.uid() = user_id);

-- 5. Active Live Timeline Sessions (Method A timer, Method C countdown, Method D quick stopwatch)
CREATE TABLE IF NOT EXISTS public.active_timeline_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category_id uuid REFERENCES public.timeline_categories(id) ON DELETE SET NULL,
  preset_id uuid REFERENCES public.timeline_presets(id) ON DELETE SET NULL,
  title text,
  entry_kind text NOT NULL DEFAULT 'activity' CHECK (entry_kind IN ('activity', 'downtime')),
  layer text NOT NULL DEFAULT 'primary' CHECK (layer IN ('primary', 'background')),
  recording_method text NOT NULL DEFAULT 'activity_timer'
    CHECK (recording_method IN ('activity_timer', 'stopwatch', 'countdown')),
  status text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'PAUSED')),
  started_at timestamptz NOT NULL,
  last_resumed_at timestamptz,
  accumulated_seconds integer NOT NULL DEFAULT 0,
  active_segments jsonb NOT NULL DEFAULT '[]'::jsonb,
  target_countdown_seconds integer,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_active_timeline_sessions_user_status
  ON public.active_timeline_sessions (user_id, status);

ALTER TABLE public.active_timeline_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own active_timeline_sessions" ON public.active_timeline_sessions;
CREATE POLICY "Users can view own active_timeline_sessions"
  ON public.active_timeline_sessions FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own active_timeline_sessions" ON public.active_timeline_sessions;
CREATE POLICY "Users can insert own active_timeline_sessions"
  ON public.active_timeline_sessions FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own active_timeline_sessions" ON public.active_timeline_sessions;
CREATE POLICY "Users can update own active_timeline_sessions"
  ON public.active_timeline_sessions FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own active_timeline_sessions" ON public.active_timeline_sessions;
CREATE POLICY "Users can delete own active_timeline_sessions"
  ON public.active_timeline_sessions FOR DELETE USING (auth.uid() = user_id);

-- 6. Additive columns on existing Hitlist tables (zero breaking changes)
ALTER TABLE public.habits
  ADD COLUMN IF NOT EXISTS timeline_category_key text;

ALTER TABLE public.habit_sessions
  ADD COLUMN IF NOT EXISTS is_unplaced boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS active_segments jsonb;

ALTER TABLE public.active_habit_sessions
  ADD COLUMN IF NOT EXISTS active_segments jsonb NOT NULL DEFAULT '[]'::jsonb;
