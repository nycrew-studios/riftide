"""List skeleton joint counts and animation clips (name, duration, keyframe counts, interpolation) of actor GLBs.

Usage: python tools/inspect_glb_clips.py [glb ...]   (defaults to the three Base hero GLBs + skeleton minion)
"""

from __future__ import annotations

import json
import os
import struct
import sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "public", "models", "actors"))
DEFAULTS = ["knight_heroic.glb", "ranger_heroic.glb", "mage_heroic.glb", "skeleton_minion.glb"]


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
        acc = g.get("accessors", [])
        skins = g.get("skins", [])
        joints = len(skins[0]["joints"]) if skins else 0
        print(f"=== {os.path.basename(path)}: {joints} joints, {len(g.get('animations', []))} clips")
        for a in g.get("animations", []):
            dur = 0.0
            max_keys = 0
            min_keys = 10**9
            interps = set()
            for s in a["samplers"]:
                inp = acc[s["input"]]
                dur = max(dur, (inp.get("max") or [0.0])[0])
                max_keys = max(max_keys, inp["count"])
                min_keys = min(min_keys, inp["count"])
                interps.add(s.get("interpolation", "LINEAR"))
            print(
                f"  {a.get('name', '?'):32s} dur={dur:5.2f}s channels={len(a['channels']):3d} "
                f"keys={min_keys}-{max_keys} interp={'/'.join(sorted(interps))}"
            )


if __name__ == "__main__":
    main()
