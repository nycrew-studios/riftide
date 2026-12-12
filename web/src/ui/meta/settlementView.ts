import { xpProgressInLevel } from '../../meta/catalog';
import { isItemExtracted } from '../../meta/rules';
import {
  MAP_DEFS,
  type MetaCatalog,
  type MetaItemInstance,
  type RaidSettlementReport,
} from '../../meta/types';
import { createItemSlot } from '../itemSlot';
import { UI_ART, heroPortraitUrl } from '../art';
import './settlement.css';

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

/** `m:ss` raid time. */
export function raidTime(elapsedSec: number): string {
  const mins = Math.floor(elapsedSec / 60);
  const secs = Math.floor(elapsedSec % 60).toString().padStart(2, '0');
  return `${mins}:${secs}`;
}

/**
 * The Extracted / Fallen full-screen moment (SPEC-0014 phase 7, Riftcut design 2): the painting fills the screen, a kit
 * banner (teal / coral) and one ledger sheet sit top-left, three plates and "Return to Sanctuary" bottom-right. Solid fills,
 * no raid density. The haul uses the shared ItemSlot (SPEC-0012). Ids the gates click are kept: `#outcome-screen`,
 * `#settle-hall-btn`, `#settle-inv-btn`, `#dive-again-btn`.
 */
export class SettlementOverlay {
  readonly element: HTMLElement;
  private readonly frame: HTMLElement;
  private readonly cb: SettlementCallbacks;
  private lastSig = '';

  constructor(parent: HTMLElement, cb: SettlementCallbacks) {
    this.cb = cb;
    this.element = el('div', 'settle-screen');
    this.element.id = 'outcome-screen';
    this.frame = el('div', 'settle-frame');
    this.element.append(this.frame);
    parent.append(this.element);
  }

  render(visible: boolean, report: RaidSettlementReport | null, catalog: MetaCatalog): void {
    this.element.classList.toggle('show', visible);
    if (!visible || !report) return;

    const sig = `${report.outcome}|${report.xpAfter}|${report.kills}|${report.keptItems.length}|${report.lostItems.length}|${report.safePocketItems.length}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const ok = report.outcome === 'extracted';
    this.element.dataset.outcome = report.outcome;
    this.element.style.setProperty('--settle-art', `url("${ok ? UI_ART.settleExtracted : UI_ART.settleFallen}")`);
    const mapName = MAP_DEFS.find((m) => m.id === report.mapId)?.name ?? report.mapId;
    const clsName = catalog.classes[report.classId]?.label ?? report.classId;
    const xp = xpProgressInLevel(report.xpAfter, catalog.progression);
    const levelUp = report.levelAfter > report.levelBefore;

    // Banner: the one banner of the moment
    const banner = el('div', `rc-banner ${ok ? 'rc-banner--teal' : 'rc-banner--coral'} settle-banner is-slam`);
    const sub = el('span', 'rc-banner__sub', `${mapName} · ${raidTime(report.elapsedSec)} raid time`);
    const shards = el('span', 'rc-banner__shards');
    shards.setAttribute('aria-hidden', 'true');
    shards.append(el('i', 'rc-shard'), el('i', 'rc-shard'), el('i', 'rc-shard'));
    banner.append(el('h1', 'rc-banner__title', ok ? 'Extracted' : 'Fallen'), sub, shards);

    // Ledger sheet
    const ledger = el('article', 'rc-ledger settle-ledger');
    ledger.setAttribute('aria-label', ok ? 'What came home' : 'What was lost');
    const stamp = el('span', 'rc-ledger__stamp');
    const portrait = el('img');
    portrait.src = heroPortraitUrl(report.classId);
    portrait.alt = '';
    portrait.draggable = false;
    stamp.append(portrait);
    const heading = el('div');
    heading.append(
      el('div', 'rc-ledger__kicker', `${clsName} ${ok ? 'came home through a Rift' : 'fell before reaching a Rift'}`),
      el('h2', 'rc-ledger__title', ok ? 'What came home' : 'What was lost')
    );
    ledger.append(el('div', 'rc-ledger__head'));
    (ledger.firstElementChild as HTMLElement).append(stamp, heading);

    const section = (kicker: string, items: MetaItemInstance[], emptyText: string, capOf: (it: MetaItemInstance, name: string) => string, cls = '') => {
      const sect = el('div', `settle-sect ${cls}`);
      sect.append(el('span', 'rc-ledger__kicker', `${kicker} · ${items.length}`));
      if (items.length === 0) {
        sect.append(el('span', 'settle-empty', emptyText));
        return sect;
      }
      const grid = el('div', 'settle-grid');
      for (const it of items) {
        const def = catalog.items.get(it.id);
        const name = def?.name ?? it.id;
        const cell = el('span', `rc-tilecell settle-cell${cls ? ` is-${cls}` : ''}`);
        const cap = el('span', 'rc-tilecell__cap settle-cap');
        cap.append(el('b', undefined, name));
        cap.insertAdjacentHTML('beforeend', capOf(it, name));
        // The name sits beside the plate, never over the art.
        cell.append(
          createItemSlot(
            {
              loc: `haul:${it.id}`,
              empty: false,
              itemId: it.id,
              name,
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
          cap
        );
        grid.append(cell);
      }
      sect.append(grid);
      return sect;
    };
    const qty = (it: MetaItemInstance) => (it.count > 1 ? `×${it.count} · ` : '');
    const gold = (it: MetaItemInstance) => {
      const v = catalog.items.get(it.id)?.value;
      return v ? `${v * Math.max(1, it.count)} g · ` : '';
    };
    const rule = () => el('hr', 'rc-ledger__rule');

    if (ok) {
      // GitHub #76: the caption follows the item state. Only an Extracted item can be listed on the Market.
      ledger.append(
        section(
          'Came home',
          report.keptItems,
          'Escaped safely with starter gear',
          (it) => `${qty(it)}${gold(it)}${isItemExtracted(it) ? 'Extracted · Market-listable' : 'Returned · not Market-listable'}`,
          'kept'
        )
      );
      ledger.append(el('p', 'settle-note', 'No durability wear on survival and extraction: worn gear keeps every life.'));
    } else {
      ledger.append(section('Kept · Safe Pocket', report.safePocketItems, 'Nothing in the Safe Pocket', (it) => `${qty(it)}${gold(it)}not extracted`, 'safe'));
      ledger.append(rule());
      ledger.append(section('Lost with your pack', report.lostItems, 'No unsecured gear lost', (it) => `${qty(it)}${gold(it)}<span class="rc-short">lost</span>`, 'lost'));
      if (report.shatterGold && report.shatterGold > 0) {
        ledger.append(el('p', 'settle-note', `Shattered at 0 lives (${report.shatteredItems?.join(', ') ?? 'gear'}): paid +${report.shatterGold} g in scrap.`));
      }
    }

    // XP
    ledger.append(rule());
    const xpRow = el('div', 'settle-xp');
    xpRow.append(
      el('span', 'rc-label', levelUp ? `${clsName} level ${report.levelBefore} → ${report.levelAfter} · +${report.xpEarned} XP · +${report.skillPointsGained} skill point` : `${clsName} level ${xp.level} · +${report.xpEarned} XP`)
    );
    if (levelUp) xpRow.append(el('span', 'rc-tag rc-tag--teal', 'Level up'));
    xpRow.append(el('span', 'rc-num rc-num--ui', xp.isMax ? 'Max level' : `${xp.current} / ${xp.needed}`));
    ledger.append(xpRow);
    const bar = el('div', `rc-bar ${ok ? 'rc-bar--teal' : 'rc-bar--ward'}`);
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', xp.isMax ? 'Max level' : `${xp.current} of ${xp.needed} XP`);
    bar.style.setProperty('--v', String(Math.max(0, Math.min(1, xp.pct / 100))));
    bar.append(el('i', 'rc-bar__fill'));
    ledger.append(bar);

    // Contract progress
    if (report.contractUpdates.length > 0) {
      const cBox = el('div', 'settle-contracts');
      cBox.append(el('span', 'rc-ledger__kicker', 'Contract progress'));
      for (const cu of report.contractUpdates) {
        const row = el('div', `settle-contract${cu.completedNow ? ' is-done' : ''}`);
        row.append(el('span', undefined, cu.title), el('b', undefined, `${cu.before} → ${cu.after}/${cu.target}${cu.completedNow ? ' · ready to claim' : ''}`));
        cBox.append(row);
      }
      ledger.append(cBox);
    }
    ledger.append(
      el(
        'p',
        'rc-ledger__flavour',
        ok
          ? 'You tore the extraction rift and secured your haul into your Stash.'
          : 'Your delve ended in the vault. Anything in your Safe Pocket was recovered.'
      )
    );

    // Stat plates (bottom right)
    const stats = el('div', 'settle-stats');
    const plate = (num: string, label: string, coral = false) => {
      const p = el('div', `rc-plate settle-stat${coral ? ' rc-plate--coral' : ''}`);
      p.append(el('span', 'rc-num', num), el('span', 'rc-label', label));
      return p;
    };
    stats.append(
      // GitHub #76: on extraction the value is the bag only. Worn gear is shown per item in the ledger.
      plate(`${report.goldValueKept} g`, ok ? 'Bag value' : 'Kept value'),
      plate(`+${report.xpEarned}`, 'XP'),
      ok ? plate(String(report.kills), 'Slain') : plate(String(report.lostItems.length), 'Items lost', true),
      plate(String(report.playerKills), 'Rivals'),
      plate(String(Math.round(report.damageDealt)), 'Damage')
    );

    // Actions
    const actions = el('div', 'settle-actions');
    const hallBtn = el('button', 'rc-btn rc-btn--primary rc-btn--lg settle-return');
    hallBtn.type = 'button';
    hallBtn.id = 'settle-hall-btn';
    hallBtn.append(el('span', 'rc-key', 'Enter'), document.createTextNode('Return to Sanctuary'));
    hallBtn.addEventListener('click', () => this.cb.onReturnToHall());
    const invBtn = el('button', 'rc-btn rc-btn--sm', 'Open Inventory & Stash');
    invBtn.type = 'button';
    invBtn.id = 'settle-inv-btn';
    invBtn.addEventListener('click', () => this.cb.onOpenInventory());
    const diveBtn = el('button', 'rc-btn rc-btn--sm', 'Dive Again');
    diveBtn.type = 'button';
    diveBtn.id = 'dive-again-btn';
    diveBtn.addEventListener('click', () => this.cb.onDiveAgain());
    actions.append(el('span', 'rc-label settle-hint', 'New items land in the shared vault, flagged New.'), invBtn, diveBtn, hallBtn);

    this.frame.replaceChildren(banner, ledger, stats, actions);
  }
}
