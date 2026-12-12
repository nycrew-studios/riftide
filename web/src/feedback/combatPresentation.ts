import { EV, type ActorSnapshot, type SimEvent } from '../sim/types';
import { presentWithCause } from '../trace/feelTrace';
import { pickProjectileCue, type CombatCue } from './combatSfx';
import type { FogVisibilityResult } from '../world/fogOfWar';

/** SPEC-0021 AC-8. Effects and models consume the same current view. Never infer sight from packet presence. */
export function actorOpacity(
  actor: ActorSnapshot, heroId: number, team: number, fog: FogVisibilityResult, usesSight: boolean
): number {
  if (!actor.active) return 0;
  if (actor.id === heroId || actor.team === team) return 1;
  if (usesSight && !fog.actorLos.get(actor.id)) return 0;
  const alpha = fog.actorVisibility.get(actor.id) ?? 0;
  return alpha > 0.08 ? alpha : 0;
}

/** A fading silhouette cannot reveal a fresh warning or target marker. */
export function canShowCue(
  actor: ActorSnapshot, team: number, opacity: number, fog: FogVisibilityResult, usesSight: boolean
): boolean {
  return opacity > 0 && (!usesSight || actor.team === team || fog.inSight.has(actor.id));
}

export function isGroundSkill(move: string): boolean {
  return move === 'wz_meteor' || move === 'wz_nova' || move === 'zz_bow_barrage';
}

interface Cue {
  actor: number;
  event: SimEvent;
  draw: (visible: ReadonlyMap<number, boolean>) => void;
}

/** SPEC-0021 AC-7. Consume every sim tick, then present once after the current frame's fog pass. */
export class CombatPresentation {
  private readonly pending = new Map<number, SimEvent>();
  private readonly cues: Cue[] = [];
  private readonly volleys = new Set<string>();

  constructor(
    private readonly release: (a: ActorSnapshot, move: string) => void,
    private readonly friendly: (a: ActorSnapshot) => boolean
  ) {}

  whenVisible(actor: ActorSnapshot, event: SimEvent, draw: () => void): void {
    if (!actor.active) return;
    if (this.friendly(actor)) return presentWithCause(event, draw);
    this.cues.push({ actor: actor.id, event, draw });
  }

  // SPEC-0026 AC-7. Even a friendly victim must wait for the source's current sight check.
  contact(
    event: SimEvent, actors: ReadonlyMap<number, ActorSnapshot>,
    draw: (target: ActorSnapshot, dx: number, dz: number) => void
  ): void {
    // events.h puts the victim in "other" for a hit and the blocker in "actor" for either guard event.
    const hit = event.type === EV.HIT;
    const target = actors.get(hit ? event.other : event.actor);
    if (!target?.active) return;
    const source = actors.get(hit ? event.actor : event.other);
    this.cues.push({
      actor: target.id, event,
      draw: visible => {
        if (source?.active && visible.get(source.id)) draw(target, target.x - source.x, target.z - source.z);
        else draw(target, 0, 0);
      },
    });
  }

  start(actor: ActorSnapshot, event: SimEvent, move: string): void {
    this.pending.delete(actor.id);
    if (!actor.active || actor.ko || !move || /parry|block|guard_hold|tonic|drink/.test(move)) return;
    // The actual bursts and charged arrows have separate events, including multiple releases per cast.
    if (isGroundSkill(move) || pickProjectileCue(actor.kind, move, 'release')) return;
    if (move === 'zz_bow_leap' || move === 'zzz_wz_step' || /dodge|roll|dash|evade/.test(move)) {
      this.whenVisible(actor, event, () => this.release(actor, move));
    } else {
      this.pending.set(actor.id, event);
    }
  }

  // A volley can have several projectiles. The event batch can contain several simulation ticks.
  projectile(actor: ActorSnapshot, event: SimEvent, move: string): CombatCue | null {
    const cue = pickProjectileCue(actor.kind, move, 'release');
    if (!cue) return null;
    const key = event.tick + '/' + event.actor + '/' + event.move;
    if (this.volleys.has(key)) return null;
    this.volleys.add(key);
    this.whenVisible(actor, event, () => this.release(actor, move));
    return cue;
  }

  tick(actors: ReadonlyMap<number, ActorSnapshot>): void {
    this.volleys.clear();
    for (const [id, event] of this.pending) {
      const a = actors.get(id);
      if (!a?.active || a.ko || a.moveId !== event.move || a.moveFrame > a.moveActiveEnd) {
        this.pending.delete(id);
      } else if (a.moveFrame >= a.moveActiveStart) {
        this.pending.delete(id);
        this.whenVisible(a, event, () => this.release(a, a.moveName));
      }
    }
  }

  flush(visible: ReadonlyMap<number, boolean>): void {
    for (const cue of this.cues) {
      if (visible.get(cue.actor)) presentWithCause(cue.event, () => cue.draw(visible));
    }
    this.cues.length = 0;
  }

  clear(): void {
    this.volleys.clear();
    this.pending.clear();
    this.cues.length = 0;
  }
}
