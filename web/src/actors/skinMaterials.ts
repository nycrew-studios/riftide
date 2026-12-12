import * as THREE from 'three';
import { getSkinById } from '../meta/skinsCatalog';
import { setAtlasPalette } from './actorPalette';

/** SPEC-0021 AC-74. Record the theme-adjusted material once, before skin or combat effects. */
export function rememberSkinMaterial(mat: THREE.MeshStandardMaterial, isWeapon: boolean): void {
  const data = mat.userData;
  // Hex alone clips bright linear colours and loses dark painted values on round trips.
  data.origColorLinear = mat.color.toArray();
  data.origColorHex = mat.color.getHex();
  data.isWeaponMat = isWeapon;
  const emission = data.baseEmissiveHex ?? mat.emissive.getHex();
  data.hasBakedEmissive = Boolean(mat.emissiveMap || emission !== 0);
  data.origEmissiveHex = data.hasBakedEmissive ? emission : 0;
  data.origEmissiveIntensity = data.hasBakedEmissive
    ? (data.baseEmissiveIntensity ?? mat.emissiveIntensity)
    : 0;
}

/** Equipment can finish loading after the body. Recolour just the new materials on attachment. */
export function applySkinMaterials(materials: THREE.MeshStandardMaterial[], skinId: string): void {
  const skin = skinId.endsWith(':default') ? undefined : getSkinById(skinId);
  const bodyTint = new THREE.Color(skin?.bodyTintHex ?? '#ffffff');
  const weaponTint = new THREE.Color(skin?.weaponTintHex ?? '#ffffff');
  const glow = skin ? new THREE.Color(skin.emissiveHex).getHex() : 0;

  for (const mat of materials) {
    const data = mat.userData;
    if (data.origColorLinear) mat.color.fromArray(data.origColorLinear);
    else mat.color.setHex(data.origColorHex ?? mat.color.getHex());
    if (data.isWeaponMat) mat.color.multiply(weaponTint);
    else if (!setAtlasPalette(mat, skin?.palette)) mat.color.multiply(bodyTint);

    const originalIntensity = data.origEmissiveIntensity ?? 0;
    const accent = data.isWeaponMat && skin && skin.emissiveBoost > 0.15;
    const baked = data.hasBakedEmissive && originalIntensity > 0.5;
    data.baseEmissiveHex = skin && (accent || baked) ? glow : (data.origEmissiveHex ?? 0);
    data.baseEmissiveIntensity = accent && skin
      ? Math.max(originalIntensity, skin.emissiveBoost * 0.45)
      : originalIntensity;
    mat.emissive.setHex(data.baseEmissiveHex);
    mat.emissiveIntensity = data.baseEmissiveIntensity;
  }
}
