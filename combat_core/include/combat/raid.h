// The raid module (#601, epic #600): the offline extraction slice's data and state.
//
// The raid's state is its own module state beside the combat state (decided 2026-11-11, docs/decisions.md):
// RaidState sits next to State in World, has its own snapshot, restore and checksum (World::raid_snapshot,
// raid_restore, raid_checksum), and no raid field is in State, so no combat checksum moves for the raid.
//
// Its data is poses/items.json and poses/raid.json (poses/README.md), a level's "raid" block, and an optional
// override file over both (#623, offline only). Every number of the slice is a value there, none in code: the
// layout below only caps how many of a thing the state can hold, and the loaders refuse data beyond a cap.
//
// #601 declares the data, the state, the input and the events; no rule reads them yet. The rules come in their
// own files: items.cpp (#602, #603), seams.cpp (#604) and raid.cpp (#605).
#pragma once

#include "combat/downed.h"
#include "combat/gear_tiers.h"
#include "combat/types.h"
#include "combat/weight.h"

#include <cstdint>
#include <string>
#include <string_view>
#include <type_traits>
#include <vector>

namespace combat {

// ---------------------------------------------------------------------------
// The layout's capacities (raising one is a raid layout change: it moves raid checksums only)

constexpr int kWornSlots = 17;          // WornSlot's count (raid.json worn_slots; worn_slot_name)
constexpr int kMaxBagSlots = 50;        // raid.json bag_slots is at most this; a stack takes one slot (#1353)
constexpr int kHeldSlots = kWornSlots + kMaxBagSlots; // what a dead player's body holds
constexpr int kMaxContainerSlots = 16;  // raid.json container_slots is at most this
constexpr int kMaxChests = 32;          // a level's raid.chests
constexpr int kMaxPiles = 64;           // items dropped on the ground
constexpr int kSeams = 3;               // a level's raid.seams: exactly this many
constexpr int kMaxItemDefs = 256;       // items.json items (ItemRef::def is an int16)
constexpr int kRaidActionRing = 64;     // raid actions pending at once
constexpr int kMaxStack = 128;          // #1353: items.json stack is at most this (ItemRef keeps count less one in 7 bits)

// ---------------------------------------------------------------------------
// Data: poses/items.json

enum ItemKind : int32_t {
	ITEM_WEAPON = 0, // worn in the weapon slot: stats.damage (permille of dealt damage)
	ITEM_ARMOUR,     // worn in an armour slot (worn_takes_armour): stats.armor (#1335: a rating in hundredths)
	ITEM_POTION,     // drunk: stats.heal (health)
	ITEM_VALUABLE,   // sells only
	ITEM_KEY,        // raid-only (#1217): never worn, never rolled or dropped, one per player, gone at extraction
	ITEM_KIND_COUNT
};

// An item kind's name in items.json (weapon, armour, potion, valuable, key) and the kind a name is (-1: none).
int item_kind_from_name(std::string_view name);

// The worn slots, as Dark and Darker lays them out (decisions.md, 2026-11-14): one main and one secondary weapon (#2263,
// 2026-12-06: the second weapon set is gone), seven pieces of armour, a necklace, two rings and six utility slots. The
// first four keep their places from the four-slot layout. An item's def names the first slot of its group
// (ItemDef::slot) and fits every slot of it (worn_fits): a ring either ring, a utility item any utility slot. The
// secondary slot (WORN_SHIELD) takes a shield or a quiver, whichever the class wields (ItemDef::equipment_class),
// and stays empty under a two-handed weapon (ItemDef::two_handed).
enum WornSlot : int32_t {
	WORN_NONE = -1,  // valuables
	WORN_WEAPON = 0, // the main weapon
	WORN_HEAD,
	WORN_BODY,       // the chest piece
	WORN_SHIELD,     // the secondary weapon: a shield or a quiver
	WORN_LEGS,
	WORN_HANDS,
	WORN_FEET,
	WORN_BACK,
	WORN_NECKLACE,
	WORN_RING,
	WORN_RING_2,
	WORN_UTILITY,
	WORN_UTILITY_2,
	WORN_UTILITY_3,
	WORN_UTILITY_4,
	WORN_UTILITY_5,
	WORN_UTILITY_6,
	WORN_SLOT_COUNT
};
static_assert(WORN_SLOT_COUNT == kWornSlots);

// A worn slot's name in poses/ and in "worn:<name>" ("" past the layout), and the slot a name is (-1: none).
const char *worn_slot_name(int slot);
int worn_slot_from_name(std::string_view name);

// The first slot of `slot`'s group: what an item made for the group names (WORN_RING_2 -> WORN_RING).
constexpr int worn_group(int slot) {
	return slot == WORN_RING_2                               ? WORN_RING
			: slot >= WORN_UTILITY && slot < WORN_SLOT_COUNT ? WORN_UTILITY
															 : slot;
}

// An item whose def names `item_slot` may be worn in `slot`.
constexpr bool worn_fits(int item_slot, int slot) {
	return item_slot >= 0 && slot >= 0 && slot < WORN_SLOT_COUNT && worn_group(slot) == item_slot;
}

// A slot whose armour counts for its wearer: every armour piece, the necklace, the rings and the shield in hand.
constexpr bool worn_takes_armour(int slot) {
	return slot == WORN_HEAD || slot == WORN_BODY || slot == WORN_SHIELD ||
			(slot >= WORN_LEGS && slot <= WORN_RING_2);
}

enum Rarity : int32_t {
	RARITY_COMMON = 0,
	RARITY_RARE,
	RARITY_COUNT
};

// One item; its index in ItemsDef::items is its def id (ItemRef::def). The game reads name and text from the file.
struct ItemDef {
	std::string id;
	std::string equipment_class;
	bool available_to(const std::string &actor_class) const {
		return equipment_class == "any" || (!actor_class.empty() && equipment_class == actor_class);
	}
	int kind = ITEM_VALUABLE;
	int slot = WORN_NONE;
	int rarity = RARITY_COMMON;
	int32_t damage_permille = 1000; // weapons: multiplies dealt damage (#591's ActorState::damage_permille)
	int32_t armor = 0;              // #1335: armour, its rating in hundredths of a point (gear_tiers.h); worn ones add
	int32_t tier = 0;               // #1335: 1 to 5 (gear_tiers.h), 0 none
	// #1337: an accessory's one stat (gear_tiers.h): of the class's base health, stamina points, hundredths of a point
	// of stamina a second, of the kind's mana, of its mana regen.
	int32_t max_hp_permille = 0;
	int32_t max_stamina = 0;
	int32_t stamina_regen_centi = 0;
	int32_t max_mana_permille = 0;
	int32_t mana_regen_permille = 0;
	int32_t powers = 0;             // #1336: a weapon's PowerTag (gear_tiers.h)
	int32_t guard_permille = 0;     // #1338: a shield's saving of a block's stamina cost (gear_tiers.h)
	int32_t armor_class = ARMOR_CLASS_NONE; // #1335: a body, head, legs, hands, feet or back piece's construction
	int32_t heal = 0;               // potions: the health one gives
	int32_t value = 0;              // gold; the trader's prices (game-only until phase 5)
	int32_t stack = 1;              // #1353: the most one slot holds (items.json "stack"; 1 = it does not stack)
	int32_t mass_g = 0;             // #1333: its mass in grams (items.json "mass_g", weight.h); tier never adds mass
	bool two_handed = false;        // #2263: a weapon that takes both hands; the secondary slot stays empty under it
	bool quiver = false;            // #2263: a secondary-slot piece that is a quiver, not a shield (no bulk, no guard)
};

// A chest's loot table: every_item (one of each item in file order: the test chest), `rolls` items, each drawn
// by its rarity's weight from every item but the excluded ones, or (#1854) `draws`: one item per draw, in order,
// picked evenly from that draw's list (an id listed twice is twice as likely). A key is never in a table (#1217).
struct LootTableDef {
	std::string name;
	bool every_item = false;
	int rolls = 0;                        // with draws: their count
	int32_t weight[RARITY_COUNT] = {};
	std::vector<int> exclude;             // item def ids
	std::vector<std::vector<int>> draws;  // #1854: item def ids, one list a slot
	int eligible_count(const std::vector<ItemDef> &items) const; // keys never count (#1217)
	bool eligible(const std::vector<ItemDef> &items, int def) const;
};

struct ItemsDef {
	std::vector<ItemDef> items;        // file order
	std::vector<LootTableDef> tables;  // sorted by name
	// Read by the game only until phase 5 moves the trader and the stash to the server (#607, #608).
	int32_t sell_rate_permille = 500;  // the trader pays floor(value x this / 1000)
	int32_t starting_gold = 300;       // a new Ledger's gold
	std::vector<int> trader_stock;     // item def ids the trader sells, at their value

	int find(std::string_view id) const;
	int find_table(std::string_view name) const;
};

// #1854: a table's "draws" as JSON text (items.cpp): 1 to kMaxContainerSlots lists of 1 to kMaxDrawItems known item
// ids, no key. Fills t.draws and t.rolls, or returns false with err set.
constexpr int kMaxDrawItems = 64;
bool parse_loot_draws(std::string_view text, const ItemsDef &items, LootTableDef &t, std::string &err);

// ---------------------------------------------------------------------------
// Data: poses/raid.json. Every raid time is in ticks at 60 Hz, wall-clock: the tempo (#495) never scales it.

// #1796, Run Through: an extraction under min_ticks of raid time, or with under min_xp raid XP earned (only while a
// floor counts XP, #1020), brings every item home with its found-in-raid mark cleared. raid.json's "run_through"
// (min_raid_s, min_raid_xp); the test preset sets both to 0.
struct RunThroughDef {
	int32_t min_ticks = 0;
	int32_t min_xp = 0;
};

// Why an extraction was a Run Through (World::run_through): none, the time floor, the XP floor (time first).
enum RunThrough : int32_t {
	RUN_THROUGH_NONE = 0,
	RUN_THROUGH_TIME,
	RUN_THROUGH_XP,
};
const char *run_through_name(int why); // "", "time", "xp"

struct SeamDef {
	int32_t channel_ticks = 0;   // the tear's channel
	int32_t open_ticks = 0;      // how long a torn seam stays open
	int32_t shut_ticks = 0;      // how long it then stays healed shut
	int32_t first_tear_tick = 0; // the raid tick from which seams can be torn
	Real reach_m = 0;            // how close a player must stand to tear
	Real extract_radius_m = 0;   // how close to an open seam a player extracts
	Real sound_m = 0;            // the game's: how far the tear is heard
	Real light_m = 0;            // the game's: how far its light is seen; 0 = floor-wide
};

struct RaidRulesDef {
	int bag_slots = 0;
	int stash_slots = 0;     // the game's (#607)
	int container_slots = 0; // a chest's or a pile's slots
	Real loot_reach_m = 0;
	int32_t timer_ticks = 0; // the raid's length
	SeamDef seam;
	DownDef down; // #836: downed and revive (downed.h)
	WeightDef weight; // #1333: the carry limit (weight.h)
	BulkDef bulk;     // #1334: armour bulk (weight.h)
	RunThroughDef run_through;        // #1796
	uint32_t channel_interrupts = 0; // #660: the commands that end a channel (tear, revive), one bit per Command
	std::vector<std::string> presets; // their names, sorted; a level's raid.preset picks one
};

// ---------------------------------------------------------------------------
// Data: a level's "raid" block

struct RaidSpotDef {
	Real x = 0;
	Real z = 0;
	Real yaw_deg = 0;
};

struct RaidChestDef {
	RaidSpotDef spot;
	std::string table; // a loot table's name in items.json
	int table_id = -1; // its index in ItemsDef::tables, once items.json is loaded
};

struct RaidLevelDef {
	bool has_raid = false; // without a block the level behaves exactly as before #601
	std::string preset = "normal";
	RaidSpotDef seams[kSeams];
	std::vector<std::vector<RaidSpotDef>> squad_starts; // roster order within each squad, team 1 first
	std::vector<RaidChestDef> chests; // at most kMaxChests
};

// One number of the raid (#623's tuning page): its key is its path in an override file, `raid.<path in raid.json>`
// or `items.<path in items.json>` with the items addressed by id (`items.items.arming_sword.value`); value is the one
// in effect, def the one from poses/ (with the level's preset).
struct RaidTunable {
	std::string key;
	double value = 0;
	double def = 0;
};

// The raid's data as loaded: the sources are kept so that a level, a preset or an override rebuilds it.
struct RaidData {
	std::string items_text;     // poses/items.json
	std::string raid_text;      // poses/raid.json
	std::string overrides_text; // the override file (#623); "" = none
	RaidLevelDef level;
	bool ready = false; // items.json and raid.json are both loaded
	bool tuned = false; // the override file changes at least one value
	// In effect: poses/, then the level's preset, then the overrides.
	ItemsDef items;
	RaidRulesDef rules;
	std::vector<RaidTunable> tunables; // every number in items.json and raid.json, items in file order, else by key
};

// Rebuilds data's items, rules and tunables from its texts and level; on failure fills err and leaves data as it
// was. A part not loaded yet is skipped; the checks across files (a chest's table, the preset, the test chest's
// size) run once both files are in.
bool build_raid_data(RaidData &data, std::string &err);
// The `down` block of data's raid.json (#836, downed.cpp), the last step of build_raid_data: its keys, and its numbers
// in effect from the tunables into data.rules.down; false with err on a bad block. Nothing before raid.json loads.
bool load_down_rules(RaidData &data, std::string &err);
// raid.json's `channel_interrupts` (#660, seams.cpp): a list of command names (command.h's), the level's preset's
// when it has one, into data.rules.channel_interrupts; an unknown name or a missing key fails with err.
bool load_channel_interrupts(RaidData &data, std::string &err);
// raid.json's `run_through` block (#1796, run_through.cpp): min_raid_s (0 to four hours) and min_raid_xp (0 to a
// million), whole numbers, in effect from the tunables into data.rules.run_through; a missing block or key, another
// key or a number out of range fails with err.
bool load_run_through(RaidData &data, std::string &err);

// A level's "raid" block (data.cpp): fills level (has_raid false when there is none) and, when there is one, the
// level's text without it in arena_text (else arena_text is left empty: load the text as it is). Refuses a level
// with both "raid" and "exit": a raid's ways out are its seams.
bool load_level_raid_json(RaidLevelDef &level, std::string_view text, std::string &arena_text, std::string &err);

// ---------------------------------------------------------------------------
// State. Layout rule as State's (state.h): no padding anywhere, so raid_checksum() can hash the bytes; the
// static_asserts below enforce it.

enum ItemFlag : uint8_t {
	ITEM_FOUND_IN_RAID = 1, // picked up in a raid; kept through extraction; never set on what was bought or brought in
};

// #1994: an item's instance id. 0: none (an offline Ledger's item, a test's). Below kRaidUid: the account's, from the
// save, kept through the raid; from kRaidUid: minted in this raid (World::mint_uid: a chest's fill, a monster's drop,
// a split's new stack), in mint order, so a replay mints the same; the server stamps an account uid at extraction.
constexpr uint32_t kRaidUid = 0x80000000u;

// An item in a slot. def -1 = the slot is empty.
struct ItemRef {
	int16_t def = -1;   // ItemsDef::items index
	uint8_t flags = 0;  // ItemFlag in bit 0; #1353: bits 1 to 7 the stack's count less one (stacks.h, item_count)
	int8_t owner = -1;  // the player slot that brought it in; -1 = the raid made it (a chest)
	uint32_t uid = 0;   // #1994: the item's instance id (kRaidUid)
};

enum RaidOutcome : int32_t {
	RAID_RUNNING = 0,
	RAID_EXTRACTED,
	RAID_DIED,
	RAID_TIMED_OUT,
};

// Per player slot (ActorState::player_slot, #585).
// #1999, the safe slot (docs/design/economy-plan.md 4.4, decided): bag slot 0 takes only a valuable or a key (a take,
// a split or an unequip never fills it, and a split into it of another kind is refused; a merge only adds the item
// already there); on any death its item stays
// there when it is a valuable, never in the body's held record, and raid_result gives it home with its own mark (a key,
// raid-only, goes with the rest: a Bell sigil returns as before).
constexpr int kSafeBagSlot = 0;
bool safe_kind(int item_kind);

struct RaidPlayerState {
	ItemRef worn[kWornSlots];     // WornSlot order
	ItemRef bag[kMaxBagSlots];    // the first raid.json bag_slots are in use; bag[kSafeBagSlot] the safe slot
	ItemRef held[kHeldSlots];     // what its body holds after death: worn, then bag
	int32_t outcome = RAID_RUNNING;
	int32_t outcome_tick = 0;
	int32_t channel_seam = -1;    // the seam it is tearing, -1 = none
	int32_t channel_ticks = 0;    // ticks of the tear so far
};

// A chest or a pile on the ground.
struct ContainerState {
	int32_t active = 0;
	Real x = 0;
	Real z = 0;
	ItemRef items[kMaxContainerSlots]; // the first raid.json container_slots are in use
};

enum SeamPhase : int32_t {
	SEAM_DORMANT = 0, // can be torn (from seam.first_tear_tick)
	SEAM_OPEN,        // torn: players within extract_radius_m extract
	SEAM_SHUT,        // healed shut for seam.shut_ticks
};

struct SeamState {
	int32_t phase = SEAM_DORMANT;
	int32_t ticks_left = 0; // in SEAM_OPEN or SEAM_SHUT
	int32_t opened_by = -1; // the player slot that tore it
};

// A player's delver body (#874): the figure it is drawn as, chosen with New Delver and kept in the online save. No
// rule reads it; it travels with the raid so that every client dresses every player in its own body.
enum DelverBody : uint8_t {
	BODY_FEMALE = 0, // the Ledger's default, and a loadout's without "body"
	BODY_MALE,
	BODY_COUNT
};

struct RaidState {
	RaidPlayerState players[kMaxPlayers];
	ContainerState chests[kMaxChests]; // a level's raid.chests, in file order
	ContainerState piles[kMaxPiles];
	SeamState seams[kSeams];           // a level's raid.seams, in file order
	int32_t raid_tick_end = 0;         // the tick the timer runs out
	int32_t raid_over = 0;
	uint32_t rng = 0;                  // the raid's rng word (chest rolls), seeded from the world seed
	uint32_t next_uid = 0;             // #1994: the last raid uid minted (kRaidUid | n)
	uint32_t uid_reserved = 0;         // keeps RaidState a whole number of 8-byte words; always 0
	// #874: per player slot, a DelverBody, set at spawn from the loadout. Last, so raid_checksum() can leave it out
	// while every body is BODY_FEMALE: no raid script without a male delver moves its checksum.
	uint8_t player_body[kMaxPlayers] = {};
	// #1337: per player slot, the health its accessories add to its max_hp (raid_stats), so a swap takes off what the
	// last one gave. Last, hashed only once one is non-zero: no raid script without a health accessory moves.
	int32_t hp_bonus[kMaxPlayers] = {};
};

static_assert(std::is_trivially_copyable_v<RaidState>, "RaidState must stay POD");
static_assert(sizeof(ItemRef) == 8 && alignof(ItemRef) == 4);
static_assert(sizeof(RaidPlayerState) == (kWornSlots + kMaxBagSlots + kHeldSlots) * 8 + 16 &&
		alignof(RaidPlayerState) == 4);
static_assert(sizeof(ContainerState) == 12 + kMaxContainerSlots * 8 && alignof(ContainerState) == 4);
static_assert(sizeof(SeamState) == 12);
static_assert(sizeof(RaidState) ==
				kMaxPlayers * sizeof(RaidPlayerState) + (kMaxChests + kMaxPiles) * sizeof(ContainerState) +
						kSeams * sizeof(SeamState) + 20 + kMaxPlayers + 4 * kMaxPlayers,
		"RaidState must have no padding");
static_assert(kMaxPlayers % 8 == 0, "player_body keeps RaidState a whole number of 8-byte words (state_hash)");
// Shield slot: 16 players of 128, 96 containers of 76, 3 seams of 12, timer/end/rng; #874: 16 bodies of 1; #1337:
// 16 health bonuses of 4. 21096 (M34, squads of four): 24 players of 568, 24 bodies, 24 health bonuses. 40496 (#1994,
// an ItemRef of 8 with its uid): 24 players of 1120, 96 containers of 140, the uid counter and its pad. 39728 (#2263,
// the second weapon set gone: 17 worn slots): 24 players of 1088.
// The standalone raid snapshot layout changes; the combat State layout does not.
constexpr size_t kRaidStateSize = 39728;
static_assert(sizeof(RaidState) == kRaidStateSize, "RaidState's layout changed: update kRaidStateSize deliberately");

// ---------------------------------------------------------------------------
// Input: a raid action, tick-stamped per actor (World::push_raid_action) and recorded in a replay's "raid" list.

enum RaidOp : int32_t {
	RAID_TAKE = 0, // from a chest, a pile or a dead player's body into the bag
	RAID_DROP,     // from the bag or a worn slot onto the ground
	RAID_EQUIP,    // from the bag into its worn slot
	RAID_UNEQUIP,  // from a worn slot into the bag
	RAID_TEAR,     // start tearing a seam
	RAID_REVIVE,   // #836: start reviving a down player (index: its actor), F pressed
	RAID_REVIVE_STOP, // #836: F released: ends the actor's revive, if any
	RAID_OPEN,     // #1010: open a chest or a body (chest:n, body:n) and start revealing its items
	RAID_CLOSE,    // #1010: close that place (chest:n, body:n), if it is the one open
	RAID_INTERACT, // #1209: start channelling an objectives place (index: the place; objectives.h, rules #1213)
	RAID_SPLIT,    // #1353: count items of bag:n's stack into bag slot `slot`, empty (-1: the first free one)
	RAID_MERGE,    // #1353: bag:n's stack (count of it; 0 all) onto bag slot `slot`'s stack of the same item
	RAID_GIVE_UP,  // #1501: a down player gives up: it dies at once (downed.cpp)
	RAID_SORT,     // group the bag by item kind and descending tier
	RAID_OP_COUNT
};

// Where an item comes from (a replay's "from": "chest:n", "pile:n", "bag:n", "worn:weapon|head|body|shield",
// "body:n").
enum RaidPlace : int32_t {
	PLACE_NONE = -1,
	PLACE_CHEST = 0,
	PLACE_PILE,
	PLACE_BAG,
	PLACE_WORN,
	PLACE_BODY, // #900: a dead player's body, n its index in State::bodies; its slots are its held record (worn, bag)
				// (take, open and close only)
	PLACE_COUNT
};

struct RaidAction {
	int op = RAID_TAKE;
	int place = PLACE_NONE; // from
	int index = 0;          // its slot, chest, pile or body; a WornSlot for PLACE_WORN; revive: the down actor;
							// interact: the objectives place (#1209)
	int slot = -1;          // take: the container's or body's held slot, -1 = its first item (unused by the other ops)
	int seam = -1;          // tear only
	int count = 0;          // #1353: split, how many (at least 1); merge, how many (0: the whole stack); else 0
};

const char *raid_op_name(int op);
int raid_op_from_name(std::string_view name);
const char *raid_place_name(int place);
// The layout's bounds an action's input is checked against (push_raid_action, a replay, a recording): how many of a
// place there are (0 for none), and how many slots a take from it may name.
int raid_place_size(int place);
int raid_take_slots(int place);
// Whether an op may name a place: a body only for take, open and close (#900, #1010); open and close only a chest or a
// body.
bool raid_place_fits(int op, int place);
const char *raid_outcome_name(int outcome);
// A DelverBody's name, "female" or "male" (#874; "" for no body); -1 for a name that is none.
const char *delver_body_name(int body);
int delver_body_from_name(std::string_view name);
const char *seam_phase_name(int phase);

} // namespace combat
