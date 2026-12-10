import { xpProgressInLevel } from '../../meta/catalog';
import type { MapId, MetaBackend, MetaSnapshot, MetaTabId } from '../../meta/types';
import type { BotRaidConfig, PlayerClassId } from '../../sim/types';
import { ItemTooltipHost } from '../itemTooltip';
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
  private readonly modePill: HTMLElement;
  private readonly authPill: HTMLElement;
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

  private activeTab: MetaTabId = 'dive';
  private showingClassPicker = true;
  private visible = true;

  constructor(parent: HTMLElement, backend: MetaBackend, cb: MetaShellCallbacks) {
    this.backend = backend;
    this.tooltip = new ItemTooltipHost(document.body);

    // Keep #picker-screen id and .screen.show classes so existing selectors stay consistent
    this.element = el('div', 'screen show meta-shell-screen');
    this.element.id = 'picker-screen';

    // Step 1: Class Picker Entry Screen (before entering the Hub)
    this.classPickerView = new ClassPickerView(backend, {
      onClassPicked: () => {
        this.showingClassPicker = false;
        this.activeTab = 'dive';
        this.syncTabVisibility();
        this.render(this.backend.getSnapshot());
      },
      onOpenDebug: () => this.toggleDebugModal(),
    });

    this.hubFrame = el('div', 'meta-shell-frame hidden');

    // Top Navigation Bar (Hall & Dive merged into a single 'Dive' home tab)
    const topBar = el('header', 'meta-top-bar');
    const brand = el('div', 'meta-brand');
    brand.innerHTML = `<span class="meta-brand-title">RIFTIDE</span><span class="meta-brand-ver">GUILDHALL</span>`;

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
    this.modePill = el('span', 'mts-pill offline', 'OFFLINE');
    this.authPill = el('span', 'mts-pill', 'GUEST');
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
    this.marketView = new MarketTabView(backend);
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
    // Debug Quick-Dive panel mounted on document.body so F3 works in Hub AND mid-raid
    this.debugModal = new DebugQuickDiveModal(document.body, backend.getSnapshot().activeMap, {
      onQuickDive: (cid, mapId, bots) => cb.onQuickDive(cid, mapId, bots),
      onToggleColliders: cb.onToggleColliders,
    });

    this.backend.subscribe((snap) => this.render(snap));
    this.syncTabVisibility();
    this.render(this.backend.getSnapshot());
  }

  getActiveTab(): MetaTabId {
    return this.activeTab;
  }

  isClassPickerOpen(): boolean {
    return this.visible && this.showingClassPicker;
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
    } else {
      this.syncTabVisibility();
      this.render(this.backend.getSnapshot());
    }
  }

  setActiveTab(tab: MetaTabId): void {
    const normalized: MetaTabId = tab === 'hall' ? 'dive' : tab;
    this.showingClassPicker = false;
    this.activeTab = normalized;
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
    if (this.friendsModal.isOpen()) {
      this.friendsModal.render(snap);
    }
    if (!this.visible) return;

    if (this.showingClassPicker) {
      this.classPickerView.render(snap);
      return;
    }

    const xp = xpProgressInLevel(snap.save.xp, this.backend.catalog.progression);
    const modeCls = snap.mode === 'online' ? 'online' : 'offline';
    const modeLabel = snap.mode === 'online' ? 'ONLINE' : 'OFFLINE';
    const pendingBadge = snap.invites.length + snap.friendRequestsIn.length;

    const modeClass = `mts-pill ${modeCls}`;
    if (this.modePill.className !== modeClass) this.modePill.className = modeClass;
    if (this.modePill.textContent !== modeLabel) this.modePill.textContent = modeLabel;
    const authLabel = snap.save.verifiedRaider ? 'VERIFIED' : 'GUEST';
    const authCls = `mts-pill${snap.save.verifiedRaider ? ' online' : ''}`;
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
