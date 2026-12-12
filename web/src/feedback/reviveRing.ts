// World-space revive ring under a downed player (SPEC-0001 §3.2, AC-4): an outline that stays, and a disc that fills
// over the channel. Every client draws it for every revive in view. An interrupted channel shatters it red and
// removes it. Driven by the sim tick, so the fill is deterministic (downedText.reviveFill). The execute finisher
// (SPEC-0001 AC-7) uses the same ring in violet over its own channel, keyed apart so a revive and an execute on one
// target can both show.
import * as THREE from 'three';
import { reviveFill, reviveLive } from './downedText';
import { feelTrace, traceEmit } from '../trace/feelTrace';

const RING_RADIUS = 1.2;
const LIFT = 0.06;
/** How long an interrupted ring stays on screen, in ticks (0.4 s). */
const CUT_TICKS = 24;
const GOLD = 0xffd166;
const STONE_BLUE = 0x6adfff;
const RED = 0xe63946;
const VIOLET = 0xb56cff;

/** A revive (gold, the revive channel) or an execute finisher (violet, the execute channel). */
export type RingKind = 'revive' | 'execute';

interface RingEntry {
  targetId: number;
  root: THREE.Group;
  fill: THREE.Mesh;
  fillMat: THREE.MeshBasicMaterial;
  outlineMat: THREE.MeshBasicMaterial;
  startTick: number;
  channelTicks: number;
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

  /**
   * @param channelTicks the revive channel from the poses bundle (downedTuning.parseDownedTuning).
   * @param executeTicks the execute finisher's channel (downedTuning.executeChannelTicks).
   */
  constructor(
    private readonly channelTicks: number,
    private readonly executeTicks: number = channelTicks
  ) {}

  /** The channel starts on `targetId` (EV.REVIVE, or EV.EXECUTE with kind 'execute'). A ring of that kind already up
   *  for it is replaced. */
  public start(
    targetId: number, x: number, z: number, tick: number, kind: RingKind = 'revive',
    duration?: number, stone = false, stranger = false,
  ): void {
    const key = ringKey(targetId, kind);
    this.remove(key);
    const color = kind === 'execute' ? VIOLET : GOLD;
    const channelTicks = kind === 'execute' ? this.executeTicks : duration || this.channelTicks;
    const fillMat = new THREE.MeshBasicMaterial({ color: stone ? STONE_BLUE : color, transparent: true, opacity: 0.5, depthWrite: false });
    const outlineMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: stranger ? 0.55 : 0.85, depthWrite: false });
    const root = new THREE.Group();
    root.position.set(x, LIFT, z);
    const outline = new THREE.Mesh(this.outlineGeo, outlineMat);
    outline.rotation.x = -Math.PI / 2;
    const fill = new THREE.Mesh(this.fillGeo, fillMat);
    fill.rotation.x = -Math.PI / 2;
    fill.scale.setScalar(0);
    root.add(outline, fill);
    this.group.add(root);
    this.rings.set(key, { targetId, root, fill, fillMat, outlineMat, startTick: tick, channelTicks, cut: false, cutTick: null });
    if (feelTrace.on) traceEmit('vfx', kind === 'execute' ? 'execute_ring' : 'revive_ring', targetId, {
      x, z, channelTicks, stone, stranger, fillColor: fillMat.color.getHexString(),
    });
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
  public update(tick: number, visible?: ReadonlyMap<number, boolean>): void {
    for (const [id, r] of this.rings) {
      r.root.visible = !visible || visible.get(r.targetId) === true;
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
      r.fillMat.opacity = 0.2 + 0.4 * fill;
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
