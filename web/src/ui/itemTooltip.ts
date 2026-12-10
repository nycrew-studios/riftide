import { isSafePocketAllowedKind, RARITY_TIERS, type CanonicalRarityId } from '../shared/phase1Contract';
import { classifyItemEquippability } from '../meta/rules';
import type { ItemDef, MetaCatalog, MetaItemInstance, ServerClassId } from '../meta/types';
import { itemArtImg } from './art';

function tooltipRarityId(rarity: string, tier: number): CanonicalRarityId {
  const r = rarity.toLowerCase();
  if (r === 'mythic') return 5;
  if (tier >= 1) {
    const t = Math.round(tier);
    if (t <= 1) return 1;
    if (t === 2) return 2;
    if (t === 3) return 3;
    if (t === 4) return 4;
    return 5;
  }
  if (r === 'rare') return 4;
  if (r === 'magic') return 3;
  if (r === 'uncommon') return 2;
  return 1;
}

/** Painted item icon markup; CSS scales it to fill inventory tiles, `size` is the inline fallback. */
export function itemGlyph(
  def?: ItemDef | null,
  fallbackKind = '',
  fallbackSlot = '',
  size = 28
): string {
  return itemArtImg(def, fallbackKind, fallbackSlot, size);
}

export function shortItemLabel(name: string): string {
  const clean = name.replace(/^(Charter|Fieldwork|Foundry|Deepwarden|Belfry|Wayfarer|Warden's|Delver's|Amethyst|Verdant)\s+/i, '');
  if (clean.length <= 11) return clean;
  return `${clean.slice(0, 10)}…`;
}

export interface TooltipItemInput {
  itemId: string;
  name: string;
  kind: string;
  slot: string;
  rarity: string;
  tier: number;
  value: number;
  count: number;
  maxStack: number;
  massG: number;
  fir?: boolean;
  dur?: [number, number];
  def?: ItemDef;
  compareDef?: ItemDef;
  hint?: string;
  activeClassId?: ServerClassId;
}

export class ItemTooltipHost {
  readonly element: HTMLElement;
  private visible = false;

  constructor(parent: HTMLElement = document.body) {
    this.element = document.createElement('div');
    this.element.className = 'inv-tooltip hidden';
    parent.append(this.element);
  }

  show(item: TooltipItemInput, clientX: number, clientY: number): void {
    const def = item.def;
    const cmp = item.compareDef;
    const massKg = ((item.massG * item.count) / 1000).toFixed(2);
    const totalVal = item.value * item.count;

    const statRows: string[] = [];
    if (def?.stats.damage) {
      const dmgPct = Math.round(def.stats.damage / 10);
      const delta = cmp?.stats.damage ? Math.round((def.stats.damage - cmp.stats.damage) / 10) : 0;
      const dStr = delta !== 0 ? ` <span class="tt-delta ${delta > 0 ? 'pos' : 'neg'}">(${delta > 0 ? '+' : ''}${delta}%)</span>` : '';
      statRows.push(`<div><span>Weapon Power</span><strong>${dmgPct}%${dStr}</strong></div>`);
    }
    if (def?.stats.armor) {
      const arm = (def.stats.armor / 100).toFixed(2);
      const delta = cmp?.stats.armor ? (def.stats.armor - cmp.stats.armor) / 100 : 0;
      const dStr = Math.abs(delta) >= 0.01 ? ` <span class="tt-delta ${delta > 0 ? 'pos' : 'neg'}">(${delta > 0 ? '+' : ''}${delta.toFixed(2)})</span>` : '';
      statRows.push(`<div><span>Armour Rating</span><strong>${arm}${dStr}</strong></div>`);
    }
    if (def?.stats.heal) {
      statRows.push(`<div><span>Restores</span><strong>+${def.stats.heal} HP</strong></div>`);
    }
    if (def?.stats.max_hp_permille) {
      statRows.push(`<div><span>Max Health</span><strong>+${(def.stats.max_hp_permille / 10).toFixed(1)}%</strong></div>`);
    }
    if (def?.stats.max_stamina) {
      statRows.push(`<div><span>Max Stamina</span><strong>+${def.stats.max_stamina}</strong></div>`);
    }
    if (def?.stats.stamina_regen_centi) {
      statRows.push(`<div><span>Stamina Regen</span><strong>+${(def.stats.stamina_regen_centi / 100).toFixed(2)}/s</strong></div>`);
    }
    if (def?.stats.max_mana_permille) {
      statRows.push(`<div><span>Max Mana</span><strong>+${(def.stats.max_mana_permille / 10).toFixed(1)}%</strong></div>`);
    }
    if (def?.stats.mana_regen_permille) {
      statRows.push(`<div><span>Mana Regen</span><strong>+${(def.stats.mana_regen_permille / 10).toFixed(1)}%</strong></div>`);
    }

    const durHtml = item.dur
      ? `<div class="tt-dur"><span>${item.dur[1] <= 8 ? 'Durability Lives' : 'Durability'}</span><strong>${item.dur[0]} / ${item.dur[1]}${item.dur[1] <= 8 ? ' Lives' : ''}</strong><div class="tt-dur-bar"><div style="width:${Math.round((item.dur[0] / Math.max(1, item.dur[1])) * 100)}%"></div></div></div>`
      : '';

    const rarityId = tooltipRarityId(item.rarity, item.tier);
    const rarityDef = RARITY_TIERS[rarityId];
    const eqInfo = classifyItemEquippability(
      {
        kind: item.kind,
        slot: item.slot,
        ownerClass: def?.ownerClass,
        armorClass: def?.armorClass,
      },
      item.activeClassId
    );
    const classTag = eqInfo.requiredClassLabel
      ? `<span class="tt-pill${eqInfo.category === 'equip_wrong_class' ? ' class-locked' : ''}">${eqInfo.requiredClassLabel}</span>`
      : '';
    const slotTag =
      eqInfo.equippable && item.slot && item.slot !== 'none'
        ? `<span class="tt-pill">${item.slot.toUpperCase()}</span>`
        : '';
    const firTag = item.fir
      ? `<span class="tt-pill fir">EXTRACTED · MARKET OK</span>`
      : '';
    const pocketOk = isSafePocketAllowedKind(item.kind);
    const pocketTag = `<span class="tt-pill ${pocketOk ? 'safe-ok' : 'safe-no'}">${pocketOk ? 'SAFE POCKET OK' : 'NO SAFE POCKET'}</span>`;
    const visTag =
      item.kind === 'weapon'
        ? `<span class="tt-pill vis">3D WEAPON</span>`
        : item.kind === 'armour' || item.kind === 'armor'
          ? `<span class="tt-pill">4-SLOT UNIVERSAL ARMOR</span>`
          : '';

    this.element.className = `inv-tooltip tier-${Math.min(5, Math.max(1, item.tier || rarityId))} rarity-${rarityId} ${eqInfo.cssClass}`;
    this.element.innerHTML = `
      <div class="tt-head">
        <span class="tt-glyph">${itemGlyph(def, item.kind, item.slot, 42)}</span>
        <div class="tt-title-wrap">
          <div class="tt-name">${item.name}${item.count > 1 ? ` ×${item.count}` : ''}</div>
          <div class="tt-sub" style="color:${rarityDef.colorHex}">${rarityDef.label.toUpperCase()} · T${item.tier > 0 ? item.tier : rarityId} · ${item.kind.toUpperCase()}</div>
        </div>
      </div>
      <div class="tt-equip-banner ${eqInfo.cssClass}">${eqInfo.detailText}</div>
      <div class="tt-tags">${slotTag}${classTag}${visTag}${firTag}${pocketTag}</div>
      ${statRows.length > 0 ? `<div class="tt-stats">${statRows.join('')}</div>` : ''}
      ${durHtml}
      <div class="tt-meta">
        <span>Value: <strong>${totalVal}g</strong></span>
        <span>Mass: <strong>${massKg}kg</strong></span>
        ${item.maxStack > 1 ? `<span>Stack: <strong>${item.count}/${item.maxStack}</strong></span>` : ''}
      </div>
      ${def?.text ? `<div class="tt-desc">${def.text}</div>` : ''}
      ${item.hint ? `<div class="tt-hint">${item.hint}</div>` : ''}
    `;

    this.visible = true;
    this.position(clientX, clientY);
  }

  position(clientX: number, clientY: number): void {
    if (!this.visible) return;
    const pad = 14;
    const w = this.element.offsetWidth || 260;
    const h = this.element.offsetHeight || 180;
    let x = clientX + 16;
    let y = clientY + 14;
    if (x + w + pad > window.innerWidth) x = Math.max(pad, clientX - w - 16);
    if (y + h + pad > window.innerHeight) y = Math.max(pad, window.innerHeight - h - pad);
    this.element.style.left = `${x}px`;
    this.element.style.top = `${y}px`;
  }

  hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.element.classList.add('hidden');
  }
}

export function buildTooltipFromInstance(
  catalog: MetaCatalog | null,
  inst: MetaItemInstance,
  compareId?: string | null,
  hint?: string,
  activeClassId?: ServerClassId
): TooltipItemInput {
  const def = catalog?.items.get(inst.id);
  const compareDef = compareId ? catalog?.items.get(compareId) : undefined;
  return {
    itemId: inst.id,
    name: def?.name ?? inst.id.replace(/_/g, ' '),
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
    compareDef: compareDef && compareDef.id !== def?.id ? compareDef : undefined,
    hint,
    activeClassId,
  };
}
