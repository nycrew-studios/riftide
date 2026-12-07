// Archer module implementation: Camouflage stance/haste/sight reduction and Sharpshooter precision stacks.
#include "combat/world.h"

#include "internal.h"
#include "nlohmann/json.hpp"

#include <algorithm>
#include <cmath>

namespace combat {

using namespace detail;

bool parse_archer_def_json(std::string_view json_text, ArcherDef &out, std::string &err) {
	const nlohmann::json o = nlohmann::json::parse(json_text, nullptr, false);
	if (o.is_discarded() || !o.is_object()) {
		err = "archer must be an object";
		return false;
	}
	ArcherDef d;
	d.enabled = true;
	d.camo_duration_frames = o.value("camo_duration_frames", 0);
	d.camo_cooldown_frames = o.value("camo_cooldown_frames", 0);
	d.camo_mana_cost = static_cast<Real>(o.value("camo_mana_cost", 0.0));
	d.camo_speed_permille = o.value("camo_speed_permille", 1000);
	d.camo_sight_permille = o.value("camo_sight_permille", 1000);
	d.camo_breaks_on_attack = o.value("camo_breaks_on_attack", true);
	d.precision_min_range_m = static_cast<Real>(o.value("precision_min_range_m", 0.0));
	d.precision_stack_max = o.value("precision_stack_max", 0);
	d.precision_decay_frames = o.value("precision_decay_frames", 0);
	d.precision_bonus_permille = o.value("precision_bonus_permille", 1000);
	d.camo_move_name = o.value("camo_move", std::string());
	d.arrow_precision = o.value("arrow_precision", true);
	d.melee_ambush = o.value("melee_ambush", false);
	d.backstab_arc_deg = o.value("backstab_arc_deg", 0);
	d.backstab_permille = o.value("backstab_permille", 1000);
	if (d.camo_duration_frames < 0 || d.camo_cooldown_frames < 0 || d.camo_mana_cost < 0 ||
			d.camo_speed_permille < 100 || d.camo_speed_permille > 3000 || d.camo_sight_permille < 0 ||
			d.camo_sight_permille > 1000 || d.precision_min_range_m < 0 || d.precision_stack_max < 0 ||
			d.precision_decay_frames < 0 || d.precision_bonus_permille < 1000 || d.precision_bonus_permille > 5000 ||
			d.backstab_arc_deg < 0 || d.backstab_arc_deg > 360 || d.backstab_permille < 1000 ||
			d.backstab_permille > 5000) {
		err = "archer values out of range";
		return false;
	}
	d.backstab_cos = behind_cos(d.backstab_arc_deg);
	out = d;
	return true;
}

uint64_t World::archer_checksum() const {
	return fnv1a(&archer_, sizeof(archer_));
}

bool World::archer_restore(const ArcherState &snapshot) {
	archer_ = snapshot;
	return true;
}

int World::archer_speed_permille(int actor) const {
	if (!valid_actor(actor)) {
		return 1000;
	}
	const ActorState &s = state_.actors[actor];
	const ArcherDef &ad = data_.kinds[s.kind].archer;
	const ArcherActorState &as = archer_.actors[actor];
	if (!ad.enabled || as.generation != s.generation || as.camo_ticks <= 0) {
		return 1000;
	}
	return ad.camo_speed_permille;
}

int World::archer_sight_permille(int actor) const {
	if (!valid_actor(actor)) {
		return 1000;
	}
	const ActorState &s = state_.actors[actor];
	const ArcherDef &ad = data_.kinds[s.kind].archer;
	const ArcherActorState &as = archer_.actors[actor];
	if (!ad.enabled || as.generation != s.generation || as.camo_ticks <= 0) {
		return 1000;
	}
	return ad.camo_sight_permille;
}

// Whether Camouflage (or the Assassin's Vanish) hides `target` from `watcher`, whose sight reaches sight_m (a monster's
// brain sight_m, a bot's): it does beyond camo_sight_permille of that sight. Every look a monster or a bot takes asks
// it: a pick, a pack's waking, the leash's sight (Hiran 2026-11-21: "monsters will still agro to me").
bool World::camo_hides(int watcher, int target, Real sight_m) const {
	const int pm = archer_sight_permille(target);
	if (pm >= 1000 || !valid_actor(watcher)) {
		return false;
	}
	const ActorState &s = state_.actors[watcher];
	const ActorState &o = state_.actors[target];
	const Real dx = o.pos.x - s.pos.x;
	const Real dz = o.pos.z - s.pos.z;
	const Real eff = sight_m * (Real(pm) * Real(0.001));
	return dx * dx + dz * dz > eff * eff;
}

void World::archer_on_attack_start(int actor, int move) {
	if (!valid_actor(actor)) {
		return;
	}
	const ActorState &s = state_.actors[actor];
	const ArcherDef &ad = data_.kinds[s.kind].archer;
	if (!ad.enabled) {
		return;
	}
	ArcherActorState &as = archer_.actors[actor];
	if (as.generation != s.generation) {
		as = ArcherActorState{};
		as.generation = s.generation;
	}
	if (move >= 0 && move == ad.camo_move) {
		as.camo_ticks = ad.camo_duration_frames;
		as.camo_cooldown = ad.camo_cooldown_frames;
		if (ad.precision_stack_max > 0) {
			as.precision_stacks = ad.precision_stack_max;
			as.precision_decay = ad.camo_duration_frames + ad.precision_decay_frames;
		}
		return;
	}
	if (as.camo_ticks > 0 && ad.camo_breaks_on_attack) {
		as.camo_ticks = 0;
		if (ad.precision_stack_max > 0) {
			as.precision_stacks = ad.precision_stack_max;
			as.precision_decay = ad.precision_decay_frames;
		}
	}
}

int World::archer_projectile_bonus_permille(int owner, const Vec3 &at, uint64_t t) {
	if (!valid_actor(owner)) {
		return 1000;
	}
	const ActorState &so = state_.actors[owner];
	const ArcherDef &ad = data_.kinds[so.kind].archer;
	if (!ad.enabled || !ad.arrow_precision || ad.precision_stack_max <= 0 || ad.precision_bonus_permille <= 1000) {
		return 1000;
	}
	ArcherActorState &as = archer_.actors[owner];
	if (as.generation != so.generation) {
		as = ArcherActorState{};
		as.generation = so.generation;
	}
	const Real dx = at.x - so.pos.x;
	const Real dz = at.z - so.pos.z;
	const Real d2 = dx * dx + dz * dz;
	const bool long_range = d2 >= ad.precision_min_range_m * ad.precision_min_range_m;
	const int gain = long_range ? 2 : 1;
	if (as.precision_stacks >= ad.precision_stack_max) {
		as.precision_stacks = 0;
		as.precision_decay = 0;
		as.last_precision_tick = static_cast<int32_t>(t);
		return ad.precision_bonus_permille;
	}
	as.precision_stacks = std::min(ad.precision_stack_max, as.precision_stacks + gain);
	as.precision_decay = ad.precision_decay_frames;
	return 1000;
}

int World::archer_melee_bonus_permille(int attacker, int target) {
	if (!valid_actor(attacker) || !valid_actor(target)) {
		return 1000;
	}
	const ActorState &sa = state_.actors[attacker];
	const ArcherDef &ad = data_.kinds[sa.kind].archer;
	if (!ad.enabled) {
		return 1000;
	}
	int permille = 1000;
	if (ad.backstab_arc_deg > 0) {
		if (behind(state_.actors[target], sa.pos.x, sa.pos.z, ad.backstab_cos)) {
			permille = permille * ad.backstab_permille / 1000;
		}
	}
	if (ad.melee_ambush && ad.precision_stack_max > 0) {
		ArcherActorState &as = archer_.actors[attacker];
		if (as.generation == sa.generation && as.precision_stacks >= ad.precision_stack_max) {
			as.precision_stacks = 0;
			as.precision_decay = 0;
			permille = permille * ad.precision_bonus_permille / 1000;
		}
	}
	return permille;
}

void World::step_archer(uint64_t t) {
	for (int i = 0; i < state_.actor_count; ++i) {
		ActorState &s = state_.actors[i];
		ArcherActorState &as = archer_.actors[i];
		if (!s.active || s.ko) {
			as = ArcherActorState{};
			continue;
		}
		const ActorKindDef &kd = data_.kinds[s.kind];
		const ArcherDef &ad = kd.archer;
		if (!ad.enabled) {
			continue;
		}
		if (as.generation != s.generation) {
			as = ArcherActorState{};
			as.generation = s.generation;
		}
		if (s.freeze <= 0) {
			if (as.camo_ticks > 0) {
				--as.camo_ticks;
			}
			if (as.camo_cooldown > 0) {
				--as.camo_cooldown;
			}
			if (as.precision_decay > 0) {
				if (--as.precision_decay == 0) {
					as.precision_stacks = 0;
				}
			}
		}
		// Instant Camouflage activation (F / SPELL_2 / SKILL_SE when unbound to a MoveDef).
		if (ad.camo_duration_frames <= 0 || s.react_phase != RP_NONE || is_down(i)) {
			continue;
		}
		const PendingInput &p = pending_[i][t % kInputRing];
		if (p.tick != t) {
			continue;
		}
		// A bar Huntress starts Camouflage only from her bar (archer_on_attack_start); her retired keys start nothing (P3a).
		const bool pressed_camo = !skill_bar_active(i) &&
				(((p.commands & bit(CMD_SPELL_2)) && kd.commands[CMD_SPELL_2].moves.empty()) ||
						((p.commands & bit(CMD_SKILL_SE)) && kd.commands[CMD_SKILL_SE].moves.empty()));
		if (!pressed_camo) {
			continue;
		}
		if (as.camo_cooldown > 0) {
			emit(make_event(t, EV_COOLDOWN_BLOCKED, i, -1, -1, as.camo_cooldown));
			continue;
		}
		if (ad.camo_mana_cost > 0 && s.mana < ad.camo_mana_cost) {
			emit(make_event(t, EV_MANA_BLOCKED, i, -1, -1, static_cast<int32_t>(s.mana)));
			continue;
		}
		if (ad.camo_mana_cost > 0) {
			s.mana -= ad.camo_mana_cost;
			s.mana_delay = kd.mana_regen_delay;
		}
		as.camo_ticks = ad.camo_duration_frames;
		as.camo_cooldown = ad.camo_cooldown_frames;
		if (ad.precision_stack_max > 0) {
			as.precision_stacks = ad.precision_stack_max;
			as.precision_decay = ad.camo_duration_frames + ad.precision_decay_frames;
		}
	}
}

} // namespace combat
