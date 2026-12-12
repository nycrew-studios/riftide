/**
 * Hub tab model (SPEC-0015 §3.1, §3.2). Pure: no DOM, so Vitest can read it in node.
 * Order and labels are fixed: Dive · Vault & Kit · Class · Sanctuary · Merchants · Market · Store · Settings.
 */
import type { MetaSnapshot, MetaTabId, MetaTabTarget } from '../../meta/types';

export interface HubTabDef {
  id: MetaTabId;
  /** Full label, used on desktop and in `aria-label`. */
  label: string;
  /** Compact label for the 844×390 touch row. */
  short: string;
  /** Symbol id in the hub icon sprite (`hubIcons.ts`). */
  icon: string;
}

export const HUB_TABS: readonly HubTabDef[] = [
  { id: 'dive', label: 'Dive', short: 'Dive', icon: 'dive' },
  { id: 'inventory', label: 'Vault & Kit', short: 'Vault', icon: 'vault' },
  { id: 'class', label: 'Class', short: 'Class', icon: 'class' },
  { id: 'sanctuary', label: 'Sanctuary', short: 'Sanctum', icon: 'hearth' },
  { id: 'merchants', label: 'Merchants', short: 'Traders', icon: 'scales' },
  { id: 'market', label: 'Market', short: 'Market', icon: 'bag' },
  { id: 'store', label: 'Store', short: 'Store', icon: 'store' },
  { id: 'settings', label: 'Settings', short: 'Settings', icon: 'gear' },
];

const TAB_IDS: ReadonlySet<string> = new Set(HUB_TABS.map((t) => t.id));

/** Old ids that saved callers and tests may still pass (SPEC-0015 §3.2). */
const LEGACY_TAB_ALIASES: Readonly<Record<string, MetaTabId>> = {
  hall: 'dive',
  skills: 'sanctuary',
  skins: 'class',
};

/** Returns the current tab id for a tab id or an old alias. Unknown input goes to `dive`. */
export function normalizeMetaTab(tab: string | null | undefined): MetaTabId {
  if (tab && TAB_IDS.has(tab)) return tab as MetaTabId;
  if (tab && Object.hasOwn(LEGACY_TAB_ALIASES, tab)) return LEGACY_TAB_ALIASES[tab];
  return 'dive';
}

/** Tab id of a deep-link target (a string or a `{ tab, ... }` object). */
export function tabOfTarget(target: MetaTabTarget): MetaTabId {
  return normalizeMetaTab(typeof target === 'string' ? target : target.tab);
}

export type HubBadges = Record<MetaTabId, number>;

/** Subset of `MetaSnapshot` that badges read; keeps the function easy to test. */
export type HubBadgeSnapshot = Pick<MetaSnapshot, 'contracts' | 'market'> & {
  save: Pick<MetaSnapshot['save'], 'scoutDispatch'>;
};

/**
 * Count badges per tab, all derived from the snapshot. A tab with no pending item gets 0 and shows no badge.
 * Dive: contracts completed and not claimed. Sanctuary: a finished Scout Roost mission. Market: mailbox entries.
 * (The Friends badge is not a tab badge; the shell computes it from invites and requests.)
 */
export function hubBadges(snap: HubBadgeSnapshot, now: number): HubBadges {
  const badges = Object.fromEntries(HUB_TABS.map((t) => [t.id, 0])) as HubBadges;
  badges.dive = snap.contracts.filter((c) => c.completed && !c.claimed).length;
  const scout = snap.save.scoutDispatch;
  badges.sanctuary = scout?.active && now >= scout.completesAtMs ? 1 : 0;
  badges.market = snap.market.mailbox.length;
  return badges;
}

export type AuthTone = 'muted' | 'teal' | 'brass' | 'cobalt';

/** Label and tone of the sign-in pill in the top bar. */
export function authPillState(o: { verified: boolean; guest: boolean; online: boolean; supabaseServer: boolean }): { label: string; tone: AuthTone } {
  if (o.verified) return { label: 'Verified ✓', tone: 'teal' };
  if (o.guest || o.online) return { label: 'Guest · link', tone: 'brass' };
  return { label: 'Sign in', tone: o.supabaseServer ? 'cobalt' : 'muted' };
}

/** Label of the Offline / Online pill. */
export function connectionLabel(status: MetaSnapshot['connectionStatus']): string {
  if (status === 'connected' || status === 'in_raid') return 'Online';
  return status === 'connecting' ? 'Connecting…' : 'Offline';
}
