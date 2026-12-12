import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { applyGltfActorSkin, disposeGltfActorInstance, GltfActorLibrary, type GltfActorInstance } from '../src/actors/gltfActors';
import { getArtTheme } from '../src/world/artTheme';
import { createWasmSimBridge } from '../src/sim/wasmBridge';
import { RAID_OP, RAID_PLACE } from '../src/sim/types';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import {
  COSMETIC_SKINS,
  DEFAULT_UNLOCKED_SKINS,
  getSkinsForClass,
  resolveEquippedSkinId,
} from '../src/meta/skinsCatalog';
import { HybridMetaBackend } from '../src/meta/onlineBackend';
import type { OnlineClient } from '../src/sim/onlineClient';
import { itemGlyph } from '../src/ui/itemTooltip';
import { renderHeroCrestSvg } from '../src/ui/icons';

const WEB_ROOT = path.resolve(__dirname, '..');

function makeMemoryStorage(): SimpleStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

describe('Epic 7: Zero-Stat Cosmetic Skins Locker & Bespoke SVG Iconography', () => {
  const posesBundle = fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8');
  const catalog = parseMetaCatalog(posesBundle);

  it('provides 4 zero-stat cosmetic skins per launch class and persists unlock/equip without altering combat stats', () => {
    expect(COSMETIC_SKINS.length).toBe(12);
    for (const cid of ['sword', 'archer', 'wizard'] as const) {
      expect(getSkinsForClass(cid).length).toBe(4);
    }

    const storage = makeMemoryStorage();
    const backend = new LocalMetaBackend(catalog, storage);
    const snapBefore = backend.getSnapshot();
    const statsBefore = { ...snapBefore.stats };

    // Equip free artisan variant immediately
    const eqFree = backend.equipSkin('sword:crimson_oath');
    expect(eqFree.ok).toBe(true);
    expect(backend.getSnapshot().save.equippedSkins.sword).toBe('sword:crimson_oath');
    // Zero stat impact!
    expect(backend.getSnapshot().stats).toEqual(statsBefore);

    // A Store skin you do not own cannot be equipped, and the refusal says how to get it
    const eqLocked = backend.equipSkin('sword:gilded_warden');
    expect(eqLocked.ok).toBe(false);
    expect(eqLocked.error).toMatch(/Store/);

    // SPEC-0016 AC-5: purchaseCosmetic never touches gold; equipping stays a separate step (AC-7)
    const goldBefore = backend.getSnapshot().save.gold;
    const buy = backend.purchaseCosmetic('sword:gilded_warden');
    expect(buy.ok).toBe(true);
    expect(backend.getSnapshot().save.gold).toBe(goldBefore);
    expect(backend.getSnapshot().save.unlockedSkins).toContain('sword:gilded_warden');
    expect(backend.getSnapshot().save.equippedSkins.sword).toBe('sword:crimson_oath');
    expect(backend.equipSkin('sword:gilded_warden').ok).toBe(true);
    expect(backend.getSnapshot().save.equippedSkins.sword).toBe('sword:gilded_warden');
    expect(backend.getSnapshot().stats).toEqual(statsBefore);

    // Persistence across reloads
    const reloaded = new LocalMetaBackend(catalog, storage);
    expect(resolveEquippedSkinId('sword', reloaded.getSnapshot().save.equippedSkins)).toBe(
      'sword:gilded_warden'
    );
    expect(reloaded.getSnapshot().save.unlockedSkins).toContain('sword:gilded_warden');
  });

  it('purchaseCosmetic refuses owned, unknown, mastery and prestige ids, and online purchases (SPEC-0016 AC-5)', () => {
    const backend = new LocalMetaBackend(catalog, makeMemoryStorage());
    const gold = backend.getSnapshot().save.gold;

    expect(backend.purchaseCosmetic('sword:crimson_oath').ok).toBe(false); // starter, already owned
    expect(backend.purchaseCosmetic('sword:nope').ok).toBe(false);
    expect(backend.purchaseCosmetic('archer:frostpine').ok).toBe(true);
    expect(backend.purchaseCosmetic('archer:frostpine').ok).toBe(false); // already owned

    // mastery / prestige skins are earn-only: re-source a store skin for the check, then restore it
    const target = getSkinsForClass('wizard').find((s) => s.source === 'store')!;
    for (const source of ['mastery', 'prestige'] as const) {
      target.source = source;
      try {
        const res = backend.purchaseCosmetic(target.id);
        expect(res.ok, source).toBe(false);
        expect(res.error).toMatch(/earn only/);
        expect(backend.equipSkin(target.id).error).toMatch(/earn only/);
        expect(backend.getSnapshot().save.unlockedSkins).not.toContain(target.id);
      } finally {
        target.source = 'store';
      }
    }
    expect(backend.getSnapshot().save.gold).toBe(gold);

    // online: every purchase is refused, nothing changes
    const connected = {
      getState: () => ({ status: 'connected' }),
    } as unknown as OnlineClient;
    const local = new LocalMetaBackend(catalog, makeMemoryStorage());
    const online = new HybridMetaBackend(local, connected);
    for (const skin of COSMETIC_SKINS) {
      const res = online.purchaseCosmetic(skin.id);
      expect(res.ok).toBe(false);
      expect(res.error).toBe('The Store opens later.');
    }
    expect(local.getSnapshot().save.unlockedSkins).not.toContain('sword:gilded_warden');
  });

  it('online ownership is starter skins only: a skin granted offline cannot be equipped or shown as owned online (SPEC-0016 §8)', () => {
    const lobby = {
      status: 'connected',
      serverUrl: 'ws://test',
      you: 'Raider',
      squad: [],
      invites: [],
      online: [],
      friends: [],
      friendRequestsIn: [],
      friendRequestsOut: [],
      queueSquads: 0,
      queueSecondsLeft: 0,
      squadPreset: '',
      fill: false,
      lastError: '',
    };
    const connected = { getState: () => lobby } as unknown as OnlineClient;
    const local = new LocalMetaBackend(catalog, makeMemoryStorage());
    const hybrid = new HybridMetaBackend(local, connected);

    // Grant and equip a Store skin offline (straight on the local backend).
    expect(local.purchaseCosmetic('sword:gilded_warden').ok).toBe(true);
    expect(local.equipSkin('sword:gilded_warden').ok).toBe(true);
    expect(local.getSnapshot().save.unlockedSkins).toContain('sword:gilded_warden');

    // Online view: not owned, not equipped, starters still owned.
    const view = hybrid.getSnapshot();
    expect(view.mode).toBe('online');
    expect(view.save.unlockedSkins).not.toContain('sword:gilded_warden');
    expect(view.save.unlockedSkins).toEqual(expect.arrayContaining(DEFAULT_UNLOCKED_SKINS));
    expect(view.save.equippedSkins.sword).toBe('sword:default');

    // Online equip of the non-starter skin is refused with the "how to get it" text; a starter still works.
    const refused = hybrid.equipSkin('sword:gilded_warden');
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatch(/Store/);
    expect(hybrid.equipSkin('sword:crimson_oath').ok).toBe(true);
    expect(hybrid.getSnapshot().save.equippedSkins.sword).toBe('sword:crimson_oath');

    // The offline grant is not lost: with no connection the local save still owns it.
    const offline = new HybridMetaBackend(local, null);
    expect(offline.getSnapshot().save.unlockedSkins).toContain('sword:gilded_warden');
  });

  it('skins carry a source and no gold price; starter skins are the default unlocks (SPEC-0016 §4)', () => {
    for (const s of COSMETIC_SKINS) {
      expect(['starter', 'store', 'mastery', 'prestige']).toContain(s.source);
      expect(s.price).toBeNull();
      expect('unlockGold' in s).toBe(false);
    }
    expect([...DEFAULT_UNLOCKED_SKINS].sort()).toEqual(
      COSMETIC_SKINS.filter((s) => s.source === 'starter').map((s) => s.id).sort()
    );
    expect(COSMETIC_SKINS.filter((s) => s.source === 'store')).toHaveLength(6);
  });

  it('renders painted item art (zero raw emoji) for items and bespoke SVG skin-tinted hero crests', () => {
    for (const id of ['charter_longsword', 'archer_bow', 'wizard_staff', 'healing_potion', 'iron_barbute', 'bell_relic']) {
      const def = catalog.items.get(id);
      const markup = itemGlyph(def);
      // Item tiles use the generated painted icon set (web/public/ui/items), never emoji
      expect(markup).toContain('<img class="rf-item-art');
      const src = /src="\.\/(ui\/items\/[a-z]+\.webp)"/.exec(markup)?.[1];
      expect(src, `painted art src for ${id}`).toBeDefined();
      expect(fs.existsSync(path.join(WEB_ROOT, 'public', src!)), `${src} ships in public/`).toBe(true);
      expect(markup).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    }

    const crest = renderHeroCrestSvg('sword', 'sword:crimson_oath', 96);
    expect(crest).toContain('<svg');
    expect(crest).toContain('#5a1e24'); // crimson_oath primary color
    expect(crest).toContain('#e86a4c'); // crimson_oath accent color
  });

  it('applyGltfActorSkin never washes non-emissive body meshes with emissive color on default or custom skins', () => {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x000000 });
    // Three.js defaults emissiveIntensity to 1.0 even when emissive is black!
    bodyMat.userData = {
      origColorHex: 0xffffff,
      hasBakedEmissive: false,
      origEmissiveHex: 0x000000,
      origEmissiveIntensity: 0,
      isWeaponMat: false,
    };
    const fakeInst = {
      skinId: 'archer:default',
      materials: [bodyMat],
      swappedWeaponMesh: null,
    } as unknown as GltfActorInstance;

    for (const skinId of ['archer:default', 'wizard:default', 'sword:default', 'sword:crimson_oath']) {
      applyGltfActorSkin(fakeInst, skinId);
      expect(bodyMat.emissive.getHex(), `non-emissive body stayed black for ${skinId}`).toBe(0x000000);
      expect(bodyMat.emissiveIntensity, `non-emissive intensity stayed 0 for ${skinId}`).toBe(0);
    }
  });

  it.each([
    ['knight', 'sword'], ['ranger', 'archer'], ['mage', 'wizard'],
  ] as const)('SPEC-0021 AC-74 keeps the %s body painting separate from late equipment across four looks', (rig, hero) => {
    // Read the shipped node names and atlas metadata. In particular the name
    // hero_swordmaster_body contains "sword", but it is the painted body.
    const bytes = fs.readFileSync(path.join(WEB_ROOT, 'public/models/actors', rig + '_heroic.glb'));
    const glb = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12))) as {
      nodes: { mesh?: number; name: string }[];
      meshes: { primitives: { material: number }[] }[];
      materials: { extras: Record<string, unknown> }[];
    };
    const source = glb.nodes.find(n => n.mesh !== undefined && n.name.endsWith('_body'))!;
    const atlas = new THREE.Texture();
    const original = new THREE.MeshStandardMaterial({ map: atlas });
    original.userData = glb.materials[glb.meshes[source.mesh!].primitives[0].material].extras;
    const geometry = new THREE.BufferGeometry();
    const scene = new THREE.Group();
    const model = new THREE.Mesh(geometry, original);
    model.name = source.name;
    scene.add(model);
    for (const node of glb.nodes) {
      if (node.mesh !== undefined || !node.name) continue;
      const bone = new THREE.Bone();
      bone.name = THREE.PropertyBinding.sanitizeNodeName(node.name);
      scene.add(bone);
    }
    const gear = new THREE.MeshStandardMaterial({ emissive: 0x83eac9, emissiveIntensity: 1.7 });
    gear.color.setRGB(0.10541, 0.23715, 0.71331);
    const item = new THREE.Group().add(new THREE.Mesh(geometry, gear));
    const lib = new GltfActorLibrary(getArtTheme('chiaroscuro'), 'base');
    Object.assign(lib, { templates: new Map([[rig + ':base', { scene, clips: new Map(), standardRig: true }]]) });
    const actor = lib.instantiate(rig, true, 1)!;
    const body = actor.materials[0];
    const shader = {
      uniforms: {}, vertexShader: '', fragmentShader: '#include <map_fragment>',
    } as Parameters<typeof body.onBeforeCompile>[0];
    body.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    const skins = getSkinsForClass(hero);
    const custom = skins.filter(s => s.source !== 'starter');
    const starter = skins.find(s => s.source === 'starter')!;
    try {
      expect(body.userData.isWeaponMat).toBe(false);
      expect(shader.uniforms.uDyeAmount.value).toBe(0);
      applyGltfActorSkin(actor, custom[0].id);
      const rightHand = rig === 'mage' ? 'weapon_arcane_staff' : rig === 'ranger' ? 'weapon_huntress_arrow' : 'weapon_charter_sword';
      const loadout = { rightHand, leftHand: null, isRangedArrow: rig === 'ranger' } as const;
      lib.syncActorWeapons(actor, loadout);
      expect(actor.mountedRight).toBeNull();
      Object.assign(lib.weapons, { templates: new Map([[loadout.rightHand, item]]) });
      lib.syncActorWeapons(actor, loadout);
      const mounted = actor.mountedRight!.materials[0];
      expect(mounted.userData.isWeaponMat).toBe(true);
      expect(mounted.color).toEqual(gear.color.clone().multiply(new THREE.Color(custom[0].weaponTintHex)));
      for (const skin of [...custom, custom[0], starter]) {
        applyGltfActorSkin(actor, skin.id);
        expect(body.map).toBe(atlas);
        expect(body.color).toEqual(original.color);
        expect(body.emissiveIntensity).toBe(0);
        expect(mounted.color).toEqual(gear.color.clone().multiply(new THREE.Color(skin.weaponTintHex)));
        expect(mounted.emissiveIntensity).toBe(1.7);
        if (skin === starter) {
          expect(shader.uniforms.uDyeAmount.value).toBe(0);
          expect(mounted.emissive.getHex()).toBe(gear.emissive.getHex());
        } else {
          expect(shader.uniforms.uDyeAmount.value).toBeGreaterThan(0);
          const dye = shader.uniforms.uDyePrimary.value as THREE.Color;
          const primary = new THREE.Color(skin.palette.primary);
          expect(dye.r / dye.g).toBeCloseTo(primary.r / primary.g);
          expect(dye.b / dye.g).toBeCloseTo(primary.b / primary.g);
          expect(mounted.emissive.getHex()).toBe(new THREE.Color(skin.emissiveHex).getHex());
        }
      }
    } finally {
      disposeGltfActorInstance(actor);
      lib.dispose();
      geometry.dispose();
      original.dispose();
      gear.dispose();
      atlas.dispose();
    }
  });

  it('exposes active chest lootingPlace and lootingIndex on player roster entries for teammate looting feedback', async () => {
    const arenaText = fs.readFileSync(
      path.join(WEB_ROOT, 'public', 'maps', 'sunken_vault.arena.json'),
      'utf8'
    );
    const quietArena = JSON.parse(arenaText);
    quietArena.spawns = [];

    const sim = await createWasmSimBridge({ nodeMode: true });
    sim.init(posesBundle);
    sim.loadLevel(JSON.stringify(quietArena));

    const heroId = sim.startRaid('player', 7070, [
      { kind: 'z_archer', team: 1, level: 'normal', name: '[BOT] Lyra', x: 2.0, z: -18.8, yawDeg: 0 },
    ]);
    const players0 = sim.getPlayers();
    const ally = players0.find((p) => p.actorId !== heroId)!;
    expect(ally).toBeDefined();

    // Open chest 0 (1.0, -0.5) as the hero and verify roster reports lootingPlace=CHEST, lootingIndex=0
    sim.teleportActor!(heroId, 1.0, 0.8);
    sim.pushRaidAction(heroId, RAID_OP.OPEN, RAID_PLACE.CHEST, 0, -1, -1, 0);
    sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    const heroRosterOpen = sim.getPlayers().find((p) => p.actorId === heroId)!;
    expect(heroRosterOpen.lootingPlace).toBe(RAID_PLACE.CHEST);
    expect(heroRosterOpen.lootingIndex).toBe(0);

    // Close chest -> lootingPlace resets to -1
    sim.pushRaidAction(heroId, RAID_OP.CLOSE, RAID_PLACE.CHEST, 0, -1, -1, 0);
    sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    const heroRosterClosed = sim.getPlayers().find((p) => p.actorId === heroId)!;
    expect(heroRosterClosed.lootingPlace).toBe(-1);
    expect(heroRosterClosed.lootingIndex).toBe(-1);

    // Step forward and confirm bot teammate [BOT] Lyra opens chest 2 (Vault Altar) and exposes lootingPlace=CHEST
    let sawAllyLooting = false;
    for (let t = 0; t < 180; t++) {
      sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
      const allyNow = sim.getPlayers().find((p) => p.actorId === ally.actorId);
      if (allyNow && allyNow.lootingPlace === RAID_PLACE.CHEST && allyNow.lootingIndex === 2) {
        sawAllyLooting = true;
        break;
      }
    }
    expect(sawAllyLooting).toBe(true);
  });
});
