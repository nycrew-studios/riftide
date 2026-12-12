import * as THREE from 'three';
import type { CompiledVisualManifest } from './mapTypes';
import type { SurfaceFinish } from './hollow/hollowMaterials';
import type { DistanceField } from './hollow/hollowShore';

// Reuse the standing field's coordinates. Store soft local light at half the resolution.
// The light pools follow scenery only. They carry no information about actors or loot.
function lightField(map: CompiledVisualManifest, field: DistanceField) {
  const width = Math.ceil(field.width / 2),
    height = Math.ceil(field.height / 2);
  const buffer = new Uint8Array(width * height * 4);
  const cell = field.cell * 2;
  function pool(x: number, z: number, range: number, color: number[]) {
    const u = (x - field.originX) / cell - 0.5,
      v = (z - field.originZ) / cell - 0.5;
    const radius = range / cell;
    for (let j = Math.max(0, Math.floor(v - radius)); j <= Math.min(height - 1, v + radius); j++) {
      for (let i = Math.max(0, Math.floor(u - radius)); i <= Math.min(width - 1, u + radius); i++) {
        const falloff = Math.max(0, 1 - Math.hypot(i - u, j - v) / radius) ** 2;
        const k = (j * width + i) * 4;
        for (let c = 0; c < 3; c++) buffer[k + c] = Math.min(255, buffer[k + c] + color[c] * falloff);
      }
    }
  }
  const iron = map.visualKit === 'iron',
    snow = map.visualKit === 'frost';
  for (const b of map.braziers) pool(b.x, b.z, 5.5, snow ? [65, 143, 216] : [225, 100, 22]);
  for (const p of map.pillars) {
    if (iron && p.kind === 'column') pool(p.x, p.z, p.radius * 3.6, [255, 62, 5]);
    if (snow && p.kind === 'fountain') pool(p.x, p.z, 11, p.z > 0 ? [22, 184, 245] : [255, 96, 28]);
    if (map.visualKit === 'bazaar' && p.kind === 'statue') pool(p.x, p.z, 7, [222, 102, 31]);
  }
  for (const d of map.doorways) pool(d.x, d.z, 5, iron ? [52, 97, 121] : snow ? [16, 48, 72] : [121, 81, 32]);
  const texture = new THREE.DataTexture(buffer, width, height);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const foundation = /* glsl */ `
  vec2 p = vWorldPos.xz;
  vec2 uv = clamp((p-uStandRect.xy) * uStandRect.zw, 0., 1.);
  float distanceM = texture2D(uStandTex, uv).r * uStandMaxDist;
  float cavity = exp(-distanceM * 1.75);
  float shelter = 1. - smoothstep(0., 3.5, distanceM);
  float fine = hNoise(p*2.2);
  float cloud = hNoise(p*.15)*.6 + hNoise(p*.52)*.3 + fine*.1;
  float aa = max(.005, fwidth(p.x) + fwidth(p.y));
  vec3 base = diffuseColor.rgb;
  float energy = 1. + .055*sin(uSurfaceTime*2.2 + p.y*.4) + .025*sin(uSurfaceTime*5.6 + p.x);
`;

const paving = /* glsl */ `
  float row = floor(p.y / 1.45);
  vec2 brick = vec2(p.x / 2.4 + hHash(vec2(row, 9.)), p.y / 1.45);
  float block = hHash(floor(brick));
  vec2 dist = (.5-abs(fract(brick)-.5)) * vec2(2.4, 1.45);
  float edge = min(dist.x, dist.y) + (fine-.5)*.04;
  float seam = (1. - smoothstep(.013, .029 + aa*.48, edge)) * (1.-smoothstep(.1,.35,aa));
  float bevel = smoothstep(.01,.045,edge)*(1.-smoothstep(.045,.088,edge));
  base *= .91 + .16*block - .29*seam + .09*bevel;
`;

const bazaar = /* glsl */ `
  float sand = smoothstep(.46,.79, cloud + .19*shelter);
  float drift = sin(p.y*6.5 + p.x*1.2 + cloud*14.);
  base = mix(base, uMossColor*(.87+.19*cloud+.032*drift), sand*.92);
  // Lattice shadows and broad bands of afternoon light.
  vec2 slats = vec2(p.x + .56*p.y, p.y - .56*p.x);
  float shadow = (1. - smoothstep(.35,.83,cloud)) * .18;
  shadow += shelter * (.14 + .095*cos(slats.x*5.)) * (1.-smoothstep(.15,.32,aa));
  base *= mix(vec3(1.), vec3(.42,.57,.78), shadow*1.9);
`;

const frost = /* glsl */ `
  float wind = hNoise(p*vec2(.19,.64) + cloud*.75);
  float snow = smoothstep(.49,.69,.41*cloud+.28*wind+.43*shelter+smoothstep(6.,11.,abs(p.x))*.23);
  base = mix(base, uMossColor*(.7+.36*wind), snow);
  float sheen = smoothstep(.72,.96, hNoise(p*vec2(.62,.055) + cloud*.56));
  base += vec3(.07,.16,.24)*sheen*(1.-snow);
  base *= .86+.27*cloud;
`;

const iron = /* glsl */ `
  vec2 cell = (p+vec2(.4,1.2))/3.;
  vec2 dist = (.5-abs(fract(cell)-.5))*3.;
  float edge = min(dist.x,dist.y);
  float fade = 1.-smoothstep(.10,.38,aa);
  float seam = 1.-smoothstep(.011,.03+aa*.5,edge);
  float bolt = 1.-smoothstep(.036,.052+aa*.5,length(dist-.16));
  float polish = smoothstep(.52,.72,cloud);
  base = mix(base,uMossColor,smoothstep(.64,.76,cloud+.17*shelter)*.75);
  base *= (.88+.18*hHash(floor(cell))-.38*seam*fade+.38*bolt*fade);
  float beam = smoothstep(.53,.98,cos((p.x + p.y*.51)*.62 + .45*cloud));
  base *= vec3(.74,.81,.93) + beam*vec3(.19,.29,.34) + .14*polish;
`;

const solid = /* glsl */ `
  vec2 p = vWorldPos.xz + vWorldPos.y*vec2(.48,.65);
  float y = vWorldPos.y;
  float fleck = hNoise(p*2.9);
  float wear = .62*hNoise(p*.58)+.38*fleck;
  diffuseColor.rgb *= .85+.3*wear;
  if (y > .15) {
    float lower = 1.-smoothstep(.2,2.7,y);
    diffuseColor.rgb *= mix(vec3(1.),vec3(.62,.68,.78),lower);
  }
`;

export function frontierFinish(map: CompiledVisualManifest, field: DistanceField): SurfaceFinish {
  const kit = map.visualKit!;
  const ice = kit === 'frost';
  const pattern = kit === 'iron' ? iron : paving + (ice ? frost : bazaar);
  return {
    key: kit,
    light: lightField(map, field),
    floor:
      foundation +
      pattern +
      `
      base *= 1.-.47*cavity-.15*shelter;
      diffuseColor.rgb = base * (.96+.08*fine);
      totalEmissiveRadiance += texture2D(uLightField,uv).rgb * energy * .43;
    `,
    solid:
      solid +
      (ice
        ? `
      if (y < -.2) {
        float fog = smoothstep(.2,6.,-y);
        float wave = hNoise(p*.09 + vec2(uSurfaceTime*.024,0.));
        float vapor = smoothstep(.18,.91,wave+.2*hNoise(p*.24 - vec2(uSurfaceTime*.04,0.)));
        diffuseColor.rgb *= 1.-fog*.88;
        totalEmissiveRadiance += mix(vec3(.012,.018,.064),vec3(.06,.18,.32),vapor)*fog;
      }
    `
        : ''),
    glow: `
      float pulse = .94+.08*sin(uSurfaceTime*2.8 + vWorldPos.x*.73 + vWorldPos.z);
      diffuseColor.rgb *= pulse * ${kit === 'iron' ? '3.3' : '2.0'};
    `,
  };
}
