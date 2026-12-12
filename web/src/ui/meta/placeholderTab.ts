import { esc, el, ledgerHtml } from './diveParts';

/**
 * Minimal tab body for a hub tab whose screen lands in a later phase (SPEC-0015 §3.2, Store; SPEC-0016 builds it).
 * One kit banner and one ledger. No gameplay, no backend calls.
 */
export class PlaceholderTabView {
  readonly element: HTMLElement;

  constructor(title: string, sub: string, blurb: string) {
    this.element = el('div', 'meta-page hub-placeholder');
    this.element.innerHTML = `<div class="hub-placeholder__in"><div class="rc-banner rc-banner--teal"><h1 class="rc-banner__title">${esc(title)}</h1><span class="rc-banner__sub">${esc(sub)}</span>
      <span class="rc-banner__shards" aria-hidden="true"><i class="rc-shard"></i><i class="rc-shard"></i><i class="rc-shard"></i></span></div>
      <article class="rc-ledger hub-ledger">${ledgerHtml({ kicker: 'Coming in this build', title: esc(title), body: esc(blurb) })}</article></div>`;
  }

  render(): void {
    // Static: nothing to refresh.
  }
}
