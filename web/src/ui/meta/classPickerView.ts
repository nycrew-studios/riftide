import { playerClassToServer } from '../../meta/catalog';
import { resolveEquippedSkinId } from '../../meta/skinsCatalog';
import type { MetaBackend, MetaSnapshot } from '../../meta/types';
import { CLASS_META, type PlayerClassId } from '../../sim/types';
import { renderHeroCrestSvg } from '../icons';

export interface ClassPickerCallbacks {
  onClassPicked: (cid: PlayerClassId) => void;
  onOpenDebug?: () => void;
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

/**
 * First-step Class Selection screen (shown on entry before entering the Hub Dive tab,
 * mirroring combat-mmo's CharacterSelect / DelverChoice flow).
 */
export class ClassPickerView {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private readonly cb: ClassPickerCallbacks;
  private lastSig = '';

  constructor(backend: MetaBackend, cb: ClassPickerCallbacks) {
    this.backend = backend;
    this.cb = cb;
    this.element = el('div', 'class-picker-stage');
    this.element.id = 'class-picker-step';
  }

  render(snap: MetaSnapshot): void {
    const sig = `${snap.save.callsign}|${snap.save.classId}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const activeEl = document.activeElement as HTMLInputElement | null;
    const focusedId = activeEl?.id ?? '';

    this.element.innerHTML = '';

    const card = el('div', 'modal-card class-picker-card');
    card.append(
      el('div', 'eyebrow', 'STEP 1 · CHOOSE YOUR RAIDER'),
      el('h1', 'brand-title', 'RIFTIDE'),
      el(
        'p',
        'subtitle',
        'Select your class to enter the Guildhall. Only equipped weapons change your 3D rig; armor drives deterministic stats.'
      )
    );

    const callsignRow = el('div', 'cp-callsign-row');
    callsignRow.append(el('span', 'meta-lbl', 'CALLSIGN'));
    const nameInput = el('input', 'online-input cp-callsign-input');
    nameInput.id = 'cp-callsign-input';
    nameInput.type = 'text';
    nameInput.maxLength = 16;
    nameInput.value = snap.save.callsign;
    nameInput.placeholder = 'Enter callsign (3–16 chars)';
    nameInput.addEventListener('change', () => {
      this.backend.setCallsign(nameInput.value);
    });
    callsignRow.append(nameInput);
    card.append(callsignRow);

    const grid = el('div', 'class-grid cp-class-grid');
    (['player', 'z_archer', 'wizard'] as PlayerClassId[]).forEach((cid, idx) => {
      const meta = CLASS_META[cid];
      const srvId = playerClassToServer(cid);
      const isCurrent = snap.save.classId === srvId;
      const btn = el('button', `class-card${isCurrent ? ' selected-class' : ''}`);
      btn.type = 'button';
      btn.dataset.classId = cid;
      btn.style.setProperty('--cls-color', meta.colorHex);
      const skinId = resolveEquippedSkinId(srvId, snap.save.equippedSkins);
      btn.innerHTML = `
        <div class="class-card-top">
          <div class="class-card-crest">${renderHeroCrestSvg(srvId, skinId, 58)}</div>
          <div class="class-key">${idx + 1}</div>
        </div>
        <div class="class-name">${meta.title}</div>
        <div class="class-sub">${meta.subtitle}</div>
        <div class="class-weapon">${meta.weaponLabel} · RMB ${meta.heavyLabel}</div>
        <div class="class-skills"><span>Q</span> ${meta.skills.q} · <span>E</span> ${meta.skills.e} · <span>R</span> ${meta.skills.r}</div>
        <div class="cp-enter-hint">Enter Guildhall as ${meta.title} →</div>
      `;
      btn.addEventListener('click', () => {
        if (nameInput.value.trim() && nameInput.value.trim() !== snap.save.callsign) {
          this.backend.setCallsign(nameInput.value);
        }
        this.backend.setClass(srvId);
        this.cb.onClassPicked(cid);
      });
      grid.append(btn);
    });
    card.append(grid);

    const foot = el('div', 'cp-footer');
    foot.append(el('span', 'online-dim', 'Keys 1 / 2 / 3 pick a class · You can switch classes later in Class & Skills'));
    if (this.cb.onOpenDebug) {
      const dbgBtn = el('button', 'pill-btn', 'Debug Quick-Dive (F3)');
      dbgBtn.type = 'button';
      dbgBtn.id = 'cp-debug-btn';
      dbgBtn.addEventListener('click', () => this.cb.onOpenDebug?.());
      foot.append(dbgBtn);
    }
    card.append(foot);

    this.element.append(card);

    if (focusedId) {
      const restored = this.element.querySelector(`#${focusedId}`) as HTMLInputElement | null;
      restored?.focus();
    }
  }
}
