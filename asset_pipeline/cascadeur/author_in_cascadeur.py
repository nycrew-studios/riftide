"""Runs INSIDE Cascadeur (sent by run_in_cascadeur.py): keys the poses.py clips on the rigged swordmaster scene.

For every key frame of every clip it keys all rig layers, then, in one csc.domain.Strategy through the
AutoPosingTool processor, locks the controllers poses.py names and writes their positions; AutoPosingTool solves
the unlocked ones (elbows, knees, spine, neck, clavicles). Intervals are set to CLAMPED_BEZIER (plain BEZIER overshoots the standing -> lying drops), the scene is saved, and the
joints are exported to FBX for merge_clips.py.

ARGS: {"repo": <repo root>, "scene_out": <.casc path>, "fbx_out": <fbx path>, "layout_out": <json path>}
Globals from the script server: scene, view, ps, csc, app, np, ARGS.
"""
import importlib
import json
import sys

sys.path.insert(0, ARGS["repo"] + "/asset_pipeline/cascadeur")
import poses  # noqa: E402

importlib.reload(poses)

L = csc.layers.layer
E = csc.domain.EntityDataType
lv = scene.layers_viewer()
ed = app.get_tools_manager().get_tool("AutoPosingTool").editor(view)

ent = {}
for o in ps.get_scene_objects():
    e = ed.entity_id(o.handle)
    if e is not None and o.name not in ent:
        ent[o.name] = e
for _dc in ("direction_controller_chest", "direction_controller_head", "direction_controller_pelvis"):
    ent[_dc] = csc.domain.get_entity3d_id_by_path(scene, csc.model.PathName(_dc, ["auto_posing (0)"]))

clips = poses.layout()
last = max(start + length for _, _, start, length, _ in clips) + poses.GAP
key_frames = sorted({f for *_, keys in clips for f, _ in keys} | {0, last})
layer_ids = [lid for lid in lv.all_layer_ids() if lv.layer(lid) is not None]


def extend_and_key(model, update, su, sess):
    le = model.layers_editor()
    for lid in layer_ids:
        try:
            le.set_section(L.Section(), last, lid)
        except Exception:
            pass  # folders have no sections
    model.fit_animation_size_by_layers()
    for lid in layer_ids:
        for f in key_frames:
            try:
                le.set_fixed_interpolation_or_key_if_need(lid, f, True)
            except Exception:
                pass


scene.modify_update_with_session("Riftide: key downed/revive frames", extend_and_key)
b = view.animation_boundary()
b.last_frame = last
b.last_visible_frame = last

targets_by_frame = {}
for name, loop, start, length, keys in clips:
    for f, pose in keys:
        targets_by_frame[f] = poses.solve_targets(pose)

missing = sorted({n for t in targets_by_frame.values() for n in t if n not in ent})
if missing:
    raise RuntimeError(f"controllers not in the scene: {missing}")


def write(*a):
    frame = a[-1]
    t = targets_by_frame.get(frame)
    if not t:
        return
    sess = strategy.find_session()
    for n, v in t.items():
        csc.domain.store_entity_data(sess, ent[n], E.Locked, True, frame)
        csc.domain.store_entity_data(sess, ent[n], E.Position, np.asarray(v, np.float32), frame)


frames = sorted(targets_by_frame)
# One auto-posing solve only relaxes part of the way toward far targets (a lying pose from a standing one), so solve
# again until every locked point is within TOL cm of its target or MAX_PASSES is reached.
TOL, MAX_PASSES = 0.5, 14
report = {}
for _pass in range(MAX_PASSES):
    # One strategy per key frame: a strategy given many frames solved only the first eight of them.
    for f in frames:
        strategy = csc.domain.Strategy(scene, "Riftide: auto-pose downed/revive keys")
        strategy.activate()
        try:
            strategy.commit(write, [f], ent["hips_MainPoint"])
        except Exception:
            strategy.rollback()
            raise
    worst = 0.0
    for f in frames:
        for n, v in targets_by_frame[f].items():
            if n.startswith("direction_controller"):
                continue
            got = np.array(csc.domain.get_entity_data(scene, ent[n], E.Position, f)).ravel()
            err = float(np.linalg.norm(got - v))
            if err > worst:
                worst = err
                report = {"frame": f, "controller": n, "error_cm": round(err, 2), "passes": _pass + 1}
    if worst < TOL:
        break


def smooth(model, update, su, sess):
    le = model.layers_editor()

    def to_bezier(section):
        section.interval.interpolation = L.Interpolation.CLAMPED_BEZIER

    for lid in layer_ids:
        for f in key_frames[:-1]:
            try:
                le.change_section(f, lid, to_bezier)
            except Exception:
                pass


scene.modify_update_with_session("Riftide: clamped bezier intervals", smooth)

view.save(ARGS["scene_out"])
fl = app.get_tools_manager().get_tool("FbxSceneLoader").get_fbx_loader(view)
fl.export_joints(ARGS["fbx_out"])

layout = [{"name": n, "loop": lp, "start": s, "frames": ln, "fps": poses.FPS} for n, lp, s, ln, _ in clips]
with open(ARGS["layout_out"], "w") as fh:
    json.dump({"fps": poses.FPS, "last": last, "clips": layout}, fh, indent=1)
result = {"last": last, "keys": len(frames), "worst": report, "clips": [c["name"] for c in layout]}
