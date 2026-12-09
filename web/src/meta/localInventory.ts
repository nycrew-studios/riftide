import { canEquipInSlot, currentUtcDay, currentUtcWeek, stashCapacityFor } from './rules';
import type { PersistedMetaBlob } from './localSettlement';
import { createDefaultSettings } from './settingsStore';
import { DEFAULT_EQUIPPED_SKINS, DEFAULT_UNLOCKED_SKINS } from './skinsCatalog';
import {
  WORN_SLOT_ORDER,
  type MarketListing,
  type MetaActionResult,
  type MetaCatalog,
  type MetaItemInstance,
  type ServerClassId,
  type WornSlotName,
} from './types';

const KIND_SORT_ORDER: Record<string, number> = {
  weapon: 0,
  armour: 1,
  potion: 2,
  valuable: 3,
  key: 4,
};

export function parseLoc(loc: string): { place: 'stash' | 'bag' | 'worn'; index?: number; slot?: WornSlotName } | null {
  const [place, rest] = loc.split(':');
  if (place === 'stash' || place === 'bag') {
    const idx = Number(rest);
    if (!Number.isInteger(idx) || idx < 0) return null;
    return { place, index: idx };
  }
  if (place === 'worn' && WORN_SLOT_ORDER.includes(rest as WornSlotName)) {
    return { place: 'worn', slot: rest as WornSlotName };
  }
  return null;
}

export function defaultSkillBarFor(catalog: MetaCatalog, classId: ServerClassId, learned: string[]): [string, string, string] {
  const tree = catalog.skillTrees[classId];
  const learnedActives = tree.nodes.filter((n) => n.type === 'active' && learned.includes(n.id)).map((n) => n.id);
  const fallbackActives = tree.nodes.filter((n) => n.type === 'active').map((n) => n.id);
  const pick = (i: number) => learnedActives[i] ?? fallbackActives[i] ?? '';
  return [pick(0), pick(1), pick(2)];
}

export function buildInitialLocalBlob(catalog: MetaCatalog, savedCallsign: string): PersistedMetaBlob {
  const bag: Array<MetaItemInstance | null> = Array.from({ length: catalog.bagSlots }, () => null);
  const stash: Array<MetaItemInstance | null> = Array.from({ length: catalog.stash.maxSlots }, () => null);
  const worn: Partial<Record<WornSlotName, MetaItemInstance | null>> = {};

  worn.weapon = { id: 'charter_longsword', count: 1, uid: 1 };
  worn.head = { id: 'pot_helm', count: 1, dur: [100, 100], uid: 2 };
  worn.body = { id: 'scale_hauberk', count: 1, dur: [100, 100], uid: 3 };
  bag[1] = { id: 'healing_potion', count: 2, uid: 4 };

  const starterStash: MetaItemInstance[] = [
    { id: 'healing_potion', count: 5, uid: 10 },
    { id: 'arming_sword', count: 1, dur: [80, 100], uid: 11 },
    { id: 'charter_cuirass', count: 1, dur: [90, 100], uid: 12 },
    { id: 'delvers_shortbow', count: 1, dur: [100, 100], uid: 13 },
    { id: 'lampwood_staff', count: 1, dur: [100, 100], uid: 14 },
    { id: 'marrow_shard', count: 4, fir: true, uid: 15 },
    { id: 'silver_chalice', count: 2, fir: true, uid: 16 },
    { id: 'gilded_seal', count: 1, fir: true, uid: 17 },
    { id: 'hale_pendant_t2', count: 1, fir: true, uid: 18 },
    { id: 'hale_band_t2', count: 1, fir: true, uid: 19 },
  ];
  starterStash.forEach((it, idx) => {
    if (catalog.items.has(it.id)) stash[idx] = it;
  });

  const swTree = catalog.skillTrees.sword;
  const starterLearned = swTree.nodes.filter((n) => n.row === 0 && n.type === 'active').slice(0, 1).map((n) => n.id);
  const skillBar = defaultSkillBarFor(catalog, 'sword', starterLearned);

  const spent: Record<string, number> = {};
  const rep: Record<string, number> = {};
  for (const m of catalog.merchants) {
    spent[m.id] = 0;
    rep[m.id] = 0;
  }

  const now = Date.now();
  const rawListings: MarketListing[] = [
    { id: 101, seller: 'vael_iron', itemId: 'foundry_blade', count: 1, unitPrice: 520, dur: [100, 100], createdAtMs: now - 3600_000, expiresAtMs: now + 20 * 3600_000, isMine: false },
    { id: 102, seller: 'kael_thorn', itemId: 'verdant_warbow', count: 1, unitPrice: 480, dur: [95, 100], createdAtMs: now - 7200_000, expiresAtMs: now + 18 * 3600_000, isMine: false },
    { id: 103, seller: 'lyra_ash', itemId: 'amethyst_rod', count: 1, unitPrice: 460, dur: [100, 100], createdAtMs: now - 5400_000, expiresAtMs: now + 19 * 3600_000, isMine: false },
    { id: 104, seller: 'bram_salt', itemId: 'healing_potion', count: 5, unitPrice: 30, createdAtMs: now - 1800_000, expiresAtMs: now + 22 * 3600_000, isMine: false },
    { id: 105, seller: 'corin_deep', itemId: 'silver_chalice', count: 3, unitPrice: 135, createdAtMs: now - 1200_000, expiresAtMs: now + 23 * 3600_000, isMine: false },
    { id: 106, seller: 'vael_iron', itemId: 'iron_barbute', count: 1, unitPrice: 375, dur: [100, 100], createdAtMs: now - 2400_000, expiresAtMs: now + 21 * 3600_000, isMine: false },
    { id: 107, seller: 'lyra_ash', itemId: 'hale_pendant_t3', count: 1, unitPrice: 420, createdAtMs: now - 900_000, expiresAtMs: now + 23 * 3600_000, isMine: false },
  ];

  return {
    save: {
      callsign: savedCallsign,
      classId: 'sword',
      gold: Math.max(catalog.startingGold, 650),
      xp: 0,
      level: 1,
      skillPoints: 2,
      skills: starterLearned,
      skillBar,
      worn,
      bag,
      stash,
      stashUpgrades: 0,
      spent,
      rep,
      equippedSkins: { ...DEFAULT_EQUIPPED_SKINS },
      unlockedSkins: [...DEFAULT_UNLOCKED_SKINS],
      rev: 1,
    },
    activeMap: 'citadel_grounds',
    fillSquad: true,
    botConfig: { allyCount: 1, rivalCount: 2, difficulty: 'normal' },
    friends: [],
    friendRequestsIn: [],
    friendRequestsOut: [],
    dailyKey: currentUtcDay(),
    weeklyKey: currentUtcWeek(),
    rerollUsedDay: -1,
    dailyOverrideIds: {},
    contractState: {},
    taskState: {},
    marketListings: rawListings.filter((l) => catalog.items.has(l.itemId)),
    marketMailbox: [],
    marketNextId: 200,
    marketSandboxUnlocked: false,
    settings: createDefaultSettings(),
    nextUid: 1000,
  };
}

export interface LocalInvContext {
  catalog: MetaCatalog;
  state: PersistedMetaBlob;
  allocUid: () => number;
  makeItem: (id: string, count?: number, fir?: boolean) => MetaItemInstance;
  ok: (msg?: string) => MetaActionResult;
  fail: (err: string) => MetaActionResult;
}

export function getSlotItem(ctx: LocalInvContext, loc: string): MetaItemInstance | null | undefined {
  const parsed = parseLoc(loc);
  if (!parsed) return undefined;
  if (parsed.place === 'stash') {
    const cap = stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades);
    if (parsed.index! >= cap) return undefined;
    return ctx.state.save.stash[parsed.index!] ?? null;
  }
  if (parsed.place === 'bag') {
    if (parsed.index! >= ctx.catalog.bagSlots) return undefined;
    return ctx.state.save.bag[parsed.index!] ?? null;
  }
  return ctx.state.save.worn[parsed.slot!] ?? null;
}

export function setSlotItem(ctx: LocalInvContext, loc: string, val: MetaItemInstance | null): void {
  const parsed = parseLoc(loc);
  if (!parsed) return;
  if (parsed.place === 'stash') ctx.state.save.stash[parsed.index!] = val;
  else if (parsed.place === 'bag') ctx.state.save.bag[parsed.index!] = val;
  else ctx.state.save.worn[parsed.slot!] = val;
}

export function firstFreeStashSlot(ctx: LocalInvContext): number {
  const cap = stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades);
  for (let i = 0; i < cap; i++) {
    if (!ctx.state.save.stash[i]) return i;
  }
  return -1;
}

export function firstFreeBagSlot(ctx: LocalInvContext, skipSafe = true): number {
  const start = skipSafe ? 1 : 0;
  for (let i = start; i < ctx.catalog.bagSlots; i++) {
    if (!ctx.state.save.bag[i]) return i;
  }
  if (skipSafe && !ctx.state.save.bag[0]) return 0;
  return -1;
}

export function addItemToLocalStash(ctx: LocalInvContext, item: MetaItemInstance): boolean {
  const def = ctx.catalog.items.get(item.id);
  const maxStack = def?.stack ?? 1;
  let remaining = item.count;
  const cap = stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades);
  if (maxStack > 1) {
    for (let i = 0; i < cap && remaining > 0; i++) {
      const cur = ctx.state.save.stash[i];
      if (cur && cur.id === item.id && Boolean(cur.fir) === Boolean(item.fir) && cur.count < maxStack) {
        const add = Math.min(remaining, maxStack - cur.count);
        cur.count += add;
        remaining -= add;
      }
    }
  }
  while (remaining > 0) {
    const free = firstFreeStashSlot(ctx);
    if (free < 0) return false;
    const take = Math.min(remaining, maxStack);
    ctx.state.save.stash[free] = { ...item, count: take, uid: ctx.allocUid() };
    remaining -= take;
  }
  return true;
}

export function localMoveSlot(ctx: LocalInvContext, fromLoc: string, toLoc: string): MetaActionResult {
  if (fromLoc === toLoc) return { ok: true };
  const fromParsed = parseLoc(fromLoc);
  const toParsed = parseLoc(toLoc);
  if (!fromParsed || !toParsed) return ctx.fail('Invalid inventory slot.');

  const src = getSlotItem(ctx, fromLoc);
  const dst = getSlotItem(ctx, toLoc);
  if (src === undefined || dst === undefined) return ctx.fail('Slot out of range.');
  if (!src) return ctx.fail('Nothing to move.');

  if (toParsed.place === 'bag' && toParsed.index === 0) {
    const def = ctx.catalog.items.get(src.id);
    if (def && def.kind !== 'valuable' && def.kind !== 'key') {
      return ctx.fail('Safe Pocket (Slot 0) only accepts valuables and keys.');
    }
  }
  if (fromParsed.place === 'bag' && fromParsed.index === 0 && dst) {
    const def = ctx.catalog.items.get(dst.id);
    if (def && def.kind !== 'valuable' && def.kind !== 'key') {
      return ctx.fail('Safe Pocket (Slot 0) only accepts valuables and keys.');
    }
  }
  if (toParsed.place === 'worn') {
    const chk = canEquipInSlot(ctx.catalog, src.id, toParsed.slot!, ctx.state.save.classId);
    if (!chk.ok) return ctx.fail(chk.reason ?? 'Cannot equip in that slot.');
  }
  if (fromParsed.place === 'worn' && dst) {
    const chk = canEquipInSlot(ctx.catalog, dst.id, fromParsed.slot!, ctx.state.save.classId);
    if (!chk.ok) return ctx.fail(chk.reason ?? 'Cannot swap into worn slot.');
  }

  if (dst && dst.id === src.id && toParsed.place !== 'worn' && fromParsed.place !== 'worn') {
    const maxStack = ctx.catalog.items.get(src.id)?.stack ?? 1;
    if (maxStack > 1 && dst.count < maxStack) {
      const take = Math.min(src.count, maxStack - dst.count);
      dst.count += take;
      if (!src.fir || !dst.fir) dst.fir = undefined;
      src.count -= take;
      if (src.count <= 0) setSlotItem(ctx, fromLoc, null);
      return ctx.ok('Merged stacks.');
    }
  }

  setSlotItem(ctx, toLoc, src);
  setSlotItem(ctx, fromLoc, dst);
  return ctx.ok();
}

export function localSplitOrPutSlot(ctx: LocalInvContext, fromLoc: string, toLoc: string, count: number): MetaActionResult {
  const src = getSlotItem(ctx, fromLoc);
  if (!src) return ctx.fail('Empty source slot.');
  const moveCount = count <= 0 || count >= src.count ? src.count : count;
  if (moveCount === src.count) return localMoveSlot(ctx, fromLoc, toLoc);

  const toParsed = parseLoc(toLoc);
  if (!toParsed || toParsed.place === 'worn') return ctx.fail('Cannot split into a worn slot.');
  if (toParsed.place === 'bag' && toParsed.index === 0) {
    const def = ctx.catalog.items.get(src.id);
    if (def && def.kind !== 'valuable' && def.kind !== 'key') {
      return ctx.fail('Safe Pocket (Slot 0) only accepts valuables and keys.');
    }
  }

  const dst = getSlotItem(ctx, toLoc);
  if (dst === undefined) return ctx.fail('Target slot out of range.');
  const maxStack = ctx.catalog.items.get(src.id)?.stack ?? 1;
  if (!dst) {
    src.count -= moveCount;
    setSlotItem(ctx, toLoc, { ...src, count: moveCount, uid: ctx.allocUid() });
    return ctx.ok(`Split ×${moveCount}.`);
  }
  if (dst.id === src.id && maxStack > 1 && dst.count < maxStack) {
    const take = Math.min(moveCount, maxStack - dst.count);
    dst.count += take;
    src.count -= take;
    if (!src.fir || !dst.fir) dst.fir = undefined;
    if (src.count <= 0) setSlotItem(ctx, fromLoc, null);
    return ctx.ok(`Merged ×${take}.`);
  }
  return ctx.fail('Target slot is occupied.');
}

export function localQuickMove(ctx: LocalInvContext, loc: string): MetaActionResult {
  const parsed = parseLoc(loc);
  const src = getSlotItem(ctx, loc);
  if (!parsed || !src) return ctx.fail('Nothing to quick-move.');
  const def = ctx.catalog.items.get(src.id);

  if (parsed.place === 'stash') {
    if (def && def.slot !== 'none' && def.slot !== 'utility') {
      const candidates: WornSlotName[] = def.slot === 'ring' ? ['ring', 'ring_2'] : [def.slot as WornSlotName];
      for (const ws of candidates) {
        if (WORN_SLOT_ORDER.includes(ws) && canEquipInSlot(ctx.catalog, src.id, ws, ctx.state.save.classId).ok) {
          if (!ctx.state.save.worn[ws]) return localMoveSlot(ctx, loc, `worn:${ws}`);
        }
      }
      const firstValid = candidates.find(
        (ws) => WORN_SLOT_ORDER.includes(ws) && canEquipInSlot(ctx.catalog, src.id, ws, ctx.state.save.classId).ok
      );
      if (firstValid) return localMoveSlot(ctx, loc, `worn:${firstValid}`);
    }
    if (def && (def.kind === 'valuable' || def.kind === 'key') && !ctx.state.save.bag[0]) {
      return localMoveSlot(ctx, loc, 'bag:0');
    }
    const freeBag = firstFreeBagSlot(ctx, true);
    if (freeBag < 0) return ctx.fail('Pack is full.');
    return localMoveSlot(ctx, loc, `bag:${freeBag}`);
  }

  const freeStash = firstFreeStashSlot(ctx);
  if (freeStash < 0) return ctx.fail('Stash is full.');
  return localMoveSlot(ctx, loc, `stash:${freeStash}`);
}

export function localSortContainer(ctx: LocalInvContext, container: 'stash' | 'bag'): MetaActionResult {
  const arr = container === 'stash' ? ctx.state.save.stash : ctx.state.save.bag;
  const cap = container === 'stash' ? stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades) : ctx.catalog.bagSlots;
  const startIdx = container === 'bag' ? 1 : 0;
  const items: MetaItemInstance[] = [];
  for (let i = startIdx; i < cap; i++) {
    if (arr[i]) {
      items.push(arr[i]!);
      arr[i] = null;
    }
  }
  items.sort((a, b) => {
    const da = ctx.catalog.items.get(a.id);
    const db = ctx.catalog.items.get(b.id);
    const ka = KIND_SORT_ORDER[da?.kind ?? ''] ?? 9;
    const kb = KIND_SORT_ORDER[db?.kind ?? ''] ?? 9;
    if (ka !== kb) return ka - kb;
    const ta = da?.tier ?? 0;
    const tb = db?.tier ?? 0;
    if (ta !== tb) return tb - ta;
    return a.id.localeCompare(b.id);
  });
  for (let i = 0; i < items.length; i++) arr[startIdx + i] = items[i];
  return ctx.ok(`Sorted ${container}.`);
}

export function localTakeFreeKit(ctx: LocalInvContext): MetaActionResult {
  if (ctx.state.save.worn.weapon) return ctx.fail('You already have a weapon equipped.');
  const cls = ctx.catalog.classes[ctx.state.save.classId];
  for (const itemId of cls.startingKit) {
    const def = ctx.catalog.items.get(itemId);
    if (!def) continue;
    const slot = def.slot as WornSlotName;
    if (WORN_SLOT_ORDER.includes(slot) && !ctx.state.save.worn[slot]) {
      ctx.state.save.worn[slot] = ctx.makeItem(itemId, 1, false);
    }
  }
  return ctx.ok(`Equipped free ${cls.label} starter kit.`);
}

export function localUpgradeStash(ctx: LocalInvContext): MetaActionResult {
  const nextIdx = ctx.state.save.stashUpgrades;
  const up = ctx.catalog.stash.upgrades[nextIdx];
  if (!up) return ctx.fail('Stash is already at maximum size.');
  if (ctx.state.save.gold < up.gold) return ctx.fail(`Need ${up.gold}g (you have ${ctx.state.save.gold}g).`);
  const cap = stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades);
  for (const req of up.items) {
    let have = 0;
    for (let i = 0; i < cap; i++) {
      const it = ctx.state.save.stash[i];
      if (it && it.id === req.id) have += it.count;
    }
    if (have < req.count) {
      const name = ctx.catalog.items.get(req.id)?.name ?? req.id;
      return ctx.fail(`Need ${req.count}× ${name} in Stash (have ${have}).`);
    }
  }
  ctx.state.save.gold -= up.gold;
  for (const req of up.items) {
    let need = req.count;
    for (let i = 0; i < cap && need > 0; i++) {
      const it = ctx.state.save.stash[i];
      if (it && it.id === req.id) {
        const take = Math.min(need, it.count);
        it.count -= take;
        need -= take;
        if (it.count <= 0) ctx.state.save.stash[i] = null;
      }
    }
  }
  ctx.state.save.stashUpgrades += 1;
  const newCap = stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades);
  return ctx.ok(`Stash expanded to ${newCap} slots (+${up.rows} rows)!`);
}
