import { expect, it } from 'vitest';
import { CMD, RAID_OP, RAID_PLACE } from '../../src/sim/types';
import { Scenario } from './scenario';

it('SPEC-0034 AC-2/3/4/6: a rival kill and a sigil unlock a public cache on active tick 900', async () => {
  const s = await Scenario.create();
  const h = s.hero;
  const cache = () => s.sim.reliquary(h)!;
  expect(cache()).toMatchObject({ bossDefeated: 0, done: 0, hasKey: 0, durationTicks: 900 });
  const { x, z, place } = cache();
  const rival = s.spawn('player', { team: 2, at: [0, 29] });
  // Isolate the two participants from roaming enemies without bypassing the boss kill.
  const boss = s.sim.getActors().find(a => a.kind === 'bellwarden')!;
  for (const a of s.sim.getActors()) {
    if (a.id !== h && a.id !== rival && a.id !== boss.id) s.place(a.id, 29, -28);
  }
  s.place(h, x, z).act(h, RAID_OP.INTERACT, { index: place }).step();
  expect(cache().channeller).toBe(-1);
  s.place(boss.id, 0, 27.6).setHp(boss.id, 1);
  s.hold(rival, { aim: 0 }).press(rival, CMD.LIGHT);
  s.stepUntil(() => !!cache().bossDefeated, 90, 'rival boss kill');
  s.act(h, RAID_OP.INTERACT, { index: place }).step();
  expect(cache().channeller).toBe(-1);
  const source = { place: RAID_PLACE.CHEST, index: 1 };
  s.place(h, -31, 0).act(h, RAID_OP.OPEN, source);
  const key = () => s.sim.getChestInfo(h, source.index).slots.find(item => item.revealed && item.kind === 'key');
  s.stepUntil(() => !!key(), 600, 'sigil revealed');
  s.act(h, RAID_OP.TAKE, { ...source, slot: key()!.slot }).step();
  expect(cache().hasKey).toBe(1);
  s.place(h, x, z).act(h, RAID_OP.INTERACT, { index: place }).step();
  expect(cache()).toMatchObject({ channeller: h, markerTicks: 600, progressTicks: 1 });
  expect(s.sim.reliquary(rival)).toMatchObject({ hasKey: 0, markerTicks: 600 });
  s.step(898);
  expect(cache()).toMatchObject({ done: 0, progressTicks: 899, markerTicks: 0 });
  s.step();
  expect(cache()).toMatchObject({ done: 1, hasKey: 0, markerTicks: 600 });
  s.place(rival, x, z).act(rival, RAID_OP.OPEN, { place: RAID_PLACE.CHEST, index: cache().chest }).step();
  expect(s.sim.getChestInfo(rival, cache().chest).opened).toBe(true);
});

it('SPEC-0034 AC-10: ordinary maps do not inherit a cache', async () => {
  const s = await Scenario.create({ map: 'sunken_vault' });
  expect(s.sim.reliquary(s.hero)).toBeNull();
});
