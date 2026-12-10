import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { applyGltfActorSkin, type GltfActorInstance } from '../src/actors/gltfActors';
import { createWasmSimBridge } from '../src/sim/wasmBridge';
import { RAID_OP, RAID_PLACE } from '../src/sim/types';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import { COSMETIC_SKINS, getSkinsForClass, resolveEquippedSkinId } from '../src/meta/skinsCatalog';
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

    // Locked relic skin cannot be equipped until unlocked
    const eqLocked = backend.equipSkin('sword:gilded_warden');
    expect(eqLocked.ok).toBe(false);

    // Unlocking deducts gold and equips without changing stats or gearScore
    const goldBefore = backend.getSnapshot().save.gold;
    const unlock = backend.unlockSkin('sword:gilded_warden');
    expect(unlock.ok).toBe(true);
    expect(backend.getSnapshot().save.gold).toBe(goldBefore - 350);
    expect(backend.getSnapshot().save.equippedSkins.sword).toBe('sword:gilded_warden');
    expect(backend.getSnapshot().stats).toEqual(statsBefore);

    // Persistence across reloads
    const reloaded = new LocalMetaBackend(catalog, storage);
    expect(resolveEquippedSkinId('sword', reloaded.getSnapshot().save.equippedSkins)).toBe(
      'sword:gilded_warden'
    );
    expect(reloaded.getSnapshot().save.unlockedSkins).toContain('sword:gilded_warden');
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
