// Commands: the discrete inputs the command reader (or a brain, or a replay
// file) sends into the sim. Continuous input (move vector, camera yaw) travels
// separately. Names are the contract with poses/actors.json and replay files.
#pragma once

#include <cstdint>
#include <string_view>

namespace combat {

enum Command : int32_t {
	CMD_LIGHT = 0,
	// Right mouse held (P2a, docs/research/skill-loadout.md 8.1): GUARD raises the kind's guard move and marks the
	// button down (HELD_GUARD), GUARD_RELEASE lowers it. Renamed in place from HEAVY_PRESS / HEAVY_RELEASE (values 1
	// and 2 kept, so the wire and the buffer keep their layout); GUARD_RELEASE is not buffered, never bound to moves.
	CMD_GUARD,
	CMD_GUARD_RELEASE,
	CMD_SKILL_Q,
	CMD_SKILL_E,
	CMD_SKILL_R,
	CMD_SKILL_SQ,
	CMD_SKILL_SE,
	CMD_SKILL_SR,
	CMD_DODGE_LEFT,
	CMD_DODGE_RIGHT,
	CMD_DODGE_BACK,
	CMD_DODGE_FORWARD,
	CMD_BACKSTEP_SLASH,
	CMD_JUMP,
	// Left mouse held (#157): LIGHT_HOLD marks the button down, LIGHT_RELEASE
	// up. Neither is buffered or starts a move by itself: the press is still
	// LIGHT (or BACKSTEP_SLASH), sent on the same tick. Appended, so the other
	// commands keep their values.
	CMD_LIGHT_HOLD,
	CMD_LIGHT_RELEASE,
	// Caps Lock (#174): flips walking on or off (the actor starts running).
	// Not buffered, never bound to moves; works in any state and changes only
	// the speed of the walking that follows. Appended, so the other commands
	// keep their values.
	CMD_WALK_TOGGLE,
	// Shift + W held (#175): SPRINT_HOLD marks both keys down, SPRINT_RELEASE
	// either key up. Not buffered, never bound to moves; while held the actor
	// sprints whenever it walks freely (poses/actors.json "sprint"). Appended,
	// so the other commands keep their values.
	CMD_SPRINT_HOLD,
	CMD_SPRINT_RELEASE,
	// Leave the descent (#198), sent by the pause menu (#199): a descent (a
	// level with an exit) ends `left`, each player keeping 1 - haul.loss_on_leave
	// of its haul. Not buffered, never bound to moves; ignored in the court and
	// from a KO'd actor. Appended, so the other commands keep their values.
	CMD_LEAVE,
	// A skill key let go (#492; any of Q, E, R since skills_v2 P3a, was SKILL_Q_RELEASE):
	// releases a running hold_on_skill charge (Piercing Arrow). Since P2a it lowers no
	// guard (GUARD_RELEASE does). Not buffered, never bound to moves. Appended, so the
	// other commands keep their values.
	CMD_SKILL_RELEASE,
	// Drink a tonic (v1, key 1): a buffered command like the skills, bound to
	// the player kinds' drink_tonic move. The sim counts the belt (#591): with
	// none left it is dropped (DROP_EMPTY); the heal frame takes one.
	// Appended, so the other commands keep their values.
	CMD_TONIC,
	// Spells (v1, keys 2 / 3 / 4): buffered like the skills, bound to the
	// player kinds' spell moves, paid in mana (MoveDef::mana_cost).
	CMD_SPELL_1,
	CMD_SPELL_2,
	CMD_SPELL_3,
	// The roll (v1, the Flexible Combat System's evade): the same keys as the
	// dodges (Shift + A / S / D, double-tap W) when the game's evade setting is
	// the roll, bound to the player kinds' roll move with the same directions.
	// The dodges stay the dash. Appended, so the other commands keep their values.
	CMD_ROLL_LEFT,
	CMD_ROLL_RIGHT,
	CMD_ROLL_BACK,
	CMD_ROLL_FORWARD,
	// Space let go (terrain milestone 2): ends a pill's jump hold, so a rise still faster than its hop_mps is cut to
	// it (a short hop; pill.h). Not buffered, never bound to moves; nothing else reads it. Appended, so the other
	// commands keep their values.
	CMD_JUMP_RELEASE,
	CMD_COUNT,
	// Epic 12: RMB executes Heavy Attack / Charged Strike (GUARD block mitigation retired).
	CMD_HEAVY = CMD_GUARD,
	CMD_HEAVY_RELEASE = CMD_GUARD_RELEASE
};
static_assert(CMD_COUNT == 31 && CMD_COUNT <= 32, "commands travel as a 32-bit mask per tick");

const char *command_name(int cmd);
// Returns -1 for an unknown name.
int command_from_name(std::string_view name);

} // namespace combat
