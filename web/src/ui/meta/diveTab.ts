import { serverClassToPlayer, xpProgressInLevel } from '../../meta/catalog';
import { getSkinById, resolveEquippedSkinId } from '../../meta/skinsCatalog';
import {
  MAP_DEFS,
  type MapId,
  type MetaBackend,
  type MetaSnapshot,
  type MetaTabId,
  type QueueModeId,
} from '../../meta/types';
import { type ServerAuthInfo, SupabaseAuthController } from '../../sim/supabaseAuth';
import type { BotDifficulty, PlayerClassId } from '../../sim/types';
import { renderHeroCrestSvg, UI_ICONS } from '../icons';
import { OnlineAuthBar } from '../onlineAuthBar';
import { buildHeroSwitcherBar } from './heroSwitcher';

export interface DiveTabCallbacks {
  defaultServerUrl: string;
  autoOpenOnline: boolean;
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
  private serverAuth: ServerAuthInfo = { mode: 'local_token', supabaseUrl: null, supabaseAnonKey: null, httpOrigin: '' };
  private authBusy = false;
  private mapPickerOpen = false;
  private onlineExpanded: boolean;
  private serverUrlDraft: string;
  private joinCodeDraft = '';
  private onlineError = '';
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
    this.auth = new SupabaseAuthController();
    this.authBar = new OnlineAuthBar(this.auth, {
      onStatusChange: (opts) => {
        this.authBar.setBusy(Boolean(opts.busy));
        if (opts.error) this.onlineError = opts.error;
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      },
      onVerifiedChange: (verified) => {
        if (this.backend.getSnapshot().save.verifiedRaider !== verified) {
          this.backend.setVerifiedRaider(verified);
        }
      },
    });
    this.element = el('div', 'meta-page meta-dive-hall-page');
    if (cb.autoOpenOnline) void this.maybeDiscoverAuth(this.serverUrlDraft);
  }

  private async maybeDiscoverAuth(url: string, sameHostOnly = false): Promise<void> {
    const clean = url.trim();
    if (!clean || clean === this.lastDiscoveredUrl) return;
    if (sameHostOnly && typeof window !== 'undefined' && !clean.includes(window.location.host)) return;
    this.lastDiscoveredUrl = clean;
    const info = await this.auth.discoverServerAuth(clean);
    this.serverAuth = info;
    this.authBar.setServerAuth(info);
    this.lastSig = '';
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
    const connected = snap.connectionStatus === 'connected' || snap.connectionStatus === 'in_raid';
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
      cls: snap.save.classId,
      vr: snap.save.verifiedRaider,
      skin: resolveEquippedSkinId(snap.save.classId, snap.save.equippedSkins),
      map: snap.activeMap,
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

    const makeMateSlot = (slotIdx: number, mate?: { name: string; ready: boolean }) => {
      const fig = el('div', `cm-lineup-member mate${mate ? ' filled' : ' empty'}`);
      const subText = mate
        ? mate.ready ? 'Ready' : 'Preparing'
        : snap.mode === 'offline' && slotIdx <= snap.botConfig.allyCount
          ? `Bot Ally (${snap.botConfig.difficulty})`
          : snap.fillSquad ? 'Open · Bot-Fill' : 'Empty Slot';
      const mateGlyph = mate || (snap.mode === 'offline' && slotIdx <= snap.botConfig.allyCount)
        ? UI_ICONS.botAlly(34)
        : '<span class="cm-open-plus">+</span>';
      fig.innerHTML = `
        <div class="cm-figure-stage mate"><div class="cm-figure-glyph">${mateGlyph}</div><div class="cm-ground-shadow"></div></div>
        <div class="cm-nameplate"><div class="cm-np-name">${mate ? mate.name : `Squad Slot ${slotIdx + 1}`}</div><div class="cm-np-role">${subText}</div></div>
      `;
      return fig;
    };

    const heroFig = el('div', 'cm-lineup-member player');
    if (equippedSkin) {
      heroFig.style.setProperty('--hero-skin-accent', equippedSkin.palette.accent);
      heroFig.style.setProperty('--hero-skin-glow', equippedSkin.palette.emissiveTint);
    }
    heroFig.innerHTML = `
      <div class="cm-figure-stage player">
        <div class="cm-figure-glyph player">${renderHeroCrestSvg(snap.save.classId, equippedSkinId, 114)}</div>
        <div class="cm-skin-chip">${equippedSkin?.name ?? 'Charter Vanguard'}</div>
        <div class="cm-weapon-chip">${weaponDef ? weaponDef.name : 'Free Charter Kit (0g)'}</div>
        <div class="cm-ground-shadow"></div>
      </div>
      <div class="cm-nameplate player">
        <div class="cm-np-name">${snap.save.callsign}</div>
        <div class="cm-np-role">${clsMeta.label} · Mastery Lv ${xp.level}/20</div>
        <div class="cm-np-xp"><div style="width:${xp.pct}%"></div></div>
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

    const destBtn = el('button', 'cm-dest-row');
    destBtn.type = 'button';
    destBtn.id = 'dive-select-map-btn';
    destBtn.innerHTML = `<span class="cm-dest-cap">Selected Map</span><span class="cm-dest-val"><span class="cm-diamond">◆</span> ${activeMapDef.name}</span>`;
    destBtn.addEventListener('click', () => {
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
      qb.addEventListener('click', () => { this.queueMode = qm; this.lastSig = ''; this.render(this.backend.getSnapshot()); });
      qPills.append(qb);
    }
    qRow.append(qPills);
    card.append(qRow);

    const fillRow = el('label', 'dive-toggle-row');
    const fillCb = document.createElement('input');
    fillCb.type = 'checkbox';
    const allowFill = this.queueMode !== 'solos' && activeMapDef.allowBotFill !== false;
    fillCb.checked = allowFill && snap.fillSquad;
    fillCb.disabled = !allowFill;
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
    } else if (snap.queueSquads > 0) {
      card.append(el('div', 'online-queue-status', `Queue: ${snap.queueSquads} squad(s) · Bot-fill in ${snap.queueSecondsLeft}s`));
    }

    const needsVerified = Boolean(activeMapDef.verifiedRaiderRequired && snap.mode === 'online' && !snap.save.verifiedRaider);
    const usesQueuePreset = activeMapDef.id === 'rupture_valley' || activeMapDef.id === 'obsidian_citadel';
    const readyPreset = usesQueuePreset ? `${activeMapDef.id}_${this.queueMode}` : activeMapDef.id;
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
      const btn = el('button', `dive-map-card${snap.activeMap === m.id ? ' selected' : ''}`);
      btn.type = 'button';
      btn.dataset.mapId = m.id;
      btn.innerHTML = `
        <div class="dm-head"><span class="dm-name">${m.name}</span><span class="dm-tier">${m.tierLabel}</span></div>
        <div class="dm-sub">${m.subtitle}</div><div class="dm-desc">${m.description}</div>
        <div class="dm-foot"><span>Gear: <strong>${m.recommendedGear}</strong></span><span>${m.extractNote}</span></div>
      `;
      btn.addEventListener('click', () => {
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
    const panel = el('div', 'online-panel meta-card');
    panel.id = 'online-panel';
    const header = el('div', 'online-panel-head');
    const toggleBtn = el('button', 'pill-btn online-toggle-btn', this.onlineExpanded ? 'Online Squad & Auth ▲' : 'Play Online (Auth & Squad) ▼');
    toggleBtn.type = 'button';
    toggleBtn.id = 'online-toggle-btn';
    toggleBtn.addEventListener('click', () => {
      this.onlineExpanded = !this.onlineExpanded;
      if (this.onlineExpanded) void this.maybeDiscoverAuth(this.serverUrlDraft || snap.serverUrl, true);
      this.lastSig = '';
      this.render(this.backend.getSnapshot());
    });
    header.append(toggleBtn);

    const body = el('div', `online-panel-body${this.onlineExpanded ? '' : ' hidden'}`);
    this.authBar.refresh();
    body.append(this.authBar.element);

    const connected = snap.connectionStatus === 'connected' || snap.connectionStatus === 'in_raid';
    const activeError = this.onlineError || snap.lastError;
    const codeInvalid = this.invalidOnlineField === 'code' || (!this.onlineError && snap.lastError.toLowerCase().includes('join code'));

    const urlInput = el('input', `online-input${this.invalidOnlineField === 'url' ? ' invalid' : ''}`);
    urlInput.id = 'online-url-input';
    urlInput.type = 'text';
    urlInput.placeholder = 'ws://localhost:8080/ws/lobby';
    urlInput.value = this.serverUrlDraft || snap.serverUrl;
    urlInput.disabled = connected;
    urlInput.addEventListener('input', () => {
      this.serverUrlDraft = urlInput.value;
      if (this.onlineError) { this.onlineError = ''; this.invalidOnlineField = null; }
    });

    const codeRow = el('div', 'friends-add-row');
    const isSupabaseMode = this.serverAuth.mode === 'supabase';
    const codeInput = el('input', `online-input${codeInvalid ? ' invalid' : ''}${isSupabaseMode ? ' hidden' : ''}`);
    codeInput.id = 'online-code-input';
    codeInput.type = 'text';
    codeInput.placeholder = 'Join Code *';
    codeInput.required = !isSupabaseMode;
    codeInput.value = this.joinCodeDraft;
    codeInput.disabled = connected || this.authBusy;
    codeInput.addEventListener('input', () => {
      this.joinCodeDraft = codeInput.value;
      if (this.onlineError) { this.onlineError = ''; this.invalidOnlineField = null; }
    });

    const submitConnect = async () => {
      if (this.authBusy) return;
      const serverUrl = urlInput.value.trim();
      const joinCode = codeInput.value.trim();
      if (!serverUrl) { this.onlineError = 'Enter a server URL.'; this.invalidOnlineField = 'url'; this.render(this.backend.getSnapshot()); return; }
      if (serverUrl !== this.lastDiscoveredUrl) await this.maybeDiscoverAuth(serverUrl);
      if (this.serverAuth.mode === 'supabase') {
        this.authBusy = true;
        this.authBar.setBusy(true);
        this.onlineError = '';
        this.invalidOnlineField = null;
        this.render(this.backend.getSnapshot());
        try {
          if (!this.auth.getSession()) {
            await this.auth.signInAnonymously();
            this.authBar.refresh();
          }
          const curSnap = this.backend.getSnapshot();
          const ex = await this.auth.exchangeLobbySession(this.serverAuth.httpOrigin, curSnap.save.callsign);
          this.backend.setVerifiedRaider(!ex.isAnonymous);
          this.backend.connectOnline(serverUrl, ex.callsign || curSnap.save.callsign, '', ex.lobbyToken);
        } catch (err) {
          this.onlineError = err instanceof Error ? err.message : String(err);
        } finally {
          this.authBusy = false;
          this.authBar.setBusy(false);
          this.lastSig = '';
          this.render(this.backend.getSnapshot());
        }
        return;
      }
      if (!joinCode) { this.onlineError = 'Join code is required.'; this.invalidOnlineField = 'code'; this.render(this.backend.getSnapshot()); return; }
      this.onlineError = '';
      this.invalidOnlineField = null;
      this.backend.connectOnline(serverUrl, snap.save.callsign, joinCode);
    };
    for (const input of [urlInput, codeInput]) {
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !connected) { e.preventDefault(); void submitConnect(); } });
    }

    const connBtn = el('button', 'pill-btn active',
      this.authBusy ? 'Authenticating…' : connected ? 'Disconnect' : snap.connectionStatus === 'connecting' ? 'Connecting…' : 'Connect'
    );
    connBtn.type = 'button';
    connBtn.id = 'online-connect-btn';
    connBtn.disabled = this.authBusy;
    connBtn.addEventListener('click', () => {
      if (connected) { this.onlineError = ''; this.invalidOnlineField = null; this.backend.disconnectOnline(); }
      else void submitConnect();
    });
    codeRow.append(codeInput, connBtn);

    const statusLine = el('div', `online-status-line${activeError ? ' error' : ''}`,
      activeError ? `⚠ ${activeError}` : connected ? `Connected as ${snap.save.callsign} (Save rev ${snap.save.rev})` : 'Offline mode active. Authenticate & connect to sync Shared Vault.'
    );
    body.append(urlInput, codeRow, statusLine);

    if (connected) {
      for (const from of snap.invites) {
        const row = el('div', 'online-invite-row');
        row.append(el('span', '', `Squad invite from ${from}`));
        const acc = el('button', 'pill-btn active', 'Accept');
        acc.type = 'button';
        acc.addEventListener('click', () => this.backend.acceptSquadInvite(from));
        const dec = el('button', 'pill-btn', 'Decline');
        dec.type = 'button';
        dec.addEventListener('click', () => this.backend.declineSquadInvite(from));
        row.append(acc, dec);
        body.append(row);
      }
      const selfName = snap.save.callsign.trim().toLowerCase();
      const squadNames = new Set(snap.squad.map((m) => m.name.toLowerCase()));
      const list = el('div', 'online-col');
      const others = snap.onlineRaiders.filter((n) => n.toLowerCase() !== selfName);
      list.append(el('div', 'online-col-head', `ONLINE RAIDERS (${others.length})`));
      if (others.length === 0) list.append(el('div', 'online-dim', 'No other players online yet'));
      for (const name of others) {
        const row = el('div', 'online-row');
        row.append(el('span', '', name));
        if (squadNames.has(name.toLowerCase())) {
          row.append(el('span', 'online-badge ready', 'IN SQUAD'));
        } else {
          const sent = this.invitedTargets.has(name.toLowerCase());
          const invBtn = el('button', `pill-btn${sent ? ' active' : ''}`, sent ? 'Invited ✓' : 'Invite');
          invBtn.type = 'button';
          invBtn.addEventListener('click', () => {
            if (this.backend.inviteToSquad(name).ok) { this.invitedTargets.add(name.toLowerCase()); this.render(this.backend.getSnapshot()); }
          });
          row.append(invBtn);
        }
        list.append(row);
      }
      body.append(list);
    }
    panel.append(header, body);
    return panel;
  }
}
