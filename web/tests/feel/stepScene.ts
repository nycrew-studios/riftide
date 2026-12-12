import { expect, test } from '@playwright/test';
import { SFX_CUE_IDS } from '../../src/feedback/sfxManifest';
import { waitForRiftide } from './trace';

const routes = [
  { map: 'citadel_grounds_2', hero: 'player', x: 0, z: 11, dx: 0, dz: 1, material: 'wood' },
  { map: 'rupture_valley', hero: 'z_archer', x: 41, z: -50, dx: 0, dz: 1, material: 'meadow' },
  { map: 'obsidian_citadel', hero: 'wizard', x: -42, z: -107, dx: -1, dz: 0, material: 'iron' },
] as const;

for (const route of routes) {
  test('SPEC-0021 AC-82/83: local footsteps on ' + route.material, async ({ page }, info) => {
    const touch = route.hero === 'z_archer';
    await page.setViewportSize(touch ? { width: 844, height: 390 } : { width: 1280, height: 720 });
    await page.goto('/?trace=1&map=' + route.map + (touch ? '&touch=1' : ''));
    await waitForRiftide(page);
    await page.evaluate(({ hero }) => {
      const api = window.__riftide!;
      api.setManualStep(true);
      api.selectClass(hero);
    }, route);
    await page.waitForFunction(n => window.__riftide!.getTelemetry().loadedAudioCount >= n, SFX_CUE_IDS.length);
    const walk = async (muted: boolean) => page.evaluate(async ({ route, muted }) => {
      const api = window.__riftide!;
      const trace = window.__riftideTrace!;
      trace.clear();
      api.teleportHero(route.x, route.z);
      api.stepTicks(1);
      const local = () => trace.entries().filter(e => e.kind === 'sound' && e.id === 'footstep_stone'
        && e.data?.listenerDist === undefined);
      const displaced = local().length;
      trace.clear();
      const input = { moveX: route.dx, moveZ: route.dz, aimYaw: route.dx ? Math.PI / 2 : Math.PI };
      const positions: number[][] = [];
      for (let i = 0; i < (muted ? 48 : 115); i++) {
        // Respect the Web Audio repeat guard when the manual simulation runs faster than real time.
        if (!muted && i % 5 === 0) await new Promise(resolve => setTimeout(resolve, 55));
        api.stepTicks(1, input);
        const { tick, hero } = api.getTelemetry();
        positions.push([tick, hero!.x, hero!.z, hero!.walkSpeed]);
      }
      const footsteps = local();
      const clips = trace.entries().filter(e => e.kind === 'anim' && e.actor === api.getTelemetry().hero!.id);
      trace.clear();
      api.stepTicks(1);
      for (let i = 0; i < 8; i++) api.renderNow();
      return { displaced, footsteps, clips, positions, stopped: local().length };
    }, { route, muted });
    const run = await walk(false);
    await info.attach('stride', { body: JSON.stringify(run), contentType: 'application/json' });
    console.log(route.map, JSON.stringify({ displaced: run.displaced, clips: run.clips.map(e => e.id),
      start: run.positions[0], end: run.positions.at(-1), contacts: run.footsteps.map(e => [e.tick, e.data?.surface, e.data?.played]) }));
    await page.screenshot({ path: info.outputPath('route.png') });
    expect(run.displaced).toBe(0);
    expect(run.stopped).toBe(0);
    expect(run.clips.some(e => e.id === 'Running_A')).toBe(true);
    expect(run.footsteps.length).toBeGreaterThanOrEqual(8);
    for (const [i, contact] of run.footsteps.entries()) {
      expect(contact.data?.played).toBe(true);
      const [, x, z] = run.positions.find(p => p[0] === contact.tick)!;
      if (route.material === 'wood') expect(contact.data?.surface).toBe(z >= 14 ? 'wood' : 'stone');
      if (route.material === 'iron') expect(contact.data?.surface).toBe(x < -45 && x > -51 ? 'iron' : 'stone');
      if (i) {
        const interval = contact.tick - run.footsteps[i - 1].tick;
        // A run cycle at these speeds takes 23–28 ticks. A collision can interrupt it in the grove.
        expect(interval).toBeGreaterThanOrEqual(10);
        if (route.material !== 'meadow') expect(interval).toBeLessThanOrEqual(14);
      }
    }
    expect(run.footsteps.some(e => e.data?.surface === route.material && e.data?.played)).toBe(true);
    if (route.hero === 'player') expect(run.footsteps[0].data?.surface).toBe('stone');
    await page.keyboard.press('n');
    const muted = await walk(true);
    expect(muted.footsteps.some(e => e.data?.played)).toBe(false);
    expect(muted.displaced).toBe(0);
  });
}
