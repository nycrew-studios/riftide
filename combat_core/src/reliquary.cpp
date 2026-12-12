// Admission and the reliquary (#1222). The interact channel owns progress; the chest only unlocks on completion.
#include "combat/world.h"

namespace combat {

bool World::allow_objective_spawn(bool player) {
	// A standalone boss cache does not use the Sanctuary bell's late admission rules.
	if (!objectives_level_.has_hold && objectives_level_.ward_spawn < 0) {
		for (const ObjectivePlaceDef &p : objectives_level_.places) {
			if (p.boss_spawn >= 0) {
				return true;
			}
		}
	}
	if (player && objectives_.on && objectives_def_.loaded &&
			(objectives_.hold.rung || tick() >= static_cast<uint64_t>(objectives_def_.spawn_cutoff_tick))) {
		last_error_ = "spawn: objectives_cutoff";
		return false;
	}
	return true;
}

bool World::locked_chest(int place, int index) const {
	if (place != PLACE_CHEST || !objectives_.on) {
		return false;
	}
	for (size_t n = 0; n < objectives_level_.places.size(); ++n) {
		const ObjectivePlaceDef &p = objectives_level_.places[n];
		if (p.kind == OBJECTIVE_RELIQUARY && p.chest == index && !objectives_.places[n].done) {
			return true;
		}
	}
	return false;
}

void World::reliquary_unsealed(int place, int actor, uint64_t t) {
	const int slot = state_.actors[actor].player_slot;
	const int key = carried_sigil(slot);
	for (ItemRef &r : raid_.players[slot].bag) {
		if (r.def == key) {
			r = ItemRef{};
			break;
		}
	}
	for (size_t i = 0; i < objectives_level_.sigils.size(); ++i) {
		if (raid_data_.items.find(objectives_level_.sigils[i].item) == key) {
			objectives_.sigils[i] = ObjectiveSigilState{};
			objectives_.sigils[i].where = SIGIL_CRUMBLED; // spent, not a spare to toll
			break;
		}
	}
	objectives_.places[place].done = 1; // step_sigils crumbles the spares at the end of this tick
	objectives_.places[place].completion_tick = static_cast<int32_t>(t);
	raid_stats(actor);
}

} // namespace combat
