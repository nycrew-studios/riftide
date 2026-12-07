// Per-hit frame data on EV_HIT (the training dummy's frame data line): the
// numbers must be what the sim then does, so advantage is checked against the
// ticks on which the target and the attacker get control back.
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

// Steps until `pred` holds; returns the tick it first held on (0 = never within n ticks).
template <typename Pred>
uint64_t step_until(World &w, int n, Pred pred, std::vector<Event> *events = nullptr) {
	for (int i = 0; i < n; ++i) {
		std::vector<Event> ev = step1(w);
		if (events != nullptr) {
			events->insert(events->end(), ev.begin(), ev.end());
		}
		if (pred(ev)) {
			return w.tick();
		}
	}
	return 0;
}

} // namespace

// The Rig v2 light_1 (#2039): 11 / 4 / 25, hitbox on f12-f15, the dodge open on every frame.
TEST(FrameData, LightOneOnTheDummy) {
	World w = make_world();
	face_off(w, 1.0f);
	press(w, P, CMD_LIGHT);
	auto ev = steps(w, 15);
	const Event *hit = first(ev, EV_HIT);
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(hit->hit.frame, 12);
	EXPECT_EQ(hit->hit.startup, 11);
	EXPECT_EQ(hit->hit.active, 4);
	EXPECT_EQ(hit->hit.recovery, 25);
	EXPECT_EQ(hit->hit.held, 0);
	EXPECT_EQ(hit->hit.level, -1);
	EXPECT_EQ(hit->hit.combo, 1);
	EXPECT_EQ(hit->hit.stun, reaction_def(w, "flinch").control_lost);
	EXPECT_EQ(hit->hit.cancel, 13);
	// L + 1 + F - A: 12 + 1 + 16 - 41 = -12 when light 1 runs out (its _rec tail), 12 + 1 + 16 - 13 = +16 dodging
	// out on frame 13 (flinch 16 since 2026-12-03).
	EXPECT_EQ(hit->hit.advantage, -12);
	EXPECT_EQ(hit->hit.cancel_advantage, 16);
}

TEST(FrameData, AdvantageIsWhenEachSideGetsControlBack) {
	World w = make_world();
	face_off(w, 1.0f);
	press(w, P, CMD_LIGHT);
	auto ev = steps(w, move_def(w, "light_1").first_active());
	const Event *hit = first(ev, EV_HIT);
	ASSERT_NE(hit, nullptr);
	const int adv = hit->hit.advantage;
	uint64_t attacker_free = 0;
	uint64_t target_free = 0;
	for (int i = 0; i < 60 && (attacker_free == 0 || target_free == 0); ++i) {
		auto e = step1(w);
		if (attacker_free == 0 && actor(w, P).move < 0) {
			attacker_free = w.tick();
		}
		if (target_free == 0 && count(e, EV_REACTION_END, D) == 1) {
			target_free = w.tick();
		}
	}
	ASSERT_GT(attacker_free, 0u);
	ASSERT_GT(target_free, 0u);
	EXPECT_EQ(static_cast<int>(target_free) - static_cast<int>(attacker_free), adv);
}

TEST(FrameData, CancelAdvantageIsWhenTheCancelStarts) {
	World w = make_world();
	face_off(w, 1.0f);
	press(w, P, CMD_LIGHT);
	auto ev = steps(w, move_def(w, "light_1").first_active());
	const Event *hit = first(ev, EV_HIT);
	ASSERT_NE(hit, nullptr);
	const int cancel_adv = hit->hit.cancel_advantage;
	// A back dodge (no hitbox, so the dummy's reaction is not restarted) waits in the
	// buffer and starts on the first cancel frame.
	press(w, P, CMD_DODGE_BACK);
	std::vector<Event> all;
	const uint64_t dodge = step_until(w, 40, [](const std::vector<Event> &e) { return count(e, EV_MOVE_START, P) == 1; }, &all);
	ASSERT_GT(dodge, 0u);
	const uint64_t target_free =
			count(all, EV_REACTION_END, D) == 1 ? first(all, EV_REACTION_END, D)->tick
												: step_until(w, 40, [](const std::vector<Event> &e) { return count(e, EV_REACTION_END, D) == 1; });
	ASSERT_GT(target_free, 0u);
	EXPECT_EQ(static_cast<int>(target_free) - static_cast<int>(dodge), cancel_adv);
}

// Guard break (stagger: 40f control lost) into light_1 lands while the dummy has no control (combo 2); light_2, on
// light_1's chain frame 18, lands as light_1's flinch ends, so control returned (combo resets to 1).
TEST(FrameData, ComboCountsHitsWhileTheTargetHasNoControl) {
	World w = make_world();
	face_off(w, 1.0f);
	press(w, P, CMD_SKILL_E); // guard_break (E since #2062): stagger (40f)
	std::vector<Event> all = steps(w, move_def(w, "guard_break").first_active());
	press(w, P, CMD_LIGHT); // queued into light_1 while target is staggered
	// Light 1 starts on guard_break's attack window (frame 33 since #2040, past the hit-stop); the next press comes
	// on the tick after, queued for light_1's chain frame.
	std::vector<Event> more;
	ASSERT_GT(step_until(w, 40, [](const std::vector<Event> &e) { return count(e, EV_MOVE_START, P) == 1; }, &more), 0u);
	all.insert(all.end(), more.begin(), more.end());
	press(w, P, CMD_LIGHT); // queued into light_2, which lands after light_1's short flinch ends
	more = steps(w, 60);
	all.insert(all.end(), more.begin(), more.end());
	auto hits = of_type(all, EV_HIT);
	ASSERT_EQ(hits.size(), 3u);
	EXPECT_EQ(hits[0].move, move_id(w, "guard_break"));
	EXPECT_EQ(hits[0].hit.combo, 1);
	EXPECT_EQ(hits[1].move, move_id(w, "light_1"));
	EXPECT_EQ(hits[1].hit.combo, 2);
	std::vector<uint64_t> ends;
	for (const Event &e : all) {
		if (e.type == EV_REACTION_END && e.actor == D) {
			ends.push_back(e.tick);
		}
	}
	ASSERT_FALSE(ends.empty());
	EXPECT_GT(ends[0], hits[1].tick) << "light_1 landed before guard_break's stagger ended";
	EXPECT_LE(ends[0], hits[2].tick) << "light_2 came as light_1's flinch ended (on its last tick since flinch 16, 2026-12-03)";
	EXPECT_EQ(hits[2].hit.combo, 1) << "control came back: a new combo";
	EXPECT_EQ(hits[2].move, move_id(w, "light_2"));
	EXPECT_EQ(hits[2].hit.stun, reaction_def(w, "flinch").control_lost);
}

TEST(FrameData, FullChargeReportsHeldFramesAndLevel) {
	World w = make_heavy_world(); // the parked heavy on Q (heavy_on_q, P1a #1940)
	face_off(w, 1.2f);
	press(w, P, CMD_SKILL_Q);
	steps(w, 40); // holds at frame 6 from tick 6; full at 30 held frames
	press(w, P, CMD_SKILL_RELEASE);
	auto ev = steps(w, 20);
	const Event *hit = first(ev, EV_HIT);
	ASSERT_NE(hit, nullptr);
	const MoveDef &heavy = move_def(w, "heavy");
	EXPECT_EQ(hit->hit.frame, heavy.first_active());
	EXPECT_GE(hit->hit.held, 30);
	EXPECT_EQ(hit->hit.level, 2);
	EXPECT_EQ(hit->reaction, reaction_id(w, "knockdown"));
	EXPECT_EQ(hit->hit.stun, -1) << "a knockdown has no fixed hitstun";
}

// #584: a player target loses control for the table's frames, as the dummy does.
TEST(FrameData, PlayerTargetsReportTheTableHitstun) {
	World w = make_player_stagger_world({"player", "player"}); // the flinch on a player (players_stagger)
	set_team(w, D, 2);
	face_off(w, 1.0f);
	press(w, P, CMD_LIGHT);
	const MoveDef &l1 = move_def(w, "light_1");
	auto ev = steps(w, l1.first_active());
	const Event *hit = first(ev, EV_HIT);
	ASSERT_NE(hit, nullptr);
	const int stun = reaction_def(w, "flinch").control_lost;
	EXPECT_EQ(hit->hit.stun, stun);
	EXPECT_EQ(hit->hit.advantage, stun + 1 + l1.first_active() - (l1.total() + 1));
}
