import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export interface PostProcessingPipeline {
  render(): void;
  setSize(width: number, height: number, pixelRatio: number): void;
  setEnabled(enabled: boolean): void;
  isEnabled(): boolean;
  dispose(): void;
}

/**
 * Subtle Death's Door filmic polish pass:
 *  - Gentle radial vignette grounding corners without crushing visibility
 *  - Subtle warm-highlight / cool-shadow color balance matching painterly stone & torchlight
 */
const ColorBalanceVignetteShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uVignetteStrength: { value: 0.24 },
    uWarmLift: { value: new THREE.Vector3(1.03, 1.01, 0.97) },
    uCoolShadow: { value: new THREE.Vector3(0.95, 0.98, 1.05) },
  },
  vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uVignetteStrength;
uniform vec3 uWarmLift;
uniform vec3 uCoolShadow;
varying vec2 vUv;

void main() {
  vec4 texel = texture2D( tDiffuse, vUv );
  vec3 col = vec3(
    ( texel.r >= 0.0 && texel.r <= 64.0 ) ? texel.r : 0.0,
    ( texel.g >= 0.0 && texel.g <= 64.0 ) ? texel.g : 0.0,
    ( texel.b >= 0.0 && texel.b <= 64.0 ) ? texel.b : 0.0
  );

  // Subtle warm-highlight / cool-shadow split balance in linear HDR space
  float lum = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
  float hiMask = smoothstep( 0.22, 0.95, lum );
  float shMask = 1.0 - smoothstep( 0.02, 0.30, lum );
  col *= mix( vec3( 1.0 ), uWarmLift, hiMask * 0.65 );
  col *= mix( vec3( 1.0 ), uCoolShadow, shMask * 0.55 );

  // Soft filmic vignette framing the playfield
  vec2 centered = vUv * 2.0 - 1.0;
  float dist2 = dot( centered, centered );
  float vig = 1.0 - smoothstep( 0.58, 1.75, dist2 ) * uVignetteStrength;
  col *= vig;

  gl_FragColor = vec4( max( col, vec3( 0.0 ) ), texel.a );
}
`,
};

export function createPostProcessing(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  width: number,
  height: number,
  enabled = true
): PostProcessingPipeline {
  // Use half-float render target for crisp HDR bloom thresholding before ACES Filmic OutputPass
  const pixelRatio = renderer.getPixelRatio();
  const rt = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(width * pixelRatio)),
    Math.max(1, Math.floor(height * pixelRatio)),
    {
      type: THREE.HalfFloatType,
      samples: 4,
    }
  );

  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  // Restrained selective bloom: only emissive crystals, amber lanterns, flames & combat sparks glow
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(1, width), Math.max(1, height)),
    0.26, // strength
    0.42, // radius
    0.88  // threshold (keeps stone floors/walls completely crisp!)
  );
  composer.addPass(bloomPass);

  const gradePass = new ShaderPass(ColorBalanceVignetteShader);
  composer.addPass(gradePass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  let isOn = enabled;

  return {
    render() {
      if (isOn) {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }
    },
    setSize(w: number, h: number, pr: number) {
      composer.setPixelRatio(pr);
      composer.setSize(w, h);
      bloomPass.resolution.set(Math.max(1, w), Math.max(1, h));
    },
    setEnabled(on: boolean) {
      isOn = on;
    },
    isEnabled() {
      return isOn;
    },
    dispose() {
      bloomPass.dispose();
      gradePass.dispose();
      outputPass.dispose();
      rt.dispose();
      composer.dispose();
    },
  };
}
