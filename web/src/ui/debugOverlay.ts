import * as THREE from 'three';
import type { ActorSnapshot, DebugShape } from '../sim/types';
import { sampleGroundHeight, type CompiledVisualManifest } from '../world/mapTypes';

export interface DebugColliderOverlay {
  group: THREE.Group;
  isVisible(): boolean;
  setVisible(visible: boolean): void;
  toggle(): boolean;
  update(shapes: readonly DebugShape[], actors?: readonly ActorSnapshot[]): void;
  dispose(): void;
}

const STATIC_COLOR = new THREE.Color('#38e8ff');
const HURTBOX_COLOR = new THREE.Color('#45f57b');
const HITBOX_ACTIVE_COLOR = new THREE.Color('#ff4757');
const HITBOX_STARTUP_COLOR = new THREE.Color('#ffcf48');

function pushLine(
  out: number[],
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number
): void {
  out.push(x0, y0, z0, x1, y1, z1);
}

function pushCircleXZ(
  out: number[],
  cx: number,
  y: number,
  cz: number,
  radius: number,
  segments = 20
): void {
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    pushLine(
      out,
      cx + Math.cos(a0) * radius,
      y,
      cz + Math.sin(a0) * radius,
      cx + Math.cos(a1) * radius,
      y,
      cz + Math.sin(a1) * radius
    );
  }
}

function pushCapsuleXZ(
  out: number[],
  ax: number,
  az: number,
  bx: number,
  bz: number,
  y: number,
  radius: number,
  arcSegs = 10
): void {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len < 1e-5) {
    pushCircleXZ(out, ax, y, az, radius, arcSegs * 2);
    return;
  }

  const ux = dx / len;
  const uz = dz / len;
  const nx = -uz;
  const nz = ux;

  // Two parallel side rails
  pushLine(out, ax + nx * radius, y, az + nz * radius, bx + nx * radius, y, bz + nz * radius);
  pushLine(out, ax - nx * radius, y, az - nz * radius, bx - nx * radius, y, bz - nz * radius);

  // Endcap semicircles at A and B
  const baseAngle = Math.atan2(nz, nx);
  for (let i = 0; i < arcSegs; i++) {
    const t0 = (i / arcSegs) * Math.PI;
    const t1 = ((i + 1) / arcSegs) * Math.PI;
    // Cap at A (sweeping away from B)
    const a0 = baseAngle + t0;
    const a1 = baseAngle + t1;
    pushLine(
      out,
      ax + Math.cos(a0) * radius,
      y,
      az + Math.sin(a0) * radius,
      ax + Math.cos(a1) * radius,
      y,
      az + Math.sin(a1) * radius
    );
    // Cap at B (sweeping away from A)
    const b0 = baseAngle - t0;
    const b1 = baseAngle - t1;
    pushLine(
      out,
      bx + Math.cos(b0) * radius,
      y,
      bz + Math.sin(b0) * radius,
      bx + Math.cos(b1) * radius,
      y,
      bz + Math.sin(b1) * radius
    );
  }
}

function buildStaticColliderGeometry(manifest: CompiledVisualManifest): THREE.BufferGeometry {
  const verts: number[] = [];

  for (const w of manifest.wallSegments) {
    const gy = sampleGroundHeight(manifest, (w.ax + w.bx) * 0.5, (w.az + w.bz) * 0.5);
    const yLo = gy + 0.14;
    const yHi = gy + 1.35;
    pushCapsuleXZ(verts, w.ax, w.az, w.bx, w.bz, yLo, w.radius, 6);
    pushCapsuleXZ(verts, w.ax, w.az, w.bx, w.bz, yHi, w.radius, 6);
    // Vertical posts at capsule endpoints to show height parity
    pushLine(verts, w.ax, yLo, w.az, w.ax, yHi, w.az);
    pushLine(verts, w.bx, yLo, w.bz, w.bx, yHi, w.bz);
  }

  for (const p of manifest.pillars) {
    const gy = sampleGroundHeight(manifest, p.x, p.z);
    const yLo = gy + 0.14;
    const yHi = gy + 1.55;
    pushCircleXZ(verts, p.x, yLo, p.z, p.radius, 24);
    pushCircleXZ(verts, p.x, yHi, p.z, p.radius, 24);
    pushLine(verts, p.x + p.radius, yLo, p.z, p.x + p.radius, yHi, p.z);
    pushLine(verts, p.x - p.radius, yLo, p.z, p.x - p.radius, yHi, p.z);
    pushLine(verts, p.x, yLo, p.z + p.radius, p.x, yHi, p.z + p.radius);
    pushLine(verts, p.x, yLo, p.z - p.radius, p.x, yHi, p.z - p.radius);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return geo;
}

export function isDebugCollidersEnabledFromUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  const dbg = params.get('debug');
  return dbg === 'colliders' || dbg === '1' || dbg === 'true';
}

export function createDebugOverlay(
  manifest: CompiledVisualManifest,
  initialVisible = isDebugCollidersEnabledFromUrl()
): DebugColliderOverlay {
  const group = new THREE.Group();
  group.name = 'debug_collider_overlay';
  group.visible = initialVisible;

  // 1. Static geometry: exact WallSegment capsules & PillarDef circles
  const staticGeo = buildStaticColliderGeometry(manifest);
  const staticMat = new THREE.LineBasicMaterial({
    color: STATIC_COLOR,
    transparent: true,
    opacity: 0.92,
    depthTest: true,
  });
  const staticLines = new THREE.LineSegments(staticGeo, staticMat);
  staticLines.name = 'debug_static_colliders';
  staticLines.renderOrder = 20;
  group.add(staticLines);

  // 2. Dynamic geometry buffer for live hurtboxes & hitboxes (pre-allocated)
  const MAX_DYNAMIC_VERTS = 16384;
  const dynPosArray = new Float32Array(MAX_DYNAMIC_VERTS * 3);
  const dynColArray = new Float32Array(MAX_DYNAMIC_VERTS * 3);

  const dynGeo = new THREE.BufferGeometry();
  const dynPosAttr = new THREE.BufferAttribute(dynPosArray, 3);
  dynPosAttr.setUsage(THREE.DynamicDrawUsage);
  const dynColAttr = new THREE.BufferAttribute(dynColArray, 3);
  dynColAttr.setUsage(THREE.DynamicDrawUsage);
  dynGeo.setAttribute('position', dynPosAttr);
  dynGeo.setAttribute('color', dynColAttr);
  dynGeo.setDrawRange(0, 0);

  const dynMat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
  });
  const dynLines = new THREE.LineSegments(dynGeo, dynMat);
  dynLines.name = 'debug_dynamic_shapes';
  dynLines.frustumCulled = false;
  dynLines.renderOrder = 25;
  group.add(dynLines);

  let vertCursor = 0;

  const emitSeg = (
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    col: THREE.Color
  ): void => {
    if (vertCursor + 2 > MAX_DYNAMIC_VERTS) return;
    const i0 = vertCursor * 3;
    dynPosArray[i0] = x0;
    dynPosArray[i0 + 1] = y0;
    dynPosArray[i0 + 2] = z0;
    dynColArray[i0] = col.r;
    dynColArray[i0 + 1] = col.g;
    dynColArray[i0 + 2] = col.b;

    const i1 = (vertCursor + 1) * 3;
    dynPosArray[i1] = x1;
    dynPosArray[i1 + 1] = y1;
    dynPosArray[i1 + 2] = z1;
    dynColArray[i1] = col.r;
    dynColArray[i1 + 1] = col.g;
    dynColArray[i1 + 2] = col.b;

    vertCursor += 2;
  };

  const emitCircle = (
    cx: number,
    y: number,
    cz: number,
    radius: number,
    col: THREE.Color,
    segs = 18
  ): void => {
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      emitSeg(
        cx + Math.cos(a0) * radius,
        y,
        cz + Math.sin(a0) * radius,
        cx + Math.cos(a1) * radius,
        y,
        cz + Math.sin(a1) * radius,
        col
      );
    }
  };

  const emitArcWedge = (
    shape: DebugShape,
    fx: number,
    fz: number,
    col: THREE.Color
  ): void => {
    // right = (-fz, fx), forward = (fx, fz) matches combat_core local_to_world
    const rx = -fz;
    const rz = fx;

    const rawFrom = shape.angleFrom;
    const rawTo = shape.angleTo;
    const span = rawTo - rawFrom;
    const toRad = Math.abs(span) > Math.PI * 2 + 0.05 || Math.abs(rawFrom) > Math.PI * 2 || Math.abs(rawTo) > Math.PI * 2
      ? Math.PI / 180
      : 1;
    const aFrom = rawFrom * toRad;
    const aTo = rawTo * toRad;

    const yLo = Math.max(0.10, shape.ay);
    const yHi = Math.max(yLo + 0.15, Math.min(1.4, shape.by));
    const rings = [yLo, yHi];
    const segs = Math.max(8, Math.min(32, Math.ceil(Math.abs(aTo - aFrom) / (Math.PI / 12))));

    const dirAt = (rad: number): [number, number] => {
      const s = Math.sin(rad);
      const c = Math.cos(rad);
      return [rx * s + fx * c, rz * s + fz * c];
    };

    for (const y of rings) {
      for (let i = 0; i < segs; i++) {
        const r0 = aFrom + (i / segs) * (aTo - aFrom);
        const r1 = aFrom + ((i + 1) / segs) * (aTo - aFrom);
        const [d0x, d0z] = dirAt(r0);
        const [d1x, d1z] = dirAt(r1);

        // Outer arc
        emitSeg(
          shape.ax + d0x * shape.radius,
          y,
          shape.az + d0z * shape.radius,
          shape.ax + d1x * shape.radius,
          y,
          shape.az + d1z * shape.radius,
          col
        );
        // Inner arc
        if (shape.inner > 0.02) {
          emitSeg(
            shape.ax + d0x * shape.inner,
            y,
            shape.az + d0z * shape.inner,
            shape.ax + d1x * shape.inner,
            y,
            shape.az + d1z * shape.inner,
            col
          );
        }
      }

      // Radial side edges (skip if full 360-degree sweep)
      if (Math.abs(aTo - aFrom) < Math.PI * 2 - 0.02) {
        const [s0x, s0z] = dirAt(aFrom);
        const [s1x, s1z] = dirAt(aTo);
        emitSeg(
          shape.ax + s0x * shape.inner,
          y,
          shape.az + s0z * shape.inner,
          shape.ax + s0x * shape.radius,
          y,
          shape.az + s0z * shape.radius,
          col
        );
        emitSeg(
          shape.ax + s1x * shape.inner,
          y,
          shape.az + s1z * shape.inner,
          shape.ax + s1x * shape.radius,
          y,
          shape.az + s1z * shape.radius,
          col
        );
      }
    }
  };

  function update(shapes: readonly DebugShape[], actors?: readonly ActorSnapshot[]): void {
    if (!group.visible) return;

    vertCursor = 0;
    const actorFacing = new Map<number, [number, number]>();
    if (actors) {
      for (const a of actors) {
        const len = Math.hypot(a.faceX, a.faceZ);
        if (len > 1e-4) {
          actorFacing.set(a.id, [a.faceX / len, a.faceZ / len]);
        }
      }
    }

    for (const s of shapes) {
      const col = s.isHurtbox
        ? HURTBOX_COLOR
        : s.active
          ? HITBOX_ACTIVE_COLOR
          : HITBOX_STARTUP_COLOR;

      if (s.kind === 2) {
        // Arc wedge hitbox
        let fx = 0;
        let fz = -1;
        const fromActor = actorFacing.get(s.actorId);
        if (fromActor) {
          fx = fromActor[0];
          fz = fromActor[1];
        } else {
          // Fallback if bridge packed unit forward into (bx, bz)
          const bLen = Math.hypot(s.bx, s.bz);
          if (Math.abs(bLen - 1.0) < 0.08 && Math.hypot(s.bx - s.ax, s.bz - s.az) > 0.05) {
            fx = s.bx / bLen;
            fz = s.bz / bLen;
          }
        }
        emitArcWedge(s, fx, fz, col);
      } else if (s.kind === 1) {
        // Sphere
        const cy = Math.max(0.12, s.ay);
        emitCircle(s.ax, cy, s.az, s.radius, col, 16);
        emitCircle(s.ax, Math.min(1.2, cy + 0.3), s.az, s.radius * 0.7, col, 12);
      } else {
        // Capsule (hurtboxes & weapon capsules)
        const yLo = Math.max(0.10, s.ay);
        const yHi = Math.max(yLo + 0.2, Math.min(1.8, s.by));
        const dx = s.bx - s.ax;
        const dz = s.bz - s.az;
        if (Math.hypot(dx, dz) < 0.05) {
          // Vertical actor hurtbox capsule
          emitCircle(s.ax, yLo, s.az, s.radius, col, 18);
          emitCircle(s.ax, Math.min(1.2, yHi), s.az, s.radius, col, 18);
          emitSeg(s.ax + s.radius, yLo, s.az, s.ax + s.radius, Math.min(1.2, yHi), s.az, col);
          emitSeg(s.ax - s.radius, yLo, s.az, s.ax - s.radius, Math.min(1.2, yHi), s.az, col);
        } else {
          // Horizontal / angled weapon capsule
          const midY = Math.max(0.14, (yLo + yHi) * 0.5);
          const capVerts: number[] = [];
          pushCapsuleXZ(capVerts, s.ax, s.az, s.bx, s.bz, midY, s.radius, 8);
          for (let i = 0; i < capVerts.length; i += 6) {
            emitSeg(
              capVerts[i],
              capVerts[i + 1],
              capVerts[i + 2],
              capVerts[i + 3],
              capVerts[i + 4],
              capVerts[i + 5],
              col
            );
          }
        }
      }
    }

    dynPosAttr.needsUpdate = true;
    dynColAttr.needsUpdate = true;
    dynGeo.setDrawRange(0, vertCursor);
  }

  function setVisible(visible: boolean): void {
    group.visible = visible;
  }

  function toggle(): boolean {
    group.visible = !group.visible;
    return group.visible;
  }

  function isVisible(): boolean {
    return group.visible;
  }

  function dispose(): void {
    staticGeo.dispose();
    staticMat.dispose();
    dynGeo.dispose();
    dynMat.dispose();
    group.clear();
  }

  return {
    group,
    isVisible,
    setVisible,
    toggle,
    update,
    dispose,
  };
}
