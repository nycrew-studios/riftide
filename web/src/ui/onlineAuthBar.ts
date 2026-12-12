import type { OAuthProvider, ServerAuthInfo, SupabaseAuthController } from '../sim/supabaseAuth';

export interface OnlineAuthBarCallbacks {
  onStatusChange: (opts: { busy?: boolean; error?: string; notice?: string }) => void;
  onVerifiedChange?: (verified: boolean) => void;
  onAuthenticated?: () => void | Promise<void>;
  onSignedOut?: () => void;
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
 * Unified Sanctuary Auth bar embedded in MetaHubShell & online drawer.
 * Supports 1-click Guest Raider -> Discord / Google / Email upgrade under the same Callsign & account UUID.
 */
export class OnlineAuthBar {
  readonly element: HTMLElement;
  private readonly auth: SupabaseAuthController;
  private readonly callbacks: OnlineAuthBarCallbacks;
  private readonly labelEl: HTMLElement;
  private readonly actionsEl: HTMLElement;
  private readonly emailRow: HTMLElement;
  private readonly emailInput: HTMLInputElement;
  private emailFormOpen = false;
  private upgradingGuestEmail = false;
  private busy = false;
  private visible = false;

  constructor(auth: SupabaseAuthController, callbacks: OnlineAuthBarCallbacks) {
    this.auth = auth;
    this.callbacks = callbacks;

    this.element = el('div', 'online-auth-bar hidden');
    const row = el('div', 'online-auth-row');
    this.labelEl = el('span', 'online-auth-label', 'Sanctuary Account: Not signed in');
    this.actionsEl = el('div', 'online-auth-actions');
    row.append(this.labelEl, this.actionsEl);

    this.emailRow = el('div', 'online-email-row hidden');
    this.emailInput = el('input', 'online-input');
    this.emailInput.type = 'email';
    this.emailInput.placeholder = 'raider@example.com';
    this.emailInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void this.handleSubmitEmail();
      }
    });

    const sendBtn = el('button', 'pill-btn active', 'Confirm Email');
    sendBtn.type = 'button';
    sendBtn.addEventListener('click', () => void this.handleSubmitEmail());

    const cancelBtn = el('button', 'pill-btn', 'Cancel');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => {
      this.emailFormOpen = false;
      this.upgradingGuestEmail = false;
      this.refresh();
    });

    this.emailRow.append(this.emailInput, sendBtn, cancelBtn);
    this.element.append(row, this.emailRow);
  }

  setServerAuth(info: ServerAuthInfo): void {
    this.visible = info.mode === 'supabase';
    this.refresh();
  }

  setBusy(busy: boolean): void {
    this.busy = busy;
    this.refresh();
  }

  refresh(): void {
    this.element.classList.remove('hidden');
    if (!this.visible) {
      this.actionsEl.innerHTML = '';
      this.emailRow.classList.add('hidden');
      this.labelEl.textContent = 'Sanctuary Auth: Local Mode · Supabase 1-Click Guest / Discord / Google / Email on Gateway';
      this.labelEl.className = 'online-auth-label';
      return;
    }

    // Local-token lobbies supply verification in the save. Only an active Supabase session provider may override it.
    this.callbacks.onVerifiedChange?.(this.auth.isVerifiedRaider());
    const session = this.auth.getSession();
    this.actionsEl.innerHTML = '';

    const makeBtn = (label: string, onClick: () => void, opts?: { active?: boolean; id?: string }) => {
      const btn = el('button', `pill-btn mini-btn${opts?.active ? ' active' : ''}`, label);
      btn.type = 'button';
      if (opts?.id) btn.id = opts.id;
      btn.disabled = this.busy;
      btn.addEventListener('click', onClick);
      return btn;
    };

    const providers = this.auth.getProviderSettings();

    if (!session) {
      this.upgradingGuestEmail = false;
      this.labelEl.textContent = 'Sanctuary Account: Signed out';
      this.labelEl.className = 'online-auth-label';
      if (providers.anonymous) {
        this.actionsEl.append(makeBtn('1-Click Guest', () => void this.handleGuestSignIn(), { active: true, id: 'online-auth-guest-btn' }));
      }
      if (providers.discord) {
        this.actionsEl.append(makeBtn('Discord', () => void this.handleOAuth('discord'), { id: 'online-auth-discord-btn' }));
      }
      if (providers.google) {
        this.actionsEl.append(makeBtn('Google', () => void this.handleOAuth('google'), { id: 'online-auth-google-btn' }));
      }
      if (providers.email) {
        this.actionsEl.append(
          makeBtn('Email Link', () => {
            this.emailFormOpen = !this.emailFormOpen;
            this.refresh();
          }, { id: 'online-auth-email-btn' })
        );
      }
      this.emailRow.classList.toggle('hidden', !providers.email || !this.emailFormOpen);
      return;
    }

    if (session.user.isAnonymous) {
      this.labelEl.textContent = `Guest Raider · ${session.user.id.slice(0, 8)} (Upgrade preserves Callsign)`;
      this.labelEl.className = 'online-auth-label online-auth-badge';
      if (providers.discord) {
        this.actionsEl.append(makeBtn('Link Discord', () => void this.handleOAuth('discord'), { active: true, id: 'online-auth-link-discord-btn' }));
      }
      if (providers.google) {
        this.actionsEl.append(makeBtn('Link Google', () => void this.handleOAuth('google'), { id: 'online-auth-link-google-btn' }));
      }
      if (providers.email) {
        this.actionsEl.append(
          makeBtn('Link Email', () => {
            this.upgradingGuestEmail = true;
            this.emailFormOpen = !this.emailFormOpen;
            this.refresh();
          }, { id: 'online-auth-link-email-btn' })
        );
      }
      this.actionsEl.append(makeBtn('Sign Out', () => void this.handleSignOut(), { id: 'online-auth-signout-btn' }));
      this.emailRow.classList.toggle('hidden', !providers.email || !this.emailFormOpen);
      return;
    }

    this.emailFormOpen = false;
    this.upgradingGuestEmail = false;
    this.emailRow.classList.add('hidden');
    this.labelEl.textContent = `Verified Raider ✓ · ${session.user.email || session.user.provider}`;
    this.labelEl.className = 'online-auth-label online-auth-badge ok';
    this.actionsEl.append(makeBtn('Sign Out', () => void this.handleSignOut(), { id: 'online-auth-signout-btn' }));
  }

  private async handleGuestSignIn(): Promise<void> {
    if (this.busy) return;
    this.callbacks.onStatusChange({ busy: true });
    try {
      const session = await this.auth.signInAnonymously();
      this.callbacks.onVerifiedChange?.(false);
      await this.callbacks.onAuthenticated?.();
      this.callbacks.onStatusChange({
        busy: false,
        notice: `Guest Raider active (${session.user.id.slice(0, 8)}) — upgrade anytime to unlock Market.`,
      });
    } catch (err) {
      this.callbacks.onStatusChange({ busy: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  private async handleOAuth(provider: OAuthProvider): Promise<void> {
    if (this.busy) return;
    this.callbacks.onStatusChange({ busy: true });
    try {
      await this.auth.signInWithOAuth(provider);
    } catch (err) {
      this.callbacks.onStatusChange({ busy: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  private async handleSubmitEmail(): Promise<void> {
    if (this.busy) return;
    const email = this.emailInput.value.trim();
    this.callbacks.onStatusChange({ busy: true });
    try {
      if (this.upgradingGuestEmail && this.auth.getSession()?.user.isAnonymous) {
        await this.auth.upgradeGuestWithEmail(email);
        this.emailFormOpen = false;
        this.upgradingGuestEmail = false;
        this.emailInput.value = '';
        this.callbacks.onVerifiedChange?.(true);
        this.callbacks.onStatusChange({
          busy: false,
          notice: `Guest upgraded to Verified Raider (${email}) under the same Callsign!`,
        });
      } else {
        await this.auth.sendMagicLink(email);
        this.emailFormOpen = false;
        this.emailInput.value = '';
        this.callbacks.onStatusChange({ busy: false, notice: `Magic link sent to ${email} — check your inbox.` });
      }
    } catch (err) {
      this.callbacks.onStatusChange({ busy: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  private async handleSignOut(): Promise<void> {
    if (this.busy) return;
    this.callbacks.onStatusChange({ busy: true });
    await this.auth.signOut();
    this.callbacks.onVerifiedChange?.(false);
    this.callbacks.onSignedOut?.();
    this.callbacks.onStatusChange({ busy: false, notice: 'Signed out.' });
  }
}
