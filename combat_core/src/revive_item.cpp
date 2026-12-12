// The healing stone (SPEC-0003; GDD §3.3; decided by Pablo 2026-12-11 and 2026-12-12): the revive items, read by
// downed.cpp's revive.
//
// A revive item is a gadget with items.json stats.revive_ticks_squadmate (the healing stone, 180). A reviver carries
// one when it is in one of its first raid.json bag_slots bag slots or in a utility slot (utility_1 to utility_4); a
// gear slot, a teammate's inventory or the ground do not count. On a revive's start tick the sim fixes its channel:
//   - a squadmate (same team): the carried revive item's revive_ticks_squadmate (the shortest when it carries several
//     kinds), else down.revive_ticks;
//   - a stranger (any other team): down.revive_ticks, and only when the reviver carries raid.json's
//     down.stranger_revive_item; without one the revive is refused no_revive_item (REFUSE_NO_REVIVE_ITEM) and no
//     channel starts. A null down.stranger_revive_item turns the gate off (SPEC-0001: anyone may, with no item).
// The channel's item is used up (consume_on_revive) only when the revive completes: one of it, once, on the done tick,
// from the bag's lowest slot holding one, else from the lowest utility slot. An interrupted channel uses nothing.
// The length and the item never change while the channel runs; a stone that left the inventory meanwhile is simply
// not there to use up. State: DownState::channels (downed.h), by the reviver's slot. No rng.
#include "combat/stacks.h"
#include "combat/world.h"

#include "internal.h"

#include <algorithm>

namespace combat {

using namespace detail;

namespace {

// Whether player p carries def: a bag slot in use or a utility slot holds one.
bool carries(const RaidPlayerState &p, int bag_slots, int def) {
	const int bag = std::min(bag_slots, kMaxBagSlots);
	for (int b = 0; b < bag; ++b) {
		if (p.bag[b].def == def) {
			return true;
		}
	}
	for (int w = WORN_UTILITY; w < WORN_SLOT_COUNT; ++w) {
		if (p.worn[w].def == def) {
			return true;
		}
	}
	return false;
}

} // namespace

// The channel of actor i's revive on down actor ti, both validated by revive_actions: its length and the item it
// uses up, or the refusal no_revive_item.
World::ReviveStart World::revive_start(int i, int ti) const {
	const DownDef &dd = raid_data_.rules.down;
	const std::vector<ItemDef> &defs = raid_data_.items.items;
	const RaidPlayerState &p = raid_.players[state_.actors[i].player_slot];
	const int bag_slots = raid_data_.rules.bag_slots;
	ReviveStart out{-1, dd.revive_ticks, -1};
	if (state_.actors[ti].team == state_.actors[i].team) {
		int best = -1;
		for (int d = 0; d < static_cast<int>(defs.size()); ++d) {
			if (defs[d].revive_ticks_squadmate > 0 && carries(p, bag_slots, d) &&
					(best < 0 || defs[d].revive_ticks_squadmate < defs[best].revive_ticks_squadmate)) {
				best = d;
			}
		}
		if (best >= 0) {
			out.ticks = defs[best].revive_ticks_squadmate;
			out.stone = defs[best].consume_on_revive ? best : -1;
		}
		return out;
	}
	const int gate = dd.stranger_revive_item;
	if (gate < 0 || gate >= static_cast<int>(defs.size())) {
		return out; // no gate: SPEC-0001's stranger revive
	}
	if (!carries(p, bag_slots, gate)) {
		out.refusal = REFUSE_NO_REVIVE_ITEM;
		return out;
	}
	out.stone = defs[gate].consume_on_revive ? gate : -1;
	return out;
}

// A completed revive's item (SPEC-0003 §4 rule 4): one off the stack in the reviver's lowest bag slot holding it, else
// in its lowest utility slot holding it; then its raid stats are derived again.
void World::use_revive_stone(int slot, int actor, int def) {
	RaidPlayerState &p = raid_.players[slot];
	ItemRef *at = nullptr;
	const int bag = std::min(raid_data_.rules.bag_slots, kMaxBagSlots);
	for (int b = 0; b < bag && at == nullptr; ++b) {
		at = p.bag[b].def == def ? &p.bag[b] : nullptr;
	}
	for (int w = WORN_UTILITY; w < WORN_SLOT_COUNT && at == nullptr; ++w) {
		at = p.worn[w].def == def ? &p.worn[w] : nullptr;
	}
	if (at == nullptr) {
		return; // it left the inventory during the channel: nothing to use up
	}
	take_one(*at);
	if (actor >= 0) {
		raid_stats(actor);
	}
}

} // namespace combat
