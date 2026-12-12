import * as THREE from 'three';
import { RARITY_TIERS, type CanonicalRarityId } from '../shared/phase1Contract';

export interface RarityCueStyle {
  tier: CanonicalRarityId;
  name: string;
  label: string;
  colorHex: string;
  ringScale: number;
  ringOpacity: number;
}

export interface ResolveGearTierInput {
  tierOverride?: number;
  wornTiers?: number[];
  itemId?: string | null;
  actorKind?: string;
}

export function clampCanonicalRarity(raw: number): CanonicalRarityId {
  if (!Number.isFinite(raw)) return 1;
  const rounded = Math.round(raw);
  if (rounded <= 1) return 1;
  if (rounded === 2) return 2;
  if (rounded === 3) return 3;
  if (rounded === 4) return 4;
  return 5;
}

export function resolveGearRarityTier(input: ResolveGearTierInput): CanonicalRarityId {
  if (typeof input.tierOverride === 'number' && input.tierOverride >= 1) {
    return clampCanonicalRarity(input.tierOverride);
  }
  if (input.wornTiers && input.wornTiers.length > 0) {
    let best = 1;
    for (const t of input.wornTiers) {
      if (Number.isFinite(t) && t > best) best = t;
    }
    return clampCanonicalRarity(best);
  }
  const id = (input.itemId ?? '').toLowerCase();
  if (id) {
    if (
      id.includes('mythic') ||
      id.includes('deepwarden') ||
      id.includes('pinnacle') ||
      id.includes('sovereign') ||
      id.includes('abyssal') ||
      id.includes('obsidian_relic')
    ) {
      return 5;
    }
    if (id.includes('belfry') || id.includes('rare') || id.includes('warden_gold')) {
      return 4;
    }
    if (
      id.includes('foundry') ||
      id.includes('wardens_') ||
      id.includes('wizard_') ||
      id.includes('archer_') ||
      id.includes('iron_barbute') ||
      id.includes('magic')
    ) {
      return 3;
    }
    if (
      id.includes('charter_forged') ||
      id.includes('charter_helm') ||
      id.includes('charter_jack') ||
      id.includes('charter_chausses') ||
      id.includes('charter_mitts') ||
      id.includes('charter_greaves') ||
      id.includes('duelist_') ||
      id.includes('fieldwork_') ||
      id.includes('uncommon')
    ) {
      return 2;
    }
    if (id.includes('charter_') || id.includes('issue_') || id.includes('common')) {
      return 1;
    }
  }
  const kind = (input.actorKind ?? '').toLowerCase();
  if (kind.includes('bellwarden') || kind.includes('boss')) return 5;
  if (kind.includes('revenant') || kind.includes('sentinel') || kind.includes('warden')) return 4;
  if (kind.includes('brute') || kind.includes('cultist') || kind.includes('heavy')) return 3;
  if (kind.includes('skeleton') || kind.includes('hollow')) return 2;
  return 1;
}

export function getRarityTierCueStyle(tier: CanonicalRarityId): RarityCueStyle {
  const def = RARITY_TIERS[tier];
  const scaleBump = 1 + (tier - 1) * 0.045;
  const ringOpacity = tier === 1 ? 0.55 : Math.min(0.95, 0.65 + (tier - 1) * 0.075);
  return {
    tier,
    name: def.name,
    label: def.label,
    colorHex: def.colorHex,
    ringScale: scaleBump,
    ringOpacity,
  };
}

export interface PushGearCueActor {
  actorId: number;
  x: number;
  y: number;
  z: number;
  scale: number;
  tier: CanonicalRarityId;
  showRing: boolean;
  showNameplatePip: boolean;
  headroom?: number;
  camera: THREE.Camera | null;
}

/**
 * Lightweight gear-tier readability pool:
 * - 1 single InstancedMesh draw call rendering rarity-tinted belt/collar trim rings
 * - Pooled HTML nameplate tier pills (T1..T5) projected into #float-layer for visible rivals & elites
 */
export class GearTierCuePool {
  public readonly mesh: THREE.InstancedMesh;
  private readonly mat: THREE.MeshBasicMaterial;
  private readonly maxActors: number;
  private readonly flatQuat = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(-Math.PI * 0.5, 0, 0)
  );
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpScl = new THREE.Vector3();
  private readonly tmpCol = new THREE.Color();
  private readonly proj = new THREE.Vector3();
  private readonly tierByActor = new Map<number, CanonicalRarityId>();

  private pipLayer: HTMLElement | null = null;
  private readonly pipNodes = new Map<number, HTMLElement>();
  private readonly activePipIds = new Set<number>();
  private count = 0;

  constructor(maxActors = 48) {
    this.maxActors = maxActors;
    // Keep rarity close to the belt. A wide hoop passes over the hands
    // during a draw or swing and competes with the attack clock below.
    const geo = new THREE.TorusGeometry(0.34, 0.019, 6, 20);
    this.mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, maxActors);
    this.mesh.name = 'GearTierAuraRings';
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    const initCol = new THREE.Color(RARITY_TIERS[1].colorHex);
    for (let i = 0; i < maxActors; i++) {
      this.mesh.setColorAt(i, initCol);
    }
  }

  public getActorTier(actorId: number): CanonicalRarityId {
    return this.tierByActor.get(actorId) ?? 1;
  }

  public beginFrame(): void {
    this.count = 0;
    this.activePipIds.clear();
  }

  public pushActor(actor: PushGearCueActor): void {
    this.tierByActor.set(actor.actorId, actor.tier);
    const style = getRarityTierCueStyle(actor.tier);

    if (actor.showRing && this.count < this.maxActors) {
      const s = actor.scale * style.ringScale;
      this.tmpPos.set(actor.x, actor.y + 0.92 * actor.scale, actor.z);
      this.tmpScl.set(s, s, Math.max(0.85, actor.scale));
      this.tmpMat.compose(this.tmpPos, this.flatQuat, this.tmpScl);
      this.mesh.setMatrixAt(this.count, this.tmpMat);
      this.tmpCol.set(style.colorHex);
      this.mesh.setColorAt(this.count, this.tmpCol);
      this.count++;
    }

    if (actor.showNameplatePip && actor.camera && typeof document !== 'undefined') {
      const layer = this.ensurePipLayer();
      if (layer) {
        const vw = window.innerWidth || 0;
        const vh = window.innerHeight || 0;
        if (vw > 0 && vh > 0) {
          this.proj.set(actor.x, actor.y + 2.38 * actor.scale + (actor.headroom ?? 0), actor.z);
          this.proj.project(actor.camera);
          if (this.proj.z >= -1 && this.proj.z <= 1) {
            const sx = (this.proj.x * 0.5 + 0.5) * vw;
            const sy = (-this.proj.y * 0.5 + 0.5) * vh;
            if (sx >= 24 && sx <= vw - 24 && sy >= 24 && sy <= vh - 24) {
              this.activePipIds.add(actor.actorId);
              const node = this.getOrCreatePip(layer, actor.actorId);
              const txt = `T${actor.tier}`;
              if (node.textContent !== txt) {
                node.textContent = txt;
                node.setAttribute('aria-label', `Gear tier ${actor.tier} · ${style.name}`);
              }
              const cls = `gear-tier-pip rarity-${actor.tier}`;
              if (node.className !== cls) node.className = cls;
              node.style.borderColor = style.colorHex;
              node.style.color = style.colorHex;
              node.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
              node.style.display = '';
            }
          }
        }
      }
    }
  }

  public endFrame(): void {
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
    for (const [id, node] of this.pipNodes) {
      if (!this.activePipIds.has(id)) {
        node.style.display = 'none';
      }
    }
  }

  public getDrawCallCount(): number {
    return this.mesh.visible && this.mesh.count > 0 ? 1 : 0;
  }

  private ensurePipLayer(): HTMLElement | null {
    if (this.pipLayer && this.pipLayer.isConnected) return this.pipLayer;
    const floatLayer = document.getElementById('float-layer');
    if (!floatLayer) return null;
    let layer = document.getElementById('gear-tier-pip-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'gear-tier-pip-layer';
      floatLayer.appendChild(layer);
    }
    this.pipLayer = layer;
    return layer;
  }

  private getOrCreatePip(layer: HTMLElement, actorId: number): HTMLElement {
    let node = this.pipNodes.get(actorId);
    if (node) return node;
    node = document.createElement('span');
    node.className = 'gear-tier-pip rarity-1';
    node.dataset.actorId = String(actorId);
    layer.appendChild(node);
    this.pipNodes.set(actorId, node);
    return node;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
    for (const node of this.pipNodes.values()) {
      node.remove();
    }
    this.pipNodes.clear();
    this.pipLayer?.remove();
    this.pipLayer = null;
    this.tierByActor.clear();
  }
}
