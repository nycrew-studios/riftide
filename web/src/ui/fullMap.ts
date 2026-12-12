import { cacheMarker } from '../feedback/reliquary';
import type { CompiledVisualManifest } from '../world/mapTypes';
import type { ActorSnapshot, PlayerRosterEntry } from '../sim/types';
import { buildLayoutSvg, computeMapLayout, mapToWorld, mapToX, mapToY, type MapLayout } from './mapLayout';
import type { MinimapPing } from './minimap';

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW = 1000;
const PAD = 40;
const LINE = VIEW / 156; // the minimap's strokes, at this canvas's size

export interface FullMapRenderState {
  cache?: { x: number; z: number } | null;
  hero: ActorSnapshot | null;
  heroTeam: number;
  aimYaw: number;
  players: PlayerRosterEntry[];
  pings: readonly MinimapPing[];
}

/**
 * Playtest item 9: the full tactical map (M). Layout, the squad and squad pings only, like the minimap; a click or tap
 * on it marks that spot for the squad through `onPing` (world metres). Esc, M or the close button shut it.
 */
export class FullTacticalMap {
  readonly element: HTMLElement;
  private readonly svg: SVGSVGElement;
  private readonly staticLayer: SVGGElement;
  private readonly dynamicLayer: SVGGElement;
  private manifest: CompiledVisualManifest | null = null;
  private layout: MapLayout = { size: VIEW, scale: 1, offsetX: 0, offsetZ: 0 };
  private open = false;
  private accumDt = 1;
  private lastMarkup = '';

  constructor(
    parent: HTMLElement,
    private readonly onPing: (x: number, z: number) => void,
    private readonly onClosed: () => void = () => {}
  ) {
    this.element = document.createElement('div');
    this.element.className = 'full-map-overlay hidden';
    this.element.id = 'full-tactical-map';

    const frame = document.createElement('div');
    frame.className = 'full-map-frame hud-panel';
    const header = document.createElement('div');
    header.className = 'full-map-header';
    header.innerHTML =
      '<span class="full-map-title">MAP</span>' +
      '<span class="full-map-hint">CLICK TO PING YOUR SQUAD · M / ESC TO CLOSE</span>';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'full-map-close';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Close map');
    close.addEventListener('click', () => this.setOpen(false));
    header.append(close);

    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('viewBox', `0 0 ${VIEW} ${VIEW}`);
    this.svg.setAttribute('class', 'full-map-canvas');
    this.svg.setAttribute('role', 'img');
    this.svg.setAttribute('aria-label', 'Map: click to ping a spot for your squad');
    this.staticLayer = document.createElementNS(SVG_NS, 'g');
    this.dynamicLayer = document.createElementNS(SVG_NS, 'g');
    this.svg.append(this.staticLayer, this.dynamicLayer);
    this.svg.addEventListener('pointerdown', (e) => this.handlePointer(e));

    frame.append(header, this.svg);
    this.element.append(frame);
    // A click on the backdrop closes; one on the frame does not.
    this.element.addEventListener('pointerdown', (e) => {
      if (e.target === this.element) this.setOpen(false);
    });
    parent.append(this.element);
  }

  isOpen(): boolean {
    return this.open;
  }

  setManifest(manifest: CompiledVisualManifest): void {
    if (manifest === this.manifest) return;
    this.manifest = manifest;
    this.layout = computeMapLayout(manifest, VIEW, PAD);
    this.staticLayer.innerHTML = buildLayoutSvg(manifest, this.layout, LINE);
    this.dynamicLayer.replaceChildren();
    this.lastMarkup = '';
  }

  setOpen(on: boolean): void {
    if (on === this.open) return;
    this.open = on;
    this.element.classList.toggle('hidden', !on);
    this.accumDt = 1;
    if (!on) this.onClosed();
  }

  toggle(): void {
    this.setOpen(!this.open);
  }

  /** Canvas point (viewBox units) for a pointer event, or null off the canvas. */
  private canvasPoint(e: PointerEvent): { px: number; py: number } | null {
    const rect = this.svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const px = ((e.clientX - rect.left) / rect.width) * VIEW;
    const py = ((e.clientY - rect.top) / rect.height) * VIEW;
    return px < 0 || py < 0 || px > VIEW || py > VIEW ? null : { px, py };
  }

  private handlePointer(e: PointerEvent): void {
    if (!this.manifest || e.button > 0) return;
    const pt = this.canvasPoint(e);
    if (!pt) return;
    e.preventDefault();
    e.stopPropagation();
    const w = mapToWorld(this.layout, pt.px, pt.py);
    const b = this.manifest.bounds;
    const slack = 2;
    if (w.x < b.minX - slack || w.x > b.maxX + slack || w.z < b.minZ - slack || w.z > b.maxZ + slack) return;
    this.onPing(w.x, w.z);
    this.accumDt = 1; // show it at once
  }

  update(dt: number, elapsed: number, state: FullMapRenderState): void {
    if (!this.open || !this.manifest) return;
    this.accumDt += dt;
    if (this.accumDt < 0.05) return;
    this.accumDt = 0;
    const l = this.layout;
    const parts: string[] = [];
    for (const p of state.pings) {
      const alpha = Math.max(0, 1 - p.age / p.duration).toFixed(2);
      const px = mapToX(l, p.x).toFixed(1);
      const py = mapToY(l, p.z).toFixed(1);
      const r = ((3 + ((p.age * 1.6) % 1) * 9) * LINE).toFixed(1);
      parts.push(
        `<circle cx="${px}" cy="${py}" r="${r}" fill="none" stroke="rgba(255,224,130,${alpha})" stroke-width="${(1.5 * LINE).toFixed(1)}"/>`,
        `<circle cx="${px}" cy="${py}" r="${(2.4 * LINE).toFixed(1)}" fill="rgba(255,224,130,${alpha})"/>`
      );
    }
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 6.0);
    if (state.cache) parts.push(cacheMarker(mapToX(l, state.cache.x), mapToY(l, state.cache.z), LINE, pulse));
    const heroId = state.hero?.id ?? -1;
    for (const pl of state.players) {
      if (pl.team !== state.heroTeam || pl.actorId === heroId || pl.extracted) continue;
      const px = mapToX(l, pl.x);
      const py = mapToY(l, pl.z);
      if (!pl.alive) {
        const k = 2.5 * LINE;
        parts.push(
          `<path d="M${(px - k).toFixed(1)},${(py - k).toFixed(1)}L${(px + k).toFixed(1)},${(py + k).toFixed(1)}M${(px + k).toFixed(1)},${(py - k).toFixed(1)}L${(px - k).toFixed(1)},${(py + k).toFixed(1)}" stroke="rgba(224,75,94,0.8)" stroke-width="${(1.4 * LINE).toFixed(1)}"/>`
        );
        continue;
      }
      if (pl.downed) {
        parts.push(
          `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${((3.5 + pulse * 3) * LINE).toFixed(1)}" fill="none" stroke="rgba(255,154,61,0.9)" stroke-width="${(1.4 * LINE).toFixed(1)}"/>`
        );
      }
      parts.push(
        `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${(2.8 * LINE).toFixed(1)}" fill="${pl.downed ? '#ff9a3d' : '#4ec28c'}"/>`
      );
      parts.push(
        `<text x="${px.toFixed(1)}" y="${(py - 4.5 * LINE).toFixed(1)}" text-anchor="middle" class="full-map-name">${escapeXml(pl.name ?? '')}</text>`
      );
    }
    if (state.hero && !state.hero.ko) {
      const hx = mapToX(l, state.hero.x).toFixed(1);
      const hy = mapToY(l, state.hero.z).toFixed(1);
      const deg = ((Math.atan2(-Math.cos(state.aimYaw), -Math.sin(state.aimYaw)) * 180) / Math.PI).toFixed(1);
      parts.push(
        `<g transform="translate(${hx},${hy}) rotate(${deg}) scale(${LINE.toFixed(2)})">` +
          `<path d="M0,0 L15.6,-9 A18,18 0 0,1 15.6,9 Z" fill="rgba(230,184,92,0.18)"/>` +
          `<polygon points="5.2,0 -3.2,-3.2 -1.6,0 -3.2,3.2" fill="#ffe28a" stroke="#090b12" stroke-width="1"/></g>`
      );
    }
    const markup = parts.join('');
    if (markup !== this.lastMarkup) {
      this.lastMarkup = markup;
      this.dynamicLayer.innerHTML = markup;
    }
  }
}

function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
