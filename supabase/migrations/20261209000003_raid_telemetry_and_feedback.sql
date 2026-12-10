-- Riftide Phase 1 Epic 10: Beta Raid Telemetry Metrics & Player Feedback Schema
-- Follows Epic 9's 20261209000002 migration cleanly with zero coupling to Epic 9 columns.

-- 1. Extend public.raid_runs with GDD v1.1 Beta telemetry & anti-cheat metrics
ALTER TABLE public.raid_runs
  ADD COLUMN IF NOT EXISTS queue_mode text CHECK (queue_mode IN ('solos', 'trios', 'custom')),
  ADD COLUMN IF NOT EXISTS queue_wait_ms integer CHECK (queue_wait_ms >= 0),
  ADD COLUMN IF NOT EXISTS human_count integer NOT NULL DEFAULT 0 CHECK (human_count >= 0),
  ADD COLUMN IF NOT EXISTS bot_count integer NOT NULL DEFAULT 0 CHECK (bot_count >= 0),
  ADD COLUMN IF NOT EXISTS extraction_rate numeric(5,4) CHECK (extraction_rate >= 0 AND extraction_rate <= 1),
  ADD COLUMN IF NOT EXISTS timeout_rate numeric(5,4) CHECK (timeout_rate >= 0 AND timeout_rate <= 1),
  ADD COLUMN IF NOT EXISTS pvp_deaths integer NOT NULL DEFAULT 0 CHECK (pvp_deaths >= 0),
  ADD COLUMN IF NOT EXISTS pve_deaths integer NOT NULL DEFAULT 0 CHECK (pve_deaths >= 0),
  ADD COLUMN IF NOT EXISTS downs_count integer NOT NULL DEFAULT 0 CHECK (downs_count >= 0),
  ADD COLUMN IF NOT EXISTS revives_count integer NOT NULL DEFAULT 0 CHECK (revives_count >= 0),
  ADD COLUMN IF NOT EXISTS durability_shatters integer NOT NULL DEFAULT 0 CHECK (durability_shatters >= 0),
  ADD COLUMN IF NOT EXISTS anomalous_drop_trade_flags integer NOT NULL DEFAULT 0 CHECK (anomalous_drop_trade_flags >= 0),
  ADD COLUMN IF NOT EXISTS ws_disconnects integer NOT NULL DEFAULT 0 CHECK (ws_disconnects >= 0),
  ADD COLUMN IF NOT EXISTS ws_rejoins integer NOT NULL DEFAULT 0 CHECK (ws_rejoins >= 0),
  ADD COLUMN IF NOT EXISTS fps_buckets jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS rarity_survival_json jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 2. Extend public.raid_player_results with per-player Beta telemetry
ALTER TABLE public.raid_player_results
  ADD COLUMN IF NOT EXISTS queue_mode text CHECK (queue_mode IN ('solos', 'trios', 'custom')),
  ADD COLUMN IF NOT EXISTS queue_wait_ms integer CHECK (queue_wait_ms >= 0),
  ADD COLUMN IF NOT EXISTS class_id text CHECK (class_id IN ('sword', 'archer', 'wizard')),
  ADD COLUMN IF NOT EXISTS pvp_deaths integer NOT NULL DEFAULT 0 CHECK (pvp_deaths >= 0),
  ADD COLUMN IF NOT EXISTS pve_deaths integer NOT NULL DEFAULT 0 CHECK (pve_deaths >= 0),
  ADD COLUMN IF NOT EXISTS downs_count integer NOT NULL DEFAULT 0 CHECK (downs_count >= 0),
  ADD COLUMN IF NOT EXISTS revives_count integer NOT NULL DEFAULT 0 CHECK (revives_count >= 0),
  ADD COLUMN IF NOT EXISTS durability_shatters integer NOT NULL DEFAULT 0 CHECK (durability_shatters >= 0),
  ADD COLUMN IF NOT EXISTS anomalous_drop_trade_flags integer NOT NULL DEFAULT 0 CHECK (anomalous_drop_trade_flags >= 0),
  ADD COLUMN IF NOT EXISTS ws_disconnects integer NOT NULL DEFAULT 0 CHECK (ws_disconnects >= 0),
  ADD COLUMN IF NOT EXISTS ws_rejoins integer NOT NULL DEFAULT 0 CHECK (ws_rejoins >= 0),
  ADD COLUMN IF NOT EXISTS fps_buckets jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS rarity_survival_json jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS raid_runs_queue_mode_started_idx
  ON public.raid_runs (queue_mode, started_at DESC);

-- 3. Player Feedback / Bug Reports Table
CREATE TABLE IF NOT EXISTS public.player_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  callsign citext,
  category text NOT NULL CHECK (category IN ('bug', 'balance', 'performance', 'ux', 'other')),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 3 AND 160),
  details text NOT NULL DEFAULT '' CHECK (char_length(details) <= 4000),
  raid_id bigint REFERENCES public.raid_runs(raid_id) ON DELETE SET NULL,
  map_id text,
  queue_mode text CHECK (queue_mode IS NULL OR queue_mode IN ('solos', 'trios', 'custom')),
  client_version text,
  fps_avg numeric(6,2) CHECK (fps_avg IS NULL OR fps_avg >= 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS player_feedback_created_idx
  ON public.player_feedback (created_at DESC);

CREATE INDEX IF NOT EXISTS player_feedback_account_created_idx
  ON public.player_feedback (account_id, created_at DESC);

-- 4. Strict RLS for player_feedback (authenticated users may read/insert own; gateway uses service_role RPC)
ALTER TABLE public.player_feedback ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.player_feedback FROM anon, authenticated;
GRANT SELECT, INSERT ON public.player_feedback TO authenticated;

DROP POLICY IF EXISTS player_feedback_select_own ON public.player_feedback;
CREATE POLICY player_feedback_select_own ON public.player_feedback
  FOR SELECT TO authenticated USING (auth.uid() = account_id);

DROP POLICY IF EXISTS player_feedback_insert_own ON public.player_feedback;
CREATE POLICY player_feedback_insert_own ON public.player_feedback
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = account_id);

-- 5. Helper to accumulate numeric FPS bucket counts safely
CREATE OR REPLACE FUNCTION public._merge_fps_buckets(p_old jsonb, p_add jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT jsonb_build_object(
    'lt30', GREATEST(0, COALESCE((p_old->>'lt30')::bigint, 0) + COALESCE((p_add->>'lt30')::bigint, 0)),
    'f30_45', GREATEST(0, COALESCE((p_old->>'f30_45')::bigint, 0) + COALESCE((p_add->>'f30_45')::bigint, 0)),
    'f45_55', GREATEST(0, COALESCE((p_old->>'f45_55')::bigint, 0) + COALESCE((p_add->>'f45_55')::bigint, 0)),
    'f55_60', GREATEST(0, COALESCE((p_old->>'f55_60')::bigint, 0) + COALESCE((p_add->>'f55_60')::bigint, 0)),
    'gt60', GREATEST(0, COALESCE((p_old->>'gt60')::bigint, 0) + COALESCE((p_add->>'gt60')::bigint, 0))
  );
$$;

-- 6. Server-Only Telemetry & Feedback RPCs
CREATE OR REPLACE FUNCTION public.ingest_raid_telemetry(
  p_raid_id bigint,
  p_callsign text DEFAULT NULL,
  p_metrics jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_callsign text;
  v_queue_mode text;
  v_class_id text;
  v_fps jsonb;
  v_ws_disc integer;
  v_ws_rejoin integer;
  v_pvp_deaths integer;
  v_pve_deaths integer;
  v_downs integer;
  v_revives integer;
  v_shatters integer;
  v_flags integer;
  v_human_count integer;
  v_bot_count integer;
  v_queue_wait integer;
  v_extract_rate numeric(5,4);
  v_timeout_rate numeric(5,4);
  v_rarity jsonb;
BEGIN
  IF p_raid_id IS NULL OR p_raid_id <= 0 THEN
    RETURN;
  END IF;

  v_callsign := NULLIF(lower(btrim(COALESCE(p_callsign, ''))), '');
  v_queue_mode := CASE WHEN (p_metrics->>'queue_mode') IN ('solos', 'trios', 'custom') THEN p_metrics->>'queue_mode' ELSE NULL END;
  v_class_id := CASE WHEN (p_metrics->>'class_id') IN ('sword', 'archer', 'wizard') THEN p_metrics->>'class_id' ELSE NULL END;
  v_fps := CASE WHEN jsonb_typeof(p_metrics->'fps_buckets') = 'object' THEN p_metrics->'fps_buckets' ELSE '{}'::jsonb END;
  v_ws_disc := GREATEST(0, COALESCE((p_metrics->>'ws_disconnects')::integer, 0));
  v_ws_rejoin := GREATEST(0, COALESCE((p_metrics->>'ws_rejoins')::integer, 0));
  v_pvp_deaths := GREATEST(0, COALESCE((p_metrics->>'pvp_deaths')::integer, 0));
  v_pve_deaths := GREATEST(0, COALESCE((p_metrics->>'pve_deaths')::integer, 0));
  v_downs := GREATEST(0, COALESCE((p_metrics->>'downs_count')::integer, 0));
  v_revives := GREATEST(0, COALESCE((p_metrics->>'revives_count')::integer, 0));
  v_shatters := GREATEST(0, COALESCE((p_metrics->>'durability_shatters')::integer, 0));
  v_flags := GREATEST(0, COALESCE((p_metrics->>'anomalous_drop_trade_flags')::integer, 0));
  v_human_count := CASE WHEN (p_metrics->>'human_count') ~ '^[0-9]+$' THEN (p_metrics->>'human_count')::integer ELSE NULL END;
  v_bot_count := CASE WHEN (p_metrics->>'bot_count') ~ '^[0-9]+$' THEN (p_metrics->>'bot_count')::integer ELSE NULL END;
  v_queue_wait := CASE WHEN (p_metrics->>'queue_wait_ms') ~ '^[0-9]+$' THEN (p_metrics->>'queue_wait_ms')::integer ELSE NULL END;
  v_extract_rate := CASE WHEN (p_metrics->>'extraction_rate') ~ '^[0-9]+(\.[0-9]+)?$'
    THEN LEAST(1.0, GREATEST(0.0, (p_metrics->>'extraction_rate')::numeric(5,4))) ELSE NULL END;
  v_timeout_rate := CASE WHEN (p_metrics->>'timeout_rate') ~ '^[0-9]+(\.[0-9]+)?$'
    THEN LEAST(1.0, GREATEST(0.0, (p_metrics->>'timeout_rate')::numeric(5,4))) ELSE NULL END;
  v_rarity := CASE WHEN jsonb_typeof(p_metrics->'rarity_survival_json') = 'object' THEN p_metrics->'rarity_survival_json' ELSE NULL END;

  UPDATE public.raid_runs
  SET queue_mode = COALESCE(v_queue_mode, public.raid_runs.queue_mode),
      queue_wait_ms = COALESCE(v_queue_wait, public.raid_runs.queue_wait_ms),
      human_count = COALESCE(v_human_count, public.raid_runs.human_count),
      bot_count = COALESCE(v_bot_count, public.raid_runs.bot_count),
      extraction_rate = COALESCE(v_extract_rate, public.raid_runs.extraction_rate),
      timeout_rate = COALESCE(v_timeout_rate, public.raid_runs.timeout_rate),
      pvp_deaths = public.raid_runs.pvp_deaths + v_pvp_deaths,
      pve_deaths = public.raid_runs.pve_deaths + v_pve_deaths,
      downs_count = public.raid_runs.downs_count + v_downs,
      revives_count = public.raid_runs.revives_count + v_revives,
      durability_shatters = public.raid_runs.durability_shatters + v_shatters,
      anomalous_drop_trade_flags = public.raid_runs.anomalous_drop_trade_flags + v_flags,
      ws_disconnects = public.raid_runs.ws_disconnects + v_ws_disc,
      ws_rejoins = public.raid_runs.ws_rejoins + v_ws_rejoin,
      fps_buckets = public._merge_fps_buckets(public.raid_runs.fps_buckets, v_fps),
      rarity_survival_json = COALESCE(v_rarity, public.raid_runs.rarity_survival_json)
  WHERE raid_id = p_raid_id;

  IF v_callsign IS NOT NULL THEN
    UPDATE public.raid_player_results
    SET queue_mode = COALESCE(v_queue_mode, public.raid_player_results.queue_mode),
        queue_wait_ms = COALESCE(v_queue_wait, public.raid_player_results.queue_wait_ms),
        class_id = COALESCE(v_class_id, public.raid_player_results.class_id),
        pvp_deaths = public.raid_player_results.pvp_deaths + v_pvp_deaths,
        pve_deaths = public.raid_player_results.pve_deaths + v_pve_deaths,
        downs_count = public.raid_player_results.downs_count + v_downs,
        revives_count = public.raid_player_results.revives_count + v_revives,
        durability_shatters = public.raid_player_results.durability_shatters + v_shatters,
        anomalous_drop_trade_flags = public.raid_player_results.anomalous_drop_trade_flags + v_flags,
        ws_disconnects = public.raid_player_results.ws_disconnects + v_ws_disc,
        ws_rejoins = public.raid_player_results.ws_rejoins + v_ws_rejoin,
        fps_buckets = public._merge_fps_buckets(public.raid_player_results.fps_buckets, v_fps),
        rarity_survival_json = COALESCE(v_rarity, public.raid_player_results.rarity_survival_json)
    WHERE raid_id = p_raid_id AND callsign = v_callsign::citext;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_player_feedback(
  p_account_id uuid DEFAULT NULL,
  p_callsign text DEFAULT NULL,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_category text;
  v_severity text;
  v_summary text;
  v_details text;
  v_raid_id bigint;
  v_queue_mode text;
  v_fps_avg numeric(6,2);
  v_callsign text;
  v_account_id uuid;
BEGIN
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'invalid_feedback_payload' USING ERRCODE = '22023';
  END IF;

  v_category := lower(btrim(COALESCE(p_payload->>'category', 'bug')));
  IF v_category NOT IN ('bug', 'balance', 'performance', 'ux', 'other') THEN
    RAISE EXCEPTION 'invalid_feedback_category' USING ERRCODE = '22023';
  END IF;

  v_severity := lower(btrim(COALESCE(p_payload->>'severity', 'medium')));
  IF v_severity NOT IN ('low', 'medium', 'high', 'critical') THEN
    RAISE EXCEPTION 'invalid_feedback_severity' USING ERRCODE = '22023';
  END IF;

  v_summary := btrim(COALESCE(p_payload->>'summary', ''));
  IF char_length(v_summary) < 3 OR char_length(v_summary) > 160 THEN
    RAISE EXCEPTION 'invalid_feedback_summary' USING ERRCODE = '22023';
  END IF;

  v_details := left(COALESCE(p_payload->>'details', ''), 4000);
  v_queue_mode := CASE WHEN (p_payload->>'queue_mode') IN ('solos', 'trios', 'custom') THEN p_payload->>'queue_mode' ELSE NULL END;
  v_fps_avg := CASE WHEN (p_payload->>'fps_avg') ~ '^[0-9]+(\.[0-9]+)?$'
    THEN GREATEST(0, (p_payload->>'fps_avg')::numeric(6,2)) ELSE NULL END;

  v_callsign := NULLIF(lower(btrim(COALESCE(p_callsign, p_payload->>'callsign', ''))), '');

  v_account_id := NULL;
  IF p_account_id IS NOT NULL THEN
    SELECT id INTO v_account_id FROM public.accounts WHERE id = p_account_id LIMIT 1;
  END IF;

  v_raid_id := NULL;
  IF (p_payload->>'raid_id') ~ '^[0-9]+$' THEN
    SELECT raid_id INTO v_raid_id FROM public.raid_runs WHERE raid_id = (p_payload->>'raid_id')::bigint LIMIT 1;
  END IF;

  INSERT INTO public.player_feedback (
    account_id, callsign, category, severity, summary, details,
    raid_id, map_id, queue_mode, client_version, fps_avg, metadata
  )
  VALUES (
    v_account_id,
    v_callsign::citext,
    v_category,
    v_severity,
    v_summary,
    v_details,
    v_raid_id,
    NULLIF(btrim(COALESCE(p_payload->>'map_id', '')), ''),
    v_queue_mode,
    NULLIF(btrim(COALESCE(p_payload->>'client_version', '')), ''),
    v_fps_avg,
    CASE WHEN jsonb_typeof(p_payload->'metadata') = 'object' THEN p_payload->'metadata' ELSE '{}'::jsonb END
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ingest_raid_telemetry(bigint, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.submit_player_feedback(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.ingest_raid_telemetry(bigint, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.submit_player_feedback(uuid, text, jsonb) TO service_role;
