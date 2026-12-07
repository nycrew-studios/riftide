// The stagger limiter (#2147, docs/design/new-world-reactions.md M2, M3; ActorKindDef::stagger_limit): after a kind's
// count of its listed reactions land in a row, more of them deal damage and hit-stop as detail armor and start no
// reaction for cooldown_frames ticks; the run clears reset_frames ticks after the last hit taken; a reaction not listed
// (Shield Rush's stagger) still lands; a kind without a limiter flinches every time. The hits come from probe moves
// on the player's keys, so the player's own reactions and moves (#2146, #2148) play no part here.
#include "script_checks.h"

namespace combat::test {
namespace {

constexpr int G = D;       // the monster, spawned second
constexpr int kGap = 30;   // ticks between presses: the last flinch (and the player's hit-stop) is over
constexpr int kReach = 10; // ticks a press has to land its probe

// Shield Rush's reaction (moves/launcher.json, the stagger).
std::string rush_reaction() {
	return json::parse(read_text(poses_path("moves/launcher.json")))["reaction"].get<std::string>();
}

// The player's LIGHT is a probe that flinches anything within 20 m; its SKILL_Q a probe with Shield Rush's reaction.
// Both take their reaction's hit-stop. The monsters have no brain: they stand and take it.
World limiter_world(const char *monster) {
	json flinch = probe_move("probe_flinch", "flinch", 0);
	json rush = probe_move("probe_rush", rush_reaction(), 0);
	flinch["hitstop"] = nullptr;
	rush["hitstop"] = nullptr;
	World w = make_custom_world({flinch, rush}, [](json &a) {
		a["kinds"]["grunt"].erase("brain"); // the kinds built on the grunt without a brain of their own lose it too
		a["kinds"]["player"]["commands"]["LIGHT"] = json{{"moves", json::array({"probe_flinch"})}};
		a["kinds"]["player"]["commands"]["SKILL_Q"] = json{{"moves", json::array({"probe_rush"})}};
	},
			{"player", monster});
	face_off(w, 1.6f);
	return w;
}

// P presses `cmd`; the world steps until its hit on G lands and stops on that tick.
Event land(World &w, int cmd) {
	press(w, P, cmd);
	for (int n = 0; n < kReach; ++n) {
		for (const Event &e : step1(w)) {
			if (e.type == EV_HIT && e.actor == P && e.other == G) {
				return e;
			}
		}
	}
	ADD_FAILURE() << "the press never landed";
	return Event{};
}

// A hit that started its reaction: a plain hit, and G lost control on that tick.
void expect_reacted(const World &w, const Event &h, const char *reaction, int n) {
	EXPECT_EQ(h.detail, HIT_NORMAL) << "hit " << n;
	EXPECT_EQ(h.reaction, reaction_id(w, reaction)) << "hit " << n;
	EXPECT_NE(actor(w, G).react_phase, RP_NONE) << "hit " << n;
}

// `count` flinches in a row, kGap ticks apart, each starting one; the last hit's tick.
uint64_t flinch_run(World &w, int count) {
	uint64_t last = 0;
	for (int n = 0; n < count; ++n) {
		const Event h = land(w, CMD_LIGHT);
		expect_reacted(w, h, "flinch", n);
		last = h.tick;
		steps(w, kGap);
	}
	return last;
}

const ActorKindDef &kind_named(const World &w, const char *name) {
	for (const ActorKindDef &k : w.data().kinds) {
		if (k.name == name) {
			return k;
		}
	}
	ADD_FAILURE() << "no kind " << name;
	return w.data().kinds[0];
}

// The kind's count of flinches each start one; the next is armor with its damage and hit-stop and no reaction, a
// Shield Rush stagger still lands in the cooldown, and a flinch lands again once the cooldown is over.
void stops_after_its_count(const char *monster) {
	SCOPED_TRACE(monster);
	World w = limiter_world(monster);
	const StaggerLimitDef &sl = kind_of(w, G).stagger_limit;
	ASSERT_GT(sl.count, 0) << "the kind has a limiter";
	const uint64_t full = flinch_run(w, sl.count);
	EXPECT_EQ(actor(w, G).stagger_refuse, sl.cooldown_frames - kGap) << "the cooldown runs from the last of the run";

	const int taken = actor(w, G).stats.damage_taken;
	const Event refused = land(w, CMD_LIGHT);
	EXPECT_EQ(refused.detail, HIT_ARMOR) << "the limiter refuses it, as poise does";
	EXPECT_EQ(refused.reaction, reaction_id(w, "flinch")) << "the hit still names the flinch it did not start";
	EXPECT_EQ(actor(w, G).react_phase, RP_NONE) << "no flinch";
	EXPECT_EQ(actor(w, G).stats.damage_taken, taken + refused.value) << "the damage stays";
	EXPECT_EQ(refused.value2, reaction_def(w, "flinch").hitstop) << "the flinch's hit-stop stays";
	EXPECT_EQ(actor(w, G).freeze, refused.value2);
	steps(w, refused.value2 + 1); // the hit-stop only: the cooldown (60 ticks since 2026-12-03) is still running

	const Event rush = land(w, CMD_SKILL_Q);
	ASSERT_GT(actor(w, G).stagger_refuse, 0) << "still in the cooldown";
	expect_reacted(w, rush, rush_reaction().c_str(), 0);

	steps(w, static_cast<int>(full + sl.cooldown_frames - w.tick()));
	EXPECT_EQ(actor(w, G).stagger_refuse, 0) << "the cooldown is over";
	for (int n = 0; n < 200 && actor(w, G).react_phase != RP_NONE; ++n) {
		steps(w, 1); // the stagger plays out
	}
	steps(w, kGap);
	expect_reacted(w, land(w, CMD_LIGHT), "flinch", sl.count + 2);
}

} // namespace

TEST(StaggerLimit, AGruntStopsFlinchingAfterItsCountAndAShieldRushStillLands) {
	stops_after_its_count("grunt");
}

TEST(StaggerLimit, AnEliteStopsAfterFewerThanAGrunt) {
	World w = limiter_world("grunt_elite");
	EXPECT_LT(kind_of(w, G).stagger_limit.count, kind_named(w, "grunt").stagger_limit.count);
	stops_after_its_count("grunt_elite");
}

// One flinch short of the count, then reset_frames ticks without a hit: the run is clear, and a full count of
// flinches lands again before the cooldown.
TEST(StaggerLimit, TheRunClearsAfterResetFramesWithoutAHit) {
	World w = limiter_world("grunt");
	const StaggerLimitDef &sl = kind_of(w, G).stagger_limit;
	ASSERT_GT(sl.count, 1);
	const uint64_t last = flinch_run(w, sl.count - 1);
	ASSERT_LT(w.tick(), last + sl.reset_frames - 1);
	steps(w, static_cast<int>(last + sl.reset_frames - 1 - w.tick()));
	EXPECT_EQ(actor(w, G).stagger_run, sl.count - 1) << "one tick before the reset";
	steps(w, 1);
	EXPECT_EQ(actor(w, G).stagger_run, 0) << "reset_frames after the last hit taken";
	flinch_run(w, sl.count);
	EXPECT_GT(actor(w, G).stagger_refuse, 0) << "the new run filled the count";
}

// The dummy has no limiter: every flinch lands and the limiter's fields never move. The Bulwark and the Bellwarden
// (poise) take null over the grunt's, and the player has none.
TEST(StaggerLimit, AKindWithoutOneFlinchesEveryTime) {
	World w = limiter_world("dummy");
	ASSERT_EQ(kind_of(w, G).stagger_limit.count, 0);
	flinch_run(w, 2 * kind_named(w, "grunt").stagger_limit.count + 1);
	EXPECT_EQ(actor(w, G).stagger_run, 0);
	EXPECT_EQ(actor(w, G).stagger_refuse, 0);
	EXPECT_EQ(actor(w, G).stagger_reset, 0);
	for (const char *k : {"player", "remnant_bulwark", "bellwarden"}) {
		EXPECT_EQ(kind_named(w, k).stagger_limit.count, 0) << k;
	}
	for (const char *k : {"grunt", "grunt_elite", "lamplighter", "wretch"}) {
		EXPECT_GT(kind_named(w, k).stagger_limit.count, 0) << k;
	}
}

TEST(StaggerLimit, BadDataDoesNotLoad) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json a = authored_actors();
	a["kinds"]["dummy"]["stagger_limit"] =
			json{{"count", 0}, {"reactions", json::array({"flinch"})}, {"cooldown_frames", 1}, {"reset_frames", 1}};
	EXPECT_FALSE(w.load_actors(a.dump(), err));
	EXPECT_NE(err.find("stagger_limit"), std::string::npos) << err;
}

// game/tests/scripts/limiter_chain.json at the game's tempo: two held light chains and a Shield Rush into a lone
// grunt. The first four lights start their reactions (the grunt's count, 2026-12-03), the fifth is armor, the sixth
// lands its flinch again after the 60-tick cooldown, the rush stuns (#2212); the fourth light's contact is the PR's
// screenshot tick (the script's notes).
SCRIPT_CHECK(StaggerLimit, ChainScript, "limiter_chain.json") {
	r.run_to_end();
	const World &w = r.w;
	std::vector<Event> hits;
	for (const Event &e : r.ev) {
		if (e.type == EV_HIT && e.actor == P && e.other == G) {
			hits.push_back(e);
		}
	}
	ASSERT_EQ(hits.size(), 7u) << "six lights and the rush";
	const int count = kind_of(w, G).stagger_limit.count;
	for (int n = 0; n < 6; ++n) {
		EXPECT_EQ(hits[n].detail, n == count ? HIT_ARMOR : HIT_NORMAL) << "light " << n + 1;
	}
	EXPECT_EQ(hits[3].tick, 144u) << "the fourth light's contact (the screenshot tick)";
	EXPECT_EQ(hits[6].move, move_id(w, "launcher"));
	EXPECT_EQ(hits[6].detail, HIT_NORMAL);
	EXPECT_EQ(hits[6].reaction, reaction_id(w, "stun")); // Shield Rush stuns since #2212
}

} // namespace combat::test
