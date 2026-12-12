import { describe, expect, it } from 'vitest';
import type { PlayerRosterEntry } from '../src/sim/types';
import { allyEntries, allyNames } from '../src/ui/deployVeil';
import { squadWord } from '../src/ui/deploy/briefData';
import { nextSpectateTarget } from '../src/sim/spectate';

describe('Spectate switcher (playtest: Prev sent the camera to the map start)', () => {
  it('cycles both ways and wraps around the living squad', () => {
    expect(nextSpectateTarget(4, [4, 7, 9], 1, true)).toBe(7);
    expect(nextSpectateTarget(4, [4, 7, 9], -1, true)).toBe(9);
    expect(nextSpectateTarget(9, [4, 7, 9], 1, true)).toBe(4);
  });

  it('keeps the current target when nobody is left to switch to', () => {
    expect(nextSpectateTarget(7, [], -1, true)).toBe(7);
    expect(nextSpectateTarget(null, [], -1, true)).toBeNull();
  });

  it('starts at the first living squadmate when the current one is gone or unset', () => {
    expect(nextSpectateTarget(5, [4, 7], -1, true)).toBe(4);
    expect(nextSpectateTarget(null, [4, 7], -1, true)).toBe(4);
  });

  it('never moves a living hero into spectate', () => {
    expect(nextSpectateTarget(null, [4, 7], 1, false)).toBeNull();
  });
});

describe('#65: the team size label holds while the hero is down or spectating', () => {
  // Trio roster: the local hero (actor 1), two squadmates and one rival. The HUD passes the local actor id.
  const row = (actorId: number, team: number, name: string, alive = true) =>
    ({ actorId, playerSlot: actorId, team, name, alive, downed: false }) as PlayerRosterEntry;
  const trio = [row(1, 1, 'Hero', false), row(2, 1, 'Sera'), row(3, 1, 'Orin'), row(9, 2, 'Rival')];

  it('reads Trio when the hero is out and the hero actor is missing (the old count gave Squad of 4)', () => {
    expect(squadWord(allyNames(trio, 1, 1).length)).toBe('Trio');
  });

  it('reads Trio while the hero is alive and in the roster', () => {
    expect(squadWord(allyNames(trio.map((r) => (r.actorId === 1 ? { ...r, alive: true } : r)), 1, 1).length)).toBe('Trio');
  });

  it('counts each squadmate once, even when the roster lists one twice', () => {
    expect(allyEntries([...trio, trio[1]], 1, 1).map((p) => p.actorId)).toEqual([2, 3]);
  });

  it('never counts the rival team or the local hero', () => {
    expect(allyNames(trio, 1, 1)).toEqual(['Sera', 'Orin']);
  });
});
