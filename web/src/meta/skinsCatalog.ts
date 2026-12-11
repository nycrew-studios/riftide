import type { ServerClassId } from './types';

export type CosmeticSkinRarity = 'standard' | 'artisan' | 'relic';

export interface CosmeticSkinPalette {
  /** Primary armor/robe cloth color for UI crest & rig torso */
  primary: string;
  /** Secondary cloak/trim color */
  secondary: string;
  /** Metallic/brass highlight accent */
  accent: string;
  /** Weapon blade/limb/shaft tint */
  weaponTint: string;
  /** Emissive arcane/rune/ember glow */
  emissiveTint: string;
}

export type CosmeticSkinSource = 'starter' | 'store' | 'mastery' | 'prestige';

export interface CosmeticSkinDef {
  id: string;
  classId: ServerClassId;
  name: string;
  title: string;
  rarity: CosmeticSkinRarity;
  /** How the player gets it. Mastery and prestige skins are earn-only and never sold (GDD §8.2). */
  source: CosmeticSkinSource;
  /** Store price. `null` until pricing is decided (SPEC-0016 §8); never gold. */
  price: null;
  lore: string;
  /** Multiplicative tint applied to 3D GLTF body materials (#ffffff = unmodified original) */
  bodyTintHex: string;
  /** Multiplicative tint applied to 3D weapon mesh materials */
  weaponTintHex: string;
  /** Optional subtle emissive tint on weapon accents */
  emissiveHex: string;
  emissiveBoost: number;
  palette: CosmeticSkinPalette;
}

export const COSMETIC_SKINS: CosmeticSkinDef[] = [
  // ---- Swordmaster (2H Heavy Longsword) ----
  {
    id: 'sword:default',
    classId: 'sword',
    name: 'Charter Vanguard',
    title: 'Standard Issue Plate',
    rarity: 'standard',
    source: 'starter',
    price: null,
    lore: 'Oiled gunmetal steel and Charter brass worn by sworn raiders of the Sanctuary.',
    bodyTintHex: '#ffffff',
    weaponTintHex: '#ffffff',
    emissiveHex: '#e6b868',
    emissiveBoost: 0.12,
    palette: {
      primary: '#2c303a',
      secondary: '#6b3a2e',
      accent: '#e2b86b',
      weaponTint: '#d8dee8',
      emissiveTint: '#f0b85a',
    },
  },
  {
    id: 'sword:crimson_oath',
    classId: 'sword',
    name: 'Crimson Oathbreaker',
    title: 'Blood-Quenched Coat',
    rarity: 'artisan',
    source: 'starter',
    price: null,
    lore: 'Quenched in hearth-cinder beneath the Foundry Houses; a dark carmine surcoat feared in the Hall.',
    bodyTintHex: '#d48a84',
    weaponTintHex: '#f0a692',
    emissiveHex: '#ff5238',
    emissiveBoost: 0.35,
    palette: {
      primary: '#5a1e24',
      secondary: '#261418',
      accent: '#e86a4c',
      weaponTint: '#e29682',
      emissiveTint: '#ff5a3c',
    },
  },
  {
    id: 'sword:gilded_warden',
    classId: 'sword',
    name: 'Gilded Belfry Warden',
    title: 'Ceremonial Sun-Brass',
    rarity: 'relic',
    source: 'store',
    price: null,
    lore: 'Burnished gold leaf hammered over bell-bronze. Zero extra armour — pure prestige in the deep.',
    bodyTintHex: '#f2d99b',
    weaponTintHex: '#ffe39c',
    emissiveHex: '#ffd166',
    emissiveBoost: 0.42,
    palette: {
      primary: '#6d5428',
      secondary: '#f0e2c2',
      accent: '#ffd166',
      weaponTint: '#ffe49e',
      emissiveTint: '#ffcf5c',
    },
  },
  {
    id: 'sword:ash_revenant',
    classId: 'sword',
    name: 'Ashen Revenant',
    title: 'Frost-Slate Mantle',
    rarity: 'artisan',
    source: 'store',
    price: null,
    lore: 'Pale glacial slate dusted with rift-ash, woven for silent flankers in the Sunken Vault.',
    bodyTintHex: '#9ec4d4',
    weaponTintHex: '#b8e8f5',
    emissiveHex: '#5ce1e6',
    emissiveBoost: 0.38,
    palette: {
      primary: '#263845',
      secondary: '#5b7c8d',
      accent: '#7de2e8',
      weaponTint: '#c2edf7',
      emissiveTint: '#5ce1e6',
    },
  },

  // ---- Ranger (Bow) ----
  {
    id: 'archer:default',
    classId: 'archer',
    name: 'Verdant Huntress',
    title: 'Charter Stalker Leathers',
    rarity: 'standard',
    source: 'starter',
    price: null,
    lore: 'Supple forest-dyed hides and ash-limbed bows issued to the outer palisade scouts.',
    bodyTintHex: '#ffffff',
    weaponTintHex: '#ffffff',
    emissiveHex: '#5fd492',
    emissiveBoost: 0.14,
    palette: {
      primary: '#244736',
      secondary: '#4a3828',
      accent: '#5fd492',
      weaponTint: '#8ad4a4',
      emissiveTint: '#52e096',
    },
  },
  {
    id: 'archer:autumn_stalker',
    classId: 'archer',
    name: 'Autumn Stalker',
    title: 'Russet Briar Cloak',
    rarity: 'artisan',
    source: 'starter',
    price: null,
    lore: 'Dyed in dried marigold and smoked cedar to melt into the warm torchlight of the Citadel.',
    bodyTintHex: '#e2ae7e',
    weaponTintHex: '#f0bc84',
    emissiveHex: '#ff9b42',
    emissiveBoost: 0.32,
    palette: {
      primary: '#6b361f',
      secondary: '#3a2419',
      accent: '#f09f4c',
      weaponTint: '#e8b67d',
      emissiveTint: '#ff9b42',
    },
  },
  {
    id: 'archer:nightshade',
    classId: 'archer',
    name: 'Nightshade Scout',
    title: 'Moonlit Indigo Weave',
    rarity: 'relic',
    source: 'store',
    price: null,
    lore: 'Stitched under a sunless rift with iridescent indigo thread and obsidian arrow-nocks.',
    bodyTintHex: '#9c92d8',
    weaponTintHex: '#b8a8ff',
    emissiveHex: '#9f7aea',
    emissiveBoost: 0.4,
    palette: {
      primary: '#25214a',
      secondary: '#43356b',
      accent: '#b494ff',
      weaponTint: '#c4b2ff',
      emissiveTint: '#a78bfa',
    },
  },
  {
    id: 'archer:frostpine',
    classId: 'archer',
    name: 'Frostpine Tracker',
    title: 'Glacial Silver-Teal',
    rarity: 'artisan',
    source: 'store',
    price: null,
    lore: 'Pale pine-needle grey and hoarfrost trim favoured by solo runners of the Rupture Camp.',
    bodyTintHex: '#a4d4d2',
    weaponTintHex: '#c6f0ee',
    emissiveHex: '#67e8f9',
    emissiveBoost: 0.35,
    palette: {
      primary: '#23424a',
      secondary: '#628a94',
      accent: '#82eef5',
      weaponTint: '#cceef0',
      emissiveTint: '#67e8f9',
    },
  },

  // ---- Mage (Staff) ----
  {
    id: 'wizard:default',
    classId: 'wizard',
    name: 'Amethyst Scholar',
    title: 'Collegium Violet Robes',
    rarity: 'standard',
    source: 'starter',
    price: null,
    lore: 'Silver-hemmed violet vestments worn by licensed arcanists of the Riftide Collegium.',
    bodyTintHex: '#ffffff',
    weaponTintHex: '#ffffff',
    emissiveHex: '#8d8aff',
    emissiveBoost: 0.16,
    palette: {
      primary: '#35275c',
      secondary: '#1e1b33',
      accent: '#9c92ff',
      weaponTint: '#b8b0ff',
      emissiveTint: '#8d8aff',
    },
  },
  {
    id: 'wizard:cinder_pyromancer',
    classId: 'wizard',
    name: 'Cinder Pyromancer',
    title: 'Volcanic Hearth Vestments',
    rarity: 'artisan',
    source: 'starter',
    price: null,
    lore: 'Charred basalt silk lined with ember-gold embroidery that shimmers around every cast.',
    bodyTintHex: '#e2987c',
    weaponTintHex: '#ffb07c',
    emissiveHex: '#ff6b35',
    emissiveBoost: 0.42,
    palette: {
      primary: '#521e1b',
      secondary: '#261414',
      accent: '#ff8a4c',
      weaponTint: '#ffb27a',
      emissiveTint: '#ff6b35',
    },
  },
  {
    id: 'wizard:astral_archivist',
    classId: 'wizard',
    name: 'Astral Archivist',
    title: 'Starlight Cobalt Mantle',
    rarity: 'relic',
    source: 'store',
    price: null,
    lore: 'Charted with brass astrolabe rings and deep midnight cobalt ink from the High Archive.',
    bodyTintHex: '#8db8f2',
    weaponTintHex: '#a8d4ff',
    emissiveHex: '#60a5fa',
    emissiveBoost: 0.45,
    palette: {
      primary: '#1b3159',
      secondary: '#101d36',
      accent: '#f0c975',
      weaponTint: '#9acbff',
      emissiveTint: '#60a5fa',
    },
  },
  {
    id: 'wizard:verdigris_alchemist',
    classId: 'wizard',
    name: 'Verdigris Alchemist',
    title: 'Patina Copper & Jade',
    rarity: 'artisan',
    source: 'store',
    price: null,
    lore: 'Tarnished sea-copper brocade steeped in lampmoss tincture; unmistakably distinct in the dark.',
    bodyTintHex: '#8ad4b0',
    weaponTintHex: '#9ef2c8',
    emissiveHex: '#34d399',
    emissiveBoost: 0.4,
    palette: {
      primary: '#1f473a',
      secondary: '#52402b',
      accent: '#5ce6b0',
      weaponTint: '#98f0c4',
      emissiveTint: '#34d399',
    },
  },
];

export const DEFAULT_EQUIPPED_SKINS: Record<ServerClassId, string> = {
  sword: 'sword:default',
  archer: 'archer:default',
  wizard: 'wizard:default',
};

export const DEFAULT_UNLOCKED_SKINS: string[] = COSMETIC_SKINS.filter((s) => s.source === 'starter').map(
  (s) => s.id
);

const SKIN_MAP = new Map<string, CosmeticSkinDef>(COSMETIC_SKINS.map((s) => [s.id, s]));

export function getSkinById(skinId: string | undefined | null): CosmeticSkinDef | undefined {
  if (!skinId) return undefined;
  return SKIN_MAP.get(skinId);
}

export function getSkinsForClass(classId: ServerClassId): CosmeticSkinDef[] {
  return COSMETIC_SKINS.filter((s) => s.classId === classId);
}

export function resolveEquippedSkinId(
  classId: ServerClassId,
  equippedSkins?: Partial<Record<ServerClassId, string>> | null
): string {
  const candidate = equippedSkins?.[classId];
  const def = candidate ? SKIN_MAP.get(candidate) : undefined;
  if (def && def.classId === classId) return def.id;
  return DEFAULT_EQUIPPED_SKINS[classId];
}

/** One line on how to get a skin you do not own (UI text and `equipSkin` refusals). */
export function skinAcquireHint(source: CosmeticSkinSource): string {
  switch (source) {
    case 'store':
      return 'Get it in the Store.';
    case 'mastery':
      return 'Reach Class Mastery 20 · earn only.';
    case 'prestige':
      return 'Season prestige · earn only.';
    case 'starter':
      return 'Starter skins come with the class.';
  }
}

/** Short "how to get it" label for a skin you do not own (picker and Store rows). */
export function skinSourceLabel(source: CosmeticSkinSource): string {
  switch (source) {
    case 'store':
      return 'In the Store';
    case 'mastery':
      return 'Class Lv 20 mastery · earn only';
    case 'prestige':
      return 'Season prestige · earn only';
    case 'starter':
      return 'Starter';
  }
}
