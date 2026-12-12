import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ArtThemeConfig } from '../world/artTheme';
import { applyChiaroscuroShader } from '../world/stylizedShader';
import { applyDeathsDoorShader } from '../world/deathsDoorShader';
import { rememberSkinMaterial } from './skinMaterials';

export type WeaponGlbId =
  | 'weapon_charter_sword'
  | 'weapon_crimson_runeblade'
  | 'weapon_belfry_greatsword'
  | 'weapon_shortbow'
  | 'weapon_huntress_bow'
  | 'weapon_belfry_warbow'
  | 'weapon_huntress_arrow'
  | 'weapon_lampwood_staff'
  | 'weapon_arcane_staff'
  | 'weapon_belfry_staff';

export interface HeroWeaponLoadout {
  rightHand: WeaponGlbId | null;
  leftHand: WeaponGlbId | null;
  isRangedArrow: boolean;
}

const WEAPON_BASE_URL = './models/weapons/';

const ALL_HERO_WEAPON_IDS: readonly WeaponGlbId[] = [
  'weapon_charter_sword',
  'weapon_crimson_runeblade',
  'weapon_belfry_greatsword',
  'weapon_shortbow',
  'weapon_huntress_bow',
  'weapon_belfry_warbow',
  'weapon_huntress_arrow',
  'weapon_lampwood_staff',
  'weapon_arcane_staff',
  'weapon_belfry_staff',
];

/**
 * Resolve worn weapon + offhand item IDs (from poses/items.json) and hero class kind
 * into exact standalone 1-draw-call weapon GLBs for `handslot.r` and `handslot.l`.
 */
export function resolveHeroWeaponLoadout(
  weaponItemId: string,
  _offhandItemId: string,
  classOrKind: string
): HeroWeaponLoadout {
  const wid = (weaponItemId || '').toLowerCase();
  const kind = (classOrKind || '').toLowerCase();

  // Direct weapon GLB ID overrides (handy for QA / previews)
  if (wid.startsWith('weapon_') && (ALL_HERO_WEAPON_IDS as readonly string[]).includes(wid)) {
    const id = wid as WeaponGlbId;
    if (id.includes('bow')) {
      return { rightHand: 'weapon_huntress_arrow', leftHand: id, isRangedArrow: true };
    }
    return { rightHand: id, leftHand: null, isRangedArrow: false };
  }

  // Ranger / Archer: bow on left hand, glowing arrow on right hand (shown only during draw!)
  if (kind.includes('archer') || kind.includes('ranger') || wid.includes('bow')) {
    let bowId: WeaponGlbId = 'weapon_huntress_bow';
    if (
      wid.includes('belfry') ||
      wid.includes('deepwarden') ||
      wid.includes('verdant')
    ) {
      bowId = 'weapon_belfry_warbow';
    } else if (wid.includes('shortbow')) {
      bowId = 'weapon_shortbow';
    }
    return {
      rightHand: 'weapon_huntress_arrow',
      leftHand: bowId,
      isRangedArrow: true,
    };
  }

  // Mage / Wizard: staff on right hand, left hand free
  if (kind.includes('wiz') || kind.includes('mage') || wid.includes('staff') || wid.includes('rod')) {
    let staffId: WeaponGlbId = 'weapon_arcane_staff';
    if (wid.includes('belfry') || wid.includes('deepwarden') || wid.includes('amethyst')) {
      staffId = 'weapon_belfry_staff';
    } else if (wid.includes('lampwood')) {
      staffId = 'weapon_lampwood_staff';
    }
    return {
      rightHand: staffId,
      leftHand: null,
      isRangedArrow: false,
    };
  }

  // Swordmaster: heavy two-handed longsword on right hand, left hand clasps 2H hilt (no shield!)
  let swordId: WeaponGlbId = 'weapon_crimson_runeblade';
  if (
    wid.includes('belfry') ||
    wid.includes('deepwarden') ||
    wid.includes('greatsword')
  ) {
    swordId = 'weapon_belfry_greatsword';
  } else if (
    wid === 'charter_sword' ||
    wid === 'arming_sword' ||
    wid.includes('fieldwork')
  ) {
    swordId = 'weapon_charter_sword';
  } else if (
    wid.includes('foundry') ||
    wid.includes('charter_forged') ||
    wid.includes('charter_longsword') ||
    wid.includes('crimson')
  ) {
    swordId = 'weapon_crimson_runeblade';
  }

  return {
    rightHand: swordId,
    leftHand: null,
    isRangedArrow: false,
  };
}

export interface MountedWeaponInstance {
  weaponId: WeaponGlbId;
  root: THREE.Object3D;
  materials: THREE.MeshStandardMaterial[];
}

/**
 * Loads, caches, and instantiates standalone 1-draw-call atlas-PBR weapon GLBs
 * with active theme shading and emissive preservation for dynamic handslot swaps.
 */
export class WeaponGltfLibrary {
  private readonly loader = new GLTFLoader();
  private readonly templates = new Map<WeaponGlbId, THREE.Group>();
  private readonly inflight = new Map<WeaponGlbId, Promise<THREE.Group | null>>();
  private readonly theme: ArtThemeConfig;

  constructor(theme: ArtThemeConfig) {
    this.theme = theme;
  }

  public requestLoad(id: WeaponGlbId): Promise<THREE.Group | null> {
    if (typeof window === 'undefined' || typeof fetch === 'undefined') {
      return Promise.resolve(null);
    }
    const cached = this.templates.get(id);
    if (cached) return Promise.resolve(cached);
    const pending = this.inflight.get(id);
    if (pending) return pending;

    const promise = this.loader
      .loadAsync(`${WEAPON_BASE_URL}${id}.glb`)
      .then((gltf) => {
        this.templates.set(id, gltf.scene);
        this.inflight.delete(id);
        return gltf.scene;
      })
      .catch(() => {
        this.inflight.delete(id);
        return null;
      });
    this.inflight.set(id, promise);
    return promise;
  }

  public async preloadCore(): Promise<void> {
    await Promise.all(ALL_HERO_WEAPON_IDS.map((id) => this.requestLoad(id)));
  }

  public instantiate(id: WeaponGlbId): MountedWeaponInstance | null {
    const tpl = this.templates.get(id);
    if (!tpl) {
      void this.requestLoad(id);
      return null;
    }

    const cloned = tpl.clone(true);
    cloned.name = `mounted_${id}`;
    const materials: THREE.MeshStandardMaterial[] = [];

    cloned.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = false;
      obj.receiveShadow = true;
      obj.frustumCulled = false;

      const srcMat = obj.material as THREE.MeshStandardMaterial;
      if (!srcMat || !srcMat.isMeshStandardMaterial) return;
      const mat = srcMat.clone();
      if (mat.map) mat.map.colorSpace = THREE.SRGBColorSpace;
      if (mat.emissiveMap) mat.emissiveMap.colorSpace = THREE.SRGBColorSpace;

      if (mat.emissiveMap || mat.emissive.getHex() !== 0) {
        mat.userData.baseEmissiveHex = mat.emissive.getHex() || 0xffffff;
        mat.userData.baseEmissiveIntensity = Math.max(1.45, mat.emissiveIntensity || 1.8);
        mat.emissive.setHex(mat.userData.baseEmissiveHex);
        mat.emissiveIntensity = mat.userData.baseEmissiveIntensity;
      }

      if (this.theme.id === 'deaths_door') {
        const fam = (srcMat.userData?.material_family as string) || 'armor_steel';
        applyDeathsDoorShader(mat, {
          family: fam,
          mossStrength: 0.0,
          worldPatchStrength: 0.0,
          baseContactHeight: 0.0,
          rimStrength: 0.42,
          rimColor: '#F7EAD6',
          shadowTint: this.theme.shadowTint,
          variantTag: 'dd_weapon_hero',
        });
      } else {
        mat.flatShading = this.theme.actorFlatShading;
        applyChiaroscuroShader(mat, {
          celStrength: this.theme.actorCelStrength,
          rimStrength: this.theme.gearRimStrength,
          rimColor: this.theme.gearRimColor,
          shadowTint: this.theme.shadowTint,
          variantTag: `weapon_${this.theme.id}`,
        });
      }

      obj.material = mat;
      rememberSkinMaterial(mat, true);
      materials.push(mat);
    });

    return { weaponId: id, root: cloned, materials };
  }

  public dispose(): void {
    this.templates.clear();
    this.inflight.clear();
  }
}
