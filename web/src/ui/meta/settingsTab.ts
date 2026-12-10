import { formatKeyCode, KEYBIND_LABELS } from '../../meta/settingsStore';
import type { KeybindMap, MetaBackend, MetaSnapshot } from '../../meta/types';

export interface SettingsTabCallbacks {
  onTestAudio?: () => void;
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

export class SettingsTabView {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private readonly cb: SettingsTabCallbacks;
  private listeningKey: keyof KeybindMap | null = null;
  private lastSig = '';
  private keyListener: ((ev: KeyboardEvent) => void) | null = null;

  constructor(backend: MetaBackend, cb: SettingsTabCallbacks = {}) {
    this.backend = backend;
    this.cb = cb;
    this.element = el('div', 'meta-page meta-settings-page');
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
      this.backend.updateSettings({
        keybinds: { ...snap.settings.keybinds, [key]: ev.code },
      });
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
    const sig = `${JSON.stringify(snap.settings)}|${this.listeningKey ?? ''}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    this.element.innerHTML = '';

    const s = snap.settings;
    const grid = el('div', 'settings-grid');

    // 1. Keybinds Card
    const kbCard = el('div', 'meta-card');
    const kbHead = el('div', 'meta-card-head-row');
    kbHead.append(el('span', 'meta-card-head', 'KEYBINDS'));
    const resetBtn = el('button', 'pill-btn danger-btn', 'Reset All Defaults');
    resetBtn.type = 'button';
    resetBtn.id = 'settings-reset-btn';
    resetBtn.addEventListener('click', () => {
      this.stopListening();
      this.backend.resetSettings();
    });
    kbHead.append(resetBtn);
    kbCard.append(
      kbHead,
      el('div', 'meta-card-sub', 'Choose League-style Point & Click (RMB + QWER) or Classic WASD. Keys 1–5 always trigger consumables.')
    );

    // Control scheme selector (MOBA Point & Click vs Classic WASD)
    const schemeRow = el('div', 'settings-row');
    schemeRow.append(el('span', '', 'Control Scheme'));
    const schemeSel = document.createElement('select');
    schemeSel.className = 'meta-select';
    schemeSel.id = 'settings-control-scheme';
    for (const o of [
      { val: 'moba', text: 'MOBA Point & Click (RMB Move · LMB Attack · QWER)' },
      { val: 'wasd', text: 'Classic WASD (WASD Move · LMB/RMB · QER)' },
    ]) {
      const opt = document.createElement('option');
      opt.value = o.val;
      opt.textContent = o.text;
      if (o.val === s.controlScheme) opt.selected = true;
      schemeSel.append(opt);
    }
    schemeSel.addEventListener('change', () => {
      const next = schemeSel.value === 'wasd' ? 'wasd' : 'moba';
      this.backend.updateSettings({ controlScheme: next });
    });
    schemeRow.append(schemeSel);
    kbCard.append(schemeRow);

    const kbList = el('div', 'settings-kb-list');
    const isMoba = s.controlScheme === 'moba';
    const groups: Array<{ title: string; keys: Array<keyof KeybindMap>; dimmed?: boolean }> = [
      { title: 'Combat Abilities & Consumables (1–5)', keys: ['skillQ', 'skillW', 'skillE', 'skillR', 'tonic', 'dodge'] },
      { title: 'MOBA Point & Click Keys', keys: ['attackMove', 'stopMove'], dimmed: !isMoba },
      { title: 'Classic WASD Movement Keys', keys: ['moveUp', 'moveDown', 'moveLeft', 'moveRight'], dimmed: isMoba },
      { title: 'Interaction & Tactical HUD', keys: ['interact', 'bag', 'fog', 'camera', 'mute'] },
    ];
    const labelMap = new Map(KEYBIND_LABELS.map((x) => [x.key, x.label]));

    for (const grp of groups) {
      kbList.append(el('div', 'settings-group-lbl', grp.title));
      for (const k of grp.keys) {
        const label = labelMap.get(k);
        if (!label) continue;
        const row = el('div', `settings-row${grp.dimmed ? ' dimmed' : ''}`);
        row.append(el('span', '', label));
        const isWaiting = this.listeningKey === k;
        const btn = el(
          'button',
          `pill-btn kb-cap${isWaiting ? ' active' : ''}`,
          isWaiting ? 'Press Key…' : formatKeyCode(s.keybinds[k])
        );
        btn.type = 'button';
        btn.dataset.kbKey = k;
        btn.addEventListener('click', () => this.startListening(k));
        row.append(btn);
        kbList.append(row);
      }
    }
    kbCard.append(kbList);

    // 2. Audio + Graphics + Accessibility Column
    const rightCol = el('div', 'settings-right-col');

    // Audio Card
    const audCard = el('div', 'meta-card');
    audCard.append(el('div', 'meta-card-head', 'AUDIO'));

    const addSlider = (
      parent: HTMLElement,
      label: string,
      value: number,
      onChange: (v: number) => void
    ) => {
      const row = el('div', 'settings-slider-row');
      const valLbl = el('strong', '', `${value}%`);
      const top = el('div', 'settings-row');
      top.append(el('span', '', label), valLbl);
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0';
      input.max = '100';
      input.value = String(value);
      input.addEventListener('input', () => {
        const v = Number(input.value);
        valLbl.textContent = `${v}%`;
        onChange(v);
      });
      row.append(top, input);
      parent.append(row);
    };

    addSlider(audCard, 'Master Volume', s.audio.masterVolume, (v) =>
      this.backend.updateSettings({ audio: { ...s.audio, masterVolume: v } })
    );
    addSlider(audCard, 'Combat & UI SFX', s.audio.sfxVolume, (v) =>
      this.backend.updateSettings({ audio: { ...s.audio, sfxVolume: v } })
    );

    const audBtns = el('div', 'settings-row');
    const muteLbl = el('label', 'dive-toggle-row');
    const muteCb = document.createElement('input');
    muteCb.type = 'checkbox';
    muteCb.checked = s.audio.muted;
    muteCb.addEventListener('change', () =>
      this.backend.updateSettings({ audio: { ...s.audio, muted: muteCb.checked } })
    );
    muteLbl.append(muteCb, el('span', '', 'Mute All Audio'));
    const testBtn = el('button', 'pill-btn', 'Test Sound');
    testBtn.type = 'button';
    testBtn.addEventListener('click', () => this.cb.onTestAudio?.());
    audBtns.append(muteLbl, testBtn);
    audCard.append(audBtns);

    // Graphics & Camera Card
    const gfxCard = el('div', 'meta-card');
    gfxCard.append(el('div', 'meta-card-head', 'GRAPHICS & CAMERA'));

    const addSelectRow = <T extends string>(
      parent: HTMLElement,
      label: string,
      value: T,
      options: Array<{ val: T; text: string }>,
      onChange: (v: T) => void
    ) => {
      const row = el('div', 'settings-row');
      row.append(el('span', '', label));
      const sel = el('select', 'online-select');
      for (const o of options) {
        const opt = document.createElement('option');
        opt.value = o.val;
        opt.textContent = o.text;
        if (o.val === value) opt.selected = true;
        sel.append(opt);
      }
      sel.addEventListener('change', () => onChange(sel.value as T));
      row.append(sel);
      parent.append(row);
    };

    addSelectRow(
      gfxCard,
      'Art Theme',
      s.graphics.theme,
      [
        { val: 'chiaroscuro', text: 'Chiaroscuro (Cool Slate)' },
        { val: 'vaultbreakers', text: 'Vaultbreakers (Warm Torch)' },
      ],
      (v) => this.backend.updateSettings({ graphics: { ...s.graphics, theme: v } })
    );
    addSelectRow(
      gfxCard,
      'Camera Preset',
      s.graphics.cameraPreset,
      [
        { val: 'tactical', text: 'Tactical 42° (Default)' },
        { val: 'close', text: 'Close Action 38°' },
        { val: 'wide', text: 'Wide Scout 48°' },
      ],
      (v) => this.backend.updateSettings({ graphics: { ...s.graphics, cameraPreset: v } })
    );
    addSelectRow(
      gfxCard,
      'Shadow Resolution',
      s.graphics.shadows,
      [
        { val: 'low', text: 'Low (512)' },
        { val: 'medium', text: 'Medium (1024)' },
        { val: 'high', text: 'High (2048)' },
      ],
      (v) => this.backend.updateSettings({ graphics: { ...s.graphics, shadows: v } })
    );

    const addToggle = (
      parent: HTMLElement,
      label: string,
      checked: boolean,
      onChange: (v: boolean) => void
    ) => {
      const lbl = el('label', 'dive-toggle-row');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = checked;
      cb.addEventListener('change', () => onChange(cb.checked));
      lbl.append(cb, el('span', '', label));
      parent.append(lbl);
    };

    addToggle(gfxCard, 'Dynamic Fog of War / LOS Shroud', s.graphics.fogOfWar, (v) =>
      this.backend.updateSettings({ graphics: { ...s.graphics, fogOfWar: v } })
    );
    addToggle(gfxCard, 'HDR Selective Bloom Post-FX', s.graphics.bloom, (v) =>
      this.backend.updateSettings({ graphics: { ...s.graphics, bloom: v } })
    );

    // Accessibility Card
    const accCard = el('div', 'meta-card');
    accCard.append(el('div', 'meta-card-head', 'ACCESSIBILITY'));
    addToggle(accCard, 'Reduced UI Motion', s.accessibility.reducedMotion, (v) =>
      this.backend.updateSettings({ accessibility: { ...s.accessibility, reducedMotion: v } })
    );
    addToggle(accCard, 'High-Contrast HUD Borders', s.accessibility.highContrastHud, (v) =>
      this.backend.updateSettings({ accessibility: { ...s.accessibility, highContrastHud: v } })
    );
    addToggle(accCard, 'Show Floating Damage Numbers', s.accessibility.showDamageNumbers, (v) =>
      this.backend.updateSettings({ accessibility: { ...s.accessibility, showDamageNumbers: v } })
    );

    rightCol.append(audCard, gfxCard, accCard);
    grid.append(kbCard, rightCol);
    this.element.append(grid);
  }
}
