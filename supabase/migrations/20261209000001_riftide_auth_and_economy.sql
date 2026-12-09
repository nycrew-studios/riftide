-- Riftide Authoritative Auth, Economy, Inventory, Market & Raid Persistence Schema
-- Strict RLS lockdown: clients have read-only SELECT access to their own rows;
-- all mutations go through combat_server + gateway using service_role RPCs.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

-- 1. Accounts
CREATE TABLE IF NOT EXISTS public.accounts (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  callsign citext UNIQUE NOT NULL CHECK (
    char_length(callsign::text) BETWEEN 3 AND 16
    AND callsign::text ~ '^[a-z0-9_-]+$'
  ),
  class_id text NOT NULL DEFAULT 'sword' CHECK (class_id IN ('sword', 'archer', 'wizard')),
  body_id text NOT NULL DEFAULT 'female',
  level integer NOT NULL DEFAULT 1 CHECK (level >= 1),
  xp bigint NOT NULL DEFAULT 0 CHECK (xp >= 0),
  skill_points integer NOT NULL DEFAULT 0 CHECK (skill_points >= 0),
  gold bigint NOT NULL DEFAULT 0 CHECK (gold >= 0),
  rev bigint NOT NULL DEFAULT 0 CHECK (rev >= 0),
  skills text[] NOT NULL DEFAULT '{}',
  skill_bar text[] NOT NULL DEFAULT ARRAY['', '', '', '', ''],
  escrow_raid_id bigint,
  save_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_anonymous boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Inventory Items (global UID primary key prevents item-duplication exploits)
CREATE TABLE IF NOT EXISTS public.inventory_items (
  uid bigint PRIMARY KEY CHECK (uid > 0),
  owner_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  item_def text NOT NULL,
  container text NOT NULL CHECK (container IN ('stash', 'worn', 'bag', 'escrow', 'market')),
  slot integer NOT NULL CHECK (slot >= 0),
  worn_slot text,
  count integer NOT NULL DEFAULT 1 CHECK (count >= 1),
  found_in_raid boolean NOT NULL DEFAULT false,
  durability_now integer,
  durability_max integer,
  escrow_raid_id bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS inventory_items_owner_container_idx
  ON public.inventory_items (owner_id, container);
CREATE INDEX IF NOT EXISTS inventory_items_escrow_raid_idx
  ON public.inventory_items (escrow_raid_id) WHERE escrow_raid_id IS NOT NULL;

-- 3. Economy Ledger (mirrored from append-only journal/<date>.jsonl)
CREATE TABLE IF NOT EXISTS public.economy_ledger (
  id bigserial PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  callsign citext NOT NULL,
  rev bigint,
  op text NOT NULL,
  rid bigint,
  raid_id bigint,
  gold_deltas jsonb NOT NULL DEFAULT '[]'::jsonb,
  item_deltas jsonb NOT NULL DEFAULT '[]'::jsonb,
  xp_delta bigint NOT NULL DEFAULT 0,
  dedupe_key text UNIQUE
);

CREATE INDEX IF NOT EXISTS economy_ledger_account_occurred_idx
  ON public.economy_ledger (account_id, occurred_at DESC);

-- 4. Market Listings
CREATE TABLE IF NOT EXISTS public.market_listings (
  listing_id bigint PRIMARY KEY,
  seller_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  seller_callsign citext NOT NULL,
  item_uid bigint UNIQUE REFERENCES public.inventory_items(uid) ON DELETE RESTRICT,
  item_def text NOT NULL,
  count integer NOT NULL CHECK (count >= 1),
  price_gold bigint NOT NULL CHECK (price_gold > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'sold', 'cancelled', 'expired')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS market_listings_status_expires_idx
  ON public.market_listings (status, expires_at);

-- 5. Raid Runs & Raid Player Results
CREATE TABLE IF NOT EXISTS public.raid_runs (
  raid_id bigint PRIMARY KEY,
  seed bigint NOT NULL,
  level_file text NOT NULL,
  preset text,
  timer_ticks integer,
  total_ticks bigint,
  recording_url text,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.raid_player_results (
  raid_id bigint NOT NULL REFERENCES public.raid_runs(raid_id) ON DELETE CASCADE,
  callsign citext NOT NULL,
  account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  team integer NOT NULL DEFAULT 1,
  is_bot boolean NOT NULL DEFAULT false,
  outcome text NOT NULL,
  outcome_tick bigint NOT NULL,
  xp_earned bigint NOT NULL DEFAULT 0,
  xp_kept bigint NOT NULL DEFAULT 0,
  kills_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  items_home jsonb NOT NULL DEFAULT '[]'::jsonb,
  run_through text,
  settled_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (raid_id, callsign)
);

CREATE INDEX IF NOT EXISTS raid_player_results_account_idx
  ON public.raid_player_results (account_id, settled_at DESC);

-- 6. Strict RLS Lockdown & Read-Only Policies
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.economy_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.market_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raid_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raid_player_results ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE ON
  public.accounts, public.inventory_items, public.economy_ledger,
  public.market_listings, public.raid_runs, public.raid_player_results
FROM anon, authenticated;

REVOKE SELECT ON
  public.accounts, public.inventory_items, public.economy_ledger,
  public.market_listings, public.raid_runs, public.raid_player_results
FROM anon;

GRANT SELECT ON
  public.accounts, public.inventory_items, public.economy_ledger,
  public.market_listings, public.raid_runs, public.raid_player_results
TO authenticated;

DROP POLICY IF EXISTS accounts_select_own ON public.accounts;
CREATE POLICY accounts_select_own ON public.accounts
  FOR SELECT TO authenticated USING (auth.uid() = id);

DROP POLICY IF EXISTS inventory_items_select_own ON public.inventory_items;
CREATE POLICY inventory_items_select_own ON public.inventory_items
  FOR SELECT TO authenticated USING (auth.uid() = owner_id);

DROP POLICY IF EXISTS economy_ledger_select_own ON public.economy_ledger;
CREATE POLICY economy_ledger_select_own ON public.economy_ledger
  FOR SELECT TO authenticated USING (auth.uid() = account_id);

DROP POLICY IF EXISTS market_listings_select_active_or_seller ON public.market_listings;
CREATE POLICY market_listings_select_active_or_seller ON public.market_listings
  FOR SELECT TO authenticated USING (status = 'active' OR auth.uid() = seller_id);

DROP POLICY IF EXISTS raid_player_results_select_own ON public.raid_player_results;
CREATE POLICY raid_player_results_select_own ON public.raid_player_results
  FOR SELECT TO authenticated USING (auth.uid() = account_id);

DROP POLICY IF EXISTS raid_runs_select_participant ON public.raid_runs;
CREATE POLICY raid_runs_select_participant ON public.raid_runs
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.raid_player_results r
      WHERE r.raid_id = raid_runs.raid_id AND r.account_id = auth.uid()
    )
  );

CREATE OR REPLACE VIEW public.player_leaderboard AS
SELECT callsign, class_id, level, xp
FROM public.accounts
ORDER BY xp DESC
LIMIT 100;

GRANT SELECT ON public.player_leaderboard TO anon, authenticated;

-- 7. Atomic Server-Only RPC Functions
CREATE OR REPLACE FUNCTION public.claim_callsign_for_user(
  p_user_id uuid,
  p_callsign text,
  p_is_anonymous boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_callsign text;
  v_taken_id uuid;
  v_existing public.accounts%ROWTYPE;
  v_result public.accounts%ROWTYPE;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user_id_required' USING ERRCODE = '22023';
  END IF;

  v_callsign := lower(btrim(COALESCE(p_callsign, '')));
  IF char_length(v_callsign) < 3 OR char_length(v_callsign) > 16 OR v_callsign !~ '^[a-z0-9_-]+$' THEN
    RAISE EXCEPTION 'invalid_callsign' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('riftide_callsign:' || v_callsign));

  SELECT id INTO v_taken_id FROM public.accounts
  WHERE callsign = v_callsign::citext AND id <> p_user_id LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'callsign_taken' USING ERRCODE = '23505';
  END IF;

  SELECT * INTO v_existing FROM public.accounts WHERE id = p_user_id FOR UPDATE;
  IF FOUND THEN
    UPDATE public.accounts
    SET callsign = CASE WHEN v_existing.callsign <> v_callsign::citext THEN v_callsign::citext ELSE public.accounts.callsign END,
        is_anonymous = COALESCE(p_is_anonymous, false),
        last_seen_at = now()
    WHERE id = p_user_id
    RETURNING * INTO v_result;
  ELSE
    INSERT INTO public.accounts (id, callsign, is_anonymous, last_seen_at)
    VALUES (p_user_id, v_callsign::citext, COALESCE(p_is_anonymous, false), now())
    ON CONFLICT (id) DO UPDATE
      SET last_seen_at = now(), is_anonymous = EXCLUDED.is_anonymous
    RETURNING * INTO v_result;
  END IF;

  RETURN jsonb_build_object(
    'id', v_result.id,
    'callsign', v_result.callsign::text,
    'rev', v_result.rev,
    'save_snapshot', v_result.save_snapshot
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_authoritative_save(
  p_user_id uuid,
  p_callsign text,
  p_save jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_callsign text;
  v_rev bigint;
  v_class text;
  v_body text;
  v_level integer;
  v_xp bigint;
  v_skill_points integer;
  v_gold bigint;
  v_skills text[];
  v_skill_bar text[];
  v_escrow_raid_id bigint;
  v_updated_rev bigint;
  v_seen_uids bigint[];
BEGIN
  IF p_user_id IS NULL OR p_save IS NULL OR jsonb_typeof(p_save) <> 'object' THEN
    RAISE EXCEPTION 'invalid_save_payload' USING ERRCODE = '22023';
  END IF;

  v_callsign := lower(btrim(COALESCE(p_callsign, p_save->>'name', '')));
  v_rev := GREATEST(0, COALESCE((p_save->>'rev')::bigint, 0));
  v_class := COALESCE(NULLIF(p_save->>'class', ''), 'sword');
  IF v_class NOT IN ('sword', 'archer', 'wizard') THEN v_class := 'sword'; END IF;
  v_body := COALESCE(NULLIF(p_save->>'body', ''), 'female');
  v_level := GREATEST(1, COALESCE((p_save->>'level')::integer, 1));
  v_xp := GREATEST(0, COALESCE((p_save->>'xp')::bigint, 0));
  v_skill_points := GREATEST(0, COALESCE((p_save->>'skill_points')::integer, 0));
  v_gold := GREATEST(0, COALESCE((p_save->>'gold')::bigint, 0));

  v_skills := COALESCE(
    (SELECT array_agg(val) FROM jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(p_save->'skills') = 'array' THEN p_save->'skills' ELSE '[]'::jsonb END
    ) AS val),
    '{}'::text[]
  );
  v_skill_bar := COALESCE(
    (SELECT array_agg(val) FROM jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(p_save->'skill_bar') = 'array' THEN p_save->'skill_bar' ELSE '["","","","",""]'::jsonb END
    ) AS val),
    ARRAY['', '', '', '', '']
  );

  IF jsonb_typeof(p_save->'escrow') = 'object' AND (p_save->'escrow'->>'raid_id') ~ '^[0-9]+$' THEN
    v_escrow_raid_id := (p_save->'escrow'->>'raid_id')::bigint;
  ELSE
    v_escrow_raid_id := NULL;
  END IF;

  UPDATE public.accounts
  SET class_id = v_class, body_id = v_body, level = v_level, xp = v_xp,
      skill_points = v_skill_points, gold = v_gold, rev = v_rev,
      skills = v_skills, skill_bar = v_skill_bar, escrow_raid_id = v_escrow_raid_id,
      save_snapshot = p_save - 'auth_token_hash', last_seen_at = now()
  WHERE id = p_user_id AND rev <= v_rev AND (v_callsign = '' OR callsign = v_callsign::citext)
  RETURNING rev INTO v_updated_rev;

  IF NOT FOUND THEN
    SELECT rev INTO v_updated_rev FROM public.accounts WHERE id = p_user_id;
    RETURN COALESCE(v_updated_rev, 0);
  END IF;

  WITH array_containers(container, raid_id, arr) AS (
    VALUES
      ('stash'::text, NULL::bigint, CASE WHEN jsonb_typeof(p_save->'stash') = 'array' THEN p_save->'stash' ELSE '[]'::jsonb END),
      ('bag'::text, NULL::bigint, CASE WHEN jsonb_typeof(p_save->'kit'->'bag') = 'array' THEN p_save->'kit'->'bag' ELSE '[]'::jsonb END),
      ('escrow'::text, v_escrow_raid_id, CASE WHEN jsonb_typeof(p_save->'escrow'->'kit'->'bag') = 'array' THEN p_save->'escrow'->'kit'->'bag' ELSE '[]'::jsonb END)
  ),
  worn_containers(container, raid_id, obj) AS (
    VALUES
      ('worn'::text, NULL::bigint, CASE WHEN jsonb_typeof(p_save->'kit'->'worn') = 'object' THEN p_save->'kit'->'worn' ELSE '{}'::jsonb END),
      ('escrow'::text, v_escrow_raid_id, CASE WHEN jsonb_typeof(p_save->'escrow'->'kit'->'worn') = 'object' THEN p_save->'escrow'->'kit'->'worn' ELSE '{}'::jsonb END)
  ),
  raw_items AS (
    SELECT ac.container, (t.ord - 1)::integer AS slot, NULL::text AS worn_slot, ac.raid_id AS escrow_raid_id, t.elem AS item
    FROM array_containers ac, jsonb_array_elements(ac.arr) WITH ORDINALITY AS t(elem, ord)
    UNION ALL
    SELECT wc.container, 0::integer AS slot, kv.key AS worn_slot, wc.raid_id AS escrow_raid_id, kv.value AS item
    FROM worn_containers wc, jsonb_each(wc.obj) AS kv(key, value)
  ),
  dedup_items AS (
    SELECT DISTINCT ON ((item->>'uid')::bigint)
      (item->>'uid')::bigint AS uid,
      item->>'id' AS item_def,
      container,
      slot,
      worn_slot,
      GREATEST(1, COALESCE((item->>'count')::integer, 1)) AS count,
      COALESCE((item->>'fir')::boolean, false) AS found_in_raid,
      CASE WHEN jsonb_typeof(item->'dur') = 'array' AND jsonb_array_length(item->'dur') >= 1
           THEN (item->'dur'->>0)::integer ELSE NULL END AS durability_now,
      CASE WHEN jsonb_typeof(item->'dur') = 'array' AND jsonb_array_length(item->'dur') >= 2
           THEN (item->'dur'->>1)::integer ELSE NULL END AS durability_max,
      escrow_raid_id
    FROM raw_items
    WHERE jsonb_typeof(item) = 'object'
      AND (item->>'uid') ~ '^[0-9]+$'
      AND (item->>'uid')::bigint > 0
      AND COALESCE(item->>'id', '') <> ''
    ORDER BY (item->>'uid')::bigint
  ),
  upserted AS (
    INSERT INTO public.inventory_items (
      uid, owner_id, item_def, container, slot, worn_slot,
      count, found_in_raid, durability_now, durability_max, escrow_raid_id, updated_at
    )
    SELECT
      d.uid, p_user_id, d.item_def, d.container, d.slot, d.worn_slot,
      d.count, d.found_in_raid, d.durability_now, d.durability_max, d.escrow_raid_id, now()
    FROM dedup_items d
    ON CONFLICT (uid) DO UPDATE
      SET owner_id = EXCLUDED.owner_id, item_def = EXCLUDED.item_def,
          container = EXCLUDED.container, slot = EXCLUDED.slot, worn_slot = EXCLUDED.worn_slot,
          count = EXCLUDED.count, found_in_raid = EXCLUDED.found_in_raid,
          durability_now = EXCLUDED.durability_now, durability_max = EXCLUDED.durability_max,
          escrow_raid_id = EXCLUDED.escrow_raid_id, updated_at = now()
    RETURNING uid
  )
  SELECT COALESCE(array_agg(uid), '{}'::bigint[]) INTO v_seen_uids FROM upserted;

  DELETE FROM public.inventory_items
  WHERE owner_id = p_user_id
    AND container IN ('stash', 'worn', 'bag', 'escrow')
    AND NOT (uid = ANY(v_seen_uids));

  RETURN v_updated_rev;
END;
$$;

CREATE OR REPLACE FUNCTION public.ingest_raid_result(
  p_raid_id bigint,
  p_header jsonb,
  p_result jsonb,
  p_recording_url text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seed bigint;
  v_level text;
  v_preset text;
  v_timer_ticks integer;
  v_started_at timestamptz;
  v_total_ticks bigint;
  v_callsign text;
  v_account_id uuid;
  v_team integer := 1;
  v_is_bot boolean := false;
  v_outcome text;
  v_outcome_tick bigint;
  v_xp_earned bigint;
  v_xp_kept bigint;
  v_kills jsonb;
  v_items_home jsonb;
  v_run_through text;
  v_player jsonb;
BEGIN
  IF p_raid_id IS NULL THEN
    RAISE EXCEPTION 'raid_id_required' USING ERRCODE = '22023';
  END IF;

  v_seed := COALESCE((p_header->>'seed')::bigint, 0);
  v_level := COALESCE(p_header->>'level', 'unknown');
  v_preset := p_header->>'preset';
  v_timer_ticks := CASE WHEN (p_header->>'timer_ticks') ~ '^-?[0-9]+$' THEN (p_header->>'timer_ticks')::integer ELSE NULL END;
  v_started_at := CASE WHEN (p_header->>'unix') ~ '^[0-9]+(\.[0-9]+)?$' THEN to_timestamp((p_header->>'unix')::double precision) ELSE now() END;
  v_total_ticks := CASE
    WHEN jsonb_typeof(p_result) = 'object' AND (p_result->>'ev') = 'end' AND (p_result->>'t') ~ '^[0-9]+$' THEN (p_result->>'t')::bigint
    WHEN jsonb_typeof(p_result) = 'object' AND (p_result->>'total_ticks') ~ '^[0-9]+$' THEN (p_result->>'total_ticks')::bigint
    ELSE NULL
  END;

  INSERT INTO public.raid_runs (
    raid_id, seed, level_file, preset, timer_ticks, total_ticks, recording_url, started_at, ended_at
  )
  VALUES (
    p_raid_id, v_seed, v_level, v_preset, v_timer_ticks, v_total_ticks, p_recording_url, v_started_at,
    CASE WHEN v_total_ticks IS NOT NULL THEN now() ELSE NULL END
  )
  ON CONFLICT (raid_id) DO UPDATE
    SET seed = COALESCE(NULLIF(EXCLUDED.seed, 0), public.raid_runs.seed),
        level_file = COALESCE(NULLIF(EXCLUDED.level_file, 'unknown'), public.raid_runs.level_file),
        preset = COALESCE(EXCLUDED.preset, public.raid_runs.preset),
        timer_ticks = COALESCE(EXCLUDED.timer_ticks, public.raid_runs.timer_ticks),
        total_ticks = COALESCE(EXCLUDED.total_ticks, public.raid_runs.total_ticks),
        recording_url = COALESCE(EXCLUDED.recording_url, public.raid_runs.recording_url),
        ended_at = COALESCE(EXCLUDED.ended_at, public.raid_runs.ended_at);

  IF p_result IS NULL OR jsonb_typeof(p_result) <> 'object' OR COALESCE(p_result->>'name', '') = '' THEN
    RETURN;
  END IF;

  v_callsign := lower(btrim(p_result->>'name'));
  IF jsonb_typeof(p_header->'players') = 'array' THEN
    SELECT elem INTO v_player FROM jsonb_array_elements(p_header->'players') AS elem
    WHERE lower(btrim(COALESCE(elem->>'name', ''))) = v_callsign LIMIT 1;
    IF v_player IS NOT NULL THEN
      v_team := COALESCE((v_player->>'team')::integer, 1);
      v_is_bot := COALESCE((v_player->>'bot')::boolean, false);
    END IF;
  END IF;

  IF NOT v_is_bot THEN
    SELECT id INTO v_account_id FROM public.accounts WHERE callsign = v_callsign::citext LIMIT 1;
  END IF;

  v_outcome := COALESCE(p_result->>'outcome', 'unknown');
  v_outcome_tick := COALESCE(
    CASE WHEN (p_result->>'tick') ~ '^[0-9]+$' THEN (p_result->>'tick')::bigint ELSE NULL END,
    CASE WHEN (p_result->>'t') ~ '^[0-9]+$' THEN (p_result->>'t')::bigint ELSE NULL END,
    0
  );
  v_xp_earned := COALESCE((p_result->'xp'->>'earned')::bigint, 0);
  v_xp_kept := COALESCE((p_result->'xp'->>'kept')::bigint, 0);
  v_kills := COALESCE(p_result->'counts', '{}'::jsonb);
  v_items_home := COALESCE(p_result->'home', '[]'::jsonb);
  v_run_through := p_result->>'run_through';

  INSERT INTO public.raid_player_results (
    raid_id, callsign, account_id, team, is_bot, outcome, outcome_tick,
    xp_earned, xp_kept, kills_json, items_home, run_through, settled_at
  )
  VALUES (
    p_raid_id, v_callsign::citext, v_account_id, v_team, v_is_bot, v_outcome, v_outcome_tick,
    v_xp_earned, v_xp_kept, v_kills, v_items_home, v_run_through, now()
  )
  ON CONFLICT (raid_id, callsign) DO UPDATE
    SET account_id = COALESCE(EXCLUDED.account_id, public.raid_player_results.account_id),
        team = EXCLUDED.team, is_bot = EXCLUDED.is_bot, outcome = EXCLUDED.outcome,
        outcome_tick = EXCLUDED.outcome_tick, xp_earned = EXCLUDED.xp_earned,
        xp_kept = EXCLUDED.xp_kept, kills_json = EXCLUDED.kills_json,
        items_home = EXCLUDED.items_home, run_through = EXCLUDED.run_through, settled_at = now();
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_callsign_for_user(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sync_authoritative_save(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.ingest_raid_result(bigint, jsonb, jsonb, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_callsign_for_user(uuid, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.sync_authoritative_save(uuid, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.ingest_raid_result(bigint, jsonb, jsonb, text) TO service_role;
