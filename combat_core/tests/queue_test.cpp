// Ability queuing (#135): a press made during a move waits until the move lets
// it start, instead of expiring after buffer_frames. input.queue_abilities in
// poses/actors.json turns it off (the plain 10-frame buffer).
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

bool has(const World &w, int a, int cmd) {
	for (const BufferedCommand &b : actor(w, a).buffer) {
		if (b.cmd == cmd) {
			return true;
		}
	}
	return false;
}

const Event *dropped(const std::vector<Event> &ev, int cmd) {
	for (const Event &e : ev) {
		if (e.type == EV_COMMAND_DROPPED && e.value == cmd) {
			return &e;
		}
	}
	return nullptr;
}

const Event *started(const std::vector<Event> &ev, const World &w, const char *move) {
	for (const Event &e : ev) {
		if (e.type == EV_MOVE_START && e.actor == P && e.move == move_id(w, move)) {
			return &e;
		}
	}
	return nullptr;
}

// The first frame of `from` that lets `into` start.
int opens(const World &w, const char *from, const char *into) {
	for (const CancelDef &c : move_def(w, from).cancel) {
		if (c.into_mask & move_bit(move_id(w, into))) {
			return c.frames.first;
		}
	}
	return -1;
}

// light_1 -> light_2 -> light_3 out of reach (no hit-stop), each press on the frame its chain window opens.
// Returns on tick `light_3_start(w)`, light_3's frame 1.
uint64_t light_3_start(const World &w) {
	return 1u + static_cast<uint64_t>(opens(w, "light_1", "light_2") - 1) +
			static_cast<uint64_t>(opens(w, "light_2", "light_3") - 1);
}

void light_chain_to_3(World &w) {
	face_off(w, 6);
	const int c1 = opens(w, "light_1", "light_2");
	const int c2 = opens(w, "light_2", "light_3");
	press(w, P, CMD_LIGHT); // tick 1: light_1
	steps(w, c1 - 1);       // through tick c1 - 1
	press(w, P, CMD_LIGHT); // tick c1: light_1 f(c1) -> light_2
	steps(w, c2 - 1);       // through tick c1 + c2 - 2
	press(w, P, CMD_LIGHT); // tick c1 + c2 - 1: light_2 f(c2) -> light_3
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_3"));
	ASSERT_EQ(actor(w, P).move_frame, 1);
}

// The first idle tick after light_3: the sword light_3 never chains into the heavy, so a queued heavy starts there.
uint64_t after_light_3(const World &w) {
	return light_3_start(w) + static_cast<uint64_t>(move_def(w, "light_3").total());
}

World make_unsequenced_world() {
	return make_custom_world({}, [](json &a) { a["kinds"]["player"]["input"]["queue_sequence"] = false; },
			{"player", "dummy"});
}

} // namespace

TEST(Queue, DefaultIsOnAndOffIsReadFromActorsJson) {
	World on = make_world();
	World off = make_unqueued_world();
	EXPECT_TRUE(on.data().kinds[actor(on, P).kind].queue_abilities);
	EXPECT_FALSE(off.data().kinds[actor(off, P).kind].queue_abilities);
}

// Pablo's report: left click, then right click during the swing. The sword light_1 has no cancel into the
// heavy (#1056): queued, the held heavy starts when light_1 ends and charges; off, the press expires. The heavy is
// the parked fixture on Q since P1a (#1940, heavy_on_q): Q stands for the right click.
TEST(Queue, LightThenHeavyHeldStartsWhenTheLightEndsAndCharges) {
	World w = make_heavy_world();
	face_off(w, 6);
	press(w, P, CMD_LIGHT); // tick 1
	steps(w, 2);
	press(w, P, CMD_SKILL_Q); // tick 3, light_1 f3; held
	const uint64_t end = 1 + static_cast<uint64_t>(move_def(w, "light_1").total());
	auto ev = steps(w, static_cast<int>(end) - 2); // through the first idle tick
	const Event *e = started(ev, w, "heavy");
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->tick, end);
	EXPECT_EQ(actor(w, P).charge_released, 0) << "still held: the heavy will charge";
	ev = steps(w, 20); // the hold frame (6) and 15 frames past it
	EXPECT_EQ(actor(w, P).charging, 1);
	EXPECT_EQ(count(ev, EV_CHARGE_LEVEL), 1) << "partial level";

	World off = make_unqueued_heavy_world();
	face_off(off, 6);
	press(off, P, CMD_LIGHT);
	steps(off, 2);
	press(off, P, CMD_SKILL_Q);
	ev = steps(off, static_cast<int>(end));
	EXPECT_EQ(started(ev, off, "heavy"), nullptr);
	const Event *d = dropped(ev, CMD_SKILL_Q);
	ASSERT_NE(d, nullptr);
	EXPECT_EQ(d->detail, DROP_EXPIRED);
}

// The case only the queue covers: the sword light_3 never cancels into the heavy (#1056), so a right
// click on its f3 outlives the 10-frame buffer (it lives to f12) and starts when light_3 ends.
TEST(Queue, HeavyQueuedInLight3StartsHeldWhenItEnds) {
	World w = make_heavy_world();
	light_chain_to_3(w);
	steps(w, 1);
	press(w, P, CMD_SKILL_Q); // light_3 f3; held from here on
	auto ev = steps(w, static_cast<int>(after_light_3(w) - w.tick()) - 1); // light_3 f3 .. its last frame
	EXPECT_EQ(count(ev, EV_MOVE_START), 0);
	EXPECT_EQ(count(ev, EV_COMMAND_DROPPED), 0) << "queued, not expired";
	EXPECT_TRUE(has(w, P, CMD_SKILL_Q));
	ev = step1(w); // the first idle tick
	const Event *e = started(ev, w, "heavy");
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(actor(w, P).charge_released, 0);
	EXPECT_FALSE(has(w, P, CMD_SKILL_Q));
	steps(w, 6);
	EXPECT_EQ(actor(w, P).charging, 1) << "held when it started: it charges";
	press(w, P, CMD_SKILL_RELEASE);
	ev = step1(w);
	EXPECT_EQ(count(ev, EV_CHARGE_RELEASE), 1);
}

TEST(Queue, HeavyQueuedAndReleasedEarlyComesOutAsATap) {
	World w = make_heavy_world();
	light_chain_to_3(w);
	steps(w, 1);
	press(w, P, CMD_SKILL_Q); // light_3 f3
	steps(w, 2);
	press(w, P, CMD_SKILL_RELEASE); // light_3 f5: released while still queued
	auto ev = steps(w, static_cast<int>(after_light_3(w) - w.tick())); // through light_3's end
	const Event *e = started(ev, w, "heavy");
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(actor(w, P).charge_released, 1) << "a tap";
	ev = steps(w, 20);
	EXPECT_EQ(actor(w, P).charging, 0);
	EXPECT_EQ(count(ev, EV_CHARGE_LEVEL), 0);
	EXPECT_EQ(count(ev, EV_CHARGE_RELEASE), 0);
}

TEST(Queue, OffTheSamePressExpiresAsBefore) {
	World w = make_unqueued_heavy_world();
	light_chain_to_3(w);
	steps(w, 1);
	press(w, P, CMD_SKILL_Q); // light_3 f3, lives to f12
	auto ev = steps(w, 20);
	EXPECT_EQ(started(ev, w, "heavy"), nullptr);
	const Event *d = dropped(ev, CMD_SKILL_Q);
	ASSERT_NE(d, nullptr);
	EXPECT_EQ(d->detail, DROP_EXPIRED);
	EXPECT_EQ(d->move, move_id(w, "light_3"));
	EXPECT_EQ(d->value2, 12);
}

// The sword lights chain into the skills from their second window (light_3's f27): a skill queued early in
// light_3 waits for it.
TEST(Queue, SkillQueuedInALightStartsOnItsSkillWindow) {
	World w = make_world();
	light_chain_to_3(w);
	steps(w, 1);
	press(w, P, CMD_SKILL_Q); // light_3 f3 (the gap closer, Q since #2062)
	auto ev = steps(w, static_cast<int>(after_light_3(w) - w.tick())); // through light_3's end
	const Event *e = started(ev, w, "gap_closer");
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->tick, light_3_start(w) + static_cast<uint64_t>(opens(w, "light_3", "gap_closer")) - 1);
	EXPECT_EQ(count(ev, EV_COMMAND_DROPPED), 0);
}

// The guard break (E since #2062) chains into the gap closer from its skill window (f33).
TEST(Queue, SkillQueuedInASkillStartsOnItsFirstRecoveryFrame) {
	World w = make_world();
	face_off(w, 6);
	press(w, P, CMD_SKILL_E); // tick 1: the guard break
	const int chain = opens(w, "guard_break", "gap_closer");
	ASSERT_GT(chain, move_def(w, "guard_break").last_active());
	steps(w, 2);
	press(w, P, CMD_SKILL_Q);       // tick 3 (f3): 30 frames early (the gap closer, Q since #2062)
	auto ev = steps(w, chain - 2); // through the window's first tick
	const Event *e = started(ev, w, "gap_closer");
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->tick, static_cast<uint64_t>(chain));

	World off = make_unqueued_world();
	face_off(off, 6);
	press(off, P, CMD_SKILL_E);
	steps(off, 2);
	press(off, P, CMD_SKILL_Q);
	ev = steps(off, 20);
	EXPECT_EQ(started(ev, off, "gap_closer"), nullptr);
	const Event *d = dropped(ev, CMD_SKILL_Q);
	ASSERT_NE(d, nullptr);
	EXPECT_EQ(d->tick, 12u) << "off: the plain buffer, pressed at tick 3, lives to tick 12";
}

// One slot per press, the latest press wins: an older queued press is dropped
// when a newer one starts (the plain queue; the player's sequence queue, input.queue_sequence, plays
// presses in order: sequence_test.cpp).
TEST(Queue, TheLatestQueuedPressWins) {
	World w = make_unsequenced_world();
	light_chain_to_3(w);
	steps(w, 1);
	press(w, P, CMD_SKILL_E); // light_3 f3
	steps(w, 2);
	press(w, P, CMD_SKILL_Q); // f5 (the gap closer, Q since #2062)
	auto ev = steps(w, static_cast<int>(after_light_3(w) - w.tick())); // through light_3's end
	ASSERT_NE(started(ev, w, "gap_closer"), nullptr);
	EXPECT_EQ(started(ev, w, "guard_break"), nullptr);
	const Event *d = dropped(ev, CMD_SKILL_E);
	ASSERT_NE(d, nullptr);
	EXPECT_EQ(d->detail, DROP_SUPERSEDED);
	EXPECT_EQ(d->other, CMD_SKILL_Q);
}

// The queue only holds while a move runs: losing control to a hit reaction
// drops what was queued.
TEST(Queue, AHitReactionDropsTheQueue) {
	World w = make_world();
	light_chain_to_3(w);
	steps(w, 1);
	press(w, P, CMD_SKILL_Q); // light_3 f3
	steps(w, 10);             // f12: its 10-frame life is over, still queued
	EXPECT_TRUE(has(w, P, CMD_SKILL_Q));
	force(w, P, "stagger");
	auto ev = steps(w, 3);
	const Event *d = dropped(ev, CMD_SKILL_Q);
	ASSERT_NE(d, nullptr);
	EXPECT_EQ(d->detail, DROP_EXPIRED);
	EXPECT_EQ(d->reaction, reaction_id(w, "stagger"));
	EXPECT_EQ(count(ev, EV_MOVE_START), 0);
}

// A press made while idle or walking starts at once, so the queue changes
// nothing there; a dodge pressed during a dodge waits for its end (#135
// re-baselined m1b_combo.json for this).
TEST(Queue, ADodgePressedDuringADodgeDodgesAgainWhenItEnds) {
	World w = make_world();
	face_off(w, 6);
	press(w, P, CMD_DODGE_BACK); // tick 1
	steps(w, 2);
	press(w, P, CMD_DODGE_LEFT); // tick 3: a dodge only cancels into attacks
	const int total = move_def(w, "dodge").total();
	auto ev = steps(w, total);
	ASSERT_EQ(count(ev, EV_MOVE_START), 1);
	EXPECT_EQ(first(ev, EV_MOVE_START)->tick, static_cast<uint64_t>(total + 1)) << "the first idle tick";
	EXPECT_EQ(actor(w, P).stats.dodges, 2);
}

// The committed scripts: queued (default) the queued move starts on its tick;
// with the queue off the queued press expires and the queued move never starts.
struct QueueScript {
	const char *file;
	const char *move;   // the queued move
	int cmd;            // its command
	uint64_t start;     // tick it starts with the queue on
};

class QueueScripts : public ::testing::TestWithParam<QueueScript> {};

TEST_P(QueueScripts, QueuedStartsAndOffExpires) {
	const QueueScript q = GetParam();
	const Script s = load_script(q.file);
	for (bool queued : {true, false}) {
		SCOPED_TRACE(queued ? "queue on" : "queue off");
		World w = queued ? make_world({}) : make_unqueued_world({});
		for (const std::string &k : s.spawn) {
			ASSERT_GE(w.spawn(k), 0);
		}
		const uint64_t ticks = s.ticks;
		std::vector<Event> ev;
		while (w.tick() < ticks) {
			apply_script_tick(w, s, w.tick() + 1);
			w.step();
			for (const Event &e : w.drain_events()) {
				ev.push_back(e);
			}
		}
		const Event *e = started(ev, w, q.move);
		if (queued) {
			// At the authored frame data's tempo (1).
			ASSERT_NE(e, nullptr);
			EXPECT_EQ(e->tick, q.start);
		} else {
			EXPECT_EQ(e, nullptr);
			const Event *d = dropped(ev, q.cmd);
			ASSERT_NE(d, nullptr);
			EXPECT_EQ(d->detail, DROP_EXPIRED);
		}
	}
}

INSTANTIATE_TEST_SUITE_P(Queue, QueueScripts,
		// The walk-in eases up and slides to a stop (#155); the Rig v2 light_3 (#2039: 39 frames, its chain window
		// from f33) takes a queued skill on its f33 (161); queue_skill_skill queues the gap closer (Q since #2062) on the
		// guard break's skill window, f33 (E since #2062). The heavy scripts left with the heavy (#2062).
		::testing::Values(QueueScript{"m2b_queue_light_skill.json", "gap_closer", CMD_SKILL_Q, 161},
				QueueScript{"m2b_queue_skill_skill.json", "gap_closer", CMD_SKILL_Q, 129}),
		[](const ::testing::TestParamInfo<QueueScript> &i) {
			std::string n = i.param.file;
			n = n.substr(10, n.size() - 15); // m2b_queue_<name>.json
			return n;
		});
