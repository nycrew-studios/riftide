// The Weeping Falls objectives (#1209, epic #1208; design docs/areas/dungeon-falls-objectives.md and its edge cases,
// #1182): the module's data, state, input and names. The rules live in their own files,
// each run from step_objectives, the first step of step_raid (interact.cpp #1213, ward.cpp #1215, sigils.cpp #1221,
// reliquary.cpp #1222, doors.cpp #1224, carry.cpp #1226).
//
// ObjectivesState is its own module state beside RaidState: snapshot and restored apart (World::objectives_snapshot,
// objectives_restore) and hashed apart (World::objectives_checksum), folded into raid_checksum() only while `on`. It is
// on from a level whose raid block has an "objectives" block, so no raid script without one moves its checksum, and no
// combat checksum moves at all.
//
// Its numbers are poses/raid.json's `objectives` block (tunables raid.objectives.*); its places are the level's
// raid.objectives block. Unknown keys are refused in both.
#pragma once

#include "combat/raid.h"
#include "combat/types.h"

#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <type_traits>
#include <vector>

namespace combat {

// ---------------------------------------------------------------------------
// The layout's capacities (raising one is an objectives layout change: it moves objectives raid checksums only)

constexpr int kMaxPlaces = 16; // a level's objectives.places: levers and the reliquary
constexpr int kMaxSigils = 3;  // a level's objectives.sigils: the three Bell sigils
constexpr int kMaxDoors = 4;   // a level's objectives.doors
constexpr int kDoorPoints = 2; // a door is one segment: its two end points
constexpr int kMaxChasms = 16; // a level's objectives.chasms: no-loot boxes (a key item there returns, #1221)

// ---------------------------------------------------------------------------
// Data: poses/raid.json's `objectives` block. Ticks at 60 Hz, wall-clock, like the rest of raid.json.

struct ObjectivesDef {
	bool loaded = false;
	Real interact_reach_m = 0;           // how close a player must stand to channel a place (#1213)
	int32_t lever_channel_ticks = 0;     // a lever's channel (#1213, #1224)
	int32_t door_open_ticks = 0;         // how long a pulled lever's door stays open (#1224)
	int32_t hold_ticks = 0;              // the bell hold's meter (#1215)
	Real hold_radius_m = 0;              // its circle (#1215)
	int32_t reliquary_channel_ticks = 0; // the reliquary's unseal channel (#1222)
	int32_t hit_pause_ticks = 0;         // a hit pauses a pause-on-hit channel this long (#1213)
	int32_t toll_cooldown_ticks = 0;     // at most one toll per place this often (#1213)
	int32_t toll_marker_ticks = 0;       // the game's: how long a toll's compass mark shows
	int32_t sigil_return_ticks = 0;      // a sigil out of play returns to its chest after this (#1221)
	int32_t sigil_pulse_ticks = 0;       // carriers pulse this often once the boss is awake (#1221)
	int32_t spawn_cutoff_tick = 0;       // no new squad from this raid tick (#1222)
	int32_t carry_speed_permille = 0;    // the clapper carrier's speed (#1226)
	int32_t carry_toll_ground_ticks = 0; // the clapper tolls again once it lay this long on the ground (#1226)
};

// raid.json's `objectives` block from data's raid text into out (World::set_raid_data, once build_raid_data passed):
// the file's block checked as written, then the numbers in effect (the level's preset and the overrides, the tunables
// raid.objectives.*) laid over it and checked again; false with err on a bad or missing block. Before raid.json
// loads, out stays empty (not loaded).
bool load_objectives_rules(const RaidData &data, ObjectivesDef &out, std::string &err);

// ---------------------------------------------------------------------------
// Data: a level's raid.objectives block

// A place's kind: what its channel does when it completes.
enum ObjectiveKind : int32_t {
	OBJECTIVE_LEVER = 0, // opens its door from its side (#1224)
	OBJECTIVE_RELIQUARY, // unseals its chest with a Bell sigil, once per raid (#1222)
	OBJECTIVE_HINGED_DOOR, // toggles its leaf from either side
	OBJECTIVE_KIND_COUNT
};

struct ObjectivePlaceDef {
	int kind = OBJECTIVE_LEVER;
	Real x = 0;
	Real z = 0;
	int door = -1;  // the operated door: an index in doors
	int side = 0;   // a lever's side of its door, 0 or 1
	int chest = -1; // a reliquary's chest: an index in the level's raid.chests
	int boss_spawn = -1; // optional ordinary boss spawn, independent of the ward
	int channel_ticks = 0; // 0 uses the shared reliquary duration
};

struct ObjectiveSigilDef {
	int chest = 0;    // the chest it starts in and returns to: an index in raid.chests
	std::string item; // its item's id in poses/items.json (#1217), resolved by its rule (#1221)
};

struct ObjectiveDoorDef {
	Real points[kDoorPoints][2] = {}; // the segment's ends, x then z
	Real radius_m = 0;                // its half thickness: what it blocks when closed (#1224)
	Real portcullis_height_m = 0;
	Real hinged_height_m = 0;         // points[0] is the hinge; the leaf parks 90 degrees to the right of the span
};

struct ObjectiveChasmDef {
	Real min_x = 0;
	Real min_z = 0;
	Real max_x = 0;
	Real max_z = 0;
};

struct ObjectivesLevelDef {
	bool has_objectives = false; // without a block the level's raid behaves exactly as before #1209
	std::vector<ObjectivePlaceDef> places; // at most kMaxPlaces; a place's index is its RAID_INTERACT index
	bool has_hold = false;
	Real hold_x = 0; // the bell hold's centre (#1215)
	Real hold_z = 0;
	int ward_spawn = -1; // the warded boss: an index in the level's spawns (#1215); -1 = none
	std::vector<ObjectiveSigilDef> sigils; // at most kMaxSigils
	std::vector<ObjectiveDoorDef> doors;   // at most kMaxDoors
	std::vector<ObjectiveChasmDef> chasms; // at most kMaxChasms
};

// A level's raid.objectives block (objectives_data.cpp) into out (has_objectives false when there is none); its
// places, doors and chests are checked against each other and the raid block's chests. out is left as it was on a
// failure.
bool load_level_objectives_json(ObjectivesLevelDef &out, std::string_view text, std::string &err);

// ---------------------------------------------------------------------------
// State. Layout rule as RaidState's: all int32_t, no padding, so the checksum can hash the bytes.

enum DoorPhase : int32_t {
	DOOR_CLOSED = 0, // blocks bodies and hits (#1224)
	DOOR_OPEN,       // for ticks_left more ticks
};

// Where a Bell sigil is (#1221); a view shows only this, never a holder or a position.
enum SigilWhere : int32_t {
	SIGIL_CHEST = 0, // in its chest (where it starts)
	SIGIL_CARRIED,   // in a live player's worn or bag slots
	SIGIL_GROUND,    // on a body or in a pile
	SIGIL_GONE,      // out of play: returns to its chest at return_tick
	SIGIL_CRUMBLED,  // removed once the reliquary is open
};

// A place's channel (#1213); a lever's (#1224) or the reliquary's (#1222) progress.
struct ObjectivePlaceState {
	int32_t channeller = -1;    // the actor channelling it, -1 = none
	int32_t progress_ticks = 0; // the channel so far (the reliquary keeps it across channellers)
	int32_t pause_ticks = 0;    // a pause-on-hit channel's pause left
	int32_t done = 0;           // 1 once the reliquary is unsealed (a lever never stays done)
	int32_t last_toll_tick = 0; // the raid tick of its last toll, 0 = none yet (raid ticks start at 1)
	int32_t boss_defeated = 0; // shared by the whole raid, survives the corpse's removal
	int32_t completion_tick = 0; // reconstruct the unseal marker without replaying its sound
};

// The Sanctuary bell hold (#1215): one shared meter.
struct ObjectiveHoldState {
	int32_t progress_ticks = 0;
	int32_t rung = 0;      // 1 once the meter filled: final
	int32_t rung_tick = 0; // the tick it rang
	int32_t reserved = 0;  // always 0
};

// The warded boss (#1215): its actor while it lives, and whether it woke or died.
struct ObjectiveWardState {
	int32_t actor = -1;    // the ward spawn's actor, -1 = none yet
	int32_t generation = 0; // its slot's generation, so a reused slot is not the boss
	int32_t awake = 0;     // 1 from the end of the tick the bell rang: for good
	int32_t dead = 0;      // 1 once it was KO'd
};

// The authority uses this sentinel in a filtered snapshot when a peer cannot locate a sigil.
constexpr int32_t kHiddenSigilHolder = -2;

// A Bell sigil (#1221).
struct ObjectiveSigilState {
	int32_t where = SIGIL_CHEST; // a SigilWhere
	int32_t holder_slot = -1;    // carrier slot, -1 for none, kHiddenSigilHolder in a filtered view
	int32_t return_tick = 0;     // while SIGIL_GONE: the tick it returns
	int32_t last_pulse_tick = 0; // its carrier's last compass pulse, 0 = none yet
};

// A door (#1224).
struct ObjectiveDoorState {
	int32_t phase = DOOR_CLOSED; // a DoorPhase
	int32_t ticks_left = 0;      // while DOOR_OPEN
	int32_t last_side = 0;       // the side of the last lever pulled: where a body exactly on the line is pushed
	int32_t reserved = 0;        // always 0
};

// The Bell clapper carry (#1226).
struct ObjectiveCarryState {
	int32_t holder_slot = -1;      // its carrier's player slot, -1 = none
	int32_t ground_since_tick = 0; // the tick it last came to lie on the ground, 0 = never
	int32_t tolled = 0;            // 1 once its first pickup tolled
	int32_t reserved = 0;          // always 0
};

struct ObjectivesState {
	ObjectivePlaceState places[kMaxPlaces]; // the level's objectives.places, in file order
	ObjectiveHoldState hold;
	ObjectiveWardState ward;
	ObjectiveSigilState sigils[kMaxSigils]; // the level's objectives.sigils, in file order
	ObjectiveDoorState doors[kMaxDoors];    // the level's objectives.doors, in file order
	ObjectiveCarryState carry;
	int32_t on = 0;       // 1 for a level with an objectives block: from then on the state is in raid_checksum()
	int32_t reserved = 0; // keeps the state a whole number of 8-byte words; always 0
};

static_assert(std::is_trivially_copyable_v<ObjectivesState>, "ObjectivesState must stay POD");
static_assert(sizeof(ObjectivePlaceState) == 28 && alignof(ObjectivePlaceState) == 4);
static_assert(sizeof(ObjectiveHoldState) == 16 && sizeof(ObjectiveWardState) == 16);
static_assert(sizeof(ObjectiveSigilState) == 16 && sizeof(ObjectiveDoorState) == 16);
static_assert(sizeof(ObjectiveCarryState) == 16);
// 616: 16 places of 28, the hold, the ward, 3 sigils, 4 doors and the carry of 16 each, the flag and its pad. A
// layout change moves only the checksums of raid scripts on a level with objectives.
constexpr size_t kObjectivesStateSize = 616;
static_assert(sizeof(ObjectivesState) == kObjectivesStateSize,
		"ObjectivesState's layout changed: update kObjectivesStateSize deliberately");
static_assert(kObjectivesStateSize % 8 == 0, "a whole number of 8-byte words");

// What a toll marks (EV_TOLL's value): the great bell, heard Dungeon-wide from its direction (#1213).
enum TollKind : int32_t {
	TOLL_LEVER = 0,      // a lever pulled: its door opens (#1224)
	TOLL_RELIQUARY,      // the reliquary's channel starts (#1222)
	TOLL_UNSEALED,       // the reliquary's channel completes (#1222)
	TOLL_HOLD_DONE,      // the bell hold filled (#1215)
	TOLL_WAKE,           // the warded boss wakes (#1215)
	TOLL_SIGIL_RETURN,   // a sigil out of play is back in its chest (#1221)
	TOLL_CARRY,          // the clapper picked up (#1226)
	TOLL_KIND_COUNT
};

const char *objective_kind_name(int kind);
int objective_kind_from_name(std::string_view name);
const char *door_phase_name(int phase);
const char *sigil_where_name(int where);
const char *toll_kind_name(int kind);

} // namespace combat
