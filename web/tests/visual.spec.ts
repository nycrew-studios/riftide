import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { expectTextFloor } from './helpers/textFloor';
import { expectEquipmentBanner } from './helpers/equipmentBanner';
import { expectRuptureYard, observeYard } from './helpers/ruptureYard';
import { checkClassRelease } from './helpers/classRelease';
import { assertHudLayout, checkOverlaps, expectTouchCompassClear } from './hudGeometry';
import { centreIntrusions, floorProblems, panelEdgeProblems, raidAlpha, type CentreBox } from './lootGates';
import {
  expectHubNavFits,
  expectLedgerLayout,
  expectOnlyDivePrimary,
  expectSharpBackdrop,
  HUB_TAB_LABELS,
  LEDGER_SCREENS,
  openLedgerScreen,
} from './helpers/hubLayout';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SHOT_DIR = path.resolve(THIS_DIR, '../qa-screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

/** SPEC-0018 AC-1: the middle 40 % x 40 % of the viewport. No persistent HUD or loot panel rect may enter it in a raid. */
const CENTRE_BOX: CentreBox = { x0: 0.3, x1: 0.7, y0: 0.3, y1: 0.7 };

async function expectSettlementArt(page: Page, outcome: 'extracted' | 'fallen'): Promise<void> {
  const img = page.locator('.settle-painting');
  await expect(img).toHaveAttribute('src', new RegExp(`settle_${outcome}\\.webp$`));
  await img.evaluate((el: HTMLImageElement) => el.decode());
  const banner = page.locator('.settle-banner');
  await expect(banner).toHaveCSS('opacity', '1');
  // The title can have a visible box but still sit behind the painting.
  expect(await banner.evaluate(el => {
    const r = el.querySelector('.rc-banner__title')!.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  })).toBe(true);
}

/** SPEC-0018 AC-1, AC-5, AC-7 for the raid HUD in normal play: centre clear, alpha .58 / >= .94 (prefers-contrast) / hot >= .9, no text under 12 px. */
async function expectRaidDensity(page: Page, touch: boolean): Promise<void> {
  expect(await centreIntrusions(page, CENTRE_BOX), 'HUD chrome in the middle 40 % x 40 %').toEqual([]);
  const a = await raidAlpha(page, '.hud-clock');
  expect(a.rest, 'chrome fill alpha').toBeCloseTo(0.58, 2);
  expect(a.hot, 'hovered chrome alpha').toBeGreaterThanOrEqual(0.9);
  expect(a.backdrop, 'backdrop-filter in the raid HUD').toEqual([]);
  await page.emulateMedia({ contrast: 'more' });
  expect((await raidAlpha(page, '.hud-clock')).rest, 'prefers-contrast: more').toBeGreaterThanOrEqual(0.94);
  await page.emulateMedia({ contrast: null });
  expect(await floorProblems(page, false), `raid text under 12 px${touch ? ' (touch)' : ''}`).toEqual([]);
}

interface ErrorTracker {
  errors: string[];
}

function attachErrorTracker(page: Page): ErrorTracker {
  const tracker: ErrorTracker = { errors: [] };
  // The lobby asks its origin which sign-in it uses (supabaseAuth.ts `discoverServerAuth`). The netcode server answers;
  // `vite preview` has no such route, and the client falls back quietly. The browser still logs the 404, so skip that URL only.
  const optional = (url: string): boolean => new URL(url, 'http://local').pathname === '/api/server-info';
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !optional(msg.location().url)) {
      tracker.errors.push(`console.error: ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => {
    tracker.errors.push(`pageerror: ${err.message}`);
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !(res.status() === 404 && optional(res.url()))) {
      tracker.errors.push(`HTTP ${res.status()}: ${res.url()}`);
    }
  });
  return tracker;
}

/**
 * SPEC-0017 AC-8 / SPEC-0013 AC-4 (Gate 6): with a downed + being-revived stack, the action bar sits directly above the kit bar (the
 * belt, on touch): gap <= 24 px, centres within 4 px; at the desktop sizes it stays out of the middle 40 % x 40 % of the screen.
 */
async function expectActionStackAboveKit(page: Page, touch: boolean): Promise<void> {
  const m = await page.evaluate((touchMode) => {
    const api = window.__riftide!;
    api.setDebugRaidStatus!({ heroDowned: true, heroBeingRevivedProgress: 0.3, heroBleedRatio: 0.6, heroBleedSeconds: 36 });
    api.renderNow();
    const rect = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
    const bar = rect('#raid-actions');
    const base = rect(touchMode ? '#consumable-belt' : '#kit-bar');
    const kit = document.querySelector('#kit-bar')!;
    const cards = [...document.querySelectorAll('#raid-actions .rc-action')].map((c) => (c as HTMLElement).dataset.action);
    return {
      cards,
      gap: base.top - bar.bottom,
      dx: Math.abs(bar.left + bar.width / 2 - (base.left + base.width / 2)),
      bar: { l: bar.left, t: bar.top, r: bar.right, b: bar.bottom },
      kitInDom: Boolean(kit) && getComputedStyle(kit).display !== 'none',
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
  }, touch);
  expect(m.cards, 'a downed + being-revived stack: Being revived above Downed').toEqual(['revived', 'downed']);
  expect(m.gap, 'action bar bottom is above the kit (belt) top').toBeGreaterThanOrEqual(0);
  expect(m.gap, 'gap to the kit (belt) <= 24 px').toBeLessThanOrEqual(24);
  expect(m.dx, 'centre x within 4 px of the kit (belt)').toBeLessThanOrEqual(4);
  expect(m.kitInDom).toBe(true);
  const outOfCentre = (r: { l: number; t: number; r: number; b: number }) =>
    r.r <= m.vw * 0.3 || r.l >= m.vw * 0.7 || r.b <= m.vh * 0.3 || r.t >= m.vh * 0.7;
  if (!touch) {
    expect(outOfCentre(m.bar), `the action bar ${JSON.stringify(m.bar)} stays out of the middle 40 % x 40 % at ${m.vw}x${m.vh}`).toBe(true);
  }
  // SPEC-0013 AC-4 on the live page (as Gate 6b): downed dims the kit and the belt to <= .5 once their 200 ms transition ends.
  // The transition advances only on drawn frames, so the check polls on animation frames.
  for (const sel of ['.hud-kit', '#consumable-belt']) {
    const dimmed = await page
      .waitForFunction((q) => Number(getComputedStyle(document.querySelector(q)!).opacity) <= 0.5, sel, { polling: 'raf', timeout: 8000 })
      .then(() => true, () => false);
    const opacity = await page.locator(sel).evaluate((n) => Number(getComputedStyle(n).opacity));
    expect(dimmed, `${sel} opacity while downed at ${m.vw}x${m.vh} is ${opacity}`).toBe(true);
  }
  if (touch) {
    await page.evaluate(() => {
      window.__riftide!.setDebugRaidStatus!(null);
      window.__riftide!.renderNow();
    });
    return;
  }
  // SPEC-0017 AC-8: a revive puts a bar in the stack and the prompt lifts above it, still out of the middle 40 % x 40 %.
  const p = await page.evaluate(() => {
    const api = window.__riftide!;
    // Pair the debug channel with a downed teammate for this frame. Slot 0 is the standing hero (#65).
    const { players, hero } = api.getTelemetry();
    const local = players.find((player) => player.actorId === hero?.id);
    if (!local) throw new Error('The layout test requires a local player');
    const slot = Math.max(...players.map((player) => player.playerSlot)) + 1;
    const actorId = Math.max(...players.map((player) => player.actorId)) + 1;
    players.push({ ...local, actorId, playerSlot: slot, name: 'Ally', alive: true, downed: true });
    api.setDebugRaidStatus!({ heroDowned: false, heroBeingRevivedProgress: 0, heroRevivingSlot: slot, heroRevivingProgress: 0.4 });
    const box = (sel: string) => {
      const r = document.querySelector(sel)!.getBoundingClientRect();
      return { l: r.left, t: r.top, r: r.right, b: r.bottom };
    };
    try {
      api.renderNow();
      const prompt = document.querySelector('.interact-prompt')!;
      return { prompt: box('.interact-prompt'), bar: box('#raid-actions'), shown: !prompt.classList.contains('hidden'), text: prompt.textContent };
    } finally {
      players.pop();
      api.setDebugRaidStatus!(null);
      api.renderNow();
    }
  });
  expect(p.shown, 'the revive prompt shows').toBe(true);
  expect(p.text).toContain('REVIVE ALLY');
  expect(p.prompt.b, 'the prompt lifts above the action bar').toBeLessThanOrEqual(p.bar.t);
  expect(outOfCentre(p.prompt), `the lifted prompt ${JSON.stringify(p.prompt)} stays out of the middle 40 % x 40 % at ${m.vw}x${m.vh}`).toBe(true);
}

async function waitForRiftide(page: Page): Promise<void> {
  await page.waitForFunction(() => Boolean((window as unknown as { __riftide?: { ready?: boolean } }).__riftide?.ready), {
    timeout: 20000,
  });
}

/** Two animation frames: a frame that ran after whatever the page just did. */
const afterFrames = (page: Page, n = 2): Promise<void> =>
  page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        const step = (left: number) => (left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1)));
        step(count);
      }),
    n
  );

/**
 * SPEC-0014: after Dive, press Drop now and wait for the deploy veil to fade out (`WIPE_MS` 320 ms), as a player does.
 * Only a first raid on the browser shows the veil; a later local raid hands over at once (SPEC-0014 §3), so this
 * returns without a click when no veil came up.
 */
async function dropIn(page: Page): Promise<void> {
  await afterFrames(page);
  if (await page.locator('#deploy-veil').isVisible()) {
    // The 5 s count may end (or the veil may already be fading) while a screenshot runs: a short click timeout, and the
    // veil being hidden afterwards is what counts.
    await page.click('#deploy-drop-btn', { timeout: 1500 }).catch(() => undefined);
    await expect(page.locator('#deploy-veil')).toBeHidden({ timeout: 3000 });
  }
}

/** Forget that this browser has dived, so the next local Dive shows the first-raid veil again. */
const forgetFirstRaid = (page: Page): Promise<void> => page.evaluate(() => localStorage.removeItem('riftide.firstRaidSeen.v1'));

/**
 * SPEC-0014 AC-1: once the veil is gone, no brief element, raid-start banner or leftover veil node sits in the top-centre
 * band (x 30-70 %, y 0-25 %) or in the middle 40 % x 40 % (x 30-70 %, y 30-70 %). Sampled now and again after each
 * `laterTicks` step (ticks after hand-over). The debug map switcher sits top centre, so a raid hides it (the pause menu shows it).
 */
async function expectBriefClear(page: Page, laterTicks: number[] = []): Promise<void> {
  await expect(page.locator('#deploy-veil')).toBeHidden();
  await expect(page.locator('.map-dropdown')).toBeHidden();
  const sample = (): Promise<string[]> =>
    page.evaluate(() => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const zones: Array<[string, number, number, number, number]> = [
        ['top-centre', 0.3 * w, 0, 0.7 * w, 0.25 * h],
        ['middle', 0.3 * w, 0.3 * h, 0.7 * w, 0.7 * h],
      ];
      const out: string[] = [];
      for (const node of document.querySelectorAll<HTMLElement>('#raid-brief, #raid-brief *, #deploy-veil, #deploy-veil *, #deploy-orders, #deploy-orders *')) {
        const st = getComputedStyle(node);
        if (st.display === 'none' || st.visibility === 'hidden') continue;
        const r = node.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        for (const [name, x0, y0, x1, y1] of zones) {
          if (!(r.right <= x0 || r.left >= x1 || r.bottom <= y0 || r.top >= y1)) out.push(`${node.id || node.className} in ${name}`);
        }
      }
      if (document.querySelector('#deploy-veil:not([hidden])')) out.push('veil node left in the DOM, not hidden');
      // The old raid-start banner ("<class> · <map> · <bots>" or "ONLINE RAID LIVE · <map>") must never come back.
      const banner = document.querySelector('.raid-banner.show')?.textContent ?? '';
      if (/RAID LIVE|\bALLY\b|\bRIVAL\b|BOTS?\b/i.test(banner)) out.push(`raid-start banner: ${banner}`);
      return out;
    });
  const hits = await sample();
  expect(hits, `brief elements in a clear zone: ${hits.join(', ')}`).toEqual([]);
  for (const n of laterTicks) {
    await page.evaluate((ticks) => {
      window.__riftide!.stepTicks(ticks);
      window.__riftide!.renderNow();
    }, n);
    const later = await sample();
    expect(later, `after +${n} ticks: ${later.join(', ')}`).toEqual([]);
  }
}

/**
 * Real contrast under text (SPEC-0014 AC-5). Reads each element's text colour, makes all the matched text transparent,
 * takes ONE screenshot (whatever is really drawn under the text: world, scrim, paper), and for each element's box takes
 * the worst WCAG ratio between the text colour and the darkest and lightest pixel in it. One screenshot, because the
 * first-raid veil only holds 5 s. Returns the lowest ratio and the element count for each selector.
 */
async function worstContrastUnderText(page: Page, selectors: string[]): Promise<Array<{ ratio: number; count: number; worst: string }>> {
  const all = selectors.join(', ');
  const boxes = await page.evaluate((sels) => {
    return sels.map((sel) =>
      [...document.querySelectorAll<HTMLElement>(sel)]
        .map((node) => {
          const r = node.getBoundingClientRect();
          const rgb = (getComputedStyle(node).color.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).map(Number);
          // Inset by 1 px: the box edge must not catch the next element's border (a keycap 2 px above a title).
          return { x: Math.ceil(r.left) + 1, y: Math.ceil(r.top) + 1, w: Math.floor(r.width) - 2, h: Math.floor(r.height) - 2, rgb };
        })
        .filter((b) => b.w > 1 && b.h > 1 && b.x >= 0 && b.y >= 0)
    );
  }, selectors);
  const probeStyle = await page.addStyleTag({ content: `${all} { color: transparent !important; text-shadow: none !important; }` });
  const png = await page.screenshot();
  await probeStyle.evaluate((n) => (n as HTMLElement).remove());
  const results = await page.evaluate(
    async ({ b64, groups }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d') as CanvasRenderingContext2D;
      ctx.drawImage(img, 0, 0);
      const f = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
      const lum = (r: number, g: number, b: number) => 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      return groups.map((boxes) => {
        let worst = Infinity;
        let where = '';
        for (const b of boxes) {
          const d = ctx.getImageData(b.x, b.y, Math.min(b.w, c.width - b.x), Math.min(b.h, c.height - b.y)).data;
          let lo = 1;
          let hi = 0;
          for (let i = 0; i < d.length; i += 4) {
            const l = lum(d[i], d[i + 1], d[i + 2]);
            if (l < lo) lo = l;
            if (l > hi) hi = l;
          }
          const text = lum(b.rgb[0], b.rgb[1], b.rgb[2]);
          for (const bg of [lo, hi]) {
            const ratio = (Math.max(text, bg) + 0.05) / (Math.min(text, bg) + 0.05);
            if (ratio < worst) {
              worst = ratio;
              where = `box ${b.x},${b.y} ${b.w}x${b.h} text rgb(${b.rgb.join(',')}) bg lum ${bg.toFixed(3)}`;
            }
          }
        }
        return { ratio: worst, count: boxes.length, worst: where };
      });
    },
    { b64: png.toString('base64'), groups: boxes }
  );
  return results;
}

test.describe('Riftide Milestone 1 Visual & Telemetry QA Gates', () => {
  test.describe.configure({ timeout: 120_000 });

  test('Gate 2: ?debug=colliders top-down overview & zero drift', async ({ page }) => {
    const tracker = attachErrorTracker(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=sunken_vault&debug=colliders');
    await waitForRiftide(page);

    await page.evaluate(() => {
      window.__riftide!.selectClass('player');
      window.__riftide!.setTorchFog(false);
      window.__riftide!.setDebugColliders(true);
      window.__riftide!.setCameraOverview(true);
      window.__riftide!.stepTicks(2);
    });

    await page.screenshot({ path: path.join(SHOT_DIR, 'gate2-colliders-overview.png') });
    expect(tracker.errors).toEqual([]);
  });

  test('SPEC-0021 AC-7: base class effects follow all twelve releases', async ({ page }) => {
    const tracker = attachErrorTracker(page);
    await page.goto('/?map=sunken_vault&models=base&trace=1');
    await waitForRiftide(page);
    await checkClassRelease(page);
    expect(tracker.errors).toEqual([]);
  });

  for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390]] as const) {
    test(`SPEC-0021 AC-32: HUD contrast, warnings and reset at ${width}x${height}`, async ({ page }) => {
      const tracker = attachErrorTracker(page);
      await page.setViewportSize({ width, height });
      await page.goto('/?map=sunken_vault&trace=1' + (width === 844 ? '&touch=1' : ''));
      await waitForRiftide(page);
      const shot = (name: string) => page.screenshot({
        path: path.join(SHOT_DIR, `contrast-${width}x${height}-${name}.png`), animations: 'disabled',
      });
      const raid = async (mode: 'off' | 'on' | 'reset') => {
        await page.mouse.move(2, 2);
        await page.evaluate(async () => {
          const api = window.__riftide!;
          api.setManualStep(true);
          api.selectClass('player');
          api.setDebugRaidStatus!({ raidTickEnd: 54000, raidTicksLeft: 600, heroDowned: true, heroBleedRatio: 0.6, heroBleedSeconds: 36 });
          api.renderNow();
          await document.fonts.ready;
        });
        await expect(page.locator('.hud-clock .timer-crit')).toBeVisible();
        await expect(page.locator('.rc-action--downed')).toBeVisible();
        if (mode !== 'reset') await shot(mode);
        return page.evaluate(() => {
          const find = (q: string) => document.querySelector<HTMLElement>('#raid-hud ' + q)!;
          const edge = (q: string) => getComputedStyle(find(q), '::before').backgroundColor;
          const inset = (q: string) => parseFloat(getComputedStyle(find(q), '::after').top);
          const box = (q: string) => {
            const n = find(q);
            return [n.offsetLeft, n.offsetTop, n.offsetWidth, n.offsetHeight];
          };
          // Sample the actual fill stops behind each warning over the brightest possible scene.
          const warning = (plate: string, label: string) => {
            const color = getComputedStyle(find(label)).color;
            const fill = getComputedStyle(find(plate), '::after').backgroundImage;
            const stops = fill.match(/rgba?\([^)]+\)/g)!.slice(-2);
            const luminance = (rgb: string) => {
              const [r, g, b, a = 1] = rgb.match(/[\d.]+/g)!.map(Number);
              const [red, green, blue] = [r, g, b].map(v => {
                const c = v * a / 255 + 1 - a;
                return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
              });
              return red * .2126 + green * .7152 + blue * .0722;
            };
            return { color, ratio: (luminance(color) + .05) / (Math.max(...stops.map(luminance)) + .05) };
          };
          return {
            boxes: ['.hud-clock', '#hud-menu-btn', '.rc-action--downed', '.hud-kit'].map(box),
            edges: ['.hud-clock', '#hud-menu-btn', '.interact-prompt', '.rc-action--downed'].map(edge),
            inset: inset('.hud-clock'),
            clock: warning('.hud-clock', '.timer-crit'),
            downed: warning('.rc-action--downed', '.rc-action--downed .rc-action__label'),
          };
        });
      };
      const toggle = page.getByLabel('High-contrast HUD borders');
      const settings = async () => {
        await openLedgerScreen(page, 'settings');
        await page.getByRole('tab', { name: 'Accessibility' }).click();
        await toggle.focus();
      };
      const selection = () => page.locator('.settings-row.is-selected[data-row-id="contrast"]').evaluate(n => ({
        edge: getComputedStyle(n, '::before').backgroundColor,
        inset: parseFloat(getComputedStyle(n, '::after').top),
      }));
      const off = await raid('off');
      await settings();
      await expect(toggle).not.toBeChecked();
      const base = await selection();
      await toggle.check();
      await expect(toggle).toBeChecked();
      const selected = await selection();
      expect(selected.edge).not.toBe(base.edge);
      expect(selected.inset).toBeGreaterThan(base.inset);
      await shot('settings');
      if (width === 1280) {
        await page.reload();
        await waitForRiftide(page);
      }
      const on = await raid('on');
      expect(on.boxes).toEqual(off.boxes);
      expect(on.inset).toBeGreaterThan(off.inset);
      on.edges.forEach((edge, i) => expect(edge).not.toBe(off.edges[i]));
      for (const key of ['clock', 'downed'] as const) {
        expect(on[key].color).toBe(off[key].color);
        expect(on[key].ratio).toBeGreaterThan(off[key].ratio);
        expect(on[key].ratio).toBeGreaterThanOrEqual(4.5);
      }
      await settings();
      await toggle.uncheck();
      await expect(toggle).not.toBeChecked();
      expect(await selection()).toEqual(base);
      expect(await raid('reset')).toEqual(off);
      expect(tracker.errors).toEqual([]);
    });
  }

  test('SPEC-0021 AC-8: distant fights in the Vault do not reveal actors through fog', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=sunken_vault&trace=1');
    await waitForRiftide(page);
    const runs = await page.evaluate(() => {
      const api = window.__riftide!;
      const trace = window.__riftideTrace!;
      api.setManualStep(true);
      return [false, true].map(fog => {
        api.selectClass('player', { allyCount: 0, rivalCount: 9, difficulty: 'hard' });
        api.setTorchFog(false);
        api.setLosOcclusion(fog);
        trace.clear();
        for (let i = 0; i < 6; i++) api.stepTicks(5);
        const tel = api.getTelemetry();
        const hero = tel.hero!;
        const distant = new Set(tel.actors.filter(a => Math.hypot(a.x - hero.x, a.z - hero.z) > 20).map(a => a.id));
        const effects = trace.entries().filter(e => e.kind === 'vfx' && e.id.startsWith('class_skill:'));
        return {
          moves: trace.events().filter(e => e.type === 'MOVE_START').map(e => e.actor),
          distant: effects.filter(e => distant.has(e.actor!)).length,
          nearby: effects.filter(e => !distant.has(e.actor!)).length,
        };
      });
    });
    expect(runs[0].moves).toEqual(runs[1].moves);
    expect(runs[0].distant).toBeGreaterThan(0);
    expect(runs[1].distant).toBe(0);
    expect(runs[1].nearby).toBeGreaterThan(0);
    // SPEC-0021 AC-10. Keep all three visible names clear of the exit labels and top controls.
    for (const [width, height] of [[1280, 720], [1920, 1080], [844, 390]]) {
      await page.setViewportSize({ width, height });
      if (width === 844) {
        await page.goto('/?map=sunken_vault&trace=1&touch=1');
        await waitForRiftide(page);
      }
      const result = await page.evaluate(async (fresh) => {
        const api = window.__riftide!;
        if (fresh) {
          api.setManualStep(true);
          api.selectClass('player', { allyCount: 0, rivalCount: 9, difficulty: 'hard' });
          api.setTorchFog(false);
          api.setLosOcclusion(true);
          for (let i = 0; i < 6; i++) api.stepTicks(5);
        }
        await document.fonts.ready;
        api.renderNow();
        const boxes = [...document.querySelectorAll('.bot-nameplate, .compass-pip, .hud-tr, .hud-bl')]
          .filter(e => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility === 'visible');
        const names = boxes.filter(e => e.matches('.bot-nameplate'));
        const overlaps: string[] = [];
        for (const name of names) {
          const a = name.getBoundingClientRect();
          for (const other of boxes) {
            if (name === other) continue;
            const b = other.getBoundingClientRect();
            if (a.right > b.left && a.left < b.right && a.top < b.bottom && a.bottom > b.top) {
              overlaps.push(name.textContent + ' / ' + other.textContent);
            }
          }
        }
        return { names: names.length, overlaps };
      }, width === 844);
      await page.screenshot({ path: path.join(SHOT_DIR, `combat-fog-${width}x${height}.png`) });
      expect(result, `${width} × ${height}`).toEqual({ names: 3, overlaps: [] });
    }
  });

  test('Gate 4: 4-frame combat impact strip (startup, active-1, active, active+2)', async ({ page }) => {
    const tracker = attachErrorTracker(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=sunken_vault&debug=colliders&trace=1');
    await waitForRiftide(page);

    // Position hero right next to Entry Vestibule dummy and strike it
    const beginStrike = () => page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.setManualStep(true);
      api.setTorchFog(false);
      api.setDebugColliders(true);

      const initial = api.getTelemetry();
      const dummy = initial.actors.find((a) => a.kind === 'dummy');
      if (!dummy) throw new Error('Dummy not found in Entry Vestibule');

      // Place hero 1.35m south of dummy, facing North toward dummy (aimYaw = 0 -> faceZ = -1)
      api.teleportHero(dummy.x, dummy.z + 1.35);
      api.mobaRightClick(dummy.x, dummy.z);
      api.stepLiveInputTicks(1);
      const afterStart = api.getTelemetry();
      const hero = afterStart.hero!;
      return {
        dummyId: dummy.id,
        dummyHpStart: dummy.hp,
        moveName: hero.moveName,
        activeStart: hero.moveActiveStart,
        activeEnd: hero.moveActiveEnd,
        curFrame: hero.moveFrame,
      };
    });

    const stripMeta = await beginStrike();
    expect(stripMeta.activeStart).toBeGreaterThan(2);

    // Frame 1: startup
    await page.evaluate((targetFrame) => {
      const api = window.__riftide!;
      for (let t = 0; t < 36 && api.getTelemetry().hero!.moveFrame < targetFrame; t++) {
        api.stepLiveInputTicks(1);
      }
      api.renderNow();
    }, Math.max(2, Math.floor(stripMeta.activeStart / 2)));
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate4-impact-1-startup.png') });

    // Frame 2: active - 1
    await page.evaluate((targetFrame) => {
      const api = window.__riftide!;
      for (let t = 0; t < 36 && api.getTelemetry().hero!.moveFrame < targetFrame; t++) {
        api.stepLiveInputTicks(1);
      }
      api.renderNow();
    }, stripMeta.activeStart - 1);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate4-impact-2-active-minus1.png') });

    // Frame 3: active (impact frame!)
    const activeInfo = await page.evaluate((targetFrame) => {
      const api = window.__riftide!;
      for (let t = 0; t < 36 && api.getTelemetry().hero!.moveFrame < targetFrame; t++) {
        api.stepLiveInputTicks(1);
      }
      api.renderNow();
      const tel = api.getTelemetry();
      const activeArcs = tel.activeShapes.filter((s) => !s.isHurtbox && s.active);
      return {
        frame: tel.hero!.moveFrame,
        activeArcCount: activeArcs.length,
        weaponTip: tel.weaponTipPos,
        floatActive: tel.floatTextActive,
      };
    }, stripMeta.activeStart);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate4-impact-3-active.png') });

    // Frame 4: active + 2 (flash + damage popup visible!)
    const postInfo = await page.evaluate((targetFrame) => {
      const api = window.__riftide!;
      for (let t = 0; t < 36 && api.getTelemetry().hero!.moveFrame < targetFrame; t++) {
        api.stepLiveInputTicks(1);
      }
      api.renderNow();
      const tel = api.getTelemetry();
      api.setManualStep(false);
      return {
        frame: tel.hero!.moveFrame,
        floatActive: tel.floatTextActive,
      };
    }, stripMeta.activeStart + 2);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate4-impact-4-active-plus2.png') });

    expect(activeInfo.activeArcCount).toBeGreaterThan(0);
    expect(activeInfo.weaponTip).not.toBeNull();
    expect(activeInfo.floatActive + postInfo.floatActive).toBeGreaterThan(0);

    // The dummy has infinite HP. Check its actual HIT event when numbers are disabled.
    await openLedgerScreen(page, 'settings');
    await page.getByRole('tab', { name: 'Accessibility' }).click();
    await page.getByLabel('Floating damage numbers').uncheck();
    const repeat = await beginStrike();
    const hidden = await page.evaluate(({ activeStart, curFrame, dummyId }) => {
      const api = window.__riftide!;
      const trace = window.__riftideTrace!;
      trace.clear();
      api.stepLiveInputTicks((api.getTelemetry().hero!.basicWindupLeft || activeStart - curFrame) + 2);
      return {
        hit: trace.events().some((e) => e.type === 'HIT' && e.other === dummyId),
        count: api.getTelemetry().floatTextActive,
      };
    }, repeat);
    expect(hidden.hit).toBe(true);
    expect(hidden.count).toBe(0);
    expect(tracker.errors).toEqual([]);
  });

  test('Gates 5 & 8: Hero visibility behind south walls/pillars & draw-call/triangle budget across all 5 rooms', async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=sunken_vault');
    await waitForRiftide(page);

    await page.evaluate(() => {
      window.__riftide!.selectClass('player');
    });

    // Positions directly behind south walls / pillars in each of the 5 rooms
    const roomChecks = [
      { slug: 'room0-vestibule', name: 'Entry Vestibule', x: 3.0, z: 16.6 },
      { slug: 'room1-pillar-hall', name: 'Pillar Hall', x: -3.0, z: 2.2 }, // directly behind SW pillar
      { slug: 'room2-reliquary', name: 'Reliquary Alcove', x: -13.0, z: 2.6 }, // behind south wall
      { slug: 'room3-cloister', name: 'Flanking Cloister', x: 15.0, z: 14.5 }, // behind south wall
      { slug: 'room4-sanctum', name: 'Vault Sanctum', x: -1.0, z: -15.6 }, // behind pillar near boss
    ];

    for (const rc of roomChecks) {
      const tel = await page.evaluate(({ x, z }) => {
        const api = window.__riftide!;
        api.teleportHero(x, z);
        api.stepTicks(3);
        api.renderNow();
        return api.getTelemetry();
      }, rc);

      await page.screenshot({ path: path.join(SHOT_DIR, `gate5-${rc.slug}.png`) });

      expect(tel.roomName).toBe(rc.name);
      expect(tel.heroScreenPos).not.toBeNull();
      // Hero projected near viewport center, fully on-screen
      expect(tel.heroScreenPos!.x).toBeGreaterThan(300);
      expect(tel.heroScreenPos!.x).toBeLessThan(980);
      expect(tel.heroScreenPos!.y).toBeGreaterThan(150);
      expect(tel.heroScreenPos!.y).toBeLessThan(570);

      // Gate 8: Draw calls <= 50, triangles <= 150,000 (heroic GLB characters + sculpted Hades pillars + exterior cliffs)
      expect(tel.drawCalls, `Draw calls too high in ${rc.name}: ${tel.drawCalls}`).toBeLessThanOrEqual(50);
      expect(tel.triangles, `Triangles too high in ${rc.name}: ${tel.triangles}`).toBeLessThanOrEqual(150000);
    }

    expect(tracker.errors).toEqual([]);
  });

  test('Gate 6: 3 viewports (1920x1080, 1280x720, 844x390 ?touch=1), class gear swaps & zero HUD overlap', async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);

    // 1. 1280x720 Class Picker + In-Raid Two-Handed Swordmaster (no shield!)
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=sunken_vault&trace=1'); // trace=1: `setDebugRaidStatus` is a trace-gated test hook
    await waitForRiftide(page);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate6-picker-1280x720.png') });

    // Playtest item 1: no class picker on start; the hub opens on Dive with the last class (Swordmaster at first).
    await page.click('#dive-quick-btn');
    await dropIn(page); // SPEC-0014: the real Dive path shows the deploy veil first
    const swordmasterWeapons = await page.evaluate(() => {
      window.__riftide!.stepTicks(6);
      return window.__riftide!.getTelemetry().heroWeapons;
    });
    expect(swordmasterWeapons.right).toMatch(/^weapon_(charter_sword|crimson_runeblade|belfry_greatsword)$/);
    expect(swordmasterWeapons.left).toBeNull();
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate6-raid-1280x720.png') });
    await expectTextFloor(page, 'raid HUD 1280x720');
    await expectBriefClear(page); // SPEC-0014 AC-1 at 1280x720
    // SPEC-0013 AC-5 at 1280x720: the hint (`.hud-br`) must clear the belt
    await assertHudLayout(page, 'compact');
    await expectActionStackAboveKit(page, false);
    await expectRaidDensity(page, false);

    // 2. 1920x1080 Full HD + Ranger + Chest loot & live 3D gear equip!
    await page.setViewportSize({ width: 1920, height: 1080 });
    const rangerWeapons = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('z_archer');
      // Teleport beside Pillar Hall central chest (1, 0), open, loot & equip!
      api.teleportHero(1.0, 1.4);
      api.openNearestChestAndEquip();
      api.stepTicks(4);
      return api.getTelemetry().heroWeapons;
    });
    expect(rangerWeapons.left).toMatch(/^weapon_(shortbow|huntress_bow|belfry_warbow)$/);
    expect(rangerWeapons.right).toBe('weapon_huntress_arrow');
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate6-raid-1920x1080.png') });
    await expectRaidDensity(page, false);
    await expectBriefClear(page); // SPEC-0014 AC-1 at 1920x1080

    // SPEC-0013 AC-5: zero overlap, §4 sizes and the belt at 1920x1080
    await assertHudLayout(page, 'desktop');
    await expectActionStackAboveKit(page, false);

    // 3. Mage class cast screenshot
    await page.setViewportSize({ width: 1280, height: 720 });
    const mageWeapons = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('wizard');
      api.stepTicks(10, { aimX: 4, aimZ: 12, cmdMask: 1 << 3 });
      return api.getTelemetry().heroWeapons;
    });
    expect(mageWeapons.right).toMatch(/^weapon_(lampwood_staff|arcane_staff|belfry_staff)$/);
    expect(mageWeapons.left).toBeNull();
    await expectEquipmentBanner(page);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate6-mage-1280x720.png') });

    // 4. Mobile Landscape 844x390 (?touch=1)
    await page.setViewportSize({ width: 844, height: 390 });
    await forgetFirstRaid(page); // the first Dive of this test already used up the first-raid veil
    await page.goto('/?map=sunken_vault&touch=1&trace=1');
    await waitForRiftide(page);
    // Playtest item 1: no class picker on start; the hub opens on Dive with the last class (Swordmaster at first).
    await page.click('#dive-quick-btn');
    await expect(page.locator('#deploy-veil')).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate6-veil-844x390.png') });
    await dropIn(page);
    await page.evaluate(() => {
      window.__riftide!.stepTicks(6);
    });
    await expectEquipmentBanner(page);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate6-mobile-844x390.png') });
    await expectRaidDensity(page, true);
    await expectBriefClear(page); // SPEC-0014 AC-1 at 844x390 (the card starts folded on touch)
    await expect(page.locator('#raid-brief')).toHaveAttribute('data-state', 'closed');

    // Touch controls + minimap visible, zero overlap, §4 sizes, targets >= 44 px at 844x390
    await assertHudLayout(page, 'touch');
    await expectActionStackAboveKit(page, true);

    // 5. Verify Pause / Restart / Main Menu reset flow cleanly
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=sunken_vault');
    await waitForRiftide(page);
    // Playtest item 1: no class picker on start; the hub opens on Dive with the last class (Swordmaster at first).
    await page.click('#dive-quick-btn');
    await dropIn(page);
    await page.evaluate(() => window.__riftide!.stepTicks(15));
    const tickBeforeReset = await page.evaluate(() => window.__riftide!.getTelemetry().tick);
    expect(tickBeforeReset).toBeGreaterThan(10);

    // Open Menu via HUD button, screenshot Pause Menu, Restart Raid
    await page.click('#hud-menu-btn');
    await expect(page.locator('#pause-screen')).toHaveClass(/show/);
    await expect(page.locator('.map-dropdown'), 'the map switcher is back while the raid is paused').toBeVisible();
    const switcherOnTop = await page.evaluate(() => {
      const sel = document.querySelector<HTMLElement>('.map-dropdown-select');
      const r = sel?.getBoundingClientRect();
      return Boolean(r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.map-dropdown'));
    });
    expect(switcherOnTop, 'nothing covers the map switcher in the pause menu').toBe(true);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate6-pause-menu.png') });
    await expect(page.locator('#pause-where')).toContainText('Raid paused');
    await expect(page.locator('#pause-restart-btn')).toBeEnabled();
    await page.click('#pause-restart-btn');
    await expect(page.locator('#pause-screen')).not.toHaveClass(/show/);
    const tickAfterRestart = await page.evaluate(() => window.__riftide!.getTelemetry().tick);
    expect(tickAfterRestart).toBeLessThan(tickBeforeReset);

    // Open Menu via Esc, return to Main Menu, switch class to Ranger cleanly
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-screen')).toHaveClass(/show/);
    await page.click('#pause-mainmenu-btn');
    await expect(page.locator('#picker-screen')).toHaveClass(/show/);
    // SPEC-0015 AC-5: the return lands on the kit check; close it (Back) to reach the Party step's class button
    await page.click('.hub-prompts [data-act="back"]');
    await page.click('#dive-change-class-btn');
    await page.click('.class-card[data-class-id="z_archer"]');
    await page.click('#dive-quick-btn');
    const afterClassSwitch = await page.evaluate(() => window.__riftide!.getTelemetry());
    expect(afterClassSwitch.phase).toBe('playing');
    expect(afterClassSwitch.hero?.kind).toBe('z_archer');

    expect(tracker.errors).toEqual([]);
  });

  test('Gate 6b: downed dims the kit bar and the belt but keeps them in the DOM (SPEC-0013 AC-4)', async ({ page }) => {
    test.setTimeout(120_000);
    const tracker = attachErrorTracker(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=citadel_grounds&trace=1');
    await waitForRiftide(page);
    const downed = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.setManualStep(true);
      api.setTorchFog(false);
      api.stepTicks(1);
      const abi = api.scenario?.();
      if (!abi) throw new Error('scenario ABI unavailable');
      const hero = api.getTelemetry().hero!;
      abi.spawnPlayer('player', 1, hero.x - 4, hero.z, 0, true); // a living squadmate, so the hero is downed, not dead
      const rival = abi.spawnPlayer('player', 2, hero.x + 1.2, hero.z, 90, true);
      api.stepTicks(1);
      abi.setHp(hero.id, 1);
      let isDown = false;
      for (let i = 0; i < 240 && !isDown; i++) {
        abi.queueInput(rival, { moveX: 0, moveZ: 0, aimYaw: Math.PI / 2, cmdMask: i % 20 === 0 ? 1 : 0 });
        api.stepTicks(1);
        isDown = Boolean(abi.down(hero.id).down);
      }
      api.stepTicks(30);
      api.renderNow();
      return isDown;
    });
    expect(downed, 'the hero was knocked down').toBe(true);
    await page.waitForTimeout(600); // the HUD catches up, and its 200 ms opacity transition ends
    for (const sel of ['.hud-kit', '#consumable-belt']) {
      const el = page.locator(sel);
      await expect(el, `${sel} stays in the DOM`).toHaveCount(1);
      await expect(el).toBeVisible();
      const opacity = await el.evaluate((n) => Number(getComputedStyle(n).opacity));
      expect(opacity, `${sel} opacity while downed`).toBeLessThanOrEqual(0.5);
      expect(opacity, `${sel} is dimmed, not hidden`).toBeGreaterThan(0.2);
    }
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate6b-downed-1280x720.png') });
    expect(tracker.errors).toEqual([]);
  });

  test('Gate 7: Side-by-side Chiaroscuro vs Vaultbreakers apps on 68m x 68m Citadel Grounds', async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);

    for (const app of [
      { slug: 'chiaroscuro', url: '/?map=citadel_grounds' },
      { slug: 'vaultbreakers', url: '/vaultbreakers.html?map=citadel_grounds' },
    ] as const) {
      // Desktop 1920x1080 in 24m x 24m Grand Contested Hall (zoomed-out 38m telephoto view)
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.goto(app.url);
      await waitForRiftide(page);
      const hallTel = await page.evaluate(() => {
        const api = window.__riftide!;
        api.selectClass('player');
        api.teleportHero(0.0, 3.5);
        api.stepTicks(4);
        api.renderNow();
        return api.getTelemetry();
      });
      await page.screenshot({ path: path.join(SHOT_DIR, `compare-${app.slug}-hall-1920x1080.png`) });

      expect(hallTel.roomName).toBe('Grand Contested Hall');
      expect(hallTel.drawCalls, `[${app.slug}] drawCalls=${hallTel.drawCalls}`).toBeLessThanOrEqual(50);
      expect(hallTel.triangles, `[${app.slug}] triangles=${hallTel.triangles}`).toBeLessThanOrEqual(150000);

      // Full 68m x 68m zero-void square Citadel Overview (Vaultbreakers)
      if (app.slug === 'vaultbreakers') {
        await page.evaluate(() => {
          window.__riftide!.setCameraOverview(true);
          window.__riftide!.renderNow();
        });
        await page.screenshot({ path: path.join(SHOT_DIR, 'compare-citadel-overview-vaultbreakers.png') });
      }

      // Mobile Landscape 844x390 (?touch=1) in Grand Contested Hall
      await page.setViewportSize({ width: 844, height: 390 });
      await page.goto(`${app.url}&touch=1`);
      await waitForRiftide(page);
      await page.evaluate(() => {
        const api = window.__riftide!;
        api.selectClass('player');
        api.teleportHero(0.0, 3.5);
        api.stepTicks(4);
        api.renderNow();
      });
      await page.screenshot({ path: path.join(SHOT_DIR, `compare-${app.slug}-mobile-844x390.png`) });
      await expectTouchCompassClear(page);
    }

    // Epic 6: Verify draw-call (<= 50) & triangle (<= 150k) budgets across Rupture Camp on Desktop + Mobile
    await observeYard(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=rupture_camp');
    await waitForRiftide(page);
    const ruptureTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.teleportHero(0.0, 2.0);
      api.stepTicks(6);
      api.renderNow();
      return api.getTelemetry();
    });
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate7-rupture-camp-1280x720.png') });
    await expectRuptureYard(page);
    expect(ruptureTel.drawCalls, `[rupture_camp] drawCalls=${ruptureTel.drawCalls}`).toBeLessThanOrEqual(50);
    expect(ruptureTel.triangles, `[rupture_camp] triangles=${ruptureTel.triangles}`).toBeLessThanOrEqual(150000);

    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/?map=rupture_camp&touch=1');
    await waitForRiftide(page);
    const touchBudget = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.teleportHero(0.0, 2.0);
      api.stepTicks(4);
      api.renderNow();
      const { drawCalls, triangles } = api.getTelemetry();
      return { drawCalls, triangles };
    });
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate7-rupture-camp-mobile-844x390.png') });
    await expectRuptureYard(page);
    expect(touchBudget.drawCalls).toBeLessThanOrEqual(50);
    expect(touchBudget.triangles).toBeLessThanOrEqual(150000);

    expect(tracker.errors).toEqual([]);
  });

  test('Gate 9: 2H Swordmaster, Weapon-Only Visuals, Allied Squadmate & Rival Bot Raiders', async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=sunken_vault&allies=1&rivals=2&botLevel=normal');
    await waitForRiftide(page);

    const botTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player', { allyCount: 1, rivalCount: 2, difficulty: 'normal' });
      api.setTorchFog(false);
      api.stepTicks(10, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 1 << 1 }); // RMB Heavy Attack!
      api.renderNow();
      return api.getTelemetry();
    });

    await page.screenshot({ path: path.join(SHOT_DIR, 'gate9-bots-pvp-1280x720.png') });

    expect(botTel.players.length).toBe(4); // hero + 1 ally + 2 rivals
    expect(botTel.inventory?.worn.weapon).toBe('charter_longsword');
    expect(botTel.inventory?.worn.shield).toBeUndefined();
    expect(tracker.errors).toEqual([]);
  });

  test('Gate 10: Epic 3 Loot/Safe-Pocket/Weight Drawer, Minimap & Epic 4C Online Lobby UI', async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=citadel_grounds');
    await waitForRiftide(page);

    // The hub opens on the Dive screen (playtest item 1): expand the Online Squad panel there
    await page.click('#online-toggle-btn');
    await expect(page.locator('#online-panel .online-panel-body')).not.toHaveClass(/hidden/);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate10-online-lobby.png') });

    // Enter Citadel Grounds raid, open Gear & Pack drawer, verify zero overlap with minimap,
    // and verify Escape closes the drawer WITHOUT opening the pause menu!
    await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player', { allyCount: 1, rivalCount: 2, difficulty: 'normal' });
      api.stepTicks(8);
    });
    await page.keyboard.press('Tab');
    await expect(page.locator('#loot-drawer')).not.toHaveClass(/hidden/);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate10-loot-minimap.png') });

    const drawerMinimapOverlap = await page.evaluate(() => {
      const a = document.querySelector('#loot-drawer')?.getBoundingClientRect();
      const b = document.querySelector('#tactical-minimap')?.getBoundingClientRect();
      if (!a || !b) return true;
      return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    });
    expect(drawerMinimapOverlap).toBe(false);
    // SPEC-0018 AC-1 / AC-2: the pack-only view is a satchel at the right edge, no coffer, the centre clear.
    expect(await centreIntrusions(page, CENTRE_BOX), 'pack view in the middle 40 % x 40 %').toEqual([]);
    expect(await panelEdgeProblems(page, false)).toEqual([]);

    // Escape must close the open pack drawer without triggering pause menu
    await page.keyboard.press('Escape');
    await expect(page.locator('#loot-drawer')).toHaveClass(/hidden/);
    await expect(page.locator('#pause-screen')).not.toHaveClass(/show/);

    // SPEC-0012 AC-7: 844x390 ?touch=1 with the loot panels open. No tile tap target is under 44 px, and a 350 ms
    // long-press on a filled tile opens the ledger sheet (the tap that follows is swallowed).
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/?map=sunken_vault&touch=1');
    await waitForRiftide(page);
    const openedTouchChest = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
      api.setManualStep(true);
      api.teleportHero(1.0, 1.4);
      return api.openNearestChestDrawer!();
    });
    expect(openedTouchChest).toBe(true);
    await expect(page.locator('#loot-drawer')).not.toHaveClass(/hidden/);
    // SPEC-0018 AC-7: every loot control (rows, tabs, buttons, tiles) is >= 44 px, no raid text is under 12 px. Rows are the control
    // for a coffer item (its tile is art). The search action bar lives in the footer gap, never under the panels.
    expect(await floorProblems(page, true), 'touch loot controls under 44 px or text under 12 px').toEqual([]);
    const footer = await page.evaluate(() => {
      const bottom = Math.max(...['.loot-coffer', '.loot-satchel'].map((s) => document.querySelector(s)?.getBoundingClientRect().bottom ?? 0));
      const bar = document.querySelector('#raid-actions')?.getBoundingClientRect();
      return { bottom, vh: window.innerHeight, barTop: bar && bar.height > 0 ? bar.top : null };
    });
    expect(footer.bottom, 'the panels leave a footer gap for the action bar').toBeLessThanOrEqual(footer.vh - 44);
    if (footer.barTop !== null) expect(footer.barTop).toBeGreaterThanOrEqual(footer.bottom);
    // The worn weapon is always filled (the hero spawns armed), so the long-press target is guaranteed.
    const wornWeapon = page.locator('#loot-drawer [data-loc="worn:weapon"]');
    await expect(wornWeapon).toHaveCount(1);
    await expect(wornWeapon).not.toHaveClass(/is-empty/);
    await wornWeapon.evaluate((tile) => {
      const r = tile.getBoundingClientRect();
      const opts = { pointerType: 'touch', isPrimary: true, bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      tile.dispatchEvent(new PointerEvent('pointerdown', opts));
    });
    await page.waitForTimeout(400);
    await expect(page.locator('.rc-ledger.is-sheet')).toBeVisible();
    // Lift the finger: the click that follows the long press is swallowed, so no unequip / move / take happens.
    const before = await page.locator('#loot-drawer [data-loc="worn:weapon"]').getAttribute('aria-label');
    await wornWeapon.evaluate((tile) => {
      const r = tile.getBoundingClientRect();
      const opts = { pointerType: 'touch', isPrimary: true, bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      tile.dispatchEvent(new PointerEvent('pointerup', opts));
      tile.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: opts.clientX, clientY: opts.clientY }));
    });
    await page.waitForTimeout(100);
    await expect(page.locator('#loot-drawer [data-loc="worn:weapon"]')).not.toHaveClass(/is-selected/);
    expect(await page.locator('#loot-drawer [data-loc="worn:weapon"]').getAttribute('aria-label')).toBe(before);
    await expect(page.locator('#loot-drawer [data-loc="worn:weapon"]')).not.toHaveClass(/is-empty/);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate10-touch-ledger-sheet-844x390.png') });
    expect(tracker.errors).toEqual([]);
  });

  test('Gate 11: Epic 5 Meta-Game Hub Tabs, Upgraded Side-by-Side In-Raid Grid Inventory & Settlement across viewports', async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);

    // 1. Desktop 1280x720: Step 1 Class Picker -> Merged combat-mmo Dive Tab -> Friends/Debug modals -> All Hub tabs
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=sunken_vault');
    await waitForRiftide(page);
    // Playtest item 1: no class picker on start; the hub lands on the merged Dive tab (no separate Hall tab, no class
    // cards in Dive, Friends hidden by default)
    await expect(page.locator('#class-picker-step')).toBeHidden();
    await expect(page.locator('.meta-nav-btn[data-meta-tab="hall"]')).toHaveCount(0);
    await expect(page.locator('.meta-dive-hall-page .class-card')).toHaveCount(0);
    await expect(page.locator('#dive-quick-btn')).toBeVisible();
    await expect(page.locator('#friends-modal')).toHaveClass(/hidden/);
    // SPEC-0015 AC-6 at 1280x720 and 1920x1080: eight tabs with full labels, the debug button reachable at 1920
    await expect(page.locator('.kit-stage strong')).toHaveText('Swordmaster');
    await page.locator('.kit-stage img').evaluate((el: HTMLImageElement) => el.decode());
    expect(await checkOverlaps(page, ['.kit-stage', '.hub-list', '.hub-side', '.hub-aux'])).toEqual([]);
    await expectHubNavFits(page);
    await expect(page.locator('#top-debug-btn')).toBeVisible();
    await expect(page.locator('.hub-nav__mode')).toBeHidden(); // 1280: only the pill (and the callsign) drop
    await expect(page.locator('.hub-nav .rc-topnav__where')).toBeVisible();
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expectHubNavFits(page);
    for (const sel of ['.hub-nav__mode', '.hub-nav__who', '#top-auth-btn', '#top-friends-btn', '#top-debug-btn', '.hub-gold']) {
      await expect(page.locator(sel), `${sel} at 1920`).toBeVisible();
    }
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-hub-nav-1920x1080.png'), clip: { x: 0, y: 0, width: 1920, height: 120 } });
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-kit-1920x1080.png') });
    // A mouse window between the compact row (<= 900 px) and 1280 px: short labels, then icons only, and no overlap
    for (const width of [1100, 901]) {
      await page.setViewportSize({ width, height: 700 });
      await expectHubNavFits(page);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(page.locator('.meta-nav-btn[data-meta-tab="dive"]')).toHaveAttribute('aria-current', 'page');
    // SPEC-0015 AC-7: one primary action, the Dive button, on Party (kit check), Party, Map and Dive
    await expectOnlyDivePrimary(page, 'Party · Kit check');
    await expectSharpBackdrop(page, 'dive');
    for (const step of ['party', 'map', 'dive'] as const) {
      await page.click(`[data-dive-step="${step}"]`);
      await expectOnlyDivePrimary(page, step);
    }
    await expectTextFloor(page, 'dive tab 1280x720');
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-hub-dive-1280x720.png') });

    // Friends & Invites opens on demand with zero mock players, and Escape closes it cleanly
    await page.click('#top-friends-btn');
    await expect(page.locator('#friends-modal')).not.toHaveClass(/hidden/);
    await expect(page.locator('#friends-modal .friend-row')).toHaveCount(0);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-friends-modal-1280x720.png') });
    await page.keyboard.press('Escape');
    await expect(page.locator('#friends-modal')).toHaveClass(/hidden/);
    await expect(page.locator('#pause-screen')).not.toHaveClass(/show/);

    // Debug Quick-Dive panel opens with F3 and closes cleanly on Escape
    await page.keyboard.press('F3');
    await expect(page.locator('#debug-quickdive-modal')).not.toHaveClass(/hidden/);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-debug-quickdive-1280x720.png') });
    await page.keyboard.press('Escape');
    await expect(page.locator('#debug-quickdive-modal')).toHaveClass(/hidden/);

    for (const tab of ['inventory', 'class', 'sanctuary', 'merchants', 'market', 'store', 'settings'] as const) {
      await page.click(`.meta-nav-btn[data-meta-tab="${tab}"]`);
      if (tab === 'class') {
        // SPEC-0016 AC-9: equip Crimson Oathbreaker (the owned artisan skin) in the Class skin picker. It shows the ✓.
        const crimson = page.locator('.rc-ll__skintile[data-skin="sword:crimson_oath"]');
        await crimson.click();
        await expect(crimson).toHaveAttribute('aria-pressed', 'true');
        await expect(crimson.locator('.rc-tile__badge')).toHaveText('✓');
      }
      if (tab === 'market') {
        const unlock = page.locator('#market-sandbox-unlock-btn');
        if (await unlock.isVisible()) {
          await unlock.click();
        }
      }
      if (tab !== 'inventory') await expectLedgerLayout(page, `${tab} 1280x720`, false);
      await expectSharpBackdrop(page, tab);
      await expectTextFloor(page, `${tab} tab 1280x720`);
      await page.screenshot({ path: path.join(SHOT_DIR, `gate11-hub-${tab}-1280x720.png`), animations: 'disabled' });
    }

    // Pressing Escape on Settings tab returns to Dive tab (never opens pause menu)
    await page.keyboard.press('Escape');
    await expect(page.locator('.meta-nav-btn[data-meta-tab="dive"]')).toHaveAttribute('aria-current', 'page');

    // Contracts is a Dive sub-view (SPEC-0015 §3.3): C opens it on the step you came from, Esc returns there.
    await page.click('[data-dive-step="map"]');
    await page.keyboard.press('c');
    await expect(page.locator('.meta-dive-hall-page .meta-contracts-page .rc-ledger__title')).toBeVisible();
    // SPEC-0015 AC-7: Contracts sits inside the Dive frame: step chips, the footer V prompt and the one amber Dive button stay
    await expect(page.locator('.hub-frame[data-sub="contracts"] [data-dive-step]')).toHaveCount(3);
    await expect(page.locator('.hub-frame[data-sub="contracts"] .rc-prompt[data-act="vault"]')).toBeVisible();
    await expectOnlyDivePrimary(page, 'Contracts');
    await expectLedgerLayout(page, 'contracts 1280x720', false);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-hub-contracts-1280x720.png') });
    // V opens Vault & Kit from Contracts; coming back to Dive shows Contracts again, Esc then returns to the Map step
    await page.keyboard.press('v');
    await expect(page.locator('.meta-nav-btn[data-meta-tab="inventory"]')).toHaveAttribute('aria-current', 'page');
    await page.click('.meta-nav-btn[data-meta-tab="dive"]');
    await expect(page.locator('.hub-frame[data-sub="contracts"]')).toBeVisible();
    // Esc closes the sub-view and lands on the step it was opened from (the shell routes the key once)
    await page.keyboard.press('Escape');
    await expect(page.locator('.meta-dive-hall-page .meta-contracts-page')).toHaveCount(0);
    await expect(page.locator('.hub-frame[data-step="map"][data-sub=""]')).toBeVisible();
    // Esc from Contracts opened on Kit check returns to Party
    await page.click('[data-dive-step="party"]');
    await page.click('#dive-check-kit-btn');
    await expect(page.locator('.hub-frame[data-sub="kit"]')).toBeVisible();
    await page.keyboard.press('c');
    await expect(page.locator('.meta-dive-hall-page .meta-contracts-page')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.hub-frame[data-step="party"][data-sub=""]')).toBeVisible();
    await page.keyboard.press('c');

    // Verify Debug Quick-Dive launches straight into a raid with Mage via F3 modal!
    await page.keyboard.press('F3');
    await page.click('[data-debug-dive-class="wizard"]');
    await expect(page.locator('#picker-screen')).not.toHaveClass(/show/);
    const quickDiveTel = await page.evaluate(() => window.__riftide!.getTelemetry());
    expect(quickDiveTel.phase).toBe('playing');
    expect(quickDiveTel.hero?.kind).toBe('wizard');

    // Verify mouse movement does NOT pan the camera off-center from the hero!
    await page.mouse.move(1220, 40);
    await page.evaluate(() => {
      window.__riftide!.stepTicks(20);
      window.__riftide!.renderNow();
    });
    const posAfterEdgeMouse = await page.evaluate(() => window.__riftide!.getTelemetry().heroScreenPos);
    expect(posAfterEdgeMouse).not.toBeNull();
    expect(Math.abs(posAfterEdgeMouse!.x - 640)).toBeLessThan(35);
    expect(Math.abs(posAfterEdgeMouse!.y - 360)).toBeLessThan(35);

    // 2. Desktop 1280x720 & Full HD 1920x1080: Enlarged Side-by-Side In-Raid Chest Grid + Escape closes drawer
    const openedChest1280 = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
      api.setManualStep(true);
      api.teleportHero(1.0, 1.4);
      return api.openNearestChestDrawer!();
    });
    expect(openedChest1280).toBe(true);
    await expect(page.locator('#loot-drawer .loot-coffer')).toBeVisible();
    await expect(page.locator('#loot-drawer .loot-satchel')).toBeVisible();
    await expect(page.locator('#loot-take-all-btn')).toBeVisible();
    // SPEC-0018 AC-1 / AC-2 at 1280x720: coffer left of the 30 % line, satchel (368 px) at the 70 % line, the centre clear.
    expect(await centreIntrusions(page, CENTRE_BOX), 'loot panels in the middle 40 % x 40 % at 1280x720').toEqual([]);
    expect(await panelEdgeProblems(page, true)).toEqual([]);
    expect(await floorProblems(page, false), 'raid text under 12 px with the loot panels open').toEqual([]);
    await expectTextFloor(page, 'loot screen 1280x720');
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-inraid-chest-grid-1280x720.png') });

    const chestOverlap1280 = await page.evaluate(() => {
      const a = document.querySelector('#loot-drawer')?.getBoundingClientRect();
      const b = document.querySelector('#tactical-minimap')?.getBoundingClientRect();
      if (!a || !b) return true;
      return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    });
    expect(chestOverlap1280).toBe(false);

    // Pressing Escape while looting a chest closes the loot drawer and does NOT open pause menu!
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.__riftide!.renderNow());
    await expect(page.locator('#loot-drawer')).toHaveClass(/hidden/);
    await expect(page.locator('#pause-screen')).not.toHaveClass(/show/);

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => {
      window.__riftide!.openMetaTab!('inventory');
    });
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-hub-inventory-1920x1080.png') });
    for (const screen of LEDGER_SCREENS) {
      await openLedgerScreen(page, screen);
      await expectLedgerLayout(page, `${screen} 1920x1080`, false);
      if (screen === 'contracts') await expectOnlyDivePrimary(page, 'Contracts 1920x1080');
      await page.screenshot({ path: path.join(SHOT_DIR, `gate11-hub-${screen}-1920x1080.png`), animations: 'disabled' });
    }
    await page.evaluate(() => window.__riftide!.openMetaTab!('inventory'));

    const openedChest1920 = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
      api.setManualStep(true);
      api.teleportHero(1.0, 1.4);
      return api.openNearestChestDrawer!();
    });
    expect(openedChest1920).toBe(true);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-inraid-chest-grid-1920x1080.png') });
    expect(await centreIntrusions(page, CENTRE_BOX), 'loot panels in the middle 40 % x 40 % at 1920x1080').toEqual([]);
    expect(await panelEdgeProblems(page, true)).toEqual([]);
    expect(await floorProblems(page, false), 'raid text under 12 px with the loot panels open').toEqual([]);
    // SPEC-0018 AC-5: the loot panels use the raid knobs (.58 chrome, .64 satchel, hot >= .9), and never a backdrop-filter.
    const chestAlpha = await raidAlpha(page, '.loot-coffer .rc-banner');
    expect(chestAlpha.backdrop).toEqual([]);
    expect(chestAlpha.rest, 'coffer chrome alpha').toBeCloseTo(0.58, 2);
    expect(chestAlpha.hot, 'hovered coffer chrome alpha').toBeGreaterThanOrEqual(0.9);
    expect((await raidAlpha(page, '.loot-satchel')).rest).toBeCloseTo(0.64, 2);
    await page.emulateMedia({ contrast: 'more' });
    expect((await raidAlpha(page, '.loot-satchel')).rest, 'satchel under prefers-contrast: more').toBeGreaterThanOrEqual(0.94);
    await page.emulateMedia({ contrast: null });
    await page.evaluate(() => window.__riftide!.setManualStep(false));

    // Verify zero overlap between the loot panels and the minimap at 1920x1080
    const chestOverlap = await page.evaluate(() => {
      const a = document.querySelector('#loot-drawer')?.getBoundingClientRect();
      const b = document.querySelector('#tactical-minimap')?.getBoundingClientRect();
      if (!a || !b) return true;
      return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    });
    expect(chestOverlap).toBe(false);

    // 3. Post-Raid Settlement Summary (Extracted)
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(page.locator('.hud-stat--haul .hud-stat__label')).toHaveText('Pack');
    const packBeforeExit = await page.locator('.hud-stat--haul .hud-stat__num').innerText();
    await page.evaluate(() => {
      window.__riftide!.triggerSettlement!('extracted');
    });
    await expect(page.locator('#outcome-screen')).toHaveClass(/show/);
    await expect(page.locator('.settle-ledger')).toContainText('Pack value excludes your equipped kit');
    await expect(page.locator('.settle-ledger')).toContainText('Found this raid across kit and pack');
    await expect(page.locator('.settle-stat').filter({ hasText: 'Pack value' }).locator('.rc-num'))
      .toHaveText(packBeforeExit.replace(/g$/i, ' g'));
    await expect(page.locator('.settle-cell.is-kept .settle-cap').first()).toContainText('Kept');
    await expectSettlementArt(page, 'extracted');
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-settlement-extracted-1280x720.png') });
    await page.click('#settle-hall-btn');
    await expect(page.locator('#picker-screen')).toHaveClass(/show/);
    // SPEC-0015 AC-5: returning from a raid lands on Dive step 1 with the kit check open
    await expect(page.locator('.hub-kit')).toBeVisible();

    // 4. Mobile Landscape 844x390 (?touch=1): Class Picker -> Merged Dive & Inventory responsive layout
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/?map=sunken_vault&touch=1');
    await waitForRiftide(page);
    await expect(page.locator('#dive-quick-btn')).toBeVisible();
    // SPEC-0015 AC-6 (touch): short labels, every tab target at least 44 px
    const touchTabs = await page.locator('.hub-nav .meta-nav-btn[data-meta-tab]').evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return { w: r.width, h: r.height, aria: e.getAttribute('aria-label') ?? '', short: getComputedStyle(e.querySelector('.rc-tab__short')!).display, full: getComputedStyle(e.querySelector('.rc-tab__full')!).display };
      })
    );
    expect(touchTabs).toHaveLength(8);
    touchTabs.forEach((t, i) => expect(t.aria.startsWith(HUB_TAB_LABELS[i]), `aria-label of tab ${i}: ${t.aria}`).toBe(true));
    for (const t of touchTabs) {
      expect(t.h).toBeGreaterThanOrEqual(43.5);
      expect(t.w).toBeGreaterThanOrEqual(43.5);
      expect(t.full).toBe('none');
      expect(t.short).not.toBe('none');
    }
    // All eight short labels fit at 844 px: no tab is cut off or hidden past the strip's edge
    const strip = await page.locator('.hub-nav .rc-topnav__tabs').evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
    expect(strip.sw, 'the touch tab strip does not scroll').toBeLessThanOrEqual(strip.cw + 1);
    await expect(page.locator('.kit-stage')).toBeVisible();
    await expect(page.locator('.hub-ready')).not.toContainText('Shattered (0 lives): Belt');
    expect(await checkOverlaps(page, ['.kit-stage', '.hub-list', '.hub-side', '.hub-aux'])).toEqual([]);
    // SPEC-0021 AC-44. Show the live destination and queue on the first touch Dive.
    const touchDive = page.locator('#dive-quick-btn');
    const destination = touchDive.locator('.rc-btn__sub');
    await expect(destination).toHaveText('Sunken Vault · Trios');
    await expect(destination).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.hub-paperstats')).toContainText('value at risk');
    expect(await touchDive.evaluate(el => {
      const { width, height } = el.getBoundingClientRect();
      return Math.min(width, height);
    })).toBeGreaterThanOrEqual(44);
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-hub-dive-mobile-844x390.png') });
    await page.click('.meta-nav-btn[data-meta-tab="inventory"]');
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-hub-inv-mobile-844x390.png') });
    // SPEC-0016 AC-9 (touch): every list + ledger screen keeps its list, ledger and footer apart, rows >= 44 px, text >= 12 px
    for (const screen of LEDGER_SCREENS) {
      await openLedgerScreen(page, screen);
      await expectLedgerLayout(page, `${screen} 844x390 touch`, true);
      if (screen === 'contracts') await expectOnlyDivePrimary(page, 'Contracts 844x390 touch');
      await page.screenshot({ path: path.join(SHOT_DIR, `gate11-hub-${screen}-mobile-844x390.png`), animations: 'disabled' });
      if (screen === 'market') {
        const paper = page.locator('.rc-ll__ledger:visible');
        const details = paper.locator('.rc-ll__details');
        await details.evaluate(el => { el.scrollTop = el.scrollHeight; });
        expect(await details.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
        expect(await paper.evaluate(el => el.scrollTop)).toBe(0);
        const delivery = details.locator('dd').last();
        await expect(delivery).toBeInViewport();
        // Scroll offsets round to CSS pixels. Text line boxes can have fractional edges.
        const frame = (await details.boundingBox())!;
        const line = (await delivery.boundingBox())!;
        expect(line.y).toBeGreaterThanOrEqual(frame.y - 1);
        expect(line.y + line.height).toBeLessThanOrEqual(frame.y + frame.height + 1);
        expect(await details.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-hub-market-bottom-844x390.png'), animations: 'disabled' });
      }
    }

    await page.click('.meta-nav-btn[data-meta-tab="dive"]');
    await page.click('.hub-step[data-dive-step="party"]');
    await page.click('[data-queue="solos"]');
    await expect(destination).toHaveText('Sunken Vault · Solos');
    await page.click('.hub-step[data-dive-step="map"]');
    await page.click('.dive-map-card[data-map="rupture_camp"]');
    await expect(page.locator('.map-dropdown-select')).toHaveValue('rupture_camp');
    await expect(destination).toHaveText('Rupture Camp · Solos');
    await expect(destination).toBeInViewport({ ratio: 1 });
    await touchDive.click();
    await dropIn(page);
    await expect.poll(() => page.evaluate(() => window.__riftide!.getTelemetry().phase)).toBe('playing');

    expect(tracker.errors).toEqual([]);
  });

  test('SPEC-0021 AC-6: Dive Again keeps a solo player alone even when the bot preferences include allies', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=sunken_vault');
    await waitForRiftide(page);
    await page.click('[data-dive-step="party"]');
    await expect(page.locator('[data-queue="trios"]')).toContainText('Up to 3 per squad');
    await page.click('[data-queue="solos"]');
    await expect(page.locator('[data-queue="solos"]')).toContainText('No allies');
    await page.click('[data-dive-step="map"]');
    await page.click('[data-rivals="0"]');
    await page.click('[data-dive-step="dive"]');
    await expect(page.locator('.rc-row[data-dive-step="party"]')).toContainText('No allies · 0 rival bots');
    await page.click('#dive-quick-btn');
    const roster = () => page.evaluate(() => {
      const tel = window.__riftide!.getTelemetry();
      return tel.players.filter(p => p.team === tel.hero!.team).map(p => p.isBot);
    });
    await dropIn(page);
    expect(await roster()).toEqual([false]);
    await page.evaluate(() => window.__riftide!.triggerSettlement!('fallen'));
    await expectSettlementArt(page, 'fallen');
    await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-settlement-fallen-1280x720.png') });
    await page.click('#dive-again-btn');
    await dropIn(page);
    expect(await roster()).toEqual([false]);
  });

  test('Gate 12 (Epic 11, SPEC-0014): Macro Open-Entry Maps, Compass, Deploy Veil and Brief Card, Safe Pocket Reject & 3-Viewport Non-Overlap', async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);

    // 0. SPEC-0014 deploy veil on a fresh account (QA start with `{ deploy: true }`): the sim is held under the veil, five
    // field orders, one count on the banner and the Drop now chip, no ring, real contrast >= 4.5:1 under the brief text
    // (AC-5), a key held through hand-over moves the hero (AC-2), then nothing in the clear zones (AC-1).
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/?map=sunken_vault&controls=wasd');
    await waitForRiftide(page);
    // The first raid holds the sim from the start: no tick runs under the veil, not even on the first frames. The sim
    // reports its own start tick (1) right after `startRaid`; it must still be that value 1 s of frames later.
    const held = await page.evaluate(async () => {
      const api = window.__riftide!;
      api.setTorchFog(false); // a lit world under the scrim
      api.selectClass('player', { allyCount: 2, rivalCount: 9, difficulty: 'normal' }, { deploy: true });
      const t0 = api.getTelemetry().tick;
      await new Promise((r) => setTimeout(r, 1000));
      return { t0, t1: api.getTelemetry().tick };
    });
    await expect(page.locator('#deploy-veil')).toBeVisible();
    await expect(page.locator('#deploy-orders .hud-orders__col')).toHaveCount(5);
    expect(held.t1, `sim ticks under the veil: ${held.t0} -> ${held.t1}`).toBe(held.t0);
    const veilCheck = await page.evaluate(() => {
      const num = (document.querySelector('#deploy-veil-count b') as HTMLElement | null)?.textContent ?? '';
      const chip = (document.querySelector('#deploy-drop-num') as HTMLElement | null)?.textContent ?? '';
      const veil = document.querySelector('#deploy-veil') as HTMLElement;
      const rootStyle = getComputedStyle(document.documentElement);
      const scrimA = Number(/([\d.]+)\s*\)\s*$/.exec(rootStyle.getPropertyValue('--rc-scrim-veil'))?.[1] ?? 0);
      return {
        num,
        chip,
        rings: veil.querySelectorAll('.rc-ring, svg, circle, [role="progressbar"]').length,
        scrimA,
        fits: veil.scrollHeight <= veil.clientHeight,
      };
    });
    expect(veilCheck.num).toBe(veilCheck.chip);
    expect(veilCheck.num).toMatch(/^[1-5]$/);
    expect(veilCheck.rings).toBe(0);
    expect(veilCheck.scrimA).toBeGreaterThanOrEqual(0.9);
    expect(veilCheck.fits).toBe(true);
    // AC-5: sample what is really drawn under the text (the lit world under the scrim and the paper), not the tokens.
    const [veilBody, veilTitle] = await worstContrastUnderText(page, ['.hud-orders__text', '.hud-orders__col b']);
    expect(veilBody.count).toBe(5);
    expect(veilTitle.count).toBe(5);
    expect(veilBody.ratio, `veil field-orders body text: ${veilBody.worst}`).toBeGreaterThanOrEqual(4.5);
    expect(veilTitle.ratio, `veil field-orders titles: ${veilTitle.worst}`).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({ path: path.join(SHOT_DIR, 'epic11-veil-1920x1080.png') });

    // Hand-over with W held: the veil swallows the keydown (any key skips the first-raid hold) and seeds it to Input.
    const heroZ = (): Promise<number> => page.evaluate(() => window.__riftide!.getTelemetry().hero!.z);
    const z0 = await heroZ();
    await page.keyboard.down('KeyW');
    // Two display frames can finish before one 60 Hz simulation tick.
    // Sample the first advancing tick, independently of whether movement worked.
    const first = await page.waitForFunction(t => {
      const { tick, hero } = window.__riftide!.getTelemetry();
      return tick > t ? { tick, z: hero!.z } : null;
    }, held.t1, { timeout: 3000 });
    const sample = (await first.jsonValue())!;
    expect(sample.z, `held W at tick ${sample.tick}: hero z ${z0} -> ${sample.z}`).toBeLessThan(z0 - 0.001);
    await page.keyboard.up('KeyW');
    await expect(page.locator('#deploy-veil')).toBeHidden({ timeout: 3000 });
    await page.evaluate(() => window.__riftide!.stepTicks(6));
    await expect(page.locator('#raid-brief')).toBeVisible();
    await expectBriefClear(page, [114]); // AC-1 at +6 and +120 ticks after hand-over
    await page.waitForTimeout(500); // the card's landing animation
    // The held W above folded the card (AC-6); F1 reopens it so its text can be sampled.
    await expect(page.locator('#raid-brief')).toHaveAttribute('data-state', 'closed');
    await page.keyboard.press('F1');
    await expect(page.locator('#raid-brief')).toHaveAttribute('data-state', 'open');
    await page.waitForTimeout(500);
    // A screenshot takes ~15 s here and the card folds 9 s after it opens: reopen it (close + open in one task) every 3 s while sampling.
    await page.evaluate(() => {
      const press = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'F1', key: 'F1', bubbles: true }));
      (window as unknown as { __keepBrief: number }).__keepBrief = window.setInterval(() => (press(), press()), 3000);
    });
    const [card] = await worstContrastUnderText(page, ['#raid-brief .hud-brief__row > span:last-child, #raid-brief .hud-brief__row b, #raid-brief .hud-brief__title']);
    await page.evaluate(() => window.clearInterval((window as unknown as { __keepBrief: number }).__keepBrief));
    expect(card.count).toBeGreaterThanOrEqual(10);
    expect(card.ratio, `in-raid brief card (paper .86 over the world): ${card.worst}`).toBeGreaterThanOrEqual(4.5);
    // The card auto-folds 9 s after it opens (`BRIEF_FOLD_MS`) and a screenshot is slow: sample it first, then reopen it for the picture.
    if ((await page.locator('#raid-brief').getAttribute('data-state')) !== 'open') await page.keyboard.press('F1');
    await expect(page.locator('#raid-brief')).toHaveAttribute('data-state', 'open');
    await page.screenshot({ path: path.join(SHOT_DIR, 'epic11-brief-card-1920x1080.png') });

    // A second dive on the same account hands over at once: no veil, no hold (SPEC-0014 §3).
    const second = await page.evaluate(async () => {
      const api = window.__riftide!;
      api.selectClass('player', { allyCount: 2, rivalCount: 9, difficulty: 'normal' }, { deploy: true });
      const veilAtStart = (document.querySelector('#deploy-veil') as HTMLElement).hidden;
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      return { veilAtStart, veilHidden: (document.querySelector('#deploy-veil') as HTMLElement).hidden, tick: api.getTelemetry().tick };
    });
    expect(second.veilAtStart).toBe(true);
    expect(second.veilHidden).toBe(true);
    if (!second.tick) await page.waitForFunction(() => window.__riftide!.getTelemetry().tick > 0, undefined, { timeout: 3000 });

    // 1. 1920x1080 Rupture Valley (Frontier macro map) + Brief Card + Extraction Compass + Zero Overlap
    await page.goto('/?map=rupture_valley');
    await waitForRiftide(page);
    const rvTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player', { allyCount: 1, rivalCount: 5, difficulty: 'normal' });
      api.stepTicks(10);
      api.renderNow();
      return api.getTelemetry();
    });
    expect(rvTel.drawCalls, `rupture_valley drawCalls=${rvTel.drawCalls}`).toBeLessThanOrEqual(50);
    expect(rvTel.triangles, `rupture_valley triangles=${rvTel.triangles}`).toBeLessThanOrEqual(750000);
    await expect(page.locator('#raid-brief')).toBeVisible();
    expect(await page.locator('#extraction-compass .compass-pip:not(.hidden)').count()).toBeGreaterThan(0);
    expect(
      await checkOverlaps(page, [
        '.hud-tl',
        '.hud-tr',
        '.map-dropdown',
        '#tactical-minimap',
        '.hud-bl',
        '.hud-kit',
        '#consumable-belt',
        '.compass-pip:not(.hidden)',
      ])
    ).toEqual([]);
    await page.screenshot({ path: path.join(SHOT_DIR, 'epic11-rupture-1920x1080.png') });

    // 2. 1280x720 Obsidian Citadel (High-Risk macro map) + Brief Card + Loot Drawer Safe Pocket Rejection
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=obsidian_citadel');
    await waitForRiftide(page);
    const ocTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('wizard', { allyCount: 1, rivalCount: 5, difficulty: 'hard' });
      api.stepTicks(10);
      api.renderNow();
      return api.getTelemetry();
    });
    expect(ocTel.drawCalls, `obsidian_citadel drawCalls=${ocTel.drawCalls}`).toBeLessThanOrEqual(50);
    expect(ocTel.triangles, `obsidian_citadel triangles=${ocTel.triangles}`).toBeLessThanOrEqual(750000);
    await expect(page.locator('#raid-brief')).toBeVisible();
    // The open card is 410 px tall at 1280x720 and an edge-clamped compass pip can sit under it for the 9 s before it folds
    // (found in SPEC-0014 review; the pip is not part of this phase). Check the card's own zones open, then fold it for the overlap check.
    await expectBriefClear(page);
    await page.keyboard.press('F1');
    await expect(page.locator('#raid-brief')).toHaveAttribute('data-state', 'closed');
    expect(
      await checkOverlaps(page, [
        '.hud-tl',
        '.hud-tr',
        '.map-dropdown',
        '#tactical-minimap',
        '.hud-bl',
        '.hud-kit',
        '#consumable-belt',
        '.compass-pip:not(.hidden)',
      ])
    ).toEqual([]);
    await page.screenshot({ path: path.join(SHOT_DIR, 'epic11-obsidian-1280x720.png') });

    // Open Pack ([Tab]): the satchel shows Weapon + 4 armour, the 4-slot belt and the Safe Pocket. SPEC-0018 AC-4: the client no longer blocks
    // a weapon dropped on the Safe Pocket; the sim refuses it (REFUSE_SAFE_SLOT) and the toast is pinned beside the pocket slot.
    // Two cases (SPEC-0018 §9): the worn weapon (an unequip aimed at bag 0), then the same sword from the pack (a split to bag 0).
    await page.keyboard.press('Tab');
    await expect(page.locator('#loot-drawer')).toBeVisible();
    await expect(page.locator('#loot-satchel .loot-worn')).toBeVisible();
    await expect(page.locator('#loot-satchel .loot-belt .rc-tile')).toHaveCount(4);
    await page.click('#loot-satchel [data-loc="worn:weapon"]'); // select the worn weapon
    await page.click('#loot-satchel [data-loc="bag:0"]'); // drop it on the Safe Pocket: refused, it stays worn
    const wornAfterPocket = await page.evaluate(() => {
      window.__riftide!.stepTicks(2);
      window.__riftide!.renderNow();
      const inv = window.__riftide!.getTelemetry().inventory;
      return { worn: Boolean(inv?.worn.weapon), pocket: inv?.bag.some((b) => b.slot === 0) ?? false };
    });
    expect(wornAfterPocket, 'the worn weapon is refused by the Safe Pocket and stays worn').toEqual({ worn: true, pocket: false });
    const wornToast = page.locator('.rc-toast', { hasText: /Weapons and armour can't go in the Safe Pocket/i });
    await expect(wornToast).toBeVisible();
    await expect(wornToast, 'the first toast goes before the pack case (2 s)').toHaveCount(0, { timeout: 5000 });
    await page.click('#loot-satchel [data-loc="worn:weapon"]'); // select the worn weapon again
    await page.click('#loot-satchel .loot-tabs [data-tab="pack"]');
    await page.locator('#loot-satchel .loot-pack .rc-tile.is-empty').first().click(); // equip's reverse: it goes to the pack
    const weaponBagSlot = await page.evaluate(() => {
      window.__riftide!.stepTicks(3);
      window.__riftide!.renderNow();
      return window.__riftide!.getTelemetry().inventory?.bag.find((b) => b.kind === 'weapon')?.slot ?? -1;
    });
    expect(weaponBagSlot, 'the unequipped weapon is in the pack').toBeGreaterThan(0);
    await page.click(`#loot-satchel [data-loc="bag:${weaponBagSlot}"]`); // select the sword in the pack
    await page.click('#loot-satchel .loot-tabs [data-tab="gear"]');
    await page.click('#loot-satchel [data-loc="bag:0"]'); // drop it on the Safe Pocket
    await page.evaluate(() => {
      window.__riftide!.stepTicks(2);
      window.__riftide!.renderNow();
    });
    const toast = page.locator('.rc-toast', { hasText: /Weapons and armour can't go in the Safe Pocket/i });
    await expect(toast).toBeVisible();
    await expect(page.locator('#safe-pocket-reject-banner')).toHaveCount(0);
    const beside = await page.evaluate(() => {
      const pocket = document.querySelector('#loot-satchel [data-loc="bag:0"]')!.getBoundingClientRect();
      const t = [...document.querySelectorAll('.rc-toast')].find((n) => /Safe Pocket/i.test(n.textContent ?? ''))!.getBoundingClientRect();
      return Math.hypot(t.left + t.width / 2 - (pocket.left + pocket.width / 2), t.top + t.height / 2 - (pocket.top + pocket.height / 2));
    });
    expect(beside, 'the toast is pinned beside the pocket slot (within 220 px)').toBeLessThan(220);
    await page.screenshot({ path: path.join(SHOT_DIR, 'epic11-loot-safe-reject.png') });
    await page.keyboard.press('Escape');

    // AC-6: F1 reopens the folded card, the next move input folds it. "Don't show the brief" persists across reload.
    await page.keyboard.press('KeyD'); // a move input folds the card if it is still open (it auto-folds after 9 s too)
    await expect(page.locator('#raid-brief')).toHaveAttribute('data-state', 'closed');
    await page.keyboard.press('F1');
    await expect(page.locator('#raid-brief')).toHaveAttribute('data-state', 'open');
    await page.keyboard.press('KeyD');
    await expect(page.locator('#raid-brief')).toHaveAttribute('data-state', 'closed');
    await page.keyboard.press('F1');
    await expect(page.locator('#raid-brief')).toHaveAttribute('data-state', 'open');
    await page.click('#raid-brief-dismiss');
    await expect(page.locator('#raid-brief')).toBeHidden();
    await page.reload();
    await waitForRiftide(page);
    await page.evaluate(() => {
      window.__riftide!.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
      window.__riftide!.stepTicks(6);
    });
    await expect(page.locator('#raid-brief')).toBeHidden();

    // 3. Mobile Landscape 844x390 (?touch=1) zero HUD overlap (clear storage so the brief card is back, folded on touch)
    await page.setViewportSize({ width: 844, height: 390 });
    await page.evaluate(() => localStorage.clear());
    await page.goto('/?map=rupture_valley&touch=1');
    await waitForRiftide(page);
    await page.evaluate(() => {
      window.__riftide!.selectClass('player', { allyCount: 1, rivalCount: 4, difficulty: 'normal' });
      window.__riftide!.stepTicks(8);
    });
    await expect(page.locator('#raid-brief')).toHaveAttribute('data-state', 'closed');
    expect(
      await checkOverlaps(page, [
        '.hud-tl',
        '.hud-tr',
        '.map-dropdown',
        '#tactical-minimap',
        '.hud-bl',
        '.stick-left',
        '.touch-arc',
        '.compass-pip:not(.hidden)',
        '#consumable-belt',
      ])
    ).toEqual([]);
    await page.screenshot({ path: path.join(SHOT_DIR, 'epic11-mobile-844x390.png') });

    expect(tracker.errors).toEqual([]);
  });

  test('Caitlyn Archer model: Idle, Light Attack, Q (Spell1), E (Spell3), R (Spell4) & mobile', async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=sunken_vault&models=league');
    await waitForRiftide(page);

    // Select z_archer (Caitlyn) in clear open torch-lit space away from the dummy
    await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('z_archer');
      api.setManualStep(true);
      api.setTorchFog(false);
      api.teleportHero(3.2, 14.6);
      api.stepTicks(4, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.renderNow();
    });
    // Zoom camera closer with mouse wheel to inspect model silhouette, lighting, and rifle
    await page.mouse.move(640, 360);
    for (let i = 0; i < 16; i++) {
      await page.mouse.wheel(0, -180);
    }
    await page.waitForTimeout(250);
    await page.evaluate(() => window.__riftide!.renderNow());
    await page.screenshot({ path: path.join(SHOT_DIR, 'caitlyn-01-idle.png') });

    // Light attack (Attack1) mid-shot
    const lightTel = await page.evaluate(() => {
      const api = window.__riftide!;
      const dummy = api.getTelemetry().actors.find(a => a.kind === 'dummy')!;
      api.stepTicks(12, { targetId: dummy.id, cmdMask: 1 });
      api.renderNow();
      return api.getTelemetry();
    });
    expect(lightTel.hero?.moveName).toContain('zz_bow');
    expect(lightTel.weaponTipPos).not.toBeNull();
    expect(lightTel.drawCalls).toBeLessThanOrEqual(50);
    expect(lightTel.triangles).toBeLessThanOrEqual(150000);
    await page.screenshot({ path: path.join(SHOT_DIR, 'caitlyn-02-light-attack.png') });

    // Q Skill: Piercing Arrow -> Spell1 (Piltover Peacemaker crouched shot)
    const qTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.stepTicks(30, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.stepTicks(1, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 1 << 3 }); // CMD.SKILL_Q
      api.stepTicks(30, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.renderNow();
      return api.getTelemetry();
    });
    expect(qTel.hero?.moveName).toBe('zz_bow_pierce');
    await page.screenshot({ path: path.join(SHOT_DIR, 'caitlyn-03-skill-q-spell1.png') });

    // E Skill: Wind Leap -> Spell3 (90 Caliber Net backward recoil vault)
    const eTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.teleportHero(3.2, 14.6);
      api.stepTicks(1, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 1 << 4 }); // CMD.SKILL_E
      api.stepTicks(12, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.renderNow();
      return api.getTelemetry();
    });
    expect(eTel.hero?.moveName).toBe('zz_bow_leap');
    await page.screenshot({ path: path.join(SHOT_DIR, 'caitlyn-04-skill-e-spell3.png') });

    // R Skill: Nature Barrage -> Spell4 (Ace in the Hole kneeling sniper shot)
    const rTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.stepTicks(40, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.teleportHero(3.2, 14.6);
      api.stepTicks(1, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 1 << 5 }); // CMD.SKILL_R
      api.stepTicks(24, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.renderNow();
      return api.getTelemetry();
    });
    expect(rTel.hero?.moveName).toBe('zz_bow_barrage');
    await page.screenshot({ path: path.join(SHOT_DIR, 'caitlyn-05-skill-r-spell4.png') });

    // Mobile landscape 844x390 (?touch=1) with Caitlyn
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/?map=sunken_vault&models=league&touch=1');
    await waitForRiftide(page);
    await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('z_archer');
      api.teleportHero(3.2, 14.6);
      api.stepTicks(6);
      api.renderNow();
    });
    await page.screenshot({ path: path.join(SHOT_DIR, 'caitlyn-06-mobile-844x390.png') });

    expect(tracker.errors).toEqual([]);
  });

  test('Sentinel Riven Swordsman: optimized GLB model, sword attacks & skill animations', async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=sunken_vault&models=league');
    await waitForRiftide(page);

    // Select player (Swordsman -> Sentinel Riven) in torch-lit open space
    await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.setManualStep(true);
      api.setTorchFog(false);
      api.teleportHero(3.2, 14.6);
      api.stepTicks(4, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.renderNow();
    });
    // Zoom camera closer to inspect silhouette, normals, Sentinel greatsword & shading
    await page.mouse.move(640, 360);
    for (let i = 0; i < 16; i++) {
      await page.mouse.wheel(0, -180);
    }
    await page.waitForTimeout(250);
    await page.evaluate(() => window.__riftide!.renderNow());
    await page.screenshot({ path: path.join(SHOT_DIR, 'riven-01-idle.png') });

    // Light attack 1 (Attack1 horizontal greatsword slash)
    const lightTel = await page.evaluate(() => {
      const api = window.__riftide!;
      const dummy = api.getTelemetry().actors.find(a => a.kind === 'dummy')!;
      api.stepTicks(24, { targetId: dummy.id, cmdMask: 1 });
      api.renderNow();
      return api.getTelemetry();
    });
    expect(lightTel.hero?.moveName).toContain('light_');
    expect(lightTel.weaponTipPos).not.toBeNull();
    expect(lightTel.drawCalls).toBeLessThanOrEqual(50);
    expect(lightTel.triangles).toBeLessThanOrEqual(150000);
    await page.screenshot({ path: path.join(SHOT_DIR, 'riven-02-light-attack.png') });

    // Q Skill: Leaping Strike (gap_closer -> Spell1C front-flip leaping sword slam!)
    const qTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.stepTicks(30, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.teleportHero(3.2, 14.6);
      api.stepTicks(1, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 1 << 3 }); // CMD.SKILL_Q
      api.stepTicks(14, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.renderNow();
      return api.getTelemetry();
    });
    expect(qTel.hero?.moveName).toBe('gap_closer');
    await page.screenshot({ path: path.join(SHOT_DIR, 'riven-03-skill-q-spell1c.png') });

    // E Skill: Sovereign Judgement (zzz_sw_judgement -> Spell2 Ki Burst shockwave). The no-block kit retired
    // guard_break; tests/epics3_4.spec.ts holds the sim to the same move.
    const eTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.stepTicks(35, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.teleportHero(3.2, 14.6);
      api.stepTicks(1, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 1 << 4 }); // CMD.SKILL_E
      api.stepTicks(18, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.renderNow();
      return api.getTelemetry();
    });
    expect(eTel.hero?.moveName).toBe('zzz_sw_judgement');
    await page.screenshot({ path: path.join(SHOT_DIR, 'riven-04-skill-e-spell2.png') });

    // R Skill: Whirling Blade (spinning_attack -> Whirling Broken Wings spin!)
    const rTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.stepTicks(40, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.teleportHero(3.2, 14.6);
      api.stepTicks(1, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 1 << 5 }); // CMD.SKILL_R
      api.stepTicks(28, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.renderNow();
      return api.getTelemetry();
    });
    expect(rTel.hero?.moveName).toBe('spinning_attack');
    await page.screenshot({ path: path.join(SHOT_DIR, 'riven-05-skill-r-whirling.png') });

    // Mobile landscape 844x390 (?touch=1) with Sentinel Riven
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/?map=sunken_vault&models=league&touch=1');
    await waitForRiftide(page);
    await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.teleportHero(3.2, 14.6);
      api.stepTicks(6);
      api.renderNow();
    });
    await page.screenshot({ path: path.join(SHOT_DIR, 'riven-06-mobile-844x390.png') });

    expect(tracker.errors).toEqual([]);
  });

  test("Summoner's Rift + 30 Structures + Colliders: Mid Lane, Bases, Physics, Overview & Mobile", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/?map=summoners_rift&models=league');
    await waitForRiftide(page);

    // 1. Mid Lane spawn & Order Mid Outer Turret view
    const midTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.setManualStep(true);
      api.teleportHero(-15.0, 12.0);
      api.stepTicks(10, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.renderNow();
      return api.getTelemetry();
    });
    expect(midTel.roomName).toBe('Mid Lane');
    expect(midTel.hero).not.toBeNull();
    console.log(
      `[SR Default Mid] drawCalls=${midTel.drawCalls} tris=${midTel.triangles} heroY=${midTel.hero?.y.toFixed(2)}`
    );
    await page.screenshot({ path: path.join(SHOT_DIR, 'sr-default-01-midlane-1920x1080.png') });

    // 1b. REAL COLLIDER TEST 1: Walk straight toward Order Mid Outer Turret (-20.202, 13.052, r=1.60)
    // Sample every 4 ticks: hero MUST hit the boundary (~1.95m) and NEVER penetrate inside r=1.60+0.35=1.95m!
    const turretCol = await page.evaluate(() => {
      const api = window.__riftide!;
      const tx = -20.202;
      const tz = 13.052;
      api.teleportHero(-15.5, 11.2);
      const dx = tx - -15.5;
      const dz = tz - 11.2;
      const len = Math.hypot(dx, dz);
      let minDist = Infinity;
      for (let t = 0; t < 30; t++) {
        api.stepTicks(4, { moveX: dx / len, moveZ: dz / len, aimYaw: Math.atan2(dx, dz), cmdMask: 0 });
        const h = api.getTelemetry().hero!;
        const d = Math.hypot(h.x - tx, h.z - tz);
        if (d < minDist) minDist = d;
      }
      const h = api.getTelemetry().hero!;
      return { x: h.x, z: h.z, minDist };
    });
    console.log(`[Collider Turret] minDist=${turretCol.minDist.toFixed(2)}m final=(${turretCol.x.toFixed(2)}, ${turretCol.z.toFixed(2)})`);
    expect(turretCol.minDist).toBeGreaterThanOrEqual(1.90);
    expect(turretCol.minDist).toBeLessThan(2.35);

    // 1c. REAL COLLIDER TEST 2: Sprint straight into Mid-River Jungle Rock Wall (solid cliff wall!)
    const wallCol = await page.evaluate(() => {
      const api = window.__riftide!;
      // Stand at open Mid Lane (-12, 6) and sprint straight West into the Order Mid-River cliff wall (x ~ -18..-22)
      api.teleportHero(-12.0, 6.0);
      api.stepTicks(140, { moveX: -1.0, moveZ: 0.0, aimYaw: -Math.PI * 0.5, cmdMask: 0 });
      const h = api.getTelemetry().hero!;
      return { x: h.x, z: h.z };
    });
    console.log(`[Collider Jungle Wall] hero stopped at (${wallCol.x.toFixed(2)}, ${wallCol.z.toFixed(2)})`);
    // Free sprint for 140 ticks (~2.33s @ ~5.5m/s) would travel >12m to x < -24m if wall were missing!
    expect(wallCol.x).toBeGreaterThan(-21.5);

    // 2. Order (Blue) Base: Nexus + Nexus Turrets + Inhibitors filling all terrain sockets!
    const orderBaseTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.teleportHero(-65.0, 65.0);
      api.stepTicks(30, { moveX: 0, moveZ: 0, aimYaw: -Math.PI * 0.75, cmdMask: 0 });
      api.renderNow();
      return api.getTelemetry();
    });
    expect(orderBaseTel.roomName).toBe('Order Base');
    expect(orderBaseTel.hero!.y).toBeGreaterThan(0.3);
    await page.screenshot({ path: path.join(SHOT_DIR, 'sr-default-02-order-base-structures.png') });

    // 2b. REAL COLLIDER TEST 3: Walk straight into Order Nexus (-75.998, 74.555, r=4.15)
    const nexusCol = await page.evaluate(() => {
      const api = window.__riftide!;
      const nx = -75.998;
      const nz = 74.555;
      api.teleportHero(-68.0, 67.0);
      const dx = nx - -68.0;
      const dz = nz - 67.0;
      const len = Math.hypot(dx, dz);
      let minDist = Infinity;
      for (let t = 0; t < 30; t++) {
        api.stepTicks(4, { moveX: dx / len, moveZ: dz / len, aimYaw: Math.atan2(dx, dz), cmdMask: 0 });
        const h = api.getTelemetry().hero!;
        const d = Math.hypot(h.x - nx, h.z - nz);
        if (d < minDist) minDist = d;
      }
      const h = api.getTelemetry().hero!;
      return { x: h.x, z: h.z, minDist };
    });
    console.log(`[Collider Nexus] minDist=${nexusCol.minDist.toFixed(2)}m final=(${nexusCol.x.toFixed(2)}, ${nexusCol.z.toFixed(2)})`);
    expect(nexusCol.minDist).toBeGreaterThanOrEqual(4.45);
    expect(nexusCol.minDist).toBeLessThan(4.95);

    // 3. Chaos (Red) Base: Chaos Nexus + Nexus Turrets + Inhibitors
    const chaosBaseTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.teleportHero(65.0, -65.0);
      api.stepTicks(30, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.renderNow();
      return api.getTelemetry();
    });
    expect(chaosBaseTel.roomName).toBe('Chaos Base');
    expect(chaosBaseTel.hero!.y).toBeGreaterThan(0.3);
    await page.screenshot({ path: path.join(SHOT_DIR, 'sr-default-03-chaos-base-structures.png') });

    // 4. Baron Pit (-30, -36) with Caitlyn Ranger (verify recessed river ground_mesh Y < -1.0m!)
    const baronTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('z_archer');
      api.setManualStep(true);
      api.teleportHero(-30.0, -36.0);
      api.stepTicks(35, { moveX: 0, moveZ: 0, aimYaw: Math.PI * 0.25, cmdMask: 0 });
      api.renderNow();
      return api.getTelemetry();
    });
    expect(baronTel.roomName).toBe('Baron Pit');
    expect(baronTel.hero!.y).toBeLessThan(-1.0);

    // 5. Debug Colliders overlay (?debug=colliders) in Mid Lane showing exact walls + Turret pillar rings
    await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.setManualStep(true);
      api.teleportHero(-16.0, 12.0);
      api.setDebugColliders(true);
      api.stepTicks(6);
      api.renderNow();
    });
    await page.screenshot({ path: path.join(SHOT_DIR, 'sr-default-04-colliders-debug.png') });

    // 6. Full overhead Default Summoner's Rift Overview (colliders off)
    await page.evaluate(() => {
      const api = window.__riftide!;
      api.setDebugColliders(false);
      api.setCameraOverview(true);
      api.renderNow();
    });
    await page.screenshot({ path: path.join(SHOT_DIR, 'sr-default-05-overview.png') });

    // 7. Mobile landscape 844x390 (?touch=1) on Summoner's Rift
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/?map=summoners_rift&models=league&touch=1');
    await waitForRiftide(page);
    await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.stepTicks(6);
      api.renderNow();
    });
    await page.screenshot({ path: path.join(SHOT_DIR, 'sr-default-06-mobile-844x390.png') });

    // 8. Top-center MAP dropdown + Hero Model Pack switch: Summoner's Rift + League -> Citadel Grounds + Base Heroes
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?map=summoners_rift&models=league');
    await waitForRiftide(page);
    await expect(page.locator('.map-dropdown-select')).toHaveValue('summoners_rift');
    await page.screenshot({ path: path.join(SHOT_DIR, 'picker-01-league-sr.png') });

    // Switch map to Citadel Grounds via the Dive tab's destination picker (the top dropdown hides while the hub is up)
    // & Hero Model Pack to Base Heroes, then launch into dungeon
    await page.click('[data-dive-step="map"]');
    await page.click('.dive-map-card[data-map-id="citadel_grounds"]');
    await expect(page.locator('.map-dropdown-select')).toHaveValue('citadel_grounds');
    await page.evaluate(() => window.__riftide!.setHeroModelPack('base'));
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(SHOT_DIR, 'picker-02-base-dungeon.png') });

    // Playtest item 1: no class picker on start; the hub opens on Dive with the last class (Swordmaster at first).
    await page.click('#dive-quick-btn');
    await dropIn(page);
    const switchedTel = await page.evaluate(() => {
      const api = window.__riftide!;
      api.stepTicks(10, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
      api.renderNow();
      return api.getTelemetry();
    });
    expect(switchedTel.phase).toBe('playing');
    expect(switchedTel.roomName).not.toBe('Mid Lane');

    expect(tracker.errors).toEqual([]);
  });

  test('Gate 12: MOBA Point-and-Click (RMB + QWER + 1-4 Consumables) & Live WASD Toggle', async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/?map=summoners_rift&models=league');
    await waitForRiftide(page);

    await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.setManualStep(true);
      api.teleportHero(-4.0, 4.0);
      api.stepLiveInputTicks(4);
      api.renderNow();
    });

    // 1. Default mode is MOBA with Q/W/E/R skill slots and 4-slot 1-4 consumable belt
    expect(await page.evaluate(() => window.__riftide!.getControlScheme())).toBe('moba');
    await expect(page.locator('#ctrl-scheme-btn')).toHaveText('MOBA');
    const skillKeysMoba = await page.locator('.hud-kit .rc-key').allTextContents();
    expect(skillKeysMoba).toEqual(['A/LMB', 'W', 'Space', 'Q', 'E', 'R']);
    const beltKeys = await page.locator('#consumable-belt .rc-key').allTextContents();
    expect(beltKeys).toEqual(['1', '2', '3', '4']);

    // 2. Right-click ground destination moves hero toward clicked spot & renders green pulse
    const moveRes = await page.evaluate(() => {
      const api = window.__riftide!;
      const before = api.getTelemetry().hero!;
      api.mobaRightClick(before.x + 5.0, before.z, false);
      api.stepLiveInputTicks(24);
      api.renderNow();
      const after = api.getTelemetry().hero!;
      return { beforeX: before.x, afterX: after.x };
    });
    expect(moveRes.afterX).toBeGreaterThan(moveRes.beforeX + 0.8);
    await page.screenshot({ path: path.join(SHOT_DIR, 'moba-01-hud-and-click-1920.png') });

    // 3. Pressing W in MOBA mode casts Heavy skill, and pressing 1 triggers Consumable Slot 1
    await page.keyboard.down('KeyW');
    await page.evaluate(() => window.__riftide!.stepLiveInputTicks(6));
    await page.keyboard.up('KeyW');
    await page.evaluate(() => window.__riftide!.stepLiveInputTicks(4));
    const afterW = await page.evaluate(() => window.__riftide!.getTelemetry().hero!.moveName);
    expect(afterW).not.toBe('idle');

    // The belt is 1:1 with the sim's worn utility_1..4: tile 1 shows utility_1 (the starter potions) and nothing else
    await page.evaluate(() => window.__riftide!.stepLiveInputTicks(50));
    const potsBefore = await page.evaluate(
      () => window.__riftide!.getTelemetry().inventory?.wornItems?.utility_1?.count ?? 0
    );
    expect(potsBefore).toBeGreaterThan(0);
    await expect(page.locator('#consumable-belt .hud-cell').first()).not.toHaveClass(/is-empty/);
    await expect(page.locator('#consumable-belt .hud-cell .rc-tile__count').first()).toHaveText(
      `×${potsBefore}`
    );
    const emptyTiles = await page
      .locator('#consumable-belt .hud-cell')
      .evaluateAll((cells) => cells.map((c) => c.classList.contains('is-empty')));
    const wornFilled = await page.evaluate(() => {
      const w = window.__riftide!.getTelemetry().inventory?.wornItems ?? {};
      return [1, 2, 3, 4].map((n) => !!w[`utility_${n}`] && (w[`utility_${n}`].count ?? 0) > 0);
    });
    expect(emptyTiles).toEqual(wornFilled.map((f) => !f));
    expect(await page.evaluate(() => window.__riftide!.useConsumable(0))).toBe(true);
    expect(await page.evaluate(() => window.__riftide!.useConsumable(4))).toBe(false);
    await page.keyboard.press('Digit1');
    await page.evaluate(() => window.__riftide!.stepLiveInputTicks(6));

    // 4. Right-click enemy auto-attack chase & strike against a live rival bot in open Mid Lane
    const aaRes = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player', { allyCount: 0, rivalCount: 1, difficulty: 'easy' });
      api.setManualStep(true);
      api.stepLiveInputTicks(2);
      const tel = api.getTelemetry();
      const hero = tel.hero!;
      const foes = tel.actors.filter(
        (a) => a.id !== hero.id && a.active && !a.ko && a.team !== hero.team
      );
      if (foes.length === 0) return { found: false, attacked: false, moved: false, moveName: '', dist: 99 };
      const target = foes[0];
      // Place hero 4.2m from rival bot (outside Swordmaster 2.35m melee AA range) and right-click directly on them
      api.teleportHero(target.x + 4.2, target.z);
      api.stepLiveInputTicks(2);
      const startX = api.getTelemetry().hero!.x;
      api.mobaRightClick(target.x, target.z, false);
      let sawAttack = false;
      let moveName = '';
      for (let i = 0; i < 90; i++) {
        api.stepLiveInputTicks(1);
        const h = api.getTelemetry().hero!;
        if (h.moveName && h.moveName !== 'idle') {
          sawAttack = true;
          moveName = h.moveName;
          break;
        }
      }
      const endHero = api.getTelemetry().hero!;
      const endTarget = api.getTelemetry().actors.find((a) => a.id === target.id);
      const dist = endTarget ? Math.hypot(endTarget.x - endHero.x, endTarget.z - endHero.z) : 99;
      return { found: true, attacked: sawAttack, moved: endHero.x < startX - 0.5, moveName, dist };
    });
    expect(aaRes.found).toBe(true);
    expect(aaRes.moved).toBe(true);
    expect(aaRes.attacked, `moveName=${aaRes.moveName} dist=${aaRes.dist.toFixed(2)}`).toBe(true);

    // 4b. Pressing `A` in MOBA mode immediately auto-attacks the nearest hostile target (zero extra clicks!)
    await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('z_archer', { allyCount: 0, rivalCount: 1, difficulty: 'easy' });
      api.setManualStep(true);
      api.stepLiveInputTicks(2);
      const tel = api.getTelemetry();
      const hero = tel.hero!;
      const foe = tel.actors.find(
        (a) => a.id !== hero.id && a.active && !a.ko && a.team !== hero.team
      )!;
      api.teleportHero(foe.x + 5.0, foe.z);
      api.stepLiveInputTicks(2);
    });
    await page.keyboard.press('KeyA');
    const aKeyMove = await page.evaluate(() => {
      const api = window.__riftide!;
      for (let i = 0; i < 15; i++) {
        api.stepLiveInputTicks(1);
        const h = api.getTelemetry().hero!;
        if (h.moveName && h.moveName !== 'idle') return h.moveName;
      }
      return 'idle';
    });
    expect(aKeyMove).not.toBe('idle');

    // 4c. Right-clicking on/near a chest in MOBA mode moves cleanly and NEVER opens the chest drawer (F is dedicated)
    await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.setManualStep(true);
      api.teleportHero(-1.0, 0.0);
      api.stepLiveInputTicks(2);
      // Right-click straight onto center area / chest spot
      api.mobaRightClick(1.0, 0.0, false);
      api.stepLiveInputTicks(20);
      api.renderNow();
    });
    await expect(page.locator('#loot-drawer.open')).toHaveCount(0);

    // 5. Toggle live to Classic WASD via top-right HUD button at 1280x720 (verify zero overlap)
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.click('#ctrl-scheme-btn');
    await page.evaluate(() => window.__riftide!.renderNow());
    expect(await page.evaluate(() => window.__riftide!.getControlScheme())).toBe('wasd');
    await expect(page.locator('#ctrl-scheme-btn')).toHaveText('WASD');
    const skillKeysWasd = await page.locator('.hud-kit .rc-key').allTextContents();
    expect(skillKeysWasd).toEqual(['LMB', 'RMB', 'Shift', 'Q', 'E', 'R']);

    // Verify WASD movement works in WASD mode (teleport to open center Mid Lane first)
    const beforeWasdX = await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.setManualStep(true);
      api.teleportHero(-4.0, 4.0);
      api.stepLiveInputTicks(4);
      return api.getTelemetry().hero!.x;
    });
    await page.keyboard.down('KeyD');
    await page.evaluate(() => window.__riftide!.stepLiveInputTicks(20));
    await page.keyboard.up('KeyD');
    const afterWasdX = await page.evaluate(() => window.__riftide!.getTelemetry().hero!.x);
    expect(afterWasdX).toBeGreaterThan(beforeWasdX + 0.5);

    // Verify zero overlap between the bottom-centre kit/belt group and #tactical-minimap at 1280x720
    const boxes = await page.evaluate(() => {
      const sb = document.querySelector('.hud-bc')!.getBoundingClientRect();
      const mm = document.querySelector('#tactical-minimap')!.getBoundingClientRect();
      return { sbRight: sb.right, mmLeft: mm.left, sbLeft: sb.left };
    });
    expect(boxes.sbLeft).toBeGreaterThan(0);
    expect(boxes.sbRight).toBeLessThan(boxes.mmLeft);

    await page.screenshot({ path: path.join(SHOT_DIR, 'moba-02-wasd-toggle-1280.png') });
    expect(tracker.errors).toEqual([]);
  });
});
