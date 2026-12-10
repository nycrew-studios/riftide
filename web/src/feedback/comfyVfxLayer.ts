import * as THREE from 'three';

export type ComfyVfxKind = 'slash_flame' | 'arcane_rune' | 'nature_burst' | 'impact_nova';

const VFX_URLS: Record<ComfyVfxKind, string> = {
  slash_flame: './textures/vfx/slash_flame.png',
  arcane_rune: './textures/vfx/arcane_rune.png',
  nature_burst: './textures/vfx/nature_burst.png',
  impact_nova: './textures/vfx/impact_nova.png',
};

const MAX_VFX_DECALS = 16;

interface ActiveVfxDecal {
  active: boolean;
  kind: ComfyVfxKind;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  spinSpeed: number;
  peakOpacity: number;
}

/**
 * Pooled ComfyUI-generated additive VFX sprite layer for Base Hero skills & heavy impacts:
 * - slash_flame: blazing golden-crimson crescent sword wave (Knight cleave / leap slam / whirlwind)
 * - arcane_rune: glowing cyan-violet constellation spell circle (Mage starfall / astral step / sanctuary nova)
 * - nature_burst: swirling emerald-gold wind-leaf vortex (Ranger piercing shot / wind leap / nature barrage)
 * - impact_nova: radiant starburst shockwave flash (heavy impacts, guard breaks, spell detonations)
 */
export class ComfyVfxLayer {
  public readonly group = new THREE.Group();
  private readonly sharedGeo = new THREE.PlaneGeometry(2.0, 2.0);
  private readonly textures = new Map<ComfyVfxKind, THREE.Texture>();
  private readonly pool: ActiveVfxDecal[] = [];
  private cursor = 0;

  constructor(parent?: THREE.Object3D) {
    this.group.name = 'ComfyVfxLayer';
    // Orient plane flat on XZ (facing +Y) for top-down readability
    this.sharedGeo.rotateX(-Math.PI * 0.5);

    const canLoad = typeof window !== 'undefined' && typeof Image !== 'undefined';
    if (canLoad) {
      const loader = new THREE.TextureLoader();
      for (const kind of Object.keys(VFX_URLS) as ComfyVfxKind[]) {
        const tex = loader.load(VFX_URLS[kind]);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        this.textures.set(kind, tex);
      }
    }

    // Additive and never written to depth, so one pass draws both faces exactly as two would: without
    // forceSinglePass three.js draws every double-sided transparent mesh twice. Decals keep frustum culling
    // on, so skills cast elsewhere on the map cost nothing.
    for (let i = 0; i < MAX_VFX_DECALS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        map: this.textures.get('impact_nova') ?? null,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        forceSinglePass: true,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sharedGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 8;
      this.group.add(mesh);
      this.pool.push({
        active: false,
        kind: 'impact_nova',
        mesh,
        mat,
        age: 0,
        life: 0.4,
        startScale: 0.6,
        endScale: 2.2,
        spinSpeed: 0,
        peakOpacity: 0.95,
      });
    }

    if (parent) parent.add(this.group);
  }

  public spawn(
    kind: ComfyVfxKind,
    x: number,
    y: number,
    z: number,
    opts?: {
      startRadius?: number;
      endRadius?: number;
      life?: number;
      yaw?: number;
      spinSpeed?: number;
      colorHex?: string;
      opacity?: number;
    }
  ): void {
    const slot = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_VFX_DECALS;

    const tex = this.textures.get(kind) ?? null;
    if (slot.mat.map !== tex) {
      slot.mat.map = tex;
      slot.mat.needsUpdate = true;
    }
    slot.mat.color.set(opts?.colorHex ?? '#ffffff');
    slot.active = true;
    slot.kind = kind;
    slot.age = 0;
    slot.life = opts?.life ?? 0.42;
    slot.startScale = opts?.startRadius ?? 0.7;
    slot.endScale = opts?.endRadius ?? 2.3;
    slot.spinSpeed = opts?.spinSpeed ?? (kind === 'slash_flame' ? 4.8 : 1.9);
    slot.peakOpacity = opts?.opacity ?? 0.95;

    slot.mesh.position.set(x, y, z);
    slot.mesh.rotation.set(0, opts?.yaw ?? 0, 0);
    slot.mesh.scale.setScalar(slot.startScale);
    slot.mesh.visible = true;
  }

  public update(dt: number): void {
    const clampedDt = Math.min(0.05, Math.max(0, dt));
    for (const d of this.pool) {
      if (!d.active) continue;
      d.age += clampedDt;
      if (d.age >= d.life) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      const u = d.age / d.life;
      const easeOut = 1 - Math.pow(1 - u, 3);
      const s = d.startScale + (d.endScale - d.startScale) * easeOut;
      d.mesh.scale.setScalar(s);
      d.mesh.rotation.y += d.spinSpeed * clampedDt;

      // Crisp 15% pop-in -> luminous hold -> smooth exponential fade
      const fadeIn = Math.min(1, u / 0.14);
      const fadeOut = u > 0.35 ? Math.pow(1 - (u - 0.35) / 0.65, 1.35) : 1.0;
      d.mat.opacity = d.peakOpacity * fadeIn * fadeOut;
    }
  }

  public clear(): void {
    for (const d of this.pool) {
      d.active = false;
      d.mesh.visible = false;
    }
  }

  public getActiveCount(): number {
    let n = 0;
    for (const d of this.pool) if (d.active) n++;
    return n;
  }

  public dispose(): void {
    this.sharedGeo.dispose();
    for (const d of this.pool) {
      d.mat.dispose();
    }
    for (const t of this.textures.values()) {
      t.dispose();
    }
    this.textures.clear();
  }
}
