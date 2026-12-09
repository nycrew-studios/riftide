import { serverClassToPlayer, xpProgressInLevel } from '../../meta/catalog';
import { getSkinById, resolveEquippedSkinId } from '../../meta/skinsCatalog';
import {
  MAP_DEFS,
  type MapId,
  type MetaBackend,
  type MetaSnapshot,
  type MetaTabId,
} from '../../meta/types';
import type { BotDifficulty, PlayerClassId } from '../../sim/types';
import { renderHeroCrestSvg, UI_ICONS } from '../icons';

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

/**
 * Merged Hall & Dive screen following `combat-mmo`'s exact HallLayout / HallLineup /
 * HallContracts / HallExpedition layout:
 *   - Left clearance column: compact Gear Risk & Online Squad toggle (collapsible)
 *   - Center column (bottom-aligned): Hero & Squad Lineup with ground shadow & brass-ruled nameplate
 *   - Right column (stacked): Your Contracts directly above the brass-ticked Expedition card
 *     (clickable "Selected Map ◆ <Map>" row opens the Destination Map Picker modal)
 *   - Bottom strip: compact Quick Dive button right at the bottom of the Dive page!
 */
export class DiveTabView {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private readonly cb: DiveTabCallbacks;
  private mapPickerOpen = false;
  private onlineExpanded: boolean;
  private serverUrlDraft: string;
  private joinCodeDraft = '';
  private onlineError = '';
  private invalidOnlineField: 'url' | 'code' | null = null;
  private invitedTargets = new Set<string>();
  private lastSig = '';

  constructor(backend: MetaBackend, cb: DiveTabCallbacks) {
    this.backend = backend;
    this.cb = cb;
    this.onlineExpanded = cb.autoOpenOnline;
    this.serverUrlDraft = cb.defaultServerUrl;
    this.element = el('div', 'meta-page meta-dive-hall-page');
  }

  hasOpenSubModal(): boolean {
    return this.mapPickerOpen || this.onlineExpanded;
  }

  closeSubModal(): boolean {
    if (this.mapPickerOpen) {
      this.mapPickerOpen = false;
      this.lastSig = '';
      this.render(this.backend.getSnapshot());
      return true;
    }
    if (this.onlineExpanded) {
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
      err: this.onlineError || snap.lastError,
      invF: this.invalidOnlineField,
      invOut: [...this.invitedTargets].sort(),
      c: snap.contracts.map((x) => `${x.def.id}:${x.progress}:${x.claimed}`),
    });
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const activeEl = document.activeElement as HTMLInputElement | null;
    const focusedId = activeEl?.id ?? '';

    this.element.innerHTML = '';

    // Main 3-column HallLayout (left clearance | center lineup | right Contracts + Expedition stack)
    const hallGrid = el('div', 'cm-hall-layout');

    // LEFT COLUMN: Gear & Risk summary + collapsible Online Squad/Server panel (#online-panel)
    const leftCol = el('div', 'cm-hall-left');
    leftCol.append(this.buildKitSummaryCard(snap), this.buildOnlinePanel(snap));

    // CENTER COLUMN: Hero & Squad Lineup (combat-mmo HallLineup)
    const centerCol = this.buildLineupColumn(snap);

    // RIGHT COLUMN: Stacked Your Contracts (HallContracts) above Expedition Card (HallExpedition)
    const rightCol = el('div', 'cm-hall-right');
    rightCol.append(this.buildContractsPanel(snap), this.buildExpeditionCard(snap));

    hallGrid.append(leftCol, centerCol, rightCol);
    this.element.append(hallGrid);

    // Bottom Footer Strip with compact Quick Dive button right at the bottom of the Dive page
    const activeMapDef = MAP_DEFS.find((m) => m.id === snap.activeMap) ?? MAP_DEFS[0];
    const clsMeta = this.backend.catalog.classes[snap.save.classId];
    const bottomBar = el('div', 'dive-bottom-strip');
    const bottomMeta = el(
      'div',
      'dive-bottom-meta',
      `${clsMeta.label} · ${activeMapDef.name} · ${snap.mode === 'online' ? 'Online Lobby' : `${snap.botConfig.allyCount} Ally / ${snap.botConfig.rivalCount} Rival Bots (${snap.botConfig.difficulty})`}`
    );
    const bottomActions = el('div', 'dive-bottom-actions');
    const changeClsBtn = el('button', 'pill-btn', 'Change Class');
    changeClsBtn.type = 'button';
    changeClsBtn.id = 'dive-change-class-btn';
    changeClsBtn.addEventListener('click', () => this.cb.onChangeClassStep());

    const quickDiveBtn = el('button', 'action-btn dive-quick-btn');
    quickDiveBtn.type = 'button';
    quickDiveBtn.id = 'dive-quick-btn';
    quickDiveBtn.innerHTML = `${UI_ICONS.lightning(14)}<span>Quick Dive (${activeMapDef.name})</span>`;
    quickDiveBtn.addEventListener('click', () => {
      this.cb.onLaunchClass(serverClassToPlayer(snap.save.classId));
    });
    bottomActions.append(changeClsBtn, quickDiveBtn);
    bottomBar.append(bottomMeta, bottomActions);
    this.element.append(bottomBar);

    // Destination Map Picker Modal (opens when clicking "Selected Map ◆ <Map>" in Expedition card)
    if (this.mapPickerOpen) {
      this.element.append(this.buildMapPickerModal(snap));
    }

    if (focusedId) {
      const restored = this.element.querySelector(`#${focusedId}`) as HTMLInputElement | null;
      restored?.focus();
    }
  }

  private buildKitSummaryCard(snap: MetaSnapshot): HTMLElement {
    const card = el('div', 'meta-card cm-kit-card');
    const head = el('div', 'meta-card-head-row');
    head.append(
      el('span', 'meta-card-head', 'KIT & RISK'),
      el('span', `hh-bracket bracket-${snap.stats.riskBracket.toLowerCase()}`, snap.stats.riskBracket.toUpperCase())
    );
    card.append(head);

    const stats = el('div', 'hh-stats-grid');
    stats.innerHTML = `
      <div><span>Gear Score</span><strong>${snap.stats.gearScore}</strong></div>
      <div><span>Gold at Risk</span><strong>${snap.stats.riskGold}g</strong></div>
      <div><span>Carry Load</span><strong>${(snap.stats.carriedGrams / 1000).toFixed(1)}kg</strong></div>
      <div><span>Armour</span><strong>${snap.stats.armorMitigationPct}%</strong></div>
    `;
    card.append(stats);

    if (snap.stats.brokenSlots.length > 0) {
      const warn = el('div', 'meta-warn-box');
      warn.innerHTML = `<span>⚠ Broken: ${snap.stats.brokenSlots.join(', ')}</span>`;
      const fixBtn = el('button', 'pill-btn active', 'Repair');
      fixBtn.type = 'button';
      fixBtn.addEventListener('click', () => this.cb.onSwitchTab('merchants'));
      warn.append(fixBtn);
      card.append(warn);
    }

    const invBtn = el('button', 'pill-btn', 'Open Loadout & Stash →');
    invBtn.type = 'button';
    invBtn.addEventListener('click', () => this.cb.onSwitchTab('inventory'));
    card.append(invBtn);
    return card;
  }

  private buildLineupColumn(snap: MetaSnapshot): HTMLElement {
    const col = el('div', 'cm-hall-lineup');
    const xp = xpProgressInLevel(snap.save.xp, this.backend.catalog.progression);
    const clsMeta = this.backend.catalog.classes[snap.save.classId];
    const weaponDef = snap.save.worn.weapon
      ? this.backend.catalog.items.get(snap.save.worn.weapon.id)
      : null;
    const equippedSkinId = resolveEquippedSkinId(snap.save.classId, snap.save.equippedSkins);
    const equippedSkin = getSkinById(equippedSkinId);

    // Party Lineup row: Squadmate Left | YOU (Center, larger) | Squadmate Right
    const lineupRow = el('div', 'cm-lineup-row');
    const others = snap.squad.filter((m) => m.name !== snap.save.callsign);

    const makeMateSlot = (slotIdx: number, mate?: { name: string; ready: boolean }) => {
      const fig = el('div', `cm-lineup-member mate${mate ? ' filled' : ' empty'}`);
      const subText = mate
        ? mate.ready
          ? 'Ready'
          : 'Preparing'
        : snap.mode === 'offline' && slotIdx <= snap.botConfig.allyCount
          ? `Bot Ally (${snap.botConfig.difficulty})`
          : snap.fillSquad
            ? 'Open · Bot-Fill'
            : 'Empty Slot';
      const mateGlyph = mate
        ? UI_ICONS.botAlly(34)
        : snap.mode === 'offline' && slotIdx <= snap.botConfig.allyCount
          ? UI_ICONS.botAlly(34)
          : '<span class="cm-open-plus">+</span>';
      fig.innerHTML = `
        <div class="cm-figure-stage mate">
          <div class="cm-figure-glyph">${mateGlyph}</div>
          <div class="cm-ground-shadow"></div>
        </div>
        <div class="cm-nameplate">
          <div class="cm-np-name">${mate ? mate.name : `Squad Slot ${slotIdx + 1}`}</div>
          <div class="cm-np-role">${subText}</div>
        </div>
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
        <div class="cm-weapon-chip">${weaponDef ? weaponDef.name : 'Unarmed (Free Kit)'}</div>
        <div class="cm-ground-shadow"></div>
      </div>
      <div class="cm-nameplate player">
        <div class="cm-np-name">${snap.save.callsign}</div>
        <div class="cm-np-role">${clsMeta.label} · Level ${xp.level}</div>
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
    head.append(
      el('span', 'cm-panel-title', 'Your Contracts'),
      el('span', 'cm-panel-chip', `Done ${done}/${snap.contracts.length}`)
    );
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

    card.append(el('div', 'cm-exp-tick'));
    card.append(el('div', 'cm-exp-heading', 'Expedition'));

    // Destination row ("Selected Map ◆ <Map Name>") — opens Map Picker modal
    const destBtn = el('button', 'cm-dest-row');
    destBtn.type = 'button';
    destBtn.id = 'dive-select-map-btn';
    destBtn.innerHTML = `
      <span class="cm-dest-cap">Selected Map</span>
      <span class="cm-dest-val"><span class="cm-diamond">◆</span> ${activeMapDef.name}</span>
    `;
    destBtn.addEventListener('click', () => {
      this.mapPickerOpen = true;
      this.lastSig = '';
      this.render(this.backend.getSnapshot());
    });
    card.append(destBtn, el('div', 'cm-dest-sub', `${activeMapDef.tierLabel} · ${activeMapDef.extractNote}`));

    // Fill squad + compact practice bots controls
    const fillRow = el('label', 'dive-toggle-row');
    const fillCb = document.createElement('input');
    fillCb.type = 'checkbox';
    fillCb.checked = snap.fillSquad;
    fillCb.addEventListener('change', () => this.backend.setFillSquad(fillCb.checked));
    fillRow.append(fillCb, el('span', '', 'Fill Squad (Online / Bot-Fill)'));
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
      addMini(
        'ALLIES',
        [0, 1, 2, 3].map((n) => ({
          t: String(n),
          active: snap.botConfig.allyCount === n,
          click: () => this.backend.setBotConfig({ ...snap.botConfig, allyCount: n }),
        }))
      );
      addMini(
        'RIVALS',
        [0, 2, 4, 6].map((n) => ({
          t: String(n),
          active: snap.botConfig.rivalCount === n,
          click: () => this.backend.setBotConfig({ ...snap.botConfig, rivalCount: n }),
        }))
      );
      addMini(
        'SKILL',
        (['easy', 'normal', 'hard'] as BotDifficulty[]).map((d) => ({
          t: d[0].toUpperCase() + d.slice(1),
          active: snap.botConfig.difficulty === d,
          click: () => this.backend.setBotConfig({ ...snap.botConfig, difficulty: d }),
        }))
      );
      card.append(botCompact);
    } else if (snap.queueSquads > 0) {
      card.append(
        el(
          'div',
          'online-queue-status',
          `Queue: ${snap.queueSquads} squad(s) · Bot-fill launch in ${snap.queueSecondsLeft}s`
        )
      );
    }

    const playBtn = el(
      'button',
      'action-btn cm-play-btn',
      snap.mode === 'online'
        ? me?.ready
          ? 'Cancel Ready'
          : 'Ready & Queue'
        : `Dive · ${activeMapDef.name}`
    );
    playBtn.type = 'button';
    playBtn.id = 'dive-launch-btn';
    playBtn.addEventListener('click', () => {
      if (snap.mode === 'online') {
        this.backend.setQueueReady(!me?.ready);
      } else {
        this.cb.onLaunchClass(serverClassToPlayer(snap.save.classId));
      }
    });
    card.append(playBtn);
    return card;
  }

  private buildMapPickerModal(snap: MetaSnapshot): HTMLElement {
    const backdrop = el('div', 'meta-modal-backdrop');
    backdrop.id = 'map-picker-modal';
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.closeSubModal();
    });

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
        <div class="dm-head">
          <span class="dm-name">${m.name}</span>
          <span class="dm-tier">${m.tierLabel}</span>
        </div>
        <div class="dm-sub">${m.subtitle}</div>
        <div class="dm-desc">${m.description}</div>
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
    const toggleBtn = el(
      'button',
      'pill-btn online-toggle-btn',
      this.onlineExpanded ? 'Online Squad & Server ▲' : 'Play Online (Squad & Server) ▼'
    );
    toggleBtn.type = 'button';
    toggleBtn.id = 'online-toggle-btn';
    toggleBtn.addEventListener('click', () => {
      this.onlineExpanded = !this.onlineExpanded;
      this.lastSig = '';
      this.render(this.backend.getSnapshot());
    });
    header.append(toggleBtn);

    const body = el('div', `online-panel-body${this.onlineExpanded ? '' : ' hidden'}`);
    const connected = snap.connectionStatus === 'connected' || snap.connectionStatus === 'in_raid';

    const activeError = this.onlineError || snap.lastError;
    const codeInvalid =
      this.invalidOnlineField === 'code' ||
      (!this.onlineError && snap.lastError.toLowerCase().includes('join code'));

    const urlInput = el('input', `online-input${this.invalidOnlineField === 'url' ? ' invalid' : ''}`);
    urlInput.id = 'online-url-input';
    urlInput.type = 'text';
    urlInput.placeholder = 'ws://localhost:8080/ws/lobby';
    urlInput.value = this.serverUrlDraft || snap.serverUrl;
    urlInput.disabled = connected;
    urlInput.addEventListener('input', () => {
      this.serverUrlDraft = urlInput.value;
      if (this.onlineError) {
        this.onlineError = '';
        this.invalidOnlineField = null;
      }
    });

    const codeRow = el('div', 'friends-add-row');
    const codeInput = el('input', `online-input${codeInvalid ? ' invalid' : ''}`);
    codeInput.id = 'online-code-input';
    codeInput.type = 'text';
    codeInput.placeholder = 'Join Code *';
    codeInput.required = true;
    codeInput.setAttribute('aria-label', 'Join Code (required)');
    codeInput.value = this.joinCodeDraft;
    codeInput.disabled = connected;
    codeInput.addEventListener('input', () => {
      this.joinCodeDraft = codeInput.value;
      if (this.onlineError) {
        this.onlineError = '';
        this.invalidOnlineField = null;
      }
    });

    const submitConnect = () => {
      const serverUrl = urlInput.value.trim();
      const joinCode = codeInput.value.trim();
      if (!serverUrl) {
        this.onlineError = 'Enter a server URL (for example wss://…/ws/lobby).';
        this.invalidOnlineField = 'url';
        this.render(this.backend.getSnapshot());
        (this.element.querySelector('#online-url-input') as HTMLInputElement | null)?.focus();
        return;
      }
      if (!joinCode) {
        this.onlineError = 'Join code is required. Enter the join code to connect.';
        this.invalidOnlineField = 'code';
        this.render(this.backend.getSnapshot());
        (this.element.querySelector('#online-code-input') as HTMLInputElement | null)?.focus();
        return;
      }
      this.onlineError = '';
      this.invalidOnlineField = null;
      this.backend.connectOnline(serverUrl, snap.save.callsign, joinCode);
    };

    for (const input of [urlInput, codeInput]) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !connected) {
          e.preventDefault();
          submitConnect();
        }
      });
    }

    const connBtn = el(
      'button',
      'pill-btn active',
      connected ? 'Disconnect' : snap.connectionStatus === 'connecting' ? 'Connecting…' : 'Connect'
    );
    connBtn.type = 'button';
    connBtn.id = 'online-connect-btn';
    connBtn.addEventListener('click', () => {
      if (connected) {
        this.onlineError = '';
        this.invalidOnlineField = null;
        this.backend.disconnectOnline();
      } else {
        submitConnect();
      }
    });
    codeRow.append(codeInput, connBtn);

    const statusLine = el(
      'div',
      `online-status-line${activeError ? ' error' : ''}`,
      activeError
        ? `⚠ ${activeError}`
        : connected
          ? `Connected as ${snap.save.callsign} (Save rev ${snap.save.rev})`
          : 'Offline mode active. Connect to a live server to squad up & sync SaveStore.'
    );
    body.append(urlInput, codeRow, statusLine);

    if (connected) {
      if (snap.invites.length > 0) {
        const invBox = el('div', 'online-invites');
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
          invBox.append(row);
        }
        body.append(invBox);
      }

      const selfName = snap.save.callsign.trim().toLowerCase();
      const squadNames = new Set(snap.squad.map((m) => m.name.toLowerCase()));
      const others = snap.onlineRaiders.filter((n) => n.toLowerCase() !== selfName);
      const list = el('div', 'online-col');
      list.append(el('div', 'online-col-head', `ONLINE RAIDERS (${others.length})`));
      if (others.length === 0) {
        list.append(el('div', 'online-dim', 'No other players online yet'));
      } else {
        for (const name of others) {
          const row = el('div', 'online-row');
          row.append(el('span', '', name));
          if (squadNames.has(name.toLowerCase())) {
            row.append(el('span', 'online-badge ready', 'IN SQUAD'));
          } else {
            const key = name.toLowerCase();
            const sent = this.invitedTargets.has(key);
            const invBtn = el('button', `pill-btn${sent ? ' active' : ''}`, sent ? 'Invited ✓' : 'Invite');
            invBtn.type = 'button';
            invBtn.addEventListener('click', () => {
              const res = this.backend.inviteToSquad(name);
              if (res.ok) {
                this.invitedTargets.add(key);
                this.render(this.backend.getSnapshot());
              }
            });
            row.append(invBtn);
          }
          list.append(row);
        }
      }
      body.append(list);
    }

    panel.append(header, body);
    return panel;
  }
}
