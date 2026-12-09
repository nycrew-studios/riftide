// The save's names in one place (#2081): the poses/save.json rows the server's code reaches by name, the rows each
// vendor has, and the header's keys. poses/save.json is the table of what a save holds; this file is the list of what
// the code assumes it holds, and load_save_rules refuses a save.json that lacks one of these rows or gives it another
// kind (check_named_rows), so a row renamed or dropped there is a refusal at load, never a silent default in the code.
// The code reads every such name through these constants: a new one is a line here and a row in save.json.
#pragma once

#include "net/saves.h"

namespace net::save_rows {

inline constexpr const char *kGold = "gold";
inline constexpr const char *kStashUpgrades = "stash_upgrades"; // #1999
inline constexpr const char *kLevel = "level";
inline constexpr const char *kXp = "xp";
inline constexpr const char *kSkillPoints = "skill_points";
inline constexpr const char *kSkills = "skills";
inline constexpr const char *kSkillBar = "skill_bar";
inline constexpr const char *kSkillsEpoch = "skills_epoch";
inline constexpr const char *kBody = "body"; // #874: the raid's roster takes a player's body from it
inline constexpr const char *kFriends = "friends"; // #1269: the friends system's three name lists
inline constexpr const char *kRequestsIn = "requests_in";
inline constexpr const char *kRequestsOut = "requests_out";

struct Row {
	const char *name;
	SaveField::Kind kind;
};

// Every row above with the kind the code reads it as. The kit, the class and the stash are found by their kind and
// classes_from (SaveRules::kit, classes, stash), not by name.
inline constexpr Row kRows[] = {
		{kGold, SaveField::Kind::kInt},
		{kStashUpgrades, SaveField::Kind::kInt},
		{kLevel, SaveField::Kind::kInt},
		{kXp, SaveField::Kind::kInt},
		{kSkillPoints, SaveField::Kind::kInt},
		{kSkills, SaveField::Kind::kIdList},
		{kSkillBar, SaveField::Kind::kIdList},
		{kSkillsEpoch, SaveField::Kind::kInt},
		{kBody, SaveField::Kind::kChoice},
		{kFriends, SaveField::Kind::kNameList},
		{kRequestsIn, SaveField::Kind::kNameList},
		{kRequestsOut, SaveField::Kind::kNameList},
};

// The rows each vendor has, an int each: the prefix and the vendor's id. save.json makes them with a "per" row over
// kVendorsFile's kVendorsKey, so a vendor added there has its rows in every save at the next load.
inline constexpr const char *kSpentPrefix = "spent_"; // gold spent with the vendor (#1996, net/loyalty.h)
inline constexpr const char *kRepPrefix = "rep_";     // reputation with the vendor (#1998, net/contracts.h)
inline constexpr const char *kVendorPrefixes[] = {kSpentPrefix, kRepPrefix};
inline constexpr const char *kVendorsFile = "merchants.json";
inline constexpr const char *kVendorsKey = "merchants";

// A "per" row's name holds this once; each id of its list takes its place.
inline constexpr const char *kPerId = "{id}";

// The header: what the store writes itself, never a save.json row.
inline constexpr const char *kVersion = "version";
inline constexpr const char *kName = "name";
inline constexpr const char *kCreated = "created";
inline constexpr const char *kLastSeen = "last_seen";
inline constexpr const char *kEscrow = "escrow";
inline constexpr const char *kRev = "rev";             // #1886
inline constexpr const char *kLastRaid = "last_raid"; // #1886
inline constexpr const char *kContracts = "contracts"; // #1998
inline constexpr const char *kHeader[] = {kVersion, kName, kCreated, kLastSeen, kEscrow, kRev, kLastRaid, kContracts};

} // namespace net::save_rows
