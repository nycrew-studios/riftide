import './hollowSceneryChecks';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildBotSpawns } from '../src/sim/botRoster';
import { getArtTheme } from '../src/world/artTheme';
import { resolveAtmosphere } from '../src/world/atmosphere';
import { createCutawayUniforms } from '../src/world/cutaway';
import { buildHollowGrid, classifyWallRuns } from '../src/world/hollow/hollowGrid';
import { HOLLOW_ATMOSPHERE } from '../src/world/hollow/hollowPalette';
import { buildStandingField, createShoreMask } from '../src/world/hollow/hollowShore';
import { buildHollowWorld } from '../src/world/hollow/hollowWorld';
import type { CompiledVisualManifest } from '../src/world/mapTypes';

const WEB_ROOT = path.resolve(__dirname, '..');
const load = (name: string): CompiledVisualManifest =>
  JSON.parse(fs.readFileSync(path.join(WEB_ROOT, 'public', 'maps', `${name}.visual.json`), 'utf8'));

const parish = load('citadel_grounds_2');

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/** Reads a baked distance field back in metres. */
function fieldAt(f: ReturnType<typeof buildStandingField>, x: number, z: number): number {
  const ix = Math.floor((x - f.originX) / f.cell);
  const iz = Math.floor((z - f.originZ) / f.cell);
  return (f.data[iz * f.width + ix] / 255) * f.maxDist;
}

describe('The Drowned Parish: map', () => {
  it('asks for the hollow kit and seats five squads on five separate landings', () => {
    expect(parish.visualKit).toBe('hollow');
    const squads = parish.squadLandings ?? [];
    expect(squads).toHaveLength(5);
    expect(new Set(squads.map((s) => s.roomId)).size).toBe(5);
    for (const s of squads) {
      expect(s.seats.length).toBeGreaterThanOrEqual(3);
      const room = parish.rooms.find((r) => r.id === s.roomId)!;
      expect(room.tag).toBe('camp');
      for (const seat of s.seats) {
        expect(seat.x).toBeGreaterThan(room.minX);
        expect(seat.x).toBeLessThan(room.maxX);
        expect(seat.z).toBeGreaterThan(room.minZ);
        expect(seat.z).toBeLessThan(room.maxZ);
      }
    }
    // The hero starts on the first landing's first seat.
    expect(parish.playerStart.x).toBeCloseTo(squads[0].seats[0].x, 5);
    expect(parish.playerStart.z).toBeCloseTo(squads[0].seats[0].z, 5);
  });

  it('keeps the landings far apart and no monster on any of them', () => {
    const squads = parish.squadLandings ?? [];
    for (let i = 0; i < squads.length; i++) {
      for (let j = i + 1; j < squads.length; j++) {
        const d = Math.hypot(squads[i].seats[0].x - squads[j].seats[0].x, squads[i].seats[0].z - squads[j].seats[0].z);
        expect(d).toBeGreaterThan(60);
      }
    }
    const camps = new Set(squads.map((s) => s.roomId));
    for (const sp of parish.spawns) {
      const room = parish.rooms.find((r) => sp.x >= r.minX && sp.x <= r.maxX && sp.z >= r.minZ && sp.z <= r.maxZ);
      expect(room).toBeDefined();
      expect(camps.has(room!.id)).toBe(false);
    }
    expect(parish.spawns.length).toBeGreaterThanOrEqual(40);
  });
});

describe('The Drowned Parish: five squads of three', () => {
  const specs = buildBotSpawns(parish, { allyCount: 2, rivalCount: 12, difficulty: 'normal' }, 1337);

  it('fills fourteen bot seats: two squadmates and four rival squads of three', () => {
    expect(specs).toHaveLength(14);
    const byTeam = new Map<number, number>();
    for (const s of specs) byTeam.set(s.team, (byTeam.get(s.team) ?? 0) + 1);
    expect([...byTeam.entries()].sort((a, b) => a[0] - b[0])).toEqual([[1, 2], [2, 3], [3, 3], [4, 3], [5, 3]]);
  });

  it('puts every squad on its own landing, nobody on the hero or on each other', () => {
    const squads = parish.squadLandings!;
    const roomOf = (x: number, z: number) =>
      parish.rooms.find((r) => x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ)?.id;
    for (const s of specs) {
      expect(roomOf(s.x, s.z)).toBe(squads[s.team - 1].roomId);
    }
    const everyone = [{ x: parish.playerStart.x, z: parish.playerStart.z }, ...specs];
    for (let i = 0; i < everyone.length; i++) {
      for (let j = i + 1; j < everyone.length; j++) {
        expect(Math.hypot(everyone[i].x - everyone[j].x, everyone[i].z - everyone[j].z)).toBeGreaterThan(1.2);
      }
    }
  });

  it('is the same plan every time, and sizes rival squads to the hero squad', () => {
    expect(buildBotSpawns(parish, { allyCount: 2, rivalCount: 12, difficulty: 'normal' }, 1337)).toEqual(specs);
    const solo = buildBotSpawns(parish, { allyCount: 0, rivalCount: 4, difficulty: 'normal' }, 1337);
    expect(solo.map((s) => s.team)).toEqual([2, 3, 4, 5]);
    // More rivals than the landings hold are left out rather than stacked.
    const over = buildBotSpawns(parish, { allyCount: 0, rivalCount: 12, difficulty: 'normal' }, 1337);
    expect(over).toHaveLength(4);
  });

  it('leaves maps without authored landings on the old planner', () => {
    const old = load('citadel_grounds');
    expect(old.squadLandings).toBeUndefined();
    // Issue #66: the rival squad takes the selected size (Duo here: 1 squadmate + the hero), so 2 rivals share team 2.
    const plan = buildBotSpawns(old, { allyCount: 1, rivalCount: 2, difficulty: 'normal' }, 1337);
    expect(plan.map((s) => s.team)).toEqual([1, 2, 2]);
  });
});

describe('Hollow kit: walls', () => {
  const grid = buildHollowGrid(parish);
  const runs = classifyWallRuns(parish, grid);

  it('draws every metre of collision wall exactly once', () => {
    const wallLen = parish.wallSegments.reduce((n, w) => n + Math.hypot(w.bx - w.ax, w.bz - w.az), 0);
    const runLen = runs.reduce((n, r) => n + Math.hypot(r.bx - r.ax, r.bz - r.az), 0);
    expect(runLen).toBeCloseTo(wallLen, 3);
  });

  it('never stands a tall wall between the camera and a room', () => {
    // The camera looks north: a wall that runs east-west with its room to the north is in front of that room.
    for (const r of runs) {
      if (r.horizontal && !r.roomOnPositiveSide) expect(r.style).not.toBe('tall');
    }
    expect(runs.some((r) => r.style === 'tall')).toBe(true);
    expect(runs.some((r) => r.style === 'fence')).toBe(true);
    expect(runs.some((r) => r.style === 'rail')).toBe(true);
    expect(runs.some((r) => r.style === 'parapet')).toBe(true);
  });
});

describe('Hollow kit: baked fields', () => {
  it('measures the floor from the walls and props standing on it', () => {
    const field = buildStandingField(parish);
    const w = parish.wallSegments[0];
    expect(fieldAt(field, (w.ax + w.bx) / 2, (w.az + w.bz) / 2)).toBe(0);
    const p = parish.pillars[0];
    expect(fieldAt(field, p.x, p.z)).toBe(0);
    // The hero's seat is in the open.
    expect(fieldAt(field, parish.playerStart.x, parish.playerStart.z)).toBeGreaterThan(2);
  });

  it('knows land from lake, and leaves timber bridges over the water', () => {
    const grid = buildHollowGrid(parish);
    const shore = createShoreMask(grid).build();
    const at = (x: number, z: number) => fieldAt(shore, x, z);
    expect(at(parish.playerStart.x, parish.playerStart.z)).toBe(0);
    const bridge = parish.rooms.find((r) => r.tag === 'bridge')!;
    expect(at((bridge.minX + bridge.maxX) / 2, (bridge.minZ + bridge.maxZ) / 2)).toBeGreaterThan(0.5);
    expect(at(parish.bounds.minX - 30, parish.bounds.minZ - 30)).toBe(shore.maxDist);
  });
});

describe('Hollow kit: world', () => {
  const theme = getArtTheme('deaths_door');
  const world = buildHollowWorld(parish, createCutawayUniforms(), theme);

  it('builds the whole map in a handful of draw calls', () => {
    expect(world.getDrawCallCount()).toBeLessThanOrEqual(14);
    expect(world.getTriangleCount()).toBeGreaterThan(50_000);
    expect(world.getTriangleCount()).toBeLessThan(400_000);
    for (const name of ['hollow_floor', 'hollow_solid', 'hollow_foliage', 'hollow_glow', 'hollow_water']) {
      expect(world.group.getObjectByName(name), name).toBeDefined();
    }
  });

  it('is the same world every time it is built', () => {
    const again = buildHollowWorld(parish, createCutawayUniforms(), theme);
    const a = (world.group.getObjectByName('hollow_solid') as THREE.Mesh).geometry.getAttribute('position');
    const b = (again.group.getObjectByName('hollow_solid') as THREE.Mesh).geometry.getAttribute('position');
    expect(b.count).toBe(a.count);
    expect(Array.from(b.array.slice(0, 3000))).toEqual(Array.from(a.array.slice(0, 3000)));
    again.dispose();
  });

  it('covers every floor tile and leaves the bridges to their planks', () => {
    const floor = (world.group.getObjectByName('hollow_floor') as THREE.Mesh).geometry;
    const bridges = new Set(parish.rooms.filter((r) => r.tag === 'bridge').map((r) => r.id));
    const stone = parish.floorTiles.filter((t) => !bridges.has(t.roomId)).length;
    expect(floor.getAttribute('position').count).toBe(stone * 6);
    floor.computeBoundingBox();
    expect(floor.boundingBox!.min.y).toBe(0);
    expect(floor.boundingBox!.max.y).toBe(0);
  });

  it('keeps the painting aligned across grid seams and the bronze work in landings and the great court', () => {
    const floor = (world.group.getObjectByName('hollow_floor') as THREE.Mesh).geometry;
    const pos = floor.getAttribute('position');
    const uv = floor.getAttribute('uv');
    const inlay = floor.getAttribute('inlay');
    expect(uv.count).toBe(pos.count);
    expect(inlay.count).toBe(pos.count);
    let error = 0;
    const camps = new Set<string>();
    const courts = new Set<string>();
    for (let i = 0; i < pos.count; i++) {
      error = Math.max(error, Math.abs(uv.getX(i) * 9.6 - pos.getX(i)), Math.abs(uv.getY(i) * 9.6 + pos.getZ(i)));
      const key = [inlay.getX(i), inlay.getY(i)].join(',');
      if (inlay.getZ(i) > 0) camps.add(key);
      if (inlay.getZ(i) < 0) courts.add(key);
    }
    expect(error).toBeLessThan(0.00001);
    expect(camps.size).toBe(5);
    expect([...courts]).toEqual(['0,0']);
  });

  it('keeps the banded chest lid on the original hinge when it opens', () => {
    const lids = world.group.getObjectByName('dungeon_chest_lids') as THREE.InstancedMesh;
    expect(lids.geometry.getAttribute('color').count).toBe(lids.geometry.getAttribute('position').count);
    const closed = new THREE.Matrix4(), open = new THREE.Matrix4();
    lids.getMatrixAt(0, closed);
    world.update(0.1, 1, [], [{ index: 0, opened: true }]);
    lids.getMatrixAt(0, open);
    expect(open.equals(closed)).toBe(false);
    const origin = new THREE.Vector3();
    expect(origin.clone().applyMatrix4(open)).toEqual(origin.clone().applyMatrix4(closed));
    const lip = new THREE.Vector3(0, 0, 0.6);
    expect(lip.clone().applyMatrix4(open).y).toBeGreaterThan(lip.clone().applyMatrix4(closed).y);
  });

  it('stands nothing solid where an actor can walk', () => {
    // Anything in the solid mesh that rises above shin height inside a room must be a wall, something
    // at a wall's foot, or a prop on its own collider. Vertices are tested, which is enough for
    // geometry built from blocks a metre or two across.
    const pos = (world.group.getObjectByName('hollow_solid') as THREE.Mesh).geometry.getAttribute('position');
    const offenders: string[] = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      if (y < 0.3) continue;
      const inRoom = parish.rooms.some((r) => x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ);
      if (!inRoom) continue;
      const nearWall = parish.wallSegments.some((w) => distToSegment(x, z, w.ax, w.az, w.bx, w.bz) <= 1.3);
      if (nearWall) continue;
      const onProp = parish.pillars.some((p) => Math.hypot(x - p.x, z - p.z) <= p.radius + 0.6);
      if (onProp) continue;
      offenders.push(`(${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)})`);
      if (offenders.length >= 5) break;
    }
    expect(offenders).toEqual([]);
  });
});

describe('Map atmosphere', () => {
  it('gives the hollow kit its own daylight whatever the art theme', () => {
    for (const style of ['chiaroscuro', 'vaultbreakers', 'deaths_door'] as const) {
      expect(resolveAtmosphere(parish, getArtTheme(style))).toBe(HOLLOW_ATMOSPHERE);
    }
    expect(HOLLOW_ATMOSPHERE.torchFog).toBe(false);
    expect(HOLLOW_ATMOSPHERE.heroLightScale).toBeLessThan(0.5);
    expect(HOLLOW_ATMOSPHERE.sightRadius).toBeGreaterThan(HOLLOW_ATMOSPHERE.sightInner);
  });

  it('leaves every other map in its theme light, with the old sight and grade', () => {
    const theme = getArtTheme('chiaroscuro');
    const air = resolveAtmosphere(load('citadel_grounds'), theme);
    expect(air.background).toBe(theme.background);
    expect(air.fogNear).toBe(theme.fogNear);
    expect(air.hemiIntensity).toBe(theme.hemiIntensity);
    expect(air.exposure).toBe(theme.exposure);
    expect(air.torchFog).toBe(theme.defaultTorchFog);
    expect(air.heroLightScale).toBe(1);
    expect([air.sightInner, air.sightRadius]).toEqual([12.5, 16.5]);
    expect([air.bloomThreshold, air.bloomStrength, air.vignette]).toEqual([0.88, 0.36, 0.24]);
  });
});
