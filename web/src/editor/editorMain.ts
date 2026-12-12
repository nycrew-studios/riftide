import './editor.css';
import type { CompiledVisualManifest, MapSource } from '../world/mapTypes';
import { ZONE_ORDER, ZONE_PALETTE, type ZoneType } from '../world/mapZones';
import type { ArtStyleId } from '../world/artTheme';
import {
  autoConnectDoorways,
  createBlankMap,
  createStarterMap,
  EditorHistory,
  ENEMY_KINDS,
  type EditorTool,
  type SelectionTarget,
} from './editorState';
import { validateMapLive, type LiveValidationResult } from './mapValidator';
import { MapCanvas2D } from './canvas2d';
import { MapPreview3D } from './preview3d';
import { createFrostveil } from './frostveil';
import { renderInspector } from './inspector';

type ViewMode = '2d' | 'split' | '3d';

const TOOLS: Array<{ id: EditorTool; label: string; icon: string }> = [
  { id: 'select', label: 'Select / Move', icon: '↖' },
  { id: 'room', label: 'Draw Room', icon: '▭' },
  { id: 'corridor', label: 'Draw Corridor', icon: '═' },
  { id: 'doorway', label: 'Carve Doorway', icon: '⌷' },
  { id: 'pillar', label: 'Pillar', icon: '●' },
  { id: 'brazier', label: 'Brazier', icon: '◆' },
  { id: 'chest', label: 'Chest', icon: '▣' },
  { id: 'spawn', label: 'Enemy Spawn', icon: '▲' },
  { id: 'seam', label: 'Extract Seam', icon: '◎' },
  { id: 'playerStart', label: 'Player Start', icon: '★' },
  { id: 'erase', label: 'Erase', icon: '✕' },
];

async function bootstrapEditor(): Promise<void> {
  const mapSelect = document.getElementById('map-select') as HTMLSelectElement;
  const mapNameInput = document.getElementById('map-name-input') as HTMLInputElement;
  const toolGrid = document.getElementById('tool-grid')!;
  const zoneList = document.getElementById('zone-list')!;
  const enemyKindSelect = document.getElementById('enemy-kind-select') as HTMLSelectElement;
  const viewport = document.getElementById('viewport')!;
  const pane2d = document.getElementById('pane-2d')!;
  const pane3d = document.getElementById('pane-3d')!;
  const canvas2dEl = document.getElementById('canvas-2d') as HTMLCanvasElement;
  const preview3dEl = document.getElementById('preview-3d')!;
  const inspectorPanel = document.getElementById('inspector-panel')!;
  const validationPanel = document.getElementById('validation-panel')!;
  const cursorReadout = document.getElementById('cursor-readout')!;
  const toastEl = document.getElementById('toast')!;

  let currentMap: MapSource = createStarterMap('custom_dungeon');
  let activeTool: EditorTool = 'select';
  let activeZone: ZoneType = 'combat';
  let activeEnemyKind: string = 'grunt';
  let selection: SelectionTarget = null;
  let viewMode: ViewMode = 'split';
  let lastValidation: LiveValidationResult = validateMapLive(currentMap);
  const history = new EditorHistory();

  let rebuild3DTimer = 0;

  const setToast = (msg: string, isError = false) => {
    toastEl.textContent = msg;
    toastEl.style.color = isError ? '#f87171' : '#38bdf8';
  };

  // Populate enemy brush select
  for (const kind of ENEMY_KINDS) {
    const opt = document.createElement('option');
    opt.value = kind;
    opt.textContent = kind;
    enemyKindSelect.appendChild(opt);
  }
  enemyKindSelect.addEventListener('change', () => {
    activeEnemyKind = enemyKindSelect.value;
  });

  // Build Tool buttons
  const toolButtons = new Map<EditorTool, HTMLButtonElement>();
  for (const t of TOOLS) {
    const btn = document.createElement('button');
    btn.className = `btn tool-btn${t.id === activeTool ? ' active' : ''}`;
    btn.textContent = `${t.icon} ${t.label}`;
    btn.addEventListener('click', () => setTool(t.id));
    toolGrid.appendChild(btn);
    toolButtons.set(t.id, btn);
  }

  const setTool = (tool: EditorTool) => {
    activeTool = tool;
    toolButtons.forEach((btn, id) => btn.classList.toggle('active', id === tool));
    canvas2d.requestRender();
  };

  // Build Region Color Spacing buttons
  const zoneButtons = new Map<ZoneType, HTMLButtonElement>();
  for (const zid of ZONE_ORDER) {
    const meta = ZONE_PALETTE[zid];
    const btn = document.createElement('button');
    btn.className = `zone-btn${zid === activeZone ? ' active' : ''}`;
    btn.title = meta.pipelineHint;
    btn.innerHTML = `
      <span class="zone-swatch" style="background:${meta.color}"></span>
      <span class="zone-meta">
        <span>${meta.label}</span>
        <span class="zone-sub">${meta.color} · role:${meta.defaultRole}</span>
      </span>
    `;
    btn.addEventListener('click', () => {
      activeZone = zid;
      zoneButtons.forEach((b, id) => b.classList.toggle('active', id === zid));
      if (activeTool !== 'room' && activeTool !== 'corridor') {
        setTool(zid === 'corridor' ? 'corridor' : 'room');
      }
      setToast(`Zone brush: ${meta.label} (${meta.color})`);
    });
    zoneList.appendChild(btn);
    zoneButtons.set(zid, btn);
  }

  // Initialize 3D Preview
  const preview3d = new MapPreview3D(preview3dEl);

  const schedule3DRebuild = (refit = false) => {
    if (rebuild3DTimer) window.clearTimeout(rebuild3DTimer);
    rebuild3DTimer = window.setTimeout(() => {
      rebuild3DTimer = 0;
      if (lastValidation.compiled) {
        preview3d.rebuild(lastValidation.compiled.visual, refit);
      }
    }, 60);
  };

  const renderValidation = () => {
    const v = lastValidation;
    const badgeClass = v.ok ? 'ok' : 'err';
    const badgeText = v.ok ? 'PIPELINE READY ✓' : `${v.issues.length} ISSUE(S) TO FIX`;
    const s = v.stats;
    const doorStr = s.minDoorwayClearanceM !== null ? `${s.minDoorwayClearanceM.toFixed(2)}m` : 'n/a';
    const pilStr = s.minPillarClearanceM !== null ? `${s.minPillarClearanceM.toFixed(2)}m` : 'n/a';

    validationPanel.innerHTML = `
      <div class="val-badge ${badgeClass}">${badgeText}</div>
      <div class="val-stats">
        <span>Rooms: ${s.rooms}</span>
        <span>Doors: ${s.doorways}</span>
        <span>Walls: ${s.wallSegments}</span>
        <span>Pillars: ${s.pillars}</span>
        <span>Spawns: ${s.spawns}</span>
        <span>Seams: ${s.seams}/3</span>
        <span>MinDoor: ${doorStr}</span>
        <span>Reach: ${s.reachablePct}%</span>
        <span>MinPil: ${pilStr}</span>
        <span>Chests: ${s.chests}</span>
      </div>
      <div class="val-issues">
        ${v.issues.slice(0, 8).map((i) => `<div class="val-issue">${i.message}</div>`).join('')}
      </div>
    `;
  };

  const refreshAll = (reason?: string, refit3D = false) => {
    mapNameInput.value = currentMap.name;
    if (mapSelect.value !== currentMap.name) mapSelect.value = currentMap.name;
    lastValidation = validateMapLive(currentMap);
    renderValidation();
    renderInspector(inspectorPanel, {
      getMap: () => currentMap,
      getSelection: () => selection,
      pushUndo: () => history.push(currentMap),
      onChanged: () => refreshAll(),
      onDeleteSelected: () => {
        if (selection) canvas2d.deleteTarget(currentMap, selection);
      },
    });
    canvas2d.requestRender();
    if (viewMode !== '2d') {
      schedule3DRebuild(refit3D);
    }
    if (reason) setToast(reason);
  };

  // Initialize 2D Canvas
  const canvas2d = new MapCanvas2D(canvas2dEl, {
    getMap: () => currentMap,
    getVisual: (): CompiledVisualManifest | null => lastValidation.compiled?.visual ?? null,
    getIssues: () => lastValidation.issues,
    getTool: () => activeTool,
    getActiveZone: () => activeZone,
    getActiveEnemyKind: () => activeEnemyKind,
    getSelection: () => selection,
    setSelection: (sel) => {
      selection = sel;
      renderInspector(inspectorPanel, {
        getMap: () => currentMap,
        getSelection: () => selection,
        pushUndo: () => history.push(currentMap),
        onChanged: () => refreshAll(),
        onDeleteSelected: () => {
          if (selection) canvas2d.deleteTarget(currentMap, selection);
        },
      });
    },
    pushUndo: () => history.push(currentMap),
    onMapChanged: (reason) => refreshAll(reason),
    onCursorMove: (wx, wz, gx, gz) => {
      cursorReadout.textContent = `Cursor: (${wx.toFixed(1)}m, ${wz.toFixed(1)}m) | Grid (${gx}, ${gz}) | Tool: ${activeTool}`;
    },
  });

  // View Mode Switching
  const view2dBtn = document.getElementById('view-2d')!;
  const viewSplitBtn = document.getElementById('view-split')!;
  const view3dBtn = document.getElementById('view-3d')!;

  const setViewMode = (mode: ViewMode) => {
    viewMode = mode;
    viewport.classList.toggle('mode-split', mode === 'split');
    pane2d.classList.toggle('hidden', mode === '3d');
    pane3d.classList.toggle('hidden', mode === '2d');
    view2dBtn.classList.toggle('active', mode === '2d');
    viewSplitBtn.classList.toggle('active', mode === 'split');
    view3dBtn.classList.toggle('active', mode === '3d');

    preview3d.setActive(mode !== '2d');
    if (mode !== '2d' && lastValidation.compiled) {
      preview3d.rebuild(lastValidation.compiled.visual, true);
    }
    if (mode !== '3d') {
      canvas2d.requestRender();
    }
  };

  view2dBtn.addEventListener('click', () => setViewMode('2d'));
  viewSplitBtn.addEventListener('click', () => setViewMode('split'));
  view3dBtn.addEventListener('click', () => setViewMode('3d'));

  // 2D & 3D Overlay toggles
  document.getElementById('btn-fit-2d')!.addEventListener('click', () => canvas2d.fitToMap());
  document.getElementById('btn-fit-3d')!.addEventListener('click', () => preview3d.fitCamera());
  (document.getElementById('chk-grid') as HTMLInputElement).addEventListener('change', (e) => {
    canvas2d.setOptions({ showGrid: (e.target as HTMLInputElement).checked });
  });
  (document.getElementById('chk-clearance') as HTMLInputElement).addEventListener('change', (e) => {
    canvas2d.setOptions({ showClearance: (e.target as HTMLInputElement).checked });
  });
  (document.getElementById('chk-labels') as HTMLInputElement).addEventListener('change', (e) => {
    canvas2d.setOptions({ showLabels: (e.target as HTMLInputElement).checked });
  });
  (document.getElementById('style-3d-select') as HTMLSelectElement).addEventListener('change', (e) => {
    preview3d.setArtStyle((e.target as HTMLSelectElement).value as ArtStyleId);
  });
  (document.getElementById('chk-3d-zones') as HTMLInputElement).addEventListener('change', (e) => {
    preview3d.setShowZoneOverlay((e.target as HTMLInputElement).checked);
  });
  (document.getElementById('chk-3d-markers') as HTMLInputElement).addEventListener('change', (e) => {
    preview3d.setShowMarkers((e.target as HTMLInputElement).checked);
  });

  // Map Name Input
  mapNameInput.addEventListener('change', () => {
    const clean = mapNameInput.value.trim().replace(/[^a-z0-9_-]/gi, '_') || 'custom_dungeon';
    currentMap.name = clean;
    mapNameInput.value = clean;
  });

  // Generators & Undo/Redo
  document.getElementById('btn-new-starter')!.addEventListener('click', () => {
    history.push(currentMap);
    currentMap = createStarterMap(mapNameInput.value.trim() || 'custom_dungeon');
    selection = null;
    refreshAll('Generated 6-zone starter dungeon!', true);
    canvas2d.fitToMap();
  });

  document.getElementById('btn-new-forest')!.addEventListener('click', () => {
    history.push(currentMap);
    currentMap = createFrostveil('custom_forest');
    selection = null;
    refreshAll('Generated Frostveil forest. Rename before saving a new variant.', true);
    canvas2d.fitToMap();
  });

  document.getElementById('btn-new-blank')!.addEventListener('click', () => {
    history.push(currentMap);
    currentMap = createBlankMap(mapNameInput.value.trim() || 'custom_dungeon');
    selection = null;
    refreshAll('Created blank map.', true);
    canvas2d.fitToMap();
  });

  document.getElementById('btn-auto-doors')!.addEventListener('click', () => {
    history.push(currentMap);
    const added = autoConnectDoorways(currentMap, 3);
    refreshAll(added > 0 ? `Auto-carved ${added} doorway(s).` : 'All adjacent rooms already connected.');
  });

  const doUndo = () => {
    const prev = history.undo(currentMap);
    if (!prev) return;
    currentMap = prev;
    selection = null;
    refreshAll('Undo');
  };

  const doRedo = () => {
    const next = history.redo(currentMap);
    if (!next) return;
    currentMap = next;
    selection = null;
    refreshAll('Redo');
  };

  document.getElementById('btn-undo')!.addEventListener('click', doUndo);
  document.getElementById('btn-redo')!.addEventListener('click', doRedo);

  window.addEventListener('keydown', (e) => {
    if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) doRedo();
      else doUndo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      doRedo();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selection && selection.kind !== 'playerStart') {
        e.preventDefault();
        canvas2d.deleteTarget(currentMap, selection);
      }
    }
  });

  // Save & Compile to disk via Vite dev-server middleware
  const saveAndCompile = async (): Promise<boolean> => {
    const mapName = mapNameInput.value.trim().replace(/[^a-z0-9_-]/gi, '_') || 'custom_dungeon';
    currentMap.name = mapName;
    mapNameInput.value = mapName;
    setToast(`Compiling "${mapName}" to 3D + combat_core...`);
    try {
      const resp = await fetch(`/api/maps/${encodeURIComponent(mapName)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(currentMap),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        setToast(`Save failed: ${data.error || resp.statusText}`, true);
        return false;
      }
      await refreshMapList(mapName);
      const valOk = data.validation?.ok;
      setToast(
        valOk
          ? `Saved & compiled "${mapName}" (${data.summary.wallSegments} walls, ${data.summary.floorTiles} tiles) — ALL CHECKS PASSED ✓`
          : `Saved "${mapName}" with ${data.validation?.errors?.length ?? 0} invariant warning(s).`,
        !valOk
      );
      return true;
    } catch (err) {
      setToast(`Dev server API unavailable (use Export JSON instead): ${String(err)}`, true);
      return false;
    }
  };

  document.getElementById('btn-save-compile')!.addEventListener('click', () => {
    void saveAndCompile();
  });

  document.getElementById('btn-play-game')!.addEventListener('click', async () => {
    const ok = await saveAndCompile();
    if (ok) {
      window.open(`./index.html?map=${encodeURIComponent(currentMap.name)}`, '_blank');
    }
  });

  // Export Color-Coded Blueprint PNG
  document.getElementById('btn-export-png')!.addEventListener('click', () => {
    const dataUrl = canvas2d.exportSemanticBlueprintPng();
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${currentMap.name}.blueprint.png`;
    a.click();
    setToast(`Exported semantic blueprint: ${currentMap.name}.blueprint.png`);
  });

  // Export / Import JSON
  document.getElementById('btn-download-json')!.addEventListener('click', () => {
    const blob = new Blob([`${JSON.stringify(currentMap, null, 2)}\n`], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentMap.name}.map.json`;
    a.click();
    URL.revokeObjectURL(url);
    setToast(`Downloaded ${currentMap.name}.map.json`);
  });

  const fileImport = document.getElementById('file-import') as HTMLInputElement;
  document.getElementById('btn-import-json')!.addEventListener('click', () => fileImport.click());
  fileImport.addEventListener('change', async () => {
    const file = fileImport.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as MapSource;
      history.push(currentMap);
      currentMap = parsed;
      selection = null;
      refreshAll(`Imported ${file.name}`, true);
      canvas2d.fitToMap();
    } catch (err) {
      setToast(`Import failed: ${String(err)}`, true);
    }
    fileImport.value = '';
  });

  // Load existing maps from dev server
  const loadMapFromServer = async (name: string) => {
    try {
      const resp = await fetch(`/api/maps/${encodeURIComponent(name)}`);
      const data = await resp.json();
      if (resp.ok && data.ok && data.map) {
        history.clear();
        currentMap = data.map as MapSource;
        selection = null;
        refreshAll(`Loaded "${name}" from web/maps/${name}.map.json`, true);
        canvas2d.fitToMap();
      }
    } catch {
      // Static mode fallback: keep starter map
    }
  };

  const refreshMapList = async (selectName?: string) => {
    try {
      const resp = await fetch('/api/maps');
      const data = await resp.json();
      if (!resp.ok || !data.ok) return;
      mapSelect.innerHTML = '';
      for (const m of data.maps as Array<{ name: string; rooms: number }>) {
        const opt = document.createElement('option');
        opt.value = m.name;
        opt.textContent = `${m.name} (${m.rooms} rooms)`;
        mapSelect.appendChild(opt);
      }
      if (selectName) {
        mapSelect.value = selectName;
      }
    } catch {
      mapSelect.innerHTML = '<option value="custom_dungeon">custom_dungeon (local)</option>';
    }
  };

  mapSelect.addEventListener('change', () => {
    if (mapSelect.value) void loadMapFromServer(mapSelect.value);
  });

  // Initial load
  await refreshMapList();
  const urlMap = new URLSearchParams(window.location.search).get('map');
  if (urlMap) {
    await loadMapFromServer(urlMap);
  } else {
    refreshAll('Loaded 6-zone starter map — edit in 2D or pick an existing map above.', true);
    canvas2d.fitToMap();
  }
  setViewMode('split');
}

void bootstrapEditor();
