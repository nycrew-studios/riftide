// Bot players (#1014, bots.h): poses/raid.json's bots block, set_bot's refusals, the reaction delay, no sight through
// rock, the three duel scripts (game/tests/scripts/bot_duel_*.json) and a rewind of the bots' own state. The raid loop
// (#1015, bots_raid.cpp): bot_raid_loop.json, bot_vs_bot.json, leaving on time, the standing distances' checks, the
// duels' checksums kept, and a rewind mid-raid. Skills and the wizard bot (#1016, bots_cast.cpp): the new keys,
// bot_skills_hard.json, bot_wizard_duel.json, the aim error by level, the older scripts' cast tail kept out, and a
// rewind mid-duel.
#include "combat/replay.h"
#include "combat/world.h"

#include "repo_dir.h"
#include "script_checks.h"
#include "test_util.h"

#include <gtest/gtest.h>

#include <cmath>
#include <functional>
#include <iterator>
#include <string>
#include <utility>
#include <vector>

namespace {

using namespace combat;
using namespace combat::test;

constexpr int kBot = 1; // the scripts' bot: actor 1, player slot 1

struct BotRun {
	World w;
	Script s;
	std::vector<Event> ev;
};

// A script from its JSON on game/tests/levels/raid_test.json, spawned (not stepped).
void start(BotRun &r, const json &script) {
	std::string err;
	ASSERT_TRUE(parse_script(script.dump(), r.s, err)) << err;
	ASSERT_TRUE(load_real_poses(r.w, err)) << err;
	ASSERT_TRUE(load_script_level(r.w, r.s, repo_dir::repo(), err)) << err;
	ASSERT_TRUE(spawn_script(r.w, r.s, err)) << err;
}

void step_to(BotRun &r, uint64_t end) {
	while (r.w.tick() < end) {
		apply_script_tick(r.w, r.s, r.w.tick() + 1);
		ASSERT_TRUE(r.w.step()) << r.w.last_error();
		std::vector<Event> e = r.w.drain_events();
		r.ev.insert(r.ev.end(), e.begin(), e.end());
	}
}

// Two players: actor 0 on squad 1 (scripted), actor 1 on squad 2 a bot of `level`, with raid.json overrides.
json duel(const std::string &level, json at0, json at1, const json &tuning, const json &inputs) {
	json s = {{"level", "game/tests/levels/raid_test.json"}, {"ticks", 1}};
	s["spawn"] = json::array({{{"kind", "player"}, {"team", 1}, {"at", at0}},
			{{"kind", "player"}, {"team", 2}, {"at", at1}, {"bot", level}}});
	if (!tuning.is_null()) {
		s["tuning"] = json{{"raid", {{"bots", tuning}}}};
	}
	s["inputs"] = inputs;
	return s;
}

struct Counts {
	int blocks = 0;
	int parries = 0;
	int broken = 0;
	int dodges = 0;
	int evades = 0;
	int hits_taken = 0;
};

Counts count(const World &w, const std::vector<Event> &ev, int bot) {
	Counts c;
	const int dodge = move_id(w, "dodge");
	for (const Event &e : ev) {
		c.blocks += e.type == EV_BLOCKED && e.actor == bot;
		c.parries += e.type == EV_PARRIED && e.actor == bot;
		c.broken += e.type == EV_GUARD_BREAK && e.actor == bot;
		c.dodges += e.type == EV_MOVE_START && e.actor == bot && e.move == dodge;
		c.evades += e.type == EV_EVADE && e.actor == bot;
		c.hits_taken += e.type == EV_HIT && e.other == bot;
	}
	return c;
}

const Event *first_start(const std::vector<Event> &ev, int actor, int move) {
	for (const Event &e : ev) {
		if (e.type == EV_MOVE_START && e.actor == actor && e.move == move) {
			return &e;
		}
	}
	return nullptr;
}

} // namespace

namespace {

void bots_the_block_loads_the_accepted_levels() {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	const BotsDef &d = w.bots_data();
	ASSERT_TRUE(d.loaded);
	// docs/research/bot-players.md 3.3, accepted on #998 (2026-11-14).
	const int reaction[] = {24, 15, 12}, block[] = {250, 500, 750}, dodge[] = {100, 250, 400};
	const int every[] = {45, 25, 15}, drop[] = {500, 250, 100}, punish[] = {0, 300, 700};
	for (int l = 0; l < BOT_LEVEL_COUNT; ++l) {
		const BotLevelDef &lv = d.levels[l];
		EXPECT_EQ(lv.reaction_ticks, reaction[l]) << bot_level_name(l);
		EXPECT_EQ(lv.block_permille, block[l]);
		EXPECT_EQ(lv.dodge_permille, dodge[l]);
		EXPECT_EQ(lv.attack_every_ticks, every[l]);
		EXPECT_EQ(lv.chain_drop_permille, drop[l]);
		EXPECT_EQ(lv.punish_permille, punish[l]);
		EXPECT_EQ(lv.finish_downed, l != BOT_EASY);
	}
	EXPECT_EQ(bot_level_from_name("normal"), BOT_NORMAL);
	EXPECT_EQ(bot_level_from_name("nightmare"), -1);

	// Unknown keys, a missing level and a permille out of range are refused by name; an override reaches the block.
	const json raid = json::parse(read_text(poses_path("raid.json")));
	for (const auto &[patch, want] : std::vector<std::pair<std::function<void(json &)>, std::string>>{
				 {[](json &b) { b["telepathy_m"] = 1; }, "raid.bots: unknown key \"telepathy_m\""},
				 {[](json &b) { b["parry_lead_ticks"] = 4; }, "raid.bots: unknown key \"parry_lead_ticks\""}, // P2a
				 {[](json &b) { b["levels"]["hard"]["parry_permille"] = 400; }, "raid.bots.levels.hard: unknown key"},
				 {[](json &b) { b["levels"].erase("hard"); }, "raid.bots.levels: missing \"hard\""},
				 {[](json &b) { b["levels"]["easy"]["block_permille"] = 1001; }, "raid.bots.levels.easy.block_permille"},
				 {[](json &b) { b["levels"]["normal"]["wallhack"] = true; }, "raid.bots.levels.normal: unknown key"},
				 {[](json &b) { b.erase("sight_m"); }, "raid.bots.sight_m"},
		 }) {
		json bad = raid;
		patch(bad["bots"]);
		World x;
		EXPECT_FALSE(x.load_raid(bad.dump(), err)) << want;
		EXPECT_EQ(err.rfind(want, 0), 0u) << err;
	}
	ASSERT_TRUE(w.load_raid_overrides(R"({"raid": {"bots": {"levels": {"hard": {"reaction_ticks": 30}}}}})", err)) << err;
	EXPECT_EQ(w.bots_data().levels[BOT_HARD].reaction_ticks, 30);
}

// Where it stands to take or tear must be inside the raid's reach; the new keys are refused out of range.
void bot_raid_standing_distances_are_checked() {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_FALSE(w.load_raid_overrides(R"({"raid": {"bots": {"loot_stand_m": 3}}})", err));
	EXPECT_NE(err.find("loot_stand_m"), std::string::npos) << err;
	EXPECT_FALSE(w.load_raid_overrides(R"({"raid": {"bots": {"seam_stand_m": 2}}})", err));
	EXPECT_NE(err.find("seam_stand_m"), std::string::npos) << err;
	EXPECT_FALSE(w.load_raid_overrides(R"({"raid": {"bots": {"loot_every_ticks": 0}}})", err));
	EXPECT_TRUE(w.load_raid_overrides(R"({"raid": {"bots": {"loot_stand_m": 2}}})", err)) << err;
}

void bot_cast_the_block_loads_the_skills_and_the_caster() {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	const BotsDef &d = w.bots_data();
	const Real aim[] = {12, 6, Real(2.5)}; // docs/research/bot-players.md 3.3
	for (int l = 0; l < BOT_LEVEL_COUNT; ++l) {
		EXPECT_EQ(d.levels[l].aim_error_deg, aim[l]) << bot_level_name(l);
	}
	EXPECT_EQ(d.levels[BOT_EASY].skill_permille, 0) << "easy uses no skills";
	EXPECT_EQ(d.levels[BOT_EASY].break_guard_permille + d.levels[BOT_NORMAL].break_guard_permille, 0) << "hard only";
	EXPECT_EQ(d.levels[BOT_EASY].close_gap_permille + d.levels[BOT_NORMAL].close_gap_permille, 0) << "hard only";
	EXPECT_GT(d.levels[BOT_HARD].break_guard_permille, 0);
	EXPECT_GT(d.levels[BOT_HARD].close_gap_permille, 0);
	EXPECT_LT(d.keep_min_m, d.keep_max_m);
	EXPECT_LT(d.blink_m, d.keep_min_m);
	EXPECT_GT(d.cast_weight[CMD_LIGHT], 0);
	EXPECT_EQ(d.cast_weight[CMD_SKILL_R], 0) << "skills weigh by level, not as casts";

	const json raid = json::parse(read_text(poses_path("raid.json")));
	for (const auto &[patch, want] : std::vector<std::pair<std::function<void(json &)>, std::string>>{
				 {[](json &b) { b["levels"]["hard"]["skills"]["SKILL_SQ"] = 5; }, "raid.bots.levels.hard.skills: unknown key \"SKILL_SQ\""},
				 {[](json &b) { b["levels"]["normal"]["skills"].erase("SKILL_R"); }, "raid.bots.levels.normal.skills.SKILL_R"},
				 {[](json &b) { b["cast_range_m"]["SKILL_SQ"] = 5; }, "raid.bots.cast_range_m: unknown key \"SKILL_SQ\""},
				 {[](json &b) { b["cast_range_m"].erase("SKILL_Q"); }, "raid.bots.cast_range_m.SKILL_Q"},
				 {[](json &b) { b["casts"]["SKILL_E"] = 5; }, "raid.bots.casts: unknown key \"SKILL_E\""},
				 {[](json &b) { b["cast_range_m"].erase("SPELL_2"); }, "raid.bots.cast_range_m.SPELL_2"},
				 {[](json &b) { b["keep_max_m"] = 2; }, "raid.bots.keep_max_m: must be at least keep_min_m"},
				 {[](json &b) { b["gap_m"] = 1; }, "raid.bots.gap_m: must be at least reach_m"},
				 {[](json &b) { b["levels"]["easy"]["aim_error_deg"] = -1; }, "raid.bots.levels.easy.aim_error_deg"},
		 }) {
		json bad = raid;
		patch(bad["bots"]);
		World x;
		EXPECT_FALSE(x.load_raid(bad.dump(), err)) << want;
		EXPECT_EQ(err.rfind(want, 0), 0u) << err;
	}
	ASSERT_TRUE(w.load_raid_overrides(R"({"raid": {"bots": {"levels": {"hard": {"skills": {"SKILL_R": 0}}}, "casts": {"SPELL_3": 0}}}})", err)) << err;
	EXPECT_EQ(w.bots_data().levels[BOT_HARD].skills[2], 0) << "SKILL_R: kBotSkillCommands is Q, E, R";
	EXPECT_EQ(w.bots_data().cast_weight[CMD_SPELL_3], 0);
}

} // namespace

// raid.json's bots block: the levels, the raid loop's distances and the skills and caster, each checked at load.
TEST(Bots, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("Bots.TheBlockLoadsTheAcceptedLevels");
		bots_the_block_loads_the_accepted_levels();
	}
	{
		SCOPED_TRACE("BotRaid.StandingDistancesAreChecked");
		bot_raid_standing_distances_are_checked();
	}
	{
		SCOPED_TRACE("BotCast.TheBlockLoadsTheSkillsAndTheCaster");
		bot_cast_the_block_loads_the_skills_and_the_caster();
	}
}

TEST(Bots, SetBotTakesOnlyALivePlayer) {
	BotRun r;
	start(r, duel("normal", {0, 0, 180}, {0, 3, 0}, nullptr, json::array()));
	EXPECT_TRUE(r.w.is_bot(kBot));
	EXPECT_FALSE(r.w.is_bot(0));
	EXPECT_EQ(r.w.bots_state().ever, 1);
	const int grunt = r.w.spawn("grunt");
	ASSERT_GE(grunt, 0);
	EXPECT_FALSE(r.w.set_bot(grunt, BOT_EASY)) << "a monster keeps its brain";
	EXPECT_FALSE(r.w.set_bot(0, BOT_LEVEL_COUNT));
	EXPECT_FALSE(r.w.set_bot(0, -1));
	EXPECT_FALSE(r.w.set_bot(kMaxActors, BOT_EASY));
	EXPECT_TRUE(r.w.set_bot(0, BOT_HARD));

	// A script with a bot that is not a player kind is refused by name.
	Script s;
	std::string err;
	EXPECT_FALSE(parse_script(R"({"spawn": [{"kind": "player", "bot": "nightmare"}]})", s, err));
	EXPECT_NE(err.find("\"bot\" must be a level"), std::string::npos) << err;
}

// The bot answers an attack only from its start + reaction_ticks: the grunt's overhead (36 windup frames, bound to
// the scripted player's E; the sword's charged heavy until P1a, #1940) against a bot that always dodges. Its answer
// is rolled on exactly that tick, never before, and nothing starts before it; the dodge itself waits to land the chop
// in its i-frames.
TEST(Bots, NoAnswerBeforeTheReactionDelay) {
	for (const int reaction : {12, 30}) {
		BotRun r;
		const json tuning = {{"levels", {{"hard", {{"reaction_ticks", reaction}, {"block_permille", 0}, {"dodge_permille", 1000}, {"whiff_permille", 0}, {"skill_permille", 0}, {"attack_every_ticks", 3600}}}}}};
		const json inputs = json::array({{{"tick", 10}, {"actor", 0}, {"commands", {"SKILL_E"}}}});
		json script = duel("hard", {0, 0, 180}, {0, 1.5, 0}, tuning, inputs);
		script["bind"] = {{"player", {{"SKILL_E", "grunt_overhead"}}}};
		start(r, script);
		const BotPlayer &b = r.w.bots_state().players[r.w.state().actors[kBot].player_slot];
		const uint64_t attack_tick = 10;
		for (uint64_t t = 1; t <= 120; ++t) {
			step_to(r, t);
			if (t < attack_tick + reaction) {
				EXPECT_EQ(b.answer, BOT_ANSWER_NONE) << "tick " << t;
			} else if (t == attack_tick + reaction) {
				EXPECT_TRUE(b.answer == BOT_ANSWER_DODGE_LEFT || b.answer == BOT_ANSWER_DODGE_RIGHT) << b.answer;
			}
		}
		const int overhead = move_id(r.w, "grunt_overhead");
		const Event *attack = first_start(r.ev, 0, overhead);
		const Event *dodge = first_start(r.ev, kBot, move_id(r.w, "dodge"));
		ASSERT_NE(attack, nullptr);
		EXPECT_EQ(attack->tick, attack_tick);
		ASSERT_NE(dodge, nullptr) << reaction;
		EXPECT_GT(dodge->tick, attack_tick + reaction) << "timed to the chop";
		for (const Event &e : r.ev) {
			const bool early = e.type == EV_MOVE_START && e.actor == kBot && e.tick < attack_tick + reaction;
			EXPECT_FALSE(early) << "tick " << e.tick << " move " << e.move;
		}
	}
}

// Behind the wall between raid_test.json's rooms the opponent is never a target, however long it stands there (18 m
// off, in sight and in the view cone, beyond hear_m: the grunts it wakes fight it unheard); the same distance in the
// open, it is.
TEST(Bots, NeverATargetBehindRockItHasNotSeen) {
	for (const bool walled : {true, false}) {
		BotRun r;
		const json opp = walled ? json{-15, -30, 180} : json{-15, -12, 180};
		const Real bot_z = walled ? Real(-12) : Real(6);
		start(r, duel("hard", opp, {-15, bot_z, 0}, nullptr, json::array()));
		const BotPlayer &b = r.w.bots_state().players[r.w.state().actors[kBot].player_slot];
		bool targeted = false;
		for (uint64_t t = 1; t <= 300; ++t) {
			step_to(r, t);
			targeted = targeted || b.target == 0;
		}
		EXPECT_EQ(targeted, !walled) << (walled ? "through rock" : "in the open"); // #1015: unseen, it roams
	}
}

// Camouflage (#1437) hides the archer from a bot as from a monster: the bot, its back to her at 12 m, roams; in
// Camouflage it takes her only once it comes inside camo_sight_permille of its sight_m, out of it from where it
// stands. One tick of walking is the slack: it decides on the last tick's places.
TEST(Bots, NeverATargetInCamouflageBeyondItsShareOfSight) {
	for (const bool camo : {true, false}) {
		BotRun r;
		json s = duel("hard", {-15, -6, 180}, {-15, 6, 180}, nullptr, json::array());
		s["spawn"][0]["kind"] = "z_archer";
		if (camo) {
			s["inputs"] = json::array({{{"tick", 1}, {"actor", 0}, {"commands", {"SPELL_2"}}}});
		}
		start(r, s);
		const BotPlayer &b = r.w.bots_state().players[r.w.state().actors[kBot].player_slot];
		Real share = 0;
		Real taken_at = -1;
		for (uint64_t t = 1; t <= 200 && taken_at < 0; ++t) {
			step_to(r, t);
			if (t == 1) {
				share = r.w.bots_data().sight_m * Real(r.w.archer_sight_permille(0) * 0.001) + Real(0.2);
			}
			if (b.target == 0) {
				const ActorState &a = r.w.state().actors[0];
				const ActorState &o = r.w.state().actors[kBot];
				taken_at = std::sqrt((a.pos.x - o.pos.x) * (a.pos.x - o.pos.x) + (a.pos.z - o.pos.z) * (a.pos.z - o.pos.z));
			}
		}
		if (camo) {
			EXPECT_LE(taken_at, share) << "taken in Camouflage from " << taken_at << " m";
		} else {
			EXPECT_GT(taken_at, Real(10)) << "in plain sight it takes her from where it stands";
		}
	}
}

namespace {

// The counts each duel script's notes give: blocks, parries, broken, dodges, evades, hits taken. With New World Sword &
// Shield's readable 14-frame light startup (19 ticks at 0.75 tempo), both normal and hard bots react. skills_v2 step 1
// took the scripted player's heavies out and step 2 the parry: the bots raise the guard at once, so normal blocks
// twice (the second breaks its guard), dodges three times (1 evade) and takes 1 hit, and hard blocks twice (one
// break), dodges four times (1 evade) and takes none (vs easy's 18). skills_v2-together (the Rig v2 lights and roll,
// #2039, and the sword skills on its frames, #2040): normal blocks three times, none broken, dodges once (1 evade) and
// takes 1 hit; hard blocks twice (one break), dodges three times (1 evade) and takes none (vs easy's 17).
constexpr int kDuelCounts[BOT_LEVEL_COUNT][6] = {{0, 0, 0, 0, 0, 17}, {3, 0, 0, 1, 1, 1}, {3, 0, 1, 3, 1, 0}};
// Done when (#1014): easy blocks nothing; no level parries (skills_v2 step 2); hard defends (blocks and dodges) more
// than normal, and each level takes fewer hits.
static_assert(kDuelCounts[BOT_EASY][0] == 0 && kDuelCounts[BOT_NORMAL][1] == 0 && kDuelCounts[BOT_HARD][1] == 0);
static_assert(kDuelCounts[BOT_HARD][0] + kDuelCounts[BOT_HARD][3] > kDuelCounts[BOT_NORMAL][0] + kDuelCounts[BOT_NORMAL][3]);
static_assert(kDuelCounts[BOT_HARD][5] < kDuelCounts[BOT_NORMAL][5] && kDuelCounts[BOT_NORMAL][5] < kDuelCounts[BOT_EASY][5]);

// A duel script against a bot of `level`: its counts; it never leaves the fight, so the raid tail stays out of the
// checksum, and (#1016) it sends no skill, so the cast tail stays out too.
void duel_counts(ScriptRun &r, int level) {
	r.run_to_end();
	const Counts c = count(r.w, r.ev, kBot);
	const int got[6] = {c.blocks, c.parries, c.broken, c.dodges, c.evades, c.hits_taken};
	for (int k = 0; k < 6; ++k) {
		EXPECT_EQ(got[k], kDuelCounts[level][k]) << bot_level_name(level) << " count " << k;
	}
	EXPECT_EQ(r.w.bots_state().raid_ever, 0);
	EXPECT_EQ(r.w.bots_state().cast_ever, 0);
}

} // namespace

SCRIPT_CHECK(Bots, TheEasyDuel, "bot_duel_easy.json") {
	duel_counts(r, BOT_EASY);
}

SCRIPT_CHECK(Bots, TheNormalDuel, "bot_duel_normal.json") {
	duel_counts(r, BOT_NORMAL);
}

SCRIPT_CHECK(Bots, TheHardDuel, "bot_duel_hard.json") {
	duel_counts(r, BOT_HARD);
}

namespace {

// A rewind: the bots' state restored with the rest replays the same ticks to the same checksums.
void bots_a_rewind_replays_the_same_bots() {
	BotRun r;
	start(r, json::parse(read_text(repo_dir::scripts() + "/bot_duel_hard.json")));
	step_to(r, 400);
	const State st = r.w.snapshot();
	const RaidState raid = r.w.raid_snapshot();
	const DownState down = r.w.down_snapshot();
	const DropsState drops = r.w.drops_snapshot();
	const BotsState bots = r.w.bots_snapshot();
	step_to(r, 700);
	const uint64_t sum = r.w.checksum();
	const uint64_t raid_sum = r.w.raid_checksum();
	r.w.clear_pending();
	r.w.restore(st);
	r.w.raid_restore(raid);
	r.w.down_restore(down);
	r.w.drops_restore(drops);
	r.w.bots_restore(bots);
	step_to(r, 700);
	EXPECT_EQ(r.w.checksum(), sum);
	EXPECT_EQ(r.w.raid_checksum(), raid_sum);
}

// A rewind mid-raid: the raid tail restored with the rest replays the same ticks to the same checksums.
void bot_raid_a_rewind_replays_the_raid_loop() {
	BotRun r;
	start(r, json::parse(read_text(repo_dir::scripts() + "/bot_vs_bot.json")));
	step_to(r, 1100);
	const State st = r.w.snapshot();
	const RaidState raid = r.w.raid_snapshot();
	const DownState down = r.w.down_snapshot();
	const DropsState drops = r.w.drops_snapshot();
	const BotsState bots = r.w.bots_snapshot();
	const SearchState search = r.w.search_snapshot(); // #1010
	step_to(r, 1800);
	const uint64_t sum = r.w.checksum();
	const uint64_t raid_sum = r.w.raid_checksum();
	r.w.clear_pending();
	r.w.restore(st);
	r.w.raid_restore(raid);
	r.w.down_restore(down);
	r.w.drops_restore(drops);
	r.w.bots_restore(bots);
	r.w.search_restore(search);
	step_to(r, 1800);
	EXPECT_EQ(r.w.checksum(), sum);
	EXPECT_EQ(r.w.raid_checksum(), raid_sum);
}

// A rewind mid-duel: the cast tail restored with the rest replays the same ticks to the same checksums.
void bot_cast_a_rewind_replays_the_wizard() {
	BotRun r;
	start(r, json::parse(read_text(repo_dir::scripts() + "/bot_wizard_duel.json")));
	step_to(r, 300);
	const State st = r.w.snapshot();
	const RaidState raid = r.w.raid_snapshot();
	const DownState down = r.w.down_snapshot();
	const DropsState drops = r.w.drops_snapshot();
	const BotsState bots = r.w.bots_snapshot();
	step_to(r, 900);
	const uint64_t sum = r.w.checksum();
	const uint64_t raid_sum = r.w.raid_checksum();
	r.w.clear_pending();
	r.w.restore(st);
	r.w.raid_restore(raid);
	r.w.down_restore(down);
	r.w.drops_restore(drops);
	r.w.bots_restore(bots);
	step_to(r, 900);
	EXPECT_EQ(r.w.checksum(), sum);
	EXPECT_EQ(r.w.raid_checksum(), raid_sum);
}

} // namespace

// A rewind mid-duel, mid-raid and mid-wizard-duel: the bots', the raid tail's and the cast tail's state restored with the rest replay the same ticks to the same checksums.
TEST(Bots, ARewindReplaysTheBotsTheRaidLoopAndTheWizard) {
	{
		SCOPED_TRACE("Bots.ARewindReplaysTheSameBots");
		bots_a_rewind_replays_the_same_bots();
	}
	{
		SCOPED_TRACE("BotRaid.ARewindReplaysTheRaidLoop");
		bot_raid_a_rewind_replays_the_raid_loop();
	}
	{
		SCOPED_TRACE("BotCast.ARewindReplaysTheWizard");
		bot_cast_a_rewind_replays_the_wizard();
	}
}

// ---------------------------------------------------------------------------
// The raid loop (#1015, bots_raid.cpp)

namespace {

// The defs an actor took, in order (EV_ITEM take events), and at which (x, z).
struct Take {
	int def = -1;
	Real x = 0;
	Real z = 0;
};

std::vector<Take> takes(const std::vector<Event> &ev, int actor) {
	std::vector<Take> out;
	for (const Event &e : ev) {
		if (e.type == EV_ITEM && e.actor == actor && e.value == RAID_TAKE) {
			out.push_back({e.value2, e.x, e.z});
		}
	}
	return out;
}

int item(const World &w, const char *id) {
	return w.raid_data().items.find(id);
}

int count_events(const std::vector<Event> &ev, EventType type, int actor) {
	int n = 0;
	for (const Event &e : ev) {
		n += e.type == type && e.actor == actor;
	}
	return n;
}

} // namespace

// Done when (#1015): one bot alone loots the start chest (potions first, then by value, nothing under
// loot_min_value), wakes the pack, drinks, goes down and crawls to the nearest seam, and dies. An easy bot since
// #1056: a normal one clears the pack with the sword moves.
SCRIPT_CHECK(BotRaid, TheLoopScript, "bot_raid_loop.json") {
	r.run_to_end();
	const World &w = r.w;
	EXPECT_EQ(w.bots_state().cast_ever, 0) << "#1016: no skill, so the cast tail stays out of the checksum";
	const std::vector<Take> got = takes(r.ev, 0);
	const int want[] = {item(w, "healing_potion"), item(w, "wardens_brigandine"), item(w, "bell_relic"),
			item(w, "foundry_blade"), item(w, "foundry_shield"), item(w, "iron_barbute")};
	ASSERT_EQ(got.size(), std::size(want));
	for (size_t k = 0; k < got.size(); ++k) {
		EXPECT_EQ(got[k].def, want[k]) << "take " << k;
		EXPECT_EQ(got[k].x, Real(3)) << "from the start chest";
	}
	EXPECT_EQ(count_events(r.ev, EV_PACK_WOKE, 1), 1) << "it walked into the fight room";
	int tonics = 0;
	for (const Event &e : r.ev) {
		tonics += e.type == EV_HEAL && e.actor == 0 && e.move == move_id(w, "drink_tonic");
	}
	EXPECT_EQ(tonics, 1) << "it drank its tonic (light_4's own heal is not a tonic)";
	EXPECT_EQ(count_events(r.ev, EV_DOWN, 0), 1);
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_DIED);
	EXPECT_EQ(w.bots_state().raid_ever, 1);
	// Down, it crawled from the fight room to seam 0 (0, -16) and lay there: its body is there.
	const BodyState *body = nullptr;
	for (int b = 0; b < w.state().body_count && b < kMaxBodies; ++b) {
		body = w.state().bodies[b].player_slot == 0 ? &w.state().bodies[b] : body;
	}
	ASSERT_NE(body, nullptr);
	EXPECT_LT(std::abs(body->z - Real(-16)), Real(1));
}

// Done when (#1015): two bots meet and fight; the winner loots the body and extracts.
SCRIPT_CHECK(BotRaid, TheBotVsBotScript, "bot_vs_bot.json") {
	r.run_to_end();
	const World &w = r.w;
	EXPECT_EQ(w.bots_state().cast_ever, 0) << "#1016: no skill, so the cast tail stays out of the checksum";
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_DIED);
	EXPECT_EQ(w.raid_state().players[1].outcome, RAID_EXTRACTED);
	ASSERT_GE(w.state().body_count, 1);
	const BodyState &body = w.state().bodies[0];
	int from_body = 0;
	for (const Take &t : takes(r.ev, 1)) {
		from_body += t.x == body.x && t.z == body.z;
	}
	EXPECT_EQ(from_body, 1) << "the loser's potion: its bell_relic is in bag 0, the safe slot (#1999)";
	ItemRef home[kHeldSlots];
	ASSERT_TRUE(w.raid_result(1, home));
	int bells = 0;
	for (const ItemRef &it : home) {
		bells += it.def == item(w, "bell_relic");
	}
	EXPECT_EQ(bells, 1) << "the chest's";
	ASSERT_TRUE(w.raid_result(0, home));
	EXPECT_EQ(home[kWornSlots + kSafeBagSlot].def, item(w, "bell_relic")) << "the loser keeps it through its death";
}

// Its time up, a bot that sees nothing to take walks to the nearest seam, tears it and extracts.
TEST(BotRaid, LeavesOnceItsTimeIsUp) {
	BotRun r;
	json s = json::parse(read_text(repo_dir::scripts() + "/bot_raid_loop.json"));
	s.erase("expect_checksum");
	s.erase("expect_raid_checksum");
	s["tuning"]["raid"]["bots"]["extract_after_ticks"] = 1;
	start(r, s);
	step_to(r, 1000); // #1010: the chest's 13 slots are revealed by 481 and its last take is on 506
	EXPECT_EQ(takes(r.ev, 0).size(), 6u) << "what it sees comes first";
	EXPECT_EQ(count_events(r.ev, EV_SEAM_CHANNEL, 0), 1);
	EXPECT_EQ(r.w.raid_state().players[0].outcome, RAID_EXTRACTED);
	EXPECT_EQ(count_events(r.ev, EV_PACK_WOKE, 1), 0);
}

// ---------------------------------------------------------------------------
// Skills and the wizard bot (#1016, bots_cast.cpp)

namespace {

struct CastCounts {
	int bolts = 0;      // projectiles the bot fired
	int landed = 0;     // of them, ended on its opponent (a hit or a guard)
	int missed = 0;     // ended on rock or the ground, or flew out
	int blinks = 0;     // blinks it started
	int hits = 0;       // its hits on actor 0, any kind
	int broke = 0;      // actor 0's guard it broke with a guard breaker
	int blocked = 0;    // actor 0's guard took its hits
	int hits_taken = 0; // actor 0's hits on it
};

CastCounts cast_count(const World &w, const std::vector<Event> &ev, int bot) {
	CastCounts c;
	const int blink = move_id(w, "zzz_wz_step");
	for (const Event &e : ev) {
		c.bolts += e.type == EV_PROJECTILE && e.actor == bot;
		c.landed += e.type == EV_PROJECTILE_END && e.actor == bot && e.detail == PROJ_END_ACTOR;
		c.missed += e.type == EV_PROJECTILE_END && e.actor == bot && e.detail != PROJ_END_ACTOR;
		c.blinks += e.type == EV_MOVE_START && e.actor == bot && e.move == blink;
		c.hits += e.type == EV_HIT && e.actor == bot && e.other == 0;
		c.broke += e.type == EV_GUARD_BREAK && e.actor == 0 && e.other == bot && w.data().moves[e.move].vs_guard == VsGuard::Break;
		c.blocked += e.type == EV_BLOCKED && e.actor == 0 && e.other == bot;
		c.hits_taken += e.type == EV_HIT && e.actor == 0 && e.other == bot;
	}
	return c;
}

} // namespace

// Done when (#1016): the scripted player raises its guard; the hard bot breaks it with its guard breaker, and uses
// its other skills off cooldown. The counts are the script's notes.
SCRIPT_CHECK(BotCast, TheSkillsScript, "bot_skills_hard.json") {
	r.run_to_end();
	const CastCounts c = cast_count(r.w, r.ev, kBot);
	const BotCast &bc = r.w.bots_state().cast[r.w.state().actors[kBot].player_slot];
	EXPECT_EQ(r.w.bots_state().cast_ever, 1);
	EXPECT_GE(c.broke, 1) << "the guard breaker into the raised guard";
	const int got[] = {c.broke, c.blocked, c.hits, c.hits_taken, bc.casts};
	// New World SwS kit + move_cancel + cast_walk; no heavy (P1a, #1940); no parry (P2a, #1942: the scripted player's
	// guard is GUARD, the bot raises its own at once); P3a (8.7): the hard bot weighs Q (Guard Break), E and R; the
	// Rig v2 sword skills' frames (#2040): one break, 23 hits, 3 casts. #2062: the scripted player's clean slate (its
	// guard on GUARD, the 4.43 m/s run): two breaks, six hits blocked, 21 land, one taken. Player stagger 0
	// (2026-12-01): the hits no longer flinch the scripted player, so the bot's chains and casts run differently: 14
	// land, 5 casts. #2146: the player shrugs the bot's lights but its heavier hits stagger it again: 15 land. #2212 (the
	// stun, the 1.5 m stagger push, diminishing returns): 14 land.
	const int want[] = {2, 6, 14, 1, 5};
	for (size_t k = 0; k < std::size(got); ++k) {
		EXPECT_EQ(got[k], want[k]) << "count " << k;
	}
}

// Easy uses no skill: the same script with an easy bot sends none, and its cast tail stays out of the checksum.
TEST(BotCast, EasyUsesNoSkills) {
	BotRun r;
	json s = json::parse(read_text(repo_dir::scripts() + "/bot_skills_hard.json"));
	s.erase("expect_checksum");
	s.erase("expect_raid_checksum");
	s["spawn"][1]["bot"] = "easy";
	start(r, s);
	step_to(r, r.s.ticks);
	EXPECT_EQ(r.w.bots_state().cast[r.w.state().actors[kBot].player_slot].casts, 0);
	EXPECT_EQ(r.w.bots_state().cast_ever, 0);
	EXPECT_EQ(cast_count(r.w, r.ev, kBot).broke, 0);
}

// Done when (#1016): a wizard bot against a scripted sword player running at it: it keeps its distance, casts (some
// land, some miss), and blinks away once the player closes. The counts are the script's notes.
SCRIPT_CHECK(BotCast, TheWizardDuelScript, "bot_wizard_duel.json") {
	r.run_to_end();
	const CastCounts c = cast_count(r.w, r.ev, kBot);
	EXPECT_GE(c.landed, 1);
	EXPECT_GE(c.missed, 1);
	EXPECT_GE(c.blinks, 1);
	const int got[] = {c.bolts, c.landed, c.missed, c.blinks, c.hits, c.hits_taken};
	// New World SwS kit + move_cancel + cast_walk; no heavy cast (P1a); P2a (#1942) dropped the parry draw, which moved
	// the bot's rng stream and so every cast's aim error: more bolts miss; P3a (8.7): the wizard's Q is Starfall
	// Cataclysm and its E Astral Step, a backward step it takes facing the player, so its casts land more; the Rig v2
	// sword player's moves and locomotion (#2039) move the duel: 28 bolts, 22 landed. #2059: the player runs at it at
	// 4.43 m/s: 23 bolts, 20 landed, 28 hits. Player stagger 0 (2026-12-01): its bolts and swings no longer flinch the
	// player, nor the player's the bot: 29 bolts, 23 landed, 6 missed, 31 hits, 1 taken
	const int want[] = {29, 23, 6, 1, 31, 1};
	for (size_t k = 0; k < std::size(got); ++k) {
		EXPECT_EQ(got[k], want[k]) << "count " << k;
	}
}

// The aim error by level: against a player standing 8 m off, a hard wizard lands more of its bolts than an easy one.
TEST(BotCast, TheAimErrorSetsTheLevelsApart) {
	int landed[BOT_LEVEL_COUNT] = {};
	int bolts[BOT_LEVEL_COUNT] = {};
	for (const int l : {BOT_EASY, BOT_HARD}) {
		BotRun r;
		json s = duel(bot_level_name(l), {-4, 0, 270}, {4, 0, 90}, nullptr, json::array());
		s["spawn"][0]["loadout"] = json{{"max_hp", 3000}};
		s["spawn"][1]["kind"] = "wizard";
		start(r, s);
		step_to(r, 1200);
		const CastCounts c = cast_count(r.w, r.ev, kBot);
		landed[l] = c.landed;
		bolts[l] = c.bolts;
	}
	EXPECT_GT(bolts[BOT_EASY], 0);
	EXPECT_GT(bolts[BOT_HARD], 0);
	EXPECT_LT(landed[BOT_EASY] * bolts[BOT_HARD], landed[BOT_HARD] * bolts[BOT_EASY])
			<< "easy " << landed[BOT_EASY] << "/" << bolts[BOT_EASY] << ", hard " << landed[BOT_HARD] << "/" << bolts[BOT_HARD];
}
