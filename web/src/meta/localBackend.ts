import type { BotRaidConfig } from '../sim/types';
import { DURABILITY_RULES } from '../shared/phase1Contract';
import {
  canLearnNode,
  canUnlearnNode,
  computeGearStats,
  currentUtcDay,
  currentUtcWeek,
  drawContracts,
  stashCapacityFor,
} from './catalog';
import {
  localBarterWithMerchant,
  localBuyFromMerchant,
  localBuyMarketListing,
  localCancelMarketListing,
  localClaimContract,
  localClaimMarketMailbox,
  localClaimScoutMission,
  localClaimVendorTask,
  localDispatchScoutMission,
  localListStashItem,
  localRepairWithMerchant,
  localRerollDailyContract,
  localScrapItem,
  localSellToMerchant,
  localUpgradeHideoutStation,
  type LocalEconomyOpsContext,
} from './localEconomy';
import {
  addItemToLocalStash,
  buildDefaultHeroClasses,
  buildInitialLocalBlob,
  getSlotItem,
  localEnsureCharterKit,
  localMoveSlot,
  localQuickMove,
  localSortContainer,
  localSplitOrPutSlot,
  localSwitchHeroClass,
  localTakeFreeKit,
  localUpgradeStash,
  setSlotItem,
  type LocalInvContext,
} from './localInventory';
import { applyLocalSettlement, type PersistedMetaBlob } from './localSettlement';
import { allocateLocalUid, browserStorage, readableLocalSave, repairLocalRaidUids, type LocalSaveStatus } from './localSave';
import { createDefaultSettings, mergeSettings } from './settingsStore';
import {
  DEFAULT_EQUIPPED_SKINS,
  DEFAULT_UNLOCKED_SKINS,
  skinAcquireHint,
  getSkinById,
} from './skinsCatalog';
import {
  DEFAULT_HIDEOUT_STATIONS,
  type ContractDef,
  type ContractStateEntry,
  type HideoutStationId,
  type MapId,
  type MetaActionResult,
  type MetaBackend,
  type MetaCatalog,
  type MetaItemInstance,
  type MetaSnapshot,
  type RaidSettlementInput,
  type RaidSettlementReport,
  type ServerClassId,
  type UserSettings,
  type VendorTaskStateEntry,
} from './types';

export interface SimpleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STORAGE_KEY = 'riftide_meta_save_v1';

export class LocalMetaBackend implements MetaBackend {
  readonly catalog: MetaCatalog;
  private readonly storage: SimpleStorage | null;
  private status: LocalSaveStatus;
  get saveStatus(): LocalSaveStatus { return this.status; }
  private readonly listeners = new Set<(snap: MetaSnapshot) => void>();
  private state: PersistedMetaBlob;
  private lastError = '';
  private lastToast = '';
  private lastSettlement: RaidSettlementReport | null = null;
  private queueReady = false;

  constructor(catalog: MetaCatalog, storage: SimpleStorage | null = browserStorage()) {
    this.catalog = catalog;
    this.storage = storage;
    this.status = storage ? 'available' : 'unavailable';
    this.state = this.loadOrCreate();
    repairLocalRaidUids(this.state);
    this.ensureContractWindow();
  }

  private allocUid(): number {
    return allocateLocalUid(this.state);
  }

  private makeItem(id: string, count = 1, fir = false): MetaItemInstance {
    const def = this.catalog.items.get(id);
    const usesDur = Boolean(def && def.value > 0 && this.catalog.durability.kinds.includes(def.kind));
    const rarity = Math.max(1, Math.min(5, def?.tier ?? 1));
    const maxLives = rarity >= 4 ? DURABILITY_RULES.MAX_LIVES : DURABILITY_RULES.MIN_LIVES;
    return {
      id,
      count: Math.max(1, count),
      fir: fir || undefined,
      extracted: fir,
      rarity,
      livesRemaining: usesDur ? maxLives : undefined,
      maxLives: usesDur ? maxLives : undefined,
      dur: usesDur ? [maxLives, maxLives] : undefined,
      uid: this.state ? this.allocUid() : Math.floor(Math.random() * 1e7),
    };
  }

  private loadOrCreate(): PersistedMetaBlob {
    let savedCallsign = 'delver_01';
    let raw: string | null;
    try {
      savedCallsign = this.storage?.getItem('riftide_callsign') || savedCallsign;
      raw = this.storage?.getItem(STORAGE_KEY) ?? null;
    } catch {
      this.status = 'unavailable';
      return buildInitialLocalBlob(this.catalog, savedCallsign);
    }
    const base = buildInitialLocalBlob(this.catalog, savedCallsign);
    if (raw === null) return base;
    try {
      const parsed = JSON.parse(raw) as Partial<PersistedMetaBlob>;
      if (readableLocalSave(parsed)) {
        const hideoutStations = { ...DEFAULT_HIDEOUT_STATIONS, ...(parsed.save.hideoutStations ?? {}) };
        const activeCls = parsed.save.activeClassId ?? parsed.save.classId ?? base.save.classId;
        const classes = {
          ...buildDefaultHeroClasses(this.catalog, parsed.save.worn ?? base.save.worn),
          ...(parsed.save.classes ?? {}),
        };
        // SPEC-0021 AC-75. A saved selection grants no ownership. Older profiles may
        // carry the selected skin only on the hero, before equippedSkins existed.
        const unlockedSkins = Array.from(new Set([...DEFAULT_UNLOCKED_SKINS, ...(parsed.save.unlockedSkins ?? [])]));
        const equippedSkins = { ...DEFAULT_EQUIPPED_SKINS };
        for (const id of Object.keys(equippedSkins) as ServerClassId[]) {
          const skin = getSkinById(parsed.save.equippedSkins?.[id] ?? classes[id].skinId);
          if (skin?.classId === id && unlockedSkins.includes(skin.id)) equippedSkins[id] = skin.id;
          classes[id].skinId = equippedSkins[id];
        }
        if (!parsed.save.classes?.[activeCls] && classes[activeCls]) {
          const savedXp = Math.max(0, parsed.save.xp ?? classes[activeCls].xp);
          const savedLv = Math.max(1, parsed.save.level ?? classes[activeCls].level);
          classes[activeCls] = {
            ...classes[activeCls],
            level: savedLv,
            xp: savedXp,
            masteryXp: Math.max(savedXp, classes[activeCls].masteryXp),
          };
        }
        return {
          ...base,
          ...parsed,
          save: {
            ...base.save,
            ...parsed.save,
            activeClassId: parsed.save.activeClassId ?? parsed.save.classId ?? base.save.classId,
            verifiedRaider: Boolean(parsed.save.verifiedRaider),
            safePocketSlots: Math.max(1, Math.min(3, parsed.save.safePocketSlots ?? hideoutStations.ward_shrine ?? 1)),
            hideoutStations,
            classes,
            prestigeRank: parsed.save.prestigeRank ?? 0,
            seasonId: parsed.save.seasonId ?? 's1_sunscar',
            bag: Array.isArray(parsed.save.bag) ? parsed.save.bag : base.save.bag,
            stash: Array.isArray(parsed.save.stash) ? parsed.save.stash : base.save.stash,
            spent: { ...base.save.spent, ...(parsed.save.spent ?? {}) },
            rep: { ...base.save.rep, ...(parsed.save.rep ?? {}) },
            equippedSkins,
            unlockedSkins,
          },
          // The tonic stays on H with the belt's slot 1 drinking it too (MOBA controls), so no KeyH -> Digit1
          // migration any more.
          settings: mergeSettings(base.settings, parsed.settings ?? {}),
        };
      }
    } catch {
      // The original must survive both invalid JSON and a failed migration.
    }
    this.status = 'unreadable';
    return base;
  }

  private persist(): void {
    // Startup selects a map immediately. Never let that write replace an unreadable profile.
    if (!this.storage || this.status === 'unavailable' || this.status === 'unreadable') return;
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      this.status = 'available';
    } catch {
      this.status = 'write-failed';
      return;
    }
    try {
      this.storage.setItem('riftide_callsign', this.state.save.callsign);
    } catch {
      // This optional shortcut is also part of the saved profile.
    }
  }

  private notify(toast = '', error = ''): void {
    this.lastToast = toast;
    this.lastError = error;
    this.state.save.rev += 1;
    this.persist();
    const snap = this.getSnapshot();
    for (const fn of this.listeners) fn(snap);
  }

  private fail(error: string): MetaActionResult {
    this.lastError = error;
    this.lastToast = '';
    const snap = this.getSnapshot();
    for (const fn of this.listeners) fn(snap);
    return { ok: false, error };
  }

  private ok(message = ''): MetaActionResult {
    this.notify(message, '');
    return { ok: true, message };
  }

  private invCtx(): LocalInvContext {
    return {
      catalog: this.catalog,
      state: this.state,
      allocUid: () => this.allocUid(),
      makeItem: (id, count, fir) => this.makeItem(id, count, fir),
      ok: (msg) => this.ok(msg),
      fail: (err) => this.fail(err),
    };
  }

  private econCtx(): LocalEconomyOpsContext {
    const ic = this.invCtx();
    return {
      ...ic,
      getSlot: (loc) => getSlotItem(ic, loc),
      setSlot: (loc, val) => setSlotItem(ic, loc, val),
      addItemToStash: (it) => addItemToLocalStash(ic, it),
      buildContractEntries: () => this.buildContractEntries(),
      buildTaskEntries: () => this.buildTaskEntries(),
    };
  }

  private ensureContractWindow(): void {
    const day = currentUtcDay();
    const week = currentUtcWeek();
    if (this.state.dailyKey !== day) {
      this.state.dailyKey = day;
      this.state.dailyOverrideIds = {};
      for (const c of this.catalog.dailyContracts) delete this.state.contractState[c.id];
    }
    if (this.state.weeklyKey !== week) {
      this.state.weeklyKey = week;
      for (const c of this.catalog.weeklyContracts) delete this.state.contractState[c.id];
    }
  }

  private buildContractEntries(): ContractStateEntry[] {
    this.ensureContractWindow();
    const dailies = drawContracts(
      this.catalog.dailyContracts,
      this.catalog.dailyCount,
      `${this.state.save.callsign}:d:${this.state.dailyKey}`
    );
    const resolvedDailies: ContractDef[] = dailies.map((def, idx) => {
      const ovId = this.state.dailyOverrideIds[idx];
      return (ovId && this.catalog.dailyContracts.find((c) => c.id === ovId)) || def;
    });
    const weeklies = drawContracts(
      this.catalog.weeklyContracts,
      this.catalog.weeklyCount,
      `${this.state.save.callsign}:w:${this.state.weeklyKey}`
    );

    const out: ContractStateEntry[] = [];
    resolvedDailies.forEach((def, idx) => {
      const st = this.state.contractState[def.id] ?? { accepted: true, progress: 0, claimed: false };
      out.push({ def, slot: idx, accepted: st.accepted, progress: st.progress, completed: st.progress >= def.n, claimed: st.claimed });
    });
    weeklies.forEach((def, idx) => {
      const st = this.state.contractState[def.id] ?? { accepted: true, progress: 0, claimed: false };
      out.push({ def, slot: idx, accepted: st.accepted, progress: st.progress, completed: st.progress >= def.n, claimed: st.claimed });
    });
    return out;
  }

  private buildTaskEntries(): Record<string, VendorTaskStateEntry[]> {
    const out: Record<string, VendorTaskStateEntry[]> = {};
    for (const [vendorId, defs] of Object.entries(this.catalog.vendorTasks)) {
      let prevClaimed = true;
      out[vendorId] = defs.map((def) => {
        const st = this.state.taskState[def.id] ?? { accepted: prevClaimed, progress: 0, claimed: false };
        const unlocked = prevClaimed;
        prevClaimed = st.claimed;
        return { def, unlocked, accepted: unlocked && st.accepted, progress: st.progress, completed: st.progress >= def.n, claimed: st.claimed };
      });
    }
    return out;
  }

  getSnapshot(): MetaSnapshot {
    const stashCap = stashCapacityFor(
      this.catalog,
      this.state.save.stashUpgrades,
      this.state.save.hideoutStations?.vault ?? 1
    );
    const stats = computeGearStats(this.catalog, this.state.save);
    return {
      mode: 'offline',
      localSaveStatus: this.saveStatus,
      connectionStatus: 'disconnected',
      serverUrl: '',
      save: {
        ...this.state.save,
        skills: [...this.state.save.skills],
        skillBar: [...this.state.save.skillBar] as [string, string, string],
        worn: { ...this.state.save.worn },
        bag: [...this.state.save.bag],
        stash: this.state.save.stash.slice(0, stashCap),
        hideoutStations: { ...this.state.save.hideoutStations },
        classes: { ...this.state.save.classes },
        spent: { ...this.state.save.spent },
        rep: { ...this.state.save.rep },
      },
      stashCapacity: stashCap,
      stats,
      activeMap: this.state.activeMap,
      fillSquad: this.state.fillSquad,
      botConfig: { ...this.state.botConfig },
      squad: [{ name: this.state.save.callsign, ready: this.queueReady, leader: true, classId: this.state.save.classId }],
      invites: [],
      onlineRaiders: [],
      friends: this.state.friends.map((f) => ({ ...f })),
      friendRequestsIn: [...this.state.friendRequestsIn],
      friendRequestsOut: [...this.state.friendRequestsOut],
      queueSquads: this.queueReady ? 1 : 0,
      queueSecondsLeft: this.queueReady ? 5 : 0,
      contracts: this.buildContractEntries(),
      tasks: this.buildTaskEntries(),
      rerollUsedToday: this.state.rerollUsedDay === currentUtcDay(),
      market: {
        listings: this.state.marketListings.map((l) => ({ ...l })),
        mailbox: this.state.marketMailbox.map((m) => ({ ...m })),
        sandboxUnlocked: this.state.marketSandboxUnlocked,
      },
      settings: mergeSettings(createDefaultSettings(), this.state.settings),
      lastError: this.lastError,
      lastToast: this.lastToast,
      lastSettlement: this.lastSettlement,
    };
  }

  subscribe(listener: (snap: MetaSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setCallsign(callsign: string): MetaActionResult {
    const clean = callsign.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (clean.length < 3 || clean.length > 16) return this.fail('Callsign must be 3–16 alphanumeric characters.');
    this.state.save.callsign = clean;
    return this.ok(`Callsign set to ${clean}`);
  }
  setActiveMap(mapId: MapId): void { this.state.activeMap = mapId; this.notify(); }
  setFillSquad(fill: boolean): void { this.state.fillSquad = fill; this.notify(); }
  setBotConfig(cfg: BotRaidConfig): void { this.state.botConfig = { ...cfg }; this.notify(); }
  connectOnline(): void {}
  disconnectOnline(): void {}

  inviteToSquad(name: string): MetaActionResult {
    const clean = name.trim().toLowerCase();
    return clean ? this.ok(`Offline mode: connect to a server to invite ${clean}.`) : this.fail('Enter a raider callsign.');
  }
  acceptSquadInvite(): MetaActionResult { return this.ok('Accepted squad invite.'); }
  declineSquadInvite(): MetaActionResult { return this.ok('Declined squad invite.'); }
  leaveSquad(): MetaActionResult { this.queueReady = false; return this.ok('Left squad.'); }
  setQueueReady(ready: boolean): MetaActionResult { this.queueReady = ready; return this.ok(ready ? 'Ready for expedition.' : 'Queue cancelled.'); }

  sendFriendRequest(name: string): MetaActionResult {
    const clean = name.trim().toLowerCase();
    if (clean.length < 3) return this.fail('Enter a valid callsign (3+ chars).');
    if (clean === this.state.save.callsign) return this.fail('Cannot add yourself.');
    if (this.state.friends.some((f) => f.name === clean)) return this.fail(`${clean} is already a friend.`);
    this.state.friends.push({ name: clean, online: false, inRaid: false });
    return this.ok(`Added ${clean} to Friends.`);
  }
  acceptFriendRequest(name: string): MetaActionResult {
    this.state.friendRequestsIn = this.state.friendRequestsIn.filter((n) => n !== name);
    if (!this.state.friends.some((f) => f.name === name)) this.state.friends.push({ name, online: true, inRaid: false });
    return this.ok(`Accepted friend request from ${name}.`);
  }
  declineFriendRequest(name: string): MetaActionResult {
    this.state.friendRequestsIn = this.state.friendRequestsIn.filter((n) => n !== name);
    return this.ok(`Declined request from ${name}.`);
  }
  removeFriend(name: string): MetaActionResult {
    this.state.friends = this.state.friends.filter((f) => f.name !== name);
    return this.ok(`Removed ${name} from Friends.`);
  }

  moveSlot(fromLoc: string, toLoc: string): MetaActionResult { return localMoveSlot(this.invCtx(), fromLoc, toLoc); }
  splitOrPutSlot(fromLoc: string, toLoc: string, count: number): MetaActionResult { return localSplitOrPutSlot(this.invCtx(), fromLoc, toLoc, count); }
  quickMove(loc: string): MetaActionResult { return localQuickMove(this.invCtx(), loc); }
  sortContainer(container: 'stash' | 'bag'): MetaActionResult { return localSortContainer(this.invCtx(), container); }
  takeFreeKit(): MetaActionResult { return localTakeFreeKit(this.invCtx()); }
  ensureCharterStarterKit(): MetaActionResult { return localEnsureCharterKit(this.invCtx()); }
  scrapItem(fromLoc: string): MetaActionResult { return localScrapItem(this.econCtx(), fromLoc); }
  upgradeStash(): MetaActionResult { return localUpgradeStash(this.invCtx()); }
  upgradeHideoutStation(stationId: HideoutStationId): MetaActionResult {
    return localUpgradeHideoutStation(this.econCtx(), stationId);
  }
  dispatchScoutMission(durationHours: 2 | 8): MetaActionResult {
    return localDispatchScoutMission(this.econCtx(), durationHours);
  }
  claimScoutMission(): MetaActionResult { return localClaimScoutMission(this.econCtx()); }
  setVerifiedRaider(verified: boolean): void {
    this.state.save.verifiedRaider = verified;
    this.notify(verified ? 'Verified Raider status active.' : 'Guest Raider mode.');
  }

  switchHeroClass(classId: ServerClassId): MetaActionResult {
    return localSwitchHeroClass(this.invCtx(), classId);
  }

  setClass(classId: ServerClassId): MetaActionResult {
    return this.switchHeroClass(classId);
  }

  learnSkill(nodeId: string): MetaActionResult {
    const chk = canLearnNode(this.catalog, this.state.save, nodeId);
    if (!chk.ok) return this.fail(chk.reason ?? 'Cannot learn node.');
    this.state.save.skills.push(nodeId);
    this.state.save.skillPoints -= this.catalog.skillRules.nodePoints;
    const node = this.catalog.skillTrees[this.state.save.classId].nodes.find((n) => n.id === nodeId);
    if (node?.type === 'active' && !this.state.save.skillBar.includes(nodeId)) {
      const emptyIdx = this.state.save.skillBar.findIndex((s) => !s);
      if (emptyIdx >= 0) this.state.save.skillBar[emptyIdx] = nodeId;
    }
    return this.ok(`Learned ${node?.name ?? nodeId}.`);
  }

  unlearnSkill(nodeId: string): MetaActionResult {
    const chk = canUnlearnNode(this.catalog, this.state.save, nodeId);
    if (!chk.ok) return this.fail(chk.reason ?? 'Cannot unlearn node.');
    this.state.save.skills = this.state.save.skills.filter((s) => s !== nodeId);
    this.state.save.skillPoints += this.catalog.skillRules.nodePoints;
    for (let i = 0; i < 3; i++) {
      if (this.state.save.skillBar[i] === nodeId) this.state.save.skillBar[i] = '';
    }
    return this.ok('Node unlearned and skill point refunded.');
  }

  resetSkills(): MetaActionResult {
    if (this.state.save.skills.length === 0) return { ok: true };
    this.state.save.skillPoints += this.state.save.skills.length * this.catalog.skillRules.nodePoints;
    this.state.save.skills = [];
    this.state.save.skillBar = ['', '', ''];
    return this.ok('Skill tree reset — all points refunded.');
  }

  bindSkillBar(slotIndex: 0 | 1 | 2, nodeId: string): MetaActionResult {
    if (nodeId === '') {
      this.state.save.skillBar[slotIndex] = '';
      return this.ok('Cleared skill slot.');
    }
    const tree = this.catalog.skillTrees[this.state.save.classId];
    const node = tree.nodes.find((n) => n.id === nodeId);
    if (!node || node.type !== 'active') return this.fail('Only active skills can be bound to Q/E/R.');
    if (!this.state.save.skills.includes(nodeId)) return this.fail(`Learn ${node.name} before binding it.`);
    for (let i = 0; i < 3; i++) {
      if (this.state.save.skillBar[i] === nodeId) this.state.save.skillBar[i] = '';
    }
    this.state.save.skillBar[slotIndex] = nodeId;
    return this.ok(`Bound ${node.name} to [${['Q', 'E', 'R'][slotIndex]}].`);
  }

  equipSkin(skinId: string): MetaActionResult {
    const def = getSkinById(skinId);
    if (!def) return this.fail(`Unknown cosmetic skin "${skinId}".`);
    if (!this.state.save.unlockedSkins.includes(def.id)) {
      return this.fail(`${def.name} is not yours yet. ${skinAcquireHint(def.source)}`);
    }
    this.state.save.equippedSkins[def.classId] = def.id;
    this.state.save.classes[def.classId].skinId = def.id;
    return this.ok(`Equipped ${def.name} · looks only, zero stats.`);
  }

  /** Offline sandbox grant. The Store has no price yet, so this never touches `save.gold`. */
  purchaseCosmetic(cosmeticId: string): MetaActionResult {
    const def = getSkinById(cosmeticId);
    if (!def) return this.fail(`Unknown cosmetic "${cosmeticId}".`);
    if (def.source === 'mastery' || def.source === 'prestige') {
      return this.fail(`${def.name} is not for sale. ${skinAcquireHint(def.source)}`);
    }
    if (this.state.save.unlockedSkins.includes(def.id)) return this.fail(`${def.name} is already yours.`);
    this.state.save.unlockedSkins.push(def.id);
    return this.ok(`${def.name} added to your wardrobe. Equip it in Class · looks only, zero stats.`);
  }

  buyFromMerchant(vendorId: string, itemId: string): MetaActionResult { return localBuyFromMerchant(this.econCtx(), vendorId, itemId); }
  sellToMerchant(vendorId: string, fromLoc: string): MetaActionResult { return localSellToMerchant(this.econCtx(), vendorId, fromLoc); }
  barterWithMerchant(vendorId: string, barterIndex: number): MetaActionResult { return localBarterWithMerchant(this.econCtx(), vendorId, barterIndex); }
  repairWithMerchant(vendorId: string, loc: string): MetaActionResult { return localRepairWithMerchant(this.econCtx(), vendorId, loc); }
  acceptContract(contractId: string): MetaActionResult {
    const cur = this.state.contractState[contractId] ?? { accepted: false, progress: 0, claimed: false };
    cur.accepted = true;
    this.state.contractState[contractId] = cur;
    return this.ok('Contract accepted.');
  }
  rerollDailyContract(slotIndex: number): MetaActionResult { return localRerollDailyContract(this.econCtx(), slotIndex); }
  claimContract(contractId: string): MetaActionResult { return localClaimContract(this.econCtx(), contractId); }
  acceptVendorTask(taskId: string): MetaActionResult {
    const cur = this.state.taskState[taskId] ?? { accepted: false, progress: 0, claimed: false };
    cur.accepted = true;
    this.state.taskState[taskId] = cur;
    return this.ok('Vendor task accepted.');
  }
  claimVendorTask(taskId: string): MetaActionResult { return localClaimVendorTask(this.econCtx(), taskId); }
  unlockOfflineMarketSandbox(): void { this.state.marketSandboxUnlocked = true; this.notify('Offline Sandbox Market unlocked.'); }
  refreshMarket(): void { this.notify(); }
  buyMarketListing(listingId: number, count: number): MetaActionResult { return localBuyMarketListing(this.econCtx(), listingId, count); }
  listStashItem(fromLoc: string, unitPrice: number, count: number): MetaActionResult { return localListStashItem(this.econCtx(), fromLoc, unitPrice, count); }
  cancelMarketListing(listingId: number): MetaActionResult { return localCancelMarketListing(this.econCtx(), listingId); }
  claimMarketMailbox(): MetaActionResult { return localClaimMarketMailbox(this.econCtx()); }

  settleRaid(input: RaidSettlementInput): RaidSettlementReport {
    const ic = this.invCtx();
    const report = applyLocalSettlement(
      {
        catalog: this.catalog,
        state: this.state,
        allocUid: () => this.allocUid(),
        addItemToStash: (it) => addItemToLocalStash(ic, it),
        buildContractEntries: () => this.buildContractEntries(),
        buildTaskEntries: () => this.buildTaskEntries(),
      },
      input
    );
    this.lastSettlement = report;
    this.notify();
    return report;
  }
  clearSettlement(): void { this.lastSettlement = null; this.notify(); }
  updateSettings(patch: Partial<UserSettings>): void { this.state.settings = mergeSettings(this.state.settings, patch); this.notify('Settings saved.'); }
  resetSettings(): void { this.state.settings = createDefaultSettings(); this.notify('Settings reset to defaults.'); }
}
