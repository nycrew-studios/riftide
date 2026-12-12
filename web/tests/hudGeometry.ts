// Shared by Gate 6 (visual.spec.ts): the raid HUD's layout at one viewport class (SPEC-0013 AC-5): no two regions overlap,
// the plates and belt tiles have the §4 sizes within 1 px, and on touch every target is at least 44 px.
import { expect, type Page } from '@playwright/test';

export type HudViewport = 'desktop' | 'compact' | 'touch';

/** SPEC-0013 §4 sizes in px: ability plate, ult plate, belt tile (`light` is the 76 px aim stick on touch). */
const SIZES: Record<HudViewport, { ab: number; ult: number; belt: number; light?: number }> = {
  desktop: { ab: 58, ult: 70, belt: 48 },
  compact: { ab: 48, ult: 58, belt: 42 },
  touch: { ab: 48, ult: 48, belt: 46, light: 76 },
};

const REGIONS: Record<HudViewport, string[]> = {
  desktop: ['.hud-tl', '.hud-tr', '.hud-bl', '.hud-kit', '#consumable-belt', '#raid-actions', '#tactical-minimap', '.hud-br'],
  compact: ['.hud-tl', '.hud-tr', '.hud-bl', '.hud-kit', '#consumable-belt', '#raid-actions', '#tactical-minimap', '.hud-br'],
  touch: ['.hud-tl', '.hud-tr', '.hud-bl', '#tactical-minimap', '.stick-left', '.touch-arc', '#consumable-belt', '#raid-actions', '.hud-touchact'],
};

export async function assertHudLayout(page: Page, vp: HudViewport): Promise<void> {
  const data = await page.evaluate((selectors) => {
    // `#raid-actions` is empty (and hidden) until an action runs: give it a dummy action so its real box takes part.
    const mount = document.querySelector('#raid-actions');
    const probe = document.createElement('div');
    probe.style.height = '56px';
    mount?.append(probe);
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const regions = selectors.map((sel) => {
      const el = document.querySelector(sel);
      return { sel, r: el ? box(el) : null };
    });
    const plates = [...document.querySelectorAll<HTMLElement>('#kit-bar .rc-ability')].map((b) => ({ role: b.dataset.ability ?? '', ...box(b) }));
    const tiles = [...document.querySelectorAll('#consumable-belt .rc-tile')].map((t) => box(t));
    const use = document.querySelector('.hud-touchact');
    const useBox = use ? box(use) : null;
    probe.remove();
    return { regions, plates, tiles, useBox };
  }, REGIONS[vp]);

  const missing = data.regions.filter((x) => !x.r || x.r.width === 0 || x.r.height === 0).map((x) => x.sel);
  // `.hud-tl` (no squad yet) and `.hud-br` hint may be empty in some states; every other region must have a box.
  expect(missing.filter((s) => s !== '.hud-tl'), `regions without a box at ${vp}`).toEqual([]);
  const overlaps: string[] = [];
  const live = data.regions.filter((x) => x.r && x.r.width > 0 && x.r.height > 0);
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i].r!;
      const b = live[j].r!;
      if (!(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom)) overlaps.push(`${live[i].sel} <-> ${live[j].sel} (${JSON.stringify(a)} vs ${JSON.stringify(b)})`);
    }
  }
  expect(overlaps, `HUD overlaps at ${vp}`).toEqual([]);

  const want = SIZES[vp];
  expect(data.plates.map((p) => p.role)).toEqual(['light', 'heavy', 'mobility', 'q', 'e', 'r']);
  for (const p of data.plates) {
    const size = p.role === 'r' ? want.ult : p.role === 'light' && want.light ? want.light : want.ab;
    expect(Math.abs(p.width - size), `${vp} ${p.role} plate width ${p.width}`).toBeLessThanOrEqual(1);
    expect(Math.abs(p.height - size), `${vp} ${p.role} plate height ${p.height}`).toBeLessThanOrEqual(1);
  }
  expect(data.tiles, 'belt tiles').toHaveLength(4);
  for (const t of data.tiles) {
    expect(Math.abs(t.width - want.belt), `${vp} belt tile width ${t.width}`).toBeLessThanOrEqual(1);
    expect(Math.abs(t.height - want.belt), `${vp} belt tile height ${t.height}`).toBeLessThanOrEqual(1);
  }
  if (vp === 'touch') {
    for (const b of [...data.plates, ...data.tiles, data.useBox!]) {
      expect(b.width, 'touch target width').toBeGreaterThanOrEqual(44);
      expect(b.height, 'touch target height').toBeGreaterThanOrEqual(44);
    }
  }
}

export const checkOverlaps = async (page: Page, selectors: string[]): Promise<string[]> => {
  return page.evaluate((sels) => {
    const elems: Array<{ sel: string; el: HTMLElement }> = [];
    for (const sel of sels) {
      document.querySelectorAll(sel).forEach((node, idx) => {
        elems.push({ sel: idx === 0 ? sel : `${sel}[${idx}]`, el: node as HTMLElement });
      });
    }
    const rects = elems
      .map(({ sel, el }) => {
        if (el.classList.contains('hidden')) return null;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') return null;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 ? { sel, r } : null;
      })
      .filter((x): x is { sel: string; r: DOMRect } => Boolean(x));
    const overlaps: string[] = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r;
        const b = rects[j].r;
        const ov = !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
        if (ov) overlaps.push(`${rects[i].sel} <-> ${rects[j].sel}`);
      }
    }
    return overlaps;
  }, selectors);
};

/** At 844x390 the thumb arc and two squad members leave less space for the Rift labels. */
export async function expectTouchCompassClear(page: Page): Promise<void> {
  await expect(page.locator('.compass-pip:not(.hidden)')).toHaveCount(3);
  expect(await checkOverlaps(page, [
    '.compass-pip:not(.hidden)', '.hud-tl', '.hud-tr', '#tactical-minimap', '.stick-left', '.touch-arc', '#consumable-belt',
  ])).toEqual([]);
}
