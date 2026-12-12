// SPEC-0017: routes the sim's refusal and end events to the HUD. A refusal pins a toast above the control the player used (and shakes
// it); an end event (revive, search, tear) tells the action bar how its action ended. main.ts's `processEvents` only calls in here,
// and nothing here shows a centre banner. The client remembers which control sent a press (a belt index, a raid action) because
// the sim's event names only the op (`EV_ITEM_REFUSED.value`): a short per-op memo keeps the place of each send.
import { buildConsumableBelt, lastBeltUseIndex } from '../../sim/consumables';
import { ITEM_REFUSAL } from '../../sim/refusalCodes';
import { CMD, RAID_OP, WORN_SLOT, type HeroInventoryInfo, type PlayerRosterEntry, type SimEvent } from '../../sim/types';
import type { ActionTracker } from './actionModel';
import { channelCause, reviveCause, reviveCauseDowned, searchCause } from './actionModel';
import type { KitRole } from './kitModel';
import { commandRole, isEdgeCommand } from './moveRoles';
import type { RefusalToasts } from './refusalToast';
import { BELT_WRONG_SLOT_TEXT, cooldownReasonText, dropText, itemRefusalText, MANA_TEXT, STAMINA_TEXT } from './refusalReasons';

/** The HUD pieces the router needs: a narrow slice of `RaidHud`, so a test can stand in for it. */
export interface FeedbackHud {
  readonly kitBar: { element: HTMLElement; plateEl(role: KitRole): HTMLElement; cellEl(role: KitRole): HTMLElement; skillName(role: KitRole): string };
  readonly tacticalBelt: { element: HTMLElement; cellEl(i: number): HTMLElement; tileEl(i: number): HTMLElement | null };
  readonly promptEl: HTMLElement;
  readonly refusals: Pick<RefusalToasts, 'pin'>;
  readonly actionStack: Pick<ActionTracker, 'noteEnd'> & { reviverName: string | null; revivingTicks?: number | null; beingRevivedTicks?: number | null };
  /** A refused take of a loot Take all batch: true when the loot panel collects it into its one summary (SPEC-0018). */
  absorbTakeRefusal?(detail: number, slot: number): boolean;
}

export interface RaidFeedbackDeps {
  hud: FeedbackHud;
  /** Where raid-action controls (`[data-loc]` tiles) are found. */
  root: ParentNode;
  heroId: () => number;
  /** The hero's current move-name → plate map (`buildMoveRoles`). */
  moveRoles: () => ReadonlyMap<string, KitRole>;
  moveName: (moveId: number) => string;
  roster: () => readonly PlayerRosterEntry[];
  className: () => string;
  touch: boolean;
  /** The hero's inventory, for the name of the belt item a refusal names. */
  inventory?: () => HeroInventoryInfo | null;
  /** The hero's utility cooldown left in frames (the snapshot's `utility`), for "{Item} ready in N.N s". */
  utilityCooldown?: () => number;
  /** Milliseconds, for the memo's expiry; a test passes its own clock. */
  now?: () => number;
}

interface RaidOpMemo {
  op: number;
  place: number;
  index: number;
  slot: number;
  at: number;
}

/** SPEC-0003 §5: the reviver's toast when a stone channel completes, and its mark on an interrupted one. */
export const STONE_USED_TEXT = 'Healing stone used';
export const STONE_KEPT_TEXT = 'Stone kept';

/** A sent op is matched to its refusal for this long (online a refusal arrives a round trip later). */
export const OP_MEMO_MS = 2000;
/** Ops the client sends that never take a pinned refusal: they are not remembered. */
const UNPINNED_OPS: ReadonlySet<number> = new Set([RAID_OP.CLOSE, RAID_OP.SORT, RAID_OP.REVIVE_STOP, RAID_OP.GIVE_UP]);
/** The ops a refusal pins above the interact prompt. */
const PROMPT_OPS: ReadonlySet<number> = new Set([RAID_OP.TEAR, RAID_OP.OPEN, RAID_OP.REVIVE, RAID_OP.INTERACT]);
/** `CANONICAL_WORN_SLOT` index → the satchel's `worn:<name>` loc. */
const WORN_LOC = ['weapon', 'head', 'body', 'hands', 'feet', 'utility_1', 'utility_2', 'utility_3', 'utility_4'];
/** The belt's ops: the belt press memo (`lastBeltUseIndex`) says which tile, so the op memo does not keep them. */
const BELT_OPS: ReadonlySet<number> = new Set([RAID_OP.USE_UTILITY]);

interface Target {
  anchor: HTMLElement;
  flash?: HTMLElement | null;
  belt: boolean;
  side: boolean;
  /** A bag item dropped on a belt slot: a wrong slot reads "Only consumables go on the belt". */
  beltDrop?: boolean;
}

export class RaidFeedback {
  /** Sent ops by (op, place, index, slot), newest last; entries older than `OP_MEMO_MS` expire. */
  private ops: RaidOpMemo[] = [];
  /** The hero's running revive channel uses up a healing stone (EV_REVIVE value2 >= 0). */
  private stoneChannel = false;

  constructor(private readonly d: RaidFeedbackDeps) {}

  private now(): number {
    return this.d.now ? this.d.now() : performance.now();
  }

  /** The client sends a `RaidOp`: a refusal of that op (`EV_ITEM_REFUSED.value`) pins to the control it came from. */
  noteRaidOp(op: number, place: number, index: number, slot: number): void {
    if (UNPINNED_OPS.has(op) || BELT_OPS.has(op)) return;
    const at = this.now();
    this.ops = this.ops.filter((m) => at - m.at <= OP_MEMO_MS && !(m.op === op && m.place === place && m.index === index && m.slot === slot));
    this.ops.push({ op, place, index, slot, at });
  }

  /** The newest live memo of `op`, taken out of the memo; null when none was sent in the last `OP_MEMO_MS`. */
  private takeOp(op: number): RaidOpMemo | null {
    const at = this.now();
    this.ops = this.ops.filter((m) => at - m.at <= OP_MEMO_MS);
    for (let i = this.ops.length - 1; i >= 0; i--) {
      if (this.ops[i].op === op) return this.ops.splice(i, 1)[0];
    }
    return null;
  }

  // ---- refusals -------------------------------------------------------------------------------------------------

  /** `EV_ITEM_REFUSED` (the hero's): the reason pinned above the control the raid action came from. */
  itemRefused(ev: SimEvent): void {
    const memo = BELT_OPS.has(ev.value) || PROMPT_OPS.has(ev.value) ? null : this.takeOp(ev.value);
    if (memo && memo.op === RAID_OP.TAKE && this.d.hud.absorbTakeRefusal?.(ev.detail, memo.slot)) return;
    const target = this.opTarget(ev.value, memo);
    if (target.beltDrop && ev.detail === ITEM_REFUSAL.WRONG_SLOT) {
      this.pin(target, BELT_WRONG_SLOT_TEXT);
      return;
    }
    const text = itemRefusalText(ev.detail, {
      className: this.d.className(),
      belt: target.belt,
      item: target.belt ? this.beltItem() : null,
      cooldownFrames: target.belt ? (this.d.utilityCooldown?.() ?? 0) : 0,
      op: ev.value,
    });
    if (text) this.pin(target, text);
  }

  /** `EV_COMMAND_DROPPED` (the hero's): only EMPTY, FULL_HEALTH, DOWNED and BUSY of a press are presented. */
  commandDropped(ev: SimEvent): void {
    if (!isEdgeCommand(ev.value)) return; // a held LMB while downed is dropped every tick: not a press (finding 1)
    const text = dropText(ev.detail);
    if (!text) return;
    this.pin(this.commandTarget(ev.value, ev.move), text);
  }

  /** `EV_COOLDOWN_BLOCKED`: "{Skill} ready in N.N s" above the plate. */
  cooldownBlocked(ev: SimEvent): void {
    const t = this.moveTarget(ev.move);
    const role = this.d.moveRoles().get(this.d.moveName(ev.move));
    this.pin(t, cooldownReasonText(role ? this.d.hud.kitBar.skillName(role) : 'Skill', ev.value));
  }

  manaBlocked(ev: SimEvent): void {
    this.pin(this.moveTarget(ev.move), MANA_TEXT);
  }

  dodgeFailed(ev: SimEvent): void {
    this.pin(this.moveTarget(ev.move), STAMINA_TEXT);
  }

  private pin(t: Target, text: string): void {
    this.d.hud.refusals.pin(t.anchor, text, { flash: t.flash, side: t.side });
  }

  // ---- where a refusal pins ----------------------------------------------------------------------------------------

  private roleTarget(role: KitRole): Target {
    const kit = this.d.hud.kitBar;
    return { anchor: kit.cellEl(role), flash: kit.plateEl(role), belt: false, side: this.d.touch };
  }

  private beltTarget(index: number): Target {
    const belt = this.d.hud.tacticalBelt;
    return { anchor: belt.cellEl(index), flash: belt.tileEl(index), belt: true, side: false };
  }

  /** No known control: above the kit bar's centre, never the screen's. */
  private fallbackTarget(): Target {
    return { anchor: this.d.hud.kitBar.element, belt: false, side: false };
  }

  private moveTarget(moveId: number): Target {
    const role = this.d.moveRoles().get(this.d.moveName(moveId));
    return role ? this.roleTarget(role) : this.fallbackTarget();
  }

  /** A dropped command: a plate by command, the belt slot by the remembered press, else the move's plate, else the kit bar. */
  private commandTarget(cmd: number, moveId: number): Target {
    if (cmd === CMD.TONIC) return this.beltTarget(Math.max(0, lastBeltUseIndex())); // the belt press memo
    const role = commandRole(cmd);
    if (role) return this.roleTarget(role);
    return moveId >= 0 ? this.moveTarget(moveId) : this.fallbackTarget();
  }

  /** The name of the item on the belt tile last pressed, or null. */
  private beltItem(): string | null {
    const slot = buildConsumableBelt(this.d.inventory?.() ?? null)[lastBeltUseIndex()];
    return slot && slot.kind !== 'empty' ? slot.label : null;
  }

  /** A refused raid action `op`: the control it was sent from (belt tile, loot or satchel slot, the interact prompt). */
  private opTarget(op: number, m: RaidOpMemo | null): Target {
    if (BELT_OPS.has(op)) {
      const i = lastBeltUseIndex();
      return i >= 0 ? this.beltTarget(i) : this.fallbackTarget();
    }
    if (PROMPT_OPS.has(op)) {
      // A stranger revive can be refused with no F prompt up (SPEC-0003): a hidden control has no place to pin to.
      if (op === RAID_OP.REVIVE && this.d.hud.promptEl.classList?.contains('hidden')) return this.fallbackTarget();
      return { anchor: this.d.hud.promptEl, belt: false, side: false };
    }
    if (!m) return this.fallbackTarget();
    const loc = this.opLoc(m);
    const el = loc ? this.d.root.querySelector<HTMLElement>(`[data-loc="${loc}"]`) : null;
    const beltDrop = m.op === RAID_OP.EQUIP && m.slot >= WORN_SLOT.UTILITY_1;
    return el ? { anchor: el, belt: false, side: false, beltDrop } : this.fallbackTarget();
  }

  private opLoc(m: RaidOpMemo): string | null {
    switch (m.op) {
      case RAID_OP.TAKE:
        return `container:${m.slot}`;
      case RAID_OP.EQUIP: // dropped on a worn slot (slot >= 0): pinned on that slot
        if (m.place === 2 && m.slot >= 0) return WORN_LOC[m.slot] ? `worn:${WORN_LOC[m.slot]}` : null;
        return m.place === 2 ? `bag:${m.index}` : null;
      case RAID_OP.DROP:
        return m.place === 2 ? `bag:${m.index}` : null;
      case RAID_OP.UNEQUIP: // dropped on a bag slot (the Safe Pocket's REFUSE_SAFE_SLOT): pinned on that slot
        return m.slot >= 0 ? `bag:${m.slot}` : null;
      case RAID_OP.SPLIT:
      case RAID_OP.MERGE:
        return `bag:${m.slot}`;
      default:
        return null;
    }
  }

  // ---- ends: how an action ended, for the action bar --------------------------------------------------------------------

  /**
   * `EV_REVIVE`: the channel's length (value) for the bar's seconds. Hero revived: remember who, for "Being revived · by
   * Sera". Hero reviving: remember whether the channel uses a healing stone (value2).
   */
  reviveStart(ev: SimEvent): void {
    const hero = this.d.heroId();
    const stack = this.d.hud.actionStack;
    const ticks = ev.value > 0 ? ev.value : null;
    if (ev.other === hero) {
      stack.reviverName = this.nameOf(ev.actor);
      stack.beingRevivedTicks = ticks;
    } else if (ev.actor === hero) {
      stack.revivingTicks = ticks;
      this.stoneChannel = ev.value2 >= 0;
    }
  }

  /** `EV_REVIVE_END`: the reviver's bar or the downed side's bar, interrupted with its cause, done, or cleared. */
  reviveEnd(ev: SimEvent): void {
    const hero = this.d.heroId();
    const stack = this.d.hud.actionStack;
    if (ev.actor === hero) {
      const stone = this.stoneChannel;
      this.stoneChannel = false;
      const cause = reviveCause(ev.detail);
      if (ev.detail === 0) {
        stack.noteEnd('reviving', { kind: 'done' });
        if (stone) this.d.hud.refusals.pin(this.fallbackTarget().anchor, STONE_USED_TEXT, { notice: true });
      } else if (cause) {
        stack.noteEnd('reviving', { kind: 'interrupted', label: 'Interrupted', what: stone ? `${cause} · ${STONE_KEPT_TEXT}` : cause });
      } else stack.noteEnd('reviving', { kind: 'clear' });
    } else if (ev.other === hero) {
      const cause = reviveCauseDowned(ev.detail, this.nameOf(ev.actor));
      if (ev.detail === 0) stack.noteEnd('revived', { kind: 'done' });
      else if (cause) stack.noteEnd('revived', { kind: 'interrupted', label: 'Interrupted', what: cause.what });
      else stack.noteEnd('revived', { kind: 'clear' });
    }
  }

  /** `EV_SEARCH_CLOSE`: a hit, a command or leaving reach stops the search with a cause; the rest clear. */
  searchClose(ev: SimEvent, heroId: number): void {
    if (ev.actor !== heroId) return;
    const cause = searchCause(ev.detail);
    this.d.hud.actionStack.noteEnd('search', cause ? { kind: 'interrupted', label: 'Search stopped', what: cause } : { kind: 'clear' });
  }

  /** `EV_SEAM_CHANNEL_END`: the tear or the group extract was reset (hit, moved, cancelled, stepped out), finished, or cleared. */
  seamChannelEnd(ev: SimEvent, heroId: number): void {
    if (ev.actor !== heroId) return;
    if (ev.detail === 0) {
      this.d.hud.actionStack.noteEnd('extract', { kind: 'done' }); // CHANNEL_DONE: the tear or the extract finished (✓)
      return;
    }
    const cause = channelCause(ev.detail);
    this.d.hud.actionStack.noteEnd('extract', cause ? { kind: 'interrupted', label: 'Extraction reset', what: cause } : { kind: 'clear' });
  }

  private nameOf(actorId: number): string {
    return this.d.roster().find((p) => p.actorId === actorId)?.name ?? 'Squadmate';
  }
}
