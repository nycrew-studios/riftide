import { SEAM_STATE, type ActorSnapshot, type RaidStatusInfo, type SeamInfo } from '../sim/types';
import { CompassLayout, type CompassLabel } from './compassLayout';

export const ESCALATION_THRESHOLDS_SEC = [300, 120, 60, 30] as const;

export type CompassSeamPhase = 'dormant' | 'locked' | 'ready' | 'charging' | 'channeling' | 'open' | 'closing' | 'shut';

interface CompassTiming {
  raidStatus?: Pick<RaidStatusInfo, 'tick' | 'firstTearTick'> | null;
  channelTicks?: number;
}

export interface CompassMarker {
  seamIndex: number;
  label: string;
  distanceM: number;
  angleRad: number;
  edgeXFrac: number;
  edgeYFrac: number;
  phase: CompassSeamPhase;
  twoStage?: boolean;
  countdownSec: number;
  hidden: boolean;
}

export interface EscalationAlert {
  thresholdSec: number;
  title: string;
  detail: string;
  severity: 'warn' | 'crit';
}

export function resolveSeamPhase(seam: SeamInfo, timing: CompassTiming = {}): { phase: CompassSeamPhase; countdownSec: number } {
  if (seam.state === SEAM_STATE.SHUT) {
    return { phase: 'shut', countdownSec: 0 };
  }
  if (seam.state === SEAM_STATE.CHARGING) {
    return { phase: 'charging', countdownSec: Math.max(0, Math.ceil((seam.chargeTicksLeft ?? 0) / 60)) };
  }
  if (seam.state === SEAM_STATE.CHANNELING) {
    // Recover whole ticks before rounding up to seconds. Progress comes from a float in the simulation.
    const left = Math.round((1 - Math.max(0, Math.min(1, seam.channelProgress))) * (timing.channelTicks ?? 0));
    return { phase: 'channeling', countdownSec: Math.ceil(left / 60) };
  }
  if (seam.state === SEAM_STATE.OPEN) {
    const sec = Math.max(0, Math.ceil(seam.openTicksLeft / 60));
    return { phase: sec <= 30 ? 'closing' : 'open', countdownSec: sec };
  }
  if (seam.state === SEAM_STATE.DORMANT && timing.raidStatus) {
    const left = timing.raidStatus.firstTearTick - timing.raidStatus.tick;
    return left > 0 ? { phase: 'locked', countdownSec: Math.ceil(left / 60) } : { phase: 'ready', countdownSec: 0 };
  }
  return { phase: 'dormant', countdownSec: 0 };
}

export function computeCompassMarkers(
  hero: Pick<ActorSnapshot, 'x' | 'z'> | null,
  seams: SeamInfo[],
  seamLabels?: string[],
  nearHideDistM = 12,
  timing: CompassTiming = {}
): CompassMarker[] {
  if (!hero || seams.length === 0) return [];
  const markers: CompassMarker[] = [];

  for (const seam of seams) {
    const dx = seam.x - hero.x;
    const dz = seam.z - hero.z;
    const dist = Math.hypot(dx, dz);
    const { phase, countdownSec } = resolveSeamPhase(seam, timing);
    const label = seamLabels?.[seam.index] ?? `Rift ${seam.index + 1}`;
    const hidden = dist < nearHideDistM || phase === 'shut';

    const inv = dist > 0.001 ? 1 / dist : 0;
    const dirX = dx * inv;
    const dirY = dz * inv; // -Z is up (North), +Z is down (South)
    const angleRad = Math.atan2(dirX, -dirY);

    // Keep a true bearing. The layout pass knows the actual sizes of the labels and HUD.
    const maxAbs = Math.max(0.001, Math.abs(dirX), Math.abs(dirY));
    const nx = dirX / maxAbs;
    const ny = dirY / maxAbs;
    const edgeXFrac = 0.49 + nx * 0.36;
    const edgeYFrac = Math.min(0.74, 0.47 + ny * 0.28);

    markers.push({
      seamIndex: seam.index,
      label,
      distanceM: Math.round(dist),
      angleRad,
      edgeXFrac,
      edgeYFrac,
      phase,
      twoStage: seam.twoStage,
      countdownSec,
      hidden,
    });
  }

  return markers;
}

export function compassMarkerText(m: CompassMarker): string {
  const tag = m.phase === 'channeling' ? (m.twoStage ? 'EXTRACTING' : 'TEARING') : m.phase.toUpperCase();
  const time = m.countdownSec > 0 ? ` ${m.countdownSec}s` : '';
  return `${m.label} · ${m.distanceM}m · ${tag}${time}`;
}

export function evaluateEscalationThreshold(
  remainingSec: number,
  triggered: Set<number>,
  totalDurationSec?: number,
  twoStage = true
): EscalationAlert | null {
  if (!Number.isFinite(remainingSec) || remainingSec <= 0) return null;
  // The drawer can hide the compass across several thresholds. Only announce the most urgent one.
  let due: number | undefined;
  for (const threshold of ESCALATION_THRESHOLDS_SEC) {
    if (totalDurationSec !== undefined && totalDurationSec <= threshold + 5) {
      triggered.add(threshold);
      continue;
    }
    if (remainingSec <= threshold && !triggered.has(threshold)) {
      triggered.add(threshold);
      due = threshold;
    }
  }
  if (due === undefined) return null;
  const seconds = Math.ceil(remainingSec);
  const title = seconds > 60 && seconds % 60 === 0
    ? `${seconds / 60} MINUTES REMAINING`
    : `${seconds} SECOND${seconds === 1 ? '' : 'S'} REMAINING`;
  let detail = 'Choose a rift and plan your route.';
  if (due === 120) detail = twoStage ? 'Find an open rift or follow the hum of a charging rift.' : 'Head for a rift.';
  if (due <= 60) detail = twoStage ? 'At an open rift, tap Extract and stand still.' : 'Step inside an open rift.';
  return { thresholdSec: due, title, detail, severity: due <= 60 ? 'crit' : 'warn' };
}

export class ExtractionCompass {
  public readonly container: HTMLElement;
  public readonly banner: HTMLElement;
  private readonly nodes = new Map<number, HTMLElement>();
  private readonly layout = new CompassLayout();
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

  reset(): void {
    this.layout.reset();
    this.triggered.clear();
    this.activeBannerUntilMs = 0;
    this.lastElapsedSec = 0;
    this.container.classList.add('hidden');
    this.banner.classList.add('hidden');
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

  public update(opts: CompassTiming & {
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
      this.reset();
    }
    this.lastElapsedSec = opts.elapsedSec;

    const show = opts.phase === 'playing' && !opts.paused && !opts.drawerOpen;
    this.container.classList.toggle('hidden', !show);

    const nowMs = Date.now();
    if (show && opts.remainingSec > 0) {
      const alert = evaluateEscalationThreshold(opts.remainingSec, this.triggered, opts.totalDurationSec, opts.seams[0]?.twoStage);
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

    const markers = computeCompassMarkers(opts.hero, opts.seams, opts.seamLabels, undefined, opts);
    const labels: CompassLabel[] = [];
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
      labels.push({ node, x: m.edgeXFrac, y: m.edgeYFrac });

      const chev = node.querySelector('.compass-chevron') as HTMLElement | null;
      if (chev) {
        const deg = (m.angleRad * 180) / Math.PI;
        chev.style.transform = `rotate(${deg.toFixed(1)}deg)`;
      }
      const meta = node.querySelector('.compass-meta') as HTMLElement | null;
      if (meta) {
        const txt = compassMarkerText(m);
        if (meta.textContent !== txt) meta.textContent = txt;
      }
    }
    for (const [idx, node] of this.nodes) {
      if (!seen.has(idx)) node.classList.add('hidden');
    }
    this.layout.update(this.container.parentElement!, labels);
  }
}
