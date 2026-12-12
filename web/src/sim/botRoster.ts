import type { CompiledVisualManifest } from '../world/mapTypes';
import type { BotDifficulty, BotRaidConfig, BotSpawnSpec, PlayerClassId } from './types';

const LAUNCH_CLASSES: PlayerClassId[] = ['player', 'z_archer', 'wizard'];

const BOT_CALLSIGNS = [
  'Vance',
  'Lyra',
  'Kael',
  'Sera',
  'Torin',
  'Nyx',
  'Rook',
  'Orin',
  'Bryn',
  'Cinder',
  'Dax',
  'Mirella',
  'Hale',
  'Isolde',
  'Garrick',
  'Wren',
];

/** The most rival bots a raid takes: four full squads of three. */
export const MAX_RIVAL_BOTS = 12;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pointToSegmentDist(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function isSpotClear(
  x: number,
  z: number,
  manifest: CompiledVisualManifest,
  taken: Array<{ x: number; z: number }>,
  minWallClearance = 1.05,
  minSeparation = 1.35,
  minMonsterSep = 2.0
): boolean {
  // Must lie inside at least one playable room footprint
  let inRoom = false;
  for (const r of manifest.rooms) {
    if (
      x >= r.minX + 0.65 &&
      x <= r.maxX - 0.65 &&
      z >= r.minZ + 0.65 &&
      z <= r.maxZ - 0.65
    ) {
      inRoom = true;
      break;
    }
  }
  if (!inRoom) return false;

  for (const p of taken) {
    if (Math.hypot(x - p.x, z - p.z) < minSeparation) return false;
  }

  for (const pil of manifest.pillars) {
    if (Math.hypot(x - pil.x, z - pil.z) < pil.radius + minWallClearance) return false;
  }

  for (const w of manifest.wallSegments) {
    if (pointToSegmentDist(x, z, w.ax, w.az, w.bx, w.bz) < w.radius + minWallClearance) {
      return false;
    }
  }

  if (minMonsterSep > 0) {
    for (const sp of manifest.spawns) {
      if (sp.kind === 'dummy') continue;
      if (Math.hypot(x - sp.x, z - sp.z) < minMonsterSep) return false;
    }
  }

  return true;
}

function facingYawDeg(fromX: number, fromZ: number, toX: number, toZ: number): number {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  if (dx * dx + dz * dz < 1e-4) return 0;
  return (Math.atan2(dx, -dz) * 180) / Math.PI;
}

function gatherAround(
  anchorX: number,
  anchorZ: number,
  towardX: number,
  towardZ: number,
  manifest: CompiledVisualManifest,
  taken: Array<{ x: number; z: number }>,
  ringStepM = 1.75
): { x: number; z: number; yawDeg: number } | undefined {
  const ringSteps = 8;
  for (const monsterSep of [2.0, 0.0]) {
    for (let lap = 1; lap <= 4; lap++) {
      const r = ringStepM * lap;
      for (let k = 0; k < ringSteps; k++) {
        const ang = (Math.PI * 2 * k) / ringSteps;
        const x = anchorX + Math.cos(ang) * r;
        const z = anchorZ + Math.sin(ang) * r;
        if (isSpotClear(x, z, manifest, taken, 0.95, 1.3, monsterSep)) {
          taken.push({ x, z });
          return { x, z, yawDeg: facingYawDeg(x, z, towardX, towardZ) };
        }
      }
    }
  }
  // A blocked practice seat stays empty. Never put a bot on an unchecked point.
  return undefined;
}

/**
 * On a map that authors its squad landings, every squad starts on its own: the hero's squad on the
 * first landing (the hero has its first seat), each rival squad on one of the others. Rival squads
 * are the size of the hero's, so two squadmates and twelve rivals make five squads of three.
 */
function buildLandingSpawns(
  landings: NonNullable<CompiledVisualManifest['squadLandings']>,
  squadSize: number,
  allyCount: number,
  rivalCount: number,
  difficulty: BotDifficulty,
  rng: () => number
): BotSpawnSpec[] {
  const specs: BotSpawnSpec[] = [];
  let nameIdx = Math.floor(rng() * BOT_CALLSIGNS.length);
  const nextName = () => `[BOT] ${BOT_CALLSIGNS[nameIdx++ % BOT_CALLSIGNS.length]}`;
  const pickClass = (i: number): PlayerClassId =>
    LAUNCH_CLASSES[(Math.floor(rng() * LAUNCH_CLASSES.length) + i) % LAUNCH_CLASSES.length];

  const home = landings[0];
  const allies = Math.min(allyCount, home.seats.length - 1);
  for (let i = 0; i < allies; i++) {
    const seat = home.seats[i + 1];
    specs.push({ kind: pickClass(i), team: 1, level: difficulty, name: nextName(), x: seat.x, z: seat.z, yawDeg: home.yawDeg });
  }

  const squads = Math.min(landings.length - 1, Math.ceil(rivalCount / squadSize));
  let placed = 0;
  for (let s = 0; s < squads; s++) {
    const landing = landings[s + 1];
    const members = Math.min(squadSize, landing.seats.length, rivalCount - placed);
    for (let m = 0; m < members; m++) {
      const seat = landing.seats[m];
      specs.push({
        kind: pickClass(allies + placed),
        team: 2 + s,
        level: difficulty,
        name: nextName(),
        x: seat.x,
        z: seat.z,
        yawDeg: landing.yawDeg,
      });
      placed++;
    }
  }
  return specs;
}

/**
 * Epic 2: Deterministic squad & rival bot spawn planner (ported from combat-mmo raid_bots.gd).
 * - Allied squadmates (team 1) spawn around playerStart alongside the hero.
 * - Rival bot squads (teams 2, 3, ...) spawn in rooms farthest from playerStart, clear of walls/pillars.
 * - A map with authored squad landings places every squad on its own landing instead.
 */
export function buildBotSpawns(
  manifest: CompiledVisualManifest,
  config: BotRaidConfig,
  seed: number
): BotSpawnSpec[] {
  const requestedAllies = Math.max(0, Math.min(3, Math.floor(config.allyCount)));
  const squadSize = config.squadSize ?? requestedAllies + 1;
  const allyCount = Math.min(requestedAllies, squadSize - 1);
  const rivalCount = Math.max(0, Math.min(MAX_RIVAL_BOTS, Math.floor(config.rivalCount)));
  if (allyCount === 0 && rivalCount === 0) {
    return [];
  }

  const rng = mulberry32((seed ^ 0x5f3759df) >>> 0);
  const difficulty: BotDifficulty = config.difficulty;
  if (manifest.squadLandings?.length) {
    return buildLandingSpawns(manifest.squadLandings, squadSize, allyCount, rivalCount, difficulty, rng);
  }
  const start = manifest.playerStart;
  const taken: Array<{ x: number; z: number }> = [{ x: start.x, z: start.z }];

  const specs: BotSpawnSpec[] = [];
  let nameIdx = Math.floor(rng() * BOT_CALLSIGNS.length);
  const nextName = () => `[BOT] ${BOT_CALLSIGNS[nameIdx++ % BOT_CALLSIGNS.length]}`;
  const pickClass = (i: number): PlayerClassId =>
    LAUNCH_CLASSES[(Math.floor(rng() * LAUNCH_CLASSES.length) + i) % LAUNCH_CLASSES.length];

  const authoredSquads = Array.isArray(manifest.squadStarts) ? manifest.squadStarts : [];

  // 1. Allied squadmates (team 1) gathered around playerStart (prefer authored squadStarts[0][1..3])
  const allySeats = authoredSquads[0]?.slice(1) ?? [];
  for (let i = 0; i < allyCount; i++) {
    const authored = allySeats[i];
    const spot =
      authored && isSpotClear(authored.x, authored.z, manifest, taken, 0.9, 1.1, 0)
        ? (() => {
            taken.push({ x: authored.x, z: authored.z });
            return authored;
          })()
        : gatherAround(start.x, start.z, start.x, start.z - 6, manifest, taken, 1.8);
    if (!spot) break;
    specs.push({
      kind: pickClass(i),
      team: 1,
      level: difficulty,
      name: nextName(),
      x: spot.x,
      z: spot.z,
      yawDeg: spot.yawDeg,
    });
  }

  // 2. Match the selected squad size even for a partial last team.
  if (rivalCount > 0) {
    const rivalSquadCount = Math.ceil(rivalCount / squadSize);
    // The local hero stays at playerStart. Reserve nearby solo starts for the hero.
    const soloSeats = squadSize === 1
      ? manifest.soloStarts?.filter(p => Math.hypot(p.x - start.x, p.z - start.z) >= 14)
      : undefined;
    const pools = soloSeats?.length ? soloSeats.map(p => [p]) : authoredSquads.slice(1);

    const seatedSquads = Math.min(pools.length, rivalSquadCount);
    if (seatedSquads > 0) {
      for (let i = 0; i < Math.min(rivalCount, seatedSquads * squadSize); i++) {
        const squadIdx = Math.floor(i / squadSize);
        const seatIdx = i % squadSize;
        const pool = pools[squadIdx];
        if (!pool.length) continue;
        const team = 2 + squadIdx;
        const authored = pool[seatIdx];
        const spot =
          authored && isSpotClear(authored.x, authored.z, manifest, taken, 0.9, 1.0, 0)
            ? (() => {
                taken.push({ x: authored.x, z: authored.z });
                return authored;
              })()
            : gatherAround(pool[0].x, pool[0].z, 0, 0, manifest, taken, 1.6);
        if (!spot) continue;

        specs.push({
          kind: pickClass(allyCount + i),
          team,
          level: difficulty,
          name: nextName(),
          x: spot.x,
          z: spot.z,
          yawDeg: spot.yawDeg,
        });
      }
      if (seatedSquads === rivalSquadCount) return specs;
    }

    // Fallback: sort candidate room anchors farthest from playerStart first
    const roomAnchors = manifest.rooms
      .map((r) => ({
        x: (r.minX + r.maxX) * 0.5,
        z: (r.minZ + r.maxZ) * 0.5,
      }))
      .sort((a, b) => Math.hypot(b.x - start.x, b.z - start.z) - Math.hypot(a.x - start.x, a.z - start.z));

    const squadAnchors: Array<{ x: number; z: number }> = [];
    for (let s = seatedSquads; s < rivalSquadCount; s++) {
      let chosen: { x: number; z: number } | null = null;
      for (const ra of roomAnchors) {
        if (Math.hypot(ra.x - start.x, ra.z - start.z) < 8.0) continue;
        if (isSpotClear(ra.x, ra.z, manifest, taken, 1.0, 4.0, 2.0)) {
          chosen = ra;
          break;
        }
      }
      if (!chosen) {
        const base = roomAnchors[s % Math.max(1, roomAnchors.length)] ?? { x: start.x, z: start.z - 12 };
        const gathered = gatherAround(base.x, base.z, start.x, start.z, manifest, taken, 2.0);
        if (!gathered) break;
        chosen = { x: gathered.x, z: gathered.z };
      } else {
        taken.push(chosen);
      }
      squadAnchors.push(chosen);
    }

    for (let i = seatedSquads * squadSize; i < rivalCount; i++) {
      const squadIdx = Math.floor(i / squadSize);
      const isLeader = i % squadSize === 0;
      const team = 2 + squadIdx;
      const anchor = squadAnchors[squadIdx - seatedSquads];
      if (!anchor) break;
      const spot = isLeader
        ? {
            x: anchor.x,
            z: anchor.z,
            yawDeg: facingYawDeg(anchor.x, anchor.z, start.x, start.z),
          }
        : gatherAround(anchor.x, anchor.z, start.x, start.z, manifest, taken, 1.75);
      if (!spot) continue;

      specs.push({
        kind: pickClass(allyCount + i),
        team,
        level: difficulty,
        name: nextName(),
        x: spot.x,
        z: spot.z,
        yawDeg: spot.yawDeg,
      });
    }
  }

  return specs;
}

export function parseBotConfigFromUrl(search: string): BotRaidConfig | null {
  const params = new URLSearchParams(search);
  const hasAny =
    params.has('allies') || params.has('rivals') || params.has('botLevel') || params.has('bots');
  if (!hasAny) return null;

  const allies = Number(params.get('allies') ?? 0);
  const rivals = Number(params.get('rivals') ?? params.get('bots') ?? 0);
  const rawLvl = (params.get('botLevel') ?? 'normal').toLowerCase();
  const difficulty: BotDifficulty =
    rawLvl === 'easy' || rawLvl === 'hard' ? rawLvl : 'normal';

  return {
    allyCount: Number.isFinite(allies) ? Math.max(0, Math.min(3, Math.floor(allies))) : 0,
    rivalCount: Number.isFinite(rivals) ? Math.max(0, Math.min(MAX_RIVAL_BOTS, Math.floor(rivals))) : 0,
    difficulty,
  };
}
