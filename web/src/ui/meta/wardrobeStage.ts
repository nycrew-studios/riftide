import * as THREE from 'three';
import {
  applyGltfActorSkin, disposeGltfActorInstance, type GltfActorInstance, type GltfActorLibrary,
} from '../../actors/gltfActors';
import { resolveHeroWeaponLoadout } from '../../actors/weaponGltf';
import { getSkinById, type CosmeticSkinDef } from '../../meta/skinsCatalog';
import { heroSplashUrl } from '../art';
import './wardrobeStage.css';

const rigs = { sword: 'knight', archer: 'ranger', wizard: 'mage' } as const;
const starter = { sword: 'charter_longsword', archer: 'delvers_shortbow', wizard: 'lampwood_staff' };

// Measure the idle pose, not the bind pose. Exclude hidden equipment, arrows and outline duplicates.
function measure(actor: GltfActorInstance) {
  actor.mixer.update(0);
  actor.root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const vertex = new THREE.Vector3();
  const rim: number[] = [];
  let floor = Infinity;
  actor.root.traverseVisible(mesh => {
    if (!(mesh instanceof THREE.Mesh) || mesh.name.endsWith('_ink')) return;
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, vertex);
      box.expandByPoint(vertex.applyMatrix4(mesh.matrixWorld));
      if (mesh instanceof THREE.SkinnedMesh) floor = Math.min(floor, vertex.y);
      rim.push(vertex.x, vertex.z);
    }
  });
  // A fixed radius keeps the scale steady through a full turn. Include the asymmetric stance.
  const center = box.getCenter(new THREE.Vector3());
  let radius = 0;
  for (let i = 0; i < rim.length; i += 2) {
    const x = rim[i] - center.x, z = rim[i + 1] - center.z;
    radius = Math.max(radius, x * x + z * z);
  }
  return { box, center, floor: Number.isFinite(floor) ? floor : box.min.y, radius: Math.sqrt(radius) };
}

/** SPEC-0021 AC-72/73. Class and Store share one transparent canvas and the game's GLB cache.
 * The preview has its own pose and materials. It never changes the active raider or the save. */
export class WardrobeStage {
  private readonly host = document.createElement('figure');
  private readonly splash = document.createElement('img');
  private readonly title = document.createElement('strong');
  private readonly hint = document.createElement('span');
  private readonly scene = new THREE.Scene();
  private readonly eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 24);
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly resize = new ResizeObserver(() => this.fit());
  private renderer?: THREE.WebGLRenderer;
  private hero?: GltfActorInstance;
  private pack = '';
  private bounds?: ReturnType<typeof measure>;
  private turn = 0;
  private frame = 0;
  private last = 0;
  private request = 0;
  private invalid = true;

  constructor(private readonly library: GltfActorLibrary) {
    const caption = document.createElement('figcaption');
    caption.append(this.title, this.hint);
    this.host.className = 'wardrobe-stage';
    this.splash.alt = '';
    this.host.append(this.splash, caption);
    this.bindTurn();
    const key = new THREE.DirectionalLight(0xffe0bc, 2.35);
    key.position.set(3, 5, 4);
    const edge = new THREE.DirectionalLight(0xffbb77, 3.2);
    edge.position.set(-2, 3, -4);
    this.scene.add(new THREE.HemisphereLight(0xe9eeff, 0xa88891, 1.7), key, edge);
  }

  show(parent: HTMLElement, id?: string): void {
    const skin = id && getSkinById(id);
    if (!skin) return this.hide(parent);
    if (this.host.parentElement !== parent) {
      parent.append(this.host);
      this.resize.observe(this.host);
    }
    if (this.host.dataset.skin === id && this.pack === this.library.getHeroModelPack()) return;
    this.host.dataset.skin = skin.id;
    this.title.textContent = skin.name;
    this.splash.src = heroSplashUrl(skin.classId);
    this.host.style.setProperty('--dye', skin.bodyTintHex);
    const version = ++this.request;
    const pack = this.library.getHeroModelPack();
    if (this.hero && this.pack === pack && this.hero.archetype === rigs[skin.classId]) {
      this.dress(skin);
      return;
    }
    this.clearActor();
    this.pack = pack;
    this.state('loading');
    void this.load(skin, version).catch(() => {
      if (version === this.request) this.fail();
    });
  }

  hide(parent: HTMLElement): void {
    if (this.host.parentElement !== parent) return;
    ++this.request;
    this.resize.disconnect();
    this.clearActor();
    this.host.remove();
    delete this.host.dataset.skin;
  }

  private async load(skin: CosmeticSkinDef, version: number) {
    const rig = rigs[skin.classId];
    const gear = resolveHeroWeaponLoadout(starter[skin.classId], '', skin.classId);
    const [template] = await Promise.all([
      this.library.requestLoad(rig),
      ...[gear.leftHand, gear.rightHand].map(id => id && this.library.weapons.requestLoad(id)),
    ]);
    if (version !== this.request) return;
    if (!template) return this.fail();
    if (!this.renderer) {
      const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
      renderer.setClearColor(0x000000, 0);
      renderer.domElement.addEventListener('webglcontextlost', () => this.fail());
      renderer.domElement.addEventListener('webglcontextrestored', () => {
        const parent = this.host.parentElement;
        const id = this.host.dataset.skin;
        delete this.host.dataset.skin;
        if (parent) this.show(parent, id);
      });
      this.host.prepend(renderer.domElement);
      this.renderer = renderer;
    }
    const hero = this.library.instantiate(rig, true, 1);
    if (!hero) return this.fail();
    this.hero = hero;
    this.library.syncActorWeapons(hero, gear);
    this.scene.add(hero.root);
    this.bounds = measure(hero);
    if (this.bounds.box.isEmpty()) return this.fail();
    this.setTurn(0);
    this.fit();
    this.dress(skin);
    this.frame = requestAnimationFrame(this.draw);
  }

  private dress(skin: CosmeticSkinDef) {
    if (!this.hero) return;
    applyGltfActorSkin(this.hero, skin.id);
    this.host.setAttribute('aria-label', 'Turn ' + skin.name);
    this.invalid = true;
  }

  private fit() {
    if (!this.hero || !this.renderer || !this.bounds) return;
    const width = this.host.clientWidth;
    const height = Math.floor(this.host.clientHeight * 0.85);
    if (!width || !height) return;
    const ratio = width / height;
    const { box, center, radius } = this.bounds;
    const half = Math.max((box.max.y - box.min.y) * 0.57, radius * 1.075 / ratio);
    const y = center.y;
    this.eye.position.set(0, y + 1.25, 8);
    this.eye.lookAt(0, y, 0);
    this.eye.left = -half * ratio;
    this.eye.right = half * ratio;
    this.eye.top = half;
    this.eye.bottom = -half;
    this.eye.updateProjectionMatrix();
    this.eye.updateMatrixWorld();
    // Put the feet on the dais even when the held prop extends below the boots.
    const ground = new THREE.Vector3(0, this.bounds.floor, 0).project(this.eye);
    const footY = 0.425 * (1 - ground.y);
    this.host.style.setProperty('--boots', (100 * footY) + '%');
    this.alignShadow();
    const dpr = Math.min(1.75, window.devicePixelRatio || 1, 1152 / Math.max(width, height));
    this.renderer.setSize(Math.round(width * dpr), Math.round(height * dpr), false);
    this.invalid = true;
  }

  private draw = (now: number) => {
    if (!this.hero || !this.renderer) return;
    this.frame = requestAnimationFrame(this.draw);
    const still = this.reduced.matches || document.documentElement.classList.contains('reduced-motion');
    if (!this.invalid && (still || now - this.last < 1000 / 30 - 1)) return;
    if (!still && this.last) this.hero.mixer.update(Math.min(0.08, (now - this.last) / 1000));
    this.last = now;
    this.invalid = false;
    try {
      this.renderer.render(this.scene, this.eye);
      if (this.host.dataset.ready !== 'true') this.state('true');
    } catch {
      this.fail();
    }
  };

  private state(phase: 'true' | 'loading' | 'fallback') {
    this.host.dataset.ready = phase;
    const ready = phase === 'true';
    this.hint.textContent = ready ? 'Drag to turn' : phase === 'loading' ? 'Loading hero' : 'Portrait preview';
    this.host.tabIndex = ready ? 0 : -1;
    this.host.setAttribute('role', ready ? 'slider' : 'img');
    if (ready) {
      this.host.setAttribute('aria-valuemin', '0');
      this.host.setAttribute('aria-valuemax', '359');
    } else {
      this.host.setAttribute('aria-label', this.title.textContent + ' · ' + this.hint.textContent);
      for (const key of ['min', 'max', 'now', 'text']) this.host.removeAttribute('aria-value' + key);
    }
  }

  private fail() {
    this.clearActor();
    this.state('fallback');
  }

  private clearActor() {
    cancelAnimationFrame(this.frame);
    this.last = 0;
    if (!this.hero) return;
    disposeGltfActorInstance(this.hero);
    const skeletons = new Set<THREE.Skeleton>();
    this.hero.root.traverse(node => {
      if (node instanceof THREE.SkinnedMesh) skeletons.add(node.skeleton);
    });
    skeletons.forEach(skeleton => skeleton.dispose());
    this.renderer?.renderLists.dispose();
    this.hero = undefined;
  }

  private alignShadow() {
    if (!this.hero) return;
    const x = 0.5 + this.hero.root.position.x / (this.eye.right - this.eye.left);
    this.host.style.setProperty('--contact', (100 * x) + '%');
  }

  private setTurn(degrees: number) {
    if (!this.hero) return;
    this.turn = THREE.MathUtils.euclideanModulo(Math.round(degrees), 360);
    const yaw = THREE.MathUtils.degToRad(this.turn - 18);
    this.hero.root.rotation.y = yaw;
    const pivot = this.bounds?.center;
    if (pivot) this.hero.root.position.x = -(pivot.x * Math.cos(yaw) + pivot.z * Math.sin(yaw));
    this.alignShadow();
    this.host.setAttribute('aria-valuenow', String(this.turn));
    this.host.setAttribute('aria-valuetext', this.turn + ' degrees');
    this.invalid = true;
  }

  private bindTurn() {
    let origin = 0;
    this.host.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || !this.hero) return;
      this.host.setPointerCapture(event.pointerId);
      origin = this.turn - event.clientX * 360 / this.host.clientWidth;
    });
    this.host.addEventListener('pointermove', event => {
      if (this.host.hasPointerCapture(event.pointerId) && event.isPrimary)
        this.setTurn(origin + event.clientX * 360 / this.host.clientWidth);
    });
    this.host.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        // Inspecting a model must never activate the Store verb.
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === 'Home') this.setTurn(0);
      else if (event.key === 'ArrowLeft') this.setTurn(this.turn - 15);
      else if (event.key === 'ArrowRight') this.setTurn(this.turn + 15);
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
  }
}
