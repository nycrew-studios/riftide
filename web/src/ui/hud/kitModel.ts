// SPEC-0013 kit bar model: the pure parts (keycaps from the control scheme, cooldown text and sweep, the heavy charge fill).
// Presentation only: the cooldown numbers, the charge and the dodge rule all come from combat_core through the bridge.
import type { ControlScheme } from '../../meta/types';
import { CLASS_META, type PlayerClassId, type RaidStatusInfo } from '../../sim/types';
import { CONSUMABLE_BELT_SIZE } from '../../sim/consumables';

/** Below this many seconds a cooldown reads one decimal ("1.4"); from it up it reads whole seconds ("26"). Bounds 0-10. */
export const CD_DECIMALS_UNDER = 5;
export const TICKS_PER_SECOND = 60;

/** GDD §3.2 role order: Light, Heavy, Mobility, Q, E, R (the ultimate). */
export type KitRole = 'light' | 'heavy' | 'mobility' | 'q' | 'e' | 'r';
export const KIT_ROLES: readonly KitRole[] = ['light', 'heavy', 'mobility', 'q', 'e', 'r'];
export const KIT_ROLE_LABEL: Record<KitRole, string> = {
  light: 'Light',
  heavy: 'Heavy',
  mobility: 'Mobility',
  q: 'Skill Q',
  e: 'Skill E',
  r: 'Ultimate',
};

/**
 * The names of the fixed Q, E and R moves of a class (`CLASS_META`). They come from the class only: a saved skill bar
 * never renames them, so an old bar with a retired active cannot show a move the sim does not run (#64).
 */
export function kitSkillNames(classId: PlayerClassId): Partial<Record<KitRole, string>> {
  const { q, e, r } = CLASS_META[classId].skills;
  return { q, e, r };
}

/** The part of `KeybindMap` the kit bar reads. */
export interface KitBinds {
  skillQ: string;
  skillW: string;
  skillE: string;
  skillR: string;
  attackMove: string;
  dodge: string;
}

/** Same defaults as `DEFAULT_KEYBINDS` in meta/settingsStore.ts. */
export const DEFAULT_KIT_BINDS: KitBinds = {
  skillQ: 'KeyQ',
  skillW: 'KeyW',
  skillE: 'KeyE',
  skillR: 'KeyR',
  attackMove: 'KeyA',
  dodge: 'ShiftLeft',
};

/** `KeyQ` -> `Q`, `Digit1` -> `1`, `ShiftLeft` -> `Shift`. */
export function formatKeyCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'Ctrl';
  if (code === 'AltLeft' || code === 'AltRight') return 'Alt';
  if (code.startsWith('Arrow')) return code.slice(5);
  return code;
}

/**
 * The key that really dodges. `UnifiedInput` (sim/input.ts, the dodge branch of keydown) takes Shift as the dodge only in the
 * WASD scheme: in MOBA, Shift is the attack-move modifier, so the default Shift binding dodges on Space there.
 */
export function dodgeKeyCode(scheme: ControlScheme, dodge: string): string {
  const isShift = dodge === 'ShiftLeft' || dodge === 'ShiftRight';
  return scheme === 'moba' && isShift ? 'Space' : dodge;
}

/** Keycap text for each plate, from the active control scheme and the player's binds (SPEC-0013 AC-2). */
export function kitKeycaps(scheme: ControlScheme, binds: KitBinds = DEFAULT_KIT_BINDS): Record<KitRole, string> {
  const moba = scheme === 'moba';
  return {
    light: moba ? `${formatKeyCode(binds.attackMove)}/LMB` : 'LMB',
    heavy: moba ? formatKeyCode(binds.skillW) : 'RMB',
    mobility: formatKeyCode(dodgeKeyCode(scheme, binds.dodge)),
    q: formatKeyCode(binds.skillQ),
    e: formatKeyCode(binds.skillE),
    r: formatKeyCode(binds.skillR),
  };
}

/** `1`..`4`: the belt hotkeys. Key 5 is unbound in raid (SPEC-0013). */
export function beltKeycaps(size: number = CONSUMABLE_BELT_SIZE): string[] {
  return Array.from({ length: size }, (_, i) => String(i + 1));
}

/** Cooldown readback: '' when ready, one decimal under `CD_DECIMALS_UNDER` s, whole seconds (rounded up) from it. */
export function cooldownText(ticks: number, decimalsUnder: number = CD_DECIMALS_UNDER): string {
  if (!(ticks > 0)) return '';
  const sec = ticks / TICKS_PER_SECOND;
  return sec < decimalsUnder ? sec.toFixed(1) : String(Math.ceil(sec));
}

/**
 * The cooldown the sweep is measured against. The bridge gives only the ticks left, so the total is the largest value seen
 * since the cooldown started: a rise means a new cast, a fall keeps the total, zero resets it.
 */
export function nextCooldownTotal(prevTotal: number, prevTicks: number, ticks: number): number {
  if (!(ticks > 0)) return 0;
  if (ticks > prevTicks) return ticks;
  return Math.max(prevTotal, ticks);
}

/** 0..1 of the cooldown still to run: the conic sweep's `--cd`. */
export function cooldownFraction(ticks: number, totalTicks: number): number {
  if (!(ticks > 0) || !(totalTicks > 0)) return 0;
  return Math.max(0, Math.min(1, ticks / totalTicks));
}

export interface HeavyCharge {
  show: boolean;
  /** 0..1 of the charge window. */
  fraction: number;
  /** 0-based charge level the sim reports; 2 is the top. */
  level: number;
  max: boolean;
}

/** The heavy-attack charge for the fill on the Heavy plate (SPEC-0013 §8 / SPEC-0017 §8: no centre text). */
export function heavyCharge(rs: Pick<RaidStatusInfo, 'charging' | 'chargeProgress' | 'chargeLevel' | 'heroDowned'> | null | undefined): HeavyCharge {
  if (!rs || !rs.charging || rs.heroDowned) return { show: false, fraction: 0, level: 0, max: false };
  return {
    show: true,
    fraction: Math.max(0, Math.min(1, rs.chargeProgress)),
    level: rs.chargeLevel,
    max: rs.chargeLevel >= 2,
  };
}

/** Screen-reader name of a plate: "Light: Sunder Strike, LMB, ready" / "..., 4.2 seconds". */
export function plateLabel(role: KitRole, skillName: string, keycap: string, cdText: string): string {
  const what = skillName || KIT_ROLE_LABEL[role];
  const key = keycap ? `${keycap}, ` : ''; // touch has no keys: never name a MOBA key there
  return `${KIT_ROLE_LABEL[role]}: ${what}, ${key}${cdText ? `${cdText} seconds` : 'ready'}`;
}
