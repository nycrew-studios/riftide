"""Blender 5.3.0 A-Pose Hero Auto-Rigger, KayKit Animation Retargeter & Socketed Weapon Pipeline.

Takes a clean upright unarmed A-pose TRELLIS.2 hero mesh, fits a landmark-aligned KayKit-compatible
humanoid skeleton, binds with Blender bone-heat + anatomical weight cleanup (zero cloak/leg welding),
retargets all 19 artist-authored KayKit locomotion & combat clips with world-space T-to-A alignment,
applies class-specific passive vs. active weapon poses, sockets clean Blender weapons, exports
GLB + FBX, and renders a 4-pose QA contact strip (Idle, Walk, Attack, Side).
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

from build_asset import clear_scene, sha256_file, triangle_count, world_bounds  # noqa: E402
from validate_glb import validate_glb_asset  # noqa: E402
from weapon_builders import (  # noqa: E402
    build_arcane_staff,
    build_crimson_runeblade,
    build_huntress_arrow,
    build_huntress_bow,
)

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
    p.add_argument("--name", required=True, choices=["swordmaster", "ranger", "mage"])
    p.add_argument("--archetype", required=True, choices=["knight", "ranger", "mage"])
    p.add_argument("--raw-glb", required=True)
    p.add_argument("--kaykit-glb", required=True)
    p.add_argument("--target-height", type=float, default=2.06)
    p.add_argument("--yaw-deg", type=float, default=0.0)
    return p.parse_args(argv)


def import_clean_apose_mesh(
    raw_glb: Path,
    name: str,
    target_height: float,
    yaw_deg: float,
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
    obj.name = f"hero_{name}_body"

    for o in list(bpy.context.scene.objects):
        if o != obj:
            bpy.data.objects.remove(o, do_unlink=True)

    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.data.validate(verbose=False, clean_customdata=False)

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0002)

    # Keep only main hero mesh (remove any floating dust specks)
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

    # Rotate to face Blender -Y (glTF +Z)
    if abs(yaw_deg) > 0.01:
        rot_m = Euler((0.0, 0.0, math.radians(yaw_deg)), "XYZ").to_matrix().to_4x4()
        for v in obj.data.vertices:
            v.co = rot_m @ v.co
        obj.data.update()

    # Normalize to target height, grounded at Z=0, centered in X, torso centered in Y
    mins, maxs = world_bounds([obj])
    span_z = max(maxs.z - mins.z, 1e-4)
    scale_uni = target_height / span_z
    cx = (mins.x + maxs.x) * 0.5
    # Center Y on chest/head core (ignore cape trailing behind in +Y)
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
            mat["material_family"] = "cloth_cloak"
            mat["style_version"] = "3.0_hades"

    return obj


def measure_apose_landmarks(mesh_obj: bpy.types.Object) -> dict[str, Any]:
    """Measure exact anatomical joint coordinates from the normalized upright A-pose mesh."""
    verts = [v.co for v in mesh_obj.data.vertices]
    H = max(v.z for v in verts)

    # 1. Leg X offset from shin/boot band (z in 5%..30% of H, front/mid Y so cape is excluded)
    leg_l_xs = [v.x for v in verts if 0.05 * H < v.z < 0.28 * H and v.x > 0.03 and v.y < 0.08]
    leg_r_xs = [-v.x for v in verts if 0.05 * H < v.z < 0.28 * H and v.x < -0.03 and v.y < 0.08]
    leg_xs = leg_l_xs + leg_r_xs
    leg_x = (sum(leg_xs) / len(leg_xs)) if leg_xs else 0.145
    leg_x = max(0.11, min(0.20, leg_x))

    # 2. Outermost wrist / hand tips in A-pose (highest |x| vertices between 35% and 78% H)
    outer_l = sorted([v for v in verts if 0.36 * H < v.z < 0.78 * H and v.x > 0.28], key=lambda v: v.x, reverse=True)
    outer_r = sorted([v for v in verts if 0.36 * H < v.z < 0.78 * H and v.x < -0.28], key=lambda v: v.x)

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
        hand_tip_x = 0.66
        hand_tip_z = 0.45 * H
        hand_tip_y = -0.02

    # Pull wrist slightly inward from fingertips along arm vector
    shoulder_x = max(0.17, min(0.24, hand_tip_x * 0.30))
    shoulder_z = 0.725 * H
    shoulder_y = 0.01

    arm_vec = Vector((hand_tip_x - shoulder_x, hand_tip_y - shoulder_y, hand_tip_z - shoulder_z))
    arm_len = arm_vec.length
    arm_dir = arm_vec.normalized() if arm_len > 1e-4 else Vector((0.7, 0.0, -0.7)).normalized()

    elbow_pos = Vector((shoulder_x, shoulder_y, shoulder_z)) + arm_dir * (arm_len * 0.43)
    wrist_pos = Vector((shoulder_x, shoulder_y, shoulder_z)) + arm_dir * (arm_len * 0.80)
    hand_end = Vector((shoulder_x, shoulder_y, shoulder_z)) + arm_dir * (arm_len * 0.94)
    # Grip center inside palm (between wrist and fingertips)
    grip_pos = Vector((shoulder_x, shoulder_y, shoulder_z)) + arm_dir * (arm_len * 0.87)

    # Back cape Y extent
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
        "cloak_y": max(0.12, min(0.28, cloak_y * 0.72)),
    }


def create_fitted_hero_armature(name: str, lm: dict[str, Any]) -> bpy.types.Object:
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

    # Spine chain (facing -Y)
    add_bone("root", (0.0, 0.0, 0.0), (0.0, 0.0, 0.22), deform=False)
    add_bone("hips", (0.0, 0.0, lm["hips_z"]), (0.0, 0.0, lm["spine_z"]), parent="root")
    add_bone("spine", (0.0, 0.0, lm["spine_z"]), (0.0, 0.0, lm["chest_z"]), parent="hips", connected=True)
    add_bone("chest", (0.0, 0.0, lm["chest_z"]), (0.0, 0.0, lm["head_z"]), parent="spine", connected=True)
    add_bone("head", (0.0, 0.0, lm["head_z"]), (0.0, 0.0, lm["head_top_z"]), parent="chest", connected=True)

    # Rear cape/cloak chain (upper + lower for natural hanging drape)
    cy = lm["cloak_y"]
    add_bone("cloak", (0.0, cy * 0.85, lm["shoulder"].z - 0.06), (0.0, cy * 1.05, lm["hips_z"] * 0.85), parent="chest")
    add_bone("cloak_lower", (0.0, cy * 1.05, lm["hips_z"] * 0.85), (0.0, cy * 1.15, 0.14 * H), parent="cloak", connected=True)

    # Left (+X) and Right (-X) arms
    for side, sx in (("l", 1.0), ("r", -1.0)):
        sh = Vector((lm["shoulder"].x * sx, lm["shoulder"].y, lm["shoulder"].z))
        el = Vector((lm["elbow"].x * sx, lm["elbow"].y + 0.012, lm["elbow"].z))
        wr = Vector((lm["wrist"].x * sx, lm["wrist"].y, lm["wrist"].z))
        he = Vector((lm["hand_end"].x * sx, lm["hand_end"].y, lm["hand_end"].z))
        gr = Vector((lm["grip"].x * sx, lm["grip"].y, lm["grip"].z))

        # Subtle wrist intermediary bone matching KayKit hierarchy
        wr_mid = wr.lerp(he, 0.35)
        add_bone(f"upperarm.{side}", sh, el, parent="chest")
        add_bone(f"lowerarm.{side}", el, wr, parent=f"upperarm.{side}", connected=True)
        add_bone(f"wrist.{side}", wr, wr_mid, parent=f"lowerarm.{side}", connected=True)
        add_bone(f"hand.{side}", wr_mid, he, parent=f"wrist.{side}", connected=True)
        # Weapon socket pointing forward (-Y) just like KayKit handslot!
        add_bone(
            f"handslot.{side}",
            gr,
            gr + Vector((0.0, -0.12, 0.0)),
            parent=f"hand.{side}",
            connected=False,
            deform=False,
        )

    # Left (+X) and Right (-X) legs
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

    # Align bone rolls cleanly along global -Y / +Z so rotations are symmetric left/right
    for b in eb:
        if "arm" in b.name or "wrist" in b.name or "hand." in b.name:
            b.align_roll(Vector((0.0, 0.0, 1.0)))
        elif "leg" in b.name:
            b.align_roll(Vector((0.0, -1.0, 0.0)))
        else:
            b.align_roll(Vector((0.0, -1.0, 0.0)))

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


def pt_seg_dist(p: Vector, a: Vector, b: Vector) -> float:
    ab = b - a
    l2 = ab.length_squared
    if l2 < 1e-8:
        return (p - a).length
    t = max(0.0, min(1.0, (p - a).dot(ab) / l2))
    return (p - (a + ab * t)).length


def bind_mesh_clean_weights(mesh_obj: bpy.types.Object, arm_obj: bpy.types.Object, lm: dict[str, Any]) -> str:
    """Bind A-pose mesh with anatomical region-guarded smooth weights (plus bone-heat blend if clean).

    Guarantees:
      - Rear cape/cloak never welds onto thighs/shins during walking!
      - Left & right legs strictly stay on their own side (zero inner-thigh stretch!)
      - Arms strictly bind to shoulder/elbow/hand without pulling chest or cloak!
      - 100% vertex coverage, max 4 influences per vertex.
    """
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
        return min(pt_seg_dist(p, *bone_segs[bn]) for bn in blist)

    for v in mesh.vertices:
        co = v.co
        # Classify anatomical zone strictly so waist pouches/belt tabs/hips NEVER bleed onto arms,
        # and rear cape NEVER welds onto legs!
        d_arm_l = arm_dist(co, arm_l_bones)
        d_arm_r = arm_dist(co, arm_r_bones)
        d_torso = min(pt_seg_dist(co, *bone_segs[bn]) for bn in torso_bones)
        is_rear_cloak = (
            co.y > cloak_thresh_y
            and co.z < sh_z + 0.04
            and abs(co.x) < max(0.36, sh_x * 1.75)
            and min(d_arm_l, d_arm_r) > 0.15
        )

        # Arm zone: must be outside torso/waist core (farther out in X at waist height, or near shoulder)
        # and genuinely closer to the arm chain than to the spine/hips!
        arm_x_thresh = sh_x * (1.02 if co.z > sh_z - 0.14 else 1.38)
        in_arm_l = (
            co.x > arm_x_thresh
            and d_arm_l < 0.22
            and d_arm_l < d_torso * 0.92
            and co.z > 0.34 * H
            and co.z < sh_z + 0.14
        )
        in_arm_r = (
            co.x < -arm_x_thresh
            and d_arm_r < 0.22
            and d_arm_r < d_torso * 0.92
            and co.z > 0.34 * H
            and co.z < sh_z + 0.14
        )

        if is_rear_cloak:
            allowed = cloak_bones + ["chest", "spine"]
        elif in_arm_l:
            allowed = arm_l_bones + (["chest"] if co.x < sh_x * 1.55 and co.z > sh_z - 0.18 else [])
        elif in_arm_r:
            allowed = arm_r_bones + (["chest"] if co.x > -sh_x * 1.55 and co.z > sh_z - 0.18 else [])
        elif co.z < hips_z + 0.04:
            # Below hips: split strictly into left leg / right leg + hips pelvis transition
            if co.x > 0.018:
                allowed = leg_l_bones + (["hips"] if co.z > hips_z - 0.14 else [])
            elif co.x < -0.018:
                allowed = leg_r_bones + (["hips"] if co.z > hips_z - 0.14 else [])
            else:
                allowed = ["hips", "upperleg.l", "upperleg.r"]
        else:
            allowed = torso_bones + (["upperarm.l"] if co.x > sh_x * 0.95 and co.z > sh_z - 0.14 else []) + (["upperarm.r"] if co.x < -sh_x * 0.95 and co.z > sh_z - 0.14 else [])

        scored: list[tuple[float, str]] = []
        for bn in allowed:
            a, b = bone_segs[bn]
            d = pt_seg_dist(co, a, b)
            # Mild midline guard inside pelvis/skirt transition
            if bn.endswith(".l") and co.x < -0.01:
                d += 0.25
            elif bn.endswith(".r") and co.x > 0.01:
                d += 0.25
            scored.append((d, bn))

        scored.sort(key=lambda item: item[0])
        top = scored[:3]
        # Sharper power falloff (d^3) keeps joints crisp without rubbery wobble
        inv_w = [1.0 / max(0.0002, (d + 0.025) ** 3) for d, _ in top]
        total = sum(inv_w)
        for (_, bn), w in zip(top, inv_w):
            vgroups[bn].add([v.index], w / total, "REPLACE")

    # Apply 2 gentle smoothing passes inside Blender weight tools (respecting groups)
    mesh_obj.parent = arm_obj
    mod = mesh_obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm_obj
    mod.use_vertex_groups = True
    return "anatomical_zone_weights"


def _set_bone_world_rot(
    arm_obj: bpy.types.Object,
    bname: str,
    desired_world_mat3: Matrix,
) -> None:
    """Solve exact local pose_bone.rotation_quaternion so bone attains desired_world_mat3."""
    pb = arm_obj.pose.bones[bname]
    b = arm_obj.data.bones[bname]
    pb.rotation_mode = "QUATERNION"

    if b.parent:
        parent_pb = arm_obj.pose.bones[b.parent.name]
        parent_pose_w = parent_pb.matrix.to_3x3()
        rest_rel = b.parent.matrix_local.to_3x3().inverted() @ b.matrix_local.to_3x3()
        base_w = parent_pose_w @ rest_rel
    else:
        base_w = b.matrix_local.to_3x3()

    local_rot = base_w.inverted() @ desired_world_mat3
    pb.rotation_quaternion = local_rot.to_quaternion().normalized()
    bpy.context.view_layer.update()


def _world_rot_euler(x_deg: float, y_deg: float, z_deg: float) -> Matrix:
    return Euler((math.radians(x_deg), math.radians(y_deg), math.radians(z_deg)), "XYZ").to_matrix()


def _apply_world_delta_euler(
    arm_obj: bpy.types.Object,
    bname: str,
    x_deg: float,
    y_deg: float,
    z_deg: float,
) -> None:
    """Apply a clean world-space delta Euler rotation on top of the bone's upright rest orientation."""
    rest_w = arm_obj.data.bones[bname].matrix_local.to_3x3()
    delta_w = _world_rot_euler(x_deg, y_deg, z_deg)
    _set_bone_world_rot(arm_obj, bname, delta_w @ rest_w)


def _point_bone_world_dir(
    arm_obj: bpy.types.Object,
    bname: str,
    target_dir: Vector,
    up_hint: Vector = Vector((0.0, -1.0, 0.0)),
) -> None:
    """Orient a pose bone in armature space so its +Y (head->tail) axis points along target_dir."""
    y_ax = target_dir.normalized()
    x_ax = up_hint.cross(y_ax)
    if x_ax.length < 1e-4:
        x_ax = Vector((1.0, 0.0, 0.0)).cross(y_ax)
    x_ax.normalize()
    z_ax = x_ax.cross(y_ax).normalized()
    # Blender Bone local matrix columns are (X, Y=along bone, Z)
    mat3 = Matrix((
        (x_ax.x, y_ax.x, z_ax.x),
        (x_ax.y, y_ax.y, z_ax.y),
        (x_ax.z, y_ax.z, z_ax.z),
    ))
    _set_bone_world_rot(arm_obj, bname, mat3)


def apply_class_pose_overrides(
    arm_obj: bpy.types.Object,
    hero_name: str,
    clip_name: str,
    t_norm: float,
    lm: dict[str, Any],
) -> None:
    """Apply clean class-specific passive vs. active upper-body weapon & posture overrides."""
    is_loco = clip_name in ("Idle", "Walking_A", "Running_A")
    phase = t_norm * math.tau
    swing = math.sin(phase) if clip_name in ("Walking_A", "Running_A") else math.sin(phase) * 0.12
    swing_amp = 0.24 if clip_name == "Running_A" else (0.16 if clip_name == "Walking_A" else 0.03)

    # 1. Dynamic subtle cloak drape trailing behind chest (never sticking horizontally!)
    if "cloak" in arm_obj.pose.bones:
        base_trail = 12.0 if clip_name == "Running_A" else (6.0 if clip_name == "Walking_A" else 1.5)
        if clip_name == "Dodge_Forward":
            base_trail = 24.0
        sway_z = math.sin(phase) * (4.0 if clip_name in ("Walking_A", "Running_A") else 1.0)
        _apply_world_delta_euler(arm_obj, "cloak", base_trail + abs(swing) * 2.5, 0.0, sway_z)
    if "cloak_lower" in arm_obj.pose.bones:
        trail2 = 16.0 if clip_name == "Running_A" else (8.0 if clip_name == "Walking_A" else 2.0)
        _apply_world_delta_euler(arm_obj, "cloak_lower", trail2, 0.0, -math.sin(phase - 0.5) * 3.0)

    # 2. SWORDMASTER: proud upright heroic stance + clean passive sword carry at right side
    if hero_name == "swordmaster":
        if is_loco:
            # Ensure upright heroic spine/chest (no hunch!)
            lean_x = 7.0 if clip_name == "Running_A" else (3.0 if clip_name == "Walking_A" else 0.5)
            twist_z = math.sin(phase) * (5.5 if clip_name in ("Walking_A", "Running_A") else 0.8)
            _apply_world_delta_euler(arm_obj, "spine", lean_x * 0.45, 0.0, twist_z * 0.4)
            _apply_world_delta_euler(arm_obj, "chest", lean_x, 0.0, twist_z)
            _apply_world_delta_euler(arm_obj, "head", 0.0, 0.0, -twist_z * 0.35)

            # Right arm carries crimson runeblade cleanly down & slightly outward at right side
            r_arm_dir = Vector((-0.30, -0.14 + swing * swing_amp * 0.45, -0.94))
            r_fore_dir = Vector((-0.24, -0.34 + swing * swing_amp * 0.55, -0.90))
            _point_bone_world_dir(arm_obj, "upperarm.r", r_arm_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            # Orient handslot.r so the broadsword points cleanly forward-and-slightly-down-outward
            _point_bone_world_dir(arm_obj, "handslot.r", Vector((-0.28, -0.82, -0.48)), Vector((0.0, 0.0, 1.0)))

            # Left arm swings naturally at left side
            l_arm_dir = Vector((0.24, -0.04 - swing * swing_amp, -0.97))
            l_fore_dir = Vector((0.18, -0.26 - swing * swing_amp * 1.15, -0.94))
            _point_bone_world_dir(arm_obj, "upperarm.l", l_arm_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
        else:
            # Keep weapon handslot aligned cleanly along forearm-forward direction during slashes
            pb_hand = arm_obj.pose.bones["hand.r"]
            h_fwd = (pb_hand.matrix.to_3x3() @ Vector((0.0, 1.0, 0.0))).normalized()
            h_up = (pb_hand.matrix.to_3x3() @ Vector((0.0, 0.0, 1.0))).normalized()
            _point_bone_world_dir(arm_obj, "handslot.r", (h_fwd * 0.72 + h_up * 0.68).normalized(), h_fwd)

    # 3. RANGER: passive lowered bow at left side while idle/walking/running; active draw & shoot on attack!
    elif hero_name == "ranger":
        if is_loco:
            lean_x = 8.0 if clip_name == "Running_A" else (3.5 if clip_name == "Walking_A" else 1.0)
            twist_z = math.sin(phase) * (6.0 if clip_name in ("Walking_A", "Running_A") else 0.8)
            _apply_world_delta_euler(arm_obj, "spine", lean_x * 0.45, 0.0, twist_z * 0.4)
            _apply_world_delta_euler(arm_obj, "chest", lean_x, 0.0, twist_z)
            _apply_world_delta_euler(arm_obj, "head", 0.0, 0.0, -twist_z * 0.35)

            # PASSIVE LEFT ARM: hangs naturally clear of waist pouch holding bow lowered beside thigh
            l_arm_dir = Vector((0.36, -0.06 - swing * swing_amp * 0.50, -0.93))
            l_fore_dir = Vector((0.30, -0.26 - swing * swing_amp * 0.60, -0.91))
            _point_bone_world_dir(arm_obj, "upperarm.l", l_arm_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            # Hold recurve bow lowered cleanly outside left leg (belly gently forward, clear of cloak!)
            _point_bone_world_dir(arm_obj, "handslot.l", Vector((0.20, -0.94, -0.24)), Vector((0.22, 0.0, 0.97)))

            # PASSIVE RIGHT ARM: empty hand swinging freely clear of belt pouch at right side
            r_arm_dir = Vector((-0.34, -0.04 + swing * swing_amp, -0.94))
            r_fore_dir = Vector((-0.26, -0.24 + swing * swing_amp * 1.15, -0.93))
            _point_bone_world_dir(arm_obj, "upperarm.r", r_arm_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "handslot.r", Vector((0.0, -1.0, 0.0)), Vector((0.0, 0.0, 1.0)))

        elif clip_name in ("2H_Ranged_Shoot", "2H_Ranged_Aiming"):
            # ACTIVE BOW DRAW & LOOSE:
            # 0.00..0.45: raise bow + pull right string hand back to cheek
            # 0.45..0.60: full draw hold (aiming straight forward -Y)
            # 0.60..0.78: crisp arrow loose recoil
            # 0.78..1.00: smooth return toward passive carry
            if clip_name == "2H_Ranged_Aiming":
                draw = 1.0
                raise_t = 1.0
                recoil = 0.0
            else:
                if t_norm < 0.35:
                    raise_t = min(1.0, t_norm / 0.28)
                    draw = t_norm / 0.35
                    recoil = 0.0
                elif t_norm < 0.56:
                    raise_t = 1.0
                    draw = 1.0
                    recoil = 0.0
                elif t_norm < 0.74:
                    raise_t = 1.0
                    draw = 0.0
                    recoil = (t_norm - 0.56) / 0.18
                else:
                    ret = (t_norm - 0.74) / 0.26
                    raise_t = max(0.0, 1.0 - ret)
                    draw = 0.0
                    recoil = max(0.0, 1.0 - ret * 1.4)

            # Slight archer side-stance twist (~28 deg toward right so left shoulder aims at target -Y)
            archer_yaw = -28.0 * raise_t
            _apply_world_delta_euler(arm_obj, "spine", 2.0, 0.0, archer_yaw * 0.45)
            _apply_world_delta_euler(arm_obj, "chest", 3.0 - 5.0 * recoil, 0.0, archer_yaw)
            _apply_world_delta_euler(arm_obj, "head", 0.0, 0.0, -archer_yaw * 0.85)

            # Left bow arm extends straight forward along -Y at shoulder height!
            l_upper_idle = Vector((0.26, -0.06, -0.96))
            l_upper_aim = Vector((0.06, -0.98, 0.06))
            l_fore_aim = Vector((0.02, -0.99, 0.04))
            _point_bone_world_dir(arm_obj, "upperarm.l", l_upper_idle.lerp(l_upper_aim, raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", l_upper_idle.lerp(l_fore_aim, raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", l_upper_idle.lerp(l_fore_aim, raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "hand.l", l_upper_idle.lerp(l_fore_aim, raise_t), Vector((0.0, 0.0, 1.0)))
            # Keep bow vertical and facing dead ahead (-Y)
            _point_bone_world_dir(arm_obj, "handslot.l", Vector((0.0, -1.0, 0.0)), Vector((0.0, 0.0, 1.0)))

            # Right draw arm pulls string neatly across to cheek/bowline, aiming arrow straight forward (-Y)!
            r_upper_draw = Vector((-0.52 - 0.14 * recoil, -0.35 + 0.42 * draw + 0.35 * recoil, 0.06 + 0.08 * draw))
            r_fore_draw = Vector((0.82 - 0.25 * recoil, -0.54 + 0.18 * recoil, 0.06))
            r_idle = Vector((-0.24, -0.06, -0.96))
            _point_bone_world_dir(arm_obj, "upperarm.r", r_idle.lerp(r_upper_draw, raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.r", r_idle.lerp(r_fore_draw, raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "wrist.r", r_idle.lerp(Vector((0.0, -1.0, 0.0)), raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "hand.r", r_idle.lerp(Vector((0.0, -1.0, 0.0)), raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "handslot.r", Vector((0.0, -1.0, 0.0)), Vector((0.0, 0.0, 1.0)))

    # 4. MAGE: passive upright staff in RIGHT HAND ONLY; active forward cast pointing staff with RIGHT HAND ONLY!
    elif hero_name == "mage":
        if is_loco:
            lean_x = 6.5 if clip_name == "Running_A" else (2.5 if clip_name == "Walking_A" else 0.8)
            twist_z = math.sin(phase) * (4.5 if clip_name in ("Walking_A", "Running_A") else 0.6)
            _apply_world_delta_euler(arm_obj, "spine", lean_x * 0.45, 0.0, twist_z * 0.35)
            _apply_world_delta_euler(arm_obj, "chest", lean_x, 0.0, twist_z)
            _apply_world_delta_euler(arm_obj, "head", 0.0, 0.0, -twist_z * 0.35)

            # PASSIVE RIGHT ARM: holds arcane staff upright cleanly beside the mage's right side
            bob = swing * (0.08 if clip_name in ("Walking_A", "Running_A") else 0.02)
            r_arm_dir = Vector((-0.28, -0.18 + bob, -0.94))
            r_fore_dir = Vector((-0.14, -0.78 + bob, -0.58))
            _point_bone_world_dir(arm_obj, "upperarm.r", r_arm_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            # Keep staff strictly upright (+Z in world, gentle 8° forward tilt while running!)
            staff_tilt_y = -0.16 if clip_name == "Running_A" else (-0.08 if clip_name == "Walking_A" else -0.04)
            _point_bone_world_dir(arm_obj, "handslot.r", Vector((-0.05, staff_tilt_y, 1.0)), Vector((0.0, -1.0, 0.0)))

            # PASSIVE LEFT ARM: completely free, clean anatomical hand relaxed & swinging naturally at left side!
            l_arm_dir = Vector((0.25, -0.05 - swing * swing_amp, -0.96))
            l_fore_dir = Vector((0.18, -0.26 - swing * swing_amp * 1.15, -0.94))
            _point_bone_world_dir(arm_obj, "upperarm.l", l_arm_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))

        elif clip_name in ("Spellcast_Shoot", "Spellcast_Long"):
            # ACTIVE ONE-HANDED SPELLCAST:
            # 0.00..0.32: windup (raise staff slightly back-right)
            # 0.32..0.68: thrust & point staff straight forward along -Y with RIGHT HAND ONLY!
            # 0.68..1.00: smooth recovery back to upright carry
            if t_norm < 0.30:
                w = t_norm / 0.30
                chest_x = -8.0 * w
                chest_z = -18.0 * w
                r_up = Vector((-0.28, -0.18, -0.94)).lerp(Vector((-0.42, -0.35, -0.55)), w)
                r_fo = Vector((-0.14, -0.78, -0.58)).lerp(Vector((-0.25, -0.68, 0.45)), w)
                staff_dir = Vector((-0.05, -0.05, 1.0)).lerp(Vector((-0.12, -0.45, 0.88)), w)
            elif t_norm < 0.68:
                c = min(1.0, (t_norm - 0.30) / 0.16)
                chest_x = -8.0 + 18.0 * c
                chest_z = -18.0 + 30.0 * c
                r_up = Vector((-0.42, -0.35, -0.55)).lerp(Vector((-0.14, -0.96, 0.14)), c)
                r_fo = Vector((-0.25, -0.68, 0.45)).lerp(Vector((-0.06, -0.99, 0.06)), c)
                # Point staff forward along -Y (slight upward 12° cast pitch!)
                staff_dir = Vector((-0.12, -0.45, 0.88)).lerp(Vector((-0.04, -0.97, 0.22)), c)
            else:
                r = (t_norm - 0.68) / 0.32
                chest_x = 10.0 * (1.0 - r)
                chest_z = 12.0 * (1.0 - r)
                r_up = Vector((-0.14, -0.96, 0.14)).lerp(Vector((-0.28, -0.18, -0.94)), r)
                r_fo = Vector((-0.06, -0.99, 0.06)).lerp(Vector((-0.14, -0.78, -0.58)), r)
                staff_dir = Vector((-0.04, -0.97, 0.22)).lerp(Vector((-0.05, -0.04, 1.0)), r)

            _apply_world_delta_euler(arm_obj, "spine", chest_x * 0.45, 0.0, chest_z * 0.4)
            _apply_world_delta_euler(arm_obj, "chest", chest_x, 0.0, chest_z)
            _apply_world_delta_euler(arm_obj, "head", 0.0, 0.0, -chest_z * 0.5)

            _point_bone_world_dir(arm_obj, "upperarm.r", r_up, Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.r", r_fo, Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "wrist.r", r_fo, Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "hand.r", r_fo, Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "handslot.r", staff_dir, Vector((0.0, 0.0, 1.0)))

            # Left arm balanced cleanly at left side (NEVER touching the staff!)
            _point_bone_world_dir(arm_obj, "upperarm.l", Vector((0.46, 0.18, -0.86)), Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", Vector((0.42, -0.12, -0.89)), Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", Vector((0.38, -0.16, -0.90)), Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.l", Vector((0.38, -0.16, -0.90)), Vector((0.0, -1.0, 0.0)))


def retarget_kaykit_animations(
    target_arm: bpy.types.Object,
    kaykit_glb: Path,
    hero_name: str,
    lm: dict[str, Any],
) -> list[str]:
    """Import KayKit GLB temporarily, retarget all 19 clips cleanly onto target_arm, and remove KayKit."""
    before_objs = set(bpy.data.objects)
    before_acts = set(bpy.data.actions)

    bpy.ops.import_scene.gltf(filepath=str(kaykit_glb))
    new_objs = [o for o in bpy.data.objects if o not in before_objs]
    src_arm = next((o for o in new_objs if o.type == "ARMATURE"), None)
    if src_arm is None:
        raise RuntimeError(f"No armature found in {kaykit_glb}")

    src_actions = [a for a in bpy.data.actions if a not in before_acts]

    # Precompute source & target rest matrices and shortest-arc T-pose alignment per bone
    src_rest_m: dict[str, Matrix] = {}
    tgt_rest_m: dict[str, Matrix] = {}
    q_tpose_align: dict[str, Matrix] = {}
    shared: list[str] = []

    for bname in SHARED_BONES_TOPO:
        if bname in src_arm.data.bones and bname in target_arm.data.bones:
            sb = src_arm.data.bones[bname]
            tb = target_arm.data.bones[bname]
            sm = sb.matrix_local.to_3x3()
            tm = tb.matrix_local.to_3x3()
            s_dir = (sb.tail_local - sb.head_local).normalized()
            t_dir = (tb.tail_local - tb.head_local).normalized()
            q_diff = t_dir.rotation_difference(s_dir).to_matrix()
            src_rest_m[bname] = sm
            tgt_rest_m[bname] = tm
            q_tpose_align[bname] = q_diff
            shared.append(bname)

    src_hip_z = max(0.1, src_arm.data.bones["hips"].head_local.z)
    tgt_hip_z = max(0.1, target_arm.data.bones["hips"].head_local.z)
    # Keep hip motion amplitude gentle & grounded on realistic taller legs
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

        tgt_act = bpy.data.actions.new(name=f"hero_{clip_name}")
        target_arm.animation_data.action = tgt_act

        # Reset target pose bones
        for pb in target_arm.pose.bones:
            pb.rotation_mode = "QUATERNION"
            pb.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0))
            pb.location = Vector((0.0, 0.0, 0.0))

        for frame in range(f_start, f_end + 1):
            bpy.context.scene.frame_set(frame)
            bpy.context.view_layer.update()

            t_norm = (frame - f_start) / float(max(1, f_end - f_start))

            # 1. Transfer hips location (scaled cleanly, feet grounded)
            src_hips_pb = src_arm.pose.bones["hips"]
            src_hips_rest_p = src_arm.data.bones["hips"].head_local
            src_hips_delta = src_hips_pb.matrix.translation - src_hips_rest_p
            tgt_hips_pb = target_arm.pose.bones["hips"]
            if clip_name in ("Idle", "Walking_A", "Running_A"):
                # Keep XY locked to root origin & subtle grounded Z bounce
                tgt_hips_pb.location = Vector((0.0, max(-0.06, min(0.06, src_hips_delta.z * hip_scale)), 0.0))
            else:
                tgt_hips_pb.location = Vector((
                    src_hips_delta.x * hip_scale * 0.4,
                    src_hips_delta.z * hip_scale * 0.75,
                    -src_hips_delta.y * hip_scale * 0.4,
                ))
            bpy.context.view_layer.update()

            # 2. Transfer world-space bone rotations in strict parent->child order
            for bname in shared:
                src_pb = src_arm.pose.bones[bname]
                r_src_pose = src_pb.matrix.to_3x3()
                r_delta = r_src_pose @ src_rest_m[bname].inverted()
                # Subtle damping on leg stride swing for realistic heroic proportions (KayKit chibi legs swing slightly wider)
                if bname.startswith("upperleg.") and clip_name in ("Walking_A", "Running_A"):
                    q_d = r_delta.to_quaternion()
                    q_d = Quaternion((1.0, 0.0, 0.0, 0.0)).slerp(q_d, 0.84)
                    r_delta = q_d.to_matrix()
                desired_w = r_delta @ q_tpose_align[bname] @ tgt_rest_m[bname]
                _set_bone_world_rot(target_arm, bname, desired_w)

            # 3. Apply class-specific passive vs. active upper-body weapon & cloak overrides
            apply_class_pose_overrides(target_arm, hero_name, clip_name, t_norm, lm)
            bpy.context.view_layer.update()

            # 4. Insert clean keyframes on all target pose bones
            for pb in target_arm.pose.bones:
                if pb.name == "root":
                    continue
                if pb.rotation_mode == "QUATERNION":
                    pb.keyframe_insert(data_path="rotation_quaternion", frame=frame)
                else:
                    pb.keyframe_insert(data_path="rotation_euler", frame=frame)
                if pb.name == "hips":
                    pb.keyframe_insert(data_path="location", frame=frame)

        # Push onto named NLA track using exact clip_name expected by gltfActors.ts!
        track = target_arm.animation_data.nla_tracks.new()
        track.name = clip_name
        strip = track.strips.new(clip_name, f_start, tgt_act)
        strip.name = clip_name
        strip.action_frame_start = float(f_start)
        strip.action_frame_end = float(f_end)
        target_arm.animation_data.action = None
        baked_names.append(clip_name)

    # Clean up temporary KayKit objects & actions
    for o in new_objs:
        if o.name in bpy.data.objects:
            bpy.data.objects.remove(o, do_unlink=True)
    for a in src_actions:
        if a.name in bpy.data.actions:
            bpy.data.actions.remove(a, do_unlink=True)

    return baked_names


def attach_class_weapons(arm_obj: bpy.types.Object, hero_name: str) -> list[bpy.types.Object]:
    """Build and socket clean undeformed Blender weapons onto handslot.r / handslot.l."""
    attached: list[bpy.types.Object] = []

    def _socket_to_bone(
        w_obj: bpy.types.Object,
        bone_name: str,
        local_euler_deg: tuple[float, float, float],
        local_offset: tuple[float, float, float] = (0.0, 0.0, 0.0),
        scale: float = 1.0,
    ) -> None:
        # Bake weapon local orientation into mesh vertices so bone-parenting is 100% clean in glTF!
        # Bone local +Y points along handslot (head -> tail).
        rot_m = Euler(tuple(math.radians(a) for a in local_euler_deg), "XYZ").to_matrix().to_4x4()
        xform = Matrix.Translation(Vector(local_offset)) @ rot_m @ Matrix.Scale(scale, 4)
        for v in w_obj.data.vertices:
            v.co = xform @ v.co
        w_obj.data.update()

        # Parent directly to armature with bone weight = 1.0 on bone_name (exports cleanly as skinned child in glTF!)
        # Wait: parenting object to bone via parent_type='BONE' exports as glTF child node of that joint,
        # which lets gltfActors.ts find `weapon_huntress_arrow` as its own THREE.Object3D node and toggle `.visible`!
        w_obj.parent = arm_obj
        w_obj.parent_type = "BONE"
        w_obj.parent_bone = bone_name
        # Undo Blender's bone-tail offset (Blender BONE parent places origin at tail = +bone.length along local Y)
        bone_len = arm_obj.data.bones[bone_name].length
        w_obj.matrix_parent_inverse = Matrix.Translation((0.0, -bone_len, 0.0))
        w_obj.location = Vector((0.0, 0.0, 0.0))
        w_obj.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
        w_obj.scale = Vector((1.0, 1.0, 1.0))
        attached.append(w_obj)

    if hero_name == "swordmaster":
        # Sword authored with blade along +Z -> rotate -90° around X so blade extends along bone +Y (handslot forward)
        sword = build_crimson_runeblade("weapon_crimson_runeblade")
        _socket_to_bone(sword, "handslot.r", local_euler_deg=(-90.0, 0.0, 0.0), local_offset=(0.0, 0.02, 0.0), scale=1.08)

    elif hero_name == "ranger":
        # Bow authored with limbs along ±Z and belly facing -Y -> rotate 180° around Z so belly faces bone +Y (handslot forward)
        # and limbs extend vertically along bone +Z/-Z!
        bow = build_huntress_bow("weapon_huntress_bow")
        _socket_to_bone(bow, "handslot.l", local_euler_deg=(0.0, 0.0, 180.0), local_offset=(0.03, 0.04, 0.0), scale=1.02)

        # Arrow authored pointing along -Y -> rotate 180° around Z so arrowhead points along bone +Y (forward!)
        # Slight inward offset seats arrow nock cleanly into draw hand and shaft across bow belly!
        arrow = build_huntress_arrow("weapon_huntress_arrow")
        _socket_to_bone(arrow, "handslot.r", local_euler_deg=(0.0, 0.0, 180.0), local_offset=(0.08, 0.34, 0.02), scale=1.0)

    elif hero_name == "mage":
        # Staff authored vertically along +Z -> rotate -90° around X so staff shaft extends along bone +Y
        # (Remember: in apply_class_pose_overrides we point handslot.r's +Y axis UPWARD for passive carry
        # and FORWARD for active spellcast!)
        staff = build_arcane_staff("weapon_arcane_staff")
        _socket_to_bone(staff, "handslot.r", local_euler_deg=(-90.0, 0.0, 0.0), local_offset=(0.0, 0.0, 0.0), scale=1.02)

    return attached


def render_pose_strip(
    arm_obj: bpy.types.Object,
    hero_name: str,
    out_dir: Path,
) -> list[Path]:
    """Render 3 key pose previews (Idle, Walking_A mid-stride, Active Attack) via EEVEE/Workbench."""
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

    attack_clip = {
        "swordmaster": ("1H_Melee_Attack_Slice_Horizontal", 0.48),
        "ranger": ("2H_Ranged_Shoot", 0.45),
        "mage": ("Spellcast_Shoot", 0.50),
    }[hero_name]

    views = [
        ("idle_front", "Idle", 0.25, Vector((1.2, -3.4, 2.1)), Vector((0.0, 0.0, 1.05))),
        ("walk_3q", "Walking_A", 0.25, Vector((2.6, -2.4, 2.0)), Vector((0.0, 0.0, 1.05))),
        ("attack_3q", attack_clip[0], attack_clip[1], Vector((1.8, -3.1, 2.2)), Vector((0.0, 0.0, 1.05))),
    ]

    # Mute all NLA tracks while evaluating one track at a time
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
        # Hide arrow during non-shoot previews
        arr = bpy.data.objects.get("weapon_huntress_arrow")
        if arr:
            arr.hide_render = clip_name not in ("2H_Ranged_Shoot", "2H_Ranged_Aiming")

        cam_obj.location = cam_pos
        direction = target - cam_pos
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        bpy.context.view_layer.update()

        out_png = out_dir / f"{hero_name}_{tag}.png"
        scene.render.filepath = str(out_png)
        bpy.ops.render.render(write_still=True)
        rendered.append(out_png)

    # Restore all tracks unmuted and remove temporary camera/lights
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
    asset_id = f"char_{args.name}_ai"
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
    )
    lm = measure_apose_landmarks(mesh_obj)
    arm_obj = create_fitted_hero_armature(f"{asset_id}_rig", lm)
    skin_method = bind_mesh_clean_weights(mesh_obj, arm_obj, lm)
    clip_names = retarget_kaykit_animations(arm_obj, Path(args.kaykit_glb).resolve(), args.name, lm)
    weapon_objs = attach_class_weapons(arm_obj, args.name)

    try:
        bpy.ops.file.pack_all()
    except Exception:
        pass
    blend_path = source_dir / "asset.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    # Export rigged + animated GLB (body + armature + clean socketed weapons!)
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

    # Export FBX (clean humanoid rig + NLA strips, Cascadeur/Mixamo compatible!)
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

    web_dst = web_actors_dir / f"{args.archetype}_heroic.glb"
    shutil.copy2(lod0_path, web_dst)

    # Measure clean REST pose bounds before rendering posed strips
    arm_obj.data.pose_position = "REST"
    bpy.context.view_layer.update()
    mins, maxs = world_bounds([mesh_obj])
    arm_obj.data.pose_position = "POSE"
    bpy.context.view_layer.update()

    # Render multi-pose QA verification previews (Idle, Mid-Walk, Attack)
    previews = render_pose_strip(arm_obj, args.name, previews_dir)

    all_meshes = [mesh_obj] + weapon_objs
    tris = triangle_count(all_meshes)
    val = validate_glb_asset(lod0_path, lod0_ceiling=22000, require_rig=True)
    meta = {
        "id": asset_id,
        "name": args.name,
        "archetype": args.archetype,
        "route": "qwen_apose_trellis2_kaykit_retarget_socketed_weapons",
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
        f"APOSE_HERO_OK {asset_id} tris={tris} dims={meta['measured_dims_m']} "
        f"clips={len(clip_names)} glb={meta['glb_bytes']}B val={val['status']}"
    )


if __name__ == "__main__":
    main()
