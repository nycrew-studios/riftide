import type { ActorSnapshot } from '../sim/types';
import bow1 from '../../../poses/moves/zz_bow_1.json';
import bow2 from '../../../poses/moves/zz_bow_2.json';
import bow3 from '../../../poses/moves/zz_bow_3.json';
import bow4 from '../../../poses/moves/zz_bow_4.json';
import bow5 from '../../../poses/moves/zz_bow_5.json';
import threadshot from '../../../poses/moves/zz_bow_pierce.json';
import heartseeker from '../../../poses/moves/zz_bow_heavy.json';
import quiver from '../../../poses/moves/zz_bow_barrage.json';
import staff1 from '../../../poses/moves/staff_1.json';
import staff2 from '../../../poses/moves/staff_2.json';
import staff3 from '../../../poses/moves/staff_3.json';
import staff4 from '../../../poses/moves/z_staff_4.json';
import staff5 from '../../../poses/moves/z_staff_5.json';
import staff6 from '../../../poses/moves/z_staff_6.json';
import prism from '../../../poses/moves/staff_heavy.json';
import riptide from '../../../poses/moves/spinning_attack.json';

interface Shot {
  frame: number;
  from_forward_m: number;
  from_height_m: number;
}

interface Pose {
  move: string;
  phases: { startup: number; active: number };
}

interface Accent {
  phase: number;
  last: boolean;
  shot?: Shot;
}

const accents = new Map<string, Accent[]>();

function liveFrame(a: ActorSnapshot, accent: Accent) {
  return Math.round(a.moveActiveStart + (a.moveActiveEnd - a.moveActiveStart) * accent.phase);
}

// Match the motion sampler: the bridge supplies the live active interval,
// while the authored pose supplies the positions of beats within it.
function register(pose: Pose, frames: number[], shots?: Shot[]) {
  const { startup, active } = pose.phases;
  accents.set(pose.move, frames.map((frame, i) => ({
    phase: (frame - startup - 1) / Math.max(1, active - 1),
    last: i === frames.length - 1,
    shot: shots?.[i],
  })));
}

for (const pose of [bow1, bow2, bow3, bow4, bow5, threadshot, heartseeker, quiver,
  staff1, staff2, staff3, staff4, staff5, staff6, prism]) {
  register(pose, pose.projectiles.map(p => p.frame), pose.projectiles);
}
register(riptide, riptide.hitboxes.map(h => h.frames[0]));
const single: Accent = { phase: 0, last: true };

export function releaseAccent(a: ActorSnapshot): Accent | undefined {
  const { moveName, moveActiveStart: first, moveActiveEnd: last, moveFrame: frame } = a;
  if (!a.active || a.ko || a.reactPhase || a.moveId < 0 || first <= 0 || frame < first || frame > last) return;
  const markers = accents.get(moveName);
  if (markers) {
    for (const marker of markers) {
      if (liveFrame(a, marker) === frame) return marker;
    }
    return;
  }
  // Starfall has no caster explosion: the aimed hazard owns the entire cue.
  if (frame === first && /^(light_[123]|gap_closer|heavy|zzz_sw_judgement|zz_bow_leap|zzz_wz_step|wz_nova)$/.test(moveName)) {
    return single;
  }
}

export function isShotWindup(move: string): boolean {
  return !!accents.get(move)?.[0]?.shot;
}

/** Angular progress between authored Riptide cuts; frozen frames keep the same highlight. */
export function spinSweep(a: ActorSnapshot): number {
  const cuts = accents.get(riptide.move)!;
  for (let i = 1; i < cuts.length; i++) {
    const end = liveFrame(a, cuts[i]);
    if (end <= a.moveFrame) continue;
    const start = liveFrame(a, cuts[i - 1]);
    return 2 * Math.PI * (a.moveFrame - start) / Math.max(1, end - start);
  }
  return 0;
}
