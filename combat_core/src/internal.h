// Helpers shared by the world, reaction and hit sources. Not installed.
#pragma once

#include "combat/defs.h"
#include "combat/events.h"
#include "combat/passives.h"
#include "combat/state.h"
#include "combat/types.h"

#include <cmath>
#include <cstdint>
#include <limits>
#include <string>
#include <vector>

namespace combat {
class World;
} // namespace combat

namespace combat::detail {

constexpr Real kMoveDeadZone = Real(1e-3); // move vectors shorter than this are zero
constexpr Real kLandEps = Real(1e-3);      // airborne actors land at or below this height
constexpr Real kApexEps = Real(1e-3);      // vertical speed treated as the launch apex
constexpr size_t kMaxQueuedEvents = 8192;

// One event, its fields in Event's order; EV_HIT sets hit afterwards.
inline Event make_event(uint64_t tick, int type, int actor, int other = -1, int move = -1, int value = 0,
		int value2 = 0, int reaction = -1, int detail = 0) {
	Event e;
	e.tick = tick;
	e.type = type;
	e.actor = actor;
	e.other = other;
	e.move = move;
	e.value = value;
	e.value2 = value2;
	e.reaction = reaction;
	e.detail = detail;
	return e;
}

// Exact constant-acceleration step: closed form per tick, so a launch reaches
// its height and an arc lands on its frame up to float rounding.
inline void integrate_vertical(ActorState &s, Real g) {
	s.pos.y += s.vel.y * kDt - Real(0.5) * g * kDt * kDt;
	s.vel.y -= g * kDt;
}

inline bool touched_ground(const ActorState &s) {
	return s.vel.y < 0 && s.pos.y <= kLandEps;
}

// The gravity a jump flies under (#2039): its own gravity_mps2, else the arena's.
inline Real jump_gravity(const JumpDef &j, Real arena_g) {
	return j.gravity_mps2 > 0 ? j.gravity_mps2 : arena_g;
}

// Ticks from leaving the ground at vy (m/s) to touching down, the take-off tick
// and the touchdown tick included, with the sim's integrator; 0 if it never lands.
inline int flight_ticks(Real vy, Real g) {
	if (vy <= 0 || g <= 0) {
		return 0;
	}
	ActorState s;
	s.vel.y = vy;
	for (int n = 1; n < 100000; ++n) {
		integrate_vertical(s, g);
		if (touched_ground(s)) {
			return n;
		}
	}
	return 0;
}

// The sprint stops (#175): walking falls back to the run (or the walk) at the
// usual deceleration, and stamina regenerates again after the regen delay (a
// free sprint, stamina_per_s 0, never held it back and restarts no delay).
// With `spend`, a Shift + W still held is used up: sprinting again takes a
// fresh SPRINT_HOLD (the stamina ran out). A move or a reaction does not spend
// it: the sprint resumes after them while Shift + W stays held (#217).
inline void end_sprint(ActorState &s, const ActorKindDef &kd, bool spend) {
	if (spend && (s.held & HELD_SPRINT)) {
		s.held |= HELD_SPRINT_SPENT;
	}
	if (s.held & HELD_SPRINTING) {
		s.held &= ~HELD_SPRINTING;
		if (kd.sprint_stamina_per_s > 0) {
			s.stamina_delay = kd.stamina_regen_delay;
		}
	}
}

// A hit that damages the actor (P6, #2149; take_damage: melee, a guard's chip, a hazard, a projectile; a fully
// blocked hit deals none) ends its sprint as a reaction does, the Shift + W held kept, and locks the sprint for the
// kind's hit_sprint_lock_frames. A kind without one (0) is untouched.
inline void lock_sprint(ActorState &s, const ActorKindDef &kd) {
	if (kd.hit_sprint_lock_frames > 0) {
		end_sprint(s, kd, false);
		s.sprint_lock = kd.hit_sprint_lock_frames;
	}
}

// A hidden level monster still asleep (#191): no hurtbox, no pushbox.
inline bool concealed(const ActorState &s) {
	return (s.level_flags & LEVEL_HIDDEN) && s.wake == WAKE_ASLEEP;
}

// Getting up from a reaction with getup_invulnerable (#587): no hurtbox for hits, hazards and projectiles, and
// no evade either (nothing touched it).
inline bool getting_up_unhittable(const GameData &data, const ActorState &s) {
	return s.react_phase == RP_GETUP && s.reaction >= 0 &&
			s.reaction < static_cast<int>(data.reactions.reactions.size()) &&
			data.reactions.reactions[s.reaction].getup_invulnerable;
}

// Projectiles (projectiles.cpp), shared with the sight query (sight.cpp, #1068): where the path p + u d of a ball
// of radius r first meets rock that blocks hits, and where it reaches the ground (taken as linear between the
// path's ends); a u past 1 when it does not.
Real enter_rock(const GameData &data, const Vec3 &p, const Vec3 &d, Real r);
Real enter_ground(const ArenaDef &arena, const Vec3 &p, const Vec3 &d, Real r);
// Paths (#194, paths.cpp). Builds the walk grid from the level and rules.paths
// (an empty grid when paths are off or the level has nothing to lay it over);
// false with err when it would be too big or a brain's pushbox too wide for it.
bool build_walk_grid(const GameData &data, WalkGrid &grid, std::string &err);
// Nothing of the level (wall segments, pillars, the ring) lies within r of the
// XZ segment from (x0, z0) to (x1, z1).
bool line_clear(const GameData &data, Real r, Real x0, Real z0, Real x1, Real z1);
// What plan_waypoint found, for path_search_test.cpp to hold it to a plain
// Dijkstra search: the path's end cell, whether it is a goal, its cost (a side
// step 10, a corner 14) and the path from the end back to the start (empty when
// the end is the start).
struct PathTrace {
	int end = -1;
	bool reached = false;
	int32_t cost = 0;
	std::vector<int32_t> path;
};
// brain_walk_to's search (#622: A*): the waypoint cell for the body s walking to
// (x, z), or -1 to walk straight at the point; parked when the target cannot be
// reached and the path ends where it stands. trace, when given, gets the path.
int plan_waypoint(const GameData &data, const ActorState &s, Real x, Real z, bool &parked, PathTrace *trace = nullptr);

// The level index (#596, level.cpp; LevelIndex in defs.h). Built by link() after the walk grid.
void build_level_index(const GameData &data, LevelIndex &index);
// The level queries through the index; each gives the full scan's result bit for bit (level_index_test.cpp
// checks them against it). collide_rock pushes the point (x, z), a pushbox of radius r, out of the wall segments
// and then the pillars, in file order (twice with walls); the ring is collide_world's. path_touches: the XZ path
// comes within r of a wall segment or pillar. rock_between: the XZ line passes within the radius of one that
// blocks hits.
// feet (#1278): the body's world height; a low wall (WallSegment::top_y) at or under it does not push it.
void collide_rock(const GameData &data, Real r, Real &x, Real &z, bool gate_open = false, Real feet = -kWallNoTop);
bool path_touches(const GameData &data, Real x0, Real z0, Real x1, Real z1, Real r, bool gate_open = false);
bool rock_between(const GameData &data, Real x0, Real z0, Real x1, Real z1, bool gate_open = false);

// An item's reach box in the level index is its line or centre grown by its radius and this, and every query's
// box grows by it too: float rounding in a distance test (well under a millimetre on a floor of a few hundred
// metres) can never find an item the index left out.
constexpr Real kIndexEps = Real(0.05);

// An inclusive box of level index cells; empty when ix1 < ix0 or iz1 < iz0.
struct IndexCells {
	int ix0 = 0;
	int iz0 = 0;
	int ix1 = -1;
	int iz1 = -1;
};

// The index cells the XZ box [x0, x1] x [z0, z1] overlaps, clipped to the grid.
IndexCells index_cells(const LevelIndex &g, Real x0, Real z0, Real x1, Real z1);

// Calls f(item) once for each item listed in a cell of q, in no set order, until f returns true; returns
// whether it did. An item is visited in the first cell of q its own cell box shares, so none twice and no
// scratch list: for tests whose answer does not depend on order.
template <class F>
bool any_item(const LevelIndex &g, const IndexCells &q, F f) {
	for (int iz = q.iz0; iz <= q.iz1; ++iz) {
		for (int ix = q.ix0; ix <= q.ix1; ++ix) {
			const int cell = iz * g.nx + ix;
			for (int32_t k = g.cell_first[cell]; k < g.cell_first[cell + 1]; ++k) {
				const int32_t item = g.items[k];
				const int32_t *box = &g.item_cells[static_cast<size_t>(item) * 4];
				if ((box[0] > q.ix0 ? box[0] : q.ix0) != ix || (box[1] > q.iz0 ? box[1] : q.iz0) != iz) {
					continue;
				}
				if (f(item)) {
					return true;
				}
			}
		}
	}
	return false;
}

// A spawn loadout's damage_permille and armour_permille (#651): in items.json's loadout_permille {min, max}, or in
// [kLoadoutPermilleMin, kLoadoutPermilleMax] without one. kMaxLoadoutPermille bounds the file's numbers (a bound,
// not a rule).
constexpr int kLoadoutPermilleMin = 0;
constexpr int kLoadoutPermilleMax = 10000;
constexpr int kMaxLoadoutPermille = 100000;

// Damage times an actor's damage_permille (#589), rounded half up in integers; 1000 leaves it as it is. The product
// is clamped into int before the cast (#651), so a huge permille never wraps a hit negative (a heal past max_hp).
inline int scale_permille(int damage, int32_t permille) {
	if (permille == 1000) {
		return damage;
	}
	const int64_t scaled = (int64_t(damage) * int64_t(permille) + 500) / 1000;
	if (scaled > int64_t(std::numeric_limits<int>::max())) {
		return std::numeric_limits<int>::max();
	}
	if (scaled < int64_t(std::numeric_limits<int>::min())) {
		return std::numeric_limits<int>::min();
	}
	return static_cast<int>(scaled);
}

// A non-negative count times a permille, rounded down, held in int32 (#1020: a floor's kill XP, the extract and death
// shares). The count and the permille are checked non-negative at load.
inline int32_t permille_down(int64_t count, int32_t permille) {
	const int64_t scaled = std::max<int64_t>(count, 0) * std::max<int32_t>(permille, 0) / 1000;
	return static_cast<int32_t>(std::min<int64_t>(scaled, std::numeric_limits<int32_t>::max()));
}

// The first move a kind's command starts, or -1 (bots.cpp, bots_raid.cpp).
inline int bound_move(const ActorKindDef &kd, int cmd) {
	const std::vector<int> &moves = kd.commands[cmd].moves;
	return moves.empty() ? -1 : moves.front();
}

// Whether `move` appears in `kd.commands[cmd].moves`.
inline bool binds_move(const ActorKindDef &kd, int cmd, int move) {
	const std::vector<int> &moves = kd.commands[cmd].moves;
	return move >= 0 && std::find(moves.begin(), moves.end(), move) != moves.end();
}

// Forgets a monster's path (#194): it walks straight until the line is blocked again.
inline void clear_path(ActorState &s) {
	s.brain_plan = 0;
	s.brain_step = 0;
	s.brain_aux = 0;
}

// A monster healed at home forgets the damage it took (#198): no share of its haul for it.
inline void forget_damage(ActorState &s) {
	for (int32_t &d : s.damage_from) {
		d = 0;
	}
}

// A 32-bit finaliser (lowbias32): every input bit moves every output bit, so neighbouring seeds start far apart
// (xorshift alone keeps close seeds close for its first draws). The rng streams of monster drops (#928) and bots
// (#1014) are seeded through it.
inline uint32_t mix32(uint32_t x) {
	x ^= x >> 16;
	x *= 0x7FEB352Du;
	x ^= x >> 15;
	x *= 0x846CA68Bu;
	x ^= x >> 16;
	return x;
}

inline uint32_t bit(int i) {
	return 1u << i;
}

// The backstab arc's test (the archer kinds' backstab, archer.cpp; skills_v2 step 7's from_behind shares it): whether the point
// (x, z) stands behind the target st, within the arc whose behind_cos (below) is given. On the target's own spot
// it is not behind.
inline Real behind_cos(int arc_deg) {
	return -det_cos(Real(arc_deg) * Real(0.5) * kPi / Real(180));
}
inline bool behind(const ActorState &st, Real x, Real z, Real cos_arc) {
	const Real dx = x - st.pos.x;
	const Real dz = z - st.pos.z;
	const Real d = std::sqrt(dx * dx + dz * dz);
	return d > 0 && dx * st.face_x + dz * st.face_z <= cos_arc * d;
}

// A projectile's or a hazard's HitPre (skills_v2 step 7, H16-H17): the target before the hit, plus the point that
// stands in for the attacker in from_behind (a projectile's impact point, a hazard's centre). The passive hooks read
// a HitPre passed with a source other than PSRC_MELEE as a HitPreAt, so those callers pass one; a blade's HitPre
// (PendingHit::pre) uses the attacker's own position.
struct HitPreAt : HitPre {
	Real at_x = 0;
	Real at_z = 0;
};

// The passive module's shared reads (skills_v2 step 7; passives.cpp defines them, passives_hooks.cpp also uses them).
// PassiveCtx: what a mod's conditions read: the actor whose mods they are (self), the other side of the hit, block or
// kill (other, -1 for none), the target as the hit was gathered (pre, only for the attacker's hit queries: a target
// condition is false without it), the point from_behind tests, and the tick being stepped.
struct PassiveCtx {
	int self = -1;
	int other = -1;
	const HitPre *pre = nullptr;
	Real from_x = 0;
	Real from_z = 0;
	int64_t now = 0;
};
int32_t passive_clamp(int64_t sum, int32_t lo, int32_t hi);
// The actor's table while it holds a learned set this life (its slot not reused since), else nullptr.
inline int hazard_source(const HazardDef &hazard) {
	return hazard.ring_max > 0 ? PSRC_HAZARD_RING : PSRC_HAZARD;
}

const PassiveTable *passive_live_table(const World &w, int actor);
// A learned node lives unless it is an upgrade whose parent's move is off the actor's live bar.
bool passive_node_live(const World &w, int actor, const PassiveTable &tb, int node);
// A mod's "moves" against the move it tests; -1 (no move) matches only "any".
bool passive_moves_match(const PassiveModDef &m, int move);
// A counter's stacks with the stack adds pending from this tick's events, up to its cap.
int32_t passive_stacks_now(const PassiveActor &pa, const PassiveTable &tb, int counter, int64_t now);
bool passive_conds_hold(const World &w, const PassiveCtx &c, const PassiveTable &tb, const PassiveModDef &m);
bool passive_guarding(const World &w, const ActorState &s); // its move's guard is enabled
PassiveCtx passive_self_ctx(const World &w, int actor);     // no other, no target, the tick being stepped

// The actor's top walking speed: the sprint while it is on (#175, over the walk mode too), else the run,
// or the walk once WALK_TOGGLE is on (#174).
inline Real full_speed(const ActorState &s, const ActorKindDef &kd) {
	if (s.held & HELD_SPRINTING) {
		return kd.sprint_speed;
	}
	return (s.held & HELD_WALK) ? kd.walk_speed : kd.run_speed;
}

inline Real ease_value(Ease e, Real u) {
	if (e == Ease::Out) {
		const Real v = Real(1) - u;
		return Real(1) - v * v;
	}
	if (e == Ease::In) {
		return u * u;
	}
	if (e == Ease::InOut) {
		return u * u * (Real(3) - Real(2) * u);
	}
	return u;
}

// Fraction of a total displacement covered on step k (1-based) of n.
inline Real ease_step(Ease e, int k, int n) {
	const Real fn = Real(n);
	return ease_value(e, Real(k) / fn) - ease_value(e, Real(k - 1) / fn);
}

// Forward unit vector for a camera yaw (yaw 0 -> -Z).
inline void yaw_forward(Real yaw, Real &fx, Real &fz) {
	fx = -det_sin(yaw);
	fz = -det_cos(yaw);
}

// A spawn's yaw in degrees: the camera yaw, the aim yaw (#1067: the same until an input gives one) and the facing.
inline void spawn_yaw(ActorState &s, Real yaw_deg) {
	s.in_yaw = yaw_deg * kPi / Real(180);
	s.in_aim_yaw = s.in_yaw;
	yaw_forward(s.in_yaw, s.face_x, s.face_z);
}

// Normalises (x, z); returns false and leaves out untouched when it is ~zero.
inline bool normalize_xz(Real x, Real z, Real &ox, Real &oz) {
	const Real l2 = x * x + z * z;
	if (l2 <= kMoveDeadZone * kMoveDeadZone) {
		return false;
	}
	const Real l = std::sqrt(l2);
	ox = x / l;
	oz = z / l;
	return true;
}

// Mid-air jump start (double_jump): preserves horizontal flight velocity, or redirects toward held movement input.
inline void air_jump_velocity(ActorState &s, const ActorKindDef &kd, const Vec3 &prev_vel) {
	Real wx = 0;
	Real wz = 0;
	rotate_by_yaw(s.in_move_x, s.in_move_z, s.in_yaw, wx, wz);
	const Real l2 = wx * wx + wz * wz;
	if (l2 > kMoveDeadZone * kMoveDeadZone) {
		const Real l = std::sqrt(l2);
		const Real cur = std::sqrt(prev_vel.x * prev_vel.x + prev_vel.z * prev_vel.z);
		const Real base = (s.held & HELD_WALK) ? kd.walk_speed : kd.run_speed;
		const Real spd = std::max(base, std::min(cur, std::max(kd.run_speed, kd.sprint_speed)));
		s.vel.x = wx / l * spd;
		s.vel.z = wz / l * spd;
	} else {
		s.vel.x = prev_vel.x;
		s.vel.z = prev_vel.z;
	}
}

// Height of an airborne attack's drop on move_frame: classic pure drop when lift/boost/min_height are 0, else vaults
// smoothly to max(move_origin.y + boost_m, min_height_m) over startup, holds to lift_frames, then eases to 0.
inline Real drop_height(const MoveDef &md, Real origin_y, int frame) {
	const DropDef &dd = md.drop;
	if (dd.lift_frames <= 0 && dd.min_height_m <= 0 && dd.boost_m <= 0) {
		const int k = frame - dd.frames.first + 1;
		const int n = dd.frames.length();
		return k >= n ? Real(0) : origin_y * (Real(1) - ease_value(dd.ease, Real(k) / Real(n)));
	}
	const Real peak_y = std::max(origin_y + dd.boost_m, dd.min_height_m);
	const int hold_end = std::min(std::max(dd.lift_frames, 1), dd.frames.last - 1);
	const int rise_end = std::min(std::max(md.startup, 1), hold_end);
	if (frame <= rise_end) {
		const Real u = Real(frame - dd.frames.first + 1) / Real(std::max(rise_end - dd.frames.first + 1, 1));
		return origin_y + (peak_y - origin_y) * ease_value(Ease::Out, u);
	}
	if (frame <= hold_end) {
		return peak_y;
	}
	const int k = frame - hold_end;
	const int n = dd.frames.last - hold_end;
	return (n <= 0 || k >= n) ? Real(0) : peak_y * (Real(1) - ease_value(dd.ease, Real(k) / Real(n)));
}

} // namespace combat::detail
