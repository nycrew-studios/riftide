import type { CosmeticSkinDef } from '../meta/skinsCatalog';
import { getSkinById, DEFAULT_EQUIPPED_SKINS } from '../meta/skinsCatalog';
import type { ItemDef, ServerClassId } from '../meta/types';

function svg(body: string, cls = 'rf-ico', size = 20, viewBox = '0 0 24 24'): string {
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="${viewBox}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export const UI_ICONS = {
  sword: (size = 20) =>
    svg(
      `<path d="M19 5L9.5 14.5" stroke-width="2.1"/><path d="M15.5 5H19v3.5"/><path d="M6.5 12.5l5 5"/><path d="M5 19l3.5-3.5" stroke-width="2.2"/>`,
      'rf-ico rf-ico-sword',
      size
    ),
  bow: (size = 20) =>
    svg(
      `<path d="M17.5 4.5C12.5 5.5 7 10.5 5.5 18.5" stroke-width="2"/><path d="M17.5 4.5L5.5 18.5" stroke-opacity="0.65"/><path d="M10 14l8.5-8.5"/><path d="M15 5.5h3.5V9"/>`,
      'rf-ico rf-ico-bow',
      size
    ),
  staff: (size = 20) =>
    svg(
      `<path d="M5.5 19.5L15.5 9.5" stroke-width="2"/><polygon points="17.5,3.5 20.5,6.5 17.5,9.5 14.5,6.5" fill="currentColor" fill-opacity="0.28"/><path d="M13 6l1 1M18 11l1 1"/>`,
      'rf-ico rf-ico-staff',
      size
    ),
  quiver: (size = 20) =>
    svg(
      `<path d="M8 7h6l2 12H6L8 7z" fill="currentColor" fill-opacity="0.16"/><path d="M9 7l-1.5-3.5M12 7V3M14.5 7L16 3.5"/><path d="M7.5 12h7"/>`,
      'rf-ico rf-ico-quiver',
      size
    ),
  potion: (size = 20) =>
    svg(
      `<path d="M9.5 3h5"/><path d="M10.5 3v4.2L6.5 13.5A4.2 4.2 0 0 0 10.2 20h3.6a4.2 4.2 0 0 0 3.7-6.5l-4-6.3V3"/><path d="M7.8 14.8h8.4" stroke-opacity="0.85"/><path d="M9 17.2h6" stroke-opacity="0.5"/>`,
      'rf-ico rf-ico-potion',
      size
    ),
  key: (size = 20) =>
    svg(
      `<circle cx="8" cy="14" r="3.5" fill="currentColor" fill-opacity="0.18"/><path d="M10.8 11.5L19 4"/><path d="M16.5 6.5l2.5 2.5M14 9l2 2"/>`,
      'rf-ico rf-ico-key',
      size
    ),
  chalice: (size = 20) =>
    svg(
      `<path d="M7 4h10v4a5 5 0 0 1-10 0V4z" fill="currentColor" fill-opacity="0.22"/><path d="M12 13v6"/><path d="M8.5 19h7"/><path d="M7 6H4.5a2 2 0 0 0 2 3M17 6h2.5a2 2 0 0 1-2 3"/>`,
      'rf-ico rf-ico-valuable',
      size
    ),
  seal: (size = 20) =>
    svg(
      `<circle cx="12" cy="11" r="6" fill="currentColor" fill-opacity="0.2"/><circle cx="12" cy="11" r="3"/><path d="M9 16.5L7.5 21l4.5-2 4.5 2L15 16.5"/>`,
      'rf-ico rf-ico-valuable',
      size
    ),
  relic: (size = 20) =>
    svg(
      `<path d="M12 4a5 5 0 0 0-5 5v4l-2 3h14l-2-3V9a5 5 0 0 0-5-5z" fill="currentColor" fill-opacity="0.24"/><path d="M10 19a2 2 0 0 0 4 0"/>`,
      'rf-ico rf-ico-relic',
      size
    ),
  gem: (size = 20) =>
    svg(
      `<polygon points="12,3 19,9 12,21 5,9" fill="currentColor" fill-opacity="0.22"/><path d="M5 9h14M12 3l-2.5 6L12 21l2.5-12L12 3z" stroke-opacity="0.7"/>`,
      'rf-ico rf-ico-valuable',
      size
    ),
  helm: (size = 20) =>
    svg(
      `<path d="M5 13a7 7 0 0 1 14 0v4.5l-3.5 1.5h-7L5 17.5V13z" fill="currentColor" fill-opacity="0.18"/><path d="M9 12h6M12 12v6"/>`,
      'rf-ico rf-ico-armour',
      size
    ),
  cuirass: (size = 20) =>
    svg(
      `<path d="M8 4l4 2.5L16 4l4 3-2 4.5V19H6v-7.5L4 7l4-3z" fill="currentColor" fill-opacity="0.18"/><path d="M12 6.5V19M8.5 11.5h7"/>`,
      'rf-ico rf-ico-armour',
      size
    ),
  legs: (size = 20) =>
    svg(
      `<path d="M7 4h10l1 16h-4l-2-8-2 8H6L7 4z" fill="currentColor" fill-opacity="0.16"/><path d="M7 8h10"/>`,
      'rf-ico rf-ico-armour',
      size
    ),
  gloves: (size = 20) =>
    svg(
      `<path d="M7 11V6.5a1.5 1.5 0 0 1 3 0V10m0-4.5a1.5 1.5 0 0 1 3 0V10m0-3.5a1.5 1.5 0 0 1 3 0V13a5 5 0 0 1-5 5H9.5A3.5 3.5 0 0 1 6 14.5V11h1z" fill="currentColor" fill-opacity="0.16"/>`,
      'rf-ico rf-ico-armour',
      size
    ),
  boots: (size = 20) =>
    svg(
      `<path d="M8 4h5v9l4.5 2a2 2 0 0 1 1.5 2v2H6v-4l2-2V4z" fill="currentColor" fill-opacity="0.18"/><path d="M6 17h13"/>`,
      'rf-ico rf-ico-armour',
      size
    ),
  cloak: (size = 20) =>
    svg(
      `<path d="M8 4h8l3.5 15.5L12 17.5l-7.5 2L8 4z" fill="currentColor" fill-opacity="0.18"/><path d="M10 4c0 2 1 3 2 3s2-1 2-3"/>`,
      'rf-ico rf-ico-armour',
      size
    ),
  necklace: (size = 20) =>
    svg(
      `<path d="M6 5c0 4.5 2.7 8 6 8s6-3.5 6-8"/><polygon points="12,13 15,16.5 12,20 9,16.5" fill="currentColor" fill-opacity="0.28"/>`,
      'rf-ico rf-ico-accessory',
      size
    ),
  ring: (size = 20) =>
    svg(
      `<circle cx="12" cy="13.5" r="5.5"/><polygon points="12,4 14.5,7 12,9.5 9.5,7" fill="currentColor" fill-opacity="0.32"/>`,
      'rf-ico rf-ico-accessory',
      size
    ),
  crate: (size = 20) =>
    svg(
      `<rect x="4" y="6" width="16" height="13" rx="1.8" fill="currentColor" fill-opacity="0.16"/><path d="M4 11h16M10 11v3h4v-3"/>`,
      'rf-ico',
      size
    ),
  lock: (size = 13) =>
    svg(
      `<rect x="5" y="11" width="14" height="9" rx="2" fill="currentColor" fill-opacity="0.2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>`,
      'rf-ico rf-ico-lock',
      size
    ),
  lightning: (size = 15) =>
    svg(
      `<polygon points="13,2 4.5,13.5 11.5,13.5 10.5,22 19.5,10.5 12.5,10.5" fill="currentColor" fill-opacity="0.28"/>`,
      'rf-ico rf-ico-bolt',
      size
    ),
  wardrobe: (size = 16) =>
    svg(
      `<path d="M12 5a2 2 0 1 1 2 2c-1 0-2 .6-2 1.8V10l8 5.2a1.2 1.2 0 0 1-.6 2.2H4.6a1.2 1.2 0 0 1-.6-2.2L12 10" fill="currentColor" fill-opacity="0.16"/>`,
      'rf-ico rf-ico-wardrobe',
      size
    ),
  botAlly: (size = 28) =>
    svg(
      `<path d="M12 3l7 3v5.5c0 4.6-3 7.8-7 9.5-4-1.7-7-4.9-7-9.5V6l7-3z" fill="currentColor" fill-opacity="0.16"/><circle cx="9.5" cy="11" r="1.2" fill="currentColor"/><circle cx="14.5" cy="11" r="1.2" fill="currentColor"/><path d="M9.5 15h5"/>`,
      'rf-ico rf-ico-ally',
      size
    ),
  weight: (size = 14) =>
    svg(
      `<path d="M12 4v15M5 8h14"/><path d="M5 8l-2 5h4l-2-5zM19 8l-2 5h4l-2-5z"/><path d="M8 19h8"/>`,
      'rf-ico rf-ico-weight',
      size
    ),
  skillActive: (size = 13) =>
    svg(`<polygon points="12,2.5 14.8,8.7 21.5,9.4 16.4,13.9 17.9,20.5 12,17 6.1,20.5 7.6,13.9 2.5,9.4 9.2,8.7" fill="currentColor" fill-opacity="0.3"/>`, 'rf-ico', size),
  skillUpgrade: (size = 13) =>
    svg(`<polygon points="12,3 21,12 12,21 3,12" fill="currentColor" fill-opacity="0.25"/>`, 'rf-ico', size),
  skillPassive: (size = 13) =>
    svg(`<circle cx="12" cy="12" r="6.5" fill="currentColor" fill-opacity="0.22"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/>`, 'rf-ico', size),
  skillUltimate: (size = 13) =>
    svg(`<path d="M4 17l2-9 6 4 6-4 2 9H4z" fill="currentColor" fill-opacity="0.28"/><path d="M4 20h16"/>`, 'rf-ico', size),
};

export function itemIconSvg(
  def?: ItemDef | null,
  fallbackKind = '',
  fallbackSlot = '',
  size = 20
): string {
  const kind = def?.kind ?? fallbackKind;
  const slot = def?.slot ?? fallbackSlot;
  if (kind === 'weapon') {
    if (def?.powers === 'arrow' || def?.id.includes('bow')) return UI_ICONS.bow(size);
    if (def?.powers === 'arcane' || def?.id.includes('staff') || def?.id.includes('rod')) {
      return UI_ICONS.staff(size);
    }
    return UI_ICONS.sword(size);
  }
  if (def?.quiver || def?.id.includes('quiver')) return UI_ICONS.quiver(size);
  if (kind === 'potion') return UI_ICONS.potion(size);
  if (kind === 'key') return UI_ICONS.key(size);
  if (kind === 'valuable') {
    if (def?.id.includes('chalice')) return UI_ICONS.chalice(size);
    if (def?.id.includes('seal')) return UI_ICONS.seal(size);
    if (def?.id.includes('relic')) return UI_ICONS.relic(size);
    return UI_ICONS.gem(size);
  }
  switch (slot) {
    case 'head':
      return UI_ICONS.helm(size);
    case 'body':
      return UI_ICONS.cuirass(size);
    case 'legs':
      return UI_ICONS.legs(size);
    case 'hands':
      return UI_ICONS.gloves(size);
    case 'feet':
      return UI_ICONS.boots(size);
    case 'back':
      return UI_ICONS.cloak(size);
    case 'necklace':
      return UI_ICONS.necklace(size);
    case 'ring':
    case 'ring_2':
      return UI_ICONS.ring(size);
    default:
      return UI_ICONS.crate(size);
  }
}

export function classEmblemSvg(classId: ServerClassId, size = 28): string {
  if (classId === 'archer') return UI_ICONS.bow(size);
  if (classId === 'wizard') return UI_ICONS.staff(size);
  return UI_ICONS.sword(size);
}

/**
 * Painted heraldic hero silhouette & weapon crest dynamically colored by the active CosmeticSkinDef.
 * Used in Dive Hero Lineup, Inventory Paper-Doll, Class Picker, and Locker Live Preview.
 */
export function renderHeroCrestSvg(
  classId: ServerClassId,
  skinOrId?: CosmeticSkinDef | string | null,
  size = 86
): string {
  const skin: CosmeticSkinDef =
    typeof skinOrId === 'string'
      ? (getSkinById(skinOrId) ?? getSkinById(DEFAULT_EQUIPPED_SKINS[classId])!)
      : (skinOrId ?? getSkinById(DEFAULT_EQUIPPED_SKINS[classId])!);
  const p = skin.palette;

  const weaponPaths =
    classId === 'archer'
      ? `<path d="M58 14 C48 22 46 56 58 72" stroke="${p.weaponTint}" stroke-width="3.2" fill="none" stroke-linecap="round"/>
         <line x1="58" y1="15" x2="58" y2="71" stroke="${p.accent}" stroke-width="1" stroke-opacity="0.7"/>
         <line x1="36" y1="43" x2="66" y2="43" stroke="${p.emissiveTint}" stroke-width="2.2" stroke-linecap="round"/>
         <polygon points="68,43 62,39 62,47" fill="${p.emissiveTint}"/>`
      : classId === 'wizard'
        ? `<line x1="58" y1="16" x2="48" y2="74" stroke="${p.weaponTint}" stroke-width="3.2" stroke-linecap="round"/>
           <polygon points="59,10 65,18 59,26 53,18" fill="${p.emissiveTint}" stroke="${p.accent}" stroke-width="1.4"/>
           <circle cx="59" cy="18" r="10" fill="${p.emissiveTint}" fill-opacity="0.2"/>`
        : `<line x1="60" y1="12" x2="42" y2="66" stroke="${p.weaponTint}" stroke-width="3.6" stroke-linecap="round"/>
           <line x1="60" y1="12" x2="42" y2="66" stroke="${p.emissiveTint}" stroke-width="1.2" stroke-opacity="0.75"/>
           <line x1="39" y1="53" x2="52" y2="57" stroke="${p.accent}" stroke-width="3" stroke-linecap="round"/>
           <circle cx="41" cy="68" r="2.6" fill="${p.accent}"/>`;

  const headgearPath =
    classId === 'wizard'
      ? `<path d="M26 28 L38 11 L50 28 Z" fill="${p.primary}" stroke="${p.accent}" stroke-width="1.4"/>
         <ellipse cx="38" cy="28" rx="14" ry="3.2" fill="${p.secondary}" stroke="${p.accent}" stroke-width="1.2"/>`
      : classId === 'archer'
        ? `<path d="M27 31 C27 18 49 18 49 31 L46 35 L30 35 Z" fill="${p.primary}" stroke="${p.accent}" stroke-width="1.3"/>
           <path d="M32 27 H44" stroke="${p.emissiveTint}" stroke-width="1.8" stroke-linecap="round"/>`
        : `<path d="M29 31 V23 C29 17 47 17 47 23 V31 L38 35 Z" fill="${p.primary}" stroke="${p.accent}" stroke-width="1.5"/>
           <path d="M33 25 H43 M38 25 V32" stroke="${p.emissiveTint}" stroke-width="1.8" stroke-linecap="round"/>`;

  return `<svg class="hero-crest-svg" width="${size}" height="${size}" viewBox="0 0 80 84" fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="cg-${skin.id.replace(/[^a-z0-9]/gi, '_')}" cx="50%" cy="45%" r="50%">
        <stop offset="0%" stop-color="${p.emissiveTint}" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="${p.primary}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <circle cx="40" cy="42" r="36" fill="url(#cg-${skin.id.replace(/[^a-z0-9]/gi, '_')})" stroke="${p.accent}" stroke-opacity="0.34" stroke-width="1.2"/>
    <path d="M20 72 L26 39 C26 35 50 35 50 39 L56 72 C46 76 30 76 20 72 Z" fill="${p.secondary}" stroke="${p.accent}" stroke-opacity="0.55" stroke-width="1.3"/>
    <path d="M28 40 L38 45 L48 40 L46 69 L38 72 L30 69 Z" fill="${p.primary}" stroke="${p.accent}" stroke-width="1.4"/>
    <path d="M38 45 V71" stroke="${p.accent}" stroke-opacity="0.6" stroke-width="1.1"/>
    ${headgearPath}
    ${weaponPaths}
  </svg>`;
}
