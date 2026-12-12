// Downed and revive (#836, #926, downed.cpp): the replay scripts (events and checksums), and without scripts a solo
// player going down, the KOs a down player can get (a quit, the timer), extraction while down, a tear while down
// (#1088), the revive's refusals and its release, the data, and no down outside a raid level. The numbers come
// from poses/raid.json's down block: the tests read them from the raid's data and check the accepted ones once.
#include "script_checks.h"
#include "test_util.h"

#include <cstring>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int P1 = 1; // P's squadmate
constexpr int E = 2;  // a player of squad 2, the enemy
constexpr int P3 = 3; // a third player of squad 1, where a test spawns one

// A raid level: seam 0 at the origin, the others far off; no player_start, so tests place everyone.
json down_level() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"raid",
					{{"preset", "test"},
							{"seams", json::array({json{{"x", 0}, {"z", 0}}, json{{"x", 30}, {"z", 0}}, json{{"x", -30}, {"z", 0}}})}}},
	};
}

// The game's data (its real tempo, as the scripts run), the level, then players on these teams in order. The
// setup's events are drained.
World down_world(const std::vector<int> &teams, const std::string &tuning = "") {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(down_level().dump(), err)) << err;
	if (!tuning.empty()) {
		EXPECT_TRUE(w.load_raid_overrides(tuning, err)) << err;
	}
	EXPECT_TRUE(w.ensure_linked(err)) << err;
	for (const int team : teams) {
		EXPECT_GE(w.spawn("player", team), 0) << w.last_error();
	}
	w.drain_events();
	return w;
}

const DownDef &down_def(const World &w) {
	return w.raid_data().rules.down;
}

double raid_number(const World &w, const std::string &key) {
	for (const RaidTunable &t : w.raid_data().tunables) {
		if (t.key == key) {
			return t.value;
		}
	}
	return -1;
}

const DownPlayer &down_of(const World &w, int a) {
	return w.down_state().players[w.state().actors[a].player_slot];
}

std::vector<Event> step_to(World &w, uint64_t tick) {
	std::vector<Event> all;
	while (w.tick() < tick) {
		std::vector<Event> e = step1(w);
		all.insert(all.end(), e.begin(), e.end());
	}
	return all;
}

// Actor v, on 1 health at (x, z), takes a light from the enemy 1.5 m north of it and goes down; then it is put
// back at (x, z) once it lies. Returns the tick it went down.
uint64_t down_at(World &w, int v, Real x, Real z, int enemy = E) {
	set_hp(w, v, 1);
	place(w, v, x, z, 0, -1);
	place(w, enemy, x, z - Real(1.5), 0, 1);
	press(w, enemy, CMD_LIGHT);
	uint64_t down = 0;
	for (int n = 0; n < 60 && down == 0; ++n) {
		const std::vector<Event> ev = step1(w);
		down = count(ev, EV_DOWN, v) == 1 ? w.tick() : 0;
	}
	EXPECT_NE(down, 0u) << "actor " << v << " never went down";
	steps(w, 60); // the knockdown's arc, bounce and down phase
	place(w, v, x, z, 0, -1);
	place(w, enemy, x + 20, z, 0, 1); // out of everyone's way
	return down;
}

// A raid action of actor a stamped with the next tick.
void act(World &w, int a, int op, int target = 0, int seam = -1) {
	RaidAction r;
	r.op = op;
	r.index = op == RAID_REVIVE ? target : 0;
	r.place = op == RAID_DROP ? PLACE_BAG : PLACE_NONE;
	r.seam = seam;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, a, r));
}

int refusal(const std::vector<Event> &ev, int a, int op) {
	for (const Event &e : ev) {
		if (e.type == EV_ITEM_REFUSED && e.actor == a && e.value == op) {
			return e.detail;
		}
	}
	return -1;
}

std::vector<Event> of(const std::vector<Event> &ev, int type, int actor) {
	std::vector<Event> out;
	for (const Event &e : ev) {
		if (e.type == type && e.actor == actor) {
			out.push_back(e);
		}
	}
	return out;
}

std::vector<Event> hits_on(const std::vector<Event> &ev, int target) {
	std::vector<Event> out;
	for (const Event &e : ev) {
		if (e.type == EV_HIT && e.other == target) {
			out.push_back(e);
		}
	}
	return out;
}

} // namespace

// ---------------------------------------------------------------------------
// The data

namespace {

void downed_the_numbers_come_from_raid_json() {
	const World w = down_world({1});
	const DownDef &d = down_def(w);
	EXPECT_EQ(d.bleed_ticks, 3600); // #926: 60 s
	EXPECT_EQ(d.hp, 300);
	EXPECT_FLOAT_EQ(d.crawl_speed_mps, 0.45f); // #2157: the Rig v2 crawl clip at 1x
	EXPECT_EQ(d.revive_ticks, 300);
	EXPECT_FLOAT_EQ(d.revive_reach_m, 2.0f);
	EXPECT_EQ(d.revive_hp_permille, 250);
	EXPECT_EQ(raid_number(w, "raid.down.give_up_hold_ticks"), 90.0) << "#1501: 1.5 s, the game's hold";
	EXPECT_EQ(sizeof(DownState), kDownStateSize);
}

void downed_the_loader_refuses_a_bad_down_block() {
	const json raid = json::parse(read_text(poses_path("raid.json")));
	const auto refused = [](const json &text, const std::string &want) {
		World w;
		std::string err;
		EXPECT_FALSE(w.load_raid(text.dump(), err)) << want;
		EXPECT_NE(err.find(want), std::string::npos) << err;
	};
	json unknown = raid;
	unknown["down"]["bleed_seconds"] = 30;
	refused(unknown, "raid.down: unknown key \"bleed_seconds\"");
	json text_key = raid;
	text_key["down"]["colour"] = "red";
	refused(text_key, "raid.down: unknown key \"colour\"");
	json in_preset = raid;
	in_preset["presets"]["test"]["down"] = json{{"hpp", 1}};
	refused(in_preset, "raid.presets.test.down: unknown key \"hpp\"");
	json preset_range = raid; // a preset the level does not pick is checked too
	preset_range["presets"]["test"]["down"] = json{{"bleed_ticks", 0}};
	refused(preset_range, "raid.presets.test.down.bleed_ticks: must be an integer in [1, 864000]");
	json missing = raid;
	missing["down"].erase("revive_ticks");
	refused(missing, "revive_ticks");
	json no_block = raid;
	no_block.erase("down");
	refused(no_block, "raid: missing \"down\"");
	json bad = raid;
	bad["down"]["revive_hp_permille"] = 1500;
	refused(bad, "raid.down.revive_hp_permille");
	json fraction = raid;
	fraction["down"]["bleed_ticks"] = 10.5;
	refused(fraction, "raid.down.bleed_ticks");

	// An override tunes it like any raid number (#623), and its own mistake is named as the override's. revive_ticks
	// stays at or above the healing stone's revive_ticks_squadmate (180, SPEC-0003), which the load checks.
	World w = down_world({1}, R"({"raid": {"down": {"hp": 100, "revive_ticks": 240}}})");
	EXPECT_EQ(down_def(w).hp, 100);
	EXPECT_EQ(down_def(w).revive_ticks, 240);
	std::string err;
	EXPECT_FALSE(w.load_raid_overrides(R"({"raid": {"down": {"hp": 0}}})", err));
	EXPECT_EQ(err.rfind("raid overrides", 0), 0u) << err;
	EXPECT_EQ(down_def(w).hp, 100) << "a refused override keeps the data in effect";
}

} // namespace

// raid.json's down block, and a bad one refused.
TEST(Downed, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("Downed.TheNumbersComeFromRaidJson");
		downed_the_numbers_come_from_raid_json();
	}
	{
		SCOPED_TRACE("Downed.TheLoaderRefusesABadDownBlock");
		downed_the_loader_refuses_a_bad_down_block();
	}
}

// The state stays out of the raid checksum until a player goes down, and restores apart.
TEST(Downed, TheStateJoinsTheRaidChecksumOnlyOnceSomeoneIsDown) {
	World w = down_world({1, 1, 2});
	steps(w, 10);
	EXPECT_EQ(w.raid_checksum(), fnv1a(&w.raid_state(), offsetof(RaidState, player_body)));
	const DownState before = w.down_snapshot();
	down_at(w, P, 0, 5);
	EXPECT_EQ(w.down_state().ever, 1);
	EXPECT_NE(w.raid_checksum(), fnv1a(&w.raid_state(), offsetof(RaidState, player_body)));
	const DownState during = w.down_snapshot();
	w.down_restore(before);
	EXPECT_FALSE(w.is_down(P));
	w.down_restore(during);
	EXPECT_TRUE(w.is_down(P));
	EXPECT_EQ(std::memcmp(&w.down_state(), &during, sizeof(DownState)), 0);
}

// ---------------------------------------------------------------------------
// The scripts

SCRIPT_CHECK(Downed, BleedScript, "raid_down_bleed.json") {
	const DownDef &d = down_def(r.w);
	// The crawl: ticks 400-459, a second at down.crawl_speed_mps (0.45 m since #2157). #2039: the held chain is three lights, and its loop back into light_1
	// downs player 0 on tick 334 (was 339).
	r.run_to(399);
	EXPECT_EQ(down_of(r.w, P).pool, d.hp * d.bleed_ticks - (399 - 334) * d.hp);
	const Real z399 = actor(r.w, P).pos.z;
	r.run_to(470);
	EXPECT_NEAR(z399 - actor(r.w, P).pos.z, d.crawl_speed_mps, Real(1e-3));

	r.run_to_end();
	ASSERT_EQ(count(r.ev, EV_DOWN), 1);
	const Event &down = *first(r.ev, EV_DOWN);
	EXPECT_EQ(down.actor, P);
	EXPECT_EQ(down.other, E);
	EXPECT_EQ(down.value, d.bleed_ticks);
	EXPECT_EQ(down.tick, 334u);
	const std::vector<Event> dropped = of(r.ev, EV_COMMAND_DROPPED, P);
	ASSERT_EQ(dropped.size(), 1u);
	EXPECT_EQ(dropped[0].detail, DROP_DOWNED);
	EXPECT_EQ(dropped[0].value, CMD_LIGHT);
	EXPECT_EQ(refusal(r.ev, P, RAID_TAKE), REFUSE_DOWNED);
	ASSERT_EQ(count(r.ev, EV_DOWN_OUT), 1);
	const Event &out = *first(r.ev, EV_DOWN_OUT);
	EXPECT_EQ(out.detail, DOWN_OUT_BLED_OUT);
	EXPECT_EQ(out.other, E) << "#981: a bleed-out is the downer's kill";
	EXPECT_EQ(out.tick, down.tick + d.bleed_ticks);
	const Event *ko = first(r.ev, EV_KO, P);
	ASSERT_NE(ko, nullptr);
	EXPECT_EQ(ko->tick, out.tick);
	EXPECT_EQ(ko->other, E);
	EXPECT_EQ(r.w.raid_state().players[0].outcome, RAID_DIED);
	EXPECT_EQ(r.w.raid_state().players[0].outcome_tick, static_cast<int32_t>(out.tick));
	const Event *body = first(r.ev, EV_BODY, P);
	ASSERT_NE(body, nullptr);
	EXPECT_EQ(body->tick, out.tick + 180);
	EXPECT_EQ(hits_on(r.ev, P).size(), 4u) << "the chain's four hits, nothing after the down";
	EXPECT_FALSE(r.w.down_state().players[0].down);
}

SCRIPT_CHECK(Downed, ReviveScript, "raid_down_revive.json") {
	r.run_to(998);
	const DownDef &dd = down_def(r.w);
	// #2039: the down is on tick 334 (was 339), so 237 ticks ran no channel (335-479, 580-599, 628-699).
	EXPECT_EQ(down_of(r.w, P).pool, dd.hp * dd.bleed_ticks - 237 * dd.hp) << "paused on every channel tick";
	EXPECT_EQ(down_of(r.w, P).reviver, 1);
	EXPECT_EQ(down_of(r.w, P1).reviving, 0);

	r.run_to_end();
	const Event *down = first(r.ev, EV_DOWN);
	ASSERT_NE(down, nullptr);
	EXPECT_EQ(down->tick, 334u);
	EXPECT_EQ(refusal(r.ev, P1, RAID_REVIVE), REFUSE_REACH);
	const std::vector<Event> starts = of(r.ev, EV_REVIVE, P1);
	const std::vector<Event> ends = of(r.ev, EV_REVIVE_END, P1);
	ASSERT_EQ(starts.size(), 3u);
	ASSERT_EQ(ends.size(), 3u);
	EXPECT_EQ(starts[0].tick, 480u);
	EXPECT_EQ(ends[0].tick, 580u);
	EXPECT_EQ(ends[0].detail, REVIVE_MOVED);
	EXPECT_EQ(starts[1].tick, 600u);
	EXPECT_EQ(ends[1].tick, 628u);
	EXPECT_EQ(ends[1].detail, REVIVE_HIT);
	EXPECT_EQ(starts[2].tick, 700u);
	EXPECT_EQ(ends[2].detail, REVIVE_DONE);
	EXPECT_EQ(ends[2].tick, starts[2].tick + down_def(r.w).revive_ticks - 1);
	for (const Event &e : starts) {
		EXPECT_EQ(e.other, P);
	}
	ASSERT_EQ(count(r.ev, EV_REVIVED), 1);
	const Event &revived = *first(r.ev, EV_REVIVED);
	EXPECT_EQ(revived.tick, 999u);
	EXPECT_EQ(revived.actor, P);
	EXPECT_EQ(revived.other, P1);
	EXPECT_EQ(revived.value, 250);
	// The swing at 993 (active 1008-1012) meets nobody in the get-up; the one at 1050 lands at 1065.
	const std::vector<Event> on_p = hits_on(r.ev, P);
	ASSERT_FALSE(on_p.empty());
	EXPECT_EQ(on_p.back().tick, 1065u);
	EXPECT_EQ(on_p.back().detail, HIT_NORMAL);
	for (const Event &e : r.ev) {
		EXPECT_FALSE(e.tick > 999 && e.tick < 1065 && (e.type == EV_HIT || e.type == EV_EVADE)) << e.tick;
	}
	EXPECT_EQ(count(r.ev, EV_DOWN_OUT), 0);
	EXPECT_EQ(actor(r.w, P).hp, 40) << "250 less the tuned blade's light_1, 210";
	EXPECT_EQ(r.w.raid_state().players[0].outcome, RAID_RUNNING);
}

SCRIPT_CHECK(Downed, FinishScript, "raid_down_finish.json") {
	r.run_to_end();
	const DownDef &d = down_def(r.w);
	ASSERT_NE(first(r.ev, EV_DOWN), nullptr);
	const Event &down = *first(r.ev, EV_DOWN);
	EXPECT_EQ(down.tick, 61u) << "#2039: light_2 hits on tick 61 (was 71)";
	std::vector<Event> on_down;
	for (const Event &e : hits_on(r.ev, P)) {
		if (e.tick > down.tick) {
			on_down.push_back(e);
			EXPECT_EQ(e.detail, HIT_DOWNED);
			EXPECT_EQ(e.reaction, -1);
		}
	}
	ASSERT_EQ(on_down.size(), 5u) << "#2062: the chain, the guard break, then light_1 finishes";
	ASSERT_NE(first(r.ev, EV_DOWN_OUT), nullptr);
	const Event &out = *first(r.ev, EV_DOWN_OUT);
	EXPECT_EQ(out.detail, DOWN_OUT_FINISHED);
	EXPECT_EQ(out.other, E) << "#981: the downer finishes: its kill";
	EXPECT_EQ(down.other, E);
	EXPECT_EQ(out.tick, on_down.back().tick);
	EXPECT_EQ(out.tick, 297u) << "#2062: light_1 after the guard break (the finisher's hit was 251)";
	ASSERT_NE(first(r.ev, EV_KO, P), nullptr);
	EXPECT_EQ(first(r.ev, EV_KO, P)->other, E);
	// The pool arithmetic: what the four hits before and the bleed left, the fifth empties.
	int64_t pool = int64_t(d.hp) * d.bleed_ticks - int64_t(out.tick - 1 - down.tick) * d.hp;
	for (size_t k = 0; k + 1 < on_down.size(); ++k) {
		pool -= int64_t(on_down[k].value) * d.bleed_ticks;
	}
	EXPECT_EQ(pool, 59100) << "#2062: 1080000 - 235 bled ticks x 300 - (50 + 58 + 90 + 66) x 3600 (was 310500)";
	EXPECT_LE(pool, int64_t(on_down.back().value) * d.bleed_ticks);
	EXPECT_EQ(r.w.raid_state().players[0].outcome, RAID_DIED);
}

// #981: player 1, a third fighter, finishes player 0, whom player 2 downed: the kill is player 2's; player 1's own
// down bleeds out and is player 1's. The XP follows the credit.
SCRIPT_CHECK(Downed, CreditScript, "raid_down_credit.json") {
	r.run_to_end();
	const std::vector<Event> downs = of_type(r.ev, EV_DOWN);
	ASSERT_EQ(downs.size(), 2u);
	const std::vector<Event> outs = of_type(r.ev, EV_DOWN_OUT);
	ASSERT_EQ(outs.size(), 2u);
	EXPECT_EQ(outs[0].actor, P);
	EXPECT_EQ(outs[0].detail, DOWN_OUT_FINISHED);
	EXPECT_EQ(outs[0].tick, 336u) << "#2040: the spin's fourth strike (was 261, its second ring)";
	EXPECT_EQ(outs[0].other, E) << "the downer, not the finisher";
	ASSERT_FALSE(hits_on(r.ev, P).empty());
	EXPECT_EQ(hits_on(r.ev, P).back().actor, P1) << "player 1 landed the finishing hit";
	EXPECT_EQ(outs[1].actor, P3);
	EXPECT_EQ(outs[1].detail, DOWN_OUT_BLED_OUT);
	EXPECT_EQ(outs[1].tick, 61u + down_def(r.w).bleed_ticks) << "#2039: down at 61 (was 71)";
	EXPECT_EQ(outs[1].other, P1);
	for (const Event &out : outs) {
		const Event *down = first(r.ev, EV_DOWN, out.actor);
		const Event *ko = first(r.ev, EV_KO, out.actor);
		ASSERT_NE(down, nullptr);
		ASSERT_NE(ko, nullptr);
		EXPECT_EQ(out.other, down->other);
		EXPECT_EQ(ko->other, down->other);
	}
	const ProgressionState &xp = r.w.progression_state();
	EXPECT_EQ(xp.players[actor(r.w, E).player_slot].players, 50) << "player 0's death";
	EXPECT_EQ(xp.players[actor(r.w, P1).player_slot].players, 50) << "player 3's death only";
}

// #926: the last one standing goes down too; nobody is KO'd for it, and each bleeds out on its own timer.
SCRIPT_CHECK(Downed, LastStandingScript, "raid_down_last.json") {
	r.run_to_end();
	const DownDef &d = down_def(r.w);
	const std::vector<Event> downs = of_type(r.ev, EV_DOWN);
	ASSERT_EQ(downs.size(), 2u);
	EXPECT_EQ(downs[0].actor, P);
	EXPECT_EQ(downs[0].tick, 61u) << "#2039 (was 71)";
	EXPECT_EQ(downs[1].actor, P1) << "the last one standing goes down too";
	EXPECT_EQ(downs[1].other, E);
	EXPECT_EQ(downs[1].tick, 149u) << "#2039 (was 159)";
	const std::vector<Event> outs = of_type(r.ev, EV_DOWN_OUT);
	ASSERT_EQ(outs.size(), 2u);
	for (size_t k = 0; k < 2; ++k) {
		EXPECT_EQ(outs[k].actor, downs[k].actor);
		EXPECT_EQ(outs[k].detail, DOWN_OUT_BLED_OUT) << "no squad_out";
		EXPECT_EQ(outs[k].tick, downs[k].tick + d.bleed_ticks) << "each on its own timer";
		const Event *ko = first(r.ev, EV_KO, downs[k].actor);
		ASSERT_NE(ko, nullptr);
		EXPECT_EQ(ko->tick, outs[k].tick);
	}
	EXPECT_EQ(count(r.ev, EV_BODY), 2);
	EXPECT_EQ(r.w.raid_state().players[0].outcome, RAID_DIED);
	EXPECT_EQ(r.w.raid_state().players[1].outcome, RAID_DIED);
}

// #926: the pack downs both squadmates and leaves each alone once it is down (no target, and its swings pass the
// body); each bleeds out its whole pool.
SCRIPT_CHECK(Downed, MonsterScript, "raid_down_monster.json") {
	// #2039: the faster player's run and reactions move the fight: player 0 goes down at 1412 (was 1363), player 1
	// at 2600 (was 2433). #2059: at the 9CG run's 4.43 m/s player 0 goes down at 1523, player 1 at 2622. Player stagger
	// 0 (2026-12-01): no hit flinches or push-staggers a player, and the pack downs player 0 at 1087,
	// player 1 at 2164. #2146 (New World reactions): the player shrugs the slashes but the overheads push-stagger it
	// again, so the pack downs player 0 at 1523, player 1 at 2622 (its first hit on 1579), as before player stagger 0.
	// #2207 (pack steering): the grunts step round each other instead of queueing, so more of them reach a player:
	// player 0 goes down at 1415, player 1 at 2477 (its first hit on 1462).
	// #2212 (diminishing returns: the third overhead's push stagger in 8 s is refused, so the player stays in the
	// grunts' reach): player 0 goes down at 1116, player 1 at 2193 (its first hit on 1317).
	r.run_to(1560);
	const Event *down = first(r.ev, EV_DOWN);
	ASSERT_NE(down, nullptr);
	EXPECT_EQ(down->tick, 1116u);
	for (int g = 2; g <= 4; ++g) {
		EXPECT_EQ(actor(r.w, g).brain_target, P1) << "grunt " << g << " turned on the standing player";
		EXPECT_EQ(actor(r.w, g).leash_target, P1);
	}
	r.run_to(2700);
	for (int g = 2; g <= 4; ++g) {
		EXPECT_EQ(actor(r.w, g).brain_target, -1) << "grunt " << g << ": nobody stands, it targets nobody";
	}

	r.run_to_end();
	const DownDef &d = down_def(r.w);
	const std::vector<Event> on_p = hits_on(r.ev, P);
	ASSERT_FALSE(on_p.empty());
	EXPECT_EQ(on_p.back().tick, 1116u) << "the down's own hit is the last: the swings after it pass the body";
	const std::vector<Event> on_p1 = hits_on(r.ev, P1);
	ASSERT_FALSE(on_p1.empty());
	EXPECT_EQ(on_p1.front().tick, 1317u);
	EXPECT_EQ(on_p1.back().tick, 2193u) << "nothing hits player 1 once it is down: the swings after it pass it";
	const std::vector<Event> downs = of_type(r.ev, EV_DOWN);
	ASSERT_EQ(downs.size(), 2u) << "the last standing player goes down too";
	EXPECT_EQ(downs[1].actor, P1);
	EXPECT_EQ(downs[1].tick, 2193u);
	const std::vector<Event> outs = of_type(r.ev, EV_DOWN_OUT);
	ASSERT_EQ(outs.size(), 2u);
	EXPECT_EQ(outs[0].actor, P);
	EXPECT_EQ(outs[0].detail, DOWN_OUT_BLED_OUT);
	EXPECT_EQ(outs[0].tick, 1116u + d.bleed_ticks) << "monsters leave it alone: the whole bleed";
	EXPECT_EQ(outs[1].actor, P1);
	EXPECT_EQ(outs[1].detail, DOWN_OUT_BLED_OUT);
	EXPECT_EQ(outs[1].tick, 2193u + d.bleed_ticks);
	for (size_t k = 0; k < 2; ++k) {
		EXPECT_GT(downs[k].other, P1) << "a grunt downed it";
		EXPECT_EQ(outs[k].other, downs[k].other) << "#981: a monster's down is the monster's kill";
		ASSERT_NE(first(r.ev, EV_KO, downs[k].actor), nullptr);
		EXPECT_EQ(first(r.ev, EV_KO, downs[k].actor)->other, downs[k].other);
	}
	EXPECT_EQ(r.w.raid_state().players[0].outcome, RAID_DIED);
	EXPECT_EQ(r.w.raid_state().players[1].outcome, RAID_DIED);
}

// #1501 (Pablo, 2026-11-17: "someone random can technically revive them"): a stranger within reach revives a solo player.
// TODO(SPEC-0003): a stranger revive now needs a carried healing stone (down.stranger_revive_item), or it is refused
// REFUSE_NO_REVIVE_ITEM. This suite is not built (COMBAT_TESTS=OFF) and raid_down_stranger.json does not exist; when
// both return, give P1 a healing_stone in the script. The live cases are in web/tests/feel/downed.spec.ts (AC-3, AC-4).
SCRIPT_CHECK(Downed, StrangerScript, "raid_down_stranger.json") {
	r.run_to_end();
	const Event *down = first(r.ev, EV_DOWN, P);
	ASSERT_NE(down, nullptr) << "a solo player goes down";
	EXPECT_EQ(down->tick, 61u) << "#2039 (was 71)";
	EXPECT_EQ(refusal(r.ev, P1, RAID_REVIVE), -1);
	EXPECT_EQ(count(r.ev, EV_REVIVE, P1), 1);
	const Event *up = first(r.ev, EV_REVIVED, P);
	ASSERT_NE(up, nullptr) << "the stranger's channel finishes";
	EXPECT_EQ(up->tick, 120u + down_def(r.w).revive_ticks - 1);
	EXPECT_EQ(up->other, P1);
	EXPECT_FALSE(r.w.is_down(P));
	EXPECT_EQ(r.w.raid_state().players[0].outcome, RAID_RUNNING);
}

// #1501: a solo player gives up: it dies on the action's tick, long before the bleed-out, and the kill is its downer's.
SCRIPT_CHECK(Downed, GiveUpScript, "raid_down_give_up.json") {
	r.run_to_end();
	const Event *down = first(r.ev, EV_DOWN, P);
	ASSERT_NE(down, nullptr);
	const Event *out = first(r.ev, EV_DOWN_OUT, P);
	ASSERT_NE(out, nullptr);
	EXPECT_EQ(out->detail, DOWN_OUT_GAVE_UP);
	EXPECT_STREQ(down_out_name(out->detail), "gave_up");
	EXPECT_EQ(out->tick, 120u);
	EXPECT_LT(out->tick, down->tick + down_def(r.w).bleed_ticks);
	EXPECT_EQ(out->other, P1) << "#981: its downer";
	const Event *ko = first(r.ev, EV_KO, P);
	ASSERT_NE(ko, nullptr);
	EXPECT_EQ(ko->tick, 120u);
	EXPECT_EQ(ko->other, P1);
	EXPECT_EQ(r.w.raid_state().players[0].outcome, RAID_DIED);
	EXPECT_EQ(r.w.raid_state().players[0].outcome_tick, 120);
}

namespace {

// #1501: only a down player gives up; a standing one and a dead one are refused and nothing happens to them.
void downed_give_up_refused_unless_down() {
	World w = down_world({1, 2});
	act(w, P, RAID_GIVE_UP);
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(refusal(ev, P, RAID_GIVE_UP), REFUSE_NOT_DOWN);
	EXPECT_EQ(count(ev, EV_KO), 0);
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_RUNNING);
	down_at(w, P, 0, 5, P1);
	act(w, P, RAID_GIVE_UP);
	ev = step1(w);
	EXPECT_EQ(count(ev, EV_KO, P), 1);
	act(w, P, RAID_GIVE_UP);
	ev = step1(w);
	EXPECT_EQ(refusal(ev, P, RAID_GIVE_UP), REFUSE_OVER) << "it died: its raid is over";
	EXPECT_EQ(count(ev, EV_KO), 0);
}

void downed_revive_refusals() {
	World w = down_world({1, 1, 2, 1});
	down_at(w, P, 0, 2); // beside seam 0: everyone below stands within its reach_m 2.5
	place(w, P1, 1, 2);
	place(w, P3, -1, 2);

	act(w, P1, RAID_REVIVE, P1); // itself
	act(w, P3, RAID_REVIVE, E);  // a player who stands
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(refusal(ev, P1, RAID_REVIVE), REFUSE_NOT_DOWN);
	EXPECT_EQ(refusal(ev, P3, RAID_REVIVE), REFUSE_NOT_DOWN);
	act(w, P, RAID_REVIVE, P1); // the down player itself
	ev = step1(w);
	EXPECT_EQ(refusal(ev, P, RAID_REVIVE), REFUSE_DOWNED);
	act(w, P, RAID_DROP);
	ev = step1(w);
	EXPECT_EQ(refusal(ev, P, RAID_DROP), REFUSE_DOWNED); // a tear is the one it may start (#1088, below)

	// Not standing still: a squadmate in a move is busy.
	press(w, P3, CMD_LIGHT);
	step1(w);
	act(w, P3, RAID_REVIVE, P);
	ev = step1(w);
	EXPECT_EQ(refusal(ev, P3, RAID_REVIVE), REFUSE_BUSY);
	steps(w, 60);
	place(w, P3, -1, 2);

	// One reviver at a time; a second is refused busy.
	act(w, P1, RAID_REVIVE, P);
	act(w, P3, RAID_REVIVE, P);
	ev = step1(w);
	EXPECT_EQ(count(ev, EV_REVIVE, P1), 1);
	EXPECT_EQ(refusal(ev, P3, RAID_REVIVE), REFUSE_BUSY);
	// A reviver tears nothing, and its own second revive is busy too.
	act(w, P1, RAID_TEAR, 0, 0);
	act(w, P1, RAID_REVIVE, P);
	ev = step1(w);
	EXPECT_EQ(refusal(ev, P1, RAID_TEAR), REFUSE_BUSY);
	EXPECT_EQ(refusal(ev, P1, RAID_REVIVE), REFUSE_BUSY);
	EXPECT_EQ(count(ev, EV_REVIVE_END), 0);

	// F released: the channel ends released, and the bleed runs again.
	const int32_t pool = down_of(w, P).pool;
	act(w, P1, RAID_REVIVE_STOP);
	ev = step1(w);
	const Event *end = first(ev, EV_REVIVE_END, P1);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, REVIVE_RELEASED);
	EXPECT_EQ(end->other, P);
	EXPECT_EQ(down_of(w, P).reviver, -1);
	EXPECT_EQ(down_of(w, P).pool, pool - down_def(w).hp);
	act(w, P1, RAID_REVIVE_STOP); // nothing to stop: nothing happens
	ev = step1(w);
	EXPECT_EQ(count(ev, EV_REVIVE_END) + count(ev, EV_ITEM_REFUSED), 0);

	// A tearing player is busy for a revive. The seam at the origin: player 3 tears it from 1 m.
	place(w, P3, 0, 1);
	act(w, P3, RAID_TEAR, 0, 0);
	ev = step1(w);
	ASSERT_EQ(count(ev, EV_SEAM_CHANNEL, P3), 1);
	place(w, P, 0, 2);
	act(w, P3, RAID_REVIVE, P);
	ev = step1(w);
	EXPECT_EQ(refusal(ev, P3, RAID_REVIVE), REFUSE_BUSY);
}

} // namespace

// Refusals: only a down player gives up; the revive's refusals.
TEST(Downed, RefusedGiveUpsAndRevivesChangeNothing) {
	{
		SCOPED_TRACE("Downed.GiveUpRefusedUnlessDown");
		downed_give_up_refused_unless_down();
	}
	{
		SCOPED_TRACE("Downed.ReviveRefusals");
		downed_revive_refusals();
	}
}

// #1501: giving up under a revive ends the channel as gone: nobody stands up.
TEST(Downed, GiveUpEndsARevive) {
	World w = down_world({1, 1, 2});
	down_at(w, P, 0, 5);
	place(w, P1, 1, 5);
	act(w, P1, RAID_REVIVE, P);
	ASSERT_EQ(count(step1(w), EV_REVIVE, P1), 1);
	act(w, P, RAID_GIVE_UP);
	const std::vector<Event> ev = step1(w);
	ASSERT_EQ(count(ev, EV_KO, P), 1);
	const Event *end = first(ev, EV_REVIVE_END, P1);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, REVIVE_GONE);
	EXPECT_EQ(down_of(w, P1).reviving, -1);
	EXPECT_EQ(count(step_to(w, w.tick() + 400), EV_REVIVED), 0);
}

// #926: a down player crawls into an open seam and extracts with everything it carries.
SCRIPT_CHECK(Downed, ExtractScript, "raid_down_extract.json") {
	r.run_to_end();
	ASSERT_NE(first(r.ev, EV_DOWN, P), nullptr);
	const Event *ex = first(r.ev, EV_EXTRACT, P);
	ASSERT_NE(ex, nullptr);
	// Player stagger 0 (2026-12-01): no hit flinches it before the down; it extracts 10 ticks sooner (was 544).
	// #2157: the crawl at 0.45 m/s reaches the seam later (534 at 0.6 m/s).
	EXPECT_EQ(ex->tick, 672u) << "#2039: it lies nearer the seam (was 547)";
	EXPECT_EQ(count(r.ev, EV_DOWN_OUT) + count(r.ev, EV_KO) + count(r.ev, EV_BODY), 0);
	EXPECT_EQ(r.w.raid_state().players[0].outcome, RAID_EXTRACTED);
	EXPECT_FALSE(r.w.down_state().players[0].down) << "its down state is cleared";
	ItemRef home[kHeldSlots];
	ASSERT_TRUE(r.w.raid_result(0, home));
	EXPECT_EQ(home[WORN_WEAPON].def, r.w.raid_data().items.find("arming_sword"));
	EXPECT_EQ(home[kWornSlots + 0].def, r.w.raid_data().items.find("healing_potion"));
	EXPECT_EQ(r.w.raid_state().players[1].outcome, RAID_RUNNING);
}

// #1088: a down player tears a seam itself, then crawls into it and extracts.
SCRIPT_CHECK(Downed, SeamScript, "raid_down_seam.json") {
	r.run_to_end();
	ASSERT_NE(first(r.ev, EV_DOWN, P), nullptr);
	EXPECT_EQ(refusal(r.ev, P, RAID_TEAR), -1);
	const Event *channel = first(r.ev, EV_SEAM_CHANNEL, P);
	ASSERT_NE(channel, nullptr);
	EXPECT_EQ(channel->tick, 690u);
	const Event *open = first(r.ev, EV_SEAM_OPEN, P);
	ASSERT_NE(open, nullptr);
	EXPECT_EQ(open->tick, 690u + r.w.raid_data().rules.seam.channel_ticks - 1);
	const Event *ex = first(r.ev, EV_EXTRACT, P);
	ASSERT_NE(ex, nullptr);
	// Player stagger 0 (2026-12-01): no hit flinches it before the down; it extracts 10 ticks sooner (was 1034).
	// #2157: the crawl at 0.45 m/s takes the last stretch 8 ticks longer (1024 at 0.6 m/s).
	EXPECT_EQ(ex->tick, 1032u) << "#2039: it lies nearer the seam (was 1037)";
	EXPECT_EQ(count(r.ev, EV_DOWN_OUT) + count(r.ev, EV_KO) + count(r.ev, EV_BODY), 0);
	EXPECT_EQ(r.w.raid_state().players[0].outcome, RAID_EXTRACTED);
	EXPECT_EQ(r.w.raid_state().players[1].outcome, RAID_RUNNING);
}

// ---------------------------------------------------------------------------
// Without scripts

// A quit (a despawn) while down: down_out raid, then the KO; it dies where it lies.
TEST(Downed, AQuitWhileDownIsDownOutRaid) {
	World w = down_world({1, 1, 2});
	down_at(w, P, 0, 5);
	WorldCommand quit;
	quit.type = WCMD_DESPAWN;
	quit.actor = P;
	ASSERT_TRUE(w.push_world_command(w.tick() + 1, quit));
	const std::vector<Event> ev = step1(w);
	const Event *out = first(ev, EV_DOWN_OUT, P);
	ASSERT_NE(out, nullptr);
	EXPECT_EQ(out->detail, DOWN_OUT_RAID);
	const Event *ko = first(ev, EV_KO, P);
	ASSERT_NE(ko, nullptr);
	EXPECT_LT(out - ev.data(), ko - ev.data()) << "down_out comes before the ko";
	EXPECT_EQ(count(ev, EV_BODY, P), 1);
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_DIED);
	EXPECT_FALSE(w.down_state().players[0].down);
}

// The timer KOs a down player still inside: it times out, as every live player does.
TEST(Downed, TheTimerKOsADownPlayer) {
	World w = down_world({1, 1, 2}, R"({"raid": {"timer_ticks": 300}})");
	down_at(w, P, 0, 5);
	const std::vector<Event> ev = step_to(w, 300);
	const Event *out = first(ev, EV_DOWN_OUT, P);
	ASSERT_NE(out, nullptr);
	EXPECT_EQ(out->detail, DOWN_OUT_RAID);
	EXPECT_EQ(out->tick, 300u);
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_TIMED_OUT);
	EXPECT_EQ(w.raid_state().players[1].outcome, RAID_TIMED_OUT);
}

// #926: a solo player goes down like anyone (no squadmate needed), and with nobody reviving it bleeds out.
TEST(Downed, ASoloPlayerGoesDown) {
	World w = down_world({1, 3, 2}); // player 0 alone in squad 1, player 1 a stranger, player 2 the enemy
	const uint64_t down = down_at(w, P, 0, 5);
	EXPECT_TRUE(w.is_down(P));
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_RUNNING);
	const std::vector<Event> ev = step_to(w, down + down_def(w).bleed_ticks);
	const Event *out = first(ev, EV_DOWN_OUT, P);
	ASSERT_NE(out, nullptr);
	EXPECT_EQ(out->detail, DOWN_OUT_BLED_OUT);
	EXPECT_EQ(out->tick, down + down_def(w).bleed_ticks);
	EXPECT_EQ(out->other, E) << "#981: its downer, not nobody";
	ASSERT_NE(first(ev, EV_KO, P), nullptr);
	EXPECT_EQ(first(ev, EV_KO, P)->other, E);
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_DIED);
}

// #981 (Pablo, 2026-11-15): a third fighter's finishing hit ends the down at once, but the kill stays the downer's.
TEST(Downed, AThirdFightersFinishIsTheDownersKill) {
	World w = down_world({1, 1, 2, 3}); // player 3 of squad 3: neither the victim's squad nor the downer's
	down_at(w, P, 0, 5);
	DownState ds = w.down_snapshot();
	ds.players[0].pool = 60 * down_def(w).hp; // a second of bleed left: any light empties it
	w.down_restore(ds);
	EXPECT_EQ(down_of(w, P).downer, E);
	place(w, P3, 0, Real(3.5), 0, 1);
	press(w, P3, CMD_LIGHT);
	std::vector<Event> ev;
	for (int n = 0; n < 50 && first(ev, EV_DOWN_OUT, P) == nullptr; ++n) {
		ev = step1(w);
	}
	const Event *out = first(ev, EV_DOWN_OUT, P);
	ASSERT_NE(out, nullptr) << "player 3's light never finished it";
	EXPECT_EQ(out->detail, DOWN_OUT_FINISHED) << "the hit ended it, not the bleed";
	EXPECT_EQ(out->other, E);
	const Event *ko = first(ev, EV_KO, P);
	ASSERT_NE(ko, nullptr);
	EXPECT_EQ(ko->other, E);
	const std::vector<Event> hits = hits_on(ev, P);
	ASSERT_EQ(hits.size(), 1u);
	EXPECT_EQ(hits[0].actor, P3) << "player 3 landed the finishing hit";
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_DIED);
}

// #926: a down player inside an open seam's radius extracts; its reviver's channel ends gone. Its squadmate leaving
// takes nobody with it.
TEST(Downed, ADownPlayerInAnOpenSeamExtracts) {
	World w = down_world({1, 1, 2, 1});
	place(w, P3, 10, 10);
	down_at(w, P, 0, Real(3)); // outside seam 0's extract_radius_m 1.5
	place(w, P1, Real(0.5), Real(-2)); // within reach_m 2.5 of the seam, outside its radius
	act(w, P1, RAID_TEAR, 0, 0);
	std::vector<Event> ev = step_to(w, w.tick() + w.raid_data().rules.seam.channel_ticks);
	ASSERT_EQ(count(ev, EV_SEAM_OPEN), 1);
	EXPECT_EQ(count(ev, EV_EXTRACT), 0);

	// Player 3 revives it from beside it, then it is put inside the radius: it leaves, the channel ends gone.
	place(w, P3, Real(1.5), Real(3));
	act(w, P3, RAID_REVIVE, P);
	ev = step1(w);
	ASSERT_EQ(count(ev, EV_REVIVE, P3), 1);
	place(w, P, 0, Real(1));
	ev = step1(w);
	ASSERT_EQ(count(ev, EV_EXTRACT, P), 1);
	EXPECT_EQ(count(ev, EV_DOWN_OUT) + count(ev, EV_KO), 0);
	const Event *end = first(ev, EV_REVIVE_END, P3);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, REVIVE_GONE);
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_EXTRACTED);
	EXPECT_FALSE(w.down_state().players[0].down);
	EXPECT_EQ(w.down_state().players[3].reviving, -1);
	EXPECT_EQ(w.raid_state().players[1].outcome, RAID_RUNNING);
}

// #1088 (Pablo, 2026-11-14: "only tear a seam and eventually open doors"): a down player in reach tears a seam with
// the standing tear's channel; it opens on the start tick + channel_ticks - 1, and the crawl in takes it out.
TEST(Downed, ADownPlayerTearsASeam) {
	World w = down_world({1, 1, 2});
	down_at(w, P, 0, 2); // within seam 0's reach_m 2.5, outside its extract_radius_m 1.5
	const int32_t pool = down_of(w, P).pool;
	act(w, P, RAID_TEAR, 0, 0);
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(refusal(ev, P, RAID_TEAR), -1);
	ASSERT_EQ(count(ev, EV_SEAM_CHANNEL, P), 1);
	const uint64_t start = w.tick();
	EXPECT_EQ(w.raid_state().players[0].channel_seam, 0);
	ev = step_to(w, start + w.raid_data().rules.seam.channel_ticks - 1);
	const Event *end = first(ev, EV_SEAM_CHANNEL_END, P);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, CHANNEL_DONE);
	const Event *open = first(ev, EV_SEAM_OPEN, P);
	ASSERT_NE(open, nullptr);
	EXPECT_EQ(open->tick, start + w.raid_data().rules.seam.channel_ticks - 1);
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_OPEN);
	EXPECT_EQ(w.raid_state().seams[0].opened_by, 0);
	EXPECT_TRUE(w.is_down(P)) << "the bleed ran on through the channel";
	EXPECT_EQ(down_of(w, P).pool, pool - static_cast<int32_t>(w.tick() - start + 1) * down_def(w).hp);
	EXPECT_EQ(count(ev, EV_EXTRACT), 0) << "2 m off: outside the radius";
	place(w, P, 0, 1);
	ev = step1(w);
	ASSERT_EQ(count(ev, EV_EXTRACT, P), 1);
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_EXTRACTED);
}

// #1088: a down player's tear ends as a standing one's does: its crawl ends it as moved, a hit as hit (the hit
// drains its pool as ever); and the rest stays refused: take, drop, equip, unequip (REFUSE_DOWNED) and a tonic
// (DROP_DOWNED).
TEST(Downed, ADownTearEndsAsAStandingOneAndTheRestIsRefused) {
	World w = down_world({1, 1, 2});
	down_at(w, P, 0, 2);
	act(w, P, RAID_TEAR, 0, 0);
	ASSERT_EQ(count(step1(w), EV_SEAM_CHANNEL, P), 1);
	steps(w, 10);
	hold(w, P, 0, -1); // crawls north
	std::vector<Event> ev = step1(w);
	const Event *end = first(ev, EV_SEAM_CHANNEL_END, P);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, CHANNEL_MOVED);
	EXPECT_EQ(w.raid_state().players[0].channel_seam, -1);
	hold(w, P, 0, 0);
	step1(w);
	place(w, P, 0, 2, 0, -1);

	act(w, P, RAID_TEAR, 0, 0);
	ASSERT_EQ(count(step1(w), EV_SEAM_CHANNEL, P), 1);
	const int32_t pool = down_of(w, P).pool;
	const uint64_t from = w.tick();
	place(w, E, 0, Real(3.2), 0, -1); // south of it, facing it
	press(w, E, CMD_LIGHT);
	ev.clear();
	for (int n = 0; n < 60 && first(ev, EV_SEAM_CHANNEL_END, P) == nullptr; ++n) {
		ev = step1(w);
	}
	end = first(ev, EV_SEAM_CHANNEL_END, P);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, CHANNEL_HIT);
	ASSERT_EQ(hits_on(ev, P).size(), 1u);
	EXPECT_LT(down_of(w, P).pool, pool - static_cast<int32_t>(w.tick() - from) * down_def(w).hp)
			<< "the hit drained more than the bleed";
	EXPECT_EQ(w.raid_state().seams[0].phase, SEAM_DORMANT);
	place(w, E, 20, 2, 0, 1);

	const auto act_on = [&](int op, int place_, int index) {
		RaidAction r;
		r.op = op;
		r.place = place_;
		r.index = index;
		ASSERT_TRUE(w.push_raid_action(w.tick() + 1, P, r));
	};
	act_on(RAID_TAKE, PLACE_BAG, 0);
	act_on(RAID_DROP, PLACE_BAG, 0);
	act_on(RAID_EQUIP, PLACE_BAG, 0);
	act_on(RAID_UNEQUIP, PLACE_WORN, WORN_WEAPON);
	press(w, P, CMD_TONIC);
	ev = step1(w);
	EXPECT_EQ(refusal(ev, P, RAID_TAKE), REFUSE_DOWNED);
	EXPECT_EQ(refusal(ev, P, RAID_DROP), REFUSE_DOWNED);
	EXPECT_EQ(refusal(ev, P, RAID_EQUIP), REFUSE_DOWNED);
	EXPECT_EQ(refusal(ev, P, RAID_UNEQUIP), REFUSE_DOWNED);
	const std::vector<Event> dropped = of(ev, EV_COMMAND_DROPPED, P);
	ASSERT_EQ(dropped.size(), 1u);
	EXPECT_EQ(dropped[0].value, CMD_TONIC);
	EXPECT_EQ(dropped[0].detail, DROP_DOWNED);
}

// #660: a key release mid-revive leaves it running; a command on raid.json's channel_interrupts ends it.
TEST(Downed, AReleaseKeepsTheReviveADodgeEndsIt) {
	World w = down_world({1, 1, 2});
	down_at(w, P, 0, 5);
	place(w, P1, 1, 5);
	act(w, P1, RAID_REVIVE, P);
	std::vector<Event> ev = step1(w);
	ASSERT_EQ(count(ev, EV_REVIVE, P1), 1);
	steps(w, 10);
	press(w, P1, CMD_SPRINT_RELEASE);
	ev = steps(w, 10);
	EXPECT_EQ(count(ev, EV_REVIVE_END), 0);
	EXPECT_EQ(down_of(w, P).reviver, 1);
	press(w, P1, CMD_DODGE_BACK);
	ev = step1(w);
	const Event *end = first(ev, EV_REVIVE_END, P1);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, REVIVE_COMMAND);
	EXPECT_EQ(down_of(w, P).reviver, -1);
}

// A down player's crawl and commands stop while a revive runs; a hit on it does not end the revive.
TEST(Downed, AHitOnTheDownPlayerDrainsButDoesNotEndTheRevive) {
	World w = down_world({1, 1, 2});
	down_at(w, P, 0, 5);
	place(w, P1, Real(1.8), Real(4.2)); // 82 deg off E's forward axis (>70 deg arc), 1.97 m from P (within revive_reach_m 2.0)
	act(w, P1, RAID_REVIVE, P);
	step1(w);
	hold(w, P, 0, -1);
	const Vec3 at = actor(w, P).pos;
	steps(w, 10);
	EXPECT_EQ(actor(w, P).pos.z, at.z) << "no crawl while revived";
	place(w, E, 0, Real(3.5), 0, 1);
	const int32_t pool = down_of(w, P).pool;
	press(w, E, CMD_LIGHT);
	std::vector<Event> ev = steps(w, 40); // light_1 lands on its frame 26 (#1056)
	const std::vector<Event> on_p = hits_on(ev, P);
	ASSERT_EQ(on_p.size(), 1u);
	EXPECT_EQ(on_p[0].detail, HIT_DOWNED);
	EXPECT_EQ(down_of(w, P).pool, pool - on_p[0].value * down_def(w).bleed_ticks) << "drained, no bleed";
	EXPECT_EQ(count(ev, EV_REVIVE_END), 0);
	EXPECT_EQ(down_of(w, P).reviver, 1);
}

// Outside a raid level a player at 0 health is KO'd at once, squad or not: the PvP scripts keep their checksums.
namespace {

void nothing_goes_down(ScriptRun &r) {
	r.run_to_end();
	EXPECT_FALSE(r.w.raid_data().level.has_raid);
	EXPECT_EQ(count(r.ev, EV_DOWN), 0);
	EXPECT_EQ(r.w.down_state().ever, 0);
}

} // namespace

SCRIPT_CHECK(Downed, NothingGoesDownOutsideARaidInSides, "sides_pvp.json") {
	nothing_goes_down(r);
}

SCRIPT_CHECK(Downed, NothingGoesDownOutsideARaidInLoadouts, "loadout_pvp.json") {
	nothing_goes_down(r);
}
