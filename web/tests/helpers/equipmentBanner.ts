import { expect, type Page } from '@playwright/test';
import { checkOverlaps } from '../hudGeometry';

/** Gate 6 swaps to Mage. Keep the single confirmation above the play area at both viewport sizes. */
export async function expectEquipmentBanner(page: Page): Promise<void> {
  const result = await page.evaluate(() => {
    const entries = window.__riftideTrace!.entries();
    const banner = document.querySelector<HTMLElement>('.raid-banner')!;
    return {
      confirmations: entries.filter(e => e.kind === 'banner' && e.id.startsWith('EQUIPPED · ')).length,
      duplicates: entries.filter(e => e.kind === 'float' && e.data?.kind === 'equip'),
      bottom: banner.getBoundingClientRect().bottom / innerHeight,
    };
  });
  // The trace includes short messages even if the deploy veil outlasts the banner animation.
  expect(result.confirmations).toBeGreaterThan(0);
  expect(result.duplicates).toEqual([]);
  expect(result.bottom, 'equipment confirmation covers the centre of the raid').toBeLessThanOrEqual(0.3);
  expect(await checkOverlaps(page, ['.raid-banner', '.hud-bl', '.hud-tr', '.compass-pip:not(.hidden)'])).toEqual([]);
}
