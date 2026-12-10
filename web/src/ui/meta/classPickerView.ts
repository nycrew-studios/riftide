import { playerClassToServer } from '../../meta/catalog';
import { resolveEquippedSkinId } from '../../meta/skinsCatalog';
import type { MetaBackend, MetaSnapshot, ServerClassId } from '../../meta/types';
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
  private readonly nameInput: HTMLInputElement;
  private readonly classBtns: Array<{
    srvId: ServerClassId;
    btn: HTMLButtonElement;
    crestEl: HTMLElement | null;
    lastSkinId: string;
  }> = [];

  constructor(backend: MetaBackend, cb: ClassPickerCallbacks) {
    this.backend = backend;
    this.cb = cb;
    const initSnap = this.backend.getSnapshot();
    this.element = el('div', 'class-picker-stage');
    this.element.id = 'class-picker-step';

    const card = el('div', 'modal-card class-picker-card');
    card.append(
      el('div', 'eyebrow', '1 CLASS = 1 HERO · SHARED VAULT & SANCTUARY'),
      el('h1', 'brand-title', 'RIFTIDE'),
      el(
        'p',
        'subtitle',
        'Pick your active Hero Class to enter the Sanctuary. Weapons swap your 3D rig & fixed MOBA kit; Shared Vault & Gold travel across all 3 Heroes.'
      )
    );

    const callsignRow = el('div', 'cp-callsign-row');
    callsignRow.append(el('span', 'meta-lbl', 'CALLSIGN'));
    this.nameInput = el('input', 'online-input cp-callsign-input');
    this.nameInput.id = 'cp-callsign-input';
    this.nameInput.type = 'text';
    this.nameInput.maxLength = 16;
    this.nameInput.placeholder = 'Enter callsign (3–16 chars)';
    this.nameInput.addEventListener('change', () => {
      this.backend.setCallsign(this.nameInput.value);
    });
    callsignRow.append(this.nameInput);
    card.append(callsignRow);

    const grid = el('div', 'class-grid cp-class-grid');
    (['player', 'z_archer', 'wizard'] as PlayerClassId[]).forEach((cid, idx) => {
      const meta = CLASS_META[cid];
      const srvId = playerClassToServer(cid);
      const btn = el('button', 'class-card');
      btn.type = 'button';
      btn.dataset.classId = cid;
      btn.style.setProperty('--cls-color', meta.colorHex);
      const skinId = resolveEquippedSkinId(srvId, initSnap.save.equippedSkins);
      btn.innerHTML = `
        <div class="class-card-top">
          <div class="class-card-crest">${renderHeroCrestSvg(srvId, skinId, 58)}</div>
          <div class="class-key">${idx + 1}</div>
        </div>
        <div class="class-name">${meta.title}</div>
        <div class="class-sub">${meta.subtitle}</div>
        <div class="class-weapon">${meta.weaponLabel} · RMB ${meta.heavyLabel}</div>
        <div class="class-skills"><span>Q</span> ${meta.skills.q} · <span>E</span> ${meta.skills.e} · <span>R</span> ${meta.skills.r}</div>
        <div class="cp-enter-hint">Enter Sanctuary as ${meta.title} (Charter Kit 0g) →</div>
      `;
      btn.addEventListener('click', () => {
        const curCallsign = this.backend.getSnapshot().save.callsign;
        if (this.nameInput.value.trim() && this.nameInput.value.trim() !== curCallsign) {
          this.backend.setCallsign(this.nameInput.value);
        }
        this.backend.switchHeroClass(srvId);
        this.cb.onClassPicked(cid);
      });
      this.classBtns.push({
        srvId,
        btn,
        crestEl: btn.querySelector('.class-card-crest'),
        lastSkinId: skinId,
      });
      grid.append(btn);
    });
    card.append(grid);

    const foot = el('div', 'cp-footer');
    foot.append(el('span', 'online-dim', 'Keys 1 / 2 / 3 pick a Hero · 1-Click Hero Switcher waits inside the Sanctuary'));
    if (this.cb.onOpenDebug) {
      const dbgBtn = el('button', 'pill-btn', 'Debug Quick-Dive (F3)');
      dbgBtn.type = 'button';
      dbgBtn.id = 'cp-debug-btn';
      dbgBtn.addEventListener('click', () => this.cb.onOpenDebug?.());
      foot.append(dbgBtn);
    }
    card.append(foot);

    this.element.append(card);
  }

  render(snap: MetaSnapshot): void {
    if (document.activeElement !== this.nameInput && this.nameInput.value !== snap.save.callsign) {
      this.nameInput.value = snap.save.callsign;
    }
    for (const entry of this.classBtns) {
      entry.btn.classList.toggle('selected-class', entry.srvId === snap.save.classId);
      const nextSkinId = resolveEquippedSkinId(entry.srvId, snap.save.equippedSkins);
      if (entry.crestEl && nextSkinId !== entry.lastSkinId) {
        entry.lastSkinId = nextSkinId;
        entry.crestEl.innerHTML = renderHeroCrestSvg(entry.srvId, nextSkinId, 58);
      }
    }
  }
}
