import * as THREE from 'three';
import type { ActorSnapshot } from '../sim/types';
import type { MapStructureInstance } from './mapTypes';
import { isStructureActor } from './mapStructures';

type StructureSnapshot = Pick<ActorSnapshot, 'id' | 'kind' | 'x' | 'z' | 'active' | 'ko' | 'hp' | 'maxHp'>;

interface Binding {
  model: THREE.Object3D;
  scaleY: number;
  track: THREE.Sprite;
  fill: THREE.Sprite;
}

// The arena loader and the WASM snapshot both store coordinates as float32.
function anchor(x: number, z: number): string {
  return `${Math.fround(x)},${Math.fround(z)}`;
}

/** Map-owned models, never character rigs. The surviving base marks the solid
 * terrain circle even when the associated actor can no longer be attacked. */
export class StructureViews {
  private bindings = new Map<string, Binding>();
  private trackMaterial = new THREE.SpriteMaterial({ color: 0x191921, depthWrite: false });
  private fillMaterial = new THREE.SpriteMaterial({ color: 0xffbe65, depthWrite: false });

  bind(socket: MapStructureInstance, model: THREE.Object3D, parent: THREE.Group): void {
    const track = new THREE.Sprite(this.trackMaterial);
    const fill = new THREE.Sprite(this.fillMaterial);
    const top = new THREE.Box3().setFromObject(model).max.y;
    track.position.set(socket.x, Number.isFinite(top) ? top + 0.35 : socket.y + 2, socket.z);
    fill.position.copy(track.position);
    track.scale.set(2.54, 0.24, 1);
    fill.renderOrder = track.renderOrder + 1;
    fill.visible = track.visible = false;
    parent.add(track, fill);
    this.bindings.set(anchor(socket.x, socket.z), { model, scaleY: model.scale.y, track, fill });
  }

  sync(actors: readonly StructureSnapshot[], visible: ReadonlyMap<number, boolean>): void {
    for (const view of this.bindings.values()) {
      view.track.visible = view.fill.visible = false;
      view.model.scale.y = view.scaleY;
    }
    for (const actor of actors) {
      if (!actor.active || !isStructureActor(actor)) continue;
      const view = this.bindings.get(anchor(actor.x, actor.z));
      if (!view) continue;
      view.model.userData.actorId = actor.id;
      if (actor.ko || actor.hp <= 0) {
        view.model.scale.y = view.scaleY * 0.16;
        continue;
      }
      if (actor.hp >= actor.maxHp || visible.get(actor.id) === false) continue;
      const fraction = actor.hp / actor.maxHp;
      view.track.visible = view.fill.visible = true;
      view.fill.scale.set(2.4 * fraction, 0.14, 1);
      // Anchor the shrinking billboard at the left edge of its full track.
      view.fill.center.set(0.5 / fraction, 0.5);
    }
  }

  dispose(): void {
    this.bindings.clear();
    this.trackMaterial.dispose();
    this.fillMaterial.dispose();
  }
}
