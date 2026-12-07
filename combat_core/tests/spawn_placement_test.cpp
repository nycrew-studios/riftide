// Raid spawn points (#1202): in the test raid's level, the player's start and every level spawn stand on the level's ground (its mesh, when it has one) and
// clear of rock by their kind's pushbox (path_touches, as World::spawn and collide_world read rock), and no two stand
// within kMinApartM of each other. The bots' spots are the game's (RaidBots, game/tests/raid_spots_test.gd).
#include "test_util.h"

#include "../src/internal.h"
#include "repo_dir.h"

#include <cmath>
#include <string>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

constexpr Real kMinApartM = Real(1.0); // the issue's "Done when"

struct Point {
	std::string name;
	Real x = 0, z = 0;
	int kind = -1;
};

// `level` (a level's JSON, its raid block dropped: only where things stand is read here) loaded over the game's poses.
void load_level(World &w, json level) {
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	level.erase("raid");
	ASSERT_TRUE(w.load_arena(level.dump(), err)) << err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;
}

std::vector<Point> points(const World &w) {
	const ArenaDef &arena = w.data().arena;
	std::vector<Point> out;
	EXPECT_TRUE(arena.has_player_start) << "a raid level has a player start";
	out.push_back({"start", arena.start_x, arena.start_z, w.data().find_kind("player")});
	for (size_t i = 0; i < arena.spawns.size(); ++i) {
		const LevelSpawnDef &sp = arena.spawns[i];
		out.push_back({sp.kind_name + " " + std::to_string(i), sp.x, sp.z, w.data().find_kind(sp.kind_name)});
	}
	return out;
}

void expect_placed(const json &level, const std::string &label) {
	World w;
	load_level(w, level);
	const GameData &data = w.data();
	const bool meshed = !data.arena.ground_mesh.triangles.empty();
	const std::vector<Point> all = points(w);
	for (const Point &p : all) {
		ASSERT_GE(p.kind, 0) << label << ": " << p.name << " is a known kind";
		const Real r = data.kinds[p.kind].push_radius;
		Real y = 0;
		EXPECT_TRUE(!meshed || data.arena.ground_mesh.height_at(p.x, p.z, y))
				<< label << ": " << p.name << " at (" << p.x << ", " << p.z << ") stands off the ground";
		EXPECT_FALSE(detail::path_touches(data, p.x, p.z, p.x, p.z, r))
				<< label << ": " << p.name << " at (" << p.x << ", " << p.z << ") is inside rock (pushbox " << r << ")";
	}
	for (size_t i = 0; i < all.size(); ++i) {
		for (size_t j = i + 1; j < all.size(); ++j) {
			EXPECT_GE(std::hypot(all[i].x - all[j].x, all[i].z - all[j].z), kMinApartM)
					<< label << ": " << all[i].name << " and " << all[j].name << " stand within " << kMinApartM << " m";
		}
	}
}

TEST(SpawnPlacement, TheTestRaidSpawnsStandClearOfRockAndApart) {
	const json level = json::parse(read_text(repo_dir::repo() + "/game/tests/levels/raid_test.json"));
	expect_placed(level, "test raid");
}

} // namespace
