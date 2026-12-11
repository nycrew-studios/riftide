// Feel harness browser specs (docs/testing/feel-harness.md): tests/feel/*.feel.ts against a production build
// served by vite preview, with the feel trace on (?trace=1). Kept apart from playwright.config.ts so the shared
// 3-viewport visual suite is untouched; web/tools/test_impact.ts runs these only when their graph changes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.FEEL_PORT || 4174);

/** PLAYWRIGHT_CHROMIUM, else the system chromium, else the newest ~/.cache/ms-playwright chromium, else bundled. */
function chromium(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM) return process.env.PLAYWRIGHT_CHROMIUM;
  if (process.platform === 'linux' && fs.existsSync('/usr/bin/chromium')) return '/usr/bin/chromium';
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (process.platform === 'linux' && fs.existsSync(cache)) {
    const dirs = fs.readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const d of dirs) {
      const exe = path.join(cache, d, 'chrome-linux64', 'chrome');
      if (fs.existsSync(exe)) return exe;
    }
  }
  return undefined;
}

const executablePath = chromium();

export default defineConfig({
  testDir: './tests/feel',
  testMatch: ['*.feel.ts'],
  timeout: 180_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    headless: true,
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
  },
  webServer: {
    command: `npx vite preview --port ${PORT} --host 127.0.0.1 --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
