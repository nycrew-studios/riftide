// SPEC-0017 §3.2: which kit plate a refused move or command belongs to ("through the current bindings"). The move → role map is
// read from the poses bundle the sim also reads (actors.json: each kind's `commands`), so it follows the data and copies no rule.
import { CMD } from '../../sim/types';
import { bundleDoc } from './actionModel';
import type { KitRole } from './kitModel';

/** Command → plate. The belt's TONIC is not a plate: the router uses the belt slot the client pressed. */
const CMD_ROLE: Record<number, KitRole> = {
  [CMD.LIGHT]: 'light',
  [CMD.BACKSTEP_SLASH]: 'light',
  [CMD.HEAVY]: 'heavy',
  [CMD.SKILL_Q]: 'q',
  [CMD.SKILL_E]: 'e',
  [CMD.SKILL_R]: 'r',
  [CMD.SKILL_SQ]: 'q',
  [CMD.SKILL_SE]: 'e',
  [CMD.SKILL_SR]: 'r',
  [CMD.DODGE_LEFT]: 'mobility',
  [CMD.DODGE_RIGHT]: 'mobility',
  [CMD.DODGE_BACK]: 'mobility',
  [CMD.DODGE_FORWARD]: 'mobility',
  [CMD.ROLL_LEFT]: 'mobility',
  [CMD.ROLL_RIGHT]: 'mobility',
  [CMD.ROLL_BACK]: 'mobility',
  [CMD.ROLL_FORWARD]: 'mobility',
};

export function commandRole(cmd: number): KitRole | null {
  return CMD_ROLE[cmd] ?? null;
}

/** actors.json command name (`SKILL_Q`) → plate. */
const NAME_ROLE: Record<string, KitRole> = {
  LIGHT: 'light',
  BACKSTEP_SLASH: 'light',
  GUARD: 'heavy',
  SKILL_Q: 'q',
  SKILL_E: 'e',
  SKILL_R: 'r',
  SKILL_SQ: 'q',
  SKILL_SE: 'e',
  SKILL_SR: 'r',
  DODGE_LEFT: 'mobility',
  DODGE_RIGHT: 'mobility',
  DODGE_BACK: 'mobility',
  DODGE_FORWARD: 'mobility',
  ROLL_LEFT: 'mobility',
  ROLL_RIGHT: 'mobility',
  ROLL_BACK: 'mobility',
  ROLL_FORWARD: 'mobility',
};

/** Move name → plate for one actor kind ("player", "z_archer", "wizard"), from the poses bundle text. Empty when the kind is unknown. */
export function buildMoveRoles(bundleJson: string, kind: string): ReadonlyMap<string, KitRole> {
  const actors = bundleDoc(bundleJson, 'actors') as { kinds?: Record<string, { commands?: Record<string, { moves?: string[] }> }> };
  const commands = actors.kinds?.[kind]?.commands ?? {};
  const out = new Map<string, KitRole>();
  for (const [name, binding] of Object.entries(commands)) {
    const role = NAME_ROLE[name];
    if (!role) continue;
    for (const m of binding.moves ?? []) if (!out.has(m)) out.set(m, role);
  }
  return out;
}
