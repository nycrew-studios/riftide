// Downed & revive presentation numbers and banner text (docs/specs/0001-downed-and-revive-feel.md §3.2, AC-4, AC-5).
// Pure: no three.js, no DOM, so the unit spec can pin it. The enums mirror combat_core/include/combat/downed.h.

/** The revive channel: 5 s at 60 Hz (down.revive_ticks in combat_core/src/downed.cpp). */
export const REVIVE_CHANNEL_TICKS = 300;

/** How close a standing player must be to revive a downed one (down.revive_reach_m; any player, a stranger too). */
export const REVIVE_REACH_M = 2.0;

/** A revive that has run past its channel by this much is over even with no REVIVE_END (the sim sends none when
 *  the reviver leaves mid-channel, or a predicted REVIVE is refused online). */
export const REVIVE_STALE_MARGIN_TICKS = 60;

/** Whether a revive started at `startTick` is still on screen at `tick`. */
export function reviveLive(startTick: number, tick: number): boolean {
  return tick >= startTick && tick - startTick <= REVIVE_CHANNEL_TICKS + REVIVE_STALE_MARGIN_TICKS;
}

/** Fill of the revive ring in [0, 1]: elapsed ticks over the channel (AC-4). */
export function reviveFill(elapsedTicks: number, channelTicks = REVIVE_CHANNEL_TICKS): number {
  if (!(channelTicks > 0)) return 0;
  return Math.min(1, Math.max(0, elapsedTicks / channelTicks));
}

// REVIVE_END's detail (ReviveEnd). REVIVE_DONE (0) is the only success.
const REVIVE_CUT_BY_DETAIL: Record<number, string> = {
  1: 'RELEASED',
  2: 'HIT',
  3: 'MOVED',
  4: 'COMMAND',
  5: 'OUT OF REACH',
  6: 'REVIVER WENT DOWN',
  7: 'TARGET GONE',
};

/** The banner for an interrupted revive, naming the cause (AC-5 style); null when the channel completed. */
export function reviveEndBanner(detail: number): string | null {
  if (detail === 0) return null;
  const cause = REVIVE_CUT_BY_DETAIL[detail];
  return cause ? `REVIVE INTERRUPTED · ${cause}` : 'REVIVE INTERRUPTED';
}

/** The truthful down-out banner (AC-5). DownOut detail: finished 0, bled_out 1, squad_out 2, raid 3, gave_up 4. */
export function downOutBanner(detail: number, killerName: string | null): string {
  switch (detail) {
    case 0:
      return `FINISHED BY ${(killerName ?? 'AN ENEMY').toUpperCase()}`;
    case 1:
      return 'BLED OUT · SAFE POCKET ITEMS SECURED';
    case 3:
      return 'RAID OVER · SAFE POCKET ITEMS SECURED';
    case 4:
      return 'GAVE UP · SAFE POCKET ITEMS SECURED';
    default:
      return 'DOWN OUT · SAFE POCKET ITEMS SECURED';
  }
}
