// Progression (#1020, epic #998; docs/research/progression.md sections 4-6): the XP a raid earns, counted in the sim
// so a raid, a replay and the server agree. Levels are not the sim's: it only counts; the Ledger keeps the total and
// derives the level (game/expedition/progression.gd).
//
// The data is poses/progression.json (poses/README.md), loaded with the pose texts (World::load_progression). Nothing
// is counted until the game hands the sim the floor (World::set_xp_floor, before tick 1: SimDriver.start_floor, a
// replay's "xp_floor"), so no script without one moves a checksum.
//
// The rules (progression.cpp), per player slot, at the tick of the event that earns it, while that player's raid (and
// the descent) still runs:
//   a monster's KO      its kind's xp.kill (kill_default when not listed) x the floor's permille / 1000, rounded
//                       down, to the player EV_KO names (the last hit; not shared);
//   a player's death    xp.player once a raid to the player credited with it: EV_DOWN_OUT's other (its downer,
//                       #981), else the last EV_DOWN's attacker, else EV_KO's; a squadmate (the same team) or no
//                       player earns nothing. A revive forgets who downed it;
//   an item taken       its rarity's xp.loot the first time a chest's or a monster body's slot gives it up (a paid
//                       bit per slot); a pile or a player's body pays nothing, so a drop and a retake earn nothing.
// The end (World::xp_result): extracted, or the descent cleared, adds the flat xp.extract to earned (#1498), then that
// sum x extract_bonus_permille / 1000; died, timed out, fell or left keeps earned x Ward rate (legacy: kept_on_death_permille) / 1000 and
// no grant; rounded down. Still running: nothing kept yet.
//
// ProgressionState is its own module state beside RaidState, DownState and DropsState: snapshot and restored apart,
// folded into raid_checksum() once a player has earned XP, never in the combat State.
#pragma once

#include "combat/monster_drops.h"
#include "combat/raid.h"
#include "combat/types.h"

#include <cstdint>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <vector>

namespace combat {

// ---------------------------------------------------------------------------
// Data: poses/progression.json

struct ProgressionDef {
	bool loaded = false;
	int32_t max_level = 0;
	std::vector<int32_t> level_xp; // total XP for level i + 1, ascending from 0; max_level rows
	int32_t points_per_level = 0;
	std::vector<std::pair<std::string, int32_t>> kill; // kind name -> XP, sorted by name
	int32_t kill_default = 0;
	int32_t loot[phase1::kRarityCount] = {};
	int32_t player = 0;
	int32_t extract = 0; // the flat XP an extract or a cleared descent adds, before extract_bonus_permille (#1498)
	int32_t extract_bonus_permille = 0;
	int32_t kept_on_death_permille = 0;
	int32_t ward_death_permille[phase1::kMaxSafePocketSlots] = {};
	std::vector<std::pair<std::string, int32_t>> floor_permille; // floor id -> kill XP permille, sorted by id
	int32_t floor_default_permille = 0;

	int32_t kill_xp(std::string_view kind) const;
	int32_t floor_xp_permille(std::string_view floor) const;
};

// progression.json's text into out: every key known, every number an integer in range; false with err otherwise.
bool load_progression_json(std::string_view text, ProgressionDef &out, std::string &err);

// ---------------------------------------------------------------------------
// State. As RaidState's: no padding, so raid_checksum() can hash the bytes.

struct ProgressionPlayer {
	int32_t kills = 0;     // XP from monster KOs
	int32_t players = 0;   // XP from players defeated
	int32_t loot = 0;      // XP from items taken
	int32_t paid = 0;      // 1 once this player's death has paid its finisher (once a raid)
	int32_t downed = 0;    // 1 while a down sequence runs (EV_DOWN until a revive or the KO)
	int32_t by_slot = -1;  // the down sequence's finisher so far: a player slot, -1 none (a monster, a bleed)
	int32_t by_team = -1;  // that player's team
	int32_t reserved = 0;  // always 0
};

struct ProgressionState {
	ProgressionPlayer players[kMaxPlayers];
	uint16_t chest_paid[kMaxChests]; // a bit per chest slot that has paid its item's XP
	uint8_t body_paid[kMaxBodies];   // a bit per monster body drop slot that has paid
	int32_t body_tick[kMaxBodies];   // the DropBody tick body_paid belongs to: a reused body entry pays afresh
	int32_t ever = 0;                // 1 once any player has earned XP: from then on the state is in raid_checksum()
	int32_t reserved = 0;            // keeps the state a whole number of 8-byte words; always 0
};

static_assert(std::is_trivially_copyable_v<ProgressionState>, "ProgressionState must stay POD");
static_assert(sizeof(ProgressionPlayer) == 32 && alignof(ProgressionPlayer) == 4);
static_assert(kMaxContainerSlots <= 16 && kDropSlots <= 8, "a paid mask holds every slot");
// 2376: 32 players of 32 (2120 with 24), 32 chest masks of 2, 256 body masks of 1 and 256 ticks of 4, the flag and its pad.
constexpr size_t kProgressionStateSize = 2376;
static_assert(sizeof(ProgressionState) == kProgressionStateSize,
		"ProgressionState's layout changed: update kProgressionStateSize deliberately");

// A player slot's XP for the result (raid_result's xp).
struct XpResult {
	int32_t kills = 0;
	int32_t players = 0;
	int32_t loot = 0;
	int32_t earned = 0; // kills + players + loot
	int32_t extract = 0; // extracted or cleared: the flat grant (#1498); 0 otherwise
	int32_t bonus = 0;   // extracted or cleared: (earned + extract) x extract_bonus_permille / 1000
	int32_t kept = 0;    // what the Ledger adds: earned + extract + bonus, or earned x kept_on_death_permille / 1000; 0 while running
};

} // namespace combat
