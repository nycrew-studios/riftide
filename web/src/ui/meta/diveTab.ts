import { serverClassToPlayer } from '../../meta/catalog';
import { heroSplashUrl } from '../art';
import './kitStage.css';
import { resolveEquippedSkinId } from '../../meta/skinsCatalog';
import {
  MAP_DEFS,
  type MapId,
  type MetaBackend,
  type MetaSnapshot,
  type MetaTabId,
  type QueueModeId,
  type WornSlotName,
} from '../../meta/types';
import { type ServerAuthInfo, SupabaseAuthController } from '../../sim/supabaseAuth';
import type { BotRaidConfig, PlayerClassId } from '../../sim/types';
import { OnlineAuthBar } from '../onlineAuthBar';
import { bannerHtml, chipsHtml, diveButtonHtml, promptsHtml } from './diveChrome';
import { ContractsTabView } from './diveContracts';
import { back, canBack, goStep, nextStep, openSub, prevStep, type DiveFlow, type DiveStep } from './diveFlow';
import { buildKitCheck } from './diveKit';
import { buildMapStep } from './diveMap';
import { buildDiveOnlinePanel } from './diveOnlinePanel';
import { buildParty } from './diveParty';
import { el, esc, promptHtml, type DiveCtx, type StepView } from './diveParts';
import { buildRecap } from './diveRecap';

export interface DiveTabCallbacks {
  defaultServerUrl: string;
  autoOpenOnline: boolean;
  auth?: SupabaseAuthController;
  initialServerAuth?: ServerAuthInfo;
  onConnectWithAuth?: (opts?: { serverUrl?: string; joinCode?: string; ensureGuest?: boolean }) => Promise<void>;
  onDiscoverAuth?: (url: string) => Promise<ServerAuthInfo>;
  onAuthChanged?: () => void;
  onMapChange: (mapId: MapId) => void;
  onLaunchClass: (cid: PlayerClassId, bots: BotRaidConfig) => void;
  onSwitchTab: (tab: MetaTabId) => void;
  onChangeClassStep: () => void;
  /** The flow is view state owned by `MetaHubShell`; the tab asks it to change. */
  onFlowChange: (flow: DiveFlow) => void;
  /** True while a hub modal is open: the Contracts keys do nothing. */
  isBlocked?: () => boolean;
}

/** Data hooks that identify a control, so focus survives the innerHTML rebuild. */
const FOCUS_KEYS = ['data-dive-step', 'data-dive-sub', 'data-hero', 'data-queue', 'data-map', 'data-kit-slot', 'data-act', 'data-allies', 'data-rivals', 'data-skill', 'data-fill'];

export class DiveTabView {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private readonly cb: DiveTabCallbacks;
  private readonly auth: SupabaseAuthController;
  private readonly authBar: OnlineAuthBar;
  private serverAuth: ServerAuthInfo;
  private authBusy = false;
  private onlineExpanded: boolean;
  private serverUrlDraft: string;
  private joinCodeDraft = '';
  private onlineError = '';
  private onlineNotice = '';
  private invalidOnlineField: 'url' | 'code' | null = null;
  private invitedTargets = new Set<string>();
  private queueMode: QueueModeId = 'trios';
  private kitSlot: WornSlotName = 'weapon';
  /** The Contracts sub-view (list + ledger), built the first time C opens it. */
  private contractsView: ContractsTabView | null = null;
  /** The Dive frame around the Contracts view: banner and step chips on top, the view below, V and the Dive button in its footer. */
  private contractsFrame: { frame: HTMLElement; head: HTMLElement; foot: HTMLElement } | null = null;
  private shown = false;
  private lastDiscoveredUrl = '';
  private lastSig = '';
  private flow: DiveFlow = { step: 'party', sub: 'kit' };
  private intro = false;

  constructor(backend: MetaBackend, cb: DiveTabCallbacks) {
    this.backend = backend;
    this.cb = cb;
    this.onlineExpanded = cb.autoOpenOnline;
    this.serverUrlDraft = cb.defaultServerUrl;
    this.auth = cb.auth ?? new SupabaseAuthController();
    this.serverAuth = cb.initialServerAuth ?? { mode: 'local_token', supabaseUrl: null, supabaseAnonKey: null, httpOrigin: '' };
    let initializing = true;
    this.authBar = new OnlineAuthBar(this.auth, {
      onStatusChange: (opts) => {
        this.authBar.setBusy(Boolean(opts.busy));
        if (opts.error) {
          this.onlineError = opts.error;
          this.onlineNotice = '';
        } else if (opts.notice) {
          this.onlineNotice = opts.notice;
          this.onlineError = '';
        }
        if (!initializing) this.cb.onAuthChanged?.();
        this.lastSig = '';
        if (!initializing) this.render(this.backend.getSnapshot(), this.flow);
      },
      onVerifiedChange: (verified) => {
        if (this.backend.getSnapshot().save.verifiedRaider !== verified) {
          this.backend.setVerifiedRaider(verified);
        }
        if (!initializing) this.cb.onAuthChanged?.();
      },
      onAuthenticated: async () => {
        const targetUrl = (this.serverUrlDraft || this.backend.getSnapshot().serverUrl).trim();
        if (targetUrl && this.cb.onConnectWithAuth) {
          await this.cb.onConnectWithAuth({ serverUrl: targetUrl });
        }
      },
      onSignedOut: () => {
        this.backend.disconnectOnline();
        this.cb.onAuthChanged?.();
      },
    });
    if (this.serverAuth.mode === 'supabase') {
      this.authBar.setServerAuth(this.serverAuth);
    }
    initializing = false;
    this.element = el('div', 'meta-page meta-dive-hall-page');
    this.element.addEventListener('click', (e) => this.onClick(e));
    if (cb.autoOpenOnline && !cb.onDiscoverAuth) void this.maybeDiscoverAuth(this.serverUrlDraft);
  }

  getServerUrl(): string {
    return this.serverUrlDraft || this.backend.getSnapshot().serverUrl;
  }

  syncServerAuth(info: ServerAuthInfo): void {
    this.serverAuth = info;
    this.authBar.setServerAuth(info);
    this.lastSig = '';
  }

  setAuthBusy(busy: boolean): void {
    this.authBusy = busy;
    this.authBar.setBusy(busy);
    this.lastSig = '';
  }

  setOnlineError(err: string): void {
    this.onlineError = err;
    if (err) this.onlineNotice = '';
    this.lastSig = '';
  }

  setOnlineNotice(notice: string): void {
    this.onlineNotice = notice;
    if (notice) this.onlineError = '';
    this.lastSig = '';
  }

  invalidate(): void {
    this.lastSig = '';
  }

  /** The tab was just opened: play the banner slam on the next render. */
  markShown(): void {
    this.intro = true;
    this.lastSig = '';
  }

  /** The shell shows or hides the Dive tab: the Contracts sub-view listens for keys only while it is on screen. */
  setActive(on: boolean): void {
    this.shown = on;
    this.contractsView?.setActive(on && this.flow.sub === 'contracts');
  }

  selectContract(cadence: 'daily' | 'weekly', id: string): void {
    this.contractsView?.selectContract(cadence, id);
  }

  /**
   * Contracts sub-view: the ListLedgerView sits inside the Dive frame. The banner and step chips stay on top;
   * the footer keeps V and the one amber Dive button (SPEC-0015 AC-7). Esc goes back to the step you came from.
   */
  private renderContracts(snap: MetaSnapshot, flow: DiveFlow): void {
    if (!this.contractsView) {
      this.contractsView = new ContractsTabView(this.backend, {
        open: (target) => this.cb.onSwitchTab(typeof target === 'string' ? (target as MetaTabId) : (target.tab as MetaTabId)),
        back: () => this.cb.onFlowChange(back(this.flow)),
        isBlocked: () => this.cb.isBlocked?.() ?? false,
      });
    }
    const view = this.contractsView;
    if (!this.contractsFrame) {
      const frame = el('div', 'hub-frame');
      const head = el('header', 'hub-head');
      const body = el('div', 'hub-body');
      const foot = el('div', 'hub-contracts-foot');
      body.append(view.element);
      frame.append(head, body);
      view.setFooterExtra(foot);
      this.contractsFrame = { frame, head, foot };
    }
    const { frame, head, foot } = this.contractsFrame;
    const ctx = this.buildCtx(snap);
    frame.dataset.step = flow.step;
    frame.dataset.sub = 'contracts';
    head.innerHTML = bannerHtml(false) + chipsHtml(flow, ctx);
    foot.innerHTML = promptHtml('V', 'Vault &amp; Kit', 'data-act="vault"', 'paper') + diveButtonHtml(flow, ctx);
    view.setBackLabel(`Back to ${{ party: 'party', map: 'map', dive: 'the recap' }[flow.step]}`);
    if (this.element.firstElementChild !== frame) this.element.replaceChildren(frame);
    view.setActive(this.shown);
    view.render(snap);
    this.lastSig = '';
  }

  private async maybeDiscoverAuth(url: string, sameHostOnly = false): Promise<void> {
    const clean = url.trim();
    if (!clean || clean === this.lastDiscoveredUrl) return;
    if (sameHostOnly && typeof window !== 'undefined' && !clean.includes(window.location.host)) return;
    this.lastDiscoveredUrl = clean;
    const info = this.cb.onDiscoverAuth ? await this.cb.onDiscoverAuth(clean) : await this.auth.discoverServerAuth(clean);
    this.syncServerAuth(info);
    this.render(this.backend.getSnapshot(), this.flow);
  }

  /** The online panel is drawn on Party and on Party · Kit check only (SPEC-0015 §3.3). */
  private onlinePanelShown(flow: DiveFlow): boolean {
    return flow.step === 'party' && flow.sub !== 'contracts';
  }

  hasOpenSubModal(): boolean {
    return this.onlineExpanded && this.onlinePanelShown(this.flow);
  }

  /** Esc: collapse the online panel first, only when it is drawn and open. Returns true if it closed something. */
  closeSubModal(): boolean {
    if (!this.hasOpenSubModal()) return false;
    this.onlineExpanded = false;
    this.lastSig = '';
    this.render(this.backend.getSnapshot(), this.flow);
    return true;
  }

  private buildCtx(snap: MetaSnapshot): DiveCtx {
    const mapDef = MAP_DEFS.find((m) => m.id === snap.activeMap) ?? MAP_DEFS[0];
    const me = snap.squad.find((m) => m.name === snap.save.callsign);
    return {
      backend: this.backend,
      snap,
      queueMode: this.queueMode,
      mapDef,
      me,
      lockedByLeader: snap.mode === 'online' && snap.squad.length > 1 && Boolean(me && !me.leader),
      needsVerified: Boolean(mapDef.verifiedRaiderRequired && snap.mode === 'online' && !snap.save.verifiedRaider),
    };
  }

  render(snap: MetaSnapshot, flow: DiveFlow): void {
    this.flow = flow;
    if (flow.sub === 'contracts') return this.renderContracts(snap, flow);
    this.contractsView?.setActive(false);
    const connected = snap.connectionStatus === 'connected' || snap.connectionStatus === 'in_raid' || snap.connectionStatus === 'reconnecting_raid';
    if (snap.mode === 'online' && snap.squadPreset) {
      const meSync = snap.squad.find((m) => m.name === snap.save.callsign);
      const isNonLeaderSync = snap.squad.length > 1 && Boolean(meSync && !meSync.leader);
      if (isNonLeaderSync) {
        if (snap.squadPreset.endsWith('_solos')) this.queueMode = 'solos';
        else if (snap.squadPreset.endsWith('_trios')) this.queueMode = 'trios';
      }
    }
    if (!connected) {
      this.invitedTargets.clear();
    } else {
      const squadSet = new Set(snap.squad.map((m) => m.name.toLowerCase()));
      const onlineSet = new Set(snap.onlineRaiders.map((n) => n.toLowerCase()));
      for (const t of [...this.invitedTargets]) {
        if (squadSet.has(t) || !onlineSet.has(t)) this.invitedTargets.delete(t);
      }
    }

    const sig = JSON.stringify({
      f: [flow.step, flow.sub, this.kitSlot],
      m: snap.mode,
      cs: snap.connectionStatus,
      rev: snap.save.rev,
      xp: snap.save.xp,
      lv: snap.save.level,
      cls: snap.save.classId,
      clv: Object.values(snap.save.classes ?? {}).map((c) => `${c.classId}:${c.level}:${c.xp}`),
      vr: snap.save.verifiedRaider,
      skin: resolveEquippedSkinId(snap.save.classId, snap.save.equippedSkins),
      map: snap.activeMap,
      sp: snap.squadPreset ?? '',
      qm: this.queueMode,
      fill: snap.fillSquad,
      bots: snap.botConfig,
      sq: snap.squad,
      inv: snap.invites,
      onl: snap.onlineRaiders,
      q: [snap.queueSquads, snap.queueSecondsLeft],
      st: [snap.stats.brokenSlots, snap.stats.gearScore, snap.stats.riskGold, snap.stats.encumbrance],
      oe: this.onlineExpanded,
      am: this.serverAuth.mode,
      ab: this.authBusy,
      err: this.onlineError || snap.lastError,
      not: this.onlineNotice,
      uid: this.auth.getSession()?.user.id ?? null,
      invF: this.invalidOnlineField,
      invOut: [...this.invitedTargets].sort(),
      c: snap.contracts.map((x) => `${x.def.id}:${x.progress}:${x.claimed}:${x.accepted}`),
      rr: snap.rerollUsedToday,
    });
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const focusSel = this.focusSelector();
    const ctx = this.buildCtx(snap);
    const view = this.buildView(ctx, flow);
    const intro = this.intro;
    this.intro = false;

    const sub = flow.sub;
    const backVerb = view.backVerb ?? (flow.step === 'dive' ? 'Back to map' : 'Back to party');
    const frame = el('div', 'hub-frame');
    frame.dataset.step = flow.step;
    frame.dataset.sub = sub ?? '';
    const hero = ctx.snap.save.classId;
    const stage = sub === 'kit' ? `<figure class="kit-stage">
      <img src="${heroSplashUrl(hero)}" alt="" draggable="false">
      <figcaption><span>Level ${ctx.snap.save.level}</span><strong>${esc(this.backend.catalog.classes[hero].label)}</strong></figcaption>
    </figure>` : '';
    frame.innerHTML = `<header class="hub-head">${bannerHtml(intro)}${chipsHtml(flow, ctx)}</header>
      ${stage}
      <section class="hub-list" aria-label="${flow.step}">${view.list}</section>
      <section class="hub-aux"${view.aux ? '' : ' hidden'}>${view.aux ?? ''}</section>
      <div class="hub-side"><article class="rc-ledger hub-ledger" aria-live="polite">${view.ledger}</article></div>
      <footer class="rc-prompts hub-prompts">${promptsHtml(flow, ctx, canBack(flow), backVerb)}</footer>`;
    if (view.side) frame.querySelector('.hub-side')?.prepend(view.side);

    this.element.replaceChildren(frame);
    if (focusSel) (this.element.querySelector(focusSel) as HTMLElement | null)?.focus({ preventScroll: true });
  }

  private buildView(ctx: DiveCtx, flow: DiveFlow): StepView {
    if (flow.sub === 'kit') {
      const kit = buildKitCheck(ctx.snap, this.backend, this.kitSlot);
      kit.side = this.buildOnlinePanel(ctx.snap);
      return kit;
    }
    if (flow.step === 'map') return buildMapStep(ctx);
    if (flow.step === 'dive') return buildRecap(ctx);
    const view = buildParty(ctx);
    view.side = this.buildOnlinePanel(ctx.snap);
    return view;
  }

  private focusSelector(): string | null {
    const active = document.activeElement as HTMLElement | null;
    if (!active || !this.element.contains(active)) return null;
    if (active.id) return `#${CSS.escape(active.id)}`;
    for (const key of FOCUS_KEYS) {
      const v = active.getAttribute(key);
      if (v !== null) return `[${key}="${CSS.escape(v)}"]`;
    }
    return null;
  }

  /** The Dive button, Enter on step 3 and a click all go through here. */
  launch(): void {
    const snap = this.backend.getSnapshot();
    const ctx = this.buildCtx(snap);
    if (ctx.needsVerified) return;
    if (!snap.save.worn.weapon || !snap.save.worn.body) this.backend.ensureCharterStarterKit();
    if (snap.mode === 'online') {
      this.backend.setQueueReady(!ctx.me?.ready, `${ctx.mapDef.id}_${this.queueMode}`);
    } else {
      this.cb.onLaunchClass(serverClassToPlayer(snap.save.classId), {
        ...snap.botConfig,
        squadSize: this.queueMode === 'solos' ? 1 : 3,
      });
    }
  }

  private refresh(): void {
    this.lastSig = '';
    this.render(this.backend.getSnapshot(), this.flow);
  }

  private onClick(e: MouseEvent): void {
    const target = e.target as HTMLElement | null;
    const hit = (sel: string) => target?.closest<HTMLElement>(sel) ?? null;
    if (hit('#dive-quick-btn')) return this.launch();
    const snap = this.backend.getSnapshot();
    const ctx = this.buildCtx(snap);

    const slot = hit('[data-kit-slot]');
    if (slot?.dataset.kitSlot) this.kitSlot = slot.dataset.kitSlot as WornSlotName;
    const subBtn = hit('[data-dive-sub]');
    if (subBtn?.dataset.diveSub) return this.cb.onFlowChange(openSub(this.flow, subBtn.dataset.diveSub as 'kit' | 'contracts'));
    if (slot) return this.refresh();
    const stepBtn = hit('[data-dive-step]');
    if (stepBtn?.dataset.diveStep) return this.cb.onFlowChange(goStep(this.flow, stepBtn.dataset.diveStep as DiveStep));

    const act = hit('[data-act]')?.dataset.act;
    if (act === 'back') return this.cb.onFlowChange(back(this.flow));
    if (act === 'prev') return this.cb.onFlowChange(prevStep(this.flow));
    if (act === 'next') return this.cb.onFlowChange(nextStep(this.flow));
    if (act === 'vault') return this.cb.onSwitchTab('inventory');
    if (act === 'class-overview') return this.cb.onChangeClassStep();
    if (act === 'leave-squad') {
      this.backend.leaveSquad();
      return;
    }

    const hero = hit('[data-hero]')?.dataset.hero;
    if (hero) {
      if (snap.save.classId !== hero) this.backend.switchHeroClass(hero as MetaSnapshot['save']['classId']);
      return;
    }
    const queue = hit('[data-queue]')?.dataset.queue as QueueModeId | undefined;
    if (queue) {
      if (ctx.lockedByLeader) return;
      this.queueMode = queue;
      if (snap.mode === 'online') this.backend.setActiveMap(ctx.mapDef.id);
      return this.refresh();
    }
    if (hit('[data-fill]')) {
      const el0 = hit('[data-fill]') as HTMLButtonElement;
      if (!el0.disabled) this.backend.setFillSquad(el0.getAttribute('aria-checked') !== 'true');
      return;
    }
    const mapId = hit('[data-map]')?.dataset.map;
    if (mapId) {
      if (ctx.lockedByLeader) return;
      this.backend.setActiveMap(mapId);
      this.cb.onMapChange(mapId);
      return;
    }
    const cfg = snap.botConfig;
    const allies = hit('[data-allies]')?.dataset.allies;
    if (allies !== undefined) return this.backend.setBotConfig({ ...cfg, allyCount: Number(allies) });
    const rivals = hit('[data-rivals]')?.dataset.rivals;
    if (rivals !== undefined) return this.backend.setBotConfig({ ...cfg, rivalCount: Number(rivals) });
    const skill = hit('[data-skill]')?.dataset.skill;
    if (skill) return this.backend.setBotConfig({ ...cfg, difficulty: skill as typeof cfg.difficulty });

  }

  private buildOnlinePanel(snap: MetaSnapshot): HTMLElement {
    return buildDiveOnlinePanel({
      backend: this.backend,
      snap,
      authBar: this.authBar,
      serverAuth: this.serverAuth,
      onlineExpanded: this.onlineExpanded,
      serverUrlDraft: this.serverUrlDraft,
      joinCodeDraft: this.joinCodeDraft,
      authBusy: this.authBusy,
      onlineError: this.onlineError,
      onlineNotice: this.onlineNotice,
      invalidOnlineField: this.invalidOnlineField,
      invitedTargets: this.invitedTargets,
      onToggleExpanded: () => {
        this.onlineExpanded = !this.onlineExpanded;
        if (this.onlineExpanded) void this.maybeDiscoverAuth(this.serverUrlDraft || snap.serverUrl, true);
        this.refresh();
      },
      onServerUrlInput: (val) => {
        this.serverUrlDraft = val;
      },
      onJoinCodeInput: (val) => {
        this.joinCodeDraft = val;
      },
      onClearValidation: () => {
        if (this.onlineError) {
          this.onlineError = '';
          this.invalidOnlineField = null;
        }
      },
      onSubmitConnect: async (serverUrl, joinCode) => {
        if (this.authBusy) return;
        if (!serverUrl) {
          this.onlineError = 'Enter a server URL.';
          this.invalidOnlineField = 'url';
          this.refresh();
          return;
        }
        if (serverUrl !== this.lastDiscoveredUrl) await this.maybeDiscoverAuth(serverUrl);
        if (this.serverAuth.mode !== 'supabase' && !joinCode) {
          this.onlineError = 'Join code is required.';
          this.invalidOnlineField = 'code';
          this.refresh();
          return;
        }
        this.onlineError = '';
        this.onlineNotice = '';
        this.invalidOnlineField = null;
        if (this.cb.onConnectWithAuth) {
          try {
            await this.cb.onConnectWithAuth({ serverUrl, joinCode, ensureGuest: true });
          } catch (err) {
            this.onlineError = err instanceof Error ? err.message : String(err);
            this.refresh();
          }
          return;
        }
        this.backend.connectOnline(serverUrl, snap.save.callsign, joinCode);
      },
      onDisconnect: () => {
        this.onlineError = '';
        this.invalidOnlineField = null;
        this.backend.disconnectOnline();
      },
      onInviteSent: (targetLower) => {
        this.invitedTargets.add(targetLower);
        this.refresh();
      },
    });
  }
}
