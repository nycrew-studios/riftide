import { Plane, Ray, Raycaster, Vector2, Vector3, type Camera } from 'three';

interface CursorHit {
  x: number;
  z: number;
  ray: Ray;
}

export interface CursorPress {
  ndc: Vector2;
  hit: CursorHit | null;
}

/** Capture the displayed ray on press, before either cursor or follow camera moves. */
export class InputCursor {
  readonly ndc = new Vector2();
  active = false;
  private camera: Camera | null = null;
  private ground?: (x: number, z: number) => number;
  private readonly plane = new Plane(new Vector3(0, 1, 0), 0);
  private readonly point = new Vector3();
  private readonly caster = new Raycaster();
  private readonly liveHit: CursorHit = { x: 0, z: 0, ray: new Ray() };
  private readonly beforeCamera: CursorPress[] = [];

  move(canvas: HTMLCanvasElement, event: PointerEvent): void {
    const rect = canvas.getBoundingClientRect();
    this.ndc.set(
      ((event.clientX - rect.left) / (rect.width || window.innerWidth)) * 2 - 1,
      1 - ((event.clientY - rect.top) / (rect.height || window.innerHeight)) * 2
    );
    this.active = true;
  }

  sample(camera: Camera, planeY: number, ground?: (x: number, z: number) => number): CursorHit | null {
    this.camera = camera;
    this.ground = ground;
    this.plane.constant = -planeY;
    // Even if several commands predate the first tick, they all saw the same
    // view. Don't wait for their individual simulation ticks to project them.
    if (this.beforeCamera.length) {
      for (const press of this.beforeCamera) press.hit = this.project(press.ndc);
      this.beforeCamera.length = 0;
    }
    return this.active ? this.project(this.ndc, this.liveHit) : null;
  }

  capture(): CursorPress | null {
    if (!this.active) return null;
    const press = { ndc: this.ndc.clone(), hit: this.project(this.ndc) };
    if (!this.camera) this.beforeCamera.push(press);
    return press;
  }

  resolve(press: CursorPress | null): CursorHit | null {
    return press?.hit ?? null;
  }

  private project(ndc: Vector2, out: CursorHit = { x: 0, z: 0, ray: new Ray() }): CursorHit | null {
    if (!this.camera) return null;
    this.caster.setFromCamera(ndc, this.camera);
    const ray = this.caster.ray;
    if (!ray.intersectPlane(this.plane, this.point)) return null;
    // Refine on the rendered heightfield. A plane through the hero misses
    // uphill/downhill targets by metres with a pitched camera.
    if (this.ground && ray.direction.y < -0.01) {
      for (let n = 0; n < 5; n++) {
        const y = this.ground(this.point.x, this.point.z);
        const t = (y - ray.origin.y) / ray.direction.y;
        if (!Number.isFinite(t) || t < 0 || Math.abs(y - this.point.y) < 0.005) break;
        ray.at(t, this.point);
      }
    }
    out.x = this.point.x;
    out.z = this.point.z;
    out.ray.copy(ray);
    return out;
  }
}
