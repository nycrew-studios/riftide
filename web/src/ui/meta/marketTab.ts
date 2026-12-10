import {
  classifyItemEquippability,
  isItemExtracted,
  itemLivesOf,
  tradePostRulesForTier,
  tradePostTaxGold,
} from '../../meta/catalog';
import type { ItemDef, MarketListing, MetaBackend, MetaSnapshot, ServerClassId } from '../../meta/types';
import { itemGlyph, type ItemTooltipHost, type TooltipItemInput } from '../itemTooltip';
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
  private readonly onOpenAuthModal?: () => void;
  private readonly tooltip?: ItemTooltipHost;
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

  constructor(backend: MetaBackend, onOpenAuthModal?: () => void, tooltip?: ItemTooltipHost) {
    this.backend = backend;
    this.onOpenAuthModal = onOpenAuthModal;
    this.tooltip = tooltip;
    this.element = el('div', 'meta-page meta-market-page');
  }

  render(snap: MetaSnapshot): void {
    const sig = JSON.stringify({
      rev: snap.save.rev,
      cls: snap.save.classId,
      vr: snap.save.verifiedRaider,
      tp: snap.save.hideoutStations?.trade_post ?? 1,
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

    const tpTier = snap.save.hideoutStations?.trade_post ?? 1;
    const tp = tradePostRulesForTier(this.backend.catalog, tpTier);
    const verified = snap.save.verifiedRaider || snap.market.sandboxUnlocked;
    if (this.backend.catalog.market.requireVerifiedRaider !== false && !verified) {
      const lockCard = el('div', 'meta-card market-lock-card');
      lockCard.innerHTML = `
        <div class="ml-icon">${UI_ICONS.lock(36)}</div>
        <div class="ml-title">PLAYER MARKET REQUIRES VERIFIED RAIDER</div>
        <div class="ml-sub">Upgrade your Guest account with Discord, Google, or Email in the Sanctuary Auth drawer to trade <strong>Extracted</strong> gear player-to-player.</div>
        <div class="ml-rules">Trade Post Tier ${tp.tier} · Tax ${Math.round(tp.taxBps / 100)}% on sale · Max ${tp.listingSlots} concurrent listings · Extracted items only</div>
      `;
      if (this.onOpenAuthModal) {
        const upgradeBtn = el('button', 'pill-btn active', 'Sign In / Link Account');
        upgradeBtn.type = 'button';
        upgradeBtn.id = 'market-auth-upgrade-btn';
        upgradeBtn.addEventListener('click', () => this.onOpenAuthModal?.());
        lockCard.append(upgradeBtn);
      }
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

    const topBar = el('div', 'meta-card market-top-bar');
    const navBtns = el('div', 'market-sub-nav');
    const myCount = snap.market.listings.filter((l) => l.isMine).length;
    const mailCount = snap.market.mailbox.length;
    const pages: Array<{ id: MarketSubPage; label: string }> = [
      { id: 'browse', label: `Browse (${snap.market.listings.length})` },
      { id: 'sell', label: 'List Extracted Item' },
      { id: 'listings', label: `My Listings (${myCount}/${tp.listingSlots} · ${Math.round(tp.taxBps / 100)}% Tax)` },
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
        if (this.category !== 'all') {
          if (this.category === 'potion') {
            if (def.kind !== 'potion' && def.kind !== 'gadget' && def.kind !== 'key') return false;
          } else if (def.kind !== this.category) {
            return false;
          }
        }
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
        const eq = classifyItemEquippability(
          { kind: def.kind, slot: def.slot, ownerClass: def.ownerClass, armorClass: def.armorClass },
          snap.save.classId
        );
        const row = el('button', `market-row ${eq.cssClass}${selected ? ' selected' : ''}`);
        row.type = 'button';
        row.dataset.listingId = String(l.id);
        const livesBadge =
          l.livesRemaining !== undefined && l.maxLives !== undefined
            ? `<span class="dur-lives-pips">${'●'.repeat(l.livesRemaining)}${'○'.repeat(Math.max(0, l.maxLives - l.livesRemaining))} ${l.livesRemaining}/${l.maxLives}</span>`
            : '';
        row.innerHTML = `
          <span class="mr-glyph">${itemGlyph(def)}</span>
          <span class="mr-name"><strong>${def.name} <span class="tile-equip-tag inline ${eq.cssClass}">${eq.badgeText}</span> <span class="extracted-badge">EXTRACTED</span> ${livesBadge}</strong><small>${def.rarity.toUpperCase()} · T${def.tier || 1} · ${eq.detailText} · Seller: ${l.seller}</small></span>
          <span class="mr-qty">×${l.count}</span>
          <span class="mr-price">${l.unitPrice}g</span>
        `;
        this.attachListingTooltip(row, def, l.count, snap.save.classId, l.dur, true);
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
      const eq = classifyItemEquippability(
        { kind: def.kind, slot: def.slot, ownerClass: def.ownerClass, armorClass: def.armorClass },
        snap.save.classId
      );
      const info = el('div', 'ms-info');
      info.innerHTML = `
        <div><span>Equip Status</span><strong class="tile-equip-tag inline ${eq.cssClass}">${eq.detailText}</strong></div>
        <div><span>Tag</span><strong class="extracted-badge">EXTRACTED (FIR)</strong></div>
        <div><span>Seller</span><strong>${picked.seller}${picked.isMine ? ' (You)' : ''}</strong></div>
        <div><span>Unit Price</span><strong>${picked.unitPrice}g</strong></div>
        <div><span>Available</span><strong>×${picked.count}</strong></div>
        <div><span>Vendor Value</span><strong>${def.value}g</strong></div>
        ${picked.livesRemaining !== undefined && picked.maxLives !== undefined
          ? `<div><span>Durability Lives</span><strong>${picked.livesRemaining}/${picked.maxLives}</strong></div>`
          : picked.dur ? `<div><span>Durability</span><strong>${picked.dur[0]}/${picked.dur[1]}</strong></div>` : ''}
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
    listCard.append(el('div', 'meta-card-head', 'PICK EXTRACTED VAULT ITEM TO LIST'));

    const eligible: Array<{ loc: string; id: string; count: number; name: string; value: number; lives: string }> = [];
    const nonExtractedCount = snap.save.stash.filter((inst) => Boolean(inst && !isItemExtracted(inst))).length;
    snap.save.stash.forEach((inst, idx) => {
      if (!inst) return;
      const def = this.backend.catalog.items.get(inst.id);
      if (def && def.marketable && def.value > 0 && isItemExtracted(inst)) {
        const lives =
          def.kind === 'weapon' || def.kind === 'armour'
            ? (() => {
                const l = itemLivesOf(inst, def);
                return `${l.livesRemaining}/${l.maxLives} Lives`;
              })()
            : '';
        eligible.push({ loc: `stash:${idx}`, id: inst.id, count: inst.count, name: def.name, value: def.value, lives });
      }
    });

    if (eligible.length === 0) {
      listCard.append(el('div', 'loot-empty', `No Extracted (Found-in-Raid) items eligible in Vault (${nonExtractedCount} non-Extracted/bound items excluded).`));
    } else {
      const rows = el('div', 'market-rows');
      for (const it of eligible) {
        const def = this.backend.catalog.items.get(it.id)!;
        const eq = classifyItemEquippability(
          { kind: def.kind, slot: def.slot, ownerClass: def.ownerClass, armorClass: def.armorClass },
          snap.save.classId
        );
        const btn = el('button', `market-row ${eq.cssClass}${this.sellLoc === it.loc ? ' selected' : ''}`);
        btn.type = 'button';
        btn.innerHTML = `
          <span class="mr-glyph">${itemGlyph(def)}</span>
          <span class="mr-name"><strong>${it.name} <span class="tile-equip-tag inline ${eq.cssClass}">${eq.badgeText}</span> <span class="extracted-badge">EXTRACTED</span></strong><small>${it.lives ? `${it.lives} · ` : ''}${eq.detailText} · Vendor ${it.value}g · ${it.loc}</small></span>
          <span class="mr-qty">×${it.count}</span>
        `;
        this.attachListingTooltip(btn, def, it.count, snap.save.classId, undefined, true);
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
      formCard.append(el('div', 'loot-empty', 'Extract loot alive to list on the Player Market.'));
    } else {
      this.sellLoc = chosen.loc;
      const qty = Math.max(1, Math.min(chosen.count, this.sellCount));
      const price = Math.max(1, Math.floor(this.sellPrice));
      const tpTier = snap.save.hideoutStations?.trade_post ?? 1;
      const tp = tradePostRulesForTier(this.backend.catalog, tpTier);
      const gross = price * qty;
      const saleTax = tradePostTaxGold(this.backend.catalog, gross, tpTier);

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

      const listBtn = el('button', 'action-btn', `Post Listing (Net on Sale: ${gross - saleTax}g)`);
      listBtn.type = 'button';
      listBtn.id = 'market-post-btn';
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
        el('div', 'online-dim', `Gross: ${gross}g · Trade Post T${tp.tier} Tax (${Math.round(tp.taxBps / 100)}%): -${saleTax}g`),
        listBtn
      );
    }

    grid.append(listCard, formCard);
    this.element.append(grid);
  }

  private renderMyListings(snap: MetaSnapshot): void {
    const card = el('div', 'meta-card');
    const tp = tradePostRulesForTier(this.backend.catalog, snap.save.hideoutStations?.trade_post ?? 1);
    const mine = snap.market.listings.filter((l) => l.isMine);
    card.append(el('div', 'meta-card-head', `MY ACTIVE LISTINGS (${mine.length}/${tp.listingSlots})`));
    if (mine.length === 0) {
      card.append(el('div', 'loot-empty', 'You have no active listings.'));
    } else {
      const list = el('div', 'barter-list');
      for (const l of mine) {
        const def = this.backend.catalog.items.get(l.itemId);
        const eq = def
          ? classifyItemEquippability(
              { kind: def.kind, slot: def.slot, ownerClass: def.ownerClass, armorClass: def.armorClass },
              snap.save.classId
            )
          : null;
        const row = el('div', `barter-row ${eq?.cssClass ?? ''}`);
        row.innerHTML = `
          <div class="barter-give">
            <span class="mic-glyph">${itemGlyph(def)}</span>
            <div>
              <div class="mic-name">${def?.name ?? l.itemId} ×${l.count} ${eq ? `<span class="tile-equip-tag inline ${eq.cssClass}">${eq.badgeText}</span>` : ''}</div>
              <div class="mic-sub">${l.unitPrice}g each · Total ${l.unitPrice * l.count}g${eq ? ` · ${eq.detailText}` : ''}</div>
            </div>
          </div>
        `;
        if (def) this.attachListingTooltip(row, def, l.count, snap.save.classId, l.dur, true);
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
        const eq = def
          ? classifyItemEquippability(
              { kind: def.kind, slot: def.slot, ownerClass: def.ownerClass, armorClass: def.armorClass },
              snap.save.classId
            )
          : null;
        const row = el('div', `barter-row ${eq?.cssClass ?? ''}`);
        row.innerHTML = `
          <div class="barter-give">
            <span class="mic-glyph">${m.kind === 'gold' ? UI_ICONS.chalice(20) : itemGlyph(def)}</span>
            <div>
              <div class="mic-name">${m.kind === 'gold' ? `+${m.gold}g Earnings` : `${def?.name ?? m.item?.id} ×${m.item?.count ?? 1}`} ${eq ? `<span class="tile-equip-tag inline ${eq.cssClass}">${eq.badgeText}</span>` : ''}</div>
              <div class="mic-sub">${m.note}${eq ? ` · ${eq.detailText}` : ''}</div>
            </div>
          </div>
        `;
        if (def && m.item) this.attachListingTooltip(row, def, m.item.count, snap.save.classId, m.item.dur, Boolean(m.item.fir));
        list.append(row);
      }
      card.append(list);
    }
    this.element.append(card);
  }

  private attachListingTooltip(
    node: HTMLElement,
    def: ItemDef,
    count: number,
    activeClassId: ServerClassId,
    dur?: [number, number],
    fir?: boolean
  ): void {
    if (!this.tooltip) return;
    const tip: TooltipItemInput = {
      itemId: def.id,
      name: def.name,
      kind: def.kind,
      slot: def.slot,
      rarity: def.rarity,
      tier: def.tier,
      value: def.value,
      count,
      maxStack: def.stack,
      massG: def.massG,
      dur,
      fir,
      def,
      activeClassId,
    };
    node.addEventListener('pointerenter', (ev) => this.tooltip!.show(tip, ev.clientX, ev.clientY));
    node.addEventListener('pointermove', (ev) => this.tooltip!.position(ev.clientX, ev.clientY));
    node.addEventListener('pointerleave', () => this.tooltip!.hide());
  }
}
