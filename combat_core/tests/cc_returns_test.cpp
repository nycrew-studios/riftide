// Crowd control's diminishing returns (#2212, docs/design/skill-standard.md 5; ReactionTable::returns): on one
// target, within window_frames of the first, the first cast that starts a listed reaction holds in full, the second
// second_permille as long and from refuse_from on they start nothing (detail armor, damage and hit-stop kept). One
// cast is one attacker's one use of a move: its later hits keep its place, a recast takes the next. The hits come
// from probe moves on the player's keys; the dummy has no stagger limiter and no brain.
#include "script_checks.h"

namespace combat::test {
namespace {

constexpr int G = D;       // the dummy, spawned second
constexpr int kReach = 10; // ticks a press has to land its probe

// Q, E and R: three stun probes; LIGHT: one cast of two stun hits, 6 ticks apart (two hitbox groups).
World returns_world() {
	json two = probe_move("probe_two", "stun", 0, 7);
	two["hitboxes"] = json::array(
			{json{{"frames", {1, 1}}, {"shape", "sphere"}, {"center", {0, 1, 0}}, {"radius", 20}, {"group", 0}},
					json{{"frames", {7, 7}}, {"shape", "sphere"}, {"center", {0, 1, 0}}, {"radius", 20}, {"group", 1}}});
	World w = make_custom_world({probe_move("probe_q", "stun", 0), probe_move("probe_e", "stun", 0),
										probe_move("probe_r", "stun", 0), two},
			binds({{"SKILL_Q", "probe_q"}, {"SKILL_E", "probe_e"}, {"SKILL_R", "probe_r"}, {"LIGHT", "probe_two"}}),
			{"player", "dummy"});
	face_off(w, 1.6f);
	return w;
}

const ReturnsDef &returns(const World &w) {
	return w.data().reactions.returns;
}

// P presses `cmd`; the world steps until its next hit on G lands and stops on that tick.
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

// The next hit of P on G within `ticks`.
Event next_hit(World &w, int ticks) {
	for (int n = 0; n < ticks; ++n) {
		for (const Event &e : step1(w)) {
			if (e.type == EV_HIT && e.actor == P && e.other == G) {
				return e;
			}
		}
	}
	ADD_FAILURE() << "no second hit";
	return Event{};
}

// Steps until G holds control again.
void recover(World &w) {
	for (int n = 0; n < 400 && actor(w, G).react_phase != RP_NONE; ++n) {
		step1(w);
	}
	ASSERT_EQ(actor(w, G).react_phase, RP_NONE);
}

// The stun G holds after the hit that just landed (ticks, at the world's tempo).
int held(const World &w) {
	return actor(w, G).react_len;
}

TEST(CcReturns, TheSecondCastHoldsHalfAndTheThirdIsRefused) {
	World w = returns_world();
	const ReturnsDef &rd = returns(w);
	ASSERT_EQ(rd.refuse_from, 3);
	const Event q = land(w, CMD_SKILL_Q);
	EXPECT_EQ(q.detail, HIT_NORMAL);
	const int full = held(w);
	ASSERT_GT(full, 1);
	EXPECT_EQ(actor(w, G).cc_window, rd.window_frames) << "the first opens the window";
	recover(w);

	const Event e = land(w, CMD_SKILL_E);
	EXPECT_EQ(e.detail, HIT_NORMAL);
	EXPECT_EQ(held(w), full * rd.second_permille / 1000) << "the second holds second_permille as long";
	recover(w);

	const int taken = actor(w, G).stats.damage_taken;
	const Event r = land(w, CMD_SKILL_R);
	EXPECT_EQ(r.detail, HIT_ARMOR) << "the third starts nothing";
	EXPECT_EQ(r.reaction, reaction_id(w, "stun")) << "it still names the stun it did not start";
	EXPECT_EQ(actor(w, G).react_phase, RP_NONE);
	EXPECT_EQ(actor(w, G).stats.damage_taken, taken + r.value) << "the damage stays";
}

// The same move again is a new cast: a recast inside the window takes the second place.
TEST(CcReturns, ARecastIsTheNextCast) {
	World w = returns_world();
	land(w, CMD_SKILL_Q);
	const int full = held(w);
	recover(w);
	const Event again = land(w, CMD_SKILL_Q);
	EXPECT_EQ(again.detail, HIT_NORMAL);
	EXPECT_EQ(held(w), full * returns(w).second_permille / 1000);
}

// Both hits of one cast hold in full, and the next cast is the second.
TEST(CcReturns, OneCastsHitsKeepItsPlace) {
	World w = returns_world();
	land(w, CMD_SKILL_Q);
	const int full = held(w);
	recover(w);
	steps(w, returns(w).window_frames); // the window is over: Q's place is forgotten
	EXPECT_EQ(actor(w, G).cc_casts, 0);

	const Event first = land(w, CMD_LIGHT);
	EXPECT_EQ(first.detail, HIT_NORMAL);
	EXPECT_EQ(held(w), full) << "the window closed: a first cast again";
	const Event second = next_hit(w, 12);
	EXPECT_EQ(second.detail, HIT_NORMAL);
	EXPECT_EQ(held(w), full) << "the same cast's second hit";
	EXPECT_EQ(actor(w, G).cc_casts, 1);
	recover(w);
	land(w, CMD_SKILL_E);
	EXPECT_EQ(held(w), full * returns(w).second_permille / 1000);
}

TEST(CcReturns, BadDataDoesNotLoad) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json r = json::parse(read_text(poses_path("reactions.json")));
	r["returns"]["refuse_from"] = 4;
	EXPECT_FALSE(w.load_reactions(r.dump(), err));
	EXPECT_NE(err.find("returns"), std::string::npos) << err;
	r["returns"]["refuse_from"] = 3;
	r["returns"]["reactions"] = json::array({"no_such"});
	EXPECT_FALSE(w.load_reactions(r.dump(), err) && w.ensure_linked(err));
}

// game/tests/scripts/cc_returns.json at the game's tempo: Shield Rush, Guard Break and Sovereign Judgement into a
// lone grunt inside 8 s. The rush stuns in full, Guard Break stuns for half as long, every hit of the Judgement is
// refused (armor); the Guard Break contact is the PR's screenshot tick (the script's notes).
SCRIPT_CHECK(CcReturns, ThreeCastsScript, "cc_returns.json") {
	r.run_to_end();
	const World &w = r.w;
	std::vector<Event> hits;
	for (const Event &e : r.ev) {
		if (e.type == EV_HIT && e.actor == P && e.other == G) {
			hits.push_back(e);
		}
	}
	ASSERT_GE(hits.size(), 3u);
	EXPECT_EQ(hits[0].move, move_id(w, "launcher"));
	EXPECT_EQ(hits[0].reaction, reaction_id(w, "stun"));
	EXPECT_EQ(hits[0].detail, HIT_NORMAL);
	EXPECT_EQ(hits[1].move, move_id(w, "guard_break"));
	EXPECT_EQ(hits[1].reaction, reaction_id(w, "stun"));
	EXPECT_EQ(hits[1].detail, HIT_NORMAL);
	for (size_t n = 2; n < hits.size(); ++n) {
		EXPECT_EQ(hits[n].move, move_id(w, "zzz_sw_judgement")) << n;
		EXPECT_EQ(hits[n].detail, HIT_ARMOR) << "the third cast is refused, hit " << n;
	}
}

} // namespace
} // namespace combat::test
