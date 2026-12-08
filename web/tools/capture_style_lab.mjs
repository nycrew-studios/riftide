/**
 * Headless Playwright capture & real performance measurement harness for Style Lab v2.0.
 *
 * Captures:
 *  - 6 controlled comparison screenshots: <profile>__<lighting>__desktop.png (1920x1080)
 *  - Primary candidate mobile tier screenshots: deaths_door__<lighting>__mobile.png (390x844 emulated)
 *  - Gameplay-scale framing view: gameplay_scale__deaths_door__bright.png & __dark.png
 *  - Neutral asset studio contact sheet: neutral_asset_contact_sheet.png
 *  - Procedural vs AI boulder side-by-side: ai_vs_procedural_boulder.png
 *  - Live biome palette swap proof (zero mesh regen): palette_swap__autumn__bright.png
 *  - Real renderer.info + frame-time benchmarks (desktop 1920x1080 & mobile 390x844, normal + 20-actor stress)
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const RUN_DIR = path.resolve(
  process.cwd(),
  '../asset_pipeline/runs/20261208_v2_run01'
);
const SHOTS_DIR = path.join(RUN_DIR, 'screenshots');
fs.mkdirSync(SHOTS_DIR, { recursive: true });

const BASE_URL = process.env.STYLE_LAB_URL || 'http://127.0.0.1:4193/style-lab.html';

async function launchBrowser() {
  const execPath = fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined;
  // Prefer hardware EGL GPU first for real RTX 4080 measurements; fall back to SwiftShader cleanly
  const attempts = [
    {
      label: 'chromium-angle-egl-gpu',
      args: ['--use-gl=angle', '--use-angle=gl-egl', '--enable-webgl', '--ignore-gpu-blocklist'],
    },
    {
      label: 'chromium-angle-swiftshader-cpu',
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
  ];
  for (const att of attempts) {
    try {
      const browser = await chromium.launch({
        headless: true,
        executablePath: execPath,
        args: att.args,
      });
      const testCtx = await browser.newContext({ viewport: { width: 320, height: 240 } });
      const p = await testCtx.newPage();
      const glInfo = await p.evaluate(() => {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl2') || c.getContext('webgl');
        if (!gl) return null;
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        return {
          vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
          renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        };
      });
      await testCtx.close();
      if (glInfo) {
        console.log(`LAUNCHED ${att.label}: ${glInfo.vendor} / ${glInfo.renderer}`);
        return { browser, backend: att.label, glInfo };
      }
      await browser.close();
    } catch (e) {
      console.warn(`Attempt ${att.label} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  throw new Error('Could not launch Chromium with WebGL2');
}

async function main() {
  const { browser, backend, glInfo } = await launchBrowser();

  const consoleErrors = [];
  const pageErrors = [];
  const results = {
    timestamp_utc: new Date().toISOString(),
    url: BASE_URL,
    browser_backend: backend,
    webgl_vendor: glInfo.vendor,
    webgl_renderer: glInfo.renderer,
    environment_note:
      'Headless /usr/bin/chromium via Playwright on local Linux RTX 4080 desktop; mobile 390x844 is browser viewport/DPR emulation (NOT physical phone thermal testing).',
    screenshots: [],
    telemetry_by_shot: {},
    benchmarks: {},
    console_errors: consoleErrors,
    page_errors: pageErrors,
  };

  try {
    // 1. Desktop 1920x1080 context
    const desktopCtx = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
    });
    const page = await desktopCtx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(`${BASE_URL}?hud=0`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__styleLab?.ready), { timeout: 30000 });

    const capture = async (filename, cfg) => {
      await page.evaluate((c) => {
        window.__styleLab.setConfig({ hudVisible: false, stressActors: false, palette: 'cave_camp_v2', tier: 'desktop', view: 'room', ...c });
        window.__styleLab.renderFrames(3);
      }, cfg);
      const outPath = path.join(SHOTS_DIR, filename);
      await page.screenshot({ path: outPath });
      const telem = await page.evaluate(() => window.__styleLab.getTelemetry());
      results.screenshots.push(filename);
      results.telemetry_by_shot[filename] = telem;
      console.log(`CAPTURED ${filename} | calls=${telem.drawCalls} tris=${telem.triangles}`);
    };

    // Six controlled visual comparison shots (3 profiles x 2 lighting scenarios, identical geometry & lights)
    for (const lighting of ['bright', 'dark']) {
      for (const profile of ['pbr_baseline', 'deaths_door', 'hades_accent']) {
        await capture(`${profile}__${lighting}__desktop.png`, {
          profile,
          lighting,
          tier: 'desktop',
          view: 'room',
        });
      }
    }

    // Gameplay-scale views (Death's Door primary candidate)
    await capture('gameplay_scale__deaths_door__bright.png', {
      profile: 'deaths_door',
      lighting: 'bright',
      view: 'gameplay',
    });
    await capture('gameplay_scale__deaths_door__dark.png', {
      profile: 'deaths_door',
      lighting: 'dark',
      view: 'gameplay',
    });

    // Neutral studio asset contact sheet
    await capture('neutral_asset_contact_sheet.png', {
      profile: 'pbr_baseline',
      lighting: 'bright',
      view: 'studio',
    });

    // Procedural vs AI boulder side-by-side under Death's Door shared stone_moss material
    await capture('ai_vs_procedural_boulder.png', {
      profile: 'deaths_door',
      lighting: 'bright',
      view: 'ai_compare',
    });

    // Live biome palette swap proof (zero mesh regen!)
    await capture('palette_swap__autumn__bright.png', {
      profile: 'deaths_door',
      lighting: 'bright',
      palette: 'autumn_courtyard_v2',
      view: 'room',
    });

    // 20-actor stress view capture
    await capture('stress_20_actors__deaths_door__bright.png', {
      profile: 'deaths_door',
      lighting: 'bright',
      stressActors: true,
      view: 'room',
    });

    // Desktop Benchmarks (warmup 90 frames, sample 360 frames on primary candidate + baseline + 20-actor stress)
    for (const [label, cfg] of [
      ['desktop_deaths_door_bright', { profile: 'deaths_door', lighting: 'bright', tier: 'desktop', stressActors: false, view: 'room' }],
      ['desktop_deaths_door_20actors', { profile: 'deaths_door', lighting: 'bright', tier: 'desktop', stressActors: true, view: 'room' }],
      ['desktop_pbr_baseline_bright', { profile: 'pbr_baseline', lighting: 'bright', tier: 'desktop', stressActors: false, view: 'room' }],
      ['desktop_hades_accent_dark', { profile: 'hades_accent', lighting: 'dark', tier: 'desktop', stressActors: false, view: 'room' }],
    ]) {
      await page.evaluate((c) => window.__styleLab.setConfig({ hudVisible: false, palette: 'cave_camp_v2', ...c }), cfg);
      const perf = await page.evaluate(() => window.__styleLab.measurePerformance(60, 240));
      results.benchmarks[label] = perf;
      console.log(`BENCH ${label}: median=${perf.medianMs}ms p95=${perf.p95Ms}ms fps=${perf.fpsFromMedian} calls=${perf.telemetry.drawCalls} tris=${perf.telemetry.triangles}`);
    }

    await desktopCtx.close();

    // 2. Mobile emulated context (390x844 CSS px, DPR 1.25 capped in tier='mobile')
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
    });
    const mPage = await mobileCtx.newPage();
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[mobile] ${msg.text()}`);
    });
    mPage.on('pageerror', (err) => pageErrors.push(`[mobile] ${String(err)}`));

    await mPage.goto(`${BASE_URL}?tier=mobile&hud=0`, { waitUntil: 'networkidle' });
    await mPage.waitForFunction(() => Boolean(window.__styleLab?.ready), { timeout: 30000 });

    for (const lighting of ['bright', 'dark']) {
      const fn = `deaths_door__${lighting}__mobile.png`;
      await mPage.evaluate((l) => {
        window.__styleLab.setConfig({
          profile: 'deaths_door',
          lighting: l,
          tier: 'mobile',
          palette: 'cave_camp_v2',
          view: 'gameplay',
          stressActors: false,
          hudVisible: false,
        });
        window.__styleLab.renderFrames(3);
      }, lighting);
      await mPage.screenshot({ path: path.join(SHOTS_DIR, fn) });
      const telem = await mPage.evaluate(() => window.__styleLab.getTelemetry());
      results.screenshots.push(fn);
      results.telemetry_by_shot[fn] = telem;
      console.log(`CAPTURED ${fn} | calls=${telem.drawCalls} tris=${telem.triangles}`);
    }

    // Mobile emulated benchmark (20-actor stress)
    await mPage.evaluate(() =>
      window.__styleLab.setConfig({
        profile: 'deaths_door',
        lighting: 'bright',
        tier: 'mobile',
        palette: 'cave_camp_v2',
        view: 'gameplay',
        stressActors: true,
        hudVisible: false,
      })
    );
    const mPerf = await mPage.evaluate(() => window.__styleLab.measurePerformance(60, 240));
    results.benchmarks.mobile_emulated_deaths_door_20actors = mPerf;
    console.log(
      `BENCH mobile_emulated_deaths_door_20actors: median=${mPerf.medianMs}ms p95=${mPerf.p95Ms}ms calls=${mPerf.telemetry.drawCalls} tris=${mPerf.telemetry.triangles}`
    );

    await mobileCtx.close();
  } finally {
    await browser.close();
  }

  const outJson = path.join(RUN_DIR, 'benchmark_results.json');
  fs.writeFileSync(outJson, JSON.stringify(results, null, 2) + '\n', 'utf-8');
  console.log(`WROTE ${outJson} | console_errors=${consoleErrors.length} page_errors=${pageErrors.length}`);
  if (pageErrors.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
