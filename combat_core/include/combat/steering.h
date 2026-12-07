// Pack steering (#2207): a monster chasing its target steps round the squadmates in its way instead of queueing
// behind them. Measured first (tools/pack_contacts.py on game/tests/scripts/pack_approach_*.json): four grunts
// walking at a player from a block funnel into single file, and the last one waits behind the others at the target,
// held by their pushboxes, for seconds.
//   On a Chase tick beyond melee_m (brain.cpp), after the walk (straight, or to its path waypoint) has set the
//   direction it wants, every other live, unhidden monster on its team (a kind with a brain, not a player) within
//   separation_widths times their two pushbox radii summed adds a sideways nudge: perpendicular to that direction,
//   away from the squadmate (one dead ahead: to its slot's side, right for an odd slot), weighted by how
//   close it is (1 at touching, 0 at the edge) and by how far ahead it stands ((1 - cos) / 2: dead ahead 1, abreast
//   0.5, behind 0, so the one behind gives way). The walker heads along its direction plus separation_weight times
//   the nudges' sum, normalised. Squadmates on both sides (ahead: a gap narrower than its body) cancel their nudges:
//   when the signed sum is under pocket_share of the nudges' sizes summed, the whole of them pushes to its slot's
//   side, so it goes round the group and no wobble flips it from tick to tick.
//   The nudge never brakes or speeds it up, and a nudged walker never turns 90 degrees or more off its way.
//   Players have no brains and are untouched; Home, Wander, kiting and melee are untouched.
//   Two members of one grouped pack (pack_group.h, #2216) count each other within pack_group's separation_widths
//   instead, so a grouped pack arrives as a tight wedge and still slips round itself.
// Reads positions only: no state of its own, so no checksum changes where no two squadmates come that close.
// The numbers are poses/dungeon/rules.json's "pack_steer" block; absent, nobody steers.
#pragma once

#include "combat/types.h"

#include <string>

namespace combat {

// rules.json "pack_steer" (absent: nobody steers).
struct PackSteerDef {
	bool enabled = false;
	Real separation_widths = 0; // a squadmate counts within this many times the two pushbox radii summed (> 1)
	Real separation_weight = 0; // a nudge at full weight against the walk's unit direction (> 0)
	Real pocket_share = 0;      // nudges whose signed sum is under this share of their sizes push all to one side
};

// The "pack_steer" rules block's JSON text into `out` (enabled on success); false with the reason in err.
bool parse_pack_steer_json(const std::string &text, PackSteerDef &out, std::string &err);

} // namespace combat
