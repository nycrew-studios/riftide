// Monster drops (#928, epic #924): a dead monster's body holds a few items, rolled from its kind's drop table, and
// anyone takes from it as from a dead player's body (the raid place body:n, items.cpp).
//
// The data is poses/items.json's `drops` block (poses/README.md): `tables`, each a list of lines (a chance per mille,
// then one item drawn evenly from the line's items), and `kinds`, a monster kind's name -> its table. A kind without
// an entry drops nothing; a player's body is never rolled (its held record is the raid's).
//
// The rule (monster_drops.cpp): in a raid level, the tick a monster's body is first seen (State::bodies, made by
// become_body), its table's lines roll in order, each landing item in the body's next drop slot, found in raid and
// owned by nobody. The roll draws from its own rng, seeded from the world seed, a stream past every actor's and chest's
// and the body's index and tick (the chest rule's scheme), so the same seed rolls the same items and a roll never moves
// another rng. A take waits for the taker's search to reveal the slot (#1010, search.h).
//
// DropsState is its own module state beside RaidState and DownState: one entry per body index, snapshot and restored
// apart (World::drops_snapshot, drops_restore), folded into raid_checksum() only once a monster body has held an item,
// so no raid script without a monster drop moves its checksum, and no combat checksum moves at all.
#pragma once

#include "combat/raid.h"
#include "combat/types.h"

#include <cstdint>
#include <string>
#include <string_view>
#include <type_traits>
#include <vector>

namespace combat {

constexpr int kDropSlots = 4; // what a monster's body holds: a drop table has at most this many lines

// ---------------------------------------------------------------------------
// Data: poses/items.json's `drops` block

// One line of a drop table: with chance_permille / 1000, one of items (ItemsDef::items indices), drawn evenly.
struct DropLineDef {
	int32_t chance_permille = 0;
	std::vector<int> items;
};

struct DropTableDef {
	std::string name;
	std::vector<DropLineDef> lines; // 1 to kDropSlots, rolled in order
};

struct DropKindDef {
	std::string kind; // an actor kind's name (poses/actors.json)
	int table = -1;   // its DropsDef::tables index
};

struct DropsDef {
	std::vector<DropTableDef> tables; // sorted by name
	std::vector<DropKindDef> kinds;   // sorted by kind
	// The table a kind's body rolls, or -1 (no entry: it drops nothing).
	int table_for(std::string_view kind) const;
};

// items.json's `drops` block from data's items text into out (World::set_raid_data, once build_raid_data passed): its
// keys, each line's chance and items, each kind's table; false with err on a bad block. Before items.json loads, or
// in a file without the block, out is empty: nothing drops.
bool load_drop_rules(const RaidData &data, DropsDef &out, std::string &err);

// ---------------------------------------------------------------------------
// State. As RaidState's: no padding, so raid_checksum() can hash the bytes.

// What a body's roll left in it, by its State::bodies index. tick is the body's BodyState::tick when it rolled (0 =
// never rolled): a body entry reused for a newer body (become_body overwrites the oldest monster's) rolls again.
struct DropBody {
	int32_t tick = 0;
	ItemRef items[kDropSlots];
};

struct DropsState {
	DropBody bodies[kMaxBodies];
	int32_t ever = 0;     // 1 once a monster body has held an item: from then on the state is in raid_checksum()
	int32_t reserved = 0; // keeps the state a whole number of 8-byte words; always 0
};

static_assert(std::is_trivially_copyable_v<DropsState>, "DropsState must stay POD");
static_assert(sizeof(DropBody) == 4 + kDropSlots * sizeof(ItemRef) && alignof(DropBody) == 4);
// 17416 (Phase 1 Epic 12: 16-byte ItemRef): 256 bodies of 68, the flag and its pad. A layout change moves only the checksums of
// raid scripts with a drop.
constexpr size_t kDropsStateSize = 17416;
static_assert(sizeof(DropsState) == kDropsStateSize, "DropsState's layout changed: update kDropsStateSize deliberately");

} // namespace combat
