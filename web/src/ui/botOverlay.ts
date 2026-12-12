import * as THREE from 'three';
import {
  CLASS_META,
  RAID_PLACE,
  type ActorSnapshot,
  type PlayerClassId,
  type PlayerRosterEntry,
} from '../sim/types';

import { crowded, damageOffset, shortCallsign, type Bounds } from './raidLabels';
type Plate = { el: HTMLElement; x: number; y: number; priority: number; full: string; short: string };
type Label = Pick<Plate, 'el' | 'x' | 'y' | 'priority'> & {
  w: number; h: number; tier?: HTMLElement; tierWidth?: number; tierHeight?: number;
};

/** SPEC-0021 AC-10. Keep the label above its actor. Slide it towards the open side of a crowd. */
function placePlates(plates: Plate[], width: number, occupied: Bounds[], layer: HTMLElement): void {
  const floats = layer.querySelectorAll<HTMLElement>('.raid-float');
  // SPEC-0021 AC-69. Only the actor renderer can issue a visible gear cue.
  // Pair it with its own name before reserving space for the next actor.
  const tiers = new Map<string, HTMLElement>();
  for (const pip of layer.querySelectorAll<HTMLElement>('.gear-tier-pip[data-actor-id]')) {
    if (pip.style.display !== 'none') tiers.set(pip.dataset.actorId!, pip);
  }
  if (!plates.length && !floats.length && !tiers.size) return;
  for (const p of plates) {
    const compact = crowded(p, plates);
    const text = compact ? p.short : p.full;
    if (p.el.textContent !== text) p.el.textContent = text;
    p.el.toggleAttribute('data-compact', compact);
    if (p.el.title !== p.full) {
      p.el.title = p.full;
      p.el.setAttribute('aria-label', p.full);
    }
  }
  // Batch reads after the HUD update. Never measure between writes to the transforms.
  for (const element of document.querySelectorAll('.boss-bar:not(.hidden), .compass-pip:not(.hidden), #raid-brief, .hud-bl, .hud-tr, .hud-mate, #minimap, #finisher-warning:not([hidden])')) {
    const box = element.getBoundingClientRect();
    if (box.width && box.height) occupied.push(box);
  }
  const sizes: Label[] = plates.map(p => {
    const id = p.el.dataset.actorId!;
    const tier = tiers.get(id);
    tiers.delete(id);
    const tierWidth = tier?.offsetWidth ?? 0;
    const tierHeight = tier?.offsetHeight ?? 0;
    const w = p.el.offsetWidth + (tier ? tierWidth + 4 : 0);
    return { ...p, w, h: Math.max(p.el.offsetHeight, tierHeight), tier, tierWidth, tierHeight };
  });
  // Bosses and human rivals can have a tier without a player name.
  for (const el of tiers.values()) {
    const box = el.getBoundingClientRect();
    sizes.push({ el, x: box.left + box.width / 2, y: box.bottom, priority: -1, w: box.width, h: box.height });
  }
  const numbers = Array.from(floats, el => ({ el, box: el.getBoundingClientRect() }));
  for (const { el, box } of numbers) {
    if (!box.width || !box.height) continue;
    const { dx, lift } = el.hasAttribute('data-damage') || el.hasAttribute('data-heal')
      ? damageOffset(box, occupied, width) : { dx: 0, lift: 0 };
    if (lift) el.style.translate = `${dx}px -${lift}px`;
    occupied.push({ left: box.left + dx, right: box.right + dx, top: box.top - lift, bottom: box.bottom - lift });
  }
  // Reserve downed and looting labels first. Split a close pair towards opposite sides.
  sizes.sort((a, b) => b.priority - a.priority || a.x - b.x);
  for (const plate of sizes) {
    const { el, x, y, w, h, tier, tierWidth = 0, tierHeight = 0 } = plate;
    const leftLimit = 4;
    const rightLimit = width - w - 4;
    const centre = x - w / 2;
    // A compact callsign may flank a critical number instead of disappearing behind it.
    const reach = el.hasAttribute('data-compact') ? h * 2.75 : h;
    const neighbour = sizes.find(p => p !== plate && p.priority >= 0 && Math.abs(p.y - y) < h + 4 && Math.abs(p.x - x) < (p.w + w) / 2);
    const ideal = neighbour ? centre + (neighbour.x > x ? -1 : 1) * (w / 2 - 3) : centre;
    let placed = false;
    for (let row = 0; row < 4 && !placed; row++) {
      const top = Math.round(y - h - row * (h + 4) - (y > h * 3 ? 8 : 0));
      if (top < 4) break;
      const bottom = top + h;
      const blockers = occupied.filter(b => bottom + 3 > b.top && top - 3 < b.bottom);
      // Reserve horizontal space for the second name when both actors stand under the touch toolbar.
      let desired = ideal;
      if (neighbour && neighbour.x > x) {
        for (const b of blockers) {
          if (b.left > neighbour.x) desired = Math.min(desired, Math.floor(b.left - w - neighbour.w - 10));
        }
      }
      const options = [desired, ideal, ...blockers.flatMap(b => [Math.floor(b.left - w - 5), Math.ceil(b.right + 5)])];
      options.sort((a, b) => Math.abs(a - desired) - Math.abs(b - desired));
      for (const option of options) {
        const left = Math.round(Math.max(leftLimit, Math.min(rightLimit, option)));
        const right = left + w;
        if (x < left - reach || x > right + reach || blockers.some(b => right + 4 > b.left && left - 4 < b.right)) continue;
        occupied.push({ left, top, right, bottom });
        // Keep the badge on the same side during subpixel camera movement.
        const tierFirst = tier && x < left + w / 2 - 8;
        const nameLeft = tierFirst ? left + tierWidth + 4 : left;
        el.style.transform = `translate3d(${nameLeft}px, ${top}px, 0)`;
        if (tier) {
          const tx = tierFirst ? left : right - tierWidth;
          tier.style.transform = `translate3d(${tx}px, ${top + Math.round((h - tierHeight) / 2)}px, 0)`;
        }
        placed = true;
        break;
      }
    }
    el.style.visibility = placed ? 'visible' : 'hidden';
    if (tier) tier.style.visibility = el.style.visibility;
  }
}

/**
 * Epic 2: Lightweight projected HTML nameplates for allied & rival player-bots.
 * Renders in #float-layer (0 extra WebGL draw calls) and respects LOS visibility.
 */
export class BotNameplateLayer {
  private readonly root: HTMLElement;
  private readonly nodes = new Map<number, HTMLElement>();
  private readonly proj = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.root = container;
  }

  private getOrCreate(actorId: number): HTMLElement {
    let el = this.nodes.get(actorId);
    if (el) return el;
    el = document.createElement('div');
    el.className = 'bot-nameplate';
    el.dataset.actorId = String(actorId);
    this.root.appendChild(el);
    this.nodes.set(actorId, el);
    return el;
  }

  public update(
    players: PlayerRosterEntry[],
    actors: ActorSnapshot[],
    heroId: number,
    camera: THREE.Camera,
    viewportW: number,
    viewportH: number,
    isActorVisible: (actorId: number) => boolean,
    heroTeam = 1
  ): void {
    const activeIds = new Set<number>();
    const plates: Plate[] = [];
    const bodies: Bounds[] = [];
    const actorById = new Map<number, ActorSnapshot>();
    for (const a of actors) {
      actorById.set(a.id, a);
    }

    for (const p of players) {
      if (!p.alive) continue;
      const isAlly = p.team === heroTeam;
      const actor = actorById.get(p.actorId);
      if (!actor || !actor.active || actor.ko) continue;
      if (!isActorVisible(p.actorId)) continue;

      // Project the visible silhouette with the same camera as the label.
      this.proj.set(actor.x, actor.y, actor.z).project(camera);
      const feet = (1 - this.proj.y) * viewportH * 0.5;
      const centre = (1 + this.proj.x) * viewportW * 0.5;
      // Include the top of the helmet and the Mage's hat in the reserved area.
      this.proj.set(actor.x, actor.y + (p.downed ? 0.9 : 2.55), actor.z).project(camera);
      const head = (1 - this.proj.y) * viewportH * 0.5;
      const half = Math.max(12, Math.abs(feet - head) * (p.downed ? 1.3 : 0.48));
      bodies.push({ left: centre - half, right: centre + half, top: head - 3, bottom: feet + 3 });
      if (p.actorId === heroId || (!p.isBot && !isAlly)) continue;

      this.proj.set(actor.x, actor.y + 2.65, actor.z);
      this.proj.project(camera);
      if (this.proj.z < -1 || this.proj.z > 1) continue;

      const sx = (this.proj.x * 0.5 + 0.5) * viewportW;
      const sy = (-this.proj.y * 0.5 + 0.5) * viewportH;
      if (sx < 0 || sx > viewportW || sy < 0 || sy > viewportH) continue;

      activeIds.add(p.actorId);
      const el = this.getOrCreate(p.actorId);
      const clsTitle = CLASS_META[p.kind as PlayerClassId]?.title ?? p.kind;
      const isLooting =
        !p.downed &&
        (p.lootingPlace === RAID_PLACE.CHEST || p.lootingPlace === RAID_PLACE.BODY);
      const statusTag = p.downed ? ' · DOWNED' : isLooting ? ' · LOOTING' : '';
      const team = isAlly ? '' : ` · Team ${p.team}`;
      const full = `${p.name} (${clsTitle}${team}${statusTag})`;
      const short = shortCallsign(p.name, p.isBot) + team + statusTag;
      const classes = `bot-nameplate ${isAlly ? 'ally' : 'rival'}${p.downed ? ' downed' : ''}${isLooting ? ' looting' : ''}`;
      if (el.className !== classes) el.className = classes;
      plates.push({ el, x: sx, y: sy, full, short, priority: p.downed ? 3 : isLooting ? 2 : isAlly ? 1 : 0 });
      el.style.display = 'block';
    }

    for (const [id, el] of this.nodes) {
      if (!activeIds.has(id)) {
        el.style.display = 'none';
      }
    }
    placePlates(plates, viewportW, bodies, this.root);
  }

  public clear(): void {
    for (const el of this.nodes.values()) {
      el.remove();
    }
    this.nodes.clear();
  }
}
