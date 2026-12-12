import type { MapSource, PillarKind, RoomRole } from '../world/mapTypes';
import { resolveZoneMeta, ZONE_ORDER, ZONE_PALETTE, type ZoneType } from '../world/mapZones';
import {
  BIOME_OPTIONS,
  ENEMY_KINDS,
  LOOT_TABLES,
  ROOM_ROLES,
  type SelectionTarget,
} from './editorState';

export interface InspectorCallbacks {
  getMap(): MapSource;
  getSelection(): SelectionTarget;
  pushUndo(): void;
  onChanged(): void;
  onDeleteSelected(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function fieldRow(label: string, input: HTMLElement): HTMLElement {
  const row = el('label', 'insp-row');
  row.appendChild(el('span', 'insp-label', label));
  row.appendChild(input);
  return row;
}

function textInput(value: string, onChange: (v: string) => void): HTMLInputElement {
  const inp = el('input', 'insp-input');
  inp.type = 'text';
  inp.value = value;
  inp.addEventListener('change', () => onChange(inp.value));
  return inp;
}

function numberInput(
  value: number,
  step: number,
  onChange: (v: number) => void,
  min?: number,
  max?: number
): HTMLInputElement {
  const inp = el('input', 'insp-input');
  inp.type = 'number';
  inp.step = String(step);
  if (min !== undefined) inp.min = String(min);
  if (max !== undefined) inp.max = String(max);
  inp.value = String(value);
  inp.addEventListener('change', () => {
    const n = Number(inp.value);
    if (Number.isFinite(n)) onChange(n);
  });
  return inp;
}

function selectInput(
  options: Array<{ value: string; label: string }>,
  current: string,
  onChange: (v: string) => void
): HTMLSelectElement {
  const sel = el('select', 'insp-input');
  for (const opt of options) {
    const o = document.createElement('option');
    o.value = opt.value;
    o.textContent = opt.label;
    if (opt.value === current) o.selected = true;
    sel.appendChild(o);
  }
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}

function checkboxInput(checked: boolean, onChange: (v: boolean) => void): HTMLInputElement {
  const inp = el('input');
  inp.type = 'checkbox';
  inp.checked = checked;
  inp.addEventListener('change', () => onChange(inp.checked));
  return inp;
}

export function renderInspector(container: HTMLElement, cb: InspectorCallbacks): void {
  container.innerHTML = '';
  const map = cb.getMap();
  const sel = cb.getSelection();

  const mutate = (fn: () => void) => {
    cb.pushUndo();
    fn();
    cb.onChanged();
  };

  if (!sel) {
    container.appendChild(el('div', 'insp-title', 'Map Settings'));
    container.appendChild(
      fieldRow(
        'Map ID',
        textInput(map.name, (v) => mutate(() => { map.name = v.trim() || 'custom_dungeon'; }))
      )
    );
    container.appendChild(
      fieldRow(
        'Biome',
        map.visualKit === 'frostveil' ? el('span', 'insp-label', 'Frostveil') : selectInput(
          BIOME_OPTIONS.map((b) => ({ value: b.id, label: b.label })),
          map.biome ?? 'obsidian_citadel',
          (v) => mutate(() => { map.biome = v; })
        )
      )
    );
    container.appendChild(
      fieldRow(
        'Tile Size (m)',
        numberInput(map.tileSize, 0.5, (v) => mutate(() => { map.tileSize = Math.max(1, v); }), 1, 8)
      )
    );
    container.appendChild(
      fieldRow(
        'Wall Height (m)',
        numberInput(map.wallHeight, 0.2, (v) => mutate(() => { map.wallHeight = Math.max(1.5, v); }), 1.5, 8)
      )
    );
    container.appendChild(
      fieldRow(
        'Wall Thick (m)',
        numberInput(map.wallThickness, 0.1, (v) => mutate(() => { map.wallThickness = Math.max(0.4, v); }), 0.4, 2)
      )
    );
    container.appendChild(
      el(
        'p',
        'insp-hint',
        'Click any room, doorway, or asset on the 2D canvas to edit its properties. Drag room edges to resize on the 2m grid.'
      )
    );
    return;
  }

  if (sel.kind === 'room') {
    const r = map.rooms[sel.index];
    if (!r) return;
    const meta = resolveZoneMeta(r.zoneType, r.role);
    container.appendChild(el('div', 'insp-title', `Room #${r.id} (${meta.shortLabel})`));
    container.appendChild(
      fieldRow('Name', textInput(r.name, (v) => mutate(() => { r.name = v; })))
    );
    container.appendChild(
      fieldRow(
        'Region Zone',
        selectInput(
          ZONE_ORDER.map((z) => ({ value: z, label: ZONE_PALETTE[z].label })),
          meta.id,
          (v) =>
            mutate(() => {
              const zt = v as ZoneType;
              r.zoneType = zt;
              r.zoneColor = ZONE_PALETTE[zt].color;
              r.role = ZONE_PALETTE[zt].defaultRole;
            })
        )
      )
    );
    container.appendChild(
      fieldRow(
        'Sim Role',
        selectInput(
          ROOM_ROLES.map((role) => ({ value: role, label: role })),
          r.role,
          (v) => mutate(() => { r.role = v as RoomRole; })
        )
      )
    );
    const colorInp = el('input', 'insp-color');
    colorInp.type = 'color';
    colorInp.value = r.zoneColor ?? meta.color;
    colorInp.addEventListener('change', () => mutate(() => { r.zoneColor = colorInp.value; }));
    container.appendChild(fieldRow('Zone Color', colorInp));
    container.appendChild(
      fieldRow('Grid X (gx)', numberInput(r.gx, 1, (v) => mutate(() => { r.gx = Math.round(v); })))
    );
    container.appendChild(
      fieldRow('Grid Z (gz)', numberInput(r.gz, 1, (v) => mutate(() => { r.gz = Math.round(v); })))
    );
    container.appendChild(
      fieldRow('Width (tiles)', numberInput(r.gw, 1, (v) => mutate(() => { r.gw = Math.max(2, Math.round(v)); }), 2))
    );
    container.appendChild(
      fieldRow('Depth (tiles)', numberInput(r.gd, 1, (v) => mutate(() => { r.gd = Math.max(2, Math.round(v)); }), 2))
    );
    container.appendChild(el('p', 'insp-hint', meta.pipelineHint));
  } else if (sel.kind === 'doorway') {
    const d = map.doorways[sel.index];
    if (!d) return;
    container.appendChild(el('div', 'insp-title', `Doorway "${d.id}"`));
    container.appendChild(fieldRow('ID', textInput(d.id, (v) => mutate(() => { d.id = v; }))));
    container.appendChild(fieldRow('Grid X', numberInput(d.gx, 1, (v) => mutate(() => { d.gx = Math.round(v); }))));
    container.appendChild(fieldRow('Grid Z', numberInput(d.gz, 1, (v) => mutate(() => { d.gz = Math.round(v); }))));
    container.appendChild(fieldRow('Width (gw)', numberInput(d.gw, 1, (v) => mutate(() => { d.gw = Math.max(2, Math.round(v)); }), 2)));
    container.appendChild(fieldRow('Depth (gd)', numberInput(d.gd, 1, (v) => mutate(() => { d.gd = Math.max(2, Math.round(v)); }), 2)));
    container.appendChild(
      el('p', 'insp-hint', `Connects Room #${d.fromRoom} ↔ Room #${d.toRoom} (axis: ${d.axis}).`)
    );
  } else if (sel.kind === 'playerStart') {
    const ps = map.playerStart;
    container.appendChild(el('div', 'insp-title', 'Player Start'));
    container.appendChild(fieldRow('X (m)', numberInput(ps.x, 0.5, (v) => mutate(() => { ps.x = v; }))));
    container.appendChild(fieldRow('Z (m)', numberInput(ps.z, 0.5, (v) => mutate(() => { ps.z = v; }))));
    container.appendChild(fieldRow('Yaw (deg)', numberInput(ps.yawDeg, 15, (v) => mutate(() => { ps.yawDeg = v; }))));
  } else if (sel.kind === 'pillar') {
    const p = map.pillars[sel.index];
    if (!p) return;
    container.appendChild(el('div', 'insp-title', `Pillar #${sel.index}`));
    if (map.visualKit === 'frostveil') {
      container.appendChild(fieldRow('Cover', selectInput([
        { value: 'tree', label: 'Snow fir' }, { value: 'rock', label: 'Boulder' },
        { value: 'ice', label: 'Ice bloom' }, { value: 'column', label: 'Court spire' },
      ], p.kind ?? 'rock', v => mutate(() => { p.kind = v as PillarKind; }))));
    }
    container.appendChild(fieldRow('X (m)', numberInput(p.x, 0.5, (v) => mutate(() => { p.x = v; }))));
    container.appendChild(fieldRow('Z (m)', numberInput(p.z, 0.5, (v) => mutate(() => { p.z = v; }))));
    container.appendChild(fieldRow('Radius (m)', numberInput(p.radius, 0.1, (v) => mutate(() => { p.radius = Math.max(0.4, v); }), 0.4, 3.0)));
    container.appendChild(fieldRow('Height (m)', numberInput(p.height ?? map.wallHeight, 0.2, (v) => mutate(() => { p.height = Math.max(1.0, v); }), 1.0, 8.0)));
  } else if (sel.kind === 'brazier') {
    const b = map.braziers[sel.index];
    if (!b) return;
    container.appendChild(el('div', 'insp-title', `Brazier #${sel.index}`));
    container.appendChild(fieldRow('X (m)', numberInput(b.x, 0.5, (v) => mutate(() => { b.x = v; }))));
    container.appendChild(fieldRow('Z (m)', numberInput(b.z, 0.5, (v) => mutate(() => { b.z = v; }))));
  } else if (sel.kind === 'chest') {
    const c = map.chests[sel.index];
    if (!c) return;
    container.appendChild(el('div', 'insp-title', `Chest #${sel.index}`));
    container.appendChild(fieldRow('Label', textInput(c.label, (v) => mutate(() => { c.label = v; }))));
    container.appendChild(fieldRow('Reliquary', selectInput([
      { value: '', label: 'None' },
      { value: 'sigil', label: 'Castle sigil source' },
      { value: 'cache', label: 'Locked cache' },
    ], c.reliquaryRole ?? '', (v) => mutate(() => {
      c.reliquaryRole = v === 'sigil' || v === 'cache' ? v : undefined;
      c.channelTicks = v === 'cache' ? c.channelTicks ?? 900 : undefined;
    }))));
    if (c.reliquaryRole === 'cache') {
      container.appendChild(fieldRow('Unlock ticks (60/s)', numberInput(c.channelTicks ?? 900, 1,
        (v) => mutate(() => { c.channelTicks = v; }), 1, 864000)));
    }
    container.appendChild(
      fieldRow(
        'Loot Table',
        selectInput(
          LOOT_TABLES.map((t) => ({ value: t, label: t })),
          c.table,
          (v) => mutate(() => { c.table = v; })
        )
      )
    );
    container.appendChild(
      fieldRow(
        'Rarity',
        selectInput(
          [
            { value: 'common', label: 'common' },
            { value: 'rare', label: 'rare' },
            { value: 'vault', label: 'vault' },
          ],
          c.rarity,
          (v) => mutate(() => { c.rarity = v as 'common' | 'rare' | 'vault'; })
        )
      )
    );
    container.appendChild(fieldRow('X (m)', numberInput(c.x, 0.5, (v) => mutate(() => { c.x = v; }))));
    container.appendChild(fieldRow('Z (m)', numberInput(c.z, 0.5, (v) => mutate(() => { c.z = v; }))));
    container.appendChild(fieldRow('Yaw (deg)', numberInput(c.yawDeg, 15, (v) => mutate(() => { c.yawDeg = v; }))));
  } else if (sel.kind === 'spawn') {
    const s = map.spawns[sel.index];
    if (!s) return;
    container.appendChild(el('div', 'insp-title', `Enemy Spawn #${sel.index}`));
    container.appendChild(
      fieldRow(
        'Enemy Kind',
        selectInput(
          ENEMY_KINDS.map((k) => ({ value: k, label: k })),
          s.kind,
          (v) => mutate(() => { s.kind = v; })
        )
      )
    );
    container.appendChild(fieldRow('Group', textInput(s.group ?? '', (v) => mutate(() => { s.group = v || undefined; }))));
    container.appendChild(fieldRow('HP Mult', numberInput(s.hpMult ?? 1.0, 0.1, (v) => mutate(() => { s.hpMult = v === 1 ? undefined : v; }), 0.2, 5.0)));
    container.appendChild(fieldRow('Keeper Boss', checkboxInput(Boolean(s.isKeeper), (v) => mutate(() => { s.isKeeper = v || undefined; }))));
    if (s.kind === 'bellwarden' || s.reliquaryBoss) {
      container.appendChild(fieldRow('Reliquary boss', checkboxInput(Boolean(s.reliquaryBoss),
        (v) => mutate(() => { s.reliquaryBoss = v || undefined; }))));
    }
    container.appendChild(fieldRow('X (m)', numberInput(s.x, 0.5, (v) => mutate(() => { s.x = v; }))));
    container.appendChild(fieldRow('Z (m)', numberInput(s.z, 0.5, (v) => mutate(() => { s.z = v; }))));
    container.appendChild(fieldRow('Yaw (deg)', numberInput(s.yawDeg, 15, (v) => mutate(() => { s.yawDeg = v; }))));
  } else if (sel.kind === 'seam') {
    const sm = map.seams[sel.index];
    if (!sm) return;
    container.appendChild(el('div', 'insp-title', `Extraction Seam #${sel.index}`));
    container.appendChild(fieldRow('Label', textInput(sm.label, (v) => mutate(() => { sm.label = v; }))));
    container.appendChild(fieldRow('X (m)', numberInput(sm.x, 0.5, (v) => mutate(() => { sm.x = v; }))));
    container.appendChild(fieldRow('Z (m)', numberInput(sm.z, 0.5, (v) => mutate(() => { sm.z = v; }))));
    container.appendChild(fieldRow('Yaw (deg)', numberInput(sm.yawDeg, 15, (v) => mutate(() => { sm.yawDeg = v; }))));
  }

  if (sel.kind !== 'playerStart') {
    const delBtn = el('button', 'btn btn-danger insp-del', 'Delete Selected');
    delBtn.addEventListener('click', () => cb.onDeleteSelected());
    container.appendChild(delBtn);
  }
}
