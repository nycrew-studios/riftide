/**
 * Map drop-down: a compact <select> pinned to the top centre of the screen that lists every map in
 * MAP_DEFS (src/meta/catalog.ts). Picking one hands the id to `onPick`, which loads the map (and restarts
 * the raid on it when one is running). The choice is mirrored into ?map= so a reload keeps it.
 */
import { MAP_DEFS } from '../meta/catalog';
import type { MapId } from '../meta/types';

export interface MapDropdownOptions {
  getActiveMap: () => MapId;
  onPick: (mapId: MapId) => void;
}

export interface MapDropdown {
  /** Re-select the active map (after a switch made elsewhere, e.g. the Dive tab). */
  sync: () => void;
  setDisabled: (disabled: boolean, reason?: string) => void;
}

export function mountMapDropdown(root: HTMLElement, opts: MapDropdownOptions): MapDropdown {
  const wrap = document.createElement('label');
  wrap.className = 'map-dropdown';
  const caption = document.createElement('span');
  caption.className = 'map-dropdown-lbl';
  caption.textContent = 'MAP';
  const select = document.createElement('select');
  select.className = 'map-dropdown-select';
  select.setAttribute('aria-label', 'Choose map');
  for (const m of MAP_DEFS) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.name;
    opt.title = m.subtitle;
    select.append(opt);
  }
  wrap.append(caption, select);
  root.append(wrap);

  let lockReason = '';
  const sync = () => {
    const active = opts.getActiveMap();
    if (select.value !== active) select.value = active;
    wrap.title = lockReason || (MAP_DEFS.find((m) => m.id === active)?.subtitle ?? '');
  };

  select.addEventListener('change', () => {
    const id = select.value as MapId;
    const url = new URL(window.location.href);
    url.searchParams.set('map', id);
    window.history.replaceState(null, '', url);
    select.blur(); // hand keyboard focus back to the game
    opts.onPick(id);
  });
  // Keys typed while the list has focus must not drive the hero.
  select.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); }); // Esc still closes the pause menu

  sync();
  return {
    sync,
    setDisabled: (disabled, reason) => {
      select.disabled = disabled;
      wrap.classList.toggle('locked', disabled);
      lockReason = disabled && reason ? reason : '';
      caption.textContent = disabled && lockReason ? 'MAP (LEADER)' : 'MAP';
      sync();
    },
  };
}
