// Move effects on frames (v1): hazards. After the hits of the tick
// (resolve_hits), live hazards count down and burst, then every actor whose
// move frame advanced this tick spawns the hazards its move lists for that
// frame, in id order (a move's heal is #493's, World::heal in advance_move). A hazard spawned on tick T with fuse F bursts on
// tick T + F: it hits every live actor the sides let its owner hit (#586; by
// default a monster's every player, a player's spell every monster), whose
// hurtbox reaches its circle in XZ, unless a dodge's i-frames cover it (event
// evade). Hazards are never blocked: a guard does not cover them. Nothing homes
// (#594): a monster's centre is its brain target on the spawn tick, a player's
// ground-aimed spell lands where its aim meets the ground (ground_aim below).
#include "combat/world.h"

#include "internal.h"

#include <algorithm>
#include <cmath>

namespace combat {

using namespace detail;

namespace {

int32_t radius_mm(Real r) {
	return static_cast<int32_t>(r * Real(1000) + Real(0.5));
}

// The ground aim's march along the ray (#594): every step it checks the ground under the ray, and the crossing
// is refined linearly within the step (exact on flat ground and on one ramp).
constexpr Real kAimStepM = Real(0.25);
// Halvings of the rock pull-back: the centre ends within aim_max_m / 2^12 (3 mm at 12 m) of the rock's near side.
constexpr int kAimRockHalvings = 12;

// Where the aim of actor s (in_aim_yaw, in_pitch) from from_height_m above its feet meets the ground, at most
// aim_max_m from it in XZ (aimed level or up: at aim_max_m), pulled back toward it to the near side of rock that
// blocks hits. XZ only: a hazard's centre is on the ground.
void ground_aim(const GameData &data, const ActorState &s, const HazardDef &hd, Real &cx, Real &cz, bool gate_open) {
	Real fx = 0;
	Real fz = 0;
	yaw_forward(s.in_aim_yaw, fx, fz);
	const Real level = det_cos(s.in_pitch); // > 0: the pitch is clamped short of straight down (kMaxPitch)
	const Real rise = det_sin(s.in_pitch) / level; // metres up per metre along the ground
	const ArenaDef &arena = data.arena;
	const Real eye = s.pos.y + arena.ground_at(s.pos.x, s.pos.z) + hd.from_height_m * data.kinds[s.kind].scale;
	// The ray's height over the ground r metres out (XZ).
	const auto above = [&](Real r) { return eye + rise * r - arena.ground_at(s.pos.x + fx * r, s.pos.z + fz * r); };
	Real reach = hd.aim_max_m;
	if (s.cast_aim.mode == 2) {
		const Real dx = s.cast_aim.x - s.pos.x;
		const Real dz = s.cast_aim.z - s.pos.z;
		const Real distance = std::sqrt(dx * dx + dz * dz);
		reach = std::min(distance, hd.aim_max_m);
		if (distance > 0) {
			fx = dx / distance;
			fz = dz / distance;
		}
	}
	Real prev_r = 0;
	Real prev_h = above(0); // from_height_m > 0 (the loader): the ray starts above the ground
	const int n = static_cast<int>(std::ceil(hd.aim_max_m / kAimStepM));
	for (int k = 1; s.cast_aim.mode != 2 && k <= n; ++k) {
		const Real r = std::min(hd.aim_max_m, Real(k) * kAimStepM);
		const Real h = above(r);
		if (h <= 0) {
			reach = prev_r + (r - prev_r) * prev_h / (prev_h - h);
			break;
		}
		prev_r = r;
		prev_h = h;
	}
	cx = s.pos.x + fx * reach;
	cz = s.pos.z + fz * reach;
	if (!rock_between(data, s.pos.x, s.pos.z, cx, cz, gate_open)) {
		return;
	}
	// The longest clear line toward the point: a longer line holds a shorter one, so the block is monotone.
	Real lo = 0;
	Real hi = reach;
	for (int k = 0; k < kAimRockHalvings; ++k) {
		const Real mid = (lo + hi) * Real(0.5);
		if (rock_between(data, s.pos.x, s.pos.z, s.pos.x + fx * mid, s.pos.z + fz * mid, gate_open)) {
			hi = mid;
		} else {
			lo = mid;
		}
	}
	cx = s.pos.x + fx * lo;
	cz = s.pos.z + fz * lo;
}

} // namespace

void World::move_effects(uint64_t t) {
	update_hazards(t);
	for (int i = 0; i < state_.actor_count; ++i) {
		ActorState &s = state_.actors[i];
		if (!s.active || s.ko || s.move < 0 || !s.frame_advanced) {
			continue;
		}
		const MoveDef &md = data_.moves[s.move];
		for (size_t d = 0; d < md.hazards.size(); ++d) {
			if (md.hazards[d].frame == s.move_frame) {
				spawn_hazards(i, md.hazards[d], static_cast<int>(d), t);
			}
		}
	}
}

void World::spawn_hazards(int i, const HazardDef &hd, int def, uint64_t t) {
	ActorState &s = state_.actors[i];
	Real cx = s.pos.x;
	Real cz = s.pos.z;
	if (data_.kinds[s.kind].brain.enabled) {
		if (valid_actor(s.brain_target) && !state_.actors[s.brain_target].ko) {
			cx = state_.actors[s.brain_target].pos.x; // a monster's: on its target
			cz = state_.actors[s.brain_target].pos.z;
		}
	} else if (hd.aim_ground) {
		ground_aim(data_, s, hd, cx, cz, state_.keeper_defeated != 0); // a player's spell: where it aims (#594)
	}
	const int fuse = hd.fuse_frames;
	// One draw for the start angle, one per hazard for its distance; none when every hazard sits on the target.
	const bool rolled = hd.ring_max > 0;
	const Real start = rolled ? rng_unit(s) * Real(2) * kPi : Real(0);
	for (int k = 0; k < hd.count; ++k) {
		Real x = cx;
		Real z = cz;
		if (rolled) {
			const Real dist = hd.ring_min + (hd.ring_max - hd.ring_min) * rng_unit(s);
			const Real ang = start + Real(2) * kPi * Real(k) / Real(hd.count);
			x += det_sin(ang) * dist;
			z += det_cos(ang) * dist;
		}
		int slot = -1;
		for (int h = 0; h < kMaxHazards; ++h) {
			if (!state_.hazards[h].active) {
				slot = h;
				break;
			}
		}
		if (slot < 0) {
			continue; // every slot taken: this one is dropped
		}
		HazardState &hz = state_.hazards[slot];
		hz = HazardState{};
		hz.active = 1;
		hz.owner = i;
		hz.move = s.move;
		hz.cast = s.casts;
		hz.def = def;
		hz.x = x;
		hz.z = z;
		hz.fuse_left = fuse;
		hz.fuse_total = fuse;
		hz.from_x = s.pos.x;
		hz.from_z = s.pos.z;
		Event e;
		e.tick = t;
		e.type = EV_HAZARD;
		e.actor = i;
		e.move = s.move;
		e.value = fuse;
		e.value2 = slot;
		e.detail = radius_mm(hazard_radius(hz));
		e.x = x;
		e.z = z;
		emit(e);
	}
}

void World::update_hazards(uint64_t t) {
	for (int h = 0; h < kMaxHazards; ++h) {
		HazardState &hz = state_.hazards[h];
		if (!hz.active) {
			continue;
		}
		if (--hz.fuse_left <= 0) {
			burst_hazard(h, t);
		}
	}
}

void World::burst_hazard(int slot, uint64_t t) {
	const HazardState hz = state_.hazards[slot];
	state_.hazards[slot] = HazardState{};
	if (hz.move < 0 || hz.move >= static_cast<int>(data_.moves.size()) ||
			hz.def >= static_cast<int>(data_.moves[hz.move].hazards.size()) || !valid_actor(hz.owner)) {
		return; // the data changed under it (a reload): it goes out
	}
	const HazardDef &hd = data_.moves[hz.move].hazards[hz.def];
	const ActorState &owner = state_.actors[hz.owner];
	int damage = static_cast<int>(Real(hd.damage) * data_.kinds[owner.kind].damage_mult + Real(0.5));
	damage = scale_permille(damage, power_permille(hz.owner, hz.move)); // #589; #1336: only the moves it powers
	if (owner.brain_phase > 0) {
		damage = static_cast<int>(Real(damage) * phase_damage_mult(owner) + Real(0.5));
	}
	const int hitstop = hd.hitstop >= 0 ? hd.hitstop : data_.reactions.reactions[hd.reaction].hitstop;
	const bool wakes = data_.kinds[owner.kind].player; // a player's: it wakes a pack (#226)
	const Real radius = hazard_radius(hz);
	int hit_count = 0;
	for (int tg = 0; tg < state_.actor_count; ++tg) {
		ActorState &st = state_.actors[tg];
		if (tg == hz.owner || !st.active || st.ko || concealed(st) || getting_up_unhittable(data_, st) ||
				!relation(hz.owner, tg).hits) {
			continue; // getting up (#587): no hurtbox, no hit, no evade
		}
		const Real dx = st.pos.x - hz.x;
		const Real dz = st.pos.z - hz.z;
		const Real reach = radius + data_.kinds[st.kind].hurt_radius;
		if (dx * dx + dz * dz > reach * reach) {
			continue;
		}
		if (invulnerable(tg)) {
			++st.stats.dodges_landed;
			Event e;
			e.tick = t;
			e.type = EV_EVADE;
			e.actor = tg;
			e.other = hz.owner;
			e.move = hz.move;
			e.hazard = slot;
			emit(e);
			continue;
		}
		++hit_count;
		// skills_v2 step 7 (H17): the target before this hit, the hazard's centre standing in for its owner.
		HitPreAt pre;
		static_cast<HitPre &>(pre) = hit_pre(tg);
		pre.at_x = hz.x;
		pre.at_z = hz.z;
		int dealt = scale_permille(damage, passive_damage_permille(hz.owner, tg, hz.move, hazard_source(hd), pre));
		const bool heavy_or_charge = data_.moves[hz.move].charge.enabled;
		dealt = scale_permille(dealt, phase1_attack_damage_permille(hz.owner, tg, hz.move, false, heavy_or_charge));
		dealt = static_cast<int>(Real(dealt) * relation(hz.owner, tg).damage_mult + Real(0.5)); // #586
		dealt = scale_permille(dealt, st.armour_permille);                                      // #591: armour
		dealt = scale_permille(dealt, passive_taken_permille(tg, hz.owner, hz.move, hazard_source(hd), pre));
		dealt = scale_permille(dealt, phase1_taken_permille(tg));
		int reaction = kind_reaction(tg, passive_reaction(hz.owner, tg, hz.move, hd.reaction, hazard_source(hd), pre));
		int detail = HIT_NORMAL;
		if (is_down(tg)) {
			detail = HIT_DOWNED; // #836: the pool drains; no reaction, no knockback
			reaction = -1;
		} else if (st.react_phase == RP_DOWN || st.react_phase == RP_GETUP || st.react_phase == RP_KD_AIR) {
			detail = HIT_DOWN;
		} else if (st.control_immune > 0) {
			detail = HIT_ARMOR; // the control limit (#587)
		} else if (st.react_phase == RP_AIR) {
			detail = HIT_JUGGLE;
		} else if (armoured(tg, reaction)) {
			detail = HIT_ARMOR; // poise, the move's armour, passive armour_frames (H14)
		}
		if (detail == HIT_NORMAL && stagger_limited(tg, reaction)) {
			detail = HIT_ARMOR; // #2147: the stagger limiter's cooldown
		}
		const int cc_step = detail == HIT_NORMAL ? cc_return_step(tg, hz.owner, hz.cast, reaction) : 0; // #2212
		const int cc_reaction = reaction;
		if (cc_step >= data_.reactions.returns.refuse_from && cc_step > 0) {
			detail = HIT_ARMOR;
		}
		const bool had_control = st.react_phase == RP_NONE;
		if (take_damage(hz.owner, tg, dealt, t) && st.react_phase != RP_AIR && st.react_phase != RP_KD_AIR &&
				st.react_phase != RP_DOWN) {
			detail = HIT_NORMAL;
			reaction = data_.kinds[st.kind].death_reaction;
		}
		ActorState &so = state_.actors[hz.owner];
		so.stats.damage_dealt += dealt;
		++so.stats.hits_landed;
		st.stats.damage_taken += dealt;
		++st.stats.hits_taken;
		st.combo = had_control ? 1 : st.combo + 1;
		so.stats.max_combo = std::max(so.stats.max_combo, st.combo);
		impact_pause(st, reaction, detail, hitstop);
		Real dir_x = st.face_x * Real(-1);
		Real dir_z = st.face_z * Real(-1);
		normalize_xz(dx, dz, dir_x, dir_z); // pushed out from the centre; on the centre, backwards
		if (detail == HIT_NORMAL && reaction >= 0) {
			begin_reaction(tg, reaction, dir_x, dir_z);
			if (cc_step == 2 && reaction == cc_reaction) {
				shorten_reaction(tg, data_.reactions.returns.second_permille); // #2212
			}
		} else if (detail == HIT_JUGGLE) {
			juggle_hit(tg, reaction, dir_x, dir_z);
		}
		count_stagger(tg, reaction, detail); // #2147
		count_cc_return(tg, hz.owner, hz.cast, reaction, detail); // #2212
		Event e;
		e.tick = t;
		e.type = EV_HIT;
		e.actor = hz.owner;
		e.other = tg;
		e.move = hz.move;
		e.value = dealt;
		e.value2 = hitstop;
		e.reaction = reaction;
		e.detail = detail;
		e.hazard = slot;
		e.x = hz.x;
		e.z = hz.z;
		e.hit.combo = st.combo;
		e.hit.stun = -1;
		emit(e);
		if (wakes && st.wake == WAKE_ASLEEP) {
			wake_group(tg, hz.owner, t); // a spell wakes the pack, as a blade does (#226)
		}
	}
	Event e;
	e.tick = t;
	e.type = EV_HAZARD_BURST;
	e.actor = hz.owner;
	e.move = hz.move;
	e.value = hit_count;
	e.value2 = slot;
	e.detail = radius_mm(radius);
	e.x = hz.x;
	e.z = hz.z;
	emit(e);
}

void World::clear_hazards_of(int owner) {
	for (HazardState &hz : state_.hazards) {
		if (hz.active && hz.owner == owner) {
			hz = HazardState{};
		}
	}
}

} // namespace combat
