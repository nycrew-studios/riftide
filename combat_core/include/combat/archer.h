// Archer class module: Camouflage concealment/haste and Sharpshooter precision specialization; the Assassin's
// vanish, ambush and backstab are the same module (#1759: its camo_move, melee_ambush and backstab).
// Lives beside State (as TraversalState and DownState do) so State's 884-byte ActorState layout and
// all existing replay checksums remain byte-for-byte unchanged.
#pragma once

#include "combat/types.h"

#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <type_traits>

namespace combat {

struct ArcherDef {
	bool enabled = false;
	int camo_duration_frames = 0;
	int camo_cooldown_frames = 0;
	Real camo_mana_cost = 0;
	int camo_speed_permille = 1000;
	int camo_sight_permille = 1000;
	bool camo_breaks_on_attack = true;
	Real precision_min_range_m = 0;
	int precision_stack_max = 0;
	int precision_decay_frames = 0;
	int precision_bonus_permille = 1000;
	std::string camo_move_name; // the move whose start begins Camouflage; empty = none
	int camo_move = -1;         // resolved at link
	bool arrow_precision = true; // projectiles gain and spend precision stacks (Sharpshooter)
	bool melee_ambush = false;  // a melee hit spends full precision stacks for the bonus, as an arrow does
	int backstab_arc_deg = 0;   // a melee hit from within this arc behind the target's facing; 0 = never
	int backstab_permille = 1000;
	Real backstab_cos = -1;     // derived: cos(180 - backstab_arc_deg / 2)
};

struct ArcherActorState {
	int32_t generation = -1;
	int32_t camo_ticks = 0;
	int32_t camo_cooldown = 0;
	int32_t precision_stacks = 0;
	int32_t precision_decay = 0;
	int32_t last_precision_tick = 0;
};

struct ArcherState {
	ArcherActorState actors[kMaxActors] = {};
};

static_assert(std::is_trivially_copyable_v<ArcherState>, "ArcherState must stay POD");
static_assert(sizeof(ArcherActorState) == 24 && alignof(ArcherActorState) == 4);
static_assert(sizeof(ArcherState) == kMaxActors * 24, "ArcherState must have no padding");

bool parse_archer_def_json(std::string_view json_text, ArcherDef &out, std::string &err);

} // namespace combat
