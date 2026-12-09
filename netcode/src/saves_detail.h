// FileSaveStore's own helpers, shared by its source files: saves.cpp is past its size limit, so the settle is in
// saves_settle.cpp (#1864) and the skill rows in saves_skills.cpp (#1575). Not part of the net library's interface.
#pragma once

#include "net/saves.h"

#include <cstdint>
#include <nlohmann/json.hpp>
#include <string>
#include <string_view>
#include <vector>

namespace net::save_detail {

enum class Loaded : uint8_t { kOk,
	kMissing,
	kBad };

// `name`'s save, read and checked; a save that fails its check is moved aside, never overwritten (kBad).
Loaded load(const FileSaveStore &store, const std::string &name, int64_t now_s, nlohmann::json &save);
// Writes `save` to its file through a temporary one, so a crash leaves the old save or the new one; its rev goes up by
// one first (#1886); #1994: every item in it without an account uid gets one first (saves_uids.cpp).
bool write(const FileSaveStore &store, nlohmann::json &save, std::string &err);
// The file write itself, the save as it is (saves.cpp).
bool write_file(const FileSaveStore &store, nlohmann::json &save, std::string &err);
// #1995: whether an item object's keys past id and fir are only count, uid and dur, each valid (uid_ok, durability_ok).
bool item_extras_ok(const nlohmann::json &v);
// #1994: whether `v` is an item's uid in a save: an integer 1 to combat::kRaidUid - 1.
bool uid_ok(const nlohmann::json &v);
// #1994: gives every item of `save`'s item lists, its kit and its escrow's kit an account uid when it has none or one
// a raid minted (saves_uids.cpp).
void stamp_uids(const FileSaveStore &store, const SaveRules &rules, nlohmann::json &save);
// The same, with the journal's row first when the store has a journal (saves_journal.cpp, #1888): `row`'s name and
// rev are filled from the save.
bool write(const FileSaveStore &store, nlohmann::json &save, std::string &err, JournalRow row);
// The row of a kit moving whole: each of `kit`'s items (worn in slot order, then the bag) with `d` and `tag`.
JournalRow kit_row(std::string op, uint32_t raid_id, const SaveField &f, const nlohmann::json &kit, int32_t d,
		const std::string &tag);
// A listed item ({id, fir, count}, kit_items) as a row's item.
JournalItem journal_item(const nlohmann::json &item, int32_t d, const std::string &tag);
// A kit's items, worn in slot order then the bag, each {id, fir, count}.
nlohmann::json kit_items(const SaveField &f, const nlohmann::json &kit);
// The saves' names in `dir`, sorted: each <name>.json whose name is canonical.
std::vector<std::string> save_names(const std::string &dir);
// The save's rev: 0 when it has none (saves_settle.cpp).
uint64_t save_rev(const nlohmann::json &save);
// The save as open() sends it: with "mode": "developer" on a developer lobby (saves.h).
// The save as the lobby sends it (src/saves_contracts.cpp): "mode" on a developer lobby, the contracts today's (#1998).
std::string sent_text(const FileSaveStore &store, nlohmann::json save);
inline constexpr const char *kModeKey = "mode";
inline constexpr const char *kDeveloper = "developer";
inline constexpr const char *kAuthHashKey = "auth_hash";
const SaveField &kit_field(const SaveRules &rules);
nlohmann::json empty_kit(const SaveField &f);
// A kit; a worn slot it lacks is filled with null in place.
bool check_kit(const SaveField &f, nlohmann::json &v, std::string &err);
// The worn weapon follows the save's class; `fill` gives an empty weapon slot the class's starter weapon (#1003).
void fit_class(const SaveRules &rules, nlohmann::json &save, bool fill);
// skills_v2 step 5 (docs/research/skill-loadout.md 6.6; saves_skills.cpp), run by load before the check: drops from
// skills an id the field does not know or a non-string, empties a bar entry that is unknown, repeated or past
// kActiveSlots and fits the bar to its slots; a save whose skills_epoch (missing or not an integer: 0) is below
// rules.json's has skills and bar cleared and the epoch stamped. skill_points is recomputed when it changed skills or
// the epoch and the trees are loaded (a parked class's points are the class it plays unless `developer`, #2047). Gold, stash, kit, xp and level stay. Always true, so load chains it.
bool fit_skills(const SaveRules &rules, nlohmann::json &save, bool developer);
// Adds `kept` (0 or more) to the save's xp, sets level from it and skill_points to the points free (saves_skills.cpp);
// `developer`: the store's (a parked class's points are the class it plays, #2047).
SettledXp add_xp(const SaveRules &rules, nlohmann::json &save, int64_t kept, bool developer);
// Why choice field `f` refuses `value` from `name`'s profile message: "value" when it is not one of its values,
// "parked" (and one log line) for a parked class outside a developer lobby (#2047); "" when it takes it.
std::string choice_refusal(const FileSaveStore &store, const SaveField &f, std::string_view name, std::string_view value);
// The value choice field `f` takes from a profile's `value`: `value`, except that outside a developer lobby a save
// holding a parked class keeps it when `value` is the class it plays (#2047: the client reports the first class).
std::string kept_choice(const FileSaveStore &store, const SaveField &f, const nlohmann::json &save, std::string_view value);
// save.json's "fields" with each "per" row (save_rows.h) made one row a listed id, in place (saves_rules.cpp): a per
// row is a row whose name holds save_rows::kPerId once and whose "per" is {file, key}, a poses/ file's list of ids or
// of {id}; each copy has the id in its name and no "per". err starts "save.json: ".
bool expand_per_rows(const nlohmann::json &fields, const std::string &poses_dir, nlohmann::json &out, std::string &err);

} // namespace net::save_detail
