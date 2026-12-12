// The monster brain (#212): "a simple monster or elite that simply walks at you
// and attacks you continuously" (Pablo, 2026-11-03). It drives any kind with a
// `brain` block in poses/actors.json through the same inputs as the player (a
// move vector, a camera yaw and commands), written into the actor's pending
// input for this tick before apply_inputs; they replace any script input for
// that actor. Every distance, weight and timer is data; the states are code:
//   Idle   (no live player kind within sight_m): stands still, sends nothing.
//   Chase  (free, a target): runs at it, round rock on a path when the straight
//          line is blocked (#194, paths.cpp); beyond melee_m it rolls an attack
//          every roll_every_frames free ticks while the line is clear, within
//          melee_m it stops and rolls on every free tick.
//   Attack (its move or a reaction is running): no commands, so it never uses
//          its moves' cancels; it holds the direction at the target only inside
//          the running move's steer window.
// A roll picks one attack by weight over the whole list and sends its command
// only if the distance is inside its range_m and its move is off cooldown. A
// downed target (knockdown arc, down, get-up) gets no rolls: the brain walks to
// melee_m and waits. Rolls draw from the actor's rng, one draw per roll, actors
// in id order. brain_timer is the roll countdown, brain_target the target id
// (-1 for none); brain_plan, brain_step and brain_aux hold its path (#194).
//
// Level monsters (#191, World::spawn_level) add two states and a pass that runs
// before the brains, for every level monster whether its kind has a brain or not:
//   Sleep  (wake WAKE_ASLEEP): stands still, sends nothing, picks no target. A
//          live player inside its home room, or inside its group's wake box
//          when the group has one, wakes its whole group (the asleep, live
//          level monsters with the same home room and group) with that player
//          as their target: event pack_woke. The lowest player id wins. A
//          player's hit on it wakes its group the same way, at the attacker
//          (#226, hits.cpp).
//   Awake  (WAKE_AWAKE): Chase and Attack above, at the player who woke it
//          only, wherever it is (no sight_m), out of its room and between
//          rooms on the room graph (paths.cpp). Unless no_leash, a kind with a
//          brain gives up when it has not seen that player for
//          leash.lost_sight_frames ticks in a row (#1275: within leash.sight_m,
//          on its storey, no wall or rock on the line; a KO'd or down target
//          is never seen; sight is re-tested every leash.sight_every_ticks
//          ticks, so it gives up up to that many ticks late), or when it is
//          more than leash.radius_m from its spawn point: event leashed.
//   Home   (WAKE_HOME): sends no commands; on free ticks it walks to its spawn
//          point (straight, or on a path round rock, #194), and within
//          leash.arrive_m it heals to max_hp, forgets who hurt it (#198) and sleeps.
// The leash numbers are poses/dungeon/rules.json's.
// Terrain M32 adds Wander (wander.h): a sleeping level monster whose spawn has a route walks it, and wakes when it
// sees a player rather than when one enters its room.
// v1 adds two optional blocks to the brain: `phases` (below a health fraction
// the brain enters the next phase: event phase, an armoured transition move on
// its next free tick, then that phase's attacks, roll interval and damage) and
// `keep_m` (a ranged kind backs away inside its min and closes in beyond its
// max, rolling on its timer wherever it stands).
#include "combat/world.h"

#include "internal.h"

#include <algorithm>
#include <cmath>

namespace combat {

using namespace detail;

void World::run_brains(uint64_t t) {
	wake_and_leash(t);
	for (int i = 0; i < state_.actor_count; ++i) {
		const ActorState &s = state_.actors[i];
		if (!s.active || s.ko || !data_.kinds[s.kind].brain.enabled) {
			continue;
		}
		PendingInput *p = pending_for(i, t);
		if (p == nullptr) {
			continue;
		}
		// The brain's input replaces any script input; a debug forced reaction stays.
		p->has_move = true;
		p->move_x = 0;
		p->move_z = 0;
		p->yaw = s.in_yaw;
		p->commands = 0;
		p->forced_move = -1;
		brain_tick(i, *p, t);
	}
}

// Brain phases (v1): every phase whose hp_below the actor's health fell under,
// in order, the first time: event phase; the last one's transition move waits
// for the next free tick (brain_pending).
void World::check_phase(int i, uint64_t t) {
	ActorState &s = state_.actors[i];
	const BrainDef &bd = data_.kinds[s.kind].brain;
	while (s.brain_phase < static_cast<int>(bd.phases.size()) &&
			Real(s.hp) < bd.phases[s.brain_phase].hp_below * Real(s.max_hp)) {
		const BrainPhaseDef &ph = bd.phases[s.brain_phase];
		++s.brain_phase;
		s.brain_pending = ph.transition_move >= 0 ? 1 : 0;
		s.brain_timer = 0;
		Event e;
		e.tick = t;
		e.type = EV_PHASE;
		e.actor = i;
		e.value = s.brain_phase;
		emit(e);
	}
}

// The attack list, its total weight and the roll interval of the actor's phase.
const std::vector<BrainAttackDef> &World::brain_attacks(const ActorState &s, int &total_weight, int &roll_every) const {
	const BrainDef &bd = data_.kinds[s.kind].brain;
	if (s.brain_phase > 0 && s.brain_phase <= static_cast<int>(bd.phases.size())) {
		const BrainPhaseDef &ph = bd.phases[s.brain_phase - 1];
		total_weight = ph.total_weight;
		roll_every = ph.roll_every_frames;
		return ph.attacks;
	}
	total_weight = bd.total_weight;
	roll_every = bd.roll_every_frames;
	return bd.attacks;
}

Real World::phase_damage_mult(const ActorState &s) const {
	const BrainDef &bd = data_.kinds[s.kind].brain;
	if (s.brain_phase > 0 && s.brain_phase <= static_cast<int>(bd.phases.size())) {
		return bd.phases[s.brain_phase - 1].damage_mult;
	}
	return 1;
}

// Kiting (v1, keep_m), beyond melee_m: straight away from the target inside
// keep_min, at it (on a path round rock) beyond keep_max, standing and looking
// at it between.
void World::brain_keep(int i, const ActorState &ts, Real dist, PendingInput &in) {
	ActorState &s = state_.actors[i];
	const BrainDef &bd = data_.kinds[s.kind].brain;
	if (dist > bd.keep_max) {
		brain_walk_to(i, ts.pos.x, ts.pos.z);
		return;
	}
	clear_path(s);
	if (dist < bd.keep_min) {
		Real ax = 0;
		Real az = 1;
		normalize_xz(s.pos.x - ts.pos.x, s.pos.z - ts.pos.z, ax, az);
		steer_toward(i, s.pos.x + ax * Real(4), s.pos.z + az * Real(4));
		return;
	}
	steer_toward(i, ts.pos.x, ts.pos.z);
	in.move_x = 0;
	in.move_z = 0;
}

void World::wake_and_leash(uint64_t t) {
	const LeashDef &leash = data_.rules.leash;
	for (int i = 0; i < state_.actor_count; ++i) {
		ActorState &s = state_.actors[i];
		if (!s.active || s.ko || s.wake == WAKE_NONE) {
			continue;
		}
		if (s.wake == WAKE_ASLEEP) {
			const int player = own_aggro() ? aggro_waker(i, t) // #2216: by its own sight or wake box
					: wanders(i)           ? wander_sighted(i, t) // terrain M32: a wanderer sees
										   : waking_player(i);
			if (player >= 0) {
				wake_group(i, player, t);
			}
			continue;
		}
		if (s.wake != WAKE_AWAKE || (s.level_flags & LEVEL_NO_LEASH) || !data_.kinds[s.kind].brain.enabled) {
			continue;
		}
		// Sight (#1275), tested on the ticks where (tick + slot) % sight_every_ticks is 0 and kept between them:
		// leash_frames is 0 while the last test saw the target and counts on from it while it did not. A KO'd or down
		// (#926) target counts as gone on every tick, as does one that left the world.
		const bool gone =
				!valid_actor(s.leash_target) || state_.actors[s.leash_target].ko || is_down(s.leash_target);
		const uint64_t every = static_cast<uint64_t>(std::max(1, leash.sight_every_ticks)); // 0: no rules loaded
		const bool test = (t + static_cast<uint64_t>(i)) % every == 0;
		const bool lost = gone || (test ? !sees(i, s.leash_target) : s.leash_frames > 0);
		s.leash_frames = lost ? (s.leash_frames < INT32_MAX ? s.leash_frames + 1 : s.leash_frames) : 0;
		const Real dx = s.pos.x - s.home_x;
		const Real dz = s.pos.z - s.home_z;
		int reason = -1;
		if (s.leash_frames >= leash.lost_sight_frames) {
			reason = LEASH_LOST_SIGHT;
		} else if (dx * dx + dz * dz > leash.radius_m * leash.radius_m) {
			reason = LEASH_RADIUS;
		}
		if (reason < 0) {
			continue;
		}
		s.wake = WAKE_HOME;
		s.leash_target = -1;
		s.leash_frames = 0;
		emit(make_event(t, EV_LEASHED, i, -1, -1, s.home_room, 0, -1, reason));
	}
}

// The leash's line of sight (#1275): the target stands on the actor's storey (#739: storeys lie side by side in
// the plane, so a spot on another storey can be near in x and z), within leash.sight_m on the ground plane, and
// no wall or rock that blocks hits lies on the line between them (rock_between: low walls, #1278, do not; a
// level without walls blocks nothing). Walls stand floor to ceiling, so the line from its head to the target's
// chest is the ground-plane line.
bool World::sees(int actor, int target) const {
	const ActorState &s = state_.actors[actor];
	const ActorState &ts = state_.actors[target];
	const StoreysDef &storeys = traversal_def_.storeys;
	if (storeys.storey_at(s.pos.x) != storeys.storey_at(ts.pos.x)) {
		return false;
	}
	const Real dx = ts.pos.x - s.pos.x;
	const Real dz = ts.pos.z - s.pos.z;
	const Real sight = data_.rules.leash.sight_m;
	if (dx * dx + dz * dz > sight * sight) {
		return false;
	}
	if (s.team > 0 && actor_revealed_by_flare(s.team, target)) {
		return true;
	}
	if (camo_hides(actor, target, data_.kinds[s.kind].brain.sight_m)) {
		return false;
	}
	if (raid_.gadgets_ever != 0) {
		Vec3 blocked;
		const Real gy = ground_at(s.pos.x, s.pos.z);
		const Real tgy = ground_at(ts.pos.x, ts.pos.z);
		return sight_clear_with_gadgets(
				s.pos.x, gy + s.pos.y + Real(1.0), s.pos.z,
				ts.pos.x, tgy + ts.pos.y + Real(1.0), ts.pos.z,
				Real(0.05), blocked);
	}
	return !rock_between(s.pos, ts.pos);
}

bool World::signal_sight(int viewer, int target) const {
	if (viewer == target || !valid_actor(viewer) || !valid_actor(target)) {
		return false;
	}
	const ActorState &from = state_.actors[viewer];
	const ActorState &to = state_.actors[target];
	return !from.ko && !to.ko && !hidden(target) && sees(viewer, target);
}

// The lowest-id live actor the sides let it target (#586: by default a player)
// inside the sleeping monster's home room, or inside its group's wake box when
// the group has one; -1 for none.
int World::waking_player(int actor) const {
	const ActorState &s = state_.actors[actor];
	const std::vector<LevelSpawnDef> &spawns = data_.arena.spawns;
	const LevelSpawnDef *sp =
			(s.level_spawn >= 0 && s.level_spawn < static_cast<int>(spawns.size())) ? &spawns[s.level_spawn] : nullptr;
	for (int j = 0; j < state_.actor_count; ++j) {
		const ActorState &o = state_.actors[j];
		if (j == actor || !o.active || o.ko || data_.kinds[o.kind].structure || is_down(j) || !relation(actor, j).brain_targets ||
				camo_hides(actor, j, data_.kinds[s.kind].brain.sight_m)) {
			continue; // #926: a down player wakes nobody; a hidden one passes by
		}
		const bool inside = (sp != nullptr && sp->has_wake)
				? (o.pos.x >= sp->wake_min_x && o.pos.x <= sp->wake_max_x && o.pos.z >= sp->wake_min_z &&
						  o.pos.z <= sp->wake_max_z)
				: room_at(o.pos.x, o.pos.z) == s.home_room;
		if (inside) {
			return j;
		}
	}
	return -1;
}

// Wakes every asleep, live level monster of the actor's group (its own
// included) with `player` as the target, and sends one pack_woke; none when
// nobody woke (#226: a hit that KO'd a lone sleeper).
void World::wake_group(int actor, int player, uint64_t t) {
	const int room = state_.actors[actor].home_room;
	const int group = state_.actors[actor].level_group;
	int woke = 0;
	for (int k = 0; k < state_.actor_count; ++k) {
		ActorState &m = state_.actors[k];
		if (!m.active || m.ko || m.wake != WAKE_ASLEEP || m.home_room != room || m.level_group != group || warded(k) ||
				!aggro_wakes_with(actor, k)) {
			continue; // #1215: the warded boss sleeps on until the bell; #2216: only a clear pack wakes together
		}
		m.wake = WAKE_AWAKE;
		m.leash_target = player;
		m.leash_frames = 0;
		++woke;
	}
	if (woke == 0) {
		return;
	}
	emit(make_event(t, EV_PACK_WOKE, actor, player, -1, room, group));
}

void World::brain_tick(int i, PendingInput &in, uint64_t t) {
	ActorState &s = state_.actors[i];
	const BrainDef &bd = data_.kinds[s.kind].brain;
	check_phase(i, t);
	if (wanders(i)) { // terrain M32 (wander.cpp): it walks its route while it sleeps
		wander_tick(i, in);
		return;
	}
	wander_woke(i);
	if (s.wake == WAKE_ASLEEP) {
		s.brain_target = -1;
		s.brain_state = BRAIN_SLEEP;
		return;
	}
	if (s.wake == WAKE_HOME) {
		s.brain_target = -1;
		brain_home(i);
		return;
	}
	const int target = brain_pick_target(i);
	s.brain_target = target;
	if (s.wake == WAKE_AWAKE && target >= 0 && target != s.leash_target) {
		s.leash_target = target; // #836, #926: its leash target went down; it fights a standing one now
		s.leash_frames = 0;
	}
	if (s.brain_pending && frees_this_tick(s)) {
		// The phase's transition move (v1) takes the first free tick, facing the target if it has one.
		in.forced_move = bd.phases[s.brain_phase - 1].transition_move;
		s.brain_state = BRAIN_ATTACK;
		clear_path(s);
		if (target >= 0) {
			steer_toward(i, state_.actors[target].pos.x, state_.actors[target].pos.z);
		}
		return;
	}
	if (target < 0) {
		s.brain_state = BRAIN_IDLE;
		return;
	}
	const ActorState &ts = state_.actors[target];
	if (!frees_this_tick(s)) {
		s.brain_state = (s.move >= 0 || s.react_phase != RP_NONE) ? BRAIN_ATTACK : BRAIN_CHASE;
		if (s.move >= 0 && s.react_phase == RP_NONE) {
			// The frame this tick will show (advance_move runs before steer()).
			const SteerDef &st = data_.moves[s.move].steer;
			if (st.enabled && st.frames.contains(s.move_frame + 1)) {
				steer_toward(i, ts.pos.x, ts.pos.z);
			}
		}
		return;
	}
	s.brain_state = BRAIN_CHASE;
	const Real dx = ts.pos.x - s.pos.x;
	const Real dz = ts.pos.z - s.pos.z;
	const Real dist = std::sqrt(dx * dx + dz * dz);
	// Nothing rolls at a body knocked down (a down player, #926, is never its target).
	const bool downed = ts.react_phase == RP_KD_AIR || ts.react_phase == RP_DOWN || ts.react_phase == RP_GETUP;
	int total_weight = 0;
	int roll_every = 0;
	brain_attacks(s, total_weight, roll_every);
	if (bd.keep && dist > bd.melee_m) {
		// Kiting (v1): it keeps its distance and rolls on the timer wherever it stands, with the line clear.
		brain_keep(i, ts, dist, in);
		if (downed || rock_between(s.pos, ts.pos)) {
			return;
		}
		if (s.brain_timer > 0) {
			--s.brain_timer;
		}
		if (s.brain_timer > 0) {
			return;
		}
		s.brain_timer = roll_every;
	} else if (dist > bd.melee_m) {
		// Writes `in`, this tick's pending input. With rock in the way it walks
		// its path and rolls nothing: no lunge into the wall (#194).
		const bool clear = brain_walk_to(i, ts.pos.x, ts.pos.z);
		pack_steer(i, in); // #2207: round the squadmates in its way
		if (downed || !clear) {
			return;
		}
		if (s.brain_timer > 0) {
			--s.brain_timer;
		}
		if (s.brain_timer > 0) {
			return;
		}
		s.brain_timer = roll_every;
	} else {
		// In melee it stops; the camera yaw still looks at the target.
		clear_path(s);
		steer_toward(i, ts.pos.x, ts.pos.z);
		in.move_x = 0;
		in.move_z = 0;
		if (downed) {
			return;
		}
	}
	if (brain_roll(i, dist, in)) {
		steer_toward(i, ts.pos.x, ts.pos.z); // the move starts facing the target
	}
}

// Walking home (#191): no commands; on a free tick it walks to its spawn point
// (round rock, #194), and within leash.arrive_m of it heals to max_hp and sleeps.
void World::brain_home(int i) {
	ActorState &s = state_.actors[i];
	s.brain_state = BRAIN_HOME;
	if (!frees_this_tick(s)) {
		return;
	}
	const Real dx = s.home_x - s.pos.x;
	const Real dz = s.home_z - s.pos.z;
	const Real arrive = data_.rules.leash.arrive_m;
	if (dx * dx + dz * dz <= arrive * arrive) {
		s.wake = WAKE_ASLEEP;
		if (!ward_boss(i)) { // #1215: the woken boss keeps its wounds home
			s.hp = s.max_hp;
			forget_damage(s); // healed: whoever hurt it earns nothing from that any more (#198)
		}
		s.brain_state = BRAIN_SLEEP;
		clear_path(s);
		return;
	}
	brain_walk_to(i, s.home_x, s.home_z);
}

// The nearest live actor the sides let it target (#586: by default a player)
// within sight_m (ties: the lower id), or -1. A level monster (#191): asleep or going home, none; awake, the player
// who woke it while that player is live and standing, wherever it is. A down player (#926) is never picked: a
// monster whose leash target went down takes the nearest standing one in sight, or none (it idles, and the leash
// counts the down one as gone). Camouflage hides a player beyond its share of sight_m from every monster, an awake one
// too (camo_hides): that one takes another in sight, or idles until its leash sends it home.
int World::brain_pick_target(int actor) const {
	const ActorState &s = state_.actors[actor];
	if (s.wake == WAKE_ASLEEP || s.wake == WAKE_HOME) {
		return -1;
	}
	if (s.wake == WAKE_AWAKE && (!valid_actor(s.leash_target) || state_.actors[s.leash_target].ko)) {
		return -1;
	}
	const Real sight = data_.kinds[s.kind].brain.sight_m;
	if (s.wake == WAKE_AWAKE && !is_down(s.leash_target) && !camo_hides(actor, s.leash_target, sight)) {
		return s.leash_target;
	}
	int best = -1;
	Real best_d2 = sight * sight;
	for (int j = 0; j < state_.actor_count; ++j) {
		const ActorState &o = state_.actors[j];
		if (j == actor || !o.active || o.ko || data_.kinds[o.kind].structure || is_down(j) || !relation(actor, j).brain_targets) {
			continue;
		}
		const Real dx = o.pos.x - s.pos.x;
		const Real dz = o.pos.z - s.pos.z;
		const Real d2 = dx * dx + dz * dz;
		if (camo_hides(actor, j, sight) || d2 > best_d2 || (best >= 0 && d2 == best_d2)) {
			continue;
		}
		best = j;
		best_d2 = d2;
	}
	return best;
}

// A world spawn's first target (#589): the nearest live actor the sides let it target, at any distance (no
// sight_m: the dungeon director sent it at someone); ties: the lower id. Never a down player (#926), nor one
// Camouflage hides from it.
int World::nearest_target(int actor) const {
	const ActorState &s = state_.actors[actor];
	int best = -1;
	Real best_d2 = 0;
	for (int j = 0; j < state_.actor_count; ++j) {
		const ActorState &o = state_.actors[j];
		if (j == actor || !o.active || o.ko || data_.kinds[o.kind].structure || is_down(j) || !relation(actor, j).brain_targets ||
				camo_hides(actor, j, data_.kinds[s.kind].brain.sight_m)) {
			continue;
		}
		const Real dx = o.pos.x - s.pos.x;
		const Real dz = o.pos.z - s.pos.z;
		const Real d2 = dx * dx + dz * dz;
		if (best >= 0 && d2 >= best_d2) {
			continue;
		}
		best = j;
		best_d2 = d2;
	}
	return best;
}

// Sets this tick's move input toward the point (x, z): "forward" (move [0, -1])
// under a camera yaw that looks at it. On the point itself: no move. Chase and
// the walk home (#191) reach it through brain_walk_to, which gives it the target
// or the spawn point, or the next path waypoint when rock is in the way (#194).
void World::steer_toward(int actor, Real x, Real z) {
	PendingInput *p = pending_for(actor, state_.tick + 1);
	if (p == nullptr) {
		return;
	}
	const ActorState &s = state_.actors[actor];
	const Real dx = x - s.pos.x;
	const Real dz = z - s.pos.z;
	p->has_move = true;
	p->move_x = 0;
	if (dx * dx + dz * dz <= kMoveDeadZone * kMoveDeadZone) {
		p->move_z = 0;
		return;
	}
	p->move_z = -1;
	p->yaw = det_atan2(-dx, -dz);
}

// One roll: one draw picks an attack by weight; it is sent (with the move input
// at the target, so the move starts facing it) if the distance is inside its
// range_m and its move can start this tick. Returns true when it sent one.
bool World::brain_roll(int i, Real dist, PendingInput &in) {
	ActorState &s = state_.actors[i];
	int total_weight = 0;
	int roll_every = 0;
	const std::vector<BrainAttackDef> &attacks = brain_attacks(s, total_weight, roll_every);
	int r = rng_range(s, 0, total_weight - 1);
	const BrainAttackDef *pick = &attacks.back();
	for (const BrainAttackDef &a : attacks) {
		if (r < a.weight) {
			pick = &a;
			break;
		}
		r -= a.weight;
	}
	if (dist < pick->range_min || dist > pick->range_max) {
		return false;
	}
	// Cooldowns tick down before the buffer is read, so 1 left is free this tick.
	const MoveDef &md = data_.moves[pick->move];
	if (s.cooldown[pick->move] > 1 || (md.stamina_cost > 0 && s.stamina < md.stamina_cost)) {
		return false;
	}
	in.commands |= bit(pick->command);
	s.brain_state = BRAIN_ATTACK;
	return true;
}

// Whether the actor has control on this tick: no hit-stop, and no move or
// reaction left once update_actor has advanced them (a move on its last frame
// or a reaction on its last frame ends before the buffer is read), so the first
// free tick after a recovery can start the next attack.
bool World::frees_this_tick(const ActorState &s) const {
	if (s.freeze > 0) {
		return false;
	}
	switch (s.react_phase) {
		case RP_NONE:
			break;
		case RP_SLIDE:
			return s.react_frame >= s.react_len && !(s.pos.y > 0);
		case RP_DOWN:
			return !s.ko && s.react_frame >= s.react_len && s.getup_len <= 0;
		case RP_GETUP:
			return s.react_frame >= s.react_len;
		default:
			return false;
	}
	if (s.move < 0) {
		return true;
	}
	const MoveDef &md = data_.moves[s.move];
	if (md.charge.enabled && !s.charge_released && s.move_frame == md.charge.hold_frame) {
		return false;
	}
	if (md.jump.enabled && s.pos.y > 0 && s.move_frame >= md.last_active()) {
		return false;
	}
	return s.move_frame >= md.total();
}

} // namespace combat
