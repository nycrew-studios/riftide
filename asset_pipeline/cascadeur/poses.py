"""Key poses and clip timelines for the downed / revive / drink clips (SPEC-0001 sec. 3 and 5, SPEC-0002 drink).

Pure numpy, no Cascadeur import: author_in_cascadeur.py turns every key below into locked auto-posing controller
targets on the swordmaster heroic rig, and AutoPosingTool solves the joints in between (elbows, knees, spine, neck,
clavicles stay unlocked).

Space: Cascadeur world, centimetres, Y up, the character faces +Z, its left is +X. Rest = the controller positions
the rig has on frame 0 (rest_controllers.json, dumped from the scene).

Only these points drive Cascadeur's auto posing on this rig (probed: moving any other rig point does nothing): the
pelvis point, neck, head, wrists (main + direction + additional for the hand's orientation), ankles and toes, and the
pelvis / chest / head direction controllers (tool objects; only the direction from their segment counts).

A pose is a dict:
  body:   {'rot': [(axis, deg), ...] world rotations about the rest pelvis, 'pos': world pelvis position}
  spine:  [(axis, deg), ...] body-local bend about the pelvis (moves chest, head and body-relative hands)
  head:   [(axis, deg), ...] body-local rotation about the neck (after the spine)
  hand_l / hand_r / foot_l / foot_r:
          {'off': body-local offset (hands ride the spine), 'rot': [...] about the wrist / ankle}
       or {'w': world position of the wrist / ankle, 'wrot': [...] world rotation of the group}
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np

FPS = 30
REST = {k: np.array(v, float) for k, v in json.loads((Path(__file__).with_name("rest_controllers.json")).read_text()).items()}

GROUPS = {
    "pelvis": ["hips_MainPoint", "direction_controller_pelvis"],
    "chest": ["neck_MainPoint", "direction_controller_chest"],
    "head": ["head_MainPoint", "direction_controller_head"],
    "hand_l": ["wrist.l_MainPoint", "wrist.l_DirectionPoint", "wrist.l_AdditionalPoint"],
    "hand_r": ["wrist.r_MainPoint", "wrist.r_DirectionPoint", "wrist.r_AdditionalPoint"],
    "foot_l": ["foot.l_MainPoint", "toes.l_MainPoint", "toes.l_AdditionalPoint"],
    "foot_r": ["foot.r_MainPoint", "toes.r_MainPoint", "toes.r_AdditionalPoint"],
}
PIVOT = {"hand_l": "wrist.l_MainPoint", "hand_r": "wrist.r_MainPoint", "foot_l": "foot.l_MainPoint",
         "foot_r": "foot.r_MainPoint", "head": "neck_MainPoint"}
HIPS = REST["hips_MainPoint"]


def rot(seq) -> np.ndarray:
    m = np.eye(3)
    for axis, deg in seq or []:
        a = np.radians(deg)
        c, s = np.cos(a), np.sin(a)
        r = {"x": [[1, 0, 0], [0, c, -s], [0, s, c]],
             "y": [[c, 0, s], [0, 1, 0], [-s, 0, c]],
             "z": [[c, -s, 0], [s, c, 0], [0, 0, 1]]}[axis]
        m = np.array(r) @ m  # each step applied after the previous one, in the fixed frame
    return m


def solve_targets(pose: dict) -> dict[str, np.ndarray]:
    """World target of every locked controller for one pose."""
    body = pose.get("body", {})
    rb = rot(body.get("rot"))
    bpos = np.array(body.get("pos", HIPS), float)
    rs = rot(pose.get("spine"))

    def spine(p):
        return rs @ (p - HIPS) + HIPS

    def to_world(p):
        return rb @ (p - HIPS) + bpos

    if "__targets__" in pose:
        return dict(pose["__targets__"])
    out = {}
    for g, names in GROUPS.items():
        spec = pose.get(g, {})
        if g in ("hand_l", "hand_r", "foot_l", "foot_r") and "w" in spec:
            piv = REST[PIVOT[g]]
            rw = rot(spec.get("wrot"))
            for n in names:
                out[n] = rw @ (REST[n] - piv) + np.array(spec["w"], float)
            continue
        for n in names:
            p = REST[n].copy()
            if g == "head":
                piv = REST[PIVOT[g]]
                p = rot(pose.get("head")) @ (p - piv) + piv
                p = spine(p)
            elif g == "chest":
                p = spine(p)
            elif g in ("hand_l", "hand_r", "foot_l", "foot_r"):
                piv = REST[PIVOT[g]]
                p = rot(spec.get("rot")) @ (p - piv) + piv + np.array(spec.get("off", (0, 0, 0)), float)
                if g.startswith("hand"):
                    p = spine(p)
            out[n] = to_world(p)
    return out


def lerp_pose(a: dict, b: dict, t: float, **over) -> dict:
    """An in-between key: the two poses' solved controller targets blended linearly, then `over` groups re-posed.

    over: group -> spec (same form as a pose's hand/foot entry, or a full sub-pose for 'body') applied on top.
    """
    ta, tb = solve_targets(a), solve_targets(b)
    mixed = {n: ta[n] * (1 - t) + tb[n] * t for n in ta}
    if over:
        mixed.update(solve_targets({**a, **over}) if "body" in over else
                     {n: v for g, spec in over.items() for n, v in solve_targets({**a, g: spec}).items() if n in GROUPS[g]})
    return {"__targets__": mixed}


# ---------------------------------------------------------------- stances
# The heroic Idle clip's own stance (knight_heroic.glb Idle, t=0): feet apart, sword hand forward.
STAND = {
    "body": {"rot": [("x", 3)], "pos": (0, 96.0, 0)},
    "spine": [("x", 2)],
    "head": [("x", -2)],
    "hand_l": {"off": (3, 1, 4), "rot": [("y", -10)]},
    "hand_r": {"off": (-6, 2, 9), "rot": [("y", 15), ("x", -20)]},
    "foot_l": {"w": (30, 13.5, -14), "wrot": [("y", 20)]},
    "foot_r": {"w": (-22, 13.5, -9), "wrot": [("y", -10)]},
}


DOWN_REST_Y = 22.0     # pelvis height when lying (cm); 17 sank the left shoulder and hip shells 5-6 cm into the floor
DOWN_ANKLE_L_Y = 18.0  # left ankle height when lying (cm); 9 with the knee folded put the left shin 15 cm under


def _down(roll=-50.0, lift=0.0, breathe=0.0, reach_r=0.0, pull_l=0.0, knee_l=0.0, knee_r=0.0, head_up=0.0, z=0.0):
    """The downed pose: half on the left side, propped on the left forearm, head forward (+Z), legs trailing.

    reach_r: right hand reach forward (cm); pull_l: left forearm slides back (cm, the drag); knee_*: knee drawn up.

    Ground contact (measured on knight_heroic after the solve, see the README): the pelvis rides DOWN_REST_Y above the
    floor so the left shoulder and hip shells touch it instead of sinking 5-6 cm. The left (lower) leg lies nearly
    straight (hip to ankle about the leg's length), so the knee cannot fold down into the floor, with the ankle
    raised to DOWN_ANKLE_L_Y and the foot pointed back along the shin, sole up and turned with the roll; its toe
    controllers stay above the floor. knee_l draws that foot outward (+X) more than forward.
    """
    return {
        "body": {"rot": [("x", 88), ("z", roll)], "pos": (0, DOWN_REST_Y + lift, z)},
        "spine": [("x", -18 - breathe), ("z", 4)],
        "head": [("x", -38 - head_up), ("y", -8)],
        "hand_l": {"w": (14, 8.0, z + 46 - pull_l), "wrot": [("x", 80), ("y", 10), ("z", -60)]},
        "hand_r": {"w": (-18, 8.0 + 0.3 * max(reach_r, 0.0), z + 50 + reach_r), "wrot": [("x", 90), ("z", 80)]},
        "foot_l": {"w": (14 + 0.6 * knee_l, DOWN_ANKLE_L_Y + 0.3 * knee_l, z - 84 + 0.25 * knee_l), "wrot": [("x", 141), ("z", roll)]},
        "foot_r": {"w": (-12, 15.0, z - 74 + knee_r), "wrot": [("x", 80), ("z", -45)]},
    }


DOWN = _down()


def _kneel(work=0.0, bob=0.0):
    """Reviver kneeling on the right knee beside a target lying ahead (+Z), both hands pressed on the target."""
    return {
        "body": {"rot": [("x", 12 + 3 * work)], "pos": (0, 56.0 - bob, -6)},
        "spine": [("x", 22 + 4 * work)],
        "head": [("x", 18)],
        "hand_l": {"w": (8, 28.0 - 3 * work, 46), "wrot": [("x", 70), ("y", -20)]},
        "hand_r": {"w": (-10, 30.0 + 3 * work, 48), "wrot": [("x", 70), ("y", 20)]},
        "foot_l": {"w": (22, 13.5, 30), "wrot": [("y", 8)]},          # left foot planted forward, knee up
        "foot_r": {"w": (-18, 9.0, -44), "wrot": [("x", -70)]},       # right knee down, toes tucked behind
    }


KNEEL = _kneel()


# ---------------------------------------------------------------- clips: name -> (loop, [(frame, pose), ...])
def clip_down_fall():
    buckle = {
        "body": {"rot": [("x", 20), ("z", -10)], "pos": (2, 70.0, 6)},
        "spine": [("x", 15)],
        "head": [("x", 10)],
        "hand_l": {"off": (6, 10, 18)},
        "hand_r": {"off": (-6, 14, 14)},
        "foot_l": {"w": (26, 13.5, -10), "wrot": [("y", 20)]},
        "foot_r": {"w": (-22, 13.5, -6), "wrot": [("x", -30)]},
    }
    knees = {
        "body": {"rot": [("x", 45), ("z", -30)], "pos": (4, 45.0, 14)},
        "spine": [("x", 10)],
        "head": [("x", -10)],
        "hand_l": {"w": (22, 8.0, 50), "wrot": [("x", 80)]},
        "hand_r": {"w": (-12, 30.0, 40), "wrot": [("x", 60)]},
        "foot_l": {"w": (24, 10.0, -36), "wrot": [("x", -60)]},
        "foot_r": {"w": (-16, 10.0, -30), "wrot": [("x", -60)]},
    }
    hit_ground = _down(roll=-50, lift=2, head_up=-6)
    return False, [(0, STAND), (7, buckle), (14, knees), (20, hit_ground), (24, DOWN)]


def clip_down_idle():
    a = _down(breathe=0.0)
    b = _down(breathe=3.0, lift=0.6, head_up=2)
    return True, [(0, a), (30, b), (60, a)]


# Crawl cadence: the sim moves the downed actor at raid.json down.crawl_speed_mps = 0.45 m/s. One cycle is 40 frames
# (1.333 s at 30 fps) and the left forearm drags the body 0.6 m per cycle: 0.6 / 1.333 = 0.45 m/s, so the clip plays
# at 1x. The root stays in place (the sim moves the actor); the planted hand slides back 60 cm relative to the
# body while it is down, which is the in-place equivalent of the body passing over a fixed hand.
CRAWL_FRAMES = 40
CRAWL_STRIDE_CM = 60.0


def clip_down_crawl():
    keys = []
    for i in range(5):
        ph = i / 4.0  # 0, .25, .5, .75, 1
        # left forearm: planted and sliding back for 3/4 of the cycle, lifted and returned forward in the last 1/4
        if ph <= 0.75:
            pull = CRAWL_STRIDE_CM * (ph / 0.75) - CRAWL_STRIDE_CM / 2
        else:
            pull = CRAWL_STRIDE_CM / 2 - CRAWL_STRIDE_CM * ((ph - 0.75) / 0.25)
        reach = 18 * np.sin(2 * np.pi * ph)
        pose = _down(roll=-55 + 6 * np.sin(2 * np.pi * ph), pull_l=pull, reach_r=reach,
                     knee_l=18 * max(0.0, np.sin(2 * np.pi * ph)), knee_r=18 * max(0.0, -np.sin(2 * np.pi * ph)),
                     lift=1.5 * abs(np.sin(2 * np.pi * ph)), head_up=3 * np.sin(2 * np.pi * ph))
        if 0.75 < ph < 1.0:
            pose["hand_l"]["w"] = (pose["hand_l"]["w"][0], 18.0, pose["hand_l"]["w"][2])  # 12 put the forearm 11 cm under
        keys.append((int(round(ph * CRAWL_FRAMES)), pose))
    keys[-1] = (CRAWL_FRAMES, keys[0][1])
    return True, keys


def clip_revive_kneel_in():
    mid = lerp_pose(STAND, KNEEL, 0.5, foot_l={"w": (24, 16.0, 24), "wrot": [("y", 12)]})
    return False, [(0, STAND), (8, mid), (14, _kneel(bob=2)), (18, KNEEL)]


def clip_revive_loop():
    return True, [(0, KNEEL), (15, _kneel(work=1.0, bob=1.5)), (30, KNEEL), (45, _kneel(work=1.0, bob=1.5)), (60, KNEEL)]


def clip_revive_kneel_out():
    mid = lerp_pose(KNEEL, STAND, 0.5, foot_l={"w": (26, 13.5, 16), "wrot": [("y", 15)]})
    return False, [(0, KNEEL), (7, mid), (15, STAND)]


def clip_down_being_revived():
    # rolled further onto the left side than Down_Idle, so the pelvis rides 3 cm higher to keep the trunk out of the floor
    a = _down(roll=-62, breathe=1.0, lift=3.0)
    a["hand_r"] = {"w": (-6, 12.0, 30), "wrot": [("x", 60), ("z", 40)]}  # right hand drawn to the chest
    b = _down(roll=-66, breathe=3.0, head_up=6, lift=3.0)
    b["hand_r"] = {"w": (-8, 16.0, 34), "wrot": [("x", 60), ("z", 40)]}
    return True, [(0, a), (30, b), (60, a)]


def clip_get_up():
    push = _down(roll=-30, lift=10, head_up=10)
    push["spine"] = [("x", -30), ("z", 4)]
    push["hand_l"] = {"w": (16, 6.0, 30), "wrot": [("x", 80)]}
    push["hand_r"] = {"w": (-16, 6.0, 32), "wrot": [("x", 80)]}
    knee = {
        "body": {"rot": [("x", 40)], "pos": (0, 52.0, -10)},
        "spine": [("x", 10)],
        "head": [("x", -20)],
        "hand_l": {"w": (18, 6.0, 26), "wrot": [("x", 80)]},
        "hand_r": {"w": (-16, 26.0, 20), "wrot": [("x", 60)]},
        "foot_l": {"w": (22, 13.5, 24), "wrot": [("y", 10)]},
        "foot_r": {"w": (-18, 9.0, -46), "wrot": [("x", -70)]},
    }
    rise = {
        "body": {"rot": [("x", 18)], "pos": (0, 78.0, -6)},
        "spine": [("x", 10)],
        "head": [("x", -6)],
        "hand_l": {"off": (4, 14, 16)},
        "hand_r": {"off": (-6, 10, 10)},
        "foot_l": {"w": (26, 13.5, 10), "wrot": [("y", 15)]},
        "foot_r": {"w": (-20, 13.5, -14), "wrot": [("y", -10)]},
    }
    return False, [(0, DOWN), (9, push), (18, knee), (27, rise), (36, STAND)]


def clip_drink():
    lift = dict(STAND)
    lift["hand_r"] = {"off": (8, 40, 20), "rot": [("x", -60), ("z", 30)]}
    sip = dict(STAND)
    sip["head"] = [("x", -22)]
    sip["hand_r"] = {"off": (14, 58, 20), "rot": [("x", -110), ("z", 40)]}
    return False, [(0, STAND), (6, lift), (11, sip), (14, sip), (18, STAND)]


CLIPS = {
    "Down_Fall": clip_down_fall,
    "Down_Idle": clip_down_idle,
    "Down_Crawl": clip_down_crawl,
    "Revive_Kneel_In": clip_revive_kneel_in,
    "Revive_Loop": clip_revive_loop,
    "Revive_Kneel_Out": clip_revive_kneel_out,
    "Down_Being_Revived": clip_down_being_revived,
    "Get_Up": clip_get_up,
    "Drink": clip_drink,
}
GAP = 10  # frames between clips on the shared timeline; frame 0 stays the untouched rest pose


def layout():
    """[(name, loop, start_frame, length_frames, [(absolute_frame, pose), ...])] on one timeline."""
    out, cur = [], GAP
    for name, fn in CLIPS.items():
        loop, keys = fn()
        length = keys[-1][0]
        out.append((name, loop, cur, length, [(cur + f, p) for f, p in keys]))
        cur += length + GAP
    return out


if __name__ == "__main__":
    for name, loop, start, length, keys in layout():
        lows = []
        for f, p in keys:
            t = solve_targets(p)
            lows.append(round(min(v[1] for v in t.values()), 1))
        print(f"{name:20s} start={start:4d} frames={length:3d} ({length / FPS:.3f}s) loop={loop} min_y={lows}")
