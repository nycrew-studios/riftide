// Script/replay files and JSON dumps (pose-directory loading: pose_texts.cpp).
#include "combat/replay.h"

#include "script_world.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cstdio>
#include <filesystem>
#include <limits>

namespace combat {

namespace {

using json = nlohmann::json;

const char *move_name(const World &w, int m) {
	return (m >= 0 && m < static_cast<int>(w.data().moves.size())) ? w.data().moves[m].name.c_str() : "";
}

const char *reaction_name(const World &w, int r) {
	const auto &rs = w.data().reactions.reactions;
	return (r >= 0 && r < static_cast<int>(rs.size())) ? rs[r].name.c_str() : "";
}

// A list of move names (#591: "locks"), or of node ids (skills_v2 step 7: "passives").
bool parse_names(const json &v, const std::string &where, std::vector<std::string> &out, std::string &err,
		const char *what = "move names") {
	if (!v.is_array()) {
		err = where + " must be an array of " + what;
		return false;
	}
	out.clear();
	for (const json &n : v) {
		if (!n.is_string()) {
			err = where + " must be an array of " + what;
			return false;
		}
		out.push_back(n.get<std::string>());
	}
	return true;
}

// Belt counts from slot 0 (#591: "belt"): at most kBeltSlots integers >= 0.
bool parse_belt(const json &v, const std::string &where, int *belt, int &count, std::string &err) {
	if (!v.is_array() || v.size() > static_cast<size_t>(kBeltSlots)) {
		err = where + " must be an array of at most " + std::to_string(kBeltSlots) + " counts";
		return false;
	}
	for (size_t b = 0; b < v.size(); ++b) {
		if (!v[b].is_number_integer() || v[b].get<int64_t>() < 0 || v[b].get<int64_t>() > (1 << 20)) {
			err = where + "[" + std::to_string(b) + "] must be an integer in [0, " + std::to_string(1 << 20) + "]";
			return false;
		}
		belt[b] = static_cast<int>(v[b].get<int64_t>());
	}
	count = static_cast<int>(v.size());
	return true;
}

// A spawn's loadout (#591): {"damage_permille", "armour_permille", "max_hp", "locks", "belt", "items", "body" (#874:
// "female" or "male"), "ward_tier", "skill_bar", "passives" (skills_v2 step 7: node ids), "notes"}, all optional.
// The permilles' range is poses/items.json's loadout_permille, which World::spawn checks (#651).
bool parse_loadout(const json &o, const std::string &where, ScriptLoadout &out, std::string &err) {
	if (!o.is_object()) {
		err = where + " must be an object";
		return false;
	}
	out = ScriptLoadout{};
	for (auto it = o.begin(); it != o.end(); ++it) {
		const std::string &k = it.key();
		if (k == "locks") {
			if (!parse_names(*it, where + ".locks", out.lock_names, err)) {
				return false;
			}
		} else if (k == "skill_bar") {
			if (!parse_names(*it, where + ".skill_bar", out.skill_bar_names, err)) {
				return false;
			}
			if (out.skill_bar_names.size() != static_cast<size_t>(kSkillBarSlots)) {
				err = where + ".skill_bar must have " + std::to_string(kSkillBarSlots) + " slots";
				return false;
			}
			out.has_skill_bar = true;
		} else if (k == "passives") {
			if (!parse_names(*it, where + ".passives", out.passive_names, err, "node ids")) {
				return false;
			}
			out.has_passives = true;
		} else if (k == "belt") {
			int count = 0;
			if (!parse_belt(*it, where + ".belt", out.loadout.belt, count, err)) {
				return false;
			}
		} else if (k == "items") {
			if (!parse_loadout_items(*it, where + ".items", out, err)) {
				return false;
			}
		} else if (k == "ward_tier") {
			// SPEC-0031 AC-4. Only an absent field selects the legacy XP rule.
			if (!it->is_number_integer() ||
					(it->is_number_unsigned() && it->get<uint64_t>() > std::numeric_limits<int64_t>::max()) ||
					!valid_ward_tier(it->get<int64_t>())) {
				err = where + ".ward_tier must be an integer in [1, 3]";
				return false;
			}
			out.loadout.ward_tier = it->get<int32_t>();
		} else if (k == "body") {
			const int body = it->is_string() ? delver_body_from_name(it->get<std::string>()) : -1;
			if (body < 0) {
				err = where + ": \"body\" must be \"female\" or \"male\"";
				return false;
			}
			out.loadout.body = body;
		} else if (k == "damage_permille" || k == "armour_permille" || k == "max_hp") {
			if (!it->is_number_integer() || it->get<int64_t>() < 0 || it->get<int64_t>() > 1000000000) {
				err = where + ": \"" + k + "\" must be an integer in [0, 1000000000]";
				return false;
			}
			const int32_t v = static_cast<int32_t>(it->get<int64_t>());
			if (k == "damage_permille") {
				out.loadout.damage_permille = v;
			} else if (k == "armour_permille") {
				out.loadout.armour_permille = v;
			} else {
				out.loadout.max_hp = v;
			}
		} else if (k != "notes") {
			err = where + ": unknown key \"" + k + "\"";
			return false;
		}
	}
	return true;
}

// One spawn entry: a kind name (its default team) or {"kind": name, "team": n, "loadout": {...}, "at": [x, z,
// yaw_deg], "bot": level, "kit": true} (#586, #591, #674, #1014: "easy", "normal" or "hard"; #1193: the bot's kit from
// raid.json's bots.kits in place of its loadout's items, only with "bot"), n in [0, kMaxSquad].
bool parse_spawn_entry(const json &e, const std::string &where, Script &out, std::string &err) {
	if (e.is_string()) {
		out.spawn.push_back(e.get<std::string>());
		out.spawn_team.push_back(-1);
		out.spawn_loadout.emplace_back();
		out.spawn_at.emplace_back();
		out.spawn_bot.push_back(-1);
		out.spawn_kit.push_back(0);
		return true;
	}
	if (!e.is_object()) {
		err = where + " must be a kind name or {\"kind\", \"team\", \"loadout\", \"at\", \"bot\", \"kit\"}";
		return false;
	}
	for (auto it = e.begin(); it != e.end(); ++it) {
		if (it.key() != "kind" && it.key() != "team" && it.key() != "loadout" && it.key() != "at" && it.key() != "bot" &&
				it.key() != "kit") {
			err = where + ": unknown key \"" + it.key() + "\"";
			return false;
		}
	}
	auto kind = e.find("kind");
	if (kind == e.end() || !kind->is_string()) {
		err = where + ": \"kind\" must be a kind name";
		return false;
	}
	int team = -1;
	if (auto t = e.find("team"); t != e.end()) {
		if (!t->is_number_integer() || t->get<int64_t>() < 0 || t->get<int64_t>() > kMaxSquad) {
			err = where + ": \"team\" must be an integer in [0, " + std::to_string(kMaxSquad) + "]";
			return false;
		}
		team = static_cast<int>(t->get<int64_t>());
	}
	ScriptLoadout loadout;
	if (auto l = e.find("loadout"); l != e.end() && !parse_loadout(*l, where + ".loadout", loadout, err)) {
		return false;
	}
	std::optional<SpawnSpot> at;
	if (auto a = e.find("at"); a != e.end()) {
		if (!a->is_array() || a->size() != 3 || !(*a)[0].is_number() || !(*a)[1].is_number() || !(*a)[2].is_number()) {
			err = where + ": \"at\" must be [x, z, yaw_deg]";
			return false;
		}
		at = SpawnSpot{static_cast<Real>((*a)[0].get<double>()), static_cast<Real>((*a)[1].get<double>()),
				static_cast<Real>((*a)[2].get<double>())};
	}
	int bot = -1;
	if (auto b = e.find("bot"); b != e.end()) {
		bot = b->is_string() ? bot_level_from_name(b->get<std::string>()) : -1;
		if (bot < 0) {
			err = where + ": \"bot\" must be a level: \"easy\", \"normal\" or \"hard\"";
			return false;
		}
	}
	out.spawn.push_back(kind->get<std::string>());
	out.spawn_team.push_back(team);
	out.spawn_loadout.push_back(std::move(loadout));
	out.spawn_at.push_back(at);
	int kit = 0;
	if (auto k = e.find("kit"); k != e.end()) {
		if (!k->is_boolean() || bot < 0) {
			err = where + ": \"kit\" must be true or false, on a \"bot\" only";
			return false;
		}
		kit = k->get<bool>() ? 1 : 0;
	}
	out.spawn_bot.push_back(bot);
	out.spawn_kit.push_back(kit);
	return true;
}

// A raid action (#601): {"tick", "actor", "op"} required; "from" ("chest:n", "pile:n", "bag:n",
// "worn:weapon|head|body|shield", and for take, open and close "body:n", #900, #1010) for every op but "tear", which takes "seam",
// "revive", which takes "target" (#836: the down actor), "interact", which takes "place" (#1209: the objectives place),
// and "revive_stop" and "give_up" (#1501), which take nothing; "slot" optional (-1: the first): a container's slot or a body's held slot for
// take, so it is bounded by the larger layout and the sim checks it against the real one.
bool parse_raid_entry(const json &e, const std::string &where, ScriptRaidEntry &out, std::string &err) {
	if (!e.is_object()) {
		err = where + " must be an object";
		return false;
	}
	for (auto it = e.begin(); it != e.end(); ++it) {
		const std::string &k = it.key();
		if (k != "tick" && k != "actor" && k != "op" && k != "from" && k != "slot" && k != "seam" && k != "target" &&
				k != "place" && k != "count" && k != "notes") { // #1353: count
			err = where + ": unknown key \"" + k + "\"";
			return false;
		}
	}
	auto tick = e.find("tick");
	if (tick == e.end() || !tick->is_number_unsigned() || tick->get<uint64_t>() == 0) {
		err = where + ": tick must be an integer >= 1";
		return false;
	}
	out = ScriptRaidEntry{};
	out.tick = tick->get<uint64_t>();
	auto actor = e.find("actor");
	if (actor == e.end() || !actor->is_number_unsigned() || actor->get<uint64_t>() >= static_cast<uint64_t>(kMaxActors)) {
		err = where + ": actor must be an integer id";
		return false;
	}
	out.actor = static_cast<int>(actor->get<uint64_t>());
	auto op = e.find("op");
	const int o = (op != e.end() && op->is_string()) ? raid_op_from_name(op->get<std::string>()) : -1;
	if (o < 0) {
		err = where + ": op must be take, drop, equip, unequip, tear, revive, revive_stop, open, close, interact, split, merge, give_up, sort or execute";
		return false;
	}
	RaidAction &a = out.action;
	a.op = o;
	const auto integer = [&](const char *key, int &v, int lo, int hi) {
		auto f = e.find(key);
		if (f == e.end()) {
			return true;
		}
		if (!f->is_number_integer() || f->get<int64_t>() < lo || f->get<int64_t>() > hi) {
			err = where + ": \"" + key + "\" must be an integer in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]";
			return false;
		}
		v = static_cast<int>(f->get<int64_t>());
		return true;
	};
	if (o == RAID_TEAR || o == RAID_INTERACT) { // #1209: interact takes the objectives place as "place"
		const char *key = o == RAID_TEAR ? "seam" : "place";
		if (e.contains("from") || e.contains("slot") || !e.contains(key) || e.contains(o == RAID_TEAR ? "place" : "seam") ||
				(o == RAID_INTERACT && e.contains("target"))) {
			err = where + ": " + raid_op_name(o) + " takes \"" + key + "\" only";
			return false;
		}
		return o == RAID_TEAR ? integer("seam", a.seam, 0, kSeams - 1) : integer("place", a.index, 0, kMaxPlaces - 1);
	}
	if (o == RAID_REVIVE || o == RAID_EXECUTE || o == RAID_REVIVE_STOP || o == RAID_GIVE_UP || o == RAID_SORT) { // #836: revive (and execute) take the down actor as "target"
		const bool targeted = o == RAID_REVIVE || o == RAID_EXECUTE;
		if (e.contains("from") || e.contains("slot") || e.contains("seam") || e.contains("place") || (o == RAID_SORT && e.contains("count")) || e.contains("target") != targeted) {
			err = where + ": revive and execute take \"target\" only, revive_stop, give_up and sort take nothing";
			return false;
		}
		return !targeted || integer("target", a.index, 0, kMaxActors - 1);
	}
	if (e.contains("seam") || e.contains("target") || e.contains("place") || (e.contains("count") && o != RAID_SPLIT && o != RAID_MERGE)) {
		err = where + ": only tear takes \"seam\", only revive \"target\", only interact \"place\", only split and merge \"count\"";
		return false;
	}
	auto from = e.find("from");
	const std::string f = (from != e.end() && from->is_string()) ? from->get<std::string>() : std::string();
	const size_t colon = f.find(':');
	const std::string place = f.substr(0, colon);
	const std::string index = colon == std::string::npos ? std::string() : f.substr(colon + 1);
	a.place = PLACE_NONE;
	for (int p = 0; p < PLACE_COUNT; ++p) {
		if (place == raid_place_name(p)) {
			a.place = p;
		}
	}
	bool ok = a.place != PLACE_NONE && !index.empty() && raid_place_fits(o, a.place);
	if (ok && a.place == PLACE_WORN) {
		a.index = worn_slot_from_name(index);
		ok = a.index >= 0;
	} else if (ok) {
		ok = index.size() <= 3 && index.find_first_not_of("0123456789") == std::string::npos;
		a.index = ok ? std::stoi(index) : -1;
		ok = ok && a.index < raid_place_size(a.place);
	}
	if (!ok) {
		err = where + ": from must be \"chest:n\", \"pile:n\", \"bag:n\", \"worn:<worn slot>\" or " +
				"(take, open and close) \"body:n\" within the layout; open and close only a chest or a body";
		return false;
	}
	const int slots = a.op == RAID_TAKE ? raid_take_slots(a.place) : kMaxBagSlots;
	return integer("slot", a.slot, -1, slots - 1) && integer("count", a.count, 0, kMaxStack);
}

json stats_object(const FightStats &st) {
	return json{
			{"damage_dealt", st.damage_dealt},
			{"damage_taken", st.damage_taken},
			{"hits_landed", st.hits_landed},
			{"hits_taken", st.hits_taken},
			{"dodges", st.dodges},
			{"dodges_landed", st.dodges_landed},
			{"dodges_failed", st.dodges_failed},
			{"max_combo", st.max_combo},
	};
}

// An input entry's optional number `key` (yaw, pitch, aim_yaw): false, with err, when it is there but not a number.
bool entry_number(const json &e, const char *key, const std::string &where, bool &has, Real &out, std::string &err) {
	auto it = e.find(key);
	if (it != e.end() && !it->is_number()) {
		err = where + ": " + key + " must be a number (radians)";
		return false;
	}
	has = it != e.end();
	out = has ? static_cast<Real>(it->get<double>()) : Real(0);
	return true;
}

} // namespace

bool parse_script(std::string_view text, Script &out, std::string &err) {
	const json root = json::parse(text.begin(), text.end(), nullptr, false, false);
	if (root.is_discarded() || !root.is_object()) {
		err = "script: invalid JSON object";
		return false;
	}
	out = Script{};
	for (auto it = root.begin(); it != root.end(); ++it) {
		const std::string &k = it.key();
		if (k != "spawn" && k != "ticks" && k != "expect_checksum" && k != "expect_raid_checksum" && k != "traversal" && k != "expect_traversal_checksum" && k != "inputs" && k != "level" && k != "world" && k != "seed" &&
				k != "raid" && k != "tuning" && k != "xp_floor" && k != "moves" && k != "bind" && k != "queue_sequence" && k != "kind_patch" && k != "skill_tree" && k != "notes" && k != "bots_external") {
			err = "script: unknown key \"" + k + "\"";
			return false;
		}
	}
	if (auto it = root.find("spawn"); it != root.end()) {
		if (!it->is_array()) {
			err = "script: spawn must be an array of kind names or {\"kind\", \"team\"} objects";
			return false;
		}
		for (size_t i = 0; i < it->size(); ++i) {
			if (!parse_spawn_entry((*it)[i], "script: spawn[" + std::to_string(i) + "]", out, err)) {
				return false;
			}
		}
	} else {
		out.spawn = {"player", "dummy"};
		out.spawn_team = {-1, -1};
		out.spawn_loadout.resize(2);
		out.spawn_at.resize(2);
		out.spawn_bot = {-1, -1};
		out.spawn_kit = {0, 0};
	}
	if (auto it = root.find("seed"); it != root.end()) { // #674
		if (!it->is_number_unsigned() || it->get<uint64_t>() > UINT32_MAX) {
			err = "script: seed must be an integer in [0, 4294967295]";
			return false;
		}
		out.seed = static_cast<uint32_t>(it->get<uint64_t>());
	}
	if (auto it = root.find("ticks"); it != root.end()) {
		if (!it->is_number_unsigned()) {
			err = "script: ticks must be a non-negative integer";
			return false;
		}
		out.ticks = it->get<uint64_t>();
	}
	if (auto it = root.find("expect_checksum"); it != root.end() && !it->is_null()) {
		if (!it->is_string()) {
			err = "script: expect_checksum must be a hex string";
			return false;
		}
		out.expect_checksum = it->get<std::string>();
		std::transform(out.expect_checksum.begin(), out.expect_checksum.end(), out.expect_checksum.begin(),
				[](char c) { return static_cast<char>(c >= 'A' && c <= 'F' ? c - 'A' + 'a' : c); });
	}
	if (auto it = root.find("expect_raid_checksum"); it != root.end()) {
		if (!it->is_string()) {
			err = "script: expect_raid_checksum must be 16 hex digits";
			return false;
		}
		out.expect_raid_checksum = it->get<std::string>();
		if (out.expect_raid_checksum.size() != 16 ||
				out.expect_raid_checksum.find_first_not_of("0123456789abcdefABCDEF") != std::string::npos) {
			err = "script: expect_raid_checksum must be 16 hex digits";
			return false;
		}
		std::transform(out.expect_raid_checksum.begin(), out.expect_raid_checksum.end(), out.expect_raid_checksum.begin(),
				[](char c) { return static_cast<char>(c >= 'A' && c <= 'F' ? c - 'A' + 'a' : c); });
	}
	if (auto it = root.find("level"); it != root.end() && !it->is_null()) {
		if (!it->is_string() || it->get<std::string>().empty()) {
			err = "script: level must be a path (relative to the repo root)";
			return false;
		}
		out.level = it->get<std::string>();
	}
	if (auto it = root.find("moves"); it != root.end() && !it->is_null()) { // #593
		if (!it->is_array()) {
			err = "script: moves must be an array of move file paths (relative to the repo root)";
			return false;
		}
		for (const json &m : *it) {
			if (!m.is_string() || m.get<std::string>().empty()) {
				err = "script: moves must be an array of move file paths (relative to the repo root)";
				return false;
			}
			out.moves.push_back(m.get<std::string>());
		}
	}
	if (auto it = root.find("bind"); it != root.end() && !it->is_null()) { // #593: {"kind": {"COMMAND": "move"}}
		if (!it->is_object()) {
			err = "script: bind must be {\"kind\": {\"COMMAND\": \"move\"}}";
			return false;
		}
		for (auto k = it->begin(); k != it->end(); ++k) {
			if (!k->is_object()) {
				err = "script: bind." + k.key() + " must be {\"COMMAND\": \"move\"}";
				return false;
			}
			for (auto c = k->begin(); c != k->end(); ++c) {
				if (command_from_name(c.key()) < 0 || !c->is_string() || c->get<std::string>().empty()) {
					err = "script: bind." + k.key() + "." + c.key() + " must bind a known command to a move name";
					return false;
				}
				out.bind.push_back(ScriptBind{k.key(), c.key(), c->get<std::string>()});
			}
		}
	}
	if (auto it = root.find("queue_sequence"); it != root.end() && !it->is_null()) { // #699: ["kind", ...]
		if (!it->is_array()) {
			err = "script: queue_sequence must be an array of kind names";
			return false;
		}
		for (const json &k : *it) {
			if (!k.is_string() || k.get<std::string>().empty()) {
				err = "script: queue_sequence must be an array of kind names";
				return false;
			}
			out.queue_sequence.push_back(k.get<std::string>());
		}
	}
	if (auto it = root.find("kind_patch"); it != root.end() && !it->is_null()) { // #1585: {"kind": {key: value}}
		if (!it->is_object()) {
			err = "script: kind_patch must be {\"kind\": {key: value}}";
			return false;
		}
		out.kind_patch = it->dump();
	}
	if (auto it = root.find("skill_tree"); it != root.end()) { // skills_v2 step 7: {"kind", "path", "notes"?}
		const auto kind = it->find("kind");
		const auto path = it->find("path");
		if (!it->is_object() || it->size() != 2 + it->count("notes") || kind == it->end() || path == it->end() ||
				!kind->is_string() || !path->is_string() || kind->get_ref<const std::string &>().empty() ||
				path->get_ref<const std::string &>().empty()) {
			err = "script: skill_tree must be {\"kind\": a kind name, \"path\": a tree file (relative to the repo root)}";
			return false;
		}
		out.skill_tree_kind = kind->get<std::string>();
		out.skill_tree_path = path->get<std::string>();
	}
	auto inputs = root.find("inputs");
	if (inputs == root.end() || !inputs->is_array()) {
		err = "script: \"inputs\" must be an array";
		return false;
	}
	uint64_t last_tick = 0;
	if (auto travel = root.find("traversal"); travel != root.end()) {
		if (!travel->is_object()) {
			err = "script: traversal must be an object";
			return false;
		}
		out.traversal = travel->dump();
	}
	if (auto expected = root.find("expect_traversal_checksum"); expected != root.end()) {
		if (!expected->is_string()) {
			err = "script: expect_traversal_checksum must be 16 hex digits";
			return false;
		}
		out.expect_traversal_checksum = expected->get<std::string>();
		if (out.expect_traversal_checksum.size() != 16 || out.expect_traversal_checksum.find_first_not_of("0123456789abcdef") != std::string::npos) {
			err = "script: expect_traversal_checksum must be 16 lowercase hex digits";
			return false;
		}
	}
	for (size_t i = 0; i < inputs->size(); ++i) {
		const json &e = (*inputs)[i];
		const std::string where = "script: inputs[" + std::to_string(i) + "]";
		if (!e.is_object()) {
			err = where + " must be an object";
			return false;
		}
		ScriptEntry se;
		for (auto it = e.begin(); it != e.end(); ++it) {
			const std::string &k = it.key();
			if (k != "tick" && k != "actor" && k != "move" && k != "yaw" && k != "pitch" && k != "aim_yaw" &&
					k != "target" && k != "point" && k != "commands" && k != "force_reaction" &&
					k != "locks" && k != "belt" && k != "notes") {
				err = where + ": unknown key \"" + k + "\"";
				return false;
			}
		}
		auto tick = e.find("tick");
		if (tick == e.end() || !tick->is_number_unsigned() || tick->get<uint64_t>() == 0) {
			err = where + ": tick must be an integer >= 1";
			return false;
		}
		se.tick = tick->get<uint64_t>();
		if (auto a = e.find("actor"); a != e.end()) {
			if (!a->is_number_unsigned() || a->get<uint64_t>() >= static_cast<uint64_t>(kMaxActors)) {
				err = where + ": actor must be an integer id";
				return false;
			}
			se.actor = static_cast<int>(a->get<uint64_t>());
		}
		if (auto m = e.find("move"); m != e.end()) {
			if (!m->is_array() || m->size() != 2 || !(*m)[0].is_number() || !(*m)[1].is_number()) {
				err = where + ": move must be [x, z]";
				return false;
			}
			se.has_move = true;
			se.move_x = static_cast<Real>((*m)[0].get<double>());
			se.move_z = static_cast<Real>((*m)[1].get<double>());
		}
		if (auto target = e.find("target"); target != e.end()) {
			if (!target->is_number_integer() || *target < -1 || *target >= kMaxActors) {
				err = where + ": target must be -1 or an actor id";
				return false;
			}
			se.has_order = true;
			se.target = target->get<int>();
		}
		if (auto p = e.find("point"); p != e.end()) {
			if (!se.has_order || !p->is_array() || p->size() != 2 || !(*p)[0].is_number() ||
					!(*p)[1].is_number() || std::abs((*p)[0].get<double>()) > 32768 ||
					std::abs((*p)[1].get<double>()) > 32768) {
				err = where + ": point requires target and bounded [x, z]";
				return false;
			}
			se.has_point = true;
			se.point_x = (*p)[0].get<Real>();
			se.point_z = (*p)[1].get<Real>();
		}
		if (!entry_number(e, "yaw", where, se.has_yaw, se.yaw, err) ||
				!entry_number(e, "pitch", where, se.has_pitch, se.pitch, err) || // #593: positive up
				!entry_number(e, "aim_yaw", where, se.has_aim_yaw, se.aim_yaw, err)) { // #1067
			return false;
		}
		if (auto c = e.find("commands"); c != e.end()) {
			if (!c->is_array()) {
				err = where + ": commands must be an array of names";
				return false;
			}
			for (const json &n : *c) {
				const int cmd = n.is_string() ? command_from_name(n.get<std::string>()) : -1;
				if (cmd < 0) {
					err = where + ": unknown command " + n.dump();
					return false;
				}
				se.commands |= 1u << cmd;
			}
		}
		if (auto f = e.find("force_reaction"); f != e.end()) {
			if (!f->is_string()) {
				err = where + ": force_reaction must be a reaction name";
				return false;
			}
			se.forced_reaction_name = f->get<std::string>();
		}
		if (auto l = e.find("locks"); l != e.end()) {
			if (!parse_names(*l, where + ".locks", se.lock_names, err)) {
				return false;
			}
			se.has_locks = true;
		}
		if (auto b = e.find("belt"); b != e.end() && !parse_belt(*b, where + ".belt", se.belt, se.belt_count, err)) {
			return false;
		}
		last_tick = std::max(last_tick, se.tick);
		out.entries.push_back(std::move(se));
	}
	std::stable_sort(out.entries.begin(), out.entries.end(),
			[](const ScriptEntry &a, const ScriptEntry &b) { return a.tick < b.tick; });
	// World commands (#589, #674): script_world.cpp.
	if (auto world = root.find("world"); world != root.end() && !detail::parse_script_world(*world, out.world, last_tick, err)) {
		return false;
	}
	// Raid actions (#601): [{"tick", "actor", "op", "from", "slot", "seam", "notes"}].
	if (auto raid = root.find("raid"); raid != root.end()) {
		if (!raid->is_array()) {
			err = "script: \"raid\" must be an array";
			return false;
		}
		for (size_t i = 0; i < raid->size(); ++i) {
			ScriptRaidEntry re;
			if (!parse_raid_entry((*raid)[i], "script: raid[" + std::to_string(i) + "]", re, err)) {
				return false;
			}
			last_tick = std::max(last_tick, re.tick);
			out.raid.push_back(re);
		}
		std::stable_sort(out.raid.begin(), out.raid.end(),
				[](const ScriptRaidEntry &a, const ScriptRaidEntry &b) { return a.tick < b.tick; });
	}
	if (auto tuning = root.find("tuning"); tuning != root.end() && !tuning->is_null()) {
		if (!tuning->is_object()) {
			err = "script: \"tuning\" must be a raid override object ({\"raid\": {...}, \"items\": {...}})";
			return false;
		}
		out.tuning = tuning->dump();
	}
	if (auto floor = root.find("xp_floor"); floor != root.end()) {
		if (!floor->is_string() || floor->get<std::string>().empty()) {
			err = "script: \"xp_floor\" must be a floor id (poses/progression.json)";
			return false;
		}
		out.xp_floor = floor->get<std::string>();
	}
	if (auto ext = root.find("bots_external"); ext != root.end()) {
		if (!ext->is_boolean()) {
			err = "script: \"bots_external\" must be true or false";
			return false;
		}
		out.bots_external = ext->get<bool>();
	}
	if (out.ticks == 0) {
		out.ticks = last_tick + 120;
	}
	return true;
}

int apply_script_tick(World &world, const Script &script, uint64_t tick) {
	if (world.bots_external() && tick == world.tick() + 1) {
		// A culled raid's recording: the host ran the bots' brains before each step and pushed what they chose as
		// the inputs below. The brains run here too, on the same whole world, so their own state follows the host's
		// (raid_checksum folds it in); what they chose is dropped, the recorded inputs standing in for it.
		std::vector<World::BotInput> chosen;
		world.think_bots(chosen);
	}
	auto it = std::lower_bound(script.entries.begin(), script.entries.end(), tick,
			[](const ScriptEntry &e, uint64_t t) { return e.tick < t; });
	// Merge every entry for this tick per actor, then push once.
	struct Merged {
		bool has_move = false;
		bool has_yaw = false;
		bool has_pitch = false; // #593
		bool has_aim_yaw = false; // #1067
		const ScriptEntry *order = nullptr;
		Real move_x = 0;
		Real move_z = 0;
		Real yaw = 0;
		Real pitch = 0;
		Real aim_yaw = 0;
		uint32_t commands = 0;
		std::string forced;
		const ScriptEntry *locks = nullptr; // #591: the last entry with "locks"
		int belt_count = 0;                 // slots 0..belt_count-1 of belt, the last entry's for each
		int belt[kBeltSlots] = {};
	};
	Merged merged[kMaxActors];
	int applied = 0;
	auto w = std::lower_bound(script.world.begin(), script.world.end(), tick,
			[](const ScriptWorldEntry &e, uint64_t t) { return e.tick < t; });
	for (; w != script.world.end() && w->tick == tick; ++w) {
		if (world.push_world_command(tick, w->cmd)) {
			++applied;
		}
	}
	for (; it != script.entries.end() && it->tick == tick; ++it) {
		const ScriptEntry &e = *it;
		if (!world.valid_actor(e.actor)) {
			continue;
		}
		Merged &m = merged[e.actor];
		m.move_x = e.has_move ? e.move_x : m.move_x;
		m.move_z = e.has_move ? e.move_z : m.move_z;
		m.yaw = e.has_yaw ? e.yaw : m.yaw;
		m.pitch = e.has_pitch ? e.pitch : m.pitch;
		m.aim_yaw = e.has_aim_yaw ? e.aim_yaw : m.aim_yaw;
		m.has_move = m.has_move || e.has_move;
		m.has_yaw = m.has_yaw || e.has_yaw;
		m.has_pitch = m.has_pitch || e.has_pitch;
		m.has_aim_yaw = m.has_aim_yaw || e.has_aim_yaw;
		if (e.has_order) m.order = &e;
		m.commands |= e.commands;
		if (!e.forced_reaction_name.empty()) {
			m.forced = e.forced_reaction_name;
		}
		if (e.has_locks) {
			m.locks = &e;
		}
		for (int b = 0; b < e.belt_count; ++b) {
			m.belt[b] = e.belt[b];
		}
		m.belt_count = std::max(m.belt_count, e.belt_count);
		++applied;
	}
	for (int a = 0; a < kMaxActors; ++a) {
		const Merged &m = merged[a];
		if (!world.valid_actor(a)) {
			continue;
		}
		const ActorState &s = world.state().actors[a];
		if (m.has_move || m.has_yaw || m.has_pitch || m.has_aim_yaw) {
			// Keep whichever part no entry mentions; the aim yaw is the camera yaw unless one gives it (#1067).
			world.set_move_input(a, tick, m.has_move ? m.move_x : s.in_move_x, m.has_move ? m.move_z : s.in_move_z,
					m.has_yaw ? m.yaw : s.in_yaw, m.has_pitch ? m.pitch : s.in_pitch, m.aim_yaw, m.has_aim_yaw);
		}
		if (m.order) {
			const auto &e = *m.order;
			world.set_order_input(a, tick, e.target, e.has_point, e.point_x, e.point_z);
		}
		for (int c = 0; c < CMD_COUNT; ++c) {
			if (m.commands & (1u << c)) {
				world.push_command(a, tick, c);
			}
		}
		if (!m.forced.empty()) {
			world.push_forced_reaction(a, tick, world.data().find_reaction(m.forced));
		}
		MoveMask locked = 0;
		std::string lock_err;
		if (m.locks != nullptr && lock_mask(world, m.locks->lock_names, locked, lock_err)) {
			world.set_locks(a, tick, locked); // an unknown name: spawn_script refused the script already
		}
		for (int b = 0; b < m.belt_count; ++b) {
			world.set_belt(a, tick, b, m.belt[b]);
		}
	}
	auto r = std::lower_bound(script.raid.begin(), script.raid.end(), tick,
			[](const ScriptRaidEntry &e, uint64_t t) { return e.tick < t; });
	for (; r != script.raid.end() && r->tick == tick; ++r) {
		if (world.push_raid_action(tick, r->actor, r->action)) {
			++applied;
		}
	}
	return applied;
}

bool load_level(World &world, std::string_view text, std::string &err) {
	const json root = json::parse(text.begin(), text.end(), nullptr, false, false);
	if (root.is_object()) {
		if (auto it = root.find("level"); it != root.end() && it->is_object()) {
			if (!world.load_arena(it->dump(), err)) {
				return false;
			}
			const auto storeys = root.find("storeys");
			return storeys == root.end() || storeys->empty() ||
					world.load_traversal(json{{"realm", "dungeon"}, {"storeys", *storeys}}.dump(), err);
		}
	}
	return world.load_arena(text, err);
}

bool load_script_level(World &world, const Script &script, const std::string &repo_root, std::string &err) {
	const std::filesystem::path root(repo_root);
	std::string text;
	if (!script.level.empty() &&
			(!read_text_file((root / script.level).string(), text, err) || !load_level(world, text, err))) {
		err = "level " + script.level + ": " + err;
		return false;
	}
	for (const std::string &m : script.moves) { // #593
		if (!read_text_file((root / m).string(), text, err) || !world.load_moves(text, err)) {
			err = "moves " + m + ": " + err;
			return false;
		}
	}
	if (!load_script_kinds(world, script, repo_root, err)) {
		return false;
	}
	if (!script.skill_tree_path.empty() && // skills_v2 step 7: after the kinds, so the tree links against them
			(!read_text_file((root / script.skill_tree_path).string(), text, err) ||
					!world.load_passive_tree(script.skill_tree_kind, script.skill_tree_path, text, err))) {
		err = "skill_tree " + script.skill_tree_path + ": " + err;
		return false;
	}
	return true;
}

bool lock_mask(const World &world, const std::vector<std::string> &names, MoveMask &out, std::string &err) {
	out = 0;
	for (const std::string &n : names) {
		const int m = world.data().find_move(n);
		if (m < 0) {
			err = "locks: unknown move \"" + n + "\"";
			return false;
		}
		out |= move_bit(m);
	}
	return true;
}

bool skill_bar_slots(const World &world, const std::vector<std::string> &names, int32_t (&out)[kSkillBarSlots],
		std::string &err) {
	if (names.size() != static_cast<size_t>(kSkillBarSlots)) {
		err = "skill_bar must have " + std::to_string(kSkillBarSlots) + " slots";
		return false;
	}
	for (int s = 0; s < kSkillBarSlots; ++s) {
		if (names[s].empty()) {
			out[s] = -1;
			continue;
		}
		const int m = world.data().find_move(names[s]);
		if (m < 0) {
			err = "skill_bar: unknown move \"" + names[s] + "\"";
			return false;
		}
		out[s] = m;
	}
	return true;
}

bool spawn_script(World &world, const Script &script, std::string &err) {
	if (!script.traversal.empty() && !world.load_traversal(script.traversal, err)) {
		return false;
	}
	if (!world.ensure_linked(err)) {
		return false;
	}
	for (const ScriptEntry &e : script.entries) {
		MoveMask unused = 0;
		if (e.has_locks && !lock_mask(world, e.lock_names, unused, err)) {
			err = "inputs at tick " + std::to_string(e.tick) + ": " + err;
			return false;
		}
	}
	if (!script.tuning.empty() && !world.load_raid_overrides(script.tuning, err)) {
		err = "tuning: " + err;
		return false;
	}
	if (!script.xp_floor.empty() && !world.set_xp_floor(script.xp_floor, err)) { // #1020
		return false;
	}
	world.set_bots_external(script.bots_external); // a culled raid's recording: its bots' inputs are in "inputs"
	world.set_seed(script.seed); // #674: before any spawn, so every actor's stream and the chest rolls follow it
	for (size_t i = 0; i < script.spawn.size(); ++i) {
		const int team = i < script.spawn_team.size() ? script.spawn_team[i] : -1;
		const std::optional<SpawnSpot> at = i < script.spawn_at.size() ? script.spawn_at[i] : std::nullopt;
		Loadout loadout;
		if (i < script.spawn_loadout.size()) {
			if (!resolve_script_loadout(world, script.spawn[i], script.spawn_loadout[i], loadout, err)) {
				err = "spawn " + script.spawn[i] + ": " + err;
				return false;
			}
		}
		const int id = world.spawn(script.spawn[i], team, loadout, at);
		if (id < 0) {
			err = "spawn " + script.spawn[i] + ": " + world.last_error();
			return false;
		}
		const int bot = i < script.spawn_bot.size() ? script.spawn_bot[i] : -1;
		if (bot >= 0 && !world.set_bot(id, bot)) {
			err = "spawn " + script.spawn[i] + ": bot " + bot_level_name(bot) + " refused (not a player kind, or no bots block)";
			return false;
		}
		if (i < script.spawn_kit.size() && script.spawn_kit[i] != 0 && !world.give_bot_kit(id)) {
			err = "spawn " + script.spawn[i] + ": " + world.last_error();
			return false;
		}
	}
	if (!script.level.empty() && world.spawn_level() < 0) {
		err = "spawn_level: " + world.last_error();
		return false;
	}
	return true;
}

bool run_script(World &world, const Script &script, std::string &err) {
	if (!spawn_script(world, script, err)) {
		return false;
	}
	while (world.tick() < script.ticks) {
		apply_script_tick(world, script, world.tick() + 1);
		if (!world.step()) {
			err = "step at tick " + std::to_string(world.tick() + 1) + ": " + world.last_error();
			return false;
		}
	}
	return true;
}

std::string checksum_hex(uint64_t checksum) {
	char buf[17];
	std::snprintf(buf, sizeof(buf), "%016llx", static_cast<unsigned long long>(checksum));
	return std::string(buf);
}

bool verify_script_checksums(const World &world, const Script &script, std::string &err) {
	if (!script.expect_traversal_checksum.empty() && checksum_hex(world.traversal_checksum()) != script.expect_traversal_checksum) {
		err = "traversal checksum MISMATCH: expected " + script.expect_traversal_checksum + ", got " + checksum_hex(world.traversal_checksum());
		return false;
	}
	if (!script.expect_checksum.empty() && checksum_hex(world.checksum()) != script.expect_checksum) {
		err = "combat checksum MISMATCH: expected " + script.expect_checksum + ", got " + checksum_hex(world.checksum());
		return false;
	}
	if (!script.expect_raid_checksum.empty()) {
		if (!world.raid_data().level.has_raid) {
			err = "expect_raid_checksum requires a raid level";
			return false;
		}
		if (checksum_hex(world.raid_checksum()) != script.expect_raid_checksum) {
			err = "raid checksum MISMATCH: expected " + script.expect_raid_checksum + ", got " + checksum_hex(world.raid_checksum());
			return false;
		}
	}
	return true;
}

std::string stats_json(const World &world) {
	json actors = json::array();
	const State &s = world.state();
	for (int i = 0; i < s.actor_count; ++i) {
		const ActorState &a = s.actors[i];
		if (!a.active) {
			continue; // a free slot below the high-water mark (#585)
		}
		json o = stats_object(a.stats);
		o["id"] = i;
		o["kind"] = world.data().kinds[a.kind].name;
		actors.push_back(std::move(o));
	}
	json out{{"tick", s.tick}, {"checksum", checksum_hex(world.checksum())}, {"actors", std::move(actors)}};
	if (world.raid_data().level.has_raid) {
		out["raid_checksum"] = checksum_hex(world.raid_checksum()); // #601: its own, only on a raid level
	}
	return out.dump();
}

std::string state_json(const World &world) {
	const State &s = world.state();
	json actors = json::array();
	for (int i = 0; i < s.actor_count; ++i) {
		const ActorState &a = s.actors[i];
		if (!a.active) {
			continue;
		}
		json buffer = json::array();
		for (const BufferedCommand &b : a.buffer) {
			if (b.cmd >= 0) {
				buffer.push_back(json{{"cmd", command_name(b.cmd)}, {"frames_left", b.frames_left}});
			}
		}
		actors.push_back(json{
				{"id", i},
				{"kind", world.data().kinds[a.kind].name},
				{"pos", json::array({a.pos.x, a.pos.y, a.pos.z})},
				{"facing", json::array({a.face_x, a.face_z})},
				{"move", move_name(world, a.move)},
				{"frame", a.move_frame},
				{"phase", phase_name(world.phase(i))},
				{"freeze", a.freeze},
				{"hp", a.hp},
				{"stamina", a.stamina},
				{"walk_mps", a.walk_mps},
				{"sprinting", (a.held & HELD_SPRINTING) != 0}, // #175
				{"charge_frames", a.charge_frames},
				{"charge_level", world.charge_level_now(i)},
				{"reaction", reaction_name(world, a.reaction)},
				{"react_frame", a.react_frame},
				{"juggle_hits", a.juggle_hits},
				{"combo", a.combo},
				{"wake", a.wake},               // #191: WakeState
				{"hidden", world.hidden(i)},
				{"in_combat", world.in_combat(i)}, // #497: the combat stance
				{"haul", a.haul},               // #198
				{"haul_lost", a.haul_lost},
				{"brain_phase", a.brain_phase}, // v1
				{"buffer", std::move(buffer)},
				{"stats", stats_object(a.stats)},
		});
	}
	json hazards = json::array(); // v1: the live ones, by slot
	for (int h = 0; h < kMaxHazards; ++h) {
		const HazardState &hz = s.hazards[h];
		if (hz.active) {
			hazards.push_back(json{{"slot", h}, {"owner", hz.owner}, {"x", hz.x}, {"z", hz.z},
					{"fuse_left", hz.fuse_left}, {"fuse_total", hz.fuse_total}});
		}
	}
	json projectiles = json::array(); // #593: the live ones, by slot
	for (int p = 0; p < kMaxProjectiles; ++p) {
		const ProjectileState &pr = s.projectiles[p];
		if (pr.active) {
			projectiles.push_back(json{{"slot", p}, {"owner", pr.owner}, {"move", pr.move},
					{"pos", json::array({pr.pos.x, pr.pos.y, pr.pos.z})}, {"vel", json::array({pr.vel.x, pr.vel.y, pr.vel.z})},
					{"ticks_left", pr.ticks_left}});
		}
	}
	json bodies = json::array(); // #589: what stays of the dead, by index
	for (int b = 0; b < s.body_count && b < kMaxBodies; ++b) {
		const BodyState &body = s.bodies[b];
		if (body.active) {
			bodies.push_back(json{{"index", b}, {"kind", world.data().kinds[body.kind].name}, {"team", body.team},
					{"pos", json::array({body.x, body.y, body.z})}, {"facing", json::array({body.face_x, body.face_z})},
					{"tick", body.tick}});
		}
	}
	json out{{"tick", s.tick}, {"checksum", checksum_hex(world.checksum())},
			{"descent", descent_outcome_name(s.descent)}, {"actors", std::move(actors)}, {"hazards", std::move(hazards)},
			{"projectiles", std::move(projectiles)}, {"bodies", std::move(bodies)}};
	if (world.raid_data().level.has_raid) {
		out["raid_checksum"] = checksum_hex(world.raid_checksum());
	}
	return out.dump();
}

} // namespace combat
