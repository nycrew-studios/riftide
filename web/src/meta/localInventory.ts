import {
  DEFAULT_HIDEOUT_STATIONS,
  WORN_SLOT_ORDER,
  type HeroClassProfile,
  type MarketListing,
  type MetaActionResult,
  type MetaCatalog,
  type MetaItemInstance,
  type ServerClassId,
  type WornSlotName,
} from './types';
import {
  canEquipInSlot,
  currentUtcDay,
  currentUtcWeek,
  isAllowedInSafePocket,
  itemLivesOf,
  stashCapacityFor,
} from './rules';
import type { PersistedMetaBlob } from './localSettlement';
import { createDefaultSettings } from './settingsStore';
import { DEFAULT_EQUIPPED_SKINS, DEFAULT_UNLOCKED_SKINS } from './skinsCatalog';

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

export function normalizeItemLives(inst: MetaItemInstance, catalog: MetaCatalog): MetaItemInstance {
  const def = catalog.items.get(inst.id);
  const rarity = inst.rarity ?? Math.max(1, Math.min(5, def?.tier ?? 1));
  const needsLives = def && (def.kind === 'weapon' || def.kind === 'armour');
  if (!needsLives) {
    return { ...inst, extracted: inst.extracted ?? Boolean(inst.fir) };
  }
  const { livesRemaining, maxLives } = itemLivesOf(inst, def);
  return {
    ...inst,
    rarity,
    livesRemaining,
    maxLives,
    dur: [livesRemaining, maxLives],
    extracted: inst.extracted ?? Boolean(inst.fir),
  };
}

export function buildDefaultHeroClasses(
  catalog: MetaCatalog,
  swordWorn: Partial<Record<WornSlotName, MetaItemInstance | null>>
): Record<ServerClassId, HeroClassProfile> {
  return {
    sword: { classId: 'sword', level: 1, xp: 0, masteryXp: 0, skinId: DEFAULT_EQUIPPED_SKINS.sword, worn: { ...swordWorn } },
    archer: {
      classId: 'archer',
      level: 1,
      xp: 0,
      masteryXp: 0,
      skinId: DEFAULT_EQUIPPED_SKINS.archer,
      worn: catalog.items.has('delvers_shortbow')
        ? { weapon: { id: 'delvers_shortbow', count: 1, fir: false, extracted: false, origin: 'charter', livesRemaining: 3, maxLives: 3, dur: [3, 3], uid: 91 } }
        : {},
    },
    wizard: {
      classId: 'wizard',
      level: 1,
      xp: 0,
      masteryXp: 0,
      skinId: DEFAULT_EQUIPPED_SKINS.wizard,
      worn: catalog.items.has('lampwood_staff')
        ? { weapon: { id: 'lampwood_staff', count: 1, fir: false, extracted: false, origin: 'charter', livesRemaining: 3, maxLives: 3, dur: [3, 3], uid: 92 } }
        : {},
    },
  };
}

export function buildInitialLocalBlob(catalog: MetaCatalog, savedCallsign: string): PersistedMetaBlob {
  const bag: Array<MetaItemInstance | null> = Array.from({ length: catalog.bagSlots }, () => null);
  const stash: Array<MetaItemInstance | null> = Array.from({ length: catalog.stash.maxSlots }, () => null);
  const worn: Partial<Record<WornSlotName, MetaItemInstance | null>> = {};

  worn.weapon = { id: 'charter_longsword', count: 1, fir: false, extracted: false, origin: 'charter', livesRemaining: 3, maxLives: 3, dur: [3, 3], uid: 1 };
  worn.head = { id: 'pot_helm', count: 1, fir: false, extracted: false, origin: 'charter', livesRemaining: 3, maxLives: 3, dur: [3, 3], uid: 2 };
  worn.body = { id: 'scale_hauberk', count: 1, fir: false, extracted: false, origin: 'charter', livesRemaining: 3, maxLives: 3, dur: [3, 3], uid: 3 };
  worn.utility_1 = { id: 'healing_potion', count: 2, fir: false, extracted: false, uid: 4 }; // the starter potion rides the belt, key 1

  const starterStash: MetaItemInstance[] = [
    { id: 'healing_potion', count: 5, fir: false, extracted: false, uid: 10 },
    { id: 'vision_flare', count: 2, fir: false, extracted: false, uid: 20 },
    { id: 'smoke_vial', count: 2, fir: false, extracted: false, uid: 21 },
    { id: 'arming_sword', count: 1, fir: true, extracted: true, livesRemaining: 3, maxLives: 3, dur: [3, 3], uid: 11 },
    { id: 'charter_cuirass', count: 1, fir: true, extracted: true, livesRemaining: 3, maxLives: 3, dur: [3, 3], uid: 12 },
    { id: 'delvers_shortbow', count: 1, fir: false, extracted: false, livesRemaining: 3, maxLives: 3, dur: [3, 3], uid: 13 },
    { id: 'lampwood_staff', count: 1, fir: false, extracted: false, livesRemaining: 3, maxLives: 3, dur: [3, 3], uid: 14 },
    { id: 'marrow_shard', count: 4, fir: true, extracted: true, uid: 15 },
    { id: 'silver_chalice', count: 2, fir: true, extracted: true, uid: 16 },
    { id: 'gilded_seal', count: 1, fir: true, extracted: true, uid: 17 },
    { id: 'hale_pendant_t2', count: 1, fir: true, extracted: true, uid: 18 },
    { id: 'hale_band_t2', count: 1, fir: true, extracted: true, uid: 19 },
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
    { id: 101, seller: 'vael_iron', itemId: 'foundry_blade', count: 1, unitPrice: 520, livesRemaining: 4, maxLives: 4, dur: [4, 4], extracted: true, rarity: 4, createdAtMs: now - 3600_000, expiresAtMs: now + 20 * 3600_000, isMine: false },
    { id: 102, seller: 'kael_thorn', itemId: 'verdant_warbow', count: 1, unitPrice: 480, livesRemaining: 3, maxLives: 3, dur: [3, 3], extracted: true, rarity: 3, createdAtMs: now - 7200_000, expiresAtMs: now + 18 * 3600_000, isMine: false },
    { id: 103, seller: 'lyra_ash', itemId: 'amethyst_rod', count: 1, unitPrice: 460, livesRemaining: 3, maxLives: 3, dur: [3, 3], extracted: true, rarity: 3, createdAtMs: now - 5400_000, expiresAtMs: now + 19 * 3600_000, isMine: false },
    { id: 104, seller: 'bram_salt', itemId: 'healing_potion', count: 5, unitPrice: 30, extracted: true, rarity: 1, createdAtMs: now - 1800_000, expiresAtMs: now + 22 * 3600_000, isMine: false },
    { id: 105, seller: 'corin_deep', itemId: 'silver_chalice', count: 3, unitPrice: 135, extracted: true, rarity: 2, createdAtMs: now - 1200_000, expiresAtMs: now + 23 * 3600_000, isMine: false },
    { id: 106, seller: 'vael_iron', itemId: 'iron_barbute', count: 1, unitPrice: 375, livesRemaining: 3, maxLives: 3, dur: [3, 3], extracted: true, rarity: 3, createdAtMs: now - 2400_000, expiresAtMs: now + 21 * 3600_000, isMine: false },
    { id: 107, seller: 'lyra_ash', itemId: 'hale_pendant_t3', count: 1, unitPrice: 420, extracted: true, rarity: 3, createdAtMs: now - 900_000, expiresAtMs: now + 23 * 3600_000, isMine: false },
  ];

  return {
    save: {
      callsign: savedCallsign,
      classId: 'sword',
      activeClassId: 'sword',
      verifiedRaider: false,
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
      safePocketSlots: 1,
      hideoutStations: { ...DEFAULT_HIDEOUT_STATIONS },
      scoutDispatch: { active: false, durationHours: 2, completesAtMs: 0 },
      classes: buildDefaultHeroClasses(catalog, worn),
      prestigeRank: 0,
      seasonId: 's1_sunscar',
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
    const cap = stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades, ctx.state.save.hideoutStations?.vault ?? 1);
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
  const cap = stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades, ctx.state.save.hideoutStations?.vault ?? 1);
  for (let i = 0; i < cap; i++) if (!ctx.state.save.stash[i]) return i;
  return -1;
}

export function firstFreeBagSlot(ctx: LocalInvContext, skipSafe = true): number {
  const safeCount = Math.max(1, Math.min(3, ctx.state.save.safePocketSlots || 1));
  const start = skipSafe ? safeCount : 0;
  for (let i = start; i < ctx.catalog.bagSlots; i++) if (!ctx.state.save.bag[i]) return i;
  return -1;
}

export function addItemToLocalStash(ctx: LocalInvContext, item: MetaItemInstance): boolean {
  const def = ctx.catalog.items.get(item.id);
  const maxStack = def?.stack ?? 1;
  let remaining = item.count;
  const extracted = item.extracted ?? Boolean(item.fir);
  const cap = stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades, ctx.state.save.hideoutStations?.vault ?? 1);
  // Callers retain the entire stack on failure. Find room before changing counts or allocating IDs.
  const empty: number[] = [];
  const merges: Array<{ stack: MetaItemInstance; count: number }> = [];
  for (let i = 0; i < cap && remaining > 0; i++) {
    const cur = ctx.state.save.stash[i];
    if (!cur) {
      if (empty.length * maxStack < remaining) empty.push(i);
      if (maxStack === 1 && empty.length >= remaining) break;
    } else if (maxStack > 1 && cur.id === item.id && Boolean(cur.extracted ?? cur.fir) === extracted && cur.count < maxStack) {
      const count = Math.min(remaining, maxStack - cur.count);
      merges.push({ stack: cur, count });
      remaining -= count;
    }
  }
  if (remaining > empty.length * maxStack) return false;
  for (const { stack, count } of merges) stack.count += count;
  for (const free of empty) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, maxStack);
    ctx.state.save.stash[free] = normalizeItemLives({ ...item, count: take, extracted, uid: ctx.allocUid() }, ctx.catalog);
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

  const safeSlots = Math.max(1, Math.min(3, ctx.state.save.safePocketSlots || 1));
  if (toParsed.place === 'bag' && toParsed.index! < safeSlots) {
    const def = ctx.catalog.items.get(src.id);
    if (!isAllowedInSafePocket(def)) {
      return ctx.fail('Safe Pocket prohibits weapons and armor (valuables, keys & consumables only).');
    }
  }
  if (fromParsed.place === 'bag' && fromParsed.index! < safeSlots && dst) {
    const def = ctx.catalog.items.get(dst.id);
    if (!isAllowedInSafePocket(def)) {
      return ctx.fail('Safe Pocket prohibits weapons and armor (valuables, keys & consumables only).');
    }
  }
  if (toParsed.place === 'worn') {
    if (src.count > 1) return ctx.fail('A worn slot holds one: split the stack first.');
    const chk = canEquipInSlot(ctx.catalog, src.id, toParsed.slot!, ctx.state.save.classId);
    if (!chk.ok) return ctx.fail(chk.reason ?? 'Cannot equip in that slot.');
  }
  if (fromParsed.place === 'worn' && dst) {
    if (dst.count > 1) return ctx.fail('A worn slot holds one: split the stack first.');
    const chk = canEquipInSlot(ctx.catalog, dst.id, fromParsed.slot!, ctx.state.save.classId);
    if (!chk.ok) return ctx.fail(chk.reason ?? 'Cannot swap into worn slot.');
  }

  if (dst && dst.id === src.id && toParsed.place !== 'worn' && fromParsed.place !== 'worn') {
    const maxStack = ctx.catalog.items.get(src.id)?.stack ?? 1;
    if (maxStack > 1 && dst.count < maxStack) {
      const take = Math.min(src.count, maxStack - dst.count);
      dst.count += take;
      if (!src.fir || !dst.fir) dst.fir = undefined;
      if (!src.extracted || !dst.extracted) dst.extracted = false;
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
  if (!toParsed || toParsed.place === 'worn') return ctx.fail('Cannot place split stack there.');
  const safeSlots = Math.max(1, Math.min(3, ctx.state.save.safePocketSlots || 1));
  if (toParsed.place === 'bag' && toParsed.index! < safeSlots && !isAllowedInSafePocket(ctx.catalog.items.get(src.id))) {
    return ctx.fail('Safe Pocket prohibits weapons and armor.');
  }

  const dst = getSlotItem(ctx, toLoc);
  if (dst === undefined) return ctx.fail('Target slot out of range.');
  if (!dst) {
    setSlotItem(ctx, toLoc, { ...src, count: moveCount, uid: ctx.allocUid() });
    src.count -= moveCount;
    return ctx.ok(`Split ×${moveCount}.`);
  }
  if (dst.id === src.id) {
    const maxStack = ctx.catalog.items.get(src.id)?.stack ?? 1;
    const take = Math.min(moveCount, maxStack - dst.count);
    dst.count += take;
    src.count -= take;
    if (!src.fir || !dst.fir) dst.fir = undefined;
    if (!src.extracted || !dst.extracted) dst.extracted = false;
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
    if (def && def.slot !== 'none' && src.count === 1) {
      const candidates: WornSlotName[] =
        def.slot === 'utility' || def.slot === 'belt'
          ? ['utility_1', 'utility_2', 'utility_3', 'utility_4']
          : [def.slot as WornSlotName];
      for (const ws of candidates) {
        if (WORN_SLOT_ORDER.includes(ws) && canEquipInSlot(ctx.catalog, src.id, ws, ctx.state.save.classId).ok && !ctx.state.save.worn[ws]) {
          return localMoveSlot(ctx, loc, `worn:${ws}`);
        }
      }
      const firstValid = candidates.find((ws) => WORN_SLOT_ORDER.includes(ws) && canEquipInSlot(ctx.catalog, src.id, ws, ctx.state.save.classId).ok);
      if (firstValid) return localMoveSlot(ctx, loc, `worn:${firstValid}`);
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
  const cap = container === 'stash'
    ? stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades, ctx.state.save.hideoutStations?.vault ?? 1)
    : ctx.catalog.bagSlots;
  const startIdx = container === 'bag' ? Math.max(1, Math.min(3, ctx.state.save.safePocketSlots || 1)) : 0;
  const items: MetaItemInstance[] = [];
  for (let i = startIdx; i < cap; i++) {
    if (arr[i]) {
      items.push(arr[i]!);
      arr[i] = null;
    }
  }
  items.sort((a, b) => {
    const ka = KIND_SORT_ORDER[ctx.catalog.items.get(a.id)?.kind ?? ''] ?? 9;
    const kb = KIND_SORT_ORDER[ctx.catalog.items.get(b.id)?.kind ?? ''] ?? 9;
    if (ka !== kb) return ka - kb;
    const ta = ctx.catalog.items.get(a.id)?.tier ?? 0;
    const tb = ctx.catalog.items.get(b.id)?.tier ?? 0;
    return ta !== tb ? tb - ta : a.id.localeCompare(b.id);
  });
  for (let i = 0; i < items.length; i++) arr[startIdx + i] = items[i];
  return ctx.ok(`Sorted ${container}.`);
}

export function localTakeFreeKit(ctx: LocalInvContext): MetaActionResult {
  if (ctx.state.save.worn.weapon) return ctx.fail('You already have a weapon equipped.');
  return localEnsureCharterKit(ctx);
}

export function localEnsureCharterKit(ctx: LocalInvContext): MetaActionResult {
  const save = ctx.state.save;
  const cls = ctx.catalog.classes[save.classId];
  let granted = 0;
  const grantWorn = (slot: WornSlotName, itemId: string) => {
    if (!save.worn[slot] && ctx.catalog.items.has(itemId)) {
      save.worn[slot] = { ...ctx.makeItem(itemId, 1, false), extracted: false, origin: 'charter', livesRemaining: 3, maxLives: 3, dur: [3, 3] };
      granted += 1;
    }
  };
  if (!save.worn.weapon) {
    const wid = save.classId === 'archer' ? 'delvers_shortbow' : save.classId === 'wizard' ? 'lampwood_staff' : 'charter_longsword';
    grantWorn('weapon', wid);
  }
  if (!save.worn.body) {
    const cid = save.classId === 'archer' ? 'delvers_jack' : save.classId === 'wizard' ? 'wayfarer_mage_body' : 'charter_jack';
    grantWorn('body', cid);
  }
  // The starter potion goes on the belt (utility_1, key 1), so a new player has a filled belt. Any potion already carried counts.
  const hasPot = [...save.bag, ...WORN_SLOT_ORDER.filter((w) => w.startsWith('utility_')).map((w) => save.worn[w])].some(
    (it) => it && it.id === 'healing_potion',
  );
  if (!hasPot && ctx.catalog.items.has('healing_potion')) {
    const beltSlot = (['utility_1', 'utility_2', 'utility_3', 'utility_4'] as const).find((w) => !save.worn[w]);
    if (beltSlot) {
      save.worn[beltSlot] = { ...ctx.makeItem('healing_potion', 2, false), extracted: false, origin: 'charter' };
      granted += 1;
    }
  }
  return granted > 0 ? ctx.ok(`Equipped free ${cls.label} Charter Starter Kit (0g).`) : ctx.ok(`${cls.label} ready (Charter Kit satisfied).`);
}

export function localSwitchHeroClass(ctx: LocalInvContext, targetClassId: ServerClassId): MetaActionResult {
  const save = ctx.state.save;
  const oldClassId = save.activeClassId || save.classId;
  const safeSlots = Math.max(1, Math.min(3, save.safePocketSlots || 1));
  if (oldClassId !== targetClassId && save.bag.slice(safeSlots).some(Boolean)) {
    // SPEC-0021 AC-38: merges mutate item counts, and allocUid closes over the live backend.
    // Stage the entire pack on copies before changing either hero or reserving any IDs.
    const stash = save.stash.map(item => item && { ...item });
    const staged = { ...ctx, state: { ...ctx.state, save: { ...save, stash } }, allocUid: () => 0 };
    for (let i = safeSlots; i < save.bag.length; i++) {
      const item = save.bag[i];
      if (item && !addItemToLocalStash(staged, item)) {
        return ctx.fail('Shared Vault is full — make space before switching Hero Class.');
      }
    }
    // The stash fills empty slots in ascending order. Merged stacks retain their IDs.
    stash.forEach((item, i) => {
      if (item && !save.stash[i]) item.uid = ctx.allocUid();
    });
    save.stash = stash;
    save.bag.fill(null, safeSlots);
  }

  save.skillBar = defaultSkillBarFor(ctx.catalog, targetClassId, save.skills);
  save.classes[oldClassId] = {
    classId: oldClassId,
    level: save.level,
    xp: save.xp,
    masteryXp: Math.max(save.xp, save.classes[oldClassId]?.masteryXp ?? save.xp),
    skinId: save.equippedSkins[oldClassId],
    worn: { ...save.worn },
  };
  if (oldClassId === targetClassId) {
    save.classId = targetClassId;
    save.activeClassId = targetClassId;
    return ctx.ok();
  }

  const target = save.classes[targetClassId] ?? buildDefaultHeroClasses(ctx.catalog, {})[targetClassId];
  save.classes[targetClassId] = target;
  save.worn = { ...target.worn };
  save.level = target.level;
  save.xp = target.xp;
  save.classId = targetClassId;
  save.activeClassId = targetClassId;
  const label = ctx.catalog.classes[targetClassId]?.label ?? targetClassId;
  return ctx.ok(`Switched Hero to ${label} (backpack deposited to Shared Vault).`);
}

export function localUpgradeStash(ctx: LocalInvContext): MetaActionResult {
  const nextIdx = ctx.state.save.stashUpgrades;
  const up = ctx.catalog.stash.upgrades[nextIdx];
  if (!up) return ctx.fail('Stash is already at maximum size.');
  if (ctx.state.save.gold < up.gold) return ctx.fail(`Need ${up.gold}g (you have ${ctx.state.save.gold}g).`);
  const cap = stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades, ctx.state.save.hideoutStations?.vault ?? 1);
  for (const req of up.items) {
    let have = 0;
    for (let i = 0; i < cap; i++) if (ctx.state.save.stash[i]?.id === req.id) have += ctx.state.save.stash[i]!.count;
    if (have < req.count) return ctx.fail(`Need ${req.count}× ${ctx.catalog.items.get(req.id)?.name ?? req.id} in Stash (have ${have}).`);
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
  const newCap = stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades, ctx.state.save.hideoutStations?.vault ?? 1);
  return ctx.ok(`Vault expanded to ${newCap} slots (+${up.rows} rows)!`);
}
