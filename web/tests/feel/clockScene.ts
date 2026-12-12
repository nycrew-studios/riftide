import { test, expect } from '@playwright/test';
import { startOnlineServer } from './onlineServer';
import { waitForRiftide } from './trace';

// SPEC-0021 AC-88. Stop paints without blocking timers, socket messages or the real host.
test('AC-88 | an online hero remains responsive between display frames', async ({ browser }, info) => {
  const srv = await startOnlineServer({ squads: 1, squadSize: 1 });
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, deviceScaleFactor: 0.5 });
  try {
    const page = await ctx.newPage();
    await page.goto(srv.httpUrl + '/?trace=1&touch=1');
    await waitForRiftide(page);
    await page.evaluate(url => window.__riftide!.online!()!.connectLobby(url, 'alpha'), srv.lobbyUrl);
    await page.waitForFunction(() => window.__riftide!.online!()!.getState().status === 'connected');
    await page.evaluate(() => window.__riftide!.online!()!.setReady(true, false, ''));
    await page.waitForFunction(() => {
      const t = window.__riftide!.getTelemetry();
      return t.phase === 'playing' && t.hero && t.tick > 120;
    }, null, { timeout: 60000 });

    if (process.env.FEEL_CAPTURE) await page.screenshot({ path: info.outputPath('before-stall.png') });
    const sample = await page.evaluate(async () => {
      const api = window.__riftide!;
      const client = api.online!()!;
      const paint = window.requestAnimationFrame;
      const step = client.stepRaidTick;
      const deferred: FrameRequestCallback[] = [];
      let steps = 0, commands = 0, confirmed = 0;
      // The first native callback drains the already scheduled display frame.
      window.requestAnimationFrame = cb => deferred.push(cb);
      await new Promise(resolve => paint.call(window, resolve));
      const initial = api.getTelemetry();
      const start = performance.now();
      const samples: number[] = [];
      try {
        client.stepRaidTick = input => {
          steps++;
          if (input.cmdMask) commands++;
          const state = step.call(client, input);
          if (state) confirmed = state.confirmedTick;
          return state;
        };
        api.scriptInput!({ moveX: 1 }, 1);
        const timer = setInterval(() => samples.push(steps), 100);
        await new Promise(resolve => setTimeout(resolve, 1500));
        clearInterval(timer);
        const elapsed = performance.now() - start;
        const final = api.getTelemetry();
        return { elapsed, steps, commands, samples, confirmed, startTick: initial.tick,
          deltaX: final.hero!.x - initial.hero!.x, phase: final.phase };
      } finally {
        api.scriptInput!(null);
        client.stepRaidTick = step;
        window.requestAnimationFrame = paint;
        deferred.forEach(cb => paint.call(window, cb));
      }
    });
    await info.attach('clock.json', { body: JSON.stringify(sample), contentType: 'application/json' });
    console.log('Online clock', JSON.stringify(sample));
    if (process.env.FEEL_CAPTURE) {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({ path: info.outputPath('after-stall.png') });
    }
    const hz = sample.steps * 1000 / sample.elapsed;
    expect(hz).toBeGreaterThanOrEqual(50);
    expect(hz).toBeLessThanOrEqual(62);
    expect(sample.phase).toBe('playing');
    expect(sample.commands).toBe(1);
    expect(sample.confirmed - sample.startTick).toBeGreaterThan(40);
    expect(sample.deltaX).toBeGreaterThan(0.25);

    // AC-89. The server must keep advancing, but a command issued under the menu cannot escape.
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-screen.show')).toBeVisible();
    const paused = await page.evaluate(async () => {
      const api = window.__riftide!;
      const client = api.online!()!;
      const step = client.stepRaidTick;
      let calls = 0, moves = 0, attacks = 0;
      try {
        client.stepRaidTick = input => {
          calls++;
          if (input.moveX || input.moveZ) moves++;
          if (input.cmdMask & 1) attacks++;
          return step.call(client, input);
        };
        api.scriptInput!({ moveX: -1 }, 1);
        await new Promise(resolve => setTimeout(resolve, 400));
        return { calls, moves, attacks };
      } finally {
        api.scriptInput!(null);
        client.stepRaidTick = step;
      }
    });
    expect(paused.calls).toBeGreaterThan(0);
    expect(paused.moves).toBe(0);
    expect(paused.attacks).toBe(0);

    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-screen.show')).toBeHidden();
    const resumed = await page.evaluate(async () => {
      const client = window.__riftide!.online!()!;
      const step = client.stepRaidTick;
      const directions: number[][] = [[], [], []];
      let phase = 0;
      const visibility = (hidden: boolean) => {
        Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      };
      try {
        client.stepRaidTick = input => {
          directions[phase].push(input.moveX);
          return step.call(client, input);
        };
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight' }));
        await new Promise(resolve => setTimeout(resolve, 250));
        // A visibility change can occur without a blur or a matching keyup.
        phase = 1;
        visibility(true);
        await new Promise(resolve => setTimeout(resolve, 410));
        phase = 2;
        visibility(false);
        await new Promise(resolve => setTimeout(resolve, 250));
        return directions;
      } finally {
        client.stepRaidTick = step;
        Reflect.deleteProperty(document, 'hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowRight' }));
      }
    });
    expect(resumed[0]).toContain(1);
    for (const values of resumed.slice(1)) {
      expect(values.length).toBeGreaterThan(0);
      expect(values.every(value => value === 0)).toBe(true);
    }

  } finally {
    await ctx.close();
    await srv.stop();
  }
});
