// Searching (#1010, epic #998; Pablo, 2026-11-14: "containers should also take time. Do it more like tarkov where once
// open, it starts scanning each item"): the module's data, state and names.
//
// A chest (chest:n) and a body (body:n: a monster's or a dead player's) open at once within loot_reach_m (the raid
// action `open`); once open, the place's items are revealed one at a time in slot order, each over its kind's
// item_frames; an empty place scans for empty_frames and then shows nothing. An item not yet revealed cannot be taken
// (the refusal `unrevealed`, which never names the item). The scan runs only while that player has the place open:
// `close`, leaving the reach, a hit, a command on raid.json's channel_interrupts (an attack, a dodge), going down or
// out, or opening another place closes it, and the item being scanned starts over next time. What a player revealed
// stays revealed for that player for the rest of the raid; each player scans on its own, so a place a player scanned
// to its end opens at once for that player ever after (#1196: no reveal runs, every item can be taken the next tick)
// while another player's first search of it takes the whole scan. Piles need no scan. The rules are search.cpp's;
// every number is poses/raid.json's `search` block.
//
// SearchState is its own module state beside RaidState: snapshot and restored apart (World::search_snapshot,
// search_restore), folded into raid_checksum() once a player has opened a place, so no raid script without an open
// moves its checksum, and no combat checksum moves at all.
#pragma once

#include "combat/raid.h"
#include "combat/types.h"

#include <cstdint>
#include <string>
#include <type_traits>

namespace combat {

// The kinds of searchable place: kind_permille's keys, in this order.
enum SearchKind : int32_t {
	SEARCH_CHEST = 0,
	SEARCH_MONSTER_BODY,
	SEARCH_PLAYER_BODY,
	SEARCH_KIND_COUNT
};

// poses/raid.json's `search` block. Ticks at 60 Hz, wall-clock, like the rest of raid.json.
struct SearchDef {
	bool loaded = false;
	int32_t item_frames = 0;  // one item's reveal
	int32_t empty_frames = 0; // an empty place's scan before it shows nothing
	int32_t kind_permille[SEARCH_KIND_COUNT] = {}; // scales both, per kind of place
	// A kind's frames for one item (empty false) or the empty scan (true): scaled half up, at least 1.
	int32_t frames(int kind, bool empty) const;
};

// raid.json's `search` block from data's raid text into out (World::set_raid_data, once build_raid_data passed): the
// file's block checked as written, then the numbers in effect (the level's preset and the overrides, the tunables
// raid.search.*) laid over it and checked again; false with err on a bad or missing block. Before raid.json loads,
// out stays empty (not loaded): nothing is scanned.
bool load_search_rules(const RaidData &data, SearchDef &out, std::string &err);

// A record's cursor once every slot of the place is revealed (or its empty scan ran).
constexpr uint8_t kSearchDone = 0xff;

// What a player has open now. place is PLACE_NONE when nothing is open.
struct SearchOpen {
	int32_t place = PLACE_NONE; // PLACE_CHEST or PLACE_BODY
	int32_t index = -1;         // the chest's or the body's index
	int32_t slot = -1;          // the slot being revealed, -1 = the empty scan (or none yet)
	int32_t ticks = 0;          // ticks of that reveal so far
};

// Per player slot, a cursor per place: the next slot to reveal (every slot below it is revealed), or kSearchDone.
// A body entry reused for a newer body (become_body overwrites the oldest monster's) starts every cursor over:
// body_tick is the BodyState::tick the body cursors belong to.
struct SearchState {
	SearchOpen open[kMaxPlayers];
	uint8_t chest[kMaxPlayers][kMaxChests] = {};
	uint8_t body[kMaxPlayers][kMaxBodies] = {};
	int32_t body_tick[kMaxBodies] = {};
	int32_t ever = 0;     // 1 once a player has opened a place: from then on the state is in raid_checksum()
	int32_t reserved = 0; // keeps the state a whole number of 8-byte words; always 0
};

static_assert(std::is_trivially_copyable_v<SearchState>, "SearchState must stay POD");
static_assert(sizeof(SearchOpen) == 16 && alignof(SearchOpen) == 4);
static_assert(kMaxContainerSlots < kSearchDone && kHeldSlots < kSearchDone, "a cursor fits in a byte");
// 8328: 24 opens of 16, 24 x 32 chest cursors, 24 x 256 body cursors, 256 body ticks, the flag and its pad (5896 with 16
// players, before M34). A layout change moves only the checksums of raid scripts with an open.
constexpr size_t kSearchStateSize = 8328;
static_assert(sizeof(SearchState) == kSearchStateSize, "SearchState's layout changed: update kSearchStateSize deliberately");

// How an open place closed: EV_SEARCH_CLOSE's detail.
enum SearchEnd : int32_t {
	SEARCH_CLOSED = 0, // the raid action close
	SEARCH_HIT,        // a hit on the searcher
	SEARCH_COMMAND,    // a command on raid.json's channel_interrupts (an attack, a dodge)
	SEARCH_REACH,      // the searcher left loot_reach_m
	SEARCH_DOWN,       // the searcher went down, was KO'd, or is out of the raid
	SEARCH_GONE,       // the place is gone (its body entry was reused)
	SEARCH_SWITCH,     // the searcher opened another place
};

const char *search_end_name(int end);

} // namespace combat
