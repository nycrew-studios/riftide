/** SPEC-0021 AC-67. Read presentation keys from the same bundle passed to combat_core. */
interface MoveArt {
  keys: { frame: number; pose: string }[];
  events: { frame: number; name: string }[];
  armor: { frames: [number, number] }[];
}

interface Cut {
  start: number;
  strike: number;
  follow: number;
  end: number;
}

const armor = new Map<string, MoveArt['armor']>();
const rake: Cut[] = [];
const roar: { frame: number; lift: number }[] = [];

export function configureEnemyMotion(bundleJson: string): void {
  const { moves } = JSON.parse(bundleJson) as { moves: Record<string, string> };
  armor.clear();
  rake.length = roar.length = 0;
  for (const [file, text] of Object.entries(moves)) {
    if (!/^(bell_|bulwark_|grunt_|wretch_|lamp_|flare_|marrow_fall)/.test(file)) continue;
    const name = file.replace(/\.json$/, '');
    const move = JSON.parse(text) as MoveArt;
    if (move.armor?.length) armor.set(name, move.armor);
    if (name === 'bell_roar') {
      for (const { frame, pose } of move.keys) {
        roar.push({ frame, lift: pose === 'g_over_high' ? 1 : pose === 'g_over_raise' ? 0.55 : 0 });
      }
    }
    if (name === 'wretch_rake') {
      // Each cut returns to guard at the next windup. The last finishes at the authored guard key.
      for (const { frame, name: event } of move.events) {
        if (event !== 'contact') continue;
        const follow = move.keys.find(k => k.frame > frame && k.pose === 'g_slash_cut_lo');
        const end = move.keys.find(k => k.frame > frame && (k.pose === 'g_slash_windup' || k.pose === 'guard'));
        if (follow && end) rake.push({ start: rake.at(-1)?.end ?? 0, strike: frame, follow: follow.frame, end: end.frame });
      }
    }
  }
}

export function enemyArmorHighlight(name: string, frame: number): boolean {
  return armor.get(name)?.some(({ frames: [start, end] }) => frame >= start && frame <= end) ?? false;
}

export function rakeCut(name: string, frame: number): Cut | undefined {
  if (name !== 'wretch_rake') return undefined;
  return rake.find(cut => frame < cut.end) ?? rake.at(-1);
}

/** Raise, hold, lower. The roar never plays the downswing of the borrowed overhead clip. */
export function roarLift(frame: number): number {
  for (let i = 1; i < roar.length; i++) {
    const a = roar[i - 1], b = roar[i];
    if (frame > b.frame) continue;
    const t = Math.max(0, (frame - a.frame) / (b.frame - a.frame));
    return a.lift + (b.lift - a.lift) * t * t * (3 - 2 * t);
  }
  return 0;
}
