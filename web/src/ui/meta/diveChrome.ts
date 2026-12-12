/**
 * Dive tab chrome (SPEC-0015 §3.3): banner, numbered step chips with sub-lines, and the prompt footer with the one
 * amber Dive button (`#dive-quick-btn`). Pure HTML builders, no state.
 */
import { DIVE_STEPS, stepIndex, type DiveFlow, type DiveStep } from './diveFlow';
import { queueStateLine } from './diveRecap';
import { esc, promptHtml, type DiveCtx } from './diveParts';
import { hubIcon } from './hubIcons';

const STEP_LABEL: Record<DiveStep, string> = { party: 'Party', map: 'Map', dive: 'Dive' };

export function bannerHtml(intro: boolean): string {
  return `<div class="rc-banner${intro ? ' is-slam' : ''}"><h1 class="rc-banner__title">Dive</h1><span class="rc-banner__sub">Party up, pick the rupture, dive</span>
    <span class="rc-banner__shards" aria-hidden="true"><i class="rc-shard"></i><i class="rc-shard"></i><i class="rc-shard"></i></span></div>`;
}

function chipSub(step: DiveStep, ctx: DiveCtx): string {
  if (step === 'party') return `${esc(ctx.backend.catalog.classes[ctx.snap.save.classId].label)} · ${ctx.queueMode === 'trios' ? 'Trios' : 'Solos'}`;
  if (step === 'map') return esc(ctx.mapDef.name);
  if (ctx.snap.mode === 'online') return esc(queueStateLine(ctx) || 'Not ready');
  return ctx.needsVerified ? 'Verified Raider needed' : 'Ready';
}

export function chipsHtml(flow: DiveFlow, ctx: DiveCtx): string {
  const at = stepIndex(flow.step);
  const items = DIVE_STEPS.map((step, i) => {
    const cls = `rc-tab hub-step${i === at ? ' is-current' : ''}${i < at ? ' is-done' : ''}`;
    return `<li><button class="${cls}" type="button" data-dive-step="${step}"${i === at ? ' aria-current="step"' : ''}>
      <span class="hub-step__n" aria-hidden="true">${i < at ? hubIcon('check') : i + 1}</span><span class="hub-step__txt"><b>${STEP_LABEL[step]}</b><small>${chipSub(step, ctx)}</small></span></button></li>`;
  });
  return `<ol class="hub-steps" aria-label="Dive steps">${items.join('<li class="hub-steps__link" aria-hidden="true"></li>')}</ol>`;
}

/** The single amber button. Label and state follow the online or offline mode. */
export function diveButtonHtml(flow: DiveFlow, ctx: DiveCtx): string {
  const { snap, mapDef, me, needsVerified } = ctx;
  const trios = ctx.queueMode === 'trios';
  let label = 'Dive';
  let sub = `${esc(mapDef.name)} · ${trios ? `Trios${snap.fillSquad ? ' · fill on' : ''}` : 'Solos'}`;
  if (snap.mode === 'online') {
    label = me?.ready ? 'Cancel Ready' : 'Ready &amp; Queue';
    sub = `${esc(mapDef.name)} · ${trios ? 'Trios' : 'Solos'}`;
  }
  if (needsVerified) sub = 'Verified Raider required';
  const spot = flow.step === 'dive' && flow.sub === null && !needsVerified;
  return `<span class="hub-divewrap"><button class="rc-btn rc-btn--primary rc-btn--lg hub-dive${spot ? ' is-spot' : ''}" type="button" id="dive-quick-btn"${needsVerified ? ' disabled aria-describedby="dive-why"' : ''}>
    <span class="rc-btn__stack"><span class="hub-dive__verb">${label}</span><span class="rc-btn__sub">${sub}</span></span></button>${needsVerified ? '<span class="hub-dive__why" id="dive-why">Sign in or link your account to queue here.</span>' : ''}</span>`;
}

export function promptsHtml(flow: DiveFlow, ctx: DiveCtx, canGoBack: boolean, backVerb: string): string {
  const left = canGoBack
    ? `<div class="rc-prompts__group">${promptHtml('Esc', esc(backVerb), 'data-act="back"')}</div>`
    : `<div class="rc-prompts__group">${promptHtml('Q', 'Prev step', 'data-act="prev"', 'paper')}${promptHtml('E', 'Next step', 'data-act="next"', 'paper')}</div>`;
  const right = `<div class="rc-prompts__group">${promptHtml('C', 'Contracts', 'data-dive-sub="contracts"', 'paper')}${promptHtml('V', 'Vault &amp; Kit', 'data-act="vault"', 'paper')}${diveButtonHtml(flow, ctx)}</div>`;
  return left + right;
}
