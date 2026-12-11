/**
 * Class screen model (SPEC-0016 §3.3, AC-8). The three heroes, Class Mastery 1 → 20 (GDD §6.1),
 * the unlock track and the skin picker. Skins are equipped here and bought in the Store.
 * No passive or skill-tree text appears anywhere on this screen (port plan §6 decision 2).
 */
import { xpProgressInLevel } from '../../../meta/rules';
import {
  COSMETIC_SKINS,
  getSkinsForClass,
  resolveEquippedSkinId,
  skinSourceLabel,
  type CosmeticSkinDef,
} from '../../../meta/skinsCatalog';
import type { MetaBackend, MetaCatalog, MetaSnapshot, ServerClassId } from '../../../meta/types';
import type {
  ActionOutcome,
  AuxSpec,
  LedgerSpec,
  ListLedgerModel,
  ListRowSpec,
  SkinCellSpec,
} from '../../riftcut/listLedgerModel';
import { isEarnOnly, RARITY_LABEL, skinTile } from './skinTile';

export type ClassAction =
  | { kind: 'switchHero'; classId: ServerClassId }
  | { kind: 'equipSkin'; skinId: string }
  | { kind: 'openStore'; skinId: string }
  | { kind: 'earnOnly'; text: string };

export const MASTERY_CAP = 20;
const CLASS_ORDER: ServerClassId[] = ['sword', 'archer', 'wizard'];
const REQUISITION_RARITY: Record<number, string> = { 5: 'Uncommon', 10: 'Magic', 15: 'Rare' };
const XP_FROM = 'Monster KOs, takedowns, first-time loot and the extraction bonus. Part of it is kept if you fall.';

export interface ClassMastery {
  level: number;
  current: number;
  needed: number;
  isMax: boolean;
}

/** Mastery of one hero, read the same way as the hero switcher: the active hero uses the live save. */
export function classMastery(snap: MetaSnapshot, catalog: MetaCatalog, classId: ServerClassId): ClassMastery {
  const active = snap.save.classId === classId;
  const profile = snap.save.classes?.[classId];
  const xp = active ? snap.save.xp : (profile?.xp ?? 0);
  const prog = xpProgressInLevel(xp, catalog.progression);
  const stored = active ? snap.save.level : (profile?.level ?? 1);
  const level = Math.min(MASTERY_CAP, Math.max(prog.level, stored));
  return { level, current: prog.current, needed: prog.needed, isMax: prog.isMax || level >= MASTERY_CAP };
}

/** Unlock track (GDD §6.1): Lv 5 / 10 / 15 weapon requisitions from the catalog, Lv 20 mastery skin. */
export function unlockTrack(catalog: MetaCatalog, classId: ServerClassId, level: number): NonNullable<LedgerSpec['track']> {
  const reqs = new Map<number, string>();
  for (const vendor of catalog.merchants) {
    for (const r of vendor.requisitions ?? []) {
      if (r.classId !== classId) continue;
      const item = catalog.items.get(r.itemId)?.name ?? r.itemId;
      reqs.set(r.minClassLevel, `${REQUISITION_RARITY[r.minClassLevel] ?? 'Weapon'} weapon requisition at the Armory · ${item}`);
    }
  }
  const track = [...reqs.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([lv, text]) => ({ done: level >= lv, level: `Lv ${lv}`, text }));
  const mastery = COSMETIC_SKINS.find((s) => s.classId === classId && s.source === 'mastery');
  track.push({
    done: level >= MASTERY_CAP && !!mastery,
    level: `Lv ${MASTERY_CAP}`,
    text: mastery ? `Mastery skin · ${mastery.name}` : 'Mastery skin (coming)',
  });
  return track;
}

function skinCell(skin: CosmeticSkinDef, snap: MetaSnapshot): SkinCellSpec<ClassAction> {
  const owned = snap.save.unlockedSkins.includes(skin.id);
  const equipped = resolveEquippedSkinId(skin.classId, snap.save.equippedSkins) === skin.id;
  const rarity = RARITY_LABEL[skin.rarity];
  const how = equipped ? 'Equipped' : owned ? 'Owned' : skinSourceLabel(skin.source);
  const action: ClassAction = owned
    ? { kind: 'equipSkin', skinId: skin.id }
    : isEarnOnly(skin)
      ? { kind: 'earnOnly', text: `${skin.name}: ${skinSourceLabel(skin.source)}.` }
      : { kind: 'openStore', skinId: skin.id };
  return {
    id: skin.id,
    name: skin.name,
    label: `${skin.name}, ${rarity} skin: ${equipped ? 'equipped' : owned ? 'owned, select to equip' : skinSourceLabel(skin.source)}`,
    how,
    howKind: equipped ? 'equipped' : owned ? 'owned' : skin.source === 'starter' ? 'owned' : skin.source,
    owned,
    equipped,
    tile: skinTile(skin, equipped ? { kind: 'up', glyph: '✓' } : owned ? null : { kind: 'lock', glyph: '⬢' }),
    action,
  };
}

function picker(classId: ServerClassId, label: string, snap: MetaSnapshot): AuxSpec<ClassAction> {
  const cells = getSkinsForClass(classId).map((s) => skinCell(s, snap));
  const worn = cells.find((c) => c.equipped);
  return {
    eyebrow: `Skins · ${label}`,
    rule: 'Looks only · zero stats',
    summary: worn ? `Equipped: ${worn.name}` : undefined,
    cells,
  };
}

function classRow(classId: ServerClassId, snap: MetaSnapshot, catalog: MetaCatalog): ListRowSpec<ClassAction> {
  const meta = catalog.classes[classId];
  const active = snap.save.classId === classId;
  const m = classMastery(snap, catalog, classId);
  const skin = COSMETIC_SKINS.find((s) => s.id === resolveEquippedSkinId(classId, snap.save.equippedSkins)) ?? getSkinsForClass(classId)[0];
  const xpText = m.isMax ? 'MAX' : `${m.current} / ${m.needed} XP`;
  return {
    id: classId,
    // Brass = already the active hero (nothing to do); teal = Enter makes it active.
    state: active ? 'maxed' : 'ok',
    title: meta.label,
    meta: `${meta.tagline} · ${xpText} · ${skin.name}${active ? ' · active hero' : ''}`,
    tile: { portrait: classId, badge: active ? { kind: 'new', glyph: '★' } : undefined },
    aside: { text: `${m.level} / ${MASTERY_CAP}`, tone: 'gold', label: 'Mastery' },
    verb: active ? { label: 'Active hero' } : { label: 'Make active', action: { kind: 'switchHero', classId } },
    chits: [],
    aux: picker(classId, meta.label, snap),
    ledger: {
      stamp: { portrait: classId, badge: null },
      kicker: `Class Mastery · ${m.level} of ${MASTERY_CAP}`,
      title: meta.label,
      body: `${meta.tagline}. Mastery unlocks gear access and cosmetics, never raw stats over a level 1 raider.`,
      bar: {
        label: m.isMax ? `Mastery ${MASTERY_CAP} · max` : `Mastery ${m.level} → ${m.level + 1}`,
        now: m.isMax ? 1 : m.current,
        max: m.isMax ? 1 : m.needed,
        caption: xpText,
      },
      facts: [
        ['Abilities', 'Fixed from level 1'],
        ['XP from', XP_FROM],
        ['Skin', `${skin.name} · ${skin.title} · cosmetic, zero stats`],
      ],
      track: unlockTrack(catalog, classId, m.level),
    },
  };
}

export function buildClassModel(snap: MetaSnapshot, catalog: MetaCatalog, selectClass?: ServerClassId): ListLedgerModel<ClassAction> {
  return {
    screen: 'class',
    banner: { title: 'Class', sub: 'Class Mastery 1 → 20 · permanent, never resets' },
    listLabel: 'Classes',
    rows: CLASS_ORDER.map((id) => classRow(id, snap, catalog)),
    backLabel: 'Back to Dive',
    selectId: selectClass ?? snap.save.classId,
  };
}

/** Enter on a Class row, or a tap on a picker tile. Equip and hero switches are backend calls. */
export function runClassAction(backend: MetaBackend, action: ClassAction | undefined): ActionOutcome {
  if (!action) return { ok: false, error: 'Nothing to do here.' };
  switch (action.kind) {
    case 'switchHero':
      return backend.switchHeroClass(action.classId);
    case 'equipSkin':
      return backend.equipSkin(action.skinId);
    case 'openStore':
      return { ok: true, navigate: { screen: 'store', skinId: action.skinId } };
    case 'earnOnly':
      return { ok: true, title: 'Earn only', message: action.text };
  }
}
