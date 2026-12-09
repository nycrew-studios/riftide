import * as THREE from 'three';
import {
  CLASS_META,
  RAID_PLACE,
  type ActorSnapshot,
  type PlayerClassId,
  type PlayerRosterEntry,
} from '../sim/types';

/**
 * Epic 2: Lightweight projected HTML nameplates for allied & rival player-bots.
 * Renders in #float-layer (0 extra WebGL draw calls) and respects LOS visibility.
 */
export class BotNameplateLayer {
  private readonly root: HTMLElement;
  private readonly nodes = new Map<number, HTMLElement>();
  private readonly proj = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.root = container;
  }

  private getOrCreate(actorId: number): HTMLElement {
    let el = this.nodes.get(actorId);
    if (el) return el;
    el = document.createElement('div');
    el.className = 'bot-nameplate';
    this.root.appendChild(el);
    this.nodes.set(actorId, el);
    return el;
  }

  public update(
    players: PlayerRosterEntry[],
    actors: ActorSnapshot[],
    heroId: number,
    camera: THREE.Camera,
    viewportW: number,
    viewportH: number,
    isActorVisible: (actorId: number) => boolean,
    heroTeam = 1
  ): void {
    const activeIds = new Set<number>();
    const actorById = new Map<number, ActorSnapshot>();
    for (const a of actors) {
      actorById.set(a.id, a);
    }

    for (const p of players) {
      if (p.actorId === heroId || !p.alive) continue;
      const isAlly = p.team === heroTeam;
      if (!p.isBot && !isAlly) continue;
      const actor = actorById.get(p.actorId);
      if (!actor || !actor.active || actor.ko) continue;
      if (!isActorVisible(p.actorId)) continue;

      this.proj.set(actor.x, actor.y + 2.65, actor.z);
      this.proj.project(camera);
      if (this.proj.z < -1 || this.proj.z > 1) continue;

      const sx = (this.proj.x * 0.5 + 0.5) * viewportW;
      const sy = (-this.proj.y * 0.5 + 0.5) * viewportH;
      if (sx < -80 || sx > viewportW + 80 || sy < -40 || sy > viewportH + 40) continue;

      activeIds.add(p.actorId);
      const el = this.getOrCreate(p.actorId);
      const clsTitle = CLASS_META[p.kind as PlayerClassId]?.title ?? p.kind;
      const isLooting =
        !p.downed &&
        (p.lootingPlace === RAID_PLACE.CHEST || p.lootingPlace === RAID_PLACE.BODY);
      const statusTag = p.downed ? ' · DOWNED' : isLooting ? ' · LOOTING' : '';
      const goalTag = isAlly ? '' : ` · T${p.team}`;
      const nextText = `${p.name} (${clsTitle}${goalTag}${statusTag})`;
      if (el.textContent !== nextText) {
        el.textContent = nextText;
      }
      el.className = `bot-nameplate ${isAlly ? 'ally' : 'rival'}${p.downed ? ' downed' : ''}${isLooting ? ' looting' : ''}`;
      el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
      el.style.display = 'block';
    }

    for (const [id, el] of this.nodes) {
      if (!activeIds.has(id)) {
        el.style.display = 'none';
      }
    }
  }

  public clear(): void {
    for (const el of this.nodes.values()) {
      el.remove();
    }
    this.nodes.clear();
  }
}
