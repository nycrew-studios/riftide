import { xpProgressInLevel } from '../../meta/catalog';
import type { MapId, MetaBackend, MetaSnapshot, MetaTabId } from '../../meta/types';
import {
  deriveHttpOrigin,
  readInjectedServerAuth,
  type ServerAuthInfo,
  SupabaseAuthController,
} from '../../sim/supabaseAuth';
import type { BotRaidConfig, PlayerClassId } from '../../sim/types';
import { UI_ART } from '../art';
import { ItemTooltipHost } from '../itemTooltip';
import { AccountAuthModal } from './accountAuthModal';
import { ClassPickerView } from './classPickerView';
import { DiveTabView } from './diveTab';
import { InventoryTabView } from './inventoryTab';
import { MarketTabView } from './marketTab';
import { MerchantsTabView } from './merchantsTab';
import { SettingsTabView } from './settingsTab';
import { SanctuaryTabView } from './sanctuaryTab';
import { SkinsTabView } from './skinsTab';
import { DebugQuickDiveModal, FriendsDrawerModal } from './socialAndDebugModals';

export interface MetaShellCallbacks {
  defaultServerUrl: string;
  autoOpenOnline: boolean;
  onLaunchClass: (cid: PlayerClassId) => void;
  onQuickDive: (cid: PlayerClassId, mapId: MapId, bots: BotRaidConfig) => void;
  onMapChange: (mapId: MapId) => void;
  onToggleColliders?: () => void;
  onTestAudio?: () => void;
}

const NAV_TABS: Array<{ id: MetaTabId; label: string }> = [
  { id: 'dive', label: 'Dive' },
  { id: 'inventory', label: 'Vault & Kit' },
  { id: 'skills', label: 'Sanctuary' },
  { id: 'skins', label: 'Locker' },
  { id: 'merchants', label: 'Merchants' },
  { id: 'market', label: 'Market' },
  { id: 'settings', label: 'Settings' },
];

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

export class MetaHubShell {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private readonly tooltip: ItemTooltipHost;
  private readonly hubFrame: HTMLElement;
  private readonly navBtns = new Map<MetaTabId, HTMLButtonElement>();
  private readonly statusBar: HTMLElement;
  private readonly modePill: HTMLButtonElement;
  private readonly authPill: HTMLButtonElement;
  private readonly namePill: HTMLElement;
  private readonly lvPill: HTMLElement;
  private readonly goldPill: HTMLElement;
  private readonly friendsBtn: HTMLButtonElement;
  private readonly debugBtn: HTMLButtonElement;
  private readonly noticeBar: HTMLElement;
  private readonly stage: HTMLElement;

  private readonly classPickerView: ClassPickerView;
  private readonly diveView: DiveTabView;
  private readonly inventoryView: InventoryTabView;
  private readonly sanctuaryView: SanctuaryTabView;
  private readonly skinsView: SkinsTabView;
  private readonly merchantsView: MerchantsTabView;
  private readonly marketView: MarketTabView;
  private readonly settingsView: SettingsTabView;
  private readonly friendsModal: FriendsDrawerModal;
  private readonly debugModal: DebugQuickDiveModal;
  private readonly accountModal: AccountAuthModal;
  private readonly auth: SupabaseAuthController;
  private readonly defaultServerUrl: string;
  private serverAuth: ServerAuthInfo;
  private authBusy = false;

  private activeTab: MetaTabId = 'dive';
  private showingClassPicker = false;
  private visible = true;

  constructor(parent: HTMLElement, backend: MetaBackend, cb: MetaShellCallbacks) {
    this.backend = backend;
    this.defaultServerUrl = cb.defaultServerUrl;
    this.auth = new SupabaseAuthController();
    const initialOrigin = deriveHttpOrigin(cb.defaultServerUrl);
    this.serverAuth =
      readInjectedServerAuth(initialOrigin) ?? {
        mode: 'local_token',
        supabaseUrl: null,
        supabaseAnonKey: null,
        httpOrigin: initialOrigin,
      };
    if (this.serverAuth.mode === 'supabase' && this.serverAuth.supabaseUrl) {
      this.auth.configure(this.serverAuth.supabaseUrl, this.serverAuth.supabaseAnonKey);
    }
    this.tooltip = new ItemTooltipHost(document.body);

    // Keep #picker-screen id and .screen.show classes so existing selectors stay consistent
    this.element = el('div', 'screen show meta-shell-screen');
    this.element.id = 'picker-screen';

    // Painted backdrops: title key art behind the Class Picker, Guildhall interior behind the Hub
    const backdrop = el('div', 'meta-backdrop');
    const titleLayer = el('div', 'meta-backdrop-layer scene-title');
    titleLayer.style.backgroundImage = `url(${UI_ART.bgTitle})`;
    const hallLayer = el('div', 'meta-backdrop-layer scene-guildhall');
    hallLayer.style.backgroundImage = `url(${UI_ART.bgGuildhall})`;
    backdrop.append(titleLayer, hallLayer, el('div', 'meta-backdrop-vignette'));
    this.element.append(backdrop);

    // Step 1: Class Picker Entry Screen (before entering the Hub)
    this.classPickerView = new ClassPickerView(backend, {
      auth: this.auth,
      isSupabaseMode: () => this.serverAuth.mode === 'supabase',
      onClassPicked: () => {
        this.showingClassPicker = false;
        this.activeTab = 'dive';
        this.syncTabVisibility();
        this.render(this.backend.getSnapshot());
        if (
          this.serverAuth.mode === 'supabase' &&
          this.backend.getSnapshot().connectionStatus === 'disconnected' &&
          this.auth.getSession()
        ) {
          void this.connectOnlineWithAuth().catch(() => {});
        }
      },
      onOpenAuthModal: () => this.openAccountModal(),
      onGuestPlay: async () => {
        this.showingClassPicker = false;
        this.activeTab = 'dive';
        this.syncTabVisibility();
        this.render(this.backend.getSnapshot());
        try {
          await this.connectOnlineWithAuth({ ensureGuest: true });
        } catch (err) {
          this.diveView.setOnlineError(err instanceof Error ? err.message : String(err));
          this.render(this.backend.getSnapshot());
        }
      },
      onOpenDebug: () => this.toggleDebugModal(),
    });

    this.hubFrame = el('div', 'meta-shell-frame');

    // Top Navigation Bar (Hall & Dive merged into a single 'Dive' home tab)
    const topBar = el('header', 'meta-top-bar');
    const brand = el('div', 'meta-brand');
    brand.innerHTML = `<img class="meta-brand-emblem" src="${UI_ART.emblem}" alt="" draggable="false" /><span class="meta-brand-title">RIFTIDE</span><span class="meta-brand-ver">GUILDHALL</span>`;

    const nav = el('nav', 'meta-nav');
    for (const t of NAV_TABS) {
      const btn = el('button', `meta-nav-btn${t.id === this.activeTab ? ' active' : ''}`, t.label);
      btn.type = 'button';
      btn.dataset.metaTab = t.id;
      btn.addEventListener('click', () => this.setActiveTab(t.id));
      this.navBtns.set(t.id, btn);
      nav.append(btn);
    }

    this.statusBar = el('div', 'meta-top-status');
    this.modePill = el('button', 'mts-pill mts-pill-btn offline', 'OFFLINE');
    this.modePill.type = 'button';
    this.modePill.id = 'top-online-btn';
    this.modePill.title = 'Manage Online Connection & Server';
    this.modePill.addEventListener('click', () => this.openAccountModal());
    this.authPill = el('button', 'mts-pill mts-pill-btn', 'SIGN IN');
    this.authPill.type = 'button';
    this.authPill.id = 'top-auth-btn';
    this.authPill.title = 'Sign In or Manage Sanctuary Account';
    this.authPill.addEventListener('click', () => this.openAccountModal());
    this.namePill = el('span', 'mts-pill', 'Raider');
    this.lvPill = el('span', 'mts-pill', 'Lv 1');
    this.goldPill = el('span', 'mts-pill gold', '0g');

    this.friendsBtn = el('button', 'pill-btn mts-action-btn', 'Friends (0)');
    this.friendsBtn.type = 'button';
    this.friendsBtn.id = 'top-friends-btn';
    this.friendsBtn.addEventListener('click', () => this.toggleFriendsModal());

    this.debugBtn = el('button', 'pill-btn mts-action-btn', 'Debug (F3)');
    this.debugBtn.type = 'button';
    this.debugBtn.id = 'top-debug-btn';
    this.debugBtn.addEventListener('click', () => this.toggleDebugModal());

    this.statusBar.append(
      this.modePill,
      this.authPill,
      this.namePill,
      this.lvPill,
      this.goldPill,
      this.friendsBtn,
      this.debugBtn
    );
    topBar.append(brand, nav, this.statusBar);

    this.noticeBar = el('div', 'meta-notice-bar hidden');
    this.stage = el('main', 'meta-stage');

    // Instantiate modular tab views
    this.diveView = new DiveTabView(backend, {
      defaultServerUrl: cb.defaultServerUrl,
      autoOpenOnline: cb.autoOpenOnline,
      auth: this.auth,
      initialServerAuth: this.serverAuth,
      onConnectWithAuth: (opts) => this.connectOnlineWithAuth(opts),
      onDiscoverAuth: async (url) => {
        const info = await this.auth.discoverServerAuth(url);
        this.serverAuth = info;
        if (info.mode === 'supabase') await this.auth.fetchAuthSettings();
        this.accountModal.setState({ serverAuth: info });
        return info;
      },
      onAuthChanged: () => {
        if (this.accountModal) this.render(this.backend.getSnapshot());
      },
      onMapChange: cb.onMapChange,
      onLaunchClass: cb.onLaunchClass,
      onSwitchTab: (tab) => this.setActiveTab(tab),
      onChangeClassStep: () => this.showClassPicker(),
    });
    this.inventoryView = new InventoryTabView(backend, this.tooltip);
    this.sanctuaryView = new SanctuaryTabView(backend);
    this.skinsView = new SkinsTabView(backend, {
      onSkinEquipped: () => cb.onTestAudio?.(),
    });
    this.merchantsView = new MerchantsTabView(backend, this.tooltip);
    this.marketView = new MarketTabView(backend, () => this.openAccountModal(), this.tooltip);
    this.settingsView = new SettingsTabView(backend, { onTestAudio: cb.onTestAudio });

    this.stage.append(
      this.diveView.element,
      this.inventoryView.element,
      this.sanctuaryView.element,
      this.skinsView.element,
      this.merchantsView.element,
      this.marketView.element,
      this.settingsView.element
    );

    this.hubFrame.append(topBar, this.noticeBar, this.stage);
    this.element.append(this.classPickerView.element, this.hubFrame);
    parent.append(this.element);

    // Friends & Invites drawer (hidden by default; opened from top bar)
    this.friendsModal = new FriendsDrawerModal(this.element, backend);
    this.accountModal = new AccountAuthModal(this.element, backend, {
      auth: this.auth,
      defaultServerUrl: cb.defaultServerUrl,
      onConnectOnline: (opts) => this.connectOnlineWithAuth(opts),
      onDisconnectOnline: () => this.backend.disconnectOnline(),
      onAuthChanged: () => {
        this.diveView.invalidate();
        this.render(this.backend.getSnapshot());
      },
    });
    this.accountModal.setState({ serverAuth: this.serverAuth });
    // Debug Quick-Dive panel mounted on document.body so F3 works in Hub AND mid-raid
    this.debugModal = new DebugQuickDiveModal(document.body, backend.getSnapshot().activeMap, {
      onQuickDive: (cid, mapId, bots) => cb.onQuickDive(cid, mapId, bots),
      onToggleColliders: cb.onToggleColliders,
    });

    this.backend.subscribe((snap) => this.render(snap));
    this.syncTabVisibility();
    this.render(this.backend.getSnapshot());
    if (cb.autoOpenOnline || this.serverAuth.mode === 'supabase') {
      void this.bootstrapAuth();
    }
  }

  private openAccountModal(notice?: string): void {
    this.friendsModal.setOpen(false);
    this.accountModal.setState({ serverAuth: this.serverAuth });
    this.accountModal.setOpen(true, notice);
  }

  private async bootstrapAuth(): Promise<void> {
    const info = await this.auth.discoverServerAuth(this.defaultServerUrl);
    this.serverAuth = info;
    this.diveView.syncServerAuth(info);
    this.accountModal.setState({ serverAuth: info });

    if (info.mode === 'supabase') {
      let callbackErr = '';
      const [, callbackSession] = await Promise.all([
        this.auth.fetchAuthSettings(),
        this.auth.consumeOAuthCallbackFromUrl().catch((err) => {
          callbackErr = err instanceof Error ? err.message : String(err);
          return null;
        }),
      ]);

      if (callbackErr) {
        this.diveView.setOnlineError(callbackErr);
        this.accountModal.setState({ error: callbackErr });
        this.accountModal.setOpen(true);
      } else if (callbackSession) {
        this.backend.setVerifiedRaider(!callbackSession.user.isAnonymous);
        this.diveView.setOnlineNotice('Signed in — connecting to Sanctuary...');
        this.enterHub('dive');
        await this.connectOnlineWithAuth({ closeModalOnConnect: true }).catch(() => {});
        return;
      } else {
        const existing = await this.auth.ensureValidSession();
        if (existing) {
          this.backend.setVerifiedRaider(!existing.user.isAnonymous);
          if (!this.showingClassPicker && this.backend.getSnapshot().connectionStatus === 'disconnected') {
            await this.connectOnlineWithAuth().catch(() => {});
            return;
          }
        }
      }
    }
    this.diveView.invalidate();
    this.render(this.backend.getSnapshot());
  }

  private async connectOnlineWithAuth(
    opts: {
      serverUrl?: string;
      joinCode?: string;
      ensureGuest?: boolean;
      closeModalOnConnect?: boolean;
    } = {}
  ): Promise<void> {
    if (this.authBusy) return;
    const targetUrl = (opts.serverUrl ?? this.diveView.getServerUrl() ?? this.defaultServerUrl).trim();
    if (!targetUrl) throw new Error('Enter a server URL.');

    const info = await this.auth.discoverServerAuth(targetUrl);
    this.serverAuth = info;
    this.diveView.syncServerAuth(info);
    this.accountModal.setState({ serverAuth: info });

    if (info.mode === 'supabase') {
      this.authBusy = true;
      this.diveView.setAuthBusy(true);
      this.accountModal.setState({ busy: true, error: '' });
      this.render(this.backend.getSnapshot());
      try {
        let session = await this.auth.ensureValidSession();
        if (!session) {
          if (!opts.ensureGuest) throw new Error('Sign in as Guest or Email first.');
          session = await this.auth.signInAnonymously();
        }
        this.backend.setVerifiedRaider(!session.user.isAnonymous);
        const curSnap = this.backend.getSnapshot();
        const ex = await this.auth.exchangeLobbySession(info.httpOrigin, curSnap.save.callsign);
        this.backend.setVerifiedRaider(!ex.isAnonymous);
        this.backend.connectOnline(targetUrl, ex.callsign || curSnap.save.callsign, '', ex.lobbyToken);
        this.diveView.setOnlineError('');
        if (opts.closeModalOnConnect) this.accountModal.setOpen(false);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.diveView.setOnlineError(msg);
        this.accountModal.setState({ error: msg });
        throw err;
      } finally {
        this.authBusy = false;
        this.diveView.setAuthBusy(false);
        this.accountModal.setState({ busy: false });
        this.diveView.invalidate();
        this.render(this.backend.getSnapshot());
      }
      return;
    }

    const code = (opts.joinCode ?? '').trim();
    if (!code) throw new Error('Join code is required.');
    const curSnap = this.backend.getSnapshot();
    this.backend.connectOnline(targetUrl, curSnap.save.callsign, code);
    if (opts.closeModalOnConnect) this.accountModal.setOpen(false);
  }

  getActiveTab(): MetaTabId {
    return this.activeTab;
  }

  isClassPickerOpen(): boolean {
    return this.visible && this.showingClassPicker;
  }

  /** True while the shell (and its opaque painted backdrop) is covering the 3D canvas. */
  isVisible(): boolean {
    return this.visible;
  }

  showClassPicker(): void {
    this.showingClassPicker = true;
    this.friendsModal.setOpen(false);
    this.tooltip.hide();
    this.syncTabVisibility();
    this.render(this.backend.getSnapshot());
  }

  enterHub(tab: MetaTabId = 'dive'): void {
    this.showingClassPicker = false;
    this.setActiveTab(tab);
  }

  toggleFriendsModal(): void {
    this.friendsModal.setOpen(!this.friendsModal.isOpen());
  }

  toggleDebugModal(): void {
    this.debugModal.setOpen(!this.debugModal.isOpen(), this.backend.getSnapshot().activeMap);
  }

  /**
   * Handles Escape across any open modal, drawer, sub-modal, or Hub tab.
   * Returns true if an overlay/menu was closed or navigated back.
   */
  handleEscape(): boolean {
    const splitModal = document.querySelector('.split-modal-backdrop');
    if (splitModal) {
      splitModal.remove();
      return true;
    }
    if (this.accountModal.isOpen()) {
      this.accountModal.setOpen(false);
      return true;
    }
    if (this.debugModal.isOpen()) {
      this.debugModal.setOpen(false);
      return true;
    }
    if (this.friendsModal.isOpen()) {
      this.friendsModal.setOpen(false);
      return true;
    }
    if (this.visible && !this.showingClassPicker) {
      if (this.activeTab === 'dive' && this.diveView.closeSubModal()) {
        return true;
      }
      if (this.activeTab !== 'dive') {
        this.setActiveTab('dive');
        return true;
      }
    }
    return false;
  }

  setVisible(show: boolean): void {
    const changed = this.visible !== show;
    this.visible = show;
    if (!changed) return;
    this.element.classList.toggle('show', show);
    if (!show) {
      this.tooltip.hide();
      this.friendsModal.setOpen(false);
      this.accountModal.setOpen(false);
    } else {
      this.syncTabVisibility();
      this.render(this.backend.getSnapshot());
    }
  }

  setActiveTab(tab: MetaTabId): void {
    const normalized: MetaTabId = tab === 'hall' ? 'dive' : tab;
    this.showingClassPicker = false;
    this.activeTab = normalized;
    const focused = document.activeElement as HTMLElement | null;
    if (focused && focused.classList.contains('meta-nav-btn')) {
      focused.blur();
    }
    this.tooltip.hide();
    this.syncTabVisibility();
    if (normalized === 'market') {
      this.backend.refreshMarket();
    }
    this.render(this.backend.getSnapshot());
  }

  private syncTabVisibility(): void {
    this.classPickerView.element.classList.toggle('hidden', !this.showingClassPicker);
    this.hubFrame.classList.toggle('hidden', this.showingClassPicker);
    // Drives which painted backdrop is shown and how strongly it is dimmed behind dense tabs
    this.element.dataset.scene = this.showingClassPicker
      ? 'picker'
      : this.activeTab === 'dive'
        ? 'hall'
        : 'hub';

    for (const [id, btn] of this.navBtns) {
      btn.classList.toggle('active', id === this.activeTab);
    }
    this.diveView.element.classList.toggle('hidden', this.activeTab !== 'dive');
    this.inventoryView.element.classList.toggle('hidden', this.activeTab !== 'inventory');
    this.sanctuaryView.element.classList.toggle('hidden', this.activeTab !== 'skills');
    this.skinsView.element.classList.toggle('hidden', this.activeTab !== 'skins');
    this.merchantsView.element.classList.toggle('hidden', this.activeTab !== 'merchants');
    this.marketView.element.classList.toggle('hidden', this.activeTab !== 'market');
    this.settingsView.element.classList.toggle('hidden', this.activeTab !== 'settings');
  }

  render(snap: MetaSnapshot): void {
    if (this.friendsModal?.isOpen()) {
      this.friendsModal.render(snap);
    }
    if (this.accountModal?.isOpen()) {
      this.accountModal.render(snap);
    }
    if (!this.visible) return;

    if (this.showingClassPicker) {
      this.classPickerView.render(snap);
      return;
    }

    const xp = xpProgressInLevel(snap.save.xp, this.backend.catalog.progression);
    const pendingBadge = snap.invites.length + snap.friendRequestsIn.length;

    const modeCls = snap.mode === 'online' ? 'online' : 'offline';
    const modeLabel =
      snap.connectionStatus === 'connected' || snap.connectionStatus === 'in_raid'
        ? 'ONLINE'
        : snap.connectionStatus === 'connecting'
          ? 'CONNECTING…'
          : 'OFFLINE';
    const modeClass = `mts-pill mts-pill-btn ${modeCls}`;
    if (this.modePill.className !== modeClass) this.modePill.className = modeClass;
    if (this.modePill.textContent !== modeLabel) this.modePill.textContent = modeLabel;

    const sbSession = this.auth.getSession();
    const isVerified = sbSession ? !sbSession.user.isAnonymous : snap.save.verifiedRaider;
    const isGuestSession = Boolean(sbSession?.user.isAnonymous);
    let authLabel = 'SIGN IN';
    let authCls = 'mts-pill mts-pill-btn';
    if (isVerified) {
      authLabel = 'VERIFIED ✓';
      authCls = 'mts-pill mts-pill-btn online';
    } else if (isGuestSession || snap.mode === 'online') {
      authLabel = 'GUEST · LINK';
      authCls = 'mts-pill mts-pill-btn gold';
    } else if (this.serverAuth.mode === 'supabase') {
      authLabel = 'SIGN IN';
      authCls = 'mts-pill mts-pill-btn cta';
    }
    if (this.authPill.textContent !== authLabel) this.authPill.textContent = authLabel;
    if (this.authPill.className !== authCls) this.authPill.className = authCls;
    if (this.namePill.textContent !== snap.save.callsign) this.namePill.textContent = snap.save.callsign;
    const lvText = `Lv ${xp.level}`;
    if (this.lvPill.textContent !== lvText) this.lvPill.textContent = lvText;
    const goldText = `${snap.save.gold}g`;
    if (this.goldPill.textContent !== goldText) this.goldPill.textContent = goldText;

    const friendsCls = `pill-btn mts-action-btn${pendingBadge > 0 ? ' active' : ''}`;
    const friendsTxt =
      pendingBadge > 0
        ? `Friends (${snap.friends.length}) · ${pendingBadge}!`
        : `Friends (${snap.friends.length})`;
    if (this.friendsBtn.className !== friendsCls) this.friendsBtn.className = friendsCls;
    if (this.friendsBtn.textContent !== friendsTxt) this.friendsBtn.textContent = friendsTxt;

    if (snap.lastError) {
      this.noticeBar.textContent = `⚠ ${snap.lastError}`;
      this.noticeBar.className = 'meta-notice-bar err';
    } else if (snap.lastToast) {
      this.noticeBar.textContent = `✓ ${snap.lastToast}`;
      this.noticeBar.className = 'meta-notice-bar ok';
    } else {
      this.noticeBar.className = 'meta-notice-bar hidden';
    }

    switch (this.activeTab) {
      case 'hall':
      case 'dive':
        this.diveView.render(snap);
        break;
      case 'inventory':
        this.inventoryView.render(snap);
        break;
      case 'skills':
        this.sanctuaryView.render(snap);
        break;
      case 'skins':
        this.skinsView.render(snap);
        break;
      case 'merchants':
        this.merchantsView.render(snap);
        break;
      case 'market':
        this.marketView.render(snap);
        break;
      case 'settings':
        this.settingsView.render(snap);
        break;
    }
  }
}
