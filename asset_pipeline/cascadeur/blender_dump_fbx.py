"""Blender: sample the Cascadeur clip FBX into world-space joint transforms (glTF axes, metres) for merge_clips.py.

    blender -b --factory-startup -P asset_pipeline/cascadeur/blender_dump_fbx.py -- <clips.fbx> <out.npz> <last_frame>

Writes names, rest world matrices (the armature's bind pose) and world matrices for Cascadeur frames 0..last_frame
(frames[i] is Cascadeur frame i).
"""
import sys

import bpy
import numpy as np
from mathutils import Matrix

src, dst, last = sys.argv[sys.argv.index("--") + 1:][:3]
last = int(last)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=src, automatic_bone_orientation=False, ignore_leaf_bones=False)
arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
# The FBX importer marks a bone "connected" when its head sits on its parent's tail (hips on root), and Blender
# ignores pose location on connected bones: the hips translation Cascadeur exports would be dropped. Disconnect all.
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode="EDIT")
for eb in arm.data.edit_bones:
    eb.use_connect = False
bpy.ops.object.mode_set(mode="OBJECT")
scn = bpy.context.scene
scn.render.fps = 30

# Blender Z-up -> glTF Y-up: (x, y, z) -> (x, z, -y)
B2G = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
names = [b.name for b in arm.data.bones]
rest = np.array([np.array(B2G @ arm.matrix_world @ b.matrix_local) for b in arm.data.bones])
act = arm.animation_data.action if arm.animation_data else None
# Cascadeur exports its frame 0 as FBX frame 1: start at the action's first frame so frames[i] is Cascadeur frame i.
first = int(round(act.frame_range[0])) if act else 0
frames = []
for f in range(first, first + last + 1):
    scn.frame_set(f)
    frames.append([np.array(B2G @ arm.matrix_world @ arm.pose.bones[n].matrix) for n in names])
np.savez(dst, names=np.array(names), rest=rest, frames=np.array(frames),
         action_range=np.array(act.frame_range if act else (0, 0)))
print("dumped", len(names), "bones x", len(frames), "frames ->", dst)
