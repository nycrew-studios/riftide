// @vitest-environment happy-dom
// SPEC-0016 §3.3: Enter on a focused picker tile, tab or prompt button belongs to that control.
// Enter with a row selected and focus on the body (or on a row) confirms the row.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListLedgerView, type ListLedgerCallbacks, type ListLedgerOptions } from '../src/ui/riftcut/listLedgerView';
import type { ListLedgerModel, ListRowSpec, SkinCellSpec } from '../src/ui/riftcut/listLedgerModel';

const cell: SkinCellSpec<string> = {
  id: 'skin-a',
  name: 'Ember',
  label: 'Ember, owned, not equipped',
  how: 'Owned',
  howKind: 'owned',
  owned: true,
  equipped: false,
  tile: { portrait: 'sword' },
  action: 'equip:skin-a',
};

const row: ListRowSpec<string> = {
  id: 'r1',
  state: 'ok',
  title: 'Row one',
  meta: 'meta',
  tile: { art: 'crate' },
  verb: { label: 'Do it', action: 'do:r1' },
  ledger: { stamp: { art: 'crate' }, kicker: 'k', title: 'Row one', facts: [] },
  aux: { eyebrow: 'Skins', cells: [cell] },
};

const model: ListLedgerModel<string> = {
  screen: 'test',
  banner: { title: 'Test' },
  tabs: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ],
  listLabel: 'Rows',
  rows: [row],
  backLabel: 'Back',
};

function mount(options: ListLedgerOptions = {}) {
  const cb = {
    onVerb: vi.fn((_row: ListRowSpec<string>, _action: string | undefined) => ({ ok: true })),
    onAux: vi.fn((_cell: SkinCellSpec<string>) => ({ ok: true })),
    onTab: vi.fn(),
    onBack: vi.fn(),
  } satisfies ListLedgerCallbacks<string>;
  const view = new ListLedgerView<string>(cb, options);
  document.body.append(view.element);
  view.setModel(model);
  view.attachKeys(window);
  return { view, cb };
}

function press(target: Element, key: string): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(ev);
  return ev;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('ListLedgerView Enter routing (SPEC-0016 §3.3)', () => {
  it('Enter on a focused picker tile does not confirm the row and keeps the default (the tile click)', () => {
    const { view, cb } = mount();
    const tile = view.element.querySelector<HTMLElement>('.rc-ll__skintile')!;
    tile.focus();
    const ev = press(tile, 'Enter');
    expect(cb.onVerb).not.toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(false);
    tile.click(); // the browser turns Enter on a button into this click
    expect(cb.onAux).toHaveBeenCalledTimes(1);
    expect(cb.onAux.mock.calls[0][0].id).toBe('skin-a');
    expect(cb.onVerb).not.toHaveBeenCalled();
  });

  it('Enter on a tab button or a prompt button is left to that button', () => {
    const { view, cb } = mount();
    const tab = view.element.querySelector<HTMLElement>('.rc-tab')!;
    const prompt = view.element.querySelector<HTMLElement>('.rc-prompt[data-key="Esc"]')!;
    for (const el of [tab, prompt]) {
      const ev = press(el, 'Enter');
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(cb.onVerb).not.toHaveBeenCalled();
  });

  it('Enter with focus on the body confirms the selected row', () => {
    const { cb } = mount();
    const ev = press(document.body, 'Enter');
    expect(ev.defaultPrevented).toBe(true);
    expect(cb.onVerb).toHaveBeenCalledTimes(1);
    expect(cb.onVerb.mock.calls[0][0].id).toBe('r1');
    expect(cb.onAux).not.toHaveBeenCalled();
  });

  it('Enter with focus on a list row confirms the row', () => {
    const { view, cb } = mount();
    const rowBtn = view.element.querySelector<HTMLElement>('.rc-row')!;
    rowBtn.focus();
    const ev = press(rowBtn, 'Enter');
    expect(ev.defaultPrevented).toBe(true);
    expect(cb.onVerb).toHaveBeenCalledTimes(1);
  });

  it('Esc still goes back when a picker tile has focus', () => {
    const { view, cb } = mount();
    const tile = view.element.querySelector<HTMLElement>('.rc-ll__skintile')!;
    tile.focus();
    press(tile, 'Escape');
    expect(cb.onBack).toHaveBeenCalledTimes(1);
  });

  it('a label-only aside applies its tone to the label ("Earn in game" is muted); an aside with text keeps the label neutral', () => {
    const { view } = mount();
    view.setModel({
      ...model,
      rows: [
        { ...row, id: 'm', aside: { label: 'Earn in game', tone: 'muted' } },
        { ...row, id: 't', aside: { text: '3 / 20', tone: 'gold', label: 'Mastery' } },
      ],
    });
    const asides = view.element.querySelectorAll('.rc-row__aside');
    expect(asides[0].querySelector('.rc-label')?.classList.contains('rc-ll__tone-muted')).toBe(true);
    expect(asides[1].querySelector('.rc-ll__aside-num')?.classList.contains('rc-ll__tone-gold')).toBe(true);
    expect(asides[1].querySelector('.rc-label')?.className).toBe('rc-label');
  });
});

describe('ListLedgerView keys behind a hub modal (SPEC-0016 AC-3)', () => {
  it('ignores Q / E / Enter / Esc while isBlocked() is true, and works again when it is false', () => {
    let blocked = true;
    const { cb } = mount({ isBlocked: () => blocked });
    for (const key of ['Enter', 'Escape', 'q', 'e']) {
      const ev = press(document.body, key);
      expect(ev.defaultPrevented, key).toBe(false);
    }
    expect(cb.onVerb).not.toHaveBeenCalled();
    expect(cb.onBack).not.toHaveBeenCalled();
    blocked = false;
    expect(press(document.body, 'Enter').defaultPrevented).toBe(true);
    expect(cb.onVerb).toHaveBeenCalledTimes(1);
    press(document.body, 'Escape');
    expect(cb.onBack).toHaveBeenCalledTimes(1);
  });
});

describe('ListLedgerView footer extra (Dive · Contracts)', () => {
  it('keeps the host prompts after Esc through every redraw, and removes them on null', () => {
    const { view } = mount();
    const extra = document.createElement('div');
    extra.className = 'host-foot';
    extra.innerHTML = '<button id="dive-quick-btn" class="rc-btn rc-btn--primary">Dive</button>';
    view.setFooterExtra(extra);
    view.setModel(model);
    view.setModel({ ...model, rows: [{ ...row, id: 'r2' }] });
    const actions = view.element.querySelector('.rc-ll__actions')!;
    expect(actions.lastElementChild).toBe(extra);
    expect(actions.querySelector('.rc-prompt[data-key="Esc"]')).not.toBeNull();
    view.setFooterExtra(null);
    view.setModel(model);
    expect(view.element.querySelector('.host-foot')).toBeNull();
  });
});
