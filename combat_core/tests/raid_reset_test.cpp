// A raid after other raids in one process plays as it plays alone. A server hosts raid after raid in one process, so
// nothing may carry from one World to the next: no global, no static local, no cache that a raid fills and the next
// reads (docs/agents/standards.md, The sim). Here busy raids run first (twenty bots and 105 grunts fighting, deaths,
// monster drops, bodies looted), then a script runs twice, each time in a new World loaded from disk as
// combat_replay loads it: both runs, every 30 ticks of their state, their checksums, raid checksums and FightStats
// must be equal, and equal to a cold process's run of the same script (combat_replay, with and without --warm).
#include "repo_dir.h"
#include "test_util.h"

#include <cstdio>
#include <filesystem>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

// The busy raids, run first: fights, deaths, spawns, drops, bodies and their loot.
const char *const kBusy[] = {"net_raid_20.json", "raid_death.json", "raid_monster_loot.json"};
// The scripts run again after them: a seeded raid with monster drops, and two players looting a body.
const char *const kAgain[] = {"raid_monster_loot.json", "raid_body_loot.json"};
constexpr uint64_t kStateEveryTicks = 30;

// What one run of a script shows: its state every kStateEveryTicks, its checksums and FightStats, its event count.
struct ScriptOutput {
	std::vector<std::string> states;
	std::string checksum;
	std::string raid_checksum;
	std::string stats;
	size_t events = 0;
};

// `name` (game/tests/scripts) run to its end in a new World, loaded from poses/ on disk as combat_replay loads it (not
// test_util's shared copy): its committed checksums must hold too.
ScriptOutput run_fresh(const std::string &name) {
	SCOPED_TRACE(name);
	ScriptOutput out;
	Script s;
	std::string err;
	auto w = std::make_unique<World>();
	if (!parse_script(read_text(repo_dir::scripts() + "/" + name), s, err) ||
			!load_pose_dir(*w, repo_dir::poses(), err) || !load_script_level(*w, s, repo_dir::repo(), err) ||
			!spawn_script(*w, s, err)) {
		ADD_FAILURE() << name << ": " << err;
		return out;
	}
	while (w->tick() < s.ticks) {
		apply_script_tick(*w, s, w->tick() + 1);
		if (!w->step()) {
			ADD_FAILURE() << name << ": step at tick " << w->tick() + 1 << ": " << w->last_error();
			return out;
		}
		out.events += w->drain_events().size();
		if (w->tick() % kStateEveryTicks == 0) {
			out.states.push_back(state_json(*w));
		}
	}
	out.checksum = checksum_hex(w->checksum());
	out.raid_checksum = w->raid_data().level.has_raid ? checksum_hex(w->raid_checksum()) : "";
	out.stats = stats_json(*w);
	EXPECT_TRUE(verify_script_checksums(*w, s, err)) << name << ": " << err;
	return out;
}

void expect_same(const ScriptOutput &a, const ScriptOutput &b, const std::string &name) {
	ASSERT_EQ(a.states.size(), b.states.size()) << name;
	for (size_t i = 0; i < a.states.size(); ++i) {
		ASSERT_EQ(a.states[i], b.states[i]) << name << ": the state at tick " << (i + 1) * kStateEveryTicks;
	}
	EXPECT_EQ(a.checksum, b.checksum) << name;
	EXPECT_EQ(a.raid_checksum, b.raid_checksum) << name;
	EXPECT_EQ(a.stats, b.stats) << name;
	EXPECT_EQ(a.events, b.events) << name;
}

// combat_replay's whole output for `args` (stdout), run as its own process from beside this test's executable.
std::string replay_output(const std::string &args) {
	std::error_code ec;
	const std::filesystem::path exe = std::filesystem::read_symlink("/proc/self/exe", ec);
	const std::filesystem::path replay = exe.parent_path() / "combat_replay";
	if (ec || !std::filesystem::exists(replay)) {
		ADD_FAILURE() << "no combat_replay beside " << exe;
		return "";
	}
	const std::string command = "'" + replay.string() + "' " + args;
	FILE *p = popen(command.c_str(), "r");
	if (p == nullptr) {
		ADD_FAILURE() << "cannot run " << command;
		return "";
	}
	std::string out;
	char buf[4096];
	for (size_t n = 0; (n = std::fread(buf, 1, sizeof(buf), p)) > 0;) {
		out.append(buf, n);
	}
	EXPECT_EQ(pclose(p), 0) << command;
	return out;
}

std::string script_arg(const std::string &name) {
	return "'" + repo_dir::scripts() + "/" + name + "'";
}

} // namespace

// In one process: the busy raids, then each script twice, each run in a new World; the two runs are equal throughout.
TEST(RaidReset, AScriptAfterBusyRaidsPlaysTheSameTwice) {
	for (const char *busy : kBusy) {
		run_fresh(busy);
	}
	for (const char *name : kAgain) {
		const ScriptOutput first = run_fresh(name);
		const ScriptOutput second = run_fresh(name);
		EXPECT_FALSE(first.states.empty()) << name;
		expect_same(first, second, name);
	}
}

// A cold process against a warm one: combat_replay prints the script's state every 30 ticks, its checksums, FightStats
// and raid result; with --warm it first runs the busy raids and the script itself in this one process. Apart from the
// warm lines the two outputs are equal, and the script's warm run ends on the cold run's tick and checksum.
TEST(RaidReset, AWarmProcessPrintsWhatAColdOnePrints) {
	const std::string every = " --dump-every " + std::to_string(kStateEveryTicks);
	for (const char *name : kAgain) {
		SCOPED_TRACE(name);
		const std::string cold = replay_output(script_arg(name) + every);
		std::string warm_args = script_arg(name) + every;
		for (const char *busy : kBusy) {
			warm_args += " --warm " + script_arg(busy);
		}
		warm_args += " --warm " + script_arg(name);
		std::istringstream lines(replay_output(warm_args));
		std::string warm;
		std::string last_warm;
		for (std::string line; std::getline(lines, line);) {
			if (line.rfind("warm ", 0) == 0) {
				last_warm = line;
			} else {
				warm += line + "\n";
			}
		}
		ASSERT_FALSE(cold.empty());
		EXPECT_EQ(warm, cold);
		// "core <version> tick N checksum H" against the warm run's "warm <path> tick N checksum H".
		const size_t core_at = cold.find("\ncore ");
		ASSERT_NE(core_at, std::string::npos);
		const std::string core_line = cold.substr(core_at + 1, cold.find('\n', core_at + 1) - core_at - 1);
		const std::string tail = core_line.substr(core_line.find(" tick "));
		EXPECT_TRUE(last_warm.size() > tail.size() && last_warm.compare(last_warm.size() - tail.size(), tail.size(), tail) == 0)
				<< last_warm << " against " << core_line;
	}
}
