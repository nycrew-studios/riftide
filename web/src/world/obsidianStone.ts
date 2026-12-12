import * as THREE from 'three';

// Hades stone atlas, top to bottom. Each letter marks one painted face.
// Upper/lower triangles share a letter except on four chamfered joints.
// Letter order matches the 26 raised faces in asset_pipeline/library/obsidian.mjs.
const rows = [
  'a a b b b c d d',
  'a af f g g g d d',
  'e f fh h i j j k',
  'l f h h o o p q',
  'l m n n o o p q',
  'r s ns n t u u v',
  'w s s t t u uz z',
  'w x y y y y z z',
];

// A face cut at the edge of the painting belongs to the adjacent repeat.
const wrap: Record<string, string> = { d:'a', k:'e', q:'l', v:'r', w:'a', x:'c', y:'b', z:'a' };
const repeats = 8;
const size = repeats * 8;

function pigment(letter: string, x: number, y: number): [number, number] {
  const col = (x + Number('dkqvz'.includes(letter))) % repeats;
  const row = (y + Number('wxyz'.includes(letter))) % repeats;
  const face = wrap[letter] ?? letter;
  // Stable variation in object space. No simulation or per-frame random state.
  const seed = col + repeats * row + repeats * repeats * face.charCodeAt(0);
  const scrambled = Math.imul(seed ^ (seed >>> 5), 0x9e3779b1) >>> 0;
  const roll = (scrambled >>> 16) / 65536;
  const source = 'hinu'.includes(face) ? 1 : 'alos'.includes(face) ? 0 : -1;
  const target = roll < 0.30 ? 1 : roll < 0.66 ? 0 : -1;
  const value = 0.79 + (scrambled & 255) * (0.42 / 255);
  // Encode a brightness multiplier and a shift along the slate / mauve axis.
  const gain = value * (source === 0 ? 1.34 : 0.83) * (target === 0 ? 0.73 : 1.08);
  return [Math.round(120 * gain), 128 + 60 * (target - source)];
}

/** One 16 KiB lookup for the whole dungeon. RG and BA encode the two halves of each cell. */
export function createStonePigments(): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const cells = rows.map(row => row.split(' '));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [a, b = a] = cells[y % 8][x % 8];
      const tx = Math.floor(x / 8);
      const ty = Math.floor(y / 8);
      const offset = (x + y * size) * 4;
      data.set(pigment(a, tx, ty), offset);
      data.set(pigment(b, tx, ty), offset + 2);
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.name = 'obsidian_face_pigments';
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

export const paintedStoneGLSL = /* glsl */ `
#ifdef USE_MAP
  vec4 stone = texture2D(map, vMapUv);
  vec2 tile = vec2(vMapUv.x, -vMapUv.y);
  vec4 pigments = texture2D(uStonePigments, tile / 8.0);
  vec2 cell = fract(tile * 8.0);
  // Only the bevel on the lower left runs down and to the right.
  float diagonal = floor(fract(tile.y) * 8.0) == 5.0 ? cell.y - cell.x : cell.x + cell.y - 1.0;
  vec2 dye = (diagonal > 0.0 ? pigments.ba : pigments.rg) * 255.0;
  float value = dot(stone.rgb, vec3(0.299, 0.587, 0.114));
  float faceMask = smoothstep(0.008, 0.040, value);
  float shift = (dye.y - 128.0) / 60.0;
  vec3 tint = vec3(1.0) + shift * vec3(-0.19, 0.087, 0.05);
  vec3 painted = stone.rgb * tint * (dye.x / 120.0);
  vec3 patina = mix(stone.rgb, mix(painted, vec3(0.085, 0.082, 0.11), 0.34), faceMask);
  #ifdef FRONTIER_PAINT
    patina = frontierSurface(patina);
  #endif
  #ifdef CAMP_ROCK_COUNT
    patina = campSurface(patina);
  #endif
  diffuseColor *= vec4(patina, stone.a);
#endif
`;
