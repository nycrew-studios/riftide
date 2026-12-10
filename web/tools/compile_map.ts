import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MapSource } from '../src/world/mapTypes';
import { compileMap, type ArenaJson } from '../src/world/mapCompiler';

export { compileMap, type ArenaJson };
export type {
  ArenaPillarJson,
  ArenaRoomJson,
  ArenaSpawnJson,
  ArenaWallJson,
} from '../src/world/mapCompiler';

function runCli(): void {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const webRoot = path.resolve(thisDir, '..');
  const mapsDir = path.join(webRoot, 'maps');
  const outDir = path.join(webRoot, 'public', 'maps');
  fs.mkdirSync(outDir, { recursive: true });

  const mapFiles = fs
    .readdirSync(mapsDir)
    .filter((f) => f.endsWith('.map.json'))
    .sort();

  for (const file of mapFiles) {
    const mapPath = path.join(mapsDir, file);
    const raw = fs.readFileSync(mapPath, 'utf8');
    const source = JSON.parse(raw) as MapSource;
    const { arena, visual } = compileMap(source);

    const arenaPath = path.join(outDir, `${source.name}.arena.json`);
    const visualPath = path.join(outDir, `${source.name}.visual.json`);

    fs.writeFileSync(arenaPath, `${JSON.stringify(arena, null, 2)}\n`, 'utf8');
    fs.writeFileSync(visualPath, `${JSON.stringify(visual, null, 2)}\n`, 'utf8');

    const width = visual.bounds.maxX - visual.bounds.minX;
    const depth = visual.bounds.maxZ - visual.bounds.minZ;
    const macroTag = visual.metadata
      ? ` [${visual.metadata.tier}, pois=${visual.pois?.length ?? 0}, soloStarts=${visual.soloStarts?.length ?? 0}, botFill=${visual.metadata.allowBotFill}]`
      : '';
    console.log(
      `[compile_map] Compiled "${source.name}" (${width.toFixed(1)}m x ${depth.toFixed(1)}m)${macroTag}: ` +
        `${visual.rooms.length} rooms, ${visual.doorways.length} doorways, ` +
        `${visual.wallSegments.length} wall segments, ${visual.pillars.length} pillars, ` +
        `${visual.floorTiles.length} floor tiles, ${visual.chests.length} chests, ` +
        `${visual.seams.length} seams, ${visual.spawns.length} spawns.`
    );
    console.log(`[compile_map] -> ${arenaPath}`);
    console.log(`[compile_map] -> ${visualPath}`);
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runCli();
}
