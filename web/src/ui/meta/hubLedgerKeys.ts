/**
 * Hub tab pages: which page is shown, which page listens for keys, and which page draws a snapshot.
 * The shell owns the tab state; this module only applies it to the eight pages (SPEC-0015 §3.1, SPEC-0016 §3.3).
 * A page listens for Q / E / Enter only while its tab is shown, the shell is visible and the class picker is closed.
 */
import type { MetaSnapshot, MetaTabId } from '../../meta/types';

export interface HubTabPage {
  readonly element: HTMLElement;
  render(snap: MetaSnapshot): void;
  /** The page is shown (keys on) or hidden (keys off). Omitted by pages with no window key handler. */
  setActive?(on: boolean): void;
}

export type HubTabPages = Record<MetaTabId, HubTabPage>;

/** Stage order: the pages are appended in this order. */
export const HUB_TAB_ORDER: readonly MetaTabId[] = ['dive', 'inventory', 'class', 'sanctuary', 'merchants', 'market', 'store', 'settings'];

/** Show the active page and hide the others. */
export function applyTabVisibility(pages: HubTabPages, active: MetaTabId): void {
  for (const id of HUB_TAB_ORDER) pages[id].element.classList.toggle('hidden', id !== active);
}

/** Turn page keys on for the active page when `shown`, off for every other page. */
export function applyTabKeys(pages: HubTabPages, active: MetaTabId, shown: boolean): void {
  for (const id of HUB_TAB_ORDER) pages[id].setActive?.(shown && id === active);
}
