import {
  getSkinById,
  getSkinsForClass,
  resolveEquippedSkinId,
  type CosmeticSkinDef,
} from '../../meta/skinsCatalog';
import type { MetaBackend, MetaSnapshot, ServerClassId } from '../../meta/types';
import { classEmblemSvg, renderHeroCrestSvg, UI_ICONS } from '../icons';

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

const RARITY_LABELS: Record<CosmeticSkinDef['rarity'], string> = {
  standard: 'STANDARD ISSUE',
  artisan: 'ARTISAN FINISH',
  relic: 'RELIC PRESTIGE',
};

export interface SkinsTabCallbacks {
  onSkinEquipped?: (skinId: string) => void;
}

/**
 * Epic 7A: Zero-Stat Cosmetic Skins Locker & Live Painted Preview.
 * Built directly on Epic 1's skinId hook — never alters combat stats or weapon-only gameplay gear rules.
 */
export class SkinsTabView {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private readonly cb: SkinsTabCallbacks;
  private browsingClass: ServerClassId | null = null;
  private previewSkinId: string | null = null;
  private lastSig = '';

  constructor(backend: MetaBackend, cb: SkinsTabCallbacks = {}) {
    this.backend = backend;
    this.cb = cb;
    this.element = el('div', 'meta-page meta-skins-page');
  }

  render(snap: MetaSnapshot): void {
    const activeCls = this.browsingClass ?? snap.save.classId;
    const skins = getSkinsForClass(activeCls);
    const equippedId = resolveEquippedSkinId(activeCls, snap.save.equippedSkins);
    if (!this.previewSkinId || !skins.some((s) => s.id === this.previewSkinId)) {
      this.previewSkinId = equippedId;
    }

    const sig = `${snap.save.rev}|${snap.save.gold}|${snap.save.classId}|${activeCls}|${this.previewSkinId}|${equippedId}|${snap.save.unlockedSkins.join(',')}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    this.element.innerHTML = '';

    // Top Header Strip: Class selector + Zero-Stat Guarantee Seal
    const topBar = el('div', 'meta-card skins-top-bar');
    const clsTabs = el('div', 'skins-class-tabs');
    for (const cid of ['sword', 'archer', 'wizard'] as ServerClassId[]) {
      const cdef = this.backend.catalog.classes[cid];
      const isSelected = cid === activeCls;
      const isCurrentHero = cid === snap.save.classId;
      const btn = el('button', `skins-cls-tab${isSelected ? ' active' : ''}`);
      btn.type = 'button';
      btn.dataset.skinsClass = cid;
      btn.innerHTML = `
        <span class="sk-cls-ico">${classEmblemSvg(cid, 18)}</span>
        <span>${cdef.label}</span>
        ${isCurrentHero ? '<span class="sk-active-dot">ACTIVE</span>' : ''}
      `;
      btn.addEventListener('click', () => {
        this.browsingClass = cid;
        this.previewSkinId = resolveEquippedSkinId(cid, snap.save.equippedSkins);
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      clsTabs.append(btn);
    }

    const ruleBadge = el('div', 'skins-rule-badge');
    ruleBadge.innerHTML = `${UI_ICONS.wardrobe(15)}<span>COSMETIC ONLY · ZERO STAT ADVANTAGE · WEAPONS SWAP BY GEAR</span>`;
    topBar.append(clsTabs, ruleBadge);
    this.element.append(topBar);

    // Main 2-Column Locker Grid: Live Pedestal Preview (Left) + Skin Catalog Cards (Right)
    const grid = el('div', 'skins-locker-grid');

    const previewSkin = getSkinById(this.previewSkinId) ?? skins[0];
    const isUnlocked = snap.save.unlockedSkins.includes(previewSkin.id);
    const isEquipped = equippedId === previewSkin.id;

    // LEFT: Live Painted Hero Preview Pedestal
    const previewCard = el('div', `meta-card skins-preview-card rarity-${previewSkin.rarity}`);
    previewCard.style.setProperty('--skin-accent', previewSkin.palette.accent);
    previewCard.style.setProperty('--skin-glow', previewSkin.palette.emissiveTint);

    const headRow = el('div', 'meta-card-head-row');
    headRow.append(
      el('span', 'meta-card-head', RARITY_LABELS[previewSkin.rarity]),
      el('span', `skins-status-pill${isEquipped ? ' equipped' : isUnlocked ? ' owned' : ''}`, isEquipped ? 'EQUIPPED' : isUnlocked ? 'OWNED' : `${previewSkin.unlockGold}g`)
    );
    previewCard.append(headRow);

    const stage = el('div', 'skins-preview-stage');
    stage.innerHTML = `
      <div class="skins-pedestal-aura"></div>
      <div class="skins-crest-wrap">${renderHeroCrestSvg(activeCls, previewSkin, 148)}</div>
      <div class="skins-pedestal-shadow"></div>
    `;
    previewCard.append(stage);

    previewCard.append(
      el('h2', 'skins-preview-name', previewSkin.name),
      el('div', 'skins-preview-title', previewSkin.title),
      el('p', 'skins-preview-lore', previewSkin.lore)
    );

    // Swatches Row (Body, Cloak, Brass Trim, Weapon Finish, Rune Glow)
    const swatches = el('div', 'skins-swatches');
    const swatchItems: Array<[string, string]> = [
      ['Body', previewSkin.palette.primary],
      ['Cloak', previewSkin.palette.secondary],
      ['Trim', previewSkin.palette.accent],
      ['Weapon', previewSkin.palette.weaponTint],
      ['Glow', previewSkin.palette.emissiveTint],
    ];
    for (const [label, hex] of swatchItems) {
      const sw = el('div', 'skins-swatch');
      sw.innerHTML = `<span class="skins-swatch-dot" style="background:${hex}"></span><span>${label}</span>`;
      swatches.append(sw);
    }
    previewCard.append(swatches);

    // Primary Action Button
    const actionRow = el('div', 'skins-preview-actions');
    const actionBtn = el('button', `action-btn skins-equip-btn${isEquipped ? ' is-equipped' : ''}`);
    actionBtn.type = 'button';
    actionBtn.id = 'skins-primary-action-btn';
    if (isEquipped) {
      actionBtn.textContent = `Equipped on ${this.backend.catalog.classes[activeCls].label}`;
      actionBtn.disabled = true;
    } else if (isUnlocked) {
      actionBtn.textContent = `Equip ${previewSkin.name}`;
      actionBtn.addEventListener('click', () => {
        const res = this.backend.equipSkin(previewSkin.id);
        if (res.ok) this.cb.onSkinEquipped?.(previewSkin.id);
      });
    } else {
      const canAfford = snap.save.gold >= previewSkin.unlockGold;
      actionBtn.textContent = `Unlock & Equip (${previewSkin.unlockGold}g)`;
      actionBtn.disabled = !canAfford;
      actionBtn.addEventListener('click', () => {
        const res = this.backend.unlockSkin(previewSkin.id);
        if (res.ok) this.cb.onSkinEquipped?.(previewSkin.id);
      });
    }
    actionRow.append(actionBtn);
    previewCard.append(actionRow);

    // RIGHT: Skin Catalog Gallery
    const catalogCard = el('div', 'meta-card skins-catalog-card');
    const catHead = el('div', 'meta-card-head-row');
    const ownedCount = skins.filter((s) => snap.save.unlockedSkins.includes(s.id)).length;
    catHead.append(
      el('span', 'meta-card-head', `${this.backend.catalog.classes[activeCls].label.toUpperCase()} WARDROBE (${ownedCount}/${skins.length})`),
      el('span', 'online-dim', `Treasury: ${snap.save.gold}g`)
    );
    catalogCard.append(catHead);

    const cardList = el('div', 'skins-card-grid');
    for (const skin of skins) {
      const owned = snap.save.unlockedSkins.includes(skin.id);
      const eq = equippedId === skin.id;
      const sel = previewSkin.id === skin.id;
      const itemBtn = el(
        'button',
        `skin-card rarity-${skin.rarity}${sel ? ' selected' : ''}${eq ? ' equipped' : ''}${!owned ? ' locked' : ''}`
      );
      itemBtn.type = 'button';
      itemBtn.dataset.skinId = skin.id;
      itemBtn.style.setProperty('--skin-accent', skin.palette.accent);
      itemBtn.innerHTML = `
        <div class="skin-card-top">
          <span class="skin-rarity-tag">${skin.rarity.toUpperCase()}</span>
          <span class="skin-own-tag">${eq ? 'EQUIPPED' : owned ? 'OWNED' : `${skin.unlockGold}g`}</span>
        </div>
        <div class="skin-card-crest">${renderHeroCrestSvg(activeCls, skin, 74)}</div>
        <div class="skin-card-name">${skin.name}</div>
        <div class="skin-card-sub">${skin.title}</div>
        <div class="skin-card-bars">
          <span style="background:${skin.palette.primary}"></span>
          <span style="background:${skin.palette.secondary}"></span>
          <span style="background:${skin.palette.accent}"></span>
          <span style="background:${skin.palette.weaponTint}"></span>
        </div>
      `;
      itemBtn.addEventListener('click', () => {
        this.previewSkinId = skin.id;
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      itemBtn.addEventListener('dblclick', () => {
        if (owned) {
          const res = this.backend.equipSkin(skin.id);
          if (res.ok) this.cb.onSkinEquipped?.(skin.id);
        }
      });
      cardList.append(itemBtn);
    }
    catalogCard.append(cardList);

    grid.append(previewCard, catalogCard);
    this.element.append(grid);
  }
}
