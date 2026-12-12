#include "net/raid_log_file.h"

#include "net/raid_counts.h"

#include "combat/raid.h"
#include "combat/stacks.h"

#include <filesystem>
#include <fstream>
#include <system_error>
#ifndef _WIN32
#include <fcntl.h>
#include <unistd.h>
#endif

namespace net {

using nlohmann::json;
namespace fs = std::filesystem;

std::string raid_log_path(const std::string &dir, uint32_t raid_id) {
	return (fs::path(dir) / (std::to_string(raid_id) + ".jsonl")).string();
}

RaidLogFile::~RaidLogFile() {
	if (file_ != nullptr) {
		std::fclose(file_);
	}
}

bool RaidLogFile::open(const std::string &dir, uint32_t raid_id, std::string &err) {
	std::error_code ec;
	fs::create_directories(dir, ec);
	if (ec) {
		err = "cannot make " + dir + ": " + ec.message();
		return false;
	}
	path_ = raid_log_path(dir, raid_id);
	file_ = std::fopen(path_.c_str(), "ab");
	if (file_ == nullptr) {
		err = "cannot open " + path_;
		return false;
	}
#ifndef _WIN32
	// The new file's name on the disk too, so a crash cannot keep its lines and lose the file.
	const int dir_fd = ::open(dir.c_str(), O_RDONLY | O_DIRECTORY);
	if (dir_fd >= 0) {
		fsync(dir_fd);
		::close(dir_fd);
	}
#endif
	return true;
}

bool RaidLogFile::append(const json &line, std::string &err) {
	if (file_ == nullptr) {
		err = "the raid log is not open";
		return false;
	}
	const std::string text = line.dump() + "\n";
	bool written = std::fwrite(text.data(), 1, text.size(), file_) == text.size() && std::fflush(file_) == 0;
#ifndef _WIN32
	written = written && fsync(fileno(file_)) == 0;
#endif
	if (!written) {
		err = "cannot write " + path_;
	}
	return written;
}

json raid_log_header(const Roster &roster, const combat::World &world, int64_t unix_s) {
	json players = json::array();
	for (size_t i = 0; i < roster.players.size(); ++i) {
		const RosterPlayer &p = roster.players[i];
		players.push_back(json{{"actor", i}, {"name", p.name}, {"team", p.team}, {"bot", p.bot >= 0}});
	}
	const combat::RaidData &data = world.raid_data();
	return json{{"raid_log", 0}, {"raid_id", roster.raid_id}, {"level", roster.level_file},
			{"preset", data.level.preset}, {"timer_ticks", data.rules.timer_ticks}, {"seed", roster.seed},
			{"unix", unix_s}, {"players", players}};
}

json raid_result_json(const combat::World &world, const RaidFact &f) {
	const auto &items = world.raid_data().items.items;
	json home = json::array();
	for (int k = 0; k < combat::kHeldSlots; ++k) {
		const combat::ItemRef &r = f.result.home[k];
		if (r.def >= 0 && static_cast<size_t>(r.def) < items.size()) {
			json entry{{"slot", k}, {"item", items[static_cast<size_t>(r.def)].id},
					{"found_in_raid", (r.flags & combat::ITEM_FOUND_IN_RAID) != 0}, {"owner", r.owner}, {"uid", r.uid}};
			if (combat::item_count(r) > 1) {
				entry["count"] = combat::item_count(r);
			}
			if (r.rarity >= 1 && r.rarity <= 5) {
				entry["rarity"] = r.rarity;
			}
			if (r.max_lives >= 3 && r.max_lives <= 4) {
				entry["lives_remaining"] = std::min<uint8_t>(r.lives_remaining, 4);
				entry["max_lives"] = r.max_lives;
			}
			if (r.mythic_passive_id > 0) {
				entry["mythic_passive_id"] = r.mythic_passive_id;
			}
			if (r.perks[0] != 0 || r.perks[1] != 0 || r.perks[2] != 0) {
				entry["perks"] = json::array({r.perks[0], r.perks[1], r.perks[2]});
			}
			if ((r.meta_flags & combat::ITEM_META_EXTRACTED) != 0) {
				entry["extracted"] = true;
			}
			home.push_back(std::move(entry));
		}
	}
	const combat::XpResult &x = f.xp; // #1864: CombatWorld.raid_result's xp keys (gdextension/src/raid_result.cpp)
	const json xp{{"kills", x.kills}, {"players", x.players}, {"loot", x.loot}, {"earned", x.earned},
			{"extract", x.extract}, {"bonus", x.bonus}, {"kept", x.kept}};
	json out{{"actor", f.player}, {"name", f.name}, {"outcome", combat::raid_outcome_name(f.result.outcome)},
			{"tick", f.result.tick}, {"home", home}, {"counts", json::parse(counts_json(f.counts))}, {"xp", xp}};
	if (f.scrap_gold) {
		out["scrap_gold"] = *f.scrap_gold;
	}
	if (f.run_through != combat::RUN_THROUGH_NONE) {
		out["run_through"] = combat::run_through_name(f.run_through); // #1796: why the home came unmarked
	}
	return out;
}

json raid_result_line(const json &result) {
	json line{{"t", result.value("tick", json())}, {"ev", "result"}};
	for (auto it = result.begin(); it != result.end(); ++it) {
		if (it.key() != "tick") {
			line[it.key()] = it.value();
		}
	}
	return line;
}

json printed_result(const json &line) {
	json result{{"tick", line.value("t", json())}};
	for (auto it = line.begin(); it != line.end(); ++it) {
		if (it.key() != "t" && it.key() != "ev") {
			result[it.key()] = it.value();
		}
	}
	return result;
}

json raid_end_line(const RaidFact &f) {
	return json{{"t", f.ticks}, {"ev", "end"}, {"recording", f.recording}};
}

json raid_note_line(const RaidNote &n) {
	const char *ev = "ping";
	switch (n.kind) {
		case RaidNote::Kind::kPing: ev = "ping"; break;
		case RaidNote::Kind::kWatchStart: ev = "watch_start"; break;
		case RaidNote::Kind::kWatchEnd: ev = "watch_end"; break;
		case RaidNote::Kind::kDrop: ev = "drop"; break;
		case RaidNote::Kind::kRejoin: ev = "rejoin"; break;
	}
	json out{{"t", n.tick}, {"ev", ev}, {"actor", n.player}, {"name", n.name}, {"team", n.team}};
	if (n.kind == RaidNote::Kind::kPing) {
		out["x_dm"] = n.x_dm;
		out["z_dm"] = n.z_dm;
	}
	return out;
}

bool report_fact(RaidLogFile &log, const combat::World &world, const RaidFact &f,
		const std::function<void(const json &)> &print, std::string &err) {
	if (f.kind == RaidFact::Kind::kResult) {
		const json result = raid_result_json(world, f);
		const bool logged = log.append(raid_result_line(result), err);
		print(json{{"result", result}});
		return logged;
	}
	const bool logged = log.append(raid_end_line(f), err);
	print(json{{"end", json{{"ticks", f.ticks}, {"recording", f.recording}}}});
	return logged;
}

bool read_raid_results(const std::string &path, std::vector<json> &out) {
	std::ifstream in(path, std::ios::binary);
	if (!in) {
		return false;
	}
	for (std::string text; std::getline(in, text);) {
		const json line = json::parse(text, nullptr, false);
		const auto ev = line.is_object() ? line.find("ev") : line.end();
		if (ev != line.end() && *ev == "result") {
			out.push_back(printed_result(line));
		}
	}
	return true;
}

} // namespace net
