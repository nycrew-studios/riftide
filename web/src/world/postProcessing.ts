import * as THREE from 'three';

export interface PostProcessingPipeline {
  render(): void;
  setSize(width: number, height: number, pixelRatio: number): void;
  setEnabled(enabled: boolean): void;
  isEnabled(): boolean;
  /** Retunes the grade for the current map: where bloom starts, how strong it is, how heavy the vignette. */
  setLook(look: { bloomThreshold: number; bloomStrength: number; vignette: number; tiltShift?: number }): void;
  dispose(): void;
}

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

const BRIGHT_EXTRACT_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform float uThreshold;
varying vec2 vUv;
void main() {
  vec3 col = texture2D( tScene, vUv ).rgb;
  col = vec3(
    ( col.r >= 0.0 && col.r <= 64.0 ) ? col.r : 0.0,
    ( col.g >= 0.0 && col.g <= 64.0 ) ? col.g : 0.0,
    ( col.b >= 0.0 && col.b <= 64.0 ) ? col.b : 0.0
  );
  float lum = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
  float soft = smoothstep( uThreshold - 0.12, uThreshold + 0.22, lum );
  gl_FragColor = vec4( col * soft, 1.0 );
}
`;

const BLUR_9TAP_FRAG = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec3 acc = texture2D( tInput, vUv ).rgb * 0.227027;
  acc += texture2D( tInput, vUv + uStep * 1.384615 ).rgb * 0.316216;
  acc += texture2D( tInput, vUv - uStep * 1.384615 ).rgb * 0.316216;
  acc += texture2D( tInput, vUv + uStep * 3.230769 ).rgb * 0.070270;
  acc += texture2D( tInput, vUv - uStep * 3.230769 ).rgb * 0.070270;
  gl_FragColor = vec4( acc, 1.0 );
}
`;

const COMPOSITE_GRADE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloomStrength;
uniform float uExposure;
uniform float uVignetteStrength;
uniform vec3 uWarmLift;
uniform vec3 uCoolShadow;
uniform float uTiltShift;
uniform vec2 uTiltStep;
varying vec2 vUv;

vec3 acesFilmic( vec3 x ) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp( ( x * ( a * x + b ) ) / ( x * ( c * x + d ) + e ), 0.0, 1.0 );
}

void main() {
  vec3 sceneCol = texture2D( tScene, vUv ).rgb;
  // Miniature-lens blur: sharp across the middle band where the fight is, soft toward the top and bottom edges
  float lens = uTiltShift * smoothstep( 0.24, 0.5, abs( vUv.y - 0.5 ) );
  if ( lens > 0.05 ) {
    vec2 r = uTiltStep * lens;
    sceneCol += texture2D( tScene, vUv + r * vec2( 1.0, 0.0 ) ).rgb;
    sceneCol += texture2D( tScene, vUv + r * vec2( -1.0, 0.0 ) ).rgb;
    sceneCol += texture2D( tScene, vUv + r * vec2( 0.0, 1.0 ) ).rgb;
    sceneCol += texture2D( tScene, vUv + r * vec2( 0.0, -1.0 ) ).rgb;
    sceneCol += texture2D( tScene, vUv + r * vec2( 0.7, 0.7 ) ).rgb;
    sceneCol += texture2D( tScene, vUv + r * vec2( -0.7, 0.7 ) ).rgb;
    sceneCol += texture2D( tScene, vUv + r * vec2( 0.7, -0.7 ) ).rgb;
    sceneCol += texture2D( tScene, vUv + r * vec2( -0.7, -0.7 ) ).rgb;
    sceneCol /= 9.0;
  }
  vec3 bloomCol = texture2D( tBloom, vUv ).rgb;
  sceneCol = vec3(
    ( sceneCol.r >= 0.0 && sceneCol.r <= 64.0 ) ? sceneCol.r : 0.0,
    ( sceneCol.g >= 0.0 && sceneCol.g <= 64.0 ) ? sceneCol.g : 0.0,
    ( sceneCol.b >= 0.0 && sceneCol.b <= 64.0 ) ? sceneCol.b : 0.0
  );
  vec3 col = sceneCol + bloomCol * uBloomStrength;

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

  // ACES Filmic tone mapping + linear-to-sRGB output in a single pass
  col = acesFilmic( max( col, vec3( 0.0 ) ) * uExposure );
  col = pow( col, vec3( 1.0 / 2.2 ) );
  gl_FragColor = vec4( col, 1.0 );
}
`;

/**
 * Lightweight 4-pass HDR selective bloom + filmic color-balance + vignette + ACES output pipeline.
 * Replaces 16-pass EffectComposer/UnrealBloomPass with 4 crisp GPU passes (saving 12 draw calls/frame!).
 */
export function createPostProcessing(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  width: number,
  height: number,
  enabled = true
): PostProcessingPipeline {
  let pr = renderer.getPixelRatio();
  let curW = Math.max(1, Math.floor(width * pr));
  let curH = Math.max(1, Math.floor(height * pr));
  let bloomW = Math.max(1, Math.floor(curW / 4));
  let bloomH = Math.max(1, Math.floor(curH / 4));

  const sceneRT = new THREE.WebGLRenderTarget(curW, curH, {
    type: THREE.HalfFloatType,
    samples: 0,
  });
  const bloomA = new THREE.WebGLRenderTarget(bloomW, bloomH, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
  });
  const bloomB = new THREE.WebGLRenderTarget(bloomW, bloomH, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
  });

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const brightMat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tScene: { value: sceneRT.texture },
      uThreshold: { value: 0.88 },
    },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: BRIGHT_EXTRACT_FRAG,
  });

  const blurMat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tInput: { value: bloomA.texture },
      uStep: { value: new THREE.Vector2(1 / bloomW, 0) },
    },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: BLUR_9TAP_FRAG,
  });

  const compMat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tScene: { value: sceneRT.texture },
      tBloom: { value: bloomA.texture },
      uBloomStrength: { value: 0.36 },
      uExposure: { value: renderer.toneMappingExposure },
      uVignetteStrength: { value: 0.24 },
      uWarmLift: { value: new THREE.Vector3(1.03, 1.01, 0.97) },
      uCoolShadow: { value: new THREE.Vector3(0.95, 0.98, 1.05) },
      uTiltShift: { value: 0 },
      // One "1080p pixel" in UV, so the blur is the same share of the frame at any resolution
      uTiltStep: { value: new THREE.Vector2(curH / curW / 1080, 1 / 1080) },
    },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: COMPOSITE_GRADE_FRAG,
  });

  const quadMesh = new THREE.Mesh(quadGeo, brightMat);
  quadMesh.frustumCulled = false;
  const postScene = new THREE.Scene();
  postScene.add(quadMesh);

  let isOn = enabled;

  return {
    render() {
      if (!isOn) {
        renderer.render(scene, camera);
        return;
      }
      const prevTone = renderer.toneMapping;
      // 1. Render linear HDR scene into multisampled HalfFloat RT
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setRenderTarget(sceneRT);
      renderer.render(scene, camera);

      // 2. Selective bright extract into quarter-res bloomA
      brightMat.uniforms.tScene.value = sceneRT.texture;
      quadMesh.material = brightMat;
      renderer.setRenderTarget(bloomA);
      renderer.render(postScene, quadCam);

      // 3. Separable 9-tap Gaussian blur H -> bloomB, then V -> bloomA
      blurMat.uniforms.tInput.value = bloomA.texture;
      blurMat.uniforms.uStep.value.set(1.35 / bloomW, 0);
      quadMesh.material = blurMat;
      renderer.setRenderTarget(bloomB);
      renderer.render(postScene, quadCam);

      blurMat.uniforms.tInput.value = bloomB.texture;
      blurMat.uniforms.uStep.value.set(0, 1.35 / bloomH);
      renderer.setRenderTarget(bloomA);
      renderer.render(postScene, quadCam);

      // 4. Composite bloom + warm/cool color balance + vignette + ACES tone map to screen
      compMat.uniforms.tScene.value = sceneRT.texture;
      compMat.uniforms.tBloom.value = bloomA.texture;
      compMat.uniforms.uExposure.value = renderer.toneMappingExposure;
      quadMesh.material = compMat;
      renderer.setRenderTarget(null);
      renderer.render(postScene, quadCam);

      renderer.toneMapping = prevTone;
    },
    setSize(w: number, h: number, pixelRatio: number) {
      pr = pixelRatio;
      curW = Math.max(1, Math.floor(w * pr));
      curH = Math.max(1, Math.floor(h * pr));
      bloomW = Math.max(1, Math.floor(curW / 4));
      bloomH = Math.max(1, Math.floor(curH / 4));
      compMat.uniforms.uTiltStep.value.set(curH / curW / 1080, 1 / 1080);
      sceneRT.setSize(curW, curH);
      bloomA.setSize(bloomW, bloomH);
      bloomB.setSize(bloomW, bloomH);
    },
    setEnabled(on: boolean) {
      isOn = on;
    },
    isEnabled() {
      return isOn;
    },
    setLook(look) {
      brightMat.uniforms.uThreshold.value = look.bloomThreshold;
      compMat.uniforms.uBloomStrength.value = look.bloomStrength;
      compMat.uniforms.uVignetteStrength.value = look.vignette;
      compMat.uniforms.uTiltShift.value = look.tiltShift ?? 0;
    },
    dispose() {
      sceneRT.dispose();
      bloomA.dispose();
      bloomB.dispose();
      quadGeo.dispose();
      brightMat.dispose();
      blurMat.dispose();
      compMat.dispose();
    },
  };
}
