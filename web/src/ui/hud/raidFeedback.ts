// SPEC-0017: routes the sim's refusal and end events to the HUD. A refusal pins a toast above the control the player used (and shakes
// it); an end event (revive, search, tear) tells the action bar how its action ended. main.ts's `processEvents` only calls in here,
// and nothing here shows a centre banner. The client remembers which control sent a press (a belt index, a raid action) because
// the sim's event does not say.
import { CMD, RAID_OP, WORN_SLOT, type PlayerRosterEntry, type SimEvent } from '../../sim/types';
import type { ActionTracker } from './actionModel';
import { channelCause, reviveCause, reviveCauseDowned, searchCause } from './actionModel';
import type { KitRole } from './kitModel';
import { commandRole } from './moveRoles';
import type { RefusalToasts } from './refusalToast';
import { cooldownReasonText, dropText, itemRefusalText, MANA_TEXT, STAMINA_TEXT } from './refusalReasons';

/** The HUD pieces the router needs: a narrow slice of `RaidHud`, so a test can stand in for it. */
export interface FeedbackHud {
  readonly kitBar: { element: HTMLElement; plateEl(role: KitRole): HTMLElement; cellEl(role: KitRole): HTMLElement; skillName(role: KitRole): string };
  readonly tacticalBelt: { element: HTMLElement; cellEl(i: number): HTMLElement; tileEl(i: number): HTMLElement | null };
  readonly promptEl: HTMLElement;
  readonly refusals: Pick<RefusalToasts, 'pin'>;
  readonly actionStack: Pick<ActionTracker, 'noteEnd'> & { reviverName: string | null };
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
}

interface RaidOpMemo {
  op: number;
  place: number;
  index: number;
  slot: number;
}

interface Target {
  anchor: HTMLElement;
  flash?: HTMLElement | null;
  belt: boolean;
  side: boolean;
}

export class RaidFeedback {
  private beltPress: number | null = null;
  private lastOp: RaidOpMemo | null = null;

  constructor(private readonly d: RaidFeedbackDeps) {}

  /** The client sends a belt press (keys 1-4 or a tap): the next TONIC refusal pins to this slot. */
  noteBeltPress(index: number): void {
    this.beltPress = index;
  }

  /** The client sends a `RaidOp`: the next `EV_ITEM_REFUSED` pins to the control it came from. */
  noteRaidOp(op: number, place: number, index: number, slot: number): void {
    this.lastOp = { op, place, index, slot };
  }

  // ---- refusals -------------------------------------------------------------------------------------------------

  /** `EV_ITEM_REFUSED` (the hero's): the reason pinned above the control the raid action came from. */
  itemRefused(ev: SimEvent): void {
    const target = this.opTarget();
    const text = itemRefusalText(ev.detail, { className: this.d.className(), belt: target.belt });
    if (text) this.pin(target, text);
  }

  /** `EV_COMMAND_DROPPED` (the hero's): only EMPTY, FULL_HEALTH, DOWNED and BUSY are presented. */
  commandDropped(ev: SimEvent): void {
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
    if (cmd === CMD.TONIC) {
      const i = this.beltPress ?? 0;
      this.beltPress = null;
      return this.beltTarget(i);
    }
    const role = commandRole(cmd);
    if (role) return this.roleTarget(role);
    return moveId >= 0 ? this.moveTarget(moveId) : this.fallbackTarget();
  }

  /** A refused raid action: the control it was sent from (belt tile, loot or satchel slot, the interact prompt). */
  private opTarget(): Target {
    const m = this.lastOp;
    if (!m) return this.fallbackTarget();
    if (m.op === RAID_OP.USE_UTILITY) {
      const i = m.index - WORN_SLOT.UTILITY_1;
      if (i >= 0 && i < 4) return this.beltTarget(i);
    }
    if (m.op === RAID_OP.TEAR || m.op === RAID_OP.OPEN || m.op === RAID_OP.REVIVE || m.op === RAID_OP.INTERACT) {
      return { anchor: this.d.hud.promptEl, belt: false, side: false };
    }
    const loc = this.opLoc(m);
    const el = loc ? this.d.root.querySelector<HTMLElement>(`[data-loc="${loc}"]`) : null;
    return el ? { anchor: el, belt: false, side: false } : this.fallbackTarget();
  }

  private opLoc(m: RaidOpMemo): string | null {
    switch (m.op) {
      case RAID_OP.TAKE:
        return `container:${m.slot}`;
      case RAID_OP.EQUIP:
      case RAID_OP.DROP:
        return m.place === 2 ? `bag:${m.index}` : null;
      case RAID_OP.SPLIT:
      case RAID_OP.MERGE:
        return `bag:${m.slot}`;
      default:
        return null;
    }
  }

  // ---- ends: how an action ended, for the action bar --------------------------------------------------------------------

  /** `EV_REVIVE` where the hero is the one being revived: remember who, for "Being revived · by Sera". */
  reviveStart(ev: SimEvent): void {
    if (ev.other === this.d.heroId()) this.d.hud.actionStack.reviverName = this.nameOf(ev.actor);
  }

  /** `EV_REVIVE_END`: the reviver's bar or the downed side's bar, interrupted with its cause, done, or cleared. */
  reviveEnd(ev: SimEvent): void {
    const hero = this.d.heroId();
    const stack = this.d.hud.actionStack;
    if (ev.actor === hero) {
      const cause = reviveCause(ev.detail);
      if (ev.detail === 0) stack.noteEnd('reviving', { kind: 'done' });
      else if (cause) stack.noteEnd('reviving', { kind: 'interrupted', label: 'Interrupted', what: cause });
      else stack.noteEnd('reviving', { kind: 'clear' });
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
    if (ev.actor !== heroId || ev.detail === 0) return;
    const cause = channelCause(ev.detail);
    this.d.hud.actionStack.noteEnd('extract', cause ? { kind: 'interrupted', label: 'Extraction reset', what: cause } : { kind: 'clear' });
  }

  private nameOf(actorId: number): string {
    return this.d.roster().find((p) => p.actorId === actorId)?.name ?? 'Squadmate';
  }
}
