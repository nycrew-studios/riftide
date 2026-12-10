import type { MetaBackend, MetaSnapshot } from '../../meta/types';
import type { OAuthProvider, ServerAuthInfo, SupabaseAuthController } from '../../sim/supabaseAuth';

export interface AccountAuthModalCallbacks {
  auth: SupabaseAuthController;
  defaultServerUrl: string;
  onConnectOnline: (opts?: {
    serverUrl?: string;
    joinCode?: string;
    ensureGuest?: boolean;
    closeModalOnConnect?: boolean;
  }) => Promise<void>;
  onDisconnectOnline: () => void;
  onAuthChanged: () => void;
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
 * Focused Sanctuary Account & Online Server modal opened from the top bar,
 * Class Picker sign-in strip, or Market verification gate.
 */
export class AccountAuthModal {
  readonly element: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly backend: MetaBackend;
  private readonly cb: AccountAuthModalCallbacks;

  private open = false;
  private serverAuth: ServerAuthInfo = { mode: 'local_token', supabaseUrl: null, supabaseAnonKey: null, httpOrigin: '' };
  private busy = false;
  private error = '';
  private notice = '';
  private emailDraft = '';
  private serverUrlDraft: string;
  private joinCodeDraft = '';
  private lastSig = '';

  constructor(parent: HTMLElement, backend: MetaBackend, cb: AccountAuthModalCallbacks) {
    this.backend = backend;
    this.cb = cb;
    this.serverUrlDraft = cb.defaultServerUrl;

    this.element = el('div', 'meta-modal-backdrop hidden');
    this.element.id = 'account-auth-modal';
    this.panel = el('div', 'meta-card account-auth-modal-card');
    this.element.append(this.panel);
    this.element.addEventListener('click', (e) => {
      if (e.target === this.element) this.setOpen(false);
    });
    parent.append(this.element);
  }

  isOpen(): boolean {
    return this.open;
  }

  setOpen(next: boolean, notice?: string): void {
    this.open = next;
    if (notice !== undefined) {
      this.notice = notice;
      if (notice) this.error = '';
    }
    this.element.classList.toggle('hidden', !next);
    if (next) {
      this.lastSig = '';
      this.render(this.backend.getSnapshot());
    }
  }

  setState(opts: { serverAuth?: ServerAuthInfo; busy?: boolean; error?: string; notice?: string }): void {
    if (opts.serverAuth) this.serverAuth = opts.serverAuth;
    if (opts.busy !== undefined) this.busy = opts.busy;
    if (opts.error !== undefined) this.error = opts.error;
    if (opts.notice !== undefined) this.notice = opts.notice;
    this.lastSig = '';
    if (this.open) this.render(this.backend.getSnapshot());
  }

  private async runTask(fn: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.error = '';
    this.notice = '';
    this.lastSig = '';
    this.render(this.backend.getSnapshot());
    try {
      await fn();
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
    } finally {
      this.busy = false;
      this.cb.onAuthChanged();
      this.lastSig = '';
      if (this.open) this.render(this.backend.getSnapshot());
    }
  }

  private buildEmailSection(labelText: string, submitLabel: string, isUpgrade: boolean): HTMLElement {
    const sec = el('div', 'auth-modal-section');
    sec.append(el('div', 'meta-lbl', labelText));
    const row = el('div', 'online-email-row');
    const input = el('input', 'online-input');
    input.id = 'auth-modal-email-input';
    input.type = 'email';
    input.placeholder = 'raider@example.com';
    input.value = this.emailDraft;
    input.disabled = this.busy;
    input.addEventListener('input', () => {
      this.emailDraft = input.value;
    });
    const submitBtn = el('button', 'pill-btn active', this.busy ? 'Working…' : submitLabel);
    submitBtn.type = 'button';
    submitBtn.id = 'auth-modal-email-submit';
    submitBtn.disabled = this.busy;
    const submit = () =>
      void this.runTask(async () => {
        const cleanEmail = input.value.trim();
        if (isUpgrade && this.cb.auth.getSession()?.user.isAnonymous) {
          await this.cb.auth.upgradeGuestWithEmail(cleanEmail);
          this.emailDraft = '';
          this.backend.setVerifiedRaider(true);
          this.notice = `Guest upgraded to Verified Raider (${cleanEmail}) under the same Callsign!`;
        } else {
          await this.cb.auth.sendMagicLink(cleanEmail);
          this.emailDraft = '';
          this.notice = `Magic link sent to ${cleanEmail} — check your inbox to complete sign-in.`;
        }
      });
    submitBtn.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      }
    });
    row.append(input, submitBtn);
    sec.append(row);
    return sec;
  }

  private buildOAuthButtons(isUpgrade: boolean): HTMLElement | null {
    const providers = this.cb.auth.getProviderSettings();
    const entries: Array<{ provider: OAuthProvider; label: string }> = [];
    if (providers.google) entries.push({ provider: 'google', label: isUpgrade ? 'Link Google' : 'Continue with Google' });
    if (providers.discord) entries.push({ provider: 'discord', label: isUpgrade ? 'Link Discord' : 'Continue with Discord' });
    if (entries.length === 0) return null;

    const row = el('div', 'auth-modal-oauth-row');
    for (const entry of entries) {
      const btn = el('button', 'pill-btn', entry.label);
      btn.type = 'button';
      btn.id = `auth-modal-${entry.provider}-btn`;
      btn.disabled = this.busy;
      btn.addEventListener('click', () => {
        void this.runTask(async () => {
          await this.cb.auth.signInWithOAuth(entry.provider);
        });
      });
      row.append(btn);
    }
    return row;
  }

  render(snap: MetaSnapshot): void {
    if (!this.open) return;
    const session = this.cb.auth.getSession();
    const providers = this.cb.auth.getProviderSettings();
    const connected = snap.connectionStatus === 'connected' || snap.connectionStatus === 'in_raid';

    const sig = JSON.stringify({
      m: snap.mode,
      cs: snap.connectionStatus,
      rev: snap.save.rev,
      name: snap.save.callsign,
      sm: this.serverAuth.mode,
      uid: session?.user.id ?? null,
      anon: session?.user.isAnonymous ?? null,
      pv: providers,
      busy: this.busy,
      err: this.error || snap.lastError,
      not: this.notice,
    });
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const focusedId = (document.activeElement as HTMLInputElement | null)?.id ?? '';
    this.panel.innerHTML = '';

    const head = el('div', 'meta-card-head-row');
    head.append(el('span', 'meta-card-head', 'SANCTUARY ACCOUNT & ONLINE SERVER'));
    const closeBtn = el('button', 'pill-btn', '× Close (Esc)');
    closeBtn.type = 'button';
    closeBtn.id = 'auth-modal-close-btn';
    closeBtn.addEventListener('click', () => this.setOpen(false));
    head.append(closeBtn);
    this.panel.append(head);

    const callsignSec = el('div', 'auth-modal-section');
    callsignSec.append(el('div', 'meta-lbl', 'CALLSIGN (3–16 CHARS)'));
    const callsignInput = el('input', 'online-input');
    callsignInput.id = 'auth-modal-callsign-input';
    callsignInput.type = 'text';
    callsignInput.maxLength = 16;
    callsignInput.placeholder = 'Enter callsign (3–16 chars)';
    callsignInput.value = snap.save.callsign;
    callsignInput.disabled = connected || this.busy;
    callsignInput.addEventListener('change', () => {
      if (callsignInput.value.trim()) this.backend.setCallsign(callsignInput.value);
    });
    callsignSec.append(callsignInput);
    this.panel.append(callsignSec);

    if (this.serverAuth.mode === 'supabase') {
      if (!session) {
        if (providers.anonymous) {
          const guestBtn = el(
            'button',
            'action-btn auth-modal-primary-btn',
            this.busy ? 'Connecting Guest…' : 'Play Online as 1-Click Guest'
          );
          guestBtn.type = 'button';
          guestBtn.id = 'auth-modal-guest-btn';
          guestBtn.disabled = this.busy;
          guestBtn.addEventListener('click', () => {
            if (callsignInput.value.trim() && callsignInput.value.trim() !== snap.save.callsign) {
              this.backend.setCallsign(callsignInput.value);
            }
            void this.runTask(async () => {
              await this.cb.onConnectOnline({ ensureGuest: true, closeModalOnConnect: true });
            });
          });
          this.panel.append(guestBtn);
        }
        if (providers.email) this.panel.append(this.buildEmailSection('EMAIL MAGIC LINK', 'Send Magic Link', false));
        const oauth = this.buildOAuthButtons(false);
        if (oauth) this.panel.append(oauth);
      } else {
        const badgeClass = session.user.isAnonymous ? 'online-auth-badge' : 'online-auth-badge ok';
        const badgeText = session.user.isAnonymous
          ? `Guest Raider · ${session.user.id.slice(0, 8)} (Upgrade preserves Callsign)`
          : `Verified Raider ✓ · ${session.user.email || session.user.provider}`;
        this.panel.append(el('div', `online-auth-label ${badgeClass}`, badgeText));

        const connRow = el('div', 'auth-modal-oauth-row');
        const connBtn = el('button', 'pill-btn active', connected ? 'Disconnect' : this.busy ? 'Connecting…' : 'Connect Online');
        connBtn.type = 'button';
        connBtn.id = 'auth-modal-connect-btn';
        connBtn.disabled = this.busy;
        connBtn.addEventListener('click', () => {
          if (connected) {
            this.cb.onDisconnectOnline();
            return;
          }
          if (callsignInput.value.trim() && callsignInput.value.trim() !== snap.save.callsign) {
            this.backend.setCallsign(callsignInput.value);
          }
          void this.runTask(async () => {
            await this.cb.onConnectOnline({ closeModalOnConnect: true });
          });
        });
        const signOutBtn = el('button', 'pill-btn', 'Sign Out');
        signOutBtn.type = 'button';
        signOutBtn.id = 'auth-modal-signout-btn';
        signOutBtn.disabled = this.busy;
        signOutBtn.addEventListener('click', () => {
          void this.runTask(async () => {
            await this.cb.auth.signOut();
            this.backend.setVerifiedRaider(false);
            this.cb.onDisconnectOnline();
            this.notice = 'Signed out.';
          });
        });
        connRow.append(connBtn, signOutBtn);
        this.panel.append(connRow);

        if (session.user.isAnonymous) {
          if (providers.email) this.panel.append(this.buildEmailSection('UPGRADE GUEST WITH EMAIL', 'Link Email', true));
          const oauth = this.buildOAuthButtons(true);
          if (oauth) this.panel.append(oauth);
        }
      }
    } else {
      const sec = el('div', 'auth-modal-section');
      sec.append(el('div', 'meta-lbl', 'LOCAL SERVER & JOIN CODE'));
      const urlInput = el('input', 'online-input');
      urlInput.id = 'auth-modal-url-input';
      urlInput.type = 'text';
      urlInput.value = this.serverUrlDraft || snap.serverUrl;
      urlInput.disabled = connected || this.busy;
      urlInput.addEventListener('input', () => {
        this.serverUrlDraft = urlInput.value;
      });
      const row = el('div', 'friends-add-row');
      const codeInput = el('input', 'online-input');
      codeInput.id = 'auth-modal-code-input';
      codeInput.type = 'text';
      codeInput.placeholder = 'Join Code *';
      codeInput.value = this.joinCodeDraft;
      codeInput.disabled = connected || this.busy;
      codeInput.addEventListener('input', () => {
        this.joinCodeDraft = codeInput.value;
      });
      const connBtn = el('button', 'pill-btn active', connected ? 'Disconnect' : 'Connect');
      connBtn.type = 'button';
      connBtn.id = 'auth-modal-connect-btn';
      connBtn.disabled = this.busy;
      connBtn.addEventListener('click', () => {
        if (connected) {
          this.cb.onDisconnectOnline();
          return;
        }
        if (callsignInput.value.trim() && callsignInput.value.trim() !== snap.save.callsign) {
          this.backend.setCallsign(callsignInput.value);
        }
        void this.runTask(async () => {
          await this.cb.onConnectOnline({
            serverUrl: urlInput.value.trim(),
            joinCode: codeInput.value.trim(),
            closeModalOnConnect: true,
          });
        });
      });
      row.append(codeInput, connBtn);
      sec.append(urlInput, row);
      this.panel.append(sec);
    }

    const activeErr = this.error || snap.lastError;
    if (activeErr) {
      this.panel.append(el('div', 'online-status-line error', `⚠ ${activeErr}`));
    } else if (this.notice) {
      this.panel.append(el('div', 'online-status-line ok', `✓ ${this.notice}`));
    } else if (connected) {
      this.panel.append(el('div', 'online-status-line ok', `Connected as ${snap.save.callsign} (Save rev ${snap.save.rev})`));
    }

    if (focusedId) {
      const nextEl = this.panel.querySelector<HTMLInputElement>(`#${focusedId}`);
      nextEl?.focus();
    }
  }
}
