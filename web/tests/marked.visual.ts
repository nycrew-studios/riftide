import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { markHero } from './feel/markScene';
import { waitForRiftide } from './feel/trace';

const SHOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa-screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390]]) {
  test(`SPEC-0022 AC-14: anonymous Marked label at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/?map=citadel_grounds&trace=1&allies=0&rivals=0' + (width === 844 ? '&touch=1' : ''));
    await waitForRiftide(page);
    await markHero(page);
    const tag = page.locator('#marked-status');
    await expect(tag).toBeVisible();
    await expect(tag).toHaveText('Marked');
    await expect(tag).toBeInViewport({ ratio: 1 });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      window.__riftide!.stepTicks(1);
    });
    const overlaps = await tag.evaluate(el => {
      const a = el.getBoundingClientRect();
      const nearby = [
        '.hud-hero-crest', '.hud-hpnum', '.hud-pframe__name', '.hud-pframe__foot', '.hud-bar',
        '.regen-pill', '.hud-tl', '.hud-kit', '.compass-pip', '.raid-banner.show',
      ];
      return Array.from(document.querySelectorAll(nearby.join(','))).filter(node => {
        const b = node.getBoundingClientRect();
        return b.width && b.height && b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top;
      }).map(node => node.className);
    });
    expect(overlaps).toEqual([]);
    expect(await tag.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
    await page.screenshot({ path: path.join(SHOT_DIR, `marked-${width}x${height}.png`) });
  });
}
