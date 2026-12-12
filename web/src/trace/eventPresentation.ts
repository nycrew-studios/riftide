// Event → presentation declarations (docs/testing/feel-harness.md). Every sim event the client receives (EV in
// sim/types.ts) is declared here: the channels main.ts's processEvents presents it on, or an explicit `silent`
// mark with the reason and the spec that will give it feedback. web/tests/feelCoverage.spec.ts checks this table
// against EV, against processEvents' `case EV.X` list, and against the bridge's forwarded set, so a new event
// cannot ship silently and a silent one cannot hide. Seeded from the client as of 2026-12-11.
import type { EV } from '../sim/types';
import type { TraceKind } from './feelTrace';

export type EvKey = keyof typeof EV;

export type Presentation =
  /** Channels processEvents presents it on ('state': no feedback, only client state such as an inventory refresh). */
  | { channels: Array<TraceKind | 'state'>; heroOnly?: boolean }
  /** Received and deliberately not presented: why, and the TODO that will change it. */
  | { silent: string };

export const EVENT_PRESENTATION: Record<EvKey, Presentation> = {
  INTERACT_END: { channels: ['hud'], heroOnly: true },
  MOVE_START: { channels: ['sound', 'vfx'] },
  HIT: { channels: ['vfx', 'float', 'sound'] },
  EVADE: { silent: 'TODO(SPEC-0003): no dodge whiff cue or i-frame flash' },
  DODGE_FAILED: { channels: ['hud'], heroOnly: true }, // SPEC-0017: a pinned toast above the plate, never a banner
  COOLDOWN_BLOCKED: { channels: ['hud'], heroOnly: true },
  KO: { channels: ['vfx', 'float', 'sound', 'banner'] },
  BLOCKED: { channels: ['vfx', 'float', 'sound'] },
  GUARD_BREAK: { channels: ['vfx', 'float', 'sound'] },
  HEAL: { channels: ['float', 'sound', 'vfx'] }, // SPEC-0002: a drink's commit adds the glow chime and the motes
  PHASE: { silent: 'TODO(SPEC-0003): boss phase change has no sting or banner' },
  HAZARD: { silent: 'TODO(SPEC-0003): hazard spawn shown only by the per-frame hazard sync, no cue' },
  HAZARD_BURST: { channels: ['vfx', 'sound'] },
  MANA_BLOCKED: { channels: ['hud'], heroOnly: true },
  SPAWN: { silent: 'actor views follow the actor list each frame; no spawn cue by design' },
  DESPAWN: { silent: 'actor views follow the actor list each frame; no despawn cue by design' },
  BODY: { silent: 'TODO(SPEC-0003): a body settling has no cue; bodies render from the body list' },
  ITEM: { channels: ['state'], heroOnly: true },
  ITEM_REFUSED: { channels: ['hud'], heroOnly: true },
  SEAM_CHANNEL: { channels: ['sound'], heroOnly: true },
  SEAM_CHANNEL_END: { channels: ['sound', 'hud'], heroOnly: true },
  SEAM_OPEN: { channels: ['vfx', 'sound', 'banner'] },
  SEAM_SHUT: { channels: ['banner'] },
  SEAM_READY: { channels: ['banner'] },
  EXTRACT: { channels: ['sound', 'state'], heroOnly: true },
  RAID_END: { silent: 'TODO(SPEC-0003): the outcome screen comes from raid status, not this event' },
  PROJECTILE: { channels: ['vfx', 'sound'] }, // SPEC-0021 AC-60: one release per launch group.
  PROJECTILE_END: { silent: 'TODO(SPEC-0003): no impact cue when a projectile ends on rock or ground' },
  DOWN: { channels: ['banner', 'sound'] },
  // The reviver kneels (anim), everyone sees the ring on the downed ally and hears the cast start (SPEC-0001).
  REVIVE: { channels: ['anim', 'sound', 'vfx', 'hud'] }, // hud: remembers the reviver's name for "Being revived · by Sera"
  REVIVED: { channels: ['float', 'sound', 'banner', 'anim'] },
  DOWN_OUT: { channels: ['banner'], heroOnly: true },
  SEARCH_OPEN: { silent: 'TODO(SPEC-0007): no search animation or lid cue' },
  SEARCH_REVEAL: { channels: ['sound'], heroOnly: true },
  SEARCH_CLOSE: { channels: ['hud'] }, // SPEC-0017: "Search stopped · cause" on the action bar (the lid cue is still SPEC-0007's)
  // The anim ends the kneel for every reviver; the vfx cuts the ring; the hud names the cause on the action bar (hero only).
  REVIVE_END: { channels: ['hud', 'anim', 'vfx', 'sound'] },
  PASSIVE: { silent: 'TODO(SPEC-0003): passive procs have no cue' },
  GADGET: { channels: ['sound'] }, // SPEC-0026 AC-2: a visible flare or smoke placement.
  ITEM_SHATTER: { silent: 'TODO(SPEC-0003): an item breaking has no cue or banner' },
  SEAM_CHARGE: { channels: ['vfx', 'sound', 'banner'] },
  REGEN_TICK: { channels: ['vfx', 'sound'] }, // SPEC-0002: the faint green ring for all, the shimmer for the hero
  // SPEC-0001 AC-7: the finisher's violet ring under the downed rival for everyone in view, and its wind-up sound.
  EXECUTE: { channels: ['vfx', 'sound'] },
  // The ring completes or shatters red; a finish lands heavy; the banner names the cut, the hero's only.
  EXECUTE_END: { channels: ['vfx', 'sound', 'banner'] },
  // SPEC-0017: the hero's refused press (empty slot, full health, downed, busy) pins a toast above its control.
  COMMAND_DROPPED: { channels: ['hud'], heroOnly: true },
  MARK: { silent: 'SPEC-0022 AC-11 will show a signal only after the viewer sight check. Raw marks are offline diagnostics.' },
  MARK_END: { silent: 'SPEC-0022 AC-11 will clear the signal from viewer state. Raw end events are offline diagnostics.' },
};

/**
 * combat_core events the bridge never forwards (wasm/combat_wasm.cpp map_event_type returns -1), as events.h names
 * them without EV_. Each is either a gap to close (TODO) or noise the client never needs.
 */
export const UNFORWARDED_EVENTS: Record<string, string> = {
  MOVE_UPGRADE: 'TODO(SPEC-0003): combo upgrades are invisible',
  CHARGE_LEVEL: 'TODO(SPEC-0003): charge levels have no tick-up cue',
  CHARGE_RELEASE: 'TODO(SPEC-0003): charged release has no distinct cue',
  REACTION_END: 'control returning needs no cue',
  LAND: 'TODO(SPEC-0001): knockdown landing thud (down fall)',
  BOUNCE: 'TODO(SPEC-0001): knockdown bounce',
  FORCED_REACTION: 'debug input only',
  MOVE_CANCEL: 'move cancels show through the actor state',
  JUMP: 'TODO(SPEC-0003): no jump cue',
  JUMP_LAND: 'TODO(SPEC-0003): no jump landing cue',
  RESPAWN: 'not used in raids',
  PACK_WOKE: 'TODO(SPEC-0003): a pack waking has no sting',
  LEASHED: 'monster leash needs no cue',
  HAUL: 'not used in raids',
  DESCENT_END: 'not used in raids',
  PARRIED: 'never emitted since the parry went',
  CONTROL_LIMIT: 'TODO(SPEC-0003): unflinchable window has no cue',
  SPAWN_REFUSED: 'world-command diagnostics',
  CHECKPOINT: 'traversal checkpoints are opt-in and unused in raids',
  STOREY: 'storey handoff is a camera concern',
  TOLL: 'SPEC-0019: the latest public chest toll and its expiry travel in the objective snapshot',
  INTERACT: 'SPEC-0019: the action bar uses confirmed progress, including after reconnect.',
  WARDED: 'TODO(SPEC-0003): a warded hit has no deflect cue',
  WAKE: 'TODO(SPEC-0003): boss wake has no sting',
  HOLD_DONE: 'bell hold, unused on current maps',
  SIGIL_RETURN: 'SPEC-0019: the inventory and world snapshots supply the new item state',
  SIGIL_PULSE: 'sigils, unused on current maps',
  DOOR: 'TODO(SPEC-0003): doors have no open/close cue',
  GROUND_RESCUE: 'a fall rescue needs no cue',
  REGEN_END: "SPEC-0002: the HP bars read the regen from the actor snapshot (regenHp, regenTicks); its end needs no cue",
};
