/**
 * Authoritative Supabase PostgREST/RPC persistence store & background sync loop.
 * Zero external dependencies — uses Node 22 built-in crypto, fs, path, and fetch.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CANONICAL_CLASS_IDS,
  CANONICAL_WORN_SLOT_NAMES,
  DURABILITY_RULES,
  applyHeroSwitchBackpackDeposit,
  canListItemOnMarket,
  isSafePocketAllowedKind,
  isValidItemLocation,
  resolveSharedItemExtractedFlag,
} from './phase1-contract.mjs';
import { buildSupabaseServiceHeaders } from './supabase-jwt.mjs';

const CALLSIGN_RE = /^[a-z0-9_-]{3,16}$/;
const DEFAULT_SYNC_INTERVAL_MS = 3000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_SKINS = Object.freeze({ sword: 'sword:iron_vow', archer: 'archer:ashen_bow', wizard: 'wizard:amber_staff' });
const WORN_KEYS = CANONICAL_WORN_SLOT_NAMES;
const GEAR_DEF_RE = /(^|_)(sword|greatsword|arming_sword|bow|longbow|recurve_bow|staff|oak_staff|spear|daggers|dagger|buckler|shield|helm|hood|hat|cuirass|coat|robe|linen_tunic|tunic|gauntlets|gloves|greaves|boots|armor|cloak)($|_)/i;

const writeJsonAtomic = (filePath, data) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
};
const normalizeCallsign = (raw) => (typeof raw === 'string' ? raw.trim().toLowerCase() : '');
const makeCodedError = (message, code) => Object.assign(new Error(message), { code });
const clampInt = (val, min, max, fallback) => {
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
};
const normalizeClassId = (raw) => {
  const c = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (c === 'player' || c === 'sword' || c === 'swordmaster') return 'sword';
  if (c === 'z_archer' || c === 'archer' || c === 'ranger') return 'archer';
  if (c === 'wizard' || c === 'mage') return 'wizard';
  return 'sword';
};
const toUuid = (rawUid, seedPrefix) => {
  if (typeof rawUid === 'string' && UUID_RE.test(rawUid.trim())) return rawUid.trim().toLowerCase();
  const key = rawUid !== undefined && rawUid !== null && rawUid !== 0 ? `${seedPrefix}:${String(rawUid)}` : crypto.randomUUID();
  const h = crypto.createHash('md5').update(key).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const stripSingleCount = (it) => {
  if (!it || typeof it !== 'object' || Array.isArray(it)) return it;
  if (typeof it.count === 'number' && it.count <= 1) {
    const { count: _omit, ...rest } = it;
    return rest;
  }
  return it;
};
const sanitizeSaveForDisk = (snap) => {
  if (!snap || typeof snap !== 'object') return snap;
  const out = structuredClone(snap);
  if (Array.isArray(out.stash)) out.stash = out.stash.map(stripSingleCount);
  if (out.kit && typeof out.kit === 'object') {
    if (Array.isArray(out.kit.bag)) out.kit.bag = out.kit.bag.map(stripSingleCount);
    if (out.kit.worn && typeof out.kit.worn === 'object') {
      for (const k of Object.keys(out.kit.worn)) out.kit.worn[k] = stripSingleCount(out.kit.worn[k]);
    }
  }
  if (out.classes && typeof out.classes === 'object') {
    for (const c of Object.values(out.classes)) {
      if (c && typeof c === 'object' && c.worn && typeof c.worn === 'object') {
        for (const k of Object.keys(c.worn)) c.worn[k] = stripSingleCount(c.worn[k]);
      }
      if (c && typeof c === 'object' && Array.isArray(c.bag)) {
        c.bag = c.bag.map(stripSingleCount);
      }
    }
  }
  return out;
};
const inferItemKind = (raw, slotName) => {
  const explicit = typeof raw?.item_kind === 'string' ? raw.item_kind : typeof raw?.kind === 'string' ? raw.kind : '';
  if (explicit) return explicit.trim().toLowerCase();
  if (slotName === 'weapon') return 'weapon';
  if (slotName && ['head', 'body', 'hands', 'feet'].includes(slotName)) return 'armor';
  if (slotName && slotName.startsWith('utility_')) return 'consumable';
  const defId = String(raw?.def_id ?? raw?.defId ?? raw?.id ?? '');
  return GEAR_DEF_RE.test(defId) ? (/sword|bow|staff|spear|dagger/i.test(defId) ? 'weapon' : 'armor') : 'misc';
};
const normalizeItemRecord = (raw, opts) => {
  if (!raw || typeof raw !== 'object') return null;
  const defId = String(raw.def_id ?? raw.defId ?? raw.id ?? '').trim();
  if (!defId) return null;
  const itemKind = inferItemKind(raw, opts.slotName);
  let location = isValidItemLocation(raw.location) ? raw.location : opts.location;
  if (location === 'safe_pocket' && !isSafePocketAllowedKind(itemKind)) location = 'stash';
  const rarity = clampInt(raw.rarity, 1, 5, 1);
  const maxLives = clampInt(raw.max_lives ?? raw.durability_max ?? raw.dur?.[1], 3, 4, rarity >= 4 ? DURABILITY_RULES.MAX_LIVES : DURABILITY_RULES.MIN_LIVES);
  return {
    uid: toUuid(raw.uid ?? raw.id_uid, `${opts.ownerSeed}:${defId}:${location}:${opts.slotIndex}`),
    location, class_id: location === 'class_worn' || location === 'class_bag' ? normalizeClassId(raw.class_id ?? opts.classId) : null,
    slot_index: clampInt(raw.slot_index ?? opts.slotIndex, 0, 1024, opts.slotIndex), def_id: defId, rarity,
    lives_remaining: clampInt(raw.lives_remaining ?? raw.durability_now ?? raw.dur?.[0], 0, maxLives, maxLives),
    max_lives: maxLives, extracted: Boolean(raw.extracted ?? raw.fir ?? false),
    perks: Array.isArray(raw.perks) ? raw.perks.map(Number).filter((p) => Number.isInteger(p) && p >= 0) : [],
    mythic_passive_id: raw.mythic_passive_id == null ? null : clampInt(raw.mythic_passive_id, 0, 99, null), item_kind: itemKind,
  };
};

/**
 * Normalize a raw save snapshot (C++ FileSaveStore or MetaSaveState) to canonical GDD v1.1 §10.2 shape.
 */
export function normalizeSaveForPostgres(saveObj) {
  const src = saveObj && typeof saveObj === 'object' ? saveObj : {};
  const activeClassId = normalizeClassId(src.active_class_id ?? src.activeClassId ?? src.class);
  const rawS = src.hideout_stations ?? src.hideoutStations ?? {};
  const hideoutStations = {
    vault: clampInt(rawS.vault, 1, 3, 1), ward_shrine: clampInt(rawS.ward_shrine, 1, 3, 1),
    armory_bench: clampInt(rawS.armory_bench, 1, 3, 1), trade_post: clampInt(rawS.trade_post, 1, 3, 1),
    apothecary: clampInt(rawS.apothecary, 1, 3, 1), scout_roost: clampInt(rawS.scout_roost, 1, 3, 1),
  };
  const safePocketSlots = clampInt(src.safe_pocket_slots ?? src.safePocketSlots, 1, 3, hideoutStations.ward_shrine);
  const stashSlots = clampInt(src.stash_slots ?? src.stashSlots, 80, 300, Math.min(300, 80 + (hideoutStations.vault - 1) * 40));
  const ownerSeed = String(src.name || 'raider');
  const unlockedSkins = Array.from(new Set([...(Array.isArray(src.unlocked_skins ?? src.unlockedSkins) ? (src.unlocked_skins ?? src.unlockedSkins).map(String) : []), ...Object.values(DEFAULT_SKINS)].filter(Boolean)));

  const rawClasses = src.classes && typeof src.classes === 'object' ? src.classes : {};
  const classes = {};
  for (const cid of CANONICAL_CLASS_IDS) {
    const rawCls = rawClasses[cid] && typeof rawClasses[cid] === 'object' ? rawClasses[cid] : {};
    const clsXp = Math.max(0, Math.floor(Number(rawCls.xp ?? 0) || 0));
    const srcXp = cid === activeClassId ? Math.max(0, Math.floor(Number(src.xp ?? 0) || 0)) : 0;
    const xp = Math.max(clsXp, srcXp);
    const clsLv = clampInt(rawCls.level, 1, 20, 1);
    const srcLv = cid === activeClassId ? clampInt(src.level, 1, 20, Math.min(20, 1 + Math.floor(xp / 100))) : 1;
    const escrowRaw = rawCls.escrow_raid_id ?? (cid === activeClassId ? src.escrow?.raid_id : null);
    classes[cid] = {
      level: Math.max(clsLv, srcLv, Math.min(20, 1 + Math.floor(xp / 100))),
      xp,
      mastery_xp: Math.max(xp, Math.floor(Number(rawCls.mastery_xp ?? rawCls.masteryXp ?? xp) || 0)),
      skin_id: typeof rawCls.skin_id === 'string' && rawCls.skin_id.trim() ? rawCls.skin_id : DEFAULT_SKINS[cid],
      escrow_raid_id: typeof escrowRaw === 'string' && UUID_RE.test(escrowRaw) ? escrowRaw : null,
    };
  }

  let items = [];
  if (Array.isArray(src.items)) {
    items = src.items.map((row, idx) => normalizeItemRecord(row, { location: 'stash', slotIndex: idx, ownerSeed })).filter(Boolean);
  } else {
    const pushItem = (raw, opts) => { const n = normalizeItemRecord(raw, opts); if (n) items.push(n); };
    (Array.isArray(src.stash) ? src.stash : []).forEach((it, idx) => pushItem(it, { location: 'stash', slotIndex: idx, ownerSeed: `${ownerSeed}:stash` }));
    const pushKit = (kit, classId) => {
      if (!kit || typeof kit !== 'object') return;
      const worn = kit.worn && typeof kit.worn === 'object' ? kit.worn : {};
      WORN_KEYS.forEach((slotName, idx) => {
        if (worn[slotName]) pushItem(worn[slotName], { location: 'class_worn', classId, slotIndex: idx, slotName, ownerSeed: `${ownerSeed}:worn:${classId}` });
      });
      (Array.isArray(kit.bag) ? kit.bag : []).forEach((it, idx) => {
        if (!it) return;
        const isSafe = idx < safePocketSlots && isSafePocketAllowedKind(inferItemKind(it));
        pushItem(it, { location: isSafe ? 'safe_pocket' : 'class_bag', classId: isSafe ? null : classId, slotIndex: idx, ownerSeed: `${ownerSeed}:bag:${classId}` });
      });
    };
    pushKit(src.kit, activeClassId);
    for (const cid of CANONICAL_CLASS_IDS) {
      if (rawClasses[cid]?.worn || rawClasses[cid]?.bag) pushKit({ worn: rawClasses[cid].worn, bag: rawClasses[cid].bag }, cid);
    }
  }

  return {
    ...src,
    verified_raider: Boolean(src.verified_raider ?? src.verifiedRaider ?? false),
    gold: Math.max(0, Math.floor(Number(src.gold ?? 120) || 0)),
    stash_slots: stashSlots, safe_pocket_slots: safePocketSlots, hideout_stations: hideoutStations,
    quest_state: src.quest_state && typeof src.quest_state === 'object' ? src.quest_state : {},
    unlocked_skins: unlockedSkins, prestige_rank: Math.max(0, Math.floor(Number(src.prestige_rank ?? src.prestigeRank ?? 0) || 0)),
    active_class_id: activeClassId, season_id: typeof src.season_id === 'string' && src.season_id.trim() ? src.season_id.trim() : 's1_sunscar',
    classes, items,
  };
}

/** @param {{ supabaseUrl?: string, serviceRoleKey?: string, dataDir?: string, syncIntervalMs?: number }} [opts] */
export function createSupabaseStore(opts = {}) {
  const supabaseUrl = typeof opts.supabaseUrl === 'string' ? opts.supabaseUrl.trim().replace(/\/+$/, '') : '';
  const serviceRoleKey = typeof opts.serviceRoleKey === 'string' ? opts.serviceRoleKey.trim() : '';
  const dataDir = typeof opts.dataDir === 'string' && opts.dataDir.trim() ? path.resolve(opts.dataDir) : '';
  const syncIntervalMs = typeof opts.syncIntervalMs === 'number' && opts.syncIntervalMs > 0 ? opts.syncIntervalMs : DEFAULT_SYNC_INTERVAL_MS;
  const remoteEnabled = Boolean(supabaseUrl && serviceRoleKey);
  const bindingsPath = dataDir ? path.join(dataDir, 'state', 'account_bindings.json') : '';

  const callsignToUser = new Map();
  const userToCallsign = new Map();
  const syncedSaves = new Map();
  const syncedJournalLines = new Map();
  const syncedRaidLogs = new Map();
  let syncTimer = null;
  let syncInFlight = null;

  try {
    if (bindingsPath && fs.existsSync(bindingsPath)) {
      const raw = JSON.parse(fs.readFileSync(bindingsPath, 'utf8'));
      for (const [cs, uid] of Object.entries(raw?.bindings || raw || {})) {
        const cleanCs = normalizeCallsign(cs);
        if (CALLSIGN_RE.test(cleanCs) && typeof uid === 'string' && uid.trim()) {
          callsignToUser.set(cleanCs, uid);
          userToCallsign.set(uid, cleanCs);
        }
      }
    }
  } catch { /* ignore corrupt cache; Postgres remains authoritative */ }

  function setBinding(userId, callsign) {
    const prev = userToCallsign.get(userId);
    if (prev && prev !== callsign) callsignToUser.delete(prev);
    callsignToUser.set(callsign, userId);
    userToCallsign.set(userId, callsign);
    if (bindingsPath) writeJsonAtomic(bindingsPath, { version: 1, bindings: Object.fromEntries(callsignToUser.entries()) });
  }

  async function postgrest(pathname, body, extraHeaders = {}) {
    const res = await fetch(`${supabaseUrl}${pathname}`, {
      method: 'POST',
      headers: buildSupabaseServiceHeaders(serviceRoleKey, extraHeaders),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = { message: text }; } }
    return { ok: res.ok, status: res.status, data, text };
  }

  async function claimCallsign(userId, callsign, isAnonymous = false) {
    if (typeof userId !== 'string' || !userId.trim()) throw makeCodedError('userId is required', 'INVALID_USER');
    const cleanCallsign = normalizeCallsign(callsign);
    if (!CALLSIGN_RE.test(cleanCallsign)) throw makeCodedError('Invalid callsign', 'INVALID_CALLSIGN');
    const existingOwner = callsignToUser.get(cleanCallsign);
    if (existingOwner && existingOwner !== userId) throw makeCodedError(`Callsign "${cleanCallsign}" is already taken`, 'CALLSIGN_TAKEN');
    let resolvedCallsign = cleanCallsign;
    if (remoteEnabled) {
      const resp = await postgrest('/rest/v1/rpc/claim_callsign_for_user', {
        p_user_id: userId, p_callsign: cleanCallsign, p_is_anonymous: Boolean(isAnonymous),
      });
      if (!resp.ok) {
        const pgCode = resp.data?.code || '';
        const pgMsg = String(resp.data?.message || resp.text || '');
        if (resp.status === 409 || pgCode === '23505' || pgMsg.includes('callsign_taken')) {
          throw makeCodedError(`Callsign "${cleanCallsign}" is already taken`, 'CALLSIGN_TAKEN');
        }
        throw new Error(`claim_callsign_for_user failed (${resp.status}): ${pgMsg}`);
      }
      if (resp.data && typeof resp.data === 'object') {
        if (typeof resp.data.callsign === 'string' && CALLSIGN_RE.test(normalizeCallsign(resp.data.callsign))) {
          resolvedCallsign = normalizeCallsign(resp.data.callsign);
        }
        const snap = resp.data.save_snapshot;
        if (dataDir && snap && typeof snap === 'object' && !Array.isArray(snap) && typeof snap.rev === 'number' && snap.rev > 0) {
          const savePath = path.join(dataDir, 'saves', `${resolvedCallsign}.json`);
          if (!fs.existsSync(savePath)) writeJsonAtomic(savePath, sanitizeSaveForDisk(snap));
        }
      }
    }
    setBinding(userId, resolvedCallsign);
    return { userId, callsign: resolvedCallsign };
  }

  async function syncSaveFile(callsign, saveObj) {
    if (!remoteEnabled) return { skipped: true };
    const cleanCallsign = normalizeCallsign(callsign);
    const userId = CALLSIGN_RE.test(cleanCallsign) && saveObj && typeof saveObj === 'object' ? callsignToUser.get(cleanCallsign) : '';
    if (!userId) return { skipped: true };
    const resp = await postgrest('/rest/v1/rpc/sync_authoritative_save', {
      p_user_id: userId, p_callsign: cleanCallsign, p_save: normalizeSaveForPostgres(saveObj),
    });
    if (!resp.ok) throw new Error(`sync_authoritative_save failed (${resp.status}): ${resp.text}`);
    return { skipped: false, rev: resp.data };
  }

  async function callRpc(rpcPath, payload, guardFn = null) {
    if (guardFn) guardFn();
    if (!remoteEnabled) return { skipped: true };
    const resp = await postgrest(rpcPath, payload);
    if (!resp.ok) throw new Error(`${rpcPath} failed (${resp.status}): ${resp.text}`);
    return { skipped: false, data: resp.data };
  }

  async function syncJournalRow(rowObj, dedupeKey) {
    if (!remoteEnabled || !rowObj?.op || !rowObj?.name) return { skipped: true };
    const cleanCallsign = normalizeCallsign(rowObj.name);
    if (!cleanCallsign) return { skipped: true };
    const resp = await postgrest('/rest/v1/economy_ledger?on_conflict=dedupe_key', {
      occurred_at: typeof rowObj.t === 'number' && Number.isFinite(rowObj.t) ? new Date(rowObj.t).toISOString() : new Date().toISOString(),
      account_id: callsignToUser.get(cleanCallsign) || null, callsign: cleanCallsign,
      rev: typeof rowObj.rev === 'number' ? rowObj.rev : null, op: String(rowObj.op),
      rid: typeof rowObj.rid === 'number' ? rowObj.rid : null, raid_id: typeof rowObj.raid === 'number' ? rowObj.raid : null,
      gold_deltas: Array.isArray(rowObj.gold) ? rowObj.gold : [], item_deltas: Array.isArray(rowObj.items) ? rowObj.items : [],
      xp_delta: typeof rowObj.xp === 'number' ? rowObj.xp : 0, dedupe_key: dedupeKey || null,
    }, { Prefer: 'resolution=ignore-duplicates,return=minimal' });
    if (!resp.ok) throw new Error(`syncJournalRow failed (${resp.status}): ${resp.text}`);
    return { skipped: false };
  }

  async function syncRaidResult(raidId, headerObj, resultObj) {
    const idNum = Number(raidId);
    if (!remoteEnabled || !Number.isFinite(idNum) || idNum <= 0) return { skipped: true };
    const recordingUrl = typeof resultObj?.recording === 'string' && resultObj.recording ? resultObj.recording : null;
    const resp = await postgrest('/rest/v1/rpc/ingest_raid_result', {
      p_raid_id: idNum, p_header: headerObj || {}, p_result: resultObj || {}, p_recording_url: recordingUrl,
    });
    if (!resp.ok) throw new Error(`syncRaidResult failed (${resp.status}): ${resp.text}`);
    return { skipped: false };
  }

  function readCompleteLines(filePath) {
    const raw = fs.readFileSync(filePath, 'utf8');
    const lines = raw.split('\n');
    if (!raw.endsWith('\n') || lines[lines.length - 1] === '') lines.pop();
    return lines;
  }

  async function scanSaves() {
    const dir = path.join(dataDir, 'saves');
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith('.json')) continue;
      const cs = normalizeCallsign(ent.name.slice(0, -5));
      if (!CALLSIGN_RE.test(cs) || !callsignToUser.has(cs)) continue;
      const fullPath = path.join(dir, ent.name);
      let stat, saveObj;
      try { stat = fs.statSync(fullPath); } catch { continue; }
      const prev = syncedSaves.get(cs);
      if (prev && prev.mtimeMs === stat.mtimeMs) continue;
      try { saveObj = JSON.parse(fs.readFileSync(fullPath, 'utf8')); } catch { continue; }
      const rev = typeof saveObj?.rev === 'number' ? saveObj.rev : 0;
      if (prev && prev.rev >= rev && prev.mtimeMs === stat.mtimeMs) continue;
      await syncSaveFile(cs, saveObj);
      syncedSaves.set(cs, { mtimeMs: stat.mtimeMs, rev });
    }
  }

  async function scanJournals() {
    const dir = path.join(dataDir, 'journal');
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith('.jsonl')) continue;
      let lines;
      try { lines = readCompleteLines(path.join(dir, ent.name)); } catch { continue; }
      let cursor = syncedJournalLines.get(ent.name) ?? 0;
      for (let i = cursor; i < lines.length; i++) {
        if (!lines[i].trim()) { cursor = i + 1; continue; }
        let parsed;
        try { parsed = JSON.parse(lines[i]); } catch { break; }
        if (parsed?.op && parsed?.name) await syncJournalRow(parsed, `${ent.name}:${i}`);
        cursor = i + 1;
      }
      syncedJournalLines.set(ent.name, cursor);
    }
  }

  async function scanRaids() {
    const dir = path.join(dataDir, 'raids');
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const m = /^(\d+)\.jsonl$/.exec(ent.name);
      if (!ent.isFile() || !m) continue;
      let lines;
      try { lines = readCompleteLines(path.join(dir, ent.name)); } catch { continue; }
      const st = syncedRaidLogs.get(ent.name) || { header: null, nextLine: 0 };
      for (let i = st.nextLine; i < lines.length; i++) {
        if (!lines[i].trim()) { st.nextLine = i + 1; continue; }
        let parsed;
        try { parsed = JSON.parse(lines[i]); } catch { break; }
        if (parsed && (parsed.raid_log !== undefined || (parsed.raid_id !== undefined && !parsed.ev))) {
          st.header = parsed;
          await syncRaidResult(m[1], st.header, {});
        } else if (parsed && (parsed.ev === 'result' || parsed.ev === 'end')) {
          await syncRaidResult(m[1], st.header || { raid_id: m[1] }, parsed);
        }
        st.nextLine = i + 1;
      }
      syncedRaidLogs.set(ent.name, st);
    }
  }

  async function syncOnce() {
    if (syncInFlight) return syncInFlight;
    syncInFlight = (async () => {
      if (!remoteEnabled || !dataDir) return;
      for (const [label, fn] of [['save', scanSaves], ['journal', scanJournals], ['raid', scanRaids]]) {
        try { await fn(); } catch (err) { console.error(`[supabase-store] ${label} sync error:`, err?.message || err); }
      }
    })().finally(() => { syncInFlight = null; });
    return syncInFlight;
  }

  function startSyncLoop() {
    if (syncTimer || !remoteEnabled || !dataDir) return;
    syncTimer = setInterval(() => { void syncOnce(); }, syncIntervalMs);
    if (typeof syncTimer.unref === 'function') syncTimer.unref();
    void syncOnce();
  }
  function stopSyncLoop() { if (syncTimer) { clearInterval(syncTimer); syncTimer = null; } }

  return {
    claimCallsign, syncSaveFile, syncJournalRow, syncRaidResult, syncOnce, startSyncLoop, stopSyncLoop,
    switchActiveHero: (userId, targetClassId) =>
      callRpc('/rest/v1/rpc/switch_active_hero', { p_user_id: userId, p_target_class_id: normalizeClassId(targetClassId) }),
    marketListItem: (userId, itemUid, priceGold, guardOpts = null) =>
      callRpc('/rest/v1/rpc/market_list_item', { p_user_id: userId, p_item_uid: itemUid, p_price_gold: Math.floor(Number(priceGold)) }, () => {
        if (guardOpts) {
          const chk = canListItemOnMarket(guardOpts);
          if (!chk.ok) throw makeCodedError(chk.reason || 'Market listing refused', 'MARKET_REFUSED');
        }
      }),
    marketBuyListing: (buyerId, listingId) =>
      callRpc('/rest/v1/rpc/market_buy_listing', { p_buyer_id: buyerId, p_listing_id: Number(listingId) }),
    marketCancelListing: (userId, listingId) =>
      callRpc('/rest/v1/rpc/market_cancel_listing', { p_user_id: userId, p_listing_id: Number(listingId) }),
    marketClaimMailbox: (userId, mailboxId = null) =>
      callRpc('/rest/v1/rpc/market_claim_mailbox', { p_user_id: userId, p_mailbox_id: mailboxId }),
    normalizeSaveForPostgres, applyHeroSwitchBackpackDeposit, resolveSharedItemExtractedFlag,
    getUserIdForCallsign: (callsign) => callsignToUser.get(normalizeCallsign(callsign)) || null,
    getCallsignForUserId: (userId) => userToCallsign.get(userId) || null,
    isRemoteEnabled: () => remoteEnabled,
  };
}
