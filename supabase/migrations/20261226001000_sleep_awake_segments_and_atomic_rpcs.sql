-- Sleep mid-sleep awakenings (exact windows + rough total fallback)
-- plus atomic save/replace and split-night merge RPCs.

ALTER TABLE public.sleep_sessions
  ADD COLUMN IF NOT EXISTS awake_segments jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.sleep_sessions
  ADD COLUMN IF NOT EXISTS awake_seconds integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sleep_sessions_awake_seconds_non_neg'
  ) THEN
    ALTER TABLE public.sleep_sessions
      ADD CONSTRAINT sleep_sessions_awake_seconds_non_neg CHECK (awake_seconds >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sleep_sessions_awake_segments_is_array'
  ) THEN
    ALTER TABLE public.sleep_sessions
      ADD CONSTRAINT sleep_sessions_awake_segments_is_array CHECK (jsonb_typeof(awake_segments) = 'array');
  END IF;
END $$;

-- Atomically saves (inserts or updates) a sleep session and optionally deletes
-- overlapping sessions in the same transaction so network drops can never wipe data.
CREATE OR REPLACE FUNCTION public.save_sleep_session_atomic(
  p_session_id uuid DEFAULT NULL,
  p_started_at timestamptz DEFAULT NULL,
  p_ended_at timestamptz DEFAULT NULL,
  p_wake_date date DEFAULT NULL,
  p_quality_rating smallint DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_source text DEFAULT 'sleep_tracker',
  p_awake_segments jsonb DEFAULT '[]'::jsonb,
  p_awake_seconds integer DEFAULT 0,
  p_replace_overlapping_ids uuid[] DEFAULT ARRAY[]::uuid[]
)
RETURNS public.sleep_sessions
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_in_bed_sec integer;
  v_seg jsonb;
  v_seg_start timestamptz;
  v_seg_end timestamptz;
  v_prev_end timestamptz := NULL;
  v_clean_segments jsonb := '[]'::jsonb;
  v_computed_awake_sec integer := 0;
  v_final_awake_sec integer;
  v_duration_sec integer;
  v_quality smallint;
  v_notes text;
  v_source text;
  v_result public.sleep_sessions;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_started_at IS NULL OR p_ended_at IS NULL OR p_ended_at <= p_started_at THEN
    RAISE EXCEPTION 'Wake time must be after sleep start time.';
  END IF;

  v_in_bed_sec := round(extract(epoch FROM (p_ended_at - p_started_at)))::integer;
  IF v_in_bed_sec > 20 * 3600 THEN
    RAISE EXCEPTION 'Single sleep session cannot exceed 20 hours.';
  END IF;

  IF p_awake_segments IS NOT NULL
     AND jsonb_typeof(p_awake_segments) = 'array'
     AND jsonb_array_length(p_awake_segments) > 0 THEN
    -- Sort segments chronologically and validate strict bounds & non-overlap
    FOR v_seg IN
      SELECT value
      FROM jsonb_array_elements(p_awake_segments) AS t(value)
      ORDER BY (value->>'started_at')::timestamptz ASC
    LOOP
      v_seg_start := (v_seg->>'started_at')::timestamptz;
      v_seg_end := (v_seg->>'ended_at')::timestamptz;

      IF v_seg_start IS NULL OR v_seg_end IS NULL OR v_seg_end <= v_seg_start THEN
        RAISE EXCEPTION 'Each awake window must have an end time after its start time.';
      END IF;
      IF v_seg_start <= p_started_at OR v_seg_end >= p_ended_at THEN
        RAISE EXCEPTION 'Awake windows must fall strictly between bedtime and wake time.';
      END IF;
      IF v_prev_end IS NOT NULL AND v_seg_start < v_prev_end THEN
        RAISE EXCEPTION 'Awake windows cannot overlap each other.';
      END IF;

      v_computed_awake_sec := v_computed_awake_sec + round(extract(epoch FROM (v_seg_end - v_seg_start)))::integer;
      v_clean_segments := v_clean_segments || jsonb_build_object(
        'started_at', v_seg_start,
        'ended_at', v_seg_end
      );
      v_prev_end := v_seg_end;
    END LOOP;

    v_final_awake_sec := v_computed_awake_sec;
  ELSE
    v_clean_segments := '[]'::jsonb;
    v_final_awake_sec := greatest(0, coalesce(p_awake_seconds, 0));
  END IF;

  IF v_in_bed_sec - v_final_awake_sec < 300 THEN
    RAISE EXCEPTION 'Net sleep must be at least 5 minutes.';
  END IF;

  v_duration_sec := v_in_bed_sec - v_final_awake_sec;
  v_quality := CASE
    WHEN p_quality_rating IS NULL THEN NULL
    ELSE least(5, greatest(1, p_quality_rating))::smallint
  END;
  v_notes := NULLIF(btrim(coalesce(p_notes, '')), '');
  v_source := CASE WHEN p_source IN ('sleep_tracker', 'timeline') THEN p_source ELSE 'sleep_tracker' END;

  -- Remove explicitly replaced overlapping rows inside the same transaction
  IF p_replace_overlapping_ids IS NOT NULL AND array_length(p_replace_overlapping_ids, 1) > 0 THEN
    DELETE FROM public.sleep_sessions
    WHERE user_id = v_user_id
      AND id = ANY(p_replace_overlapping_ids)
      AND (p_session_id IS NULL OR id <> p_session_id);
  END IF;

  IF p_session_id IS NOT NULL THEN
    UPDATE public.sleep_sessions
    SET started_at = p_started_at,
        ended_at = p_ended_at,
        duration_seconds = v_duration_sec,
        awake_seconds = v_final_awake_sec,
        awake_segments = v_clean_segments,
        wake_date = p_wake_date,
        quality_rating = v_quality,
        notes = v_notes,
        updated_at = now()
    WHERE id = p_session_id
      AND user_id = v_user_id
    RETURNING * INTO v_result;

    IF v_result.id IS NULL THEN
      RAISE EXCEPTION 'Sleep session not found.';
    END IF;
  ELSE
    INSERT INTO public.sleep_sessions (
      user_id,
      started_at,
      ended_at,
      duration_seconds,
      awake_seconds,
      awake_segments,
      wake_date,
      quality_rating,
      notes,
      source,
      updated_at
    ) VALUES (
      v_user_id,
      p_started_at,
      p_ended_at,
      v_duration_sec,
      v_final_awake_sec,
      v_clean_segments,
      p_wake_date,
      v_quality,
      v_notes,
      v_source,
      now()
    )
    RETURNING * INTO v_result;
  END IF;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_sleep_session_atomic(
  uuid, timestamptz, timestamptz, date, smallint, text, text, jsonb, integer, uuid[]
) TO authenticated;

-- Atomically merges two sleep sessions from the same night (gap < 3h) into a single
-- sleep_session with the intermediate gap recorded inside awake_segments.
CREATE OR REPLACE FUNCTION public.merge_sleep_sessions_atomic(
  p_first_id uuid,
  p_second_id uuid,
  p_wake_date date DEFAULT NULL
)
RETURNS public.sleep_sessions
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_s1 public.sleep_sessions;
  v_s2 public.sleep_sessions;
  v_a public.sleep_sessions;
  v_b public.sleep_sessions;
  v_merged_start timestamptz;
  v_merged_end timestamptz;
  v_gap_sec integer;
  v_total_in_bed integer;
  v_combined_segments jsonb := '[]'::jsonb;
  v_merged_awake_sec integer := 0;
  v_merged_quality smallint;
  v_merged_notes text;
  v_target_wake_date date;
  v_result public.sleep_sessions;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_first_id = p_second_id THEN
    RAISE EXCEPTION 'Select two different sleep sessions to merge.';
  END IF;

  SELECT * INTO v_s1 FROM public.sleep_sessions WHERE id = p_first_id AND user_id = v_user_id;
  SELECT * INTO v_s2 FROM public.sleep_sessions WHERE id = p_second_id AND user_id = v_user_id;

  IF v_s1.id IS NULL OR v_s2.id IS NULL THEN
    RAISE EXCEPTION 'One or both sleep sessions could not be found.';
  END IF;

  IF v_s1.started_at <= v_s2.started_at THEN
    v_a := v_s1;
    v_b := v_s2;
  ELSE
    v_a := v_s2;
    v_b := v_s1;
  END IF;

  v_merged_start := v_a.started_at;
  v_merged_end := greatest(v_a.ended_at, v_b.ended_at);
  v_total_in_bed := round(extract(epoch FROM (v_merged_end - v_merged_start)))::integer;

  IF v_total_in_bed > 20 * 3600 THEN
    RAISE EXCEPTION 'Merged sleep span cannot exceed 20 hours.';
  END IF;

  v_gap_sec := round(extract(epoch FROM (v_b.started_at - v_a.ended_at)))::integer;
  IF v_gap_sec >= 3 * 3600 THEN
    RAISE EXCEPTION 'Only sleep sessions less than 3 hours apart can be merged as one night.';
  END IF;

  -- Preserve existing exact awake windows from both sessions plus the intermediate gap
  IF jsonb_typeof(coalesce(v_a.awake_segments, '[]'::jsonb)) = 'array' THEN
    v_combined_segments := v_combined_segments || coalesce(v_a.awake_segments, '[]'::jsonb);
  END IF;

  IF v_gap_sec > 0 AND v_b.started_at > v_a.ended_at THEN
    v_combined_segments := v_combined_segments || jsonb_build_array(
      jsonb_build_object(
        'started_at', v_a.ended_at,
        'ended_at', v_b.started_at
      )
    );
  END IF;

  IF jsonb_typeof(coalesce(v_b.awake_segments, '[]'::jsonb)) = 'array' THEN
    v_combined_segments := v_combined_segments || coalesce(v_b.awake_segments, '[]'::jsonb);
  END IF;

  IF jsonb_array_length(v_combined_segments) > 0 THEN
    SELECT coalesce(jsonb_agg(val ORDER BY (val->>'started_at')::timestamptz ASC), '[]'::jsonb),
           coalesce(sum(round(extract(epoch FROM ((val->>'ended_at')::timestamptz - (val->>'started_at')::timestamptz)))::integer), 0)
      INTO v_combined_segments, v_merged_awake_sec
    FROM jsonb_array_elements(v_combined_segments) AS t(val)
    WHERE (val->>'started_at')::timestamptz > v_merged_start
      AND (val->>'ended_at')::timestamptz < v_merged_end
      AND (val->>'ended_at')::timestamptz > (val->>'started_at')::timestamptz;
  END IF;

  -- Add any unplaced rough awake seconds from sessions that didn't have exact windows
  IF jsonb_array_length(coalesce(v_a.awake_segments, '[]'::jsonb)) = 0 AND coalesce(v_a.awake_seconds, 0) > 0 THEN
    v_merged_awake_sec := v_merged_awake_sec + v_a.awake_seconds;
  END IF;
  IF jsonb_array_length(coalesce(v_b.awake_segments, '[]'::jsonb)) = 0 AND coalesce(v_b.awake_seconds, 0) > 0 THEN
    v_merged_awake_sec := v_merged_awake_sec + v_b.awake_seconds;
  END IF;

  -- If rough awake seconds got mixed in without exact windows for the gap, keep clean exact segments when possible
  IF (jsonb_array_length(coalesce(v_a.awake_segments, '[]'::jsonb)) = 0 AND coalesce(v_a.awake_seconds, 0) > 0)
     OR (jsonb_array_length(coalesce(v_b.awake_segments, '[]'::jsonb)) = 0 AND coalesce(v_b.awake_seconds, 0) > 0) THEN
    v_combined_segments := '[]'::jsonb;
  END IF;

  IF v_total_in_bed - v_merged_awake_sec < 300 THEN
    RAISE EXCEPTION 'Net sleep after merging must be at least 5 minutes.';
  END IF;

  v_merged_quality := CASE
    WHEN v_a.quality_rating IS NOT NULL AND v_b.quality_rating IS NOT NULL
      THEN round((v_a.quality_rating + v_b.quality_rating) / 2.0)::smallint
    ELSE coalesce(v_a.quality_rating, v_b.quality_rating)
  END;

  IF NULLIF(btrim(coalesce(v_a.notes, '')), '') IS NOT NULL
     AND NULLIF(btrim(coalesce(v_b.notes, '')), '') IS NOT NULL THEN
    v_merged_notes := btrim(v_a.notes) || ' | ' || btrim(v_b.notes);
  ELSE
    v_merged_notes := coalesce(NULLIF(btrim(coalesce(v_a.notes, '')), ''), NULLIF(btrim(coalesce(v_b.notes, '')), ''));
  END IF;

  v_target_wake_date := coalesce(p_wake_date, greatest(v_a.wake_date, v_b.wake_date));

  DELETE FROM public.sleep_sessions WHERE id = v_b.id AND user_id = v_user_id;

  UPDATE public.sleep_sessions
  SET started_at = v_merged_start,
      ended_at = v_merged_end,
      duration_seconds = v_total_in_bed - v_merged_awake_sec,
      awake_seconds = v_merged_awake_sec,
      awake_segments = v_combined_segments,
      wake_date = v_target_wake_date,
      quality_rating = v_merged_quality,
      notes = v_merged_notes,
      updated_at = now()
  WHERE id = v_a.id
    AND user_id = v_user_id
  RETURNING * INTO v_result;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.merge_sleep_sessions_atomic(uuid, uuid, date) TO authenticated;
