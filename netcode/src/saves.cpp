#include "net/saves.h"

#include "net/save_rows.h"
#include "saves_detail.h"

#include "combat/balance.h"
#include "combat/item_access.h"
#include "combat/loadout_meta.h"
#include "combat/raid.h"
#include "combat/replay.h"

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <nlohmann/json.hpp>
#include <system_error>
#ifndef _WIN32
#include <unistd.h>
#endif

namespace net {

using namespace save_detail; // defined here, shared with saves_settle.cpp and saves_skills.cpp

namespace {

using nlohmann::json;
namespace fs = std::filesystem;

constexpr uint32_t kMaxCapacity = 4096; // an item list's slots at most
constexpr const char *kWeaponSlot = "weapon"; // the worn slot a class's weapon goes in (#1003)
constexpr const char *kDefaultKind = "player"; // the actor kind without a classes field (actors.json)
// A developer lobby (#1363; saves.h): the save name that gets the grant (game/dev_mode.gd NAME) and the key and value
// open()'s text carries (DevMode.SERVER_KEY, SERVER_DEVELOPER).
constexpr const char *kDevName = "dev-mode";

// poses_dir/rel with poses/balance.json's numbers in it (#2078).
bool read_pose_json(const std::string &poses_dir, const std::string &rel, json &out, std::string &err) {
	std::string text;
	if (!combat::read_pose_file(poses_dir, rel, text, err)) {
		return false;
	}
	out = json::parse(text, nullptr, false);
	if (out.is_discarded()) {
		err = poses_dir + "/" + rel + ": not JSON";
		return false;
	}
	return true;
}

bool read_json(const std::string &path, json &out, std::string &err) {
	std::string text;
	if (!combat::read_text_file(path, text, err)) {
		return false;
	}
	out = json::parse(text, nullptr, false);
	if (out.is_discarded()) {
		err = path + ": not JSON";
		return false;
	}
	return true;
}

// A {file | files, key} reference: the value of `key` in each named poses/ file.
bool read_ref(const json &ref, const std::string &poses_dir, bool many, std::vector<json> &out, std::string &err) {
	const auto key = ref.is_object() ? ref.find("key") : ref.end();
	const auto file = ref.is_object() ? ref.find("file") : ref.end();
	const auto files = ref.is_object() && many ? ref.find("files") : ref.end();
	if (key == ref.end() || !key->is_string() || ref.size() != 2 || (file == ref.end()) == (files == ref.end())) {
		err = std::string("a reference is {") + (many ? "file | files" : "file") + ", key}";
		return false;
	}
	std::vector<std::string> names;
	if (file != ref.end() && file->is_string()) {
		names.push_back(file->get<std::string>());
	} else if (files != ref.end() && files->is_array()) {
		for (const json &f : *files) {
			names.push_back(f.is_string() ? f.get<std::string>() : std::string());
		}
	}
	if (names.empty()) {
		err = "a reference names no file";
		return false;
	}
	for (const std::string &name : names) {
		json doc;
		if (name.empty() || !read_pose_json(poses_dir, name, doc, err)) {
			err = name.empty() ? "a reference's file must be a name" : err;
			return false;
		}
		const auto it = doc.is_object() ? doc.find(key->get<std::string>()) : doc.end();
		if (it == doc.end()) {
			err = name + ": no \"" + key->get<std::string>() + "\"";
			return false;
		}
		out.push_back(*it);
	}
	return true;
}

bool read_ids(const json &ref, const std::string &poses_dir, SaveField &f, std::string &err) {
	std::vector<json> lists;
	if (!read_ref(ref, poses_dir, true, lists, err)) {
		return false;
	}
	for (const json &list : lists) {
		for (const json &entry : list.is_array() ? list : json::array()) {
			const json *id = entry.is_string() ? &entry : entry.is_object() && entry.contains("id") ? &entry["id"]
																									: nullptr;
			if (id == nullptr || !id->is_string()) {
				continue;
			}
			f.ids.insert(id->get<std::string>());
			if (entry.is_object() && entry.contains("stack")) {
				const json &stack = entry["stack"];
				if (!stack.is_number_integer() || stack < 1 || stack > combat::kMaxStack) {
					err = "an item stack limit must be in 1.." + std::to_string(combat::kMaxStack);
					return false;
				}
				f.stack_of[id->get<std::string>()] = stack.get<int32_t>();
			}
			if (entry.is_object() && entry.contains("slot") && entry["slot"].is_string()) {
				f.slot_of[id->get<std::string>()] = entry["slot"].get<std::string>();
			}
			if (entry.is_object() && entry.contains("class") && entry["class"].is_string()) {
				f.class_of[id->get<std::string>()] = combat::universal_armor(entry) ? "any" : entry["class"].get<std::string>();
			}
		}
	}
	if (f.ids.empty()) {
		err = "ids_from lists no ids";
		return false;
	}
	return true;
}

// A choice's classes_from (#1003): each class {id, kind, starting_kit: [item ids]} a value, its kit and kind kept;
// `first` is the first class's id, the field's default.
bool read_classes(const json &ref, const std::string &poses_dir, SaveField &f, std::string &first, std::string &err) {
	std::vector<json> lists;
	if (!read_ref(ref, poses_dir, false, lists, err)) {
		return false;
	}
	for (const json &c : lists[0].is_array() ? lists[0] : json::array()) {
		const auto id = c.is_object() ? c.find("id") : c.end();
		const auto kind = c.is_object() ? c.find("kind") : c.end();
		const auto kit = c.is_object() ? c.find("starting_kit") : c.end();
		if (id == c.end() || !id->is_string() || id->get<std::string>().empty() || kind == c.end() ||
				!kind->is_string() || kit == c.end() || !kit->is_array() || !f.ids.insert(id->get<std::string>()).second) {
			err = "classes_from: each class is {id (once), kind, starting_kit: [item ids]}";
			return false;
		}
		first = first.empty() ? id->get<std::string>() : first;
		f.kinds[id->get<std::string>()] = kind->get<std::string>();
		for (const json &item : *kit) {
			f.kits[id->get<std::string>()].push_back(item.is_string() ? item.get<std::string>() : std::string());
		}
	}
	if (f.ids.empty()) {
		err = "classes_from lists no classes";
		return false;
	}
	return true;
}

// ---- One function a kind: check a value in place. ----

bool check_int(const json &v, std::string &err) {
	if (!v.is_number_integer()) {
		err = "an integer";
		return false;
	}
	return true;
}

bool check_ids(const SaveField &f, const json &v, std::string &err) {
	if (!v.is_array()) {
		return false;
	}
	if (f.capacity > 0 && v.size() != f.capacity) {
		err = "needs " + std::to_string(f.capacity) + " slots";
		return false;
	}
	std::set<std::string> seen;
	for (const json &id : v) {
		if (!id.is_string()) {
			err = "unknown id " + id.dump();
			return false;
		}
		const std::string s = id.get<std::string>();
		if (f.capacity > 0 && s.empty()) {
			continue;
		}
		if (f.ids.count(s) == 0) {
			err = "unknown id " + id.dump();
			return false;
		}
		if (f.capacity > 0 && !seen.insert(s).second) {
			err = "duplicate id " + id.dump();
			return false;
		}
	}
	return true;
}

// An item {id, fir, count?} or null; count absent means one. Worn slots hold one.
bool check_item(const SaveField &f, const json &v, const std::string &slot, std::string &err) {
	if (v.is_null()) {
		return true;
	}
	const auto id = v.is_object() ? v.find("id") : v.end();
	const auto fir = v.is_object() ? v.find("fir") : v.end();
	if (id == v.end() || !id->is_string() || fir == v.end() || !fir->is_boolean() ||
			!item_extras_ok(v)) {
		err = "an item is {id, fir, count?, uid?, dur?} or null"; // #1994: uid 1 to 2^31 - 1; #1995: dur [now, max]
		return false;
	}
	if (f.ids.count(id->get<std::string>()) == 0) {
		err = "unknown item " + id->dump();
		return false;
	}
	const auto limit = f.stack_of.find(id->get<std::string>());
	const bool utility_slot = slot.rfind("utility_", 0) == 0;
	const int32_t max_count = (slot.empty() || utility_slot) && limit != f.stack_of.end() ? limit->second : 1;
	if (v.contains("count") && (!v["count"].is_number_integer() || v["count"] < 2 || v["count"] > max_count)) {
		err = "an item count must be in 2.." + std::to_string(max_count) + " (absent is one)";
		return false;
	}
	const auto made_for = f.slot_of.find(id->get<std::string>());
	if (!slot.empty() && (made_for == f.slot_of.end() || !combat::worn_fits(combat::worn_slot_from_name(made_for->second), combat::worn_slot_from_name(slot)))) {
		err = id->dump() + " is not worn on " + slot;
		return false;
	}
	return true;
}

bool check_items(const SaveField &f, const json &v, std::string &err) {
	if (!v.is_array() || v.size() > f.capacity) {
		err = "at most " + std::to_string(f.capacity) + " items";
		return false;
	}
	for (const json &item : v) {
		if (!check_item(f, item, {}, err)) {
			return false;
		}
	}
	return true;
}

} // namespace

namespace {

// #2263: the second weapon set's slots, gone from raid.json's worn_slots. A save from before keeps their items: each
// moves to the first free bag slot past the safe slot (#1999); with no room the kit is refused (moved aside).
bool retire_second_set(const SaveField &f, json &v, std::string &err) {
	json *worn = v.is_object() && v.contains("worn") && v["worn"].is_object() ? &v["worn"] : nullptr;
	json *bag = v.is_object() && v.contains("bag") && v["bag"].is_array() ? &v["bag"] : nullptr;
	if (worn == nullptr || bag == nullptr) {
		return true;
	}
	for (const char *slot : {"weapon_2", "shield_2"}) {
		if (!worn->contains(slot) || std::find(f.worn.begin(), f.worn.end(), slot) != f.worn.end()) {
			continue;
		}
		json item = (*worn)[slot];
		worn->erase(slot);
		if (item.is_null()) {
			continue;
		}
		size_t at = static_cast<size_t>(combat::kSafeBagSlot) + 1; // #1999: never the safe slot
		while (at < bag->size() && !(*bag)[at].is_null()) {
			++at;
		}
		if (at < f.capacity) {
			while (bag->size() <= at) {
				bag->push_back(nullptr);
			}
			(*bag)[at] = std::move(item);
		} else {
			err = std::string("worn ") + slot + ": the second weapon set is gone and the bag has no room for its item";
			return false;
		}
	}
	return true;
}

} // namespace

// A kit; a worn slot it lacks (a save from before that slot existed, #871) is filled with null in place, and the
// retired second weapon set's items move to the bag (#2263, retire_second_set).
bool save_detail::check_kit(const SaveField &f, json &v, std::string &err) {
	if (!retire_second_set(f, v, err)) {
		return false;
	}
	const auto worn = v.is_object() ? v.find("worn") : v.end();
	const auto bag = v.is_object() ? v.find("bag") : v.end();
	const auto belt = v.is_object() ? v.find("belt") : v.end();
	if (worn == v.end() || !worn->is_object() || worn->size() > f.worn.size() || bag == v.end() || belt == v.end() ||
			!belt->is_array() || belt->size() > static_cast<size_t>(combat::kBeltSlots) || v.size() != 3) {
		err = "a kit is {worn: {at most " + std::to_string(f.worn.size()) + " slots}, bag, belt (at most " +
				std::to_string(combat::kBeltSlots) + " counts)}";
		return false;
	}
	for (auto it = worn->begin(); it != worn->end(); ++it) {
		if (std::find(f.worn.begin(), f.worn.end(), it.key()) == f.worn.end()) {
			err = "worn " + it.key() + ": not a worn slot";
			return false;
		}
	}
	for (const std::string &slot : f.worn) {
		if (!worn->contains(slot)) {
			(*worn)[slot] = nullptr;
		}
		if (!check_item(f, (*worn)[slot], slot, err)) {
			err = "worn " + slot + ": " + err;
			return false;
		}
	}
	for (const json &count : *belt) {
		if (!count.is_number_unsigned()) {
			err = "a belt count is an integer >= 0";
			return false;
		}
	}
	return check_items(f, *bag, err);
}

namespace {

bool check_choice(const SaveField &f, const json &v, std::string &err) {
	if (!v.is_string() || f.ids.count(v.get<std::string>()) == 0) {
		err = "one of the field's values, not " + v.dump();
		return false;
	}
	return true;
}

// Player names (#1269): canonical, sorted, each once.
bool check_names(const json &v, std::string &err) {
	if (!v.is_array() || v.size() > kMaxFriends) {
		err = "at most " + std::to_string(kMaxFriends) + " names";
		return false;
	}
	std::string before;
	for (const json &entry : v) {
		std::string name;
		if (!entry.is_string() || !canonical_name(entry.get<std::string>(), name) || name != entry.get<std::string>() ||
				name <= before) {
			err = "player names, sorted, each once, not " + entry.dump();
			return false;
		}
		before = name;
	}
	return true;
}

bool check_value(const SaveField &f, json &v, std::string &err) {
	switch (f.kind) {
		case SaveField::Kind::kInt:
			return check_int(v, err);
		case SaveField::Kind::kIdList:
			return check_ids(f, v, err);
		case SaveField::Kind::kItemList:
			return check_items(f, v, err);
		case SaveField::Kind::kKit:
			return check_kit(f, v, err);
		case SaveField::Kind::kChoice:
			return check_choice(f, v, err);
		case SaveField::Kind::kNameList:
			return check_names(v, err);
	}
	return false;
}

} // namespace

json save_detail::empty_kit(const SaveField &f) {
	json worn = json::object();
	for (const std::string &slot : f.worn) {
		worn[slot] = nullptr;
	}
	return json{{"worn", worn}, {"bag", json::array()}, {"belt", json::array()}};
}

namespace {

// A kit default_from: item ids, each worn in its slot while free, else in the bag.
bool kit_from_ids(const SaveField &f, const json &ids, json &out, std::string &err) {
	out = empty_kit(f);
	for (const json &id : ids.is_array() ? ids : json()) {
		const json item{{"id", id}, {"fir", false}};
		const auto slot = id.is_string() ? f.slot_of.find(id.get<std::string>()) : f.slot_of.end();
		if (slot != f.slot_of.end() && out["worn"].contains(slot->second) && out["worn"][slot->second].is_null()) {
			out["worn"][slot->second] = item;
		} else {
			out["bag"].push_back(item);
		}
	}
	return ids.is_array() && check_kit(f, out, err);
}

bool read_field(const json &row, const std::string &poses_dir, SaveField &f, std::string &err) {
	static const std::map<std::string, SaveField::Kind> kinds{{"int", SaveField::Kind::kInt},
			{"id_list", SaveField::Kind::kIdList}, {"item_list", SaveField::Kind::kItemList},
			{"kit", SaveField::Kind::kKit}, {"choice", SaveField::Kind::kChoice},
			{"name_list", SaveField::Kind::kNameList}};
	const auto kind = row.is_object() ? row.find("kind") : row.end();
	const auto name = row.is_object() ? row.find("name") : row.end();
	if (name == row.end() || !name->is_string() || name->get<std::string>().empty() || kind == row.end() ||
			!kind->is_string() || kinds.count(kind->get<std::string>()) == 0) {
		err = "a field is {name, kind (int, id_list, item_list, kit, choice, name_list), default | default_from, ...}";
		return false;
	}
	f.name = name->get<std::string>();
	f.kind = kinds.at(kind->get<std::string>());
	const bool lists = f.kind != SaveField::Kind::kInt && f.kind != SaveField::Kind::kChoice &&
			f.kind != SaveField::Kind::kNameList;
	const bool holds = f.kind == SaveField::Kind::kItemList || f.kind == SaveField::Kind::kKit;
	std::string first_class; // classes_from's first class: the default
	err.clear();
	for (auto it = row.begin(); it != row.end(); ++it) {
		const std::string &k = it.key();
		std::vector<json> values;
		if (k == "ids_from" && lists) {
			if (!read_ids(*it, poses_dir, f, err)) {
				break;
			}
		} else if (k == "capacity_from" && holds) {
			const uint32_t most = f.kind == SaveField::Kind::kKit ? combat::kMaxBagSlots : kMaxCapacity;
			if (!read_ref(*it, poses_dir, false, values, err) || !values[0].is_number_unsigned() ||
					values[0].get<uint64_t>() > most) {
				err = "capacity_from must name an integer from 0 to " + std::to_string(most);
				break;
			}
			f.capacity = static_cast<uint32_t>(values[0].get<uint64_t>());
		} else if (k == "slots_from" && f.kind == SaveField::Kind::kKit) {
			if (!read_ref(*it, poses_dir, false, values, err) || !values[0].is_array() ||
					values[0].size() != static_cast<size_t>(combat::kWornSlots)) {
				err = "slots_from must name " + std::to_string(combat::kWornSlots) + " worn slots";
				break;
			}
			for (const json &slot : values[0]) {
				f.worn.push_back(slot.is_string() ? slot.get<std::string>() : std::string());
			}
		} else if (k == "values" && f.kind == SaveField::Kind::kChoice) {
			for (const json &v : it->is_array() ? *it : json::array()) {
				if (!v.is_string() || v.get<std::string>().empty() || !f.ids.insert(v.get<std::string>()).second) {
					err = "values are names, each once";
					break;
				}
			}
			if (err.empty() && f.ids.empty()) {
				err = "values must list at least one name";
			}
			if (!err.empty()) {
				break;
			}
		} else if (k == "slots" && f.kind == SaveField::Kind::kIdList) {
			if (!it->is_number_unsigned() || it->get<uint64_t>() == 0 || it->get<uint64_t>() > 32) {
				err = "slots must be an integer in 1..32";
				break;
			}
			f.capacity = static_cast<uint32_t>(it->get<uint64_t>());
		} else if (k == "classes_from" && f.kind == SaveField::Kind::kChoice && !row.contains("values")) {
			if (!read_classes(*it, poses_dir, f, first_class, err)) {
				break;
			}
		} else if (k != "name" && k != "kind" && k != "default" && k != "default_from" && k != "notes") {
			err = "unknown key \"" + k + "\"";
			break;
		}
	}
	if (!err.empty()) {
		err = "field " + f.name + ": " + err;
		return false;
	}
	if (lists && f.ids.empty()) {
		err = "field " + f.name + ": needs ids_from";
		return false;
	}
	if (f.kind == SaveField::Kind::kChoice && f.ids.empty()) {
		err = "field " + f.name + ": needs values";
		return false;
	}
	if (f.kind == SaveField::Kind::kKit && f.worn.size() != static_cast<size_t>(combat::kWornSlots)) {
		err = "field " + f.name + ": needs slots_from";
		return false;
	}
	// The default: given, or read from a poses/ file (a kit's as item ids); classes_from's is its first class.
	if (row.contains("default") == row.contains("default_from") && first_class.empty()) {
		err = "field " + f.name + ": needs default or default_from, not both";
		return false;
	}
	if (!first_class.empty() && (row.contains("default") || row.contains("default_from"))) {
		err = "field " + f.name + ": classes_from's default is its first class";
		return false;
	}
	json value = row.contains("default") ? row["default"] : json(first_class);
	std::vector<json> from;
	if (row.contains("default_from") && !read_ref(row["default_from"], poses_dir, false, from, err)) {
		err = "field " + f.name + ": default_from: " + err;
		return false;
	}
	if (!from.empty()) {
		value = from[0];
	}
	if (f.kind == SaveField::Kind::kKit && !from.empty() && !kit_from_ids(f, from[0], value, err)) {
		err = "field " + f.name + ": the starting kit: " + err;
		return false;
	}
	if (!check_value(f, value, err)) {
		err = "field " + f.name + ": the default: " + err;
		return false;
	}
	f.default_json = value.dump();
	return true;
}

bool is_header(const std::string &name) {
	return std::ranges::any_of(save_rows::kHeader, [&name](const char *key) { return name == key; });
}

} // namespace

const SaveField &save_detail::kit_field(const SaveRules &rules) {
	return rules.fields[rules.kit];
}

namespace {

// Checks a loaded save and fills what the list names and it lacks; anything else it holds is left as it is.
bool check_save(const SaveRules &rules, const std::string &name, json &save, std::string &err) {
	const auto has = [&save](const char *key) { return save.is_object() && save.contains(key); };
	if (!has("version") || save["version"] != rules.version || !has("name") || save["name"] != name ||
			!has("created") || !save["created"].is_string() || !has("last_seen") || !save["last_seen"].is_string()) {
		err = "the header needs version " + std::to_string(rules.version) + ", name " + name + ", created, last_seen";
		return false;
	}
	for (const SaveField &f : rules.fields) {
		if (!save.contains(f.name)) {
			save[f.name] = json::parse(f.default_json);
		}
		if (!check_value(f, save[f.name], err)) {
			err = f.name + ": " + err;
			return false;
		}
	}
	if (save.contains("equipment_recovery")) {
		const json &items = save["equipment_recovery"];
		if (!items.is_array() || !std::all_of(items.begin(), items.end(), [&](const json &item) {
				return !item.is_null() && check_item(kit_field(rules), item, {}, err);
			})) {
			err = "invalid recovery inventory";
			return false;
		}
	}
	if (save.contains(kAuthHashKey) && !save[kAuthHashKey].is_string()) {
		err = "auth_hash must be a string";
		return false;
	}
	json &escrow = save["escrow"]; // null when absent
	const auto raid_id = escrow.is_object() ? escrow.find("raid_id") : escrow.end();
	if (!escrow.is_null() && (raid_id == escrow.end() || !raid_id->is_number_unsigned() || !escrow.contains("kit") || escrow.size() != 2 || !check_kit(kit_field(rules), escrow["kit"], err))) {
		err = "escrow is null or {raid_id, kit}" + (err.empty() ? "" : ": " + err);
		return false;
	}
	return true;
}

// #23. Dive requests Charter gear for a missing weapon or tunic. Issue its potions only to the
// departing raid. Neither a cancelled queue nor a failed launch can put free stacks in the Vault.
void add_charter_potions(const SaveField &f, const json &worn, SavedKit &out) {
	const auto charter = [&](const char *slot) {
		return worn.contains(slot) && worn[slot].is_object() && worn[slot].value("origin", "") == "charter";
	};
	const auto limit = f.stack_of.find("healing_potion");
	if ((!charter("weapon") && !charter("body")) || limit == f.stack_of.end() || limit->second < 2) {
		return;
	}
	const auto potion = [](const std::optional<SavedItem> &item) { return item && item->id == "healing_potion"; };
	if (std::any_of(out.bag.begin(), out.bag.end(), potion) || std::any_of(out.worn.begin(), out.worn.end(), potion)) {
		return;
	}
	for (size_t i = 0; i < f.worn.size(); ++i) {
		if (!out.worn[i] && combat::worn_fits(combat::WORN_UTILITY, combat::worn_slot_from_name(f.worn[i]))) {
			out.worn[i] = SavedItem{"healing_potion", false, 2};
			return;
		}
	}
}

// SPEC-0030 AC-1. Validate the saved attributes before escrow moves any item.
// Only a 3- or 4-life dur pair supplies lives. Older point totals stay in the account.
bool saved_attributes(const json &v, SavedItem &item) {
	json fields = json::object();
	for (const char *key : {"rarity", "perks", "lives_remaining", "max_lives", "extracted"}) {
		if (v.contains(key)) {
			fields[key] = v[key];
		}
	}
	if (v.contains("mythic_passive_id") && !v["mythic_passive_id"].is_null()) {
		fields["mythic_passive_id"] = v["mythic_passive_id"];
	}
	if (const auto d = v.find("dur"); d != v.end()) {
		if ((*d)[0] == 0 || (*d)[1] < combat::phase1::kMinDurabilityLives) {
			return false;
		}
		if ((*d)[1] <= combat::phase1::kMaxDurabilityLives) {
			if ((fields.contains("lives_remaining") && fields["lives_remaining"] != (*d)[0]) ||
					(fields.contains("max_lives") && fields["max_lives"] != (*d)[1])) {
				return false;
			}
			fields["lives_remaining"] = (*d)[0];
			fields["max_lives"] = (*d)[1];
		}
	}
	combat::ItemMetaOverride meta{};
	if (!combat::parse_loadout_meta(fields, meta)) {
		return false;
	}
	item.rarity = meta.rarity;
	item.lives_remaining = meta.lives_remaining;
	item.max_lives = meta.max_lives;
	item.mythic_passive_id = meta.mythic_passive_id;
	std::copy_n(meta.perks, item.perks.size(), item.perks.begin());
	item.has_extracted = v.contains("extracted");
	item.extracted = item.has_extracted ? meta.extracted != 0 : item.fir;
	return true;
}

bool to_kit(const SaveField &f, const json &kit, SavedKit &out, std::string &err) {
	const auto append = [&err](auto &slots, const json &v) {
		if (v.is_null()) {
			slots.emplace_back(std::nullopt);
			return true;
		}
		SavedItem item{v["id"].get<std::string>(), v["fir"].get<bool>(), v.value("count", 1), v.value("uid", 0u)};
		if (!saved_attributes(v, item)) {
			err = "invalid raid attributes for " + item.id;
			return false;
		}
		slots.emplace_back(std::move(item));
		return true;
	};
	for (const std::string &slot : f.worn) {
		if (!append(out.worn, kit["worn"][slot])) {
			return false;
		}
	}
	for (const json &v : kit["bag"]) {
		if (!append(out.bag, v)) {
			return false;
		}
	}
	for (const json &count : kit["belt"]) {
		out.belt.push_back(count.get<int64_t>());
	}
	add_charter_potions(f, kit["worn"], out);
	return true;
}

std::string compact_time(int64_t unix_s) {
	std::string text = utc_text(unix_s);
	std::erase(text, '-');
	std::erase(text, ':');
	return text;
}

// Self-contained RFC 6234 SHA-256 hex digest (zero external dependencies, no exceptions).
std::string sha256_hex(std::string_view input) {
	static constexpr uint32_t kK[64] = {
		0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
		0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
		0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
		0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
		0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
		0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
		0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
		0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u,
	};
	uint32_t h[8] = {
		0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
		0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u,
	};

	const uint64_t bit_len = static_cast<uint64_t>(input.size()) * 8u;
	std::vector<uint8_t> msg(input.begin(), input.end());
	msg.push_back(0x80u);
	while ((msg.size() % 64u) != 56u) {
		msg.push_back(0x00u);
	}
	for (int i = 7; i >= 0; --i) {
		msg.push_back(static_cast<uint8_t>((bit_len >> (i * 8)) & 0xFFu));
	}

	auto rotr = [](uint32_t v, unsigned bits) -> uint32_t {
		return (v >> bits) | (v << (32u - bits));
	};

	uint32_t w[64];
	for (size_t chunk = 0; chunk < msg.size(); chunk += 64u) {
		for (int i = 0; i < 16; ++i) {
			const size_t o = chunk + static_cast<size_t>(i) * 4u;
			w[i] = (uint32_t{msg[o]} << 24) | (uint32_t{msg[o + 1]} << 16) |
					(uint32_t{msg[o + 2]} << 8) | uint32_t{msg[o + 3]};
		}
		for (int i = 16; i < 64; ++i) {
			const uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
			const uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
			w[i] = w[i - 16] + s0 + w[i - 7] + s1;
		}
		uint32_t a = h[0], b = h[1], c = h[2], d = h[3];
		uint32_t e = h[4], f = h[5], g = h[6], hh = h[7];
		for (int i = 0; i < 64; ++i) {
			const uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
			const uint32_t ch = (e & f) ^ ((~e) & g);
			const uint32_t temp1 = hh + S1 + ch + kK[i] + w[i];
			const uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
			const uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
			const uint32_t temp2 = S0 + maj;
			hh = g;
			g = f;
			f = e;
			e = d + temp1;
			d = c;
			c = b;
			b = a;
			a = temp1 + temp2;
		}
		h[0] += a;
		h[1] += b;
		h[2] += c;
		h[3] += d;
		h[4] += e;
		h[5] += f;
		h[6] += g;
		h[7] += hh;
	}

	static constexpr char kHex[] = "0123456789abcdef";
	std::string out;
	out.reserve(64);
	for (uint32_t word : h) {
		for (int shift = 28; shift >= 0; shift -= 4) {
			out.push_back(kHex[(word >> shift) & 0xFu]);
		}
	}
	return out;
}

bool constant_time_equal(std::string_view a, std::string_view b) {
	if (a.size() != b.size()) {
		return false;
	}
	uint8_t diff = 0;
	for (size_t i = 0; i < a.size(); ++i) {
		diff |= static_cast<uint8_t>(a[i] ^ b[i]);
	}
	return diff == 0;
}

std::string auth_token_hash(const std::string &name, std::string_view token) {
	std::string preimage;
	preimage.reserve(16 + name.size() + 1 + token.size());
	preimage.append("riftide-auth-v1:");
	preimage.append(name);
	preimage.push_back(':');
	preimage.append(token);
	return sha256_hex(preimage);
}

} // namespace

std::string utc_text(int64_t unix_s) {
	using namespace std::chrono;
	const sys_seconds at{seconds(unix_s)};
	const sys_days day = floor<days>(at);
	const year_month_day ymd(day);
	const hh_mm_ss<seconds> hms(at - day);
	char text[32];
	std::snprintf(text, sizeof(text), "%04d-%02u-%02uT%02d:%02d:%02dZ", static_cast<int>(ymd.year()),
			static_cast<unsigned>(ymd.month()), static_cast<unsigned>(ymd.day()), static_cast<int>(hms.hours().count()),
			static_cast<int>(hms.minutes().count()), static_cast<int>(hms.seconds().count()));
	return text;
}

bool parse_save_rules(std::string_view save_json, const std::string &poses_dir, SaveRules &out, std::string &err) {
	const json doc = json::parse(save_json, nullptr, false);
	const auto version = doc.is_object() ? doc.find("version") : doc.end();
	const auto fields = doc.is_object() ? doc.find("fields") : doc.end();
	if (doc.is_discarded() || !doc.is_object() || !doc.contains("schema") || doc["schema"] != 1 || version == doc.end() ||
			!version->is_number_unsigned() || version->get<uint64_t>() == 0 || version->get<uint64_t>() > UINT32_MAX ||
			fields == doc.end() || !fields->is_array()) {
		err = "save.json: needs schema 1, version (from 1) and fields (a list)";
		return false;
	}
	for (auto it = doc.begin(); it != doc.end(); ++it) {
		if (it.key() != "schema" && it.key() != "notes" && it.key() != "version" && it.key() != "fields") {
			err = "save.json: unknown key \"" + it.key() + "\"";
			return false;
		}
	}
	SaveRules rules;
	rules.version = static_cast<uint32_t>(version->get<uint64_t>());
	std::set<std::string> names;
	size_t kits = 0;
	json rows; // the rows with each "per" row made one a vendor (save_rows.h)
	if (!expand_per_rows(*fields, poses_dir, rows, err)) { // its err names save.json
		return false;
	}
	for (const json &row : rows) {
		SaveField f;
		if (!read_field(row, poses_dir, f, err)) {
			err = "save.json: " + err;
			return false;
		}
		if (is_header(f.name) || !names.insert(f.name).second) {
			err = "save.json: field " + f.name + " is the header's, escrow, or named twice";
			return false;
		}
		if (f.kind == SaveField::Kind::kKit) {
			rules.kit = rules.fields.size();
			++kits;
		}
		if (!f.kits.empty() && rules.classes) {
			err = "save.json: field " + f.name + ": only one field takes classes_from";
			return false;
		}
		if (!f.kits.empty()) {
			rules.classes = rules.fields.size();
		}
		if (f.kind == SaveField::Kind::kItemList && !rules.stash) {
			rules.stash = rules.fields.size();
		}
		rules.fields.push_back(std::move(f));
	}
	if (kits != 1) {
		err = "save.json: needs exactly one kit field (what goes into a raid)";
		return false;
	}
	if (rules.classes) { // each class's starting kit must be a kit (#1003)
		const SaveField &k = rules.fields[rules.kit];
		for (const auto &[id, ids] : rules.fields[*rules.classes].kits) {
			json kit;
			if (!kit_from_ids(k, json(ids), kit, err)) {
				err = "save.json: class " + id + "'s starting_kit: " + err;
				return false;
			}
		}
	}
	out = std::move(rules);
	return true;
}

bool load_dev_grant(const std::string &poses_dir, const SaveRules &rules, DevGrant &out, std::string &err) {
	json dev;
	json progression;
	json classes;
	if (!read_pose_json(poses_dir, "dev_mode.json", dev, err) ||
			!read_pose_json(poses_dir, "progression.json", progression, err) ||
			!read_pose_json(poses_dir, "expedition/classes.json", classes, err)) {
		return false;
	}
	const auto whole = [](const json &doc, const char *key) {
		const auto it = doc.is_object() ? doc.find(key) : doc.end();
		return it != doc.end() && it->is_number_integer() && it->get<int64_t>() >= 0 ? it->get<int64_t>() : int64_t{-1};
	};
	const int64_t gold = whole(dev, "gold");
	const int64_t max_level = whole(progression, "max_level");
	const int64_t per_level = whole(progression, "points_per_level");
	const auto rows = progression.is_object() ? progression.find("level_xp") : progression.end();
	if (gold < 0 || max_level < 1 || per_level < 0 || rows == progression.end() || !rows->is_array() ||
			rows->size() < static_cast<size_t>(max_level) ||
			!(*rows)[static_cast<size_t>(max_level - 1)].is_number_integer()) {
		err = "the developer grant needs dev_mode.json's gold and progression.json's max_level (1 or more), "
			  "points_per_level and level_xp (max_level rows of integers)";
		return false;
	}
	DevGrant grant;
	grant.ints = {{"gold", gold}, {"level", max_level}, {"xp", (*rows)[static_cast<size_t>(max_level - 1)].get<int64_t>()},
			{"skill_points", max_level * per_level}};
	for (const auto &entry : grant.ints) {
		const std::string &field = entry.first;
		const bool is_int = std::any_of(rules.fields.begin(), rules.fields.end(), [&field](const SaveField &f) {
			return f.name == field && f.kind == SaveField::Kind::kInt;
		});
		if (!is_int) {
			err = "the developer grant: save.json has no int field " + field;
			return false;
		}
	}
	const auto list = classes.is_object() ? classes.find("classes") : classes.end();
	for (const json &c : list != classes.end() && list->is_array() ? *list : json::array()) {
		const auto kit = c.is_object() ? c.find("full_kit") : c.end();
		if (kit == c.end() || !kit->is_array()) {
			err = "expedition/classes.json: every class needs a full_kit (item ids), the developer grant";
			return false;
		}
		for (const json &id : *kit) {
			grant.stash.push_back(id.is_string() ? id.get<std::string>() : std::string());
		}
	}
	if (grant.stash.empty() || !rules.stash) {
		err = "the developer grant needs classes.json's classes with their full_kit and a stash field in save.json";
		return false;
	}
	const SaveField &stash_field = rules.fields[*rules.stash];
	json stash = json::parse(stash_field.default_json); // what a new save's stash holds before the grant
	for (const std::string &id : grant.stash) {
		stash.push_back(json{{"id", id}, {"fir", false}});
	}
	if (!check_items(stash_field, stash, err)) {
		err = "the developer grant's stash (classes.json full_kit): " + err;
		return false;
	}
	out = std::move(grant);
	return true;
}

// ---- The store. ----

Loaded save_detail::load(const FileSaveStore &store, const std::string &name, int64_t now_s, json &save) {
	const std::string path = store.path_of(name);
	std::error_code ec;
	if (!fs::exists(path, ec)) {
		return Loaded::kMissing;
	}
	std::string err;
	if (read_json(path, save, err) && fit_skills(store.rules(), save, store.developer()) && check_save(store.rules(), name, save, err)) {
		return Loaded::kOk;
	}
	// Moved aside, never overwritten: a free <name>.bad-<time>[-n].
	const std::string aside = path.substr(0, path.size() - 5) + ".bad-" + compact_time(now_s);
	std::string target = aside;
	for (int n = 2; fs::exists(target, ec); ++n) {
		target = aside + "-" + std::to_string(n);
	}
	fs::rename(path, target, ec);
	std::fprintf(stderr, "saves: %s: %s; moved to %s\n", path.c_str(), err.c_str(), target.c_str());
	return Loaded::kBad;
}

namespace {

// `name`'s starting save; on a developer lobby (`developer`), "dev-mode"'s has the grant (#1363; load_dev_grant
// checked it against the rules).
json starting_save(const SaveRules &rules, const std::optional<DevGrant> &developer, const std::string &name,
		int64_t now_s) {
	json save{{"version", rules.version}, {"name", name}, {"created", utc_text(now_s)},
			{"last_seen", utc_text(now_s)}, {"escrow", nullptr}};
	for (const SaveField &f : rules.fields) {
		save[f.name] = json::parse(f.default_json);
	}
	if (rules.classes) { // #1003: the kit is the class's starting kit (parse_save_rules checked it)
		const SaveField &c = rules.fields[*rules.classes];
		std::string err;
		kit_from_ids(kit_field(rules), json(c.kits.at(save[c.name].get<std::string>())), save[kit_field(rules).name], err);
	}
	if (developer && name == kDevName) {
		for (const auto &[field, value] : developer->ints) {
			save[field] = value;
		}
		json &stash = save[rules.fields[*rules.stash].name];
		for (const std::string &id : developer->stash) {
			stash.push_back(json{{"id", id}, {"fir", false}});
		}
	}
	return save;
}

// `item` into the first free slot of `list` (an item list of at most `capacity`); false when there is none.
bool put_in(json &list, uint32_t capacity, const json &item) {
	for (json &slot : list) {
		if (slot.is_null()) {
			slot = item;
			return true;
		}
	}
	if (list.size() < capacity) {
		list.push_back(item);
		return true;
	}
	return false;
}

} // namespace

// #1003 (saves.h, "The class's weapon"): the worn weapon follows the save's class; `fill` gives an empty weapon slot
// the class's starter weapon.
void save_detail::fit_class(const SaveRules &rules, json &save, bool fill) {
	if (!rules.classes) {
		return;
	}
	const SaveField &c = rules.fields[*rules.classes];
	const SaveField &k = kit_field(rules);
	const std::string cls = save[c.name].get<std::string>();
	json &kit = save[k.name];
	json &weapon = kit["worn"][kWeaponSlot];
	const auto wields = [&k, &cls](const std::string &id) {
		const auto of = k.class_of.find(id);
		return of != k.class_of.end() && (of->second == "any" || of->second == cls);
	};
	json waiting = save.value("equipment_recovery", json::array());
	for (auto &slot : kit["worn"]) {
		if (slot.is_object() && !wields(slot.at("id").get<std::string>())) {
			waiting.push_back(slot);
			slot = nullptr;
		}
	}
	json remaining = json::array();
	for (const json &item : waiting) {
		if (rules.stash && put_in(save[rules.fields[*rules.stash].name], rules.fields[*rules.stash].capacity, item)) {
			continue;
		}
		if (!put_in(kit["bag"], k.capacity, item)) {
			remaining.push_back(item);
		}
	}
	if (remaining.empty()) {
		save.erase("equipment_recovery");
	} else {
		save["equipment_recovery"] = std::move(remaining);
	}
	if (!fill || !weapon.is_null()) {
		return;
	}
	for (const std::string &id : c.kits.at(cls)) {
		const auto slot = k.slot_of.find(id);
		if (slot != k.slot_of.end() && slot->second == kWeaponSlot && wields(id)) {
			weapon = json{{"id", id}, {"fir", false}};
			return;
		}
	}
}

bool save_detail::write_file(const FileSaveStore &store, json &save, std::string &err) {
	save["rev"] = save_rev(save) + 1; // #1886: every write is a change the client can tell (saves.h)
	const std::string path = store.path_of(save["name"].get<std::string>());
	const std::string temporary = path + ".tmp";
	std::error_code ec;
	fs::create_directories(fs::path(path).parent_path(), ec);
	// On the disk before the rename, so a crash leaves the old save or the new one, never half of one.
	const std::string text = save.dump(1, '\t') + "\n";
	std::FILE *file = std::fopen(temporary.c_str(), "wb");
	bool written = file != nullptr && std::fwrite(text.data(), 1, text.size(), file) == text.size() &&
			std::fflush(file) == 0;
#ifndef _WIN32
	written = written && fsync(fileno(file)) == 0;
#endif
	if (file == nullptr || std::fclose(file) != 0 || !written) {
		err = "cannot write " + temporary;
		return false;
	}
	fs::rename(temporary, path, ec);
	if (ec) {
		err = "cannot rename " + temporary + ": " + ec.message();
		return false;
	}
	return true;
}

FileSaveStore::FileSaveStore(std::string dir, SaveRules rules, std::function<int64_t()> unix_now) :
		dir_(std::move(dir)),
		rules_(std::move(rules)),
		unix_now_(std::move(unix_now)) {}

bool FileSaveStore::verify_token(std::string_view name_view, std::string_view token) {
	const std::string name(name_view);
	json save;
	const Loaded loaded = load(*this, name, unix_now_(), save);
	if (loaded == Loaded::kOk && save.contains(kAuthHashKey) && save[kAuthHashKey].is_string() &&
			!save[kAuthHashKey].get<std::string>().empty()) {
		if (token.empty()) {
			return false;
		}
		return constant_time_equal(auth_token_hash(name, token), save[kAuthHashKey].get<std::string>());
	}
	if (token.empty()) {
		pending_auth_hash_.erase(name);
		return true;
	}
	if (token.size() < 16 || token.size() > 64) {
		return false;
	}
	pending_auth_hash_[name] = auth_token_hash(name, token);
	return true;
}

std::string FileSaveStore::open(std::string_view name_view) {
	const std::string name(name_view);
	const int64_t now_s = unix_now_();
	json save;
	if (load(*this, name, now_s, save) != Loaded::kOk) {
		save = starting_save(rules_, developer_, name, now_s);
	}
	if (const auto it = pending_auth_hash_.find(name); it != pending_auth_hash_.end()) {
		if (!save.contains(kAuthHashKey) || !save[kAuthHashKey].is_string() ||
				save[kAuthHashKey].get<std::string>().empty()) {
			save[kAuthHashKey] = it->second;
		}
		pending_auth_hash_.erase(it);
	}
	fit_class(rules_, save, false);
	save["last_seen"] = utc_text(now_s);
	save.erase(kModeKey); // never in the file: only a developer lobby says it, in what it sends (saves.h)
	std::string err;
	if (!write(*this, save, err, bare_row(name, "open"))) {
		std::fprintf(stderr, "saves: %s\n", err.c_str());
		return {};
	}
	return sent_text(*this, std::move(save));
}

bool FileSaveStore::escrow(const std::string &name, uint32_t raid_id, SavedKit &kit, std::string &err) {
	const int64_t now_s = unix_now_();
	json save;
	const Loaded loaded = load(*this, name, now_s, save);
	if (loaded == Loaded::kBad) {
		err = name + ": invalid save at raid entry";
		return false;
	}
	if (loaded == Loaded::kMissing) {
		save = starting_save(rules_, developer_, name, now_s);
	}
	if (!save["escrow"].is_null()) {
		err = name + ": already in escrow for raid " + save["escrow"]["raid_id"].dump();
		return false;
	}
	// SPEC-0031 AC-1. Capture the purchased tier before any kit or UID changes.
	SavedKit departing;
	const json ward = save.value(save_rows::kHideoutWardShrine, json(1));
	if (!ward.is_number_integer() || (ward.is_number_unsigned() && ward.get<uint64_t>() > INT64_MAX) ||
			!combat::valid_ward_tier(ward.get<int64_t>())) {
		err = name + ": invalid Ward Shrine tier";
		return false;
	}
	departing.ward_tier = ward.get<int32_t>();
	fit_class(rules_, save, true);
	const SaveField &f = kit_field(rules_);
	// Give unstamped legacy items and any class fallback the same UID in the roster and escrow.
	stamp_uids(*this, rules_, save);
	if (!to_kit(f, save[f.name], departing, err)) {
		return false;
	}
	save["escrow"] = json{{"raid_id", raid_id}, {"kit", save[f.name]}};
	save[f.name] = empty_kit(f);
	if (!write(*this, save, err, kit_row("escrow", raid_id, f, save["escrow"]["kit"], -1, "escrow"))) {
		return false;
	}
	kit = std::move(departing);
	return true;
}

bool FileSaveStore::give_back(const std::string &name, uint32_t raid_id, std::string &err) {
	json save;
	if (load(*this, name, unix_now_(), save) != Loaded::kOk || !save["escrow"].is_object() ||
			(raid_id != 0 && save["escrow"]["raid_id"] != raid_id)) {
		err = name + ": no escrow to give back";
		return false;
	}
	const json escrow = std::exchange(save["escrow"], nullptr);
	save[kit_field(rules_).name] = escrow["kit"];
	fit_class(rules_, save, false);
	return write(*this, save, err, kit_row("give_back", escrow["raid_id"], kit_field(rules_), escrow["kit"], 1, "escrow"));
}

namespace {

const SaveField *choice_field(const SaveRules &rules, std::string_view field) {
	for (const SaveField &f : rules.fields) {
		if (f.name == field && f.kind == SaveField::Kind::kChoice) {
			return &f;
		}
	}
	return nullptr;
}

} // namespace

std::string FileSaveStore::choice(const std::string &name, std::string_view field, std::string &err) const {
	const SaveField *f = choice_field(rules_, field);
	if (f == nullptr) {
		err = std::string(field) + " is not a choice field";
		return {};
	}
	json save;
	const Loaded loaded = load(*this, name, unix_now_(), save);
	if (loaded == Loaded::kBad) {
		err = name + ": the save could not be read";
		return {};
	}
	// A save not written yet, or one from before the field (check_save filled it), holds its default.
	return loaded == Loaded::kOk ? save[f->name].get<std::string>() : json::parse(f->default_json).get<std::string>();
}

std::string FileSaveStore::set_choice(std::string_view name_view, std::string_view field, std::string_view value) {
	const SaveField *f = choice_field(rules_, field);
	if (f == nullptr) {
		return "field";
	}
	if (std::string refused = save_detail::choice_refusal(*this, *f, name_view, value); !refused.empty()) {
		return refused; // #2047: a parked class outside a developer lobby too
	}
	const std::string name(name_view);
	const int64_t now_s = unix_now_();
	json save;
	if (load(*this, name, now_s, save) != Loaded::kOk) {
		save = starting_save(rules_, developer_, name, now_s);
	}
	save[f->name] = save_detail::kept_choice(*this, *f, save, value); // #2047: a saved parked class stays
	if (rules_.classes && &rules_.fields[*rules_.classes] == f) {
		// The lobby's welcome reads active_class_id first, so a class picked here must land there too, or a
		// reconnect plays the old one. Only a launch class fits that field; a parked class kept above does not.
		const SaveField *active = choice_field(rules_, save_rows::kActiveClassId);
		if (active != nullptr && active->ids.count(std::string(value)) != 0) {
			save[save_rows::kActiveClassId] = std::string(value);
		}
		fit_class(rules_, save, true);
	}
	std::string err;
	if (!write(*this, save, err)) {
		std::fprintf(stderr, "saves: %s\n", err.c_str());
		return "save";
	}
	return {};
}

namespace {

bool has_name_list(const SaveRules &rules, const char *field) {
	return std::any_of(rules.fields.begin(), rules.fields.end(), [field](const SaveField &f) {
		return f.name == field && f.kind == SaveField::Kind::kNameList;
	});
}

bool has_friends(const SaveRules &rules) {
	return has_name_list(rules, save_rows::kFriends) && has_name_list(rules, save_rows::kRequestsIn) &&
			has_name_list(rules, save_rows::kRequestsOut);
}

} // namespace

bool FileSaveStore::friends(std::string_view name_view, FriendLists &out) {
	const std::string name(name_view);
	json save;
	if (!has_friends(rules_) || load(*this, name, unix_now_(), save) != Loaded::kOk) {
		return false;
	}
	out.friends = save[save_rows::kFriends].get<std::vector<std::string>>();
	out.requests_in = save[save_rows::kRequestsIn].get<std::vector<std::string>>();
	out.requests_out = save[save_rows::kRequestsOut].get<std::vector<std::string>>();
	return true;
}

bool FileSaveStore::set_friends(std::string_view name_view, const FriendLists &lists) {
	const std::string name(name_view);
	json save;
	json friends = lists.friends;
	json requests_in = lists.requests_in;
	json requests_out = lists.requests_out;
	std::string err;
	if (!has_friends(rules_) || !check_names(friends, err) || !check_names(requests_in, err) ||
			!check_names(requests_out, err) || load(*this, name, unix_now_(), save) != Loaded::kOk) {
		return false;
	}
	save[save_rows::kFriends] = std::move(friends);
	save[save_rows::kRequestsIn] = std::move(requests_in);
	save[save_rows::kRequestsOut] = std::move(requests_out);
	if (!write(*this, save, err)) {
		std::fprintf(stderr, "saves: %s\n", err.c_str());
		return false;
	}
	return true;
}

std::string FileSaveStore::actor_kind(const std::string &name) const {
	if (!rules_.classes) {
		return kDefaultKind;
	}
	const SaveField &c = rules_.fields[*rules_.classes];
	std::string err;
	const auto kind = c.kinds.find(played_class(rules_.skills, choice(name, c.name, err), developer())); // #2047
	return kind != c.kinds.end() ? kind->second : kDefaultKind;
}

std::string FileSaveStore::edit(std::string_view name_view, const std::function<std::string(std::string &)> &change) {
	const std::string name(name_view);
	json save;
	if (load(*this, name, unix_now_(), save) != Loaded::kOk) {
		return "save";
	}
	const std::string before = save.dump();
	std::string text = before;
	std::string refusal = change(text);
	if (!refusal.empty() || text == before) {
		return refusal;
	}
	save = json::parse(text, nullptr, false);
	std::string err;
	if (!check_save(rules_, name, save, err) || !write(*this, save, err)) {
		std::fprintf(stderr, "saves: %s: %s\n", name.c_str(), err.c_str());
		return "save";
	}
	return {};
}

} // namespace net
