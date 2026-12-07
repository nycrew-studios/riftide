// Hold to repeat (#157): left mouse held (LIGHT_HOLD .. LIGHT_RELEASE) keeps
// the light chain going, each light at the first frame the running move allows
// it, the same ticks as clicks queued at the earliest moment.
// input.hold_to_repeat in poses/actors.json turns it off.
#include "test_util.h"

#include <utility>

using namespace combat;
using namespace combat::test;

namespace {

World make_unrepeated_world(const std::vector<std::string> &kinds = {"player", "dummy"}) {
	return make_custom_world({}, [](json &a) {
		for (auto it = a["kinds"].begin(); it != a["kinds"].end(); ++it) {
			if (it->contains("base")) {
				continue; // #214: it inherits its base kind's input
			}
			(*it)["input"]["hold_to_repeat"] = false;
		} }, kinds);
}

World make_unrepeated_world_empty() {
	return make_unrepeated_world({});
}

// The player faces away from the dummy (hitboxes are arcs ahead): no hits, no
// hit-stop, so the ticks below follow from the move data alone.
void alone(World &w) {
	place(w, P, 0, 0, 0, 1);
	place(w, D, 0, -6, 0, 1);
}

void press_held(World &w) {
	press(w, P, CMD_LIGHT);
	press(w, P, CMD_LIGHT_HOLD);
}

std::vector<std::pair<std::string, uint64_t>> starts(const World &w, const std::vector<Event> &ev) {
	std::vector<std::pair<std::string, uint64_t>> out;
	for (const Event &e : ev) {
		if (e.type == EV_MOVE_START && e.actor == P) {
			out.emplace_back(w.data().moves[e.move].name, e.tick);
		}
	}
	return out;
}

using Starts = std::vector<std::pair<std::string, uint64_t>>;

// Clicks at the earliest moment: one LIGHT the tick after each move starts
// (the queue carries it to the cancel window), `n` lights in all.
Starts clicked_chain(World &w, int n, int ticks) {
	std::vector<Event> all;
	int pressed = 1;
	press(w, P, CMD_LIGHT);
	for (int t = 0; t < ticks; ++t) {
		std::vector<Event> ev = step1(w);
		all.insert(all.end(), ev.begin(), ev.end());
		if (pressed < n && first(ev, EV_MOVE_START, P) != nullptr) {
			press(w, P, CMD_LIGHT);
			++pressed;
		}
	}
	return starts(w, all);
}

struct ScriptRun {
	Starts starts;
	std::string checksum;
	int hits = 0;
};

// Runs a script. clicks_from > 0: the left-mouse commands are stripped and a
// LIGHT is clicked on that tick, then the tick after each move start, `clicks`
// in all (clicking at the earliest moment, whatever the hit-stop).
ScriptRun run_hold_script(World w, const Script &script, uint64_t clicks_from = 0, int clicks = 0) {
	Script s = script;
	if (clicks_from > 0) {
		for (ScriptEntry &e : s.entries) {
			e.commands &= ~((1u << CMD_LIGHT) | (1u << CMD_LIGHT_HOLD) | (1u << CMD_LIGHT_RELEASE));
		}
	}
	for (const std::string &k : s.spawn) {
		EXPECT_GE(w.spawn(k), 0);
	}
	std::vector<Event> all;
	int pressed = 0;
	while (w.tick() < s.ticks) {
		const uint64_t t = w.tick() + 1;
		apply_script_tick(w, s, t);
		if (clicks_from > 0 && pressed < clicks && t == clicks_from) {
			w.push_command(P, t, CMD_LIGHT);
			++pressed;
		}
		w.step();
		std::vector<Event> ev = w.drain_events();
		if (clicks_from > 0 && pressed > 0 && pressed < clicks && first(ev, EV_MOVE_START, P) != nullptr) {
			w.push_command(P, w.tick() + 1, CMD_LIGHT);
			++pressed;
		}
		all.insert(all.end(), ev.begin(), ev.end());
	}
	ScriptRun r;
	r.starts = starts(w, all);
	r.checksum = checksum_hex(w.checksum());
	r.hits = actor(w, P).stats.hits_landed;
	return r;
}

uint64_t first_light_tick(const Script &s) {
	for (const ScriptEntry &e : s.entries) {
		if (e.commands & (1u << CMD_LIGHT)) {
			return e.tick;
		}
	}
	return 0;
}

} // namespace

TEST(Hold, DefaultIsOnAndOffIsReadFromActorsJson) {
	World on = make_world();
	World off = make_unrepeated_world();
	EXPECT_TRUE(on.data().kinds[actor(on, P).kind].hold_to_repeat);
	EXPECT_FALSE(off.data().kinds[actor(off, P).kind].hold_to_repeat);
	EXPECT_STREQ(command_name(CMD_LIGHT_HOLD), "LIGHT_HOLD");
	EXPECT_EQ(command_from_name("LIGHT_RELEASE"), CMD_LIGHT_RELEASE);
}

TEST(Hold, TheHoldAndReleaseAreNotBindable) {
	for (const char *cmd : {"LIGHT_HOLD", "LIGHT_RELEASE"}) {
		World w;
		std::string err;
		ASSERT_TRUE(load_authored_poses(w, err)) << err;
		json actors = authored_actors();
		actors["kinds"]["player"]["commands"][cmd] = json{{"moves", json::array({"light_1"})}};
		EXPECT_FALSE(w.load_actors(actors.dump(), err)) << cmd;
	}
}

// The Rig v2 3-hit chain (#2039): light_1 f18 -> light_2, light_2 f18 -> light_3, light_3 f33 -> light_1, ...
TEST(Hold, HeldTheChainRepeatsAtTheEarliestFrames) {
	World w = make_world();
	alone(w);
	press_held(w); // tick 1
	auto ev = steps(w, 120);
	const Starts want = {{"light_1", 1}, {"light_2", 18}, {"light_3", 35}, {"light_1", 67}, {"light_2", 84},
			{"light_3", 101}};
	EXPECT_EQ(starts(w, ev), want);
	EXPECT_EQ(count(ev, EV_COMMAND_DROPPED), 0);
	EXPECT_EQ(actor(w, P).held & HELD_LIGHT, HELD_LIGHT);
	EXPECT_EQ(actor(w, P).held & HELD_GUARD, 0);
}

// Same ticks as clicking at the earliest moment, with hits and hit-stop too.
TEST(Hold, HeldEqualsClickingAtTheEarliestFrame) {
	for (bool in_reach : {false, true}) {
		SCOPED_TRACE(in_reach ? "on the dummy" : "out of reach");
		World held = make_world();
		World clicks = make_world();
		for (World *w : {&held, &clicks}) {
			if (in_reach) {
				face_off(*w, Real(1.25));
			} else {
				alone(*w);
			}
		}
		press_held(held);
		const Starts h = starts(held, steps(held, 160));
		const Starts c = clicked_chain(clicks, static_cast<int>(h.size()), 160);
		ASSERT_GE(h.size(), 5u);
		EXPECT_EQ(h, c);
		if (in_reach) {
			EXPECT_EQ(actor(held, P).stats.hits_landed, actor(clicks, P).stats.hits_landed);
			EXPECT_GE(actor(held, P).stats.hits_landed, 3);
		}
	}
}

// Releasing stops the chain after the swing that is running.
TEST(Hold, ReleaseMidChainFinishesTheCurrentSwing) {
	World w = make_world();
	alone(w);
	press_held(w);                // tick 1: light_1
	auto ev = steps(w, 25);       // light_2 started on tick 18
	press(w, P, CMD_LIGHT_RELEASE); // tick 26, light_2 f9
	auto more = steps(w, 60);
	ev.insert(ev.end(), more.begin(), more.end());
	const Starts want = {{"light_1", 1}, {"light_2", 18}};
	EXPECT_EQ(starts(w, ev), want);
	EXPECT_EQ(actor(w, P).move, -1) << "light_2 played out and the player is idle";
	EXPECT_EQ(actor(w, P).held, 0);
}

// Released after Light 3 started: Light 3 plays out, no next swing follows.
TEST(Hold, ReleaseDuringLight3StopsAfterIt) {
	World w = make_world();
	alone(w);
	press_held(w);
	steps(w, 46); // light_3 started on tick 35
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_3"));
	press(w, P, CMD_LIGHT_RELEASE); // tick 47, light_3 f13
	auto ev = steps(w, 60);
	EXPECT_EQ(count(ev, EV_MOVE_START), 0) << "nothing starts after Light 3";
	EXPECT_EQ(actor(w, P).move, -1);
}

// Off: the press is one light; the hold does nothing.
TEST(Hold, OffAHeldButtonIsOneLight) {
	World w = make_unrepeated_world();
	alone(w);
	press_held(w);
	auto ev = steps(w, 60);
	const Starts want = {{"light_1", 1}};
	EXPECT_EQ(starts(w, ev), want);
	EXPECT_EQ(actor(w, P).held & HELD_LIGHT, HELD_LIGHT) << "still tracked, so turning it on needs no new input";
}

// A click (no LIGHT_HOLD, or hold and release on one tick) is one light, as before.
TEST(Hold, AClickIsOneLight) {
	for (bool same_tick_release : {false, true}) {
		World w = make_world();
		alone(w);
		press(w, P, CMD_LIGHT);
		if (same_tick_release) {
			press(w, P, CMD_LIGHT_HOLD);
			press(w, P, CMD_LIGHT_RELEASE);
		}
		auto ev = steps(w, 60);
		EXPECT_EQ(count(ev, EV_MOVE_START), 1);
		EXPECT_EQ(actor(w, P).held, 0);
	}
}

// A press beats the hold: a skill pressed during a held chain comes out first (on light_1's chain frame, f18,
// where light_2 would have come: its window and the skills' open together), and the chain resumes from the skill's
// own window.
TEST(Hold, APressDuringTheHoldComesFirstThenTheChainResumes) {
	World w = make_world();
	alone(w);
	press_held(w); // tick 1: light_1
	steps(w, 2);
	press(w, P, CMD_SKILL_Q); // tick 3: the gap closer (Q since #2062)
	auto ev = steps(w, 80);
	const auto s = starts(w, ev);
	ASSERT_GE(s.size(), 2u);
	const CancelDef &l1_chain = move_def(w, "light_1").cancel[2]; // after the dodge's and the block's windows
	const CancelDef &l1_skills = move_def(w, "light_1").cancel[3];
	ASSERT_TRUE(l1_chain.into_mask & move_bit(move_id(w, "light_2")));
	ASSERT_TRUE(l1_skills.into_mask & move_bit(move_id(w, "gap_closer")));
	ASSERT_EQ(l1_skills.frames.first, l1_chain.frames.first);
	const uint64_t gap_at = static_cast<uint64_t>(l1_chain.frames.first);
	EXPECT_EQ(s[0], std::make_pair(std::string("gap_closer"), gap_at)) << "the skill, not light_2";
	// gap_closer cancels into light_1 from its f24.
	const int resume = move_def(w, "gap_closer").cancel[2].frames.first;
	EXPECT_EQ(s[1], std::make_pair(std::string("light_1"), gap_at + static_cast<uint64_t>(resume - 1)));
}

// Holding left mouse while a skill runs (E, the gap closer since #494, pressed with
// the button already down): the skill plays to its chain window, then the lights resume.
TEST(Hold, HeldThroughASkillResumesAtItsChainWindow) {
	World w = make_world();
	alone(w);
	press(w, P, CMD_LIGHT_HOLD);
	press(w, P, CMD_SKILL_Q); // tick 1: the press beats the hold
	auto ev = steps(w, 40);
	const auto s = starts(w, ev);
	ASSERT_GE(s.size(), 2u);
	EXPECT_EQ(s[0], std::make_pair(std::string("gap_closer"), uint64_t{1}));
	const CancelDef &chain = move_def(w, "gap_closer").cancel[2]; // after the windup's and the dodge's windows
	ASSERT_TRUE(chain.into_mask & move_bit(move_id(w, "light_1")));
	EXPECT_EQ(s[1], std::make_pair(std::string("light_1"), static_cast<uint64_t>(chain.frames.first)))
			<< "gap_closer's f24";
}

// A held heavy and a held light: the heavy charges; the lights resume from
// the heavy's chain window after the release. The heavy is the parked fixture on Q since P1a (#1940, heavy_on_q).
TEST(Hold, AHeavyHeldDuringTheChainChargesThenTheChainResumes) {
	World w = make_heavy_world();
	alone(w);
	press_held(w); // tick 1: light_1
	steps(w, 2);
	press(w, P, CMD_SKILL_Q); // tick 3
	auto ev = steps(w, 50);       // heavy from tick 41 (when light_1 ends, #1056), charging from its hold frame
	EXPECT_EQ(actor(w, P).move, move_id(w, "heavy"));
	EXPECT_EQ(actor(w, P).charging, 1);
	EXPECT_EQ(starts(w, ev).size(), 1u) << "only the heavy: the hold waits while it charges";
	press(w, P, CMD_SKILL_RELEASE);
	ev = steps(w, 40);
	const auto s = starts(w, ev);
	ASSERT_GE(s.size(), 1u);
	EXPECT_EQ(s[0].first, "light_1") << "from the heavy's chain window (f19)";
}

// Control lost to a hit reaction: nothing repeats until it returns, then the
// chain starts again from Light 1.
TEST(Hold, AHitReactionPausesTheHold) {
	World w = make_world();
	alone(w);
	press_held(w);
	steps(w, 3);
	force(w, P, "stagger"); // tick 4, light_1 f4; control back after the table's 120 frames (#584)
	auto ev = steps(w, 140);
	const Event *end = first(ev, EV_REACTION_END, P);
	ASSERT_NE(end, nullptr);
	const auto s = starts(w, ev);
	ASSERT_GE(s.size(), 1u);
	EXPECT_EQ(s[0].first, "light_1");
	EXPECT_GE(s[0].second, end->tick);
	EXPECT_LE(s[0].second, end->tick + 1);
}

// S + left mouse is the light chain since the sword player's clean slate (#2062, no backstep slash): held, it
// chains as the left mouse alone does.
TEST(Hold, HeldAfterSAndLeftMouseChainsAsTheLightDoes) {
	World w = make_world();
	alone(w);
	press(w, P, CMD_BACKSTEP_SLASH);
	press(w, P, CMD_LIGHT_HOLD);
	const auto s = starts(w, steps(w, 90));
	World light = make_world();
	alone(light);
	press(light, P, CMD_LIGHT);
	press(light, P, CMD_LIGHT_HOLD);
	EXPECT_EQ(s, starts(light, steps(light, 90)));
	ASSERT_GE(s.size(), 3u);
	EXPECT_EQ(s[0], std::make_pair(std::string("light_1"), uint64_t{1}));
	EXPECT_EQ(s[1].first, "light_2");
	EXPECT_EQ(s[2].first, "light_3");
}

// The held light lives in the heavy's word: a run that never holds the light
// has the same state bytes as before #157.
TEST(Hold, NeverHoldingLeavesTheStateAsBefore) {
	World w = make_world();
	alone(w);
	press(w, P, CMD_LIGHT);
	press(w, P, CMD_GUARD);
	step1(w);
	EXPECT_EQ(actor(w, P).held, HELD_GUARD);
	EXPECT_EQ(static_cast<int>(HELD_GUARD), 1) << "the old heavy_held value (the guard's button since P2a)";
}

// The committed scripts (game/tests/scripts/m2b_hold_*.json). On: the held
// chain cycles light_1 -> 2 -> 3 -> 4 (the sword chain, #1056) on the same ticks as clicks at the
// earliest moment; off: the press is one light_1.
TEST(HoldScripts, HeldChainCyclesLikeClicksAndOffIsOneLight) {
	const Script s = load_script("m2b_hold_chain.json");
	// The ticks below are the authored frame data's (tempo 1).
	const ScriptRun held = run_hold_script(make_world({}), s);
	ASSERT_GE(held.starts.size(), 6u) << "two full 3-hit loops in 176 held ticks (92 to 268)";
	const char *cycle[] = {"light_1", "light_2", "light_3"};
	for (size_t k = 0; k < held.starts.size(); ++k) {
		EXPECT_EQ(held.starts[k].first, cycle[k % 3]) << "start " << k;
		EXPECT_LT(held.starts[k].second, 268u) << "nothing starts once the button is up";
	}
	EXPECT_EQ(held.starts[0].second, first_light_tick(s));
	EXPECT_GE(held.hits, 3);
	const ScriptRun clicked =
			run_hold_script(make_world({}), s, first_light_tick(s), static_cast<int>(held.starts.size()));
	EXPECT_EQ(held.starts, clicked.starts);
	EXPECT_EQ(held.hits, clicked.hits);

	const ScriptRun off = run_hold_script(make_unrepeated_world_empty(), s);
	const Starts one = {{"light_1", first_light_tick(s)}};
	EXPECT_EQ(off.starts, one);
}

// Released during the second light_1: it plays out and nothing follows; the
// same moves, ticks and final state as m2b_hold_clicks.json's five clicks.
TEST(HoldScripts, ReleaseMidChainEqualsFourClicks) {
	const Script s = load_script("m2b_hold_release.json");
	const Script c = load_script("m2b_hold_clicks.json");
	// The ticks below are the authored frame data's (tempo 1).
	const ScriptRun held = run_hold_script(make_world({}), s);
	const ScriptRun clicks = run_hold_script(make_world({}), c);
	// With #155's walk-in: 92, 120, 142, 172, 194 (hit-stop 3, 3, 4, 5).
	std::vector<std::string> names;
	for (const auto &st : held.starts) {
		names.push_back(st.first);
	}
	EXPECT_EQ(names, (std::vector<std::string>{"light_1", "light_2", "light_3", "light_1", "light_2"}));
	EXPECT_EQ(held.starts, clicks.starts);
	EXPECT_EQ(held.hits, clicks.hits);
	EXPECT_EQ(held.checksum, clicks.checksum) << "the button is up at the end: the same state bytes";

	const ScriptRun off = run_hold_script(make_unrepeated_world_empty(), s);
	const Starts one = {{"light_1", first_light_tick(s)}};
	EXPECT_EQ(off.starts, one);
}
