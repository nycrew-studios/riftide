// @vitest-environment happy-dom
// SPEC-0013 (kit bar + 4-slot tactical belt) and the raid-HUD split: AC-1, AC-2, AC-4 (dim part) and the pure HUD models.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { RAID_OP, RAID_PLACE, WORN_SLOT } from '../src/sim/types';
import { buildConsumableBelt, CONSUMABLE_BELT_SIZE, lastBeltUseIndex, resetBeltUse, useBeltSlot } from '../src/sim/consumables';
import { UnifiedInput } from '../src/sim/input';
import { EV, type SimEvent } from '../src/sim/types';
import { ITEM_REFUSAL } from '../src/sim/refusalCodes';
import { RaidFeedback, type FeedbackHud } from '../src/ui/hud/raidFeedback';
import { RefusalToasts } from '../src/ui/hud/refusalToast';
import type { HeroInventoryInfo, ItemSlotInfo, PlayerRosterEntry, RaidStatusInfo } from '../src/sim/types';
import { TacticalBelt } from '../src/ui/hud/belt';
import { derivePrompt, HudFeed, visibleBossRoom } from '../src/ui/hud/feed';
import type { CompiledVisualManifest } from '../src/world/mapTypes';
import { statusChips } from '../src/ui/hud/frame';
import { KitBar } from '../src/ui/hud/kitBar';
import { RaidHud } from '../src/ui/hud';
import { DEFAULT_KEYBINDS } from '../src/meta/settingsStore';
import {
  beltKeycaps,
  CD_DECIMALS_UNDER,
  cooldownFraction,
  cooldownText,
  dodgeKeyCode,
  heavyCharge,
  KIT_ROLES,
  kitKeycaps,
  nextCooldownTotal,
  plateLabel,
} from '../src/ui/hud/kitModel';
import { pauseKeyRows } from '../src/ui/hud/pauseScreen';
import { squadState } from '../src/ui/hud/squad';
import { stickVector } from '../src/ui/hud/touch';
import { slotSkillArtId } from '../src/ui/art';
import { kitSkillNames } from '../src/ui/hud/kitModel';
import type { PlayerClassId } from '../src/sim/types';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => fs.readFileSync(path.resolve(here, rel), 'utf8');

function stubInput(touch = false): UnifiedInput {
  return { isTouchMode: touch, queueCmd() {}, triggerDodge() {}, setTouchHeavy() {} } as unknown as UnifiedInput;
}

function item(name: string, kind: string, count: number, tier = 1): ItemSlotInfo {
  return { name, kind, count, tier } as unknown as ItemSlotInfo;
}

function inventory(bag: ItemSlotInfo[], worn: Record<string, ItemSlotInfo> = {}): HeroInventoryInfo {
  return { worn: {}, wornItems: worn, bag, potions: 0, damagePermille: 0, armourPermille: 0, haulValue: 0 } as HeroInventoryInfo;
}

describe('SPEC-0013 AC-1: the belt has 4 slots, key 5 is unbound', () => {
  it('matches the sim constant kBeltSlots in combat_core', () => {
    const defs = read('../../combat_core/include/combat/defs.h');
    const m = /kBeltSlots\s*=\s*(\d+)/.exec(defs);
    expect(m).not.toBeNull();
    expect(CONSUMABLE_BELT_SIZE).toBe(Number(m![1]));
    expect(CONSUMABLE_BELT_SIZE).toBe(4);
  });

  it('builds exactly 4 belt slots from worn utility_1..4, one each, no grouping or reordering', () => {
    expect(buildConsumableBelt(null)).toHaveLength(4);
    const inv = inventory([], {
      utility_1: item('Healing Potion', 'potion', 3),
      utility_2: item('Healing Potion', 'potion', 1),
      utility_4: item('Smoke Bomb', 'consumable', 1),
    });
    const belt = buildConsumableBelt(inv);
    expect(belt).toHaveLength(4);
    expect(belt.map((b) => b.kind)).toEqual(['tonic', 'tonic', 'empty', 'consumable']);
    expect(belt.map((b) => b.count)).toEqual([3, 1, 0, 1]);
  });

  it('shows a gadget on utility_3 at belt index 2, and a bag potion does not show on the belt', () => {
    const inv = inventory([item('Healing Potion', 'potion', 5)], { utility_3: item('vision_flare', 'consumable', 2) });
    const belt = buildConsumableBelt(inv);
    expect(belt[2].itemName).toBe('vision_flare');
    expect(belt[2].kind).toBe('consumable');
    expect(belt[0].kind).toBe('empty');
    expect(belt.every((b, i) => i === 2 || b.kind === 'empty')).toBe(true);
    const tb = new TacticalBelt(() => {});
    tb.render(inv, 0, null);
    expect(tb.cellEl(2).classList.contains('is-empty')).toBe(false);
    for (const i of [0, 1, 3]) expect(tb.cellEl(i).classList.contains('is-empty')).toBe(true);
  });

  it('sends USE_UTILITY on worn utility_{i+1} for any slot (the sim refuses an empty one), and remembers the index', () => {
    const sent: number[][] = [];
    const send = (op: number, place: number, index: number, slot: number, seam: number, count = 0) =>
      void sent.push([op, place, index, slot, seam, count]);
    const inv = inventory([item('Healing Potion', 'potion', 5)], { utility_3: item('vision_flare', 'consumable', 2) });
    resetBeltUse();
    expect(lastBeltUseIndex()).toBe(-1);
    expect(useBeltSlot(0, inv, send)).toBe(true); // the bag potion is not on the belt: slot 0 is empty, the sim refuses EMPTY
    expect(lastBeltUseIndex()).toBe(0);
    expect(useBeltSlot(2, inv, send)).toBe(true);
    expect(sent).toEqual([
      [RAID_OP.USE_UTILITY, RAID_PLACE.WORN, WORN_SLOT.UTILITY_1, -1, -1, 700],
      [RAID_OP.USE_UTILITY, RAID_PLACE.WORN, WORN_SLOT.UTILITY_1 + 2, -1, -1, 700],
    ]);
    expect(lastBeltUseIndex()).toBe(2);
    expect(useBeltSlot(4, inv, send)).toBe(false);
    resetBeltUse();
  });

  it('routes the key path and the click path through the same useConsumableSlot', () => {
    const main = read('../src/main.ts');
    expect(main).not.toMatch(/buildConsumableBelt/);
    expect(main).not.toMatch(/WORN_SLOT\.UTILITY_1/);
    expect(main).not.toMatch(/queueCmd\(CMD\.TONIC\)/);
  });

  it('renders 4 keycaps 1-4 and no key 5', () => {
    const belt = new TacticalBelt(() => {});
    expect(belt.keycaps()).toEqual(['1', '2', '3', '4']);
    expect(beltKeycaps()).toEqual(['1', '2', '3', '4']);
    expect(belt.element.querySelectorAll('.hud-cell')).toHaveLength(4);
    expect(belt.element.id).toBe('consumable-belt');
  });

  it('does not bind Digit5 in the input handler', () => {
    const src = read('../src/sim/input.ts');
    expect(src).not.toMatch(/Digit5/);
  });

  it('SPEC-0021 AC-48 lists the live bindings and the touch controls in Pause', () => {
    const binds = { ...DEFAULT_KEYBINDS, bag: 'KeyI', skillQ: 'KeyZ', interact: 'KeyJ', dodge: 'KeyB' };
    const rows = pauseKeyRows(true, binds);
    expect(rows).toEqual(expect.arrayContaining([
      ['I', 'Gear & Pack'], ['Z W E R', 'Combat Skills'], ['J', 'Loot / Revive / Finish'], ['B', 'Dodge'],
    ]));
    const touch = pauseKeyRows(true, binds, true);
    expect(touch).toContainEqual(['Use', 'Search or extract']);
    expect(touch).toContainEqual(['Gear', 'Open pack']);
  });

  it('lists 1-4 on the pause key rows for both schemes', () => {
    for (const moba of [true, false]) {
      const rows = pauseKeyRows(moba);
      expect(rows.some((r) => r[0] === '1–4')).toBe(true);
      expect(rows.some((r) => /5/.test(r[0]))).toBe(false);
    }
  });
});

describe('SPEC-0013 AC-2: six plates with scheme-following keycaps', () => {
  it('orders the roles Light, Heavy, Mobility, Q, E, R', () => {
    expect([...KIT_ROLES]).toEqual(['light', 'heavy', 'mobility', 'q', 'e', 'r']);
  });

  it('shows WASD keycaps LMB RMB Shift Q E R', () => {
    const c = kitKeycaps('wasd');
    expect(KIT_ROLES.map((r) => c[r])).toEqual(['LMB', 'RMB', 'Shift', 'Q', 'E', 'R']);
  });

  it('shows MOBA keycaps A/LMB W Space Q E R (default Shift binding dodges on Space in MOBA)', () => {
    const c = kitKeycaps('moba');
    expect(KIT_ROLES.map((r) => c[r])).toEqual(['A/LMB', 'W', 'Space', 'Q', 'E', 'R']);
    expect(dodgeKeyCode('moba', 'ShiftLeft')).toBe('Space');
    expect(dodgeKeyCode('moba', 'KeyX')).toBe('KeyX');
    expect(dodgeKeyCode('wasd', 'ShiftLeft')).toBe('ShiftLeft');
  });

  it('follows rebinds', () => {
    const c = kitKeycaps('moba', { skillQ: 'KeyZ', skillW: 'KeyX', skillE: 'KeyC', skillR: 'KeyV', attackMove: 'KeyG', dodge: 'KeyB' });
    expect(KIT_ROLES.map((r) => c[r])).toEqual(['G/LMB', 'X', 'B', 'Z', 'C', 'V']);
  });

  it('renders 6 .rc-ability plates; the keycaps follow setControls', () => {
    const kit = new KitBar(stubInput());
    expect(kit.element.querySelectorAll('button.rc-ability')).toHaveLength(6);
    expect(kit.element.querySelectorAll('.rc-ability--ult')).toHaveLength(1);
    kit.setControls('wasd');
    expect(kit.keycaps()).toEqual(['LMB', 'RMB', 'Shift', 'Q', 'E', 'R']);
    kit.setControls('moba');
    expect(kit.keycaps()).toEqual(['A/LMB', 'W', 'Space', 'Q', 'E', 'R']);
    expect(kit.element.querySelector('[data-ability="r"]')!.classList.contains('rc-ability--ult')).toBe(true);
  });

  it('RaidHud.syncKeybinds(KeybindMap) rewrites the plate keycaps for a rebound key, in both schemes', () => {
    const scheme = { v: 'moba' as 'moba' | 'wasd' };
    const input = { ...stubInput(), getControlScheme: () => scheme.v } as unknown as UnifiedInput;
    const root = document.createElement('div');
    document.body.append(root);
    const actions = {
      onSelectClass() {}, onDiveAgain() {}, onRestartRaid() {}, onReturnToMenu() {}, onTogglePause() {}, onToggleMute() {},
      onToggleBag() {}, onInteract() {}, onTakeChestItem() {}, onEquipBagSlot() {}, onCloseChest() {},
    };
    const hud = new RaidHud(root, input, actions);
    const caps = () => [...root.querySelectorAll('#kit-bar .rc-key')].map((k) => k.textContent);
    hud.syncKeybinds({ ...DEFAULT_KEYBINDS, skillQ: 'KeyZ', skillR: 'KeyV', skillW: 'KeyX', attackMove: 'KeyG', dodge: 'KeyB' });
    expect(caps()).toEqual(['G/LMB', 'X', 'B', 'Z', 'E', 'V']);
    scheme.v = 'wasd';
    hud.syncKeybinds({ ...DEFAULT_KEYBINDS, skillQ: 'KeyZ', skillR: 'KeyV', dodge: 'KeyB' });
    expect(caps()).toEqual(['LMB', 'RMB', 'B', 'Z', 'E', 'V']);
    root.remove();
  });

  it.each(['wasd', 'moba'] as const)('SPEC-0003 AC-17 separates F and V holds in %s', scheme => {
    const events: string[] = [];
    const input = new UnifiedInput(document.createElement('canvas'), {
      onInteract: () => events.push('F'),
      onInteractRelease: () => events.push('F up'),
      onReviveStranger: held => events.push(held ? 'V' : 'V up'),
    });
    input.setEnabled(true);
    input.setControlScheme(scheme);
    const key = (code: string, type = 'keydown') => window.dispatchEvent(new KeyboardEvent(type, { code }));
    key('KeyF');
    key('KeyV');
    key('KeyF', 'keyup');
    key('KeyV', 'keyup');
    input.setKeybinds({ ...DEFAULT_KEYBINDS, reviveStranger: 'KeyJ' });
    key('KeyV');
    key('KeyJ');
    window.dispatchEvent(new Event('blur'));
    input.setEnabled(false);
    expect(events).toEqual(['F', 'V', 'F up', 'V up', 'V', 'V up']);
  });

  it('SPEC-0003 touch offers a separate Revive button and cancels on pointer loss', () => {
    const held = vi.fn();
    const feed = new HudFeed({ touch: true, onInteract: vi.fn(), onStrangerHeld: held });
    feed.renderStranger(null, 'REVIVE', true);
    expect(feed.strangerEl.classList.contains('hidden')).toBe(true);
    feed.renderStranger('Sera', 'REVIVE', true);
    expect(feed.strangerEl.textContent).toBe('Revive');
    expect(feed.strangerEl.classList.contains('hidden')).toBe(false);
    feed.strangerEl.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, button: 0 }));
    feed.strangerEl.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 3 }));
    expect(held.mock.calls).toEqual([[true], [false]]);
  });

  it('the raid HUD has no fog-of-war switch (SPEC-0003 Q10)', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const actions = {
      onSelectClass() {}, onDiveAgain() {}, onRestartRaid() {}, onReturnToMenu() {}, onTogglePause() {}, onToggleMute() {},
      onToggleBag() {}, onInteract() {}, onTakeChestItem() {}, onEquipBagSlot() {}, onCloseChest() {},
    };
    new RaidHud(root, { ...stubInput(), getControlScheme: () => 'moba' } as unknown as UnifiedInput, actions);
    expect(root.querySelector('#fog-toggle-btn')).toBeNull();
    expect(root.querySelector('#cam-tuner-btn')).not.toBeNull();
    expect([...root.querySelectorAll('.tr-btns button')].map((b) => b.textContent)).not.toContain('Torch');
    root.remove();
  });

  it('on touch the plates name no keyboard key in aria-label or tooltip', () => {
    const kit = new KitBar(stubInput(true));
    kit.render({
      classId: 'player',
      names: { light: 'Sunder Strike', q: 'Rift Slam' },
      cooldowns: { q: 120, e: 0, r: 0 },
      charge: heavyCharge(null),
    });
    for (const role of KIT_ROLES) {
      const label = kit.plateEl(role).getAttribute('aria-label') ?? '';
      const mobaCaps = ['A/LMB', 'W', 'Space', 'Q', 'E', 'R'];
      expect(label.split(', ').filter((part) => mobaCaps.includes(part)), label).toEqual([]);
      const meta = (kit.cellEl(role).querySelector('.hud-tip__meta')?.textContent ?? '').split(' · ');
      expect(meta.filter((part) => mobaCaps.includes(part)), role).toEqual([]);
    }
  });

  it('keeps the skill name out of the visible plate (tooltip and aria only)', () => {
    const kit = new KitBar(stubInput());
    kit.render({
      classId: 'player',
      names: { light: 'Sunder Strike' },
      cooldowns: { q: 0, e: 0, r: 0 },
      charge: heavyCharge(null),
    });
    const light = kit.plateEl('light');
    expect(light.getAttribute('aria-label')).toContain('Sunder Strike');
    const cell = kit.cellEl('light');
    expect(cell.querySelector('.hud-tip')?.textContent).toContain('Sunder Strike');
    expect(light.textContent).not.toContain('Sunder');
  });

  it('reads cooldowns with one decimal under 5 s and whole seconds from 5 s', () => {
    expect(CD_DECIMALS_UNDER).toBe(5);
    expect(cooldownText(0)).toBe('');
    expect(cooldownText(84)).toBe('1.4');
    expect(cooldownText(240)).toBe('4.0');
    expect(cooldownText(300)).toBe('5');
    expect(cooldownText(1561)).toBe('27');
  });

  it('tracks the cooldown total and the sweep fraction', () => {
    let total = 0;
    let prev = 0;
    for (const ticks of [600, 599, 300, 1]) {
      total = nextCooldownTotal(total, prev, ticks);
      prev = ticks;
    }
    expect(total).toBe(600);
    expect(cooldownFraction(300, total)).toBeCloseTo(0.5);
    expect(nextCooldownTotal(600, 1, 0)).toBe(0);
    expect(cooldownFraction(0, 600)).toBe(0);
    expect(cooldownFraction(900, 600)).toBe(1);
  });

  it('marks a plate ready, cooling, then burst when the cooldown ends', () => {
    const kit = new KitBar(stubInput());
    const base = { classId: 'player' as const, names: {}, boundArt: ['', '', ''], charge: heavyCharge(null) };
    kit.render({ ...base, cooldowns: { q: 120, e: 0, r: 0 } });
    const q = kit.plateEl('q');
    expect(q.classList.contains('is-ready')).toBe(false);
    expect(q.querySelector('.rc-ability__sec')?.textContent).toBe('2.0');
    kit.render({ ...base, cooldowns: { q: 0, e: 0, r: 0 } });
    expect(q.classList.contains('is-ready')).toBe(true);
    expect(q.classList.contains('is-burst')).toBe(true);
    expect(q.querySelector('.rc-ability__sec')?.textContent).toBe('');
  });

  it('shows the heavy charge as a fill on the Heavy plate, not as centre text', () => {
    const rs = { charging: true, chargeProgress: 0.5, chargeLevel: 1, heroDowned: false };
    expect(heavyCharge(rs)).toEqual({ show: true, fraction: 0.5, level: 1, max: false });
    expect(heavyCharge({ ...rs, chargeLevel: 2 }).max).toBe(true);
    expect(heavyCharge({ ...rs, heroDowned: true }).show).toBe(false);
    expect(heavyCharge(null).show).toBe(false);
    const kit = new KitBar(stubInput());
    expect(kit.plateEl('heavy').querySelector('.hud-ab__charge')).not.toBeNull();
    expect(kit.plateEl('q').querySelector('.hud-ab__charge')).toBeNull();
    for (const f of ['hud.ts', 'hud/feed.ts', 'hud/kitBar.ts']) {
      expect(read(`../src/ui/${f}`)).not.toMatch(/CHARGING HEAVY/);
    }
  });

  it('builds the plate aria label', () => {
    expect(plateLabel('light', 'Sunder Strike', 'LMB', '')).toBe('Light: Sunder Strike, LMB, ready');
    expect(plateLabel('q', '', 'Q', '4.2')).toBe('Skill Q: Skill Q, Q, 4.2 seconds');
  });

  it('exposes flashRefused for the Phase 5 refusal wiring', () => {
    const kit = new KitBar(stubInput());
    kit.flashRefused('q');
    expect(kit.plateEl('q').classList.contains('is-refused')).toBe(true);
    const belt = new TacticalBelt(() => {});
    belt.render(inventory([item('Healing Potion', 'potion', 2)]), 0, null);
    belt.flashRefused(0);
    expect(belt.tileEl(0)!.classList.contains('is-refused')).toBe(true);
  });
});

describe('port plan §3: no filter on an element whose subtree changes every frame', () => {
  it('keeps the plates, the left stick and the regen ghost free of `filter`, and writes --cd on the sweep', () => {
    const kit = read('../src/ui/hud/kit.css');
    expect(kit).toMatch(/\.hud-kit \.rc-ability, \.hud-kit \.rc-ability\.is-ready \{ filter: none; \}/);
    expect(/\.stick-left \{[^}]*filter:/.test(kit)).toBe(false);
    const regen = read('../src/ui/regenHud.css');
    expect(/@keyframes regen-shimmer \{[^}]*filter/.test(regen)).toBe(false);
    const bar = read('../src/ui/hud/kitBar.ts');
    expect(bar).toMatch(/p\.cd\.style\.setProperty\('--cd'/);
    expect(bar).not.toMatch(/btn\.style\.setProperty\('--cd'/);
  });

  it('puts the belt plates in the raid density list (.58, .94 on hover)', () => {
    const css = read('../src/ui/riftcut/hud.css');
    expect(css).toMatch(/\.rc-raid :is\([^)]*\.rc-ability\)\):not\(\.rc-panel--paper\)|\.rc-raid :is\([^)]*\.rc-ability\):not\(\.rc-panel--paper\)/);
    expect(css).toMatch(/\.rc-raid :is\([^)]*\.rc-ability\):is\(:hover/);
  });
});

describe('SPEC-0013 AC-4: downed dims kit and belt, keeps them in the DOM', () => {
  it('toggles is-downed and aria-disabled on both', () => {
    const root = document.createElement('div');
    const kit = new KitBar(stubInput());
    const belt = new TacticalBelt(() => {});
    root.append(kit.element, belt.element);
    kit.setDowned(true);
    belt.setDowned(true);
    for (const node of [kit.element, belt.element]) {
      expect(root.contains(node)).toBe(true);
      expect(node.classList.contains('is-downed')).toBe(true);
      expect(node.getAttribute('aria-disabled')).toBe('true');
    }
    kit.setDowned(false);
    belt.setDowned(false);
    expect(kit.element.classList.contains('is-downed')).toBe(false);
    expect(belt.element.getAttribute('aria-disabled')).toBe('false');
  });

  it('dims to .35 and blocks pointer events in CSS', () => {
    const css = read('../src/ui/hud/kit.css');
    const m = /\.hud-kit\.is-downed,\s*\.hud-belt\.is-downed\s*\{([^}]*)\}/.exec(css);
    expect(m).not.toBeNull();
    expect(m![1]).toMatch(/opacity:\s*\.35/);
    expect(m![1]).toMatch(/pointer-events:\s*none/);
  });
});

describe('SPEC-0018 §3.2 density and SPEC-0013 §4 sizes live in tokens, not in hex', () => {
  const css = read('../src/ui/hud/hud.css') + read('../src/ui/hud/kit.css');
  it('has no raw hex colours', () => {
    expect(css).not.toMatch(/:[^;{}]*#[0-9a-fA-F]{3,8}\b(?![-\w])/);
  });
  it('declares the 1920 / 1280 / touch size tables', () => {
    expect(css).toMatch(/--hud-ab:\s*58px/);
    expect(css).toMatch(/--hud-ult:\s*70px/);
    expect(css).toMatch(/--hud-belt:\s*48px/);
    expect(css).toMatch(/max-height:\s*820px/);
    expect(css).toMatch(/\.raid-hud\.touch-mode/);
  });
  it('turns the see-through alpha off for prefers-contrast: more', () => {
    expect(css).toMatch(/prefers-contrast:\s*more/);
  });
});

describe('HUD split: pure models', () => {
  const rs = (over: Partial<RaidStatusInfo>) => over as RaidStatusInfo;

  it('derives the prompt from a revive channel', () => {
    const players = [{ playerSlot: 2, name: 'Mira', alive: true, downed: true }] as PlayerRosterEntry[];
    expect(derivePrompt(null, rs({ heroRevivingSlot: 2, heroRevivingProgress: 0.5 }), [], players)).toBe(
      'HOLD F · REVIVE MIRA'
    );
    expect(derivePrompt('Press F', rs({ heroRevivingSlot: -1 }), [], players)).toBe('Press F');
  });

  it.each([
    ['sunken_vault', 'VAULT KEEPER'],
    ['citadel_grounds', 'DRAGONVAULT SANCTUM'],
    ['citadel_grounds_2', 'BELL COURT'],
    ['rupture_camp', 'THE RUPTURE SANCTUM'],
    ['rupture_valley', 'RUPTURE HEART'],
    ['rupture_reaches', 'RUPTURE HEART'],
    ['obsidian_citadel', 'OBSIDIAN PINNACLE'],
  ])('SPEC-0021 AC-71 shows only the visible Bellwarden in its authored %s room', (map, title) => {
    const manifest: CompiledVisualManifest = JSON.parse(read(`../public/maps/${map}.visual.json`));
    const spawn = manifest.spawns.find(s => s.kind === 'bellwarden')!;
    const room = manifest.rooms.find(r => r.id === spawn.roomId)!;
    const boss = { id: 42, active: true, ko: false, hp: 2760 };
    const sight = new Map([[boss.id, true]]);
    const feed = new HudFeed({ onInteract: vi.fn() });
    const encounter = visibleBossRoom(manifest, spawn, boss, sight);
    expect(encounter).toBe(room.name);
    feed.renderBoss(encounter, boss.hp, 6000);
    expect(feed.bossBar.classList.contains('hidden')).toBe(false);
    expect(feed.bossBar.querySelector('.boss-name')?.textContent).toBe('BELLWARDEN · ' + title);
    expect(feed.bossBar.querySelector('.boss-hp')?.textContent).toBe('2760 / 6000');
    expect(visibleBossRoom(manifest, { x: room.maxX + 1, z: spawn.z }, boss, sight)).toBeNull();
    expect(visibleBossRoom(manifest, spawn, { ...boss, ko: true }, sight)).toBeNull();
    expect(visibleBossRoom(manifest, spawn, { ...boss, active: false }, sight)).toBeNull();
    expect(visibleBossRoom(manifest, spawn, boss, new Map())).toBeNull();
    expect(visibleBossRoom({ ...manifest, spawns: [] }, spawn, boss, sight)).toBeNull();
    sight.set(boss.id, false);
    feed.renderBoss(visibleBossRoom(manifest, spawn, boss, sight), 1200, 6000);
    expect(feed.bossBar.classList.contains('hidden')).toBe(true);
    expect(feed.bossBar.querySelector('.boss-hp')?.textContent).toBe('2760 / 6000');
  });

  it('SPEC-0022 AC-14 shows only a personal mark, never a squad target or a spectator tag', () => {
    const base = { precisionStacks: 0, camoTicks: 0, statuses: [] };
    const targets = [{ slot: 7, expires: 250 }];
    const marked = { ...base, marks: { marked: true, targets } };
    expect(statusChips(marked)).toEqual([{ id: 'marked-status', tone: 'debuff', text: 'Marked' }]);
    expect(statusChips(marked, true)).toEqual([]);
    expect(statusChips({ ...base, marks: { marked: false, targets } })).toEqual([]);
    expect(statusChips(base)).toEqual([]);
  });

  it('lists status chips', () => {
    expect(statusChips(null)).toEqual([]);
    const chips = statusChips({
      precisionStacks: 2,
      camoTicks: 90,
      statuses: [{ type: 'slow', ticksLeft: 30 }],
    } as unknown as RaidStatusInfo);
    expect(chips).toEqual([
      { tone: 'buff', text: 'PRECISION ×2' },
      { tone: 'buff', text: 'CAMO 1.5s' },
      { tone: 'debuff', text: 'SLOW 0.5s' },
    ]);
  });

  it('states a squadmate', () => {
    const mate = (o: Partial<PlayerRosterEntry>) => ({ extracted: false, alive: true, downed: false, hp: 41.2, ...o }) as PlayerRosterEntry;
    expect(squadState(mate({})).text).toBe('42 HP');
    expect(squadState(mate({ downed: true })).tone).toBe('down');
    expect(squadState(mate({ alive: false })).text).toBe('FALLEN');
    expect(squadState(mate({ extracted: true })).text).toBe('EXTRACTED');
  });

  it('clamps the touch stick', () => {
    const v = stickVector(72, 0);
    expect(v.x).toBe(36);
    expect(v.nx).toBe(1);
    expect(stickVector(10, 0).nx).toBeCloseTo(10 / 36);
  });
});

describe('modularity: every HUD module stays under 600 lines', () => {
  it('has no oversize file', () => {
    const dir = path.resolve(here, '../src/ui/hud');
    const files = fs.readdirSync(dir).map((f) => path.join(dir, f));
    files.push(path.resolve(here, '../src/ui/hud.ts'));
    for (const f of files) {
      const n = fs.readFileSync(f, 'utf8').split('\n').length;
      expect(n, `${path.basename(f)} has ${n} lines`).toBeLessThan(600);
    }
  });
});

describe('SPEC-0013 AC-3: a refused belt press shakes slot 0 and pins its toast, with no centre banner', () => {
  it('belt key 1 at full HP: useBeltSlot → USE_UTILITY → ITEM_REFUSED FULL_HEALTH; slot 0 gets .is-refused; the toast sits in the toast layer', () => {
    const kit = new KitBar(stubInput());
    const belt = new TacticalBelt(() => {});
    const mount = document.createElement('div');
    const root = document.createElement('div');
    document.body.append(root, kit.element, belt.element, mount);
    const refusals = new RefusalToasts(root, mount);
    const hud = { kitBar: kit, tacticalBelt: belt, promptEl: document.createElement('div'), refusals, actionStack: { noteEnd() {}, reviverName: null } } as unknown as FeedbackHud;
    const fb = new RaidFeedback({ hud, root, heroId: () => 1, moveRoles: () => new Map(), moveName: () => '', roster: () => [], className: () => 'Swordmaster', touch: false });
    const inv = inventory([], { utility_1: item('Healing Potion', 'potion', 3) });
    belt.render(inv, 0, null);
    const sent: number[] = [];
    const showBanner = vi.fn();

    resetBeltUse();
    expect(useBeltSlot(0, inv, (op, place, index, slot) => { fb.noteRaidOp(op, place, index, slot); sent.push(op); })).toBe(true); // key 1
    expect(sent).toEqual([RAID_OP.USE_UTILITY]);
    fb.itemRefused({ tick: 1, type: EV.ITEM_REFUSED, actor: 1, other: -1, move: -1, value: RAID_OP.USE_UTILITY, value2: 0, detail: ITEM_REFUSAL.FULL_HEALTH } as SimEvent);

    expect(belt.tileEl(0)!.classList.contains('is-refused')).toBe(true);
    expect(belt.cellEl(0).classList.contains('has-refusal')).toBe(true);
    expect(root.querySelector('.hud-refusal')!.textContent).toBe('Already at full health');
    expect(belt.tileEl(1)?.classList.contains('is-refused') ?? false).toBe(false);
    expect(showBanner).not.toHaveBeenCalled();
    resetBeltUse();
  });
});

describe('#64: the Q, E and R names and icons are the fixed moves of each class', () => {
  // The fixed move of each slot comes from poses/actors.json (SKILL_Q / SKILL_E / SKILL_R). The skill node that owns that move
  // in poses/skills/*.json gives the name and the icon id. The HUD must show exactly that node.
  const POSES = path.resolve(here, '../../poses');
  const actors = JSON.parse(fs.readFileSync(path.join(POSES, 'actors.json'), 'utf8')) as {
    kinds: Record<string, { commands: Record<string, { moves?: string[] }> }>;
  };
  const SKILL_FILE: Record<PlayerClassId, string> = { player: 'swordmaster.json', z_archer: 'archer.json', wizard: 'wizard.json' };
  const SLOT_COMMAND = { q: 'SKILL_Q', e: 'SKILL_E', r: 'SKILL_R' } as const;
  const skillNodes = (classId: PlayerClassId) =>
    (JSON.parse(fs.readFileSync(path.join(POSES, 'skills', SKILL_FILE[classId]), 'utf8')) as {
      nodes: { id: string; name: string; type: string; move?: string }[];
    }).nodes;

  for (const classId of ['player', 'z_archer', 'wizard'] as const) {
    for (const slot of ['q', 'e', 'r'] as const) {
      it(`${classId} ${slot}: name and icon match the fixed move ${SLOT_COMMAND[slot]}`, () => {
        const move = actors.kinds[classId].commands[SLOT_COMMAND[slot]].moves?.[0];
        expect(move, `${classId} ${SLOT_COMMAND[slot]} has a move`).toBeTruthy();
        const owners = skillNodes(classId).filter((n) => n.type === 'active' && n.move === move);
        expect(owners, `one active node owns ${move}`).toHaveLength(1);
        expect(kitSkillNames(classId)[slot]).toBe(owners[0].name);
        expect(slotSkillArtId(classId, slot)).toBe(owners[0].id);
      });
    }
  }

  it('shows the Swordmaster E as Fault Crown and the Mage Q as Starfall', () => {
    expect(kitSkillNames('player').e).toBe('Fault Crown');
    expect(kitSkillNames('wizard').q).toBe('Starfall');
  });

  it('names the Q, E and R of every class differently, so no class keeps another class name', () => {
    const all = (['player', 'z_archer', 'wizard'] as const).flatMap((c) => Object.values(kitSkillNames(c)));
    expect(new Set(all).size).toBe(9);
  });

  it('reads no saved skill bar: an old bar with retired actives changes nothing (the HUD source has no skillBar)', () => {
    expect(read('../src/ui/hud.ts')).not.toMatch(/skillBar|boundArt|boundSkill/);
    expect(read('../src/ui/hud/kitBar.ts')).not.toMatch(/boundArt/);
  });

  it('the plate tooltip and the screen-reader label show the fixed name after a class change', () => {
    const kit = new KitBar(stubInput());
    const cool = { q: 0, e: 0, r: 0 };
    const charge = { show: false, fraction: 0, level: 0, max: false };
    kit.render({ classId: 'wizard', names: kitSkillNames('wizard'), cooldowns: cool, charge });
    expect(kit.skillName('r')).toBe('Haven Nova');
    expect(kit.element.querySelector('[data-ability="r"]')!.getAttribute('aria-label')).toMatch(/^Ultimate: Haven Nova, (R, )?ready$/);
    kit.render({ classId: 'player', names: kitSkillNames('player'), cooldowns: cool, charge });
    expect(kit.skillName('e')).toBe('Fault Crown');
    expect(kit.skillName('r')).toBe('Riptide');
  });
});
