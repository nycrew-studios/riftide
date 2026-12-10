import { SEAM_STATE, type ActorSnapshot, type SeamInfo } from '../sim/types';

export const ESCALATION_THRESHOLDS_SEC = [300, 120, 60, 30] as const;

export type CompassSeamPhase = 'dormant' | 'charging' | 'channeling' | 'open' | 'closing' | 'shut';

export interface CompassMarker {
  seamIndex: number;
  label: string;
  distanceM: number;
  angleRad: number;
  edgeXFrac: number;
  edgeYFrac: number;
  phase: CompassSeamPhase;
  countdownSec: number;
  hidden: boolean;
}

export interface EscalationAlert {
  thresholdSec: number;
  title: string;
  detail: string;
  severity: 'warn' | 'crit';
}

export function resolveSeamPhase(seam: SeamInfo): { phase: CompassSeamPhase; countdownSec: number } {
  if (seam.state === SEAM_STATE.SHUT) {
    return { phase: 'shut', countdownSec: 0 };
  }
  if (seam.state === SEAM_STATE.CHARGING) {
    return { phase: 'charging', countdownSec: Math.max(1, Math.ceil((seam.chargeTicksLeft ?? 0) / 60)) };
  }
  if (seam.state === SEAM_STATE.CHANNELING) {
    return {
      phase: 'channeling',
      countdownSec: Math.max(1, Math.ceil((1 - Math.max(0, Math.min(1, seam.channelProgress))) * 5)),
    };
  }
  if (seam.state === SEAM_STATE.OPEN) {
    const sec = Math.max(0, Math.ceil(seam.openTicksLeft / 60));
    return { phase: sec <= 30 ? 'closing' : 'open', countdownSec: sec };
  }
  return { phase: 'dormant', countdownSec: 0 };
}

export function computeCompassMarkers(
  hero: Pick<ActorSnapshot, 'x' | 'z'> | null,
  seams: SeamInfo[],
  seamLabels?: string[],
  nearHideDistM = 12
): CompassMarker[] {
  if (!hero || seams.length === 0) return [];
  const markers: CompassMarker[] = [];

  for (const seam of seams) {
    const dx = seam.x - hero.x;
    const dz = seam.z - hero.z;
    const dist = Math.hypot(dx, dz);
    const { phase, countdownSec } = resolveSeamPhase(seam);
    const label = seamLabels?.[seam.index] ?? `Rift ${seam.index + 1}`;
    const hidden = dist < nearHideDistM || phase === 'shut';

    const inv = dist > 0.001 ? 1 / dist : 0;
    const dirX = dx * inv;
    const dirY = dz * inv; // -Z is up (North), +Z is down (South)
    const angleRad = Math.atan2(dirX, -dirY);

    // Project onto safe perimeter box centered inside viewport, staying clear of HUD corners & bars
    const maxAbs = Math.max(0.001, Math.abs(dirX), Math.abs(dirY));
    const nx = dirX / maxAbs;
    const ny = dirY / maxAbs;
    let edgeXFrac = 0.49 + nx * 0.36;
    let edgeYFrac = 0.47 + ny * 0.28;

    // Exclude top-right HUD/touch minimap, top-left HUD, and bottom-right desktop minimap
    if (edgeXFrac > 0.72 && edgeYFrac < 0.38) {
      edgeYFrac = 0.39;
    } else if (edgeXFrac < 0.28 && edgeYFrac < 0.30) {
      edgeYFrac = 0.31;
    } else if (edgeXFrac > 0.72 && edgeYFrac > 0.62) {
      edgeYFrac = 0.61;
    }
    edgeXFrac = Math.max(0.11, Math.min(0.87, edgeXFrac));
    edgeYFrac = Math.max(0.15, Math.min(0.73, edgeYFrac));

    markers.push({
      seamIndex: seam.index,
      label,
      distanceM: Math.round(dist),
      angleRad,
      edgeXFrac,
      edgeYFrac,
      phase,
      countdownSec,
      hidden,
    });
  }

  // Separate nearby visible compass markers so multiple seams along one bearing stay crisp
  const visible = markers.filter((m) => !m.hidden);
  for (let i = 0; i < visible.length; i++) {
    for (let j = i + 1; j < visible.length; j++) {
      const a = visible[i];
      const b = visible[j];
      if (Math.abs(a.edgeXFrac - b.edgeXFrac) < 0.16 && Math.abs(a.edgeYFrac - b.edgeYFrac) < 0.065) {
        if (b.edgeYFrac >= 0.24) {
          b.edgeYFrac = Math.max(0.16, a.edgeYFrac - 0.075);
        } else {
          b.edgeYFrac = Math.min(0.72, a.edgeYFrac + 0.075);
        }
      }
    }
  }

  return markers;
}

export function evaluateEscalationThreshold(
  remainingSec: number,
  triggered: Set<number>,
  totalDurationSec?: number
): EscalationAlert | null {
  if (!Number.isFinite(remainingSec) || remainingSec <= 0) return null;
  for (const threshold of ESCALATION_THRESHOLDS_SEC) {
    if (totalDurationSec !== undefined && totalDurationSec <= threshold + 5) {
      triggered.add(threshold);
      continue;
    }
    if (remainingSec <= threshold && !triggered.has(threshold)) {
      triggered.add(threshold);
      if (threshold === 300) {
        return {
          thresholdSec: 300,
          title: '5 MINUTES REMAINING',
          detail: 'Central Extraction Tears unlocking soon — plan your route.',
          severity: 'warn',
        };
      }
      if (threshold === 120) {
        return {
          thresholdSec: 120,
          title: '2 MINUTES REMAINING',
          detail: 'Rupture Storm closing in — move toward an active Extraction Rift.',
          severity: 'warn',
        };
      }
      if (threshold === 60) {
        return {
          thresholdSec: 60,
          title: '60 SECONDS TO COLLAPSE',
          detail: 'Unextracted raiders forfeit non-Pocket loot on timeout.',
          severity: 'crit',
        };
      }
      return {
        thresholdSec: 30,
        title: '30 SECONDS · FINAL EXTRACTION',
        detail: 'Step into an open Rift immediately!',
        severity: 'crit',
      };
    }
  }
  return null;
}

export class ExtractionCompass {
  public readonly container: HTMLElement;
  public readonly banner: HTMLElement;
  private readonly nodes = new Map<number, HTMLElement>();
  private readonly triggered = new Set<number>();
  private activeBannerUntilMs = 0;
  private lastElapsedSec = 0;

  constructor(parent: HTMLElement) {
    this.container = document.createElement('div');
    this.container.id = 'extraction-compass';
    this.container.className = 'extraction-compass';
    this.container.setAttribute('aria-label', 'Extraction Rift edge compass');

    this.banner = document.createElement('div');
    this.banner.id = 'raid-escalation-banner';
    this.banner.className = 'raid-escalation-banner hidden';
    this.banner.setAttribute('role', 'status');

    parent.append(this.container, this.banner);
  }

  private getOrCreateNode(seamIndex: number): HTMLElement {
    let el = this.nodes.get(seamIndex);
    if (el) return el;
    el = document.createElement('div');
    el.className = 'compass-pip phase-dormant';
    el.dataset.seamIndex = String(seamIndex);
    el.innerHTML = `<span class="compass-chevron">▲</span><span class="compass-meta"></span>`;
    this.container.append(el);
    this.nodes.set(seamIndex, el);
    return el;
  }

  public update(opts: {
    phase: 'pick' | 'playing' | 'extracted' | 'fallen';
    paused: boolean;
    drawerOpen: boolean;
    hero: Pick<ActorSnapshot, 'x' | 'z'> | null;
    seams: SeamInfo[];
    seamLabels?: string[];
    remainingSec: number;
    elapsedSec: number;
    totalDurationSec?: number;
  }): void {
    // Reset threshold latch cleanly when starting a fresh raid
    if (opts.phase !== 'playing' || opts.elapsedSec + 2 < this.lastElapsedSec) {
      this.triggered.clear();
      this.activeBannerUntilMs = 0;
    }
    this.lastElapsedSec = opts.elapsedSec;

    const show = opts.phase === 'playing' && !opts.paused && !opts.drawerOpen;
    this.container.classList.toggle('hidden', !show);

    const nowMs = Date.now();
    if (show && opts.remainingSec > 0) {
      const alert = evaluateEscalationThreshold(opts.remainingSec, this.triggered, opts.totalDurationSec);
      if (alert) {
        this.banner.innerHTML = `<strong class="esc-title">${alert.title}</strong><span class="esc-detail">${alert.detail}</span>`;
        this.banner.className = `raid-escalation-banner sev-${alert.severity}`;
        this.activeBannerUntilMs = nowMs + 5000;
      }
    }
    if (!show || nowMs > this.activeBannerUntilMs) {
      this.banner.classList.add('hidden');
    }

    if (!show) return;

    const markers = computeCompassMarkers(opts.hero, opts.seams, opts.seamLabels);
    const seen = new Set<number>();
    for (const m of markers) {
      seen.add(m.seamIndex);
      const node = this.getOrCreateNode(m.seamIndex);
      if (m.hidden) {
        node.classList.add('hidden');
        continue;
      }
      node.className = `compass-pip phase-${m.phase}`;
      node.dataset.phase = m.phase;
      node.style.left = `${(m.edgeXFrac * 100).toFixed(2)}%`;
      node.style.top = `${(m.edgeYFrac * 100).toFixed(2)}%`;

      const chev = node.querySelector('.compass-chevron') as HTMLElement | null;
      if (chev) {
        const deg = (m.angleRad * 180) / Math.PI;
        chev.style.transform = `rotate(${deg.toFixed(1)}deg)`;
      }
      const meta = node.querySelector('.compass-meta') as HTMLElement | null;
      if (meta) {
        const tag =
          m.phase === 'charging'
            ? `CHARGING ${m.countdownSec}s`
            : m.phase === 'open'
              ? `OPEN ${m.countdownSec}s`
              : m.phase === 'closing'
                ? `CLOSING ${m.countdownSec}s`
                : m.phase === 'channeling'
                  ? `TEAR ${m.countdownSec}s`
                  : 'SEALED';
        const txt = `${m.label} · ${m.distanceM}m · ${tag}`;
        if (meta.textContent !== txt) meta.textContent = txt;
      }
    }
    for (const [idx, node] of this.nodes) {
      if (!seen.has(idx)) node.classList.add('hidden');
    }
  }
}
