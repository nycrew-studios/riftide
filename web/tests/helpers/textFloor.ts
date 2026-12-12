// SPEC-0011 AC-3, the computed-style half: no visible text node under 12 px. Used by visual.spec.ts at 1280x720.
import { expect, type Page } from '@playwright/test';

/** Every visible text node under 12 px inside `roots`, as "<size>px "<text>" in <tag>.<class>". */
export async function smallText(page: Page, roots: string): Promise<string[]> {
  return page.evaluate((selector) => {
    const out: string[] = [];
    const seen = new Set<Element>();
    for (const root of document.querySelectorAll(selector)) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement;
        const text = node.textContent?.trim();
        if (!el || !text || seen.has(el) || el.closest('style, script, option')) continue;
        seen.add(el);
        if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        if (el.getBoundingClientRect().width === 0) continue;
        // SVG text sizes are in viewBox units: scale them to the screen.
        const ctm = el instanceof SVGGraphicsElement ? el.getScreenCTM() : null;
        const px = parseFloat(getComputedStyle(el).fontSize) * (ctm ? Math.hypot(ctm.a, ctm.b) : 1);
        if (px < 11.99) out.push(`${Math.round(px * 10) / 10}px "${text.slice(0, 24)}" in ${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}`);
      }
    }
    return out;
  }, roots);
}

/** Fail with the list of small text nodes. `where` names the screen in the failure message. */
export async function expectTextFloor(page: Page, where: string, roots = 'body'): Promise<void> {
  expect(await smallText(page, roots), `text under 12 px on ${where} (SPEC-0011 AC-3)`).toEqual([]);
}
