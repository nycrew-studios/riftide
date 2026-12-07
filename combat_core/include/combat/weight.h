// Carry weight (#1333, docs/areas/stats-and-weight.md): poses/raid.json's `weight` block and a raid player's carried
// mass. Every item has an authored mass (items.json `mass_g`, integer grams; tier never adds mass). The carried total
// is worn gear (both weapons and the utility slots), and the bag, each item once, a stack its count times its
// mass. It is derived from the items whenever it is asked for and never stored: it is current the tick anything
// changes, an old save derives it, and RaidState's layout and the raid checksum stay as they were.
//
// #1334: what the carried mass and the armour's bulk make of a raid player's movement (carry_stats), derived the same
// way: bulk is the chest piece's points by its armor class plus the shield in the secondary slot; its band slows run
// and sprint and stamina recovery and lengthens footsteps; overweight slows walk, run and sprint after it. Dodges,
// attack root motion, the downed crawl and every stamina cost keep their own rules.
#pragma once

#include <cstdint>
#include <string>

namespace combat {

struct ItemsDef;
struct ItemRef;
struct RaidData;

constexpr int kMaxBulkBands = 4;

// poses/raid.json's `weight` block. Up to and including limit_g nothing slows; above it ordinary movement runs at
// at_limit_permille, falling linearly to at_cap_permille at cap_g and staying there (the movement rule is #1334's).
struct WeightDef {
	int32_t limit_g = 0;
	int32_t cap_g = 0;
	int32_t at_limit_permille = 1000;
	int32_t at_cap_permille = 1000;
};

// poses/raid.json's `bulk` block (#1334). The chest piece's points by armor class (light, medium, heavy) and each
// shield's; the bands, by their lowest points, ascending: from min_points up (to the next band) run and sprint run at
// speed_permille, stamina recovers at stamina_regen_permille and footsteps carry footstep_permille as far. Under the
// first band nothing changes.
struct BulkBand {
	int32_t min_points = 0;
	int32_t speed_permille = 1000;
	int32_t stamina_regen_permille = 1000;
	int32_t footstep_permille = 1000;
};

struct BulkDef {
	int32_t body_points[3] = {}; // by ArmorClass: light, medium, heavy
	int32_t shield_points = 0;
	int32_t band_count = 0;
	BulkBand bands[kMaxBulkBands];
};

// What carry does to one raid player, every number per mille of the kind's (1000: unchanged).
struct CarryStats {
	int32_t carried_g = 0;
	int32_t bulk_points = 0;
	int32_t run_permille = 1000;           // run and sprint: the bulk band's, then overweight
	int32_t walk_permille = 1000;          // the walk: overweight only
	int32_t stamina_regen_permille = 1000; // the bulk band's
	int32_t footstep_permille = 1000;      // the bulk band's: how far other players hear it (#1342)
};

// The grams of `worn` (kWornSlots slots) and the first `bag_slots` of `bag`: each item's mass_g times its count.
// Empty slots and unknown defs weigh nothing.
int32_t carried_grams(const ItemsDef &items, const ItemRef *worn, const ItemRef *bag, int bag_slots);

// Overweight's per mille for `grams` (#1334): 1000 up to and including limit_g; above it at_limit_permille falling
// linearly to at_cap_permille at cap_g (the drop rounded down: 30001 g is 750), then at_cap_permille.
int32_t overweight_permille(const WeightDef &w, int32_t grams);
// The bulk points of `worn` (kWornSlots slots): the chest piece's by its armor class, and the secondary slot's shield
// (a quiver adds none).
int32_t bulk_points(const ItemsDef &items, const BulkDef &bulk, const ItemRef *worn);
// Carry's effect for a kit (worn, then the first bag_slots of bag) under data's rules.
CarryStats carry_stats(const RaidData &data, const ItemRef *worn, const ItemRef *bag);

// raid.json's `weight` block (the last steps of build_raid_data): its keys, every preset's over it, then the numbers in
// effect (the level's preset and the overrides) from the tunables into data.rules.weight; false with err on a bad or
// missing block. Nothing before raid.json loads.
bool load_weight_rules(RaidData &data, std::string &err);
// raid.json's `bulk` block (#1334), as load_weight_rules reads `weight`: points 0 to 100, the bands' min_points
// ascending from 1, each per mille in [1, 1000] but footsteps in [1000, 10000]; into data.rules.bulk.
bool load_bulk_rules(RaidData &data, std::string &err);

} // namespace combat
