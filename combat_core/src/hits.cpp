// Hit detection and resolution. Hits are gathered against the state after
// movement and before any hit applies, then applied in actor order, so two
// attacks that connect on the same tick trade. Rock between attacker and
// target blocks a hit (#187, level.cpp).
#include "combat/world.h"

#include "combat/geometry.h"
#include "internal.h"

#include <algorithm>
#include <cmath>

namespace combat {

using namespace detail;

namespace {

// In `reaction`, or in one that counts as it (#2212: a stun counts as a stagger).
bool in_reaction(const ActorState &s, int reaction, const std::vector<ReactionDef> &defs) {
	return s.react_phase != RP_NONE && s.reaction >= 0 &&
			(s.reaction == reaction || defs[static_cast<size_t>(s.reaction)].counts_as == reaction);
}

Vec3 local_to_world(const ActorState &s, Vec3 l) {
	// local [right, up, forward]; right = (-face_z, face_x)
	return Vec3{s.pos.x - s.face_z * l.x + s.face_x * l.z, s.pos.y + l.y, s.pos.z + s.face_x * l.x + s.face_z * l.z};
}

// The per-hit frame data line (events.h): read after the hit applied, so the
// target's reaction and combo are this hit's.
HitFrameData frame_data(const MoveDef &md, int frame, int held, int level, const ActorState &target, bool slide) {
	HitFrameData d;
	d.frame = frame;
	d.startup = md.startup;
	d.active = md.active;
	d.recovery = md.recovery;
	d.held = held;
	d.level = level;
	d.combo = target.combo;
	for (int f = frame + 1; f <= md.total() && d.cancel == 0; ++f) {
		for (const CancelDef &c : md.cancel) {
			if (c.frames.contains(f)) {
				d.cancel = f;
				break;
			}
		}
	}
	if (md.move_cancel > frame) {
		d.move_cancel = md.move_cancel;
	}
	// A slide that started on this hit: control returns L + 1 ticks after the hit-stop.
	if (slide) {
		d.stun = target.react_len;
		d.advantage = d.stun + 1 + frame - (md.total() + 1);
		if (d.cancel > 0) {
			d.cancel_advantage = d.stun + 1 + frame - d.cancel;
		}
		if (d.move_cancel > 0) {
			d.move_cancel_advantage = d.stun + 1 + frame - d.move_cancel;
		}
	}
	return d;
}

} // namespace

bool shapes_overlap(const WorldShape &hit, const WorldShape &hurt) {
	const Capsule hurt_cap{hurt.a, hurt.b, hurt.radius};
	if (hit.shape == Shape::Arc) {
		Arc arc;
		arc.base = hit.a;
		arc.top = hit.b.y;
		arc.inner = hit.inner;
		arc.outer = hit.radius;
		arc.forward_x = hit.forward.x;
		arc.forward_z = hit.forward.z;
		arc.from_r = hit.edge_from.x;
		arc.from_f = hit.edge_from.z;
		arc.to_r = hit.edge_to.x;
		arc.to_f = hit.edge_to.z;
		arc.span_deg = hit.angle_to - hit.angle_from;
		return overlap(arc, hurt_cap); // hurtboxes are vertical capsules
	}
	if (hit.shape == Shape::Sphere) {
		return overlap(Sphere{hit.a, hit.radius}, hurt_cap);
	}
	return overlap(Capsule{hit.a, hit.b, hit.radius}, hurt_cap);
}

WorldShape World::hitbox_world(int actor, const ActorState &s, const HitboxDef &h) const {
	// #214: the kind's scale sizes its moves' hitboxes (an arc's reach and
	// height band; its angles stay).
	const Real k = reach_scale(actor, s.move); // skills_v2 step 7 (H15): times the move's reach_permille
	WorldShape w;
	w.shape = h.shape;
	w.a = local_to_world(s, Vec3{h.a.x * k, h.a.y * k, h.a.z * k});
	w.b = local_to_world(s, Vec3{h.b.x * k, h.b.y * k, h.b.z * k});
	const Real ground = data_.arena.ground_at(s.pos.x, s.pos.z); // pos.y is above the ground: world heights here
	w.a.y += ground;
	w.b.y += ground;
	w.radius = h.radius * k;
	w.group = h.group;
	w.active = h.frames.contains(s.move_frame);
	if (h.shape == Shape::Arc) {
		w.inner = h.inner * k;
		w.angle_from = h.angle_from;
		w.angle_to = h.angle_to;
		w.forward = Vec3{s.face_x, 0, s.face_z};
		w.edge_from = Vec3{h.from_r, 0, h.from_f};
		w.edge_to = Vec3{h.to_r, 0, h.to_f};
	}
	return w;
}

WorldShape World::hurtbox(int actor) const {
	WorldShape w;
	if (!valid_actor(actor)) {
		return w;
	}
	const ActorState &s = state_.actors[actor];
	const ActorKindDef &kd = data_.kinds[s.kind];
	w.shape = Shape::Capsule;
	w.radius = kd.hurt_radius;
	const Real feet = s.pos.y + data_.arena.ground_at(s.pos.x, s.pos.z);
	w.a = Vec3{s.pos.x, feet + kd.hurt_radius, s.pos.z};
	w.b = Vec3{s.pos.x, feet + kd.hurt_height - kd.hurt_radius, s.pos.z};
	// A KO'd body (#208), a hidden sleeper (#191) or a get-up that can't be hit (#587) has none.
	w.active = !s.ko && !concealed(s) && !getting_up_unhittable(data_, s) && !invulnerable(actor);
	return w;
}

void World::hitboxes(int actor, std::vector<WorldShape> &out) const {
	out.clear();
	if (!valid_actor(actor)) {
		return;
	}
	const ActorState &s = state_.actors[actor];
	if (s.move < 0) {
		return;
	}
	for (const HitboxDef &h : data_.moves[s.move].hitboxes) {
		out.push_back(hitbox_world(actor, s, h));
	}
}

bool World::take_damage(int attacker, int target, int damage, uint64_t t) {
	if (warded(target)) {
		// #1215: the sleeping boss in its ward (ward.cpp) takes no damage from a hit, a hazard or a projectile.
		emit(make_event(t, EV_WARDED, target, attacker, valid_actor(attacker) ? state_.actors[attacker].move : -1));
		return false;
	}
	ActorState &st = state_.actors[target];
	if (damage > 0) {
		lock_sprint(st, data_.kinds[st.kind]); // P6 (#2149): no sprint for a while after a damaging hit
	}
	if (damage > 0 && st.move >= 0) {
		// A damaging hit in the windup loses the swing's heal (#493); the swing goes on unless it reacts.
		const HealDef &hd = data_.moves[st.move].heal;
		if (hd.enabled && hd.interrupt_on_damage && st.move_frame < hd.frame) {
			st.heal_lost = 1;
		}
	}
	if (data_.kinds[st.kind].infinite_hp) {
		return false;
	}
	int killer = attacker;
	if (is_down(target)) {
		killer = down_killer(target, attacker); // #981: the kill is the downer's, whoever finishes
		if (!drain_down(attacker, target, damage, t)) {
			return false; // #836: the pool drains; the hit that empties it is the KO below
		}
	} else {
		const int32_t slot = state_.actors[attacker].player_slot;
		if (slot >= 0) {
			st.damage_from[slot] += std::min(damage, st.hp); // contribution (#198): only the health it took
		}
		st.hp = std::max(0, st.hp - damage);
		if (st.hp > 0) {
			return false;
		}
		if (in_raid(st)) {
			go_down(target, attacker, t); // #836, #926: in a raid every player goes down first, solo too
			return true;
		}
	}
	st.ko = 1;
	if (st.level_spawn >= 0 && st.level_spawn == data_.arena.keeper_spawn) {
		state_.keeper_defeated = 1;
	}
	st.ko_frames = 0;
	for (BufferedCommand &b : st.buffer) {
		b = BufferedCommand{};
	}
	clear_hazards_of(target); // v1: a fallen monster's flares go out with it
	emit(make_event(t, EV_KO, target, killer));
	award_haul(target, t);
	return true;
}

bool World::would_hit(int actor, int move, Real slack) const {
	if (!valid_actor(actor) || move < 0 || move >= static_cast<int>(data_.moves.size())) {
		return false;
	}
	const MoveDef &md = data_.moves[move];
	int last = 0;
	for (const HitboxDef &h : md.hitboxes) {
		last = std::max(last, h.frames.last);
	}
	// The actor as it would stand on each frame of the move: carried by the move's own root motion (no carry,
	// no steering), facing where it faces now.
	ActorState s = state_.actors[actor];
	s.move = move;
	const Real scale = root_motion_scale(actor, move);
	for (int f = 1; f <= last; ++f) {
		const Vec3 d = root_motion_delta(md, f, s.face_x, s.face_z, 0, scale);
		s.pos.x += d.x;
		s.pos.z += d.z;
		s.move_frame = f;
		for (const HitboxDef &h : md.hitboxes) {
			if (!h.frames.contains(f)) {
				continue;
			}
			const WorldShape hit = hitbox_world(actor, s, h);
			for (int tg = 0; tg < state_.actor_count; ++tg) {
				// A KO'd body (#208), a hidden sleeper (#191) or a get-up (#587, #638) has no hurtbox, as in
				// check_hits; a squadmate is never hit (#586). Dodge frames still count: an evade, not a miss.
				const ActorState &st = state_.actors[tg];
				if (tg == actor || !st.active || (st.hp <= 0 && !is_down(tg)) || concealed(st) ||
						getting_up_unhittable(data_, st) || !relation(actor, tg).hits ||
						(is_down(tg) && !data_.kinds[s.kind].player)) { // #926: as check_hits
					continue;
				}
				WorldShape hurt = hurtbox(tg);
				hurt.radius += slack;
				if (shapes_overlap(hit, hurt)) {
					return true;
				}
			}
		}
	}
	return false;
}

// The guard (#492, GuardDef): a hit on a target whose guard is up and faces
// the attacker within its arc: blocked for stamina, with a pushback, or, when
// the stamina cannot pay, the guard breaks into break_reaction for
// break_stagger_frames. No parry (P2a, docs/research/skill-loadout.md 8.2).
// A guard with chip_permille (the Assassin's dagger guard, skill-loadout.md 3)
// lets that share of a blocked hit through to health, after armour; the
// stamina pays only for the rest.
// Both sides take the hit's hit-stop. An unblockable move lands as if there
// were no guard. v1: a vs_guard "break" move breaks the guard whatever the
// stamina (Hiran's boss's guard breakers). The events' x / z: the contact point.
bool World::guard_hit(int attacker, int target, int move, int damage, int hitstop, uint64_t t, const Vec3 *from) {
	const MoveDef &md = data_.moves[move];
	ActorState &sa = state_.actors[attacker];
	ActorState &st = state_.actors[target];
	if (md.vs_guard == VsGuard::Unblockable || st.move < 0 || st.react_phase != RP_NONE) {
		return false;
	}
	const GuardDef &g = data_.moves[st.move].guard;
	if (!g.enabled || st.move_frame < g.from_frame || st.move_frame > g.hold_frame) {
		return false;
	}
	// Toward the attacker (a projectile, #593: toward it); on top of each other counts as in front.
	const Vec3 &src = from != nullptr ? *from : sa.pos;
	Real dx = st.face_x;
	Real dz = st.face_z;
	normalize_xz(src.x - st.pos.x, src.z - st.pos.z, dx, dz);
	if (dx * st.face_x + dz * st.face_z < g.cos_half) {
		return false; // from behind: it lands
	}
	if (from == nullptr) {
		sa.freeze = std::max(sa.freeze, hitstop); // a projectile's caster is elsewhere: only the blocker holds
	}
	st.freeze = std::max(st.freeze, hitstop);
	// Where the blade met the guard, for the presentation (v1).
	const auto at_contact = [&](Event e) {
		e.x = static_cast<float>(st.pos.x + dx * Real(0.45));
		e.z = static_cast<float>(st.pos.z + dz * Real(0.45));
		return e;
	};

	const bool breaks = md.vs_guard == VsGuard::Break;
	const ActorKindDef &kd = data_.kinds[st.kind];
	const int chip = breaks ? 0 : scale_permille(damage, g.chip_permille);
	const Real cost = Real(damage - chip) * g.stamina_per_damage * guard_cost_factor(target, attacker, move); // #1338; skills_v2 step 7 (H18)
	st.stamina_delay = kd.stamina_regen_delay;
	const bool exhausted = st.stamina < cost;
	const Real saved = !breaks && exhausted ? save_guard(target, t) : Real(0);
	if (breaks || (exhausted && saved == 0)) {
		st.stamina = 0;
		if (st.control_immune > 0) {
			// The control limit (#587) refuses the break's stagger: the guard is spent, the blocker keeps control.
			st.move = -1;
			st.move_frame = 0;
			st.frame_advanced = 0;
			emit(at_contact(make_event(t, EV_GUARD_BREAK, target, attacker, move, 0, hitstop, -1)));
			return true;
		}
		const int reaction = breaks
				? passive_reaction(attacker, target, move, g.break_reaction, from ? PSRC_PROJECTILE : PSRC_MELEE, hit_pre(target))
				: g.break_reaction;
		begin_reaction(target, reaction, -dx, -dz);
		if (reaction == g.break_reaction) {
			st.react_len = g.break_stagger_frames;
			st.kb_len = std::min(st.kb_len, st.react_len);
		}
		emit(at_contact(make_event(t, EV_GUARD_BREAK, target, attacker, move, st.react_len, hitstop, reaction)));
		return true;
	}
	const Real spent = saved > 0 ? std::max(Real(0), st.stamina - saved) : cost;
	st.stamina = saved > 0 ? saved : st.stamina - cost;
	st.stamina_delay = guard_stamina_regen_delay(target);
	st.kb_dir_x = -dx;
	st.kb_dir_z = -dz;
	st.kb_dist = g.pushback_m;
	st.kb_len = g.pushback_m > 0 ? g.pushback_frames : 0;
	st.kb_frame = 0;
	emit(at_contact(make_event(t, EV_BLOCKED, target, attacker, move, static_cast<int32_t>(std::ceil(spent)), hitstop)));
	if (chip > 0) {
		guard_chip(attacker, target, scale_permille(chip, st.armour_permille), -dx, -dz, t);
	}
	return true;
}

// The share of a blocked hit a guard lets through (GuardDef::chip_permille): health and the damage stats, not a
// hit (no reaction, no combo); a chip that empties the health is the killing hit, the kind's death reaction.
void World::guard_chip(int attacker, int target, int chip, Real dir_x, Real dir_z, uint64_t t) {
	ActorState &st = state_.actors[target];
	state_.actors[attacker].stats.damage_dealt += chip;
	st.stats.damage_taken += chip;
	if (take_damage(attacker, target, chip, t)) {
		begin_reaction(target, data_.kinds[st.kind].death_reaction, dir_x, dir_z);
	}
}

void World::resolve_hits(uint64_t t) {
	// At most one hit per attacker, hitbox group and target a tick (hit_mask);
	// a member list, so 32 actors (#187) cost no stack and no allocation once warm.
	hits_.clear();
	for (int a = 0; a < state_.actor_count; ++a) {
		ActorState &sa = state_.actors[a];
		// Only on ticks the move frame advanced: a frozen or holding attacker does not hit.
		if (!sa.active || sa.move < 0 || !sa.frame_advanced) {
			continue;
		}
		const MoveDef &md = data_.moves[sa.move];
		for (const HitboxDef &h : md.hitboxes) {
			if (!h.frames.contains(sa.move_frame)) {
				continue;
			}
			const WorldShape hit = hitbox_world(a, sa, h);
			for (int tg = 0; tg < state_.actor_count; ++tg) {
				if (tg == a || !state_.actors[tg].active || state_.actors[tg].ko || concealed(state_.actors[tg]) ||
						getting_up_unhittable(data_, state_.actors[tg]) || sa.hit_mask[h.group].test(tg)) {
					continue; // KO'd (#208), a hidden sleeper (#191) or getting up (#587): no hurtbox, no hit, no evade
				}
				ActorState &st = state_.actors[tg];
				if (!relation(a, tg).hits) {
					continue; // the sides (#586): the swing passes through, no evade, no hit-stop
				}
				if (is_down(tg) && !data_.kinds[sa.kind].player) {
					continue; // #926: a monster's swing passes a down player; only a player's finishes it
				}
				if (!shapes_overlap(hit, hurtbox(tg)) || rock_between(sa.pos, st.pos)) {
					continue; // rock between them takes the hit, and no evade either (#187)
				}
				if (invulnerable(tg)) {
					if (!sa.evade_mask.test(tg)) {
						sa.evade_mask.set(tg);
						++st.stats.dodges_landed;
						emit(make_event(t, EV_EVADE, tg, a, sa.move));
					}
					continue;
				}
				sa.hit_mask[h.group].set(tg);
				hits_.push_back(PendingHit{a, tg, sa.move, sa.charge_level, sa.move_frame,
						md.charge.enabled ? sa.charge_frames : 0,
						md.target_bonus.enabled && in_reaction(st, md.target_bonus.reaction, data_.reactions.reactions), h.reaction, hit_pre(tg)});
			}
		}
	}
	for (const PendingHit &h : hits_) {
		ActorState &sa = state_.actors[h.attacker];
		ActorState &st = state_.actors[h.target];
		const MoveDef &md = data_.moves[h.move];
		if (st.ko) {
			continue; // an earlier hit this tick KO'd it (#208)
		}
		// The combat stance (#497): a hit dealt, taken, blocked or parried keeps both sides in combat.
		enter_combat(h.attacker, t);
		enter_combat(h.target, t);

		int reaction = md.reaction;
		int damage = md.damage;
		int hitstop = md.hitstop;
		int lvl = -1;
		if (md.charge.enabled && !md.charge.levels.empty()) {
			lvl = std::min(std::max(h.charge_level, 0), static_cast<int>(md.charge.levels.size()) - 1);
			const ChargeLevelDef &cl = md.charge.levels[lvl];
			damage = static_cast<int>(Real(md.damage) * cl.damage_mult + Real(0.5));
			hitstop = cl.hitstop;
			reaction = cl.reaction;
		}
		if (h.hitbox_reaction >= 0) {
			reaction = h.hitbox_reaction; // #440: a hitbox's own reaction wins over the move's and the level's
		}
		reaction = passive_reaction(h.attacker, h.target, h.move, reaction, PSRC_MELEE, h.pre); // skills_v2 step 7 (H11)
		if (h.bonus) {
			damage = static_cast<int>(Real(damage) * md.target_bonus.damage_mult + Real(0.5));
		}
		// #214: the attacker's kind multiplies every hit it lands; v1: so does its brain phase.
		damage = static_cast<int>(Real(damage) * data_.kinds[sa.kind].damage_mult + Real(0.5));
		damage = scale_permille(damage, power_permille(h.attacker, h.move)); // #589, #591; #1336: only the moves it powers
		damage = scale_permille(damage, archer_melee_bonus_permille(h.attacker, h.target));
		damage = scale_permille(damage, passive_damage_permille(h.attacker, h.target, h.move, PSRC_MELEE, h.pre)); // H12
		if (sa.brain_phase > 0) {
			damage = static_cast<int>(Real(damage) * phase_damage_mult(sa) + Real(0.5));
		}
		// The sides (#586), after every other multiplier; the guard pays for this damage too.
		damage = static_cast<int>(Real(damage) * relation(h.attacker, h.target).damage_mult + Real(0.5));
		if (hitstop < 0) {
			hitstop = reaction >= 0 ? data_.reactions.reactions[reaction].hitstop : 0;
		}
		reaction = kind_reaction(h.target, reaction); // the kind's stagger_permille 0: the hit-stop stays
		if (guard_hit(h.attacker, h.target, h.move, damage, hitstop, t)) {
			continue; // the guard took it (#492): no damage, no reaction, no hit
		}
		damage = scale_permille(damage, st.armour_permille); // #591: the target's armour, after the guard
		damage = scale_permille(damage, passive_taken_permille(h.target, h.attacker, h.move, PSRC_MELEE, h.pre)); // H13

		int detail = HIT_NORMAL;
		if (is_down(h.target)) {
			detail = HIT_DOWNED; // #836: the pool drains; no reaction, no knockback
			reaction = -1;
		} else if (st.react_phase == RP_DOWN || st.react_phase == RP_GETUP || st.react_phase == RP_KD_AIR) {
			detail = HIT_DOWN;
		} else if (st.control_immune > 0) {
			detail = HIT_ARMOR; // the control limit (#587): no reaction, no juggle lift; the one under way plays out
		} else if (st.react_phase == RP_AIR) {
			detail = HIT_JUGGLE;
		} else if (armoured(h.target, reaction)) {
			detail = HIT_ARMOR; // v1: the kind's poise, the move's armour; skills_v2 step 7 (H14): armour_frames
		}
		if (detail == HIT_NORMAL && stagger_limited(h.target, reaction)) {
			detail = HIT_ARMOR; // #2147: the stagger limiter's cooldown, the same read as poise
		}
		// #2212: crowd control's diminishing returns; the second cast holds shorter, a later one starts nothing.
		const int cc_step = detail == HIT_NORMAL ? cc_return_step(h.target, h.attacker, state_.actors[h.attacker].casts, reaction) : 0;
		const int cc_reaction = reaction;
		if (cc_step >= data_.reactions.returns.refuse_from && cc_step > 0) {
			detail = HIT_ARMOR;
		}

		const bool had_control = st.react_phase == RP_NONE;
		if (take_damage(h.attacker, h.target, damage, t)) {
			// The killing hit (#208) becomes the kind's death reaction (a
			// knockdown), over armor and a get-up too; an airborne target falls
			// first, and one already in a knockdown arc or down stays in it.
			// Either way it lies down for good (advance_reaction), or until a
			// revive when the hit put it down (#836).
			if (st.react_phase != RP_AIR && st.react_phase != RP_KD_AIR && st.react_phase != RP_DOWN) {
				detail = HIT_NORMAL;
				reaction = data_.kinds[st.kind].death_reaction;
			}
		}
		sa.stats.damage_dealt += damage;
		++sa.stats.hits_landed;
		st.stats.damage_taken += damage;
		++st.stats.hits_taken;
		st.combo = had_control ? 1 : st.combo + 1;
		sa.stats.max_combo = std::max(sa.stats.max_combo, st.combo);
		sa.freeze = std::max(sa.freeze, hitstop);
		st.freeze = std::max(st.freeze, hitstop);

		// Every hit pushes radially (#290 Q4); the attacker's facing when both stand on one spot.
		Real dx = sa.face_x;
		Real dz = sa.face_z;
		normalize_xz(st.pos.x - sa.pos.x, st.pos.z - sa.pos.z, dx, dz);
		if (detail == HIT_NORMAL && reaction >= 0) {
			begin_reaction(h.target, reaction, dx, dz);
			if (cc_step == 2 && reaction == cc_reaction) {
				shorten_reaction(h.target, data_.reactions.returns.second_permille); // #2212
			}
		} else if (detail == HIT_JUGGLE) {
			juggle_hit(h.target, reaction, dx, dz);
		}
		count_stagger(h.target, reaction, detail); // #2147
		count_cc_return(h.target, h.attacker, state_.actors[h.attacker].casts, reaction, detail); // #2212

		Event e = make_event(t, EV_HIT, h.attacker, h.target, h.move, damage, hitstop, reaction, detail);
		e.hit = frame_data(md, h.frame, h.held, lvl, st,
				detail == HIT_NORMAL && reaction >= 0 && st.react_phase == RP_SLIDE);
		emit(e);
		// #226: a player's hit on a sleeping level monster wakes its group, with the
		// attacker as the target, so a pack cannot be picked off from outside its room.
		if (st.wake == WAKE_ASLEEP && data_.kinds[sa.kind].player) {
			wake_group(h.target, h.attacker, t);
		}
	}
}

} // namespace combat
