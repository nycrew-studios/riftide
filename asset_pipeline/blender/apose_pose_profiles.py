"""Class & enemy upper-body pose override profiles for A-pose auto-rigged characters.

Keeps passive locomotion weapon carry crisp and distinct from active combat swings,
bow draws, spellcasts, shield blocks, and heavy boss slams.
"""

from __future__ import annotations

import math
from typing import Any

import bpy
from mathutils import Euler, Matrix, Vector

ATTACK_PREVIEW_CLIPS: dict[str, tuple[str, float]] = {
    "swordmaster": ("2H_Melee_Attack_Slice", 0.48),
    "ranger": ("2H_Ranged_Shoot", 0.45),
    "mage": ("Spellcast_Shoot", 0.50),
    "ash_stalker": ("1H_Melee_Attack_Slice_Horizontal", 0.48),
    "ironclad_bulwark": ("2H_Melee_Attack_Chop", 0.50),
    "lantern_acolyte": ("Spellcast_Shoot", 0.50),
    "greatbell_warden": ("2H_Melee_Attack_Chop", 0.52),
}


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
    mat3 = Matrix(
        (
            (x_ax.x, y_ax.x, z_ax.x),
            (x_ax.y, y_ax.y, z_ax.y),
            (x_ax.z, y_ax.z, z_ax.z),
        )
    )
    _set_bone_world_rot(arm_obj, bname, mat3)


def _orient_melee_handslot(arm_obj: bpy.types.Object, side: str = "r") -> None:
    pb_hand = arm_obj.pose.bones[f"hand.{side}"]
    h_fwd = (pb_hand.matrix.to_3x3() @ Vector((0.0, 1.0, 0.0))).normalized()
    h_up = (pb_hand.matrix.to_3x3() @ Vector((0.0, 0.0, 1.0))).normalized()
    _point_bone_world_dir(arm_obj, f"handslot.{side}", (h_fwd * 0.72 + h_up * 0.68).normalized(), h_fwd)


def _orient_shield_handslot(arm_obj: bpy.types.Object, blocking: bool = False) -> None:
    """Keep left-hand offhand shield facing cleanly outward/forward on handslot.l."""
    if blocking:
        _point_bone_world_dir(arm_obj, "handslot.l", Vector((0.08, -0.98, 0.14)), Vector((0.0, 0.0, 1.0)))
    else:
        _point_bone_world_dir(arm_obj, "handslot.l", Vector((0.68, -0.70, -0.18)), Vector((0.0, 0.0, 1.0)))


def _apply_cloak_drape(arm_obj: bpy.types.Object, clip_name: str, phase: float, swing: float) -> None:
    if "cloak" in arm_obj.pose.bones:
        base_trail = 12.0 if clip_name == "Running_A" else (6.0 if clip_name == "Walking_A" else 1.5)
        if clip_name == "Dodge_Forward":
            base_trail = 24.0
        sway_z = math.sin(phase) * (4.0 if clip_name in ("Walking_A", "Running_A") else 1.0)
        _apply_world_delta_euler(arm_obj, "cloak", base_trail + abs(swing) * 2.5, 0.0, sway_z)
    if "cloak_lower" in arm_obj.pose.bones:
        trail2 = 16.0 if clip_name == "Running_A" else (8.0 if clip_name == "Walking_A" else 2.0)
        _apply_world_delta_euler(arm_obj, "cloak_lower", trail2, 0.0, -math.sin(phase - 0.5) * 3.0)


def apply_pose_profile(
    arm_obj: bpy.types.Object,
    profile_name: str,
    clip_name: str,
    t_norm: float,
    lm: dict[str, Any],
) -> None:
    """Apply class/enemy passive vs. active upper-body weapon & posture overrides."""
    is_loco = clip_name in ("Idle", "Walking_A", "Running_A")
    is_block = clip_name in ("Block", "Blocking")
    phase = t_norm * math.tau
    swing = math.sin(phase) if clip_name in ("Walking_A", "Running_A") else math.sin(phase) * 0.12
    swing_amp = 0.24 if clip_name == "Running_A" else (0.16 if clip_name == "Walking_A" else 0.03)

    _apply_cloak_drape(arm_obj, clip_name, phase, swing)

    # ------------------------------------------------------------------
    # 1. SWORDMASTER (Hero) — two-handed heavy longsword stance (no shield, no blocking!)
    # ------------------------------------------------------------------
    if profile_name == "swordmaster":
        if is_loco:
            lean_x = 9.0 if clip_name == "Running_A" else (4.0 if clip_name == "Walking_A" else 1.5)
            twist_z = -14.0 + math.sin(phase) * (5.0 if clip_name in ("Walking_A", "Running_A") else 0.8)
            _apply_world_delta_euler(arm_obj, "spine", lean_x * 0.45, 0.0, twist_z * 0.4)
            _apply_world_delta_euler(arm_obj, "chest", lean_x, 0.0, twist_z)
            _apply_world_delta_euler(arm_obj, "head", 0.0, 0.0, -twist_z * 0.72)

            # Both hands grip the two-handed longsword hilt in front of the right hip,
            # carrying the heavy blade cleanly angled out to the right-forward low guard!
            bob = swing * (0.09 if clip_name == "Running_A" else (0.05 if clip_name == "Walking_A" else 0.015))
            r_arm_dir = Vector((-0.16, -0.34 + bob, -0.92))
            r_fore_dir = Vector((0.34, -0.78 + bob, -0.52))
            _point_bone_world_dir(arm_obj, "upperarm.r", r_arm_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            # Heavy longsword points right-forward and slightly upward/outward in classic 2H combat ready guard!
            blade_dir = Vector((-0.78, -0.52 + bob * 0.3, 0.34 if clip_name == "Idle" else 0.14))
            _point_bone_world_dir(arm_obj, "handslot.r", blade_dir, Vector((0.0, 0.0, 1.0)))

            # Left arm crosses cleanly across torso to clasp lower grip/pommel right below right hand!
            l_arm_dir = Vector((0.06, -0.44 + bob, -0.89))
            l_fore_dir = Vector((-0.76, -0.58 + bob, -0.28))
            _point_bone_world_dir(arm_obj, "upperarm.l", l_arm_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
        elif clip_name in ("2H_Melee_Attack_Slice", "2H_Melee_Attack_Chop", "1H_Melee_Attack_Slice_Horizontal", "1H_Melee_Attack_Chop", "1H_Melee_Attack_Slice_Diagonal"):
            # True two-handed heavy longsword swing: both hands stay locked together on the 2H hilt!
            is_overhead = "Chop" in clip_name
            if is_overhead:
                # Overhead heavy slam: 0..0.38 raise high above head -> 0.38..0.62 slam down -> 0.62..1.0 recover
                if t_norm < 0.38:
                    u = t_norm / 0.38
                    chest_x, chest_z = -18.0 * u, -16.0 * u
                    r_up = Vector((-0.16, -0.34, -0.92)).lerp(Vector((-0.24, -0.32, 0.92)), u)
                    r_fo = Vector((0.34, -0.78, -0.52)).lerp(Vector((0.28, -0.18, 0.94)), u)
                    l_up = Vector((0.06, -0.44, -0.89)).lerp(Vector((0.18, -0.42, 0.88)), u)
                    l_fo = Vector((-0.76, -0.58, -0.28)).lerp(Vector((-0.44, -0.22, 0.86)), u)
                    blade_d = Vector((-0.78, -0.52, 0.34)).lerp(Vector((-0.14, 0.68, 0.72)), u)
                elif t_norm < 0.64:
                    u = min(1.0, (t_norm - 0.38) / 0.16)
                    chest_x, chest_z = -18.0 + 44.0 * u, -16.0 + 28.0 * u
                    r_up = Vector((-0.24, -0.32, 0.92)).lerp(Vector((-0.18, -0.88, -0.44)), u)
                    r_fo = Vector((0.28, -0.18, 0.94)).lerp(Vector((0.22, -0.86, -0.46)), u)
                    l_up = Vector((0.18, -0.42, 0.88)).lerp(Vector((0.10, -0.88, -0.46)), u)
                    l_fo = Vector((-0.44, -0.22, 0.86)).lerp(Vector((-0.42, -0.80, -0.42)), u)
                    blade_d = Vector((-0.14, 0.68, 0.72)).lerp(Vector((0.06, -0.90, -0.42)), u)
                else:
                    u = (t_norm - 0.64) / 0.36
                    chest_x, chest_z = 26.0 * (1.0 - u), 12.0 * (1.0 - u) - 14.0 * u
                    r_up = Vector((-0.18, -0.88, -0.44)).lerp(Vector((-0.16, -0.34, -0.92)), u)
                    r_fo = Vector((0.22, -0.86, -0.46)).lerp(Vector((0.34, -0.78, -0.52)), u)
                    l_up = Vector((0.10, -0.88, -0.46)).lerp(Vector((0.06, -0.44, -0.89)), u)
                    l_fo = Vector((-0.42, -0.80, -0.42)).lerp(Vector((-0.76, -0.58, -0.28)), u)
                    blade_d = Vector((0.06, -0.90, -0.42)).lerp(Vector((-0.78, -0.52, 0.34)), u)
            else:
                # Wide horizontal 2H cleave: 0..0.34 coil right -> 0.34..0.62 sweeping cleave left -> 0.62..1.0 recover
                if t_norm < 0.34:
                    u = t_norm / 0.34
                    chest_x, chest_z = 4.0 * u, -48.0 * u
                    r_up = Vector((-0.16, -0.34, -0.92)).lerp(Vector((-0.76, 0.36, -0.52)), u)
                    r_fo = Vector((0.34, -0.78, -0.52)).lerp(Vector((-0.56, 0.62, 0.54)), u)
                    l_up = Vector((0.06, -0.44, -0.89)).lerp(Vector((-0.34, -0.78, -0.52)), u)
                    l_fo = Vector((-0.76, -0.58, -0.28)).lerp(Vector((-0.88, 0.24, 0.40)), u)
                    blade_d = Vector((-0.78, -0.52, 0.34)).lerp(Vector((-0.68, 0.68, 0.26)), u)
                elif t_norm < 0.64:
                    u = min(1.0, (t_norm - 0.34) / 0.18)
                    chest_x, chest_z = 4.0 + 10.0 * u, -48.0 + 102.0 * u
                    r_up = Vector((-0.76, 0.36, -0.52)).lerp(Vector((0.46, -0.82, -0.34)), u)
                    r_fo = Vector((-0.56, 0.62, 0.54)).lerp(Vector((0.78, -0.56, 0.24)), u)
                    l_up = Vector((-0.34, -0.78, -0.52)).lerp(Vector((0.76, -0.46, -0.44)), u)
                    l_fo = Vector((-0.88, 0.24, 0.40)).lerp(Vector((0.68, -0.68, 0.26)), u)
                    blade_d = Vector((-0.68, 0.68, 0.26)).lerp(Vector((0.86, -0.46, 0.18)), u)
                else:
                    u = (t_norm - 0.64) / 0.36
                    chest_x, chest_z = 14.0 * (1.0 - u), 54.0 * (1.0 - u) - 14.0 * u
                    r_up = Vector((0.46, -0.82, -0.34)).lerp(Vector((-0.16, -0.34, -0.92)), u)
                    r_fo = Vector((0.78, -0.56, 0.24)).lerp(Vector((0.34, -0.78, -0.52)), u)
                    l_up = Vector((0.76, -0.46, -0.44)).lerp(Vector((0.06, -0.44, -0.89)), u)
                    l_fo = Vector((0.68, -0.68, 0.26)).lerp(Vector((-0.76, -0.58, -0.28)), u)
                    blade_d = Vector((0.86, -0.46, 0.18)).lerp(Vector((-0.78, -0.52, 0.34)), u)

            _apply_world_delta_euler(arm_obj, "spine", chest_x * 0.45, 0.0, chest_z * 0.45)
            _apply_world_delta_euler(arm_obj, "chest", chest_x, 0.0, chest_z)
            _apply_world_delta_euler(arm_obj, "head", 0.0, 0.0, -chest_z * 0.65)
            _point_bone_world_dir(arm_obj, "upperarm.r", r_up, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.r", r_fo, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.r", r_fo, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.r", r_fo, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "handslot.r", blade_d, Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "upperarm.l", l_up, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", l_fo, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", l_fo, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.l", l_fo, Vector((0.0, -1.0, 0.0)))
        else:
            _orient_melee_handslot(arm_obj, "r")
        return

    # ------------------------------------------------------------------
    # 2. RANGER (Hero) — bow on handslot.l, nocked arrow on handslot.r
    # ------------------------------------------------------------------
    if profile_name == "ranger":
        if is_loco:
            lean_x = 8.0 if clip_name == "Running_A" else (3.5 if clip_name == "Walking_A" else 1.0)
            twist_z = math.sin(phase) * (6.0 if clip_name in ("Walking_A", "Running_A") else 0.8)
            _apply_world_delta_euler(arm_obj, "spine", lean_x * 0.45, 0.0, twist_z * 0.4)
            _apply_world_delta_euler(arm_obj, "chest", lean_x, 0.0, twist_z)
            _apply_world_delta_euler(arm_obj, "head", 0.0, 0.0, -twist_z * 0.35)

            l_arm_dir = Vector((0.36, -0.06 - swing * swing_amp * 0.50, -0.93))
            l_fore_dir = Vector((0.30, -0.26 - swing * swing_amp * 0.60, -0.91))
            _point_bone_world_dir(arm_obj, "upperarm.l", l_arm_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "handslot.l", Vector((0.20, -0.94, -0.24)), Vector((0.22, 0.0, 0.97)))

            r_arm_dir = Vector((-0.34, -0.04 + swing * swing_amp, -0.94))
            r_fore_dir = Vector((-0.26, -0.24 + swing * swing_amp * 1.15, -0.93))
            _point_bone_world_dir(arm_obj, "upperarm.r", r_arm_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "handslot.r", Vector((0.0, -1.0, 0.0)), Vector((0.0, 0.0, 1.0)))

        elif clip_name in ("2H_Ranged_Shoot", "2H_Ranged_Aiming"):
            if clip_name == "2H_Ranged_Aiming":
                draw, raise_t, recoil = 1.0, 1.0, 0.0
            else:
                if t_norm < 0.35:
                    raise_t = min(1.0, t_norm / 0.28)
                    draw = t_norm / 0.35
                    recoil = 0.0
                elif t_norm < 0.56:
                    raise_t, draw, recoil = 1.0, 1.0, 0.0
                elif t_norm < 0.74:
                    raise_t, draw = 1.0, 0.0
                    recoil = (t_norm - 0.56) / 0.18
                else:
                    ret = (t_norm - 0.74) / 0.26
                    raise_t = max(0.0, 1.0 - ret)
                    draw = 0.0
                    recoil = max(0.0, 1.0 - ret * 1.4)

            archer_yaw = -28.0 * raise_t
            _apply_world_delta_euler(arm_obj, "spine", 2.0, 0.0, archer_yaw * 0.45)
            _apply_world_delta_euler(arm_obj, "chest", 3.0 - 5.0 * recoil, 0.0, archer_yaw)
            _apply_world_delta_euler(arm_obj, "head", 0.0, 0.0, -archer_yaw * 0.85)

            l_upper_idle = Vector((0.26, -0.06, -0.96))
            l_upper_aim = Vector((0.06, -0.98, 0.06))
            l_fore_aim = Vector((0.02, -0.99, 0.04))
            _point_bone_world_dir(arm_obj, "upperarm.l", l_upper_idle.lerp(l_upper_aim, raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", l_upper_idle.lerp(l_fore_aim, raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", l_upper_idle.lerp(l_fore_aim, raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "hand.l", l_upper_idle.lerp(l_fore_aim, raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "handslot.l", Vector((0.0, -1.0, 0.0)), Vector((0.0, 0.0, 1.0)))

            r_upper_draw = Vector((-0.52 - 0.14 * recoil, -0.35 + 0.42 * draw + 0.35 * recoil, 0.06 + 0.08 * draw))
            r_fore_draw = Vector((0.82 - 0.25 * recoil, -0.54 + 0.18 * recoil, 0.06))
            r_idle = Vector((-0.24, -0.06, -0.96))
            _point_bone_world_dir(arm_obj, "upperarm.r", r_idle.lerp(r_upper_draw, raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.r", r_idle.lerp(r_fore_draw, raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "wrist.r", r_idle.lerp(Vector((0.0, -1.0, 0.0)), raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "hand.r", r_idle.lerp(Vector((0.0, -1.0, 0.0)), raise_t), Vector((0.0, 0.0, 1.0)))
            _point_bone_world_dir(arm_obj, "handslot.r", Vector((0.0, -1.0, 0.0)), Vector((0.0, 0.0, 1.0)))
        return

    # ------------------------------------------------------------------
    # 3. MAGE (Hero) & LANTERN ACOLYTE (Enemy Mage) — staff on handslot.r
    # ------------------------------------------------------------------
    if profile_name in ("mage", "lantern_acolyte"):
        hunch = 5.0 if profile_name == "lantern_acolyte" else 0.0
        if is_loco:
            lean_x = hunch + (6.5 if clip_name == "Running_A" else (2.5 if clip_name == "Walking_A" else 0.8))
            twist_z = math.sin(phase) * (4.5 if clip_name in ("Walking_A", "Running_A") else 0.6)
            _apply_world_delta_euler(arm_obj, "spine", lean_x * 0.45, 0.0, twist_z * 0.35)
            _apply_world_delta_euler(arm_obj, "chest", lean_x, 0.0, twist_z)
            _apply_world_delta_euler(arm_obj, "head", -hunch * 0.5, 0.0, -twist_z * 0.35)

            bob = swing * (0.08 if clip_name in ("Walking_A", "Running_A") else 0.02)
            r_arm_dir = Vector((-0.28, -0.18 + bob, -0.94))
            r_fore_dir = Vector((-0.14, -0.78 + bob, -0.58))
            _point_bone_world_dir(arm_obj, "upperarm.r", r_arm_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.r", r_fore_dir, Vector((0.0, -1.0, 0.0)))
            staff_tilt_y = -0.16 if clip_name == "Running_A" else (-0.08 if clip_name == "Walking_A" else -0.04)
            _point_bone_world_dir(arm_obj, "handslot.r", Vector((-0.05, staff_tilt_y, 1.0)), Vector((0.0, -1.0, 0.0)))

            l_arm_dir = Vector((0.25, -0.05 - swing * swing_amp, -0.96))
            l_fore_dir = Vector((0.18, -0.26 - swing * swing_amp * 1.15, -0.94))
            _point_bone_world_dir(arm_obj, "upperarm.l", l_arm_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.l", l_fore_dir, Vector((0.0, -1.0, 0.0)))

        elif clip_name in ("Spellcast_Shoot", "Spellcast_Long"):
            if t_norm < 0.30:
                w = t_norm / 0.30
                chest_x, chest_z = -8.0 * w, -18.0 * w
                r_up = Vector((-0.28, -0.18, -0.94)).lerp(Vector((-0.42, -0.35, -0.55)), w)
                r_fo = Vector((-0.14, -0.78, -0.58)).lerp(Vector((-0.25, -0.68, 0.45)), w)
                staff_dir = Vector((-0.05, -0.05, 1.0)).lerp(Vector((-0.12, -0.45, 0.88)), w)
            elif t_norm < 0.68:
                c = min(1.0, (t_norm - 0.30) / 0.16)
                chest_x, chest_z = -8.0 + 18.0 * c, -18.0 + 30.0 * c
                r_up = Vector((-0.42, -0.35, -0.55)).lerp(Vector((-0.14, -0.96, 0.14)), c)
                r_fo = Vector((-0.25, -0.68, 0.45)).lerp(Vector((-0.06, -0.99, 0.06)), c)
                staff_dir = Vector((-0.12, -0.45, 0.88)).lerp(Vector((-0.04, -0.97, 0.22)), c)
            else:
                r = (t_norm - 0.68) / 0.32
                chest_x, chest_z = 10.0 * (1.0 - r), 12.0 * (1.0 - r)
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

            _point_bone_world_dir(arm_obj, "upperarm.l", Vector((0.46, 0.18, -0.86)), Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", Vector((0.42, -0.12, -0.89)), Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", Vector((0.38, -0.16, -0.90)), Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.l", Vector((0.38, -0.16, -0.90)), Vector((0.0, -1.0, 0.0)))
        return

    # ------------------------------------------------------------------
    # 4. ASH STALKER (skeleton_minion) — predatory lean + jagged cleaver
    # ------------------------------------------------------------------
    if profile_name == "ash_stalker":
        if is_loco:
            lean_x = 12.0 if clip_name == "Running_A" else (8.0 if clip_name == "Walking_A" else 6.0)
            twist_z = math.sin(phase) * (7.0 if clip_name in ("Walking_A", "Running_A") else 1.2)
            _apply_world_delta_euler(arm_obj, "spine", lean_x * 0.5, 0.0, twist_z * 0.4)
            _apply_world_delta_euler(arm_obj, "chest", lean_x, 0.0, twist_z)
            _apply_world_delta_euler(arm_obj, "head", -6.0, 0.0, -twist_z * 0.4)

            r_arm = Vector((-0.34, -0.16 + swing * swing_amp * 0.6, -0.92))
            r_fore = Vector((-0.26, -0.40 + swing * swing_amp * 0.7, -0.88))
            _point_bone_world_dir(arm_obj, "upperarm.r", r_arm, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.r", r_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.r", r_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.r", r_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "handslot.r", Vector((-0.24, -0.86, -0.44)), Vector((0.0, 0.0, 1.0)))

            l_arm = Vector((0.30, -0.22 - swing * swing_amp, -0.92))
            l_fore = Vector((0.20, -0.52 - swing * swing_amp, -0.82))
            _point_bone_world_dir(arm_obj, "upperarm.l", l_arm, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", l_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", l_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.l", l_fore, Vector((0.0, -1.0, 0.0)))
        else:
            _orient_melee_handslot(arm_obj, "r")
        return

    # ------------------------------------------------------------------
    # 5. IRONCLAD BULWARK (skeleton_warrior) — two-handed heavy war maul juggernaut (no shield!)
    # ------------------------------------------------------------------
    if profile_name == "ironclad_bulwark":
        if is_loco:
            lean_x = 6.0 if clip_name == "Running_A" else (3.0 if clip_name == "Walking_A" else 1.5)
            twist_z = -12.0 + math.sin(phase) * (4.0 if clip_name in ("Walking_A", "Running_A") else 0.5)
            _apply_world_delta_euler(arm_obj, "spine", lean_x * 0.45, 0.0, twist_z * 0.4)
            _apply_world_delta_euler(arm_obj, "chest", lean_x, 0.0, twist_z)
            _apply_world_delta_euler(arm_obj, "head", 0.0, 0.0, -twist_z * 0.65)

            bob = swing * (0.07 if clip_name in ("Walking_A", "Running_A") else 0.015)
            r_arm = Vector((-0.24, -0.32 + bob, -0.92))
            r_fore = Vector((0.26, -0.78 + bob, -0.56))
            _point_bone_world_dir(arm_obj, "upperarm.r", r_arm, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.r", r_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.r", r_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.r", r_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "handslot.r", Vector((-0.72, -0.58, 0.36)), Vector((0.0, 0.0, 1.0)))

            l_arm = Vector((0.08, -0.42 + bob, -0.90))
            l_fore = Vector((-0.72, -0.60 + bob, -0.32))
            _point_bone_world_dir(arm_obj, "upperarm.l", l_arm, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", l_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", l_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.l", l_fore, Vector((0.0, -1.0, 0.0)))
        else:
            _orient_melee_handslot(arm_obj, "r")
        return

    # ------------------------------------------------------------------
    # 6. GREATBELL WARDEN (barbarian boss) — towering greatbell hammer
    # ------------------------------------------------------------------
    if profile_name == "greatbell_warden":
        if is_loco:
            lean_x = 5.0 if clip_name == "Running_A" else (2.0 if clip_name == "Walking_A" else 0.5)
            twist_z = math.sin(phase) * (5.0 if clip_name in ("Walking_A", "Running_A") else 0.6)
            _apply_world_delta_euler(arm_obj, "spine", lean_x * 0.45, 0.0, twist_z * 0.4)
            _apply_world_delta_euler(arm_obj, "chest", lean_x, 0.0, twist_z)

            r_arm = Vector((-0.38, -0.14 + swing * swing_amp * 0.4, -0.91))
            r_fore = Vector((-0.30, -0.38 + swing * swing_amp * 0.5, -0.87))
            _point_bone_world_dir(arm_obj, "upperarm.r", r_arm, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.r", r_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.r", r_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.r", r_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "handslot.r", Vector((-0.26, -0.76, -0.58)), Vector((0.0, 0.0, 1.0)))

            l_arm = Vector((0.36, -0.06 - swing * swing_amp * 0.65, -0.93))
            l_fore = Vector((0.28, -0.28 - swing * swing_amp * 0.75, -0.92))
            _point_bone_world_dir(arm_obj, "upperarm.l", l_arm, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "lowerarm.l", l_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "wrist.l", l_fore, Vector((0.0, -1.0, 0.0)))
            _point_bone_world_dir(arm_obj, "hand.l", l_fore, Vector((0.0, -1.0, 0.0)))
        else:
            _orient_melee_handslot(arm_obj, "r")
        return

    # Fallback: keep melee handslot aligned
    if not is_loco:
        _orient_melee_handslot(arm_obj, "r")
