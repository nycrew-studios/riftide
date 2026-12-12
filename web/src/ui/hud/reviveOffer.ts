// SPEC-0003 §3.3, §3.5: the second prompt on a downed stranger, shown only while the hero carries a healing stone.
// Desktop: a `[Hold V] Revive {name} (stranger)` pill above the F prompt. Touch: a separate Revive button in the action
// bar (SPEC-0017). Both are held as the V key is held. `reviveTargets.ts` decides when it shows; this only draws it.
import type { DownedPrompts } from '../../feedback/reviveTargets';
import type { UnifiedInput } from '../../sim/input';
import { feelTrace, traceHud } from '../../trace/feelTrace';
import { el, setText } from './dom';

export type ReviveHold = Pick<UnifiedInput, 'setReviveStrangerHeld' | 'isReviveStrangerHeld'>;
export type StrangerOffer = DownedPrompts['stranger'];

export class ReviveOffer {
  private readonly btn: HTMLButtonElement;
  private pointer: number | null = null;

  constructor(
    root: HTMLElement,
    private readonly input: ReviveHold,
    private readonly touch: boolean
  ) {
    this.btn = el('button', touch ? 'rc-btn rc-btn--sm hud-revive-btn hidden' : 'stranger-prompt rc-plate hidden');
    this.btn.type = 'button';
    this.btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.pointer = e.pointerId;
      this.btn.classList.add('pressed');
      input.setReviveStrangerHeld(true);
    });
    // On the window: the desktop pill hides once the channel starts, and its release must still arrive.
    const up = (e: PointerEvent) => {
      if (e.pointerId === this.pointer) this.release();
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    if (!touch) root.append(this.btn);
  }

  private release(): void {
    if (this.pointer === null) return;
    this.pointer = null;
    this.btn.classList.remove('pressed');
    this.input.setReviveStrangerHeld(false);
  }

  /**
   * Draws the offer; `blocked` (downed, spectating, not in a raid) hides it and lets a held button go. Returns the touch
   * button while it must be in the action bar: with an offer, and for as long as the hold lasts.
   */
  render(offer: StrangerOffer, blocked: boolean): HTMLElement | null {
    if (blocked) this.release();
    const held = this.touch && !blocked && this.input.isReviveStrangerHeld();
    const shown = !blocked && (offer !== null || held);
    this.btn.classList.toggle('hidden', !shown);
    if (offer && !blocked) setText(this.btn, this.touch ? `Revive ${offer.name}` : offer.text);
    if (feelTrace.on) traceHud('stranger_prompt', shown && offer ? offer.text : null, 'prompt');
    return this.touch && shown ? this.btn : null;
  }
}
