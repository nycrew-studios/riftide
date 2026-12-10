"""QA helper: list skin joints (name + parent) and clip names/durations of actor GLBs (read-only).

Usage: python tools/qa_anim_list_bones.py [glb ...]
"""

from __future__ import annotations

import json
import os
import struct
import sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "public", "models", "actors"))
DEFAULTS = ["knight_heroic.glb", "sentinel_riven.glb", "caitlyn.glb", "final_boss_veigar.glb", "skeleton_minion.glb", "barbarian.glb"]


def read_gltf_json(path: str) -> dict:
    with open(path, "rb") as f:
        magic, _version, _length = struct.unpack("<III", f.read(12))
        assert magic == 0x46546C67, f"{path} is not a GLB"
        chunk_len, chunk_type = struct.unpack("<II", f.read(8))
        assert chunk_type == 0x4E4F534A
        return json.loads(f.read(chunk_len))


def main() -> None:
    names = sys.argv[1:] or DEFAULTS
    for name in names:
        path = name if os.path.isabs(name) else os.path.join(ROOT, name)
        g = read_gltf_json(path)
        nodes = g["nodes"]
        parent = {}
        for i, nd in enumerate(nodes):
            for c in nd.get("children", []):
                parent[c] = i
        skins = g.get("skins", [])
        joints = skins[0]["joints"] if skins else []
        print(f"=== {os.path.basename(path)}: {len(joints)} joints")
        print("  joints: " + ", ".join(
            f"{nodes[j].get('name', '?')}<{nodes[parent[j]].get('name', '?') if j in parent else '-'}" for j in joints
        ))
        acc = g.get("accessors", [])
        clips = []
        for a in g.get("animations", []):
            dur = 0.0
            for s in a["samplers"]:
                dur = max(dur, (acc[s["input"]].get("max") or [0.0])[0])
            clips.append(f"{a.get('name', '?')}({dur:.2f}s)")
        print("  clips: " + ", ".join(clips))


if __name__ == "__main__":
    main()
