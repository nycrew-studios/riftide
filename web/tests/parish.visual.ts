import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

// Headless gate for The Drowned Parish (citadel_grounds_2): the daylight "hollow" kit, five squads of three on
// five landings, and the draw budget, at the three supported viewports. Screenshots land in qa-screenshots/.

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SHOT_DIR = path.resolve(THIS_DIR, '../qa-screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const PARISH = '/?map=citadel_grounds_2&models=base';

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`HTTP ${res.status()}: ${res.url()}`);
  });
  return errors;
}

async function enterParish(page: Page, url = PARISH): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.__riftide?.ready), undefined, { timeout: 30000 });
  // Quick Dive as a player would (the hub opens on Dive with the Swordmaster on a first play): the debug API's
  // selectClass seats no bots unless told to
  await expect(page.locator('#dive-quick-btn')).toBeVisible();
  await page.click('#dive-quick-btn');
  // SPEC-0014: the first raid shows the deploy veil, which a player skips; a later local raid hands over at once (no veil)
  const drop = page.locator('#deploy-drop-btn');
  if (await drop.waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false)) await drop.click();
  await expect(page.locator('#deploy-veil')).toBeHidden({ timeout: 3000 });
  await page.evaluate(() => {
    const api = window.__riftide!;
    api.setManualStep(true);
    api.stepTicks(6);
  });
  // Hero GLBs finish loading after the first frames
  await page.waitForTimeout(2000);
  await page.evaluate(() => window.__riftide!.renderNow());
}

test.describe('The Drowned Parish', () => {
  test('seats five squads of three on five landings, in daylight, inside the draw budget', async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await enterParish(page);

    const tel = await page.evaluate(() => window.__riftide!.getTelemetry());
    expect(tel.phase).toBe('playing');
    expect(tel.roomName).toBe('South Landing');
    expect(tel.players.length).toBe(15);
    const squads = new Map<number, number>();
    for (const p of tel.players) squads.set(p.team, (squads.get(p.team) ?? 0) + 1);
    expect([...squads.entries()].sort((a, b) => a[0] - b[0])).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
      [4, 3],
      [5, 3],
    ]);
    // 15 raiders and the parish's monsters
    expect(tel.actors.length).toBeGreaterThanOrEqual(55);
    expect(tel.drawCalls, `landing drawCalls=${tel.drawCalls}`).toBeLessThanOrEqual(50);
    await page.screenshot({ path: path.join(SHOT_DIR, 'parish-01-landing-1920x1080.png') });

    // Every squad stands on a landing of its own, far from the others
    const landings = new Map<number, { x: number; z: number }>();
    for (const p of tel.players) if (!landings.has(p.team)) landings.set(p.team, { x: p.x, z: p.z });
    const spots = [...landings.values()];
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        expect(Math.hypot(spots[i].x - spots[j].x, spots[i].z - spots[j].z)).toBeGreaterThan(55);
      }
    }

    // Walk the camera through the parish: every stop draws inside the budget before the fighting starts
    const stops: Array<[string, number, number]> = [
      ['garden', 0, 45],
      ['bell-court', 0, 6],
      ['east-landing', 76, 26],
      ['rift-terrace', 40, 40],
      ['north-west-landing', -50, -74],
    ];
    let n = 1;
    for (const [name, x, z] of stops) {
      const stop = await page.evaluate(
        ([sx, sz]) => {
          const api = window.__riftide!;
          api.teleportHero(sx, sz);
          api.stepTicks(4, { aimYaw: Math.PI });
          for (let i = 0; i < 4; i++) api.renderNow();
          return api.getTelemetry();
        },
        [x, z] as const
      );
      expect(stop.drawCalls, `${name} drawCalls=${stop.drawCalls}`).toBeLessThanOrEqual(50);
      expect(stop.triangles, `${name} triangles=${stop.triangles}`).toBeLessThan(400_000);
      n++;
      await page.screenshot({ path: path.join(SHOT_DIR, `parish-0${n}-${name}-1920x1080.png`) });
    }

    await page.evaluate(() => {
      window.__riftide!.setCameraOverview(true);
      for (let i = 0; i < 4; i++) window.__riftide!.renderNow();
    });
    await page.screenshot({ path: path.join(SHOT_DIR, 'parish-07-overview-1920x1080.png') });
    expect(errors).toEqual([]);
  });

  test('holds together at 1280x720 and on a phone in landscape', async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await enterParish(page);
    await page.screenshot({ path: path.join(SHOT_DIR, 'parish-08-landing-1280x720.png') });

    await page.setViewportSize({ width: 844, height: 390 });
    await enterParish(page, `${PARISH}&touch=1`);
    const tel = await page.evaluate(() => window.__riftide!.getTelemetry());
    expect(tel.players.length).toBe(15);
    expect(tel.drawCalls, `phone drawCalls=${tel.drawCalls}`).toBeLessThanOrEqual(50);
    await expect(page.locator('#touch-controls')).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, 'parish-09-landing-844x390-touch.png') });
    expect(errors).toEqual([]);
  });
});
