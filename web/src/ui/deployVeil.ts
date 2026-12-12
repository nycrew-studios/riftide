// Deploy veil and First Raid Brief (SPEC-0014). The veil is the full-screen moment between pressing Dive and the first
// moment of control: map art under a >= 90 % scrim, a teal banner (map, squad, raiders, count), the brief as five
// "field orders" on one ledger sheet, and Drop now. On hand-over the veil fades over WIPE_MS and the brief lands as a
// card top-left under the squad frames. No countdown ring anywhere; the count is a number on the banner and on the chip.
// Presentation only. A local raid is held by the caller while `held` is true; an online raid is never held.
// A local raid starts the veil explicitly (`raidStarting`, called by `startRaid`), so the hold begins before the first
// sim step. Only a first raid holds (SPEC-0014 §3); later local raids have no load time and hand over at once.
import { readFirstRaidSeen, writeFirstRaidSeen, DEFAULT_KEYBINDS } from '../meta/settingsStore';
import type { KeybindMap, ControlScheme } from '../meta/types';
import { playerClassToServer } from '../meta/catalog';
import { CLASS_META, type PlayerClassId, type PlayerRosterEntry } from '../sim/types';
import { briefKeys, BriefCard, syncBrief } from './deploy/briefCard';
import { briefColumns, BRIEF_COLUMNS, squadLine, squadWord } from './deploy/briefData';
import {
  BriefModel,
  DeployModel,
  formatFinding,
  WIPE_MS,
  type DeployFrame,
  type DeployMode,
} from './deploy/deployModel';
import { heroPortraitUrl } from './art';
import { el, setText } from './hud/dom';
import './deploy/deploy.css';

export {
  BRIEF_FOLD_MS,
  BriefModel,
  DeployModel,
  FIRST_RAID_MIN_MS,
  LOCAL_DROP_S,
  WIPE_MS,
  formatFinding,
} from './deploy/deployModel';
export type { BriefState, DeployFrame, DeployMode, DeployPhase } from './deploy/deployModel';
export { BRIEF_COLUMNS, squadLine, squadWord } from './deploy/briefData';

/** What the veil reads from the HUD state each frame. */
export interface DeployHudState {
  phase: 'pick' | 'playing' | 'extracted' | 'fallen';
  paused: boolean;
  elapsedSec: number;
  mapName: string;
  mapArt?: string;
  heroId: number;
  heroTeam: number;
  players: readonly PlayerRosterEntry[];
  /** Online lobby status (`OnlineLobbyState.status`), or undefined offline. */
  lobbyStatus?: string;
  /** Online squad names other than the local callsign, used before the raid roster exists. */
  lobbySquad?: readonly string[];
  rejoining?: boolean;
  /** The live Rift Storm modifier, when the client knows one (GDD §6.3 live modifiers). None is wired yet. */
  storm?: string | null;
}

export interface DeployVeilOptions {
  /** A local veil switches the hero's input off until hand-over, then seeds the keys still held (movement). */
  input: { setEnabled(on: boolean): void; holdKeys?(codes: Iterable<string>): void };
  touch: boolean;
  isDismissed: () => boolean;
  onDismiss: () => void;
  now?: () => number;
  isFirstRaid?: () => boolean;
  markFirstRaid?: () => void;
}

/**
 * The squadmates of the local hero: every other player on its team, each counted once (#65). The hero is left out by
 * `heroId`, which the HUD takes from the local actor, so the count holds while the hero is downed or spectating.
 */
export function allyEntries(players: readonly PlayerRosterEntry[], heroId: number, heroTeam: number): PlayerRosterEntry[] {
  const seen = new Set<number>();
  const out: PlayerRosterEntry[] = [];
  for (const p of players) {
    if (p.team !== heroTeam || p.actorId === heroId || seen.has(p.actorId)) continue;
    seen.add(p.actorId);
    out.push(p);
  }
  return out;
}

/** Allies of the hero's team (names). Pure, for the banner. */
export function allyNames(players: readonly PlayerRosterEntry[], heroId: number, heroTeam: number): string[] {
  return allyEntries(players, heroId, heroTeam).map((p) => p.name.replace(/^\[BOT\]\s*/i, ''));
}

/** Keys that never count as "any key" for Drop now or as move/attack input. */
const IGNORED_KEYS = new Set(['Escape', 'F1', 'F3', 'F5', 'F11', 'F12', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'CapsLock']);

export class DeployVeil {
  readonly element: HTMLElement;
  readonly brief: BriefCard;
  readonly briefModel = new BriefModel();

  private readonly opts: DeployVeilOptions;
  private readonly nowFn: () => number;
  private readonly artEl: HTMLImageElement;
  private readonly panorama = el('div', 'hud-veil__panorama');
  private readonly bannerEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly leadEl: HTMLElement;
  private readonly countEl: HTMLElement;
  private numEl: HTMLElement | null = null;
  private readonly ordersEl: HTMLElement;
  private readonly portrait = el('img');
  private readonly ordersTitle = el('div', 'rc-ledger__kicker');
  private readonly dropBtn: HTMLButtonElement;
  private readonly dropLabel: HTMLElement;
  private readonly chipEl: HTMLElement;

  private model: DeployModel | null = null;
  private mode: DeployMode = 'local';
  private handedOver = false;
  private raids = 0;
  private shown = false;
  private prevPlaying = false;
  private prevPending = false;
  /** Keys down now (capture phase), so hand-over can give them to `Input`, which never saw their keydown. */
  private readonly downKeys = new Set<string>();
  /** Local pause: the count freezes. `pausedMs` is the total time spent paused, `pauseStart` the open pause. */
  private pausedMs = 0;
  private pauseStart: number | null = null;
  private lastArt = '';
  private lastCountKind = '';
  private holdNow = false;
  private lastState: DeployHudState | null = null;

  constructor(opts: DeployVeilOptions) {
    this.opts = opts;
    this.nowFn = opts.now ?? (() => performance.now());
    this.element = el('section', 'hud-veil');
    this.element.id = 'deploy-veil';
    this.element.hidden = true;
    this.element.setAttribute('aria-labelledby', 'deploy-veil-title');

    this.artEl = el('img', 'hud-veil__art');
    this.artEl.alt = '';
    this.artEl.draggable = false;
    this.artEl.hidden = true;
    const scrim = el('div', 'hud-veil__scrim');
    const inner = el('div', 'hud-veil__inner');
    const scene = el('header', 'hud-veil__scene');
    this.panorama.hidden = true;

    this.bannerEl = el('div', 'rc-banner rc-banner--teal hud-veil__banner');
    this.titleEl = el('h1', 'rc-banner__title');
    this.titleEl.id = 'deploy-veil-title';
    const sub = el('span', 'rc-banner__sub');
    this.leadEl = el('span', 'hud-veil__lead');
    this.countEl = el('span', 'hud-veil__count');
    this.countEl.id = 'deploy-veil-count';
    this.countEl.setAttribute('aria-live', 'polite');
    sub.append(this.leadEl, this.countEl);
    const shards = el('span', 'rc-banner__shards');
    shards.setAttribute('aria-hidden', 'true');
    shards.append(el('i', 'rc-shard'), el('i', 'rc-shard'), el('i', 'rc-shard'));
    this.bannerEl.append(this.titleEl, sub, shards);

    this.ordersEl = el('article', 'rc-ledger hud-orders');
    this.ordersEl.id = 'deploy-orders';
    this.ordersEl.setAttribute('aria-label', 'First raid brief');
    const head = el('div', 'rc-ledger__head');
    const stamp = el('span', 'rc-ledger__stamp');
    this.portrait.alt = '';
    this.portrait.draggable = false;
    stamp.append(this.portrait);
    const heading = el('div');
    heading.append(this.ordersTitle, el('h2', 'rc-ledger__title', 'Find loot. Escape through a rift.'));
    const dismiss = el('button', 'hud-orders__dismiss', "Don't show the brief");
    dismiss.type = 'button';
    dismiss.id = 'deploy-dismiss-btn';
    dismiss.addEventListener('click', () => {
      dismiss.blur();
      this.opts.onDismiss();
      this.ordersEl.hidden = true;
    });
    head.append(stamp, heading, dismiss);
    const cols = el('ol', 'hud-orders__cols');
    cols.id = 'deploy-brief';
    for (const col of BRIEF_COLUMNS) {
      const li = el('li', 'hud-orders__col');
      li.dataset.brief = col.id;
      const art = el('img', 'hud-orders__art');
      art.alt = '';
      art.draggable = false;
      li.append(art, briefKeys(col, false), el('b', undefined, col.title), el('span', 'hud-orders__text', col.text));
      cols.append(li);
    }
    this.ordersEl.append(head, cols);

    this.dropBtn = el('button', 'rc-btn rc-btn--primary rc-btn--lg hud-veil__drop');
    this.dropBtn.type = 'button';
    this.dropBtn.id = 'deploy-drop-btn';
    this.dropLabel = el('span', 'hud-veil__label', 'Drop now');
    this.chipEl = el('span', 'hud-veil__btnnum');
    this.chipEl.id = 'deploy-drop-num';
    this.chipEl.setAttribute('aria-hidden', 'true');
    this.dropBtn.append(el('span', 'rc-key', 'Space'), this.dropLabel, this.chipEl);
    this.dropBtn.addEventListener('click', () => this.drop());

    scene.append(this.panorama, this.bannerEl);
    inner.append(scene, this.ordersEl, this.dropBtn);
    this.element.append(this.artEl, scrim, inner);

    this.brief = new BriefCard({
      onToggle: () => this.toggleBrief(),
      onDismiss: () => {
        this.opts.onDismiss();
        this.briefModel.hide();
        this.renderBrief(false);
      },
    });

    this.configureBrief('player', 'wasd', DEFAULT_KEYBINDS, true);
    window.addEventListener('keydown', (e) => this.onKey(e), true);
    window.addEventListener('keyup', (e) => this.downKeys.delete(e.code), true);
    window.addEventListener('blur', () => this.downKeys.clear());
    window.addEventListener('pointerdown', (e) => this.onPointer(e), true);
  }

  /** Keep the same painted portrait and shortcuts from Dive through hand-over. */
  configureBrief(hero: PlayerClassId, scheme: ControlScheme, kb: KeybindMap, twoStage: boolean): void {
    const columns = briefColumns(this.opts.touch, scheme, kb, hero, twoStage);
    syncBrief(this.ordersEl, this.brief.element, columns);
    this.portrait.src = heroPortraitUrl(playerClassToServer(hero));
    setText(this.ordersTitle, CLASS_META[hero].title + ' · First raid');
  }

  /** The sim should be held: a local veil is up. */
  get held(): boolean {
    return this.holdNow;
  }

  /** The veil or its fade is on screen. */
  get active(): boolean {
    return this.model !== null;
  }

  /** Local raids started so far (`raidStarting` calls). Tests and the gates read it to see a new raid. */
  get raidCount(): number {
    return this.raids;
  }

  /**
   * `startRaid` calls this once per local raid, after the sim started and before its first step.
   * `skip`: QA entry points start with no veil. A first raid holds from here on; a later raid has no load time and
   * hands over at once (the brief card lands, no veil).
   */
  raidStarting(opts: { skip?: boolean } = {}): void {
    this.raids++;
    const now = this.clock();
    if (!opts.skip && this.isFirstRaid()) {
      this.begin('local', now);
      return;
    }
    if (this.model) this.end();
    this.landBrief(now);
  }

  /** The veil clock: real time, minus the time the raid spent paused (a local count does not run under the pause menu). */
  private clock(): number {
    const real = this.nowFn();
    return (this.pauseStart ?? real) - this.pausedMs;
  }

  /** Squad word and map name for the top-right plate's mode line (kept after hand-over; SPEC-0014 §8 default). */
  modeParts(s: Pick<DeployHudState, 'players' | 'heroId' | 'heroTeam' | 'mapName'>): { label: string; value: string } {
    return { label: squadWord(allyNames(s.players, s.heroId, s.heroTeam).length), value: s.mapName };
  }

  /** Drop now: skip the count. Ignored while disabled (online, no start time yet). */
  drop(): boolean {
    if (!this.model) return false;
    const ok = this.model.skip(this.clock());
    if (ok && this.lastState) this.update(this.lastState);
    return ok;
  }

  /** F1 or a tap on the card title. */
  toggleBrief(): void {
    this.briefModel.toggle(this.clock());
    this.renderBrief(false);
  }

  /** Any move or attack input folds an open card. */
  noteMoveOrAttack(): void {
    if (this.briefModel.state !== 'open') return;
    this.briefModel.onMoveOrAttack();
    this.renderBrief(false);
  }

  /** The online server gave a start time (ms on the `now` clock). None is sent today. */
  setStartAt(startAtMs: number | null): void {
    this.model?.setStartAt(startAtMs);
  }

  update(s: DeployHudState): void {
    this.lastState = s;
    const mode = this.model ? this.mode : null;
    const real = this.nowFn();
    if (mode === 'local' && s.paused && this.pauseStart === null) this.pauseStart = real;
    else if (this.pauseStart !== null && (!s.paused || mode !== 'local')) {
      this.pausedMs += real - this.pauseStart;
      this.pauseStart = null;
    }
    const now = this.clock();
    const playing = s.phase === 'playing';
    const online = s.lobbyStatus === 'in_raid' || s.lobbyStatus === 'reconnecting_raid';
    const pending = s.phase === 'pick' && s.lobbyStatus === 'in_raid' && !s.rejoining;
    const playEdge = playing && !this.prevPlaying;
    const pendingEdge = pending && !this.prevPending;
    this.prevPlaying = playing;
    this.prevPending = pending;

    // A local raid starts through `raidStarting`; only an online raid is found here, from the lobby state.
    if (!this.model) {
      if (pendingEdge) this.begin('online', now);
      else if (playEdge && online && !s.rejoining) this.landBrief(now);
    }

    let landed = false;
    if (this.model) {
      const aborted =
        this.mode === 'local' ? !playing : s.phase === 'extracted' || s.phase === 'fallen' || (s.phase === 'pick' && !pending);
      if (aborted) {
        this.end();
      } else {
        const f = this.model.update(now, this.mode === 'local' ? true : playing);
        this.holdNow = f.held;
        this.renderVeil(f, s);
        if (f.inputEnabled && !this.handedOver) {
          this.handedOver = true;
          if (this.mode === 'local') {
            this.opts.input.setEnabled(!s.paused);
            if (!s.paused) this.opts.input.holdKeys?.(this.downKeys);
          }
          if (this.opts.markFirstRaid) this.opts.markFirstRaid();
          else writeFirstRaidSeen();
          this.landBrief(now);
          if (this.downKeys.size > 0) this.noteMoveOrAttack(); // a key held through hand-over is a move: it folds the card (AC-6)
          landed = true;
          this.dropBtn.blur();
        }
        if (f.veilGone) this.end();
      }
    }
    if (!playing && this.briefModel.state !== 'hidden') this.briefModel.hide();
    this.briefModel.tick(now, this.opts.touch);
    this.renderBrief(landed);
  }

  private isFirstRaid(): boolean {
    return this.opts.isFirstRaid ? this.opts.isFirstRaid() : !readFirstRaidSeen();
  }

  private begin(mode: DeployMode, now: number): void {
    this.mode = mode;
    this.handedOver = false;
    this.model = new DeployModel({ mode, firstRaid: this.isFirstRaid(), startMs: now });
    this.holdNow = mode === 'local';
    this.lastCountKind = '';
    if (this.panorama.hidden) this.lastArt = ''; // Retry a missing image on the next dive.
    this.shown = false; // shown by the first render, so the veil never flashes the last raid's map
    this.briefModel.hide();
    this.element.hidden = true;
    this.element.style.setProperty('--hud-wipe', `${WIPE_MS}ms`);
    this.element.classList.remove('is-out');
    if (mode === 'local') this.opts.input.setEnabled(false);
  }

  private show(): void {
    this.shown = true;
    this.element.hidden = false;
    this.bannerEl.classList.remove('is-slam');
    void this.bannerEl.offsetWidth; // restart the slam
    this.bannerEl.classList.add('is-slam');
    queueMicrotask(() => {
      if (this.model && !this.dropBtn.disabled) this.dropBtn.focus({ preventScroll: true });
    });
  }

  private end(): void {
    this.model = null;
    this.holdNow = false;
    this.element.hidden = true;
    this.element.classList.remove('is-out');
  }

  private landBrief(now: number): void {
    this.briefModel.land(now, { dismissed: this.opts.isDismissed(), touch: this.opts.touch });
  }

  private renderBrief(landing: boolean): void {
    this.brief.render(this.briefModel.state, landing);
  }

  /** The background stays behind the scrim. Show the same map in the framed header. */
  private setMapArt(url: string): void {
    if (url === this.lastArt) return;
    this.lastArt = url;
    this.artEl.hidden = true;
    this.artEl.removeAttribute('src');
    this.panorama.replaceChildren();
    this.panorama.hidden = !url;
    if (!url) return;

    // A new image cannot display the previous floor while its replacement decodes.
    const view = el('img', 'hud-veil__view');
    view.alt = '';
    view.draggable = false;
    view.hidden = true;
    view.onload = () => {
      if (view.parentElement !== this.panorama) return;
      view.hidden = false;
      this.artEl.src = url;
      this.artEl.hidden = false;
    };
    view.onerror = () => {
      if (view.parentElement === this.panorama) this.panorama.hidden = true;
    };
    this.panorama.append(view);
    view.src = url;
  }

  private renderVeil(f: DeployFrame, s: DeployHudState): void {
    this.setMapArt(s.mapArt ?? '');
    setText(this.titleEl, s.mapName);
    if (!this.shown) this.show();
    const allies = s.players.length > 0 ? allyNames(s.players, s.heroId, s.heroTeam) : [...(s.lobbySquad ?? [])];
    const lead = [squadLine(allies), s.players.length > 0 ? `${s.players.length} raiders` : null, s.storm || null].filter(Boolean).join(' · ');
    setText(this.leadEl, `${lead} · `);

    const kind = f.finding ? 'finding' : 'count';
    if (kind !== this.lastCountKind) {
      this.lastCountKind = kind;
      if (kind === 'count') {
        this.numEl = el('b');
        this.countEl.replaceChildren(document.createTextNode('dropping in '), this.numEl, document.createTextNode(' s'));
      } else {
        this.numEl = null;
        this.countEl.replaceChildren();
      }
    }
    if (f.finding) setText(this.countEl, `Finding raid… ${formatFinding(f.elapsedMs)}`);
    else if (this.numEl) setText(this.numEl, String(f.countS ?? 0));
    // One number for the banner and the chip, always.
    this.chipEl.hidden = f.finding;
    if (!f.finding) setText(this.chipEl, String(f.countS ?? 0));

    this.dropBtn.disabled = !f.canDrop;
    setText(this.dropLabel, f.canDrop || !f.finding ? 'Drop now' : 'Waiting for raid');
    this.ordersEl.hidden = this.opts.isDismissed();
    this.element.classList.toggle('is-out', f.phase !== 'veil');
  }

  private onKey(e: KeyboardEvent): void {
    if (e.code === 'F1') {
      if (this.briefModel.state === 'hidden') return;
      e.preventDefault();
      this.toggleBrief();
      return;
    }
    if (IGNORED_KEYS.has(e.code)) return;
    this.downKeys.add(e.code);
    if (this.model && !this.handedOver) {
      // Space is Drop now; on the first-raid hold any key skips it. The keydown never reaches the game; if the key is
      // still down at hand-over, `Input` gets it then (`holdKeys`). After hand-over keys are never swallowed.
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) this.drop();
      return;
    }
    if (!e.repeat) this.noteMoveOrAttack();
  }

  private onPointer(e: PointerEvent): void {
    if (this.model || this.briefModel.state !== 'open') return;
    const t = e.target;
    if (t instanceof Node && this.brief.element.contains(t)) return;
    this.noteMoveOrAttack();
  }
}
