import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import type { MapSource } from '../src/world/mapTypes';
import { compileMap } from '../src/world/mapCompiler';
import { checkMapInvariants } from './check_map';

const SAFE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload, null, 2));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Vite dev-server middleware that lets the 2D/3D Map Editor read, save,
 * compile (`*.arena.json` + `*.visual.json`), and validate maps directly
 * against `web/maps/` and `web/public/maps/`.
 */
export function mapEditorApiPlugin(webRoot: string): Plugin {
  const mapsDir = path.join(webRoot, 'maps');
  const outDir = path.join(webRoot, 'public', 'maps');

  return {
    name: 'riftide-map-editor-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? '';
        if (!url.startsWith('/api/maps')) {
          next();
          return;
        }

        const cleanPath = url.split('?')[0];

        try {
          // GET /api/maps -> list all *.map.json files
          if (req.method === 'GET' && (cleanPath === '/api/maps' || cleanPath === '/api/maps/')) {
            fs.mkdirSync(mapsDir, { recursive: true });
            const files = fs
              .readdirSync(mapsDir)
              .filter((f) => f.endsWith('.map.json'))
              .sort();
            const maps = files.map((file) => {
              const name = file.replace(/\.map\.json$/, '');
              try {
                const parsed = JSON.parse(
                  fs.readFileSync(path.join(mapsDir, file), 'utf8')
                ) as MapSource;
                return {
                  name,
                  rooms: parsed.rooms?.length ?? 0,
                  spawns: parsed.spawns?.length ?? 0,
                  biome: parsed.biome ?? 'obsidian_citadel',
                };
              } catch {
                return { name, rooms: 0, spawns: 0, biome: 'obsidian_citadel' };
              }
            });
            sendJson(res, 200, { ok: true, maps });
            return;
          }

          // Match /api/maps/:name
          const match = /^\/api\/maps\/([^/]+)$/.exec(cleanPath);
          if (!match) {
            sendJson(res, 404, { ok: false, error: 'Not found' });
            return;
          }
          const mapName = decodeURIComponent(match[1]);
          if (!SAFE_NAME_RE.test(mapName)) {
            sendJson(res, 400, {
              ok: false,
              error: 'Invalid map name. Use letters, digits, underscores, or hyphens.',
            });
            return;
          }

          const mapPath = path.join(mapsDir, `${mapName}.map.json`);

          if (req.method === 'GET') {
            if (!fs.existsSync(mapPath)) {
              sendJson(res, 404, { ok: false, error: `Map "${mapName}" not found.` });
              return;
            }
            const raw = fs.readFileSync(mapPath, 'utf8');
            sendJson(res, 200, { ok: true, map: JSON.parse(raw) as MapSource });
            return;
          }

          if (req.method === 'POST') {
            const bodyText = await readBody(req);
            const source = JSON.parse(bodyText) as MapSource;
            source.name = mapName;

            fs.mkdirSync(mapsDir, { recursive: true });
            fs.mkdirSync(outDir, { recursive: true });

            // Compile into deterministic combat_core arena.json + Three.js visual.json
            const { arena, visual } = compileMap(source);

            fs.writeFileSync(mapPath, `${JSON.stringify(source, null, 2)}\n`, 'utf8');
            const arenaPath = path.join(outDir, `${mapName}.arena.json`);
            const visualPath = path.join(outDir, `${mapName}.visual.json`);
            fs.writeFileSync(arenaPath, `${JSON.stringify(arena, null, 2)}\n`, 'utf8');
            fs.writeFileSync(visualPath, `${JSON.stringify(visual, null, 2)}\n`, 'utf8');

            const validation = checkMapInvariants(source, arena, visual);

            sendJson(res, 200, {
              ok: true,
              saved: {
                mapPath: `web/maps/${mapName}.map.json`,
                arenaPath: `web/public/maps/${mapName}.arena.json`,
                visualPath: `web/public/maps/${mapName}.visual.json`,
              },
              validation,
              summary: {
                rooms: visual.rooms.length,
                doorways: visual.doorways.length,
                wallSegments: visual.wallSegments.length,
                pillars: visual.pillars.length,
                floorTiles: visual.floorTiles.length,
                chests: visual.chests.length,
                seams: visual.seams.length,
                spawns: visual.spawns.length,
              },
            });
            return;
          }

          sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        } catch (err) {
          sendJson(res, 500, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });
    },
  };
}
