// The block (#492, poses/moves/block.json, kind "guard"): hold right mouse (GUARD, P2a #1942; Q until then) to
// raise a guard over the front half; every hit on it costs 0.65 of its damage in stamina (#572, was half), with no
// parry (P2a: the timed parry is removed from the game, docs/research/skill-loadout.md 8.2), a hit the stamina
// cannot pay breaks the guard into a 30-frame stagger (was 40, #2146); the elite's overhead and hits from behind
// land; an attack or a dodge drops the guard on its press tick. Since #570 the guard is up from the press (frame 1),
// every attack that lists the block cancels into it from its own frame 1, and a flinch or a push_stagger cancels into
// it after the hit-stop. The player binds GUARD to block in poses/actors.json; the grunts are driven by push_command,
// their brain taken out of the data.
#include "test_util.h"

#include <algorithm>
#include <cmath>
#include <utility>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = D; // the grunt (or the elite), spawned second

// The player takes the table's reactions (players_stagger): the guard's breaks, push-staggers and cancels on a player.
World blocking(const std::vector<std::string> &kinds) {
	return make_custom_world({}, [](json &a) {
		a["kinds"]["grunt"].erase("brain");
		a["kinds"]["grunt_elite"].erase("brain");
		players_stagger(a); }, kinds);
}

// The player at the origin facing -Z, the monster `dist` ahead facing it.
void face_grunt(World &w, Real dist) {
	place(w, P, 0, 0, 0, -1);
	place(w, G, 0, -dist, 0, 1);
}

constexpr Real kDist = 1.6f; // inside the grunt slash's reach (arc 1.8 m + the hurtbox)

// The slash lands on its first active frame: pressed on tick T, it hits on T + first_active - 1.
int slash_lead(const World &w) {
	return move_def(w, "grunt_slash").first_active() - 1;
}

} // namespace

TEST(Block, DataLoads) {
	World w = blocking({"player", "grunt"});
	const MoveDef &b = move_def(w, "block");
	EXPECT_EQ(b.kind, MoveKind::Guard);
	ASSERT_TRUE(b.guard.enabled);
	EXPECT_EQ(b.guard.from_frame, 1); // #570 (was 3)
	EXPECT_EQ(b.guard.hold_frame, 12); // the Rig v2 shield_block's raise (#2039, was 3)
	EXPECT_EQ(b.guard.attack_cancel_from, 1);
	EXPECT_EQ(b.guard.reaction_cancel_mask,
			(1u << reaction_id(w, "flinch")) | (1u << reaction_id(w, "push_stagger")));
	EXPECT_EQ(b.guard.break_stagger_frames, 30); // New World's (was 40), #2146
	EXPECT_EQ(b.guard.break_reaction, reaction_id(w, "stagger"));
	EXPECT_NEAR(b.guard.cos_half, 0.0f, 1e-4f) << "180 deg: the front half";
	EXPECT_EQ(move_def(w, "grunt_elite_overhead").vs_guard, VsGuard::Unblockable);
	EXPECT_EQ(move_def(w, "grunt_overhead").vs_guard, VsGuard::Block);
	EXPECT_EQ(command_from_name("SKILL_RELEASE"), CMD_SKILL_RELEASE);
	EXPECT_EQ(CMD_SKILL_RELEASE, CMD_LEAVE + 1) << "appended after the last command";
	EXPECT_EQ(command_from_name("SKILL_Q_RELEASE"), -1) << "P3a: renamed in place, no alias";
	// P2a (#1942): renamed in place from HEAVY_PRESS / HEAVY_RELEASE, values kept; no alias for the old names.
	EXPECT_EQ(command_from_name("GUARD"), CMD_GUARD);
	EXPECT_EQ(command_from_name("GUARD_RELEASE"), CMD_GUARD_RELEASE);
	EXPECT_EQ(static_cast<int>(CMD_GUARD), 1);
	EXPECT_EQ(static_cast<int>(CMD_GUARD_RELEASE), 2);
	EXPECT_EQ(command_from_name("HEAVY_PRESS"), -1);
	EXPECT_EQ(command_from_name("HEAVY_RELEASE"), -1);
	const ActorKindDef &player = w.data().kinds[static_cast<size_t>(w.data().find_kind("player"))];
	ASSERT_EQ(player.commands[CMD_GUARD].moves.size(), 1u);
	EXPECT_EQ(player.commands[CMD_GUARD].moves[0], move_id(w, "block"));
	EXPECT_STREQ(event_name(EV_BLOCKED), "blocked");
	EXPECT_STREQ(event_name(EV_PARRIED), "parried") << "never sent since P2a; the slot stays";
	EXPECT_STREQ(event_name(EV_GUARD_BREAK), "guard_break");
	EXPECT_STREQ(event_name(EV_HEAL), "heal");
}

TEST(Block, SkillReleaseCannotBeBound) {
	World w;
	std::string err;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	json actors = authored_actors();
	actors["kinds"]["player"]["commands"]["SKILL_RELEASE"] = json{{"moves", json::array({"block"})}};
	EXPECT_FALSE(w.load_actors(actors.dump(), err));
	EXPECT_NE(err.find("SKILL_RELEASE"), std::string::npos) << err;
}

TEST(Block, GuardReleaseCannotBeBound) {
	World w;
	std::string err;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	json actors = authored_actors();
	actors["kinds"]["player"]["commands"]["GUARD_RELEASE"] = json{{"moves", json::array({"block"})}};
	EXPECT_FALSE(w.load_actors(actors.dump(), err));
	EXPECT_NE(err.find("GUARD_RELEASE"), std::string::npos) << err;
}

// P2a (#1942): Q guards nothing; right mouse raises the swordmaster's and the Spear Warrior's guard. Their Q starts
// the kind's Q skill (the gap closer since #2062; zzzz_sp_pierce), never the guard. The monsters
// keep SKILL_Q (monster_hits_test, grunt_moves_test).
TEST(Block, QStartsTheKindsQSkillNeverTheGuard) {
	for (const auto &[kind, q_move] : {std::pair{"player", "gap_closer"}, std::pair{"z_spear", "zzzz_sp_pierce"}}) {
		SCOPED_TRACE(kind);
		World w = make_world({kind, "dummy"});
		place(w, D, 0, -10, 0, 1);
		press(w, P, CMD_SKILL_Q);
		step1(w);
		ASSERT_GE(actor(w, P).move, 0);
		EXPECT_EQ(actor(w, P).move, move_id(w, q_move));
		EXPECT_FALSE(w.data().moves[static_cast<size_t>(actor(w, P).move)].guard.enabled);
		World g = make_world({kind, "dummy"});
		place(g, D, 0, -10, 0, 1);
		press(g, P, CMD_GUARD);
		step1(g);
		ASSERT_GE(actor(g, P).move, 0);
		EXPECT_TRUE(g.data().moves[static_cast<size_t>(actor(g, P).move)].guard.enabled);
	}
}

// Held at frame 3 while right mouse is: planted (WASD neither walks nor turns), Q let go changes nothing (P2a),
// then lowered on the release.
TEST(Block, HoldsWhileRightMouseIsHeldPlantedThenLowers) {
	World w = blocking({"player", "grunt"});
	face_grunt(w, 10);
	press(w, P, CMD_GUARD);
	step1(w);
	EXPECT_EQ(actor(w, P).move, move_id(w, "block"));
	EXPECT_EQ(actor(w, P).move_frame, 1);
	const int hold_frame = move_def(w, "block").guard.hold_frame;
	steps(w, hold_frame - 1);
	EXPECT_EQ(actor(w, P).move_frame, hold_frame);
	for (int i = 0; i < 40; ++i) {
		hold(w, P, 1, 0); // D held: a strafe, no turn
		step1(w);
	}
	EXPECT_EQ(actor(w, P).move, move_id(w, "block"));
	EXPECT_EQ(actor(w, P).move_frame, hold_frame) << "waits at its hold frame";
	EXPECT_EQ(actor(w, P).guard_held, 40);
	const Real guard_walk = kind_of(w, P).run_speed * Real(move_def(w, "block").cast_walk_permille) / Real(1000);
	EXPECT_NEAR(guard_walk, 1.49f, 0.01f) << "337 permille of the 9CG run's 4.43 m/s (#2059)";
	EXPECT_NEAR(actor(w, P).walk_mps, guard_walk, 2e-3f);
	EXPECT_GT(actor(w, P).pos.x, 0.9f) << "strafed right";
	EXPECT_NEAR(actor(w, P).pos.z, 0.0f, 1e-5f);
	EXPECT_NEAR(actor(w, P).face_z, -1.0f, 1e-6f) << "the facing holds";
	hold(w, P, 0, 0);
	press(w, P, CMD_SKILL_RELEASE);
	step1(w);
	EXPECT_EQ(actor(w, P).move_frame, hold_frame) << "Q up lowers no guard";
	press(w, P, CMD_GUARD_RELEASE);
	step1(w);
	EXPECT_EQ(actor(w, P).move_frame, hold_frame + 1) << "lowers from the release tick";
	steps(w, move_def(w, "block").total());
	EXPECT_EQ(actor(w, P).move, -1);
}

// A slash 10 ticks after the raise (inside the old 12-tick parry window) is blocked: no damage, 13 stamina, the
// grunt keeps its swing (no push-stagger: no parry since P2a, #1942).
TEST(Block, ASlashEarlyInTheRaiseIsBlocked) {
	World w = blocking({"player", "grunt"});
	face_grunt(w, kDist);
	press(w, G, CMD_LIGHT);
	std::vector<Event> ev = steps(w, slash_lead(w) - 10);
	press(w, P, CMD_GUARD);
	const std::vector<Event> more = steps(w, 11);
	ev.insert(ev.end(), more.begin(), more.end());
	ASSERT_EQ(count(ev, EV_BLOCKED), 1);
	const Event *e = first(ev, EV_BLOCKED);
	EXPECT_EQ(e->actor, P);
	EXPECT_EQ(e->other, G);
	EXPECT_EQ(e->move, move_id(w, "grunt_slash"));
	EXPECT_EQ(e->reaction, -1);
	EXPECT_EQ(e->tick, ev[0].tick + static_cast<uint64_t>(slash_lead(w)));
	EXPECT_EQ(count(ev, EV_PARRIED), 0);
	EXPECT_EQ(count(ev, EV_HIT), 0);
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp);
	EXPECT_FLOAT_EQ(actor(w, P).stamina, kind_of(w, P).stamina_max - 13);
	EXPECT_EQ(actor(w, G).react_phase, RP_NONE) << "no push-stagger";
	EXPECT_EQ(actor(w, P).move, move_id(w, "block")) << "the guard stays up";
}

// Every age of the raise blocks the same: a slash 1, 6, 11, 12 or 13 ticks after it is blocked, never parried.
TEST(Block, EveryAgeOfTheRaiseBlocks) {
	for (const int after : {1, 6, 11, 12, 13}) {
		SCOPED_TRACE(after);
		World w = blocking({"player", "grunt"});
		face_grunt(w, kDist);
		// Block frame 1 (the raise) lands `after` ticks before the slash's hit tick.
		const int lead = slash_lead(w);
		const int first_cmd = after >= lead ? CMD_GUARD : CMD_LIGHT;
		const int second_cmd = after >= lead ? CMD_LIGHT : CMD_GUARD;
		press(w, first_cmd == CMD_GUARD ? P : G, first_cmd);
		std::vector<Event> ev = steps(w, after >= lead ? after - lead : lead - after);
		press(w, second_cmd == CMD_GUARD ? P : G, second_cmd);
		const std::vector<Event> more = steps(w, std::max(after, lead) + 1);
		ev.insert(ev.end(), more.begin(), more.end());
		ASSERT_EQ(count(ev, EV_BLOCKED), 1);
		EXPECT_EQ(first(ev, EV_BLOCKED)->tick, ev[0].tick + static_cast<uint64_t>(std::max(after, lead)))
				<< "the slash's hit tick";
		EXPECT_EQ(count(ev, EV_PARRIED), 0);
		EXPECT_EQ(count(ev, EV_HIT), 0);
		EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp);
	}
}

// (#587) A blocker in its immune window whose stamina cannot pay: the guard breaks (stamina 0,
// the guard dropped, no damage) but the stagger is refused.
TEST(Block, AGuardBreakOnAnImmuneBlockerStartsNoStagger) {
	World w = blocking({"player", "grunt"});
	face_grunt(w, kDist);
	press(w, P, CMD_GUARD);
	steps(w, 40);
	press(w, G, CMD_LIGHT);
	steps(w, slash_lead(w));
	set_stamina(w, P, 5);
	State s = w.snapshot();
	s.actors[P].control_immune = 30;
	w.restore(s);
	const std::vector<Event> ev = step1(w);
	ASSERT_EQ(count(ev, EV_GUARD_BREAK), 1);
	const Event *e = first(ev, EV_GUARD_BREAK);
	EXPECT_EQ(e->reaction, -1);
	EXPECT_EQ(e->value, 0);
	EXPECT_EQ(count(ev, EV_HIT), 0);
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp);
	EXPECT_FLOAT_EQ(actor(w, P).stamina, 0.0f);
	EXPECT_EQ(actor(w, P).react_phase, RP_NONE);
	EXPECT_EQ(actor(w, P).move, -1) << "the guard is spent";
}

// The parry's re-arm field (reserved_2 from P2a, the regen's since SPEC-0002) stays 0 through raises, drops and
// re-raises: nothing but a drink writes it (its window flag is ActorState::casts since #2212).
TEST(Block, TheOldParryFieldsAreNeverWritten) {
	World w = blocking({"player", "grunt"});
	face_grunt(w, kDist);
	press(w, P, CMD_GUARD);
	step1(w);
	press(w, P, CMD_GUARD_RELEASE);
	steps(w, 3);
	press(w, G, CMD_LIGHT);
	steps(w, 4);
	press(w, P, CMD_GUARD); // a re-raise 4 ticks after the drop
	const std::vector<Event> ev = steps(w, slash_lead(w));
	EXPECT_EQ(count(ev, EV_BLOCKED), 1);
	EXPECT_EQ(actor(w, P).regen, 0);
}

// A front slash on a held guard is blocked: no damage, no reaction, 13 stamina (0.65 of 20, #572), the regen paused,
// both sides frozen for the hit's hit-stop, the blocker slid back.
TEST(Block, AFrontSlashIsBlockedForStamina) {
	World w = blocking({"player", "grunt"});
	face_grunt(w, kDist);
	press(w, P, CMD_GUARD);
	steps(w, 40);
	press(w, G, CMD_LIGHT);
	const std::vector<Event> ev = steps(w, slash_lead(w) + 1);
	ASSERT_EQ(count(ev, EV_BLOCKED), 1);
	const Event *e = first(ev, EV_BLOCKED);
	EXPECT_EQ(e->actor, P);
	EXPECT_EQ(e->other, G);
	EXPECT_EQ(e->value, 13);
	EXPECT_EQ(e->value2, move_def(w, "grunt_slash").hitstop);
	EXPECT_EQ(count(ev, EV_HIT), 0);
	EXPECT_EQ(count(ev, EV_PARRIED), 0);
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp);
	EXPECT_FLOAT_EQ(actor(w, P).stamina, kind_of(w, P).stamina_max - 13);
	EXPECT_EQ(actor(w, P).stamina_delay, kind_of(w, P).stamina_regen_delay);
	EXPECT_EQ(actor(w, P).react_phase, RP_NONE);
	EXPECT_EQ(actor(w, P).move, move_id(w, "block"));
	EXPECT_EQ(actor(w, P).freeze, actor(w, G).freeze) << "both take the hit-stop";
	EXPECT_GT(actor(w, P).freeze, 0);
	steps(w, 20);
	EXPECT_GT(actor(w, P).pos.z, 0.15f) << "slid back, away from the grunt";
	EXPECT_EQ(actor(w, P).move, move_id(w, "block"));
}

// Outside the front half the slash lands as usual.
TEST(Block, ASlashFromBehindLands) {
	World w = blocking({"player", "grunt"});
	place(w, P, 0, 0, 0, 1); // facing away from the grunt
	place(w, G, 0, -kDist, 0, 1);
	press(w, P, CMD_GUARD);
	steps(w, 40);
	press(w, G, CMD_LIGHT);
	const std::vector<Event> ev = steps(w, slash_lead(w) + 1);
	EXPECT_EQ(count(ev, EV_HIT, G), 1);
	EXPECT_EQ(count(ev, EV_BLOCKED) + count(ev, EV_PARRIED) + count(ev, EV_GUARD_BREAK), 0);
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp - move_def(w, "grunt_slash").damage);
}

// The elite's overhead lands through the guard, a fresh raise too.
TEST(Block, TheElitesOverheadLandsThroughTheBlock) {
	World w = blocking({"player", "grunt_elite"});
	face_grunt(w, 2.0f);
	press(w, G, CMD_SKILL_E);
	const int lead = move_def(w, "grunt_elite_overhead").first_active() - 1;
	std::vector<Event> ev = steps(w, lead - 10);
	press(w, P, CMD_GUARD);
	const std::vector<Event> more = steps(w, 11);
	ev.insert(ev.end(), more.begin(), more.end());
	ASSERT_EQ(count(ev, EV_HIT, G), 1);
	EXPECT_EQ(count(ev, EV_BLOCKED) + count(ev, EV_PARRIED) + count(ev, EV_GUARD_BREAK), 0);
	EXPECT_EQ(first(ev, EV_HIT, G)->value, 75) << "50 x the elite's 1.5";
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp - 75);
	EXPECT_EQ(actor(w, P).move, -1) << "the push-stagger drops the guard";
	EXPECT_EQ(actor(w, P).reaction, reaction_id(w, "push_stagger"));
}

// A hit the stamina cannot pay breaks the guard: no damage, stamina 0, the block's break_stagger_frames of stagger
// after the hit-stop.
TEST(Block, RunningOutOfStaminaBreaksTheGuard) {
	World w = blocking({"player", "grunt"});
	face_grunt(w, kDist);
	press(w, P, CMD_GUARD);
	steps(w, 40);
	press(w, G, CMD_LIGHT);
	steps(w, slash_lead(w));
	set_stamina(w, P, 5); // the slash costs 10
	const std::vector<Event> ev = step1(w);
	ASSERT_EQ(count(ev, EV_GUARD_BREAK), 1);
	const Event *e = first(ev, EV_GUARD_BREAK);
	EXPECT_EQ(e->actor, P);
	EXPECT_EQ(e->reaction, reaction_id(w, "stagger"));
	const int len = move_def(w, "block").guard.break_stagger_frames;
	EXPECT_EQ(e->value, len);
	EXPECT_EQ(count(ev, EV_HIT), 0);
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp);
	EXPECT_FLOAT_EQ(actor(w, P).stamina, 0.0f);
	EXPECT_EQ(actor(w, P).move, -1);
	EXPECT_EQ(actor(w, P).react_phase, RP_SLIDE);
	EXPECT_EQ(actor(w, P).react_len, len);
	const int hitstop = move_def(w, "grunt_slash").hitstop;
	steps(w, hitstop + len);
	EXPECT_EQ(actor(w, P).react_phase, RP_SLIDE) << "staggered through its last frame";
	steps(w, 1);
	EXPECT_EQ(actor(w, P).react_phase, RP_NONE);
}

// An attack drops the guard on the tick it is pressed, and so does a dodge.
TEST(Block, AnAttackOrADodgeDropsTheBlockOnThePressTick) {
	for (const int cmd : {static_cast<int>(CMD_LIGHT), static_cast<int>(CMD_DODGE_BACK)}) {
		SCOPED_TRACE(command_name(cmd));
		World w = blocking({"player", "grunt"});
		face_grunt(w, 10);
		press(w, P, CMD_GUARD);
		steps(w, 20);
		ASSERT_EQ(actor(w, P).move, move_id(w, "block"));
		press(w, P, cmd);
		step1(w);
		EXPECT_EQ(actor(w, P).move, move_id(w, cmd == CMD_LIGHT ? "light_1" : "dodge"));
		EXPECT_EQ(actor(w, P).move_frame, 1);
	}
}

// (#570) The guard is up from the press: right mouse on the slash's hit tick (block frame 1) blocks it (was: up from
// frame 3).
TEST(Block, TheGuardIsUpFromThePress) {
	World w = blocking({"player", "grunt"});
	face_grunt(w, kDist);
	press(w, G, CMD_LIGHT);
	steps(w, slash_lead(w));
	press(w, P, CMD_GUARD); // block frame 1 on the hit tick
	const std::vector<Event> ev = step1(w);
	EXPECT_EQ(actor(w, P).move_frame, 1);
	EXPECT_EQ(count(ev, EV_BLOCKED), 1);
	EXPECT_EQ(count(ev, EV_PARRIED), 0);
	EXPECT_EQ(count(ev, EV_HIT, G), 0);
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp);
}

// (#570) Every attack that lists the block among its cancels opens it from its own frame 1, outside its cancel
// windows; the dodge (not an attack) and the grunts' moves (they list none) keep their windows.
TEST(Block, EveryAttackThatListsTheBlockCancelsIntoItFromFrame1) {
	World w = blocking({"player", "grunt"});
	face_grunt(w, 10);
	const int block = move_id(w, "block");
	int attacks = 0;
	for (size_t m = 0; m < w.data().moves.size(); ++m) {
		const MoveDef &md = w.data().moves[m];
		MoveMask listed = 0;
		for (const CancelDef &c : md.cancel) {
			listed |= c.into_mask;
		}
		if (!(listed & move_bit(block)) || md.kind == MoveKind::Guard) {
			continue;
		}
		SCOPED_TRACE(md.name);
		State s = w.snapshot();
		s.actors[P].move = static_cast<int32_t>(m);
		s.actors[P].move_frame = 1;
		w.restore(s);
		const bool open = (w.open_cancels(P) & move_bit(block)) != 0;
		EXPECT_EQ(open, md.kind == MoveKind::Attack);
		attacks += md.kind == MoveKind::Attack ? 1 : 0;
	}
	EXPECT_GE(attacks, 10) << "the lights, the skills and the spells";
	State s = w.snapshot();
	s.actors[G].move = static_cast<int32_t>(move_id(w, "grunt_slash"));
	s.actors[G].move_frame = 1;
	w.restore(s);
	EXPECT_EQ(w.open_cancels(G) & move_bit(block), MoveMask(0));
}

// (#570) Right mouse pressed early in a swing raises the guard on the next tick: the swing is abandoned and its hits
// never land (no heavy since P1a, #1940).
TEST(Block, GuardMidSwingDropsTheSwingForTheBlock) {
	for (const int cmd : {static_cast<int>(CMD_LIGHT), static_cast<int>(CMD_SKILL_E), static_cast<int>(CMD_SKILL_R)}) {
		SCOPED_TRACE(command_name(cmd));
		World w = blocking({"player", "grunt"});
		face_grunt(w, 1.2f);
		press(w, P, cmd);
		step1(w);
		ASSERT_GE(actor(w, P).move, 0);
		ASSERT_NE(actor(w, P).move, move_id(w, "block"));
		ASSERT_EQ(actor(w, P).move_frame, 1);
		press(w, P, CMD_GUARD);
		std::vector<Event> ev = step1(w);
		EXPECT_EQ(actor(w, P).move, move_id(w, "block"));
		EXPECT_EQ(actor(w, P).move_frame, 1);
		const std::vector<Event> more = steps(w, 60);
		ev.insert(ev.end(), more.begin(), more.end());
		EXPECT_EQ(count(ev, EV_HIT, P), 0) << "the swing's hits are dropped";
		EXPECT_EQ(actor(w, G).hp, kind_of(w, G).max_hp);
	}
}

// (#570) A flinch or a push_stagger cancels into the block on the first tick after its hit-stop: the overhead's
// push_stagger lands, right mouse pressed at once waits out the hit-stop, then the guard is up and the reaction ends.
TEST(Block, ALightReactionCancelsIntoTheBlockAfterItsHitStop) {
	World w = blocking({"player", "grunt"});
	face_grunt(w, 2.0f);
	press(w, G, CMD_SKILL_E); // the overhead: push_stagger
	steps(w, move_def(w, "grunt_overhead").first_active());
	ASSERT_EQ(actor(w, P).react_phase, RP_SLIDE);
	ASSERT_EQ(actor(w, P).reaction, reaction_id(w, "push_stagger"));
	const int freeze = actor(w, P).freeze;
	ASSERT_GT(freeze, 0);
	press(w, P, CMD_GUARD);
	steps(w, freeze);
	EXPECT_EQ(actor(w, P).move, -1) << "not during the hit-stop";
	EXPECT_EQ(actor(w, P).react_phase, RP_SLIDE);
	const std::vector<Event> ev = step1(w);
	EXPECT_EQ(actor(w, P).move, move_id(w, "block"));
	EXPECT_EQ(actor(w, P).move_frame, 1);
	EXPECT_EQ(actor(w, P).react_phase, RP_NONE);
	EXPECT_EQ(count(ev, EV_REACTION_END), 1);
	for (const char *light : {"flinch", "push_stagger"}) {
		SCOPED_TRACE(light);
		World f = blocking({"player", "grunt"});
		face_grunt(f, 10);
		force(f, P, light);
		step1(f);
		ASSERT_EQ(actor(f, P).react_phase, RP_SLIDE);
		press(f, P, CMD_GUARD);
		step1(f);
		EXPECT_EQ(actor(f, P).move, move_id(f, "block"));
		EXPECT_EQ(actor(f, P).react_phase, RP_NONE);
	}
}

// (#570) Knockdowns, the launch, the guard break's stagger and the heavy flinch don't cancel into the block: GUARD
// waits in the buffer, and only the guard among the light reactions' moves starts: a light pressed in a flinch waits.
TEST(Block, OtherReactionsAndOtherMovesDontCancel) {
	for (const char *heavy : {"knockdown", "launch", "stagger", "heavy_flinch"}) {
		SCOPED_TRACE(heavy);
		World w = blocking({"player", "grunt"});
		face_grunt(w, 10);
		force(w, P, heavy);
		step1(w);
		press(w, P, CMD_GUARD);
		step1(w);
		EXPECT_EQ(actor(w, P).move, -1);
		EXPECT_NE(actor(w, P).react_phase, RP_NONE);
	}
	World w = blocking({"player", "grunt"});
	face_grunt(w, 10);
	force(w, P, "flinch");
	step1(w);
	press(w, P, CMD_LIGHT);
	step1(w);
	EXPECT_EQ(actor(w, P).move, -1);
	EXPECT_EQ(actor(w, P).react_phase, RP_SLIDE) << "the flinch plays out";
}

TEST(Block, GuardWithCastWalkStrafesAndFacesAimWhileHeld) {
	json blk = json::parse(read_text(poses_path("moves/block.json")));
	blk["cast_walk_permille"] = 420;
	blk["facing"] = "aim";
	blk["aim_frames"] = json::array({1, 13});
	World w = make_custom_world({blk}, nullptr, {"player", "dummy"});
	place(w, P, 0, 2);
	place(w, D, 0, -4);
	press(w, P, CMD_GUARD);
	steps(w, move_def(w, "block").guard.hold_frame); // up to the hold (12 since the Rig v2 raise, #2039)
	ASSERT_EQ(actor(w, P).move, move_id(w, "block"));
	ASSERT_EQ(actor(w, P).move_frame, move_def(w, "block").guard.hold_frame);
	const Real x0 = actor(w, P).pos.x;
	for (int k = 0; k < 30; ++k) {
		ASSERT_TRUE(w.set_move_input(P, w.tick() + 1, 1.0f, 0.0f, 0.5f, 0.0f));
		step1(w);
	}
	EXPECT_EQ(actor(w, P).move, move_id(w, "block"));
	EXPECT_GT(actor(w, P).pos.x - x0, 0.6f) << "strafes right while holding guard";
	EXPECT_NEAR(actor(w, P).face_x, -std::sin(0.5f), 1e-3f) << "shield tracks camera aim yaw";
	EXPECT_NEAR(actor(w, P).face_z, -std::cos(0.5f), 1e-3f);
}

// game/tests/scripts/guard_rmb.json at the game's tempo (P2a, #1942): the guard raised on tick 1 and lowered, raised
// again 6 ticks before the grunt's lunge (inside the old parry window: blocked), held through 16 blocks until the
// stamina breaks it on tick 1119, then let go; never a parry.
TEST(Block, TheGuardRmbScript) {
	const Script s = load_script("guard_rmb.json");
	World w = make_real_world(s.spawn);
	std::vector<Event> ev;
	while (w.tick() < s.ticks) {
		apply_script_tick(w, s, w.tick() + 1);
		w.step();
		for (const Event &e : w.drain_events()) {
			ev.push_back(e);
		}
	}
	const int block = move_id(w, "block");
	const Event *raise = first(ev, EV_MOVE_START, P);
	ASSERT_NE(raise, nullptr);
	EXPECT_EQ(raise->tick, 1u);
	EXPECT_EQ(raise->move, block);
	const Event *lunge = first(ev, EV_BLOCKED);
	ASSERT_NE(lunge, nullptr);
	EXPECT_EQ(lunge->tick, 70u) << "6 ticks into the second raise (tick 64)";
	EXPECT_EQ(lunge->move, move_id(w, "grunt_lunge"));
	EXPECT_EQ(count(ev, EV_PARRIED), 0);
	EXPECT_EQ(count(ev, EV_BLOCKED), 16);
	ASSERT_EQ(count(ev, EV_GUARD_BREAK), 1);
	EXPECT_EQ(first(ev, EV_GUARD_BREAK)->tick, 1119u);
	EXPECT_EQ(actor(w, P).held & HELD_GUARD, 0) << "let go on tick 1130";
	EXPECT_EQ(checksum_hex(w.checksum()), s.expect_checksum);
}
