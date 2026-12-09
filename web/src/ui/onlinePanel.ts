import type { OnlineLobbyState } from '../sim/onlineClient';
import { CLASS_META, type PlayerClassId } from '../sim/types';

export interface OnlinePanelActions {
  onConnect: (serverUrl: string, callsign: string, joinCode: string) => void;
  onDisconnect: () => void;
  onSetClass: (cid: PlayerClassId) => void;
  onInvite: (name: string) => void;
  onAcceptInvite: (from: string) => void;
  onDeclineInvite: (from: string) => void;
  onLeaveSquad: () => void;
  onSetReady: (on: boolean, fill: boolean, mapPreset: string) => void;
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

export class OnlineLobbyPanel {
  readonly element: HTMLElement;
  private readonly actions: OnlinePanelActions;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly bodyEl: HTMLElement;
  private readonly urlInput: HTMLInputElement;
  private readonly nameInput: HTMLInputElement;
  private readonly codeInput: HTMLInputElement;
  private readonly connectBtn: HTMLButtonElement;
  private readonly statusLine: HTMLElement;
  private readonly connectedBox: HTMLElement;
  private readonly squadList: HTMLElement;
  private readonly invitesBox: HTMLElement;
  private readonly onlineList: HTMLElement;
  private readonly mapSelect: HTMLSelectElement;
  private readonly classSelect: HTMLSelectElement;
  private readonly fillToggle: HTMLInputElement;
  private readonly readyBtn: HTMLButtonElement;
  private readonly queueStatus: HTMLElement;
  private expanded = false;
  private isReady = false;

  constructor(parent: HTMLElement, defaultServerUrl: string, autoOpen: boolean, actions: OnlinePanelActions) {
    this.actions = actions;
    this.expanded = autoOpen;

    this.element = el('div', 'online-panel');
    this.element.id = 'online-panel';

    const header = el('div', 'online-panel-head');
    this.toggleBtn = el('button', 'pill-btn online-toggle-btn', autoOpen ? 'Online Squad ▲' : 'Play Online (Squad & Server) ▼');
    this.toggleBtn.type = 'button';
    this.toggleBtn.id = 'online-toggle-btn';
    this.toggleBtn.addEventListener('click', () => {
      this.expanded = !this.expanded;
      this.bodyEl.classList.toggle('hidden', !this.expanded);
      this.toggleBtn.textContent = this.expanded ? 'Online Squad ▲' : 'Play Online (Squad & Server) ▼';
    });
    header.append(this.toggleBtn);

    this.bodyEl = el('div', `online-panel-body${autoOpen ? '' : ' hidden'}`);

    const savedName =
      (typeof localStorage !== 'undefined' && localStorage.getItem('riftide_callsign')) ||
      `raider_${Math.floor(100 + Math.random() * 899)}`;

    const connRow = el('div', 'online-conn-row');
    this.urlInput = el('input', 'online-input');
    this.urlInput.type = 'text';
    this.urlInput.placeholder = 'ws://localhost:8080/ws/lobby';
    this.urlInput.value = defaultServerUrl;

    this.nameInput = el('input', 'online-input small');
    this.nameInput.type = 'text';
    this.nameInput.placeholder = 'Callsign (3-16)';
    this.nameInput.maxLength = 16;
    this.nameInput.value = savedName;

    this.codeInput = el('input', 'online-input tiny');
    this.codeInput.type = 'text';
    this.codeInput.placeholder = 'Code (opt)';
    this.codeInput.maxLength = 24;

    this.connectBtn = el('button', 'pill-btn active', 'Connect');
    this.connectBtn.type = 'button';
    this.connectBtn.id = 'online-connect-btn';
    this.connectBtn.addEventListener('click', () => {
      if (this.connectBtn.dataset.mode === 'disconnect') {
        this.actions.onDisconnect();
      } else {
        const name = this.nameInput.value.trim().toLowerCase();
        if (typeof localStorage !== 'undefined' && name) {
          localStorage.setItem('riftide_callsign', name);
        }
        this.actions.onConnect(this.urlInput.value.trim(), name, this.codeInput.value.trim());
      }
    });

    connRow.append(this.urlInput, this.nameInput, this.codeInput, this.connectBtn);

    this.statusLine = el('div', 'online-status-line', 'Connect to a live Riftide server to squad up & raid with bot-fill.');

    // Connected lobby view
    this.connectedBox = el('div', 'online-connected hidden');

    const controlsRow = el('div', 'online-controls-row');
    this.classSelect = el('select', 'online-select');
    (['player', 'z_archer', 'wizard'] as PlayerClassId[]).forEach((cid) => {
      const opt = document.createElement('option');
      opt.value = cid;
      opt.textContent = CLASS_META[cid].title;
      this.classSelect.append(opt);
    });
    this.classSelect.addEventListener('change', () => {
      this.actions.onSetClass(this.classSelect.value as PlayerClassId);
    });

    this.mapSelect = el('select', 'online-select');
    [
      { id: 'summoners_rift', label: "Summoner's Rift" },
      { id: 'citadel_grounds', label: 'Citadel Grounds' },
      { id: 'sunken_vault', label: 'Sunken Vault' },
      { id: 'rupture_camp', label: 'Rupture Camp' },
    ].forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      this.mapSelect.append(opt);
    });

    const fillLbl = el('label', 'online-fill-lbl');
    this.fillToggle = document.createElement('input');
    this.fillToggle.type = 'checkbox';
    this.fillToggle.checked = true;
    fillLbl.append(this.fillToggle, document.createTextNode(' Fill Squad'));

    this.readyBtn = el('button', 'pill-btn active online-ready-btn', 'Ready & Queue');
    this.readyBtn.type = 'button';
    this.readyBtn.id = 'online-ready-btn';
    this.readyBtn.addEventListener('click', () => {
      this.isReady = !this.isReady;
      this.actions.onSetReady(this.isReady, this.fillToggle.checked, this.mapSelect.value);
    });

    controlsRow.append(this.classSelect, this.mapSelect, fillLbl, this.readyBtn);

    this.queueStatus = el('div', 'online-queue-status', '');
    this.invitesBox = el('div', 'online-invites hidden');

    const cols = el('div', 'online-cols');
    const squadCol = el('div', 'online-col');
    const squadHead = el('div', 'online-col-head');
    squadHead.append(el('span', '', 'YOUR SQUAD'));
    const leaveBtn = el('button', 'pill-btn', 'Leave');
    leaveBtn.type = 'button';
    leaveBtn.addEventListener('click', () => this.actions.onLeaveSquad());
    squadHead.append(leaveBtn);
    this.squadList = el('div', 'online-list');
    squadCol.append(squadHead, this.squadList);

    const onlineCol = el('div', 'online-col');
    onlineCol.append(el('div', 'online-col-head', 'ONLINE RAIDERS'));
    this.onlineList = el('div', 'online-list');
    onlineCol.append(this.onlineList);

    cols.append(squadCol, onlineCol);
    this.connectedBox.append(controlsRow, this.queueStatus, this.invitesBox, cols);

    this.bodyEl.append(connRow, this.statusLine, this.connectedBox);
    this.element.append(header, this.bodyEl);
    parent.append(this.element);
  }

  render(state: OnlineLobbyState): void {
    const connected = state.status === 'connected' || state.status === 'in_raid';
    this.connectedBox.classList.toggle('hidden', !connected);
    this.connectBtn.textContent = connected ? 'Disconnect' : state.status === 'connecting' ? 'Connecting…' : 'Connect';
    this.connectBtn.dataset.mode = connected ? 'disconnect' : 'connect';
    this.urlInput.disabled = connected;
    this.nameInput.disabled = connected;
    this.codeInput.disabled = connected;

    if (state.lastError) {
      this.statusLine.textContent = `⚠ ${state.lastError}`;
      this.statusLine.className = 'online-status-line err';
    } else if (state.status === 'in_raid') {
      this.statusLine.textContent = `LIVE RAID · Port ${state.raidPort} · ${state.raidFloor || 'syncing…'}`;
      this.statusLine.className = 'online-status-line ok';
    } else if (state.status === 'connected') {
      const gold = typeof state.saveJson?.gold === 'number' ? ` · ${state.saveJson.gold}g` : '';
      const lvl = typeof state.saveJson?.level === 'number' ? ` · Lv ${state.saveJson.level}` : '';
      this.statusLine.textContent = `Connected as ${state.you}${lvl}${gold}${state.lastResultSummary ? ` · ${state.lastResultSummary}` : ''}`;
      this.statusLine.className = 'online-status-line ok';
    } else if (state.status === 'connecting') {
      this.statusLine.textContent = `Connecting to ${state.serverUrl}…`;
      this.statusLine.className = 'online-status-line';
    } else {
      this.statusLine.textContent = 'Connect to a live Riftide server to squad up & raid with bot-fill.';
      this.statusLine.className = 'online-status-line';
    }

    if (!connected) return;

    const me = state.squad.find((m) => m.name === state.you);
    this.isReady = Boolean(me?.ready);
    this.readyBtn.textContent = this.isReady ? 'Cancel Ready' : 'Ready & Queue';
    this.readyBtn.classList.toggle('active', !this.isReady);

    if (state.queueSquads > 0) {
      this.queueStatus.textContent = `Queue: ${state.queueSquads} squad(s) · Bot-fill launch in ${state.queueSecondsLeft}s`;
    } else {
      this.queueStatus.textContent = 'Ready up to queue · Short lobbies auto-fill with deterministic bot squads';
    }

    // Invites
    this.invitesBox.classList.toggle('hidden', state.invites.length === 0);
    this.invitesBox.innerHTML = '';
    for (const from of state.invites) {
      const row = el('div', 'online-invite-row');
      row.append(el('span', '', `Squad invite from ${from}`));
      const acc = el('button', 'pill-btn active', 'Accept');
      acc.type = 'button';
      acc.addEventListener('click', () => this.actions.onAcceptInvite(from));
      const dec = el('button', 'pill-btn', 'Decline');
      dec.type = 'button';
      dec.addEventListener('click', () => this.actions.onDeclineInvite(from));
      row.append(acc, dec);
      this.invitesBox.append(row);
    }

    // Squad members
    this.squadList.innerHTML = '';
    for (const m of state.squad) {
      const row = el('div', 'online-member-row');
      row.append(
        el('span', '', `${m.leader ? '★ ' : ''}${m.name}`),
        el('span', `online-badge ${m.ready ? 'ready' : ''}`, m.ready ? 'READY' : 'WAIT')
      );
      this.squadList.append(row);
    }

    // Online players
    this.onlineList.innerHTML = '';
    const squadNames = new Set(state.squad.map((m) => m.name));
    const others = state.online.filter((n) => n !== state.you);
    if (others.length === 0) {
      this.onlineList.append(el('div', 'online-empty', 'No other players online yet (bots will fill!)'));
    } else {
      for (const name of others) {
        const row = el('div', 'online-member-row');
        row.append(el('span', '', name));
        if (!squadNames.has(name)) {
          const invBtn = el('button', 'pill-btn', 'Invite');
          invBtn.type = 'button';
          invBtn.addEventListener('click', () => this.actions.onInvite(name));
          row.append(invBtn);
        }
        this.onlineList.append(row);
      }
    }
  }
}
