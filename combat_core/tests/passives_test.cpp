// The passive module at spawn and at its query hooks (skills_v2 step 7, docs/research/skill-loadout.md 6, P4b-P4d and
// P4f): spawn's refusals one by one and the learned set it places, every hook at today's number without a passive
// sum, each damage condition flipping its hit, the hit cap and the floors, costs, cooldowns and speed, reach, armour
// frames and the reaction swap, an unbound active's upgrade, and the checksums. The test tree
// (combat_core/tests/data/skills/test_tree.json) is the player kind's table; the triggered effects are in
// passives_triggers_test.cpp, the loader in passives_data_test.cpp.
#include "passives_fixture.h"

#include <string>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

// Spawn's refusal of a learned set on `kind`: check_passives and spawn both say no, with an error that starts
// "spawn: " (and holds `want` when given).
void expect_refused(World &w, const char *kind, const Loadout &l, const std::string &want = "") {
	SCOPED_TRACE(want.empty() ? std::string(kind) : want);
	std::string err;
	EXPECT_FALSE(w.check_passives(w.data().find_kind(kind), l, err));
	EXPECT_EQ(err.rfind("spawn: ", 0), 0u) << err;
	if (!want.empty()) {
		EXPECT_NE(err.find(want), std::string::npos) << err;
	}
	EXPECT_EQ(w.spawn(kind, -1, l), -1);
	EXPECT_EQ(w.last_error().rfind("spawn: ", 0), 0u) << w.last_error();
}

void expect_accepted(World &w, const Kit &k) {
	const Loadout l = kit_loadout(w, k, player_kind(w));
	std::string err;
	EXPECT_TRUE(w.check_passives(player_kind(w), l, err)) << err;
	World copy = w;
	EXPECT_GE(copy.spawn("player", 1, l), 0) << copy.last_error();
}

Loadout learned_set(const World &w, std::initializer_list<const char *> ids) {
	Kit k;
	for (const char *id : ids) {
		k.nodes.emplace_back(id);
	}
	return kit_loadout(w, k, player_kind(w));
}

} // namespace

// ---------------------------------------------------------------------------
// Spawn (P4b)

TEST(Passives, SpawnRefusesABadLearnedSetOneRuleAtATime) {
	World w = tree_world();
	const int table_size = static_cast<int>(player_table(w).nodes.size());

	// A learned set on a kind with no tree (classes.json names no class for the dummy or the grunt).
	Loadout empty;
	empty.has_passives = true;
	expect_refused(w, "dummy", empty);
	expect_refused(w, "grunt", empty);

	// A count outside 0..kMaxPassiveNodes.
	Loadout negative = empty;
	negative.passive_count = -1;
	expect_refused(w, "player", negative);
	Loadout too_many = empty;
	too_many.passive_count = kMaxPassiveNodes + 1;
	expect_refused(w, "player", too_many);

	// An index outside the table.
	Loadout outside = empty;
	outside.passive_count = 1;
	outside.passives[0] = table_size;
	expect_refused(w, "player", outside);
	outside.passives[0] = -1;
	expect_refused(w, "player", outside);

	// A repeat.
	expect_refused(w, "player", learned_set(w, {"tt_ward", "tt_ward"}));
	// An upgrade without its parent (the row gate holds: tt_spin is in tt_a's row 0).
	expect_refused(w, "player", learned_set(w, {"tt_spin", "tt_low_target"}));
	// A row-gate break: tt_g2 in tt_b's row 2 with nothing of tt_b in row 1.
	expect_refused(w, "player", learned_set(w, {"tt_ward", "tt_g2"}));
	// An ultimate under its gate: 5 non-ultimate nodes of tt_b, x node_points 1, under ultimate_gate_points 10.
	expect_refused(w, "player", learned_set(w, {"tt_ward", "tt_g1", "tt_g2", "tt_g3", "tt_g4", "tt_ult"}));

	// Each rule's passing side.
	expect_accepted(w, Kit{{}, {}});
	expect_accepted(w, Kit{{"tt_leap", "tt_low_target"}, {}});
	expect_accepted(w, Kit{{"tt_ward", "tt_g1", "tt_g2"}, {}});
	expect_accepted(w, Kit{{"tt_ward", "tt_ward2", "tt_quick", "tt_quick2", "tt_light_feet", "tt_grip", "tt_g1", "tt_g2", "tt_g3", "tt_g4", "tt_ult"}, {}});
	// No build damage budget (dropped 2026-11-29, docs/decisions.md): three 300-permille damage nodes spawn together.
	expect_accepted(w, Kit{{"tt_big1", "tt_big2", "tt_big3"}, {}});
	EXPECT_GE(w.spawn("dummy", 0), 0) << "no learned set on a kind without a tree: today's spawn";
}

TEST(Passives, ASpawnPlacesItsLearnedSet) {
	World w = tree_world();
	EXPECT_EQ(w.passives_state().ever, 0);
	const int d = add(w, "dummy", 0);
	const int q = add(w, "player", 1);
	EXPECT_EQ(w.passives_state().ever, 0) << "no learned set: nothing in play";
	const int p = add(w, "player", 1, Kit{{"tt_leap", "tt_low_target", "tt_ward"}, {"gap_closer"}});
	const PassiveState &s = w.passives_state();
	EXPECT_EQ(s.ever, 1);
	const PassiveActor &a = s.actors[p];
	EXPECT_EQ(a.table, w.passive_data().table_of(player_kind(w)));
	EXPECT_EQ(a.generation, actor(w, p).generation);
	const int leap = node_index(w, "tt_leap");
	const int low = node_index(w, "tt_low_target");
	const int ward = node_index(w, "tt_ward");
	for (int n = 0; n < static_cast<int>(player_table(w).nodes.size()); ++n) {
		EXPECT_EQ(passive_learned(a, n), n == leap || n == low || n == ward) << player_table(w).nodes[n].id;
	}
	for (int c = 0; c < kMaxPassiveCounters; ++c) {
		EXPECT_EQ(a.stacks[c], 0);
		EXPECT_EQ(w.passive_stacks(p, c), 0);
	}
	EXPECT_EQ(s.actors[d].table, -1);
	EXPECT_EQ(s.actors[q].table, -1);

	// A learned set however small is in play: an empty one sets ever too.
	World e = tree_world();
	add(e, "player", 1, Kit{{}, {}});
	EXPECT_EQ(e.passives_state().ever, 1);
}

// ---------------------------------------------------------------------------
// Today's numbers (6.4: every hook returns today's value without a passive sum)

namespace {

struct Today {
	std::vector<int> cooldowns; // cooldown_frames_of for every move
	int light = -1;             // light_1's damage on D
	int gap = -1;               // gap_closer's (Q) damage on D
	Real dodge_stamina = 0;     // P's stamina on its dodge's start tick
	Vec3 walked{};              // P after 30 ticks of a held key
	Real guard_stamina = 0;     // P's stamina on the tick its guard took D's light_1
	Real blocked_stamina = 0;   // D's stamina on the tick its guard took P's light_1
};

// P at 999 of 1000 health throughout (tt_full_hp's condition false).
World today_duel(const Kit &k) {
	World w = duel(k);
	set_hp(w, P, 999);
	return w;
}

Today measure_today(const Kit &k) {
	Today t;
	{
		World w = today_duel(k);
		for (int m = 0; m < static_cast<int>(w.data().moves.size()); ++m) {
			t.cooldowns.push_back(w.cooldown_frames_of(P, m));
		}
		press(w, P, CMD_LIGHT);
		t.light = first_hit(w, P);
	}
	{
		World w = today_duel(k);
		press(w, P, CMD_SKILL_Q);
		t.gap = first_hit(w, P);
	}
	{
		World w = today_duel(k);
		press(w, P, CMD_DODGE_BACK);
		step_until(w, EV_MOVE_START, P);
		t.dodge_stamina = actor(w, P).stamina;
	}
	{
		World w = today_duel(k);
		place(w, D, 20, -20, 0, 1);
		for (int n = 0; n < 30; ++n) {
			hold(w, P, 0, -1);
			step1(w);
		}
		t.walked = actor(w, P).pos;
	}
	{
		World w = today_duel(k);
		press(w, P, CMD_GUARD);
		steps(w, 3);
		press(w, D, CMD_LIGHT);
		step_until(w, EV_BLOCKED, P);
		t.guard_stamina = actor(w, P).stamina;
	}
	{
		World w = today_duel(k);
		press(w, D, CMD_GUARD);
		steps(w, 3);
		press(w, P, CMD_LIGHT);
		step_until(w, EV_BLOCKED, D);
		t.blocked_stamina = actor(w, D).stamina;
	}
	return t;
}

void expect_same(const Today &a, const Today &b) {
	EXPECT_EQ(a.cooldowns, b.cooldowns);
	EXPECT_EQ(a.light, b.light);
	EXPECT_EQ(a.gap, b.gap);
	EXPECT_EQ(a.dodge_stamina, b.dodge_stamina);
	EXPECT_EQ(a.walked.x, b.walked.x);
	EXPECT_EQ(a.walked.z, b.walked.z);
	EXPECT_EQ(a.guard_stamina, b.guard_stamina);
	EXPECT_EQ(a.blocked_stamina, b.blocked_stamina);
}

} // namespace

TEST(Passives, EveryHookReturnsTodaysNumberWithoutAPassiveSum) {
	const std::vector<std::string> bar = {"gap_closer"};
	const Today none = measure_today(no_passives(bar));
	{
		World w = tree_world();
		add(w, "player", 1, no_passives(bar));
		ASSERT_EQ(w.passives_state().ever, 0);
		for (int m = 0; m < static_cast<int>(w.data().moves.size()); ++m) {
			EXPECT_EQ(w.cooldown_frames_of(P, m), w.data().moves[m].cooldown_frames) << w.data().moves[m].name;
		}
	}
	EXPECT_GT(none.light, 0);
	EXPECT_GT(none.gap, 0);
	EXPECT_LT(none.guard_stamina, Real(100)) << "the block cost stamina";
	{
		SCOPED_TRACE("an empty learned set (ever set, no node)");
		expect_same(none, measure_today(Kit{{}, bar}));
	}
	{
		// Nodes whose mods touch none of these numbers here: a ward (only a hit taken), full health (P is at 999),
		// the guard stride (only while guarding: the block is planted, so it never walks) and the active itself.
		SCOPED_TRACE("learned nodes whose sum is 0 at every hook measured");
		expect_same(none, measure_today(Kit{{"tt_leap", "tt_ward", "tt_full_hp", "tt_guard_stride"}, bar}));
	}
}

// ---------------------------------------------------------------------------
// Damage conditions (P4c): each flips its hit

namespace {

int duel_hit(const Kit &k, int cmd, const std::function<void(World &)> &setup = nullptr, int attacker = P) {
	World w = duel(k);
	if (setup) {
		setup(w);
	}
	press(w, attacker, cmd);
	return first_hit(w, attacker);
}

} // namespace

TEST(Passives, FullHealthAddsToASkillOnlyAtFullHealth) {
	const std::vector<std::string> bar = {"gap_closer"};
	const Kit full{{"tt_leap", "tt_full_hp"}, bar};
	const int base = duel_hit(no_passives(bar), CMD_SKILL_Q);
	ASSERT_GT(base, 0);
	EXPECT_EQ(duel_hit(full, CMD_SKILL_Q), scaled(base, 1150));
	const auto hurt = [](World &w) { set_hp(w, P, 999); };
	EXPECT_EQ(duel_hit(full, CMD_SKILL_Q, hurt), duel_hit(no_passives(bar), CMD_SKILL_Q, hurt));
	EXPECT_EQ(duel_hit(full, CMD_LIGHT), duel_hit(no_passives(bar), CMD_LIGHT)) << "light_1 is not a skill";
}

TEST(Passives, ATargetBelowThirtyPercentTakesTheUpgrade) {
	const std::vector<std::string> bar = {"gap_closer"};
	const Kit low{{"tt_leap", "tt_low_target"}, bar};
	for (const int hp : {1000, 300, 299, 200}) {
		SCOPED_TRACE(hp);
		const auto at = [hp](World &w) { set_hp(w, D, hp); };
		const int base = duel_hit(no_passives(bar), CMD_SKILL_Q, at);
		ASSERT_GT(base, 0);
		EXPECT_EQ(duel_hit(low, CMD_SKILL_Q, at), hp < 300 ? scaled(base, 1300) : base); // below 300 permille of 1000
	}
}

TEST(Passives, ATargetInAReactionTakesTheBonus) {
	const std::vector<std::string> bar = {"gap_closer"};
	const Kit react{{"tt_leap", "tt_in_reaction"}, bar};
	// A forced flinch three ticks before gap_closer lands (its first active frame, pressed on the next tick): the
	// target is in a slide when the hit is gathered.
	const auto flinched = [](World &w) {
		const uint64_t lands = w.tick() + static_cast<uint64_t>(move_def(w, "gap_closer").first_active());
		ASSERT_TRUE(w.push_forced_reaction(D, lands - 3, reaction_id(w, "flinch")));
	};
	const int base = duel_hit(no_passives(bar), CMD_SKILL_Q, flinched);
	ASSERT_GT(base, 0);
	EXPECT_EQ(duel_hit(react, CMD_SKILL_Q, flinched), scaled(base, 1100));
	EXPECT_EQ(duel_hit(react, CMD_SKILL_Q), duel_hit(no_passives(bar), CMD_SKILL_Q)) << "standing: no bonus";
}

TEST(Passives, AHitFromBehindTakesTheBonus) {
	const Kit behind{{"tt_behind"}, {}};
	const auto turned = [](World &w) { place(w, D, 0, Real(-1.6), 0, -1); }; // D faces away from P
	const int base = duel_hit(no_passives(), CMD_LIGHT, turned);
	ASSERT_GT(base, 0);
	EXPECT_EQ(duel_hit(behind, CMD_LIGHT, turned), scaled(base, 1200));
	EXPECT_EQ(duel_hit(behind, CMD_LIGHT), duel_hit(no_passives(), CMD_LIGHT)) << "face to face: no bonus";
}

TEST(Passives, AnAttackWithinTicksOfADodgeTakesTheBonus) {
	const Kit dodger{{"tt_after_dodge"}, {}};
	// P dodges back, waits `wait` ticks, is put back 1.6 m from D and swings light_1 (an attack).
	const auto after = [](int wait) {
		return [wait](World &w) {
			press(w, P, CMD_DODGE_BACK);
			steps(w, wait);
			face_off(w, Real(1.6));
		};
	};
	const int base = duel_hit(no_passives(), CMD_LIGHT, after(40));
	ASSERT_GT(base, 0);
	EXPECT_EQ(duel_hit(dodger, CMD_LIGHT, after(40)), scaled(base, 1120)) << "lands about 55 ticks after the dodge";
	EXPECT_EQ(duel_hit(dodger, CMD_LIGHT, after(130)), duel_hit(no_passives(), CMD_LIGHT, after(130)))
			<< "past within_after's 120 ticks";
	EXPECT_EQ(duel_hit(dodger, CMD_LIGHT), duel_hit(no_passives(), CMD_LIGHT)) << "no dodge";
}

namespace {

// P's hits in a light chain on D, by move: the same chain played with and without a learned set.
struct ChainHits {
	std::vector<Event> base;
	std::vector<Event> with;
};

ChainHits chain_hits(const Kit &k, const std::function<void(World &)> &setup = nullptr) {
	ChainHits out;
	for (int pass = 0; pass < 2; ++pass) {
		World w = duel(pass == 0 ? no_passives() : k);
		if (setup) {
			setup(w);
		}
		(pass == 0 ? out.base : out.with) = hits_by(light_chain(w, P, 110), P);
	}
	return out;
}

} // namespace

TEST(Passives, OnlyLightThreeTakesItsBonus) {
	const ChainHits h = chain_hits(Kit{{"tt_light3"}, {}});
	World w = tree_world();
	ASSERT_EQ(h.base.size(), h.with.size());
	ASSERT_GE(h.base.size(), 3u) << "light_1, light_2 and light_3 landed";
	bool third = false;
	for (size_t i = 0; i < h.base.size(); ++i) {
		ASSERT_EQ(h.base[i].move, h.with[i].move);
		const bool is_third = h.base[i].move == move_id(w, "light_3");
		third = third || is_third;
		EXPECT_EQ(h.with[i].value, is_third ? scaled(h.base[i].value, 1150) : h.base[i].value)
				<< w.data().moves[h.base[i].move].name;
	}
	EXPECT_TRUE(third);
}

TEST(Passives, TheHitCapClampsTheSum) {
	// From behind (200) on light_3 (150): 350, clamped to hit_damage_bonus_permille 300.
	ASSERT_EQ(tree_world().passive_data().caps.hit_damage_bonus_permille, 300);
	const auto turned = [](World &w) { place(w, D, 0, Real(-1.6), 0, -1); };
	const ChainHits h = chain_hits(Kit{{"tt_behind", "tt_light3"}, {}}, turned);
	World w = tree_world();
	ASSERT_EQ(h.base.size(), h.with.size());
	bool third = false;
	for (size_t i = 0; i < h.base.size(); ++i) {
		const bool is_third = h.base[i].move == move_id(w, "light_3");
		third = third || is_third;
		EXPECT_EQ(h.with[i].value, scaled(h.base[i].value, is_third ? 1300 : 1200)) << w.data().moves[h.base[i].move].name;
		if (is_third) {
			EXPECT_NE(h.with[i].value, scaled(h.base[i].value, 1350)) << "the cap held";
		}
	}
	EXPECT_TRUE(third) << "light_3 landed from behind";
}

TEST(Passives, DamageTakenFloorsAtTwoWards) {
	ASSERT_EQ(tree_world().passive_data().caps.damage_taken_floor_permille, 800);
	const int base = duel_hit(no_passives(), CMD_LIGHT, nullptr, D);
	ASSERT_GT(base, 0);
	EXPECT_EQ(duel_hit(Kit{{"tt_ward"}, {}}, CMD_LIGHT, nullptr, D), scaled(base, 850));
	// -150 and -150: -300, floored at -200.
	EXPECT_EQ(duel_hit(Kit{{"tt_ward", "tt_ward2"}, {}}, CMD_LIGHT, nullptr, D), scaled(base, 800));
}

// One combat (6.8, 5): a monster's hit on a player is reduced by the player's damage_taken exactly as a player's.
TEST(Passives, AMonstersHitIsReducedLikeAPlayers) {
	const auto grunt_hit = [](const Kit &k) {
		World w = tree_world({}, [](json &a) { a["kinds"]["grunt"].erase("brain"); });
		EXPECT_EQ(add(w, "player", 1, k), P);
		const int g = add(w, "grunt", 0);
		place(w, P, 0, 0, 0, -1);
		place(w, g, 0, Real(-1.6), 0, 1);
		press(w, g, CMD_LIGHT);
		return first_hit(w, g);
	};
	const int base = grunt_hit(no_passives());
	ASSERT_GT(base, 0);
	EXPECT_EQ(grunt_hit(Kit{{"tt_ward"}, {}}), scaled(base, 850));
}

// ---------------------------------------------------------------------------
// Costs, cooldowns and speed (P4d)

TEST(Passives, CooldownsShortenAndFloor) {
	const std::vector<std::string> bar = {"gap_closer", "spinning_attack", "finisher"};
	World a = duel(no_passives(bar));
	World one = duel(Kit{{"tt_quick"}, bar});
	World two = duel(Kit{{"tt_quick", "tt_quick2"}, bar});
	ASSERT_EQ(one.passive_data().caps.cooldown_floor_permille, 700);
	const MoveMask skills = one.data().kinds[static_cast<size_t>(player_kind(one))].cls.skills_mask;
	for (int m = 0; m < static_cast<int>(one.data().moves.size()); ++m) {
		const MoveDef &md = one.data().moves[m];
		SCOPED_TRACE(md.name);
		const bool skill = (skills & move_bit(m)) != 0;
		EXPECT_EQ(a.cooldown_frames_of(P, m), md.cooldown_frames);
		EXPECT_EQ(one.cooldown_frames_of(P, m), skill ? scaled(md.cooldown_frames, 800) : md.cooldown_frames);
		// -200 and -200: -400, floored at -300.
		EXPECT_EQ(two.cooldown_frames_of(P, m), skill ? scaled(md.cooldown_frames, 700) : md.cooldown_frames);
	}
	const int gap = move_id(one, "gap_closer");
	EXPECT_LT(one.cooldown_frames_of(P, gap), move_def(one, "gap_closer").cooldown_frames);
	// The start sets it (H3): gap_closer on Q in both, the same tick.
	press(a, P, CMD_SKILL_Q);
	press(one, P, CMD_SKILL_Q);
	step_until(a, EV_MOVE_START, P);
	step_until(one, EV_MOVE_START, P);
	EXPECT_EQ(actor(a, P).cooldown[gap] - actor(one, P).cooldown[gap],
			move_def(one, "gap_closer").cooldown_frames - one.cooldown_frames_of(P, gap));
}

TEST(Passives, ADodgeCostsLessStamina) {
	const auto dodge_stamina = [](const Kit &k) {
		World w = duel(k);
		press(w, P, CMD_DODGE_BACK);
		step_until(w, EV_MOVE_START, P);
		return actor(w, P).stamina;
	};
	const Real base = dodge_stamina(no_passives());
	World w = tree_world();
	const Real cost = move_def(w, "dodge").stamina_cost;
	ASSERT_GT(cost, Real(0));
	EXPECT_NEAR(Real(100) - base, cost, Real(1e-3)) << "the dodge's whole cost";
	EXPECT_NEAR(dodge_stamina(Kit{{"tt_light_feet"}, {}}) - base, cost * Real(0.15), Real(1e-3));
}

namespace {

// The blocker's stamina lost to one light_1 (or the attacker's Q) into its raised guard.
Real guard_loss(const Kit &p, const Kit &d, bool p_blocks, int cmd = CMD_LIGHT) {
	World w = duel(p, d);
	const int blocker = p_blocks ? P : D;
	const int attacker = p_blocks ? D : P;
	const Real before = actor(w, blocker).stamina;
	press(w, blocker, CMD_GUARD);
	steps(w, 3);
	press(w, attacker, cmd);
	step_until(w, EV_BLOCKED, blocker);
	return before - actor(w, blocker).stamina;
}

} // namespace

TEST(Passives, GuardCostOnTheBlockerAndOnTheAttacker) {
	// Sturdy Grip's kin (scope self): the blocker's own mod.
	const Real base = guard_loss(no_passives(), no_passives(), true);
	ASSERT_GT(base, Real(0));
	EXPECT_NEAR(guard_loss(Kit{{"tt_grip"}, {}}, no_passives(), true), base * Real(0.85), Real(1e-3));
	// Guard Crusher's kin (scope target): the attacker's mod, on its attacks only.
	const Real hit = guard_loss(no_passives(), no_passives(), false);
	ASSERT_GT(hit, Real(0));
	EXPECT_NEAR(guard_loss(Kit{{"tt_crusher"}, {}}, no_passives(), false), hit * Real(1.2), Real(1e-3));
	const std::vector<std::string> bar = {"gap_closer"};
	EXPECT_EQ(guard_loss(Kit{{"tt_leap", "tt_crusher"}, bar}, no_passives(), false, CMD_SKILL_Q),
			guard_loss(no_passives(bar), no_passives(), false, CMD_SKILL_Q))
			<< "gap_closer is a skill, not an attack";
	// A grip on the attacker changes nothing.
	EXPECT_EQ(guard_loss(Kit{{"tt_grip"}, {}}, no_passives(), false), hit);
}

TEST(Passives, MoveSpeedGrowsOnlyWhileGuarding) {
	// The real block is planted; a test copy walks at half speed while held (cast_walk_permille: guard_walk), so the
	// guard stride shows: +200 permille while self_guarding.
	json block = json::parse(read_text(poses_path("moves/block.json")));
	block["cast_walk_permille"] = 500;
	const auto guard_walk = [&block](const Kit &k, Real &walked) {
		World w = tree_world({block});
		EXPECT_EQ(add(w, "player", 1, k), P);
		place(w, P, 0, 0, 0, -1);
		press(w, P, CMD_GUARD);
		Vec3 from{};
		for (int n = 1; n <= 60; ++n) {
			hold(w, P, 0, -1);
			step1(w);
			if (n == 20) {
				from = actor(w, P).pos; // past the walk's ease-in at both speeds
			}
		}
		EXPECT_EQ(actor(w, P).move, move_id(w, "block")) << "still guarding";
		walked = dist_xz(from, actor(w, P).pos);
	};
	Real base = 0;
	Real stride = 0;
	guard_walk(no_passives(), base);
	guard_walk(Kit{{"tt_guard_stride"}, {}}, stride);
	ASSERT_GT(base, Real(0.1)) << "the test block walks";
	EXPECT_NEAR(stride / base, Real(1.2), Real(2e-3));

	// Walking, not guarding: today's speed to the bit.
	const auto walk = [](const Kit &k) {
		World w = tree_world();
		EXPECT_EQ(add(w, "player", 1, k), P);
		place(w, P, 0, 0, 0, -1);
		for (int n = 0; n < 40; ++n) {
			hold(w, P, 0, -1);
			step1(w);
		}
		return actor(w, P).pos;
	};
	const Vec3 plain = walk(no_passives());
	const Vec3 strider = walk(Kit{{"tt_guard_stride"}, {}});
	EXPECT_EQ(plain.x, strider.x);
	EXPECT_EQ(plain.z, strider.z);
}

// ---------------------------------------------------------------------------
// Upgrades that change a move's shape (P4f)

namespace {

// The nearest distance (5 cm steps) at which spinning_attack, started now by P, would touch no one, in a world
// without passives.
Real spin_miss_distance() {
	World w = duel(no_passives({"spinning_attack"}));
	const int spin = move_id(w, "spinning_attack");
	for (Real d = Real(2.0); d < Real(8.0); d += Real(0.05)) {
		face_off(w, d);
		if (!w.would_hit(P, spin, 0)) {
			return d;
		}
	}
	ADD_FAILURE() << "spinning_attack reaches past 8 m";
	return Real(8.0);
}

// P's hits on D `dist` ahead after pressing cmd, which must start spinning_attack.
int hits_at(const Kit &k, Real dist, int cmd) {
	World w = duel(k, no_passives(), dist);
	press(w, P, cmd);
	const std::vector<Event> ev = steps(w, 90);
	const Event *start = first(ev, EV_MOVE_START, P);
	EXPECT_TRUE(start != nullptr && start->move == move_id(w, "spinning_attack")) << "spinning_attack started";
	return static_cast<int>(hits_by(ev, P).size());
}

} // namespace

TEST(Passives, ReachGrowsTheUpgradesMove) {
	const std::vector<std::string> bar = {"spinning_attack"};
	const Kit wide{{"tt_spin", "tt_wide"}, bar};
	// A quarter metre past today's reach: +30% of 2.5 m reaches 0.75 m further.
	const Real dist = spin_miss_distance() + Real(0.25);
	EXPECT_EQ(hits_at(no_passives(bar), dist, CMD_SKILL_Q), 0) << "today it misses at " << dist;
	EXPECT_GE(hits_at(wide, dist, CMD_SKILL_Q), 1) << "+30% reaches " << dist;
}

TEST(Passives, WouldHitSeesThePassiveReach) {
	const std::vector<std::string> bar = {"spinning_attack"};
	const Real dist = spin_miss_distance() + Real(0.25);
	World plain = duel(no_passives(bar), no_passives(), dist);
	World wide = duel(Kit{{"tt_spin", "tt_wide"}, bar}, no_passives(), dist);
	const int spin = move_id(plain, "spinning_attack");
	EXPECT_FALSE(plain.would_hit(P, spin, 0)) << "today it misses at " << dist;
	EXPECT_TRUE(wide.would_hit(P, spin, 0)) << "tt_wide bound: the look-ahead reaches " << dist;
	// An unbound active's upgrade is not live: no reach for the look-ahead either.
	World unbound = duel(Kit{{"tt_spin", "tt_wide"}, {}}, no_passives(), dist);
	EXPECT_FALSE(unbound.would_hit(P, spin, 0));
}

namespace {

// A brainless grunt whose LIGHT is a probe: heavy_flinch on its press tick, anything within 20 m (test_util's
// probe_move). P is at the origin, the grunt 6 m off, out of every swing.
World probe_world(const Kit &k) {
	World w = tree_world({probe_move("probe_hf", "heavy_flinch", 4)}, [](json &a) {
		a["kinds"]["grunt"].erase("brain");
		a["kinds"]["grunt"]["commands"]["LIGHT"] = json{{"moves", json::array({"probe_hf"})}};
	});
	EXPECT_EQ(add(w, "player", 1, k), P);
	const int g = add(w, "grunt", 0);
	place(w, P, 0, 0, 0, -1);
	place(w, g, 0, 6, 0, -1);
	return w;
}

// P presses `cmd` (or nothing when -1); the probe lands `after` ticks later. The detail of the probe's hit on P.
int probe_detail(const Kit &k, int cmd, int after) {
	World w = probe_world(k);
	const int g = D; // the grunt, spawned second
	const uint64_t start = w.tick() + 1;
	if (cmd >= 0) {
		EXPECT_TRUE(w.push_command(P, start, cmd));
	}
	EXPECT_TRUE(w.push_command(g, start + static_cast<uint64_t>(after), CMD_LIGHT));
	for (int n = 0; n < after + 10; ++n) {
		for (const Event &e : step1(w)) {
			if (e.type == EV_HIT && e.actor == g && e.other == P) {
				return e.detail;
			}
		}
	}
	ADD_FAILURE() << "the probe never landed";
	return -1;
}

} // namespace

TEST(Passives, ArmourFramesTurnAReactionIntoArmour) {
	const std::vector<std::string> bar = {"finisher"};
	const Kit unstoppable{{"tt_stab", "tt_unstoppable"}, bar};
	// finisher has no armour of its own (#2212); heavy_flinch is in the upgrade's mask on startup and
	// active frames. Frame 5 (startup) and frame 18 (active), pressed on tick `start`.
	for (const int after : {4, 17}) {
		SCOPED_TRACE(after + 1);
		EXPECT_EQ(probe_detail(no_passives(bar), CMD_SKILL_Q, after), HIT_NORMAL);
		EXPECT_EQ(probe_detail(unstoppable, CMD_SKILL_Q, after), HIT_ARMOR);
	}
	EXPECT_EQ(probe_detail(unstoppable, -1, 4), HIT_NORMAL) << "standing: not the upgrade's move";
	EXPECT_EQ(probe_detail(Kit{{"tt_stab", "tt_unstoppable"}, {}}, CMD_SKILL_SR, 4), HIT_NORMAL)
			<< "finisher not on the bar (the kind's own Shift+R): the upgrade does nothing";
}

namespace {

int hit_reaction(const Kit &k, int cmd) {
	World w = duel(k);
	press(w, P, cmd);
	const std::vector<Event> ev = step_until(w, EV_HIT, P, 60);
	const Event *e = first(ev, EV_HIT, P);
	return e != nullptr ? e->reaction : -2;
}

} // namespace

TEST(Passives, TheReactionSwaps) {
	World w = tree_world();
	const std::vector<std::string> bar = {"guard_break"};
	EXPECT_EQ(hit_reaction(no_passives(bar), CMD_SKILL_Q), reaction_id(w, "stun")); // Guard Break stuns since #2212
	EXPECT_EQ(hit_reaction(Kit{{"tt_break", "tt_concussive"}, bar}, CMD_SKILL_Q), reaction_id(w, "knockdown"));
	EXPECT_EQ(hit_reaction(Kit{{"tt_break", "tt_shatter"}, bar}, CMD_SKILL_Q), reaction_id(w, "stun"))
			<< "a sibling upgrade without a reaction mod";
}

// Question 5's default: an upgrade acts only while its parent's move is on the live bar. Without a bar the kind's own
// commands start the same moves (#2062: Q gap_closer, E guard_break, R spinning_attack), and the upgrades do nothing.
TEST(Passives, AnUnboundActivesUpgradeChangesNothing) {
	World w = tree_world();
	EXPECT_EQ(hit_reaction(Kit{{"tt_break", "tt_concussive"}, {}}, CMD_SKILL_E), reaction_id(w, "stun"));
	const auto low = [](World &x) { set_hp(x, D, 200); };
	EXPECT_EQ(duel_hit(Kit{{"tt_leap", "tt_low_target"}, {}}, CMD_SKILL_Q, low), duel_hit(no_passives(), CMD_SKILL_Q, low));
	const Real dist = spin_miss_distance() + Real(0.25);
	EXPECT_EQ(hits_at(Kit{{"tt_spin", "tt_wide"}, {}}, dist, CMD_SKILL_R), 0);
}

// ---------------------------------------------------------------------------
// Checksums (6.5)

TEST(Passives, TheRaidChecksumFoldsPassivesOnlyOnceEverIsSet) {
	World w = tree_world();
	add(w, "player", 1);
	ASSERT_EQ(w.passives_state().ever, 0);
	const uint64_t raid = w.raid_checksum();
	const uint64_t combat = w.checksum();
	const uint64_t passives = w.passives_checksum();
	PassiveState s = w.passives_state();
	s.actors[5].stacks[0] = 3;
	w.passives_restore(s);
	EXPECT_NE(w.passives_checksum(), passives) << "passives_checksum covers the whole state";
	EXPECT_EQ(w.raid_checksum(), raid) << "ever 0: not folded";
	s.ever = 1;
	w.passives_restore(s);
	EXPECT_NE(w.raid_checksum(), raid) << "ever 1: folded";
	EXPECT_EQ(w.checksum(), combat) << "the combat checksum never covers it";

	// A spawn with a learned set, even an empty one, sets ever: the raid checksum moves, the combat one does not.
	World a = tree_world();
	add(a, "player", 1);
	World b = tree_world();
	add(b, "player", 1, Kit{{}, {}});
	EXPECT_EQ(b.passives_state().ever, 1);
	EXPECT_NE(a.raid_checksum(), b.raid_checksum());
	EXPECT_EQ(a.checksum(), b.checksum());
	steps(a, 30);
	steps(b, 30);
	EXPECT_EQ(a.checksum(), b.checksum()) << "nothing learned: the same fight";
}
