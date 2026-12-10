import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyDeathDurabilityLife,
  applyHeroSwitchBackpackDeposit,
  CANONICAL_CLASS_IDS,
  CANONICAL_RARITY,
  CANONICAL_WORN_SLOT,
  CANONICAL_WORN_SLOT_NAMES,
  canListItemOnMarket,
  CORE_PERK_COUNT,
  CORE_PERK_ID,
  CORE_PERKS,
  DURABILITY_RULES,
  isArmorSlotIndex,
  isSafePocketAllowedKind,
  isUtilitySlotIndex,
  isValidClassId,
  isValidItemLocation,
  ITEM_LOCATIONS,
  MACRO_RAID_LIMITS,
  MAX_MOVE_SPEED_PERK_PERMILLE,
  MAX_PERKS_PER_ITEM,
  MAX_POST_DODGE_SPEED_PERMILLE,
  MAX_POST_DODGE_SPEED_TICKS,
  MYTHIC_PASSIVE_ID,
  MYTHIC_PASSIVES,
  RARITY_NAMES,
  RARITY_TIERS,
  resolveSharedItemExtractedFlag,
  SAFE_POCKET_LIMITS,
} from '../src/shared/phase1Contract';

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CPP_HEADER_PATH = path.join(REPO_ROOT, 'combat_core', 'include', 'combat', 'phase1_contract.h');

function extractStringArray(cpp: string, symbol: string): string[] {
  const re = new RegExp(`${symbol}\\[[^\\]]*\\]\\s*=\\s*\\{([\\s\\S]*?)\\};`);
  const m = cpp.match(re);
  if (!m) throw new Error(`Missing array ${symbol} in phase1_contract.h`);
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

function extractConstInt(cpp: string, symbol: string): number {
  const m = cpp.match(new RegExp(`\\b${symbol}\\s*=\\s*(-?\\d+)\\s*[;,\\n]`));
  if (!m) throw new Error(`Missing integer constant ${symbol} in phase1_contract.h`);
  return Number(m[1]);
}

interface DeployContractModule {
  CANONICAL_CLASS_IDS: readonly string[];
  CANONICAL_WORN_SLOT_NAMES: readonly string[];
  CANONICAL_WORN_SLOT: Record<string, number>;
  CANONICAL_RARITY: Record<string, number>;
  RARITY_NAMES: readonly string[];
  RARITY_BASE_PERMILLE: Record<number, number>;
  RARITY_PERK_SLOTS: Record<number, number>;
  CORE_PERK_ID: Record<string, number>;
  CORE_PERK_KEYS: readonly string[];
  CORE_PERK_COUNT: number;
  MAX_PERKS_PER_ITEM: number;
  MAX_MOVE_SPEED_PERK_PERMILLE: number;
  MAX_POST_DODGE_SPEED_PERMILLE: number;
  MAX_POST_DODGE_SPEED_TICKS: number;
  MYTHIC_PASSIVE_ID: Record<string, number>;
  MYTHIC_PASSIVE_NAMES: readonly string[];
  DURABILITY_RULES: Record<string, number>;
  SAFE_POCKET_LIMITS: Record<string, number>;
  ITEM_LOCATIONS: readonly string[];
  MACRO_RAID_LIMITS: Record<string, number>;
  isSafePocketAllowedKind: (kind: string) => boolean;
  canListItemOnMarket: (p: Record<string, unknown>) => { ok: boolean; reason?: string };
  applyDeathDurabilityLife: (p: { livesRemaining: number; survived: boolean }) => {
    livesRemaining: number;
    shattered: boolean;
  };
  resolveSharedItemExtractedFlag: (p: Record<string, unknown>) => boolean;
  applyHeroSwitchBackpackDeposit: (
    items: Array<Record<string, unknown>>,
    fromClassId: string,
    start?: number
  ) => Array<Record<string, unknown>>;
}

describe('Phase 1 Frozen Shared Contract parity (C++20 <-> TypeScript <-> Node ESM)', () => {
  it('matches all enums, arrays, caps, and slot rules across C++, TS, and deploy ESM', async () => {
    const cpp = fs.readFileSync(CPP_HEADER_PATH, 'utf8');
    // @ts-expect-error -- runtime ESM helper outside web/ tsconfig root
    const deploy = (await import('../../deploy/phase1-contract.mjs')) as DeployContractModule;

    // 1. Classes
    const cppClasses = extractStringArray(cpp, 'kCanonicalClassIds');
    expect(cppClasses).toEqual(['sword', 'archer', 'wizard']);
    expect([...CANONICAL_CLASS_IDS]).toEqual(cppClasses);
    expect([...deploy.CANONICAL_CLASS_IDS]).toEqual(cppClasses);
    expect(isValidClassId('sword')).toBe(true);
    expect(isValidClassId('assassin')).toBe(false);

    // 2. Worn Loadout Slots (0..8)
    const cppSlots = extractStringArray(cpp, 'kCanonicalWornSlotNames');
    expect(cppSlots).toEqual([
      'weapon',
      'head',
      'body',
      'hands',
      'feet',
      'utility_1',
      'utility_2',
      'utility_3',
      'utility_4',
    ]);
    expect([...CANONICAL_WORN_SLOT_NAMES]).toEqual(cppSlots);
    expect([...deploy.CANONICAL_WORN_SLOT_NAMES]).toEqual(cppSlots);
    expect(CANONICAL_WORN_SLOT.COUNT).toBe(9);
    expect(deploy.CANONICAL_WORN_SLOT.COUNT).toBe(9);
    expect(extractConstInt(cpp, 'CANONICAL_WORN_SLOT_COUNT')).toBe(9);

    for (let i = 1; i <= 4; i++) expect(isArmorSlotIndex(i)).toBe(true);
    expect(isArmorSlotIndex(0)).toBe(false);
    expect(isArmorSlotIndex(5)).toBe(false);
    for (let i = 5; i <= 8; i++) expect(isUtilitySlotIndex(i)).toBe(true);
    expect(isUtilitySlotIndex(4)).toBe(false);

    // 3. 5 Rarity Tiers
    const cppRarities = extractStringArray(cpp, 'kRarityNames');
    expect(cppRarities).toEqual(['common', 'uncommon', 'magic', 'rare', 'mythic']);
    expect([...RARITY_NAMES]).toEqual(cppRarities);
    expect([...deploy.RARITY_NAMES]).toEqual(cppRarities);
    expect(CANONICAL_RARITY.COMMON).toBe(1);
    expect(CANONICAL_RARITY.MYTHIC).toBe(5);
    expect(deploy.CANONICAL_RARITY.COMMON).toBe(1);
    expect(deploy.CANONICAL_RARITY.MYTHIC).toBe(5);
    expect(RARITY_TIERS[1].basePermille).toBe(1000);
    expect(RARITY_TIERS[5].basePermille).toBe(1280);
    expect(RARITY_TIERS[5].perkSlots).toBe(3);
    expect(RARITY_TIERS[5].hasMythicPassive).toBe(true);
    expect(deploy.RARITY_BASE_PERMILLE[5]).toBe(1280);
    expect(deploy.RARITY_PERK_SLOTS[4]).toBe(3);

    // 4. Deterministic Core Perks (1..10) & Mobility Caps
    const cppPerks = extractStringArray(cpp, 'kCorePerkKeys');
    expect(cppPerks).toHaveLength(10);
    expect([...deploy.CORE_PERK_KEYS]).toEqual(cppPerks);
    for (let i = 1; i <= 10; i++) {
      expect(CORE_PERKS[i as keyof typeof CORE_PERKS].key).toBe(cppPerks[i - 1]);
    }
    expect(CORE_PERK_COUNT).toBe(extractConstInt(cpp, 'kCorePerkCount'));
    expect(MAX_PERKS_PER_ITEM).toBe(extractConstInt(cpp, 'kMaxPerksPerItem'));
    expect(MAX_MOVE_SPEED_PERK_PERMILLE).toBe(extractConstInt(cpp, 'kMaxMoveSpeedPerkPermille'));
    expect(MAX_POST_DODGE_SPEED_PERMILLE).toBe(extractConstInt(cpp, 'kMaxPostDodgeSpeedPermille'));
    expect(MAX_POST_DODGE_SPEED_TICKS).toBe(extractConstInt(cpp, 'kMaxPostDodgeSpeedTicks'));
    expect(deploy.MAX_MOVE_SPEED_PERK_PERMILLE).toBe(MAX_MOVE_SPEED_PERK_PERMILLE);
    expect(deploy.MAX_POST_DODGE_SPEED_PERMILLE).toBe(MAX_POST_DODGE_SPEED_PERMILLE);
    expect(deploy.MAX_POST_DODGE_SPEED_TICKS).toBe(MAX_POST_DODGE_SPEED_TICKS);
    expect(CORE_PERK_ID.MOVE_SPEED_AFTER_DODGE).toBe(10);
    expect(deploy.CORE_PERK_ID.MOVE_SPEED_AFTER_DODGE).toBe(10);

    // 5. Mythic Passives (1..3)
    const cppMythics = extractStringArray(cpp, 'kMythicPassiveNames');
    expect(cppMythics).toEqual(['spellblade', 'phantom_step', 'rift_executioner']);
    expect([...deploy.MYTHIC_PASSIVE_NAMES]).toEqual(cppMythics);
    expect(MYTHIC_PASSIVES[1].key).toBe('spellblade');
    expect(MYTHIC_PASSIVES[2].key).toBe('phantom_step');
    expect(MYTHIC_PASSIVES[3].key).toBe('rift_executioner');
    expect(MYTHIC_PASSIVE_ID.RIFT_EXECUTIONER).toBe(3);
    expect(deploy.MYTHIC_PASSIVE_ID.RIFT_EXECUTIONER).toBe(3);

    // 6. Durability Lives & Safe Pocket limits
    expect(DURABILITY_RULES.MIN_LIVES).toBe(extractConstInt(cpp, 'kMinDurabilityLives'));
    expect(DURABILITY_RULES.MAX_LIVES).toBe(extractConstInt(cpp, 'kMaxDurabilityLives'));
    expect(DURABILITY_RULES.DEATH_LIFE_LOSS).toBe(extractConstInt(cpp, 'kDeathLifeLoss'));
    expect(DURABILITY_RULES.EXTRACT_LIFE_LOSS).toBe(extractConstInt(cpp, 'kExtractLifeLoss'));
    expect(SAFE_POCKET_LIMITS.MIN_SLOTS).toBe(extractConstInt(cpp, 'kMinSafePocketSlots'));
    expect(SAFE_POCKET_LIMITS.MAX_SLOTS).toBe(extractConstInt(cpp, 'kMaxSafePocketSlots'));
    expect(deploy.DURABILITY_RULES.MAX_LIVES).toBe(4);
    expect(deploy.SAFE_POCKET_LIMITS.MAX_SLOTS).toBe(3);

    // 7. Item Locations & Raid Limits
    const cppLocs = extractStringArray(cpp, 'kItemLocations');
    expect(cppLocs).toEqual([
      'stash',
      'market',
      'mailbox',
      'class_worn',
      'class_bag',
      'safe_pocket',
      'escrow',
    ]);
    expect([...ITEM_LOCATIONS]).toEqual(cppLocs);
    expect([...deploy.ITEM_LOCATIONS]).toEqual(cppLocs);
    expect(isValidItemLocation('safe_pocket')).toBe(true);
    expect(isValidItemLocation('vault')).toBe(false);

    expect(MACRO_RAID_LIMITS.ENGINE_MAX_PLAYERS).toBe(extractConstInt(cpp, 'kEngineMaxPlayers'));
    expect(MACRO_RAID_LIMITS.SOLOS_PLAYERS).toBe(extractConstInt(cpp, 'kSolosPlayers'));
    expect(MACRO_RAID_LIMITS.TRIOS_SQUAD_SIZE).toBe(extractConstInt(cpp, 'kTriosSquadSize'));
    expect(MACRO_RAID_LIMITS.TRIOS_MIN_SQUADS).toBe(extractConstInt(cpp, 'kTriosMinSquads'));
    expect(MACRO_RAID_LIMITS.TRIOS_MAX_SQUADS).toBe(extractConstInt(cpp, 'kTriosMaxSquads'));
    expect(MACRO_RAID_LIMITS.MIN_DURATION_S).toBe(extractConstInt(cpp, 'kRaidMinDurationS'));
    expect(MACRO_RAID_LIMITS.MAX_DURATION_S).toBe(extractConstInt(cpp, 'kRaidMaxDurationS'));
    expect(deploy.MACRO_RAID_LIMITS).toEqual(MACRO_RAID_LIMITS);
  });

  it('enforces Safe Pocket, Extracted Market rules, Death-Only Lives, and Hero-Switch bag deposit identically in TS and deploy', async () => {
    // @ts-expect-error -- runtime ESM helper outside web/ tsconfig root
    const deploy = (await import('../../deploy/phase1-contract.mjs')) as DeployContractModule;

    // Safe Pocket bans weapons and armor
    for (const kind of ['weapon', 'armour', 'armor', 'shield']) {
      expect(isSafePocketAllowedKind(kind)).toBe(false);
      expect(deploy.isSafePocketAllowedKind(kind)).toBe(false);
    }
    for (const kind of ['potion', 'valuable', 'key', 'gadget']) {
      expect(isSafePocketAllowedKind(kind)).toBe(true);
      expect(deploy.isSafePocketAllowedKind(kind)).toBe(true);
    }

    // Market requires Verified Raider + Extracted
    expect(canListItemOnMarket({ extracted: false, verifiedRaider: true }).ok).toBe(false);
    expect(canListItemOnMarket({ extracted: true, verifiedRaider: false }).ok).toBe(false);
    expect(canListItemOnMarket({ extracted: true, verifiedRaider: true, location: 'stash' }).ok).toBe(true);
    expect(deploy.canListItemOnMarket({ extracted: false, verifiedRaider: true }).ok).toBe(false);
    expect(deploy.canListItemOnMarket({ extracted: true, verifiedRaider: true, location: 'stash' }).ok).toBe(true);

    // Death-Only Durability Lives
    expect(applyDeathDurabilityLife({ livesRemaining: 3, survived: true })).toEqual({
      livesRemaining: 3,
      shattered: false,
    });
    expect(applyDeathDurabilityLife({ livesRemaining: 3, survived: false })).toEqual({
      livesRemaining: 2,
      shattered: false,
    });
    expect(applyDeathDurabilityLife({ livesRemaining: 1, survived: false })).toEqual({
      livesRemaining: 0,
      shattered: true,
    });
    expect(deploy.applyDeathDurabilityLife({ livesRemaining: 1, survived: false })).toEqual({
      livesRemaining: 0,
      shattered: true,
    });

    // Extracted tag on death Safe Pocket vs Vault drop vs Same-raid squadmate drop
    expect(
      resolveSharedItemExtractedFlag({
        extractedAlive: true,
        savedInSafePocketOnDeath: true,
        broughtFromVaultAndDroppedToSquadmate: false,
        foundInSameRaidAndSharedWithSquadmate: false,
      })
    ).toBe(false);
    expect(
      resolveSharedItemExtractedFlag({
        extractedAlive: true,
        savedInSafePocketOnDeath: false,
        broughtFromVaultAndDroppedToSquadmate: true,
        foundInSameRaidAndSharedWithSquadmate: false,
      })
    ).toBe(false);
    expect(
      resolveSharedItemExtractedFlag({
        extractedAlive: true,
        savedInSafePocketOnDeath: false,
        broughtFromVaultAndDroppedToSquadmate: false,
        foundInSameRaidAndSharedWithSquadmate: true,
      })
    ).toBe(true);

    // Hero switch preserves class_worn & utility_1..4, deposits class_bag -> stash
    const sampleItems = [
      { uid: '1', location: 'class_worn' as const, classId: 'sword' as const, slotIndex: 0, defId: 'charter_longsword' },
      { uid: '2', location: 'class_worn' as const, classId: 'sword' as const, slotIndex: 5, defId: 'vision_flare' },
      { uid: '3', location: 'class_bag' as const, classId: 'sword' as const, slotIndex: 0, defId: 'gilded_seal' },
      { uid: '4', location: 'stash' as const, classId: null, slotIndex: 0, defId: 'silver_chalice' },
    ];
    const switchedTs = applyHeroSwitchBackpackDeposit(sampleItems, 'sword');
    expect(switchedTs.find((x) => x.uid === '1')?.location).toBe('class_worn');
    expect(switchedTs.find((x) => x.uid === '2')?.location).toBe('class_worn');
    expect(switchedTs.find((x) => x.uid === '3')).toMatchObject({ location: 'stash', classId: null, slotIndex: 1 });

    const switchedDeploy = deploy.applyHeroSwitchBackpackDeposit(sampleItems, 'sword');
    expect(switchedDeploy.find((x) => x.uid === '3')).toMatchObject({ location: 'stash', classId: null, slotIndex: 1 });
  });
});
