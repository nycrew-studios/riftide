// The monster brain (#212): the grunt runs at the player, attacks on the first
// free tick in melee, rolls its attacks by weight on its own rng, waits out its
// recoveries, never attacks a downed player and stands still with none in
// sight. The real poses/ data; counts are exact for the fixed seeds.
#include "script_checks.h"
#include "test_util.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = D; // the grunt, spawned second

const BrainDef &brain_of(const World &w) {
	return kind_of(w, G).brain;
}

World brain_world(uint32_t seed = 0, const std::function<void(json &)> &patch = nullptr) {
	World w = patch ? make_custom_world({}, patch, {"player", "grunt"}) : make_world({"player", "grunt"});
	w.set_seed(seed);
	return w;
}

// The grunt's three moves with no hitboxes: frame data and cooldowns as data,
// but nothing reaches the player, so it stands in melee for as long as a test runs.
World harmless_world(uint32_t seed = 0) {
	std::vector<json> moves;
	for (const char *name : {"grunt_slash", "grunt_overhead", "grunt_lunge"}) {
		json m = json::parse(read_text(poses_path(std::string("moves/") + name + ".json")));
		m["hitboxes"] = json::array();
		moves.push_back(m);
	}
	World w = make_custom_world(moves, nullptr, {"player", "grunt"});
	w.set_seed(seed);
	return w;
}

bool downed(const ActorState &s) {
	return s.react_phase == RP_KD_AIR || s.react_phase == RP_DOWN || s.react_phase == RP_GETUP;
}

struct Start {
	uint64_t tick = 0;
	int move = -1;
	Real dist = 0;   // centre to centre in the state the brain decided from
	uint32_t rng = 0; // the grunt's rng after the tick
};

// Steps until the grunt starts a move (at most `ticks`); out.tick 0 if none.
Start first_start(World &w, int ticks) {
	Start out;
	for (int n = 0; n < ticks; ++n) {
		const Real d = dist_xz(w, P, G);
		const std::vector<Event> ev = step1(w);
		if (const Event *e = first(ev, EV_MOVE_START, G)) {
			out.tick = e->tick;
			out.move = e->move;
			out.dist = d;
			out.rng = actor(w, G).rng;
			return out;
		}
	}
	return out;
}

// Draws from `from` to `to` (xorshift32), or -1 past `cap`.
int draws_between(uint32_t from, uint32_t to, int cap) {
	ActorState s;
	s.rng = from;
	for (int n = 0; n <= cap; ++n) {
		if (s.rng == to) {
			return n;
		}
		rng_next(s);
	}
	return -1;
}

// The first seed whose approach from 8 m does not lunge (seed 0 lunges).
uint32_t seed_without_lunge() {
	for (uint32_t seed = 0; seed < 50; ++seed) {
		World w = brain_world(seed);
		face_off(w, 8.0f);
		if (first_start(w, 300).move != move_id(w, "grunt_lunge")) {
			return seed;
		}
	}
	ADD_FAILURE() << "every approach lunged";
	return 0;
}

} // namespace

namespace {

void brain_block_loads_from_actors_json() {
	World w = brain_world();
	const BrainDef &b = brain_of(w);
	ASSERT_TRUE(b.enabled);
	EXPECT_FLOAT_EQ(b.sight_m, 15.0f);
	EXPECT_FLOAT_EQ(b.melee_m, 2.0f);
	EXPECT_EQ(b.roll_every_frames, 12);
	ASSERT_EQ(b.attacks.size(), 3u);
	EXPECT_EQ(b.total_weight, 10);
	EXPECT_EQ(b.attacks[0].command, CMD_LIGHT);
	EXPECT_EQ(b.attacks[0].move, move_id(w, "grunt_slash"));
	EXPECT_EQ(b.attacks[1].command, CMD_SKILL_E);
	EXPECT_EQ(b.attacks[1].move, move_id(w, "grunt_overhead"));
	EXPECT_EQ(b.attacks[2].command, CMD_SKILL_Q);
	EXPECT_EQ(b.attacks[2].move, move_id(w, "grunt_lunge"));
	EXPECT_FLOAT_EQ(b.attacks[2].range_min, 3.5f);
	EXPECT_FLOAT_EQ(b.attacks[2].range_max, 6.0f);
	EXPECT_FALSE(w.data().kinds[w.data().find_kind("player")].brain.enabled);
	EXPECT_FALSE(w.data().kinds[w.data().find_kind("dummy")].brain.enabled);
}

void brain_block_is_validated() {
	auto load = [](const std::function<void(json &)> &patch, std::string &err) {
		World w;
		EXPECT_TRUE(load_authored_poses(w, err)) << err;
		json actors = authored_actors();
		patch(actors["kinds"]["grunt"]["brain"]);
		if (!w.load_actors(actors.dump(), err)) {
			return false;
		}
		return w.ensure_linked(err);
	};
	std::string err;
	EXPECT_TRUE(load([](json &) {}, err)) << err;
	EXPECT_FALSE(load([](json &b) { b["leash_m"] = 20; }, err));
	EXPECT_NE(err.find("unknown key"), std::string::npos) << err;
	EXPECT_FALSE(load([](json &b) { b["attacks"][0]["cooldown"] = 1; }, err));
	EXPECT_NE(err.find("unknown key"), std::string::npos) << err;
	EXPECT_FALSE(load([](json &b) { b["melee_m"] = 20; }, err)); // beyond sight_m
	EXPECT_FALSE(load([](json &b) { b["roll_every_frames"] = 0; }, err));
	EXPECT_FALSE(load([](json &b) { b["attacks"] = json::array(); }, err));
	EXPECT_FALSE(load([](json &b) { b["attacks"][0]["weight"] = 0; }, err));
	EXPECT_FALSE(load([](json &b) { b["attacks"][0]["range_m"] = json::array({2.0, 1.0}); }, err));
	EXPECT_FALSE(load([](json &b) { b["attacks"][0]["command"] = "KICK"; }, err));
	EXPECT_NE(err.find("unknown command"), std::string::npos) << err;
	EXPECT_FALSE(load([](json &b) { b["attacks"][0]["command"] = "SKILL_R"; }, err)); // the grunt binds none
	EXPECT_NE(err.find("starts from idle"), std::string::npos) << err;
}

} // namespace

// The grunt's brain block from actors.json, and every check on it.
TEST(Brain, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("Brain.BlockLoadsFromActorsJson");
		brain_block_loads_from_actors_json();
	}
	{
		SCOPED_TRACE("Brain.BlockIsValidated");
		brain_block_is_validated();
	}
}

namespace {

void brain_runs_at_a_standing_player_from_eight_metres_and_attacks_in_melee() {
	World w = brain_world(seed_without_lunge());
	face_off(w, 8.0f);
	const BrainDef &b = brain_of(w);
	Real top_speed = 0;
	uint64_t in_melee = 0; // first tick decided with the player within melee_m
	Start s;
	for (int n = 0; n < 300 && s.tick == 0; ++n) {
		const Real d = dist_xz(w, P, G);
		if (in_melee == 0 && d <= b.melee_m) {
			in_melee = w.tick() + 1;
		}
		const std::vector<Event> ev = step1(w);
		if (const Event *e = first(ev, EV_MOVE_START, G)) {
			s.tick = e->tick;
			s.move = e->move;
			s.dist = d;
		}
		top_speed = std::max(top_speed, actor(w, G).walk_mps);
		if (s.tick == 0) {
			EXPECT_EQ(actor(w, G).brain_state, BRAIN_CHASE);
			EXPECT_EQ(actor(w, G).brain_target, P);
		}
	}
	ASSERT_GT(s.tick, 0u) << "it never attacked";
	EXPECT_FLOAT_EQ(top_speed, kind_of(w, G).run_speed) << "it runs";
	ASSERT_NE(s.move, move_id(w, "grunt_lunge"));
	EXPECT_LE(s.dist, b.melee_m);
	EXPECT_GE(s.tick, in_melee);
	EXPECT_LE(s.tick, in_melee + 1) << "the first free tick in melee, or one later after a missed roll";
	EXPECT_EQ(actor(w, G).brain_state, BRAIN_ATTACK);
	// It faces the player as the move starts.
	const Real dx = actor(w, P).pos.x - actor(w, G).pos.x;
	const Real dz = actor(w, P).pos.z - actor(w, G).pos.z;
	const Real d = std::sqrt(dx * dx + dz * dz);
	EXPECT_GT((actor(w, G).face_x * dx + actor(w, G).face_z * dz) / d, 0.99f);
}

void brain_in_melee_each_attack_starts_on_the_first_free_tick_and_never_in_a_recovery() {
	World w = harmless_world();
	face_off(w, 1.5f);
	const int overhead = move_id(w, "grunt_overhead");
	const int lunge = move_id(w, "grunt_lunge");
	std::vector<Start> starts;
	uint32_t rng_before = actor(w, G).rng;
	int overhead_frames = 0; // longest run of overhead frames seen
	int run = 0;
	for (int n = 0; n < 1500; ++n) {
		const Real d = dist_xz(w, P, G);
		EXPECT_LE(d, brain_of(w).melee_m) << "the player is held within melee_m";
		const std::vector<Event> ev = step1(w);
		EXPECT_EQ(count(ev, EV_MOVE_CANCEL, G), 0);
		EXPECT_EQ(count(ev, EV_COMMAND_DROPPED, G), 0) << "every command it sends starts at once";
		EXPECT_EQ(count(ev, EV_COOLDOWN_BLOCKED, G), 0);
		if (const Event *e = first(ev, EV_MOVE_START, G)) {
			starts.push_back(Start{e->tick, e->move, d, actor(w, G).rng});
		}
		run = actor(w, G).move == overhead ? run + 1 : 0;
		overhead_frames = std::max(overhead_frames, run);
		EXPECT_EQ(actor(w, G).hp, kind_of(w, G).max_hp);
	}
	ASSERT_GE(starts.size(), 30u);
	EXPECT_EQ(draws_between(rng_before, starts[0].rng, 64), static_cast<int>(starts[0].tick));
	int exact = 0;
	int late = 0;
	int overheads = 0;
	uint64_t last_overhead = 0;
	for (size_t k = 0; k + 1 < starts.size(); ++k) {
		const Start &a = starts[k];
		const Start &b = starts[k + 1];
		EXPECT_NE(a.move, lunge) << "the lunge is out of range in melee";
		const uint64_t total = static_cast<uint64_t>(w.data().moves[a.move].total());
		ASSERT_GE(b.tick, a.tick + total) << "attack " << k + 1 << " started inside the last one's recovery";
		const uint64_t missed = b.tick - (a.tick + total);
		// One draw per free tick from the first one, none while a move runs: each
		// missed roll costs exactly one tick.
		EXPECT_EQ(draws_between(a.rng, b.rng, 64), static_cast<int>(missed) + 1) << "attack " << k + 1;
		exact += missed == 0;
		late += missed > 0;
		if (a.move == overhead) {
			if (overheads > 0) {
				EXPECT_GE(a.tick - last_overhead, 120u) << "the overhead's cooldown";
			}
			++overheads;
			last_overhead = a.tick;
		}
	}
	EXPECT_GT(exact, 0);
	EXPECT_GT(late, 0);
	EXPECT_GE(overheads, 3);
	EXPECT_EQ(overhead_frames, 100) << "the overhead runs its full 100 frames under the brain";
}

} // namespace

// The approach from 8 m and the melee rhythm: each attack on the first free tick, never in a recovery.
TEST(Brain, RunsInAndAttacksOnTheFirstFreeTick) {
	{
		SCOPED_TRACE("Brain.RunsAtAStandingPlayerFromEightMetresAndAttacksInMelee");
		brain_runs_at_a_standing_player_from_eight_metres_and_attacks_in_melee();
	}
	{
		SCOPED_TRACE("Brain.InMeleeEachAttackStartsOnTheFirstFreeTickAndNeverInARecovery");
		brain_in_melee_each_attack_starts_on_the_first_free_tick_and_never_in_a_recovery();
	}
}

namespace {

void brain_first_melee_attack_is_the_slash_two_thirds_of_the_time() {
	const int slash_id = move_id(brain_world(), "grunt_slash");
	const int overhead_id = move_id(brain_world(), "grunt_overhead");
	int slash = 0;
	int overhead = 0;
	int other = 0;
	for (uint32_t seed = 1; seed <= 200; ++seed) {
		World w = brain_world(seed);
		face_off(w, 1.5f);
		const Start s = first_start(w, 30);
		ASSERT_GT(s.tick, 0u) << "seed " << seed;
		slash += s.move == slash_id;
		overhead += s.move == overhead_id;
		other += s.move != slash_id && s.move != overhead_id;
	}
	EXPECT_EQ(other, 0);
	EXPECT_GE(slash, 113);
	EXPECT_LE(slash, 153);
	EXPECT_EQ(slash + overhead, 200);
}

void brain_lunge_only_between_three_and_a_half_and_six_metres_on_about_a_third_of_approaches() {
	const int lunge_id = move_id(brain_world(), "grunt_lunge");
	int lunges = 0;
	for (uint32_t seed = 1; seed <= 200; ++seed) {
		World w = brain_world(seed);
		face_off(w, 8.0f);
		const Start s = first_start(w, 300);
		ASSERT_GT(s.tick, 0u) << "seed " << seed;
		if (s.move == lunge_id) {
			++lunges;
			EXPECT_GE(s.dist, 3.5f) << "seed " << seed;
			EXPECT_LE(s.dist, 6.0f) << "seed " << seed;
		} else {
			EXPECT_LE(s.dist, brain_of(w).melee_m) << "seed " << seed;
		}
	}
	EXPECT_GE(lunges, 40);
	EXPECT_LE(lunges, 100);
}

} // namespace

// The rolls over 200 seeds: the slash two times in three, the lunge only between 3.5 and 6 m on about a third of approaches.
TEST(Brain, TheRollsFollowTheWeightsAndRangesOverSeeds) {
	{
		SCOPED_TRACE("Brain.FirstMeleeAttackIsTheSlashTwoThirdsOfTheTime");
		brain_first_melee_attack_is_the_slash_two_thirds_of_the_time();
	}
	{
		SCOPED_TRACE("Brain.LungeOnlyBetweenThreeAndAHalfAndSixMetresOnAboutAThirdOfApproaches");
		brain_lunge_only_between_three_and_a_half_and_six_metres_on_about_a_third_of_approaches();
	}
}

namespace {

void brain_never_starts_an_attack_on_a_downed_player() {
	World w = brain_world();
	// The knockdown flies 1.5 m (#426): lying 200 frames (120 for a player) gives the
	// grunt time to come in and wait.
	json reactions = json::parse(read_text(poses_path("reactions.json")));
	reactions["reactions"]["knockdown"]["down_frames"] = 200;
	std::string err;
	ASSERT_TRUE(w.load_reactions(reactions.dump(), err)) << err;
	face_off(w, 3.0f);
	force(w, P, "knockdown"); // knocked back, away from the grunt
	bool was_down = false;
	bool waited_in_melee = false;
	uint64_t up = 0;  // the tick the player's control came back
	uint64_t next = 0; // the grunt's first attack after it
	for (int n = 0; n < 400 && next == 0; ++n) {
		const bool down = downed(actor(w, P));
		const Real d = dist_xz(w, P, G);
		const std::vector<Event> ev = step1(w);
		was_down = was_down || down;
		if (down) {
			EXPECT_EQ(count(ev, EV_MOVE_START, G), 0) << "tick " << w.tick();
			waited_in_melee = waited_in_melee || (d <= brain_of(w).melee_m && actor(w, G).walk_mps == 0);
		}
		if (const Event *e = first(ev, EV_REACTION_END, P)) {
			up = e->tick;
		}
		if (up > 0 && first(ev, EV_MOVE_START, G) != nullptr) {
			next = w.tick();
		}
	}
	ASSERT_TRUE(was_down);
	EXPECT_TRUE(waited_in_melee) << "it stands within melee_m and waits";
	ASSERT_GT(up, 0u);
	EXPECT_GT(next, 0u) << "it attacks again once the player is up";
	EXPECT_LE(next, up + 2);
}

// #632: the get-up has no hurtbox (#587, getup_invulnerable), so a grunt waiting next to the player starts no swing
// on any get-up tick (one would only miss), and swings on its first free tick once the player's control is back.
void brain_waits_out_an_unhittable_get_up_next_to_the_player() {
	World w = brain_world();
	json reactions = json::parse(read_text(poses_path("reactions.json")));
	reactions["reactions"]["knockdown"]["down_frames"] = 200; // time to walk in from the 1.5 m flight and wait
	std::string err;
	ASSERT_TRUE(w.load_reactions(reactions.dump(), err)) << err;
	ASSERT_TRUE(reaction_def(w, "knockdown").getup_invulnerable);
	const int getup = reaction_def(w, "knockdown").getup_frames;
	ASSERT_GT(getup, 0);
	face_off(w, 3.0f);
	force(w, P, "knockdown");
	int getup_ticks = 0;
	bool in_melee_at_getup = false;
	uint64_t up = 0;
	uint64_t next = 0;
	for (int n = 0; n < 400 && next == 0; ++n) {
		const bool getting_up = actor(w, P).react_phase == RP_GETUP;
		if (getting_up && getup_ticks == 0) {
			in_melee_at_getup = dist_xz(w, P, G) <= brain_of(w).melee_m;
		}
		const std::vector<Event> ev = step1(w);
		if (getting_up) {
			++getup_ticks;
			EXPECT_EQ(count(ev, EV_MOVE_START, G), 0) << "a swing at an unhittable get-up, tick " << w.tick();
		}
		if (const Event *e = first(ev, EV_REACTION_END, P)) {
			up = e->tick;
		}
		if (const Event *e = first(ev, EV_MOVE_START, G)) {
			EXPECT_GT(up, 0u) << "the grunt swung before the player was up, tick " << e->tick;
			next = e->tick;
		}
	}
	EXPECT_TRUE(in_melee_at_getup) << "it waits within melee_m, next to the player";
	EXPECT_GE(getup_ticks, getup) << "the whole get-up was seen";
	ASSERT_GT(up, 0u);
	ASSERT_GT(next, 0u) << "it attacks once the player is up";
	EXPECT_LE(next, up + 2);
}

void brain_stands_still_and_sends_nothing_with_the_player_kod() {
	World w = brain_world(0, [](json &a) {
		a["kinds"]["player"]["max_hp"] = 1;
		a["kinds"]["player"].erase("death"); // stays down
	});
	face_off(w, 1.5f);
	uint64_t ko = 0;
	for (int n = 0; n < 200 && ko == 0; ++n) {
		if (const Event *e = first(step1(w), EV_KO, P)) {
			ko = e->tick;
		}
	}
	ASSERT_GT(ko, 0u);
	auto ev = steps(w, 120); // its move and the walk ease out
	const Vec3 at = actor(w, G).pos;
	ev = steps(w, 600);
	EXPECT_EQ(count(ev, EV_MOVE_START, G), 0);
	EXPECT_EQ(count(ev, EV_COMMAND_DROPPED, G), 0);
	EXPECT_EQ(actor(w, G).brain_state, BRAIN_IDLE);
	EXPECT_EQ(actor(w, G).brain_target, -1);
	EXPECT_EQ(actor(w, G).buffer[0].cmd, -1);
	EXPECT_EQ(actor(w, G).in_move_x, 0.0f);
	EXPECT_EQ(actor(w, G).in_move_z, 0.0f);
	EXPECT_EQ(actor(w, G).walk_mps, 0.0f);
	EXPECT_EQ(actor(w, G).pos.x, at.x);
	EXPECT_EQ(actor(w, G).pos.z, at.z);
}

void brain_out_of_sight_it_idles_and_its_input_replaces_script_input() {
	World w = brain_world();
	place(w, P, 0, 8, 0, -1);
	place(w, G, 0, -8, 0, 1); // 16 m: beyond sight_m
	const Vec3 at = actor(w, G).pos;
	std::vector<Event> ev;
	for (int n = 0; n < 60; ++n) {
		hold(w, G, 0, -1);
		press(w, G, CMD_LIGHT);
		const std::vector<Event> e = step1(w);
		ev.insert(ev.end(), e.begin(), e.end());
	}
	EXPECT_EQ(count(ev, EV_MOVE_START, G), 0);
	EXPECT_EQ(actor(w, G).brain_state, BRAIN_IDLE);
	EXPECT_EQ(actor(w, G).pos.x, at.x);
	EXPECT_EQ(actor(w, G).pos.z, at.z);
	// Within sight it chases.
	place(w, P, 0, 4, 0, -1);
	steps(w, 2);
	EXPECT_EQ(actor(w, G).brain_state, BRAIN_CHASE);
	EXPECT_GT(actor(w, G).walk_mps, 0.0f);
}

} // namespace

// No attack on a downed player, a wait through an unhittable get-up, stillness with the player KO'd, idling out of sight.
TEST(Brain, HoldsOffADownedOrKodPlayerAndIdlesOutOfSight) {
	{
		SCOPED_TRACE("Brain.NeverStartsAnAttackOnADownedPlayer");
		brain_never_starts_an_attack_on_a_downed_player();
	}
	{
		SCOPED_TRACE("Brain.WaitsOutAnUnhittableGetUpNextToThePlayer");
		brain_waits_out_an_unhittable_get_up_next_to_the_player();
	}
	{
		SCOPED_TRACE("Brain.StandsStillAndSendsNothingWithThePlayerKod");
		brain_stands_still_and_sends_nothing_with_the_player_kod();
	}
	{
		SCOPED_TRACE("Brain.OutOfSightItIdlesAndItsInputReplacesScriptInput");
		brain_out_of_sight_it_idles_and_its_input_replaces_script_input();
	}
}

// game/tests/scripts/m2b_grunt_fight.json at the game's tempo, as the results panel plays it (#1120), with the
// grunt's shipped 500 health (#588): the player fights the brain to a KO, with one back-dodge punish of an overhead
// (evade 233; the guard break from the Rig v2 roll's cancel lands at 274 since the clean slate took the heavy, #2062),
// then holds the sword chain (#1056) into the grunt; the chain KOs it at 594 (2026-12-03). It respawns its kind's respawn_frames later and fights on to the script's end. (Before #1056 a second test ran it on a
// 1,000-health grunt for the control limit; the sword chain gives control back between swings, so the
// limit is control_test.cpp's.)
SCRIPT_CHECK(Brain, CommittedFightScriptPunishesAnOverheadKosTheGruntAndItRespawns, "m2b_grunt_fight.json") {
	const World &w = r.w;
	ASSERT_EQ(kind_of(w, G).max_hp, 500);
	r.run_to_end();
	const std::vector<Event> &ev = r.ev;
	const Event *evade = first(ev, EV_EVADE, P);
	ASSERT_NE(evade, nullptr);
	EXPECT_EQ(evade->tick, 233u) << "2026-12-03: the longer flinches (was 228)";
	EXPECT_EQ(evade->move, move_id(w, "grunt_overhead"));
	const Event *punish = nullptr;
	for (const Event &e : ev) {
		if (e.type == EV_HIT && e.actor == P && e.move == move_id(w, "guard_break")) {
			punish = &e;
		}
	}
	ASSERT_NE(punish, nullptr);
	EXPECT_EQ(punish->tick, 274u);
	EXPECT_EQ(punish->reaction, reaction_id(w, "stun")); // Guard Break stuns since #2212
	const Event *ko = first(ev, EV_KO, G);
	ASSERT_NE(ko, nullptr);
	EXPECT_EQ(ko->tick, 594u) << "2026-12-03: the grunt flinches four in a row, 16 frames each (was 600)";
	const Event *back = first(ev, EV_RESPAWN, G);
	ASSERT_NE(back, nullptr);
	EXPECT_EQ(back->tick, ko->tick + static_cast<uint64_t>(kind_of(w, G).respawn_frames));
	EXPECT_EQ(count(ev, EV_KO, P), 0);
	EXPECT_EQ(actor(w, P).stats.hits_landed, 10);
	EXPECT_EQ(actor(w, G).stats.hits_landed, 4) << "#2212: the stun holds it 120 ticks (6 on 2026-12-03, 8 before)";
	EXPECT_EQ(actor(w, P).stats.damage_taken, 110) << "#2212 (120 on 2026-12-03, 160 before)";
	const Event *last = nullptr;
	for (const Event &e : ev) {
		if (e.type == EV_HIT && e.actor == G) {
			last = &e;
		}
	}
	ASSERT_NE(last, nullptr);
	EXPECT_GT(last->tick, back->tick) << "the respawned grunt's attack lands";
	EXPECT_EQ(last->move, move_id(w, "grunt_overhead")) << "the respawned grunt's last hit is an overhead (a slash before #2212)";
}
