// The generic interact channel and the great bell's toll (#1213, interact.cpp): what ends a channel, one channeller a
// place (the lowest id on a contested tick), the downed refusal, the reliquary's pause on a hit, the toll cooldown and
// its place order, raid_interact_toll.json's run, and a failed level load keeping the old objectives (#1209's review).
// The numbers come from poses/raid.json; a test that shortens one says so.
#include "script_checks.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

constexpr int P2 = 1; // a second player
constexpr int P3 = 2; // a third player, where a test spawns one
constexpr int G = 2;  // a brainless grunt, where a test spawns one instead

constexpr int kLever = 0;     // at the origin
constexpr int kReliquary = 1; // at (10, 0)
constexpr int kFarLever = 2;  // at (-3, 0): a player at (-1.5, 0) reaches both levers

// A raid level whose objectives block holds a lever at the origin, the reliquary at (10, 0) and a second lever at
// (-3, 0); the seams stand 30 m off.
json interact_level() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"raid",
					{{"preset", "test"},
							{"seams", json::array({json{{"x", 0}, {"z", -30}}, json{{"x", 30}, {"z", 0}}, json{{"x", -30}, {"z", 0}}})},
							{"chests", json::array({json{{"x", 20}, {"z", 20}, {"table", "chest_common"}}})},
							{"objectives",
									{{"doors", json::array({json{{"points", json::array({json::array({-5, -5}), json::array({-5, 5})})}, {"radius", 0.5}}})},
											{"places",
													json::array({json{{"kind", "lever"}, {"x", 0}, {"z", 0}, {"door", 0}, {"side", 0}},
															json{{"kind", "reliquary"}, {"x", 10}, {"z", 0}, {"chest", 0}},
															json{{"kind", "lever"}, {"x", -3}, {"z", 0}, {"door", 0}, {"side", 1}}})}}}}},
	};
}

// The authored data (tempo 1) with grunts brainless, the level, the tuning, then the kinds in order, the players on
// squad 1 (a downed one stays down while a squadmate stands). The setup's events are drained.
World interact_world(const std::vector<std::string> &kinds, const std::string &tuning = "", bool portcullis = false) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	json actors = authored_actors();
	actors["kinds"]["grunt"].erase("brain");
	EXPECT_TRUE(w.load_actors(actors.dump(), err)) << err;
	json level = interact_level();
	if (portcullis) {
		level["raid"]["objectives"]["doors"][0]["portcullis_height_m"] = 2.8;
		level["raid"]["objectives"]["places"][kLever]["x"] = -7;
	}
	level["raid"]["objectives"]["sigils"] = json::array({json{{"chest", 0}, {"item", "bell_sigil_castle"}}, json{{"chest", 1}, {"item", "bell_sigil_pool"}}});
	level["raid"]["chests"].push_back(level["raid"]["chests"][0]);
	EXPECT_TRUE(w.load_arena(level.dump(), err)) << err;
	if (!tuning.empty()) {
		EXPECT_TRUE(w.load_raid_overrides(tuning, err)) << err;
	}
	EXPECT_TRUE(w.ensure_linked(err)) << err;
	for (const std::string &k : kinds) {
		EXPECT_GE(w.spawn(k, k == "player" ? 1 : -1), 0) << w.last_error();
	}
	w.drain_events();
	return w;
}

const ObjectivesDef &def(const World &w) {
	return w.objectives_data();
}

const ObjectivePlaceState &place_state(const World &w, int n) {
	return w.objectives_state().places[n];
}

// An interact with place n by actor a, stamped with the next tick.
void interact(World &w, int a, int n) {
	RaidAction r;
	r.op = RAID_INTERACT;
	r.index = n;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, a, r));
}

// The refusal of an interact in ev for actor a, or -1 when there is none.
int refusal(const std::vector<Event> &ev, int a) {
	for (const Event &e : ev) {
		if (e.type == EV_ITEM_REFUSED && e.actor == a) {
			EXPECT_EQ(e.value, RAID_INTERACT);
			return e.detail;
		}
	}
	return -1;
}

std::vector<Event> step_to(World &w, uint64_t tick) {
	std::vector<Event> all;
	while (w.tick() < tick) {
		std::vector<Event> e = step1(w);
		all.insert(all.end(), e.begin(), e.end());
	}
	return all;
}

// Actor a starts place n on the next tick; returns that tick.
uint64_t start(World &w, int a, int n) {
	interact(w, a, n);
	const std::vector<Event> ev = step1(w);
	EXPECT_EQ(refusal(ev, a), -1);
	EXPECT_EQ(count(ev, EV_INTERACT, a), 1);
	EXPECT_EQ(place_state(w, n).channeller, a);
	return w.tick();
}

void set_down(World &w, int a) {
	DownState d = w.down_snapshot();
	DownPlayer &v = d.players[actor(w, a).player_slot];
	v.down = 1;
	v.pool = w.raid_data().rules.down.hp * 100; // 100 ticks of bleed: it stays down through the test
	d.ever = 1;
	w.down_restore(d);
}

void set_ko(World &w, int a) {
	State s = w.snapshot();
	s.actors[a].ko = 1;
	s.actors[a].hp = 0;
	w.restore(s);
}

// The tolls in ev, in order, as (kind, place).
std::vector<std::pair<int, int>> tolls(const std::vector<Event> &ev) {
	std::vector<std::pair<int, int>> out;
	for (const Event &e : ev) {
		if (e.type == EV_TOLL) {
			out.emplace_back(e.value, e.value2);
		}
	}
	return out;
}

// Steps until an EV_HIT lands on actor a (at most 60 ticks); returns its tick, 0 for none.
uint64_t step_to_hit(World &w, int a, std::vector<Event> &ev) {
	for (int n = 0; n < 60; ++n) {
		ev = step1(w);
		for (const Event &e : ev) {
			if (e.type == EV_HIT && e.other == a) {
				return w.tick();
			}
		}
	}
	return 0;
}

} // namespace

// Done when: a lever's channel of lever_channel_ticks completes on its start tick + 179 and tolls; a movement input, a
// command on channel_interrupts, leaving the reach, a KO, going down and a hit each end it early, and its progress
// starts over.
TEST(InteractTest, ChannelEnds) {
	{
		World w = interact_world({"player"});
		ASSERT_EQ(def(w).lever_channel_ticks, 180);
		place(w, P, 0, 1);
		const uint64_t t0 = start(w, P, kLever);
		std::vector<Event> ev = step_to(w, t0 + 178);
		EXPECT_EQ(count(ev, EV_INTERACT_END), 0);
		EXPECT_EQ(place_state(w, kLever).progress_ticks, 179) << "the start's tick is the channel's first";
		ev = step1(w);
		ASSERT_EQ(count(ev, EV_INTERACT_END, P), 1);
		const Event &end = *first(ev, EV_INTERACT_END, P);
		EXPECT_EQ(end.tick, t0 + 179);
		EXPECT_EQ(end.value, kLever);
		EXPECT_EQ(end.detail, CHANNEL_DONE);
		ASSERT_EQ(count(ev, EV_TOLL), 1);
		const Event &toll = *first(ev, EV_TOLL);
		EXPECT_EQ(toll.value, TOLL_LEVER);
		EXPECT_EQ(toll.value2, kLever);
		EXPECT_FLOAT_EQ(toll.x, 0.0f);
		EXPECT_FLOAT_EQ(toll.z, 0.0f);
		EXPECT_EQ(place_state(w, kLever).channeller, -1);
		EXPECT_EQ(place_state(w, kLever).progress_ticks, 0);
		EXPECT_EQ(place_state(w, kLever).last_toll_tick, static_cast<int32_t>(t0 + 179));
	}

	struct Case {
		const char *name;
		int end;
		std::function<void(World &)> act;
	};
	const Case cases[] = {
			{"moved", CHANNEL_MOVED, [](World &w) { hold(w, P, 1, 0); }},
			{"command", CHANNEL_COMMAND, [](World &w) { press(w, P, CMD_JUMP); }},
			{"reach", CHANNEL_REACH, [](World &w) { place(w, P, 0, def(w).interact_reach_m + 0.5f); }},
			{"ko", CHANNEL_KO, [](World &w) { set_ko(w, P); }},
			{"down", CHANNEL_KO, [](World &w) { set_down(w, P); }},
	};
	for (const Case &c : cases) {
		SCOPED_TRACE(c.name);
		World w = interact_world({"player"});
		place(w, P, 0, 1);
		const uint64_t t0 = start(w, P, kLever);
		steps(w, 9);
		EXPECT_EQ(place_state(w, kLever).progress_ticks, 10);
		c.act(w);
		const std::vector<Event> ev = step1(w);
		ASSERT_EQ(count(ev, EV_INTERACT_END, P), 1);
		EXPECT_EQ(first(ev, EV_INTERACT_END, P)->detail, c.end);
		EXPECT_EQ(w.tick(), t0 + 10);
		EXPECT_EQ(count(ev, EV_TOLL), 0);
		EXPECT_EQ(place_state(w, kLever).channeller, -1);
		EXPECT_EQ(place_state(w, kLever).progress_ticks, 0) << "a lever starts over";
	}

	// A grunt's slash ends a lever's channel on the hit's tick; afterwards it may start again.
	World w = interact_world({"player", "grunt"});
	place(w, P, 0, 1);
	place(w, 1, 0, 2.2f, 0, -1); // the grunt, facing the player, 1.2 m off: inside the slash's arc
	start(w, P, kLever);
	steps(w, 20);
	press(w, 1, CMD_LIGHT);
	std::vector<Event> ev;
	const uint64_t hit = step_to_hit(w, P, ev);
	ASSERT_NE(hit, 0u) << "the slash never landed";
	ASSERT_EQ(count(ev, EV_INTERACT_END, P), 1);
	EXPECT_EQ(first(ev, EV_INTERACT_END, P)->detail, CHANNEL_HIT);
	EXPECT_EQ(place_state(w, kLever).progress_ticks, 0);
	steps(w, 60);
	start(w, P, kLever);
}

// Done when: three starts on one tick, pushed highest id first, go to the lowest id; the others are refused busy, as
// is a start on a place already channelled or by an actor already channelling. A place past the level's list is
// refused reach.
TEST(InteractTest, SameTickLowestId) {
	World w = interact_world({"player", "player", "player"});
	place(w, P, 0, 1);
	place(w, P2, 1, 0);
	place(w, P3, 0, -1);
	interact(w, P3, kLever);
	interact(w, P2, kLever);
	interact(w, P, kLever);
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(refusal(ev, P), -1);
	ASSERT_EQ(count(ev, EV_INTERACT), 1);
	EXPECT_EQ(first(ev, EV_INTERACT)->actor, P);
	EXPECT_EQ(refusal(ev, P2), REFUSE_BUSY);
	EXPECT_EQ(refusal(ev, P3), REFUSE_BUSY);
	EXPECT_EQ(place_state(w, kLever).channeller, P);

	interact(w, P2, kLever);
	EXPECT_EQ(refusal(step1(w), P2), REFUSE_BUSY) << "the first to start owns it";
	interact(w, P, kLever);
	EXPECT_EQ(refusal(step1(w), P), REFUSE_BUSY) << "it channels it already";
	place(w, P, -1.5f, 0); // within reach of both levers
	interact(w, P, kFarLever);
	ev = step1(w);
	EXPECT_EQ(refusal(ev, P), REFUSE_BUSY) << "one channel at a time";
	EXPECT_EQ(count(ev, EV_INTERACT_END), 0);
	EXPECT_EQ(place_state(w, kLever).channeller, P);
	EXPECT_EQ(place_state(w, kFarLever).channeller, -1);
	interact(w, P2, kFarLever);
	ev = step1(w);
	EXPECT_EQ(refusal(ev, P2), REFUSE_REACH) << "1 m east of the lever is 4 m from the far one";

	interact(w, P2, 3);
	EXPECT_EQ(refusal(step1(w), P2), REFUSE_REACH) << "the level has three places";
}

// Done when: a downed player cannot start a channel (downed), and a KO'd one is refused dead; going down mid-channel
// ends it (also in ChannelEnds).
TEST(InteractTest, DownedRefused) {
	World w = interact_world({"player", "player"});
	place(w, P, 0, 1);
	place(w, P2, 0, -1);
	set_down(w, P);
	ASSERT_TRUE(w.is_down(P));
	interact(w, P, kLever);
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(refusal(ev, P), REFUSE_DOWNED);
	EXPECT_EQ(count(ev, EV_INTERACT), 0);
	EXPECT_EQ(place_state(w, kLever).channeller, -1);

	set_ko(w, P2);
	interact(w, P2, kLever);
	EXPECT_EQ(refusal(step1(w), P2), REFUSE_DEAD);
	EXPECT_EQ(place_state(w, kLever).channeller, -1);
}

// Done when: a hit on the reliquary's channeller pauses it for hit_pause_ticks (the hit's tick included) without ending
// it; a move ends it with its progress kept on the place, and a second player resumes it to completion, which tolls.
// The channel is shortened to 400 ticks and the cooldown to 0 so every toll shows.
TEST(InteractTest, PauseOnHit) {
	World w = interact_world({"player", "player", "grunt"},
			R"({"raid": {"objectives": {"reliquary_channel_ticks": 400, "toll_cooldown_ticks": 0}}})");
	step1(w); // The two carriers start with the ward dead in this generic channel test.
	auto o = w.objectives_snapshot();
	o.ward.dead = 1;
	w.objectives_restore(o);
	auto r = w.raid_snapshot();
	for (int slot = 0; slot < 2; ++slot) {
		r.players[slot].bag[0] = r.chests[slot].items[2];
		r.chests[slot].items[2] = ItemRef{};
	}
	w.raid_restore(r);
	ASSERT_EQ(def(w).hit_pause_ticks, 60);
	place(w, P, 10, 1);
	place(w, P2, 30, 30);
	place(w, G, 10, 2.2f, 0, -1);
	interact(w, P, kReliquary);
	std::vector<Event> ev = step1(w);
	const uint64_t t0 = w.tick();
	ASSERT_EQ(count(ev, EV_INTERACT, P), 1);
	ASSERT_EQ(tolls(ev), (std::vector<std::pair<int, int>>{{TOLL_RELIQUARY, kReliquary}})) << "the start tolls";
	steps(w, 19);
	ASSERT_EQ(place_state(w, kReliquary).progress_ticks, 20);

	press(w, G, CMD_LIGHT);
	int32_t before = place_state(w, kReliquary).progress_ticks;
	uint64_t hit = 0;
	for (int n = 0; n < 60 && hit == 0; ++n) {
		before = place_state(w, kReliquary).progress_ticks;
		ev = step1(w);
		hit = count(ev, EV_HIT, G) > 0 ? w.tick() : 0;
	}
	ASSERT_NE(hit, 0u) << "the slash never landed";
	EXPECT_EQ(count(ev, EV_INTERACT_END), 0) << "a hit does not end the reliquary's channel";
	EXPECT_EQ(place_state(w, kReliquary).progress_ticks, before) << "the hit's tick is paused";
	EXPECT_EQ(place_state(w, kReliquary).pause_ticks, def(w).hit_pause_ticks - 1);
	ev = steps(w, def(w).hit_pause_ticks - 1);
	EXPECT_EQ(count(ev, EV_HIT, G), 0) << "one slash, one hit";
	EXPECT_EQ(place_state(w, kReliquary).progress_ticks, before) << "paused through hit_pause_ticks";
	EXPECT_EQ(place_state(w, kReliquary).pause_ticks, 0);
	step1(w);
	EXPECT_EQ(place_state(w, kReliquary).progress_ticks, before + 1) << "and moving again after it";
	EXPECT_EQ(place_state(w, kReliquary).channeller, P);

	steps(w, 9);
	const int32_t kept = place_state(w, kReliquary).progress_ticks;
	hold(w, P, 1, 0);
	ev = step1(w);
	ASSERT_EQ(count(ev, EV_INTERACT_END, P), 1);
	EXPECT_EQ(first(ev, EV_INTERACT_END, P)->detail, CHANNEL_MOVED);
	EXPECT_EQ(place_state(w, kReliquary).progress_ticks, kept) << "the reliquary keeps its progress (D3)";
	EXPECT_EQ(place_state(w, kReliquary).channeller, -1);
	hold(w, P, 0, 0);

	place(w, P2, 10, -1);
	const uint64_t t1 = start(w, P2, kReliquary);
	EXPECT_EQ(place_state(w, kReliquary).progress_ticks, kept + 1) << "resumed where it stood";
	ev = step_to(w, t1 + (400 - kept - 1) - 1);
	EXPECT_EQ(count(ev, EV_INTERACT_END), 0);
	ev = step1(w);
	ASSERT_EQ(count(ev, EV_INTERACT_END, P2), 1);
	EXPECT_EQ(first(ev, EV_INTERACT_END, P2)->detail, CHANNEL_DONE);
	ASSERT_EQ(tolls(ev), (std::vector<std::pair<int, int>>{{TOLL_UNSEALED, kReliquary}}));
	EXPECT_FLOAT_EQ(first(ev, EV_TOLL)->x, 10.0f);
	EXPECT_EQ(place_state(w, kReliquary).progress_ticks, 0);
	EXPECT_GT(t1, t0);
}

// Done when: a place tolls at most once per toll_cooldown_ticks (a completion inside it still completes, silently),
// and two tolls on one tick go out in place-id order. The lever is shortened to 30 ticks and the cooldown to 100.
TEST(InteractTest, TollCooldown) {
	World w = interact_world({"player", "player"}, R"({"raid": {"objectives": {"lever_channel_ticks": 30, "toll_cooldown_ticks": 100}}})");
	place(w, P, 0, 1);
	place(w, P2, -3, 1);
	uint64_t t0 = start(w, P, kLever);
	std::vector<Event> ev = step_to(w, t0 + 29);
	ASSERT_EQ(tolls(ev), (std::vector<std::pair<int, int>>{{TOLL_LEVER, kLever}}));
	const uint64_t tolled = w.tick();

	t0 = start(w, P, kLever);
	ev = step_to(w, t0 + 29);
	EXPECT_EQ(count(ev, EV_INTERACT_END, P), 1) << "it completes";
	EXPECT_TRUE(tolls(ev).empty()) << "inside the cooldown: no toll";
	EXPECT_EQ(place_state(w, kLever).last_toll_tick, static_cast<int32_t>(tolled));

	// Started so they complete on tolled + 100, the cooldown's first free tick; pushed far lever first.
	step_to(w, tolled + 100 - 30);
	interact(w, P2, kFarLever);
	interact(w, P, kLever);
	ev = step_to(w, tolled + 100);
	ASSERT_EQ(count(ev, EV_INTERACT_END), 2);
	EXPECT_EQ(tolls(ev), (std::vector<std::pair<int, int>>{{TOLL_LEVER, kLever}, {TOLL_LEVER, kFarLever}}))
			<< "both on one tick, in place order";
	EXPECT_EQ(first(ev, EV_TOLL)->tick, tolled + 100);
}

// raid_interact_toll.json's run, as its notes say; its checksums verified.
SCRIPT_CHECK(InteractTest, TollScript, "raid_interact_toll.json") {
	r.run_to_end();
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	EXPECT_EQ(refusal(ev, 1), REFUSE_BUSY);
	std::vector<std::pair<uint64_t, int>> ends;
	for (const Event &e : ev) {
		if (e.type == EV_INTERACT_END) {
			ends.emplace_back(e.tick, e.detail);
		}
	}
	EXPECT_EQ(ends, (std::vector<std::pair<uint64_t, int>>{{189, CHANNEL_DONE}, {479, CHANNEL_DONE}, {1279, CHANNEL_DONE}}));
	std::vector<std::pair<uint64_t, int>> rung;
	for (const Event &e : ev) {
		if (e.type == EV_TOLL) {
			rung.emplace_back(e.tick, e.value);
		}
	}
	EXPECT_EQ(rung, (std::vector<std::pair<uint64_t, int>>{{189, TOLL_LEVER}, {1279, TOLL_LEVER}}));
	EXPECT_EQ(place_state(w, 1).progress_ticks, 0);
	EXPECT_EQ(place_state(w, 1).channeller, -1);
}

TEST(InteractTest, PortcullisBlocksUntilChannelAndClosesSafely) {
	World w = interact_world({"player"}, R"({"raid":{"objectives":{"lever_channel_ticks":3,"door_open_ticks":90}}})", true);
	const auto door = [&]() { return w.objectives_state().doors[0]; };
	Vec3 blocked;
	place(w, P, -7, 0);
	EXPECT_FALSE(w.line_clear(-7, 1, 0, -3, 1, 0, 0, blocked));
	hold(w, P, 1, 0);
	steps(w, 42);
	EXPECT_LT(actor(w, P).pos.x, -5.0f);
	hold(w, P, 0, 0);
	interact(w, P, kLever);
	steps(w, 2);
	EXPECT_EQ(door().phase, DOOR_CLOSED);
	const auto opened = step1(w);
	EXPECT_EQ(door().phase, DOOR_OPEN);
	EXPECT_EQ(door().ticks_left, 90);
	EXPECT_EQ(count(opened, EV_DOOR, P), 1);
	EXPECT_TRUE(w.line_clear(-7, 1, 0, -3, 1, 0, 0, blocked));
	interact(w, P, kLever);
	EXPECT_EQ(refusal(step1(w), P), REFUSE_OPEN);
	hold(w, P, 1, 0);
	steps(w, 28);
	EXPECT_GT(actor(w, P).pos.x, -5.0f);
	hold(w, P, -1, 0);
	steps(w, 32);
	EXPECT_LT(actor(w, P).pos.x, -5.0f);
	hold(w, P, 0, 0);
	place(w, P, -5, 0);
	steps(w, door().ticks_left);
	EXPECT_EQ(door().phase, DOOR_CLOSED);
	EXPECT_LT(actor(w, P).pos.x, -5.49f);
	place(w, P, -3, 0);
	interact(w, P, kFarLever);
	steps(w, 3);
	EXPECT_EQ(door().phase, DOOR_OPEN);
	EXPECT_EQ(door().last_side, 1);
}

// From #1209's review: a level whose objectives block parses but whose arena fails to load keeps the old level's
// objectives, their places and their state.
TEST(InteractTest, FailedLevelLoadKeepsObjectives) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.load_arena(interact_level().dump(), err)) << err;
	ObjectivesState s = w.objectives_snapshot();
	s.places[kLever].progress_ticks = 7;
	w.objectives_restore(s);

	json bad = interact_level();
	bad["raid"]["objectives"]["places"] = json::array({bad["raid"]["objectives"]["places"][0]});
	bad["gravity_mps2"] = -1; // the arena refuses it, after the objectives block parsed
	EXPECT_FALSE(w.load_arena(bad.dump(), err));
	EXPECT_NE(err.find("gravity"), std::string::npos) << err;
	EXPECT_EQ(w.objectives_level().places.size(), 3u);
	EXPECT_EQ(w.objectives_state().on, 1);
	EXPECT_EQ(w.objectives_state().places[kLever].progress_ticks, 7) << "the state is not started over";
}
