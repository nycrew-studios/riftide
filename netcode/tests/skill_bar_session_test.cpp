// The save's skill bar online (P3a0 and P3a, docs/research/skill-loadout.md 6.6 and 9): netcode/tests/fixtures/net/net_skill_bar.json,
// a roster file whose first player binds three Swordmaster actives on Q, E and R, read the way combat_server reads a
// roster (net::read_roster_players, resolve_script_loadout). The raid spawns Ana with that bar (before P3a0 the server
// dropped it and she fought on the kind's bindings), her Q, E and R start the bar's three moves and her Shift+Q starts
// nothing; the clients' hashes match the host's (the hash covers SkillBarState), and the host's
// recording keeps the bar and replays offline to the host's checksums.
#include "raid_rig.h"

#include "net/roster_players.h"

#include "combat/events.h"
#include "combat/replay.h"
#include "repo_dir.h"

#include <memory>
#include <nlohmann/json.hpp>
#include <string>
#include <vector>

namespace net {
namespace {

using testrig::Rig;

constexpr const char *kRoster = "/netcode/tests/fixtures/net/net_skill_bar.json";
constexpr uint64_t kQ = 260; // once both clients play
constexpr uint64_t kE = 420;
constexpr uint64_t kR = 600;
constexpr uint64_t kShiftQ = 800;
constexpr uint64_t kEnd = 900;

// The roster file's level, seed and players, resolved as the server resolves them; no director.
void roster_file(Roster &r) {
	std::string text;
	std::string err;
	ASSERT_TRUE(combat::read_text_file(repo_dir::repo() + kRoster, text, err)) << err;
	const nlohmann::json doc = nlohmann::json::parse(text, nullptr, false);
	ASSERT_FALSE(doc.is_discarded());
	r.raid_id = doc["raid_id"].get<uint32_t>();
	r.seed = doc["seed"].get<uint32_t>();
	r.level_file = doc["level"].get<std::string>();
	ASSERT_TRUE(combat::read_text_file(repo_dir::repo() + "/" + r.level_file, r.level, err)) << err;
	r.director.clear();
	auto world = std::make_unique<combat::World>();
	ASSERT_TRUE(load_raid_world(*world, r.texts, r.level, r.seed, err)) << err;
	r.players.clear();
	ASSERT_TRUE(read_roster_players(doc["players"], *world, r, err)) << err;
}

int move_starts(const std::vector<combat::Event> &ev, int actor, int move) {
	int n = 0;
	for (const combat::Event &e : ev) {
		n += e.type == combat::EV_MOVE_START && e.actor == actor && e.move == move ? 1 : 0;
	}
	return n;
}

} // namespace

TEST(SkillBarSession, AnOnlineRaidSpawnsWithItsSavesBar) {
	Rig rig("80", roster_file);
	ASSERT_EQ(rig.roster.players.size(), 2u);
	ASSERT_TRUE(rig.roster.players[0].loadout.has_skill_bar) << "the roster's skill_bar reaches the spawn loadout";
	rig.add(101, [](uint64_t tick) {
		LocalInput in;
		in.commands = tick == kQ ? testrig::bit(combat::CMD_SKILL_Q)
				: tick == kE     ? testrig::bit(combat::CMD_SKILL_E)
				: tick == kR     ? testrig::bit(combat::CMD_SKILL_R)
				: tick == kShiftQ ? testrig::bit(combat::CMD_SKILL_SQ)
								  : 0;
		return in; }, 0);
	rig.add(202, [](uint64_t) { return LocalInput{}; }, 7000);
	rig.run_until_confirmed(kEnd, 60000);

	const combat::World &host = rig.host.world();
	const int ana = rig.players[0]->session->local_actor();
	ASSERT_EQ(ana, 0);
	EXPECT_TRUE(host.skill_bar_active(ana));
	EXPECT_EQ(host.skill_bar_state().ever, 1);
	EXPECT_FALSE(host.skill_bar_active(1)) << "Bo's save binds no bar";
	const std::vector<combat::Event> &ev = rig.players[0]->sink.final_events;
	EXPECT_EQ(move_starts(ev, ana, host.data().find_move("zzz_sw_judgement")), 1) << "Q";
	// The bar swaps the kind's E and R (gap_closer, launcher): each starts once, from the bar's key.
	EXPECT_EQ(move_starts(ev, ana, host.data().find_move("launcher")), 1) << "E";
	EXPECT_EQ(move_starts(ev, ana, host.data().find_move("gap_closer")), 1) << "R";
	EXPECT_EQ(move_starts(ev, ana, host.data().find_move("guard_break")), 0) << "not the kind's Q nor its Shift+Q";

	EXPECT_GT(rig.compared, 300u);
	EXPECT_EQ(rig.differ, 0u);
	for (const auto &p : rig.players) {
		EXPECT_EQ(p->session->counters().mismatches, 0u);
	}

	std::string text;
	std::string err;
	ASSERT_TRUE(rig.host.recording_script(text, err)) << err;
	EXPECT_NE(text.find("\"skill_bar\""), std::string::npos) << "the recording keeps the bar";
	combat::Script script;
	ASSERT_TRUE(combat::parse_script(text, script, err)) << err;
	auto world = std::make_unique<combat::World>();
	ASSERT_TRUE(combat::load_pose_dir(*world, repo_dir::poses(), err)) << err;
	ASSERT_TRUE(combat::load_script_level(*world, script, repo_dir::repo(), err)) << err;
	ASSERT_TRUE(combat::run_script(*world, script, err)) << err;
	EXPECT_TRUE(world->skill_bar_active(ana));
	EXPECT_EQ(world->tick(), host.tick());
	EXPECT_EQ(world->checksum(), host.checksum());
	EXPECT_EQ(world->raid_checksum(), host.raid_checksum());
}

} // namespace net
