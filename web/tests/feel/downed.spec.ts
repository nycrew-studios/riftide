// Feel harness, sim side: today's downed / crawl / revive / give-up / finish rules (combat_core/src/downed.cpp,
// poses/raid.json + balance.json `down`), pinned through the WASM bridge with scripted players. SPEC-0001's ACs
// (docs/specs/0001-downed-and-revive-feel.md) add their own cases here as one-liners over Scenario.
import { beforeEach, describe, expect, it } from 'vitest';
import { Scenario, TICKS_PER_SECOND, yawTo } from './scenario';
import { CMD } from '../../src/sim/types';

// combat/downed.h ReviveEnd and DownOut, as EV revive_end's and down_out's detail.
const REVIVE_END = { done: 0, released: 1, hit: 2, moved: 3, command: 4, reach: 5, down: 6, gone: 7 } as const;
const DOWN_OUT = { finished: 0, bled_out: 1, squad_out: 2, raid: 3, gave_up: 4 } as const;
const HIT_DOWNED = 4; // combat/events.h HitDetail

interface Squad {
  s: Scenario;
  /** The hero: the one who goes down. */
  a: number;
  /** A squadmate who revives. */
  b: number;
  /** A rival who downs `a`. */
  r: number;
}

/** a down by r's lights, lying; b standing 1.5 m east of it; r 20 m off. */
async function downedSquad(): Promise<Squad & { downTick: number }> {
  const s = await Scenario.create();
  const a = s.hero;
  const h = s.actor(a);
  const b = s.spawn('player', { team: 1, at: [h.x + 8, h.z] });
  const r = s.spawn('player', { team: 2, at: [h.x - 8, h.z] });
  const down = s.knockDown(a, r);
  const v = s.actor(a);
  s.place(r, v.x - 20, v.z);
  s.place(b, v.x + 1.5, v.z);
  return { s, a, b, r, downTick: down.tick };
}

describe('feel harness · downed (current rules)', () => {
  let q: Squad & { downTick: number };
  beforeEach(async () => {
    q = await downedSquad();
  });

  it('going down: EV down credits the attacker, the pool is bleed_ticks, the raid reads it as downed', () => {
    const { s, a, r, downTick } = q;
    const rules = s.down(a).rules!;
    expect(rules).toMatchObject({ bleedTicks: 3600, hp: 300, reviveTicks: 300, reviveReachM: 2, reviveHpPermille: 250 });
    expect(rules.crawlSpeedMps).toBeCloseTo(0.45, 5);

    expect(s.first('down', { actor: a })).toMatchObject({ tick: downTick, other: r, value: rules.bleedTicks });
    expect(s.first('ko', { actor: a })).toBeUndefined();
    expect(s.down(a)).toMatchObject({ down: true, downer: r, downTick });
    expect(s.actor(a).hp).toBe(0);
    expect(s.player(a)).toMatchObject({ downed: true, alive: true });
    expect(s.sim.getRaidStatus(a).heroDowned).toBe(true);
  });

  it('bleed-out: alone, it is out bled_out exactly bleed_ticks after going down, credited to the downer, then KO', () => {
    const { s, a, r, downTick } = q;
    const out = s.waitFor('down_out', { actor: a }, 3700);
    expect(out).toMatchObject({ tick: downTick + 3600, detail: DOWN_OUT.bled_out, other: r });
    expect(s.first('ko', { actor: a })).toMatchObject({ tick: out.tick, other: r });
  });

  it('crawl: a held direction moves it at crawl_speed_mps (0.45 m/s)', () => {
    const { s, a } = q;
    const p0 = s.actor(a);
    s.hold(a, { move: [1, 0] }).step(2 * TICKS_PER_SECOND);
    const p1 = s.actor(a);
    expect(Math.hypot(p1.x - p0.x, p1.z - p0.z) / 2).toBeCloseTo(0.45, 3);
    expect(s.isDown(a)).toBe(true);
  });

  it('revive: a 5 s channel (300 ticks) finishes on start + 299, standing at 250 health', () => {
    const { s, a, b } = q;
    const start = s.revive(b, a).waitFor('revive', { actor: b });
    expect(start.other).toBe(a);
    const revived = s.waitFor('revived', { actor: a }, 400);
    expect(revived.tick).toBe(start.tick + 299);
    expect(revived.other).toBe(b);
    expect(s.first('revive_end', { actor: b })).toMatchObject({ tick: revived.tick, detail: REVIVE_END.done });
    expect(s.isDown(a)).toBe(false);
    expect(s.actor(a).hp).toBe(250); // 1000 x 250 / 1000
  });

  it('revive: the down player bleeds no pool while the channel runs', () => {
    const { s, a, b } = q;
    s.revive(b, a).waitFor('revive', { actor: b });
    const pool = s.down(a).pool!;
    s.step(100);
    expect(s.down(a).pool).toBe(pool);
  });

  const interrupts: Array<[keyof typeof REVIVE_END, (q: Squad) => void]> = [
    ['moved', ({ s, b }) => s.hold(b, { move: [1, 0] })],
    ['released', ({ s, b }) => s.reviveStop(b)],
    ['reach', ({ s, a, b }) => s.place(b, s.actor(a).x + 3, s.actor(a).z)],
    ['command', ({ s, b }) => s.press(b, CMD.LIGHT)],
    [
      'hit',
      ({ s, b, r }) => {
        // r swings at b from the east (a lies 1.5 m west of b), and walks off once the channel ends
        const v = s.actor(b);
        s.place(r, v.x + 1.5, v.z).hold(r, { aim: yawTo({ x: v.x + 1.5, z: v.z }, v) });
        for (let i = 0; i < 6 && !s.first('revive_end', { actor: b }); i++) s.press(r, CMD.LIGHT).step(20);
        s.hold(r, null).place(r, v.x + 20, v.z);
      },
    ],
  ];

  for (const [why, interrupt] of interrupts) {
    it(`revive interrupt: ${why} ends the channel with revive_end ${why}, the target still down`, () => {
      const { s, a, b } = q;
      s.revive(b, a).waitFor('revive', { actor: b });
      s.step(60);
      interrupt(q); // may step (a hit takes a swing)
      const end = s.first('revive_end', { actor: b }) ?? s.waitFor('revive_end', { actor: b }, 200);
      expect(end.detail, s.describe(end.tick - 30, ['revive', 'revive_end', 'hit']).join('\n')).toBe(REVIVE_END[why]);
      expect(end.other).toBe(a);
      expect(s.first('revived', { actor: a })).toBeUndefined();
      expect(s.isDown(a)).toBe(true);
    });
  }

  it('give up: down_out gave_up credited to the downer, then KO on the same tick', () => {
    const { s, a, r } = q;
    const out = s.giveUp(a).waitFor('down_out', { actor: a }, 5);
    expect(out).toMatchObject({ detail: DOWN_OUT.gave_up, other: r });
    expect(s.first('ko', { actor: a })).toMatchObject({ tick: out.tick, other: r });
  });

  it('finish by hits: another enemy empties the pool; down_out finished and the KO credit the downer', async () => {
    const { s, a, r } = q;
    const v = s.actor(a);
    const finisher = s.spawn('player', { team: 2, at: [v.x, v.z - 1.5] });
    s.hold(finisher, { aim: yawTo({ x: v.x, z: v.z - 1.5 }, v) });
    let out;
    for (let i = 0; i < 40 && !out; i++) {
      s.press(finisher, CMD.LIGHT);
      out = s.step(20).find((e) => e.type === 'down_out' && e.actor === a);
    }
    expect(out, s.describe(q.downTick, ['hit', 'down_out', 'ko']).join('\n')).toMatchObject({
      detail: DOWN_OUT.finished,
      other: r,
    });
    const drains = s.events('hit', { actor: finisher, other: a });
    expect(drains.length).toBeGreaterThan(0);
    expect(drains.every((h) => h.detail === HIT_DOWNED)).toBe(true);
    expect(s.first('ko', { actor: a })).toMatchObject({ tick: out!.tick, other: r });
  });
});
