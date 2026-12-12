import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeMarketFee,
  computeRepairCost,
  computeScrapGold,
  parseMetaCatalog,
} from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import { HybridMetaBackend } from '../src/meta/onlineBackend';
import { quoteVendorItem } from '../src/meta/rules';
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
  it('parses canonical poses-bundle.json into MetaCatalog with items, merchants, contracts, stash, market, and the class roster', () => {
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
    hybrid.applyServerRaidResult({ xp: { total: profile(16).xp, level: 16 } });
    check(16);
    update(4, 1, { sword: profile(15), wizard: profile(10) });
    check(15);
    expect(hybrid.switchHeroClass('wizard').ok).toBe(true);
    expect(hybrid.getSnapshot().save).toMatchObject({ classId: 'wizard', ...profile(10) });
  });

  it('HybridMetaBackend hydrates live server SaveStore JSON and forwards account ops when online', () => {
    const { hybrid, mockOnline, sentOps } = onlineFixture();
    expect(hybrid.getSnapshot().mode).toBe('offline');

    // Simulate live online welcome/save update
    hybrid.onOnlineLobbyUpdate({
      ...mockOnline.getState(),
      status: 'connected',
      serverUrl: 'wss://play.riftide.gg/ws/lobby',
      you: 'pablo',
      saveRev: 42,
      saveJson: {
        gold: 4250,
        level: 12,
        xp: 2000,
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

    // Account op routes to OnlineClient instead of mutating local save
    hybrid.buyFromMerchant('seren_vey', 'amethyst_rod');
    expect(sentOps).toEqual([{ op: 'buy', args: { vendor: 'seren_vey', id: 'amethyst_rod' } }]);
  });
});

describe('no skill points and no skill tree in the client', () => {
  it('the catalog has no skill rules, skill trees or points per level', () => {
    const cat = loadCatalog() as unknown as Record<string, unknown>;
    expect(cat.skillTrees).toBeUndefined();
    expect(cat.skillRules).toBeUndefined();
    expect((cat.progression as Record<string, unknown>).pointsPerLevel).toBeUndefined();
  });

  it('the save has no skill points, learned nodes or skill bar', () => {
    const backend = new LocalMetaBackend(loadCatalog(), createMemoryStorage());
    const save = backend.getSnapshot().save as unknown as Record<string, unknown>;
    expect(save.skillPoints).toBeUndefined();
    expect(save.skills).toBeUndefined();
    expect(save.skillBar).toBeUndefined();
  });

  it('the backend has no learn, unlearn, reset or bind skill methods', () => {
    const backend = new LocalMetaBackend(loadCatalog(), createMemoryStorage()) as unknown as Record<string, unknown>;
    for (const name of ['learnSkill', 'unlearnSkill', 'resetSkills', 'bindSkillBar']) {
      expect(backend[name], name).toBeUndefined();
    }
  });
});
