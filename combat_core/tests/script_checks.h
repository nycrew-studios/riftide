// Checks on committed replay scripts (game/tests/scripts), run by the one script runner in replay_test.cpp
// (Replay/CommittedScripts): each script is loaded and run as combat_replay runs it (the game's data at its real tempo,
// the script's level, moves and kinds), its checks step it and look at it on the way, and the runner finishes the run
// and verifies the script's checksums. A failure names the script and the check. The check's run is `r`:
//
//   SCRIPT_CHECK(Downed, Bleed, "raid_down_bleed.json") {
//       r.run_to(399);            // the world after tick 399
//       ...
//       r.run_to_end();
//       EXPECT_EQ(count(r.ev, EV_DOWN), 1);
//   }
//
// A check only reads r.w (const World &w = r.w): a change to it would fail the checksums after the check; a check that
// steps on past the script's end copies it. A script with several checks runs once for each, from the start. To run
// one script's checks: COMBAT_SCRIPTS=<part of its name> build/core/combat_core_tests --gtest_filter='Replay/Committed*'.
#pragma once

#include "test_util.h"

#include <map>
#include <string>
#include <vector>

namespace combat::test {

// One run of a committed script: the world, every event so far and the last tick's.
struct ScriptRun {
	const Script &s;
	World w;
	std::vector<Event> ev;
	std::vector<Event> last;

	// One tick of the script: its inputs, a step, its events. False at the script's end or when the step fails.
	bool step() {
		if (w.tick() >= s.ticks) {
			return false;
		}
		apply_script_tick(w, s, w.tick() + 1);
		if (!w.step()) {
			ADD_FAILURE() << "step at tick " << w.tick() + 1 << ": " << w.last_error();
			return false;
		}
		last = w.drain_events();
		ev.insert(ev.end(), last.begin(), last.end());
		return true;
	}

	// Steps until the world is at `tick` (or the script ends).
	void run_to(uint64_t tick) {
		while (w.tick() < tick && step()) {
		}
	}

	void run_to_end() { run_to(s.ticks); }
};

using ScriptCheckFn = void (*)(ScriptRun &);

struct ScriptCheck {
	std::string name; // Suite.Name
	ScriptCheckFn fn;
};

// Script file name -> its checks, in registration order.
inline std::map<std::string, std::vector<ScriptCheck>> &script_checks() {
	static std::map<std::string, std::vector<ScriptCheck>> checks;
	return checks;
}

inline bool register_script_check(const char *script, const char *name, ScriptCheckFn fn) {
	script_checks()[script].push_back(ScriptCheck{name, fn});
	return true;
}

#define SCRIPT_CHECK(suite, name, script) \
	static void suite##_##name##_script_check(::combat::test::ScriptRun &r); \
	[[maybe_unused]] static const bool suite##_##name##_script_check_registered = \
			::combat::test::register_script_check(script, #suite "." #name, suite##_##name##_script_check); \
	static void suite##_##name##_script_check(::combat::test::ScriptRun &r)

} // namespace combat::test
