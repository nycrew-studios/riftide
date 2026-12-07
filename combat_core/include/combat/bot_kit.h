// A bot's kit (#1193, epic #1188): what a bot player wears and carries into a raid, as real items, so the figure on
// screen is what the sim holds and its body, once it dies, holds all of it (raid_death moves worn and bag into held).
//
// The data is poses/raid.json's bots.kits: one kit per player actor kind (actors.json's name: "player", "wizard",
// "z_archer"), {"worn": {slot: item id}, "bag": [item ids]}, every id one of items.json's and every worn item in a slot
// its def fits. World::give_bot_kit puts a bot's kit into its RaidPlayerState before the first tick, through the same
// rule a loadout's items take (give_loadout_items: brought in, owned by its player slot, never found in raid), so the
// kit is RaidState like any carried item and needs no state of its own. It is opt-in per bot (a replay spawn's "kit",
// CombatWorld.set_bot), so no script from before it moves a checksum.
#pragma once

#include "combat/raid.h"

#include <string>
#include <string_view>
#include <vector>

namespace combat {

struct BotKitDef {
	std::string kind;          // an actor kind's name
	int worn[kWornSlots] = {}; // item def ids in WornSlot order, -1 = empty (load_bot_kits fills every slot)
	std::vector<int> bag;      // item def ids, at most raid.json's bag_slots
};

struct BotKitsDef {
	std::vector<BotKitDef> kits; // sorted by kind
	const BotKitDef *find(std::string_view kind) const;
};

// raid.json's bots.kits from data's raid text, its ids against data's items in effect: false with err on a bad block.
// A raid.json without "kits" gives no kits; before both files load, out is empty.
bool load_bot_kits(const RaidData &data, BotKitsDef &out, std::string &err);

} // namespace combat
