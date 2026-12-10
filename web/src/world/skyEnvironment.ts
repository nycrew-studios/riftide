import * as THREE from 'three';

export interface SkyEnvironment {
  texture: THREE.Texture;
  dispose(): void;
}

/**
 * A plain sky for metal to reflect: bright overhead, the horizon colour around, the ground colour below.
 * Standard materials with any metalness render near-black with nothing to reflect, which is right in a
 * torch-lit vault and wrong in daylight. Baked once into a prefiltered environment map.
 */
export function createSkyEnvironment(
  renderer: THREE.WebGLRenderer,
  sky: string,
  horizon: string,
  ground: string
): SkyEnvironment {
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(10, 24, 12),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uSky: { value: new THREE.Color(sky) },
        uHorizon: { value: new THREE.Color(horizon) },
        uGround: { value: new THREE.Color(ground) },
      },
      vertexShader: /* glsl */ `
        varying float vUp;
        void main() {
          vUp = normalize( position ).y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSky;
        uniform vec3 uHorizon;
        uniform vec3 uGround;
        varying float vUp;
        void main() {
          vec3 above = mix( uHorizon, uSky, smoothstep( 0.0, 0.7, vUp ) );
          vec3 below = mix( uHorizon, uGround, smoothstep( 0.0, 0.35, -vUp ) );
          gl_FragColor = vec4( vUp >= 0.0 ? above : below, 1.0 );
        }
      `,
    })
  );
  const skyScene = new THREE.Scene();
  skyScene.add(dome);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(skyScene, 0.02);
  pmrem.dispose();
  dome.geometry.dispose();
  (dome.material as THREE.Material).dispose();

  return { texture: target.texture, dispose: () => target.dispose() };
}
