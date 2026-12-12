import { browserStorage } from '../meta/localSave';
import { serverClassToClassId, type OnlineLobbyState } from '../sim/onlineClient';
import { isSquadActivelyQueued, resolvePartyMemberStatus } from './meta/diveOnlinePanel';
import { normalizeMapId } from '../world/mapSwitcher';
import {
  deriveHttpOrigin,
  readInjectedServerAuth,
  readViteSupabaseEnv,
  SupabaseAuthController,
  type ServerAuthInfo,
} from '../sim/supabaseAuth';
import { CLASS_META, type PlayerClassId } from '../sim/types';
import { OnlineAuthBar } from './onlineAuthBar';

export interface OnlinePanelActions {
  onConnect: (serverUrl: string, callsign: string, joinCode: string, authToken?: string) => void;
  onDisconnect: () => void;
  onSetClass: (cid: PlayerClassId) => void;
  onSetPreset?: (preset: string) => void;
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

function shouldAutoDiscoverOnBoot(defaultServerUrl: string, alreadyKnown: boolean): boolean {
  if (alreadyKnown) return false;
  if (typeof window === 'undefined' || !window.location) return false;
  if (window.location.hash.includes('access_token=') || window.location.hash.includes('error=')) return true;
  const targetOrigin = deriveHttpOrigin(defaultServerUrl);
  return Boolean(targetOrigin && targetOrigin !== window.location.origin);
}

export class OnlineLobbyPanel {
  readonly element: HTMLElement;
  private readonly actions: OnlinePanelActions;
  private readonly auth: SupabaseAuthController;
  private readonly authBar: OnlineAuthBar;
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
  private serverAuth: ServerAuthInfo;
  private discoveredUrl = '';
  private discoverySeq = 0;
  private authBusy = false;
  private authError = '';
  private authNotice = '';
  private lastConnected = false;
  private localError = '';
  private invalidField: 'url' | 'name' | 'code' | null = null;
  private invitedTargets = new Set<string>();
  private lastInvitesKey = '';
  private lastSquadKey = '';
  private lastOnlineKey = '';
  private preConnectClassChanged = false;
  private syncedInitialClass = false;

  private readCallsign(): string | null {
    try {
      return browserStorage()?.getItem('riftide_callsign') ?? null;
    } catch {
      return null;
    }
  }

  constructor(parent: HTMLElement, defaultServerUrl: string, autoOpen: boolean, actions: OnlinePanelActions) {
    this.actions = actions;
    this.expanded = autoOpen;
    this.auth = new SupabaseAuthController();
    const initialOrigin = deriveHttpOrigin(defaultServerUrl);
    const injected = readInjectedServerAuth(initialOrigin);
    const env = readViteSupabaseEnv();
    if (injected) {
      this.serverAuth = injected;
      this.discoveredUrl = defaultServerUrl;
      if (injected.mode === 'supabase' && injected.supabaseUrl) {
        this.auth.configure(injected.supabaseUrl, injected.supabaseAnonKey);
      }
    } else {
      this.serverAuth = {
        mode: env.supabaseUrl && env.supabaseAnonKey ? 'supabase' : 'local_token',
        supabaseUrl: env.supabaseUrl,
        supabaseAnonKey: env.supabaseAnonKey,
        httpOrigin: initialOrigin,
      };
    }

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
    this.authBar = new OnlineAuthBar(this.auth, {
      onStatusChange: ({ busy, error, notice }) => {
        if (busy !== undefined) {
          this.authBusy = busy;
          this.authBar.setBusy(busy);
        }
        if (error !== undefined) {
          this.authError = error;
          this.authNotice = '';
        }
        if (notice !== undefined) {
          this.authNotice = notice;
          this.authError = '';
        }
        this.authBar.refresh();
        this.syncAuthStatusLine();
      },
    });
    this.authBar.setServerAuth(this.serverAuth);

    const savedName =
      this.readCallsign() ||
      `raider_${Math.floor(100 + Math.random() * 899)}`;

    const connRow = el('div', 'online-conn-row');
    this.urlInput = el('input', 'online-input');
    this.urlInput.type = 'text';
    this.urlInput.placeholder = 'ws://localhost:8080/ws/lobby';
    this.urlInput.value = defaultServerUrl;
    this.urlInput.addEventListener('change', () => {
      const nextUrl = this.urlInput.value.trim();
      if (nextUrl && nextUrl !== this.discoveredUrl) void this.refreshServerAuth(nextUrl);
    });

    this.nameInput = el('input', 'online-input small');
    this.nameInput.type = 'text';
    this.nameInput.placeholder = 'Callsign (3-16)';
    this.nameInput.maxLength = 16;
    this.nameInput.value = savedName;

    this.codeInput = el('input', 'online-input tiny');
    this.codeInput.type = 'text';
    this.codeInput.id = 'online-code-input';
    this.codeInput.placeholder = 'Join Code *';
    this.codeInput.required = true;
    this.codeInput.setAttribute('aria-label', 'Join Code (required)');
    this.codeInput.maxLength = 24;

    const clearLocalError = () => {
      this.localError = '';
      this.invalidField = null;
    };
    const submitConnect = () => {
      const serverUrl = this.urlInput.value.trim();
      const name = this.nameInput.value.trim().toLowerCase();
      const code = this.codeInput.value.trim();
      if (!serverUrl) {
        this.localError = 'Enter a server URL (for example wss://…/ws/lobby).';
        this.invalidField = 'url';
        this.urlInput.focus();
        return;
      }
      if (!name) {
        this.localError = 'Enter a callsign (3–16 characters).';
        this.invalidField = 'name';
        this.nameInput.focus();
        return;
      }
      if (!code) {
        this.localError = 'Join code is required. Enter the join code to connect.';
        this.invalidField = 'code';
        this.codeInput.focus();
        return;
      }
      clearLocalError();
      try {
        browserStorage()?.setItem('riftide_callsign', name);
      } catch {
        // A private session can still connect without a saved callsign.
      }
      void this.handleConnect(serverUrl, name, code);
    };

    this.urlInput.addEventListener('input', clearLocalError);
    this.nameInput.addEventListener('input', clearLocalError);
    this.codeInput.addEventListener('input', clearLocalError);
    for (const input of [this.urlInput, this.nameInput, this.codeInput]) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && this.connectBtn.dataset.mode !== 'disconnect') {
          e.preventDefault();
          submitConnect();
        }
      });
    }

    this.connectBtn = el('button', 'pill-btn active', 'Connect');
    this.connectBtn.type = 'button';
    this.connectBtn.id = 'online-connect-btn';
    this.connectBtn.addEventListener('click', () => {
      if (this.connectBtn.dataset.mode === 'disconnect') {
        clearLocalError();
        this.actions.onDisconnect();
      } else {
        submitConnect();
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
      this.preConnectClassChanged = true;
      this.actions.onSetClass(this.classSelect.value as PlayerClassId);
    });

    this.mapSelect = el('select', 'online-select');
    [
      { id: 'sunken_bazaar', label: 'The Sunken Bazaar' },
      { id: 'frostfall_crossing', label: 'Frostfall Crossing' },
      { id: 'ironworks', label: 'The Ironworks' },
      { id: 'summoners_rift', label: "Summoner's Rift" },
      { id: 'citadel_grounds', label: 'Citadel Grounds' },
      { id: 'citadel_grounds_2', label: 'The Drowned Parish' },
      { id: 'sunken_vault', label: 'Sunken Vault' },
      { id: 'rupture_camp', label: 'Rupture Camp' },
      { id: 'rupture_valley', label: 'Rupture Valley' },
      { id: 'rupture_reaches', label: 'Rupture Reaches' },
      { id: 'obsidian_citadel', label: 'Obsidian Citadel' },
    ].forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      this.mapSelect.append(opt);
    });
    this.mapSelect.addEventListener('change', () => {
      this.actions.onSetPreset?.(this.mapSelect.value);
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
    this.bodyEl.append(this.authBar.element, connRow, this.statusLine, this.connectedBox);
    this.element.append(header, this.bodyEl);
    parent.append(this.element);

    const authKnownOnBoot = Boolean(injected || (env.supabaseUrl && env.supabaseAnonKey));
    void this.initAuthAsync(defaultServerUrl, authKnownOnBoot);
  }

  private async initAuthAsync(defaultServerUrl: string, authKnownOnBoot: boolean): Promise<void> {
    if (shouldAutoDiscoverOnBoot(defaultServerUrl, authKnownOnBoot)) {
      await this.refreshServerAuth(defaultServerUrl);
    }
    try {
      const callbackSession = await this.auth.consumeOAuthCallbackFromUrl();
      if (callbackSession) {
        this.authError = '';
        this.authNotice = `Signed in as ${callbackSession.user.email || callbackSession.user.provider}`;
        this.expanded = true;
        this.bodyEl.classList.remove('hidden');
        this.toggleBtn.textContent = 'Online Squad ▲';
      }
    } catch (err) {
      this.authError = err instanceof Error ? err.message : String(err);
    }
    this.authBar.refresh();
    this.syncAuthStatusLine();
  }

  private async refreshServerAuth(lobbyWsUrl: string): Promise<ServerAuthInfo> {
    const seq = ++this.discoverySeq;
    const info = await this.auth.discoverServerAuth(lobbyWsUrl);
    if (seq === this.discoverySeq) {
      this.serverAuth = info;
      this.discoveredUrl = lobbyWsUrl;
      this.authBar.setServerAuth(info);
    }
    return info;
  }

  private syncAuthStatusLine(): void {
    if (this.lastConnected) return;
    if (this.authBusy) {
      this.statusLine.textContent = 'Authenticating account…';
      this.statusLine.className = 'online-status-line';
    } else if (this.authError) {
      this.statusLine.textContent = `⚠ ${this.authError}`;
      this.statusLine.className = 'online-status-line err error';
    } else if (this.authNotice) {
      this.statusLine.textContent = this.authNotice;
      this.statusLine.className = 'online-status-line ok';
    }
  }

  private async handleConnect(url: string, name: string, code: string): Promise<void> {
    if (this.authBusy) return;
    if (url && this.discoveredUrl !== url) {
      this.authBusy = true;
      this.authBar.setBusy(true);
      this.syncAuthStatusLine();
      await this.refreshServerAuth(url);
      this.authBusy = false;
      this.authBar.setBusy(false);
    }

    if (this.serverAuth.mode !== 'supabase') {
      this.authError = '';
      this.authNotice = '';
      this.actions.onConnect(url, name, code);
      return;
    }

    this.authBusy = true;
    this.authError = '';
    this.authNotice = '';
    this.authBar.setBusy(true);
    this.syncAuthStatusLine();
    try {
      if (!this.auth.getSession()) {
        await this.auth.signInAnonymously();
        this.authBar.refresh();
      }
      const exchanged = await this.auth.exchangeLobbySession(this.serverAuth.httpOrigin, name);
      this.authError = '';
      this.authNotice = '';
      this.actions.onConnect(url, exchanged.callsign || name, code, exchanged.lobbyToken);
    } catch (err) {
      this.authError = err instanceof Error ? err.message : String(err);
      this.authNotice = '';
    } finally {
      this.authBusy = false;
      this.authBar.setBusy(false);
      this.syncAuthStatusLine();
    }
  }

  render(state: OnlineLobbyState): void {
    const connected =
      state.status === 'connected' ||
      state.status === 'in_raid' ||
      state.status === 'reconnecting_raid';
    this.lastConnected = connected;
    if (connected || state.status === 'connecting') {
      this.authError = '';
      this.authNotice = '';
    }

    this.connectedBox.classList.toggle('hidden', !connected);
    this.connectBtn.textContent = connected
      ? 'Disconnect'
      : state.status === 'connecting' || this.authBusy
        ? 'Connecting…'
        : 'Connect';
    this.connectBtn.dataset.mode = connected ? 'disconnect' : 'connect';
    this.connectBtn.disabled = this.authBusy;
    this.urlInput.disabled = connected || this.authBusy;
    this.nameInput.disabled = connected || this.authBusy;
    this.codeInput.disabled = connected || this.authBusy;

    const activeError = this.localError || state.lastError || this.authError;
    const lowerErr = (state.lastError || this.authError).toLowerCase();
    const codeInvalid =
      this.invalidField === 'code' ||
      (!this.localError && lowerErr.includes('join code'));
    const nameInvalid =
      this.invalidField === 'name' ||
      (!this.localError && lowerErr.includes('callsign'));
    this.urlInput.classList.toggle('invalid', this.invalidField === 'url');
    this.nameInput.classList.toggle('invalid', nameInvalid);
    this.codeInput.classList.toggle('invalid', codeInvalid);

    if (activeError) {
      this.statusLine.textContent = `⚠ ${activeError}`;
      this.statusLine.className = 'online-status-line err error';
    } else if (this.authBusy) {
      this.statusLine.textContent = 'Authenticating account…';
      this.statusLine.className = 'online-status-line';
    } else if (state.status === 'in_raid') {
      this.statusLine.textContent = `LIVE RAID · Port ${state.raidPort} · ${state.raidFloor || 'syncing…'}`;
      this.statusLine.className = 'online-status-line ok';
    } else if (state.status === 'reconnecting_raid') {
      this.statusLine.textContent = 'RECONNECTING TO RAID…';
      this.statusLine.className = 'online-status-line';
    } else if (state.status === 'connected') {
      const gold = typeof state.saveJson?.gold === 'number' ? ` · ${state.saveJson.gold}g` : '';
      const lvl = typeof state.saveJson?.level === 'number' ? ` · Lv ${state.saveJson.level}` : '';
      this.statusLine.textContent = `Connected as ${state.you}${lvl}${gold}${state.lastResultSummary ? ` · ${state.lastResultSummary}` : ''}`;
      this.statusLine.className = 'online-status-line ok';
    } else if (state.status === 'connecting') {
      this.statusLine.textContent = `Connecting to ${state.serverUrl}…`;
      this.statusLine.className = 'online-status-line';
    } else if (this.authNotice) {
      this.statusLine.textContent = this.authNotice;
      this.statusLine.className = 'online-status-line ok';
    } else {
      this.statusLine.textContent = 'Connect to a live Riftide server to squad up & raid with bot-fill.';
      this.statusLine.className = 'online-status-line';
    }

    if (!connected) {
      this.invitedTargets.clear();
      this.lastInvitesKey = '';
      this.lastSquadKey = '';
      this.lastOnlineKey = '';
      this.syncedInitialClass = false;
      return;
    }

    const me = state.squad.find((m) => m.name === state.you);
    if (!this.syncedInitialClass && state.status === 'connected') {
      this.syncedInitialClass = true;
      const desiredClass = this.classSelect.value as PlayerClassId;
      const serverCls = me?.classId ?? String(state.saveJson?.active_class_id ?? state.saveJson?.class ?? 'sword');
      if (this.preConnectClassChanged && serverClassToClassId(serverCls) !== desiredClass) {
        this.actions.onSetClass(desiredClass);
      } else if (document.activeElement !== this.classSelect && serverCls) {
        this.classSelect.value = serverClassToClassId(serverCls);
      }
      this.preConnectClassChanged = false;
    } else if (document.activeElement !== this.classSelect) {
      const serverCls = me?.classId ?? String(state.saveJson?.active_class_id ?? state.saveJson?.class ?? '');
      if (serverCls) {
        this.classSelect.value = serverClassToClassId(serverCls);
      }
    }
    const isNonLeader = state.squad.length > 1 && Boolean(me && !me.leader);
    this.mapSelect.disabled = isNonLeader;
    this.mapSelect.title = isNonLeader ? 'Only the party leader can change the map' : 'Select Raid Map';
    this.fillToggle.disabled = isNonLeader;
    if (state.squadPreset) {
      const synced = normalizeMapId(state.squadPreset);
      if (this.mapSelect.value !== synced) {
        this.mapSelect.value = synced;
      }
    }
    this.isReady = Boolean(me?.ready);
    this.readyBtn.textContent = this.isReady ? 'Cancel Ready' : 'Ready & Queue';
    this.readyBtn.classList.toggle('active', !this.isReady);

    this.queueStatus.textContent =
      state.queueSquads > 0
        ? `Queue: ${state.queueSquads} squad(s) · Bot-fill launch in ${state.queueSecondsLeft}s`
        : 'Ready up to queue · Short lobbies auto-fill with deterministic bot squads';

    // Invites (only rebuild DOM when the list changes so clicks never drop mid-frame)
    const invitesKey = JSON.stringify(state.invites);
    if (invitesKey !== this.lastInvitesKey) {
      this.lastInvitesKey = invitesKey;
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
    }

    // Squad members
    const squadQueued = isSquadActivelyQueued(state.squad, state.status === 'in_raid' ? 'in_raid' : 'connected');
    const squadKey = JSON.stringify({ squad: state.squad, squadQueued, status: state.status });
    if (squadKey !== this.lastSquadKey) {
      this.lastSquadKey = squadKey;
      this.squadList.innerHTML = '';
      for (const m of state.squad) {
        const st = resolvePartyMemberStatus(
          m.ready,
          squadQueued,
          state.status === 'in_raid' ? 'in_raid' : 'connected'
        );
        const row = el('div', `online-member-row ${st.cssClass}`);
        const clsId = m.classId || 'sword';
        const clsTitle = CLASS_META[serverClassToClassId(clsId)]?.title ?? clsId;
        row.append(
          el('span', '', `${m.leader ? '★ ' : ''}${m.name} · ${clsTitle}`),
          el('span', `online-badge party-status-badge ${st.cssClass}`, st.label)
        );
        this.squadList.append(row);
      }
    }

    // Online players
    const squadNames = new Set(state.squad.map((m) => m.name));
    const onlineSet = new Set(state.online);
    for (const name of [...this.invitedTargets]) {
      if (squadNames.has(name) || !onlineSet.has(name)) {
        this.invitedTargets.delete(name);
      }
    }
    const others = state.online.filter((n) => n !== state.you);
    const onlineKey = JSON.stringify({
      others,
      squad: [...squadNames].sort(),
      invited: [...this.invitedTargets].sort(),
    });
    if (onlineKey !== this.lastOnlineKey) {
      this.lastOnlineKey = onlineKey;
      this.onlineList.innerHTML = '';
      if (others.length === 0) {
        this.onlineList.append(el('div', 'online-empty', 'No other players online yet (bots will fill!)'));
      } else {
        for (const name of others) {
          const row = el('div', 'online-member-row');
          row.append(el('span', '', name));
          if (!squadNames.has(name)) {
            const sent = this.invitedTargets.has(name);
            const invBtn = el('button', `pill-btn${sent ? ' active' : ''}`, sent ? 'Invited ✓' : 'Invite');
            invBtn.type = 'button';
            invBtn.addEventListener('click', () => {
              this.invitedTargets.add(name);
              this.lastOnlineKey = '';
              this.actions.onInvite(name);
            });
            row.append(invBtn);
          }
          this.onlineList.append(row);
        }
      }
    }
  }
}
