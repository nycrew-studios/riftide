// Projectiles (part 7, #593; ProjectileDef in defs.h, ProjectileState in state.h). After the hazards
// (move_effects), each live projectile flies one tick, in slot order; then each actor whose move frame advanced
// spawns its move's projectiles for that frame, in id order, so a projectile spawned on tick T first moves on
// tick T + 1. It starts at its caster's chest and flies along the caster's aim as it is on the spawn tick
// (in_aim_yaw and in_pitch, #1067): nothing homes.
//
// A tick's flight: the position moves by the velocity (gravity with the sim's vertical integrator), and the
// straight segment from where it was to where it is now meets, nearest first: rock that blocks hits (wall
// segments and pillars, as tall as the sky), the ground (ground_at), and the hurtbox capsule, widened by the
// projectile's radius, of every live actor the sides let its team hit, its caster never. Rock and the ground end
// it; an actor at the same point as rock is behind it. An invulnerable actor evades it once and it flies on; a
// raised guard facing it takes it; any other actor takes the hit. A caster whose slot was freed or reused takes
// its projectiles with it (they end as expired); a KO'd caster's fly on.
#include "combat/world.h"

#include "internal.h"

#include <algorithm>
#include <cmath>

namespace combat {

using namespace detail;

namespace {

constexpr Real kNoHit = Real(2); // a segment parameter past the end: no contact

// The first u in [0, 1] at which p + u d enters the disc of radius r round c (XZ); 0 when p is inside, kNoHit
// when it never does.
Real enter_circle(Real px, Real pz, Real dx, Real dz, Real cx, Real cz, Real r) {
	const Real fx = px - cx;
	const Real fz = pz - cz;
	const Real c = fx * fx + fz * fz - r * r;
	if (c <= 0) {
		return 0;
	}
	const Real a = dx * dx + dz * dz;
	const Real b = fx * dx + fz * dz; // half the linear term
	if (a <= 0 || b >= 0) {
		return kNoHit; // standing still, or moving away
	}
	const Real disc = b * b - a * c;
	if (disc < 0) {
		return kNoHit;
	}
	const Real u = (-b - std::sqrt(disc)) / a;
	return u <= 1 ? u : kNoHit;
}

// The same for a ball in 3D.
Real enter_ball(const Vec3 &p, const Vec3 &d, const Vec3 &c, Real r) {
	const Vec3 f = p - c;
	const Real cc = dot(f, f) - r * r;
	if (cc <= 0) {
		return 0;
	}
	const Real a = dot(d, d);
	const Real b = dot(f, d);
	if (a <= 0 || b >= 0) {
		return kNoHit;
	}
	const Real disc = b * b - a * cc;
	if (disc < 0) {
		return kNoHit;
	}
	const Real u = (-b - std::sqrt(disc)) / a;
	return u <= 1 ? u : kNoHit;
}

// The same for a wall segment widened by its radius and r (XZ): the band along the segment or a disc at either
// end, whichever the path enters first.
Real enter_wall(Real px, Real pz, Real dx, Real dz, const WallSegment &w, Real r) {
	const Real reach = w.radius + r;
	Real best = std::min(enter_circle(px, pz, dx, dz, w.ax, w.az, reach), enter_circle(px, pz, dx, dz, w.bx, w.bz, reach));
	const Real ex = w.bx - w.ax;
	const Real ez = w.bz - w.az;
	const Real len = std::sqrt(ex * ex + ez * ez);
	if (!(len > 0)) {
		return best;
	}
	const Real tx = ex / len; // along the segment
	const Real tz = ez / len;
	const Real ps = (px - w.ax) * tx + (pz - w.az) * tz;
	const Real ph = (pz - w.az) * tx - (px - w.ax) * tz; // across it
	const Real ds = dx * tx + dz * tz;
	const Real dh = dz * tx - dx * tz;
	if (ph >= -reach && ph <= reach) {
		return ps >= 0 && ps <= len ? 0 : best; // inside the band, or beside it (only the end discs)
	}
	if ((ph > 0 && dh >= 0) || (ph < 0 && dh <= 0)) {
		return best; // moving along or away from the band's near side
	}
	const Real u = ((ph > 0 ? reach : -reach) - ph) / dh;
	if (u <= 1) {
		const Real s = ps + u * ds;
		if (s >= 0 && s <= len) {
			best = std::min(best, u);
		}
	}
	return best;
}

// The same for an upright capsule (axis at cx, cz from height y0 to y1, radius r): its side or a ball at either
// end, whichever the path enters first.
Real enter_capsule(const Vec3 &p, const Vec3 &d, Real cx, Real cz, Real y0, Real y1, Real r) {
	Real best = std::min(enter_ball(p, d, Vec3{cx, y0, cz}, r), enter_ball(p, d, Vec3{cx, y1, cz}, r));
	const Real u = enter_circle(p.x, p.z, d.x, d.z, cx, cz, r);
	if (u <= 1) {
		const Real y = p.y + d.y * u;
		if (y >= y0 && y <= y1) {
			best = std::min(best, u);
		}
	}
	return best;
}

} // namespace

namespace detail {

// Where the path p + u d (a ball of radius r) first meets rock that blocks hits; kNoHit for none. Through the
// level index when it is built; the nearest contact is the same whatever order the items come in.
Real enter_rock(const GameData &data, const Vec3 &p, const Vec3 &d, Real r) {
	const ArenaDef &arena = data.arena;
	if (!arena.blocks_hits) {
		return kNoHit;
	}
	const int32_t n = static_cast<int32_t>(arena.segments.size());
	Real best = kNoHit;
	const auto visit = [&](int32_t k) {
		if (k < n) {
			const WallSegment &w = arena.segments[k];
			if (w.blocks_hits) {
				best = std::min(best, enter_wall(p.x, p.z, d.x, d.z, w, r));
			}
		} else {
			const PillarDef &c = arena.pillars[k - n];
			if (c.blocks_hits) {
				best = std::min(best, enter_circle(p.x, p.z, d.x, d.z, c.x, c.z, c.radius + r));
			}
		}
		return false; // every item in reach
	};
	const LevelIndex &g = data.level_index;
	if (g.built) {
		const Real grow = r + kIndexEps;
		any_item(g,
				index_cells(g, std::min(p.x, p.x + d.x) - grow, std::min(p.z, p.z + d.z) - grow,
						std::max(p.x, p.x + d.x) + grow, std::max(p.z, p.z + d.z) + grow),
				visit);
		return best;
	}
	const int32_t n_items = n + static_cast<int32_t>(arena.pillars.size());
	for (int32_t k = 0; k < n_items; ++k) {
		visit(k);
	}
	return best;
}

// Where the path p + u d (a ball of radius r) reaches the ground; kNoHit when its end is still above it. The
// height over the ground is taken as linear along the tick's segment.
Real enter_ground(const ArenaDef &arena, const Vec3 &p, const Vec3 &d, Real r) {
	const Real h1 = p.y + d.y - r - arena.ground_at(p.x + d.x, p.z + d.z);
	if (h1 > 0) {
		return kNoHit;
	}
	const Real h0 = p.y - r - arena.ground_at(p.x, p.z);
	if (h0 <= 0) {
		return 0;
	}
	return h0 / (h0 - h1);
}

} // namespace detail

Real World::enter_terrain_rock(const Vec3 &from, const Vec3 &delta, Real radius) const {
	Real stop = enter_rock(data_, from, delta, radius);
	for (int index = 0; index < static_cast<int>(objectives_level_.doors.size()); ++index) {
		WallSegment wall;
		if (door_wall(index, wall)) {
			stop = std::min(stop, enter_wall(from.x, from.z, delta.x, delta.z, wall, radius));
		}
	}
	return stop;
}

namespace {

struct Contact {
	Real u;
	int target;
};

} // namespace

void World::projectile_effects(uint64_t t) {
	for (int p = 0; p < kMaxProjectiles; ++p) {
		if (state_.projectiles[p].active) {
			fly_projectile(p, t);
		}
	}
	for (int i = 0; i < state_.actor_count; ++i) {
		const ActorState &s = state_.actors[i];
		if (!s.active || s.ko || s.move < 0 || !s.frame_advanced) {
			continue;
		}
		const MoveDef &md = data_.moves[s.move];
		for (size_t d = 0; d < md.projectiles.size(); ++d) {
			if (md.projectiles[d].frame == s.move_frame) {
				spawn_projectile(i, md.projectiles[d], static_cast<int>(d), t);
			}
		}
	}
}

void World::spawn_projectile(int i, const ProjectileDef &pd, int def, uint64_t t) {
	int slot = -1;
	for (int p = 0; p < kMaxProjectiles; ++p) {
		if (!state_.projectiles[p].active) {
			slot = p;
			break;
		}
	}
	if (slot < 0) {
		return; // every slot taken: it is dropped
	}
	const ActorState &s = state_.actors[i];
	const MoveDef &md = data_.moves[s.move];
	const Real scale = data_.kinds[s.kind].scale;
	const Real yaw = s.in_aim_yaw + pd.yaw_deg * (kPi / Real(180));
	const Real pitch = std::min(kMaxPitch, std::max(-kMaxPitch, s.in_pitch + pd.pitch_deg * (kPi / Real(180))));
	Real fx = 0;
	Real fz = 0;
	yaw_forward(yaw, fx, fz);
	const Real rx = -fz;
	const Real rz = fx;
	const Real level = det_cos(pitch);
	const Real up = det_sin(pitch);
	ProjectileState &pr = state_.projectiles[slot];
	pr = ProjectileState{};
	pr.active = 1;
	pr.owner = i;
	pr.owner_generation = s.generation;
	pr.team = s.team;
	pr.basic_target = s.basic_target;
	pr.basic_generation = s.basic_generation;
	pr.move = s.move;
	pr.cast = s.casts;
	pr.def = def;
	const Real forward = pd.from_forward_m * scale;
	const Real right = pd.right_m * scale;
	pr.pos = Vec3{s.pos.x + fx * forward + rx * right,
			s.pos.y + data_.arena.ground_at(s.pos.x, s.pos.z) + pd.from_height_m * scale,
			s.pos.z + fz * forward + rz * right};
	pr.vel = Vec3{fx * level * pd.speed_mps, up * pd.speed_mps, fz * level * pd.speed_mps};
	pr.ticks_left = pd.lifetime_frames;
	if (md.charge.enabled) {
		pr.flags = ((s.charge_level + 1) & 0xF) << 16;
	}
	Event e = make_event(t, EV_PROJECTILE, i, -1, s.move, slot, def);
	e.x = pr.pos.x;
	e.z = pr.pos.z;
	emit(e);
}

void World::fly_projectile(int slot, uint64_t t) {
	ProjectileState &pr = state_.projectiles[slot];
	if (pr.move < 0 || pr.move >= static_cast<int>(data_.moves.size()) ||
			pr.def >= static_cast<int>(data_.moves[pr.move].projectiles.size()) || !valid_actor(pr.owner) ||
			state_.actors[pr.owner].generation != pr.owner_generation) {
		end_projectile(slot, PROJ_END_EXPIRED, -1, pr.pos, t); // the data changed under it, or its caster left
		return;
	}
	const ProjectileDef &pd = data_.moves[pr.move].projectiles[pr.def];
	const Vec3 from = pr.pos;
	if (pr.basic_target) {
		const int target = pr.basic_target - 1;
		const ActorState &o = state_.actors[target];
		if (!o.active || o.ko || o.generation != pr.basic_generation || concealed(o) || o.team == pr.team) {
			end_projectile(slot, PROJ_END_EXPIRED, -1, from, t);
			return;
		}
		const Real height = data_.arena.ground_at(o.pos.x, o.pos.z) + o.pos.y +
				data_.kinds[o.kind].hurt_height * Real(0.5);
		const Vec3 delta{o.pos.x - from.x, height - from.y, o.pos.z - from.z};
		const Real len = std::sqrt(delta.x * delta.x + delta.y * delta.y + delta.z * delta.z);
		if (len > kMoveDeadZone) pr.vel = delta * (pd.speed_mps / len);
	}
	pr.pos.x += pr.vel.x * kDt;
	pr.pos.z += pr.vel.z * kDt;
	pr.pos.y += pr.vel.y * kDt - Real(0.5) * pd.gravity * kDt * kDt;
	pr.vel.y -= pd.gravity * kDt;
	const Vec3 d = pr.pos - from;

	// Rock or the ground: where the flight stops this tick.
	Real stop = kNoHit;
	int stop_detail = PROJ_END_ROCK;
	const Real rock = enter_terrain_rock(from, d, pd.radius);
	if (rock < stop) {
		stop = rock;
	}
	const Real ground = enter_ground(data_.arena, from, d, pd.radius);
	if (ground < stop) {
		stop = ground;
		stop_detail = PROJ_END_GROUND;
	}

	// The actors in its path before that, nearest first (ties: the lower id).
	Contact contacts[kMaxActors];
	int n = 0;
	const Real min_x = std::min(from.x, pr.pos.x);
	const Real max_x = std::max(from.x, pr.pos.x);
	const Real min_z = std::min(from.z, pr.pos.z);
	const Real max_z = std::max(from.z, pr.pos.z);
	for (int tg = 0; tg < state_.actor_count; ++tg) {
		if (pr.basic_target && tg + 1 != pr.basic_target) continue;
		const ActorState &st = state_.actors[tg];
		if (tg == pr.owner || !st.active || st.ko || concealed(st) || getting_up_unhittable(data_, st) ||
				!data_.sides.rows[SidesDef::relation_of(pr.team, st.team)].hits) {
			continue; // no hurtbox, or the sides let it pass (#586): no hit, no evade
		}
		const ActorKindDef &kd = data_.kinds[st.kind];
		const Real reach = kd.hurt_radius + pd.radius;
		if (st.pos.x < min_x - reach || st.pos.x > max_x + reach || st.pos.z < min_z - reach || st.pos.z > max_z + reach) {
			continue;
		}
		const Real feet = st.pos.y + data_.arena.ground_at(st.pos.x, st.pos.z);
		const Real u = enter_capsule(from, d, st.pos.x, st.pos.z, feet + kd.hurt_bottom(), feet + kd.hurt_height - kd.hurt_radius,
				reach);
		if (u >= stop) {
			continue; // behind the rock or the ground (at the same point too), or out of reach
		}
		int k = n++;
		while (k > 0 && contacts[k - 1].u > u) {
			contacts[k] = contacts[k - 1];
			--k;
		}
		contacts[k] = Contact{u, tg};
	}
	for (int k = 0; k < n; ++k) {
		const Real u = contacts[k].u;
		if (projectile_meets(slot, contacts[k].target, from + d * u, t)) {
			return;
		}
	}
	if (stop <= 1) {
		end_projectile(slot, stop_detail, -1, from + d * stop, t);
		return;
	}
	if (--pr.ticks_left <= 0) {
		end_projectile(slot, PROJ_END_EXPIRED, -1, pr.pos, t);
	}
}

// A projectile reaches an actor's capsule at `at`. Returns true when it ended there. An invulnerable actor evades it
// once: ProjectileState::flags holds the last actor that evaded it, + 1, so a dodge it stays inside for a few ticks,
// or that moves onto it, is one evade.
bool World::projectile_meets(int slot, int target, const Vec3 &at, uint64_t t) {
	const ProjectileState pr = state_.projectiles[slot];
	const MoveDef &md = data_.moves[pr.move];
	const ProjectileDef &pd = md.projectiles[pr.def];
	ActorState &so = state_.actors[pr.owner];
	if (pd.hit_group >= 0 && pd.hit_group < kMaxHitGroups && so.hit_mask[pd.hit_group].test(target)) {
		return false; // already hit by this volley/piercing shot: never register duplicate damage
	}
	ActorState &st = state_.actors[target];
	const int evaded_slot = pr.flags & 0xFF;
	if (invulnerable(target)) {
		if (evaded_slot != target + 1) {
			state_.projectiles[slot].flags = (pr.flags & ~0xFF) | ((target + 1) & 0xFF);
			++st.stats.dodges_landed;
			Event e = make_event(t, EV_EVADE, target, pr.owner, pr.move);
			e.projectile = slot;
			e.x = at.x;
			e.z = at.z;
			emit(e);
		}
		if (pr.basic_target) {
			end_projectile(slot, PROJ_END_EXPIRED, target, at, t);
			return true;
		}
		return false; // it flies on
	}
	// The combat stance (#497): a hit dealt, taken or blocked keeps both sides in combat.
	// skills_v2 step 7 (H16): the target as the projectile meets it, the impact point standing in for the caster.
	HitPreAt pre;
	static_cast<HitPre &>(pre) = hit_pre(target);
	pre.at_x = at.x;
	pre.at_z = at.z;
	enter_combat(pr.owner, t);
	enter_combat(target, t);
	Real charge_mult = Real(1);
	int proj_reaction = pd.reaction;
	int hitstop = pd.hitstop >= 0 ? pd.hitstop : data_.reactions.reactions[pd.reaction].hitstop;
	const int encoded_lv = (pr.flags >> 16) & 0xF;
	if (md.charge.enabled && encoded_lv > 0 && encoded_lv - 1 < static_cast<int>(md.charge.levels.size())) {
		const ChargeLevelDef &lv = md.charge.levels[encoded_lv - 1];
		charge_mult = lv.damage_mult;
		hitstop = lv.hitstop;
		if (lv.reaction >= 0) {
			proj_reaction = lv.reaction;
		}
	}
	// The caster's multipliers as a blade's hit takes them (#214, #589, v1's phase), then Sharpshooter, then sides (#586).
	int damage = static_cast<int>(Real(pd.damage) * charge_mult * data_.kinds[so.kind].damage_mult + Real(0.5));
	damage = scale_permille(damage, power_permille(pr.owner, pr.move)); // #1336: only the moves it powers
	damage = scale_permille(damage, archer_projectile_bonus_permille(pr.owner, at, t));
	damage = scale_permille(damage, passive_damage_permille(pr.owner, target, pr.move, PSRC_PROJECTILE, pre));
	const bool heavy_or_charge = md.charge.enabled || detail::binds_move(data_.kinds[so.kind], CMD_GUARD, pr.move);
	damage = scale_permille(damage, phase1_attack_damage_permille(pr.owner, target, pr.move, false, heavy_or_charge));
	if (so.brain_phase > 0) {
		damage = static_cast<int>(Real(damage) * phase_damage_mult(so) + Real(0.5));
	}
	damage = static_cast<int>(
			Real(damage) * data_.sides.rows[SidesDef::relation_of(pr.team, st.team)].damage_mult + Real(0.5));
	if (guard_hit(pr.owner, target, pr.move, damage, hitstop, t, &at)) {
		end_projectile(slot, PROJ_END_ACTOR, target, at, t); // the guard took it (#492): no damage, no reaction
		return true;
	}
	if (pd.hit_group >= 0 && pd.hit_group < kMaxHitGroups) {
		so.hit_mask[pd.hit_group].set(target);
	}
	damage = scale_permille(damage, st.armour_permille); // #591: the target's armour, after the guard
	damage = scale_permille(damage, passive_taken_permille(target, pr.owner, pr.move, PSRC_PROJECTILE, pre));
	damage = scale_permille(damage, phase1_taken_permille(target));
	phase1_on_hit_landed(pr.owner, target, pr.move, false, heavy_or_charge, t);

	int reaction = kind_reaction(target, passive_reaction(pr.owner, target, pr.move, proj_reaction, PSRC_PROJECTILE, pre));
	int detail = HIT_NORMAL;
	if (is_down(target)) {
		detail = HIT_DOWNED; // #836: the pool drains; no reaction, no knockback
		reaction = -1;
	} else if (st.react_phase == RP_DOWN || st.react_phase == RP_GETUP || st.react_phase == RP_KD_AIR) {
		detail = HIT_DOWN;
	} else if (st.control_immune > 0) {
		detail = HIT_ARMOR; // the control limit (#587)
	} else if (st.react_phase == RP_AIR) {
		detail = HIT_JUGGLE;
	} else if (armoured(target, reaction)) {
		detail = HIT_ARMOR; // poise, the move's armour, passive armour_frames (H14)
	}
	if (detail == HIT_NORMAL && stagger_limited(target, reaction)) {
		detail = HIT_ARMOR; // #2147: the stagger limiter's cooldown
	}
	const int cc_step = detail == HIT_NORMAL ? cc_return_step(target, pr.owner, pr.cast, reaction) : 0; // #2212
	const int cc_reaction = reaction;
	if (cc_step >= data_.reactions.returns.refuse_from && cc_step > 0) {
		detail = HIT_ARMOR;
	}
	const bool had_control = st.react_phase == RP_NONE;
	if (take_damage(pr.owner, target, damage, t) && st.react_phase != RP_AIR && st.react_phase != RP_KD_AIR &&
			st.react_phase != RP_DOWN) {
		detail = HIT_NORMAL; // the killing hit (#208): the kind's death reaction
		reaction = data_.kinds[st.kind].death_reaction;
	}
	so.stats.damage_dealt += damage;
	++so.stats.hits_landed;
	st.stats.damage_taken += damage;
	++st.stats.hits_taken;
	st.combo = had_control ? 1 : st.combo + 1;
	so.stats.max_combo = std::max(so.stats.max_combo, st.combo);
	impact_pause(st, reaction, detail, hitstop);
	Real dir_x = st.face_x * Real(-1);
	Real dir_z = st.face_z * Real(-1);
	normalize_xz(pr.vel.x, pr.vel.z, dir_x, dir_z); // pushed along its flight; straight down: backwards
	if (detail == HIT_NORMAL && reaction >= 0) {
		begin_reaction(target, reaction, dir_x, dir_z);
		if (cc_step == 2 && reaction == cc_reaction) {
			shorten_reaction(target, data_.reactions.returns.second_permille); // #2212
		}
	} else if (detail == HIT_JUGGLE) {
		juggle_hit(target, reaction, dir_x, dir_z);
	}
	count_stagger(target, reaction, detail); // #2147
	count_cc_return(target, pr.owner, pr.cast, reaction, detail); // #2212
	Event e = make_event(t, EV_HIT, pr.owner, target, pr.move, damage, hitstop, reaction, detail);
	e.projectile = slot;
	e.x = at.x;
	e.z = at.z;
	e.hit.combo = st.combo;
	e.hit.stun = -1;
	emit(e);
	if (data_.kinds[so.kind].player && st.wake == WAKE_ASLEEP) {
		wake_group(target, pr.owner, t); // a player's projectile wakes the pack, as a blade does (#226)
	}
	if (pd.pierce_count > 0) {
		const int pierced = ((pr.flags >> 8) & 0xFF) + 1;
		state_.projectiles[slot].flags = (pr.flags & ~0xFF00) | ((pierced & 0xFF) << 8);
		if (pierced <= pd.pierce_count) {
			return false; // Piercing Arrow continues through up to pierce_count targets
		}
	}
	end_projectile(slot, PROJ_END_ACTOR, target, at, t);
	return true;
}

void World::end_projectile(int slot, int detail, int other, Vec3 at, uint64_t t) {
	const ProjectileState pr = state_.projectiles[slot];
	state_.projectiles[slot] = ProjectileState{};
	Event e = make_event(t, EV_PROJECTILE_END, pr.owner, other, pr.move, slot, 0, -1, detail);
	e.x = at.x;
	e.z = at.z;
	emit(e);
}

} // namespace combat
