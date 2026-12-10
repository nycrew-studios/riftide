"""Upgrade ONLY the 3 Base Hero GLBs to a League-reference 29-joint anatomical skeletal rig
and author 19 full-body multi-joint combat & skill animations (with world-space conjugated
bone posing so every limb, clavicle, neck, leg, and 3-bone cloak moves with anatomical precision).

Modifies ONLY:
  - web/public/models/actors/knight_heroic.glb  (29 joints + 7 Base_Knight_* clips)
  - web/public/models/actors/ranger_heroic.glb  (29 joints + 6 Base_Ranger_* clips)
  - web/public/models/actors/mage_heroic.glb    (29 joints + 6 Base_Mage_* clips)

NEVER touches League GLBs (sentinel_riven.glb, caitlyn.glb, final_boss_veigar.glb).
Idempotent: re-running cleanly updates the 29-joint rig and replaces all Base_* clips.
"""

from __future__ import annotations

import json
import math
import os
import struct
from typing import Any

import numpy as np

ACTORS_DIR = os.path.normpath(
    os.path.join(os.path.dirname(__file__), "..", "public", "models", "actors")
)

# -----------------------------------------------------------------------------
# Quaternion & Transform Math (glTF xyzw convention)
# -----------------------------------------------------------------------------

def quat_norm(q: np.ndarray) -> np.ndarray:
    n = float(np.linalg.norm(q))
    if n < 1e-8:
        return np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float32)
    return (q / n).astype(np.float32)


def quat_conj(q: np.ndarray) -> np.ndarray:
    return np.array([-q[0], -q[1], -q[2], q[3]], dtype=np.float32)


def quat_mul(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    ax, ay, az, aw = float(a[0]), float(a[1]), float(a[2]), float(a[3])
    bx, by, bz, bw = float(b[0]), float(b[1]), float(b[2]), float(b[3])
    return quat_norm(
        np.array(
            [
                aw * bx + ax * bw + ay * bz - az * by,
                aw * by - ax * bz + ay * bw + az * bx,
                aw * bz + ax * by - ay * bx + az * bw,
                aw * bw - ax * bx - ay * by - az * bz,
            ],
            dtype=np.float32,
        )
    )


def quat_from_axis_angle(axis: tuple[float, float, float], deg: float) -> np.ndarray:
    rad = math.radians(deg) * 0.5
    ax, ay, az = axis
    l = math.sqrt(ax * ax + ay * ay + az * az)
    if l < 1e-8:
        return np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float32)
    s = math.sin(rad) / l
    return np.array([ax * s, ay * s, az * s, math.cos(rad)], dtype=np.float32)


def quat_from_euler_xyz(rx_deg: float, ry_deg: float, rz_deg: float) -> np.ndarray:
    """Intrinsic/character-space rotation: roll Z, then pitch X, then yaw Y."""
    qx = quat_from_axis_angle((1.0, 0.0, 0.0), rx_deg)
    qy = quat_from_axis_angle((0.0, 1.0, 0.0), ry_deg)
    qz = quat_from_axis_angle((0.0, 0.0, 1.0), rz_deg)
    return quat_mul(qy, quat_mul(qx, qz))


def quat_rotate_vec(q: np.ndarray, v: np.ndarray) -> np.ndarray:
    qx, qy, qz, qw = float(q[0]), float(q[1]), float(q[2]), float(q[3])
    vx, vy, vz = float(v[0]), float(v[1]), float(v[2])
    tx = 2.0 * (qy * vz - qz * vy)
    ty = 2.0 * (qz * vx - qx * vz)
    tz = 2.0 * (qx * vy - qy * vx)
    return np.array(
        [
            vx + qw * tx + (qy * tz - qz * ty),
            vy + qw * ty + (qz * tx - qx * tz),
            vz + qw * tz + (qx * ty - qy * tx),
        ],
        dtype=np.float32,
    )


def quat_to_mat3(q: np.ndarray) -> np.ndarray:
    x, y, z, w = float(q[0]), float(q[1]), float(q[2]), float(q[3])
    return np.array(
        [
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
        ],
        dtype=np.float64,
    )


def trs_to_mat4(t: np.ndarray, r: np.ndarray, s: np.ndarray | None = None) -> np.ndarray:
    M = np.eye(4, dtype=np.float64)
    R = quat_to_mat3(r)
    if s is not None:
        R = R * np.array(s, dtype=np.float64)[None, :]
    M[:3, :3] = R
    M[:3, 3] = np.array(t, dtype=np.float64)
    return M


def quat_slerp(q0: np.ndarray, q1: np.ndarray, u: float) -> np.ndarray:
    u = max(0.0, min(1.0, float(u)))
    dot = float(np.dot(q0, q1))
    if dot < 0.0:
        q1 = -q1
        dot = -dot
    if dot > 0.9995:
        return quat_norm(q0 + u * (q1 - q0))
    theta0 = math.acos(max(-1.0, min(1.0, dot)))
    theta = theta0 * u
    s0 = math.sin(theta0 - theta) / math.sin(theta0)
    s1 = math.sin(theta) / math.sin(theta0)
    return quat_norm(s0 * q0 + s1 * q1)


def ensure_quat_continuity(quats: np.ndarray) -> np.ndarray:
    out = quats.astype(np.float32).copy()
    for i in range(len(out)):
        out[i] = quat_norm(out[i])
        if i > 0 and float(np.dot(out[i], out[i - 1])) < 0.0:
            out[i] = -out[i]
    return out


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - edge0) / max(1e-6, edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def ease_out_cubic(x: float) -> float:
    t = max(0.0, min(1.0, x))
    return 1.0 - (1.0 - t) ** 3


def ease_in_out_sine(x: float) -> float:
    t = max(0.0, min(1.0, x))
    return 0.5 - 0.5 * math.cos(math.pi * t)


# -----------------------------------------------------------------------------
# GLB Document Reader / Writer + Rig Upgrade Engine
# -----------------------------------------------------------------------------

class GlbRigDoc:
    def __init__(self, path: str) -> None:
        self.path = path
        with open(path, "rb") as f:
            raw = f.read()
        magic, ver, _length = struct.unpack_from("<4sII", raw, 0)
        if magic != b"glTF" or ver != 2:
            raise ValueError(f"Bad GLB: {path}")
        jlen, _ = struct.unpack_from("<II", raw, 12)
        self.json: dict[str, Any] = json.loads(raw[20 : 20 + jlen].decode("utf-8"))
        blen, _ = struct.unpack_from("<II", raw, 20 + jlen)
        self.bin = bytearray(raw[28 + jlen : 28 + jlen + blen])
        self._rebuild_maps()

    def _rebuild_maps(self) -> None:
        self.node_by_name: dict[str, int] = {
            nd.get("name", ""): idx for idx, nd in enumerate(self.json["nodes"]) if "name" in nd
        }
        self.parent_of: dict[int, int] = {}
        for idx, nd in enumerate(self.json["nodes"]):
            for c in nd.get("children", []):
                self.parent_of[c] = idx
        self.parent_name_of: dict[str, str] = {}
        for c_idx, p_idx in self.parent_of.items():
            cn = self.json["nodes"][c_idx].get("name", "")
            pn = self.json["nodes"][p_idx].get("name", "")
            if cn and pn:
                self.parent_name_of[cn] = pn
        self.anims_by_name: dict[str, dict[str, Any]] = {
            a["name"]: a for a in self.json.get("animations", [])
        }

    def read_accessor(self, acc_idx: int) -> np.ndarray:
        acc = self.json["accessors"][acc_idx]
        bv = self.json["bufferViews"][acc["bufferView"]]
        off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        cnt = acc["count"]
        dt = {
            5120: np.int8,
            5121: np.uint8,
            5122: np.int16,
            5123: np.uint16,
            5125: np.uint32,
            5126: np.float32,
        }[acc["componentType"]]
        nc = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[acc["type"]]
        arr = np.frombuffer(self.bin, dtype=dt, count=cnt * nc, offset=off).copy()
        if acc.get("normalized") and dt == np.int16:
            arr = np.clip(arr.astype(np.float32) / 32767.0, -1.0, 1.0)
        return arr.reshape((cnt, nc)) if nc > 1 else arr.reshape(-1)

    def write_accessor_inplace_or_new(
        self, acc_idx: int, arr: np.ndarray, comp_type: int, acc_type: str
    ) -> int:
        while len(self.bin) % 4 != 0:
            self.bin.append(0)
        raw = np.ascontiguousarray(arr).tobytes()
        off = len(self.bin)
        self.bin.extend(raw)
        bv_idx = len(self.json["bufferViews"])
        self.json["bufferViews"].append({"buffer": 0, "byteOffset": off, "byteLength": len(raw)})
        acc = self.json["accessors"][acc_idx]
        acc["bufferView"] = bv_idx
        acc.pop("byteOffset", None)
        acc["componentType"] = comp_type
        acc["count"] = int(arr.shape[0])
        acc["type"] = acc_type
        return acc_idx

    def add_accessor(
        self, arr: np.ndarray, comp_type: int, acc_type: str, include_minmax: bool = False
    ) -> int:
        while len(self.bin) % 4 != 0:
            self.bin.append(0)
        raw = np.ascontiguousarray(arr).tobytes()
        off = len(self.bin)
        self.bin.extend(raw)
        bv_idx = len(self.json["bufferViews"])
        self.json["bufferViews"].append({"buffer": 0, "byteOffset": off, "byteLength": len(raw)})
        acc: dict[str, Any] = {
            "bufferView": bv_idx,
            "componentType": comp_type,
            "count": int(arr.shape[0]),
            "type": acc_type,
        }
        if include_minmax:
            acc["min"] = [float(arr.min())]
            acc["max"] = [float(arr.max())]
        acc_idx = len(self.json["accessors"])
        self.json["accessors"].append(acc)
        return acc_idx

    def compute_bind_world_matrices(self) -> dict[int, np.ndarray]:
        mats: dict[int, np.ndarray] = {}

        def get_m(idx: int) -> np.ndarray:
            if idx in mats:
                return mats[idx]
            nd = self.json["nodes"][idx]
            t = np.array(nd.get("translation", [0.0, 0.0, 0.0]), dtype=np.float64)
            r = np.array(nd.get("rotation", [0.0, 0.0, 0.0, 1.0]), dtype=np.float32)
            s = np.array(nd.get("scale", [1.0, 1.0, 1.0]), dtype=np.float64)
            local = trs_to_mat4(t, r, s)
            if idx in self.parent_of:
                world = get_m(self.parent_of[idx]) @ local
            else:
                world = local
            mats[idx] = world
            return world

        for i in range(len(self.json["nodes"])):
            get_m(i)
        return mats

    def upgrade_to_29_joint_league_rig(self) -> None:
        """Insert 4 League-reference anatomical joints (neck, clavicle.l, clavicle.r, cloak_mid),
        smoothly transfer shoulder/neck/cloak skin weights, shift existing child translation tracks
        so legacy animations play with 0.000m drift, and recompute exact inverseBindMatrices."""
        if "clavicle.l" in self.node_by_name and "neck" in self.node_by_name and "cloak_mid" in self.node_by_name:
            return  # Already upgraded (idempotent!)

        nodes = self.json["nodes"]
        skin = self.json["skins"][0]

        def insert_intermediate(parent_name: str, child_name: str, new_name: str, new_local_t: list[float]) -> int:
            p_idx = self.node_by_name[parent_name]
            c_idx = self.node_by_name[child_name]
            p_node = nodes[p_idx]
            c_node = nodes[c_idx]
            old_t = np.array(c_node.get("translation", [0.0, 0.0, 0.0]), dtype=np.float64)
            nt = np.array(new_local_t, dtype=np.float64)
            rem_t = old_t - nt

            new_idx = len(nodes)
            nodes.append(
                {
                    "name": new_name,
                    "translation": [float(nt[0]), float(nt[1]), float(nt[2])],
                    "rotation": [0.0, 0.0, 0.0, 1.0],
                    "children": [c_idx],
                }
            )
            p_node["children"] = [new_idx if x == c_idx else x for x in p_node.get("children", [])]
            c_node["translation"] = [float(rem_t[0]), float(rem_t[1]), float(rem_t[2])]

            # Shift any existing translation animation track on c_idx by -nt so existing clips keep exact world pos!
            for anim in self.json.get("animations", []):
                for ch in anim["channels"]:
                    if ch["target"]["node"] == c_idx and ch["target"]["path"] == "translation":
                        samp = anim["samplers"][ch["sampler"]]
                        vals = self.read_accessor(samp["output"]).astype(np.float32)
                        vals = vals - nt.astype(np.float32)[None, :]
                        samp["output"] = self.add_accessor(vals, 5126, "VEC3")

            skin["joints"].append(new_idx)
            self._rebuild_maps()
            return len(skin["joints"]) - 1  # skin joint index

        # Compute exact intermediate joint offsets from each hero's own anatomy
        head_t = nodes[self.node_by_name["head"]].get("translation", [0.0, 0.255, 0.0])
        ual_t = nodes[self.node_by_name["upperarm.l"]].get("translation", [0.18, 0.124, -0.01])
        uar_t = nodes[self.node_by_name["upperarm.r"]].get("translation", [-0.18, 0.124, -0.01])
        cl_low_t = nodes[self.node_by_name["cloak_lower"]].get("translation", [0.0, 0.60, 0.0])

        j_neck = insert_intermediate("chest", "head", "neck", [0.0, head_t[1] * 0.54, 0.0])
        j_clav_l = insert_intermediate(
            "chest", "upperarm.l", "clavicle.l", [ual_t[0] * 0.42, ual_t[1] * 0.90, ual_t[2]]
        )
        j_clav_r = insert_intermediate(
            "chest", "upperarm.r", "clavicle.r", [uar_t[0] * 0.42, uar_t[1] * 0.90, uar_t[2]]
        )
        j_cloak_mid = insert_intermediate(
            "cloak", "cloak_lower", "cloak_mid", [cl_low_t[0] * 0.5, cl_low_t[1] * 0.5, cl_low_t[2] * 0.5]
        )

        # Recompute exact world bind positions & exact Inverse Bind Matrices for all 29 joints
        world_mats = self.compute_bind_world_matrices()
        n_joints = len(skin["joints"])
        ibms = np.zeros((n_joints, 16), dtype=np.float32)
        joint_world_pos: dict[int, np.ndarray] = {}
        for ji, ni in enumerate(skin["joints"]):
            M = world_mats[ni]
            joint_world_pos[ji] = M[:3, 3].astype(np.float32)
            invM = np.linalg.inv(M)
            # Verify exact identity (M @ invM == I)
            err = float(np.max(np.abs(M @ invM - np.eye(4))))
            assert err < 1e-4, f"IBM inversion error {err} on joint {ni}"
            # glTF stores MAT4 column-major -> transpose row-major numpy matrix
            ibms[ji] = invM.T.astype(np.float32).reshape(16)

        self.write_accessor_inplace_or_new(skin["inverseBindMatrices"], ibms, 5126, "MAT4")

        # Smoothly transfer skin weights onto neck, clavicle.l, clavicle.r, and cloak_mid
        skin_idx_by_name = {nodes[ni].get("name", ""): ji for ji, ni in enumerate(skin["joints"])}
        prim = self.json["meshes"][0]["primitives"][0]
        pos = self.read_accessor(prim["attributes"]["POSITION"]).astype(np.float32)
        j0 = self.read_accessor(prim["attributes"]["JOINTS_0"]).astype(np.uint8)
        w0 = self.read_accessor(prim["attributes"]["WEIGHTS_0"]).astype(np.float32)

        def assign_weight(vi: int, new_ji: int, alpha: float) -> None:
            if alpha <= 0.02:
                return
            alpha = min(0.68, alpha)
            # Scale existing weights down by (1 - alpha) and insert new_ji into smallest/matching slot
            w_row = w0[vi].copy()
            j_row = j0[vi].copy()
            existing = np.where(j_row == new_ji)[0]
            if len(existing) > 0:
                slot = int(existing[0])
                w_row *= 1.0 - alpha
                w_row[slot] += alpha
            else:
                slot = int(np.argmin(w_row))
                w_row[slot] = 0.0
                s = float(w_row.sum())
                if s > 1e-6:
                    w_row *= (1.0 - alpha) / s
                j_row[slot] = new_ji
                w_row[slot] = alpha
            w_row /= max(1e-6, float(w_row.sum()))
            j0[vi] = j_row
            w0[vi] = w_row

        ji_chest = skin_idx_by_name["chest"]
        ji_head = skin_idx_by_name["head"]
        ji_ual = skin_idx_by_name["upperarm.l"]
        ji_uar = skin_idx_by_name["upperarm.r"]
        ji_cloak = skin_idx_by_name["cloak"]
        ji_cloak_low = skin_idx_by_name["cloak_lower"]

        p_neck = joint_world_pos[j_neck]
        p_cl = joint_world_pos[j_clav_l]
        p_cr = joint_world_pos[j_clav_r]
        p_cm = joint_world_pos[j_cloak_mid]

        for vi in range(len(pos)):
            vx, vy, vz = float(pos[vi, 0]), float(pos[vi, 1]), float(pos[vi, 2])
            js = set(int(x) for x in j0[vi] if True)

            # Neck collar smooth blend
            if (ji_chest in js or ji_head in js) and abs(vx) < 0.16:
                d_neck = math.hypot(vy - float(p_neck[1]), abs(vx) * 1.1)
                if d_neck < 0.13:
                    a = 0.52 * math.exp(-((d_neck / 0.085) ** 2))
                    assign_weight(vi, j_neck, a)

            # Left clavicle / shoulder collar smooth blend
            if (ji_chest in js or ji_ual in js) and vx > 0.04 and vx < 0.27:
                d_cl = math.hypot(vx - float(p_cl[0]), (vy - float(p_cl[1])) * 1.2)
                if d_cl < 0.15:
                    a = 0.54 * math.exp(-((d_cl / 0.095) ** 2))
                    assign_weight(vi, j_clav_l, a)

            # Right clavicle / shoulder collar smooth blend
            if (ji_chest in js or ji_uar in js) and vx < -0.04 and vx > -0.27:
                d_cr = math.hypot(vx - float(p_cr[0]), (vy - float(p_cr[1])) * 1.2)
                if d_cr < 0.15:
                    a = 0.54 * math.exp(-((d_cr / 0.095) ** 2))
                    assign_weight(vi, j_clav_r, a)

            # Cloak mid smooth S-curve blend
            if (ji_cloak in js or ji_cloak_low in js) and vz < -0.08:
                d_cm = abs(vy - float(p_cm[1]))
                if d_cm < 0.26:
                    a = 0.60 * math.exp(-((d_cm / 0.16) ** 2))
                    assign_weight(vi, j_cloak_mid, a)

        # Final normalization assert
        w0 = np.clip(w0, 0.0, 1.0)
        wsum = np.maximum(1e-6, w0.sum(axis=1, keepdims=True))
        w0 = (w0 / wsum).astype(np.float32)

        self.write_accessor_inplace_or_new(prim["attributes"]["JOINTS_0"], j0, 5121, "VEC4")
        self.write_accessor_inplace_or_new(prim["attributes"]["WEIGHTS_0"], w0, 5126, "VEC4")

    def get_rest_pose(self) -> dict[tuple[str, str], np.ndarray]:
        pose: dict[tuple[str, str], np.ndarray] = {}
        skin = self.json["skins"][0]
        for ni in skin["joints"]:
            nd = self.json["nodes"][ni]
            name = nd.get("name", "")
            if not name:
                continue
            pose[(name, "translation")] = np.array(
                nd.get("translation", [0.0, 0.0, 0.0]), dtype=np.float32
            )
            pose[(name, "rotation")] = quat_norm(
                np.array(nd.get("rotation", [0.0, 0.0, 0.0, 1.0]), dtype=np.float32)
            )
        return pose

    def sample_clip_pose(self, clip_name: str, norm_t: float) -> dict[tuple[str, str], np.ndarray]:
        pose = self.get_rest_pose()
        anim = self.anims_by_name[clip_name]
        for ch in anim["channels"]:
            ni = ch["target"]["node"]
            path = ch["target"]["path"]
            if path not in ("translation", "rotation"):
                continue
            name = self.json["nodes"][ni].get("name", "")
            samp = anim["samplers"][ch["sampler"]]
            times = self.read_accessor(samp["input"])
            vals = self.read_accessor(samp["output"])
            t = max(float(times[0]), min(float(times[-1]), norm_t * float(times[-1])))
            idx = int(np.searchsorted(times, t, side="right")) - 1
            idx = max(0, min(len(times) - 2, idx)) if len(times) > 1 else 0
            if len(times) == 1:
                v = vals[0]
            else:
                t0, t1 = float(times[idx]), float(times[idx + 1])
                u = (t - t0) / max(1e-9, t1 - t0)
                if path == "rotation":
                    v = quat_slerp(vals[idx], vals[idx + 1], u)
                else:
                    v = vals[idx] * (1.0 - u) + vals[idx + 1] * u
            pose[(name, path)] = v.astype(np.float32)
        return pose

    def compute_parent_world_quat(
        self, pose: dict[tuple[str, str], np.ndarray], bone_name: str
    ) -> np.ndarray:
        chain: list[str] = []
        cur = self.parent_name_of.get(bone_name)
        while cur and (cur, "rotation") in pose:
            chain.append(cur)
            cur = self.parent_name_of.get(cur)
        q = np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float32)
        for anc in reversed(chain):
            q = quat_mul(q, pose[(anc, "rotation")])
        return q

    def apply_world_rot(
        self,
        pose: dict[tuple[str, str], np.ndarray],
        bone_name: str,
        rx_deg: float,
        ry_deg: float,
        rz_deg: float,
    ) -> None:
        """Apply an exact character-space (world-aligned) rotation delta onto any joint,
        automatically conjugated into the bone's local parent coordinate frame!"""
        if (bone_name, "rotation") not in pose:
            return
        if abs(rx_deg) + abs(ry_deg) + abs(rz_deg) < 1e-4:
            return
        q_p = self.compute_parent_world_quat(pose, bone_name)
        q_w = quat_from_euler_xyz(rx_deg, ry_deg, rz_deg)
        # Conjugate character-space rotation into parent-local space: q_local = q_p^-1 * q_w * q_p
        q_local = quat_mul(quat_conj(q_p), quat_mul(q_w, q_p))
        pose[(bone_name, "rotation")] = quat_mul(q_local, pose[(bone_name, "rotation")])

    def apply_trans(
        self,
        pose: dict[tuple[str, str], np.ndarray],
        bone_name: str,
        dx: float,
        dy: float,
        dz: float,
    ) -> None:
        if (bone_name, "translation") not in pose:
            return
        pose[(bone_name, "translation")] = (
            pose[(bone_name, "translation")] + np.array([dx, dy, dz], dtype=np.float32)
        ).astype(np.float32)

    def fk_world_pos(self, pose: dict[tuple[str, str], np.ndarray], bone_name: str) -> np.ndarray:
        chain: list[str] = []
        cur: str | None = bone_name
        while cur and (cur, "translation") in pose:
            chain.append(cur)
            cur = self.parent_name_of.get(cur)
        pos = np.zeros(3, dtype=np.float32)
        q = np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float32)
        for bn in reversed(chain):
            pos = pos + quat_rotate_vec(q, pose[(bn, "translation")])
            q = quat_mul(q, pose[(bn, "rotation")])
        return pos

    def append_clip(
        self, name: str, times: np.ndarray, tracks: dict[tuple[str, str], np.ndarray]
    ) -> None:
        self.json["animations"] = [a for a in self.json.get("animations", []) if a["name"] != name]
        t_acc = self.add_accessor(times.astype(np.float32), 5126, "SCALAR", include_minmax=True)
        channels: list[dict[str, Any]] = []
        samplers: list[dict[str, Any]] = []
        for (bone_name, path), vals in sorted(tracks.items()):
            if bone_name not in self.node_by_name:
                continue
            ni = self.node_by_name[bone_name]
            if path == "rotation":
                o_acc = self.add_accessor(ensure_quat_continuity(vals), 5126, "VEC4")
            else:
                o_acc = self.add_accessor(vals.astype(np.float32), 5126, "VEC3")
            s_idx = len(samplers)
            samplers.append({"input": t_acc, "output": o_acc, "interpolation": "LINEAR"})
            channels.append({"sampler": s_idx, "target": {"node": ni, "path": path}})
        self.json["animations"].append({"name": name, "channels": channels, "samplers": samplers})
        self._rebuild_maps()

    def compact(self) -> None:
        """Drop accessors / bufferViews that nothing references any more (every re-bake used to
        leave the previous clips' key data behind in the binary chunk, growing the GLB each run)."""
        j = self.json
        used_acc: set[int] = set()
        for mesh in j.get("meshes", []):
            for prim in mesh["primitives"]:
                used_acc.update(prim["attributes"].values())
                if "indices" in prim:
                    used_acc.add(prim["indices"])
                for target in prim.get("targets", []):
                    used_acc.update(target.values())
        for skin in j.get("skins", []):
            if "inverseBindMatrices" in skin:
                used_acc.add(skin["inverseBindMatrices"])
        for anim in j.get("animations", []):
            for samp in anim["samplers"]:
                used_acc.add(samp["input"])
                used_acc.add(samp["output"])
        if any("sparse" in j["accessors"][i] or "bufferView" not in j["accessors"][i] for i in used_acc):
            return  # layouts this simple compactor does not understand: leave the file as is
        if any("extensions" in bv for bv in j["bufferViews"]) or len(j["buffers"]) != 1:
            return

        acc_order = sorted(used_acc)
        used_bv = {j["accessors"][i]["bufferView"] for i in acc_order}
        used_bv.update(img["bufferView"] for img in j.get("images", []) if "bufferView" in img)
        bv_order = sorted(used_bv)
        if len(acc_order) == len(j["accessors"]) and len(bv_order) == len(j["bufferViews"]):
            return
        acc_map = {old: new for new, old in enumerate(acc_order)}
        bv_map = {old: new for new, old in enumerate(bv_order)}

        new_bin = bytearray()
        new_bvs: list[dict[str, Any]] = []
        for old in bv_order:
            bv = dict(j["bufferViews"][old])
            start = bv.get("byteOffset", 0)
            while len(new_bin) % 4 != 0:
                new_bin.append(0)
            bv["byteOffset"] = len(new_bin)
            new_bin.extend(self.bin[start : start + bv["byteLength"]])
            new_bvs.append(bv)
        new_accs: list[dict[str, Any]] = []
        for old in acc_order:
            acc = dict(j["accessors"][old])
            acc["bufferView"] = bv_map[acc["bufferView"]]
            new_accs.append(acc)

        for mesh in j.get("meshes", []):
            for prim in mesh["primitives"]:
                prim["attributes"] = {k: acc_map[v] for k, v in prim["attributes"].items()}
                if "indices" in prim:
                    prim["indices"] = acc_map[prim["indices"]]
                if "targets" in prim:
                    prim["targets"] = [{k: acc_map[v] for k, v in t.items()} for t in prim["targets"]]
        for skin in j.get("skins", []):
            if "inverseBindMatrices" in skin:
                skin["inverseBindMatrices"] = acc_map[skin["inverseBindMatrices"]]
        for anim in j.get("animations", []):
            for samp in anim["samplers"]:
                samp["input"] = acc_map[samp["input"]]
                samp["output"] = acc_map[samp["output"]]
        for img in j.get("images", []):
            if "bufferView" in img:
                img["bufferView"] = bv_map[img["bufferView"]]
        j["accessors"] = new_accs
        j["bufferViews"] = new_bvs
        self.bin = new_bin

    def save(self) -> None:
        self.compact()
        while len(self.bin) % 4 != 0:
            self.bin.append(0)
        self.json["buffers"][0]["byteLength"] = len(self.bin)
        jbytes = json.dumps(self.json, separators=(",", ":")).encode("utf-8")
        while len(jbytes) % 4 != 0:
            jbytes += b" "
        total_len = 12 + 8 + len(jbytes) + 8 + len(self.bin)
        tmp_path = self.path + ".tmp"
        with open(tmp_path, "wb") as f:
            f.write(struct.pack("<4sII", b"glTF", 2, total_len))
            f.write(struct.pack("<II", len(jbytes), 0x4E4F534A))
            f.write(jbytes)
            f.write(struct.pack("<II", len(self.bin), 0x004E4942))
            f.write(self.bin)
        import time
        for attempt in range(8):
            try:
                os.replace(tmp_path, self.path)
                break
            except PermissionError:
                if attempt == 7:
                    raise
                time.sleep(0.2)


# -----------------------------------------------------------------------------
# Pose Blending & Full-Body Helper Primitives
# -----------------------------------------------------------------------------

def blend_poses(
    p0: dict[tuple[str, str], np.ndarray],
    p1: dict[tuple[str, str], np.ndarray],
    u: float,
) -> dict[tuple[str, str], np.ndarray]:
    out: dict[tuple[str, str], np.ndarray] = {}
    for k in p0.keys():
        if k[1] == "rotation":
            out[k] = quat_slerp(p0[k], p1[k], u)
        else:
            out[k] = (p0[k] * (1.0 - u) + p1[k] * u).astype(np.float32)
    return out


def apply_pose_spec(
    doc: GlbRigDoc,
    base_pose: dict[tuple[str, str], np.ndarray],
    rot_spec: dict[str, tuple[float, float, float]],
    hips_delta: tuple[float, float, float] = (0.0, 0.0, 0.0),
    weight: float = 1.0,
) -> dict[tuple[str, str], np.ndarray]:
    """Apply hierarchical character-space rotations top-down (hips -> spine -> chest -> clavicles/neck -> arms -> legs -> cloak)."""
    p = {k: v.copy() for k, v in base_pose.items()}
    w = float(weight)
    if abs(w) < 1e-5:
        return p
    if any(abs(x) > 1e-5 for x in hips_delta):
        doc.apply_trans(p, "hips", hips_delta[0] * w, hips_delta[1] * w, hips_delta[2] * w)

    # Strictly topological order so child world-space conjugation sees updated parent orientation!
    order = [
        "hips",
        "spine",
        "chest",
        "neck",
        "head",
        "clavicle.l",
        "upperarm.l",
        "lowerarm.l",
        "wrist.l",
        "hand.l",
        "handslot.l",
        "clavicle.r",
        "upperarm.r",
        "lowerarm.r",
        "wrist.r",
        "hand.r",
        "handslot.r",
        "upperleg.l",
        "lowerleg.l",
        "foot.l",
        "upperleg.r",
        "lowerleg.r",
        "foot.r",
        "cloak",
        "cloak_mid",
        "cloak_lower",
    ]
    for bn in order:
        if bn in rot_spec:
            rx, ry, rz = rot_spec[bn]
            doc.apply_world_rot(p, bn, rx * w, ry * w, rz * w)
    return p


# -----------------------------------------------------------------------------
# Fluid clip baking: splines THROUGH the key poses + overlapping action
# -----------------------------------------------------------------------------
#
# Every clip is a list of keys (norm_t, pose, mode). Each bone track is interpolated with a C2-ish
# quintic Hermite spline in time (zero acceleration at the keys, so a key is always a velocity
# extremum or a soft apex, never a kink):
#   "rest"    zero velocity (clip start / end on the idle pose)
#   "auto"    flow through the key: Catmull-Rom velocity where the motion keeps going, fading to a
#             soft apex (velocity -> 0) where the bone reverses direction (anticipation, extremes)
#   "strike"  contact key: boosted velocity so the bone is FASTEST exactly here, accelerating in
#             from the anticipation and decelerating out into the follow-through extreme
# Overlapping action comes from per-bone time offsets (hips lead, then spine, chest, arm; head
# and cloak drag behind). The hand / forearm offset is 0 so the strike stays on its marker.

BAKE_FPS = 60
MAX_AUTO_TANGENT = 2.0      # tangent cap, in units of the slower neighbouring segment's mean speed
MAX_STRIKE_TANGENT = 2.3
STRIKE_GAIN = 1.9

# Lead (+) / lag (-) per bone in 30 fps frames at overlap scale 1.0.
OVERLAP_FRAMES: dict[str, float] = {
    "hips": 1.0, "upperleg": 1.0, "lowerleg": 1.0, "foot": 1.0, "toes": 1.0,
    "spine": 0.7, "chest": 0.4, "clavicle": 0.2, "upperarm": 0.1, "neck": 0.1,
    "lowerarm": 0.0, "wrist": 0.0, "hand": 0.0, "handslot": 0.0,
    "head": -0.3, "cloak": -1.2, "cloak_mid": -2.2, "cloak_lower": -3.2,
}

# Strike / follow-through markers (normalized clip time) of every clip that has a strike; written
# to web/src/actors/baseClipMarkers.json so the runtime time warp always agrees with the bake.
CLIP_MARKERS: dict[str, dict[str, float]] = {}
MARKERS_JSON_PATH = os.path.normpath(
    os.path.join(os.path.dirname(__file__), "..", "src", "actors", "baseClipMarkers.json")
)

Pose = dict[tuple[str, str], np.ndarray]
Key = tuple[float, Pose, str]


def smootherstep(edge0: float, edge1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - edge0) / max(1e-9, edge1 - edge0)))
    return t * t * t * (t * (6.0 * t - 15.0) + 10.0)


def _qmul64(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return np.array(
        [
            aw * bx + ax * bw + ay * bz - az * by,
            aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw,
            aw * bw - ax * bx - ay * by - az * bz,
        ],
        dtype=np.float64,
    )


def _qexp64(v: np.ndarray) -> np.ndarray:
    ang = float(np.linalg.norm(v))
    if ang < 1e-10:
        q = np.array([0.5 * v[0], 0.5 * v[1], 0.5 * v[2], 1.0], dtype=np.float64)
        return q / np.linalg.norm(q)
    s = math.sin(0.5 * ang) / ang
    return np.array([v[0] * s, v[1] * s, v[2] * s, math.cos(0.5 * ang)], dtype=np.float64)


def _qlog64(q: np.ndarray) -> np.ndarray:
    """Rotation vector of the shortest rotation represented by q."""
    if q[3] < 0.0:
        q = -q
    s = float(np.linalg.norm(q[:3]))
    if s < 1e-10:
        return 2.0 * q[:3]
    return q[:3] / s * (2.0 * math.atan2(s, float(q[3])))


def _right_jacobian_inv(phi: np.ndarray, w: np.ndarray) -> np.ndarray:
    """J_r(phi)^-1 @ w: the d(phi)/dt that yields body angular velocity w at rotation exp(phi)."""
    theta = float(np.linalg.norm(phi))
    cross1 = np.cross(phi, w)
    if theta < 1e-5:
        return w + 0.5 * cross1
    k = 1.0 / (theta * theta) - 1.0 / (2.0 * theta * math.tan(0.5 * theta))
    return w + 0.5 * cross1 + k * np.cross(phi, cross1)


def _key_tangents(deltas: list[np.ndarray], dts: list[float], modes: list[str]) -> list[np.ndarray]:
    """Velocity at every key. deltas[i] is the displacement key i -> i+1, dts[i] its time span."""
    n = len(modes)
    dim = len(deltas[0]) if deltas else 3
    out: list[np.ndarray] = []
    for i in range(n):
        if i == 0 or i == n - 1 or modes[i] == "rest":
            out.append(np.zeros(dim))
            continue
        dp, dn = deltas[i - 1], deltas[i]
        lp, ln = float(np.linalg.norm(dp)), float(np.linalg.norm(dn))
        if lp < 1e-7 or ln < 1e-7:
            out.append(np.zeros(dim))
            continue
        tp, tn = dts[i - 1], dts[i]
        align = max(0.0, float(np.dot(dp, dn)) / (lp * ln))  # 1 = keeps going, 0 = reverses (apex)
        catmull = (tn * (dp / tp) + tp * (dn / tn)) / (tp + tn)
        gain, cap = (STRIKE_GAIN, MAX_STRIKE_TANGENT) if modes[i] == "strike" else (1.0, MAX_AUTO_TANGENT)
        w = catmull * (align * gain)
        limit = cap * min(lp / tp, ln / tn)
        m = float(np.linalg.norm(w))
        if m > limit:
            w = w * (limit / m)
        out.append(w)
    return out


def _hermite5(u: float) -> tuple[float, float, float]:
    """Quintic Hermite basis with zero end accelerations: (end position, start velocity, end velocity)."""
    u2 = u * u
    u3 = u2 * u
    u4 = u3 * u
    u5 = u4 * u
    return 10.0 * u3 - 15.0 * u4 + 6.0 * u5, u - 6.0 * u3 + 8.0 * u4 - 3.0 * u5, -4.0 * u3 + 7.0 * u4 - 3.0 * u5


class _TrackSpline:
    """Spline through the keys of one bone track (quaternion rotation or vec3 translation)."""

    def __init__(self, times: list[float], values: list[np.ndarray], modes: list[str], is_rot: bool) -> None:
        self.times = times
        self.is_rot = is_rot
        self.values = [np.asarray(v, dtype=np.float64) for v in values]
        if is_rot:
            self.values = [v / np.linalg.norm(v) for v in self.values]
            conj = np.array([-1.0, -1.0, -1.0, 1.0])
            self.deltas = [_qlog64(_qmul64(self.values[i] * conj, self.values[i + 1])) for i in range(len(times) - 1)]
        else:
            self.deltas = [self.values[i + 1] - self.values[i] for i in range(len(times) - 1)]
        self.dts = [times[i + 1] - times[i] for i in range(len(times) - 1)]
        self.static = all(float(np.linalg.norm(d)) < 1e-7 for d in self.deltas)
        self.tangents = _key_tangents(self.deltas, self.dts, modes)
        # A velocity given at key i+1 has to be transported into segment i's tangent space.
        self.end_tangents = [
            _right_jacobian_inv(self.deltas[i], self.tangents[i + 1]) if is_rot else self.tangents[i + 1]
            for i in range(len(self.deltas))
        ]

    def eval(self, t: float) -> np.ndarray:
        if self.static:
            return self.values[0]
        t = max(self.times[0], min(self.times[-1], t))
        seg = 0
        while seg < len(self.dts) - 1 and t > self.times[seg + 1]:
            seg += 1
        dt = self.dts[seg]
        hp, hv0, hv1 = _hermite5((t - self.times[seg]) / dt)
        phi = self.deltas[seg] * hp + self.tangents[seg] * (dt * hv0) + self.end_tangents[seg] * (dt * hv1)
        if self.is_rot:
            return _qmul64(self.values[seg], _qexp64(phi))
        return self.values[seg] + phi


class ScalarSpline:
    """Same spline for one scalar parameter (procedural clips: spin angle etc.)."""

    def __init__(self, keys: list[tuple[float, float, str]]) -> None:
        self._s = _TrackSpline(
            [k[0] for k in keys], [np.array([k[1]], dtype=np.float64) for k in keys], [k[2] for k in keys], False
        )

    def __call__(self, t: float) -> float:
        return float(self._s.eval(t)[0])


def bone_time_offset(bone: str, duration: float, overlap: float) -> float:
    """Normalized lead (+) / lag (-) of a bone; |offset| < 0.25 keeps the remapped time monotonic."""
    frames = OVERLAP_FRAMES.get(bone, OVERLAP_FRAMES.get(bone.split(".")[0], 0.0))
    return max(-0.22, min(0.22, frames / 30.0 * overlap / max(1e-6, duration)))


def offset_time(u: float, offset: float) -> float:
    """Shift a bone in time; the parabolic window makes the shift vanish at the clip start / end."""
    return max(0.0, min(1.0, u + offset * 4.0 * u * (1.0 - u)))


def blend_poses_free(p0: Pose, p1: Pose, u: float) -> Pose:
    """blend_poses without clamping u (u < 0 / u > 1 extrapolates along the same arc)."""
    out: Pose = {}
    conj = np.array([-1.0, -1.0, -1.0, 1.0])
    for k in p0.keys():
        if k[1] == "rotation":
            a = p0[k].astype(np.float64)
            d = _qlog64(_qmul64(a * conj, p1[k].astype(np.float64)))
            out[k] = quat_norm(_qmul64(a, _qexp64(d * u)).astype(np.float32))
        else:
            out[k] = (p0[k] * (1.0 - u) + p1[k] * u).astype(np.float32)
    return out


def strike_overlap_scale(duration: float, keys: list[Key]) -> float:
    """Shrink the overlap offsets for very fast strikes so the chain never tears apart."""
    for i, k in enumerate(keys):
        if k[2] == "strike" and i > 0:
            return max(0.4, min(1.0, (k[0] - keys[i - 1][0]) * duration / 0.12))
    return 1.0


def build_spline_clip(
    doc: GlbRigDoc,
    duration: float,
    keys: list[Key],
    overlap: float | None = None,
    fps: int = BAKE_FPS,
) -> tuple[np.ndarray, dict[tuple[str, str], np.ndarray]]:
    """Bake (norm_t, pose, mode) keys into per-bone spline tracks with overlapping action."""
    assert abs(keys[0][0]) < 1e-9 and abs(keys[-1][0] - 1.0) < 1e-9, "clips must span [0, 1]"
    assert all(keys[i][0] < keys[i + 1][0] for i in range(len(keys) - 1)), "key times must increase"
    if overlap is None:
        overlap = strike_overlap_scale(duration, keys)
    n_frames = max(8, int(round(duration * fps)) + 1)
    times = np.linspace(0.0, duration, n_frames, dtype=np.float32)
    key_t = [k[0] for k in keys]
    modes = [k[2] for k in keys]
    tracks: dict[tuple[str, str], np.ndarray] = {}
    for name in keys[0][1].keys():
        bone, path = name
        spline = _TrackSpline(key_t, [k[1][name] for k in keys], modes, path == "rotation")
        off = bone_time_offset(bone, duration, overlap)
        rows = [spline.eval(offset_time(float(i) / float(n_frames - 1), off)) for i in range(n_frames)]
        tracks[name] = np.stack(rows, axis=0).astype(np.float32)
    return times, tracks


def build_pose_fn_clip(
    doc: GlbRigDoc,
    duration: float,
    pose_fn,
    overlap: float = 1.0,
    fps: int = BAKE_FPS,
) -> tuple[np.ndarray, dict[tuple[str, str], np.ndarray]]:
    """Bake a procedural pose(u) clip with the same per-bone overlap offsets as the keyed clips."""
    n_frames = max(8, int(round(duration * fps)) + 1)
    times = np.linspace(0.0, duration, n_frames, dtype=np.float32)
    names = list(pose_fn(0.0).keys())
    offsets = {name: bone_time_offset(name[0], duration, overlap) for name in names}
    rows: dict[tuple[str, str], list[np.ndarray]] = {name: [] for name in names}
    for i in range(n_frames):
        u = float(i) / float(n_frames - 1)
        cache: dict[float, Pose] = {}
        for name in names:
            tau = round(offset_time(u, offsets[name]), 9)
            if tau not in cache:
                cache[tau] = pose_fn(tau)
            rows[name].append(cache[tau][name])
    tracks = {name: np.stack(vals, axis=0).astype(np.float32) for name, vals in rows.items()}
    return times, tracks


def strike_keys(
    idle: Pose,
    wind: Pose,
    hit: Pose,
    t_wind: float,
    t_strike: float,
    t_extreme: float,
    t_settle: float,
    contact: float,
    relax: float = 0.22,
    lead_in: list[Key] | None = None,
    t_overdraw: float | None = None,
    overdraw: float = 0.08,
    settle_pose: Pose | None = None,
) -> list[Key]:
    """Classic strike: anticipation -> accelerate THROUGH the contact pose (fastest there) ->
    follow-through extreme (the authored hit pose) -> drifting settle -> ease back to idle.

    contact    where along the wind -> hit arc the blow lands (slash ~0.55, slam ~0.8, bow release ~0.4)
    lead_in    extra keys between idle and the wind-up (e.g. a crouch before a leap)
    t_overdraw optional second anticipation key: the wind-up keeps creeping `overdraw` past its
               pose (moving hold) instead of freezing before the release
    """
    keys: list[Key] = [(0.0, idle, "rest")]
    keys += lead_in or []
    keys.append((t_wind, wind, "auto"))
    start = wind
    if t_overdraw is not None:
        start = blend_poses_free(wind, hit, -overdraw)
        keys.append((t_overdraw, start, "auto"))
    keys.append((t_strike, blend_poses_free(start, hit, contact), "strike"))
    keys.append((t_extreme, hit, "auto"))
    keys.append((t_settle, settle_pose if settle_pose is not None else blend_poses(hit, idle, relax), "auto"))
    keys.append((1.0, idle, "rest"))
    return keys


def register_markers(clip_name: str, t_strike: float, t_follow: float) -> None:
    assert 0.0 < t_strike < t_follow < 1.0, clip_name
    CLIP_MARKERS[clip_name] = {"tStrike": round(float(t_strike), 4), "tFollow": round(float(t_follow), 4)}


def write_markers_json() -> None:
    doc = {
        "_generatedBy": "web/tools/rebuild_base_hero_rigs_and_anims.py (do not edit by hand; re-run the script)",
        "clips": {name: CLIP_MARKERS[name] for name in sorted(CLIP_MARKERS)},
    }
    text = json.dumps(doc, indent=2) + "\n"
    try:
        with open(MARKERS_JSON_PATH, encoding="utf-8") as f:
            if f.read() == text:
                return  # unchanged: do not touch the file (no needless dev-server reload)
    except FileNotFoundError:
        pass
    with open(MARKERS_JSON_PATH, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print(f"[OK] Wrote {len(CLIP_MARKERS)} clip markers -> {os.path.relpath(MARKERS_JSON_PATH)}")


# -----------------------------------------------------------------------------
# 1. SWORDSMAN / KNIGHT — 7 Full-Body Combat & Skill Animations
# -----------------------------------------------------------------------------

def upgrade_knight(path: str) -> None:
    doc = GlbRigDoc(path)
    doc.upgrade_to_29_joint_league_rig()

    idle = doc.sample_clip_pose("Idle", 0.0)

    # 1. Light 1: Wide horizontal right-to-left diagonal slash (deep right coil -> explosive cross-body cleave)
    l1_wind = apply_pose_spec(doc, idle, {
        "hips": (10, -48, 0), "spine": (-6, -24, -6), "chest": (-6, -18, -4),
        "neck": (4, 34, 0), "head": (0, 32, 0),
        "clavicle.r": (0, -18, -14), "upperarm.r": (-78, -46, -22), "lowerarm.r": (-34, -22, 0),
        "clavicle.l": (0, -14, 10), "upperarm.l": (-68, -48, 18), "lowerarm.l": (-46, -26, 0),
        "upperleg.l": (-26, 0, 0), "lowerleg.l": (30, 0, 0),
        "upperleg.r": (18, 0, 0), "lowerleg.r": (16, 0, 0),
        "cloak": (36, 18, 0), "cloak_mid": (24, 14, 0), "cloak_lower": (16, 10, 0),
    }, hips_delta=(0.0, -0.10, -0.08))

    l1_snap = apply_pose_spec(doc, idle, {
        "hips": (18, 56, 0), "spine": (14, 34, 8), "chest": (12, 26, 6),
        "neck": (-8, -36, 0), "head": (-6, -32, 0),
        "clavicle.r": (0, 26, 10), "upperarm.r": (-86, 54, 16), "lowerarm.r": (-18, 28, 0),
        "clavicle.l": (0, 14, -10), "upperarm.l": (-58, 56, -22), "lowerarm.l": (-26, 20, 0),
        "upperleg.l": (-36, 0, 0), "lowerleg.l": (40, 0, 0),
        "upperleg.r": (24, 0, 0), "lowerleg.r": (20, 0, 0),
        "cloak": (72, -30, 0), "cloak_mid": (50, -24, 0), "cloak_lower": (34, -16, 0),
    }, hips_delta=(0.0, -0.16, 0.24))

    # 2. Light 2: Reverse backhand rising riposte (low left coil -> surging upward right cleave!)
    l2_wind = apply_pose_spec(doc, idle, {
        "hips": (20, 52, -6), "spine": (12, 28, -8), "chest": (10, 22, -6),
        "neck": (-8, -34, 0), "head": (-4, -28, 0),
        "clavicle.r": (0, 22, 12), "upperarm.r": (-44, 58, 22), "lowerarm.r": (-34, 24, 0),
        "clavicle.l": (0, 16, -8), "upperarm.l": (-38, 48, -16), "lowerarm.l": (-32, 18, 0),
        "upperleg.r": (-32, 0, 0), "lowerleg.r": (36, 0, 0),
        "upperleg.l": (16, 0, 0), "lowerleg.l": (14, 0, 0),
        "cloak": (44, -22, 0), "cloak_mid": (32, -16, 0), "cloak_lower": (22, -10, 0),
    }, hips_delta=(0.0, -0.15, -0.06))

    l2_snap = apply_pose_spec(doc, idle, {
        "hips": (-10, -48, 6), "spine": (-16, -26, 8), "chest": (-14, -20, 6),
        "neck": (8, 32, 0), "head": (6, 26, 0),
        "clavicle.r": (0, -22, -24), "upperarm.r": (-138, -34, -20), "lowerarm.r": (-14, -10, 0),
        "clavicle.l": (0, -14, 18), "upperarm.l": (-118, -28, 16), "lowerarm.l": (-20, -10, 0),
        "upperleg.r": (-24, 0, 0), "lowerleg.r": (24, 0, 0),
        "upperleg.l": (22, 0, 0), "lowerleg.l": (16, 0, 0),
        "cloak": (76, 26, 0), "cloak_mid": (54, 20, 0), "cloak_lower": (38, 16, 0),
    }, hips_delta=(0.0, 0.04, 0.22))

    # 3. Heavy Cleave (RMB / Light 3): Colossal 2H overhead raise -> earth-shattering downward chop!
    hc_wind = apply_pose_spec(doc, idle, {
        "hips": (-10, -28, 0), "spine": (-18, -16, -4), "chest": (-14, -12, -4),
        "neck": (14, 16, 0), "head": (10, 12, 0),
        "clavicle.r": (0, -8, -26), "upperarm.r": (-124, -8, -10), "lowerarm.r": (-22, 8, 0),
        "clavicle.l": (0, -8, 24), "upperarm.l": (-120, 10, 10), "lowerarm.l": (-22, -8, 0),
        "upperleg.l": (-22, 0, 0), "lowerleg.l": (26, 0, 0),
        "upperleg.r": (18, 0, 0), "lowerleg.r": (18, 0, 0),
        "cloak": (54, 10, 0), "cloak_mid": (38, 8, 0), "cloak_lower": (28, 6, 0),
    }, hips_delta=(0.0, -0.06, -0.14))

    hc_hit = apply_pose_spec(doc, idle, {
        "hips": (28, 34, 0), "spine": (26, 20, 4), "chest": (22, 16, 4),
        "neck": (-18, -18, 0), "head": (-14, -14, 0),
        "clavicle.r": (0, 20, 14), "upperarm.r": (-52, 22, 6), "lowerarm.r": (-14, 12, 0),
        "clavicle.l": (0, 16, -14), "upperarm.l": (-52, -16, -6), "lowerarm.l": (-14, -10, 0),
        "upperleg.l": (-44, 0, 0), "lowerleg.l": (48, 0, 0),
        "upperleg.r": (30, 0, 0), "lowerleg.r": (24, 0, 0),
        "cloak": (84, -12, 0), "cloak_mid": (62, -10, 0), "cloak_lower": (44, -8, 0),
    }, hips_delta=(0.0, -0.26, 0.30))

    # 4. Q — Leaping Strike: Deep crouch -> soaring airborne apex (+1.08m) -> crashing seismic slam!
    leap_coil = apply_pose_spec(doc, idle, {
        "hips": (28, 0, 0), "spine": (22, 0, 0), "chest": (16, 0, 0),
        "neck": (-20, 0, 0), "head": (-16, 0, 0),
        "clavicle.r": (0, 0, -14), "upperarm.r": (-62, -18, -16), "lowerarm.r": (-44, 0, 0),
        "clavicle.l": (0, 0, 14), "upperarm.l": (-62, 18, 16), "lowerarm.l": (-44, 0, 0),
        "upperleg.l": (-48, 0, 0), "lowerleg.l": (56, 0, 0),
        "upperleg.r": (-44, 0, 0), "lowerleg.r": (52, 0, 0),
        "cloak": (40, 0, 0), "cloak_mid": (30, 0, 0), "cloak_lower": (22, 0, 0),
    }, hips_delta=(0.0, -0.32, -0.14))

    leap_apex = apply_pose_spec(doc, idle, {
        "hips": (-14, -14, 0), "spine": (-20, -10, 0), "chest": (-16, -8, 0),
        "neck": (18, 10, 0), "head": (14, 8, 0),
        "clavicle.r": (0, 0, -28), "upperarm.r": (-130, -8, -10), "lowerarm.r": (-20, 0, 0),
        "clavicle.l": (0, 0, 28), "upperarm.l": (-126, 8, 10), "lowerarm.l": (-20, 0, 0),
        "upperleg.l": (-56, 0, 0), "lowerleg.l": (78, 0, 0), "foot.l": (25, 0, 0),
        "upperleg.r": (24, 0, 0), "lowerleg.r": (56, 0, 0), "foot.r": (25, 0, 0),
        "cloak": (92, 0, 0), "cloak_mid": (70, 0, 0), "cloak_lower": (54, 0, 0),
    }, hips_delta=(0.0, 1.05, 0.14))

    leap_slam = apply_pose_spec(doc, idle, {
        "hips": (36, 18, 0), "spine": (30, 12, 0), "chest": (24, 10, 0),
        "neck": (-24, -12, 0), "head": (-18, -10, 0),
        "clavicle.r": (0, 18, 16), "upperarm.r": (-48, 18, 8), "lowerarm.r": (-14, 0, 0),
        "clavicle.l": (0, 14, -16), "upperarm.l": (-48, -14, -8), "lowerarm.l": (-14, 0, 0),
        "upperleg.l": (-52, 0, 0), "lowerleg.l": (58, 0, 0),
        "upperleg.r": (22, 0, 0), "lowerleg.r": (52, 0, 0),
        "cloak": (88, 0, 0), "cloak_mid": (66, 0, 0), "cloak_lower": (48, 0, 0),
    }, hips_delta=(0.0, -0.34, 0.34))

    # 5. E — Sovereign Slam / Guard Break: High coiled raise -> colossal two-handed earth-shatter slam!
    gb_charge = apply_pose_spec(doc, idle, {
        "hips": (14, -26, 0), "spine": (-18, -18, 0), "chest": (-16, -14, 0),
        "neck": (12, 22, 0), "head": (8, 18, 0),
        "clavicle.r": (0, -10, -28), "upperarm.r": (-152, -12, -12), "lowerarm.r": (-34, 0, 0),
        "clavicle.l": (0, -8, 28), "upperarm.l": (-148, 12, 12), "lowerarm.l": (-34, 0, 0),
        "upperleg.l": (-32, 0, 0), "lowerleg.l": (36, 0, 0),
        "upperleg.r": (20, 0, 0), "lowerleg.r": (22, 0, 0),
        "cloak": (48, 12, 0), "cloak_mid": (36, 10, 0), "cloak_lower": (24, 8, 0),
    }, hips_delta=(0.0, -0.18, -0.16))

    gb_slam = apply_pose_spec(doc, idle, {
        "hips": (34, 20, 0), "spine": (32, 14, 0), "chest": (28, 12, 0),
        "neck": (-22, -16, 0), "head": (-16, -12, 0),
        "clavicle.r": (0, 20, 18), "upperarm.r": (-44, 16, 6), "lowerarm.r": (-10, 0, 0),
        "clavicle.l": (0, 18, -18), "upperarm.l": (-44, -14, -6), "lowerarm.l": (-10, 0, 0),
        "upperleg.l": (-48, 0, 0), "lowerleg.l": (52, 0, 0),
        "upperleg.r": (30, 0, 0), "lowerleg.r": (26, 0, 0),
        "cloak": (96, -10, 0), "cloak_mid": (72, -10, 0), "cloak_lower": (56, -8, 0),
    }, hips_delta=(0.0, -0.30, 0.42))

    # 6. R — Whirling Blade: Extended horizontal blade stance spinning a blazing 720-degree cyclone!
    # One continuous pose function (no pose switches): the body coils back (-42 deg), whips into a
    # steady two-turn spin, overshoots a few degrees past the second turn and settles, while the
    # spin stance (arms out, low crouch) swells in and out on a smooth envelope.
    whirl_spin = ScalarSpline([
        (0.0, 0.0, "rest"), (0.11, -42.0, "auto"), (0.24, 70.0, "auto"),
        (0.76, 650.0, "auto"), (0.88, 729.0, "auto"), (1.0, 720.0, "rest"),
    ])

    def eval_whirlwind(u: float) -> dict[tuple[str, str], np.ndarray]:
        a = smootherstep(0.0, 0.22, u) * (1.0 - smootherstep(0.78, 1.0, u))      # spin stance weight
        coil = smootherstep(0.0, 0.11, u) * (1.0 - smootherstep(0.11, 0.27, u))  # sword arm trails in the wind-up
        spin = whirl_spin(u)
        turn = math.radians(spin)
        bob = a * (-0.18 + 0.06 * math.sin(turn * 2.0))
        tilt = a * 10.0 * math.sin(turn * 2.0)
        return apply_pose_spec(doc, idle, {
            "hips": (18 * a, spin, tilt), "spine": (12 * a, 18 * a - 14 * coil, 0), "chest": (8 * a, 14 * a - 10 * coil, 0),
            "neck": (-8 * a, -14 * a + 12 * coil, 0), "head": (-6 * a, -12 * a + 10 * coil, 0),
            "clavicle.r": (0, 16 * a - 20 * coil, -14 * a), "upperarm.r": (-84 * a, 34 * a - 62 * coil, -26 * a),
            "lowerarm.r": (-12 * a - 22 * coil, 16 * a - 20 * coil, 0),
            "clavicle.l": (0, 12 * a, 12 * a), "upperarm.l": (-76 * a, -34 * a - 18 * coil, 24 * a),
            "lowerarm.l": (-18 * a - 20 * coil, -14 * a, 0),
            "upperleg.l": (-30 * a, 0, -10 * a), "lowerleg.l": (36 * a, 0, 0),
            "upperleg.r": (-26 * a, 0, 10 * a), "lowerleg.r": (32 * a, 0, 0),
            "cloak": (88 * a, -24 * a, 0), "cloak_mid": (66 * a, -24 * a, 0), "cloak_lower": (52 * a, -22 * a, 0),
        }, hips_delta=(0.0, bob, 0.0))

    # 7. Dodge: Low athletic combat roll/dash with sword trailed behind
    dodge_mid = apply_pose_spec(doc, idle, {
        "hips": (32, -16, 0), "spine": (24, 0, 0), "chest": (18, 10, 0),
        "neck": (-22, 6, 0), "head": (-18, 4, 0),
        "clavicle.r": (0, -14, 8), "upperarm.r": (32, -24, -18), "lowerarm.r": (-26, 0, 0),
        "clavicle.l": (0, 16, -8), "upperarm.l": (-54, 20, 14), "lowerarm.l": (-46, 0, 0),
        "upperleg.l": (-46, 0, 0), "lowerleg.l": (58, 0, 0),
        "upperleg.r": (38, 0, 0), "lowerleg.r": (44, 0, 0),
        "cloak": (82, 0, 0), "cloak_mid": (60, 0, 0), "cloak_lower": (44, 0, 0),
    }, hips_delta=(0.0, -0.26, 0.16))

    # (name, seconds, keys, (tStrike, tFollow) | None). The strike key time IS the runtime marker;
    # tFollow is the follow-through extreme (the sim's active window plays strike -> extreme).
    dodge_drift = blend_poses(dodge_mid, idle, 0.16)  # moving hold: the roll keeps unfolding
    clips_kf = [
        ("Base_Knight_Light1", 0.72, strike_keys(idle, l1_wind, l1_snap, 0.22, 0.40, 0.50, 0.66, contact=0.55), (0.40, 0.50)),
        ("Base_Knight_Light2", 0.72, strike_keys(idle, l2_wind, l2_snap, 0.22, 0.40, 0.50, 0.66, contact=0.55), (0.40, 0.50)),
        ("Base_Knight_HeavyCleave", 1.10, strike_keys(idle, hc_wind, hc_hit, 0.26, 0.42, 0.48, 0.64, contact=0.74, relax=0.18), (0.42, 0.48)),
        ("Base_Knight_LeapStrike", 1.05, strike_keys(idle, leap_apex, leap_slam, 0.32, 0.46, 0.52, 0.68, contact=0.74, relax=0.18,
                                                     lead_in=[(0.13, leap_coil, "auto")]), (0.46, 0.52)),
        ("Base_Knight_GuardBreak", 0.92, strike_keys(idle, gb_charge, gb_slam, 0.26, 0.42, 0.48, 0.64, contact=0.74, relax=0.18), (0.42, 0.48)),
        ("Base_Knight_Dodge", 0.62, [(0.0, idle, "rest"), (0.30, dodge_mid, "auto"), (0.62, dodge_drift, "auto"), (1.0, idle, "rest")], None),
    ]
    for cname, dur, kfs, marks in clips_kf:
        t, tr = build_spline_clip(doc, dur, kfs)
        doc.append_clip(cname, t, tr)
        if marks:
            register_markers(cname, marks[0], marks[1])

    tw, w_tracks = build_pose_fn_clip(doc, 1.25, eval_whirlwind)
    doc.append_clip("Base_Knight_Whirlwind", tw, w_tracks)
    register_markers("Base_Knight_Whirlwind", 0.15, 0.80)  # blade first sweeps the front -> last pass

    hp = doc.fk_world_pos(leap_apex, "hips")
    rh_w = doc.fk_world_pos(hc_wind, "hand.r")
    rh_h = doc.fk_world_pos(hc_hit, "hand.r")
    doc.save()
    print(f"[OK] Rebuilt {os.path.basename(path)}: {len(doc.json['skins'][0]['joints'])} joints, +7 Base_Knight_* clips (apex hips.y={hp[1]:.2f}m, windup hand.r={rh_w.round(2)}, slam hand.r={rh_h.round(2)})")


# -----------------------------------------------------------------------------
# 2. ARCHER / RANGER — 6 Full-Body Archery & Acrobatics Animations
# -----------------------------------------------------------------------------

def upgrade_ranger(path: str) -> None:
    doc = GlbRigDoc(path)
    doc.upgrade_to_29_joint_league_rig()

    idle = doc.sample_clip_pose("Idle", 0.0)
    aim = doc.sample_clip_pose("2H_Ranged_Aiming", 0.5)
    draw = doc.sample_clip_pose("2H_Ranged_Shoot", 0.34)
    loose = doc.sample_clip_pose("2H_Ranged_Shoot", 0.72)
    dodge = doc.sample_clip_pose("Dodge_Forward", 0.5)

    # 1. Shot 1: Crisp sideways archery stance — left bow arm extended straight, right elbow high pulling to jaw!
    s1_draw = apply_pose_spec(doc, draw, {
        "hips": (4, -44, 0), "spine": (-4, -14, 0), "chest": (-4, -10, 0),
        "neck": (2, 34, 0), "head": (0, 32, 0),
        "clavicle.l": (0, 16, 4), "upperarm.l": (-18, 22, 6), "lowerarm.l": (6, 0, 0),
        "clavicle.r": (0, -24, -14), "upperarm.r": (-14, -34, -16), "lowerarm.r": (-26, -18, 0),
        "upperleg.l": (-20, 14, 0), "lowerleg.l": (22, 0, 0),
        "upperleg.r": (14, -14, 0), "lowerleg.r": (14, 0, 0),
        "cloak": (24, 16, 0), "cloak_mid": (18, 12, 0), "cloak_lower": (12, 8, 0),
    }, hips_delta=(0.0, -0.08, -0.06))

    s1_loose = apply_pose_spec(doc, loose, {
        "hips": (2, -32, 0), "spine": (-8, -8, 0), "chest": (-6, -6, 0),
        "neck": (4, 24, 0), "head": (2, 22, 0),
        "clavicle.l": (0, 12, 8), "upperarm.l": (-22, 16, 4),
        "clavicle.r": (0, -34, -18), "upperarm.r": (14, -44, -22), "lowerarm.r": (-12, -16, 0),
        "upperleg.l": (-18, 10, 0), "lowerleg.l": (20, 0, 0),
        "upperleg.r": (16, -10, 0), "lowerleg.r": (16, 0, 0),
        "cloak": (48, 22, 0), "cloak_mid": (34, 16, 0), "cloak_lower": (24, 12, 0),
    }, hips_delta=(0.0, -0.05, -0.14))

    # 2. Shot 2: Agile low-stance quick snap-shot
    s2_draw = apply_pose_spec(doc, draw, {
        "hips": (14, -38, 0), "spine": (-4, -16, -6), "chest": (-4, -12, -4),
        "neck": (0, 32, 4), "head": (0, 30, 4),
        "clavicle.l": (0, 14, 6), "upperarm.l": (-16, 18, 8),
        "clavicle.r": (0, -22, -12), "upperarm.r": (-12, -30, -14), "lowerarm.r": (-24, -16, 0),
        "upperleg.l": (-30, 12, 0), "lowerleg.l": (34, 0, 0),
        "upperleg.r": (18, -12, 0), "lowerleg.r": (20, 0, 0),
        "cloak": (30, 14, 0), "cloak_mid": (22, 10, 0), "cloak_lower": (16, 8, 0),
    }, hips_delta=(0.0, -0.16, -0.06))

    s2_loose = apply_pose_spec(doc, loose, {
        "hips": (8, -24, 0), "spine": (-10, -8, 4), "chest": (-8, -6, 2),
        "neck": (4, 20, -2), "head": (2, 18, -2),
        "clavicle.r": (0, -36, -16), "upperarm.r": (18, -46, -20),
        "upperleg.l": (-24, 8, 0), "lowerleg.l": (26, 0, 0),
        "upperleg.r": (20, -8, 0), "lowerleg.r": (20, 0, 0),
        "cloak": (54, 18, 0), "cloak_mid": (38, 14, 0), "cloak_lower": (26, 10, 0),
    }, hips_delta=(0.0, -0.10, -0.16))

    # 3. Power Shot (RMB / Bow 4-5 / Scatter): Deep hunter lunge + heavy overdraw + crisp recoil!
    ps_draw = apply_pose_spec(doc, draw, {
        "hips": (8, -54, 0), "spine": (-14, -18, 0), "chest": (-12, -14, 0),
        "neck": (8, 42, 0), "head": (6, 40, 0),
        "clavicle.l": (0, 20, 6), "upperarm.l": (-22, 26, 4),
        "clavicle.r": (0, -32, -18), "upperarm.r": (-18, -46, -20), "lowerarm.r": (-32, -20, 0),
        "upperleg.l": (-38, 18, 0), "lowerleg.l": (42, 0, 0),
        "upperleg.r": (24, -18, 0), "lowerleg.r": (20, 0, 0),
        "cloak": (36, 22, 0), "cloak_mid": (26, 16, 0), "cloak_lower": (18, 12, 0),
    }, hips_delta=(0.0, -0.18, -0.14))

    ps_loose = apply_pose_spec(doc, loose, {
        "hips": (-6, -28, 0), "spine": (-18, -8, 0), "chest": (-14, -6, 0),
        "neck": (12, 22, 0), "head": (10, 20, 0),
        "clavicle.l": (0, 12, 12), "upperarm.l": (-28, 16, 6),
        "clavicle.r": (0, -40, -24), "upperarm.r": (24, -52, -26),
        "upperleg.l": (-24, 10, 0), "lowerleg.l": (26, 0, 0),
        "upperleg.r": (24, -10, 0), "lowerleg.r": (24, 0, 0),
        "cloak": (68, 28, 0), "cloak_mid": (50, 22, 0), "cloak_lower": (36, 16, 0),
    }, hips_delta=(0.0, -0.10, -0.28))

    # 4. Q — Piercing Arrow: Iconic low sniper crouch kneel + hyper-tension lock + railgun kickback!
    pq_draw = apply_pose_spec(doc, draw, {
        "hips": (18, -56, 0), "spine": (-12, -18, 0), "chest": (-10, -14, 0),
        "neck": (4, 44, 0), "head": (2, 42, 0),
        "clavicle.l": (0, 22, 6), "upperarm.l": (-20, 28, 4),
        "clavicle.r": (0, -34, -18), "upperarm.r": (-16, -48, -22), "lowerarm.r": (-34, -20, 0),
        "upperleg.l": (-56, 16, 0), "lowerleg.l": (64, 0, 0),
        "upperleg.r": (12, -16, 0), "lowerleg.r": (68, 0, 0),
        "cloak": (48, 22, 0), "cloak_mid": (34, 18, 0), "cloak_lower": (24, 14, 0),
    }, hips_delta=(0.0, -0.32, -0.16))

    pq_kick = apply_pose_spec(doc, loose, {
        "hips": (-8, -32, 0), "spine": (-22, -10, 0), "chest": (-18, -8, 0),
        "neck": (14, 24, 0), "head": (12, 22, 0),
        "clavicle.l": (0, 14, 16), "upperarm.l": (-34, 18, 8),
        "clavicle.r": (0, -44, -26), "upperarm.r": (28, -56, -28),
        "upperleg.l": (-38, 12, 0), "lowerleg.l": (44, 0, 0),
        "upperleg.r": (20, -12, 0), "lowerleg.r": (48, 0, 0),
        "cloak": (82, 30, 0), "cloak_mid": (62, 24, 0), "cloak_lower": (46, 18, 0),
    }, hips_delta=(0.0, -0.22, -0.38))

    # 5. E — Wind Leap: Spring crouch -> soaring acrobatic aerial hunter's vault (+0.95m) -> agile land!
    wl_coil = apply_pose_spec(doc, dodge, {
        "hips": (28, 0, 0), "spine": (22, 0, 0), "chest": (16, 0, 0),
        "neck": (-20, 0, 0), "head": (-14, 0, 0),
        "upperleg.l": (-50, 0, 0), "lowerleg.l": (58, 0, 0),
        "upperleg.r": (-46, 0, 0), "lowerleg.r": (54, 0, 0),
        "cloak": (38, 0, 0), "cloak_mid": (26, 0, 0), "cloak_lower": (18, 0, 0),
    }, hips_delta=(0.0, -0.28, 0.0))

    wl_apex = apply_pose_spec(doc, aim, {
        "hips": (-26, -28, 10), "spine": (14, -10, 0), "chest": (12, -8, 0),
        "neck": (14, 24, 0), "head": (12, 20, 0),
        "clavicle.l": (0, 14, 8), "upperarm.l": (16, 16, 6),
        "clavicle.r": (0, -24, -14), "upperarm.r": (-10, -32, -16),
        "upperleg.l": (-64, 0, -10), "lowerleg.l": (84, 0, 0), "foot.l": (28, 0, 0),
        "upperleg.r": (26, 0, 10), "lowerleg.r": (68, 0, 0), "foot.r": (28, 0, 0),
        "cloak": (94, 0, 0), "cloak_mid": (74, 0, 0), "cloak_lower": (58, 0, 0),
    }, hips_delta=(0.0, 0.92, -0.24))

    wl_land = apply_pose_spec(doc, aim, {
        "hips": (24, -16, 0), "spine": (16, -6, 0), "chest": (10, -4, 0),
        "neck": (-14, 14, 0), "head": (-10, 12, 0),
        "upperleg.l": (-42, 0, 0), "lowerleg.l": (48, 0, 0),
        "upperleg.r": (-34, 0, 0), "lowerleg.r": (40, 0, 0),
        "cloak": (58, 0, 0), "cloak_mid": (42, 0, 0), "cloak_lower": (30, 0, 0),
    }, hips_delta=(0.0, -0.22, 0.0))

    # 6. R — Nature Barrage: Heroic skyward 3-shot fanning volley sweeping left -> center -> right!
    # One continuous pose function: the volley stance swells in / out on a smooth envelope while
    # three draw -> loose -> re-draw pulses (C2, periodic) fan across a smooth left-to-right sweep.
    BARRAGE_T0, BARRAGE_SPAN = 0.14, 0.68  # the three shots live in u = [0.14, 0.82]

    def eval_barrage(u: float) -> dict[tuple[str, str], np.ndarray]:
        a = smootherstep(0.0, 0.18, u) * (1.0 - smootherstep(0.80, 1.0, u))
        k = max(0.0, min(1.0, (u - BARRAGE_T0) / BARRAGE_SPAN))
        pulse = (k * 3.0) % 1.0
        shot = smootherstep(0.34, 0.60, pulse) * (1.0 - smootherstep(0.68, 1.0, pulse))
        sweep = -32.0 + 64.0 * smootherstep(0.0, 1.0, k)
        base = blend_poses(draw, loose, shot)
        volley = apply_pose_spec(doc, base, {
            "hips": (-8 + 6 * shot, -38 + sweep, 0),
            "spine": (-26 + 8 * shot, -10 + sweep * 0.25, 0),
            "chest": (-18 + 6 * shot, -8, 0),
            "neck": (14, 30, 0), "head": (10, 26, 0),
            "clavicle.l": (0, 16, 12), "upperarm.l": (-34, 18, 6),
            "clavicle.r": (0, -24 - 16 * shot, -16 - 8 * shot),
            "upperarm.r": (-22 + 34 * shot, -36 - 14 * shot, -18),
            "lowerarm.r": (-28 + 16 * shot, -16, 0),
            "upperleg.l": (-28, 12, 0), "lowerleg.l": (32, 0, 0),
            "upperleg.r": (18, -12, 0), "lowerleg.r": (18, 0, 0),
            "cloak": (44 + 34 * shot, 18, 0), "cloak_mid": (32 + 24 * shot, 14, 0), "cloak_lower": (22 + 18 * shot, 10, 0),
        }, hips_delta=(0.0, -0.14 + 0.05 * shot, -0.08 * shot))
        return blend_poses(idle, volley, a)

    # Moving holds instead of frozen ones: the aim after the piercing shot sinks slowly back
    # toward the draw stance while the arrow is in flight; the leap landing keeps absorbing.
    pq_watch = blend_poses(pq_kick, pq_draw, 0.42)
    # (name, seconds, keys, (tStrike, tFollow) | None). Bow release = contact at ~40% of the
    # draw -> loose arc: the string hand is fastest as the arrow leaves, then recoils and settles.
    clips_kf = [
        ("Base_Ranger_Shot1", 0.62, strike_keys(idle, s1_draw, s1_loose, 0.24, 0.39, 0.47, 0.66, contact=0.40, relax=0.25, t_overdraw=0.31), (0.39, 0.47)),
        ("Base_Ranger_Shot2", 0.60, strike_keys(idle, s2_draw, s2_loose, 0.24, 0.39, 0.47, 0.66, contact=0.40, relax=0.25, t_overdraw=0.31), (0.39, 0.47)),
        ("Base_Ranger_PowerShot", 0.90, strike_keys(idle, ps_draw, ps_loose, 0.26, 0.44, 0.52, 0.70, contact=0.40, relax=0.25, t_overdraw=0.36, overdraw=0.10), (0.44, 0.52)),
        ("Base_Ranger_PiercingShot", 1.05, strike_keys(idle, pq_draw, pq_kick, 0.20, 0.36, 0.42, 0.72, contact=0.40, t_overdraw=0.30, overdraw=0.10,
                                                       settle_pose=pq_watch), (0.36, 0.72)),
        ("Base_Ranger_WindLeap", 0.85, [(0.0, idle, "rest"), (0.20, wl_coil, "auto"), (0.50, wl_apex, "auto"), (0.76, wl_land, "auto"),
                                        (0.86, blend_poses(wl_land, idle, 0.30), "auto"), (1.0, idle, "rest")], None),
    ]
    for cname, dur, kfs, marks in clips_kf:
        t, tr = build_spline_clip(doc, dur, kfs)
        doc.append_clip(cname, t, tr)
        if marks:
            register_markers(cname, marks[0], marks[1])

    tb, b_tracks = build_pose_fn_clip(doc, 1.20, eval_barrage)
    doc.append_clip("Base_Ranger_NatureBarrage", tb, b_tracks)
    # First arrow leaves mid-way through the first pulse's release, the last one in the third pulse.
    register_markers(
        "Base_Ranger_NatureBarrage",
        BARRAGE_T0 + BARRAGE_SPAN * (0.48 / 3.0),
        BARRAGE_T0 + BARRAGE_SPAN * (2.60 / 3.0),
    )

    doc.save()
    print(f"[OK] Rebuilt {os.path.basename(path)}: {len(doc.json['skins'][0]['joints'])} joints, +6 Base_Ranger_* clips")


# -----------------------------------------------------------------------------
# 3. MAGE / WIZARD — 6 Full-Body Arcane Casting & Levitation Animations
# -----------------------------------------------------------------------------

def upgrade_mage(path: str) -> None:
    doc = GlbRigDoc(path)
    doc.upgrade_to_29_joint_league_rig()

    idle = doc.sample_clip_pose("Idle", 0.0)

    # 1. Cast 1: Crisp sweeping right-hand staff bolt flourish + left arcane hand accent
    c1_wind = apply_pose_spec(doc, idle, {
        "hips": (6, -34, 0), "spine": (-8, -20, 0), "chest": (-6, -16, 0),
        "neck": (4, 28, 0), "head": (2, 24, 0),
        "clavicle.r": (0, -18, -14), "upperarm.r": (-66, -28, -20), "lowerarm.r": (-32, -12, 0),
        "clavicle.l": (0, 14, 8), "upperarm.l": (-54, 28, 16), "lowerarm.l": (-46, 20, 0),
        "upperleg.l": (-18, 0, 0), "lowerleg.l": (20, 0, 0),
        "cloak": (30, 14, 0), "cloak_mid": (22, 10, 0), "cloak_lower": (16, 8, 0),
    }, hips_delta=(0.0, -0.05, -0.08))

    c1_fire = apply_pose_spec(doc, idle, {
        "hips": (14, 34, 0), "spine": (14, 22, 0), "chest": (12, 18, 0),
        "neck": (-8, -28, 0), "head": (-6, -24, 0),
        "clavicle.r": (0, 26, 8), "upperarm.r": (-96, 18, 8), "lowerarm.r": (-10, 10, 0),
        "clavicle.l": (0, -16, -10), "upperarm.l": (-34, -24, -18), "lowerarm.l": (-30, -14, 0),
        "upperleg.l": (-26, 0, 0), "lowerleg.l": (28, 0, 0),
        "upperleg.r": (18, 0, 0), "lowerleg.r": (16, 0, 0),
        "cloak": (62, -22, 0), "cloak_mid": (44, -18, 0), "cloak_lower": (30, -14, 0),
    }, hips_delta=(0.0, 0.02, 0.18))

    # 2. Cast 2: Off-hand left-arm arcane palm thrust while staff sweeps wide
    c2_wind = apply_pose_spec(doc, idle, {
        "hips": (6, 32, 0), "spine": (-6, 18, 0), "chest": (-6, 14, 0),
        "neck": (4, -26, 0), "head": (2, -22, 0),
        "clavicle.l": (0, 18, 14), "upperarm.l": (-56, 30, 18), "lowerarm.l": (-48, 16, 0),
        "clavicle.r": (0, -16, -12), "upperarm.r": (-34, -30, -24), "lowerarm.r": (-22, -10, 0),
        "cloak": (32, -16, 0), "cloak_mid": (24, -12, 0), "cloak_lower": (16, -8, 0),
    }, hips_delta=(0.0, -0.05, -0.06))

    c2_fire = apply_pose_spec(doc, idle, {
        "hips": (12, -30, 0), "spine": (12, -20, 0), "chest": (10, -16, 0),
        "neck": (-6, 26, 0), "head": (-4, 22, 0),
        "clavicle.l": (0, -24, -8), "upperarm.l": (-96, -18, -6), "lowerarm.l": (-8, -8, 0),
        "clavicle.r": (0, -22, -16), "upperarm.r": (14, -34, -26), "lowerarm.r": (-22, -12, 0),
        "upperleg.r": (-24, 0, 0), "lowerleg.r": (26, 0, 0),
        "cloak": (60, 20, 0), "cloak_mid": (42, 16, 0), "cloak_lower": (28, 12, 0),
    }, hips_delta=(0.0, 0.02, 0.16))

    # 3. Arcane Lance (RMB / Heavy / z_staff_6): Two-handed coil gather -> piercing forward lance thrust!
    al_gather = apply_pose_spec(doc, idle, {
        "hips": (-8, -32, 0), "spine": (-14, -20, 0), "chest": (-12, -14, 0),
        "neck": (8, 26, 0), "head": (6, 22, 0),
        "clavicle.r": (0, -18, -14), "upperarm.r": (-52, 22, -14), "lowerarm.r": (-62, 20, 0),
        "clavicle.l": (0, 18, 14), "upperarm.l": (-52, -22, 14), "lowerarm.l": (-62, -20, 0),
        "upperleg.l": (-22, 0, 0), "lowerleg.l": (26, 0, 0),
        "cloak": (42, 14, 0), "cloak_mid": (30, 10, 0), "cloak_lower": (20, 8, 0),
    }, hips_delta=(0.0, -0.08, -0.16))

    al_thrust = apply_pose_spec(doc, idle, {
        "hips": (20, 28, 0), "spine": (22, 20, 0), "chest": (18, 14, 0),
        "neck": (-14, -22, 0), "head": (-10, -18, 0),
        "clavicle.r": (0, 28, 8), "upperarm.r": (-98, 14, 4), "lowerarm.r": (-4, 8, 0),
        "clavicle.l": (0, -24, -8), "upperarm.l": (-96, -14, -4), "lowerarm.l": (-4, -8, 0),
        "upperleg.l": (-36, 0, 0), "lowerleg.l": (40, 0, 0),
        "upperleg.r": (26, 0, 0), "lowerleg.r": (20, 0, 0),
        "cloak": (82, -18, 0), "cloak_mid": (60, -14, 0), "cloak_lower": (44, -10, 0),
    }, hips_delta=(0.0, 0.12, 0.34))

    # 4. Q — Starfall: Ethereal levitation rise (+0.46m) calling meteors from heaven -> downward staff slam!
    sf_summon = apply_pose_spec(doc, idle, {
        "hips": (-12, 0, 0), "spine": (-16, 0, 0), "chest": (-14, 0, 0),
        "neck": (-16, 0, 0), "head": (-14, 0, 0),
        "clavicle.r": (0, 0, -26), "upperarm.r": (-128, -10, -14), "lowerarm.r": (-14, 0, 0),
        "clavicle.l": (0, 0, 26), "upperarm.l": (-122, 12, 18), "lowerarm.l": (-18, 0, 0),
        "upperleg.l": (-18, 0, -6), "lowerleg.l": (36, 0, 0), "foot.l": (30, 0, 0),
        "upperleg.r": (14, 0, 6), "lowerleg.r": (42, 0, 0), "foot.r": (30, 0, 0),
        "cloak": (74, 0, 0), "cloak_mid": (54, 0, 0), "cloak_lower": (40, 0, 0),
    }, hips_delta=(0.0, 0.46, -0.08))

    sf_crash = apply_pose_spec(doc, idle, {
        "hips": (28, 18, 0), "spine": (28, 14, 0), "chest": (24, 10, 0),
        "neck": (-20, -12, 0), "head": (-16, -10, 0),
        "clavicle.r": (0, 22, 16), "upperarm.r": (-52, 18, 8), "lowerarm.r": (-12, 0, 0),
        "clavicle.l": (0, -18, -14), "upperarm.l": (-60, -18, -10), "lowerarm.l": (-16, 0, 0),
        "upperleg.l": (-34, 0, 0), "lowerleg.l": (38, 0, 0),
        "upperleg.r": (20, 0, 0), "lowerleg.r": (24, 0, 0),
        "cloak": (92, -10, 0), "cloak_mid": (68, -8, 0), "cloak_lower": (52, -6, 0),
    }, hips_delta=(0.0, -0.14, 0.26))

    # 5. E — Astral Step: Weightless hovering 360-degree phase twirl with billowing robes!
    # Every parameter is C2 and starts / ends at rest (sin^2 rise, smootherstep spin) so the clip
    # lifts off and lands without a velocity pop.
    def eval_astral_step(u: float) -> dict[tuple[str, str], np.ndarray]:
        arc = math.sin(u * math.pi) ** 2
        spin = 360.0 * smootherstep(0.04, 0.90, u)
        open_arms = smootherstep(0.40, 0.80, u)
        return apply_pose_spec(doc, idle, {
            "hips": (-12 * arc, spin, 10 * arc * math.sin(u * math.pi * 2.0)),
            "spine": (-10 * arc, 0, 0), "chest": (-8 * arc, 0, 0),
            "clavicle.r": (0, 0, -20 * arc),
            "upperarm.r": (-76 * arc, -24 + 68 * open_arms, -48 * open_arms),
            "clavicle.l": (0, 0, 20 * arc),
            "upperarm.l": (-76 * arc, 24 - 68 * open_arms, 48 * open_arms),
            "upperleg.l": (-22 * arc, 0, 0), "lowerleg.l": (48 * arc, 0, 0), "foot.l": (30 * arc, 0, 0),
            "upperleg.r": (16 * arc, 0, 0), "lowerleg.r": (52 * arc, 0, 0), "foot.r": (30 * arc, 0, 0),
            "cloak": (92 * arc, -28 * arc, 0), "cloak_mid": (70 * arc, -28 * arc, 0), "cloak_lower": (54 * arc, -26 * arc, 0),
        }, hips_delta=(0.0, 0.46 * arc, 0.0))

    # 6. R — Sanctuary Nova: Majestic high levitation gather (+0.58m) -> explosive wide-arm radiant burst!
    sn_gather = apply_pose_spec(doc, idle, {
        "hips": (14, 0, 0), "spine": (18, 0, 0), "chest": (16, 0, 0),
        "neck": (14, 0, 0), "head": (12, 0, 0),
        "clavicle.r": (0, 24, 8), "upperarm.r": (-64, 38, 18), "lowerarm.r": (-72, 26, 0),
        "clavicle.l": (0, -24, -8), "upperarm.l": (-64, -38, -18), "lowerarm.l": (-72, -26, 0),
        "upperleg.l": (-34, 0, 0), "lowerleg.l": (56, 0, 0), "foot.l": (30, 0, 0),
        "upperleg.r": (-28, 0, 0), "lowerleg.r": (52, 0, 0), "foot.r": (30, 0, 0),
        "cloak": (48, 0, 0), "cloak_mid": (34, 0, 0), "cloak_lower": (24, 0, 0),
    }, hips_delta=(0.0, 0.50, 0.0))

    sn_burst = apply_pose_spec(doc, idle, {
        "hips": (-22, 0, 0), "spine": (-26, 0, 0), "chest": (-24, 0, 0),
        "neck": (-20, 0, 0), "head": (-16, 0, 0),
        "clavicle.r": (0, -28, -28), "upperarm.r": (-96, -54, -56), "lowerarm.r": (-8, -12, 0),
        "clavicle.l": (0, 28, 28), "upperarm.l": (-96, 54, 56), "lowerarm.l": (-8, 12, 0),
        "upperleg.l": (12, 0, -14), "lowerleg.l": (26, 0, 0), "foot.l": (32, 0, 0),
        "upperleg.r": (16, 0, 14), "lowerleg.r": (30, 0, 0), "foot.r": (32, 0, 0),
        "cloak": (98, 0, 0), "cloak_mid": (78, 0, 0), "cloak_lower": (62, 0, 0),
    }, hips_delta=(0.0, 0.58, 0.0))

    # (name, seconds, keys, (tStrike, tFollow) | None). Casts release at ~70% of the thrust arc;
    # the lance keeps the staff levelled in a slowly easing hold while the sim's beam is active.
    al_beam = blend_poses(al_thrust, idle, 0.14)
    clips_kf = [
        ("Base_Mage_Cast1", 0.64, strike_keys(idle, c1_wind, c1_fire, 0.22, 0.40, 0.47, 0.64, contact=0.70), (0.40, 0.47)),
        ("Base_Mage_Cast2", 0.64, strike_keys(idle, c2_wind, c2_fire, 0.22, 0.40, 0.47, 0.64, contact=0.70), (0.40, 0.47)),
        ("Base_Mage_ArcaneLance", 0.90, strike_keys(idle, al_gather, al_thrust, 0.20, 0.34, 0.40, 0.70, contact=0.72, settle_pose=al_beam), (0.34, 0.70)),
        ("Base_Mage_Starfall", 1.15, strike_keys(idle, sf_summon, sf_crash, 0.28, 0.43, 0.49, 0.66, contact=0.74, relax=0.18), (0.43, 0.49)),
        ("Base_Mage_SanctuaryNova", 1.30, strike_keys(idle, sn_gather, sn_burst, 0.28, 0.41, 0.49, 0.68, contact=0.60, relax=0.20), (0.41, 0.49)),
    ]
    for cname, dur, kfs, marks in clips_kf:
        t, tr = build_spline_clip(doc, dur, kfs)
        doc.append_clip(cname, t, tr)
        if marks:
            register_markers(cname, marks[0], marks[1])

    ta, a_tracks = build_pose_fn_clip(doc, 0.82, eval_astral_step)
    doc.append_clip("Base_Mage_AstralStep", ta, a_tracks)

    sf_hr = doc.fk_world_pos(sf_summon, "hand.r")
    sn_hl = doc.fk_world_pos(sn_burst, "hand.l")
    sn_hr = doc.fk_world_pos(sn_burst, "hand.r")
    doc.save()
    print(f"[OK] Rebuilt {os.path.basename(path)}: {len(doc.json['skins'][0]['joints'])} joints, +6 Base_Mage_* clips (starfall hand.r={sf_hr.round(2)}, nova L={sn_hl.round(2)} R={sn_hr.round(2)})")


if __name__ == "__main__":
    upgrade_knight(os.path.join(ACTORS_DIR, "knight_heroic.glb"))
    upgrade_ranger(os.path.join(ACTORS_DIR, "ranger_heroic.glb"))
    upgrade_mage(os.path.join(ACTORS_DIR, "mage_heroic.glb"))
    write_markers_json()
