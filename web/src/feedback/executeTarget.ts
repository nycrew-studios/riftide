// The execute finisher's target and prompt (SPEC-0001 §3.3, AC-7): holding F on a downed rival within the revive
// reach sends the `execute` raid action, and the sim channels down.execute_ticks under the revive's interrupts. Pure,
// so main.ts only wires it (main.ts is over its line budget) and the unit spec can pin it.

export interface DownedPlayerLike {
  actorId: number;
  name: string;
  team: number;
  downed: boolean;
  alive: boolean;
  x: number;
  z: number;
  /** A revive's progress on this player (0 = none): the sim refuses a finisher while a revive runs. */
  reviveProgress?: number;
}

/** The nearest downed, living player of another team within `reachM` of the hero, or null. The sim refuses a
 *  squadmate (REFUSE_SQUADMATE): a squadmate is revived, never executed. It also refuses a rival under a running
 *  revive (busy; Pablo 2026-12-11), so that rival is not offered. */
export function findNearestDownedRival<T extends DownedPlayerLike>(
  players: ReadonlyArray<T>,
  hero: { x: number; z: number },
  heroId: number,
  heroTeam: number,
  reachM: number
): T | null {
  let best: T | null = null;
  let bestDist = reachM;
  for (const p of players) {
    if (p.actorId === heroId || !p.downed || !p.alive || p.team === heroTeam || (p.reviveProgress ?? 0) > 0) continue;
    const d = Math.hypot(hero.x - p.x, hero.z - p.z);
    if (d <= bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

/** The interact prompt offering the finisher. */
export function executePrompt(name: string): string {
  return `[HOLD F] Finish ${name}`;
}

/** The HUD prompt while the hero's finisher channels, from its 0..1 progress. */
export function executingPrompt(name: string, progress: number): string {
  return `FINISHING ${name.toUpperCase()}… ${Math.round(Math.min(1, Math.max(0, progress)) * 100)}% (HOLD F)`;
}

/**
 * The execute channels in view, from the events (EV.EXECUTE starts one, EV.EXECUTE_END ends it), so the violet ring
 * is kept exactly while its executor channels. A channel past its length plus the stale margin, or on a target no
 * longer downed, is dropped (the sim sends no end when the executor leaves the raid mid-channel).
 */
export class ExecuteChannels {
  private readonly byExecutor = new Map<number, { targetId: number; startTick: number }>();

  constructor(
    private readonly channelTicks: number,
    private readonly staleMarginTicks: number
  ) {}

  public start(executorId: number, targetId: number, tick: number): void {
    this.byExecutor.set(executorId, { targetId, startTick: tick });
  }

  public end(executorId: number): void {
    this.byExecutor.delete(executorId);
  }

  /** Drops channels whose target is no longer downed or that have run past their length; returns the targets left. */
  public refresh(downedIds: ReadonlySet<number>, tick: number): Set<number> {
    for (const [executor, c] of [...this.byExecutor]) {
      const age = tick - c.startTick;
      if (!downedIds.has(c.targetId) || age < 0 || age > this.channelTicks + this.staleMarginTicks) {
        this.byExecutor.delete(executor);
      }
    }
    return new Set([...this.byExecutor.values()].map((c) => c.targetId));
  }

  public clear(): void {
    this.byExecutor.clear();
  }
}
