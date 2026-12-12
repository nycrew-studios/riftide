import type { ActorSnapshot, SimEvent } from '../sim/types';
import { feelTrace, traceEmit } from '../trace/feelTrace';
import type { HitFeedbackSystem } from './hitFeedback';

/** Paint at the combat event, even if the caster has moved, vanished or turned away. */
export function groundEffect(vfx: HitFeedbackSystem, event: SimEvent, move: string, friendly: boolean): void {
  const { x, z } = event;
  const radius = event.detail / 1000;
  if (radius <= 0) return;
  const meteor = move === 'wz_meteor';
  const barrage = move === 'zz_bow_barrage';
  const colors = !friendly ? { coreColor: '#fff0ba', midColor: '#ff7255', edgeColor: '#bd2636' }
    : barrage ? { coreColor: '#e4ffec', midColor: '#68ffac', edgeColor: '#0e8f4e' }
    : meteor ? { coreColor: '#fff2b6', midColor: '#d48cff', edgeColor: '#6624e8' }
    : { coreColor: '#e2fcff', midColor: '#74e8ff', edgeColor: '#6f3cff' };
  const fx = vfx.stylizedVfx;
  fx.spawnAoeRuneCircle({
    x, z, startRadius: radius * 0.62, endRadius: radius, life: barrage ? 0.35 : 0.55,
    style: barrage ? 'nature' : 'arcane', ...colors, intensity: 1.3,
  });
  if (meteor) {
    fx.spawnEnergyBeam({ x, z, startRadius: 0.24, endRadius: radius * 0.31, height: 6, life: 0.31, swirl: -4, ...colors, intensity: 1.6 });
  }
  if (!barrage) {
    fx.spawnShockwaveDome({
      x, z, startRadius: radius * 0.28, endRadius: radius, squashY: meteor ? 0.42 : 0.55,
      life: 0.33, ...colors, intensity: 1.12,
    });
  }
  fx.spawnSlashWave({
    x, y: 0.38, z, yaw: event.value2, radius: radius * 0.66, endRadius: radius,
    spinSpeed: barrage ? -8 : 6, fullCircle: true, life: 0.28, ...colors, intensity: 1.32,
  });
  vfx.spawnHitSparks(x, 0.65, z, 0, 1, colors.midColor, barrage ? 7 : 13, 8);
  if (feelTrace.on) traceEmit('vfx', 'class_skill:' + move, event.actor, { x, z, radius });
}

/** Flight belongs to the live simulation. The release is a short, stationary flash at the hand. */
function projectileFlash(vfx: HitFeedbackSystem, actor: ActorSnapshot, move: string, fx: number, fz: number, friendly: boolean) {
  const bow = actor.kind === 'z_archer';
  const heavy = move.endsWith('heavy');
  const strong = heavy || move === 'zz_bow_pierce' || move === 'zz_bow_5';
  const colors = !friendly ? { coreColor: '#ffedc6', midColor: '#ff593b', edgeColor: '#a40e26' }
    : bow ? { coreColor: '#fff2bb', midColor: '#6cfab0', edgeColor: '#147155' }
    : { coreColor: '#f2eeff', midColor: '#80d7ff', edgeColor: '#6e32db' };
  const x = actor.x + fx * 0.67, z = actor.z + fz * 0.67;
  const y = actor.y + 1.19;
  const yaw = Math.atan2(fx, fz);
  const sign = move.endsWith('2') || move.endsWith('4') ? -1 : 1;
  const radius = strong ? 0.7 : 0.47;
  vfx.stylizedVfx.spawnSlashWave({
    x, y, z, yaw, radius: radius * 0.55, endRadius: radius * 1.28, life: strong ? 0.15 : 0.12,
    pitch: bow ? -0.36 : -0.62, roll: sign * (bow ? 0.94 : 0.32), sweepDir: sign, intensity: 1.32, ...colors,
  });
  if (strong) {
    vfx.stylizedVfx.spawnSlashWave({
      x, y, z, yaw, radius: 0.21, endRadius: radius, life: 0.12,
      pitch: 0.48, roll: -0.87, sweepDir: -1, intensity: 1.25, ...colors,
    });
  }
  if (heavy && bow) {
    vfx.stylizedVfx.spawnAoeRuneCircle({
      x: actor.x, z: actor.z, startRadius: 0.35, endRadius: 1.34, life: 0.27, style: 'nature', intensity: 0.95, ...colors,
    });
  }
  vfx.spawnHitSparks(x, y, z, fx, fz, colors.midColor, strong ? 7 : 4, strong ? 4.2 : 2.6);
}

export function releaseEffect(vfx: HitFeedbackSystem, actor: ActorSnapshot, moveName: string, friendly = true): void {
  const m = moveName.toLowerCase();
  const length = Math.hypot(actor.faceX, actor.faceZ);
  const fx = length ? actor.faceX / length : 0;
  const fz = length ? actor.faceZ / length : -1;
  if (feelTrace.on) traceEmit('vfx', 'class_skill:' + m, actor.id, { frame: actor.moveFrame });
  const yaw = Math.atan2(fx, fz);
  const k = actor.kind.toLowerCase();

  // ═══════════════════════════════════════════════════════════════════════════
  // MAGE / WIZARD — Celestial Arcane & Void Starfire (Vefects Stylized + AOE)
  // ═══════════════════════════════════════════════════════════════════════════
  if (k.includes('wizard') || k.includes('mage')) {
    if (m.includes('astral') || m.includes('blink') || m.includes('step') || m.includes('dodge') || m.includes('roll') || m.includes('dash')) {
      // E / Dodge: Astral Step — Spatial distortion dome + teleport arcane sigil + astral shimmer beam
      vfx.stylizedVfx.spawnAoeRuneCircle({
        x: actor.x, z: actor.z, startRadius: 0.6, endRadius: 2.35, life: 0.54,
        style: 'arcane', coreColor: '#ffffff', midColor: '#6ef6ff', edgeColor: '#4c38ff', intensity: 1.75,
      });
      vfx.stylizedVfx.spawnShockwaveDome({
        x: actor.x, z: actor.z, startRadius: 0.35, endRadius: 2.1, squashY: 0.95, life: 0.36,
        coreColor: '#ffffff', midColor: '#6ef4ff', edgeColor: '#5c42ff', intensity: 1.65,
      });
      vfx.stylizedVfx.spawnEnergyBeam({
        x: actor.x, z: actor.z, startRadius: 0.55, endRadius: 0.95, height: 4.5, life: 0.34, swirl: 6.0,
        coreColor: '#ffffff', midColor: '#7af4ff', edgeColor: '#5244ff', intensity: 1.6,
      });
      vfx.spawnGearSwapBurst(actor.x, 1.0, actor.z, '#7ef4ff');
    } else {
      projectileFlash(vfx, actor, m, fx, fz, friendly);
    }
    return;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // RANGER / ARCHER — Emerald Gale & Spirit Nature (Vefects Stylized + AOE)
  // ═══════════════════════════════════════════════════════════════════════════
  if (k.includes('archer') || k.includes('ranger')) {
    if (m.includes('leap') || m.includes('vault') || m.includes('wind') || m.includes('dodge') || m.includes('roll') || m.includes('dash')) {
      // E / Dodge: Wind Leap — Emerald gale dome + sweeping wind crescent + floral sigil
      vfx.stylizedVfx.spawnShockwaveDome({
        x: actor.x, z: actor.z, startRadius: 0.45, endRadius: 2.85, squashY: 0.58, life: 0.42,
        coreColor: '#f6fffa', midColor: '#68ffd0', edgeColor: '#0e9c78', intensity: 1.7,
      });
      vfx.stylizedVfx.spawnSlashWave({
        x: actor.x, y: 0.92, z: actor.z, yaw, radius: 1.25, endRadius: 2.85, life: 0.34,
        spinSpeed: -7.5, fullCircle: true,
        coreColor: '#f8fffc', midColor: '#72ffd8', edgeColor: '#12a47e', intensity: 1.75,
      });
      vfx.stylizedVfx.spawnAoeRuneCircle({
        x: actor.x, z: actor.z, startRadius: 0.65, endRadius: 2.55, life: 0.52,
        style: 'nature', coreColor: '#f6fffa', midColor: '#6effcb', edgeColor: '#0c8e68', intensity: 1.65,
      });
      vfx.spawnHitSparks(actor.x, 0.9, actor.z, -fx, -fz, '#90ffd8', 14, 9.5);
    } else {
      projectileFlash(vfx, actor, m, fx, fz, friendly);
    }
    return;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SWORDMASTER / KNIGHT — Solar Flame & Crimson Steel (Vefects Stylized + AOE)
  // ═══════════════════════════════════════════════════════════════════════════
  if (m.includes('spin') || m.includes('whirl') || m.includes('flurry')) {
    // Keep a clear centre. Subsequent contacts each have their own simulation-shaped blade trail.
    for (const side of [1, -1] as const) {
      vfx.stylizedVfx.spawnSlashWave({
        x: actor.x, y: side > 0 ? 0.92 : 0.58, z: actor.z, yaw: yaw + side * 1.5, roll: side * 0.18,
        radius: 1.5, endRadius: side > 0 ? 2.85 : 2.42, life: 0.35, spinSpeed: side * 10, sweepDir: side,
        coreColor: '#fff5db', midColor: side > 0 ? '#ffb838' : '#ff7e28', edgeColor: '#b81c10', intensity: 1.46,
      });
    }
    vfx.stylizedVfx.spawnAoeRuneCircle({
      x: actor.x, z: actor.z, startRadius: 1.5, endRadius: 2.8, life: 0.44,
      style: 'solar', coreColor: '#fffbe0', midColor: '#ffb038', edgeColor: '#cc2a12', intensity: 0.95,
    });
  } else if (m.includes('gap_closer') || m.includes('leap') || m.includes('slam')) {
    // Use the current position after the lunge. Avoid painting a second landing beyond the hero.
    const tx = actor.x + fx * 0.9;
    const tz = actor.z + fz * 0.9;
    vfx.stylizedVfx.spawnAoeRuneCircle({
      x: tx, z: tz, startRadius: 0.85, endRadius: 2.25, life: 0.34,
      style: 'solar', coreColor: '#fffce4', midColor: '#ffb438', edgeColor: '#d42c12', intensity: 1.15,
    });
    vfx.stylizedVfx.spawnSlashWave({
      x: actor.x + fx * 0.9, y: 1.35, z: actor.z + fz * 0.9, yaw, pitch: 0.15, roll: Math.PI * 0.46,
      radius: 1.8, endRadius: 3.1, life: 0.34,
      coreColor: '#ffffff', midColor: '#ffcf50', edgeColor: '#e03214', intensity: 1.9,
    });
    vfx.spawnTexturedVfx('impact_nova', tx, 0.16, tz, {
      startRadius: 0.8, endRadius: 2.3, life: 0.32, yaw, spinSpeed: 2.0, colorHex: '#ffba48', opacity: 0.48,
    });
    vfx.spawnHitSparks(tx, 0.8, tz, fx, fz, '#ffd45a', 20, 11.5);
  } else if (m.includes('judgement') || m.includes('guard_break') || m.includes('bash')) {
    // E: Guard Break / Judgement — Crimson-gold breaker dome + solar rune circle + piercing shock slash
    const tx = actor.x + fx * 1.4;
    const tz = actor.z + fz * 1.4;
    vfx.stylizedVfx.spawnShockwaveDome({
      x: tx, z: tz, startRadius: 0.45, endRadius: 3.0, squashY: 0.68, life: 0.42,
      coreColor: '#ffffff', midColor: '#ff8a34', edgeColor: '#d41818', intensity: 1.85,
    });
    vfx.stylizedVfx.spawnAoeRuneCircle({
      x: tx, z: tz, startRadius: 0.7, endRadius: 3.1, life: 0.65,
      style: 'solar', coreColor: '#fff9dc', midColor: '#ff7c2e', edgeColor: '#c81818', intensity: 1.8,
    });
    vfx.stylizedVfx.spawnSlashWave({
      x: actor.x + fx * 0.55, y: 1.25, z: actor.z + fz * 0.55, yaw, roll: 0.25,
      radius: 1.65, endRadius: 2.95, life: 0.32,
      coreColor: '#ffffff', midColor: '#ffa83a', edgeColor: '#dc2214', intensity: 1.9,
    });
    vfx.spawnHitSparks(tx, 1.1, tz, fx, fz, '#ff9842', 18, 11.5);
  } else if (m.includes('heavy') || m.includes('cleave') || m.includes('light_3') || m.includes('overhead')) {
    if (m === 'light_3') {
      // Keep the final cut distinct from a charged heavy. Leave the target visible under the follow-through.
      vfx.stylizedVfx.spawnSlashWave({
        x: actor.x, y: 1.1, z: actor.z, yaw, pitch: 0.14, roll: 1.02,
        radius: 1.36, endRadius: 2.15, life: 0.22,
        coreColor: '#fff2b4', midColor: '#ffaf35', edgeColor: '#d54620', intensity: 1.24,
      });
      return;
    }
    // RMB / Heavy Cleave — Colossal tilted fiery crescent slash wave + small solar rune shock
    vfx.stylizedVfx.spawnSlashWave({
      x: actor.x + fx * 0.5, y: 1.25, z: actor.z + fz * 0.5, yaw, pitch: 0.12, roll: Math.PI * 0.40,
      radius: 1.9, endRadius: 3.25, life: 0.34,
      coreColor: '#ffffff', midColor: '#ffc844', edgeColor: '#e03014', intensity: 1.95,
    });
    vfx.stylizedVfx.spawnAoeRuneCircle({
      x: actor.x + fx * 1.3, z: actor.z + fz * 1.3, startRadius: 0.5, endRadius: 2.2, life: 0.44,
      style: 'solar', coreColor: '#fffce4', midColor: '#ffb238', edgeColor: '#cc2812', intensity: 1.65,
    });
    vfx.spawnTexturedVfx('slash_flame', actor.x + fx * 0.9, 0.95, actor.z + fz * 0.9, {
      startRadius: 0.75, endRadius: 2.45, life: 0.36, yaw: yaw - 0.85, spinSpeed: 6.2, colorHex: '#ffe078', opacity: 0.90,
    });
    vfx.spawnHitSparks(actor.x + fx * 1.4, 1.15, actor.z + fz * 1.4, fx, fz, '#ffcf54', 14, 10.0);
  } else if (m.includes('dodge') || m.includes('roll') || m.includes('dash') || m.includes('evade')) {
    // Dodge: Golden wind-step slipstream cone + warm sparks
    vfx.stylizedVfx.spawnPiercingCone({
      x: actor.x - fx * 0.3, y: 0.85, z: actor.z - fz * 0.3, dirX: -fx, dirZ: -fz,
      startLen: 0.9, endLen: 2.8, radius: 0.55, speed: 6.0, life: 0.26,
      coreColor: '#fffbe8', midColor: '#ffc458', edgeColor: '#cc5218', intensity: 1.5,
    });
    vfx.spawnHitSparks(actor.x, 0.75, actor.z, -fx, -fz, '#ffd070', 10, 8.0);
  } else {
    // Light 1 / Light 2: Snappy angled Vefects steel-gold anime crescent slash wave!
    const isSecond = m.includes('light_2') || m.includes('backhand') || m.includes('rake');
    vfx.stylizedVfx.spawnSlashWave({
      x: actor.x + fx * 0.35, y: 1.15, z: actor.z + fz * 0.35, yaw,
      roll: isSecond ? -0.34 : 0.30,
      radius: 1.22, endRadius: 1.95, life: 0.17,
      sweepDir: isSecond ? -1 : 1,
      coreColor: '#ffffff', midColor: '#ffd258', edgeColor: '#e04218', intensity: 1.10,
    });
    vfx.spawnHitSparks(actor.x + fx * 1.1, 1.15, actor.z + fz * 1.1, fx, fz, '#ffe082', 4, 5.5);
  }
}
