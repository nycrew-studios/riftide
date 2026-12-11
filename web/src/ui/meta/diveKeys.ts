/**
 * Dive tab keys (SPEC-0015 §3.3). Pure: maps one key press to an action, so it can be tested in node.
 * Q / E move between steps. Enter on step 3 dives. C opens Contracts. V opens Vault & Kit (also inside Contracts, where the other keys belong to the list). Esc is handled by
 * `MetaHubShell.handleEscape()` because main.ts routes it. Keys are ignored while focus is in a text field.
 */
import type { DiveFlow } from './diveFlow';

export type DiveKeyAction = 'prev' | 'next' | 'contracts' | 'vault' | 'dive';

export interface KeyLike {
  code: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  /** Tag name of the focused element, upper case, or '' when none. */
  targetTag?: string;
  targetEditable?: boolean;
}

const TEXT_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
/** Elements that turn Enter into a click on their own. Enter must not also dive. */
const ACTIVATES_ON_ENTER = new Set(['BUTTON', 'A', 'SUMMARY']);

export function isTextTarget(k: Pick<KeyLike, 'targetTag' | 'targetEditable'>): boolean {
  return Boolean(k.targetEditable) || TEXT_TAGS.has(k.targetTag ?? '');
}

export function diveKeyAction(k: KeyLike, flow: DiveFlow): DiveKeyAction | null {
  if (k.repeat || k.ctrlKey || k.metaKey || k.altKey) return null;
  if (isTextTarget(k)) return null;
  // Contracts owns Q / E / Enter / R (list and verb). Only V still works from the Dive footer.
  if (flow.sub === 'contracts') return k.code === 'KeyV' ? 'vault' : null;
  switch (k.code) {
    case 'KeyQ':
      return 'prev';
    case 'KeyE':
      return 'next';
    case 'KeyC':
      return 'contracts';
    case 'KeyV':
      return 'vault';
    case 'Enter':
      return flow.step === 'dive' && flow.sub === null && !ACTIVATES_ON_ENTER.has(k.targetTag ?? '') ? 'dive' : null;
    default:
      return null;
  }
}

/** Read the fields `diveKeyAction` needs from a DOM key event. */
export function keyLikeFromEvent(e: KeyboardEvent): KeyLike {
  const target = e.target instanceof HTMLElement ? e.target : null;
  return {
    code: e.code,
    ctrlKey: e.ctrlKey,
    metaKey: e.metaKey,
    altKey: e.altKey,
    repeat: e.repeat,
    targetTag: target?.tagName ?? '',
    targetEditable: Boolean(target?.isContentEditable),
  };
}
