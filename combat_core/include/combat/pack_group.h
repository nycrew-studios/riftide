// Grouped packs (#2216, Pablo 2026-12-05: "sometimes there should be some enemies grouped together to make content
// harder"): each raid a share of the level's packs comes bigger, stands close together and keeps a tighter spread
// while it chases. Today's other packs are untouched.
//   At spawn_level, the level's packs (the spawns of one room and group, in order of their first spawn) that may be
//   grouped (none of its spawns hidden, no_leash, the keeper, the ward or the gilded Irregular, haul_mult not 1: an
//   extra would copy its haul) are each drawn grouped with share_permille, from a hash of the world seed, the level's
//   pack_seed (the game's offline raid draws one per raid: its world seed is 0), the room and the group: the same
//   raid draws the same packs, offline and online.
//   A grouped pack adds `extra` monsters: the kind `adds` names for each member's kind, taking the members in turn
//   (a member whose kind adds nothing is skipped); an extra copies its member's spawn (room, group, hp_mult, wake
//   box, wander route). Its members, extras last, then stand on a ring spacing_m apart round the pack's centre (the
//   members' mean, or the first member's spot when that is in rock), first spot north; a spot in rock, out of the
//   pack's room or past a wall from the centre keeps a member at its own spawn and drops an extra. Extras stop
//   when the actor slots run out.
//   Grouped members carry LEVEL_GROUPED: pack steering (steering.h) counts a squadmate of the same grouped pack
//   within separation_widths (tighter than pack_steer's) and every other one as before; a grouped pack that wanders
//   while it sleeps walks its leader's points (the lowest live slot of the pack), so it stays together.
// The flag lives in the actor's level_flags: no state of its own, so nothing changes where no pack is drawn.
// The numbers are poses/dungeon/rules.json's "pack_group" block; absent (or share 0), no pack is grouped.
#pragma once

#include "combat/types.h"

#include <string>
#include <utility>
#include <vector>

namespace combat {

// rules.json "pack_group" (absent: no pack is grouped).
struct PackGroupDef {
	bool enabled = false;
	int share_permille = 0;    // a pack's chance to be grouped, per raid (0..1000)
	int extra = 0;             // monsters a grouped pack adds (0..8)
	Real spacing_m = 0;        // between neighbours on the grouped pack's ring
	Real separation_widths = 0; // pack steering's reach between two members of one grouped pack (> 1)
	std::vector<std::pair<std::string, std::string>> adds; // member kind -> the kind it adds, in file order
};

// The "pack_group" rules block's JSON text into `out` (enabled on success); false with the reason in err.
bool parse_pack_group_json(const std::string &text, PackGroupDef &out, std::string &err);

// A level's "pack_seed" JSON text into `out`; false with the reason in err.
bool parse_pack_seed_json(const std::string &text, uint32_t &out, std::string &err);

// The kind a member of `kind` adds to a grouped pack, or "" for none.
const std::string &pack_group_adds(const PackGroupDef &def, const std::string &kind);

// Whether the pack (room, group) is grouped this raid: share_permille out of 1000, from the two seeds.
bool pack_group_drawn(const PackGroupDef &def, uint32_t world_seed, uint32_t pack_seed, int room, int group);

} // namespace combat
