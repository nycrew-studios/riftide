import type { GltfActorLibrary } from '../../actors/gltfActors';
import { WardrobeStage } from './wardrobeStage';
import { xpProgressInLevel } from '../../meta/catalog';
import type { MapId, MetaBackend, MetaSnapshot, MetaTabId, MetaTabTarget, RewardTarget } from '../../meta/types';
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
import { ClassTabView } from './classTab';
import { afterSettlement, back, canBack, diveFlowAt, firstEntryFlow, nextStep, openSub, prevStep, type DiveFlow } from './diveFlow';
import { diveKeyAction, keyLikeFromEvent } from './diveKeys';
import { el } from './diveParts';
import { DiveTabView } from './diveTab';
import { HUB_ICON_SPRITE } from './hubIcons';
import { applyTabKeys, applyTabVisibility, HUB_TAB_ORDER, type HubTabPages } from './hubLedgerKeys';
import { hubBadges, noticeOf, tabOfTarget, topNavStateOf } from './hubNav';
import { HubTopNav, wantsCompactNav } from './hubTopNav';
import { InventoryTabView } from './inventoryTab';
import type { LedgerTabHost } from './ledgerTab';
import { MarketTabView } from './marketTab';
import { MerchantsTabView } from './merchantsTab';
import { SanctuaryTabView } from './sanctuaryTab';
import { SettingsTabView } from './settingsTab';
import { StoreTabView } from './storeTab';
import { DebugQuickDiveModal, FriendsDrawerModal } from './socialAndDebugModals';
import './hubShell.css';
import './ledgerScreens.css';
import './diveFlow.css';

export interface MetaShellCallbacks {
  heroLibrary?: GltfActorLibrary;
  defaultServerUrl: string;
  autoOpenOnline: boolean;
  onLaunchClass: (cid: PlayerClassId, bots: BotRaidConfig) => void;
  onQuickDive: (cid: PlayerClassId, mapId: MapId, bots: BotRaidConfig) => void;
  onMapChange: (mapId: MapId) => void;
  onToggleColliders?: () => void;
  onTestAudio?: () => void;
}

export class MetaHubShell {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private readonly tooltip: ItemTooltipHost;
  private readonly hubFrame: HTMLElement;
  private readonly topNav: HubTopNav;
  private readonly noticeBar: HTMLElement;
  private mapNotice: ReturnType<typeof noticeOf> = null;
  private readonly stage: HTMLElement;

  private readonly classPickerView: ClassPickerView;
  private readonly diveView: DiveTabView;
  private readonly inventoryView: InventoryTabView;
  private readonly sanctuaryView: SanctuaryTabView;
  private readonly classView: ClassTabView;
  private readonly storeView: StoreTabView;
  private readonly merchantsView: MerchantsTabView;
  private readonly marketView: MarketTabView;
  private readonly settingsView: SettingsTabView;
  private readonly pages: HubTabPages;
  private readonly friendsModal: FriendsDrawerModal;
  private readonly debugModal: DebugQuickDiveModal;
  private readonly accountModal: AccountAuthModal;
  private readonly auth: SupabaseAuthController;
  private readonly defaultServerUrl: string;
  private serverAuth: ServerAuthInfo;
  private authBusy = false;

  private activeTab: MetaTabId = 'dive';
  /** Dive tab step and sub-view. View state, not game state (SPEC-0015 §3.4). First entry shows the kit check. */
  private flow: DiveFlow = firstEntryFlow();
  /** A deep link set the flow while the shell was hidden: keep it when the shell shows. */
  private keepFlowOnShow = false;
  private pendingReward: RewardTarget | null = null;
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
    this.element.insertAdjacentHTML('afterbegin', HUB_ICON_SPRITE);

    // Painted backdrops: title key art behind the Class Picker, the Sanctuary painting behind the Hub (un-blurred)
    const backdrop = el('div', 'meta-backdrop');
    const titleLayer = el('div', 'meta-backdrop-layer scene-title');
    titleLayer.style.backgroundImage = `url(${UI_ART.bgTitle})`;
    const sanctuaryLayer = el('div', 'meta-backdrop-layer scene-sanctuary');
    sanctuaryLayer.style.backgroundImage = `url(${UI_ART.bgSanctuary})`;
    backdrop.append(titleLayer, sanctuaryLayer, el('div', 'meta-backdrop-vignette'));
    this.element.append(backdrop);

    // Step 1: Class Picker Entry Screen (before entering the Hub)
    this.classPickerView = new ClassPickerView(backend, {
      auth: this.auth,
      isSupabaseMode: () => this.serverAuth.mode === 'supabase',
      onClassPicked: () => {
        this.leaveClassPicker();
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
        this.leaveClassPicker();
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

    // Top bar: kit .rc-topnav, eight tabs (SPEC-0015 §3.1)
    this.topNav = new HubTopNav({
      onTab: (tab) => this.setActiveTab(tab),
      onOpenAccount: () => this.openAccountModal(),
      onFriends: () => this.toggleFriendsModal(),
      onDebug: () => this.toggleDebugModal(),
    });
    this.topNav.setCompact(wantsCompactNav());
    window.addEventListener('resize', () => this.topNav.setCompact(wantsCompactNav()));

    this.noticeBar = el('div', 'meta-notice-bar hidden');
    this.noticeBar.setAttribute('role', 'status');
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
      onFlowChange: (flow) => this.setFlow(flow),
      isBlocked: () => this.modalOpen(),
    });
    this.inventoryView = new InventoryTabView(backend, this.tooltip);
    // List + ledger tabs (SPEC-0016). Esc is routed by `handleEscape`, so their views do not act on it.
    const ledgerHost: LedgerTabHost = {
      wardrobe: cb.heroLibrary ? new WardrobeStage(cb.heroLibrary) : undefined,
      open: (target) => this.setActiveTab(target),
      back: () => void this.handleEscape(),
      isBlocked: () => this.modalOpen(),
    };
    this.sanctuaryView = new SanctuaryTabView(backend, ledgerHost);
    this.classView = new ClassTabView(backend, ledgerHost, { onSkinEquipped: () => cb.onTestAudio?.() });
    this.storeView = new StoreTabView(backend, ledgerHost);
    this.merchantsView = new MerchantsTabView(backend, ledgerHost);
    this.marketView = new MarketTabView(backend, ledgerHost, () => this.openAccountModal());
    this.settingsView = new SettingsTabView(backend, { onTestAudio: cb.onTestAudio }, ledgerHost);

    this.pages = {
      dive: {
        element: this.diveView.element,
        render: (snap) => {
          const root = this.diveView.element;
          const frame = root.firstElementChild;
          this.diveView.render(snap, this.flow);
          // A rebuilt list starts at the first card. Keep the chosen destination in sight.
          if (this.flow.step === 'map' && !this.flow.sub && frame !== root.firstElementChild) {
            root.querySelector('.hub-map[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
        },
        setActive: (on) => this.diveView.setActive(on),
      },
      inventory: this.inventoryView,
      class: this.classView,
      sanctuary: this.sanctuaryView,
      merchants: this.merchantsView,
      market: this.marketView,
      store: this.storeView,
      settings: this.settingsView,
    };
    this.stage.append(...HUB_TAB_ORDER.map((id) => this.pages[id].element));

    this.hubFrame.append(this.topNav.element, this.noticeBar, this.stage);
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

    document.addEventListener('keydown', (e) => this.onDiveKey(e));
    this.backend.subscribe((snap) => this.render(snap));
    this.syncTabVisibility();
    if (cb.autoOpenOnline) [this.flow, this.keepFlowOnShow] = [diveFlowAt('party'), true]; // Party, no sub-view
    this.topNav.watchBadges(() => hubBadges(this.backend.getSnapshot(), Date.now()), () => this.visible);
    this.render(this.backend.getSnapshot());
    if (cb.autoOpenOnline || this.serverAuth.mode === 'supabase') {
      void this.bootstrapAuth();
    }
  }

  /** The class picker is done: show the hub on the Dive tab. */
  private leaveClassPicker(): void {
    this.showingClassPicker = false;
    this.activeTab = 'dive';
    this.syncTabVisibility();
    this.render(this.backend.getSnapshot());
  }

  /** Account, Friends or Debug is open: it owns the keys. */
  private modalOpen(): boolean {
    return Boolean(this.accountModal?.isOpen() || this.friendsModal?.isOpen() || this.debugModal?.isOpen());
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

  /** Current Dive step and sub-view (view state; tests and deep links read it). */
  getDiveFlow(): DiveFlow {
    return this.flow;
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

  /**
   * Deep link (SPEC-0015 §3.2): a tab id, an old alias, or `{ tab, step?, sub? }`.
   * Called while the shell is hidden (back from a raid), the Dive tab lands on Party · Kit check unless the link says otherwise.
   */
  enterHub(target: MetaTabTarget = 'dive'): void {
    this.pendingReward = null;
    const tab = tabOfTarget(target);
    this.showingClassPicker = false;
    const link = typeof target === 'string' ? null : target;
    if (!this.visible) {
      this.flow = afterSettlement();
      this.keepFlowOnShow = true;
    }
    if (tab === 'dive' && link && (link.step || link.sub)) {
      this.flow = link.sub === 'kit' ? { step: 'party', sub: 'kit' } : { step: link.step ?? 'party', sub: link.sub ?? null };
      this.keepFlowOnShow = true;
    }
    this.setActiveTab(target);
  }

  /** SPEC-0021 AC-22. Settlement closes before the hub can give keyboard focus to a row. */
  openReward(target: RewardTarget): void {
    this.enterHub(target.kind === 'task' ? 'merchants' : { tab: 'dive', sub: 'contracts' });
    if (this.visible) this.focusReward(target);
    else this.pendingReward = target;
  }

  private focusReward(target: RewardTarget): void {
    if (target.kind === 'task') this.merchantsView.selectTask(target.vendor, target.id);
    else this.diveView.selectContract(target.cadence, target.id);
    // A daily contract may have expired. Never transfer focus to a different reward or simulate a tap.
    const row = this.pages[this.activeTab].element.querySelector<HTMLElement>('.rc-row[aria-selected="true"]');
    if (row?.dataset.rowId === target.id) row.focus();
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
      if (this.activeTab === 'dive') {
        if (this.diveView.closeSubModal()) return true;
        // Close Contracts or Kit check, then step back Dive → Map → Party. Nothing left to close: stay.
        if (canBack(this.flow)) {
          this.setFlow(back(this.flow));
          return true;
        }
        return false;
      }
      this.setActiveTab('dive');
      return true;
    }
    return false;
  }

  setVisible(show: boolean): void {
    const changed = this.visible !== show;
    this.visible = show;
    if (!changed) return;
    this.element.classList.toggle('show', show);
    this.syncLedgerKeys();
    if (!show) {
      this.tooltip.hide();
      this.friendsModal.setOpen(false);
      this.accountModal.setOpen(false);
    } else {
      // Back from a raid: land on Party · Kit check so the player sees what came back (SPEC-0015 §3.4).
      if (!this.keepFlowOnShow) this.flow = afterSettlement();
      this.keepFlowOnShow = false;
      this.diveView.invalidate();
      this.syncTabVisibility();
      this.render(this.backend.getSnapshot());
      if (this.pendingReward) {
        const reward = this.pendingReward;
        this.pendingReward = null;
        this.focusReward(reward);
      }
    }
  }

  setActiveTab(target: MetaTabTarget): void {
    const normalized = tabOfTarget(target);
    this.showingClassPicker = false;
    const changed = this.activeTab !== normalized;
    this.activeTab = normalized;
    const focused = document.activeElement as HTMLElement | null;
    if (focused && focused.classList.contains('meta-nav-btn')) {
      focused.blur();
    }
    this.tooltip.hide();
    if (changed && normalized === 'dive') this.diveView.markShown();
    this.syncTabVisibility();
    if (normalized === 'market') {
      this.backend.refreshMarket();
    }
    this.render(this.backend.getSnapshot());
    // Deep link from Store / Class: select that hero or skin (SPEC-0016 §3.3, §3.4).
    if (typeof target !== 'string') {
      if (normalized === 'class') this.classView.focusOn(target.classId, target.skinId);
      else if (normalized === 'store') this.storeView.focusOn(target.skinId);
    }
  }

  /** The Dive flow changed (a chip, a prompt, a key or Esc). */
  private setFlow(flow: DiveFlow): void {
    if (flow.step === this.flow.step && flow.sub === this.flow.sub) return;
    this.flow = flow;
    this.diveView.invalidate();
    this.render(this.backend.getSnapshot());
  }

  private onDiveKey(e: KeyboardEvent): void {
    if (!this.visible || this.showingClassPicker || this.activeTab !== 'dive' || this.modalOpen()) return;
    const action = diveKeyAction(keyLikeFromEvent(e), this.flow);
    if (!action) return;
    e.preventDefault();
    if (action === 'prev') this.setFlow(prevStep(this.flow));
    else if (action === 'next') this.setFlow(nextStep(this.flow));
    else if (action === 'contracts') this.setFlow(openSub(this.flow, 'contracts'));
    else if (action === 'vault') this.setActiveTab('inventory');
    else this.diveView.launch();
  }

  private syncTabVisibility(): void {
    this.classPickerView.element.classList.toggle('hidden', !this.showingClassPicker);
    this.hubFrame.classList.toggle('hidden', this.showingClassPicker);
    // Drives which painted backdrop is shown. The Sanctuary painting is un-blurred behind every hub tab (SPEC-0015 §3.5).
    this.element.dataset.scene = this.showingClassPicker ? 'picker' : 'sanctuary';
    this.element.dataset.hubTab = this.activeTab;

    applyTabVisibility(this.pages, this.activeTab);
    this.syncLedgerKeys();
  }

  /** Page keys (Q / E / Enter) run only on the shown page, and only while the shell is on screen. */
  private syncLedgerKeys(): void {
    applyTabKeys(this.pages, this.activeTab, this.visible && !this.showingClassPicker);
  }

  setMapNotice(text: string, failed: boolean): void {
    this.mapNotice = text ? { text, tone: failed ? 'err' : 'ok' } : null;
    this.renderNotice(this.backend.getSnapshot());
  }

  private renderNotice(snap: MetaSnapshot): void {
    const notice = (this.activeTab === 'dive' && this.mapNotice) || noticeOf(snap);
    const localWarning = snap.mode === 'offline' && !snap.lastError && snap.localSaveStatus && snap.localSaveStatus !== 'available';
    this.noticeBar.toggleAttribute('data-launch-notice', Boolean(this.mapNotice || localWarning));
    this.noticeBar.textContent = notice?.text ?? '';
    this.noticeBar.className = `meta-notice-bar ${notice?.tone ?? 'hidden'}`;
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
    const user = this.auth.getSession()?.user ?? null;
    this.topNav.update(
      topNavStateOf({ snap, activeTab: this.activeTab, level: xp.level, now: Date.now(), session: user, supabaseServer: this.serverAuth.mode === 'supabase' })
    );

    this.renderNotice(snap);

    this.pages[this.activeTab].render(snap);
  }
}
