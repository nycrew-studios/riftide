// The pose files load, link, and hold the GDD's starting values. The *MatchesGdd
// tests pin M1b's numbers; when a number is tuned on purpose, update it here.
#include "test_util.h"

#include "combat/data.h"

#include <algorithm>
#include <filesystem>
#include <set>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

std::set<std::string> cancel_targets(const World &w, const char *move, int frame) {
	std::set<std::string> out;
	for (const CancelDef &c : move_def(w, move).cancel) {
		if (c.frames.contains(frame)) {
			for (const std::string &n : c.into_names) {
				out.insert(n);
			}
		}
	}
	return out;
}

// The skills a move chains into, and the block (#494: it enters every recovery cancel window, like the dodge;
// the sweeping slash left the keys and the cancel lists).
const std::set<std::string> kSkills = {"gap_closer", "launcher", "guard_break", "spinning_attack", "finisher", "block"};

std::set<std::string> with(std::set<std::string> base, std::initializer_list<const char *> more) {
	for (const char *m : more) {
		base.insert(m);
	}
	return base;
}

// v1: every list that dodges also rolls (the block is #494's, in kSkills); every attack list also casts the three
// spells.
std::set<std::string> evades(std::set<std::string> base) {
	base.insert("roll");
	return base;
}

std::set<std::string> casts(std::set<std::string> base) {
	base.insert({"ember_bolt", "flame_pillar", "searing_channel"});
	return evades(base);
}

} // namespace

namespace {

void data_all_pose_files_load_and_link() {
	World w = make_world();
	// 10 moveset rows (the sweeping slash is gone, #534) + backstep slash + jump (#96) + the grunt's 3 (#209)
	// + the elite grunt's overhead (#214) + the air slash (#294) + the block (#492) + v1's 18: the Bellwarden's 6,
	// the Lamplighter's 2, the Bulwark's 2, the tonic, the Marrow Wretch's 3, the roll and three spells;
	// the wizard's six Astral Cataclysm auto stages + heavy (#816); the wizard's five skills and the double jump (#880);
	// the sword moveset's light_4, recovery slash, air slashes 2-4 and air plunge (#1056); the archer's nine bow moves;
	// #1437's 16 class active skills (5 swordmaster, 5 wizard, 6 archer incl. camouflage); + zzy_sw_l5 & zzy_sw_l6 (#1598);
	// the Assassin's chain of five, heavy and ten skills (#1759); the Spear Warrior's chain of five, heavy, guard and
	// ten skills (#1767); the Assassin's dagger guard (skills_v2 step 3).
	EXPECT_EQ(w.data().moves.size(), 116u);
	// + push_stagger (#297); v1's parried and guard_broken stay in the file, unused by the sim since the block (#492)
	// took v1's guard's place; + stun (#2212)
	EXPECT_EQ(w.data().reactions.reactions.size(), 9u);
	// player, dummy, grunt (#209), grunt_elite (#214); v1: lamplighter, remnant_bulwark, bellwarden and the
	// wretch (v1's three gear kinds are the spawn's loadout since #591), plus wizard (#816), z_archer, z_assassin
	// (#1759) and z_spear (#1767)
	EXPECT_EQ(w.data().kinds.size(), 12u);
	EXPECT_TRUE(w.data().linked);
	EXPECT_EQ(w.state().actor_count, 2);
}

void data_rejects_bad_files() {
	GameData d;
	std::string err;
	json m = json::parse(read_text(poses_path("moves/light_1.json")));

	json typo = m;
	typo["cooldown_frame"] = 3;
	EXPECT_FALSE(load_moves_json(d, typo.dump(), err));
	EXPECT_NE(err.find("unknown key"), std::string::npos) << err;

	json schema = m;
	schema["schema"] = 2;
	EXPECT_FALSE(load_moves_json(d, schema.dump(), err));

	json past = m; // a hitbox one frame past the move's startup + active + recovery
	const int last = m["phases"]["startup"].get<int>() + m["phases"]["active"].get<int>() + m["phases"]["recovery"].get<int>();
	past["hitboxes"][0]["frames"] = json::array({m["hitboxes"][0]["frames"][0].get<int>(), last + 1});
	EXPECT_FALSE(load_moves_json(d, past.dump(), err));
	EXPECT_NE(err.find("past the move's last frame"), std::string::npos) << err;

	json float_frames = m;
	float_frames["phases"]["startup"] = 6.5;
	EXPECT_FALSE(load_moves_json(d, float_frames.dump(), err));

	json negative_margin = m; // #176 review: an arc may not claim less than the blade's sweep plus margin
	negative_margin["hitboxes"][0]["hit_margin"] = -0.1;
	EXPECT_FALSE(load_moves_json(d, negative_margin.dump(), err));
	EXPECT_NE(err.find("must be >= 0"), std::string::npos) << err;

	EXPECT_FALSE(load_moves_json(d, "{ not json", err));
	EXPECT_TRUE(d.moves.empty()) << "a failed load leaves data untouched";
}

void data_indices_do_not_depend_on_load_order() {
	World a = make_world();
	World b;
	std::string err;
	// Load moves in reverse order.
	std::vector<std::string> names;
	for (const auto &f : std::filesystem::directory_iterator(poses_path("moves"))) {
		if (f.path().extension() == ".json") {
			names.push_back(f.path().filename().string());
		}
	}
	std::sort(names.rbegin(), names.rend());
	for (const std::string &n : names) {
		ASSERT_TRUE(b.load_moves(read_text(poses_path("moves/" + n)), err)) << err;
	}
	ASSERT_TRUE(b.load_reactions(read_text(poses_path("reactions.json")), err));
	ASSERT_TRUE(b.load_actors(read_text(poses_path("actors.json")), err));
	ASSERT_TRUE(b.load_arena(read_text(poses_path("arena.json")), err));
	ASSERT_GE(b.spawn("player"), 0);
	ASSERT_GE(b.spawn("dummy"), 0);
	for (size_t i = 0; i < a.data().moves.size(); ++i) {
		EXPECT_EQ(a.data().moves[i].name, b.data().moves[i].name);
	}
	EXPECT_EQ(a.checksum(), b.checksum());
}

} // namespace

// Every poses/ file loads and links, bad files are refused, and indices do not depend on the load order.
TEST(Data, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("Data.AllPoseFilesLoadAndLink");
		data_all_pose_files_load_and_link();
	}
	{
		SCOPED_TRACE("Data.RejectsBadFiles");
		data_rejects_bad_files();
	}
	{
		SCOPED_TRACE("Data.IndicesDoNotDependOnLoadOrder");
		data_indices_do_not_depend_on_load_order();
	}
}

TEST(Data, MovesetMatchesGdd) {
	World w = make_world();
	struct Row {
		const char *move;
		int startup, active, recovery, damage;
		const char *reaction;
		int cooldown;
	};
	const Row rows[] = {
			// New World Sword & Shield grounded moveset (2026-11-23 rebuild; the lights, the dodge and since #2040 the
			// Q/E/R skills from the Rig v2 sandbox, #2039, authored for the tempo) + legacy reference moves.
			{"light_1", 11, 4, 25, 42, "flinch", 0},
			{"light_2", 11, 4, 25, 48, "flinch", 0},
			{"light_3", 22, 4, 13, 75, "heavy_flinch", 0},
			{"light_4", 6, 3, 25, 90, "heavy_flinch", 0},
			{"recovery_slash", 8, 3, 37, 40, "flinch", 0},
			{"air_slash", 7, 3, 34, 60, "flinch", 0},
			{"air_slash_2", 7, 8, 33, 60, "flinch", 0},
			{"air_plunge", 8, 8, 45, 100, "heavy_flinch", 0},
			{"heavy", 14, 4, 24, 100, "heavy_flinch", 0},
			{"gap_closer", 12, 6, 17, 65, "heavy_flinch", 360}, // the Rig v2 sandbox's frames (#2040); #2212 reactions
			{"launcher", 16, 6, 24, 55, "stun", 600},
			{"guard_break", 16, 4, 18, 55, "stun", 540},
			{"spinning_attack", 14, 62, 21, 20, "flinch", 600}, // four strikes of 20 (#2040)
			{"finisher", 15, 6, 24, 126, "heavy_flinch", 840}, // the skill standard's damage caps (#2212)
			{"zzz_sw_judgement", 16, 6, 24, 24, "stagger", 960},
			{"dodge", 4, 17, 14, 0, "", 0}, // the Rig v2 roll (#2039)
			{"backstep_slash", 10, 4, 14, 42, "flinch", 0},
	};
	// The Cascadeur sword skills that wind up through a hit: Shield Rush (f1-16), Guard Break and Sovereign Judgement
	// (f1-18) have grit against staggers (#2148); the Finisher's flinch armour is gone (#2212: a player shrugs flinches).
	const std::set<std::string> armored = {"launcher", "guard_break", "zzz_sw_judgement"};
	for (const Row &r : rows) {
		SCOPED_TRACE(r.move);
		const MoveDef &m = move_def(w, r.move);
		EXPECT_EQ(m.startup, r.startup);
		EXPECT_EQ(m.active, r.active);
		EXPECT_EQ(m.recovery, r.recovery);
		EXPECT_EQ(m.damage, r.damage);
		EXPECT_EQ(m.reaction_name, r.reaction);
		EXPECT_EQ(m.cooldown_frames, r.cooldown);
		EXPECT_EQ(m.armor.empty(), armored.count(r.move) == 0) << "super armor only where the GDD table lists it";
		// Hitboxes are live exactly in the active frames.
		for (const HitboxDef &h : m.hitboxes) {
			EXPECT_GE(h.frames.first, m.first_active());
			EXPECT_LE(h.frames.last, m.last_active());
		}
	}
	// "Cancels into" column (cancel system v2, #68). The sword lights (#1056) open two windows after
	// their active frames: the dodge, the roll and the block first, then the next light and the five sword
	// skills (no heavy); Light 4 loops to Light 1 only. The skills open the same two windows: the defensive
	// moves first, then Light 1, the jump, the backstep slash, every other skill and the spells (no parked heavy since
	// P2a, #1942: the heavies left every cancel list).
	const std::set<std::string> defensive = {"dodge", "roll", "block"};
	const std::set<std::string> sword_skills = {"gap_closer", "launcher", "guard_break", "spinning_attack", "finisher"};
	auto then = [&](const char *next, bool skills) {
		std::set<std::string> out = with(defensive, {next});
		if (skills) {
			out.insert(sword_skills.begin(), sword_skills.end());
			out = casts(out);
		}
		return out;
	};
	const std::set<std::string> light_1 = {"light_1", "backstep_slash"};
	auto skills_but = [&](const char *self, std::initializer_list<const char *> more) {
		std::set<std::string> out = with(kSkills, more);
		out.erase(self);
		out.insert(light_1.begin(), light_1.end());
		out.insert("dodge");
		return casts(out);
	};
	struct Chain {
		const char *move;
		int guard_from, next_from; // the defensive window's and the next light's first frames
		const char *next;
		bool skills; // the second window also opens the sword skills and spells
	};
	const Chain chains[] = {
			{"light_4", 10, 18, "zzy_sw_l5", true},
			{"zzy_sw_l5", 13, 18, "zzy_sw_l6", true},
			{"zzy_sw_l6", 18, 24, "light_1", true},
			{"recovery_slash", 12, 40, "light_1", true},
	};
	for (const Chain &c : chains) {
		SCOPED_TRACE(c.move);
		const MoveDef &m = move_def(w, c.move);
		EXPECT_EQ(c.guard_from, m.last_active() + 1) << "the dodge from the first recovery frame";
		EXPECT_TRUE(cancel_targets(w, c.move, m.last_active()).empty()) << "no cancel in active frames";
		EXPECT_EQ(cancel_targets(w, c.move, c.guard_from), defensive);
		EXPECT_EQ(cancel_targets(w, c.move, c.next_from - 1), defensive);
		EXPECT_EQ(cancel_targets(w, c.move, c.next_from), then(c.next, c.skills));
		EXPECT_EQ(cancel_targets(w, c.move, m.total()), then(c.next, c.skills)) << "both windows run to the last frame";
	}
	// The Rig v2 lights (#2039): the dodge and the roll on every frame, the block from block_from, the next light only
	// on its chain frames (chain_s to the clip's end), the skills from there to the last frame, and light_1 again over
	// the _rec tail (light_3 has none: its one window opens light_1 and the skills).
	struct RigLight {
		const char *move;
		int block_from, chain_from, chain_to, restart_from;
		const char *next;
	};
	const RigLight lights[] = {{"light_1", 11, 18, 19, 27, "light_2"}, {"light_2", 11, 18, 19, 27, "light_3"},
			{"light_3", 27, 33, 39, 33, "light_1"}};
	const std::set<std::string> evade = {"dodge", "roll"};
	// Since the sword player's clean slate (#2062) the lights open only its three skills (a skill bar's equipped tree
	// skills ride on them: skill_bar_cancels), no spells.
	auto light_then = [&](const char *next) {
		return with(defensive, {next, "gap_closer", "guard_break", "spinning_attack"});
	};
	for (const RigLight &l : lights) {
		SCOPED_TRACE(l.move);
		const MoveDef &m = move_def(w, l.move);
		EXPECT_EQ(cancel_targets(w, l.move, 1), evade) << "dodge and roll from frame 1 (roll_cancel_s 0)";
		EXPECT_EQ(cancel_targets(w, l.move, l.block_from - 1), evade);
		EXPECT_EQ(cancel_targets(w, l.move, l.block_from), defensive);
		EXPECT_EQ(cancel_targets(w, l.move, l.chain_from - 1), defensive);
		EXPECT_EQ(cancel_targets(w, l.move, l.chain_from), light_then(l.next));
		EXPECT_EQ(cancel_targets(w, l.move, l.chain_to), light_then(l.next));
		if (l.chain_to < m.total()) {
			std::set<std::string> skills_only = light_then(l.next);
			skills_only.erase(l.next);
			EXPECT_EQ(cancel_targets(w, l.move, l.chain_to + 1), skills_only) << "the tail: no next light";
			EXPECT_EQ(cancel_targets(w, l.move, l.restart_from - 1), skills_only);
		}
		EXPECT_EQ(cancel_targets(w, l.move, l.restart_from), light_then("light_1"));
		EXPECT_EQ(cancel_targets(w, l.move, m.total()), light_then("light_1")) << "every window runs to the last frame";
	}
	EXPECT_EQ(cancel_targets(w, "backstep_slash", 15), casts(with(kSkills, {"light_2", "dodge"})));
	EXPECT_EQ(cancel_targets(w, "heavy", 19), skills_but("heavy", {}));
	EXPECT_EQ(cancel_targets(w, "heavy", 15), (std::set<std::string>{})) << "no cancel in active frames";
	EXPECT_EQ(cancel_targets(w, "heavy", 1), evades({"dodge"})) << "feint";
	const struct {
		const char *skill;
		int guard_from;
		int next_from;
	} skill_next[] = {{"launcher", 23, 27}, {"finisher", 24, 28}};
	for (const auto &s : skill_next) {
		SCOPED_TRACE(s.skill);
		const MoveDef &m = move_def(w, s.skill);
		EXPECT_TRUE(cancel_targets(w, s.skill, m.last_active()).empty());
		EXPECT_EQ(cancel_targets(w, s.skill, s.guard_from), defensive);
		EXPECT_EQ(cancel_targets(w, s.skill, s.next_from - 1), defensive);
		EXPECT_EQ(cancel_targets(w, s.skill, s.next_from), skills_but(s.skill, {"jump"}));
		EXPECT_EQ(cancel_targets(w, s.skill, m.total()), skills_but(s.skill, {"jump"}));
	}
	// The dodge returns to the sword player's light_1, its block and its three skills only since the clean slate
	// (#2062): the other classes' attacks left its cancel lists with it.
	const std::set<std::string> from_dodge = {"light_1", "block", "gap_closer", "guard_break", "spinning_attack"};
	// The dodge is the Rig v2 sandbox's roll (#2039) on 35 frames: 4 / 17 / 14; both its windows run from frame 30
	// (ROLL_RUNOUT_S) to its last.
	const MoveDef &dodge = move_def(w, "dodge");
	EXPECT_EQ(dodge.total(), 35);
	EXPECT_EQ(cancel_targets(w, "dodge", 30), from_dodge);
	EXPECT_EQ(cancel_targets(w, "dodge", dodge.total()), from_dodge);
	EXPECT_TRUE(cancel_targets(w, "dodge", 29).empty()) << "any attack from frame 30 (#498, #2039)";
	// Dodge: i-frames 5-29, 25 stamina, walk out from frame 30 (the roll has stopped by frame 25).
	EXPECT_EQ(dodge.invulnerable.first, 5);
	EXPECT_EQ(dodge.invulnerable.last, 29);
	EXPECT_EQ(dodge.move_cancel, 30);
	EXPECT_FLOAT_EQ(dodge.stamina_cost, 25.0f);
}

TEST(Data, ChargeTableMatchesGdd) {
	World w = make_world();
	const ChargeDef &c = move_def(w, "heavy").charge;
	ASSERT_TRUE(c.enabled);
	ASSERT_EQ(c.levels.size(), 3u);
	EXPECT_EQ(c.levels[0].hold_frames, 0);
	EXPECT_EQ(c.levels[1].hold_frames, 15);
	EXPECT_EQ(c.levels[2].hold_frames, 30);
	EXPECT_FLOAT_EQ(c.levels[0].damage_mult, 1.0f);
	EXPECT_FLOAT_EQ(c.levels[1].damage_mult, 1.6f);
	EXPECT_FLOAT_EQ(c.levels[2].damage_mult, 2.5f);
	EXPECT_EQ(c.levels[0].hitstop, 4) << "mid class (#378)";
	EXPECT_EQ(c.levels[1].hitstop, 5) << "big class (#378)";
	EXPECT_EQ(c.levels[2].hitstop, 5) << "big class (#378)";
	EXPECT_EQ(c.levels[0].reaction_name, "heavy_flinch");
	EXPECT_EQ(c.levels[1].reaction_name, "stagger");
	EXPECT_EQ(c.levels[2].reaction_name, "knockdown");
	EXPECT_EQ(c.max_hold_frames, 45) << "auto-release 15 frames past full";
}

TEST(Data, ReactionsMatchGdd) {
	World w = make_world();
	// The sword moveset's pushes (#1056): its follow-ups advance little, so the flinches push 0.1 m and 0.15 m.
	EXPECT_FLOAT_EQ(reaction_def(w, "flinch").knockback_m, 0.1f);
	EXPECT_EQ(reaction_def(w, "flinch").control_lost, 16) << "2026-12-03 (was 12): monsters flinch more";
	EXPECT_EQ(reaction_def(w, "flinch").knockback_frames, 5);
	EXPECT_EQ(reaction_def(w, "heavy_flinch").knockback_frames, 8);
	EXPECT_EQ(reaction_def(w, "stagger").knockback_frames, 6);
	EXPECT_FLOAT_EQ(reaction_def(w, "heavy_flinch").knockback_m, 0.15f);
	EXPECT_EQ(reaction_def(w, "heavy_flinch").control_lost, 26) << "2026-12-03 (was 20)";
	EXPECT_FLOAT_EQ(reaction_def(w, "stagger").knockback_m, 1.5f) << "#2212 (was 0.5): New World's CC pushes 1.5-4 m";
	EXPECT_EQ(reaction_def(w, "stagger").control_lost, 40) << "the one rule set (#587, 2026-11-10; was 120)";
	// Launch (the swordsman rework, 2026-11-14; #1056 had 2.35 m and 26 frames): 1.85 m up, 30 frames at the
	// apex for the air hits, 0.1 m back, its get-up open to a hit.
	EXPECT_FLOAT_EQ(reaction_def(w, "launch").launch_height_m, 1.85f);
	EXPECT_EQ(reaction_def(w, "launch").apex_hold_frames, 30);
	EXPECT_FLOAT_EQ(reaction_def(w, "launch").knockback_m, 0.1f);
	EXPECT_FALSE(reaction_def(w, "launch").getup_invulnerable);
	EXPECT_FLOAT_EQ(w.data().arena.gravity, 9.81f);
	// Knockdown (#426): a short drop, 12 frames to the ground, 0.5 m high, 1.5 m back.
	EXPECT_FLOAT_EQ(reaction_def(w, "knockdown").knockback_m, 1.5f);
	EXPECT_EQ(reaction_def(w, "knockdown").arc_frames, 12);
	EXPECT_FLOAT_EQ(reaction_def(w, "knockdown").arc_height_m, 0.5f);
	EXPECT_EQ(reaction_def(w, "knockdown").bounces, 1);
	EXPECT_EQ(reaction_def(w, "knockdown").down_frames, 20); // #587 (was 60)
	EXPECT_EQ(reaction_def(w, "knockdown").getup_frames, 24);
	EXPECT_TRUE(reaction_def(w, "knockdown").getup_invulnerable);
	EXPECT_EQ(w.data().reactions.juggle.max_lift_hits, 3);
	EXPECT_FLOAT_EQ(w.data().reactions.juggle.lift_mps, 1.6f); // #1056
}

TEST(Data, ActorsMatchGddAndKickoff) {
	World w = make_world();
	const ActorKindDef &p = w.data().kinds[w.data().find_kind("player")];
	EXPECT_FLOAT_EQ(p.stamina_max, 100.0f);
	EXPECT_FLOAT_EQ(p.stamina_regen_per_s, 40.0f);
	EXPECT_EQ(p.stamina_regen_delay, 36);
	EXPECT_EQ(p.buffer_frames, 10);
	EXPECT_EQ(p.chord_frames, 2);
	EXPECT_EQ(p.double_tap_frames, 12);
	EXPECT_FLOAT_EQ(p.run_speed, 4.43f); // #155; the 9CG run's since #2059 (the Rig v2 sandbox's 5.2 before)
	EXPECT_FLOAT_EQ(p.accel_mps2, 38.0f);
	EXPECT_FLOAT_EQ(p.decel_mps2, 48.0f);
	EXPECT_FLOAT_EQ(p.hurt_radius, 0.45f); // #25: covers the body
	EXPECT_FLOAT_EQ(p.push_radius, 0.35f); // #25: body collision keeps the old spacing
	EXPECT_FLOAT_EQ(p.hurt_height, 1.8f);
	const ActorKindDef &d = w.data().kinds[w.data().find_kind("dummy")];
	EXPECT_TRUE(d.infinite_hp);
	EXPECT_FLOAT_EQ(d.spawn_x, 0.0f);
	EXPECT_FLOAT_EQ(d.spawn_z, -4.0f);
}

TEST(Data, ArenaMatchesScene) {
	World w = make_world();
	EXPECT_FLOAT_EQ(w.data().arena.ring_radius, 18.0f); // 9.5 until the look pass (#39, #56)
	ASSERT_EQ(w.data().arena.pillars.size(), 2u);
	EXPECT_FLOAT_EQ(w.data().arena.pillars[0].x, 6.0f);
	EXPECT_FLOAT_EQ(w.data().arena.pillars[0].z, -6.0f);
	EXPECT_FLOAT_EQ(w.data().arena.pillars[1].x, -6.0f);
	EXPECT_FLOAT_EQ(w.data().arena.pillars[1].z, 6.0f);
	EXPECT_FLOAT_EQ(w.data().arena.pillars[0].radius, 0.55f);
}

TEST(Data, LinkReportsDanglingNames) {
	World w;
	std::string err;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	json m = json::parse(read_text(poses_path("moves/light_1.json")));
	m["cancel"][0]["into"].push_back("no_such_move");
	ASSERT_TRUE(w.load_moves(m.dump(), err)) << err; // parses; the name is checked at link
	EXPECT_FALSE(w.ensure_linked(err));
	EXPECT_NE(err.find("no_such_move"), std::string::npos) << err;
	EXPECT_EQ(w.spawn("player"), -1);
}

// #239: a move may deal damage with "reaction": null when it names its own
// hitstop (the grunt's slash: damage and hit-stop, never interrupts); with
// neither a reaction nor a hitstop, link refuses it.
TEST(Data, DamageWithoutAReactionNeedsAHitstop) {
	json m = json::parse(read_text(poses_path("moves/light_1.json")));
	ASSERT_GT(m["damage"].get<int>(), 0);
	m["reaction"] = nullptr;
	m["hitstop"] = 3;
	{
		World w;
		std::string err;
		ASSERT_TRUE(load_authored_poses(w, err)) << err;
		ASSERT_TRUE(w.load_moves(m.dump(), err)) << err;
		EXPECT_TRUE(w.ensure_linked(err)) << err;
		EXPECT_EQ(move_def(w, "light_1").reaction, -1);
		EXPECT_EQ(move_def(w, "light_1").hitstop, 3);
	}
	m["hitstop"] = nullptr;
	{
		World w;
		std::string err;
		ASSERT_TRUE(load_authored_poses(w, err)) << err;
		ASSERT_TRUE(w.load_moves(m.dump(), err)) << err; // parses; checked at link
		EXPECT_FALSE(w.ensure_linked(err));
		EXPECT_NE(err.find("has hitboxes but neither hitstop nor reaction"), std::string::npos) << err;
	}
	// The real data: the grunt's slash is such a move.
	World w = make_world({"player", "grunt"});
	EXPECT_EQ(move_def(w, "grunt_slash").reaction, -1);
	EXPECT_GT(move_def(w, "grunt_slash").damage, 0);
	EXPECT_EQ(move_def(w, "grunt_slash").hitstop, 3);
}

// #440: a hitbox's optional "reaction" names a reaction; an unknown name fails
// at link with the hitbox's path, a non-string at parse.
TEST(Data, HitboxReactionIsOptionalAndResolvedAtLink) {
	json m = json::parse(read_text(poses_path("moves/light_1.json")));
	ASSERT_FALSE(m["hitboxes"][0].contains("reaction"));
	{
		World w = make_world();
		EXPECT_EQ(move_def(w, "light_1").hitboxes[0].reaction, -1);
	}
	m["hitboxes"][0]["reaction"] = "knockdown";
	{
		World w;
		std::string err;
		ASSERT_TRUE(load_authored_poses(w, err)) << err;
		ASSERT_TRUE(w.load_moves(m.dump(), err)) << err;
		ASSERT_TRUE(w.ensure_linked(err)) << err;
		EXPECT_EQ(move_def(w, "light_1").hitboxes[0].reaction, reaction_id(w, "knockdown"));
	}
	m["hitboxes"][0]["reaction"] = "no_such_reaction";
	{
		World w;
		std::string err;
		ASSERT_TRUE(load_authored_poses(w, err)) << err;
		ASSERT_TRUE(w.load_moves(m.dump(), err)) << err; // parses; the name is checked at link
		EXPECT_FALSE(w.ensure_linked(err));
		EXPECT_NE(err.find("move light_1 hitboxes[0] names unknown reaction \"no_such_reaction\""), std::string::npos)
				<< err;
	}
	m["hitboxes"][0]["reaction"] = 3;
	GameData d;
	std::string err;
	EXPECT_FALSE(load_moves_json(d, m.dump(), err));
	EXPECT_NE(err.find("hitboxes[0]"), std::string::npos) << err;
	EXPECT_NE(err.find("reaction"), std::string::npos) << err;
}
