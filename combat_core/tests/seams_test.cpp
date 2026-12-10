// Torn seams (#604, seams.cpp): a tear's refusals, its channel and what ends it, the seam's open and shut, and
// per-player extraction through an open seam, plus raid_seam.json's run. The numbers come from poses/raid.json
// (with the level's preset): the tests read them from the raid's data and check the accepted defaults once.
#include "script_checks.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

constexpr int P2 = 1; // a second player, P's squadmate unless a test says otherwise
constexpr int G = 2;  // a brainless grunt, where a test spawns one

// A raid level with seam 0 at the origin and the others far off; no player_start, so tests place everyone.
json seam_level(const std::string &preset) {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"raid",
					{{"preset", preset},
							{"seams", json::array({json{{"x", 0}, {"z", 0}}, json{{"x", 30}, {"z", 0}}, json{{"x", -30}, {"z", 0}}})}}},
	};
}

// The authored data (tempo 1) with grunts brainless, the raid level, then the kinds in order, each with its team
// (-1 the kind's default). The setup's events are drained.
World seam_world(const std::vector<std::pair<std::string, int>> &kinds, const std::string &preset = "test",
		const std::string &tuning = "") {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	json actors = authored_actors();
	actors["kinds"]["grunt"].erase("brain");
	EXPECT_TRUE(w.load_actors(actors.dump(), err)) << err;
	EXPECT_TRUE(w.load_arena(seam_level(preset).dump(), err)) << err;
	if (!tuning.empty()) {
		EXPECT_TRUE(w.load_raid_overrides(tuning, err)) << err;
	}
	EXPECT_TRUE(w.ensure_linked(err)) << err;
	for (const auto &[kind, team] : kinds) {
		EXPECT_GE(w.spawn(kind, team), 0) << w.last_error();
	}
	w.drain_events();
	return w;
}

const SeamDef &seam_def(const World &w) {
	return w.raid_data().rules.seam;
}

// A tear of `seam` by `a`, stamped with the next tick.
void tear(World &w, int a, int seam = 0) {
	RaidAction r;
	r.op = RAID_TEAR;
	r.seam = seam;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, a, r));
}

// Steps until the tick reaches `tick` (inclusive), collecting the events.
std::vector<Event> step_to(World &w, uint64_t tick) {
	std::vector<Event> all;
	while (w.tick() < tick) {
		std::vector<Event> e = step1(w);
		all.insert(all.end(), e.begin(), e.end());
	}
	return all;
}

// The refusal of a tear in ev for actor a, or -1 when there is none.
int refusal(const std::vector<Event> &ev, int a) {
	for (const Event &e : ev) {
		if (e.type == EV_ITEM_REFUSED && e.actor == a) {
			EXPECT_EQ(e.value, RAID_TEAR);
			EXPECT_EQ(e.value2, -1) << "a tear moves no item";
			return e.detail;
		}
	}
	return -1;
}

// Actor a tears seam 0 on the next tick; returns that tick, its channel started.
uint64_t start_channel(World &w, int a) {
	tear(w, a);
	const std::vector<Event> ev = step1(w);
	EXPECT_EQ(count(ev, EV_SEAM_CHANNEL, a), 1);
	return w.tick();
}

} // namespace

// The accepted defaults (#600, decisions.md): the rule reads them from raid.json, none is in code.
TEST(Seams, TheNumbersComeFromRaidJson) {
	const World w = seam_world({{"player", -1}}, "normal");
	const SeamDef &d = seam_def(w);
	EXPECT_EQ(d.channel_ticks, 300);
	EXPECT_EQ(d.charge_ticks, 3600);
	EXPECT_EQ(d.open_ticks, 3600);
	EXPECT_EQ(d.shut_ticks, 7200);
	EXPECT_EQ(d.first_tear_tick, 10800);
	EXPECT_FLOAT_EQ(d.reach_m, 2.5f);
	EXPECT_FLOAT_EQ(d.extract_radius_m, 3.0f);
	EXPECT_FLOAT_EQ(d.sound_m, 180.0f);
	EXPECT_EQ(seam_def(seam_world({{"player", -1}}, "test")).first_tear_tick, 0) << "the test preset";
	EXPECT_EQ(seam_def(seam_world({{"player", -1}}, "test")).charge_ticks, 0) << "legacy replay preset";
}

// Done when: a tear before first_tear_tick refuses early, and from it the channel starts. An override moves the
// tick (#623), so the test needs no 18000 ticks.
TEST(Seams, ATearBeforeFirstTearTickRefusesEarly) {
	World w = seam_world({{"player", -1}}, "normal", R"({"raid": {"seam": {"first_tear_tick": 100}}})");
	ASSERT_EQ(seam_def(w).first_tear_tick, 100);
	place(w, P, 0, 1);
	steps(w, 50);
	tear(w, P);
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(refusal(ev, P), REFUSE_EARLY);
	EXPECT_EQ(count(ev, EV_SEAM_CHARGE), 0);
	EXPECT_EQ(w.raid_state().players[0].channel_seam, -1);
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_DORMANT);

	step_to(w, 98);
	tear(w, P); // tick 99
	EXPECT_EQ(refusal(step1(w), P), REFUSE_EARLY);
	tear(w, P); // tick 100: the first tearable tick (2-stage triggers charging)
	ev = step1(w);
	EXPECT_EQ(refusal(ev, P), -1);
	ASSERT_EQ(count(ev, EV_SEAM_CHARGE, P), 1);
	EXPECT_EQ(first(ev, EV_SEAM_CHARGE, P)->value, 0);
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_CHARGING);
	EXPECT_EQ(w.raid_state().seams[0].ticks_left, seam_def(w).charge_ticks);
}

// The other refusals: out of reach, KO'd, not a player, the actor already tearing one.
TEST(Seams, OtherRefusals) {
	World w = seam_world({{"player", -1}, {"player", -1}, {"grunt", -1}});
	place(w, P, 0, seam_def(w).reach_m + 0.2f);
	place(w, P2, 0, -1);
	place(w, G, 5, 5);
	tear(w, P);
	tear(w, G);
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(refusal(ev, P), REFUSE_REACH);
	EXPECT_EQ(refusal(ev, G), REFUSE_OVER) << "a monster is no player in the raid";

	place(w, P, 0, seam_def(w).reach_m - 0.1f);
	tear(w, P);
	ev = step1(w);
	EXPECT_EQ(refusal(ev, P), -1) << "within reach, edges aside";
	EXPECT_EQ(count(ev, EV_SEAM_CHANNEL, P), 1);
	tear(w, P);
	EXPECT_EQ(refusal(step1(w), P), REFUSE_BUSY) << "it is tearing one already";

	State s = w.snapshot();
	s.actors[P2].ko = 1;
	s.actors[P2].hp = 0;
	w.restore(s);
	tear(w, P2);
	EXPECT_EQ(refusal(step1(w), P2), REFUSE_DEAD);
}

// Done when: a channel of channel_ticks (300) opens the seam on its last tick, start + 299. The tearer stands
// outside the extract radius, so it stays.
TEST(Seams, AChannelOpensTheSeamOnItsLastTick) {
	World w = seam_world({{"player", -1}});
	const SeamDef &d = seam_def(w);
	ASSERT_EQ(d.channel_ticks, 300);
	place(w, P, 2.0f, 0);
	const uint64_t t0 = start_channel(w, P);
	std::vector<Event> ev = step_to(w, t0 + d.channel_ticks - 2);
	EXPECT_EQ(count(ev, EV_SEAM_CHANNEL_END), 0);
	EXPECT_EQ(w.raid_state().players[0].channel_ticks, d.channel_ticks - 1);
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_DORMANT);

	ev = step1(w);
	ASSERT_EQ(w.tick(), t0 + 299);
	ASSERT_EQ(count(ev, EV_SEAM_CHANNEL_END, P), 1);
	EXPECT_EQ(first(ev, EV_SEAM_CHANNEL_END, P)->detail, CHANNEL_DONE);
	ASSERT_EQ(count(ev, EV_SEAM_OPEN, P), 1);
	const Event &open = *first(ev, EV_SEAM_OPEN, P);
	EXPECT_EQ(open.value, 0);
	EXPECT_FLOAT_EQ(open.x, 0.0f);
	EXPECT_FLOAT_EQ(open.z, 0.0f);
	const SeamState &seam = w.raid_state().seams[0];
	EXPECT_EQ(seam.phase, SEAM_OPEN);
	EXPECT_EQ(seam.ticks_left, d.open_ticks);
	EXPECT_EQ(seam.opened_by, 0);
	EXPECT_EQ(w.raid_state().players[0].channel_seam, -1);
	EXPECT_EQ(count(ev, EV_EXTRACT), 0) << "2 m out is outside the 1.5 m extract radius";
	EXPECT_TRUE(w.valid_actor(P));
}

// Done when: a grunt's hit on the channel's tick 150 ends it `hit` and the seam stays dormant. The grunt's slash
// starts no reaction and still interrupts; afterwards anyone may start again.
TEST(Seams, AGruntsHitEndsTheChannel) {
	World w = seam_world({{"player", -1}, {"player", -1}, {"grunt", -1}});
	place(w, P, 0, 2.0f);
	place(w, P2, 20, 20);
	place(w, G, 0, 3.2f, 0, -1); // facing the player, 1.2 m off: inside the slash's arc
	const uint64_t t0 = start_channel(w, P);
	const MoveDef &slash = move_def(w, "grunt_slash");
	ASSERT_FALSE(slash.hitboxes.empty());
	const int hit_frame = slash.hitboxes[0].frames.first;
	const uint64_t hit_tick = t0 + 149; // the channel's tick 150
	step_to(w, hit_tick - hit_frame);
	press(w, G, CMD_LIGHT); // frame 1 on the next tick, the hit on its frame hit_frame
	const std::vector<Event> ev = step_to(w, hit_tick + 5);
	ASSERT_EQ(count(ev, EV_HIT, G), 1);
	const Event &hit = *first(ev, EV_HIT, G);
	EXPECT_EQ(hit.other, P);
	EXPECT_EQ(hit.reaction, -1) << "the slash starts no reaction";
	EXPECT_EQ(hit.tick, hit_tick);
	ASSERT_EQ(count(ev, EV_SEAM_CHANNEL_END, P), 1);
	const Event &end = *first(ev, EV_SEAM_CHANNEL_END, P);
	EXPECT_EQ(end.detail, CHANNEL_HIT);
	EXPECT_EQ(end.tick, hit_tick);
	EXPECT_EQ(end.value, 0);
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_DORMANT);
	EXPECT_EQ(w.raid_state().players[0].channel_seam, -1);
	EXPECT_EQ(count(ev, EV_SEAM_OPEN), 0);

	tear(w, P);
	EXPECT_EQ(count(step1(w), EV_SEAM_CHANNEL, P), 1) << "ending early costs nothing";
}

// Done when: a movement input ends it `moved`; likewise any command, leaving the reach, and a KO.
TEST(Seams, WhatElseEndsTheChannel) {
	struct Case {
		const char *name;
		int end;
		std::function<void(World &)> act;
	};
	const Case cases[] = {
			{"moved", CHANNEL_MOVED, [](World &w) { hold(w, P, 1, 0); }},
			{"command", CHANNEL_COMMAND, [](World &w) { press(w, P, CMD_LIGHT); }},
			{"reach", CHANNEL_REACH, [](World &w) { place(w, P, 0, seam_def(w).reach_m + 0.5f); }},
			{"ko",
					CHANNEL_KO,
					[](World &w) {
						State s = w.snapshot();
						s.actors[P].ko = 1;
						s.actors[P].hp = 0;
						w.restore(s);
					}},
	};
	for (const Case &c : cases) {
		SCOPED_TRACE(c.name);
		World w = seam_world({{"player", -1}});
		place(w, P, 0, 2.0f);
		const uint64_t t0 = start_channel(w, P);
		steps(w, 9);
		c.act(w);
		const std::vector<Event> ev = step1(w);
		ASSERT_EQ(count(ev, EV_SEAM_CHANNEL_END, P), 1);
		EXPECT_EQ(first(ev, EV_SEAM_CHANNEL_END, P)->detail, c.end);
		EXPECT_EQ(w.tick(), t0 + 10);
		EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_DORMANT);
		EXPECT_EQ(w.raid_state().players[0].channel_seam, -1);
		EXPECT_EQ(w.raid_state().players[0].channel_ticks, 0);
	}
}

// Done when: a second player's tear on a channelled seam refuses busy; so does a tear on an open seam.
TEST(Seams, ASecondTearOnAChannelledSeamRefusesBusy) {
	World w = seam_world({{"player", 1}, {"player", 2}});
	place(w, P, 0, 2.0f);
	place(w, P2, 0, -2.0f);
	start_channel(w, P);
	steps(w, 5);
	tear(w, P2);
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(refusal(ev, P2), REFUSE_BUSY);
	EXPECT_EQ(w.raid_state().players[1].channel_seam, -1);
	EXPECT_EQ(w.raid_state().players[0].channel_seam, 0) << "the first channel runs on";

	ev = steps(w, seam_def(w).channel_ticks);
	ASSERT_EQ(count(ev, EV_SEAM_OPEN, P), 1);
	tear(w, P2);
	EXPECT_EQ(refusal(step1(w), P2), REFUSE_BUSY) << "an open seam needs no tear";
}

// Done when: the seam shuts open_ticks (1200) after opening and refuses tears for shut_ticks (7200); then it is
// ready on the tick after, and a tear on that tick starts a channel.
TEST(Seams, TheSeamShutsAndHeals) {
	World w = seam_world({{"player", -1}});
	const SeamDef &d = seam_def(w);
	ASSERT_EQ(d.open_ticks, 1200);
	ASSERT_EQ(d.shut_ticks, 7200);
	place(w, P, 2.0f, 0);
	const uint64_t t0 = start_channel(w, P);
	const uint64_t opened = t0 + d.channel_ticks - 1;
	std::vector<Event> ev = step_to(w, opened + d.open_ticks - 1);
	ASSERT_EQ(count(ev, EV_SEAM_OPEN), 1);
	EXPECT_EQ(first(ev, EV_SEAM_OPEN)->tick, opened);
	EXPECT_EQ(count(ev, EV_SEAM_SHUT), 0);
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_OPEN);
	EXPECT_EQ(w.raid_state().seams[0].ticks_left, 1);

	ev = step1(w);
	const uint64_t shut = opened + 1200;
	ASSERT_EQ(w.tick(), shut);
	ASSERT_EQ(count(ev, EV_SEAM_SHUT), 1);
	EXPECT_EQ(first(ev, EV_SEAM_SHUT)->value, 0);
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_SHUT);
	EXPECT_EQ(w.raid_state().seams[0].ticks_left, d.shut_ticks);

	tear(w, P); // the tick after it shut
	EXPECT_EQ(refusal(step1(w), P), REFUSE_SHUT);
	step_to(w, shut + 7200 - 2);
	tear(w, P); // the last shut tick
	ev = step1(w);
	EXPECT_EQ(refusal(ev, P), REFUSE_SHUT);
	EXPECT_EQ(count(ev, EV_SEAM_READY), 0);

	tear(w, P);
	ev = step1(w);
	ASSERT_EQ(w.tick(), shut + 7200);
	ASSERT_EQ(count(ev, EV_SEAM_READY), 1);
	EXPECT_EQ(first(ev, EV_SEAM_READY)->value, 0);
	EXPECT_EQ(refusal(ev, P), -1);
	EXPECT_EQ(count(ev, EV_SEAM_CHANNEL, P), 1) << "dormant again, and tearable on the same tick";
	EXPECT_EQ(w.raid_state().seams[0].opened_by, -1);
}

// Done when: two players inside the open seam both extract on its opening tick, lower slot first; each actor
// despawns (no body) and its slot is free; the raid runs on for a player elsewhere, of another squad.
TEST(Seams, TwoPlayersInsideBothExtractLowerSlotFirst) {
	World w = seam_world({{"player", 1}, {"player", 1}, {"player", 2}});
	constexpr int P3 = 2;
	place(w, P, -0.6f, 0);
	place(w, P2, 0.6f, 0);
	place(w, P3, 0, 10);
	const uint64_t t0 = start_channel(w, P2); // the higher slot tears: the order is by slot, not by tearer
	const uint64_t opened = t0 + seam_def(w).channel_ticks - 1;
	std::vector<Event> ev = step_to(w, opened);
	ASSERT_EQ(count(ev, EV_EXTRACT), 2);
	std::vector<Event> extracts = of_type(ev, EV_EXTRACT);
	EXPECT_EQ(extracts[0].actor, P);
	EXPECT_EQ(extracts[1].actor, P2);
	for (const Event &e : extracts) {
		EXPECT_EQ(e.tick, opened);
		EXPECT_EQ(e.value, 0);
	}
	// Order on the tick: open, then each extract followed by its despawn.
	std::vector<int> order;
	for (const Event &e : ev) {
		if (e.tick == opened && (e.type == EV_SEAM_OPEN || e.type == EV_EXTRACT || e.type == EV_DESPAWN)) {
			order.push_back(e.type * 100 + e.actor);
		}
	}
	EXPECT_EQ(order, (std::vector<int>{EV_SEAM_OPEN * 100 + P2, EV_EXTRACT * 100 + P, EV_DESPAWN * 100 + P, EV_EXTRACT * 100 + P2, EV_DESPAWN * 100 + P2}));
	EXPECT_EQ(count(ev, EV_BODY), 0) << "no body: they left";
	for (int slot : {0, 1}) {
		EXPECT_EQ(w.raid_state().players[slot].outcome, RAID_EXTRACTED);
		EXPECT_EQ(w.raid_state().players[slot].outcome_tick, static_cast<int32_t>(opened));
	}
	EXPECT_FALSE(w.valid_actor(P));
	EXPECT_FALSE(w.valid_actor(P2));
	EXPECT_EQ(w.raid_state().players[2].outcome, RAID_RUNNING);
	EXPECT_EQ(w.raid_state().raid_over, 0);

	// The raid runs on: actor slot 0 is free, while completed participant records remain reserved (#655).
	ev = steps(w, 60);
	EXPECT_EQ(count(ev, EV_EXTRACT), 0);
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_OPEN);
	EXPECT_TRUE(w.valid_actor(P3));
	const int again = w.spawn("player");
	EXPECT_EQ(again, P);
	EXPECT_EQ(actor(w, again).player_slot, 3);
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_EXTRACTED);
	EXPECT_EQ(w.raid_state().players[1].outcome, RAID_EXTRACTED);
	EXPECT_EQ(w.raid_state().players[3].outcome, RAID_RUNNING);
}

// An extracted player's later tear refuses over; a level without a raid block ignores tears and moves nothing.
TEST(Seams, OutOfTheRaidAndWithoutARaid) {
	World w = seam_world({{"player", -1}, {"player", 2}});
	place(w, P, 0, 0.5f);
	place(w, P2, 2.0f, 0);
	const uint64_t t0 = start_channel(w, P2);
	step_to(w, t0 + seam_def(w).channel_ticks - 1);
	ASSERT_EQ(w.raid_state().players[0].outcome, RAID_EXTRACTED);
	tear(w, P);
	EXPECT_EQ(refusal(step1(w), P), REFUSE_OVER);

	World plain = make_world({"player", "player"});
	World torn = make_world({"player", "player"});
	place(plain, P, 0, 0);
	place(torn, P, 0, 0);
	tear(torn, P);
	const std::vector<Event> ev = steps(torn, 400);
	steps(plain, 400);
	EXPECT_EQ(count(ev, EV_SEAM_CHANNEL) + count(ev, EV_ITEM_REFUSED), 0);
	EXPECT_EQ(torn.checksum(), plain.checksum());
	EXPECT_EQ(torn.raid_checksum(), plain.raid_checksum());
}

// Done when: raid_seam.json on its level, as combat_replay runs it. Actor 0 tears seam 0 at the spawn with actor 1
// beside it; both extract on the opening tick. Actor 2 (squad 2) walks back in and extracts on open + 1100; actor 3
// (squad 3) comes back after the seam shut and its tear refuses shut. The script's notes list these ticks.
SCRIPT_CHECK(Seams, RaidSeamScript, "raid_seam.json") {
	const World &w = r.w;
	ASSERT_TRUE(w.raid_data().level.has_raid);
	r.run_to_end();
	const std::vector<Event> &ev = r.ev;
	const SeamDef &d = seam_def(w);
	ASSERT_EQ(count(ev, EV_SEAM_CHANNEL), 1);
	const Event &channel = *first(ev, EV_SEAM_CHANNEL);
	EXPECT_EQ(channel.actor, 0);
	EXPECT_EQ(channel.tick, 130u);
	EXPECT_EQ(refusal(ev, 1), REFUSE_BUSY) << "actor 1's tear while actor 0 tears";
	ASSERT_EQ(count(ev, EV_SEAM_OPEN), 1);
	const uint64_t opened = first(ev, EV_SEAM_OPEN)->tick;
	EXPECT_EQ(opened, channel.tick + d.channel_ticks - 1);
	const std::vector<Event> extracts = of_type(ev, EV_EXTRACT);
	ASSERT_EQ(extracts.size(), 3u);
	EXPECT_EQ(extracts[0].actor, 0);
	EXPECT_EQ(extracts[1].actor, 1);
	EXPECT_EQ(extracts[0].tick, opened);
	EXPECT_EQ(extracts[1].tick, opened);
	EXPECT_EQ(extracts[2].actor, 2);
	EXPECT_EQ(extracts[2].tick, opened + 1100);
	ASSERT_EQ(count(ev, EV_SEAM_SHUT), 1);
	EXPECT_EQ(first(ev, EV_SEAM_SHUT)->tick, opened + d.open_ticks);
	EXPECT_EQ(refusal(ev, 3), REFUSE_SHUT);
	EXPECT_EQ(first(ev, EV_ITEM_REFUSED, 3)->tick, 1800u);
	EXPECT_TRUE(w.valid_actor(3));
	EXPECT_EQ(w.raid_state().players[3].outcome, RAID_RUNNING);
}

// ---------------------------------------------------------------------------
// What ends a channel is raid.json's channel_interrupts (#660)

// Done when: key releases, a hold and the walk flip mid-channel leave it running; the seam opens on the tear's tick +
// channel_ticks - 1 and the player extracts.
SCRIPT_CHECK(Seams, ReleaseScript, "raid_seam_release.json") {
	r.run_to_end();
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	ASSERT_EQ(count(ev, EV_SEAM_CHANNEL, 0), 1);
	EXPECT_EQ(first(ev, EV_SEAM_CHANNEL, 0)->tick, 130u);
	ASSERT_EQ(count(ev, EV_SEAM_CHANNEL_END, 0), 1);
	const Event &end = *first(ev, EV_SEAM_CHANNEL_END, 0);
	EXPECT_EQ(end.detail, CHANNEL_DONE);
	EXPECT_EQ(end.tick, 130u + seam_def(w).channel_ticks - 1);
	ASSERT_EQ(count(ev, EV_SEAM_OPEN), 1);
	EXPECT_EQ(first(ev, EV_SEAM_OPEN)->tick, end.tick);
	ASSERT_EQ(count(ev, EV_EXTRACT, 0), 1);
	EXPECT_EQ(first(ev, EV_EXTRACT, 0)->tick, end.tick);
}

// Done when: a dodge 100 ticks into the channel ends it `command` on that tick; the seam stays dormant.
SCRIPT_CHECK(Seams, DodgeScript, "raid_seam_dodge.json") {
	r.run_to_end();
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	ASSERT_EQ(count(ev, EV_SEAM_CHANNEL, 0), 1);
	ASSERT_EQ(count(ev, EV_SEAM_CHANNEL_END, 0), 1);
	const Event &end = *first(ev, EV_SEAM_CHANNEL_END, 0);
	EXPECT_EQ(end.detail, CHANNEL_COMMAND);
	EXPECT_EQ(end.tick, 230u);
	EXPECT_EQ(count(ev, EV_SEAM_OPEN), 0);
	EXPECT_EQ(count(ev, EV_EXTRACT), 0);
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_DORMANT);
}

// The list's data: the authored mask, and the loader refuses an unknown name, a duplicate, a missing key and a bad
// preset list; a preset's list is the one in effect on a level that picks it.
TEST(Seams, ChannelInterruptsData) {
	const World authored = seam_world({{"player", -1}});
	const uint32_t mask = authored.raid_data().rules.channel_interrupts;
	for (const int c : {CMD_LIGHT, CMD_GUARD, CMD_DODGE_BACK, CMD_JUMP, CMD_TONIC, CMD_SPELL_1, CMD_ROLL_FORWARD,
				 CMD_LEAVE}) {
		EXPECT_NE(mask & (1u << c), 0u) << command_name(c);
	}
	for (const int c : {CMD_LIGHT_HOLD, CMD_LIGHT_RELEASE, CMD_GUARD_RELEASE, CMD_SKILL_RELEASE, CMD_SPRINT_HOLD,
				 CMD_SPRINT_RELEASE, CMD_WALK_TOGGLE}) {
		EXPECT_EQ(mask & (1u << c), 0u) << command_name(c);
	}

	const json raid = json::parse(read_text(poses_path("raid.json")));
	const auto refused = [](const json &text, const std::string &want) {
		World w;
		std::string err;
		EXPECT_FALSE(w.load_raid(text.dump(), err)) << want;
		EXPECT_NE(err.find(want), std::string::npos) << err;
	};
	json unknown = raid;
	unknown["channel_interrupts"].push_back("PARRY");
	refused(unknown, "raid.channel_interrupts: unknown command \"PARRY\"");
	json twice = raid;
	twice["channel_interrupts"].push_back("LIGHT");
	refused(twice, "raid.channel_interrupts: \"LIGHT\" is listed twice");
	json missing = raid;
	missing.erase("channel_interrupts");
	refused(missing, "raid: missing \"channel_interrupts\"");
	json in_preset = raid; // a preset the level does not pick is checked too
	in_preset["presets"]["normal"]["channel_interrupts"] = json::array({"BLOCK"});
	refused(in_preset, "raid.presets.normal.channel_interrupts: unknown command \"BLOCK\"");

	json preset_list = raid;
	preset_list["presets"]["test"]["channel_interrupts"] = json::array({"JUMP"});
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.load_raid(preset_list.dump(), err)) << err;
	ASSERT_TRUE(w.load_arena(seam_level("test").dump(), err)) << err;
	EXPECT_EQ(w.raid_data().rules.channel_interrupts, 1u << CMD_JUMP);
}

TEST(Seams, TwoStageTriggerChargeStabilizeAndGroupExtract) {
	World w = seam_world({{"player", 1}, {"player", 1}, {"player", 2}}, "quick_raid",
			R"({"raid": {"seam": {"charge_ticks": 60, "open_ticks": 120, "channel_ticks": 20, "shut_ticks": 50}}})");
	constexpr int P3 = 2;
	const SeamDef &d = seam_def(w);
	ASSERT_EQ(d.charge_ticks, 60);
	ASSERT_FLOAT_EQ(d.extract_radius_m, 3.0f);
	place(w, P, 0, 1.0f);
	place(w, P2, -2.5f, 0); // inside 3.0m circle
	place(w, P3, 3.5f, 0);  // outside 3.0m circle

	// Stage 1: Triggering dormant portal immediately starts charging (emits EV_SEAM_CHARGE) and frees player to move.
	tear(w, P);
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(refusal(ev, P), -1);
	EXPECT_EQ(count(ev, EV_SEAM_CHARGE, P), 1);
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_CHARGING);
	EXPECT_EQ(w.raid_state().seams[0].ticks_left, d.charge_ticks);
	EXPECT_EQ(w.raid_state().players[0].channel_seam, -1);

	// Second tear while charging refuses busy.
	tear(w, P2);
	EXPECT_EQ(refusal(step1(w), P2), REFUSE_BUSY);

	// Moving away while charging does NOT cancel charge; after 60 ticks total portal stabilizes to SEAM_OPEN.
	hold(w, P, 1, 0);
	ev = step_to(w, 61);
	EXPECT_EQ(count(ev, EV_SEAM_OPEN), 1);
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_OPEN);
	EXPECT_EQ(count(ev, EV_EXTRACT), 0) << "standing in circle must wait for the 5s touch channel";

	// Down P2 inside circle; P returns and starts 5s extraction channel.
	hold(w, P, 0, 0);
	place(w, P, 0, 1.5f);
	{
		State s = w.snapshot();
		w.restore(s);
	}
	tear(w, P);
	ev = step1(w);
	EXPECT_EQ(count(ev, EV_SEAM_CHANNEL, P), 1);

	ev = step_to(w, w.tick() + d.channel_ticks - 1);
	EXPECT_EQ(count(ev, EV_EXTRACT), 2) << "P and P2 inside 3.0m circle extract together";
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_EXTRACTED);
	EXPECT_EQ(w.raid_state().players[1].outcome, RAID_EXTRACTED);
	EXPECT_EQ(w.raid_state().players[2].outcome, RAID_RUNNING) << "P3 at 3.5m is outside circle";
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_SHUT);
}

TEST(Seams, TwoStageFinalChannelInterruptLeavesPortalStabilized) {
	World w = seam_world({{"player", 1}, {"player", 2}}, "quick_raid",
			R"({"raid": {"seam": {"charge_ticks": 10, "open_ticks": 100, "channel_ticks": 20}}})");
	place(w, P, 0, 1.5f);
	place(w, P2, 0, -1.5f);
	tear(w, P);
	step1(w);
	step_to(w, w.tick() + 10);
	ASSERT_EQ(w.raid_state().seams[0].phase, SEAM_OPEN);

	tear(w, P);
	ASSERT_EQ(count(step1(w), EV_SEAM_CHANNEL, P), 1);
	steps(w, 5);
	hold(w, P, 1, 0); // interrupt by moving
	std::vector<Event> ev = step1(w);
	ASSERT_EQ(count(ev, EV_SEAM_CHANNEL_END, P), 1);
	EXPECT_EQ(first(ev, EV_SEAM_CHANNEL_END, P)->detail, CHANNEL_MOVED);
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_OPEN) << "stabilized portal stays open for retry";

	// Enemy P2 can now touch and extract self
	tear(w, P2);
	ASSERT_EQ(count(step1(w), EV_SEAM_CHANNEL, P2), 1);
	ev = step_to(w, w.tick() + 19);
	EXPECT_EQ(w.raid_state().players[1].outcome, RAID_EXTRACTED);
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_SHUT);
}
