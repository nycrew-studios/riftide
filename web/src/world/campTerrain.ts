import * as THREE from 'three';
import type { CompiledVisualManifest } from './mapTypes';

/** SPEC-0021 AC-37. The start room's authored cover also anchors its ground paint. */
export function campBoulders(manifest: CompiledVisualManifest): THREE.Vector4[] {
  if (manifest.name !== 'rupture_camp') return [];
  const yard = manifest.rooms.find(room => room.role === 'start');
  if (!yard) return [];
  return manifest.pillars.filter(p => p.roomId === yard.id)
    .map((p, i) => new THREE.Vector4(p.x, p.z, 1 / p.radius, i % 8));
}

// Four variations in a 2 × 2 atlas. Rotate the second set by a quarter turn.
// Use the closest footprint so neighbouring patches never darken each other.
export const campTerrainGLSL = /* glsl */ `
uniform vec4 uCampRocks[CAMP_ROCK_COUNT];
uniform sampler2D uCampTerrain;
varying vec2 vCampXZ;
vec3 campSurface(vec3 paving) {
  float nearest = 16.0;
  vec2 local = vec2(4.0);
  float slot = 0.0;
  for (int i = 0; i < CAMP_ROCK_COUNT; ++i) {
    vec4 rock = uCampRocks[i];
    vec2 p = (vCampXZ - rock.xy) * rock.z;
    float d2 = dot(p, p);
    if (d2 < nearest) {
      nearest = d2;
      local = rock.w < 4.0 ? p : vec2(p.y, -p.x);
      slot = mod(rock.w, 4.0);
    }
  }
  vec2 centre = vec2(mod(slot, 2.0), floor(slot * 0.5)) * 0.5 + 0.25;
  vec4 dirt = texture2D(uCampTerrain, centre + clamp(local, -3.95, 3.95) / 16.0);
  // Keep ochre and lichen below the value of the player silhouettes. Deepen
  // contact under the chipped skirt while leaving the outer slate intact.
  vec3 clay = dirt.rgb * vec3(0.76, 0.83, 0.93);
  float contact = mix(0.32, 1.0, smoothstep(0.92, 1.58, sqrt(nearest)));
  float coverage = dirt.a * (1.0 - smoothstep(14.0, 16.0, nearest));
  return mix(paving, clay, coverage) * contact;
}
`;
