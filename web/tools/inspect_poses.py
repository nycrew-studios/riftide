"""Print the actor kinds (radii, base kind), raid presets and chest tables the map authoring tools rely on."""

from __future__ import annotations

import json
import os

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", ".."))


def load(name: str):
    with open(os.path.join(ROOT, "poses", name), encoding="utf-8") as f:
        return json.load(f)


def main() -> None:
    kinds = load("actors.json")["kinds"]

    def resolve(kind, getter):
        seen = set()
        while kind and kind not in seen:
            seen.add(kind)
            entry = kinds.get(kind)
            if entry is None:
                return None
            v = getter(entry)
            if v is not None:
                return v
            kind = entry.get("base")
        return None

    print("--- actor kinds")
    for k, e in kinds.items():
        push = resolve(k, lambda x: (x.get("pushbox") or {}).get("radius"))
        hurt = resolve(k, lambda x: (x.get("hurtbox") or {}).get("radius"))
        scale = e.get("scale", 1.0)
        extra = [x for x in e.keys() if x not in ("base", "scale", "pushbox", "hurtbox")][:8]
        print(f"{k:24s} base={str(e.get('base')):16s} scale={scale} push={push} hurt={hurt} keys={extra}")

    raid = load("raid.json")
    print("--- raid.json keys:", list(raid.keys()))
    for key in ("presets", "seam", "seams", "bots"):
        if key in raid:
            print(f"[{key}]", json.dumps(raid[key])[:1400])

    print("--- chest tables:", list(load("items.json")["tables"].keys()))


if __name__ == "__main__":
    main()
