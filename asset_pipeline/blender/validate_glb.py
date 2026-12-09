"""Pure-Python GLB 2.0 structural, bounds, ORM binding, and budget validator."""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path
from typing import Any


def parse_glb_json(glb_path: Path) -> tuple[dict[str, Any], bytes]:
    data = glb_path.read_bytes()
    if len(data) < 20:
        raise ValueError("GLB file shorter than 20 bytes")
    magic, version, length = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF" or version != 2:
        raise ValueError(f"Invalid GLB header: magic={magic!r}, version={version}")
    if length != len(data):
        raise ValueError(f"GLB header length {length} != file size {len(data)}")

    chunk_len, chunk_type = struct.unpack_from("<I4s", data, 12)
    if chunk_type != b"JSON":
        raise ValueError(f"First chunk is {chunk_type!r}, expected b'JSON'")
    json_bytes = data[20 : 20 + chunk_len]
    gltf = json.loads(json_bytes.decode("utf-8"))

    bin_offset = 20 + chunk_len
    bin_blob = b""
    if bin_offset + 8 <= len(data):
        bin_len, bin_type = struct.unpack_from("<I4s", data, bin_offset)
        if bin_type == b"BIN\x00":
            bin_blob = data[bin_offset + 8 : bin_offset + 8 + bin_len]
    return gltf, bin_blob


def validate_glb_asset(
    glb_path: Path,
    *,
    target_dims_m: list[float] | None = None,
    lod0_ceiling: int | None = None,
    expected_families: list[str] | None = None,
    license_status: str | None = None,
    require_rig: bool = False,
    require_textures: bool = True,
    max_primitives: int | None = None,
    check_ground_pivot: bool = True,
) -> dict[str, Any]:
    errors: list[str] = []
    warnings: list[str] = []

    if not glb_path.is_file():
        return {"status": "failed", "errors": [f"Missing GLB: {glb_path}"], "warnings": []}

    gltf, _ = parse_glb_json(glb_path)
    meshes = gltf.get("meshes", [])
    accessors = gltf.get("accessors", [])
    materials = gltf.get("materials", [])
    nodes = gltf.get("nodes", [])
    textures = gltf.get("textures", [])
    images = gltf.get("images", [])

    if not meshes:
        errors.append("No meshes in GLB")

    # Validate node transforms are finite
    for idx, node in enumerate(nodes):
        for key in ("translation", "rotation", "scale", "matrix"):
            vals = node.get(key)
            if vals and not all(math.isfinite(float(v)) for v in vals):
                errors.append(f"Node {idx} has non-finite {key}")

    total_tris = 0
    total_verts = 0
    total_primitives = 0
    has_uv0 = True
    has_normals = True
    bmin = [1e9, 1e9, 1e9]
    bmax = [-1e9, -1e9, -1e9]

    for m in meshes:
        for prim in m.get("primitives", []):
            total_primitives += 1
            attrs = prim.get("attributes", {})
            pos_idx = attrs.get("POSITION")
            if pos_idx is None:
                errors.append(f"Mesh '{m.get('name')}' primitive missing POSITION")
                continue
            pos_acc = accessors[pos_idx]
            total_verts += int(pos_acc.get("count", 0))
            if "min" in pos_acc and "max" in pos_acc:
                for i in range(3):
                    val_min = float(pos_acc["min"][i])
                    val_max = float(pos_acc["max"][i])
                    if not (math.isfinite(val_min) and math.isfinite(val_max)):
                        errors.append("Non-finite vertex bounds")
                    bmin[i] = min(bmin[i], val_min)
                    bmax[i] = max(bmax[i], val_max)
            if "NORMAL" not in attrs:
                has_normals = False
            if "TEXCOORD_0" not in attrs:
                has_uv0 = False

            indices_idx = prim.get("indices")
            if indices_idx is not None:
                idx_acc = accessors[indices_idx]
                total_tris += int(idx_acc.get("count", 0)) // 3
            else:
                total_tris += int(pos_acc.get("count", 0)) // 3

    if total_tris <= 0:
        errors.append("Zero triangles")
    if not has_normals:
        errors.append("Missing vertex NORMAL attribute")
    if not has_uv0:
        errors.append("Missing TEXCOORD_0 UV attribute")

    if max_primitives is not None and total_primitives > max_primitives:
        errors.append(f"Primitive/draw-call count {total_primitives} exceeds budget {max_primitives}")

    # glTF is Y-up: X=width, Y=height, Z=depth
    size_gltf = [round(bmax[i] - bmin[i], 3) for i in range(3)]
    min_y = round(bmin[1], 3)
    center_x = round((bmin[0] + bmax[0]) * 0.5, 3)
    center_z = round((bmin[2] + bmax[2]) * 0.5, 3)

    if check_ground_pivot and abs(min_y) > 0.06:
        warnings.append(f"Ground pivot min_y={min_y}m deviates from 0.0m")
    if check_ground_pivot and (abs(center_x) > 0.15 or abs(center_z) > 0.15):
        warnings.append(f"Horizontal pivot center=({center_x}, {center_z})m off-center")

    if lod0_ceiling is not None and total_tris > int(lod0_ceiling * 1.15):
        warnings.append(f"Triangle count {total_tris} exceeds LOD0 ceiling {lod0_ceiling}")

    if target_dims_m is not None:
        # Manifest dims are [W (X), D (Z), H (Y)]
        target_gltf = [target_dims_m[0], target_dims_m[2], target_dims_m[1]]
        for axis_name, meas, targ in zip(("X(width)", "Y(height)", "Z(depth)"), size_gltf, target_gltf):
            if targ > 0 and abs(meas - targ) / targ > 0.35:
                warnings.append(f"{axis_name} measured {meas}m vs target {targ}m")

    # Material & ORM texture binding verification
    mat_details = []
    found_families = set()
    for mat in materials:
        pbr = mat.get("pbrMetallicRoughness", {})
        extras = mat.get("extras", {})
        fam = extras.get("material_family")
        if fam:
            found_families.add(fam)
        has_base = "baseColorTexture" in pbr
        has_mr = "metallicRoughnessTexture" in pbr
        has_occ = "occlusionTexture" in mat
        has_norm = "normalTexture" in mat
        orm_shared = (
            has_mr
            and has_occ
            and pbr["metallicRoughnessTexture"].get("index") == mat["occlusionTexture"].get("index")
        )
        if require_textures:
            if not has_base:
                errors.append(f"Material '{mat.get('name')}' missing baseColorTexture")
            if not has_mr:
                errors.append(f"Material '{mat.get('name')}' missing metallicRoughnessTexture")
            if not has_occ:
                warnings.append(f"Material '{mat.get('name')}' missing occlusionTexture binding")
        mat_details.append(
            {
                "name": mat.get("name"),
                "material_family": fam,
                "has_baseColor": has_base,
                "has_metallicRoughness": has_mr,
                "has_occlusion": has_occ,
                "orm_packed_shared_texture": orm_shared,
                "has_normal": has_norm,
                "has_emissive": "emissiveTexture" in mat,
            }
        )

    if expected_families:
        missing = [f for f in expected_families if f not in found_families]
        if missing:
            errors.append(f"Missing glTF material_family extras: {missing}")

    if not license_status:
        warnings.append("Missing license_status metadata")

    # Character rig & animation validation when require_rig=True
    skins = gltf.get("skins", [])
    animations = gltf.get("animations", [])
    anim_names = [a.get("name", "") for a in animations]
    node_names = {n.get("name", "") for n in nodes}
    if require_rig:
        if not skins:
            errors.append("Character GLB missing glTF skins (not rigged)")
        if "handslot.r" not in node_names:
            errors.append("Character GLB missing handslot.r socket node")
        if "handslot.l" not in node_names:
            errors.append("Character GLB missing handslot.l socket node")
        for req_clip in ("Idle", "Running_A", "1H_Melee_Attack_Slice_Horizontal", "Dodge_Forward", "Hit_A", "Death_A"):
            if req_clip not in anim_names:
                errors.append(f"Character GLB missing required animation clip: {req_clip}")

    return {
        "status": "passed" if not errors else "failed",
        "errors": errors,
        "warnings": warnings,
        "triangles": total_tris,
        "vertices": total_verts,
        "primitives_count": total_primitives,
        "materials_count": len(materials),
        "textures_count": len(textures),
        "images_count": len(images),
        "skins_count": len(skins),
        "animations_count": len(animations),
        "bounds_gltf_xyz_m": size_gltf,
        "pivot_min_y_m": min_y,
        "pivot_center_xz_m": [center_x, center_z],
        "bytes": glb_path.stat().st_size,
        "materials": mat_details,
    }
