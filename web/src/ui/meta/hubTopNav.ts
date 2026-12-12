import type { MetaTabId } from '../../meta/types';
import { UI_ART } from '../art';
import { HUB_TABS, type HubBadges } from './hubNav';
import { hubIcon } from './hubIcons';

/** True on touch layouts and narrow windows: the top bar switches to its compact row (SPEC-0015 §3.1). */
export function wantsCompactNav(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.get('touch') === '1' || window.matchMedia('(max-width: 900px)').matches;
}

/** Everything the top bar shows. `MetaHubShell` builds one per render. */
export interface HubTopNavState {
  activeTab: MetaTabId;
  badges: HubBadges;
  modeLabel: string;
  modeOnline: boolean;
  authLabel: string;
  /** Kit tag tone of the sign-in pill. */
  authTone: 'muted' | 'teal' | 'brass' | 'cobalt';
  callsign: string;
  level: number;
  gold: number;
  friendsCount: number;
  /** Invites plus incoming friend requests. */
  friendsPending: number;
}

export interface HubTopNavCallbacks {
  onTab: (tab: MetaTabId) => void;
  onOpenAccount: () => void;
  onFriends: () => void;
  onDebug: () => void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

/**
 * Hub top bar (SPEC-0015 §3.1): kit `.rc-topnav`. Brand left, eight tabs centred, account pills, gold and Friends right.
 * Tabs keep `.meta-nav-btn[data-meta-tab]` because Gate 11 reads them. The compact (touch) mode is CSS only:
 * `MetaHubShell` toggles `.rc-topnav--compact`.
 */
export class HubTopNav {
  readonly element: HTMLElement;
  private readonly tabs = new Map<MetaTabId, { btn: HTMLButtonElement; badge: HTMLElement }>();
  private readonly tabsWrap: HTMLElement;
  private readonly modePill: HTMLButtonElement;
  private readonly authPill: HTMLButtonElement;
  private readonly who: HTMLElement;
  private readonly lvTag: HTMLElement;
  private readonly goldNum: HTMLElement;
  private readonly goldPlate: HTMLElement;
  private readonly friendsBtn: HTMLButtonElement;
  private readonly friendsLabel: HTMLElement;
  private lastActive: MetaTabId | null = null;
  private badgeKey = '';
  private badgeTimer: ReturnType<typeof setInterval> | null = null;

  constructor(cb: HubTopNavCallbacks) {
    this.element = el('header', 'rc-topnav hub-nav');

    const brand = el('div', 'rc-topnav__brand');
    brand.innerHTML = `<img src="${UI_ART.emblem}" alt="" draggable="false" /><span class="rc-topnav__name">Riftide</span><span class="rc-topnav__where">Sanctuary</span>`;

    this.tabsWrap = el('nav', 'rc-topnav__tabs');
    this.tabsWrap.setAttribute('aria-label', 'Sanctuary');
    for (const t of HUB_TABS) {
      const btn = el('button', 'rc-tab rc-tab--nav meta-nav-btn');
      btn.type = 'button';
      btn.dataset.metaTab = t.id;
      btn.title = t.label; // below 1040 px the tab shows its icon only
      btn.innerHTML = `${hubIcon(t.icon, 'rc-tab__icon')}<span class="rc-tab__full">${t.label}</span><span class="rc-tab__short" aria-hidden="true">${t.short}</span>`;
      const badge = el('span', 'rc-rail__badge');
      badge.hidden = true;
      btn.append(badge);
      btn.addEventListener('click', () => cb.onTab(t.id));
      this.tabs.set(t.id, { btn, badge });
      this.tabsWrap.append(btn);
    }

    const end = el('div', 'rc-topnav__end');
    this.modePill = el('button', 'rc-tag rc-tag--muted hub-nav__mode');
    this.modePill.type = 'button';
    this.modePill.id = 'top-online-btn';
    this.modePill.title = 'Manage online connection and server';
    this.modePill.addEventListener('click', () => cb.onOpenAccount());
    this.authPill = el('button', 'rc-tag rc-tag--muted hub-nav__auth');
    this.authPill.type = 'button';
    this.authPill.id = 'top-auth-btn';
    this.authPill.title = 'Sign in or manage your Sanctuary account';
    this.authPill.addEventListener('click', () => cb.onOpenAccount());
    this.who = el('span', 'hub-nav__who');
    this.lvTag = el('span', 'rc-tag rc-tag--cobalt hub-nav__lv');
    this.goldPlate = el('span', 'rc-plate hub-gold rc-topnav__keep');
    const coin = el('span', 'rc-coin');
    coin.setAttribute('aria-hidden', 'true');
    this.goldNum = el('span', 'rc-num');
    this.goldPlate.append(coin, this.goldNum);
    this.friendsBtn = el('button', 'rc-btn rc-btn--sm hub-friends rc-topnav__keep');
    this.friendsBtn.type = 'button';
    this.friendsBtn.id = 'top-friends-btn';
    this.friendsBtn.addEventListener('click', () => cb.onFriends());
    this.friendsBtn.innerHTML = `${hubIcon('users')}`;
    this.friendsLabel = el('span', 'hub-friends__label');
    this.friendsBtn.append(this.friendsLabel);
    const debugBtn = el('button', 'rc-btn rc-btn--sm hub-debug', 'Debug (F3)');
    debugBtn.type = 'button';
    debugBtn.id = 'top-debug-btn';
    debugBtn.addEventListener('click', () => cb.onDebug());

    end.append(this.modePill, this.authPill, this.who, this.lvTag, this.goldPlate, this.friendsBtn, debugBtn);
    this.element.append(brand, this.tabsWrap, end);
  }

  /** Toggle the compact row (touch or a narrow window). */
  setCompact(compact: boolean): void {
    this.element.classList.toggle('rc-topnav--compact', compact);
  }

  /**
   * Re-read the badges every 1 s while the hub is visible, so a finished Scout mission shows without a snapshot change.
   * The DOM changes only when a count changes.
   */
  watchBadges(read: () => HubBadges, isVisible: () => boolean): void {
    if (this.badgeTimer !== null) clearInterval(this.badgeTimer);
    this.badgeTimer = setInterval(() => {
      if (isVisible()) this.applyBadges(read());
    }, 1000);
  }

  private applyBadges(badges: HubBadges): void {
    const key = HUB_TABS.map((t) => badges[t.id] ?? 0).join(',');
    if (key === this.badgeKey) return;
    this.badgeKey = key;
    for (const t of HUB_TABS) {
      const entry = this.tabs.get(t.id);
      if (!entry) continue;
      const n = badges[t.id] ?? 0;
      entry.badge.hidden = n <= 0;
      setText(entry.badge, n > 0 ? String(n) : '');
      entry.btn.setAttribute('aria-label', n > 0 ? `${t.label}, ${n} waiting` : t.label);
    }
  }

  update(s: HubTopNavState): void {
    for (const t of HUB_TABS) {
      const entry = this.tabs.get(t.id);
      if (!entry) continue;
      const current = t.id === s.activeTab;
      entry.btn.classList.toggle('is-current', current);
      if (current) entry.btn.setAttribute('aria-current', 'page');
      else entry.btn.removeAttribute('aria-current');
    }
    this.applyBadges(s.badges);
    if (this.lastActive !== s.activeTab) {
      this.lastActive = s.activeTab;
      this.tabs.get(s.activeTab)?.btn.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }

    setText(this.modePill, s.modeLabel);
    this.modePill.className = `rc-tag ${s.modeOnline ? 'rc-tag--teal' : 'rc-tag--muted'} hub-nav__mode`;
    setText(this.authPill, s.authLabel);
    this.authPill.className = `rc-tag rc-tag--${s.authTone} hub-nav__auth`;
    setText(this.who, s.callsign);
    setText(this.lvTag, `Lv ${s.level}`);
    setText(this.goldNum, s.gold.toLocaleString('en-US'));
    this.goldPlate.setAttribute('aria-label', `Gold ${s.gold}`);
    const pending = s.friendsPending > 0;
    setText(this.friendsLabel, pending ? `Friends (${s.friendsCount}) · ${s.friendsPending}!` : `Friends (${s.friendsCount})`);
    this.friendsBtn.classList.toggle('is-attention', pending);
    this.friendsBtn.setAttribute('aria-label', pending ? `Friends, ${s.friendsPending} waiting` : `Friends, ${s.friendsCount}`);
  }
}
