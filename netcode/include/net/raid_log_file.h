// The raid log (#1886, docs/architecture-progression.md sections 1.4, 1.5 and 2.4): what a raid process leaves for
// a lobby that restarts. `combat_server raid` appends to <dir>/<raid_id>.jsonl (raids/ beside recordings/), one JSON
// object a line:
//   the header   {"raid_log": 0, "raid_id", "level", "preset", "timer_ticks", "seed", "unix",
//                 "players": [{"actor", "name", "team", "bot"}]}   (#1876's keys, plus the names only the server has)
//   a result     {"t": tick, "ev": "result", "actor", "name", "outcome", "home", "xp"?}
//   the end      {"t": ticks, "ev": "end", "recording": path}
//   a note       {"t": tick, "ev": "ping" | "watch_start" | "watch_end" | "drop" | "rejoin", "actor", "name", "team",
//                 "x_dm"?, "z_dm"?}   (RaidHost::take_notes; the pilot's measures, docs/playtests/squad-return-pilot)
// A result line is the object the process prints under "result" with its "tick" as "t": written and flushed to the
// disk (fflush, fsync) before the line goes to the lobby, so a lobby that dies after the print settles it from here at
// its next start (FileSaveStore::repair). Event lines come later (#1892).
#pragma once

#include "net/raid_host.h"

#include <cstdint>
#include <cstdio>
#include <functional>
#include <nlohmann/json.hpp>
#include <string>
#include <vector>

namespace net {

// <dir>/<raid_id>.jsonl
std::string raid_log_path(const std::string &dir, uint32_t raid_id);

class RaidLogFile {
public:
	RaidLogFile() = default;
	~RaidLogFile();
	RaidLogFile(const RaidLogFile &) = delete;
	RaidLogFile &operator=(const RaidLogFile &) = delete;

	// Opens raid_log_path(dir, raid_id) to append to, the directory made first. False, with err, when it cannot.
	bool open(const std::string &dir, uint32_t raid_id, std::string &err);
	// One line, on the disk when it returns true. False, with err, before open() or when the disk refuses it.
	bool append(const nlohmann::json &line, std::string &err);
	const std::string &path() const { return path_; }

private:
	std::FILE *file_ = nullptr;
	std::string path_;
};

// The header for a started raid; `unix_s` the Unix second it started.
nlohmann::json raid_log_header(const Roster &roster, const combat::World &world, int64_t unix_s);
// What the process prints under "result" for a result fact: {"actor", "name", "outcome", "tick", "home", "counts",
// "xp"}, home as [{"slot", "item", "found_in_raid", "owner", "count"?}], counts as counts_json (#1902), xp as the
// sim's {"kills", "players", "loot", "earned", "extract", "bonus", "kept"} (#1864).
nlohmann::json raid_result_json(const combat::World &world, const RaidFact &f);
// A printed result as its log line, and back: "tick" is "t", and "ev" is "result".
nlohmann::json raid_result_line(const nlohmann::json &result);
nlohmann::json printed_result(const nlohmann::json &line);
nlohmann::json raid_end_line(const RaidFact &f);
// A note's log line (RaidNote): "x_dm" and "z_dm" on a ping only. The lobby never reads it; read_raid_results skips it.
nlohmann::json raid_note_line(const RaidNote &n);

// One fact of the host's: its log line appended (a result's on the disk first), then its line for the lobby,
// {"result": ...} or {"end": {"ticks", "recording"}}, handed to `print`. The line is printed even when the log
// refuses it; false, with err, then.
bool report_fact(RaidLogFile &log, const combat::World &world, const RaidFact &f,
		const std::function<void(const nlohmann::json &)> &print, std::string &err);

// The results a raid's log holds, as the process printed them (printed_result), in file order. A line that is not a
// result, or not JSON (one a crash cut short), is skipped. False when the file cannot be read.
bool read_raid_results(const std::string &path, std::vector<nlohmann::json> &out);

} // namespace net
