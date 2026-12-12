import type { BotRaidConfig } from '../sim/types';
import type { OnlineClient, OnlineLobbyState } from '../sim/onlineClient';
import { computeGearStats, levelFromXp, playerClassToServer, stashCapacityFor, toCanonicalClassId } from './catalog';
import { normalizeMapId } from '../world/mapSwitcher';
import { LocalMetaBackend } from './localBackend';
import { readOnlineGoals } from './onlineGoals';
import { DEFAULT_EQUIPPED_SKINS, DEFAULT_UNLOCKED_SKINS, getSkinById, skinAcquireHint } from './skinsCatalog';
import {
  WORN_SLOT_ORDER,
  type HideoutStationId,
  type MapId,
  type MarketListing,
  type MarketMailboxEntry,
  type MetaActionResult,
  type MetaBackend,
  type MetaCatalog,
  type MetaItemInstance,
  type MetaSaveState,
  type MetaSnapshot,
  type RaidSettlementInput,
  type RaidSettlementReport,
  type ServerClassId,
  type UserSettings,
  type WornSlotName,
} from './types';

/**
 * Online, the server does not own skins yet, so only starter skins count as owned.
 * Skins granted offline stay in the local save but are hidden here, and a non-starter equipped skin falls back to the default.
 */
function onlineSkinOwnership(save: MetaSaveState): MetaSaveState {
  const starters = new Set(DEFAULT_UNLOCKED_SKINS);
  const equippedSkins = { ...save.equippedSkins };
  for (const cid of Object.keys(DEFAULT_EQUIPPED_SKINS) as ServerClassId[]) {
    const id = equippedSkins[cid];
    if (id && !starters.has(id)) equippedSkins[cid] = DEFAULT_EQUIPPED_SKINS[cid];
  }
  return { ...save, unlockedSkins: save.unlockedSkins.filter((id) => starters.has(id)), equippedSkins };
}

export function parseServerItem(raw: unknown): MetaItemInstance | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id ?? obj.def_id ?? '');
  if (!id) return null;
  const dur =
    Array.isArray(obj.dur) && obj.dur.length === 2
      ? ([Number(obj.dur[0]), Number(obj.dur[1])] as [number, number])
      : typeof obj.lives_remaining === 'number' && typeof obj.max_lives === 'number'
        ? ([Number(obj.lives_remaining), Number(obj.max_lives)] as [number, number])
        : undefined;
  const extracted = typeof obj.extracted === 'boolean' ? obj.extracted : Boolean(obj.fir);
  return {
    id,
    count: Math.max(1, Number(obj.count ?? 1)),
    fir: Boolean(obj.fir ?? obj.extracted) || undefined,
    extracted,
    livesRemaining: typeof obj.lives_remaining === 'number' ? obj.lives_remaining : dur ? dur[0] : undefined,
    maxLives: typeof obj.max_lives === 'number' ? obj.max_lives : dur ? dur[1] : undefined,
    rarity: typeof obj.rarity === 'number' ? obj.rarity : undefined,
    perks: Array.isArray(obj.perks) ? (obj.perks as number[]) : undefined,
    mythicPassiveId: typeof obj.mythic_passive_id === 'number' ? obj.mythic_passive_id : undefined,
    origin: typeof obj.origin === 'string' ? (obj.origin as MetaItemInstance['origin']) : undefined,
    dur,
    uid: typeof obj.uid === 'number' ? obj.uid : undefined,
  };
}

/**
 * Seamless MetaBackend that works offline via LocalMetaBackend (`localStorage` + WASM)
 * and automatically binds to Epic 4's live online `Lobby` / `SaveStore` when connected.
 */
export class HybridMetaBackend implements MetaBackend {
  readonly catalog: MetaCatalog;
  readonly local: LocalMetaBackend;
  private readonly online: OnlineClient | null;
  private readonly listeners = new Set<(snap: MetaSnapshot) => void>();
  private lobbyState: OnlineLobbyState | null = null;
  private guestSession = false;
  private pendingSyncClassId: ServerClassId | null = null;
  private optimisticClassId: ServerClassId | null = null;
  private syncedInitialClass = false;
  private syncingFromLobby = false;
  private pendingResultXp: { classId: ServerClassId; xp: number; level: number; revAtResult: number } | null = null;

  constructor(local: LocalMetaBackend, online: OnlineClient | null = null) {
    this.local = local;
    this.catalog = local.catalog;
    this.online = online;
    if (online) {
      this.lobbyState = online.getState();
    }
    this.local.subscribe(() => {
      if (!this.syncingFromLobby) this.emit();
    });
  }

  onOnlineLobbyUpdate(state: OnlineLobbyState): void {
    this.lobbyState = state;
    if (state.status === 'disconnected') {
      this.pendingSyncClassId = null;
      this.optimisticClassId = null;
      this.syncedInitialClass = false;
      this.pendingResultXp = null;
    } else if (state.saveJson) {
      const serverClass = toCanonicalClassId(String(state.saveJson.active_class_id ?? state.saveJson.class ?? 'sword'));
      if (this.optimisticClassId && (serverClass === this.optimisticClassId || state.lastError)) {
        this.optimisticClassId = null;
      }
      if (!this.syncedInitialClass && state.status === 'connected') {
        this.syncedInitialClass = true;
        const desired = this.pendingSyncClassId;
        this.pendingSyncClassId = null;
        if (desired && desired !== serverClass && typeof this.online?.sendAccountOp === 'function') {
          this.optimisticClassId = desired;
          this.online.sendAccountOp('switch_hero', { class: desired });
        } else if (state.you && this.local.getSnapshot().save.classId !== serverClass) {
          this.syncLocalClassQuietly(serverClass);
        }
      } else if (!this.optimisticClassId && state.you && this.local.getSnapshot().save.classId !== serverClass) {
        this.syncLocalClassQuietly(serverClass);
      }
      if (this.pendingResultXp && state.saveRev > this.pendingResultXp.revAtResult) {
        this.pendingResultXp = null;
      }
    }
    if (state.squadPreset) {
      const me = state.squad.find((m) => m.name === state.you);
      const isNonLeaderInParty = state.squad.length > 1 && Boolean(me && !me.leader);
      if (isNonLeaderInParty) {
        const syncedMap = normalizeMapId(state.squadPreset);
        if (this.local.getSnapshot().activeMap !== syncedMap) {
          this.syncingFromLobby = true;
          try {
            this.local.setActiveMap(syncedMap);
          } finally {
            this.syncingFromLobby = false;
          }
        }
      }
    }
    this.emit();
  }

  private syncLocalClassQuietly(classId: ServerClassId): void {
    this.syncingFromLobby = true;
    try {
      this.local.switchHeroClass(classId);
    } finally {
      this.syncingFromLobby = false;
    }
  }

  applyServerRaidResult(classId: ServerClassId, xp: number, level: number): void {
    this.pendingResultXp = {
      classId, xp, level,
      revAtResult: this.lobbyState?.saveRev ?? 0,
    };
    this.emit();
  }

  private isOnlineConnected(): boolean {
    return Boolean(
      this.online &&
        this.lobbyState &&
        (this.lobbyState.status === 'connected' ||
          this.lobbyState.status === 'in_raid' ||
          this.lobbyState.status === 'reconnecting_raid')
    );
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const fn of this.listeners) fn(snap);
  }

  private hydrateServerSave(base: MetaSaveState, raw: Record<string, unknown>): MetaSaveState {
    const clsRaw = String(raw.active_class_id ?? raw.class ?? base.classId);
    const parsedClassId: ServerClassId = toCanonicalClassId(clsRaw);
    const classId: ServerClassId = this.optimisticClassId ?? parsedClassId;
    const isOptimisticPending = Boolean(this.optimisticClassId && this.optimisticClassId !== parsedClassId);
    // SPEC-0033 AC-5. Only legacy saves without hero profiles use account mastery.
    const rawClasses = (raw.classes ?? {}) as Record<string, Record<string, unknown>>;
    const hasProfiles = Object.keys(rawClasses).length > 0;
    const mastery = hasProfiles ? rawClasses[parsedClassId] : raw;
    let serverXp = typeof mastery?.xp === 'number' ? mastery.xp : (hasProfiles ? 0 : base.xp);
    let serverLevel = typeof mastery?.level === 'number' ? mastery.level : 1;
    if (!hasProfiles) serverLevel = Math.max(levelFromXp(serverXp, this.catalog.progression), serverLevel);
    if (this.pendingResultXp && this.pendingResultXp.classId === parsedClassId && this.pendingResultXp.xp > serverXp) {
      serverXp = this.pendingResultXp.xp;
      serverLevel = Math.max(serverLevel, this.pendingResultXp.level);
    }
    const kit = (raw.kit ?? {}) as Record<string, unknown>;
    const rawWorn = (kit.worn ?? {}) as Record<string, unknown>;
    const worn: Partial<Record<WornSlotName, MetaItemInstance | null>> = {};
    for (const slot of WORN_SLOT_ORDER) worn[slot] = parseServerItem(rawWorn[slot]);
    const rawBag = Array.isArray(kit.bag) ? kit.bag : [];
    const bag: Array<MetaItemInstance | null> = Array.from({ length: this.catalog.bagSlots }, (_, i) =>
      parseServerItem(rawBag[i])
    );
    const rawHideoutObj = (raw.hideout_stations ?? {}) as Record<string, unknown>;
    const hideoutStations = {
      vault: Number(raw.hideout_vault ?? rawHideoutObj.vault ?? base.hideoutStations.vault ?? 1),
      ward_shrine: Number(raw.hideout_ward_shrine ?? rawHideoutObj.ward_shrine ?? base.hideoutStations.ward_shrine ?? 1),
      armory_bench: Number(raw.hideout_armory_bench ?? rawHideoutObj.armory_bench ?? base.hideoutStations.armory_bench ?? 1),
      trade_post: Number(raw.hideout_trade_post ?? rawHideoutObj.trade_post ?? base.hideoutStations.trade_post ?? 1),
      apothecary: Number(raw.hideout_apothecary ?? rawHideoutObj.apothecary ?? base.hideoutStations.apothecary ?? 1),
      scout_roost: Number(raw.hideout_scout_roost ?? rawHideoutObj.scout_roost ?? base.hideoutStations.scout_roost ?? 1),
    };
    const safePocketSlots = Math.max(1, Math.min(3, Number(raw.safe_pocket_slots ?? hideoutStations.ward_shrine ?? 1)));
    const stashUpgrades = typeof raw.stash_upgrades === 'number' ? raw.stash_upgrades : 0;
    const cap = stashCapacityFor(this.catalog, stashUpgrades, hideoutStations.vault);
    const rawStash = Array.isArray(raw.stash) ? raw.stash : [];
    const stash: Array<MetaItemInstance | null> = Array.from({ length: cap }, (_, i) => parseServerItem(rawStash[i]));

    const classes = { ...base.classes };
    for (const cid of ['sword', 'archer', 'wizard'] as const) {
      const c = rawClasses[cid];
      if (c && typeof c === 'object') {
        const cWornRaw = (c.worn ?? {}) as Record<string, unknown>;
        const cWorn: Partial<Record<WornSlotName, MetaItemInstance | null>> = {};
        for (const slot of WORN_SLOT_ORDER) cWorn[slot] = parseServerItem(cWornRaw[slot]);
        const cXp = Number(c.xp ?? (cid === parsedClassId ? serverXp : 0));
        const cLv = Math.max(levelFromXp(cXp, this.catalog.progression), Number(c.level ?? 1) || 1);
        const cMastery = Math.max(cXp, Number(c.mastery_xp ?? c.masteryXp ?? cXp) || 0);
        classes[cid] = {
          classId: cid,
          level: cLv,
          xp: cXp,
          masteryXp: cMastery,
          skinId: String(c.skin_id || base.equippedSkins[cid]),
          worn: cid === parsedClassId ? { ...worn } : cWorn,
        };
      }
    }
    const parsedCls = classes[parsedClassId] ?? {
      classId: parsedClassId,
      level: serverLevel,
      xp: serverXp,
      masteryXp: serverXp,
      skinId: base.equippedSkins[parsedClassId],
      worn: { ...worn },
    };
    classes[parsedClassId] = {
      ...parsedCls,
      level: serverLevel,
      xp: serverXp,
      masteryXp: Math.max(parsedCls.masteryXp ?? 0, serverXp),
      worn: { ...worn },
    };
    const activeProfile = classes[classId];
    const xp = isOptimisticPending ? (activeProfile?.xp ?? 0) : serverXp;
    const level = isOptimisticPending ? (activeProfile?.level ?? 1) : serverLevel;
    const activeWorn = isOptimisticPending ? (activeProfile?.worn ?? {}) : worn;

    const spent: Record<string, number> = { ...base.spent };
    const rep: Record<string, number> = { ...base.rep };
    for (const m of this.catalog.merchants) {
      const sk = `spent_${m.id}`;
      const rk = `rep_${m.id}`;
      if (typeof raw[sk] === 'number') spent[m.id] = raw[sk] as number;
      if (typeof raw[rk] === 'number') rep[m.id] = raw[rk] as number;
    }

    const rawBar = Array.isArray(raw.skill_bar) ? (raw.skill_bar as string[]) : base.skillBar;
    const skillBar: [string, string, string] = [
      String(rawBar[0] ?? ''),
      String(rawBar[1] ?? ''),
      String(rawBar[2] ?? ''),
    ];
    // Guests stay restricted. For signed-in players the server decides when it supplies the flag.
    const verifiedRaider = !this.guestSession && (raw.verified_raider == null
      ? base.verifiedRaider
      : raw.verified_raider === 1 || raw.verified_raider === true);

    return {
      callsign: this.lobbyState?.you || base.callsign,
      classId,
      activeClassId: classId,
      verifiedRaider,
      gold: typeof raw.gold === 'number' ? raw.gold : base.gold,
      xp,
      level,
      skillPoints: typeof raw.skill_points === 'number' ? raw.skill_points : base.skillPoints,
      skills: Array.isArray(raw.skills) ? (raw.skills as string[]) : base.skills,
      skillBar,
      worn: activeWorn,
      bag,
      stash,
      stashUpgrades,
      safePocketSlots,
      hideoutStations,
      scoutDispatch: base.scoutDispatch,
      classes,
      prestigeRank: Number(raw.prestige_rank ?? base.prestigeRank ?? 0),
      seasonId: String(raw.season_id ?? base.seasonId ?? 's1_sunscar'),
      spent,
      rep,
      equippedSkins: base.equippedSkins,
      unlockedSkins: base.unlockedSkins,
      rev: this.lobbyState?.saveRev ?? base.rev,
    };
  }

  private hydrateServerMarket(raw: Record<string, unknown>, you: string): {
    listings: MarketListing[];
    mailbox: MarketMailboxEntry[];
  } {
    const rawList = Array.isArray(raw.listings) ? (raw.listings as Array<Record<string, unknown>>) : [];
    const listings: MarketListing[] = rawList.map((l, idx) => ({
      id: Number(l.id ?? idx + 1),
      seller: String(l.seller ?? 'raider'),
      itemId: String(l.item ?? l.itemId ?? ''),
      count: Math.max(1, Number(l.count ?? 1)),
      unitPrice: Number(l.price ?? l.unitPrice ?? 1),
      dur: Array.isArray(l.dur) && l.dur.length === 2 ? [Number(l.dur[0]), Number(l.dur[1])] : undefined,
      createdAtMs: typeof l.listed_s === 'number' ? l.listed_s * 1000 : Number(l.created ?? Date.now()),
      expiresAtMs: typeof l.ends_s === 'number' ? l.ends_s * 1000 : Number(l.expires ?? Date.now() + 86400_000),
      isMine: typeof l.own === 'boolean' ? l.own : String(l.seller ?? '') === you,
      extracted: typeof l.extracted === 'boolean' ? l.extracted : undefined,
      taxBps: typeof l.tax_bps === 'number' ? l.tax_bps : undefined,
    }));
    // Native market_view sends a flat item ID and Unix seconds. Older clients use nested items and milliseconds.
    const mail = Array.isArray(raw.mail) ? raw.mail : raw.mailbox;
    const rawMail = Array.isArray(mail) ? (mail as Array<Record<string, unknown>>) : [];
    const mailbox: MarketMailboxEntry[] = rawMail.map((m, idx) => ({
      id: Number(m.id ?? idx + 1),
      kind: typeof m.gold === 'number' && m.gold > 0 ? 'gold' : 'item',
      gold: typeof m.gold === 'number' ? m.gold : undefined,
      item: parseServerItem(typeof m.item === 'string' ? { id: m.item, count: m.count, fir: m.fir } : m.item) ?? undefined,
      note: String(m.why ?? m.note ?? 'Market delivery'),
      createdAtMs: typeof m.at_s === 'number' ? m.at_s * 1000 : Number(m.created ?? Date.now()),
    }));
    return { listings, mailbox };
  }

  getSnapshot(): MetaSnapshot {
    const snap = this.local.getSnapshot();
    if (!this.lobbyState || this.lobbyState.status === 'disconnected') {
      return {
        ...snap,
        connectionStatus: this.lobbyState?.status ?? 'disconnected',
        serverUrl: this.lobbyState?.serverUrl ?? '',
        lastError: this.lobbyState?.lastError || snap.lastError,
      };
    }

    const st = this.lobbyState;
    const hydrated = st.saveJson ? this.hydrateServerSave(snap.save, st.saveJson) : snap.save;
    const online = this.isOnlineConnected();
    const save = online ? onlineSkinOwnership(hydrated) : hydrated;
    const stashCap = stashCapacityFor(this.catalog, save.stashUpgrades, save.hideoutStations.vault);
    const stats = computeGearStats(this.catalog, save);
    const serverMarket = st.marketJson ? this.hydrateServerMarket(st.marketJson, st.you) : null;
    const me = st.squad.find((m) => m.name === st.you);
    const isNonLeaderInParty = st.squad.length > 1 && Boolean(me && !me.leader);
    const activeMap = isNonLeaderInParty && st.squadPreset ? normalizeMapId(st.squadPreset) : snap.activeMap;

    return {
      ...snap,
      ...(online ? readOnlineGoals(st.saveJson?.contracts, this.catalog) : {}),
      mode: online ? 'online' : 'offline',
      connectionStatus: st.status,
      serverUrl: st.serverUrl,
      save,
      stashCapacity: stashCap,
      stats,
      activeMap,
      squadPreset: st.squadPreset || '',
      fillSquad: st.fill,
      squad: st.squad.map((m) => ({
        name: m.name,
        ready: m.ready,
        leader: m.leader,
        classId:
          m.name === st.you && this.optimisticClassId
            ? this.optimisticClassId
            : toCanonicalClassId(m.classId || 'sword'),
      })),
      invites: [...st.invites],
      onlineRaiders: [...st.online],
      friends: st.friends.map((f) => ({ ...f })),
      friendRequestsIn: [...st.friendRequestsIn],
      friendRequestsOut: [...st.friendRequestsOut],
      queueSquads: st.queueSquads,
      queueSecondsLeft: st.queueSecondsLeft,
      market: serverMarket
        ? { listings: serverMarket.listings, mailbox: serverMarket.mailbox, sandboxUnlocked: false }
        : online ? { listings: [], mailbox: [], sandboxUnlocked: false } : snap.market,
      lastError: st.lastError || snap.lastError,
    };
  }

  subscribe(listener: (snap: MetaSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setCallsign(callsign: string): MetaActionResult {
    return this.local.setCallsign(callsign);
  }
  setActiveMap(mapId: MapId): void {
    if (this.isOnlineConnected() && this.lobbyState) {
      const me = this.lobbyState.squad.find((m) => m.name === this.lobbyState!.you);
      if (this.lobbyState.squad.length > 1 && me && !me.leader) {
        return;
      }
      this.local.setActiveMap(mapId);
      this.online!.setLobbyPreset(mapId);
      return;
    }
    this.local.setActiveMap(mapId);
  }
  setFillSquad(fill: boolean): void {
    this.local.setFillSquad(fill);
  }
  setBotConfig(cfg: BotRaidConfig): void {
    this.local.setBotConfig(cfg);
  }

  connectOnline(serverUrl: string, callsign: string, joinCode = '', lobbyToken?: string): void {
    this.pendingSyncClassId = this.local.getSnapshot().save.classId;
    this.optimisticClassId = null;
    this.syncedInitialClass = false;
    this.pendingResultXp = null;
    this.local.setCallsign(callsign);
    this.online?.connectLobby(serverUrl, callsign, joinCode, lobbyToken);
  }

  disconnectOnline(): void {
    this.pendingSyncClassId = null;
    this.optimisticClassId = null;
    this.syncedInitialClass = false;
    this.pendingResultXp = null;
    this.online?.disconnectAll();
  }

  inviteToSquad(name: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      const ok = this.online!.invite(name);
      return ok ? { ok: true, message: `Invited ${name}.` } : { ok: false, error: 'Failed to send invite.' };
    }
    return this.local.inviteToSquad(name);
  }

  acceptSquadInvite(from: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.acceptInvite(from) };
    }
    return this.local.acceptSquadInvite();
  }

  declineSquadInvite(from: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.declineInvite(from) };
    }
    return this.local.declineSquadInvite();
  }

  leaveSquad(): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.leaveSquad() };
    }
    return this.local.leaveSquad();
  }

  setQueueReady(ready: boolean, presetOverride?: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      const snap = this.getSnapshot();
      const preset = presetOverride && presetOverride.trim() ? presetOverride.trim() : snap.activeMap;
      return { ok: this.online!.setReady(ready, snap.fillSquad, preset) };
    }
    return this.local.setQueueReady(ready);
  }

  sendFriendRequest(name: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendFriendRequest(name), message: `Friend request sent to ${name}.` };
    }
    return this.local.sendFriendRequest(name);
  }

  acceptFriendRequest(name: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendFriendAccept(name) };
    }
    return this.local.acceptFriendRequest(name);
  }

  declineFriendRequest(name: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendFriendDecline(name) };
    }
    return this.local.declineFriendRequest(name);
  }

  removeFriend(name: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendFriendRemove(name) };
    }
    return this.local.removeFriend(name);
  }

  moveSlot(fromLoc: string, toLoc: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('move', { from: fromLoc, to: toLoc }) };
    }
    return this.local.moveSlot(fromLoc, toLoc);
  }

  splitOrPutSlot(fromLoc: string, toLoc: string, count: number): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('put', { from: fromLoc, to: toLoc, count }) };
    }
    return this.local.splitOrPutSlot(fromLoc, toLoc, count);
  }

  quickMove(loc: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('quick', { loc }) };
    }
    return this.local.quickMove(loc);
  }

  sortContainer(container: 'stash' | 'bag'): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('sort', { container }) };
    }
    return this.local.sortContainer(container);
  }

  takeFreeKit(): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('free_kit', {}) };
    }
    return this.local.takeFreeKit();
  }

  upgradeStash(): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('stash_upgrade', {}) };
    }
    return this.local.upgradeStash();
  }

  setClass(classId: ServerClassId): MetaActionResult {
    return this.switchHeroClass(classId);
  }

  switchHeroClass(classId: ServerClassId): MetaActionResult {
    if (this.isOnlineConnected()) {
      this.pendingSyncClassId = null;
      this.optimisticClassId = classId;
      this.syncLocalClassQuietly(classId);
      const sent = this.online!.sendAccountOp('switch_hero', { class: classId });
      return { ok: sent };
    }
    if (this.lobbyState?.status === 'connecting') {
      this.pendingSyncClassId = classId;
    }
    return this.local.switchHeroClass(classId);
  }

  ensureCharterStarterKit(): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('charter_kit', {}) };
    }
    return this.local.ensureCharterStarterKit();
  }

  scrapItem(fromLoc: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('scrap', { from: fromLoc }) };
    }
    return this.local.scrapItem(fromLoc);
  }

  upgradeHideoutStation(stationId: HideoutStationId): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('upgrade_station', { station: stationId }) };
    }
    return this.local.upgradeHideoutStation(stationId);
  }

  dispatchScoutMission(durationHours: 2 | 8): MetaActionResult { return this.local.dispatchScoutMission(durationHours); }
  claimScoutMission(): MetaActionResult { return this.local.claimScoutMission(); }
  setVerifiedRaider(verified: boolean): void {
    this.guestSession = !verified;
    this.local.setVerifiedRaider(verified);
  }

  learnSkill(nodeId: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendSkill(nodeId, true) };
    }
    return this.local.learnSkill(nodeId);
  }

  unlearnSkill(nodeId: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendSkill(nodeId, false) };
    }
    return this.local.unlearnSkill(nodeId);
  }

  resetSkills(): MetaActionResult {
    if (this.isOnlineConnected()) {
      const snap = this.getSnapshot();
      for (let i = snap.save.skills.length - 1; i >= 0; i--) {
        this.online!.sendSkill(snap.save.skills[i], false);
      }
      return { ok: true, message: 'Requested skill reset.' };
    }
    return this.local.resetSkills();
  }

  bindSkillBar(slotIndex: 0 | 1 | 2, nodeId: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      const cur = [...this.getSnapshot().save.skillBar];
      cur[slotIndex] = nodeId;
      return { ok: this.online!.sendSkillBar([cur[0], cur[1], cur[2], '', '']) };
    }
    return this.local.bindSkillBar(slotIndex, nodeId);
  }

  buyFromMerchant(vendorId: string, itemId: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('buy', { vendor: vendorId, id: itemId }) };
    }
    return this.local.buyFromMerchant(vendorId, itemId);
  }

  sellToMerchant(vendorId: string, fromLoc: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('sell', { vendor: vendorId, from: fromLoc }) };
    }
    return this.local.sellToMerchant(vendorId, fromLoc);
  }

  barterWithMerchant(vendorId: string, barterIndex: number): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('barter', { vendor: vendorId, index: barterIndex }) };
    }
    return this.local.barterWithMerchant(vendorId, barterIndex);
  }

  repairWithMerchant(vendorId: string, loc: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('repair', { vendor: vendorId, loc }) };
    }
    return this.local.repairWithMerchant(vendorId, loc);
  }

  acceptContract(contractId: string): MetaActionResult {
    if (this.isOnlineConnected()) return { ok: false, error: 'Online contracts start automatically.' };
    return this.local.acceptContract(contractId);
  }

  rerollDailyContract(slotIndex: number): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: this.online!.sendAccountOp('reroll', { slot: slotIndex }) };
    }
    return this.local.rerollDailyContract(slotIndex);
  }

  claimContract(contractId: string): MetaActionResult {
    if (this.isOnlineConnected()) return { ok: false, error: 'The server pays contracts after the raid.' };
    return this.local.claimContract(contractId);
  }

  acceptVendorTask(taskId: string): MetaActionResult {
    if (this.isOnlineConnected()) return { ok: false, error: 'Online merchant tasks start automatically.' };
    return this.local.acceptVendorTask(taskId);
  }

  claimVendorTask(taskId: string): MetaActionResult {
    if (this.isOnlineConnected()) return { ok: false, error: 'The server pays merchant rewards after the raid.' };
    return this.local.claimVendorTask(taskId);
  }

  unlockOfflineMarketSandbox(): void {
    this.local.unlockOfflineMarketSandbox();
  }

  refreshMarket(query = '{}'): void {
    if (this.isOnlineConnected()) {
      this.online!.sendMarketQuery(query);
    } else {
      this.local.refreshMarket();
    }
  }

  // The lobby replies to a trade with a save only. Queue a view request behind it on the same ordered socket.
  private sendMarketOp(op: string, args: Record<string, unknown>): MetaActionResult {
    const ok = this.online!.sendAccountOp(op, args);
    if (ok) this.online!.sendMarketQuery();
    return { ok };
  }

  buyMarketListing(listingId: number, count: number): MetaActionResult {
    if (this.isOnlineConnected()) {
      const listing = this.getSnapshot().market.listings.find((l) => l.id === listingId);
      return this.sendMarketOp('market_buy', { listing: listingId, count, price_seen: listing?.unitPrice ?? 0 });
    }
    return this.local.buyMarketListing(listingId, count);
  }

  listStashItem(fromLoc: string, unitPrice: number, count: number): MetaActionResult {
    if (this.isOnlineConnected()) {
      return this.sendMarketOp('market_list', { from: fromLoc, price: unitPrice, count });
    }
    return this.local.listStashItem(fromLoc, unitPrice, count);
  }

  cancelMarketListing(listingId: number): MetaActionResult {
    if (this.isOnlineConnected()) {
      return this.sendMarketOp('market_cancel', { listing: listingId });
    }
    return this.local.cancelMarketListing(listingId);
  }

  claimMarketMailbox(): MetaActionResult {
    if (this.isOnlineConnected()) {
      return this.sendMarketOp('market_claim', {});
    }
    return this.local.claimMarketMailbox();
  }

  settleRaid(input: RaidSettlementInput, onlineRaid = this.isOnlineConnected()): RaidSettlementReport {
    const serverClass = playerClassToServer(input.classId);
    // The raid retains its source even if the socket has dropped. An online
    // result is presentation only. The lobby alone updates the online account.
    if (onlineRaid) {
      const { outcome, mapId, elapsedSec, kills, playerKills, damageDealt } = input;
      return {
        outcome, mapId, classId: serverClass, elapsedSec, kills, playerKills, damageDealt,
        serverResult: 'pending', xpEarned: 0, xpBefore: 0, xpAfter: 0, levelBefore: 1, levelAfter: 1,
        skillPointsGained: 0, durabilityWorn: false, contractUpdates: [], goldValueKept: 0,
        keptItems: [], safePocketItems: [], lostItems: [],
      };
    }
    if (this.local.getSnapshot().save.classId !== serverClass) {
      this.syncLocalClassQuietly(serverClass);
    }
    return this.local.settleRaid(input);
  }

  clearSettlement(): void {
    this.local.clearSettlement();
  }

  updateSettings(patch: Partial<UserSettings>): void {
    this.local.updateSettings(patch);
  }

  resetSettings(): void {
    this.local.resetSettings();
  }

  equipSkin(skinId: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      // Online ownership = starter skins only until the server owns skins (SPEC-0016 §8).
      const def = getSkinById(skinId);
      if (def && def.source !== 'starter') {
        return { ok: false, error: `${def.name} is not yours yet. ${skinAcquireHint(def.source)}` };
      }
    }
    return this.local.equipSkin(skinId);
  }

  purchaseCosmetic(cosmeticId: string): MetaActionResult {
    if (this.isOnlineConnected()) {
      return { ok: false, error: 'The Store opens later.' };
    }
    return this.local.purchaseCosmetic(cosmeticId);
  }
}
