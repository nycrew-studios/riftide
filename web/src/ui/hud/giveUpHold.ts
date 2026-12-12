import type { RaidStatusInfo } from '../../sim/types';

type Control = 'interact' | 'button';

/** SPEC-0021 AC-47. Only a new press while downed starts the hold. The simulation supplies its duration. */
export class GiveUpHold {
  private source: Control | null = null;
  private elapsed = 0;
  progress = 0;

  press(source: Control, downed: boolean): void {
    if (downed && !this.source) this.source = source;
  }

  release(source: Control): void {
    if (this.source === source) this.reset();
  }

  reset(): void {
    this.source = null;
    this.elapsed = 0;
    this.progress = 0;
  }

  tick(raid: Pick<RaidStatusInfo, 'heroDowned' | 'giveUpHoldTicks'> | null): boolean {
    if (!this.source) return false;
    if (!raid?.heroDowned || !raid.giveUpHoldTicks) {
      this.reset();
      return false;
    }
    this.elapsed++;
    if (this.elapsed >= raid.giveUpHoldTicks) {
      this.reset();
      return true;
    }
    this.progress = this.elapsed / raid.giveUpHoldTicks;
    return false;
  }
}
