import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CMD } from '../src/sim/types';
import { createWasmSimBridge } from '../src/sim/wasmBridge';
import { arenaWithStructures, isStructureActor } from '../src/world/mapStructures';
import type { MapStructureInstance } from '../src/world/mapTypes';
import { StructureViews } from '../src/world/structureViews';

const socket: MapStructureInstance = {
  x: 0, y: 0, z: -5.5, yawDeg: 0, scale: 1,
  kind: 'turret_chaos', label: 'Enemy objective', colliderRadius: 4,
};
const manifest = {
  structures: [socket, { ...socket, kind: 'turret_order' as const, label: 'Ally objective', z: 5.5 }],
};
const arenaJson = JSON.stringify({
  schema: 1, gravity_mps2: 9.81,
  player_start: { x: 0, z: 0, yaw_deg: 0 },
  pillars: [
    { x: 0, z: 5.5, radius: 4, blocks_hits: true, max_hp: 120 },
    { x: 11, z: 2, radius: 1, blocks_hits: true },
    { x: 0, z: -5.5, radius: 4, blocks_hits: true, max_hp: 1 },
  ],
});

describe('map structure sockets', () => {
  it('pairs by footprint, independent of pillar order, without changing ordinary maps', () => {
    expect(arenaWithStructures('  {}', {})).toBe('  {}');
    const { pillars } = JSON.parse(arenaWithStructures(arenaJson, manifest));
    expect(pillars).toEqual([
      { ...JSON.parse(arenaJson).pillars[0], team: 1 },
      JSON.parse(arenaJson).pillars[1],
      { ...JSON.parse(arenaJson).pillars[2], team: 2 },
    ]);
    expect(() => arenaWithStructures(arenaJson, { structures: [socket, socket] })).toThrow(/pillar/);
    expect(() => arenaWithStructures('{}', manifest)).toThrow(/pillar/);
  });

  it('shows damage and a defeated base on the existing model and resets for the next raid', () => {
    const views = new StructureViews();
    const parent = new THREE.Group();
    const model = new THREE.Object3D();
    const st = { ...socket, x: 1.324 };
    views.bind(st, model, parent);
    const actor = {
      id: 33, kind: 'structure:4000', x: Math.fround(st.x), z: st.z, active: true,
      ko: false, hp: 50, maxHp: 100,
    };
    views.sync([actor], new Map());
    expect(model.userData.actorId).toBe(33);
    expect(parent.children.every((bar) => bar.visible)).toBe(true);
    views.sync([actor], new Map([[33, false]]));
    expect(parent.children.every((bar) => !bar.visible)).toBe(true);
    views.sync([{ ...actor, ko: true, hp: 0 }], new Map());
    expect(model.scale.y).toBeLessThan(1);
    views.sync([{ ...actor, hp: 100 }], new Map());
    expect(model.scale.y).toBe(1);
    expect(parent.children.every((bar) => !bar.visible)).toBe(true);
    views.dispose();
  });

  it('accepts enemy-only melee and projectile orders at the footprint and preserves solid cover', async () => {
    const sim = await createWasmSimBridge({ nodeMode: true });
    sim.init(readFileSync(resolve(__dirname, '../public/poses-bundle.json'), 'utf8'));
    sim.loadLevel(arenaWithStructures(arenaJson, manifest));
    for (const kind of ['player', 'z_archer', 'wizard'] as const) {
      const hero = sim.startRaid(kind, 123);
      const structures = sim.getActors().filter(isStructureActor);
      expect(structures).toHaveLength(2);
      const enemy = structures.find((a) => a.team === 2)!;
      const ally = structures.find((a) => a.team === 1)!;
      expect(enemy).toMatchObject({ active: true, hp: 1, maxHp: 1, z: -5.5 });
      expect(ally).toMatchObject({ active: true, hp: 120, maxHp: 120, z: 5.5 });
      expect(sim.lineClear(0, 1, 0, 0, 1, -5.5, 0.05)).toBe(true);
      expect(sim.lineClear(0, 1, 0, 0, 1, -11, 0.05)).toBe(false);
      for (const targetId of [ally.id, enemy.id]) {
        for (let tick = 0; tick < 100; tick++) {
          sim.setInputAndStep(hero, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 1 << CMD.LIGHT, targetId });
        }
      }
      const result = sim.getActors();
      expect(result.find((a) => a.id === ally.id)).toMatchObject({ hp: 120, ko: false, x: 0, z: 5.5 });
      expect(result.find((a) => a.id === enemy.id), kind).toMatchObject({
        hp: 0, ko: true, x: 0, y: 0, z: -5.5, reactPhase: 0,
      });
      expect(sim.lineClear(0, 1, 0, 0, 1, -11, 0.05)).toBe(false);
    }
  });
});
