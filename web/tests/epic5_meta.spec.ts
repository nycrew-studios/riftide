import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeMarketFee,
  computeRepairCost,
  computeScrapGold,
  formatSkillMod,
  parseMetaCatalog,
} from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import { HybridMetaBackend } from '../src/meta/onlineBackend';
import { computeGearStats, quoteVendorItem } from '../src/meta/rules';
import type { MetaItemInstance } from '../src/meta/types';
import type { OnlineClient, OnlineLobbyState } from '../src/sim/onlineClient';

const POSES_BUNDLE_PATH = path.resolve(__dirname, '../public/poses-bundle.json');

function createMemoryStorage(): SimpleStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

function loadCatalog() {
  const raw = fs.readFileSync(POSES_BUNDLE_PATH, 'utf8');
  return parseMetaCatalog(raw);
}

describe('Epic 5: MetaBackend, Grid Inventory, Skills, Merchants, Market & Settlement', () => {
  it('only flags worn equipment with zero durability after a raid, never a potion', () => {
    const catalog = loadCatalog();
    const { save } = new LocalMetaBackend(catalog, createMemoryStorage()).getSnapshot();
    save.worn.utility_1 = { id: 'healing_potion', count: 2, dur: [0, 0] };
    save.worn.weapon = { id: 'charter_longsword', count: 1, dur: [0, 3] };
    expect(computeGearStats(catalog, save).brokenSlots).toEqual(['weapon']);
  });

  it('parses canonical poses-bundle.json into MetaCatalog with items, merchants, contracts, stash, market, and 3 skill trees', () => {
    const cat = loadCatalog();
    expect(cat.items.size).toBeGreaterThan(80);
    expect(cat.merchants.length).toBe(4);
    expect(cat.dailyContracts.length).toBeGreaterThanOrEqual(5);
    expect(cat.weeklyContracts.length).toBeGreaterThanOrEqual(3);
    expect(cat.stash.baseSlots).toBe(240);
    expect(cat.stash.maxSlots).toBe(480);
    expect(cat.stash.upgrades.length).toBe(3);
    expect(cat.market.minLevel).toBe(1);
    expect(cat.market.requireVerifiedRaider).toBe(true);
    expect(cat.market.tradePostTiers?.map((t) => t.listingSlots)).toEqual([2, 5, 10]);
    expect(cat.market.tradePostTiers?.map((t) => t.taxBps)).toEqual([1500, 1000, 600]);
    expect(cat.skillTrees.sword.nodes.length).toBeGreaterThan(10);
    expect(cat.skillTrees.archer.nodes.length).toBeGreaterThan(10);
    expect(cat.skillTrees.wizard.nodes.length).toBeGreaterThan(10);
    // Shields must be excluded from merchant stock per Riftide no-block decision
    const garran = cat.merchantById.get('garran_flint')!;
    expect(garran.stock.includes('foundry_shield')).toBe(false);
    expect(garran.stock.includes('delvers_buckler')).toBe(false);
  });

  it('5B: handles grid move/swap, Safe Pocket Slot 0 rules, stack split/merge, quick-move, sort, Free Kit & Stash Upgrade', () => {
    const cat = loadCatalog();
    const storage = createMemoryStorage();
    const backend = new LocalMetaBackend(cat, storage);

    const s0 = backend.getSnapshot();
    expect(s0.stashCapacity).toBe(240);
    expect(s0.save.worn.weapon?.id).toBe('charter_longsword');
    // Friends & online raiders start empty (no mock players)
    expect(s0.friends).toEqual([]);
    expect(s0.onlineRaiders).toEqual([]);
    expect(backend.sendFriendRequest('real_raider').ok).toBe(true);
    expect(backend.getSnapshot().friends.map((f) => f.name)).toEqual(['real_raider']);
    expect(backend.removeFriend('real_raider').ok).toBe(true);
    expect(backend.getSnapshot().friends).toEqual([]);

    // Safe Pocket (bag:0) strictly rejects weapons & armor, while allowing consumables and valuables
    const potionIdx = s0.save.stash.findIndex((x) => x?.id === 'healing_potion');
    const shardIdx = s0.save.stash.findIndex((x) => x?.id === 'marrow_shard');
    const swordIdx = s0.save.stash.findIndex((x) => x?.id === 'arming_sword');
    expect(potionIdx).toBeGreaterThanOrEqual(0);
    expect(shardIdx).toBeGreaterThanOrEqual(0);
    expect(swordIdx).toBeGreaterThanOrEqual(0);

    const badSwordSafe = backend.moveSlot(`stash:${swordIdx}`, 'bag:0');
    expect(badSwordSafe.ok).toBe(false);

    const okPotionSafe = backend.splitOrPutSlot(`stash:${potionIdx}`, 'bag:0', 1);
    expect(okPotionSafe.ok).toBe(true);
    expect(backend.moveSlot('bag:0', `stash:${potionIdx}`).ok).toBe(true);

    const okSafe = backend.moveSlot(`stash:${shardIdx}`, 'bag:0');
    expect(okSafe.ok).toBe(true);
    expect(backend.getSnapshot().save.bag[0]?.id).toBe('marrow_shard');

    // Stack split & merge
    const splitRes = backend.splitOrPutSlot(`stash:${potionIdx}`, 'bag:2', 2);
    expect(splitRes.ok).toBe(true);
    expect(backend.getSnapshot().save.bag[2]?.count).toBe(2);
    expect(backend.getSnapshot().save.stash[potionIdx]?.count).toBe(3);

    const mergeRes = backend.moveSlot('bag:2', `stash:${potionIdx}`);
    expect(mergeRes.ok).toBe(true);
    expect(backend.getSnapshot().save.stash[potionIdx]?.count).toBe(5);

    // Quick-move unequip weapon -> Free Kit restores starter weapon
    const uneqRes = backend.quickMove('worn:weapon');
    expect(uneqRes.ok).toBe(true);
    expect(backend.getSnapshot().save.worn.weapon).toBeNull();
    const fkRes = backend.takeFreeKit();
    expect(fkRes.ok).toBe(true);
    expect(backend.getSnapshot().save.worn.weapon?.id).toBe('charter_longsword');

    // Sort bag preserves Safe Pocket slot 0
    backend.moveSlot(`stash:${potionIdx}`, 'bag:5');
    backend.sortContainer('bag');
    expect(backend.getSnapshot().save.bag[0]?.id).toBe('marrow_shard');

    // Stash upgrade consumes 2000g + 3x marrow_shard and adds 60 slots (240 -> 300)
    // Put shard back into stash via quickMove (stash:shardIdx was taken by unequipped weapon)
    expect(backend.quickMove('bag:0').ok).toBe(true);
    const needGoldFail = backend.upgradeStash();
    expect(needGoldFail.ok).toBe(false);

    // Give enough gold by selling valuables & testing persistence round-trip
    for (let i = 0; i < 6; i++) {
      backend.settleRaid({
        outcome: 'extracted',
        mapId: 'sunken_vault',
        classId: 'player',
        elapsedSec: 120,
        kills: 6,
        playerKills: 1,
        damageDealt: 1800,
        seamsTorn: 1,
        wornAfter: {},
        bagAfter: [{ id: 'bell_relic', count: 2, fir: true }],
        haulValue: 1000,
      });
    }
    // Sell bell relics to Hob Tallow to exceed 2000g
    const snapBeforeSell = backend.getSnapshot();
    snapBeforeSell.save.stash.forEach((it, idx) => {
      if (it?.id === 'bell_relic') backend.sellToMerchant('hob_tallow', `stash:${idx}`);
    });
    expect(backend.getSnapshot().save.gold).toBeGreaterThanOrEqual(2000);
    const upRes = backend.upgradeStash();
    expect(upRes.ok).toBe(true);
    expect(backend.getSnapshot().stashCapacity).toBe(300);

    // Reload from storage verifies persistence
    const reloaded = new LocalMetaBackend(cat, storage);
    expect(reloaded.getSnapshot().stashCapacity).toBe(300);
  });

  it('5C: enforces skill tree row/parent gates, learns/unlearns nodes, formats mod phrases, and binds Q/E/R bar', () => {
    const cat = loadCatalog();
    const backend = new LocalMetaBackend(cat, createMemoryStorage());

    const swTree = cat.skillTrees.sword;
    const row0 = swTree.nodes.find((n) => n.row === 0 && n.type === 'active')!;
    const upgradeOfRow0 = swTree.nodes.find((n) => n.type === 'upgrade' && n.parent === row0.id)!;
    const ultimate = swTree.nodes.find((n) => n.type === 'ultimate')!;

    // Ultimate is locked until 10 points spent in tree
    expect(backend.learnSkill(ultimate.id).ok).toBe(false);

    // Learn upgrade of row0 (row0 is already learned at start)
    const learnUp = backend.learnSkill(upgradeOfRow0.id);
    expect(learnUp.ok).toBe(true);
    expect(backend.getSnapshot().save.skills).toContain(upgradeOfRow0.id);

    // Cannot unlearn parent while child upgrade is learned
    expect(backend.unlearnSkill(row0.id).ok).toBe(false);
    expect(backend.unlearnSkill(upgradeOfRow0.id).ok).toBe(true);

    // Bind active skill to E slot
    const bindRes = backend.bindSkillBar(1, row0.id);
    expect(bindRes.ok).toBe(true);
    expect(backend.getSnapshot().save.skillBar[1]).toBe(row0.id);

    // Format mod phrase cleanly
    if (upgradeOfRow0.mods.length > 0) {
      const txt = formatSkillMod(upgradeOfRow0.mods[0], cat.skillRules, swTree.counters, row0.name);
      expect(txt.length).toBeGreaterThan(4);
    }

    // Switching hero to Ranger keeps Swordmaster mannequin intact & equips Ranger Charter bow
    const swClass = backend.setClass('archer');
    expect(swClass.ok).toBe(true);
    expect(backend.getSnapshot().save.classId).toBe('archer');
    expect(backend.getSnapshot().save.worn.weapon?.id).toBe('delvers_shortbow');
    expect((backend.getSnapshot().save.worn as Record<string, unknown>).shield).toBeUndefined();
  });

  it('5D: supports Merchant Buy, Sell, Repair, Barter & Contracts Reroll/Progress/Claim', () => {
    const cat = loadCatalog();
    const backend = new LocalMetaBackend(cat, createMemoryStorage());

    // Buy healing potion from Hob Tallow
    const gold0 = backend.getSnapshot().save.gold;
    const buyRes = backend.buyFromMerchant('hob_tallow', 'healing_potion');
    expect(buyRes.ok).toBe(true);
    expect(backend.getSnapshot().save.gold).toBe(gold0 - 35);
    expect(backend.getSnapshot().save.spent.hob_tallow).toBe(35);

    // Crafting-free Death-Only Durability: repairs are retired and replaced by direct Gold scrapping
    const snap = backend.getSnapshot();
    const swordIdx = snap.save.stash.findIndex((it) => it?.id === 'arming_sword');
    expect(swordIdx).toBeGreaterThanOrEqual(0);
    const repQuote = computeRepairCost(cat, snap.save.stash[swordIdx]!);
    expect(repQuote.canRepair).toBe(false);
    expect(backend.repairWithMerchant('garran_flint', `stash:${swordIdx}`).ok).toBe(false);

    const scrapQuote = computeScrapGold(cat, snap.save, snap.save.stash[swordIdx]!);
    expect(scrapQuote.gold).toBeGreaterThan(0);
    const goldBeforeScrap = snap.save.gold;
    const scrapRes = backend.scrapItem(`stash:${swordIdx}`);
    expect(scrapRes.ok).toBe(true);
    expect(backend.getSnapshot().save.gold).toBe(goldBeforeScrap + scrapQuote.gold);
    expect(backend.getSnapshot().save.stash[swordIdx]).toBeNull();

    // Daily contract reroll works once per UTC day
    const firstDailyId = backend.getSnapshot().contracts[0].def.id;
    const rr1 = backend.rerollDailyContract(0);
    expect(rr1.ok).toBe(true);
    expect(backend.getSnapshot().contracts[0].def.id).not.toBe(firstDailyId);
    expect(backend.rerollDailyContract(1).ok).toBe(false);
  });

  it('5E: enforces Market level gate, supports Offline Sandbox unlock, Browse/Buy, List with fees, Cancel & Mailbox Claim', () => {
    const cat = loadCatalog();
    const backend = new LocalMetaBackend(cat, createMemoryStorage());

    // Level 1 cannot access market until Level 10 or sandbox unlock
    const listing0 = backend.getSnapshot().market.listings[0];
    expect(backend.buyMarketListing(listing0.id, 1).ok).toBe(false);

    backend.unlockOfflineMarketSandbox();

    // Buy cheapest listing -> arrives in mailbox -> claim adds to stash
    const potionListing = backend.getSnapshot().market.listings.find((l) => l.itemId === 'healing_potion')!;
    const buyRes = backend.buyMarketListing(potionListing.id, 2);
    expect(buyRes.ok).toBe(true);
    expect(backend.getSnapshot().market.mailbox.length).toBe(1);

    const claimRes = backend.claimMarketMailbox();
    expect(claimRes.ok).toBe(true);
    expect(backend.getSnapshot().market.mailbox.length).toBe(0);

    // List stash item with upfront listing fee & cancel back to mailbox
    const chaliceIdx = backend.getSnapshot().save.stash.findIndex((it) => it?.id === 'silver_chalice');
    expect(chaliceIdx).toBeGreaterThanOrEqual(0);
    const fee = computeMarketFee(cat, 'silver_chalice', 150, 1);
    expect(fee).toBeGreaterThanOrEqual(cat.market.minFee);

    const listRes = backend.listStashItem(`stash:${chaliceIdx}`, 150, 1);
    expect(listRes.ok).toBe(true);
    const myListing = backend.getSnapshot().market.listings.find((l) => l.isMine)!;
    expect(myListing.unitPrice).toBe(150);

    const cancelRes = backend.cancelMarketListing(myListing.id);
    expect(cancelRes.ok).toBe(true);
    expect(backend.getSnapshot().market.mailbox.length).toBe(1);
  });

  it('#81 preserves the perks and passive of a cancelled Mythic listing across restarts', () => {
    const catalog = loadCatalog();
    const storage = createMemoryStorage();
    const reload = () => new LocalMetaBackend(catalog, storage);
    const { save } = reload().getSnapshot();
    const sword: MetaItemInstance = {
      id: 'belfry_arming_sword', count: 1, fir: true, extracted: true, rarity: 5,
      perks: [3, 7, 0], mythicPassiveId: 2, livesRemaining: 2, maxLives: 4, dur: [2, 4],
    };
    save.stash[0] = sword;
    storage.setItem('riftide_meta_save_v1', JSON.stringify({ save, marketSandboxUnlocked: true }));

    const seller = reload();
    expect(seller.listStashItem('stash:0', 750, 1).ok).toBe(true);
    const listed = reload();
    const listing = listed.getSnapshot().market.listings.find(item => item.isMine)!;
    expect(listed.cancelMarketListing(listing.id).ok).toBe(true);
    const returned = reload();
    expect(returned.getSnapshot().market.mailbox[0].item).toMatchObject(sword);
    expect(returned.claimMarketMailbox().ok).toBe(true);
    const claimed = reload();
    expect(claimed.getSnapshot().save.stash.filter(item => item?.id === sword.id)).toMatchObject([sword]);
    expect(claimed.claimMarketMailbox().ok).toBe(false);
  });

  it('5F: settles Extracted & Fallen raids (XP, level-up, Safe Pocket recovery, durability wear) and persists Settings', () => {
    const cat = loadCatalog();
    const backend = new LocalMetaBackend(cat, createMemoryStorage());

    // Extracted settlement awards XP, deposits bag to stash with zero durability wear on survival
    const repOk = backend.settleRaid({
      outcome: 'extracted',
      mapId: 'citadel_grounds',
      classId: 'player',
      elapsedSec: 185,
      kills: 5,
      playerKills: 1,
      damageDealt: 1450,
      seamsTorn: 1,
      wornAfter: {
        weapon: { id: 'charter_longsword', count: 1 },
        body: { id: 'scale_hauberk', count: 1, dur: [4, 4] },
      },
      bagAfter: [{ id: 'gilded_seal', count: 1, fir: true }],
      haulValue: 250,
    });
    expect(repOk.xpEarned).toBeGreaterThan(100);
    expect(repOk.levelAfter).toBeGreaterThanOrEqual(2);
    expect(repOk.skillPointsGained).toBeGreaterThanOrEqual(1);
    expect(repOk.durabilityWorn).toBe(false);
    expect(backend.getSnapshot().save.worn.body?.dur).toEqual([4, 4]);

    // Fallen settlement recovers Safe Pocket Slot 0 item (marked extracted=false) & loses unsecured bag
    const repFail = backend.settleRaid({
      outcome: 'fallen',
      mapId: 'sunken_vault',
      classId: 'player',
      elapsedSec: 95,
      kills: 2,
      playerKills: 0,
      damageDealt: 420,
      seamsTorn: 0,
      wornAfter: {
        weapon: { id: 'charter_longsword', count: 1 },
      },
      bagAfter: [
        { id: 'bell_relic', count: 1, fir: true },
        { id: 'healing_potion', count: 2 },
      ],
      haulValue: 570,
    });
    expect(repFail.safePocketItems.map((i) => i.id)).toEqual(['bell_relic']);
    expect(repFail.safePocketItems[0]?.fir).toBe(false);
    expect(repFail.lostItems.some((i) => i.id === 'healing_potion')).toBe(true);

    // Settings update & reset
    backend.updateSettings({
      audio: { masterVolume: 40, sfxVolume: 60, muted: true },
      accessibility: { reducedMotion: true, highContrastHud: true, showDamageNumbers: false },
    });
    expect(backend.getSnapshot().settings.audio.masterVolume).toBe(40);
    expect(backend.getSnapshot().settings.accessibility.highContrastHud).toBe(true);
    backend.resetSettings();
    expect(backend.getSnapshot().settings.audio.masterVolume).toBe(85);
    expect(backend.getSnapshot().settings.audio.muted).toBe(false);
  });

  describe('5F: contract and merchant progress at settlement', () => {
    const raid = {
      outcome: 'extracted', mapId: 'sunken_vault', classId: 'player', elapsedSec: 185,
      damageDealt: 0, seamsTorn: 0, wornAfter: {}, haulValue: 0,
    } as const;

    function gruntGoals(includeGeneric = false) {
      const catalog = loadCatalog();
      // Force a fixed draw. Give three objectives the same title to catch links that depend on copy.
      const title = 'Defeat grunts';
      const daily = catalog.dailyContracts.find(c => c.id === 'grunts_6')!;
      const weekly = catalog.weeklyContracts.find(c => c.id === 'grunts_40')!;
      catalog.dailyContracts = [{ ...daily, title }];
      catalog.weeklyContracts = [{ ...weekly, title }];
      catalog.vendorTasks = { garran_flint: [{ ...catalog.vendorTasks.garran_flint[0], title }] };
      if (includeGeneric) catalog.dailyContracts.push({ ...daily, id: 'all_monsters', title: 'Defeat monsters', what: undefined, n: 20 });
      return new LocalMetaBackend(catalog, createMemoryStorage());
    }

    it('SPEC-0021 AC-21: identical titles preserve the contract cadence, merchant and objective IDs', () => {
      const report = gruntGoals().settleRaid({ ...raid, bagAfter: [], kills: 10, playerKills: 0, monsterKillsByKind: { grunt: 10 } });
      expect(report.contractUpdates).toHaveLength(3);
      expect(report.contractUpdates).toEqual(expect.arrayContaining([
        expect.objectContaining({ destination: { kind: 'contract', id: 'grunts_6', cadence: 'daily' }, target: 6, completedNow: true }),
        expect.objectContaining({ destination: { kind: 'contract', id: 'grunts_40', cadence: 'weekly' }, target: 40, completedNow: false }),
        expect.objectContaining({ destination: { kind: 'task', id: 'garran_1', vendor: 'garran_flint' }, target: 10, completedNow: true }),
      ]));
    });

    it('SPEC-0021 AC-25: only matching kills advance named goals, while generic goals count all monsters', () => {
      const backend = gruntGoals(true);
      const settle = (kills: number, monsterKillsByKind?: Record<string, number>) =>
        backend.settleRaid({ ...raid, bagAfter: [], kills, playerKills: 1, monsterKillsByKind });
      for (const result of [settle(3, { wretch: 2 }), settle(2), settle(2, { grunt: 0, wretch: 1 })]) {
        expect(result.contractUpdates.map(update => update.destination?.id)).toEqual(['all_monsters']);
      }
      settle(6, { grunt: 2, wretch: 3 });
      const { contracts, tasks } = backend.getSnapshot();
      expect(Object.fromEntries(contracts.map(c => [c.def.id, c.progress]))).toEqual({ grunts_6: 2, grunts_40: 2, all_monsters: 9 });
      expect(tasks.garran_flint[0].progress).toBe(2);
    });
  });

  describe('5F: full Vault settlement', () => {
    const raid = {
      mapId: 'sunken_vault', classId: 'player', elapsedSec: 100, kills: 0, playerKills: 0,
      damageDealt: 0, seamsTorn: 0, wornAfter: {}, haulValue: 0,
    } as const;

    function fullVault() {
      const cat = loadCatalog();
      const storage = createMemoryStorage();
      const { save } = new LocalMetaBackend(cat, storage).getSnapshot();
      save.stash = Array.from({ length: save.stash.length }, (_, i) => ({ id: 'pot_helm', count: 1, uid: i + 10000 }));
      const reload = () => new LocalMetaBackend(cat, storage);
      const start = (nextUid?: number) => {
        storage.setItem('riftide_meta_save_v1', JSON.stringify({ save, nextUid }));
        return reload();
      };
      return { cat, save, start, reload, storage };
    }

    it('SPEC-0021 AC-38: refuses the whole hero switch if gear cannot fit after a pack stack merges and spills', () => {
      const { cat, save, start, reload, storage } = fullVault();
      const max = cat.items.get('healing_potion')!.stack;
      save.stash[0] = { id: 'healing_potion', count: max - 1, extracted: true, uid: 10000 };
      save.stash[1] = null;
      save.stash[2] = { id: 'arming_sword', count: 1, extracted: true, uid: 10002 };
      save.bag[0] = { id: 'marrow_shard', count: 2, extracted: true, uid: 500 };
      save.bag[1] = { id: 'healing_potion', count: 2, extracted: true, uid: 501 };
      const backend = start(20000);
      // Unequip the helm so the live outfit differs from the Swordmaster's stored profile.
      expect(backend.moveSlot('worn:head', 'bag:2').ok).toBe(true);
      const original = backend.getSnapshot().save;
      const before = structuredClone(original);
      const seen: typeof save[] = [];
      const unsubscribe = backend.subscribe(snap => seen.push(structuredClone(snap.save)));
      const refusal = backend.switchHeroClass('archer');
      unsubscribe();
      expect(refusal.ok).toBe(false);
      expect(refusal.error).toContain('Vault is full');
      expect(seen).toEqual([before]);
      expect(original).toEqual(before);
      expect(backend.getSnapshot().save).toEqual(before);
      expect(reload().getSnapshot().save).toEqual(before);

      // Free one more slot on the same backend. Its next write exposes any leaked ID.
      expect(backend.scrapItem('stash:2').ok).toBe(true);
      const nextUid = () => JSON.parse(storage.getItem('riftide_meta_save_v1')!).nextUid;
      expect(nextUid()).toBe(20000);
      expect(backend.switchHeroClass('archer').ok).toBe(true);
      const after = reload().getSnapshot().save;
      expect(after).toMatchObject({ classId: 'archer', activeClassId: 'archer' });
      expect(after.skillBar).toEqual(backend.getSnapshot().save.skillBar);
      expect(after.skillBar).not.toEqual(before.skillBar);
      expect(after.worn).toEqual(before.classes.archer.worn);
      expect(after.classes.sword.worn).toEqual(before.worn);
      expect(after.bag[0]).toEqual(before.bag[0]);
      expect(after.bag.slice(1).every(item => item === null)).toBe(true);
      expect(after.stash[0]).toEqual({ ...before.stash[0], count: max });
      expect(after.stash[1]).toEqual({ ...before.bag[1], count: 1, uid: 20001 });
      expect(after.stash[2]).toMatchObject({ id: 'pot_helm', count: 1, uid: 20002 });
      expect(nextUid()).toBe(20002);
    });

    it('keeps excess stacks whole and gear out of the Safe Pocket after reload', () => {
      const { save, start, reload } = fullVault();
      save.stash[0] = null;
      save.stash[1] = { id: 'healing_potion', count: 4, extracted: true };
      const gear = { id: 'pot_helm', count: 1, fir: true, maxLives: 3, livesRemaining: 2, perks: [1] };
      start().settleRaid({ ...raid, outcome: 'extracted', bagAfter: [
        { id: 'bell_relic', count: 1, fir: true }, gear, { id: 'healing_potion', count: 3, fir: true },
      ] });
      const { stash, bag } = reload().getSnapshot().save;
      expect(stash[0]).toMatchObject({ id: 'bell_relic', extracted: true });
      expect(stash[1]?.count).toBe(4);
      expect(bag[0]).toMatchObject({ id: 'healing_potion', count: 3, extracted: true });
      expect(bag[1]).toMatchObject({ ...gear, extracted: true, dur: [2, 3] });
      expect(bag.filter(Boolean)).toHaveLength(2);
    });

    it('keeps only the recovered stack after death and clears its Extracted tag', () => {
      const { start, reload } = fullVault();
      start().settleRaid({ ...raid, outcome: 'fallen', bagAfter: [
        { id: 'bell_relic', count: 1, fir: true }, { id: 'pot_helm', count: 1 },
      ] });
      const { bag } = reload().getSnapshot().save;
      expect(bag[0]).toMatchObject({ id: 'bell_relic', origin: 'safe_pocket', extracted: false, fir: false });
      expect(bag.filter(Boolean)).toHaveLength(1);
    });

    it('preserves raid slots when upgraded pockets leave too few ordinary slots for the returned gear', () => {
      const { save, start, reload } = fullVault();
      save.safePocketSlots = 3;
      const bagAfter = save.bag.map((_, i) => i === 0 ? null : { id: i % 2 ? 'pot_helm' : 'scale_hauberk', count: 1, fir: true });
      start().settleRaid({ ...raid, outcome: 'extracted', bagAfter });
      const { bag } = reload().getSnapshot().save;
      expect(bag.map(item => item?.id)).toEqual(bagAfter.map(item => item?.id));
      expect(new Set(bag.slice(1).map(item => item?.uid)).size).toBe(bag.length - 1);
    });
  });

  function onlineFixture() {
    const sentOps: Array<{ op: string; args: Record<string, unknown> }> = [];
    const mockOnline = {
      getState: (): OnlineLobbyState => ({
        status: 'disconnected',
        serverUrl: '',
        you: '',
        squad: [],
        fill: true,
        invites: [],
        online: [],
        friends: [],
        friendRequestsIn: [],
        friendRequestsOut: [],
        queueSquads: 0,
        queueSecondsLeft: 0,
        lastError: '',
        lastResultSummary: '',
        saveRev: 0,
        saveJson: null,
        skillsJson: null,
        marketJson: null,
        raidPort: 0,
        raidTicket: '',
        raidFloor: '',
        rejoining: false,
      }),
      sendAccountOp: (op: string, args: Record<string, unknown>) => {
        sentOps.push({ op, args });
        return true;
      },
    } as unknown as OnlineClient;

    const cat = loadCatalog();
    const local = new LocalMetaBackend(cat, createMemoryStorage());
    return { cat, mockOnline, sentOps, hybrid: new HybridMetaBackend(local, mockOnline) };
  }

  it('SPEC-0033 AC-5: online requisitions follow hero mastery across save revisions and hero switches', () => {
    const { cat, mockOnline, hybrid } = onlineFixture();
    const profile = (level: number) => ({ level, xp: cat.progression.levelXp[level - 1] });
    const update = (saveRev: number, level: number, classes: Record<string, unknown>) => {
      hybrid.onOnlineLobbyUpdate({
        ...mockOnline.getState(), status: 'connected', you: 'pablo', saveRev,
        saveJson: { active_class_id: 'sword', ...profile(level), classes },
      });
    };
    const check = (level: number) => {
      const { save } = hybrid.getSnapshot();
      expect(save).toMatchObject(profile(level));
      expect(save.classes.sword).toMatchObject(profile(level));
      expect(quoteVendorItem(cat, save, 'garran_flint', 'deepwarden_longsword').canBuy).toBe(level >= 15);
    };
    update(1, 15, {}); // Legacy account.
    check(15);
    update(2, 20, { wizard: profile(20) });
    check(1);
    update(3, 20, { sword: profile(14) });
    check(14);
    hybrid.applyServerRaidResult('sword', profile(16).xp, 16);
    check(16);
    update(4, 1, { sword: profile(15), wizard: profile(10) });
    check(15);
    expect(hybrid.switchHeroClass('wizard').ok).toBe(true);
    expect(hybrid.getSnapshot().save).toMatchObject({ classId: 'wizard', ...profile(10) });
  });

  it('HybridMetaBackend hydrates live server SaveStore JSON and forwards account ops when online', () => {
    const { hybrid, mockOnline, sentOps } = onlineFixture();
    expect(hybrid.getSnapshot().mode).toBe('offline');
    expect(hybrid.getSnapshot().market.listings.length).toBeGreaterThan(0);
    hybrid.onOnlineLobbyUpdate({ ...mockOnline.getState(), status: 'connected', you: 'pablo' });
    expect(hybrid.getSnapshot().market).toEqual({ listings: [], mailbox: [], sandboxUnlocked: false });

    // #23: a signed-in player still needs a server entitlement. Guests stay restricted.
    for (const [signedIn, flag, expected] of [
      [true, 0, false], [true, false, false], [true, 1, true], [true, true, true],
      [false, 1, false], [false, true, false],
    ] as const) {
      hybrid.setVerifiedRaider(signedIn);
      hybrid.onOnlineLobbyUpdate({
        ...mockOnline.getState(), status: 'connected', you: 'pablo', saveJson: { verified_raider: flag },
      });
      expect(hybrid.getSnapshot().save.verifiedRaider, `signedIn=${signedIn}, flag=${flag}`).toBe(expected);
    }
    hybrid.setVerifiedRaider(true);

    // Simulate live online welcome/save update
    hybrid.onOnlineLobbyUpdate({
      ...mockOnline.getState(),
      status: 'connected',
      serverUrl: 'wss://play.riftide.gg/ws/lobby',
      you: 'pablo',
      saveRev: 42,
      marketJson: {
        listings: [{
          id: 10, seller: 'pablo', item: 'arming_sword', count: 1, price: 50,
          listed_s: 90, ends_s: 86500, own: true, extracted: true, tax_bps: 500,
        }], slots_used: 1,
        mail: [
          { id: 11, item: 'healing_potion', count: 3, fir: false, gold: 0, at_s: 100, why: 'bought', warn: false },
          { id: 12, item: 'arming_sword', count: 1, fir: true, gold: 0, at_s: 101, why: 'cancelled', warn: false },
          { id: 13, item: '', count: 0, fir: false, gold: 85, at_s: 102, why: 'sold', warn: false },
        ],
      },
      saveJson: {
        gold: 4250,
        level: 12,
        xp: 2000,
        skill_points: 5,
        class: 'wizard',
        stash_upgrades: 1,
        kit: { worn: { weapon: { id: 'wizard_staff', count: 1 } }, bag: [] },
        stash: [{ id: 'gilded_seal', count: 2, fir: true }],
      },
      squad: [{ name: 'pablo', ready: true, leader: true }],
      friends: [{ name: 'adil', online: true, inRaid: false }],
    });

    const snap = hybrid.getSnapshot();
    expect(snap.mode).toBe('online');
    expect(snap.save.callsign).toBe('pablo');
    expect(snap.save.gold).toBe(4250);
    expect(snap.save.classId).toBe('wizard');
    expect(snap.stashCapacity).toBe(300);
    expect(snap.friends[0].name).toBe('adil');
    expect(snap.market.listings).toMatchObject([{
      id: 10, createdAtMs: 90000, expiresAtMs: 86500000, isMine: true, extracted: true, taxBps: 500,
    }]);
    expect(snap.market.mailbox).toMatchObject([
      { id: 11, kind: 'item', item: { id: 'healing_potion', count: 3, extracted: false }, note: 'bought', createdAtMs: 100000 },
      { id: 12, kind: 'item', item: { id: 'arming_sword', count: 1, extracted: true }, note: 'cancelled', createdAtMs: 101000 },
      { id: 13, kind: 'gold', gold: 85, item: undefined, note: 'sold', createdAtMs: 102000 },
    ]);

    // Account op routes to OnlineClient instead of mutating local save
    hybrid.buyFromMerchant('seren_vey', 'amethyst_rod');
    expect(sentOps).toEqual([{ op: 'buy', args: { vendor: 'seren_vey', id: 'amethyst_rod' } }]);

    const legacy = { id: 14, item: { id: 'arming_sword', count: 1, perks: [3, 7, 0] }, note: 'Returned', created: 103000 };
    hybrid.onOnlineLobbyUpdate({ ...mockOnline.getState(), status: 'connected', you: 'pablo', marketJson: { mailbox: [legacy] } });
    expect(hybrid.getSnapshot().market.mailbox).toMatchObject([
      { id: 14, kind: 'item', item: legacy.item, note: 'Returned', createdAtMs: 103000 },
    ]);
  });
});
