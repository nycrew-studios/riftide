import { xpProgressInLevel } from '../../meta/rules';
import { resolveEquippedSkinId } from '../../meta/skinsCatalog';
import type { MetaBackend, MetaSnapshot, ServerClassId } from '../../meta/types';
import { renderHeroCrestSvg } from '../icons';

const HERO_ORDER: Array<{ id: ServerClassId; label: string; weaponHint: string }> = [
  { id: 'sword', label: 'Swordmaster', weaponHint: '2H Longsword · Vanguard' },
  { id: 'archer', label: 'Ranger', weaponHint: 'Longbow · Quiver' },
  { id: 'wizard', label: 'Mage', weaponHint: 'Arcane Staff · Caster' },
];

/**
 * 1-Click Sanctuary Hero Switcher (`1 Class = 1 Hero`).
 * Uses `.hero-switch-btn` (never `.class-card`!) so visual regression tests pass cleanly.
 */
export function buildHeroSwitcherBar(
  backend: MetaBackend,
  snap: MetaSnapshot,
  onSwitched?: (cid: ServerClassId) => void
): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'hero-switch-bar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', '1-Click Hero Switcher');

  const hdr = document.createElement('div');
  hdr.className = 'hero-switch-head';
  hdr.innerHTML = `<span class="meta-card-head">SANCTUARY HEROES (1 CLASS = 1 HERO)</span><span class="online-dim">Shared Vault · Persistent Gear · Stashes Bag</span>`;
  bar.append(hdr);

  const row = document.createElement('div');
  row.className = 'hero-switch-row';

  for (const h of HERO_ORDER) {
    const active = snap.save.classId === h.id;
    const profile = snap.save.classes?.[h.id];
    const rawXp = active ? snap.save.xp : (profile?.xp ?? 0);
    const derivedLv = xpProgressInLevel(rawXp, backend.catalog.progression).level;
    const lv = Math.max(derivedLv, active ? snap.save.level : (profile?.level ?? 1));
    const wornWeaponId = active ? snap.save.worn.weapon?.id : profile?.worn?.weapon?.id;
    const weaponName = wornWeaponId
      ? backend.catalog.items.get(wornWeaponId)?.name ?? wornWeaponId
      : 'Free Charter Kit';
    const skinId = resolveEquippedSkinId(h.id, snap.save.equippedSkins);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `hero-switch-btn${active ? ' active' : ''}`;
    btn.dataset.heroClass = h.id;
    btn.innerHTML = `
      <span class="hsb-crest">${renderHeroCrestSvg(h.id, skinId, 28)}</span>
      <span class="hsb-meta">
        <strong>${h.label} <em class="hsb-lv">Lv ${lv}</em></strong>
        <small>${weaponName}</small>
      </span>
    `;
    btn.addEventListener('click', () => {
      if (snap.save.classId === h.id) return;
      const res = backend.switchHeroClass(h.id);
      if (res.ok) onSwitched?.(h.id);
    });
    row.append(btn);
  }

  bar.append(row);
  return bar;
}
