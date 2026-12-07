// Grouped packs (#2216, combat_core/include/combat/pack_group.h, poses/dungeon/rules.json "pack_group"): the same
// raid always draws the same packs, a grouped pack adds its extras on a ring spacing_m apart, and a grouped
// wandering pack walks together. On game/tests/levels/pack_group.json (the replays pack_group_{spread,grouped}.json
// play it with seeds 0 and 3) and game/tests/levels/wander.json.
#include "test_util.h"

#include "combat/data.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

json committed_rules() {
	return json::parse(read_text(poses_path("dungeon/rules.json")));
}

// The real data on `level` with `rules`, the world seed set first; the player at its start, then the level.
World group_world(const std::string &level, uint32_t seed, const json &rules, int *placed = nullptr) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(read_text(repo_dir::repo() + "/game/tests/levels/" + level), err)) << err;
	EXPECT_TRUE(w.load_rules(rules.dump(), err)) << err;
	w.set_seed(seed);
	EXPECT_EQ(w.spawn("player"), P) << w.last_error();
	const int n = w.spawn_level();
	EXPECT_GE(n, 0) << w.last_error();
	if (placed != nullptr) {
		*placed = n;
	}
	return w;
}

} // namespace

TEST(PackGroup, TheBlockParsesAndRefusesWhatItDoesNotKnow) {
	const json rules = committed_rules();
	PackGroupDef d;
	std::string err;
	ASSERT_TRUE(parse_pack_group_json(rules.at("pack_group").dump(), d, err)) << err;
	EXPECT_TRUE(d.enabled);
	EXPECT_EQ(pack_group_adds(d, "grunt_elite"), rules.at("pack_group").at("adds").at("grunt_elite").get<std::string>());
	EXPECT_EQ(pack_group_adds(d, "no_such_kind"), "");
	json bad = rules.at("pack_group");
	bad["spread"] = 1;
	EXPECT_FALSE(parse_pack_group_json(bad.dump(), d, err));
	bad = rules.at("pack_group");
	bad["share_permille"] = 1001;
	EXPECT_FALSE(parse_pack_group_json(bad.dump(), d, err));
	bad = rules.at("pack_group");
	bad.erase("adds");
	EXPECT_FALSE(parse_pack_group_json(bad.dump(), d, err));
}

// Seed 3 draws the level's one pack (an elite and two wretches) grouped: it gains `extra` monsters, each the kind its
// member adds, all carry the flag and stand on a ring, neighbours spacing_m apart. The same seed gives the same ring;
// seed 0 leaves the pack.
TEST(PackGroup, ADrawnPackGrowsOntoARingTheSameEveryTime) {
	const json rules = committed_rules();
	const json &pg = rules.at("pack_group");
	const Real spacing = pg.at("spacing_m").get<Real>();
	const int count = 3 + pg.at("extra").get<int>();
	int placed = 0;
	World a = group_world("pack_group.json", 3, rules, &placed);
	ASSERT_EQ(placed, count);
	const char *members[3] = {"grunt_elite", "wretch", "wretch"};
	for (int e = 0; e < count - 3; ++e) {
		EXPECT_EQ(a.state().actors[4 + e].kind, a.data().find_kind(pg.at("adds").at(members[e % 3]).get<std::string>())) << e;
	}
	for (int i = 1; i <= count; ++i) {
		const ActorState &s = a.state().actors[i];
		EXPECT_NE(s.level_flags & LEVEL_GROUPED, 0) << i;
		const ActorState &next = a.state().actors[i == count ? 1 : i + 1];
		EXPECT_NEAR(std::hypot(s.pos.x - next.pos.x, s.pos.z - next.pos.z), spacing, 1e-3) << i;
	}
	World b = group_world("pack_group.json", 3, rules);
	for (int i = 1; i <= count; ++i) {
		EXPECT_EQ(a.state().actors[i].pos.x, b.state().actors[i].pos.x) << i;
		EXPECT_EQ(a.state().actors[i].pos.z, b.state().actors[i].pos.z) << i;
	}
	World spread = group_world("pack_group.json", 0, rules, &placed);
	EXPECT_EQ(placed, 3);
	EXPECT_EQ(spread.state().actors[1].level_flags & LEVEL_GROUPED, 0);
	json off = rules;
	off.erase("pack_group");
	group_world("pack_group.json", 3, off, &placed);
	EXPECT_EQ(placed, 3);
}

// Every pack grouped on the wander level: each lone wanderer gains `extra` followers that walk its route with it while
// it sleeps, so after a minute they still stand round their leader.
TEST(PackGroup, AGroupedWanderingPackWalksTogether) {
	json rules = committed_rules();
	rules["pack_group"]["share_permille"] = 1000;
	const int count = 2 * (1 + rules.at("pack_group").at("extra").get<int>()); // two lone grunts
	int placed = 0;
	World w = group_world("wander.json", 0, rules, &placed);
	ASSERT_EQ(placed, count);
	set_hp(w, P, 1000000);
	steps(w, 3600);
	for (int i = 1; i <= count; ++i) {
		const ActorState &s = w.state().actors[i];
		ASSERT_EQ(s.wake, WAKE_ASLEEP) << i;
		int lead = -1;
		for (int j = 1; j <= count && lead < 0; ++j) {
			const ActorState &o = w.state().actors[j];
			lead = (o.home_room == s.home_room && o.level_group == s.level_group) ? j : -1;
		}
		const ActorState &l = w.state().actors[lead];
		EXPECT_LT(std::hypot(s.pos.x - l.pos.x, s.pos.z - l.pos.z), Real(5)) << i << " from " << lead;
	}
	EXPECT_GE(w.wander_state().actors[1].legs, 3); // the leaders did walk their routes
}
