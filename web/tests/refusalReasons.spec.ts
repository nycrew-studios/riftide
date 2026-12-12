// SPEC-0017 AC-4: every ItemRefusal and every presented DropDetail maps to a reason text or an explicit `silent`, and the table
// fails on a new enum value with no entry. The enums come from sim/refusalCodes.ts, which feel/coverage.spec.ts pins to events.h.
import { describe, expect, it } from 'vitest';
import { DROP_DETAIL, DROP_DETAIL_NAMES, ITEM_REFUSAL, ITEM_REFUSAL_NAMES, PRESENTED_DROP_DETAILS } from '../src/sim/refusalCodes';
import { commandRole, buildMoveRoles } from '../src/ui/hud/moveRoles';
import {
  BELT_NOT_READY_TEXT,
  BELT_WRONG_SLOT_TEXT,
  cooldownReasonText,
  DROP_TEXT,
  dropText,
  ITEM_REFUSAL_TEXT,
  itemRefusalText,
  MANA_TEXT,
  SILENT,
  STAMINA_TEXT,
} from '../src/ui/hud/refusalReasons';
import { CMD, RAID_OP } from '../src/sim/types';
import fs from 'node:fs';
import path from 'node:path';

describe('SPEC-0017 AC-4: the reason table is complete', () => {
  it('has one entry per ItemRefusal, in the sim enum, each a text or `silent`', () => {
    expect(Object.keys(ITEM_REFUSAL_TEXT).sort()).toEqual([...ITEM_REFUSAL_NAMES].sort());
    for (const name of ITEM_REFUSAL_NAMES) {
      const t = ITEM_REFUSAL_TEXT[name];
      expect(typeof t, name).toBe('string');
      expect(t.length, name).toBeGreaterThan(0);
    }
  });

  it('has one entry per presented DropDetail, and the others are not presented', () => {
    expect([...PRESENTED_DROP_DETAILS].sort()).toEqual(Object.keys(DROP_TEXT).sort());
    for (const name of DROP_DETAIL_NAMES) {
      const text = dropText(DROP_DETAIL[name]);
      if ((PRESENTED_DROP_DETAILS as readonly string[]).includes(name)) expect(text, name).toBe(DROP_TEXT[name as keyof typeof DROP_TEXT]);
      else expect(text, name).toBeNull();
    }
  });

  it('shows nothing for an unknown code rather than a wrong reason', () => {
    expect(itemRefusalText(ITEM_REFUSAL_NAMES.length)).toBeNull();
  });

  it('words the §4 table', () => {
    expect(itemRefusalText(ITEM_REFUSAL.FULL_HEALTH)).toBe('Already at full health');
    expect(itemRefusalText(ITEM_REFUSAL.FULL)).toBe('Satchel full');
    expect(itemRefusalText(ITEM_REFUSAL.SAFE_SLOT)).toBe("Weapons and armour can't go in the Safe Pocket");
    expect(itemRefusalText(ITEM_REFUSAL.WRONG_CLASS, { className: 'Ranger' })).toBe("Ranger can't use this");
    expect(itemRefusalText(ITEM_REFUSAL.DOWNED)).toBe("Can't do that while downed");
    expect(itemRefusalText(ITEM_REFUSAL.WRONG_SLOT, { belt: true })).toBe(BELT_WRONG_SLOT_TEXT);
    // A busy utility on a belt tile is a wait, not "Someone is already tearing it" (review finding 5).
    expect(itemRefusalText(ITEM_REFUSAL.BUSY)).toBe('Someone is already tearing it');
    expect(itemRefusalText(ITEM_REFUSAL.BUSY, { belt: true })).toBe(BELT_NOT_READY_TEXT);
    expect(itemRefusalText(ITEM_REFUSAL.BUSY, { belt: true, item: 'Vision Flare', cooldownFrames: 150 })).toBe('Vision Flare ready in 2.5 s');
    expect(itemRefusalText(ITEM_REFUSAL.EMPTY, { belt: true })).toBe('Empty slot · fill it from your satchel (I)');
    // SPEC-0003 §4 rule 6 and §3.4: BUSY on an item move is the revive's item lock; on a revive or a finisher, the
    // downed player already has a reviver. A tear keeps the seam text.
    for (const op of [RAID_OP.TAKE, RAID_OP.DROP, RAID_OP.EQUIP, RAID_OP.UNEQUIP, RAID_OP.SPLIT, RAID_OP.MERGE, RAID_OP.SORT]) {
      expect(itemRefusalText(ITEM_REFUSAL.BUSY, { op })).toBe("Can't move items while reviving");
    }
    expect(itemRefusalText(ITEM_REFUSAL.BUSY, { op: RAID_OP.REVIVE })).toBe('Someone is already reviving them');
    expect(itemRefusalText(ITEM_REFUSAL.BUSY, { op: RAID_OP.EXECUTE })).toBe('Someone is already reviving them');
    expect(itemRefusalText(ITEM_REFUSAL.BUSY, { op: RAID_OP.TEAR })).toBe('Someone is already tearing it');
    expect(DROP_TEXT.EMPTY).toBe('Empty slot · fill it from your satchel (I)');
    expect(DROP_TEXT.BUSY).toBe('Already drinking');
    expect(DROP_TEXT.DOWNED).toBe("Can't act while downed");
    expect(MANA_TEXT).toBe('Not enough mana');
    expect(STAMINA_TEXT).toBe('Not enough stamina');
    expect(cooldownReasonText('Whirling Blade', 252)).toBe('Whirling Blade ready in 4.2 s');
  });

  it('keeps the out-of-the-raid refusals silent', () => {
    for (const n of ['DEAD', 'OVER', 'NOT_DOWN'] as const) {
      expect(ITEM_REFUSAL_TEXT[n]).toBe(SILENT);
      expect(itemRefusalText(ITEM_REFUSAL[n])).toBeNull();
    }
  });
});

describe('SPEC-0017 §3.2: which plate a refusal belongs to', () => {
  const bundle = fs.readFileSync(path.resolve(__dirname, '../public/poses-bundle.json'), 'utf8');

  it('maps commands to plates; the belt TONIC is not a plate', () => {
    expect(commandRole(CMD.SKILL_Q)).toBe('q');
    expect(commandRole(CMD.HEAVY)).toBe('heavy');
    expect(commandRole(CMD.DODGE_LEFT)).toBe('mobility');
    expect(commandRole(CMD.TONIC)).toBeNull();
  });

  it('reads the move → plate map for each class from the poses bundle', () => {
    const sword = buildMoveRoles(bundle, 'player');
    expect(sword.get('gap_closer')).toBe('q');
    expect(sword.get('heavy')).toBe('heavy');
    expect(sword.get('dodge')).toBe('mobility');
    expect(sword.get('light_2')).toBe('light');
    expect(buildMoveRoles(bundle, 'wizard').get('wz_meteor')).toBe('q');
    expect(buildMoveRoles(bundle, 'z_archer').get('zz_bow_pierce')).toBe('q');
    expect(buildMoveRoles(bundle, 'nobody').size).toBe(0);
  });
});
