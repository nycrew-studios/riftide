// The First Raid Brief (SPEC-0014 §3): five "field orders" columns. One list feeds the veil's ledger and the corner card.
// Presentation only. Texts are fixed by the spec; no rule numbers beyond the ones the sim already owns (potion heals over 5 s).

export interface BriefColumn {
  /** Stable id, used as a `data-brief` hook in tests. */
  id: 'kit' | 'belt' | 'search' | 'satchel' | 'extraction';
  /** Keycaps shown above the title. */
  keys: readonly string[];
  /** The Extraction column shows a "Listen" tag instead of keycaps: it is found by ear, not on the map. */
  listen?: boolean;
  title: string;
  text: string;
}

export const BRIEF_COLUMNS: readonly BriefColumn[] = [
  {
    id: 'kit',
    keys: ['LMB', 'RMB', 'Shift', 'Q', 'E', 'R'],
    title: 'Your kit',
    text: 'Light chain, heavy, leap, two skills and an ultimate. Set by your class.',
  },
  { id: 'belt', keys: ['1', '2', '3', '4'], title: 'Tactical Belt', text: 'Four quick slots. A potion heals over 5 s.' },
  { id: 'search', keys: ['F'], title: 'Search & revive', text: 'Hold F at a chest, or over a downed squadmate.' },
  {
    id: 'satchel',
    keys: ['I', 'Tab'],
    title: 'Satchel & Safe Pocket',
    text: 'The pocket keeps keys, valuables and consumables if you fall. Never weapons or armour.',
  },
  {
    id: 'extraction',
    keys: [],
    listen: true,
    title: 'Extraction',
    text: 'A rift tear hums. Follow the sound: tears are never on your map.',
  },
];

/** "Solo", "Duo", "Trio", "Squad of 4" for a hero with `allies` squadmates. Pure. */
export function squadWord(allies: number): string {
  return allies <= 0 ? 'Solo' : allies === 1 ? 'Duo' : allies === 2 ? 'Trio' : `Squad of ${allies + 1}`;
}

/** "Solo", "Duo with Sera", "Trio with Sera and Odile", "Squad of 4 with A, B and C". Pure, for the banner sub-line. */
export function squadLine(allyNames: readonly string[]): string {
  const n = allyNames.length;
  if (n === 0) return squadWord(0);
  const list = n === 1 ? allyNames[0] : `${allyNames.slice(0, -1).join(', ')} and ${allyNames[n - 1]}`;
  return `${squadWord(n)} with ${list}`;
}
