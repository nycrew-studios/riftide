import type { CompiledVisualManifest, MapDoorwaySource, MapSource } from '../world/mapTypes';
import { resolveZoneMeta, ZONE_ORDER, ZONE_PALETTE, type ZoneType } from '../world/mapZones';
import {
  autoConnectDoorways,
  createRoomWithZone,
  findRoomIdAtWorld,
  reindexRoomsAndRefs,
  roomsOverlap,
  type EditorTool,
  type SelectionTarget,
} from './editorState';
import type { ValidationIssue } from './mapValidator';

export interface Canvas2DCallbacks {
  getMap(): MapSource;
  getVisual(): CompiledVisualManifest | null;
  getIssues(): ValidationIssue[];
  getTool(): EditorTool;
  getActiveZone(): ZoneType;
  getActiveEnemyKind(): string;
  getSelection(): SelectionTarget;
  setSelection(sel: SelectionTarget): void;
  pushUndo(): void;
  onMapChanged(reason?: string): void;
  onCursorMove(wx: number, wz: number, gx: number, gz: number): void;
}

type DragMode =
  | { kind: 'pan'; startX: number; startY: number; origCamX: number; origCamZ: number }
  | { kind: 'drawRoom'; startGx: number; startGz: number; curGx: number; curGz: number; zone: ZoneType; isCorridor: boolean }
  | { kind: 'moveEntity'; target: NonNullable<SelectionTarget>; origX: number; origZ: number; startWx: number; startWz: number; moved: boolean }
  | { kind: 'moveRoom'; index: number; origGx: number; origGz: number; startGx: number; startGz: number; moved: boolean }
  | { kind: 'resizeRoom'; index: number; edge: 'n' | 's' | 'e' | 'w'; origGx: number; origGz: number; origGw: number; origGd: number; moved: boolean }
  | null;

function roundHalf(v: number, fine: boolean): number {
  const step = fine ? 0.1 : 0.5;
  return Math.round(v / step) * step;
}

export class MapCanvas2D {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cb: Canvas2DCallbacks;

  private camX = 0;
  private camZ = 0;
  private pxPerMeter = 18;
  private drag: DragMode = null;
  private spaceDown = false;
  private hoverWorld: { x: number; z: number } | null = null;
  private showGrid = true;
  private showClearance = true;
  private showLabels = true;
  private rafId = 0;
  private resizeObserver: ResizeObserver;

  constructor(canvas: HTMLCanvasElement, callbacks: Canvas2DCallbacks) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable');
    this.ctx = ctx;
    this.cb = callbacks;

    this.resizeObserver = new ResizeObserver(() => this.syncSize());
    this.resizeObserver.observe(canvas);
    this.syncSize();

    this.bindEvents();
    this.render();
  }

  public setOptions(opts: { showGrid?: boolean; showClearance?: boolean; showLabels?: boolean }): void {
    if (opts.showGrid !== undefined) this.showGrid = opts.showGrid;
    if (opts.showClearance !== undefined) this.showClearance = opts.showClearance;
    if (opts.showLabels !== undefined) this.showLabels = opts.showLabels;
    this.requestRender();
  }

  public fitToMap(): void {
    const map = this.cb.getMap();
    const ts = map.tileSize || 2.0;
    if (map.rooms.length === 0) {
      this.camX = 0;
      this.camZ = 0;
      this.pxPerMeter = 18;
      this.requestRender();
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const r of map.rooms) {
      minX = Math.min(minX, r.gx * ts);
      maxX = Math.max(maxX, (r.gx + r.gw) * ts);
      minZ = Math.min(minZ, r.gz * ts);
      maxZ = Math.max(maxZ, (r.gz + r.gd) * ts);
    }
    const w = Math.max(8, maxX - minX);
    const d = Math.max(8, maxZ - minZ);
    const rect = this.canvas.getBoundingClientRect();
    const cw = Math.max(200, rect.width);
    const ch = Math.max(200, rect.height);
    this.camX = (minX + maxX) * 0.5;
    this.camZ = (minZ + maxZ) * 0.5;
    const minScale = map.visualKit === 'frostveil' ? 0.5 : 6;
    this.pxPerMeter = Math.max(minScale, Math.min(48, (cw * 0.82) / w, (ch * 0.82) / d));
    this.requestRender();
  }

  public requestRender(): void {
    if (this.rafId) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = 0;
      this.render();
    });
  }

  public dispose(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
  }

  private syncSize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.requestRender();
  }

  private screenToWorld(clientX: number, clientY: number): { x: number; z: number } {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const wx = this.camX + (sx - rect.width * 0.5) / this.pxPerMeter;
    const wz = this.camZ + (sy - rect.height * 0.5) / this.pxPerMeter;
    return { x: wx, z: wz };
  }

  private worldToScreen(wx: number, wz: number, width: number, height: number): { x: number; y: number } {
    return {
      x: width * 0.5 + (wx - this.camX) * this.pxPerMeter,
      y: height * 0.5 + (wz - this.camZ) * this.pxPerMeter,
    };
  }

  private bindEvents(): void {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && document.activeElement?.tagName !== 'INPUT') {
        this.spaceDown = true;
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') this.spaceDown = false;
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const before = this.screenToWorld(e.clientX, e.clientY);
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const minScale = this.cb.getMap().visualKit === 'frostveil' ? 0.5 : 5;
      this.pxPerMeter = Math.max(minScale, Math.min(72, this.pxPerMeter * factor));
      const after = this.screenToWorld(e.clientX, e.clientY);
      this.camX += before.x - after.x;
      this.camZ += before.z - after.z;
      this.requestRender();
    }, { passive: false });

    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      const { x: wx, z: wz } = this.screenToWorld(e.clientX, e.clientY);
      const map = this.cb.getMap();
      const ts = map.tileSize || 2.0;
      const gx = Math.floor(wx / ts);
      const gz = Math.floor(wz / ts);

      if (e.button === 1 || e.button === 2 || this.spaceDown) {
        this.drag = {
          kind: 'pan',
          startX: e.clientX,
          startY: e.clientY,
          origCamX: this.camX,
          origCamZ: this.camZ,
        };
        return;
      }

      const tool = this.cb.getTool();
      if (tool === 'room' || tool === 'corridor') {
        const zone: ZoneType = tool === 'corridor' ? 'corridor' : this.cb.getActiveZone();
        this.drag = {
          kind: 'drawRoom',
          startGx: gx,
          startGz: gz,
          curGx: gx,
          curGz: gz,
          zone,
          isCorridor: tool === 'corridor',
        };
        this.requestRender();
        return;
      }

      if (tool === 'doorway') {
        const candidate = this.findDoorwayCandidateAt(map, wx, wz);
        if (candidate) {
          this.cb.pushUndo();
          map.doorways.push(candidate);
          this.cb.setSelection({ kind: 'doorway', index: map.doorways.length - 1 });
          this.cb.onMapChanged('Added doorway');
          this.requestRender();
        }
        return;
      }

      if (tool === 'erase') {
        const hit = this.hitTest(map, wx, wz);
        if (hit && hit.kind !== 'playerStart') {
          this.deleteTarget(map, hit);
        }
        return;
      }

      if (tool === 'select') {
        // Check resize handles on currently selected room first
        const sel = this.cb.getSelection();
        if (sel?.kind === 'room' && map.rooms[sel.index]) {
          const edge = this.hitTestRoomEdge(map, sel.index, wx, wz);
          if (edge) {
            const r = map.rooms[sel.index];
            this.drag = {
              kind: 'resizeRoom',
              index: sel.index,
              edge,
              origGx: r.gx,
              origGz: r.gz,
              origGw: r.gw,
              origGd: r.gd,
              moved: false,
            };
            return;
          }
        }

        const hit = this.hitTest(map, wx, wz);
        this.cb.setSelection(hit);
        if (hit) {
          if (hit.kind === 'room') {
            const r = map.rooms[hit.index];
            this.drag = {
              kind: 'moveRoom',
              index: hit.index,
              origGx: r.gx,
              origGz: r.gz,
              startGx: gx,
              startGz: gz,
              moved: false,
            };
          } else if (hit.kind !== 'doorway') {
            const pos = this.getEntityPos(map, hit);
            if (pos) {
              this.drag = {
                kind: 'moveEntity',
                target: hit,
                origX: pos.x,
                origZ: pos.z,
                startWx: wx,
                startWz: wz,
                moved: false,
              };
            }
          }
        }
        this.requestRender();
        return;
      }

      // Placement tools
      const sx = roundHalf(wx, e.shiftKey);
      const sz = roundHalf(wz, e.shiftKey);
      const roomId = findRoomIdAtWorld(map, sx, sz);
      this.cb.pushUndo();

      if (tool === 'playerStart') {
        map.playerStart.x = sx;
        map.playerStart.z = sz;
        map.playerStart.roomId = roomId;
        this.cb.setSelection({ kind: 'playerStart' });
        this.cb.onMapChanged('Moved player start');
      } else if (tool === 'pillar') {
        map.pillars.push({ x: sx, z: sz, radius: 1.0, height: map.wallHeight, roomId });
        this.cb.setSelection({ kind: 'pillar', index: map.pillars.length - 1 });
        this.cb.onMapChanged('Placed pillar');
      } else if (tool === 'brazier') {
        map.braziers.push({ x: sx, z: sz, roomId });
        this.cb.setSelection({ kind: 'brazier', index: map.braziers.length - 1 });
        this.cb.onMapChanged('Placed brazier');
      } else if (tool === 'chest') {
        map.chests.push({
          x: sx,
          z: sz,
          yawDeg: 0,
          table: 'chest_common',
          roomId,
          label: `Chest ${map.chests.length + 1}`,
          rarity: 'common',
        });
        this.cb.setSelection({ kind: 'chest', index: map.chests.length - 1 });
        this.cb.onMapChanged('Placed chest');
      } else if (tool === 'spawn') {
        const kind = this.cb.getActiveEnemyKind() || 'grunt';
        map.spawns.push({
          kind,
          x: sx,
          z: sz,
          yawDeg: 180,
          roomId,
          group: `room_${roomId}`,
        });
        this.cb.setSelection({ kind: 'spawn', index: map.spawns.length - 1 });
        this.cb.onMapChanged(`Placed ${kind}`);
      } else if (tool === 'seam') {
        map.seams.push({
          x: sx,
          z: sz,
          yawDeg: 0,
          roomId,
          label: `Extraction Rift ${map.seams.length + 1}`,
        });
        this.cb.setSelection({ kind: 'seam', index: map.seams.length - 1 });
        this.cb.onMapChanged('Placed extraction seam');
      }
      this.requestRender();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const { x: wx, z: wz } = this.screenToWorld(e.clientX, e.clientY);
      const map = this.cb.getMap();
      const ts = map.tileSize || 2.0;
      const gx = Math.floor(wx / ts);
      const gz = Math.floor(wz / ts);
      this.hoverWorld = { x: wx, z: wz };
      this.cb.onCursorMove(wx, wz, gx, gz);

      if (!this.drag) {
        this.requestRender();
        return;
      }

      if (this.drag.kind === 'pan') {
        this.camX = this.drag.origCamX - (e.clientX - this.drag.startX) / this.pxPerMeter;
        this.camZ = this.drag.origCamZ - (e.clientY - this.drag.startY) / this.pxPerMeter;
        this.requestRender();
        return;
      }

      if (this.drag.kind === 'drawRoom') {
        this.drag.curGx = gx;
        this.drag.curGz = gz;
        this.requestRender();
        return;
      }

      if (this.drag.kind === 'moveEntity') {
        if (!this.drag.moved) {
          this.cb.pushUndo();
          this.drag.moved = true;
        }
        const nx = roundHalf(this.drag.origX + (wx - this.drag.startWx), e.shiftKey);
        const nz = roundHalf(this.drag.origZ + (wz - this.drag.startWz), e.shiftKey);
        this.setEntityPos(map, this.drag.target, nx, nz);
        this.cb.onMapChanged();
        this.requestRender();
        return;
      }

      if (this.drag.kind === 'moveRoom') {
        const dgx = gx - this.drag.startGx;
        const dgz = gz - this.drag.startGz;
        if (dgx === 0 && dgz === 0) return;
        const room = map.rooms[this.drag.index];
        if (!room) return;
        const nextRect = {
          gx: this.drag.origGx + dgx,
          gz: this.drag.origGz + dgz,
          gw: room.gw,
          gd: room.gd,
        };
        const dragIndex = this.drag.index;
        const overlapsOther = map.rooms.some(
          (other, idx) => idx !== dragIndex && roomsOverlap(nextRect, other)
        );
        if (!overlapsOther) {
          if (!this.drag.moved) {
            this.cb.pushUndo();
            this.drag.moved = true;
          }
          room.gx = nextRect.gx;
          room.gz = nextRect.gz;
          this.cb.onMapChanged();
          this.requestRender();
        }
        return;
      }

      if (this.drag.kind === 'resizeRoom') {
        const room = map.rooms[this.drag.index];
        if (!room) return;
        let { origGx: rx, origGz: rz, origGw: rw, origGd: rd } = this.drag;
        if (this.drag.edge === 'w') {
          const right = rx + rw;
          rx = Math.min(right - 2, Math.round(wx / ts));
          rw = right - rx;
        } else if (this.drag.edge === 'e') {
          rw = Math.max(2, Math.round(wx / ts) - rx);
        } else if (this.drag.edge === 'n') {
          const bottom = rz + rd;
          rz = Math.min(bottom - 2, Math.round(wz / ts));
          rd = bottom - rz;
        } else if (this.drag.edge === 's') {
          rd = Math.max(2, Math.round(wz / ts) - rz);
        }
        const nextRect = { gx: rx, gz: rz, gw: rw, gd: rd };
        const dragIndex = this.drag.index;
        const overlapsOther = map.rooms.some(
          (other, idx) => idx !== dragIndex && roomsOverlap(nextRect, other)
        );
        if (!overlapsOther && (room.gx !== rx || room.gz !== rz || room.gw !== rw || room.gd !== rd)) {
          if (!this.drag.moved) {
            this.cb.pushUndo();
            this.drag.moved = true;
          }
          room.gx = rx;
          room.gz = rz;
          room.gw = rw;
          room.gd = rd;
          this.cb.onMapChanged();
          this.requestRender();
        }
      }
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
      if (this.drag?.kind === 'drawRoom') {
        const map = this.cb.getMap();
        const gx = Math.min(this.drag.startGx, this.drag.curGx);
        const gz = Math.min(this.drag.startGz, this.drag.curGz);
        const gw = Math.max(2, Math.abs(this.drag.curGx - this.drag.startGx) + 1);
        const gd = Math.max(2, Math.abs(this.drag.curGz - this.drag.startGz) + 1);
        const rect = { gx, gz, gw, gd };
        const overlaps = map.rooms.some((r) => roomsOverlap(rect, r));
        if (!overlaps) {
          this.cb.pushUndo();
          const newRoom = createRoomWithZone(map.rooms.length, gx, gz, gw, gd, this.drag.zone);
          map.rooms.push(newRoom);
          if (this.drag.isCorridor) {
            autoConnectDoorways(map, 3);
          }
          this.cb.setSelection({ kind: 'room', index: map.rooms.length - 1 });
          this.cb.onMapChanged(`Added ${this.drag.isCorridor ? 'corridor' : 'room'}`);
        }
      }
      this.drag = null;
      this.requestRender();
    });
  }

  public deleteTarget(map: MapSource, target: NonNullable<SelectionTarget>): void {
    if (target.kind === 'playerStart') return;
    this.cb.pushUndo();
    if (target.kind === 'room') {
      if (map.rooms.length <= 1) return;
      const deletedId = map.rooms[target.index]?.id;
      map.rooms.splice(target.index, 1);
      reindexRoomsAndRefs(map, deletedId);
    } else if (target.kind === 'doorway') {
      map.doorways.splice(target.index, 1);
    } else if (target.kind === 'pillar') {
      map.pillars.splice(target.index, 1);
    } else if (target.kind === 'brazier') {
      map.braziers.splice(target.index, 1);
    } else if (target.kind === 'chest') {
      map.chests.splice(target.index, 1);
    } else if (target.kind === 'spawn') {
      map.spawns.splice(target.index, 1);
    } else if (target.kind === 'seam') {
      map.seams.splice(target.index, 1);
    }
    this.cb.setSelection(null);
    this.cb.onMapChanged('Deleted item');
    this.requestRender();
  }

  private getEntityPos(map: MapSource, target: NonNullable<SelectionTarget>): { x: number; z: number } | null {
    switch (target.kind) {
      case 'playerStart':
        return { x: map.playerStart.x, z: map.playerStart.z };
      case 'pillar':
        return map.pillars[target.index] ? { x: map.pillars[target.index].x, z: map.pillars[target.index].z } : null;
      case 'brazier':
        return map.braziers[target.index] ? { x: map.braziers[target.index].x, z: map.braziers[target.index].z } : null;
      case 'chest':
        return map.chests[target.index] ? { x: map.chests[target.index].x, z: map.chests[target.index].z } : null;
      case 'spawn':
        return map.spawns[target.index] ? { x: map.spawns[target.index].x, z: map.spawns[target.index].z } : null;
      case 'seam':
        return map.seams[target.index] ? { x: map.seams[target.index].x, z: map.seams[target.index].z } : null;
      default:
        return null;
    }
  }

  private setEntityPos(map: MapSource, target: NonNullable<SelectionTarget>, x: number, z: number): void {
    const roomId = findRoomIdAtWorld(map, x, z);
    switch (target.kind) {
      case 'playerStart':
        map.playerStart.x = x;
        map.playerStart.z = z;
        map.playerStart.roomId = roomId;
        break;
      case 'pillar':
        if (map.pillars[target.index]) {
          map.pillars[target.index].x = x;
          map.pillars[target.index].z = z;
          map.pillars[target.index].roomId = roomId;
        }
        break;
      case 'brazier':
        if (map.braziers[target.index]) {
          map.braziers[target.index].x = x;
          map.braziers[target.index].z = z;
          map.braziers[target.index].roomId = roomId;
        }
        break;
      case 'chest':
        if (map.chests[target.index]) {
          map.chests[target.index].x = x;
          map.chests[target.index].z = z;
          map.chests[target.index].roomId = roomId;
        }
        break;
      case 'spawn':
        if (map.spawns[target.index]) {
          map.spawns[target.index].x = x;
          map.spawns[target.index].z = z;
          map.spawns[target.index].roomId = roomId;
        }
        break;
      case 'seam':
        if (map.seams[target.index]) {
          map.seams[target.index].x = x;
          map.seams[target.index].z = z;
          map.seams[target.index].roomId = roomId;
        }
        break;
    }
  }

  private hitTestRoomEdge(
    map: MapSource,
    roomIndex: number,
    wx: number,
    wz: number
  ): 'n' | 's' | 'e' | 'w' | null {
    const r = map.rooms[roomIndex];
    if (!r) return null;
    const ts = map.tileSize || 2.0;
    const minX = r.gx * ts;
    const maxX = (r.gx + r.gw) * ts;
    const minZ = r.gz * ts;
    const maxZ = (r.gz + r.gd) * ts;
    const tol = Math.max(0.5, 10 / this.pxPerMeter);

    if (wz >= minZ && wz <= maxZ) {
      if (Math.abs(wx - minX) <= tol) return 'w';
      if (Math.abs(wx - maxX) <= tol) return 'e';
    }
    if (wx >= minX && wx <= maxX) {
      if (Math.abs(wz - minZ) <= tol) return 'n';
      if (Math.abs(wz - maxZ) <= tol) return 's';
    }
    return null;
  }

  private hitTest(map: MapSource, wx: number, wz: number): SelectionTarget {
    const pickR = Math.max(0.85, (this.pxPerMeter < 5 ? 3 : 14) / this.pxPerMeter);
    if (Math.hypot(wx - map.playerStart.x, wz - map.playerStart.z) <= pickR) {
      return { kind: 'playerStart' };
    }
    for (let i = map.spawns.length - 1; i >= 0; i--) {
      if (Math.hypot(wx - map.spawns[i].x, wz - map.spawns[i].z) <= pickR) {
        return { kind: 'spawn', index: i };
      }
    }
    for (let i = map.chests.length - 1; i >= 0; i--) {
      if (Math.hypot(wx - map.chests[i].x, wz - map.chests[i].z) <= pickR) {
        return { kind: 'chest', index: i };
      }
    }
    for (let i = map.seams.length - 1; i >= 0; i--) {
      if (Math.hypot(wx - map.seams[i].x, wz - map.seams[i].z) <= pickR) {
        return { kind: 'seam', index: i };
      }
    }
    for (let i = map.braziers.length - 1; i >= 0; i--) {
      if (Math.hypot(wx - map.braziers[i].x, wz - map.braziers[i].z) <= pickR) {
        return { kind: 'brazier', index: i };
      }
    }
    for (let i = map.pillars.length - 1; i >= 0; i--) {
      const p = map.pillars[i];
      if (Math.hypot(wx - p.x, wz - p.z) <= Math.max(p.radius, pickR)) {
        return { kind: 'pillar', index: i };
      }
    }
    const ts = map.tileSize || 2.0;
    for (let i = map.doorways.length - 1; i >= 0; i--) {
      const d = map.doorways[i];
      const minX = d.gx * ts;
      const maxX = (d.gx + d.gw) * ts;
      const minZ = d.gz * ts;
      const maxZ = (d.gz + d.gd) * ts;
      if (wx >= minX && wx <= maxX && wz >= minZ && wz <= maxZ) {
        return { kind: 'doorway', index: i };
      }
    }
    for (let i = map.rooms.length - 1; i >= 0; i--) {
      const r = map.rooms[i];
      if (
        wx >= r.gx * ts &&
        wx <= (r.gx + r.gw) * ts &&
        wz >= r.gz * ts &&
        wz <= (r.gz + r.gd) * ts
      ) {
        return { kind: 'room', index: i };
      }
    }
    return null;
  }

  private findDoorwayCandidateAt(map: MapSource, wx: number, wz: number): MapDoorwaySource | null {
    const ts = map.tileSize || 2.0;
    const gx = Math.round(wx / ts);
    const gz = Math.round(wz / ts);
    const tol = 1.2;

    for (let i = 0; i < map.rooms.length; i++) {
      for (let j = i + 1; j < map.rooms.length; j++) {
        const a = map.rooms[i];
        const b = map.rooms[j];
        // Vertical shared wall (axis = 'x')
        if (a.gx + a.gw === b.gx || b.gx + b.gw === a.gx) {
          const wallGx = a.gx + a.gw === b.gx ? b.gx : a.gx;
          const overlapMin = Math.max(a.gz, b.gz);
          const overlapMax = Math.min(a.gz + a.gd, b.gz + b.gd);
          if (
            overlapMax - overlapMin >= 2 &&
            Math.abs(wx - wallGx * ts) <= tol &&
            wz >= overlapMin * ts &&
            wz <= overlapMax * ts
          ) {
            const span = Math.min(3, overlapMax - overlapMin);
            const startZ = Math.max(overlapMin, Math.min(overlapMax - span, gz - Math.floor(span / 2)));
            return {
              id: `d_${a.id}_${b.id}_${map.doorways.length}`,
              fromRoom: a.id,
              toRoom: b.id,
              gx: wallGx - 1,
              gz: startZ,
              gw: 2,
              gd: span,
              axis: 'x',
            };
          }
        }
        // Horizontal shared wall (axis = 'z')
        if (a.gz + a.gd === b.gz || b.gz + b.gd === a.gz) {
          const wallGz = a.gz + a.gd === b.gz ? b.gz : a.gz;
          const overlapMin = Math.max(a.gx, b.gx);
          const overlapMax = Math.min(a.gx + a.gw, b.gx + b.gw);
          if (
            overlapMax - overlapMin >= 2 &&
            Math.abs(wz - wallGz * ts) <= tol &&
            wx >= overlapMin * ts &&
            wx <= overlapMax * ts
          ) {
            const span = Math.min(3, overlapMax - overlapMin);
            const startX = Math.max(overlapMin, Math.min(overlapMax - span, gx - Math.floor(span / 2)));
            return {
              id: `d_${a.id}_${b.id}_${map.doorways.length}`,
              fromRoom: a.id,
              toRoom: b.id,
              gx: startX,
              gz: wallGz - 1,
              gw: span,
              gd: 2,
              axis: 'z',
            };
          }
        }
      }
    }
    return null;
  }

  public render(): void {
    const ctx = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = this.canvas.width / dpr;
    const height = this.canvas.height / dpr;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#0c1018';
    ctx.fillRect(0, 0, width, height);

    const map = this.cb.getMap();
    const visual = this.cb.getVisual();
    const ts = map.tileSize || 2.0;

    // 1. Background 2m snap grid
    if (this.showGrid) {
      const worldLeft = this.camX - (width * 0.5) / this.pxPerMeter;
      const worldRight = this.camX + (width * 0.5) / this.pxPerMeter;
      const worldTop = this.camZ - (height * 0.5) / this.pxPerMeter;
      const worldBottom = this.camZ + (height * 0.5) / this.pxPerMeter;

      const startGx = Math.floor(worldLeft / ts);
      const endGx = Math.ceil(worldRight / ts);
      const startGz = Math.floor(worldTop / ts);
      const endGz = Math.ceil(worldBottom / ts);

      ctx.lineWidth = 1;
      for (let gx = startGx; gx <= endGx; gx++) {
        const sx = this.worldToScreen(gx * ts, 0, width, height).x;
        ctx.strokeStyle = gx === 0 ? 'rgba(99, 179, 237, 0.35)' : gx % 5 === 0 ? 'rgba(148, 163, 184, 0.16)' : 'rgba(148, 163, 184, 0.07)';
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, height);
        ctx.stroke();
      }
      for (let gz = startGz; gz <= endGz; gz++) {
        const sy = this.worldToScreen(0, gz * ts, width, height).y;
        ctx.strokeStyle = gz === 0 ? 'rgba(99, 179, 237, 0.35)' : gz % 5 === 0 ? 'rgba(148, 163, 184, 0.16)' : 'rgba(148, 163, 184, 0.07)';
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(width, sy);
        ctx.stroke();
      }
    }

    const sel = this.cb.getSelection();

    // At valley scale show the river, cave cuts and POIs, not editing handles
    // for every full-width band join. Zoom in to inspect individual openings.
    const survey = map.visualKit === 'frostveil' && this.pxPerMeter < 5;
    ctx.fillStyle = '#366f90';
    for (const p of map.frozenRiver ?? []) {
      const pt = this.worldToScreen(p.x, p.z, width, height);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, p.radius * this.pxPerMeter, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Color-coded semantic rooms
    for (let i = 0; i < map.rooms.length; i++) {
      const r = map.rooms[i];
      const meta = resolveZoneMeta(r.zoneType, r.role);
      const zoneColor = r.zoneColor ?? meta.color;
      const tl = this.worldToScreen(r.gx * ts, r.gz * ts, width, height);
      const rw = r.gw * ts * this.pxPerMeter;
      const rh = r.gd * ts * this.pxPerMeter;
      const isSelected = sel?.kind === 'room' && sel.index === i;

      ctx.fillStyle = `${zoneColor}36`;
      ctx.fillRect(tl.x, tl.y, rw, rh);
      if (survey && !isSelected) continue;

      ctx.strokeStyle = isSelected ? '#ffffff' : zoneColor;
      ctx.lineWidth = isSelected ? 2.5 : 1.5;
      ctx.strokeRect(tl.x, tl.y, rw, rh);

      if (this.showLabels && rw > 44 && rh > 28) {
        // Semantic zone tag pill
        const badgeText = `#${r.id} ${meta.shortLabel}`;
        ctx.font = 'bold 10px ui-monospace, SFMono-Regular, monospace';
        const bw = ctx.measureText(badgeText).width + 10;
        ctx.fillStyle = `${zoneColor}dd`;
        ctx.fillRect(tl.x + 6, tl.y + 6, bw, 16);
        ctx.fillStyle = '#090d14';
        ctx.fillText(badgeText, tl.x + 11, tl.y + 17);

        if (rw > 90 && rh > 54) {
          ctx.font = '600 12px Inter, system-ui, sans-serif';
          ctx.fillStyle = '#f1f5f9';
          ctx.fillText(r.name, tl.x + 8, tl.y + 36);

          ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
          ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
          ctx.fillText(`${r.gw * ts}m × ${r.gd * ts}m (${r.role})`, tl.x + 8, tl.y + 50);
        }
      }
    }

    // 3. Doorways
    for (let i = 0; i < map.doorways.length; i++) {
      const d = map.doorways[i];
      const tl = this.worldToScreen(d.gx * ts, d.gz * ts, width, height);
      const dw = d.gw * ts * this.pxPerMeter;
      const dh = d.gd * ts * this.pxPerMeter;
      const isSelected = sel?.kind === 'doorway' && sel.index === i;
      if (survey && !isSelected) continue;
      ctx.fillStyle = isSelected ? 'rgba(56, 189, 248, 0.42)' : 'rgba(250, 204, 21, 0.22)';
      ctx.fillRect(tl.x, tl.y, dw, dh);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = isSelected ? '#ffffff' : '#facc15';
      ctx.lineWidth = isSelected ? 2 : 1.3;
      ctx.strokeRect(tl.x, tl.y, dw, dh);
      ctx.setLineDash([]);
    }

    // 4. Compiled Walls
    if (visual) {
      ctx.lineCap = 'round';
      for (const w of visual.wallSegments) {
        const a = this.worldToScreen(w.ax, w.az, width, height);
        const b = this.worldToScreen(w.bx, w.bz, width, height);
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = Math.max(2.5, w.radius * 2 * this.pxPerMeter);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = Math.max(1, (w.radius * 2 - 0.16) * this.pxPerMeter);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    // 5. Pillars (+ optional 1.2m clearance rings)
    for (let i = 0; i < map.pillars.length; i++) {
      const p = map.pillars[i];
      const pt = this.worldToScreen(p.x, p.z, width, height);
      const isSelected = sel?.kind === 'pillar' && sel.index === i;
      if (survey && !isSelected) {
        ctx.fillStyle = p.kind === 'tree' ? '#47858a' : '#b4d8ec';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Math.max(0.8, p.radius * this.pxPerMeter), 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      if (this.showClearance || isSelected) {
        ctx.strokeStyle = isSelected ? 'rgba(56, 189, 248, 0.65)' : 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, (p.radius + 1.2) * this.pxPerMeter, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = '#64748b';
      ctx.strokeStyle = isSelected ? '#ffffff' : '#e2e8f0';
      ctx.lineWidth = isSelected ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, Math.max(4, p.radius * this.pxPerMeter), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 6. Braziers
    for (let i = 0; i < map.braziers.length; i++) {
      const b = map.braziers[i];
      const pt = this.worldToScreen(b.x, b.z, width, height);
      const isSelected = sel?.kind === 'brazier' && sel.index === i;
      const r = Math.max(survey ? 1.5 : 5, 0.42 * this.pxPerMeter);
      ctx.fillStyle = '#f97316';
      ctx.strokeStyle = isSelected ? '#ffffff' : '#fed7aa';
      ctx.lineWidth = isSelected ? 2.5 : 1.2;
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y - r);
      ctx.lineTo(pt.x + r, pt.y);
      ctx.lineTo(pt.x, pt.y + r);
      ctx.lineTo(pt.x - r, pt.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // 7. Chests
    for (let i = 0; i < map.chests.length; i++) {
      const c = map.chests[i];
      const pt = this.worldToScreen(c.x, c.z, width, height);
      const isSelected = sel?.kind === 'chest' && sel.index === i;
      const s = Math.max(survey ? 2.5 : 6, 0.55 * this.pxPerMeter);
      ctx.fillStyle = c.rarity === 'vault' ? '#ec4899' : c.rarity === 'rare' ? '#a855f7' : '#eab308';
      ctx.strokeStyle = isSelected ? '#ffffff' : '#fef08a';
      ctx.lineWidth = isSelected ? 2.5 : 1.4;
      ctx.fillRect(pt.x - s, pt.y - s * 0.75, s * 2, s * 1.5);
      ctx.strokeRect(pt.x - s, pt.y - s * 0.75, s * 2, s * 1.5);
    }

    // 8. Extraction Seams
    for (let i = 0; i < map.seams.length; i++) {
      const sm = map.seams[i];
      const pt = this.worldToScreen(sm.x, sm.z, width, height);
      const isSelected = sel?.kind === 'seam' && sel.index === i;
      const r = Math.max(7, 0.65 * this.pxPerMeter);
      ctx.fillStyle = 'rgba(45, 212, 191, 0.35)';
      ctx.strokeStyle = isSelected ? '#ffffff' : '#2dd4bf';
      ctx.lineWidth = isSelected ? 2.5 : 2;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ccfbf1';
      ctx.font = 'bold 9px ui-monospace, monospace';
      ctx.fillText('RIFT', pt.x - 11, pt.y + 3);
    }

    // 9. Enemy Spawns
    for (let i = 0; i < map.spawns.length; i++) {
      const sp = map.spawns[i];
      const pt = this.worldToScreen(sp.x, sp.z, width, height);
      const isSelected = sel?.kind === 'spawn' && sel.index === i;
      const r = Math.max(survey && !sp.isKeeper ? 2 : 6, (sp.isKeeper ? 0.72 : 0.52) * this.pxPerMeter);
      ctx.fillStyle = sp.isKeeper ? '#be123c' : '#ef4444';
      ctx.strokeStyle = isSelected ? '#ffffff' : '#fecaca';
      ctx.lineWidth = isSelected ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Facing tick
      if (survey) continue;
      const rad = (sp.yawDeg * Math.PI) / 180;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      ctx.lineTo(pt.x - Math.sin(rad) * (r + 5), pt.y - Math.cos(rad) * (r + 5));
      ctx.stroke();

      if (this.showLabels && this.pxPerMeter >= 12) {
        ctx.font = '600 9px ui-monospace, monospace';
        ctx.fillStyle = '#fecaca';
        ctx.fillText(sp.kind.slice(0, 8), pt.x + r + 3, pt.y + 3);
      }
    }

    // 10. Player Start
    {
      const ps = map.playerStart;
      const pt = this.worldToScreen(ps.x, ps.z, width, height);
      const isSelected = sel?.kind === 'playerStart';
      const r = Math.max(8, 0.7 * this.pxPerMeter);
      ctx.fillStyle = '#0ea5e9';
      ctx.strokeStyle = isSelected ? '#ffffff' : '#bae6fd';
      ctx.lineWidth = isSelected ? 3 : 2;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px ui-monospace, monospace';
      ctx.fillText('P', pt.x - 3.5, pt.y + 3.5);
    }

    if (survey && this.showLabels) {
      ctx.save();
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#0c1018';
      ctx.fillStyle = '#e0f2fe';
      for (const poi of map.pois ?? []) {
        const pt = this.worldToScreen(poi.x, poi.z, width, height);
        ctx.strokeText(poi.name, pt.x, pt.y - 13);
        ctx.fillText(poi.name, pt.x, pt.y - 13);
      }
      ctx.restore();
    }

    // 11. Validation issue pins
    for (const issue of this.cb.getIssues()) {
      if (issue.x === undefined || issue.z === undefined) continue;
      const pt = this.worldToScreen(issue.x, issue.z, width, height);
      ctx.strokeStyle = issue.severity === 'error' ? '#ff2a55' : '#f59e0b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 14, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 12. Active drag preview (drawRoom)
    if (this.drag?.kind === 'drawRoom') {
      const gx = Math.min(this.drag.startGx, this.drag.curGx);
      const gz = Math.min(this.drag.startGz, this.drag.curGz);
      const gw = Math.max(2, Math.abs(this.drag.curGx - this.drag.startGx) + 1);
      const gd = Math.max(2, Math.abs(this.drag.curGz - this.drag.startGz) + 1);
      const overlaps = map.rooms.some((r) => roomsOverlap({ gx, gz, gw, gd }, r));
      const tl = this.worldToScreen(gx * ts, gz * ts, width, height);
      const rw = gw * ts * this.pxPerMeter;
      const rh = gd * ts * this.pxPerMeter;
      const meta = ZONE_PALETTE[this.drag.zone];
      ctx.fillStyle = overlaps ? 'rgba(239, 68, 68, 0.35)' : `${meta.color}44`;
      ctx.fillRect(tl.x, tl.y, rw, rh);
      ctx.strokeStyle = overlaps ? '#ff3b5c' : '#ffffff';
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 2;
      ctx.strokeRect(tl.x, tl.y, rw, rh);
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 11px ui-monospace, monospace';
      ctx.fillText(
        overlaps ? 'OVERLAP!' : `${meta.shortLabel} ${gw * ts}m × ${gd * ts}m`,
        tl.x + 6,
        tl.y + 16
      );
    }

    // 13. Doorway hover preview
    if (this.cb.getTool() === 'doorway' && this.hoverWorld) {
      const cand = this.findDoorwayCandidateAt(map, this.hoverWorld.x, this.hoverWorld.z);
      if (cand) {
        const tl = this.worldToScreen(cand.gx * ts, cand.gz * ts, width, height);
        ctx.fillStyle = 'rgba(250, 204, 21, 0.45)';
        ctx.fillRect(tl.x, tl.y, cand.gw * ts * this.pxPerMeter, cand.gd * ts * this.pxPerMeter);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.strokeRect(tl.x, tl.y, cand.gw * ts * this.pxPerMeter, cand.gd * ts * this.pxPerMeter);
      }
    }

    ctx.restore();
  }

  /**
   * Exports a high-resolution, pipeline-ready 2D semantic color-coded PNG
   * blueprint with region legend and metric scale bar.
   */
  public exportSemanticBlueprintPng(): string {
    const map = this.cb.getMap();
    const visual = this.cb.getVisual();
    const ts = map.tileSize || 2.0;

    let minX = -10;
    let maxX = 10;
    let minZ = -10;
    let maxZ = 10;
    if (visual && map.rooms.length > 0) {
      minX = visual.bounds.minX;
      maxX = visual.bounds.maxX;
      minZ = visual.bounds.minZ;
      maxZ = visual.bounds.maxZ;
    }

    const padM = 4;
    const worldW = Math.max(12, maxX - minX + padM * 2);
    const worldD = Math.max(12, maxZ - minZ + padM * 2);
    const legendW = 240;
    const scale = Math.min(28, Math.max(12, Math.floor(1100 / Math.max(worldW, worldD))));
    const mapPxW = Math.ceil(worldW * scale);
    const mapPxH = Math.ceil(worldD * scale);

    const out = document.createElement('canvas');
    out.width = mapPxW + legendW;
    out.height = Math.max(460, mapPxH);
    const ctx = out.getContext('2d')!;

    ctx.fillStyle = '#0b0f17';
    ctx.fillRect(0, 0, out.width, out.height);

    const ox = (padM - minX) * scale;
    const oz = (padM - minZ) * scale + Math.max(0, (out.height - mapPxH) * 0.5);
    const toPx = (wx: number, wz: number) => ({ x: ox + wx * scale, y: oz + wz * scale });

    // Rooms in solid semantic color coding
    for (const r of map.rooms) {
      const meta = resolveZoneMeta(r.zoneType, r.role);
      const color = r.zoneColor ?? meta.color;
      const tl = toPx(r.gx * ts, r.gz * ts);
      ctx.fillStyle = `${color}55`;
      ctx.fillRect(tl.x, tl.y, r.gw * ts * scale, r.gd * ts * scale);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(tl.x, tl.y, r.gw * ts * scale, r.gd * ts * scale);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px ui-monospace, monospace';
      ctx.fillText(`#${r.id} ${meta.shortLabel}`, tl.x + 8, tl.y + 18);
      ctx.font = '11px Inter, sans-serif';
      ctx.fillText(r.name, tl.x + 8, tl.y + 34);
    }

    // Walls
    if (visual) {
      ctx.strokeStyle = '#f8fafc';
      ctx.lineCap = 'round';
      for (const w of visual.wallSegments) {
        const a = toPx(w.ax, w.az);
        const b = toPx(w.bx, w.bz);
        ctx.lineWidth = Math.max(2, w.radius * 2 * scale);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    // Pillars & key entities
    for (const p of map.pillars) {
      const pt = toPx(p.x, p.z);
      ctx.fillStyle = '#94a3b8';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, Math.max(3, p.radius * scale), 0, Math.PI * 2);
      ctx.fill();
    }
    for (const sp of map.spawns) {
      const pt = toPx(sp.x, sp.z);
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const sm of map.seams) {
      const pt = toPx(sm.x, sm.z);
      ctx.fillStyle = '#2dd4bf';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
      ctx.fill();
    }
    const ps = toPx(map.playerStart.x, map.playerStart.z);
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(ps.x, ps.y, 7, 0, Math.PI * 2);
    ctx.fill();

    // Right-hand semantic legend sidebar
    ctx.fillStyle = '#111827';
    ctx.fillRect(mapPxW, 0, legendW, out.height);
    ctx.strokeStyle = '#334155';
    ctx.beginPath();
    ctx.moveTo(mapPxW, 0);
    ctx.lineTo(mapPxW, out.height);
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 15px Inter, sans-serif';
    ctx.fillText(map.name, mapPxW + 16, 30);
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`${(maxX - minX).toFixed(0)}m × ${(maxZ - minZ).toFixed(0)}m | ${ts}m grid`, mapPxW + 16, 48);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 11px ui-monospace, monospace';
    ctx.fillText('REGION COLOR KEY', mapPxW + 16, 82);

    let y = 102;
    for (const zid of ZONE_ORDER) {
      const m = ZONE_PALETTE[zid];
      ctx.fillStyle = m.color;
      ctx.fillRect(mapPxW + 16, y, 16, 16);
      ctx.fillStyle = '#f1f5f9';
      ctx.font = '600 12px Inter, sans-serif';
      ctx.fillText(m.label, mapPxW + 40, y + 12);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText(`${m.color} → role:${m.defaultRole}`, mapPxW + 40, y + 26);
      y += 40;
    }

    return out.toDataURL('image/png');
  }
}
