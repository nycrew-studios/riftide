import type { Camera } from 'three';
import { DEFAULT_KEYBINDS } from '../meta/settingsStore';
import type { ControlScheme, KeybindMap } from '../meta/types';
import {
  MobaController,
  type MobaWorldContext,
  yawToward,
} from './mobaControls';
import { InputActions } from './inputActions';
import { InputCursor, type CursorPress } from './inputCursor';
import { CMD, type FrameInput } from './types';

export interface InputCallbacks {
  groundHeight?: (x: number, z: number) => number;
  onInteract?: () => void;
  onInteractRelease?: () => void;
  /** SPEC-0003: the stranger-revive key or the touch Revive button, held as interact is. */
  onReviveStranger?: () => void;
  onReviveStrangerRelease?: () => void;
  onSpectateCycle?: (delta: number) => void;
  onToggleBag?: () => void;
  onToggleDebug?: () => void;
  onToggleCameraTuner?: () => void;
  isCameraOrbitUnlocked?: () => boolean;
  onPause?: () => void;
  onToggleMute?: () => void;
  onQuickSwapClass?: (idx: number) => void;
  onUseUtility?: (beltIndex: number) => void;
  onUseConsumable?: (slotIndex: number) => void;
  onZoomDelta?: (delta: number) => void;
}

interface PendingOrder {
  kind: 'right_click' | 'attack_cursor' | 'attack_move' | 'nearest';
  press: CursorPress | null;
}

export class UnifiedInput {
  readonly isTouchMode: boolean;
  private readonly canvas: HTMLCanvasElement;
  private readonly keys = new Set<string>();
  private readonly mouseHeld = new Set<number>();
  private queuedMask = 0;
  private mobaHeavyKeyHeld = false;
  private heldSkill: { code: string; cmd: number } | null = null;
  private readonly cursor = new InputCursor();
  private readonly actions = new InputActions();
  private lightPress: CursorPress | null = null;
  private aimYaw = 0;

  // Control scheme (League point-and-click vs classic WASD)
  private controlScheme: ControlScheme = 'moba';
  private readonly moba = new MobaController();
  private pendingOrder: PendingOrder | null = null;

  // Touch state
  private touchMoveX = 0;
  private touchMoveZ = 0;
  private touchAimActive = false;
  private touchAimX = 0;
  private touchAimZ = -1;
  private touchAttackHeld = false;
  private touchHeavyHeld = false;
  private interactHeld = false;
  private strangerHeld = false;

  private readonly callbacks: InputCallbacks;
  private enabled = false;
  private keybinds: KeybindMap = { ...DEFAULT_KEYBINDS };

  constructor(canvas: HTMLCanvasElement, callbacks: InputCallbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    const params = new URLSearchParams(window.location.search);
    this.isTouchMode =
      params.get('touch') === '1' ||
      (typeof window !== 'undefined' &&
        'ontouchstart' in window &&
        window.matchMedia('(pointer: coarse)').matches);

    const urlScheme = params.get('controls');
    if (urlScheme === 'wasd' || urlScheme === 'moba') {
      this.controlScheme = urlScheme;
    }

    this.bindDesktop(canvas);
  }

  getControlScheme(): ControlScheme {
    return this.controlScheme;
  }

  isMobaActive(): boolean {
    return !this.isTouchMode && this.controlScheme === 'moba';
  }

  setControlScheme(scheme: ControlScheme): void {
    if (this.controlScheme === scheme) return;
    this.controlScheme = scheme;
    this.clearInput();
  }

  getMobaController(): MobaController {
    return this.moba;
  }

  setKeybinds(kb: KeybindMap): void {
    this.keybinds = { ...kb };
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.clearInput();
  }

  private clearInput(): void {
    this.keys.clear();
    this.mouseHeld.clear();
    this.queuedMask = 0;
    this.touchMoveX = 0;
    this.touchMoveZ = 0;
    this.touchAimActive = false;
    this.touchAttackHeld = false;
    this.touchHeavyHeld = false;
    this.interactHeld = false;
    this.strangerHeld = false;
    this.mobaHeavyKeyHeld = false;
    this.heldSkill = null;
    this.pendingOrder = null;
    this.actions.clear();
    this.lightPress = null;
    this.moba.reset();
    this.canvas.style.cursor = '';
  }

  /** Keys already down when input switched on (the deploy veil swallowed their keydown). Movement state only; no command fires. */
  holdKeys(codes: Iterable<string>): void {
    if (!this.enabled) return;
    for (const code of codes) this.keys.add(code);
  }

  isInteractHeld(): boolean {
    return this.interactHeld;
  }

  isReviveStrangerHeld(): boolean {
    return this.strangerHeld;
  }

  /** The V key or the touch Revive button goes down or up: one press, one release. */
  setReviveStrangerHeld(held: boolean): void {
    if (held === this.strangerHeld) return;
    this.strangerHeld = held;
    if (held) this.callbacks.onReviveStranger?.();
    else this.callbacks.onReviveStrangerRelease?.();
  }

  setTouchInteract(held: boolean): void {
    if (held && !this.interactHeld) {
      this.interactHeld = true;
      this.callbacks.onInteract?.();
    } else if (!held && this.interactHeld) {
      this.interactHeld = false;
      this.callbacks.onInteractRelease?.();
    }
  }

  setTouchMove(nx: number, nz: number): void {
    this.touchMoveX = Math.max(-1, Math.min(1, nx));
    this.touchMoveZ = Math.max(-1, Math.min(1, nz));
  }

  setTouchAim(nx: number, nz: number, active: boolean): void {
    this.touchAimActive = active;
    if (active && Math.hypot(nx, nz) > 0.12) {
      this.touchAimX = nx;
      this.touchAimZ = nz;
      this.aimYaw = Math.atan2(-nx, -nz);
    }
  }

  setTouchAttack(held: boolean): void {
    if (held && !this.touchAttackHeld) {
      this.queueCmd(CMD.LIGHT);
    }
    this.touchAttackHeld = held;
  }

  setTouchHeavy(held: boolean): void {
    if (held && !this.touchHeavyHeld) {
      this.queueCmd(CMD.HEAVY);
    } else if (!held && this.touchHeavyHeld) {
      this.queueCmd(CMD.HEAVY_RELEASE);
    }
    this.touchHeavyHeld = held;
  }

  private touchYaw(mx: number, mz: number): number {
    if (this.touchAimActive) return Math.atan2(-this.touchAimX, -this.touchAimZ);
    return Math.hypot(mx, mz) > 0.15 ? Math.atan2(-mx, -mz) : this.aimYaw;
  }

  queueCmd(cmd: number, releasedSkill?: number): void {
    if (cmd === CMD.LIGHT && this.isMobaActive()) {
      // The HUD's Light plate is not a world click. Request a valid target.
      this.mouseHeld.delete(2);
      this.pendingOrder = { kind: 'nearest', press: null };
      return;
    }
    const yaw = this.isTouchMode ? this.touchYaw(this.getMoveX(), this.getMoveZ()) : this.aimYaw;
    if (this.actions.enqueue(cmd, this.isTouchMode ? null : this.cursor, yaw, releasedSkill)) {
      if (this.isMobaActive() && cmd !== CMD.SKILL_RELEASE && cmd !== CMD.HEAVY_RELEASE) {
        this.moba.onSkillOrDodge();
      }
      return;
    }
    this.queuedMask |= 1 << cmd;
    if (cmd === CMD.LIGHT && !this.isTouchMode) this.lightPress = this.cursor.capture();
  }

  /** Programmatic League right-click helper (also used by automated tests). */
  triggerMobaRightClickWorld(
    worldX: number,
    worldZ: number,
    ctx: MobaWorldContext,
    attackMoveModifier = false
  ): void {
    this.pendingOrder = null;
    this.mouseHeld.delete(2);
    this.moba.issueRightClick(worldX, worldZ, ctx, attackMoveModifier);
  }

  triggerDodge(): void {
    if (this.isMobaActive()) {
      this.queueCmd(CMD.DODGE_FORWARD);
      return;
    }
    const mx = this.getMoveX();
    const mz = this.getMoveZ();
    if (Math.abs(mx) > Math.abs(mz)) {
      this.queueCmd(mx < 0 ? CMD.DODGE_LEFT : CMD.DODGE_RIGHT);
    } else if (mz > 0.25) {
      this.queueCmd(CMD.DODGE_BACK);
    } else {
      this.queueCmd(CMD.DODGE_FORWARD);
    }
  }

  private getMoveX(): number {
    if (Math.abs(this.touchMoveX) > 0.05) return this.touchMoveX;
    let x = 0;
    if (this.keys.has(this.keybinds.moveLeft) || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has(this.keybinds.moveRight) || this.keys.has('ArrowRight')) x += 1;
    return x;
  }

  private getMoveZ(): number {
    if (Math.abs(this.touchMoveZ) > 0.05) return this.touchMoveZ;
    let z = 0;
    if (this.keys.has(this.keybinds.moveUp) || this.keys.has('ArrowUp')) z -= 1;
    if (this.keys.has(this.keybinds.moveDown) || this.keys.has('ArrowDown')) z += 1;
    return z;
  }

  private applyOrder(ctx: MobaWorldContext): void {
    const order = this.pendingOrder;
    this.pendingOrder = null;
    if (!order) return;
    const hit = this.cursor.resolve(order.press);
    if (order.kind === 'nearest') {
      this.moba.issueAttackNearest(ctx, hit ?? undefined);
    } else if (hit && order.kind === 'attack_cursor') {
      this.moba.issueAttackOnCursor(hit.x, hit.z, ctx, hit.ray);
    } else if (hit) {
      this.moba.issueRightClick(hit.x, hit.z, ctx, order.kind === 'attack_move', hit.ray);
    }
    // Only a ground press can keep issuing drag moves after arrival. Releasing a
    // target (including a kill while RMB is down) must never initiate a walk.
    if (this.moba.getOrderKind() !== 'move') this.mouseHeld.delete(2);
  }

  sample(
    camera: Camera,
    heroX: number,
    heroZ: number,
    mobaCtx?: MobaWorldContext
  ): FrameInput {
    const frame: FrameInput = { moveX: 0, moveZ: 0, aimYaw: this.aimYaw, cmdMask: 0, targetId: -1 };
    if (!this.enabled) return frame;

    const cursor = this.cursor.sample(camera, mobaCtx?.hero.y ?? 0, this.callbacks.groundHeight);
    const action = this.actions.take();
    const cast = action?.cast === true;
    const light = (this.queuedMask & (1 << CMD.LIGHT)) !== 0;
    frame.cmdMask = action?.mask ?? 0;
    if (!cast) {
      // Preserve a simultaneous tap until it can actually be aimed at a target.
      frame.cmdMask |= this.queuedMask & ~(1 << CMD.LIGHT);
      this.queuedMask = 0;
    }
    if (cursor && !this.isTouchMode) {
      frame.aimYaw = yawToward(cursor.x - heroX, cursor.z - heroZ, this.aimYaw);
    }

    if (this.isMobaActive()) {
      if (mobaCtx) {
        if (cursor) this.moba.updateHover(cursor.x, cursor.z, mobaCtx, cursor.ray);
        else this.moba.clearHover();
        if (this.pendingOrder) this.applyOrder(mobaCtx);
        else if (!cast && this.mouseHeld.has(2) && cursor) {
          this.moba.issueMoveDrag(cursor.x, cursor.z);
        }

        const steering = this.moba.computeSteering(mobaCtx, frame.aimYaw);
        const crosshair = this.moba.isAttackMoveArmed() || this.moba.getHoveredHostileId() != null;
        const style = crosshair ? 'crosshair' : '';
        if (this.canvas.style.cursor !== style) this.canvas.style.cursor = style;

        if (!cast) frame.aimYaw = steering.aimYaw;
        if (steering.lockedTargetId !== null) {
          // A target alone requests the sim's chase. Keep the lock locally
          // while a cast owns the frame; never steer through a wall here.
          if (!cast && (!this.actions.heavyHeld || mobaCtx.hero.basicWindupLeft)) {
            frame.targetId = steering.lockedTargetId;
          }
        } else {
          frame.moveX = steering.moveX;
          frame.moveZ = steering.moveZ;
          if (!cast) {
            const dest = this.moba.getDestination();
            if (dest) {
              frame.aimX = dest.x;
              frame.aimZ = dest.z;
            }
          }
        }
      }
    } else {
      const mx = this.getMoveX();
      const mz = this.getMoveZ();
      const len = Math.hypot(mx, mz);
      frame.moveX = mx / Math.max(1, len);
      frame.moveZ = mz / Math.max(1, len);
      if (this.isTouchMode) frame.aimYaw = this.touchYaw(mx, mz);

      const attacking = light || (this.isTouchMode ? this.touchAttackHeld : this.mouseHeld.has(0));
      const hero = mobaCtx?.hero;
      if (!cast && attacking && mobaCtx && hero?.active && !hero.ko && hero.hp > 0) {
        const hit = light ? this.cursor.resolve(this.lightPress) : cursor;
        const target = this.isTouchMode
          ? this.moba.findNearestHostileInRange(mobaCtx)
          : hit && this.moba.pickHostileAt(hit.x, hit.z, mobaCtx, hit.ray);
        if (target) {
          frame.targetId = target.id;
          frame.aimYaw = yawToward(target.x - heroX, target.z - heroZ, frame.aimYaw);
        }
      }
    }

    if (cast) {
      const hit = this.cursor.resolve(action.press);
      // A stick (or a keyboard before first mouse motion) supplies direction only.
      frame.aimX = hit?.x ?? heroX - Math.sin(action.yaw) * 10;
      frame.aimZ = hit?.z ?? heroZ - Math.cos(action.yaw) * 10;
      frame.aimYaw = yawToward(frame.aimX - heroX, frame.aimZ - heroZ, action.yaw);
    } else {
      this.lightPress = null;
      if (frame.targetId !== -1) frame.cmdMask |= 1 << CMD.LIGHT;
    }
    this.aimYaw = frame.aimYaw;
    return frame;
  }

  getAimYaw(): number {
    return this.aimYaw;
  }

  setAimYaw(yaw: number): void {
    this.aimYaw = yaw;
  }

  /**
   * Bounded world-space aim-offset panning (dx, dz) for WASD / touch scouting.
   * Disabled in MOBA mode so the ground under the cursor stays rock-steady when clicking.
   */
  getAimPan(out: { x: number; z: number }, maxMeters = 2.4): void {
    if (!this.enabled || this.isMobaActive()) {
      out.x = 0;
      out.z = 0;
      return;
    }
    if (this.isTouchMode) {
      if (this.touchAimActive) {
        out.x = this.touchAimX * maxMeters;
        out.z = this.touchAimZ * maxMeters;
      } else {
        out.x = 0;
        out.z = 0;
      }
      return;
    }
    if (!this.cursor.active) {
      out.x = 0;
      out.z = 0;
      return;
    }
    const nx = this.cursor.ndc.x;
    const nz = -this.cursor.ndc.y;
    const mag = Math.hypot(nx, nz);
    const deadzone = 0.22;
    if (mag <= deadzone) {
      out.x = 0;
      out.z = 0;
      return;
    }
    const t = Math.min(1, (mag - deadzone) / (1 - deadzone));
    const scale = (t * maxMeters) / mag;
    out.x = nx * scale;
    out.z = nz * scale;
  }

  private bindDesktop(canvas: HTMLCanvasElement): void {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (typeof HTMLElement !== 'undefined') {
        const target = e.target instanceof HTMLElement ? e.target : document.activeElement;
        if (target instanceof HTMLElement &&
            (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) {
          return;
        }
      }
      if (
        ['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)
      ) {
        e.preventDefault();
      }
      const firstPress = !e.repeat;
      this.keys.add(e.code);
      if (!firstPress) return;

      const kb = this.keybinds;
      const mobaMode = this.isMobaActive();

      if (e.code === kb.skillQ || e.code === kb.skillE || e.code === kb.skillR) {
        const cmd = e.code === kb.skillQ ? CMD.SKILL_Q : e.code === kb.skillE ? CMD.SKILL_E : CMD.SKILL_R;
        // Q/E/R share one release bit. An overlapping tap must not release a charging Q.
        if (this.heldSkill?.cmd !== CMD.SKILL_Q) this.heldSkill = { code: e.code, cmd };
        this.queueCmd(cmd);
      } else if (mobaMode && e.code === kb.skillW) {
        this.mobaHeavyKeyHeld = true;
        this.queueCmd(CMD.HEAVY);
      } else if (mobaMode && e.code === kb.stopMove) {
        this.pendingOrder = null;
        this.mouseHeld.delete(2);
        this.actions.clear(false);
        this.moba.stop();
      } else if (mobaMode && e.code === kb.attackMove) {
        this.mouseHeld.delete(2);
        this.moba.setAttackMoveArmed(true);
        this.pendingOrder = { kind: 'nearest', press: this.cursor.capture() };
      } else if (e.code === 'Space' && !this.isTouchMode) {
        this.queueCmd(CMD.DODGE_FORWARD);
      } else if (
        e.code === 'Space' ||
        (!mobaMode && (e.code === kb.dodge || e.code === 'ShiftRight')) ||
        (mobaMode && e.code === kb.dodge && e.code !== 'ShiftLeft' && e.code !== 'ShiftRight')
      ) {
        this.triggerDodge();
      } else if (e.code === kb.tonic) {
        // The quick-tonic key (H); digits 1-4 are the consumable belt below (SPEC-0013: key 5 is unbound), slot 1 being the tonic
        this.queueCmd(CMD.TONIC);
      } else if (
        e.code === 'Digit1' ||
        e.code === 'Digit2' ||
        e.code === 'Digit3' ||
        e.code === 'Digit4'
      ) {
        const slotIndex = Number(e.code.charAt(5)) - 1;
        if (this.callbacks.onUseConsumable) {
          this.callbacks.onUseConsumable(slotIndex);
        } else if (slotIndex < 4 && this.callbacks.onUseUtility) {
          this.callbacks.onUseUtility(slotIndex);
        } else if (slotIndex < 3 && this.callbacks.onQuickSwapClass) {
          this.callbacks.onQuickSwapClass(slotIndex);
        } else if (slotIndex === 0 || slotIndex === 3) {
          this.queueCmd(CMD.TONIC);
        }
      } else if (e.code === kb.interact) {
        this.interactHeld = true;
        this.callbacks.onInteract?.();
      } else if (e.code === kb.reviveStranger) {
        this.setReviveStrangerHeld(true);
      } else if (e.code === kb.camera) {
        this.callbacks.onToggleCameraTuner?.();
      } else if (e.code === kb.bag) {
        this.callbacks.onToggleBag?.();
      } else if (e.code === 'BracketLeft') {
        this.callbacks.onSpectateCycle?.(-1);
      } else if (e.code === 'BracketRight') {
        this.callbacks.onSpectateCycle?.(1);
      } else if (e.code === 'F3') {
        this.callbacks.onToggleDebug?.();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (this.heldSkill?.code === e.code) {
        this.queueCmd(CMD.SKILL_RELEASE, this.heldSkill.cmd);
        this.heldSkill = null;
      }
      if (e.code === this.keybinds.skillW && this.mobaHeavyKeyHeld) {
        this.mobaHeavyKeyHeld = false;
        this.queueCmd(CMD.HEAVY_RELEASE);
      }
      if (e.code === this.keybinds.attackMove) this.moba.setAttackMoveArmed(false);
      if (e.code === this.keybinds.interact && this.interactHeld) {
        this.interactHeld = false;
        this.callbacks.onInteractRelease?.();
      }
      if (e.code === this.keybinds.reviveStranger) this.setReviveStrangerHeld(false);
    });

    window.addEventListener('blur', () => {
      const interact = this.interactHeld;
      const stranger = this.strangerHeld;
      this.clearInput();
      this.cursor.active = false;
      if (interact) this.callbacks.onInteractRelease?.();
      if (stranger) this.callbacks.onReviveStrangerRelease?.();
    });

    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      this.cursor.move(canvas, e);
    });
    canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'touch') this.cursor.active = false;
    });

    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || !this.enabled) return;
      if (this.callbacks.isCameraOrbitUnlocked?.()) return;
      this.cursor.move(canvas, e);
      this.mouseHeld.add(e.button);

      if (this.isMobaActive()) {
        if (e.button === 2 || e.button === 0) {
          this.pendingOrder = {
            kind: e.button === 0 ? 'attack_cursor' : e.shiftKey ? 'attack_move' : 'right_click',
            press: this.cursor.capture(),
          };
        }
        return;
      }

      if (e.button === 0) this.queueCmd(CMD.LIGHT);
      if (e.button === 2) this.queueCmd(CMD.HEAVY);
    });

    const releasePointer = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      if (this.mouseHeld.delete(e.button) && e.button === 2 && !this.isMobaActive()) {
        this.queueCmd(CMD.HEAVY_RELEASE);
      }
    };
    window.addEventListener('pointerup', releasePointer);
    window.addEventListener('pointercancel', (e) => {
      if (e.pointerType === 'touch') return;
      this.pendingOrder = null;
      if (this.mouseHeld.has(2) && !this.isMobaActive()) this.queueCmd(CMD.HEAVY_RELEASE);
      this.mouseHeld.clear();
    });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        const step = Math.sign(e.deltaY) * 0.06;
        if (step !== 0) this.callbacks.onZoomDelta?.(step);
      },
      { passive: false }
    );
  }
}
