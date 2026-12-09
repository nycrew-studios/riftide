import type { KeybindMap, UserSettings } from './types';

export const DEFAULT_KEYBINDS: KeybindMap = {
  moveUp: 'KeyW',
  moveDown: 'KeyS',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',
  skillQ: 'KeyQ',
  skillE: 'KeyE',
  skillR: 'KeyR',
  tonic: 'KeyH',
  dodge: 'ShiftLeft',
  interact: 'KeyF',
  bag: 'Tab',
  fog: 'KeyV',
  camera: 'KeyC',
  mute: 'KeyM',
};

export const KEYBIND_LABELS: Array<{ key: keyof KeybindMap; label: string }> = [
  { key: 'moveUp', label: 'Move North' },
  { key: 'moveDown', label: 'Move South' },
  { key: 'moveLeft', label: 'Move West' },
  { key: 'moveRight', label: 'Move East' },
  { key: 'skillQ', label: 'Skill Slot 1 (Q)' },
  { key: 'skillE', label: 'Skill Slot 2 (E)' },
  { key: 'skillR', label: 'Skill Slot 3 (R)' },
  { key: 'tonic', label: 'Drink Tonic' },
  { key: 'dodge', label: 'Dodge / Dash' },
  { key: 'interact', label: 'Interact / Loot / Rift' },
  { key: 'bag', label: 'Toggle Gear & Pack' },
  { key: 'fog', label: 'Toggle Fog of War' },
  { key: 'camera', label: 'Camera Tuner' },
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

export function createDefaultSettings(): UserSettings {
  return {
    keybinds: { ...DEFAULT_KEYBINDS },
    audio: {
      masterVolume: 85,
      sfxVolume: 90,
      muted: false,
    },
    graphics: {
      theme: 'chiaroscuro',
      fogOfWar: true,
      bloom: true,
      shadows: 'high',
      cameraPreset: 'tactical',
    },
    accessibility: {
      reducedMotion: false,
      highContrastHud: false,
      showDamageNumbers: true,
    },
  };
}

export function mergeSettings(base: UserSettings, patch: Partial<UserSettings>): UserSettings {
  return {
    keybinds: { ...base.keybinds, ...(patch.keybinds ?? {}) },
    audio: { ...base.audio, ...(patch.audio ?? {}) },
    graphics: { ...base.graphics, ...(patch.graphics ?? {}) },
    accessibility: { ...base.accessibility, ...(patch.accessibility ?? {}) },
  };
}
