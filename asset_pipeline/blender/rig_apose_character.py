"""Blender 5.3.0 A-Pose Character Auto-Rigger, KayKit Animation Retargeter & Weapon Socket Pipeline.

Works declaratively for BOTH heroes and enemies via manifest.json (`qwen_apose_trellis2` route):
  - Imports clean upright unarmed A-pose TRELLIS.2 mesh
  - Fits landmark-aligned KayKit-compatible humanoid skeleton (preserving handslot.r & handslot.l)
  - Binds with anatomical region-guarded weights (zero cape/leg welding)
  - Retargets all KayKit locomotion & combat clips with world-space T-to-A alignment
  - Applies profile-specific passive vs. active weapon poses (`apose_pose_profiles.py`)
  - Optionally sockets 1-draw-call weapons directly (`--socket-weapons`) OR exports unarmed
    (`--unarmed`) for live runtime weapon swaps while still rendering posed QA strips!
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import sys
from pathlib import Path
from typing import Any

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from apose_pose_profiles import (  # noqa: E402
    ATTACK_PREVIEW_CLIPS,
    _set_bone_world_rot,
    apply_pose_profile,
)
from build_asset import clear_scene, sha256_file, triangle_count, world_bounds  # noqa: E402
from validate_glb import validate_glb_asset  # noqa: E402
from weapon_builders import build_weapon_by_id  # noqa: E402

SHARED_BONES_TOPO = [
    "hips",
    "spine",
    "chest",
    "head",
    "upperleg.l",
    "lowerleg.l",
    "foot.l",
    "toes.l",
    "upperleg.r",
    "lowerleg.r",
    "foot.r",
    "toes.r",
    "upperarm.l",
    "lowerarm.l",
    "wrist.l",
    "hand.l",
    "handslot.l",
    "upperarm.r",
    "lowerarm.r",
    "wrist.r",
    "hand.r",
    "handslot.r",
]


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--repo-root", required=True)
    p.add_argument("--asset-id", default="")
    p.add_argument("--name", required=True)
    p.add_argument("--archetype", required=True)
    p.add_argument("--pose-profile", default="")
    p.add_argument("--raw-glb", required=True)
    p.add_argument("--kaykit-glb", required=True)
    p.add_argument("--target-height", type=float, default=2.06)
    p.add_argument("--yaw-deg", type=float, default=0.0)
    p.add_argument("--socket-weapons", default="", help="Comma-separated weapon IDs baked into exported GLB")
    p.add_argument("--preview-weapons", default="", help="Comma-separated weapon IDs mounted only for QA render")
    p.add_argument("--unarmed", action="store_true", help="Export runtime GLB without baked weapon meshes")
    p.add_argument("--web-out", default="", help="Optional relative web GLB output path")
    p.add_argument("--material-family", default="cloth_cloak")
    return p.parse_args(argv)


def import_clean_apose_mesh(
    raw_glb: Path,
    name: str,
    target_height: float,
    yaw_deg: float,
    material_family: str = "cloth_cloak",
) -> bpy.types.Object:
    bpy.ops.import_scene.gltf(filepath=str(raw_glb))
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No meshes in {raw_glb}")

    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = f"char_{name}_body"

    for o in list(bpy.context.scene.objects):
        if o != obj:
            bpy.data.objects.remove(o, do_unlink=True)

    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.data.validate(verbose=False, clean_customdata=False)

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0002)

    visited: set[bmesh.types.BMFace] = set()
    islands: list[set[bmesh.types.BMFace]] = []
    for f in bm.faces:
        if f in visited:
            continue
        stack = [f]
        comp: set[bmesh.types.BMFace] = set()
        while stack:
            cur = stack.pop()
            if cur in comp:
                continue
            comp.add(cur)
            visited.add(cur)
            for e in cur.edges:
                for lf in e.link_faces:
                    if lf not in comp:
                        stack.append(lf)
        islands.append(comp)
    if len(islands) > 1:
        largest = max(len(c) for c in islands)
        to_del = [f for comp in islands if len(comp) < max(48, int(largest * 0.05)) for f in comp]
        if to_del:
            bmesh.ops.delete(bm, geom=to_del, context="FACES")

    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=0.0002)
    zero_faces = [f for f in bm.faces if f.calc_area() < 1e-8]
    if zero_faces:
        bmesh.ops.delete(bm, geom=zero_faces, context="FACES")
    loose = [v for v in bm.verts if not v.link_faces]
    if loose:
        bmesh.ops.delete(bm, geom=loose, context="VERTS")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()

    if abs(yaw_deg) > 0.01:
        rot_m = Euler((0.0, 0.0, math.radians(yaw_deg)), "XYZ").to_matrix().to_4x4()
        for v in obj.data.vertices:
            v.co = rot_m @ v.co
        obj.data.update()

    mins, maxs = world_bounds([obj])
    span_z = max(maxs.z - mins.z, 1e-4)
    scale_uni = target_height / span_z
    cx = (mins.x + maxs.x) * 0.5
    head_ys = [v.co.y for v in obj.data.vertices if v.co.z > mins.z + span_z * 0.78]
    cy = (sum(head_ys) / len(head_ys)) if head_ys else (mins.y + maxs.y) * 0.5

    for v in obj.data.vertices:
        v.co.x = (v.co.x - cx) * scale_uni
        v.co.y = (v.co.y - cy) * scale_uni
        v.co.z = (v.co.z - mins.z) * scale_uni
    obj.data.update()

    for poly in obj.data.polygons:
        poly.use_smooth = True
    for mat in obj.data.materials:
        if mat:
            mat["material_family"] = material_family
            mat["style_version"] = "3.0_hades"

    return obj


def measure_apose_landmarks(mesh_obj: bpy.types.Object) -> dict[str, Any]:
    """Measure exact anatomical joint coordinates from the normalized upright A-pose mesh."""
    verts = [v.co for v in mesh_obj.data.vertices]
    H = max(v.z for v in verts)

    leg_l_xs = [v.x for v in verts if 0.05 * H < v.z < 0.28 * H and v.x > 0.03 and v.y < 0.08]
    leg_r_xs = [-v.x for v in verts if 0.05 * H < v.z < 0.28 * H and v.x < -0.03 and v.y < 0.08]
    leg_xs = leg_l_xs + leg_r_xs
    leg_x = (sum(leg_xs) / len(leg_xs)) if leg_xs else 0.145
    leg_x = max(0.11, min(0.24, leg_x))

    outer_l = sorted([v for v in verts if 0.34 * H < v.z < 0.78 * H and v.x > 0.28], key=lambda v: v.x, reverse=True)
    outer_r = sorted([v for v in verts if 0.34 * H < v.z < 0.78 * H and v.x < -0.28], key=lambda v: v.x)

    def _avg_top(pts: list[Vector], n: int = 32) -> Vector:
        sub = pts[: max(1, min(n, len(pts)))]
        return sum(sub, Vector((0.0, 0.0, 0.0))) / len(sub)

    if outer_l and outer_r:
        tip_l = _avg_top(outer_l, 28)
        tip_r = _avg_top(outer_r, 28)
        hand_tip_x = (abs(tip_l.x) + abs(tip_r.x)) * 0.5
        hand_tip_z = (tip_l.z + tip_r.z) * 0.5
        hand_tip_y = (tip_l.y + tip_r.y) * 0.5
    else:
        hand_tip_x = 0.66 * (H / 2.06)
        hand_tip_z = 0.45 * H
        hand_tip_y = -0.02

    shoulder_x = max(0.17, min(0.32, hand_tip_x * 0.31))
    shoulder_z = 0.725 * H
    shoulder_y = 0.01

    arm_vec = Vector((hand_tip_x - shoulder_x, hand_tip_y - shoulder_y, hand_tip_z - shoulder_z))
    arm_len = arm_vec.length
    arm_dir = arm_vec.normalized() if arm_len > 1e-4 else Vector((0.7, 0.0, -0.7)).normalized()

    elbow_pos = Vector((shoulder_x, shoulder_y, shoulder_z)) + arm_dir * (arm_len * 0.43)
    wrist_pos = Vector((shoulder_x, shoulder_y, shoulder_z)) + arm_dir * (arm_len * 0.80)
    hand_end = Vector((shoulder_x, shoulder_y, shoulder_z)) + arm_dir * (arm_len * 0.94)
    grip_pos = Vector((shoulder_x, shoulder_y, shoulder_z)) + arm_dir * (arm_len * 0.87)

    back_ys = sorted([v.y for v in verts if 0.25 * H < v.z < 0.70 * H], reverse=True)
    cloak_y = back_ys[min(len(back_ys) - 1, 50)] if back_ys else 0.18

    return {
        "H": H,
        "hips_z": 0.475 * H,
        "spine_z": 0.565 * H,
        "chest_z": 0.665 * H,
        "head_z": 0.790 * H,
        "head_top_z": 0.965 * H,
        "leg_x": leg_x,
        "knee_z": 0.255 * H,
        "ankle_z": 0.065 * H,
        "shoulder": Vector((shoulder_x, shoulder_y, shoulder_z)),
        "elbow": elbow_pos,
        "wrist": wrist_pos,
        "hand_end": hand_end,
        "grip": grip_pos,
        "cloak_y": max(0.12, min(0.32, cloak_y * 0.72)),
    }


def create_fitted_armature(name: str, lm: dict[str, Any]) -> bpy.types.Object:
    """Create a KayKit-named humanoid armature fitted to exact A-pose mesh landmarks."""
    arm_data = bpy.data.armatures.new(name)
    arm_obj = bpy.data.objects.new(name, arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    eb = arm_data.edit_bones
    H = lm["H"]

    def add_bone(
        bname: str,
        head: Vector | tuple[float, float, float],
        tail: Vector | tuple[float, float, float],
        parent: str | None = None,
        connected: bool = False,
        deform: bool = True,
    ) -> bpy.types.EditBone:
        b = eb.new(bname)
        b.head = Vector(head)
        b.tail = Vector(tail)
        b.use_deform = deform
        if parent:
            b.parent = eb[parent]
            b.use_connect = connected
        return b

    add_bone("root", (0.0, 0.0, 0.0), (0.0, 0.0, 0.22), deform=False)
    add_bone("hips", (0.0, 0.0, lm["hips_z"]), (0.0, 0.0, lm["spine_z"]), parent="root")
    add_bone("spine", (0.0, 0.0, lm["spine_z"]), (0.0, 0.0, lm["chest_z"]), parent="hips", connected=True)
    add_bone("chest", (0.0, 0.0, lm["chest_z"]), (0.0, 0.0, lm["head_z"]), parent="spine", connected=True)
    add_bone("head", (0.0, 0.0, lm["head_z"]), (0.0, 0.0, lm["head_top_z"]), parent="chest", connected=True)

    cy = lm["cloak_y"]
    add_bone("cloak", (0.0, cy * 0.85, lm["shoulder"].z - 0.06), (0.0, cy * 1.05, lm["hips_z"] * 0.85), parent="chest")
    add_bone("cloak_lower", (0.0, cy * 1.05, lm["hips_z"] * 0.85), (0.0, cy * 1.15, 0.14 * H), parent="cloak", connected=True)

    for side, sx in (("l", 1.0), ("r", -1.0)):
        sh = Vector((lm["shoulder"].x * sx, lm["shoulder"].y, lm["shoulder"].z))
        el = Vector((lm["elbow"].x * sx, lm["elbow"].y + 0.012, lm["elbow"].z))
        wr = Vector((lm["wrist"].x * sx, lm["wrist"].y, lm["wrist"].z))
        he = Vector((lm["hand_end"].x * sx, lm["hand_end"].y, lm["hand_end"].z))
        gr = Vector((lm["grip"].x * sx, lm["grip"].y, lm["grip"].z))

        wr_mid = wr.lerp(he, 0.35)
        add_bone(f"upperarm.{side}", sh, el, parent="chest")
        add_bone(f"lowerarm.{side}", el, wr, parent=f"upperarm.{side}", connected=True)
        add_bone(f"wrist.{side}", wr, wr_mid, parent=f"lowerarm.{side}", connected=True)
        add_bone(f"hand.{side}", wr_mid, he, parent=f"wrist.{side}", connected=True)
        add_bone(f"handslot.{side}", gr, gr + Vector((0.0, -0.12, 0.0)), parent=f"hand.{side}", connected=False, deform=False)

    lx = lm["leg_x"]
    for side, sx in (("l", 1.0), ("r", -1.0)):
        hip_p = Vector((lx * sx, 0.0, lm["hips_z"] * 0.96))
        knee_p = Vector((lx * sx, -0.018, lm["knee_z"]))
        ank_p = Vector((lx * sx, 0.012, lm["ankle_z"]))
        ball_p = Vector((lx * sx, -0.095, 0.024))
        toe_p = Vector((lx * sx, -0.21, 0.024))
        add_bone(f"upperleg.{side}", hip_p, knee_p, parent="hips")
        add_bone(f"lowerleg.{side}", knee_p, ank_p, parent=f"upperleg.{side}", connected=True)
        add_bone(f"foot.{side}", ank_p, ball_p, parent=f"lowerleg.{side}", connected=True)
        add_bone(f"toes.{side}", ball_p, toe_p, parent=f"foot.{side}", connected=True)

    for b in eb:
        if "arm" in b.name or "wrist" in b.name or "hand." in b.name:
            b.align_roll(Vector((0.0, 0.0, 1.0)))
        else:
            b.align_roll(Vector((0.0, -1.0, 0.0)))

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


def _pt_seg_dist(p: Vector, a: Vector, b: Vector) -> float:
    ab = b - a
    l2 = ab.length_squared
    if l2 < 1e-8:
        return (p - a).length
    t = max(0.0, min(1.0, (p - a).dot(ab) / l2))
    return (p - (a + ab * t)).length


def bind_mesh_clean_weights(mesh_obj: bpy.types.Object, arm_obj: bpy.types.Object, lm: dict[str, Any]) -> str:
    """Bind A-pose mesh with anatomical region-guarded smooth weights."""
    mesh = mesh_obj.data
    H = lm["H"]
    mesh_obj.vertex_groups.clear()

    deform_bones = [b for b in arm_obj.data.bones if b.use_deform]
    vgroups = {b.name: mesh_obj.vertex_groups.new(name=b.name) for b in deform_bones}
    bone_segs = {b.name: (b.head_local.copy(), b.tail_local.copy()) for b in deform_bones}

    arm_l_bones = ["upperarm.l", "lowerarm.l", "wrist.l", "hand.l"]
    arm_r_bones = ["upperarm.r", "lowerarm.r", "wrist.r", "hand.r"]
    leg_l_bones = ["upperleg.l", "lowerleg.l", "foot.l", "toes.l"]
    leg_r_bones = ["upperleg.r", "lowerleg.r", "foot.r", "toes.r"]
    torso_bones = ["hips", "spine", "chest", "head"]
    cloak_bones = ["cloak", "cloak_lower"]

    sh_x = lm["shoulder"].x
    sh_z = lm["shoulder"].z
    hips_z = lm["hips_z"]
    cloak_thresh_y = max(0.068, lm["cloak_y"] * 0.42)

    def arm_dist(p: Vector, blist: list[str]) -> float:
        return min(_pt_seg_dist(p, *bone_segs[bn]) for bn in blist)

    for v in mesh.vertices:
        co = v.co
        d_arm_l = arm_dist(co, arm_l_bones)
        d_arm_r = arm_dist(co, arm_r_bones)
        d_torso = min(_pt_seg_dist(co, *bone_segs[bn]) for bn in torso_bones)
        is_rear_cloak = (
            co.y > cloak_thresh_y
            and co.z < sh_z + 0.04
            and abs(co.x) < max(0.36, sh_x * 1.75)
            and min(d_arm_l, d_arm_r) > 0.15
        )
        arm_x_thresh = sh_x * (1.02 if co.z > sh_z - 0.14 else 1.38)
        in_arm_l = co.x > arm_x_thresh and d_arm_l < 0.25 and d_arm_l < d_torso * 0.92 and 0.34 * H < co.z < sh_z + 0.14
        in_arm_r = co.x < -arm_x_thresh and d_arm_r < 0.25 and d_arm_r < d_torso * 0.92 and 0.34 * H < co.z < sh_z + 0.14

        if is_rear_cloak:
            allowed = cloak_bones + ["chest", "spine"]
        elif in_arm_l:
            allowed = arm_l_bones + (["chest"] if co.x < sh_x * 1.55 and co.z > sh_z - 0.18 else [])
        elif in_arm_r:
            allowed = arm_r_bones + (["chest"] if co.x > -sh_x * 1.55 and co.z > sh_z - 0.18 else [])
        elif co.z < hips_z + 0.04:
            if co.x > 0.018:
                allowed = leg_l_bones + (["hips"] if co.z > hips_z - 0.14 else [])
            elif co.x < -0.018:
                allowed = leg_r_bones + (["hips"] if co.z > hips_z - 0.14 else [])
            else:
                allowed = ["hips", "upperleg.l", "upperleg.r"]
        else:
            allowed = (
                torso_bones
                + (["upperarm.l"] if co.x > sh_x * 0.95 and co.z > sh_z - 0.14 else [])
                + (["upperarm.r"] if co.x < -sh_x * 0.95 and co.z > sh_z - 0.14 else [])
            )

        scored: list[tuple[float, str]] = []
        for bn in allowed:
            a, b = bone_segs[bn]
            d = _pt_seg_dist(co, a, b)
            if bn.endswith(".l") and co.x < -0.01:
                d += 0.25
            elif bn.endswith(".r") and co.x > 0.01:
                d += 0.25
            scored.append((d, bn))

        scored.sort(key=lambda item: item[0])
        top = scored[:3]
        inv_w = [1.0 / max(0.0002, (d + 0.025) ** 3) for d, _ in top]
        total = sum(inv_w)
        for (_, bn), w in zip(top, inv_w):
            vgroups[bn].add([v.index], w / total, "REPLACE")

    mesh_obj.parent = arm_obj
    mod = mesh_obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm_obj
    mod.use_vertex_groups = True
    return "anatomical_zone_weights"


def retarget_kaykit_animations(
    target_arm: bpy.types.Object,
    kaykit_glb: Path,
    pose_profile: str,
    lm: dict[str, Any],
) -> list[str]:
    """Import KayKit GLB temporarily, retarget all clips onto target_arm, and remove KayKit."""
    before_objs = set(bpy.data.objects)
    before_acts = set(bpy.data.actions)

    bpy.ops.import_scene.gltf(filepath=str(kaykit_glb))
    new_objs = [o for o in bpy.data.objects if o not in before_objs]
    src_arm = next((o for o in new_objs if o.type == "ARMATURE"), None)
    if src_arm is None:
        raise RuntimeError(f"No armature found in {kaykit_glb}")

    src_actions = [a for a in bpy.data.actions if a not in before_acts]

    src_rest_m: dict[str, Matrix] = {}
    tgt_rest_m: dict[str, Matrix] = {}
    q_tpose_align: dict[str, Matrix] = {}
    shared: list[str] = []

    for bname in SHARED_BONES_TOPO:
        if bname in src_arm.data.bones and bname in target_arm.data.bones:
            sb = src_arm.data.bones[bname]
            tb = target_arm.data.bones[bname]
            src_rest_m[bname] = sb.matrix_local.to_3x3()
            tgt_rest_m[bname] = tb.matrix_local.to_3x3()
            s_dir = (sb.tail_local - sb.head_local).normalized()
            t_dir = (tb.tail_local - tb.head_local).normalized()
            q_tpose_align[bname] = t_dir.rotation_difference(s_dir).to_matrix()
            shared.append(bname)

    src_hip_z = max(0.1, src_arm.data.bones["hips"].head_local.z)
    tgt_hip_z = max(0.1, target_arm.data.bones["hips"].head_local.z)
    hip_scale = min(1.35, (tgt_hip_z / src_hip_z) * 0.55)

    if not target_arm.animation_data:
        target_arm.animation_data_create()

    bpy.context.scene.render.fps = 30
    baked_names: list[str] = []

    for src_act in sorted(src_actions, key=lambda a: a.name):
        clip_name = src_act.name
        f_start = int(round(src_act.frame_range[0]))
        f_end = max(f_start + 1, int(round(src_act.frame_range[1])))

        if not src_arm.animation_data:
            src_arm.animation_data_create()
        src_arm.animation_data.action = src_act

        tgt_act = bpy.data.actions.new(name=f"char_{clip_name}")
        target_arm.animation_data.action = tgt_act

        for pb in target_arm.pose.bones:
            pb.rotation_mode = "QUATERNION"
            pb.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0))
            pb.location = Vector((0.0, 0.0, 0.0))

        for frame in range(f_start, f_end + 1):
            bpy.context.scene.frame_set(frame)
            bpy.context.view_layer.update()
            t_norm = (frame - f_start) / float(max(1, f_end - f_start))

            src_hips_pb = src_arm.pose.bones["hips"]
            src_hips_rest_p = src_arm.data.bones["hips"].head_local
            src_hips_delta = src_hips_pb.matrix.translation - src_hips_rest_p
            tgt_hips_pb = target_arm.pose.bones["hips"]
            if clip_name in ("Idle", "Walking_A", "Running_A"):
                tgt_hips_pb.location = Vector((0.0, max(-0.06, min(0.06, src_hips_delta.z * hip_scale)), 0.0))
            else:
                tgt_hips_pb.location = Vector(
                    (
                        src_hips_delta.x * hip_scale * 0.4,
                        src_hips_delta.z * hip_scale * 0.75,
                        -src_hips_delta.y * hip_scale * 0.4,
                    )
                )
            bpy.context.view_layer.update()

            for bname in shared:
                src_pb = src_arm.pose.bones[bname]
                r_delta = src_pb.matrix.to_3x3() @ src_rest_m[bname].inverted()
                if bname.startswith("upperleg.") and clip_name in ("Walking_A", "Running_A"):
                    q_d = Quaternion((1.0, 0.0, 0.0, 0.0)).slerp(r_delta.to_quaternion(), 0.84)
                    r_delta = q_d.to_matrix()
                desired_w = r_delta @ q_tpose_align[bname] @ tgt_rest_m[bname]
                _set_bone_world_rot(target_arm, bname, desired_w)

            apply_pose_profile(target_arm, pose_profile, clip_name, t_norm, lm)
            bpy.context.view_layer.update()

            for pb in target_arm.pose.bones:
                if pb.name == "root":
                    continue
                if pb.rotation_mode == "QUATERNION":
                    pb.keyframe_insert(data_path="rotation_quaternion", frame=frame)
                else:
                    pb.keyframe_insert(data_path="rotation_euler", frame=frame)
                if pb.name == "hips":
                    pb.keyframe_insert(data_path="location", frame=frame)

        track = target_arm.animation_data.nla_tracks.new()
        track.name = clip_name
        strip = track.strips.new(clip_name, f_start, tgt_act)
        strip.name = clip_name
        strip.action_frame_start = float(f_start)
        strip.action_frame_end = float(f_end)
        target_arm.animation_data.action = None
        baked_names.append(clip_name)

    for o in new_objs:
        if o.name in bpy.data.objects:
            bpy.data.objects.remove(o, do_unlink=True)
    for a in src_actions:
        if a.name in bpy.data.actions:
            bpy.data.actions.remove(a, do_unlink=True)

    return baked_names


def socket_weapons_to_armature(arm_obj: bpy.types.Object, weapon_ids: list[str]) -> list[bpy.types.Object]:
    """Build and socket clean 1-draw-call weapons onto handslot.r / handslot.l."""
    attached: list[bpy.types.Object] = []
    for wid in weapon_ids:
        w_obj, spec = build_weapon_by_id(wid)
        bone_name = spec["bone"]
        rot_m = Euler(tuple(math.radians(a) for a in spec["euler_deg"]), "XYZ").to_matrix().to_4x4()
        xform = Matrix.Translation(Vector(spec["offset"])) @ rot_m @ Matrix.Scale(float(spec["scale"]), 4)
        for v in w_obj.data.vertices:
            v.co = xform @ v.co
        w_obj.data.update()

        w_obj.parent = arm_obj
        w_obj.parent_type = "BONE"
        w_obj.parent_bone = bone_name
        bone_len = arm_obj.data.bones[bone_name].length
        w_obj.matrix_parent_inverse = Matrix.Translation((0.0, -bone_len, 0.0))
        w_obj.location = Vector((0.0, 0.0, 0.0))
        w_obj.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
        w_obj.scale = Vector((1.0, 1.0, 1.0))
        attached.append(w_obj)
    return attached


def render_pose_strip(arm_obj: bpy.types.Object, name: str, pose_profile: str, out_dir: Path) -> list[Path]:
    """Render 3 key pose previews (Idle, Walking_A mid-stride, Active Attack)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    scene.render.film_transparent = False
    if scene.world is None:
        scene.world = bpy.data.worlds.new("PreviewWorld")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.10, 0.11, 0.16, 1.0)
        bg.inputs[1].default_value = 1.1

    cam_data = bpy.data.cameras.new("QACam")
    cam_data.lens = 45.0
    cam_obj = bpy.data.objects.new("QACam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    light_data = bpy.data.lights.new("QALight", type="SUN")
    light_data.energy = 3.2
    light_obj = bpy.data.objects.new("QALight", light_data)
    light_obj.rotation_euler = Euler((math.radians(48), math.radians(15), math.radians(-35)), "XYZ")
    bpy.context.collection.objects.link(light_obj)

    fill_data = bpy.data.lights.new("QAFill", type="POINT")
    fill_data.energy = 120.0
    fill_obj = bpy.data.objects.new("QAFill", fill_data)
    fill_obj.location = Vector((-2.2, -2.5, 2.2))
    bpy.context.collection.objects.link(fill_obj)

    atk_clip, atk_frac = ATTACK_PREVIEW_CLIPS.get(pose_profile, ("1H_Melee_Attack_Slice_Horizontal", 0.48))
    views = [
        ("idle_front", "Idle", 0.25, Vector((1.2, -3.6, 2.1)), Vector((0.0, 0.0, 1.05))),
        ("walk_3q", "Walking_A", 0.25, Vector((2.7, -2.5, 2.0)), Vector((0.0, 0.0, 1.05))),
        ("attack_3q", atk_clip, atk_frac, Vector((1.9, -3.3, 2.2)), Vector((0.0, 0.0, 1.05))),
    ]

    tracks = list(arm_obj.animation_data.nla_tracks) if arm_obj.animation_data else []
    rendered: list[Path] = []
    for tag, clip_name, frac, cam_pos, target in views:
        for tr in tracks:
            tr.mute = tr.name != clip_name
        tr_match = next((tr for tr in tracks if tr.name == clip_name), None)
        if tr_match and tr_match.strips:
            st = tr_match.strips[0]
            f = int(round(st.frame_start + (st.frame_end - st.frame_start) * frac))
            scene.frame_set(f)
        arr = bpy.data.objects.get("weapon_huntress_arrow")
        if arr:
            arr.hide_render = clip_name not in ("2H_Ranged_Shoot", "2H_Ranged_Aiming")

        cam_obj.location = cam_pos
        cam_obj.rotation_euler = (target - cam_pos).to_track_quat("-Z", "Y").to_euler()
        bpy.context.view_layer.update()

        out_png = out_dir / f"{name}_{tag}.png"
        scene.render.filepath = str(out_png)
        bpy.ops.render.render(write_still=True)
        rendered.append(out_png)

    for tr in tracks:
        tr.mute = False
    arr = bpy.data.objects.get("weapon_huntress_arrow")
    if arr:
        arr.hide_render = False
    for o in (cam_obj, light_obj, fill_obj):
        bpy.data.objects.remove(o, do_unlink=True)
    return rendered


def main() -> None:
    args = parse_args()
    repo_root = Path(args.repo_root).resolve()
    asset_id = args.asset_id or f"char_{args.name}_ai"
    pose_profile = args.pose_profile or args.name

    asset_dir = repo_root / "asset_pipeline/assets" / asset_id
    source_dir = asset_dir / "source"
    runtime_dir = asset_dir / "runtime"
    previews_dir = asset_dir / "previews"
    web_actors_dir = repo_root / "web/public/models/actors"
    for d in (source_dir, runtime_dir, previews_dir, web_actors_dir):
        d.mkdir(parents=True, exist_ok=True)

    clear_scene()
    mesh_obj = import_clean_apose_mesh(
        Path(args.raw_glb).resolve(),
        args.name,
        args.target_height,
        args.yaw_deg,
        material_family=args.material_family,
    )
    lm = measure_apose_landmarks(mesh_obj)
    arm_obj = create_fitted_armature(f"{asset_id}_rig", lm)
    skin_method = bind_mesh_clean_weights(mesh_obj, arm_obj, lm)
    clip_names = retarget_kaykit_animations(arm_obj, Path(args.kaykit_glb).resolve(), pose_profile, lm)

    socket_ids = [] if args.unarmed else [w.strip() for w in args.socket_weapons.split(",") if w.strip()]
    weapon_objs = socket_weapons_to_armature(arm_obj, socket_ids)

    try:
        bpy.ops.file.pack_all()
    except Exception:
        pass
    blend_path = source_dir / "asset.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    lod0_path = runtime_dir / "lod0.glb"
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    mesh_obj.select_set(True)
    for w in weapon_objs:
        w.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj

    bpy.ops.export_scene.gltf(
        filepath=str(lod0_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_materials="EXPORT",
        export_extras=True,
        export_image_format="AUTO",
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_skins=True,
        export_all_influences=False,
    )

    fbx_path = runtime_dir / f"{args.name}.fbx"
    bpy.ops.export_scene.fbx(
        filepath=str(fbx_path),
        use_selection=True,
        object_types={"ARMATURE", "MESH"},
        add_leaf_bones=False,
        bake_anim=True,
        bake_anim_use_nla_strips=True,
        bake_anim_use_all_actions=False,
        path_mode="COPY",
        embed_textures=True,
        axis_forward="-Z",
        axis_up="Y",
    )

    web_dst = (repo_root / args.web_out) if args.web_out else (web_actors_dir / f"{args.archetype}_heroic.glb")
    web_dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(lod0_path, web_dst)

    arm_obj.data.pose_position = "REST"
    bpy.context.view_layer.update()
    mins, maxs = world_bounds([mesh_obj])
    arm_obj.data.pose_position = "POSE"
    bpy.context.view_layer.update()

    # Temporarily mount preview weapons when rendering QA strip for unarmed characters
    preview_ids = [w.strip() for w in args.preview_weapons.split(",") if w.strip()]
    temp_preview_objs = socket_weapons_to_armature(arm_obj, preview_ids) if (args.unarmed and preview_ids) else []
    previews = render_pose_strip(arm_obj, args.name, pose_profile, previews_dir)
    for o in temp_preview_objs:
        bpy.data.objects.remove(o, do_unlink=True)

    all_meshes = [mesh_obj] + weapon_objs
    tris = triangle_count(all_meshes)
    val = validate_glb_asset(lod0_path, lod0_ceiling=22000, require_rig=True)
    meta = {
        "id": asset_id,
        "name": args.name,
        "archetype": args.archetype,
        "pose_profile": pose_profile,
        "route": "qwen_apose_trellis2",
        "unarmed": bool(args.unarmed),
        "skin_method": skin_method,
        "triangles": tris,
        "measured_dims_m": [round(maxs.x - mins.x, 3), round(maxs.y - mins.y, 3), round(maxs.z - mins.z, 3)],
        "landmarks": {k: (round(v, 3) if isinstance(v, float) else [round(x, 3) for x in v]) for k, v in lm.items()},
        "animation_clips": clip_names,
        "weapons": [w.name for w in weapon_objs],
        "outputs": {
            "blend": str(blend_path.relative_to(repo_root)),
            "glb": str(lod0_path.relative_to(repo_root)),
            "fbx": str(fbx_path.relative_to(repo_root)),
            "web_glb": str(web_dst.relative_to(repo_root)),
            "previews": [str(p.relative_to(repo_root)) for p in previews],
        },
        "glb_bytes": lod0_path.stat().st_size,
        "fbx_bytes": fbx_path.stat().st_size,
        "glb_sha256": sha256_file(lod0_path),
        "validation": val,
    }
    (asset_dir / "metadata.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(
        f"APOSE_CHAR_OK {asset_id} unarmed={args.unarmed} tris={tris} dims={meta['measured_dims_m']} "
        f"clips={len(clip_names)} glb={meta['glb_bytes']}B val={val['status']}"
    )


if __name__ == "__main__":
    main()
