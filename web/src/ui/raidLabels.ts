export type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
type Point = { x: number; y: number };

/** SPEC-0026 AC-3. Use projected anchors, not the current label widths.
 * Measuring the shortened name to decide whether to shorten it causes flicker. */
export function crowded(point: Point, anchors: readonly Point[]): boolean {
  return anchors.some(p => p !== point && Math.abs(p.x - point.x) < 160 && Math.abs(p.y - point.y) < 40);
}

export function shortCallsign(name: string, bot: boolean): string {
  return bot ? name.replace(/^\[BOT\]\s*/, '') || name : name;
}

/** A blocked column differs from a number that needs no adjustment. */
function columnLift(box: Bounds, occupied: readonly Bounds[], lift = 0): number | undefined {
  for (;;) {
    const previous = lift;
    for (const b of occupied) {
      if (box.right + 3 <= b.left || box.left - 3 >= b.right) continue;
      if (box.bottom - lift + 3 <= b.top || box.top - lift - 3 >= b.bottom) continue;
      lift = Math.ceil(box.bottom - b.top + 3);
      if (box.top - lift < 4) return undefined;
    }
    if (previous === lift) return lift;
  }
}

/** SPEC-0026 AC-3. Slide beside a blocked stack only when the original column runs out of room. */
export function damageOffset(box: Bounds, occupied: readonly Bounds[], width: number) {
  const vertical = columnLift(box, occupied);
  if (vertical !== undefined) return { dx: 0, lift: vertical };
  const span = box.right - box.left;
  const options = new Set<number>();
  let firstRow = Infinity;
  for (const b of occupied) {
    if (b.top >= box.bottom + 3 || b.right <= box.left - span - 3 || b.left >= box.right + span + 3) continue;
    if (b.bottom > box.top - 3 && b.left < box.right + 3 && b.right > box.left - 3) {
      firstRow = Math.min(firstRow, Math.ceil(box.bottom - b.top + 3));
    }
    options.add(Math.floor(b.left - box.right - 3));
    options.add(Math.ceil(b.right - box.left + 3));
  }
  if (box.top - firstRow >= 4) {
    const nearest = [...options].sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);
    for (const dx of nearest) {
      if (Math.abs(dx) > span || box.left + dx < 4 || box.right + dx > width - 4) continue;
      const shifted = { top: box.top, bottom: box.bottom, left: box.left + dx, right: box.right + dx };
      const lift = columnLift(shifted, occupied, firstRow);
      if (lift !== undefined) return { dx, lift };
    }
  }
  return { dx: 0, lift: 0 };
}
