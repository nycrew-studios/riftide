import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import { COSMETIC_SKINS, getSkinsForClass, resolveEquippedSkinId } from '../src/meta/skinsCatalog';
import { itemGlyph } from '../src/ui/itemTooltip';
import { renderHeroCrestSvg } from '../src/ui/icons';

const WEB_ROOT = path.resolve(__dirname, '..');

function makeMemoryStorage(): SimpleStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

describe('Epic 7: Zero-Stat Cosmetic Skins Locker & Bespoke SVG Iconography', () => {
  const posesBundle = fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8');
  const catalog = parseMetaCatalog(posesBundle);

  it('provides 4 zero-stat cosmetic skins per launch class and persists unlock/equip without altering combat stats', () => {
    expect(COSMETIC_SKINS.length).toBe(12);
    for (const cid of ['sword', 'archer', 'wizard'] as const) {
      expect(getSkinsForClass(cid).length).toBe(4);
    }

    const storage = makeMemoryStorage();
    const backend = new LocalMetaBackend(catalog, storage);
    const snapBefore = backend.getSnapshot();
    const statsBefore = { ...snapBefore.stats };

    // Equip free artisan variant immediately
    const eqFree = backend.equipSkin('sword:crimson_oath');
    expect(eqFree.ok).toBe(true);
    expect(backend.getSnapshot().save.equippedSkins.sword).toBe('sword:crimson_oath');
    // Zero stat impact!
    expect(backend.getSnapshot().stats).toEqual(statsBefore);

    // Locked relic skin cannot be equipped until unlocked
    const eqLocked = backend.equipSkin('sword:gilded_warden');
    expect(eqLocked.ok).toBe(false);

    // Unlocking deducts gold and equips without changing stats or gearScore
    const goldBefore = backend.getSnapshot().save.gold;
    const unlock = backend.unlockSkin('sword:gilded_warden');
    expect(unlock.ok).toBe(true);
    expect(backend.getSnapshot().save.gold).toBe(goldBefore - 350);
    expect(backend.getSnapshot().save.equippedSkins.sword).toBe('sword:gilded_warden');
    expect(backend.getSnapshot().stats).toEqual(statsBefore);

    // Persistence across reloads
    const reloaded = new LocalMetaBackend(catalog, storage);
    expect(resolveEquippedSkinId('sword', reloaded.getSnapshot().save.equippedSkins)).toBe(
      'sword:gilded_warden'
    );
    expect(reloaded.getSnapshot().save.unlockedSkins).toContain('sword:gilded_warden');
  });

  it('renders bespoke inline SVG icons (zero raw emoji) for items and skin-tinted hero crests', () => {
    for (const id of ['charter_longsword', 'archer_bow', 'wizard_staff', 'healing_potion', 'iron_barbute', 'bell_relic']) {
      const def = catalog.items.get(id);
      const markup = itemGlyph(def);
      expect(markup).toContain('<svg');
      expect(markup).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    }

    const crest = renderHeroCrestSvg('sword', 'sword:crimson_oath', 96);
    expect(crest).toContain('<svg');
    expect(crest).toContain('#5a1e24'); // crimson_oath primary color
    expect(crest).toContain('#e86a4c'); // crimson_oath accent color
  });
});
