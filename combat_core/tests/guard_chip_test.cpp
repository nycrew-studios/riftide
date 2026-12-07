// The Assassin's dagger guard (skills_v2 step 3; Pablo 2026-11-27; docs/research/skill-loadout.md section 3,
// poses/moves/zzzzz_as_guard.json): right mouse (GUARD) crosses her daggers over the front 120 degrees, and since it
// is not a shield a share of each blocked hit still reaches her health (GuardDef::chip_permille 400, after armour);
// the stamina pays 0.65 per damage on the rest only, and a hit it cannot pay breaks the guard with nothing let
// through. The sword's and the spear's guards let nothing through (chip_permille 0). The grunt is driven by
// push_command, its brain taken out of the data.
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = D; // the grunt, spawned second
constexpr Real kDist = 1.6f; // inside the grunt slash's reach
constexpr int kScriptBlocks = 12; // dagger_guard.json's blocked hits (its notes)
constexpr int kScriptChip = 134; // and the health they chip off

World dagger_guard() {
	return make_custom_world({}, [](json &a) { a["kinds"]["grunt"].erase("brain"); }, {"z_assassin", "grunt"});
}

// The slash lands on its first active frame: pressed on tick T, it hits on T + first_active - 1.
int slash_lead(const World &w) {
	return move_def(w, "grunt_slash").first_active() - 1;
}

// The Assassin at the origin facing -Z, her guard raised and held; the grunt `dist` away at `deg` degrees off her
// facing (0: straight ahead), facing her.
void guard_against(World &w, Real deg, Real dist = kDist) {
	const Real rad = deg * kPi / Real(180);
	const Real gx = std::sin(rad) * dist;
	const Real gz = -std::cos(rad) * dist;
	place(w, P, 0, 0, 0, -1);
	place(w, G, gx, gz, -gx / dist, -gz / dist);
	press(w, P, CMD_GUARD);
	steps(w, 40);
	ASSERT_EQ(actor(w, P).move, move_id(w, "zzzzz_as_guard"));
}

} // namespace

TEST(DaggerGuard, DataLoads) {
	World w = dagger_guard();
	const GuardDef &g = move_def(w, "zzzzz_as_guard").guard;
	ASSERT_TRUE(g.enabled);
	EXPECT_FLOAT_EQ(g.arc_deg, 120);
	EXPECT_NEAR(g.cos_half, 0.5f, 1e-4f) << "120 deg: 60 either side of her facing";
	EXPECT_FLOAT_EQ(g.stamina_per_damage, 0.65f);
	EXPECT_EQ(g.chip_permille, 400);
	EXPECT_EQ(move_def(w, "block").guard.chip_permille, 0) << "a shield lets nothing through";
	EXPECT_EQ(move_def(w, "zzzz_sp_guard").guard.chip_permille, 0);
	const ActorKindDef &kd = kind_of(w, P);
	ASSERT_EQ(kd.commands[CMD_GUARD].moves.size(), 1u);
	EXPECT_EQ(kd.commands[CMD_GUARD].moves[0], move_id(w, "zzzzz_as_guard"));
}

// A front slash (20 damage) is blocked: 8 (40%) reaches her health, the other 12 cost 0.65 each in stamina; no hit.
TEST(DaggerGuard, AFrontSlashChipsHerHealth) {
	World w = dagger_guard();
	guard_against(w, 0);
	ASSERT_EQ(actor(w, P).armour_permille, 1000) << "no kit: the chip is not scaled";
	press(w, G, CMD_LIGHT);
	const std::vector<Event> ev = steps(w, slash_lead(w) + 1);
	ASSERT_EQ(count(ev, EV_BLOCKED), 1);
	EXPECT_EQ(count(ev, EV_HIT), 0) << "a chip is not a hit";
	EXPECT_EQ(first(ev, EV_BLOCKED)->value, 8) << "ceil(12 x 0.65)";
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp - 8);
	EXPECT_FLOAT_EQ(actor(w, P).stamina, kind_of(w, P).stamina_max - Real(12) * Real(0.65));
	EXPECT_EQ(actor(w, P).stats.damage_taken, 8);
	EXPECT_EQ(actor(w, P).stats.hits_taken, 0);
	EXPECT_EQ(actor(w, G).stats.damage_dealt, 8);
	EXPECT_EQ(actor(w, P).react_phase, RP_NONE);
	EXPECT_EQ(actor(w, P).move, move_id(w, "zzzzz_as_guard")) << "the guard holds";
}

// 70 degrees off her facing is outside her 120-degree arc (a shield's 180 would take it): the slash lands whole.
TEST(DaggerGuard, ASlashOutsideTheArcLands) {
	World w = dagger_guard();
	guard_against(w, 70);
	press(w, G, CMD_LIGHT);
	const std::vector<Event> ev = steps(w, slash_lead(w) + 1);
	EXPECT_EQ(count(ev, EV_HIT, G), 1);
	EXPECT_EQ(count(ev, EV_BLOCKED) + count(ev, EV_GUARD_BREAK), 0);
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp - move_def(w, "grunt_slash").damage);
}

// A chip that empties her health is the killing hit: a KO into her kind's death reaction.
TEST(DaggerGuard, ALethalChipKills) {
	World w = dagger_guard();
	guard_against(w, 0);
	set_hp(w, P, 5);
	press(w, G, CMD_LIGHT);
	const std::vector<Event> ev = steps(w, slash_lead(w) + 1);
	ASSERT_EQ(count(ev, EV_BLOCKED), 1);
	EXPECT_EQ(count(ev, EV_KO), 1);
	EXPECT_EQ(actor(w, P).hp, 0);
	EXPECT_TRUE(actor(w, P).ko);
	EXPECT_EQ(actor(w, P).reaction, kind_of(w, P).death_reaction);
	EXPECT_EQ(actor(w, P).move, -1);
}

// A hit the stamina cannot pay breaks the guard, and a break lets nothing through.
TEST(DaggerGuard, ABreakLetsNothingThrough) {
	World w = dagger_guard();
	guard_against(w, 0);
	press(w, G, CMD_LIGHT);
	steps(w, slash_lead(w));
	set_stamina(w, P, 5); // the blocked share costs 7.8
	const std::vector<Event> ev = step1(w);
	ASSERT_EQ(count(ev, EV_GUARD_BREAK), 1);
	EXPECT_EQ(count(ev, EV_BLOCKED), 0);
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp);
	EXPECT_FLOAT_EQ(actor(w, P).stamina, 0.0f);
}

// Her attacks cancel into the guard as the spear's do: Light 1's opening window lists it.
TEST(DaggerGuard, HerChainCancelsIntoIt) {
	World w = dagger_guard();
	const int guard = move_id(w, "zzzzz_as_guard");
	for (const char *m : {"zzzz_as_1", "zzzz_as_2", "zzzz_as_3", "zzzz_as_4", "zzzz_as_5"}) {
		bool listed = false;
		for (const CancelDef &c : move_def(w, m).cancel) {
			listed = listed || ((c.into_mask >> guard) & 1) != 0;
		}
		EXPECT_TRUE(listed) << m;
	}
}

// The committed script (game/tests/scripts/dagger_guard.json): a grunt on its brain into her held dagger guard.
TEST(DaggerGuard, TheDaggerGuardScript) {
	const Script s = load_script("dagger_guard.json");
	World w = make_real_world(s.spawn);
	std::vector<Event> ev;
	while (w.tick() < s.ticks) {
		apply_script_tick(w, s, w.tick() + 1);
		w.step();
		for (const Event &e : w.drain_events()) {
			ev.push_back(e);
		}
	}
	EXPECT_EQ(first(ev, EV_MOVE_START, P)->move, move_id(w, "zzzzz_as_guard"));
	EXPECT_EQ(count(ev, EV_BLOCKED), kScriptBlocks);
	EXPECT_EQ(count(ev, EV_HIT, D), 0) << "nothing lands through the front of the guard";
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp - kScriptChip);
	EXPECT_EQ(checksum_hex(w.checksum()), s.expect_checksum);
}
