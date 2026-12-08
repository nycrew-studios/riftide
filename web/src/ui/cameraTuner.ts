import * as THREE from 'three';
import type { ArtStyleId } from '../world/artTheme';

export interface CameraPreset {
  pitchDeg: number;
  yawDeg: number;
  distance: number;
  fov: number;
  lookY: number;
}

export interface CameraTunerController {
  getPreset(): CameraPreset;
  getOffset(out: THREE.Vector3): THREE.Vector3;
  getFov(): number;
  getLookY(): number;
  isOpen(): boolean;
  setOpen(open: boolean): void;
  toggleOpen(): boolean;
  isOrbitUnlocked(): boolean;
  setOrbitUnlocked(unlocked: boolean): void;
  applyZoomDelta(delta: number): void;
  reset(): void;
  dispose(): void;
}

const MAX_CAM_DISTANCE = 46.0;

const DEFAULT_PRESETS: Record<ArtStyleId, CameraPreset> = {
  // User-tuned ideal tactical camera: pitch=46°, yaw=0°, distance=46m (max), FOV=37°, lookY=1.15m
  deaths_door: {
    pitchDeg: 46.0,
    yawDeg: 0.0,
    distance: 46.0,
    fov: 37.0,
    lookY: 1.15,
  },
  vaultbreakers: {
    pitchDeg: 46.0,
    yawDeg: 0.0,
    distance: 46.0,
    fov: 37.0,
    lookY: 1.15,
  },
  chiaroscuro: {
    pitchDeg: 46.0,
    yawDeg: 0.0,
    distance: 46.0,
    fov: 37.0,
    lookY: 1.15,
  },
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function sanitizePreset(raw: Partial<CameraPreset>, fallback: CameraPreset): CameraPreset {
  return {
    pitchDeg: clamp(Number.isFinite(raw.pitchDeg) ? Number(raw.pitchDeg) : fallback.pitchDeg, 16, 76),
    yawDeg: clamp(Number.isFinite(raw.yawDeg) ? Number(raw.yawDeg) : fallback.yawDeg, -180, 180),
    distance: clamp(Number.isFinite(raw.distance) ? Number(raw.distance) : fallback.distance, 14, MAX_CAM_DISTANCE),
    fov: clamp(Number.isFinite(raw.fov) ? Number(raw.fov) : fallback.fov, 20, 58),
    lookY: clamp(Number.isFinite(raw.lookY) ? Number(raw.lookY) : fallback.lookY, 0.0, 2.5),
  };
}

export function computeCameraOffset(preset: CameraPreset, out = new THREE.Vector3()): THREE.Vector3 {
  const pitchRad = (preset.pitchDeg * Math.PI) / 180;
  const yawRad = (preset.yawDeg * Math.PI) / 180;
  const horiz = preset.distance * Math.cos(pitchRad);
  out.set(
    horiz * Math.sin(yawRad),
    preset.distance * Math.sin(pitchRad),
    horiz * Math.cos(yawRad)
  );
  return out;
}

/**
 * Interactive live Camera Tuner HUD panel (`C` key or `CAM` HUD button).
 * Lets the player dial in Pitch, Yaw, Distance, FOV, and Look-Y live (via sliders or drag-orbit),
 * persists to localStorage, resets to defaults, and copies exact Three.js coordinates!
 */
export function createCameraTuner(
  container: HTMLElement,
  canvas: HTMLCanvasElement,
  styleId: ArtStyleId,
  onChange?: (preset: CameraPreset) => void
): CameraTunerController {
  const storageKey = `riftide_cam_preset_v2_${styleId}`;
  const defaults = { ...(DEFAULT_PRESETS[styleId] ?? DEFAULT_PRESETS.deaths_door) };

  let preset: CameraPreset = { ...defaults };
  try {
    const saved = window.localStorage.getItem(storageKey);
    if (saved) {
      preset = sanitizePreset(JSON.parse(saved) as Partial<CameraPreset>, defaults);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }

  let open = false;
  let orbitUnlocked = false;
  let dragging = false;
  let lastDragX = 0;
  let lastDragY = 0;

  const save = () => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(preset));
    } catch {
      // Ignore storage errors
    }
  };

  // Build compact floating dark-glass panel
  const panel = document.createElement('div');
  panel.id = 'camera-tuner-panel';
  panel.className = 'hud-panel camera-tuner hidden';

  const header = document.createElement('div');
  header.className = 'cam-tuner-header';
  const title = document.createElement('span');
  title.className = 'cam-tuner-title';
  title.textContent = 'CAMERA TUNER (C)';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'pill-btn';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => setOpen(false));
  header.append(title, closeBtn);
  panel.append(header);

  const sliders: Record<keyof CameraPreset, { input: HTMLInputElement; valEl: HTMLElement; fmt: (v: number) => string }> =
    {} as Record<keyof CameraPreset, { input: HTMLInputElement; valEl: HTMLElement; fmt: (v: number) => string }>;

  const rowsWrap = document.createElement('div');
  rowsWrap.className = 'cam-tuner-rows';

  const addSlider = (
    key: keyof CameraPreset,
    label: string,
    min: number,
    max: number,
    step: number,
    fmt: (v: number) => string
  ) => {
    const row = document.createElement('label');
    row.className = 'cam-slider-row';

    const top = document.createElement('div');
    top.className = 'cam-slider-top';
    const lbl = document.createElement('span');
    lbl.textContent = label;
    const valEl = document.createElement('strong');
    valEl.textContent = fmt(preset[key]);
    top.append(lbl, valEl);

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(preset[key]);
    input.addEventListener('input', () => {
      preset[key] = parseFloat(input.value);
      syncUI();
      save();
      onChange?.(preset);
    });

    row.append(top, input);
    rowsWrap.append(row);
    sliders[key] = { input, valEl, fmt };
  };

  addSlider('pitchDeg', 'Pitch', 16, 76, 0.5, (v) => `${v.toFixed(1)}°`);
  addSlider('yawDeg', 'Yaw', -180, 180, 1, (v) => `${v.toFixed(0)}°`);
  addSlider('distance', 'Distance', 14, MAX_CAM_DISTANCE, 0.5, (v) => `${v.toFixed(1)}m`);
  addSlider('fov', 'FOV', 20, 58, 0.5, (v) => `${v.toFixed(1)}°`);
  addSlider('lookY', 'Look Y', 0.0, 2.5, 0.05, (v) => `${v.toFixed(2)}m`);
  panel.append(rowsWrap);

  const readout = document.createElement('div');
  readout.className = 'cam-readout';
  panel.append(readout);

  const orbitBtn = document.createElement('button');
  orbitBtn.type = 'button';
  orbitBtn.id = 'cam-orbit-toggle-btn';
  orbitBtn.className = 'pill-btn cam-orbit-btn';
  orbitBtn.addEventListener('click', () => setOrbitUnlocked(!orbitUnlocked));
  panel.append(orbitBtn);

  const actions = document.createElement('div');
  actions.className = 'cam-tuner-actions';

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.id = 'cam-reset-btn';
  resetBtn.className = 'pill-btn';
  resetBtn.textContent = 'Reset';
  resetBtn.addEventListener('click', () => reset());

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.id = 'cam-copy-btn';
  copyBtn.className = 'pill-btn active';
  copyBtn.textContent = 'Copy Preset';
  let copyTimer: number | null = null;
  copyBtn.addEventListener('click', () => {
    const off = computeCameraOffset(preset);
    const payload = [
      `// Riftide Camera Preset (${styleId})`,
      `// pitch=${preset.pitchDeg.toFixed(1)}° yaw=${preset.yawDeg.toFixed(0)}° dist=${preset.distance.toFixed(1)}m fov=${preset.fov.toFixed(1)}° lookY=${preset.lookY.toFixed(2)}m`,
      `const CAM_OFFSET = new THREE.Vector3(${off.x.toFixed(2)}, ${off.y.toFixed(2)}, ${off.z.toFixed(2)});`,
      JSON.stringify(preset),
    ].join('\n');

    const markCopied = () => {
      copyBtn.textContent = 'Copied!';
      if (copyTimer !== null) window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => {
        copyBtn.textContent = 'Copy Preset';
      }, 1400);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(payload).then(markCopied).catch(() => {
        markCopied();
      });
    } else {
      markCopied();
    }
  });

  actions.append(resetBtn, copyBtn);
  panel.append(actions);

  // Stop pointer clicks inside the panel from reaching the game canvas
  panel.addEventListener('pointerdown', (e) => e.stopPropagation());
  panel.addEventListener('wheel', (e) => e.stopPropagation());

  container.append(panel);

  const tmpOffset = new THREE.Vector3();
  function syncUI(): void {
    (Object.keys(sliders) as (keyof CameraPreset)[]).forEach((k) => {
      sliders[k].input.value = String(preset[k]);
      sliders[k].valEl.textContent = sliders[k].fmt(preset[k]);
    });
    computeCameraOffset(preset, tmpOffset);
    readout.textContent = `Offset (${tmpOffset.x.toFixed(1)}, ${tmpOffset.y.toFixed(1)}, ${tmpOffset.z.toFixed(1)})`;
    orbitBtn.textContent = orbitUnlocked ? 'Drag Orbit: UNLOCKED (Drag Canvas)' : 'Drag Orbit: LOCKED';
    orbitBtn.classList.toggle('active', orbitUnlocked);
  }
  syncUI();

  // Drag-orbit canvas listeners (active ONLY when orbitUnlocked is true)
  const onPointerDown = (e: PointerEvent) => {
    if (!orbitUnlocked || e.pointerType === 'touch') return;
    if (e.button !== 0 && e.button !== 2) return;
    dragging = true;
    lastDragX = e.clientX;
    lastDragY = e.clientY;
    canvas.style.cursor = 'grabbing';
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!dragging || !orbitUnlocked) return;
    const dx = e.clientX - lastDragX;
    const dy = e.clientY - lastDragY;
    lastDragX = e.clientX;
    lastDragY = e.clientY;
    let nextYaw = preset.yawDeg - dx * 0.35;
    if (nextYaw > 180) nextYaw -= 360;
    if (nextYaw < -180) nextYaw += 360;
    preset.yawDeg = clamp(nextYaw, -180, 180);
    preset.pitchDeg = clamp(preset.pitchDeg + dy * 0.25, 16, 76);
    syncUI();
    save();
    onChange?.(preset);
  };
  const onPointerUp = () => {
    if (!dragging) return;
    dragging = false;
    canvas.style.cursor = orbitUnlocked ? 'grab' : 'crosshair';
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);

  function setOpen(next: boolean): void {
    open = next;
    panel.classList.toggle('hidden', !open);
    if (!open && orbitUnlocked) {
      setOrbitUnlocked(false);
    }
  }

  function toggleOpen(): boolean {
    setOpen(!open);
    return open;
  }

  function setOrbitUnlocked(unlocked: boolean): void {
    orbitUnlocked = unlocked;
    dragging = false;
    canvas.style.cursor = orbitUnlocked ? 'grab' : 'crosshair';
    syncUI();
  }

  function applyZoomDelta(delta: number): void {
    preset.distance = clamp(preset.distance + delta * 18.0, 14, MAX_CAM_DISTANCE);
    syncUI();
    save();
    onChange?.(preset);
  }

  function reset(): void {
    preset = { ...defaults };
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // Ignore storage errors
    }
    syncUI();
    onChange?.(preset);
  }

  return {
    getPreset: () => ({ ...preset }),
    getOffset: (out) => computeCameraOffset(preset, out),
    getFov: () => preset.fov,
    getLookY: () => preset.lookY,
    isOpen: () => open,
    setOpen,
    toggleOpen,
    isOrbitUnlocked: () => orbitUnlocked,
    setOrbitUnlocked,
    applyZoomDelta,
    reset,
    dispose() {
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      if (copyTimer !== null) window.clearTimeout(copyTimer);
      panel.remove();
    },
  };
}
