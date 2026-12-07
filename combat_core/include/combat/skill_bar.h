// Per-actor active skill bar bindings (#1437, docs/research/skill-loadout.md): 5 slots in state and at every API,
// of which only the first kActiveSlots (Q, E, R) may hold a move (skills_v2 P3a); slots 3-4 stay empty.
// Sits beside State so ActorState's 1,160-byte layout and all legacy replay checksums remain untouched.
#pragma once

#include "combat/command.h"
#include "combat/types.h"

#include <cstddef>
#include <cstdint>
#include <type_traits>

namespace combat {

constexpr int kSkillBarSlots = 5;
constexpr int kActiveSlots = 3;
static_assert(kActiveSlots <= kSkillBarSlots);
inline constexpr int kSkillBarCommands[kSkillBarSlots] = {
		CMD_SKILL_Q,
		CMD_SKILL_E,
		CMD_SKILL_R,
		-1,
		-1,
};

struct SkillBarActor {
	int32_t active = 0; // 1 when this actor uses an explicit skill bar (Q, E, R); 0 = legacy kind commands
	int32_t generation = 0;
	int32_t moves[kSkillBarSlots] = {-1, -1, -1, -1, -1}; // move index per slot, -1 = unbound
	int32_t reserved = 0;
};
static_assert(sizeof(SkillBarActor) == 32 && alignof(SkillBarActor) == 4);

struct SkillBarState {
	int32_t ever = 0; // 1 once any actor has spawned with or set an explicit skill bar
	int32_t pad = 0;
	SkillBarActor actors[kMaxActors] = {};
};
constexpr size_t kSkillBarStateSize = 8 + kMaxActors * sizeof(SkillBarActor);
static_assert(std::is_trivially_copyable_v<SkillBarState>, "SkillBarState must stay POD");
static_assert(sizeof(SkillBarState) == kSkillBarStateSize && kSkillBarStateSize == 4104 &&
				sizeof(SkillBarState) % 8 == 0,
		"SkillBarState layout changed: update kSkillBarStateSize and net::kProtocolVersion");

constexpr int skill_bar_slot_of(int cmd) {
	for (int s = 0; s < kActiveSlots; ++s) {
		if (kSkillBarCommands[s] == cmd) {
			return s;
		}
	}
	return -1;
}

// Commands that start nothing for a bar actor (skills_v2 P3a): the spell keys and the Shift chords. effective_binding
// asks only after skill_bar_active, so monsters and non-bar scripts keep these bindings.
constexpr bool is_retired_bar_cmd(int cmd) {
	return cmd == CMD_SPELL_1 || cmd == CMD_SPELL_2 || cmd == CMD_SPELL_3 || cmd == CMD_SKILL_SQ ||
			cmd == CMD_SKILL_SE || cmd == CMD_SKILL_SR;
}

} // namespace combat
