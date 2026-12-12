import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const shots = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa-screenshots');
const stone = /\/(hades_stone|torch_ink_wall)_(albedo|bump)\.png$/;

// Measure two floor patches beside the hero. Exclude the hero, torches, walls and HUD.
async function capture(page: Page, name: string) {
  await page.evaluate(() => window.__riftide!.renderNow());
  const shot = await page.screenshot({ path: path.join(shots, 'stone-load-' + name + '.png') });
  return page.evaluate(async src => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const sample = (x: number) => {
      const { data } = ctx.getImageData(x * image.width, 0.39 * image.height, 0.06 * image.width, 0.08 * image.height);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
      return Math.round(sum * 4 / data.length);
    };
    return [sample(0.39), sample(0.55)];
  }, 'data:image/png;base64,' + shot.toString('base64'));
}

for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390]]) {
  test(`SPEC-0021 AC-81: Citadel stone stays visible at ${width}x${height} during slow loading`, async ({ page }) => {
    // A successful HTTP response can precede decoding by several frames.
    // Observe uploads so a permanently blurry preview cannot pass the test.
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (/GL_INVALID|WebGL: INVALID|WebGL: OUT_OF_MEMORY/.test(message.text())) errors.push(message.text());
    });
    await page.addInitScript(pattern => {
      const stone = new RegExp(pattern);
      const urls = new Set<string>();
      Object.assign(window, { stoneUploads: urls });
      const gl = WebGL2RenderingContext.prototype;
      for (const key of ['texSubImage2D', 'texImage2D'] as const) {
        Object.defineProperty(gl, key, { value: new Proxy(gl[key], {
          apply(target, context, args) {
            const image = args.at(-1);
            const result = Reflect.apply(target, context, args);
            if (image instanceof HTMLImageElement && stone.test(image.src)) urls.add(image.src);
            return result;
          },
        }) });
      }
    }, stone.source);
    const uploaded = () => page.evaluate(() => {
      window.__riftide!.renderNow();
      return (window as Window & { stoneUploads?: Set<string> }).stoneUploads?.size;
    });
    const requests = new Set<string>();
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const fail = width === 844;
    await page.setViewportSize({ width, height });
    await page.route(stone, async route => {
      requests.add(path.basename(route.request().url()));
      await hold;
      if (fail) await route.abort();
      else await route.continue();
    });
    try {
      await page.goto('/?map=citadel_grounds&trace=1' + (fail ? '&touch=1' : ''), { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__riftide?.ready);
      await page.evaluate(() => {
        const api = window.__riftide!;
        api.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
        api.setManualStep(true);
        api.stepTicks(6);
      });
      await expect.poll(() => requests.size).toBe(4);
      await page.evaluate(() => document.fonts.ready);
      expect(await uploaded()).toBe(0);
      const held = await capture(page, width + '-held');
      release();
      if (fail) await page.waitForLoadState('networkidle');
      else await expect.poll(uploaded, { timeout: 15000 }).toBe(4);
      const end = await capture(page, width + (fail ? '-failed' : '-ready'));
      expect(await uploaded()).toBe(fail ? 0 : 4);
      expect(errors).toEqual([]);
      console.log('[Citadel stone]', width, { held, end, fail });
      for (let i = 0; i < 2; i++) {
        expect(end[i]).toBeGreaterThan(20);
        expect(held[i]).toBeGreaterThan(end[i] * 0.55);
        expect(held[i]).toBeLessThan(end[i] * 1.65);
      }
    } finally {
      release();
    }
  });
}
