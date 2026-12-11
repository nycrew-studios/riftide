"""Minimal GLB reader/writer for skeletal animation work (numpy only, no Blender).

Used by merge_clips.py to read a rig's rest pose, sample its clips, and append new clips to a GLB without touching any
of its other bytes' meaning (meshes, skins, materials and the existing animations are kept as they are).
"""
from __future__ import annotations

import json
import struct
from pathlib import Path

import numpy as np

COMP = {5126: np.float32, 5123: np.uint16, 5121: np.uint8, 5125: np.uint32, 5122: np.int16, 5120: np.int8}
NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


# ---------------------------------------------------------------- quaternions (x, y, z, w), as glTF stores them
def qmul(a, b):
    ax, ay, az, aw = np.moveaxis(np.asarray(a, float), -1, 0)
    bx, by, bz, bw = np.moveaxis(np.asarray(b, float), -1, 0)
    return np.stack([
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ], -1)


def qinv(q):
    q = np.asarray(q, float)
    return q * np.array([-1, -1, -1, 1.0])


def qrot(q, v):
    q = np.asarray(q, float)
    v = np.asarray(v, float)
    u = q[..., :3]
    w = q[..., 3:4]
    t = 2.0 * np.cross(u, v)
    return v + w * t + np.cross(u, t)


def qnorm(q):
    q = np.asarray(q, float)
    return q / np.linalg.norm(q, axis=-1, keepdims=True)


def q_between(a, b):
    """Shortest-arc rotation taking direction a to direction b."""
    a = a / np.linalg.norm(a)
    b = b / np.linalg.norm(b)
    c = np.cross(a, b)
    d = float(np.dot(a, b))
    if d < -0.999999:
        axis = np.cross(a, [1.0, 0, 0])
        if np.linalg.norm(axis) < 1e-6:
            axis = np.cross(a, [0, 1.0, 0])
        axis /= np.linalg.norm(axis)
        return np.array([*axis, 0.0])
    return qnorm(np.array([c[0], c[1], c[2], 1.0 + d]))


def q_from_mat(m):
    m = np.asarray(m, float)
    t = np.trace(m)
    if t > 0:
        s = np.sqrt(t + 1.0) * 2
        return np.array([(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, 0.25 * s])
    i = int(np.argmax(np.diag(m)))
    j, k = (i + 1) % 3, (i + 2) % 3
    s = np.sqrt(1.0 + m[i, i] - m[j, j] - m[k, k]) * 2
    q = np.zeros(4)
    q[i] = 0.25 * s
    q[j] = (m[j, i] + m[i, j]) / s
    q[k] = (m[k, i] + m[i, k]) / s
    q[3] = (m[k, j] - m[j, k]) / s
    return q


def q_continuous(qs):
    """Flip signs so consecutive keys never take the long way round."""
    qs = np.array(qs, float)
    for i in range(1, len(qs)):
        if np.dot(qs[i], qs[i - 1]) < 0:
            qs[i] = -qs[i]
    return qs


# ---------------------------------------------------------------- GLB container
class Glb:
    def __init__(self, path: str | Path):
        self.path = Path(path)
        data = self.path.read_bytes()
        magic, _version, _length = struct.unpack("<III", data[:12])
        assert magic == 0x46546C67, f"{path}: not a GLB"
        off = 12
        self.json = None
        self.bin = b""
        while off < len(data):
            clen, ctype = struct.unpack("<II", data[off:off + 8])
            chunk = data[off + 8:off + 8 + clen]
            if ctype == 0x4E4F534A:
                self.json = json.loads(chunk.decode("utf-8"))
            elif ctype == 0x004E4942:
                self.bin = bytes(chunk)
            off += 8 + clen
        self.bin = bytearray(self.bin)

    # ---- reading
    def accessor(self, idx: int) -> np.ndarray:
        acc = self.json["accessors"][idx]
        bv = self.json["bufferViews"][acc["bufferView"]]
        dt = COMP[acc["componentType"]]
        n = NCOMP[acc["type"]]
        start = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        stride = bv.get("byteStride", 0)
        count = acc["count"]
        isz = np.dtype(dt).itemsize
        if stride and stride != n * isz:
            rows = [np.frombuffer(self.bin, dt, n, start + i * stride) for i in range(count)]
            arr = np.array(rows)
        else:
            arr = np.frombuffer(self.bin, dt, count * n, start).reshape(count, n)
        return arr.astype(float) if n > 1 else arr.astype(float).ravel()

    @property
    def nodes(self):
        return self.json["nodes"]

    def node_index(self) -> dict[str, int]:
        return {n.get("name", f"node{i}"): i for i, n in enumerate(self.nodes)}

    def parents(self) -> dict[int, int]:
        par = {}
        for i, n in enumerate(self.nodes):
            for c in n.get("children", []):
                par[c] = i
        return par

    def rest_trs(self, i: int):
        n = self.nodes[i]
        t = np.array(n.get("translation", [0, 0, 0]), float)
        r = np.array(n.get("rotation", [0, 0, 0, 1]), float)
        s = np.array(n.get("scale", [1, 1, 1]), float)
        return t, r, s

    def animation_names(self) -> list[str]:
        return [a.get("name", "") for a in self.json.get("animations", [])]

    def animation_duration(self, name: str) -> float:
        for a in self.json.get("animations", []):
            if a.get("name") == name:
                return max(float(self.json["accessors"][s["input"]]["max"][0]) for s in a["samplers"])
        raise KeyError(name)

    def sample_animation(self, name: str, t: float) -> dict[int, dict[str, np.ndarray]]:
        """Local TRS overrides of every animated node at time t (linear / slerp-by-nlerp, step honoured)."""
        anim = next(a for a in self.json["animations"] if a.get("name") == name)
        out: dict[int, dict[str, np.ndarray]] = {}
        for ch in anim["channels"]:
            smp = anim["samplers"][ch["sampler"]]
            times = self.accessor(smp["input"])
            vals = self.accessor(smp["output"])
            interp = smp.get("interpolation", "LINEAR")
            if interp == "CUBICSPLINE":
                vals = vals[1::3]
            k = int(np.searchsorted(times, t, side="right") - 1)
            k = max(0, min(k, len(times) - 1))
            if k >= len(times) - 1 or interp == "STEP":
                v = vals[k]
            else:
                a = (t - times[k]) / max(times[k + 1] - times[k], 1e-9)
                a = min(max(a, 0.0), 1.0)
                v0, v1 = vals[k], vals[k + 1]
                if ch["target"]["path"] == "rotation" and np.dot(v0, v1) < 0:
                    v1 = -v1
                v = v0 * (1 - a) + v1 * a
                if ch["target"]["path"] == "rotation":
                    v = v / np.linalg.norm(v)
            out.setdefault(ch["target"]["node"], {})[ch["target"]["path"]] = np.array(v, float)
        return out

    def world_pose(self, overrides: dict[int, dict[str, np.ndarray]] | None = None):
        """World (translation, rotation) of every node, with optional local TRS overrides."""
        overrides = overrides or {}
        par = self.parents()
        wt: dict[int, np.ndarray] = {}
        wr: dict[int, np.ndarray] = {}
        ws: dict[int, np.ndarray] = {}

        def solve(i):
            if i in wt:
                return
            t, r, s = self.rest_trs(i)
            o = overrides.get(i, {})
            t = o.get("translation", t)
            r = o.get("rotation", r)
            s = o.get("scale", s)
            p = par.get(i)
            if p is None:
                wt[i], wr[i], ws[i] = t, r, s
                return
            solve(p)
            wt[i] = wt[p] + qrot(wr[p], ws[p] * t)
            wr[i] = qnorm(qmul(wr[p], r))
            ws[i] = ws[p] * s

        for i in range(len(self.nodes)):
            solve(i)
        return wt, wr

    # ---- writing
    def _append_bytes(self, raw: bytes) -> int:
        while len(self.bin) % 4:
            self.bin.append(0)
        off = len(self.bin)
        self.bin.extend(raw)
        return off

    def add_accessor(self, arr: np.ndarray, typ: str, with_minmax: bool = False, share: bool = False) -> int:
        """Append a float accessor. share=True reuses an identical accessor added earlier with share=True."""
        arr = np.ascontiguousarray(arr, dtype=np.float32)
        key = (typ, with_minmax, arr.shape, arr.tobytes())
        cache = self.__dict__.setdefault("_shared", {})
        if share and key in cache:
            return cache[key]
        off = self._append_bytes(arr.tobytes())
        bvs = self.json.setdefault("bufferViews", [])
        bvs.append({"buffer": 0, "byteOffset": off, "byteLength": arr.nbytes})
        acc = {"bufferView": len(bvs) - 1, "componentType": 5126, "count": int(arr.shape[0]), "type": typ}
        if with_minmax:
            flat = arr.reshape(arr.shape[0], -1)
            acc["min"] = [float(x) for x in flat.min(0)]
            acc["max"] = [float(x) for x in flat.max(0)]
        accs = self.json.setdefault("accessors", [])
        accs.append(acc)
        if share:
            cache[key] = len(accs) - 1
        return len(accs) - 1

    def remove_animation(self, name: str) -> bool:
        """Drop an animation by name (its buffer bytes stay as dead weight until the next full rebuild)."""
        anims = self.json.get("animations", [])
        keep = [a for a in anims if a.get("name") != name]
        self.json["animations"] = keep
        return len(keep) != len(anims)

    def add_animation(self, name: str, times: np.ndarray, tracks: dict[int, dict[str, np.ndarray]],
                      const: dict[int, dict[str, np.ndarray]] | None = None):
        """tracks: node index -> {'translation': (n,3), 'rotation': (n,4), 'scale': (n,3)} sampled at `times` (LINEAR).

        const: node index -> {path: one value} held for the whole clip (two keys, first and last time), so a clip
        can pin every joint it does not move without paying for a full track. Identical constant accessors are
        shared between the clips added through one Glb instance.
        """
        times = np.asarray(times, np.float32).reshape(-1, 1)
        t_acc = self.add_accessor(times, "SCALAR", with_minmax=True)
        c_acc = None
        samplers, channels = [], []
        for node, paths in sorted(tracks.items()):
            for path, vals in paths.items():
                typ = "VEC4" if path == "rotation" else "VEC3"
                o_acc = self.add_accessor(np.asarray(vals, np.float32), typ)
                samplers.append({"input": t_acc, "output": o_acc, "interpolation": "LINEAR"})
                channels.append({"sampler": len(samplers) - 1, "target": {"node": node, "path": path}})
        for node, paths in sorted((const or {}).items()):
            for path, val in paths.items():
                if c_acc is None:
                    c_acc = self.add_accessor(times[[0, -1]], "SCALAR", with_minmax=True, share=True)
                typ = "VEC4" if path == "rotation" else "VEC3"
                o_acc = self.add_accessor(np.tile(np.asarray(val, np.float32), (2, 1)), typ, share=True)
                samplers.append({"input": c_acc, "output": o_acc, "interpolation": "LINEAR"})
                channels.append({"sampler": len(samplers) - 1, "target": {"node": node, "path": path}})
        self.json.setdefault("animations", []).append({"name": name, "samplers": samplers, "channels": channels})

    def save(self, path: str | Path | None = None):
        path = Path(path or self.path)
        while len(self.bin) % 4:
            self.bin.append(0)
        self.json["buffers"][0]["byteLength"] = len(self.bin)
        js = json.dumps(self.json, separators=(",", ":")).encode("utf-8")
        js += b" " * ((4 - len(js) % 4) % 4)
        total = 12 + 8 + len(js) + 8 + len(self.bin)
        with open(path, "wb") as fh:
            fh.write(struct.pack("<III", 0x46546C67, 2, total))
            fh.write(struct.pack("<II", len(js), 0x4E4F534A))
            fh.write(js)
            fh.write(struct.pack("<II", len(self.bin), 0x004E4942))
            fh.write(bytes(self.bin))


# ---------------------------------------------------------------- skinned mesh (ground checks)
def quat_mat(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


class SkinMesh:
    """Linear blend skinning of every primitive bound to skin 0, for the lowest-vertex height of a pose.

    exclude: joint-name prefixes; vertices whose heaviest weight is on such a joint are skipped (cloth, weapons).
    """

    def __init__(self, g: Glb, exclude: tuple[str, ...] = ()):
        skin = g.json["skins"][0]
        self.joints = skin["joints"]
        self.ibm = g.accessor(skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1)
        self.prims = []
        for n in g.nodes:
            if "mesh" not in n or n.get("skin") != 0:
                continue
            for p in g.json["meshes"][n["mesh"]]["primitives"]:
                a = p["attributes"]
                if "JOINTS_0" not in a:
                    continue
                pos, jn, w = g.accessor(a["POSITION"]), g.accessor(a["JOINTS_0"]).astype(int), g.accessor(a["WEIGHTS_0"])
                dom = jn[np.arange(len(pos)), w.argmax(1)]
                keep = np.array([not g.nodes[self.joints[d]].get("name", "").startswith(exclude) for d in dom], bool)
                if keep.any():
                    self.prims.append((np.c_[pos[keep], np.ones(keep.sum())], jn[keep], w[keep]))

    def lowest(self, wt, wr) -> float:
        mats = []
        for k, j in enumerate(self.joints):
            m = np.eye(4)
            m[:3, :3] = quat_mat(wr[j])
            m[:3, 3] = wt[j]
            mats.append(m @ self.ibm[k])
        mats = np.array(mats)
        low = np.inf
        for ph, jn, w in self.prims:
            y = np.zeros(len(ph))
            for c in range(4):
                y += w[:, c] * np.einsum("nj,nj->n", mats[jn[:, c], 1], ph)
            low = min(low, float(y.min()))
        return low
