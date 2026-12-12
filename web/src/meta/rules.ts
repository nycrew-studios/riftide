import {
  DURABILITY_RULES,
  SAFE_POCKET_LIMITS,
  applyDeathDurabilityLife,
  isSafePocketAllowedKind,
  type CanonicalClassId,
} from '../shared/phase1Contract';
import {
  WORN_SLOT_ORDER,
  type ClassSkillTreeDef,
  type ContractDef,
  type GearStatsSummary,
  type HideoutStationId,
  type ItemDef,
  type LoyaltyLevelDef,
  type MetaCatalog,
  type MetaItemInstance,
  type MetaSaveState,
  type ProgressionRulesDef,
  type ServerClassId,
  type SkillCounterDef,
  type SkillModDef,
  type SkillRulesDef,
  type TradePostTierDef,
  type WornSlotName,
} from './types';

export function toCanonicalClassId(raw: string | undefined | null): CanonicalClassId {
  const clean = (raw ?? 'sword').trim().toLowerCase();
  if (clean === 'player' || clean === 'sword' || clean === 'swordmaster') return 'sword';
  if (clean === 'z_archer' || clean === 'archer' || clean === 'ranger') return 'archer';
  if (clean === 'wizard' || clean === 'mage') return 'wizard';
  return 'sword';
}

export function tradePostRulesForTier(catalog: MetaCatalog, tierRaw: number): TradePostTierDef {
  const tier = Math.max(1, Math.min(3, Math.floor(tierRaw || 1)));
  const found = catalog.market.tradePostTiers?.find((t) => t.tier === tier);
  if (found) return found;
  return tier === 3
    ? { tier: 3, listingSlots: 10, taxBps: 600 }
    : tier === 2
      ? { tier: 2, listingSlots: 5, taxBps: 1000 }
      : { tier: 1, listingSlots: 2, taxBps: 1500 };
}

export function tradePostTaxGold(catalog: MetaCatalog, grossGold: number, tradePostTier: number): number {
  const { taxBps } = tradePostRulesForTier(catalog, tradePostTier);
  return Math.max(0, Math.floor((Math.max(0, grossGold) * taxBps) / 10000));
}

export function wardShrineSafePocketSlots(tierRaw: number): number {
  const tier = Math.max(SAFE_POCKET_LIMITS.MIN_SLOTS, Math.min(SAFE_POCKET_LIMITS.MAX_SLOTS, Math.floor(tierRaw || 1)));
  return tier;
}

export function wardShrineDeathXpPermille(progression: ProgressionRulesDef, tierRaw: number): number {
  return progression.wardDeathPermille[wardShrineSafePocketSlots(tierRaw) - 1] ?? progression.xpKeptOnDeathPermille;
}

export function armoryBenchScrapBps(tierRaw: number): number {
  const tier = Math.max(1, Math.min(3, Math.floor(tierRaw || 1)));
  return tier === 3 ? 7000 : tier === 2 ? 6000 : 5000;
}

export function armoryBenchDiscountBps(tierRaw: number): number {
  const tier = Math.max(1, Math.min(3, Math.floor(tierRaw || 1)));
  return tier === 3 ? 1500 : tier === 2 ? 800 : 0;
}

export function apothecaryDiscountBps(tierRaw: number): number {
  const tier = Math.max(1, Math.min(3, Math.floor(tierRaw || 1)));
  return tier === 3 ? 2000 : tier === 2 ? 1000 : 0;
}

export function isItemExtracted(inst: Pick<MetaItemInstance, 'extracted' | 'fir'> | null | undefined): boolean {
  if (!inst) return false;
  if (typeof inst.extracted === 'boolean') return inst.extracted;
  return Boolean(inst.fir);
}

export function isAllowedInSafePocket(def: Pick<ItemDef, 'kind' | 'slot'> | null | undefined): boolean {
  if (!def) return false;
  return isSafePocketAllowedKind(def.kind);
}

export function itemLivesOf(
  inst: Pick<MetaItemInstance, 'dur' | 'livesRemaining' | 'maxLives' | 'rarity'>,
  def?: Pick<ItemDef, 'tier'> | null
): { livesRemaining: number; maxLives: number } {
  const rarity = inst.rarity ?? Math.max(1, Math.min(5, def?.tier ?? 1));
  const defaultMax = rarity >= 4 ? DURABILITY_RULES.MAX_LIVES : DURABILITY_RULES.MIN_LIVES;
  const maxLives = Math.max(
    DURABILITY_RULES.MIN_LIVES,
    Math.min(DURABILITY_RULES.MAX_LIVES, Math.floor(inst.maxLives ?? (inst.dur && inst.dur[1] <= 4 ? inst.dur[1] : defaultMax)))
  );
  const livesRemaining = Math.max(
    0,
    Math.min(maxLives, Math.floor(inst.livesRemaining ?? (inst.dur && inst.dur[1] <= 4 ? inst.dur[0] : maxLives)))
  );
  return { livesRemaining, maxLives };
}

export function applyDeathLifePenalty(
  inst: MetaItemInstance,
  def?: Pick<ItemDef, 'tier' | 'value' | 'kind'> | null
): { shattered: boolean; livesRemaining: number; maxLives: number; shatterGold: number; updated: MetaItemInstance } {
  const { livesRemaining, maxLives } = itemLivesOf(inst, def);
  const res = applyDeathDurabilityLife({ livesRemaining, survived: false });
  const baseValue = Math.max(0, def?.value ?? 0);
  const shatterGold = res.shattered && baseValue > 0 ? Math.max(1, Math.floor((baseValue * 50) / 100)) : 0;
  return {
    shattered: res.shattered,
    livesRemaining: res.livesRemaining,
    maxLives,
    shatterGold,
    updated: {
      ...inst,
      livesRemaining: res.livesRemaining,
      maxLives,
      dur: [res.livesRemaining, maxLives],
    },
  };
}

export function computeScrapGold(
  catalog: MetaCatalog,
  save: MetaSaveState,
  item: MetaItemInstance
): { canScrap: boolean; gold: number; livesRemaining: number; maxLives: number } {
  const def = catalog.items.get(item.id);
  if (!def || def.value <= 0) {
    return { canScrap: false, gold: 0, livesRemaining: 0, maxLives: DURABILITY_RULES.MIN_LIVES };
  }
  const { livesRemaining, maxLives } = itemLivesOf(item, def);
  const armoryTier = save.hideoutStations?.armory_bench ?? 1;
  const bps = armoryBenchScrapBps(armoryTier);
  const unit = Math.max(1, Math.floor((def.value * bps * Math.max(1, livesRemaining)) / (10000 * maxLives)));
  return { canScrap: true, gold: unit * Math.max(1, item.count), livesRemaining, maxLives };
}

/** Highest tier every Sanctuary station reaches today (`upgradeHideoutStation` refuses past it). */
export const HIDEOUT_MAX_TIER = 3;

export function hideoutStationUpgradeCost(stationId: HideoutStationId, nextTier: number): number {
  const base = stationId === 'vault' || stationId === 'trade_post' ? 600 : 500;
  return nextTier <= 2 ? base : base * 3;
}

export function levelFromXp(xp: number, prog: ProgressionRulesDef): number {
  let lvl = 1;
  for (let i = 0; i < prog.levelXp.length && i < prog.maxLevel; i++) {
    if (xp >= prog.levelXp[i]) lvl = i + 1;
  }
  return Math.min(prog.maxLevel, Math.max(1, lvl));
}

export function xpProgressInLevel(
  xp: number,
  prog: ProgressionRulesDef
): { level: number; current: number; needed: number; isMax: boolean; pct: number } {
  const level = levelFromXp(xp, prog);
  if (level >= prog.maxLevel) {
    return { level, current: 0, needed: 1, isMax: true, pct: 100 };
  }
  const floor = prog.levelXp[level - 1] ?? 0;
  const ceil = prog.levelXp[level] ?? floor + 100;
  const needed = Math.max(1, ceil - floor);
  const current = Math.max(0, xp - floor);
  return { level, current, needed, isMax: false, pct: Math.min(100, Math.round((current / needed) * 100)) };
}

export function stashCapacityFor(
  catalog: MetaCatalog,
  upgradesMade: number,
  vaultStationTier = 1
): number {
  const baseFromVault = catalog.stash.vaultTiers?.find((v) => v.tier === Math.max(1, Math.min(3, vaultStationTier)))?.slots;
  let cap = Math.max(catalog.stash.baseSlots, baseFromVault ?? catalog.stash.baseSlots);
  const count = Math.max(0, Math.min(upgradesMade, catalog.stash.upgrades.length));
  for (let i = 0; i < count; i++) {
    cap += catalog.stash.upgrades[i].rows * catalog.stash.columns;
  }
  return Math.min(catalog.stash.maxSlots, cap);
}

export function canEquipInSlot(
  catalog: MetaCatalog,
  itemId: string,
  slot: WornSlotName,
  classId: ServerClassId
): { ok: boolean; reason?: string } {
  const def = catalog.items.get(itemId);
  if (!def) return { ok: false, reason: 'Unknown item.' };
  if (def.slot === 'shield') {
    return { ok: false, reason: 'Shields and offhands are retired in Phase 1.' };
  }
  if (slot.startsWith('utility_')) {
    if (def.slot !== 'utility' && def.kind !== 'potion' && def.kind !== 'gadget') {
      return { ok: false, reason: `${def.name} belongs in ${def.slot}, not a Tactical Belt slot.` };
    }
    return { ok: true };
  }
  if (def.slot !== slot) {
    return { ok: false, reason: `${def.name} cannot be worn in ${slot}.` };
  }
  const universalArmor = def.kind === 'armour' && def.armorClass === 'universal';
  if (!universalArmor && def.ownerClass && def.ownerClass !== 'any' && def.ownerClass !== classId) {
    const clsLabel = catalog.classes[def.ownerClass as ServerClassId]?.label ?? def.ownerClass;
    return { ok: false, reason: `Requires ${clsLabel} class.` };
  }
  return { ok: true };
}

export function computeGearStats(catalog: MetaCatalog, save: MetaSaveState): GearStatsSummary {
  let damagePermille = 1000;
  let armorRating = 0;
  let carriedGrams = 0;
  let bulkPoints = 0;
  let riskGold = 0;
  let gearScore = 0;
  const brokenSlots: WornSlotName[] = [];

  for (const slot of WORN_SLOT_ORDER) {
    const inst = save.worn[slot];
    if (!inst) continue;
    const def = catalog.items.get(inst.id);
    if (!def) continue;
    carriedGrams += def.massG * inst.count;
    riskGold += def.value * inst.count;
    gearScore += def.tier * 25 + Math.round(def.value * 0.25);
    // Returned consumables may carry [0, 0]. Only equipment that wears out can shatter.
    if (catalog.durability.kinds.includes(def.kind) && inst.dur && inst.dur[0] <= 0) brokenSlots.push(slot);
    if (slot === 'weapon' && def.stats.damage) damagePermille = def.stats.damage;
    if (def.stats.armor) armorRating += def.stats.armor;
    if (slot === 'body') {
      if (def.armorClass === 'heavy') bulkPoints += 5;
      else if (def.armorClass === 'medium') bulkPoints += 3;
      else if (def.armorClass === 'light') bulkPoints += 1;
    }
  }

  const safeSlots = Math.max(1, Math.min(3, save.safePocketSlots || 1));
  for (let i = 0; i < save.bag.length; i++) {
    const inst = save.bag[i];
    if (!inst) continue;
    const def = catalog.items.get(inst.id);
    if (!def) continue;
    carriedGrams += def.massG * inst.count;
    const protectedInSafe = i < safeSlots && isAllowedInSafePocket(def);
    if (!protectedInSafe) riskGold += def.value * inst.count;
  }

  let speedPermille = 1000;
  if (bulkPoints >= 5) speedPermille = 940;
  else if (bulkPoints >= 3) speedPermille = 970;

  let encumbrance: GearStatsSummary['encumbrance'] = 'light';
  if (carriedGrams > catalog.weightLimitG) {
    encumbrance = 'overweight';
    const frac = Math.min(1, (carriedGrams - catalog.weightLimitG) / Math.max(1, catalog.weightCapG - catalog.weightLimitG));
    const weightMult = Math.round(750 - frac * 200);
    speedPermille = Math.round((speedPermille * weightMult) / 1000);
  } else if (carriedGrams > catalog.weightLimitG * 0.75) {
    encumbrance = 'heavy';
  } else if (carriedGrams > catalog.weightLimitG * 0.45) {
    encumbrance = 'medium';
  }

  const armorMitigationPct = Math.round((armorRating / (armorRating + 10000)) * 1000) / 10;

  let riskBracket: GearStatsSummary['riskBracket'] = 'Charter';
  if (riskGold >= 2500) riskBracket = 'Gold';
  else if (riskGold >= 900) riskBracket = 'Silver';
  else if (riskGold >= 250) riskBracket = 'Bronze';

  return {
    damagePct: Math.round(damagePermille / 10),
    armorRating: Math.round(armorRating) / 100,
    armorMitigationPct,
    carriedGrams,
    weightLimitGrams: catalog.weightLimitG,
    encumbrance,
    speedPct: Math.round(speedPermille / 10),
    bulkPoints,
    gearScore,
    riskGold,
    riskBracket,
    brokenSlots,
  };
}

export function computeVendorLoyalty(
  catalog: MetaCatalog,
  save: MetaSaveState,
  vendorId: string
): { level: number; currentDef: LoyaltyLevelDef; nextDef: LoyaltyLevelDef | null; spent: number; rep: number } {
  const spent = save.spent[vendorId] ?? 0;
  const rep = save.rep[vendorId] ?? 0;
  let bestIdx = 0;
  for (let i = 0; i < catalog.loyaltyLevels.length; i++) {
    const lv = catalog.loyaltyLevels[i];
    if (save.level >= lv.charLevel && spent >= lv.spent && rep >= lv.rep) bestIdx = i;
  }
  const currentDef = catalog.loyaltyLevels[bestIdx] ?? {
    level: 1,
    charLevel: 1,
    spent: 0,
    rep: 0,
    sellRatePermille: catalog.sellRatePermille,
  };
  const nextDef = catalog.loyaltyLevels[bestIdx + 1] ?? null;
  return { level: currentDef.level, currentDef, nextDef, spent, rep };
}

export function quoteVendorItem(
  catalog: MetaCatalog,
  save: MetaSaveState,
  vendorId: string,
  itemId: string
): { buy: number; sell: number; canBuy: boolean; canSell: boolean; reason?: string } {
  const vendor = catalog.merchantById.get(vendorId);
  const def = catalog.items.get(itemId);
  if (!vendor || !def) {
    return { buy: 0, sell: 0, canBuy: false, canSell: false, reason: 'Unknown vendor or item.' };
  }
  const loyalty = computeVendorLoyalty(catalog, save, vendorId);
  const req = vendor.requisitions?.find((r) => r.itemId === itemId);
  const tier = Math.max(1, Math.min(5, def.tier || 1));
  const requisition = !!req && vendor.specialty === req.classId && def.ownerClass === req.classId &&
    def.kind === 'weapon' && def.slot === 'weapon' && tier <= req.maxRarity && req.maxRarity <= 4;
  const deals = requisition || vendor.deals.includes(itemId) || vendor.stock.includes(itemId);
  const scrapInfo = computeScrapGold(catalog, save, { id: itemId, count: 1 });
  const sell = deals && def.value > 0
    ? Math.max(scrapInfo.gold, Math.floor((def.value * loyalty.currentDef.sellRatePermille) / 1000))
    : 0;

  const isGadget =
    itemId === 'vision_flare' ||
    itemId === 'smoke_vial' ||
    itemId === 'haste_stim' ||
    def.kind === 'potion' ||
    def.kind === 'gadget';
  const neededLoyalty = catalog.loyaltyUnlockTier[tier - 1] ?? 1;
  // SPEC-0033 AC-5. Only the listed class weapon can bypass ordinary stock and tier filters.
  const offered = req
    ? requisition
    : vendor.stock.includes(itemId) &&
      (isGadget || catalog.traderStock.size === 0 || catalog.traderStock.has(itemId)) &&
      (vendor.sellsTiers.length === 0 || vendor.sellsTiers.includes(tier));

  const discountBps = isGadget
    ? apothecaryDiscountBps(save.hideoutStations?.apothecary ?? 1)
    : armoryBenchDiscountBps(save.hideoutStations?.armory_bench ?? 1);
  const buy = Math.max(1, Math.floor((def.value * (10000 - discountBps)) / 10000));

  let canBuy = offered && tier < 5 && def.value > 0;
  let reason: string | undefined;
  if (!canBuy) {
    reason = 'Not sold by this merchant (Mythics are raid/Market only).';
  } else if (req) {
    // Hero switches restore the active hero's level on the save. Inactive profiles cannot unlock a purchase.
    const hero = catalog.classes[req.classId].label;
    if (save.classId !== req.classId || save.activeClassId !== req.classId) {
      canBuy = false;
      reason = `Select ${hero} to buy this item.`;
    } else if (save.level < req.minClassLevel) {
      canBuy = false;
      reason = `Requires ${hero} Mastery Lv ${req.minClassLevel}.`;
    }
  } else if (!isGadget && loyalty.level < neededLoyalty) {
    canBuy = false;
    reason = `Requires Loyalty ${neededLoyalty}.`;
  }
  return { buy, sell, canBuy, canSell: deals && sell > 0, reason };
}

export function computeRepairCost(
  catalog: MetaCatalog,
  item: MetaItemInstance
): { canRepair: boolean; cost: number; missing: number; current: number; max: number; nextMax: number } {
  const def = catalog.items.get(item.id);
  const { livesRemaining, maxLives } = itemLivesOf(item, def);
  return { canRepair: false, cost: 0, missing: 0, current: livesRemaining, max: maxLives, nextMax: maxLives };
}

export function computeMarketFee(
  catalog: MetaCatalog,
  itemId: string,
  unitPrice: number,
  count: number
): number {
  const def = catalog.items.get(itemId);
  const total = Math.max(1, unitPrice) * Math.max(1, count);
  const baseFee = Math.max(catalog.market.minFee, Math.floor((total * catalog.market.feePermille) / 1000));
  const refTotal = (def?.value ?? 0) * count * catalog.market.overpriceThreshold;
  const excess = refTotal > 0 ? Math.max(0, total - refTotal) : 0;
  const overFee = Math.floor((excess * catalog.market.overpriceFeePermille) / 1000);
  return baseFee + overFee;
}

export function spentPointsInTree(tree: ClassSkillTreeDef, learned: Set<string>, subTreeId: string, nodePoints: number): number {
  let pts = 0;
  for (const n of tree.nodes) {
    if (n.tree === subTreeId && n.type !== 'ultimate' && learned.has(n.id)) pts += nodePoints;
  }
  return pts;
}

export function canLearnNode(
  catalog: MetaCatalog,
  save: MetaSaveState,
  nodeId: string
): { ok: boolean; reason?: string } {
  const tree = catalog.skillTrees[save.classId];
  const node = tree?.nodes.find((n) => n.id === nodeId);
  if (!tree || !node) return { ok: false, reason: 'Skill node not found for your class.' };
  const learned = new Set(save.skills);
  if (learned.has(nodeId)) return { ok: false, reason: 'Already learned.' };
  if (save.skillPoints < catalog.skillRules.nodePoints) {
    return { ok: false, reason: `Need ${catalog.skillRules.nodePoints} skill point.` };
  }
  if (node.row > 0) {
    const hasPrevRow = tree.nodes.some(
      (n) => n.tree === node.tree && n.row === node.row - 1 && learned.has(n.id)
    );
    if (!hasPrevRow) return { ok: false, reason: `Learn a Row ${node.row} node in this tree first.` };
  }
  if (node.type === 'upgrade' && node.parent && !learned.has(node.parent)) {
    const parentName = tree.nodes.find((n) => n.id === node.parent)?.name ?? node.parent;
    return { ok: false, reason: `Requires ${parentName}.` };
  }
  if (node.type === 'ultimate') {
    const spent = spentPointsInTree(tree, learned, node.tree, catalog.skillRules.nodePoints);
    if (spent < catalog.skillRules.ultimateGatePoints) {
      return {
        ok: false,
        reason: `Requires ${catalog.skillRules.ultimateGatePoints} pts in this tree (${spent}/${catalog.skillRules.ultimateGatePoints}).`,
      };
    }
  }
  return { ok: true };
}

export function canUnlearnNode(
  catalog: MetaCatalog,
  save: MetaSaveState,
  nodeId: string
): { ok: boolean; reason?: string } {
  const tree = catalog.skillTrees[save.classId];
  const node = tree?.nodes.find((n) => n.id === nodeId);
  if (!tree || !node) return { ok: false, reason: 'Node not found.' };
  const learned = new Set(save.skills);
  if (!learned.has(nodeId)) return { ok: false, reason: 'Not learned.' };

  const after = new Set(learned);
  after.delete(nodeId);

  for (const other of tree.nodes) {
    if (!after.has(other.id)) continue;
    if (other.type === 'upgrade' && other.parent === nodeId) {
      return { ok: false, reason: `Unlearn ${other.name} first.` };
    }
    if (other.tree === node.tree && other.row > 0) {
      const hasPrev = tree.nodes.some(
        (n) => n.tree === other.tree && n.row === other.row - 1 && after.has(n.id)
      );
      if (!hasPrev) return { ok: false, reason: `Required for Row ${other.row + 1} (${other.name}).` };
    }
    if (other.tree === node.tree && other.type === 'ultimate') {
      const spent = spentPointsInTree(tree, after, other.tree, catalog.skillRules.nodePoints);
      if (spent < catalog.skillRules.ultimateGatePoints) {
        return { ok: false, reason: `Unlearn ultimate ${other.name} first.` };
      }
    }
  }
  return { ok: true };
}

export function formatSkillMod(
  mod: SkillModDef,
  rules: SkillRulesDef,
  counters: SkillCounterDef[],
  parentName?: string
): string {
  const phrases = rules.phrases;
  const tpl = phrases[`effect.${mod.effect}`] ?? mod.effect.replace(/_/g, ' ');
  const val = mod.value ?? 0;
  const sign = val >= 0 ? '+' : '';
  const pct = Math.round(Math.abs(val) / 10);
  const counterDef = counters.find((c) => c.id === mod.counter);
  const counterLabel = (mod.counter ?? '').replace(/_/g, ' ');
  const durS = ((mod.duration_ticks ?? counterDef?.duration_ticks ?? 0) / 60).toFixed(1).replace(/\.0$/, '');

  let statusText = '';
  if (mod.status) {
    const stTpl = phrases[`status.${mod.status}`] ?? mod.status;
    statusText = stTpl.replace('{pct}', String(pct)).replace('{duration}', durS);
  }

  let line = tpl
    .replace('{sign}', sign)
    .replace('{pct}', String(val < 0 && !tpl.includes('{sign}') ? pct : val >= 0 ? pct : -pct))
    .replace('{value}', String(mod.reaction ? phrases[`reaction.${mod.reaction}`] ?? mod.reaction : val))
    .replace('{s}', (val / 60).toFixed(1).replace(/\.0$/, ''))
    .replace('{m}', (val / 1000).toFixed(1))
    .replace('{counter}', counterLabel)
    .replace('{cap}', String(counterDef?.cap ?? 1))
    .replace('{duration}', durS)
    .replace('{status}', statusText);

  if (mod.on && phrases[`on.${mod.on}`]) line += ` ${phrases[`on.${mod.on}`]}`;
  if (mod.moves === 'parent' && parentName) line += ` with ${parentName}`;
  if (mod.when && mod.when.length > 0) {
    for (const w of mod.when) {
      const wt = phrases[`if.${w.if}`];
      if (!wt) continue;
      const wVal = typeof w.value === 'number' ? w.value : 0;
      const cond = wt
        .replace('{pct}', String(Math.round(wVal / 10)))
        .replace('{value}', String(w.value ?? ''))
        .replace('{m}', (wVal / 1000).toFixed(1))
        .replace('{s}', (wVal / 60).toFixed(1))
        .replace('{counter}', (w.counter ?? '').replace(/_/g, ' '));
      line += ` ${cond}`;
    }
  }
  return line.replace(/\s+/g, ' ').trim();
}

function hashStr(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function currentUtcDay(nowMs = Date.now()): number {
  return Math.floor(nowMs / 86400000);
}

export function currentUtcWeek(nowMs = Date.now()): number {
  return Math.floor((nowMs + 3 * 86400000) / (7 * 86400000));
}

export function drawContracts(pool: ContractDef[], count: number, seedKey: string): ContractDef[] {
  if (pool.length === 0) return [];
  const scored = pool.map((c) => ({ c, h: hashStr(`${seedKey}:${c.id}`) }));
  scored.sort((a, b) => a.h - b.h);
  return scored.slice(0, Math.min(count, scored.length)).map((x) => x.c);
}

export type ItemEquipCategory =
  | 'equip_gear'
  | 'equip_wrong_class'
  | 'equip_utility'
  | 'non_equip_key'
  | 'non_equip_loot';

export interface ItemEquippabilityInfo {
  category: ItemEquipCategory;
  equippable: boolean;
  cssClass: string;
  badgeText: string;
  detailText: string;
  requiredClassLabel?: string;
}

const EQUIP_CLASS_LABELS: Record<string, string> = {
  sword: 'Swordmaster',
  archer: 'Ranger',
  wizard: 'Mage',
  assassin: 'Assassin',
  spear: 'Lancer',
};

const EQUIP_CLASS_SHORT: Record<string, string> = {
  sword: 'SWD',
  archer: 'RNG',
  wizard: 'MGE',
  assassin: 'ASN',
  spear: 'LNC',
};

const GEAR_SLOT_BADGE: Record<string, string> = {
  weapon: 'WPN',
  head: 'HEAD',
  body: 'BODY',
  hands: 'HAND',
  feet: 'FEET',
};

export function classifyItemEquippability(
  item: {
    kind?: string;
    slot?: string;
    wornSlot?: string;
    ownerClass?: string;
    armorClass?: string;
  },
  activeClassId?: ServerClassId
): ItemEquippabilityInfo {
  const rawKind = (item.kind ?? '').toLowerCase();
  const kind = rawKind === 'armor' ? 'armour' : rawKind === 'consumable' ? 'potion' : rawKind;
  const rawSlot = (item.slot ?? item.wornSlot ?? 'none').toLowerCase();
  const slot = rawSlot.startsWith('utility') ? 'utility' : rawSlot;
  const owner = (item.ownerClass ?? '').toLowerCase();

  if (kind === 'potion' || kind === 'gadget' || slot === 'utility' || slot === 'belt') {
    return {
      category: 'equip_utility',
      equippable: true,
      cssClass: 'eq-utility',
      badgeText: 'BELT',
      detailText: 'EQUIPPABLE · BELT UTILITY (1–4)',
    };
  }

  if (kind === 'key') {
    return {
      category: 'non_equip_key',
      equippable: false,
      cssClass: 'eq-key',
      badgeText: 'KEY',
      detailText: 'NOT EQUIPPABLE · RAID KEY',
    };
  }

  if (kind === 'valuable' || slot === 'none' || slot === '' || slot === 'shield') {
    return {
      category: 'non_equip_loot',
      equippable: false,
      cssClass: 'eq-loot',
      badgeText: 'LOOT',
      detailText: 'NOT EQUIPPABLE · SELL / BARTER LOOT',
    };
  }

  if (kind === 'armour' && (slot === 'head' || slot === 'body' || slot === 'hands' || slot === 'feet')) {
    const universal =
      !item.armorClass || item.armorClass.toLowerCase() === 'universal' || owner === 'any' || owner === '';
    if (!universal && activeClassId && owner && owner !== activeClassId) {
      const clsLbl = EQUIP_CLASS_LABELS[owner] ?? owner.toUpperCase();
      const shortLbl = EQUIP_CLASS_SHORT[owner] ?? owner.slice(0, 3).toUpperCase();
      return {
        category: 'equip_wrong_class',
        equippable: false,
        cssClass: 'eq-wrong-class',
        badgeText: `✕${shortLbl}`,
        detailText: `CLASS LOCKED · ${clsLbl.toUpperCase()} ONLY`,
        requiredClassLabel: clsLbl,
      };
    }
    const slotTag = GEAR_SLOT_BADGE[slot] ?? slot.toUpperCase();
    return {
      category: 'equip_gear',
      equippable: true,
      cssClass: 'eq-gear',
      badgeText: slotTag,
      detailText: `EQUIPPABLE · UNIVERSAL ARMOR (${slotTag})`,
    };
  }

  if (kind === 'weapon' || slot === 'weapon') {
    const hasClassReq = Boolean(owner && owner !== 'any');
    const clsLbl = hasClassReq ? (EQUIP_CLASS_LABELS[owner] ?? owner.toUpperCase()) : undefined;
    if (hasClassReq && activeClassId && owner !== activeClassId) {
      const shortLbl = EQUIP_CLASS_SHORT[owner] ?? owner.slice(0, 3).toUpperCase();
      return {
        category: 'equip_wrong_class',
        equippable: false,
        cssClass: 'eq-wrong-class',
        badgeText: `✕${shortLbl}`,
        detailText: `CLASS LOCKED · ${clsLbl!.toUpperCase()} ONLY`,
        requiredClassLabel: clsLbl,
      };
    }
    return {
      category: 'equip_gear',
      equippable: true,
      cssClass: 'eq-gear',
      badgeText: 'WPN',
      detailText: clsLbl ? `EQUIPPABLE · ${clsLbl.toUpperCase()} WEAPON` : 'EQUIPPABLE · WEAPON',
      requiredClassLabel: clsLbl,
    };
  }

  return {
    category: 'non_equip_loot',
    equippable: false,
    cssClass: 'eq-loot',
    badgeText: 'LOOT',
    detailText: 'NOT EQUIPPABLE · SELL / BARTER LOOT',
  };
}

/** What a Scout Roost run returns (item id and count). The Sanctuary screen and the claim both read this. */
export function scoutMissionRewards(hours: 2 | 8, tier: number): Array<{ itemId: string; count: number }> {
  return hours === 8
    ? [
        { itemId: 'healing_potion', count: 2 + tier },
        { itemId: 'vision_flare', count: 2 },
      ]
    : [{ itemId: 'smoke_vial', count: 1 + tier }];
}
