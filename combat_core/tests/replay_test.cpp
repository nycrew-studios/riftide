// Determinism: identical inputs give identical checksums, over 10,000 ticks,
// across worlds and across a snapshot hand-off; every committed script matches
// its committed checksum (the same check replay-all and tests/run.gd make).
#include "repo_dir.h"
#include "script_checks.h"
#include "test_util.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <set>

using namespace combat;
using namespace combat::test;

namespace {

// Small deterministic generator (no <random>: its distributions are not
// specified bit for bit across standard libraries).
struct Lcg {
	uint64_t s;
	uint32_t next() {
		s = s * 6364136223846793005ULL + 1442695040888963407ULL;
		return static_cast<uint32_t>(s >> 33);
	}
	Real unit() { return Real(next() % 2001) / Real(1000) - Real(1); } // [-1, 1] in 0.001 steps
};

// Two players fighting next to the dummy: each camera looks at the other
// player, the move vector is random but leans forward, commands are random.
void feed(World &w, Lcg &rng, uint64_t tick) {
	for (int a = 0; a < 2; ++a) {
		if (rng.next() % 8 == 0) {
			// Draw into locals: argument evaluation order is unspecified.
			const Real x = rng.unit() * Real(0.25);
			const Real z = (rng.unit() + Real(1)) * Real(-0.5); // [-1, 0]: toward the camera's target
			const ActorState &me = w.state().actors[a];
			const ActorState &other = w.state().actors[1 - a];
			const Real yaw = static_cast<Real>(std::atan2(-(other.pos.x - me.pos.x), -(other.pos.z - me.pos.z)));
			w.set_move_input(a, tick, x, z, yaw);
		}
		if (rng.next() % 3 == 0) {
			// Lean on LIGHT so combos and juggles happen; any command up to JUMP can
			// appear. The left-mouse hold (#157) stays out, so this seed's fight
			// (and its juggle and evade expectations) is the same as before it. Three
			// presses in four are LIGHT: a queued dodge or roll cuts the next windup it
			// meets (#1585), and at one in two the queued fight barely swung.
			constexpr uint32_t kDrawn = CMD_JUMP + 1;
			const uint32_t r = rng.next() % (4 * kDrawn);
			w.push_command(a, tick, r < kDrawn ? static_cast<int>(r) : CMD_LIGHT);
		}
	}
}

// The fight's worlds: queue on or off, and the players respawn 2 s after a KO
// (#208), so a KO does not end the fight and respawns replay too.
// The two players on squads 1 and 2 (#586), so they fight.
World fight_world(bool queued, const std::vector<std::string> &kinds) {
	World w = make_custom_world({}, [&](json &a) {
		for (auto it = a["kinds"].begin(); it != a["kinds"].end(); ++it) {
			if (it->contains("base")) {
				continue; // #214: it inherits its base kind's input
			}
			(*it)["input"]["queue_abilities"] = queued;
		}
		a["kinds"]["player"]["death"] = json{{"respawn_frames", 120}}; }, kinds);
	if (w.state().actor_count > D) {
		set_team(w, D, 2);
	}
	return w;
}

} // namespace

// Two random fights: ability queuing on (the default) and off (#135).
class RandomFight : public ::testing::TestWithParam<bool> {};

TEST_P(RandomFight, TenThousandTicksAreDeterministic) {
	const bool queued = GetParam();
	const std::vector<std::string> kinds = {"player", "player", "dummy"};
	World a = fight_world(queued, kinds);
	World b = fight_world(queued, kinds);
	Lcg ra{42};
	Lcg rb{42};
	State mid;
	uint64_t hits = 0;
	uint64_t juggles = 0;
	uint64_t evades = 0;
	for (uint64_t t = 1; t <= 10000; ++t) {
		feed(a, ra, t);
		feed(b, rb, t);
		a.step();
		b.step();
		for (const Event &e : a.drain_events()) {
			hits += e.type == EV_HIT;
			juggles += e.type == EV_HIT && e.detail == HIT_JUGGLE;
			evades += e.type == EV_EVADE;
		}
		b.drain_events();
		if (t % 500 == 0) {
			ASSERT_EQ(a.checksum(), b.checksum()) << "diverged by tick " << t;
		}
		if (t == 5000) {
			mid = a.snapshot();
		}
	}
	EXPECT_EQ(a.checksum(), b.checksum());
	EXPECT_GT(hits, 100u) << "the random fight should actually fight";
	// Grounded New World Sword & Shield kit has no air-juggle chains, so juggles stay 0.
	EXPECT_EQ(juggles, 0u);
	EXPECT_GT(evades, 0u);

	// Hand the mid-point state to a third world and replay the second half.
	World c = fight_world(queued, {});
	c.restore(mid);
	Lcg rc{42};
	for (uint64_t t = 1; t <= 5000; ++t) {
		feed(c, rc, 0); // advance the generator identically; tick 0 inputs are rejected
	}
	for (uint64_t t = 5001; t <= 10000; ++t) {
		feed(c, rc, t);
		c.step();
	}
	EXPECT_EQ(c.checksum(), a.checksum());
}

INSTANTIATE_TEST_SUITE_P(Replay, RandomFight, ::testing::Values(true, false),
		[](const ::testing::TestParamInfo<bool> &i) { return i.param ? std::string("Queued") : std::string("Unqueued"); });

namespace {

constexpr int kScriptGroups = 8; // the runner's cases: the scripts dealt round-robin, so the slow ones spread

// Every committed script, sorted; with COMBAT_SCRIPTS set, only the names that contain it (to run one script's checks:
// COMBAT_SCRIPTS=raid_down_bleed build/core/combat_core_tests --gtest_filter='Replay/CommittedScripts*').
std::vector<std::string> committed_scripts() {
	const char *only = std::getenv("COMBAT_SCRIPTS");
	std::vector<std::string> out;
	for (const auto &f : std::filesystem::directory_iterator(repo_dir::scripts())) {
		const std::string name = f.path().filename().string();
		if (f.path().extension() == ".json" && (only == nullptr || name.find(only) != std::string::npos)) {
			out.push_back(name);
		}
	}
	std::sort(out.begin(), out.end());
	return out;
}

// One committed script as combat_replay runs it (the game's data at its real tempo, the script's level, moves and
// kinds, its spawns): run once for each of its checks (script_checks.h), or once when it has none, and its checksums
// verified at the end. A script without a checksum or a check (a feel-check input) is only parsed.
void run_committed(const std::string &name) {
	SCOPED_TRACE(name);
	Script s;
	std::string err;
	if (!parse_script(read_text(repo_dir::scripts() + "/" + name), s, err)) {
		ADD_FAILURE() << name << " does not parse: " << err;
		return;
	}
	const auto checks = script_checks().find(name);
	const bool checked = checks != script_checks().end();
	if (!checked && s.expect_checksum.empty() && s.expect_raid_checksum.empty() && s.expect_traversal_checksum.empty()) {
		return;
	}
	World start;
	if (!load_real_poses(start, err) || !load_script_level(start, s, repo_dir::repo(), err) ||
			!spawn_script(start, s, err)) {
		ADD_FAILURE() << name << ": " << err;
		return;
	}
	const std::vector<ScriptCheck> none = {ScriptCheck{"checksums only", nullptr}};
	for (const ScriptCheck &c : checked ? checks->second : none) {
		SCOPED_TRACE(c.name);
		ScriptRun r{s, start, {}, {}};
		if (c.fn != nullptr) {
			c.fn(r);
		}
		r.run_to_end();
		EXPECT_TRUE(verify_script_checksums(r.w, s, err)) << name << ": " << err;
	}
}

} // namespace

// Every committed script parses, each with a checksum or a check runs once (once per check), and its checksums match:
// the same check replay-all and determinism-check make. A failure names the script and the check.
class CommittedScripts : public ::testing::TestWithParam<int> {};

TEST_P(CommittedScripts, MatchTheirChecksumsAndPassTheirChecks) {
	const std::vector<std::string> names = committed_scripts();
	for (size_t i = static_cast<size_t>(GetParam()); i < names.size(); i += kScriptGroups) {
		run_committed(names[i]);
	}
}

INSTANTIATE_TEST_SUITE_P(Replay, CommittedScripts, ::testing::Range(0, kScriptGroups));

// Every check names a committed script, and no two checks share a name (as gtest refuses two TESTs with one name).
TEST(Replay, EveryScriptCheckNamesACommittedScript) {
	if (std::getenv("COMBAT_SCRIPTS") != nullptr) {
		GTEST_SKIP() << "COMBAT_SCRIPTS narrows the scripts";
	}
	const std::vector<std::string> names = committed_scripts();
	std::set<std::string> seen;
	for (const auto &[script, checks] : script_checks()) {
		EXPECT_TRUE(std::binary_search(names.begin(), names.end(), script)) << checks.front().name << ": " << script;
		for (const ScriptCheck &c : checks) {
			EXPECT_TRUE(seen.insert(c.name).second) << "two checks named " << c.name;
		}
	}
}

// Fluid combat (#68-#70): the chain loops and chains back into lights, a held
// direction steers the first light in startup and walks out of the last one.
SCRIPT_CHECK(Replay, FluidWalkout, "m2b_fluid_walkout.json") {
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	Real yaw_at[4] = {};
	uint64_t last_frozen = 0;
	int light2_starts = 0;
	while (r.step()) {
		for (const Event &e : r.last) {
			if (e.type == EV_MOVE_START && e.actor == P && e.move == move_id(w, "light_2")) {
				++light2_starts;
			}
		}
		last_frozen += light2_starts == 2 && actor(w, P).move == move_id(w, "light_2") && !actor(w, P).frame_advanced;
		// #155: the walk-in and sidestep take 38 ticks longer (ease up, slide to a stop).
		if (w.tick() >= 107 && w.tick() <= 110) {
			yaw_at[w.tick() - 107] = std::atan2(actor(w, P).face_x, -actor(w, P).face_z) * Real(180) / kPi;
		}
	}
	// Camera-facing light_1 holds the camera's 0 yaw while A is held.
	const Real cap = move_def(w, "light_1").steer.max_deg_per_frame;
	EXPECT_NEAR(yaw_at[0], 0.0f, 1e-4f);
	EXPECT_NEAR(yaw_at[1], -cap, 1e-3f);
	EXPECT_NEAR(yaw_at[3], -3 * cap, 1e-3f);
	std::vector<std::string> started;
	uint64_t last_start = 0;
	for (const Event &e : ev) {
		if (e.type == EV_MOVE_START && e.actor == P) {
			started.push_back(w.data().moves[e.move].name);
			last_start = e.tick;
		}
	}
	// The 3-hit New World Sword & Shield loop: light_1 -> light_2 -> light_3 -> light_1 -> light_2.
	EXPECT_EQ(started, (std::vector<std::string>{"light_1", "light_2", "light_3", "light_1", "light_2"}));
	const Event *out = first(ev, EV_MOVE_CANCEL, P);
	ASSERT_NE(out, nullptr);
	int last_hits = 0;
	for (const Event &e : of_type(ev, EV_HIT)) {
		last_hits += e.actor == P && e.move == move_id(w, "light_2") && e.tick >= last_start;
	}
	// The second light_2 lands and D held walks out of it on its move_cancel frame, plus hit-stop frozen ticks.
	ASSERT_EQ(last_hits, 1);
	EXPECT_GT(last_frozen, 0u);
	EXPECT_EQ(out->tick, last_start + static_cast<uint64_t>(move_def(w, "light_2").move_cancel) - 1 + last_frozen);
	EXPECT_EQ(out->value, move_def(w, "light_2").move_cancel);
	EXPECT_EQ(w.phase(P), PHASE_IDLE);
}

// Momentum (#71): run speed carries into a light, then the eased gap closer.
SCRIPT_CHECK(Replay, Momentum, "m2b_momentum.json") {
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	// #155: W is held from tick 28 (the Rig v2 sandbox's 5.2 m/s from its 9th, #2039), LIGHT on tick 76.
	Real z75 = 0;
	Real z76 = 0;
	Real carry = 0;
	while (r.step()) {
		if (w.tick() == 75) {
			z75 = actor(w, P).pos.z;
		}
		if (w.tick() == 76) {
			z76 = actor(w, P).pos.z;
			carry = actor(w, P).carry_mps;
		}
	}
	const ActorKindDef &kd = w.data().kinds[w.data().find_kind("player")];
	const MoveDef &l1 = move_def(w, "light_1");
	const Real carried = kd.run_speed * l1.carry.fraction;
	EXPECT_NEAR(carry, carried, 1e-5f);
	Real own = 0; // light_1's root motion on frame 1 (#1585: its step starts there)
	for (const RootMotionDef &rm : l1.root_motion) {
		if (rm.frames.contains(1)) {
			ASSERT_EQ(rm.ease, Ease::Linear);
			own += rm.forward / Real(rm.frames.length());
		}
	}
	Real expected_mps = carried;
	if (l1.cast_walk_permille > 0) {
		const Real target = kd.run_speed * Real(l1.cast_walk_permille) * Real(0.001);
		const Real cw = std::max(target, kd.run_speed - kd.decel_mps2 * kDt);
		expected_mps = std::max(expected_mps, cw);
	}
	EXPECT_NEAR(z75 - z76, expected_mps / Real(60) + own, 1e-5f) << "frame 1 of light_1 keeps moving smoothly";
	const std::vector<Event> hits = of_type(ev, EV_HIT);
	ASSERT_EQ(hits.size(), 3u);
	const int first_active = move_def(w, "light_1").hitboxes[0].frames.first; // 7, 9 at tempo 0.75 (#495)
	EXPECT_EQ(hits[0].tick, static_cast<uint64_t>(75 + first_active));
	EXPECT_EQ(hits[0].hit.frame, first_active);
	EXPECT_EQ(hits[2].move, move_id(w, "gap_closer"));
}

namespace {

struct MoveStart {
	int move = -1;
	uint64_t tick = 0;
	int from = -1;      // the move it cancelled (-1: from standing)
	int from_frame = 0; // the frame that move reached on the start tick
	Real carry = 0;
	Real first_step = 0; // metres moved on the start tick
};

// Runs a script; the player's move starts, every hit, and the player's step on
// the tick its move `move` plays frame `frame` (0 when it never does).
std::vector<MoveStart> run_starts(const Script &s, std::vector<Event> &hits, int move = -1, int frame = 0,
		Real *step = nullptr) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	for (const std::string &k : s.spawn) {
		EXPECT_GE(w.spawn(k), 0);
	}
	std::vector<MoveStart> out;
	while (w.tick() < s.ticks) {
		const ActorState before = actor(w, P);
		apply_script_tick(w, s, w.tick() + 1);
		w.step();
		const ActorState &a = actor(w, P);
		for (const Event &e : w.drain_events()) {
			if (e.type == EV_MOVE_START && e.actor == P) {
				out.push_back({e.move, e.tick, before.move, before.move >= 0 ? before.move_frame + 1 : 0, a.carry_mps,
						dist_xz(a.pos, before.pos)});
			} else if (e.type == EV_HIT) {
				hits.push_back(e);
			}
		}
		if (step != nullptr && a.move == move && a.move_frame == frame && a.frame_advanced) {
			*step = dist_xz(a.pos, before.pos);
		}
	}
	return out;
}

Script parse_inline(const char *text) {
	Script s;
	std::string err;
	EXPECT_TRUE(parse_script(text, s, err)) << err;
	return s;
}

} // namespace

// Chain momentum (#256): a light cancelled into the next carries the running
// light's step on the cancel tick (its root motion plus its own carry on that
// frame, which it never plays), times the new light's carry fraction, decaying
// over its carry frames as a walk's carry does (#71). Since #471 a light's root
// motion ends before its cancel window, so from standing that step is 0 and the
// chain carries nothing (tools/animgen/tests/test_cancel_step.py guards the
// rule; Momentum.ADodgeCarriesIntoALightOnlyWhileItsDashMoves keeps a carried
// cancel covered). r15_light_carry.json holds
// left mouse from tick 1, 6 m from the dummy (hold to repeat, #157): light_1
// starts from standing and carries nothing, light_2 starts on light_1's first
// cancel frame, light_3 on light_2's. The steps they would have taken there come
// from runs where nothing cancels them: light_1 alone, and light_1 then light_2
// (a second press, queued to the same tick the hold starts it) played out.
TEST(Replay, CommittedLightCarry) {
	const Script s = load_script("r15_light_carry.json");
	std::vector<Event> hits;
	const std::vector<MoveStart> starts = run_starts(s, hits);
	World w = make_world();
	const int l1 = move_id(w, "light_1");
	const int l2 = move_id(w, "light_2");
	const int l3 = move_id(w, "light_3");
	ASSERT_GE(starts.size(), 4u);
	ASSERT_EQ(starts[0].move, l1);
	EXPECT_EQ(starts[0].from, -1);
	EXPECT_EQ(starts[0].carry, 0.0f) << "from standing: nothing to carry";
	ASSERT_EQ(starts[1].move, l2);
	ASSERT_EQ(starts[1].from, l1);
	ASSERT_EQ(starts[2].move, l3);
	ASSERT_EQ(starts[2].from, l2);
	ASSERT_FALSE(hits.empty());
	EXPECT_GT(hits[0].tick, starts[2].tick) << "the carried starts meet no dummy (no hit-stop, no pushbox)";

	std::vector<Event> none;
	Real l1_step = 0;
	run_starts(parse_inline(R"({"ticks": 40, "inputs": [{"tick": 1, "actor": 0, "commands": ["LIGHT"]}]})"), none, l1,
			starts[1].from_frame, &l1_step);
	Real l2_step = 0;
	const std::vector<MoveStart> ref = run_starts(parse_inline(R"({"ticks": 60, "inputs": [
			{"tick": 1, "actor": 0, "commands": ["LIGHT"]}, {"tick": 2, "actor": 0, "commands": ["LIGHT"]}]})"),
			none, l2, starts[2].from_frame, &l2_step);
	ASSERT_GE(ref.size(), 2u);
	ASSERT_EQ(ref[1].tick, starts[1].tick) << "the queued press starts light_2 where the hold does";
	EXPECT_EQ(l1_step, 0.0f) << "light_1's travel ends before its first cancel frame (#471)";
	EXPECT_EQ(l2_step, 0.0f) << "light_2's travel ends before its first cancel frame (#471)";

	const Real carried2 = l1_step / kDt * move_def(w, "light_2").carry.fraction;
	const Real carried3 = l2_step / kDt * move_def(w, "light_3").carry.fraction;
	EXPECT_NEAR(starts[1].carry, carried2, 1e-4f);
	EXPECT_NEAR(starts[2].carry, carried3, 1e-4f);
	// The Rig v2 lights' root motion (#2039) starts on frame 1, so light_2's first tick moves by its own step (a
	// linear segment's share, forward and right) on a carry of 0.
	Real fwd = 0;
	Real right = 0;
	for (const RootMotionDef &rm : move_def(w, "light_2").root_motion) {
		if (rm.frames.contains(1)) {
			ASSERT_EQ(rm.ease, Ease::Linear);
			fwd += rm.forward / Real(rm.frames.length());
			right += rm.right / Real(rm.frames.length());
		}
	}
	EXPECT_EQ(carried2, 0.0f);
	EXPECT_NEAR(starts[1].first_step, std::sqrt(fwd * fwd + right * right), 1e-5f);
	EXPECT_EQ(carried3, 0.0f);
}

// Attack facing (Pablo 2026-11-30, as #1585; #2062's held keys replaced): a sword attack faces the camera's yaw on its
// first frame (the aim yaw, facing "aim"), with or without a key held, and holds it while the camera turns on; no key
// steers it once it runs. Case 1: the camera 90 deg left, nothing held: Light 1 faces -X (-90); case 2: A held, the
// camera ahead: Light 1 faces -Z (0), not A; case 3: each link takes the camera at its start: Light 1 -Z (0), Light 2
// -X (-90, the camera turned), Light 3 -Z (0); case 4: the dodge goes A (-X).
SCRIPT_CHECK(Replay, FacingKeys, "m2b_facing_keys.json") {
	const Script &s = r.s;
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	Real yaw_at[400] = {};
	int move_at[400] = {};
	ASSERT_LT(s.ticks, 400u);
	while (r.step()) {
		yaw_at[w.tick()] = std::atan2(actor(w, P).face_x, -actor(w, P).face_z) * Real(180) / kPi;
		move_at[w.tick()] = actor(w, P).move;
	}
	std::vector<Event> starts;
	for (const Event &e : of_type(ev, EV_MOVE_START)) {
		if (e.actor == P) {
			starts.push_back(e);
		}
	}
	const int l1 = move_id(w, "light_1");
	const int l2 = move_id(w, "light_2");
	const int l3 = move_id(w, "light_3");
	const int dodge = move_id(w, "dodge");
	ASSERT_EQ(starts.size(), 6u);
	const int moves[] = {l1, l1, l1, l2, l3, dodge};
	const Real facing[] = {-90, 0, 0, -90, 0, -90};
	for (size_t k = 0; k < starts.size(); ++k) {
		SCOPED_TRACE(testing::Message() << "move start " << k << " at tick " << starts[k].tick);
		EXPECT_EQ(starts[k].move, moves[k]);
		for (uint64_t t = starts[k].tick; t <= static_cast<uint64_t>(s.ticks) && move_at[t] == moves[k]; ++t) {
			if (k + 1 < starts.size() && t >= starts[k + 1].tick) {
				break;
			}
			EXPECT_NEAR(yaw_at[t], facing[k], 1e-3f) << "the facing holds through the move at tick " << t;
		}
	}
}

// Jump (#96, #118): standing, running (released and held), from a walk-out
// window, a buffered dodge on the touchdown; the Rig v2 jump (#2039): 1.12 m apex, 41 ticks in the air.
SCRIPT_CHECK(Replay, Jump, "m2b_jump.json") {
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	Real max_y = 0;
	while (r.step()) {
		max_y = std::max(max_y, actor(w, P).pos.y);
	}
	const std::vector<Event> jumps = of_type(ev, EV_JUMP);
	const std::vector<Event> lands = of_type(ev, EV_JUMP_LAND);
	ASSERT_EQ(jumps.size(), 4u);
	ASSERT_EQ(lands.size(), 4u);
	EXPECT_EQ(jumps[0].value, 0) << "standing";
	EXPECT_EQ(jumps[1].value, 4430) << "running: the run speed in mm/s (the 9CG run, 4.43 m/s, #2059)";
	EXPECT_EQ(jumps[3].value, 0) << "out of light_1's walk-out window";
	const MoveDef &jd = move_def(w, "jump");
	const int air_ticks = jd.active + 1;
	ASSERT_GT(jd.jump.gravity_mps2, 0.0f) << "the jump's own gravity (#2039)";
	const Real want_apex = jd.jump.takeoff_mps * jd.jump.takeoff_mps / (2 * jd.jump.gravity_mps2);
	for (const Event &l : lands) {
		EXPECT_EQ(l.value, air_ticks);
	}
	for (size_t k = 0; k < jumps.size(); ++k) {
		EXPECT_EQ(lands[k].tick - jumps[k].tick + 1, static_cast<uint64_t>(air_ticks))
				<< "jump " << k << ": take-off tick to touchdown tick";
	}
	EXPECT_NEAR(max_y, want_apex, 0.005f);
	const Event *out = first(ev, EV_MOVE_CANCEL, P);
	ASSERT_NE(out, nullptr);
	EXPECT_EQ(out->value, move_def(w, "jump").move_cancel) << "the held run walks out of the landing";
	const Event last = of_type(ev, EV_MOVE_START).back();
	EXPECT_EQ(last.move, move_id(w, "dodge"));
	EXPECT_EQ(last.tick, lands[3].tick) << "the dodge pressed in the air starts on the touchdown";
}

SCRIPT_CHECK(Replay, TheSwordJuggleReachesTheLimitAndThePlungeIsArmor, "juggle.json") {
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	int lifting_hits = 0;
	for (Real vy_before = actor(w, D).vel.y; r.step(); vy_before = actor(w, D).vel.y) {
		for (const Event &e : r.last) {
			if (e.type == EV_HIT && e.detail == HIT_JUGGLE && actor(w, D).vel.y > vy_before) {
				++lifting_hits;
			}
		}
	}
	int juggle = 0;
	int armor = 0;
	for (const Event &e : ev) {
		juggle += e.type == EV_HIT && e.detail == HIT_JUGGLE;
		armor += e.type == EV_HIT && e.detail == HIT_ARMOR && e.move == move_id(w, "air_plunge");
	}
	// Grounded New World Sword & Shield kit: the old juggle script's SKILL_R (Shield Rush) staggers (stuns since #2212) instead of
	// launching, and jumping + clicking never triggers anime air-juggle chains or plunges. The heavy after the landing
	// left with the heavy (P1a, #1940): 7 hits -> 6, and the dummy's last reaction now ends inside the run.
	EXPECT_EQ(count(ev, EV_HIT), 6);
	EXPECT_EQ(juggle, 0) << "no anime air-juggle hits on the grounded Sword & Shield kit";
	EXPECT_EQ(lifting_hits, 0);
	EXPECT_EQ(armor, 0) << "no air_plunge triggered from a jump";
	EXPECT_EQ(count(ev, EV_LAND, D), 0);
	// The flinch's 16 frames (2026-12-03, was 12): the last reaction now runs past the script's end. #2212: Shield
	// Rush stuns (90 frames), so one reaction fewer ends inside the run.
	EXPECT_EQ(count(ev, EV_REACTION_END, D), 4);
}

TEST(Replay, ScriptEntriesMergePerTickAndKeepContinuousInput) {
	Script s;
	std::string err;
	ASSERT_TRUE(parse_script(R"({"inputs":[
		{"tick": 2, "actor": 0, "yaw": 1.5},
		{"tick": 2, "actor": 0, "move": [0, -1]},
		{"tick": 2, "actor": 0, "commands": ["DODGE_LEFT"]},
		{"tick": 5, "actor": 0, "move": [0, 0]}
	]})",
			s, err))
			<< err;
	EXPECT_EQ(s.spawn, (std::vector<std::string>{"player", "dummy"}));
	EXPECT_EQ(s.ticks, 125u);
	World w = make_world();
	run_script(w, s, err);
	// Entries merged: yaw 1.5 and the move vector both applied on tick 2, and
	// the yaw persisted when tick 5 only changed the move vector.
	EXPECT_FLOAT_EQ(actor(w, P).in_yaw, 1.5f);
	EXPECT_EQ(actor(w, P).stats.dodges, 1);
}

TEST(Replay, ScriptErrorsAreReported) {
	Script s;
	std::string err;
	EXPECT_FALSE(parse_script(R"({"inputs":[{"tick": 1, "commands": ["PUNCH"]}]})", s, err));
	EXPECT_NE(err.find("unknown command"), std::string::npos) << err;
	EXPECT_FALSE(parse_script(R"({"inputs":[{"tick": 0}]})", s, err));
	EXPECT_FALSE(parse_script(R"({"input":[]})", s, err));
}

// Movement weight (#155): the start/stop and A, D, A, D scripts the movies use.
// Per tick: the speed walked, the facing and the phase.
namespace {

struct WalkTrace {
	std::vector<Real> v, fx, fz, x, stamina;
	std::vector<int> phase, held, move;
};

WalkTrace trace(ScriptRun &r) {
	WalkTrace tr;
	const World &w = r.w;
	tr.v.push_back(0);
	tr.fx.push_back(0);
	tr.fz.push_back(-1);
	tr.x.push_back(0);
	tr.stamina.push_back(0);
	tr.phase.push_back(PHASE_IDLE);
	tr.held.push_back(0);
	tr.move.push_back(-1);
	while (r.step()) {
		tr.v.push_back(actor(w, P).walk_mps);
		tr.fx.push_back(actor(w, P).face_x);
		tr.fz.push_back(actor(w, P).face_z);
		tr.x.push_back(actor(w, P).pos.x);
		tr.stamina.push_back(actor(w, P).stamina);
		tr.phase.push_back(w.phase(P));
		tr.held.push_back(actor(w, P).held);
		tr.move.push_back(actor(w, P).move);
	}
	return tr;
}

} // namespace

SCRIPT_CHECK(Replay, MoveStartStop, "m2b_move_start_stop.json") {
	const WalkTrace tr = trace(r);
	ASSERT_EQ(tr.v.size(), 241u);
	// W from tick 31: 0.633 m/s more each tick (38 m/s^2), full speed (4.43, the 9CG run, #2059) on tick 37.
	for (int t = 31; t <= 36; ++t) {
		EXPECT_NEAR(tr.v[t], 38.0f / 60.0f * Real(t - 30), 2e-3f) << "tick " << t;
	}
	EXPECT_EQ(tr.v[37], 4.43f);
	// Released on tick 71: five ticks slowing (48 m/s^2), standing on tick 76.
	for (int t = 31; t <= 75; ++t) {
		EXPECT_EQ(tr.phase[t], PHASE_WALK) << "tick " << t;
	}
	EXPECT_NEAR(tr.v[75], 0.43f, 2e-3f);
	EXPECT_EQ(tr.phase[76], PHASE_IDLE);
	// A 6-tick tap peaks at 3.8 m/s and stands on tick 121.
	EXPECT_NEAR(*std::max_element(tr.v.begin() + 111, tr.v.begin() + 121), 3.8f, 2e-3f);
	EXPECT_EQ(tr.phase[120], PHASE_WALK);
	EXPECT_EQ(tr.phase[121], PHASE_IDLE);
	// S from standing turns at once.
	EXPECT_NEAR(tr.fz[151], 1.0f, 1e-6f);
	EXPECT_EQ(tr.phase[195], PHASE_WALK);
	EXPECT_EQ(tr.phase[196], PHASE_IDLE);
}

SCRIPT_CHECK(Replay, MoveADAD, "m2b_move_adad.json") {
	const WalkTrace tr = trace(r);
	ASSERT_EQ(tr.v.size(), 321u);
	// Reversals every 20 ticks never stop: walking on every tick from 21 to the release's slide.
	for (int t = 21; t <= 115; ++t) {
		EXPECT_EQ(tr.phase[t], PHASE_WALK) << "tick " << t;
	}
	EXPECT_EQ(tr.phase[116], PHASE_IDLE);
	// D on tick 51: braking along -X for five ticks (48 m/s^2 from 4.43, the 9CG run, #2059), turned on the sixth,
	// full speed seven ticks after that.
	for (int t = 51; t <= 55; ++t) {
		EXPECT_NEAR(tr.fx[t], -1.0f, 1e-6f) << "tick " << t;
		EXPECT_NEAR(tr.v[t], 4.43f - 0.8f * Real(t - 50), 2e-3f) << "tick " << t;
	}
	EXPECT_NEAR(tr.fx[56], 1.0f, 1e-6f);
	EXPECT_NEAR(tr.v[56], 38.0f / 60.0f, 2e-3f);
	EXPECT_EQ(tr.v[62], 4.43f);
	EXPECT_NEAR(tr.fx[76], -1.0f, 1e-6f);
	EXPECT_NEAR(tr.fx[96], 1.0f, 1e-6f);
	// Fast A, D, A, D (8 ticks a side): turns on 164, 169 and 179, rocking within 0.6 m.
	EXPECT_NEAR(tr.fx[163], -1.0f, 1e-6f);
	EXPECT_NEAR(tr.fx[164], 1.0f, 1e-6f);
	EXPECT_NEAR(tr.fx[168], 1.0f, 1e-6f);
	EXPECT_NEAR(tr.fx[169], -1.0f, 1e-6f);
	EXPECT_NEAR(tr.fx[178], -1.0f, 1e-6f);
	EXPECT_NEAR(tr.fx[179], 1.0f, 1e-6f);
	for (int t = 151; t <= 185; ++t) {
		EXPECT_EQ(tr.phase[t], PHASE_WALK) << "tick " << t;
	}
	EXPECT_EQ(tr.phase[186], PHASE_IDLE);
	const auto [lo, hi] = std::minmax_element(tr.x.begin() + 159, tr.x.begin() + 191);
	EXPECT_LT(*hi - *lo, 0.6f);
	// W then D at full speed: 745 deg/s, 12.4 degrees a tick, 90 on tick 257, no slowing.
	for (int t = 250; t <= 260; ++t) {
		const Real yaw = std::atan2(tr.fx[t], -tr.fz[t]) * Real(180) / kPi;
		EXPECT_NEAR(yaw, std::min(Real(90), Real(745) / Real(60) * Real(t - 249)), 1e-2f) << "tick " << t;
		EXPECT_EQ(tr.v[t], 4.43f) << "tick " << t;
	}
	EXPECT_EQ(tr.phase[274], PHASE_WALK);
	EXPECT_EQ(tr.phase[275], PHASE_IDLE);
}

// Walk / run toggle (#174): Caps Lock mid-move and standing, start and stop at
// the walk speed, a reversal at the walk speed. The Rig v2 sandbox's numbers (#2039) with the 9CG run (#2059): run
// 4.43, walk 2.2, 38 m/s^2 up and 48 down (0.633 and 0.8 a tick).
SCRIPT_CHECK(Replay, WalkToggle, "m2b_walk_toggle.json") {
	const WalkTrace tr = trace(r);
	ASSERT_EQ(tr.v.size(), 241u);
	auto speed_at = [&](int tick, float want) { EXPECT_NEAR(tr.v[tick], want, 2e-3f) << "tick " << tick; };
	// Run by default: full speed on the 7th tick of W.
	speed_at(10, 0.0f);
	speed_at(11, 0.6333f);
	speed_at(16, 3.8f);
	speed_at(17, 4.43f);
	// Walking toggled on with W held: down to 2.2 in 3 ticks.
	speed_at(60, 4.43f);
	speed_at(61, 3.63f);
	speed_at(62, 2.83f);
	speed_at(63, 2.2f);
	speed_at(100, 2.2f);
	// Released at walk speed: two ticks slowing, standing on the third.
	speed_at(101, 1.4f);
	speed_at(102, 0.6f);
	EXPECT_EQ(tr.phase[102], PHASE_WALK);
	EXPECT_EQ(tr.phase[103], PHASE_IDLE);
	// A start at walk speed: four ticks to 2.2.
	speed_at(111, 0.6333f);
	speed_at(113, 1.9f);
	speed_at(114, 2.2f);
	// Back to running with W held: up to 4.43 in 4 ticks.
	speed_at(140, 2.2f);
	speed_at(141, 2.8333f);
	speed_at(143, 4.1f);
	speed_at(144, 4.43f);
	EXPECT_EQ(tr.phase[175], PHASE_WALK);
	EXPECT_EQ(tr.phase[176], PHASE_IDLE);
	// Toggled while standing, then A at walk speed.
	for (int t = 177; t <= 190; ++t) {
		EXPECT_EQ(tr.phase[t], PHASE_IDLE) << "tick " << t;
	}
	speed_at(191, 0.6333f);
	speed_at(194, 2.2f);
	EXPECT_NEAR(tr.fx[194], -1.0f, 1e-6f);
	// D on tick 211: brakes along -X (facing kept) for two ticks, turned on the third, never standing still.
	speed_at(211, 1.4f);
	speed_at(212, 0.6f);
	EXPECT_NEAR(tr.fx[212], -1.0f, 1e-6f);
	EXPECT_NEAR(tr.fx[213], 1.0f, 1e-6f);
	speed_at(213, 0.6333f);
	speed_at(216, 2.2f);
	for (int t = 211; t <= 231; ++t) {
		EXPECT_EQ(tr.phase[t], PHASE_WALK) << "tick " << t;
	}
	EXPECT_EQ(tr.phase[232], PHASE_WALK);
	EXPECT_EQ(tr.phase[233], PHASE_IDLE);
}

// Sprint (#175), free since Hiran 2026-11-16 (New World's default sprint): run, then the sprint held from
// tick 31 to 360 never runs out and costs nothing; released, the run; held again from 451, the sprint again.
SCRIPT_CHECK(Replay, SprintIsFree, "m2b_sprint.json") {
	const WalkTrace tr = trace(r);
	ASSERT_EQ(tr.v.size(), 571u);
	auto sprinting = [&](int t) { return (tr.held[t] & HELD_SPRINTING) != 0; };
	EXPECT_EQ(tr.v[30], 4.43f); // the 9CG run (#2059): 1.07 m/s under the sprint
	EXPECT_FALSE(sprinting(30));
	EXPECT_TRUE(sprinting(31));
	EXPECT_NEAR(tr.v[31], 4.53f, 2e-3f); // the sprint's 6 m/s^2, 0.1 a tick
	EXPECT_LT(tr.v[40], 5.5f);
	EXPECT_EQ(tr.v[41], 5.5f);
	// Sprinting (and turning round the square, no slower) for as long as it is held, at full stamina. Off yaw 0
	// the rotated W is 1 - 6e-8 long, so speeds are compared to 1e-4 from tick 61.
	for (int t = 31; t <= 360; ++t) {
		EXPECT_TRUE(sprinting(t)) << "tick " << t;
		if (t >= 41) {
			EXPECT_NEAR(tr.v[t], 5.5f, 1e-4f) << "tick " << t;
		}
		EXPECT_EQ(tr.stamina[t], 100.0f) << "no drain, tick " << t;
	}
	EXPECT_FALSE(sprinting(361));
	EXPECT_EQ(tr.held[361] & (HELD_SPRINT | HELD_SPRINT_SPENT), 0) << "released";
	EXPECT_NEAR(tr.v[361], 4.7f, 1e-4f) << "slowing at 48 m/s^2 on the release tick";
	EXPECT_NEAR(tr.v[362], 4.43f, 1e-4f) << "back to the run the tick after";
	EXPECT_TRUE(sprinting(451));
	EXPECT_NEAR(tr.v[461], 5.5f, 1e-4f);
	EXPECT_FALSE(sprinting(511));
	EXPECT_NEAR(tr.v[512], 4.43f, 1e-4f);
	EXPECT_EQ(tr.phase[545], PHASE_WALK);
	EXPECT_EQ(tr.phase[546], PHASE_IDLE);
}

// Sprint (#175): Shift held, then D: a dodge to the right that ends the sprint; with Shift + W still held
// the sprint resumes on the dodge's walk-out tick (#217); released and pressed again, it sprints again.
SCRIPT_CHECK(Replay, SprintDodgeEndsTheSprint, "m2b_sprint_dodge.json") {
	const WalkTrace tr = trace(r);
	ASSERT_EQ(tr.v.size(), 206u);
	auto sprinting = [&](int t) { return (tr.held[t] & HELD_SPRINTING) != 0; };
	EXPECT_TRUE(sprinting(11));
	EXPECT_EQ(tr.v[29], 5.5f);
	EXPECT_EQ(tr.v[60], 5.5f);
	const int dodge = tr.move[61];
	ASSERT_GE(dodge, 0);
	EXPECT_NEAR(tr.fx[61], 1.0f, 1e-5f) << "dodging right";
	EXPECT_FALSE(sprinting(61));
	EXPECT_NEAR(tr.stamina[61], tr.stamina[60] - 25.0f, 1e-3f) << "the dodge's cost only";
	for (int t = 61; t <= 89; ++t) {
		EXPECT_FALSE(sprinting(t)) << "no sprint inside the dodge, tick " << t;
	}
	EXPECT_EQ(tr.move[89], dodge);
	EXPECT_EQ(tr.move[90], -1) << "walked out on the dodge's move_cancel, frame 30 (the Rig v2 roll, #2039)";
	EXPECT_TRUE(sprinting(90)) << "Shift + W held through the dodge: the sprint on the first free tick";
	EXPECT_NEAR(tr.v[90], 38.0f / 60.0f, 2e-3f) << "built up from standing";
	EXPECT_NEAR(tr.v[96], 4.43f, 1e-4f) << "the run first";
	EXPECT_LT(tr.v[106], 5.5f);
	EXPECT_EQ(tr.v[107], 5.5f);
	EXPECT_EQ(tr.v[135], 5.5f);
	EXPECT_FALSE(sprinting(136)) << "Shift released";
	EXPECT_NEAR(tr.v[137], 4.43f, 1e-4f);
	EXPECT_TRUE(sprinting(146)) << "a fresh Shift press";
	EXPECT_EQ(tr.v[164], 5.5f);
	EXPECT_EQ(tr.phase[181], PHASE_WALK);
	EXPECT_EQ(tr.phase[182], PHASE_IDLE);
}

// Sprint resume (#217): Light 1 out of a sprint with Shift + W held throughout sprints again on its walk-out
// tick; a second Light 1 with Shift let go during it walks out at the run.
SCRIPT_CHECK(Replay, SprintResumesAfterALight, "m2b_sprint_resume.json") {
	const WalkTrace tr = trace(r);
	ASSERT_EQ(tr.v.size(), 201u);
	auto sprinting = [&](int t) { return (tr.held[t] & HELD_SPRINTING) != 0; };
	// Light 1 walks out on its move_cancel frame (the Rig v2 light_1's 25, 33 at tempo 0.75, #2039).
	const int out = 41 + move_def(r.w, "light_1").move_cancel - 1; // 65
	EXPECT_TRUE(sprinting(11));
	EXPECT_EQ(tr.v[29], 5.5f);
	const int light = tr.move[41];
	ASSERT_GE(light, 0);
	for (int t = 41; t < out; ++t) {
		EXPECT_EQ(tr.move[t], light) << "tick " << t;
		EXPECT_FALSE(sprinting(t)) << "no sprint inside the move, tick " << t;
		EXPECT_NE(tr.held[t] & HELD_SPRINT, 0) << "Shift + W still held, tick " << t;
	}
	EXPECT_EQ(tr.move[out], -1) << "walked out on Light 1's move_cancel frame";
	EXPECT_TRUE(sprinting(out)) << "the sprint on the first free tick";
	const Real cw = tr.v[out - 1];
	EXPECT_NEAR(tr.v[out], std::min(4.43f, cw + 38.0f / 60.0f), 2e-3f);
	EXPECT_GT(tr.v[out + 7], 4.43f) << "past the run speed";
	EXPECT_EQ(tr.v[out + 26], 5.5f);
	EXPECT_GE(tr.stamina[out], tr.stamina[out - 1]) << "a free sprint drains nothing from the walk-out tick";
	EXPECT_EQ(tr.move[120], light);
	EXPECT_EQ(tr.held[125] & HELD_SPRINT, 0) << "Shift released during the move";
	EXPECT_EQ(tr.move[out + 78], light);
	EXPECT_EQ(tr.move[out + 79], -1);
	for (int t = 120; t <= 180; ++t) {
		EXPECT_FALSE(sprinting(t)) << "tick " << t;
	}
	EXPECT_NEAR(tr.v[out + 86], 4.43f, 1e-4f) << "the run, not the sprint";
	EXPECT_NEAR(tr.v[180], 4.43f, 1e-4f);
	EXPECT_EQ(tr.phase[190], PHASE_IDLE);
}
