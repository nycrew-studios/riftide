export type ServerAuthMode = 'supabase' | 'local_token';
export type OAuthProvider = 'discord' | 'google';

export interface AuthProviderSettings {
  anonymous: boolean;
  email: boolean;
  google: boolean;
  discord: boolean;
}

const DEFAULT_PROVIDER_SETTINGS: AuthProviderSettings = {
  anonymous: true,
  email: true,
  google: true,
  discord: true,
};

export interface ServerAuthInfo {
  mode: ServerAuthMode;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  httpOrigin: string;
}

export interface SupabaseUser {
  id: string;
  email: string | null;
  isAnonymous: boolean;
  provider: string;
}

export interface SupabaseSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // Unix seconds
  user: SupabaseUser;
}

export interface LobbySessionExchangeResult {
  userId: string;
  callsign: string;
  isAnonymous: boolean;
  lobbyToken: string;
}

export interface SupabaseAuthOptions {
  supabaseUrl?: string | null;
  supabaseAnonKey?: string | null;
  storageKey?: string;
  fetchImpl?: typeof fetch;
}

export const SUPABASE_SESSION_STORAGE_KEY = 'riftide_sb_session';
const REFRESH_MARGIN_SEC = 60;
const DEFAULT_EXPIRES_IN_SEC = 3600;
const DISCOVERY_TIMEOUT_MS = 3000;

const stripTrailingSlash = (url: string): string => url.trim().replace(/\/+$/, '');
const nowSec = (): number => Math.floor(Date.now() / 1000);

export function deriveHttpOrigin(lobbyWsUrl: string): string {
  const trimmed = lobbyWsUrl.trim();
  if (!trimmed) return typeof window !== 'undefined' && window.location ? window.location.origin : '';
  try {
    const u = new URL(trimmed);
    const proto =
      u.protocol === 'wss:'
        ? 'https:'
        : u.protocol === 'ws:'
          ? 'http:'
          : u.protocol === 'https:' || u.protocol === 'http:'
            ? u.protocol
            : 'http:';
    return `${proto}//${u.host}`;
  } catch {
    return typeof window !== 'undefined' && window.location ? window.location.origin : '';
  }
}

export function readViteSupabaseEnv(): { supabaseUrl: string | null; supabaseAnonKey: string | null } {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const rawUrl = env?.VITE_SUPABASE_URL?.trim() || '';
  const rawKey = env?.VITE_SUPABASE_ANON_KEY?.trim() || '';
  return {
    supabaseUrl: rawUrl ? stripTrailingSlash(rawUrl) : null,
    supabaseAnonKey: rawKey || null,
  };
}

export function readInjectedServerAuth(httpOrigin: string): ServerAuthInfo | null {
  if (typeof window === 'undefined' || !window.location || httpOrigin !== window.location.origin) {
    return null;
  }
  const injected = (window as unknown as { __RIFTIDE_SERVER_AUTH__?: Record<string, unknown> }).__RIFTIDE_SERVER_AUTH__;
  if (!injected || typeof injected !== 'object') return null;
  if (injected.mode === 'supabase') {
    const rawUrl = typeof injected.supabaseUrl === 'string' ? injected.supabaseUrl.trim() : '';
    const rawKey = typeof injected.supabaseAnonKey === 'string' ? injected.supabaseAnonKey.trim() : '';
    return {
      mode: 'supabase',
      supabaseUrl: rawUrl ? stripTrailingSlash(rawUrl) : null,
      supabaseAnonKey: rawKey || null,
      httpOrigin,
    };
  }
  if (injected.mode === 'local_token') {
    return { mode: 'local_token', supabaseUrl: null, supabaseAnonKey: null, httpOrigin };
  }
  return null;
}

function normalizeExpiresAt(rawExpiresAt: unknown, rawExpiresIn: unknown): number {
  const expAt = Number(rawExpiresAt);
  if (Number.isFinite(expAt) && expAt > 0) return expAt > 1e12 ? Math.floor(expAt / 1000) : Math.floor(expAt);
  const expIn = Number(rawExpiresIn);
  return nowSec() + (Number.isFinite(expIn) && expIn > 0 ? Math.floor(expIn) : DEFAULT_EXPIRES_IN_SEC);
}

function parseSupabaseUser(raw: unknown): SupabaseUser {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const appMeta = obj.app_metadata && typeof obj.app_metadata === 'object' ? (obj.app_metadata as Record<string, unknown>) : {};
  const id = typeof obj.id === 'string' ? obj.id : typeof obj.sub === 'string' ? obj.sub : '';
  const email = typeof obj.email === 'string' && obj.email.trim() ? obj.email.trim() : null;
  const rawProvider = typeof appMeta.provider === 'string' && appMeta.provider.trim() ? appMeta.provider.trim() : '';
  const isAnonymous =
    typeof obj.is_anonymous === 'boolean' ? obj.is_anonymous : !email && (!rawProvider || rawProvider === 'anonymous');
  return { id, email, isAnonymous, provider: rawProvider || (isAnonymous ? 'anonymous' : 'email') };
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split('.');
  if (parts.length !== 3) return {};
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + (b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4)));
    let jsonStr = '';
    if (typeof atob === 'function') {
      const bin = atob(padded);
      jsonStr = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    } else if (typeof Buffer !== 'undefined') {
      jsonStr = Buffer.from(padded, 'base64').toString('utf8');
    }
    const parsed = jsonStr ? (JSON.parse(jsonStr) as unknown) : null;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function readJsonSafe(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return { message: text };
  }
}

function extractGoTrueError(data: Record<string, unknown>, fallback: string): string {
  for (const key of ['error_description', 'msg', 'message', 'error']) {
    const v = data[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return fallback;
}

function defaultBrowserRedirect(): string {
  if (typeof window === 'undefined' || !window.location) return '';
  return `${window.location.origin}${window.location.pathname}${window.location.search}`;
}

/**
 * Zero-dependency Supabase GoTrue + Riftide Gateway Auth client (Browser & Node).
 */
export class SupabaseAuthController {
  private supabaseUrl: string | null;
  private supabaseAnonKey: string | null;
  private readonly storageKey: string;
  private readonly fetchFn: typeof fetch;
  private session: SupabaseSession | null = null;
  private serverAuth: ServerAuthInfo | null = null;
  private providerSettings: AuthProviderSettings | null = null;
  private refreshInFlight: Promise<SupabaseSession | null> | null = null;

  constructor(opts: SupabaseAuthOptions = {}) {
    const env = readViteSupabaseEnv();
    this.supabaseUrl = opts.supabaseUrl ? stripTrailingSlash(opts.supabaseUrl) : env.supabaseUrl;
    this.supabaseAnonKey = opts.supabaseAnonKey ?? env.supabaseAnonKey;
    this.storageKey = opts.storageKey ?? SUPABASE_SESSION_STORAGE_KEY;
    this.fetchFn = opts.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.session = this.loadStoredSession();
  }

  configure(supabaseUrl: string | null, supabaseAnonKey: string | null): void {
    const nextUrl = supabaseUrl ? stripTrailingSlash(supabaseUrl) : null;
    const nextKey = supabaseAnonKey ? supabaseAnonKey.trim() : null;
    if (nextUrl !== this.supabaseUrl || nextKey !== this.supabaseAnonKey) {
      this.providerSettings = null;
    }
    this.supabaseUrl = nextUrl;
    this.supabaseAnonKey = nextKey;
  }

  getServerAuth(): ServerAuthInfo | null {
    return this.serverAuth ? { ...this.serverAuth } : null;
  }

  getProviderSettings(): AuthProviderSettings {
    return this.providerSettings ? { ...this.providerSettings } : { ...DEFAULT_PROVIDER_SETTINGS };
  }

  async fetchAuthSettings(): Promise<AuthProviderSettings> {
    if (!this.supabaseUrl || !this.supabaseAnonKey) return this.getProviderSettings();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), DISCOVERY_TIMEOUT_MS) : null;
    try {
      const res = await this.fetchFn(`${this.supabaseUrl}/auth/v1/settings`, {
        method: 'GET',
        headers: this.goTrueHeaders(),
        signal: controller?.signal,
      });
      if (!res.ok) return this.getProviderSettings();
      const data = await readJsonSafe(res);
      const ext = data.external && typeof data.external === 'object' ? (data.external as Record<string, unknown>) : null;
      if (!ext) return this.getProviderSettings();
      this.providerSettings = {
        anonymous: ext.anonymous_users !== false,
        email: ext.email !== false,
        google: ext.google === true,
        discord: ext.discord === true,
      };
      return this.getProviderSettings();
    } catch {
      return this.getProviderSettings();
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  getSession(): SupabaseSession | null {
    if (!this.session) this.session = this.loadStoredSession();
    return this.session ? { ...this.session, user: { ...this.session.user } } : null;
  }

  private loadStoredSession(): SupabaseSession | null {
    if (typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return null;
      const p = JSON.parse(raw) as Partial<SupabaseSession> | null;
      if (!p || typeof p.accessToken !== 'string' || !p.accessToken || !p.user || typeof p.user.id !== 'string') {
        return null;
      }
      return {
        accessToken: p.accessToken,
        refreshToken: typeof p.refreshToken === 'string' ? p.refreshToken : '',
        expiresAt: normalizeExpiresAt(p.expiresAt, undefined),
        user: {
          id: p.user.id,
          email: p.user.email ?? null,
          isAnonymous: Boolean(p.user.isAnonymous),
          provider: p.user.provider || (p.user.isAnonymous ? 'anonymous' : 'email'),
        },
      };
    } catch {
      return null;
    }
  }

  private saveSession(session: SupabaseSession): void {
    this.session = session;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(this.storageKey, JSON.stringify(session));
      } catch {
        // Ignore private browsing / quota errors
      }
    }
  }

  clearSession(): void {
    this.session = null;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(this.storageKey);
      } catch {
        // Ignore storage errors
      }
    }
  }

  private requireGoTrueConfig(): { url: string; anonKey: string } {
    if (!this.supabaseUrl || !this.supabaseAnonKey) {
      throw new Error('Supabase Auth is not configured for this server');
    }
    return { url: this.supabaseUrl, anonKey: this.supabaseAnonKey };
  }

  private goTrueHeaders(bearerToken?: string, json = false): Record<string, string> {
    const { anonKey } = this.requireGoTrueConfig();
    const headers: Record<string, string> = { apikey: anonKey, Accept: 'application/json' };
    if (json) headers['Content-Type'] = 'application/json';
    if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
    return headers;
  }

  private applyDiscoveredAuth(info: ServerAuthInfo): ServerAuthInfo {
    this.serverAuth = info;
    if (info.mode === 'supabase' && info.supabaseUrl) {
      this.configure(info.supabaseUrl, info.supabaseAnonKey);
    }
    return { ...info };
  }

  async discoverServerAuth(lobbyWsUrl: string): Promise<ServerAuthInfo> {
    const httpOrigin = deriveHttpOrigin(lobbyWsUrl);
    const env = readViteSupabaseEnv();
    const fallback: ServerAuthInfo =
      env.supabaseUrl && env.supabaseAnonKey
        ? { mode: 'supabase', supabaseUrl: env.supabaseUrl, supabaseAnonKey: env.supabaseAnonKey, httpOrigin }
        : { mode: 'local_token', supabaseUrl: null, supabaseAnonKey: null, httpOrigin };

    if (!httpOrigin) return this.applyDiscoveredAuth(fallback);

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), DISCOVERY_TIMEOUT_MS) : null;
    try {
      const res = await this.fetchFn(`${httpOrigin}/api/server-info`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller?.signal,
      });
      if (!res.ok) return this.applyDiscoveredAuth(fallback);
      const data = await readJsonSafe(res);
      const authBlock = data.auth && typeof data.auth === 'object' ? (data.auth as Record<string, unknown>) : null;
      const modeRaw = authBlock?.mode ?? data.mode;
      if (modeRaw === 'supabase') {
        const rawUrl = String(authBlock?.supabaseUrl ?? data.supabaseUrl ?? env.supabaseUrl ?? '').trim();
        const rawKey = String(authBlock?.supabaseAnonKey ?? data.supabaseAnonKey ?? env.supabaseAnonKey ?? '').trim();
        return this.applyDiscoveredAuth({
          mode: 'supabase',
          supabaseUrl: rawUrl ? stripTrailingSlash(rawUrl) : null,
          supabaseAnonKey: rawKey || null,
          httpOrigin,
        });
      }
      if (modeRaw === 'local_token') {
        return this.applyDiscoveredAuth({ mode: 'local_token', supabaseUrl: null, supabaseAnonKey: null, httpOrigin });
      }
      return this.applyDiscoveredAuth(fallback);
    } catch {
      return this.applyDiscoveredAuth(fallback);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  private parseAuthSession(data: Record<string, unknown>): SupabaseSession {
    const accessToken = typeof data.access_token === 'string' ? data.access_token : '';
    if (!accessToken) throw new Error('Authentication response did not include an access token');
    return {
      accessToken,
      refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : '',
      expiresAt: normalizeExpiresAt(data.expires_at, data.expires_in),
      user: parseSupabaseUser(data.user ?? decodeJwtPayload(accessToken)),
    };
  }

  async signInAnonymously(): Promise<SupabaseSession> {
    const { url } = this.requireGoTrueConfig();
    const res = await this.fetchFn(`${url}/auth/v1/signup`, {
      method: 'POST',
      headers: this.goTrueHeaders(undefined, true),
      body: JSON.stringify({ data: {} }),
    });
    const data = await readJsonSafe(res);
    if (!res.ok) throw new Error(extractGoTrueError(data, `Anonymous sign-in failed (HTTP ${res.status})`));
    const session = this.parseAuthSession(data);
    this.saveSession(session);
    return session;
  }

  isVerifiedRaider(): boolean {
    const s = this.getSession();
    return Boolean(s && !s.user.isAnonymous);
  }

  /**
   * 1-Click Guest -> Email/Magic-Link Identity Upgrade preserving the same user ID & Callsign.
   */
  async upgradeGuestWithEmail(email: string, password?: string): Promise<SupabaseSession> {
    const session = await this.ensureValidSession();
    if (!session) throw new Error('Sign in as Guest first before upgrading account.');
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Please enter a valid email address');
    const { url } = this.requireGoTrueConfig();
    const body: Record<string, string> = { email: cleanEmail };
    if (password && password.length >= 6) body.password = password;
    const res = await this.fetchFn(`${url}/auth/v1/user`, {
      method: 'PUT',
      headers: this.goTrueHeaders(session.accessToken, true),
      body: JSON.stringify(body),
    });
    const data = await readJsonSafe(res);
    if (!res.ok) throw new Error(extractGoTrueError(data, `Account upgrade failed (HTTP ${res.status})`));
    const updatedUser = parseSupabaseUser(data.user ?? data);
    const nextSession: SupabaseSession = {
      ...session,
      user: { ...updatedUser, email: cleanEmail, isAnonymous: false, provider: 'email' },
    };
    this.saveSession(nextSession);
    return nextSession;
  }

  getOAuthUrl(provider: OAuthProvider, redirectTo?: string): string {
    const { url } = this.requireGoTrueConfig();
    const targetRedirect = redirectTo ?? defaultBrowserRedirect();
    const params = new URLSearchParams({ provider });
    if (targetRedirect) params.set('redirect_to', targetRedirect);
    return `${url}/auth/v1/authorize?${params.toString()}`;
  }

  async signInWithOAuth(
    provider: OAuthProvider,
    redirectTo?: string,
    opts: { skipRedirect?: boolean } = {}
  ): Promise<string> {
    const { url } = this.requireGoTrueConfig();
    const targetRedirect = redirectTo ?? defaultBrowserRedirect();
    let authorizeUrl = this.getOAuthUrl(provider, targetRedirect);

    const existing = await this.ensureValidSession();
    if (existing && existing.user.isAnonymous) {
      try {
        const params = new URLSearchParams({ provider, skip_http_redirect: 'true' });
        if (targetRedirect) params.set('redirect_to', targetRedirect);
        const res = await this.fetchFn(`${url}/auth/v1/user/identities/authorize?${params.toString()}`, {
          method: 'GET',
          headers: this.goTrueHeaders(existing.accessToken),
        });
        if (res.ok) {
          const data = await readJsonSafe(res);
          if (typeof data.url === 'string' && data.url.trim()) authorizeUrl = data.url.trim();
        }
      } catch {
        // Fall back to standard OAuth authorize URL if identity linking is disabled
      }
    }

    if (!opts.skipRedirect && typeof window !== 'undefined' && window.location) {
      window.location.assign(authorizeUrl);
    }
    return authorizeUrl;
  }

  async consumeOAuthCallbackFromUrl(): Promise<SupabaseSession | null> {
    if (typeof window === 'undefined' || !window.location?.hash) return null;
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const errText = params.get('error_description') || params.get('error');
    const accessToken = params.get('access_token');
    if (!errText && !accessToken) return null;

    if (typeof window.history?.replaceState === 'function') {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
    if (errText) throw new Error(errText);

    let user: SupabaseUser;
    if (this.supabaseUrl && this.supabaseAnonKey) {
      const res = await this.fetchFn(`${this.supabaseUrl}/auth/v1/user`, {
        method: 'GET',
        headers: this.goTrueHeaders(accessToken!),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) throw new Error(extractGoTrueError(data, `Failed to verify OAuth session (HTTP ${res.status})`));
      user = parseSupabaseUser(data);
    } else {
      user = parseSupabaseUser(decodeJwtPayload(accessToken!));
    }

    const session: SupabaseSession = {
      accessToken: accessToken!,
      refreshToken: params.get('refresh_token') || '',
      expiresAt: normalizeExpiresAt(params.get('expires_at'), params.get('expires_in')),
      user,
    };
    this.saveSession(session);
    return session;
  }

  async sendMagicLink(email: string, redirectTo?: string): Promise<void> {
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Please enter a valid email address');
    const { url } = this.requireGoTrueConfig();
    const targetRedirect = redirectTo ?? defaultBrowserRedirect();
    const query = targetRedirect ? `?redirect_to=${encodeURIComponent(targetRedirect)}` : '';
    const res = await this.fetchFn(`${url}/auth/v1/otp${query}`, {
      method: 'POST',
      headers: this.goTrueHeaders(undefined, true),
      body: JSON.stringify({ email: cleanEmail, create_user: true }),
    });
    const data = await readJsonSafe(res);
    if (!res.ok) throw new Error(extractGoTrueError(data, `Failed to send magic link (HTTP ${res.status})`));
  }

  async ensureValidSession(): Promise<SupabaseSession | null> {
    const current = this.getSession();
    if (!current) return null;
    if (current.expiresAt - nowSec() > REFRESH_MARGIN_SEC) return current;
    if (!current.refreshToken || !this.supabaseUrl || !this.supabaseAnonKey) {
      if (current.expiresAt <= nowSec()) {
        this.clearSession();
        return null;
      }
      return current;
    }
    if (this.refreshInFlight) return this.refreshInFlight;

    this.refreshInFlight = (async () => {
      try {
        const res = await this.fetchFn(`${this.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
          method: 'POST',
          headers: this.goTrueHeaders(undefined, true),
          body: JSON.stringify({ refresh_token: current.refreshToken }),
        });
        const data = await readJsonSafe(res);
        if (!res.ok) {
          this.clearSession();
          return null;
        }
        const refreshed = this.parseAuthSession(data);
        this.saveSession(refreshed);
        return refreshed;
      } catch {
        if (current.expiresAt <= nowSec()) {
          this.clearSession();
          return null;
        }
        return current;
      } finally {
        this.refreshInFlight = null;
      }
    })();
    return this.refreshInFlight;
  }

  async signOut(): Promise<void> {
    const token = this.getSession()?.accessToken;
    this.clearSession();
    if (!token || !this.supabaseUrl || !this.supabaseAnonKey) return;
    try {
      await this.fetchFn(`${this.supabaseUrl}/auth/v1/logout`, {
        method: 'POST',
        headers: this.goTrueHeaders(token),
      });
    } catch {
      // Local session is already cleared
    }
  }

  async exchangeLobbySession(httpOrigin: string, callsign: string): Promise<LobbySessionExchangeResult> {
    const session = await this.ensureValidSession();
    if (!session) throw new Error('Session expired — please sign in again');

    const cleanCallsign = callsign.trim().toLowerCase();
    const res = await this.fetchFn(`${stripTrailingSlash(httpOrigin)}/api/auth/session`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ callsign: cleanCallsign }),
    });
    const data = await readJsonSafe(res);

    if (res.status === 401) {
      this.clearSession();
      throw new Error('Session expired — please sign in again');
    }
    if (res.status === 409) throw new Error('Callsign is already claimed by another account');
    if (res.status === 400) throw new Error('Callsign must be 3-16 letters/numbers/_/-');
    if (!res.ok) throw new Error(extractGoTrueError(data, `Lobby auth exchange failed (HTTP ${res.status})`));

    const lobbyToken = String(data.lobbyToken ?? data.lobby_token ?? '').trim();
    if (!lobbyToken) throw new Error('Gateway did not return a lobby token');

    return {
      userId: String(data.userId ?? data.user_id ?? session.user.id),
      callsign: String(data.callsign ?? cleanCallsign),
      isAnonymous: Boolean(data.isAnonymous ?? data.is_anonymous ?? session.user.isAnonymous),
      lobbyToken,
    };
  }
}
