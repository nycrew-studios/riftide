import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FINISHER_CUE, heroClassOf, pickHitCue, pickMoveStartCue, pickProjectileCue, type CombatCue } from '../src/feedback/combatSfx';
import { AudioEngine } from '../src/feedback/audio';
import { smokeVisible } from '../src/world/fogOfWar';
import { SFX_CUE_IDS, SFX_MANIFEST } from '../src/feedback/sfxManifest';
import { EV, GADGET_KIND } from '../src/sim/types';
import { fillGadgetSound, gadgetSound } from '../src/feedback/gadgetSound';
import {
  compressorMakeupGain,
  cueMix,
  distanceGain,
  DUCK_GAIN,
  LIMITER,
  MAX_HEAR_DIST_M,
  RETRIGGER_WINDOW_S,
  resolveMixedCue,
  priorityCue,
} from '../src/feedback/sfxMix';

describe('SPEC-0026 AC-2 gadget sounds', () => {
  const zone = { id: 3, owner: 4, team: 2, kind: GADGET_KIND.FLARE,
    x: -8, z: 6, radius: 4, ticksLeft: 299, durationTicks: 300 };
  const event = { type: EV.GADGET, actor: 4, value: zone.kind, value2: 3, x: zone.x, z: zone.z };
  it('hears rival smoke at its centre only if its near edge is visible and no wall divides the zone', () => {
    const smoke = { ...zone, kind: GADGET_KIND.SMOKE };
    const viewer = { x: 0, y: 0, z: 0 };
    let wall = false, otherCloud = false;
    const sim = {
      lineClear: (_x: number, _y: number, _z: number, x: number, y: number, z: number) =>
        !wall && x === zone.x && z === zone.z && y === 1.25,
      sightClearWithGadgets: (_x: number, _y: number, _z: number, x: number, _h: number, z: number, r = 0) =>
        !otherCloud && Math.hypot(x - zone.x, z - zone.z) > zone.radius + r && Math.hypot(x, z) > 5.8,
    };
    const listen = (range: number) => gadgetSound({ ...event, value: smoke.kind }, [smoke], 1,
      (x, z, radius, kind) => kind === GADGET_KIND.SMOKE && smokeVisible(sim, viewer, x, z, radius, range));
    expect(listen(6)).toEqual({ cue: 'gadget_smoke', x: -8, z: 6 });
    expect(listen(5)).toBeUndefined();
    wall = true;
    expect(listen(6)).toBeUndefined();
    wall = false;
    otherCloud = true;
    expect(listen(6)).toBeUndefined();
    expect(smokeVisible({ lineClear: () => true }, viewer, 0, 0, zone.radius, 6)).toBe(true);
  });
  it('uses the visible zone and never needs a hidden thrower position', () => {
    const cue = gadgetSound(event, [zone], 1, (x, z, radius) => x === -8 && z === 6 && radius === 4);
    expect(cue).toEqual({ cue: 'gadget_flare', x: -8, z: 6 });
    expect(gadgetSound(event, [zone], 1, () => false)).toBeUndefined();
    expect(gadgetSound(event, [{ ...zone, x: 0, z: 0 }], 2, () => false))
      .toEqual({ cue: 'gadget_flare', x: 0, z: 0 });
  });
  it('accepts friendly smoke and rejects non-zone events, missing, expired and reused slots', () => {
    const smoke = GADGET_KIND.SMOKE;
    expect(gadgetSound({ ...event, value: smoke }, [{ ...zone, kind: smoke }], 2, () => false)?.cue)
      .toBe('gadget_smoke');
    expect(gadgetSound({ ...event, value: 3 }, [{ ...zone, kind: 3 }], 2, () => true)).toBeUndefined();
    expect(gadgetSound(event, [], 2, () => true)).toBeUndefined();
    for (const change of [{ id: 1 }, { owner: 3 }, { ticksLeft: 0 }, { x: 7 }, { kind: smoke }]) {
      expect(gadgetSound(event, [{ ...zone, ...change }], 2, () => true)).toBeUndefined();
    }
  });
  it('renders a bright transient and longer hiss without displacing priority rescue sounds', () => {
    const tails = (['gadget_flare', 'gadget_smoke'] as const).map(cue => {
      expect(resolveMixedCue(cue)).toBe(cue);
      expect(priorityCue(cue)).toBe(false);
      const samples = new Float32Array(31200);
      fillGadgetSound(samples, 48000, cue);
      expect(samples.some(s => Math.abs(s) > 0.1)).toBe(true);
      expect(samples.every(s => Math.abs(s) < 1)).toBe(true);
      expect(Math.abs(samples.at(-1)!)).toBe(0);
      return samples.subarray(14400).reduce((power, sample) => power + sample ** 2, 0);
    });
    expect(tails[1]).toBeGreaterThan(4 * tails[0]);
  });
});

const REPO_ROOT = path.resolve(__dirname, '../..');
const WEB_ROOT = path.resolve(__dirname, '..');

interface CommandDef {
  moves?: string[];
  upgrades?: string[];
}
interface KindDef {
  base?: string;
  class?: { moves?: string[]; skills?: string[]; skill_cancels?: string[] };
  commands?: Record<string, CommandDef>;
}

const actors = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'poses', 'actors.json'), 'utf8')) as {
  kinds: Record<string, KindDef>;
};

const HERO_KINDS = ['player', 'z_archer', 'wizard'] as const;
type HeroKind = (typeof HERO_KINDS)[number];

/** A kind's command table: its own commands over its base's (actors.json `base`). */
function commandsOf(kind: string): Record<string, CommandDef> {
  const def = actors.kinds[kind];
  const inherited = def.base ? commandsOf(def.base) : {};
  return { ...inherited, ...(def.commands ?? {}) };
}

/** Every move name a kind can start: command moves + upgrades, class moves and bar skills. */
function movesOf(kind: string): string[] {
  const out = new Set<string>();
  for (const cmd of Object.values(commandsOf(kind))) {
    for (const m of cmd.moves ?? []) out.add(m);
    for (const m of cmd.upgrades ?? []) out.add(m);
  }
  const cls = actors.kinds[kind].class;
  for (const m of [...(cls?.moves ?? []), ...(cls?.skills ?? []), ...(cls?.skill_cancels ?? [])]) out.add(m);
  return [...out].sort();
}

function commandMove(kind: string, command: string): string {
  const move = commandsOf(kind)[command]?.moves?.[0];
  expect(move, `${kind} has no move for ${command}`).toBeTruthy();
  return move as string;
}

function start(kind: string, move: string, team = 1): CombatCue {
  const cue = pickMoveStartCue(kind, team, move, false);
  expect(cue, `${kind}/${move} returned no cue`).not.toBeNull();
  return cue as CombatCue;
}

/** Identity of what the player hears: cue id + deliberate re-pitch. */
function voiceOf(c: CombatCue): string {
  return `${c.cue}@${(c.pitch ?? 1).toFixed(3)}`;
}

const SILENT_MOVE = /block|jump|parry|_guard$/;

const EXPECTED: Record<HeroKind, { lights: string[]; heavy: string; dash: string; q: string; e: string; r: string }> = {
  player: {
    lights: ['sword_swing_1', 'sword_swing_2', 'sword_swing_3'],
    heavy: 'sword_heavy',
    dash: 'knight_dash',
    q: 'knight_leap_slam',
    e: 'knight_judgement',
    r: 'knight_whirlwind',
  },
  z_archer: {
    lights: ['bow_shot_1', 'bow_shot_2', 'bow_shot_3'],
    heavy: 'bow_power_shot',
    dash: 'ranger_dash',
    q: 'ranger_pierce_shot',
    e: 'ranger_wind_leap',
    r: 'ranger_barrage',
  },
  wizard: {
    lights: ['cast_1', 'cast_2', 'cast_3'],
    heavy: 'mage_arcane_lance',
    dash: 'mage_dash',
    q: 'mage_starfall',
    e: 'mage_astral_step',
    r: 'mage_sanctuary_nova',
  },
};

/** The LIGHT command's moves in chain order (light_1.., zz_bow_1.., staff_1..z_staff_6). */
function lightChain(kind: string): string[] {
  const step = (m: string): number => Number.parseInt(/(\d+)$/.exec(m)?.[1] ?? '0', 10);
  return [...(commandsOf(kind).LIGHT?.moves ?? [])].sort((a, b) => step(a) - step(b));
}

describe('SPEC-0021 AC-60 projectile sounds', () => {
  it('keeps every light-chain pitch and plays only the release', () => {
    for (const kind of ['z_archer', 'wizard']) {
      const moves = lightChain(kind);
      expect(moves).toHaveLength(kind === 'z_archer' ? 5 : 6);
      for (const move of moves) {
        expect(pickProjectileCue(kind, move, 'draw'), move).toBeNull();
        expect(pickProjectileCue(kind, move, 'release'), move).toEqual(start(kind, move));
      }
    }
  });

  it.each([
    ['z_archer', 'zz_bow_pierce', 0.100],
    ['z_archer', 'zz_bow_heavy', 0.215],
    ['wizard', 'staff_heavy', 0.150],
  ] as const)('separates the draw from the first transient for %s/%s', (kind, move, split) => {
    const original = start(kind, move);
    expect(pickProjectileCue(kind, move, 'draw')).toEqual({ ...original, sampleEndS: split });
    expect(pickProjectileCue(kind, move, 'release')).toEqual({ ...original, sampleStartS: split });
  });

  it('leaves ground casts, mobility, other classes and non-chain moves on their original path', () => {
    for (const [kind, move] of [
      ['z_archer', 'zz_bow_barrage'], ['z_archer', 'zz_bow_leap'], ['z_archer', 'zz_bow_6'],
      ['wizard', 'wz_meteor'], ['wizard', 'zzz_wz_step'], ['wizard', 'staff_4'], ['wizard', 'z_staff_3'],
      ['player', 'light_1'], ['grunt', 'zz_bow_pierce'], ['wizard', 'zz_bow_1'], ['z_archer', 'staff_heavy'],
    ]) {
      expect(pickProjectileCue(kind, move, 'draw'), move).toBeNull();
      expect(pickProjectileCue(kind, move, 'release'), move).toBeNull();
    }
  });

  function audioFrame() {
    const audio = new AudioEngine();
    const starts: number[][] = [];
    const ramps: number[][] = [];
    const ctx = {
      currentTime: 1,
      createBufferSource: () => ({
        playbackRate: { value: 1 }, connect() {}, stop() {}, start: (...args: number[]) => starts.push(args),
      }),
      createGain: () => ({
        connect() {},
        gain: {
          value: 1, setValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {},
          linearRampToValueAtTime: (...args: number[]) => ramps.push(args),
        },
      }),
    };
    return { audio, ctx, starts, ramps };
  }

  it('SPEC-0026 AC-2: a routine swing cannot suppress or replace a confirmed finisher', () => {
    const { audio, ctx, starts, ramps } = audioFrame();
    const key = FINISHER_CUE.cue;
    Object.assign(audio, { ctx, combatBus: ctx.createGain(), priorityBus: {}, buffers: new Map([[resolveMixedCue(key), {}]]) });
    expect(priorityCue(key)).toBe(false);
    expect(audio.playWorld(key, 0, 0, { volume: 1 })).toBe(true);
    ctx.currentTime += 0.01;
    expect(audio.playWorld(key, 0, 0, FINISHER_CUE)).toBe(true);
    expect(ramps).toEqual([[DUCK_GAIN, 1.05]]);
    ctx.currentTime += 0.01;
    expect(audio.playWorld(key, 0, 0, { volume: 1 })).toBe(false);
    expect(starts).toHaveLength(2);
  });

  it('cuts the draw before the shot and allows the release in the same audio frame during catch-up', () => {
    const { audio, ctx, starts, ramps } = audioFrame();
    const draw = pickProjectileCue('z_archer', 'zz_bow_pierce', 'draw')!;
    const shot = pickProjectileCue('z_archer', 'zz_bow_pierce', 'release')!;
    Object.assign(audio, { ctx, combatBus: {}, priorityBus: {}, buffers: new Map([[draw.cue, {}]]) });
    const play = (part: CombatCue) => audio.playWorld(part.cue, 0, 0, { ...part, pitch: 0.5, pitchJitter: 0 });
    expect(play(draw)).toBe(true);
    expect(starts).toEqual([[1, 0, 0.1]]);
    expect(ramps).toEqual([[0, 1.2]]);
    expect(play(shot)).toBe(true);
    expect(starts[1]).toEqual([1, 0.1]);
    expect(ramps[1][1]).toBeCloseTo(1.004);
    expect(play(shot)).toBe(false); // existing same-cue guard
    ctx.currentTime = 2;
    expect(audio.playWorld(shot.cue, 80, 0, shot)).toBe(false);
    audio.setMuted(true);
    expect(play(shot)).toBe(false);
    expect(starts).toHaveLength(2);
  });
});

describe('Combat SFX cue selection', () => {
  it('recognises the three hero classes by actor kind', () => {
    expect(heroClassOf('player')).toBe('knight');
    expect(heroClassOf('z_archer')).toBe('ranger');
    expect(heroClassOf('wizard')).toBe('mage');
    expect(heroClassOf('grunt')).toBeNull();
  });

  it('returns an existing manifest cue for every real move of every hero class', () => {
    for (const kind of HERO_KINDS) {
      const moves = movesOf(kind);
      expect(moves.length, `${kind} move list`).toBeGreaterThanOrEqual(12);
      for (const move of moves) {
        const cue = pickMoveStartCue(kind, 1, move, false);
        if (cue === null) {
          expect(move, `${kind}/${move} is silent but is not a block/jump move`).toMatch(SILENT_MOVE);
          continue;
        }
        expect(Object.keys(SFX_MANIFEST), `${kind}/${move} -> ${cue.cue}`).toContain(cue.cue);
        const file = path.join(WEB_ROOT, 'public', SFX_MANIFEST[cue.cue]);
        expect(fs.existsSync(file), `${kind}/${move} -> missing ${file}`).toBe(true);
        expect(cue.volume).toBeGreaterThan(0);
        expect(cue.volume).toBeLessThanOrEqual(1.5);
        expect(cue.pitch ?? 1).toBeGreaterThanOrEqual(0.5);
        expect(cue.pitch ?? 1).toBeLessThanOrEqual(2);
      }
    }
  });

  it('gives the three light-chain steps of each class three different cues', () => {
    for (const kind of HERO_KINDS) {
      const chain = lightChain(kind);
      expect(chain.length, `${kind} light chain`).toBeGreaterThanOrEqual(3);
      const cues = chain.slice(0, 3).map((m) => start(kind, m).cue);
      expect(cues, `${kind} ${chain.slice(0, 3).join(',')}`).toEqual(EXPECTED[kind].lights);
      expect(new Set(cues).size).toBe(3);
    }
  });

  it('never repeats the same voice on consecutive steps of a full light chain (including the loop)', () => {
    for (const kind of HERO_KINDS) {
      const chain = lightChain(kind);
      const voices = chain.map((m) => voiceOf(start(kind, m)));
      expect(new Set(voices).size, `${kind} chain voices ${voices.join(' ')}`).toBe(chain.length);
      for (const m of chain) {
        expect(EXPECTED[kind].lights, `${kind}/${m}`).toContain(start(kind, m).cue);
      }
    }
    // The mage's grounded chain loops from z_staff_4 back to staff_1.
    expect(voiceOf(start('wizard', 'z_staff_4'))).not.toBe(voiceOf(start('wizard', 'staff_1')));
  });

  it('maps heavy, dash and Q / E / R of each class to distinct dedicated cues', () => {
    for (const kind of HERO_KINDS) {
      const want = EXPECTED[kind];
      const got = {
        heavy: start(kind, commandMove(kind, 'GUARD')).cue,
        dash: start(kind, commandMove(kind, 'DODGE_LEFT')).cue,
        q: start(kind, commandMove(kind, 'SKILL_Q')).cue,
        e: start(kind, commandMove(kind, 'SKILL_E')).cue,
        r: start(kind, commandMove(kind, 'SKILL_R')).cue,
      };
      expect(got, kind).toEqual({ heavy: want.heavy, dash: want.dash, q: want.q, e: want.e, r: want.r });
      const all = [...want.lights, ...Object.values(got)];
      expect(new Set(all).size, `${kind} cues ${all.join(',')}`).toBe(all.length);
      // Roll shares the class dash cue.
      expect(start(kind, commandMove(kind, 'ROLL_LEFT')).cue).toBe(want.dash);
    }
  });

  it('keeps the three classes on separate cue sets', () => {
    const sets = HERO_KINDS.map((kind) => {
      const w = EXPECTED[kind];
      return [...w.lights, w.heavy, w.dash, w.q, w.e, w.r];
    });
    const all = sets.flat();
    expect(new Set(all).size).toBe(all.length);
  });

  it('plays class cues regardless of the active hero model pack and for rival raiders', () => {
    for (const kind of HERO_KINDS) {
      for (const move of movesOf(kind)) {
        expect(pickMoveStartCue(kind, 1, move, true), `${kind}/${move}`).toEqual(pickMoveStartCue(kind, 1, move, false));
        expect(pickMoveStartCue(kind, 2, move, false), `${kind}/${move} rival`).toEqual(pickMoveStartCue(kind, 1, move, false));
      }
    }
  });

  it('gives enemies darker swings than the hero for a generic light swing', () => {
    const hero = start('player', 'light_1').cue;
    expect(start('grunt', 'light_1', 0).cue).not.toBe(hero);
    expect(start('grunt', 'grunt_slash', 0).cue).toBe('enemy_swing_light');
    expect(start('grunt', 'grunt_overhead', 0).cue).toBe('enemy_swing_heavy');
    expect(start('bellwarden', 'bell_cleave', 0).cue).toBe('enemy_swing_heavy');
    expect(start('lamplighter', 'flare_cast', 0).cue).toBe('firebolt_cast');
    // `marrow_fall` contains "arrow" but is a boss slam, not a bow shot.
    expect(start('bellwarden', 'marrow_fall', 0).cue).toBe('enemy_swing_heavy');

    const heroCues = new Set(HERO_KINDS.flatMap((k) => movesOf(k).map((m) => pickMoveStartCue(k, 1, m)?.cue)));
    const monsterKinds = Object.keys(actors.kinds).filter((k) => !heroClassOf(k) && !actors.kinds[k].class);
    expect(monsterKinds).toContain('grunt');
    for (const kind of monsterKinds) {
      for (const move of movesOf(kind)) {
        const cue = pickMoveStartCue(kind, 0, move);
        if (cue === null) continue;
        expect(Object.keys(SFX_MANIFEST), `${kind}/${move}`).toContain(cue.cue);
        if (!/dodge|roll|cast|roar/.test(move)) {
          expect(['enemy_swing_light', 'enemy_swing_heavy'], `${kind}/${move}`).toContain(cue.cue);
          expect(heroCues.has(cue.cue), `${kind}/${move} reuses hero cue ${cue.cue}`).toBe(false);
        }
      }
    }
  });

  it('keeps boss roar, tonic, block and jump behaviour', () => {
    expect(pickMoveStartCue('bellwarden', 0, 'bell_roar')).toEqual({ cue: 'boss_roar', volume: 1, priority: true });
    expect(start('player', 'drink_tonic').cue).toBe('potion_drink');
    expect(start('wizard', 'drink_tonic').cue).toBe('potion_drink');
    for (const move of ['block', 'staff_block', 'jump', 'z_double_jump', '']) {
      expect(pickMoveStartCue('player', 1, move), move).toBeNull();
      expect(pickMoveStartCue('grunt', 0, move), move).toBeNull();
    }
  });

  it('selects hit cues by weapon, weight and victim', () => {
    expect(pickHitCue('light_1', false, true)).toEqual({ cue: 'player_hurt', volume: 0.85, priority: true });
    expect(pickHitCue('zz_bow_2', false, false).cue).toBe('arrow_hit');
    expect(pickHitCue('staff_1', false, false).cue).toBe('firebolt_boom');
    expect(pickHitCue('wz_meteor', true, false).cue).toBe('firebolt_boom');
    expect(pickHitCue('light_1', false, false, 'grunt').cue).toBe('impact_flesh');
    expect(pickHitCue('light_1', false, false, 'remnant_bulwark').cue).toBe('impact_armor');
    expect(pickHitCue('heavy', true, false, 'grunt').cue).toBe('impact_heavy');
    expect(pickHitCue('heavy', true, false).volume).toBeGreaterThan(pickHitCue('light_1', false, false).volume);
  });
});

describe('SFX runtime mix table', () => {
  it('has a sane trim / jitter for every manifest cue', () => {
    for (const id of SFX_CUE_IDS) {
      const mix = cueMix(id);
      expect(mix.gain, id).toBeGreaterThan(0.05);
      expect(mix.gain, id).toBeLessThanOrEqual(1);
      expect(mix.jitter, id).toBeGreaterThanOrEqual(0);
      expect(mix.jitter, id).toBeLessThanOrEqual(0.1);
      expect(mix.otherGain, id).toBeGreaterThan(0);
      expect(mix.otherGain, id).toBeLessThanOrEqual(1);
    }
  });

  it("mixes other actors' attack sounds clearly below the local hero's", () => {
    for (const id of ['sword_swing_1', 'bow_shot_1', 'cast_1', 'knight_dash', 'mage_starfall', 'enemy_swing_light'] as const) {
      expect(cueMix(id).otherGain, id).toBeLessThanOrEqual(0.7);
    }
    // Tonal combo cues must stay in tune.
    for (const id of ['cast_1', 'cast_2', 'cast_3', 'bow_shot_1', 'bow_shot_2', 'bow_shot_3'] as const) {
      expect(cueMix(id).jitter, id).toBeLessThanOrEqual(0.02);
    }
  });

  it('attenuates smoothly with distance down to silence', () => {
    expect(distanceGain(0)).toBe(1);
    expect(distanceGain(MAX_HEAR_DIST_M)).toBe(0);
    expect(distanceGain(MAX_HEAR_DIST_M + 5)).toBe(0);
    let prev = distanceGain(0);
    for (let d = 0.25; d <= MAX_HEAR_DIST_M; d += 0.25) {
      const g = distanceGain(d);
      expect(g, `d=${d}`).toBeLessThanOrEqual(prev);
      expect(prev - g, `step at d=${d}`).toBeLessThan(0.03);
      prev = g;
    }
    expect(distanceGain(MAX_HEAR_DIST_M - 0.25)).toBeLessThan(0.01);
    expect(distanceGain(3)).toBeGreaterThan(0.85);
  });

  it('cancels the compressor make-up gain and keeps a short retrigger window', () => {
    const makeup = compressorMakeupGain(LIMITER.thresholdDb, LIMITER.kneeDb, LIMITER.ratio);
    expect(makeup).toBeGreaterThan(1);
    expect(makeup).toBeLessThan(2);
    // No compression curve -> no make-up gain.
    expect(compressorMakeupGain(0, 0, 1)).toBeCloseTo(1, 3);
    expect(RETRIGGER_WINDOW_S).toBeGreaterThanOrEqual(0.03);
    expect(RETRIGGER_WINDOW_S).toBeLessThanOrEqual(0.06);
  });
});
