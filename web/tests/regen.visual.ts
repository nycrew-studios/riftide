// SPEC-0002 AC-8: the hero's HP bar during a drink's heal over time, at the three supported viewports. The bar shows
// the green ghost segment for the health still to come, the countdown pill beside it, and the fill rises step by step
// toward the ghost (it fills, it does not jump). Driven like the feel trace (manual step, the scenario ABI, the real
// TONIC command), so the picture is the sim's state. Screenshots land in qa-screenshots/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const SHOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa-screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const CMD_TONIC = 22;
const VIEWPORTS = [
  { name: '1920x1080', width: 1920, height: 1080, query: '' },
  { name: '1280x720', width: 1280, height: 720, query: '' },
  { name: '844x390-touch', width: 844, height: 390, query: '&touch=1' },
];

for (const vp of VIEWPORTS) {
  test(`SPEC-0002 AC-8: the HP bar's regen ghost and smooth fill at ${vp.name}`, async ({ page }) => {
    test.setTimeout(180_000); // swiftshader under parallel workers: the 1080p load alone can take over a minute
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto(`/?map=citadel_grounds&trace=1${vp.query}`);
    await page.waitForFunction(() => Boolean(window.__riftide?.ready), undefined, { timeout: 30_000 });

    const run = await page.evaluate((CMD_TONIC) => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.setManualStep(true);
      api.setTorchFog(false);
      api.stepTicks(1);
      const abi = api.scenario?.();
      if (!abi) throw new Error('scenario ABI unavailable');
      const hero = api.getTelemetry().hero!;
      abi.setHp(hero.id, 300);
      api.stepTicks(1, { cmdMask: 1 << CMD_TONIC });
      for (let i = 0; i < 30 + 60; i++) api.stepTicks(1); // the commit, then a second of the regen
      api.renderNow();
      const h = api.getTelemetry().hero!;
      return { hp: h.hp, maxHp: h.maxHp };
    }, CMD_TONIC);
    expect(run.hp, 'a second of regen came in').toBeGreaterThan(300);
    expect(run.hp).toBeLessThan(600);

    // The width the HUD sets (a % of the track). The laid-out box trails it by .bar-fill's width transition, which
    // does not advance between manual steps, so the inline style is what the HUD decided this frame.
    const widthPct = (sel: string) =>
      page.locator(sel).first().evaluate((el) => Number.parseFloat((el as HTMLElement).style.width) || 0);
    // Let the HUD's smoothed fill settle onto the sim's health before measuring.
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.__riftide!.renderNow());

    const ghost = page.locator('.hp-regen-ghost.active');
    await expect(ghost).toHaveCount(1);
    const fill = await widthPct('.hp-fill');
    const ghostW = await widthPct('.hp-regen-ghost');
    expect(fill).toBeGreaterThan(0);
    expect(ghostW - fill, 'the ghost reaches past the fill by the health still to come').toBeGreaterThan(10);
    const pill = page.locator('.regen-pill:not(.hidden)');
    await expect(pill).toBeVisible();
    await expect(pill).toHaveText(/^✚ \d+\.\ds$/);
    await page.screenshot({ path: path.join(SHOT_DIR, `regen-hud-${vp.name}.png`) });

    // The fill rises toward the ghost a little every few ticks; the ghost's end stays put (the dose is committed).
    const fills: number[] = [];
    const ghosts: number[] = [];
    for (let i = 0; i < 4; i++) {
      await page.evaluate(() => {
        const api = window.__riftide!;
        for (let t = 0; t < 30; t++) api.stepTicks(1);
        api.renderNow();
      });
      await page.waitForTimeout(400);
      fills.push(await widthPct('.hp-fill'));
      ghosts.push(await widthPct('.hp-regen-ghost'));
    }
    for (let i = 1; i < fills.length; i++) {
      expect(fills[i], `fill ${i}`).toBeGreaterThan(fills[i - 1]);
      expect(Math.abs(ghosts[i] - ghosts[0]), `ghost ${i}`).toBeLessThan(0.6);
    }
    expect(errors).toEqual([]);
  });
}
