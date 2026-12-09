import { computeMarketFee } from '../../meta/catalog';
import type { MarketListing, MetaBackend, MetaSnapshot } from '../../meta/types';
import { itemGlyph } from '../itemTooltip';
import { UI_ICONS } from '../icons';

type MarketSubPage = 'browse' | 'sell' | 'listings' | 'mail';
type MarketCategory = 'all' | 'weapon' | 'armour' | 'potion' | 'valuable';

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

export class MarketTabView {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private page: MarketSubPage = 'browse';
  private category: MarketCategory = 'all';
  private searchText = '';
  private rarityFilter = 'all';
  private selectedListingId: number | null = null;
  private buyQty = 1;
  private sellLoc: string | null = null;
  private sellPrice = 100;
  private sellCount = 1;
  private lastSig = '';

  constructor(backend: MetaBackend) {
    this.backend = backend;
    this.element = el('div', 'meta-page meta-market-page');
  }

  render(snap: MetaSnapshot): void {
    const sig = JSON.stringify({
      rev: snap.save.rev,
      lvl: snap.save.level,
      gold: snap.save.gold,
      p: this.page,
      cat: this.category,
      q: this.searchText,
      rar: this.rarityFilter,
      sel: this.selectedListingId,
      bq: this.buyQty,
      sl: this.sellLoc,
      sp: this.sellPrice,
      sc: this.sellCount,
      mk: snap.market,
    });
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const activeEl = document.activeElement as HTMLInputElement | null;
    const focusedId = activeEl?.id ?? '';
    const selStart = activeEl?.selectionStart ?? null;

    this.element.innerHTML = '';

    // Level Gate Check (matches poses/market.json min_level = 10)
    const minLvl = this.backend.catalog.market.minLevel;
    const locked = snap.save.level < minLvl && !snap.market.sandboxUnlocked;
    if (locked) {
      const lockCard = el('div', 'meta-card market-lock-card');
      lockCard.innerHTML = `
        <div class="ml-icon">${UI_ICONS.lock(36)}</div>
        <div class="ml-title">PLAYER MARKET UNLOCKS AT LEVEL ${minLvl}</div>
        <div class="ml-sub">Your current level is <strong>Level ${snap.save.level}</strong>. Extract from raids to earn XP and unlock player-to-player trading.</div>
        <div class="ml-rules">Listing fee: ${this.backend.catalog.market.feePermille / 10}% (min ${this.backend.catalog.market.minFee}g) · Max ${this.backend.catalog.market.listingSlots} active listings · ${this.backend.catalog.market.listingHours}h duration</div>
      `;
      if (snap.mode === 'offline') {
        const unlockBtn = el('button', 'action-btn', 'Enable Offline Sandbox Market');
        unlockBtn.type = 'button';
        unlockBtn.id = 'market-sandbox-unlock-btn';
        unlockBtn.addEventListener('click', () => this.backend.unlockOfflineMarketSandbox());
        lockCard.append(unlockBtn);
      }
      this.element.append(lockCard);
      return;
    }

    // Top bar: Sub-pages + Search + Refresh
    const topBar = el('div', 'meta-card market-top-bar');
    const navBtns = el('div', 'market-sub-nav');
    const myCount = snap.market.listings.filter((l) => l.isMine).length;
    const mailCount = snap.market.mailbox.length;
    const pages: Array<{ id: MarketSubPage; label: string }> = [
      { id: 'browse', label: `Browse (${snap.market.listings.length})` },
      { id: 'sell', label: 'List Stash Item' },
      { id: 'listings', label: `My Listings (${myCount}/${this.backend.catalog.market.listingSlots})` },
      { id: 'mail', label: `Mailbox (${mailCount})` },
    ];
    for (const pg of pages) {
      const b = el('button', `pill-btn${this.page === pg.id ? ' active' : ''}`, pg.label);
      b.type = 'button';
      b.dataset.marketPage = pg.id;
      b.addEventListener('click', () => {
        this.page = pg.id;
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      navBtns.append(b);
    }

    const searchWrap = el('div', 'market-search-wrap');
    const searchInput = el('input', 'online-input');
    searchInput.id = 'market-search-input';
    searchInput.type = 'text';
    searchInput.placeholder = 'Search listings…';
    searchInput.value = this.searchText;
    searchInput.addEventListener('input', () => {
      this.searchText = searchInput.value;
      this.lastSig = '';
      this.render(this.backend.getSnapshot());
    });
    const refreshBtn = el('button', 'pill-btn', 'Refresh');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => this.backend.refreshMarket());
    searchWrap.append(searchInput, refreshBtn);

    topBar.append(navBtns, searchWrap);
    this.element.append(topBar);

    if (this.page === 'browse') this.renderBrowse(snap);
    else if (this.page === 'sell') this.renderSell(snap);
    else if (this.page === 'listings') this.renderMyListings(snap);
    else this.renderMailbox(snap);

    if (focusedId) {
      const restored = this.element.querySelector(`#${focusedId}`) as HTMLInputElement | null;
      if (restored) {
        restored.focus();
        if (selStart !== null) restored.setSelectionRange(selStart, selStart);
      }
    }
  }

  private renderBrowse(snap: MetaSnapshot): void {
    const layout = el('div', 'market-browse-grid');

    // Categories Sidebar
    const catCard = el('div', 'meta-card market-cat-col');
    catCard.append(el('div', 'meta-card-head', 'CATEGORIES'));
    const cats: Array<{ id: MarketCategory; label: string }> = [
      { id: 'all', label: 'All Items' },
      { id: 'weapon', label: 'Weapons' },
      { id: 'armour', label: 'Armour' },
      { id: 'potion', label: 'Supplies' },
      { id: 'valuable', label: 'Valuables' },
    ];
    for (const c of cats) {
      const b = el('button', `pill-btn market-cat-btn${this.category === c.id ? ' active' : ''}`, c.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.category = c.id;
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      catCard.append(b);
    }

    const rarSelect = el('select', 'online-select');
    for (const optDef of [
      { val: 'all', lbl: 'Any Rarity' },
      { val: 'common', lbl: 'Common' },
      { val: 'rare', lbl: 'Rare' },
    ]) {
      const opt = document.createElement('option');
      opt.value = optDef.val;
      opt.textContent = optDef.lbl;
      if (this.rarityFilter === optDef.val) opt.selected = true;
      rarSelect.append(opt);
    }
    rarSelect.addEventListener('change', () => {
      this.rarityFilter = rarSelect.value;
      this.lastSig = '';
      this.render(this.backend.getSnapshot());
    });
    catCard.append(el('div', 'meta-lbl', 'RARITY FILTER'), rarSelect);

    // Filtered Listings Table
    const q = this.searchText.trim().toLowerCase();
    const filtered = snap.market.listings
      .filter((l) => {
        const def = this.backend.catalog.items.get(l.itemId);
        if (!def) return false;
        if (this.category !== 'all' && def.kind !== this.category) return false;
        if (this.rarityFilter !== 'all' && def.rarity !== this.rarityFilter) return false;
        if (q && !def.name.toLowerCase().includes(q) && !l.seller.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => a.unitPrice - b.unitPrice);

    const tableCard = el('div', 'meta-card market-table-col');
    tableCard.append(el('div', 'meta-card-head', `OFFERS (${filtered.length})`));

    if (filtered.length === 0) {
      tableCard.append(el('div', 'loot-empty', 'No listings match your filters.'));
    } else {
      const list = el('div', 'market-rows');
      for (const l of filtered) {
        const def = this.backend.catalog.items.get(l.itemId)!;
        const selected = this.selectedListingId === l.id;
        const row = el('button', `market-row${selected ? ' selected' : ''}`);
        row.type = 'button';
        row.dataset.listingId = String(l.id);
        row.innerHTML = `
          <span class="mr-glyph">${itemGlyph(def)}</span>
          <span class="mr-name"><strong>${def.name}</strong><small>${def.rarity.toUpperCase()} · T${def.tier || 1} · Seller: ${l.seller}</small></span>
          <span class="mr-qty">×${l.count}</span>
          <span class="mr-price">${l.unitPrice}g</span>
        `;
        row.addEventListener('click', () => {
          this.selectedListingId = l.id;
          this.buyQty = 1;
          this.lastSig = '';
          this.render(this.backend.getSnapshot());
        });
        list.append(row);
      }
      tableCard.append(list);
    }

    // Side Purchase Inspector
    const sideCard = el('div', 'meta-card market-side-col');
    const picked: MarketListing | undefined = filtered.find((l) => l.id === this.selectedListingId) ?? filtered[0];
    if (!picked) {
      sideCard.append(el('div', 'meta-card-head', 'PURCHASE INSPECTOR'), el('div', 'loot-empty', 'Select a listing to inspect & buy.'));
    } else {
      this.selectedListingId = picked.id;
      const def = this.backend.catalog.items.get(picked.itemId)!;
      const clampedQty = Math.max(1, Math.min(picked.count, this.buyQty));
      const total = clampedQty * picked.unitPrice;
      const canAfford = snap.save.gold >= total && !picked.isMine;

      sideCard.append(el('div', 'meta-card-head', def.name.toUpperCase()));
      const info = el('div', 'ms-info');
      info.innerHTML = `
        <div><span>Seller</span><strong>${picked.seller}${picked.isMine ? ' (You)' : ''}</strong></div>
        <div><span>Unit Price</span><strong>${picked.unitPrice}g</strong></div>
        <div><span>Available</span><strong>×${picked.count}</strong></div>
        <div><span>Vendor Value</span><strong>${def.value}g</strong></div>
        ${picked.dur ? `<div><span>Durability</span><strong>${picked.dur[0]}/${picked.dur[1]}</strong></div>` : ''}
      `;
      sideCard.append(info);

      const stepper = el('div', 'ms-stepper');
      const minus = el('button', 'pill-btn', '−');
      minus.type = 'button';
      minus.disabled = clampedQty <= 1;
      minus.addEventListener('click', () => {
        this.buyQty = Math.max(1, clampedQty - 1);
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      const plus = el('button', 'pill-btn', '+');
      plus.type = 'button';
      plus.disabled = clampedQty >= picked.count;
      plus.addEventListener('click', () => {
        this.buyQty = Math.min(picked.count, clampedQty + 1);
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      stepper.append(el('span', 'meta-lbl', 'QUANTITY'), minus, el('strong', '', String(clampedQty)), plus);
      sideCard.append(stepper);

      const buyBtn = el(
        'button',
        'action-btn',
        picked.isMine ? 'Your Listing' : canAfford ? `Buy ×${clampedQty} for ${total}g` : `Need ${total}g`
      );
      buyBtn.type = 'button';
      buyBtn.id = 'market-buy-btn';
      buyBtn.disabled = !canAfford;
      buyBtn.addEventListener('click', () => {
        this.backend.buyMarketListing(picked.id, clampedQty);
      });
      sideCard.append(buyBtn, el('div', 'online-dim', 'Bought items are delivered to your Market Mailbox.'));
    }

    layout.append(catCard, tableCard, sideCard);
    this.element.append(layout);
  }

  private renderSell(snap: MetaSnapshot): void {
    const grid = el('div', 'market-sell-layout');
    const listCard = el('div', 'meta-card');
    listCard.append(el('div', 'meta-card-head', 'PICK STASH ITEM TO LIST'));

    const eligible: Array<{ loc: string; id: string; count: number; name: string; value: number }> = [];
    snap.save.stash.forEach((inst, idx) => {
      if (!inst) return;
      const def = this.backend.catalog.items.get(inst.id);
      if (def && def.marketable && def.value > 0) {
        eligible.push({ loc: `stash:${idx}`, id: inst.id, count: inst.count, name: def.name, value: def.value });
      }
    });

    if (eligible.length === 0) {
      listCard.append(el('div', 'loot-empty', 'No marketable items in your Stash.'));
    } else {
      const rows = el('div', 'market-rows');
      for (const it of eligible) {
        const def = this.backend.catalog.items.get(it.id)!;
        const btn = el('button', `market-row${this.sellLoc === it.loc ? ' selected' : ''}`);
        btn.type = 'button';
        btn.innerHTML = `
          <span class="mr-glyph">${itemGlyph(def)}</span>
          <span class="mr-name"><strong>${it.name}</strong><small>Vendor value: ${it.value}g · Slot ${it.loc}</small></span>
          <span class="mr-qty">×${it.count}</span>
        `;
        btn.addEventListener('click', () => {
          this.sellLoc = it.loc;
          this.sellPrice = Math.max(10, Math.round(it.value * 1.15));
          this.sellCount = it.count;
          this.lastSig = '';
          this.render(this.backend.getSnapshot());
        });
        rows.append(btn);
      }
      listCard.append(rows);
    }

    const formCard = el('div', 'meta-card');
    formCard.append(el('div', 'meta-card-head', 'CREATE LISTING'));
    const chosen = eligible.find((e) => e.loc === this.sellLoc) ?? eligible[0];
    if (!chosen) {
      formCard.append(el('div', 'loot-empty', 'Select an item on the left.'));
    } else {
      this.sellLoc = chosen.loc;
      const qty = Math.max(1, Math.min(chosen.count, this.sellCount));
      const price = Math.max(1, Math.floor(this.sellPrice));
      const fee = computeMarketFee(this.backend.catalog, chosen.id, price, qty);

      const priceInput = el('input', 'online-input');
      priceInput.id = 'market-sell-price';
      priceInput.type = 'number';
      priceInput.min = String(this.backend.catalog.market.minPrice);
      priceInput.max = String(this.backend.catalog.market.maxPrice);
      priceInput.value = String(price);
      priceInput.addEventListener('input', () => {
        this.sellPrice = Math.max(1, Number(priceInput.value) || 1);
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });

      const qtyInput = el('input', 'online-input');
      qtyInput.id = 'market-sell-qty';
      qtyInput.type = 'number';
      qtyInput.min = '1';
      qtyInput.max = String(chosen.count);
      qtyInput.value = String(qty);
      qtyInput.addEventListener('input', () => {
        this.sellCount = Math.max(1, Math.min(chosen.count, Number(qtyInput.value) || 1));
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });

      const listBtn = el('button', 'action-btn', `Post Listing (Fee: ${fee}g)`);
      listBtn.type = 'button';
      listBtn.id = 'market-post-btn';
      listBtn.disabled = snap.save.gold < fee;
      listBtn.addEventListener('click', () => {
        const res = this.backend.listStashItem(chosen.loc, price, qty);
        if (res.ok) {
          this.sellLoc = null;
          this.page = 'listings';
        }
      });

      formCard.append(
        el('div', 'ms-selected-name', `${chosen.name} (Available: ×${chosen.count})`),
        el('label', 'meta-lbl', 'UNIT PRICE (GOLD)'),
        priceInput,
        el('label', 'meta-lbl', 'QUANTITY'),
        qtyInput,
        el('div', 'online-dim', `Total Gross: ${price * qty}g · Upfront Listing Fee: ${fee}g`),
        listBtn
      );
    }

    grid.append(listCard, formCard);
    this.element.append(grid);
  }

  private renderMyListings(snap: MetaSnapshot): void {
    const card = el('div', 'meta-card');
    const mine = snap.market.listings.filter((l) => l.isMine);
    card.append(el('div', 'meta-card-head', `MY ACTIVE LISTINGS (${mine.length}/${this.backend.catalog.market.listingSlots})`));
    if (mine.length === 0) {
      card.append(el('div', 'loot-empty', 'You have no active listings.'));
    } else {
      const list = el('div', 'barter-list');
      for (const l of mine) {
        const def = this.backend.catalog.items.get(l.itemId);
        const row = el('div', 'barter-row');
        row.innerHTML = `
          <div class="barter-give">
            <span class="mic-glyph">${itemGlyph(def)}</span>
            <div>
              <div class="mic-name">${def?.name ?? l.itemId} ×${l.count}</div>
              <div class="mic-sub">${l.unitPrice}g each · Total ${l.unitPrice * l.count}g</div>
            </div>
          </div>
        `;
        const cancelBtn = el('button', 'pill-btn danger-btn', 'Cancel Listing');
        cancelBtn.type = 'button';
        cancelBtn.addEventListener('click', () => this.backend.cancelMarketListing(l.id));
        row.append(cancelBtn);
        list.append(row);
      }
      card.append(list);
    }
    this.element.append(card);
  }

  private renderMailbox(snap: MetaSnapshot): void {
    const card = el('div', 'meta-card');
    const head = el('div', 'meta-card-head-row');
    head.append(el('span', 'meta-card-head', `MARKET MAILBOX (${snap.market.mailbox.length})`));
    const claimBtn = el('button', 'pill-btn active', 'Claim All to Stash & Gold');
    claimBtn.type = 'button';
    claimBtn.id = 'market-claim-btn';
    claimBtn.disabled = snap.market.mailbox.length === 0;
    claimBtn.addEventListener('click', () => this.backend.claimMarketMailbox());
    head.append(claimBtn);
    card.append(head);

    if (snap.market.mailbox.length === 0) {
      card.append(el('div', 'loot-empty', 'Mailbox is empty. Purchased items and gold earnings appear here.'));
    } else {
      const list = el('div', 'barter-list');
      for (const m of snap.market.mailbox) {
        const def = m.item ? this.backend.catalog.items.get(m.item.id) : null;
        const row = el('div', 'barter-row');
        row.innerHTML = `
          <div class="barter-give">
            <span class="mic-glyph">${m.kind === 'gold' ? UI_ICONS.chalice(20) : itemGlyph(def)}</span>
            <div>
              <div class="mic-name">${m.kind === 'gold' ? `+${m.gold}g Earnings` : `${def?.name ?? m.item?.id} ×${m.item?.count ?? 1}`}</div>
              <div class="mic-sub">${m.note}</div>
            </div>
          </div>
        `;
        list.append(row);
      }
      card.append(list);
    }
    this.element.append(card);
  }
}
