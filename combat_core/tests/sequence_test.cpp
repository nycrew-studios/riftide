// The sequence queue (#699, input.queue_sequence): presses made during a move
// play in the order pressed, instead of the latest one winning (#135). Off by
// default (queue_test.cpp checks the latest-wins queue); on for the player in
// poses/actors.json since the sword moveset (#1056).
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

std::function<void(json &)> sequence_on(const std::function<void(json &)> &more = nullptr) {
	return [=](json &a) {
		for (auto it = a["kinds"].begin(); it != a["kinds"].end(); ++it) {
			if (it->contains("base")) {
				continue; // #214: it inherits its base kind's input
			}
			(*it)["input"]["queue_sequence"] = true;
		}
		if (more) {
			more(a);
		}
	};
}

World make_sequence_world(const std::vector<std::string> &kinds = {"player", "dummy"}) {
	return make_custom_world({}, sequence_on(shift_e_chord), kinds);
}

int queued(const World &w, int a) {
	int n = 0;
	for (const BufferedCommand &b : actor(w, a).buffer) {
		n += b.cmd >= 0;
	}
	return n;
}

std::vector<int> queue_of(const World &w, int a) {
	std::vector<int> out;
	for (const BufferedCommand &b : actor(w, a).buffer) {
		if (b.cmd >= 0) {
			out.push_back(b.cmd);
		}
	}
	return out;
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

std::vector<std::string> starts(const std::vector<Event> &ev, const World &w) {
	std::vector<std::string> out;
	for (const Event &e : ev) {
		if (e.type == EV_MOVE_START && e.actor == P) {
			out.push_back(w.data().moves[e.move].name);
		}
	}
	return out;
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

// light_1 with the dummy behind the player (nothing is hit, so no hit-stop): 11 / 4 / 25, the dodge and roll from
// f1, the block from f11, then the skills on f18 (tick 18). The move a skill queues behind since the heavy left
// the sword player (#2062). Returns on tick 1, light_1's frame 1.
constexpr int kChain = 18;

void swing(World &w) {
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, 8, 0, -1);
	press(w, P, CMD_LIGHT); // tick 1
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_1"));
	ASSERT_EQ(actor(w, P).move_frame, 1);
	ASSERT_EQ(opens(w, "light_1", "guard_break"), kChain);
	ASSERT_EQ(queued(w, P), 0);
}

} // namespace

TEST(Sequence, DefaultIsOffAndOnIsReadFromActorsJson) {
	World w = make_world(); // the real actors.json: the player sets it (#1056), the dummy leaves it out
	EXPECT_FALSE(w.data().kinds[actor(w, D).kind].queue_sequence) << "absent: off";
	EXPECT_TRUE(w.data().kinds[actor(w, P).kind].queue_sequence);
	EXPECT_TRUE(w.data().kinds[actor(w, P).kind].queue_abilities);
	World off = make_custom_world({}, [](json &a) { a["kinds"]["player"]["input"]["queue_sequence"] = false; },
			{"player", "dummy"});
	EXPECT_FALSE(off.data().kinds[actor(off, P).kind].queue_sequence);
}

// Hiran's case: attack, then two skills during it. Both play, in the order
// pressed; nothing is superseded. (queue_test's TheLatestQueuedPressWins is the
// same presses with the flag off: the second skill starts, the first is dropped.)
TEST(Sequence, PressesPlayInTheOrderPressed) {
	World w = make_sequence_world();
	swing(w);
	steps(w, 6);
	press(w, P, CMD_SKILL_E); // light_1 f8
	steps(w, 2);
	press(w, P, CMD_SKILL_Q); // f10
	auto ev = steps(w, 8);    // through f17
	EXPECT_EQ(count(ev, EV_MOVE_START), 0);
	EXPECT_EQ(queue_of(w, P), (std::vector<int>{CMD_SKILL_E, CMD_SKILL_Q}));
	ev = step1(w); // f18: the head starts, the press behind it stays
	const Event *first_start = started(ev, w, "guard_break");
	ASSERT_NE(first_start, nullptr);
	EXPECT_EQ(first_start->tick, static_cast<uint64_t>(kChain));
	EXPECT_EQ(queue_of(w, P), (std::vector<int>{CMD_SKILL_Q}));
	const int into = opens(w, "guard_break", "gap_closer");
	ASSERT_GT(into, 1);
	ev = steps(w, into - 2); // through the guard break's frame before its window
	EXPECT_EQ(count(ev, EV_MOVE_START), 0);
	ev = step1(w);
	const Event *second = started(ev, w, "gap_closer");
	ASSERT_NE(second, nullptr);
	EXPECT_EQ(second->tick, static_cast<uint64_t>(kChain + into - 1));
	EXPECT_EQ(queued(w, P), 0);
	ev = steps(w, 60);
	EXPECT_EQ(count(ev, EV_COMMAND_DROPPED), 0);
}

// "While in the sequence I can queue up R, Shift+Q, etc. and it will add to the queue."
TEST(Sequence, APressDuringTheSequenceJoinsItsEnd) {
	World w = make_sequence_world();
	swing(w);
	steps(w, 6);
	press(w, P, CMD_SKILL_E); // light_1 f8
	steps(w, 2);
	press(w, P, CMD_SKILL_Q); // f10
	std::vector<Event> ev = steps(w, 10); // through f19: the guard break starts on f18
	ASSERT_NE(started(ev, w, "guard_break"), nullptr);
	steps(w, 2);
	press(w, P, CMD_SKILL_SE); // the guard break's f4: joins behind the gap closer
	step1(w);
	EXPECT_EQ(queue_of(w, P), (std::vector<int>{CMD_SKILL_Q, CMD_SKILL_SE}));
	press(w, P, CMD_LIGHT); // and a light behind that
	ev = steps(w, 250);
	EXPECT_EQ(starts(ev, w), (std::vector<std::string>{"gap_closer", "spinning_attack", "light_1"}));
	EXPECT_EQ(count(ev, EV_COMMAND_DROPPED), 0);
}

// A queued Shift skill is a skill of its own: it does not turn the plain skill
// that starts just before it into itself (the chord upgrade is for a Shift that
// arrives within chord_frames of the press).
TEST(Sequence, AQueuedShiftSkillDoesNotUpgradeThePlainSkillAheadOfIt) {
	World w = make_sequence_world();
	swing(w);
	steps(w, 6);
	press(w, P, CMD_SKILL_Q); // light_1 f8
	steps(w, 3);
	press(w, P, CMD_SKILL_SE); // f11: Shift + E, three frames later
	auto ev = steps(w, 120);
	EXPECT_EQ(starts(ev, w), (std::vector<std::string>{"gap_closer", "spinning_attack"}));
	const Event *g = started(ev, w, "gap_closer");
	const Event *s = started(ev, w, "spinning_attack");
	ASSERT_NE(g, nullptr);
	ASSERT_NE(s, nullptr);
	EXPECT_EQ(s->tick - g->tick, static_cast<uint64_t>(opens(w, "gap_closer", "spinning_attack") - 1));
	EXPECT_EQ(count(ev, EV_MOVE_UPGRADE), 0);
}

// The chord itself still works: E, and Shift + E within chord_frames, is the Shift skill.
TEST(Sequence, AChordPressedTogetherStillUpgrades) {
	World w = make_sequence_world();
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, 8, 0, -1);
	press(w, P, CMD_SKILL_Q); // tick 1: the gap closer
	step1(w);
	press(w, P, CMD_SKILL_SE); // tick 2: Shift arrives a frame later
	auto ev = step1(w);
	EXPECT_EQ(count(ev, EV_MOVE_UPGRADE), 1);
	EXPECT_EQ(actor(w, P).move, move_id(w, "spinning_attack"));
}

// And while it waits: E and Shift + E a frame apart during a move are one press, the Shift skill.
TEST(Sequence, AChordPressedWhileWaitingIsOnePress) {
	World w = make_sequence_world();
	swing(w);
	steps(w, 6);
	press(w, P, CMD_SKILL_Q); // light_1 f8
	step1(w);
	press(w, P, CMD_SKILL_SE); // f9
	auto ev = step1(w);
	EXPECT_EQ(queue_of(w, P), (std::vector<int>{CMD_SKILL_SE}));
	const Event *d = dropped(ev, CMD_SKILL_Q);
	ASSERT_NE(d, nullptr);
	EXPECT_EQ(d->detail, DROP_SUPERSEDED);
	EXPECT_EQ(d->other, CMD_SKILL_SE);
	ev = steps(w, 120);
	EXPECT_EQ(starts(ev, w), (std::vector<std::string>{"spinning_attack"}));
}

TEST(Sequence, ARefusedHeadIsUsedUpAndTheNextPressStartsOnTheSameTick) {
	World w = make_sequence_world();
	swing(w);
	State s = w.snapshot();
	s.actors[P].cooldown[move_id(w, "guard_break")] = 600;
	w.restore(s);
	steps(w, 6);
	press(w, P, CMD_SKILL_E); // light_1 f8: on cooldown when its turn comes
	steps(w, 2);
	press(w, P, CMD_SKILL_Q); // f10
	auto ev = steps(w, 10);   // through f19
	EXPECT_EQ(count(ev, EV_COOLDOWN_BLOCKED), 1);
	const Event *e = started(ev, w, "gap_closer");
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->tick, static_cast<uint64_t>(kChain));
	EXPECT_EQ(started(ev, w, "guard_break"), nullptr);
	EXPECT_EQ(queued(w, P), 0);
}

// A dodge does not wait its turn: it starts as soon as the move allows it and
// the presses older than it are dropped; a press made after it stays queued.
// light_1 dodges from f1, so the dodge starts on the tick it is pressed.
TEST(Sequence, ADodgeStartsFirstAndDropsTheOlderPresses) {
	World w = make_sequence_world();
	swing(w);
	ASSERT_EQ(opens(w, "light_1", "dodge"), 1);
	steps(w, 13);
	press(w, P, CMD_SKILL_E); // light_1 f15
	step1(w);
	press(w, P, CMD_DODGE_BACK); // f16
	auto ev = step1(w);
	const Event *e = started(ev, w, "dodge");
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->tick, 16u);
	press(w, P, CMD_SKILL_Q); // the dodge's f2
	for (const Event &more : steps(w, 2)) {
		ev.push_back(more);
	}
	const Event *d = dropped(ev, CMD_SKILL_E);
	ASSERT_NE(d, nullptr);
	EXPECT_EQ(d->detail, DROP_SUPERSEDED);
	EXPECT_EQ(d->other, CMD_DODGE_BACK);
	EXPECT_EQ(dropped(ev, CMD_SKILL_Q), nullptr);
	EXPECT_EQ(queue_of(w, P), (std::vector<int>{CMD_SKILL_Q}));
	ev = steps(w, 60);
	EXPECT_EQ(starts(ev, w), (std::vector<std::string>{"gap_closer"}));
	EXPECT_EQ(started(ev, w, "guard_break"), nullptr);
}

// The guard is the other defensive press (right mouse, GUARD, since P2a #1942).
TEST(Sequence, TheGuardStartsFirstToo) {
	World w = make_sequence_world();
	swing(w);
	steps(w, 6);
	press(w, P, CMD_SKILL_E); // light_1 f8
	steps(w, 2);
	press(w, P, CMD_GUARD); // f10: the guard cancels any attack from frame 1 (#570)
	auto ev = steps(w, 10);   // through f19
	ASSERT_NE(started(ev, w, "block"), nullptr);
	EXPECT_EQ(started(ev, w, "guard_break"), nullptr);
	const Event *d = dropped(ev, CMD_SKILL_E);
	ASSERT_NE(d, nullptr);
	EXPECT_EQ(d->detail, DROP_SUPERSEDED);
}

// Mashing a button queues it once: the command that is already last in the
// queue is not added again.
TEST(Sequence, TheSameCommandTwiceInARowQueuesOnce) {
	World w = make_sequence_world();
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, 8, 0, -1);
	press(w, P, CMD_LIGHT); // tick 1: light_1
	steps(w, 2);
	for (int k = 0; k < 4; ++k) {
		press(w, P, CMD_LIGHT); // ticks 3-6
		step1(w);
	}
	EXPECT_EQ(queue_of(w, P), (std::vector<int>{CMD_LIGHT}));
	auto ev = steps(w, 120);
	EXPECT_EQ(starts(ev, w), (std::vector<std::string>{"light_2"})) << "one more light, not four";
	EXPECT_EQ(count(ev, EV_COMMAND_DROPPED), 0);
}

// A different command in between makes it a new entry.
TEST(Sequence, TheSameCommandAfterAnotherIsANewEntry) {
	World w = make_sequence_world();
	swing(w);
	steps(w, 1);
	press(w, P, CMD_SKILL_Q);
	step1(w);
	press(w, P, CMD_SKILL_E);
	step1(w);
	press(w, P, CMD_SKILL_Q);
	step1(w);
	EXPECT_EQ(queue_of(w, P), (std::vector<int>{CMD_SKILL_Q, CMD_SKILL_E, CMD_SKILL_Q}));
}

TEST(Sequence, AFullQueueRefusesThePressAndKeepsTheHead) {
	World w = make_sequence_world();
	swing(w);
	std::vector<Event> ev;
	for (int k = 0; k < kBufferSlots; ++k) {
		press(w, P, k % 2 == 0 ? CMD_SKILL_Q : CMD_SKILL_E); // light_1 f2-f9
		for (const Event &e : step1(w)) {
			ev.push_back(e);
		}
	}
	EXPECT_EQ(queued(w, P), kBufferSlots);
	EXPECT_EQ(count(ev, EV_COMMAND_DROPPED), 0);
	press(w, P, CMD_LIGHT); // f10: the ninth
	ev = step1(w);
	const Event *d = dropped(ev, CMD_LIGHT);
	ASSERT_NE(d, nullptr);
	EXPECT_EQ(d->detail, DROP_FULL);
	EXPECT_EQ(queued(w, P), kBufferSlots);
	EXPECT_EQ(actor(w, P).buffer[0].cmd, CMD_SKILL_Q);
}

// Standing, a press that cannot start does not hold up the ones behind it.
TEST(Sequence, StandingAPressThatCannotStartDoesNotBlock) {
	json probe = probe_move("seq_probe", "stagger", 0);
	probe["from_idle"] = false;
	World w = make_custom_world({probe}, sequence_on(bind("SKILL_SR", "seq_probe")), {"player", "dummy"});
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, 8, 0, -1);
	press(w, P, CMD_SKILL_SR); // tick 1: nothing lets it start from standing
	auto ev = step1(w);
	EXPECT_EQ(count(ev, EV_MOVE_START), 0);
	press(w, P, CMD_SKILL_Q); // tick 2
	ev = step1(w);
	const Event *e = started(ev, w, "gap_closer");
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->tick, 2u);
	EXPECT_EQ(dropped(ev, CMD_SKILL_SR), nullptr);
}

// As with the flag off: a hit reaction has no move running, so the queue expires.
TEST(Sequence, AHitReactionEmptiesTheQueue) {
	World w = make_sequence_world();
	swing(w);
	steps(w, 1);
	press(w, P, CMD_SKILL_E); // light_1 f3
	step1(w);
	press(w, P, CMD_SKILL_Q); // f4
	steps(w, 10);             // f13: their 10-frame lives are over, still queued
	EXPECT_EQ(queued(w, P), 2);
	force(w, P, "stagger");
	auto ev = steps(w, 3);
	EXPECT_NE(dropped(ev, CMD_SKILL_E), nullptr);
	EXPECT_NE(dropped(ev, CMD_SKILL_Q), nullptr);
	EXPECT_EQ(queued(w, P), 0);
	EXPECT_EQ(count(ev, EV_MOVE_START), 0);
}

// Holding left mouse still repeats the chain (#157), and a skill pressed during
// it takes its turn before the next repeat: the sword lights chain into the skills
// from the same frame as the next light (#1056), so it starts there, and light_3
// never comes.
TEST(Sequence, HoldToRepeatStillRunsAndASkillTakesItsTurn) {
	World w = make_sequence_world();
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, 8, 0, -1);
	const int chain = opens(w, "light_1", "light_2"); // 18 (#2039)
	ASSERT_EQ(chain, 18);
	press(w, P, CMD_LIGHT);
	press(w, P, CMD_LIGHT_HOLD); // tick 1: light_1, held
	auto ev = steps(w, chain);   // ticks 1..18: light_2 on light_1's f18
	EXPECT_EQ(starts(ev, w), (std::vector<std::string>{"light_1", "light_2"}));
	press(w, P, CMD_SKILL_Q); // light_2 f2
	const int skill = opens(w, "light_2", "gap_closer"); // 18, light_3's frame too
	ASSERT_EQ(skill, opens(w, "light_2", "light_3"));
	ev = steps(w, skill - 2); // through light_2's f(skill - 1)
	EXPECT_EQ(count(ev, EV_MOVE_START), 0) << "no repeat while the skill waits";
	ev = step1(w); // light_2's skill window: the skill's turn, before the held light_3
	const Event *e = started(ev, w, "gap_closer");
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->tick, static_cast<uint64_t>(chain + skill - 1));
	EXPECT_EQ(count(ev, EV_MOVE_START), 1) << "light_3 never comes";
}

// #1598: Spells (SPELL_1..3) and bound loadout skills queue and fire cleanly in between any of the 3 SwS left clicks,
// and a subsequent left click resumes right after the spell finishes its cast window.
TEST(Sequence, SpellsQueueInBetweenAnyLeftClickAndResumeAttacking) {
	const char *chain[] = {"light_1", "light_2", "light_3"};
	for (int stage = 0; stage < 3; ++stage) {
		SCOPED_TRACE(chain[stage]);
		// The spells left the sword player (#2062): ember bolt bound back on SPELL_1, a loadout skill of a kind.
		World w = make_custom_world({}, sequence_on(bind("SPELL_1", "ember_bolt")), {"player", "dummy"});
		place(w, P, 0, 0, 0, -1);
		place(w, D, 0, 8, 0, -1);
		press(w, P, CMD_LIGHT);
		step1(w);
		for (int k = 0; k < stage; ++k) {
			const int nxt = opens(w, chain[k], chain[k + 1]);
			ASSERT_GT(nxt, 1);
			steps(w, nxt - 2);
			press(w, P, CMD_LIGHT);
			step1(w);
		}
		ASSERT_EQ(actor(w, P).move, move_id(w, chain[stage]));
		// Queue a spell (SPELL_1 = ember_bolt) mid-swing, followed by LIGHT to resume attacking after the spell!
		press(w, P, CMD_SPELL_1);
		step1(w);
		press(w, P, CMD_LIGHT);
		auto ev = steps(w, 80);
		EXPECT_EQ(starts(ev, w), (std::vector<std::string>{"ember_bolt", "light_1"}));
	}
}

// Determinism: the same presses give the same checksum in two worlds and across a snapshot hand-off.
TEST(Sequence, TheSamePressesGiveTheSameChecksum) {
	const std::vector<std::string> kinds = {"player", "dummy"};
	const int cmds[] = {CMD_LIGHT, CMD_SKILL_Q, CMD_SKILL_E, CMD_DODGE_LEFT, CMD_SKILL_SQ, CMD_SKILL_R,
			CMD_SKILL_SE, CMD_LIGHT, CMD_GUARD, CMD_GUARD_RELEASE, CMD_SKILL_RELEASE, CMD_JUMP};
	auto feed = [&](World &w, uint64_t t) {
		// A press every 7 ticks, a second one 3 ticks later: several wait at once.
		const uint64_t k = t / 7;
		if (t % 7 == 0) {
			w.push_command(P, t, cmds[(k * 5 + 1) % 12]);
		} else if (t % 7 == 3) {
			w.push_command(P, t, cmds[(k * 7 + 4) % 12]);
		}
	};
	World a = make_sequence_world(kinds);
	World b = make_sequence_world(kinds);
	State mid;
	int moves = 0;
	for (uint64_t t = 1; t <= 3000; ++t) {
		feed(a, t);
		feed(b, t);
		a.step();
		b.step();
		for (const Event &e : a.drain_events()) {
			moves += e.type == EV_MOVE_START && e.actor == P;
		}
		b.drain_events();
		if (t == 1500) {
			mid = a.snapshot();
		}
	}
	EXPECT_EQ(a.checksum(), b.checksum());
	EXPECT_GT(moves, 60) << "the presses should actually start moves";
	World c = make_sequence_world({});
	c.restore(mid);
	for (uint64_t t = 1501; t <= 3000; ++t) {
		feed(c, t);
		c.step();
	}
	EXPECT_EQ(c.checksum(), a.checksum());
}
