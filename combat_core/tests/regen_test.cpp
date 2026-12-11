// SPEC-0002, heal-over-time consumables (docs/specs/0002-heal-over-time-consumables.md; regen.h, regen.cpp): the
// drink's commit and its linear schedule (AC-1), a stagger or a cancel in the startup keeping the potion (AC-2),
// damage not stopping the regen (AC-3), a second drink replacing the rest (AC-4), going down ending it (AC-5; here,
// not in downed_test.cpp, which is past the 600-line cap), USE_UTILITY starting the drink (AC-6), and the regen
// living in State, so a snapshot restores it (AC-7's determinism; the replay corpus has replays/r16_regen_drink.json).
#include "test_util.h"

#include "combat/data.h"
#include "combat/regen.h"

using namespace combat;
using namespace combat::test;

namespace {

constexpr int E = 1;          // a player of squad 2, the enemy
constexpr int kPotions = 3;   // in P's bag
constexpr int kMaxHp = 850;   // the spec's hero (AC-1: 400/850)

json regen_level() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"raid",
					{{"preset", "test"},
							{"seams", json::array({json{{"x", 0}, {"z", -30}}, json{{"x", 30}, {"z", 0}}, json{{"x", -30}, {"z", 0}}})}}},
	};
}

int potion_of(const World &w) {
	return w.raid_data().items.find("healing_potion");
}

// A raid level with P (squad 1, 850 health, kPotions potions in its bag, or `worn_potions` in utility slot 1) at the
// origin and E (squad 2) 20 m east; tick 1 run, its events drained.
World regen_world(int worn_potions = 0) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(regen_level().dump(), err)) << err;
	EXPECT_TRUE(w.ensure_linked(err)) << err;
	Loadout lo;
	lo.max_hp = kMaxHp;
	if (worn_potions > 0) {
		lo.worn[WORN_UTILITY] = potion_of(w);
		lo.worn_count[WORN_UTILITY] = worn_potions;
	} else {
		lo.bag[0] = potion_of(w);
		lo.bag_count[0] = kPotions;
	}
	EXPECT_EQ(w.spawn("player", 1, lo), P) << w.last_error();
	EXPECT_EQ(w.spawn("player", 2), E) << w.last_error();
	place(w, P, 0, 0, 0, -1);
	place(w, E, 20, 0, 0, 1);
	steps(w, 1);
	w.drain_events();
	return w;
}

const HealDef &tonic_heal(const World &w) {
	return move_def(w, "drink_tonic").heal;
}

int32_t hp_left(const World &w, int a) {
	int32_t hp = 0;
	int32_t ticks = 0;
	w.regen_left(a, hp, ticks);
	return hp;
}

// Presses TONIC and steps to the commit (EV_HEAL); returns that tick, 0 if it never came in 60 ticks.
uint64_t drink(World &w, int a = P) {
	press(w, a, CMD_TONIC);
	for (int n = 0; n < 60; ++n) {
		if (first(step1(w), EV_HEAL, a) != nullptr) {
			return w.tick();
		}
	}
	ADD_FAILURE() << "the drink never committed";
	return 0;
}

// E, 1.5 m north of P and facing it, swings a light; returns the tick its hit landed on P (0: none in 60 ticks).
uint64_t enemy_light(World &w) {
	const ActorState &p = actor(w, P);
	place(w, E, p.pos.x, p.pos.z - Real(1.5), 0, 1);
	press(w, E, CMD_LIGHT);
	for (int n = 0; n < 60; ++n) {
		const std::vector<Event> ev = step1(w);
		for (const Event &e : ev) {
			if (e.type == EV_HIT && e.actor == E && e.other == P) {
				return w.tick();
			}
		}
	}
	return 0;
}

} // namespace

// The tunables the spec accepted (§4, Pablo 2026-12-11): 300 health over 300 ticks, a 45-frame drink committing on
// frame 30, walking at half speed; items.json's potion agrees with the drink.
TEST(Regen, TheDrinkAndThePotionCarryTheSpecDefaults) {
	const World w = regen_world();
	const MoveDef &md = move_def(w, "drink_tonic");
	EXPECT_EQ(md.heal.amount, 300);
	EXPECT_EQ(md.heal.ticks, 300);
	EXPECT_EQ(md.heal.frame, 30);
	EXPECT_EQ(md.total(), 45);
	EXPECT_EQ(md.cast_walk_permille, 500);
	const ItemDef &potion = w.raid_data().items.items[potion_of(w)];
	EXPECT_EQ(potion.heal, md.heal.amount);
	EXPECT_EQ(potion.heal_ticks, md.heal.ticks);
}

// The schedule's integer math: every dose sums to itself exactly and no tick runs ahead of the line.
TEST(Regen, TheScheduleSumsExactlyAndNeverRunsAhead) {
	for (const int dose : {1, 7, 100, 300, 301, 1000, kMaxRegenDose}) {
		for (const int ticks : {1, 2, 7, 300, 599, kMaxRegenTicks}) {
			int32_t sum = 0;
			for (int k = 0; k < ticks; ++k) {
				const int32_t gain = regen_given(dose, ticks, k + 1) - regen_given(dose, ticks, k);
				ASSERT_GE(gain, 0);
				sum += gain;
				ASSERT_LE(int64_t(sum) * ticks, int64_t(dose) * (k + 1)) << dose << " over " << ticks << ", tick " << k;
			}
			EXPECT_EQ(sum, dose) << dose << " over " << ticks;
		}
	}
}

// AC-1: at 400/850 the drink commits on frame 30 with nothing given, then heal.ticks later the hero is at 700, every
// tick in between exactly on the linear schedule; one potion is gone.
TEST(Regen, AC1_TheDoseComesLinearlyOverHealTicks) {
	World w = regen_world();
	const HealDef &hd = tonic_heal(w);
	set_hp(w, P, 400);
	press(w, P, CMD_TONIC);
	uint64_t start = 0;
	const Event *heal = nullptr;
	std::vector<Event> ev;
	for (int n = 0; n < 60 && heal == nullptr; ++n) {
		ev = step1(w);
		if (const Event *s = first(ev, EV_MOVE_START, P); s != nullptr && s->move == move_id(w, "drink_tonic")) {
			start = w.tick();
		}
		heal = first(ev, EV_HEAL, P);
	}
	ASSERT_NE(heal, nullptr);
	EXPECT_EQ(w.tick() - start, 29u) << "frame 30";
	EXPECT_EQ(heal->value, 0) << "nothing on the commit tick";
	EXPECT_EQ(heal->value2, hd.amount);
	EXPECT_EQ(heal->detail, hd.amount);
	EXPECT_EQ(actor(w, P).hp, 400);
	EXPECT_EQ(actor(w, P).belt[0], kPotions - 1);
	EXPECT_EQ(hp_left(w, P), hd.amount);
	for (int k = 1; k <= hd.ticks; ++k) {
		ev = step1(w);
		ASSERT_EQ(actor(w, P).hp, 400 + regen_given(hd.amount, hd.ticks, k)) << "tick " << k;
		if (k < hd.ticks) {
			ASSERT_EQ(count(ev, EV_REGEN_END, P), 0) << "tick " << k;
			ASSERT_EQ(count(ev, EV_REGEN_TICK, P), k % kRegenTickEvery == 0 ? 1 : 0) << "tick " << k;
		}
	}
	EXPECT_EQ(actor(w, P).hp, 700);
	const Event *end = first(ev, EV_REGEN_END, P);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, REGEN_DONE);
	EXPECT_EQ(end->value, 0);
	EXPECT_EQ(actor(w, P).regen, 0);
	steps(w, 30);
	EXPECT_EQ(actor(w, P).hp, 700) << "nothing after the dose";
}

// A dose past max_hp is capped there and still ends on schedule.
TEST(Regen, ADosePastMaxHpStopsAtMaxHp) {
	World w = regen_world();
	set_hp(w, P, kMaxHp - 50);
	ASSERT_NE(drink(w), 0u);
	const std::vector<Event> ev = steps(w, tonic_heal(w).ticks);
	EXPECT_EQ(actor(w, P).hp, kMaxHp);
	ASSERT_NE(first(ev, EV_REGEN_END, P), nullptr);
	EXPECT_EQ(first(ev, EV_REGEN_END, P)->detail, REGEN_DONE);
}

// AC-2: a stagger in the drink's startup ends it: no heal, no regen, the belt as it was.
TEST(Regen, AC2_AStaggerInTheStartupKeepsThePotion) {
	World w = regen_world();
	set_hp(w, P, 400);
	press(w, P, CMD_TONIC);
	steps(w, 10);
	ASSERT_EQ(actor(w, P).move, move_id(w, "drink_tonic"));
	force(w, P, "stagger");
	const std::vector<Event> ev = steps(w, 90);
	EXPECT_EQ(count(ev, EV_HEAL, P), 0);
	EXPECT_EQ(actor(w, P).regen, 0);
	EXPECT_EQ(actor(w, P).belt[0], kPotions);
	EXPECT_EQ(item_count(w.raid_state().players[0].bag[0]), kPotions);
	EXPECT_EQ(actor(w, P).hp, 400);
}

// §3: an attack pressed in the startup cancels the drink into it, and the potion is kept.
TEST(Regen, AnAttackPressedInTheStartupCancelsTheDrinkAndKeepsThePotion) {
	World w = regen_world();
	set_hp(w, P, 400);
	press(w, P, CMD_TONIC);
	steps(w, 10);
	press(w, P, CMD_LIGHT);
	const std::vector<Event> ev = steps(w, 60);
	const Event *s = first(ev, EV_MOVE_START, P);
	ASSERT_NE(s, nullptr);
	EXPECT_NE(s->move, move_id(w, "drink_tonic"));
	EXPECT_EQ(count(ev, EV_HEAL, P), 0);
	EXPECT_EQ(actor(w, P).belt[0], kPotions);
}

// §3: the drinker walks at half speed, no faster.
TEST(Regen, TheDrinkerWalksAtHalfSpeed) {
	World w = regen_world();
	set_hp(w, P, 400);
	press(w, P, CMD_TONIC);
	steps(w, 2);
	hold(w, P, 0, -1);
	steps(w, 25);
	ASSERT_EQ(actor(w, P).move, move_id(w, "drink_tonic"));
	EXPECT_GT(actor(w, P).walk_mps, Real(0)) << "it walks";
	EXPECT_LE(actor(w, P).walk_mps, kind_of(w, P).run_speed * Real(0.5) + Real(1e-3)) << "at most half the run";
}

// AC-3: damage taken during the regen does not stop it.
TEST(Regen, AC3_DamageDoesNotStopTheRegen) {
	World w = regen_world();
	set_hp(w, P, 400);
	ASSERT_NE(drink(w), 0u);
	steps(w, 20);
	const int32_t before = actor(w, P).hp;
	ASSERT_NE(enemy_light(w), 0u);
	EXPECT_LT(actor(w, P).hp, before + 60) << "the hit took health";
	EXPECT_NE(actor(w, P).regen, 0) << "the regen runs on";
	const int32_t left = hp_left(w, P);
	const int32_t at_hit = actor(w, P).hp;
	place(w, E, 20, 0, 0, 1);
	const std::vector<Event> ev = steps(w, tonic_heal(w).ticks);
	const Event *end = first(ev, EV_REGEN_END, P);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, REGEN_DONE);
	EXPECT_EQ(actor(w, P).hp, at_hit + left) << "the rest of the dose came";
}

// AC-4: a second drink with 120 left replaces it with a fresh dose (300 over 300 ticks), not 420.
TEST(Regen, AC4_ASecondDrinkReplacesTheRestNeverStacks) {
	World w = regen_world();
	const HealDef &hd = tonic_heal(w);
	set_hp(w, P, 100);
	const uint64_t pressed = w.tick();
	const uint64_t first_commit = drink(w);
	ASSERT_NE(first_commit, 0u);
	const int32_t lead = static_cast<int32_t>(first_commit - pressed); // ticks from the press to the commit
	while (hp_left(w, P) > 120 + lead) {
		step1(w);
	}
	ASSERT_EQ(hp_left(w, P), 120 + lead);
	ASSERT_NE(drink(w), 0u);
	// The drink's EV_HEAL tick also ended the first regen.
	const int32_t hp_at_commit = actor(w, P).hp;
	int32_t left = 0;
	int32_t ticks = 0;
	ASSERT_TRUE(w.regen_left(P, left, ticks));
	EXPECT_EQ(left, hd.amount) << "a fresh dose, not 120 + 300";
	EXPECT_EQ(ticks, hd.ticks);
	EXPECT_EQ(actor(w, P).belt[0], kPotions - 2);
	steps(w, hd.ticks);
	EXPECT_EQ(actor(w, P).hp, hp_at_commit + hd.amount);
}

TEST(Regen, AC4_TheReplacedRegenEndsWithWhatItHadLeft) {
	World w = regen_world();
	set_hp(w, P, 100);
	ASSERT_NE(drink(w), 0u);
	steps(w, 150);
	press(w, P, CMD_TONIC);
	const Event *end = nullptr;
	std::vector<Event> ev;
	for (int n = 0; n < 60 && end == nullptr; ++n) {
		ev = step1(w);
		end = first(ev, EV_REGEN_END, P);
	}
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, REGEN_REPLACED);
	EXPECT_EQ(end->value, tonic_heal(w).amount - 150 - 30) << "150 ticks, then the 30 to the second commit";
	EXPECT_NE(first(ev, EV_HEAL, P), nullptr) << "on the second drink's commit";
}

// AC-5: going down ends the regen (EV_REGEN_END downed) and nothing more comes.
TEST(Regen, AC5_GoingDownEndsTheRegen) {
	World w = regen_world();
	set_hp(w, P, 400);
	ASSERT_NE(drink(w), 0u);
	steps(w, 10);
	set_hp(w, P, 1);
	ASSERT_NE(enemy_light(w), 0u);
	std::vector<Event> ev = steps(w, 2);
	ASSERT_TRUE(w.is_down(P));
	const Event *end = first(ev, EV_REGEN_END, P);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, REGEN_DOWNED);
	EXPECT_GT(end->value, 0) << "what it never gave";
	EXPECT_EQ(actor(w, P).regen, 0);
	const int32_t hp = actor(w, P).hp;
	place(w, E, 20, 0, 0, 1);
	ev = steps(w, 120);
	EXPECT_EQ(actor(w, P).hp, hp);
	EXPECT_EQ(count(ev, EV_REGEN_TICK, P), 0);
}

// AC-6: a potion used through USE_UTILITY starts drink_tonic; no health on the press tick, none until the commit,
// and the potion is drunk from the utility slot then.
TEST(Regen, AC6_UseUtilityStartsTheDrink) {
	World w = regen_world(2);
	ASSERT_EQ(actor(w, P).belt[0], 2) << "#603: a utility slot's potions are the belt";
	set_hp(w, P, 400);
	RaidAction use;
	use.op = RAID_USE_UTILITY;
	use.index = 0;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, P, use));
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(count(ev, EV_HEAL, P), 0);
	EXPECT_EQ(count(ev, EV_ITEM_REFUSED, P), 0);
	EXPECT_EQ(actor(w, P).hp, 400) << "no health on the press tick";
	EXPECT_EQ(item_count(w.raid_state().players[0].worn[WORN_UTILITY]), 2) << "nothing taken on the press";
	ev = step1(w);
	const Event *s = first(ev, EV_MOVE_START, P);
	ASSERT_NE(s, nullptr);
	EXPECT_EQ(s->move, move_id(w, "drink_tonic"));
	ev = steps(w, 28);
	EXPECT_EQ(count(ev, EV_HEAL, P), 0);
	ev = step1(w);
	ASSERT_NE(first(ev, EV_HEAL, P), nullptr) << "frame 30";
	EXPECT_EQ(item_count(w.raid_state().players[0].worn[WORN_UTILITY]), 1);
	EXPECT_EQ(actor(w, P).belt[0], 1);
	EXPECT_NE(actor(w, P).regen, 0);
}

TEST(Regen, AC6_UseUtilityAtFullHealthIsRefused) {
	World w = regen_world(2);
	RaidAction use;
	use.op = RAID_USE_UTILITY;
	use.index = 0;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, P, use));
	const std::vector<Event> ev = steps(w, 40);
	EXPECT_NE(first(ev, EV_ITEM_REFUSED, P), nullptr);
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0);
	EXPECT_EQ(item_count(w.raid_state().players[0].worn[WORN_UTILITY]), 2);
}

// AC-7: the regen is State (ActorState::regen), so a snapshot taken mid-regen replays to the same health and checksum.
// A bot (bots_raid.cpp bot_drink) drinks once and lets the regen run: under half health and unhit it would be free
// again on frame 45 with ~15 HP in, so without its regen check it chain-drank and each drink threw the last away.
TEST(Regen, ABotDrinksOnceAndLetsTheRegenRun) {
	World w = regen_world();
	ASSERT_TRUE(w.set_bot(P, BOT_NORMAL));
	set_hp(w, P, 340);
	const std::vector<Event> ev = steps(w, 400);
	EXPECT_EQ(count(ev, EV_HEAL, P), 1) << "one drink while its regen runs";
	int replaced = 0;
	for (const Event &e : ev) {
		replaced += e.type == EV_REGEN_END && e.actor == P && e.detail == REGEN_REPLACED;
	}
	EXPECT_EQ(replaced, 0);
	EXPECT_EQ(actor(w, P).hp, 340 + tonic_heal(w).amount);
}

TEST(Regen, AC7_ASnapshotMidRegenReplaysTheSame) {
	World w = regen_world();
	set_hp(w, P, 400);
	ASSERT_NE(drink(w), 0u);
	steps(w, 40);
	const State snap = w.snapshot();
	const RaidState raid = w.raid_snapshot();
	steps(w, 100);
	const uint64_t sum = w.checksum();
	const int32_t hp = actor(w, P).hp;
	w.restore(snap);
	w.raid_restore(raid);
	steps(w, 100);
	EXPECT_EQ(w.checksum(), sum);
	EXPECT_EQ(actor(w, P).hp, hp);
}

// A heal over time is a drink's: a move with heal.ticks > 1 and no belt slot is refused, and so are ticks past the cap.
TEST(Regen, HealTicksWithoutABeltIsRefused) {
	std::string err;
	GameData d;
	json m = json::parse(read_text(poses_path("moves/drink_tonic.json")));
	m["heal"]["amount"] = 300;
	m["heal"]["ticks"] = 300;
	EXPECT_TRUE(load_moves_json(d, m.dump(), err)) << err;
	json no_belt = m;
	no_belt.erase("belt_slot");
	EXPECT_FALSE(load_moves_json(d, no_belt.dump(), err));
	EXPECT_NE(err.find("belt_slot"), std::string::npos) << err;
	json too_long = m;
	too_long["heal"]["ticks"] = kMaxRegenTicks + 1;
	EXPECT_FALSE(load_moves_json(d, too_long.dump(), err));
}

// AC-7: the corpus's regen replay (replays/r16_regen_drink.json, which wasm/verify_determinism.mjs runs native vs
// WASM) keeps its committed checksum: the drink, the regen ticks, the replace and the end, as committed.
TEST(Regen, AC7_TheRegenReplayKeepsItsChecksum) {
	Script s;
	std::string err;
	ASSERT_TRUE(parse_script(read_text(repo_dir::repo() + "/replays/r16_regen_drink.json"), s, err)) << err;
	World w;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(spawn_script(w, s, err)) << err;
	std::vector<Event> ev;
	while (w.tick() < s.ticks) {
		apply_script_tick(w, s, w.tick() + 1);
		ASSERT_TRUE(w.step());
		for (const Event &e : w.drain_events()) {
			ev.push_back(e);
		}
	}
	const std::vector<Event> ends = of_type(ev, EV_REGEN_END);
	ASSERT_EQ(ends.size(), 2u);
	EXPECT_EQ(ends[0].detail, REGEN_REPLACED);
	EXPECT_EQ(ends[1].detail, REGEN_DONE);
	EXPECT_EQ(count(ev, EV_HEAL, P), 2);
	EXPECT_EQ(checksum_hex(w.checksum()), s.expect_checksum);
}
