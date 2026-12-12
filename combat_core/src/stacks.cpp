// Item stacks (#1353, stacks.h): the stack limit, the rule on counts, and the bag's split and merge (RAID_SPLIT,
// RAID_MERGE). Only RaidState's bag slots change; a split or a merge has no reach and no time cost, as equip has none.
#include "combat/stacks.h"
#include "combat/world.h"

#include "internal.h"

#include <algorithm>

namespace combat {

using namespace detail;

int stack_limit(const ItemsDef &items, int def) {
	return def >= 0 && def < static_cast<int>(items.items.size()) ? std::clamp(items.items[def].stack, 1, kMaxStack) : 1;
}

bool stack_fits(const ItemsDef &items, int def, int n) {
	return n >= 0 && n <= std::max(1, stack_limit(items, def));
}

int stack_move(int limit, int from, int to, int want) {
	if (from < 1 || from > limit || to < 0 || to >= limit || want < 0 || want > from) {
		return 0; // nothing to move, a count past the limit, a full target, or more than the stack holds
	}
	const int asked = want == 0 ? from : want;
	return std::min(asked, limit - to);
}

int32_t potions_carried(const ItemsDef &items, const RaidPlayerState &p, int bag_slots) {
	const auto potions = [&](const ItemRef &r) {
		return r.def >= 0 && r.def < static_cast<int>(items.items.size()) && items.items[r.def].kind == ITEM_POTION
				? item_count(r)
				: 0;
	};
	int32_t n = 0;
	for (int w = WORN_UTILITY; w < kWornSlots; ++w) {
		n += potions(p.worn[w]);
	}
	for (int b = 0; b < bag_slots && b < kMaxBagSlots; ++b) {
		n += potions(p.bag[b]);
	}
	return n;
}

std::string stack_id(const std::string &entry, int32_t &count) {
	count = 1;
	const size_t star = entry.rfind('*');
	if (star == std::string::npos || star == 0) {
		return entry;
	}
	const std::string digits = entry.substr(star + 1);
	if (digits.empty() || digits.size() > 3 || digits.find_first_not_of("0123456789") != std::string::npos) {
		return entry;
	}
	count = static_cast<int32_t>(std::stoi(digits));
	return entry.substr(0, star);
}

std::string stack_entry(const std::string &id, int count) {
	return count > 1 ? id + "*" + std::to_string(count) : id;
}

bool check_item_stacks(const RaidData &data, std::string &err) {
	for (const ItemDef &it : data.items.items) {
		if (it.stack < 1 || it.stack > kMaxStack) {
			err = "items.items." + it.id + ".stack: must be in [1, " + std::to_string(kMaxStack) + "]";
			return false;
		}
	}
	return true;
}

// From bag:n (a.index) to bag slot a.slot. A split needs an empty slot (-1: the first free one) and a count of 1 to the
// stack's; a merge a slot holding the same item, and moves what fits (a.count, 0 all), the rest staying in bag:n. One
// EV_ITEM (its op, the item, from bag:n to the slot), or EV_ITEM_REFUSED: empty (nothing in bag:n), full (no free slot,
// or the target stack is full), stack (another item, one that does not stack, a count the stack does not hold).
void World::raid_stack(int actor, const RaidAction &a, uint64_t t) {
	const auto refuse = [&](int why, int def) {
		emit(make_event(t, EV_ITEM_REFUSED, actor, -1, -1, a.op, def, -1, why));
	};
	if (const int why = raid_transfer_refusal(actor); why >= 0) {
		refuse(why, -1);
		return;
	}
	RaidPlayerState &p = raid_.players[state_.actors[actor].player_slot];
	const int slots = std::min(raid_data_.rules.bag_slots, kMaxBagSlots);
	const int n = a.index;
	if (a.place != PLACE_BAG || n < 0 || n >= slots || p.bag[n].def < 0) {
		refuse(REFUSE_EMPTY, -1);
		return;
	}
	ItemRef &from = p.bag[n];
	int to = a.slot;
	if (a.op == RAID_SPLIT && to < 0) {
		for (int b = kSafeBagSlot + 1; b < slots && to < 0; ++b) { // #1999: never the safe slot
			to = p.bag[b].def < 0 ? b : -1;
		}
		if (to < 0) {
			refuse(REFUSE_FULL, from.def);
			return;
		}
	}
	if (to < 0 || to >= slots || to == n) {
		refuse(REFUSE_STACK, from.def);
		return;
	}
	if (a.op == RAID_SPLIT && to == kSafeBagSlot && !safe_kind(raid_data_.items.items[from.def].kind)) {
		refuse(REFUSE_SAFE_SLOT, from.def); // #1999: a split puts only a valuable or a key into the safe slot (a merge adds the item already there)
		return;
	}
	ItemRef &into = p.bag[to];
	const bool split = a.op == RAID_SPLIT;
	if (split ? into.def >= 0 || a.count < 1 : !same_item(from, into)) {
		refuse(split ? (into.def >= 0 ? REFUSE_FULL : REFUSE_STACK) : REFUSE_STACK, from.def);
		return;
	}
	const int limit = stack_limit(raid_data_.items, from.def);
	const int moved = stack_move(limit, item_count(from), item_count(into), a.count);
	if (moved < 1) {
		refuse(!split && limit > 1 && item_count(into) >= limit ? REFUSE_FULL : REFUSE_STACK, from.def);
		return;
	}
	const int def = from.def;
	if (split) {
		into = stacked(from, moved);
		into.uid = mint_uid(); // #1994: a new stack is a new item; the server stamps it an account uid at extraction
	} else {
		set_item_count(into, item_count(into) + moved);
	}
	if (moved == item_count(from)) {
		from = ItemRef{};
	} else {
		set_item_count(from, item_count(from) - moved);
	}
	emit(make_event(t, EV_ITEM, actor, -1, -1, a.op, def, -1, raid_item_detail(PLACE_BAG, n, PLACE_BAG, to)));
	raid_stats(actor);
}

} // namespace combat
