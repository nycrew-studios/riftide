// The journal (#1888; docs/architecture-progression.md, Part 3 and section 1.5): one JSON line for every committed
// change to a save, with its cause, appended and on the disk before the save is written. One file a UTC date,
// journal/<YYYY-MM-DD>.jsonl beside saves/, whose first line is {"journal": 0} (the format's version). A row:
//   {"t": unix ms, "name", "rev", "op", "rid", "raid", "gold": [{"d", "tag"}], "items": [{"id", "n", "fir", "d", "tag"}],
//    "xp"}
// in that order, a key with nothing to say left out. An item's d is +1 (in) or -1 (out); gold's d is a signed amount
// and its tag starts "source:" or "sink:", which is all a "gold in against gold out" report needs.
//
// A kill mid-append leaves a torn last line. The first append to a file in a process cuts it off: that row's change
// never reached the save, which is written only after append returns. Readers skip a line that does not parse.
//
// At the lobby's start, before the repair, each save is checked against the newest file (unsaved_rev): a name whose
// last row there has a rev above its save's is a change the lobby journaled and died before writing; the start
// appends {"t", "name", "op": "void", "rev"} for it.
#pragma once

#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace net {

struct JournalGold {
	int64_t d = 0;   // signed, never 0
	std::string tag; // "source:<name>" or "sink:<name>"
};

struct JournalItem {
	std::string id;
	int32_t n = 1;    // the stack's count
	bool fir = false; // found in raid
	int32_t d = 0;    // +1 in, -1 out
	std::string tag;  // why: escrow, raid_home, raid_lost, ...
};

struct JournalRow {
	std::string name;
	std::optional<int64_t> rev;   // the save's rev after this change
	std::string op;               // open, escrow, settle, give_back, ready, void, ...
	std::optional<uint32_t> rid;  // the account request's id
	std::optional<uint32_t> raid; // the raid's id
	std::vector<JournalGold> gold;
	std::vector<JournalItem> items;
	std::optional<int64_t> xp;
};

// A row with only a name, an op and maybe a rev: a login, a ready, a void.
JournalRow bare_row(std::string name, std::string op, std::optional<int64_t> rev = std::nullopt);

// The row as its one line, without the newline: `t` is the row's time in unix ms.
std::string journal_line(const JournalRow &row, int64_t t);

class Journal {
public:
	// `dir`: the journal's directory, made on the first append; `unix_ms`: milliseconds since 1970, UTC.
	Journal(std::string dir, std::function<int64_t()> unix_ms);

	// Writes `row` stamped with the clock's time to today's file (the header first when the file is new), then
	// fflush and fsync. False (err) when the row fails its checks (a name and an op, an item's d +1 or -1 and n at
	// least 1, gold's d not 0 and its tag source: or sink:) or the file cannot be written.
	bool append(const JournalRow &row, std::string &err);

	const std::string &dir() const { return dir_; }
	// <dir>/<YYYY-MM-DD>.jsonl for `unix_ms`.
	std::string path_of(int64_t unix_ms) const;

private:
	std::string dir_;
	std::function<int64_t()> unix_ms_;
	std::string checked_; // the file whose torn tail this process already cut off
};

// The start's check: when `name`'s last row in the newest file of `dir` has a rev above `save_rev` and is not itself
// a void row, that rev (a change that never reached the save); else nullopt. No journal is no row.
std::optional<int64_t> unsaved_rev(const std::string &dir, std::string_view name, int64_t save_rev);

} // namespace net
