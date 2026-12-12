import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { HELD, type ActorSnapshot } from '../sim/types';
import { applyChiaroscuroShader } from '../world/stylizedShader';
import { applyDeathsDoorShader } from '../world/deathsDoorShader';
import type { ArtThemeConfig } from '../world/artTheme';
import { getGearMeshByKey } from './gearCatalog';
import { getSkinById } from '../meta/skinsCatalog';
import {
  WeaponGltfLibrary,
  type HeroWeaponLoadout,
  type MountedWeaponInstance,
  type WeaponGlbId,
} from './weaponGltf';
import { ANIM_BLEND_ENABLED, ActorAnimBlender, isNockedArrowVisible, type AnimBlendFrame } from './animBlend';
import { syncLegacyClipPlayback } from './animLegacyPlayback';
import { ANIM_QA_ENABLED, recordAnimQaSample } from './animQa';
import { feelTrace, traceAnim } from '../trace/feelTrace';
import { DRINK_CLIP, presentationClip, type PresentationPose, SIM_TICKS_PER_SECOND } from './presentationPose';
import { FrostveilCostumes, type ElfRole } from './frostveilElves';
import { heroClips, type HeroMotion } from './heroMotion';
import { HeroRig } from './heroRig';

export type KayKitArchetype =
  | 'knight'
  | 'ranger'
  | 'mage'
  | 'barbarian'
  | 'skeleton_minion'
  | 'skeleton_warrior'
  | 'skeleton_mage';

interface LoadedTemplate {
  scene: THREE.Group;
  clips: Map<string, THREE.AnimationClip>;
}

export interface GltfActorInstance {
  archetype: KayKitArchetype;
  skinId: string;
  isHeroic: boolean;
  root: THREE.Group;
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: Map<string, THREE.AnimationAction>;
  materials: THREE.MeshStandardMaterial[];
  outlineMeshes: THREE.SkinnedMesh[];
  rightHandBone: THREE.Object3D | null;
  leftHandBone: THREE.Object3D | null;
  mountedRight: MountedWeaponInstance | null;
  mountedLeft: MountedWeaponInstance | null;
  weaponAttachBone: THREE.Object3D | null;
  defaultWeaponNode: THREE.Object3D | null;
  swappedWeaponMesh: THREE.Mesh | null;
  activeWeaponKey: string;
  rangedArrowNode: THREE.Object3D | null;
  activeClipName: string;
  /** Blended clip playback + smoothed facing state (created lazily; unused with ?animblend=0). */
  blend: ActorAnimBlender | null;
  heroRig: HeroRig | null;
  baseScale: number;
  koPlayed: boolean;
}

export type HeroModelPack = 'league' | 'base';

export function resolveHeroModelPack(raw?: string | null): HeroModelPack {
  const s = (raw ?? '').trim().toLowerCase();
  if (s === 'league' || s === 'lol') return 'league';
  return 'base';
}

const ARCHETYPE_URLS: Record<KayKitArchetype, string> = {
  knight: './models/actors/knight.glb',
  ranger: './models/actors/ranger.glb',
  mage: './models/actors/mage.glb',
  barbarian: './models/actors/barbarian.glb',
  skeleton_minion: './models/actors/skeleton_minion.glb',
  skeleton_warrior: './models/actors/skeleton_warrior.glb',
  skeleton_mage: './models/actors/skeleton_mage.glb',
};

const LEAGUE_HEROIC_URLS: Partial<Record<KayKitArchetype, string>> = {
  knight: './models/actors/sentinel_riven.glb',
  ranger: './models/actors/caitlyn.glb',
  mage: './models/actors/final_boss_veigar.glb',
  skeleton_minion: './models/actors/skeleton_minion_heroic.glb',
  skeleton_warrior: './models/actors/skeleton_warrior_heroic.glb',
  skeleton_mage: './models/actors/skeleton_mage_heroic.glb',
  barbarian: './models/actors/barbarian_heroic.glb',
};

const BASE_HEROIC_URLS: Partial<Record<KayKitArchetype, string>> = {
  knight: './models/actors/knight_heroic.glb',
  ranger: './models/actors/ranger_heroic.glb',
  mage: './models/actors/mage_heroic.glb',
  skeleton_minion: './models/actors/skeleton_minion_heroic.glb',
  skeleton_warrior: './models/actors/skeleton_warrior_heroic.glb',
  skeleton_mage: './models/actors/skeleton_mage_heroic.glb',
  barbarian: './models/actors/barbarian_heroic.glb',
};

const DEATHS_DOOR_ARCHETYPE_URLS: Record<KayKitArchetype, string> = {
  knight: './assets_v2/characters/knight.glb',
  ranger: './assets_v2/characters/ranger.glb',
  mage: './assets_v2/characters/mage.glb',
  barbarian: './assets_v2/characters/barbarian.glb',
  skeleton_minion: './assets_v2/characters/skeleton_minion.glb',
  skeleton_warrior: './assets_v2/characters/skeleton_warrior.glb',
  skeleton_mage: './assets_v2/characters/skeleton_mage.glb',
};

/** Resolve Riftide actor kind string to the matching CC0 KayKit rigged GLB archetype. */
export function resolveActorArchetype(kind: string): KayKitArchetype | null {
  const k = kind.toLowerCase();
  if (k.includes('dummy')) return null; // Keep wooden training dummy on primitive rig
  if (k === 'player' || k.includes('knight') || k.includes('paladin')) return 'knight';
  if (k.includes('archer') || k.includes('ranger') || k.includes('rogue')) return 'ranger';
  if (k.includes('wizard') || k.includes('mage')) {
    return k.includes('skeleton') || k.includes('flare') || k.includes('caster')
      ? 'skeleton_mage'
      : 'mage';
  }
  if (k.includes('bellwarden') || k.includes('boss')) return 'barbarian';
  if (k.includes('bulwark') || k.includes('warrior') || k.includes('heavy')) return 'skeleton_warrior';
  if (k.includes('lamp') || k.includes('flare') || k.includes('pyro') || k.includes('caster')) {
    return 'skeleton_mage';
  }
  if (k.includes('grunt') || k.includes('wretch') || k.includes('skeleton')) return 'skeleton_minion';
  return 'skeleton_minion';
}

/**
 * Create a skinned inverted-hull comic ink outline material that pushes vertices
 * smoothly along their skinned normals (zero floating parts during animation!).
 */
function createSkinnedOutlineMaterial(colorHex: string, thickness: number): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(colorHex),
    side: THREE.BackSide,
  });
  mat.customProgramCacheKey = () => `riftide-skinned-ink-v2-${colorHex}-${thickness.toFixed(4)}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineThick = { value: thickness };
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      '#include <common>\nuniform float uOutlineThick;'
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvec3 safeInkN = length( objectNormal ) > 1e-4 ? normalize( objectNormal ) : vec3( 0.0, 1.0, 0.0 );\ntransformed += safeInkN * uOutlineThick;'
    );
  };
  return mat;
}

/**
 * Ensures every imported GLB mesh has finite, unit-length vertex normals so
 * skinned outlines and HalfFloat HDR UnrealBloomPass never emit/smear NaNs.
 */
function sanitizeImportedGltfScene(scene: THREE.Object3D): void {
  scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry as THREE.BufferGeometry | undefined;
    if (!geom) return;
    let normalAttr = geom.getAttribute('normal') as THREE.BufferAttribute | undefined;
    if (!normalAttr) {
      geom.computeVertexNormals();
      normalAttr = geom.getAttribute('normal') as THREE.BufferAttribute | undefined;
    }
    if (!normalAttr) return;
    let mutated = false;
    for (let i = 0; i < normalAttr.count; i++) {
      const nx = normalAttr.getX(i);
      const ny = normalAttr.getY(i);
      const nz = normalAttr.getZ(i);
      const lenSq = nx * nx + ny * ny + nz * nz;
      if (!Number.isFinite(lenSq) || lenSq < 1e-6) {
        normalAttr.setXYZ(i, 0, 1, 0);
        mutated = true;
      } else if (Math.abs(lenSq - 1.0) > 0.02) {
        const inv = 1.0 / Math.sqrt(lenSq);
        normalAttr.setXYZ(i, nx * inv, ny * inv, nz * inv);
        mutated = true;
      }
    }
    if (mutated) {
      normalAttr.needsUpdate = true;
    }
  });
}

/**
 * Loads, caches, and instantiates CC0 KayKit rigged GLB characters with
 * Riftide's Style A Chiaroscuro Torch-Ink / Style B Painterly PBR shaders.
 */
export class GltfActorLibrary {
  private readonly loader = new GLTFLoader();
  private readonly templates = new Map<string, LoadedTemplate>();
  private readonly inflight = new Map<string, Promise<LoadedTemplate | null>>();
  private readonly frostveil = new FrostveilCostumes();
  private readonly theme: ArtThemeConfig;
  private readonly outlineMat: THREE.MeshBasicMaterial | null;
  public readonly weapons: WeaponGltfLibrary;
  private heroModelPack: HeroModelPack;

  constructor(theme: ArtThemeConfig, initialPack: HeroModelPack = 'base') {
    this.theme = theme;
    this.weapons = new WeaponGltfLibrary(theme);
    this.heroModelPack = initialPack;
    this.outlineMat = theme.actorInkOutlines
      ? createSkinnedOutlineMaterial(theme.actorOutlineColor, 0.024)
      : null;
  }

  public getHeroModelPack(): HeroModelPack {
    return this.heroModelPack;
  }

  public setHeroModelPack(pack: HeroModelPack): void {
    this.heroModelPack = pack;
  }

  private cacheKey(archetype: KayKitArchetype): string {
    if (archetype === 'knight' || archetype === 'ranger' || archetype === 'mage') {
      return `${archetype}:${this.heroModelPack}`;
    }
    return archetype;
  }

  public isLoaded(archetype: KayKitArchetype): boolean {
    return this.templates.has(this.cacheKey(archetype));
  }

  public requestLoad(archetype: KayKitArchetype): Promise<LoadedTemplate | null> {
    if (typeof window === 'undefined' || typeof fetch === 'undefined') {
      return Promise.resolve(null);
    }
    const key = this.cacheKey(archetype);
    const existing = this.templates.get(key);
    if (existing) return Promise.resolve(existing);
    const pending = this.inflight.get(key);
    if (pending) return pending;

    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const useProceduralV2 = params?.get('v2chars') === '1';
    const forceKayKit = params?.get('kaykit') === '1';
    const packUrls = this.heroModelPack === 'league' ? LEAGUE_HEROIC_URLS : BASE_HEROIC_URLS;
    const heroicUrl = !forceKayKit && !useProceduralV2 ? packUrls[archetype] : undefined;
    const primaryUrl =
      this.theme.id === 'deaths_door' && useProceduralV2
        ? DEATHS_DOOR_ARCHETYPE_URLS[archetype]
        : heroicUrl ?? ARCHETYPE_URLS[archetype];
    const fallbackUrl = ARCHETYPE_URLS[archetype];

    const promise = this.loader
      .loadAsync(primaryUrl)
      .catch(() => (primaryUrl !== fallbackUrl ? this.loader.loadAsync(fallbackUrl) : Promise.reject()))
      .then((gltf) => {
        sanitizeImportedGltfScene(gltf.scene);
        const clips = new Map<string, THREE.AnimationClip>();
        for (const clip of gltf.animations) {
          clips.set(clip.name, clip);
        }
        const tpl: LoadedTemplate = { scene: gltf.scene, clips };
        this.templates.set(key, tpl);
        this.inflight.delete(key);
        return tpl;
      })
      .catch(() => {
        this.inflight.delete(key);
        return null;
      });
    this.inflight.set(key, promise);
    return promise;
  }

  public async preloadCore(): Promise<void> {
    const archetypes: KayKitArchetype[] = [
      'knight',
      'ranger',
      'mage',
      'skeleton_minion',
      'skeleton_warrior',
      'skeleton_mage',
      'barbarian',
    ];
    await Promise.all([
      ...archetypes.map((a) => this.requestLoad(a)),
      this.weapons.preloadCore(),
    ]);
  }

  public async preloadHeroes(): Promise<void> {
    await Promise.all(
      (['knight', 'ranger', 'mage'] as KayKitArchetype[]).map((a) => this.requestLoad(a))
    );
  }

  public instantiate(
    archetype: KayKitArchetype,
    isHero: boolean,
    actorScale: number,
    isLocalHero = isHero,
    elfRole: ElfRole | null = null
  ): GltfActorInstance | null {
    const tpl = this.templates.get(this.cacheKey(archetype));
    if (!tpl) {
      void this.requestLoad(archetype);
      return null;
    }

    const cloned = SkeletonUtils.clone(tpl.scene);
    const root = new THREE.Group();
    root.name = `gltf_${archetype}`;

    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const useProceduralV2 = params?.get('v2chars') === '1';
    const forceKayKit = params?.get('kaykit') === '1';
    const packUrls = this.heroModelPack === 'league' ? LEAGUE_HEROIC_URLS : BASE_HEROIC_URLS;
    const isHeroic = !forceKayKit && !useProceduralV2 && Boolean(packUrls[archetype]);
    // Normalize heroic characters & Rupture Revenant enemies cleanly against actorScale multipliers
    const heroicScaleFactor = !isHeroic
      ? this.theme.id === 'deaths_door' && useProceduralV2
        ? 1.0
        : 0.90
      : archetype === 'barbarian'
        ? 0.86
        : archetype === 'skeleton_warrior'
          ? 0.90
          : archetype === 'skeleton_mage'
            ? 1.04
            : 1.14;
    const baseScale = heroicScaleFactor * actorScale;
    cloned.scale.setScalar(baseScale);
    root.add(cloned);

    const materials: THREE.MeshStandardMaterial[] = [];
    const outlineMeshes: THREE.SkinnedMesh[] = [];
    const skinnedToOutline: THREE.SkinnedMesh[] = [];
    let rightHandBone: THREE.Object3D | null = null;
    let leftHandBone: THREE.Object3D | null = null;
    let defaultWeaponNode: THREE.Object3D | null = null;
    let rangedArrowNode: THREE.Object3D | null = null;

    cloned.traverse((obj) => {
      const lowerName = obj.name.toLowerCase();
      const normName = lowerName.replace(/[^a-z0-9]/g, '');
      if (obj.name === 'Buffbone_Cstm_Rifle_Barrel_Loc' || obj.name === 'Buffbone_Glb_Weapon_1') {
        rightHandBone = obj;
      } else if (normName === 'handslotr' || (!rightHandBone && (normName === 'handr' || obj.name === 'R_Hand'))) {
        rightHandBone = obj;
      }
      if (normName === 'handslotl' || (!leftHandBone && normName === 'handl')) {
        leftHandBone = obj;
      }
      if (
        lowerName === 'weapon_crimson_runeblade' ||
        lowerName === 'weapon_huntress_bow' ||
        lowerName === 'weapon_arcane_staff'
      ) {
        defaultWeaponNode = obj;
      }
      if (lowerName.includes('huntress_arrow')) {
        rangedArrowNode = obj;
        obj.visible = false; // Passive carry: hide nocked arrow until actively drawing/shooting!
      }
      if (!(obj instanceof THREE.Mesh)) return;
      // Avoid 15K-tri shadow-pass skinning on non-local heroic bots (they already have grounded contact shadow discs)
      obj.castShadow = obj instanceof THREE.SkinnedMesh && (!isHeroic || isLocalHero);
      obj.receiveShadow = true;
      obj.frustumCulled = false;

      const srcMat = obj.material as THREE.MeshStandardMaterial;
      if (srcMat && srcMat.isMeshStandardMaterial) {
        const dressed = elfRole && obj instanceof THREE.SkinnedMesh && this.frostveil.fit(obj, elfRole);
        const mat = dressed ? new THREE.MeshStandardMaterial({ vertexColors: true }) : srcMat.clone();
        if (elfRole && lowerName.startsWith('weapon_')) {
          // The embedded Revenant atlases have red-hot cores. Keep the authored
          // prop, grip and timing but give the metal an icy blue sheen.
          mat.color.set('#78cbff');
          mat.emissiveMap = null;
          mat.emissive.set('#08374f');
          mat.userData.baseEmissiveHex = mat.emissive.getHex();
          mat.userData.baseEmissiveIntensity = 1;
        }
        if (this.theme.id === 'deaths_door') {
          const fam = (srcMat.userData?.material_family as string) || (isHero ? 'cloth_cloak' : 'enemy_chitin');
          mat.userData = { ...srcMat.userData, material_family: fam };
          if (mat.map) mat.map.colorSpace = THREE.SRGBColorSpace;
          if (mat.emissiveMap) mat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
          if (!useProceduralV2) {
            // Re-tune smooth sculpted CC0 characters into calm matte Death's Door tonal harmony
            mat.roughness = 0.78;
            mat.metalness = 0.14;
            mat.flatShading = false;
            if (!elfRole) mat.color.multiply(new THREE.Color(isHero ? '#ece8df' : '#9ea2b0'));
          }
          // Preserve baked glowing weapon/crystal/core emissives on rest state
          if (fam === 'enemy_glow' || fam === 'crystal_teal' || fam === 'lantern_amber') {
            mat.userData.baseEmissiveHex = mat.emissive.getHex();
            mat.userData.baseEmissiveIntensity = Math.max(1.15, mat.emissiveIntensity || 1.25);
            mat.emissiveIntensity = mat.userData.baseEmissiveIntensity;
          }
          applyDeathsDoorShader(mat, {
            family: fam,
            mossStrength: fam === 'stone_moss' ? 0.35 : 0.0,
            worldPatchStrength: 0.0,
            baseContactHeight: 0.0,
            rimStrength: isHero ? 0.42 : 0.32,
            rimColor: elfRole ? '#95caff' : isHero ? '#F7EAD6' : '#EA665D',
            shadowTint: this.theme.shadowTint,
            variantTag: `dd_char_${isHero ? 'hero' : 'foe'}`,
          });
        } else {
          if (!mat.roughnessMap) {
            mat.roughness = this.theme.id === 'vaultbreakers' ? 0.56 : 0.72;
          }
          if (!mat.metalnessMap) {
            mat.metalness = this.theme.id === 'vaultbreakers' ? 0.24 : 0.16;
          }
          mat.flatShading = this.theme.actorFlatShading;
          // Preserve baked glowing weapon runes / crystals / emerald arrow emissives across Chiaroscuro & Vaultbreakers!
          if (mat.emissiveMap) {
            mat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
          }
          if (mat.emissiveMap || mat.emissive.getHex() !== 0) {
            mat.userData.baseEmissiveHex = mat.emissive.getHex() || 0xffffff;
            mat.userData.baseEmissiveIntensity = Math.max(1.35, mat.emissiveIntensity || 1.6);
            mat.emissive.setHex(mat.userData.baseEmissiveHex);
            mat.emissiveIntensity = mat.userData.baseEmissiveIntensity;
          }
          // Value hierarchy & hostile silhouette pop: Rupture Revenants carry dark obsidian armor + warm coral rim!
          if (!isHero) {
            mat.color.multiplyScalar(isHeroic ? 1.08 : 0.84);
          }
          applyChiaroscuroShader(mat, {
            celStrength: this.theme.actorCelStrength,
            rimStrength: isHero
              ? this.theme.actorRimStrength * 1.15
              : isHeroic
                ? this.theme.actorRimStrength * 0.95
                : this.theme.actorRimStrength * 0.55,
            rimColor: elfRole ? '#95caff' : isHero ? this.theme.actorRimColor : isHeroic ? '#ff745c' : '#94a8b8',
            shadowTint: this.theme.shadowTint,
            variantTag: `gltf_${this.theme.id}_${isHero ? 'hero' : isHeroic ? 'revenant' : 'foe'}`,
          });
        }
        obj.material = mat;
        mat.userData.origColorHex = mat.color.getHex();
        const origEmHex =
          typeof mat.userData.baseEmissiveHex === 'number'
            ? mat.userData.baseEmissiveHex
            : mat.emissive.getHex();
        const hasBakedEmissive = Boolean(mat.emissiveMap || origEmHex !== 0);
        mat.userData.hasBakedEmissive = hasBakedEmissive;
        mat.userData.origEmissiveHex = hasBakedEmissive ? origEmHex : 0x000000;
        mat.userData.origEmissiveIntensity = hasBakedEmissive
          ? (mat.userData.baseEmissiveIntensity ?? mat.emissiveIntensity)
          : 0;
        mat.userData.isWeaponMat =
          lowerName.includes('weapon') ||
          lowerName.includes('sword') ||
          lowerName.includes('bow') ||
          lowerName.includes('staff');
        materials.push(mat);
      }

      if (obj instanceof THREE.SkinnedMesh && this.outlineMat && (isLocalHero || archetype === 'barbarian')) {
        skinnedToOutline.push(obj);
      }
    });

    // Attach 1 skinned inverted-hull ink outline mesh on Heroes & Bosses (Style A only -> crisp Tier-3 pop & lean mobile budget!)
    if (this.outlineMat && skinnedToOutline.length > 0) {
      for (const sm of skinnedToOutline) {
        const outline = new THREE.SkinnedMesh(sm.geometry, this.outlineMat);
        outline.name = `${sm.name}_ink`;
        outline.bind(sm.skeleton, sm.bindMatrix);
        outline.frustumCulled = false;
        outline.castShadow = false;
        outline.receiveShadow = false;
        sm.parent?.add(outline);
        outlineMeshes.push(outline);
      }
    }

    const mixer = new THREE.AnimationMixer(cloned);
    const actions = new Map<string, THREE.AnimationAction>();
    for (const [name, clip] of tpl.clips) {
      const act = mixer.clipAction(clip);
      actions.set(name, act);
    }

    const idleAct = actions.get('Idle');
    if (idleAct) {
      idleAct.play();
    }

    const weaponAttachBone =
      archetype === 'ranger' ? (leftHandBone ?? rightHandBone) : rightHandBone;

    return {
      archetype,
      skinId: `${archetype}:default`,
      isHeroic,
      root,
      model: cloned,
      mixer,
      actions,
      materials,
      outlineMeshes,
      rightHandBone,
      leftHandBone,
      mountedRight: null,
      mountedLeft: null,
      weaponAttachBone,
      defaultWeaponNode,
      swappedWeaponMesh: null,
      activeWeaponKey: '',
      rangedArrowNode,
      activeClipName: 'Idle',
      blend: null,
      heroRig: ANIM_BLEND_ENABLED && isHero && (
        actions.has('Base_Knight_Light1') || actions.has('Base_Ranger_Shot1') || actions.has('Base_Mage_Cast1')
      ) ? new HeroRig(cloned) : null,
      baseScale,
      koPlayed: false,
    };
  }

  /**
   * Dynamically mount or swap standalone 1-draw-call weapon & shield GLBs onto
   * `handslot.r` / `handslot.l` of a heroic character in real time.
   * Skips League models (which carry baked signature weapons) and hides any
   * baked default weapon node on Base Heroes once a dynamic weapon mounts.
   */
  public syncActorWeapons(inst: GltfActorInstance, loadout: HeroWeaponLoadout): void {
    if (!inst.isHeroic) return;
    const isLeagueHero =
      this.heroModelPack === 'league' &&
      (inst.archetype === 'knight' || inst.archetype === 'ranger' || inst.archetype === 'mage');
    if (isLeagueHero) return;
    this.mountSlot(inst, 'right', loadout.rightHand, loadout.isRangedArrow);
    this.mountSlot(inst, 'left', loadout.leftHand, false);
    if (inst.defaultWeaponNode) {
      const hasMountedPrimary = Boolean(
        inst.archetype === 'ranger' ? inst.mountedLeft : inst.mountedRight
      );
      inst.defaultWeaponNode.visible = !hasMountedPrimary;
    }
  }

  private mountSlot(
    inst: GltfActorInstance,
    side: 'right' | 'left',
    targetId: WeaponGlbId | null,
    isRangedArrow: boolean
  ): void {
    const cur = side === 'right' ? inst.mountedRight : inst.mountedLeft;
    if ((cur?.weaponId ?? null) === targetId) {
      if (side === 'right' && isRangedArrow && cur) {
        inst.rangedArrowNode = cur.root;
      }
      return;
    }

    // Detach previous mounted weapon
    if (cur) {
      cur.root.parent?.remove(cur.root);
      for (const m of cur.materials) {
        const idx = inst.materials.indexOf(m);
        if (idx >= 0) inst.materials.splice(idx, 1);
        m.dispose();
      }
      if (side === 'right') {
        if (inst.rangedArrowNode === cur.root) inst.rangedArrowNode = null;
        inst.mountedRight = null;
      } else {
        inst.mountedLeft = null;
      }
    }

    if (!targetId) return;
    const bone = side === 'right' ? inst.rightHandBone : inst.leftHandBone;
    if (!bone) return;

    const next = this.weapons.instantiate(targetId);
    if (!next) return; // Still loading asynchronously; will mount on next sync tick!

    bone.add(next.root);
    inst.materials.push(...next.materials);
    if (side === 'right') {
      inst.mountedRight = next;
      if (isRangedArrow) {
        next.root.visible = false;
        inst.rangedArrowNode = next.root;
      }
    } else {
      inst.mountedLeft = next;
    }
  }

  public dispose(): void {
    this.outlineMat?.dispose();
    this.frostveil.dispose();
    this.weapons.dispose();
    this.templates.clear();
  }
}

function pickCombatClipName(
  archetype: KayKitArchetype,
  actor: ActorSnapshot,
  actions: Map<string, THREE.AnimationAction>
): { name: string; tickLocked: boolean; loop: boolean } {
  const has = (n: string) => actions.has(n);
  const pick = (...names: string[]) => names.find((n) => has(n)) ?? 'Idle';

  if (actor.ko) {
    return { name: pick('Death_A'), tickLocked: false, loop: false };
  }

  if (actor.reactPhase > 0) {
    if (actor.reactPhase >= 2 && has('Stunned')) {
      return { name: 'Stunned', tickLocked: false, loop: true };
    }
    return { name: pick('Hit_A'), tickLocked: false, loop: false };
  }

  const m = (actor.moveName || '').toLowerCase();
  if (m) {
    // drink_tonic: no drink clip exists; the old fallback played a 2H slice. See presentationPose.ts.
    if (m.includes('tonic')) return { name: pick(DRINK_CLIP, 'Idle'), tickLocked: true, loop: false };
    // Sentinel Riven / Swordsman dedicated native sword attack & skill clips (sentinel_riven.glb)
    if (archetype === 'knight' && (has('Spell1C') || has('Spell2') || has('Whirling'))) {
      // Q: Leaping Strike (gap_closer) / Sovereign Judgement -> Spell1C (front-flip leaping sword slam!)
      if (m.includes('gap_closer') || m.includes('leap') || m.includes('judgement') || m.includes('slam')) {
        return { name: pick('Spell1C', 'Attack3', '1H_Melee_Attack_Chop'), tickLocked: true, loop: false };
      }
      // E: Guard Break -> Spell2 (Ki Burst overhead shockwave stun!)
      if (m.includes('guard_break') || m.includes('bash')) {
        return { name: pick('Spell2', 'Attack3', '1H_Melee_Attack_Chop'), tickLocked: true, loop: false };
      }
      // R: Whirling Blade (spinning_attack) -> Whirling (Spell1A + Spell1B + Spell4B multi-spin combo!)
      if (m.includes('spin') || m.includes('whirl') || m.includes('flurry')) {
        return { name: pick('Whirling', 'Attack1', '1H_Melee_Attack_Slice_Horizontal'), tickLocked: true, loop: false };
      }
      // Finisher / Reverse Stab / thrust -> Crit (forward piercing sword thrust!)
      if (m.includes('finisher') || m.includes('stab') || m.includes('thrust')) {
        return { name: pick('Crit', 'Attack3', '1H_Melee_Attack_Stab'), tickLocked: true, loop: false };
      }
      // Dodge / Roll / Shield Rush (launcher) / Phantom dash -> Spell3 (Valor forward dash!)
      if (
        m.includes('dodge') ||
        m.includes('roll') ||
        m.includes('dash') ||
        m.includes('evade') ||
        m.includes('launcher') ||
        m.includes('phantom')
      ) {
        return { name: pick('Spell3', 'Dodge_Forward', 'Running_A'), tickLocked: true, loop: false };
      }
      if (m.includes('parry') || m.includes('block') || m.includes('guard')) {
        return { name: pick('Blocking', 'Block', 'Idle'), tickLocked: false, loop: true };
      }
      // Light 3 / Heavy / Overhead -> Attack3 (heavy overhead sword chop!)
      if (m.includes('light_3') || m.includes('heavy') || m.includes('overhead') || m.includes('cleave')) {
        return { name: pick('Attack3', 'Attack1', '1H_Melee_Attack_Chop'), tickLocked: true, loop: false };
      }
      // Light 2 / Backhand -> Attack2 (reverse diagonal greatsword slash!)
      if (m.includes('light_2') || m.includes('backhand') || m.includes('rake')) {
        return { name: pick('Attack2', 'Attack1', '1H_Melee_Attack_Slice_Diagonal'), tickLocked: true, loop: false };
      }
      // Light 1 & fallback -> Attack1 (wide horizontal greatsword slash!)
      return { name: pick('Attack1', '1H_Melee_Attack_Slice_Horizontal'), tickLocked: true, loop: false };
    }

    // Caitlyn / Ranger dedicated native attack & skill clips (reused directly from caitlyn.glb)
    if (archetype === 'ranger' && has('Spell1')) {
      // Q: Piercing Arrow -> Piltover Peacemaker (Spell1)
      if (m.includes('pierce') || m.includes('pierc')) {
        return { name: pick('Spell1', '2H_Ranged_Shoot'), tickLocked: true, loop: false };
      }
      // E: Wind Leap / Vault / Dodge / Roll / Gale / Hawk -> 90 Caliber Net backward recoil vault (Spell3)
      if (
        m.includes('leap') ||
        m.includes('vault') ||
        m.includes('dodge') ||
        m.includes('roll') ||
        m.includes('dash') ||
        m.includes('evade') ||
        m.includes('gale') ||
        m.includes('hawk')
      ) {
        return { name: pick('Spell3', 'Dodge_Forward', 'Running_A'), tickLocked: true, loop: false };
      }
      // R: Nature Barrage -> Ace in the Hole kneeling sniper shot (Spell4)
      if (m.includes('barrage')) {
        return { name: pick('Spell4', '2H_Ranged_Shoot'), tickLocked: true, loop: false };
      }
      // Hunter tree: Bramble Snare / Camouflage -> Yordle Snap Trap (Spell2)
      if (m.includes('snare') || m.includes('camo') || m.includes('trap')) {
        return { name: pick('Spell2', '2H_Ranged_Aiming'), tickLocked: true, loop: false };
      }
      // Combo finisher / Scatter / Cyclone -> Headshot crouched blast (Passive)
      if (m.includes('bow_5') || m.includes('scatter') || m.includes('cyclone')) {
        return { name: pick('Passive', 'Crit', 'Attack1', '2H_Ranged_Shoot'), tickLocked: true, loop: false };
      }
      // Light chain shot 4 -> Crit rifle blast
      if (m.includes('bow_4')) {
        return { name: pick('Crit', 'Attack2', 'Attack1', '2H_Ranged_Shoot'), tickLocked: true, loop: false };
      }
      // Light chain shot 2 -> Attack2 (alternating rifle shot + upward kick recoil)
      if (m.includes('bow_2')) {
        return { name: pick('Attack2', 'Attack1', '2H_Ranged_Shoot'), tickLocked: true, loop: false };
      }
      if (m.includes('parry') || m.includes('block') || m.includes('guard')) {
        return { name: pick('Blocking', 'Block', 'Idle'), tickLocked: false, loop: true };
      }
      // Light chain shots 1, 3 & fallback -> Attack1 (standing rifle shot + recoil)
      return { name: pick('Attack1', '2H_Ranged_Shoot', '2H_Ranged_Aiming'), tickLocked: true, loop: false };
    }

    // Final Boss Veigar / League Mage dedicated native attack & spell clips (final_boss_veigar.glb)
    if (archetype === 'mage' && has('Spell1') && has('Spell2')) {
      // Q: Starfall / Meteor / Dark Matter -> Spell2
      if (m.includes('starfall') || m.includes('meteor') || m.includes('pillar') || m.includes('dark')) {
        return { name: pick('Spell2', 'Spell1', 'Spellcast_Long'), tickLocked: true, loop: false };
      }
      // E: Astral Step / Blink / Dodge / Event Horizon -> Spell3
      if (
        m.includes('astral') ||
        m.includes('blink') ||
        m.includes('step') ||
        m.includes('dodge') ||
        m.includes('roll') ||
        m.includes('dash') ||
        m.includes('evade')
      ) {
        return { name: pick('Spell3', 'Dodge_Forward', 'Running_A'), tickLocked: true, loop: false };
      }
      // R: Sanctuary Nova / Primordial Burst -> Spell4
      if (m.includes('nova') || m.includes('sanctuary') || m.includes('burst') || m.includes('ult')) {
        return { name: pick('Spell4', 'Spell2', 'Spellcast_Long'), tickLocked: true, loop: false };
      }
      // RMB: Arcane Lance / Heavy -> Spell1 (Baleful Strike!)
      if (m.includes('lance') || m.includes('heavy') || m.includes('beam') || m.includes('long')) {
        return { name: pick('Spell1', 'Crit', 'Spellcast_Shoot'), tickLocked: true, loop: false };
      }
      if (m.includes('parry') || m.includes('block') || m.includes('guard')) {
        return { name: pick('Blocking', 'Idle'), tickLocked: false, loop: true };
      }
      if (m.includes('light_3') || m.includes('crit') || m.includes('orb_3')) {
        return { name: pick('Crit', 'Attack2', 'Attack1'), tickLocked: true, loop: false };
      }
      if (m.includes('light_2') || m.includes('orb_2') || m.includes('cast_2')) {
        return { name: pick('Attack2', 'Attack1'), tickLocked: true, loop: false };
      }
      return { name: pick('Attack1', 'Spell1', 'Spellcast_Shoot'), tickLocked: true, loop: false };
    }

    // Base Heroes ONLY: bespoke 29-joint full-body class skill & light/heavy/dodge combat animations
    if (archetype === 'knight' && has('Base_Knight_Whirlwind')) {
      if (m.includes('gap_closer') || m.includes('leap')) {
        return { name: 'Base_Knight_LeapStrike', tickLocked: true, loop: false };
      }
      if (m.includes('judgement') || m.includes('guard_break') || m.includes('bash') || m.includes('slam')) {
        return { name: 'Base_Knight_GuardBreak', tickLocked: true, loop: false };
      }
      if (m.includes('spin') || m.includes('whirl') || m.includes('flurry')) {
        return { name: 'Base_Knight_Whirlwind', tickLocked: true, loop: false };
      }
      if (m.includes('dodge') || m.includes('roll') || m.includes('dash') || m.includes('evade')) {
        return { name: pick('Base_Knight_Dodge', 'Dodge_Forward'), tickLocked: true, loop: false };
      }
      if (m.includes('heavy') || m.includes('light_3') || m.includes('overhead') || m.includes('cleave')) {
        return { name: 'Base_Knight_HeavyCleave', tickLocked: true, loop: false };
      }
      if (m.includes('light_2') || m.includes('backhand') || m.includes('rake')) {
        return { name: pick('Base_Knight_Light2', '2H_Melee_Attack_Slice'), tickLocked: true, loop: false };
      }
      if (!m.includes('parry') && !m.includes('block') && !m.includes('guard') && !m.includes('tonic')) {
        return { name: pick('Base_Knight_Light1', '2H_Melee_Attack_Slice'), tickLocked: true, loop: false };
      }
    }

    if (archetype === 'ranger' && has('Base_Ranger_NatureBarrage')) {
      if (m.includes('pierce') || m.includes('pierc')) {
        return { name: 'Base_Ranger_PiercingShot', tickLocked: true, loop: false };
      }
      if (
        m.includes('leap') ||
        m.includes('vault') ||
        m.includes('wind') ||
        m.includes('dodge') ||
        m.includes('roll') ||
        m.includes('dash') ||
        m.includes('evade')
      ) {
        return { name: 'Base_Ranger_WindLeap', tickLocked: true, loop: false };
      }
      if (m.includes('barrage') || m.includes('volley')) {
        return { name: 'Base_Ranger_NatureBarrage', tickLocked: true, loop: false };
      }
      if (m.includes('heavy') || m.includes('power') || m.includes('scatter') || m.includes('bow_4') || m.includes('bow_5')) {
        return { name: 'Base_Ranger_PowerShot', tickLocked: true, loop: false };
      }
      if (m.includes('bow_2')) {
        return { name: pick('Base_Ranger_Shot2', '2H_Ranged_Shoot'), tickLocked: true, loop: false };
      }
      if (m.includes('bow') || m.includes('shot') || m.includes('arrow') || m.includes('shoot')) {
        return { name: pick('Base_Ranger_Shot1', '2H_Ranged_Shoot'), tickLocked: true, loop: false };
      }
    }

    if (archetype === 'mage' && has('Base_Mage_SanctuaryNova')) {
      if (m.includes('starfall') || m.includes('meteor') || m.includes('pillar')) {
        return { name: 'Base_Mage_Starfall', tickLocked: true, loop: false };
      }
      if (
        m.includes('astral') ||
        m.includes('blink') ||
        m.includes('step') ||
        m.includes('dodge') ||
        m.includes('roll') ||
        m.includes('dash') ||
        m.includes('evade')
      ) {
        return { name: 'Base_Mage_AstralStep', tickLocked: true, loop: false };
      }
      if (m.includes('nova') || m.includes('sanctuary') || m.includes('burst')) {
        return { name: 'Base_Mage_SanctuaryNova', tickLocked: true, loop: false };
      }
      if (m.includes('heavy') || m.includes('lance') || m.includes('beam') || m.includes('long')) {
        return { name: 'Base_Mage_ArcaneLance', tickLocked: true, loop: false };
      }
      if (m.includes('light_2') || m.includes('orb_2') || m.includes('cast_2') || m.includes('bolt_2')) {
        return { name: pick('Base_Mage_Cast2', 'Spellcast_Shoot'), tickLocked: true, loop: false };
      }
      if (!m.includes('parry') && !m.includes('block') && !m.includes('guard') && !m.includes('tonic')) {
        return { name: pick('Base_Mage_Cast1', 'Spellcast_Shoot'), tickLocked: true, loop: false };
      }
    }

    if (m.includes('dodge') || m.includes('roll') || m.includes('dash') || m.includes('evade')) {
      return { name: pick('Dodge_Forward', 'Running_A'), tickLocked: true, loop: false };
    }
    if (
      m.includes('bow') ||
      m.includes('shot') ||
      m.includes('arrow') ||
      m.includes('shoot') ||
      m.includes('bolt') ||
      m.includes('barrage') ||
      m.includes('pierc')
    ) {
      return { name: pick('Attack1', '2H_Ranged_Shoot', '2H_Ranged_Aiming'), tickLocked: true, loop: false };
    }
    if (
      m.includes('cast') ||
      m.includes('orb') ||
      m.includes('fire') ||
      m.includes('nova') ||
      m.includes('flare') ||
      m.includes('arcane') ||
      m.includes('staff') ||
      archetype === 'mage' ||
      archetype === 'skeleton_mage'
    ) {
      if (m.includes('heavy') || m.includes('nova') || m.includes('long')) {
        return { name: pick('Spellcast_Long', 'Spellcast_Shoot'), tickLocked: true, loop: false };
      }
      return { name: pick('Spellcast_Shoot', 'Spellcast_Long'), tickLocked: true, loop: false };
    }
    if (archetype === 'barbarian' || archetype === 'skeleton_warrior' || archetype === 'knight') {
      // Epic 1: 2H Heavy Longsword Swordmaster & heavy enemies (all swings use 2-handed melee animations)
      if (
        m.includes('heavy') ||
        m.includes('light_3') ||
        m.includes('overhead') ||
        m.includes('slam') ||
        m.includes('toll') ||
        m.includes('guard_break') ||
        m.includes('gap_closer') ||
        m.includes('cleave')
      ) {
        return { name: pick('2H_Melee_Attack_Chop', '2H_Melee_Attack_Slice'), tickLocked: true, loop: false };
      }
      return { name: pick('2H_Melee_Attack_Slice', '2H_Melee_Attack_Chop'), tickLocked: true, loop: false };
    }
    if (m.includes('light_3') || m.includes('heavy') || m.includes('overhead') || m.includes('slam')) {
      return { name: pick('1H_Melee_Attack_Chop', '2H_Melee_Attack_Chop'), tickLocked: true, loop: false };
    }
    if (m.includes('light_2') || m.includes('backhand') || m.includes('rake')) {
      return { name: pick('1H_Melee_Attack_Slice_Diagonal', '1H_Melee_Attack_Slice_Horizontal'), tickLocked: true, loop: false };
    }
    if (m.includes('stab') || m.includes('thrust') || m.includes('lunge')) {
      return { name: pick('1H_Melee_Attack_Stab', '1H_Melee_Attack_Slice_Horizontal'), tickLocked: true, loop: false };
    }
    return { name: pick('1H_Melee_Attack_Slice_Horizontal', '1H_Melee_Attack_Chop'), tickLocked: true, loop: false };
  }

  if (actor.walkSpeed > 0.35) {
    const sprint = (actor.heldMask & HELD.SPRINTING) !== 0 || actor.walkSpeed > 3.2;
    return { name: pick(sprint ? 'Running_A' : 'Walking_A', 'Running_A'), tickLocked: false, loop: true };
  }
  return { name: pick('Idle'), tickLocked: false, loop: true };
}

/** Drop smoothed facing / lean state so a re-shown (culled, hidden, teleported) actor snaps into place. */
export function resetGltfActorSmoothing(inst: GltfActorInstance): void {
  inst.blend?.resetSmoothing();
}

/** Update rigged GLB animation, transform, hit-flash, poise glow & weapon socket world matrix. */
export function syncGltfActor(
  inst: GltfActorInstance,
  actor: ActorSnapshot,
  dt: number,
  hitstopActive: boolean,
  hitFlash: number,
  poiseGlow: number,
  isWindup: boolean,
  squashScale: { xz: number; y: number },
  renderTransform?: { x: number; y: number; z: number; yaw: number },
  presentation?: PresentationPose,
  motion?: HeroMotion | null
): void {
  const rx = renderTransform ? renderTransform.x : actor.x;
  const ry = renderTransform ? renderTransform.y : actor.y;
  const rz = renderTransform ? renderTransform.z : actor.z;
  const yaw = renderTransform ? renderTransform.yaw : Math.atan2(actor.faceX, actor.faceZ);
  inst.root.position.set(rx, ry, rz);
  inst.root.rotation.set(0, yaw, 0);
  inst.root.scale.set(squashScale.xz, squashScale.y, squashScale.xz);

  // A move the sim has started shows over a get-up or a kneel (the sim allows a press buffered during a get-up);
  // a lying player has no move, so the downed pose always holds.
  const moveRunning = Boolean(actor.moveName) && !presentation?.downed;
  const posed =
    !actor.ko && presentation && !moveRunning
      ? presentationClip(presentation, (n) => {
          const act = inst.actions.get(n);
          return act ? Math.round(act.getClip().duration * SIM_TICKS_PER_SECOND) : null;
        })
      : null;
  // Let the mixer own the whole body during recovery poses, including measured crawl speed.
  const hero = inst.heroRig && !posed ? motion : null;
  const clip = hero && heroClips[hero.kind][actor.moveName];
  const chosen = posed ?? (clip && inst.actions.has(clip)
    ? { name: clip, tickLocked: true, loop: false }
    : pickCombatClipName(inst.archetype, actor, inst.actions));
  const nextAct = inst.actions.get(chosen.name);

  // Clip playback: blended (weight cross-fades + phase-warped, sub-tick-smoothed tick-locked time)
  // or, with ?animblend=0, the legacy hard-cut baseline. Both keep combat clips locked to sim frames.
  let frame: AnimBlendFrame | null = null;
  if (ANIM_BLEND_ENABLED) {
    if (!inst.blend && inst.actions.size > 0) {
      inst.blend = new ActorAnimBlender(inst.mixer, inst.actions, inst.archetype, inst.activeClipName);
    }
    if (hero?.paused && inst.blend) {
      // A movement order during hitstop can already clear the sim move.
      // Hold the whole rig (including cloak, clip and arrow) until thaw.
      inst.root.rotation.y = hero.facing;
    } else if (inst.blend) {
      inst.heroRig?.restore();
      inst.blend.updateFacing(yaw, rx, rz, actor, dt, inst.root.rotation, hero);
      frame = inst.blend.update(chosen, actor, dt, hitstopActive, hero);
      inst.heroRig?.apply(hero ?? null, hitstopActive ? 0 : dt);
    }
  } else if (nextAct) {
    frame = syncLegacyClipPlayback(inst.mixer, inst.actions, inst.activeClipName, chosen, actor, dt, hitstopActive);
  }

  if (feelTrace.on) traceAnim(actor.id, chosen.name, { tickLocked: chosen.tickLocked, loop: chosen.loop });
  if (frame) {
    inst.activeClipName = frame.clipName;
    if (inst.rangedArrowNode) inst.rangedArrowNode.visible = hero?.nocked ?? isNockedArrowVisible(chosen.name, frame);
  }
  if (ANIM_QA_ENABLED) recordAnimQaSample(actor.id, inst.root, inst.model, inst.activeClipName, inst.blend);

  // Hit-flash, poise glow & enemy windup tint (preserving baked rune/crystal/visor emissives!)
  for (const mat of inst.materials) {
    const baseEmHex = typeof mat.userData?.baseEmissiveHex === 'number' ? mat.userData.baseEmissiveHex : 0x000000;
    const baseEmInt = typeof mat.userData?.baseEmissiveIntensity === 'number' ? mat.userData.baseEmissiveIntensity : 0.0;
    if (hitFlash > 0.01) {
      mat.emissive.setRGB(1, 1, 1);
      mat.emissiveIntensity = hitFlash * 1.4;
    } else if (poiseGlow > 0.01) {
      mat.emissive.setHex(0x9ad8ff);
      mat.emissiveIntensity = poiseGlow * 0.7;
    } else if (isWindup) {
      mat.emissive.setHex(0xff7426);
      mat.emissiveIntensity = Math.max(0.28, baseEmInt);
    } else {
      mat.emissive.setHex(baseEmHex);
      mat.emissiveIntensity = baseEmInt;
    }
  }
}

/**
 * Epic 1 (Arc Raiders rule): Swaps ONLY the socketed weapon mesh on a rigged GLTF character
 * without touching the character body/armor appearance (reserved for future Skins via skinId).
 */
export function syncGltfActorWeapon(
  inst: GltfActorInstance,
  weaponKey: string,
  starterWeaponKey: string,
  weaponMaterial: THREE.Material
): void {
  if (weaponKey === inst.activeWeaponKey) return;
  inst.activeWeaponKey = weaponKey;

  if (inst.swappedWeaponMesh) {
    inst.swappedWeaponMesh.parent?.remove(inst.swappedWeaponMesh);
    inst.swappedWeaponMesh = null;
  }

  const useDefaultSculpted = !weaponKey || weaponKey === starterWeaponKey;
  if (useDefaultSculpted) {
    if (inst.defaultWeaponNode) {
      inst.defaultWeaponNode.visible = true;
    }
    return;
  }

  const bareBow = inst.heroRig && inst.archetype === 'ranger' && weaponKey.startsWith('bow_');
  const geo = getGearMeshByKey(bareBow ? `${weaponKey}_bare` : weaponKey);
  if (!geo || !inst.weaponAttachBone) {
    if (inst.defaultWeaponNode) {
      inst.defaultWeaponNode.visible = true;
    }
    return;
  }

  if (inst.defaultWeaponNode) {
    inst.defaultWeaponNode.visible = false;
  }

  const mesh = new THREE.Mesh(geo, weaponMaterial);
  mesh.name = `socketed_weapon_${weaponKey}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  if (inst.heroRig) {
    // Procedural swaps are already grip-relative (+Y shaft, +Z arrow).
    if (bareBow) mesh.rotation.x = -Math.PI / 2;
  } else if (inst.defaultWeaponNode) {
    mesh.position.copy(inst.defaultWeaponNode.position);
    mesh.rotation.copy(inst.defaultWeaponNode.rotation);
  }
  inst.weaponAttachBone.add(mesh);
  inst.swappedWeaponMesh = mesh;
  applyGltfActorSkin(inst, inst.skinId);
}

/**
 * Epic 7: Applies a zero-stat cosmetic skin's body & weapon tint palette to a rigged GLTF actor.
 * Uses cached original base colors so switching skins multiple times never compounds or drifts.
 */
export function applyGltfActorSkin(inst: GltfActorInstance, skinId: string): void {
  inst.skinId = skinId;
  const skin = getSkinById(skinId);
  const isDefaultSkin = !skin || skin.id.endsWith(':default');
  const bodyTint = new THREE.Color(isDefaultSkin ? '#ffffff' : (skin.bodyTintHex ?? '#ffffff'));
  const weaponTint = new THREE.Color(isDefaultSkin ? '#ffffff' : (skin.weaponTintHex ?? '#ffffff'));
  const emissiveColor = !isDefaultSkin && skin ? new THREE.Color(skin.emissiveHex) : null;

  for (const mat of inst.materials) {
    const origColor =
      typeof mat.userData.origColorHex === 'number' ? mat.userData.origColorHex : mat.color.getHex();
    mat.color.setHex(origColor);
    const isWeapon = Boolean(mat.userData.isWeaponMat);
    mat.color.multiply(isWeapon ? weaponTint : bodyTint);

    const hasBakedEmissive = Boolean(mat.userData.hasBakedEmissive);
    const origEmHex =
      typeof mat.userData.origEmissiveHex === 'number' ? mat.userData.origEmissiveHex : 0x000000;
    const origEmInt =
      typeof mat.userData.origEmissiveIntensity === 'number' ? mat.userData.origEmissiveIntensity : 0;

    if (!isDefaultSkin && skin && emissiveColor && isWeapon && skin.emissiveBoost > 0.15) {
      mat.userData.baseEmissiveHex = emissiveColor.getHex();
      mat.userData.baseEmissiveIntensity = Math.max(origEmInt, skin.emissiveBoost * 0.45);
    } else if (!isDefaultSkin && skin && emissiveColor && hasBakedEmissive && origEmInt > 0.5) {
      mat.userData.baseEmissiveHex = emissiveColor.getHex();
      mat.userData.baseEmissiveIntensity = origEmInt;
    } else {
      mat.userData.baseEmissiveHex = origEmHex;
      mat.userData.baseEmissiveIntensity = origEmInt;
    }
    mat.emissive.setHex(mat.userData.baseEmissiveHex as number);
    mat.emissiveIntensity = mat.userData.baseEmissiveIntensity as number;
  }

  if (inst.swappedWeaponMesh) {
    const m = inst.swappedWeaponMesh.material;
    if (m instanceof THREE.MeshStandardMaterial) {
      if (!m.userData.isClonedForSkin) {
        const cloned = m.clone();
        cloned.userData.isClonedForSkin = true;
        cloned.userData.origColorHex = cloned.color.getHex();
        inst.swappedWeaponMesh.material = cloned;
      }
      const wm = inst.swappedWeaponMesh.material as THREE.MeshStandardMaterial;
      wm.color.setHex((wm.userData.origColorHex as number) ?? 0xffffff);
      wm.color.multiply(weaponTint);
      if (!isDefaultSkin && skin && emissiveColor && skin.emissiveBoost > 0.15) {
        wm.emissive.copy(emissiveColor);
        wm.emissiveIntensity = skin.emissiveBoost * 0.45;
      } else {
        wm.emissive.setHex(0x000000);
        wm.emissiveIntensity = 0;
      }
    }
  }
}

export function disposeGltfActorInstance(inst: GltfActorInstance): void {
  inst.mixer.stopAllAction();
  if (inst.swappedWeaponMesh) {
    inst.swappedWeaponMesh.parent?.remove(inst.swappedWeaponMesh);
    inst.swappedWeaponMesh = null;
  }
  for (const m of inst.materials) {
    m.dispose();
  }
  inst.root.parent?.remove(inst.root);
}
