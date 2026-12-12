// The keys on a downed player (SPEC-0003 §3.3, §3.5; SPEC-0001 §3.2, §3.3). F revives a downed squadmate and finishes a
// downed rival. V (hold) revives a downed stranger, and only while the hero carries the item raid.json
// down.stranger_revive_item names, in the bag or in a utility slot. The client only shows and sends what the sim
// accepts (AC-11); the sim decides. No three.js and no DOM, so the unit specs can pin it.
import { RAID_OP, type HeroInventoryInfo, type PlayerRosterEntry, type RaidStatusInfo } from '../sim/types';
import { executePrompt, findNearestDownedRival } from './executeTarget';

/** The belt: the only worn slots a carried item counts in (SPEC-0003 §3.2, Q5). A gear slot does not count. */
export const CARRY_WORN_SLOTS = ['utility_1', 'utility_2', 'utility_3', 'utility_4'] as const;

/** A key that holds a revive or finisher channel: F (`interact`) or V (`stranger`). */
export type ChannelKey = 'interact' | 'stranger';

/** Whether the hero carries `itemId` in the bag or in a utility slot. */
export function carriesItem(inventory: HeroInventoryInfo | null, itemId: string): boolean {
  if (!inventory) return false;
  if (inventory.bag.some((i) => i.name === itemId && i.count > 0)) return true;
  return CARRY_WORN_SLOTS.some((slot) => inventory.wornItems?.[slot]?.name === itemId);
}

/** Whether the sim accepts the hero's revive on a stranger: no gate (null), or the gate's item carried. */
export function strangerReviveAllowed(inventory: HeroInventoryInfo | null, gateItem: string | null): boolean {
  return gateItem === null || carriesItem(inventory, gateItem);
}

interface Point {
  x: number;
  z: number;
}

/** The nearest downed, living player within `reachM` that `wanted` accepts. A player under a running revive is not
 *  offered: the sim refuses a second reviver (busy). */
function nearestToRevive<T extends PlayerRosterEntry>(
  players: ReadonlyArray<T>,
  hero: Point,
  heroId: number,
  reachM: number,
  wanted: (p: T) => boolean
): T | null {
  let best: T | null = null;
  let bestDist = reachM;
  for (const p of players) {
    if (p.actorId === heroId || !p.downed || !p.alive || (p.reviveProgress ?? 0) > 0 || !wanted(p)) continue;
    const d = Math.hypot(hero.x - p.x, hero.z - p.z);
    if (d <= bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

export function strangerPromptText(keyLabel: string, name: string): string {
  return `[Hold ${keyLabel}] Revive ${name} (stranger)`;
}

export interface ReviveControlDeps {
  /** The hero while it can start a channel: in the raid, not downed, not spectating. Else null. */
  hero(): Point | null;
  heroId(): number;
  heroTeam(): number;
  players(): ReadonlyArray<PlayerRosterEntry>;
  inventory(): HeroInventoryInfo | null;
  raid(): RaidStatusInfo | null;
  reachM: number;
  /** raid.json down.stranger_revive_item; null turns the gate off. */
  strangerItem: string | null;
  send(op: number, targetActorId: number): void;
  banner(text: string, seconds: number, targetId: number): void;
  /** Whether the F (interact) or the V (stranger revive) key or button is down now. */
  keyHeld(key: ChannelKey): boolean;
  /** The label of the bound stranger-revive key ("V"). */
  strangerKeyLabel(): string;
}

export interface DownedPrompts {
  /** The F prompt: a squadmate revive or a finisher. */
  interact: string | null;
  /** The V prompt, only while the hero carries the stone beside a downed stranger. */
  stranger: { name: string; text: string } | null;
}

/** The F and V actions on downed players: who they target, what they send and what the release stops. */
export class ReviveControls {
  /** The key whose press sent the last channel op, until its release. */
  private owner: ChannelKey | null = null;

  constructor(private readonly d: ReviveControlDeps) {}

  private mate(hero: Point): PlayerRosterEntry | null {
    const team = this.d.heroTeam();
    return nearestToRevive(this.d.players(), hero, this.d.heroId(), this.d.reachM, (p) => p.team === team);
  }

  private rival(hero: Point): PlayerRosterEntry | null {
    return findNearestDownedRival(this.d.players(), hero, this.d.heroId(), this.d.heroTeam(), this.d.reachM);
  }

  private stranger(hero: Point): PlayerRosterEntry | null {
    if (!strangerReviveAllowed(this.d.inventory(), this.d.strangerItem)) return null;
    const team = this.d.heroTeam();
    return nearestToRevive(this.d.players(), hero, this.d.heroId(), this.d.reachM, (p) => p.team !== team);
  }

  /** The other key is held on its own channel: a second channel op is refused (busy), so it is not sent. */
  private blocked(key: ChannelKey): boolean {
    return this.owner !== null && this.owner !== key && this.d.keyHeld(this.owner);
  }

  private start(key: ChannelKey, op: number, target: PlayerRosterEntry): void {
    this.d.send(op, target.actorId);
    this.owner = key;
  }

  /** F pressed. True when a downed player took the press (the caller then does nothing else with it). */
  pressInteract(): boolean {
    const hero = this.d.hero();
    if (!hero) return false;
    const mate = this.mate(hero);
    const target = mate ?? this.rival(hero);
    if (!target) return false;
    if (this.blocked('interact')) return true;
    this.start('interact', mate ? RAID_OP.REVIVE : RAID_OP.EXECUTE, target);
    if (mate) this.d.banner(`REVIVING ${mate.name} · HOLD F`, 2.0, mate.actorId);
    return true;
  }

  /** V pressed: a stranger revive, only with a downed stranger in reach and the stone carried. */
  pressStranger(): void {
    const hero = this.d.hero();
    const target = hero ? this.stranger(hero) : null;
    if (!target || this.blocked('stranger')) return;
    this.start('stranger', RAID_OP.REVIVE, target);
    this.d.banner(`REVIVING ${target.name} (STRANGER) · HOLD ${this.d.strangerKeyLabel()}`, 2.0, target.actorId);
  }

  /** The key whose channel the sim reports for the hero, or null. */
  private liveChannel(): ChannelKey | null {
    const rs = this.d.raid();
    if (!rs) return null;
    if (rs.heroRevivingSlot >= 0) {
      const target = this.d.players().find((p) => p.playerSlot === rs.heroRevivingSlot);
      return target && target.team !== this.d.heroTeam() ? 'stranger' : 'interact';
    }
    return (rs.heroExecutingSlot ?? -1) >= 0 ? 'interact' : null;
  }

  /**
   * F or V released: revive_stop ends that key's channel only. It is sent also before the sim reports the channel (a tap
   * shorter than the action's trip): the sim ignores a stop with nothing to stop, and a tap must never finish a rival.
   */
  release(key: ChannelKey): void {
    const stop = this.owner === key || (this.owner === null && this.liveChannel() === key);
    if (this.owner === key) this.owner = null;
    if (stop) this.d.send(RAID_OP.REVIVE_STOP, -1);
  }

  prompts(): DownedPrompts {
    const hero = this.d.hero();
    if (!hero) return { interact: null, stranger: null };
    const mate = this.mate(hero);
    const rival = mate ? null : this.rival(hero);
    const other = this.stranger(hero);
    return {
      interact: mate ? `[HOLD F] Revive ${mate.name}` : rival ? executePrompt(rival.name) : null,
      stranger: other ? { name: other.name, text: strangerPromptText(this.d.strangerKeyLabel(), other.name) } : null,
    };
  }
}
