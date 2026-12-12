// SPEC-0021 AC-84. Keep one deadline across lobby requests and replacement handshakes.
// An open transport alone never restores the retry budget.
const delaysMs = [500, 1000, 2000, 3500, 5000];
const replyMs = 5000;

export class RaidRecovery {
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  cancelDeadline() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  reset() {
    this.cancelDeadline();
    this.attempt = 0;
  }

  requestTicket(send: () => void, exhausted: () => void) {
    this.cancelDeadline();
    if (this.attempt === delaysMs.length) {
      exhausted();
      return;
    }
    this.timer = setTimeout(() => {
      this.attempt++;
      // Arm first so even an immediate reply can replace the deadline.
      if (this.attempt === delaysMs.length) this.timer = setTimeout(exhausted, replyMs);
      else this.requestTicket(send, exhausted);
      send();
    }, delaysMs[this.attempt]);
  }

  waitForSnapshot(expired: () => void) {
    this.cancelDeadline();
    this.timer = setTimeout(expired, replyMs);
  }
}
