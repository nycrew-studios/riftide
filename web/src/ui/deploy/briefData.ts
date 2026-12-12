import { DEFAULT_KEYBINDS } from '../../meta/settingsStore';
import type { ControlScheme, KeybindMap } from '../../meta/types';
import { formatKeyCode, kitKeycaps } from '../hud/kitModel';
import { itemArtUrl, UI_ART } from '../art';
import type { PlayerClassId } from '../../sim/types';

/** SPEC-0021 AC-43. Share one set of field orders between the veil and the in-raid card. */
export interface BriefColumn {
  id: 'kit' | 'belt' | 'search' | 'satchel' | 'extraction';
  keys: readonly string[];
  listen?: boolean;
  title: string;
  text: string;
  art: string;
}

export function moveKeys(kb: KeybindMap): string {
  const keys = [kb.moveUp, kb.moveLeft, kb.moveDown, kb.moveRight].map(formatKeyCode);
  return keys.join(keys.every(k => k.length === 1) ? '' : ' ');
}

export function briefColumns(touch: boolean, scheme: ControlScheme, kb: KeybindMap,
  hero: PlayerClassId, twoStage: boolean): BriefColumn[] {
  const keys = kitKeycaps(scheme, kb);
  const use = touch ? 'USE' : formatKeyCode(kb.interact);
  const move = scheme === 'moba' ? 'Right-click to move.' : 'Move with ' + moveKeys(kb) + '.';
  const exit = twoStage
    ? 'Tap ' + use + ' to activate a rift. When it opens, tap ' + use + ' again and stand still.'
    : 'Tap ' + use + ' to tear a rift. Stand still, then step inside.';
  return [
    {
      id: 'kit', keys: touch ? [] : Object.values(keys), title: 'Move & fight',
      art: itemArtUrl(hero === 'wizard' ? 'staff' : hero === 'z_archer' ? 'bow' : 'sword'),
      text: touch ? 'Drag the left stick to move. Drag the attack button to aim.'
        : move + ' Left-click to attack. Press ' + keys.mobility + ' to dodge.',
    },
    {
      id: 'belt', keys: touch ? [] : ['1', '2', '3', '4'], title: 'Tactical Belt',
      art: itemArtUrl('potion'),
      text: (touch ? 'Tap a belt slot.' : 'Press a slot number.') + ' A potion heals over 5 s.',
    },
    {
      id: 'search', keys: touch ? [] : [use], title: 'Search & revive',
      art: itemArtUrl('crate'),
      text: 'Tap ' + use + ' to search a chest. Hold ' + use + ' beside a downed squadmate to revive them.',
    },
    {
      id: 'satchel', keys: touch ? [] : [formatKeyCode(kb.bag)], title: touch ? 'Gear & Safe Pocket' : 'Satchel & Safe Pocket',
      art: itemArtUrl('chalice'),
      text: (touch ? 'Tap Gear. ' : '') + 'Only slot 1 protects valuables and consumables. You drop keys, weapons and armour if you fall.',
    },
    {
      id: 'extraction', keys: [], listen: true, title: 'Extraction', art: UI_ART.emblem,
      text: 'Rifts are never on your map. Follow the hum or arrow. ' + exit,
    },
  ];
}

export const BRIEF_COLUMNS = briefColumns(false, 'wasd', DEFAULT_KEYBINDS, 'player', true);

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
