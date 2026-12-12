import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CompiledVisualManifest } from '../world/mapTypes';
import { resolveZoneMeta } from '../world/mapZones';
import { getArtTheme, type ArtStyleId } from '../world/artTheme';
import { resolveAtmosphere } from '../world/atmosphere';
import { createCutawayUniforms } from '../world/cutaway';
import { buildDungeon, type DungeonBuildResult } from '../world/dungeonBuilder';

export class MapPreview3D {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly hemi: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;

  private dungeon: DungeonBuildResult | null = null;
  private zoneOverlayGroup: THREE.Group;
  private markersGroup: THREE.Group;
  private showZoneOverlay = true;
  private showMarkers = true;
  private artStyle: ArtStyleId = 'chiaroscuro';
  private lastManifest: CompiledVisualManifest | null = null;
  private rafId = 0;
  private clock = new THREE.Clock();
  private resizeObserver: ResizeObserver;
  private active = false;

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    container.appendChild(this.renderer.domElement);

    const theme = getArtTheme(this.artStyle);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(theme.background);

    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.5, 1100);
    this.camera.position.set(0, 42, 42);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 850;

    this.hemi = new THREE.HemisphereLight(theme.hemiSky, theme.hemiGround, theme.hemiIntensity * 1.15);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(theme.sunColor, theme.sunIntensity);
    this.sun.position.set(theme.sunPos[0], theme.sunPos[1], theme.sunPos[2]);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sun.shadow.camera, {
      left: -48,
      right: 48,
      top: 48,
      bottom: -48,
      near: 2,
      far: 140,
    });
    this.scene.add(this.sun);

    this.zoneOverlayGroup = new THREE.Group();
    this.zoneOverlayGroup.name = 'semantic_zone_overlay';
    this.scene.add(this.zoneOverlayGroup);

    this.markersGroup = new THREE.Group();
    this.markersGroup.name = 'entity_markers';
    this.scene.add(this.markersGroup);

    this.resizeObserver = new ResizeObserver(() => this.syncSize());
    this.resizeObserver.observe(container);
    this.syncSize();
  }

  public setActive(active: boolean): void {
    this.active = active;
    if (active) {
      this.syncSize();
      if (!this.rafId) this.loop();
    } else if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  public setArtStyle(style: ArtStyleId): void {
    this.artStyle = style;
    if (this.lastManifest) {
      this.rebuild(this.lastManifest, false);
    }
  }

  public setShowZoneOverlay(show: boolean): void {
    this.showZoneOverlay = show;
    this.zoneOverlayGroup.visible = show;
  }

  public setShowMarkers(show: boolean): void {
    this.showMarkers = show;
    this.markersGroup.visible = show;
  }

  public rebuild(manifest: CompiledVisualManifest, refitCamera = false): { drawCalls: number; triangles: number } {
    this.lastManifest = manifest;

    if (this.dungeon) {
      this.scene.remove(this.dungeon.group);
      this.dungeon.dispose();
      this.dungeon = null;
    }

    const theme = getArtTheme(this.artStyle);
    const air = manifest.visualKit === 'frostveil' ? resolveAtmosphere(manifest, theme) : theme;
    this.scene.background = new THREE.Color(air.background);
    this.renderer.toneMappingExposure = air.exposure;
    this.hemi.color.set(air.hemiSky);
    this.hemi.groundColor.set(air.hemiGround);
    this.hemi.intensity = air.hemiIntensity * 1.15;
    this.sun.color.set(air.sunColor);
    this.sun.intensity = air.sunIntensity;
    this.sun.position.set(...air.sunPos);
    const cutaway = createCutawayUniforms(manifest.wallHeight + 2.0);
    if (manifest.visualKit === 'frostveil') cutaway.uEnabled.value = 0;
    this.dungeon = buildDungeon(manifest, cutaway, theme);
    this.scene.add(this.dungeon.group);

    this.rebuildZoneOverlay(manifest);
    this.rebuildMarkers(manifest);

    if (refitCamera) {
      this.fitCamera(manifest);
    }

    return {
      drawCalls: this.dungeon.getDrawCallCount(),
      triangles: this.dungeon.getTriangleCount(),
    };
  }

  public fitCamera(manifest?: CompiledVisualManifest): void {
    const m = manifest ?? this.lastManifest;
    if (!m) return;
    const cx = (m.bounds.minX + m.bounds.maxX) * 0.5;
    const cz = (m.bounds.minZ + m.bounds.maxZ) * 0.5;
    const span = Math.max(16, m.bounds.maxX - m.bounds.minX, m.bounds.maxZ - m.bounds.minZ);
    this.controls.target.set(cx, 0, cz);
    const fit = m.visualKit === 'frostveil' ? 1.5 / Math.min(1, this.camera.aspect) : 1;
    this.camera.position.set(cx, span * 0.85 * fit, cz + span * 0.72 * fit);
    this.controls.update();
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children.pop()!;
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
    }
  }

  private rebuildZoneOverlay(manifest: CompiledVisualManifest): void {
    this.clearGroup(this.zoneOverlayGroup);
    for (const r of manifest.rooms) {
      const meta = resolveZoneMeta(r.zoneType, r.role);
      const colorHex = r.zoneColor ?? meta.color;
      const w = Math.max(0.2, r.maxX - r.minX - 0.12);
      const d = Math.max(0.2, r.maxZ - r.minZ - 0.12);
      const geo = new THREE.PlaneGeometry(w, d);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex),
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set((r.minX + r.maxX) * 0.5, 0.06, (r.minZ + r.maxZ) * 0.5);
      this.zoneOverlayGroup.add(mesh);
    }
    this.zoneOverlayGroup.visible = this.showZoneOverlay;
  }

  private rebuildMarkers(manifest: CompiledVisualManifest): void {
    this.clearGroup(this.markersGroup);

    // Player Start beacon
    {
      const geo = new THREE.CylinderGeometry(0.45, 0.55, 1.9, 12);
      const mat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.65,
        roughness: 0.3,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(manifest.playerStart.x, 0.95, manifest.playerStart.z);
      this.markersGroup.add(mesh);
    }

    // Enemy spawn markers
    for (const sp of manifest.spawns) {
      const isBoss = Boolean(sp.isKeeper);
      const geo = new THREE.ConeGeometry(isBoss ? 0.62 : 0.42, isBoss ? 2.1 : 1.5, 8);
      const mat = new THREE.MeshStandardMaterial({
        color: isBoss ? 0xec4899 : 0xef4444,
        emissive: isBoss ? 0x9d174d : 0x7f1d1d,
        emissiveIntensity: 0.5,
        roughness: 0.4,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(sp.x, isBoss ? 1.05 : 0.75, sp.z);
      this.markersGroup.add(mesh);
    }

    this.markersGroup.visible = this.showMarkers;
  }

  private syncSize(): void {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private loop = (): void => {
    if (!this.active) return;
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.elapsedTime;
    this.controls.update();
    this.dungeon?.update(dt, elapsed, undefined, undefined, undefined, this.camera);
    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    this.setActive(false);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    if (this.dungeon) this.dungeon.dispose();
    this.clearGroup(this.zoneOverlayGroup);
    this.clearGroup(this.markersGroup);
    this.renderer.dispose();
  }
}
