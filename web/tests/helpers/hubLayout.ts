/**
 * Gate 11 helpers for the hub (SPEC-0015 AC-6 / AC-7 / AC-9, SPEC-0016 AC-9). Not a spec file: Playwright only runs
 * `visual.spec.ts` and `*.visual.ts` (playwright.config.ts `testMatch`), and Vitest only the `.spec.ts` files (vitest.config.ts `include`).
 */
import { expect, type Page } from '@playwright/test';

/**
 * SPEC-0016 AC-9: on the list + ledger screen that is on screen (`.rc-ll`), the list, ledger, cost block and footer never
 * overlap, no visible text is under 12 px, and on touch every list row is at least 44 px tall.
 * It measures only the one visible `.rc-ll` (the hub keeps hidden pages in the DOM, so the first match in document order is
 * often a hidden view) and fails when that view lacks its list, ledger or footer, so a screen can never pass with nothing measured.
 * Settings is a `.rc-ll` too (list = its rows, ledger = what the row does, footer = Reset and Esc), so it is checked the same way.
 */
export async function expectLedgerLayout(page: Page, label: string, touch: boolean): Promise<void> {
  const found = await page.evaluate((isTouch) => {
    const visible = (el: Element): DOMRect | null => {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? r : null;
    };
    // offsetParent is null for an element in a `display: none` subtree (a hidden hub page, a hidden Contracts view)
    const roots = [...document.querySelectorAll<HTMLElement>('.rc-ll')].filter((el) => el.offsetParent !== null && visible(el));
    const empty = { roots: roots.length, parts: [] as string[], overlaps: [] as string[], smallRows: [] as string[], smallText: [] as string[] };
    if (roots.length !== 1) return empty;
    const root = roots[0];
    const parts = ['.rc-ll__list', '.rc-ll__ledger', '.rc-ll__costs', '.rc-ll__prompts']
      .map((sel) => ({ sel, r: root.querySelector(sel) ? visible(root.querySelector(sel)!) : null }))
      .filter((x): x is { sel: string; r: DOMRect } => Boolean(x.r));
    const overlaps: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      for (let j = i + 1; j < parts.length; j++) {
        const a = parts[i].r;
        const b = parts[j].r;
        if (a.right - 1 > b.left && a.left + 1 < b.right && a.bottom - 1 > b.top && a.top + 1 < b.bottom) overlaps.push(`${parts[i].sel} <-> ${parts[j].sel}`);
      }
    }
    const smallRows = isTouch
      ? [...root.querySelectorAll('.rc-row')].filter((r) => (visible(r)?.height ?? 99) < 43.5).map((r) => (r.textContent ?? '').slice(0, 30))
      : [];
    const smallText: string[] = [];
    for (const el of root.querySelectorAll('*')) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim())) continue;
      if (!visible(el)) continue;
      const px = parseFloat(getComputedStyle(el).fontSize);
      if (px < 11.95) smallText.push(`${px}px ${(el.textContent ?? '').slice(0, 24)}`);
    }
    return { roots: roots.length, parts: parts.map((x) => x.sel), overlaps, smallRows, smallText };
  }, touch);
  expect(found.roots, `${label}: exactly one visible .rc-ll screen`).toBe(1);
  for (const part of ['.rc-ll__list', '.rc-ll__ledger', '.rc-ll__prompts']) {
    expect(found.parts, `${label}: ${part} was measured`).toContain(part);
  }
  expect(found.parts.length, `${label}: at least 3 parts measured`).toBeGreaterThanOrEqual(3);
  expect(found.overlaps, `${label}: list / ledger / costs / footer overlap`).toEqual([]);
  expect(found.smallRows, `${label}: touch rows under 44 px`).toEqual([]);
  expect(found.smallText, `${label}: text under 12 px`).toEqual([]);
}

/** The seven list + ledger screens (SPEC-0016). Contracts is the Dive sub-view; Market needs the offline sandbox unlocked. */
export const LEDGER_SCREENS = ['sanctuary', 'merchants', 'market', 'contracts', 'class', 'store', 'settings'] as const;

export async function openLedgerScreen(page: Page, screen: (typeof LEDGER_SCREENS)[number]): Promise<void> {
  await page.evaluate((target) => {
    window.__riftide!.openMetaTab!(target === 'contracts' ? { tab: 'dive', step: 'party', sub: 'contracts' } : target);
  }, screen);
  if (screen === 'market') {
    const unlock = page.locator('#market-sandbox-unlock-btn');
    if (await unlock.isVisible()) await unlock.click();
  }
  await page.waitForTimeout(200);
}

export const HUB_TAB_LABELS = ['Dive', 'Vault & Kit', 'Class', 'Sanctuary', 'Merchants', 'Market', 'Store', 'Settings'];

/** SPEC-0015 AC-6: all eight tabs present, on one line, none overlapping each other, the brand plate or the end group. */
export async function expectHubNavFits(page: Page): Promise<void> {
  const nav = await page.evaluate(() => {
    const box = (e: Element | null) => {
      const r = e?.getBoundingClientRect();
      return r ? { l: r.left, r: r.right, t: r.top } : null;
    };
    return {
      tabs: [...document.querySelectorAll('.hub-nav .meta-nav-btn[data-meta-tab]')].map(box),
      brand: box(document.querySelector('.hub-nav .rc-topnav__brand')),
      end: box(document.querySelector('.hub-nav .rc-topnav__end')),
      width: window.innerWidth,
    };
  });
  expect(nav.tabs).toHaveLength(8);
  expect(nav.brand).not.toBeNull();
  expect(nav.end).not.toBeNull();
  const tabs = nav.tabs as Array<{ l: number; r: number; t: number }>;
  for (let i = 1; i < tabs.length; i += 1) {
    expect(tabs[i].l).toBeGreaterThanOrEqual(tabs[i - 1].r - 1);
    expect(Math.abs(tabs[i].t - tabs[0].t)).toBeLessThan(10);
  }
  expect(tabs[0].l).toBeGreaterThanOrEqual(nav.brand!.r - 1);
  expect(tabs[7].r).toBeLessThanOrEqual(nav.end!.l + 1);
  expect(nav.end!.r).toBeLessThanOrEqual(nav.width + 1);
  for (let i = 0; i < 8; i += 1) {
    expect(await page.locator('.hub-nav .meta-nav-btn[data-meta-tab] .rc-tab__full').nth(i).textContent()).toBe(HUB_TAB_LABELS[i]);
  }
}

/** SPEC-0015 AC-9: the Sanctuary backdrop is sharp (no blur filter) and fully opaque. */
export async function expectSharpBackdrop(page: Page, tab: string): Promise<void> {
  const style = await page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('.meta-backdrop-layer.scene-sanctuary')!);
    return { filter: cs.filter, backdrop: cs.getPropertyValue('backdrop-filter') || 'none', opacity: cs.opacity };
  });
  expect(style, `backdrop on ${tab}`).toEqual({ filter: 'none', backdrop: 'none', opacity: '1' });
}

/** SPEC-0015 AC-7: exactly one visible amber primary button, and it is the Dive button. */
export async function expectOnlyDivePrimary(page: Page, where: string): Promise<void> {
  const ids = await page.locator('.rc-btn--primary:visible').evaluateAll((els) => els.map((e) => e.id));
  expect(ids, `primary buttons on ${where}`).toEqual(['dive-quick-btn']);
  await expect(page.locator('#dive-quick-btn'), `Dive button on screen on ${where}`).toBeInViewport();
}
