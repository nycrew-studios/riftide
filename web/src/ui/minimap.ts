import { cacheMarker } from '../feedback/reliquary';
import type { CompiledVisualManifest } from '../world/mapTypes';
import type { ActorSnapshot, PlayerRosterEntry } from '../sim/types';
import { buildLayoutSvg, computeMapLayout, mapToX, mapToY, type MapLayout } from './mapLayout';

export interface MinimapPing {
  x: number;
  z: number;
  /** Only squad pings: the minimap shows layout, never raid intel (portals, loot, fights, sounds). */
  kind: 'team' | 'help';
  age: number;
  duration: number;
}

export interface MinimapRenderState {
  cache?: { x: number; z: number } | null;
  visible: boolean;
  hero: ActorSnapshot | null;
  heroTeam: number;
  aimYaw: number;
  players: PlayerRosterEntry[];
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
  private layout: MapLayout = { size: 0, scale: 1, offsetX: 0, offsetZ: 0 };
  private readonly pings: MinimapPing[] = [];
  private accumDt = 1.0; // draw immediately on first visible frame
  private lastVisible = false;
  private lastDynMarkup = '';

  constructor(parent: HTMLElement, manifest: CompiledVisualManifest, touchMode: boolean) {
    this.manifest = manifest;
    this.size = touchMode ? 88 : 156;

    this.element = document.createElement('div');
    this.element.className = `rc-panel hud-map minimap-panel hidden${touchMode ? ' touch' : ''}`;
    this.element.id = 'tactical-minimap';

    const label = document.createElement('div');
    label.className = 'hud-map__head minimap-label';
    label.innerHTML = '<span>MAP</span><span class="minimap-north">N</span>';

    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('viewBox', `0 0 ${this.size} ${this.size}`);
    this.svg.setAttribute('class', 'hud-map__svg minimap-canvas');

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
    this.layout = computeMapLayout(manifest, this.size, this.pad);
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
    return mapToX(this.layout, wx);
  }

  private toY(wz: number): number {
    return mapToY(this.layout, wz);
  }

  private buildStaticSvg(): string {
    return buildLayoutSvg(this.manifest, this.layout);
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
      duration: 4.0,
    });
  }

  /** The live squad pings (the full map draws the same ones). */
  getPings(): readonly MinimapPing[] {
    return this.pings;
  }

  clearPings(): void {
    this.pings.length = 0;
    this.lastDynMarkup = '';
    this.dynamicLayer.replaceChildren();
    this.accumDt = 1;
  }

  update(dt: number, elapsed: number, state: MinimapRenderState): void {
    if (state.visible !== this.lastVisible) {
      this.lastVisible = state.visible;
      this.element.classList.toggle('hidden', !state.visible);
      if (state.visible) this.accumDt = 1.0;
    }
    for (let i = this.pings.length - 1; i >= 0; i--) {
      this.pings[i].age += dt;
      if (this.pings[i].age >= this.pings[i].duration) {
        this.pings.splice(i, 1);
      }
    }

    if (!state.visible) return;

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

    // Squad pings (where a teammate wants to go)
    if (state.cache) parts.push(cacheMarker(this.toX(state.cache.x), this.toY(state.cache.z), 1, pulse));
    for (const p of this.pings) {
      const t = Math.min(1, p.age / p.duration);
      const alpha = Math.max(0, 1 - t);
      const px = this.toX(p.x).toFixed(1);
      const py = this.toY(p.z).toFixed(1);
      const r = (3 + ((p.age * 1.6) % 1) * 9).toFixed(1);
      parts.push(
        `<circle data-squad-ping="${p.kind}" cx="${px}" cy="${py}" r="${r}" fill="none" stroke="rgba(255,224,130,${alpha.toFixed(2)})" stroke-width="1.5"/>`,
        `<circle cx="${px}" cy="${py}" r="2.4" fill="rgba(255,224,130,${alpha.toFixed(2)})"/>`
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
