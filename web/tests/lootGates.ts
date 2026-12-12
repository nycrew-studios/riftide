// Page-side measurements shared by the raid visual gates (SPEC-0018 AC-1, AC-2, AC-5, AC-7). Imported by visual.spec.ts only.
// Each helper runs inside the page and returns a list of problems; the gate asserts the list is empty.
import type { Page } from '@playwright/test';

/** The middle box a raid screen keeps clear, as fractions of the viewport (SPEC-0018 §4 "Centre-clear box"). */
export interface CentreBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Persistent raid chrome: HUD plates, the action bar and the loot panels. The ledger and toasts are transient and excluded. */
export const RAID_CHROME = [
  '.hud-tl',
  '.hud-tr',
  '.hud-bl',
  '.hud-kit',
  '#consumable-belt',
  '#raid-actions',
  '#tactical-minimap',
  '.hud-feed',
  '.loot-coffer',
  '.loot-satchel',
];

/** Selectors of the chrome whose rect intersects the centre box. */
export async function centreIntrusions(page: Page, box: CentreBox, selectors: string[] = RAID_CHROME): Promise<string[]> {
  return page.evaluate(
    ({ box, selectors }) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const hits: string[] = [];
      for (const sel of selectors) {
        for (const n of document.querySelectorAll<HTMLElement>(sel)) {
          const r = n.getBoundingClientRect();
          if (r.width === 0 || r.height === 0 || getComputedStyle(n).visibility === 'hidden') continue;
          const inside = r.right > vw * box.x0 && r.left < vw * box.x1 && r.bottom > vh * box.y0 && r.top < vh * box.y1;
          if (inside) hits.push(`${sel} [${[r.left, r.top, r.right, r.bottom].map(Math.round).join(', ')}] at ${vw}x${vh}`);
        }
      }
      return hits;
    },
    { box, selectors },
  );
}

/** AC-2: the coffer's right edge is left of the 30 % line and the satchel's left edge is at or right of the 70 % line. */
export async function panelEdgeProblems(page: Page, withCoffer: boolean): Promise<string[]> {
  return page.evaluate((withCoffer) => {
    const vw = window.innerWidth;
    const out: string[] = [];
    const coffer = document.querySelector<HTMLElement>('.loot-coffer')?.getBoundingClientRect();
    const satchel = document.querySelector<HTMLElement>('.loot-satchel')?.getBoundingClientRect();
    if (withCoffer) {
      if (!coffer) out.push('no .loot-coffer');
      else if (coffer.right >= vw * 0.3) out.push(`coffer right ${Math.round(coffer.right)} is not left of the 30 % line ${vw * 0.3}`);
    } else if (coffer) out.push('the pack-only view has a coffer column');
    if (!satchel) out.push('no .loot-satchel');
    else if (satchel.left < vw * 0.7 - 0.5) out.push(`satchel left ${Math.round(satchel.left)} is not right of the 70 % line ${vw * 0.7}`);
    if (document.querySelector('[class*="scan-progress"]')) out.push('a .scan-progress-* element exists');
    return out;
  }, withCoffer);
}

/** AC-5: the raid chrome fill alpha knob, plus any `backdrop-filter` in the raid HUD or the loot panels. */
export async function raidAlpha(page: Page, selector: string): Promise<{ rest: number; hot: number; backdrop: string[] }> {
  const target = page.locator(selector).first();
  const read = () =>
    target.evaluate((n) => parseFloat(getComputedStyle(n).getPropertyValue('--rc-raid-a')));
  await page.mouse.move(2, 2);
  const rest = await read();
  await target.hover({ force: true });
  await page.waitForTimeout(200);
  const hot = await read();
  await page.mouse.move(2, 2);
  const backdrop = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('#raid-hud, #raid-hud *, #loot-drawer, #loot-drawer *')]
      .filter((n) => {
        const b = getComputedStyle(n).backdropFilter;
        return b && b !== 'none';
      })
      .map((n) => `${n.tagName.toLowerCase()}.${n.className}`),
  );
  return { rest, hot, backdrop };
}

/**
 * Legacy raid text that is still under the 12 px floor and is not part of the loot slice: the extraction compass and the first-raid
 * onboarding strip (9-10 px, from before the Riftcut port). They are skipped here and listed in the SPEC-0018 §9 changelog.
 */
export const LEGACY_SMALL_TEXT = '.compass-pip, #onboarding-strip';

/** AC-7: text nodes under 12 px, and (touch) loot controls under 44 px, inside the raid HUD and the loot panels. */
export async function floorProblems(page: Page, touch: boolean): Promise<string[]> {
  return page.evaluate(({ touch, legacy }) => {
    const out: string[] = [];
    const roots = [...document.querySelectorAll<HTMLElement>('#raid-hud, #loot-drawer, .rc-ledger--item')].filter((r) => r.getBoundingClientRect().width > 0);
    const seen = new Set<Element>();
    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        const el = t.parentElement;
        if (!el || seen.has(el) || !t.textContent?.trim()) continue;
        seen.add(el);
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
        if (el.closest('[hidden], .hidden, [aria-hidden="true"]') || el.closest(legacy)) continue;
        const fs = parseFloat(cs.fontSize);
        if (fs < 12) out.push(`${fs}px "${t.textContent.trim().slice(0, 24)}" in ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`);
      }
    }
    if (touch) {
      const controls = document.querySelectorAll<HTMLElement>('#loot-drawer :is(button, [role="tab"], [role="button"], .rc-row, .rc-tile)');
      for (const c of controls) {
        if (c.matches('span.rc-tile') || c.closest('.rc-row') !== null && c !== c.closest('.rc-row')) continue; // inert art inside a row: the row is the control
        const r = c.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.width < 44 || r.height < 44) out.push(`${c.dataset.loc ?? c.id ?? c.className} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    return out;
  }, { touch, legacy: LEGACY_SMALL_TEXT });
}
