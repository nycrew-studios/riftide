// Progression (#1020, progression.cpp): poses/progression.json, no counting without a floor (no checksum moves), the
// XP a raid earns by source and what its end keeps: the replay script raid_xp.json (kills, chest items, a drop and a
// retake, the extract), committed scripts replayed with a floor (a monster body's drop, a death's half, a player
// finished, a bleed-out), and without scripts a player downed, revived and downed again, who pays once.
#include "repo_dir.h"
#include "test_util.h"

#include <algorithm>
#include <cstring>

using namespace combat;
using namespace combat::test;

namespace {

// A committed script with `floor` as its xp_floor ("" leaves the script's own), run to its end; its checksums are
// verified only when the floor is its own (another floor moves the raid checksum, as it should).
World run_with_floor(const std::string &name, const std::string &floor, std::vector<Event> *events = nullptr) {
	Script s = load_script(name);
	const bool own = floor.empty();
	if (!own) {
		s.xp_floor = floor;
	}
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(load_script_level(w, s, repo_dir::repo(), err)) << err;
	EXPECT_TRUE(spawn_script(w, s, err)) << err;
	while (w.tick() < s.ticks) {
		apply_script_tick(w, s, w.tick() + 1);
		EXPECT_TRUE(w.step()) << w.last_error();
		std::vector<Event> e = w.drain_events();
		if (events != nullptr) {
			events->insert(events->end(), e.begin(), e.end());
		}
	}
	if (own) {
		EXPECT_TRUE(verify_script_checksums(w, s, err)) << name << ": " << err;
	}
	return w;
}

void expect_xp(const XpResult &x, int kills, int players, int loot, int bonus, int kept, const char *what) {
	EXPECT_EQ(x.kills, kills) << what;
	EXPECT_EQ(x.players, players) << what;
	EXPECT_EQ(x.loot, loot) << what;
	EXPECT_EQ(x.earned, kills + players + loot) << what;
	EXPECT_EQ(x.bonus, bonus) << what;
	EXPECT_EQ(x.kept, kept) << what;
}

std::string progression_text() {
	return read_text(poses_path("progression.json"));
}

// progression.json with one value replaced: `path` is "key" or "key.sub".
std::string with(const std::string &path, const json &value) {
	json j = json::parse(progression_text());
	const size_t dot = path.find('.');
	if (dot == std::string::npos) {
		j[path] = value;
	} else {
		j[path.substr(0, dot)][path.substr(dot + 1)] = value;
	}
	return j.dump();
}

// A raid level on open ground: seam 0 at the origin, the others far off.
json open_raid_level() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"raid",
					{{"preset", "test"},
							{"seams", json::array({json{{"x", 0}, {"z", 0}}, json{{"x", 30}, {"z", 0}}, json{{"x", -30}, {"z", 0}}})}}},
	};
}

constexpr int VICTIM = 0; // squad 1; each actor's player slot is its id
constexpr int MATE = 1;   // its squadmate
constexpr int ENEMY = 2;  // squad 2

// Victim v on 1 health takes a light from the enemy 1.5 m north and goes down; it is put back at (x, z) once it lies.
void down_by_enemy(World &w, int v, Real x, Real z) {
	set_hp(w, v, 1);
	place(w, v, x, z, 0, -1);
	place(w, ENEMY, x, z - Real(1.5), 0, 1);
	press(w, ENEMY, CMD_LIGHT);
	int downs = 0;
	for (int n = 0; n < 60 && downs == 0; ++n) {
		downs = count(step1(w), EV_DOWN, v);
	}
	ASSERT_EQ(downs, 1) << "actor " << v << " never went down";
	steps(w, 60);
	place(w, v, x, z, 0, -1);
	place(w, ENEMY, x + 20, z, 0, 1);
}

void revive(World &w, int reviver, int target) {
	place(w, reviver, actor(w, target).pos.x + 1, actor(w, target).pos.z);
	RaidAction r;
	r.op = RAID_REVIVE;
	r.index = target;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, reviver, r));
	int revived = 0;
	for (int n = 0; n < w.raid_data().rules.down.revive_ticks + 30 && revived == 0; ++n) {
		revived = count(step1(w), EV_REVIVED, target);
	}
	ASSERT_EQ(revived, 1) << "never revived";
}

// The victim quits (a world despawn): a KO with no attacker, its raid over, died.
void quit(World &w, int a) {
	WorldCommand gone;
	gone.type = WCMD_DESPAWN;
	gone.actor = a;
	ASSERT_TRUE(w.push_world_command(w.tick() + 1, gone));
	steps(w, 2);
}

World pvp_world() {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(open_raid_level().dump(), err)) << err;
	EXPECT_TRUE(w.ensure_linked(err)) << err;
	EXPECT_TRUE(w.set_xp_floor("raid", err)) << err;
	for (const int team : {1, 1, 2}) {
		EXPECT_GE(w.spawn("player", team), 0) << w.last_error();
	}
	w.drain_events();
	return w;
}

} // namespace

namespace {

void progression_the_data_loads() {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	const ProgressionDef &d = w.progression_data();
	ASSERT_TRUE(d.loaded);
	EXPECT_EQ(d.max_level, 20);
	ASSERT_EQ(d.level_xp.size(), 20u);
	EXPECT_EQ(d.level_xp.front(), 0);
	EXPECT_EQ(d.level_xp[1], 75);
	EXPECT_EQ(d.level_xp.back(), 4845);
	EXPECT_EQ(d.points_per_level, 1);
	EXPECT_EQ(d.kill_xp("grunt"), 10);
	EXPECT_EQ(d.kill_xp("grunt_elite"), 25);
	EXPECT_EQ(d.kill_xp("bellwarden"), 150);
	EXPECT_EQ(d.kill_xp("no_such_kind"), 10) << "kill_default";
	EXPECT_EQ(d.loot[RARITY_COMMON], 2);
	EXPECT_EQ(d.loot[RARITY_RARE], 5);
	EXPECT_EQ(d.player, 50);
	EXPECT_EQ(d.extract, 20);
	EXPECT_EQ(d.extract_bonus_permille, 500);
	EXPECT_EQ(d.kept_on_death_permille, 500);
	EXPECT_EQ(d.ward_death_permille[0], 400);
	EXPECT_EQ(d.ward_death_permille[1], 480);
	EXPECT_EQ(d.ward_death_permille[2], 550);
	EXPECT_EQ(d.floor_xp_permille("throat"), 200);
	EXPECT_EQ(d.floor_xp_permille("rootvault"), 200);
	EXPECT_EQ(d.floor_xp_permille("weeping_falls"), 1000);
}

void progression_bad_data_is_refused() {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	const struct {
		std::string text;
		const char *says;
	} bad[] = {
			{with("bonus", 1), "unknown key"},
			{with("xp.shared", 1), "unknown key"},
			{with("max_level", 19), "level_xp"},
			{with("level_xp", json::array({1, 75})), "level_xp"},
			{with("xp.player", -1), "xp.player"},
			{with("xp.extract", -1), "xp.extract"},
			{with("xp.kept_on_death_permille", 1001), "kept_on_death_permille"},
			{with("ward_death_permille", json::array({400, 480})), "ward_death_permille"},
			{with("ward_death_permille", json::array({-1, 480, 550})), "ward_death_permille"},
			{with("ward_death_permille", json::array({400, 480.5, 550})), "ward_death_permille"},
			{with("ward_death_permille", json::array({400, 480, 1001})), "ward_death_permille"},
			{with("xp.loot", json{{"common", 2}}), "xp.loot.rare"},
			{with("xp.kill", json{{"gruntt", 10}}), "no such actor kind"},
			{with("floor_xp_permille", json{{"throat", 0.5}}), "floor_xp_permille.throat"},
	};
	for (const auto &b : bad) {
		err.clear();
		EXPECT_FALSE(w.load_progression(b.text, err)) << b.says;
		EXPECT_NE(err.find(b.says), std::string::npos) << err;
	}
	EXPECT_EQ(w.progression_data().kill_xp("grunt"), 10) << "a refused file changes nothing";
}

} // namespace

// progression.json, and bad data refused.
TEST(Progression, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("Progression.TheDataLoads");
		progression_the_data_loads();
	}
	{
		SCOPED_TRACE("Progression.BadDataIsRefused");
		progression_bad_data_is_refused();
	}
}

TEST(Progression, TheFloorIsSetBeforeTheFirstTick) {
	World w; // empty: it ticks without data
	std::string err;
	EXPECT_FALSE(w.set_xp_floor("raid", err)) << "no progression.json in this world";
	ASSERT_TRUE(w.load_progression(progression_text(), err)) << err;
	EXPECT_FALSE(w.set_xp_floor("", err));
	EXPECT_TRUE(w.set_xp_floor("throat", err)) << err;
	ASSERT_TRUE(w.step());
	EXPECT_FALSE(w.set_xp_floor("raid", err));
	EXPECT_NE(err.find("before the first tick"), std::string::npos) << err;
}

// Without xp_floor nothing is counted and the state stays out of the raid checksum: every committed raid script keeps
// its checksum (verified here for two that kill and loot).
TEST(Progression, NothingIsCountedWithoutAFloor) {
	for (const char *name : {"raid_monster_loot.json", "raid_extract.json"}) {
		const World w = run_with_floor(name, "");
		EXPECT_EQ(w.progression_state().ever, 0) << name;
		expect_xp(w.xp_result(0), 0, 0, 0, 0, 0, name);
	}
}

// raid_xp.json: a grunt (10) and an elite (25) KO'd, two chest items (common 2, rare 5), the common one dropped and
// taken back from the pile (nothing), then the extract (+ half).
TEST(Progression, Script) {
	std::vector<Event> ev;
	const World w = run_with_floor("raid_xp.json", "", &ev);
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_EXTRACTED);
	EXPECT_EQ(count(ev, EV_KO), 2);
	EXPECT_EQ(count(ev, EV_ITEM, 0), 4) << "two takes, a drop, a retake";
	expect_xp(w.xp_result(0), 35, 0, 7, 31, 93, "raid_xp.json"); // (42 + the flat 20) x 1.5
}

// The paid slot: a monster body's drop pays its rarity once (raid_monster_loot.json's leather_cap, common 2; the
// second take of the slot is refused), and the floor scales kills only: the Throat's 200 permille.
TEST(Progression, AMonsterBodysSlotPaysOnceAndTheFloorScalesKills) {
	const World raid = run_with_floor("raid_monster_loot.json", "weeping_falls");
	expect_xp(raid.xp_result(0), 35, 0, 2, 0, 0, "still inside: nothing kept yet");
	const World throat = run_with_floor("raid_monster_loot.json", "throat");
	expect_xp(throat.xp_result(0), 7, 0, 2, 0, 0, "35 x 200 / 1000");
}

// SPEC-0031. Use the existing open raid setup. The original game/tests/scripts fixtures are absent.
static void settle_ward_raid(World &w, int tier, bool extract, bool counted, bool loot) {
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	auto level = open_raid_level();
	level["raid"]["chests"] = json::array({json{{"x", 1}, {"z", 0}, {"table", "all_items"}}});
	ASSERT_TRUE(w.load_arena(level.dump(), err)) << err;
	if (counted) {
		ASSERT_TRUE(w.set_xp_floor("raid", err)) << err;
	}
	Loadout kit;
	kit.ward_tier = tier;
	ASSERT_EQ(w.spawn("player", 1, kit, SpawnSpot{0, 0, 0}), 0) << w.last_error();
	steps(w, 1);
	if (loot) {
		search_all(w, 0, PLACE_CHEST, 0);
		int taken = 0;
		for (int i = 0; i < kMaxContainerSlots && taken < 3; ++i) {
			const int def = w.raid_state().chests[0].items[i].def;
			if (def >= 0 && w.raid_data().items.items[def].rarity == RARITY_RARE) {
				ASSERT_TRUE(w.push_raid_action(w.tick() + 1, 0, {RAID_TAKE, PLACE_CHEST, 0, i}));
				steps(w, 1);
				ASSERT_EQ(w.xp_result(0).loot, ++taken * 5);
			}
		}
		ASSERT_EQ(taken, 3);
	}
	if (extract) {
		ASSERT_TRUE(w.push_raid_action(w.tick() + 1, 0, {RAID_TEAR, PLACE_NONE, 0, -1, 0}));
		steps(w, 600);
		ASSERT_EQ(w.raid_state().players[0].outcome, RAID_EXTRACTED);
	} else {
		quit(w, 0);
		ASSERT_EQ(w.raid_state().players[0].outcome, RAID_DIED);
	}
}

TEST(Progression, ADeathKeepsHalfAnExtractAddsHalf) {
	// Tier zero is the legacy case. 15 XP retains 7, 6, 7 or 8 XP. All extractions pay 52.
	const int retained[] = {7, 6, 7, 8};
	for (int tier = 0; tier <= 3; ++tier) {
		SCOPED_TRACE(tier);
		for (bool extract : {false, true}) {
			World w;
			ASSERT_NO_FATAL_FAILURE(settle_ward_raid(w, tier, extract, true, true));
			expect_xp(w.xp_result(0), 0, 0, 15, extract ? 17 : 0, extract ? 52 : retained[tier], "Ward XP");
			EXPECT_EQ(w.xp_result(0).extract, extract ? 20 : 0);
		}
	}
}

// #1498: with nothing taken, no kill, no item, surviving still pays the flat grant and
// the extract's half of it. Without a floor nothing is counted, so the grant is not paid either.
TEST(Progression, AnExtractWithNothingEarnedPaysTheFlatGrant) {
	for (const bool counted : {true, false}) {
		World w;
		ASSERT_NO_FATAL_FAILURE(settle_ward_raid(w, 0, true, counted, false));
		const XpResult x = w.xp_result(0);
		EXPECT_EQ(x.earned, 0);
		EXPECT_EQ(x.extract, counted ? 20 : 0);
		EXPECT_EQ(x.bonus, counted ? 10 : 0);
		EXPECT_EQ(x.kept, counted ? 30 : 0);
	}
}

// #1498: the grant is read from the file, and the file must name it.
TEST(Progression, TheGrantIsReadFromTheFile) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_EQ(w.progression_data().extract, 20);
	ASSERT_TRUE(w.load_progression(with("xp.extract", 40), err)) << err;
	EXPECT_EQ(w.progression_data().extract, 40);
	json missing = json::parse(progression_text());
	missing["xp"].erase("extract");
	err.clear();
	EXPECT_FALSE(w.load_progression(missing.dump(), err)) << "one home for the number: a missing key is an error";
	EXPECT_NE(err.find("xp.extract"), std::string::npos) << err;
}

// A player's death pays its finisher 50: raid_down_finish.json's down_out finisher, and raid_down_bleed.json's bleed
// (no finisher: the last down's attacker). The squadmate standing by earns nothing.
TEST(Progression, APlayersDeathPaysItsFinisher) {
	for (const char *name : {"raid_down_finish.json", "raid_down_bleed.json"}) {
		const World w = run_with_floor(name, "raid");
		ASSERT_EQ(w.raid_state().players[0].outcome, RAID_DIED) << name;
		expect_xp(w.xp_result(2), 0, 50, 0, 0, 0, name);
		expect_xp(w.xp_result(1), 0, 0, 0, 0, 0, name);
		expect_xp(w.xp_result(0), 0, 0, 0, 0, 0, name);
	}
}

// Downed, revived and downed again by the enemy, then a quit: the last down's attacker is paid, once. A revive
// forgets who downed it: downed, revived, then a quit standing pays nobody.
TEST(Progression, APlayerPaysOnceAndARevivedPlayerOwesNothing) {
	World w = pvp_world();
	down_by_enemy(w, VICTIM, 0, 5);
	revive(w, MATE, VICTIM);
	steps(w, 30);
	down_by_enemy(w, VICTIM, 0, 5);
	quit(w, VICTIM);
	ASSERT_EQ(w.raid_state().players[VICTIM].outcome, RAID_DIED);
	expect_xp(w.xp_result(ENEMY), 0, 50, 0, 0, 0, "the enemy");
	expect_xp(w.xp_result(MATE), 0, 0, 0, 0, 0, "the squadmate");

	World v = pvp_world();
	down_by_enemy(v, VICTIM, 0, 5);
	revive(v, MATE, VICTIM);
	steps(v, 30);
	quit(v, VICTIM);
	ASSERT_EQ(v.raid_state().players[VICTIM].outcome, RAID_DIED);
	expect_xp(v.xp_result(ENEMY), 0, 0, 0, 0, 0, "a revive forgets the down");
}
