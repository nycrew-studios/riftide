import * as THREE from 'three';
import type { ActorSnapshot, ChestContainerInfo, SimBridge } from '../sim/types';
import { LOL_SIGHT_RADIUS } from './losOcclusion';
import { PALETTE } from './palette';

// Sight lines start at eye height above each actor's world-space feet, as the server's LOS culling does
// (net/los_culling.h eye_height_m), so client fog agrees with what the host sends on ramps and upper storeys.
const EYE_HEIGHT_M = 1.25;
const SIGHT_RADIUS_M = 0.15;
type Sight = Pick<SimBridge, 'lineClear' | 'sightClearWithGadgets'>;

function clearSight(sim: Sight, from: ActorSnapshot, x: number, y: number, z: number): boolean {
  const eye = from.y + EYE_HEIGHT_M;
  return sim.sightClearWithGadgets
    ? sim.sightClearWithGadgets(from.x, eye, from.z, x, y, z, SIGHT_RADIUS_M)
    : sim.lineClear(from.x, eye, from.z, x, y, z, SIGHT_RADIUS_M);
}

/** Ask the sim about the wall to the centre and other smoke before the visible surface. */
export function smokeVisible(
  sim: Sight, from: Pick<ActorSnapshot, 'x' | 'y' | 'z'>, x: number, z: number, radius: number, range: number
): boolean {
  const dx = x - from.x, dz = z - from.z;
  const distance = Math.hypot(dx, dz);
  const eye = from.y + EYE_HEIGHT_M;
  if (distance > range + radius || !sim.lineClear(from.x, eye, from.z, x, eye, z, SIGHT_RADIUS_M)) return false;
  // Stop 1 cm outside the expanded cloud so the query does not hit the cloud itself.
  const reach = distance - radius - SIGHT_RADIUS_M - 0.01;
  if (reach <= 0 || !sim.sightClearWithGadgets) return true;
  return sim.sightClearWithGadgets(from.x, eye, from.z,
    from.x + dx * reach / distance, eye, from.z + dz * reach / distance, SIGHT_RADIUS_M);
}

export type OccludedNoiseCallback = (x: number, z: number, intensity: number) => void;

export interface FogVisibilityResult {
  /** Direct view this frame, before opacity smoothing and ally display overrides. */
  inSight: ReadonlySet<number>;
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
  setWallLosOcclusion(enabled: boolean): void;
  isWallLosOcclusionEnabled(): boolean;
  /** Scales the hero's torch light: 1 in a dark dungeon, a fraction of that in daylight. */
  setHeroLightScale(scale: number): void;
  /** How far the hero sees with nothing in the way, in metres. Matches the map's sight mask. */
  setSightRadius(radius: number): void;
  effectVisible(sim: Sight, from: ActorSnapshot, x: number, z: number, radius: number, height?: number, smoke?: boolean): boolean;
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
 * Builds a single ground-hugging organic lantern & directional torchlight disc
 * with smooth radial + angular GLSL falloff (zero harsh V-triangle floor seams!).
 * Local -Z is forward (matching combat_core yaw=0 -> (0, -1)).
 */
function createSoftTorchMaterial(
  range: number,
  halfAngleRad: number,
  torchHex: string = PALETTE.heroTorch
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColorWarm: { value: new THREE.Color(torchHex) },
      uColorCore: { value: new THREE.Color('#ffd98a') },
      uOpacity: { value: 0.22 },
      uRange: { value: range },
      uCosHalf: { value: Math.cos(halfAngleRad) },
    },
    vertexShader: /* glsl */ `
varying vec2 vLocalXZ;
void main() {
  vLocalXZ = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`,
    fragmentShader: /* glsl */ `
uniform vec3 uColorWarm;
uniform vec3 uColorCore;
uniform float uOpacity;
uniform float uRange;
uniform float uCosHalf;
varying vec2 vLocalXZ;

void main() {
  float dist = length( vLocalXZ );
  float normR = dist / uRange;
  if ( normR >= 1.0 ) discard;

  // Soft 360-degree close lantern aura around hero feet (0..4.2m)
  float aura = pow( clamp( 1.0 - dist / 4.8, 0.0, 1.0 ), 2.1 ) * 0.62;

  // Soft directional torch wash pointing along -Z (no sharp geometric edge!)
  vec2 dir = dist > 0.001 ? ( vLocalXZ / dist ) : vec2( 0.0, -1.0 );
  float fwdDot = dot( dir, vec2( 0.0, -1.0 ) );
  float coneSoft = smoothstep( uCosHalf - 0.32, uCosHalf + 0.35, fwdDot );
  float distFade = pow( clamp( 1.0 - normR, 0.0, 1.0 ), 1.75 );
  float wash = coneSoft * distFade * 0.78;

  // Subtle stepped chiaroscuro warmth ring
  float intensity = clamp( max( aura, wash ), 0.0, 1.0 );
  float coreMix = smoothstep( 0.35, 0.85, intensity );
  vec3 col = mix( uColorWarm, uColorCore, coreMix * 0.45 );
  float alpha = intensity * uOpacity;
  if ( alpha < 0.004 ) discard;
  gl_FragColor = vec4( col * alpha, alpha );
}
`,
  });
}

interface ActorTrackState {
  x: number;
  z: number;
  lastMoveId: number;
  noiseCooldown: number;
}

export function createFogOfWar(
  initialTorchFog = true,
  torchHex: string = PALETTE.heroTorch,
  initialWallLosOcclusion = false
): FogOfWarController {
  const group = new THREE.Group();
  group.name = 'fog_of_war';

  const torchRange = 13.5;
  const torchHalfAngle = (52 * Math.PI) / 180;
  const ambientAuraRadius = 4.6;
  const noiseRange = 16.5;

  // Single soft organic lantern + directional torchlight wash disc (1 draw call, zero hard edges!)
  const coneGeo = new THREE.CircleGeometry(torchRange, 36);
  coneGeo.rotateX(-Math.PI * 0.5);
  const coneMat = createSoftTorchMaterial(torchRange, torchHalfAngle, torchHex);
  const coneMesh = new THREE.Mesh(coneGeo, coneMat);
  coneMesh.position.y = 0.036;
  coneMesh.name = 'torch_cone';
  group.add(coneMesh);

  // Warm Chiaroscuro / Arcane hero PointLight
  const heroLight = new THREE.PointLight(torchHex, 16.5, 24.0, 1.38);
  heroLight.position.set(0, 2.55, 0);
  heroLight.name = 'hero_torch_light';
  group.add(heroLight);

  let torchFog = initialTorchFog;
  let wallLosOcclusion = initialWallLosOcclusion;
  let fogBlend = initialTorchFog ? 1.0 : 0.0;
  let heroLightScale = 1.0;
  let sightRadius = LOL_SIGHT_RADIUS;

  const actorVisibility = new Map<number, number>();
  const actorLos = new Map<number, boolean>();
  const inSight = new Set<number>();
  const chestVisibility = new Map<number, number>();
  const discoveredChests = new Set<number>();
  const trackStates = new Map<number, ActorTrackState>();
  let lastHeroX = Number.NaN;
  let lastHeroZ = Number.NaN;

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

  function setWallLosOcclusion(enabled: boolean): void {
    wallLosOcclusion = enabled;
  }

  function isWallLosOcclusionEnabled(): boolean {
    return wallLosOcclusion;
  }

  function updateVisibility(
    dt: number,
    elapsed: number,
    sim: Pick<SimBridge, 'lineClear'> & Partial<Pick<SimBridge, 'sightClearWithGadgets' | 'isActorRevealedByFlare'>>,
    hero: ActorSnapshot,
    aimYaw: number,
    actors: readonly ActorSnapshot[],
    chests?: ReadonlyArray<Pick<ChestContainerInfo, 'index' | 'x' | 'z'>>,
    onOccludedNoise?: OccludedNoiseCallback
  ): FogVisibilityResult {
    const safeDt = Math.max(0.001, Math.min(0.1, dt));
    const targetBlend = torchFog ? 1.0 : 0.0;
    fogBlend += (targetBlend - fogBlend) * Math.min(1, safeDt * 7.5);

    // Position soft radial/directional torch wash and warm hero light
    const flicker = 0.94 + Math.sin(elapsed * 9.5) * 0.04 + Math.cos(elapsed * 16.3) * 0.025;
    coneMesh.position.set(hero.x, 0.036, hero.z);
    coneMesh.rotation.y = aimYaw;
    coneMesh.visible = fogBlend > 0.02;
    coneMat.uniforms.uOpacity.value = 0.28 * fogBlend * flicker;

    heroLight.position.set(hero.x, 2.55, hero.z);
    heroLight.intensity = (10.5 + 6.5 * fogBlend) * flicker * heroLightScale;

    // Forward unit vector matching combat_core yaw convention: yaw 0 -> (0, -1)
    const fwdX = -Math.sin(aimYaw);
    const fwdZ = -Math.cos(aimYaw);

    const activeIds = new Set<number>();
    inSight.clear();
    const heroJumped =
      Number.isFinite(lastHeroX) &&
      Math.hypot(hero.x - lastHeroX, hero.z - lastHeroZ) > 2.5;
    lastHeroX = hero.x;
    lastHeroZ = hero.z;

    for (const actor of actors) {
      activeIds.add(actor.id);
      if (actor.id === hero.id) {
        inSight.add(actor.id);
        actorVisibility.set(actor.id, 1.0);
        actorLos.set(actor.id, true);
        continue;
      }

      const dx = actor.x - hero.x;
      const dz = actor.z - hero.z;
      const dist = Math.hypot(dx, dz);

      const flareRevealed = sim.isActorRevealedByFlare?.(actor.id, hero.team) ?? false;
      const los =
        dist < 0.6 ||
        flareRevealed ||
        clearSight(sim, hero, actor.x, actor.y + EYE_HEIGHT_M, actor.z);
      actorLos.set(actor.id, los);

      let targetVis = 1.0;
      if (flareRevealed) {
        targetVis = 1.0;
      } else if (torchFog) {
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
      } else if (wallLosOcclusion) {
        // League-of-Legends-style 360° finite circular sight radius + direct wall/pillar LOS occlusion:
        // Enemies outside sight range or behind walls/pillars stay hidden until in active vision!
        targetVis = los && dist <= sightRadius ? 1.0 : 0.0;
      }

      if (actor.active && los && targetVis > 0.08) inSight.add(actor.id);
      const prevVis = actorVisibility.get(actor.id) ?? targetVis;
      // League-of-Legends vision: snap hidden immediately on LOS loss or teleport (no ghost enemies behind walls!)
      if (wallLosOcclusion && !torchFog && (targetVis <= 0.01 || heroJumped)) {
        actorVisibility.set(actor.id, targetVis);
      } else {
        const blendRate = targetVis > prevVis ? 18.0 : 28.0;
        const nextVis = prevVis + (targetVis - prevVis) * Math.min(1, safeDt * blendRate);
        actorVisibility.set(actor.id, nextVis < 0.01 ? 0 : nextVis > 0.99 ? 1 : nextVis);
      }

      // Occluded movement and attack audio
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

    // Update chest LOS visibility (stays dimmed-remembered once discovered in LoL/torch FoW, hidden if unseen)
    if (chests) {
      for (const ch of chests) {
        const dist = Math.hypot(ch.x - hero.x, ch.z - hero.z);
        const sightLim = torchFog ? torchRange + 3.0 : sightRadius;
        const los =
          (!torchFog && !wallLosOcclusion) ||
          dist < 1.2 ||
          (dist <= sightLim &&
            sim.lineClear(hero.x, hero.y + EYE_HEIGHT_M, hero.z, ch.x, hero.y + EYE_HEIGHT_M, ch.z, 0.15));
        if (los) {
          discoveredChests.add(ch.index);
          chestVisibility.set(ch.index, 1.0);
        } else {
          chestVisibility.set(ch.index, discoveredChests.has(ch.index) ? 0.55 : 0.0);
        }
      }
    }

    return { actorVisibility, actorLos, chestVisibility, inSight };
  }

  function dispose(): void {
    coneGeo.dispose();
    coneMat.dispose();
    group.clear();
  }

  return {
    group,
    heroLight,
    setTorchFog,
    toggleTorchFog,
    isTorchFogEnabled,
    setWallLosOcclusion,
    isWallLosOcclusionEnabled,
    setHeroLightScale(scale: number) {
      heroLightScale = Math.max(0, scale);
    },
    setSightRadius(radius: number) {
      sightRadius = Math.max(1, radius);
    },
    // A spell can reach the camera actor even when its centre or owner is beyond sight.
    effectVisible(sim, from, x, z, radius, height, smoke) {
      if (!torchFog && !wallLosOcclusion) return true;
      const range = torchFog ? torchRange + 3 : sightRadius;
      if (smoke) return smokeVisible(sim, from, x, z, radius, range);
      const distance = Math.hypot(x - from.x, z - from.z);
      if (distance <= radius) return true;
      if (distance > range + radius) return false;
      return clearSight(sim, from, x, height ?? from.y + EYE_HEIGHT_M, z);
    },
    updateVisibility,
    dispose,
  };
}
