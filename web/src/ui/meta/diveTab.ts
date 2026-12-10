import { serverClassToPlayer, xpProgressInLevel } from '../../meta/catalog';
import { getSkinById, resolveEquippedSkinId } from '../../meta/skinsCatalog';
import {
  MAP_DEFS,
  type MapId,
  type MetaBackend,
  type MetaSnapshot,
  type MetaTabId,
  type QueueModeId,
  type SquadMemberView,
} from '../../meta/types';
import { type ServerAuthInfo, SupabaseAuthController } from '../../sim/supabaseAuth';
import type { BotDifficulty, PlayerClassId } from '../../sim/types';
import { heroSplashUrl, mapArtUrl } from '../art';
import { renderHeroCrestSvg, UI_ICONS } from '../icons';
import { OnlineAuthBar } from '../onlineAuthBar';
import {
  buildDiveOnlinePanel,
  isSquadActivelyQueued,
  resolvePartyMemberStatus,
} from './diveOnlinePanel';
import { buildHeroSwitcherBar } from './heroSwitcher';

export interface DiveTabCallbacks {
  defaultServerUrl: string;
  autoOpenOnline: boolean;
  auth?: SupabaseAuthController;
  initialServerAuth?: ServerAuthInfo;
  onConnectWithAuth?: (opts?: { serverUrl?: string; joinCode?: string; ensureGuest?: boolean }) => Promise<void>;
  onDiscoverAuth?: (url: string) => Promise<ServerAuthInfo>;
  onAuthChanged?: () => void;
  onMapChange: (mapId: MapId) => void;
  onLaunchClass: (cid: PlayerClassId) => void;
  onSwitchTab: (tab: MetaTabId) => void;
  onChangeClassStep: () => void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class DiveTabView {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private readonly cb: DiveTabCallbacks;
  private readonly auth: SupabaseAuthController;
  private readonly authBar: OnlineAuthBar;
  private serverAuth: ServerAuthInfo;
  private authBusy = false;
  private mapPickerOpen = false;
  private onlineExpanded: boolean;
  private serverUrlDraft: string;
  private joinCodeDraft = '';
  private onlineError = '';
  private onlineNotice = '';
  private invalidOnlineField: 'url' | 'code' | null = null;
  private invitedTargets = new Set<string>();
  private queueMode: QueueModeId = 'trios';
  private lastDiscoveredUrl = '';
  private lastSig = '';

  constructor(backend: MetaBackend, cb: DiveTabCallbacks) {
    this.backend = backend;
    this.cb = cb;
    this.onlineExpanded = cb.autoOpenOnline;
    this.serverUrlDraft = cb.defaultServerUrl;
    this.auth = cb.auth ?? new SupabaseAuthController();
    this.serverAuth = cb.initialServerAuth ?? { mode: 'local_token', supabaseUrl: null, supabaseAnonKey: null, httpOrigin: '' };
    let initializing = true;
    this.authBar = new OnlineAuthBar(this.auth, {
      onStatusChange: (opts) => {
        this.authBar.setBusy(Boolean(opts.busy));
        if (opts.error) {
          this.onlineError = opts.error;
          this.onlineNotice = '';
        } else if (opts.notice) {
          this.onlineNotice = opts.notice;
          this.onlineError = '';
        }
        if (!initializing) this.cb.onAuthChanged?.();
        this.lastSig = '';
        if (!initializing) this.render(this.backend.getSnapshot());
      },
      onVerifiedChange: (verified) => {
        if (this.backend.getSnapshot().save.verifiedRaider !== verified) {
          this.backend.setVerifiedRaider(verified);
        }
        if (!initializing) this.cb.onAuthChanged?.();
      },
      onAuthenticated: async () => {
        const targetUrl = (this.serverUrlDraft || this.backend.getSnapshot().serverUrl).trim();
        if (targetUrl && this.cb.onConnectWithAuth) {
          await this.cb.onConnectWithAuth({ serverUrl: targetUrl });
        }
      },
      onSignedOut: () => {
        this.backend.disconnectOnline();
        this.cb.onAuthChanged?.();
      },
    });
    if (this.serverAuth.mode === 'supabase') {
      this.authBar.setServerAuth(this.serverAuth);
    }
    initializing = false;
    this.element = el('div', 'meta-page meta-dive-hall-page');
    if (cb.autoOpenOnline && !cb.onDiscoverAuth) void this.maybeDiscoverAuth(this.serverUrlDraft);
  }

  getServerUrl(): string {
    return this.serverUrlDraft || this.backend.getSnapshot().serverUrl;
  }

  syncServerAuth(info: ServerAuthInfo): void {
    this.serverAuth = info;
    this.authBar.setServerAuth(info);
    this.lastSig = '';
  }

  setAuthBusy(busy: boolean): void {
    this.authBusy = busy;
    this.authBar.setBusy(busy);
    this.lastSig = '';
  }

  setOnlineError(err: string): void {
    this.onlineError = err;
    if (err) this.onlineNotice = '';
    this.lastSig = '';
  }

  setOnlineNotice(notice: string): void {
    this.onlineNotice = notice;
    if (notice) this.onlineError = '';
    this.lastSig = '';
  }

  invalidate(): void {
    this.lastSig = '';
  }

  private async maybeDiscoverAuth(url: string, sameHostOnly = false): Promise<void> {
    const clean = url.trim();
    if (!clean || clean === this.lastDiscoveredUrl) return;
    if (sameHostOnly && typeof window !== 'undefined' && !clean.includes(window.location.host)) return;
    this.lastDiscoveredUrl = clean;
    const info = this.cb.onDiscoverAuth ? await this.cb.onDiscoverAuth(clean) : await this.auth.discoverServerAuth(clean);
    this.syncServerAuth(info);
    this.render(this.backend.getSnapshot());
  }

  hasOpenSubModal(): boolean {
    return this.mapPickerOpen || this.onlineExpanded;
  }

  closeSubModal(): boolean {
    if (this.mapPickerOpen || this.onlineExpanded) {
      this.mapPickerOpen = false;
      this.onlineExpanded = false;
      this.lastSig = '';
      this.render(this.backend.getSnapshot());
      return true;
    }
    return false;
  }

  render(snap: MetaSnapshot): void {
    const connected =
      snap.connectionStatus === 'connected' ||
      snap.connectionStatus === 'in_raid' ||
      snap.connectionStatus === 'reconnecting_raid';
    if (snap.mode === 'online' && snap.squadPreset) {
      const meSync = snap.squad.find((m) => m.name === snap.save.callsign);
      const isNonLeaderSync = snap.squad.length > 1 && Boolean(meSync && !meSync.leader);
      if (isNonLeaderSync) {
        if (snap.squadPreset.endsWith('_solos')) this.queueMode = 'solos';
        else if (snap.squadPreset.endsWith('_trios')) this.queueMode = 'trios';
      }
    }
    if (!connected) {
      this.invitedTargets.clear();
    } else {
      const squadSet = new Set(snap.squad.map((m) => m.name.toLowerCase()));
      const onlineSet = new Set(snap.onlineRaiders.map((n) => n.toLowerCase()));
      for (const t of [...this.invitedTargets]) {
        if (squadSet.has(t) || !onlineSet.has(t)) this.invitedTargets.delete(t);
      }
    }

    const sig = JSON.stringify({
      m: snap.mode,
      cs: snap.connectionStatus,
      rev: snap.save.rev,
      xp: snap.save.xp,
      lv: snap.save.level,
      clv: Object.values(snap.save.classes ?? {}).map((c) => `${c.classId}:${c.level}:${c.xp}:${c.masteryXp}`),
      cls: snap.save.classId,
      vr: snap.save.verifiedRaider,
      skin: resolveEquippedSkinId(snap.save.classId, snap.save.equippedSkins),
      map: snap.activeMap,
      sp: snap.squadPreset ?? '',
      qm: this.queueMode,
      fill: snap.fillSquad,
      bots: snap.botConfig,
      sq: snap.squad,
      inv: snap.invites,
      onl: snap.onlineRaiders,
      q: [snap.queueSquads, snap.queueSecondsLeft],
      mp: this.mapPickerOpen,
      oe: this.onlineExpanded,
      am: this.serverAuth.mode,
      ab: this.authBusy,
      err: this.onlineError || snap.lastError,
      not: this.onlineNotice,
      uid: this.auth.getSession()?.user.id ?? null,
      invF: this.invalidOnlineField,
      invOut: [...this.invitedTargets].sort(),
      c: snap.contracts.map((x) => `${x.def.id}:${x.progress}:${x.claimed}`),
    });
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const focusedId = (document.activeElement as HTMLInputElement | null)?.id ?? '';
    this.element.innerHTML = '';

    const hallGrid = el('div', 'cm-hall-layout');
    const leftCol = el('div', 'cm-hall-left');
    leftCol.append(this.buildKitSummaryCard(snap), this.buildOnlinePanel(snap));

    const centerCol = this.buildLineupColumn(snap);
    const rightCol = el('div', 'cm-hall-right');
    rightCol.append(this.buildContractsPanel(snap), this.buildExpeditionCard(snap));

    hallGrid.append(leftCol, centerCol, rightCol);
    this.element.append(hallGrid);

    const activeMapDef = MAP_DEFS.find((m) => m.id === snap.activeMap) ?? MAP_DEFS[0];
    const clsMeta = this.backend.catalog.classes[snap.save.classId];
    const bottomBar = el('div', 'dive-bottom-strip');
    const bottomMeta = el(
      'div',
      'dive-bottom-meta',
      `${clsMeta.label} · ${activeMapDef.name} · Safe Pocket ${snap.save.safePocketSlots} slot(s) · ${
        snap.mode === 'online'
          ? 'Online Lobby'
          : `${snap.botConfig.allyCount} Ally / ${snap.botConfig.rivalCount} Rival Bots (${snap.botConfig.difficulty})`
      }`
    );
    const bottomActions = el('div', 'dive-bottom-actions');
    const changeClsBtn = el('button', 'pill-btn', 'Class Overview');
    changeClsBtn.type = 'button';
    changeClsBtn.id = 'dive-change-class-btn';
    changeClsBtn.addEventListener('click', () => this.cb.onChangeClassStep());

    const quickDiveBtn = el('button', 'action-btn dive-quick-btn');
    quickDiveBtn.type = 'button';
    quickDiveBtn.id = 'dive-quick-btn';
    quickDiveBtn.innerHTML = `${UI_ICONS.lightning(14)}<span>Quick Dive (${activeMapDef.name})</span>`;
    quickDiveBtn.addEventListener('click', () => this.launchCurrentHero(snap));

    bottomActions.append(changeClsBtn, quickDiveBtn);
    bottomBar.append(bottomMeta, bottomActions);
    this.element.append(bottomBar);

    if (this.mapPickerOpen) {
      this.element.append(this.buildMapPickerModal(snap));
    }

    if (focusedId) {
      (this.element.querySelector(`#${focusedId}`) as HTMLInputElement | null)?.focus();
    }
  }

  private launchCurrentHero(snap: MetaSnapshot): void {
    if (!snap.save.worn.weapon || !snap.save.worn.body) {
      this.backend.ensureCharterStarterKit();
    }
    this.cb.onLaunchClass(serverClassToPlayer(snap.save.classId));
  }

  private buildKitSummaryCard(snap: MetaSnapshot): HTMLElement {
    const card = el('div', 'meta-card cm-kit-card');
    const head = el('div', 'meta-card-head-row');
    head.append(
      el('span', 'meta-card-head', 'KIT & DURABILITY LIVES'),
      el('span', `hh-bracket bracket-${snap.stats.riskBracket.toLowerCase()}`, snap.stats.riskBracket.toUpperCase())
    );
    card.append(head);

    const stats = el('div', 'hh-stats-grid');
    stats.innerHTML = `
      <div><span>Gear Score</span><strong>${snap.stats.gearScore}</strong></div>
      <div><span>Gold at Risk</span><strong>${snap.stats.riskGold}g</strong></div>
      <div><span>Carry Load</span><strong>${(snap.stats.carriedGrams / 1000).toFixed(1)}kg</strong></div>
      <div><span>Safe Pocket</span><strong>${snap.save.safePocketSlots} Slot(s)</strong></div>
    `;
    card.append(stats);

    if (!snap.save.worn.weapon || !snap.save.worn.body) {
      const charter = el('div', 'charter-guarantee-chip', 'Charter Starter Kit (0g) auto-equips at Dive!');
      card.append(charter);
    }

    if (snap.stats.brokenSlots.length > 0) {
      const warn = el('div', 'meta-warn-box');
      warn.innerHTML = `<span>⚠ Shattered (0 Lives): ${snap.stats.brokenSlots.join(', ')}</span>`;
      const fixBtn = el('button', 'pill-btn active', 'Scrap / Replace');
      fixBtn.type = 'button';
      fixBtn.addEventListener('click', () => this.cb.onSwitchTab('inventory'));
      warn.append(fixBtn);
      card.append(warn);
    }

    const invBtn = el('button', 'pill-btn', 'Open Shared Vault & Kit →');
    invBtn.type = 'button';
    invBtn.addEventListener('click', () => this.cb.onSwitchTab('inventory'));
    card.append(invBtn);
    return card;
  }

  private buildLineupColumn(snap: MetaSnapshot): HTMLElement {
    const col = el('div', 'cm-hall-lineup');
    col.append(buildHeroSwitcherBar(this.backend, snap));

    const xp = xpProgressInLevel(snap.save.xp, this.backend.catalog.progression);
    const clsMeta = this.backend.catalog.classes[snap.save.classId];
    const weaponDef = snap.save.worn.weapon ? this.backend.catalog.items.get(snap.save.worn.weapon.id) : null;
    const equippedSkinId = resolveEquippedSkinId(snap.save.classId, snap.save.equippedSkins);
    const equippedSkin = getSkinById(equippedSkinId);

    const lineupRow = el('div', 'cm-lineup-row');
    const others = snap.squad.filter((m) => m.name !== snap.save.callsign);
    const isOnline = snap.mode === 'online';
    const squadQueued = isOnline && isSquadActivelyQueued(snap.squad, snap.connectionStatus);
    const me = snap.squad.find((m) => m.name === snap.save.callsign);

    const makeMateSlot = (slotIdx: number, mate?: SquadMemberView) => {
      const mateStatus = mate
        ? resolvePartyMemberStatus(mate.ready, squadQueued, snap.connectionStatus)
        : null;
      const fig = el(
        'div',
        `cm-lineup-member mate${mate ? ` filled ${mateStatus?.cssClass ?? ''}` : ' empty'}`
      );
      const mateCls = mate?.classId ? this.backend.catalog.classes[mate.classId]?.label ?? 'Swordmaster' : '';
      const subText = mate
        ? mateCls
        : snap.mode === 'offline' && slotIdx <= snap.botConfig.allyCount
          ? `Bot Ally (${snap.botConfig.difficulty})`
          : snap.fillSquad ? 'Open · Bot-Fill' : 'Empty Slot';
      const statusBadgeHtml =
        mate && mateStatus && isOnline
          ? `<div class="cm-np-status"><span class="party-status-badge ${mateStatus.cssClass}">${mateStatus.label}</span></div>`
          : '';
      const mateGlyph = mate
        ? renderHeroCrestSvg(mate.classId ?? 'sword', undefined, 58)
        : snap.mode === 'offline' && slotIdx <= snap.botConfig.allyCount
          ? UI_ICONS.botAlly(34)
          : '<span class="cm-open-plus">+</span>';
      fig.innerHTML = `
        <div class="cm-figure-stage mate"><div class="cm-figure-glyph">${mateGlyph}</div><div class="cm-ground-shadow"></div></div>
        <div class="cm-nameplate"><div class="cm-np-name">${mate ? `${mate.leader ? '★ ' : ''}${mate.name}` : `Squad Slot ${slotIdx + 1}`}</div><div class="cm-np-role">${subText}</div>${statusBadgeHtml}</div>
      `;
      return fig;
    };

    const myStatus = isOnline
      ? resolvePartyMemberStatus(Boolean(me?.ready), squadQueued, snap.connectionStatus)
      : null;
    const heroFig = el('div', `cm-lineup-member player${myStatus ? ` ${myStatus.cssClass}` : ''}`);
    if (equippedSkin) {
      heroFig.style.setProperty('--hero-skin-accent', equippedSkin.palette.accent);
      heroFig.style.setProperty('--hero-skin-glow', equippedSkin.palette.emissiveTint);
    }
    const heroStatusHtml = myStatus
      ? `<div class="cm-np-status"><span class="party-status-badge ${myStatus.cssClass}">${myStatus.label}</span></div>`
      : '';
    const masteryLabel = xp.isMax
      ? `${clsMeta.label} · Mastery Lv ${xp.level}/20 (MAX)`
      : `${clsMeta.label} · Mastery Lv ${xp.level}/20 (${xp.current}/${xp.needed} XP)`;
    heroFig.innerHTML = `
      <div class="cm-figure-stage player has-art">
        <img class="cm-hero-art" src="${heroSplashUrl(snap.save.classId)}" alt="" draggable="false" />
        <div class="cm-hero-shade"></div>
        <div class="cm-hero-crest" title="Equipped skin crest">${renderHeroCrestSvg(snap.save.classId, equippedSkinId, 46)}</div>
        <div class="cm-hero-chips">
          <div class="cm-skin-chip">${equippedSkin?.name ?? 'Charter Vanguard'}</div>
          <div class="cm-weapon-chip">${weaponDef ? weaponDef.name : 'Free Charter Kit (0g)'}</div>
        </div>
      </div>
      <div class="cm-nameplate player">
        <div class="cm-np-name">${snap.save.callsign}</div>
        <div class="cm-np-role">${masteryLabel}</div>
        <div class="cm-np-xp"><div style="width:${xp.pct}%"></div></div>
        ${heroStatusHtml}
      </div>
    `;
    const skinLinkBtn = el('button', 'cm-locker-shortcut');
    skinLinkBtn.type = 'button';
    skinLinkBtn.innerHTML = `${UI_ICONS.wardrobe(13)}<span>Customize Skin</span>`;
    skinLinkBtn.addEventListener('click', () => this.cb.onSwitchTab('skins'));
    heroFig.append(skinLinkBtn);

    lineupRow.append(makeMateSlot(1, others[0]), heroFig, makeMateSlot(2, others[1]));
    col.append(lineupRow);

    if (snap.squad.length > 1 || snap.mode === 'online') {
      const leaveBtn = el('button', 'pill-btn', 'Leave Squad');
      leaveBtn.type = 'button';
      leaveBtn.addEventListener('click', () => this.backend.leaveSquad());
      col.append(leaveBtn);
    }
    return col;
  }

  private buildContractsPanel(snap: MetaSnapshot): HTMLElement {
    const panel = el('div', 'meta-card cm-contracts-card');
    const done = snap.contracts.filter((c) => c.completed || c.claimed).length;
    const head = el('div', 'cm-panel-head');
    head.append(el('span', 'cm-panel-title', 'Your Contracts'), el('span', 'cm-panel-chip', `Done ${done}/${snap.contracts.length}`));
    panel.append(head);

    const list = el('div', 'cm-contracts-list');
    for (const c of snap.contracts.slice(0, 3)) {
      const pct = Math.min(100, Math.round((c.progress / Math.max(1, c.def.n)) * 100));
      const row = el('div', 'cm-contract-row');
      row.innerHTML = `
        <div class="cm-cr-title">${c.def.title}</div>
        <div class="cm-cr-meta"><span>${c.claimed ? 'Claimed' : c.completed ? 'Ready' : c.def.cadence.toUpperCase()}</span><strong>${c.progress}/${c.def.n}</strong></div>
        <div class="hc-bar"><div style="width:${pct}%"></div></div>
      `;
      list.append(row);
    }
    panel.append(list);
    const foot = el('div', 'cm-panel-foot');
    foot.append(el('span', 'online-dim', `${Math.max(0, snap.contracts.length - done)} Still Open`));
    const link = el('button', 'cm-link-btn', 'Open Contracts →');
    link.type = 'button';
    link.addEventListener('click', () => this.cb.onSwitchTab('merchants'));
    foot.append(link);
    panel.append(foot);
    return panel;
  }

  private buildExpeditionCard(snap: MetaSnapshot): HTMLElement {
    const card = el('div', 'meta-card cm-expedition-card');
    const activeMapDef = MAP_DEFS.find((m) => m.id === snap.activeMap) ?? MAP_DEFS[0];
    const me = snap.squad.find((m) => m.name === snap.save.callsign);

    card.append(el('div', 'cm-exp-tick'), el('div', 'cm-exp-heading', 'Expedition'));

    const isLockedByLeader = snap.mode === 'online' && snap.squad.length > 1 && Boolean(me && !me.leader);

    // Destination row ("Selected Map ◆ <Map Name>") — opens Map Picker modal; only the party leader picks online
    const destBtn = el('button', `cm-dest-row has-art${isLockedByLeader ? ' locked' : ''}`);
    destBtn.type = 'button';
    destBtn.id = 'dive-select-map-btn';
    destBtn.disabled = isLockedByLeader;
    destBtn.title = isLockedByLeader ? 'Party Leader selects map' : 'Choose destination map';
    destBtn.innerHTML = `
      <img class="cm-dest-art" src="${mapArtUrl(activeMapDef.id)}" alt="" draggable="false" />
      <span class="cm-dest-shade"></span>
      <span class="cm-dest-text">
        <span class="cm-dest-cap">${isLockedByLeader ? 'Party Leader selects map' : 'Selected Map'}</span>
        <span class="cm-dest-val"><span class="cm-diamond">◆</span> ${activeMapDef.name}</span>
      </span>
      ${isLockedByLeader ? '' : '<span class="cm-dest-change">Change ▸</span>'}
    `;
    destBtn.addEventListener('click', () => {
      if (isLockedByLeader) return;
      this.mapPickerOpen = true;
      this.lastSig = '';
      this.render(this.backend.getSnapshot());
    });
    card.append(destBtn, el('div', 'cm-dest-sub', `${activeMapDef.tierLabel} · ${activeMapDef.extractNote}`));

    const qRow = el('div', 'cm-bot-row');
    qRow.append(el('span', 'meta-lbl', 'QUEUE'));
    const qPills = el('div', 'bot-pill-row');
    for (const [qm, lbl] of [['solos', 'Solos · 12p'], ['trios', 'Trios · 4–5×3']] as const) {
      const qb = el('button', `pill-btn${this.queueMode === qm ? ' active' : ''}`, lbl);
      qb.type = 'button';
      qb.disabled = isLockedByLeader;
      qb.addEventListener('click', () => {
        if (isLockedByLeader) return;
        this.queueMode = qm;
        if (snap.mode === 'online') {
          this.backend.setActiveMap(activeMapDef.id);
        }
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      qPills.append(qb);
    }
    qRow.append(qPills);
    card.append(qRow);

    const fillRow = el('label', 'dive-toggle-row');
    const fillCb = document.createElement('input');
    fillCb.type = 'checkbox';
    const allowFill = this.queueMode !== 'solos' && activeMapDef.allowBotFill !== false;
    fillCb.checked = allowFill && snap.fillSquad;
    fillCb.disabled = !allowFill || isLockedByLeader;
    fillCb.addEventListener('change', () => this.backend.setFillSquad(fillCb.checked));
    fillRow.append(fillCb, el('span', '', this.queueMode === 'solos' ? 'Solos Queue (No Squad Fill)' : activeMapDef.allowBotFill === false ? 'High-Risk (Zero Bot-Fill)' : 'Fill Squad (Online / Bot-Fill)'));
    card.append(fillRow);

    if (snap.mode === 'offline') {
      const botCompact = el('div', 'cm-bot-compact');
      const addMini = (label: string, opts: Array<{ t: string; active: boolean; click: () => void }>) => {
        const r = el('div', 'cm-bot-row');
        r.append(el('span', 'meta-lbl', label));
        const g = el('div', 'bot-pill-row');
        for (const o of opts) {
          const b = el('button', `pill-btn${o.active ? ' active' : ''}`, o.t);
          b.type = 'button';
          b.addEventListener('click', o.click);
          g.append(b);
        }
        r.append(g);
        botCompact.append(r);
      };
      addMini('ALLIES', [0, 1, 2, 3].map((n) => ({ t: String(n), active: snap.botConfig.allyCount === n, click: () => this.backend.setBotConfig({ ...snap.botConfig, allyCount: n }) })));
      addMini('RIVALS', [0, 2, 4, 6].map((n) => ({ t: String(n), active: snap.botConfig.rivalCount === n, click: () => this.backend.setBotConfig({ ...snap.botConfig, rivalCount: n }) })));
      addMini('SKILL', (['easy', 'normal', 'hard'] as BotDifficulty[]).map((d) => ({ t: d[0].toUpperCase() + d.slice(1), active: snap.botConfig.difficulty === d, click: () => this.backend.setBotConfig({ ...snap.botConfig, difficulty: d }) })));
      card.append(botCompact);
    } else {
      const squadQueued = isSquadActivelyQueued(snap.squad, snap.connectionStatus);
      const readyCount = snap.squad.filter((m) => m.ready).length;
      if (squadQueued) {
        card.append(
          el(
            'div',
            'online-queue-status status-queued',
            `QUEUED · Searching Match (${Math.max(1, snap.queueSquads)} squad(s) · Bot-fill ${snap.queueSecondsLeft}s)`
          )
        );
      } else if (snap.squad.length > 0) {
        card.append(
          el(
            'div',
            `online-queue-status ${readyCount === snap.squad.length ? 'status-ready' : 'status-not-ready'}`,
            `PARTY: ${readyCount}/${snap.squad.length} READY${snap.queueSquads > 0 ? ` · ${snap.queueSquads} squad(s) queued` : ''}`
          )
        );
      } else if (snap.queueSquads > 0) {
        card.append(
          el('div', 'online-queue-status', `Queue: ${snap.queueSquads} squad(s) · Bot-fill in ${snap.queueSecondsLeft}s`)
        );
      }
    }

    const needsVerified = Boolean(activeMapDef.verifiedRaiderRequired && snap.mode === 'online' && !snap.save.verifiedRaider);
    const readyPreset = `${activeMapDef.id}_${this.queueMode}`;
    const playBtn = el('button', 'action-btn cm-play-btn',
      needsVerified ? 'Verified Raider Required (Sign In / Link Account)' : snap.mode === 'online' ? (me?.ready ? 'Cancel Ready' : 'Ready & Queue') : `Dive · ${activeMapDef.name}`
    );
    playBtn.type = 'button';
    playBtn.id = 'dive-launch-btn';
    playBtn.disabled = needsVerified;
    playBtn.addEventListener('click', () => {
      if (needsVerified) return;
      if (!snap.save.worn.weapon || !snap.save.worn.body) this.backend.ensureCharterStarterKit();
      if (snap.mode === 'online') this.backend.setQueueReady(!me?.ready, readyPreset);
      else this.cb.onLaunchClass(serverClassToPlayer(snap.save.classId));
    });
    card.append(playBtn);
    return card;
  }

  private buildMapPickerModal(snap: MetaSnapshot): HTMLElement {
    const backdrop = el('div', 'meta-modal-backdrop');
    backdrop.id = 'map-picker-modal';
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) this.closeSubModal(); });
    const card = el('div', 'meta-card map-picker-modal-card');
    const head = el('div', 'meta-card-head-row');
    head.append(el('span', 'meta-card-head', 'CHOOSE DESTINATION'));
    const closeBtn = el('button', 'pill-btn', '× Close (Esc)');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.closeSubModal());
    head.append(closeBtn);
    card.append(head);

    const grid = el('div', 'dive-map-grid');
    for (const m of MAP_DEFS) {
      const selected = snap.activeMap === m.id;
      const btn = el('button', `dive-map-card${selected ? ' selected' : ''}`);
      btn.type = 'button';
      btn.dataset.mapId = m.id;
      btn.innerHTML = `
        <div class="dm-art">
          <img src="${mapArtUrl(m.id)}" alt="" draggable="false" loading="lazy" />
          <span class="dm-tier">${m.tierLabel}</span>
          ${selected ? '<span class="dm-selected-tag">✓ Selected</span>' : ''}
        </div>
        <div class="dm-body">
          <div class="dm-head">
            <span class="dm-name">${m.name}</span>
          </div>
          <div class="dm-sub">${m.subtitle}</div>
          <div class="dm-desc">${m.description}</div>
          <div class="dm-foot"><span>Gear: <strong>${m.recommendedGear}</strong></span><span>${m.extractNote}</span></div>
        </div>
      `;
      btn.addEventListener('click', () => {
        const meNow = snap.squad.find((s) => s.name === snap.save.callsign);
        if (snap.mode === 'online' && snap.squad.length > 1 && meNow && !meNow.leader) {
          this.closeSubModal();
          return;
        }
        this.backend.setActiveMap(m.id);
        this.cb.onMapChange(m.id);
        this.closeSubModal();
      });
      grid.append(btn);
    }
    card.append(grid);
    backdrop.append(card);
    return backdrop;
  }

  private buildOnlinePanel(snap: MetaSnapshot): HTMLElement {
    return buildDiveOnlinePanel({
      backend: this.backend,
      snap,
      authBar: this.authBar,
      serverAuth: this.serverAuth,
      onlineExpanded: this.onlineExpanded,
      serverUrlDraft: this.serverUrlDraft,
      joinCodeDraft: this.joinCodeDraft,
      authBusy: this.authBusy,
      onlineError: this.onlineError,
      onlineNotice: this.onlineNotice,
      invalidOnlineField: this.invalidOnlineField,
      invitedTargets: this.invitedTargets,
      onToggleExpanded: () => {
        this.onlineExpanded = !this.onlineExpanded;
        if (this.onlineExpanded) void this.maybeDiscoverAuth(this.serverUrlDraft || snap.serverUrl, true);
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      },
      onServerUrlInput: (val) => {
        this.serverUrlDraft = val;
      },
      onJoinCodeInput: (val) => {
        this.joinCodeDraft = val;
      },
      onClearValidation: () => {
        if (this.onlineError) {
          this.onlineError = '';
          this.invalidOnlineField = null;
        }
      },
      onSubmitConnect: async (serverUrl, joinCode) => {
        if (this.authBusy) return;
        if (!serverUrl) {
          this.onlineError = 'Enter a server URL.';
          this.invalidOnlineField = 'url';
          this.render(this.backend.getSnapshot());
          return;
        }
        if (serverUrl !== this.lastDiscoveredUrl) await this.maybeDiscoverAuth(serverUrl);
        if (this.serverAuth.mode !== 'supabase' && !joinCode) {
          this.onlineError = 'Join code is required.';
          this.invalidOnlineField = 'code';
          this.render(this.backend.getSnapshot());
          return;
        }
        this.onlineError = '';
        this.onlineNotice = '';
        this.invalidOnlineField = null;
        if (this.cb.onConnectWithAuth) {
          try {
            await this.cb.onConnectWithAuth({ serverUrl, joinCode, ensureGuest: true });
          } catch (err) {
            this.onlineError = err instanceof Error ? err.message : String(err);
            this.render(this.backend.getSnapshot());
          }
          return;
        }
        this.backend.connectOnline(serverUrl, snap.save.callsign, joinCode);
      },
      onDisconnect: () => {
        this.onlineError = '';
        this.invalidOnlineField = null;
        this.backend.disconnectOnline();
      },
      onInviteSent: (targetLower) => {
        this.invitedTargets.add(targetLower);
        this.render(this.backend.getSnapshot());
      },
    });
  }
}
