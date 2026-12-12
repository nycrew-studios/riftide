// The guard on right mouse online (P2a, #1942; docs/research/skill-loadout.md 8): netcode/tests/fixtures/scripts/guard_rmb.json's
// guard presses (GUARD and GUARD_RELEASE, command bits 1 and 2, HEAVY_PRESS and HEAVY_RELEASE before P2a) played by
// Ana's client through the raid rig on profile 80, Bo's lights into her raised guard. The host blocks them (no
// parry), the clients match it byte for byte, and the host's recording names the guard and replays offline to the
// host's checksums.
#include "raid_rig.h"

#include "combat/events.h"
#include "combat/replay.h"
#include "repo_dir.h"

#include <cmath>
#include <vector>

namespace net {
namespace {

using testrig::Rig;

constexpr const char *kLevel = "netcode/tests/fixtures/levels/raid_loot.json";
constexpr uint64_t kShift = 200; // the script's ticks, once both clients play
constexpr uint64_t kBoFrom = kShift + 52; // Bo's first light (19 ticks of startup) lands 7 ticks into the second raise
constexpr uint64_t kBoEvery = 40;
constexpr uint64_t kEnd = kShift + 1200; // guard_rmb.json's length

// guard_rmb.json's player inputs (actor 0) that carry commands.
std::vector<combat::ScriptEntry> guard_presses() {
	std::string text;
	std::string err;
	EXPECT_TRUE(combat::read_text_file(repo_dir::repo() + "/netcode/tests/fixtures/scripts/guard_rmb.json", text, err)) << err;
	combat::Script s;
	EXPECT_TRUE(combat::parse_script(text, s, err)) << err;
	std::vector<combat::ScriptEntry> out;
	for (const combat::ScriptEntry &e : s.entries) {
		if (e.actor == 0 && e.commands != 0) {
			out.push_back(e);
		}
	}
	return out;
}

// The loot level, no director: Ana 1.4 m north of Bo facing him, Bo at the start facing her (as rejoin_test's facing
// pair, Ana at full health).
void facing_pair(Roster &r) {
	std::string err;
	r.level_file = kLevel;
	EXPECT_TRUE(combat::read_text_file(repo_dir::repo() + "/" + kLevel, r.level, err)) << err;
	r.director.clear();
	r.players[0].spot = combat::SpawnSpot{0, -1.4f, 180};
	r.players[1].spot = combat::SpawnSpot{0, 0, 0};
}

int count(const std::vector<combat::Event> &ev, int type, int actor) {
	int n = 0;
	for (const combat::Event &e : ev) {
		n += e.type == type && e.actor == actor ? 1 : 0;
	}
	return n;
}

} // namespace

TEST(GuardSession, RmbHeavyAttackExecutesOnlineWithNoBlockOrParry) {
	const std::vector<combat::ScriptEntry> presses = guard_presses();
	ASSERT_EQ(presses.size(), 4u) << "press, release, press, release";
	EXPECT_EQ(presses[0].commands, testrig::bit(combat::CMD_GUARD));
	EXPECT_EQ(presses[1].commands, testrig::bit(combat::CMD_GUARD_RELEASE));
	Rig rig("80", facing_pair);
	rig.add(101, [&presses](uint64_t tick) {
		LocalInput in;
		in.yaw = combat::Real(3.14159265f); // facing Bo (+z)
		for (const combat::ScriptEntry &e : presses) {
			in.commands |= tick == e.tick + kShift ? e.commands : 0;
		}
		return in; }, 0);
	rig.add(202, [](uint64_t tick) {
		LocalInput in; // facing Ana (-z): yaw 0
		in.commands = tick >= kBoFrom && tick < kEnd && (tick - kBoFrom) % kBoEvery == 0 ? testrig::bit(combat::CMD_LIGHT) : 0;
		in.order = {true, tick >= kBoFrom && tick < kEnd && (tick - kBoFrom) % kBoEvery < 30 ? 0 : -1};
		return in; }, 7000);
	rig.run_until_confirmed(kEnd, 60000);

	const std::vector<combat::Event> &ev = rig.players[0]->sink.final_events;
	const int ana = rig.players[0]->session->local_actor();
	ASSERT_EQ(ana, 0);
	const int heavy_id = rig.host.world().data().find_move("heavy");
	ASSERT_GE(heavy_id, 0);
	int heavy_starts = 0;
	for (const combat::Event &e : ev) {
		if (e.type == combat::EV_MOVE_START && e.actor == ana && e.move == heavy_id) {
			++heavy_starts;
		}
	}
	EXPECT_GE(heavy_starts, 1) << "RMB triggers Swordmaster heavy attack online";
	EXPECT_EQ(count(ev, combat::EV_BLOCKED, ana), 0) << "blocking is retired in Riftide";
	EXPECT_EQ(count(ev, combat::EV_PARRIED, ana), 0) << "parrying is retired";
	EXPECT_EQ(count(ev, combat::EV_PARRIED, 1), 0);
	EXPECT_EQ(rig.host.world().state().actors[ana].held & combat::HELD_GUARD, 0) << "let go";

	EXPECT_GT(rig.compared, 500u);
	EXPECT_EQ(rig.differ, 0u);
	for (const auto &p : rig.players) {
		EXPECT_EQ(p->session->counters().mismatches, 0u);
	}

	std::string text;
	std::string err;
	ASSERT_TRUE(rig.host.recording_script(text, err)) << err;
	EXPECT_NE(text.find("\"GUARD\""), std::string::npos) << "the recording names the RMB heavy command";
	EXPECT_NE(text.find("\"GUARD_RELEASE\""), std::string::npos);
	combat::Script script;
	ASSERT_TRUE(combat::parse_script(text, script, err)) << err;
	auto world = std::make_unique<combat::World>();
	ASSERT_TRUE(combat::load_pose_dir(*world, repo_dir::poses(), err)) << err;
	ASSERT_TRUE(combat::load_script_level(*world, script, repo_dir::repo(), err)) << err;
	ASSERT_TRUE(combat::run_script(*world, script, err)) << err;
	EXPECT_EQ(world->tick(), rig.host.world().tick());
	EXPECT_EQ(world->checksum(), rig.host.world().checksum());
	EXPECT_EQ(world->raid_checksum(), rig.host.world().raid_checksum());
}

} // namespace net
