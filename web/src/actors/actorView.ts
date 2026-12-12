import * as THREE from 'three';
import { REGEN_GREEN, regenGhost } from '../feedback/drinkFeedback';
import type { ActorSnapshot, HeroInventoryInfo } from '../sim/types';
import { CLASS_META, type PlayerClassId } from '../sim/types';
import type { CanonicalRarityId } from '../shared/phase1Contract';
import { GearTierCuePool, resolveGearRarityTier } from './gearTierCue';
import {
  createActorRig,
  createEmissiveInstancedMaterial,
  getActorPalette,
  getActorScale,
  getWeaponTipWorldPos,
  RigInstancedPool,
  type ActorPalette,
  type ActorRig,
} from './rig';
import {
  getGearDisplayColor,
  getGearMeshByKey,
  getWeaponTipLength,
  resolveGearKey,
  type GearSlot,
} from './gearCatalog';
import { applyPoseToRig, sampleMovePose, type MovePose } from './animTracks';
import { getArtTheme, type ArtThemeConfig } from '../world/artTheme';
import {
  applyGltfActorSkin,
  disposeGltfActorInstance,
  GltfActorLibrary,
  resetGltfActorSmoothing,
  resolveActorArchetype,
  syncGltfActor,
  syncGltfActorWeapon,
  type GltfActorInstance,
  type HeroModelPack,
  type KayKitArchetype,
} from './gltfActors';
import { getSkinById } from '../meta/skinsCatalog';
import { resolveHeroWeaponLoadout } from './weaponGltf';
import { feelTrace, traceAnim, traceEmit } from '../trace/feelTrace';
import { type PresentationPose } from './presentationPose';
import { reviveLive } from '../feedback/downedText';
import { elfPalette, elfRoleFor } from './frostveilElves';
import { heroClass, HeroMotion } from './heroMotion';
import { applyHeroFallback, resetHeroFallback, getHeroWeaponTip } from './heroRig';

interface GearBatch {
  mesh: THREE.InstancedMesh;
  emissiveAttr: THREE.InstancedBufferAttribute;
  emissiveData: Float32Array;
  count: number;
  capacity: number;
}

interface ActorViewRecord {
  id: number;
  kind: string;
  skinId: string;
  rig: ActorRig;
  motion: HeroMotion | null;
  palette: ActorPalette;
  archetype: KayKitArchetype | null;
  gltf: GltfActorInstance | null;
  weaponKey: string;
  starterWeaponKey: string;
  offhandKey: string;
  headKey: string;
  lastWornWeapon: string;
  hitFlashFrames: number;
  hitstopLeft: number;
  recoilPitch: number;
  impactSquash: number;
  impactSquashElapsed: number;
  ghostHp: number;
  ghostHoldLeft: number;
  lastHp: number;
  visible: boolean;
  alpha: number;
  frozenPose: MovePose | null;
  koElapsed: number;
  lastSeenFrame: number;
  corrOx: number;
  corrOy: number;
  corrOz: number;
  corrOyaw: number;
}

const CORRECTION_BLEND_DURATION = 6 / 60; // 0.10s (poses/net.json view.blend_ticks = 6)
const CORRECTION_SNAP_DIST_SQ = 4.0; // 2.0m^2 (poses/net.json view.snap_m = 2.0)
/** A downed player counts as moving if it moved more than this over MOVE_SAMPLE_TICKS (metres). A crawl at 0.45 m/s
 *  moves about 0.045 m in that window; a player that is still moves nothing. */
const MOVED_EPS_M = 0.01;
const MOVE_SAMPLE_TICKS = 6;
/** A downed player keeps crawling this many ticks after it last moved (the roster refreshes every few ticks). */
const CRAWL_HOLD_TICKS = 12;

export type HitstopTier = 'light' | 'heavy' | 'break';

export type GearSwapCallback = (
  x: number,
  y: number,
  z: number,
  colorHex: string,
  slot: GearSlot,
  itemId: string
) => void;

const HITSTOP_SECONDS: Record<HitstopTier, number> = {
  light: 0.03,
  heavy: 0.065,
  break: 0.09,
};

/**
 * Manages visual presentation of all actors:
 * - 14-part articulated rigs rendered via RigInstancedPool (7 draw calls)
 * - Instanced vertex-colored 3D gear grouped by gearKey (1 draw call per active gear type)
 * - Pooled ground shadows (1 draw call) + hero aim ring (1 draw call)
 * - Pooled enemy/boss health bars with Hades-style white-drain ghost bar (2-3 draw calls when damaged, 0 when undamaged)
 */
export class ActorViewManager {
  public readonly group = new THREE.Group();
  public readonly rigPool: RigInstancedPool;
  public readonly gltfLib: GltfActorLibrary;
  private readonly gltfGroup = new THREE.Group();

  private readonly maxActors: number;
  private readonly theme: ArtThemeConfig;
  private readonly records = new Map<number, ActorViewRecord>();
  /** Client-side poses (presentationPose.ts). Downed and moving come from the player roster at each refresh, on the
   *  sim tick. Each state keeps the tick it began, so its one-shot clips play for their length. A revive is kept per
   *  reviver and expires on its own (the sim sends no event when a reviver leaves). */
  private readonly downedIds = new Set<number>();
  private readonly downedSince = new Map<number, number>();
  /** A downed player's anchor position and the tick it was taken: movement is measured over a window of ticks. */
  private readonly lastPos = new Map<number, { x: number; z: number; tick: number }>();
  private readonly movedTick = new Map<number, number>();
  private readonly revives = new Map<number, { targetId: number; startTick: number; duration?: number }>();
  private readonly kneelOutSince = new Map<number, number>();
  private readonly getUpSince = new Map<number, number>();
  /** The sim tick, set by the frame loop (setSimTick): every state's age is counted in these. */
  private simTick = 0;
  private cacheChannel: import('../sim/types').ReliquaryInfo | null = null;

  public setCacheChannel(cache: import('../sim/types').ReliquaryInfo | null): void {
    this.cacheChannel = cache;
  }
  private readonly gearBatches = new Map<string, GearBatch>();
  private readonly gearMat: THREE.MeshStandardMaterial;
  private readonly gltfWeaponMat: THREE.MeshStandardMaterial;

  // Ground shadows (1 draw call)
  private readonly shadowMesh: THREE.InstancedMesh;
  // Hero ground aim ring + forward chevron (1 draw call)
  private readonly aimGroup = new THREE.Group();
  private readonly aimMesh: THREE.Mesh;
  private readonly aimMat: THREE.MeshBasicMaterial;
  // Ally & rival player-bot ground team rings (1 draw call when bots present, 0 when solo)
  private readonly teamRingMesh: THREE.InstancedMesh;
  // Instanced enemy/boss/bot health bars (2 DCs when damaged, +1 DC during active white ghost drain)
  private readonly hpBackMesh: THREE.InstancedMesh;
  private readonly hpGhostMesh: THREE.InstancedMesh;
  private readonly hpFillMesh: THREE.InstancedMesh;
  // Epic 11: Rarity-tinted belt aura rings (1 DC max) + rival nameplate T1..T5 pills
  private readonly gearTierCue: GearTierCuePool;

  private heroId = -1;
  /** The local hero's squad (1..N), from its last seen snapshot; allies and rivals are relative to it. */
  private heroTeam = 1;
  private frostveil = false;
  private syncFrame = 0;
  private onGearSwap: GearSwapCallback | null = null;

  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScl = new THREE.Vector3();
  private readonly tmpCol = new THREE.Color();
  private readonly flatQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI * 0.5, 0, 0));
  private readonly frustum = new THREE.Frustum();
  private readonly projScreenMat = new THREE.Matrix4();
  private readonly cullSphere = new THREE.Sphere();

  constructor(
    parent?: THREE.Object3D,
    maxActors = 48,
    theme: ArtThemeConfig = getArtTheme('chiaroscuro'),
    initialModelPack: HeroModelPack = 'base'
  ) {
    this.maxActors = maxActors;
    this.theme = theme;
    this.group.name = 'ActorViewManager';

    this.rigPool = new RigInstancedPool(maxActors, theme);
    this.group.add(this.rigPool.group);

    this.gltfLib = new GltfActorLibrary(theme, initialModelPack);
    this.gltfGroup.name = 'GltfRiggedActors';
    this.group.add(this.gltfGroup);

    this.gearMat = createEmissiveInstancedMaterial({
      vertexColors: true,
      roughness: theme.id === 'vaultbreakers' ? 0.48 : 0.60,
      metalness: theme.id === 'vaultbreakers' ? 0.30 : 0.24,
      celStrength: theme.actorCelStrength,
      rimStrength: theme.gearRimStrength,
      rimColor: theme.gearRimColor,
      shadowTint: theme.shadowTint,
      flatShading: theme.actorFlatShading,
      variantTag: `gear_${theme.id}`,
    });

    // Dedicated non-instanced material for socketed GLTF weapon swaps (Arc Raiders weapon-only rule)
    this.gltfWeaponMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.45,
      metalness: 0.32,
      flatShading: true,
    });

    // Soft radial contact shadow disc (feathered AO grounding under every actor, 1 draw call)
    const shadowGeo = new THREE.PlaneGeometry(1.65, 1.65);
    const shadowTex = this.createContactShadowTexture();
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x05060b,
      map: shadowTex,
      transparent: true,
      opacity: shadowTex ? 0.78 : 0.45,
      depthWrite: false,
    });
    this.shadowMesh = new THREE.InstancedMesh(shadowGeo, shadowMat, maxActors);
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.count = 0;
    this.shadowMesh.visible = false;
    this.group.add(this.shadowMesh);

    // Hero PvP-clarity team ring + forward direction pointer (merged into 1 geometry = 1 DC)
    this.aimMat = new THREE.MeshBasicMaterial({
      color: theme.aimRingColor,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const aimGeo = this.buildAimIndicatorGeo();
    this.aimMesh = new THREE.Mesh(aimGeo, this.aimMat);
    this.aimMesh.frustumCulled = false;
    this.aimGroup.position.y = 0.035;
    this.aimGroup.add(this.aimMesh);
    this.aimGroup.visible = false;
    this.group.add(this.aimGroup);

    // Ally & Rival bot team rings (cyan for squadmates, crimson for rival raiders; 0 DCs when solo)
    const teamRingGeo = new THREE.RingGeometry(0.62, 0.76, 24);
    teamRingGeo.rotateX(-Math.PI * 0.5);
    const teamRingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.teamRingMesh = new THREE.InstancedMesh(teamRingGeo, teamRingMat, maxActors);
    this.teamRingMesh.frustumCulled = false;
    this.teamRingMesh.count = 0;
    this.teamRingMesh.visible = false;
    const initRingCol = new THREE.Color('#44d6c4');
    for (let i = 0; i < maxActors; i++) {
      this.teamRingMesh.setColorAt(i, initRingCol);
    }
    this.group.add(this.teamRingMesh);

    // Enemy/Boss 3D health bars (back + Hades white-drain ghost + foreground fill)
    const barGeo = new THREE.PlaneGeometry(1.0, 0.12);
    const barBackMat = new THREE.MeshBasicMaterial({
      color: 0x12141c,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const barGhostMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const barFillMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    // SPEC-0021 AC-70. Opaque draws always precede transparent ones in Three.
    // Keep the live fill in the same sorted pass as the backing and ghost.
    for (const layer of [barBackMat, barGhostMat, barFillMat]) {
      layer.transparent = true;
      layer.depthWrite = false;
      layer.forceSinglePass = true;
    }
    this.hpBackMesh = new THREE.InstancedMesh(barGeo, barBackMat, maxActors);
    // Two per actor (SPEC-0002): the white drain ghost and the green regen segment, so neither crowds the other out
    this.hpGhostMesh = new THREE.InstancedMesh(barGeo, barGhostMat, maxActors * 2);
    this.hpFillMesh = new THREE.InstancedMesh(barGeo, barFillMat, maxActors);
    this.hpBackMesh.renderOrder = 10;
    this.hpGhostMesh.renderOrder = 11;
    this.hpFillMesh.renderOrder = 12;
    this.hpBackMesh.frustumCulled = false;
    this.hpGhostMesh.frustumCulled = false;
    this.hpFillMesh.frustumCulled = false;
    this.hpBackMesh.count = 0;
    this.hpGhostMesh.count = 0;
    this.hpFillMesh.count = 0;
    this.hpBackMesh.visible = false;
    this.hpGhostMesh.visible = false;
    this.hpFillMesh.visible = false;
    const initFill = new THREE.Color(0xd93b3b);
    const initGhost = new THREE.Color(0xffffff);
    for (let i = 0; i < maxActors; i++) this.hpFillMesh.setColorAt(i, initFill);
    for (let i = 0; i < maxActors * 2; i++) this.hpGhostMesh.setColorAt(i, initGhost);
    this.group.add(this.hpBackMesh, this.hpGhostMesh, this.hpFillMesh);

    this.gearTierCue = new GearTierCuePool(maxActors);
    this.group.add(this.gearTierCue.mesh);

    if (parent) {
      parent.add(this.group);
    }
  }

  private createContactShadowTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, size * 0.08, half, half, half);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.92)');
    grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.52)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  private buildAimIndicatorGeo(): THREE.BufferGeometry {
    // Crisp team ring on XZ plane + forward chevron at +Z (sized for 2.05m heroic stance)
    const ring = new THREE.RingGeometry(0.66, 0.78, 28);
    ring.rotateX(-Math.PI * 0.5);
    const pos = ring.attributes.position;
    const arrowVerts = new Float32Array([
      -0.20, 0, 0.84,
      0.20, 0, 0.84,
      0.0, 0, 1.22,
    ]);
    const nonIdx = ring.toNonIndexed();
    ring.dispose();
    const basePos = nonIdx.attributes.position.array as Float32Array;
    const combined = new Float32Array(basePos.length + arrowVerts.length);
    combined.set(basePos, 0);
    combined.set(arrowVerts, basePos.length);
    nonIdx.dispose();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(combined, 3));
    geo.computeVertexNormals();
    void pos;
    return geo;
  }

  public setHeroId(heroId: number): void {
    this.heroId = heroId;
  }

  public setFrostveil(enabled: boolean): void {
    if (this.frostveil === enabled) return;
    this.frostveil = enabled;
    // Map changes can reuse actor IDs, including enemies currently outside LOS.
    // Keep visibility state and player models; rebuild only affected GLB clones.
    for (const rec of this.records.values()) {
      if (rec.gltf && elfRoleFor(rec.archetype)) {
        disposeGltfActorInstance(rec.gltf);
        rec.gltf = null;
      }
    }
  }

  public getHeroModelPack(): HeroModelPack {
    return this.gltfLib.getHeroModelPack();
  }

  public async setHeroModelPack(pack: HeroModelPack): Promise<void> {
    if (this.gltfLib.getHeroModelPack() === pack) return;
    this.gltfLib.setHeroModelPack(pack);
    await this.gltfLib.preloadHeroes();
    for (const rec of this.records.values()) {
      if (rec.archetype === 'knight' || rec.archetype === 'ranger' || rec.archetype === 'mage') {
        if (rec.gltf) {
          this.gltfGroup.remove(rec.gltf.root);
          disposeGltfActorInstance(rec.gltf);
          rec.gltf = null;
        }
        const scale = getActorScale(rec.kind);
        const isHero = rec.id === this.heroId;
        const inst = this.gltfLib.instantiate(rec.archetype, isHero || rec.kind === 'player' || rec.kind === 'z_archer' || rec.kind === 'wizard', scale, isHero);
        if (inst) {
          inst.root.visible = false; // Wait for sync to apply this frame's visibility and pose.
          this.gltfGroup.add(inst.root);
          rec.gltf = inst;
        }
      }
    }
  }

  public applyCorrections(
    corrections: ReadonlyArray<{ actor: number; dx: number; dy: number; dz: number; dyaw: number }>
  ): void {
    for (const c of corrections) {
      const rec = this.records.get(c.actor);
      if (!rec) continue;
      rec.corrOx += c.dx;
      rec.corrOy += c.dy;
      rec.corrOz += c.dz;
      rec.corrOyaw += c.dyaw;
      const distSq = rec.corrOx * rec.corrOx + rec.corrOy * rec.corrOy + rec.corrOz * rec.corrOz;
      if (distSq > CORRECTION_SNAP_DIST_SQ) {
        rec.corrOx = 0;
        rec.corrOy = 0;
        rec.corrOz = 0;
        rec.corrOyaw = 0;
      }
    }
  }

  public clearCorrections(): void {
    for (const rec of this.records.values()) {
      rec.corrOx = 0;
      rec.corrOy = 0;
      rec.corrOz = 0;
      rec.corrOyaw = 0;
    }
  }

  /**
   * Epic 1 & 7: Assigns a zero-stat cosmetic skin to an actor and applies its palette
   * to both the rigged GLTF model and procedural fallback rig without affecting equipment stats.
   */
  public setActorSkin(actorId: number, skinId: string): void {
    const rec = this.records.get(actorId);
    if (!rec) return;
    rec.skinId = skinId;
    const skin = getSkinById(skinId);
    if (skin) {
      rec.palette = {
        ...getActorPalette(rec.kind),
        armor: skin.palette.primary,
        cloth: skin.palette.primary,
        cape: skin.palette.secondary,
        belt: skin.palette.accent,
        pauldron: skin.palette.accent,
        eye: skin.palette.emissiveTint,
      };
    }
    if (rec.gltf) {
      applyGltfActorSkin(rec.gltf, skinId);
    }
  }

  public getActorSkin(actorId: number): string {
    return this.records.get(actorId)?.skinId ?? '';
  }

  public async preloadCharacters(): Promise<void> {
    await this.gltfLib.preloadCore();
  }

  public setOnGearSwap(cb: GearSwapCallback | null): void {
    this.onGearSwap = cb;
  }

  /** The sim tick, from the frame loop, before sync: the clock every pose state's age is counted on. */
  public setSimTick(tick: number): void {
    this.simTick = tick;
  }

  /** The player went down (EV.DOWN at this tick): Down_Fall plays from here. */
  public markDown(actorId: number, tick: number): void {
    this.downedSince.set(actorId, tick);
    this.movedTick.delete(actorId);
    this.lastPos.delete(actorId);
  }

  /** Each client-side pose source refreshed from the roster: who is downed, and revives whose target is no longer
   *  downed or whose channel has run out. */
  public setRosterState(
    players: ReadonlyArray<{ actorId: number; downed: boolean; alive: boolean }>,
    tick: number,
    reviveChannelTicks: number
  ): void {
    this.downedIds.clear();
    for (const p of players) if (p.downed && p.alive) this.downedIds.add(p.actorId);
    for (const id of [...this.downedSince.keys()]) {
      if (this.downedIds.has(id)) continue;
      this.downedSince.delete(id);
      this.movedTick.delete(id);
      this.lastPos.delete(id);
    }
    for (const [reviver, r] of this.revives) {
      if (!this.downedIds.has(r.targetId) || !reviveLive(r.startTick, tick, r.duration || reviveChannelTicks)) this.revives.delete(reviver);
    }
  }

  /** The client-side pose of one actor this frame: each state's age in ticks, from the roster tick. */
  private presentationPoseFor(actor: ActorSnapshot): PresentationPose {
    const downed = this.downedIds.has(actor.id);
    if (downed) {
      // Movement is read from the snapshot each frame: a downed player that moved since last seen is crawling.
      const anchor = this.lastPos.get(actor.id);
      if (!anchor) {
        this.lastPos.set(actor.id, { x: actor.x, z: actor.z, tick: this.simTick });
      } else if (this.simTick - anchor.tick >= MOVE_SAMPLE_TICKS) {
        if (Math.hypot(actor.x - anchor.x, actor.z - anchor.z) > MOVED_EPS_M) this.movedTick.set(actor.id, this.simTick);
        this.lastPos.set(actor.id, { x: actor.x, z: actor.z, tick: this.simTick });
      }
    }
    const age = (m: Map<number, number>): number | null => {
      const t = m.get(actor.id);
      return t === undefined ? null : Math.max(0, this.simTick - t);
    };
    const reviveStart = this.revives.get(actor.id)?.startTick;
    // Reuse the kneeling interaction pose only. Never create a revival target or a ring.
    const unlocking = this.cacheChannel?.channeller === actor.id ? this.cacheChannel : null;
    const moved = this.movedTick.get(actor.id);
    return {
      downed,
      ticksDowned: age(this.downedSince) ?? 0,
      crawling: downed && moved !== undefined && this.simTick - moved <= CRAWL_HOLD_TICKS,
      beingRevived: downed && this.isBeingRevived(actor.id),
      reviving: reviveStart !== undefined || Boolean(unlocking),
      ticksReviving: unlocking?.progressTicks ?? (reviveStart === undefined ? 0 : Math.max(0, this.simTick - reviveStart)),
      ticksKneelingOut: age(this.kneelOutSince),
      ticksGetUp: age(this.getUpSince),
    };
  }

  private isBeingRevived(targetId: number): boolean {
    for (const r of this.revives.values()) if (r.targetId === targetId) return true;
    return false;
  }

  /** The targets some reviver is channelling on right now. */
  public revivalTargets(): Set<number> {
    return new Set([...this.revives.values()].map((r) => r.targetId));
  }

  /** The reviver starts kneeling into the channel on `targetId` (EV.REVIVE, at the sim tick it started). */
  public startRevive(reviverId: number, targetId: number, startTick: number, duration?: number): void {
    this.revives.set(reviverId, { targetId, startTick, duration });
    this.kneelOutSince.delete(reviverId);
  }

  /** The channel ended, completed or interrupted (EV.REVIVE_END): the reviver kneels out from this tick. */
  public endRevive(reviverId: number, tick: number): void {
    this.revives.delete(reviverId);
    this.kneelOutSince.set(reviverId, tick);
  }

  /** The target stood up (EV.REVIVED) at this tick: Get_Up plays for its length. */
  public markGetUp(actorId: number, tick: number): void {
    this.getUpSince.set(actorId, tick);
  }

  /** A new raid: drop every pose, so nothing from the last raid (ids restart) reaches the next. */
  public clearPresentation(): void {
    this.downedIds.clear();
    this.downedSince.clear();
    this.lastPos.clear();
    this.movedTick.clear();
    this.revives.clear();
    this.kneelOutSince.clear();
    this.getUpSince.clear();
    this.simTick = 0;
  }

  public setActorVisibility(actorId: number, visible: boolean, alpha = 1.0): void {
    const rec = this.records.get(actorId);
    if (!rec) return;
    rec.visible = visible;
    rec.alpha = visible ? Math.max(0, Math.min(1, alpha)) : 0;
  }

  private hideActor(rec: ActorViewRecord): void {
    rec.motion?.reset();
    if (rec.gltf?.root.visible) {
      rec.gltf.root.visible = false;
      resetGltfActorSmoothing(rec.gltf);
    }
    // A reveal must not replay an old impact or freeze the actor in a previous pose.
    rec.hitFlashFrames = rec.hitstopLeft = rec.recoilPitch = rec.impactSquash = 0;
    rec.frozenPose = null;
  }

  public triggerHitFlash(actorId: number, frames = 2, recoilStrength = -0.35): void {
    const rec = this.records.get(actorId);
    if (!rec) return;
    if (feelTrace.on) traceEmit('vfx', 'hit_flash', actorId, { frames });
    rec.hitFlashFrames = Math.max(rec.hitFlashFrames, frames);
    rec.recoilPitch = recoilStrength;
    // Synchronized impact squash/stretch scale punch (0..1, damped over 0.12s)
    const squashAmt = Math.min(1.0, Math.max(0.55, Math.abs(recoilStrength) / 0.42));
    rec.impactSquash = Math.max(rec.impactSquash, squashAmt);
    rec.impactSquashElapsed = 0;
  }

  public triggerHitstop(actorId: number, tier: HitstopTier): void {
    const rec = this.records.get(actorId);
    if (!rec) return;
    if (feelTrace.on) traceEmit('vfx', `hitstop:${tier}`, actorId);
    rec.hitstopLeft = Math.max(rec.hitstopLeft, HITSTOP_SECONDS[tier]);
  }

  /** Read the active action after sync. Only the standard rigs share contact markers. */
  public heroStride(): THREE.AnimationAction | 'fallback' | null {
    if (this.downedIds.has(this.heroId)) return null;
    const instance = this.records.get(this.heroId)?.gltf;
    if (!instance) return 'fallback';
    if (!instance.root.visible) return null;
    if (!instance.standardRig) return 'fallback';
    return instance.actions.get(instance.activeClipName) ?? null;
  }

  public getActorRig(actorId: number): ActorRig | undefined {
    return this.records.get(actorId)?.rig;
  }

  public getWeaponTipPos(actorId: number, out = new THREE.Vector3()): THREE.Vector3 | null {
    const rec = this.records.get(actorId);
    if (!rec) return null;
    if (rec.gltf?.rightHandBone && rec.gltf.root.visible) {
      if (rec.gltf.heroRig) return getHeroWeaponTip(rec.gltf, out);
      rec.gltf.root.updateMatrixWorld(true);
      rec.gltf.rightHandBone.getWorldPosition(out);
      if (
        !rec.gltf.rightHandBone.name.includes('Barrel') &&
        !rec.gltf.rightHandBone.name.includes('Weapon_1')
      ) {
        out.y += 0.35;
      }
      return out;
    }
    if (rec.motion?.kind === 'z_archer' && !rec.frozenPose) {
      return rec.rig.offhandSocket.localToWorld(out.set(0, 0, 0));
    }
    return getWeaponTipWorldPos(rec.rig, out);
  }

  private getOrCreateGearBatch(gearKey: string): GearBatch | null {
    let batch = this.gearBatches.get(gearKey);
    if (batch) return batch;
    const srcGeo = getGearMeshByKey(gearKey);
    if (!srcGeo) return null;

    // Clone geometry so each instanced mesh owns its own dynamic aInstEmissive buffer
    const geo = srcGeo.clone();
    const cap = Math.min(this.maxActors, 24);
    const emissiveData = new Float32Array(cap * 4);
    const emissiveAttr = new THREE.InstancedBufferAttribute(emissiveData, 4);
    emissiveAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aInstEmissive', emissiveAttr);

    const mesh = new THREE.InstancedMesh(geo, this.gearMat, cap);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    this.group.add(mesh);

    batch = { mesh, emissiveAttr, emissiveData, count: 0, capacity: cap };
    this.gearBatches.set(gearKey, batch);
    return batch;
  }

  private pushGear(
    gearKey: string,
    socketWorld: THREE.Matrix4,
    er: number,
    eg: number,
    eb: number,
    ea: number
  ): void {
    if (!gearKey) return;
    const batch = this.getOrCreateGearBatch(gearKey);
    if (!batch || batch.count >= batch.capacity) return;

    const idx = batch.count;
    batch.mesh.setMatrixAt(idx, socketWorld);
    const o = idx * 4;
    batch.emissiveData[o] = er;
    batch.emissiveData[o + 1] = eg;
    batch.emissiveData[o + 2] = eb;
    batch.emissiveData[o + 3] = ea;
    batch.count = idx + 1;
  }

  private getOrCreateRecord(actor: ActorSnapshot): ActorViewRecord {
    let rec = this.records.get(actor.id);
    if (rec && rec.kind === actor.kind) {
      return rec;
    }
    if (rec?.gltf) {
      disposeGltfActorInstance(rec.gltf);
    }

    const scale = getActorScale(actor.kind);
    const rig = createActorRig(actor.kind, scale);
    const palette = getActorPalette(actor.kind, this.theme.id);
    const archetype = resolveActorArchetype(actor.kind);
    const heroKind = heroClass(actor);

    const classMeta = CLASS_META[actor.kind as PlayerClassId];
    const starterWeaponId = classMeta?.starterWeapon ?? '';
    const starterWeaponKey = resolveGearKey(starterWeaponId, 'weapon', actor.kind);
    const weaponKey = starterWeaponKey;
    const offhandKey = resolveGearKey('', 'offhand', actor.kind);
    const headKey = resolveGearKey('', 'head', actor.kind);
    rig.weaponTipLocalY = getWeaponTipLength(starterWeaponId, actor.kind);

    rec = {
      id: actor.id,
      kind: actor.kind,
      skinId: `${actor.kind}:default`,
      rig,
      motion: heroKind ? new HeroMotion(heroKind) : null,
      palette,
      archetype,
      gltf: null,
      weaponKey,
      starterWeaponKey,
      offhandKey,
      headKey,
      lastWornWeapon: starterWeaponId,
      hitFlashFrames: 0,
      hitstopLeft: 0,
      recoilPitch: 0,
      impactSquash: 0,
      impactSquashElapsed: 0,
      ghostHp: actor.hp,
      ghostHoldLeft: 0,
      lastHp: actor.hp,
      visible: true,
      alpha: 1.0,
      frozenPose: null,
      koElapsed: 0,
      lastSeenFrame: this.syncFrame,
      corrOx: 0,
      corrOy: 0,
      corrOz: 0,
      corrOyaw: 0,
    };
    this.records.set(actor.id, rec);
    return rec;
  }

  /**
   * Epic 1 (Arc Raiders rule): Only the equipped weapon visually swaps on player characters.
   * Equipped armor/helm/accessories affect stats in combat_core without altering character body/skin visuals.
   */
  private syncPlayerWeapon(
    rec: ActorViewRecord,
    actor: ActorSnapshot,
    wornWeaponId: string,
    emitBurst: boolean
  ): void {
    const classMeta = CLASS_META[actor.kind as PlayerClassId];
    const effWeapon = wornWeaponId || classMeta?.starterWeapon || '';
    const nextWeaponKey = resolveGearKey(effWeapon, 'weapon', actor.kind);

    if (emitBurst && rec.lastWornWeapon && wornWeaponId && wornWeaponId !== rec.lastWornWeapon) {
      const col = getGearDisplayColor(wornWeaponId, 'weapon', actor.kind);
      this.onGearSwap?.(actor.x, actor.y + 1.15, actor.z, col, 'weapon', wornWeaponId);
    }

    rec.lastWornWeapon = effWeapon;
    rec.weaponKey = nextWeaponKey;
    rec.offhandKey = '';
    rec.headKey = '';
    rec.rig.weaponTipLocalY = getWeaponTipLength(effWeapon, actor.kind);
  }

  public sync(
    actors: ActorSnapshot[],
    dt: number,
    elapsedTime: number,
    heroInventory?: HeroInventoryInfo | null,
    camera?: THREE.Camera | null,
    playerWeapons?: Map<number, string>,
    visibility?: ReadonlyMap<number, number>,
    viewer?: Pick<ActorSnapshot, 'x' | 'z'> | null
  ): void {
    this.syncFrame++;
    if (this.heroId >= 0) {
      for (const a of actors) {
        if (a.id === this.heroId) {
          if (a.team >= 1) this.heroTeam = a.team;
          break;
        }
      }
    }
    this.rigPool.beginFrame();
    this.gearTierCue.beginFrame();
    for (const b of this.gearBatches.values()) {
      b.count = 0;
    }

    let shadowCount = 0;
    let teamRingCount = 0;
    let hpCount = 0;
    let hpGhostCount = 0;
    let heroAimVisible = false;

    const camQuat = camera ? camera.quaternion : this.tmpQuat.identity();
    let hasFrustum = false;
    if (camera) {
      camera.updateMatrixWorld();
      this.projScreenMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.projScreenMat);
      hasFrustum = true;
    }

    for (const actor of actors) {
      if (!actor.active) continue;

      const rec = this.getOrCreateRecord(actor);
      rec.lastSeenFrame = this.syncFrame;

      const isHero = this.heroId >= 0 ? actor.id === this.heroId : actor.team === 1;
      const isPlayerActor = actor.team >= 1;
      // SPEC-0021 AC-8: use the current view even on the first frame of a new or replaced record.
      const alpha = visibility ? (visibility.get(actor.id) ?? 0) : isHero ? 1.0 : rec.visible ? rec.alpha : 0;

      // Decay misprediction rollback smoothing offsets linearly over 0.10s (poses/net.json blend_ticks = 6)
      if (rec.corrOx !== 0 || rec.corrOy !== 0 || rec.corrOz !== 0 || rec.corrOyaw !== 0) {
        const decay = Math.max(0, 1 - dt / CORRECTION_BLEND_DURATION);
        rec.corrOx *= decay;
        rec.corrOy *= decay;
        rec.corrOz *= decay;
        rec.corrOyaw *= decay;
        if (
          Math.abs(rec.corrOx) < 1e-4 &&
          Math.abs(rec.corrOy) < 1e-4 &&
          Math.abs(rec.corrOz) < 1e-4 &&
          Math.abs(rec.corrOyaw) < 1e-4
        ) {
          rec.corrOx = 0;
          rec.corrOy = 0;
          rec.corrOz = 0;
          rec.corrOyaw = 0;
        }
      }

      // Position & facing (local +Z = forward, matches atan2(faceX, faceZ))
      const rx = actor.x + rec.corrOx;
      const ry = actor.y + rec.corrOy;
      const rz = actor.z + rec.corrOz;
      const yaw = Math.atan2(actor.faceX, actor.faceZ) + rec.corrOyaw;
      rec.rig.root.position.set(rx, ry, rz);
      rec.rig.root.rotation.set(0, yaw, 0);

      // Update KO fall animation
      if (actor.ko) {
        rec.koElapsed += dt;
      } else {
        rec.koElapsed = 0;
      }

      // Early LOS occlusion + camera frustum culling BEFORE pose/rig math for offscreen/unseen actors
      let offscreen = false;
      if (hasFrustum && !isHero) {
        this.cullSphere.set(this.tmpPos.set(rx, ry + 1.0, rz), 1.35 * rec.rig.scale);
        offscreen = !this.frustum.intersectsSphere(this.cullSphere);
      }
      const hidden = alpha < 0.05 || offscreen || (actor.ko && rec.koElapsed > 2.2);
      // Track hidden equipment changes silently so a reveal does not replay the swap.
      if (isHero && heroInventory) {
        this.syncPlayerWeapon(rec, actor, heroInventory.worn.weapon ?? '', !hidden);
      } else if (isPlayerActor && playerWeapons?.has(actor.id)) {
        this.syncPlayerWeapon(rec, actor, playerWeapons.get(actor.id) ?? '', false);
      }
      if (hidden) {
        this.hideActor(rec);
        rec.lastHp = actor.hp;
        rec.ghostHp = actor.hp;
        continue;
      }

      // Update recoil pitch damping
      rec.recoilPitch *= Math.exp(-dt * 14);
      if (Math.abs(rec.recoilPitch) < 0.002) rec.recoilPitch = 0;

      // Update Hades-style impact squash/stretch scale punch (0.12s elastic damped rebound)
      if (rec.impactSquash > 0.001 && !actor.ko) {
        rec.impactSquashElapsed += dt;
        const u = rec.impactSquashElapsed / 0.12;
        if (u >= 1.0) {
          rec.impactSquash = 0;
          rec.impactSquashElapsed = 0;
          rec.rig.root.scale.setScalar(rec.rig.scale);
        } else {
          const env = Math.pow(1 - u, 1.35);
          const squash = rec.impactSquash * env * Math.cos(u * Math.PI * 1.35);
          const sXZ = rec.rig.scale * (1 + 0.18 * squash);
          const sY = rec.rig.scale * (1 - 0.14 * squash);
          rec.rig.root.scale.set(sXZ, sY, sXZ);
        }
      } else {
        rec.impactSquash = 0;
        rec.rig.root.scale.setScalar(rec.rig.scale);
      }

      // Update Hades-style white-drain ghost HP tracker (0.12s hold -> ~2.2x smooth drain)
      if (actor.hp < rec.lastHp) {
        rec.ghostHp = Math.max(rec.ghostHp, rec.lastHp);
        rec.ghostHoldLeft = 0.12;
      } else if (actor.hp > rec.lastHp) {
        rec.ghostHp = Math.max(rec.ghostHp, actor.hp);
      }
      rec.lastHp = actor.hp;

      if (rec.ghostHp > actor.hp) {
        if (rec.ghostHoldLeft > 0) {
          rec.ghostHoldLeft = Math.max(0, rec.ghostHoldLeft - dt);
        } else {
          const diff = rec.ghostHp - actor.hp;
          const drainStep = Math.max(actor.maxHp * 0.45, diff * 5.2) * dt;
          rec.ghostHp = Math.max(actor.hp, rec.ghostHp - drainStep);
        }
      } else {
        rec.ghostHp = actor.hp;
        rec.ghostHoldLeft = 0;
      }

      const frozen = rec.hitstopLeft > 0;
      if (frozen) rec.hitstopLeft = Math.max(0, rec.hitstopLeft - dt);
      const motion = rec.motion?.sample(actor, dt, frozen, yaw);
      let pose: MovePose | null = null;
      if (motion) {
        rec.frozenPose = null;
        rec.rig.root.rotation.y = motion.facing;
        applyHeroFallback(rec.rig, motion, rec.recoilPitch);
      } else {
        if (rec.motion) resetHeroFallback(rec.rig);
        pose = (frozen ? rec.frozenPose : null) ?? sampleMovePose(
          actor.moveName,
          actor.moveFrame,
          actor.moveDuration,
          actor.moveActiveStart,
          actor.moveActiveEnd,
          actor.heldMask,
          actor.reactPhase,
          actor.reactFrame,
          actor.walkSpeed,
          elapsedTime
        );
        if (!frozen) rec.frozenPose = pose;
      }

      // Apply KO collapse
      if (actor.ko && pose) {
        const fall = Math.min(1, rec.koElapsed / 0.35);
        pose = {
          ...pose,
          hipPitch: -1.48 * fall,
          hipY: -0.52 * fall,
          isPoiseWindow: false,
          isWindup: false,
        };
      }

      if (pose) applyPoseToRig(rec.rig, pose, rec.recoilPitch);

      // Hit-flash (2-frame pure white) and uninterruptible poise highlight
      const hitFlash = rec.hitFlashFrames > 0 ? 1.0 : 0.0;
      if (rec.hitFlashFrames > 0) {
        rec.hitFlashFrames--;
      }
      const poiseGlow = !actor.ko && pose?.isPoiseWindow ? 1.0 : 0.0;
      const isDummy = actor.kind.toLowerCase().includes('dummy');
      const elfRole = this.frostveil && actor.team === 0 ? elfRoleFor(rec.archetype) : null;

      // Prefer real rigged CC0 KayKit GLB character whenever loaded!
      if (rec.archetype && !rec.gltf) {
        const inst = this.gltfLib.instantiate(rec.archetype, isPlayerActor, rec.rig.scale, isHero, elfRole, actor.kind);
        if (inst) {
          applyGltfActorSkin(inst, rec.skinId);
          this.gltfGroup.add(inst.root);
          rec.gltf = inst;
        }
      }

      if (rec.gltf) {
        rec.gltf.root.visible = true;
        if (isHero && rec.gltf.isHeroic) {
          const classMeta = CLASS_META[actor.kind as PlayerClassId];
          const effW = rec.lastWornWeapon || classMeta?.starterWeapon || '';
          const effO = rec.offhandKey || classMeta?.starterShield || '';
          this.gltfLib.syncActorWeapons(rec.gltf, resolveHeroWeaponLoadout(effW, effO, actor.kind));
        } else if (isPlayerActor) {
          syncGltfActorWeapon(rec.gltf, rec.weaponKey, rec.starterWeaponKey, this.gltfWeaponMat);
        }
        const squashScale = {
          xz: rec.rig.root.scale.x / Math.max(0.01, rec.rig.scale),
          y: rec.rig.root.scale.y / Math.max(0.01, rec.rig.scale),
        };
        syncGltfActor(
          rec.gltf,
          actor,
          dt,
          motion ? frozen : rec.hitstopLeft > 0,
          hitFlash,
          poiseGlow,
          pose?.isWindup ?? false,
          squashScale,
          { x: rx, y: ry, z: rz, yaw },
          this.presentationPoseFor(actor),
          motion
        );
      } else {
        if (feelTrace.on) {
          const key = actor.moveName || (actor.reactPhase > 0 ? `react_${actor.reactPhase}` : actor.walkSpeed > 0.35 ? 'walk' : 'idle');
          traceAnim(actor.id, `rig:${key}`);
        }
        this.rigPool.pushActor(rec.rig, elfRole ? elfPalette : rec.palette, {
          hitFlash,
          poiseGlow,
          alpha,
          isDummy,
          customHead: !!elfRole,
          fitArms: !!motion,
        });

        // Push socketed gear (skip gear on collapsed KO bodies to keep scene crisp & save DCs)
        if (!actor.ko || elfRole) {
          let er = 0, eg = 0, eb = 0, ea = 0;
          if (hitFlash > 0.01) {
            er = 1; eg = 1; eb = 1; ea = hitFlash;
          } else if (poiseGlow > 0.01) {
            er = 0.847; eg = 0.925; eb = 1.0; ea = 0.68;
          }
          if (!actor.ko) {
            if (motion?.kind === 'z_archer') {
              this.pushGear(`${rec.weaponKey}_bare`, rec.rig.offhandSocket.matrixWorld, er, eg, eb, ea);
              if (motion.nocked) this.pushGear('hero_arrow', rec.rig.weaponSocket.matrixWorld, er, eg, eb, ea);
            } else {
              this.pushGear(rec.weaponKey, rec.rig.weaponSocket.matrixWorld, er, eg, eb, ea);
            }
            this.pushGear(rec.offhandKey, rec.rig.offhandSocket.matrixWorld, er, eg, eb, ea);
          }
          const head = elfRole ? `frostveil_${elfRole}` : rec.headKey;
          this.pushGear(head, rec.rig.headSocket.matrixWorld, er, eg, eb, ea);
        }
      }

      // Ground contact shadow
      if (shadowCount < this.maxActors) {
        const sScale = rec.rig.scale * (actor.ko ? 1.15 : 1.0);
        this.tmpPos.set(rx, ry + 0.03, rz);
        this.tmpScl.set(sScale, sScale, 1);
        this.tmpMat.compose(this.tmpPos, this.flatQuat, this.tmpScl);
        this.shadowMesh.setMatrixAt(shadowCount++, this.tmpMat);
      }

      // Hero ground aim indicator & Ally/Rival player-bot ground team rings
      if (isHero && !actor.ko) {
        heroAimVisible = true;
        this.aimGroup.position.set(rx, ry + 0.035, rz);
        this.aimGroup.rotation.y = yaw;
        const meta = CLASS_META[actor.kind as PlayerClassId];
        if (meta) {
          this.aimMat.color.set(meta.colorHex);
        }
      } else if (!isHero && isPlayerActor && !actor.ko && teamRingCount < this.maxActors) {
        const isAllyBot = actor.team === this.heroTeam;
        this.tmpPos.set(rx, ry + 0.035, rz);
        this.tmpScl.set(1, 1, 1);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat.identity(), this.tmpScl);
        this.teamRingMesh.setMatrixAt(teamRingCount, this.tmpMat);
        this.tmpCol.set(isAllyBot ? '#44d6c4' : '#ff5a52');
        this.teamRingMesh.setColorAt(teamRingCount, this.tmpCol);
        teamRingCount++;
      }

      const isBoss = actor.kind.toLowerCase().includes('bellwarden') || actor.kind.toLowerCase().includes('boss');
      const isAllyBot = !isHero && actor.team === this.heroTeam;
      const isRivalBot = !isHero && actor.team >= 1 && actor.team !== this.heroTeam;
      // Clear the swept crest and the Keeper's diadem without moving the belt aura.
      const headroom = elfRole ? 0.63 * rec.rig.scale : 0;
      const isElitePve =
        actor.kind.toLowerCase().includes('revenant') ||
        actor.kind.toLowerCase().includes('sentinel') ||
        actor.kind.toLowerCase().includes('brute');
      if (!actor.ko && (isPlayerActor || isBoss || isElitePve)) {
        const heroWornTiers =
          isHero && heroInventory?.wornItems
            ? Object.values(heroInventory.wornItems).map((it) => it.tier)
            : undefined;
        const eqWeapon = isHero
          ? heroInventory?.worn.weapon
          : playerWeapons?.get(actor.id) ?? rec.lastWornWeapon;
        const liveTier =
          actor.gearRarityMax && actor.gearRarityMax >= 1
            ? actor.gearRarityMax
            : actor.weaponRarity && actor.weaponRarity >= 1
              ? actor.weaponRarity
              : undefined;
        const gearTier = resolveGearRarityTier({
          tierOverride: liveTier,
          wornTiers: heroWornTiers,
          itemId: eqWeapon,
          actorKind: actor.kind,
        });
        // AC-69. The camera offset changes with the aspect ratio and zoom.
        // A visible actor must keep its badge at the same range on every screen.
        const eye = viewer ?? camera?.position;
        const inRange = !eye || (rx - eye.x) ** 2 + (rz - eye.z) ** 2 <= 44 * 44;
        const showNameplatePip = !isHero && (isRivalBot || isBoss || isElitePve) && inRange;
        this.gearTierCue.pushActor({
          actorId: actor.id,
          x: rx,
          y: ry,
          z: rz,
          scale: rec.rig.scale,
          tier: gearTier,
          showRing: isHero || isPlayerActor || isBoss,
          showNameplatePip,
          headroom,
          camera: camera ?? null,
        });
      }

      // Damaged enemy, boss, or active player-bot health bar (with Hades-style white-drain ghost bar)
      const showHpBar = !isHero && !actor.ko && actor.maxHp > 0 && (actor.hp < actor.maxHp || isBoss || isAllyBot || isRivalBot);
      if (showHpBar && hpCount < this.maxActors) {
        const ratio = Math.max(0, Math.min(1, actor.hp / actor.maxHp));
        const ghostRatio = Math.max(ratio, Math.min(1, rec.ghostHp / actor.maxHp));
        const barW = isBoss ? 1.9 : 1.05 * Math.min(1.3, rec.rig.scale);
        const barH = isBoss ? 1.05 : 0.72;
        const barY = ry + 2.15 * rec.rig.scale + headroom;

        // Background bar
        this.tmpPos.set(rx, barY, rz);
        this.tmpScl.set(barW + 0.08, isBoss ? 1.35 : 1.0, 1);
        this.tmpMat.compose(this.tmpPos, camQuat, this.tmpScl);
        this.hpBackMesh.setMatrixAt(hpCount, this.tmpMat);

        // SPEC-0002: a drinker's regen still to come, a pulsing green segment past the fill (allies and enemies read it)
        const regen = regenGhost(actor.hp, actor.maxHp, actor.regenHp ?? 0).ghost;
        if (regen > ratio + 0.003 && hpGhostCount < this.maxActors * 2) {
          const regenW = Math.max(0.02, barW * regen);
          this.tmpPos.set(-(barW - regenW) * 0.5, 0, 0.002).applyQuaternion(camQuat);
          this.tmpPos.x += rx;
          this.tmpPos.y += barY;
          this.tmpPos.z += rz;
          this.tmpScl.set(regenW, barH, 1);
          this.tmpMat.compose(this.tmpPos, camQuat, this.tmpScl);
          this.hpGhostMesh.setMatrixAt(hpGhostCount, this.tmpMat);
          this.tmpCol.set(REGEN_GREEN).multiplyScalar(0.75 + 0.25 * Math.sin(performance.now() * 0.006));
          this.hpGhostMesh.setColorAt(hpGhostCount, this.tmpCol);
          hpGhostCount++;
        }

        // White-drain ghost bar (only pushed while draining -> 0 DC at rest, +1 DC during drain!)
        if (ghostRatio > ratio + 0.003 && hpGhostCount < this.maxActors * 2) {
          const ghostW = Math.max(0.02, barW * ghostRatio);
          const ghostShift = -(barW - ghostW) * 0.5;
          this.tmpPos.set(ghostShift, 0, 0.003).applyQuaternion(camQuat);
          this.tmpPos.x += rx;
          this.tmpPos.y += barY;
          this.tmpPos.z += rz;
          this.tmpScl.set(ghostW, barH, 1);
          this.tmpMat.compose(this.tmpPos, camQuat, this.tmpScl);
          this.hpGhostMesh.setMatrixAt(hpGhostCount, this.tmpMat);
          this.tmpCol.set(rec.ghostHoldLeft > 0 ? '#ffffff' : '#ffeed8');
          this.hpGhostMesh.setColorAt(hpGhostCount, this.tmpCol);
          hpGhostCount++;
        }

        // Foreground fill bar (left-aligned along camera right axis)
        const fillW = Math.max(0.02, barW * ratio);
        const shift = -(barW - fillW) * 0.5;
        this.tmpPos.set(shift, 0, 0.006).applyQuaternion(camQuat);
        this.tmpPos.x += rx;
        this.tmpPos.y += barY;
        this.tmpPos.z += rz;
        this.tmpScl.set(fillW, barH, 1);
        this.tmpMat.compose(this.tmpPos, camQuat, this.tmpScl);
        this.hpFillMesh.setMatrixAt(hpCount, this.tmpMat);

        this.tmpCol.set(
          isAllyBot
            ? '#44d6c4'
            : isRivalBot
              ? '#ff6b4a'
              : isBoss
                ? '#ff5533'
                : ratio < 0.35
                  ? '#ff3b3b'
                  : '#e04f43'
        );
        this.hpFillMesh.setColorAt(hpCount, this.tmpCol);
        hpCount++;
      }
    }

    // Inactive and omitted actors leave the scene now. Keep the short record reuse window.
    for (const [id, rec] of this.records) {
      if (rec.lastSeenFrame !== this.syncFrame) this.hideActor(rec);
      if (rec.lastSeenFrame < this.syncFrame - 2) {
        if (rec.gltf) disposeGltfActorInstance(rec.gltf);
        this.records.delete(id);
      }
    }

    // Finalize all instanced batches
    this.rigPool.endFrame();

    for (const b of this.gearBatches.values()) {
      b.mesh.count = b.count;
      b.mesh.visible = b.count > 0;
      if (b.count > 0) {
        b.mesh.instanceMatrix.needsUpdate = true;
        b.emissiveAttr.needsUpdate = true;
      }
    }

    this.shadowMesh.count = shadowCount;
    this.shadowMesh.visible = shadowCount > 0;
    if (shadowCount > 0) this.shadowMesh.instanceMatrix.needsUpdate = true;

    this.aimGroup.visible = heroAimVisible;

    this.teamRingMesh.count = teamRingCount;
    this.teamRingMesh.visible = teamRingCount > 0;
    if (teamRingCount > 0) {
      this.teamRingMesh.instanceMatrix.needsUpdate = true;
      if (this.teamRingMesh.instanceColor) this.teamRingMesh.instanceColor.needsUpdate = true;
    }

    this.hpBackMesh.count = hpCount;
    this.hpGhostMesh.count = hpGhostCount;
    this.hpFillMesh.count = hpCount;
    this.hpBackMesh.visible = hpCount > 0;
    this.hpGhostMesh.visible = hpGhostCount > 0;
    this.hpFillMesh.visible = hpCount > 0;
    if (hpCount > 0) {
      this.hpBackMesh.instanceMatrix.needsUpdate = true;
      this.hpFillMesh.instanceMatrix.needsUpdate = true;
      if (this.hpFillMesh.instanceColor) this.hpFillMesh.instanceColor.needsUpdate = true;
    }
    if (hpGhostCount > 0) {
      this.hpGhostMesh.instanceMatrix.needsUpdate = true;
      if (this.hpGhostMesh.instanceColor) this.hpGhostMesh.instanceColor.needsUpdate = true;
    }
    this.gearTierCue.endFrame();
  }

  public getActorGearTier(actorId: number): CanonicalRarityId {
    return this.gearTierCue.getActorTier(actorId);
  }

  public getHeroMountedWeapons(): { right: string | null; left: string | null } {
    for (const rec of this.records.values()) {
      if (rec.id === this.heroId || (this.heroId < 0 && rec.gltf?.isHeroic)) {
        return {
          right: rec.gltf?.mountedRight?.weaponId ?? null,
          left: rec.gltf?.mountedLeft?.weaponId ?? null,
        };
      }
    }
    return { right: null, left: null };
  }

  public getDrawCallCount(): number {
    let dc = this.rigPool.getDrawCallCount();
    for (const b of this.gearBatches.values()) {
      if (b.mesh.visible && b.count > 0) dc++;
    }
    if (this.shadowMesh.visible) dc++;
    if (this.aimGroup.visible) dc++;
    if (this.teamRingMesh.visible) dc++;
    if (this.hpBackMesh.visible) dc++;
    if (this.hpGhostMesh.visible) dc++;
    if (this.hpFillMesh.visible) dc++;
    dc += this.gearTierCue.getDrawCallCount();
    return dc;
  }

  public dispose(): void {
    this.rigPool.dispose();
    this.gearTierCue.dispose();
    for (const b of this.gearBatches.values()) {
      b.mesh.geometry.dispose();
    }
    this.gearBatches.clear();
    this.gearMat.dispose();
    this.gltfWeaponMat.dispose();
    this.shadowMesh.geometry.dispose();
    (this.shadowMesh.material as THREE.Material).dispose();
    this.aimMesh.geometry.dispose();
    this.aimMat.dispose();
    this.teamRingMesh.geometry.dispose();
    (this.teamRingMesh.material as THREE.Material).dispose();
    this.hpBackMesh.geometry.dispose();
    (this.hpBackMesh.material as THREE.Material).dispose();
    (this.hpGhostMesh.material as THREE.Material).dispose();
    (this.hpFillMesh.material as THREE.Material).dispose();
    for (const rec of this.records.values()) {
      if (rec.gltf) disposeGltfActorInstance(rec.gltf);
    }
    this.gltfLib.dispose();
    this.records.clear();
  }
}
