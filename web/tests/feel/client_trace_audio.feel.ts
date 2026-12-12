// SPEC-0027 AC-1/2/3. Capture the actual browser mix from the same raids that check the event trace.
// Use small batches so a software renderer can keep up. The sim still processes every tick.
import { writeFile } from 'node:fs/promises';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { RAID_OP, SEAM_STATE } from '../../src/sim/types';
import { readTrace, saveTrace, waitForRiftide } from './trace';

declare global {
  interface Window {
    __testMix?: { context: AudioContext; stream: MediaStream };
    __finishMix?: () => Promise<string>;
  }
}

async function openRaid(page: Page) {
  await page.addInitScript(() => {
    // Tap only the game's master output. No microphone, system audio or change to the game mix.
    AudioNode.prototype.connect = new Proxy(AudioNode.prototype.connect, {
      apply(connect, source: AudioNode, args: unknown[]) {
        const context = source.context;
        if (context instanceof AudioContext && args[0] === context.destination && !window.__testMix) {
          const tap = context.createMediaStreamDestination();
          Reflect.apply(connect, source, [tap]);
          window.__testMix = { context, stream: tap.stream };
        }
        return Reflect.apply(connect, source, args);
      },
    });
  });
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/?map=citadel_grounds&trace=1');
  await waitForRiftide(page);
  await page.mouse.click(2, 385);
  await page.evaluate(async () => {
    const api = window.__riftide!;
    api.selectClass('player');
    api.setManualStep(true);
    api.stepTicks(1);
    await window.__testMix!.context.resume();
  });
}

async function record(page: Page) {
  await page.evaluate(async () => {
    const recorder = new MediaRecorder(window.__testMix!.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 192000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = ({ data }) => chunks.push(data);
    window.__finishMix = () => new Promise((resolve, reject) => {
      recorder.onstop = () => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(new Blob(chunks));
      };
      recorder.stop();
    });
    await new Promise((resolve) => setTimeout(resolve, 750));
    window.__riftideTrace!.clear();
    recorder.start();
  });
}

async function finish(page: Page, info: TestInfo, name: string) {
  await page.waitForTimeout(1000); // Include the tail of the final chord.
  const mix = await page.evaluate(() => window.__finishMix!());
  // The list reporter discards attachments supplied only as a body. Keep the actual audio on disk.
  const path = info.outputPath(name + '.webm');
  await writeFile(path, Buffer.from(mix, 'base64'));
  await info.attach(name + '.webm', { path, contentType: 'audio/webm' });
  const trace = await readTrace(page);
  await saveTrace(info, name, trace);
  return trace.filter((e) => e.kind === 'sound');
}

// Schedule from the start time to avoid adding render time to every interval.
async function advance(page: Page, ticks: number) {
  await page.evaluate(async (ticks) => {
    const start = performance.now();
    for (let elapsed = 0; elapsed < ticks; ) {
      const batch = Math.min(10, ticks - elapsed);
      window.__riftide!.stepTicks(batch);
      elapsed += batch;
      await new Promise((resolve) => setTimeout(resolve, start + (elapsed * 1000) / 60 - performance.now()));
    }
  }, ticks);
}

test('SPEC-0027: a released rescue stops breathing and a new rescue completes', async ({ page }, info) => {
  await openRaid(page);
  const target = await page.evaluate(() => {
    const api = window.__riftide!;
    const abi = api.scenario!()!;
    const hero = api.getTelemetry().hero!;
    const ally = abi.spawnPlayer('player', 1, hero.x + 1.2, hero.z, 180, true);
    const rival = abi.spawnPlayer('player', 2, hero.x + 2.7, hero.z, 90, true);
    api.stepTicks(1);
    abi.setHp(ally, 1);
    for (let i = 0; i < 180 && !abi.down(ally).down; i++) {
      abi.queueInput(rival, { moveX: 0, moveZ: 0, aimYaw: Math.PI / 2, cmdMask: i % 20 === 0 ? 1 : 0 });
      api.stepTicks(1);
    }
    if (!abi.down(ally).down) throw new Error('The ally must be down before the rescue');
    abi.place(rival, hero.x + 20, hero.z);
    api.stepTicks(65);
    return ally;
  });
  await record(page);
  const act = (op: number) => page.evaluate(([op, id]) => window.__riftide!.raidAction!(op, -1, id), [op, target]);
  await act(RAID_OP.REVIVE);
  await advance(page, 75);
  await act(RAID_OP.REVIVE_STOP);
  await advance(page, 65);
  await act(RAID_OP.REVIVE);
  await advance(page, 310);
  const sounds = await finish(page, info, 'rescue');
  const cues = sounds.filter((e) => e.id.startsWith('rescue_'));
  expect(cues.map((e) => e.id)).toEqual([
    'rescue_start', 'rescue_breath', 'rescue_breath', 'rescue_cut',
    'rescue_start', ...Array(9).fill('rescue_breath'), 'rescue_gasp',
  ]);
  expect(cues.filter((e) => !e.data?.played)).toEqual([]);
});

test('SPEC-0027: a refused tear stays silent, movement cuts the countdown and the retry extracts', async ({ page }, info) => {
  await openRaid(page);
  const tear = () => page.evaluate((op) => {
    const api = window.__riftide!;
    api.raidAction!(op, -1, 0, -1, api.getTelemetry().seams[0].index);
  }, RAID_OP.TEAR);
  await tear();
  await page.evaluate(() => window.__riftide!.stepTicks(2));
  expect((await readTrace(page)).filter((e) => e.id === 'exit_latch')).toEqual([]);
  await page.evaluate(() => {
    const api = window.__riftide!;
    api.stepTicks(api.getTelemetry().raidStatus!.firstTearTick);
    const seam = api.getTelemetry().seams[0];
    api.teleportHero(seam.x + 0.6, seam.z);
    api.scenario!()!.spawnPlayer('wizard', 1, seam.x - 1.4, seam.z, 0, true);
    api.stepTicks(5);
  });
  await tear();
  const state = await page.evaluate(() => {
    const api = window.__riftide!;
    api.stepTicks(1);
    const remaining = api.getTelemetry().seams[0].chargeTicksLeft;
    if (remaining) api.stepTicks(remaining + 5);
    return api.getTelemetry().seams[0].state;
  });
  expect(state).toBe(SEAM_STATE.OPEN);
  await record(page);
  await tear();
  await advance(page, 80);
  await page.evaluate(() => window.__riftide!.stepTicks(1, { moveX: 1 }));
  await advance(page, 70);
  await tear();
  await advance(page, 300);
  const sounds = await finish(page, info, 'extraction');
  const cues = sounds.filter((e) => e.id.startsWith('exit_'));
  expect(cues.map((e) => e.id)).toEqual([
    'exit_latch', 'exit_tick', 'exit_cut', 'exit_latch', ...Array(4).fill('exit_tick'),
  ]);
  expect(cues.filter((e) => !e.data?.played)).toEqual([]);
  expect(sounds.filter((e) => e.id === 'extract_success')).toHaveLength(1);
  const events = await page.evaluate(() => window.__riftideTrace!.events());
  expect(new Set(events.filter((e) => e.type === 'EXTRACT').map((e) => e.actor)).size).toBe(2);
});
