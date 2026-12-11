/**
 * ListLedger model (SPEC-0016 §3.1). Pure data and pure functions, no DOM.
 *
 * Every list + ledger screen (Sanctuary, Class, Store, later Merchants, Market, Contracts)
 * builds a `ListLedgerModel` from the meta snapshot and hands it to `ListLedgerView`.
 * The model carries every number the view shows: the view never computes a price, and the
 * verb on Enter is a callback into the meta backend, which decides the outcome.
 */

export type RowState = 'ok' | 'short' | 'maxed' | 'locked';
export type PromptTone = 'teal' | 'coral' | 'none';

/* ───────── Tiles ───────── */

export type BadgeKind = 'up' | 'short' | 'lock' | 'new';

export interface BadgeSpec {
  kind: BadgeKind;
  glyph: string;
}

/** What a plate tile shows. The view's `renderTile` hook decides how (SPEC-0012 plugs in later). */
export interface TileSpec {
  /** Item art id under `ui/items/` (for example `crate`). */
  art?: string;
  /** Hero portrait of this class. */
  portrait?: 'sword' | 'archer' | 'wizard';
  /** Rarity tier 1..5 for the corner pip. */
  tier?: number;
  /** Skin palette: colour wash and two-colour swatch. */
  tint?: string;
  accent?: string;
  /** A real item: the host's `renderTile` draws it with the SPEC-0012 item slot (name, tier, lives come from the catalog). */
  itemId?: string;
  count?: number;
  /** Extracted (found alive, GDD §5.2). */
  fir?: boolean;
  dur?: [number, number];
  /** `undefined` = the default badge for the row state, `null` = none. */
  badge?: BadgeSpec | null;
}

const STATE_BADGE: Record<RowState, BadgeSpec | null> = {
  ok: { kind: 'up', glyph: '▲' },
  short: { kind: 'short', glyph: '✕' },
  maxed: null,
  locked: { kind: 'lock', glyph: '⬢' },
};

export function tileBadge(state: RowState, tile: TileSpec): BadgeSpec | null {
  return tile.badge === undefined ? STATE_BADGE[state] : tile.badge;
}

/* ───────── Cost chits ───────── */

export type ChitIcon = 'coin' | 'tag' | 'item' | 'time';

export interface ChitSpec {
  id: string;
  name: string;
  icon: ChitIcon;
  /** Item art id for `icon: 'item'`. */
  art?: string;
  /** Amount needed. A string (for example "—" or "2 h") is shown as is and is never "short" by number. */
  need: number | string;
  /** What the player has. Omit for chits that are not a stock (price placeholder, timers). */
  have?: number;
  /** Replaces the "have N" line. */
  note?: string;
  /** Force the short state (timers, placeholders). Default: `have < need` for numbers. */
  short?: boolean;
}

export interface ChitModel {
  id: string;
  name: string;
  icon: ChitIcon;
  art?: string;
  need: string;
  have: string;
  short: boolean;
}

export function formatAmount(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

/** Short chits are marked here, not in the view. */
export function chitModel(c: ChitSpec): ChitModel {
  const numeric = typeof c.need === 'number';
  const missing = numeric && c.have !== undefined ? Math.max(0, (c.need as number) - c.have) : 0;
  const short = c.short ?? missing > 0;
  let have = c.note ?? '';
  if (!have && c.have !== undefined) {
    have = `have ${formatAmount(c.have)}${short && missing > 0 ? ` · short ${formatAmount(missing)}` : ''}`;
  }
  return {
    id: c.id,
    name: c.name,
    icon: c.icon,
    art: c.art,
    need: numeric ? formatAmount(c.need as number) : (c.need as string),
    have,
    short,
  };
}

/** A gold chit: the one cost the rules return today. */
export function goldChit(need: number, have: number): ChitSpec {
  return { id: 'gold', name: 'Gold', icon: 'coin', need, have };
}

/** The Store placeholder chit: never gold, never a number (SPEC-0016 §3.4). */
export const PRICE_TBD_CHIT: ChitSpec = {
  id: 'price',
  name: 'Price',
  icon: 'tag',
  need: '—',
  note: 'price TBD',
  short: false,
};

/* ───────── Rows, ledger, aux ───────── */

export interface AsideSpec {
  text?: string;
  tone?: 'gold' | 'short' | 'ok' | 'muted';
  label?: string;
  /** Tier pips: `filled` brass, the next one teal. */
  pips?: { total: number; filled: number };
}

/**
 * The verb on Enter. `action` is opaque to the view: the screen maps it to a backend call.
 * A `maxed` row only has an enabled verb when `navigate` is set (go to another screen, no transaction).
 */
export interface VerbSpec<A> {
  label: string;
  action?: A;
  navigate?: boolean;
}

export interface LedgerSpec {
  stamp: TileSpec;
  kicker: string;
  title: string;
  body?: string;
  facts: Array<[label: string, value: string]>;
  bar?: { label: string; now: number; max: number; caption: string };
  /** A skin on the hero art: the splash with the skin's colour wash and swatches. */
  preview?: { splash: 'sword' | 'archer' | 'wizard'; tint?: string; accent?: string; caption?: string };
  /** Class unlock track: done steps get a check, the rest a lock. */
  track?: Array<{ done: boolean; level: string; text: string }>;
  flavour?: string;
}

export interface SkinCellSpec<A> {
  id: string;
  name: string;
  /** Aria label with the whole state in words. */
  label: string;
  how: string;
  howKind: 'equipped' | 'owned' | 'store' | 'mastery' | 'prestige';
  owned: boolean;
  equipped: boolean;
  tile: TileSpec;
  action: A;
}

export interface AuxSpec<A> {
  eyebrow: string;
  /** Right-hand rule line, for example "Looks only · zero stats". */
  rule?: string;
  summary?: string;
  cells: SkinCellSpec<A>[];
}

/**
 * A number field the player types into (Market price and quantity). Keys are ignored while it has focus.
 * `value` is the number the host will use (already clamped). The view shows the typed text while the field has focus.
 */
export interface InputSpec {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
}

export interface ListRowSpec<A> {
  id: string;
  state: RowState;
  title: string;
  meta: string;
  tile: TileSpec;
  aside?: AsideSpec;
  verb?: VerbSpec<A>;
  chits?: ChitSpec[];
  ledger: LedgerSpec;
  aux?: AuxSpec<A>;
  /** Number fields under the chits. The host keeps the values and rebuilds the model on `onInput`. */
  inputs?: InputSpec[];
  /** A header is drawn before the first row of each group. */
  group?: { id: string; name: string; remit?: string; tile?: TileSpec };
}

export interface ListLedgerModel<A> {
  screen: string;
  banner: { title: string; sub?: string };
  tabs?: Array<{ id: string; label: string; count?: number }>;
  activeTab?: string;
  /** A second tab row under the first (Merchants: vendor tabs, then Buy · Sell · Barter · Repair · Tasks). */
  subTabs?: Array<{ id: string; label: string; count?: number }>;
  activeSubTab?: string;
  purse?: { label: string; value: number };
  /** A text field in the head (Market Browse): the host keeps the text and filters `rows`. */
  search?: { value: string; placeholder: string; label: string };
  listLabel: string;
  rows: ListRowSpec<A>[];
  /** Shown instead of the ledger when there are no rows. */
  empty?: { title: string; text: string };
  costsLabel?: string;
  /** One line under the chits (for example the no-P2W rule). */
  note?: string;
  /** Extra screen keys shown in the prompt footer (for example R · Reroll). */
  extraPrompts?: Array<{ key: string; label: string; id: string; /** `coral` marks a prompt that is armed and waits for a second press. */ tone?: 'coral' }>;
  backLabel: string;
  /** Row id to select when it exists. */
  selectId?: string;
}

/* ───────── Selection ───────── */

/** Move the selection by `delta` and wrap at both ends. */
export function stepIndex(length: number, index: number, delta: number): number {
  if (length <= 0) return 0;
  return (((index + delta) % length) + length) % length;
}

export function clampIndex(length: number, index: number): number {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(length - 1, index));
}

export function indexOfRow(rows: ReadonlyArray<{ id: string }>, id: string | undefined): number {
  if (!id) return -1;
  return rows.findIndex((r) => r.id === id);
}

/* ───────── Verb prompt ───────── */

export interface VerbPrompt {
  label: string;
  tone: PromptTone;
  /** Enter does something: it calls the verb. */
  enabled: boolean;
  /** `short` rows stay enabled so the backend can refuse and the chit can shake. */
  willRefuse: boolean;
  navigate: boolean;
}

const NO_VERB: VerbPrompt = { label: '', tone: 'none', enabled: false, willRefuse: false, navigate: false };

export function verbPrompt<A>(row: Pick<ListRowSpec<A>, 'state' | 'verb'> | undefined): VerbPrompt {
  if (!row || !row.verb) return { ...NO_VERB };
  const label = row.verb.label;
  const navigate = row.verb.navigate === true;
  switch (row.state) {
    case 'ok':
      return { label, tone: 'teal', enabled: true, willRefuse: false, navigate };
    case 'short':
      return { label, tone: 'coral', enabled: true, willRefuse: true, navigate };
    case 'maxed':
      return navigate
        ? { label, tone: 'teal', enabled: true, willRefuse: false, navigate }
        : { label, tone: 'none', enabled: false, willRefuse: false, navigate };
    case 'locked':
      return { label, tone: 'none', enabled: false, willRefuse: false, navigate };
  }
}

/* ───────── Key filter ───────── */

export interface KeyTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
}

export interface KeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: KeyTargetLike | null;
}

export interface KeyContext {
  /** The Settings rebind capture is listening for the next key. */
  rebindCapturing?: boolean;
  /** Extra screen keys (lower case) → action id, for example `{ r: 'reroll' }`. */
  extraKeys?: Record<string, string>;
}

export type LedgerKeyAction = 'prev' | 'next' | 'confirm' | 'back' | `extra:${string}`;

const TEXT_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export function isTextEntryTarget(target: KeyTargetLike | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  return TEXT_TAGS.has((target.tagName ?? '').toUpperCase());
}

/**
 * Map a key press to a ListLedger action, or `null` to leave it alone.
 * Keys are ignored while focus is in a text field or a rebind capture is listening (SPEC-0016 AC-3).
 */
export function ledgerKeyAction(ev: KeyLike, ctx: KeyContext = {}): LedgerKeyAction | null {
  if (ctx.rebindCapturing) return null;
  if (isTextEntryTarget(ev.target)) return null;
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return null;
  const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  switch (key) {
    case 'q':
    case 'ArrowUp':
      return 'prev';
    case 'e':
    case 'ArrowDown':
      return 'next';
    case 'Enter':
      return 'confirm';
    case 'Escape':
      return 'back';
    default: {
      const extra = ctx.extraKeys?.[key];
      return extra ? `extra:${extra}` : null;
    }
  }
}

/** Outcome of a verb or aux action. `navigate` asks the shell to open another screen. */
export interface ActionOutcome {
  ok: boolean;
  /** Notice title. Default: the row's verb label, or "Not now" on a refusal. */
  title?: string;
  message?: string;
  error?: string;
  navigate?: { screen: 'class' | 'store'; heroClass?: 'sword' | 'archer' | 'wizard'; skinId?: string };
}

/**
 * Which row is selected after a new model arrives: the same row id if it still exists,
 * else the model's `selectId`, else the old position clamped into the new list.
 */
export function resolveSelection(
  rows: ReadonlyArray<{ id: string }>,
  prevId: string | undefined,
  prevIndex: number,
  selectId?: string
): number {
  const same = indexOfRow(rows, prevId);
  if (same >= 0) return same;
  const wanted = indexOfRow(rows, selectId);
  if (wanted >= 0) return wanted;
  return clampIndex(rows.length, prevIndex);
}
