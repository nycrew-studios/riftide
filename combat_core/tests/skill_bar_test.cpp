// Deterministic tests for #1437: the active skill bar's bindings (Q, E, R since skills_v2 P3a; slots 3-4 stay empty) and
// all 16 new class skills.
#include "script_checks.h"
#include "test_util.h"

#include "combat/replay.h"
#include "repo_dir.h"

#include <set>
#include <string>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

Loadout bar_of(const World &w, std::initializer_list<const char *> slots) {
	Loadout l;
	l.has_skill_bar = true;
	int idx = 0;
	for (const char *name : slots) {
		if (idx < kSkillBarSlots) {
			l.skill_bar[idx++] = std::string(name).empty() ? -1 : w.data().find_move(name);
		}
	}
	return l;
}

} // namespace

TEST(SkillBar, ValidatesClassOwnershipDuplicatesAndPassiveMoves) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;

	// Cross-class move refused.
	EXPECT_EQ(w.spawn("player", -1, bar_of(w, {"wz_blink", "", "", "", ""})), -1);
	EXPECT_EQ(w.spawn("wizard", -1, bar_of(w, {"zzz_sw_wave", "", "", "", ""})), -1);
	EXPECT_EQ(w.spawn("z_archer", -1, bar_of(w, {"zzz_wz_beam", "", "", "", ""})), -1);

	// Passive / base moves refused.
	EXPECT_EQ(w.spawn("player", -1, bar_of(w, {"light_3", "", "", "", ""})), -1);
	EXPECT_EQ(w.spawn("player", -1, bar_of(w, {"dodge", "", "", "", ""})), -1);

	// Duplicate move across two slots refused.
	EXPECT_EQ(w.spawn("player", -1, bar_of(w, {"zzz_sw_wave", "zzz_sw_wave", "", "", ""})), -1);

	// Monster kind refused.
	EXPECT_EQ(w.spawn("grunt", -1, bar_of(w, {"gap_closer", "", "", "", ""})), -1);

	// A valid 3-slot Swordmaster loadout on Q, E, R succeeds.
	const int p = w.spawn("player", -1, bar_of(w, {"zzz_sw_wave", "zzz_sw_vault", "zzz_sw_flurry", "", ""}));
	EXPECT_EQ(p, 0);
	EXPECT_TRUE(w.skill_bar_active(p));
}

// P3a: Q, E and R are the only slots. A 4th or 5th slot is refused at spawn and through set_skill_bar, the refusal
// naming the slot; the 5 entries stay at every API.
TEST(SkillBar, AFourthSlotIsRefused) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;
	EXPECT_EQ(w.spawn("player", -1, bar_of(w, {"zzz_sw_wave", "zzz_sw_vault", "zzz_sw_flurry", "zzz_sw_phantom", ""})),
			-1);
	EXPECT_NE(w.last_error().find("skill_bar[3]"), std::string::npos) << w.last_error();
	EXPECT_EQ(w.spawn("player", -1, bar_of(w, {"", "", "", "", "zzz_sw_judgement"})), -1);
	EXPECT_NE(w.last_error().find("skill_bar[4]"), std::string::npos) << w.last_error();
	const int P = w.spawn("player", -1, bar_of(w, {"zzz_sw_wave", "", "", "", ""}));
	ASSERT_EQ(P, 0);
	const int wave = w.data().find_move("zzz_sw_wave");
	const int phantom = w.data().find_move("zzz_sw_phantom");
	const int32_t fourth[kSkillBarSlots] = {wave, -1, -1, phantom, -1};
	EXPECT_FALSE(w.set_skill_bar(P, w.tick() + 1, fourth));
	EXPECT_NE(w.last_error().find("skill_bar[3]"), std::string::npos) << w.last_error();
	const int32_t three[kSkillBarSlots] = {phantom, wave, -1, -1, -1};
	EXPECT_TRUE(w.set_skill_bar(P, w.tick() + 1, three));
}

TEST(SkillBar, DynamicSlotResolutionUnboundSlotsNoChordsAndRetiredKeys) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;

	// Q -> zzz_sw_wave, E -> (empty), R -> zzz_sw_judgement.
	const int P = w.spawn("player", -1, bar_of(w, {"zzz_sw_wave", "", "zzz_sw_judgement", "", ""}));
	const int D = w.spawn("dummy", 0);
	ASSERT_EQ(P, 0);
	ASSERT_EQ(D, 1);

	// Unbound slot E, retired SPELL_1 and the Shift keys start nothing.
	for (const int cmd : {CMD_SKILL_E, CMD_SPELL_1, CMD_SKILL_SQ, CMD_SKILL_SE, CMD_SKILL_SR}) {
		press(w, P, cmd);
		step1(w);
		EXPECT_EQ(w.state().actors[P].move, -1) << command_name(cmd) << " starts no move";
	}

	// Slot Q fires zzz_sw_wave (Crescent Wave) and spawns a piercing projectile that hits the dummy.
	press(w, P, CMD_SKILL_Q);
	bool saw_wave = false;
	int wave_hits = 0;
	for (int t = 0; t < 45; ++t) {
		for (const Event &e : step1(w)) {
			if (e.actor == P && e.type == EV_MOVE_START && w.data().moves[e.move].name == "zzz_sw_wave") {
				saw_wave = true;
			}
			if (e.actor == P && e.type == EV_HIT) {
				++wave_hits;
			}
		}
	}
	EXPECT_TRUE(saw_wave);
	EXPECT_GE(wave_hits, 1);

	// No chords (P3a): Q then Shift+E a frame later upgrades nothing; the wave runs on.
	for (int t = 0; t < 300; ++t) {
		step1(w);
	}
	press(w, P, CMD_SKILL_Q);
	step1(w);
	ASSERT_EQ(w.data().moves[w.state().actors[P].move].name, "zzz_sw_wave");
	press(w, P, CMD_SKILL_SE);
	for (const Event &e : step1(w)) {
		EXPECT_FALSE(e.actor == P && e.type == EV_MOVE_UPGRADE) << "no chord upgrade on a bar";
	}
	EXPECT_EQ(w.data().moves[w.state().actors[P].move].name, "zzz_sw_wave");
}

// P3a: a bar actor's Shift keys and spells start nothing and resolve to nothing; a monster keeps every binding (the
// Bellwarden's SKILL_SR still drops falling marrow).
TEST(SkillBar, ABarActorsShiftKeysStartNothingAMonstersStillDo) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;
	const int P = w.spawn("player", -1, bar_of(w, {"zzz_sw_wave", "zzz_sw_vault", "zzz_sw_flurry", "", ""}));
	ASSERT_EQ(P, 0);
	std::vector<std::string> names;
	for (const int cmd : {CMD_SKILL_SQ, CMD_SKILL_SE, CMD_SKILL_SR, CMD_SPELL_1, CMD_SPELL_2, CMD_SPELL_3}) {
		w.actor_command_moves(P, cmd, names);
		EXPECT_TRUE(names.empty()) << command_name(cmd);
		press(w, P, cmd);
		step1(w);
		EXPECT_EQ(w.state().actors[P].move, -1) << command_name(cmd) << " starts no move";
	}
	w.actor_command_moves(P, CMD_SKILL_R, names);
	EXPECT_EQ(names, std::vector<std::string>{"zzz_sw_flurry"});

	// Brainless (a base's brain is inherited, so the grunt's goes too): it takes the pressed command.
	World m = make_custom_world({},
			[](json &a) {
				a["kinds"]["bellwarden"].erase("brain");
				a["kinds"]["grunt"].erase("brain");
			},
			{"player", "bellwarden"});
	place(m, 0, 0, 10, 0, 1);
	press(m, 1, CMD_SKILL_SR);
	step1(m);
	ASSERT_GE(actor(m, 1).move, 0);
	EXPECT_EQ(actor(m, 1).move, move_id(m, "marrow_fall"));
}

// P3a: a bar Huntress's retired keys start no Camouflage (the kind binds SKILL_SE and SPELL_2 to nothing, which made
// them the instant Camouflage before the bar); a bar-less one keeps it.
TEST(SkillBar, ABarHuntressRetiredKeysStartNoCamouflage) {
	for (const int cmd : {CMD_SKILL_SE, CMD_SPELL_2}) {
		SCOPED_TRACE(command_name(cmd));
		World w;
		std::string err;
		ASSERT_TRUE(load_real_poses(w, err)) << err;
		ASSERT_TRUE(w.ensure_linked(err)) << err;
		const int A = w.spawn("z_archer", -1, bar_of(w, {"zzz_ar_hawk", "zzz_ar_gale", "", "", ""}));
		const int B = w.spawn("z_archer", -1);
		ASSERT_EQ(A, 0);
		ASSERT_EQ(B, 1);
		press(w, A, cmd);
		press(w, B, cmd);
		steps(w, 6);
		EXPECT_EQ(w.archer_state().actors[A].camo_ticks, 0);
		EXPECT_GT(w.archer_state().actors[B].camo_ticks, 0) << "bar-less: the kind's instant Camouflage";
	}
}

// P3a, the charge on any slot: Piercing Arrow on E charges while E is held (HELD_SKILL) and SKILL_RELEASE lets it go;
// E on a move with no charge leaves HELD_SKILL clear.
TEST(SkillBar, PiercingArrowChargesOnE) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;
	const int A = w.spawn("z_archer", -1, bar_of(w, {"zzz_ar_hawk", "zz_bow_pierce", "zzz_ar_gale", "", ""}));
	const int D = w.spawn("dummy", 0);
	ASSERT_EQ(A, 0);
	ASSERT_EQ(D, 1);
	EXPECT_EQ(w.skill_hold_bits(A, CMD_SKILL_E), HELD_SKILL);
	EXPECT_EQ(w.skill_hold_bits(A, CMD_SKILL_R), 0);
	press(w, A, CMD_SKILL_E);
	const ChargeDef &c = move_def(w, "zz_bow_pierce").charge;
	std::vector<Event> ev = steps(w, c.hold_frame + 10);
	EXPECT_NE(actor(w, A).held & HELD_SKILL, 0);
	EXPECT_EQ(actor(w, A).move, move_id(w, "zz_bow_pierce"));
	EXPECT_NE(actor(w, A).charging, 0) << "held at its hold frame";
	EXPECT_EQ(count(ev, EV_CHARGE_RELEASE), 0);
	press(w, A, CMD_SKILL_RELEASE);
	ev = step1(w);
	EXPECT_EQ(actor(w, A).held & HELD_SKILL, 0);
	const Event *r = first(ev, EV_CHARGE_RELEASE, A);
	ASSERT_NE(r, nullptr);
	EXPECT_EQ(r->detail, 0) << "let go, not auto-released";

	World g;
	ASSERT_TRUE(load_real_poses(g, err)) << err;
	ASSERT_TRUE(g.ensure_linked(err)) << err;
	ASSERT_EQ(g.spawn("z_archer", -1, bar_of(g, {"zz_bow_pierce", "zzz_ar_gale", "", "", ""})), 0);
	press(g, A, CMD_SKILL_E);
	step1(g);
	EXPECT_EQ(actor(g, A).move, move_id(g, "zzz_ar_gale"));
	EXPECT_EQ(actor(g, A).held & HELD_SKILL, 0) << "E on a move with no charge holds nothing";
}

TEST(SkillBar, NewSwordWizardAndArcherSkillsExecuteDeterministically) {
	// 1. Swordmaster new skills: Vaulting Cleave, Tempest Flurry, Sovereign Judgement
	{
		World w;
		std::string err;
		ASSERT_TRUE(load_real_poses(w, err)) << err;
		ASSERT_TRUE(w.ensure_linked(err)) << err;
		const int P = w.spawn("player", -1,
				bar_of(w, {"zzz_sw_judgement", "zzz_sw_vault", "zzz_sw_flurry", "", ""}));
		const int D = w.spawn("dummy", 0);
		ASSERT_GE(P, 0);
		ASSERT_GE(D, 0);
		State st = w.snapshot();
		st.actors[D].pos = Vec3{0, 0, -2.2f};
		w.restore(st);

		press(w, P, CMD_SKILL_E); // zzz_sw_vault
		int hits = 0;
		for (int t = 0; t < 60; ++t) {
			for (const Event &e : step1(w)) {
				if (e.actor == P && e.type == EV_HIT) {
					++hits;
				}
			}
		}
		EXPECT_GE(hits, 1) << "Vaulting Cleave lands";

		st = w.snapshot();
		st.actors[P].pos = Vec3{0, 0, 0};
		st.actors[D].pos = Vec3{0, 0, -1.6f};
		st.actors[D].react_phase = RP_NONE;
		st.actors[D].reaction = -1;
		w.restore(st);
		press(w, P, CMD_SKILL_R); // zzz_sw_flurry (4-hit combo)
		int flurry_hits = 0;
		for (int t = 0; t < 65; ++t) {
			for (const Event &e : step1(w)) {
				if (e.actor == P && e.type == EV_HIT) {
					++flurry_hits;
				}
			}
		}
		EXPECT_EQ(flurry_hits, 4) << "Tempest Flurry lands all 4 cuts";
	}

	// 2. Wizard new skills: Void Singularity, Celestial Beam, Astral Step, Starburst Fan, Supernova Sphere
	{
		World w;
		std::string err;
		ASSERT_TRUE(load_real_poses(w, err)) << err;
		ASSERT_TRUE(w.ensure_linked(err)) << err;
		const int W = w.spawn("wizard", -1,
				bar_of(w, {"zzz_wz_step", "zzz_wz_fan", "zzz_wz_beam", "", ""}));
		const int D = w.spawn("dummy", 0);
		ASSERT_GE(W, 0);
		ASSERT_GE(D, 0);
		State st = w.snapshot();
		st.actors[D].pos = Vec3{0, 0, -5.0f};
		w.restore(st);

		// Starburst Fan: a fan of 5 on each of Combo_Attack_03's three strikes, one hit group per fan.
		press(w, W, CMD_SKILL_E);
		int fan_projs = 0, fan_hits = 0;
		for (int t = 0; t < 140; ++t) {
			for (const Event &e : step1(w)) {
				if (e.actor == W && e.type == EV_PROJECTILE) {
					++fan_projs;
				}
				if (e.actor == W && e.type == EV_HIT) {
					++fan_hits;
				}
			}
		}
		EXPECT_EQ(fan_projs, 15);
		EXPECT_EQ(fan_hits, 3) << "each fan hits a single target once";

		st = w.snapshot();
		st.actors[W].mana = 160;
		st.actors[D].pos = Vec3{0, 0, -6.0f};
		w.restore(st);
		press(w, W, CMD_SKILL_R); // Celestial Beam (5 piercing pulses over Combo_Attack_04)
		int beam_hits = 0;
		for (int t = 0; t < 320; ++t) {
			for (const Event &e : step1(w)) {
				if (e.actor == W && e.type == EV_HIT) {
					++beam_hits;
				}
			}
		}
		EXPECT_EQ(beam_hits, 5) << "Celestial Beam lands 5 piercing pulses";
	}

	// 3. Emerald Huntress new skills: Camouflage (bound to E!), Gale Dash, Cyclone Draw, Hawk Piercer, Bramble Snare
	{
		World w;
		std::string err;
		ASSERT_TRUE(load_real_poses(w, err)) << err;
		ASSERT_TRUE(w.ensure_linked(err)) << err;
		const int A = w.spawn("z_archer", -1,
				bar_of(w, {"zzz_ar_hawk", "zzz_ar_camo", "zzz_ar_gale", "", ""}));
		const int D = w.spawn("dummy", 0);
		ASSERT_GE(A, 0);
		ASSERT_GE(D, 0);

		press(w, A, CMD_SKILL_E); // Camouflage bound to slot E!
		for (int t = 0; t < 6; ++t) {
			step1(w);
		}
		EXPECT_GT(w.archer_state().actors[A].camo_ticks, 0) << "zzz_ar_camo activates Camouflage on any bound hotkey";
		EXPECT_EQ(w.archer_speed_permille(A), 1250);

		for (int t = 0; t < 20; ++t) {
			step1(w);
		}
		State st = w.snapshot();
		st.actors[A].mana = 120;
		st.actors[D].pos = Vec3{0, 0, -5.0f};
		w.restore(st);
		press(w, A, CMD_SKILL_Q); // Hawk Piercer
		int hawk_hits = 0;
		for (int t = 0; t < 50; ++t) {
			for (const Event &e : step1(w)) {
				if (e.actor == A && e.type == EV_HIT) {
					++hawk_hits;
				}
			}
		}
		EXPECT_GE(hawk_hits, 1) << "Hawk Piercer lands";
	}
}

namespace {

std::vector<std::string> starts_of(const World &w, const std::vector<Event> &ev, int actor) {
	std::vector<std::string> out;
	for (const Event &e : ev) {
		if (e.type == EV_MOVE_START && e.actor == actor) {
			out.push_back(w.data().moves[static_cast<size_t>(e.move)].name);
		}
	}
	return out;
}

} // namespace

// P3a's replay script (game/tests/scripts/skill_slots_qer.json): a sword binds 3 actives on Q, E and R and its Shift
// keys and spells start nothing; Piercing Arrow charges on E and SKILL_RELEASE lets it go; a bar Huntress's Shift+E
// and key 3 start no Camouflage; the same script with a 4th slot filled is refused at spawn.
SCRIPT_CHECK(SkillSlots, TheQerScript, "skill_slots_qer.json") {
	while (r.step()) {
		ASSERT_EQ(r.w.archer_state().actors[2].camo_ticks, 0) << "tick " << r.w.tick();
		if (r.w.tick() == 30) {
			EXPECT_NE(r.w.state().actors[2].held & HELD_SKILL, 0) << "E holds Piercing Arrow's charge";
		}
	}
	EXPECT_EQ(starts_of(r.w, r.ev, 0), (std::vector<std::string>{"zzz_sw_judgement", "gap_closer", "launcher"}));
	EXPECT_EQ(starts_of(r.w, r.ev, 2), (std::vector<std::string>{"zz_bow_pierce", "zzz_ar_snare", "zzz_ar_cyclone"}));
	EXPECT_EQ(count(r.ev, EV_CHARGE_LEVEL, 2), 2);
	const Event *rel = first(r.ev, EV_CHARGE_RELEASE, 2);
	ASSERT_NE(rel, nullptr);
	EXPECT_EQ(rel->tick, 40u);
	EXPECT_EQ(rel->value, 2) << "let go at the full level";
	EXPECT_EQ(rel->detail, 0) << "let go, not auto-released";
	EXPECT_EQ(count(r.ev, EV_MOVE_UPGRADE), 0) << "no chords on a bar";

	Script fourth = r.s;
	fourth.spawn_loadout[0].skill_bar_names[3] = "zzz_sw_phantom";
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;
	EXPECT_FALSE(spawn_script(w, fourth, err));
	EXPECT_NE(err.find("skill_bar[3]"), std::string::npos) << err;
}
