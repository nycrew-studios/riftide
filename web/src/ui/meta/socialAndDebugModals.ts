import {
  MAP_DEFS,
  type MapId,
  type MetaBackend,
  type MetaSnapshot,
} from '../../meta/types';
import type { BotRaidConfig, PlayerClassId } from '../../sim/types';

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
 * Collapsible Friends & Invites drawer opened from the Hub top bar (never pinned on Dive).
 * Starts empty with zero mock players — populated only by real players/invites.
 */
export class FriendsDrawerModal {
  readonly element: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly backend: MetaBackend;
  private open = false;
  private friendDraft = '';
  private lastSig = '';

  constructor(parent: HTMLElement, backend: MetaBackend) {
    this.backend = backend;
    this.element = el('div', 'meta-modal-backdrop hidden');
    this.element.id = 'friends-modal';
    this.panel = el('div', 'meta-card meta-drawer-card');
    this.element.append(this.panel);
    this.element.addEventListener('click', (e) => {
      if (e.target === this.element) this.setOpen(false);
    });
    parent.append(this.element);
  }

  isOpen(): boolean {
    return this.open;
  }

  setOpen(next: boolean): void {
    this.open = next;
    this.element.classList.toggle('hidden', !next);
    if (next) {
      this.lastSig = '';
      this.render(this.backend.getSnapshot());
    }
  }

  render(snap: MetaSnapshot): void {
    if (!this.open) return;
    const sig = JSON.stringify({
      m: snap.mode,
      f: snap.friends,
      inv: snap.invites,
      in: snap.friendRequestsIn,
      out: snap.friendRequestsOut,
    });
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    const activeEl = document.activeElement as HTMLInputElement | null;
    const focusedId = activeEl?.id ?? '';
    this.panel.innerHTML = '';

    const head = el('div', 'meta-card-head-row');
    head.append(el('span', 'meta-card-head', `FRIENDS & INVITES (${snap.friends.length})`));
    const closeBtn = el('button', 'pill-btn', '× Close (Esc)');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.setOpen(false));
    head.append(closeBtn);
    this.panel.append(head);

    // Add friend form
    const addRow = el('div', 'friends-add-row');
    const addInput = el('input', 'online-input');
    addInput.id = 'friend-add-input';
    addInput.type = 'text';
    addInput.placeholder = 'Enter player callsign…';
    addInput.value = this.friendDraft;
    addInput.addEventListener('input', () => {
      this.friendDraft = addInput.value;
    });
    const addBtn = el('button', 'pill-btn active', 'Add Friend');
    addBtn.type = 'button';
    addBtn.addEventListener('click', () => {
      const res = this.backend.sendFriendRequest(this.friendDraft);
      if (res.ok) {
        this.friendDraft = '';
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      }
    });
    addRow.append(addInput, addBtn);
    this.panel.append(addRow);

    // Squad invites
    if (snap.invites.length > 0) {
      const invSec = el('div', 'friends-section');
      invSec.append(el('div', 'meta-lbl', 'SQUAD INVITES'));
      for (const from of snap.invites) {
        const row = el('div', 'friend-row req');
        row.append(el('span', '', `Squad invite from ${from}`));
        const btns = el('div', 'loot-btn-row');
        const acc = el('button', 'pill-btn active', 'Accept');
        acc.type = 'button';
        acc.addEventListener('click', () => this.backend.acceptSquadInvite(from));
        const dec = el('button', 'pill-btn', 'Decline');
        dec.type = 'button';
        dec.addEventListener('click', () => this.backend.declineSquadInvite(from));
        btns.append(acc, dec);
        row.append(btns);
        invSec.append(row);
      }
      this.panel.append(invSec);
    }

    // Incoming friend requests
    if (snap.friendRequestsIn.length > 0) {
      const reqSec = el('div', 'friends-section');
      reqSec.append(el('div', 'meta-lbl', 'FRIEND REQUESTS'));
      for (const req of snap.friendRequestsIn) {
        const row = el('div', 'friend-row req');
        row.append(el('span', '', req));
        const btns = el('div', 'loot-btn-row');
        const acc = el('button', 'pill-btn active', 'Accept');
        acc.type = 'button';
        acc.addEventListener('click', () => this.backend.acceptFriendRequest(req));
        const dec = el('button', 'pill-btn', 'Decline');
        dec.type = 'button';
        dec.addEventListener('click', () => this.backend.declineFriendRequest(req));
        btns.append(acc, dec);
        row.append(btns);
        reqSec.append(row);
      }
      this.panel.append(reqSec);
    }

    // Friends list (starts completely empty until real players are added!)
    const listSec = el('div', 'friends-section');
    listSec.append(el('div', 'meta-lbl', 'YOUR FRIENDS'));
    const list = el('div', 'friends-list');
    if (snap.friends.length === 0) {
      list.append(
        el(
          'div',
          'loot-empty',
          snap.mode === 'online'
            ? 'No friends added yet. Enter a connected raider callsign above.'
            : 'No friends yet. Connect to a server or add a player callsign above.'
        )
      );
    } else {
      for (const f of snap.friends) {
        const row = el('div', 'friend-row');
        const dot = f.inRaid ? 'in-raid' : f.online ? 'online' : 'offline';
        const statusTxt = f.inRaid ? 'IN RAID' : f.online ? 'SANCTUARY' : 'OFFLINE';
        const info = el('div', 'friend-info');
        info.innerHTML = `<span class="friend-dot ${dot}"></span><span>${f.name}</span><span class="friend-status">${statusTxt}</span>`;
        const btns = el('div', 'loot-btn-row');
        if (f.online && !f.inRaid) {
          const invBtn = el('button', 'pill-btn', 'Invite');
          invBtn.type = 'button';
          invBtn.addEventListener('click', () => this.backend.inviteToSquad(f.name));
          btns.append(invBtn);
        }
        const rmBtn = el('button', 'pill-btn danger-btn', '×');
        rmBtn.type = 'button';
        rmBtn.title = 'Remove friend';
        rmBtn.addEventListener('click', () => this.backend.removeFriend(f.name));
        btns.append(rmBtn);
        row.append(info, btns);
        list.append(row);
      }
    }
    listSec.append(list);
    this.panel.append(listSec);
    if (focusedId) {
      const restored = this.panel.querySelector(`#${focusedId}`) as HTMLInputElement | null;
      restored?.focus();
    }
  }
}

export interface DebugQuickDiveCallbacks {
  onQuickDive: (cid: PlayerClassId, mapId: MapId, bots: BotRaidConfig) => void;
  onToggleColliders?: () => void;
}

/**
 * Debug Quick-Dive panel (F3 or top-bar Debug button) for instant testing with any class & map,
 * skipping all menus cleanly. Also mirrors `window.__riftide.quickDive(classId, mapId?, bots?)`.
 */
export class DebugQuickDiveModal {
  readonly element: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly cb: DebugQuickDiveCallbacks;
  private open = false;
  private selectedMap: MapId = 'citadel_grounds';
  private botPreset: 'solo' | 'skirmish' = 'skirmish';

  constructor(parent: HTMLElement, initialMap: MapId, cb: DebugQuickDiveCallbacks) {
    this.selectedMap = initialMap;
    this.cb = cb;
    this.element = el('div', 'meta-modal-backdrop hidden');
    this.element.id = 'debug-quickdive-modal';
    this.panel = el('div', 'meta-card debug-modal-card');
    this.element.append(this.panel);
    this.element.addEventListener('click', (e) => {
      if (e.target === this.element) this.setOpen(false);
    });
    parent.append(this.element);
  }

  isOpen(): boolean {
    return this.open;
  }

  setOpen(next: boolean, currentMap?: MapId): void {
    if (currentMap) this.selectedMap = currentMap;
    this.open = next;
    this.element.classList.toggle('hidden', !next);
    if (next) this.render();
  }

  private render(): void {
    this.panel.innerHTML = '';

    const head = el('div', 'meta-card-head-row');
    head.append(el('span', 'meta-card-head', 'DEBUG MENU · INSTANT QUICK DIVE'));
    const closeBtn = el('button', 'pill-btn', '× Close (Esc)');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.setOpen(false));
    head.append(closeBtn);
    this.panel.append(
      head,
      el('div', 'meta-card-sub', 'Testing shortcut: jump directly into a raid with any class without stepping through menus.')
    );

    // Map selector
    const mapRow = el('div', 'debug-row');
    mapRow.append(el('span', 'meta-lbl', 'MAP'));
    const mapBtns = el('div', 'bot-pill-row');
    for (const m of MAP_DEFS) {
      const b = el('button', `pill-btn${this.selectedMap === m.id ? ' active' : ''}`, m.name);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.selectedMap = m.id;
        this.render();
      });
      mapBtns.append(b);
    }
    mapRow.append(mapBtns);
    this.panel.append(mapRow);

    // Bot preset selector
    const botRow = el('div', 'debug-row');
    botRow.append(el('span', 'meta-lbl', 'BOTS'));
    const botBtns = el('div', 'bot-pill-row');
    for (const p of [
      { id: 'solo' as const, label: 'Solo (0 Ally / 0 Rival)' },
      { id: 'skirmish' as const, label: 'Skirmish (1 Ally / 2 Rival)' },
    ]) {
      const b = el('button', `pill-btn${this.botPreset === p.id ? ' active' : ''}`, p.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.botPreset = p.id;
        this.render();
      });
      botBtns.append(b);
    }
    botRow.append(botBtns);
    this.panel.append(botRow);

    // Instant class dive buttons
    const launchRow = el('div', 'debug-class-row');
    const botsCfg: BotRaidConfig =
      this.botPreset === 'solo'
        ? { allyCount: 0, rivalCount: 0, difficulty: 'normal' }
        : { allyCount: 1, rivalCount: 2, difficulty: 'normal' };

    const classes: Array<{ id: PlayerClassId; label: string }> = [
      { id: 'player', label: 'Quick Dive: Swordmaster' },
      { id: 'z_archer', label: 'Quick Dive: Ranger' },
      { id: 'wizard', label: 'Quick Dive: Mage' },
    ];
    for (const c of classes) {
      const btn = el('button', 'action-btn debug-dive-btn', c.label);
      btn.type = 'button';
      btn.dataset.debugDiveClass = c.id;
      btn.addEventListener('click', () => {
        this.setOpen(false);
        this.cb.onQuickDive(c.id, this.selectedMap, botsCfg);
      });
      launchRow.append(btn);
    }
    this.panel.append(launchRow);

    const extras = el('div', 'debug-foot');
    if (this.cb.onToggleColliders) {
      const colBtn = el('button', 'pill-btn', 'Toggle Hitbox / Collider Debug');
      colBtn.type = 'button';
      colBtn.addEventListener('click', () => this.cb.onToggleColliders?.());
      extras.append(colBtn);
    }
    extras.append(
      el('div', 'online-dim', 'Console: __riftide.quickDive("player" | "z_archer" | "wizard", "sunken_vault") · URL: ?quickdive=player')
    );
    this.panel.append(extras);
  }
}
