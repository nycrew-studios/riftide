// Per-actor loadout, skill locks and the belt (#591, docs/architecture.md phase 1 part 6): the spawn's damage and
// armour per mille, max_hp, locked moves and belt counts; the tick-stamped set_locks and set_belt; the tonic's
// belt slot; the replay format's "loadout", "locks" and "belt"; the level keys that went.
#include "repo_dir.h"
#include "script_checks.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

// The real data at tempo 1, linked, nothing spawned.
World loaded() {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	return w;
}

MoveMask locks(const World &w, const std::vector<std::string> &names) {
	MoveMask m = 0;
	std::string err;
	EXPECT_TRUE(lock_mask(w, names, m, err)) << err;
	return m;
}

// The player with `pl` and a second actor of `other` with `ol`, setup events drained.
World loadout_world(const Loadout &pl, const Loadout &ol = Loadout{}, const char *other = "dummy") {
	World w = loaded();
	EXPECT_EQ(w.spawn("player", -1, pl), P) << w.last_error();
	EXPECT_EQ(w.spawn(other, other == std::string("player") ? 2 : -1, ol), D) << w.last_error();
	w.drain_events();
	return w;
}

Loadout belt_of(int tonics) {
	Loadout l;
	l.belt[0] = tonics;
	return l;
}

// The player's light_1 on the dummy 1.5 m ahead: the 20 ticks' events.
std::vector<Event> light_on_dummy(World &w) {
	face_off(w, 1.5f);
	press(w, P, CMD_LIGHT);
	return steps(w, 20);
}

} // namespace

namespace {

void loadout_the_default_is_an_actor_without_one() {
	World w = loadout_world(Loadout{});
	const ActorState &s = actor(w, P);
	EXPECT_EQ(s.damage_permille, 1000);
	EXPECT_EQ(s.armour_permille, 1000);
	EXPECT_EQ(s.max_hp, kind_of(w, P).max_hp);
	EXPECT_EQ(skill_locked(s), 0u);
	for (int b : s.belt) {
		EXPECT_EQ(b, 0);
	}
}

void loadout_spawn_puts_it_into_the_actor() {
	World w0 = loaded();
	Loadout l;
	l.damage_permille = 1200;
	l.armour_permille = 800;
	l.max_hp = 1250;
	l.locked = locks(w0, {"gap_closer", "light_3"});
	l.belt[0] = 2;
	l.belt[3] = 5;
	World w = loadout_world(l);
	const ActorState &s = actor(w, P);
	EXPECT_EQ(s.damage_permille, 1200);
	EXPECT_EQ(s.armour_permille, 800);
	EXPECT_EQ(s.max_hp, 1250);
	EXPECT_EQ(s.hp, 1250);
	EXPECT_EQ(skill_locked(s), l.locked);
	EXPECT_EQ(s.belt[0], 2);
	EXPECT_EQ(s.belt[3], 5);
	// A bad loadout is refused.
	World bad = loaded();
	Loadout neg;
	neg.armour_permille = -1;
	EXPECT_EQ(bad.spawn("player", -1, neg), -1);
	EXPECT_NE(bad.last_error().find("loadout"), std::string::npos) << bad.last_error();
	Loadout empty_belt;
	empty_belt.belt[1] = -2;
	EXPECT_EQ(bad.spawn("player", -1, empty_belt), -1);
	EXPECT_EQ(bad.state().actor_count, 0);
}

void loadout_a12_blade_deals_what_the_old_blade_kind_did() {
	Loadout blade;
	blade.damage_permille = 1200;
	World w = loadout_world(blade);
	const std::vector<Event> ev = light_on_dummy(w);
	const Event *hit = first(ev, EV_HIT, P);
	ASSERT_NE(hit, nullptr);
	// The removed player_blade kind (base player, damage_mult 1.2), on the same light.
	World old = make_custom_world({}, [](json &a) { a["kinds"]["player_blade"] = json{{"base", "player"}, {"damage_mult", 1.2}}; }, {"player_blade", "dummy"});
	const std::vector<Event> old_ev = light_on_dummy(old);
	const Event *old_hit = first(old_ev, EV_HIT, P);
	ASSERT_NE(old_hit, nullptr);
	EXPECT_EQ(hit->value, old_hit->value);
	EXPECT_EQ(hit->tick, old_hit->tick);
	EXPECT_EQ(hit->value, static_cast<int>(Real(move_def(w, "light_1").damage) * Real(1.2) + Real(0.5)));
	// Every whole damage up to 10,000 scales the same both ways (n x 1.2 never ends in .5).
	for (int d = 0; d <= 10000; ++d) {
		ASSERT_EQ((int64_t(d) * 1200 + 500) / 1000, static_cast<int64_t>(Real(d) * Real(1.2) + Real(0.5))) << d;
	}
}

void loadout_armour800_takes80_of_a100_hit() {
	Loadout hard;
	hard.damage_permille = 2500;
	Loadout mail;
	mail.armour_permille = 800;
	World w = loadout_world(hard, mail);
	const int base = move_def(w, "light_1").damage;
	const int full_dmg = static_cast<int>((int64_t(base) * 2500 + 500) / 1000);
	const int mail_dmg = static_cast<int>((int64_t(full_dmg) * 800 + 500) / 1000);
	const std::vector<Event> ev = light_on_dummy(w);
	const Event *hit = first(ev, EV_HIT, P);
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(hit->value, mail_dmg);
	EXPECT_EQ(actor(w, D).stats.damage_taken, mail_dmg);
	EXPECT_EQ(actor(w, P).stats.damage_dealt, mail_dmg);
	// The same hit on a target without armour.
	World bare = loadout_world(hard);
	const Event *full = first(light_on_dummy(bare), EV_HIT, P);
	ASSERT_NE(full, nullptr);
	EXPECT_EQ(full->value, full_dmg);
}

void loadout_max_hp_is_the_kinds_when_zero() {
	Loadout mail;
	mail.max_hp = 1250;
	World w = loadout_world(mail);
	EXPECT_EQ(actor(w, P).max_hp, 1250);
	EXPECT_EQ(actor(w, P).hp, 1250);
	EXPECT_EQ(actor(w, D).max_hp, kind_of(w, D).max_hp);
}

} // namespace

// The default, a spawn's loadout in the actor, a +12 blade, 800 armour, max hp 0 as the kind's.
TEST(Loadout, TheNumbersReachTheActor) {
	{
		SCOPED_TRACE("Loadout.TheDefaultIsAnActorWithoutOne");
		loadout_the_default_is_an_actor_without_one();
	}
	{
		SCOPED_TRACE("Loadout.SpawnPutsItIntoTheActor");
		loadout_spawn_puts_it_into_the_actor();
	}
	{
		SCOPED_TRACE("Loadout.A12BladeDealsWhatTheOldBladeKindDid");
		loadout_a12_blade_deals_what_the_old_blade_kind_did();
	}
	{
		SCOPED_TRACE("Loadout.Armour800Takes80OfA100Hit");
		loadout_armour800_takes80_of_a100_hit();
	}
	{
		SCOPED_TRACE("Loadout.MaxHpIsTheKindsWhenZero");
		loadout_max_hp_is_the_kinds_when_zero();
	}
}

// --- Damage and armour ---------------------------------------------------

// --- Skill locks ---------------------------------------------------------

namespace {

void loadout_a_locked_move_drops_with_todays_event() {
	World w0 = loaded();
	Loadout l;
	l.locked = locks(w0, {"gap_closer"});
	World w = loadout_world(l);
	face_off(w, 3.0f);
	press(w, P, CMD_SKILL_Q); // the gap closer (#494's E)
	const std::vector<Event> ev = steps(w, 30);
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0);
	EXPECT_EQ(actor(w, P).move, -1);
	const Event *drop = first(ev, EV_COMMAND_DROPPED, P);
	ASSERT_NE(drop, nullptr);
	EXPECT_EQ(drop->value, CMD_SKILL_Q);
	EXPECT_EQ(drop->detail, DROP_EXPIRED);
	// The same press with nothing locked starts it.
	World open = loadout_world(Loadout{});
	face_off(open, 3.0f);
	press(open, P, CMD_SKILL_Q);
	steps(open, 2);
	EXPECT_EQ(open.state().actors[P].move, move_id(open, "gap_closer"));
}

void loadout_a_locked_combo_hit_is_never_reached() {
	World w0 = loaded();
	Loadout l;
	l.locked = locks(w0, {"light_3"});
	World w = loadout_world(l);
	face_off(w, 1.5f);
	bool reached_two = false;
	for (int t = 0; t < 120; ++t) {
		if (t % 6 == 0) {
			press(w, P, CMD_LIGHT);
		}
		steps(w, 1);
		const int m = w.state().actors[P].move;
		EXPECT_NE(m, move_id(w, "light_3"));
		reached_two = reached_two || m == move_id(w, "light_2");
	}
	EXPECT_TRUE(reached_two) << "the chain still runs up to the locked hit";
}

void loadout_locks_are_the_actors_own() {
	// The grunt has no locks: its brain still swings the moves the player's loadout locks.
	World w0 = loaded();
	Loadout l;
	l.locked = locks(w0, {"grunt_slash", "grunt_overhead", "grunt_lunge"});
	World w = loadout_world(l, Loadout{}, "grunt");
	face_off(w, 1.5f);
	EXPECT_GT(count(steps(w, 300), EV_MOVE_START, D), 0);
	std::string err;
	MoveMask m = 0;
	EXPECT_FALSE(lock_mask(w, {"no_such_move"}, m, err));
	EXPECT_NE(err.find("no_such_move"), std::string::npos) << err;
}

void loadout_set_locks_changes_them_on_its_tick_without_a_reload() {
	World w0 = loaded();
	Loadout l;
	l.locked = locks(w0, {"gap_closer"});
	World w = loadout_world(l);
	face_off(w, 3.0f);
	ASSERT_TRUE(w.set_locks(P, w.tick() + 2, 0));
	EXPECT_EQ(skill_locked(actor(w, P)), l.locked);
	steps(w, 1);
	EXPECT_EQ(skill_locked(actor(w, P)), l.locked) << "not before its tick";
	press(w, P, CMD_SKILL_Q); // the same tick as the unlock: the locks apply first
	steps(w, 2);
	EXPECT_EQ(skill_locked(actor(w, P)), 0u);
	EXPECT_EQ(actor(w, P).move, move_id(w, "gap_closer"));
	// Outside the input window, or for a free slot, it is refused.
	EXPECT_FALSE(w.set_locks(P, w.tick(), 0));
	EXPECT_FALSE(w.set_locks(P, w.tick() + kInputRing, 0));
	EXPECT_FALSE(w.set_locks(7, w.tick() + 1, 0));
}

} // namespace

// Skill locks: a locked move drops with today's event, a locked combo hit is never reached, locks are the actor's own, set_locks changes them on its tick.
TEST(Loadout, TheLocks) {
	{
		SCOPED_TRACE("Loadout.ALockedMoveDropsWithTodaysEvent");
		loadout_a_locked_move_drops_with_todays_event();
	}
	{
		SCOPED_TRACE("Loadout.ALockedComboHitIsNeverReached");
		loadout_a_locked_combo_hit_is_never_reached();
	}
	{
		SCOPED_TRACE("Loadout.LocksAreTheActorsOwn");
		loadout_locks_are_the_actors_own();
	}
	{
		SCOPED_TRACE("Loadout.SetLocksChangesThemOnItsTickWithoutAReload");
		loadout_set_locks_changes_them_on_its_tick_without_a_reload();
	}
}

// --- The belt ------------------------------------------------------------

namespace {

void loadout_a_tonic_with_an_empty_belt_drops_with_empty() {
	World w = loadout_world(belt_of(0));
	face_off(w, 6.0f);
	set_hp(w, P, 500);
	press(w, P, CMD_TONIC);
	const std::vector<Event> ev = steps(w, 60);
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0);
	EXPECT_EQ(count(ev, EV_HEAL), 0);
	ASSERT_EQ(count(ev, EV_COMMAND_DROPPED, P), 1);
	const Event *drop = first(ev, EV_COMMAND_DROPPED, P);
	EXPECT_EQ(drop->value, CMD_TONIC);
	EXPECT_EQ(drop->detail, DROP_EMPTY);
	EXPECT_EQ(drop->tick, 1u) << "used up on the press's tick, not left to expire";
	EXPECT_STREQ(drop_detail_name(DROP_EMPTY), "empty");
	EXPECT_EQ(actor(w, P).hp, 500);
}

void loadout_a_tonic_with_a_full_belt_heals_and_leaves_three() {
	World w = loadout_world(belt_of(4));
	face_off(w, 6.0f);
	set_hp(w, P, 500);
	press(w, P, CMD_TONIC);
	std::vector<Event> ev = steps(w, 29);
	EXPECT_EQ(actor(w, P).move, move_id(w, "drink_tonic"));
	EXPECT_EQ(count(ev, EV_HEAL), 0);
	EXPECT_EQ(actor(w, P).belt[0], 4) << "the heal frame takes it, not the start";
	ev = step1(w);
	const Event *h = first(ev, EV_HEAL, P);
	ASSERT_NE(h, nullptr);
	EXPECT_EQ(h->value, 0) << "SPEC-0002: the commit gives nothing at once";
	EXPECT_EQ(h->value2, 300);
	EXPECT_EQ(actor(w, P).hp, 500);
	EXPECT_EQ(actor(w, P).belt[0], 3);
	steps(w, move_def(w, "drink_tonic").heal.ticks);
	EXPECT_EQ(actor(w, P).hp, 800) << "the regen gave it all";
	EXPECT_EQ(move_def(w, "drink_tonic").belt_slot, 0);
}

void loadout_the_last_tonic_heals_then_the_next_drops() {
	World w = loadout_world(belt_of(1));
	face_off(w, 6.0f);
	set_hp(w, P, 500);
	press(w, P, CMD_TONIC);
	std::vector<Event> ev = steps(w, 60);
	ASSERT_NE(first(ev, EV_HEAL, P), nullptr);
	EXPECT_EQ(actor(w, P).belt[0], 0);
	press(w, P, CMD_TONIC);
	ev = steps(w, 60);
	EXPECT_EQ(count(ev, EV_HEAL), 0);
	ASSERT_NE(first(ev, EV_COMMAND_DROPPED, P), nullptr);
	EXPECT_EQ(first(ev, EV_COMMAND_DROPPED, P)->detail, DROP_EMPTY);
}

void loadout_a_cut_drink_keeps_its_tonic() {
	World w = loadout_world(belt_of(1));
	face_off(w, 6.0f);
	set_hp(w, P, 500);
	press(w, P, CMD_TONIC);
	steps(w, 20);
	force(w, P, "flinch");
	const std::vector<Event> ev = steps(w, 60);
	EXPECT_EQ(count(ev, EV_HEAL), 0);
	EXPECT_EQ(actor(w, P).hp, 500);
	EXPECT_EQ(actor(w, P).belt[0], 1);
}

void loadout_set_belt_changes_a_slot_on_its_tick() {
	World w = loadout_world(belt_of(0));
	ASSERT_TRUE(w.set_belt(P, w.tick() + 1, 0, 2));
	ASSERT_TRUE(w.set_belt(P, w.tick() + 1, 2, 7));
	EXPECT_FALSE(w.set_belt(P, w.tick() + 1, kBeltSlots, 1));
	EXPECT_FALSE(w.set_belt(P, w.tick() + 1, 0, -1));
	set_hp(w, P, 500);
	press(w, P, CMD_TONIC); // the same tick: the belt is set first, so it drinks
	const std::vector<Event> ev = steps(w, 60);
	EXPECT_EQ(actor(w, P).belt[2], 7);
	ASSERT_NE(first(ev, EV_HEAL, P), nullptr);
	EXPECT_EQ(actor(w, P).belt[0], 1);
}

void loadout_a_belt_slot_needs_a_heal() {
	World w = loaded();
	json m = json::parse(read_text(poses_path("moves/drink_tonic.json")));
	m["belt_slot"] = kBeltSlots;
	std::string err;
	EXPECT_FALSE(w.load_moves(m.dump(), err));
	EXPECT_NE(err.find("belt_slot"), std::string::npos) << err;
	m["belt_slot"] = 1;
	m["heal"] = nullptr;
	EXPECT_FALSE(w.load_moves(m.dump(), err));
	EXPECT_NE(err.find("heal"), std::string::npos) << err;
}

} // namespace

// The belt's tonics (#591): an empty belt drops, a full one heals and leaves three, the last heals then the next drops, a cut drink keeps its tonic, set_belt changes a slot on its tick, a belt slot needs a heal.
TEST(Loadout, TheBeltsTonics) {
	{
		SCOPED_TRACE("Loadout.ATonicWithAnEmptyBeltDropsWithEmpty");
		loadout_a_tonic_with_an_empty_belt_drops_with_empty();
	}
	{
		SCOPED_TRACE("Loadout.ATonicWithAFullBeltHealsAndLeavesThree");
		loadout_a_tonic_with_a_full_belt_heals_and_leaves_three();
	}
	{
		SCOPED_TRACE("Loadout.TheLastTonicHealsThenTheNextDrops");
		loadout_the_last_tonic_heals_then_the_next_drops();
	}
	{
		SCOPED_TRACE("Loadout.ACutDrinkKeepsItsTonic");
		loadout_a_cut_drink_keeps_its_tonic();
	}
	{
		SCOPED_TRACE("Loadout.SetBeltChangesASlotOnItsTick");
		loadout_set_belt_changes_a_slot_on_its_tick();
	}
	{
		SCOPED_TRACE("Loadout.ABeltSlotNeedsAHeal");
		loadout_a_belt_slot_needs_a_heal();
	}
}

TEST(Loadout, ARespawnKeepsTheLoadout) {
	World w0 = loaded();
	Loadout l;
	l.damage_permille = 1200;
	l.armour_permille = 800;
	l.max_hp = 1250;
	l.locked = locks(w0, {"gap_closer"});
	l.belt[0] = 2;
	World w = loadout_world(l, Loadout{}, "player"); // actor 1: a player on squad 2
	face_off(w, 1.5f);
	set_hp(w, P, 1);
	press(w, D, CMD_LIGHT);
	std::vector<Event> ev = steps(w, 20);
	ASSERT_NE(first(ev, EV_KO, P), nullptr);
	ev = steps(w, kind_of(w, P).respawn_frames + 10);
	ASSERT_NE(first(ev, EV_RESPAWN, P), nullptr);
	const ActorState &s = actor(w, P);
	EXPECT_EQ(s.max_hp, 1250);
	EXPECT_EQ(s.hp, 1250);
	EXPECT_EQ(s.damage_permille, 1200);
	EXPECT_EQ(s.armour_permille, 800);
	EXPECT_EQ(skill_locked(s), l.locked);
	EXPECT_EQ(s.belt[0], 2);
}

// --- Data ----------------------------------------------------------------

namespace {

void loadout_a_script_spawns_with_a_loadout_and_sets_locks_and_the_belt() {
	Script s;
	std::string err;
	ASSERT_TRUE(parse_script(R"({
		"spawn": [{"kind": "player", "loadout": {"damage_permille": 1200, "armour_permille": 800, "max_hp": 1250,
			"locks": ["gap_closer"], "belt": [1, 0, 3]}}, "dummy"],
		"ticks": 20,
		"inputs": [
			{"tick": 5, "actor": 0, "locks": []},
			{"tick": 6, "actor": 0, "belt": [4]}
		]})",
			s, err))
			<< err;
	ASSERT_EQ(s.spawn_loadout.size(), 2u);
	EXPECT_EQ(s.spawn_loadout[0].loadout.damage_permille, 1200);
	EXPECT_EQ(s.spawn_loadout[0].lock_names, std::vector<std::string>{"gap_closer"});
	EXPECT_EQ(s.spawn_loadout[1].loadout.damage_permille, 1000);
	World w = loaded();
	ASSERT_TRUE(spawn_script(w, s, err)) << err;
	const ActorState &p = actor(w, P);
	EXPECT_EQ(p.damage_permille, 1200);
	EXPECT_EQ(p.armour_permille, 800);
	EXPECT_EQ(p.max_hp, 1250);
	EXPECT_EQ(skill_locked(p), locks(w, {"gap_closer"}));
	EXPECT_EQ(p.belt[0], 1);
	EXPECT_EQ(p.belt[2], 3);
	while (w.tick() < 4) {
		apply_script_tick(w, s, w.tick() + 1);
		w.step();
	}
	EXPECT_EQ(skill_locked(actor(w, P)), locks(w, {"gap_closer"}));
	apply_script_tick(w, s, w.tick() + 1);
	w.step();
	EXPECT_EQ(skill_locked(actor(w, P)), 0u);
	apply_script_tick(w, s, w.tick() + 1);
	w.step();
	EXPECT_EQ(actor(w, P).belt[0], 4);
	EXPECT_EQ(actor(w, P).belt[2], 3) << "\"belt\" sets only the slots it lists";
}

void loadout_a_script_with_a_bad_loadout_is_refused() {
	Script s;
	std::string err;
	EXPECT_FALSE(parse_script(R"({"spawn": [{"kind": "player", "loadout": {"armour": 800}}], "inputs": []})", s, err));
	EXPECT_NE(err.find("armour"), std::string::npos) << err;
	EXPECT_FALSE(parse_script(R"({"spawn": [{"kind": "player", "loadout": {"belt": [1, 1, 1, 1, 1]}}], "inputs": []})",
			s, err));
	EXPECT_FALSE(parse_script(R"({"spawn": ["player"], "inputs": [{"tick": 1, "belt": [-1]}]})", s, err));
	// Unknown move names are caught when the script spawns, with the world's moves.
	ASSERT_TRUE(parse_script(R"({"spawn": [{"kind": "player", "loadout": {"locks": ["no_such_move"]}}],
		"inputs": []})",
			s, err))
			<< err;
	World w = loaded();
	EXPECT_FALSE(spawn_script(w, s, err));
	EXPECT_NE(err.find("no_such_move"), std::string::npos) << err;
	ASSERT_TRUE(parse_script(R"({"spawn": ["player"], "inputs": [{"tick": 3, "locks": ["nope"]}]})", s, err)) << err;
	World w2 = loaded();
	EXPECT_FALSE(spawn_script(w2, s, err));
	EXPECT_NE(err.find("nope"), std::string::npos) << err;
}

void loadout_the_gear_kinds_and_the_levels_keys_are_gone() {
	World w = loaded();
	EXPECT_LT(w.data().find_kind("player_blade"), 0);
	EXPECT_LT(w.data().find_kind("player_mail"), 0);
	EXPECT_LT(w.data().find_kind("player_blade_mail"), 0);
	std::string err;
	json level = json::parse(read_text(poses_path("arena.json")));
	level["player_kind"] = "player";
	EXPECT_FALSE(w.load_arena(level.dump(), err));
	EXPECT_NE(err.find("player_kind"), std::string::npos) << err;
	EXPECT_NE(err.find("loadout"), std::string::npos) << err;
	level.erase("player_kind");
	level["player_locks"] = json::array();
	EXPECT_FALSE(w.load_arena(level.dump(), err));
	EXPECT_NE(err.find("player_locks"), std::string::npos) << err;
	EXPECT_NE(err.find("set_locks"), std::string::npos) << err;
}

} // namespace

// A script spawns with a loadout and sets locks and the belt; a bad loadout is refused; the gear kinds and the level's keys are gone.
TEST(Loadout, ScriptLoadouts) {
	{
		SCOPED_TRACE("Loadout.AScriptSpawnsWithALoadoutAndSetsLocksAndTheBelt");
		loadout_a_script_spawns_with_a_loadout_and_sets_locks_and_the_belt();
	}
	{
		SCOPED_TRACE("Loadout.AScriptWithABadLoadoutIsRefused");
		loadout_a_script_with_a_bad_loadout_is_refused();
	}
	{
		SCOPED_TRACE("Loadout.TheGearKindsAndTheLevelsKeysAreGone");
		loadout_the_gear_kinds_and_the_levels_keys_are_gone();
	}
}

// --- Replay scripts --------------------------------------------------------

SCRIPT_CHECK(Loadout, TheLoadoutScriptRuns, "loadout_pvp.json") {
	const World &w = r.w;
	ASSERT_EQ(actor(w, D).max_hp, 1250);
	r.run_to_end();
	const std::vector<Event> &ev = r.ev;
	const Event *hit = first(ev, EV_HIT, P);
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(hit->move, move_id(w, "light_1"));
	EXPECT_EQ(hit->value, 40) << "42 x 1.2 = 50, x 0.8 = 40";
	const Event *locked = first(ev, EV_COMMAND_DROPPED, P);
	ASSERT_NE(locked, nullptr);
	EXPECT_EQ(locked->value, CMD_SKILL_Q);
	EXPECT_EQ(locked->detail, DROP_EXPIRED);
	EXPECT_LT(locked->tick, 130u);
	EXPECT_EQ(skill_locked(actor(w, P)), 0u);
	bool closer = false;
	for (const Event &e : ev) {
		closer = closer || (e.type == EV_MOVE_START && e.actor == P && e.move == move_id(w, "gap_closer") && e.tick == 130);
	}
	EXPECT_TRUE(closer) << "unlocked on tick 130, started on tick 130";
	EXPECT_EQ(count(ev, EV_HEAL, D), 1);
	EXPECT_EQ(actor(w, D).belt[0], 0) << "actor 1 drank its one tonic";
	const Event *empty = first(ev, EV_COMMAND_DROPPED, D);
	ASSERT_NE(empty, nullptr);
	EXPECT_EQ(empty->detail, DROP_EMPTY);
	EXPECT_EQ(empty->tick, 300u);
}
