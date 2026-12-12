// Progression (#1020, progression.h): poses/progression.json, the floor that turns counting on, the XP each event
// earns and a player slot's result. Only ProgressionState changes; nothing here touches the combat State or the
// raid's.
#include "combat/world.h"

#include "internal.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cstdint>
#include <string>

namespace combat {

using namespace detail;

namespace {

using nlohmann::json;

constexpr int64_t kMaxXp = 1000000;       // one source's XP, and a level row
constexpr int64_t kMaxPermille = 100000;  // a floor's or a share's permille
constexpr int64_t kMaxLevels = 1000;

bool fail(std::string &err, const std::string &where, const std::string &what) {
	err = "progression." + where + ": " + what;
	return false;
}

bool only_keys(const json &o, std::initializer_list<const char *> keys, const std::string &where, std::string &err) {
	if (!o.is_object()) {
		return fail(err, where, "expected an object");
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		if (std::none_of(keys.begin(), keys.end(), [&](const char *k) { return it.key() == k; })) {
			return fail(err, where.empty() ? it.key() : where + "." + it.key(), "unknown key");
		}
	}
	return true;
}

// o[key], an integer in [lo, hi], into out.
bool integer(const json &o, const char *key, int64_t lo, int64_t hi, const std::string &where, int32_t &out,
		std::string &err) {
	const auto f = o.find(key);
	const std::string at = where.empty() ? key : where + "." + key;
	if (f == o.end()) {
		return fail(err, at, "missing");
	}
	if (!f->is_number_integer() || f->get<int64_t>() < lo || f->get<int64_t>() > hi) {
		return fail(err, at, "must be an integer in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]");
	}
	out = static_cast<int32_t>(f->get<int64_t>());
	return true;
}

// o[key], an object of name -> integer in [0, hi], into out (sorted by name: json objects are).
bool table(const json &o, const char *key, int64_t hi, const std::string &where, std::vector<std::pair<std::string, int32_t>> &out,
		std::string &err) {
	const auto f = o.find(key);
	const std::string at = where.empty() ? key : where + "." + key;
	if (f == o.end() || !f->is_object()) {
		return fail(err, at, "expected an object of name -> integer");
	}
	for (auto it = f->begin(); it != f->end(); ++it) {
		int32_t v = 0;
		if (!integer(*f, it.key().c_str(), 0, hi, at, v, err)) {
			return false;
		}
		out.emplace_back(it.key(), v);
	}
	return true;
}

int32_t lookup(const std::vector<std::pair<std::string, int32_t>> &rows, std::string_view name, int32_t fallback) {
	for (const auto &[n, v] : rows) {
		if (n == name) {
			return v;
		}
	}
	return fallback;
}

// a + b, held in int32 (XP never wraps).
int32_t add_capped(int32_t a, int64_t b) {
	return static_cast<int32_t>(std::clamp<int64_t>(int64_t(a) + b, 0, INT32_MAX));
}

} // namespace

int32_t ProgressionDef::kill_xp(std::string_view kind) const {
	return lookup(kill, kind, kill_default);
}

int32_t ProgressionDef::floor_xp_permille(std::string_view floor) const {
	return lookup(floor_permille, floor, floor_default_permille);
}

bool load_progression_json(std::string_view text, ProgressionDef &out, std::string &err) {
	const json root = json::parse(text.begin(), text.end(), nullptr, false, false);
	if (!only_keys(root, {"schema", "notes", "max_level", "level_xp", "points_per_level", "xp", "floor_xp_permille", "floor_xp_default_permille", "ward_death_permille"},
				"", err)) {
		return false;
	}
	ProgressionDef next;
	int32_t schema = 0;
	if (!integer(root, "schema", 1, 1, "", schema, err) || !integer(root, "max_level", 1, kMaxLevels, "", next.max_level, err) ||
			!integer(root, "points_per_level", 0, 1000, "", next.points_per_level, err) ||
			!integer(root, "floor_xp_default_permille", 0, kMaxPermille, "", next.floor_default_permille, err) ||
			!table(root, "floor_xp_permille", kMaxPermille, "", next.floor_permille, err)) {
		return false;
	}
	const auto rows = root.find("level_xp");
	if (rows == root.end() || !rows->is_array() || rows->size() != static_cast<size_t>(next.max_level)) {
		return fail(err, "level_xp", "expected max_level rows of total XP");
	}
	for (size_t i = 0; i < rows->size(); ++i) {
		const json &r = (*rows)[i];
		const int64_t before = i == 0 ? -1 : next.level_xp.back();
		if (!r.is_number_integer() || r.get<int64_t>() <= before || r.get<int64_t>() > kMaxXp * kMaxLevels ||
				(i == 0 && r.get<int64_t>() != 0)) {
			return fail(err, "level_xp[" + std::to_string(i) + "]", "rows rise from 0, each an integer");
		}
		next.level_xp.push_back(static_cast<int32_t>(r.get<int64_t>()));
	}
	const auto xp = root.find("xp");
	if (xp == root.end() || !only_keys(*xp, {"kill", "kill_default", "loot", "player", "extract", "extract_bonus_permille", "kept_on_death_permille", "notes"}, "xp", err)) {
		return xp == root.end() ? fail(err, "xp", "missing") : false;
	}
	if (!table(*xp, "kill", kMaxXp, "xp", next.kill, err) || !integer(*xp, "kill_default", 0, kMaxXp, "xp", next.kill_default, err) ||
			!integer(*xp, "player", 0, kMaxXp, "xp", next.player, err) ||
			!integer(*xp, "extract", 0, kMaxXp, "xp", next.extract, err) ||
			!integer(*xp, "extract_bonus_permille", 0, kMaxPermille, "xp", next.extract_bonus_permille, err) ||
			!integer(*xp, "kept_on_death_permille", 0, 1000, "xp", next.kept_on_death_permille, err)) {
		return false;
	}
	const auto ward = root.find("ward_death_permille");
	if (ward != root.end() && (!ward->is_array() || ward->size() != phase1::kMaxSafePocketSlots)) {
		return fail(err, "ward_death_permille", "expected one rate per Ward tier");
	}
	for (int i = 0; i < phase1::kMaxSafePocketSlots; ++i) {
		if (ward == root.end()) { // Legacy progression bundles.
			next.ward_death_permille[i] = next.kept_on_death_permille;
			continue;
		}
		const auto &rate = (*ward)[i];
		if (!rate.is_number_integer() || rate < 0 || rate > 1000) {
			return fail(err, "ward_death_permille", "expected integers in [0, 1000]");
		}
		next.ward_death_permille[i] = rate.get<int32_t>();
	}
	const auto loot = xp->find("loot");
	static const char *const kRarities[RARITY_COUNT] = {"common", "uncommon", "magic", "rare", "mythic"};
	if (loot == xp->end() || !only_keys(*loot, {"common", "uncommon", "magic", "rare", "mythic"}, "xp.loot", err)) {
		return loot == xp->end() ? fail(err, "xp.loot", "missing") : false;
	}
	if (!integer(*loot, "common", 0, kMaxXp, "xp.loot", next.loot[RARITY_COMMON], err) ||
			!integer(*loot, "rare", 0, kMaxXp, "xp.loot", next.loot[RARITY_RARE], err)) {
		return false;
	}
	next.loot[RARITY_UNCOMMON] = loot->contains("uncommon") ? -1 : next.loot[RARITY_COMMON];
	next.loot[RARITY_MAGIC] = loot->contains("magic") ? -1 : (next.loot[RARITY_COMMON] + next.loot[RARITY_RARE]) / 2;
	next.loot[RARITY_MYTHIC] = loot->contains("mythic") ? -1 : next.loot[RARITY_RARE];
	for (int r = 0; r < RARITY_COUNT; ++r) {
		if (loot->contains(kRarities[r]) && !integer(*loot, kRarities[r], 0, kMaxXp, "xp.loot", next.loot[r], err)) {
			return false;
		}
	}
	next.loaded = true;
	out = std::move(next);
	return true;
}

// ---------------------------------------------------------------------------
// World: the data and the floor

bool World::load_progression(std::string_view json_text, std::string &err) {
	ProgressionDef next;
	if (!load_progression_json(json_text, next, err)) {
		last_error_ = err;
		return false;
	}
	for (const auto &[kind, xp] : next.kill) { // a kind's name must be one the sim knows (a typo would pay the default)
		if (!data_.kinds.empty() && std::none_of(data_.kinds.begin(), data_.kinds.end(), [&](const ActorKindDef &k) { return k.name == kind; })) {
			err = "progression.xp.kill." + kind + ": no such actor kind";
			last_error_ = err;
			return false;
		}
	}
	progression_def_ = std::move(next);
	return true;
}

bool World::set_xp_floor(std::string_view floor, std::string &err) {
	if (!progression_def_.loaded) {
		err = "xp_floor: no poses/progression.json loaded";
	} else if (state_.tick != 0) {
		err = "xp_floor: the floor is set before the first tick";
	} else if (floor.empty() || floor.size() > 64) {
		err = "xp_floor: a floor id of 1 to 64 characters";
	} else {
		xp_floor_permille_ = progression_def_.floor_xp_permille(floor);
		progress_ = ProgressionState{};
		progress_.ever = 1; // counting is on: the state joins raid_checksum()
		return true;
	}
	last_error_ = err;
	return false;
}

// ---------------------------------------------------------------------------
// The rules

bool World::xp_earning(int slot) const {
	return progress_.ever != 0 && slot >= 0 && slot < kMaxPlayers && raid_.players[slot].outcome == RAID_RUNNING &&
			state_.descent == DESCENT_RUNNING;
}

// Who a down sequence pays: a live player actor's slot and team, else none.
void World::xp_mark_finisher(ProgressionPlayer &v, int actor) const {
	const bool player = actor >= 0 && actor < state_.actor_count && state_.actors[actor].player_slot >= 0 &&
			state_.actors[actor].player_slot < kMaxPlayers;
	v.by_slot = player ? state_.actors[actor].player_slot : -1;
	v.by_team = player ? state_.actors[actor].team : -1;
}

// World::emit's hook: the events that earn XP, in emit order.
void World::note_xp(const Event &e) {
	if (progress_.ever == 0 || e.actor < 0 || e.actor >= state_.actor_count) {
		return;
	}
	const ActorState &victim = state_.actors[e.actor];
	const int vslot = victim.player_slot;
	if (vslot < 0 || vslot >= kMaxPlayers) {
		if (e.type == EV_KO && e.other >= 0 && e.other < state_.actor_count) { // a monster's KO: its killer's
			const int slot = state_.actors[e.other].player_slot;
			if (xp_earning(slot)) {
				const int64_t xp =
						permille_down(progression_def_.kill_xp(data_.kinds[victim.kind].name), xp_floor_permille_);
				progress_.players[slot].kills = add_capped(progress_.players[slot].kills, xp);
			}
		}
		return;
	}
	ProgressionPlayer &v = progress_.players[vslot];
	switch (e.type) {
		case EV_DOWN:
			v.downed = 1;
			xp_mark_finisher(v, e.other);
			break;
		case EV_DOWN_OUT:
			if (e.other >= 0) {
				xp_mark_finisher(v, e.other);
			}
			break;
		case EV_REVIVED:
			v.downed = 0;
			v.by_slot = -1;
			v.by_team = -1;
			break;
		case EV_KO: {
			if (!v.downed) {
				xp_mark_finisher(v, e.other);
			}
			const int slot = v.by_slot;
			const bool squad = v.by_team == victim.team;
			v.downed = 0;
			v.by_slot = -1;
			v.by_team = -1;
			if (v.paid == 0 && slot != vslot && !squad && xp_earning(slot)) {
				v.paid = 1;
				progress_.players[slot].players = add_capped(progress_.players[slot].players, progression_def_.player);
			}
			break;
		}
		default:
			break;
	}
}

// raid_take's hook: an item taken from `place` (PLACE_CHEST, or PLACE_BODY for a monster's body; PLACE_NONE pays
// nothing) at index's slot.
void World::xp_loot(int actor, int place, int index, int slot, int def) {
	const int pslot = state_.actors[actor].player_slot;
	if (!xp_earning(pslot) || def < 0 || def >= static_cast<int>(raid_data_.items.items.size()) || slot < 0) {
		return;
	}
	if (place == PLACE_CHEST && index >= 0 && index < kMaxChests && slot < kMaxContainerSlots) {
		const uint16_t b = static_cast<uint16_t>(1u << slot);
		if (progress_.chest_paid[index] & b) {
			return;
		}
		progress_.chest_paid[index] = static_cast<uint16_t>(progress_.chest_paid[index] | b);
	} else if (place == PLACE_BODY && index >= 0 && index < kMaxBodies && slot < kDropSlots) {
		if (progress_.body_tick[index] != drops_.bodies[index].tick) {
			progress_.body_tick[index] = drops_.bodies[index].tick; // a newer body in this entry: its slots pay afresh
			progress_.body_paid[index] = 0;
		}
		const uint8_t b = static_cast<uint8_t>(1u << slot);
		if (progress_.body_paid[index] & b) {
			return;
		}
		progress_.body_paid[index] = static_cast<uint8_t>(progress_.body_paid[index] | b);
	} else {
		return;
	}
	const int rarity = std::clamp(raid_data_.items.items[def].rarity, 0, RARITY_COUNT - 1);
	progress_.players[pslot].loot = add_capped(progress_.players[pslot].loot, progression_def_.loot[rarity]);
}

XpResult World::xp_result(int slot) const {
	XpResult r;
	if (slot < 0 || slot >= kMaxPlayers || progress_.ever == 0) {
		return r;
	}
	const ProgressionPlayer &p = progress_.players[slot];
	r.kills = p.kills;
	r.players = p.players;
	r.loot = p.loot;
	r.earned = add_capped(add_capped(p.kills, p.players), p.loot);
	// How this player's raid ended: out with what it earned (1), out with a share of it (2), or not yet (0).
	int end = 0;
	if (raid_data_.ready && raid_data_.level.has_raid) {
		const int outcome = raid_.players[slot].outcome;
		end = outcome == RAID_EXTRACTED ? 1 : outcome == RAID_RUNNING ? 0
																	  : 2;
	} else if (data_.arena.has_exit) {
		end = state_.descent == DESCENT_CLEARED ? 1 : state_.descent == DESCENT_RUNNING ? 0
																						: 2;
	}
	if (end == 1) {
		r.extract = progression_def_.extract;
		const int32_t base = add_capped(r.earned, r.extract);
		r.bonus = permille_down(base, progression_def_.extract_bonus_permille);
		r.kept = add_capped(base, r.bonus);
	} else if (end == 2) {
		const int tier = raid_.players[slot].ward_tier;
		const int rate = valid_ward_tier(tier) ? progression_def_.ward_death_permille[tier - 1]
											   : progression_def_.kept_on_death_permille;
		r.kept = permille_down(r.earned, rate);
	}
	return r;
}

} // namespace combat
