import type { MapSource } from './mapTypes';

export interface ArenaReliquary {
  sigils: [{ item: 'bell_sigil_castle'; chest: number }];
  places: [{
    kind: 'reliquary';
    x: number;
    z: number;
    chest: number;
    boss_spawn: number;
    channel_ticks: number;
  }];
}

/** Resolve the roles only at export. Never store an array index in the authoring data. */
export function compileReliquary({ chests, spawns }: MapSource): ArenaReliquary | undefined {
  if (chests.length > 32) throw new Error('A raid supports at most 32 chests.');
  const sources: number[] = [];
  const caches: number[] = [];
  const bosses: number[] = [];
  chests.forEach((chest, index) => {
    if (chest.reliquaryRole === 'sigil') sources.push(index);
    else if (chest.reliquaryRole === 'cache') caches.push(index);
    else if (chest.reliquaryRole !== undefined) throw new Error('Unknown reliquary role.');
    if (chest.channelTicks !== undefined && chest.reliquaryRole !== 'cache') {
      throw new Error('Only a locked cache can have an unlock duration.');
    }
  });
  spawns.forEach((spawn, index) => {
    if (spawn.reliquaryBoss === undefined || spawn.reliquaryBoss === false) return;
    if (spawn.reliquaryBoss !== true || spawn.kind !== 'bellwarden') {
      throw new Error('The reliquary boss must be a Bellwarden.');
    }
    bosses.push(index);
  });
  if (!sources.length && !caches.length && !bosses.length) return;
  if (sources.length !== 1 || caches.length !== 1 || bosses.length !== 1) {
    throw new Error('Assign exactly one sigil chest, one separate locked cache and one reliquary boss.');
  }
  const cache = chests[caches[0]];
  const ticks = cache.channelTicks;
  if (typeof ticks !== 'number' || !Number.isInteger(ticks) || ticks < 1 || ticks > 864000) {
    throw new Error('Set the unlock duration to 1–864000 whole ticks.');
  }
  if (chests.some(c => c !== cache && c.x === cache.x && c.z === cache.z)) {
    throw new Error('Move the locked cache away from the other chest.');
  }
  return {
    sigils: [{ item: 'bell_sigil_castle', chest: sources[0] }],
    places: [{
      kind: 'reliquary',
      x: Math.round(cache.x * 1000) / 1000,
      z: Math.round(cache.z * 1000) / 1000,
      chest: caches[0],
      boss_spawn: bosses[0],
      channel_ticks: ticks,
    }],
  };
}
