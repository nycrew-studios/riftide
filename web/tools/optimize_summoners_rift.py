"""Build web-optimized Default Summoner's Rift GLB + copy structure GLBs for Riftide.

Combines:
- Geometry & EXT_meshopt_compression / KHR_mesh_quantization chunks from map11-base-srx.overview.glb
  (169,221 tris across 118 clean spatial chunks -> fast WebGL frustum culling).
- Crisp 512x512 WebP textures from map11-base-srx.desktop.glb (1:1 identical material/image indices).
- Drops unrelated Sodapop prop kit (leaving all 25 exact non-overlapping A1..E5 Summoner's Rift tiles).
- Aligns world root:
    * Scale: SR_SCALE = 0.013 (Mid Lane ~15.6m wide, full Rift ~192m x 192m)
    * Origin: Mid Lane center (-7400, 43.8, 7400) -> (0, 0, 0)
    * Rotation: 180 deg around Y (Order Blue Base = SW, Chaos Red Base = NE,
      Baron Pit = NW, Dragon Pit = SE)
- Also copies the 6 canonical Default Summoner's Rift structure GLBs (Order/Chaos Turret,
  Inhibitor, Nexus) into web/public/models/maps/structures/.
"""

from __future__ import annotations

import json
import os
import shutil
import struct
import sys

SR_SRC_DIR = r"C:\Users\Hiran\Downloads\sr_default"
DEFAULT_OVERVIEW = os.path.join(SR_SRC_DIR, "map11-base-srx.overview.glb")
DEFAULT_DESKTOP = os.path.join(SR_SRC_DIR, "map11-base-srx.desktop.glb")
MAPS_OUT_DIR = os.path.normpath(
    os.path.join(os.path.dirname(__file__), "..", "public", "models", "maps")
)
DEFAULT_DST = os.path.join(MAPS_OUT_DIR, "summoners_rift_default.glb")
STRUCTURES_DST_DIR = os.path.join(MAPS_OUT_DIR, "structures")

STRUCTURE_FILES = [
    "turret_order.glb",
    "turret_chaos.glb",
    "inhibitor_order.glb",
    "inhibitor_chaos.glb",
    "nexus_order.glb",
    "nexus_chaos.glb",
]

SR_SCALE = 0.013
SR_CENTER_X = -7400.0
SR_GROUND_Y = 43.8
SR_CENTER_Z = 7400.0


def read_glb(path: str) -> tuple[dict, bytes]:
    with open(path, "rb") as f:
        magic, ver, _ = struct.unpack("<4sII", f.read(12))
        if magic != b"glTF" or ver != 2:
            raise ValueError(f"Not a glTF 2.0 GLB: {path}")
        jlen, jtype = struct.unpack("<II", f.read(8))
        if jtype != 0x4E4F534A:
            raise ValueError("Missing JSON chunk")
        gltf = json.loads(f.read(jlen).decode("utf-8"))
        blen, btype = struct.unpack("<II", f.read(8))
        if btype != 0x004E4942:
            raise ValueError("Missing BIN chunk")
        bin_data = f.read(blen)
    return gltf, bin_data


def build_default_summoners_rift(overview_path: str, desktop_path: str, dst_path: str) -> None:
    ov_json, ov_bin = read_glb(overview_path)
    dk_json, dk_bin = read_glb(desktop_path)

    if len(ov_json["images"]) != len(dk_json["images"]):
        raise RuntimeError(
            f"Image count mismatch: overview={len(ov_json['images'])}, desktop={len(dk_json['images'])}"
        )

    kept_mesh_nodes: set[int] = set()
    dropped_names: list[str] = []
    for ni, nd in enumerate(ov_json["nodes"]):
        if "mesh" not in nd:
            continue
        short = nd.get("name", "").split("/")[-1]
        if short.startswith("Sodapop_"):
            dropped_names.append(short)
            continue
        kept_mesh_nodes.add(ni)

    root_children = ov_json["nodes"][0].get("children", [])
    ov_json["nodes"][0]["children"] = [c for c in root_children if c in kept_mesh_nodes]

    used_meshes = {ov_json["nodes"][ni]["mesh"] for ni in kept_mesh_nodes}
    used_accessors: set[int] = set()
    used_mats: set[int] = set()
    for mi in used_meshes:
        for prim in ov_json["meshes"][mi]["primitives"]:
            if "indices" in prim:
                used_accessors.add(prim["indices"])
            for acc_idx in prim["attributes"].values():
                used_accessors.add(acc_idx)
            if "material" in prim:
                used_mats.add(prim["material"])

    used_bvs: set[int] = set()
    for acc_idx in used_accessors:
        bv_idx = ov_json["accessors"][acc_idx].get("bufferView")
        if bv_idx is not None:
            used_bvs.add(bv_idx)

    used_imgs: set[int] = set()
    for mat_idx in used_mats:
        mat = ov_json["materials"][mat_idx]
        tex_info = mat.get("pbrMetallicRoughness", {}).get("baseColorTexture")
        if tex_info is not None:
            tex = ov_json["textures"][tex_info["index"]]
            if "source" in tex:
                used_imgs.add(tex["source"])
            webp_ext = tex.get("extensions", {}).get("EXT_texture_webp")
            if webp_ext and "source" in webp_ext:
                used_imgs.add(webp_ext["source"])

    ov_img_bvs = {im["bufferView"] for im in ov_json["images"]}
    used_img_bvs = {ov_json["images"][ii]["bufferView"] for ii in used_imgs}

    new_bin = bytearray()

    def append_bytes(data: bytes) -> tuple[int, int]:
        while len(new_bin) % 4 != 0:
            new_bin.append(0)
        off = len(new_bin)
        new_bin.extend(data)
        return off, len(data)

    new_bvs: list[dict] = []
    for bv_idx, bv in enumerate(ov_json["bufferViews"]):
        if bv_idx in ov_img_bvs or bv_idx not in used_bvs:
            new_bvs.append({"buffer": 0, "byteOffset": 0, "byteLength": 0})
            continue

        bv_copy = json.loads(json.dumps(bv))
        ext = bv_copy.get("extensions", {}).get("EXT_meshopt_compression")
        if ext is not None:
            src_off = ext.get("byteOffset", 0)
            src_len = ext["byteLength"]
            new_off, _ = append_bytes(ov_bin[src_off : src_off + src_len])
            ext["byteOffset"] = new_off
            ext["buffer"] = 0
            if "byteOffset" in bv_copy and bv_copy.get("byteLength", 0) > 0:
                bv_copy["byteOffset"] = 0
        else:
            src_off = bv_copy.get("byteOffset", 0)
            src_len = bv_copy["byteLength"]
            new_off, _ = append_bytes(ov_bin[src_off : src_off + src_len])
            bv_copy["byteOffset"] = new_off
            bv_copy["buffer"] = 0
        new_bvs.append(bv_copy)

    img_bytes_total = 0
    for im_idx, ov_im in enumerate(ov_json["images"]):
        target_bv_idx = ov_im["bufferView"]
        if target_bv_idx not in used_img_bvs:
            continue
        dk_im = dk_json["images"][im_idx]
        dk_bv = dk_json["bufferViews"][dk_im["bufferView"]]
        dk_off = dk_bv.get("byteOffset", 0)
        dk_len = dk_bv["byteLength"]
        raw = dk_bin[dk_off : dk_off + dk_len]
        new_off, new_len = append_bytes(raw)
        img_bytes_total += new_len

        new_bvs[target_bv_idx] = {
            "buffer": 0,
            "byteOffset": new_off,
            "byteLength": new_len,
        }
        ov_im["mimeType"] = dk_im.get("mimeType", "image/webp")

    for mat in ov_json.get("materials", []):
        mat.pop("extras", None)
    for nd in ov_json.get("nodes", []):
        nd.pop("extras", None)

    root_idx = len(ov_json["nodes"])
    ov_json["nodes"].append(
        {
            "name": "SummonersRift_Default_WorldRoot",
            "translation": [
                round(SR_SCALE * SR_CENTER_X, 5),
                round(-SR_SCALE * SR_GROUND_Y, 5),
                round(SR_SCALE * SR_CENTER_Z, 5),
            ],
            "rotation": [0.0, 1.0, 0.0, 0.0],
            "scale": [SR_SCALE, SR_SCALE, SR_SCALE],
            "children": list(ov_json["scenes"][0]["nodes"]),
        }
    )
    ov_json["scenes"][0]["nodes"] = [root_idx]

    while len(new_bin) % 4 != 0:
        new_bin.append(0)

    ov_json["bufferViews"] = new_bvs
    ov_json["buffers"] = [{"byteLength": len(new_bin)}]
    ov_json["asset"]["generator"] = "riftide-optimize-summoners-rift-default"

    json_bytes = json.dumps(ov_json, separators=(",", ":")).encode("utf-8")
    while len(json_bytes) % 4 != 0:
        json_bytes += b" "

    total_len = 12 + 8 + len(json_bytes) + 8 + len(new_bin)
    os.makedirs(os.path.dirname(dst_path), exist_ok=True)
    with open(dst_path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(new_bin), 0x004E4942))
        f.write(new_bin)

    os.makedirs(STRUCTURES_DST_DIR, exist_ok=True)
    total_struct_kb = 0.0
    for sf in STRUCTURE_FILES:
        src_s = os.path.join(SR_SRC_DIR, sf)
        dst_s = os.path.join(STRUCTURES_DST_DIR, sf)
        shutil.copy2(src_s, dst_s)
        total_struct_kb += os.path.getsize(dst_s) / 1024.0

    # Remove old bloom GLB so we don't keep unused 10MB files around
    old_bloom = os.path.join(MAPS_OUT_DIR, "summoners_rift_bloom.glb")
    if os.path.exists(old_bloom):
        os.remove(old_bloom)

    dk_mb = os.path.getsize(desktop_path) / (1024 * 1024)
    dst_mb = os.path.getsize(dst_path) / (1024 * 1024)
    print(f"[OK] Built Default Summoner's Rift GLB -> {dst_path}")
    print(f"     Meshes: {len(kept_mesh_nodes)} kept ({len(dropped_names)} dropped)")
    print(f"     Size: {dk_mb:.2f} MB (desktop) -> {dst_mb:.2f} MB ({100*(1 - dst_mb/dk_mb):.1f}% smaller!)")
    print(
        f"     JSON: {len(json_bytes)/1024:.1f} KB | Geo: {(len(new_bin)-img_bytes_total)/1024/1024:.2f} MB | "
        f"512x512 WebP Tex: {img_bytes_total/1024/1024:.2f} MB"
    )
    print(f"[OK] Copied {len(STRUCTURE_FILES)} structures -> {STRUCTURES_DST_DIR} ({total_struct_kb:.1f} KB total)")


if __name__ == "__main__":
    ov_arg = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_OVERVIEW
    dk_arg = sys.argv[2] if len(sys.argv) > 2 else DEFAULT_DESKTOP
    dst_arg = sys.argv[3] if len(sys.argv) > 3 else DEFAULT_DST
    build_default_summoners_rift(ov_arg, dk_arg, dst_arg)
