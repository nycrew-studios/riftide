import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.PLAYWRIGHT_PORT || 4173);
const BASE_URL = `http://127.0.0.1:${PORT}`;

const linuxChromium = '/usr/bin/chromium';
const windowsChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const resolvedExecutablePath =
  process.platform === 'linux' && fs.existsSync(linuxChromium)
    ? linuxChromium
    : process.platform === 'win32' && fs.existsSync(windowsChrome)
      ? windowsChrome
      : undefined;

export default defineConfig({
  testDir: './tests',
  // Vitest owns the other *.spec.ts files; browser suites are visual.spec.ts and *.visual.ts
  testMatch: ['visual.spec.ts', '*.visual.ts'],
  timeout: 60000,
  retries: 0,
  use: {
    baseURL: BASE_URL,
    headless: true,
    launchOptions: {
      ...(resolvedExecutablePath ? { executablePath: resolvedExecutablePath } : {}),
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  webServer: {
    command: `npx vite preview --port ${PORT} --host 127.0.0.1`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI && !process.env.PLAYWRIGHT_PORT,
    timeout: 30000,
  },
});
