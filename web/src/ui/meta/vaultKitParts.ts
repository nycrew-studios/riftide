/**
 * Vault & Kit hub screen parts (Riftcut design 2, SPEC-0012 + port plan phase 2).
 * Pure DOM builders for the three columns: the Vault grid, the kit column (risk, carry, worn, belt, pocket, pack)
 * and the footer. State and backend calls stay in `inventoryTab.ts`. No gameplay rule lives here.
 */
import type { MetaSnapshot, WornSlotName } from '../../meta/types';
import { heroPortraitUrl } from '../art';
import { createBeltCell, createLoadoutCell } from '../inventoryGrid';
import {
  beltSlotLabel,
  createItemSlot,
  LOADOUT_SLOT_ORDER,
  SAFE_POCKET_LABEL,
  type GridTileCallbacks,
  type GridTileData,
} from '../itemSlot';

export type KitTabId = 'gear' | 'belt' | 'pack';

export function vkEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function vkButton(className: string, label: string, onClick: () => void, id?: string): HTMLButtonElement {
  const b = vkEl('button', className, label);
  b.type = 'button';
  if (id) b.id = id;
  b.addEventListener('click', onClick);
  return b;
}

export const gold = (n: number): string => `${Math.round(n).toLocaleString('en-US')} g`;

/** What the parts need from the tab: tile data and callbacks. */
export interface VaultKitCtx {
  snap: MetaSnapshot;
  callbacks: GridTileCallbacks;
  tile(loc: string, inst: MetaSnapshot['save']['stash'][number] | null, opts?: Partial<GridTileData>): GridTileData;
}

const KIT_HERO: Record<string, string> = { sword: 'Swordmaster', archer: 'Ranger', wizard: 'Mage' };
const ENCUMBRANCE_LABEL: Record<string, string> = {
  light: 'Light',
  medium: 'Medium',
  heavy: 'Heavy',
  overweight: 'Overweight',
};
const SAFE_SLOTS_TOTAL = 3;

function sectionTitle(text: string): HTMLElement {
  return vkEl('h3', 'rc-eyebrow vk-sec', text);
}

/** "Gold at risk" plate. The figure comes from the snapshot; the UI does not compute it. */
export function buildRiskPlate(snap: MetaSnapshot): HTMLElement {
  const s = snap.stats;
  const plate = vkEl('section', 'rc-panel rc-panel--solid vk-risk');
  plate.setAttribute('aria-label', 'Gold at risk');
  const main = vkEl('div', 'vk-risk__main');
  main.append(
    vkEl('span', 'rc-eyebrow', 'Gold at risk'),
    vkEl('span', 'rc-num vk-risk__num', gold(s.riskGold)),
    vkEl('span', 'rc-label vk-risk__bracket', s.riskBracket)
  );
  plate.append(main);
  return plate;
}

function buildCarry(snap: MetaSnapshot): HTMLElement {
  const s = snap.stats;
  const w = s.carriedGrams / 1000;
  const cap = s.weightLimitGrams / 1000;
  const v = Math.min(1, s.carriedGrams / Math.max(1, s.weightLimitGrams));
  const wrap = vkEl('div', 'vk-carry');
  wrap.dataset.band = s.encumbrance;
  const band = s.encumbrance === 'light' ? '' : ` is-${s.encumbrance === 'overweight' ? 'over' : s.encumbrance}`;
  wrap.innerHTML = `
    <div class="rc-barhead"><span class="vk-carry__lab"><span class="rc-eyebrow">Carry</span><span class="vk-band">${ENCUMBRANCE_LABEL[s.encumbrance] ?? s.encumbrance}</span></span>
      <span class="vk-carry__num"><span class="rc-num">${w.toFixed(1)}</span> / ${cap.toFixed(0)} kg</span></div>
    <div class="rc-bar rc-bar--carry${band}" style="--v:${v.toFixed(4)};--g:0" role="meter" aria-valuemin="0" aria-valuemax="${cap.toFixed(0)}" aria-valuenow="${w.toFixed(1)}" aria-label="Carry weight ${w.toFixed(1)} of ${cap.toFixed(0)} kilograms"><i class="rc-bar__ghost"></i><i class="rc-bar__fill"></i></div>`;
  return wrap;
}

/** Key figures from the snapshot (display only). */
function buildStatLine(snap: MetaSnapshot): HTMLElement {
  const s = snap.stats;
  const dl = vkEl('dl', 'vk-stats');
  const add = (k: string, v: string) => {
    const d = vkEl('div');
    d.append(vkEl('dt', undefined, k), vkEl('dd', undefined, v));
    dl.append(d);
  };
  add('Weapon power', `${s.damagePct}%`);
  add('Armour', `${s.armorRating.toFixed(2)} (${s.armorMitigationPct}%)`);
  add('Move speed', `${s.speedPct}%`);
  add('Gear score', String(s.gearScore));
  return dl;
}

function pane(id: KitTabId, label: string, active: KitTabId): HTMLElement {
  const p = vkEl('section', `vk-pane vk-pane--${id}${active === id ? ' is-active' : ''}`);
  p.setAttribute('aria-label', label);
  return p;
}

/** Number of bag slots that are the Safe Pocket today (the sim has one: bag 0; SPEC-0012 §8). */
export function openSafeSlots(snap: MetaSnapshot): number {
  return Math.max(1, Math.min(SAFE_SLOTS_TOTAL, snap.save.safePocketSlots || 1));
}

export interface KitHandlers {
  onTab(tab: KitTabId): void;
  onFreeKit(): void;
  onSortPack(): void;
}

/** The kit panel: carry meter, tabs, Worn gear + stats, Belt, Safe Pocket, Pack. */
export function buildKitPanel(ctx: VaultKitCtx, tab: KitTabId, h: KitHandlers): HTMLElement {
  const { snap, callbacks } = ctx;
  const panel = vkEl('section', 'rc-panel vk-kit');
  panel.dataset.tab = tab;
  panel.setAttribute('aria-labelledby', 'vk-kit-title');

  const head = vkEl('header', 'vk-kit__head');
  const portrait = vkEl('span', 'rc-medallion rc-medallion--sm rc-medallion--self');
  portrait.innerHTML = `<img src="${heroPortraitUrl(snap.save.classId)}" alt="">`;
  const who = vkEl('div', 'vk-kit__who');
  const title = vkEl('h2', 'rc-title rc-title--sm', 'Kit for the next dive');
  title.id = 'vk-kit-title';
  who.append(title, vkEl('span', 'rc-label', `${KIT_HERO[snap.save.classId] ?? 'Hero'} · leaves the Sanctuary with you`));
  head.append(portrait, who);
  if (!snap.save.worn.weapon) head.append(vkButton('rc-btn rc-btn--teal rc-btn--sm', 'Take free kit', h.onFreeKit, 'free-kit-btn'));
  panel.append(head, buildCarry(snap));

  const tabs = vkEl('div', 'rc-tabs vk-kit__tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Kit sections');
  const packCount = snap.save.bag.slice(openSafeSlots(snap)).filter(Boolean).length;
  const defs: Array<[KitTabId, string]> = [
    ['gear', 'Gear'],
    ['belt', 'Belt & pocket'],
    ['pack', `Pack ${packCount}`],
  ];
  for (const [id, label] of defs) {
    const t = vkButton('rc-tab', label, () => h.onTab(id));
    t.setAttribute('role', 'tab');
    t.setAttribute('aria-selected', String(tab === id));
    t.dataset.tab = id;
    tabs.append(t);
  }
  panel.append(tabs);

  const body = vkEl('div', 'vk-kit__body');

  // Worn: Weapon · Helmet · Chest-piece · Gloves · Boots
  const gear = pane('gear', 'Worn gear', tab);
  gear.append(sectionTitle('Worn · 1 weapon + 4 armour'));
  const worn = vkEl('div', 'vk-worn');
  for (const slot of LOADOUT_SLOT_ORDER) {
    const inst = snap.save.worn[slot] ?? null;
    const tile = inst
      ? ctx.tile(`worn:${slot}`, inst, { hint: 'Right-click or Shift-click to unequip to the Vault · Drag to swap' })
      : undefined;
    worn.append(createLoadoutCell(slot, tile, callbacks, { hub: true }));
  }
  gear.append(worn, buildStatLine(snap));
  body.append(gear);

  // The hub can open extra slots. Only the first slot protects eligible items in a raid.
  const beltPane = pane('belt', 'Tactical Belt and Safe Pocket', tab);
  const beltSafe = vkEl('div', 'vk-beltsafe');
  const beltBox = vkEl('div');
  beltBox.append(sectionTitle('Tactical Belt'));
  const beltRow = vkEl('div', 'vk-slotrow');
  for (let i = 0; i < 4; i++) {
    const slot = `utility_${i + 1}` as WornSlotName;
    const inst = snap.save.worn[slot] ?? null;
    beltRow.append(
      createBeltCell(
        {
          loc: `worn:${slot}`,
          label: beltSlotLabel(i),
          tile: inst ? ctx.tile(`worn:${slot}`, inst, { hint: 'Right-click or Shift-click to unequip' }) : undefined,
        },
        callbacks,
        { hub: true }
      )
    );
  }
  beltBox.append(beltRow);
  const safeBox = vkEl('div');
  safeBox.append(sectionTitle(SAFE_POCKET_LABEL));
  const safeRow = vkEl('div', 'vk-slotrow');
  const open = openSafeSlots(snap);
  for (let i = 0; i < SAFE_SLOTS_TOTAL; i++) {
    const cell = vkEl('div', 'rc-tilecell');
    if (i < open) {
      const inst = snap.save.bag[i] ?? null;
      const tile = ctx.tile(`bag:${i}`, inst, {
        safePocket: true,
        slotLabel: `${SAFE_POCKET_LABEL}${open > 1 ? ` ${i + 1}` : ''}`,
        hint: i === 0 ? 'Keys drop on death.' : 'You lose items in this slot if you fall.',
      });
      const caption = i === 0 && tile.kind !== 'key' ? 'Kept' : 'At risk';
      cell.append(createItemSlot(tile, callbacks, { hub: true }), vkEl('span', 'rc-tilecell__cap', caption));
    } else {
      const tile: GridTileData = {
        loc: `safe-locked:${i}`,
        empty: true,
        safePocket: true,
        locked: true,
        slotLabel: `${SAFE_POCKET_LABEL} ${i + 1}`,
      };
      cell.append(createItemSlot(tile, {}, {}), vkEl('span', 'rc-tilecell__cap', `Shrine ${i === 1 ? 'II' : 'III'}`));
    }
    safeRow.append(cell);
  }
  safeBox.append(safeRow);
  beltSafe.append(beltBox, safeBox);
  beltPane.append(beltSafe);
  const note = vkEl('p', 'vk-note');
  note.textContent =
    'Only slot 1 protects valuables and consumables. You drop keys and the contents of extra slots if you fall.';
  beltPane.append(note);
  body.append(beltPane);

  // Pack
  const packPane = pane('pack', 'Pack', tab);
  const packHead = vkEl('div', 'vk-packhead');
  packHead.append(sectionTitle(`Pack · ${packCount}/${Math.max(0, Math.min(snap.save.bag.length, 40) - open)}`));
  packHead.append(vkButton('rc-btn rc-btn--sm', 'Sort pack', h.onSortPack));
  packPane.append(packHead);
  const grid = vkEl('div', 'vk-pack');
  const shown = Math.min(snap.save.bag.length, 40);
  for (let i = open; i < shown; i++) {
    const inst = snap.save.bag[i] ?? null;
    const tile = ctx.tile(`bag:${i}`, inst, {
      slotLabel: `Pack slot ${i - open + 1}`,
      hint: 'Auto-deposits to the Vault on hero switch · Alt-click to split',
    });
    grid.append(createItemSlot(tile, callbacks, { size: 'sm', hub: true }));
  }
  packPane.append(grid);
  body.append(packPane);

  panel.append(body);
  return panel;
}

/** Legend under the Vault grid: how to read a tile. */
export function buildLegend(): HTMLElement {
  const dl = vkEl('dl', 'vk-legend');
  dl.setAttribute('aria-label', 'Tile legend');
  dl.innerHTML = `
    <div><dt>${[1, 2, 3, 4, 5].map((t) => `<span class="rc-pip" data-tier="${t}" aria-hidden="true"></span>`).join('')}</dt><dd>Tier: colour and shape</dd></div>
    <div><dt><span class="rc-lives" aria-hidden="true"><i></i><i></i><i class="is-spent"></i></span></dt><dd>Lives left</dd></div>
    <div><dt><span class="vk-seal" aria-hidden="true"></span></dt><dd>Extracted</dd></div>
    <div><dt><span class="vk-seal vk-seal--none" aria-hidden="true"></span></dt><dd>Not extracted: can't be listed</dd></div>
    <div><dt><span class="vk-lbadge" aria-hidden="true"></span></dt><dd>Beats your worn piece</dd></div>`;
  return dl;
}

export function buildPrompts(): HTMLElement {
  const foot = vkEl('footer', 'rc-prompts vk-prompts');
  const left = vkEl('div', 'rc-prompts__group');
  const prompt = (keys: string[], verb: string): HTMLElement => {
    const p = vkEl('span', 'rc-prompt rc-prompt--paper');
    for (const k of keys) p.append(vkEl('span', `rc-key${k.length > 1 ? ' rc-key--mouse' : ''}`, k));
    p.append(document.createTextNode(verb));
    return p;
  };
  left.append(
    prompt(['Shift', 'Click'], 'Equip / store'),
    prompt(['Alt', 'Click'], 'Split a stack'),
    prompt(['Hover'], 'Read the ledger')
  );
  foot.append(left);
  return foot;
}
