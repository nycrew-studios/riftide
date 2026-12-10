import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WEB_ROOT = process.cwd();
const OUT_DIR = path.join(WEB_ROOT, 'qa-screenshots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const PORT = 4189;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function startPreviewServer() {
  const proc = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'], {
    cwd: WEB_ROOT,
    shell: true,
    stdio: 'pipe',
  });
  return proc;
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not start on ${url}`);
}

async function waitForRiftide(page) {
  await page.waitForFunction(() => Boolean(window.__riftide), { timeout: 25000 });
  await page.waitForTimeout(800);
}

async function main() {
  const server = startPreviewServer();
  const errors = [];
  let browser;
  try {
    await waitForServer(BASE_URL);
    browser = await chromium.launch({
      headless: true,
      executablePath:
        'C:\\Users\\Hiran\\AppData\\Local\\ms-playwright\\chromium_headless_shell-1248\\chrome-headless-shell-win64\\chrome-headless-shell.exe',
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
      ],
    });

    // 1 & 2: Picker UI + Final Boss Veigar Mage in-game (1280x720)
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`pageerror[veigar]: ${e.message}`));
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`console.error[veigar]: ${msg.text()}`);
      });

      await page.goto(`${BASE_URL}/?map=citadel_grounds_2&models=league`, { waitUntil: 'networkidle' });
      await waitForRiftide(page);
      await page.screenshot({ path: path.join(OUT_DIR, '01_picker_veigar_citadel2.png') });

      // Select Mage (Final Boss Veigar)
      await page.click('button.class-card[data-class-id="wizard"]');
      await page.waitForTimeout(1400);
      // Cast Q (Starfall -> Veigar Spell2) and move slightly north into Grand Hall
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(650);
      await page.keyboard.up('KeyW');
      await page.keyboard.press('KeyR');
      await page.waitForTimeout(260);
      await page.screenshot({ path: path.join(OUT_DIR, '02_veigar_mage_combat.png') });
      await ctx.close();
    }

    // 3: Citadel Grounds 2 full 1920x1080 dungeon maze + Fog of War + ComfyUI stone & rune mandala
    {
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`pageerror[citadel2]: ${e.message}`));
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`console.error[citadel2]: ${msg.text()}`);
      });

      await page.goto(`${BASE_URL}/?map=citadel_grounds_2&models=base`, { waitUntil: 'networkidle' });
      await waitForRiftide(page);
      await page.click('button.class-card[data-class-id="player"]');
      await page.waitForTimeout(1200);
      // Walk north into South Central Passage -> Grand Contested Hall (shows Fog of War carving through maze doorways!)
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(3400);
      await page.keyboard.up('KeyW');
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(OUT_DIR, '03_citadel2_maze_fow.png') });

      // 4: Base Knight mid-Whirlwind (R) with dual blazing ComfyUI slash_flame VFX + bespoke Base_Knight_Whirlwind anim
      await page.keyboard.press('KeyR');
      await page.waitForTimeout(180);
      await page.screenshot({ path: path.join(OUT_DIR, '04_base_knight_vfx_anim.png') });
      await ctx.close();
    }

    // 5: Base Mage mid-Sanctuary Nova (R) with ComfyUI arcane_rune + impact_nova VFX + Base_Mage_SanctuaryNova anim
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`pageerror[base_mage]: ${e.message}`));
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`console.error[base_mage]: ${msg.text()}`);
      });

      await page.goto(`${BASE_URL}/?map=citadel_grounds_2&models=base`, { waitUntil: 'networkidle' });
      await waitForRiftide(page);
      await page.click('button.class-card[data-class-id="wizard"]');
      await page.waitForTimeout(1400);
      await page.keyboard.press('KeyR');
      await page.waitForTimeout(240);
      await page.screenshot({ path: path.join(OUT_DIR, '05_base_mage_vfx_anim.png') });
      await ctx.close();
    }

    // 6: Mobile landscape 844x390 (?touch=1) — Base Ranger in Citadel Grounds 2 with Nature Barrage / Wind Leap VFX
    {
      const ctx = await browser.newContext({ viewport: { width: 844, height: 390 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`pageerror[mobile]: ${e.message}`));
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`console.error[mobile]: ${msg.text()}`);
      });

      await page.goto(`${BASE_URL}/?map=citadel_grounds_2&models=base&touch=1`, { waitUntil: 'networkidle' });
      await waitForRiftide(page);
      await page.click('button.class-card[data-class-id="z_archer"]');
      await page.waitForTimeout(1400);
      await page.keyboard.press('KeyR');
      await page.waitForTimeout(220);
      await page.screenshot({ path: path.join(OUT_DIR, '06_base_ranger_mobile_citadel2.png') });
      await ctx.close();
    }

    console.log('[QA] Captured 6 screenshots to', OUT_DIR);
    if (errors.length > 0) {
      console.error('[QA] Console/page errors detected:\n' + errors.join('\n'));
      process.exitCode = 1;
    } else {
      console.log('[QA] ZERO console or page errors across all 6 views!');
    }
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
