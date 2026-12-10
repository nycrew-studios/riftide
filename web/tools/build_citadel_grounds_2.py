"""Generate web/maps/citadel_grounds_2.map.json - 'The Drowned Parish'.

A Death's Door-styled island dungeon for 15 players (5 squads of 3):

  * Five squad landings on the rim of a flooded parish (S, E, W, NE, NW).
  * Each landing leads over a bending causeway (with one optional side pocket)
    into its own encounter yard on the middle ring.
  * The five yards are joined into a ring by bridges and small terraces; three
    of those terraces hold the extraction rifts, two hold guarded watch posts.
  * Every yard has a gate bridge into the central Bell Court, where the
    Bellwarden keeps the vault chests.

Rooms are axis-aligned rectangles on the 2.0 m grid. `link(a, b)` carves a
doorway on the shared edge of two rooms; a link that spans the whole shared
edge merges the two rectangles into one L / T shaped space.

Run:  python web/tools/build_citadel_grounds_2.py
Then: cd web; npx tsx tools/compile_map.ts
"""

from __future__ import annotations

import json
import math
import os
from collections import deque

HERE = os.path.dirname(__file__)
OUT_PATH = os.path.normpath(os.path.join(HERE, "..", "maps", "citadel_grounds_2.map.json"))
PREVIEW_PATH = os.path.normpath(os.path.join(HERE, "..", "qa-screenshots", "map_citadel_grounds_2_layout.png"))

TILE = 2.0
WALL_T = 0.8

ROOMS: list[dict] = []
DOORWAYS: list[dict] = []
PILLARS: list[dict] = []
BRAZIERS: list[dict] = []
CHESTS: list[dict] = []
SPAWNS: list[dict] = []
SEAMS: list[dict] = []
SQUAD_STARTS: list[dict] = []
_KEY: dict[str, dict] = {}


# ---------------------------------------------------------------------------
# Layout DSL
# ---------------------------------------------------------------------------
def room(key: str, name: str, role: str, tag: str, x0: int, z0: int, x1: int, z1: int) -> None:
    """Declare a room spanning tiles [x0, x1) x [z0, z1)."""
    assert key not in _KEY, key
    assert x1 - x0 >= 3 and z1 - z0 >= 3, f"{key}: rooms must be at least 3 tiles on both axes"
    r = {
        "id": len(ROOMS),
        "name": name,
        "role": role,
        "tag": tag,
        "gx": x0,
        "gz": z0,
        "gw": x1 - x0,
        "gd": z1 - z0,
    }
    ROOMS.append(r)
    _KEY[key] = r


def link(a: str, b: str, width: int | None = None, at: int | None = None) -> None:
    """Carve a doorway on the shared edge of rooms a and b.

    width=None opens the whole shared edge. `at` is the first tile of the
    opening along the edge (defaults to centred).
    """
    ra, rb = _KEY[a], _KEY[b]
    ax0, az0, ax1, az1 = ra["gx"], ra["gz"], ra["gx"] + ra["gw"], ra["gz"] + ra["gd"]
    bx0, bz0, bx1, bz1 = rb["gx"], rb["gz"], rb["gx"] + rb["gw"], rb["gz"] + rb["gd"]
    if ax1 == bx0 or bx1 == ax0:
        line = ax1 if ax1 == bx0 else ax0
        lo, hi = max(az0, bz0), min(az1, bz1)
        axis = "x"
    elif az1 == bz0 or bz1 == az0:
        line = az1 if az1 == bz0 else az0
        lo, hi = max(ax0, bx0), min(ax1, bx1)
        axis = "z"
    else:
        raise AssertionError(f"link {a} <-> {b}: rooms do not share an edge")
    span = hi - lo
    assert span >= 3, f"link {a} <-> {b}: shared edge is only {span} tiles"
    w = span if width is None else width
    assert 3 <= w <= span, f"link {a} <-> {b}: width {w} outside 3..{span}"
    start = lo + (span - w) // 2 if at is None else at
    assert lo <= start and start + w <= hi, f"link {a} <-> {b}: opening {start}+{w} outside {lo}..{hi}"
    d = {"id": f"d_{a}__{b}", "fromRoom": ra["id"], "toRoom": rb["id"], "axis": axis}
    if axis == "x":
        d.update({"gx": line - 1, "gz": start, "gw": 2, "gd": w})
    else:
        d.update({"gx": start, "gz": line - 1, "gw": w, "gd": 2})
    DOORWAYS.append(d)


def rid(key: str) -> int:
    return _KEY[key]["id"]


def pillar(key: str, kind: str, x: float, z: float, radius: float, height: float) -> None:
    PILLARS.append({"x": x, "z": z, "radius": radius, "height": height, "roomId": rid(key), "kind": kind})


def brazier(key: str, x: float, z: float) -> None:
    BRAZIERS.append({"x": x, "z": z, "roomId": rid(key)})


def chest(key: str, x: float, z: float, yaw: float, rarity: str, label: str) -> None:
    table = {"common": "chest_common", "rare": "chest_rich", "vault": "chest_vault"}[rarity]
    CHESTS.append({"x": x, "z": z, "yawDeg": yaw, "table": table, "roomId": rid(key), "label": label, "rarity": rarity})


def spawn(key: str, kind: str, x: float, z: float, yaw: float, group: str, keeper: bool = False) -> None:
    s = {"kind": kind, "x": x, "z": z, "yawDeg": yaw, "roomId": rid(key), "group": group}
    if keeper:
        s["isKeeper"] = True
    SPAWNS.append(s)


def seam(key: str, x: float, z: float, yaw: float, label: str) -> None:
    SEAMS.append({"x": x, "z": z, "yawDeg": yaw, "roomId": rid(key), "label": label})


def squad(key: str, name: str, color: str, x: float, z: float) -> None:
    """A squad landing: four seats (three used by a squad of 3, one spare) facing the Bell Court."""
    yaw = round(math.degrees(math.atan2(-x, -z)))
    seats = [(0.0, 0.0), (-1.5, 1.0), (1.5, 1.0), (0.0, 2.0)]
    SQUAD_STARTS.append(
        {
            "name": name,
            "color": color,
            "roomId": rid(key),
            "yawDeg": yaw,
            "seats": [{"x": x + ox, "z": z + oz} for ox, oz in seats],
        }
    )


# ---------------------------------------------------------------------------
# Rooms (tile coordinates; north is -z, east is +x)
# ---------------------------------------------------------------------------
# Centre: the Bell Court and its apse.
room("court", "Bell Court", "fight", "court", -7, -7, 7, 7)
room("apse", "Bellwarden's Apse", "fight", "court", -3, -10, 3, -7)

# The five squad landings.
room("camp_s", "South Landing", "start", "camp", -5, 37, 5, 45)
room("camp_e", "Ferryman's Landing", "start", "camp", 35, 9, 45, 17)
room("camp_w", "Reedbank Landing", "start", "camp", -45, 9, -35, 17)
room("camp_ne", "Chapel Landing", "start", "camp", 20, -41, 30, -33)
room("camp_nw", "Ossuary Landing", "start", "camp", -30, -41, -20, -33)

# The five encounter yards on the middle ring.
room("yard_s", "Drowned Garden", "fight", "yard", -6, 17, 6, 28)
room("yard_e", "Lantern Quay", "fight", "yard", 16, 2, 27, 12)
room("yard_w", "Old Graveyard", "fight", "yard", -27, 2, -16, 12)
room("yard_ne", "Chapel Ruin", "fight", "yard", 7, -24, 18, -14)
room("yard_nw", "Ossuary Steps", "fight", "yard", -18, -24, -7, -14)

# Gate bridges from each yard into the Bell Court.
room("gate_s", "Pilgrim Bridge", "tunnel", "bridge", -2, 7, 2, 17)
room("gate_e", "Quay Bridge", "tunnel", "bridge", 7, 3, 16, 6)
room("gate_w", "Grave Bridge", "tunnel", "bridge", -16, 3, -7, 6)
room("gate_ne", "Chapel Stair", "tunnel", "causeway", 7, -14, 10, -3)
room("gate_nw", "Ossuary Stair", "tunnel", "causeway", -10, -14, -7, -3)

# Landing -> yard causeways (each bends once) and their side pockets.
room("path_s_a", "South Causeway", "tunnel", "causeway", 2, 31, 5, 37)
room("path_s_b", "South Causeway", "tunnel", "causeway", -4, 28, 5, 31)
room("pocket_s", "Gardener's Rest", "side", "pocket", -9, 28, -4, 33)

room("path_e_a", "Ferry Causeway", "tunnel", "causeway", 30, 13, 35, 16)
room("path_e_b", "Ferry Causeway", "tunnel", "causeway", 30, 5, 33, 13)
room("path_e_c", "Ferry Causeway", "tunnel", "causeway", 27, 5, 30, 8)
room("pocket_e", "Net Loft", "side", "pocket", 33, 3, 38, 8)

room("path_w_a", "Reed Causeway", "tunnel", "causeway", -35, 13, -30, 16)
room("path_w_b", "Reed Causeway", "tunnel", "causeway", -33, 5, -30, 13)
room("path_w_c", "Reed Causeway", "tunnel", "causeway", -30, 5, -27, 8)
room("pocket_w", "Mourner's Nook", "side", "pocket", -38, 3, -33, 8)

room("path_ne_a", "Chapel Causeway", "tunnel", "causeway", 21, -33, 24, -27)
room("path_ne_b", "Chapel Causeway", "tunnel", "causeway", 12, -30, 21, -27)
room("path_ne_c", "Chapel Causeway", "tunnel", "causeway", 12, -27, 15, -24)
room("pocket_ne", "Vestry", "side", "pocket", 14, -35, 19, -30)

room("path_nw_a", "Ossuary Causeway", "tunnel", "causeway", -24, -33, -21, -27)
room("path_nw_b", "Ossuary Causeway", "tunnel", "causeway", -21, -30, -12, -27)
room("path_nw_c", "Ossuary Causeway", "tunnel", "causeway", -15, -27, -12, -24)
room("pocket_nw", "Bone Cellar", "side", "pocket", -19, -35, -14, -30)

# The ring between neighbouring yards.
room("ring_se_a", "Lily Bridge", "tunnel", "bridge", 6, 19, 15, 22)
room("node_se", "Sunken Rift Terrace", "side", "node", 15, 16, 22, 23)
room("ring_se_b", "Quay Steps", "tunnel", "causeway", 17, 12, 20, 16)

room("ring_sw_a", "Willow Bridge", "tunnel", "bridge", -15, 19, -6, 22)
room("node_sw", "Weeping Rift Terrace", "side", "node", -22, 16, -15, 23)
room("ring_sw_b", "Grave Steps", "tunnel", "causeway", -20, 12, -17, 16)

room("ring_e", "East Rampart", "tunnel", "causeway", 21, -11, 24, 2)
room("node_e", "East Watch", "side", "node", 18, -18, 25, -11)

room("ring_w", "West Rampart", "tunnel", "causeway", -24, -11, -21, 2)
room("node_w", "West Watch", "side", "node", -25, -18, -18, -11)

room("ring_n_e", "Shrine Bridge East", "tunnel", "bridge", 3, -22, 7, -19)
room("node_n", "North Rift Shrine", "side", "node", -3, -24, 3, -17)
room("ring_n_w", "Shrine Bridge West", "tunnel", "bridge", -7, -22, -3, -19)

# ---------------------------------------------------------------------------
# Doorways
# ---------------------------------------------------------------------------
link("court", "apse")

link("court", "gate_s")
link("gate_s", "yard_s")
link("court", "gate_e")
link("gate_e", "yard_e")
link("court", "gate_w")
link("gate_w", "yard_w")
link("court", "gate_ne")
link("gate_ne", "yard_ne")
link("court", "gate_nw")
link("gate_nw", "yard_nw")

link("camp_s", "path_s_a")
link("path_s_a", "path_s_b")
link("path_s_b", "yard_s", width=3, at=-1)
link("path_s_b", "pocket_s")

link("camp_e", "path_e_a")
link("path_e_a", "path_e_b")
link("path_e_b", "path_e_c")
link("path_e_c", "yard_e")
link("path_e_b", "pocket_e")

link("camp_w", "path_w_a")
link("path_w_a", "path_w_b")
link("path_w_b", "path_w_c")
link("path_w_c", "yard_w")
link("path_w_b", "pocket_w")

link("camp_ne", "path_ne_a")
link("path_ne_a", "path_ne_b")
link("path_ne_b", "path_ne_c")
link("path_ne_c", "yard_ne")
link("path_ne_b", "pocket_ne", width=3)

link("camp_nw", "path_nw_a")
link("path_nw_a", "path_nw_b")
link("path_nw_b", "path_nw_c")
link("path_nw_c", "yard_nw")
link("path_nw_b", "pocket_nw", width=3)

link("yard_s", "ring_se_a")
link("ring_se_a", "node_se")
link("node_se", "ring_se_b")
link("ring_se_b", "yard_e")

link("yard_s", "ring_sw_a")
link("ring_sw_a", "node_sw")
link("node_sw", "ring_sw_b")
link("ring_sw_b", "yard_w")

link("yard_e", "ring_e")
link("ring_e", "node_e")
link("node_e", "yard_ne")

link("yard_w", "ring_w")
link("ring_w", "node_w")
link("node_w", "yard_nw")

link("yard_ne", "ring_n_e")
link("ring_n_e", "node_n")
link("node_n", "ring_n_w")
link("ring_n_w", "yard_nw")

# ---------------------------------------------------------------------------
# Squad landings (world metres). Squad 0 is the offline hero's squad.
# ---------------------------------------------------------------------------
squad("camp_s", "Crow", "#e8c15a", 0.0, 82.0)
squad("camp_e", "Heron", "#5ac8e8", 80.0, 26.0)
squad("camp_w", "Moth", "#b98ae8", -80.0, 26.0)
squad("camp_ne", "Fox", "#e8825a", 50.0, -74.0)
squad("camp_nw", "Toad", "#7fd67a", -50.0, -74.0)

# Wall lanterns at the back of every landing.
brazier("camp_s", -8.6, 88.6)
brazier("camp_s", 8.6, 88.6)
brazier("camp_e", 88.6, 19.4)
brazier("camp_e", 88.6, 32.6)
brazier("camp_w", -88.6, 19.4)
brazier("camp_w", -88.6, 32.6)
brazier("camp_ne", 41.4, -80.6)
brazier("camp_ne", 58.6, -80.6)
brazier("camp_nw", -41.4, -80.6)
brazier("camp_nw", -58.6, -80.6)

# ---------------------------------------------------------------------------
# Bell Court: the Bellwarden, two bulwarks, two lamplighters, three vaults.
# ---------------------------------------------------------------------------
pillar("court", "column", -8.0, 8.0, 1.0, 3.2)
pillar("court", "column", 8.0, 8.0, 1.0, 2.2)
pillar("court", "statue", -9.0, -11.0, 0.8, 3.6)
pillar("court", "statue", 9.0, -11.0, 0.8, 3.6)
brazier("court", -12.9, 12.9)
brazier("court", 12.9, 12.9)
brazier("apse", -4.9, -18.9)
brazier("apse", 4.9, -18.9)
spawn("court", "bellwarden", 0.0, -5.0, 0, "bell_court", keeper=True)
spawn("court", "remnant_bulwark", -6.5, 2.0, 0, "bell_court")
spawn("court", "remnant_bulwark", 6.5, 2.0, 0, "bell_court")
spawn("court", "lamplighter", -10.5, -3.0, 45, "bell_court")
spawn("court", "lamplighter", 10.5, -3.0, -45, "bell_court")
chest("apse", 0.0, -18.4, 0, "vault", "Bellwarden's Vault")
chest("court", -12.2, 11.0, 90, "vault", "West Bell Vault")
chest("court", 12.2, 11.0, -90, "vault", "East Bell Vault")

# ---------------------------------------------------------------------------
# Drowned Garden (south yard): fountain, cherry trees.
# ---------------------------------------------------------------------------
pillar("yard_s", "fountain", 0.0, 45.0, 1.4, 1.6)
pillar("yard_s", "tree", -7.5, 50.5, 0.6, 5.2)
pillar("yard_s", "tree", 7.5, 49.5, 0.6, 5.6)
pillar("yard_s", "tree", -7.0, 38.0, 0.6, 4.8)
spawn("yard_s", "grunt", -4.0, 41.0, 180, "garden")
spawn("yard_s", "grunt", 4.5, 42.0, 180, "garden")
spawn("yard_s", "wretch", 3.5, 50.0, 160, "garden")
spawn("yard_s", "grunt_elite", 0.0, 39.5, 180, "garden")
chest("yard_s", 9.8, 53.8, -135, "rare", "Garden Strongbox")

# ---------------------------------------------------------------------------
# Lantern Quay (east yard): lamp posts, cargo.
# ---------------------------------------------------------------------------
pillar("yard_e", "lamp", 38.0, 9.5, 0.35, 3.4)
pillar("yard_e", "lamp", 49.0, 18.5, 0.35, 3.4)
pillar("yard_e", "tree", 43.0, 14.5, 0.6, 5.0)
pillar("yard_e", "urn", 50.5, 8.0, 0.7, 1.5)
spawn("yard_e", "lamplighter", 39.5, 16.5, -90, "quay")
spawn("yard_e", "lamplighter", 46.5, 10.0, -90, "quay")
spawn("yard_e", "grunt", 45.5, 18.0, -120, "quay")
spawn("yard_e", "grunt_elite", 40.0, 12.0, -90, "quay")
chest("yard_e", 51.8, 21.8, -135, "rare", "Quay Strongbox")

# ---------------------------------------------------------------------------
# Old Graveyard (west yard): two rows of headstones and a dead tree.
# ---------------------------------------------------------------------------
for gx_ in (-47.0, -43.0, -39.0):
    pillar("yard_w", "grave", gx_, 10.0, 0.5, 1.3)
    pillar("yard_w", "grave", gx_, 18.5, 0.5, 1.3)
pillar("yard_w", "tree", -50.5, 14.0, 0.6, 5.0)
spawn("yard_w", "wretch", -45.0, 14.0, 90, "graveyard")
spawn("yard_w", "wretch", -41.0, 14.5, 90, "graveyard")
spawn("yard_w", "grunt", -36.5, 16.0, 90, "graveyard")
spawn("yard_w", "grunt_elite", -37.0, 12.0, 90, "graveyard")
chest("yard_w", -51.8, 21.8, 135, "rare", "Gravedigger's Strongbox")

# ---------------------------------------------------------------------------
# Chapel Ruin (north-east yard): four broken nave columns.
# ---------------------------------------------------------------------------
pillar("yard_ne", "column", 21.0, -42.0, 0.8, 3.0)
pillar("yard_ne", "column", 29.0, -42.0, 0.8, 1.8)
pillar("yard_ne", "column", 21.0, -34.0, 0.8, 2.4)
pillar("yard_ne", "column", 29.0, -34.0, 0.8, 3.4)
spawn("yard_ne", "grunt", 25.0, -40.0, 135, "chapel")
spawn("yard_ne", "grunt", 23.5, -36.5, 135, "chapel")
spawn("yard_ne", "lamplighter", 27.0, -36.0, 135, "chapel")
spawn("yard_ne", "grunt_elite", 25.0, -44.5, 150, "chapel")
chest("yard_ne", 33.8, -45.8, -45, "rare", "Chapel Strongbox")

# ---------------------------------------------------------------------------
# Ossuary Steps (north-west yard): saint statue, bone urns.
# ---------------------------------------------------------------------------
pillar("yard_nw", "statue", -25.0, -38.0, 0.9, 3.8)
pillar("yard_nw", "urn", -30.5, -43.0, 0.7, 1.5)
pillar("yard_nw", "urn", -21.5, -33.5, 0.7, 1.5)
spawn("yard_nw", "wretch", -28.5, -40.0, -135, "ossuary")
spawn("yard_nw", "wretch", -21.5, -40.5, -135, "ossuary")
spawn("yard_nw", "lamplighter", -26.0, -34.0, -135, "ossuary")
spawn("yard_nw", "grunt_elite", -25.0, -44.0, -150, "ossuary")
chest("yard_nw", -33.8, -45.8, 45, "rare", "Ossuary Strongbox")

# ---------------------------------------------------------------------------
# Side pockets: one common chest and a pair of guards each.
# ---------------------------------------------------------------------------
pillar("pocket_s", "tree", -11.0, 63.2, 0.6, 4.6)
spawn("pocket_s", "wretch", -13.0, 59.0, 90, "pocket_s")
spawn("pocket_s", "grunt", -15.0, 61.5, 90, "pocket_s")
chest("pocket_s", -15.8, 63.8, 135, "common", "Gardener's Coffer")

spawn("pocket_e", "lamplighter", 71.5, 12.0, -90, "pocket_e")
spawn("pocket_e", "grunt", 70.0, 9.0, -90, "pocket_e")
chest("pocket_e", 73.8, 8.2, -135, "common", "Net Loft Coffer")

spawn("pocket_w", "wretch", -71.5, 12.0, 90, "pocket_w")
spawn("pocket_w", "wretch", -70.0, 9.0, 90, "pocket_w")
chest("pocket_w", -73.8, 8.2, 135, "common", "Mourner's Coffer")

spawn("pocket_ne", "grunt", 31.0, -64.5, 0, "pocket_ne")
spawn("pocket_ne", "grunt", 35.0, -64.5, 0, "pocket_ne")
chest("pocket_ne", 33.0, -68.2, 0, "common", "Vestry Coffer")

spawn("pocket_nw", "wretch", -31.0, -64.5, 0, "pocket_nw")
spawn("pocket_nw", "lamplighter", -35.0, -64.5, 0, "pocket_nw")
chest("pocket_nw", -33.0, -68.2, 0, "common", "Bone Cellar Coffer")

# ---------------------------------------------------------------------------
# Ring terraces: the three rifts and the two watch posts.
# ---------------------------------------------------------------------------
seam("node_se", 40.5, 42.5, -135, "Sunken Rift")
spawn("node_se", "grunt_elite", 37.0, 39.5, -90, "rift_se")
spawn("node_se", "grunt", 34.5, 42.5, -90, "rift_se")
chest("node_se", 41.8, 34.2, -135, "common", "Sunken Terrace Coffer")

seam("node_sw", -40.5, 42.5, 135, "Weeping Rift")
spawn("node_sw", "grunt_elite", -37.0, 39.5, 90, "rift_sw")
spawn("node_sw", "grunt", -34.5, 42.5, 90, "rift_sw")
chest("node_sw", -41.8, 34.2, 135, "common", "Weeping Terrace Coffer")

seam("node_n", 0.0, -45.5, 0, "North Shrine Rift")
spawn("node_n", "grunt_elite", 0.0, -41.0, 0, "rift_n")
spawn("node_n", "wretch", -3.0, -38.0, 0, "rift_n")
spawn("node_n", "wretch", 3.0, -38.0, 0, "rift_n")
chest("node_n", 0.0, -35.8, 180, "rare", "Shrine Strongbox")

spawn("node_e", "remnant_bulwark", 43.0, -30.0, 180, "watch_e")
spawn("node_e", "lamplighter", 46.0, -26.0, 180, "watch_e")
chest("node_e", 47.8, -33.8, -45, "rare", "East Watch Strongbox")

spawn("node_w", "remnant_bulwark", -43.0, -30.0, 180, "watch_w")
spawn("node_w", "lamplighter", -46.0, -26.0, 180, "watch_w")
chest("node_w", -47.8, -33.8, 45, "rare", "West Watch Strongbox")


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------
def room_cells() -> dict[tuple[int, int], int]:
    cells: dict[tuple[int, int], int] = {}
    for r in ROOMS:
        for gz in range(r["gz"], r["gz"] + r["gd"]):
            for gx in range(r["gx"], r["gx"] + r["gw"]):
                assert (gx, gz) not in cells, f"Overlap at {(gx, gz)}: room {cells[(gx, gz)]} and {r['id']} ({r['name']})"
                cells[(gx, gz)] = r["id"]
    return cells


def validate() -> dict[tuple[int, int], int]:
    cells = room_cells()

    adj: dict[int, set[int]] = {r["id"]: set() for r in ROOMS}
    for d in DOORWAYS:
        adj[d["fromRoom"]].add(d["toRoom"])
        adj[d["toRoom"]].add(d["fromRoom"])
    seen = {0}
    queue = deque([0])
    while queue:
        u = queue.popleft()
        for v in adj[u]:
            if v not in seen:
                seen.add(v)
                queue.append(v)
    missing = [ROOMS[i]["name"] for i in range(len(ROOMS)) if i not in seen]
    assert not missing, f"Disconnected rooms: {missing}"

    by_id = {r["id"]: r for r in ROOMS}

    def inside(e: dict, pad: float, what: str) -> None:
        r = by_id[e["roomId"]]
        minx, maxx = r["gx"] * TILE + pad, (r["gx"] + r["gw"]) * TILE - pad
        minz, maxz = r["gz"] * TILE + pad, (r["gz"] + r["gd"]) * TILE - pad
        assert minx <= e["x"] <= maxx and minz <= e["z"] <= maxz, (
            f"{what} at ({e['x']}, {e['z']}) is outside room {r['name']} [{minx}..{maxx}, {minz}..{maxz}]"
        )

    for p in PILLARS:
        inside(p, p["radius"] + WALL_T * 0.5 + 1.2, f"pillar {p['kind']}")
    for b in BRAZIERS:
        inside(b, 0.8, "brazier")
    for c in CHESTS:
        inside(c, 1.4, "chest")
    for s in SPAWNS:
        inside(s, 1.4, f"spawn {s['kind']}")
    for s in SEAMS:
        inside(s, 2.0, "seam")
    for sq in SQUAD_STARTS:
        for seat in sq["seats"]:
            inside({"x": seat["x"], "z": seat["z"], "roomId": sq["roomId"]}, 1.5, f"squad seat {sq['name']}")

    for i in range(len(PILLARS)):
        for j in range(i + 1, len(PILLARS)):
            a, b = PILLARS[i], PILLARS[j]
            gap = math.hypot(a["x"] - b["x"], a["z"] - b["z"]) - a["radius"] - b["radius"]
            assert gap >= 1.2, f"Pillars {i} and {j} too close ({gap:.2f} m)"

    # Nothing a player needs to stand on may sit inside or hard against a prop.
    points = (
        [("chest", c) for c in CHESTS]
        + [("spawn", s) for s in SPAWNS]
        + [("seam", s) for s in SEAMS]
        + [("seat", seat) for sq in SQUAD_STARTS for seat in sq["seats"]]
    )
    for what, e in points:
        for p in PILLARS:
            gap = math.hypot(e["x"] - p["x"], e["z"] - p["z"]) - p["radius"]
            assert gap >= 1.2, f"{what} at ({e['x']}, {e['z']}) is {gap:.2f} m from a {p['kind']}"
    for i in range(len(points)):
        for j in range(i + 1, len(points)):
            (wa, a), (wb, b) = points[i], points[j]
            if wa == "seat" and wb == "seat":
                continue
            d = math.hypot(a["x"] - b["x"], a["z"] - b["z"])
            assert d >= 1.6, f"{wa} and {wb} overlap at ({a['x']}, {a['z']}) / ({b['x']}, {b['z']})"

    assert len(SEAMS) == 3, "the sim needs exactly 3 rifts"
    assert len(SQUAD_STARTS) == 5, "five squads"
    assert len(CHESTS) <= 32, "combat_core kMaxChests"
    return cells


# ---------------------------------------------------------------------------
# Layout preview (PNG)
# ---------------------------------------------------------------------------
def write_preview(cells: dict[tuple[int, int], int]) -> None:
    try:
        from PIL import Image, ImageDraw
    except ImportError:
        print("[skip] Pillow not installed: no layout preview")
        return
    s = 10  # pixels per tile
    xs = [c[0] for c in cells]
    zs = [c[1] for c in cells]
    x0, x1, z0, z1 = min(xs) - 3, max(xs) + 4, min(zs) - 3, max(zs) + 4
    img = Image.new("RGB", ((x1 - x0) * s, (z1 - z0) * s), (64, 124, 112))
    dr = ImageDraw.Draw(img)
    tag_col = {
        "court": (120, 128, 140),
        "camp": (196, 178, 132),
        "yard": (150, 168, 150),
        "bridge": (150, 116, 84),
        "causeway": (170, 176, 170),
        "pocket": (140, 156, 170),
        "node": (168, 150, 176),
    }

    def px(wx: float, wz: float) -> tuple[float, float]:
        return ((wx / TILE - x0) * s, (wz / TILE - z0) * s)

    for r in ROOMS:
        a = ((r["gx"] - x0) * s, (r["gz"] - z0) * s)
        b = ((r["gx"] + r["gw"] - x0) * s - 1, (r["gz"] + r["gd"] - z0) * s - 1)
        dr.rectangle([a, b], fill=tag_col[r["tag"]])

    door_cells = []
    for d in DOORWAYS:
        for gz in range(d["gz"], d["gz"] + d["gd"]):
            for gx in range(d["gx"], d["gx"] + d["gw"]):
                door_cells.append((gx, gz, d["fromRoom"], d["toRoom"]))

    def open_between(c1: tuple[int, int], c2: tuple[int, int]) -> bool:
        r1, r2 = cells.get(c1, -1), cells.get(c2, -1)
        if r1 == r2:
            return True
        if r1 < 0 or r2 < 0:
            return False
        for d in DOORWAYS:
            if {d["fromRoom"], d["toRoom"]} != {r1, r2}:
                continue
            ok = all(d["gx"] <= c[0] < d["gx"] + d["gw"] and d["gz"] <= c[1] < d["gz"] + d["gd"] for c in (c1, c2))
            if ok:
                return True
        return False

    for (gx, gz) in cells:
        for (nx, nz, horiz) in ((gx, gz - 1, True), (gx - 1, gz, False), (gx, gz + 1, True), (gx + 1, gz, False)):
            if open_between((gx, gz), (nx, nz)):
                continue
            if horiz:
                zz = (max(gz, nz) - z0) * s
                dr.line([((gx - x0) * s, zz), ((gx + 1 - x0) * s, zz)], fill=(40, 44, 52), width=2)
            else:
                xx = (max(gx, nx) - x0) * s
                dr.line([(xx, (gz - z0) * s), (xx, (gz + 1 - z0) * s)], fill=(40, 44, 52), width=2)

    def dot(e: dict, col: tuple[int, int, int], rad: float) -> None:
        cx, cz = px(e["x"], e["z"])
        dr.ellipse([cx - rad, cz - rad, cx + rad, cz + rad], fill=col)

    for p in PILLARS:
        dot(p, (70, 90, 70) if p["kind"] == "tree" else (80, 80, 92), p["radius"] / TILE * s)
    for c in CHESTS:
        dot(c, {"common": (230, 200, 120), "rare": (120, 190, 255), "vault": (255, 150, 60)}[c["rarity"]], 3.5)
    for sp in SPAWNS:
        dot(sp, (200, 30, 30) if sp["kind"] == "bellwarden" else (220, 70, 70), 4 if sp["kind"] == "bellwarden" else 2.5)
    for sm in SEAMS:
        dot(sm, (190, 90, 255), 5)
    for sq in SQUAD_STARTS:
        for seat in sq["seats"]:
            dot(seat, tuple(int(sq["color"][i : i + 2], 16) for i in (1, 3, 5)), 3)
    os.makedirs(os.path.dirname(PREVIEW_PATH), exist_ok=True)
    img.save(PREVIEW_PATH)
    print(f"[OK] Wrote {PREVIEW_PATH}")


def main() -> None:
    cells = validate()
    payload = {
        "name": "citadel_grounds_2",
        "title": "The Drowned Parish",
        "version": 4,
        "tileSize": TILE,
        "wallHeight": 3.4,
        "wallThickness": WALL_T,
        "gravityMps2": 9.81,
        "ringRadius": 0,
        "raidPreset": "loop_short",
        "visualKit": "hollow",
        "playerStart": {
            "x": SQUAD_STARTS[0]["seats"][0]["x"],
            "z": SQUAD_STARTS[0]["seats"][0]["z"],
            "yawDeg": SQUAD_STARTS[0]["yawDeg"],
            "roomId": SQUAD_STARTS[0]["roomId"],
        },
        "squadLandings": SQUAD_STARTS,
        "rooms": ROOMS,
        "doorways": DOORWAYS,
        "pillars": PILLARS,
        "braziers": BRAZIERS,
        "chests": CHESTS,
        "spawns": SPAWNS,
        "seams": SEAMS,
    }
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
        f.write("\n")
    kinds: dict[str, int] = {}
    for s in SPAWNS:
        kinds[s["kind"]] = kinds.get(s["kind"], 0) + 1
    print(
        f"[OK] The Drowned Parish: {len(ROOMS)} rooms, {len(cells)} floor tiles ({len(cells) * 4} m^2), "
        f"{len(DOORWAYS)} doorways, {len(PILLARS)} props, {len(CHESTS)} chests, {len(SEAMS)} rifts, "
        f"{len(SQUAD_STARTS)} squad landings, {len(SPAWNS)} monsters {kinds}"
    )
    print(f"[OK] Wrote {OUT_PATH}")
    write_preview(cells)


if __name__ == "__main__":
    main()
