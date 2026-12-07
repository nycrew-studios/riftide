// Item stacks (#1353, epic #1346): a slot holds up to its item's `stack` of one item (poses/items.json; an item without
// it does not stack, and only potions have one today: decisions.md, 2026-11-16).
//
// The count lives in the slot's ItemRef (raid.h: flags bits 1 to 7 hold the count less one), so it travels with the
// item wherever RaidState moves it (bag, worn, held, a pile, a body, home) and every slot without a stack hashes as it
// did before stacks: no raid checksum moves for a raid without a split or a merge. The rule below is its own module
// (stacks.cpp); the bag's actions are RAID_SPLIT and RAID_MERGE, and the stash (the game's stand-in, game/raid/stash.gd)
// asks the same rule through stack_move.
//
// The rule: a split moves `count` (1 to the stack's count) of a bag stack into an empty bag slot; a merge moves
// `count` (0: all) of a bag stack onto a bag slot holding the same item (same def, same found-in-raid mark: the
// target keeps its owner), as many as fit under the item's stack, the rest staying where it was. Taking one is a split
// of one. A potion drunk takes one off its stack; a stack counts its count on the belt; a stack drops and goes into a
// body as one slot. Its value is the item's value times its count (the game's, until the trader is the sim's).
#pragma once

#include "combat/raid.h"

#include <algorithm>
#include <cstdint>
#include <string>

namespace combat {

constexpr int kItemCountShift = 1;
constexpr uint8_t kItemMarks = 0x01; // the ItemFlag bits; the rest is the count

// How many items slot r holds: 0 empty, else 1 to kMaxStack.
constexpr int item_count(const ItemRef &r) {
	return r.def < 0 ? 0 : 1 + (r.flags >> kItemCountShift);
}

// Sets r's count, n in [1, kMaxStack] (clamped); its marks stay.
constexpr void set_item_count(ItemRef &r, int n) {
	const int c = std::min(std::max(n, 1), kMaxStack);
	r.flags = static_cast<uint8_t>((r.flags & kItemMarks) | ((c - 1) << kItemCountShift));
}

// r with count n (a loadout's bag slot: 0 and 1 are one).
constexpr ItemRef stacked(ItemRef r, int n) {
	set_item_count(r, n);
	return r;
}

// One off r's stack; the last one empties the slot (a potion drunk).
constexpr void take_one(ItemRef &r) {
	if (item_count(r) <= 1) {
		r = ItemRef{};
	} else {
		set_item_count(r, item_count(r) - 1);
	}
}

// Whether a and b are one item for a merge: the same def and the same found-in-raid mark.
constexpr bool same_item(const ItemRef &a, const ItemRef &b) {
	return a.def >= 0 && a.def == b.def && (a.flags & kItemMarks) == (b.flags & kItemMarks);
}

// The most one slot holds of def (1: it does not stack, or no such def).
int stack_limit(const ItemsDef &items, int def);

// Whether a slot may hold n of def (n 0 and 1 are one; a loadout's bag count).
bool stack_fits(const ItemsDef &items, int def, int n);

// The rule, on counts alone (the bag's and the stash's): moving `want` (0: all) of a stack of `from` onto a slot that
// holds `to` of the same item (0: an empty slot), under `limit`. Returns how many move; 0 is a refusal (nothing to
// move, want more than the stack, or no room). A split into an empty slot moves want, which is at least 1.
int stack_move(int limit, int from, int to, int want);

// What the potions in a player's utility slots and first bag_slots bag slots add up to: its tonic belt (#603).
int32_t potions_carried(const ItemsDef &items, const RaidPlayerState &p, int bag_slots);

// A bag entry of a script's or a loadout's items, "id" or "id*n" for a stack of n, into its id and its count (1 without
// "*"; an entry whose "*" is not followed by 1 to 3 digits comes back whole, so it names no item); and back.
std::string stack_id(const std::string &entry, int32_t &count);
std::string stack_entry(const std::string &id, int count);

// items.json's "stack" values in effect (the overrides') checked: each in [1, kMaxStack] (build_raid_data's last step).
bool check_item_stacks(const RaidData &data, std::string &err);

} // namespace combat
