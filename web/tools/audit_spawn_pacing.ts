/**
 * Spawn-pacing audit: how long until opposing raiders can meet, measured on the real walk grid of a compiled
 * map and its seat plan (web/maps/<name>.spawnplan.json). Metrics and targets: docs/maps/spawn_pacing.md.
 *
 *   cd web && npx tsx tools/audit_spawn_pacing.ts rupture_valley [--enforce]
 *
 * Speeds come from poses/actors.json: the fastest class's sprint (no stamina cost today) for the
 * worst-case rush, the slowest class's run for paced roaming.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ArenaJson } from './compile_map';
import type { CompiledVisualManifest } from '../src/world/mapTypes';
import { buildWalkGrid } from './mapWalkGrid';

interface Seat { x: number; z: number }
interface PlanCamp {
  id: string;
  trioSeats: Seat[];
  soloPads: Seat[];
  trioEligible?: boolean;
  /** Seconds of PvE + looting a raider spends in its own spawn pocket before roaming (0 when it has none). */
  homeStopS?: number;
  homeCache?: Seat;
}
interface Plan { camps: PlanCamp[] }

export const PACING_TARGETS = {
  rushSolo: 20, // s: a lone sprinter cannot reach the nearest enemy spawn sooner
  rushTrio: 25, // a trio rush is three times as lethal, so it gets the bigger buffer
  meetSolo: 10, // s: two players sprinting straight at each other meet no sooner (= rush / 2)
  meetTrio: 12.5,
  contactSolo: 30, // s: paced first-contact estimate (clear home pocket, then roam at run speed)
  contactTrio: 30,
  homeMarginS: 0, // s: home-loot window: a raider loots its home cache before any enemy sprinter can reach it
  spreadPct: 15, // % spread of a spawn's nearest-enemy time across spawns (fairness)
} as const;

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const name = process.argv[2] ?? 'rupture_valley';
const enforce = process.argv.includes('--enforce');
const arena = JSON.parse(fs.readFileSync(path.join(webRoot, `public/maps/${name}.arena.json`), 'utf8')) as ArenaJson;
const visual = JSON.parse(fs.readFileSync(path.join(webRoot, `public/maps/${name}.visual.json`), 'utf8')) as CompiledVisualManifest;
const plan = JSON.parse(fs.readFileSync(path.join(webRoot, `maps/${name}.spawnplan.json`), 'utf8')) as Plan;

interface ActorKind { base?: string; run_speed_mps?: number; sprint?: { speed_mps?: number } }
const kinds = (JSON.parse(fs.readFileSync(path.join(webRoot, '..', 'poses', 'actors.json'), 'utf8')) as { kinds: Record<string, ActorKind> }).kinds;
const field = <T>(k: string, get: (e: ActorKind) => T | undefined): T | undefined => {
  for (let cur: string | undefined = k, n = 0; cur && n < 8; cur = kinds[cur]?.base, n++) {
    const v = kinds[cur] && get(kinds[cur]);
    if (v !== undefined) return v;
  }
  return undefined;
};
const CLASSES = ['player', 'z_archer', 'wizard'];
const SPRINT = Math.max(...CLASSES.map((k) => field(k, (e) => e.sprint?.speed_mps) ?? field(k, (e) => e.run_speed_mps) ?? 6));
const RUN = Math.min(...CLASSES.map((k) => field(k, (e) => e.run_speed_mps) ?? 6));

const grid = buildWalkGrid(arena, visual);

interface Spawn { tag: string; at: Seat; stop: number; cache?: Seat }
const solos: Spawn[] = plan.camps.flatMap((c) => c.soloPads.map((p, i) => ({ tag: c.soloPads.length > 1 ? `${c.id}/${i ? 'R' : 'L'}` : c.id, at: p, stop: c.homeStopS ?? 0, cache: c.homeCache })));
const trios: Spawn[] = plan.camps.filter((c) => c.trioEligible !== false).map((c) => ({ tag: c.id, at: c.trioSeats[0], stop: c.homeStopS ?? 0, cache: c.homeCache }));

interface Row { tag: string; nearest: string; pathM: number; rushS: number; meetS: number; contactS: number; homeMarginS: number }
function measure(spawns: Spawn[]): Row[] {
  const fields = spawns.map((s) => grid.distanceField([s.at]));
  return spawns.map((s, i) => {
    // home-loot window: my walk to my cache + my stop, vs the fastest enemy sprint to that cache
    let homeMarginS = Infinity;
    if (s.cache) {
      const c = grid.cellOf(s.cache.x, s.cache.z);
      const mine = fields[i][c] / RUN + s.stop;
      const enemy = Math.min(...spawns.map((_, j) => (j === i ? Infinity : fields[j][c] / SPRINT)));
      homeMarginS = enemy - mine;
    }
    let best = -1, bestPath = Infinity;
    spawns.forEach((o, j) => {
      if (j === i) return;
      const d = fields[i][grid.cellOf(o.at.x, o.at.z)];
      if (d < bestPath) { bestPath = d; best = j; }
    });
    const o = spawns[best];
    return {
      tag: s.tag,
      nearest: o.tag,
      pathM: bestPath,
      rushS: bestPath / SPRINT,
      meetS: bestPath / (2 * SPRINT),
      // both clear their home pocket, then walk toward each other at run speed
      contactS: (bestPath / RUN + s.stop + o.stop) / 2,
      homeMarginS,
    };
  });
}

const stat = (rows: Row[], k: keyof Row) => {
  const v = rows.map((r) => r[k] as number);
  return { min: Math.min(...v), max: Math.max(...v) };
};
const errors: string[] = [];
function report(label: string, rows: Row[], t: { rush: number; meet: number; contact: number }) {
  const p = stat(rows, 'pathM'), r = stat(rows, 'rushS'), m = stat(rows, 'meetS'), c = stat(rows, 'contactS');
  const spread = ((r.max - r.min) / r.max) * 100;
  const ok = (v: number, tgt: number) => (v >= tgt ? 'ok ' : 'LOW');
  console.log(`  ${label} (${rows.length} spawns)`);
  console.log(`    nearest enemy spawn path : ${p.min.toFixed(0)}–${p.max.toFixed(0)} m`);
  console.log(`    spawn-rush (sprint ${SPRINT} m/s)  : ${r.min.toFixed(1)}–${r.max.toFixed(1)} s   [${ok(r.min, t.rush)} target >= ${t.rush} s]`);
  console.log(`    mutual-rush meet         : ${m.min.toFixed(1)}–${m.max.toFixed(1)} s   [${ok(m.min, t.meet)} target >= ${t.meet} s]`);
  console.log(`    paced first contact      : ${c.min.toFixed(1)}–${c.max.toFixed(1)} s   [${ok(c.min, t.contact)} target >= ${t.contact} s]`);
  const h = stat(rows, 'homeMarginS');
  if (Number.isFinite(h.min)) {
    console.log(`    home-loot window margin  : ${h.min >= 0 ? '+' : ''}${h.min.toFixed(1)} s min   [${h.min >= PACING_TARGETS.homeMarginS ? 'ok ' : 'LOW'} target >= ${PACING_TARGETS.homeMarginS} s]`);
    if (h.min < PACING_TARGETS.homeMarginS) errors.push(`${label} home-loot window ${h.min.toFixed(1)} s < ${PACING_TARGETS.homeMarginS} s`);
  } else console.log('    home-loot window margin  : n/a (no home caches in the seat plan)');
  console.log(`    fairness spread (rush)   : ${spread.toFixed(0)} %   [${spread <= PACING_TARGETS.spreadPct ? 'ok ' : 'HIGH'} target <= ${PACING_TARGETS.spreadPct} %]`);
  if (r.min < t.rush) errors.push(`${label} spawn-rush ${r.min.toFixed(1)} s < ${t.rush} s`);
  if (m.min < t.meet) errors.push(`${label} mutual-rush ${m.min.toFixed(1)} s < ${t.meet} s`);
  if (c.min < t.contact) errors.push(`${label} paced contact ${c.min.toFixed(1)} s < ${t.contact} s`);
  if (spread > PACING_TARGETS.spreadPct) errors.push(`${label} fairness spread ${spread.toFixed(0)} % > ${PACING_TARGETS.spreadPct} %`);
}

console.log(`[audit_spawn_pacing] ${name} — sprint ${SPRINT} m/s (fastest class), run ${RUN} m/s (slowest class)`);
report('Solos', measure(solos), { rush: PACING_TARGETS.rushSolo, meet: PACING_TARGETS.meetSolo, contact: PACING_TARGETS.contactSolo });
report('Trios', measure(trios), { rush: PACING_TARGETS.rushTrio, meet: PACING_TARGETS.meetTrio, contact: PACING_TARGETS.contactTrio });
const seamField = grid.distanceField(arena.raid.seams);
const seamWalk = [...solos, ...trios].map((s) => seamField[grid.cellOf(s.at.x, s.at.z)]);
console.log(`  Spawn -> nearest seam      : ${Math.min(...seamWalk).toFixed(0)}–${Math.max(...seamWalk).toFixed(0)} m (${(Math.min(...seamWalk) / RUN).toFixed(0)}–${(Math.max(...seamWalk) / RUN).toFixed(0)} s at run speed)`);
if (errors.length) {
  console.log(`[audit_spawn_pacing] ${errors.length} target(s) missed:`);
  for (const e of errors) console.log(`  - ${e}`);
  if (enforce) process.exit(1);
} else {
  console.log('[audit_spawn_pacing] ALL PACING TARGETS MET');
}
