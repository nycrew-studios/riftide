// Headless, deterministic scenario runner over the WASM sim (docs/testing/feel-harness.md).
//
// A Scenario loads a raid level, starts a raid with one hero, spawns more players driven only by the script (no
// bot brain: wasm/scenario_wasm.cpp), and steps the sim one tick at a time. Every sim event of every tick, forwarded
// to the client or not, lands in `timeline` as {tick, type, actor, other, detail, value}. Inputs are per actor:
// `hold` persists until changed, `press` and `act` ride the next tick only. Nothing here decides an outcome: the
// sim does, and the tests read it back.
import fs from 'node:fs';
import path from 'node:path';
import type { DownInfo, ItemsInfo, RawSimEvent, ScenarioAbi } from '../../src/sim/scenarioAbi';
import { createWasmSimBridge } from '../../src/sim/wasmBridge';
import {
  CMD,
  RAID_OP,
  RAID_PLACE,
  WORN_SLOT,
  type ActorSnapshot,
  type FrameInput,
  type PlayerClassId,
  type PlayerRosterEntry,
  type SimBridge,
} from '../../src/sim/types';
import { clientEvOf } from './eventCatalog';

const WEB_ROOT = path.resolve(__dirname, '..', '..');
export const TICKS_PER_SECOND = 60;

/** One sim event on the scenario's timeline. `type` is combat_core's name ('down', 'revive_end', ...). */
export interface TimelineEntry {
  tick: number;
  type: string;
  actor: number;
  other: number;
  detail: number;
  value: number;
  value2: number;
  move: number;
  /** The client's EV code when wasm/combat_wasm.cpp forwards this event type, else undefined. */
  ev?: number;
}

export interface ScenarioOptions {
  /** A raid level under web/public/maps; citadel_grounds' start is 23 m from the nearest monster. */
  map?: string;
  hero?: PlayerClassId;
  seed?: number;
  /** A poses bundle (JSON text) in place of web/public/poses-bundle.json, e.g. with one rule patched. */
  bundle?: string;
}

export interface SpawnOptions {
  team?: number;
  /** World position; default: 2 m east of the hero. */
  at?: [number, number];
  yawDeg?: number;
  /** The bots' raid kit (default true). */
  kit?: boolean;
}

export interface HeldInput {
  /** Move direction in world X/Z (East/South), length <= 1. */
  move?: [number, number];
  /** World aim yaw (0 = -Z north); see yawTo. */
  aim?: number;
}

export interface ActionOptions {
  place?: number;
  index?: number;
  slot?: number;
  seam?: number;
  count?: number;
}

type EntryFilter = Partial<Pick<TimelineEntry, 'actor' | 'other' | 'detail' | 'value'>>;

/** The aim yaw that faces from `from` toward `to` (combat_core: det_atan2(-dx, -dz), 0 = -Z). */
export function yawTo(from: { x: number; z: number }, to: { x: number; z: number }): number {
  return Math.atan2(-(to.x - from.x), -(to.z - from.z));
}

export function cmdMask(...cmds: number[]): number {
  return cmds.reduce((m, c) => m | (1 << c), 0);
}

function matches(e: TimelineEntry, type: string | undefined, f: EntryFilter | undefined): boolean {
  if (type !== undefined && e.type !== type) return false;
  if (!f) return true;
  return (
    (f.actor === undefined || e.actor === f.actor) &&
    (f.other === undefined || e.other === f.other) &&
    (f.detail === undefined || e.detail === f.detail) &&
    (f.value === undefined || e.value === f.value)
  );
}

export class Scenario {
  readonly timeline: TimelineEntry[] = [];
  private held = new Map<number, HeldInput>();
  private pressed = new Map<number, number>();
  private actions: Array<{ actor: number; op: number; o: ActionOptions }> = [];

  private constructor(
    readonly sim: SimBridge,
    readonly abi: ScenarioAbi,
    readonly hero: number
  ) {}

  static async create(opts: ScenarioOptions = {}): Promise<Scenario> {
    const sim = await createWasmSimBridge({ nodeMode: true });
    sim.init(opts.bundle ?? fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8'));
    const map = opts.map ?? 'citadel_grounds';
    sim.loadLevel(fs.readFileSync(path.join(WEB_ROOT, 'public', 'maps', `${map}.arena.json`), 'utf8'));
    const hero = sim.startRaid(opts.hero ?? 'player', opts.seed ?? 1337);
    const abi = sim.scenarioAbi?.();
    if (!abi) {
      throw new Error('combat_core.wasm has no scenario ABI: run `make wasm`');
    }
    return new Scenario(sim, abi, hero);
  }

  get tick(): number {
    return this.sim.getTick();
  }

  // ---- actors -----------------------------------------------------------------------------------------------

  spawn(kind: PlayerClassId = 'player', o: SpawnOptions = {}): number {
    const h = this.actor(this.hero);
    const [x, z] = o.at ?? [h.x + 2, h.z];
    const id = this.abi.spawnPlayer(kind, o.team ?? 1, x, z, o.yawDeg ?? 0, o.kit ?? true);
    if (id < 0) throw new Error(`spawn ${kind} refused at (${x}, ${z})`);
    return id;
  }

  actor(id: number): ActorSnapshot {
    const a = this.sim.getActors().find((s) => s.id === id);
    if (!a) throw new Error(`no actor ${id}`);
    return a;
  }

  player(id: number): PlayerRosterEntry | undefined {
    return this.sim.getPlayers().find((p) => p.actorId === id);
  }

  down(id: number): DownInfo {
    return this.abi.down(id);
  }

  isDown(id: number): boolean {
    return this.abi.down(id).down === true;
  }

  place(id: number, x: number, z: number): this {
    this.sim.teleportActor?.(id, x, z);
    return this;
  }

  setHp(id: number, hp: number): this {
    this.abi.setHp(id, hp);
    return this;
  }

  /** SPEC-0003 setup: `count` of `itemId` into `id`'s first free bag slot, or utility slot `beltSlot` (0..3). */
  giveItem(id: number, itemId: string, count = 1, beltSlot?: number): this {
    if (!this.abi.giveItem(id, itemId, count, beltSlot)) throw new Error(`giveItem ${itemId} x${count} to ${id} refused`);
    return this;
  }

  /** SPEC-0003: `id`'s raid inventory (the slots in use). */
  items(id: number): ItemsInfo {
    return this.abi.items(id);
  }

  /** SPEC-0003: how many of `itemId` `id` carries, bag and worn slots together. */
  itemCount(id: number, itemId: string): number {
    const inv = this.items(id);
    return [...(inv.bag ?? []), ...(inv.worn ?? [])].filter((e) => e.id === itemId).reduce((n, e) => n + e.count, 0);
  }

  distance(a: number, b: number): number {
    const p = this.actor(a);
    const q = this.actor(b);
    return Math.hypot(p.x - q.x, p.z - q.z);
  }

  // ---- inputs (applied on the next step) --------------------------------------------------------------------

  /** Persistent input for `id` until changed; `hold(id, null)` lets go. */
  hold(id: number, input: HeldInput | null): this {
    if (input) this.held.set(id, { ...this.held.get(id), ...input });
    else this.held.delete(id);
    return this;
  }

  /** Commands (CMD.*) pressed on the next tick only. */
  press(id: number, ...cmds: number[]): this {
    this.pressed.set(id, (this.pressed.get(id) ?? 0) | cmdMask(...cmds));
    return this;
  }

  /** A raid action (RAID_OP.*) stamped with the next tick. */
  act(id: number, op: number, o: ActionOptions = {}): this {
    this.actions.push({ actor: id, op, o });
    return this;
  }

  revive(reviver: number, target: number): this {
    return this.act(reviver, RAID_OP.REVIVE, { index: target });
  }

  /** SPEC-0001 AC-7: F pressed on a downed rival (released with reviveStop). */
  execute(executor: number, target: number): this {
    return this.act(executor, RAID_OP.EXECUTE, { index: target });
  }

  reviveStop(reviver: number): this {
    return this.act(reviver, RAID_OP.REVIVE_STOP);
  }

  giveUp(id: number): this {
    return this.act(id, RAID_OP.GIVE_UP);
  }

  /** The hero's tonic (CMD.TONIC → drink_tonic). */
  drinkTonic(id: number): this {
    return this.press(id, CMD.TONIC);
  }

  /** A worn utility slot (0..3) used as the client's 1..4 keys do (RAID_OP.USE_UTILITY). */
  useUtility(id: number, beltSlot: number, throwDistCm = 500): this {
    return this.act(id, RAID_OP.USE_UTILITY, {
      place: RAID_PLACE.WORN,
      index: WORN_SLOT.UTILITY_1 + Math.max(0, Math.min(3, beltSlot | 0)),
      count: throwDistCm,
    });
  }

  // ---- stepping ---------------------------------------------------------------------------------------------

  /** Steps n ticks; returns the timeline entries of those ticks. */
  step(n = 1): TimelineEntry[] {
    const start = this.timeline.length;
    for (let i = 0; i < n; i++) this.stepOne();
    return this.timeline.slice(start);
  }

  /** Steps until pred() holds (checked after each tick); returns the tick, throws after maxTicks. */
  stepUntil(pred: (s: this) => boolean, maxTicks = 600, what = 'condition'): number {
    for (let i = 0; i < maxTicks; i++) {
      this.stepOne();
      if (pred(this)) return this.tick;
    }
    throw new Error(`${what} not reached within ${maxTicks} ticks (tick ${this.tick})`);
  }

  /** Steps until an event of `type` (matching `f`) lands; returns it, throws after maxTicks. */
  waitFor(type: string, f?: EntryFilter, maxTicks = 600): TimelineEntry {
    for (let i = 0; i < maxTicks; i++) {
      const got = this.step(1).find((e) => matches(e, type, f));
      if (got) return got;
    }
    throw new Error(`no '${type}' ${JSON.stringify(f ?? {})} within ${maxTicks} ticks (tick ${this.tick})`);
  }

  private stepOne(): void {
    const ids = new Set<number>([...this.held.keys(), ...this.pressed.keys()]);
    for (const id of ids) {
      const h = this.held.get(id);
      const input: FrameInput = {
        moveX: h?.move?.[0] ?? 0,
        moveZ: h?.move?.[1] ?? 0,
        aimYaw: h?.aim ?? 0,
        cmdMask: this.pressed.get(id) ?? 0,
      };
      this.abi.queueInput(id, input);
    }
    this.pressed.clear();
    for (const a of this.actions) {
      this.sim.pushRaidAction(
        a.actor,
        a.op,
        a.o.place ?? -1,
        a.o.index ?? 0,
        a.o.slot ?? -1,
        a.o.seam ?? -1,
        a.o.count ?? 0
      );
    }
    this.actions = [];
    this.sim.setInputAndStep(-1, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    for (const r of this.abi.rawEvents()) this.timeline.push(toEntry(r));
  }

  // ---- reading the timeline ---------------------------------------------------------------------------------

  events(type?: string, f?: EntryFilter): TimelineEntry[] {
    return this.timeline.filter((e) => matches(e, type, f));
  }

  first(type: string, f?: EntryFilter): TimelineEntry | undefined {
    return this.timeline.find((e) => matches(e, type, f));
  }

  /** The timeline from `tick` on, as compact strings ('612 down 0>10 d-1 v3600'), for snapshots and failures. */
  describe(fromTick = 0, types?: string[]): string[] {
    return this.timeline
      .filter((e) => e.tick >= fromTick && (!types || types.includes(e.type)))
      .map((e) => `${e.tick} ${e.type} ${e.actor}>${e.other} d${e.detail} v${e.value}`);
  }

  // ---- recipes ----------------------------------------------------------------------------------------------

  /**
   * Puts `victim` down by `attacker`'s light attacks (victim set to 1 health, attacker 1.5 m north facing it), then
   * steps `settleTicks` so the knockdown's arc and down phase end and it lies (as downed_test.cpp's down_at).
   * Returns the EV down entry.
   */
  knockDown(victim: number, attacker: number, settleTicks = 60): TimelineEntry {
    const v = this.actor(victim);
    this.setHp(victim, 1);
    this.place(attacker, v.x, v.z - 1.5);
    const aim = yawTo({ x: v.x, z: v.z - 1.5 }, v);
    this.hold(attacker, { aim });
    let down: TimelineEntry | undefined;
    for (let i = 0; i < 180 && !down; i++) {
      if (i % 20 === 0) this.press(attacker, CMD.LIGHT);
      down = this.step(1).find((e) => matches(e, 'down', { actor: victim }));
    }
    if (!down) throw new Error(`actor ${victim} never went down (tick ${this.tick})`);
    this.hold(attacker, null);
    this.step(settleTicks);
    return down;
  }
}

function toEntry(r: RawSimEvent): TimelineEntry {
  return {
    tick: r.tick,
    type: r.name,
    actor: r.actor,
    other: r.other,
    detail: r.detail,
    value: r.value,
    value2: r.value2,
    move: r.move,
    ev: clientEvOf(r.type),
  };
}
