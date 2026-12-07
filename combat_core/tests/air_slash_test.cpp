// Air slash and landing cancels (#294, #290 Q8): the sword player has no air attack since its clean slate (#2062):
// left mouse or a skill in the air waits for the touchdown, which cancels into them at once. The air slash's drop
// (#1056: from where it starts, eased in, to the floor on its last frame; a lifted drop vaults) stays an engine
// feature, measured on the move bound from the ground; the jump into it left with the jump's air cancels.
#include "test_util.h"

#include <algorithm>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = 1; // the grunt

// Steps until the tick `t` (the next step runs tick t + 1) and returns the events.
std::vector<Event> run_to(World &w, uint64_t t) {
	return steps(w, static_cast<int>(t - w.tick()));
}

const Event *start_of(const std::vector<Event> &ev, World &w, const char *move) {
	for (const Event &e : ev) {
		if (e.type == EV_MOVE_START && e.actor == P && e.move == move_id(w, move)) {
			return &e;
		}
	}
	return nullptr;
}

} // namespace

namespace {

// The sword moveset's air slash (#1056, art/combat_pilot/moveset.json).
void air_slash_move_data_matches_the_moveset() {
	World w = make_world();
	const MoveDef &md = move_def(w, "air_slash");
	EXPECT_EQ(md.startup, 7);
	EXPECT_EQ(md.active, 3);
	EXPECT_EQ(md.recovery, 34);
	EXPECT_EQ(md.damage, 60);
	EXPECT_EQ(md.reaction, reaction_id(w, "flinch"));
	EXPECT_FALSE(md.from_idle) << "only from the jump's air window";
	ASSERT_TRUE(md.drop.enabled);
	EXPECT_EQ(md.drop.frames.first, 1);
	EXPECT_EQ(md.drop.frames.last, md.total()) << "it touches down on its last frame";
	EXPECT_EQ(md.drop.ease, Ease::In);
	EXPECT_EQ(md.drop.min_height_m, 0.0f) << "no vault";
	EXPECT_EQ(md.drop.boost_m, 0.0f);
	EXPECT_EQ(md.drop.lift_frames, 0);
	EXPECT_FALSE(move_def(w, "light_1").drop.enabled) << "no ground move drops";
}

void air_slash_loader_rejects_a_bad_drop() {
	std::string err;
	{
		World w;
		json m = json::parse(read_text(poses_path("moves/air_slash.json")));
		m["drop"]["frames"] = {2, 8};
		EXPECT_FALSE(w.load_moves(m.dump(), err));
		EXPECT_NE(err.find("frame 1"), std::string::npos) << err;
	}
	{
		World w;
		json m = json::parse(read_text(poses_path("moves/air_slash.json")));
		m["drop"]["ease"] = "bounce";
		EXPECT_FALSE(w.load_moves(m.dump(), err));
	}
	{
		World w;
		json m = json::parse(read_text(poses_path("moves/jump.json")));
		m["drop"] = {{"frames", {1, 8}}};
		EXPECT_FALSE(w.load_moves(m.dump(), err));
		EXPECT_NE(err.find("attack"), std::string::npos) << err;
	}
}

} // namespace

// The air slash's data, and a bad drop refused at load.
TEST(AirSlash, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("AirSlash.MoveDataMatchesTheMoveset");
		air_slash_move_data_matches_the_moveset();
	}
	{
		SCOPED_TRACE("AirSlash.LoaderRejectsABadDrop");
		air_slash_loader_rejects_a_bad_drop();
	}
}

TEST(AirSlash, LightPastAirWindowStartsLight1OnTheTouchdown) {
	World w = grunt_world();
	place(w, P, 0, 0, 0, -1);
	place(w, G, 8, 8, 0, 1);
	const MoveDef &jd = move_def(w, "jump");
	press(w, P, CMD_JUMP);
	run_to(w, static_cast<uint64_t>(jd.last_active() - 2));
	press(w, P, CMD_LIGHT); // past the air window, before the touchdown
	auto ev = run_to(w, static_cast<uint64_t>(jd.last_active()));
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0);
	ev = step1(w);
	ASSERT_NE(first(ev, EV_JUMP_LAND, P), nullptr);
	EXPECT_EQ(w.tick(), static_cast<uint64_t>(jd.last_active() + 1)) << "touchdown on first landing frame";
	EXPECT_NE(start_of(ev, w, "light_1"), nullptr) << "the landing cancels into the light at once";
}

TEST(AirSlash, SkillsStayGroundedAndStartOnTheTouchdown) {
	World w = grunt_world();
	place(w, P, 0, 0, 0, -1);
	place(w, G, 8, 8, 0, 1);
	const MoveDef &jd = move_def(w, "jump");
	press(w, P, CMD_JUMP);
	run_to(w, 19);
	press(w, P, CMD_SKILL_Q); // jump frame 20, in the air (the gap closer, Q since #2062)
	auto ev = run_to(w, static_cast<uint64_t>(jd.last_active()));
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0) << "no skill in the air";
	EXPECT_EQ(actor(w, P).move, move_id(w, "jump"));
	ev = step1(w);
	ASSERT_NE(first(ev, EV_JUMP_LAND, P), nullptr);
	EXPECT_NE(start_of(ev, w, "gap_closer"), nullptr) << "queued (#135), it starts on the touchdown (frame 57)";
}

TEST(AirSlash, LightFromIdleStillStartsLight1) {
	World w = make_world();
	place(w, P, 0, 8, 0, -1);
	place(w, D, 8, 8, 0, 1);
	press(w, P, CMD_LIGHT);
	auto ev = step1(w);
	EXPECT_NE(start_of(ev, w, "light_1"), nullptr) << "air_slash leads the LIGHT list but never starts from idle";
}

// The sword player's grounded kit (#2062): jumping + clicking LIGHT never starts an
// air attack (`air_slash*` / `air_plunge`) on the real poses/actors.json.
TEST(AirSlash, DefaultPlayerJumpAndClickStaysGrounded) {
	World w = grunt_world();
	place(w, P, 0, 0, 0, -1);
	place(w, G, 8, 8, 0, 1);
	const MoveDef &jd = move_def(w, "jump");
	press(w, P, CMD_JUMP);
	run_to(w, 19);
	press(w, P, CMD_LIGHT);
	auto ev = run_to(w, static_cast<uint64_t>(jd.last_active()));
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0) << "no air attack while airborne";
	EXPECT_EQ(actor(w, P).move, move_id(w, "jump"));
}

TEST(AirSlash, ADropStartedOnTheGroundStaysOnTheGround) {
	json m = json::parse(read_text(poses_path("moves/air_slash.json")));
	m["from_idle"] = true;
	World w = make_custom_world({m}, bind("LIGHT", "air_slash"), {"player", "dummy"});
	place(w, P, 0, 8, 0, -1);
	place(w, D, 8, 8, 0, 1);
	Real forward = 0;
	int last = 0;
	for (const json &rm : m["root_motion"]) {
		forward += rm["forward"].get<Real>();
		last = std::max(last, rm["frames"][1].get<int>());
	}
	press(w, P, CMD_LIGHT);
	for (int t = 0; t < last + 5; ++t) {
		step1(w);
		EXPECT_EQ(actor(w, P).pos.y, 0.0f);
		EXPECT_EQ(actor(w, P).vel.y, 0.0f);
	}
	EXPECT_NEAR(actor(w, P).pos.z, 8.0f - forward, 1e-4f) << "its root motion still carries it";
}

TEST(AirSlash, LiftedDropVaultsHighHoldsApexAndDropsToGround) {
	json m = json::parse(read_text(poses_path("moves/air_slash.json")));
	m["phases"] = {{"startup", 6}, {"active", 3}, {"recovery", 21}};
	m["drop"] = {{"frames", {1, 30}}, {"ease", "in"}, {"min_height_m", 2.25}, {"boost_m", 0.45}, {"lift_frames", 16}};
	m["hitboxes"][0]["frames"] = {7, 9};
	m["cancel"] = json::array();
	m["move_cancel"] = 30;
	json j = json::parse(read_text(poses_path("moves/jump.json")));
	const int air_last = j["phases"]["startup"].get<int>() + j["phases"]["active"].get<int>();
	j["cancel"] = json::array({json{{"frames", {6, air_last}}, {"into", {"air_slash"}}}});
	World w = make_custom_world({j, m}, [](json &a) {
		a["tempo"] = 1;
		a["kinds"]["player"]["commands"] = {{"JUMP", {{"moves", {"jump"}}}}, {"LIGHT", {{"moves", {"air_slash"}}}}};
	},
			{"player", "dummy"});
	place(w, P, 0, 0, 0, -1);
	place(w, D, 8, 8, 0, 1);
	press(w, P, CMD_JUMP);
	run_to(w, 5);
	press(w, P, CMD_LIGHT); // low jump frame 6 (~0.2 m): vaults up to min_height_m 2.25 m
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "air_slash"));
	steps(w, 5); // frame 6 (end of startup)
	EXPECT_NEAR(actor(w, P).pos.y, 2.25f, 1e-3f);
	steps(w, 10); // frame 16 (end of lift_frames hold)
	EXPECT_NEAR(actor(w, P).pos.y, 2.25f, 1e-3f);
	steps(w, 14); // frame 30 (end of drop)
	EXPECT_EQ(actor(w, P).pos.y, 0.0f);
}
