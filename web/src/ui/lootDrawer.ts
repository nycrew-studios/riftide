import {
  WORN_SLOT,
  type BodyContainerInfo,
  type ChestContainerInfo,
  type FloorPileInfo,
  type HeroInventoryInfo,
  type ItemSlotInfo,
} from '../sim/types';

export interface LootDrawerActions {
  onTakeChestItem: (chestIdx: number, slot: number) => void;
  onTakeBodyItem: (bodyIdx: number, slot: number) => void;
  onTakePileItem: (pileIdx: number, slot: number) => void;
  onEquipBagSlot: (bagSlot: number) => void;
  onUnequipWornSlot: (wornSlotIdx: number) => void;
  onDropBagSlot: (bagSlot: number) => void;
  onDropWornSlot: (wornSlotIdx: number) => void;
  onSplitBagSlot: (bagSlot: number, targetSlot: number, count: number) => void;
  onMergeBagSlot: (fromSlot: number, toSlot: number, count: number) => void;
  onSortBag: () => void;
  onClose: () => void;
}

const WORN_SLOT_BY_NAME: Record<string, number> = {
  weapon: WORN_SLOT.WEAPON,
  head: WORN_SLOT.HEAD,
  body: WORN_SLOT.BODY,
  shield: WORN_SLOT.SHIELD,
  legs: WORN_SLOT.LEGS,
  hands: WORN_SLOT.HANDS,
  feet: WORN_SLOT.FEET,
  back: WORN_SLOT.BACK,
  necklace: 8,
  ring: 9,
  ring_2: 10,
};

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

function fmtKg(grams: number): string {
  return `${(grams / 1000).toFixed(1)}kg`;
}

export class LootDrawer {
  readonly element: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly actions: LootDrawerActions;
  private lastSig = '';

  constructor(parent: HTMLElement, actions: LootDrawerActions) {
    this.actions = actions;
    this.element = el('div', 'hud-panel loot-drawer hidden');
    this.element.id = 'loot-drawer';

    const header = el('div', 'loot-header');
    this.titleEl = el('span', 'loot-title', 'GEAR & PACK');
    const closeBtn = el('button', 'pill-btn', '×');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.actions.onClose());
    header.append(this.titleEl, closeBtn);

    this.bodyEl = el('div', 'loot-list');
    this.element.append(header, this.bodyEl);
    parent.append(this.element);
  }

  render(
    visible: boolean,
    chest: ChestContainerInfo | null,
    body: BodyContainerInfo | null,
    pile: FloorPileInfo | null,
    inv: HeroInventoryInfo | null
  ): void {
    this.element.classList.toggle('hidden', !visible);
    if (!visible) return;

    const cSig = chest
      ? `C:${chest.index}:${chest.scanning}:${chest.scanningSlot ?? -1}:${Math.round((chest.scanProgress ?? 0) * 20)}:${chest.slots.map((x) => `${x.slot}-${x.itemId}-${x.count}-${x.revealed}`).join(',')}`
      : 'C:none';
    const bSig = body
      ? `D:${body.index}:${body.scanning}:${body.scanningSlot ?? -1}:${Math.round((body.scanProgress ?? 0) * 20)}:${body.slots.map((x) => `${x.slot}-${x.itemId}-${x.count}-${x.revealed}`).join(',')}`
      : 'D:none';
    const pSig = pile
      ? `P:${pile.index}:${pile.slots.map((x) => `${x.slot}-${x.itemId}-${x.count}`).join(',')}`
      : 'P:none';
    const invSig = inv
      ? `B:${inv.carriedGrams ?? 0}:${inv.encumbrance ?? 'light'}:${Object.entries(inv.worn).map(([k, v]) => `${k}=${v}`).join(',')}:${inv.bag.map((x) => `${x.slot}-${x.itemId}-${x.count}-${x.foundInRaid ? 1 : 0}`).join(',')}`
      : 'B:none';

    const sig = `${cSig}|${bSig}|${pSig}|${invSig}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    this.bodyEl.innerHTML = '';

    if (chest) {
      this.titleEl.textContent = chest.scanning ? 'SEARCHING CHEST…' : 'VAULT CHEST';
      this.renderContainerSlots(
        chest.slots,
        chest.scanning,
        chest.scanningSlot ?? -1,
        chest.scanProgress ?? 0,
        'Chest is empty',
        (slot) => this.actions.onTakeChestItem(chest.index, slot)
      );
      return;
    }

    if (body) {
      const prefix = body.isMonster ? 'SLAIN FOE' : 'FALLEN RAIDER';
      this.titleEl.textContent = body.scanning
        ? `SEARCHING ${body.ownerName.toUpperCase()}…`
        : `${prefix} · ${body.ownerName.toUpperCase()}`;
      this.renderContainerSlots(
        body.slots,
        body.scanning,
        body.scanningSlot ?? -1,
        body.scanProgress ?? 0,
        'Body has been picked clean',
        (slot) => this.actions.onTakeBodyItem(body.index, slot)
      );
      return;
    }

    if (pile) {
      this.titleEl.textContent = `FLOOR LOOT PILE #${pile.index + 1}`;
      this.renderContainerSlots(
        pile.slots,
        false,
        -1,
        0,
        'Pile is empty',
        (slot) => this.actions.onTakePileItem(pile.index, slot)
      );
      return;
    }

    // Hero Inventory / Pack view
    this.titleEl.textContent = 'GEAR, SAFE POCKET & PACK';
    this.renderInventory(inv);
  }

  private renderContainerSlots(
    slots: ItemSlotInfo[],
    scanning: boolean,
    scanningSlot: number,
    scanProgress: number,
    emptyText: string,
    onTake: (slot: number) => void
  ): void {
    if (scanning) {
      const scanBar = el('div', 'scan-progress-wrap');
      const pct = Math.round(Math.max(0, Math.min(1, scanProgress)) * 100);
      scanBar.innerHTML = `
        <div class="scan-progress-lbl"><span>Scanning container…</span><span>${pct}%</span></div>
        <div class="scan-progress-track"><div class="scan-progress-fill" style="width:${pct}%"></div></div>
      `;
      this.bodyEl.append(scanBar);
    }

    if (slots.length === 0) {
      this.bodyEl.append(el('div', 'loot-empty', scanning ? 'Searching…' : emptyText));
      return;
    }

    for (const item of slots) {
      const row = el('div', `loot-row tier-${Math.min(5, Math.max(1, item.tier))}`);
      if (!item.revealed) {
        const isCurrent = scanning && item.slot === scanningSlot;
        row.innerHTML = `<span class="loot-name dim">${isCurrent ? 'Scanning item…' : 'Unsearched slot'}</span>`;
      } else {
        const qty = item.count > 1 ? ` ×${item.count}` : '';
        const mass = item.massG ? ` · ${fmtKg(item.massG * item.count)}` : '';
        const fir = item.foundInRaid ? ' <span class="fir-tag">FIR</span>' : '';
        const nameEl = el('span', 'loot-name');
        nameEl.innerHTML = `${item.displayName}${qty} <span class="loot-sub">(${item.value}g${mass})</span>${fir}`;
        const takeBtn = el('button', 'pill-btn take-btn', 'Take');
        takeBtn.type = 'button';
        takeBtn.addEventListener('click', () => onTake(item.slot));
        row.append(nameEl, takeBtn);
      }
      this.bodyEl.append(row);
    }
  }

  private renderInventory(inv: HeroInventoryInfo | null): void {
    if (!inv) {
      this.bodyEl.append(el('div', 'loot-empty', 'No inventory loaded'));
      return;
    }

    // Weight, bulk & durability summary
    const carried = inv.carriedGrams ?? 0;
    const limit = inv.weightLimitGrams ?? 30000;
    const pct = Math.min(100, Math.round((carried / Math.max(1, limit)) * 100));
    const enc = inv.encumbrance ?? 'light';
    const runPct = Math.round(((inv.runPermille ?? 1000) / 1000) * 100);
    const weightBox = el('div', `weight-box enc-${enc}`);
    weightBox.innerHTML = `
      <div class="weight-head">
        <span>CARRY ${fmtKg(carried)} / ${fmtKg(limit)}</span>
        <span class="enc-badge enc-${enc}">${enc.toUpperCase()} · ${runPct}% SPD</span>
      </div>
      <div class="weight-track"><div class="weight-fill enc-${enc}" style="width:${pct}%"></div></div>
      <div class="weight-meta">DMG ${(inv.damagePermille / 10).toFixed(0)}% · ARM ${(inv.armourPermille / 10).toFixed(0)}% · BULK ${inv.bulkPoints ?? 0}</div>
    `;
    this.bodyEl.append(weightBox);

    // Safe Pocket (Slot 0)
    const safeSlotIdx = inv.safeSlot ?? 0;
    const safeItem = inv.bag.find((b) => b.slot === safeSlotIdx);
    const safeBox = el('div', 'safe-slot-box');
    const safeHead = el('div', 'safe-slot-head');
    safeHead.innerHTML = `<span>🔒 SAFE POCKET (SLOT 0)</span><span class="safe-note">Kept on death</span>`;
    safeBox.append(safeHead);
    if (safeItem) {
      const row = el('div', `loot-row safe-row tier-${Math.min(5, Math.max(1, safeItem.tier))}`);
      const qty = safeItem.count > 1 ? ` ×${safeItem.count}` : '';
      const nameEl = el('span', 'loot-name', `${safeItem.displayName}${qty} (${safeItem.value}g)`);
      const dropBtn = el('button', 'pill-btn danger-btn', 'Drop');
      dropBtn.type = 'button';
      dropBtn.addEventListener('click', () => this.actions.onDropBagSlot(safeItem.slot));
      row.append(nameEl, dropBtn);
      safeBox.append(row);
    } else {
      safeBox.append(el('div', 'loot-empty compact', 'Empty · Move a valuable or key here to protect it'));
    }
    this.bodyEl.append(safeBox);

    // Worn Gear section (with simulated durability indicator)
    const wornEntries = Object.entries(inv.wornItems ?? {});
    if (wornEntries.length > 0) {
      this.bodyEl.append(el('div', 'drawer-sec-title', 'WORN LOADOUT (ONLY WEAPON CHANGES 3D LOOK)'));
      for (const [slotName, item] of wornEntries) {
        const row = el('div', `loot-row worn-row tier-${Math.min(5, Math.max(1, item.tier))}`);
        const nameEl = el('span', 'loot-name');
        nameEl.innerHTML = `<span class="slot-tag">${slotName}</span> ${item.displayName} <span class="dur-tag" title="Gear Durability">100%</span>`;
        const btns = el('div', 'loot-btn-row');
        const slotIdx = WORN_SLOT_BY_NAME[slotName];
        if (slotIdx !== undefined) {
          const uneqBtn = el('button', 'pill-btn', 'Pack');
          uneqBtn.type = 'button';
          uneqBtn.title = 'Unequip to bag';
          uneqBtn.addEventListener('click', () => this.actions.onUnequipWornSlot(slotIdx));
          const dropBtn = el('button', 'pill-btn danger-btn', 'Drop');
          dropBtn.type = 'button';
          dropBtn.addEventListener('click', () => this.actions.onDropWornSlot(slotIdx));
          btns.append(uneqBtn, dropBtn);
        }
        row.append(nameEl, btns);
        this.bodyEl.append(row);
      }
    }

    // Pack header + Sort button
    const bagItems = inv.bag.filter((b) => b.slot !== safeSlotIdx);
    const packHead = el('div', 'drawer-sec-head');
    packHead.append(el('span', 'drawer-sec-title', `PACK (${bagItems.length}/${(inv.bagSlots ?? 50) - 1})`));
    const sortBtn = el('button', 'pill-btn', 'Sort');
    sortBtn.type = 'button';
    sortBtn.id = 'sort-bag-btn';
    sortBtn.addEventListener('click', () => this.actions.onSortBag());
    packHead.append(sortBtn);
    this.bodyEl.append(packHead);

    if (bagItems.length === 0) {
      this.bodyEl.append(el('div', 'loot-empty', 'Pack empty · Search chests, bodies, or floor piles'));
      return;
    }

    for (const item of bagItems) {
      const row = el('div', `loot-row tier-${Math.min(5, Math.max(1, item.tier))}`);
      const qty = item.count > 1 ? ` ×${item.count}` : '';
      const mass = item.massG ? ` · ${fmtKg(item.massG * item.count)}` : '';
      const fir = item.foundInRaid ? ' <span class="fir-tag">FIR</span>' : '';
      const nameEl = el('span', 'loot-name');
      nameEl.innerHTML = `${item.displayName}${qty} <span class="loot-sub">(${item.value}g${mass})</span>${fir}`;

      const btns = el('div', 'loot-btn-row');
      if (item.wornSlot && item.wornSlot !== 'utility' && item.kind !== 'shield') {
        const eqBtn = el('button', 'pill-btn equip-btn', 'Equip');
        eqBtn.type = 'button';
        eqBtn.addEventListener('click', () => this.actions.onEquipBagSlot(item.slot));
        btns.append(eqBtn);
      }
      // Move valuable/key into Safe Pocket (slot 0)
      const isSafeKind = item.kind === 'valuable' || item.kind === 'key';
      if (isSafeKind && (!safeItem || (safeItem.itemId === item.itemId && (item.maxStack ?? 1) > safeItem.count))) {
        const safeBtn = el('button', 'pill-btn safe-btn', 'Safe');
        safeBtn.type = 'button';
        safeBtn.title = 'Move into Safe Pocket (slot 0)';
        safeBtn.addEventListener('click', () => {
          if (!safeItem) {
            this.actions.onSplitBagSlot(item.slot, safeSlotIdx, item.count);
          } else {
            this.actions.onMergeBagSlot(item.slot, safeSlotIdx, 0);
          }
        });
        btns.append(safeBtn);
      }
      // Stack split
      if (item.count > 1) {
        const splitBtn = el('button', 'pill-btn', 'Split');
        splitBtn.type = 'button';
        splitBtn.title = 'Split stack in half';
        splitBtn.addEventListener('click', () =>
          this.actions.onSplitBagSlot(item.slot, -1, Math.max(1, Math.floor(item.count / 2)))
        );
        btns.append(splitBtn);
      }
      // Stack merge onto another matching stack with room
      const maxStack = item.maxStack ?? 1;
      if (maxStack > 1) {
        const mergeTarget = bagItems.find(
          (other) => other.slot !== item.slot && other.itemId === item.itemId && other.count < maxStack
        );
        if (mergeTarget) {
          const mergeBtn = el('button', 'pill-btn', 'Merge');
          mergeBtn.type = 'button';
          mergeBtn.title = 'Merge into matching stack';
          mergeBtn.addEventListener('click', () => this.actions.onMergeBagSlot(item.slot, mergeTarget.slot, 0));
          btns.append(mergeBtn);
        }
      }
      const dropBtn = el('button', 'pill-btn danger-btn', 'Drop');
      dropBtn.type = 'button';
      dropBtn.title = 'Drop onto floor pile';
      dropBtn.addEventListener('click', () => this.actions.onDropBagSlot(item.slot));
      btns.append(dropBtn);

      row.append(nameEl, btns);
      this.bodyEl.append(row);
    }
  }
}
