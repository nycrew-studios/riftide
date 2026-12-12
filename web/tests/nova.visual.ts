import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { startNova } from './feel/novaScene';
import { waitForRiftide } from './feel/trace';

const shotDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa-screenshots');
fs.mkdirSync(shotDir, { recursive: true });

// Use the same south hall entrances as the crowded doorway captures in raidDensity.visual.ts.
for (const [map, entrance] of [['citadel_grounds', 'd_gate_shall'], ['citadel_grounds_2', 'd_court__gate_s']]) {
  for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390]]) {
    test(`SPEC-0022 AC-11: first Nova frame on ${map} at ${width}x${height}`, async ({ page }) => {
      const source = JSON.parse(fs.readFileSync(path.resolve(shotDir, '../maps', map + '.map.json'), 'utf8'));
      const door = source.doorways.find((d: { id: string }) => d.id === entrance);
      expect(door?.axis).toBe('z');
      const x = (door.gx + door.gw / 2) * source.tileSize;
      const z = (door.gz + door.gd / 2) * source.tileSize;
      await page.setViewportSize({ width, height });
      await page.goto(`/?map=${map}&trace=1&allies=0&rivals=0${width === 844 ? '&touch=1' : ''}`);
      await waitForRiftide(page);
      await startNova(page, x, z, 'self');
      await page.screenshot({ path: path.join(shotDir, `nova-${map}-${width}x${height}.png`) });
    });
  }
}
