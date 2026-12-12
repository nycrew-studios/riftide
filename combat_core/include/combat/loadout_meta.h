#pragma once

#include "combat/phase1_contract.h"
#include "combat/world.h"

#include <nlohmann/json.hpp>

namespace combat {

// Reject invalid values before narrowing. A missing lives pair uses the item definition.
// A partial pair or a broken item must not turn into a full set of lives.
inline bool parse_loadout_meta(const nlohmann::json &obj, ItemMetaOverride &out) {
	if (!obj.is_object()) {
		return false;
	}
	const auto read = [](const nlohmann::json &v, uint64_t low, uint64_t high, uint8_t &dest) {
		if (!v.is_number_integer()) {
			return false;
		}
		const uint64_t n = v.get<uint64_t>();
		if (n < low || n > high) {
			return false;
		}
		dest = static_cast<uint8_t>(n);
		return true;
	};
	ItemMetaOverride meta{};
	for (const auto &[key, value] : obj.items()) {
		if (key == "rarity") {
			if (!read(value, phase1::kRarityMin, phase1::kRarityMax, meta.rarity)) {
				return false;
			}
		} else if (key == "max_lives") {
			if (!read(value, phase1::kMinDurabilityLives, phase1::kMaxDurabilityLives, meta.max_lives)) {
				return false;
			}
		} else if (key == "lives_remaining") {
			if (!read(value, 1, phase1::kMaxDurabilityLives, meta.lives_remaining)) {
				return false;
			}
		} else if (key == "mythic_passive_id") {
			if (!read(value, 0, phase1::kMythicPassiveCount, meta.mythic_passive_id)) {
				return false;
			}
		} else if (key == "perks") {
			if (!value.is_array() || value.size() != phase1::kMaxPerksPerItem) {
				return false;
			}
			for (size_t i = 0; i < value.size(); ++i) {
				if (!read(value[i], 0, phase1::kCorePerkCount, meta.perks[i])) {
					return false;
				}
			}
		} else if (key == "extracted" && value.is_boolean()) {
			meta.extracted = value.get<bool>() ? 1 : 0;
		} else {
			return false;
		}
	}
	if ((meta.max_lives == 0) != (meta.lives_remaining == 0) || meta.lives_remaining > meta.max_lives) {
		return false;
	}
	out = meta;
	return true;
}

// SPEC-0030 AC-2. The server roster and the recorder share one spelling for item overrides.
// An empty object takes the definition defaults. Omit the entire section for legacy kits.
inline nlohmann::json loadout_meta_json(const ItemMetaOverride &meta) {
	nlohmann::json out = nlohmann::json::object();
	if (meta.rarity) {
		out["rarity"] = meta.rarity;
	}
	if (meta.max_lives || meta.lives_remaining) {
		out["max_lives"] = meta.max_lives;
		out["lives_remaining"] = meta.lives_remaining;
	}
	if (meta.perks[0] || meta.perks[1] || meta.perks[2]) {
		out["perks"] = nlohmann::json::array({meta.perks[0], meta.perks[1], meta.perks[2]});
	}
	if (meta.mythic_passive_id) {
		out["mythic_passive_id"] = meta.mythic_passive_id;
	}
	if (meta.extracted) {
		out["extracted"] = true;
	}
	return out;
}

} // namespace combat
