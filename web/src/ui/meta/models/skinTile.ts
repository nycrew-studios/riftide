/** Skin tiles and labels shared by the Store and Class models (SPEC-0016). Presentation data only. */
import type { CosmeticSkinDef } from '../../../meta/skinsCatalog';
import type { TileSpec } from '../../riftcut/listLedgerModel';

export const RARITY_LABEL: Record<CosmeticSkinDef['rarity'], string> = {
  standard: 'Standard issue',
  artisan: 'Artisan',
  relic: 'Relic',
};
const RARITY_TIER: Record<CosmeticSkinDef['rarity'], number> = { standard: 1, artisan: 3, relic: 5 };

export const isEarnOnly = (skin: Pick<CosmeticSkinDef, 'source'>): boolean =>
  skin.source === 'mastery' || skin.source === 'prestige';

/** The skin as a plate tile: the hero portrait under the skin's colour wash. Standard issue has no wash. */
export function skinTile(skin: CosmeticSkinDef, badge?: TileSpec['badge']): TileSpec {
  const washed = skin.rarity !== 'standard';
  return {
    portrait: skin.classId,
    tier: RARITY_TIER[skin.rarity],
    tint: washed ? skin.bodyTintHex : undefined,
    accent: washed ? skin.palette.accent : undefined,
    badge,
  };
}
