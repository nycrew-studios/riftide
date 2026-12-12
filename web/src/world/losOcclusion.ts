import * as THREE from 'three';
import type { CompiledPillar, CompiledVisualManifest, CompiledWallSegment } from './mapTypes';

export interface LosUniforms {
  uLosTex: { value: THREE.Texture };
  /** (minX, minZ, invSpanX, invSpanZ) mapping world XZ -> [0,1] UV */
  uLosBounds: { value: THREE.Vector4 };
  /** 1.0 when LOS occlusion shroud is active, 0.0 when disabled / overview */
  uLosEnabled: { value: number };
  /** Deep atmospheric shroud color for occluded areas */
  uLosShroudColor: { value: THREE.Color };
  /** Minimum ambient visibility in fully occluded zones (0.04..0.14) */
  uLosMinAmbient: { value: number };
}

export interface LosOcclusionController {
  uniforms: LosUniforms;
  setEnabled(enabled: boolean): void;
  toggle(): boolean;
  isEnabled(): boolean;
  update(heroX: number, heroZ: number, force?: boolean): void;
  /** Fast exact CPU LOS check (returns [0, 1]) for dimming lights, pools & props in unseen rooms */
  sampleVisibility(x: number, z: number): number;
  dispose(): void;
}

interface Seg2D {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  dx: number;
  dz: number;
}

const DEFAULT_MASK_RES = 256;

export interface LosOcclusionOptions {
  /** Where the sight veil starts and where it is complete, in metres. Defaults to the League-style 12.5 / 16.5. */
  sightInner?: number;
  sightRadius?: number;
  /** Side of the square sight mask, in texels. Large maps want more than the default 256. */
  maskRes?: number;
}
/** League-of-Legends-proportioned circular champion sight range (~65-70% of 46m tactical viewport width) */
export const LOL_SIGHT_INNER = 12.5;
export const LOL_SIGHT_RADIUS = 16.5;
const UNIFORM_RAYS = 96;
const ENDPOINT_TOLERANCE = 1e-5;

function buildBlockingSegments(walls: readonly CompiledWallSegment[]): Seg2D[] {
  const segs: Seg2D[] = [];
  for (const w of walls) {
    const dx = w.bx - w.ax;
    const dz = w.bz - w.az;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    // Slight 0.03m endpoint extension eliminates hairline numerical leaks at 90° corners
    const ux = dx / len;
    const uz = dz / len;
    const ax = w.ax - ux * 0.03;
    const az = w.az - uz * 0.03;
    const bx = w.bx + ux * 0.03;
    const bz = w.bz + uz * 0.03;
    segs.push({ ax, az, bx, bz, dx: bx - ax, dz: bz - az });
  }
  return segs;
}

/**
 * Ray-segment intersection in 2D XZ plane.
 * Ray: (ox, oz) + t * (rdx, rdz), t >= 0.
 * Segment: (ax, az) + u * (sdx, sdz), u in [0, 1].
 */
function intersectRaySegment(
  ox: number,
  oz: number,
  rdx: number,
  rdz: number,
  seg: Seg2D
): number {
  const denom = rdx * seg.dz - rdz * seg.dx;
  if (Math.abs(denom) < 1e-8) return Infinity;
  const qpx = seg.ax - ox;
  const qpz = seg.az - oz;
  const t = (qpx * seg.dz - qpz * seg.dx) / denom;
  if (t < 0.0) return Infinity;
  const u = (qpx * rdz - qpz * rdx) / denom;
  if (u < -ENDPOINT_TOLERANCE || u > 1 + ENDPOINT_TOLERANCE) return Infinity;
  return t;
}

function segmentsInSight(ox: number, oz: number, segs: readonly Seg2D[], radius: number): Seg2D[] {
  const radiusSq = radius * radius;
  return segs.filter((s) => {
    // A long wall can cross the sight disk even when both endpoints lie outside it.
    // Project onto the whole segment, including the same tolerance as the ray test.
    const x = ox - s.ax;
    const z = oz - s.az;
    const lenSq = s.dx * s.dx + s.dz * s.dz;
    if (!lenSq) return false;
    const u = (x * s.dx + z * s.dz) / lenSq;
    const t = Math.max(-ENDPOINT_TOLERANCE, Math.min(1 + ENDPOINT_TOLERANCE, u));
    return (x - t * s.dx) ** 2 + (z - t * s.dz) ** 2 <= radiusSq;
  });
}

/**
 * Computes the exact 2D visibility polygon around (ox, oz) against blocking wall segments.
 * Returns flat [x0, z0, x1, z1, ...] polygon points in CCW/angle-sorted order.
 */
export function computeVisibilityPolygon(
  ox: number,
  oz: number,
  segs: readonly Seg2D[],
  maxRadius = LOL_SIGHT_RADIUS
): number[] {
  return traceVisibilityPolygon(ox, oz, segmentsInSight(ox, oz, segs, maxRadius), maxRadius);
}

function traceVisibilityPolygon(
  ox: number,
  oz: number,
  segs: readonly Seg2D[],
  maxRadius: number
): number[] {
  const angles: number[] = [];

  // Uniform angular ring ensures smooth circular max-sight horizon
  for (let i = 0; i < UNIFORM_RAYS; i++) {
    angles.push(-Math.PI + (i / UNIFORM_RAYS) * Math.PI * 2);
  }

  // Exact angular rays to every wall endpoint (±epsilon) for crisp doorway sightlines
  const eps = 0.00075;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const a1 = Math.atan2(s.az - oz, s.ax - ox);
    const a2 = Math.atan2(s.bz - oz, s.bx - ox);
    angles.push(a1 - eps, a1, a1 + eps, a2 - eps, a2, a2 + eps);
  }

  angles.sort((a, b) => a - b);

  const pts: number[] = [];
  let prevAng = -999;
  for (let i = 0; i < angles.length; i++) {
    const ang = angles[i];
    if (ang - prevAng < 1e-5) continue;
    prevAng = ang;

    const rdx = Math.cos(ang);
    const rdz = Math.sin(ang);
    let bestT = maxRadius;

    for (let j = 0; j < segs.length; j++) {
      const t = intersectRaySegment(ox, oz, rdx, rdz, segs[j]);
      if (t < bestT) bestT = t;
    }

    pts.push(ox + rdx * bestT, oz + rdz * bestT);
  }

  return pts;
}

function createFallbackWhiteTexture(): THREE.DataTexture {
  const data = new Uint8Array([255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function appendPillarBlockers(
  out: Seg2D[],
  ox: number,
  oz: number,
  pillars: readonly CompiledPillar[],
  maxRadius: number
): void {
  const radiusSq = maxRadius * maxRadius;
  for (let i = 0; i < pillars.length; i++) {
    const p = pillars[i];
    const vx = p.x - ox;
    const vz = p.z - oz;
    // The perpendicular blocker lies entirely beyond the pillar's center.
    if (vx * vx + vz * vz > radiusSq) continue;
    const d = Math.hypot(vx, vz);
    const r = Math.max(0.35, p.radius);
    if (d <= r + 0.15 || d + r * 0.22 > maxRadius) continue;

    // Place a tangent-width blocker slightly past center (+0.22*r) so the rock/pillar
    // itself remains fully illuminated while casting a clear dark LOS shadow wedge behind it!
    const ux = vx / d;
    const uz = vz / d;
    const px = -uz;
    const pz = ux;
    const cx = p.x + ux * (r * 0.22);
    const cz = p.z + uz * (r * 0.22);
    const halfW = r * 0.96;
    const ax = cx - px * halfW;
    const az = cz - pz * halfW;
    const bx = cx + px * halfW;
    const bz = cz + pz * halfW;
    out.push({ ax, az, bx, bz, dx: bx - ax, dz: bz - az });
  }
}

/**
 * Real-time Vaultbreakers-style 2D raycasted Line-of-Sight (LOS) wall & rock pillar occlusion system.
 * Generates a soft-feathered world-space visibility texture updated whenever the hero moves
 * and provides shared GLSL uniforms to shroud unseen rooms and shadow wedges behind rocks/pillars.
 */
export function createLosOcclusion(
  wallSegments: readonly CompiledWallSegment[],
  bounds: CompiledVisualManifest['bounds'],
  initialEnabled = true,
  shroudHex = '#10151f',
  pillars: readonly CompiledPillar[] = [],
  options: LosOcclusionOptions = {}
): LosOcclusionController {
  const MAX_SIGHT_RADIUS = options.sightRadius ?? LOL_SIGHT_RADIUS;
  const SOFT_SIGHT_INNER = Math.min(options.sightInner ?? LOL_SIGHT_INNER, MAX_SIGHT_RADIUS - 0.5);
  const MASK_RES = options.maskRes ?? DEFAULT_MASK_RES;
  const wallSegs = buildBlockingSegments(wallSegments);
  let activeSegs: Seg2D[] = [];

  // Pad world bounds generously so exterior cliffside terrain stays inside [0, 1] UV
  const pad = 28.0;
  const minX = bounds.minX - pad;
  const maxX = bounds.maxX + pad;
  const minZ = bounds.minZ - pad;
  const maxZ = bounds.maxZ + pad;
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const invSpanX = 1 / spanX;
  const invSpanZ = 1 / spanZ;

  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let maskTex: THREE.Texture;

  if (typeof document !== 'undefined') {
    canvas = document.createElement('canvas');
    canvas.width = MASK_RES;
    canvas.height = MASK_RES;
    // willReadFrequently avoids Firefox/Zen Remote Accelerated Canvas2D GPU->CPU readback stalls on texImage2D!
    ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, MASK_RES, MASK_RES);
    }
    const cTex = new THREE.CanvasTexture(canvas);
    cTex.colorSpace = THREE.NoColorSpace;
    cTex.minFilter = THREE.LinearFilter;
    cTex.magFilter = THREE.LinearFilter;
    cTex.wrapS = THREE.ClampToEdgeWrapping;
    cTex.wrapT = THREE.ClampToEdgeWrapping;
    cTex.generateMipmaps = false;
    maskTex = cTex;
  } else {
    maskTex = createFallbackWhiteTexture();
  }

  let enabled = initialEnabled;
  let lastHeroX = Number.NaN;
  let lastHeroZ = Number.NaN;
  let lastUploadMs = -1000;

  const uniforms: LosUniforms = {
    uLosTex: { value: maskTex },
    uLosBounds: { value: new THREE.Vector4(minX, minZ, invSpanX, invSpanZ) },
    uLosEnabled: { value: initialEnabled ? 1.0 : 0.0 },
    uLosShroudColor: { value: new THREE.Color(shroudHex) },
    uLosMinAmbient: { value: 0.055 },
  };

  function worldToPxX(x: number): number {
    return (x - minX) * invSpanX * MASK_RES;
  }

  function worldToPxY(z: number): number {
    // Three.js CanvasTexture has flipY = true by default -> UV.y = 1 - canvasY / height.
    // Our shader samples UV = vec2((worldX - minX) * invSpanX, 1.0 - (worldZ - minZ) * invSpanZ),
    // which maps canvasY = (worldZ - minZ) * invSpanZ * MASK_RES cleanly!
    return (z - minZ) * invSpanZ * MASK_RES;
  }

  function update(heroX: number, heroZ: number, force = false): void {
    uniforms.uLosEnabled.value = enabled ? 1.0 : 0.0;
    if (!enabled && !force) return;

    const movedSq = (heroX - lastHeroX) ** 2 + (heroZ - lastHeroZ) ** 2;
    if (!force && Number.isFinite(movedSq) && movedSq < 0.01) {
      return;
    }
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
    if (!force && Number.isFinite(movedSq) && movedSq < 1.0 && nowMs - lastUploadMs < 40) {
      return;
    }
    lastUploadMs = nowMs;
    lastHeroX = heroX;
    lastHeroZ = heroZ;

    // Share the local blockers with CPU sampling, including when no canvas exists.
    activeSegs = segmentsInSight(heroX, heroZ, wallSegs, MAX_SIGHT_RADIUS);
    appendPillarBlockers(activeSegs, heroX, heroZ, pillars, MAX_SIGHT_RADIUS);

    if (!ctx || !canvas) return;

    const poly = traceVisibilityPolygon(heroX, heroZ, activeSegs, MAX_SIGHT_RADIUS);
    if (poly.length < 6) return;

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, MASK_RES, MASK_RES);

    const hx = worldToPxX(heroX);
    const hz = worldToPxY(heroZ);
    const pxPerMeter = MASK_RES / Math.max(spanX, spanZ);
    const innerR = SOFT_SIGHT_INNER * pxPerMeter;
    const outerR = MAX_SIGHT_RADIUS * pxPerMeter;

    const grad = ctx.createRadialGradient(hx, hz, innerR, hx, hz, outerR);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.55, 'rgba(255, 255, 255, 0.86)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

    ctx.beginPath();
    ctx.moveTo(worldToPxX(poly[0]), worldToPxY(poly[1]));
    for (let i = 2; i < poly.length; i += 2) {
      ctx.lineTo(worldToPxX(poly[i]), worldToPxY(poly[i + 1]));
    }
    ctx.closePath();

    // Fast GPU-bilinear feathered Fog-of-War (zero CPU shadowBlur passes!)
    ctx.fillStyle = grad;
    ctx.fill();

    // Two lightweight translucent edge strokes soften wall/pillar silhouettes without CPU Gaussian blur
    ctx.strokeStyle = grad;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.58;
    ctx.lineWidth = Math.max(2.0, pxPerMeter * 1.15);
    ctx.stroke();

    ctx.globalAlpha = 0.26;
    ctx.lineWidth = Math.max(4.0, pxPerMeter * 2.35);
    ctx.stroke();
    ctx.globalAlpha = 1.0;

    // Close-range hero clarity halo (guarantees hero feet/base are always 100% lit)
    const halo = ctx.createRadialGradient(hx, hz, pxPerMeter * 0.8, hx, hz, pxPerMeter * 2.8);
    halo.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    halo.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(hx, hz, pxPerMeter * 2.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
    maskTex.needsUpdate = true;
  }

  function sampleVisibility(x: number, z: number): number {
    if (!enabled) return 1.0;
    if (!Number.isFinite(lastHeroX) || !Number.isFinite(lastHeroZ)) return 1.0;
    const dx = x - lastHeroX;
    const dz = z - lastHeroZ;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.8) return 1.0;
    if (dist > MAX_SIGHT_RADIUS) return 0.0;

    const rdx = dx / dist;
    const rdz = dz / dist;
    for (let i = 0; i < activeSegs.length; i++) {
      const t = intersectRaySegment(lastHeroX, lastHeroZ, rdx, rdz, activeSegs[i]);
      if (t < dist - 0.55) {
        return 0.0;
      }
    }
    if (dist <= SOFT_SIGHT_INNER) return 1.0;
    return Math.max(0, 1 - (dist - SOFT_SIGHT_INNER) / (MAX_SIGHT_RADIUS - SOFT_SIGHT_INNER));
  }

  function setEnabled(on: boolean): void {
    enabled = on;
    uniforms.uLosEnabled.value = on ? 1.0 : 0.0;
    if (on && Number.isFinite(lastHeroX)) {
      update(lastHeroX, lastHeroZ, true);
    }
  }

  function toggle(): boolean {
    setEnabled(!enabled);
    return enabled;
  }

  function isEnabled(): boolean {
    return enabled;
  }

  function dispose(): void {
    maskTex.dispose();
  }

  return {
    uniforms,
    setEnabled,
    toggle,
    isEnabled,
    update,
    sampleVisibility,
    dispose,
  };
}

/**
 * Injects lightweight world-space LOS shroud sampling into any standard/basic Three.js material
 * that doesn't already go through applyDeathsDoorShader (e.g. chests, water pool, brazier flames, seams).
 */
export function applyLosShader<T extends THREE.Material>(
  material: T,
  los: LosUniforms,
  opts: { variantTag?: string; minAmbient?: number } = {}
): T {
  const prevCache = material.customProgramCacheKey?.bind(material);
  const tag = opts.variantTag ?? 'std';
  const minAmb = opts.minAmbient ?? 0.04;
  material.customProgramCacheKey = () =>
    `${prevCache ? prevCache() : material.type}_los_${tag}`;

  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile.call(material, shader, renderer);
    shader.uniforms.uLosTex = los.uLosTex;
    shader.uniforms.uLosBounds = los.uLosBounds;
    shader.uniforms.uLosEnabled = los.uLosEnabled;
    shader.uniforms.uLosShroudColor = los.uLosShroudColor;
    shader.uniforms.uLosLocalMin = { value: minAmb };

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      '#include <common>\nvarying vec3 vLosWorldPos;\n'
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      /* glsl */ `
#include <worldpos_vertex>
{
  vec4 losWp = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    losWp = batchingMatrix * losWp;
  #endif
  #ifdef USE_INSTANCING
    losWp = instanceMatrix * losWp;
  #endif
  vLosWorldPos = ( modelMatrix * losWp ).xyz;
}
`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      /* glsl */ `
#include <common>
varying vec3 vLosWorldPos;
uniform sampler2D uLosTex;
uniform vec4 uLosBounds;
uniform float uLosEnabled;
uniform vec3 uLosShroudColor;
uniform float uLosLocalMin;
`
    );

    const losSnippet = /* glsl */ `
if ( uLosEnabled > 0.5 ) {
  vec2 losUv = vec2(
    ( vLosWorldPos.x - uLosBounds.x ) * uLosBounds.z,
    1.0 - ( vLosWorldPos.z - uLosBounds.y ) * uLosBounds.w
  );
  float inB = step( 0.0, losUv.x ) * step( losUv.x, 1.0 ) * step( 0.0, losUv.y ) * step( losUv.y, 1.0 );
  float rawFow = texture2D( uLosTex, clamp( losUv, 0.0, 1.0 ) ).r * inB;
  float fowVis = smoothstep( 0.05, 0.92, rawFow );
  float luma = dot( gl_FragColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
  vec3 desat = mix( gl_FragColor.rgb, vec3( luma ) * vec3( 0.66, 0.76, 1.16 ), 0.74 );
  vec3 fogged = mix( uLosShroudColor * 0.75, desat * max( 0.30, uLosLocalMin ) + uLosShroudColor * 0.36, 0.74 );
  gl_FragColor.rgb = mix( fogged, gl_FragColor.rgb, fowVis );
}
`;

    if (material.transparent) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        /* glsl */ `
if ( uLosEnabled > 0.5 ) {
  vec2 losUv = vec2(
    ( vLosWorldPos.x - uLosBounds.x ) * uLosBounds.z,
    1.0 - ( vLosWorldPos.z - uLosBounds.y ) * uLosBounds.w
  );
  float inB = step( 0.0, losUv.x ) * step( losUv.x, 1.0 ) * step( 0.0, losUv.y ) * step( losUv.y, 1.0 );
  float losVis = smoothstep( 0.08, 0.85, texture2D( uLosTex, clamp( losUv, 0.0, 1.0 ) ).r * inB );
  gl_FragColor.rgb = mix( uLosShroudColor * 0.15, gl_FragColor.rgb, losVis );
  gl_FragColor.a *= losVis;
}
#include <dithering_fragment>
`
      );
    } else {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `${losSnippet}\n#include <dithering_fragment>`
      );
    }
  };
  material.needsUpdate = true;
  return material;
}
