// The charge mechanic on Piercing Arrow (zz_bow_pierce, hold_on_skill: the Emerald Huntress's Q), since the heavy and its
// charge on its button (bit 1, HELD_GUARD since P2a) left every kit (P1a, #1940; docs/research/skill-loadout.md 7.2): levels from the Q press and
// release ticks only, the arrows' damage, reaction and hit-stop by level, auto-release, interruption by hits, dodge
// feints, a release while still buffered, and game/tests/scripts/charge_pierce.json (tap, partial, full).
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

constexpr int A = 0; // the Huntress
const char *const kPierce = "zz_bow_pierce";

struct ChargeResult {
	uint64_t arrow_tick = 0; // the first arrow leaves
	int damage = 0;          // the first arrow's hit
	int hitstop = 0;
	int reaction = -1;
	int level_events = 0;
	int release_level = -1;  // EV_CHARGE_RELEASE's level, -1 for none (Q let go on the press's tick)
	int release_frames = -1;
	bool auto_release = false;
};

World archer_world() {
	World w = make_world({"z_archer", "dummy"});
	face_off(w, 4); // inside precision_min_range_m: no Sharpshooter bonus on the arrows
	return w;
}

// The archer whose dodge opens into Piercing Arrow on its late window, as the shared dodge did before the sword
// player's clean slate (#2062) left only the sword's moves in its cancels.
World archer_dodge_world() {
	json dodge = json::parse(read_text(poses_path("moves/dodge.json")));
	for (json &c : dodge["cancel"]) {
		if (c["into"].size() > 1) {
			c["into"].push_back(kPierce);
		}
	}
	World w = make_custom_world({dodge}, nullptr, {"z_archer", "dummy"});
	face_off(w, 4);
	return w;
}

// Presses Q at tick 1 and lets it go at `release_tick` (0 = never); the dummy 4 m ahead.
ChargeResult charge(int release_tick) {
	World w = archer_world();
	press(w, A, CMD_SKILL_Q);
	ChargeResult r;
	for (int t = 1; t <= 240 && r.damage == 0; ++t) {
		if (t == release_tick) {
			EXPECT_TRUE(w.push_command(A, w.tick() + 1, CMD_SKILL_RELEASE));
		}
		for (const Event &e : step1(w)) {
			if (e.type == EV_PROJECTILE && e.actor == A && r.arrow_tick == 0) {
				r.arrow_tick = e.tick;
			} else if (e.type == EV_HIT && e.actor == A && r.damage == 0) {
				r.damage = e.value;
				r.hitstop = e.value2;
				r.reaction = e.reaction;
			} else if (e.type == EV_CHARGE_LEVEL) {
				++r.level_events;
			} else if (e.type == EV_CHARGE_RELEASE) {
				r.release_level = e.value;
				r.release_frames = e.value2;
				r.auto_release = e.detail == 1;
			}
		}
	}
	return r;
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

const ChargeDef &pierce_charge(const World &w) {
	return move_def(w, kPierce).charge;
}

int first_arrow_frame(const World &w) {
	return move_def(w, kPierce).projectiles[0].frame;
}

// The first arrow's damage at a level's multiplier, as projectiles.cpp rounds it.
int arrow_damage(const World &w, int level) {
	const Real mult = pierce_charge(w).levels[level].damage_mult;
	return static_cast<int>(Real(move_def(w, kPierce).projectiles[0].damage) * mult + Real(0.5));
}

// The tick to let Q go on so the move has held `held` frames at its hold frame (frames 1..hold_frame play on ticks
// 1..hold_frame; each tick after it is one held frame).
int release_after(const World &w, int held) {
	return pierce_charge(w).hold_frame + 1 + held;
}

} // namespace

TEST(Charge, PiercingArrowIsTheChargeMoveOnQ) {
	World w = archer_world();
	const ChargeDef &c = pierce_charge(w);
	ASSERT_TRUE(c.enabled);
	EXPECT_TRUE(c.hold_on_skill);
	ASSERT_EQ(c.levels.size(), 3u);
	EXPECT_EQ(c.levels[0].hold_frames, 0);
	EXPECT_LT(c.levels[1].hold_frames, c.levels[2].hold_frames);
	EXPECT_LE(c.levels[2].hold_frames, c.max_hold_frames);
	EXPECT_LT(c.hold_frame, first_arrow_frame(w)) << "it holds before its first arrow";
	EXPECT_EQ(kind_of(w, A).commands[CMD_SKILL_Q].moves, std::vector<int>{move_id(w, kPierce)});
}

TEST(Charge, ATapFiresAtTheFirstLevel) {
	World w = archer_world();
	const ChargeLevelDef &tap = pierce_charge(w).levels[0];
	const ChargeResult r = charge(3); // let go before the hold frame
	EXPECT_EQ(r.arrow_tick, static_cast<uint64_t>(first_arrow_frame(w))) << "no hold: the arrow on its own frame";
	EXPECT_EQ(r.damage, arrow_damage(w, 0));
	EXPECT_EQ(r.hitstop, tap.hitstop);
	EXPECT_EQ(r.reaction, tap.reaction);
	EXPECT_EQ(r.level_events, 0);
	EXPECT_EQ(r.release_level, 0) << "let go in the startup: released at the first level";
	EXPECT_EQ(r.release_frames, 0);
}

TEST(Charge, APartialChargeAtItsHeldFrames) {
	World w = archer_world();
	const ChargeLevelDef &partial = pierce_charge(w).levels[1];
	const ChargeResult r = charge(release_after(w, partial.hold_frames));
	EXPECT_EQ(r.arrow_tick, static_cast<uint64_t>(first_arrow_frame(w) + partial.hold_frames));
	EXPECT_EQ(r.damage, arrow_damage(w, 1));
	EXPECT_GT(r.damage, arrow_damage(w, 0));
	EXPECT_EQ(r.hitstop, partial.hitstop);
	EXPECT_EQ(r.reaction, partial.reaction);
	EXPECT_EQ(r.level_events, 1);
	EXPECT_EQ(r.release_level, 1);
	EXPECT_EQ(r.release_frames, partial.hold_frames);
	EXPECT_FALSE(r.auto_release);
}

TEST(Charge, OneFrameShortOfPartialIsStillATap) {
	World w = archer_world();
	const int held = pierce_charge(w).levels[1].hold_frames - 1;
	const ChargeResult r = charge(release_after(w, held));
	EXPECT_EQ(r.arrow_tick, static_cast<uint64_t>(first_arrow_frame(w) + held)) << "it still held that long";
	EXPECT_EQ(r.damage, arrow_damage(w, 0));
	EXPECT_EQ(r.level_events, 0);
	EXPECT_EQ(r.release_level, 0);
}

TEST(Charge, AFullChargeAtItsHeldFrames) {
	World w = archer_world();
	const ChargeLevelDef &full = pierce_charge(w).levels[2];
	const ChargeResult r = charge(release_after(w, full.hold_frames));
	EXPECT_EQ(r.arrow_tick, static_cast<uint64_t>(first_arrow_frame(w) + full.hold_frames));
	EXPECT_EQ(r.damage, arrow_damage(w, 2));
	EXPECT_EQ(r.hitstop, full.hitstop);
	EXPECT_EQ(r.reaction, full.reaction);
	EXPECT_EQ(r.level_events, 2);
	EXPECT_EQ(r.release_level, 2);
	EXPECT_FALSE(r.auto_release);
}

TEST(Charge, AutoReleasesAtItsLongestHold) {
	World w = archer_world();
	const ChargeDef &c = pierce_charge(w);
	const ChargeResult r = charge(0);
	EXPECT_TRUE(r.auto_release);
	EXPECT_EQ(r.release_frames, c.max_hold_frames);
	EXPECT_EQ(r.release_level, 2);
	EXPECT_EQ(r.arrow_tick, static_cast<uint64_t>(first_arrow_frame(w) + c.max_hold_frames));
	EXPECT_EQ(r.damage, arrow_damage(w, 2));
}

TEST(Charge, PhaseReportsChargeWhileHolding) {
	World w = archer_world();
	const ChargeDef &c = pierce_charge(w);
	press(w, A, CMD_SKILL_Q);
	steps(w, c.hold_frame);
	EXPECT_EQ(w.phase(A), PHASE_STARTUP);
	step1(w);
	EXPECT_EQ(w.phase(A), PHASE_CHARGE);
	EXPECT_EQ(actor(w, A).move_frame, c.hold_frame);
	steps(w, c.levels[1].hold_frames);
	EXPECT_EQ(w.charge_level_now(A), 1);
}

TEST(Charge, AHitInterruptsAndTheChargeIsLost) {
	World w = make_custom_world({probe_move("probe", "flinch", 0)}, [](json &a) {
		bind("SKILL_SE", "probe")(a);
		players_stagger(a); // the archer (a player kind) takes the flinch
	},
			{"z_archer", "player"});
	set_team(w, D, 2);
	face_off(w, 1.2f);
	const ChargeDef &c = pierce_charge(w);
	press(w, A, CMD_SKILL_Q);
	steps(w, c.hold_frame + c.levels[1].hold_frames + 4); // charging past the partial level
	ASSERT_EQ(actor(w, A).charging, 1);
	press(w, D, CMD_SKILL_SE);
	auto ev = step1(w);
	ASSERT_EQ(count(ev, EV_HIT), 1);
	EXPECT_EQ(actor(w, A).move, -1);
	EXPECT_EQ(actor(w, A).charge_frames, 0);
	press(w, A, CMD_SKILL_RELEASE);
	ev = steps(w, 60);
	EXPECT_EQ(count(ev, EV_PROJECTILE, A), 0) << "nothing left to release";
	EXPECT_EQ(count(ev, EV_CHARGE_RELEASE), 0);
}

TEST(Charge, DodgeCancelsTheChargeAtAnyTime) {
	World w = archer_world();
	const ChargeDef &c = pierce_charge(w);
	press(w, A, CMD_SKILL_Q);
	steps(w, c.hold_frame + c.levels[2].hold_frames + 4); // past the full level
	ASSERT_EQ(w.phase(A), PHASE_CHARGE);
	press(w, A, CMD_DODGE_BACK);
	step1(w);
	EXPECT_EQ(actor(w, A).move, move_id(w, "dodge")) << "feint";
	const auto ev = steps(w, 80);
	EXPECT_EQ(count(ev, EV_PROJECTILE, A), 0);
	EXPECT_EQ(count(ev, EV_HIT), 0);
}

// The dodge opens into Piercing Arrow on its late window (archer_dodge_world): Q pressed 10 frames before waits.
TEST(Charge, ReleaseBeforeABufferedStartMakesItATap) {
	World w = archer_dodge_world();
	face_off(w, 8);
	const int open = opens(w, "dodge", kPierce);
	press(w, A, CMD_DODGE_BACK);
	steps(w, open - 11);
	press(w, A, CMD_SKILL_Q); // buffered until the dodge opens
	steps(w, 2);
	press(w, A, CMD_SKILL_RELEASE); // let go while still buffered
	steps(w, 9);
	ASSERT_EQ(actor(w, A).move, move_id(w, kPierce));
	EXPECT_EQ(w.tick(), static_cast<uint64_t>(open));
	EXPECT_EQ(actor(w, A).charge_released, 1);
	steps(w, pierce_charge(w).hold_frame + 4);
	EXPECT_NE(w.phase(A), PHASE_CHARGE);
	EXPECT_EQ(actor(w, A).move_frame, pierce_charge(w).hold_frame + 5) << "no hold: frames keep advancing";
}

TEST(Charge, HeldThroughABufferedStartStillCharges) {
	World w = archer_dodge_world();
	face_off(w, 8);
	const int open = opens(w, "dodge", kPierce);
	press(w, A, CMD_DODGE_BACK);
	steps(w, open - 7);
	press(w, A, CMD_SKILL_Q);
	steps(w, 6 + pierce_charge(w).hold_frame + 4); // started on the dodge's open frame, then past its hold frame
	EXPECT_EQ(w.phase(A), PHASE_CHARGE);
}

// The heavy's old button, the guard's since P2a (#1942), holds no charge (world.cpp reset_move_hits_and_charge): GUARD
// held, Q let go on the press's tick, Piercing Arrow comes out as a tap.
TEST(Charge, TheGuardButtonHoldsNoCharge) {
	World w = archer_world();
	press(w, A, CMD_GUARD);
	press(w, A, CMD_SKILL_Q);
	press(w, A, CMD_SKILL_RELEASE);
	step1(w);
	ASSERT_EQ(actor(w, A).move, move_id(w, kPierce));
	EXPECT_NE(actor(w, A).held & HELD_GUARD, 0) << "the bit is still set by the press";
	EXPECT_EQ(actor(w, A).charge_released, 1);
	const auto ev = steps(w, pierce_charge(w).hold_frame + 10);
	EXPECT_EQ(count(ev, EV_CHARGE_LEVEL), 0);
	EXPECT_NE(w.phase(A), PHASE_CHARGE);
}

// No player kind binds a heavy (decision 5, 2026-11-26): the heavy's old command, GUARD since P2a (#1942), binds
// only a guard move (the swordmaster's block, the Spear Warrior's guard) and starts nothing for the other kinds.
TEST(Charge, NoPlayerKindBindsTheHeavy) {
	World w = make_world({});
	int players = 0;
	int guards = 0;
	for (const ActorKindDef &kd : w.data().kinds) {
		if (!kd.player) {
			continue;
		}
		++players;
		for (const int m : kd.commands[CMD_GUARD].moves) {
			EXPECT_TRUE(w.data().moves[m].guard.enabled) << kd.name << " binds " << w.data().moves[m].name;
		}
		guards += kd.commands[CMD_GUARD].moves.empty() ? 0 : 1;
		World k = make_world({kd.name, "dummy"});
		press(k, P, CMD_GUARD);
		const auto ev = steps(k, 30);
		const bool guarded = !kd.commands[CMD_GUARD].moves.empty();
		EXPECT_EQ(count(ev, EV_MOVE_START, P), guarded ? 1 : 0) << kd.name;
	}
	EXPECT_GE(players, 5);
	EXPECT_EQ(guards, 3) << "the swordmaster, the Spear Warrior and the Assassin (her dagger guard, skills_v2 step 3)";
}

// game/tests/scripts/charge_pierce.json at the game's tempo: a tap, a partial and a full charge, seven arrows each.
TEST(Charge, TheReplayScriptTapsPartialAndFull) {
	const Script s = load_script("charge_pierce.json");
	World w = make_real_world(s.spawn);
	std::vector<Event> ev;
	while (w.tick() < s.ticks) {
		apply_script_tick(w, s, w.tick() + 1);
		w.step();
		for (const Event &e : w.drain_events()) {
			ev.push_back(e);
		}
	}
	std::vector<int> releases;
	int by_reaction[3] = {};
	const ChargeDef &c = pierce_charge(w);
	for (const Event &e : ev) {
		if (e.type == EV_CHARGE_RELEASE) {
			releases.push_back(e.value);
			EXPECT_EQ(e.detail, 0) << "let go, not auto-released";
		}
		for (int k = 0; k < 3; ++k) {
			by_reaction[k] += e.type == EV_HIT && e.actor == A && e.reaction == c.levels[k].reaction;
		}
	}
	EXPECT_EQ(releases, (std::vector<int>{1, 2})) << "the tap lets go before the hold frame";
	EXPECT_EQ(count(ev, EV_CHARGE_LEVEL), 3);
	EXPECT_EQ(by_reaction[0], 7) << "the tap's arrows";
	EXPECT_EQ(by_reaction[1], 7) << "the partial's";
	EXPECT_EQ(by_reaction[2], 7) << "the full's";
	EXPECT_EQ(checksum_hex(w.checksum()), s.expect_checksum);
}
