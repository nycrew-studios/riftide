/**
 * Shared Three.js Stylized Material Adapter (v2.0)
 *
 * - Builds on MeshStandardMaterial + bounded WebGL2 onBeforeCompile customization.
 * - Stable customProgramCacheKey keyed by (profileId, familyId, flags) — NEVER per-asset.
 * - Preserves normal maps, ORM AO/roughness/metalness, emissive, real shadow maps, fog, instancing & skinning.
 * - Supports live hot-swapping of biome palettes & style profiles without regenerating source meshes.
 * - Clean unmodified MeshStandardMaterial fallback for pbr_baseline or shader error recovery.
 */

import * as THREE from 'three';
import {
  BIOME_PALETTES,
  MATERIAL_FAMILIES,
  STYLE_PROFILES,
  type BiomePaletteId,
  type LightingScenarioId,
  type MaterialFamilyId,
  type StyleProfileId,
} from './styleConfig';

export interface StylizedUniformBlock {
  uPaletteShift: { value: THREE.Color };
  uPaletteTintStrength: { value: number };
  uRecessColor: { value: THREE.Color };
  uHighlightColor: { value: THREE.Color };
  uMossColor: { value: THREE.Color };
  uShadowTint: { value: THREE.Color };
  uShadowTintStrength: { value: number };
  uWarmHighlightTint: { value: THREE.Color };
  uWarmHighlightStrength: { value: number };
  uDiffuseSoftness: { value: number };
  uDiffuseMidpoint: { value: number };
  uDiffuseContrast: { value: number };
  uWorldPatchScale: { value: number };
  uWorldPatchStrength: { value: number };
  uMossUpBias: { value: number };
  uMossStrength: { value: number };
  uEdgeCatchStrength: { value: number };
  uBaseContactHeight: { value: number };
  uBaseContactStrength: { value: number };
  uRimStrength: { value: number };
  uRimColor: { value: THREE.Color };
  uHeightFogColor: { value: THREE.Color };
  uHeightFogHeight: { value: number };
  uHeightFogStrength: { value: number };
}

interface AdaptedEntry {
  sourcePbr: THREE.MeshStandardMaterial;
  stylizedMat: THREE.MeshStandardMaterial;
  familyId: MaterialFamilyId;
  uniforms: StylizedUniformBlock;
  meshes: Set<THREE.Mesh>;
}

const DEFAULT_PALETTE = BIOME_PALETTES.cave_camp_v2;

function computePaletteShift(
  familyId: MaterialFamilyId,
  paletteId: BiomePaletteId
): THREE.Color {
  const fam = MATERIAL_FAMILIES[familyId];
  const baseHex = DEFAULT_PALETTE.colors[fam.paletteRole];
  const targetHex = BIOME_PALETTES[paletteId].colors[fam.paletteRole];
  const baseCol = new THREE.Color(baseHex);
  const targetCol = new THREE.Color(targetHex);
  return new THREE.Color(
    THREE.MathUtils.clamp(targetCol.r / Math.max(baseCol.r, 0.04), 0.35, 2.2),
    THREE.MathUtils.clamp(targetCol.g / Math.max(baseCol.g, 0.04), 0.35, 2.2),
    THREE.MathUtils.clamp(targetCol.b / Math.max(baseCol.b, 0.04), 0.35, 2.2)
  );
}

export class SharedStylizedMaterialRegistry {
  private entries: AdaptedEntry[] = [];
  private programKeys = new Set<string>();
  private currentProfile: StyleProfileId = 'deaths_door';
  private currentLighting: LightingScenarioId = 'bright';
  private currentPalette: BiomePaletteId = 'cave_camp_v2';

  /**
   * Detect material family from glTF extras (authoritative) or material name fallback.
   */
  public resolveFamily(mat: THREE.Material, fallback: MaterialFamilyId = 'stone_moss'): MaterialFamilyId {
    const ud = mat.userData as Record<string, unknown> | undefined;
    const raw = typeof ud?.material_family === 'string' ? ud.material_family : '';
    if (raw in MATERIAL_FAMILIES) {
      return raw as MaterialFamilyId;
    }
    const lower = mat.name.toLowerCase();
    for (const key of Object.keys(MATERIAL_FAMILIES) as MaterialFamilyId[]) {
      if (lower.includes(key)) return key;
    }
    return fallback;
  }

  /**
   * Register a mesh (or InstancedMesh) from an imported GLB or proxy into the shared material system.
   * Clones only materials inside the isolated Style Lab scene — never mutates global caches.
   */
  public registerMesh(mesh: THREE.Mesh, fallbackFamily: MaterialFamilyId = 'stone_moss'): void {
    const rawMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!(rawMat instanceof THREE.MeshStandardMaterial)) {
      return;
    }

    const familyId = this.resolveFamily(rawMat, fallbackFamily);
    const sourcePbr = rawMat.clone();
    sourcePbr.name = `${rawMat.name || familyId}__pbr_control`;

    const stylizedMat = rawMat.clone();
    stylizedMat.name = `${rawMat.name || familyId}__stylized_${familyId}`;

    // Verify linear color space on non-color maps and sRGB on color/emissive maps
    if (stylizedMat.map) stylizedMat.map.colorSpace = THREE.SRGBColorSpace;
    if (stylizedMat.emissiveMap) stylizedMat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
    if (sourcePbr.map) sourcePbr.map.colorSpace = THREE.SRGBColorSpace;
    if (sourcePbr.emissiveMap) sourcePbr.emissiveMap.colorSpace = THREE.SRGBColorSpace;

    const uniforms = this.createUniformBlock(familyId);
    this.installStylizedShader(stylizedMat, familyId, uniforms);

    const entry: AdaptedEntry = {
      sourcePbr,
      stylizedMat,
      familyId,
      uniforms,
      meshes: new Set([mesh]),
    };
    this.entries.push(entry);
    this.applyEntryState(entry);
  }

  /**
   * Switch active style profile, lighting scenario, or biome palette live (zero mesh regeneration).
   */
  public setState(
    profile: StyleProfileId,
    lighting: LightingScenarioId,
    palette: BiomePaletteId
  ): void {
    this.currentProfile = profile;
    this.currentLighting = lighting;
    this.currentPalette = palette;
    for (const entry of this.entries) {
      this.applyEntryState(entry);
    }
  }

  public getRegisteredProgramKeys(): string[] {
    return Array.from(this.programKeys).sort();
  }

  public getStats(): { registeredMaterials: number; uniqueProgramVariants: number; familiesUsed: string[] } {
    const fams = new Set(this.entries.map((e) => e.familyId));
    return {
      registeredMaterials: this.entries.length,
      uniqueProgramVariants: this.programKeys.size,
      familiesUsed: Array.from(fams).sort(),
    };
  }

  private createUniformBlock(familyId: MaterialFamilyId): StylizedUniformBlock {
    const fam = MATERIAL_FAMILIES[familyId];
    const pal = BIOME_PALETTES[this.currentPalette].colors;
    const prof = STYLE_PROFILES[this.currentProfile];

    return {
      uPaletteShift: { value: computePaletteShift(familyId, this.currentPalette) },
      uPaletteTintStrength: { value: prof.paletteTintStrength },
      uRecessColor: { value: new THREE.Color(pal[fam.recessRole]) },
      uHighlightColor: { value: new THREE.Color(pal[fam.highlightRole]) },
      uMossColor: { value: new THREE.Color(fam.mossRole ? pal[fam.mossRole] : pal.moss) },
      uShadowTint: { value: new THREE.Color(prof.shadowTintBright) },
      uShadowTintStrength: { value: prof.shadowTintStrength },
      uWarmHighlightTint: { value: new THREE.Color(prof.warmHighlightTint) },
      uWarmHighlightStrength: { value: prof.warmHighlightStrength },
      uDiffuseSoftness: { value: prof.diffuseSoftness },
      uDiffuseMidpoint: { value: prof.diffuseMidpoint },
      uDiffuseContrast: { value: prof.diffuseContrast },
      uWorldPatchScale: { value: fam.worldPatchScale },
      uWorldPatchStrength: { value: fam.worldPatchStrength * prof.worldPatchMultiplier },
      uMossUpBias: { value: fam.mossUpBias },
      uMossStrength: { value: fam.mossStrength * prof.mossMultiplier },
      uEdgeCatchStrength: { value: fam.edgeCatchStrength * prof.edgeCatchMultiplier },
      uBaseContactHeight: { value: fam.baseContactHeight },
      uBaseContactStrength: { value: fam.baseContactStrength * prof.baseContactMultiplier },
      uRimStrength: { value: fam.rimStrength * prof.rimMultiplier },
      uRimColor: { value: new THREE.Color(pal.highlight) },
      uHeightFogColor: { value: new THREE.Color(pal.fog_bright) },
      uHeightFogHeight: { value: prof.heightFogHeight },
      uHeightFogStrength: { value: prof.heightFogStrength },
    };
  }

  private applyEntryState(entry: AdaptedEntry): void {
    const prof = STYLE_PROFILES[this.currentProfile];
    const fam = MATERIAL_FAMILIES[entry.familyId];
    const pal = BIOME_PALETTES[this.currentPalette].colors;
    const isBright = this.currentLighting === 'bright';

    const targetMat = prof.useStylizedShader ? entry.stylizedMat : entry.sourcePbr;
    for (const m of entry.meshes) {
      if (m.material !== targetMat) {
        m.material = targetMat;
      }
    }

    // Update emissive intensity cleanly on both control & stylized materials
    if (fam.emissiveIntensity > 0.01) {
      const emColorHex = fam.emissiveRole ? pal[fam.emissiveRole] : pal[fam.paletteRole];
      entry.sourcePbr.emissive.set(emColorHex);
      entry.sourcePbr.emissiveIntensity = fam.emissiveIntensity;
      entry.stylizedMat.emissive.set(emColorHex);
      entry.stylizedMat.emissiveIntensity = fam.emissiveIntensity * prof.emissiveMultiplier;
    }

    // Update live stylized shader uniforms (zero recompilation!)
    const u = entry.uniforms;
    u.uPaletteShift.value.copy(computePaletteShift(entry.familyId, this.currentPalette));
    u.uPaletteTintStrength.value = prof.paletteTintStrength;
    u.uRecessColor.value.set(pal[fam.recessRole]);
    u.uHighlightColor.value.set(pal[fam.highlightRole]);
    u.uMossColor.value.set(fam.mossRole ? pal[fam.mossRole] : pal.moss);
    u.uShadowTint.value.set(isBright ? prof.shadowTintBright : prof.shadowTintDark);
    u.uShadowTintStrength.value = prof.shadowTintStrength;
    u.uWarmHighlightTint.value.set(prof.warmHighlightTint);
    u.uWarmHighlightStrength.value = prof.warmHighlightStrength;
    u.uDiffuseSoftness.value = prof.diffuseSoftness;
    u.uDiffuseMidpoint.value = prof.diffuseMidpoint;
    u.uDiffuseContrast.value = prof.diffuseContrast;
    u.uWorldPatchScale.value = fam.worldPatchScale;
    u.uWorldPatchStrength.value = fam.worldPatchStrength * prof.worldPatchMultiplier;
    u.uMossUpBias.value = fam.mossUpBias;
    u.uMossStrength.value = fam.mossStrength * prof.mossMultiplier;
    u.uEdgeCatchStrength.value = fam.edgeCatchStrength * prof.edgeCatchMultiplier;
    u.uBaseContactHeight.value = fam.baseContactHeight;
    u.uBaseContactStrength.value = fam.baseContactStrength * prof.baseContactMultiplier;
    u.uRimStrength.value = fam.rimStrength * prof.rimMultiplier;

    // Actor rim color adapts cleanly to role & lighting
    if (entry.familyId === 'actor_enemy') {
      u.uRimColor.value.set(pal.telegraph);
    } else if (entry.familyId === 'actor_hero') {
      u.uRimColor.value.set(isBright ? '#FFF2D6' : '#8BE8E5');
    } else if (entry.familyId === 'crystal_teal') {
      u.uRimColor.value.set(pal.crystal);
    } else {
      u.uRimColor.value.set(pal.highlight);
    }

    u.uHeightFogColor.value.set(isBright ? pal.fog_bright : pal.fog_dark);
    u.uHeightFogHeight.value = prof.heightFogHeight;
    u.uHeightFogStrength.value = prof.heightFogStrength;
  }

  private installStylizedShader(
    mat: THREE.MeshStandardMaterial,
    familyId: MaterialFamilyId,
    uniforms: StylizedUniformBlock
  ): void {
    // Program cache key depends ONLY on shared family + structural material feature flags (NOT asset ID!)
    const cacheKey = [
      'riftide-stylized-v2',
      familyId,
      mat.map ? 'm1' : 'm0',
      mat.normalMap ? 'n1' : 'n0',
      mat.aoMap ? 'a1' : 'a0',
      mat.emissiveMap ? 'e1' : 'e0',
    ].join('_');

    this.programKeys.add(cacheKey);
    mat.customProgramCacheKey = () => cacheKey;

    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);

      // ---- Vertex Shader: pass world position & world normal cleanly (supports instancing & skinning) ----
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
#include <common>
varying vec3 vStWorldPos;
varying vec3 vStWorldNormal;
`
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `
#include <worldpos_vertex>
{
  vec4 stWp = vec4( transformed, 1.0 );
  vec3 stWn = objectNormal;
  #ifdef USE_BATCHING
    stWp = batchingMatrix * stWp;
    stWn = mat3( batchingMatrix ) * stWn;
  #endif
  #ifdef USE_INSTANCING
    stWp = instanceMatrix * stWp;
    stWn = mat3( instanceMatrix ) * stWn;
  #endif
  stWp = modelMatrix * stWp;
  vStWorldPos = stWp.xyz;
  vStWorldNormal = normalize( mat3( modelMatrix ) * stWn );
}
`
        );

      // ---- Fragment Shader: palette remap, world-space patches, upward moss, soft lighting & colored shadow ----
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
#include <common>
varying vec3 vStWorldPos;
varying vec3 vStWorldNormal;
uniform vec3 uPaletteShift;
uniform float uPaletteTintStrength;
uniform vec3 uRecessColor;
uniform vec3 uHighlightColor;
uniform vec3 uMossColor;
uniform vec3 uShadowTint;
uniform float uShadowTintStrength;
uniform vec3 uWarmHighlightTint;
uniform float uWarmHighlightStrength;
uniform float uDiffuseSoftness;
uniform float uDiffuseMidpoint;
uniform float uDiffuseContrast;
uniform float uWorldPatchScale;
uniform float uWorldPatchStrength;
uniform float uMossUpBias;
uniform float uMossStrength;
uniform float uEdgeCatchStrength;
uniform float uBaseContactHeight;
uniform float uBaseContactStrength;
uniform float uRimStrength;
uniform vec3 uRimColor;
uniform vec3 uHeightFogColor;
uniform float uHeightFogHeight;
uniform float uHeightFogStrength;

float stLowFreqPatch( vec3 p ) {
  float a = sin( p.x * 1.13 + p.z * 0.71 ) * cos( p.z * 0.97 - p.y * 0.63 );
  float b = sin( ( p.x - p.z ) * 0.59 + p.y * 0.83 );
  return clamp( 0.5 + 0.32 * a + 0.18 * b, 0.0, 1.0 );
}
`
        )
        // 1. Modulate neutral base albedo BEFORE lighting (live biome palette + calm world patch + upward moss)
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
#include <map_fragment>
{
  // Biome palette remapping without regenerating geometry or PNGs
  vec3 shifted = diffuseColor.rgb * uPaletteShift;
  diffuseColor.rgb = mix( diffuseColor.rgb, shifted, uPaletteTintStrength );

  // Calm low-frequency world-space tonal patches (camera-stable, zero micro-noise)
  float patchVal = stLowFreqPatch( vStWorldPos * uWorldPatchScale );
  if ( uWorldPatchStrength > 0.001 ) {
    vec3 patchColor = mix( uRecessColor, uHighlightColor, patchVal );
    diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * ( 0.84 + 0.32 * patchVal ) * 0.72 + patchColor * 0.28, uWorldPatchStrength );
  }

  // Upward-facing world-space moss cap refinement
  if ( uMossStrength > 0.001 ) {
    float upMask = smoothstep( uMossUpBias - 0.12, uMossUpBias + 0.14, vStWorldNormal.y - ( patchVal - 0.5 ) * 0.24 );
    diffuseColor.rgb = mix( diffuseColor.rgb, uMossColor, upMask * uMossStrength * 0.42 );
  }
}
`
        )
        // 2. Occlusion-aware soft sculptural lighting response, colored shadows, base contact, edge catch & height fog
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
{
  // Measure REAL direct diffuse illumination (already attenuated by shadow map occlusion!)
  vec3 directDiff = reflectedLight.directDiffuse;
  float dLum = dot( directDiff, vec3( 0.2126, 0.7152, 0.0722 ) );

  // Smooth soft-wrap tonal curve (Death's Door smooth sculptural rolloff; Hades tighter contrast)
  float softHalf = max( 0.08, uDiffuseSoftness * 0.42 );
  float litRamp = smoothstep( max( 0.0, uDiffuseMidpoint - softHalf ), uDiffuseMidpoint + softHalf, dLum );
  float shapedScale = mix( 0.86, 1.08 * uDiffuseContrast, litRamp );
  vec3 stylizedDirect = directDiff * mix( 1.0, shapedScale, 0.55 );

  // Warm key highlight lift ONLY on genuinely lit surfaces (never inside shadow-map occlusion)
  stylizedDirect *= mix( vec3( 1.0 ), uWarmHighlightTint, litRamp * uWarmHighlightStrength );

  // Cool colored shadow fill ONLY on shadowed/occluded surfaces (respecting actual shadow map!)
  float shadowOcclusion = 1.0 - smoothstep( 0.015, 0.24, dLum );
  vec3 stylizedIndirect = mix(
    reflectedLight.indirectDiffuse,
    reflectedLight.indirectDiffuse * 0.76 + diffuseColor.rgb * uShadowTint * 0.68,
    shadowOcclusion * uShadowTintStrength
  );

  // Subtle view-grazing bevel edge catch & selective actor rim
  vec3 vDir = normalize( vViewPosition );
  float ndv = clamp( dot( normalize( normal ), vDir ), 0.0, 1.0 );
  float edgeCatch = smoothstep( 0.48, 0.86, 1.0 - ndv ) * ( 0.35 + 0.65 * litRamp );
  vec3 edgeContrib = uHighlightColor * ( edgeCatch * uEdgeCatchStrength * 0.22 );
  vec3 rimContrib = uRimColor * ( smoothstep( 0.46, 0.82, 1.0 - ndv ) * uRimStrength );

  outgoingLight =
    stylizedDirect +
    stylizedIndirect +
    reflectedLight.directSpecular * 0.72 +
    reflectedLight.indirectSpecular * 0.85 +
    edgeContrib +
    rimContrib +
    totalEmissiveRadiance;

  // Ground-contact architectural AO darkening (anchors rocks/walls/props softly onto floor)
  if ( uBaseContactHeight > 0.001 && uBaseContactStrength > 0.001 ) {
    float groundT = smoothstep( 0.0, uBaseContactHeight, max( 0.0, vStWorldPos.y ) );
    outgoingLight *= mix( 1.0 - uBaseContactStrength, 1.0, groundT );
  }

  // Restrained low-lying atmospheric height mist (keeps upper silhouettes crisp)
  if ( uHeightFogHeight > 0.001 && uHeightFogStrength > 0.001 ) {
    float mistT = ( 1.0 - smoothstep( 0.0, uHeightFogHeight, max( 0.0, vStWorldPos.y ) ) ) * uHeightFogStrength;
    float edgeDist = smoothstep( 6.5, 16.0, length( vStWorldPos.xz ) );
    outgoingLight = mix( outgoingLight, uHeightFogColor, mistT * ( 0.22 + 0.78 * edgeDist ) );
  }
}
#include <opaque_fragment>
`
        );
    };

    mat.needsUpdate = true;
  }
}
