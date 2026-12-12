// @vitest-environment happy-dom
// SPEC-0016 review fixes, on the real tab views over the local backend (happy-dom):
//   Merchants Scrap needs two presses · Class focuses the skin a Store link names · Market Browse searches by item name.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import { computeScrapGold } from '../src/meta/rules';
import { getSkinsForClass } from '../src/meta/skinsCatalog';
import { ClassTabView } from '../src/ui/meta/classTab';
import type { LedgerTabHost } from '../src/ui/meta/ledgerTab';
import { MarketTabView } from '../src/ui/meta/marketTab';
import { MerchantsTabView, SCRAP_ARM_MS } from '../src/ui/meta/merchantsTab';
import { DiveTabView } from '../src/ui/meta/diveTab';
import { diveFlowAt } from '../src/ui/meta/diveFlow';
import { SettingsTabView } from '../src/ui/meta/settingsTab';

const WEB_ROOT = path.resolve(__dirname, '..');
const catalog = parseMetaCatalog(fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8'));

function memoryStorage(): SimpleStorage {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}
const host = (): LedgerTabHost => ({ open: vi.fn(), back: vi.fn() });
const press = (key: string, target: Element = document.body): KeyboardEvent => {
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(ev);
  return ev;
};

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('Merchants · Sell: Scrap takes two presses', () => {
  let backend: LocalMetaBackend;
  let tab: MerchantsTabView;
  let scrapLoc: string;

  const prompt = (): HTMLElement => tab.element.querySelector<HTMLElement>('.rc-prompt[data-key="S"]')!;
  const flush = (): Promise<void> => Promise.resolve();

  beforeEach(() => {
    vi.useFakeTimers();
    backend = new LocalMetaBackend(catalog, memoryStorage());
    tab = new MerchantsTabView(backend, host());
    document.body.append(tab.element);
    tab.setActive(true);
    tab.render(backend.getSnapshot());
    tab.element.querySelector<HTMLElement>('.rc-tab[data-level="sub"][data-tab="sell"]')!.click();
    const snap = backend.getSnapshot();
    const i = snap.save.stash.findIndex((it) => it && computeScrapGold(catalog, snap.save, it).canScrap);
    scrapLoc = `stash:${i}`;
    tab.element.querySelector<HTMLElement>(`.rc-row[data-row-id="${scrapLoc}"]`)!.click();
  });

  it('the first S arms it ("Confirm scrap", coral) and scraps nothing; the second S scraps', () => {
    const before = backend.getSnapshot();
    expect(prompt().textContent).toContain('Scrap');
    expect(prompt().textContent).not.toContain('Confirm');
    press('s');
    expect(prompt().textContent).toContain('Confirm scrap');
    expect(prompt().classList.contains('rc-prompt--coral')).toBe(true);
    expect(backend.getSnapshot().save.gold).toBe(before.save.gold);
    expect(backend.getSnapshot().save.stash[Number(scrapLoc.slice(6))]).not.toBeNull();
    press('s');
    expect(backend.getSnapshot().save.stash[Number(scrapLoc.slice(6))]).toBeNull();
    expect(backend.getSnapshot().save.gold).toBeGreaterThan(before.save.gold);
    expect(prompt().textContent).not.toContain('Confirm');
  });

  it('disarms after 3 s', () => {
    press('s');
    expect(prompt().textContent).toContain('Confirm scrap');
    vi.advanceTimersByTime(SCRAP_ARM_MS - 1);
    expect(prompt().textContent).toContain('Confirm scrap');
    vi.advanceTimersByTime(2);
    expect(prompt().textContent).not.toContain('Confirm');
    const gold = backend.getSnapshot().save.gold;
    press('s'); // arms again, does not scrap
    expect(backend.getSnapshot().save.gold).toBe(gold);
  });

  it('disarms when the selection changes, and when the sub-tab changes', async () => {
    press('s');
    press('e'); // next row
    await flush();
    expect(prompt().textContent).not.toContain('Confirm');
    press('q'); // back to the first row
    press('s');
    expect(prompt().textContent).toContain('Confirm scrap');
    tab.element.querySelector<HTMLElement>('.rc-tab[data-level="sub"][data-tab="buy"]')!.click();
    tab.element.querySelector<HTMLElement>('.rc-tab[data-level="sub"][data-tab="sell"]')!.click();
    expect(prompt().textContent).not.toContain('Confirm');
  });

  it('hiding the tab disarms it', () => {
    press('s');
    tab.setActive(false);
    tab.setActive(true);
    expect(prompt().textContent).not.toContain('Confirm');
  });
});

describe('Class: a Store link focuses the skin', () => {
  it('selects the hero and focuses its picker tile, from a hero id or from the skin id alone', () => {
    const backend = new LocalMetaBackend(catalog, memoryStorage());
    const tab = new ClassTabView(backend, host());
    document.body.append(tab.element);
    tab.render(backend.getSnapshot());
    const skin = getSkinsForClass('wizard')[0].id;
    tab.focusOn('wizard', skin);
    const focused = document.activeElement as HTMLElement;
    expect(focused.classList.contains('rc-ll__skintile')).toBe(true);
    expect(focused.dataset.skin).toBe(skin);
    expect(tab.element.querySelector('.rc-row[aria-selected="true"]')?.getAttribute('data-row-id')).toBe('wizard');

    (document.activeElement as HTMLElement).blur();
    tab.focusOn(undefined, 'sword:crimson_oath');
    expect((document.activeElement as HTMLElement).dataset.skin).toBe('sword:crimson_oath');
    expect(tab.element.querySelector('.rc-row[aria-selected="true"]')?.getAttribute('data-row-id')).toBe('sword');
  });
});

describe('Market · Browse: search by item name', () => {
  it('filters the listings as you type and keeps the field (id #market-search-input) and its focus', () => {
    const backend = new LocalMetaBackend(catalog, memoryStorage());
    backend.unlockOfflineMarketSandbox();
    backend.refreshMarket();
    const tab = new MarketTabView(backend, host());
    document.body.append(tab.element);
    tab.setActive(true);
    tab.render(backend.getSnapshot());
    const rows = (): string[] => [...tab.element.querySelectorAll<HTMLElement>('.rc-row')].map((r) => r.querySelector('.rc-row__title')!.textContent ?? '');
    const all = rows();
    expect(all.length).toBeGreaterThan(1);
    const input = tab.element.querySelector<HTMLInputElement>('#market-search-input')!;
    expect(input).not.toBeNull();
    input.focus();
    const word = all[0].replace(/\s*×\d+$/, '').split(' ')[0].toLowerCase();
    input.value = word;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(tab.element.querySelector('#market-search-input')).toBe(input);
    expect(document.activeElement).toBe(input);
    const some = rows();
    expect(some.length).toBeGreaterThan(0);
    for (const t of some) expect(t.toLowerCase()).toContain(word);
    input.value = 'zzzz-no-such-item';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(rows()).toEqual([]);
    expect(tab.element.textContent).toContain('No listing matches');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(rows()).toEqual(all);
  });

  it('Browse has the field and the other tabs do not', () => {
    const backend = new LocalMetaBackend(catalog, memoryStorage());
    backend.unlockOfflineMarketSandbox();
    const tab = new MarketTabView(backend, host());
    document.body.append(tab.element);
    tab.render(backend.getSnapshot());
    expect(tab.element.querySelector('#market-search-input')).not.toBeNull();
    tab.element.querySelector<HTMLElement>('.rc-tab[data-tab="sell"]')!.click();
    expect(tab.element.querySelector('#market-search-input')).toBeNull();
  });
});

describe('Dive · Contracts keeps the Dive frame (SPEC-0015 AC-7)', () => {
  it('draws the banner, the step chips, V and one amber Dive button around the ledger, and Esc goes back through the flow', () => {
    const backend = new LocalMetaBackend(catalog, memoryStorage());
    const onFlowChange = vi.fn();
    const dive = new DiveTabView(backend, {
      defaultServerUrl: 'ws://localhost:1',
      autoOpenOnline: false,
      onMapChange: vi.fn(),
      onLaunchClass: vi.fn(),
      onSwitchTab: vi.fn(),
      onChangeClassStep: vi.fn(),
      onFlowChange,
    });
    document.body.append(dive.element);
    dive.setActive(true);
    dive.render(backend.getSnapshot(), diveFlowAt('map', 'contracts'));
    const frame = dive.element.querySelector<HTMLElement>('.hub-frame[data-sub="contracts"]')!;
    expect(frame.dataset.step).toBe('map');
    expect(frame.querySelector('.rc-banner__title')?.textContent).toBe('Dive');
    expect(frame.querySelectorAll('[data-dive-step]')).toHaveLength(3);
    expect(frame.querySelector('.meta-contracts-page .rc-ll')).not.toBeNull();
    const primary = [...frame.querySelectorAll('.rc-btn--primary')].map((b) => b.id);
    expect(primary).toEqual(['dive-quick-btn']);
    expect(frame.querySelector('.rc-ll__actions .rc-prompt[data-act="vault"]')).not.toBeNull();
    expect(frame.querySelector('.rc-ll__actions .rc-prompt[data-key="Esc"]')?.textContent).toContain('Back to map');
    // a step chip leaves Contracts for that step
    frame.querySelector<HTMLElement>('[data-dive-step="party"]')!.click();
    expect(onFlowChange).toHaveBeenLastCalledWith({ step: 'party', sub: null });
    // back to the plain step: the contracts frame is gone and the step frame is drawn
    dive.render(backend.getSnapshot(), diveFlowAt('map'));
    expect(dive.element.querySelector('.hub-frame[data-sub="contracts"]')).toBeNull();
    expect(dive.element.querySelector('.hub-frame[data-step="map"]')).not.toBeNull();
    // and Contracts again re-mounts the same view
    dive.render(backend.getSnapshot(), diveFlowAt('dive', 'contracts'));
    expect(dive.element.querySelector('.hub-frame[data-step="dive"][data-sub="contracts"] .rc-ll')).not.toBeNull();
    expect(dive.element.querySelectorAll('.rc-btn--primary')).toHaveLength(1);
  });
});

describe('Settings: a rebind capture stops when the tab is hidden', () => {
  it('the next key goes to the screen, not into the keybind', () => {
    const backend = new LocalMetaBackend(catalog, memoryStorage());
    const tab = new SettingsTabView(backend);
    document.body.append(tab.element);
    tab.render(backend.getSnapshot());
    const before = { ...backend.getSnapshot().settings.keybinds };
    tab.element.querySelector<HTMLElement>('[data-kb-key]')!.click();
    expect(tab.isCapturing()).toBe(true);
    tab.setActive(false);
    expect(tab.isCapturing()).toBe(false);
    const ev = new KeyboardEvent('keydown', { code: 'KeyZ', key: 'z', bubbles: true, cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(backend.getSnapshot().settings.keybinds).toEqual(before);
    tab.setActive(true);
    tab.render(backend.getSnapshot());
    expect(tab.element.querySelector('.settings-keycap.is-listening')).toBeNull();
  });

  it('draws the selected row with the kit class, not an ARIA selection on a non-option', () => {
    const backend = new LocalMetaBackend(catalog, memoryStorage());
    const tab = new SettingsTabView(backend);
    document.body.append(tab.element);
    tab.render(backend.getSnapshot());
    expect(tab.element.querySelectorAll('.settings-row.is-selected')).toHaveLength(1);
    expect(tab.element.querySelectorAll('.settings-row[aria-selected]')).toHaveLength(0);
  });
});
