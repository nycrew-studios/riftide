/**
 * Store screen model (SPEC-0016 §3.4, AC-6). Cosmetics only (GDD §8.2 Fair Monetization).
 * - `store` skin not owned: teal row, the "— · price TBD" chit (a tag glyph, never gold), verb Buy.
 * - Owned skin (starter, bought or earned): brass row, "Owned · equip in Class", Enter opens Class.
 * - `mastery` / `prestige` skin not owned: locked row, "Earn in game", no price and no verb.
 * The price stays a placeholder until Pablo sets pricing; the backend refuses online purchases.
 */
import { COSMETIC_SKINS, type CosmeticSkinDef } from '../../../meta/skinsCatalog';
import type { MetaBackend, MetaCatalog, MetaSnapshot, ServerClassId } from '../../../meta/types';
import {
  PRICE_TBD_CHIT,
  type ActionOutcome,
  type ListLedgerModel,
  type ListRowSpec,
  type RowState,
} from '../../riftcut/listLedgerModel';
import { isEarnOnly, RARITY_LABEL, skinTile } from './skinTile';

export type StoreTabId = 'hero' | 'extra';

export type StoreAction =
  | { kind: 'buy'; skinId: string }
  | { kind: 'openClass'; classId: ServerClassId; skinId: string };

export const NO_P2W_LINE = 'Cosmetic only. Riftide never sells gold, gear or power.';
export const EMPTY_SHELF_TEXT = 'Nothing on the shelf yet.';

export { isEarnOnly };

const CLASS_ORDER: ServerClassId[] = ['sword', 'archer', 'wizard'];
export function isOwned(snap: MetaSnapshot, skinId: string): boolean {
  return snap.save.unlockedSkins.includes(skinId);
}

function rowState(snap: MetaSnapshot, skin: CosmeticSkinDef): RowState {
  if (isOwned(snap, skin.id)) return 'maxed';
  return isEarnOnly(skin) ? 'locked' : 'ok';
}

function getIt(skin: CosmeticSkinDef, owned: boolean, heroLabel: string): string {
  if (owned) return 'In your wardrobe';
  if (skin.source === 'mastery') return `Reach Class Mastery 20 with the ${heroLabel}. Earn only, never sold.`;
  if (skin.source === 'prestige') return 'Seasonal prestige milestone. Earn only, never sold.';
  return 'Cosmetic Shop · one-time unlock';
}

function skinRow(skin: CosmeticSkinDef, snap: MetaSnapshot, catalog: MetaCatalog, ownedInClass: number, totalInClass: number): ListRowSpec<StoreAction> {
  const owned = isOwned(snap, skin.id);
  const state = rowState(snap, skin);
  const earnOnly = state === 'locked';
  const hero = catalog.classes[skin.classId];
  const rarity = RARITY_LABEL[skin.rarity];
  const badge = owned ? { kind: 'up' as const, glyph: '✓' } : undefined;

  let verb: ListRowSpec<StoreAction>['verb'];
  if (owned) verb = { label: 'Equip in Class', navigate: true, action: { kind: 'openClass', classId: skin.classId, skinId: skin.id } };
  else if (earnOnly) verb = { label: 'Earn in game' };
  else verb = { label: 'Buy', action: { kind: 'buy', skinId: skin.id } };

  return {
    id: skin.id,
    state,
    title: skin.name,
    meta: `${rarity} · ${skin.title}`,
    tile: skinTile(skin, badge),
    aside: owned
      ? { label: 'Owned · equip in Class' }
      : earnOnly
        ? { label: 'Earn in game', tone: 'muted' }
        : { label: '— · price TBD', tone: 'gold' },
    verb,
    chits: state === 'ok' ? [PRICE_TBD_CHIT] : [],
    group: {
      id: skin.classId,
      name: hero.label,
      remit: `${ownedInClass} of ${totalInClass} owned`,
      tile: { portrait: skin.classId, badge: null },
    },
    ledger: {
      stamp: { portrait: skin.classId, badge: null },
      kicker: `Hero skin · ${hero.label} · ${rarity}`,
      title: skin.name,
      body: skin.lore,
      preview: {
        splash: skin.classId,
        tint: skin.rarity === 'standard' ? undefined : skin.bodyTintHex,
        accent: skin.rarity === 'standard' ? undefined : skin.palette.accent,
        caption: 'Palette preview · the 3D tint is final',
      },
      facts: [
        ['Look', skin.title],
        ['Stats', 'None. Looks only: same hitboxes, sounds and silhouette.'],
        ['Get it', getIt(skin, owned, hero.label)],
      ],
    },
  };
}

/** Hero skins by class: buyable first, then owned, then earn-only (catalog order inside each). */
function orderedSkins(snap: MetaSnapshot): CosmeticSkinDef[] {
  const rank = (s: CosmeticSkinDef): number => (isOwned(snap, s.id) ? 1 : isEarnOnly(s) ? 2 : 0);
  return CLASS_ORDER.flatMap((cid) =>
    COSMETIC_SKINS.filter((s) => s.classId === cid)
      .map((s, i) => ({ s, i }))
      .sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
      .map((x) => x.s)
  );
}

export function buildStoreModel(
  snap: MetaSnapshot,
  catalog: MetaCatalog,
  tab: StoreTabId = 'hero',
  selectSkinId?: string
): ListLedgerModel<StoreAction> {
  const hero = tab === 'hero';
  const rows: ListRowSpec<StoreAction>[] = hero
    ? orderedSkins(snap).map((skin) => {
        const mine = COSMETIC_SKINS.filter((s) => s.classId === skin.classId);
        return skinRow(skin, snap, catalog, mine.filter((s) => isOwned(snap, s.id)).length, mine.length);
      })
    : [];
  return {
    screen: 'store',
    banner: { title: 'Store', sub: 'Cosmetics only · never gold, gear or power' },
    tabs: [
      { id: 'hero', label: 'Hero skins', count: COSMETIC_SKINS.length },
      { id: 'extra', label: 'Weapon skins & VFX', count: 0 },
    ],
    activeTab: tab,
    listLabel: hero ? 'Hero skins by class' : 'Weapon skins and VFX packs',
    rows,
    empty: hero ? undefined : { title: 'Weapon skins & VFX', text: EMPTY_SHELF_TEXT },
    costsLabel: 'Price',
    note: NO_P2W_LINE,
    backLabel: 'Dive',
    selectId: selectSkinId,
  };
}

/** Enter on a Store row. Buying never touches gold: the backend refuses mastery and prestige skins and online purchases. */
export function runStoreAction(backend: MetaBackend, action: StoreAction | undefined): ActionOutcome {
  if (!action) return { ok: false, error: 'Nothing to do here.' };
  if (action.kind === 'openClass') {
    return { ok: true, navigate: { screen: 'class', heroClass: action.classId, skinId: action.skinId } };
  }
  return backend.purchaseCosmetic(action.skinId);
}
