import * as THREE from 'three';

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
  age: number;
  life: number;
  baseScale: number;
}

const STYLE_BY_KIND: Record<
  FloatTextKind,
  { color: string; stroke: string; fontSizePx: number; life: number; scale: number }
> = {
  normal: { color: '#ffffff', stroke: '#101218', fontSizePx: 18, life: 0.72, scale: 1.0 },
  crit: { color: '#ffd452', stroke: '#2b1600', fontSizePx: 24, life: 0.92, scale: 1.32 },
  heavy: { color: '#ffc94a', stroke: '#291500', fontSizePx: 22, life: 0.85, scale: 1.2 },
  blocked: { color: '#aeb8c4', stroke: '#12151c', fontSizePx: 16, life: 0.65, scale: 0.94 },
  poised: { color: '#c4d4e6', stroke: '#121824', fontSizePx: 17, life: 0.72, scale: 1.0 },
  stagger: { color: '#ff4a4a', stroke: '#240606', fontSizePx: 22, life: 0.95, scale: 1.28 },
  guard_break: { color: '#ff3b3b', stroke: '#2b0404', fontSizePx: 25, life: 1.05, scale: 1.38 },
  heal: { color: '#52e68c', stroke: '#072414', fontSizePx: 20, life: 0.85, scale: 1.1 },
  loot: { color: '#5ceeff', stroke: '#06202b', fontSizePx: 18, life: 1.05, scale: 1.08 },
  equip: { color: '#64f2ff', stroke: '#06202b', fontSizePx: 20, life: 1.15, scale: 1.18 },
};

const POOL_SIZE = 24;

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
        el.style.fontWeight = '800';
        el.style.letterSpacing = '0.03em';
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
        vy: 1.3,
        age: 0,
        life: 0.8,
        baseScale: 1,
      });
    }
  }

  public spawn(
    text: string,
    x: number,
    y: number,
    z: number,
    kind: FloatTextKind = 'normal'
  ): void {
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
    slot.active = true;
    slot.x = x + (Math.random() - 0.5) * 0.36;
    slot.y = y;
    slot.z = z + (Math.random() - 0.5) * 0.36;
    slot.vx = (Math.random() - 0.5) * 0.45;
    slot.vy = kind === 'crit' || kind === 'guard_break' ? 1.85 : 1.35;
    slot.age = 0;
    slot.life = st.life;
    slot.baseScale = st.scale;

    if (slot.el) {
      slot.el.textContent = text;
      slot.el.style.color = st.color;
      slot.el.style.fontSize = `${st.fontSizePx}px`;
      slot.el.style.textShadow = `0 2px 6px ${st.stroke}, 0 0 2px ${st.stroke}, 1px 1px 0 ${st.stroke}, -1px -1px 0 ${st.stroke}`;
      slot.el.style.display = 'block';
      slot.el.style.opacity = '1';
    }
  }

  public update(dt: number, camera: THREE.Camera, viewportW: number, viewportH: number): void {
    for (let i = 0; i < POOL_SIZE; i++) {
      const s = this.slots[i];
      if (!s.active) continue;

      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        if (s.el) s.el.style.display = 'none';
        continue;
      }

      const t = s.age / s.life;
      s.x += s.vx * dt;
      s.y += s.vy * dt * Math.max(0.15, 1 - t * 0.75);

      if (!s.el) continue;

      this.proj.set(s.x, s.y, s.z).project(camera);
      if (this.proj.z > 1 || this.proj.z < -1) {
        s.el.style.display = 'none';
        continue;
      }

      const sx = (this.proj.x * 0.5 + 0.5) * viewportW;
      const sy = (-this.proj.y * 0.5 + 0.5) * viewportH;

      // Crisp pop-in over first 12% of life, gentle fade over final 35%
      const pop = t < 0.12 ? 0.65 + (t / 0.12) * 0.55 : 1.2 - Math.min(0.22, (t - 0.12) * 0.4);
      const scale = s.baseScale * pop;
      const alpha = t > 0.65 ? Math.max(0, 1 - (t - 0.65) / 0.35) : 1;

      s.el.style.display = 'block';
      s.el.style.opacity = alpha.toFixed(3);
      s.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(2)})`;
    }
  }

  public clear(): void {
    for (const s of this.slots) {
      s.active = false;
      if (s.el) s.el.style.display = 'none';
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
