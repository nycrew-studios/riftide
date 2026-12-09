import type { CompiledVisualManifest } from '../world/mapTypes';
import {
  SEAM_STATE,
  type ActorSnapshot,
  type BodyContainerInfo,
  type FloorPileInfo,
  type PlayerRosterEntry,
  type SeamInfo,
} from '../sim/types';

export interface MinimapPing {
  x: number;
  z: number;
  kind: 'combat' | 'sound' | 'seam';
  age: number;
  duration: number;
}

export interface MinimapRenderState {
  visible: boolean;
  hero: ActorSnapshot | null;
  heroTeam: number;
  aimYaw: number;
  players: PlayerRosterEntry[];
  seams: SeamInfo[];
  bodies: BodyContainerInfo[];
  piles: FloorPileInfo[];
  spectateActorId: number | null;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Pure-SVG tactical minimap (zero live Canvas2D overlay over WebGL2 so Firefox/Zen WebRender
 * never stalls on cross-surface Canvas2D↔WebGL2 synchronization).
 * Static dungeon geometry is built once; live markers refresh at <= 20 Hz.
 */
export class TacticalMinimap {
  readonly element: HTMLElement;
  private readonly svg: SVGSVGElement;
  private readonly staticLayer: SVGGElement;
  private readonly dynamicLayer: SVGGElement;
  private readonly heroGroup: SVGGElement;
  private manifest: CompiledVisualManifest;
  private readonly size: number;
  private readonly pad = 8;
  private scale = 1;
  private offsetX = 0;
  private offsetZ = 0;
  private readonly pings: MinimapPing[] = [];
  private accumDt = 1.0; // draw immediately on first visible frame
  private lastVisible = false;
  private lastDynMarkup = '';

  constructor(parent: HTMLElement, manifest: CompiledVisualManifest, touchMode: boolean) {
    this.manifest = manifest;
    this.size = touchMode ? 88 : 156;

    this.element = document.createElement('div');
    this.element.className = `hud-panel minimap-panel hidden${touchMode ? ' touch' : ''}`;
    this.element.id = 'tactical-minimap';

    const label = document.createElement('div');
    label.className = 'minimap-label';
    label.innerHTML = '<span>MAP</span><span class="minimap-north">N</span>';

    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('viewBox', `0 0 ${this.size} ${this.size}`);
    this.svg.setAttribute('width', String(this.size));
    this.svg.setAttribute('height', String(this.size));
    this.svg.setAttribute('class', 'minimap-canvas');

    this.computeLayout(manifest);

    this.staticLayer = document.createElementNS(SVG_NS, 'g');
    this.staticLayer.innerHTML = this.buildStaticSvg();

    this.dynamicLayer = document.createElementNS(SVG_NS, 'g');

    // Reusable hero chevron + aim wedge (updated via a single transform attribute)
    this.heroGroup = document.createElementNS(SVG_NS, 'g');
    this.heroGroup.setAttribute('visibility', 'hidden');
    this.heroGroup.innerHTML =
      `<path d="M0,0 L15.6,-9 A18,18 0 0,1 15.6,9 Z" fill="rgba(230,184,92,0.18)"/>` +
      `<polygon points="5.2,0 -3.2,-3.2 -1.6,0 -3.2,3.2" fill="#ffe28a" stroke="#090b12" stroke-width="1"/>`;

    this.svg.append(this.staticLayer, this.dynamicLayer, this.heroGroup);
    this.element.append(label, this.svg);
    parent.append(this.element);
  }

  private computeLayout(manifest: CompiledVisualManifest): void {
    const b = manifest.bounds;
    const spanX = Math.max(1, b.maxX - b.minX);
    const spanZ = Math.max(1, b.maxZ - b.minZ);
    const drawSpan = this.size - this.pad * 2;
    this.scale = drawSpan / Math.max(spanX, spanZ);
    const usedW = spanX * this.scale;
    const usedH = spanZ * this.scale;
    this.offsetX = (this.size - usedW) * 0.5 - b.minX * this.scale;
    this.offsetZ = (this.size - usedH) * 0.5 - b.minZ * this.scale;
  }

  setManifest(manifest: CompiledVisualManifest): void {
    this.manifest = manifest;
    this.computeLayout(manifest);
    this.staticLayer.innerHTML = this.buildStaticSvg();
    this.pings.length = 0;
    this.lastDynMarkup = '';
    this.dynamicLayer.innerHTML = '';
    this.heroGroup.setAttribute('visibility', 'hidden');
    this.accumDt = 1.0;
  }

  private toX(wx: number): number {
    return wx * this.scale + this.offsetX;
  }

  private toY(wz: number): number {
    return wz * this.scale + this.offsetZ;
  }

  private buildStaticSvg(): string {
    const parts: string[] = [
      `<rect x="0" y="0" width="${this.size}" height="${this.size}" fill="rgba(7,10,18,0.92)"/>`,
    ];

    for (const r of this.manifest.rooms) {
      const x0 = this.toX(r.minX).toFixed(1);
      const y0 = this.toY(r.minZ).toFixed(1);
      const w = ((r.maxX - r.minX) * this.scale).toFixed(1);
      const h = ((r.maxZ - r.minZ) * this.scale).toFixed(1);
      parts.push(
        `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="rgba(42,54,78,0.45)" stroke="rgba(130,155,195,0.28)" stroke-width="1"/>`
      );
    }

    if (this.manifest.wallSegments.length > 0) {
      let d = '';
      for (const seg of this.manifest.wallSegments) {
        d += `M${this.toX(seg.ax).toFixed(1)},${this.toY(seg.az).toFixed(1)}L${this.toX(seg.bx).toFixed(1)},${this.toY(seg.bz).toFixed(1)}`;
      }
      parts.push(`<path d="${d}" fill="none" stroke="rgba(218,186,128,0.72)" stroke-width="1.6"/>`);
    }

    for (const p of this.manifest.pillars) {
      const cx = this.toX(p.x).toFixed(1);
      const cy = this.toY(p.z).toFixed(1);
      const rad = Math.max(1.2, p.radius * this.scale).toFixed(1);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${rad}" fill="rgba(218,186,128,0.55)"/>`);
    }

    for (const ch of this.manifest.chests) {
      const cx = (this.toX(ch.x) - 1.5).toFixed(1);
      const cy = (this.toY(ch.z) - 1.5).toFixed(1);
      parts.push(`<rect x="${cx}" y="${cy}" width="3" height="3" fill="rgba(230,184,92,0.52)"/>`);
    }

    return parts.join('');
  }

  addPing(x: number, z: number, kind: MinimapPing['kind']): void {
    if (this.pings.length >= 16) {
      this.pings.shift();
    }
    this.pings.push({
      x,
      z,
      kind,
      age: 0,
      duration: kind === 'seam' ? 3.2 : kind === 'combat' ? 2.2 : 1.6,
    });
  }

  clearPings(): void {
    this.pings.length = 0;
    this.lastDynMarkup = '';
  }

  update(dt: number, elapsed: number, state: MinimapRenderState): void {
    if (state.visible !== this.lastVisible) {
      this.lastVisible = state.visible;
      this.element.classList.toggle('hidden', !state.visible);
      if (state.visible) this.accumDt = 1.0;
    }
    if (!state.visible) return;

    for (let i = this.pings.length - 1; i >= 0; i--) {
      this.pings[i].age += dt;
      if (this.pings[i].age >= this.pings[i].duration) {
        this.pings.splice(i, 1);
      }
    }

    // Throttle SVG updates to <= 20 Hz (50ms) so zero layout/paint pressure occurs at 144Hz
    this.accumDt += dt;
    if (this.accumDt < 0.05) return;
    this.accumDt = 0;

    // Update hero chevron transform cleanly without rebuilding DOM
    if (state.hero && !state.hero.ko) {
      const hx = this.toX(state.hero.x).toFixed(1);
      const hy = this.toY(state.hero.z).toFixed(1);
      const dirX = -Math.sin(state.aimYaw);
      const dirY = -Math.cos(state.aimYaw);
      const deg = ((Math.atan2(dirY, dirX) * 180) / Math.PI).toFixed(1);
      this.heroGroup.setAttribute('visibility', 'visible');
      this.heroGroup.setAttribute('transform', `translate(${hx},${hy}) rotate(${deg})`);
    } else {
      this.heroGroup.setAttribute('visibility', 'hidden');
    }

    const parts: string[] = [];
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 6.0);

    // Extraction seams
    for (const sm of state.seams) {
      const sx = this.toX(sm.x);
      const sy = this.toY(sm.z);
      if (sm.state === SEAM_STATE.SHUT) {
        parts.push(
          `<path d="M${(sx - 3).toFixed(1)},${(sy - 3).toFixed(1)}L${(sx + 3).toFixed(1)},${(sy + 3).toFixed(1)}M${(sx + 3).toFixed(1)},${(sy - 3).toFixed(1)}L${(sx - 3).toFixed(1)},${(sy + 3).toFixed(1)}" stroke="rgba(130,140,160,0.6)" stroke-width="1.4"/>`
        );
      } else {
        const isOpen = sm.state === SEAM_STATE.OPEN;
        const isChannel = sm.state === SEAM_STATE.CHANNELING;
        const color = isOpen
          ? '#3be8b0'
          : isChannel
            ? '#ffd166'
            : 'rgba(78,194,140,0.85)';
        if (isOpen || isChannel) {
          const r = (4.5 + pulse * 3.5).toFixed(1);
          const stroke = isOpen ? 'rgba(59,232,176,0.65)' : 'rgba(255,209,102,0.7)';
          parts.push(`<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${r}" fill="none" stroke="${stroke}" stroke-width="1.4"/>`);
        }
        parts.push(
          `<polygon points="${sx.toFixed(1)},${(sy - 4).toFixed(1)} ${(sx + 4).toFixed(1)},${sy.toFixed(1)} ${sx.toFixed(1)},${(sy + 4).toFixed(1)} ${(sx - 4).toFixed(1)},${sy.toFixed(1)}" fill="${color}"/>`
        );
      }
    }

    // Floor loot piles & lootable bodies
    for (const pile of state.piles) {
      if (pile.slots.length === 0) continue;
      parts.push(
        `<circle cx="${this.toX(pile.x).toFixed(1)}" cy="${this.toY(pile.z).toFixed(1)}" r="2" fill="rgba(255,210,120,0.85)"/>`
      );
    }
    for (const b of state.bodies) {
      if (b.slots.length === 0) continue;
      const col = b.isMonster ? 'rgba(180,160,220,0.72)' : 'rgba(255,138,76,0.85)';
      parts.push(
        `<rect x="${(this.toX(b.x) - 1.5).toFixed(1)}" y="${(this.toY(b.z) - 1.5).toFixed(1)}" width="3" height="3" fill="${col}"/>`
      );
    }

    // Recent combat & sound pings
    for (const p of this.pings) {
      const t = Math.min(1, p.age / p.duration);
      const alpha = Math.max(0, 1 - t);
      const r = (2.5 + t * (p.kind === 'seam' ? 14 : p.kind === 'combat' ? 10 : 7)).toFixed(1);
      const col =
        p.kind === 'combat'
          ? `rgba(230,57,70,${alpha.toFixed(2)})`
          : p.kind === 'seam'
            ? `rgba(59,232,176,${alpha.toFixed(2)})`
            : `rgba(255,166,77,${(alpha * 0.85).toFixed(2)})`;
      parts.push(
        `<circle cx="${this.toX(p.x).toFixed(1)}" cy="${this.toY(p.z).toFixed(1)}" r="${r}" fill="none" stroke="${col}" stroke-width="1.5"/>`
      );
    }

    // Squadmates (same team, excluding local hero)
    const heroId = state.hero?.id ?? -1;
    for (const pl of state.players) {
      if (pl.team !== state.heroTeam || pl.actorId === heroId || pl.extracted) continue;
      const px = this.toX(pl.x);
      const py = this.toY(pl.z);
      if (!pl.alive) {
        parts.push(
          `<path d="M${(px - 2.5).toFixed(1)},${(py - 2.5).toFixed(1)}L${(px + 2.5).toFixed(1)},${(py + 2.5).toFixed(1)}M${(px + 2.5).toFixed(1)},${(py - 2.5).toFixed(1)}L${(px - 2.5).toFixed(1)},${(py + 2.5).toFixed(1)}" stroke="rgba(224,75,94,0.8)" stroke-width="1.4"/>`
        );
      } else {
        const isSpec = state.spectateActorId === pl.actorId;
        if (pl.downed) {
          parts.push(
            `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${(3.5 + pulse * 3).toFixed(1)}" fill="none" stroke="rgba(255,154,61,0.9)" stroke-width="1.4"/>`
          );
        }
        const fill = pl.downed ? '#ff9a3d' : isSpec ? '#ffe082' : '#4ec28c';
        parts.push(
          `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${isSpec ? 3.5 : 2.8}" fill="${fill}"/>`
        );
      }
    }

    const nextMarkup = parts.join('');
    if (nextMarkup !== this.lastDynMarkup) {
      this.lastDynMarkup = nextMarkup;
      this.dynamicLayer.innerHTML = nextMarkup;
    }
  }
}
