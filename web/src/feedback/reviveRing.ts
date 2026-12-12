// World-space revive ring under a downed player (SPEC-0001 §3.2, AC-4): an outline that stays, and a disc that fills
// over the channel. Every client draws it for every revive in view. An interrupted channel shatters it red and
// removes it. Driven by the sim tick, so the fill is deterministic (downedText.reviveFill). Each ring takes its own
// channel length from EV_REVIVE, and a revive that uses a healing stone has its own colour (SPEC-0003 §3.5). The
// execute finisher (SPEC-0001 AC-7) uses the same ring in violet over its own channel, keyed apart so a revive and an
// execute on one target can both show.
import * as THREE from 'three';
import { reviveFill, reviveLive } from './downedText';
import { feelTrace, traceEmit } from '../trace/feelTrace';

const RING_RADIUS = 1.2;
const LIFT = 0.06;
/** How long an interrupted ring stays on screen, in ticks (0.4 s). */
const CUT_TICKS = 24;
const GOLD = 0xffd166;
const RED = 0xe63946;
const VIOLET = 0xb56cff;
/** SPEC-0003 §5: the healing stone's ring, gold-blue: a blue ring with a thin gold rim inside it. */
export const STONE_BLUE = 0x4cc9f0;
/** A stranger's stone revive draws the same ring, dimmer (§5). */
const DIM = 0.6;

/** A revive (gold, or stone blue) or an execute finisher (violet, the execute channel). */
export type RingKind = 'revive' | 'execute';

/** How one revive channel is presented (SPEC-0003): its length, and the stone's look. */
export interface ReviveLook {
  /** The channel length in ticks (EV_REVIVE value). */
  ticks: number;
  /** The channel uses up a healing stone (EV_REVIVE value2 >= 0). */
  stone: boolean;
  /** The reviver and the target are on different teams. */
  stranger: boolean;
  color: number;
  /** `color` as a CSS hex, for the VFX burst. */
  hex: string;
  /** The playback rate of the start cue. TODO(#67): the stone gets its own cues; until then it is the revive's cue
   *  higher (a squadmate) or lower (a stranger). */
  pitch: number;
}

const hexOf = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;

/** Reads EV_REVIVE; `normalTicks` (down.revive_ticks) stands in only for an event that carries no length. */
export function reviveLook(
  ev: { actor: number; other: number; value: number; value2: number },
  players: ReadonlyArray<{ actorId: number; team: number }>,
  normalTicks: number
): ReviveLook {
  const teamOf = (id: number) => players.find((p) => p.actorId === id)?.team;
  const a = teamOf(ev.actor);
  const b = teamOf(ev.other);
  const stone = ev.value2 >= 0;
  const stranger = a !== undefined && b !== undefined && a !== b;
  const color = stone ? STONE_BLUE : GOLD;
  return {
    ticks: ev.value > 0 ? ev.value : normalTicks,
    stone,
    stranger,
    color,
    hex: hexOf(color),
    pitch: !stone ? 1 : stranger ? 0.75 : 1.3,
  };
}

interface RingEntry {
  root: THREE.Group;
  fill: THREE.Mesh;
  fillMat: THREE.MeshBasicMaterial;
  outlineMat: THREE.MeshBasicMaterial;
  startTick: number;
  channelTicks: number;
  dim: boolean;
  /** The channel was interrupted: the ring shatters red, then goes. */
  cut: boolean;
  /** The tick the shatter was first drawn (set in update, so server lag does not eat it), or null until then. */
  cutTick: number | null;
}

export class ReviveRings {
  public readonly group = new THREE.Group();
  private readonly rings = new Map<string, RingEntry>();
  private readonly outlineGeo = new THREE.RingGeometry(RING_RADIUS * 0.92, RING_RADIUS, 56);
  private readonly fillGeo = new THREE.CircleGeometry(RING_RADIUS * 0.92, 56);
  private readonly rimGeo = new THREE.RingGeometry(RING_RADIUS * 0.84, RING_RADIUS * 0.9, 56);
  private readonly rimMat = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.85, depthWrite: false });

  /** @param executeTicks the execute finisher's channel (downedTuning.executeChannelTicks). */
  constructor(private readonly executeTicks: number) {}

  /** A revive starts on `targetId` (EV.REVIVE). A revive ring already up for it is replaced. */
  public startRevive(targetId: number, x: number, z: number, tick: number, look: ReviveLook): void {
    this.add('revive', targetId, x, z, tick, look.ticks, look.color, look.stone, look.stone && look.stranger);
  }

  /** An execute finisher starts on `targetId` (EV.EXECUTE). */
  public startExecute(targetId: number, x: number, z: number, tick: number): void {
    this.add('execute', targetId, x, z, tick, this.executeTicks, VIOLET, false, false);
  }

  private add(
    kind: RingKind,
    targetId: number,
    x: number,
    z: number,
    tick: number,
    channelTicks: number,
    color: number,
    stone: boolean,
    dim: boolean
  ): void {
    const key = ringKey(targetId, kind);
    this.remove(key);
    const fillMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5, depthWrite: false });
    const outlineMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: dim ? 0.85 * DIM : 0.85, depthWrite: false });
    const root = new THREE.Group();
    root.position.set(x, LIFT, z);
    const outline = new THREE.Mesh(this.outlineGeo, outlineMat);
    outline.rotation.x = -Math.PI / 2;
    const fill = new THREE.Mesh(this.fillGeo, fillMat);
    fill.rotation.x = -Math.PI / 2;
    fill.scale.setScalar(0);
    root.add(outline, fill);
    if (stone) {
      const rim = new THREE.Mesh(this.rimGeo, this.rimMat);
      rim.rotation.x = -Math.PI / 2;
      root.add(rim);
    }
    this.group.add(root);
    this.rings.set(key, { root, fill, fillMat, outlineMat, startTick: tick, channelTicks, dim, cut: false, cutTick: null });
    if (feelTrace.on) {
      const id = kind === 'execute' ? 'execute_ring' : 'revive_ring';
      traceEmit('vfx', id, targetId, { x, z, channelTicks, color: hexOf(color), stone, dim });
    }
  }

  /** The channel ended: completed (the ring is removed) or cut (it shatters red, then goes). */
  public end(targetId: number, interrupted: boolean, kind: RingKind = 'revive'): void {
    const key = ringKey(targetId, kind);
    const r = this.rings.get(key);
    if (!r) return;
    if (!interrupted) {
      this.remove(key);
      return;
    }
    r.cut = true;
    r.fillMat.color.setHex(RED);
    r.outlineMat.color.setHex(RED);
  }

  /** Per frame: the fill follows the sim tick; rings past their channel (or a cut ring past its shatter) go. */
  public update(tick: number): void {
    for (const [id, r] of this.rings) {
      if (r.cut) {
        r.cutTick ??= tick;
        if (tick - r.cutTick >= CUT_TICKS) this.remove(id);
        continue;
      }
      if (!reviveLive(r.startTick, tick, r.channelTicks)) {
        this.remove(id);
        continue;
      }
      const fill = reviveFill(tick - r.startTick, r.channelTicks);
      r.fill.scale.setScalar(Math.max(0.001, fill));
      r.fillMat.opacity = (0.2 + 0.4 * fill) * (r.dim ? DIM : 1);
    }
  }

  /** Drop a live ring once no reviver (or executor) is channelling on its target (the channel ended, the channeller
   *  left or the target is gone). A shattering ring is kept: its channel has already ended. */
  public retain(channelledTargets: ReadonlySet<number>, executedTargets: ReadonlySet<number> = new Set()): void {
    for (const [key, r] of [...this.rings]) {
      if (r.cut) continue;
      const [kind, id] = parseRingKey(key);
      if (!(kind === 'execute' ? executedTargets : channelledTargets).has(id)) this.remove(key);
    }
  }

  /** How many rings are up (tests and the feel trace). */
  public size(): number {
    return this.rings.size;
  }

  /** A new raid: no ring from the last one survives (its ticks and ids are gone). */
  public clear(): void {
    for (const id of [...this.rings.keys()]) this.remove(id);
  }

  public dispose(): void {
    for (const id of [...this.rings.keys()]) this.remove(id);
    this.outlineGeo.dispose();
    this.fillGeo.dispose();
    this.rimGeo.dispose();
    this.rimMat.dispose();
  }

  private remove(key: string): void {
    const r = this.rings.get(key);
    if (!r) return;
    this.group.remove(r.root);
    r.fillMat.dispose();
    r.outlineMat.dispose();
    this.rings.delete(key);
  }
}

function ringKey(targetId: number, kind: RingKind): string {
  return `${kind}:${targetId}`;
}

function parseRingKey(key: string): [RingKind, number] {
  const [kind, id] = key.split(':');
  return [kind as RingKind, Number(id)];
}
