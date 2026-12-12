import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import { HybridMetaBackend } from '../src/meta/onlineBackend';
import { isRaidEnd, readRaidReturns, recoveredAfterDisconnect, withRaidReturns } from '../src/meta/onlineReturns';
import type { RaidSettlementInput } from '../src/meta/types';
import { openedByHero, raidValues, returnLabel } from '../src/ui/raidValues';
import type { HeroInventoryInfo } from '../src/sim/types';
import {
  DURABILITY_RULES,
  resolveSharedItemExtractedFlag,
} from '../src/shared/phase1Contract';
import { OnlineClient, type OnlineLobbyState } from '../src/sim/onlineClient';
import { CMD } from '../src/sim/types';
import { createWasmSimBridge } from '../src/sim/wasmBridge';

const WEB_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(WEB_ROOT, '..');
const POSES_BUNDLE_PATH = path.join(WEB_ROOT, 'public', 'poses-bundle.json');
const MIGRATION_000002 = path.join(
  REPO_ROOT,
  'supabase',
  'migrations',
  '20261209000002_phase1_gdd_v1_1_schema.sql'
);
const SERVER_BIN = path.join(REPO_ROOT, 'build', 'net', 'combat_server');
const USER_A_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function createMemoryStorage(): SimpleStorage {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

function loadCatalog() {
  return parseMetaCatalog(fs.readFileSync(POSES_BUNDLE_PATH, 'utf8'));
}

async function loadCitadelSim() {
  const posesBundle = fs.readFileSync(POSES_BUNDLE_PATH, 'utf8');
  const arenaJson = fs.readFileSync(path.join(WEB_ROOT, 'public', 'maps', 'citadel_grounds.arena.json'), 'utf8');
  const sim = await createWasmSimBridge({ nodeMode: true });
  sim.init(posesBundle);
  sim.loadLevel(arenaJson);
  return sim;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function waitFor(cond: () => boolean, timeoutMs: number, stepFn?: () => void, desc?: () => string): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (stepFn) stepFn();
    if (cond()) return;
    await sleep(25);
  }
  throw new Error(`Timed out after ${timeoutMs}ms${desc ? ` (${desc()})` : ''}`);
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function listenEphemeral(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') resolve(addr.port);
      else reject(new Error('Failed to bind ephemeral port'));
    });
  });
}

function closeServer(server: http.Server | null): Promise<void> {
  if (!server || !server.listening) return Promise.resolve();
  return new Promise((resolve) => server.close(() => resolve()));
}

function readReqJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw) as Record<string, unknown>); } catch (err) { reject(err); }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function signEs256Jwt(privateKey: crypto.KeyObject, payload: Record<string, unknown>, kid = 'riftide-e9'): string {
  const h = Buffer.from(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid }), 'utf8').toString('base64url');
  const p = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${h}.${p}.${sig.toString('base64url')}`;
}

async function stopProc(proc: ChildProcess | null): Promise<void> {
  if (!proc || proc.exitCode !== null) return;
  proc.kill('SIGTERM');
  await new Promise<void>((resolve) => {
    const t = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} resolve(); }, 1500);
    proc.once('exit', () => { clearTimeout(t); resolve(); });
  });
}

describe('#76: local settlement separates pack value from worn gear and extraction flags', () => {
  const catalog = loadCatalog();
  it('shows only the pack in the HUD and counts found items in both locations', () => {
    const inventory = {
      bag: [{ value: 15, count: 2, foundInRaid: true }, { value: 50, count: 1, foundInRaid: false }],
      wornItems: { body: { value: 500, count: 1 }, weapon: { value: 100, count: 1, foundInRaid: true } },
    } as unknown as HeroInventoryInfo;
    expect(raidValues(inventory)).toEqual({ pack: 80, equipped: 600, found: 130 });
    expect(raidValues({ ...inventory, bag: [] }).pack).toBe(0);
  });
  it('uses the item flags, market rule and remaining lives for the item label', () => {
    const def = catalog.items.get('arming_sword')!;
    const item = { id: def.id, count: 1, fir: true, extracted: false };
    expect(returnLabel(item, def)).toBe('Kept');
    const fresh = { ...item, extracted: true };
    expect(returnLabel(fresh, { ...def, marketable: true })).toBe('Extracted · Market item');
    expect(returnLabel(fresh, { ...def, marketable: false })).toBe('Extracted · No resale');
    expect(returnLabel({ ...fresh, livesRemaining: 0 }, def)).toBe('Extracted · No resale');
  });
  const settle = (bagAfter: RaidSettlementInput['bagAfter'], haulValue: number, outcome: RaidSettlementInput['outcome'] = 'extracted') =>
    new LocalMetaBackend(catalog, createMemoryStorage()).settleRaid({
      mapId: 'citadel_grounds', classId: 'player', elapsedSec: 240, outcome, bagAfter,
      kills: 0, playerKills: 0, damageDealt: 0, seamsTorn: 0, haulValue,
      wornAfter: { body: { id: 'wardens_brigandine', count: 1, origin: 'vault', fir: true } },
    });
  it('SPEC-0021 AC-26: counts personal rift openings without shared or unassigned exits', () => {
    const events = [{ actor: 1 }, { actor: 0 }, { actor: 1 }, { actor: -1 }];
    expect([0, 1, 2, -1].map(hero => events.filter(ev => openedByHero(ev, hero)).length)).toEqual([1, 2, 0, 0]);
  });
  it('SPEC-0021 AC-27: distinguishes terminal markers from login summaries and foreign results', () => {
    const summary = { raid_id: 3, outcome: 'died', items: [], home: [] };
    expect(recoveredAfterDisconnect(summary, false)).toBe(true);
    expect(recoveredAfterDisconnect(summary, true)).toBe(false);
    expect(recoveredAfterDisconnect({ ...summary, actor: 1 }, false)).toBe(false);
    expect(isRaidEnd({ crashed: 1 })).toBe(true);
    expect(isRaidEnd({ ticks: 840, recording: '' })).toBe(true);
    expect(isRaidEnd({ outcome: 'died', home: [], ticks: 840, recording: '' })).toBe(false);
    expect(isRaidEnd({ actor: 2, crashed: 1 })).toBe(false);
  });
  it.each(['extracted', 'fallen'] as const)('SPEC-0021 AC-27: online %s never settles against the offline Vault', outcome => {
    const storage = createMemoryStorage();
    const local = new LocalMetaBackend(catalog, storage);
    const hybrid = new HybridMetaBackend(local);
    const input: RaidSettlementInput = {
      mapId: 'sunken_vault', classId: 'player', elapsedSec: 180, outcome,
      kills: 3, playerKills: 0, damageDealt: 325, seamsTorn: 1, haulValue: 120,
      bagAfter: [{ id: 'silver_chalice', count: 1, fir: true }], wornAfter: {},
    };
    hybrid.settleRaid({ ...input, outcome: 'extracted' }, false);
    const key = 'riftide_meta_save_v1';
    const saved = storage.getItem(key);
    expect(saved).toBeTruthy();
    const offline = structuredClone(local.getSnapshot().save);
    // This is still an online raid after a disconnected final frame.
    const pending = hybrid.settleRaid(input, true);
    expect(pending).toMatchObject({ serverResult: 'pending', contractUpdates: [], keptItems: [] });
    const result = {
      actor: 3, outcome: outcome === 'fallen' ? 'died' : 'extracted',
      home: [{ item: 'marrow_shard', slot: 9 }],
      xp: { gained: 17, total: 37, level_before: 1, level: 1 },
    };
    expect(withRaidReturns(pending, readRaidReturns(result, 4, catalog))).toBe(pending);
    for (const xp of [undefined, { ...result.xp, gained: -1 }, { ...result.xp, total: 1 }, { ...result.xp, level: 999 }]) {
      expect(withRaidReturns(pending, readRaidReturns({ ...result, xp }, 3, catalog)).serverResult).toBe('unconfirmed');
    }
    const items = readRaidReturns(result, 3, catalog);
    const received = withRaidReturns(pending, items);
    expect(received).toMatchObject({ serverResult: 'confirmed', xpEarned: 17, xpBefore: 20, xpAfter: 37 });
    expect([...received.safePocketItems, ...received.keptItems].map(it => it.id)).toEqual(['marrow_shard']);
    expect(withRaidReturns(received, items)).toEqual(received);
    expect(local.getSnapshot().save).toEqual(offline);
    expect(storage.getItem(key)).toBe(saved);
    expect(new LocalMetaBackend(catalog, storage).getSnapshot().save.stash).toEqual(offline.stash);
  });
  it('keeps a brought kit without adding it to an empty pack', () => {
    const report = settle([], 500);
    expect(report.goldValueKept).toBe(0);
    expect(report.keptItems.find(i => i.id === 'wardens_brigandine')).toMatchObject({ extracted: false });
  });
  it('uses the same live lobby returns before and after a stale snapshot without paying twice', () => {
    const result = { actor: 3, outcome: 'extracted', home: [
      { slot: 0, item: 'arming_sword', found_in_raid: false, lives_remaining: 2, max_lives: 3, uid: 31 },
      { slot: 9, item: 'marrow_shard', found_in_raid: true, extracted: true, count: 2 },
      { slot: 12, item: 'silver_chalice', found_in_raid: true },
    ] };
    const early = readRaidReturns(result, 3, catalog);
    const snapshot = settle([], 500);
    const late = readRaidReturns(result, 3, catalog);
    const report = withRaidReturns(snapshot, early);
    expect(report).toEqual(withRaidReturns(snapshot, late));
    expect(withRaidReturns(report, late)).toEqual(report);
    expect(report.xpAfter).toBe(snapshot.xpAfter);
    expect(snapshot.goldValueKept).toBe(0);
    const pack = catalog.items.get('marrow_shard')!.value * 2 + catalog.items.get('silver_chalice')!.value;
    expect(report.itemValues).toEqual({ pack, found: pack, equipped: catalog.items.get('arming_sword')!.value });
    expect(report.goldValueKept).toBe(pack);
    expect(report.keptItems).toMatchObject([
      { id: 'arming_sword', extracted: false, dur: [2, 3], uid: 31 },
      { id: 'marrow_shard', count: 2, extracted: true },
      { id: 'silver_chalice', extracted: false },
    ]);
    expect(returnLabel(report.keptItems[2], catalog.items.get('silver_chalice'))).toBe('Kept');
  });
  it('replaces a stale pack with an empty result and rejects partial or unrelated reports', () => {
    const snapshot = settle([null, { id: 'silver_chalice', count: 1 }], 500);
    const result = { actor: 0, outcome: 'extracted', home: [] };
    const empty = readRaidReturns(result, 0, catalog);
    expect(withRaidReturns(snapshot, empty)).toMatchObject({ keptItems: [], goldValueKept: 0 });
    const entry = { item: 'silver_chalice', slot: 10 };
    for (const home of [[entry, entry], [entry, { item: 'silver_chalice', where: 'stash:0' }], [{ ...entry, slot: -1 }]]) {
      expect(withRaidReturns(snapshot, readRaidReturns({ ...result, home }, 0, catalog))).toBe(snapshot);
    }
    expect(readRaidReturns(result, 1, catalog)).toBeNull();
    expect(readRaidReturns({ ...result, actor: undefined }, 0, catalog)).toBeNull();
  });
  it.each(['died', 'timed_out'])('keeps the Safe Pocket after spectating a %s result', outcome => {
    const items = readRaidReturns({ actor: 1, outcome, home: [
      { slot: 9, item: 'marrow_shard', found_in_raid: true },
    ] }, 1, catalog);
    const fallen = settle([], 0, 'fallen');
    const report = withRaidReturns(fallen, items);
    expect(report.safePocketItems).toMatchObject([{ id: 'marrow_shard', extracted: false }]);
    expect(report.goldValueKept).toBe(catalog.items.get('marrow_shard')!.value);
    expect(report.lostItems).toEqual(fallen.lostItems);
    const survived = settle([], 0);
    expect(withRaidReturns(survived, items)).toBe(survived);
  });
  it('counts fresh loot and preserves its extraction flag', () => {
    const report = settle([{ id: 'silver_chalice', count: 1, fir: true, origin: 'raid' }], 620);
    expect(report.goldValueKept).toBe(catalog.items.get('silver_chalice')!.value);
    expect(report.keptItems.find(i => i.id === 'silver_chalice')).toMatchObject({ fir: true, extracted: true });
  });
  it.each(['extracted', 'fallen'] as const)('does not restore an unequipped item after %s', outcome => {
    const backend = new LocalMetaBackend(catalog, createMemoryStorage());
    const item = { id: 'arming_sword', count: 1 };
    const raid = {
      mapId: 'citadel_grounds', classId: 'player' as const, elapsedSec: 240, kills: 0, playerKills: 0,
      damageDealt: 0, seamsTorn: 0, haulValue: 0,
    };
    backend.settleRaid({ ...raid, outcome: 'extracted', wornAfter: { weapon: item }, bagAfter: [] });
    expect(backend.getSnapshot().save.worn.weapon?.id).toBe(item.id);
    const report = backend.settleRaid({ ...raid, outcome, wornAfter: { weapon: null }, bagAfter: [null, item] });
    expect(backend.getSnapshot().save.worn.weapon).toBeNull();
    expect([...report.keptItems, ...report.lostItems].filter(i => i.id === item.id)).toHaveLength(1);
  });
  it('counts only protected loot after death and clears both flags', () => {
    const report = settle([{ id: 'marrow_shard', count: 1, extracted: true, fir: true }, { id: 'silver_chalice', count: 1 }], 680, 'fallen');
    expect(report.goldValueKept).toBe(catalog.items.get('marrow_shard')!.value);
    expect(report.safePocketItems).toMatchObject([{ id: 'marrow_shard', extracted: false, fir: false }]);
    expect(report.lostItems.some(i => i.id === 'silver_chalice')).toBe(true);
  });
  it('counts recovered Vault gear in the pack without restoring its extraction flag', () => {
    const report = settle([null, { id: 'arming_sword', count: 1, origin: 'vault', fir: true, dur: [2, 3] }], 600);
    expect(report.goldValueKept).toBe(catalog.items.get('arming_sword')!.value);
    expect(report.keptItems.find(i => i.id === 'arming_sword')).toMatchObject({ extracted: false, fir: false, dur: [2, 3] });
  });
});
describe('Epic 9 (GDD v1.1): Schema/RLS, Supabase Store, Economy & 2-Account Online Parity', () => {
  it('validates canonical 000002 Supabase schema, UUID Safe Pocket constraint, strict RLS lockdown & SECURITY DEFINER RPCs', () => {
    const sql = fs.readFileSync(MIGRATION_000002, 'utf8');
    const lower = sql.toLowerCase();

    for (const col of ['verified_raider', 'stash_slots', 'safe_pocket_slots', 'hideout_stations', 'quest_state', 'unlocked_skins', 'prestige_rank', 'active_class_id', 'season_id']) {
      expect(lower).toContain(col);
    }
    expect(lower).toContain('create table if not exists public.account_classes');
    expect(lower).toContain("class_id in ('sword', 'archer', 'wizard')");
    expect(lower).toContain('level between 1 and 20');
    expect(lower).toContain('mastery_xp');
    expect(lower).toContain('escrow_raid_id');
    expect(lower).toContain('is_gear_def_prohibited_in_safe_pocket');
    expect(lower).toContain("location <> 'safe_pocket' or not public.is_gear_def_prohibited_in_safe_pocket");
    expect(lower).toContain('create table if not exists public.market_mailbox');

    for (const tbl of ['accounts', 'account_classes', 'inventory_items', 'economy_ledger', 'market_listings', 'market_mailbox', 'raid_runs', 'raid_player_results']) {
      expect(lower).toContain(`alter table public.${tbl} enable row level security`);
    }
    expect(lower).toContain('revoke insert, update, delete, truncate on');
    expect(lower).not.toMatch(/create\s+policy\s+\S+\s+on\s+\S+\s+for\s+(insert|update|delete|all)\b/);

    for (const rpc of [
      'claim_callsign_for_user(uuid, text, boolean)',
      'sync_authoritative_save(uuid, text, jsonb)',
      'ingest_raid_result(bigint, jsonb, jsonb, text)',
      'switch_active_hero(uuid, text)',
      'market_list_item(uuid, uuid, bigint)',
      'market_buy_listing(uuid, bigint)',
      'market_cancel_listing(uuid, bigint)',
      'market_claim_mailbox(uuid, uuid)',
    ]) {
      expect(lower).toContain(`create or replace function public.${rpc.split('(')[0]}`);
      expect(lower).toContain(`grant execute on function public.${rpc}`);
    }
    expect(lower).toContain('security definer set search_path = public, pg_temp');
  });

  it('normalizes GDD v1.1 saves in deploy/supabase-store.mjs and enforces RPC & market guards', async () => {
    // @ts-expect-error -- runtime ESM module outside web/ tsconfig root
    const { normalizeSaveForPostgres, createSupabaseStore } = await import('../../deploy/supabase-store.mjs');

    const normalized = normalizeSaveForPostgres({
      gold: 750,
      verified_raider: true,
      active_class_id: 'mage',
      hideout_stations: { vault: 2, ward_shrine: 2, trade_post: 2 },
      classes: {
        sword: { level: 5, xp: 450, worn: { weapon: { id: 'charter_longsword', rarity: 1 } } },
        wizard: { level: 3, xp: 200, worn: { weapon: { id: 'amethyst_rod', dur: [99, 99] } } },
      },
      stash: [{ id: 'gilded_seal', fir: true, count: 1 }],
      kit: {
        worn: { weapon: { id: 'amethyst_rod', dur: [9, 9] } },
        bag: [
          { id: 'arming_sword', count: 1 }, // Gear in Safe Pocket slot 0 must be stripped!
          { id: 'healing_potion', fir: false, count: 2 },
        ],
      },
    });

    expect(normalized.active_class_id).toBe('wizard');
    expect(normalized.safe_pocket_slots).toBe(2);
    expect(normalized.stash_slots).toBe(120);
    expect(Object.keys(normalized.classes)).toEqual(['sword', 'archer', 'wizard']);
    expect(normalized.classes.sword.level).toBe(5);
    expect(normalized.classes.wizard.level).toBe(3);
    const safeItems = normalized.items.filter((i: { location: string }) => i.location === 'safe_pocket');
    expect(safeItems.some((i: { def_id: string }) => i.def_id === 'arming_sword')).toBe(false);
    const swordWorn = normalized.items.find((i: { location: string; class_id: string }) => i.location === 'class_worn' && i.class_id === 'sword');
    expect(swordWorn.max_lives).toBe(DURABILITY_RULES.MIN_LIVES);
    expect(swordWorn.lives_remaining).toBe(DURABILITY_RULES.MIN_LIVES);
    const mageWorn = normalized.items.find((i: { location: string; class_id: string }) => i.location === 'class_worn' && i.class_id === 'wizard');
    expect(mageWorn.max_lives).toBe(DURABILITY_RULES.MAX_LIVES);
    expect(mageWorn.lives_remaining).toBe(DURABILITY_RULES.MAX_LIVES);

    const rpcCalls: Array<{ path: string; body: Record<string, unknown> }> = [];
    const srv = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      rpcCalls.push({ path: url.pathname, body: await readReqJson(req) });
      sendJson(res, 200, { ok: true });
    });
    const port = await listenEphemeral(srv);
    try {
      const store = createSupabaseStore({ supabaseUrl: `http://127.0.0.1:${port}`, serviceRoleKey: 'srv-key' });
      await store.switchActiveHero(USER_A_ID, 'mage');
      await expect(
        store.marketListItem(USER_A_ID, 'item-1', 200, { verifiedRaider: false, extracted: true, activeListings: 0, maxListings: 2 })
      ).rejects.toThrow(/Verified/i);
      await expect(
        store.marketListItem(USER_A_ID, 'item-1', 200, { verifiedRaider: true, extracted: false, activeListings: 0, maxListings: 2 })
      ).rejects.toThrow(/Extracted/i);
      await store.marketListItem(USER_A_ID, 'item-1', 200, { verifiedRaider: true, extracted: true, activeListings: 0, maxListings: 2 });
      await store.marketBuyListing(USER_B_ID, 7);
      await store.marketCancelListing(USER_A_ID, 7);
      await store.marketClaimMailbox(USER_A_ID, null);
      expect(rpcCalls.map((c) => c.path)).toEqual([
        '/rest/v1/rpc/switch_active_hero',
        '/rest/v1/rpc/market_list_item',
        '/rest/v1/rpc/market_buy_listing',
        '/rest/v1/rpc/market_cancel_listing',
        '/rest/v1/rpc/market_claim_mailbox',
      ]);
      expect(rpcCalls[0].body.p_target_class_id).toBe('wizard');
    } finally {
      await closeServer(srv);
    }
  });

  it.each([0, 2])('SPEC-0021 AC-26: a failed Scout claim leaves %i potions in the Vault and survives a retry', (count) => {
    const catalog = loadCatalog();
    const storage = createMemoryStorage();
    const reload = () => new LocalMetaBackend(catalog, storage);
    const { save } = reload().getSnapshot();
    const key = 'riftide_meta_save_v1';
    save.scoutDispatch = { active: true, durationHours: 8, completesAtMs: 1 };
    save.stash = save.stash.map((_, i) => ({ id: 'pot_helm', count: 1, uid: 10000 + i }));
    // Three potions fit in a new or existing stack. The two flares cannot fit yet.
    save.stash[0] = count ? { id: 'healing_potion', count, extracted: false, uid: 10000 } : null;
    storage.setItem(key, JSON.stringify({ save, nextUid: 20000 }));
    const backend = reload();
    expect(backend.claimScoutMission().ok).toBe(false);
    expect(backend.getSnapshot().save.stash).toEqual(save.stash);
    expect(backend.getSnapshot().save.scoutDispatch).toEqual(save.scoutDispatch);

    // An unrelated save must not persist a partial reward or consume its item IDs.
    expect(backend.moveSlot('stash:1', 'bag:1').ok).toBe(true);
    expect(JSON.parse(storage.getItem(key)!).nextUid).toBe(20000);
    const retry = reload();
    expect(retry.getSnapshot().save.stash[0]).toEqual(save.stash[0]);
    expect(retry.claimScoutMission().ok).toBe(true);
    const settled = reload();
    const result = settled.getSnapshot().save;
    expect(result.scoutDispatch?.active).toBe(false);
    expect(result.stash[0]).toMatchObject({ id: 'healing_potion', count: count + 3, extracted: false });
    expect(result.stash[1]).toMatchObject({ id: 'vision_flare', count: 2, extracted: false });
    expect(settled.claimScoutMission().ok).toBe(false);
    expect(settled.getSnapshot().save.stash).toEqual(result.stash);
  });

  it('enforces Death-Only Durability Lives, Gold Shatter, Extracted tagging, Lv-1 Merchants & free Charter Kit', () => {
    const cat = loadCatalog();
    const backend = new LocalMetaBackend(cat, createMemoryStorage());

    // 1. Extracted contract across all 4 sharing origins
    expect(resolveSharedItemExtractedFlag({ extractedAlive: true, savedInSafePocketOnDeath: false, broughtFromVaultAndDroppedToSquadmate: true, foundInSameRaidAndSharedWithSquadmate: false })).toBe(false);
    expect(resolveSharedItemExtractedFlag({ extractedAlive: true, savedInSafePocketOnDeath: false, broughtFromVaultAndDroppedToSquadmate: false, foundInSameRaidAndSharedWithSquadmate: true })).toBe(true);
    expect(resolveSharedItemExtractedFlag({ extractedAlive: false, savedInSafePocketOnDeath: true, broughtFromVaultAndDroppedToSquadmate: false, foundInSameRaidAndSharedWithSquadmate: true })).toBe(false);
    expect(resolveSharedItemExtractedFlag({ extractedAlive: false, savedInSafePocketOnDeath: false, broughtFromVaultAndDroppedToSquadmate: false, foundInSameRaidAndSharedWithSquadmate: true })).toBe(false);

    // 2. Lv-1 Apothecary carries vision_flare & smoke_vial; Rare requisitions require Lv 5+
    const gold0 = backend.getSnapshot().save.gold;
    expect(backend.buyFromMerchant('hob_tallow', 'vision_flare').ok).toBe(true);
    expect(backend.buyFromMerchant('hob_tallow', 'smoke_vial').ok).toBe(true);
    expect(backend.getSnapshot().save.gold).toBeLessThan(gold0);
    expect(backend.buyFromMerchant('garran_flint', 'foundry_blade').ok).toBe(false);

    // 3. Ward Shrine upgrade (500g) expands Safe Pocket 1 -> 2 and still bans armor/weapons
    const haul = backend.settleRaid({
      outcome: 'extracted', mapId: 'citadel_grounds', classId: 'player', elapsedSec: 120,
      kills: 2, playerKills: 0, damageDealt: 600, seamsTorn: 1, wornAfter: {},
      bagAfter: [{ id: 'bell_relic', count: 2, fir: true }], haulValue: 600,
    });
    expect(haul.xpEarned).toBeGreaterThan(0);
    backend.getSnapshot().save.stash.forEach((it, idx) => {
      if (it?.id === 'bell_relic') backend.sellToMerchant('hob_tallow', `stash:${idx}`);
    });
    expect(backend.getSnapshot().save.gold).toBeGreaterThanOrEqual(500);
    const wardUp = backend.upgradeHideoutStation('ward_shrine');
    expect(wardUp.ok).toBe(true);
    expect(backend.getSnapshot().save.safePocketSlots).toBe(2);

    const swordIdx = backend.getSnapshot().save.stash.findIndex((i) => i?.id === 'arming_sword');
    expect(swordIdx).toBeGreaterThanOrEqual(0);
    expect(backend.moveSlot(`stash:${swordIdx}`, 'bag:1').ok).toBe(false);
    expect(backend.moveSlot(`stash:${swordIdx}`, 'worn:weapon').ok).toBe(true);

    // 4. Survival = 0 life wear; Death on 1-life gear = shatters cleanly to Gold
    const surv = backend.settleRaid({
      outcome: 'extracted', mapId: 'citadel_grounds', classId: 'player', elapsedSec: 150,
      kills: 4, playerKills: 0, damageDealt: 1000, seamsTorn: 1,
      wornAfter: { weapon: { id: 'arming_sword', count: 1, dur: [3, 3], livesRemaining: 3, maxLives: 3 } },
      bagAfter: [], haulValue: 300,
    });
    expect(surv.durabilityWorn).toBe(false);
    expect(backend.getSnapshot().save.worn.weapon?.livesRemaining).toBe(3);

    const goldPreShatter = backend.getSnapshot().save.gold;
    const death = backend.settleRaid({
      outcome: 'fallen', mapId: 'citadel_grounds', classId: 'player', elapsedSec: 90,
      kills: 1, playerKills: 0, damageDealt: 300, seamsTorn: 0,
      wornAfter: { weapon: { id: 'arming_sword', count: 1, dur: [1, 3], livesRemaining: 1, maxLives: 3 } },
      bagAfter: [{ id: 'marrow_shard', count: 1, fir: true }], haulValue: 100,
    });
    expect(death.shatterGold).toBeGreaterThan(0);
    expect(backend.getSnapshot().save.gold).toBe(goldPreShatter + death.shatterGold!);
    expect(death.safePocketItems[0]?.extracted).toBe(false);

    // 5. Unequip weapon -> ensureCharterStarterKit() grants 0g Charter starter kit
    if (backend.getSnapshot().save.worn.weapon) backend.quickMove('worn:weapon');
    expect(backend.ensureCharterStarterKit().ok).toBe(true);
    expect(backend.getSnapshot().save.worn.weapon?.id).toBe('charter_longsword');
    expect(backend.getSnapshot().save.worn.body).toBeTruthy();
  });

  it(
    'runs 2-account E2E online parity: hero switch across server restart, online scrap, 2-player Market tax/claim, Friends/Squad/Queue & mid-raid rejoin',
    async () => {
      expect(fs.existsSync(SERVER_BIN), `Missing ${SERVER_BIN}`).toBe(true);

      // @ts-expect-error -- runtime ESM helper outside web/ tsconfig root
      const { verifySupabaseJwt, clearJwksCache } = await import('../../deploy/supabase-jwt.mjs');
      // @ts-expect-error -- runtime ESM gateway outside web/ tsconfig root
      const { createGatewayServer } = await import('../../deploy/riftide-gateway.mjs');

      const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const pubJwk = { ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'riftide-e9', alg: 'ES256', use: 'sig' };
      const callsigns = new Map<string, string>();
      const syncedSaves: Array<{ p_user_id: string; p_save: Record<string, unknown> }> = [];
      const mockSb = http.createServer(async (req, res) => {
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        if (req.method === 'GET' && url.pathname.endsWith('/jwks.json')) return sendJson(res, 200, { keys: [pubJwk] });
        if (req.method === 'POST' && url.pathname === '/rest/v1/rpc/claim_callsign_for_user') {
          const b = await readReqJson(req);
          const cs = String(b.p_callsign || '').toLowerCase();
          if (callsigns.has(cs) && callsigns.get(cs) !== b.p_user_id) return sendJson(res, 409, { code: '23505' });
          callsigns.set(cs, String(b.p_user_id));
          return sendJson(res, 200, { user_id: b.p_user_id, callsign: cs, save_snapshot: null });
        }
        if (req.method === 'POST' && url.pathname === '/rest/v1/rpc/sync_authoritative_save') {
          const b = await readReqJson(req);
          const sv = (b.p_save || {}) as Record<string, unknown>;
          syncedSaves.push({ p_user_id: String(b.p_user_id), p_save: sv });
          return sendJson(res, 200, Number(sv.rev ?? 1));
        }
        if (req.method === 'POST' && url.pathname === '/rest/v1/economy_ledger') return sendJson(res, 201, { ok: true });
        if (req.method === 'POST' && url.pathname === '/rest/v1/rpc/ingest_raid_result') return sendJson(res, 200, { ok: true });
        res.writeHead(404); res.end();
      });

      const sbPort = await listenEphemeral(mockSb);
      const sbOrigin = `http://127.0.0.1:${sbPort}`;
      const jwksUrl = `${sbOrigin}/.well-known/jwks.json`;
      const now = Math.floor(Date.now() / 1000);
      const jwtA = signEs256Jwt(privateKey, { sub: USER_A_ID, aud: 'authenticated', role: 'authenticated', email: 'kael@riftide.gg', is_anonymous: false, iat: now, exp: now + 3600 });
      const jwtB = signEs256Jwt(privateKey, { sub: USER_B_ID, aud: 'authenticated', role: 'authenticated', email: 'lyra@riftide.gg', is_anonymous: false, iat: now, exp: now + 3600 });
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'riftide-e9-e2e-'));
      for (const d of ['saves', 'journal', 'raids', 'recordings', 'rosters', 'state']) fs.mkdirSync(path.join(tmpDir, d), { recursive: true });

      const lobbyPort = await getFreePort();
      let lobbyProc: ChildProcess | null = null;
      let lobbyLog = ''; // the lobby's (and its raid children's) output, shown when a wait times out
      let gwServer: http.Server | null = null;
      let clientA: OnlineClient | null = null;
      let clientB: OnlineClient | null = null;
      let clientARejoin: OnlineClient | null = null;

      const startLobby = async () => {
        const proc = spawn(
          SERVER_BIN,
          ['lobby', '--transport', 'ws', '--bind', '127.0.0.1', '--port', String(lobbyPort), '--saves', path.join(tmpDir, 'saves'), '--poses', path.join(REPO_ROOT, 'poses'), '--queue-wait', '1', '--raid-ports', '27140:27155'], // own raid ports: the online specs run in parallel
          { cwd: tmpDir, stdio: ['ignore', 'pipe', 'pipe'] }
        );
        let ready = false;
        proc.stdout?.on('data', (c: Buffer) => { lobbyLog += c.toString(); if (c.toString().includes('lobby (ws) on ')) ready = true; });
        proc.stderr?.on('data', (c: Buffer) => { lobbyLog += c.toString(); });
        await waitFor(() => ready, 5000);
        return proc;
      };

      const exchangeToken = async (gwOrigin: string, jwt: string, callsign: string) => {
        const r = await fetch(`${gwOrigin}/api/auth/session`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ callsign }),
        });
        expect(r.status).toBe(200);
        return ((await r.json()) as { lobbyToken: string }).lobbyToken;
      };

      try {
        clearJwksCache?.();
        expect((await verifySupabaseJwt(jwtA, { jwksUrl })).sub).toBe(USER_A_ID);

        lobbyProc = await startLobby();
        const gw = createGatewayServer({
          lobbyHost: '127.0.0.1', lobbyPort, raidPortMin: 27140, raidPortMax: 27155,
          distDir: path.join(WEB_ROOT, 'dist'), supabaseUrl: sbOrigin, supabaseAnonKey: 'anon',
          supabaseJwksUrl: jwksUrl, supabaseServiceRoleKey: 'srv', gameTokenSecret: 'e9-secret',
          dataDir: tmpDir, enableSyncWorker: true,
        }) as http.Server;
        gwServer = gw;
        const gwPort = await listenEphemeral(gw);
        const gwOrigin = `http://127.0.0.1:${gwPort}`;
        const lobbyUrl = `ws://127.0.0.1:${gwPort}/ws/lobby`;
        const tokA = await exchangeToken(gwOrigin, jwtA, 'kael');
        const tokB = await exchangeToken(gwOrigin, jwtB, 'lyra');

        const cat = loadCatalog();
        const simA1 = await loadCitadelSim();
        let stA: OnlineLobbyState | null = null;
        let raidInfoA: { localActor: number; floor: string } | null = null;
        let hybridA = new HybridMetaBackend(new LocalMetaBackend(cat, createMemoryStorage()));
        clientA = new OnlineClient(simA1, {
          onLobbyChange: (s) => { stA = s; hybridA.onOnlineLobbyUpdate(s); },
          onRaidReady: (info) => { raidInfoA = info; },
          onRaidDropped: () => {},
          onRaidResult: () => {},
        });
        hybridA = new HybridMetaBackend(new LocalMetaBackend(cat, createMemoryStorage()), clientA);
        clientA.connectLobby(lobbyUrl, 'kael', '', tokA);
        await waitFor(() => Boolean(stA?.status === 'connected' && stA.saveJson), 5000);

        // (a) Online buy arming_sword -> switch sword->wizard -> non-extracted market_list refused -> scrap for Gold
        const revBuy = stA!.saveRev;
        expect(hybridA.buyFromMerchant('garran_flint', 'arming_sword').ok).toBe(true);
        await waitFor(() => (stA?.saveRev ?? 0) > revBuy, 3000);
        const swordSlot = hybridA.getSnapshot().save.stash.findIndex((x) => x?.id === 'arming_sword');
        expect(swordSlot).toBeGreaterThanOrEqual(0);
        const revSw = stA!.saveRev;
        expect(hybridA.switchHeroClass('wizard').ok).toBe(true);
        await waitFor(() => (stA?.saveRev ?? 0) > revSw && hybridA.getSnapshot().save.classId === 'wizard', 3000);

        // Buying from merchant yields fir: false -> Market rejects listing
        expect(hybridA.listStashItem(`stash:${swordSlot}`, 120, 1).ok).toBe(true);
        await waitFor(() => (stA?.lastError ?? '').includes('Extracted'), 3000);

        // Scrapping arming_sword refunds Gold cleanly
        const goldPreScrap = hybridA.getSnapshot().save.gold;
        const revSc = stA!.saveRev;
        expect(hybridA.scrapItem(`stash:${swordSlot}`).ok).toBe(true);
        await waitFor(() => (stA?.saveRev ?? 0) > revSc && hybridA.getSnapshot().save.gold > goldPreScrap, 3000);

        // (b) Restart combat_server on same --saves dir (inject 1 extracted gilded_seal simulating raid haul)
        clientA.disconnectAll();
        await stopProc(lobbyProc);
        const kaelFile = path.join(tmpDir, 'saves', 'kael.json');
        const kaelDisk = JSON.parse(fs.readFileSync(kaelFile, 'utf8')) as { stash: unknown[] };
        expect(kaelDisk).toBeTruthy();
        kaelDisk.stash.push({ id: 'gilded_seal', fir: true, extracted: true });
        fs.writeFileSync(kaelFile, JSON.stringify(kaelDisk));
        lobbyProc = await startLobby();

        const simA2 = await loadCitadelSim();
        stA = null;
        raidInfoA = null;
        clientA = new OnlineClient(simA2, {
          onLobbyChange: (s) => { stA = s; hybridA.onOnlineLobbyUpdate(s); },
          onRaidReady: (info) => { raidInfoA = info; },
          onRaidDropped: () => {},
          onRaidResult: () => {},
        });
        hybridA = new HybridMetaBackend(new LocalMetaBackend(cat, createMemoryStorage()), clientA);
        clientA.connectLobby(lobbyUrl, 'kael', '', tokA);
        await waitFor(() => Boolean(stA?.status === 'connected' && stA.saveJson), 5000);
        expect(hybridA.getSnapshot().save.classId).toBe('wizard');
        expect(hybridA.getSnapshot().save.classes.sword.worn.weapon?.id).toBe('charter_sword');
        const revBack = stA!.saveRev;
        expect(hybridA.switchHeroClass('sword').ok).toBe(true);
        await waitFor(() => (stA?.saveRev ?? 0) > revBack && hybridA.getSnapshot().save.classId === 'sword', 3000);

        // Connect Account B (lyra) + Friends + 2-Player Market List / Buy / Tax / Mailbox Claim
        const simB = await loadCitadelSim();
        let stB: OnlineLobbyState | null = null;
        let raidInfoB: { localActor: number; floor: string } | null = null;
        let hybridB = new HybridMetaBackend(new LocalMetaBackend(cat, createMemoryStorage()));
        clientB = new OnlineClient(simB, {
          onLobbyChange: (s) => { stB = s; hybridB.onOnlineLobbyUpdate(s); },
          onRaidReady: (info) => { raidInfoB = info; },
          onRaidDropped: () => {},
          onRaidResult: () => {},
        });
        hybridB = new HybridMetaBackend(new LocalMetaBackend(cat, createMemoryStorage()), clientB);
        clientB.connectLobby(lobbyUrl, 'lyra', '', tokB);
        await waitFor(() => Boolean(stB?.status === 'connected' && stB.saveJson), 5000);

        expect(hybridA.sendFriendRequest('lyra').ok).toBe(true);
        await waitFor(() => (stB?.friendRequestsIn ?? []).includes('kael'), 3000);
        expect(hybridB.acceptFriendRequest('kael').ok).toBe(true);
        await waitFor(() => hybridA.getSnapshot().friends.some((f) => f.name === 'lyra'), 3000);

        const sealIdx = hybridA.getSnapshot().save.stash.findIndex((i) => i?.id === 'gilded_seal');
        expect(sealIdx).toBeGreaterThanOrEqual(0);
        const kaelGoldBeforeSell = hybridA.getSnapshot().save.gold;
        const revList = stA!.saveRev;
        expect(hybridA.listStashItem(`stash:${sealIdx}`, 200, 1).ok).toBe(true);
        await waitFor(() => (stA?.saveRev ?? 0) > revList, 3000, undefined, () => `lastError=${stA?.lastError} sealIdx=${sealIdx} rev=${stA?.saveRev}`);

        hybridB.refreshMarket();
        await waitFor(() => hybridB.getSnapshot().market.listings.some((l) => l.itemId === 'gilded_seal' && l.seller === 'kael'), 3000);
        const listing = hybridB.getSnapshot().market.listings.find((l) => l.itemId === 'gilded_seal' && l.seller === 'kael')!;
        const lyraGoldBeforeBuy = hybridB.getSnapshot().save.gold;
        const revBuyMkt = stB!.saveRev;
        expect(hybridB.buyMarketListing(listing.id, 1).ok).toBe(true);
        await waitFor(() => (stB?.saveRev ?? 0) > revBuyMkt && hybridB.getSnapshot().save.gold === lyraGoldBeforeBuy - 200, 3000);

        const revClaimA = stA!.saveRev;
        expect(hybridA.claimMarketMailbox().ok).toBe(true);
        await waitFor(() => (stA?.saveRev ?? 0) > revClaimA, 3000);
        expect(hybridA.getSnapshot().save.gold).toBe(kaelGoldBeforeSell + 170); // 200 - 15% Tier-1 Trade Post tax

        const revClaimB = stB!.saveRev;
        expect(hybridB.claimMarketMailbox().ok).toBe(true);
        await waitFor(() => (stB?.saveRev ?? 0) > revClaimB, 3000);
        const claimedSealIdx = hybridB.getSnapshot().save.stash.findIndex((i) => i?.id === 'gilded_seal');
        expect(claimedSealIdx).toBeGreaterThanOrEqual(0);
        expect(hybridB.getSnapshot().save.stash[claimedSealIdx]?.extracted).toBe(false);

        // Sync worker should have pushed save to PostgREST
        await waitFor(() => syncedSaves.length >= 1, 5000);
        expect(syncedSaves[syncedSaves.length - 1].p_save.active_class_id).toBeDefined();

        // (e) Squad + Queue Launch + (f) Mid-Raid Disconnect/Rejoin
        expect(hybridA.inviteToSquad('lyra').ok).toBe(true);
        await waitFor(() => (stB?.invites ?? []).includes('kael'), 3000);
        expect(hybridB.acceptSquadInvite('kael').ok).toBe(true);
        await waitFor(() => hybridA.getSnapshot().squad.length === 2, 3000);
        hybridA.setActiveMap('citadel_grounds');
        hybridB.setActiveMap('citadel_grounds');
        expect(hybridA.setQueueReady(true).ok).toBe(true);
        expect(hybridB.setQueueReady(true).ok).toBe(true);

        await waitFor(
          () => raidInfoA !== null && raidInfoB !== null,
          12_000,
          () => {
            if (clientA!.isInRaid()) clientA!.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
            if (clientB!.isInRaid()) clientB!.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
          },
          () => `raidA=${Boolean(raidInfoA)} raidB=${Boolean(raidInfoB)} portA=${stA?.raidPort} errA=${stA?.lastError} errB=${stB?.lastError}\nlobby log (last 4000 chars):\n${lobbyLog.slice(-4000)}`
        );
        let netA = clientA!.stepRaidTick({ moveX: 0.5, moveZ: 0, aimYaw: 0, cmdMask: 1 << CMD.LIGHT });
        await waitFor(() => (netA?.confirmedTick ?? 0) >= 15, 6000, () => {
          netA = clientA!.stepRaidTick({ moveX: 0.3, moveZ: 0, aimYaw: 0.1, cmdMask: 0 });
          clientB!.stepRaidTick({ moveX: -0.2, moveZ: 0, aimYaw: 0, cmdMask: 0 });
        });
        expect(netA!.mismatches).toBe(0);
        const preDisconnectTick = netA!.confirmedTick;

        clientA.disconnectAll();
        await sleep(150);
        const jwtA2 = signEs256Jwt(privateKey, { sub: USER_A_ID, aud: 'authenticated', role: 'authenticated', email: 'kael@riftide.gg', is_anonymous: false, iat: now + 5, exp: now + 3605 });
        const tokA2 = await exchangeToken(gwOrigin, jwtA2, 'kael');
        const simARejoin = await loadCitadelSim();
        let raidRejoin: { localActor: number; floor: string } | null = null;
        clientARejoin = new OnlineClient(simARejoin, {
          onLobbyChange: () => {},
          onRaidReady: (info) => { raidRejoin = info; },
          onRaidDropped: () => {},
          onRaidResult: () => {},
        });
        clientARejoin.connectLobby(lobbyUrl, 'kael', '', tokA2);
        await waitFor(() => raidRejoin !== null, 8000, () => {
          if (clientARejoin!.isInRaid()) clientARejoin!.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
          clientB!.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
        });
        expect(raidRejoin!.localActor).toBe(raidInfoA!.localActor);
        let rejoinNet = clientARejoin.stepRaidTick({ moveX: 0, moveZ: 0.3, aimYaw: 0, cmdMask: 0 });
        await waitFor(() => (rejoinNet?.confirmedTick ?? 0) >= preDisconnectTick + 10, 6000, () => {
          rejoinNet = clientARejoin!.stepRaidTick({ moveX: 0.2, moveZ: 0, aimYaw: 0, cmdMask: 0 });
          clientB!.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
        });
        expect(rejoinNet!.mismatches).toBe(0);
      } finally {
        clientA?.disconnectAll();
        clientB?.disconnectAll();
        clientARejoin?.disconnectAll();
        await closeServer(gwServer);
        await stopProc(lobbyProc);
        await closeServer(mockSb);
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    35_000
  );
});

describe('SPEC-0021 AC-28: online goals use the lobby save', () => {
  const catalog = loadCatalog();

  function connected(local: LocalMetaBackend, saveJson: OnlineLobbyState['saveJson']) {
    const state: OnlineLobbyState = {
      status: 'connected', serverUrl: '', you: 'kael', squad: [], fill: false, invites: [], online: [], friends: [],
      friendRequestsIn: [], friendRequestsOut: [], queueSquads: 0, queueSecondsLeft: 0, lastError: '', lastResultSummary: '',
      saveRev: 1, saveJson, marketJson: null, raidPort: 0, raidTicket: '', raidFloor: '', rejoining: false,
    };
    const ops: unknown[] = [];
    const backend = new HybridMetaBackend(local, {
      getState: () => state,
      sendAccountOp(op: string, args: unknown) { ops.push({ op, args }); return true; },
    } as unknown as OnlineClient);
    return { backend, state, ops };
  }

  it('keeps server slots and separates paid, pending and locked goals after a save refresh', () => {
    const contracts = {
      day: 1234, rerolled: 1233,
      daily: [{ i: 8, n: 1, paid: false }, { i: 5, n: 2, paid: true }, { i: 0, n: 6, paid: false }],
      weekly: [{ i: 2, n: 3, paid: false }],
      tasks: { garran_flint: { step: 1, n: 4 }, seren_vey: { step: 4, n: 0 } },
    };
    const { backend, state, ops } = connected(new LocalMetaBackend(catalog, createMemoryStorage()), { contracts });
    const snap = backend.getSnapshot();
    expect(snap.contracts.map(c => [c.def.id, c.slot, c.progress, c.completed, c.claimed])).toEqual([
      ['extract_2', 0, 1, false, false], ['seams_2', 1, 2, true, true],
      ['grunts_6', 2, 6, true, false], ['players_5', 0, 3, false, false],
    ]);
    expect(snap.tasks.garran_flint.map(t => [t.progress, t.unlocked, t.accepted, t.completed, t.claimed])).toEqual([
      [10, true, true, true, true], [4, true, true, true, false],
      [0, false, false, false, false], [0, false, false, false, false],
    ]);
    expect(snap.tasks.seren_vey.every(task => task.claimed)).toBe(true);
    expect(snap.tasks.hob_tallow).toBeUndefined();
    expect(snap.rerollUsedToday).toBe(false);
    expect(backend.rerollDailyContract(snap.contracts[0].slot).ok).toBe(true);
    expect(ops).toEqual([{ op: 'reroll', args: { slot: 0 } }]);
    backend.onOnlineLobbyUpdate({ ...state, saveRev: 2, saveJson: { contracts: {
      ...contracts, rerolled: 1234, tasks: { garran_flint: { step: 2, n: 1 } },
    } } });
    const refreshed = backend.getSnapshot();
    expect(refreshed.rerollUsedToday).toBe(true);
    expect(refreshed.tasks.garran_flint[1].claimed).toBe(true);
    expect(refreshed.tasks.garran_flint[2]).toMatchObject({ progress: 1, accepted: true, completed: false });
  });

  it('keeps offline rewards intact while online data is absent or malformed', () => {
    const storage = createMemoryStorage();
    const local = new LocalMetaBackend(catalog, storage);
    expect(local.rerollDailyContract(0).ok).toBe(true);
    local.settleRaid({
      outcome: 'extracted', classId: 'player', mapId: 'sunken_vault', elapsedSec: 240, kills: 20, playerKills: 1,
      monsterKillsByKind: { grunt: 10, grunt_elite: 2, wretch: 4, lamplighter: 2, remnant_bulwark: 1 },
      seamsTorn: 2, damageDealt: 100, bagAfter: [{ id: 'marrow_shard', count: 1, fir: true }], wornAfter: {}, haulValue: 60,
    });
    const id = local.getSnapshot().contracts.find(c => c.completed && c.def.cadence === 'daily')!.def.id;
    const before = storage.getItem('riftide_meta_save_v1');
    const { backend, state, ops } = connected(local, null);
    expect(backend.getSnapshot()).toMatchObject({ contracts: [], rerollUsedToday: false });
    expect(backend.getSnapshot().tasks).toEqual({});
    backend.onOnlineLobbyUpdate({ ...state, status: 'reconnecting_raid', saveJson: { contracts: {
      daily: [null, { i: 999, n: 1, paid: true }, { i: 0, n: 1, paid: false }],
      weekly: [{ i: 0, n: -1, paid: false }], tasks: { garran_flint: { step: 99, n: 1 } },
    } } });
    const snap = backend.getSnapshot();
    expect(snap.tasks).toEqual({});
    expect(snap.contracts.map(c => [c.def.id, c.slot])).toEqual([['grunts_6', 2]]);
    expect(backend.acceptContract(id).ok).toBe(false);
    expect(backend.claimContract(id).ok).toBe(false);
    expect(backend.acceptVendorTask('garran_1').ok).toBe(false);
    expect(backend.claimVendorTask('garran_1').ok).toBe(false);
    expect(ops).toEqual([]);
    expect(storage.getItem('riftide_meta_save_v1')).toBe(before);
    backend.onOnlineLobbyUpdate({ ...state, status: 'disconnected' });
    expect(backend.getSnapshot().rerollUsedToday).toBe(true);
    expect(backend.claimContract(id).ok).toBe(true);
    expect(backend.claimVendorTask('garran_1').ok).toBe(true);
  });
});
