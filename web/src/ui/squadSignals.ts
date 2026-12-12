import type { KeybindMap } from '../meta/types';

/** SPEC-0027 AC-1. Existing bindings always take priority over the trial shortcut. */
export function helpShortcutAvailable(bindings: Partial<KeybindMap>): boolean {
  return !Object.values(bindings).includes('KeyG');
}

/** Both online actions use one host relay. Mirror kTeamPingMinGapUs in net/team_ping.h. */
export class SquadPingSender {
  private nextSendMs = 0;
  private nextHelpMs = 0;

  constructor(private readonly send: (x: number, z: number) => boolean) {}

  reset(): void {
    this.nextSendMs = this.nextHelpMs = 0;
  }

  // SPEC-0027 AC-1. Other players can displace the marker before the repeat gap ends.
  submitHelp(x: number, z: number, online: boolean, nowMs = performance.now()) {
    if (nowMs < this.nextHelpMs) return 'repeat';
    const result = online ? this.submit(x, z, nowMs) : 'sent';
    if (result === 'sent') this.nextHelpMs = nowMs + 4000;
    return result;
  }

  submit(x: number, z: number, nowMs = performance.now()): 'early' | 'offline' | 'sent' {
    if (nowMs < this.nextSendMs) return 'early';
    if (!this.send(x, z)) return 'offline';
    this.nextSendMs = nowMs + 250;
    return 'sent';
  }
}
