import * as THREE from 'three';

// SPEC-0021 AC-66. Dimensions are in the Ash Stalker bind pose, in metres.
// The separate hand attachment and every original skin weight stay intact.
type Variant = 'grunt_elite' | 'wretch';
type Point = [number, number, number];
type Joint = 'head' | 'chest' | 'cloak' | 'cloak_lower';
type Section = [x: number, y: number, z: number, width: number, depth: number];
type Dyes = [rim: number, light: number, base: number, shade: number];

const brass: Dyes = [0xeeb86a, 0xbd7b39, 0x81472a, 0x37202b];
const wine: Dyes = [0xf37959, 0xc03937, 0x882136, 0x421932];
const iron: Dyes = [0x786577, 0x433852, 0x2b2338, 0x161424];
const bone: Dyes = [0xf1d090, 0xb69a79, 0x736361, 0x382b42];
const rag: Dyes = [0x9ec2c6, 0x617d94, 0x394e6b, 0x20233c];

// One low-poly shell per piece. The narrow facets catch the key light.
// Each ring can follow a different bone, so the long panels follow the cloak.
class Tailor {
  readonly positions: number[] = [];
  readonly paint: number[] = [];
  readonly joints: number[] = [];
  private readonly color = new THREE.Color();

  constructor(private readonly bones: readonly string[]) {}

  private face(a: Point, b: Point, c: Point, i: number, j: number, k: number, hex: number) {
    this.positions.push(...a, ...b, ...c);
    this.joints.push(i, j, k);
    const { r, g, b: blue } = this.color.setHex(hex);
    // The paint darkens inside each fold, leaving a fine, uneven edge catch.
    const top = Math.max(a[1], b[1], c[1]);
    for (const p of [a, b, c]) {
      const value = p[1] === top ? 1.06 : .51 + .11 * Math.cos(36 * p[0] + 23 * p[1]);
      this.paint.push(r * value, g * value, blue * value, 1);
    }
  }

  // Stack hexagonal sections from bottom to top. Pinch a section to make a point.
  piece(dye: Dyes, bone: Joint, rows: Section[], lower?: Joint, openFront = false) {
    const joint = this.bones.indexOf(bone);
    const foot = lower ? this.bones.indexOf(lower) : joint;
    const ring = ([x, y, z, w, d]: Section): Point[] => [
      [x + w, y, z], [x + w * .54, y, z + d * .8], [x - w * .42, y, z + d],
      [x - w, y, z], [x - w * .5, y, z - d], [x + w * .46, y, z - d * .84],
    ];
    let bottom = ring(rows[0]);
    for (let side = 1; side < 5; side++) this.face(bottom[0], bottom[side], bottom[side + 1], foot, foot, foot, dye[3]);
    for (let n = 1; n < rows.length; n++) {
      const top = ring(rows[n]);
      const base = n === 1 ? foot : joint;
      for (let s = 0; s < 6; s++) {
        if (openFront && s === 1 && n < rows.length - 1) continue;
        const next = (s + 1) % 6;
        const shade = n === rows.length - 1 ? 1 : n === 1 ? 3 : 2;
        this.face(bottom[s], top[s], top[next], base, joint, joint, dye[shade - (s % 3 === 0 ? 1 : 0)]);
        this.face(bottom[s], top[next], bottom[next], base, joint, base, dye[shade]);
      }
      bottom = top;
    }
    for (let s = 1; s < 5; s++) this.face(bottom[0], bottom[s + 1], bottom[s], joint, joint, joint, dye[s % 2]);
  }
}

function elite(t: Tailor) {
  // A broken brass coronet and two swept guards frame the old skull.
  t.piece(brass, 'head', [
    [0, 1.75, .014, .175, .17], [0, 1.79, .018, .198, .175], [0, 1.842, .018, .18, .17],
  ]);
  t.piece(wine, 'head', [
    [0, 1.751, .189, .013, .012], [0, 1.83, .19, .062, .038], [0, 1.927, .183, .007, .009],
  ]);
  for (const s of [-1, 1]) {
    t.piece(brass, 'head', [
      [s * .125, 1.764, 0, .044, .072], [s * .19, 1.84, -.01, .062, .096],
      [s * .22, 1.96, -.066, .036, .076], [s * .24, 2.052, -.135, .004, .008],
    ]);
    t.piece(wine, 'cloak', [
      [s * .31, s < 0 ? .42 : .59, -.364, .009, .01],
      [s * .206, 1.15, -.276, .222, .066], [s * .188, 1.51, -.172, .197, .11],
    ], 'cloak_lower');
    // A broad turned hem, recessed shoulder and inset stripe.
    t.piece(brass, 'chest', [
      [s * .37, 1.36, -.015, .15, .218], [s * .37, 1.403, -.01, .205, .248],
      [s * .323, 1.49, -.018, .18, .21],
    ]);
    t.piece(wine, 'chest', [
      [s * .37, 1.421, -.012, .194, .245], [s * .34, 1.522, 0, .173, .22],
      [s * .296, 1.597, -.045, .13, .175],
    ]);
    t.piece(iron, 'chest', [
      [s * .335, 1.536, 0, .175, .192], [s * .3, 1.613, -.035, .17, .195],
      [s * .317, 1.666, -.055, .107, .145],
    ]);
    t.piece(brass, 'chest', [
      [s * .37, 1.524, .022, .067, .153], [s * .442, 1.634, -.04, .076, .145],
      [s * .56, 1.845, -.199, .006, .012],
    ]);
  }
  t.piece(brass, 'chest', [
    [0, 1.264, .218, .006, .008], [0, 1.431, .229, .108, .034], [0, 1.515, .209, .023, .026],
  ]);
  t.piece(wine, 'chest', [
    [0, 1.307, .259, .006, .006], [0, 1.424, .266, .06, .025], [0, 1.486, .244, .015, .018],
  ]);
}

function wretch(t: Tailor) {
  // A swept cloth hood leaves the old face open. Pale bone clasps sit above
  // frayed tails with three unequal lengths. No emissive ink on these pieces.
  t.piece(rag, 'head', [
    [0, 1.58, -.091, .218, .124], [0, 1.742, -.026, .194, .157],
    [0, 1.878, .017, .166, .173], [-.012, 1.994, .029, .103, .168],
    [-.084, 2.065, -.261, .009, .023],
  ], undefined, true);
  for (const s of [-1, 1]) {
    t.piece(rag, 'chest', [
      [s * .353, 1.316, .018, .078, .163], [s * .316, 1.442, -.016, .141, .241],
      [s * .171, 1.586, -.013, .159, .233],
    ]);
    t.piece(bone, 'chest', [
      [s * .164, 1.314, .25, .008, .009], [s * .282, 1.516, .121, .06, .102],
      [s * .313, 1.581, .028, .041, .055],
    ]);
    t.piece(rag, 'cloak', [
      [s * .49, s < 0 ? .67 : .91, -.595, .008, .009],
      [s * .27, 1.235, -.333, .119, .057], [s * .189, 1.531, -.158, .137, .134],
    ], 'cloak_lower');
  }
  t.piece(rag, 'cloak', [
    [.047, .408, -.414, .013, .016], [-.022, 1.15, -.31, .185, .061],
    [0, 1.53, -.182, .217, .125],
  ], 'cloak_lower');
}

export function tailorBody(body: THREE.BufferGeometry, bones: readonly string[], variant: Variant): THREE.BufferGeometry {
  const t = new Tailor(bones);
  if (variant === 'grunt_elite') elite(t);
  else wretch(t);
  if (t.joints.includes(-1)) return body;
  const trim = new THREE.BufferGeometry();
  trim.setAttribute('position', new THREE.Float32BufferAttribute(t.positions, 3));
  trim.computeVertexNormals();
  const result = new THREE.BufferGeometry();
  const start = body.getAttribute('position').count;
  const count = t.joints.length;
  // Keep the imported component types, including byte joint indices.
  for (const [name, attr] of Object.entries(body.attributes)) {
    if (!(attr instanceof THREE.BufferAttribute)) return body;
    const next = new THREE.BufferAttribute(
      new (attr.array.constructor as THREE.TypedArrayConstructor)((start + count) * attr.itemSize),
      attr.itemSize, attr.normalized
    );
    next.array.set(attr.array);
    if (name === 'position' || name === 'normal') next.array.set(trim.getAttribute(name).array, attr.array.length);
    if (name === 'skinWeight' || name === 'skinIndex') {
      for (let i = 0; i < count; i++) next.setX(start + i, name === 'skinWeight' ? 1 : t.joints[i]);
    }
    result.setAttribute(name, next);
  }
  const indices = Array.from(body.index?.array ?? Array.from({ length: start }, (_, i) => i));
  for (let n = 0; n < count; n++) indices.push(start + n);
  result.setIndex(indices);
  const paint = new Float32Array((start + count) * 4);
  // A negative alpha tints the original fabric through its atlas. Positive
  // alpha paints the new facets. Keep the face and metallic ribs legible.
  const original = body.getAttribute('position');
  const shade = new THREE.Color(variant === 'wretch' ? 0x789dc8 : 0xaa6671);
  for (let i = 0; i < start; i++) {
    const y = original.getY(i);
    const back = THREE.MathUtils.smoothstep(-original.getZ(i), .02, .17);
    const skirt = 1 - THREE.MathUtils.smoothstep(y, .9, 1.22);
    const hood = THREE.MathUtils.smoothstep(y, 1.56, 1.8);
    const weight = Math.max(back, skirt, hood * .6);
    shade.toArray(paint, i * 4);
    paint[i * 4 + 3] = -weight;
  }
  paint.set(t.paint, start * 4);
  result.setAttribute('mantle', new THREE.BufferAttribute(paint, 4));
  result.computeBoundingSphere();
  return result;
}

function paintTrim(mat: THREE.MeshStandardMaterial) {
  const compile = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => key + '_mantle';
  mat.onBeforeCompile = (shader, renderer) => {
    compile.call(mat, shader, renderer);
    shader.vertexShader = 'attribute vec4 mantle; varying vec4 vMantle;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vMantle = mantle;');
    shader.fragmentShader = 'varying vec4 vMantle;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb = vMantle.a <= 0.0 ? diffuseColor.rgb * mix(vec3(1.0), vMantle.rgb, -vMantle.a) : vMantle.rgb;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor *= 1.0 - max(vMantle.a, 0.0);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.78, max(vMantle.a, 0.0));');
  };
}

export class RevenantWardrobe {
  private readonly bodies = new Map<Variant, THREE.BufferGeometry>();

  fit(kind: string, mesh: THREE.SkinnedMesh, mat: THREE.MeshStandardMaterial) {
    if ((kind !== 'grunt_elite' && kind !== 'wretch') || mat.userData.material_family !== 'enemy_chitin') return;
    if (mat.userData.style_version !== '3.0_hades') return;
    let body = this.bodies.get(kind);
    if (!body) {
      body = tailorBody(mesh.geometry, mesh.skeleton.bones.map(b => b.name), kind);
      if (body === mesh.geometry) return;
      this.bodies.set(kind, body);
    }
    mesh.geometry = body;
    paintTrim(mat);
  }

  dispose() {
    for (const body of this.bodies.values()) body.dispose();
    this.bodies.clear();
  }
}
