import type { Bounds } from './raidLabels';

export interface CompassLabel {
  node: HTMLElement;
  x: number;
  y: number;
}

const GAP = 4;
const HUD = [
  '.hud-tl', '.hud-tr', '.hud-bl', '.hud-br', '#tactical-minimap', '.hud-kit', '#consumable-belt',
  '.stick-left', '.hud-touchact', '.hud-feed', '#raid-actions', '.interact-prompt', '.tb-revive',
  '.boss-bar', '.raid-banner', '#raid-escalation-banner', '.spectator-panel', '#finisher-warning',
].join(',');

/** Closest free spot to the projected bearing. Test the edges of occupied boxes before moving farther away. */
function place(x: number, y: number, w: number, h: number, width: number, height: number, occupied: Bounds[]): Bounds {
  const left = Math.round(Math.max(GAP, Math.min(width - w - GAP, x - w / 2)));
  const top = Math.round(Math.max(GAP, Math.min(height - h - GAP, y - h / 2)));
  const free = (l: number, t: number) => !occupied.some(r =>
    l < r.right + GAP && l + w > r.left - GAP && t < r.bottom + GAP && t + h > r.top - GAP);
  const box = (l: number, t: number) => ({ left: l, top: t, right: l + w, bottom: t + h });
  if (free(left, top)) return box(left, top);

  const xs = [left];
  const ys = [top];
  for (const r of occupied) {
    xs.push(Math.floor(r.left - w - GAP), Math.ceil(r.right + GAP));
    ys.push(Math.floor(r.top - h - GAP), Math.ceil(r.bottom + GAP));
  }
  let best = Infinity;
  let result = box(left, top);
  for (const l of xs) {
    if (l < GAP || l + w > width - GAP || (l - left) ** 2 >= best) continue;
    for (const t of ys) {
      if (t < GAP || t + h > height - GAP) continue;
      const cost = (l - left) ** 2 + (t - top) ** 2;
      if (cost < best && free(l, t)) {
        result = box(l, t);
        best = cost;
      }
    }
  }
  return result;
}

/** SPEC-0021 AC-57. Measure after the HUD has its final sizes. Motion only changes the projection. */
export class CompassLayout {
  private dirty = true;
  private signature = '';
  private blocks: Bounds[] = [];
  private readonly sizes = new WeakMap<HTMLElement, DOMRect>();
  private readonly observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { this.dirty = true; });

  reset(): void {
    this.observer?.disconnect();
    this.signature = '';
  }

  update(parent: HTMLElement, labels: CompassLabel[]): void {
    if (!labels.length) return;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const banner = parent.querySelector('.raid-banner.show');
    const key = [width, height, Boolean(banner), ...labels.map(l => l.node.dataset.seamIndex + ':' + l.node.textContent)].join('|');
    if (this.dirty || key !== this.signature) {
      this.dirty = false;
      this.signature = key;
      this.blocks = [{ left: width * .3, top: height * .3, right: width * .7, bottom: height * .7 }];
      for (const el of parent.querySelectorAll<HTMLElement>(HUD)) {
        this.observer?.observe(el);
        if (el.classList.contains('raid-banner') && !banner) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width && rect.height && getComputedStyle(el).visibility !== 'hidden') this.blocks.push(rect);
      }
      for (const { node } of labels) {
        this.observer?.observe(node);
        this.sizes.set(node, node.getBoundingClientRect());
      }
    }
    const occupied = [...this.blocks];
    for (const { node, x, y } of labels) {
      const size = this.sizes.get(node)!;
      const p = place(x * width, y * height, size.width, size.height, width, height, occupied);
      occupied.push(p);
      node.style.transform = `translate(${p.left}px, ${p.top}px)`;
    }
  }
}
