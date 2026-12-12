// @vitest-environment happy-dom
import { PerspectiveCamera } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { UnifiedInput } from '../src/sim/input';
import { KitBar } from '../src/ui/hud/kitBar';
import { buildTouchControls } from '../src/ui/hud/touch';
import {
  getAutoAttackRange,
  MobaController,
  type MobaWorldContext,
} from '../src/sim/mobaControls';
import { buildConsumableBelt, CONSUMABLE_BELT_SIZE } from '../src/sim/consumables';
import { createDefaultSettings, mergeSettings } from '../src/meta/settingsStore';
import { CMD, type ActorSnapshot, type HeroInventoryInfo, type PlayerClassId } from '../src/sim/types';

function makeActor(overrides: Partial<ActorSnapshot> = {}): ActorSnapshot {
  return {
    id: 1,
    team: 0,
    kindId: 0,
    kind: 'player',
    active: true,
    hp: 100,
    maxHp: 100,
    ko: false,
    x: 0,
    y: 0,
    z: 0,
    faceX: 0,
    faceZ: -1,
    moveId: 0,
    moveName: 'idle',
    moveFrame: 0,
    moveDuration: 0,
    moveActiveStart: 0,
    moveActiveEnd: 0,
    heldMask: 0,
    stamina: 100,
    mana: 100,
    reactPhase: 0,
    reactFrame: 0,
    wakeState: 0,
    walkSpeed: 5,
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

describe('SPEC-0021 AC-62/63 attack commands at the simulation boundary', () => {
  let input: UnifiedInput;
  const held = 1 << CMD.LIGHT_HOLD;
  const press = (1 << CMD.LIGHT) | held;
  const release = 1 << CMD.LIGHT_RELEASE;
  const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code }));

  function controls(mode: 'moba' | 'wasd' | 'touch') {
    const canvas = document.createElement('canvas');
    window.history.replaceState(null, '', mode === 'touch' ? '/?touch=1' : '/');
    input = new UnifiedInput(canvas);
    input.setControlScheme(mode === 'wasd' ? 'wasd' : 'moba');
    input.setEnabled(true);
    const foe = makeActor({ id: 2, team: 1, kind: 'remnant_skirmisher', x: 1 });
    const ctx = makeCtx(makeActor(), [foe]);
    const camera = new PerspectiveCamera();
    const sample = () => input.sample(camera, 0, 0, ctx);
    const target = () => input.triggerMobaRightClickWorld(foe.x, foe.z, ctx);
    return { canvas, foe, sample, target };
  }

  afterEach(() => {
    input?.setEnabled(false);
    window.history.replaceState(null, '', '/');
  });

  it.each(['pointerup', 'pointercancel', 'lostpointercapture'])('AC-65 releases a captured skill once on %s', end => {
    const { sample } = controls('touch');
    const q = new KitBar(input).plateEl('q');
    const send = (type: string, pointerId: number) =>
      q.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId, button: 0 }));
    send('pointerdown', 7);
    expect(sample().cmdMask).toBe(1 << CMD.SKILL_Q);
    send(end, 9);
    expect(sample().cmdMask).toBe(0);
    send(end, 7);
    expect(sample().cmdMask).toBe(1 << CMD.SKILL_RELEASE);
    send('pointerup', 7);
    expect(sample().cmdMask).toBe(0);
  });

  it('AC-65 treats a desktop plate click as a tap', () => {
    const { sample } = controls('wasd');
    new KitBar(input).plateEl('q').click();
    expect(sample().cmdMask).toBe((1 << CMD.SKILL_Q) | (1 << CMD.SKILL_RELEASE));
    expect(sample().cmdMask).toBe(0);
  });

  it('sends one press per attack, then releases on Stop, loss of target or control change', () => {
    const { foe, sample, target } = controls('moba');
    target();
    expect(sample().cmdMask).toBe(press);
    for (let i = 0; i < 45; i++) expect(sample().cmdMask).toBe(held);
    key('KeyA');
    key('KeyS');
    expect(sample().cmdMask).toBe(release);
    expect(sample().cmdMask).toBe(0);
    target();
    expect(sample().cmdMask).toBe(press);
    foe.ko = true;
    expect(sample().cmdMask).toBe(release);
    foe.ko = false;
    target();
    expect(sample().cmdMask).toBe(press);
    input.setControlScheme('wasd');
    expect(sample().cmdMask).toBe(release);
    expect(sample().cmdMask).toBe(0);
  });

  it.each(['online', 'offline', 'blur'])('delivers each pending release once after %s interruption', mode => {
    const { sample, target } = controls('moba');
    target();
    key('KeyW');
    key('KeyQ');
    expect(sample().cmdMask).toBe(press | (1 << CMD.HEAVY) | (1 << CMD.SKILL_Q));
    if (mode === 'blur') window.dispatchEvent(new Event('blur'));
    else input.setEnabled(false);
    if (mode === 'offline') input.setEnabled(true);
    const first = mode === 'online' ? input.neutralFrame() : sample();
    expect(first.cmdMask).toBe(release | (1 << CMD.HEAVY_RELEASE) | (1 << CMD.SKILL_RELEASE));
    expect(sample().cmdMask).toBe(0);
    input.setEnabled(true);
    expect(sample().cmdMask).toBe(0);
  });

  it('releases Light independently while the right mouse button stays down', () => {
    const { canvas, sample } = controls('wasd');
    canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', button: 0 }));
    canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
    expect(sample().cmdMask).toBe(press);
    canvas.dispatchEvent(new MouseEvent('mousedown', { button: 2 }));
    expect(sample().cmdMask).toBe(held | (1 << CMD.HEAVY));
    window.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
    expect(sample().cmdMask).toBe(release);
    window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'mouse', button: 2 }));
    expect(sample().cmdMask).toBe(1 << CMD.HEAVY_RELEASE);
    expect(sample().cmdMask).toBe(0);
  });

  it.each(['pointercancel', 'lostpointercapture', 'blur'])('keeps centred aim and releases both sticks on %s', type => {
    const { sample } = controls('touch');
    const kit = new KitBar(input);
    const move = buildTouchControls(input, kit).querySelector<HTMLElement>('.stick-left')!;
    const light = kit.plateEl('light');
    const send = (pad: HTMLElement, event: string, pointerId: number, clientX = 0) =>
      pad.dispatchEvent(new PointerEvent(event, { pointerId, pointerType: 'touch', button: 0, clientX }));
    send(move, 'pointerdown', 1, 36);
    const east = sample();
    expect(east.aimYaw).toBeCloseTo(-Math.PI / 2);
    send(light, 'pointerdown', 2);
    expect(sample()).toMatchObject({ aimYaw: east.aimYaw, cmdMask: press });
    send(light, 'pointerdown', 3, -36);
    send(light, 'pointerup', 3);
    expect(sample()).toMatchObject({ aimYaw: east.aimYaw, cmdMask: held });
    if (type === 'blur') window.dispatchEvent(new Event(type));
    else {
      send(move, type, 1);
      send(light, type, 2);
    }
    expect(sample()).toMatchObject({ moveX: 0, moveZ: 0, cmdMask: release });
    expect(sample().cmdMask).toBe(0);
    expect(light.classList.contains('is-drag')).toBe(false);
  });
});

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

    // Hero arrives within 0.35m threshold
    hero.x = 5.8;
    const arrived = ctrl.computeSteering(ctx, 0);
    expect(arrived.moveX).toBe(0);
    expect(arrived.moveZ).toBe(0);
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

    // Distance 5m > Swordmaster melee range (~2.63m) -> chase, no attack yet
    const chase = ctrl.computeSteering(ctx, 0);
    expect(chase.moveX).toBeCloseTo(1, 3);
    expect(chase.autoAttack).toBe(false);

    // Move hero into melee reach (distance 2.0m <= 2.63m) -> stop and auto-attack
    hero.x = 3.0;
    const strike = ctrl.computeSteering(ctx, 0);
    expect(strike.moveX).toBe(0);
    expect(strike.moveZ).toBe(0);
    expect(strike.autoAttack).toBe(true);
    expect(strike.lockedTargetId).toBe(2);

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

    // Out of range (18m > ~10.28m) -> march east
    const march = ctrl.computeSteering(ctx, 0);
    expect(march.moveX).toBeCloseTo(1, 3);
    expect(march.autoAttack).toBe(false);

    // Enemy steps into 8m range -> stop and auto-attack!
    farFoe.x = 8;
    const engage = ctrl.computeSteering(ctx, 0);
    expect(engage.autoAttack).toBe(true);
    expect(engage.moveX).toBe(0);
    expect(engage.lockedTargetId).toBe(3);

    // Enemy killed -> resumes marching toward (20, 0)!
    farFoe.ko = true;
    farFoe.hp = 0;
    const resume = ctrl.computeSteering(ctx, 0);
    expect(resume.autoAttack).toBe(false);
    expect(resume.moveX).toBeCloseTo(1, 3);
  });

  it('LMB / A attack on the cursor: the enemy under it, else the in-range one nearest it, else attack-move there', () => {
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

    const shot = ctrl.computeSteering(ctx, 0);
    expect(shot.autoAttack).toBe(true);
    expect(shot.moveX).toBe(0);
    expect(shot.lockedTargetId).toBe(4);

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

  it('S stop() and skill cast cancel active ground movement cleanly', () => {
    const ctrl = new MobaController();
    const hero = makeActor({ x: 0, z: 0 });
    const ctx = makeCtx(hero);

    ctrl.issueRightClick(10, 0, ctx);
    ctrl.stop();
    expect(ctrl.getOrderKind()).toBe('none');

    ctrl.issueRightClick(10, 0, ctx);
    ctrl.onSkillOrDodge();
    expect(ctrl.getOrderKind()).toBe('none');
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
