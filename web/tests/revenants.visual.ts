import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const shots = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa-screenshots');

for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390]]) {
  test(`SPEC-0021 AC-66,70,71: Bell Court and North Bell Chapel at ${width}x${height}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => {
      if (msg.type() === 'error' || /shader error/i.test(msg.text())) errors.push(msg.text());
    });
    await page.setViewportSize({ width, height });
    await page.goto('/?map=citadel_grounds_2&trace=1&models=base' + (width === 844 ? '&touch=1' : ''));
    await page.waitForFunction(() => window.__riftide?.ready);
    const snap = async (key: string) => {
      await page.evaluate(async () => {
        await document.fonts.ready;
        window.__riftide!.renderNow();
      });
      await page.screenshot({ path: path.join(shots, 'revenant-' + key + '-' + width + 'x' + height + '.png') });
    };
    const bar = page.locator('.boss-bar');
    await page.evaluate(() => {
      const api = window.__riftide!;
      api.setManualStep(true);
      api.selectClass('player');
      api.stepTicks(2);
    });
    await expect(bar).toBeHidden();
    const health = await page.evaluate(() => {
      const api = window.__riftide!;
      api.teleportHero(0, -.5);
      api.stepTicks(2);
      const warden = api.getTelemetry().actors.find(a => a.kind === 'bellwarden')!;
      const hp = Math.round(warden.maxHp * .55);
      if (!api.scenario!()!.setHp(warden.id, hp)) throw new Error('Could not damage Bellwarden');
      api.stepTicks(1);
      return { hp, maxHp: warden.maxHp };
    });
    await expect(bar).toBeVisible();
    await expect(bar.locator('.boss-name')).toHaveText('BELLWARDEN · BELL COURT');
    await expect(bar.locator('.boss-hp')).toHaveText(health.hp + ' / ' + health.maxHp);
    await snap('bell');
    // AC-69. A phone can put a rift bearing directly between the boss and the bar.
    const overlap = await bar.evaluate(node => {
      const a = node.getBoundingClientRect();
      return [...document.querySelectorAll<HTMLElement>('.gear-tier-pip')].some(pip => {
        const b = pip.getBoundingClientRect();
        return getComputedStyle(pip).visibility === 'visible' && b.width > 0 &&
          a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      });
    });
    expect(overlap).toBe(false);
    const kinds = await page.evaluate(async () => {
      const api = window.__riftide!;
      await api.setMap('rupture_valley');
      api.selectClass('player');
      api.teleportHero(0, -49);
      api.stepTicks(2);
      const t = api.getTelemetry();
      const variants = ['grunt', 'grunt_elite', 'wretch'];
      const ids = variants.map((kind, i) => {
        const enemy = t.actors.find(a => a.kind === kind)!;
        if (!api.scenario!()!.place(enemy.id, (i - 1) * 2.65, -52)) throw new Error(kind);
        return enemy.id;
      });
      api.stepTicks(2);
      return ids.map(id => api.getTelemetry().actors.find(a => a.id === id)?.kind);
    });
    expect(kinds).toEqual(['grunt', 'grunt_elite', 'wretch']);
    await expect(bar).toBeHidden();
    await snap('chapel');
    expect(errors).toEqual([]);
  });
}
