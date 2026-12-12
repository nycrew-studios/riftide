// A script loadout's items (#602), moved out of replay.cpp (past its size limit) for #1994: the items a spawn carries
// in, as item ids, and their instance ids, resolved into a Loadout by spawn_script (loadout_items); and the whole
// loadout's resolver (P3a0), the learned set's node ids included (skills_v2 step 7).
#include "combat/loadout_meta.h"
#include "combat/replay.h"
#include "combat/stacks.h"

#include "script_world.h"

#include <nlohmann/json.hpp>

#include <string>
#include <string_view>
#include <vector>

namespace combat {

namespace {

using nlohmann::json;

bool uid_of(const json &v, uint32_t &out) {
	if (!v.is_number_unsigned() || v.get<uint64_t>() >= kRaidUid) {
		return false;
	}
	out = static_cast<uint32_t>(v.get<uint64_t>());
	return true;
}

// #1994: {"worn": {worn slot: uid}, "bag": [uid, ...]}, the account's uids (below kRaidUid; 0 none), the bag's in
// the bag list's order.
bool parse_loadout_uids(const json &o, const std::string &where, ScriptLoadout &out, std::string &err) {
	const auto bad = [&](const std::string &what) {
		err = where + ": " + what;
		return false;
	};
	if (!o.is_object()) {
		return bad("must be {\"worn\": {slot: uid}, \"bag\": [uid, ...]}");
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		if (it.key() == "worn" && it->is_object()) {
			for (auto w = it->begin(); w != it->end(); ++w) {
				const int slot = worn_slot_from_name(w.key());
				if (slot < 0 || !uid_of(*w, out.loadout.worn_uid[slot])) {
					return bad("worn: \"" + w.key() + "\" must be a worn slot with a uid below 2^31");
				}
			}
		} else if (it.key() == "bag" && it->is_array() && it->size() <= static_cast<size_t>(kMaxBagSlots)) {
			for (size_t b = 0; b < it->size(); ++b) {
				if (!uid_of((*it)[b], out.loadout.bag_uid[b])) {
					return bad("bag: uids below 2^31, at most " + std::to_string(kMaxBagSlots));
				}
			}
		} else if (it.key() != "notes") {
			return bad("unknown key \"" + it.key() + "\" (worn: {slot: uid}, bag: [uid, ...])");
		}
	}
	return true;
}

// Validate after parsing the item lists. The metadata keys can precede the actual items in JSON.
bool parse_item_overrides(const json &meta, const std::string &where, ScriptLoadout &out, std::string &err) {
	if (!meta.is_object()) {
		err = where + " must be an object";
		return false;
	}
	for (const auto &[key, list] : meta.items()) {
		if (key == "worn" && list.is_object()) {
			for (const auto &[name, item] : list.items()) {
				const int slot = worn_slot_from_name(name);
				if (slot < 0 || out.worn_items[slot].empty() || !parse_loadout_meta(item, out.loadout.worn_meta[slot])) {
					err = where + ".worn." + name + " needs a worn item and valid attributes";
					return false;
				}
			}
		} else if (key == "bag" && list.is_array() && list.size() == out.bag_items.size()) {
			for (size_t i = 0; i < list.size(); ++i) {
				if ((out.bag_items[i].empty() && !list[i].empty()) || !parse_loadout_meta(list[i], out.loadout.bag_meta[i])) {
					err = where + ".bag[" + std::to_string(i) + "] has invalid attributes";
					return false;
				}
			}
		} else {
			err = where + "." + key + " must be a worn slot map or a bag array with one entry per item";
			return false;
		}
	}
	return true;
}

} // namespace

// A loadout's items (#602): {"worn": {"weapon": id, "head": id, "body": id}, "bag": [id, ...], "uids": {...}}, item
// ids (a bag's "id*n" a stack of n, #1353, stacks.h) and #1994's instance ids, each key optional; resolved by
// spawn_script (loadout_items).
bool parse_loadout_items(const json &o, const std::string &where, ScriptLoadout &out, std::string &err) {
	if (!o.is_object()) {
		err = where + " must be {\"worn\": {...}, \"bag\": [...]}";
		return false;
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		if (it.key() == "worn") {
			if (!it->is_object()) {
				err = where + ".worn must be {worn slot: item id}";
				return false;
			}
			for (auto w = it->begin(); w != it->end(); ++w) {
				const int slot = worn_slot_from_name(w.key());
				if (slot < 0 || !w->is_string() || w->get<std::string>().empty()) {
					err = where + ".worn: \"" + w.key() + "\" must be a worn slot (raid.json worn_slots), with an item id";
					return false;
				}
				out.worn_items[slot] = w->get<std::string>();
			}
		} else if (it.key() == "bag") {
			if (!it->is_array() || it->size() > static_cast<size_t>(kMaxBagSlots)) {
				err = where + ".bag must be at most " + std::to_string(kMaxBagSlots) + " item ids";
				return false;
			}
			out.bag_items.clear();
			for (const json &id : *it) {
				if (id.is_null()) {
					out.bag_items.emplace_back(); // Preserve a hole, especially the Safe Pocket at slot 0.
					continue;
				}
				if (!id.is_string() || id.get<std::string>().empty()) {
					err = where + ".bag must be at most " + std::to_string(kMaxBagSlots) + " item ids";
					return false;
				}
				out.bag_items.push_back(id.get<std::string>());
			}
		} else if (it.key() == "uids") {
			if (!parse_loadout_uids(*it, where + ".uids", out, err)) {
				return false;
			}
		} else if (it.key() != "meta" && it.key() != "notes") {
			err = where + ": unknown key \"" + it.key() + "\"";
			return false;
		}
	}
	for (size_t i = 0; i < kMaxBagSlots; ++i) {
		if (out.loadout.bag_uid[i] && (i >= out.bag_items.size() || out.bag_items[i].empty())) {
			err = where + ".uids.bag[" + std::to_string(i) + "] needs an item";
			return false;
		}
	}
	return !o.contains("meta") || parse_item_overrides(o["meta"], where + ".meta", out, err);
}

bool loadout_items(const World &world, const ScriptLoadout &in, Loadout &out, std::string &err) {
	const ItemsDef &items = world.raid_data().items;
	const auto find = [&](const std::string &id, int32_t &def) {
		def = items.find(id);
		if (def < 0) {
			err = "items: unknown item \"" + id + "\" (poses/items.json)";
			return false;
		}
		return true;
	};
	for (int w = 0; w < kWornSlots; ++w) {
		out.worn[w] = -1;
		out.worn_count[w] = 0;
		if (!in.worn_items[w].empty() && !find(stack_id(in.worn_items[w], out.worn_count[w]), out.worn[w])) {
			return false;
		}
	}
	for (int b = 0; b < kMaxBagSlots; ++b) {
		out.bag[b] = -1;
		out.bag_count[b] = 0;
		if (b < static_cast<int>(in.bag_items.size()) && !in.bag_items[b].empty() &&
				!find(stack_id(in.bag_items[b], out.bag_count[b]), out.bag[b])) {
			return false;
		}
	}
	return true;
}

namespace {

// Everything but the passives: the locks, the items and the skill bar.
bool resolve_common(const World &world, const ScriptLoadout &in, Loadout &out, std::string &err) {
	out = in.loadout;
	if (!lock_mask(world, in.lock_names, out.locked, err) || !loadout_items(world, in, out, err)) {
		return false;
	}
	if (in.has_skill_bar) {
		out.has_skill_bar = true;
		return skill_bar_slots(world, in.skill_bar_names, out.skill_bar, err);
	}
	return true;
}

// skills_v2 step 7: the learned set's node ids into indices of kind's passive table, in the order given (spawn refuses
// a repeat and checks the gates: World::check_passives).
bool passive_indices(const World &world, std::string_view kind, const std::vector<std::string> &names, Loadout &out,
		std::string &err) {
	if (names.size() > static_cast<size_t>(kMaxPassiveNodes)) {
		err = "passives: at most " + std::to_string(kMaxPassiveNodes) + " nodes";
		return false;
	}
	const int k = world.data().find_kind(kind);
	for (size_t i = 0; i < names.size(); ++i) {
		const int n = world.passive_node(k, names[i]);
		if (n < 0) {
			err = "passives: unknown node \"" + names[i] + "\" for kind \"" + std::string(kind) + "\"";
			return false;
		}
		out.passives[i] = n;
	}
	out.has_passives = true;
	out.passive_count = static_cast<int32_t>(names.size());
	return true;
}

} // namespace

bool resolve_script_loadout(const World &world, const ScriptLoadout &in, Loadout &out, std::string &err) {
	if (in.has_passives) {
		err = "passives: resolving them needs the spawn's kind";
		return false;
	}
	return resolve_common(world, in, out, err);
}

bool resolve_script_loadout(const World &world, std::string_view kind, const ScriptLoadout &in, Loadout &out,
		std::string &err) {
	return resolve_common(world, in, out, err) &&
			(!in.has_passives || passive_indices(world, kind, in.passive_names, out, err));
}

} // namespace combat
