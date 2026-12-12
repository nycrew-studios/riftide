import type { ItemDef, ServerClassId } from '../meta/types';
import type { PlayerClassId } from '../sim/types';

/**
 * Painted UI art registry (hero splash art, ability icons, item icons, map cards, backdrops).
 * Every file is rendered by `web/tools/generate_ui_art.py` from `web/tools/ui_art_manifest.json`
 * into `web/public/ui/`. Presentation only: no gameplay rule ever reads from this module.
 */
const ART_BASE = './ui/';

export function artUrl(path: string): string {
  return `${ART_BASE}${path}`;
}

export const UI_ART = {
  emblem: artUrl('emblem.webp'),
  bgTitle: artUrl('bg/title.webp'),
  bgSanctuary: artUrl('bg/guildhall.webp'),
  settleExtracted: artUrl('bg/settle_extracted.webp'),
  settleFallen: artUrl('bg/settle_fallen.webp'),
} as const;

/* ─── Heroes ─── */

export function heroSplashUrl(classId: ServerClassId): string {
  return artUrl(`heroes/${classId}.webp`);
}

export function heroPortraitUrl(classId: ServerClassId): string {
  return artUrl(`heroes/${classId}_portrait.webp`);
}

/* ─── Abilities ─── */

export type SkillSlot = 'q' | 'w' | 'e' | 'r';

/** Skill-tree active ids (plus the per-class `heavy_*` W attack) that have painted icons. */
const SKILL_ART_IDS = new Set([
  'heavy_sword',
  'leaping_strike',
  'whirling_blade',
  'reverse_stab',
  'shield_rush',
  'guard_break',
  'sovereign_judgement',
  'heavy_archer',
  'piercing_arrow',
  'cyclone_draw',
  'wind_leap',
  'bramble_snare',
  'nature_barrage',
  'camouflage',
  'heavy_wizard',
  'starburst_fan',
  'celestial_beam',
  'starfall_cataclysm',
  'void_singularity',
  'sanctuary_nova',
  'astral_step',
]);

/** Icon shown for a slot when the player has not bound a Skill Tree active to it. */
const DEFAULT_SLOT_SKILLS: Record<PlayerClassId, Record<SkillSlot, string>> = {
  player: { q: 'leaping_strike', w: 'heavy_sword', e: 'sovereign_judgement', r: 'whirling_blade' },
  z_archer: { q: 'piercing_arrow', w: 'heavy_archer', e: 'wind_leap', r: 'nature_barrage' },
  wizard: { q: 'starfall_cataclysm', w: 'heavy_wizard', e: 'astral_step', r: 'sanctuary_nova' },
};

export function hasSkillArt(skillId: string | null | undefined): boolean {
  return Boolean(skillId) && SKILL_ART_IDS.has(skillId as string);
}

/** Resolves the art id for a HUD slot: the bound skill when it has art, else the class default. */
export function slotSkillArtId(
  classId: PlayerClassId,
  slot: SkillSlot,
  boundSkillId?: string | null
): string {
  if (slot !== 'w' && hasSkillArt(boundSkillId)) return boundSkillId as string;
  return DEFAULT_SLOT_SKILLS[classId][slot];
}

export function skillArtUrl(skillId: string): string {
  return artUrl(`skills/${skillId}.webp`);
}

export function skillArtImg(skillId: string, size: number, extraClass = ''): string {
  return `<img class="rf-skill-art${extraClass ? ` ${extraClass}` : ''}" src="${skillArtUrl(skillId)}" width="${size}" height="${size}" alt="" draggable="false" decoding="sync" />`;
}

/* ─── Items ─── */

export type ItemArtKey =
  | 'sword'
  | 'dagger'
  | 'spear'
  | 'bow'
  | 'staff'
  | 'quiver'
  | 'shield'
  | 'potion'
  | 'key'
  | 'chalice'
  | 'seal'
  | 'relic'
  | 'gem'
  | 'helm'
  | 'hood'
  | 'cuirass'
  | 'tunic'
  | 'legs'
  | 'gloves'
  | 'boots'
  | 'cloak'
  | 'necklace'
  | 'ring'
  | 'crate';

const CLOTH_HEAD = /hood|circlet|cap|headpiece/;
const CLOTH_BODY = /robe|vestment|outfit|jerkin|jack|coat|leathers/;

export function itemArtKey(def?: ItemDef | null, fallbackKind = '', fallbackSlot = ''): ItemArtKey {
  const kind = def?.kind ?? fallbackKind;
  const slot = def?.slot ?? fallbackSlot;
  const id = def?.id ?? '';

  if (kind === 'weapon') {
    if (def?.powers === 'arrow' || id.includes('bow')) return 'bow';
    if (def?.powers === 'arcane' || id.includes('staff') || id.includes('rod')) return 'staff';
    if (id.includes('dagger') || id.includes('stiletto')) return 'dagger';
    if (id.includes('spear') || id.includes('partisan')) return 'spear';
    return 'sword';
  }
  if (def?.quiver || id.includes('quiver')) return 'quiver';
  if (kind === 'potion') return 'potion';
  if (kind === 'key') return 'key';
  if (kind === 'valuable') {
    if (id.includes('chalice')) return 'chalice';
    if (id.includes('seal')) return 'seal';
    if (id.includes('relic')) return 'relic';
    return 'gem';
  }
  switch (slot) {
    case 'head':
      return CLOTH_HEAD.test(id) ? 'hood' : 'helm';
    case 'body':
      return CLOTH_BODY.test(id) ? 'tunic' : 'cuirass';
    case 'legs':
      return 'legs';
    case 'hands':
      return 'gloves';
    case 'feet':
      return 'boots';
    case 'back':
      return 'cloak';
    case 'necklace':
      return 'necklace';
    case 'ring':
    case 'ring_2':
      return 'ring';
    case 'shield':
      return 'shield';
    default:
      return 'crate';
  }
}

export function itemArtUrl(key: ItemArtKey): string {
  return artUrl(`items/${key}.webp`);
}

export function itemArtImg(
  def?: ItemDef | null,
  fallbackKind = '',
  fallbackSlot = '',
  size = 32
): string {
  const key = itemArtKey(def, fallbackKind, fallbackSlot);
  return `<img class="rf-item-art rf-item-${key}" src="${itemArtUrl(key)}" width="${size}" height="${size}" alt="" draggable="false" decoding="sync" />`;
}

/* ─── Maps ─── */

export function mapArtUrl(mapId: string): string {
  return artUrl(`maps/${mapId}.webp`);
}

/* ─── Warm-up ─── */

const ITEM_ART_KEYS: ItemArtKey[] = [
  'sword', 'dagger', 'spear', 'bow', 'staff', 'quiver', 'shield', 'potion',
  'key', 'chalice', 'seal', 'relic', 'gem', 'helm', 'hood', 'cuirass',
  'tunic', 'legs', 'gloves', 'boots', 'cloak', 'necklace', 'ring', 'crate',
];

/** Held for the session so decoded icons stay warm and re-rendered tiles never flash blank. */
const warmArt: HTMLImageElement[] = [];

/**
 * Fetches and decodes the art the first screens need (backdrops, hero splashes) plus every small
 * icon (abilities, items), so grids that rebuild their DOM paint their art in the same frame.
 */
export function preloadUiArt(): void {
  if (typeof Image === 'undefined' || warmArt.length > 0) return;
  const urls: string[] = [
    UI_ART.emblem,
    UI_ART.bgTitle,
    UI_ART.bgSanctuary,
    ...(['sword', 'archer', 'wizard'] as ServerClassId[]).flatMap((c) => [
      heroSplashUrl(c),
      heroPortraitUrl(c),
    ]),
    ...[...SKILL_ART_IDS].map(skillArtUrl),
    ...ITEM_ART_KEYS.map(itemArtUrl),
  ];
  for (const url of urls) {
    const img = new Image();
    img.src = url;
    void img.decode?.().catch(() => undefined);
    warmArt.push(img);
  }
}
