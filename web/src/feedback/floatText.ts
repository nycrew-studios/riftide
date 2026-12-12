import * as THREE from 'three';
import type { SimEvent } from '../sim/types';
import { feelTrace, traceEmit } from '../trace/feelTrace';

export type FloatTextKind =
  | 'normal'
  | 'crit'
  | 'heavy'
  | 'blocked'
  | 'poised'
  | 'stagger'
  | 'guard_break'
  | 'heal'
  | 'loot'
  | 'equip';

interface FloatSlot {
  active: boolean;
  el: HTMLDivElement | null;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  age: number;
  life: number;
  baseScale: number;
  damageKind?: FloatTextKind;
  source: number;
  target: number;
  firstTick: number;
  critical: boolean;
  total: number;
}

interface FloatStyle {
  color: string;
  stroke: string;
  glow?: string;
  fontSizePx: number;
  life: number;
  scale: number;
  launchVy: number;
  launchHoriz: number;
  gravity: number;
}

const STYLE_BY_KIND: Record<FloatTextKind, FloatStyle> = {
  normal: {
    color: '#ffffff',
    stroke: '#0a0c12',
    fontSizePx: 19,
    life: 0.72,
    scale: 1.0,
    launchVy: 2.55,
    launchHoriz: 1.35,
    gravity: 5.4,
  },
  crit: {
    color: '#ffd84d',
    stroke: '#241100',
    glow: 'rgba(255, 204, 48, 0.55)',
    fontSizePx: 25,
    life: 0.9,
    scale: 1.28,
    launchVy: 3.3,
    launchHoriz: 1.75,
    gravity: 5.6,
  },
  heavy: {
    color: '#ffd84d',
    stroke: '#241100',
    glow: 'rgba(255, 196, 42, 0.45)',
    fontSizePx: 23,
    life: 0.84,
    scale: 1.18,
    launchVy: 3.0,
    launchHoriz: 1.6,
    gravity: 5.5,
  },
  blocked: {
    color: '#c6d4e6',
    stroke: '#0e131c',
    fontSizePx: 17,
    life: 0.65,
    scale: 0.95,
    launchVy: 2.15,
    launchHoriz: 1.1,
    gravity: 4.8,
  },
  poised: {
    color: '#d4e2f2',
    stroke: '#0f1622',
    fontSizePx: 18,
    life: 0.72,
    scale: 1.0,
    launchVy: 2.25,
    launchHoriz: 1.05,
    gravity: 4.6,
  },
  stagger: {
    color: '#ff3d47',
    stroke: '#240305',
    glow: 'rgba(255, 58, 68, 0.45)',
    fontSizePx: 23,
    life: 0.92,
    scale: 1.24,
    launchVy: 3.05,
    launchHoriz: 1.55,
    gravity: 5.2,
  },
  guard_break: {
    color: '#ff3838',
    stroke: '#260303',
    glow: 'rgba(255, 86, 56, 0.58)',
    fontSizePx: 26,
    life: 1.02,
    scale: 1.34,
    launchVy: 3.4,
    launchHoriz: 1.65,
    gravity: 5.0,
  },
  heal: {
    color: '#4ef28f',
    stroke: '#062412',
    glow: 'rgba(78, 242, 143, 0.35)',
    fontSizePx: 20,
    life: 0.85,
    scale: 1.1,
    launchVy: 1.8,
    launchHoriz: 0.55,
    gravity: 1.6,
  },
  loot: {
    color: '#5ceeff',
    stroke: '#06202b',
    fontSizePx: 18,
    life: 1.05,
    scale: 1.06,
    launchVy: 1.55,
    launchHoriz: 0.4,
    gravity: 1.2,
  },
  equip: {
    color: '#64f2ff',
    stroke: '#06202b',
    glow: 'rgba(100, 242, 255, 0.4)',
    fontSizePx: 20,
    life: 1.15,
    scale: 1.16,
    launchVy: 1.65,
    launchHoriz: 0.35,
    gravity: 1.1,
  },
};

function buildOutlineShadow(stroke: string, glow?: string): string {
  // Crisp 8-direction thick dark outline + deep grounded drop shadow
  const outline = [
    `-2px 0 0 ${stroke}`,
    `2px 0 0 ${stroke}`,
    `0 -2px 0 ${stroke}`,
    `0 2px 0 ${stroke}`,
    `-1.5px -1.5px 0 ${stroke}`,
    `1.5px -1.5px 0 ${stroke}`,
    `-1.5px 1.5px 0 ${stroke}`,
    `1.5px 1.5px 0 ${stroke}`,
    `0 3px 7px rgba(0, 0, 0, 0.88)`,
  ];
  if (glow) {
    outline.push(`0 0 10px ${glow}`);
  }
  return outline.join(', ');
}

const POOL_SIZE = 24;
const DAMAGE_WINDOW_TICKS = 12; // SPEC-0026 AC-3, measured from the first hit.

function formatFloat(value: string | number, kind: FloatTextKind): string {
  return typeof value === 'number' && kind === 'crit' ? `${value}!` : String(value);
}

/**
 * Zero-GC pooled DOM 3D-projected floating combat & loot text layer.
 */
export class FloatTextPool {
  private readonly container: HTMLElement | null;
  private readonly slots: FloatSlot[] = [];
  private readonly proj = new THREE.Vector3();
  private cursor = 0;

  constructor(container?: HTMLElement | null) {
    this.container = container ?? null;

    for (let i = 0; i < POOL_SIZE; i++) {
      let el: HTMLDivElement | null = null;
      if (this.container && typeof document !== 'undefined') {
        el = document.createElement('div');
        el.style.position = 'absolute';
        el.style.left = '0';
        el.style.top = '0';
        el.style.pointerEvents = 'none';
        el.style.userSelect = 'none';
        el.style.fontFamily = "'Cinzel', 'Georgia', system-ui, sans-serif";
        el.style.fontWeight = '900';
        el.style.letterSpacing = '0.02em';
        el.style.lineHeight = '1';
        el.style.whiteSpace = 'nowrap';
        el.style.willChange = 'transform, opacity';
        el.style.display = 'none';
        el.style.zIndex = '20';
        this.container.appendChild(el);
      }

      this.slots.push({
        active: false,
        el,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 2.2,
        vz: 0,
        gravity: 5.2,
        age: 0,
        life: 0.8,
        baseScale: 1,
        source: -1,
        target: -1,
        firstTick: 0,
        critical: false,
        total: 0,
      });
    }
  }

  public spawn(
    value: string | number,
    x: number,
    y: number,
    z: number,
    kind: FloatTextKind = 'normal',
    dirX?: number,
    dirZ?: number,
    hit?: Pick<SimEvent, 'actor' | 'other' | 'tick'>,
    critical = kind === 'crit'
  ): void {
    // SPEC-0026 AC-7. A zero vector means no bearing. Omitted directions keep the usual drift.
    const neutral = dirX === 0 && dirZ === 0;
    // Numeric hits only. Text such as "SLAIN" shares the incoming hit style.
    const isDamage = kind === 'normal' || kind === 'crit' || kind === 'stagger' || kind === 'heavy';
    const damage = typeof value === 'number' && isDamage && hit && hit.actor >= 0 && hit.other >= 0 ? hit : undefined;
    if (damage) {
      for (const s of this.slots) {
        if (!s.active || s.damageKind !== kind || s.critical !== critical ||
          s.source !== damage.actor || s.target !== damage.other) continue;
        const elapsed = damage.tick - s.firstTick;
        if (elapsed < 0 || elapsed >= DAMAGE_WINDOW_TICKS) continue;
        if (neutral) {
          s.vx = 0;
          s.vz = 0;
        }
        s.total += Number(value);
        const combined = formatFloat(s.total, kind);
        if (s.el) s.el.textContent = combined;
        if (feelTrace.on) traceEmit('float', combined, undefined, { kind, x, z, merged: true });
        return;
      }
    }
    const text = formatFloat(value, kind);
    if (feelTrace.on) traceEmit('float', text, undefined, { kind, x, z });
    // Pick an inactive slot if available, otherwise overwrite oldest via ring cursor
    let slot: FloatSlot | null = null;
    for (let i = 0; i < POOL_SIZE; i++) {
      const idx = (this.cursor + i) % POOL_SIZE;
      if (!this.slots[idx].active) {
        slot = this.slots[idx];
        this.cursor = (idx + 1) % POOL_SIZE;
        break;
      }
    }
    if (!slot) {
      slot = this.slots[this.cursor];
      this.cursor = (this.cursor + 1) % POOL_SIZE;
    }

    const st = STYLE_BY_KIND[kind] ?? STYLE_BY_KIND.normal;
    // Directional launch along strike vector (with subtle angular fan) or gentle outward drift
    let nx: number;
    let nz: number;
    const hasDir = dirX !== undefined || dirZ !== undefined;
    const rawLen = hasDir ? Math.hypot(dirX ?? 0, dirZ ?? 0) : 0;
    if (neutral) {
      nx = 0;
      nz = 0;
    } else if (rawLen > 1e-4) {
      const baseAngle = Math.atan2(dirZ ?? 0, dirX ?? 0);
      const fanAngle = baseAngle + (Math.random() - 0.5) * 0.82;
      nx = Math.cos(fanAngle);
      nz = Math.sin(fanAngle);
    } else {
      const randAngle = Math.random() * Math.PI * 2;
      nx = Math.cos(randAngle);
      nz = Math.sin(randAngle);
    }
    const horizSpeed = hasDir
      ? st.launchHoriz * (0.75 + Math.random() * 0.5)
      : st.launchHoriz * (0.35 + Math.random() * 0.45);

    slot.active = true;
    slot.damageKind = damage ? kind : undefined;
    slot.source = damage?.actor ?? -1;
    slot.target = damage?.other ?? -1;
    slot.firstTick = damage?.tick ?? 0;
    slot.critical = critical;
    slot.total = damage ? Number(value) : 0;
    slot.x = x + (Math.random() - 0.5) * 0.24;
    slot.y = y;
    slot.z = z + (Math.random() - 0.5) * 0.24;
    slot.vx = nx * horizSpeed;
    slot.vy = st.launchVy * (0.92 + Math.random() * 0.16);
    slot.vz = nz * horizSpeed;
    slot.gravity = st.gravity;
    slot.age = 0;
    slot.life = st.life;
    slot.baseScale = st.scale;

    if (slot.el) {
      slot.el.className = 'raid-float';
      slot.el.toggleAttribute('data-damage', !!damage);
      slot.el.toggleAttribute('data-heal', kind === 'heal');
      slot.el.textContent = text;
      slot.el.style.color = st.color;
      slot.el.style.fontSize = `${st.fontSizePx}px`;
      slot.el.style.textShadow = buildOutlineShadow(st.stroke, st.glow);
      slot.el.style.display = 'block';
      slot.el.style.opacity = '1';
    }
  }

  public update(dt: number, camera: THREE.Camera, viewportW: number, viewportH: number): void {
    const clampedDt = Math.min(0.05, Math.max(0, dt));
    const horizDrag = Math.exp(-clampedDt * 2.4);

    for (let i = 0; i < POOL_SIZE; i++) {
      const s = this.slots[i];
      if (!s.active) continue;

      s.age += clampedDt;
      if (s.age >= s.life) {
        s.active = false;
        if (s.el) {
          s.el.style.display = 'none';
          s.el.className = '';
        }
        continue;
      }

      // Parabolic arc with gentle gravity + horizontal air drag
      s.vx *= horizDrag;
      s.vz *= horizDrag;
      s.vy -= s.gravity * clampedDt;
      s.x += s.vx * clampedDt;
      s.y += s.vy * clampedDt;
      s.z += s.vz * clampedDt;

      if (!s.el) continue;

      this.proj.set(s.x, s.y, s.z).project(camera);
      if (this.proj.z > 1 || this.proj.z < -1) {
        s.el.style.display = 'none';
        continue;
      }

      const sx = (this.proj.x * 0.5 + 0.5) * viewportW;
      const sy = (-this.proj.y * 0.5 + 0.5) * viewportH;

      // Hades-style elastic pop-in: 0.55x -> 1.38x at t=0.08s -> 1.0x at t=0.22s
      let pop: number;
      if (s.age < 0.08) {
        const k = s.age / 0.08;
        const ease = 1 - Math.pow(1 - k, 3);
        pop = 0.55 + (1.38 - 0.55) * ease;
      } else if (s.age < 0.22) {
        const k = (s.age - 0.08) / 0.14;
        const ease = 1 - Math.pow(1 - k, 2);
        pop = 1.38 - (1.38 - 1.0) * ease;
      } else {
        pop = 1.0;
      }

      const u = s.age / s.life;
      const fadeStart = 0.7;
      const alpha = u > fadeStart ? Math.max(0, 1 - (u - fadeStart) / (1 - fadeStart)) : 1;
      const endTaper = u > fadeStart ? 1 - 0.12 * ((u - fadeStart) / (1 - fadeStart)) : 1;
      const scale = s.baseScale * pop * endTaper;

      s.el.style.display = 'block';
      s.el.style.opacity = alpha.toFixed(3);
      // The nameplate pass can lift a number above a fighter for this frame only.
      s.el.style.translate = '';
      s.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
    }
  }

  public clear(): void {
    for (const s of this.slots) {
      s.active = false;
      if (s.el) {
        s.el.style.display = 'none';
        s.el.className = '';
      }
    }
  }

  public getActiveCount(): number {
    let n = 0;
    for (const s of this.slots) if (s.active) n++;
    return n;
  }

  public dispose(): void {
    for (const s of this.slots) {
      if (s.el && s.el.parentElement) {
        s.el.parentElement.removeChild(s.el);
      }
      s.el = null;
      s.active = false;
    }
  }
}
