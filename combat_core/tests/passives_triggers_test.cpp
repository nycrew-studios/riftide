// The passive module's triggered effects and counters (skills_v2 step 7, docs/research/skill-loadout.md 6.2, P4e):
// every effect lands exactly one tick after its event (an event on tick t fills bank[t & 1], step_passives(t + 1)
// applies it): a kill's refund and heal (none for a killer KO'd on the same tick), an own refund capped by
// stacks_below, an others refund once per use, a flat cut, stamina restores, stacks added, cleared, expired and read
// per stack, momentum consumed by the light hits after a skill, a respawn clearing the counters, and a downed then
// KO'd victim crediting one kill. Each world with a learned set is played beside one without (same inputs, same
// ticks); EV_PASSIVE names the effects that landed. The test tree is the player kind's table (passives_fixture.h).
#include "passives_fixture.h"

#include <functional>
#include <string>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

// A world played tick by tick: ev[k] is tick k's events and val[k] the probe after it (k from 1; val[0] before).
struct Played {
	std::vector<std::vector<Event>> ev;
	std::vector<std::vector<double>> val;
};

using Drive = std::function<void(World &, int)>;
using Probe = std::function<std::vector<double>(const World &)>;

// drive(w, k) pushes tick k's inputs (stamped w.tick() + 1, as press does), then the world steps.
Played run(World &w, int ticks, const Drive &drive, const Probe &probe) {
	Played r;
	r.ev.emplace_back();
	r.val.push_back(probe(w));
	for (int k = 1; k <= ticks; ++k) {
		if (drive) {
			drive(w, k);
		}
		r.ev.push_back(step1(w));
		r.val.push_back(probe(w));
	}
	return r;
}

// The first tick (at or after `from`) with an event that `pred` takes; 0 for none.
int first_tick(const Played &r, const std::function<bool(const Event &)> &pred, int from = 1) {
	for (int k = from; k < static_cast<int>(r.ev.size()); ++k) {
		for (const Event &e : r.ev[k]) {
			if (pred(e)) {
				return k;
			}
		}
	}
	return 0;
}

std::function<bool(const Event &)> is(int type, int actor) {
	return [type, actor](const Event &e) { return e.type == type && e.actor == actor; };
}

std::function<bool(const Event &)> hit_with(int attacker, int move) {
	return [attacker, move](const Event &e) { return e.type == EV_HIT && e.actor == attacker && e.move == move; };
}

int hits_on_tick(const Played &r, int k, int attacker) {
	return static_cast<int>(hits_by(r.ev[k], attacker).size());
}

// EV_PASSIVE for `actor` on tick k: exactly one, whose value holds every bit of `bits`.
void expect_passive(const Played &r, int k, int actor, uint32_t bits) {
	const std::vector<Event> p = passive_events(r.ev[k], actor);
	ASSERT_EQ(p.size(), 1u) << "tick " << k;
	EXPECT_EQ(static_cast<uint32_t>(p[0].value) & bits, bits) << "fired " << p[0].value;
	EXPECT_EQ(p[0].other, -1);
	EXPECT_EQ(p[0].move, -1);
}

int64_t i64(double v) {
	return static_cast<int64_t>(v);
}

// A cooldown's refund at `permille` of what remains (step_passives' integer maths).
int64_t refund(double remaining, int permille) {
	return i64(remaining) * permille / 1000;
}

Probe cooldowns(const World &w, std::initializer_list<const char *> moves) {
	std::vector<int> ids;
	for (const char *m : moves) {
		ids.push_back(move_id(w, m));
	}
	return [ids](const World &x) {
		std::vector<double> v;
		for (const int m : ids) {
			v.push_back(actor(x, P).cooldown[m]);
		}
		return v;
	};
}

} // namespace

// ---------------------------------------------------------------------------
// Kills

TEST(PassiveTriggers, AKillRefundsTheBarOneTickLater) {
	const std::vector<std::string> bar = {"gap_closer", "spinning_attack", "finisher"};
	const auto play = [&bar](const Kit &k) {
		World w = duel(k);
		set_hp(w, D, 1);
		return run(w, 60, [](World &x, int t) {
			if (t == 1) {
				press(x, P, CMD_SKILL_Q);
			} }, cooldowns(w, {"gap_closer", "spinning_attack", "finisher"}));
	};
	const Played a = play(no_passives(bar));
	const Played b = play(Kit{{"tt_leap", "tt_spin", "tt_stab", "tt_relentless"}, bar});
	const auto killed = [](const Event &e) { return e.type == EV_KO && e.actor == D && e.other == P; };
	const int t = first_tick(b, killed);
	ASSERT_GT(t, 0) << "gap_closer KO'd D";
	ASSERT_EQ(first_tick(a, killed), t);
	EXPECT_EQ(a.val[t], b.val[t]) << "nothing on the kill's own tick";
	EXPECT_TRUE(passive_events(b.ev[t], P).empty());
	ASSERT_GT(b.val[t][0], 0);
	EXPECT_EQ(i64(a.val[t + 1][0]) - i64(b.val[t + 1][0]), refund(b.val[t][0], 300)) << "scope bar: gap_closer's slot";
	EXPECT_EQ(b.val[t + 1][1], 0) << "an idle slot stays at 0";
	EXPECT_EQ(b.val[t + 1][2], 0);
	expect_passive(b, t + 1, P, fired_bit(PE_COOLDOWN_REFUND));
	EXPECT_EQ(first_tick(a, is(EV_PASSIVE, P)), 0) << "no learned set, no EV_PASSIVE";
}

TEST(PassiveTriggers, AKillHealsOneTickLater) {
	const auto play = [](const Kit &k) {
		World w = duel(k);
		set_hp(w, P, 500);
		set_hp(w, D, 1);
		return run(w, 40, [](World &x, int t) {
			if (t == 1) {
				press(x, P, CMD_LIGHT);
			} }, [](const World &x) { return std::vector<double>{double(actor(x, P).hp)}; });
	};
	const Played a = play(no_passives());
	const Played b = play(Kit{{"tt_mend"}, {}});
	const int t = first_tick(b, is(EV_KO, D));
	ASSERT_GT(t, 0);
	EXPECT_EQ(b.val[t][0], 500);
	EXPECT_EQ(a.val[t + 1][0], 500);
	EXPECT_EQ(b.val[t + 1][0], 550) << "50 permille of max_hp 1000";
	expect_passive(b, t + 1, P, fired_bit(PE_HEAL));
}

// A heal that lands nothing (the killer at full health) names nothing: no EV_PASSIVE for it.
TEST(PassiveTriggers, AHealAtFullHealthFiresNothing) {
	World w = duel(Kit{{"tt_mend"}, {}});
	set_hp(w, D, 1);
	press(w, P, CMD_LIGHT);
	ASSERT_FALSE(step_until(w, EV_KO, D, 40).empty());
	EXPECT_EQ(actor(w, P).hp, actor(w, P).max_hp);
	const std::vector<Event> next = step1(w);
	EXPECT_EQ(actor(w, P).hp, actor(w, P).max_hp);
	EXPECT_TRUE(passive_events(next, P).empty()) << "the heal applied nothing";
}

// The killer is KO'd on its kill's tick by a third player: its pending heal is dropped, never applied.
TEST(PassiveTriggers, AKillerKOdOnItsKillsTickIsNotHealed) {
	constexpr int V = 0; // the victim, squad 1
	constexpr int E = 1; // the killer, squad 2, with tt_mend
	constexpr int F = 2; // squad 3, behind the killer
	for (const bool third : {false, true}) {
		SCOPED_TRACE(third ? "the killer KO'd on the same tick" : "the killer stands");
		World w = tree_world();
		EXPECT_EQ(add(w, "player", 1), V);
		EXPECT_EQ(add(w, "player", 2, Kit{{"tt_mend"}, {}}), E);
		EXPECT_EQ(add(w, "player", 3), F);
		place(w, V, 0, Real(-1.5), 0, 1);
		place(w, E, 0, 0, 0, -1);
		place(w, F, 0, Real(1.5), 0, -1);
		set_hp(w, V, 1);
		set_hp(w, E, 1);
		press(w, E, CMD_LIGHT);
		if (third) {
			press(w, F, CMD_LIGHT); // both light_1s land on the same tick: E's on V first (actor order), then F's on E
		}
		const std::vector<Event> ev = step_until(w, EV_KO, V, 40);
		ASSERT_FALSE(ev.empty());
		const uint64_t t = w.tick();
		EXPECT_EQ(first(ev, EV_KO, E) != nullptr, third);
		const std::vector<Event> next = step1(w);
		if (third) {
			EXPECT_TRUE(actor(w, E).ko);
			EXPECT_EQ(actor(w, E).hp, 0) << "no heal while KO'd";
			EXPECT_TRUE(passive_events(next, E).empty());
			const PassiveBank &bank = w.passives_state().actors[E].bank[t & 1];
			EXPECT_EQ(bank.heal_permille, 0) << "the bank was cleared";
			EXPECT_EQ(bank.fired, 0u);
		} else {
			EXPECT_EQ(actor(w, E).hp, 51);
		}
	}
}

// In a raid every player goes down first (downed.h): the victim's EV_DOWN is the kill, and its later EV_KO (the bleed
// running out, credited to its downer) credits nothing more.
TEST(PassiveTriggers, ADownedThenKOdVictimCreditsOneKill) {
	const json level = {
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"raid",
					{{"preset", "test"},
							{"seams", json::array({json{{"x", 30}, {"z", 0}}, json{{"x", -30}, {"z", 0}}, json{{"x", 0}, {"z", 30}}})}}},
	};
	World w = tree_world({}, nullptr, level);
	const std::vector<std::string> bar = {"gap_closer"};
	EXPECT_EQ(add(w, "player", 1, Kit{{"tt_leap", "tt_relentless"}, bar}), P);
	EXPECT_EQ(add(w, "player", 2), D);
	face_off(w, Real(2.0));
	set_hp(w, D, 1);
	press(w, P, CMD_SKILL_Q);
	std::vector<Event> all = step_until(w, EV_DOWN, D, 60);
	ASSERT_FALSE(all.empty());
	const uint64_t down = w.tick();
	ASSERT_EQ(first(all, EV_DOWN, D)->other, P);
	for (const Event &e : steps(w, 30)) {
		all.push_back(e);
	}
	DownState ds = w.down_snapshot();
	ds.players[actor(w, D).player_slot].pool = 1; // the next tick's bleed empties it
	w.down_restore(ds);
	for (const Event &e : steps(w, 30)) {
		all.push_back(e);
	}
	const Event *ko = first(all, EV_KO, D);
	ASSERT_NE(ko, nullptr) << "the bleed ran out";
	EXPECT_EQ(ko->other, P) << "credited to its downer";
	const std::vector<Event> p = passive_events(all, P);
	ASSERT_EQ(p.size(), 1u) << "one kill for one life";
	EXPECT_EQ(p[0].tick, down + 1);
	EXPECT_NE(p[0].value & static_cast<int32_t>(fired_bit(PE_COOLDOWN_REFUND)), 0);
	EXPECT_EQ(w.passives_state().actors[D].killed, 1);
}

// ---------------------------------------------------------------------------
// Refunds and cuts

// Tactical Strike's kin: each spinning_attack hit refunds 50 permille of its own slot while the tactical stacks (with
// this tick's pending adds) are below 5, and adds one. Three dummies around P: the first hitbox's 3 hits all refund
// (stacks 0, 1, 2 with the pending ones), the second's only 2 (3 and 4; the third sees 5).
TEST(PassiveTriggers, TheOwnRefundStopsAtFiveStacks) {
	const std::vector<std::string> bar = {"spinning_attack"};
	const auto play = [&bar](const Kit &k) {
		World w = tree_world();
		EXPECT_EQ(add(w, "player", 1, k), P);
		for (int n = 0; n < 3; ++n) {
			add(w, "dummy", 0);
		}
		place(w, P, 0, 0, 0, -1);
		place(w, 1, Real(1.2), 0, 0, 1);
		place(w, 2, Real(-1.2), 0, 0, 1);
		place(w, 3, 0, Real(-1.2), 0, 1);
		const int spin = move_id(w, "spinning_attack");
		const int tactical = k.learned ? counter_index(w, "tactical") : 0;
		return run(w, 90, [](World &x, int t) {
			if (t == 1) {
				press(x, P, CMD_SKILL_Q);
			} }, [spin, tactical](const World &x) { return std::vector<double>{double(actor(x, P).cooldown[spin]), double(x.passive_stacks(P, tactical))}; });
	};
	const Played a = play(no_passives(bar));
	const Played b = play(Kit{{"tt_spin", "tt_tactical"}, bar});
	const int t1 = first_tick(b, is(EV_HIT, P));
	ASSERT_GT(t1, 0);
	ASSERT_EQ(hits_on_tick(b, t1, P), 3) << "the first hitbox meets all three on one tick";
	const int t2 = first_tick(b, is(EV_HIT, P), t1 + 1);
	ASSERT_GT(t2, 0);
	ASSERT_EQ(hits_on_tick(b, t2, P), 3) << "the second hitbox meets all three on one tick";
	const auto delta = [&a, &b](int k) { return i64(a.val[k][0]) - i64(b.val[k][0]); };
	EXPECT_EQ(delta(t1), 0);
	EXPECT_EQ(b.val[t1][1], 0);
	EXPECT_EQ(delta(t1 + 1), refund(b.val[t1][0], 150)) << "three refunds of 50";
	EXPECT_EQ(b.val[t1 + 1][1], 3);
	EXPECT_EQ(delta(t2), delta(t1 + 1));
	EXPECT_EQ(b.val[t2][1], 3);
	EXPECT_EQ(delta(t2 + 1) - delta(t2), refund(b.val[t2][0], 100)) << "two refunds: the third hit saw 5 stacks";
	EXPECT_EQ(b.val[t2 + 1][1], 5) << "six adds, capped at 5";
	expect_passive(b, t1 + 1, P, fired_bit(PE_COOLDOWN_REFUND) | fired_bit(PE_STACK_ADD));
}

// Tactician's kin: finisher's hit refunds 200 permille of every other bar slot, once per use (two targets, one
// refund), and a new start of finisher arms it again.
TEST(PassiveTriggers, AnOthersRefundFiresOncePerUse) {
	const std::vector<std::string> bar = {"finisher", "gap_closer", "spinning_attack"};
	const auto set_up = [](World &w) {
		place(w, P, 0, 0, 0, -1);
		place(w, 1, Real(0.4), Real(-1.5), 0, 1);
		place(w, 2, Real(-0.4), Real(-1.5), 0, 1);
	};
	const int second_use = 60 + move_def(tree_world(), "finisher").cooldown_frames + 60;
	const auto play = [&](const Kit &k) {
		World w = tree_world();
		EXPECT_EQ(add(w, "player", 1, k), P);
		add(w, "dummy", 0);
		add(w, "dummy", 0);
		set_up(w);
		return run(w, second_use + 100, [&set_up, second_use](World &x, int t) {
			if (t == 1 || t == second_use - 60) {
				set_up(x);
				press(x, P, CMD_SKILL_E); // gap_closer: its slot starts cooling
			} else if (t == 60 || t == second_use) {
				set_up(x);
				press(x, P, CMD_SKILL_Q); // finisher
			} }, cooldowns(w, {"gap_closer", "finisher", "spinning_attack"}));
	};
	const Played a = play(no_passives(bar));
	const Played b = play(Kit{{"tt_stab", "tt_leap", "tt_spin", "tt_tactician"}, bar});
	World w = tree_world();
	const int finisher = move_id(w, "finisher");
	const auto delta = [&a, &b](int k, int slot) { return i64(a.val[k][slot]) - i64(b.val[k][slot]); };
	for (const int from : {60, second_use}) {
		SCOPED_TRACE(from);
		const int t = first_tick(b, hit_with(P, finisher), from);
		ASSERT_GT(t, 0);
		ASSERT_EQ(first_tick(a, hit_with(P, finisher), from), t);
		ASSERT_EQ(hits_on_tick(b, t, P), 2) << "finisher meets both dummies on one tick";
		ASSERT_GT(b.val[t][0], 0) << "gap_closer is cooling";
		const int64_t before = delta(t, 0);
		EXPECT_EQ(delta(t + 1, 0) - before, refund(b.val[t][0], 200)) << "once per use: 200, not 400";
		EXPECT_EQ(delta(t + 1, 1), 0) << "not its own slot";
		EXPECT_EQ(b.val[t + 1][2], 0);
		expect_passive(b, t + 1, P, fired_bit(PE_COOLDOWN_REFUND));
	}
}

// Pressing Edge's kin: an attack's hit cuts 18 ticks off every bar slot's cooldown.
TEST(PassiveTriggers, AFlatCutTakesTicksOffTheBar) {
	const std::vector<std::string> bar = {"gap_closer"};
	const auto play = [&bar](const Kit &k) {
		World w = duel(k);
		return run(w, 90, [](World &x, int t) {
			if (t == 1) {
				press(x, P, CMD_SKILL_Q); // gap_closer: a skill, not an attack, cuts nothing
			} else if (t == 50) {
				face_off(x, Real(1.6));
				press(x, P, CMD_LIGHT);
			} }, cooldowns(w, {"gap_closer"}));
	};
	const Played a = play(no_passives(bar));
	const Played b = play(Kit{{"tt_leap", "tt_pressing"}, bar});
	World w = tree_world();
	const int t = first_tick(b, hit_with(P, move_id(w, "light_1")));
	ASSERT_GT(t, 0);
	for (int k = 1; k <= t; ++k) {
		ASSERT_EQ(a.val[k][0], b.val[k][0]) << "tick " << k;
	}
	ASSERT_GE(b.val[t][0], 18);
	EXPECT_EQ(i64(a.val[t + 1][0]) - i64(b.val[t + 1][0]), 18);
	expect_passive(b, t + 1, P, fired_bit(PE_COOLDOWN_CUT));
}

// ---------------------------------------------------------------------------
// Restores

TEST(PassiveTriggers, ASkillsHitRestoresStaminaOneTickLater) {
	const std::vector<std::string> bar = {"gap_closer"};
	const auto play = [&bar](const Kit &k) {
		World w = duel(k);
		set_stamina(w, P, 50);
		return run(w, 40, [](World &x, int t) {
			if (t == 1) {
				press(x, P, CMD_SKILL_Q);
			} }, [](const World &x) { return std::vector<double>{actor(x, P).stamina}; });
	};
	const Played a = play(no_passives(bar));
	const Played b = play(Kit{{"tt_leap", "tt_invigorate"}, bar});
	const int t = first_tick(b, is(EV_HIT, P));
	ASSERT_GT(t, 0);
	EXPECT_EQ(a.val[t][0], b.val[t][0]);
	EXPECT_NEAR(b.val[t + 1][0] - a.val[t + 1][0], 15.0, 1e-4);
	expect_passive(b, t + 1, P, fired_bit(PE_STAMINA_RESTORE));
}

TEST(PassiveTriggers, AnEvadeRestoresStamina) {
	const auto play = [](const Kit &k) {
		World w = duel(k, no_passives(), Real(1.2));
		// D's light_1 strikes sooner since the Rig v2 lights (#2039); P's dodge, pressed on 7 (4 to 8 evade), is invulnerable
		// from its frame 5.
		return run(w, 40, [](World &x, int t) {
			if (t == 1) {
				press(x, D, CMD_LIGHT);
			} else if (t == 7) {
				press(x, P, CMD_DODGE_BACK);
			} }, [](const World &x) { return std::vector<double>{actor(x, P).stamina}; });
	};
	const Played a = play(no_passives());
	const Played b = play(Kit{{"tt_evade"}, {}});
	const int t = first_tick(b, is(EV_EVADE, P));
	ASSERT_GT(t, 0) << "P's dodge evaded D's light_1";
	EXPECT_EQ(a.val[t][0], b.val[t][0]);
	EXPECT_NEAR(b.val[t + 1][0] - a.val[t + 1][0], 10.0, 1e-4);
	expect_passive(b, t + 1, P, fired_bit(PE_STAMINA_RESTORE));
}

// A dodge upgraded into a skill (#100, EV_MOVE_UPGRADE) starts that skill: the skill trigger fires as on EV_MOVE_START.
TEST(PassiveTriggers, ADodgeUpgradedIntoASkillFiresTheSkillTrigger) {
	const auto play = [](const Kit &k) {
		// The sword player has no chords since #2062: Shift + E upgrades the dodge as the wizard's chords do.
		World w = tree_world({}, shift_e_chord);
		EXPECT_EQ(add(w, "player", 1, k), P);
		EXPECT_EQ(add(w, "player", 2), D);
		face_off(w, Real(1.6));
		set_stamina(w, P, 50); // room for the restore (one into a full pool applies nothing)
		return run(w, 30, [](World &x, int t) {
			if (t == 1) {
				press(x, P, CMD_DODGE_BACK);
			} else if (t == 3) {
				press(x, P, CMD_SKILL_SE);
			} }, [](const World &x) { return std::vector<double>{actor(x, P).stamina}; });
	};
	const Played a = play(no_passives());
	const Played b = play(Kit{{"tt_c_on_skill"}, {}});
	const int t = first_tick(b, is(EV_MOVE_UPGRADE, P));
	ASSERT_GT(t, 0) << "Shift + E upgraded the dodge";
	ASSERT_EQ(first_tick(a, is(EV_MOVE_UPGRADE, P)), t);
	EXPECT_EQ(first_tick(b, is(EV_PASSIVE, P)), t + 1) << "the dodge's own start is not a skill";
	EXPECT_EQ(a.val[t][0], b.val[t][0]);
	ASSERT_LT(b.val[t][0], 90.0) << "room for the restore";
	EXPECT_NEAR(b.val[t + 1][0] - a.val[t + 1][0], 10.0, 1e-4);
	expect_passive(b, t + 1, P, fired_bit(PE_STAMINA_RESTORE));
}

// ---------------------------------------------------------------------------
// Counters

namespace {

Probe stacks_of(const World &w, const char *counter) {
	const int c = counter_index(w, counter);
	return [c](const World &x) { return std::vector<double>{double(x.passive_stacks(P, c))}; };
}

} // namespace

TEST(PassiveTriggers, ABlockAddsAStackThatExpires) {
	World w = duel(Kit{{"tt_counter"}, {}});
	const PassiveCounterDef &def = player_table(w).counters[static_cast<size_t>(counter_index(w, "counter"))];
	ASSERT_EQ(def.duration_ticks, 300);
	const Played b = run(w, 400, [](World &x, int t) {
		if (t == 1) {
			press(x, P, CMD_GUARD);
		} else if (t == 4) {
			press(x, D, CMD_LIGHT);
		} }, stacks_of(w, "counter"));
	const int t = first_tick(b, is(EV_BLOCKED, P));
	ASSERT_GT(t, 0);
	EXPECT_EQ(b.val[t][0], 0) << "lands a tick later";
	EXPECT_TRUE(passive_events(b.ev[t], P).empty());
	EXPECT_EQ(b.val[t + 1][0], 1);
	expect_passive(b, t + 1, P, fired_bit(PE_STACK_ADD));
	ASSERT_LT(t + 1 + def.duration_ticks, static_cast<int>(b.val.size()));
	EXPECT_EQ(b.val[t + def.duration_ticks][0], 1);
	EXPECT_EQ(b.val[t + 1 + def.duration_ticks][0], 0) << "expires duration_ticks after its add";
}

TEST(PassiveTriggers, AHitTakenClearsTheCounter) {
	World w = duel(Kit{{"tt_counter", "tt_clear"}, {}});
	const Played b = run(w, 160, [](World &x, int t) {
		if (t == 1) {
			press(x, P, CMD_GUARD);
		} else if (t == 4) {
			press(x, D, CMD_LIGHT);
		} else if (t == 60) {
			press(x, P, CMD_GUARD_RELEASE);
		} else if (t == 100) {
			face_off(x, Real(1.6));
			press(x, D, CMD_LIGHT);
		} }, stacks_of(w, "counter"));
	const int blocked = first_tick(b, is(EV_BLOCKED, P));
	ASSERT_GT(blocked, 0);
	EXPECT_EQ(b.val[blocked + 1][0], 1);
	const int t = first_tick(b, [](const Event &e) { return e.type == EV_HIT && e.actor == D && e.other == P; });
	ASSERT_GT(t, 0) << "D's second light_1 landed on P";
	EXPECT_EQ(b.val[t][0], 1);
	EXPECT_EQ(b.val[t + 1][0], 0);
	expect_passive(b, t + 1, P, fired_bit(PE_STACK_CLEAR));
}

TEST(PassiveTriggers, PerStackDamageCountsTheBlocks) {
	const auto play = [](const Kit &k) {
		World w = duel(k);
		return run(w, 140, [](World &x, int t) {
			if (t == 1) {
				press(x, P, CMD_GUARD);
			} else if (t == 4 || t == 24) {
				press(x, D, CMD_LIGHT); // light_1, then light_2 off its cancel window: two blocks
			} else if (t == 110) {
				face_off(x, Real(1.6));
				press(x, P, CMD_LIGHT); // the attack drops the guard on its press tick
			} }, [k](const World &x) { return std::vector<double>{double(k.learned ? x.passive_stacks(P, counter_index(x, "counter")) : 0)}; });
	};
	const Played a = play(no_passives());
	const Played b = play(Kit{{"tt_counter"}, {}});
	const int t = first_tick(b, is(EV_HIT, P));
	ASSERT_GT(t, 0);
	ASSERT_EQ(first_tick(a, is(EV_HIT, P)), t);
	const int stacks = static_cast<int>(b.val[t - 1][0]);
	ASSERT_GE(stacks, 1) << "the blocks added stacks";
	EXPECT_EQ(stacks, 2) << "two blocks";
	const int base = hits_by(a.ev[t], P)[0].value;
	EXPECT_EQ(hits_by(b.ev[t], P)[0].value, scaled(base, 1000 + 30 * stacks));
}

// Momentum's kin: a skill's hit adds 2 (its cap); each attack hit while a stack is there takes +250 permille and
// consumes one at once.
TEST(PassiveTriggers, LightHitsAfterASkillConsumeMomentum) {
	const std::vector<std::string> bar = {"gap_closer"};
	const auto play = [&bar](const Kit &k) {
		World w = duel(k);
		const int light_3 = move_id(w, "light_3");
		return run(w, 200, [light_3](World &x, int t) {
			if (t == 1) {
				press(x, P, CMD_SKILL_Q);
			} else if (t == 70) {
				face_off(x, Real(1.6));
			}
			if (t >= 70 && t % 5 == 0 && actor(x, P).move != light_3 && t < 150) {
				press(x, P, CMD_LIGHT);
			} }, [k](const World &x) { return std::vector<double>{double(k.learned ? x.passive_stacks(P, counter_index(x, "momentum")) : 0)}; });
	};
	const Played a = play(no_passives(bar));
	const Played b = play(Kit{{"tt_leap", "tt_momentum"}, bar});
	World w = tree_world();
	const int tg = first_tick(b, hit_with(P, move_id(w, "gap_closer")));
	ASSERT_GT(tg, 0);
	EXPECT_EQ(b.val[tg][0], 0);
	EXPECT_EQ(b.val[tg + 1][0], 2);
	expect_passive(b, tg + 1, P, fired_bit(PE_STACK_ADD));
	const char *chain[] = {"light_1", "light_2", "light_3"};
	const int permille[] = {1250, 1250, 1000};
	const int left[] = {1, 0, 0};
	for (int i = 0; i < 3; ++i) {
		SCOPED_TRACE(chain[i]);
		const int t = first_tick(b, hit_with(P, move_id(w, chain[i])), 70);
		ASSERT_GT(t, 0);
		ASSERT_EQ(first_tick(a, hit_with(P, move_id(w, chain[i])), 70), t);
		const int base = hits_by(a.ev[t], P)[0].value;
		EXPECT_EQ(hits_by(b.ev[t], P)[0].value, scaled(base, permille[i]));
		EXPECT_EQ(b.val[t][0], left[i]) << "consumed in the hit's own tick";
	}
}

// A respawn clears the actor's stacks, expiries, banks and kill flag; its learned set stays (the loadout is kept).
TEST(PassiveTriggers, ARespawnClearsTheCounters) {
	const std::vector<std::string> bar = {"gap_closer"};
	World w = duel(Kit{{"tt_leap", "tt_momentum"}, bar});
	const int momentum = counter_index(w, "momentum");
	const int node = node_index(w, "tt_momentum");
	const Played b = run(w, 400, [](World &x, int t) {
		if (t == 1) {
			press(x, P, CMD_SKILL_Q);
		} else if (t == 60) {
			face_off(x, Real(1.6));
			set_hp(x, P, 1);
			press(x, D, CMD_LIGHT);
		} }, [momentum](const World &x) {
		const PassiveActor &pa = x.passives_state().actors[P];
		return std::vector<double>{double(pa.stacks[momentum]), double(pa.expires[momentum]), double(pa.killed)}; });
	const int ko = first_tick(b, is(EV_KO, P));
	ASSERT_GT(ko, 0);
	const int back = first_tick(b, is(EV_RESPAWN, P), ko);
	ASSERT_GT(back, 0);
	EXPECT_EQ(b.val[back - 1][0], 2) << "the stacks outlived the KO";
	EXPECT_EQ(b.val[back][0], 0);
	EXPECT_EQ(b.val[back][1], 0);
	EXPECT_EQ(b.val[back][2], 0);
	const PassiveActor &pa = w.passives_state().actors[P];
	for (int k = 0; k < 2; ++k) {
		EXPECT_EQ(pa.bank[k].fired, 0u);
		EXPECT_EQ(pa.bank[k].stack_add[momentum], 0);
	}
	EXPECT_TRUE(passive_learned(pa, node)) << "the learned set stays";
	EXPECT_EQ(pa.table, w.passive_data().table_of(player_kind(w)));
}
