// SPEC-0013 kit bar: six `.rc-ability` plates in role order Light · Heavy · Mobility · Q · E · R (R wider). Keycaps follow
// the control scheme, a conic sweep plus seconds shows a cooldown, brass rim + burst mark "ready", and the charge
// fills the active plate. The skill name lives in the tooltip and the accessible label only.
import { CLASS_META, CMD, type PlayerClassId } from '../../sim/types';
import type { UnifiedInput } from '../../sim/input';
import type { ControlScheme } from '../../meta/types';
import { skillArtUrl, slotSkillArtId, type SkillSlot } from '../art';
import { UI_ICONS } from '../icons';
import {
  cooldownFraction,
  cooldownText,
  DEFAULT_KIT_BINDS,
  KIT_ROLES,
  KIT_ROLE_LABEL,
  kitKeycaps,
  nextCooldownTotal,
  plateLabel,
  type HeavyCharge,
  type KitBinds,
  type KitRole,
} from './kitModel';

/** How long a plate keeps `.is-burst` after its cooldown ends (matches `rc-burst`, 420 ms). */
const BURST_MS = 420;
/** The sweep is written in steps of this much, so a 60 Hz cooldown does not restyle the plate every frame. */
const SWEEP_STEP = 1 / 120;

/** A small chevron pair for the Mobility plate (there is no painted dodge icon). */
const DASH_GLYPH =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5l8 7-8 7V5zm10 0l8 7-8 7V5z" fill="currentColor"/></svg>';

const SKILL_CMD = { q: CMD.SKILL_Q, e: CMD.SKILL_E, r: CMD.SKILL_R };
const SKILL_SLOT: Partial<Record<KitRole, SkillSlot>> = { heavy: 'w', q: 'q', e: 'e', r: 'r' };

interface Plate {
  role: KitRole;
  cell: HTMLElement;
  btn: HTMLButtonElement;
  art: HTMLElement;
  sec: HTMLElement;
  /** The conic cooldown sweep: the only element `--cd` is written on. */
  cd: HTMLElement;
  key: HTMLElement;
  tipName: HTMLElement;
  tipMeta: HTMLElement;
  tipDetail: HTMLElement;
  totalTicks: number;
  lastTicks: number;
  lastCd: number;
  lastSec: string;
  burstTimer: number;
}

export interface KitRender {
  classId: PlayerClassId;
  /** Fixed move names per role (`kitSkillNames`); roles without a name fall back to the role label. */
  names: Partial<Record<KitRole, string>>;
  /** Cooldown ticks left, from the bridge. */
  cooldowns: { q: number; w?: number; e: number; r: number };
  charge: HeavyCharge;
  chargeRole?: 'heavy' | 'q';
}

export class KitBar {
  readonly element: HTMLElement;
  private readonly plates = new Map<KitRole, Plate>();
  private scheme: ControlScheme = 'moba';
  private binds: KitBinds = { ...DEFAULT_KIT_BINDS };
  private lastArtSig = '';
  private lastCapSig = '';
  private readonly chargeBar = document.createElement('span');

  private readonly touch: boolean;

  constructor(private readonly input: UnifiedInput) {
    this.touch = input.isTouchMode;
    this.element = document.createElement('div');
    this.element.className = 'hud-kit';
    this.element.id = 'kit-bar';
    this.element.setAttribute('role', 'group');
    this.element.setAttribute('aria-label', 'Abilities');
    for (const role of KIT_ROLES) this.element.append(this.buildPlate(role).cell);
    this.chargeBar.className = 'hud-ab__charge';
    this.chargeBar.setAttribute('aria-hidden', 'true');
    this.chargeBar.append(document.createElement('i'));
    this.plateEl('heavy').append(this.chargeBar);
    this.syncKeycaps();
  }

  private press(role: KitRole): void {
    switch (role) {
      case 'light':
        this.input.queueCmd(CMD.LIGHT);
        break;
      case 'heavy':
        this.input.queueCmd(CMD.HEAVY);
        this.input.queueCmd(CMD.HEAVY_RELEASE);
        break;
      case 'mobility':
        this.input.triggerDodge();
        break;
      case 'q':
        this.input.queueCmd(CMD.SKILL_Q);
        if (!this.touch) this.input.queueCmd(CMD.SKILL_RELEASE);
        break;
      case 'e':
      case 'r':
        this.input.queueCmd(SKILL_CMD[role]);
        this.input.queueCmd(CMD.SKILL_RELEASE);
        break;
    }
  }

  private buildPlate(role: KitRole): Plate {
    const cell = document.createElement('span');
    cell.className = `hud-cell${role === 'mobility' || role === 'q' ? ' hud-cell--gap' : ''}${role === 'r' ? ' hud-cell--ult' : ''}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `rc-ability is-ready${role === 'r' ? ' rc-ability--ult' : ''}`;
    btn.dataset.ability = role;
    if (!this.touch) {
      btn.addEventListener('click', () => {
        btn.blur(); // a focused button would swallow the next Space (dodge)
        this.press(role);
      });
    } else if (role !== 'light') {
      // Touch (thumb arc): Heavy and Ranger Q can charge. Light is the aim stick, wired by `touch.ts`.
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        btn.setPointerCapture?.(e.pointerId);
        btn.classList.add('pressed');
        if (role === 'heavy') this.input.setTouchHeavy(true);
        else this.press(role);
      });
      const release = () => {
        if (!btn.classList.contains('pressed')) return;
        btn.classList.remove('pressed');
        if (role === 'heavy') this.input.setTouchHeavy(false);
        if (role === 'q') this.input.queueCmd(CMD.SKILL_RELEASE);
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    }

    const art = document.createElement('span');
    art.className = 'hud-ab__art';
    const cd = document.createElement('span');
    cd.className = 'rc-ability__cd';
    cd.setAttribute('aria-hidden', 'true');
    const sec = document.createElement('span');
    sec.className = 'rc-ability__sec';
    sec.setAttribute('aria-hidden', 'true');
    const key = document.createElement('span');
    key.className = 'rc-key rc-key--sm';
    btn.append(art, cd, sec);

    btn.append(key);

    const tip = document.createElement('span');
    tip.className = 'hud-tip rc-cut';
    tip.setAttribute('aria-hidden', 'true');
    const tipName = document.createElement('span');
    tipName.className = 'hud-tip__name';
    const tipMeta = document.createElement('span');
    tipMeta.className = 'hud-tip__meta';
    const tipDetail = document.createElement('span');
    tipDetail.className = 'hud-tip__detail';
    tip.append(tipName, tipMeta, tipDetail);
    cell.append(btn, tip);

    const plate: Plate = {
      role,
      cell,
      btn,
      art,
      sec,
      cd,
      key,
      tipName,
      tipMeta,
      tipDetail,
      totalTicks: 0,
      lastTicks: 0,
      lastCd: -1,
      lastSec: '',
      burstTimer: 0,
    };
    this.plates.set(role, plate);
    return plate;
  }

  /** The plate button for a role (Phase 5 pins refusal toasts above it). */
  plateEl(role: KitRole): HTMLElement {
    return this.plates.get(role)!.btn;
  }

  /** The cell around a plate: its box also holds the keycap, so a toast anchors to this. */
  cellEl(role: KitRole): HTMLElement {
    return this.plates.get(role)!.cell;
  }

  /** Keycaps follow the control scheme and the player's binds (SPEC-0013 AC-2). */
  setControls(scheme: ControlScheme, binds?: Partial<KitBinds>): void {
    if (binds) this.binds = { ...this.binds, ...binds };
    if (scheme !== this.scheme || binds) {
      this.scheme = scheme;
      this.syncKeycaps();
    }
  }

  private syncKeycaps(): void {
    const caps = kitKeycaps(this.scheme, this.binds);
    const sig = KIT_ROLES.map((r) => caps[r]).join('|');
    if (sig === this.lastCapSig) return;
    this.lastCapSig = sig;
    for (const role of KIT_ROLES) {
      const p = this.plates.get(role)!;
      p.key.textContent = caps[role];
      p.key.classList.toggle('rc-key--mouse', /LMB|RMB/.test(caps[role]));
    }
  }

  /** The keycap text on each plate, in role order (for tests and Phase 5). */
  keycaps(): string[] {
    return KIT_ROLES.map((r) => this.plates.get(r)!.key.textContent ?? '');
  }

  /** SPEC-0013 §3: the kit stays in the DOM while downed, dimmed by CSS and not interactive. */
  setDowned(downed: boolean): void {
    this.element.classList.toggle('is-downed', downed);
    this.element.setAttribute('aria-disabled', downed ? 'true' : 'false');
  }

  /** The skill name a plate shows in its tooltip ("Whirling Blade"): the refusal toast's "{Skill} ready in N.N s". */
  skillName(role: KitRole): string {
    return this.plates.get(role)?.tipName.textContent ?? KIT_ROLE_LABEL[role];
  }

  /** A refused press: coral outline and a 2×4 px shake for 160 ms (`.is-refused`). Phase 5 calls this from the sim refusal event. */
  flashRefused(role: KitRole): void {
    flashRefusedClass(this.plateEl(role));
  }

  render(s: KitRender): void {
    const artSig = s.classId;
    if (artSig !== this.lastArtSig) {
      this.lastArtSig = artSig;
      this.paintArt(s);
    }
    const ticksByRole: Record<KitRole, number> = {
      light: 0,
      heavy: s.cooldowns.w ?? 0,
      mobility: 0,
      q: s.cooldowns.q,
      e: s.cooldowns.e,
      r: s.cooldowns.r,
    };
    for (const role of KIT_ROLES) {
      const p = this.plates.get(role)!;
      this.renderCooldown(p, ticksByRole[role]);
      const name = s.names[role] ?? '';
      const cdTxt = cooldownText(ticksByRole[role]);
      const cap = this.touch ? '' : (p.key.textContent ?? '');
      const label = plateLabel(role, name, cap, cdTxt);
      if (p.btn.getAttribute('aria-label') !== label) p.btn.setAttribute('aria-label', label);
      const tipName = name || KIT_ROLE_LABEL[role];
      if (p.tipName.textContent !== tipName) p.tipName.textContent = tipName;
      const meta = `${KIT_ROLE_LABEL[role]}${cap ? ` · ${cap}` : ''}${cdTxt ? ` · ${cdTxt} s` : ''}`;
      if (p.tipMeta.textContent !== meta) p.tipMeta.textContent = meta;
    }
    this.renderCharge(s.charge, s.chargeRole);
  }

  private renderCooldown(p: Plate, ticks: number): void {
    const total = nextCooldownTotal(p.totalTicks, p.lastTicks, ticks);
    const wasCooling = p.lastTicks > 0;
    p.totalTicks = total;
    p.lastTicks = ticks;
    const cooling = ticks > 0;
    const frac = cooldownFraction(ticks, total);
    const step = Math.round(frac / SWEEP_STEP) * SWEEP_STEP;
    if (step !== p.lastCd) {
      p.lastCd = step;
      p.cd.style.setProperty('--cd', step.toFixed(3)); // on the childless sweep element only
    }
    const txt = cooldownText(ticks);
    if (txt !== p.lastSec) {
      p.lastSec = txt;
      p.sec.textContent = txt;
    }
    p.btn.classList.toggle('is-ready', !cooling);
    if (wasCooling && !cooling) this.burst(p);
  }

  private burst(p: Plate): void {
    p.btn.classList.add('is-burst');
    window.clearTimeout(p.burstTimer);
    p.burstTimer = window.setTimeout(() => p.btn.classList.remove('is-burst'), BURST_MS);
  }

  private renderCharge(c: HeavyCharge, role: 'heavy' | 'q' = 'heavy'): void {
    const bar = this.chargeBar;
    const plate = this.plateEl(c.show ? role : 'heavy');
    if (bar.parentElement !== plate) plate.append(bar);
    bar.classList.toggle('is-on', c.show);
    bar.classList.toggle('is-max', c.show && c.max);
    const fill = bar.firstElementChild as HTMLElement;
    const scale = c.show ? c.fraction.toFixed(3) : '0';
    if (fill.dataset.s !== scale) {
      fill.dataset.s = scale;
      fill.style.transform = `scaleX(${scale})`; // per-frame: transform only
    }
  }

  private paintArt(s: KitRender): void {
    for (const role of KIT_ROLES) {
      const p = this.plates.get(role)!;
      const slot = SKILL_SLOT[role];
      if (slot) {
        const tip = CLASS_META[s.classId].skillTips[slot];
        const detail = `${tip.cooldown}s cooldown · ${tip.text}`;
        p.tipDetail.textContent = detail;
        p.btn.setAttribute('aria-description', detail);
        const img = document.createElement('img');
        img.className = 'rc-ability__art';
        img.src = skillArtUrl(slotSkillArtId(s.classId, slot));
        img.alt = '';
        img.draggable = false;
        p.art.replaceChildren(img);
      } else if (role === 'light') {
        const icon = s.classId === 'z_archer' ? UI_ICONS.bow(26) : s.classId === 'wizard' ? UI_ICONS.staff(26) : UI_ICONS.sword(26);
        p.art.innerHTML = `<span class="hud-ab__glyph">${icon}</span>`;
      } else {
        p.art.innerHTML = `<span class="hud-ab__glyph">${DASH_GLYPH}</span>`;
      }
    }
  }
}

/** Adds `.is-refused` to a control and drops it after the 160 ms shake (the kit animation is 300 ms, CSS shortens it). */
export const REFUSED_MS = 160;
export function flashRefusedClass(node: HTMLElement): void {
  node.classList.remove('is-refused');
  void node.offsetWidth; // restart the animation when a press is refused twice in a row
  node.classList.add('is-refused');
  window.setTimeout(() => node.classList.remove('is-refused'), REFUSED_MS);
}
