import type { KeybindMap, UserSettings } from './types';

export interface Epic11UserSettings extends UserSettings {
  onboardingDismissed?: boolean;
}

export const ONBOARDING_DISMISSED_STORAGE_KEY = 'riftide.onboardingDismissed.v1';

export function readOnboardingDismissed(settings?: UserSettings | null): boolean {
  const fromSettings = (settings as Epic11UserSettings | null | undefined)?.onboardingDismissed;
  if (typeof fromSettings === 'boolean') return fromSettings;
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(ONBOARDING_DISMISSED_STORAGE_KEY) === '1';
    }
  } catch {
    // Ignore storage access errors in headless/private contexts
  }
  return false;
}

export function writeOnboardingDismissed(dismissed: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ONBOARDING_DISMISSED_STORAGE_KEY, dismissed ? '1' : '0');
    }
  } catch {
    // Ignore storage access errors
  }
}

export const FIRST_RAID_SEEN_STORAGE_KEY = 'riftide.firstRaidSeen.v1';

/** SPEC-0014: true once the deploy veil has handed over a raid on this browser (the veil holds longer for a first raid). */
export function readFirstRaidSeen(): boolean {
  try {
    if (typeof localStorage !== 'undefined') return localStorage.getItem(FIRST_RAID_SEEN_STORAGE_KEY) === '1';
  } catch {
    // Ignore storage access errors in headless/private contexts
  }
  return false;
}

export function writeFirstRaidSeen(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(FIRST_RAID_SEEN_STORAGE_KEY, '1');
  } catch {
    // Ignore storage access errors
  }
}

export const DEFAULT_KEYBINDS: KeybindMap = {
  moveUp: 'KeyW',
  moveDown: 'KeyS',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',
  skillQ: 'KeyQ',
  skillW: 'KeyW',
  skillE: 'KeyE',
  skillR: 'KeyR',
  attackMove: 'KeyA',
  stopMove: 'KeyS',
  tonic: 'KeyH',
  dodge: 'ShiftLeft',
  interact: 'KeyF',
  reviveStranger: 'KeyV',
  bag: 'Tab',
  camera: 'KeyC',
  map: 'KeyM',
  mute: 'KeyN',
};

export const KEYBIND_LABELS: Array<{ key: keyof KeybindMap; label: string }> = [
  { key: 'skillQ', label: 'Skill Q' },
  { key: 'skillW', label: 'Skill W (MOBA Mode)' },
  { key: 'skillE', label: 'Skill E' },
  { key: 'skillR', label: 'Skill R' },
  { key: 'attackMove', label: 'Attack-move at cursor (MOBA Mode)' },
  { key: 'stopMove', label: 'Stop / Hold (MOBA Mode)' },
  { key: 'moveUp', label: 'Move North (WASD Mode)' },
  { key: 'moveDown', label: 'Move South (WASD Mode)' },
  { key: 'moveLeft', label: 'Move West (WASD Mode)' },
  { key: 'moveRight', label: 'Move East (WASD Mode)' },
  { key: 'tonic', label: 'Quick Tonic (also 1–4 Belt)' },
  { key: 'dodge', label: 'Dodge / Dash' },
  { key: 'interact', label: 'Interact / Loot / Rift' },
  { key: 'reviveStranger', label: 'Revive a Stranger (Hold)' },
  { key: 'bag', label: 'Toggle Gear & Pack' },
  { key: 'camera', label: 'Camera Tuner' },
  { key: 'map', label: 'Full Map / Ping' },
  { key: 'mute', label: 'Mute Audio' },
];

export function formatKeyCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'SHIFT';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'CTRL';
  if (code === 'Space') return 'SPACE';
  return code.toUpperCase();
}

export function createDefaultSettings(): Epic11UserSettings {
  return {
    controlScheme: 'moba',
    keybinds: { ...DEFAULT_KEYBINDS },
    audio: {
      masterVolume: 85,
      sfxVolume: 90,
      muted: false,
    },
    graphics: {
      theme: 'chiaroscuro',
      bloom: true,
      shadows: 'high',
      cameraPreset: 'tactical',
    },
    accessibility: {
      reducedMotion: false,
      highContrastHud: false,
      showDamageNumbers: true,
    },
    onboardingDismissed: false,
  };
}

/**
 * Playtest item 9: M opens the full map, so mute moved to N. A saved set from before has mute on M and no map key:
 * it takes the new defaults for both rather than two actions on one key.
 */
function migrateKeybinds(merged: KeybindMap, saved: Partial<KeybindMap> | undefined): KeybindMap {
  if (saved && saved.map === undefined && merged.mute === merged.map) {
    merged.mute = DEFAULT_KEYBINDS.mute;
  }
  // SPEC-0003: a saved set from before that already uses V keeps it, and the stranger revive takes a free key.
  if (saved && saved.reviveStranger === undefined) {
    const used = new Set(Object.entries(merged).filter(([k]) => k !== 'reviveStranger' && k !== 'fog').map(([, v]) => v));
    if (used.has(merged.reviveStranger)) {
      merged.reviveStranger = ['KeyG', 'KeyX', 'KeyZ', 'KeyB'].find((c) => !used.has(c)) ?? merged.reviveStranger;
    }
  }
  // The fog-of-war toggle on V is gone (Pablo, 2026-12-12; SPEC-0003 Q10): a saved set drops it, and V is free.
  delete (merged as KeybindMap & { fog?: string }).fog;
  return merged;
}

/** The retired fog-of-war switch (SPEC-0003 Q10) leaves saved graphics settings. */
function withoutRetiredGraphics(g: UserSettings['graphics']): UserSettings['graphics'] {
  const out = { ...g } as UserSettings['graphics'] & { fogOfWar?: boolean };
  delete out.fogOfWar;
  return out;
}

export function mergeSettings(
  base: UserSettings,
  patch: Partial<Epic11UserSettings>
): Epic11UserSettings {
  const baseExt = base as Epic11UserSettings;
  const onboardingDismissed =
    patch.onboardingDismissed ?? baseExt.onboardingDismissed ?? false;
  return {
    controlScheme:
      patch.controlScheme === 'wasd' || patch.controlScheme === 'moba'
        ? patch.controlScheme
        : base.controlScheme,
    keybinds: migrateKeybinds({ ...base.keybinds, ...(patch.keybinds ?? {}) }, patch.keybinds),
    audio: { ...base.audio, ...(patch.audio ?? {}) },
    graphics: withoutRetiredGraphics({ ...base.graphics, ...(patch.graphics ?? {}) }),
    accessibility: { ...base.accessibility, ...(patch.accessibility ?? {}) },
    onboardingDismissed,
  };
}
