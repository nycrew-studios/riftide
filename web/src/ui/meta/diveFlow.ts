/**
 * Dive tab flow (SPEC-0015 §3.3, §3.4): 1 Party → 2 Map → 3 Dive, with two sub-views.
 * View state only. It lives in `MetaHubShell`, never in `MetaSnapshot`. Pure: no DOM.
 * Every function returns a new value; `DiveFlow` is never mutated.
 */
import type { MetaDiveStep, MetaDiveSub } from '../../meta/types';

export type DiveStep = MetaDiveStep;
export type DiveSub = MetaDiveSub | null;

export const DIVE_STEPS: readonly DiveStep[] = ['party', 'map', 'dive'];

export interface DiveFlow {
  readonly step: DiveStep;
  /** `kit` is a sub-view of Party. `contracts` keeps `step` as the step you came from. */
  readonly sub: DiveSub;
}

export function diveFlowAt(step: DiveStep, sub: DiveSub = null): DiveFlow {
  return { step, sub };
}

export function stepIndex(step: DiveStep): number {
  return DIVE_STEPS.indexOf(step);
}

/** First hub entry: Party · Kit check, so the player sees what is worn. */
export function firstEntryFlow(): DiveFlow {
  return diveFlowAt('party', 'kit');
}

/** After a settlement, Return to Sanctuary lands on Party · Kit check (SPEC-0015 §3.4). */
export function afterSettlement(): DiveFlow {
  return firstEntryFlow();
}

/** Jump to a step. Any step can be reached at any time; the sub-view closes. */
export function goStep(_flow: DiveFlow, step: DiveStep): DiveFlow {
  return diveFlowAt(step);
}

/** Open a sub-view. Kit check belongs to Party; Contracts stay on the step you came from. */
export function openSub(flow: DiveFlow, sub: MetaDiveSub): DiveFlow {
  return sub === 'kit' ? diveFlowAt('party', 'kit') : diveFlowAt(flow.step, 'contracts');
}

/** Next step (Q/E). No wrap: the last step stays. A step change closes the sub-view. */
export function nextStep(flow: DiveFlow): DiveFlow {
  const next = DIVE_STEPS[Math.min(DIVE_STEPS.length - 1, stepIndex(flow.step) + 1)];
  return next === flow.step ? flow : diveFlowAt(next);
}

/** Previous step (Q/E). No wrap: the first step stays. */
export function prevStep(flow: DiveFlow): DiveFlow {
  const prev = DIVE_STEPS[Math.max(0, stepIndex(flow.step) - 1)];
  return prev === flow.step ? flow : diveFlowAt(prev);
}

/** True when `back()` would change something (a sub-view is open, or the step is not Party). */
export function canBack(flow: DiveFlow): boolean {
  return flow.sub !== null || flow.step !== 'party';
}

/** Esc: close Contracts or Kit check, then step back (Dive → Map → Party). */
export function back(flow: DiveFlow): DiveFlow {
  if (flow.sub !== null) return diveFlowAt(flow.step);
  return prevStep(flow);
}
