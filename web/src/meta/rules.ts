import {
  WORN_SLOT_ORDER,
  type ClassSkillTreeDef,
  type ContractDef,
  type GearStatsSummary,
  type LoyaltyLevelDef,
  type MetaCatalog,
  type MetaItemInstance,
  type MetaSaveState,
  type ProgressionRulesDef,
  type ServerClassId,
  type SkillCounterDef,
  type SkillModDef,
  type SkillRulesDef,
  type WornSlotName,
} from './types';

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

export function stashCapacityFor(catalog: MetaCatalog, upgradesMade: number): number {
  let cap = catalog.stash.baseSlots;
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
  if (def.slot === 'shield' && !def.quiver) {
    return { ok: false, reason: 'Shields are retired in Riftide (no blocking).' };
  }
  if (slot === 'shield') {
    if (classId !== 'archer' || !def.quiver) {
      return { ok: false, reason: 'Only Ranger quivers fit the secondary slot.' };
    }
  } else if (slot === 'ring' || slot === 'ring_2') {
    if (def.slot !== 'ring') return { ok: false, reason: `${def.name} is not a ring.` };
  } else if (def.slot !== slot) {
    return { ok: false, reason: `${def.name} cannot be worn in ${slot}.` };
  }
  if (def.ownerClass && def.ownerClass !== 'any' && def.ownerClass !== classId) {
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
    if (inst.dur && inst.dur[0] <= 0) brokenSlots.push(slot);
    if (slot === 'weapon' && def.stats.damage) damagePermille = def.stats.damage;
    if (def.stats.armor) armorRating += def.stats.armor;
    if (slot === 'body') {
      if (def.armorClass === 'heavy') bulkPoints += 5;
      else if (def.armorClass === 'medium') bulkPoints += 3;
      else if (def.armorClass === 'light') bulkPoints += 1;
    }
  }

  for (let i = 0; i < save.bag.length; i++) {
    const inst = save.bag[i];
    if (!inst) continue;
    const def = catalog.items.get(inst.id);
    if (!def) continue;
    carriedGrams += def.massG * inst.count;
    const protectedInSafe = i === 0 && (def.kind === 'valuable' || def.kind === 'key');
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
  const deals = vendor.deals.includes(itemId) || vendor.stock.includes(itemId);
  const sell = deals && def.value > 0 ? Math.floor((def.value * loyalty.currentDef.sellRatePermille) / 1000) : 0;

  const inStock = vendor.stock.includes(itemId) && (catalog.traderStock.size === 0 || catalog.traderStock.has(itemId));
  const tier = Math.max(1, Math.min(5, def.tier || 1));
  const neededLoyalty = catalog.loyaltyUnlockTier[tier - 1] ?? 1;
  const tierAllowed = vendor.sellsTiers.length === 0 || vendor.sellsTiers.includes(tier);

  let canBuy = inStock && tierAllowed && def.value > 0;
  let reason: string | undefined;
  if (!inStock || !tierAllowed || def.value <= 0) {
    canBuy = false;
    reason = 'Not sold by this merchant.';
  } else if (loyalty.level < neededLoyalty) {
    canBuy = false;
    reason = `Requires Loyalty ${neededLoyalty}.`;
  }
  return { buy: def.value, sell, canBuy, canSell: deals && sell > 0, reason };
}

export function computeRepairCost(
  catalog: MetaCatalog,
  item: MetaItemInstance
): { canRepair: boolean; cost: number; missing: number; current: number; max: number; nextMax: number } {
  const def = catalog.items.get(item.id);
  if (!def || def.value <= 0 || !catalog.durability.kinds.includes(def.kind)) {
    return { canRepair: false, cost: 0, missing: 0, current: 100, max: 100, nextMax: 100 };
  }
  const maxD = item.dur ? item.dur[1] : catalog.durability.max;
  const curD = item.dur ? item.dur[0] : maxD;
  const missing = Math.max(0, maxD - curD);
  if (missing <= 0) {
    return { canRepair: false, cost: 0, missing: 0, current: curD, max: maxD, nextMax: maxD };
  }
  const cost = Math.max(1, Math.ceil((def.value * catalog.durability.repairPermillePerPoint * missing) / 1000));
  const nextMax = Math.max(10, maxD - catalog.durability.maxLossPerRepair);
  return { canRepair: true, cost, missing, current: curD, max: maxD, nextMax };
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
