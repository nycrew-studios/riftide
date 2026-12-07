// Searching (#1010, search.h; Pablo, 2026-11-14: "Do it more like tarkov where once open, it starts scanning each
// item").
//
// The rule, per player slot, in a raid level:
//   open   (a raid action, chest:n or body:n) within loot_reach_m of a place a take could reach: refused as a take is
//          (over, dead, downed; empty when there is no such place; reach), else the place is the player's open one
//          (event search_open); another place open closes first (switch). Opening the place already open does
//          nothing.
//   close  (chest:n or body:n) closes it when it is the one open (closed); otherwise nothing happens.
//   the scan, each tick after this tick's actions (step_items), players by slot: an open place closes on a hit on the
//          searcher this tick (any EV_HIT on it), a command of this tick's input on raid.json's channel_interrupts,
//          the searcher down, KO'd or out of the raid, the place gone, or the searcher past loot_reach_m (in that
//          order). Otherwise the reveal runs: the first slot holding an item at or after the player's cursor is
//          revealed after its kind's item_frames (the open tick counts: an open on tick T reveals its first item on
//          T + item_frames - 1), the cursor moves past it (search_reveal, its slot) and the next starts; once no item
//          is left past the cursor the place is done (kSearchDone). A place with nothing left past the cursor when
//          its scan starts scans empty_frames and is then done (search_reveal, slot -1: nothing here). A slot whose
//          item another player takes mid-reveal is skipped, and the next item's reveal starts from 0.
// A close keeps the cursor (every slot below it stays revealed) and drops the reveal in progress.
// Only SearchState changes; integer ticks, no rng.
#include "combat/world.h"

#include "internal.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <iterator>
#include <string>

namespace combat {

using namespace detail;

namespace {

using nlohmann::json;

const char *const kSearchEndNames[] = {"closed", "hit", "command", "reach", "down", "gone", "switch"};
const char *const kSearchKindNames[SEARCH_KIND_COUNT] = {"chest", "monster_body", "player_body"};
constexpr int kMaxSearchFrames = 60 * 60 * 10;   // ten minutes of ticks for one item: a bound, not a rule
constexpr int kMaxSearchPermille = 100000;       // a bound on kind_permille, as kMaxLoadoutPermille

bool fail(std::string &err, const std::string &where, const std::string &what) {
	err = where + ": " + what;
	return false;
}

bool int_in(const json &o, const char *key, int lo, int hi, const std::string &where, int32_t &out, std::string &err) {
	const auto f = o.find(key);
	if (f == o.end()) {
		return fail(err, where, std::string("missing \"") + key + "\"");
	}
	const double v = f->is_number() ? f->get<double>() : -1;
	if (!f->is_number() || !(v >= lo && v <= hi) || std::floor(v) != v) {
		return fail(err, where + "." + key, "must be an integer in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]");
	}
	out = static_cast<int32_t>(v);
	return true;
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

// {item_frames, empty_frames, kind_permille: {chest, monster_body, player_body}, notes}: every key, each in bounds.
bool parse_search(const json &o, SearchDef &out, std::string &err) {
	const std::string where = "raid.search";
	if (!only_keys(o, {"item_frames", "empty_frames", "kind_permille", "notes"}, where, err) ||
			!int_in(o, "item_frames", 1, kMaxSearchFrames, where, out.item_frames, err) ||
			!int_in(o, "empty_frames", 1, kMaxSearchFrames, where, out.empty_frames, err)) {
		return false;
	}
	const auto kinds = o.find("kind_permille");
	if (kinds == o.end()) {
		return fail(err, where, "missing \"kind_permille\"");
	}
	if (!only_keys(*kinds, {"chest", "monster_body", "player_body"}, where + ".kind_permille", err)) {
		return false;
	}
	for (int k = 0; k < SEARCH_KIND_COUNT; ++k) {
		if (!int_in(*kinds, kSearchKindNames[k], 1, kMaxSearchPermille, where + ".kind_permille", out.kind_permille[k],
					err)) {
			return false;
		}
	}
	out.loaded = true;
	return true;
}

bool within(Real ax, Real az, Real bx, Real bz, Real r) {
	const Real dx = ax - bx;
	const Real dz = az - bz;
	return dx * dx + dz * dz <= r * r;
}

} // namespace

const char *search_end_name(int end) {
	return (end >= SEARCH_CLOSED && end <= SEARCH_SWITCH) ? kSearchEndNames[end] : "";
}

int32_t SearchDef::frames(int kind, bool empty) const {
	const int32_t base = empty ? empty_frames : item_frames;
	const int32_t permille = kind >= 0 && kind < SEARCH_KIND_COUNT ? kind_permille[kind] : 1000;
	return std::max(1, scale_permille(base, permille));
}

bool load_search_rules(const RaidData &data, SearchDef &out, std::string &err) {
	out = SearchDef{};
	if (data.raid_text.empty()) {
		return true;
	}
	const json root = json::parse(data.raid_text, nullptr, false);
	const auto search = root.is_object() ? root.find("search") : root.end();
	if (search == root.end()) {
		return fail(err, "raid", "missing \"search\"");
	}
	SearchDef check;
	if (!parse_search(*search, check, err)) {
		return false;
	}
	json effect = *search;
	const std::string prefix = "raid.search.";
	for (const RaidTunable &t : data.tunables) {
		if (t.key.rfind(prefix, 0) != 0) {
			continue;
		}
		std::string pointer = "/" + t.key.substr(prefix.size());
		std::replace(pointer.begin(), pointer.end(), '.', '/');
		effect[json::json_pointer(pointer)] = t.value;
	}
	return parse_search(effect, out, err);
}

// ---------------------------------------------------------------------------
// The records

uint8_t *World::search_cursor(int slot, int place, int index) {
	if (slot < 0 || slot >= kMaxPlayers || index < 0) {
		return nullptr;
	}
	if (place == PLACE_CHEST && index < kMaxChests) {
		return &search_.chest[slot][index];
	}
	if (place == PLACE_BODY && index < kMaxBodies) {
		return &search_.body[slot][index];
	}
	return nullptr;
}

bool World::search_revealed(int player_slot, int place, int index, int slot) const {
	if (place == PLACE_PILE) {
		return true; // a pile needs no scan
	}
	if (player_slot < 0 || player_slot >= kMaxPlayers || index < 0 || slot < 0) {
		return false;
	}
	uint8_t cursor = 0;
	if (place == PLACE_CHEST && index < kMaxChests) {
		cursor = search_.chest[player_slot][index];
	} else if (place == PLACE_BODY && index < kMaxBodies && index < state_.body_count &&
			search_.body_tick[index] == state_.bodies[index].tick) {
		cursor = search_.body[player_slot][index];
	} else {
		return false;
	}
	return cursor == kSearchDone || slot < cursor;
}

// ---------------------------------------------------------------------------
// Open and close (step_items, in push order)

void World::end_search(int slot, int actor, int end, uint64_t t) {
	SearchOpen &o = search_.open[slot];
	if (actor >= 0) {
		emit(make_event(t, EV_SEARCH_CLOSE, actor, -1, -1, o.place, o.index, -1, end));
	}
	o = SearchOpen{};
}

void World::search_open(int actor, const RaidAction &a, uint64_t t) {
	const auto refuse = [&](int why) { emit(make_event(t, EV_ITEM_REFUSED, actor, -1, -1, RAID_OPEN, -1, -1, why)); };
	if (const int why = raid_refusal(actor); why >= 0) {
		refuse(why);
		return;
	}
	LootPlace lp;
	if (!search_def_.loaded || (a.place != PLACE_CHEST && a.place != PLACE_BODY) || !loot_place(a.place, a.index, lp)) {
		refuse(REFUSE_EMPTY);
		return;
	}
	const ActorState &s = state_.actors[actor];
	if (!within(s.pos.x, s.pos.z, lp.x, lp.z, raid_data_.rules.loot_reach_m)) {
		refuse(REFUSE_REACH);
		return;
	}
	if (locked_chest(a.place, a.index)) {
		refuse(REFUSE_LOCKED);
		return;
	}
	SearchOpen &o = search_.open[s.player_slot];
	if (o.place == a.place && o.index == a.index) {
		return; // already open: the reveal runs on
	}
	if (o.place != PLACE_NONE) {
		end_search(s.player_slot, actor, SEARCH_SWITCH, t);
	}
	if (a.place == PLACE_BODY && search_.body_tick[a.index] != state_.bodies[a.index].tick) {
		for (auto &player : search_.body) {
			player[a.index] = 0; // a newer body in this entry: everyone starts it over
		}
		search_.body_tick[a.index] = state_.bodies[a.index].tick;
	}
	o.place = a.place;
	o.index = a.index;
	o.slot = -1;
	o.ticks = 0;
	search_.ever = 1;
	emit(make_event(t, EV_SEARCH_OPEN, actor, -1, -1, a.place, a.index));
}

void World::search_close(int actor, const RaidAction &a, uint64_t t) {
	if (!valid_actor(actor)) {
		return;
	}
	const int slot = state_.actors[actor].player_slot;
	if (slot >= 0 && slot < kMaxPlayers && search_.open[slot].place == a.place && search_.open[slot].index == a.index) {
		end_search(slot, actor, SEARCH_CLOSED, t);
	}
}

// ---------------------------------------------------------------------------
// The scan

void World::step_search(uint64_t t) {
	for (int slot = 0; slot < kMaxPlayers; ++slot) {
		SearchOpen &o = search_.open[slot];
		if (o.place == PLACE_NONE) {
			continue;
		}
		int i = -1;
		for (int j = 0; j < state_.actor_count && i < 0; ++j) {
			i = state_.actors[j].active && state_.actors[j].player_slot == slot ? j : -1;
		}
		if (i < 0) {
			end_search(slot, -1, SEARCH_DOWN, t); // its actor left (it extracted): nothing to tell
			continue;
		}
		const ActorState &s = state_.actors[i];
		bool hit = false;
		for (auto e = events_.rbegin(); e != events_.rend() && e->tick == t && !hit; ++e) {
			hit = e->type == EV_HIT && e->other == i;
		}
		const PendingInput &in = pending_[i][t % kInputRing];
		LootPlace lp;
		const bool place = loot_place(o.place, o.index, lp) &&
				(o.place != PLACE_BODY || search_.body_tick[o.index] == state_.bodies[o.index].tick);
		int end = -1;
		if (hit) {
			end = SEARCH_HIT;
		} else if (in.tick == t && (in.commands & raid_data_.rules.channel_interrupts) != 0) {
			end = SEARCH_COMMAND;
		} else if (raid_refusal(i) >= 0) {
			end = SEARCH_DOWN;
		} else if (!place) {
			end = SEARCH_GONE;
		} else if (!within(s.pos.x, s.pos.z, lp.x, lp.z, raid_data_.rules.loot_reach_m)) {
			end = SEARCH_REACH;
		}
		if (end >= 0) {
			end_search(slot, i, end, t);
			continue;
		}
		uint8_t &cursor = *search_cursor(slot, o.place, o.index);
		if (cursor == kSearchDone) {
			continue; // every slot revealed: the place stays open, nothing left to scan
		}
		int next = -1;
		for (int k = cursor; k < lp.slots && next < 0; ++k) {
			next = lp.items[k].def >= 0 ? k : -1;
		}
		if (next != o.slot) {
			o.slot = next; // a new reveal (or the empty scan) starts: its item was taken from under it, or the last ended
			o.ticks = 0;
		}
		if (++o.ticks < search_def_.frames(lp.kind, next < 0)) {
			continue;
		}
		o.ticks = 0;
		o.slot = -1;
		bool left = false;
		for (int k = next + 1; next >= 0 && k < lp.slots && !left; ++k) {
			left = lp.items[k].def >= 0;
		}
		cursor = left ? static_cast<uint8_t>(next + 1) : kSearchDone;
		emit(make_event(t, EV_SEARCH_REVEAL, i, -1, -1, o.place, o.index, -1, next));
	}
}

} // namespace combat
