// Downed and revive (#836, #926, Arc Raiders style; decided 2026-11-12, everyone goes down 2026-11-13): the module's
// data, state and names.
//
// In a raid level every player at 0 health goes down instead of dying, solo too. Down, it bleeds a pool of health
// empty, may crawl, monsters leave it alone, and any hit still on its way drains the pool; any standing player
// within reach holding F (the raid action `revive`) channels it back up at a quarter health; inside an open seam it
// extracts; the raid action `give_up` (#1501) ends it at once. The rules are downed.cpp's; every number is poses/raid.json's `down` block.
//
// DownState is its own module state beside RaidState (as the raid's is beside State): one entry per player slot,
// snapshot and restored apart (World::down_snapshot, down_restore), folded into raid_checksum() only once a player
// has gone down, so no raid script without a down moves its checksum, and no combat checksum moves at all.
#pragma once

#include "combat/types.h"

#include <cstddef>
#include <cstdint>
#include <string>
#include <type_traits>

namespace combat {

// The bound on every `down.*_ticks` value and on an item's revive_ticks_squadmate: four hours of ticks.
constexpr int32_t kMaxDownTicks = 60 * 60 * 60 * 4;

// poses/raid.json's `down` block. Ticks are wall-clock at 60 Hz, never tempo-scaled, like the rest of raid.json.
struct DownDef {
	int32_t bleed_ticks = 0;          // a fresh pool bleeds empty over this many ticks
	int32_t hp = 0;                   // the pool's health: each hit drains its damage from it
	Real crawl_speed_mps = 0;         // a down player's crawl
	int32_t revive_ticks = 0;         // the revive's channel
	Real revive_reach_m = 0;          // how close the reviver stands
	int32_t revive_hp_permille = 0;   // the revived player's health, per mille of its max_hp
	int32_t give_up_hold_ticks = 90;  // #1501: the game's hold on F to give up; the sim never reads it (SPEC-0017 bridge)
	int32_t execute_ticks = 0;        // SPEC-0001 AC-7: the execute finisher's channel on a down rival
	int32_t crawl_bleed_permille = 1000; // SPEC-0001 AC-8: the bleed per tick while crawling, per mille of hp
	int32_t stranger_revive_item = -1; // SPEC-0003: the item def a stranger revive needs carried (down.stranger_revive_item), -1 = null: no gate
};

// Per player slot (ActorState::player_slot). The pool is in points: hp x bleed_ticks when it goes down, minus hp a
// tick, minus damage x bleed_ticks a hit; the game shows ceil(pool / bleed_ticks).
struct DownPlayer {
	int32_t down = 0;          // 1 while down
	int32_t pool = 0;          // pool points left
	int32_t reviver = -1;      // the player slot reviving it, -1 = none
	int32_t reviving = -1;     // as a reviver: the player slot it revives, -1 = none
	int32_t channel_ticks = 0; // as a reviver: ticks of its channel so far
	int32_t downer = -1;       // the actor whose hit put it down
	int32_t down_tick = 0;     // the tick it went down (the bleed starts on the next one)
	int32_t executing = -1;    // SPEC-0001 AC-7, as an executor: the player slot it finishes, -1 = none
							   // (channel_ticks counts it: a player revives or executes, never both)
};

// SPEC-0003 (revive_item.cpp), per reviver slot: its revive's channel, fixed on the start tick. It never changes while
// the channel runs. The stone cannot leave the reviver's inventory meanwhile: World::raid_transfer_refusal refuses
// every take, drop, equip, unequip, sort and stack move of a reviver `busy`.
struct ReviveChannel {
	int32_t ticks = 0;  // the channel's length: down.revive_ticks, or a carried stone's revive_ticks_squadmate; 0 = none
	int32_t stone = -1; // the item def the revive uses up when it completes (consume_on_revive), -1 = none
};

struct DownState {
	DownPlayer players[kMaxPlayers];
	int32_t ever = 0; // 1 once a player has gone down: from then on players and ever are in raid_checksum()
	ReviveChannel channels[kMaxPlayers]; // SPEC-0003: by the reviver's slot, set while DownPlayer::reviving >= 0
	int32_t stone_ever = 0; // SPEC-0003: 1 once a revive started with a stone: from then on channels too
};

static_assert(std::is_trivially_copyable_v<DownState>, "DownState must stay POD");
static_assert(sizeof(DownPlayer) == 32 && alignof(DownPlayer) == 4);
static_assert(sizeof(ReviveChannel) == 8 && alignof(ReviveChannel) == 4);
// 1288: 32 players of 32 and the flag (1028, the part raid_checksum() folds in once a player went down; 900 with
// 28-byte players before SPEC-0001's execute), then SPEC-0003's 32 channels of 8 and their flag. Without a stone revive
// raid_checksum() reads only the first 1028 bytes, so no earlier raid script's checksum moves.
constexpr size_t kDownStateSize = 1288;
constexpr size_t kDownPlayersBytes = 1028;
static_assert(sizeof(DownState) == kDownStateSize, "DownState's layout changed: update kDownStateSize deliberately");
static_assert(offsetof(DownState, channels) == kDownPlayersBytes, "players and ever stay DownState's first 1028 bytes");

// How a revive's channel ended: EV_REVIVE_END's detail, and the execute's (EV_EXECUTE_END, SPEC-0001 AC-7): done
// there is the target finished.
enum ReviveEnd : int32_t {
	REVIVE_DONE = 0, // the down player stands
	REVIVE_RELEASED, // F released (revive_stop)
	REVIVE_HIT,      // a hit on the reviver
	REVIVE_MOVED,    // the reviver moved
	REVIVE_COMMAND,  // the reviver pressed another command
	REVIVE_REACH,    // the reviver left down.revive_reach_m
	REVIVE_DOWN,     // the reviver went down or was KO'd
	REVIVE_GONE,     // the down player died or left
};

// Why a down player's KO came: EV_DOWN_OUT's detail.
enum DownOut : int32_t {
	DOWN_OUT_FINISHED = 0, // an enemy hit emptied the pool
	DOWN_OUT_BLED_OUT,     // the pool bled empty
	DOWN_OUT_SQUAD_OUT,    // never emitted since #926 (everyone stays down); kept so the names do not move
	DOWN_OUT_RAID,         // the raid's timer, a quit or a despawn
	DOWN_OUT_GAVE_UP,      // #1501: the player gave up (raid action give_up)
};

const char *revive_end_name(int end);
const char *down_out_name(int out);

} // namespace combat
