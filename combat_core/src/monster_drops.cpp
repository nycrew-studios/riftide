// Monster drops (#928, monster_drops.h; Pablo, 2026-11-13: "i should be able to loot the bodies of both the PvE
// enemies and the other players").
//
// The rule: in a raid level, each tick before its raid actions (step_items), every monster body (State::bodies with
// no player slot) whose DropBody has not rolled for it rolls its kind's drop table: the lines in order, each passing
// with its chance_permille and then drawing one of its items evenly, the item landing in the body's next drop slot
// found in raid, owner -1. A kind with no table rolls nothing; no table lists a key (#1217: parse_line refuses one).
// The roll's rng is local: seeded from the world seed,
// the stream kMaxActors + kMaxChests + the body's index (past every actor's and chest's, as fill_chests seeds) and the
// body's tick, both through mix32, so a replay, a rewind or a client rolls the same items and no other rng moves. A body:n take on a monster body (items.cpp) takes from these slots.
// Only DropsState changes; ever is set once an item lands.
#include "combat/perks.h"
#include "combat/world.h"

#include "internal.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <string>

namespace combat {

using namespace detail;

namespace {

using nlohmann::json;

uint32_t drop_rng_next(uint32_t &x) {
	x ^= x << 13;
	x ^= x >> 17;
	x ^= x << 5;
	return x;
}

bool fail(std::string &err, const std::string &where, const std::string &what) {
	err = where + ": " + what;
	return false;
}

bool only_keys(const json &o, std::initializer_list<const char *> keys, const std::string &where, std::string &err) {
	if (!o.is_object()) {
		return fail(err, where, "expected an object");
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		if (std::none_of(keys.begin(), keys.end(), [&](const char *k) { return it.key() == k; })) {
			return fail(err, where, "unknown key \"" + it.key() + "\"");
		}
	}
	return true;
}

// One line: {chance_permille: an integer in [0, 1000], items: 1 or more known item ids, never a key (#1217), notes}.
bool parse_line(const json &o, const ItemsDef &items, const std::string &where, DropLineDef &out, std::string &err) {
	if (!only_keys(o, {"chance_permille", "items", "notes"}, where, err)) {
		return false;
	}
	const auto c = o.find("chance_permille");
	if (c == o.end() || !c->is_number() || std::floor(c->get<double>()) != c->get<double>() ||
			!(c->get<double>() >= 0 && c->get<double>() <= 1000)) {
		return fail(err, where + ".chance_permille", "must be an integer in [0, 1000]");
	}
	out.chance_permille = static_cast<int32_t>(c->get<double>());
	const auto list = o.find("items");
	if (list == o.end() || !list->is_array() || list->empty()) {
		return fail(err, where + ".items", "expected a list of 1 or more item ids");
	}
	for (const json &id : *list) {
		const int d = id.is_string() ? items.find(id.get<std::string>()) : -1;
		if (d < 0) {
			return fail(err, where + ".items", "unknown item " + id.dump());
		}
		if (items.items[d].kind == ITEM_KEY) {
			return fail(err, where + ".items", "a key never drops (#1217): " + id.dump());
		}
		out.items.push_back(d);
	}
	return true;
}

bool parse_drops(const json &o, const ItemsDef &items, DropsDef &out, std::string &err) {
	if (!only_keys(o, {"tables", "kinds", "notes"}, "items.drops", err)) {
		return false;
	}
	const auto tables = o.find("tables");
	if (tables == o.end() || !tables->is_object()) {
		return fail(err, "items.drops.tables", "expected an object of drop tables by name");
	}
	for (auto it = tables->begin(); it != tables->end(); ++it) { // sorted by name
		const std::string where = "items.drops.tables." + it.key();
		if (!only_keys(it.value(), {"lines", "notes"}, where, err)) {
			return false;
		}
		const auto lines = it.value().find("lines");
		if (lines == it.value().end() || !lines->is_array() || lines->empty() ||
				lines->size() > static_cast<size_t>(kDropSlots)) {
			return fail(err, where + ".lines", "expected 1 to " + std::to_string(kDropSlots) + " lines");
		}
		DropTableDef t;
		t.name = it.key();
		for (size_t i = 0; i < lines->size(); ++i) {
			DropLineDef line;
			if (!parse_line((*lines)[i], items, where + ".lines[" + std::to_string(i) + "]", line, err)) {
				return false;
			}
			t.lines.push_back(std::move(line));
		}
		out.tables.push_back(std::move(t));
	}
	const auto kinds = o.find("kinds");
	if (kinds == o.end() || !kinds->is_object()) {
		return fail(err, "items.drops.kinds", "expected an object of monster kind -> drop table");
	}
	for (auto it = kinds->begin(); it != kinds->end(); ++it) { // sorted by kind
		const std::string name = it.value().is_string() ? it.value().get<std::string>() : std::string();
		const auto t = std::find_if(out.tables.begin(), out.tables.end(), [&](const DropTableDef &d) { return d.name == name; });
		if (t == out.tables.end()) {
			return fail(err, "items.drops.kinds." + it.key(), "no drop table " + it.value().dump());
		}
		out.kinds.push_back(DropKindDef{it.key(), static_cast<int>(t - out.tables.begin())});
	}
	return true;
}

} // namespace

int DropsDef::table_for(std::string_view kind) const {
	for (const DropKindDef &k : kinds) {
		if (k.kind == kind) {
			return k.table;
		}
	}
	return -1;
}

bool load_drop_rules(const RaidData &data, DropsDef &out, std::string &err) {
	out = DropsDef{};
	if (data.items_text.empty()) {
		return true;
	}
	const json root = json::parse(data.items_text, nullptr, false);
	const auto drops = root.is_object() ? root.find("drops") : root.end();
	if (drops == root.end()) {
		return true;
	}
	DropsDef next;
	if (!parse_drops(*drops, data.items, next, err)) {
		return false;
	}
	out = std::move(next);
	return true;
}

// ---------------------------------------------------------------------------
// The roll and the loot

const ItemRef *World::monster_loot(int body) const {
	if (body < 0 || body >= state_.body_count || body >= kMaxBodies) {
		return nullptr;
	}
	const BodyState &b = state_.bodies[body];
	const DropBody &d = drops_.bodies[body];
	return b.active != 0 && b.player_slot < 0 && d.tick == b.tick && d.tick != 0 ? d.items : nullptr;
}

void World::roll_drops() {
	for (int b = 0; b < state_.body_count && b < kMaxBodies; ++b) {
		const BodyState &body = state_.bodies[b];
		DropBody &d = drops_.bodies[b];
		if (body.active == 0 || body.player_slot >= 0 || body.tick == 0 || d.tick == body.tick) {
			continue;
		}
		d = DropBody{};
		d.tick = body.tick;
		const bool known = body.kind >= 0 && body.kind < static_cast<int>(data_.kinds.size());
		const int table = known ? drops_def_.table_for(data_.kinds[body.kind].name) : -1;
		if (table < 0) {
			continue;
		}
		uint32_t rng = mix32(rng_seed(seed_, kMaxActors + kMaxChests + b) ^ mix32(static_cast<uint32_t>(body.tick)));
		rng = rng != 0 ? rng : 0x9E3779B9u; // xorshift never leaves 0
		int slot = 0;
		for (const DropLineDef &line : drops_def_.tables[table].lines) {
			const bool lands = static_cast<int32_t>(drop_rng_next(rng) % 1000u) < line.chance_permille;
			const uint32_t pick = drop_rng_next(rng) % static_cast<uint32_t>(line.items.size());
			if (lands && slot < kDropSlots) {
				const int16_t def_id = static_cast<int16_t>(line.items[pick]);
				d.items[slot] = ItemRef{def_id, ITEM_FOUND_IN_RAID, -1, mint_uid()};
				init_item_metadata(raid_data_.items.items[static_cast<size_t>(def_id)], d.items[slot], &rng);
				++slot;
				drops_.ever = 1;
			}
		}
	}
}

} // namespace combat
