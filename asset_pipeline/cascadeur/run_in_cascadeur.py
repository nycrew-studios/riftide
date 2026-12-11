"""Regenerate the downed / revive / drink clips with a running Cascadeur (script server on 127.0.0.1:8765).

    python3 asset_pipeline/cascadeur/run_in_cascadeur.py            # rig + author + export FBX (needs Cascadeur)
    python3 asset_pipeline/cascadeur/run_in_cascadeur.py --export-only  # re-time + export the saved scene, no solve
    python3 asset_pipeline/cascadeur/merge_clips.py                 # retarget the FBX into the shipped GLBs

Steps: Blender turns knight_heroic.glb into a rest-pose FBX, Cascadeur imports and quick-rigs it in a new tab
(rig_in_cascadeur.py), keys the poses.py clips with auto posing (author_in_cascadeur.py), saves the scene to
asset_pipeline/assets/char_swordmaster_ai/source/downed_revive.casc and exports downed_revive.fbx next to it.
"""
from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
SERVER = "http://127.0.0.1:8765"
SRC = REPO / "asset_pipeline/assets/char_swordmaster_ai/source"
REST_FBX = SRC / "knight_heroic_rest.fbx"
SCENE = SRC / "downed_revive.casc"
CLIPS_FBX = SRC / "downed_revive.fbx"
LAYOUT = SRC / "downed_revive_layout.json"


def _call(path: str, body: dict | None = None, timeout: float = 620) -> dict:
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(SERVER + path, data=data, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode())


def run(code: str, args: dict | None = None, timeout: int = 600) -> dict:
    res = _call("/run", {"code": code, "args": args or {}, "timeout": timeout})
    while res.get("pending") or res.get("status") in ("queued", "running"):
        time.sleep(2)
        res = _call(f"/result/{res['job']}")
    if not res.get("ok"):
        raise SystemExit(f"Cascadeur script failed: {res.get('error') or res.get('errors')}")
    return res


def main() -> int:
    try:
        health = _call("/health", timeout=5)
    except OSError as exc:
        print(f"Cascadeur script server is not reachable at {SERVER}: {exc}", file=sys.stderr)
        return 2
    print("cascadeur", health.get("version"), "server", health.get("server_version"))

    if "--rerig" in sys.argv or not SCENE.exists():
        # Fresh rig. Cascadeur 2026.3 crashed once running the quick rig a second time in one process: prefer
        # reopening the saved scene (the default) unless the source GLB's skeleton changed.
        glb = REPO / "web/public/models/actors/knight_heroic.glb"
        subprocess.run(["blender", "-b", "--factory-startup", "-P", str(HERE / "glb_to_fbx.py"), "--",
                        str(glb), str(REST_FBX)], check=True, stdout=subprocess.DEVNULL)
        run("sm = app.get_scene_manager()\nsm.set_current_scene(sm.create_application_scene())\nresult = True")
        print("rig:", run((HERE / "rig_in_cascadeur.py").read_text(), {"fbx": str(REST_FBX)})["result"])
    else:
        opened = run("result = app.get_data_source_manager().load_scene(ARGS['p'])", {"p": str(SCENE)})
        if not opened.get("result"):
            raise SystemExit(f"could not open {SCENE}")
        print("reopened", SCENE.name)
    if "--export-only" in sys.argv:
        out = run((HERE / "export_in_cascadeur.py").read_text(), {
            "repo": str(REPO), "scene_out": str(SCENE), "fbx_out": str(CLIPS_FBX)})
        print("export:", out["result"])
        return 0
    out = run((HERE / "author_in_cascadeur.py").read_text(), {
        "repo": str(REPO), "scene_out": str(SCENE), "fbx_out": str(CLIPS_FBX), "layout_out": str(LAYOUT)})
    print("author:", out["result"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
