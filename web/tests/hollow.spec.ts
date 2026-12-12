import { fieldAt } from './hollowSceneryChecks';
import { ProjectileTrails } from '../src/feedback/projectileTrails';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildBotSpawns } from '../src/sim/botRoster';
import { actorOpacity, canShowCue, CombatPresentation } from '../src/feedback/combatPresentation';
import { HitFeedbackSystem } from '../src/feedback/hitFeedback';
import { createFogOfWar } from '../src/world/fogOfWar';
import { EV, type ActorSnapshot, type DebugShape, type SimEvent } from '../src/sim/types';
import { getArtTheme } from '../src/world/artTheme';
import { SEAM_STATE } from '../src/sim/types';
import { buildInteractables } from '../src/world/interactables';
import { LootWorldMarkers } from '../src/world/lootPilesView';
import { campBoulders } from '../src/world/campTerrain';
import { buildTears } from '../src/world/tearArt';
import { resolveAtmosphere } from '../src/world/atmosphere';
import { createCutawayUniforms } from '../src/world/cutaway';
import { buildHollowGrid, classifyWallRuns } from '../src/world/hollow/hollowGrid';
import { HOLLOW_ATMOSPHERE } from '../src/world/hollow/hollowPalette';
import { buildStandingField, createShoreMask } from '../src/world/hollow/hollowShore';
import { buildHollowWorld } from '../src/world/hollow/hollowWorld';
import type { CompiledVisualManifest } from '../src/world/mapTypes';
import { createPostProcessing, setSunShadowResolution } from '../src/world/postProcessing';

const WEB_ROOT = path.resolve(__dirname, '..');
const load = (name: string): CompiledVisualManifest =>
  JSON.parse(fs.readFileSync(path.join(WEB_ROOT, 'public', 'maps', `${name}.visual.json`), 'utf8'));

const parish = load('citadel_grounds_2');

describe('SPEC-0021 AC-35–37, AC-40 · field loot and ground', () => {
  it('keeps one satchel batch and hides every marker behind cover without removing the pile', () => {
    const markers = new LootWorldMarkers();
    const [satchel, ring, body, halo] = markers.group.children as THREE.InstancedMesh[];
    const item = { index: 3, x: 5, z: 8, slots: [{}] } as Parameters<LootWorldMarkers['sync']>[0][number];
    const fallen = { ...item, ownerSlot: 2, ownerName: 'A', team: 1, opened: false, scanning: false };
    const sync = (visible: boolean) => markers.sync([item], [fallen], 0, undefined, [{ x: 5, z: 8, who: 'ally' }],
      (x, z) => visible && x === 5 && z === 8);
    sync(true);
    const meshCounts = () => [satchel, ring, body, halo].map(m => m.count);
    expect(meshCounts()).toEqual([1, 1, 1, 1]);
    expect(satchel.geometry.getAttribute('color').count).toBe(satchel.geometry.getAttribute('position').count);
    expect(satchel.geometry.boundingBox!.min.y).toBeCloseTo(0);
    const matrix = new THREE.Matrix4();
    satchel.getMatrixAt(0, matrix);
    expect(new THREE.Vector3().setFromMatrixPosition(matrix).toArray()).toEqual([5, 0, 8]);
    sync(false);
    expect(meshCounts()).toEqual([0, 0, 0, 0]);
    sync(true);
    expect(meshCounts()).toEqual([1, 1, 1, 1]);
  });

  it('preserves the rear hinge and restores the original tint after a search', () => {
    const manifest = load('sunken_vault');
    const props = buildInteractables({ ...manifest, seams: [] }, getArtTheme('chiaroscuro'));
    expect(props.drawCalls).toBe(2);
    const base = props.chestBaseMesh!, lid = props.chestLidMesh!;
    const home = new THREE.Matrix4(), raised = new THREE.Matrix4();
    const tone = new THREE.Color(), during = new THREE.Color(), reset = new THREE.Color();
    base.getColorAt(0, tone);
    lid.getMatrixAt(0, home);
    expect(lid.geometry.hasAttribute('color')).toBe(true);
    // A ray down the middle must reach the recessed lining.
    const probe = new THREE.Raycaster(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0));
    const interior = probe.intersectObject(new THREE.Mesh(base.geometry, base.material))[0];
    expect(interior.point.y).toBeLessThan(0.2);
    props.update(1, 1, [], [{ index: 0, opened: true, lootingBy: 'ally' }]);
    lid.getMatrixAt(0, raised);
    base.getColorAt(0, during);
    expect(during.equals(tone)).toBe(false);
    expect(new THREE.Vector3().setFromMatrixPosition(raised)).toEqual(new THREE.Vector3().setFromMatrixPosition(home));
    expect(new THREE.Vector3(0, 0, 0.6).applyMatrix4(raised).y).toBeGreaterThan(0.9);
    props.update(1, 2, [], [{ index: 0, opened: true, locked: true }]);
    base.getColorAt(0, reset);
    expect(reset.equals(tone)).toBe(true);
    lid.getMatrixAt(0, raised);
    expect(raised.equals(home)).toBe(true);
    props.dispose();
  });

  it('anchors the seven ground patches to yard rocks only', () => {
    const camp = load('rupture_camp');
    const rocks = campBoulders(camp);
    expect(rocks).toHaveLength(7);
    for (const rock of rocks) {
      expect(camp.pillars.some(p => p.x === rock.x && p.z === rock.y && 1 / p.radius === rock.z)).toBe(true);
    }
    expect(campBoulders(load('sunken_vault'))).toHaveLength(0);
  });
});

describe('SPEC-0021 AC-15 · rift boundary', () => {
  it('keeps the reported radius through each state and lights progress inside it', () => {
    const tears = buildTears(parish.seams, undefined, () => 4)!;
    expect(tears.meshes).toHaveLength(3);
    const ring = tears.meshes.find(m => m.name === 'dungeon_seam_rings')!;
    const p = ring.geometry.getAttribute('position');
    const matrix = new THREE.Matrix4(), v = new THREE.Vector3();
    const { x, z } = parish.seams[0];
    for (const state of Object.values(SEAM_STATE)) {
      for (const radius of [1.5, 3]) {
        const info = { index: 0, x, z, state, channelProgress: 0.75, channeler: 1,
          openTicksLeft: 300, chargeTicksLeft: 90, chargeTicksTotal: 120, extractRadiusM: radius };
        for (const elapsed of [0, 0.27, 12.8]) {
          tears.update(elapsed, [info]);
          ring.getMatrixAt(0, matrix);
          let edge = 0;
          for (let i = 0; i < p.count; i++) {
            v.fromBufferAttribute(p, i).applyMatrix4(matrix);
            edge = Math.max(edge, Math.hypot(v.x - x, v.z - z));
          }
          expect(edge).toBeCloseTo(radius, 4);
          expect(v.y).toBeCloseTo(4.06);
          expect(matrix.elements[2]).toBe(0);
          const fill = ring.geometry.getAttribute('riftFill').getX(0);
          expect(fill).toBe(state === SEAM_STATE.CHARGING ? 0.25 : state === SEAM_STATE.CHANNELING ? 0.75
            : state === SEAM_STATE.OPEN ? 1 : 0);
        }
      }
    }
    tears.dispose();
  });
});

describe('SPEC-0021 AC-7/8 combat presentation', () => {
  const attack = {
    id: 12, team: 1, active: true, ko: false, moveId: 30, moveName: 'light_1',
    moveFrame: 1, moveActiveStart: 7, moveActiveEnd: 10, faceX: 0, faceZ: -1,
  } as ActorSnapshot;
  const start = { actor: 12, move: 30 } as SimEvent;

  it.each([EV.HIT, EV.BLOCKED, EV.GUARD_BREAK])('SPEC-0026 AC-7: contact event %i checks both actors after fog updates', type => {
    const view = new CombatPresentation(() => {}, a => a.team === 1);
    const victim = { ...attack, id: 7, x: 2, z: 4 };
    const left = { ...attack, team: 2, id: 10, x: -1, z: 4 };
    const right = { ...left, id: 11, x: 5 };
    const actors = new Map([victim, left, right].map(a => [a.id, a]));
    const sight = new Map([[7, true], [10, true], [11, true]]);
    const contacts: number[][] = [];
    const queue = () => {
      for (const id of [10, 11]) {
        const [actor, other] = type === EV.HIT ? [id, 7] : [7, id];
        view.contact({ ...start, type, actor, other }, actors, (target, dx, dz) => contacts.push([target.id, dx, dz]));
      }
    };
    queue();
    expect(contacts).toEqual([]);
    sight.set(10, false);
    sight.delete(11);
    view.flush(sight);
    expect(contacts.splice(0)).toEqual([[7, 0, 0], [7, 0, 0]]);
    sight.set(10, true).set(11, true).set(7, false);
    queue();
    view.flush(sight);
    sight.set(7, true);
    view.flush(sight);
    expect(contacts).toEqual([]);
    queue();
    view.flush(sight);
    expect(contacts.splice(0)).toEqual([[7, 3, 0], [7, -3, 0]]);
    actors.delete(10);
    queue();
    view.flush(sight);
    expect(contacts.splice(0)).toEqual([[7, 0, 0], [7, -3, 0]]);
    actors.delete(7);
    queue();
    view.flush(sight);
    expect(contacts).toEqual([]);
  });

  it('SPEC-0021 AC-60: groups simultaneous bolts but keeps separate volleys, actors and moves', () => {
    const draws: number[] = [];
    const view = new CombatPresentation(a => draws.push(a.id), a => a.team === 1);
    const mage = { ...attack, kind: 'wizard', moveName: 'staff_3', moveFrame: 9 };
    const rival = { ...mage, id: 22, team: 2 };
    view.start(mage, start, mage.moveName);
    view.tick(new Map([[12, mage]]));
    // The active frame alone cannot launch a shot. Interrupting before PROJECTILE stays quiet.
    view.tick(new Map());
    expect(draws).toEqual([]);
    const fire = (actor: ActorSnapshot, tick: number, move = 30) =>
      view.projectile(actor, { ...start, tick, actor: actor.id, move }, actor.moveName);
    expect(fire(mage, 14)?.cue).toBe('cast_3');
    expect(fire(rival, 14)?.cue).toBe('cast_3');
    expect(fire(mage, 14)).toBeNull();
    expect(fire(mage, 15)?.cue).toBe('cast_3');
    expect(fire(mage, 15, 31)?.cue).toBe('cast_3');
    expect(draws).toEqual([12, 12, 12]);
    view.flush(new Map([[22, false]]));
    view.flush(new Map([[22, true]]));
    expect(draws).toEqual([12, 12, 12]);
    view.clear();
    expect(fire(mage, 14)?.cue).toBe('cast_3');
    expect(fire({ ...mage, moveName: 'wz_nova' }, 18)).toBeNull();
  });

  it('SPEC-0021 AC-64: grows one visible flight, then clears the trail on disappearance and slot reuse', () => {
    const trails = new ProjectileTrails();
    const p = { id: 3, owner: 1, team: 1, kind: 0, x: 4, y: 1.25, z: 7, vx: 24, vz: 0, radius: 0.18 };
    const geometry = trails.mesh.geometry;
    const span = () => {
      const xs = Array.from({ length: geometry.drawRange.count }, (_, i) => geometry.getAttribute('position').getX(i));
      return Math.max(...xs) - Math.min(...xs);
    };
    trails.sync([p], 1);
    const head = span();
    const arrow = geometry.drawRange.count;
    trails.sync([{ ...p, x: 5.3 }], 1);
    expect(span()).toBeGreaterThan(head + 0.7);
    trails.sync([{ ...p, owner: 2, x: 6.1 }], 1);
    expect(span()).toBeCloseTo(head);
    trails.sync([], 1);
    expect(trails.mesh.visible).toBe(false);
    expect(geometry.drawRange.count).toBe(0);
    trails.sync([p], 1);
    expect(span()).toBeCloseTo(head);
    trails.sync([{ ...p, kind: 1 }], 1);
    expect(geometry.drawRange.count).toBeGreaterThan(arrow);
    for (const x of [4, 5.3]) {
      trails.sync(Array.from({ length: 48 }, (_, id) => ({ ...p, x, id, kind: 1 })), 1);
    }
    expect(geometry.drawRange.count).toBeLessThanOrEqual(geometry.getAttribute('position').count);
    expect(geometry.drawRange.count).toBeGreaterThan(48 * arrow);
    trails.clear();
    expect(trails.mesh.visible).toBe(false);
    geometry.dispose();
    trails.mesh.material.dispose();
  });

  it('releases once per cast across a hold, repeat, missing frame, cancellation and reset', () => {
    const frames: number[] = [];
    const view = new CombatPresentation(a => frames.push(a.moveFrame), () => true);
    const tick = (moveFrame: number, moveId = 30) => view.tick(new Map([[12, { ...attack, moveId, moveFrame }]]));
    const cast = () => view.start(attack, start, attack.moveName);
    cast();
    for (const frame of [1, 6, 7, 7, 8, 10]) tick(frame);
    cast();
    tick(6);
    tick(8);
    cast();
    tick(2, -1);
    tick(7);
    cast();
    view.clear();
    tick(7);
    expect(frames).toEqual([7, 8]);
  });

  it('hides a heard rival immediately, keeps squadmates, and discards unseen cues before a reveal', () => {
    const fog = {
      actorVisibility: new Map([[12, 0.7]]), actorLos: new Map([[12, false]]), chestVisibility: new Map(), inSight: new Set<number>(),
    };
    expect(actorOpacity(attack, 7, 4, fog, true)).toBe(0);
    expect(actorOpacity(attack, 7, 1, fog, true)).toBe(1);
    expect(actorOpacity({ ...attack, active: false }, 7, 1, fog, true)).toBe(0);
    let draws = 0;
    const view = new CombatPresentation(() => draws++, () => false);
    view.start(attack, start, attack.moveName);
    view.tick(new Map([[12, { ...attack, moveFrame: 7 }]]));
    view.flush(new Map([[12, false]]));
    fog.actorLos.set(12, true);
    expect(actorOpacity(attack, 7, 4, fog, true)).toBe(0.7);
    expect(canShowCue(attack, 4, 0.7, fog, true)).toBe(false);
    expect(canShowCue(attack, 1, 1, fog, true)).toBe(true);
    expect(canShowCue(attack, 4, 0.7, fog, false)).toBe(true);
    fog.inSight.add(12);
    expect(canShowCue(attack, 4, 0.7, fog, true)).toBe(true);
    expect(canShowCue(attack, 4, 0, fog, true)).toBe(false);
    view.flush(new Map([[12, true]]));
    expect(draws).toBe(0);
    view.whenVisible(attack, start, () => draws++);
    view.flush(new Map([[12, true]]));
    expect(draws).toBe(1);
  });

  it('checks the projectile or hazard position independently of the caster and preserves nearby threats', () => {
    const fog = createFogOfWar(false, undefined, true);
    const viewer = { ...attack, x: 0, z: 0, y: 0 };
    const sim = { lineClear: () => true, sightClearWithGadgets: () => false };
    try {
      fog.setSightRadius(14);
      expect(fog.effectVisible(sim, viewer, 7, 0, 2)).toBe(false);
      expect(fog.effectVisible(sim, viewer, 1, 0, 2)).toBe(true);
      sim.sightClearWithGadgets = () => true;
      expect(fog.effectVisible(sim, viewer, 7, 0, 0.1, 1.5)).toBe(true);
      expect(fog.effectVisible(sim, viewer, 23, 0, 0.1)).toBe(false);
    } finally {
      fog.dispose();
    }
  });

  it('SPEC-0021 AC-68: keeps every hazard and the last hostile fuse when all 36 cosmetic rings are busy', () => {
    const vfx = new HitFeedbackSystem();
    const rings = vfx.group.getObjectByName('ground-rings') as THREE.InstancedMesh;
    const hazards = Array.from({ length: 16 }, (_, id) => ({
      id, owner: id, team: id === 15 ? 0 : 1, x: id + 1, z: 3,
      radius: 2, active: true, progress: 0.75, nova: false,
    }));
    try {
      for (let i = 0; i < 36; i++) vfx.spawnShockwaveRing(-1 - i, 0);
      vfx.syncHazards(hazards, 1);
      vfx.update(1 / 60);
      expect(rings.visible).toBe(true);
      expect(rings.count).toBe(36 + 2 * hazards.length);
      const matrix = new THREE.Matrix4(), color = new THREE.Color();
      const warnings = hazards.map(() => new Map<number, number>());
      let pulses = 0;
      for (let i = 0; i < rings.count; i++) {
        rings.getMatrixAt(i, matrix);
        const x = matrix.elements[12];
        if (x < 0) { pulses++; continue; }
        rings.getColorAt(i, color);
        warnings[x - 1].set(matrix.elements[0], color.getHex());
      }
      expect(pulses).toBe(36);
      for (const h of hazards) {
        expect(warnings[h.id].get(2)).toBe(h.team ? 0xffaa38 : 0xff3d24);
        expect(warnings[h.id].get(0.5)).toBe(h.team ? 0xffe28a : 0xff7b47);
      }
      vfx.syncHazards([], 1);
      vfx.update(1 / 60);
      expect(rings.count).toBe(36);
      vfx.clear();
      expect(rings.visible).toBe(false);
    } finally {
      vfx.dispose();
    }
  });

  it('SPEC-0026 AC-6: keeps the contrast bands inside the simulated arc and drops stale or guessed warnings', () => {
    const vfx = new HitFeedbackSystem();
    const mesh = vfx.group.getObjectByName('hostile-windups') as THREE.Mesh;
    const arc = {
      actorId: 12, kind: 2, ax: 5, az: -3, radius: 0.55, inner: 0.2,
      angleFrom: -30, angleTo: 60, isHurtbox: false, active: false,
    } as DebugShape;
    const rival = { ...attack, y: 2, moveFrame: 4 };
    const sight = new Map([[12, true]]);
    try {
      vfx.syncCombatShapes([arc], [rival], 2, sight);
      expect(mesh.visible).toBe(true);
      const geo = mesh.geometry;
      const pos = geo.getAttribute('position');
      const edge = geo.getAttribute('warningEdge');
      const count = geo.drawRange.count;
      expect(count).toBeGreaterThan(0);
      for (let i = 0; i < count; i++) {
        const dx = pos.getX(i) - arc.ax;
        const dz = pos.getZ(i) - arc.az;
        expect(Math.hypot(dx, dz)).toBeCloseTo(edge.getX(i) ? arc.radius : arc.inner, 5);
        expect(pos.getY(i)).toBeCloseTo(2.09);
        expect(edge.getW(i)).toBeCloseTo(4 / 7);
        const angle = THREE.MathUtils.radToDeg(Math.atan2(dx, -dz));
        expect(angle).toBeGreaterThanOrEqual(arc.angleFrom - 0.001);
        expect(angle).toBeLessThanOrEqual(arc.angleTo + 0.001);
      }
      expect(edge.getY(1)).toBeCloseTo(0);
      expect(edge.getY(count - 2)).toBeCloseTo(0);
      vfx.syncCombatShapes([arc], [rival], 2, new Map([[12, false]]));
      expect(mesh.visible).toBe(false);
      expect(geo.drawRange.count).toBe(0);
      vfx.syncCombatShapes([], [rival], 2, sight);
      expect(mesh.visible).toBe(false);
      vfx.syncCombatShapes([arc], [{ ...rival, moveFrame: rival.moveActiveStart }], 2, sight);
      expect(mesh.visible).toBe(false);
      vfx.syncCombatShapes([{ ...arc, angleFrom: -180, angleTo: 180, inner: 0 }], [rival], 2, sight);
      expect(mesh.visible).toBe(true);
      expect(edge.getY(1)).toBe(1); // full circle has no seam
      expect(edge.getZ(1)).toBe(0); // no outlined hole at the centre
    } finally {
      vfx.dispose();
    }
  });

  it('shows a warning against team 1 only for a visible rival and emits one ribbon per active window', () => {
    const vfx = new HitFeedbackSystem();
    const shape = {
      actorId: 12, kind: 2, ax: 0, ay: 0.4, az: 0, by: 1.7, radius: 2.25,
      inner: 0, angleFrom: -70, angleTo: 70, isHurtbox: false, active: false,
    } as DebugShape;
    function draw(team: number, visible: boolean, frame: number, active = false) {
      vfx.syncCombatShapes([{ ...shape, active }], [{ ...attack, y: 0, moveFrame: frame }], team, new Map([[12, visible]]));
      vfx.update(1 / 60);
      return vfx.group.children.filter(m => m.visible && m instanceof THREE.Mesh && !(m instanceof THREE.InstancedMesh))
        .reduce((n, m) => n + (m as THREE.Mesh).geometry.drawRange.count, 0);
    }
    try {
      expect(draw(4, false, 5)).toBe(0);
      expect(draw(1, true, 6)).toBe(0);
      expect(draw(4, true, 6)).toBeGreaterThan(0);
      const first = draw(4, true, 7, true);
      expect(first).toBeGreaterThan(0);
      expect(draw(4, true, 8, true)).toBe(first);
      draw(4, true, 11);
      expect(draw(4, true, 12, true)).toBe(first * 2);
    } finally {
      vfx.dispose();
    }
  });
});

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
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

  it('keeps both rivals together in duos on maps without authored landings', () => {
    const old = load('citadel_grounds');
    expect(old.squadLandings).toBeUndefined();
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
  it('matches the sun shadow target to the selected quality before and after the first render', () => {
    const sun = new THREE.DirectionalLight();
    setSunShadowResolution(sun, 'high');
    expect(sun.shadow.mapSize.toArray()).toEqual([2048, 2048]);
    const target = new THREE.WebGLRenderTarget(2048, 2048);
    sun.shadow.map = target;
    for (const [quality, size] of [['low', 512], ['medium', 1024], ['high', 2048]] as const) {
      setSunShadowResolution(sun, quality);
      expect([target.width, target.height]).toEqual([size, size]);
      expect(sun.shadow.mapSize.toArray()).toEqual([size, size]);
    }
    target.dispose();
  });

  it('skips the bloom passes while disabled, then restores the current map glow', () => {
    const targets: Array<THREE.WebGLRenderTarget | null> = [];
    const strengths: number[] = [];
    const renderer = {
      getPixelRatio: () => 1,
      toneMappingExposure: 1,
      setRenderTarget: (target: THREE.WebGLRenderTarget | null) => targets.push(target),
      render(scene: THREE.Scene) {
        const quad = scene.children[0] as THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | undefined;
        const strength = quad?.material.uniforms.uBloomStrength;
        if (strength) strengths.push(strength.value);
      },
    } as unknown as THREE.WebGLRenderer;
    const post = createPostProcessing(renderer, new THREE.Scene(), new THREE.Camera(), 844, 390);
    post.setBloomEnabled(false);
    post.setLook(HOLLOW_ATMOSPHERE);
    post.render();
    expect(targets).toHaveLength(2); // World and final grade.
    expect(strengths).toEqual([0]);
    targets.length = 0;
    post.setBloomEnabled(true);
    post.render();
    expect(targets).toHaveLength(5); // Bright areas and two blur passes return.
    expect(strengths).toEqual([0, HOLLOW_ATMOSPHERE.bloomStrength]);
    post.dispose();
  });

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
