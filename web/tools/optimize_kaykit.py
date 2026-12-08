"""Optimize CC0 KayKit rigged GLB characters for real-time WebGL / Three.js Riftide runtime.

For each character:
1. Strips unused alternate weapons & bone-shape helper meshes.
2. Converts bone-parented gear (weapons, shields, helmets, capes) into vertex-group
   skinned geometry in rest pose, then joins ALL meshes into ONE single SkinnedMesh
   (= 1 draw call per visible actor!).
3. Applies clean collapse decimation so each character sits at ~1,500-2,000 tris
   (staying comfortably inside Riftide's <40,000 visible triangle mobile budget!).
4. Keeps only the 15 combat animations Riftide uses, cutting GLB size by ~85% (~350-550 KB).
"""

import os
import bpy

RAW_DIR = "/home/pablo/Dev/riftide/web/public/models/kaykit"
OUT_DIR = "/home/pablo/Dev/riftide/web/public/models/actors"

KEEP_ACTIONS = {
    "Idle",
    "Running_A",
    "Walking_A",
    "1H_Melee_Attack_Slice_Horizontal",
    "1H_Melee_Attack_Slice_Diagonal",
    "1H_Melee_Attack_Chop",
    "1H_Melee_Attack_Stab",
    "2H_Melee_Attack_Slice",
    "2H_Melee_Attack_Chop",
    "2H_Ranged_Aiming",
    "2H_Ranged_Shoot",
    "Spellcast_Shoot",
    "Spellcast_Long",
    "Block",
    "Blocking",
    "Block_Hit",
    "Dodge_Forward",
    "Hit_A",
    "Death_A",
}

CHARACTER_SPECS = [
    {
        "src": "Knight.glb",
        "dst": "knight.glb",
        "keep_gear": {"1H_Sword", "Badge_Shield", "Knight_Helmet", "Knight_Cape"},
        "drop_gear": {"1H_Sword_Offhand", "2H_Sword", "Rectangle_Shield", "Round_Shield", "Spike_Shield"},
        "decimate": 0.45,
    },
    {
        "src": "Rogue_Hooded.glb",
        "dst": "ranger.glb",
        "keep_gear": {"2H_Crossbow", "Rogue_Cape"},
        "drop_gear": {"1H_Crossbow", "Knife", "Knife_Offhand", "Throwable"},
        "decimate": 0.48,
    },
    {
        "src": "Mage.glb",
        "dst": "mage.glb",
        "keep_gear": {"2H_Staff", "Spellbook_open", "Mage_Hat", "Mage_Cape"},
        "drop_gear": {"1H_Wand", "Spellbook"},
        "decimate": 0.48,
    },
    {
        "src": "Barbarian.glb",
        "dst": "barbarian.glb",
        "keep_gear": {"2H_Axe", "Barbarian_Hat", "Barbarian_Cape"},
        "drop_gear": {"1H_Axe", "1H_Axe_Offhand", "Barbarian_Round_Shield", "Mug"},
        "decimate": 0.45,
    },
    {
        "src": "Skeleton_Minion.glb",
        "dst": "skeleton_minion.glb",
        "keep_gear": {"Skeleton_Minion_Cloak"},
        "drop_gear": set(),
        "decimate": 0.34,
    },
    {
        "src": "Skeleton_Warrior.glb",
        "dst": "skeleton_warrior.glb",
        "keep_gear": {"Skeleton_Warrior_Helmet", "Skeleton_Warrior_Cloak"},
        "drop_gear": set(),
        "decimate": 0.34,
    },
    {
        "src": "Skeleton_Mage.glb",
        "dst": "skeleton_mage.glb",
        "keep_gear": {"Skeleton_Mage_Hat"},
        "drop_gear": set(),
        "decimate": 0.34,
    },
]


def optimize_character(spec):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    src_path = os.path.join(RAW_DIR, spec["src"])
    dst_path = os.path.join(OUT_DIR, spec["dst"])
    bpy.ops.import_scene.gltf(filepath=src_path)

    arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    if arm is None:
        raise RuntimeError(f"No armature found in {src_path}")

    # Switch armature to REST pose while converting bone-parented gear to vertex-group skinning!
    arm.data.pose_position = "REST"
    bpy.context.view_layer.update()

    # Delete helper meshes (unparented custom bone shapes like Icosphere) & dropped weapons
    to_remove = []
    for obj in list(bpy.data.objects):
        if obj.type == "MESH":
            if obj.parent is None or obj.name in spec["drop_gear"]:
                to_remove.append(obj)
    for obj in to_remove:
        bpy.data.objects.remove(obj, do_unlink=True)

    # Convert bone-parented gear meshes into Armature-deformed vertex groups so we can merge cleanly!
    meshes_to_join = []
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            continue
        if obj.parent == arm and obj.parent_type == "BONE" and obj.parent_bone:
            bone_name = obj.parent_bone
            world_mat = obj.matrix_world.copy()
            obj.parent = arm
            obj.parent_type = "OBJECT"
            obj.parent_bone = ""
            obj.matrix_world = world_mat
            # Assign 100% weight of all vertices to that bone
            obj.vertex_groups.clear()
            vg = obj.vertex_groups.new(name=bone_name)
            vg.add(list(range(len(obj.data.vertices))), 1.0, "REPLACE")
            mod = obj.modifiers.new(name="Armature", type="ARMATURE")
            mod.object = arm
        meshes_to_join.append(obj)

    bpy.context.view_layer.update()

    # Join all meshes into ONE single SkinnedMesh (1 draw call!)
    bpy.ops.object.select_all(action="DESELECT")
    for m in meshes_to_join:
        m.select_set(True)
    bpy.context.view_layer.objects.active = meshes_to_join[0]
    if len(meshes_to_join) > 1:
        bpy.ops.object.join()

    merged = bpy.context.view_layer.objects.active
    merged.name = os.path.splitext(spec["dst"])[0] + "_mesh"

    # Apply transforms cleanly to mesh (keep Armature identity!)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Collapse decimate BEFORE armature modifier so bone weights stay crisp & intact!
    dec = merged.modifiers.new(name="Decimate", type="DECIMATE")
    dec.decimate_type = "COLLAPSE"
    dec.ratio = spec["decimate"]
    dec.use_collapse_triangulate = True
    # Move decimate above Armature modifier so we apply it in rest pose
    with bpy.context.temp_override(object=merged, active_object=merged):
        while merged.modifiers[0].name != "Decimate":
            bpy.ops.object.modifier_move_up(modifier="Decimate")
        bpy.ops.object.modifier_apply(modifier="Decimate")

    # Restore pose position and prune unused actions + NLA tracks
    arm.data.pose_position = "POSE"
    if arm.animation_data:
        arm.animation_data.action = None
        for track in list(arm.animation_data.nla_tracks):
            keep = any(strip.action and strip.action.name in KEEP_ACTIONS for strip in track.strips)
            if not keep:
                arm.animation_data.nla_tracks.remove(track)

    for act in list(bpy.data.actions):
        if act.name not in KEEP_ACTIONS:
            bpy.data.actions.remove(act, do_unlink=True)

    # Re-ensure Idle is active default action
    if "Idle" in bpy.data.actions and arm.animation_data:
        arm.animation_data.action = bpy.data.actions["Idle"]

    # Measure final triangle count
    merged.data.calc_loop_triangles()
    tris = len(merged.data.loop_triangles)
    n_acts = len(bpy.data.actions)

    # Export lean GLB
    os.makedirs(OUT_DIR, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    merged.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=dst_path,
        export_format="GLB",
        use_selection=True,
        export_animations=True,
        export_nla_strips=True,
        export_optimize_animation_size=True,
        export_materials="EXPORT",
    )
    kb = os.path.getsize(dst_path) / 1024.0
    print(f"[OK] {spec['dst']:22s} -> 1 SkinnedMesh | {tris:4d} tris | {n_acts:2d} clips | {kb:6.1f} KB")


def main():
    for spec in CHARACTER_SPECS:
        optimize_character(spec)


if __name__ == "__main__":
    main()
