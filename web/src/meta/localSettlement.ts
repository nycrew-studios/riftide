import type { BotRaidConfig } from '../sim/types';
import { levelFromXp, playerClassToServer } from './catalog';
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
    const keptPermille = wardShrineDeathXpPermille(state.save.hideoutStations?.ward_shrine ?? 1);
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
  const lostItems: MetaItemInstance[] = [];
  const shatteredItems: string[] = [];
  let goldValueKept = 0;
  let shatterGold = 0;

  if (input.outcome === 'extracted') {
    // GDD v1.1 §4.2: zero durability wear on survival or extraction!
    for (const slot of WORN_SLOT_ORDER) {
      const it = input.wornAfter[slot] ?? state.save.worn[slot];
      if (!it) continue;
      const def = catalog.items.get(it.id);
      const { livesRemaining, maxLives } = itemLivesOf(it, def);
      const copy: MetaItemInstance = {
        ...it,
        livesRemaining,
        maxLives,
        dur: def && (def.kind === 'weapon' || def.kind === 'armour') ? [livesRemaining, maxLives] : it.dur,
        extracted: it.origin === 'vault' || it.origin === 'charter' ? false : Boolean(it.extracted ?? it.fir),
      };
      state.save.worn[slot] = copy;
      keptItems.push(copy);
    }
    for (const it of bagItems) {
      const def = catalog.items.get(it.id);
      goldValueKept += (def?.value ?? 0) * it.count;
      const extractedFlag = it.origin === 'vault' ? false : Boolean(it.extracted ?? it.fir ?? true);
      const settledItem: MetaItemInstance = { ...it, fir: extractedFlag, extracted: extractedFlag };
      keptItems.push(settledItem);
      ctx.addItemToStash({ ...settledItem, uid: ctx.allocUid() });
    }
    state.save.bag = Array.from({ length: catalog.bagSlots }, () => null);
  } else {
    const safeSlots = Math.max(1, Math.min(3, state.save.safePocketSlots || 1));
    for (let i = 0; i < safeSlots; i++) {
      const safe = input.bagAfter[i];
      if (!safe) continue;
      const def = catalog.items.get(safe.id);
      if (isAllowedInSafePocket(def)) {
        // Safe Pocket recovery on death strips Extracted tag so items cannot be sold on Market!
        const recovered: MetaItemInstance = { ...safe, fir: false, extracted: false, origin: 'safe_pocket', uid: ctx.allocUid() };
        safePocketItems.push(recovered);
        goldValueKept += (def?.value ?? 0) * safe.count;
        ctx.addItemToStash(recovered);
      } else {
        lostItems.push({ ...safe });
      }
    }
    for (let i = safeSlots; i < input.bagAfter.length; i++) {
      const it = input.bagAfter[i];
      if (it) lostItems.push({ ...it });
    }
    for (const slot of WORN_SLOT_ORDER) {
      const it = input.wornAfter[slot] ?? state.save.worn[slot];
      if (it) {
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
      state.save.worn[slot] = null;
    }
    if (shatterGold > 0) {
      state.save.gold += shatterGold;
    }
    state.save.bag = Array.from({ length: catalog.bagSlots }, () => null);
  }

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
      if (what && input.monsterKillsByKind?.[what]) return input.monsterKillsByKind[what];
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
    shatterGold: shatterGold > 0 ? shatterGold : undefined,
    shatteredItems: shatteredItems.length > 0 ? shatteredItems : undefined,
    goldValueKept,
    durabilityWorn: false,
    contractUpdates,
  };
}
