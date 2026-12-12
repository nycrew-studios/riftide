import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { PlayerClassId } from '../src/sim/types';

const shots = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa-screenshots');

async function loadRaid(page: Page, touch = false) {
  await page.setViewportSize(touch ? { width: 844, height: 390 } : { width: 1280, height: 720 });
  await page.goto('/?map=sunken_vault&models=base&trace=1&controls=wasd' + (touch ? '&touch=1' : ''));
  await page.waitForFunction(() => window.__riftide?.ready);
  await page.evaluate(() => window.__riftide!.setManualStep(true));
}

async function choose(page: Page, who: PlayerClassId, auto = false) {
  await page.evaluate(({ who, auto }) => {
    const api = window.__riftide!;
    api.selectClass(who, { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
    api.setControlScheme(auto ? 'moba' : 'wasd');
    api.setTorchFog(false);
    const d = api.getTelemetry().actors.find(a => a.kind === 'dummy')!;
    if (auto) api.teleportHero(d.x, d.z + 1.5);
    else if (who === 'player') api.teleportHero(d.x + 1.46, d.z);
    else api.teleportHero(1.3, 13.5);
    api.stepTicks(4);
    api.renderNow();
    window.__riftideTrace!.clear();
    if (auto) api.mobaRightClick(d.x, d.z);
  }, { who, auto });
}

async function advance(page: Page, ticks: number) {
  // Present each sample separately. Leave time for the audio retrigger guard between launches.
  await page.evaluate(async count => {
    for (let i = 0; i < count; i++) {
      window.__riftide!.stepLiveInputTicks(1);
      await new Promise(resolve => setTimeout(resolve, 16));
    }
  }, ticks);
}

async function read(page: Page) {
  return page.evaluate(() => {
    const actor = window.__riftide!.getTelemetry().hero!.id;
    const trace = window.__riftideTrace!;
    const events = trace.events().filter(e => e.actor === actor);
    const ticks = (type: string) => events.filter(e => e.type === type).map(e => e.tick);
    const entries = trace.entries().filter(e => (e.actor ?? e.cause?.actor) === actor);
    const effects = entries.filter(e => e.kind === 'vfx' && e.id.startsWith('class_skill:'));
    const sounds = entries.filter(e => e.kind === 'sound');
    return {
      hits: ticks('HIT'), shots: ticks('PROJECTILE'), starts: ticks('MOVE_START'),
      clips: entries.filter(e => e.kind === 'anim' && e.id.startsWith('Base_')).map(e => e.id),
      effects: effects.map(e => e.id.slice(12)),
      flashes: effects.map(e => e.tick),
      draws: sounds.filter(e => e.data?.sampleEndS !== undefined).map(e => e.tick),
      releases: sounds.filter(e => e.cause?.type === 'PROJECTILE' && e.data?.played).map(e => e.tick),
    };
  });
}

function checkLaunches(log: Awaited<ReturnType<typeof read>>, count: number) {
  const groups = [...new Set(log.shots)];
  expect(groups).toHaveLength(count);
  expect(log.flashes).toEqual(groups);
  expect(log.releases).toEqual(groups);
}

test('SPEC-0021 AC-59–61,64: match held light attacks to contact and projectile groups', async ({ page }) => {
  await loadRaid(page);
  for (const who of ['player', 'z_archer', 'wizard'] as const) {
    await choose(page, who, true);
    const interval = await page.evaluate(() => window.__riftide!.getTelemetry().hero!.basicInterval!);
    await advance(page, interval * (who === 'player' ? 2 : 3) + 20);
    await page.keyboard.press('s');
    await advance(page, 1);
    const log = await read(page);
    await page.screenshot({ path: path.join(shots, 'chain-' + who + '-1280x720.png') });
    if (who === 'player') {
      expect(log.clips).toEqual(['Base_Knight_Light1', 'Base_Knight_Light2', 'Base_Knight_HeavyCleave']);
      expect(log.effects).toEqual(['light_1', 'light_2', 'light_3']);
      expect(log.flashes).toEqual(log.hits);
    } else {
      expect(log.effects).toEqual(who === 'wizard'
        ? ['staff_1', 'staff_2', 'staff_3', 'z_staff_4']
        : ['zz_bow_1', 'zz_bow_2', 'zz_bow_3', 'zz_bow_4']);
      expect(log.shots).toHaveLength(4);
      checkLaunches(log, 4);
    }
  }
});

test('SPEC-0021 AC-60: separate charge audio from each launch', async ({ page }) => {
  await loadRaid(page);
  for (const [who, pierce, count] of [['z_archer', true, 5], ['wizard', false, 4], ['z_archer', false, 1]] as const) {
    await choose(page, who);
    await page.mouse.move(941, 357);
    if (pierce) await page.keyboard.down('q');
    else await page.mouse.down({ button: 'right' });
    await advance(page, pierce ? 46 : 40);
    if (pierce) await page.keyboard.up('q');
    else await page.mouse.up({ button: 'right' });
    await advance(page, pierce ? 90 : 17);
    const log = await read(page);
    expect(log.draws).toEqual(log.starts);
    expect(log.draws[0]).toBeLessThan(log.shots[0]);
    checkLaunches(log, count);
  }
});

test('SPEC-0021 AC-62: Stop, Pause and control changes end auto attacks', async ({ page }) => {
  await loadRaid(page);
  for (const end of ['stop', 'pause', 'switch']) {
    await choose(page, 'player', true);
    await advance(page, 18);
    if (end === 'stop') await page.keyboard.press('s');
    else if (end === 'switch') await page.evaluate(() => window.__riftide!.setControlScheme('wasd'));
    else {
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    }
    await page.evaluate(() => window.__riftide!.stepLiveInputTicks(65));
    const log = await read(page);
    expect(log.starts, end).toHaveLength(1);
    expect(log.hits, end).toHaveLength(1);
    expect(await page.evaluate(() => window.__riftide!.getTelemetry().tick)).toBeGreaterThan(70);
  }
});

test.describe('Touch controls', () => {
  test.use({ hasTouch: true });
  test('SPEC-0021 AC-63,65: preserve aim at centre and release a tapped skill', async ({ page }) => {
    await loadRaid(page, true);
    await choose(page, 'z_archer');
    await page.evaluate(() => {
      const api = window.__riftide!;
      const d = api.getTelemetry().actors.find(a => a.kind === 'dummy')!;
      api.teleportHero(d.x + 1.8, d.z);
      api.stepTicks(1);
    });
    const stick = (await page.locator('.stick-left').boundingBox())!;
    await page.mouse.move(stick.x + stick.width / 2 - 30, stick.y + stick.height / 2);
    await page.mouse.down();
    await advance(page, 10);
    await page.mouse.up();
    const aim = (await page.locator('.stick-right').boundingBox())!;
    await page.mouse.move(aim.x + aim.width / 2, aim.y + aim.height / 2);
    await page.mouse.down();
    await advance(page, 14);
    await page.mouse.up();
    const hero = await page.evaluate(() => window.__riftide!.getTelemetry().hero!);
    expect(hero.faceX).toBeLessThan(-.8);
    expect(Math.abs(hero.faceZ)).toBeLessThan(.25);
    expect((await read(page)).starts).toHaveLength(1);
    await choose(page, 'z_archer');
    await page.locator('[data-ability="q"]').tap();
    await advance(page, 24);
    const log = await read(page);
    expect(log.starts).toHaveLength(1);
    expect(log.shots.length).toBeGreaterThan(0);
    await page.screenshot({ path: path.join(shots, 'chain-tap-844x390.png') });
  });
});
