import * as THREE from 'three';
import { DEFAULT_KEYBINDS } from '../meta/settingsStore';
import type { ControlScheme, KeybindMap } from '../meta/types';
import {
  MobaController,
  type MobaWorldContext,
} from './mobaControls';
import { CMD, type FrameInput } from './types';

export interface InputCallbacks {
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

interface PendingMobaClick {
  button: number;
  shift: boolean;
  ndcX: number;
  ndcY: number;
}

export class UnifiedInput {
  readonly isTouchMode: boolean;
  private readonly canvas: HTMLCanvasElement;
  private readonly keys = new Set<string>();
  private readonly mouseHeld = new Set<number>();
  private queuedMask = 0;
  private heavyWasHeld = false;
  private lightWasHeld = false;
  private mobaHeavyKeyHeld = false;
  private heldSkillCode: string | null = null;
  private pointerNdc = new THREE.Vector2(0, 0);
  private pointerActive = false;
  private aimYaw = 0;

  // Control scheme (League point-and-click vs classic WASD)
  private controlScheme: ControlScheme = 'moba';
  private readonly moba = new MobaController();
  private pendingMobaClicks: PendingMobaClick[] = [];
  private pendingMobaAttackNearest = false;
  private skillCastThisTick = false;
  private mobaAutoWasActive = false;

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

  private readonly raycaster = new THREE.Raycaster();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly hitVec = new THREE.Vector3();
  private readonly clickVec = new THREE.Vector3();
  private readonly clickNdc = new THREE.Vector2();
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
    this.moba.reset();
    this.pendingMobaClicks.length = 0;
    this.pendingMobaAttackNearest = false;
    this.mobaHeavyKeyHeld = false;
    this.mobaAutoWasActive = false;
    this.canvas.style.cursor = '';
  }

  getMobaController(): MobaController {
    return this.moba;
  }

  setKeybinds(kb: KeybindMap): void {
    this.keybinds = { ...kb };
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      this.keys.clear();
      this.mouseHeld.clear();
      this.queuedMask = 0;
      this.touchMoveX = 0;
      this.touchMoveZ = 0;
      this.touchAttackHeld = false;
      this.touchHeavyHeld = false;
      this.interactHeld = false;
      this.strangerHeld = false;
      this.mobaHeavyKeyHeld = false;
      this.mobaAutoWasActive = false;
      this.pendingMobaClicks.length = 0;
      this.pendingMobaAttackNearest = false;
      this.moba.reset();
      this.canvas.style.cursor = '';
      this.heldSkillCode = null;
    }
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

  queueCmd(cmd: number): void {
    this.queuedMask |= 1 << cmd;
    if (
      cmd === CMD.SKILL_Q ||
      cmd === CMD.SKILL_E ||
      cmd === CMD.SKILL_R ||
      cmd === CMD.HEAVY ||
      cmd === CMD.HEAVY_RELEASE
    ) {
      this.skillCastThisTick = true;
      if (this.isMobaActive()) {
        this.moba.onSkillOrDodge();
      }
    }
  }

  /** Programmatic League right-click helper (also used by automated tests). */
  triggerMobaRightClickWorld(
    worldX: number,
    worldZ: number,
    ctx: MobaWorldContext,
    attackMoveModifier = false
  ): void {
    this.moba.issueRightClick(worldX, worldZ, ctx, attackMoveModifier);
  }

  triggerDodge(): void {
    if (this.isMobaActive()) {
      this.moba.onSkillOrDodge();
      this.skillCastThisTick = true;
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

  private raycastGround(
    camera: THREE.Camera,
    ndc: THREE.Vector2,
    planeY: number,
    out: THREE.Vector3
  ): boolean {
    this.groundPlane.constant = -planeY;
    this.raycaster.setFromCamera(ndc, camera);
    return this.raycaster.ray.intersectPlane(this.groundPlane, out) !== null;
  }

  sample(
    camera: THREE.Camera,
    heroX: number,
    heroZ: number,
    mobaCtx?: MobaWorldContext
  ): FrameInput {
    if (!this.enabled) {
      return { moveX: 0, moveZ: 0, aimYaw: this.aimYaw, cmdMask: 0 };
    }

    const planeY = mobaCtx?.hero.y ?? 0;

    // ─── LEAGUE OF LEGENDS / MOBA POINT-AND-CLICK MODE ──────────────────
    if (this.isMobaActive() && mobaCtx) {
      let hasCursorWorld = false;
      let cursorAimYaw = this.aimYaw;
      if (this.pointerActive && this.raycastGround(camera, this.pointerNdc, planeY, this.hitVec)) {
        hasCursorWorld = true;
        const dx = this.hitVec.x - heroX;
        const dz = this.hitVec.z - heroZ;
        if (dx * dx + dz * dz > 0.04) {
          cursorAimYaw = Math.atan2(-dx, -dz);
        }
        this.moba.updateHover(this.hitVec.x, this.hitVec.z, mobaCtx);
      }

      // Process discrete mouse clicks queued since previous 60Hz tick
      if (this.pendingMobaClicks.length > 0) {
        for (const click of this.pendingMobaClicks) {
          this.clickNdc.set(click.ndcX, click.ndcY);
          if (!this.raycastGround(camera, this.clickNdc, planeY, this.clickVec)) continue;
          if (click.button === 2) {
            this.moba.issueRightClick(this.clickVec.x, this.clickVec.z, mobaCtx, click.shift);
          } else if (click.button === 0) {
            // League LMB: attack-move on cursor, armed by A or not (an enemy under it is attacked outright)
            this.moba.issueAttackOnCursor(this.clickVec.x, this.clickVec.z, mobaCtx);
          }
        }
        this.pendingMobaClicks.length = 0;
      }

      // `A` (quick attack-move) on the same tick: on the cursor, as League's Attack Move on Cursor, so it takes the
      // enemy you point at rather than whichever stands nearest; with no cursor, the nearest enemy
      if (this.pendingMobaAttackNearest) {
        this.pendingMobaAttackNearest = false;
        if (hasCursorWorld) {
          this.moba.issueAttackOnCursor(this.hitVec.x, this.hitVec.z, mobaCtx);
        } else {
          this.moba.issueAttackNearest(mobaCtx);
        }
      }

      // Holding RMB on ground continuously steers toward cursor (classic LoL hold-to-move)
      if (this.mouseHeld.has(2) && hasCursorWorld) {
        this.moba.issueMoveDrag(this.hitVec.x, this.hitVec.z);
      }

      const steering = this.moba.computeSteering(mobaCtx, cursorAimYaw, 1 / 60);

      let cmdMask = this.queuedMask;
      this.queuedMask = 0;

      // Auto-attack when in range of targeted enemy or Attack-Move target
      if (steering.autoAttack) {
        cmdMask |= 1 << CMD.LIGHT;
        cmdMask |= 1 << CMD.LIGHT_HOLD;
      } else if (this.mobaAutoWasActive) {
        cmdMask |= 1 << CMD.LIGHT_RELEASE;
      }
      this.mobaAutoWasActive = steering.autoAttack;

      // W skill (Heavy / Chargeable) hold-and-release support
      const heavyHeld = this.mobaHeavyKeyHeld;
      if (heavyHeld && !this.heavyWasHeld) {
        cmdMask |= 1 << CMD.HEAVY;
      } else if (!heavyHeld && this.heavyWasHeld) {
        cmdMask |= 1 << CMD.HEAVY_RELEASE;
      }
      this.heavyWasHeld = heavyHeld;

      // Quick-cast Q/W/E/R and Dodge ALWAYS aim toward the mouse cursor
      const finalAimYaw =
        this.skillCastThisTick || heavyHeld ? cursorAimYaw : steering.aimYaw;
      this.skillCastThisTick = false;
      this.aimYaw = finalAimYaw;

      // Update tactical pointer cursor (crosshair when Attack-Move armed or hovering hostile)
      const wantCrosshair =
        this.moba.isAttackMoveArmed() || this.moba.getHoveredHostileId() != null;
      const desiredCursor = wantCrosshair ? 'crosshair' : '';
      if (this.canvas.style.cursor !== desiredCursor) {
        this.canvas.style.cursor = desiredCursor;
      }

      return {
        moveX: steering.moveX,
        moveZ: steering.moveZ,
        aimYaw: finalAimYaw,
        cmdMask,
      };
    }

    // ─── CLASSIC WASD + MOUSE AIM (AND MOBILE TOUCH) MODE ───────────────
    let moveX = this.getMoveX();
    let moveZ = this.getMoveZ();
    const len = Math.hypot(moveX, moveZ);
    if (len > 1) {
      moveX /= len;
      moveZ /= len;
    }

    if (this.isTouchMode) {
      if (this.touchAimActive) {
        this.aimYaw = Math.atan2(-this.touchAimX, -this.touchAimZ);
      } else if (len > 0.15) {
        this.aimYaw = Math.atan2(-moveX, -moveZ);
      }
    } else if (
      this.pointerActive &&
      this.raycastGround(camera, this.pointerNdc, planeY, this.hitVec)
    ) {
      const dx = this.hitVec.x - heroX;
      const dz = this.hitVec.z - heroZ;
      if (dx * dx + dz * dz > 0.04) {
        this.aimYaw = Math.atan2(-dx, -dz);
      }
    }

    let cmdMask = this.queuedMask;
    this.queuedMask = 0;
    this.skillCastThisTick = false;

    // Sustained LMB / Touch attack hold
    const lightHeld = this.mouseHeld.has(0) || this.touchAttackHeld;
    if (lightHeld) {
      if (!this.lightWasHeld) {
        cmdMask |= 1 << CMD.LIGHT;
      }
      cmdMask |= 1 << CMD.LIGHT_HOLD;
    } else if (this.lightWasHeld) {
      cmdMask |= 1 << CMD.LIGHT_RELEASE;
    }
    this.lightWasHeld = lightHeld;

    // Sustained RMB / Touch Heavy Attack (supports charge hold + release; no blocking)
    const heavyHeld = this.mouseHeld.has(2) || this.touchHeavyHeld;
    if (heavyHeld && !this.heavyWasHeld) {
      cmdMask |= 1 << CMD.HEAVY;
    } else if (!heavyHeld && this.heavyWasHeld) {
      cmdMask |= 1 << CMD.HEAVY_RELEASE;
    }
    this.heavyWasHeld = heavyHeld;

    return {
      moveX,
      moveZ,
      aimYaw: this.aimYaw,
      cmdMask,
    };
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
    if (!this.pointerActive) {
      out.x = 0;
      out.z = 0;
      return;
    }
    const nx = this.pointerNdc.x;
    const nz = -this.pointerNdc.y;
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
      const targetEl =
        (e.target instanceof HTMLElement ? e.target : null) ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      if (
        targetEl &&
        (targetEl.tagName === 'INPUT' ||
          targetEl.tagName === 'TEXTAREA' ||
          targetEl.tagName === 'SELECT' ||
          targetEl.isContentEditable)
      ) {
        return;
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

      if (e.code === kb.skillQ) {
        this.heldSkillCode = e.code;
        this.queueCmd(CMD.SKILL_Q);
      } else if (mobaMode && e.code === kb.skillW) {
        this.mobaHeavyKeyHeld = true;
        this.skillCastThisTick = true;
        this.moba.onSkillOrDodge();
      } else if (e.code === kb.skillE) {
        this.heldSkillCode = e.code;
        this.queueCmd(CMD.SKILL_E);
      } else if (e.code === kb.skillR) {
        this.heldSkillCode = e.code;
        this.queueCmd(CMD.SKILL_R);
      } else if (mobaMode && e.code === kb.stopMove) {
        this.moba.stop();
      } else if (mobaMode && e.code === kb.attackMove) {
        this.pendingMobaAttackNearest = true;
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
      if (e.code === this.keybinds.skillW && this.mobaHeavyKeyHeld) {
        this.mobaHeavyKeyHeld = false;
      }
      if (e.code === this.keybinds.interact && this.interactHeld) {
        this.interactHeld = false;
        this.callbacks.onInteractRelease?.();
      }
      if (e.code === this.keybinds.reviveStranger) this.setReviveStrangerHeld(false);
      if (this.heldSkillCode && e.code === this.heldSkillCode) {
        this.heldSkillCode = null;
        this.queueCmd(CMD.SKILL_RELEASE);
      }
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseHeld.clear();
      this.mobaHeavyKeyHeld = false;
      if (this.heldSkillCode) {
        this.heldSkillCode = null;
        this.queueCmd(CMD.SKILL_RELEASE);
      }
      if (this.interactHeld) {
        this.interactHeld = false;
        this.callbacks.onInteractRelease?.();
      }
      this.setReviveStrangerHeld(false);
    });

    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      this.pointerNdc.set(
        (e.clientX / window.innerWidth) * 2 - 1,
        -(e.clientY / window.innerHeight) * 2 + 1
      );
      this.pointerActive = true;
    });

    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || !this.enabled) return;
      if (this.callbacks.isCameraOrbitUnlocked?.()) return;
      const ndcX = (e.clientX / window.innerWidth) * 2 - 1;
      const ndcY = -(e.clientY / window.innerHeight) * 2 + 1;
      this.pointerNdc.set(ndcX, ndcY);
      this.pointerActive = true;
      this.mouseHeld.add(e.button);

      if (this.isMobaActive()) {
        if (e.button === 0 || e.button === 2) {
          this.pendingMobaClicks.push({
            button: e.button,
            shift: e.shiftKey,
            ndcX,
            ndcY,
          });
        }
        return;
      }

      if (e.button === 0) this.queueCmd(CMD.LIGHT);
      if (e.button === 2) this.queueCmd(CMD.HEAVY);
    });

    window.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'touch') return;
      this.mouseHeld.delete(e.button);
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
