import { xpProgressInLevel } from '../../meta/catalog';
import {
  MAP_DEFS,
  type MetaCatalog,
  type MetaItemInstance,
  type RaidSettlementReport,
} from '../../meta/types';
import { createItemSlot } from '../itemSlot';
import { UI_ART } from '../art';
import { UI_ICONS } from '../icons';

export interface SettlementCallbacks {
  onReturnToHall: () => void;
  onOpenInventory: () => void;
  onDiveAgain: () => void;
}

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

export class SettlementOverlay {
  readonly element: HTMLElement;
  private readonly card: HTMLElement;
  private readonly cb: SettlementCallbacks;
  private lastSig = '';

  constructor(parent: HTMLElement, cb: SettlementCallbacks) {
    this.cb = cb;
    this.element = el('div', 'screen');
    this.element.id = 'outcome-screen';
    this.card = el('div', 'modal-card settlement-card');
    this.element.append(this.card);
    parent.append(this.element);
  }

  render(visible: boolean, report: RaidSettlementReport | null, catalog: MetaCatalog): void {
    this.element.classList.toggle('show', visible);
    if (!visible || !report) return;

    const sig = `${report.outcome}|${report.xpAfter}|${report.kills}|${report.keptItems.length}|${report.lostItems.length}|${report.safePocketItems.length}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const ok = report.outcome === 'extracted';
    const mapName = MAP_DEFS.find((m) => m.id === report.mapId)?.name ?? report.mapId;
    const clsName = catalog.classes[report.classId]?.label ?? report.classId;
    const mins = Math.floor(report.elapsedSec / 60);
    const secs = Math.floor(report.elapsedSec % 60)
      .toString()
      .padStart(2, '0');
    const xp = xpProgressInLevel(report.xpAfter, catalog.progression);

    this.card.innerHTML = '';

    const head = el('div', `settle-head has-art ${ok ? 'ok' : 'fail'}`);
    const banner = el('img', 'settle-banner');
    banner.src = ok ? UI_ART.settleExtracted : UI_ART.settleFallen;
    banner.alt = '';
    banner.draggable = false;
    head.append(
      banner,
      el('div', 'settle-banner-shade'),
      el('div', 'eyebrow', `${mapName.toUpperCase()} · ${clsName.toUpperCase()} · ${mins}:${secs}`),
      el('h1', `brand-title ${ok ? 'ok' : 'fail'}`, ok ? 'EXTRACTED' : 'FALLEN IN THE VAULT'),
      el(
        'p',
        'subtitle',
        ok
          ? 'You tore the extraction rift and secured your haul into your Stash.'
          : 'Your delve ended in the vault. Items secured in your Safe Pocket (Slot 0) were recovered.'
      )
    );
    this.card.append(head);

    // XP & Level-Up Banner
    const xpBox = el('div', `settle-xp-box${report.levelAfter > report.levelBefore ? ' level-up' : ''}`);
    xpBox.innerHTML = `
      <div class="sxp-top">
        <span>${report.levelAfter > report.levelBefore ? `★ LEVEL UP! LEVEL ${report.levelBefore} → ${report.levelAfter} (+${report.skillPointsGained} Skill Pt)` : `LEVEL ${xp.level}`}</span>
        <strong>+${report.xpEarned} XP</strong>
      </div>
      <div class="hh-xp-bar"><div style="width:${xp.pct}%"></div></div>
      <div class="sxp-sub">${xp.isMax ? 'Max Level Reached' : `${xp.current} / ${xp.needed} XP to Level ${xp.level + 1}`}</div>
    `;
    this.card.append(xpBox);

    // Stats strip
    const stats = el('div', 'outcome-stats settle-stats');
    stats.innerHTML = `
      <div><span>Slain</span><strong>${report.kills}</strong></div>
      <div><span>Rivals</span><strong>${report.playerKills}</strong></div>
      <div><span>Damage</span><strong>${Math.round(report.damageDealt)}</strong></div>
      <div><span>Value Kept</span><strong>${report.goldValueKept}g</strong></div>
    `;
    this.card.append(stats);

    // Items Kept vs Safe Pocket vs Lost
    const makeChipList = (
      titleHtml: string,
      cls: string,
      items: MetaItemInstance[],
      emptyText: string
    ) => {
      const box = el('div', `settle-items-box ${cls}`);
      const lbl = el('div', 'haul-label meta-head-with-ico');
      lbl.innerHTML = `${titleHtml} (${items.length})`;
      box.append(lbl);
      if (items.length === 0) {
        box.append(el('div', 'online-dim', emptyText));
      } else {
        const chips = el('div', 'settle-chips');
        for (const it of items) {
          const def = catalog.items.get(it.id);
          const chip = el('span', `haul-chip ${cls}`);
          // The haul uses the shared ItemSlot (SPEC-0012); the item name sits beside the plate, never over the art.
          chip.append(
            createItemSlot(
              {
                loc: `haul:${it.id}`,
                empty: false,
                itemId: it.id,
                name: def?.name ?? it.id,
                kind: def?.kind,
                slot: def?.slot,
                rarity: def?.rarity,
                tier: def?.tier,
                count: it.count,
                fir: it.fir,
                dur: it.dur,
                def,
                activeClassId: report.classId,
              },
              {},
              { size: 'sm', inert: true, badges: false }
            ),
            el('span', 'haul-chip__name', def?.name ?? it.id)
          );
          chips.append(chip);
        }
        box.append(chips);
      }
      return box;
    };

    const itemsGrid = el('div', 'settle-items-grid');
    if (ok) {
      itemsGrid.append(
        makeChipList('EXTRACTED TO VAULT & WORN (MARKET ELIGIBLE)', 'kept', report.keptItems, 'Escaped safely with starter gear')
      );
      itemsGrid.append(
        el('div', 'settle-note', 'Zero durability wear on survival & extraction — all worn gear retained full Durability Lives.')
      );
    } else {
      itemsGrid.append(
        makeChipList(`${UI_ICONS.lock(12)} SAFE POCKET RECOVERED (NON-EXTRACTED)`, 'safe', report.safePocketItems, 'No items in Safe Pocket'),
        makeChipList('DROPPED IN RAID (-1 DURABILITY LIFE ON WEARER DEATH)', 'lost', report.lostItems, 'No unsecured gear lost')
      );
      if (report.shatterGold && report.shatterGold > 0) {
        itemsGrid.append(
          el(
            'div',
            'settle-note',
            `Shattered at 0 Lives (${report.shatteredItems?.join(', ') ?? 'gear'}) -> Paid +${report.shatterGold}g clean Gold scrap.`
          )
        );
      }
    }
    this.card.append(itemsGrid);

    // Contract progress updates
    if (report.contractUpdates.length > 0) {
      const cBox = el('div', 'settle-contracts');
      cBox.append(el('div', 'haul-label', 'CONTRACT PROGRESS'));
      for (const cu of report.contractUpdates) {
        const row = el('div', `sc-row${cu.completedNow ? ' done' : ''}`);
        row.innerHTML = `<span>${cu.title}</span><strong>${cu.before} → ${cu.after}/${cu.target}${cu.completedNow ? ' · READY TO CLAIM!' : ''}</strong>`;
        cBox.append(row);
      }
      this.card.append(cBox);
    }

    // One-click actions
    const actions = el('div', 'settle-actions');
    const hallBtn = el('button', 'action-btn', 'Return to Sanctuary');
    hallBtn.type = 'button';
    hallBtn.id = 'settle-hall-btn';
    hallBtn.addEventListener('click', () => this.cb.onReturnToHall());

    const invBtn = el('button', 'action-btn secondary', 'Open Inventory & Stash');
    invBtn.type = 'button';
    invBtn.id = 'settle-inv-btn';
    invBtn.addEventListener('click', () => this.cb.onOpenInventory());

    const diveBtn = el('button', 'action-btn secondary', 'Dive Again');
    diveBtn.type = 'button';
    diveBtn.id = 'dive-again-btn';
    diveBtn.addEventListener('click', () => this.cb.onDiveAgain());

    actions.append(hallBtn, invBtn, diveBtn);
    this.card.append(actions);
  }
}
