import type { BotRaidConfig } from '../sim/types';
import { levelFromXp, playerClassToServer } from './catalog';
import { normalizeItemLives } from './localInventory';
import { FIRST_RAID_UID } from './localSave';
import {
  applyDeathLifePenalty,
  isAllowedInSafePocket,
  itemLivesOf,
  wardShrineDeathXpPermille,
} from './rules';
import {
  WORN_SLOT_ORDER,
  type ContractStateEntry,
  type FriendEntry,
  type MapId,
  type MarketListing,
  type MarketMailboxEntry,
  type MetaCatalog,
  type MetaItemInstance,
  type MetaSaveState,
  type RaidSettlementInput,
  type RaidSettlementReport,
  type UserSettings,
  type VendorTaskStateEntry,
} from './types';

export interface PersistedMetaBlob {
  save: MetaSaveState;
  activeMap: MapId;
  fillSquad: boolean;
  botConfig: BotRaidConfig;
  friends: FriendEntry[];
  friendRequestsIn: string[];
  friendRequestsOut: string[];
  dailyKey: number;
  weeklyKey: number;
  rerollUsedDay: number;
  dailyOverrideIds: Record<number, string>;
  contractState: Record<string, { accepted: boolean; progress: number; claimed: boolean }>;
  taskState: Record<string, { accepted: boolean; progress: number; claimed: boolean }>;
  marketListings: MarketListing[];
  marketMailbox: MarketMailboxEntry[];
  marketNextId: number;
  marketSandboxUnlocked: boolean;
  settings: UserSettings;
  nextUid: number;
}

export interface LocalSettlementContext {
  catalog: MetaCatalog;
  state: PersistedMetaBlob;
  allocUid: () => number;
  addItemToStash: (item: MetaItemInstance) => boolean;
  buildContractEntries: () => ContractStateEntry[];
  buildTaskEntries: () => Record<string, VendorTaskStateEntry[]>;
}

/** Match bring_home in netcode/src/saves_settle.cpp. A returned stack goes into the Vault or stays in the pack. */
function packOverflow(ctx: LocalSettlementContext, overflow: Map<number, MetaItemInstance>, safeSlots: number): void {
  const { catalog, state } = ctx;
  const bag: Array<MetaItemInstance | null> = Array.from({ length: catalog.bagSlots }, () => null);
  for (const item of overflow.values()) {
    const pocketAllowed = isAllowedInSafePocket(catalog.items.get(item.id));
    const slot = bag.findIndex((entry, index) => !entry && (index >= safeSlots || pocketAllowed));
    if (slot < 0) {
      // The sim reserves only slot 0. If upgraded pockets prevent a legal repack, preserve the original raid positions.
      bag.fill(null);
      for (const [original, stack] of overflow) bag[original] = stack;
      break;
    }
    bag[slot] = item;
  }
  state.save.bag = bag;
}

export function applyLocalSettlement(
  ctx: LocalSettlementContext,
  input: RaidSettlementInput
): RaidSettlementReport {
  const { catalog, state } = ctx;
  const prog = catalog.progression;
  const serverClass = playerClassToServer(input.classId);
  const clsProfile = state.save.classes?.[serverClass];
  const xpBefore =
    state.save.classId === serverClass
      ? Math.max(state.save.xp, clsProfile?.xp ?? 0)
      : (clsProfile?.xp ?? state.save.xp);
  const levelBefore = levelFromXp(xpBefore, prog);

  let rawXp = 0;
  let monsterKillsAccounted = 0;
  if (input.monsterKillsByKind) {
    for (const [kind, count] of Object.entries(input.monsterKillsByKind)) {
      if (count > 0) {
        const perKill = prog.xpKill[kind] ?? prog.xpKillDefault;
        rawXp += count * perKill;
        monsterKillsAccounted += count;
      }
    }
  }
  const totalMonsterKills = Math.max(0, input.kills - input.playerKills);
  if (totalMonsterKills > monsterKillsAccounted) {
    rawXp += (totalMonsterKills - monsterKillsAccounted) * prog.xpKillDefault;
  }
  rawXp += input.playerKills * prog.xpPlayer;
  const bagItems = input.bagAfter.filter((x): x is MetaItemInstance => Boolean(x));
  for (const it of bagItems) {
    const def = catalog.items.get(it.id);
    if (def && def.tier >= 3) rawXp += prog.xpLootRare * it.count;
    else rawXp += prog.xpLootCommon * it.count;
  }

  let xpEarned = 0;
  if (input.outcome === 'extracted') {
    const base = rawXp + prog.xpExtract;
    xpEarned = base + Math.floor((base * prog.xpExtractBonusPermille) / 1000);
  } else {
    const keptPermille = wardShrineDeathXpPermille(prog, state.save.hideoutStations?.ward_shrine ?? 1);
    xpEarned = Math.floor((rawXp * keptPermille) / 1000);
  }

  const xpAfter = xpBefore + xpEarned;
  const levelAfter = levelFromXp(xpAfter, prog);
  const skillPointsGained = Math.max(0, (levelAfter - levelBefore) * prog.pointsPerLevel);
  if (state.save.classId === serverClass) {
    state.save.xp = xpAfter;
    state.save.level = levelAfter;
    state.save.skillPoints += skillPointsGained;
  }
  if (state.save.classes?.[serverClass]) {
    const prevMastery = state.save.classes[serverClass].masteryXp ?? 0;
    state.save.classes[serverClass].xp = xpAfter;
    state.save.classes[serverClass].level = levelAfter;
    state.save.classes[serverClass].masteryXp = Math.max(xpAfter, prevMastery + xpEarned);
  }

  const keptItems: MetaItemInstance[] = [];
  const safePocketItems: MetaItemInstance[] = [];
  const localLoss = input.outcome === 'fallen' ? input.localLoss : undefined;
  const lostItems: MetaItemInstance[] = [];
  const shatteredItems: string[] = [];
  const overflow = new Map<number, MetaItemInstance>();
  const storeReturned = (slot: number, item: MetaItemInstance) => {
    if (!ctx.addItemToStash(item)) overflow.set(slot, normalizeItemLives(item, catalog));
  };
  const safeSlots = Math.max(1, Math.min(3, state.save.safePocketSlots || 1));
  let goldValueKept = 0;
  let shatterGold = 0;

  if (input.outcome === 'extracted') {
    // GDD v1.1 §4.2: zero durability wear on survival or extraction!
    for (const slot of WORN_SLOT_ORDER) {
      const it = input.wornAfter[slot] === undefined ? state.save.worn[slot] : input.wornAfter[slot];
      if (!it) {
        state.save.worn[slot] = null;
        continue;
      }
      const def = catalog.items.get(it.id);
      const { livesRemaining, maxLives } = itemLivesOf(it, def);
      const copy: MetaItemInstance = {
        ...it,
        // A chest can issue the same temporary ID again on the next raid.
        uid: it.uid && it.uid >= FIRST_RAID_UID ? ctx.allocUid() : it.uid,
        livesRemaining,
        maxLives,
        dur: def && (def.kind === 'weapon' || def.kind === 'armour') ? [livesRemaining, maxLives] : it.dur,
        extracted: it.origin === 'vault' || it.origin === 'charter' ? false : Boolean(it.extracted ?? it.fir),
      };
      state.save.worn[slot] = copy;
      keptItems.push(copy);
    }
    for (const [slot, it] of input.bagAfter.entries()) {
      if (!it) continue;
      const def = catalog.items.get(it.id);
      goldValueKept += (def?.value ?? 0) * it.count;
      const extractedFlag = it.origin === 'vault' ? false : Boolean(it.extracted ?? it.fir ?? true);
      const settledItem: MetaItemInstance = { ...it, fir: extractedFlag, extracted: extractedFlag };
      keptItems.push(settledItem);
      storeReturned(slot, { ...settledItem, uid: ctx.allocUid() });
    }
  } else {
    for (let i = 0; i < safeSlots; i++) {
      const safe = input.bagAfter[i];
      if (!safe) continue;
      const def = catalog.items.get(safe.id);
      if (isAllowedInSafePocket(def)) {
        // Safe Pocket recovery on death strips Extracted tag so items cannot be sold on Market!
        const recovered: MetaItemInstance = { ...safe, fir: false, extracted: false, origin: 'safe_pocket', uid: ctx.allocUid() };
        safePocketItems.push(recovered);
        goldValueKept += (def?.value ?? 0) * safe.count;
        storeReturned(i, recovered);
      } else if (!localLoss) {
        lostItems.push({ ...safe });
      }
    }
    if (localLoss) {
      // SPEC-0021 AC-77. The simulation has already consumed stacks, applied wear and
      // removed shattered items. The home inventory above contains only the returns.
      for (const item of localLoss.dropped) lostItems.push({ ...item });
      for (const id of localLoss.shattered) shatteredItems.push(catalog.items.get(id)?.name ?? id);
      shatterGold = localLoss.scrapGold;
    } else {
      // Older callers supply a final inventory without the simulation's loss record.
      for (let i = safeSlots; i < input.bagAfter.length; i++) {
        const it = input.bagAfter[i];
        if (it) lostItems.push({ ...it });
      }
      for (const slot of WORN_SLOT_ORDER) {
        const it = input.wornAfter[slot] === undefined ? state.save.worn[slot] : input.wornAfter[slot];
        if (!it) continue;
        const def = catalog.items.get(it.id);
        if (def && def.value > 0 && catalog.durability.kinds.includes(def.kind)) {
          const wear = applyDeathLifePenalty(it, def);
          if (wear.shattered) {
            shatterGold += wear.shatterGold;
            shatteredItems.push(def.name);
          }
          lostItems.push(wear.updated);
        } else {
          lostItems.push({ ...it });
        }
      }
    }
    for (const slot of WORN_SLOT_ORDER) state.save.worn[slot] = null;
    if (shatterGold > 0) {
      state.save.gold += shatterGold;
    }
  }
  packOverflow(ctx, overflow, safeSlots);

  if (state.save.classes?.[serverClass]) {
    state.save.classes[serverClass].worn = { ...state.save.worn };
  }

  const contractUpdates: RaidSettlementReport['contractUpdates'] = [];
  const hasFirValuable =
    input.outcome === 'extracted' &&
    bagItems.some((it) => Boolean(it.extracted ?? it.fir) && catalog.items.get(it.id)?.kind === 'valuable');

  const deltaFor = (kind: string, what?: string): number => {
    if (kind === 'extract') return input.outcome === 'extracted' ? 1 : 0;
    if (kind === 'extract_fir') return hasFirValuable ? 1 : 0;
    if (kind === 'seams') return input.seamsTorn;
    if (kind === 'players') return input.playerKills;
    if (kind === 'kill') {
      if (what) return input.monsterKillsByKind?.[what] ?? 0;
      return Math.max(0, input.kills - input.playerKills);
    }
    return 0;
  };

  for (const c of ctx.buildContractEntries()) {
    if (!c.accepted || c.claimed || c.completed) continue;
    const d = deltaFor(c.def.kind, c.def.what);
    if (d > 0) {
      const next = Math.min(c.def.n, c.progress + d);
      state.contractState[c.def.id] = { accepted: true, progress: next, claimed: false };
      contractUpdates.push({
        title: c.def.title,
        destination: { kind: 'contract', id: c.def.id, cadence: c.def.cadence },
        before: c.progress,
        after: next,
        target: c.def.n,
        completedNow: next >= c.def.n,
      });
    }
  }
  for (const list of Object.values(ctx.buildTaskEntries())) {
    for (const t of list) {
      if (!t.unlocked || !t.accepted || t.claimed || t.completed) continue;
      const d = deltaFor(t.def.kind, t.def.what);
      if (d > 0) {
        const next = Math.min(t.def.n, t.progress + d);
        state.taskState[t.def.id] = { accepted: true, progress: next, claimed: false };
        contractUpdates.push({
          title: t.def.title,
          destination: { kind: 'task', id: t.def.id, vendor: t.def.vendor },
          before: t.progress,
          after: next,
          target: t.def.n,
          completedNow: next >= t.def.n,
        });
      }
    }
  }

  return {
    outcome: input.outcome,
    mapId: input.mapId,
    classId: serverClass,
    elapsedSec: input.elapsedSec,
    kills: input.kills,
    playerKills: input.playerKills,
    damageDealt: input.damageDealt,
    xpEarned,
    xpBefore,
    xpAfter,
    levelBefore,
    levelAfter,
    skillPointsGained,
    keptItems,
    safePocketItems,
    lostItems,
    lossRecorded: localLoss ? true : undefined,
    shatterGold: localLoss || shatterGold > 0 ? shatterGold : undefined,
    shatteredItems: shatteredItems.length > 0 ? shatteredItems : undefined,
    goldValueKept,
    durabilityWorn: false,
    contractUpdates,
  };
}
