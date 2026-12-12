#pragma once

#include <nlohmann/json.hpp>

namespace combat {

// GDD §4.1. The original class still identifies the merchant's specialty.
// Apply the same equip permission to the raid, saved kits and purchases.
inline bool universal_armor(const nlohmann::json &item) {
	return item.contains("kind") && item["kind"] == "armour" &&
			item.contains("armor_class") && item["armor_class"] == "universal";
}

} // namespace combat
