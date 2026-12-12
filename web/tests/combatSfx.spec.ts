import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { TacticalAudio } from '../src/feedback/tacticalAudio';
import { GADGET_KIND } from '../src/sim/types';
import { heroClassOf, pickHitCue, pickMoveStartCue, type CombatCue } from '../src/feedback/combatSfx';
import { SFX_CUE_IDS, SFX_MANIFEST } from '../src/feedback/sfxManifest';
import {
  compressorMakeupGain,
  cueMix,
  distanceGain,
  LIMITER,
  MAX_HEAR_DIST_M,
  RETRIGGER_WINDOW_S,
} from '../src/feedback/sfxMix';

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

describe('SPEC-0036 gadget and control cues', () => {
  const tuning = { reviveTicks: 300, seamChannelTicks: 300 };

  it('uses the active zone, including at the origin, and ignores stims and reused slots', () => {
    const playWorld = vi.fn(() => true);
    const tactical = new TacticalAudio({ playWorld, stopTactical() {} },
      (id) => id === 2 ? { x: 4, z: 5, team: 1, ko: false } : undefined, tuning);
    const zone = { id: 4, kind: GADGET_KIND.FLARE, team: 1, owner: 2, x: 0, z: 0, radius: 3, ticksLeft: 60, durationTicks: 60 };
    const event = { actor: zone.owner, value: zone.kind, value2: zone.id };
    tactical.gadget(event, []);
    tactical.gadget({ ...event, actor: 3 }, [zone]);
    tactical.gadget({ ...event, actor: 3 }, [{ ...zone, owner: 3 }]);
    tactical.gadget({ ...event, value: 3 }, [zone]);
    expect(playWorld).not.toHaveBeenCalled();
    tactical.gadget(event, [zone]);
    tactical.gadget({ ...event, value: GADGET_KIND.SMOKE }, [{ ...zone, kind: GADGET_KIND.SMOKE, x: 7 }]);
    const options = expect.objectContaining({ priority: true, maxDistM: 28 });
    expect(playWorld).toHaveBeenNthCalledWith(1, 'deploy_flare', 0, 0, options);
    expect(playWorld).toHaveBeenNthCalledWith(2, 'deploy_smoke', 7, 0, options);
  });

  it('warns only for a visible hostile cast, relative to the listener team', () => {
    const playWorld = vi.fn(() => true);
    const rival = { team: 1, x: -3, z: 2, ko: false };
    const tactical = new TacticalAudio({ playWorld, stopTactical() {} }, (id) => id === 5 ? rival : undefined, tuning);
    for (const move of ['wz_nova', 'wz_meteor', 'zzz_sw_judgement']) {
      expect(tactical.warn(5, move, 1)).toBe(false);
      expect(tactical.warn(9, move, 2)).toBe(false);
      expect(tactical.warn(5, move, 2)).toBe(true);
    }
    expect(tactical.warn(5, 'drink_tonic', 2)).toBe(false);
    expect(tactical.warn(5, 'staff_1', 2)).toBe(false);
    expect(playWorld).toHaveBeenCalledTimes(3);
    expect(playWorld).toHaveBeenCalledWith('control_warn', -3, 2, expect.objectContaining({ priority: true }));
  });
});
