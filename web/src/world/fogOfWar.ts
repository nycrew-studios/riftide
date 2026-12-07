import * as THREE from 'three';
import type { ActorSnapshot, ChestContainerInfo, SimBridge } from '../sim/types';
import { PALETTE } from './palette';

export type OccludedNoiseCallback = (x: number, z: number, intensity: number) => void;

export interface FogVisibilityResult {
  /** Per actorId smooth visibility opacity in [0, 1] */
  actorVisibility: Map<number, number>;
  /** Per actorId exact line-of-sight boolean from combat_core sim.lineClear */
  actorLos: Map<number, boolean>;
  /** Per chest index visibility (0 = unseen, 0.55 = remembered, 1.0 = currently in LOS) */
  chestVisibility: Map<number, number>;
}

export interface FogOfWarController {
  group: THREE.Group;
  heroLight: THREE.PointLight;
  setTorchFog(enabled: boolean): void;
  toggleTorchFog(): boolean;
  isTorchFogEnabled(): boolean;
  updateVisibility(
    dt: number,
    elapsed: number,
    sim: Pick<SimBridge, 'lineClear'>,
    hero: ActorSnapshot,
    aimYaw: number,
    actors: readonly ActorSnapshot[],
    chests?: ReadonlyArray<Pick<ChestContainerInfo, 'index' | 'x' | 'z'>>,
    onOccludedNoise?: OccludedNoiseCallback
  ): FogVisibilityResult;
  dispose(): void;
}

/**
 * Builds a flat ground-hugging radial torchlight fan pointing along local -Z
 * (matching combat_core yaw=0 -> (0, -1) and Three.js rotation.y = aimYaw).
 * Uses vertex colors to feather out cleanly along both distance and cone edge.
 */
function createTorchConeGeometry(range: number, halfAngleRad: number, segments = 20): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];

  const innerR = 0.45;
  const warmCore = new THREE.Color(PALETTE.heroTorch);
  const darkEdge = new THREE.Color('#000000');

  for (let i = 0; i < segments; i++) {
    const t0 = i / segments;
    const t1 = (i + 1) / segments;
    const a0 = -halfAngleRad + t0 * halfAngleRad * 2;
    const a1 = -halfAngleRad + t1 * halfAngleRad * 2;

    // Edge feather: brightest along center of cone, fading to 0 at edges
    const edge0 = Math.sin(t0 * Math.PI);
    const edge1 = Math.sin(t1 * Math.PI);

    const x0i = Math.sin(a0) * innerR;
    const z0i = -Math.cos(a0) * innerR;
    const x1i = Math.sin(a1) * innerR;
    const z1i = -Math.cos(a1) * innerR;

    const x0o = Math.sin(a0) * range;
    const z0o = -Math.cos(a0) * range;
    const x1o = Math.sin(a1) * range;
    const z1o = -Math.cos(a1) * range;

    const c0i = darkEdge.clone().lerp(warmCore, 0.55 + 0.45 * edge0);
    const c1i = darkEdge.clone().lerp(warmCore, 0.55 + 0.45 * edge1);

    // Triangle 1: inner0 -> outer0 -> outer1
    positions.push(x0i, 0, z0i, x0o, 0, z0o, x1o, 0, z1o);
    colors.push(
      c0i.r, c0i.g, c0i.b,
      0, 0, 0,
      0, 0, 0
    );

    // Triangle 2: inner0 -> outer1 -> inner1
    positions.push(x0i, 0, z0i, x1o, 0, z1o, x1i, 0, z1i);
    colors.push(
      c0i.r, c0i.g, c0i.b,
      0, 0, 0,
      c1i.r, c1i.g, c1i.b
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

interface ActorTrackState {
  x: number;
  z: number;
  lastMoveId: number;
  noiseCooldown: number;
}

export function createFogOfWar(initialTorchFog = true): FogOfWarController {
  const group = new THREE.Group();
  group.name = 'fog_of_war';

  const torchRange = 13.5;
  const torchHalfAngle = (52 * Math.PI) / 180;
  const ambientAuraRadius = 4.6;
  const noiseRange = 16.5;

  // Ground torchlight cone mesh
  const coneGeo = createTorchConeGeometry(torchRange, torchHalfAngle, 22);
  const coneMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const coneMesh = new THREE.Mesh(coneGeo, coneMat);
  coneMesh.position.y = 0.04;
  coneMesh.name = 'torch_cone';
  group.add(coneMesh);

  // Soft radially feathered close ambient lantern glow around hero feet
  const auraSegs = 28;
  const auraPos: number[] = [];
  const auraCol: number[] = [];
  const auraCore = new THREE.Color(PALETTE.heroTorch);
  const auraR = 3.2;
  for (let i = 0; i < auraSegs; i++) {
    const a0 = (i / auraSegs) * Math.PI * 2;
    const a1 = ((i + 1) / auraSegs) * Math.PI * 2;
    auraPos.push(0, 0, 0, Math.cos(a0) * auraR, 0, Math.sin(a0) * auraR, Math.cos(a1) * auraR, 0, Math.sin(a1) * auraR);
    auraCol.push(auraCore.r, auraCore.g, auraCore.b, 0, 0, 0, 0, 0, 0);
  }
  const auraGeo = new THREE.BufferGeometry();
  auraGeo.setAttribute('position', new THREE.Float32BufferAttribute(auraPos, 3));
  auraGeo.setAttribute('color', new THREE.Float32BufferAttribute(auraCol, 3));
  const auraMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.18,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const auraMesh = new THREE.Mesh(auraGeo, auraMat);
  auraMesh.position.y = 0.032;
  auraMesh.name = 'torch_aura';
  group.add(auraMesh);

  // Warm hero PointLight
  const heroLight = new THREE.PointLight(PALETTE.heroTorch, 10.5, 19.0, 1.5);
  heroLight.position.set(0, 2.35, 0);
  heroLight.name = 'hero_torch_light';
  group.add(heroLight);

  let torchFog = initialTorchFog;
  let fogBlend = initialTorchFog ? 1.0 : 0.0;

  const actorVisibility = new Map<number, number>();
  const actorLos = new Map<number, boolean>();
  const chestVisibility = new Map<number, number>();
  const discoveredChests = new Set<number>();
  const trackStates = new Map<number, ActorTrackState>();

  function setTorchFog(enabled: boolean): void {
    torchFog = enabled;
  }

  function toggleTorchFog(): boolean {
    torchFog = !torchFog;
    return torchFog;
  }

  function isTorchFogEnabled(): boolean {
    return torchFog;
  }

  function updateVisibility(
    dt: number,
    elapsed: number,
    sim: Pick<SimBridge, 'lineClear'>,
    hero: ActorSnapshot,
    aimYaw: number,
    actors: readonly ActorSnapshot[],
    chests?: ReadonlyArray<Pick<ChestContainerInfo, 'index' | 'x' | 'z'>>,
    onOccludedNoise?: OccludedNoiseCallback
  ): FogVisibilityResult {
    const safeDt = Math.max(0.001, Math.min(0.1, dt));
    const targetBlend = torchFog ? 1.0 : 0.0;
    fogBlend += (targetBlend - fogBlend) * Math.min(1, safeDt * 7.5);

    // Position torch cone, aura, and hero light
    const flicker = 0.94 + Math.sin(elapsed * 9.5) * 0.04 + Math.cos(elapsed * 16.3) * 0.025;
    coneMesh.position.set(hero.x, 0.04, hero.z);
    coneMesh.rotation.y = aimYaw;
    coneMesh.visible = fogBlend > 0.02;
    coneMat.opacity = 0.24 * fogBlend * flicker;

    auraMesh.position.set(hero.x, 0.032, hero.z);
    auraMesh.visible = fogBlend > 0.02;
    auraMat.opacity = 0.075 * fogBlend * flicker;

    heroLight.position.set(hero.x, 2.35, hero.z);
    heroLight.intensity = (6.5 + 4.5 * fogBlend) * flicker;

    // Forward unit vector matching combat_core yaw convention: yaw 0 -> (0, -1)
    const fwdX = -Math.sin(aimYaw);
    const fwdZ = -Math.cos(aimYaw);

    const activeIds = new Set<number>();

    for (const actor of actors) {
      activeIds.add(actor.id);
      if (actor.id === hero.id) {
        actorVisibility.set(actor.id, 1.0);
        actorLos.set(actor.id, true);
        continue;
      }

      const dx = actor.x - hero.x;
      const dz = actor.z - hero.z;
      const dist = Math.hypot(dx, dz);

      const los =
        dist < 0.6 ||
        sim.lineClear(hero.x, 1.1, hero.z, actor.x, 1.1, actor.z, 0.15);
      actorLos.set(actor.id, los);

      let targetVis = 1.0;
      if (torchFog) {
        if (!los) {
          targetVis = 0.0;
        } else if (dist <= ambientAuraRadius) {
          targetVis = 1.0;
        } else {
          // Check angle relative to torch cone
          const invDist = 1 / Math.max(0.001, dist);
          const dot = (dx * fwdX + dz * fwdZ) * invDist;
          const inCone = dot >= Math.cos(torchHalfAngle + 0.15);
          if (inCone && dist <= torchRange + 2.5) {
            targetVis = Math.max(0.25, 1.0 - Math.max(0, dist - torchRange) / 3.0);
          } else if (dist <= 9.0) {
            // Peripheral close-range silhouette in LOS
            targetVis = 0.65;
          } else {
            targetVis = Math.max(0.0, 1.0 - (dist - 9.0) / 7.0) * 0.45;
          }
        }
      }

      const prevVis = actorVisibility.get(actor.id) ?? targetVis;
      const blendRate = targetVis > prevVis ? 14.0 : 8.5;
      const nextVis = prevVis + (targetVis - prevVis) * Math.min(1, safeDt * blendRate);
      actorVisibility.set(actor.id, nextVis < 0.01 ? 0 : nextVis > 0.99 ? 1 : nextVis);

      // Occluded movement / attack sound ripples
      const prevTrack = trackStates.get(actor.id);
      if (prevTrack) {
        prevTrack.noiseCooldown = Math.max(0, prevTrack.noiseCooldown - safeDt);
        if (torchFog && !los && !actor.ko && actor.active && dist <= noiseRange && onOccludedNoise) {
          const moved = Math.hypot(actor.x - prevTrack.x, actor.z - prevTrack.z);
          const speed = moved / safeDt;
          const startedAttack = actor.moveId >= 0 && actor.moveId !== prevTrack.lastMoveId;

          if (startedAttack && prevTrack.noiseCooldown <= 0.15) {
            onOccludedNoise(actor.x, actor.z, 1.0);
            prevTrack.noiseCooldown = 0.65;
          } else if (speed > 0.55 && prevTrack.noiseCooldown <= 0) {
            const proximity = Math.max(0.35, 1.0 - dist / noiseRange);
            onOccludedNoise(actor.x, actor.z, 0.55 * proximity);
            prevTrack.noiseCooldown = 0.85;
          }
        }
        prevTrack.x = actor.x;
        prevTrack.z = actor.z;
        prevTrack.lastMoveId = actor.moveId;
      } else {
        trackStates.set(actor.id, {
          x: actor.x,
          z: actor.z,
          lastMoveId: actor.moveId,
          noiseCooldown: 0.4,
        });
      }
    }

    // Prune despawned actors
    for (const id of Array.from(actorVisibility.keys())) {
      if (!activeIds.has(id)) {
        actorVisibility.delete(id);
        actorLos.delete(id);
        trackStates.delete(id);
      }
    }

    // Update chest LOS visibility (stays dimmed-remembered once spotted)
    if (chests) {
      for (const ch of chests) {
        const dist = Math.hypot(ch.x - hero.x, ch.z - hero.z);
        const los =
          !torchFog ||
          dist < 1.2 ||
          (dist <= torchRange + 3.0 && sim.lineClear(hero.x, 1.1, hero.z, ch.x, 1.1, ch.z, 0.15));
        if (los) {
          discoveredChests.add(ch.index);
          chestVisibility.set(ch.index, 1.0);
        } else {
          chestVisibility.set(ch.index, discoveredChests.has(ch.index) ? 0.55 : 0.0);
        }
      }
    }

    return { actorVisibility, actorLos, chestVisibility };
  }

  function dispose(): void {
    coneGeo.dispose();
    coneMat.dispose();
    auraGeo.dispose();
    auraMat.dispose();
    group.clear();
  }

  return {
    group,
    heroLight,
    setTorchFog,
    toggleTorchFog,
    isTorchFogEnabled,
    updateVisibility,
    dispose,
  };
}
