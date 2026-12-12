// SPEC-0021 AC-88/89. Timer and display callbacks consume one shared timeline.
// Do not use the RAF timestamp here. It can predate a timer that just fired.
export class OnlineClock {
  private session: number | null = null;
  private hidden = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private epochMs = 0;
  private consumed = 0;

  constructor(private readonly step: (hidden: boolean) => void) {}

  /** Stop on exit or manual stepping. A new socket cannot inherit any time debt. */
  sync(session: number | null, hidden: boolean): void {
    if (session === this.session && hidden === this.hidden) return;
    if (this.timer !== null) clearInterval(this.timer);
    this.session = session;
    this.hidden = hidden;
    this.consumed = 0;
    this.epochMs = performance.now();
    this.timer = session === null ? null : setInterval(() => this.pump(), hidden ? 200 : 16);
  }

  /** Return the interpolation fraction after all the due simulation steps. */
  pump(): number {
    if (this.timer === null) return 0;
    // Count boundaries from the session origin. Repeated fractional sums can lose a boundary.
    const ticks = Math.max(0, performance.now() - this.epochMs) * 60 / 1000;
    const whole = Math.floor(ticks);
    // Leave long stalls to native host synchronization. Never burst seconds of input.
    const due = Math.min(this.hidden ? 120 : 4, whole - this.consumed);
    this.consumed = whole;
    const timer = this.timer;
    for (let i = 0; i < due && this.timer === timer; i++) this.step(this.hidden);
    return this.timer === timer ? ticks - whole : 0;
  }
}
