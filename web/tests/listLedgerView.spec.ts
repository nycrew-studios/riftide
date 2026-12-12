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

describe('ListLedgerView number fields keep what the player types (Market price and quantity)', () => {
  const MIN = 10;
  const MAX = 500;
  /** A host like the Market tab: it keeps the typed number, clamps it for the model, and calls setModel on every input. */
  function mountForm() {
    const typed: { price?: number } = {};
    const clampPrice = (n: number): number => Math.max(MIN, Math.min(MAX, Math.floor(n)));
    const sell: ListRowSpec<string> = { ...row, id: 's1', aux: undefined };
    const build = (): ListLedgerModel<string> => ({
      ...model,
      rows: [{ ...sell, inputs: [{ id: 'price', label: 'Unit price', value: clampPrice(typed.price ?? 25), min: MIN, max: MAX }] }],
    });
    const seen: Array<number | null> = [];
    const view: ListLedgerView<string> = new ListLedgerView<string>({
      onVerb: () => ({ ok: true }),
      onInput: (_row, _id, value) => {
        seen.push(value);
        if (value === null) delete typed.price;
        else typed.price = value;
        view.setModel(build());
      },
    });
    document.body.append(view.element);
    view.setModel(build());
    const field = (): HTMLInputElement => view.element.querySelector<HTMLInputElement>('input[data-input="price"]')!;
    return { view, field, seen, build };
  }
  const type = (el: HTMLInputElement, text: string): void => {
    el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };

  it('typing 12 then 120 keeps the same element, focus and text, even though 12 is clamped to the 10 g minimum', () => {
    const { field, seen } = mountForm();
    const input = field();
    input.focus();
    expect(input.value).toBe('25');
    type(input, '12');
    expect(field()).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('12');
    type(input, '120');
    expect(field()).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('120');
    expect(seen).toEqual([12, 120]);
  });

  it('clearing the field leaves it empty (not 0) and reports null; blur puts the model value back', () => {
    const { field, seen } = mountForm();
    const input = field();
    input.focus();
    type(input, '40');
    type(input, '');
    expect(field()).toBe(input);
    expect(input.value).toBe('');
    expect(seen).toEqual([40, null]);
    input.blur();
    expect(input.value).toBe('25');
  });

  it('a value outside the range shows the clamped number on blur, and an unfocused field follows the model', () => {
    const { view, field, build } = mountForm();
    const input = field();
    input.focus();
    type(input, '9000');
    expect(input.value).toBe('9000');
    input.blur();
    expect(input.value).toBe('500');
    expect(input.min).toBe('10');
    expect(input.max).toBe('500');
    const next = build();
    next.rows[0].inputs![0].value = 77;
    view.setModel(next);
    expect(field()).toBe(input);
    expect(field().value).toBe('77');
  });

  it('another row gets its own fields', () => {
    const { view, field } = mountForm();
    const first = field();
    view.setModel({ ...model, rows: [{ ...row, id: 'other', aux: undefined, inputs: [{ id: 'price', label: 'Unit price', value: 30, min: MIN, max: MAX }] }] });
    expect(field()).not.toBe(first);
    expect(field().value).toBe('30');
  });
});

describe('ListLedgerView search field (Market Browse)', () => {
  it('draws one persistent field, reports typing, keeps focus across redraws and ignores list keys while typing', () => {
    const onSearch = vi.fn();
    const onVerb = vi.fn(() => ({ ok: true }));
    let text = '';
    const build = (): ListLedgerModel<string> => ({ ...model, search: { value: text, placeholder: 'Search', label: 'Search listings' } });
    const view: ListLedgerView<string> = new ListLedgerView<string>({
      onVerb,
      onSearch: (t) => {
        text = t;
        onSearch(t);
        view.setModel(build());
      },
    });
    document.body.append(view.element);
    view.attachKeys(window);
    view.setModel(build());
    const input = view.element.querySelector<HTMLInputElement>('#test-search-input')!;
    expect(input).not.toBeNull();
    input.focus();
    input.value = 'sw';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.value = 'swo';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(view.element.querySelector('#test-search-input')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(onSearch.mock.calls.map((c) => c[0])).toEqual(['sw', 'swo']);
    // Enter, Q and E typed into the field belong to the field
    for (const key of ['Enter', 'q', 'e']) press(input, key);
    expect(onVerb).not.toHaveBeenCalled();
    // Esc clears the text first, and the event stops there (the hub would close the screen otherwise)
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    const reach = vi.fn();
    window.addEventListener('keydown', reach);
    input.dispatchEvent(esc);
    window.removeEventListener('keydown', reach);
    expect(input.value).toBe('');
    expect(onSearch).toHaveBeenLastCalledWith('');
    expect(reach).not.toHaveBeenCalled();
    // no search in the model: the field leaves the head
    view.setModel(model);
    expect(view.element.querySelector('.rc-ll__search')).toBeNull();
  });
});
