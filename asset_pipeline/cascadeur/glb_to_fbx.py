"""Blender: turn a shipped character GLB into a static FBX (armature + mesh, rest pose) for Cascadeur.

    blender -b --factory-startup -P asset_pipeline/cascadeur/glb_to_fbx.py -- <in.glb> <out.fbx>

Cascadeur imports FBX (its glTF loader has no script API), so the authoring scene starts from this file.
"""
import sys

import bpy

src, dst = sys.argv[sys.argv.index("--") + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src, bone_heuristic="TEMPERANCE")
for act in list(bpy.data.actions):
    bpy.data.actions.remove(act)
for ob in bpy.data.objects:
    if ob.type == "ARMATURE":
        ob.animation_data_clear()
        for pb in ob.pose.bones:
            pb.matrix_basis.identity()
keep = {"ARMATURE", "MESH"}
for ob in list(bpy.data.objects):
    if ob.type not in keep:
        bpy.data.objects.remove(ob)
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.fbx(
    filepath=dst,
    use_selection=True,
    object_types=keep,
    add_leaf_bones=False,
    bake_anim=False,
    path_mode="COPY",
    embed_textures=True,
    axis_forward="-Z",
    axis_up="Y",
)
print("wrote", dst)
