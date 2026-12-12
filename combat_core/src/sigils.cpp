// The Bell sigils (#1221): inventory is authoritative. Observe transfers after item actions, seam extraction and death,
// without adding a second pickup path. The only items created are the initial keys and scheduled returns.
#include "combat/world.h"
#include "internal.h"

#include <algorithm>
#include <iterator>

namespace combat {
using namespace detail;

namespace {

template <size_t N>
ItemRef *find_ref(ItemRef (&items)[N], int def) {
	for (ItemRef &item : items) {
		if (item.def == def) {
			return &item;
		}
	}
	return nullptr;
}

struct Location {
	ItemRef *item = nullptr;
	int where = SIGIL_GONE;
	int holder = -1;
	const ActorState *actor = nullptr;
	ContainerState *pile = nullptr;
};

bool lost_ground(const ObjectivesLevelDef &level, Real x, Real z) {
	for (const ObjectiveChasmDef &c : level.chasms) {
		if (x >= c.min_x && x <= c.max_x && z >= c.min_z && z <= c.max_z) {
			return true;
		}
	}
	return false;
}

Location locate(RaidState &raid, const State &state, const ObjectivesLevelDef &level, int def) {
	const ActorState *actors[kMaxPlayers] = {};
	for (int i = 0; i < state.actor_count; ++i) {
		const ActorState &a = state.actors[i];
		if (a.active && a.player_slot >= 0 && a.player_slot < kMaxPlayers) {
			actors[a.player_slot] = &a;
		}
	}
	for (int s = 0; s < kMaxPlayers; ++s) {
		RaidPlayerState &p = raid.players[s];
		ItemRef *r = find_ref(p.worn, def);
		r = r ? r : find_ref(p.bag, def);
		if (r) {
			return p.outcome == RAID_RUNNING && actors[s] ? Location{r, SIGIL_CARRIED, s, actors[s]} : Location{r};
		}
	}
	for (int s = 0; s < kMaxPlayers; ++s) {
		if (ItemRef *r = find_ref(raid.players[s].held, def)) {
			for (int b = 0; b < state.body_count; ++b) {
				const BodyState &body = state.bodies[b];
				if (body.active && body.player_slot == s) {
					return {r, lost_ground(level, body.x, body.z) ? SIGIL_GONE : SIGIL_GROUND};
				}
			}
			// A KO has a held record before the falling actor settles into a searchable body.
			return {r, actors[s] && !lost_ground(level, actors[s]->pos.x, actors[s]->pos.z) ? SIGIL_GROUND : SIGIL_GONE};
		}
	}
	for (ContainerState &pile : raid.piles) {
		if (pile.active) {
			if (ItemRef *r = find_ref(pile.items, def)) {
				return {r, lost_ground(level, pile.x, pile.z) ? SIGIL_GONE : SIGIL_GROUND, -1, nullptr, &pile};
			}
		}
	}
	for (ContainerState &chest : raid.chests) {
		if (chest.active) {
			if (ItemRef *r = find_ref(chest.items, def)) {
				return {r, SIGIL_CHEST};
			}
		}
	}
	return {};
}

} // namespace

int World::carried_sigil(int slot) const {
	for (const ObjectiveSigilDef &s : objectives_level_.sigils) {
		const int def = raid_data_.items.find(s.item);
		if (def >= 0) {
			for (const ItemRef &r : raid_.players[slot].bag) {
				if (r.def == def) {
					return def;
				}
			}
		}
	}
	return -1;
}

int World::return_sigil(int chest_index, int def) {
	ContainerState &chest = raid_.chests[chest_index];
	const int slots = raid_data_.rules.container_slots;
	const auto key = [&]() {
		ItemRef r{static_cast<int16_t>(def), 0, -1};
		r.uid = mint_uid();
		return r;
	};
	for (int i = 0; i < slots; ++i) {
		if (chest.items[i].def < 0) {
			chest.items[i] = key();
			return SIGIL_CHEST;
		}
	}
	for (ContainerState &pile : raid_.piles) {
		if (pile.active && pile.x == chest.x && pile.z == chest.z) {
			for (int i = 0; i < slots; ++i) {
				if (pile.items[i].def < 0) {
					pile.items[i] = key();
					return SIGIL_GROUND;
				}
			}
		}
	}
	for (ContainerState &pile : raid_.piles) {
		if (!pile.active) {
			pile = ContainerState{};
			pile.active = 1;
			pile.x = chest.x;
			pile.z = chest.z;
			pile.items[0] = key();
			return SIGIL_GROUND;
		}
	}
	return SIGIL_GONE; // all piles occupied: retry next tick
}

void World::place_sigils() {
	for (const ObjectiveSigilDef &s : objectives_level_.sigils) {
		const int def = raid_data_.items.find(s.item);
		if (def >= 0) {
			return_sigil(s.chest, def);
		}
	}
}

void World::step_sigils(uint64_t t) {
	if (!objectives_.on || !objectives_def_.loaded || objectives_level_.sigils.empty()) {
		return;
	}
	bool open = false;
	for (size_t i = 0; i < objectives_level_.places.size(); ++i) {
		open |= objectives_level_.places[i].kind == OBJECTIVE_RELIQUARY && objectives_.places[i].done;
	}
	for (size_t i = 0; i < objectives_level_.sigils.size(); ++i) {
		const ObjectiveSigilDef &origin = objectives_level_.sigils[i];
		const int def = raid_data_.items.find(origin.item);
		ObjectiveSigilState &s = objectives_.sigils[i];
		if (s.where == SIGIL_CRUMBLED || def < 0) {
			continue;
		}
		const Location found = locate(raid_, state_, objectives_level_, def);
		// A filtered client cannot infer a loss or schedule a replacement from missing inventory.
		if (s.holder_slot == kHiddenSigilHolder && !found.item && !open) {
			continue;
		}
		const int previous = s.where;
		s.where = open ? SIGIL_CRUMBLED : found.where;
		s.holder_slot = open ? -1 : found.holder;
		if (found.item && (open || found.where == SIGIL_GONE)) {
			*found.item = ItemRef{};
			if (found.pile && std::none_of(std::begin(found.pile->items), std::end(found.pile->items), [](const ItemRef &r) { return r.def >= 0; })) {
				*found.pile = ContainerState{};
			}
		}
		if (open) {
			s.return_tick = 0;
			emit(make_event(t, EV_SIGIL_RETURN, -1, -1, -1, i, origin.chest, -1, SIGIL_CRUMBLED));
		} else if (s.where == SIGIL_GONE) {
			if (previous != SIGIL_GONE) {
				s.return_tick = static_cast<int32_t>(std::min<uint64_t>(t + objectives_def_.sigil_return_ticks, INT32_MAX));
			}
			if (static_cast<int64_t>(t) >= s.return_tick) {
				s.where = return_sigil(origin.chest, def);
				if (s.where != SIGIL_GONE) {
					s.return_tick = 0;
					const ContainerState &chest = raid_.chests[origin.chest];
					emit(make_event(t, EV_SIGIL_RETURN, -1, -1, -1, i, origin.chest, -1, s.where));
					emit_toll(-1, TOLL_SIGIL_RETURN, t, chest.x, chest.z);
				}
			}
		} else if (s.where == SIGIL_CARRIED && objectives_.ward.awake &&
				static_cast<int64_t>(t) - std::max(s.last_pulse_tick, objectives_.hold.rung_tick) >= objectives_def_.sigil_pulse_ticks) {
			Event pulse = make_event(t, EV_SIGIL_PULSE, static_cast<int>(found.actor - state_.actors), -1, -1, i);
			pulse.x = found.actor->pos.x;
			pulse.z = found.actor->pos.z;
			s.last_pulse_tick = static_cast<int32_t>(t);
			emit(pulse);
		}
	}
}

} // namespace combat
