import type { PlayerClassId } from '../sim/types';
import {
  type BarterDef,
  type ClassMetaDef,
  type ClassSkillTreeDef,
  type ContractDef,
  type DurabilityRulesDef,
  type ItemDef,
  type LoyaltyLevelDef,
  type MapDef,
  type MarketRulesDef,
  type MerchantDef,
  type MetaCatalog,
  type ProgressionRulesDef,
  type ServerClassId,
  type SkillCounterDef,
  type SkillModDef,
  type SkillNodeDef,
  type SkillRulesDef,
  type StashRulesDef,
  type VendorTaskDef,
  type WeaponRequisitionDef,
} from './types';

export * from './rules';

export const MAP_DEFS: MapDef[] = [
  {
    id: 'citadel_grounds',
    name: 'Citadel Grounds',
    subtitle: '68m × 68m Open Fortress Courtyard',
    tierLabel: 'T2–T3 · Contested PvPvE',
    recommendedGear: 'Charter / Foundry',
    extractNote: '3 Rifts · 12m Raid · Unlocks @ 3:00',
    description: 'Central Grand Contested Hall flanked by shrines, starter caches, and the Bellwarden Dragonvault. Five perimeter squad starts with fair sightlines.',
  },
  {
    id: 'sunken_vault',
    name: 'Sunken Vault',
    subtitle: 'Catacomb Wings & Boss Sanctum',
    tierLabel: 'T1–T3 · Bellwarden Lair',
    recommendedGear: 'Starter / Fieldwork',
    extractNote: '3 Rifts · 3m Quick Raid · Open Immediately',
    description: 'Perimeter crypt alcoves converging on the Pillar Hall, Reliquary, and Vault Sanctum. Follow the pillars to the Bellwarden.',
  },
  {
    id: 'rupture_camp',
    name: 'Rupture Camp',
    subtitle: 'Outpost Perimeter & Ambush Lanes',
    tierLabel: 'T2 · Fast Skirmish',
    recommendedGear: 'Fieldwork / Charter',
    extractNote: '3 Rifts · 8m Skirmish · Unlocks @ 2:00',
    description: 'Twin southern outposts, crystal shrines, and a central boulder yard tuned for rapid multi-squad skirmishes and quadrant extractions.',
  },
  {
    id: 'rupture_valley',
    name: 'Rupture Valley',
    subtitle: '220m × 220m Macro Frontier · 8 POIs',
    tierLabel: 'T1–T4 · Frontier PvEvP',
    recommendedGear: 'Any (Open Entry)',
    extractNote: 'Staggered Rifts · 12–15m Raid · Frontier Bot-Fill',
    description: 'Macro Frontier map with perimeter spawns, Watchtowers, Chapels, Hollow Groves, and staggered Extraction Rifts around Rupture Heart.',
    allowBotFill: true,
  },
  {
    id: 'obsidian_citadel',
    name: 'Obsidian Citadel',
    subtitle: '240m × 240m High-Risk Fortress · 8 POIs',
    tierLabel: 'T3–T5 · High-Risk PvPvE',
    recommendedGear: 'Any (Open Entry · Verified Raider)',
    extractNote: 'Staggered Rifts · 12–15m Raid · No Bot-Fill',
    description: 'High-Risk fortress for Verified Raiders. Human Solos (12p) and Trios (4–5×3) collide across outer bastions, Bell Sanctum, and staggered Extraction Rifts.',
    highRisk: true,
    verifiedRaiderRequired: true,
    allowBotFill: false,
  },
  {
    id: 'rupture_reaches',
    name: 'Rupture Reaches',
    subtitle: '276m × 276m Paced Frontier · 24 Spawn Pockets',
    tierLabel: 'T1–T4 · Macro PvEvP',
    recommendedGear: 'Any (Open Entry)',
    extractNote: '3 Central Rifts · 20m Raid · Unlocks @ 5:00',
    description: 'Search the cache at your landing. Follow the switchbacks past the guard to the Muster Lanes. Three rifts open in the center.',
    allowBotFill: true,
  },
  {
    id: 'citadel_grounds_2',
    name: 'The Drowned Parish',
    subtitle: 'Bell Court · 5 Squads of 3',
    tierLabel: 'T2–T3 · Flooded Causeways',
    recommendedGear: 'Charter / Foundry',
    extractNote: '3 Rifts · 5 Moored Landings',
    description: 'Flooded timber causeways, ivy-draped courtyards, and five colour-flagged squad landings circling the Bellwarden\'s drowned nave.',
    verifiedRaiderRequired: false,
    allowBotFill: true,
  },
  {
    id: 'summoners_rift',
    name: "Summoner's Rift",
    subtitle: 'Full 3D Lane Arena · 30 Structures',
    tierLabel: 'T1–T3 · Classic 3-Lane PvPvE',
    recommendedGear: 'Any (Open Entry)',
    extractNote: '3 Rifts · Turrets, Inhibitors & Nexuses',
    description: 'Cross the river between the three lanes. Jungle paths lead around the towers.',
    verifiedRaiderRequired: false,
    allowBotFill: true,
  },
];

export function playerClassToServer(cid: PlayerClassId): ServerClassId {
  if (cid === 'z_archer') return 'archer';
  if (cid === 'wizard') return 'wizard';
  return 'sword';
}

export function serverClassToPlayer(cid: ServerClassId): PlayerClassId {
  if (cid === 'archer') return 'z_archer';
  if (cid === 'wizard') return 'wizard';
  return 'player';
}

function parseJsonString<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const isRetiredShield = (id: string, def?: ItemDef): boolean =>
  Boolean(def && !def.quiver && (def.slot === 'shield' || /(?:^|_)(?:shield|buckler|heater)$/.test(id)));

// SPEC-0033 AC-4. Keep the catalog checks in sync with account_trade.cpp read_requisitions.
function parseRequisitions(merchant: Record<string, unknown>, items: ReadonlyMap<string, ItemDef>): WeaponRequisitionDef[] {
  const list = merchant.requisitions;
  if (list === undefined) return [];
  const error = `Invalid requisitions for merchant ${merchant.id}`;
  if (!Array.isArray(list)) throw new Error(error);
  const seen = new Set<string>();
  return list.map((entry: unknown, index): WeaponRequisitionDef => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`${error} at index ${index}`);
    const { item_id: itemId, class_id: classId, min_class_level: minClassLevel, max_rarity: maxRarity = 4 } =
      entry as Record<string, unknown>;
    const item = typeof itemId === 'string' ? items.get(itemId) : undefined;
    if ((classId !== 'sword' && classId !== 'archer' && classId !== 'wizard') || classId !== merchant.specialty ||
        typeof minClassLevel !== 'number' || !Number.isInteger(minClassLevel) || minClassLevel < 1 || minClassLevel > 20 ||
        typeof maxRarity !== 'number' || !Number.isInteger(maxRarity) || maxRarity < 1 || maxRarity > 4 ||
        !item || item.kind !== 'weapon' || item.slot !== 'weapon' || item.ownerClass !== classId ||
        !Number.isFinite(item.value) || item.value <= 0 || !Number.isInteger(item.tier) ||
        item.tier < 1 || item.tier > maxRarity || seen.has(item.id)) {
      throw new Error(`${error} at index ${index}`);
    }
    seen.add(item.id);
    return { classId, minClassLevel, itemId: item.id, maxRarity };
  });
}

export function parseMetaCatalog(posesBundleJson: string): MetaCatalog {
  const bundle = JSON.parse(posesBundleJson) as Record<string, unknown>;
  const itemsDoc = parseJsonString<Record<string, unknown>>(bundle.items, {});
  const balanceDoc = parseJsonString<Record<string, unknown>>(bundle.balance, {});
  const raidDoc = parseJsonString<Record<string, unknown>>(bundle.raid, {});
  const merchantsDoc = parseJsonString<Record<string, unknown>>(bundle.merchants, {});
  const contractsDoc = parseJsonString<Record<string, unknown>>(bundle.contracts, {});
  const tasksDoc = parseJsonString<Record<string, unknown>>(bundle.tasks, {});
  const marketDoc = parseJsonString<Record<string, unknown>>(bundle.market, {});
  const stashDoc = parseJsonString<Record<string, unknown>>(bundle.stash, {});
  const durabilityDoc = parseJsonString<Record<string, unknown>>(bundle.durability, {});
  const progressionDoc = parseJsonString<Record<string, unknown>>(bundle.progression, {});
  const skillRulesDoc = parseJsonString<Record<string, unknown>>(bundle.skill_rules, {});
  const classesDoc = parseJsonString<Record<string, unknown>>(bundle.classes, {});

  const balEconomy = (balanceDoc.economy ?? {}) as Record<string, number>;
  const balPrices = (balanceDoc.prices ?? {}) as Record<string, { value?: number }>;
  const balLoyalty = (balanceDoc.loyalty ?? {}) as Record<string, number>;
  const balMarket = (balanceDoc.market ?? {}) as Record<string, number>;
  const balRaid = (balanceDoc.raid ?? {}) as Record<string, number>;
  const balProg = (balanceDoc.progression ?? {}) as Record<string, unknown>;

  // Items
  const items = new Map<string, ItemDef>();
  const itemList: ItemDef[] = [];
  const rawItems = Array.isArray(itemsDoc.items) ? (itemsDoc.items as Array<Record<string, unknown>>) : [];
  for (const raw of rawItems) {
    const id = String(raw.id ?? '');
    if (!id) continue;
    const balVal = balPrices[id]?.value;
    const value = typeof balVal === 'number' ? balVal : Number(raw.value ?? 0);
    const def: ItemDef = {
      id,
      name: String(raw.name ?? id.replace(/_/g, ' ')),
      kind: String(raw.kind ?? 'unknown'),
      slot: String(raw.slot ?? 'none'),
      rarity: String(raw.rarity ?? 'common'),
      tier: Number(raw.tier ?? 1),
      value,
      massG: Number(raw.mass_g ?? 500),
      stack: Math.max(1, Number(raw.stack ?? 1)),
      ownerClass: String(raw.class ?? ''),
      powers: String(raw.powers ?? ''),
      twoHanded: Boolean(raw.two_handed),
      quiver: Boolean(raw.quiver),
      armorClass: String(raw.armor_class ?? ''),
      marketable: raw.market !== false,
      text: String(raw.text ?? ''),
      stats: (raw.stats ?? {}) as ItemDef['stats'],
    };
    items.set(id, def);
    itemList.push(def);
  }

  // Ensure GDD v1.1 Level-1 Tactical Gadgets (Vision Flare, Smoke Vial) exist cleanly even before Epic 12 items.json edits
  const fallbackGadgets: ItemDef[] = [
    {
      id: 'vision_flare',
      name: 'Vision Flare',
      kind: 'potion',
      slot: 'belt',
      rarity: 'common',
      tier: 1,
      value: 45,
      massG: 250,
      stack: 5,
      ownerClass: 'any',
      powers: '',
      twoHanded: false,
      quiver: false,
      armorClass: '',
      marketable: true,
      text: 'Level-1 flare revealing concealed fog-of-war threats in a 9m radius.',
      stats: {},
    },
    {
      id: 'smoke_vial',
      name: 'Smoke Vial',
      kind: 'potion',
      slot: 'belt',
      rarity: 'common',
      tier: 1,
      value: 40,
      massG: 200,
      stack: 5,
      ownerClass: 'any',
      powers: '',
      twoHanded: false,
      quiver: false,
      armorClass: '',
      marketable: true,
      text: 'Level-1 alchemical veil breaking sniper & ranged line-of-sight.',
      stats: {},
    },
  ];
  for (const g of fallbackGadgets) {
    if (!items.has(g.id)) {
      items.set(g.id, g);
      itemList.push(g);
    }
  }

  const traderStock = new Set<string>(
    Array.isArray(itemsDoc.trader_stock) ? (itemsDoc.trader_stock as string[]) : []
  );
  traderStock.add('vision_flare');
  traderStock.add('smoke_vial');

  // Loyalty levels
  const rawLoyalty = (merchantsDoc.loyalty ?? {}) as Record<string, unknown>;
  const rawLevels = Array.isArray(rawLoyalty.levels) ? (rawLoyalty.levels as Array<Record<string, number>>) : [];
  const defaultSellRate = Number(balEconomy.sell_rate_permille ?? itemsDoc.sell_rate_permille ?? 500);
  const loyaltyLevels: LoyaltyLevelDef[] = rawLevels.map((lv, idx) => ({
    level: idx + 1,
    charLevel: Number(lv.char_level ?? 1),
    spent: Number(lv.spent ?? 0),
    rep: Number(lv.rep ?? 0),
    sellRatePermille: Number(
      balLoyalty[`loyalty.levels[${idx}].sell_rate_permille`] ?? lv.sell_rate_permille ?? defaultSellRate
    ),
  }));
  const loyaltyUnlockTier = Array.isArray(rawLoyalty.unlock_tier)
    ? (rawLoyalty.unlock_tier as number[])
    : [1, 1, 2, 3, 4];

  // Merchants (filter out shields from stock per Riftide no-block/no-shield rule, keep Ranger quivers)
  const rawMerchants = Array.isArray(merchantsDoc.merchants)
    ? (merchantsDoc.merchants as Array<Record<string, unknown>>)
    : [];
  const merchants: MerchantDef[] = rawMerchants.map((m) => {
    const rawStock = Array.isArray(m.stock) ? (m.stock as string[]) : [];
    const filteredStock = rawStock.filter((id) => {
      const def = items.get(id);
      if (!def) return false;
      if (isRetiredShield(id, def)) return false;
      return true;
    });
    const rawBarter = Array.isArray(m.barter) ? (m.barter as BarterDef[]) : [];
    return {
      id: String(m.id ?? ''),
      name: String(m.name ?? ''),
      title: String(m.title ?? ''),
      line: String(m.line ?? ''),
      buys: typeof m.buys === 'string' ? m.buys : undefined,
      specialty: String(m.specialty ?? ''),
      sellsTiers: Array.isArray(m.sells_tiers) ? (m.sells_tiers as number[]) : [1, 2, 3],
      stock: filteredStock,
      deals: Array.isArray(m.deals) ? (m.deals as string[]) : [],
      barter: rawBarter,
      requisitions: parseRequisitions(m, items),
    };
  });
  const merchantById = new Map<string, MerchantDef>();
  for (const m of merchants) merchantById.set(m.id, m);

  // Contracts
  const rawDaily = (contractsDoc.daily ?? {}) as Record<string, unknown>;
  const rawWeekly = (contractsDoc.weekly ?? {}) as Record<string, unknown>;
  const dailyContracts: ContractDef[] = (
    Array.isArray(rawDaily.pool) ? (rawDaily.pool as Array<Record<string, unknown>>) : []
  ).map((c) => ({
    id: String(c.id),
    title: String(c.title),
    kind: c.kind as ContractDef['kind'],
    what: typeof c.what === 'string' ? c.what : undefined,
    n: Number(c.n ?? 1),
    vendor: String(c.vendor),
    gold: Number(c.gold ?? 150),
    rep: Number(c.rep ?? 1),
    cadence: 'daily',
  }));
  const weeklyContracts: ContractDef[] = (
    Array.isArray(rawWeekly.pool) ? (rawWeekly.pool as Array<Record<string, unknown>>) : []
  ).map((c) => ({
    id: String(c.id),
    title: String(c.title),
    kind: c.kind as ContractDef['kind'],
    what: typeof c.what === 'string' ? c.what : undefined,
    n: Number(c.n ?? 1),
    vendor: String(c.vendor),
    gold: Number(c.gold ?? 1000),
    rep: Number(c.rep ?? 5),
    cadence: 'weekly',
  }));

  // Vendor tasks
  const vendorTasks: Record<string, VendorTaskDef[]> = {};
  const rawTaskVendors = (tasksDoc.vendors ?? {}) as Record<string, Array<Record<string, unknown>>>;
  for (const [vendorId, list] of Object.entries(rawTaskVendors)) {
    vendorTasks[vendorId] = (list ?? []).map((t, idx) => ({
      id: String(t.id),
      vendor: vendorId,
      index: idx,
      title: String(t.title),
      kind: t.kind as VendorTaskDef['kind'],
      what: typeof t.what === 'string' ? t.what : undefined,
      n: Number(t.n ?? 1),
      rep: Number(t.rep ?? 3),
      item: String(t.item ?? 'healing_potion'),
    }));
  }

  // Stash rules
  const stash: StashRulesDef = {
    baseSlots: Number(raidDoc.stash_slots ?? 240),
    columns: Number(stashDoc.columns ?? 12),
    maxSlots: Number(stashDoc.max_slots ?? 480),
    upgrades: Array.isArray(stashDoc.upgrades)
      ? (stashDoc.upgrades as StashRulesDef['upgrades'])
      : [],
    vaultTiers: Array.isArray(stashDoc.vault_tiers)
      ? (stashDoc.vault_tiers as StashRulesDef['vaultTiers'])
      : [
          { tier: 1, slots: 80, gold: 0 },
          { tier: 2, slots: 140, gold: 1200 },
          { tier: 3, slots: 220, gold: 3500 },
        ],
  };

  // Market rules
  const market: MarketRulesDef = {
    minLevel: Number(marketDoc.min_level ?? 1),
    minPrice: Number(marketDoc.min_price ?? 1),
    maxPrice: Number(marketDoc.max_price ?? 1000000),
    feePermille: Number(balMarket.fee_permille ?? 50),
    minFee: Number(balMarket.min_fee ?? 5),
    overpriceThreshold: Number(marketDoc.overprice_threshold ?? 4),
    overpriceFeePermille: Number(balMarket.overprice_fee_permille ?? 200),
    listingSlots: Number(balMarket.listing_slots ?? 3),
    listingHours: Number(balMarket.listing_hours ?? 24),
    mailboxDays: Number(marketDoc.mailbox_days ?? 14),
    mailboxWarnDays: Number(marketDoc.mailbox_warn_days ?? 3),
    requireVerifiedRaider: marketDoc.require_verified_raider !== false,
    requireExtracted: marketDoc.require_extracted !== false,
    tradePostTiers: Array.isArray(marketDoc.trade_post_tiers)
      ? (marketDoc.trade_post_tiers as Array<Record<string, unknown>>).map((t) => ({
          tier: Number(t.tier ?? 1),
          listingSlots: Number(t.listing_slots ?? 2),
          taxBps: Number(t.tax_bps ?? 1500),
        }))
      : [
          { tier: 1, listingSlots: 2, taxBps: 1500 },
          { tier: 2, listingSlots: 5, taxBps: 1000 },
          { tier: 3, listingSlots: 10, taxBps: 600 },
        ],
  };

  // Durability rules
  const durability: DurabilityRulesDef = {
    max: Number(durabilityDoc.max ?? 100),
    wearPerRaid: Number(durabilityDoc.wear_per_raid ?? 10),
    repairPermillePerPoint: Number(durabilityDoc.repair_permille_per_point ?? 6),
    maxLossPerRepair: Number(durabilityDoc.max_loss_per_repair ?? 2),
    kinds: Array.isArray(durabilityDoc.kinds) ? (durabilityDoc.kinds as string[]) : ['weapon', 'armour'],
  };

  // Progression rules
  const levelXp = Array.isArray(balProg.level_xp)
    ? (balProg.level_xp as number[])
    : [0, 75, 170, 285, 420, 575, 750, 945, 1160, 1395, 1650, 1925, 2220, 2535, 2870, 3225, 3600, 3995, 4410, 4845];
  const xpKill: Record<string, number> = {};
  for (const [k, v] of Object.entries(balProg)) {
    if (k.startsWith('xp.kill.') && typeof v === 'number') {
      xpKill[k.slice('xp.kill.'.length)] = v;
    }
  }
  const wardRates = progressionDoc.ward_death_permille;
  if (wardRates !== undefined && (!Array.isArray(wardRates) || wardRates.length !== 3 ||
    !wardRates.every(rate => Number.isInteger(rate) && rate >= 0 && rate <= 1000))) {
    throw new Error('Invalid Ward Shrine death XP rates');
  }
  const progression: ProgressionRulesDef = {
    maxLevel: Number(progressionDoc.max_level ?? levelXp.length),
    levelXp,
    pointsPerLevel: Number(balProg.points_per_level ?? 1),
    xpKill,
    xpKillDefault: Number(balProg['xp.kill_default'] ?? 10),
    xpLootCommon: Number(balProg['xp.loot.common'] ?? 2),
    xpLootRare: Number(balProg['xp.loot.rare'] ?? 5),
    xpPlayer: Number(balProg['xp.player'] ?? 50),
    xpExtract: Number(balProg['xp.extract'] ?? 20),
    xpExtractBonusPermille: Number(balProg['xp.extract_bonus_permille'] ?? 500),
    xpKeptOnDeathPermille: Number(balProg['xp.kept_on_death_permille'] ?? 500),
    wardDeathPermille: wardRates ?? [],
  };

  // Skill rules & trees
  const skillRules: SkillRulesDef = {
    nodePoints: Number(skillRulesDoc.node_points ?? 1),
    rowGate: String(skillRulesDoc.row_gate ?? 'previous_row'),
    ultimateGatePoints: Number(skillRulesDoc.ultimate_gate_points ?? 10),
    skillsEpoch: Number(skillRulesDoc.skills_epoch ?? 1),
    phrases: (skillRulesDoc.phrases ?? {}) as Record<string, string>,
  };

  const rawSkillsMap = (bundle.skills ?? {}) as Record<string, string>;
  const parseSkillTree = (fileName: string, classId: ServerClassId): ClassSkillTreeDef => {
    const doc = parseJsonString<Record<string, unknown>>(rawSkillsMap[fileName], {});
    const root = (doc.root ?? {}) as Record<string, unknown>;
    const nodes: SkillNodeDef[] = (
      Array.isArray(doc.nodes) ? (doc.nodes as Array<Record<string, unknown>>) : []
    ).map((n) => ({
      id: String(n.id),
      name: String(n.name ?? n.id),
      tree: String(n.tree ?? ''),
      type: (n.type as SkillNodeDef['type']) ?? 'passive',
      role: typeof n.role === 'string' ? n.role : undefined,
      move: typeof n.move === 'string' ? n.move : undefined,
      parent: typeof n.parent === 'string' ? n.parent : undefined,
      row: Number(n.row ?? 0),
      col: Number(n.col ?? 0),
      icon: typeof n.icon === 'string' ? n.icon : undefined,
      cdProposed: typeof n.cd_proposed === 'number' ? n.cd_proposed : undefined,
      text: String(n.text ?? ''),
      mods: Array.isArray(n.mods) ? (n.mods as SkillModDef[]) : [],
    }));
    return {
      classId,
      id: String(doc.id ?? classId),
      name: String(doc.name ?? classId),
      weapon: String(doc.weapon ?? ''),
      summary: String(doc.summary ?? ''),
      root: {
        id: String(root.id ?? 'root'),
        name: String(root.name ?? ''),
        text: String(root.text ?? ''),
        baseMoves: Array.isArray(root.base_moves) ? (root.base_moves as string[]) : [],
        moves: Array.isArray(root.moves)
          ? (root.moves as Array<{ key: string; name: string; text: string }>)
          : [],
      },
      trees: Array.isArray(doc.trees) ? (doc.trees as ClassSkillTreeDef['trees']) : [],
      counters: Array.isArray(doc.counters) ? (doc.counters as SkillCounterDef[]) : [],
      nodes,
    };
  };

  const skillTrees: Record<ServerClassId, ClassSkillTreeDef> = {
    sword: parseSkillTree('swordmaster.json', 'sword'),
    archer: parseSkillTree('archer.json', 'archer'),
    wizard: parseSkillTree('wizard.json', 'wizard'),
  };

  // Launch Classes (3 only: Swordmaster 2H, Ranger, Mage; no shields)
  const rawClasses = Array.isArray(classesDoc.classes)
    ? (classesDoc.classes as Array<Record<string, unknown>>)
    : [];
  const classes = {} as Record<ServerClassId, ClassMetaDef>;
  for (const cid of ['sword', 'archer', 'wizard'] as ServerClassId[]) {
    const raw = rawClasses.find((c) => c.id === cid) ?? {};
    const startingKit =
      cid === 'sword'
        ? ['charter_longsword']
        : Array.isArray(raw.starting_kit)
          ? (raw.starting_kit as string[])
          : cid === 'archer'
            ? ['delvers_shortbow']
            : ['lampwood_staff'];
    classes[cid] = {
      id: cid,
      playerClassId: serverClassToPlayer(cid),
      label: String(raw.label ?? (cid === 'sword' ? 'Swordmaster' : cid === 'archer' ? 'Ranger' : 'Mage')),
      tagline: String(raw.tagline ?? ''),
      blurb: String(raw.blurb ?? ''),
      startingKit,
      fullKit: Array.isArray(raw.full_kit)
        ? (raw.full_kit as string[]).filter((id) => !isRetiredShield(id, items.get(id)))
        : startingKit,
      secondary: '',
    };
  }

  return {
    items,
    itemList,
    traderStock,
    startingGold: Number(balEconomy.starting_gold ?? itemsDoc.starting_gold ?? 300),
    sellRatePermille: defaultSellRate,
    bagSlots: Number(raidDoc.bag_slots ?? 50),
    weightLimitG: Number(balRaid['weight.limit_g'] ?? 30000),
    weightCapG: Number(balRaid['weight.cap_g'] ?? 42000),
    merchants,
    merchantById,
    loyaltyLevels,
    loyaltyUnlockTier,
    dailyContracts,
    dailyCount: Number(rawDaily.count ?? 3),
    dailyRerollGold: Number(rawDaily.reroll_gold ?? 100),
    weeklyContracts,
    weeklyCount: Number(rawWeekly.count ?? 1),
    vendorTasks,
    stash,
    market,
    durability,
    progression,
    skillRules,
    skillTrees,
    classes,
  };
}

