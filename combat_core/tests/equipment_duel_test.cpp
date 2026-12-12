// #79. Measure the current rules. No target win rate or balance adjustment.
#include "combat/perks.h"
#include "test_util.h"

#include <algorithm>
#include <cmath>
#include <iostream>
#include <memory>

using namespace combat;
using namespace combat::test;

namespace {
enum Kit { Common, Mythic, Stress, Rolled };
struct Match {
	const char *kind;
	const char *common[5];
	const char *mythic[5];
	Real distance;
};

Loadout equipment(const ItemsDef &defs, const Match &match, Kit kit, uint32_t seed) {
	Loadout out;
	for (int slot = WORN_WEAPON; slot <= WORN_FEET; ++slot) {
		out.worn[slot] = defs.find(kit == Common ? match.common[slot] : match.mythic[slot]);
		EXPECT_GE(out.worn[slot], 0);
		if (out.worn[slot] < 0) return out;
		auto &meta = out.worn_meta[slot];
		meta.lives_remaining = meta.max_lives = 3;
		if (kit == Stress) {
			meta.perks[0] = 1;
			meta.perks[1] = 2;
			meta.perks[2] = 7;
		} else if (kit == Rolled) {
			ItemRef item{};
			init_item_metadata(defs.items[out.worn[slot]], item, &seed);
			std::copy_n(item.perks, 3, meta.perks);
		}
	}
	return out;
}

void duel(const Match &match, Kit left, Kit right, uint32_t seed, int assignment) {
	SCOPED_TRACE(::testing::Message() << match.kind << " seed " << seed << " kits " << left << right << " swap " << assignment);
	auto world = std::make_unique<World>();
	World &w = *world;
	std::string err, arena;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(read_text_file(repo_dir::repo() + "/netcode/tests/fixtures/levels/raid_loot.json", arena, err)) << err;
	ASSERT_TRUE(w.load_arena(arena, err)) << err;
	w.set_seed(seed);
	const int west = assignment % 2;
	const Kit kits[] = {assignment < 2 ? left : right, assignment < 2 ? right : left};
	for (int id = 0; id < 2; ++id) {
		const auto gear = equipment(w.raid_data().items, match, kits[id ^ west], seed);
		const Real sign = id == west ? -1 : 1;
		ASSERT_EQ(w.spawn(match.kind, id + 1, gear, SpawnSpot{sign * match.distance / 2, 0, sign * 90}), id) << w.last_error();
	}
	steps(w, 1);
	for (int id = 0; id < 2; ++id) {
		const Kit kit = kits[id ^ west];
		const auto &a = actor(w, id);
		const auto passive = w.raid_state().players[id].worn[WORN_WEAPON].mythic_passive_id;
		ASSERT_EQ(a.mythic_mask, kit == Common ? 0 : 1 << passive);
		ASSERT_EQ(passive != 0, kit != Common);
		if (kit != Rolled) ASSERT_EQ(a.perk_max_health, kit == Stress ? 50 : 0);
		for (int slot = WORN_WEAPON; slot <= WORN_FEET; ++slot) {
			const auto &item = w.raid_state().players[id].worn[slot];
			ASSERT_EQ(item.rarity, kit == Common ? 1 : 5);
			ASSERT_EQ(item.lives_remaining, 3);
			if (kit == Rolled) {
				for (auto perk : item.perks) ASSERT_GT(perk, 0);
			} else {
				ASSERT_EQ(item.perks[2], kit == Stress ? 7 : 0);
			}
		}
		set_hp(w, id, a.max_hp);
	}

	Real peak[2]{};
	int executionHits[2]{};
	constexpr int limit = 120 * kTickRate;
	for (int frame = 0; frame < limit && actor(w, 0).hp > 0 && actor(w, 1).hp > 0; ++frame) {
		for (int id = 0; id < 2; ++id) {
			const auto &p = actor(w, id).pos;
			const auto &q = actor(w, 1 - id).pos;
			const Real dx = p.x - q.x, dz = p.z - q.z;
			const bool close = dx * dx + dz * dz > match.distance * match.distance;
			hold(w, id, 0, close ? -1 : 0, std::atan2(dx, dz));
			if (frame % kTickRate == id * 10) {
				press(w, id, CMD_LIGHT);
			}
		}
		const auto before = w.snapshot();
		ASSERT_TRUE(w.step());
		for (const auto &e : w.drain_events()) {
			if (e.type != EV_HIT || e.actor < 0 || e.actor > 1 || e.other != 1 - e.actor) continue;
			const auto &target = before.actors[e.other];
			if ((before.actors[e.actor].mythic_mask & (1 << phase1::MYTHIC_RIFT_EXECUTIONER)) &&
					target.hp * 1000 <= target.max_hp * kRiftExecThresholdPermille) {
				++executionHits[e.actor];
			}
		}
		for (int id = 0; id < 2; ++id) {
			peak[id] = std::max(peak[id], actor(w, id).walk_mps);
		}
	}
	EXPECT_GT(actor(w, 0).stats.hits_landed + actor(w, 1).stats.hits_landed, 0);
	std::cout << "DUEL," << match.kind << ',' << seed << ',' << left << ',' << right << ',' << assignment + 1 << ',' << w.tick() - 1;
	for (int id = 0; id < 2; ++id) {
		const auto &a = actor(w, id);
		std::cout << ',' << a.hp << ',' << a.stats.hits_landed << ',' << a.stats.damage_dealt << ',' << peak[id] << ',' << executionHits[id];
	}
	std::cout << '\n';
}

TEST(EquipmentDuel, SwapSidesAndPlayers) {
	const Match matches[] = {
		{"player", {"fieldwork_longsword", "ringmail_coif", "ringmail_shirt", "ringmail_mitts", "ringmail_boots"},
			{"belfry_longsword", "belfry_plate_head", "belfry_plate_body", "belfry_plate_hands", "belfry_plate_feet"}, 1.5f},
		{"z_archer", {"delvers_shortbow", "leather_cap", "delvers_jack", "delvers_wraps", "delvers_boots"},
			{"belfry_warbow", "belfry_ranger_head", "belfry_ranger_body", "belfry_ranger_hands", "belfry_ranger_feet"}, 6},
		{"wizard", {"lampwood_staff", "wayfarer_mage_head", "wayfarer_mage_body", "wayfarer_mage_hands", "wayfarer_mage_feet"},
			{"belfry_staff", "belfry_mage_head", "belfry_mage_body", "belfry_mage_hands", "belfry_mage_feet"}, 6},
	};
	const Kit pairs[][2] = {{Common, Common}, {Common, Mythic}, {Common, Stress}, {Common, Rolled}, {Stress, Stress}};
	for (const auto &match : matches) {
		for (const auto &pair : pairs) {
			for (uint32_t seed : {101u, 202u}) {
				for (int i = 0; i < 4; ++i) {
					ASSERT_NO_FATAL_FAILURE(duel(match, pair[0], pair[1], seed, seed == 101 ? i : 3 - i));
				}
			}
		}
	}
}
} // namespace
