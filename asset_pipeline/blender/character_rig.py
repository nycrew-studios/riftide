"""Canonical Riftide low-poly humanoid armature & 17 procedural NLA combat/locomotion clips.

Orientation convention:
  - Blender Z-up, facing -Y (exports to glTF Y-up facing +Z, matching gltfActors.ts atan2(faceX, faceZ))
  - Character's Right = -X, Left = +X
  - Heroic baseline height ~1.95 m (base at Z = 0.0)
"""

from __future__ import annotations

import math
from typing import Any

import bpy
from mathutils import Vector


def create_canonical_armature(name: str = "RiftideHeroRig", scale: float = 1.0) -> bpy.types.Object:
    """Create the shared humanoid skeleton with clean joint hierarchy and handslot.r socket."""
    arm_data = bpy.data.armatures.new(name)
    arm_obj = bpy.data.objects.new(name, arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    eb = arm_data.edit_bones
    s = scale

    def add_bone(
        bname: str,
        head: tuple[float, float, float],
        tail: tuple[float, float, float],
        parent: str | None = None,
        connected: bool = False,
    ) -> bpy.types.EditBone:
        b = eb.new(bname)
        b.head = Vector(head) * s
        b.tail = Vector(tail) * s
        if parent:
            b.parent = eb[parent]
            b.use_connect = connected
        return b

    # Spine chain (facing -Y)
    add_bone("root", (0.0, 0.0, 0.0), (0.0, 0.0, 0.25))
    add_bone("hips", (0.0, 0.0, 0.86), (0.0, 0.0, 1.08), parent="root")
    add_bone("spine", (0.0, 0.0, 1.08), (0.0, 0.0, 1.32), parent="hips", connected=True)
    add_bone("chest", (0.0, 0.0, 1.32), (0.0, 0.0, 1.58), parent="spine", connected=True)
    add_bone("head", (0.0, 0.0, 1.58), (0.0, 0.0, 1.96), parent="chest", connected=True)

    # Flowing cloak bone behind chest (+Y is back)
    add_bone("cloak", (0.0, 0.16, 1.44), (0.0, 0.26, 0.56), parent="chest")

    # Right arm (-X) + weapon socket
    add_bone("upperarm.r", (-0.30, 0.0, 1.48), (-0.36, -0.02, 1.18), parent="chest")
    add_bone("forearm.r", (-0.36, -0.02, 1.18), (-0.36, -0.14, 0.92), parent="upperarm.r", connected=True)
    add_bone("handslot.r", (-0.36, -0.14, 0.92), (-0.36, -0.26, 0.88), parent="forearm.r", connected=True)

    # Left arm (+X) + offhand socket
    add_bone("upperarm.l", (0.30, 0.0, 1.48), (0.36, -0.02, 1.18), parent="chest")
    add_bone("forearm.l", (0.36, -0.02, 1.18), (0.36, -0.14, 0.92), parent="upperarm.l", connected=True)
    add_bone("handslot.l", (0.36, -0.14, 0.92), (0.36, -0.26, 0.88), parent="forearm.l", connected=True)

    # Legs
    add_bone("thigh.r", (-0.15, 0.0, 0.86), (-0.15, 0.0, 0.46), parent="hips")
    add_bone("shin.r", (-0.15, 0.0, 0.46), (-0.15, 0.02, 0.10), parent="thigh.r", connected=True)
    add_bone("foot.r", (-0.15, 0.02, 0.10), (-0.15, -0.14, 0.04), parent="shin.r", connected=True)

    add_bone("thigh.l", (0.15, 0.0, 0.86), (0.15, 0.0, 0.46), parent="hips")
    add_bone("shin.l", (0.15, 0.0, 0.46), (0.15, 0.02, 0.10), parent="thigh.l", connected=True)
    add_bone("foot.l", (0.15, 0.02, 0.10), (0.15, -0.14, 0.04), parent="shin.l", connected=True)

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


def _deg(x: float, y: float, z: float) -> tuple[float, float, float]:
    return (math.radians(x), math.radians(y), math.radians(z))


def _set_pose(
    arm_obj: bpy.types.Object,
    frame: int,
    rotations: dict[str, tuple[float, float, float]],
    locations: dict[str, tuple[float, float, float]] | None = None,
) -> None:
    """Insert clean Euler rotation + optional location keyframes at frame."""
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "XYZ"
        rot = rotations.get(pb.name, (0.0, 0.0, 0.0))
        pb.rotation_euler = rot
        pb.keyframe_insert(data_path="rotation_euler", frame=frame)
        if locations and pb.name in locations:
            pb.location = Vector(locations[pb.name])
            pb.keyframe_insert(data_path="location", frame=frame)
        elif pb.name == "hips":
            pb.location = Vector((0.0, 0.0, 0.0))
            pb.keyframe_insert(data_path="location", frame=frame)


def _build_clip(
    arm_obj: bpy.types.Object,
    clip_name: str,
    keyframes: list[tuple[int, dict[str, tuple[float, float, float]], dict[str, tuple[float, float, float]] | None]],
) -> None:
    """Create a Blender Action and push it onto its own named NLA track for glTF export."""
    if not arm_obj.animation_data:
        arm_obj.animation_data_create()

    act = bpy.data.actions.new(name=clip_name)
    arm_obj.animation_data.action = act

    for frame, rots, locs in keyframes:
        _set_pose(arm_obj, frame, rots, locs)

    track = arm_obj.animation_data.nla_tracks.new()
    track.name = clip_name
    strip = track.strips.new(clip_name, keyframes[0][0], act)
    strip.name = clip_name
    strip.action_frame_start = float(keyframes[0][0])
    strip.action_frame_end = float(keyframes[-1][0])
    arm_obj.animation_data.action = None


def bake_all_character_animations(arm_obj: bpy.types.Object) -> list[str]:
    """Generate all 17 named NLA animation clips expected by web/src/actors/gltfActors.ts."""
    bpy.context.scene.render.fps = 30
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="POSE")

    # 1. Idle (gentle heroic breathing & cloak drift)
    _build_clip(
        arm_obj,
        "Idle",
        [
            (1, {"chest": _deg(2, 0, 0), "upperarm.r": _deg(-10, 0, 8), "forearm.r": _deg(-18, 0, 0), "upperarm.l": _deg(-8, 0, -8), "forearm.l": _deg(-15, 0, 0), "cloak": _deg(4, 0, 0)}, {"hips": (0, 0, 0.0)}),
            (20, {"chest": _deg(5, 0, 0), "upperarm.r": _deg(-14, 0, 10), "forearm.r": _deg(-24, 0, 0), "upperarm.l": _deg(-12, 0, -10), "forearm.l": _deg(-20, 0, 0), "cloak": _deg(9, 0, 0)}, {"hips": (0, 0, -0.025)}),
            (40, {"chest": _deg(2, 0, 0), "upperarm.r": _deg(-10, 0, 8), "forearm.r": _deg(-18, 0, 0), "upperarm.l": _deg(-8, 0, -8), "forearm.l": _deg(-15, 0, 0), "cloak": _deg(4, 0, 0)}, {"hips": (0, 0, 0.0)}),
        ],
    )

    # 2. Walking_A
    _build_clip(
        arm_obj,
        "Walking_A",
        [
            (1, {"chest": _deg(6, 0, 5), "thigh.r": _deg(24, 0, 0), "shin.r": _deg(-12, 0, 0), "thigh.l": _deg(-22, 0, 0), "shin.l": _deg(-16, 0, 0), "upperarm.r": _deg(-22, 0, 6), "upperarm.l": _deg(20, 0, -6), "cloak": _deg(12, 0, 0)}, {"hips": (0, 0, 0.015)}),
            (12, {"chest": _deg(6, 0, -5), "thigh.r": _deg(-22, 0, 0), "shin.r": _deg(-16, 0, 0), "thigh.l": _deg(24, 0, 0), "shin.l": _deg(-12, 0, 0), "upperarm.r": _deg(20, 0, 6), "upperarm.l": _deg(-22, 0, -6), "cloak": _deg(15, 0, 0)}, {"hips": (0, 0, -0.02)}),
            (24, {"chest": _deg(6, 0, 5), "thigh.r": _deg(24, 0, 0), "shin.r": _deg(-12, 0, 0), "thigh.l": _deg(-22, 0, 0), "shin.l": _deg(-16, 0, 0), "upperarm.r": _deg(-22, 0, 6), "upperarm.l": _deg(20, 0, -6), "cloak": _deg(12, 0, 0)}, {"hips": (0, 0, 0.015)}),
        ],
    )

    # 3. Running_A (snappy Death's Door forward lean + trailing cloak)
    _build_clip(
        arm_obj,
        "Running_A",
        [
            (1, {"chest": _deg(14, 0, 9), "thigh.r": _deg(42, 0, 0), "shin.r": _deg(-22, 0, 0), "thigh.l": _deg(-36, 0, 0), "shin.l": _deg(-34, 0, 0), "upperarm.r": _deg(-36, 0, 10), "forearm.r": _deg(-32, 0, 0), "upperarm.l": _deg(34, 0, -10), "forearm.l": _deg(-28, 0, 0), "cloak": _deg(28, 0, 0)}, {"hips": (0, 0, 0.04)}),
            (9, {"chest": _deg(14, 0, -9), "thigh.r": _deg(-36, 0, 0), "shin.r": _deg(-34, 0, 0), "thigh.l": _deg(42, 0, 0), "shin.l": _deg(-22, 0, 0), "upperarm.r": _deg(34, 0, 10), "forearm.r": _deg(-28, 0, 0), "upperarm.l": _deg(-36, 0, -10), "forearm.l": _deg(-32, 0, 0), "cloak": _deg(34, 0, 0)}, {"hips": (0, 0, -0.03)}),
            (18, {"chest": _deg(14, 0, 9), "thigh.r": _deg(42, 0, 0), "shin.r": _deg(-22, 0, 0), "thigh.l": _deg(-36, 0, 0), "shin.l": _deg(-34, 0, 0), "upperarm.r": _deg(-36, 0, 10), "forearm.r": _deg(-32, 0, 0), "upperarm.l": _deg(34, 0, -10), "forearm.l": _deg(-28, 0, 0), "cloak": _deg(28, 0, 0)}, {"hips": (0, 0, 0.04)}),
        ],
    )

    # 4. 1H_Melee_Attack_Slice_Horizontal (4-phase: anticipation -> snap -> hold -> recovery)
    _build_clip(
        arm_obj,
        "1H_Melee_Attack_Slice_Horizontal",
        [
            (1, {"chest": _deg(4, 0, -32), "upperarm.r": _deg(-45, 20, 48), "forearm.r": _deg(-35, 0, 0), "upperarm.l": _deg(-18, 0, -15), "cloak": _deg(10, 0, -14)}, {"hips": (0, 0.04, -0.03)}),
            (7, {"chest": _deg(12, 0, -42), "upperarm.r": _deg(-55, 28, 62), "forearm.r": _deg(-42, 0, 0), "upperarm.l": _deg(-25, 0, -22), "cloak": _deg(16, 0, -18)}, {"hips": (0, 0.06, -0.05)}),
            (12, {"chest": _deg(14, 0, 44), "upperarm.r": _deg(-82, -22, -52), "forearm.r": _deg(-16, 0, 0), "upperarm.l": _deg(20, 0, -25), "cloak": _deg(26, 0, 22)}, {"hips": (0, -0.10, -0.04)}),
            (16, {"chest": _deg(14, 0, 46), "upperarm.r": _deg(-80, -24, -56), "forearm.r": _deg(-16, 0, 0), "upperarm.l": _deg(22, 0, -25), "cloak": _deg(28, 0, 24)}, {"hips": (0, -0.10, -0.04)}),
            (26, {"chest": _deg(3, 0, 0), "upperarm.r": _deg(-12, 0, 8), "forearm.r": _deg(-18, 0, 0), "upperarm.l": _deg(-8, 0, -8), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0, 0)}),
        ],
    )

    # 5. 1H_Melee_Attack_Slice_Diagonal (reverse backhand arc)
    _build_clip(
        arm_obj,
        "1H_Melee_Attack_Slice_Diagonal",
        [
            (1, {"chest": _deg(6, 0, 34), "upperarm.r": _deg(-75, -18, -42), "forearm.r": _deg(-30, 0, 0), "cloak": _deg(12, 0, 14)}, {"hips": (0, 0.02, -0.04)}),
            (8, {"chest": _deg(10, 0, 40), "upperarm.r": _deg(-85, -25, -48), "forearm.r": _deg(-34, 0, 0), "cloak": _deg(18, 0, 18)}, {"hips": (0, 0.04, -0.05)}),
            (13, {"chest": _deg(12, 0, -40), "upperarm.r": _deg(-45, 26, 56), "forearm.r": _deg(-14, 0, 0), "cloak": _deg(26, 0, -22)}, {"hips": (0, -0.10, -0.03)}),
            (17, {"chest": _deg(12, 0, -42), "upperarm.r": _deg(-42, 26, 58), "forearm.r": _deg(-14, 0, 0), "cloak": _deg(26, 0, -22)}, {"hips": (0, -0.10, -0.03)}),
            (26, {"chest": _deg(3, 0, 0), "upperarm.r": _deg(-12, 0, 8), "forearm.r": _deg(-18, 0, 0), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0, 0)}),
        ],
    )

    # 6. 1H_Melee_Attack_Chop (overhead guard-break slam)
    _build_clip(
        arm_obj,
        "1H_Melee_Attack_Chop",
        [
            (1, {"chest": _deg(-10, 0, -14), "upperarm.r": _deg(-135, 0, 18), "forearm.r": _deg(-30, 0, 0), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0.04, 0.05)}),
            (9, {"chest": _deg(-14, 0, -18), "upperarm.r": _deg(-150, 0, 22), "forearm.r": _deg(-36, 0, 0), "cloak": _deg(8, 0, 0)}, {"hips": (0, 0.06, 0.08)}),
            (14, {"chest": _deg(26, 0, 16), "upperarm.r": _deg(-32, 0, -12), "forearm.r": _deg(-12, 0, 0), "cloak": _deg(36, 0, 0)}, {"hips": (0, -0.14, -0.12)}),
            (19, {"chest": _deg(26, 0, 16), "upperarm.r": _deg(-30, 0, -12), "forearm.r": _deg(-12, 0, 0), "cloak": _deg(36, 0, 0)}, {"hips": (0, -0.14, -0.12)}),
            (28, {"chest": _deg(3, 0, 0), "upperarm.r": _deg(-12, 0, 8), "forearm.r": _deg(-18, 0, 0), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0, 0)}),
        ],
    )

    # 7. 1H_Melee_Attack_Stab
    _build_clip(
        arm_obj,
        "1H_Melee_Attack_Stab",
        [
            (1, {"chest": _deg(4, 0, -24), "upperarm.r": _deg(22, 0, 16), "forearm.r": _deg(-68, 0, 0), "cloak": _deg(10, 0, 0)}, {"hips": (0, 0.06, -0.04)}),
            (8, {"chest": _deg(8, 0, -28), "upperarm.r": _deg(28, 0, 18), "forearm.r": _deg(-75, 0, 0), "cloak": _deg(12, 0, 0)}, {"hips": (0, 0.08, -0.05)}),
            (13, {"chest": _deg(18, 0, 18), "upperarm.r": _deg(-86, 0, -6), "forearm.r": _deg(-6, 0, 0), "cloak": _deg(30, 0, 0)}, {"hips": (0, -0.18, -0.05)}),
            (17, {"chest": _deg(18, 0, 18), "upperarm.r": _deg(-86, 0, -6), "forearm.r": _deg(-6, 0, 0), "cloak": _deg(30, 0, 0)}, {"hips": (0, -0.18, -0.05)}),
            (25, {"chest": _deg(3, 0, 0), "upperarm.r": _deg(-12, 0, 8), "forearm.r": _deg(-18, 0, 0), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0, 0)}),
        ],
    )

    # 8 & 9. 2H Heavy Attacks (Warden / Boss swings)
    _build_clip(
        arm_obj,
        "2H_Melee_Attack_Slice",
        [
            (1, {"chest": _deg(6, 0, -45), "upperarm.r": _deg(-58, 18, 52), "upperarm.l": _deg(-58, -14, -18), "cloak": _deg(14, 0, -18)}, {"hips": (0, 0.06, -0.04)}),
            (10, {"chest": _deg(10, 0, -56), "upperarm.r": _deg(-68, 22, 62), "upperarm.l": _deg(-64, -18, -12), "cloak": _deg(18, 0, -24)}, {"hips": (0, 0.08, -0.06)}),
            (16, {"chest": _deg(18, 0, 52), "upperarm.r": _deg(-78, -24, -48), "upperarm.l": _deg(-70, 18, -56), "cloak": _deg(32, 0, 26)}, {"hips": (0, -0.14, -0.06)}),
            (21, {"chest": _deg(18, 0, 54), "upperarm.r": _deg(-76, -24, -50), "upperarm.l": _deg(-68, 18, -56), "cloak": _deg(32, 0, 26)}, {"hips": (0, -0.14, -0.06)}),
            (32, {"chest": _deg(3, 0, 0), "upperarm.r": _deg(-12, 0, 8), "upperarm.l": _deg(-12, 0, -8), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0, 0)}),
        ],
    )

    _build_clip(
        arm_obj,
        "2H_Melee_Attack_Chop",
        [
            (1, {"chest": _deg(-12, 0, 0), "upperarm.r": _deg(-148, 0, 14), "upperarm.l": _deg(-148, 0, -14), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0.06, 0.06)}),
            (11, {"chest": _deg(-18, 0, 0), "upperarm.r": _deg(-162, 0, 16), "upperarm.l": _deg(-162, 0, -16), "cloak": _deg(4, 0, 0)}, {"hips": (0, 0.08, 0.10)}),
            (17, {"chest": _deg(32, 0, 0), "upperarm.r": _deg(-28, 0, -10), "upperarm.l": _deg(-28, 0, 10), "cloak": _deg(42, 0, 0)}, {"hips": (0, -0.16, -0.14)}),
            (22, {"chest": _deg(32, 0, 0), "upperarm.r": _deg(-26, 0, -10), "upperarm.l": _deg(-26, 0, 10), "cloak": _deg(42, 0, 0)}, {"hips": (0, -0.16, -0.14)}),
            (32, {"chest": _deg(3, 0, 0), "upperarm.r": _deg(-12, 0, 8), "upperarm.l": _deg(-12, 0, -8), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0, 0)}),
        ],
    )

    # 10. 2H_Ranged_Shoot (Ranger bow draw & crisp loose)
    _build_clip(
        arm_obj,
        "2H_Ranged_Shoot",
        [
            (1, {"chest": _deg(4, 0, -28), "upperarm.l": _deg(-82, 0, -16), "forearm.l": _deg(-8, 0, 0), "upperarm.r": _deg(-78, 0, 28), "forearm.r": _deg(-68, 0, 0), "cloak": _deg(10, 0, 0)}, {"hips": (0, 0.02, -0.02)}),
            (10, {"chest": _deg(2, 0, -34), "upperarm.l": _deg(-86, 0, -18), "forearm.l": _deg(-6, 0, 0), "upperarm.r": _deg(-72, 0, 42), "forearm.r": _deg(-92, 0, 0), "cloak": _deg(12, 0, -8)}, {"hips": (0, 0.04, -0.03)}),
            (14, {"chest": _deg(-4, 0, -22), "upperarm.l": _deg(-92, 0, -20), "forearm.l": _deg(-6, 0, 0), "upperarm.r": _deg(-60, 0, 52), "forearm.r": _deg(-42, 0, 0), "cloak": _deg(22, 0, -12)}, {"hips": (0, 0.08, -0.02)}),
            (22, {"chest": _deg(3, 0, 0), "upperarm.r": _deg(-12, 0, 8), "upperarm.l": _deg(-12, 0, -8), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0, 0)}),
        ],
    )

    # 11 & 12. Spellcast_Shoot & Spellcast_Long (Mage / Acolyte)
    _build_clip(
        arm_obj,
        "Spellcast_Shoot",
        [
            (1, {"chest": _deg(-6, 0, -16), "upperarm.r": _deg(-108, 0, 14), "forearm.r": _deg(-25, 0, 0), "upperarm.l": _deg(-42, 0, -18), "cloak": _deg(12, 0, 0)}, {"hips": (0, 0.02, 0.02)}),
            (9, {"chest": _deg(12, 0, 18), "upperarm.r": _deg(-88, 0, -10), "forearm.r": _deg(-8, 0, 0), "upperarm.l": _deg(-78, 0, -14), "cloak": _deg(28, 0, 0)}, {"hips": (0, -0.08, 0.0)}),
            (20, {"chest": _deg(3, 0, 0), "upperarm.r": _deg(-12, 0, 8), "upperarm.l": _deg(-12, 0, -8), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0, 0)}),
        ],
    )

    _build_clip(
        arm_obj,
        "Spellcast_Long",
        [
            (1, {"chest": _deg(-12, 0, 0), "upperarm.r": _deg(-135, 0, 20), "upperarm.l": _deg(-135, 0, -20), "cloak": _deg(16, 0, 0)}, {"hips": (0, 0, 0.06)}),
            (12, {"chest": _deg(-16, 0, 0), "upperarm.r": _deg(-150, 0, 26), "upperarm.l": _deg(-150, 0, -26), "cloak": _deg(26, 0, 0)}, {"hips": (0, 0, 0.12)}),
            (18, {"chest": _deg(20, 0, 0), "upperarm.r": _deg(-76, 0, -12), "upperarm.l": _deg(-76, 0, 12), "cloak": _deg(38, 0, 0)}, {"hips": (0, -0.10, -0.06)}),
            (30, {"chest": _deg(3, 0, 0), "upperarm.r": _deg(-12, 0, 8), "upperarm.l": _deg(-12, 0, -8), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0, 0)}),
        ],
    )

    # 13. Dodge_Forward (low aerodynamic dash lunge)
    _build_clip(
        arm_obj,
        "Dodge_Forward",
        [
            (1, {"chest": _deg(28, 0, 0), "thigh.r": _deg(48, 0, 0), "shin.r": _deg(-45, 0, 0), "thigh.l": _deg(-36, 0, 0), "upperarm.r": _deg(34, 0, 18), "upperarm.l": _deg(34, 0, -18), "cloak": _deg(52, 0, 0)}, {"hips": (0, -0.05, -0.18)}),
            (9, {"chest": _deg(42, 0, 0), "thigh.r": _deg(56, 0, 0), "shin.r": _deg(-58, 0, 0), "thigh.l": _deg(-48, 0, 0), "upperarm.r": _deg(48, 0, 22), "upperarm.l": _deg(48, 0, -22), "cloak": _deg(68, 0, 0)}, {"hips": (0, -0.12, -0.26)}),
            (18, {"chest": _deg(6, 0, 0), "thigh.r": _deg(10, 0, 0), "thigh.l": _deg(-10, 0, 0), "upperarm.r": _deg(-10, 0, 8), "upperarm.l": _deg(-10, 0, -8), "cloak": _deg(12, 0, 0)}, {"hips": (0, 0, 0)}),
        ],
    )

    # 14 & 15. Block & Blocking (shield raised forward)
    block_pose = {
        "chest": _deg(10, 0, 18),
        "upperarm.l": _deg(-72, 0, 24),
        "forearm.l": _deg(-58, 0, 32),
        "upperarm.r": _deg(-28, 0, 22),
        "forearm.r": _deg(-42, 0, 0),
        "cloak": _deg(14, 0, 0),
    }
    _build_clip(arm_obj, "Block", [(1, block_pose, {"hips": (0, 0.02, -0.08)}), (14, block_pose, {"hips": (0, 0.04, -0.10)})])
    _build_clip(arm_obj, "Blocking", [(1, block_pose, {"hips": (0, 0.02, -0.08)}), (20, block_pose, {"hips": (0, 0.02, -0.09)}), (40, block_pose, {"hips": (0, 0.02, -0.08)})])

    # 16. Hit_A (sharp knockback recoil)
    _build_clip(
        arm_obj,
        "Hit_A",
        [
            (1, {"chest": _deg(-18, 0, -10), "head": _deg(-16, 0, 0), "upperarm.r": _deg(24, 0, 28), "upperarm.l": _deg(24, 0, -28), "cloak": _deg(-12, 0, 0)}, {"hips": (0, 0.14, -0.05)}),
            (7, {"chest": _deg(-26, 0, -14), "head": _deg(-22, 0, 0), "upperarm.r": _deg(32, 0, 34), "upperarm.l": _deg(32, 0, -34), "cloak": _deg(-18, 0, 0)}, {"hips": (0, 0.18, -0.07)}),
            (16, {"chest": _deg(2, 0, 0), "upperarm.r": _deg(-10, 0, 8), "upperarm.l": _deg(-10, 0, -8), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0, 0)}),
        ],
    )

    # 17. Death_A (collapse cleanly onto ground)
    _build_clip(
        arm_obj,
        "Death_A",
        [
            (1, {"chest": _deg(-12, 0, 0), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0, 0)}),
            (10, {"hips": _deg(-45, 0, 0), "chest": _deg(-24, 0, 12), "upperarm.r": _deg(36, 0, 38), "upperarm.l": _deg(36, 0, -38), "thigh.r": _deg(32, 0, 0), "thigh.l": _deg(24, 0, 0), "cloak": _deg(18, 0, 0)}, {"hips": (0, 0.25, -0.42)}),
            (22, {"hips": _deg(-86, 0, 10), "chest": _deg(-8, 0, 14), "upperarm.r": _deg(18, 0, 56), "upperarm.l": _deg(12, 0, -52), "thigh.r": _deg(10, 0, 12), "thigh.l": _deg(6, 0, -14), "cloak": _deg(6, 0, 0)}, {"hips": (0, 0.45, -0.76)}),
        ],
    )

    bpy.ops.object.mode_set(mode="OBJECT")
    return [t.name for t in arm_obj.animation_data.nla_tracks]
