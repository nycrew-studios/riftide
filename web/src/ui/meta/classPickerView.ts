import { playerClassToServer } from '../../meta/catalog';
import { resolveEquippedSkinId } from '../../meta/skinsCatalog';
import type { MetaBackend, MetaSnapshot, ServerClassId } from '../../meta/types';
import type { SupabaseAuthController } from '../../sim/supabaseAuth';
import { CLASS_META, skillTooltip, type PlayerClassId } from '../../sim/types';
import { heroSplashUrl, skillArtImg, slotSkillArtId, UI_ART, type SkillSlot } from '../art';
import { renderHeroCrestSvg } from '../icons';

/** Corner medallion that keeps the equipped cosmetic skin visible on top of the splash art. */
const CREST_PX = 40;

export interface ClassPickerCallbacks {
  auth?: SupabaseAuthController;
  isSupabaseMode?: () => boolean;
  onClassPicked: (cid: PlayerClassId) => void;
  onOpenAuthModal?: () => void;
  onGuestPlay?: () => Promise<void>;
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
  private readonly authStrip: HTMLElement;
  private lastAuthSig = '';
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
    const emblem = el('img', 'cp-emblem');
    emblem.src = UI_ART.emblem;
    emblem.alt = '';
    emblem.draggable = false;
    card.append(
      emblem,
      el('div', 'eyebrow', '1 CLASS = 1 HERO · CHOOSE YOUR CHAMPION'),
      el('h1', 'brand-title', 'RIFTIDE'),
      el(
        'p',
        'subtitle',
        'Pick a Hero to enter the Sanctuary. Hover over a skill to see what it does. All three Heroes share your Vault and Gold.'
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

    this.authStrip = el('div', 'cp-auth-strip hidden');
    this.authStrip.id = 'cp-auth-strip';
    card.append(this.authStrip);

    const ROLE_TAGS: Record<PlayerClassId, string> = {
      player: 'FRONTLINE',
      z_archer: 'MARKSMAN',
      wizard: 'AREA SUPPORT',
    };
    const grid = el('div', 'class-grid cp-class-grid');
    (['player', 'z_archer', 'wizard'] as PlayerClassId[]).forEach((cid, idx) => {
      const meta = CLASS_META[cid];
      const srvId = playerClassToServer(cid);
      const btn = el('button', 'class-card');
      btn.type = 'button';
      btn.dataset.classId = cid;
      btn.title = meta.blurb;
      btn.style.setProperty('--cls-color', meta.colorHex);
      const skinId = resolveEquippedSkinId(srvId, initSnap.save.equippedSkins);
      const skillChip = (slot: SkillSlot, label: string) =>
        `<span class="cp-sk-chip" title="${skillTooltip(cid, slot)}">${skillArtImg(slotSkillArtId(cid, slot), 30)}<b>${slot.toUpperCase()}</b><span class="cp-sk-name">${label}</span></span>`;
      btn.innerHTML = `
        <img class="class-card-art" src="${heroSplashUrl(srvId)}" alt="" draggable="false" />
        <div class="class-card-shade"></div>
        <div class="class-card-top">
          <div class="class-card-crest" title="Equipped skin crest">${renderHeroCrestSvg(srvId, skinId, CREST_PX)}</div>
          <div class="class-key">${idx + 1}</div>
        </div>
        <div class="class-card-body">
          <div class="class-role-tag">${ROLE_TAGS[cid]}</div>
          <div class="class-name">${meta.title}</div>
          <div class="class-sub">${meta.subtitle}</div>
          <div class="class-skills-chips">
            ${skillChip('q', meta.skills.q)}
            ${skillChip('w', meta.heavyLabel)}
            ${skillChip('e', meta.skills.e)}
            ${skillChip('r', meta.skills.r)}
          </div>
          <div class="cp-enter-hint">Play as ${meta.title} →</div>
        </div>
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

  private syncCallsignFromInput(): void {
    const typed = this.nameInput.value.trim();
    if (typed && typed !== this.backend.getSnapshot().save.callsign) {
      this.backend.setCallsign(typed);
    }
  }

  private renderAuthStrip(snap: MetaSnapshot): void {
    const supabaseOn = Boolean(this.cb.isSupabaseMode?.());
    if (!supabaseOn) {
      this.authStrip.classList.add('hidden');
      return;
    }
    this.authStrip.classList.remove('hidden');
    const session = this.cb.auth?.getSession() ?? null;
    const sig = JSON.stringify({
      uid: session?.user.id ?? null,
      email: session?.user.email ?? null,
      anon: session?.user.isAnonymous ?? null,
      vr: snap.save.verifiedRaider,
      sb: supabaseOn,
    });
    if (sig === this.lastAuthSig) return;
    this.lastAuthSig = sig;
    this.authStrip.innerHTML = '';

    if (!session) {
      this.authStrip.append(el('span', 'cp-auth-text', 'Online Account: Play as 1-Click Guest or sign in with Email'));
      const actions = el('div', 'cp-auth-actions');
      const signInBtn = el('button', 'pill-btn active', 'Sign In');
      signInBtn.type = 'button';
      signInBtn.id = 'cp-signin-btn';
      signInBtn.addEventListener('click', () => {
        this.syncCallsignFromInput();
        this.cb.onOpenAuthModal?.();
      });
      actions.append(signInBtn);
      if (this.cb.auth?.getProviderSettings().anonymous !== false && this.cb.onGuestPlay) {
        const guestBtn = el('button', 'pill-btn', '1-Click Guest');
        guestBtn.type = 'button';
        guestBtn.id = 'cp-guest-btn';
        guestBtn.addEventListener('click', () => {
          this.syncCallsignFromInput();
          void this.cb.onGuestPlay?.();
        });
        actions.append(guestBtn);
      }
      this.authStrip.append(actions);
      return;
    }

    const label = session.user.isAnonymous
      ? `✓ Signed in as Guest Raider · ${session.user.id.slice(0, 8)}`
      : `✓ Signed in as ${session.user.email || session.user.provider}`;
    this.authStrip.append(el('span', 'cp-auth-text ok', label));
    const manageBtn = el('button', 'pill-btn', 'Manage Account');
    manageBtn.type = 'button';
    manageBtn.id = 'cp-signin-btn';
    manageBtn.addEventListener('click', () => {
      this.syncCallsignFromInput();
      this.cb.onOpenAuthModal?.();
    });
    this.authStrip.append(manageBtn);
  }

  render(snap: MetaSnapshot): void {
    if (document.activeElement !== this.nameInput && this.nameInput.value !== snap.save.callsign) {
      this.nameInput.value = snap.save.callsign;
    }
    this.renderAuthStrip(snap);
    for (const entry of this.classBtns) {
      entry.btn.classList.toggle('selected-class', entry.srvId === snap.save.classId);
      const nextSkinId = resolveEquippedSkinId(entry.srvId, snap.save.equippedSkins);
      if (entry.crestEl && nextSkinId !== entry.lastSkinId) {
        entry.lastSkinId = nextSkinId;
        entry.crestEl.innerHTML = renderHeroCrestSvg(entry.srvId, nextSkinId, CREST_PX);
      }
    }
  }
}
