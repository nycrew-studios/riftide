// The passive module (skills_v2 step 7, docs/research/skill-loadout.md section 6, P4a-P4f): the skill trees' upgrades,
// passives and ultimates as numeric mods on the sim's hooks. Data (PassiveData, built at load from
// poses/skills/<class>.json, poses/skills/rules.json and poses/expedition/classes.json) sits beside raid_data_ in
// World; state (PassiveState) sits beside skill_bar_, outside State, so ActorState's layout and every legacy checksum
// stay as they are. PassiveState joins raid_checksum() and the snapshot only once `ever` is set (an actor spawned with
// a learned set). Integers and permille only; actors in id order, nodes and mods in file order; no heap in the tick.
#pragma once

#include "combat/skill_bar.h"
#include "combat/types.h"

#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <type_traits>
#include <vector>

namespace combat {

// Capacities (code constants, not rules.json numbers): the node table per class (it sizes PassiveActor::learned) and
// the stack counters per class.
constexpr int kMaxPassiveNodes = 64;
constexpr int kMaxPassiveCounters = 4;
constexpr int kPassiveLearnedWords = kMaxPassiveNodes / 32;
static_assert(kPassiveLearnedWords * 32 == kMaxPassiveNodes);

// Node types (rules.json, docs/research/skill-loadout.md 4): the order of "active", "upgrade", "passive", "ultimate".
enum PassiveNodeType : int32_t { PN_ACTIVE = 0,
	PN_UPGRADE,
	PN_PASSIVE,
	PN_ULTIMATE };

// Triggers (a mod's "on"), fed from events in emit order (passive_note). Names: "dodge", "evade", "block",
// "guard_break", "hit_landed", "hit_taken", "kill", "skill".
enum PassiveTrigger : int32_t {
	PT_DODGE = 0,     // EV_MOVE_START of a Dodge move, for its actor
	PT_EVADE,         // EV_EVADE, for the dodger
	PT_BLOCK,         // EV_BLOCKED, for the blocker
	PT_GUARD_BREAK,   // EV_GUARD_BREAK, for the breaker
	PT_HIT_LANDED,    // EV_HIT, for the attacker
	PT_HIT_TAKEN,     // EV_HIT, for the target
	PT_KILL,          // the victim's first EV_DOWN or EV_KO this life, for its attacker (never both for one life)
	PT_SKILL,         // EV_MOVE_START of a move in the kind's skills mask
	PT_COUNT
};

// Effects. Query effects are read at a hook, summed per type, clamped by rules.json caps and applied once; triggered
// effects need an "on" and land in step_passives one tick after their event. Names are the PE_ name in lower case with
// the unit: "damage_bonus_permille", "damage_taken_permille", "cooldown_permille", "stamina_cost_permille",
// "mana_cost_permille", "guard_cost_permille", "move_speed_permille", "reach_permille", "reaction", "armour_frames",
// "cooldown_refund_permille", "cooldown_cut_ticks", "stamina_restore", "mana_restore", "heal_permille", "stack_add",
// "stack_clear".
enum PassiveEffect : int32_t {
	PE_DAMAGE_BONUS = 0, // a hit it lands: permille added to 1000 (cap hit_damage_bonus_permille)
	PE_DAMAGE_TAKEN,     // a hit it takes, after armour: permille added to 1000 (floor damage_taken_floor_permille)
	PE_COOLDOWN,         // a move's cooldown when it starts (floor cooldown_floor_permille)
	PE_STAMINA_COST,     // a move's stamina cost (floor cost_floor_permille)
	PE_MANA_COST,        // a move's mana cost (floor cost_floor_permille)
	PE_GUARD_COST,       // a blocked hit's stamina cost; scope "self" (the blocker's mods) or "target" (the attacker's)
	PE_MOVE_SPEED,       // walk and run speed (cap speed_bonus_permille)
	PE_REACH,            // the move's hitboxes and its hazards' radius (cap reach_bonus_permille)
	PE_REACTION,         // the hit's reaction becomes value (a reactions.json index); the first match in file order
	PE_ARMOUR_FRAMES,    // armour on the move's "frames" ignoring value (a mask of reaction indices)
	PE_COOLDOWN_REFUND,  // permille of the remaining cooldown, scope "own", "others" or "bar"
	PE_COOLDOWN_CUT,     // flat ticks off the remaining cooldown, scope "own", "others" or "bar"
	PE_STAMINA_RESTORE,  // stamina points, up to the pool
	PE_MANA_RESTORE,     // mana points, up to the pool
	PE_HEAL,             // permille of max_hp, never while down or KO'd
	PE_STACK_ADD,        // "add" stacks to "counter", up to its cap; refreshes its duration
	PE_STACK_CLEAR,      // empties "counter"
	PE_REGEN_DELAY,      // guard stamina regen delay offset, in ticks
	PE_MOVE_DISTANCE,   // extra authored forward travel, in mm
	PE_GUARD_SAVE,      // keeps a guard exhausted by stamina cost, with a shared cooldown
	PE_APPLY_STATUS,    // queues a status for the recipient on the next tick
	PE_COUNT
};
constexpr bool passive_effect_triggered(int effect) { return (effect >= PE_COOLDOWN_REFUND && effect <= PE_STACK_CLEAR) || effect == PE_APPLY_STATUS; }

// Conditions (a mod's "when", all must hold). Names: the PC_ name in lower case ("self_hp_above_permille",
// "self_hp_below_permille", "self_mana_above_permille", "self_stamina_full", "target_hp_above_permille",
// "target_hp_below_permille", "target_in_reaction", "target_guarding", "from_behind", "self_guarding",
// "distance_above_mm", "distance_below_mm", "in_combat", "out_of_combat", "within_after", "stacks_at_least",
// "stacks_below"). A target condition is false where there is no target (a cooldown, a cost, a speed); a triggered
// mod may not have one (refused at load: a trigger has no target).
enum PassiveCondition : int32_t {
	PC_SELF_HP_ABOVE = 0, // value permille: hp * 1000 >= value * max_hp
	PC_SELF_HP_BELOW,     // value permille: hp * 1000 < value * max_hp
	PC_SELF_MANA_ABOVE,   // value permille of the mana pool
	PC_SELF_STAMINA_FULL, // no value: stamina at its pool
	PC_TARGET_HP_ABOVE,   // value permille, from HitPre (the target before this tick's hits)
	PC_TARGET_HP_BELOW,   // value permille, from HitPre
	PC_TARGET_IN_REACTION, // value: a mask of kReactionBit* ("value": ["slide", "air", "down"]), from HitPre
	PC_TARGET_GUARDING,   // no value, from HitPre
	PC_FROM_BEHIND,       // value: the arc in degrees behind the target's facing (a projectile: its impact point)
	PC_SELF_GUARDING,     // no value: its own move has guard.enabled
	PC_DISTANCE_ABOVE,    // value mm, attacker to target in XZ
	PC_DISTANCE_BELOW,    // value mm
	PC_IN_COMBAT,         // no value: World::in_combat
	PC_OUT_OF_COMBAT,     // no value
	PC_WITHIN_AFTER,      // value ticks since the last "trigger" (t - last_tick <= value)
	PC_STACKS_AT_LEAST,   // value stacks of "counter" (pending adds of this tick count)
	PC_STACKS_BELOW,      // value stacks of "counter" (pending adds of this tick count): a per-use cap
	PC_COUNT
};

// PC_TARGET_IN_REACTION's mask: the target's react_phase in a slide (a stagger or flinch), in the air (a launch or a
// juggle), or down (a knockdown arc, lying, getting up).
constexpr int32_t kReactionBitSlide = 1;
constexpr int32_t kReactionBitAir = 2;
constexpr int32_t kReactionBitDown = 4;
constexpr int32_t kReactionBitStagger = 8;

// A mod's "scope": refunds and cuts ("own": the event's move's bar slot, "others": every other bar slot, "bar":
// every bar slot) and the guard cost ("self", "target"). PS_NONE where the effect takes none.
enum PassiveScope : int32_t { PS_NONE = 0,
	PS_OWN,
	PS_OTHERS,
	PS_BAR,
	PS_SELF,
	PS_TARGET };

// A mod's "source" (optional; absent = every source): what kind of hit it applies to.
enum PassiveSource : int32_t { PSRC_MELEE = 1,
	PSRC_PROJECTILE = 2,
	PSRC_HAZARD = 4,
	PSRC_HAZARD_RING = 8, // a hazard with ring_max (Sovereign Judgement's pillars): Wider Fault's "source"
	PSRC_ANY = PSRC_MELEE | PSRC_PROJECTILE | PSRC_HAZARD | PSRC_HAZARD_RING };

// PE_ARMOUR_FRAMES' "frames": "startup" (frame 1 to the frame before the first hitbox frame), "active" (the first to
// the last hitbox frame) or "startup_active" (both).
constexpr int32_t kArmourStartup = 1;
constexpr int32_t kArmourActive = 2;

struct PassiveCondDef {
	int32_t kind = 0;     // PassiveCondition
	int32_t value = 0;    // permille, mm, degrees, ticks, stacks or a reaction-bit mask; 0 where it takes none
	int32_t counter = -1; // PC_STACKS_*: the counter's index in the table
	int32_t trigger = -1; // PC_WITHIN_AFTER: the PassiveTrigger
};

// One mod of a node (load-time data, never in the hashed state). `value` means what its effect says (the #2069 review):
//   permille added to 1000: PE_DAMAGE_BONUS, PE_DAMAGE_TAKEN, PE_COOLDOWN, PE_STAMINA_COST, PE_MANA_COST, PE_GUARD_COST,
//                           PE_MOVE_SPEED, PE_REACH (each within its rules.json cap or floor)
//   permille of a pool:     PE_COOLDOWN_REFUND (of the remaining cooldown), PE_HEAL (of max_hp)
//   ticks:                  PE_COOLDOWN_CUT, PE_REGEN_DELAY (an offset, either sign)
//   points:                 PE_STAMINA_RESTORE, PE_MANA_RESTORE, PE_GUARD_SAVE (the stamina the guard keeps)
//   mm:                     PE_MOVE_DISTANCE
//   a reactions.json index: PE_REACTION
//   a mask of reaction bits: PE_ARMOUR_FRAMES (the reactions it ignores; `frames` says when)
//   the status's permille:  PE_APPLY_STATUS (its magnitude; `status_type`, `duration_ticks`)
//   unused (0):             PE_STACK_ADD (`add`), PE_STACK_CLEAR
struct PassiveModDef {
	int32_t effect = 0;   // PassiveEffect
	int32_t value = 0;    // per effect: the table above
	int32_t on = -1;      // PassiveTrigger for a triggered effect, -1 for a query effect
	std::vector<PassiveCondDef> when;
	// "moves": "parent" (an upgrade's parent active's move), "any", "skills" (the kind's skills mask), "attacks" (the
	// root's base_moves that are attacks: the chain, its finisher, backstep_slash) or a list of move names.
	bool any_move = false;
	MoveMask moves = 0;
	int32_t sources = PSRC_ANY; // a PassiveSource mask
	int32_t scope = PS_NONE;
	int32_t counter = -1;       // the counter it adds to, clears, reads per stack or consumes from
	bool per_stack = false;     // value x the counter's stacks
	int32_t consume = 0;        // stacks of `counter` a damage_bonus_permille mod takes when it applies
	bool once_per_target = false; // a hit_landed mod fires once per recipient in a cast
	bool once_per_use = false;  // a triggered mod fires once until the actor starts one of its moves again
	int32_t frames = 0;         // PE_ARMOUR_FRAMES: kArmourStartup | kArmourActive
	int32_t duration_ticks = 0; // PE_GUARD_SAVE cooldown or PE_APPLY_STATUS duration
	int32_t status_type = 0;
	int32_t add = 0;            // PE_STACK_ADD: stacks per trigger
};

struct PassiveNodeDef {
	std::string id;
	int32_t tree = 0;    // 0 or 1: the file's trees[]
	int32_t type = PN_PASSIVE;
	int32_t row = 0;     // 0..5
	int32_t col = 0;     // 0..4
	int32_t parent = -1; // an upgrade's parent active (an index in the table)
	int32_t move = -1;   // an active's move
	std::vector<PassiveModDef> mods;
};

struct PassiveCounterDef {
	std::string id;
	int32_t cap = 1;            // 1..100
	int32_t duration_ticks = 0; // 0 = until cleared, consumed or a respawn; else from its last add
};

// One class's tree (poses/skills/<class>.json), for the actor kind classes.json gives it.
struct PassiveTable {
	std::string file;  // "skills/swordmaster.json", for errors
	int32_t kind = -1; // the actor kind it belongs to
	std::vector<PassiveNodeDef> nodes; // file order; a Loadout's passives are indices here
	std::vector<PassiveCounterDef> counters;
	MoveMask attacks = 0; // the root's base_moves that are attacks ("moves": "attacks")
};

// poses/skills/rules.json's caps (every number provisional; Hiran sets them).
struct PassiveCaps {
	int32_t hit_damage_bonus_permille = 0;    // a hit's summed damage bonus within [-cap, +cap]
	int32_t damage_taken_floor_permille = 0;  // damage taken at least this per mille
	int32_t cooldown_floor_permille = 0;      // a cooldown at least this per mille
	int32_t cost_floor_permille = 0;          // a stamina, mana or guard cost at least this per mille
	int32_t speed_bonus_permille = 0;         // move speed within [-cap, +cap]
	int32_t reach_bonus_permille = 0;         // reach within [-cap, +cap]
	int32_t increase_cap_permille = 0;        // damage taken, a cooldown or a cost at most 1000 + this per mille
};

// rules.json's shape, one copy for the sim's loader (passives_data.cpp) and the server's (netcode/src/skills.cpp), so a
// rules file one takes the other takes too: its schema, the only row gate, and exactly these caps, each a whole number
// in [0, kCapPermilleMax].
constexpr int64_t kSkillRulesSchema = 1;
constexpr const char *kSkillRowGate = "previous_row";
constexpr int64_t kCapPermilleMax = 2000;
struct PassiveCapKey {
	const char *name;
	int32_t PassiveCaps::*field;
};
inline constexpr PassiveCapKey kPassiveCapKeys[] = {
		{"hit_damage_bonus_permille", &PassiveCaps::hit_damage_bonus_permille},
		{"damage_taken_floor_permille", &PassiveCaps::damage_taken_floor_permille},
		{"cooldown_floor_permille", &PassiveCaps::cooldown_floor_permille},
		{"cost_floor_permille", &PassiveCaps::cost_floor_permille},
		{"speed_bonus_permille", &PassiveCaps::speed_bonus_permille},
		{"reach_bonus_permille", &PassiveCaps::reach_bonus_permille},
		{"increase_cap_permille", &PassiveCaps::increase_cap_permille},
};

struct PassiveData {
	bool loaded = false;
	int32_t node_points = 1;
	int32_t ultimate_gate_points = 0;
	PassiveCaps caps;
	std::vector<PassiveTable> tables;
	std::vector<int32_t> kind_table; // per actor kind: its table's index, -1 for none
	int table_of(int kind) const {
		return kind >= 0 && kind < static_cast<int>(kind_table.size()) ? kind_table[kind] : -1;
	}
};

// Parsing (passives_data.cpp). Errors name the file and the node ("skills/swordmaster.json: node \"final_strike\":
// mod 0: unknown effect \"x\""). Unknown keys are refused, as every poses/ loader does.
struct GameData;
bool parse_passive_rules(std::string_view text, PassiveData &out, std::string &err);
// One class file for `kind`, linked against the loaded moves and reactions; rules from parse_passive_rules.
bool parse_passive_tree(std::string_view file, std::string_view text, const GameData &data, int kind,
		const PassiveData &rules, PassiveTable &out, std::string &err);

// The target as it was when the hit was gathered (H10), before any hit of this tick applied, so target conditions
// read pre-hit state (world.h's tick order).
struct HitPre {
	int32_t hp_permille = 1000;
	int32_t reaction_bits = 0; // kReactionBit*
	int32_t guarding = 0;
};

// Triggered effects waiting for step_passives, in two banks by the event tick's parity: an event on tick t fills
// bank[t & 1], and step_passives(t + 1) applies and clears it, so every effect lands exactly one tick after its event
// wherever in the tick the event fell.
struct PassiveBank {
	int32_t refund_permille[kActiveSlots] = {}; // summed, at most 1000, of the slot's remaining cooldown
	int32_t cut_ticks[kActiveSlots] = {};       // summed flat cuts, after the refund
	int32_t stamina = 0;
	int32_t mana = 0;
	int32_t heal_permille = 0;
	int32_t stack_add[kMaxPassiveCounters] = {};
	uint32_t stack_clear = 0; // a bit per counter, cleared before the adds
	uint32_t fired = 0;       // a bit per PassiveEffect that landed something (EV_PASSIVE's value)
	int32_t pad = 0; // kept on purpose (the #2069 review): 64 bytes with no implicit padding, hashed and sent as
					 // words; always 0. Dropping it changes PassiveState's layout, the checksums and the protocol.
};
static_assert(sizeof(PassiveBank) == 64 && alignof(PassiveBank) == 4);

struct PassiveActor {
	int32_t generation = 0;
	int32_t table = -1; // its kind's table while it holds a learned set, else -1
	uint32_t learned[kPassiveLearnedWords] = {};  // a bit per node index
	uint32_t once_used[kPassiveLearnedWords] = {}; // a bit per node whose once_per_use mod fired this use
	int32_t killed = 0; // 1 once this life's kill was credited (as a victim), until its respawn
	int32_t guard_save_ready = 0; // first tick Immovable may save the guard again
	int32_t last_tick[PT_COUNT] = {-1, -1, -1, -1, -1, -1, -1, -1}; // its last trigger of each kind, -1 = never
	int32_t stacks[kMaxPassiveCounters] = {};
	int32_t expires[kMaxPassiveCounters] = {}; // the tick its stacks end, 0 = never
	PassiveBank bank[2];
};
static_assert(PT_COUNT == 8, "PassiveActor::last_tick lists one -1 per trigger");
static_assert(sizeof(PassiveActor) == 224 && alignof(PassiveActor) == 4);

struct PassiveState {
	int32_t ever = 0; // 1 once any actor has spawned with a learned set
	int32_t contacts_ever = 0;
	PassiveActor actors[kMaxActors] = {};
	ActorMask contacts[kMaxActors] = {};
};
constexpr size_t kPassiveStateCoreSize = offsetof(PassiveState, contacts);
constexpr size_t kPassiveStateSize = kPassiveStateCoreSize + kMaxActors * sizeof(ActorMask);
static_assert(std::is_trivially_copyable_v<PassiveState>, "PassiveState must stay POD");
static_assert(sizeof(PassiveState) == kPassiveStateSize && kPassiveStateSize == 30728 && sizeof(PassiveState) % 8 == 0,
		"PassiveState layout changed: update kPassiveStateSize and net::kProtocolVersion");

inline bool passive_learned(const PassiveActor &a, int node) {
	return node >= 0 && node < kMaxPassiveNodes && (a.learned[node >> 5] & (1u << (node & 31))) != 0;
}

// Real-valued costs and speeds times a permille (6.2): exactly v at 1000, so a hook with no passive sum returns
// today's number.
inline Real scale_permille_real(Real v, int32_t permille) {
	return permille == 1000 ? v : v * Real(permille) / Real(1000);
}

} // namespace combat
