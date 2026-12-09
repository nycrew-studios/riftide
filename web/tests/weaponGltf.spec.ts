import { describe, expect, it } from 'vitest';
import { resolveHeroWeaponLoadout } from '../src/actors/weaponGltf';

describe('Dynamic Hero 3D Weapon Swap Resolution', () => {
  it('maps Swordmaster two-handed longsword starter and loot tiers with no offhand shield', () => {
    expect(resolveHeroWeaponLoadout('charter_sword', 'delvers_buckler', 'player')).toEqual({
      rightHand: 'weapon_charter_sword',
      leftHand: null,
      isRangedArrow: false,
    });
    expect(resolveHeroWeaponLoadout('foundry_blade', 'charter_heater', 'player')).toEqual({
      rightHand: 'weapon_crimson_runeblade',
      leftHand: null,
      isRangedArrow: false,
    });
    expect(resolveHeroWeaponLoadout('belfry_greatsword', 'belfry_shield', 'player')).toEqual({
      rightHand: 'weapon_belfry_greatsword',
      leftHand: null,
      isRangedArrow: false,
    });
  });

  it('maps Ranger bows to left hand and nocked emerald arrow to right hand', () => {
    expect(resolveHeroWeaponLoadout('delvers_shortbow', 'issue_quiver', 'z_archer')).toEqual({
      rightHand: 'weapon_huntress_arrow',
      leftHand: 'weapon_shortbow',
      isRangedArrow: true,
    });
    expect(resolveHeroWeaponLoadout('archer_bow', 'issue_quiver', 'z_archer')).toEqual({
      rightHand: 'weapon_huntress_arrow',
      leftHand: 'weapon_huntress_bow',
      isRangedArrow: true,
    });
    expect(resolveHeroWeaponLoadout('belfry_warbow', 'belfry_quiver', 'z_archer')).toEqual({
      rightHand: 'weapon_huntress_arrow',
      leftHand: 'weapon_belfry_warbow',
      isRangedArrow: true,
    });
  });

  it('maps Mage staves to right hand with empty left hand', () => {
    expect(resolveHeroWeaponLoadout('lampwood_staff', '', 'wizard')).toEqual({
      rightHand: 'weapon_lampwood_staff',
      leftHand: null,
      isRangedArrow: false,
    });
    expect(resolveHeroWeaponLoadout('wizard_staff', '', 'wizard')).toEqual({
      rightHand: 'weapon_arcane_staff',
      leftHand: null,
      isRangedArrow: false,
    });
    expect(resolveHeroWeaponLoadout('belfry_staff', '', 'wizard')).toEqual({
      rightHand: 'weapon_belfry_staff',
      leftHand: null,
      isRangedArrow: false,
    });
  });
});
