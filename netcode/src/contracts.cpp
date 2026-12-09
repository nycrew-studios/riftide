// Contracts and trader task chains (#1998): see net/contracts.h.
#include "net/contracts.h"
#include "net/save_rows.h"

#include <algorithm>
#include <fstream>

namespace net {

using nlohmann::json;

namespace {

constexpr int64_t kDayS = 86400;
const std::set<std::string> kKinds{"kill", "players", "seams", "extract", "extract_fir"};

// FNV-1a: the same text gives the same number on every machine.
uint64_t fnv(const std::string &text) {
	uint64_t h = 1469598103934665603ull;
	for (const unsigned char c : text) {
		h = (h ^ c) * 1099511628211ull;
	}
	return h;
}

bool read_goal(const json &row, const std::string &vendor, bool task, const std::set<std::string> &vendors,
		const std::set<std::string> &items, Goal &out, std::string &err) {
	const auto text = [&row](const char *key) {
		return row.is_object() && row.contains(key) && row[key].is_string() ? row[key].get<std::string>() : std::string();
	};
	const auto whole = [&row](const char *key, int64_t fallback) {
		return row.is_object() && row.contains(key) && row[key].is_number_integer() ? row[key].get<int64_t>() : fallback;
	};
	Goal g;
	g.id = text("id");
	g.title = text("title");
	g.kind = text("kind");
	g.what = text("what");
	g.vendor = task ? vendor : text("vendor");
	g.n = static_cast<int32_t>(std::clamp<int64_t>(whole("n", 0), 0, 100000));
	g.gold = whole("gold", task ? 0 : -1);
	g.rep = whole("rep", -1);
	g.item = text("item");
	const std::string at = "\"" + (g.id.empty() ? std::string("?") : g.id) + "\": ";
	if (g.id.empty() || g.title.empty() || kKinds.count(g.kind) == 0) {
		err = at + "a goal is {id, title, kind (kill, players, seams, extract, extract_fir), n, ...}";
	} else if ((g.kind == "kill" || g.kind == "extract_fir") != !g.what.empty()) {
		err = at + "kill and extract_fir name `what`, the other kinds do not";
	} else if (g.n < 1 || g.gold < 0 || g.gold > 1000000 || g.rep < 0 || g.rep > 1000) {
		err = at + "n is 1 or more, gold 0 to 1000000, rep 0 to 1000";
	} else if (vendors.count(g.vendor) == 0) {
		err = at + "no merchant \"" + g.vendor + "\"";
	} else if (!g.item.empty() && items.count(g.item) == 0) {
		err = at + "no item \"" + g.item + "\"";
	} else {
		out = std::move(g);
		return true;
	}
	return false;
}

bool read_pool(const json &doc, const char *key, bool needs_count, const std::set<std::string> &vendors,
		const std::set<std::string> &items, int32_t &count, std::vector<Goal> &pool, std::string &err) {
	const json block = doc.value(key, json());
	const json rows = block.is_object() ? block.value("pool", json()) : json();
	const json n = block.is_object() ? block.value("count", json()) : json();
	if (!rows.is_array() || !n.is_number_integer() || n < 1 || n > 8) {
		err = std::string(key) + " is {count 1 to 8, pool: [goal]}";
		return false;
	}
	count = n.get<int32_t>();
	for (const json &row : rows) {
		Goal g;
		if (!read_goal(row, "", false, vendors, items, g, err)) {
			return false;
		}
		pool.push_back(std::move(g));
	}
	// a daily's reroll draws one more than are held
	if (pool.size() < static_cast<size_t>(count) + (needs_count ? 1u : 0u)) {
		err = std::string(key) + "'s pool is too small for its count";
		return false;
	}
	return true;
}

// `count` distinct indexes into a pool of `size`, drawn from `seed`.
json draw(size_t size, int32_t count, const std::string &seed) {
	json out = json::array();
	std::vector<bool> used(size, false);
	for (int32_t k = 0; k < count; ++k) {
		size_t at = fnv(seed + "|" + std::to_string(k)) % size;
		while (used[at]) {
			at = (at + 1) % size;
		}
		used[at] = true;
		out.push_back(json{{"i", at}, {"n", 0}, {"paid", false}});
	}
	return out;
}

// A held list fits its pool: `count` entries {i in the pool, n 0 or more, paid}.
bool fits(const json &list, size_t size, int32_t count) {
	if (!list.is_array() || list.size() != static_cast<size_t>(count)) {
		return false;
	}
	return std::all_of(list.begin(), list.end(), [size](const json &e) {
		return e.is_object() && e.size() == 3 && e.value("i", json()).is_number_unsigned() && e["i"] < size &&
				e.value("n", json()).is_number_integer() && e["n"] >= 0 && e.value("paid", json()).is_boolean();
	});
}

int64_t progress(const Goal &g, const RaidDone &raid) {
	const auto count = [&raid](const char *key) {
		const json v = raid.counts.is_object() ? raid.counts.value(key, json()) : json();
		return v.is_number_integer() ? v.get<int64_t>() : 0;
	};
	if (g.kind == "kill") {
		const json kills = raid.counts.is_object() ? raid.counts.value("kills", json()) : json();
		const json v = kills.is_object() ? kills.value(g.what, json()) : json();
		return v.is_number_integer() ? v.get<int64_t>() : 0;
	}
	if (g.kind == "players" || g.kind == "seams") {
		return count(g.kind.c_str());
	}
	if (g.kind == "extract") {
		return raid.extracted ? 1 : 0;
	}
	return raid.extracted && std::find(raid.fir_kinds.begin(), raid.fir_kinds.end(), g.what) != raid.fir_kinds.end() ? 1 : 0;
}

void pay(const Goal &g, json &save) {
	save[save_rows::kGold] = save.value(save_rows::kGold, int64_t{0}) + g.gold;
	const std::string field = rep_field(g.vendor);
	save[field] = save.value(field, int64_t{0}) + g.rep;
}

} // namespace

bool read_contract_rules(const json &contracts, const json &tasks, const std::set<std::string> &vendors,
		const std::set<std::string> &items, ContractRules &out, std::string &err) {
	ContractRules r;
	if (!contracts.is_null()) {
		const json reroll = contracts.value("daily", json()).is_object() ? contracts["daily"].value("reroll_gold", json()) : json();
		if (!reroll.is_number_integer() || reroll < 0) {
			err = "contracts.json: daily.reroll_gold is 0 or more";
			return false;
		}
		r.reroll_gold = reroll.get<int64_t>();
		if (!read_pool(contracts, "daily", true, vendors, items, r.daily_count, r.daily, err) ||
				!read_pool(contracts, "weekly", false, vendors, items, r.weekly_count, r.weekly, err)) {
			err = "contracts.json: " + err;
			return false;
		}
	}
	if (!tasks.is_null()) {
		const json chains = tasks.value("vendors", json());
		if (!chains.is_object()) {
			err = "tasks.json: vendors is {vendor: [task]}";
			return false;
		}
		for (const auto &[vendor, rows] : chains.items()) {
			std::vector<Goal> &chain = r.tasks[vendor];
			for (const json &row : rows.is_array() ? rows : json::array()) {
				Goal g;
				if (!read_goal(row, vendor, true, vendors, items, g, err)) {
					err = "tasks.json: " + err;
					return false;
				}
				chain.push_back(std::move(g));
			}
		}
	}
	r.loaded = !contracts.is_null() || !tasks.is_null();
	out = std::move(r);
	return true;
}

bool load_contract_rules(const std::string &poses_dir, const std::set<std::string> &vendors,
		const std::set<std::string> &items, ContractRules &out, std::string &err) {
	const auto read = [&poses_dir](const char *file) {
		std::ifstream in(poses_dir + "/" + file);
		return in ? json::parse(in, nullptr, false) : json();
	};
	const json contracts = read("contracts.json");
	const json tasks = read("tasks.json");
	if (contracts.is_discarded() || tasks.is_discarded()) {
		err = "contracts.json or tasks.json is not JSON";
		return false;
	}
	return read_contract_rules(contracts, tasks, vendors, items, out, err);
}

int64_t utc_day(int64_t now_s) {
	return now_s / kDayS;
}

int64_t utc_week(int64_t now_s) {
	return (utc_day(now_s) + 3) / 7; // 1970-01-01 was a Thursday: day 4 is the first Monday, week 1
}

std::string rep_field(const std::string &vendor) {
	return save_rows::kRepPrefix + vendor;
}

void refresh_contracts(const ContractRules &rules, const std::string &name, int64_t now_s, json &state) {
	if (!state.is_object()) {
		state = json::object();
	}
	const int64_t day = utc_day(now_s);
	const int64_t week = utc_week(now_s);
	if (state.value("day", json()) != day || !fits(state.value("daily", json()), rules.daily.size(), rules.daily_count)) {
		state["day"] = day;
		state["daily"] = rules.daily.empty() ? json::array() : draw(rules.daily.size(), rules.daily_count, name + "|d" + std::to_string(day));
	}
	if (state.value("week", json()) != week || !fits(state.value("weekly", json()), rules.weekly.size(), rules.weekly_count)) {
		state["week"] = week;
		state["weekly"] = rules.weekly.empty() ? json::array() : draw(rules.weekly.size(), rules.weekly_count, name + "|w" + std::to_string(week));
	}
	if (!state.value("rerolled", json()).is_number_integer()) {
		state["rerolled"] = -1;
	}
	if (!state.value("tasks", json()).is_object()) {
		state["tasks"] = json::object();
	}
	for (const auto &[vendor, chain] : rules.tasks) {
		const json t = state["tasks"].value(vendor, json());
		const bool ok = t.is_object() && t.size() == 2 && t.value("step", json()).is_number_unsigned() &&
				t["step"] <= chain.size() && t.value("n", json()).is_number_integer() && t["n"] >= 0;
		if (!ok) {
			state["tasks"][vendor] = json{{"step", 0}, {"n", 0}};
		}
	}
}

std::vector<Paid> settle_contracts(const ContractRules &rules, const std::string &name, int64_t now_s, const RaidDone &raid,
		json &save, const std::function<bool(const std::string &)> &give) {
	std::vector<Paid> paid;
	if (!rules.loaded) {
		return paid;
	}
	json &state = save[save_rows::kContracts];
	refresh_contracts(rules, name, now_s, state);
	const auto held = [&](const char *list, const std::vector<Goal> &pool) {
		for (json &e : state[list]) {
			const Goal &g = pool[e["i"].get<size_t>()];
			if (e["paid"] == true) {
				continue;
			}
			e["n"] = std::min<int64_t>(g.n, e["n"].get<int64_t>() + progress(g, raid));
			if (e["n"] >= g.n) {
				e["paid"] = true;
				pay(g, save);
				paid.push_back({g, false});
			}
		}
	};
	held("daily", rules.daily);
	held("weekly", rules.weekly);
	for (const auto &[vendor, chain] : rules.tasks) {
		json &t = state["tasks"][vendor];
		const size_t step = t["step"].get<size_t>();
		if (step >= chain.size()) {
			continue;
		}
		const Goal &g = chain[step];
		t["n"] = std::min<int64_t>(g.n, t["n"].get<int64_t>() + progress(g, raid));
		if (t["n"] >= g.n && (g.item.empty() || give(g.item))) {
			pay(g, save);
			t = json{{"step", step + 1}, {"n", 0}};
			paid.push_back({g, true});
		}
	}
	return paid;
}

std::string reroll_contract(const ContractRules &rules, const std::string &name, int64_t now_s, int64_t slot, json &save) {
	json &state = save[save_rows::kContracts];
	refresh_contracts(rules, name, now_s, state);
	json &daily = state["daily"];
	if (slot < 0 || static_cast<size_t>(slot) >= daily.size()) {
		return "There is no such contract.";
	}
	const int64_t day = utc_day(now_s);
	if (state["rerolled"] == day) {
		return "You have already rerolled a contract today.";
	}
	json &e = daily[static_cast<size_t>(slot)];
	if (e["paid"] == true) {
		return "That contract is done.";
	}
	if (save.value(save_rows::kGold, int64_t{0}) < rules.reroll_gold) {
		return "Not enough gold.";
	}
	std::vector<bool> used(rules.daily.size(), false);
	for (const json &held : daily) {
		used[held["i"].get<size_t>()] = true;
	}
	size_t at = fnv(name + "|r" + std::to_string(day) + "|" + std::to_string(slot)) % rules.daily.size();
	while (used[at]) { // read_contract_rules keeps the pool larger than the dailies held
		at = (at + 1) % rules.daily.size();
	}
	e = json{{"i", at}, {"n", 0}, {"paid", false}};
	state["rerolled"] = day;
	save[save_rows::kGold] = save[save_rows::kGold].get<int64_t>() - rules.reroll_gold;
	return {};
}

} // namespace net
