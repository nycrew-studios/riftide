-- Phase 1 Epic 9 (#23): Canonical GDD v1.1 §10.2 Supabase Schema Migration.
-- Builds on 20261209000001_riftide_auth_and_economy.sql so Epic 10 (000003) layers cleanly after.
drop view if exists public.player_leaderboard;

-- 1. Pure SQL helpers
create or replace function public.canonical_class_id(p_raw text) returns text language sql immutable as $$
  select case lower(trim(coalesce(p_raw, 'sword')))
    when 'player' then 'sword' when 'sword' then 'sword' when 'swordmaster' then 'sword'
    when 'z_archer' then 'archer' when 'archer' then 'archer' when 'ranger' then 'archer'
    when 'wizard' then 'wizard' when 'mage' then 'wizard'
    else 'sword'
  end;
$$;

create or replace function public.is_gear_def_prohibited_in_safe_pocket(p_item_kind text, p_def_id text)
returns boolean language sql immutable as $$
  select lower(trim(coalesce(p_item_kind, ''))) in (
      'weapon','armor','helm','chest','body','shield','legs','hands','gloves','boots','feet','back','tunic'
    )
    or lower(trim(coalesce(p_def_id, ''))) ~ '(^|_)(sword|greatsword|arming_sword|bow|longbow|recurve_bow|staff|oak_staff|spear|daggers|dagger|buckler|shield|helm|hood|hat|cuirass|coat|robe|linen_tunic|tunic|gauntlets|gloves|greaves|boots|armor|cloak)($|_)';
$$;

create or replace function public.default_skin_for_class(p_class_id text) returns text language sql immutable as $$
  select case public.canonical_class_id(p_class_id)
    when 'sword' then 'sword:iron_vow'
    when 'archer' then 'archer:ashen_bow'
    else 'wizard:amber_staff'
  end;
$$;

create or replace function public.trade_post_tax_bps(p_stations jsonb) returns integer language sql immutable as $$
  select case greatest(1, least(3, coalesce((p_stations->>'trade_post')::integer, 1)))
    when 1 then 1500 when 2 then 1000 else 600
  end;
$$;

create or replace function public.trade_post_listing_cap(p_stations jsonb) returns integer language sql immutable as $$
  select case greatest(1, least(3, coalesce((p_stations->>'trade_post')::integer, 1)))
    when 1 then 2 when 2 then 5 else 10
  end;
$$;

-- 2. Evolve public.accounts + Create public.account_classes (1 Class = 1 Hero)
alter table public.accounts
  add column if not exists verified_raider boolean not null default false,
  add column if not exists stash_slots integer not null default 80,
  add column if not exists safe_pocket_slots integer not null default 1,
  add column if not exists hideout_stations jsonb not null default '{"vault":1,"ward_shrine":1,"armory_bench":1,"trade_post":1,"apothecary":1,"scout_roost":1}'::jsonb,
  add column if not exists quest_state jsonb not null default '{}'::jsonb,
  add column if not exists unlocked_skins text[] not null default array['sword:iron_vow','archer:ashen_bow','wizard:amber_staff']::text[],
  add column if not exists prestige_rank integer not null default 0,
  add column if not exists active_class_id text not null default 'sword',
  add column if not exists season_id text not null default 's1_sunscar',
  add column if not exists friends text[] not null default '{}'::text[],
  add column if not exists requests_in text[] not null default '{}'::text[],
  add column if not exists requests_out text[] not null default '{}'::text[];

create table if not exists public.account_classes (
  account_id uuid not null references public.accounts(id) on delete cascade,
  class_id text not null check (class_id in ('sword', 'archer', 'wizard')),
  level integer not null default 1 check (level between 1 and 20),
  xp bigint not null default 0 check (xp >= 0),
  mastery_xp bigint not null default 0 check (mastery_xp >= 0),
  skin_id text not null default '',
  escrow_raid_id uuid null,
  updated_at timestamptz not null default now(),
  primary key (account_id, class_id)
);

do $$
declare
  has_legacy_class boolean;
begin
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'accounts' and column_name = 'class_id'
  ) into has_legacy_class;

  if has_legacy_class then
    update public.accounts
    set verified_raider = verified_raider or (not coalesce(is_anonymous, true)),
        active_class_id = public.canonical_class_id(class_id),
        gold = greatest(0, coalesce(gold, 120));

    insert into public.account_classes (account_id, class_id, level, xp, mastery_xp, skin_id, escrow_raid_id)
    select a.id, c.cid,
      case when c.cid = public.canonical_class_id(a.class_id) then greatest(1, least(20, coalesce(a.level, 1))) else 1 end,
      case when c.cid = public.canonical_class_id(a.class_id) then greatest(0, coalesce(a.xp, 0)) else 0 end,
      case when c.cid = public.canonical_class_id(a.class_id) then greatest(0, coalesce(a.xp, 0)) else 0 end,
      public.default_skin_for_class(c.cid),
      case when c.cid = public.canonical_class_id(a.class_id) and a.escrow_raid_id is not null
           then md5('escrow-raid:' || a.escrow_raid_id::text)::uuid else null end
    from public.accounts a cross join (values ('sword'), ('archer'), ('wizard')) as c(cid)
    on conflict (account_id, class_id) do nothing;
  else
    insert into public.account_classes (account_id, class_id, skin_id)
    select a.id, c.cid, public.default_skin_for_class(c.cid)
    from public.accounts a cross join (values ('sword'), ('archer'), ('wizard')) as c(cid)
    on conflict (account_id, class_id) do nothing;
  end if;
end $$;

alter table public.accounts
  drop column if exists class_id, drop column if exists body_id, drop column if exists level,
  drop column if exists xp, drop column if exists skill_points, drop column if exists skills,
  drop column if exists skill_bar, drop column if exists insurance_tier,
  drop column if exists insured_items, drop column if exists pre_raid_insurance;

alter table public.accounts
  drop constraint if exists accounts_stash_slots_check,
  drop constraint if exists accounts_safe_pocket_slots_check,
  drop constraint if exists accounts_prestige_rank_check,
  drop constraint if exists accounts_active_class_id_check;

alter table public.accounts
  add constraint accounts_stash_slots_check check (stash_slots between 80 and 300),
  add constraint accounts_safe_pocket_slots_check check (safe_pocket_slots between 1 and 3),
  add constraint accounts_prestige_rank_check check (prestige_rank >= 0),
  add constraint accounts_active_class_id_check check (active_class_id in ('sword', 'archer', 'wizard'));

-- 3. Evolve public.inventory_items (UUID PK, Death-Only Lives, Safe Pocket gear ban)
do $$
declare
  uid_type text;
begin
  select data_type from information_schema.columns
  where table_schema = 'public' and table_name = 'inventory_items' and column_name = 'uid'
  into uid_type;

  if uid_type is not null and uid_type <> 'uuid' then
    alter table public.inventory_items
      add column if not exists uid_v2 uuid,
      add column if not exists location text,
      add column if not exists class_id text,
      add column if not exists slot_index integer,
      add column if not exists def_id text,
      add column if not exists rarity integer not null default 1,
      add column if not exists lives_remaining integer not null default 3,
      add column if not exists max_lives integer not null default 3,
      add column if not exists extracted boolean not null default false,
      add column if not exists perks integer[] not null default '{}'::integer[],
      add column if not exists mythic_passive_id integer null,
      add column if not exists item_kind text not null default 'misc';

    update public.inventory_items
    set uid_v2 = coalesce(uid_v2, md5('riftide-legacy-uid:' || uid::text)::uuid),
        def_id = coalesce(def_id, item_def, 'unknown'),
        location = coalesce(location, case container
          when 'stash' then 'stash' when 'market' then 'market' when 'mailbox' then 'mailbox'
          when 'bag' then 'class_bag' when 'class_bag' then 'class_bag'
          when 'worn' then 'class_worn' when 'belt' then 'class_worn' when 'class_worn' then 'class_worn'
          when 'safe' then 'safe_pocket' when 'safe_pocket' then 'safe_pocket'
          when 'escrow' then 'escrow' else 'stash' end),
        class_id = coalesce(class_id, case when container in ('bag','class_bag','worn','belt','class_worn')
          then coalesce((select a.active_class_id from public.accounts a where a.id = owner_id), 'sword') else null end),
        slot_index = coalesce(slot_index, case when worn_slot is not null then 0 else coalesce(slot, 0) end),
        extracted = coalesce(found_in_raid, false),
        max_lives = greatest(3, least(4, coalesce(durability_max, 3))),
        lives_remaining = greatest(0, least(greatest(3, least(4, coalesce(durability_max, 3))), coalesce(durability_now, 3)));

    alter table public.market_listings add column if not exists item_uid_v2 uuid;
    update public.market_listings ml set item_uid_v2 = ii.uid_v2 from public.inventory_items ii where ii.uid = ml.item_uid;

    alter table public.market_listings
      drop constraint if exists market_listings_item_uid_fkey,
      drop constraint if exists market_listings_item_uid_key;
    alter table public.market_listings drop column if exists item_uid;
    alter table public.market_listings rename column item_uid_v2 to item_uid;

    alter table public.inventory_items drop constraint if exists inventory_items_pkey;
    alter table public.inventory_items
      drop column if exists uid, drop column if exists item_def, drop column if exists container,
      drop column if exists slot, drop column if exists worn_slot, drop column if exists count,
      drop column if exists found_in_raid, drop column if exists durability_now, drop column if exists durability_max;
    alter table public.inventory_items rename column uid_v2 to uid;
    alter table public.inventory_items
      alter column uid set default gen_random_uuid(), alter column uid set not null,
      alter column location set not null, alter column slot_index set not null,
      alter column def_id set not null, add primary key (uid);

    alter table public.market_listings
      alter column item_uid set not null,
      add constraint market_listings_item_uid_key unique (item_uid),
      add constraint market_listings_item_uid_fkey foreign key (item_uid) references public.inventory_items(uid) on delete restrict;
  end if;
end $$;

alter table public.inventory_items
  drop constraint if exists inventory_items_location_check,
  drop constraint if exists inventory_items_class_id_check,
  drop constraint if exists inventory_items_rarity_check,
  drop constraint if exists inventory_items_max_lives_check,
  drop constraint if exists inventory_items_lives_bounds_check,
  drop constraint if exists inventory_items_safe_pocket_no_gear_check;

alter table public.inventory_items
  add constraint inventory_items_location_check check (location in ('stash','market','mailbox','class_worn','class_bag','safe_pocket','escrow')),
  add constraint inventory_items_class_id_check check (class_id is null or class_id in ('sword','archer','wizard')),
  add constraint inventory_items_rarity_check check (rarity between 1 and 5),
  add constraint inventory_items_max_lives_check check (max_lives between 3 and 4),
  add constraint inventory_items_lives_bounds_check check (lives_remaining between 0 and max_lives),
  add constraint inventory_items_safe_pocket_no_gear_check
    check (location <> 'safe_pocket' or not public.is_gear_def_prohibited_in_safe_pocket(item_kind, def_id));

create index if not exists idx_inventory_items_owner_loc_class on public.inventory_items(owner_id, location, class_id);

-- 4. Evolve public.market_listings + sequence + public.market_mailbox + player_leaderboard
create sequence if not exists public.market_listings_listing_id_seq;
select setval('public.market_listings_listing_id_seq', greatest(1, coalesce((select max(listing_id) from public.market_listings), 0)),
  exists(select 1 from public.market_listings));
alter table public.market_listings alter column listing_id set default nextval('public.market_listings_listing_id_seq');

alter table public.market_listings
  add column if not exists rarity integer not null default 1,
  add column if not exists lives_remaining integer not null default 3,
  add column if not exists max_lives integer not null default 3,
  add column if not exists extracted boolean not null default true,
  add column if not exists perks integer[] not null default '{}'::integer[],
  add column if not exists mythic_passive_id integer null,
  add column if not exists tax_rate_bps integer not null default 1500,
  add column if not exists net_gold bigint not null default 0;

alter table public.market_listings drop constraint if exists market_listings_extracted_check, drop constraint if exists market_listings_rarity_check;
alter table public.market_listings
  add constraint market_listings_extracted_check check (extracted = true),
  add constraint market_listings_rarity_check check (rarity between 1 and 5);

create table if not exists public.market_mailbox (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.accounts(id) on delete cascade,
  listing_id bigint null references public.market_listings(listing_id) on delete set null,
  kind text not null check (kind in ('sale_proceeds', 'returned_item', 'purchased_item')),
  gold_amount bigint not null default 0 check (gold_amount >= 0),
  item_uid uuid null references public.inventory_items(uid) on delete set null,
  claimed boolean not null default false,
  created_at timestamptz not null default now(),
  claimed_at timestamptz null
);
create index if not exists idx_market_mailbox_recipient_unclaimed on public.market_mailbox(recipient_id, claimed, created_at desc);

create or replace view public.player_leaderboard as
select
  a.callsign, ac.class_id, ac.level, ac.xp, a.prestige_rank,
  coalesce(sum(case when r.outcome = 'extracted' then 1 else 0 end), 0) as extractions,
  coalesce(sum(r.xp_earned), 0) as total_xp_earned,
  coalesce(sum(r.xp_kept), 0) as total_xp_kept
from public.accounts a
join public.account_classes ac on ac.account_id = a.id and ac.class_id = a.active_class_id
left join public.raid_player_results r on r.account_id = a.id
group by a.callsign, ac.class_id, ac.level, ac.xp, a.prestige_rank
order by ac.xp desc limit 100;

-- 5. Strict Postgres RLS Lockdown (Zero Direct Client Writes; Preserve 000001 SELECT surface)
alter table public.accounts enable row level security;
alter table public.account_classes enable row level security;
alter table public.inventory_items enable row level security;
alter table public.economy_ledger enable row level security;
alter table public.market_listings enable row level security;
alter table public.market_mailbox enable row level security;
alter table public.raid_runs enable row level security;
alter table public.raid_player_results enable row level security;

revoke insert, update, delete, truncate on
  public.accounts, public.account_classes, public.inventory_items, public.economy_ledger,
  public.market_listings, public.market_mailbox, public.raid_runs, public.raid_player_results
from public, anon, authenticated;

revoke select on public.account_classes, public.market_mailbox from public, anon;
grant select on public.accounts, public.account_classes, public.inventory_items,
  public.economy_ledger, public.market_listings, public.market_mailbox, public.raid_runs,
  public.raid_player_results, public.player_leaderboard to authenticated;
grant select on public.player_leaderboard to anon;

drop policy if exists accounts_select_own on public.accounts;
create policy accounts_select_own on public.accounts for select to authenticated using (auth.uid() = id);
drop policy if exists account_classes_select_own on public.account_classes;
create policy account_classes_select_own on public.account_classes for select to authenticated using (auth.uid() = account_id);
drop policy if exists inventory_items_select_own on public.inventory_items;
create policy inventory_items_select_own on public.inventory_items for select to authenticated using (auth.uid() = owner_id);
drop policy if exists economy_ledger_select_own on public.economy_ledger;
create policy economy_ledger_select_own on public.economy_ledger for select to authenticated using (auth.uid() = account_id);
drop policy if exists market_listings_select_active_or_seller on public.market_listings;
create policy market_listings_select_active_or_seller on public.market_listings
  for select to authenticated using (status = 'active' or auth.uid() = seller_id);
drop policy if exists market_mailbox_select_own on public.market_mailbox;
create policy market_mailbox_select_own on public.market_mailbox for select to authenticated using (auth.uid() = recipient_id);

-- 6. Atomic SECURITY DEFINER RPCs
create or replace function public._assert_caller_owns_or_service(p_user_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), current_user);
begin
  if v_role in ('service_role', 'postgres') then return; end if;
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception 'forbidden: caller cannot act for another account';
  end if;
end;
$$;

drop function if exists public.claim_callsign_for_user(uuid, text, boolean);
create or replace function public.claim_callsign_for_user(p_user_id uuid, p_callsign text, p_is_anonymous boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_clean text; v_taken uuid; v_row public.accounts%rowtype;
begin
  perform public._assert_caller_owns_or_service(p_user_id);
  v_clean := lower(trim(coalesce(p_callsign, '')));
  if char_length(v_clean) < 3 or char_length(v_clean) > 16 or v_clean !~ '^[a-z0-9_-]+$' then
    raise exception 'invalid callsign format' using errcode = '22023';
  end if;
  select id into v_taken from public.accounts where callsign = v_clean::citext limit 1;
  if v_taken is not null and v_taken <> p_user_id then raise exception 'callsign_taken' using errcode = '23505'; end if;

  insert into public.accounts (id, callsign, verified_raider, is_anonymous, active_class_id, last_seen_at)
  values (p_user_id, v_clean::citext, not coalesce(p_is_anonymous, false), coalesce(p_is_anonymous, false), 'sword', now())
  on conflict (id) do update
    set callsign = excluded.callsign,
        verified_raider = public.accounts.verified_raider or (not excluded.is_anonymous),
        is_anonymous = excluded.is_anonymous, last_seen_at = now()
  returning * into v_row;

  insert into public.account_classes (account_id, class_id, skin_id)
  select p_user_id, c.cid, public.default_skin_for_class(c.cid) from (values ('sword'),('archer'),('wizard')) c(cid)
  on conflict (account_id, class_id) do nothing;

  return jsonb_build_object('user_id', v_row.id, 'callsign', v_row.callsign::text,
    'active_class_id', v_row.active_class_id, 'verified_raider', v_row.verified_raider, 'save_snapshot', v_row.save_snapshot);
end;
$$;

drop function if exists public.sync_authoritative_save(uuid, text, jsonb);
create or replace function public.sync_authoritative_save(p_user_id uuid, p_callsign text, p_save jsonb)
returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_active text := public.canonical_class_id(coalesce(p_save->>'active_class_id', p_save->>'activeClassId', p_save->>'class'));
  v_rev bigint; v_skins text[]; v_k text; v_cls jsonb; v_it jsonb; v_loc text; v_def text; v_kind text; v_uid uuid;
begin
  if current_setting('request.jwt.claim.role', true) <> 'service_role' and current_user <> 'postgres' then
    raise exception 'forbidden: service_role only';
  end if;
  select coalesce(array_agg(v), array['sword:iron_vow','archer:ashen_bow','wizard:amber_staff']::text[])
  into v_skins from jsonb_array_elements_text(coalesce(p_save->'unlocked_skins', '[]'::jsonb)) v;

  update public.accounts set
    callsign = coalesce(nullif(lower(trim(p_callsign)), ''), callsign::text)::citext,
    gold = greatest(0, coalesce((p_save->>'gold')::bigint, gold)),
    verified_raider = verified_raider or coalesce((p_save->>'verified_raider')::boolean, false),
    stash_slots = greatest(80, least(300, coalesce((p_save->>'stash_slots')::integer, stash_slots))),
    safe_pocket_slots = greatest(1, least(3, coalesce((p_save->>'safe_pocket_slots')::integer, safe_pocket_slots))),
    hideout_stations = coalesce(p_save->'hideout_stations', hideout_stations),
    quest_state = coalesce(p_save->'quest_state', quest_state),
    unlocked_skins = v_skins,
    prestige_rank = greatest(0, coalesce((p_save->>'prestige_rank')::integer, prestige_rank)),
    active_class_id = v_active,
    season_id = coalesce(nullif(p_save->>'season_id', ''), season_id),
    rev = greatest(1, coalesce((p_save->>'rev')::bigint, rev + 1)),
    save_snapshot = p_save, last_seen_at = now()
  where id = p_user_id returning rev into v_rev;

  if jsonb_typeof(p_save->'classes') = 'object' then
    for v_k, v_cls in select key, value from jsonb_each(p_save->'classes') loop
      insert into public.account_classes (account_id, class_id, level, xp, mastery_xp, skin_id, escrow_raid_id, updated_at)
      values (p_user_id, public.canonical_class_id(v_k), greatest(1, least(20, coalesce((v_cls->>'level')::integer, 1))),
        greatest(0, coalesce((v_cls->>'xp')::bigint, 0)),
        greatest(0, coalesce((v_cls->>'mastery_xp')::bigint, coalesce((v_cls->>'xp')::bigint, 0))),
        coalesce(nullif(v_cls->>'skin_id', ''), public.default_skin_for_class(v_k)), nullif(v_cls->>'escrow_raid_id', '')::uuid, now())
      on conflict (account_id, class_id) do update
        set level = excluded.level, xp = excluded.xp, mastery_xp = excluded.mastery_xp,
            skin_id = excluded.skin_id, escrow_raid_id = excluded.escrow_raid_id, updated_at = now();
    end loop;
  end if;

  if jsonb_typeof(p_save->'items') = 'array' then
    delete from public.inventory_items where owner_id = p_user_id and location not in ('market', 'mailbox');
    for v_it in select value from jsonb_array_elements(p_save->'items') loop
      v_loc := coalesce(v_it->>'location', 'stash');
      v_def := coalesce(v_it->>'def_id', v_it->>'defId', 'unknown');
      v_kind := coalesce(v_it->>'item_kind', v_it->>'kind', 'misc');
      if v_loc in ('market', 'mailbox') then continue; end if;
      if v_loc = 'safe_pocket' and public.is_gear_def_prohibited_in_safe_pocket(v_kind, v_def) then
        raise exception 'weapons and armor are prohibited from Safe Pocket (%)', v_def;
      end if;
      v_uid := coalesce(nullif(v_it->>'uid', '')::uuid, gen_random_uuid());
      insert into public.inventory_items (uid, owner_id, location, class_id, slot_index, def_id, rarity,
        lives_remaining, max_lives, extracted, perks, mythic_passive_id, item_kind, updated_at)
      values (v_uid, p_user_id, v_loc,
        case when v_it->>'class_id' is not null then public.canonical_class_id(v_it->>'class_id') else null end,
        coalesce((v_it->>'slot_index')::integer, 0), v_def,
        greatest(1, least(5, coalesce((v_it->>'rarity')::integer, 1))),
        greatest(0, least(4, coalesce((v_it->>'lives_remaining')::integer, 3))),
        greatest(3, least(4, coalesce((v_it->>'max_lives')::integer, 3))),
        coalesce((v_it->>'extracted')::boolean, false),
        coalesce((select array_agg(e::integer) from jsonb_array_elements_text(coalesce(v_it->'perks','[]'::jsonb)) e), '{}'::integer[]),
        (v_it->>'mythic_passive_id')::integer, v_kind, now())
      on conflict (uid) do update set owner_id = excluded.owner_id, location = excluded.location, class_id = excluded.class_id,
        slot_index = excluded.slot_index, def_id = excluded.def_id, rarity = excluded.rarity,
        lives_remaining = excluded.lives_remaining, max_lives = excluded.max_lives, extracted = excluded.extracted,
        perks = excluded.perks, mythic_passive_id = excluded.mythic_passive_id, item_kind = excluded.item_kind, updated_at = now();
    end loop;
  end if;
  return coalesce(v_rev, 1);
end;
$$;

drop function if exists public.switch_active_hero(uuid, text);
create or replace function public.switch_active_hero(p_user_id uuid, p_target_class_id text)
returns table(active_class_id text, deposited_bag_count integer)
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_target text := public.canonical_class_id(p_target_class_id); v_slot integer; v_row record; v_moved integer := 0;
begin
  perform public._assert_caller_owns_or_service(p_user_id);
  perform 1 from public.accounts where id = p_user_id for update;
  if not found then raise exception 'account not found'; end if;
  insert into public.account_classes (account_id, class_id, skin_id)
  values (p_user_id, v_target, public.default_skin_for_class(v_target)) on conflict do nothing;

  select coalesce(max(slot_index) + 1, 0) into v_slot from public.inventory_items where owner_id = p_user_id and location = 'stash';
  for v_row in select uid from public.inventory_items where owner_id = p_user_id and location = 'class_bag' order by slot_index, uid for update loop
    update public.inventory_items set location = 'stash', class_id = null, slot_index = v_slot, updated_at = now() where uid = v_row.uid;
    v_slot := v_slot + 1; v_moved := v_moved + 1;
  end loop;
  update public.accounts set active_class_id = v_target, rev = rev + 1, last_seen_at = now() where id = p_user_id;
  return query select v_target, v_moved;
end;
$$;

drop function if exists public.market_list_item(uuid, uuid, bigint);
create or replace function public.market_list_item(p_user_id uuid, p_item_uid uuid, p_price_gold bigint)
returns table(listing_id bigint, tax_rate_bps integer)
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_acct record; v_it record; v_cnt integer; v_cap integer; v_bps integer; v_id bigint;
begin
  perform public._assert_caller_owns_or_service(p_user_id);
  if p_price_gold is null or p_price_gold < 1 or p_price_gold > 1000000 then raise exception 'invalid price'; end if;
  select id, callsign, verified_raider, hideout_stations into v_acct from public.accounts where id = p_user_id for update;
  if not found or not v_acct.verified_raider then raise exception 'verified_raider required to list on Player Market'; end if;
  v_cap := public.trade_post_listing_cap(v_acct.hideout_stations);
  v_bps := public.trade_post_tax_bps(v_acct.hideout_stations);
  select count(*) into v_cnt from public.market_listings where seller_id = p_user_id and status = 'active';
  if v_cnt >= v_cap then raise exception 'Trade Post listing cap (%) reached', v_cap; end if;
  select * into v_it from public.inventory_items where uid = p_item_uid and owner_id = p_user_id for update;
  if not found or v_it.location not in ('stash','class_bag') or not v_it.extracted or v_it.lives_remaining <= 0 or v_it.escrow_raid_id is not null then
    raise exception 'item ineligible for Player Market listing';
  end if;
  update public.inventory_items set location = 'market', class_id = null, updated_at = now() where uid = p_item_uid;
  insert into public.market_listings (seller_id, seller_callsign, item_uid, item_def, count, price_gold, rarity, lives_remaining, max_lives, extracted, perks, mythic_passive_id, tax_rate_bps, net_gold, status, expires_at)
  values (p_user_id, v_acct.callsign, v_it.uid, v_it.def_id, 1, p_price_gold, v_it.rarity, v_it.lives_remaining, v_it.max_lives, true, v_it.perks, v_it.mythic_passive_id, v_bps, greatest(1, p_price_gold - ((p_price_gold * v_bps) / 10000)), 'active', now() + interval '24 hours')
  returning market_listings.listing_id into v_id;
  return query select v_id, v_bps;
end;
$$;

drop function if exists public.market_buy_listing(uuid, bigint);
create or replace function public.market_buy_listing(p_buyer_id uuid, p_listing_id bigint)
returns table(listing_id bigint, net_seller_gold bigint, tax_gold bigint, purchased_item_uid uuid)
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_l record; v_buyer record; v_seller record; v_tax bigint; v_net bigint;
begin
  perform public._assert_caller_owns_or_service(p_buyer_id);
  select * into v_l from public.market_listings where market_listings.listing_id = p_listing_id for update;
  if not found or v_l.status <> 'active' or v_l.seller_id = p_buyer_id then raise exception 'listing unavailable'; end if;
  if p_buyer_id < v_l.seller_id then
    select * into v_buyer from public.accounts where id = p_buyer_id for update;
    select * into v_seller from public.accounts where id = v_l.seller_id for update;
  else
    select * into v_seller from public.accounts where id = v_l.seller_id for update;
    select * into v_buyer from public.accounts where id = p_buyer_id for update;
  end if;
  if v_buyer.id is null or not v_buyer.verified_raider then raise exception 'verified_raider required'; end if;
  if v_buyer.gold < v_l.price_gold then raise exception 'insufficient gold'; end if;
  v_tax := (v_l.price_gold * v_l.tax_rate_bps) / 10000;
  v_net := greatest(0, v_l.price_gold - v_tax);
  update public.accounts set gold = gold - v_l.price_gold, rev = rev + 1 where id = p_buyer_id;
  update public.market_listings set status = 'sold', net_gold = v_net where market_listings.listing_id = p_listing_id;
  update public.inventory_items set owner_id = p_buyer_id, location = 'mailbox', class_id = null, extracted = false, updated_at = now() where uid = v_l.item_uid;
  insert into public.market_mailbox (recipient_id, listing_id, kind, gold_amount, item_uid) values (v_l.seller_id, p_listing_id, 'sale_proceeds', v_net, null);
  insert into public.market_mailbox (recipient_id, listing_id, kind, gold_amount, item_uid) values (p_buyer_id, p_listing_id, 'purchased_item', 0, v_l.item_uid);
  insert into public.economy_ledger (account_id, callsign, op, gold_deltas, dedupe_key)
  values (p_buyer_id, v_buyer.callsign, 'market_buy', jsonb_build_array(-v_l.price_gold), 'market_buy:' || p_listing_id::text);
  return query select p_listing_id, v_net, v_tax, v_l.item_uid;
end;
$$;

drop function if exists public.market_cancel_listing(uuid, bigint);
create or replace function public.market_cancel_listing(p_user_id uuid, p_listing_id bigint) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_l record;
begin
  perform public._assert_caller_owns_or_service(p_user_id);
  select * into v_l from public.market_listings where market_listings.listing_id = p_listing_id for update;
  if not found or v_l.status <> 'active' or v_l.seller_id <> p_user_id then raise exception 'listing cannot be cancelled'; end if;
  update public.market_listings set status = 'cancelled' where market_listings.listing_id = p_listing_id;
  update public.inventory_items set location = 'mailbox', class_id = null, extracted = v_l.extracted, updated_at = now() where uid = v_l.item_uid;
  insert into public.market_mailbox (recipient_id, listing_id, kind, gold_amount, item_uid) values (p_user_id, p_listing_id, 'returned_item', 0, v_l.item_uid);
  return v_l.item_uid;
end;
$$;

drop function if exists public.market_claim_mailbox(uuid, uuid);
create or replace function public.market_claim_mailbox(p_user_id uuid, p_mailbox_id uuid default null)
returns table(claimed_gold bigint, claimed_items integer)
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_acct record; v_r record; v_slot integer; v_gold bigint := 0; v_items integer := 0;
begin
  perform public._assert_caller_owns_or_service(p_user_id);
  select * into v_acct from public.accounts where id = p_user_id for update;
  if not found then raise exception 'account not found'; end if;
  select coalesce(max(slot_index) + 1, 0) into v_slot from public.inventory_items where owner_id = p_user_id and location = 'stash';
  for v_r in select * from public.market_mailbox where recipient_id = p_user_id and claimed = false and (p_mailbox_id is null or id = p_mailbox_id) order by created_at for update loop
    if v_r.gold_amount > 0 then
      v_gold := v_gold + v_r.gold_amount;
      insert into public.economy_ledger (account_id, callsign, op, gold_deltas, dedupe_key)
      values (p_user_id, v_acct.callsign, 'market_claim', jsonb_build_array(v_r.gold_amount), 'market_claim:' || v_r.id::text)
      on conflict (dedupe_key) do nothing;
    end if;
    if v_r.item_uid is not null then
      update public.inventory_items set location = 'stash', class_id = null, slot_index = v_slot, updated_at = now() where uid = v_r.item_uid and owner_id = p_user_id;
      v_slot := v_slot + 1; v_items := v_items + 1;
    end if;
    update public.market_mailbox set claimed = true, claimed_at = now() where id = v_r.id;
  end loop;
  if v_gold > 0 then update public.accounts set gold = gold + v_gold, rev = rev + 1 where id = p_user_id; end if;
  return query select v_gold, v_items;
end;
$$;

drop function if exists public.ingest_raid_result(bigint, jsonb, jsonb, text);
create or replace function public.ingest_raid_result(p_raid_id bigint, p_header jsonb default '{}'::jsonb, p_result jsonb default '{}'::jsonb, p_recording_url text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_seed bigint := coalesce((p_header->>'seed')::bigint, 0);
  v_level text := coalesce(p_header->>'level', 'unknown');
  v_total_ticks bigint := case when (p_result->>'ev') = 'end' and (p_result->>'t') ~ '^[0-9]+$' then (p_result->>'t')::bigint
    when (p_result->>'total_ticks') ~ '^[0-9]+$' then (p_result->>'total_ticks')::bigint else null end;
  v_callsign text := nullif(lower(trim(coalesce(p_result->>'name', ''))), '');
  v_cid text := public.canonical_class_id(coalesce(p_result->>'class', p_header->>'class', 'sword'));
  v_xp_earned bigint := greatest(0, coalesce((p_result->'xp'->>'earned')::bigint, 0));
  v_xp_kept bigint := greatest(0, coalesce((p_result->'xp'->>'kept')::bigint, 0));
  v_account_id uuid;
begin
  if current_setting('request.jwt.claim.role', true) <> 'service_role' and current_user <> 'postgres' then
    raise exception 'forbidden: service_role only';
  end if;
  insert into public.raid_runs (raid_id, seed, level_file, preset, recording_url, total_ticks, ended_at)
  values (p_raid_id, v_seed, v_level, p_header->>'preset', p_recording_url, v_total_ticks, case when v_total_ticks is not null then now() else null end)
  on conflict (raid_id) do update set recording_url = coalesce(excluded.recording_url, public.raid_runs.recording_url),
    total_ticks = coalesce(excluded.total_ticks, public.raid_runs.total_ticks), ended_at = coalesce(excluded.ended_at, public.raid_runs.ended_at);
  if v_callsign is null then return; end if;
  select id into v_account_id from public.accounts where callsign = v_callsign::citext limit 1;
  insert into public.raid_player_results (raid_id, callsign, account_id, outcome, outcome_tick, xp_earned, xp_kept, kills_json, items_home, run_through, settled_at)
  values (p_raid_id, v_callsign::citext, v_account_id, coalesce(p_result->>'outcome', 'extracted'),
    coalesce((p_result->>'tick')::bigint, (p_result->>'t')::bigint, 0), v_xp_earned, v_xp_kept,
    coalesce(p_result->'counts', '{}'::jsonb), coalesce(p_result->'home', '[]'::jsonb), p_result->>'run_through', now())
  on conflict (raid_id, callsign) do update set account_id = coalesce(excluded.account_id, public.raid_player_results.account_id),
    outcome = excluded.outcome, xp_earned = excluded.xp_earned, xp_kept = excluded.xp_kept, kills_json = excluded.kills_json,
    items_home = excluded.items_home, run_through = excluded.run_through, settled_at = now();
  if v_account_id is not null then
    insert into public.account_classes (account_id, class_id, xp, mastery_xp, skin_id, updated_at)
    values (v_account_id, v_cid, v_xp_kept, v_xp_kept, public.default_skin_for_class(v_cid), now())
    on conflict (account_id, class_id) do update
      set xp = public.account_classes.xp + v_xp_kept, mastery_xp = public.account_classes.mastery_xp + v_xp_kept,
          level = least(20, 1 + ((public.account_classes.xp + v_xp_kept) / 100)::integer), escrow_raid_id = null, updated_at = now();
    update public.accounts set last_seen_at = now() where id = v_account_id;
  end if;
end;
$$;

revoke all on function public._assert_caller_owns_or_service(uuid) from public, anon, authenticated;
revoke all on function public.sync_authoritative_save(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.sync_authoritative_save(uuid, text, jsonb) to service_role;
revoke all on function public.ingest_raid_result(bigint, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.ingest_raid_result(bigint, jsonb, jsonb, text) to service_role;
revoke all on function public.claim_callsign_for_user(uuid, text, boolean) from public, anon;
grant execute on function public.claim_callsign_for_user(uuid, text, boolean) to authenticated, service_role;
revoke all on function public.switch_active_hero(uuid, text) from public, anon;
grant execute on function public.switch_active_hero(uuid, text) to authenticated, service_role;
revoke all on function public.market_list_item(uuid, uuid, bigint) from public, anon;
grant execute on function public.market_list_item(uuid, uuid, bigint) to authenticated, service_role;
revoke all on function public.market_buy_listing(uuid, bigint) from public, anon;
grant execute on function public.market_buy_listing(uuid, bigint) to authenticated, service_role;
revoke all on function public.market_cancel_listing(uuid, bigint) from public, anon;
grant execute on function public.market_cancel_listing(uuid, bigint) to authenticated, service_role;
revoke all on function public.market_claim_mailbox(uuid, uuid) from public, anon;
grant execute on function public.market_claim_mailbox(uuid, uuid) to authenticated, service_role;
