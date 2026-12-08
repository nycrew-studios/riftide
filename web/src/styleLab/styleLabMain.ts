/**
 * Isolated Dev-Only Style Lab & Controlled Comparison Harness (v2.0)
 *
 * Implements:
 * - Three visual profiles (pbr_baseline, deaths_door [default], hades_accent) on identical geometry
 * - Two locked lighting scenarios (bright, dark) with identical light positions/intensities
 * - Two quality tiers (desktop, mobile)
 * - Live biome palette switching without regenerating meshes (cave_camp_v2 <-> autumn_courtyard_v2)
 * - 20-actor rendering stress mode, neutral studio contact sheet, AI vs procedural boulder view
 * - Real renderer.info & frame-time telemetry via window.__styleLab
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import {
  BIOME_PALETTES,
  LIGHTING_SCENARIOS,
  QUALITY_TIERS,
  STYLE_PROFILES,
  type BiomePaletteId,
  type LightingScenarioId,
  type QualityTierId,
  type StyleProfileId,
} from './styleConfig';
import { SharedStylizedMaterialRegistry } from './stylizedMaterialAdapter';
import { buildCaveTestEnvironment, type TestRoomHandles } from './testRoomBuilder';

type ViewMode = 'room' | 'gameplay' | 'studio' | 'ai_compare';

interface StyleLabTelemetry {
  profile: StyleProfileId;
  lighting: LightingScenarioId;
  tier: QualityTierId;
  palette: BiomePaletteId;
  view: ViewMode;
  stressActors: boolean;
  viewport: [number, number];
  dpr: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  shaderPrograms: number;
  uniqueStylizedProgramVariants: number;
  familiesUsed: string[];
  totalPayloadBytes: number;
  jsHeapMb: number | null;
  loadedAssetStatus: Record<string, { ok: boolean; triangles: number; bytes: number; error?: string }>;
}

interface StyleLabApi {
  ready: boolean;
  setConfig(opts: {
    profile?: StyleProfileId;
    lighting?: LightingScenarioId;
    tier?: QualityTierId;
    palette?: BiomePaletteId;
    view?: ViewMode;
    stressActors?: boolean;
    hudVisible?: boolean;
  }): void;
  renderFrames(count: number): void;
  measurePerformance(warmupFrames: number, sampleFrames: number): Promise<{
    warmupFrames: number;
    sampleFrames: number;
    medianMs: number;
    p95Ms: number;
    avgMs: number;
    minMs: number;
    maxMs: number;
    fpsFromMedian: number;
    telemetry: StyleLabTelemetry;
  }>;
  getTelemetry(): StyleLabTelemetry;
}

declare global {
  interface Window {
    __styleLab?: StyleLabApi;
  }
}

async function initStyleLab(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  let activeProfile: StyleProfileId =
    (params.get('profile') as StyleProfileId) || 'deaths_door';
  if (!(activeProfile in STYLE_PROFILES)) activeProfile = 'deaths_door';

  let activeLighting: LightingScenarioId =
    params.get('lighting') === 'dark' ? 'dark' : 'bright';
  let activeTier: QualityTierId =
    params.get('tier') === 'mobile' ? 'mobile' : 'desktop';
  let activePalette: BiomePaletteId =
    params.get('palette') === 'autumn_courtyard_v2' ? 'autumn_courtyard_v2' : 'cave_camp_v2';
  let activeView: ViewMode =
    (['room', 'gameplay', 'studio', 'ai_compare'].includes(params.get('view') || '')
      ? (params.get('view') as ViewMode)
      : 'room');
  let stressActors = params.get('stress') === '1';
  let hudVisible = params.get('hud') !== '0';

  const statusEl = document.getElementById('loading-status')!;
  const panelEl = document.getElementById('control-panel')!;
  const metricsEl = document.getElementById('metrics-readout')!;

  // 1. WebGL2 Renderer (same baseline stack as existing Riftide game)
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false;
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();

  // Narrow-FOV telephoto top-down camera matching Riftide's gameplay lens (~30° FOV, ~55-60° elevation, ~38° azimuth)
  const camera = new THREE.PerspectiveCamera(
    30,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.5,
    180
  );

  // Locked Light Rig (1 primary shadow-casting key light + cool hemisphere fill; accent lights inside test room)
  const hemiLight = new THREE.HemisphereLight('#B8C9D9', '#4A525E', 1.05);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight('#FFF3DF', 2.35);
  sunLight.castShadow = true;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.03;
  Object.assign(sunLight.shadow.camera, {
    left: -17,
    right: 17,
    top: 17,
    bottom: -17,
    near: 4,
    far: 65,
  });
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Optional selective emissive bloom composer (desktop tier only; bypassed on mobile & pbr_baseline)
  let composer: EffectComposer | null = null;
  let bloomPass: UnrealBloomPass | null = null;

  const rebuildComposer = () => {
    const tierCfg = QUALITY_TIERS[activeTier];
    const dpr = Math.min(window.devicePixelRatio || 1, tierCfg.maxDpr);
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight);

    composer?.dispose();
    composer = new EffectComposer(renderer);
    composer.setPixelRatio(dpr);
    composer.setSize(window.innerWidth, window.innerHeight);
    composer.addPass(new RenderPass(scene, camera));
    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.22,
      0.45,
      0.86
    );
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
  };
  rebuildComposer();

  // 2. Load validated GLB assets & build shared material registry
  const registry = new SharedStylizedMaterialRegistry();
  const lodBias = QUALITY_TIERS[activeTier].lodBias;
  const handles: TestRoomHandles = await buildCaveTestEnvironment(
    registry,
    lodBias,
    (loaded, total, id) => {
      statusEl.textContent = `Loading validated GLBs (${loaded}/${total}): ${id}`;
    }
  );
  scene.add(handles.roomGroup);
  scene.add(handles.studioGroup);
  scene.add(handles.aiCompareGroup);
  statusEl.style.display = 'none';

  const applyCameraForView = () => {
    camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    if (activeView === 'room') {
      // Controlled full-room comparison framing (~54° elevation, ~34° azimuth, sees entire 22x18m camp + pool + combat plane)
      camera.fov = 31;
      camera.position.set(16.5, 25.5, 22.0);
      camera.lookAt(0.0, 0.4, -0.8);
    } else if (activeView === 'gameplay') {
      // Actual Riftide gameplay-scale framing (30° FOV telephoto centered on hero & combat clearing)
      camera.fov = 30;
      camera.position.set(-1.4, 24.5, 20.5);
      camera.lookAt(-0.4, 0.5, 0.2);
    } else if (activeView === 'studio') {
      // Neutral studio asset contact sheet framing all 9 built assets cleanly
      camera.fov = 26;
      camera.position.set(0.0, 16.5, 26.5);
      camera.lookAt(0.0, 0.8, 0.2);
    } else {
      // Close side-by-side procedural (left) vs AI TRELLIS.2 (right) boulder comparison
      camera.fov = 28;
      camera.position.set(0.0, 4.4, 6.8);
      camera.lookAt(0.0, 0.55, 0.0);
    }
    camera.updateProjectionMatrix();
  };

  const applyAllSettings = () => {
    const prof = STYLE_PROFILES[activeProfile];
    const light = LIGHTING_SCENARIOS[activeLighting];
    const tier = QUALITY_TIERS[activeTier];
    const pal = BIOME_PALETTES[activePalette];
    const isBright = activeLighting === 'bright';

    // View visibility
    handles.roomGroup.visible = activeView === 'room' || activeView === 'gameplay';
    handles.studioGroup.visible = activeView === 'studio';
    handles.aiCompareGroup.visible = activeView === 'ai_compare';
    handles.setStressActors(stressActors);

    // Shadow map resolution & DPR for tier
    const dpr = Math.min(window.devicePixelRatio || 1, tier.maxDpr);
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer?.setPixelRatio(dpr);
    composer?.setSize(window.innerWidth, window.innerHeight);

    if (sunLight.shadow.mapSize.width !== tier.shadowMapSize) {
      sunLight.shadow.mapSize.set(tier.shadowMapSize, tier.shadowMapSize);
      sunLight.shadow.map?.dispose();
      sunLight.shadow.map = null;
    }

    // Locked lighting scenario (neutral flat illumination for studio contact sheet)
    if (activeView === 'studio') {
      renderer.toneMappingExposure = 1.02;
      scene.background = new THREE.Color('#6E7278');
      scene.fog = null;
      sunLight.color.set('#FFFFFF');
      sunLight.intensity = 1.85;
      sunLight.position.set(10, 18, 14);
      hemiLight.color.set('#EAECEF');
      hemiLight.groundColor.set('#7A7E85');
      hemiLight.intensity = 1.15;
    } else {
      renderer.toneMappingExposure = light.exposure;
      const bgHex = isBright ? pal.colors.background_bright : pal.colors.background_dark;
      const fogHex = isBright ? pal.colors.fog_bright : pal.colors.fog_dark;
      scene.background = new THREE.Color(bgHex);
      scene.fog = new THREE.Fog(fogHex, light.fogNear, light.fogFar);

      sunLight.color.set(light.sunColor);
      sunLight.intensity = light.sunIntensity;
      sunLight.position.set(light.sunPosition[0], light.sunPosition[1], light.sunPosition[2]);

      hemiLight.color.set(light.hemiSky);
      hemiLight.groundColor.set(light.hemiGround);
      hemiLight.intensity = light.hemiIntensity;

      handles.lanternLight.intensity = light.lanternIntensity;
      handles.lanternLight.distance = light.lanternDistance;
      handles.crystalLight.intensity = light.crystalLightIntensity;
      handles.crystalLight.distance = light.crystalLightDistance;
    }

    handles.applyPalette(activePalette, activeLighting);
    registry.setState(
      activeView === 'studio' ? 'pbr_baseline' : activeProfile,
      activeLighting,
      activePalette
    );

    if (bloomPass) {
      bloomPass.strength = tier.enableBloom ? prof.bloomStrengthDesktop : 0.0;
    }

    applyCameraForView();
    panelEl.style.display = hudVisible ? 'block' : 'none';
    syncUiButtons();
  };

  const renderOnce = () => {
    const prof = STYLE_PROFILES[activeProfile];
    const tier = QUALITY_TIERS[activeTier];
    const useBloom =
      tier.enableBloom &&
      prof.bloomStrengthDesktop > 0.01 &&
      activeView !== 'studio' &&
      composer !== null;

    renderer.info.reset();
    if (useBloom && composer) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  };

  const getTelemetry = (): StyleLabTelemetry => {
    const info = renderer.info;
    const regStats = registry.getStats();
    const perfMem = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
    const loadedAssetStatus: StyleLabTelemetry['loadedAssetStatus'] = {};
    for (const [k, v] of Object.entries(handles.loadedAssets)) {
      loadedAssetStatus[k] = { ok: v.ok, triangles: v.triangles, bytes: v.bytes, error: v.error };
    }
    return {
      profile: activeProfile,
      lighting: activeLighting,
      tier: activeTier,
      palette: activePalette,
      view: activeView,
      stressActors,
      viewport: [window.innerWidth, window.innerHeight],
      dpr: renderer.getPixelRatio(),
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      shaderPrograms: info.programs ? info.programs.length : 0,
      uniqueStylizedProgramVariants: regStats.uniqueProgramVariants,
      familiesUsed: regStats.familiesUsed,
      totalPayloadBytes: handles.totalPayloadBytes,
      jsHeapMb: perfMem?.usedJSHeapSize ? Math.round((perfMem.usedJSHeapSize / 1048576) * 10) / 10 : null,
      loadedAssetStatus,
    };
  };

  const updateHudMetrics = () => {
    const t = getTelemetry();
    metricsEl.textContent =
      `Profile: ${t.profile} | Light: ${t.lighting} | Tier: ${t.tier} | Palette: ${t.palette}\n` +
      `Draw calls: ${t.drawCalls} | Visible tris: ${t.triangles.toLocaleString()} | Programs: ${t.shaderPrograms}\n` +
      `Shared variants: ${t.uniqueStylizedProgramVariants} | GLB payload: ${(t.totalPayloadBytes / 1024).toFixed(0)} KB`;
  };

  const syncUiButtons = () => {
    document.querySelectorAll<HTMLButtonElement>('[data-profile]').forEach((b) => {
      b.classList.toggle('active', b.dataset.profile === activeProfile);
    });
    document.querySelectorAll<HTMLButtonElement>('[data-lighting]').forEach((b) => {
      b.classList.toggle('active', b.dataset.lighting === activeLighting);
    });
    document.querySelectorAll<HTMLButtonElement>('[data-tier]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tier === activeTier);
    });
    document.querySelectorAll<HTMLButtonElement>('[data-palette]').forEach((b) => {
      b.classList.toggle('active', b.dataset.palette === activePalette);
    });
    document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === activeView);
    });
    const stressBtn = document.getElementById('btn-stress') as HTMLButtonElement | null;
    if (stressBtn) stressBtn.classList.toggle('active', stressActors);
  };

  // Wire UI buttons
  document.querySelectorAll<HTMLButtonElement>('[data-profile]').forEach((b) =>
    b.addEventListener('click', () => {
      activeProfile = b.dataset.profile as StyleProfileId;
      applyAllSettings();
      renderOnce();
      updateHudMetrics();
    })
  );
  document.querySelectorAll<HTMLButtonElement>('[data-lighting]').forEach((b) =>
    b.addEventListener('click', () => {
      activeLighting = b.dataset.lighting as LightingScenarioId;
      applyAllSettings();
      renderOnce();
      updateHudMetrics();
    })
  );
  document.querySelectorAll<HTMLButtonElement>('[data-tier]').forEach((b) =>
    b.addEventListener('click', () => {
      activeTier = b.dataset.tier as QualityTierId;
      applyAllSettings();
      renderOnce();
      updateHudMetrics();
    })
  );
  document.querySelectorAll<HTMLButtonElement>('[data-palette]').forEach((b) =>
    b.addEventListener('click', () => {
      activePalette = b.dataset.palette as BiomePaletteId;
      applyAllSettings();
      renderOnce();
      updateHudMetrics();
    })
  );
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) =>
    b.addEventListener('click', () => {
      activeView = b.dataset.view as ViewMode;
      applyAllSettings();
      renderOnce();
      updateHudMetrics();
    })
  );
  document.getElementById('btn-stress')?.addEventListener('click', () => {
    stressActors = !stressActors;
    applyAllSettings();
    renderOnce();
    updateHudMetrics();
  });

  window.addEventListener('resize', () => {
    applyAllSettings();
    renderOnce();
    updateHudMetrics();
  });

  // Initial deterministic render (frozen seed/time for controlled comparisons)
  applyAllSettings();
  renderOnce();
  renderOnce();
  updateHudMetrics();

  // Expose programmatic API for Playwright controlled captures & real perf measurement
  window.__styleLab = {
    ready: true,
    setConfig(opts) {
      if (opts.profile) activeProfile = opts.profile;
      if (opts.lighting) activeLighting = opts.lighting;
      if (opts.tier) activeTier = opts.tier;
      if (opts.palette) activePalette = opts.palette;
      if (opts.view) activeView = opts.view;
      if (typeof opts.stressActors === 'boolean') stressActors = opts.stressActors;
      if (typeof opts.hudVisible === 'boolean') hudVisible = opts.hudVisible;
      applyAllSettings();
      renderOnce();
      renderOnce();
      updateHudMetrics();
    },
    renderFrames(count: number) {
      for (let i = 0; i < count; i++) renderOnce();
      updateHudMetrics();
    },
    async measurePerformance(warmupFrames: number, sampleFrames: number) {
      // Warmup RAF frames
      for (let i = 0; i < warmupFrames; i++) {
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
        renderOnce();
      }
      // Sample actual RAF frame deltas
      const deltas: number[] = [];
      let prev = performance.now();
      for (let i = 0; i < sampleFrames; i++) {
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
        renderOnce();
        const now = performance.now();
        deltas.push(now - prev);
        prev = now;
      }
      deltas.sort((a, b) => a - b);
      const medianMs = deltas[Math.floor(deltas.length * 0.5)] || 0;
      const p95Ms = deltas[Math.floor(deltas.length * 0.95)] || 0;
      const avgMs = deltas.reduce((s, x) => s + x, 0) / Math.max(1, deltas.length);
      updateHudMetrics();
      return {
        warmupFrames,
        sampleFrames,
        medianMs: Math.round(medianMs * 100) / 100,
        p95Ms: Math.round(p95Ms * 100) / 100,
        avgMs: Math.round(avgMs * 100) / 100,
        minMs: Math.round((deltas[0] || 0) * 100) / 100,
        maxMs: Math.round((deltas[deltas.length - 1] || 0) * 100) / 100,
        fpsFromMedian: medianMs > 0 ? Math.round((1000 / medianMs) * 10) / 10 : 0,
        telemetry: getTelemetry(),
      };
    },
    getTelemetry,
  };
}

initStyleLab().catch((err) => {
  const el = document.getElementById('loading-status');
  if (el) el.textContent = `Style Lab init error: ${String(err)}`;
  console.error(err);
});
