// The recording writer (#854): see combat/recording.h. The keys and names here are the ones parse_script reads
// (replay.cpp, script_world.cpp), written back one entry a line.
#include "combat/recording.h"

#include "combat/bots.h"
#include "combat/loadout_meta.h"
#include "combat/replay.h"

#include <nlohmann/json.hpp>

#include <algorithm>

#include <iterator>

namespace combat {

namespace {

using json = nlohmann::json;

bool item_id(const World &world, int32_t def, std::string &out, std::string &err) {
	const auto &items = world.raid_data().items.items;
	if (def < 0 || static_cast<size_t>(def) >= items.size()) {
		err = "an item def " + std::to_string(def) + " poses/items.json does not hold";
		return false;
	}
	out = items[static_cast<size_t>(def)].id;
	return true;
}

// skills_v2 step 7: the learned set as node ids of the table of kind (the spawn's kind name), as "passives" reads.
bool passives_json(const World &world, const std::string &kind, const Loadout &l, json &out, std::string &err) {
	const PassiveData &data = world.passive_data();
	const int t = data.table_of(world.data().find_kind(kind));
	if (t < 0 || l.passive_count < 0 || l.passive_count > kMaxPassiveNodes) {
		err = "passives on kind \"" + kind + "\", which has no skill tree, or a passive_count outside [0, " +
				std::to_string(kMaxPassiveNodes) + "]";
		return false;
	}
	const std::vector<PassiveNodeDef> &nodes = data.tables[static_cast<size_t>(t)].nodes;
	out = json::array();
	for (int i = 0; i < l.passive_count; ++i) {
		const int n = l.passives[i];
		if (n < 0 || static_cast<size_t>(n) >= nodes.size()) {
			err = "passives node index " + std::to_string(n) + " out of range";
			return false;
		}
		out.push_back(nodes[static_cast<size_t>(n)].id);
	}
	return true;
}

// A spawn entry's "loadout" (replay.cpp's parse_loadout): every field, the locks and items by name, the learned set by
// node id of kind's tree.
bool loadout_json(const World &world, const std::string &kind, const Loadout &l, json &out, std::string &err) {
	json locks = json::array();
	const auto &moves = world.data().moves;
	for (int m = 0; m < kMaxMoves; ++m) {
		if ((l.locked & move_bit(m)) == 0) {
			continue;
		}
		if (static_cast<size_t>(m) >= moves.size()) {
			err = "a lock on move id " + std::to_string(m) + ", which no move has";
			return false;
		}
		locks.push_back(moves[static_cast<size_t>(m)].name);
	}
	json worn = json::object();
	json bag = json::array();
	json worn_meta = json::object();
	json bag_meta = json::array();
	std::string id;
	for (int w = 0; w < kWornSlots; ++w) {
		if (l.worn[w] >= 0) {
			if (!item_id(world, l.worn[w], id, err)) {
				return false;
			}
			worn[worn_slot_name(w)] = stack_entry(id, l.worn_count[w]);
			json meta = loadout_meta_json(l.worn_meta[w]);
			if (!meta.empty()) {
				worn_meta[worn_slot_name(w)] = std::move(meta);
			}
		}
	}
	int bag_size = kMaxBagSlots;
	while (bag_size > 0 && l.bag[bag_size - 1] < 0) {
		--bag_size;
	}
	for (int b = 0; b < bag_size; ++b) {
		if (l.bag[b] < 0) {
			bag.push_back(nullptr);
			bag_meta.push_back(json::object());
		} else if (!item_id(world, l.bag[b], id, err)) {
			return false;
		} else {
			bag.push_back(stack_entry(id, l.bag_count[b])); // #1353: "id*n" for a stack
			bag_meta.push_back(loadout_meta_json(l.bag_meta[b]));
		}
	}
	out = json{{"damage_permille", l.damage_permille}, {"armour_permille", l.armour_permille}, {"max_hp", l.max_hp},
			{"locks", locks}, {"belt", json(std::vector<int32_t>(std::begin(l.belt), std::end(l.belt)))},
			{"items", json{{"worn", worn}, {"bag", bag}}}};
	if (!worn_meta.empty()) {
		out["items"]["meta"]["worn"] = std::move(worn_meta);
	}
	if (std::any_of(bag_meta.begin(), bag_meta.end(), [](const json &m) { return !m.empty(); })) {
		out["items"]["meta"]["bag"] = std::move(bag_meta);
	}
	json worn_uids = json::object(); // #1994: the items' instance ids, only when one is set
	json bag_uids = json::array();
	for (int w = 0; w < kWornSlots; ++w) {
		if (l.worn[w] >= 0 && l.worn_uid[w] != 0) {
			worn_uids[worn_slot_name(w)] = l.worn_uid[w];
		}
	}
	for (int b = 0; b < bag_size; ++b) {
		bag_uids.push_back(l.bag[b] < 0 ? 0u : l.bag_uid[b]);
	}
	if (!worn_uids.empty() || std::any_of(bag_uids.begin(), bag_uids.end(), [](const json &u) { return u != 0; })) {
		out["items"]["uids"] = json{{"worn", worn_uids}, {"bag", bag_uids}};
	}
	if (l.ward_tier != 0) {
		if (!valid_ward_tier(l.ward_tier)) {
			err = "ward_tier must be in [1, 3]";
			return false;
		}
		out["ward_tier"] = l.ward_tier;
	}
	if (l.body != BODY_FEMALE) { // #874: only when it is not the default, so a recording without one reads as before
		out["body"] = delver_body_name(l.body);
	}
	if (l.has_skill_bar) {
		json sb = json::array();
		for (int s = 0; s < kSkillBarSlots; ++s) {
			const int m = l.skill_bar[s];
			if (m < 0) {
				sb.push_back("");
			} else if (static_cast<size_t>(m) >= moves.size()) {
				err = "skill_bar move id " + std::to_string(m) + " out of range";
				return false;
			} else {
				sb.push_back(moves[static_cast<size_t>(m)].name);
			}
		}
		out["skill_bar"] = std::move(sb);
	}
	if (l.has_passives) {
		json ids;
		if (!passives_json(world, kind, l, ids, err)) {
			return false;
		}
		out["passives"] = std::move(ids);
	}
	return true;
}

json input_json(const RecordingInput &r) {
	json e{{"tick", r.tick}, {"actor", r.actor}, {"move", json::array({r.move_x, r.move_z})}, {"yaw", r.yaw},
			{"pitch", r.pitch}};
	if (r.has_aim_yaw) { // #1067
		e["aim_yaw"] = r.aim_yaw;
	}
	if (r.has_order) {
		e["target"] = r.target;
		if (r.has_point) e["point"] = json::array({r.point_x, r.point_z});
	}
	if (r.commands != 0) {
		json names = json::array();
		for (int c = 0; c < CMD_COUNT; ++c) {
			if (r.commands & (1u << c)) {
				names.push_back(command_name(c));
			}
		}
		e["commands"] = names;
	}
	return e;
}

// False for a kind index the world has not linked (push_world_command refused it, and nothing was pushed).
bool world_json(const World &world, const RecordingWorld &r, json &out) {
	if (r.type == WCMD_DESPAWN) {
		out = json{{"tick", r.tick}, {"despawn", r.actor}};
		return true;
	}
	const auto &kinds = world.data().kinds;
	if (r.kind < 0 || static_cast<size_t>(r.kind) >= kinds.size()) {
		return false;
	}
	const WorldSpawn &s = r.spawn;
	json flags = json::array();
	if (s.flags & LEVEL_HIDDEN) {
		flags.push_back("hidden");
	}
	if (s.flags & LEVEL_NO_LEASH) {
		flags.push_back("no_leash");
	}
	out = json{{"tick", r.tick},
			{"spawn", json{{"kind", kinds[static_cast<size_t>(r.kind)].name}, {"x", s.x}, {"z", s.z}, {"yaw_deg", s.yaw_deg}, {"team", s.team}, {"hp_mult", s.hp_mult}, {"damage_mult", s.damage_mult}, {"group", s.group}, {"room", s.room}, {"flags", flags}}}};
	return true;
}

// An input's raid action as a script's "raid" entry (parse_raid_entry's keys). False for one
// World::push_raid_action refuses (its checks, field for field): the world never queued it, and the script format
// cannot name it.
bool raid_json(const RecordingInput &r, json &out) {
	const RaidAction &a = r.raid_action;
	if (a.op < 0 || a.op >= RAID_OP_COUNT) {
		return false;
	}
	out = json{{"tick", r.tick}, {"actor", r.actor}, {"op", raid_op_name(a.op)}};
	if (a.op == RAID_TEAR) {
		out["seam"] = a.seam;
		return a.seam >= 0 && a.seam < kSeams;
	}
	if (a.op == RAID_REVIVE || a.op == RAID_EXECUTE) { // #836: the down actor
		out["target"] = a.index;
		return a.index >= 0 && a.index < kMaxActors;
	}
	if (a.op == RAID_INTERACT) { // #1209: the objectives place
		out["place"] = a.index;
		return a.index >= 0 && a.index < kMaxPlaces;
	}
	if (a.op == RAID_REVIVE_STOP || a.op == RAID_GIVE_UP || a.op == RAID_SORT) {
		return true;
	}
	if (a.place < 0 || a.place >= PLACE_COUNT || !raid_place_fits(a.op, a.place) || a.index < 0 ||
			a.index >= raid_place_size(a.place)) {
		return false;
	}
	if (a.slot < -1 || a.slot >= (a.op == RAID_TAKE ? raid_take_slots(a.place) : kMaxBagSlots)) {
		return false;
	}
	const std::string index = a.place == PLACE_WORN ? worn_slot_name(a.index) : std::to_string(a.index);
	out["from"] = std::string(raid_place_name(a.place)) + ":" + index;
	if (a.slot != -1) {
		out["slot"] = a.slot;
	}
	if (a.count != 0) {
		out["count"] = a.count; // #1353: a split's or a merge's
	}
	return a.count >= 0 && a.count <= kMaxStack && (a.count == 0 || a.op == RAID_SPLIT || a.op == RAID_MERGE);
}

// "key": [ one element a line ]
void write_list(std::string &out, const char *key, const std::vector<json> &list, bool last) {
	out += std::string("  \"") + key + "\": [";
	for (size_t i = 0; i < list.size(); ++i) {
		out += (i == 0 ? "\n    " : ",\n    ") + list[i].dump();
	}
	out += list.empty() ? "]" : "\n  ]";
	out += last ? "\n" : ",\n";
}

} // namespace

bool write_recording(const World &world, const Recording &rec, std::string &out, std::string &err) {
	if (rec.level.empty()) {
		err = "the recording needs a level file";
		return false;
	}
	std::vector<json> spawn;
	for (const RecordingPlayer &p : rec.players) {
		json loadout;
		if (!loadout_json(world, p.kind, p.loadout, loadout, err)) {
			err = "player " + p.name + ": " + err;
			return false;
		}
		json e{{"kind", p.kind}, {"team", p.team}, {"loadout", loadout}};
		if (p.spot) {
			e["at"] = json::array({p.spot->x, p.spot->z, p.spot->yaw_deg});
		}
		if (p.bot >= 0) {
			e["bot"] = bot_level_name(p.bot);
			if (p.kit) {
				e["kit"] = true;
			}
		}
		spawn.push_back(std::move(e));
	}
	std::vector<json> inputs;
	std::vector<json> raid;
	for (const RecordingInput &r : rec.inputs) {
		inputs.push_back(input_json(r));
		json e;
		if (r.has_raid_action && raid_json(r, e)) {
			raid.push_back(std::move(e));
		}
	}
	std::vector<json> world_entries;
	for (const RecordingWorld &r : rec.world) {
		json e;
		if (world_json(world, r, e)) {
			world_entries.push_back(std::move(e));
		}
	}
	const uint64_t ticks = world.tick();
	const std::string raid_sum = checksum_hex(world.raid_checksum());
	const std::string notes = rec.title + ": " + std::to_string(ticks) + " ticks, raid checksum " + raid_sum +
			". The spawn list is the roster's players in order: actor i is player i.";
	out = "{\n";
	out += "  \"notes\": " + json(notes).dump() + ",\n";
	out += "  \"seed\": " + std::to_string(rec.seed) + ",\n";
	out += "  \"level\": " + json(rec.level).dump() + ",\n";
	if (!rec.xp_floor.empty()) { // #1864: counting on, raid_checksum() folds the progression state
		out += "  \"xp_floor\": " + json(rec.xp_floor).dump() + ",\n";
	}
	if (rec.bots_external) {
		out += "  \"bots_external\": true,\n";
	}
	write_list(out, "spawn", spawn, false);
	out += "  \"ticks\": " + std::to_string(ticks) + ",\n";
	write_list(out, "inputs", inputs, false);
	write_list(out, "world", world_entries, false);
	write_list(out, "raid", raid, false);
	out += "  \"expect_checksum\": \"" + checksum_hex(world.checksum()) + "\",\n";
	out += "  \"expect_raid_checksum\": \"" + raid_sum + "\"\n}\n";
	return true;
}

} // namespace combat
