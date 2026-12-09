// The lobby's raid starter (#684, docs/architecture-online.md sections 6 and 8): one `combat_server raid` process a
// raid, Linux only (the server's platform).
//
// start(): the players' kits move to escrow (FileSaveStore::escrow) before anything runs, then the roster is written
// to <roster_dir>/<raid_id>.json: a seed from the clock and the raid's id, the level (#1479: the request's preset's
// from poses/net.json's levels, a preset the table does not name refused; no preset, poses/net.json's level) and its
// floor (the preset, so the hello names it; for net.json's level the levels key naming that file), each player's
// name, team, ticket, loadout (its kit, its save's body: #874, and
// the locks and skill bar its save's skills give: #1575, net/skills.h) and spot, and the process starts on the first
// port of raid_ports no raid of this starter holds, its standard output on a pipe. A raid's id is the Unix second it starts, or one past the last
// when that is later: unique across restarts, so escrow and recordings/<raid_id>.json name one raid. The spots: a
// level's squad spots once #690 adds them; until then the players stand on a 3 m ring round the player kind's spawn
// (the level's player_start, else actors.json's), squad by squad. A request's bot squads (#1019) follow the people's
// teams with no spot (the raid stands each squad in a room far from the start: start_raid_world): "[BOT] <name>"
// from poses/raid/bot_names.json, a class's kind drawn from the seed, the request's bot level and the bot kit ("bot",
// "kit": true), a ticket nobody is told; no escrow, and a bot's result line is logged and dropped: no save, no report.
//
// poll(): the process's lines become the lobby's reports: ready (with the tickets), each result (the save settled
// first: its xp.kept, an integer 0 to 100 000 else 0, added; the report's xp gains gained, level_before, level and
// total, #1864), end. When the process exits, every player without a result gets the escrowed kit back, and a raid that
// printed no end ends then.
//
// reissue() (#689): a fresh ticket for a player logging in again, written to the raid's standard input as one JSON
// line, {"ticket": n, "name": "x"}, once the raid has printed ready and until its end. The lobby ignores SIGPIPE, so a
// raid that has just exited makes the write fail, not the lobby.
#pragma once

#include "net/lobby.h"
#include "net/saves.h"

#include <cstdint>
#include <functional>
#include <map>
#include <random>
#include <set>
#include <string>
#include <vector>

namespace net {

// poses/net.json's "level", "levels" and "raid_ports" [first, last].
struct StarterConfig {
	std::string level; // a path from the repo root: a lobby's raid with no preset
	std::map<std::string, std::string> levels; // #1479: a raid preset -> the level file the server loads for it
	uint16_t first_port = 0;
	uint16_t last_port = 0;
};
bool load_starter_config(const std::string &net_json_path, StarterConfig &out, std::string &err);

struct StarterSetup {
	std::vector<std::string> command; // the program and its first arguments: {".../combat_server", "raid"}
	std::string poses_dir;            // passed on as --poses; the level is read from its parent
	std::string netsim;               // passed on as --netsim when not empty
	std::string transport;            // passed on as --transport ("enet" or "ws") when not empty
	std::string bind_host;            // passed on as --bind when not empty
	std::string roster_dir;           // where the rosters are written
	bool keep_rosters = false;        // tests may inspect rosters/<raid_id>.json after clean exit
	std::function<int64_t()> unix_now; // seconds
	std::function<void(const std::string &)> log; // one line a raid start, result and end
};

class ProcessRaidStarter final : public RaidStarter {
public:
	ProcessRaidStarter(FileSaveStore &saves, StarterConfig config, StarterSetup setup);
	~ProcessRaidStarter() override;
	ProcessRaidStarter(const ProcessRaidStarter &) = delete;
	ProcessRaidStarter &operator=(const ProcessRaidStarter &) = delete;

	void start(const RaidRequest &request) override;
	void poll(std::vector<RaidReport> &reports) override;
	bool reissue(uint32_t raid, const std::string &name, uint16_t &port, uint64_t &ticket) override;
	void shutdown();

	size_t running() const { return raids_.size(); }

private:
	struct Raid {
		uint32_t lobby_raid = 0;
		uint32_t raid_id = 0;
		int pid = -1;
		int fd = -1;    // the process's standard output
		int in_fd = -1; // its standard input (#689)
		bool ready = false;
		uint16_t port = 0;
		std::string pending; // a line not finished yet
		std::vector<RaidTicket> tickets;
		std::set<std::string> settled; // players with a result
		std::set<std::string> bots;    // the bot fill's names (#1019): their results go nowhere
		bool ended = false;
	};

	bool spawn(Raid &raid, const std::string &roster_path, std::string &err);
	void on_line(Raid &raid, const std::string &line, std::vector<RaidReport> &reports);
	void finish(Raid &raid, int status, std::vector<RaidReport> &reports);
	uint64_t new_ticket();
	void refuse(const RaidRequest &request, const std::vector<std::string> &escrowed, const std::string &why);

	FileSaveStore &saves_;
	StarterConfig config_;
	StarterSetup setup_;
	std::vector<Raid> raids_;
	std::vector<RaidReport> refused_; // reported at the next poll
	uint32_t last_raid_id_ = 0;
	std::mt19937_64 tickets_;
};

} // namespace net
