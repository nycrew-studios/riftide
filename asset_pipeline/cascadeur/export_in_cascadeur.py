"""Runs INSIDE Cascadeur (sent by run_in_cascadeur.py --export-only): re-times the keyed scene and exports the joints.

No auto posing: it sets every interval between the poses.py key frames to CLAMPED_BEZIER (plain BEZIER overshot the
standing -> lying drops, putting the hips 24 cm under the floor in Down_Being_Revived), saves the .casc and exports
the joints FBX. author_in_cascadeur.py runs the same step after solving.

ARGS: {"repo": <repo root>, "scene_out": <.casc path>, "fbx_out": <fbx path>}
Globals from the script server: scene, view, ps, csc, app, np, ARGS.
"""
import importlib
import sys

sys.path.insert(0, ARGS["repo"] + "/asset_pipeline/cascadeur")
import poses  # noqa: E402

importlib.reload(poses)

L = csc.layers.layer
lv = scene.layers_viewer()
clips = poses.layout()
last = max(start + length for _, _, start, length, _ in clips) + poses.GAP
key_frames = sorted({f for *_, keys in clips for f, _ in keys} | {0, last})
layer_ids = [lid for lid in lv.all_layer_ids() if lv.layer(lid) is not None]
changed = 0


def clamp(model, update, su, sess):
    global changed
    le = model.layers_editor()

    def to_clamped(section):
        section.interval.interpolation = L.Interpolation.CLAMPED_BEZIER

    for lid in layer_ids:
        for f in key_frames[:-1]:
            try:
                le.change_section(f, lid, to_clamped)
                changed += 1
            except Exception:
                pass


scene.modify_update_with_session("Riftide: clamped bezier intervals", clamp)
view.save(ARGS["scene_out"])
app.get_tools_manager().get_tool("FbxSceneLoader").get_fbx_loader(view).export_joints(ARGS["fbx_out"])
result = {"last": last, "keys": len(key_frames), "sections_changed": changed}
