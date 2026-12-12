// Test-only scenario ABI (wasm/scenario_wasm.cpp, docs/testing/feel-harness.md). The game never calls it: the
// Node scenario runner (web/tests/feel/scenario.ts) and the client's ?trace=1 hook do. It adds no rule: spawned
// players run the sim's own code, inputs go through the same pending-input queue as setInputAndStep.
import type { FrameInput } from './types';

/** One sim event as combat_core emits it (combat/events.h), forwarded to the client or not. */
export interface RawSimEvent {
  tick: number;
  /** combat_core's EventType (not the client's EV numbering). */
  type: number;
  /** combat_core's event_name(): 'down', 'revive_end', 'command_dropped', ... */
  name: string;
  actor: number;
  other: number;
  move: number;
  value: number;
  value2: number;
  reaction: number;
  detail: number;
  x: number;
  z: number;
}

export interface DownRules {
  bleedTicks: number;
  hp: number;
  crawlSpeedMps: number;
  reviveTicks: number;
  reviveReachM: number;
  reviveHpPermille: number;
  /** SPEC-0001 AC-7: the execute finisher's channel. */
  executeTicks: number;
  /** SPEC-0001 AC-8: the bleed a tick while crawling, per mille of hp. */
  crawlBleedPermille: number;
  /** SPEC-0003: the item a stranger revive needs carried (raid.json down.stranger_revive_item); null = no gate. */
  strangerReviveItem?: string | null;
}

/** An actor's DownState entry (combat/downed.h). */
export interface DownInfo {
  player: boolean;
  slot?: number;
  down?: boolean;
  pool?: number;
  reviverSlot?: number;
  revivingSlot?: number;
  /** SPEC-0001 AC-7: as an executor, the player slot it finishes (-1 = none). */
  executingSlot?: number;
  channelTicks?: number;
  downer?: number;
  downTick?: number;
  /** SPEC-0003, as a reviver: its channel's length, fixed on the start tick (0 = no revive). */
  reviveChannelTicks?: number;
  /** SPEC-0003, as a reviver: the item def its revive uses up when it completes (-1 = none). */
  reviveStone?: number;
  rules?: DownRules;
}

/** SPEC-0003: one slot in use of an actor's raid inventory. Worn slots are combat::WornSlot (utility_1 is 5). */
export interface ItemSlotInfo {
  slot: number;
  id: string;
  count: number;
}

export interface ItemsInfo {
  bag?: ItemSlotInfo[];
  worn?: ItemSlotInfo[];
}

export interface ScenarioAbi {
  /** A player driven only by queueInput (no bot brain); -1 when refused. */
  spawnPlayer(kind: string, team: number, x: number, z: number, yawDeg?: number, withKit?: boolean): number;
  /** Input for `actor` on the next tick; step with setInputAndStep(-1, ...). */
  queueInput(actor: number, input: FrameInput): boolean;
  setHp(actor: number, hp: number): boolean;
  /** Teleports any actor (as SimBridge.teleportActor). */
  place(actor: number, x: number, z: number): boolean;
  /** A raid action (RAID_OP.*) for any actor, stamped with the next tick (as SimBridge.pushRaidAction). */
  act(actor: number, op: number, o?: { place?: number; index?: number; slot?: number; seam?: number; count?: number }): boolean;
  /** Every event of the last offline step, with combat_core's names. */
  rawEvents(): RawSimEvent[];
  down(actor: number): DownInfo;
  /** SPEC-0003 setup: `count` of `itemId` into the first free bag slot (beltSlot undefined) or utility slot 0..3. */
  giveItem(actor: number, itemId: string, count?: number, beltSlot?: number): boolean;
  /** SPEC-0003: the actor's raid inventory, the slots in use. */
  items(actor: number): ItemsInfo;
}

export interface ScenarioModule {
  UTF8ToString(ptr: number): string;
  stringToUTF8(str: string, outPtr: number, maxBytesToWrite: number): void;
  lengthBytesUTF8(str: string): number;
  _malloc(size: number): number;
  _free(ptr: number): void;
  _cc_scn_spawn_player?(kindPtr: number, team: number, x: number, z: number, yawDeg: number, withKit: number): number;
  _cc_scn_queue_input?(actor: number, moveX: number, moveZ: number, aimYaw: number, cmdMask: number): number;
  _cc_scn_set_hp?(actor: number, hp: number): number;
  _cc_teleport_actor(actorId: number, x: number, z: number): number;
  _cc_push_raid_action(
    actorId: number,
    op: number,
    place: number,
    index: number,
    slot: number,
    seam: number,
    count: number
  ): number;
  _cc_scn_events_json?(): number;
  _cc_scn_down_json?(actor: number): number;
  _cc_scn_give_item?(actor: number, itemIdPtr: number, count: number, slot: number): number;
  _cc_scn_items_json?(actor: number): number;
}

/** The ABI over a loaded combat_core module, or null when the binary predates it. */
export function createScenarioAbi(mod: ScenarioModule): ScenarioAbi | null {
  const spawn = mod._cc_scn_spawn_player;
  const queue = mod._cc_scn_queue_input;
  const setHp = mod._cc_scn_set_hp;
  const events = mod._cc_scn_events_json;
  const down = mod._cc_scn_down_json;
  const give = mod._cc_scn_give_item;
  const items = mod._cc_scn_items_json;
  if (!spawn || !queue || !setHp || !events || !down || !give || !items) {
    return null;
  }
  return {
    spawnPlayer(kind, team, x, z, yawDeg = 0, withKit = true) {
      const len = mod.lengthBytesUTF8(kind) + 1;
      const ptr = mod._malloc(len);
      try {
        mod.stringToUTF8(kind, ptr, len);
        return spawn.call(mod, ptr, team | 0, x, z, yawDeg, withKit ? 1 : 0);
      } finally {
        mod._free(ptr);
      }
    },
    queueInput(actor, input) {
      return queue.call(mod, actor | 0, input.moveX, input.moveZ, input.aimYaw, input.cmdMask >>> 0) !== 0;
    },
    setHp(actor, hp) {
      return setHp.call(mod, actor | 0, hp | 0) !== 0;
    },
    place(actor, x, z) {
      return mod._cc_teleport_actor(actor | 0, x, z) !== 0;
    },
    act(actor, op, o = {}) {
      return (
        mod._cc_push_raid_action(
          actor | 0,
          op | 0,
          o.place ?? -1,
          o.index ?? 0,
          o.slot ?? -1,
          o.seam ?? -1,
          o.count ?? 0
        ) !== 0
      );
    },
    rawEvents() {
      return JSON.parse(mod.UTF8ToString(events.call(mod))) as RawSimEvent[];
    },
    down(actor) {
      return JSON.parse(mod.UTF8ToString(down.call(mod, actor | 0))) as DownInfo;
    },
    giveItem(actor, itemId, count = 1, beltSlot) {
      const len = mod.lengthBytesUTF8(itemId) + 1;
      const ptr = mod._malloc(len);
      try {
        mod.stringToUTF8(itemId, ptr, len);
        return give.call(mod, actor | 0, ptr, count | 0, beltSlot === undefined ? -1 : beltSlot | 0) !== 0;
      } finally {
        mod._free(ptr);
      }
    },
    items(actor) {
      return JSON.parse(mod.UTF8ToString(items.call(mod, actor | 0))) as ItemsInfo;
    },
  };
}
