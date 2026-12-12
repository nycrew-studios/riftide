import * as THREE from 'three';
import type { CompiledRoom } from '../mapTypes';
import { GeoBuilder } from './hollowGeo';
import type { RGB } from './hollowPalette';

/** One merged surface. World coordinates keep broken joints aligned across grid cells.
 * A second set of coordinates places inlaid borders relative to the authored room. */
export class PavingBuilder extends GeoBuilder {
  private readonly rooms: number[] = [];

  tile(x: number, z: number, half: number, tint: RGB, room?: CompiledRoom): void {
    this.floorQuad(x - half, z - half, x + half, z + half, 0, tint);
    const width = room ? (room.maxX - room.minX) / 2 : 0;
    const depth = room ? (room.maxZ - room.minZ) / 2 : 0;
    // Camp borders use both dimensions. A negative width marks the great court.
    const court = room?.tag === 'court' && Math.min(width, depth) >= 8;
    const camp = room?.tag === 'camp';
    for (let i = 0; i < 6; i++) {
      if (room && (court || camp)) this.rooms.push(room.minX + width, room.minZ + depth, court ? -width : width, depth);
      else this.rooms.push(0, 0, 0, 0);
    }
  }

  override build(): THREE.BufferGeometry {
    const geometry = super.build();
    const pos = geometry.getAttribute('position');
    const uv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      uv[i * 2] = pos.getX(i) / 9.6;
      uv[i * 2 + 1] = -pos.getZ(i) / 9.6;
    }
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setAttribute('inlay', new THREE.Float32BufferAttribute(this.rooms, 4));
    return geometry;
  }
}

// Inlaid bronze and glazed slate take the same light, scratches and moss as the paving.
// No emission or animated rings. Reserve those signals for active raid objectives.
export const INLAY_GLSL = /* glsl */ `
varying vec4 vInlay;
float band(float d, float width, float aa) {
  return 1.0 - smoothstep(width - aa, width + aa, abs(d));
}
vec3 parishInlay(vec3 stone, vec2 p, float grain) {
  vec2 q = abs(p - vInlay.xy);
  float aa = clamp(fwidth(p.x) * 0.58, 0.016, 0.25);
  float trim = 0.0;
  float brass = 0.0;
  if (vInlay.z > 0.0) {
    vec2 sides = vInlay.zw - q;
    float edge = min(sides.x, sides.y);
    // Clipped corners with a square stud where the two inner bands meet.
    float chamfer = min(edge, (sides.x + sides.y - 2.25) * 0.7071);
    trim = band(chamfer - 1.56, 0.47, aa);
    brass = band(abs(chamfer - 1.56) - 0.29, 0.041, aa);
    brass = max(brass, band(abs(sides.x - 2.38) + abs(sides.y - 2.38) - 0.39, 0.085, aa));
  } else if (vInlay.z < 0.0) {
    // Eight compass leaves, framed by an octagonal double border.
    vec2 sector = vec2(max(q.x, q.y), min(q.x, q.y));
    vec2 turn = vec2(sector.x + sector.y, sector.x - sector.y) * 0.707107;
    vec2 leaf = sector.x > turn.x ? sector : turn;
    float oct = leaf.x;
    float spike = abs(leaf.x - 2.65) * 0.39 + leaf.y;
    trim = max(band(oct - 5.75, 0.66, aa), band(spike, 0.78, aa));
    brass = max(band(abs(oct - 5.75) - 0.42, 0.065, aa), band(spike - 0.79, 0.053, aa));
    brass = max(brass, band(oct - 1.14, 0.10, aa));
    brass = max(brass, band(leaf.y, 0.064, aa) * band(oct - 3.04, 1.46, aa));
  }
  vec3 enamel = stone * vec3(0.33, 0.54, 0.62);
  vec3 bronze = vec3(0.52, 0.30, 0.105) * (0.38 + 0.65 * grain);
  return mix(mix(stone, enamel, trim * 0.9), bronze, brass * 0.86);
}
`;

export const PAVING_GLSL = /* glsl */ `
#include <color_fragment>
{
  vec2 p = vWorldPos.xz;
  vec2 standUv = (p - uStandRect.xy) * uStandRect.zw;
  float standing = texture2D(uStandTex, clamp(standUv, 0.0, 1.0)).r * uStandMaxDist;
  float corner = 1.0 - smoothstep(0.0, 1.55, standing);
  float sheltered = 1.0 - smoothstep(0.3, 3.6, standing);
  float wash = hNoise(p * 0.13);
  float strokes = hNoise(vec2(p.x - p.y * 0.65, p.y * 1.8) * 1.3);
  float damp = wash * 0.51 + hNoise(p * 0.45 + 11.0) * 0.36 + strokes * 0.13;
  float grain = 1.0;
  #ifdef USE_MAP
    // Compress the ink in sunlight, keeping the darker joints and chipped edges.
    vec3 rock = diffuseColor.rgb / max(vColor.rgb, vec3(0.001));
    float ink = dot(rock, vec3(0.299, 0.587, 0.114));
    grain = 0.39 + 4.9 * ink;
    diffuseColor.rgb = vColor.rgb * (vec3(grain) + 2.25 * (rock - ink));
  #endif
  vec3 stone = parishInlay(diffuseColor.rgb, p, grain);
  float wet = damp + 0.17 * sheltered + 0.13 * (1.0 - grain);
  float moss = smoothstep(0.706, 0.748, wet);
  vec3 mossTone = uMossColor * (0.54 + 0.68 * strokes + 0.2 * grain);
  vec3 ground = mix(stone, mossTone, moss * 0.85);
  ground *= 0.85 + 0.20 * wash + 0.075 * strokes;
  diffuseColor.rgb = ground * mix(vec3(1.0), vec3(0.39, 0.47, 0.58), corner);
}
`;
