import * as THREE from 'three';
import { DEFAULT_KEYBINDS } from '../meta/settingsStore';
import type { KeybindMap } from '../meta/types';
import { CMD, type FrameInput } from './types';

export interface InputCallbacks {
  onInteract?: () => void;
  onInteractRelease?: () => void;
  onSpectateCycle?: (delta: number) => void;
  onToggleFog?: () => void;
  onToggleBag?: () => void;
  onToggleDebug?: () => void;
  onToggleCameraTuner?: () => void;
  isCameraOrbitUnlocked?: () => boolean;
  onPause?: () => void;
  onToggleMute?: () => void;
  onQuickSwapClass?: (idx: number) => void;
  onUseUtility?: (beltIndex: number) => void;
  onZoomDelta?: (delta: number) => void;
}

export class UnifiedInput {
  readonly isTouchMode: boolean;
  private readonly keys = new Set<string>();
  private readonly mouseHeld = new Set<number>();
  private queuedMask = 0;
  private heavyWasHeld = false;
  private lightWasHeld = false;
  private pointerNdc = new THREE.Vector2(0, 0);
  private pointerActive = false;
  private aimYaw = 0;

  // Touch state
  private touchMoveX = 0;
  private touchMoveZ = 0;
  private touchAimActive = false;
  private touchAimX = 0;
  private touchAimZ = -1;
  private touchAttackHeld = false;
  private touchHeavyHeld = false;
  private interactHeld = false;

  private readonly raycaster = new THREE.Raycaster();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly hitVec = new THREE.Vector3();
  private readonly callbacks: InputCallbacks;
  private enabled = false;
  private keybinds: KeybindMap = { ...DEFAULT_KEYBINDS };

  constructor(canvas: HTMLCanvasElement, callbacks: InputCallbacks = {}) {
    this.callbacks = callbacks;
    const params = new URLSearchParams(window.location.search);
    this.isTouchMode =
      params.get('touch') === '1' ||
      (typeof window !== 'undefined' &&
        'ontouchstart' in window &&
        window.matchMedia('(pointer: coarse)').matches);

    this.bindDesktop(canvas);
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
    }
  }

  isInteractHeld(): boolean {
    return this.interactHeld;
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
  }

  triggerDodge(): void {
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

  sample(camera: THREE.Camera, heroX: number, heroZ: number): FrameInput {
    if (!this.enabled) {
      return { moveX: 0, moveZ: 0, aimYaw: this.aimYaw, cmdMask: 0 };
    }

    let moveX = this.getMoveX();
    let moveZ = this.getMoveZ();
    const len = Math.hypot(moveX, moveZ);
    if (len > 1) {
      moveX /= len;
      moveZ /= len;
    }

    // Update aimYaw from pointer raycast (desktop) or right stick / movement (touch)
    if (this.isTouchMode) {
      if (this.touchAimActive) {
        this.aimYaw = Math.atan2(-this.touchAimX, -this.touchAimZ);
      } else if (len > 0.15) {
        this.aimYaw = Math.atan2(-moveX, -moveZ);
      }
    } else if (this.pointerActive) {
      this.raycaster.setFromCamera(this.pointerNdc, camera);
      if (this.raycaster.ray.intersectPlane(this.groundPlane, this.hitVec)) {
        const dx = this.hitVec.x - heroX;
        const dz = this.hitVec.z - heroZ;
        if (dx * dx + dz * dz > 0.04) {
          this.aimYaw = Math.atan2(-dx, -dz);
        }
      }
    }

    let cmdMask = this.queuedMask;
    this.queuedMask = 0;

    // Sustained LMB / Touch attack hold
    const lightHeld = this.mouseHeld.has(0) || this.touchAttackHeld;
    if (lightHeld) {
      cmdMask |= 1 << CMD.LIGHT;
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
   * Computes bounded world-space aim-offset panning (dx, dz) for scouting ahead
   * without permanently zooming the camera out. Returns (0, 0) when idle.
   */
  getAimPan(out: { x: number; z: number }, maxMeters = 2.4): void {
    if (!this.enabled) {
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
      if (
        ['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)
      ) {
        e.preventDefault();
      }
      const firstPress = !e.repeat;
      this.keys.add(e.code);
      if (!firstPress) return;

      const kb = this.keybinds;
      if (e.code === kb.skillQ) {
        this.queueCmd(CMD.SKILL_Q);
      } else if (e.code === kb.skillE) {
        this.queueCmd(CMD.SKILL_E);
      } else if (e.code === kb.skillR) {
        this.queueCmd(CMD.SKILL_R);
      } else if (e.code === kb.dodge || e.code === 'ShiftRight' || e.code === 'Space') {
        this.triggerDodge();
      } else if (e.code === kb.tonic) {
        this.queueCmd(CMD.TONIC);
      } else if (e.code === kb.interact) {
        this.interactHeld = true;
        this.callbacks.onInteract?.();
      } else if (e.code === kb.fog) {
        this.callbacks.onToggleFog?.();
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
      } else if (e.code === 'Digit1') {
        if (this.callbacks.onUseUtility) {
          this.callbacks.onUseUtility(0);
        } else {
          this.callbacks.onQuickSwapClass?.(0);
        }
      } else if (e.code === 'Digit2') {
        if (this.callbacks.onUseUtility) {
          this.callbacks.onUseUtility(1);
        } else {
          this.callbacks.onQuickSwapClass?.(1);
        }
      } else if (e.code === 'Digit3') {
        if (this.callbacks.onUseUtility) {
          this.callbacks.onUseUtility(2);
        } else {
          this.callbacks.onQuickSwapClass?.(2);
        }
      } else if (e.code === 'Digit4') {
        if (this.callbacks.onUseUtility) {
          this.callbacks.onUseUtility(3);
        } else {
          this.queueCmd(CMD.TONIC);
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === this.keybinds.interact && this.interactHeld) {
        this.interactHeld = false;
        this.callbacks.onInteractRelease?.();
      }
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseHeld.clear();
      if (this.interactHeld) {
        this.interactHeld = false;
        this.callbacks.onInteractRelease?.();
      }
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
      this.pointerNdc.set(
        (e.clientX / window.innerWidth) * 2 - 1,
        -(e.clientY / window.innerHeight) * 2 + 1
      );
      this.pointerActive = true;
      this.mouseHeld.add(e.button);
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
