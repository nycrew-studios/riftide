import { formatKeyCode, KEYBIND_LABELS } from '../../meta/settingsStore';
import type { KeybindMap, MetaBackend, MetaSnapshot, UserSettings } from '../../meta/types';
import { el } from './diveParts';
import type { LedgerTabHost } from './ledgerTab';

export interface SettingsTabCallbacks {
  onTestAudio?: () => void;
}

type SettingsSection = 'keybinds' | 'audio' | 'graphics' | 'access';
const SECTIONS: ReadonlyArray<{ id: SettingsSection; label: string }> = [
  { id: 'keybinds', label: 'Keybinds' },
  { id: 'audio', label: 'Audio' },
  { id: 'graphics', label: 'Graphics & camera' },
  { id: 'access', label: 'Accessibility' },
];

/** One setting: a title, what it does (the ledger text), its current value, and the control. */
interface SettingRow {
  id: string;
  group?: string;
  title: string;
  help: string;
  value: string;
  dimmed?: boolean;
  control: () => HTMLElement;
}

/**
 * Settings (SPEC-0016 §3.2): Keybinds · Audio · Graphics & camera · Accessibility as sub-tabs, one row per setting, and a
 * ledger that says what the selected row does. Same controls and the same `updateSettings` / `resetSettings` calls as before.
 * While a key rebind is listening, the capture handler eats every key (so no hub key can fire) and `isCapturing()` is true.
 */
export class SettingsTabView {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private readonly cb: SettingsTabCallbacks;
  private readonly host: LedgerTabHost | null;
  private section: SettingsSection = 'keybinds';
  private selectedId = '';
  private listeningKey: keyof KeybindMap | null = null;
  private lastSig = '';
  private keyListener: ((ev: KeyboardEvent) => void) | null = null;
  private current: SettingRow[] = [];
  private ledgerEl: HTMLElement | null = null;

  constructor(backend: MetaBackend, cb: SettingsTabCallbacks = {}, host: LedgerTabHost | null = null) {
    this.backend = backend;
    this.cb = cb;
    this.host = host;
    this.element = el('div', 'meta-page meta-ledger-page meta-settings-page');
  }

  /** True while the next key press becomes a keybind. Hub keys must stay quiet. */
  isCapturing(): boolean {
    return this.listeningKey !== null;
  }

  /** The shell shows or hides the tab. A rebind capture must not outlive the tab: it would eat keys in the next screen. */
  setActive(on: boolean): void {
    if (on || !this.isCapturing()) return;
    this.stopListening();
    this.lastSig = '';
  }

  private startListening(key: keyof KeybindMap): void {
    this.stopListening();
    this.listeningKey = key;
    this.lastSig = '';
    this.render(this.backend.getSnapshot());
    this.keyListener = (ev: KeyboardEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.code === 'Escape') {
        this.stopListening();
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
        return;
      }
      const snap = this.backend.getSnapshot();
      this.backend.updateSettings({ keybinds: { ...snap.settings.keybinds, [key]: ev.code } });
      this.stopListening();
    };
    window.addEventListener('keydown', this.keyListener, { capture: true });
  }

  private stopListening(): void {
    if (this.keyListener) {
      window.removeEventListener('keydown', this.keyListener, { capture: true });
      this.keyListener = null;
    }
    this.listeningKey = null;
  }

  render(snap: MetaSnapshot): void {
    const sig = `${JSON.stringify(snap.settings)}|${this.listeningKey ?? ''}|${this.section}|${this.selectedId}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    const rows = this.rows(snap.settings);
    const picked = rows.find((r) => r.id === this.selectedId) ?? rows[0];
    this.selectedId = picked?.id ?? '';
    this.current = rows;

    // Keep the live slider under the pointer while updating both percentage readouts.
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && active.type === 'range' && this.element.contains(active) && picked) {
      const value = active.closest('.settings-row')?.querySelector('.rc-row__meta');
      const now = this.ledgerEl?.querySelector('dd');
      if (value) value.textContent = picked.value;
      if (now) now.textContent = picked.value;
      return;
    }

    const frame = el('div', 'rc-ll rc-ll--settings');
    this.ledgerEl = this.ledger(picked);
    frame.append(this.head(), this.list(rows, picked), this.ledgerEl, this.prompts());
    this.element.replaceChildren(frame);
  }

  /* ───────── view ───────── */

  private head(): HTMLElement {
    const head = el('header', 'rc-ll__head');
    const banner = el('div', 'rc-banner is-slam');
    banner.append(el('h1', 'rc-banner__title', 'Settings'), el('span', 'rc-banner__sub', 'Keys · sound · picture · access'));
    const shards = el('span', 'rc-banner__shards');
    shards.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) shards.append(el('i', 'rc-shard'));
    banner.append(shards);
    const tabs = el('div', 'rc-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Settings sections');
    for (const s of SECTIONS) {
      const on = s.id === this.section;
      const b = el('button', `rc-tab${on ? ' is-current' : ''}`, s.label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(on));
      b.dataset.tab = s.id;
      b.addEventListener('click', () => {
        this.stopListening();
        this.section = s.id;
        this.selectedId = '';
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      tabs.append(b);
    }
    head.append(banner, tabs);
    return head;
  }

  private list(rows: SettingRow[], picked: SettingRow | undefined): HTMLElement {
    const nav = el('nav', 'rc-ll__list');
    nav.setAttribute('aria-label', 'Settings');
    const ul = el('ul', 'rc-list rc-list--rail rc-ll__rows');
    let group: string | undefined;
    for (const r of rows) {
      if (r.group && r.group !== group) {
        group = r.group;
        ul.append(el('li', 'rc-ll__group-name settings-group', r.group));
      }
      const li = el('li');
      const row = el('div', `rc-row rc-row--ok settings-row${r.dimmed ? ' is-dimmed' : ''}`);
      // The row holds live controls, so it is not an ARIA option: the kit draws the selection from `.is-selected`.
      row.classList.toggle('is-selected', r === picked);
      row.dataset.rowId = r.id;
      const main = el('span', 'rc-row__main');
      main.append(el('span', 'rc-row__title', r.title), el('span', 'rc-row__meta', r.value));
      const aside = el('span', 'rc-row__aside');
      aside.append(r.control());
      row.append(main, aside);
      const select = (): void => this.select(r.id);
      row.addEventListener('focusin', select);
      row.addEventListener('pointerdown', select);
      li.append(row);
      ul.append(li);
    }
    nav.append(ul);
    return nav;
  }

  /** Select a row without rebuilding the list: a rebuild between pointerdown and click would swallow the click. */
  private select(id: string): void {
    if (this.selectedId === id) return;
    this.selectedId = id;
    this.lastSig = `${JSON.stringify(this.backend.getSnapshot().settings)}|${this.listeningKey ?? ''}|${this.section}|${id}`;
    this.element.querySelectorAll<HTMLElement>('.settings-row').forEach((r) => r.classList.toggle('is-selected', r.dataset.rowId === id));
    const next = this.ledger(this.current.find((r) => r.id === id));
    this.ledgerEl?.replaceWith(next);
    this.ledgerEl = next;
  }

  private ledger(row: SettingRow | undefined): HTMLElement {
    const art = el('article', 'rc-ledger rc-ll__ledger');
    art.setAttribute('aria-live', 'polite');
    const label = SECTIONS.find((s) => s.id === this.section)?.label ?? '';
    const head = el('div', 'rc-ledger__head');
    const titles = el('div');
    titles.append(el('div', 'rc-ledger__kicker', `Settings · ${label}`), el('h2', 'rc-ledger__title', row?.title ?? label));
    head.append(titles);
    const details = el('div', 'rc-ll__details');
    art.append(details);
    details.append(head);
    if (row) {
      details.append(el('p', 'rc-ledger__body', row.help), el('hr', 'rc-ledger__rule'));
      const dl = el('dl', 'rc-ledger__facts');
      dl.append(el('dt', undefined, 'Now'), el('dd', undefined, row.value));
      details.append(dl);
    }
    return art;
  }

  private prompts(): HTMLElement {
    const bar = el('footer', 'rc-prompts rc-ll__prompts');
    const right = el('div', 'rc-prompts__group rc-ll__actions');
    const reset = el('button', 'rc-prompt rc-prompt--coral');
    reset.type = 'button';
    reset.id = 'settings-reset-btn';
    reset.append(el('span', 'rc-key rc-key--wide', 'Reset'), document.createTextNode('All defaults'));
    reset.addEventListener('click', () => {
      this.stopListening();
      this.backend.resetSettings();
    });
    const back = el('button', 'rc-prompt');
    back.type = 'button';
    back.append(el('span', 'rc-key', 'Esc'), document.createTextNode('Back to Dive'));
    back.addEventListener('click', () => this.host?.back());
    right.append(reset, back);
    bar.append(el('div', 'rc-prompts__group'), right);
    return bar;
  }

  /* ───────── controls ───────── */

  private slider(value: number, onChange: (v: number) => void): HTMLInputElement {
    const input = el('input', 'settings-ctl settings-ctl--range');
    input.type = 'range';
    input.min = '0';
    input.max = '100';
    input.value = String(value);
    input.addEventListener('input', () => onChange(Number(input.value)));
    return input;
  }

  private toggle(label: string, checked: boolean, onChange: (v: boolean) => void): HTMLElement {
    const wrap = el('label', 'settings-toggle');
    const cb = el('input', 'settings-ctl settings-ctl--check');
    cb.type = 'checkbox';
    cb.checked = checked;
    cb.setAttribute('aria-label', label);
    cb.addEventListener('change', () => onChange(cb.checked));
    wrap.append(cb);
    return wrap;
  }

  private selectControl<T extends string>(label: string, value: T, options: Array<{ val: T; text: string }>, onChange: (v: T) => void, id?: string): HTMLSelectElement {
    const sel = el('select', 'settings-ctl settings-ctl--select');
    if (id) sel.id = id;
    sel.setAttribute('aria-label', label);
    for (const o of options) {
      const opt = el('option', undefined, o.text);
      opt.value = o.val;
      opt.selected = o.val === value;
      sel.append(opt);
    }
    sel.addEventListener('change', () => onChange(sel.value as T));
    return sel;
  }

  private rows(s: UserSettings): SettingRow[] {
    const up = (patch: Partial<UserSettings>): void => this.backend.updateSettings(patch);
    // Slider callbacks survive a drag. Merge the next change with the latest saved levels.
    const audio = (patch: Partial<UserSettings['audio']>) =>
      up({ audio: { ...this.backend.getSnapshot().settings.audio, ...patch } });
    switch (this.section) {
      case 'keybinds':
        return this.keybindRows(s, up);
      case 'audio':
        return [
          { id: 'master', title: 'Master volume', help: 'Adjust all game sounds, including footsteps and rift signals.', value: `${s.audio.masterVolume}%`, control: () => this.slider(s.audio.masterVolume, (v) => audio({ masterVolume: v })) },
          { id: 'sfx', title: 'Combat & UI SFX', help: 'Adjust combat, world and menu sounds. At 0%, rift signals are silent.', value: `${s.audio.sfxVolume}%`, control: () => this.slider(s.audio.sfxVolume, (v) => audio({ sfxVolume: v })) },
          { id: 'mute', title: 'Mute all audio', help: 'Silence everything. Your volume levels are kept.', value: s.audio.muted ? 'Muted' : 'On', control: () => this.toggle('Mute all audio', s.audio.muted, (v) => audio({ muted: v })) },
          { id: 'test', title: 'Test sound', help: 'Plays one confirm sound at the current levels.', value: 'Press to play', control: () => this.button('Test sound', () => this.cb.onTestAudio?.()) },
        ];
      case 'graphics':
        return [
          { id: 'theme', title: 'Art theme', help: 'The colour mood of the 3D world. Does not change gameplay.', value: s.graphics.theme === 'vaultbreakers' ? 'Vaultbreakers (warm torch)' : 'Chiaroscuro (cool slate)', control: () => this.selectControl('Art theme', s.graphics.theme, [{ val: 'chiaroscuro', text: 'Chiaroscuro' }, { val: 'vaultbreakers', text: 'Vaultbreakers' }], (v) => up({ graphics: { ...s.graphics, theme: v } })) },
          { id: 'camera', title: 'Camera preset', help: 'How steep the top-down camera is. A wider view shows more of the room.', value: s.graphics.cameraPreset, control: () => this.selectControl('Camera preset', s.graphics.cameraPreset, [{ val: 'tactical', text: 'Tactical 42°' }, { val: 'close', text: 'Close 38°' }, { val: 'wide', text: 'Wide 48°' }], (v) => up({ graphics: { ...s.graphics, cameraPreset: v } })) },
          { id: 'shadows', title: 'Shadow resolution', help: 'Sharper shadows cost more frame time on weak GPUs.', value: s.graphics.shadows, control: () => this.selectControl('Shadow resolution', s.graphics.shadows, [{ val: 'low', text: 'Low 512' }, { val: 'medium', text: 'Medium 1024' }, { val: 'high', text: 'High 2048' }], (v) => up({ graphics: { ...s.graphics, shadows: v } })) },
          { id: 'bloom', title: 'Selective bloom', help: 'A soft glow on bright effects.', value: s.graphics.bloom ? 'On' : 'Off', control: () => this.toggle('Bloom', s.graphics.bloom, (v) => up({ graphics: { ...s.graphics, bloom: v } })) },
        ];
      case 'access':
        return [
          { id: 'motion', title: 'Reduced UI motion', help: 'Cross-fades replace slides and shakes in menus.', value: s.accessibility.reducedMotion ? 'On' : 'Off', control: () => this.toggle('Reduced UI motion', s.accessibility.reducedMotion, (v) => up({ accessibility: { ...s.accessibility, reducedMotion: v } })) },
          { id: 'contrast', title: 'High-contrast HUD borders', help: 'Thicker, brighter borders on HUD panels.', value: s.accessibility.highContrastHud ? 'On' : 'Off', control: () => this.toggle('High-contrast HUD borders', s.accessibility.highContrastHud, (v) => up({ accessibility: { ...s.accessibility, highContrastHud: v } })) },
          { id: 'damage', title: 'Floating damage numbers', help: 'Numbers that rise from a hit.', value: s.accessibility.showDamageNumbers ? 'On' : 'Off', control: () => this.toggle('Floating damage numbers', s.accessibility.showDamageNumbers, (v) => up({ accessibility: { ...s.accessibility, showDamageNumbers: v } })) },
        ];
    }
  }

  private button(label: string, run: () => void): HTMLButtonElement {
    const b = el('button', 'rc-btn', label);
    b.type = 'button';
    b.addEventListener('click', run);
    return b;
  }

  private keybindRows(s: UserSettings, up: (patch: Partial<UserSettings>) => void): SettingRow[] {
    const isMoba = s.controlScheme === 'moba';
    const rows: SettingRow[] = [
      {
        id: 'scheme',
        title: 'Control scheme',
        help: 'MOBA Point & Click moves with the right mouse button and uses Q W E R. Classic WASD moves with the keyboard. Keys 1–4 always use belt items.',
        value: isMoba ? 'MOBA Point & Click' : 'Classic WASD',
        control: () => this.selectControl('Control scheme', s.controlScheme, [{ val: 'moba', text: 'MOBA Point & Click' }, { val: 'wasd', text: 'Classic WASD' }], (v) => up({ controlScheme: v === 'wasd' ? 'wasd' : 'moba' }), 'settings-control-scheme'),
      },
    ];
    const groups: Array<{ title: string; keys: Array<keyof KeybindMap>; dimmed?: boolean }> = [
      { title: 'Combat abilities and belt', keys: ['skillQ', 'skillW', 'skillE', 'skillR', 'tonic', 'dodge'] },
      { title: 'MOBA point & click keys', keys: ['attackMove', 'stopMove'], dimmed: !isMoba },
      { title: 'Classic WASD movement', keys: ['moveUp', 'moveDown', 'moveLeft', 'moveRight'], dimmed: isMoba },
      { title: 'Interaction and tactical HUD', keys: ['interact', 'reviveStranger', 'bag', 'camera', 'mute'] },
    ];
    const labels = new Map(KEYBIND_LABELS.map((x) => [x.key, x.label]));
    for (const grp of groups) {
      for (const k of grp.keys) {
        const label = labels.get(k);
        if (!label) continue;
        const waiting = this.listeningKey === k;
        rows.push({
          id: `key-${k}`,
          group: grp.title,
          title: label,
          help: waiting ? 'Press the key you want. Esc cancels.' : 'Select the key, then press the new one. Esc cancels the change.',
          value: waiting ? 'Press a key…' : formatKeyCode(s.keybinds[k]),
          dimmed: grp.dimmed,
          control: () => {
            const b = el('button', `rc-btn settings-keycap${waiting ? ' is-listening' : ''}`, waiting ? 'Press key…' : formatKeyCode(s.keybinds[k]));
            b.type = 'button';
            b.dataset.kbKey = k;
            b.addEventListener('click', () => this.startListening(k));
            return b;
          },
        });
      }
    }
    return rows;
  }
}
