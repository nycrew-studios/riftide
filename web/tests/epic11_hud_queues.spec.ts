import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RARITY_TIERS, MACRO_RAID_LIMITS } from '../src/shared/phase1Contract';
import { resolveGearRarityTier, getRarityTierCueStyle } from '../src/actors/gearTierCue';
import {
  compassMarkerText,
  computeCompassMarkers,
  evaluateEscalationThreshold,
  resolveSeamPhase,
} from '../src/ui/extractionCompass';
import { computeDangerIntensity, diffRaidEvents, type KillFeedSnapshotInput } from '../src/ui/killFeed';
import { resolveCanonicalRarityId, tileLives } from '../src/ui/itemSlot';
import { checkSafePocketItem, summarizeContainerForQuickScan } from '../src/ui/loot/lootPanels';
import {
  createDefaultSettings,
  mergeSettings,
  readOnboardingDismissed,
} from '../src/meta/settingsStore';
import { getMapPolicy, getMapTitle, normalizeMapId } from '../src/world/mapSwitcher';
import { SEAM_STATE, type ItemSlotInfo, type PlayerRosterEntry, type SeamInfo } from '../src/sim/types';

const REPO_ROOT = path.resolve(__dirname, '../..');

describe('Epic 11: Queues & Open Gear Entry Config (poses/net.json)', () => {
  it('defines Solos (12p), Trios (4-5x3, fill), 12-15m timer, Open Gear Entry & Frontier-only bot fill', () => {
    const netJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'poses/net.json'), 'utf8'));
    const lobby = netJson.lobby;
    expect(lobby.queues.macro_solos).toMatchObject({
      squad_size: 1,
      min_squads: MACRO_RAID_LIMITS.SOLOS_PLAYERS,
      squads: MACRO_RAID_LIMITS.SOLOS_PLAYERS,
      open_gear_entry: true,
      fill_squad: false,
    });
    expect(lobby.queues.macro_solos.raid_duration_s).toBeGreaterThanOrEqual(MACRO_RAID_LIMITS.MIN_DURATION_S);
    expect(lobby.queues.macro_solos.raid_duration_s).toBeLessThanOrEqual(MACRO_RAID_LIMITS.MAX_DURATION_S);

    expect(lobby.queues.macro_trios).toMatchObject({
      squad_size: MACRO_RAID_LIMITS.TRIOS_SQUAD_SIZE,
      min_squads: MACRO_RAID_LIMITS.TRIOS_MIN_SQUADS,
      squads: MACRO_RAID_LIMITS.TRIOS_MAX_SQUADS,
      open_gear_entry: true,
      fill_squad: true,
    });
    expect(lobby.queues.macro_trios.raid_duration_s).toBeGreaterThanOrEqual(MACRO_RAID_LIMITS.MIN_DURATION_S);
    expect(lobby.queues.macro_trios.raid_duration_s).toBeLessThanOrEqual(MACRO_RAID_LIMITS.MAX_DURATION_S);

    expect(lobby.level_policies.rupture_valley_solos).toMatchObject({
      tier: 'frontier',
      allow_bot_fill: true,
      verified_raider_required: false,
      open_gear_entry: true,
    });
    expect(lobby.level_policies.obsidian_citadel_trios).toMatchObject({
      tier: 'high_risk',
      allow_bot_fill: false,
      verified_raider_required: true,
      open_gear_entry: true,
    });
    expect(netJson.public_levels).toEqual(
      expect.arrayContaining([
        'rupture_valley',
        'rupture_valley_solos',
        'rupture_valley_trios',
        'obsidian_citadel',
        'obsidian_citadel_solos',
        'obsidian_citadel_trios',
      ])
    );
  });

  for (const floor of ['sunken_bazaar', 'frostfall_crossing', 'ironworks']) {
    it(`SPEC-0020 AC-4: routes both queues to ${floor}`, () => {
      const config = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'poses/net.json'), 'utf8'));
      for (const mode of ['solos', 'trios']) {
        const key = floor + '_' + mode;
        expect(normalizeMapId(key)).toBe(floor);
        expect(config.public_levels).toContain(key);
        expect(config.levels[key]).toBe('web/public/maps/' + floor + '.arena.json');
        expect(config.lobby.level_policies[key]).toMatchObject({
          floor, queue: 'macro_' + mode, tier: 'frontier', allow_bot_fill: true,
          verified_raider_required: false, open_gear_entry: true,
        });
      }
    });
  }

  it('exposes Frontier and High-Risk policies in mapSwitcher', () => {
    expect(normalizeMapId('rupture_valley')).toBe('rupture_valley');
    expect(normalizeMapId('obsidian_citadel')).toBe('obsidian_citadel');
    expect(getMapTitle('rupture_valley')).toContain('RUPTURE VALLEY');
    expect(getMapTitle('obsidian_citadel')).toContain('OBSIDIAN CITADEL');
    expect(getMapPolicy('rupture_valley')).toMatchObject({
      tier: 'frontier',
      verifiedRaiderRequired: false,
      allowBotFill: true,
      openGearEntry: true,
    });
    expect(getMapPolicy('obsidian_citadel')).toMatchObject({
      tier: 'high_risk',
      verifiedRaiderRequired: true,
      allowBotFill: false,
      openGearEntry: true,
    });
  });
});

describe('Epic 11: Visual Gear-Tier Cues, Compass, Kill Feed & Safe Pocket', () => {
  it('maps items and enemies onto canonical 5-tier RARITY_TIERS colors', () => {
    expect(resolveGearRarityTier({ itemId: 'charter_sword' })).toBe(1);
    expect(resolveGearRarityTier({ itemId: 'fieldwork_shortbow' })).toBe(2);
    expect(resolveGearRarityTier({ itemId: 'foundry_blade' })).toBe(3);
    expect(resolveGearRarityTier({ itemId: 'belfry_staff' })).toBe(4);
    expect(resolveGearRarityTier({ itemId: 'deepwarden_longsword' })).toBe(5);
    expect(resolveGearRarityTier({ wornTiers: [1, 4, 2] })).toBe(4);
    expect(resolveGearRarityTier({ actorKind: 'bellwarden' })).toBe(5);

    const mythicStyle = getRarityTierCueStyle(5);
    expect(mythicStyle.colorHex).toBe(RARITY_TIERS[5].colorHex);
    expect(mythicStyle.label).toBe('Mythic');
  });

  it('computes off-screen Extraction Rift compass angles, corner avoidance & escalation alerts', () => {
    const seams: SeamInfo[] = [
      { index: 0, x: 0, z: -80, state: SEAM_STATE.OPEN, channelProgress: 1, openTicksLeft: 1200, channeler: -1 },
      { index: 1, x: 90, z: 0, state: SEAM_STATE.CHANNELING, channelProgress: 0.5, openTicksLeft: 0, channeler: 1 },
      { index: 2, x: 4, z: 3, state: SEAM_STATE.DORMANT, channelProgress: 0, openTicksLeft: 0, channeler: -1 },
    ];
    const markers = computeCompassMarkers({ x: 0, z: 0 }, seams, ['North', 'East', 'Near']);
    expect(markers).toHaveLength(3);
    expect(markers[0].distanceM).toBe(80);
    expect(Math.abs(markers[0].angleRad)).toBeLessThan(0.05); // North -> 0 rad
    expect(markers[0].edgeYFrac).toBeLessThan(0.25);
    expect(markers[0].phase).toBe('closing'); // 20s left <= 30s
    expect(markers[1].angleRad).toBeCloseTo(Math.PI / 2, 2); // East
    expect(markers[1].phase).toBe('channeling');
    expect(markers[2].hidden).toBe(true); // < 12m hides edge pip
    expect(resolveSeamPhase({ ...seams[0], openTicksLeft: 3000 }).phase).toBe('open');

    const triggered = new Set<number>();
    expect(evaluateEscalationThreshold(305, triggered, 720)).toBeNull();
    expect(evaluateEscalationThreshold(300, triggered, 720)?.thresholdSec).toBe(300);
    expect(evaluateEscalationThreshold(290, triggered, 720)).toBeNull();
    expect(evaluateEscalationThreshold(119, triggered, 720)?.thresholdSec).toBe(120);
    expect(evaluateEscalationThreshold(59, triggered, 720)?.severity).toBe('crit');
    expect(evaluateEscalationThreshold(25, triggered, 720)?.thresholdSec).toBe(30);

    const shortTriggered = new Set<number>();
    expect(evaluateEscalationThreshold(179, shortTriggered, 180)).toBeNull();
    expect(evaluateEscalationThreshold(119, shortTriggered, 180)?.thresholdSec).toBe(120);
  });

  it('SPEC-0021 AC-16: the compass follows the raid unlock and each rift stage', () => {
    const seam: SeamInfo = {
      index: 0, x: 20, z: 0, state: SEAM_STATE.DORMANT, channelProgress: 0, openTicksLeft: 0, channeler: -1, twoStage: true,
    };
    const marker = (tick: number, patch: Partial<SeamInfo> = {}) =>
      computeCompassMarkers({ x: 0, z: 0 }, [{ ...seam, ...patch }], undefined, 12, {
        raidStatus: { tick, firstTearTick: 7200 }, channelTicks: 240,
      })[0];
    expect(compassMarkerText(marker(7139))).toContain('LOCKED 2s');
    expect(compassMarkerText(marker(7199))).toContain('LOCKED 1s');
    expect(compassMarkerText(marker(7200))).toContain('READY');
    expect(compassMarkerText(marker(7201, { state: SEAM_STATE.CHARGING, chargeTicksLeft: 2100 }))).toContain('CHARGING 35s');
    expect(compassMarkerText(marker(9301, { state: SEAM_STATE.OPEN, openTicksLeft: 2400 }))).toContain('OPEN 40s');
    const channel = { state: SEAM_STATE.CHANNELING, channelProgress: 0.5, channeler: 1 };
    expect(compassMarkerText(marker(9421, channel))).toContain('EXTRACTING 2s');
    expect(compassMarkerText(marker(9421, { ...channel, twoStage: false }))).toContain('TEARING 2s');
    expect(marker(9541, { state: SEAM_STATE.SHUT }).hidden).toBe(true);
  });

  it('SPEC-0021 AC-16: delayed alerts use the current raid clock and the correct extraction action', () => {
    const triggered = new Set<number>();
    const late = evaluateEscalationThreshold(16.2, triggered, 720, true);
    expect(late?.title).toBe('17 SECONDS REMAINING');
    expect(late?.detail).toContain('tap Extract and stand still');
    expect(evaluateEscalationThreshold(16, triggered, 720, true)).toBeNull();
    expect(evaluateEscalationThreshold(30, new Set(), 180, false)?.detail).toContain('Step inside');
  });

  it('diffs kill-feed events cleanly and scales low-HP vignette intensity', () => {
    const basePlayer: PlayerRosterEntry = {
      actorId: 2,
      playerSlot: 1,
      name: 'Vance',
      team: 2,
      isBot: true,
      botLevel: 'normal',
      kind: 'wizard',
      weaponId: 'charter_staff',
      hp: 800,
      maxHp: 800,
      alive: true,
      downed: false,
      extracted: false,
      botGoal: 'roam',
      x: 10,
      z: 10,
    };
    const prev: KillFeedSnapshotInput = {
      phase: 'playing',
      elapsedSec: 10,
      kills: 0,
      bossAlive: true,
      players: [basePlayer],
      seams: [{ index: 0, x: 0, z: 0, state: SEAM_STATE.DORMANT, channelProgress: 0, openTicksLeft: 0, channeler: -1 }],
    };
    const curr: KillFeedSnapshotInput = {
      phase: 'playing',
      elapsedSec: 12,
      kills: 1,
      bossAlive: false,
      players: [{ ...basePlayer, hp: 0, alive: false }],
      seams: [{ index: 0, x: 0, z: 0, state: SEAM_STATE.OPEN, channelProgress: 1, openTicksLeft: 1800, channeler: -1 }],
    };
    const events = diffRaidEvents(prev, curr);
    expect(events.some((e) => e.kind === 'boss')).toBe(true);
    expect(events.some((e) => e.kind === 'kill' && e.text.includes('Vance'))).toBe(true);
    expect(events.some((e) => e.kind === 'rift' && e.text.includes('OPEN'))).toBe(true);

    expect(computeDangerIntensity({ hp: 900, maxHp: 1000, downed: false, bleedRatio: 1 })).toBe(0);
    expect(computeDangerIntensity({ hp: 150, maxHp: 1000, downed: false, bleedRatio: 1 })).toBeGreaterThan(0.4);
    expect(computeDangerIntensity({ hp: 0, maxHp: 1000, downed: true, bleedRatio: 0.2 })).toBeGreaterThan(0.8);
  });

  it('distinguishes activation, extraction and reset in the rift feed (SPEC-0021 AC-20)', () => {
    const frame = (state: number, twoStage = true): KillFeedSnapshotInput => ({
      phase: 'playing', players: [], kills: 0, bossAlive: true, elapsedSec: 14,
      seams: [{ index: 2, x: 0, z: 1, channelProgress: 0, openTicksLeft: 0, channeler: -1,
        state, twoStage, chargeTicksLeft: 720 }],
    });
    const { DORMANT, CHARGING, OPEN, CHANNELING } = SEAM_STATE;
    expect(diffRaidEvents(frame(DORMANT), frame(CHARGING))[0].text).toBe('Rift #3 Charging · 12s');
    expect(diffRaidEvents(frame(OPEN), frame(CHANNELING))[0].text).toBe('Rift #3 Extracting');
    expect(diffRaidEvents(frame(CHANNELING), frame(OPEN))[0].text).toBe('Rift #3 Extraction reset');
    expect(diffRaidEvents(frame(CHANNELING, false), frame(OPEN, false))[0].text).toContain('OPEN FOR EXTRACTION');
  });

  it('rejects Weapons and Armor from Safe Pocket, renders rarity & 3/4 durability pips, and summarizes containers', () => {
    expect(checkSafePocketItem({ kind: 'weapon', displayName: 'Foundry Blade' }).allowed).toBe(false);
    expect(checkSafePocketItem({ kind: 'armour', displayName: 'Warden Helm' }).allowed).toBe(false);
    expect(checkSafePocketItem({ kind: 'shield', displayName: 'Ward Shield' }).allowed).toBe(false);
    expect(checkSafePocketItem({ kind: 'valuable', displayName: 'Obsidian Idol' }).allowed).toBe(true);
    expect(checkSafePocketItem({ kind: 'key', displayName: 'Vault Key' }).allowed).toBe(true);
    expect(checkSafePocketItem({ kind: 'consumable', displayName: 'Smoke Vial' }).allowed).toBe(true);

    expect(resolveCanonicalRarityId('mythic', 3)).toBe(5);
    expect(resolveCanonicalRarityId('common', 4)).toBe(4);
    // Lives diamonds (SPEC-0012): 3 of 4 lives left. The markup itself is covered by itemSlot.spec.ts.
    expect(tileLives({ loc: 'x', empty: false, kind: 'armour', dur: [3, 4] })).toEqual({ left: 3, max: 4 });

    const slots: ItemSlotInfo[] = [
      { slot: 0, itemId: 1, name: 'foundry_blade', displayName: 'Foundry Blade', kind: 'weapon', wornSlot: 'weapon', tier: 3, value: 400, count: 1, revealed: true },
      { slot: 1, itemId: 2, name: 'relic', displayName: 'Relic', kind: 'valuable', wornSlot: 'none', tier: 5, value: 900, count: 1, revealed: true },
    ];
    expect(summarizeContainerForQuickScan(slots)).toMatchObject({
      totalGold: 1300,
      revealedCount: 2,
      highestRarity: 5,
      highestLabel: 'Mythic',
    });
  });

  it('persists onboardingDismissed in settingsStore (SPEC-0014: it now hides only the brief)', () => {
    const def = createDefaultSettings();
    expect(readOnboardingDismissed(def)).toBe(false);
    const updated = mergeSettings(def, { onboardingDismissed: true });
    expect(readOnboardingDismissed(updated)).toBe(true);
    expect(mergeSettings(updated, {}).onboardingDismissed).toBe(true);
  });
});
