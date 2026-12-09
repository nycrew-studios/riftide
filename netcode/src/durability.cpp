// Durability and repairs (#1995): see net/durability.h.
#include "net/durability.h"

#include <filesystem>
#include <fstream>

namespace net {

using nlohmann::json;

namespace {

bool whole(const json &o, const char *key, int64_t lo, int64_t hi, int32_t &out) {
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number_integer() || it->get<int64_t>() < lo || it->get<int64_t>() > hi) {
		return false;
	}
	out = it->get<int32_t>();
	return true;
}

} // namespace

bool load_durability_rules(const std::string &poses_dir, DurabilityRules &out, std::string &err) {
	out = DurabilityRules{};
	const std::string path = poses_dir + "/durability.json";
	if (!std::filesystem::exists(path)) {
		return true;
	}
	std::ifstream file(path);
	const json doc = json::parse(file, nullptr, false);
	DurabilityRules r;
	if (!doc.is_object() || !whole(doc, "max", 1, 10000, r.max) || !whole(doc, "wear_per_raid", 0, 10000, r.wear_per_raid) ||
			!whole(doc, "repair_permille_per_point", 0, 1000, r.repair_permille_per_point) ||
			!whole(doc, "max_loss_per_repair", 0, 10000, r.max_loss_per_repair) || !doc.contains("kinds") ||
			!doc["kinds"].is_array()) {
		err = "durability.json: max 1 to 10000, wear_per_raid, repair_permille_per_point (0 to 1000), "
			  "max_loss_per_repair and kinds (a list of item kinds)";
		return false;
	}
	for (const json &k : doc["kinds"]) {
		if (!k.is_string()) {
			err = "durability.json: kinds is a list of item kinds";
			return false;
		}
		r.kinds.insert(k.get<std::string>());
	}
	r.loaded = true;
	out = std::move(r);
	return true;
}

bool wears(const DurabilityRules &rules, const std::string &kind, int64_t value) {
	return rules.loaded && value > 0 && rules.kinds.count(kind) != 0;
}

std::pair<int32_t, int32_t> durability_of(const DurabilityRules &rules, const json &item) {
	const auto dur = item.is_object() ? item.find("dur") : item.end();
	if (dur == item.end() || !durability_ok(*dur)) {
		return {rules.max, rules.max};
	}
	return {(*dur)[0].get<int32_t>(), (*dur)[1].get<int32_t>()};
}

void set_durability(const DurabilityRules &rules, json &item, int32_t current, int32_t maximum) {
	if (current == rules.max && maximum == rules.max) {
		item.erase("dur");
	} else {
		item["dur"] = json::array({current, maximum});
	}
}

bool durability_ok(const json &v) {
	return v.is_array() && v.size() == 2 && v[0].is_number_integer() && v[1].is_number_integer() && v[0] >= 0 &&
			v[0] <= v[1] && v[1] <= 10000;
}

int64_t repair_cost(const DurabilityRules &rules, int64_t value, int32_t points) {
	const int64_t scaled = value * rules.repair_permille_per_point * points;
	return (scaled + 999) / 1000;
}

} // namespace net
