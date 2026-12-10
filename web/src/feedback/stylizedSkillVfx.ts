import * as THREE from 'three';

/**
 * Vefects-inspired Stylized VFX & Area-of-Effect VFX system:
 * 1) SlashWave       — 3D curved tilted anime crescent slash arcs with sweeping UV energy blades & erosion dissolve
 * 2) EnergyBeam      — Vertical tapered sky-beams & rising helical vortex pillars
 * 3) ShockwaveDome   — Expanding Fresnel-rim stylized AOE hemispheres with caustic bands
 * 4) PiercingCone    — Directional sonic wind-tunnel / arcane lance cones + shock rings
 * 5) AoeRuneCircle   — Procedural multi-ring counter-rotating Vefects AOE sigil decals (solar / nature / arcane)
 *
 * All meshes are pooled with `visible = false` when idle (0 idle draw calls).
 */

const SLASH_POOL = 12;
const BEAM_POOL = 8;
const DOME_POOL = 8;
const CONE_POOL = 10;
const RUNE_POOL = 10;

const COMMON_NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p *= 2.12;
    a *= 0.45;
  }
  return v;
}
`;

// ── 1. SlashWave: Curved 3D crescent ribbon geometry (UV.x = sweep 0..1, UV.y = inner 0..outer 1) ──
function buildCurvedSlashGeo(arcRad: number, innerR: number, outerR: number, segs = 36): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const halfArc = arcRad * 0.5;

  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const ang = -halfArc + u * arcRad;
    // Crescent taper: narrow tail & razor tip, fat energized middle
    const widthProfile = Math.sin(Math.pow(u, 0.68) * Math.PI);
    const rIn = outerR - (outerR - innerR) * (0.12 + 0.88 * widthProfile);
    const rOut = outerR;
    // Slight vertical wave lift for 3D heroic silhouette from isometric camera
    const yLift = Math.sin(u * Math.PI) * 0.14;
    const s = Math.sin(ang);
    const c = Math.cos(ang);

    // Inner vertex
    pos.push(s * rIn, yLift * 0.35, c * rIn);
    uvs.push(u, 0.0);
    // Outer vertex
    pos.push(s * rOut, yLift, c * rOut);
    uvs.push(u, 1.0);

    if (i < segs) {
      const b = i * 2;
      idx.push(b, b + 1, b + 3, b, b + 3, b + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  return geo;
}

const SLASH_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SLASH_FRAG = /* glsl */ `
uniform float uProgress;
uniform float uSweepDir;
uniform vec3 uCoreColor;
uniform vec3 uMidColor;
uniform vec3 uEdgeColor;
uniform float uIntensity;
varying vec2 vUv;
${COMMON_NOISE_GLSL}

void main() {
  float u = uSweepDir >= 0.0 ? vUv.x : (1.0 - vUv.x);
  float v = vUv.y;

  // Sweep reveal + catching tail dissolve (true anime/Vefects smear timing)
  float head = smoothstep(0.0, 0.28, uProgress);
  float tail = smoothstep(0.18, 1.0, uProgress) * 1.15;
  float headMask = 1.0 - smoothstep(head - 0.12, head + 0.02, u);
  float tailMask = smoothstep(tail - 0.35, tail + 0.05, u);

  // Painterly stretched noise streaks along arc
  float n1 = fbm2(vec2(u * 6.5 - uProgress * 3.8, v * 3.2));
  float n2 = vnoise(vec2(u * 14.0 - uProgress * 6.0, v * 6.0));
  float streak = mix(n1, n2, 0.42);

  // Outer razor rim + radial falloff
  float radial = smoothstep(0.0, 0.32, v) * (1.0 - smoothstep(0.94, 1.0, v));
  float outerRim = smoothstep(0.68, 0.96, v);
  float bladeMask = headMask * tailMask * radial;

  // Crisp cel erosion as slash dissipates
  float erodeThreshold = uProgress * 0.62 + (1.0 - v) * 0.28;
  float celAlpha = smoothstep(erodeThreshold - 0.08, erodeThreshold + 0.10, streak + outerRim * 0.55) * bladeMask;
  float tipBoost = smoothstep(0.55, 0.98, u) * outerRim;

  vec3 col = mix(uEdgeColor, uMidColor, smoothstep(0.18, 0.68, v + streak * 0.25));
  col = mix(col, uCoreColor, smoothstep(0.64, 0.94, outerRim + tipBoost * 0.65));

  float fade = (1.0 - smoothstep(0.65, 1.0, uProgress));
  float alpha = clamp(celAlpha * fade * 1.25, 0.0, 1.0);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col * uIntensity * (0.9 + outerRim * 0.85), alpha);
}
`;

// ── 2. EnergyBeam: Vertical tapered sky-pillar / rising helical vortex cylinder ──
const BEAM_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vViewDirW;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vViewDirW = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BEAM_FRAG = /* glsl */ `
uniform float uProgress;
uniform float uSwirl;
uniform vec3 uCoreColor;
uniform vec3 uMidColor;
uniform vec3 uEdgeColor;
uniform float uIntensity;
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vViewDirW;
${COMMON_NOISE_GLSL}

void main() {
  // Helical upward-scrolling plasma/flame ribbons
  float angleUv = vUv.x * 6.0 + vUv.y * uSwirl - uProgress * 4.5;
  float scrollY = vUv.y * 3.4 - uProgress * 5.8;
  float n1 = fbm2(vec2(angleUv, scrollY));
  float n2 = vnoise(vec2(vUv.x * 12.0 - uProgress * 5.0, vUv.y * 5.0 - uProgress * 8.0));
  float ribbons = smoothstep(0.28, 0.78, n1 * 0.7 + n2 * 0.35);

  // Soft base & top taper + intense vertical core near center of cylinder
  float vFade = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.58, 1.0, vUv.y));
  float fresnel = abs(dot(normalize(vNormalW), normalize(vViewDirW)));
  float coreMask = smoothstep(0.25, 0.92, fresnel);
  float rimMask = pow(1.0 - fresnel, 1.6);

  float lifeEnv = smoothstep(0.0, 0.12, uProgress) * (1.0 - smoothstep(0.55, 1.0, uProgress));
  float erode = smoothstep(uProgress * 0.58, uProgress * 0.58 + 0.16, ribbons + coreMask * 0.35);

  vec3 col = mix(uEdgeColor, uMidColor, smoothstep(0.15, 0.72, ribbons + rimMask * 0.35));
  col = mix(col, uCoreColor, smoothstep(0.55, 0.96, coreMask * (0.65 + ribbons * 0.45)));

  float alpha = clamp(vFade * erode * lifeEnv * (0.45 + ribbons * 0.75 + coreMask * 0.45), 0.0, 1.0);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col * uIntensity, alpha);
}
`;

// ── 3. ShockwaveDome: Fresnel-rim stylized AOE hemisphere ──
const DOME_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vViewDirW;
varying float vHeight;
void main() {
  vUv = uv;
  vHeight = position.y;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vViewDirW = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const DOME_FRAG = /* glsl */ `
uniform float uProgress;
uniform vec3 uCoreColor;
uniform vec3 uMidColor;
uniform vec3 uEdgeColor;
uniform float uIntensity;
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vViewDirW;
varying float vHeight;
${COMMON_NOISE_GLSL}

void main() {
  float ndotv = abs(dot(normalize(vNormalW), normalize(vViewDirW)));
  float fresnel = pow(1.0 - ndotv, 2.2);

  // Stylized ground-contact band + rising caustic wave
  float groundBand = 1.0 - smoothstep(0.0, 0.28, vHeight);
  float n = fbm2(vec2(vUv.x * 10.0 + uProgress * 1.8, vUv.y * 6.0 - uProgress * 3.5));
  float caustic = smoothstep(0.46, 0.82, n);

  float lifeEnv = smoothstep(0.0, 0.12, uProgress) * pow(1.0 - uProgress, 1.35);
  float shell = clamp(fresnel * 1.25 + groundBand * 0.95 + caustic * 0.35 * (1.0 - uProgress), 0.0, 1.0);

  vec3 col = mix(uEdgeColor, uMidColor, smoothstep(0.15, 0.72, fresnel + caustic * 0.3));
  col = mix(col, uCoreColor, smoothstep(0.58, 0.95, fresnel * 0.8 + groundBand * 0.75));

  float alpha = clamp(shell * lifeEnv, 0.0, 1.0);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col * uIntensity, alpha);
}
`;

// ── 4. PiercingCone: Directional anime wind-tunnel / sonic spear blast ──
const CONE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CONE_FRAG = /* glsl */ `
uniform float uProgress;
uniform vec3 uCoreColor;
uniform vec3 uMidColor;
uniform vec3 uEdgeColor;
uniform float uIntensity;
varying vec2 vUv;
${COMMON_NOISE_GLSL}

void main() {
  // vUv.y = 0 at narrow tip (front), 1 at wide mouth (tail)
  float along = 1.0 - vUv.y;
  float streaks = fbm2(vec2(vUv.x * 9.0, along * 4.5 - uProgress * 9.0));
  float ring1 = exp(-pow((along - fract(uProgress * 2.2)) * 8.0, 2.0));
  float ring2 = exp(-pow((along - fract(uProgress * 2.2 + 0.5)) * 9.0, 2.0));

  float edgeFade = smoothstep(0.0, 0.12, along) * (1.0 - smoothstep(0.75, 1.0, along));
  float lifeEnv = smoothstep(0.0, 0.10, uProgress) * (1.0 - smoothstep(0.45, 1.0, uProgress));
  float energy = smoothstep(0.28, 0.82, streaks) * 0.85 + (ring1 + ring2) * 0.65;

  vec3 col = mix(uEdgeColor, uMidColor, smoothstep(0.15, 0.75, streaks));
  col = mix(col, uCoreColor, smoothstep(0.55, 0.98, ring1 + ring2 + (1.0 - along) * 0.45));

  float alpha = clamp(energy * edgeFade * lifeEnv, 0.0, 1.0);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col * uIntensity, alpha);
}
`;

// ── 5. AoeRuneCircle: Procedural Vefects-style stylized AOE spell sigil disc ──
const RUNE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const RUNE_FRAG = /* glsl */ `
uniform float uProgress;
uniform float uStyle; // 0 = solar/knight, 1 = nature/ranger, 2 = arcane/mage
uniform vec3 uCoreColor;
uniform vec3 uMidColor;
uniform vec3 uEdgeColor;
uniform float uIntensity;
varying vec2 vUv;
${COMMON_NOISE_GLSL}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);

  // Counter-rotating angles
  float aOuter = a + uProgress * 2.4;
  float aInner = a - uProgress * 3.8;

  // Crisp outer perimeter ring + dashed rune band
  float outerRing = smoothstep(0.045, 0.01, abs(r - 0.92));
  float midRing = smoothstep(0.032, 0.008, abs(r - 0.70));
  float innerRing = smoothstep(0.028, 0.008, abs(r - 0.42));

  // Style-specific geometric crest & rune segments
  float segCount = uStyle < 0.5 ? 8.0 : (uStyle < 1.5 ? 6.0 : 12.0);
  float runeBand = smoothstep(0.73, 0.75, r) * (1.0 - smoothstep(0.87, 0.89, r));
  float runeDash = smoothstep(0.15, 0.35, sin(aOuter * segCount) * 0.5 + 0.5) *
                   smoothstep(0.2, 0.6, sin(aOuter * segCount * 3.0 + 1.2) * 0.5 + 0.5);

  // Inner star / petal / arcane hexagram geometry
  float starSpokes = uStyle < 0.5 ? 4.0 : (uStyle < 1.5 ? 6.0 : 6.0);
  float starWave = abs(cos(aInner * starSpokes * 0.5));
  float starRadius = 0.28 + 0.36 * pow(starWave, uStyle < 0.5 ? 2.8 : 1.6);
  float starLine = smoothstep(0.035, 0.009, abs(r - starRadius)) * step(r, 0.72);

  // Expanding shockwave pulse ring traveling 0 -> 0.96
  float pulseR = clamp(uProgress * 1.15, 0.0, 0.96);
  float pulseRing = smoothstep(0.085, 0.01, abs(r - pulseR)) * (1.0 - uProgress * 0.65);

  // Soft noisy ground glow fill inside the circle
  float n = fbm2(p * 3.6 + vec2(uProgress * 1.6, -uProgress * 1.2));
  float fillGlow = (1.0 - smoothstep(0.15, 0.96, r)) * (0.18 + 0.24 * n);

  float pattern = clamp(
    outerRing * 1.1 +
    midRing * 0.85 +
    innerRing * 0.75 +
    runeBand * runeDash * 0.95 +
    starLine * 0.95 +
    pulseRing * 1.15 +
    fillGlow,
    0.0,
    1.5
  );

  float lifeEnv = smoothstep(0.0, 0.09, uProgress) * (1.0 - smoothstep(0.62, 1.0, uProgress));
  vec3 col = mix(uEdgeColor, uMidColor, smoothstep(0.18, 0.65, pattern));
  col = mix(col, uCoreColor, smoothstep(0.75, 1.25, pattern));

  float alpha = clamp(pattern * lifeEnv, 0.0, 1.0);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col * uIntensity, alpha);
}
`;

interface SlashSlot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  life: number;
  baseScale: number;
  endScale: number;
  spinSpeed: number;
}

interface BeamSlot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  life: number;
  r0: number;
  r1: number;
  height: number;
}

interface DomeSlot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  life: number;
  r0: number;
  r1: number;
  squashY: number;
}

interface ConeSlot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  life: number;
  startLen: number;
  endLen: number;
  radius: number;
  vx: number;
  vz: number;
}

interface RuneSlot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  life: number;
  r0: number;
  r1: number;
}

export interface SlashWaveOpts {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch?: number;
  roll?: number;
  radius?: number;
  endRadius?: number;
  life?: number;
  sweepDir?: 1 | -1;
  spinSpeed?: number;
  coreColor?: string;
  midColor?: string;
  edgeColor?: string;
  intensity?: number;
  fullCircle?: boolean;
}

export interface EnergyBeamOpts {
  x: number;
  y?: number;
  z: number;
  startRadius?: number;
  endRadius?: number;
  height?: number;
  life?: number;
  swirl?: number;
  coreColor?: string;
  midColor?: string;
  edgeColor?: string;
  intensity?: number;
}

export interface ShockwaveDomeOpts {
  x: number;
  y?: number;
  z: number;
  startRadius?: number;
  endRadius?: number;
  squashY?: number;
  life?: number;
  coreColor?: string;
  midColor?: string;
  edgeColor?: string;
  intensity?: number;
}

export interface PiercingConeOpts {
  x: number;
  y: number;
  z: number;
  dirX: number;
  dirZ: number;
  startLen?: number;
  endLen?: number;
  radius?: number;
  speed?: number;
  life?: number;
  coreColor?: string;
  midColor?: string;
  edgeColor?: string;
  intensity?: number;
}

export interface AoeRuneOpts {
  x: number;
  y?: number;
  z: number;
  startRadius?: number;
  endRadius?: number;
  life?: number;
  style?: 'solar' | 'nature' | 'arcane';
  coreColor?: string;
  midColor?: string;
  edgeColor?: string;
  intensity?: number;
}

export class StylizedSkillVfx {
  public readonly group = new THREE.Group();

  private readonly arcGeo: THREE.BufferGeometry;
  private readonly fullArcGeo: THREE.BufferGeometry;
  private readonly beamGeo: THREE.CylinderGeometry;
  private readonly domeGeo: THREE.SphereGeometry;
  private readonly coneGeo: THREE.CylinderGeometry;
  private readonly runeGeo: THREE.PlaneGeometry;

  private readonly slashes: SlashSlot[] = [];
  private readonly beams: BeamSlot[] = [];
  private readonly domes: DomeSlot[] = [];
  private readonly cones: ConeSlot[] = [];
  private readonly runes: RuneSlot[] = [];

  private slashCursor = 0;
  private beamCursor = 0;
  private domeCursor = 0;
  private coneCursor = 0;
  private runeCursor = 0;

  constructor(parent?: THREE.Object3D) {
    this.group.name = 'StylizedSkillVfx';

    this.arcGeo = buildCurvedSlashGeo(Math.PI * 1.18, 0.38, 1.0, 32);
    this.fullArcGeo = buildCurvedSlashGeo(Math.PI * 1.92, 0.42, 1.0, 44);

    // Cylinder y in [0, 1] so scaling Y grows cleanly upward from ground
    this.beamGeo = new THREE.CylinderGeometry(0.68, 1.0, 1.0, 24, 1, true);
    this.beamGeo.translate(0, 0.5, 0);

    // Upper hemisphere dome
    this.domeGeo = new THREE.SphereGeometry(1.0, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.52);

    // Tapered wind-tunnel cone oriented along +Z (tip at +1, wide mouth at 0)
    this.coneGeo = new THREE.CylinderGeometry(0.08, 1.0, 1.0, 20, 1, true);
    this.coneGeo.translate(0, 0.5, 0);
    this.coneGeo.rotateX(Math.PI * 0.5);

    this.runeGeo = new THREE.PlaneGeometry(2.0, 2.0);
    this.runeGeo.rotateX(-Math.PI * 0.5);

    for (let i = 0; i < SLASH_POOL; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: SLASH_VERT,
        fragmentShader: SLASH_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        forceSinglePass: true,
        uniforms: {
          uProgress: { value: 0 },
          uSweepDir: { value: 1 },
          uCoreColor: { value: new THREE.Color('#fffef0') },
          uMidColor: { value: new THREE.Color('#ffaa2b') },
          uEdgeColor: { value: new THREE.Color('#d92b1e') },
          uIntensity: { value: 1.85 },
        },
      });
      const mesh = new THREE.Mesh(this.arcGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 16;
      this.group.add(mesh);
      this.slashes.push({ mesh, mat, active: false, age: 0, life: 0.25, baseScale: 2, endScale: 2.5, spinSpeed: 0 });
    }

    for (let i = 0; i < BEAM_POOL; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: BEAM_VERT,
        fragmentShader: BEAM_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        forceSinglePass: true,
        uniforms: {
          uProgress: { value: 0 },
          uSwirl: { value: 3.5 },
          uCoreColor: { value: new THREE.Color('#ffffff') },
          uMidColor: { value: new THREE.Color('#80e8ff') },
          uEdgeColor: { value: new THREE.Color('#6a3dff') },
          uIntensity: { value: 1.75 },
        },
      });
      const mesh = new THREE.Mesh(this.beamGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 15;
      this.group.add(mesh);
      this.beams.push({ mesh, mat, active: false, age: 0, life: 0.6, r0: 0.6, r1: 1.4, height: 8 });
    }

    for (let i = 0; i < DOME_POOL; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: DOME_VERT,
        fragmentShader: DOME_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        forceSinglePass: true,
        uniforms: {
          uProgress: { value: 0 },
          uCoreColor: { value: new THREE.Color('#ffffff') },
          uMidColor: { value: new THREE.Color('#68e8ff') },
          uEdgeColor: { value: new THREE.Color('#5a32ff') },
          uIntensity: { value: 1.65 },
        },
      });
      const mesh = new THREE.Mesh(this.domeGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 14;
      this.group.add(mesh);
      this.domes.push({ mesh, mat, active: false, age: 0, life: 0.45, r0: 0.4, r1: 3.6, squashY: 0.72 });
    }

    for (let i = 0; i < CONE_POOL; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: CONE_VERT,
        fragmentShader: CONE_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        forceSinglePass: true,
        uniforms: {
          uProgress: { value: 0 },
          uCoreColor: { value: new THREE.Color('#f4fffa') },
          uMidColor: { value: new THREE.Color('#52ffb8') },
          uEdgeColor: { value: new THREE.Color('#0c9e64') },
          uIntensity: { value: 1.75 },
        },
      });
      const mesh = new THREE.Mesh(this.coneGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 16;
      this.group.add(mesh);
      this.cones.push({ mesh, mat, active: false, age: 0, life: 0.3, startLen: 1.5, endLen: 5.5, radius: 0.65, vx: 0, vz: 0 });
    }

    for (let i = 0; i < RUNE_POOL; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: RUNE_VERT,
        fragmentShader: RUNE_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        forceSinglePass: true,
        uniforms: {
          uProgress: { value: 0 },
          uStyle: { value: 0 },
          uCoreColor: { value: new THREE.Color('#fffbe0') },
          uMidColor: { value: new THREE.Color('#ffaa38') },
          uEdgeColor: { value: new THREE.Color('#c83214') },
          uIntensity: { value: 1.6 },
        },
      });
      const mesh = new THREE.Mesh(this.runeGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 12;
      this.group.add(mesh);
      this.runes.push({ mesh, mat, active: false, age: 0, life: 0.7, r0: 0.8, r1: 3.4 });
    }

    parent?.add(this.group);
  }

  public spawnSlashWave(o: SlashWaveOpts): void {
    const s = this.slashes[this.slashCursor];
    this.slashCursor = (this.slashCursor + 1) % SLASH_POOL;
    s.mesh.geometry = o.fullCircle ? this.fullArcGeo : this.arcGeo;
    s.active = true;
    s.age = 0;
    s.life = o.life ?? 0.28;
    s.baseScale = o.radius ?? 2.3;
    s.endScale = o.endRadius ?? s.baseScale * 1.28;
    s.spinSpeed = o.spinSpeed ?? 0;

    s.mesh.position.set(o.x, o.y, o.z);
    s.mesh.rotation.order = 'YXZ';
    s.mesh.rotation.set(o.pitch ?? 0, o.yaw, o.roll ?? 0);
    s.mesh.scale.setScalar(s.baseScale);
    s.mesh.visible = true;

    s.mat.uniforms.uProgress.value = 0;
    s.mat.uniforms.uSweepDir.value = o.sweepDir ?? 1;
    s.mat.uniforms.uCoreColor.value.set(o.coreColor ?? '#fffde8');
    s.mat.uniforms.uMidColor.value.set(o.midColor ?? '#ffaa2e');
    s.mat.uniforms.uEdgeColor.value.set(o.edgeColor ?? '#d92818');
    s.mat.uniforms.uIntensity.value = (o.intensity ?? 1.85) * 0.68;
  }

  public spawnEnergyBeam(o: EnergyBeamOpts): void {
    const b = this.beams[this.beamCursor];
    this.beamCursor = (this.beamCursor + 1) % BEAM_POOL;
    b.active = true;
    b.age = 0;
    b.life = o.life ?? 0.62;
    b.r0 = o.startRadius ?? 0.55;
    b.r1 = o.endRadius ?? 1.65;
    b.height = o.height ?? 9.5;

    b.mesh.position.set(o.x, o.y ?? 0.04, o.z);
    b.mesh.scale.set(b.r0, b.height, b.r0);
    b.mesh.visible = true;

    b.mat.uniforms.uProgress.value = 0;
    b.mat.uniforms.uSwirl.value = o.swirl ?? 3.6;
    b.mat.uniforms.uCoreColor.value.set(o.coreColor ?? '#ffffff');
    b.mat.uniforms.uMidColor.value.set(o.midColor ?? '#72e4ff');
    b.mat.uniforms.uEdgeColor.value.set(o.edgeColor ?? '#6c38ff');
    b.mat.uniforms.uIntensity.value = (o.intensity ?? 1.75) * 0.68;
  }

  public spawnShockwaveDome(o: ShockwaveDomeOpts): void {
    const d = this.domes[this.domeCursor];
    this.domeCursor = (this.domeCursor + 1) % DOME_POOL;
    d.active = true;
    d.age = 0;
    d.life = o.life ?? 0.48;
    d.r0 = o.startRadius ?? 0.5;
    d.r1 = o.endRadius ?? 3.8;
    d.squashY = o.squashY ?? 0.68;

    d.mesh.position.set(o.x, o.y ?? 0.04, o.z);
    d.mesh.scale.set(d.r0, d.r0 * d.squashY, d.r0);
    d.mesh.visible = true;

    d.mat.uniforms.uProgress.value = 0;
    d.mat.uniforms.uCoreColor.value.set(o.coreColor ?? '#ffffff');
    d.mat.uniforms.uMidColor.value.set(o.midColor ?? '#7ce8ff');
    d.mat.uniforms.uEdgeColor.value.set(o.edgeColor ?? '#5f35ff');
    d.mat.uniforms.uIntensity.value = (o.intensity ?? 1.65) * 0.72;
  }

  public spawnPiercingCone(o: PiercingConeOpts): void {
    const c = this.cones[this.coneCursor];
    this.coneCursor = (this.coneCursor + 1) % CONE_POOL;
    c.active = true;
    c.age = 0;
    c.life = o.life ?? 0.34;
    c.startLen = o.startLen ?? 1.4;
    c.endLen = o.endLen ?? 5.4;
    c.radius = o.radius ?? 0.62;
    const len = Math.hypot(o.dirX, o.dirZ) || 1;
    const nx = o.dirX / len;
    const nz = o.dirZ / len;
    const spd = o.speed ?? 12.0;
    c.vx = nx * spd;
    c.vz = nz * spd;

    c.mesh.position.set(o.x, o.y, o.z);
    c.mesh.rotation.set(0, Math.atan2(nx, nz), 0);
    c.mesh.scale.set(c.radius, c.radius, c.startLen);
    c.mesh.visible = true;

    c.mat.uniforms.uProgress.value = 0;
    c.mat.uniforms.uCoreColor.value.set(o.coreColor ?? '#f2fffa');
    c.mat.uniforms.uMidColor.value.set(o.midColor ?? '#55ffb8');
    c.mat.uniforms.uEdgeColor.value.set(o.edgeColor ?? '#0d9c64');
    c.mat.uniforms.uIntensity.value = (o.intensity ?? 1.75) * 0.72;
  }

  public spawnAoeRuneCircle(o: AoeRuneOpts): void {
    const r = this.runes[this.runeCursor];
    this.runeCursor = (this.runeCursor + 1) % RUNE_POOL;
    r.active = true;
    r.age = 0;
    r.life = o.life ?? 0.72;
    r.r0 = o.startRadius ?? 0.9;
    r.r1 = o.endRadius ?? 3.6;

    r.mesh.position.set(o.x, o.y ?? 0.06, o.z);
    r.mesh.scale.setScalar(r.r0);
    r.mesh.visible = true;

    const styleNum = o.style === 'nature' ? 1.0 : o.style === 'arcane' ? 2.0 : 0.0;
    r.mat.uniforms.uProgress.value = 0;
    r.mat.uniforms.uStyle.value = styleNum;
    r.mat.uniforms.uCoreColor.value.set(o.coreColor ?? '#fffbe6');
    r.mat.uniforms.uMidColor.value.set(o.midColor ?? '#ffae38');
    r.mat.uniforms.uEdgeColor.value.set(o.edgeColor ?? '#c42e12');
    r.mat.uniforms.uIntensity.value = (o.intensity ?? 1.65) * 0.72;
  }

  public update(dt: number): void {
    for (const s of this.slashes) {
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const u = s.age / s.life;
      const ease = 1 - Math.pow(1 - u, 3);
      s.mesh.scale.setScalar(s.baseScale + (s.endScale - s.baseScale) * ease);
      if (s.spinSpeed !== 0) {
        s.mesh.rotation.y += s.spinSpeed * dt;
      }
      s.mat.uniforms.uProgress.value = u;
    }

    for (const b of this.beams) {
      if (!b.active) continue;
      b.age += dt;
      if (b.age >= b.life) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }
      const u = b.age / b.life;
      const ease = 1 - Math.pow(1 - u, 2.5);
      const rad = b.r0 + (b.r1 - b.r0) * ease;
      const h = b.height * (0.45 + 0.55 * Math.min(1, u * 4.5));
      b.mesh.scale.set(rad, h, rad);
      b.mat.uniforms.uProgress.value = u;
    }

    for (const d of this.domes) {
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.life) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      const u = d.age / d.life;
      const ease = 1 - Math.pow(1 - u, 3);
      const rad = d.r0 + (d.r1 - d.r0) * ease;
      d.mesh.scale.set(rad, rad * d.squashY, rad);
      d.mat.uniforms.uProgress.value = u;
    }

    for (const c of this.cones) {
      if (!c.active) continue;
      c.age += dt;
      if (c.age >= c.life) {
        c.active = false;
        c.mesh.visible = false;
        continue;
      }
      const u = c.age / c.life;
      const ease = 1 - Math.pow(1 - u, 2.4);
      c.mesh.position.x += c.vx * dt;
      c.mesh.position.z += c.vz * dt;
      const len = c.startLen + (c.endLen - c.startLen) * ease;
      const rad = c.radius * (1.0 - u * 0.25);
      c.mesh.scale.set(rad, rad, len);
      c.mat.uniforms.uProgress.value = u;
    }

    for (const r of this.runes) {
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.life) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const u = r.age / r.life;
      const ease = 1 - Math.pow(1 - u, 3.2);
      const rad = r.r0 + (r.r1 - r.r0) * ease;
      r.mesh.scale.setScalar(rad);
      r.mat.uniforms.uProgress.value = u;
    }
  }

  public clear(): void {
    for (const s of this.slashes) { s.active = false; s.mesh.visible = false; }
    for (const b of this.beams) { b.active = false; b.mesh.visible = false; }
    for (const d of this.domes) { d.active = false; d.mesh.visible = false; }
    for (const c of this.cones) { c.active = false; c.mesh.visible = false; }
    for (const r of this.runes) { r.active = false; r.mesh.visible = false; }
  }

  public getActiveCount(): number {
    let n = 0;
    for (const s of this.slashes) if (s.active) n++;
    for (const b of this.beams) if (b.active) n++;
    for (const d of this.domes) if (d.active) n++;
    for (const c of this.cones) if (c.active) n++;
    for (const r of this.runes) if (r.active) n++;
    return n;
  }

  public dispose(): void {
    this.arcGeo.dispose();
    this.fullArcGeo.dispose();
    this.beamGeo.dispose();
    this.domeGeo.dispose();
    this.coneGeo.dispose();
    this.runeGeo.dispose();
    for (const s of this.slashes) s.mat.dispose();
    for (const b of this.beams) b.mat.dispose();
    for (const d of this.domes) d.mat.dispose();
    for (const c of this.cones) c.mat.dispose();
    for (const r of this.runes) r.mat.dispose();
  }
}
