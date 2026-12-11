"""Runs INSIDE Cascadeur (sent by run_in_cascadeur.py) on a fresh empty tab: imports the rest-pose FBX of the
swordmaster heroic rig and builds a Cascadeur rig with the Quick Rigging Tool's own code (no dialog).

The handslot.l/r sockets are left out of the quick rig ("weapon" bones): mapping them breaks Cascadeur's rig build
(FrameConnection) because they hang off hand.l/r, not off the wrist joint the rig uses as its hand. They still follow
the hands as plain child joints.

ARGS: {"fbx": <rest fbx path>}
"""
import rig_mode.off
import rig_mode.on
from models.quick_rig_tool.model import AutoRiggingTool

QRT_MAP = {
    "pelvis": "hips", "stomach": "spine", "chest": "chest", "neck": "neck", "head": "head",
    "clavicle_l": "clavicle.l", "arm_l": "upperarm.l", "forearm_l": "lowerarm.l", "hand_l": "wrist.l",
    "clavicle_r": "clavicle.r", "arm_r": "upperarm.r", "forearm_r": "lowerarm.r", "hand_r": "wrist.r",
    "thigh_l": "upperleg.l", "calf_l": "lowerleg.l", "foot_l": "foot.l", "toe_l": "toes.l",
    "thigh_r": "upperleg.r", "calf_r": "lowerleg.r", "foot_r": "foot.r", "toe_r": "toes.r",
}

if ps.get_scene_objects():
    raise RuntimeError("rig_in_cascadeur.py expects an empty tab")
fl = app.get_tools_manager().get_tool("FbxSceneLoader").get_fbx_loader(view)
fl.import_model(csc.Path(ARGS["fbx"]))

rig_mode.on.run_raw(scene, [0.0, 0.5, 0.0])
ids = {}
for o in ps.get_scene_objects():
    ids.setdefault(o.name, o.handle)
tool = AutoRiggingTool()
tool._is_close_after_create = False
for bone, joint in QRT_MAP.items():
    tool.setBodyBone(bone, ids[joint].to_string())
tool.createPrototype()
rig_mode.off.run(scene, True)

if scene.behaviour_viewer().get_behaviours("AnimationInfo"):
    raise RuntimeError("rig mode is still on: the rig build failed")
result = {"objects": len(ps.get_scene_objects())}
