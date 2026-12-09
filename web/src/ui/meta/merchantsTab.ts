import {
  computeRepairCost,
  computeVendorLoyalty,
  quoteVendorItem,
} from '../../meta/catalog';
import {
  WORN_SLOT_ORDER,
  type MetaBackend,
  type MetaItemInstance,
  type MetaSnapshot,
} from '../../meta/types';
import { createItemTile, type GridTileData } from '../inventoryGrid';
import { itemGlyph, type ItemTooltipHost } from '../itemTooltip';

type MerchantSubMode = 'buy' | 'sell' | 'barter' | 'repair' | 'contracts';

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

export class MerchantsTabView {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private readonly tooltip: ItemTooltipHost;
  private activeVendorId: string;
  private mode: MerchantSubMode = 'buy';
  private lastSig = '';

  constructor(backend: MetaBackend, tooltip: ItemTooltipHost) {
    this.backend = backend;
    this.tooltip = tooltip;
    this.activeVendorId = backend.catalog.merchants[0]?.id ?? 'garran_flint';
    this.element = el('div', 'meta-page meta-merchants-page');
  }

  render(snap: MetaSnapshot): void {
    const sig = `${snap.save.rev}|${this.activeVendorId}|${this.mode}|${snap.rerollUsedToday}|${snap.contracts.map((c) => `${c.def.id}:${c.progress}:${c.claimed}`).join(',')}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    this.tooltip.hide();
    this.element.innerHTML = '';

    // Top row: Merchant selector strip + Contracts Ledger toggle
    const vendorStrip = el('div', 'merchant-strip');
    for (const m of this.backend.catalog.merchants) {
      const loy = computeVendorLoyalty(this.backend.catalog, snap.save, m.id);
      const isSelected = this.activeVendorId === m.id && this.mode !== 'contracts';
      const btn = el('button', `merchant-pill${isSelected ? ' active' : ''}`);
      btn.type = 'button';
      btn.dataset.vendorId = m.id;
      btn.innerHTML = `
        <div class="mp-name">${m.name}</div>
        <div class="mp-sub">${m.title} · LL${loy.level}</div>
      `;
      btn.addEventListener('click', () => {
        this.activeVendorId = m.id;
        if (this.mode === 'contracts') this.mode = 'buy';
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      vendorStrip.append(btn);
    }

    const contractsBtn = el(
      'button',
      `merchant-pill contracts-pill${this.mode === 'contracts' ? ' active' : ''}`
    );
    contractsBtn.type = 'button';
    contractsBtn.id = 'merchants-contracts-btn';
    const readyCount = snap.contracts.filter((c) => c.completed && !c.claimed).length;
    contractsBtn.innerHTML = `
      <div class="mp-name">Contracts Ledger${readyCount > 0 ? ` (${readyCount} Ready)` : ''}</div>
      <div class="mp-sub">Daily · Weekly · Vendor Tasks</div>
    `;
    contractsBtn.addEventListener('click', () => {
      this.mode = 'contracts';
      this.lastSig = '';
      this.render(this.backend.getSnapshot());
    });
    vendorStrip.append(contractsBtn);
    this.element.append(vendorStrip);

    if (this.mode === 'contracts') {
      this.renderContractsLedger(snap);
      return;
    }

    const vendor = this.backend.catalog.merchantById.get(this.activeVendorId) ?? this.backend.catalog.merchants[0];
    if (!vendor) return;
    const loyalty = computeVendorLoyalty(this.backend.catalog, snap.save, vendor.id);

    // Vendor Info & Loyalty Header + Mode Tabs
    const headCard = el('div', 'meta-card merchant-header-card');
    const infoLeft = el('div', 'mh-left');
    infoLeft.innerHTML = `
      <div class="mh-name">${vendor.name} <span class="mh-title">· ${vendor.title}</span></div>
      <div class="mh-line">${vendor.line}</div>
      <div class="mh-loyalty">
        <span class="loy-badge">LOYALTY LV ${loyalty.level}</span>
        <span>Sell Rate: <strong>${Math.round(loyalty.currentDef.sellRatePermille / 10)}%</strong></span>
        <span>Spent: <strong>${loyalty.spent}g</strong></span>
        <span>Rep: <strong>${loyalty.rep}</strong></span>
        ${
          loyalty.nextDef
            ? `<span class="dim">Next LL${loyalty.nextDef.level}: Lv ${loyalty.nextDef.charLevel}, ${loyalty.nextDef.spent}g spent, ${loyalty.nextDef.rep} rep</span>`
            : `<span class="ok">MAX LOYALTY</span>`
        }
      </div>
    `;

    const modeTabs = el('div', 'merchant-mode-tabs');
    const modes: Array<{ id: MerchantSubMode; label: string }> = [
      { id: 'buy', label: 'Buy Stock' },
      { id: 'sell', label: 'Sell Gear' },
      { id: 'barter', label: `Barter (${vendor.barter.length})` },
      { id: 'repair', label: 'Repair' },
    ];
    for (const md of modes) {
      const b = el('button', `pill-btn${this.mode === md.id ? ' active' : ''}`, md.label);
      b.type = 'button';
      b.dataset.merchantMode = md.id;
      b.addEventListener('click', () => {
        this.mode = md.id;
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      modeTabs.append(b);
    }

    headCard.append(infoLeft, modeTabs);
    this.element.append(headCard);

    if (this.mode === 'buy') this.renderBuyView(snap, vendor.id);
    else if (this.mode === 'sell') this.renderSellView(snap, vendor.id);
    else if (this.mode === 'barter') this.renderBarterView(snap, vendor.id);
    else if (this.mode === 'repair') this.renderRepairView(snap, vendor.id);
  }

  private renderBuyView(snap: MetaSnapshot, vendorId: string): void {
    const vendor = this.backend.catalog.merchantById.get(vendorId)!;
    const card = el('div', 'meta-card merchant-body-card');
    card.append(
      el('div', 'meta-card-head', `BUY STOCK · YOUR GOLD: ${snap.save.gold}g`),
      el('div', 'meta-card-sub', 'Purchased items are placed into your Stash. Higher tiers unlock with Merchant Loyalty.')
    );

    const grid = el('div', 'merchant-buy-grid');
    for (const itemId of vendor.stock) {
      const def = this.backend.catalog.items.get(itemId);
      if (!def) continue;
      const q = quoteVendorItem(this.backend.catalog, snap.save, vendorId, itemId);
      const canAfford = snap.save.gold >= q.buy;
      const row = el('div', `merchant-item-card tier-${Math.min(5, Math.max(1, def.tier || 1))}${q.canBuy ? '' : ' locked'}`);
      row.innerHTML = `
        <div class="mic-head">
          <span class="mic-glyph">${itemGlyph(def)}</span>
          <div>
            <div class="mic-name">${def.name}</div>
            <div class="mic-sub">T${def.tier || 1} · ${def.rarity.toUpperCase()} · ${def.slot !== 'none' ? def.slot.toUpperCase() : def.kind.toUpperCase()}</div>
          </div>
        </div>
        <div class="mic-foot">
          <span class="mic-price">${q.buy}g</span>
          <button type="button" class="pill-btn ${q.canBuy && canAfford ? 'active' : ''}" data-buy-id="${itemId}" ${!q.canBuy || !canAfford ? 'disabled' : ''}>
            ${q.canBuy ? (canAfford ? 'Buy' : 'Low Gold') : q.reason ?? 'Locked'}
          </button>
        </div>
      `;
      row.querySelector('[data-buy-id]')!.addEventListener('click', () => {
        this.backend.buyFromMerchant(vendorId, itemId);
      });
      grid.append(row);
    }
    card.append(grid);
    this.element.append(card);
  }

  private renderSellView(snap: MetaSnapshot, vendorId: string): void {
    const vendor = this.backend.catalog.merchantById.get(vendorId)!;
    const card = el('div', 'meta-card merchant-body-card');
    card.append(
      el('div', 'meta-card-head', `SELL TO ${vendor.name.toUpperCase()} · CLICK AN ELIGIBLE ITEM`),
      el('div', 'meta-card-sub', `Shows Stash & Pack items. Dimmed items are not bought by ${vendor.name}.`)
    );

    const grid = el('div', 'inv-grid merchant-sell-grid');
    const sources: Array<{ loc: string; inst: MetaItemInstance }> = [];
    snap.save.stash.forEach((inst, idx) => {
      if (inst) sources.push({ loc: `stash:${idx}`, inst });
    });
    snap.save.bag.forEach((inst, idx) => {
      if (inst) sources.push({ loc: `bag:${idx}`, inst });
    });

    if (sources.length === 0) {
      card.append(el('div', 'loot-empty', 'No items in Stash or Pack to sell.'));
      this.element.append(card);
      return;
    }

    for (const { loc, inst } of sources) {
      const def = this.backend.catalog.items.get(inst.id);
      const q = quoteVendorItem(this.backend.catalog, snap.save, vendorId, inst.id);
      const payout = q.sell * inst.count;
      const tile: GridTileData = {
        loc,
        empty: false,
        itemId: inst.id,
        name: def?.name ?? inst.id,
        kind: def?.kind ?? 'unknown',
        slot: def?.slot ?? 'none',
        rarity: def?.rarity ?? 'common',
        tier: def?.tier ?? 1,
        value: def?.value ?? 0,
        count: inst.count,
        maxStack: def?.stack ?? 1,
        massG: def?.massG ?? 500,
        fir: inst.fir,
        dur: inst.dur,
        def,
        revealed: true,
        dimmed: !q.canSell,
        badgeText: q.canSell ? `${payout}g` : undefined,
        hint: q.canSell ? `Click to sell for ${payout}g` : `${vendor.name} does not buy this item`,
      };
      grid.append(
        createItemTile(tile, {
          tooltip: this.tooltip,
          onClick: () => {
            if (q.canSell) this.backend.sellToMerchant(vendorId, loc);
          },
          onQuickAction: () => {
            if (q.canSell) this.backend.sellToMerchant(vendorId, loc);
          },
        })
      );
    }
    card.append(grid);
    this.element.append(card);
  }

  private renderBarterView(snap: MetaSnapshot, vendorId: string): void {
    const vendor = this.backend.catalog.merchantById.get(vendorId)!;
    const loyalty = computeVendorLoyalty(this.backend.catalog, snap.save, vendorId);
    const card = el('div', 'meta-card merchant-body-card');
    card.append(
      el('div', 'meta-card-head', `BARTER OFFERS · ${vendor.name.toUpperCase()}`),
      el('div', 'meta-card-sub', 'Trade dungeon valuables from your Stash for high-tier equipment.')
    );

    const list = el('div', 'barter-list');
    vendor.barter.forEach((b, idx) => {
      const giveDef = this.backend.catalog.items.get(b.gives);
      let hasAllMats = loyalty.level >= b.loyalty;
      const reqChips = b.takes.map((req) => {
        let have = 0;
        for (const it of snap.save.stash) {
          if (it && it.id === req.id) have += it.count;
        }
        if (have < req.count) hasAllMats = false;
        const rName = this.backend.catalog.items.get(req.id)?.name ?? req.id;
        return `<span class="barter-req ${have >= req.count ? 'ok' : 'short'}">${rName} ${have}/${req.count}</span>`;
      });

      const row = el('div', 'barter-row');
      row.innerHTML = `
        <div class="barter-give">
          <span class="mic-glyph">${itemGlyph(giveDef)}</span>
          <div>
            <div class="mic-name">${giveDef?.name ?? b.gives}</div>
            <div class="mic-sub">Requires Loyalty ${b.loyalty} (You: LL${loyalty.level})</div>
          </div>
        </div>
        <div class="barter-reqs">${reqChips.join('')}</div>
      `;
      const btn = el('button', `pill-btn${hasAllMats ? ' active' : ''}`, hasAllMats ? 'Trade' : 'Requirements Missing');
      btn.type = 'button';
      btn.disabled = !hasAllMats;
      btn.addEventListener('click', () => this.backend.barterWithMerchant(vendorId, idx));
      row.append(btn);
      list.append(row);
    });
    card.append(list);
    this.element.append(card);
  }

  private renderRepairView(snap: MetaSnapshot, vendorId: string): void {
    const vendor = this.backend.catalog.merchantById.get(vendorId)!;
    const card = el('div', 'meta-card merchant-body-card');
    card.append(
      el('div', 'meta-card-head', `GEAR REPAIR · ${vendor.name.toUpperCase()}`),
      el('div', 'meta-card-sub', 'Extracted gear loses 10 durability per raid. Repairing restores durability with -2 max durability wear.')
    );

    const repairables: Array<{ loc: string; label: string; inst: MetaItemInstance }> = [];
    for (const slot of WORN_SLOT_ORDER) {
      const inst = snap.save.worn[slot];
      if (inst && (vendor.deals.includes(inst.id) || vendor.stock.includes(inst.id))) {
        const rep = computeRepairCost(this.backend.catalog, inst);
        if (rep.canRepair) repairables.push({ loc: `worn:${slot}`, label: `Worn (${slot})`, inst });
      }
    }
    snap.save.stash.forEach((inst, idx) => {
      if (inst && (vendor.deals.includes(inst.id) || vendor.stock.includes(inst.id))) {
        const rep = computeRepairCost(this.backend.catalog, inst);
        if (rep.canRepair) repairables.push({ loc: `stash:${idx}`, label: `Stash #${idx + 1}`, inst });
      }
    });

    if (repairables.length === 0) {
      card.append(el('div', 'loot-empty', `No damaged ${vendor.specialty} gear needs repair right now.`));
      this.element.append(card);
      return;
    }

    const list = el('div', 'barter-list');
    for (const item of repairables) {
      const def = this.backend.catalog.items.get(item.inst.id);
      const rep = computeRepairCost(this.backend.catalog, item.inst);
      const canAfford = snap.save.gold >= rep.cost;
      const row = el('div', 'barter-row');
      row.innerHTML = `
        <div class="barter-give">
          <span class="mic-glyph">${itemGlyph(def)}</span>
          <div>
            <div class="mic-name">${def?.name ?? item.inst.id} <span class="slot-tag">${item.label}</span></div>
            <div class="mic-sub">Durability ${rep.current}/${rep.max} → ${rep.nextMax}/${rep.nextMax}</div>
          </div>
        </div>
      `;
      const btn = el('button', `pill-btn${canAfford ? ' active' : ''}`, `Repair (${rep.cost}g)`);
      btn.type = 'button';
      btn.disabled = !canAfford;
      btn.addEventListener('click', () => this.backend.repairWithMerchant(vendorId, item.loc));
      row.append(btn);
      list.append(row);
    }
    card.append(list);
    this.element.append(card);
  }

  private renderContractsLedger(snap: MetaSnapshot): void {
    const grid = el('div', 'contracts-ledger-grid');

    // Daily & Weekly Contracts
    const dwCard = el('div', 'meta-card');
    dwCard.append(
      el('div', 'meta-card-head', 'DAILY & WEEKLY CONTRACTS'),
      el('div', 'meta-card-sub', `Progress advances automatically on raid settlement. Reroll one unfinished daily per day (${this.backend.catalog.dailyRerollGold}g).`)
    );

    const list = el('div', 'contracts-list');
    for (const c of snap.contracts) {
      const vName = this.backend.catalog.merchantById.get(c.def.vendor)?.name ?? c.def.vendor;
      const pct = Math.min(100, Math.round((c.progress / Math.max(1, c.def.n)) * 100));
      const row = el('div', `contract-card${c.completed ? ' completed' : ''}${c.claimed ? ' claimed' : ''}`);
      row.innerHTML = `
        <div class="cc-top">
          <span class="cc-cadence">${c.def.cadence.toUpperCase()}</span>
          <span class="cc-vendor">${vName}</span>
          <span class="cc-reward">+${c.def.gold}g · +${c.def.rep} Rep</span>
        </div>
        <div class="cc-title">${c.def.title}</div>
        <div class="hc-bar"><div style="width:${pct}%"></div></div>
        <div class="cc-foot"><span>Progress: <strong>${c.progress} / ${c.def.n}</strong></span></div>
      `;
      const btns = el('div', 'loot-btn-row');
      if (c.claimed) {
        btns.append(el('span', 'cc-claimed-tag', 'CLAIMED'));
      } else if (c.completed) {
        const claimBtn = el('button', 'pill-btn active', 'Claim Reward');
        claimBtn.type = 'button';
        claimBtn.addEventListener('click', () => this.backend.claimContract(c.def.id));
        btns.append(claimBtn);
      } else {
        if (!c.accepted) {
          const accBtn = el('button', 'pill-btn active', 'Accept');
          accBtn.type = 'button';
          accBtn.addEventListener('click', () => this.backend.acceptContract(c.def.id));
          btns.append(accBtn);
        }
        if (c.def.cadence === 'daily' && !snap.rerollUsedToday) {
          const rrBtn = el('button', 'pill-btn', `Reroll (${this.backend.catalog.dailyRerollGold}g)`);
          rrBtn.type = 'button';
          rrBtn.addEventListener('click', () => this.backend.rerollDailyContract(c.slot));
          btns.append(rrBtn);
        }
      }
      row.querySelector('.cc-foot')!.append(btns);
      list.append(row);
    }
    dwCard.append(list);

    // Vendor Task Chains
    const tasksCard = el('div', 'meta-card');
    tasksCard.append(
      el('div', 'meta-card-head', 'SEASON VENDOR TASK CHAINS'),
      el('div', 'meta-card-sub', 'Complete sequential vendor tasks to earn high Reputation and Stash reward items.')
    );
    const taskList = el('div', 'contracts-list');
    for (const m of this.backend.catalog.merchants) {
      const chain = snap.tasks[m.id] ?? [];
      const current = chain.find((t) => !t.claimed) ?? chain[chain.length - 1];
      if (!current) continue;
      const pct = Math.min(100, Math.round((current.progress / Math.max(1, current.def.n)) * 100));
      const rewardName = this.backend.catalog.items.get(current.def.item)?.name ?? current.def.item;
      const row = el('div', `contract-card${current.completed ? ' completed' : ''}`);
      row.innerHTML = `
        <div class="cc-top">
          <span class="cc-cadence">${m.name.toUpperCase()} · STEP ${current.def.index + 1}/${chain.length}</span>
          <span class="cc-reward">+${current.def.rep} Rep · ${rewardName}</span>
        </div>
        <div class="cc-title">${current.def.title}</div>
        <div class="hc-bar"><div style="width:${pct}%"></div></div>
        <div class="cc-foot"><span>Progress: <strong>${current.progress} / ${current.def.n}</strong></span></div>
      `;
      const btns = el('div', 'loot-btn-row');
      if (current.claimed) {
        btns.append(el('span', 'cc-claimed-tag', 'CHAIN COMPLETE'));
      } else if (current.completed) {
        const claimBtn = el('button', 'pill-btn active', 'Claim Reward');
        claimBtn.type = 'button';
        claimBtn.addEventListener('click', () => this.backend.claimVendorTask(current.def.id));
        btns.append(claimBtn);
      } else if (!current.accepted) {
        const accBtn = el('button', 'pill-btn active', 'Accept');
        accBtn.type = 'button';
        accBtn.addEventListener('click', () => this.backend.acceptVendorTask(current.def.id));
        btns.append(accBtn);
      } else {
        btns.append(el('span', 'online-dim', 'Tracking'));
      }
      row.querySelector('.cc-foot')!.append(btns);
      taskList.append(row);
    }
    tasksCard.append(taskList);

    grid.append(dwCard, tasksCard);
    this.element.append(grid);
  }
}
