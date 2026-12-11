// World-space revive ring under a downed player (SPEC-0001 §3.2, AC-4): an outline that stays, and a disc that fills
// over the channel. Every client draws it for every revive in view. An interrupted channel shatters it red and
// removes it. Driven by the sim tick, so the fill is deterministic (downedText.reviveFill).
import * as THREE from 'three';
import { reviveFill, reviveLive } from './downedText';
import { feelTrace, traceEmit } from '../trace/feelTrace';

const RING_RADIUS = 1.2;
const LIFT = 0.06;
/** How long an interrupted ring stays on screen, in ticks (0.4 s). */
const CUT_TICKS = 24;
const GOLD = 0xffd166;
const RED = 0xe63946;

interface RingEntry {
  root: THREE.Group;
  fill: THREE.Mesh;
  fillMat: THREE.MeshBasicMaterial;
  outlineMat: THREE.MeshBasicMaterial;
  startTick: number;
  /** The channel was interrupted: the ring shatters red, then goes. */
  cut: boolean;
  /** The tick the shatter was first drawn (set in update, so server lag does not eat it), or null until then. */
  cutTick: number | null;
}

export class ReviveRings {
  public readonly group = new THREE.Group();
  private readonly rings = new Map<number, RingEntry>();
  private readonly outlineGeo = new THREE.RingGeometry(RING_RADIUS * 0.92, RING_RADIUS, 56);
  private readonly fillGeo = new THREE.CircleGeometry(RING_RADIUS * 0.92, 56);

  /** @param channelTicks the revive channel from the poses bundle (downedTuning.parseDownedTuning). */
  constructor(private readonly channelTicks: number) {}

  /** The channel starts on `targetId` (EV.REVIVE). A ring already up for it is replaced. */
  public start(targetId: number, x: number, z: number, tick: number): void {
    this.remove(targetId);
    const fillMat = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.5, depthWrite: false });
    const outlineMat = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.85, depthWrite: false });
    const root = new THREE.Group();
    root.position.set(x, LIFT, z);
    const outline = new THREE.Mesh(this.outlineGeo, outlineMat);
    outline.rotation.x = -Math.PI / 2;
    const fill = new THREE.Mesh(this.fillGeo, fillMat);
    fill.rotation.x = -Math.PI / 2;
    fill.scale.setScalar(0);
    root.add(outline, fill);
    this.group.add(root);
    this.rings.set(targetId, { root, fill, fillMat, outlineMat, startTick: tick, cut: false, cutTick: null });
    if (feelTrace.on) traceEmit('vfx', 'revive_ring', targetId, { x, z, channelTicks: this.channelTicks });
  }

  /** The channel ended: completed (the ring is removed) or cut (it shatters red, then goes). */
  public end(targetId: number, interrupted: boolean): void {
    const r = this.rings.get(targetId);
    if (!r) return;
    if (!interrupted) {
      this.remove(targetId);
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
      if (!reviveLive(r.startTick, tick, this.channelTicks)) {
        this.remove(id);
        continue;
      }
      const fill = reviveFill(tick - r.startTick, this.channelTicks);
      r.fill.scale.setScalar(Math.max(0.001, fill));
      r.fillMat.opacity = 0.2 + 0.4 * fill;
    }
  }

  /** Drop a live ring once no reviver is channelling on its target (the channel ended, the reviver left or the
   *  target is gone). A shattering ring is kept: its reviver's channel has already ended. */
  public retain(channelledTargets: ReadonlySet<number>): void {
    for (const [id, r] of [...this.rings]) if (!r.cut && !channelledTargets.has(id)) this.remove(id);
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

  private remove(targetId: number): void {
    const r = this.rings.get(targetId);
    if (!r) return;
    this.group.remove(r.root);
    r.fillMat.dispose();
    r.outlineMat.dispose();
    this.rings.delete(targetId);
  }
}
