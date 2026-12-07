// The one rule set (#587, docs/gdd.md "One rule set for every target"): the control limit
// (poses/reactions.json "control", ControlDef) and the get-up that can't be hit
// (getup_invulnerable). The block is block_test.cpp's.
#include "repo_dir.h"
#include "script_checks.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

const ControlDef &control(const World &w) {
	return w.data().reactions.control;
}

void set_immune(World &w, int a, int ticks) {
	State s = w.snapshot();
	s.actors[a].control_immune = ticks;
	w.restore(s);
}

// reactions.json with an edit, loaded alone: true when it loads.
bool reactions_load(const std::function<void(json &)> &edit, std::string &err) {
	json r = json::parse(read_text(poses_path("reactions.json")));
	edit(r);
	World b;
	return b.load_reactions(r.dump(), err);
}

} // namespace

namespace {

void control_data_loads() {
	World w = make_world();
	EXPECT_EQ(control(w).limit_frames, 180); // 120 until #2212 (the backstop behind diminishing returns)
	EXPECT_EQ(control(w).immune_frames, 60);
	EXPECT_EQ(control(w).drain_per_tick, 2);
	EXPECT_EQ(reaction_def(w, "stagger").control_lost, 40);
	EXPECT_EQ(reaction_def(w, "knockdown").down_frames, 20);
	EXPECT_EQ(reaction_def(w, "knockdown").getup_frames, 24);
	EXPECT_TRUE(reaction_def(w, "knockdown").getup_invulnerable);
	EXPECT_FALSE(reaction_def(w, "launch").getup_invulnerable) << "the sword moveset's launch (#1056): its get-up can be hit";
	EXPECT_FALSE(reaction_def(w, "flinch").getup_invulnerable);
	EXPECT_STREQ(event_name(EV_CONTROL_LIMIT), "control_limit");
	EXPECT_EQ(EV_CONTROL_LIMIT, EV_MANA_BLOCKED + 1) << "appended after the last event";
}

void control_bad_control_data_does_not_load() {
	std::string err;
	EXPECT_TRUE(reactions_load([](json &r) { r.erase("control"); }, err)) << "optional: absent turns it off";
	EXPECT_TRUE(reactions_load([](json &r) { r["control"] = nullptr; }, err)) << err;
	EXPECT_FALSE(reactions_load([](json &r) { r["control"]["limit_frames"] = 0; }, err));
	EXPECT_NE(err.find("limit_frames >= 1"), std::string::npos) << err;
	EXPECT_FALSE(reactions_load([](json &r) { r["control"]["drain_per_tick"] = -1; }, err));
	EXPECT_FALSE(reactions_load([](json &r) { r["control"].erase("immune_frames"); }, err));
	EXPECT_FALSE(reactions_load([](json &r) { r["control"]["typo"] = 1; }, err));
	EXPECT_FALSE(reactions_load([](json &r) { r["reactions"]["flinch"]["getup_invulnerable"] = true; }, err));
	EXPECT_NE(err.find("getup_invulnerable"), std::string::npos) << err;
}

} // namespace

// The control data, and bad control data refused.
TEST(Control, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("Control.DataLoads");
		control_data_loads();
	}
	{
		SCOPED_TRACE("Control.BadControlDataDoesNotLoad");
		control_bad_control_data_does_not_load();
	}
}

// The limit is wall-clock ticks: the tempo stretches reactions, never the limit.
TEST(Control, TheTempoDoesNotScaleTheLimit) {
	World w = make_real_world();
	ASSERT_NE(w.data().tempo_permille, 1000);
	EXPECT_EQ(control(w).limit_frames, 180); // 120 until #2212 (the backstop behind diminishing returns)
	EXPECT_EQ(control(w).immune_frames, 60);
	EXPECT_EQ(control(w).drain_per_tick, 2);
}

// Old data keeps its meaning: without the block nobody ever reaches a limit.
TEST(Control, WithoutTheBlockTheMeterStaysAtZero) {
	World w = make_world();
	json r = json::parse(read_text(poses_path("reactions.json")));
	r.erase("control");
	std::string err;
	w.set_balance(""); // old data: balance.json would put the control numbers back (#2078)
	ASSERT_TRUE(w.load_reactions(r.dump(), err)) << err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;
	std::vector<Event> ev;
	for (int k = 0; k < 6; ++k) {
		force(w, D, "stagger");
		const std::vector<Event> more = steps(w, reaction_def(w, "stagger").control_lost);
		ev.insert(ev.end(), more.begin(), more.end());
	}
	EXPECT_EQ(count(ev, EV_CONTROL_LIMIT), 0);
	EXPECT_EQ(actor(w, D).control_meter, 0);
	EXPECT_EQ(actor(w, D).control_immune, 0);
}

// A test-only jab that cancels into itself: hits every 9 ticks with a heavy flinch, so a target never
// gets control back. The sword chain (#1056) gives control back between its swings by design, so the
// rule is checked with this loop.
static json loop_jab() {
	json m = probe_move("loop_jab", "heavy_flinch", 4);
	m["phases"] = {{"startup", 2}, {"active", 1}, {"recovery", 9}};
	m["hitboxes"][0]["frames"] = {3, 3};
	m["cancel"] = json::array({json{{"frames", {4, 12}}, {"into", {"loop_jab"}}}});
	return m;
}

// (1) A looped chain on the dummy (infinite health): it never gets control back, so it
// reaches the limit exactly limit_frames ticks after the first hit; the next hit reads armor
// and starts no reaction, and so does every hit in the immune window.
TEST(Control, ALoopedChainReachesTheLimitAndTheNextHitIsArmor) {
	World w = make_custom_world({loop_jab()}, bind("LIGHT", "loop_jab"), {"player", "dummy"});
	face_off(w, 1.25f);
	press(w, P, CMD_LIGHT);
	uint64_t first_hit = 0;
	uint64_t limit_tick = 0;
	int ends_before_limit = 0;
	int armor_hits = 0;
	int other_hits_in_window = 0;
	bool next_hit_checked = false;
	for (int t = 0; t < 600 && (limit_tick == 0 || w.tick() + 1 < limit_tick + control(w).immune_frames); ++t) {
		const std::vector<Event> ev = step1(w);
		for (const Event &e : ev) {
			if (e.type == EV_CONTROL_LIMIT && e.actor == D && limit_tick == 0) {
				limit_tick = e.tick;
				EXPECT_EQ(e.value, control(w).immune_frames);
				EXPECT_EQ(actor(w, D).control_meter, 0) << "the meter resets";
			} else if (e.type == EV_REACTION_END && e.actor == D && limit_tick == 0) {
				++ends_before_limit;
			} else if (e.type == EV_HIT && e.actor == P && e.other == D) {
				if (first_hit == 0) {
					first_hit = e.tick;
				}
				if (limit_tick != 0) {
					if (!next_hit_checked) {
						next_hit_checked = true;
						EXPECT_EQ(e.detail, HIT_ARMOR) << "the next hit after the limit";
						EXPECT_NE(actor(w, D).react_frame, 0) << "no new reaction: the one under way plays out";
					}
					(e.detail == HIT_ARMOR ? armor_hits : other_hits_in_window) += 1;
				}
				press(w, P, CMD_LIGHT);
			}
		}
	}
	ASSERT_NE(first_hit, 0u);
	ASSERT_NE(limit_tick, 0u) << "the dummy never reached the limit";
	EXPECT_EQ(ends_before_limit, 0) << "the chain kept the dummy without control";
	EXPECT_EQ(limit_tick, first_hit + static_cast<uint64_t>(control(w).limit_frames));
	const ReactionDef &rd = reaction_def(w, "heavy_flinch");
	EXPECT_LE(limit_tick, first_hit + static_cast<uint64_t>(control(w).limit_frames + rd.hitstop + rd.control_lost))
			<< "within the limit plus one reaction's frames";
	EXPECT_TRUE(next_hit_checked) << "no hit landed in the immune window";
	EXPECT_GT(armor_hits, 0);
	EXPECT_EQ(other_hits_in_window, 0) << "every hit in the immune window reads armor";
}

// (2) The meter rises by 1 a tick without control and drains by drain_per_tick a tick with it; a
// fight with gaps (a stagger, then a pause) never reaches the limit, and without the drain it would.
TEST(Control, TheMeterDrainsWithControlAndAFightWithGapsNeverReachesTheLimit) {
	World w = make_world();
	const int lost = reaction_def(w, "stagger").control_lost;
	force(w, D, "stagger");
	steps(w, lost + 1);
	ASSERT_EQ(actor(w, D).react_phase, RP_NONE);
	const int m0 = actor(w, D).control_meter;
	EXPECT_EQ(m0, lost + 1) << "every tick of the reaction, its last included";
	for (int k = 1; k <= 5; ++k) {
		step1(w);
		EXPECT_EQ(actor(w, D).control_meter, std::max(0, m0 - k * control(w).drain_per_tick)) << "tick " << k;
	}
	steps(w, m0);
	EXPECT_EQ(actor(w, D).control_meter, 0) << "never below 0";

	const int gap = (lost + 1) / control(w).drain_per_tick + 1; // enough to drain one stagger
	int peak = 0;
	std::vector<Event> ev;
	for (int k = 0; k < 10; ++k) {
		force(w, D, "stagger");
		for (int i = 0; i < lost + 1 + gap; ++i) {
			const std::vector<Event> e = step1(w);
			ev.insert(ev.end(), e.begin(), e.end());
			peak = std::max(peak, actor(w, D).control_meter);
		}
	}
	EXPECT_GT(10 * (lost + 1), control(w).limit_frames) << "the fight spends more than the limit without control";
	EXPECT_EQ(count(ev, EV_CONTROL_LIMIT), 0);
	EXPECT_LT(peak, control(w).limit_frames);

	// The same fight without the drain reaches it.
	json r = json::parse(read_text(poses_path("reactions.json")));
	r["control"]["drain_per_tick"] = 0;
	World nd = make_world();
	std::string err;
	ASSERT_TRUE(nd.load_reactions(r.dump(), err)) << err;
	ASSERT_TRUE(nd.ensure_linked(err)) << err;
	std::vector<Event> nev;
	for (int k = 0; k < 10; ++k) {
		force(nd, D, "stagger");
		const std::vector<Event> e = steps(nd, lost + 1 + gap);
		nev.insert(nev.end(), e.begin(), e.end());
	}
	EXPECT_GT(count(nev, EV_CONTROL_LIMIT, D), 0);
}

// Every tick counts the immune window down to 0; hit-stop ticks count for the meter.
TEST(Control, HitStopTicksCountAndImmunityRunsOut) {
	World w = make_world();
	State s = w.snapshot();
	s.actors[D].react_phase = RP_SLIDE;
	s.actors[D].reaction = reaction_id(w, "stagger");
	s.actors[D].react_len = 1000;
	s.actors[D].freeze = 50; // frozen the whole time
	s.actors[D].control_meter = control(w).limit_frames - 10;
	w.restore(s);
	std::vector<Event> ev = steps(w, 10);
	ASSERT_EQ(count(ev, EV_CONTROL_LIMIT, D), 1) << "hit-stop ticks count";
	EXPECT_EQ(first(ev, EV_CONTROL_LIMIT, D)->tick, w.tick());
	EXPECT_EQ(actor(w, D).control_immune, control(w).immune_frames);
	steps(w, control(w).immune_frames - 1);
	EXPECT_EQ(actor(w, D).control_immune, 1);
	step1(w);
	EXPECT_EQ(actor(w, D).control_immune, 0);
}

// The killing hit still starts the death reaction through the immunity.
TEST(Control, TheKillingHitStillStartsTheDeathReaction) {
	World w = grunt_world();
	face_off(w, 1.25f);
	set_hp(w, D, 1);
	set_immune(w, D, 50);
	press(w, P, CMD_LIGHT);
	const MoveDef &md = move_def(w, "light_1");
	const std::vector<Event> ev = steps(w, md.startup + md.active);
	const Event *hit = first(ev, EV_HIT, P);
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(hit->detail, HIT_NORMAL);
	EXPECT_EQ(hit->reaction, kind_of(w, D).death_reaction);
	EXPECT_EQ(count(ev, EV_KO, D), 1);
	EXPECT_EQ(actor(w, D).reaction, kind_of(w, D).death_reaction);
}

// An airborne body in the immune window takes damage, no juggle lift.
TEST(Control, AnImmuneAirborneBodyTakesNoJuggleLift) {
	World w = make_custom_world({probe_move("probe", "flinch", 0)}, bind("SKILL_Q", "probe"), {"player", "dummy"});
	face_off(w, 2.0f);
	force(w, D, "launch");
	steps(w, 6); // rising
	ASSERT_EQ(actor(w, D).react_phase, RP_AIR);
	set_immune(w, D, 50);
	ActorState before = actor(w, D);
	press(w, P, CMD_SKILL_Q);
	const std::vector<Event> ev = step1(w);
	const Event *hit = first(ev, EV_HIT, P);
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(hit->detail, HIT_ARMOR);
	EXPECT_EQ(actor(w, D).juggle_hits, before.juggle_hits) << "no lift";
	EXPECT_LT(actor(w, D).vel.y, before.vel.y) << "still decelerating under gravity, not popped up";
}

// (3) A knocked-down actor can't be hit from the first get-up frame until it has control: a
// probe swinging the whole time lands on the tick control returns, with no evade before it.
TEST(Control, TheGetUpCantBeHit) {
	World w = make_custom_world({probe_move("probe_long", "flinch", 0, 60)}, bind("SKILL_Q", "probe_long"),
			{"player", "dummy"});
	face_off(w, 2.0f);
	force(w, D, "knockdown");
	for (int t = 0; t < 300 && actor(w, D).react_phase != RP_GETUP; ++t) {
		step1(w);
	}
	ASSERT_EQ(actor(w, D).react_phase, RP_GETUP);
	ASSERT_EQ(actor(w, D).react_frame, 1) << "the first get-up frame";
	EXPECT_FALSE(w.hurtbox(D).active);
	press(w, P, CMD_SKILL_Q);
	uint64_t end_tick = 0;
	uint64_t hit_tick = 0;
	int evades = 0;
	for (int t = 0; t < 100 && hit_tick == 0; ++t) {
		const std::vector<Event> ev = step1(w);
		for (const Event &e : ev) {
			if (e.type == EV_REACTION_END && e.actor == D) {
				end_tick = e.tick;
			} else if (e.type == EV_HIT && e.other == D) {
				hit_tick = e.tick;
			} else if (e.type == EV_EVADE && e.actor == D) {
				++evades;
			}
		}
		if (hit_tick == 0 && end_tick == 0) {
			ASSERT_EQ(actor(w, D).react_phase, RP_GETUP);
			ASSERT_EQ(actor(w, P).move, move_id(w, "probe_long")) << "the probe is still swinging";
		}
	}
	ASSERT_NE(end_tick, 0u);
	EXPECT_EQ(hit_tick, end_tick) << "the first tick with control is hittable again";
	EXPECT_EQ(evades, 0) << "no hurtbox: nothing to evade";
}

// The ground phase before the get-up still takes hits (damage only).
TEST(Control, TheDownPhaseStillTakesHits) {
	World w = make_custom_world({probe_move("probe", "flinch", 0)}, bind("SKILL_Q", "probe"), {"player", "dummy"});
	face_off(w, 2.0f);
	force(w, D, "knockdown");
	for (int t = 0; t < 300 && actor(w, D).react_phase != RP_DOWN; ++t) {
		step1(w);
	}
	ASSERT_EQ(actor(w, D).react_phase, RP_DOWN);
	EXPECT_TRUE(w.hurtbox(D).active);
	press(w, P, CMD_SKILL_Q);
	const std::vector<Event> ev = step1(w);
	const Event *hit = first(ev, EV_HIT, P);
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(hit->detail, HIT_DOWN);
}
