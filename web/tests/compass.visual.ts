import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { checkOverlaps } from './hudGeometry';
import { centreIntrusions } from './lootGates';

const shots = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa-screenshots');
const pip = '.compass-pip:not(.hidden)';

for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390]]) {
  const touch = width === 844;
  const map = touch ? 'rupture_reaches' : 'rupture_valley';
  test(`SPEC-0021 AC-57: three rift bearings stay readable in ${map} at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`/?map=${map}&trace=1${touch ? '&touch=1' : ''}`);
    await page.waitForFunction(() => window.__riftide?.ready);
    await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
      api.setManualStep(true);
      api.stepTicks(1);
    });
    // Start at the authored spawn. Follow the route to the second crowded view.
    const stops = touch
      ? [{ name: 'billet' }, { name: 'pass', x: -15.5, z: -97 }]
      : [{ name: 'yard' }, { name: 'grove', x: 47, z: -47 }];
    for (const stop of stops) {
      await page.evaluate(async pos => {
        const api = window.__riftide!;
        if (pos.x !== undefined && pos.z !== undefined) api.teleportHero(pos.x, pos.z);
        api.stepTicks(1);
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(resolve));
        api.renderNow();
      }, stop);
      await expect(page.locator(pip)).toHaveCount(3);
      await page.screenshot({ path: path.join(shots, `compass-${stop.name}-${width}x${height}.png`) });
      const overlaps = await checkOverlaps(page, [
        pip, '.hud-tl', '.hud-tr', '.hud-bl', '#tactical-minimap', '.hud-kit', '#consumable-belt',
        '.stick-left', '.hud-touchact', '.interact-prompt', '#raid-actions',
      ]);
      expect(overlaps.filter(row => row.includes(pip)), stop.name).toEqual([]);
      expect(await centreIntrusions(page, { x0: .3, x1: .7, y0: .3, y1: .7 }, [pip])).toEqual([]);
      const bearings = await page.locator(pip).evaluateAll(nodes => {
        const { hero, seams } = window.__riftide!.getTelemetry();
        return nodes.map(node => {
          const index = Number((node as HTMLElement).dataset.seamIndex);
          const seam = seams.find(s => s.index === index)!;
          const arrow = node.querySelector<HTMLElement>('.compass-chevron')!;
          const angle = Math.atan2(seam.x - hero!.x, hero!.z - seam.z) * 180 / Math.PI;
          return { index, angle, rotation: parseFloat(arrow.style.transform.slice(7)), text: node.textContent };
        });
      });
      expect(bearings.map(b => b.index).sort()).toEqual([0, 1, 2]);
      for (const b of bearings) {
        expect(Math.abs(b.angle - b.rotation)).toBeLessThan(.06);
        expect(b.text).toContain(`Rift ${b.index + 1}`);
      }
    }
  });
}
