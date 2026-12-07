// A kind's stagger_permille (2026-11-30, poses/balance.json fighters): 0 takes no slide reaction (the hit deals its
// damage and hit-stop only), a share scales the slide's frames and push, 1000 (absent) is the table's.
// A kind's shrug list (2026-12-01, #2146, poses/actors.json kinds): the reactions it takes as damage and hit-stop
// only, detail normal. The player shrugs flinch and heavy flinch (New World's split, docs/design/new-world-reactions.md
// P1-P4, V1): monster lights and other players' lights take no control; heavies, the guard break and CC skills do.
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

World dummy_with(int permille) {
	World w = make_custom_world({}, [permille](json &a) { a["kinds"]["dummy"]["stagger_permille"] = permille; },
			{"player", "dummy"});
	face_off(w, 1.6f);
	return w;
}

// P's light_1 on D: the hit event and the tick D's reaction ends (0: none within 90 ticks).
struct LightHit {
	Event hit{};
	bool landed = false;
	uint64_t end_tick = 0;
};

LightHit light_on_dummy(World &w) {
	LightHit out;
	press(w, P, CMD_LIGHT);
	for (int t = 0; t < 90; ++t) {
		for (const Event &e : step1(w)) {
			if (e.type == EV_HIT && e.other == D && !out.landed) {
				out.hit = e;
				out.landed = true;
			}
			if (e.type == EV_REACTION_END && e.actor == D && out.end_tick == 0) {
				out.end_tick = e.tick;
			}
		}
	}
	return out;
}

} // namespace

TEST(Stagger, ZeroTakesNoReactionButTheDamageAndHitStop) {
	World w = dummy_with(0);
	const LightHit h = light_on_dummy(w);
	ASSERT_TRUE(h.landed);
	EXPECT_EQ(h.hit.reaction, -1) << "no flinch";
	EXPECT_EQ(h.hit.detail, HIT_NORMAL) << "a plain hit, not armour";
	EXPECT_EQ(h.hit.value2, reaction_def(w, "flinch").hitstop) << "the flinch's hit-stop stays";
	EXPECT_EQ(h.end_tick, 0u) << "no reaction to end";
	EXPECT_EQ(actor(w, D).stats.damage_taken, move_def(w, "light_1").damage);
}

TEST(Stagger, AShareScalesTheSlide) {
	World full = dummy_with(1000);
	World half = dummy_with(500);
	const LightHit f = light_on_dummy(full);
	const LightHit h = light_on_dummy(half);
	ASSERT_NE(f.end_tick, 0u);
	ASSERT_NE(h.end_tick, 0u);
	const int lost = reaction_def(full, "flinch").control_lost;
	EXPECT_EQ(f.end_tick - h.end_tick, static_cast<uint64_t>(lost - (lost * 500 + 500) / 1000));
}

TEST(Stagger, OutOfRangeDoesNotLoad) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json a = authored_actors();
	a["kinds"]["dummy"]["stagger_permille"] = -1;
	EXPECT_FALSE(w.load_actors(a.dump(), err));
	EXPECT_NE(err.find("stagger_permille"), std::string::npos) << err;
}

namespace {

// Player against player (squads 1 and 2), the first's SKILL_SE a probe that lands `reaction` with its own hit-stop.
World probe_duel(const std::string &reaction) {
	json probe = probe_move("probe", reaction, 0);
	probe["hitstop"] = nullptr; // the reaction's hit-stop
	World w = make_custom_world({probe}, bind("SKILL_SE", "probe"), {"player", "player"});
	set_team(w, D, 2);
	face_off(w, 1.6f);
	return w;
}

// The first hit on `target` within `ticks`, with the target's freeze on that tick; landed false when none.
struct TakenHit {
	Event hit{};
	bool landed = false;
	int freeze = 0;
	Vec3 pos{};
	int react_len = 0;
	Real kb_dist = 0;
	bool ended = false; // its reaction ended within the ticks
	Vec3 end_pos{};
};

TakenHit hit_on(World &w, int target, int ticks) {
	TakenHit out;
	for (int t = 0; t < ticks; ++t) {
		for (const Event &e : step1(w)) {
			if (e.type == EV_HIT && e.other == target && !out.landed) {
				out.hit = e;
				out.landed = true;
				out.freeze = actor(w, target).freeze;
				out.pos = actor(w, target).pos;
				out.react_len = actor(w, target).react_len;
				out.kb_dist = actor(w, target).kb_dist;
			}
			if (e.type == EV_REACTION_END && e.actor == target && out.landed && !out.ended) {
				out.ended = true;
				out.end_pos = actor(w, target).pos;
			}
		}
	}
	return out;
}

} // namespace

TEST(Shrug, ThePlayersListLoads) {
	World w = make_world({"player", "z_spear"});
	const uint32_t lights = (1u << reaction_id(w, "flinch")) | (1u << reaction_id(w, "heavy_flinch"));
	EXPECT_EQ(kind_of(w, P).shrug_mask, lights);
	EXPECT_EQ(kind_of(w, D).shrug_mask, lights) << "a kind whose base is the player inherits it";
	EXPECT_EQ(kind_of(w, P).stagger_permille, 1000) << "the reactions that land, land in full";
	EXPECT_EQ(w.data().kinds[w.data().find_kind("grunt")].shrug_mask, 0u) << "monsters shrug none";
}

TEST(Shrug, AnUnknownReactionDoesNotLink) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json a = authored_actors();
	a["kinds"]["player"]["shrug"] = json::array({"flinch", "no_such_reaction"});
	const bool ok = w.load_actors(a.dump(), err) && w.ensure_linked(err);
	EXPECT_FALSE(ok);
	EXPECT_NE(err.find("shrug"), std::string::npos) << err;
	EXPECT_NE(err.find("no_such_reaction"), std::string::npos) << err;
}

// P1, V1: a flinch and a heavy flinch on a player start no reaction: the damage and the reaction's hit-stop, detail
// normal (a hit, not armour), and the player keeps control.
TEST(Shrug, LightsOnAPlayerAreDamageAndHitStopOnly) {
	for (const char *r : {"flinch", "heavy_flinch"}) {
		SCOPED_TRACE(r);
		World w = probe_duel(r);
		press(w, P, CMD_SKILL_SE);
		const TakenHit h = hit_on(w, D, 60);
		ASSERT_TRUE(h.landed);
		EXPECT_EQ(h.hit.reaction, -1) << "no reaction";
		EXPECT_EQ(h.hit.detail, HIT_NORMAL) << "a plain hit, not armour";
		EXPECT_EQ(h.hit.value2, reaction_def(w, r).hitstop) << "the reaction's hit-stop stays";
		EXPECT_EQ(h.freeze, reaction_def(w, r).hitstop);
		EXPECT_FALSE(h.ended) << "no reaction to end";
		EXPECT_EQ(actor(w, D).react_phase, RP_NONE);
		EXPECT_EQ(actor(w, D).stats.damage_taken, move_def(w, "probe").damage);
	}
}

// V1: a stagger (a CC skill's) still lands on a player in full.
TEST(Shrug, AStaggerOnAPlayerLands) {
	World w = probe_duel("stagger");
	press(w, P, CMD_SKILL_SE);
	const TakenHit h = hit_on(w, D, 90);
	ASSERT_TRUE(h.landed);
	EXPECT_EQ(h.hit.reaction, reaction_id(w, "stagger"));
	EXPECT_EQ(h.react_len, reaction_def(w, "stagger").control_lost);
	EXPECT_TRUE(h.ended);
}

// P2: a monster heavy (the grunt's overhead, a push stagger) staggers the player for the table's frames and pushes it
// the table's metres (33 frames, 1.0 m).
TEST(Shrug, AMonsterHeavyStaggersAndPushesThePlayer) {
	World w = grunt_world();
	face_off(w, 1.6f);
	press(w, D, CMD_SKILL_E); // grunt_overhead
	const TakenHit h = hit_on(w, P, 150);
	ASSERT_TRUE(h.landed);
	const ReactionDef &rd = reaction_def(w, "push_stagger");
	EXPECT_EQ(h.hit.actor, D);
	EXPECT_EQ(h.hit.move, move_id(w, "grunt_overhead"));
	EXPECT_EQ(h.hit.reaction, reaction_id(w, "push_stagger"));
	EXPECT_EQ(h.hit.detail, HIT_NORMAL);
	EXPECT_EQ(h.react_len, rd.control_lost);
	EXPECT_FLOAT_EQ(h.kb_dist, rd.knockback_m);
	ASSERT_TRUE(h.ended);
	EXPECT_NEAR(dist_xz(h.pos, h.end_pos), rd.knockback_m, 0.05f) << "pushed the table's metres";
}

// P4: a broken guard staggers the game's player (no players_stagger) for the block's break_stagger_frames (30).
TEST(Shrug, ABrokenGuardStaggersThePlayer) {
	World w = grunt_world();
	face_off(w, 1.6f);
	press(w, P, CMD_GUARD);
	steps(w, 40);
	press(w, D, CMD_LIGHT); // grunt_slash
	steps(w, move_def(w, "grunt_slash").first_active() - 1);
	set_stamina(w, P, 5); // the slash costs 13
	const std::vector<Event> ev = step1(w);
	ASSERT_EQ(count(ev, EV_GUARD_BREAK), 1);
	const Event *e = first(ev, EV_GUARD_BREAK);
	const int len = move_def(w, "block").guard.break_stagger_frames;
	EXPECT_EQ(e->actor, P);
	EXPECT_EQ(e->reaction, reaction_id(w, "stagger"));
	EXPECT_EQ(e->value, len);
	EXPECT_EQ(actor(w, P).react_phase, RP_SLIDE);
	EXPECT_EQ(actor(w, P).react_len, len);
	EXPECT_FLOAT_EQ(actor(w, P).kb_dist, reaction_def(w, "stagger").knockback_m) << "and the stagger's push";
	steps(w, e->value2 + len);
	EXPECT_EQ(actor(w, P).react_phase, RP_SLIDE) << "staggered through its last frame";
	steps(w, 1);
	EXPECT_EQ(actor(w, P).react_phase, RP_NONE);
}

// A kind without a shrug list is unchanged: an empty list and none run bit-exact, and the dummy still flinches.
TEST(Shrug, AKindWithoutItIsUnchanged) {
	World none = make_custom_world({}, nullptr, {"player", "dummy"});
	World empty = make_custom_world({}, [](json &a) { a["kinds"]["dummy"]["shrug"] = json::array(); },
			{"player", "dummy"});
	face_off(none, 1.6f);
	face_off(empty, 1.6f);
	const LightHit a = light_on_dummy(none);
	const LightHit b = light_on_dummy(empty);
	ASSERT_TRUE(a.landed);
	EXPECT_EQ(a.hit.reaction, reaction_id(none, "flinch"));
	EXPECT_EQ(b.hit.reaction, a.hit.reaction);
	EXPECT_EQ(none.checksum(), empty.checksum());
}
