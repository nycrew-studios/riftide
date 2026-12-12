import { Vector3, type Camera } from 'three';
import type { ActorSnapshot } from '../sim/types';

/** SPEC-0026 AC-5. Project both feet with the actual camera. Never retain a previous bearing. */
export class FinisherWarning {
  private readonly arrow = document.createElement('div');
  private readonly from = new Vector3();
  private readonly to = new Vector3();

  constructor(layer: HTMLElement) {
    this.arrow.id = 'finisher-warning';
    this.arrow.hidden = true;
    this.arrow.setAttribute('role', 'img');
    this.arrow.setAttribute('aria-label', 'Rival finisher in progress');
    this.arrow.style.cssText = 'position:absolute;left:0;top:0;width:26px;height:26px;pointer-events:none';
    this.arrow.innerHTML = '<svg viewBox="0 0 26 26" aria-hidden="true"><path d="M3 3 23 13 3 23 8 13Z" fill="#f3a6ff" stroke="#240d36" stroke-width="3" stroke-linejoin="round"/><path d="M7 6 20 13 7 20" fill="none" stroke="#fff4ff" stroke-width="2"/></svg>';
    layer.appendChild(this.arrow);
  }

  update(target: ActorSnapshot, attacker: ActorSnapshot | undefined, camera: Camera): void {
    if (!target.active || !attacker?.active || attacker.ko || attacker.team === target.team) return this.hide();
    const a = this.from.set(target.x, target.y, target.z).project(camera);
    const b = this.to.set(attacker.x, attacker.y, attacker.z).project(camera);
    const dx = (b.x - a.x) * window.innerWidth * 0.5;
    const dy = (a.y - b.y) * window.innerHeight * 0.5;
    const length = Math.hypot(dx, dy);
    if (!(length >= 1) || Math.abs(a.z) > 1 || Math.abs(b.z) > 1) return this.hide();
    const x = (a.x + 1) * window.innerWidth * 0.5 + dx * 38 / length;
    const y = (1 - a.y) * window.innerHeight * 0.5 + dy * 38 / length;
    this.arrow.style.transform = `translate(${x - 13}px,${y - 13}px) rotate(${Math.atan2(dy, dx)}rad)`;
    this.arrow.hidden = false;
  }

  hide(): void {
    if (this.arrow.hidden) return;
    this.arrow.hidden = true;
    this.arrow.style.transform = '';
  }
}
