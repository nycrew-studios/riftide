// Contracts and trader task chains (#1998; docs/design/economy-plan.md 4.7, decided): poses/contracts.json and
// poses/tasks.json. Each player has `daily.count` daily contracts and `weekly.count` weekly ones, drawn from the
// file's pools by the player's name and the UTC day (or the week, from Monday), so the same player and day draw the
// same; a new day (week) draws afresh and drops yesterday's progress. Each vendor has a chain of tasks, done in order.
// A goal is a kind the raid result already counts (#1902, net/raid_counts.h):
//   kill         N kills of monster kind `what`         players  N players of another team killed
//   seams        N seams torn                           extract  N extractions
//   extract_fir  N extractions with an item of kind `what` found in raid
// Every settled raid moves them, whatever its outcome; a Run Through extraction (#1796) counts for neither extract
// kind. A contract done pays its gold and reputation once; a task done pays its reputation and its item (into the
// stash's first free slot, unmarked; with the stash full it waits, done, for a settle with room) and the next task
// starts. Reputation is the save's rep_<vendor>, loyalty's third condition (net/loyalty.h). Once a UTC day, one
// daily not done may be rerolled for `daily.reroll_gold` (the account op reroll {slot}).
//
// The state is the save's "contracts" (a header key, not a save.json row, like last_raid):
//   {day, week, rerolled (the day of the last reroll, -1 none), daily: [{i, n, paid}], weekly: [...],
//    tasks: {vendor: {step, n}}}
// where i is the contract's index in its pool and n its progress. A missing or malformed state reads as a fresh one.
#pragma once

#include <nlohmann/json.hpp>

#include <cstdint>
#include <functional>
#include <map>
#include <set>
#include <string>
#include <vector>

namespace net {

struct Goal {
	std::string id;
	std::string title;
	std::string kind; // kill, players, seams, extract, extract_fir
	std::string what; // kill: the monster kind; extract_fir: the item kind; else ""
	int32_t n = 1;
	std::string vendor;
	int64_t gold = 0;
	int64_t rep = 0;
	std::string item; // a task's reward item ("" none)
};

struct ContractRules {
	bool loaded = false;
	int32_t daily_count = 0;
	int32_t weekly_count = 0;
	int64_t reroll_gold = 0;
	std::vector<Goal> daily;
	std::vector<Goal> weekly;
	std::map<std::string, std::vector<Goal>> tasks; // vendor -> its chain, in order
};

// contracts.json and tasks.json (already parsed) into out; a missing file (null) leaves that part empty. False (err)
// on a bad entry: an unknown kind, a kind needing `what` without it, n below 1, a vendor not in `vendors`, a pool
// smaller than its count, an item not in `items`.
bool read_contract_rules(const nlohmann::json &contracts, const nlohmann::json &tasks,
		const std::set<std::string> &vendors, const std::set<std::string> &items,
		ContractRules &out, std::string &err);
bool load_contract_rules(const std::string &poses_dir, const std::set<std::string> &vendors,
		const std::set<std::string> &items, ContractRules &out, std::string &err);

// The UTC day and the week (from Monday) of unix time `now_s`.
int64_t utc_day(int64_t now_s);
int64_t utc_week(int64_t now_s);

// `state` (the save's "contracts") made today's for player `name`: a new day draws the dailies afresh, a new week
// the weeklies, a missing vendor chain starts at its first task. A state already today's is left as it is.
void refresh_contracts(const ContractRules &rules, const std::string &name, int64_t now_s, nlohmann::json &state);

// What a raid did, for the goals: the result line's "counts" ({kills: {kind: n}, players, seams}), whether it
// extracted (and not as a Run Through), and the item kinds of what it brought home found in raid.
struct RaidDone {
	nlohmann::json counts;
	bool extracted = false;
	std::vector<std::string> fir_kinds;
};

// One goal paid by a settle: the goal, and for a task whether its item went into the stash.
struct Paid {
	Goal goal;
	bool task = false;
};

// `raid` added to every goal of `state` (refreshed first); each goal it finishes is paid into `save` (gold, rep_<vendor>
// and, for a task, its item through `give`, which returns false when the stash has no room) and listed in the result.
std::vector<Paid> settle_contracts(const ContractRules &rules, const std::string &name, int64_t now_s, const RaidDone &raid,
		nlohmann::json &save, const std::function<bool(const std::string &)> &give);

// The reroll of daily `slot`: "" when done (gold taken, a new contract drawn there), else the refusal in words.
std::string reroll_contract(const ContractRules &rules, const std::string &name, int64_t now_s, int64_t slot,
		nlohmann::json &save);

// The save field holding the reputation with `vendor`.
std::string rep_field(const std::string &vendor);

} // namespace net
