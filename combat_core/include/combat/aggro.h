// Own aggression (#2216, Pablo 2026-12-05: "have their own aggression instead of calling every monster on the room
// to attack. I should only be able to trigger monsters that are clearly in a pack and i trigger one of them or i go
// into their line of sight of area").
//   A sleeping level monster wakes when a player it may target comes into its sight (World::wander_sighted: its
//   kind's brain sight_m on its storey, no rock between, a hidden player passing by; tested on its sight ticks) or
//   into its group's wake box when the group has one. A player entering its room no longer wakes it.
//   Only a clear pack wakes together: the spawns of one room and group, at least two, that all stand within pack_m
//   of one another as spawn_level places them (a grouped pack, pack_group.h, always does). It carries LEVEL_PACK;
//   waking or hitting one wakes the rest. Any other monster wakes alone, however its level groups it.
//   Wanderers already woke by sight and alone; the ward's bell, leashing and the chase are unchanged.
// The flag lives in the actor's level_flags: no state of its own.
// The numbers are poses/dungeon/rules.json's "aggro" block; absent, or on a level with "room_wake": true, a room
// wakes on entry and a group wakes whole (#191, #226), as before.
#pragma once

#include "combat/types.h"

#include <string>

namespace combat {

// rules.json "aggro" (absent: rooms wake on entry, groups wake whole).
struct AggroDef {
	bool enabled = false;
	Real pack_m = 0; // a group is a clear pack when all its spawns stand this close to one another (> 0)
};

// The "aggro" rules block's JSON text into `out` (enabled on success); false with the reason in err.
bool parse_aggro_json(const std::string &text, AggroDef &out, std::string &err);

// A level's "room_wake" JSON text (a bool) into `out`: true keeps that level on the room wake and the whole group
// it was written for (test rooms, #191, #226); false with the reason in err.
bool parse_room_wake_json(const std::string &text, bool &out, std::string &err);

} // namespace combat
