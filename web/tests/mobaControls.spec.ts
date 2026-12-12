import { afterEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene, Vector3 } from 'three';
import { UnifiedInput } from '../src/sim/input';
import { ActorInterpolator } from '../src/sim/actorInterpolator';
import { MobaGroundMarkers } from '../src/feedback/mobaMarkers';
import { CMD } from '../src/sim/types';
import { getAutoAttackRange, MobaController, type MobaWorldContext } from '../src/sim/mobaControls';
import { buildConsumableBelt, CONSUMABLE_BELT_SIZE } from '../src/sim/consumables';
import { createDefaultSettings, mergeSettings } from '../src/meta/settingsStore';
import type { ActorSnapshot, HeroInventoryInfo, PlayerClassId } from '../src/sim/types';
import { DEFAULT_KIT_BINDS, kitKeycaps } from '../src/ui/hud/kitModel';

function makeActor(overrides: Partial<ActorSnapshot> = {}): ActorSnapshot {
  return {
    id: 1, team: 0, kindId: 0, kind: 'player',
    active: true, hp: 100, maxHp: 100, ko: false,
    x: 0, y: 0, z: 0, faceX: 0, faceZ: -1,
    moveId: 0, moveName: 'idle', moveFrame: 0, moveDuration: 0,
    moveActiveStart: 0, moveActiveEnd: 0, heldMask: 0,
    stamina: 100, mana: 100, reactPhase: 0, reactFrame: 0, wakeState: 0, walkSpeed: 5,
    ...overrides,
  };
}

function makeCtx(
  hero: ActorSnapshot,
  enemies: ActorSnapshot[] = [],
  opts: Partial<MobaWorldContext> = {}
): MobaWorldContext {
  return {
    hero,
    actors: [hero, ...enemies],
    heroTeam: hero.team,
    heroClass: (hero.kind as PlayerClassId) || 'player',
    ...opts,
  };
}

describe('MOBA Point-and-Click Controls (League-style)', () => {
  it('steers toward right-clicked ground point and stops cleanly on arrival', () => {
    const ctrl = new MobaController();
    const hero = makeActor({ x: 0, z: 0 });
    const ctx = makeCtx(hero);

    const pulse = ctrl.issueRightClick(6, 0, ctx);
    expect(pulse.kind).toBe('move');
    expect(ctrl.getOrderKind()).toBe('move');

    const step1 = ctrl.computeSteering(ctx, 0);
    expect(step1.moveX).toBeCloseTo(1, 4);
    expect(step1.moveZ).toBeCloseTo(0, 4);
    expect(step1.autoAttack).toBe(false);

    // Finish the last step instead of stopping a character width short.
    hero.x = 5.8;
    expect(ctrl.computeSteering(ctx, 0).moveX).toBe(1);
    hero.x = 5.95;
    expect(ctrl.computeSteering(ctx, 0)).toMatchObject({ moveX: 0, moveZ: 0 });
    expect(ctrl.getOrderKind()).toBe('none');
  });

  it('supports continuous RMB drag steering and cancels stuck ground walks', () => {
    const ctrl = new MobaController();
    const hero = makeActor({ x: 0, z: 0 });
    const ctx = makeCtx(hero);

    ctrl.issueRightClick(0, -5, ctx);
    ctrl.issueMoveDrag(0, 8);
    expect(ctrl.getDestination()).toEqual({ x: 0, z: 8 });

    // Simulate wall collision (hero position never changes over 35 ticks ~ 0.58s)
    for (let i = 0; i < 35; i++) {
      ctrl.computeSteering(ctx, 0, 1 / 60);
    }
    expect(ctrl.getOrderKind()).toBe('none');
  });

  it('locks onto right-clicked enemy, chases outside melee range, and auto-attacks inside range', () => {
    const ctrl = new MobaController();
    const hero = makeActor({ id: 1, team: 0, kind: 'player', x: 0, z: 0 });
    const foe = makeActor({ id: 2, team: 1, kind: 'remnant_skirmisher', x: 5, z: 0 });
    const ctx = makeCtx(hero, [foe]);

    const pulse = ctrl.issueRightClick(5.2, 0.3, ctx);
    expect(pulse.kind).toBe('attack');
    expect(ctrl.getLockedTargetId()).toBe(2);

    // Distance 5m > Swordmaster melee range (2.70m) -> chase, no attack yet
    const chase = ctrl.computeSteering(ctx, 0);
    expect(chase.moveX).toBeCloseTo(1, 3);
    expect(chase.autoAttack).toBe(false);

    // Move hero into melee reach (distance 2.0m <= 2.70m) -> stop and auto-attack
    hero.x = 3.0;
    expect(ctrl.computeSteering(ctx, 0)).toMatchObject({
      moveX: 0, moveZ: 0, autoAttack: true, lockedTargetId: 2,
    });

    // Enemy dies -> target lock clears cleanly
    foe.ko = true;
    foe.hp = 0;
    const afterKill = ctrl.computeSteering(ctx, 0);
    expect(afterKill.autoAttack).toBe(false);
    expect(ctrl.getLockedTargetId()).toBeNull();
    expect(ctrl.getOrderKind()).toBe('none');
  });

  it('uses ranged auto-attack distance for Ranger/Mage and steps around blocked LOS', () => {
    const ctrl = new MobaController();
    const ranger = makeActor({ id: 1, team: 0, kind: 'z_archer', x: 0, z: 0 });
    const foe = makeActor({ id: 2, team: 1, kind: 'remnant_skirmisher', x: 9, z: 0 });

    expect(getAutoAttackRange('z_archer')).toBeGreaterThanOrEqual(10);
    expect(getAutoAttackRange('wizard')).toBeGreaterThanOrEqual(9);

    // Clear LOS at 9m -> stops and shoots immediately!
    let clear = true;
    const ctx = makeCtx(ranger, [foe], { lineClear: () => clear });
    ctrl.issueRightClick(9, 0, ctx);
    const shot = ctrl.computeSteering(ctx, 0);
    expect(shot.autoAttack).toBe(true);
    expect(shot.moveX).toBe(0);

    // Pillar blocks LOS -> Ranger walks closer instead of firing into wall!
    clear = false;
    const blocked = ctrl.computeSteering(ctx, 0);
    expect(blocked.autoAttack).toBe(false);
    expect(blocked.moveX).toBeCloseTo(1, 3);
  });

  it('Attack-Move (A+LMB or Shift+RMB) marches until an enemy enters range, attacks, then resumes', () => {
    const ctrl = new MobaController();
    const mage = makeActor({ id: 1, team: 0, kind: 'wizard', x: 0, z: 0 });
    const farFoe = makeActor({ id: 3, team: 1, kind: 'remnant_skirmisher', x: 18, z: 0 });
    const ctx = makeCtx(mage, [farFoe]);

    const pulse = ctrl.issueAttackMove(20, 0, ctx);
    expect(pulse.kind).toBe('attack_move');
    expect(ctrl.getOrderKind()).toBe('attack_move');

    // Out of range (18m > 10.45m) -> march east
    const march = ctrl.computeSteering(ctx, 0);
    expect(march.moveX).toBeCloseTo(1, 3);
    expect(march.autoAttack).toBe(false);

    // Enemy steps into 8m range -> stop and auto-attack!
    farFoe.x = 8;
    expect(ctrl.computeSteering(ctx, 0)).toMatchObject({ autoAttack: true, moveX: 0, lockedTargetId: 3 });

    // Enemy killed -> resumes marching toward (20, 0)!
    farFoe.ko = true;
    farFoe.hp = 0;
    const resume = ctrl.computeSteering(ctx, 0);
    expect(resume.autoAttack).toBe(false);
    expect(resume.moveX).toBeCloseTo(1, 3);
  });

  it('LMB targets the enemy under the cursor, else the in-range one nearest it, else attack-moves there', () => {
    const ctrl = new MobaController();
    const ranger = makeActor({ id: 1, team: 0, kind: 'z_archer', x: 0, z: 0 });
    const near = makeActor({ id: 4, team: 1, kind: 'remnant_skirmisher', x: 4, z: 0 });
    const aimed = makeActor({ id: 5, team: 1, kind: 'remnant_skirmisher', x: -7, z: 0 });
    const far = makeActor({ id: 6, team: 1, kind: 'remnant_skirmisher', x: 30, z: 0 });
    const ctx = makeCtx(ranger, [near, aimed, far]);

    // Clicking right on an enemy attacks that one, even out of range (it chases)
    expect(ctrl.issueAttackOnCursor(30, 0, ctx).targetId).toBe(6);
    expect(ctrl.getOrderKind()).toBe('attack_target');

    // Clicking open ground west: of the two in range, the one nearest the cursor, not the one nearest the hero
    const pulse = ctrl.issueAttackOnCursor(-9, 1.5, ctx);
    expect(pulse.kind).toBe('attack');
    expect(pulse.targetId).toBe(5);
    const shot = ctrl.computeSteering(ctx, 0);
    expect(shot.autoAttack).toBe(true);
    expect(shot.lockedTargetId).toBe(5);

    // Nothing in range: march toward the click in attack-move stance
    near.ko = true;
    near.hp = 0;
    aimed.ko = true;
    aimed.hp = 0;
    const march = ctrl.issueAttackOnCursor(0, 12, ctx);
    expect(march.kind).toBe('attack_move');
    expect(ctrl.getOrderKind()).toBe('attack_move');
    expect(ctrl.computeSteering(ctx, 0).moveZ).toBeCloseTo(1, 3);

    // Shift + RMB on ground is the same order
    const shiftRmb = ctrl.issueRightClick(0, -12, ctx, true);
    expect(shiftRmb.kind).toBe('attack_move');
  });

  it('a downed enemy (0 hp, not KO) can be clicked and finished; automatic picks prefer one still standing', () => {
    const ctrl = new MobaController();
    const ranger = makeActor({ id: 1, team: 0, kind: 'z_archer', x: 0, z: 0 });
    const downed = makeActor({ id: 4, team: 1, kind: 'player', x: 3, z: 0 });
    downed.hp = 0;
    const standing = makeActor({ id: 5, team: 1, kind: 'player', x: 8, z: 0 });
    const ctx = makeCtx(ranger, [downed, standing]);

    // LMB right on the downed one: attack it until it is KO'd
    expect(ctrl.issueAttackOnCursor(3, 0, ctx).targetId).toBe(4);
    expect(ctrl.computeSteering(ctx, 0).autoAttack).toBe(true);
    downed.ko = true;
    expect(ctrl.computeSteering(ctx, 0).autoAttack).toBe(false);

    // Automatic picks (A with no cursor, ground clicks) go for the one still standing first
    downed.ko = false;
    expect(ctrl.issueAttackNearest(ctx)?.targetId).toBe(5);
    expect(ctrl.issueAttackOnCursor(2.5, 3, ctx).targetId).toBe(5);
    standing.ko = true;
    expect(ctrl.issueAttackNearest(ctx)?.targetId).toBe(4);
  });

  it('A key (issueAttackNearest) immediately auto-attacks the nearest target, or chases if out of range', () => {
    const ctrl = new MobaController();
    const ranger = makeActor({ id: 1, team: 0, kind: 'z_archer', x: 0, z: 0 });
    const farFoe = makeActor({ id: 3, team: 1, kind: 'remnant_skirmisher', x: 14, z: 0 });
    const nearFoe = makeActor({ id: 4, team: 1, kind: 'remnant_skirmisher', x: 6, z: 0 });
    const ctx = makeCtx(ranger, [farFoe, nearFoe]);

    // Pressing A selects the nearest hostile (id 4 at 6m, inside 11m range) and auto-attacks immediately
    const pulse = ctrl.issueAttackNearest(ctx);
    expect(pulse?.kind).toBe('attack');
    expect(pulse?.targetId).toBe(4);
    expect(ctrl.getLockedTargetId()).toBe(4);

    expect(ctrl.computeSteering(ctx, 0)).toMatchObject({ autoAttack: true, moveX: 0, lockedTargetId: 4 });

    // Nearest enemy dies -> pressing A again locks onto remaining enemy (id 3 at 14m) and chases into range
    nearFoe.ko = true;
    nearFoe.hp = 0;
    const pulse2 = ctrl.issueAttackNearest(ctx);
    expect(pulse2?.targetId).toBe(3);
    const chase = ctrl.computeSteering(ctx, 0);
    expect(chase.autoAttack).toBe(false);
    expect(chase.moveX).toBeCloseTo(1, 3);

    // All enemies dead -> pressing A falls back cleanly to attack_move toward cursor
    farFoe.ko = true;
    farFoe.hp = 0;
    const pulse3 = ctrl.issueAttackNearest(ctx, { x: 12, z: -4 });
    expect(pulse3?.kind).toBe('attack_move');
    expect(ctrl.getOrderKind()).toBe('attack_move');
  });

  it('right-clicking near or on ground is strictly movement and never triggers chest/loot interact', () => {
    const ctrl = new MobaController();
    const hero = makeActor({ x: 0, z: 0 });
    const ctx = makeCtx(hero);

    const pulse = ctrl.issueRightClick(2.0, 0, ctx);
    expect(pulse.kind).toBe('move');
    expect(ctrl.getOrderKind()).toBe('move');

    const walk = ctrl.computeSteering(ctx, 0);
    expect(walk.moveX).toBeCloseTo(1, 3);
    expect(walk.autoAttack).toBe(false);
  });

  it('S cancels active ground movement, quickcasts preserve it', () => {
    const ctrl = new MobaController();
    const hero = makeActor({ x: 0, z: 0 });
    const ctx = makeCtx(hero);

    ctrl.issueRightClick(10, 0, ctx);
    ctrl.stop();
    expect(ctrl.getOrderKind()).toBe('none');

    ctrl.issueRightClick(10, 0, ctx);
    ctrl.onSkillOrDodge();
    expect(ctrl.getDestination()).toEqual({ x: 10, z: 0 });
  });

  it.each([
    ['player', 'grunt', 2.25 + 0.45],
    ['z_archer', 'wretch', 11 + 0.5],
    ['wizard', 'bellwarden', 10 + 0.45 * 1.7],
  ] as const)('acquires at %s range plus %s hurt radius', (kind, foeKind, range) => {
    const ctrl = new MobaController();
    const foe = makeActor({ kind: foeKind, id: 2, team: 1, x: range + 0.001 });
    const ctx = makeCtx(makeActor({ kind }), [foe]);
    ctrl.issueAttackMove(18, 0, ctx);
    expect(ctrl.computeSteering(ctx, 0).lockedTargetId).toBeNull();
    foe.x = range;
    expect(ctrl.computeSteering(ctx, 0).lockedTargetId).toBe(2);
    expect(ctrl.getLockedTargetId()).toBe(2);
  });
});

/** Drive the actual event listeners and perspective projection without starting a renderer. */
function inputHarness(search = '') {
  const win = Object.assign(new EventTarget(), { location: { search } });
  vi.stubGlobal('window', win);
  const rect = { left: 23, top: 17, width: 960, height: 540 };
  const canvas = Object.assign(new EventTarget(), {
    style: { cursor: '' }, getBoundingClientRect: () => rect,
  });
  const input = new UnifiedInput(canvas as unknown as HTMLCanvasElement);
  const camera = new PerspectiveCamera(55, rect.width / rect.height, 0.1, 100);
  camera.position.set(0, 12, 14);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const hero = makeActor();
  const foe = makeActor({ id: 0, team: 1, kind: 'grunt', x: 5 });
  const ctx = makeCtx(hero, [foe]);
  const tick = () => input.sample(camera, hero.x, hero.z, ctx);
  const key = (code: string, down = true) =>
    win.dispatchEvent(Object.assign(new Event(down ? 'keydown' : 'keyup'), { code }));
  function pointer(x: number, z: number, y = 0, button?: number, shiftKey = false) {
    const p = new Vector3(x, y, z).project(camera);
    canvas.dispatchEvent(Object.assign(new Event(button == null ? 'pointermove' : 'pointerdown'), {
      clientX: rect.left + (p.x + 1) * rect.width / 2,
      clientY: rect.top + (1 - p.y) * rect.height / 2,
      pointerType: 'mouse', button, shiftKey,
    }));
  }
  const up = (button: number) =>
    win.dispatchEvent(Object.assign(new Event('pointerup'), { button, pointerType: 'mouse' }));
  input.setEnabled(true);
  return { input, ctrl: input.getMobaController(), camera, ctx, foe, hero, tick, key, pointer, up };
}

describe('Sampled user input', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('targets the projected torso at range, requests chase and releases on lost visibility', () => {
    const { tick, pointer, ctrl, ctx, foe } = inputHarness();
    expect(tick().targetId).toBe(-1);
    pointer(foe.x, foe.z, 1.6, 2);
    const frame = tick();
    expect(frame).toMatchObject({ targetId: 0, cmdMask: 1 << CMD.LIGHT, moveX: 0, moveZ: 0 });
    expect(frame.aimX).toBeUndefined();
    expect(ctrl.getHoveredHostileId()).toBe(0);
    expect(tick().cmdMask).toBe(1 << CMD.LIGHT);
    ctx.isVisible = () => false;
    expect(tick()).toMatchObject({ targetId: -1, cmdMask: 0 });
    expect(ctrl.getHoveredHostileId()).toBeNull();
    expect(ctrl.getLockedTargetId()).toBeNull();
    expect(ctrl.getLastPulse()).toBeNull();
    pointer(foe.x, foe.z, 0, 2);
    expect(tick().targetId).toBe(-1);
    expect(ctrl.getOrderKind()).toBe('move');
  });

  it('walks beside a hostile, normalizes steering and cancels pending or held RMB with S', () => {
    const { tick, pointer, key, ctrl, input } = inputHarness();
    pointer(5.8, 0, 0, 2);
    expect(tick()).toMatchObject({ targetId: -1, cmdMask: 0, aimX: expect.closeTo(5.8) });
    pointer(3, -4);
    expect(tick()).toMatchObject({
      aimX: expect.closeTo(3), aimZ: expect.closeTo(-4),
      moveX: expect.closeTo(0.6), moveZ: expect.closeTo(-0.8),
    });
    key('KeyS');
    expect(tick()).toMatchObject({ moveX: 0, moveZ: 0, targetId: -1, cmdMask: 0 });
    key('KeyS', false);
    pointer(5, 0, 0, 2);
    key('KeyA');
    key('KeyS');
    pointer(7, 1);
    expect(tick().aimX).toBeUndefined();
    expect(ctrl.getOrderKind()).toBe('none');
    input.setEnabled(false);
    expect(tick().targetId).toBe(-1);
  });

  it('only continues a held ground drag, never a cancelled attack', () => {
    const { tick, pointer, foe } = inputHarness();
    pointer(0.1, 0, 0, 2);
    expect(tick().moveX).toBe(0);
    pointer(6, 0);
    expect(tick().aimX).toBeCloseTo(6);
    pointer(5, 0, 0, 2);
    expect(tick().targetId).toBe(0);
    foe.ko = true;
    pointer(-6, 2);
    expect(tick().targetId).toBe(-1);
    expect(tick().aimX).toBeUndefined();
  });

  it('plain LMB captures the clicked body and keeps a downed raider targeted until KO', () => {
    const { tick, pointer, up, key, foe, input, ctrl } = inputHarness();
    foe.kind = 'player';
    pointer(foe.x, foe.z, 1.6, 0);
    up(0);
    pointer(2, -3);
    key('KeyE');
    expect(tick()).toMatchObject({ targetId: -1, cmdMask: 1 << CMD.SKILL_E, aimX: expect.closeTo(2) });
    expect(tick()).toMatchObject({ targetId: 0, cmdMask: 1 << CMD.LIGHT });
    foe.hp = 0;
    expect(tick().targetId).toBe(0);
    foe.ko = true;
    expect(tick()).toMatchObject({ targetId: -1, cmdMask: 0 });
    expect(ctrl.getOrderKind()).toBe('none');
    input.queueCmd(CMD.LIGHT);
    expect(tick().cmdMask).toBe(0);
  });

  it('keeps ground movement available while downed but drops the attack lock', () => {
    const { tick, hero, pointer, up } = inputHarness();
    pointer(5, 0, 0, 2);
    expect(tick().targetId).toBe(0);
    hero.hp = 0;
    expect(tick()).toMatchObject({ targetId: -1, cmdMask: 0 });
    pointer(-3, 0, 0, 2);
    up(2);
    for (let i = 0; i < 35; i++) {
      hero.x -= 0.0075;
      tick();
    }
    expect(tick()).toMatchObject({ moveX: -1, targetId: -1, aimX: expect.closeTo(-3) });
  });

  it('A without a cursor skips hidden, allied and inactive actors and prefers standing enemies', () => {
    const { tick, key, ctx, hero, foe } = inputHarness();
    ctx.actors = [
      hero, foe, makeActor({ id: 2, team: 1, x: 1 }), makeActor({ id: 3, x: 2 }),
      makeActor({ id: 4, team: 1, x: 1, active: false }), makeActor({ id: 5, team: 1, hp: 0 }),
    ];
    ctx.isVisible = (a) => a.id !== 2;
    key('KeyA');
    expect(tick()).toMatchObject({ targetId: 0, cmdMask: 1 << CMD.LIGHT });
    key('KeyS');
    expect(tick()).toMatchObject({ targetId: -1, cmdMask: 0 });
  });

  it.each(['A', 'Shift+RMB'])('%s marches, engages nearby visible foes, and resumes', (binding) => {
    const { tick, pointer, key, ctrl, ctx, foe } = inputHarness();
    pointer(5, 0, 0, binding === 'A' ? undefined : 2, true);
    if (binding === 'A') key('KeyA');
    pointer(-4, -2);
    expect(tick()).toMatchObject({ targetId: -1, aimX: expect.closeTo(5), moveX: 1 });
    expect(ctrl.getOrderKind()).toBe('attack_move');
    foe.x = 2;
    ctx.isVisible = () => false;
    expect(tick().cmdMask).toBe(0);
    ctx.isVisible = () => true;
    const engage = tick();
    expect(engage).toMatchObject({ targetId: 0, cmdMask: 1 << CMD.LIGHT });
    expect(engage.aimX).toBeUndefined();
    expect(ctrl.getLockedTargetId()).toBe(0);
    foe.hp = 0;
    foe.ko = true;
    expect(tick()).toMatchObject({ targetId: -1, aimX: expect.closeTo(5), cmdMask: 0 });
    expect(ctrl.getLockedTargetId()).toBeNull();
  });

  it('A favors visible enemies near the press, holds a valid lock, then falls back to nearest', () => {
    const { tick, key, pointer, ctx, hero, foe } = inputHarness();
    const close = makeActor({ id: 2, team: 1, x: -1 });
    ctx.actors = [hero, close, foe];
    ctx.heroClass = 'wizard';
    pointer(5.8, 0);
    key('KeyA');
    pointer(-1, 0);
    expect(tick().targetId).toBe(0);
    foe.x = 9;
    expect(tick().targetId).toBe(0);
    ctx.isVisible = a => a.id !== 0;
    expect(tick().targetId).toBe(2);
    ctx.isVisible = () => true;
    pointer(16, 0, 0, 2, true);
    expect(tick().targetId).toBe(2);
  });

  const casts = [
    ['KeyQ', (1 << CMD.SKILL_Q) | (1 << CMD.SKILL_RELEASE)],
    ['KeyW', (1 << CMD.HEAVY) | (1 << CMD.HEAVY_RELEASE)],
    ['KeyE', (1 << CMD.SKILL_E) | (1 << CMD.SKILL_RELEASE)],
    ['KeyR', (1 << CMD.SKILL_R) | (1 << CMD.SKILL_RELEASE)],
    ['Space', 1 << CMD.DODGE_FORWARD],
  ] as const;

  it('does not let an overlapping E tap release a held Q or fold its release into E', () => {
    const { tick, key } = inputHarness();
    key('KeyQ');
    key('KeyE');
    key('KeyE', false);
    key('KeyQ', false);
    expect(tick().cmdMask).toBe(1 << CMD.SKILL_Q);
    expect(tick().cmdMask).toBe(1 << CMD.SKILL_E);
    expect(tick().cmdMask).toBe(1 << CMD.SKILL_RELEASE);
    expect(tick().cmdMask).toBe(0);
  });

  it('drains a pre-sample burst one aim per tick, including repeat taps during chase', () => {
    const { camera, tick, pointer, key } = inputHarness();
    pointer(5, 0, 0, 2);
    const burst = [...casts, casts[0]];
    burst.forEach(([code], i) => { pointer(i, -2); key(code); key(code, false); });
    burst.forEach(([, cmdMask], i) => {
      expect(tick()).toMatchObject({
        cmdMask, targetId: -1, moveX: 0, moveZ: 0, aimX: expect.closeTo(i), aimZ: expect.closeTo(-2),
      });
      camera.position.x++;
      camera.updateMatrixWorld();
    });
    expect(tick()).toMatchObject({ targetId: 0, cmdMask: 1 << CMD.LIGHT });
  });

  it.each([['KeyW', CMD.HEAVY, CMD.HEAVY_RELEASE], ['KeyQ', CMD.SKILL_Q, CMD.SKILL_RELEASE]] as const)(
    '%s releases before a re-press and S clears stale actions and drag', (code, down, up) => {
      const { tick, pointer, key } = inputHarness();
      pointer(2, 0, 0, 2);
      key(code);
      expect(tick().cmdMask).toBe(1 << down);
      key(code, false);
      pointer(-4, 0);
      key(code);
      expect(tick().cmdMask).toBe(1 << up);
      expect(tick()).toMatchObject({ cmdMask: 1 << down, aimX: expect.closeTo(-4) });
      key('KeyE');
      key(code, false);
      key('KeyS');
      expect(tick()).toMatchObject({ cmdMask: 1 << up, moveX: 0, moveZ: 0 });
      expect(tick()).toMatchObject({ cmdMask: 0, moveX: 0, moveZ: 0 });
    });

  it.each(casts)('%s snapshots world aim before cursor/camera motion and resumes the lock', (code, mask) => {
    const { camera, tick, pointer, up, key } = inputHarness();
    pointer(5, 0, 0, 2);
    up(2);
    expect(tick().targetId).toBe(0);
    pointer(-3, -4);
    key(code);
    pointer(7, 3);
    camera.position.x += 2;
    camera.updateMatrixWorld();
    key(code, false);
    expect(tick()).toMatchObject({
      cmdMask: mask, targetId: -1, moveX: 0, moveZ: 0,
      aimX: expect.closeTo(-3), aimZ: expect.closeTo(-4), aimYaw: expect.closeTo(Math.atan2(3, 4)),
    });
    expect(tick()).toMatchObject({ targetId: 0, cmdMask: 1 << CMD.LIGHT });
    pointer(-6, 1, 0, 2);
    expect(tick()).toMatchObject({ targetId: -1, cmdMask: 0, aimX: expect.closeTo(-6) });
  });

  it('keeps a ground order across a quickcast without walking to the cast point', () => {
    const { tick, pointer, input, ctx, key } = inputHarness();
    pointer(-6, 0, 0, 2);
    expect(tick().moveX).toBe(-1);
    input.triggerMobaRightClickWorld(4, 2, ctx);
    pointer(-2, -3);
    key('KeyQ');
    pointer(3, 3);
    expect(tick()).toMatchObject({
      aimX: expect.closeTo(-2), aimZ: expect.closeTo(-3),
      moveX: expect.closeTo(2 / Math.sqrt(5)), moveZ: expect.closeTo(1 / Math.sqrt(5)),
    });
    expect(tick()).toMatchObject({ aimX: 4, aimZ: 2, targetId: -1 });
    input.triggerMobaRightClickWorld(0.1, 0, ctx);
    key('KeyE');
    expect(tick()).toMatchObject({ aimX: expect.closeTo(3), moveX: 0, moveZ: 0 });
  });

  it.each([false, true])('WASD rejects ground attacks and preserves fast LMB taps (casting: %s)', (cast) => {
    const { tick, pointer, up, key, ctx } = inputHarness('?controls=wasd');
    key('KeyW');
    pointer(4, 0, 0, 0);
    const walk = tick();
    expect(walk).toMatchObject({ moveZ: -1, cmdMask: 0, targetId: -1 });
    expect(walk).not.toHaveProperty('aimX');
    pointer(5, 0, 1);
    expect(tick()).toMatchObject({ targetId: 0, cmdMask: 1 << CMD.LIGHT });
    up(0);
    expect(tick().cmdMask).toBe(0);
    pointer(5, 0, 1, 0);
    up(0);
    pointer(1, 3);
    if (cast) {
      key('KeyE');
      expect(tick()).toMatchObject({ targetId: -1, cmdMask: 1 << CMD.SKILL_E });
    }
    expect(tick().targetId).toBe(0);
    ctx.isVisible = () => false;
    pointer(5, 0, 1, 0);
    expect(tick().targetId).toBe(-1);
    pointer(1, 4, 0, 2);
    up(2);
    expect(tick()).toMatchObject({
      aimZ: expect.closeTo(4), cmdMask: (1 << CMD.HEAVY) | (1 << CMD.HEAVY_RELEASE), targetId: -1,
    });
  });

  it('touch attack only acquires nearby visible hostiles; only casts provide points', () => {
    const { tick, ctx, input, foe } = inputHarness('?touch=1');
    input.setTouchMove(-1, 0);
    input.setTouchAim(0, -1, true);
    input.setTouchAttack(true);
    expect(tick()).toMatchObject({ targetId: -1, cmdMask: 0, moveX: -1 });
    foe.x = 2;
    const attack = tick();
    expect(attack).toMatchObject({ targetId: 0, cmdMask: 1 << CMD.LIGHT });
    expect(attack).not.toHaveProperty('aimZ');
    input.queueCmd(CMD.SKILL_E);
    expect(tick()).toMatchObject({ targetId: -1, cmdMask: 1 << CMD.SKILL_E, aimZ: -10 });
    ctx.isVisible = () => false;
    expect(tick().targetId).toBe(-1);
    input.setTouchAttack(false);
    ctx.isVisible = () => true;
    expect(tick().cmdMask).toBe(0);
  });

  it('holding W while weaving keeps the original target until the basic releases', () => {
    const { tick, pointer, up, key, hero } = inputHarness();
    pointer(5, 0, 1, 2);
    up(2);
    expect(tick().targetId).toBe(0);
    hero.basicWindupLeft = 4;
    key('KeyW');
    expect(tick().cmdMask).toBe(1 << CMD.HEAVY);
    expect(tick().targetId).toBe(0);
    hero.basicWindupLeft = 0;
    expect(tick().targetId).toBe(-1);
    key('KeyW', false);
    expect(tick().targetId).toBe(0);
  });

  it('refreshes the attack arc on reused display snapshots even between position samples', () => {
    const pool = new ActorInterpolator();
    const hero = makeActor({ basicRecovery: 0, basicWindupLeft: 0, basicInterval: 60 });
    const slot = pool.interpolate([hero], 1)[0];
    pool.capture([hero]);
    hero.x = 1;
    hero.basicRecovery = 49;
    hero.basicWindupLeft = 3;
    expect(pool.interpolate([hero], 0.5)[0]).toBe(slot);
    expect(slot).toMatchObject({ x: 0.5, basicRecovery: 49, basicWindupLeft: 3 });
    hero.basicWindupLeft = 0;
    expect(pool.interpolate([hero], 0)[0].basicWindupLeft).toBe(0);
  });

  it('keeps hover and lock rings on downed enemies until KO even with a stale target ID', () => {
    const scene = new Scene();
    const markers = new MobaGroundMarkers(scene);
    const hero = makeActor({ id: 1 });
    const enemy = makeActor({ id: 2, team: 1, hp: 0, ko: false });
    const visible = (lockedTargetId: number | null) => {
      markers.update({
        enabled: true, dtSec: 1 / 60, timeSec: 1, hero, heroClass: 'player', actors: [hero, enemy],
        lockedTargetId, hoveredHostileId: enemy.id, lastPulse: null, attackMoveArmed: false,
      });
      return scene.getObjectByName('moba-ground-markers')!.children.filter(item => item.visible);
    };
    expect(visible(null)).toHaveLength(1);
    expect(visible(enemy.id)).toHaveLength(1);
    enemy.ko = true;
    expect(visible(null)).toHaveLength(0);
    expect(visible(enemy.id)).toHaveLength(0);
    markers.dispose();
  });

  it('cancels the marker pulse and reticle as soon as a lock is lost', () => {
    const { tick, pointer, ctx, ctrl, hero } = inputHarness();
    const scene = new Scene();
    const markers = new MobaGroundMarkers(scene);
    const render = () => markers.update({
      enabled: true, dtSec: 1 / 60, timeSec: 1, hero, heroClass: 'player', actors: ctx.actors,
      lockedTargetId: ctrl.getLockedTargetId(), hoveredHostileId: ctrl.getHoveredHostileId(),
      lastPulse: ctrl.getLastPulse(), attackMoveArmed: false,
    });
    pointer(5, 0, 1, 2);
    tick();
    render();
    const root = scene.getObjectByName('moba-ground-markers')!;
    expect(root.children.filter((item) => item.visible)).toHaveLength(2);
    ctx.isVisible = () => false;
    tick();
    render();
    expect(root.children.every((item) => !item.visible)).toBe(true);
    // The attack timer is independent of the lock and ends on the sim tick.
    hero.basicInterval = 60;
    hero.basicRecovery = 45;
    render();
    expect(root.children.filter(item => item.visible)).toHaveLength(1);
    hero.basicRecovery = 0;
    render();
    expect(root.children.every(item => !item.visible)).toBe(true);
    markers.dispose();
    expect(scene.children).toHaveLength(0);
  });
});

describe('Consumables Belt (1–4 Hotkeys) & Settings Persistence', () => {
  it('builds a 4-slot belt 1:1 from the worn utility_1..4 slots, ignoring the bag', () => {
    const slotItem = (name: string, displayName: string, kind: string, count: number, slot: number) => ({
      slot,
      itemId: 10 + slot,
      name,
      displayName,
      kind,
      wornSlot: 'utility',
      tier: 1,
      value: 15,
      count,
      revealed: true,
    });
    const inv: HeroInventoryInfo = {
      worn: {},
      wornItems: {
        utility_1: slotItem('healing_potion', 'Healing Potion', 'potion', 3, 0),
        utility_2: slotItem('mana_elixir', 'Mana Elixir', 'consumable', 2, 1),
      },
      bag: [slotItem('healing_potion', 'Healing Potion', 'potion', 9, 0)],
      bagSlots: 12,
      potions: 3,
      damagePermille: 1000,
      armourPermille: 1000,
      haulValue: 75,
      safeSlot: 0,
    };

    const belt = buildConsumableBelt(inv);
    expect(belt).toHaveLength(CONSUMABLE_BELT_SIZE);
    expect(belt[0].hotkey).toBe('1');
    expect(belt[0].kind).toBe('tonic');
    expect(belt[0].count).toBe(3);
    expect(belt[1].hotkey).toBe('2');
    expect(belt[1].itemName).toBe('mana_elixir');
    expect(belt[1].count).toBe(2);
    expect(belt[2].kind).toBe('empty');
    expect(belt[3].hotkey).toBe('4');
  });

  it('defaults to MOBA control scheme and persists WASD toggle cleanly', () => {
    const defaults = createDefaultSettings();
    expect(defaults.controlScheme).toBe('moba');
    expect(defaults.keybinds.skillW).toBe('KeyW');
    expect(defaults.keybinds.attackMove).toBe('KeyA');
    expect(defaults.keybinds.stopMove).toBe('KeyS');

    const toggled = mergeSettings(defaults, { controlScheme: 'wasd' });
    expect(toggled.controlScheme).toBe('wasd');
    const back = mergeSettings(toggled, { controlScheme: 'moba' });
    expect(back.controlScheme).toBe('moba');
  });
});

describe('#64 / SPEC-0013 AC-2: the Q, E and R keycaps show the key of each scheme', () => {
  it('shows the MOBA keycaps A/LMB, W, Space, Q, E, R with the default binds', () => {
    expect(kitKeycaps('moba', DEFAULT_KIT_BINDS)).toEqual({
      light: 'A/LMB', heavy: 'W', mobility: 'Space', q: 'Q', e: 'E', r: 'R',
    });
  });

  it('shows the WASD keycaps LMB, RMB, Shift, Q, E, R with the default binds', () => {
    expect(kitKeycaps('wasd', DEFAULT_KIT_BINDS)).toEqual({
      light: 'LMB', heavy: 'RMB', mobility: 'Shift', q: 'Q', e: 'E', r: 'R',
    });
  });

  it('follows a rebound Q, E or R in each scheme', () => {
    const rebound = { ...DEFAULT_KIT_BINDS, skillQ: 'KeyF', skillE: 'KeyG', skillR: 'KeyT' };
    expect(kitKeycaps('moba', rebound)).toMatchObject({ q: 'F', e: 'G', r: 'T' });
    expect(kitKeycaps('wasd', rebound)).toMatchObject({ q: 'F', e: 'G', r: 'T' });
  });
});
