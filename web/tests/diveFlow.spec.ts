// SPEC-0015 AC-4, AC-5: the Dive flow value. Pure module, no DOM.
import { describe, expect, it } from 'vitest';
import {
  afterSettlement,
  back,
  canBack,
  diveFlowAt,
  DIVE_STEPS,
  firstEntryFlow,
  goStep,
  nextStep,
  openSub,
  prevStep,
} from '../src/ui/meta/diveFlow';
import { diveKeyAction } from '../src/ui/meta/diveKeys';

describe('SPEC-0015 AC-4: DiveFlow steps', () => {
  it('has the steps party, map, dive', () => {
    expect(DIVE_STEPS).toEqual(['party', 'map', 'dive']);
  });

  it('goes Party → Map → Dive → Dive with no wrap', () => {
    let f = diveFlowAt('party');
    f = nextStep(f);
    expect(f.step).toBe('map');
    f = nextStep(f);
    expect(f.step).toBe('dive');
    f = nextStep(f);
    expect(f.step).toBe('dive');
  });

  it('does not wrap backwards from Party', () => {
    expect(prevStep(diveFlowAt('party')).step).toBe('party');
    expect(prevStep(diveFlowAt('dive')).step).toBe('map');
  });

  it('lets any step be reached at any time and closes the sub-view', () => {
    expect(goStep(diveFlowAt('party', 'kit'), 'dive')).toEqual({ step: 'dive', sub: null });
    expect(goStep(diveFlowAt('map', 'contracts'), 'party')).toEqual({ step: 'party', sub: null });
  });

  it('returns Map when back is pressed from Contracts opened on Map', () => {
    const opened = openSub(diveFlowAt('map'), 'contracts');
    expect(opened).toEqual({ step: 'map', sub: 'contracts' });
    expect(back(opened)).toEqual({ step: 'map', sub: null });
  });

  it('returns Party when back is pressed from Kit check', () => {
    const opened = openSub(diveFlowAt('party'), 'kit');
    expect(opened).toEqual({ step: 'party', sub: 'kit' });
    expect(back(opened)).toEqual({ step: 'party', sub: null });
  });

  it('opens Kit check on Party even when called from another step', () => {
    expect(openSub(diveFlowAt('dive'), 'kit')).toEqual({ step: 'party', sub: 'kit' });
  });

  it('steps back Dive → Map → Party after the sub-views are closed, then stops', () => {
    let f = diveFlowAt('dive');
    f = back(f);
    expect(f.step).toBe('map');
    f = back(f);
    expect(f.step).toBe('party');
    expect(back(f)).toBe(f);
    expect(canBack(f)).toBe(false);
    expect(canBack(diveFlowAt('map'))).toBe(true);
    expect(canBack(diveFlowAt('party', 'kit'))).toBe(true);
  });

  it('never mutates the flow it is given', () => {
    const f = Object.freeze(diveFlowAt('party', 'kit'));
    expect(() => nextStep(f)).not.toThrow();
    expect(() => back(f)).not.toThrow();
    expect(f).toEqual({ step: 'party', sub: 'kit' });
  });
});

describe('SPEC-0015 AC-5: where the flow starts', () => {
  it('lands on Party · Kit check after a settlement', () => {
    expect(afterSettlement()).toEqual({ step: 'party', sub: 'kit' });
  });

  it('lands on Party · Kit check on first hub entry', () => {
    expect(firstEntryFlow()).toEqual({ step: 'party', sub: 'kit' });
  });
});

describe('SPEC-0015 §3.3: Dive keys', () => {
  const at = (step: 'party' | 'map' | 'dive', sub: 'kit' | 'contracts' | null = null) => diveFlowAt(step, sub);

  it('maps Q, E, C and V', () => {
    expect(diveKeyAction({ code: 'KeyQ' }, at('map'))).toBe('prev');
    expect(diveKeyAction({ code: 'KeyE' }, at('map'))).toBe('next');
    expect(diveKeyAction({ code: 'KeyC' }, at('party'))).toBe('contracts');
    expect(diveKeyAction({ code: 'KeyV' }, at('party'))).toBe('vault');
  });

  it('inside Contracts only V is a Dive key (Q, E, C and Enter belong to the list)', () => {
    const c = at('map', 'contracts');
    expect(diveKeyAction({ code: 'KeyV' }, c)).toBe('vault');
    for (const code of ['KeyQ', 'KeyE', 'KeyC', 'Enter']) expect(diveKeyAction({ code }, c), code).toBeNull();
    expect(diveKeyAction({ code: 'KeyV', targetTag: 'INPUT' }, c)).toBeNull();
  });

  it('dives on Enter only on step 3, with no sub-view open and no button focused', () => {
    expect(diveKeyAction({ code: 'Enter' }, at('dive'))).toBe('dive');
    expect(diveKeyAction({ code: 'Enter' }, at('map'))).toBeNull();
    expect(diveKeyAction({ code: 'Enter' }, at('dive', 'contracts'))).toBeNull();
    expect(diveKeyAction({ code: 'Enter', targetTag: 'BUTTON' }, at('dive'))).toBeNull();
  });

  it('ignores keys in a text field, with a modifier, or on repeat', () => {
    expect(diveKeyAction({ code: 'KeyQ', targetTag: 'INPUT' }, at('map'))).toBeNull();
    expect(diveKeyAction({ code: 'KeyE', targetEditable: true }, at('map'))).toBeNull();
    expect(diveKeyAction({ code: 'KeyC', ctrlKey: true }, at('map'))).toBeNull();
    expect(diveKeyAction({ code: 'KeyV', repeat: true }, at('map'))).toBeNull();
    expect(diveKeyAction({ code: 'KeyX' }, at('map'))).toBeNull();
  });
});
