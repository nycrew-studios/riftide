/**
 * Which squadmate a spectator watches after pressing Prev (-1) or Next (+1).
 *
 * - A living hero never starts spectating from a key press (it would strand itself with zeroed inputs).
 * - With nobody alive to switch to right now, the current target is kept (null stays null), so the camera holds
 *   its view and the switcher stays up instead of dropping to the map start.
 * - Otherwise the choice wraps around the living list; an unknown current target starts at the first entry.
 */
export function nextSpectateTarget(
  current: number | null,
  livingActorIds: readonly number[],
  delta: number,
  localHeroDead: boolean
): number | null {
  if (current === null && !localHeroDead) return null;
  const n = livingActorIds.length;
  if (n === 0) return current;
  const idx = current === null ? -1 : livingActorIds.indexOf(current);
  if (idx < 0) return livingActorIds[0];
  const step = Math.trunc(delta) % n;
  return livingActorIds[(((idx + step) % n) + n) % n];
}
