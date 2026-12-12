// The saves (#684, docs/architecture-online.md section 11): one JSON file a name, saves/<name>.json, written by the
// lobby process only, through a temporary file and a rename.
//
// The fields are data. poses/save.json lists them, each {name, kind, default | default_from}; FileSaveStore checks,
// fills and writes whatever the list names, through one function a kind, and names no field of its own but the
// header (version, name, created, last_seen) and escrow. A field the list gains appears in every save with its
// default at the next load; a field the list does not name is kept and written back untouched. The kinds:
//   int       an integer
//   id_list   ids, each checked against ids_from ({file | files, key}: a poses/ file's list of ids or of {id})
//   item_list items {id, fir, count?} or null, at most capacity_from; count absent is one, else 2..items.json stack
//   kit       {worn: {slot: item | null}, bag: [item | null] (at most capacity_from), belt: [counts]}; the worn
//             slots are slots_from's names and each worn item's own "slot" must be its slot's. The save's one kit
//             field is what goes into a raid: escrow holds it while a raid does.
//   choice    one of `values` (a list of names): #874's body, "female" or "male". The player changes it with the
//             lobby's profile message (set_choice); the raid's roster reads it (choice). A choice with classes_from
//             ({file, key}: poses/expedition/classes.json's classes, #1003) takes the classes' ids as its values and
//             the first as its default: the save's class. A new save's kit is then its class's starting_kit, and the
//             kit's worn weapon follows the class (fit_class below).
//   name_list player names (#1269): each a canonical login name (canonical_name), once, sorted, at most kMaxFriends.
//             The three the lobby's friends system keeps are rows named friends, requests_in and requests_out
//             (friends, set_friends): with the skill rows below, the only field names besides the header's that the
//             store knows.
// The header also holds rev and last_raid (#1886, src/saves_settle.cpp): rev, an integer, is one more on every write
// (a save without it reads as 0), so the client can tell an old save from a new one; last_raid is the last raid's
// result (settle), which the lobby sends after the next welcome when it was not shown (take_result).
// The skill rows (#1575, src/saves_skills.cpp): class (the classes_from choice), xp, skills, skill_bar and
// skill_points are the skill messages' (learn, set_skill_bar, skills) and the raid's locks, bar and learned set
// (raid_skills; the learned set is skills_v2 step 7's passives); a raid's settle adds to xp and sets level from it
// (#1864). skills_epoch (skills_v2 step 5, docs/research/skill-loadout.md 6.6): every load first drops an id of
// skills or skill_bar no tree knows (never a reason to move the save aside) and clears skills and skill_bar of a save
// below skills/rules.json's skills_epoch (or without the row), stamping the epoch and refunding the points; a new save
// starts at the epoch. open() writes the result back.
// A default_from {file, key} reads the default from a poses/ file (items.json's starting_gold); for a kit it is a
// list of item ids, each worn in its slot when free, else in the bag.
//
// The class's weapon (#1003): an items.json weapon with a "class" is wielded by that class only. When a save is
// opened, its class set or its kit escrowed, a worn weapon of another class leaves the weapon slot: another class's
// starter (in its starting_kit, free and issued again any time) is handed back, any other goes to the stash's first
// free slot, else the bag's (no loss; with neither free it stays worn). Setting the class and escrowing then put the
// class's starter weapon in an empty weapon slot, as the Charter does offline (Stash.free_kit).
//
// A file that does not parse or fails a check is moved aside to <name>.bad-<time> and never overwritten; the name
// starts again from the starting save.
//
// A developer lobby (#1363, combat_server lobby --mode developer; Pablo 2026-11-16: "Dev mode should not work on
// servers unless explicitly setup with mode=developer"): open()'s text carries "mode": "developer", which the game's
// DevMode.allowed reads from the welcome (game/dev_mode.gd SERVER_KEY), and a new save named "dev-mode" (DevMode.NAME)
// starts with the DevGrant. The mode is never written to the file (one a hand put it in loses it at the next open), so
// a save dir served later by a normal lobby gives nothing; a normal lobby grants nothing by name.
#pragma once

#include "net/account.h"
#include "net/journal.h"
#include "net/lobby.h"
#include "net/skills.h"

#include <array>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <vector>

namespace net {

struct SaveField {
	enum class Kind : uint8_t { kInt,
		kIdList,
		kItemList,
		kKit,
		kChoice,
		kNameList };
	std::string name;
	Kind kind = Kind::kInt;
	std::string default_json;           // the default, as JSON text
	std::set<std::string> ids;          // id_list, item_list, kit: the ids allowed; choice: its values
	std::map<std::string, std::string> slot_of; // item_list, kit: an id's "slot", when its entry has one
	std::map<std::string, int32_t> stack_of; // item_list, kit: per-item stack limit; absent means one
	std::map<std::string, std::string> class_of; // item_list, kit: a weapon's "class", when its entry has one
	std::map<std::string, std::vector<std::string>> kits; // choice with classes_from: a class's starting_kit
	std::map<std::string, std::string> kinds;              // choice with classes_from: a class's actor kind
	uint32_t capacity = 0;              // item_list: items; kit: bag slots
	std::vector<std::string> worn;      // kit: the worn slots' names, in order
};

struct SaveRules {
	uint32_t version = 0;
	std::vector<SaveField> fields;
	size_t kit = 0; // the index of the one kit field
	std::optional<size_t> classes; // the choice field with classes_from, if any (#1003)
	std::optional<size_t> stash;   // the first item_list field: where a cross-class weapon goes
	SkillRules skills;             // #1575: the class trees (load_save_rules reads them; parse_save_rules does not)
	AccountRules account;          // #1889: the account's words (load_save_rules reads them; parse_save_rules does not)
};

// `save_json`: poses/save.json's text; every *_from file is read from `poses_dir`. Unknown keys are refused.
// load_save_rules reads poses/save.json, the skill trees (load_skill_rules) and the account's words
// (load_account_rules) from `poses_dir` (src/saves_rules.cpp).
bool parse_save_rules(std::string_view save_json, const std::string &poses_dir, SaveRules &out, std::string &err);
bool load_save_rules(const std::string &poses_dir, SaveRules &out, std::string &err);
// #2081: every row the server's code reaches by name (net/save_rows.h kRows) is in `rules` with its kind, and
// every vendor of `poses_dir`'s merchants.json has its kVendorPrefixes rows, ints; false (err names the first missing)
// otherwise. load_save_rules runs it.
bool check_named_rows(const SaveRules &rules, const std::string &poses_dir, std::string &err);

// What a new "dev-mode" save starts with on a developer lobby (#1363), as the game's DevMode.grant offline: `ints` an
// int field's value by its name (gold: dev_mode.json's gold; level: progression.json's max_level; xp: the cap's, the
// level_xp row of max_level; skill_points: max_level x points_per_level, none spent), and `stash` every class's
// full_kit (expedition/classes.json, class order) into the stash: the class comes after the welcome (the profile
// message), so the save cannot know it when it starts. Marrow is the offline purse: the save has no field for it.
struct DevGrant {
	std::map<std::string, int64_t> ints;
	std::vector<std::string> stash;
};

// Reads the grant from `poses_dir` and checks it against `rules`: each int a kInt field, the stash's items its ids and
// capacity. False (err) when a file or a key is missing, or a check fails.
bool load_dev_grant(const std::string &poses_dir, const SaveRules &rules, DevGrant &out, std::string &err);

struct SavedItem {
	std::string id;
	bool fir = false; // found in raid
	int32_t count = 1;
	uint32_t uid = 0; // #1994: its instance id (0: none yet; at or above combat::kRaidUid: minted in a raid)
	uint8_t rarity = 0;
	uint8_t lives_remaining = 0;
	uint8_t max_lives = 0;
	uint8_t mythic_passive_id = 0;
	std::array<uint8_t, 3> perks = {};
	bool has_extracted = false;
	bool extracted = false;
};

// What a raid's XP did to a save (FileSaveStore::settle, #1864): the level before it, the level after it and the
// save's XP after it.
struct SettledXp {
	int64_t level_before = 1;
	int64_t level = 1;
	int64_t total = 0;
};

// A kit as the raid's roster wants it: worn by slot index, the bag in slot order.
struct SavedKit {
	std::vector<std::optional<SavedItem>> worn;
	std::vector<std::optional<SavedItem>> bag;
	std::vector<int64_t> belt;
	int32_t ward_tier = 0; // SPEC-0031: 0 only for a roster without an account.
};

// What came home with a player: slot as combat_server prints it (0 to worn - 1 worn, then the bag).
struct HomeItem {
	uint32_t slot = 0;
	SavedItem item;
};

// A player's result as combat_server prints it under "result" (or a raid log's result line, printed_result: net/
// raid_log_file.h), as settle takes it (#1886): read_result_line reads name, outcome, tick, home (an entry without
// an unsigned slot and an item is skipped; a count outside 1 to kMaxStack reads 0, which settle refuses) and xp.kept
// (an integer 0 to kMaxRaidXp, else 0: #1864). Require a string name and, when present, nonnegative int32 scrap_gold.
constexpr int64_t kMaxRaidXp = 100000;
struct ResultLine {
	std::string name;
	std::string outcome;
	uint64_t tick = 0;
	std::vector<HomeItem> home;
	int64_t xp_kept = 0;
	std::string run_through; // #1796: "time" or "xp" when the extraction was a Run Through; "" none
	nlohmann::json counts;   // #1998: the line's "counts" (net/raid_counts.h), for the contracts; null when absent
	std::optional<int32_t> scrap_gold = std::nullopt; // Absent on legacy death records.
};
bool read_result_line(std::string_view json_text, ResultLine &out);

// What the start's repair did with one save found in escrow (FileSaveStore::repair).
struct Repaired {
	std::string name;
	uint32_t raid_id = 0;
	bool settled = false; // from the raid log; else the kit was given back
	std::string note;     // why a log's result could not be settled; "" otherwise
};

class FileSaveStore final : public SaveStore {
public:
	// `unix_now`: seconds since 1970, for created, last_seen and a moved-aside file's name.
	FileSaveStore(std::string dir, SaveRules rules, std::function<int64_t()> unix_now);

	// Makes this a developer lobby's store (#1363; the header's notes): from now on open() says "mode": "developer"
	// and a new "dev-mode" save starts with `grant`.
	void set_developer(DevGrant grant) { developer_ = std::move(grant); }
	bool developer() const { return developer_.has_value(); }

	// Verifies (or stages on first login) the per-account bearer token hash in saves/<name>.json.
	bool verify_token(std::string_view name, std::string_view token) override;

	// Loads `name`'s save (or starts it), sets last_seen, writes it; the save's JSON text (with "mode" on a developer
	// lobby), or "" when it cannot be written.
	std::string open(std::string_view name) override;

	// The kit moves to escrow with the raid's id and the save is written; `kit` is what moved. False (err) when the
	// save is already in escrow or cannot be written.
	bool escrow(const std::string &name, uint32_t raid_id, SavedKit &kit, std::string &err);
	// A raid's result for r.name (src/saves_settle.cpp, docs/architecture-progression.md section 1.4), one write:
	// extracted keeps worn items worn and puts bag items, in bag order, in the stash's first free slots while it has
	// room, the rest packed into the bag from its first slot, marks kept (offline's Stash.take_home); anything else
	// leaves the kit empty. Escrow is cleared. Every outcome adds r.xp_kept (the sim's xp.kept: it has applied the
	// death rule) to the save's xp, sets level from it (skill_level) and skill_points to the points free; `xp` says
	// what that did (#1864). last_raid (#1886) is set: {raid_id, outcome, tick, xp: {gained, level_before, level,
	// total}, items: [{id, fir, count, where}] (where: "worn:<slot>", "stash:<i>" or "bag:<i>"), lost: [{id, fir,
	// count}] (the escrowed kit, when the outcome is not extracted), shown: false}. False when the save holds no
	// escrow for `raid_id`: a result applies once.
	bool settle(uint32_t raid_id, const ResultLine &r, SettledXp &xp, std::string &err);
	// The escrowed kit comes back as the kit. False when the save holds no escrow (for `raid_id`, unless 0).
	bool give_back(const std::string &name, uint32_t raid_id, std::string &err);
	// The lobby's start (src/saves_settle.cpp, #1886): every save found in escrow for a raid R is settled from R's raid
	// log, <raid_log_dir>/R.jsonl, when it holds a result for that name; otherwise (no log, no line, or a line settle
	// refuses) the kit comes back. What it did, a save at a time.
	std::vector<Repaired> repair(const std::string &raid_log_dir);
	// The raid_result text of a last_raid not shown yet, marked shown and written; "" when there is none (#1886).
	std::string take_result(std::string_view name) override;
	// The save's text as open() gives it, and its rev; false without a readable save (#1886: the save message).
	bool save_text(std::string_view name, uint64_t &rev, std::string &text) override;

	// The journal (#1888, net/journal.h; src/saves_journal.cpp): from now on a login (op open), a raid's start
	// (escrow: the kit's items out, tag escrow), its end (settle) and a kit given back (give_back: the items in, tag
	// escrow) each append their row, with the rev the save will have, before the save is written; a row that cannot
	// be appended refuses the write, and a write that fails after its row appends a void row. The settle's items: the
	// escrowed kit back in (tag escrow), then each escrowed item that did not come home out (raid_lost) and each item
	// home that was not escrowed in (raid_home), matched by id, fir and count, and xp the kept XP; so a name's item
	// deltas sum to the change in its kit and stash. The combat_server lobby always sets one; without one, no rows.
	void set_journal(Journal journal) { journal_ = std::make_unique<Journal>(std::move(journal)); }
	Journal *journal() const { return journal_.get(); }
	// The row {name, op} (SaveStore::note: the lobby's ready), when there is a journal.
	void note(std::string_view name, std::string_view op) override;
	// The start's check, before repair (docs/architecture-progression.md section 1.5): each save whose name's last
	// row in the newest journal file has a rev above the save's gets {"op": "void", "rev"}: that change never reached
	// the disk. Their names; none without a journal.
	std::vector<std::string> void_unsaved();

	// The player market (#1798, net/market.h; src/saves_account.cpp): its state is kept at `path` (state/market.json
	// beside saves/), read now (a missing file is an empty market); from then on the market's account ops use it. A
	// committed market request appends its journal row, then writes the market with the changed save as `pending`
	// ({name, rev, save}), then the save: a crash leaves either nothing done, or a pending save that recover_market
	// writes at the next start, before void_unsaved. False (err) when the file does not read as a market.
	bool set_market(std::string path, std::string &err);
	// Writes each pending save whose file is older than its rev; their names.
	std::vector<std::string> recover_market();
	const MarketState *market() const { return market_.get(); }
	// The market's view for `name` (SaveStore::market_view, #1799): what is due expires first; the same refusals as a
	// market request (the level, a developer), "This server has no market." without set_market.
	std::string market_view(std::string_view name, std::string &out) override;

	// A choice field's value (#874's body): "" (err) when `field` is not a choice or the save cannot be read; a save
	// that lacks it gives the default.
	std::string choice(const std::string &name, std::string_view field, std::string &err) const;
	// Sets a choice field and writes the save: "" when done, else the refusal ("field" when it is not a choice,
	// "value" when `value` is not one of its values, "save" when the save cannot be written).
	std::string set_choice(std::string_view name, std::string_view field, std::string_view value) override;

	// The friends lists (#1269): the save's friends, requests_in and requests_out rows. Both false when `name` has
	// no readable save (a name is never created here: only a login starts a save) or the rules lack the three
	// rows; set_friends also when a list is not a name_list's value or the save cannot be written.
	bool friends(std::string_view name, FriendLists &out) override;
	bool set_friends(std::string_view name, const FriendLists &lists) override;
	// The skill trees (#1575, net/skills.h; src/saves_skills.cpp): learn or unlearn a node of the save's class, set
	// its bar (node ids of learned actives), each checked against rules().skills and written with skill_points as the points free; ""
	// when done, else the refusal in words ("save" when the save cannot be read or written). An unlearn empties the
	// bar's entries it unbinds.
	std::string learn(std::string_view name, std::string_view node, bool learn) override;
	std::string set_skill_bar(std::string_view name, const std::vector<std::string> &bar) override;
	// An account request (#1889, net/account.h; src/saves_account.cpp): refused "stale" when `rev` is not the save's,
	// "In a raid." while the save is in escrow; otherwise account::apply, and when it changed the save the journal's
	// row (op, rid and its items) and the write. "" when done (a request that changes nothing writes nothing), else
	// the refusal in words ("save" when the save cannot be read or written).
	std::string account(std::string_view name, uint64_t rev, uint32_t rid, const AccountOp &op) override;
	// {class, skills, skill_bar, skill_points} as JSON text, the points free computed now; "" without a readable save.
	std::string skills(std::string_view name) override;
	// A raid's `locks` and `skill_bar` (moves) for `name`'s save (net/skills.h), and its `passives` (skills_v2 step 7:
	// every learned node id of the save's class, in the tree's node order); false without a readable save.
	bool raid_skills(const std::string &name, std::vector<std::string> &locks, std::vector<std::string> &bar,
			std::vector<std::string> &passives);

	// Reads `name`'s save, hands its JSON text to `change` and, when `change` returns "" and changed the text, checks
	// and writes it: `change`'s refusal, or "save" when the save cannot be read, fails the check or cannot be written.
	std::string edit(std::string_view name, const std::function<std::string(std::string &)> &change);

	// The actor kind `name`'s class plays (#1003: classes.json's kind; "player" without a classes field).
	std::string actor_kind(const std::string &name) const;

	const SaveRules &rules() const { return rules_; }
	int64_t now_s() const { return unix_now_(); } // #1998: the contracts' day
	std::string path_of(const std::string &name) const { return dir_ + "/" + name + ".json"; }

private:
	std::string dir_;
	SaveRules rules_;
	std::function<int64_t()> unix_now_;
	std::optional<DevGrant> developer_;
	std::unique_ptr<Journal> journal_;
	std::string market_path_;
	std::unique_ptr<MarketState> market_;
	std::map<std::string, std::string> pending_auth_hash_;
	bool write_market(const nlohmann::json *pending, std::string &err) const;
	// #1994 (src/saves_uids.cpp): the last account uid handed out, found by a scan of the saves and the market the
	// first time one is needed; the lobby is the only writer, so no other file keeps it.
	// #1995 (saves_settle.cpp): the durability item `uid` went into raid `raid_id` with, from `save`'s escrow or
	// another save's escrow or lost kit in that raid; null (new) when none has it.
	nlohmann::json raid_durability(uint32_t raid_id, uint32_t uid, const nlohmann::json &save) const;
	// #1999 (saves_settle.cpp): a death's safe slot item home, off the lost list.
	bool keep_safe(const ResultLine &r, nlohmann::json &save, nlohmann::json &items, nlohmann::json &lost,
			std::string &err) const;
	mutable uint32_t last_uid_ = 0;
	mutable bool uids_scanned_ = false;

public:
	// #1995: a broken worn item refuses the ready (SaveStore::ready_refusal).
	std::string ready_refusal(std::string_view name) override;
	bool verified_raider(std::string_view name) override;
	// #2000: the gold value of `name`'s kit, worn and in the bag, each item its items.json value times its count.
	int64_t kit_value(std::string_view name) override;
	// #1994: a fresh account uid, 1 to combat::kRaidUid - 1, never handed out before in this saves directory.
	uint32_t next_uid() const;
};

// "2026-11-12T23:10:00Z" for `unix_s`.
std::string utc_text(int64_t unix_s);

} // namespace net
