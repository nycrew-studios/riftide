import { xpProgressInLevel } from '../../meta/catalog';
import { isItemExtracted } from '../../meta/rules';
import { returnLabel } from '../raidValues';
import {
  MAP_DEFS,
  type MetaCatalog,
  type MetaItemInstance,
  type RaidSettlementReport,
  type RewardTarget,
} from '../../meta/types';
import { createItemSlot } from '../itemSlot';
import { UI_ART, heroPortraitUrl, itemArtKey, itemArtUrl } from '../art';
import './settlement.css';

export interface SettlementCallbacks {
  onOpenReward?: (target: RewardTarget) => void;
  onReturnToHall: () => void;
  onOpenInventory: () => void;
  onDiveAgain: () => void;
}

function destinationName(target: RewardTarget | undefined, catalog: MetaCatalog): string {
  if (!target) return 'Progress';
  if (target.kind === 'contract') return target.cadence === 'daily' ? 'Daily contract' : 'Weekly contract';
  return catalog.merchantById.get(target.vendor)?.name ?? 'Merchant task';
}

/** The settlement links to a task. Its existing list owns the actual claim. */
function rewardLink(target: RewardTarget, catalog: MetaCatalog, open: (t: RewardTarget) => void) {
  const def = target.kind === 'task'
    ? catalog.vendorTasks[target.vendor]?.find(t => t.id === target.id)
    : (target.cadence === 'daily' ? catalog.dailyContracts : catalog.weeklyContracts).find(c => c.id === target.id);
  if (!def) return null;
  const button = el('button', 'rc-plate settle-reward');
  button.type = 'button';
  button.dataset.reward = target.id;
  const item = 'item' in def ? catalog.items.get(def.item) : undefined;
  const reward = 'gold' in def ? `${def.gold.toLocaleString('en-US')} g` : item?.name ?? def.item;
  const label = destinationName(target, catalog);
  const text = `${reward} · +${def.rep} reputation`;
  const icon = el('img');
  icon.src = itemArtUrl(item ? itemArtKey(item) : 'seal');
  icon.alt = '';
  const copy = el('span', 'settle-reward-copy');
  copy.append(el('b', undefined, label), el('span', undefined, text));
  const arrow = el('span', 'settle-reward-arrow', '›');
  arrow.setAttribute('aria-hidden', 'true');
  button.append(icon, copy, arrow);
  button.setAttribute('aria-label', `Open ${label} · ${def.title} · ${text}`);
  button.addEventListener('click', () => open(target));
  return button;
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
  private readonly painting = el('img', 'settle-painting');
  private readonly frame: HTMLElement;
  private readonly cb: SettlementCallbacks;
  private lastReport: RaidSettlementReport | null = null;

  constructor(parent: HTMLElement, cb: SettlementCallbacks) {
    this.cb = cb;
    this.element = el('div', 'settle-screen');
    this.element.id = 'outcome-screen';
    this.frame = el('div', 'settle-frame');
    this.painting.alt = '';
    this.painting.draggable = false;
    this.element.append(this.painting, this.frame);
    parent.append(this.element);
  }

  render(visible: boolean, report: RaidSettlementReport | null, catalog: MetaCatalog): void {
    this.element.classList.toggle('show', visible);
    if (!visible || !report) return;

    // Each settlement creates a new report. Equal totals can hide different items or tags.
    if (report === this.lastReport) return;
    this.lastReport = report;

    const ok = report.outcome === 'extracted';
    this.element.dataset.outcome = report.outcome;
    // Resolve from the document, as the other UI art does. The built CSS lives under assets/.
    this.painting.src = ok ? UI_ART.settleExtracted : UI_ART.settleFallen;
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
    const recorded = !ok && !report.serverResult && report.lossRecorded === true;
    const paper = el('div', 'rc-ledger settle-ledger');
    if (recorded) paper.classList.add('settle-recorded');
    const ledger = el('article', 'settle-details');
    paper.append(ledger);
    ledger.tabIndex = 0;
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
              fir: isItemExtracted(it),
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
    const caption = (it: MetaItemInstance, detail: string) => {
      const value = catalog.items.get(it.id)?.value;
      const qty = it.count > 1 ? '×' + it.count : '';
      const gold = value ? value * Math.max(1, it.count) + ' g' : '';
      return [qty, gold, detail].filter(Boolean).join(' · ');
    };
    const rule = () => el('hr', 'rc-ledger__rule');

    const waiting = report.serverResult === 'pending';
    const unconfirmed = report.serverResult === 'unconfirmed';
    if (waiting || unconfirmed) {
      ledger.append(el('p', 'settle-note', waiting
        ? 'Waiting for the server to confirm your items.'
        : 'The server did not confirm your save. Check your online Vault before the next raid.'));
    } else if (ok) {
      // The report combines equipped and packed items. Only the pack contributes to goldValueKept.
      ledger.append(section('Kit and pack', report.keptItems, 'No items returned', (it) =>
        caption(it, returnLabel(it, catalog.items.get(it.id))), 'kept'));
      const values = report.itemValues;
      const detail = values ? ` Equipped kit · ${values.equipped} g. Found this raid across kit and pack · ${values.found} g.` : '';
      ledger.append(el('p', 'settle-note', 'Pack value excludes your equipped kit.' + detail));
    } else {
      ledger.append(section('Kept · Safe Pocket', report.safePocketItems, 'Nothing in the Safe Pocket', (it) => caption(it, 'not extracted'), 'safe'));
      ledger.append(rule());
      if (report.serverResult) ledger.append(el('p', 'settle-note', 'The server lists returned items only.'));
      else if (recorded) {
        ledger.append(section('Dropped on death', report.lostItems, 'No items dropped', it => {
          const lives = it.maxLives && it.livesRemaining !== undefined
            ? it.livesRemaining + '/' + it.maxLives + ' lives' : '';
          return caption(it, lives);
        }, 'lost'));
      } else {
        // The simulation can move loot to the body before the local report reads the pack.
        ledger.append(section('Recorded losses', report.lostItems, 'No losses recorded', (it) =>
          caption(it, '<span class="rc-short">lost</span>'), 'lost'));
        ledger.append(el('p', 'settle-note', 'This list can omit items you found during the raid.'));
      }
      if (report.shatteredItems?.length || report.shatterGold) {
        const scrap = el('div', 'settle-scrap');
        scrap.append(el('strong', undefined, 'Shattered · ' + (report.shatteredItems?.join(', ') || 'Gear')),
          el('span', undefined, '+' + (report.shatterGold ?? 0) + ' g in scrap'));
        ledger.append(scrap);
      }
    }

    // XP
    ledger.append(rule());
    const xpRow = el('div', 'settle-xp');
    if (waiting || unconfirmed) {
      xpRow.append(el('span', 'rc-label', waiting ? 'Awaiting server XP' : 'XP unconfirmed'));
      ledger.append(xpRow);
    } else {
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
    }

    const links = el('div', 'settle-rewards');
    if (report.contractUpdates.length > 0) {
      const cBox = el('div', 'settle-contracts');
      cBox.append(el('span', 'rc-ledger__kicker', 'Contracts and merchant tasks'));
      for (const cu of report.contractUpdates) {
        const row = el('div', `settle-contract${cu.completedNow ? ' is-done' : ''}`);
        if (cu.destination) row.append(el('strong', undefined, destinationName(cu.destination, catalog)));
        row.append(el('span', undefined, cu.title), el('b', undefined, `${cu.before} → ${cu.after}/${cu.target}${cu.completedNow ? ' · ready' : ''}`));
        cBox.append(row);
        if (cu.completedNow && cu.destination && this.cb.onOpenReward) {
          const link = rewardLink(cu.destination, catalog, this.cb.onOpenReward);
          if (link) links.append(link);
        }
      }
      ledger.append(cBox);
    }
    if (!waiting && !unconfirmed) ledger.append(
      el(
        'p',
        'rc-ledger__flavour',
        ok
          ? 'Your kit stays equipped. Check the shared Vault for items from your pack.'
          : 'Check the Safe Pocket list for recovered items.'
      )
    );

    // Stat plates (bottom right)
    const stats = el('div', 'settle-stats');
    const plate = (num: string, label: string) => {
      const p = el('div', 'rc-plate settle-stat');
      p.append(el('span', 'rc-num', num), el('span', 'rc-label', label));
      return p;
    };
    if (recorded) {
      const droppedValue = report.lostItems.reduce((sum, item) =>
        sum + (catalog.items.get(item.id)?.value ?? 0) * item.count, 0);
      stats.append(plate(droppedValue + ' g', 'Dropped value'));
    }
    stats.append(
      plate(waiting || unconfirmed ? '—' : `${report.goldValueKept} g`, ok ? 'Pack value' : 'Kept value'),
      plate(waiting || unconfirmed ? '—' : `+${report.xpEarned}`, 'XP'),
      plate(String(report.kills), 'Slain'),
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
    const invBtn = el('button', 'rc-btn rc-btn--sm', 'Vault & Kit');
    invBtn.type = 'button';
    invBtn.id = 'settle-inv-btn';
    invBtn.addEventListener('click', () => this.cb.onOpenInventory());
    const diveBtn = el('button', 'rc-btn rc-btn--sm', 'Dive Again');
    diveBtn.type = 'button';
    diveBtn.id = 'dive-again-btn';
    diveBtn.addEventListener('click', () => this.cb.onDiveAgain());
    actions.append(el('span', 'rc-label settle-hint', 'If your Vault is full, check your pack before the next dive.'), invBtn, diveBtn, hallBtn);

    const summary = el('aside', 'settle-summary');
    if (links.childElementCount) {
      const rewards = el('section', 'settle-ready');
      rewards.append(el('h2', 'rc-label', `Ready to claim · ${links.childElementCount}`), links);
      summary.append(rewards);
    }
    summary.append(stats);
    this.frame.replaceChildren(banner, paper, summary, actions);
  }
}
