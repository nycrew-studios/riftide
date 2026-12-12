// combat_server (#681, #684, docs/architecture-online.md sections 6 and 8): the lobby, and one raid a process.
//
//   combat_server lobby --port 27015 --saves dir [--poses dir] [--join-code C] [--netsim profile] [--mode developer]
//   combat_server raid --roster file.json --port N [--poses dir] [--director file.json] [--netsim profile]
//
// The lobby (#684) runs net::Lobby on ENet at its port with the saves in `dir` (saves/<name>.json, poses/save.json's
// fields) and starts each raid as `combat_server raid` from this same file, its roster in rosters/<raid_id>.json. At
// its start every save still in escrow is settled from its raid's log when the log holds its result, and otherwise
// gets its kit back (#1886). It logs one line a login, raid start, result and end on
// standard output, and runs until it is killed. --mode developer (#1363; never the public lobby, docs/agents/hosting.md)
// makes it a developer lobby: its welcome's save says "mode": "developer", so the game's developer options work there
// (game/dev_mode.gd), and a new save named dev-mode starts with poses/dev_mode.json's grant (saves.h). Without it the
// lobby is a normal one: a client's own --mode=developer and the dev-mode name give nothing.
//
// Runs one RaidHost on ENet at port N (0: any free port) on the machine's steady clock, sleeping to the next tick
// between calls. It tells its owner (the lobby, #684) what happens as one JSON line a fact on standard output:
//   {"ready": port}                     listening; clients may join
//   {"result": {"actor", "name", "outcome", "tick", "home": [{"slot", "item", "found_in_raid", "owner", "count"?}],
//               "counts": {"kills"?: {kind: n}, "players"?, "seams"?},                       (counts: #1902)
//               "xp": {"kills", "players", "loot", "earned", "extract", "bonus", "kept"}}}   (xp: #1864)
//   {"end": {"ticks", "recording"}}     the raid is over; the recording is recordings/<raid_id>.json
// and exits 0 once every peer is let go after the end, 1 (the message on standard error) when something will not
// load or the recording cannot be written, 2 on a bad command line. On standard input it takes the lobby's fresh
// tickets (#689), one JSON line each: {"ticket": n, "name": "x"} for a player who logged in again (RaidHost::reissue);
// a line it cannot use is reported on standard error and skipped.
// Each result and the end go first to the raid log, raids/<raid_id>.jsonl (#1886, net/raid_log_file.h), after its
// header: a result is on the disk before the lobby reads it, so a lobby that restarts settles it from there.
//
// The roster file (the lobby writes it; a test or a person playing the area alone writes it by hand):
//   {"raid_id": 1, "seed": 7, "level": "game/tests/levels/raid_test.json",
//    "players": [{"name": "ana", "ticket": 101, "team": 1, "loadout": {...}, "at": [x, z, yaw_deg], "kind": "wizard"}]}
//   kind (#1003): the player's actor kind, its class's (poses/expedition/classes.json); without it "player".
//   "floor" (#1479, optional): the raid preset the level is (poses/net.json's levels), passed on in the hello.
//   A player may also be an in-sim bot (#1019): "bot": "easy" | "normal" | "hard", and "kit": true for its bot kit.
// The level is a path from the repo root (the poses directory's parent), as a replay script's; a player's loadout
// and "at" are a replay script's spawn entry's (poses/README.md), both optional; the loadout's "skill_bar" binds Q, E, R
// (P3a0). --director takes a replay script's "world" list as the director's world commands (the stand-in for #690).
// --netsim wraps the socket in a profile of poses/net.json (or "delay,jitter,loss[,dup]").
#include "net/enet_transport.h"
#include "net/ws_transport.h"
#include "net/net_sim.h"
#include "net/raid_host.h"
#include "net/raid_log_file.h"
#include "net/raid_starter.h"
#include "net/roster_players.h"
#include "net/saves.h"

#include "combat/raid.h"
#include "combat/replay.h"

#include <algorithm>
#include <chrono>
#include <csignal>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <memory>
#include <nlohmann/json.hpp>
#include <optional>
#include <poll.h>
#include <string>
#include <system_error>
#include <thread>
#include <unistd.h>
#include <vector>

using namespace net;

namespace {

using nlohmann::json;

constexpr const char *kRecordingDir = "recordings";
constexpr const char *kRaidLogDir = "raids"; // #1886: the raid log, raids/<raid_id>.jsonl (raid_log_file.h)
constexpr const char *kJournalDir = "journal"; // #1888: journal/<date>.jsonl beside saves/ (journal.h)
constexpr const char *kMarketFile = "state/market.json"; // #1798: the market's listings and mailboxes (market.h)
constexpr size_t kMaxPendingTicketBytes = 64 * 1024;

volatile sig_atomic_t g_stop_requested = 0;
volatile sig_atomic_t g_drain_requested = 0;

void handle_stop_signal(int) {
	g_stop_requested = 1;
}

void handle_drain_signal(int) {
	g_drain_requested = 1;
}

void install_signal_handlers() {
	struct sigaction sa{};
	sa.sa_handler = handle_stop_signal;
	sigemptyset(&sa.sa_mask);
	sa.sa_flags = 0;
	::sigaction(SIGINT, &sa, nullptr);
	::sigaction(SIGTERM, &sa, nullptr);

	struct sigaction drain_sa{};
	drain_sa.sa_handler = handle_drain_signal;
	sigemptyset(&drain_sa.sa_mask);
	drain_sa.sa_flags = 0;
	::sigaction(SIGUSR1, &drain_sa, nullptr);
}

struct Args {
	std::string roster;
	int64_t port = -1;
	std::string bind = "0.0.0.0";
	std::string poses = "poses";
	std::string director;
	std::string netsim;
	std::string transport = "enet"; // "enet" or "ws" (Epic 4B)
	bool los_culling = false;
};

int usage() {
	std::fprintf(stderr, "usage: combat_server lobby --port N --saves dir [--bind host] [--poses dir] [--join-code C] "
						 "[--netsim profile] [--transport enet|ws] [--queue-wait S] [--raid-ports first:last] [--mode developer] [--los-culling]\n"
						 "       combat_server raid --roster file.json --port N [--bind host] [--poses dir] [--director file.json] "
						 "[--netsim profile] [--transport enet|ws] [--los-culling]\n");
	return 2;
}

int64_t parse_port(const std::string &value) {
	const bool digits = !value.empty() && value.size() <= 5 && value.find_first_not_of("0123456789") == std::string::npos;
	return digits && std::stoll(value) <= 65535 ? std::stoll(value) : -1;
}

bool parse_args(int argc, char **argv, Args &out) {
	if (argc < 2 || std::strcmp(argv[1], "raid") != 0) {
		return false;
	}
	for (int i = 2; i < argc; ++i) {
		const std::string key = argv[i];
		if (key == "--los-culling") {
			out.los_culling = true;
			continue;
		}
		if (i + 1 >= argc) {
			return false;
		}
		const std::string value = argv[++i];
		if (key == "--roster") {
			out.roster = value;
		} else if (key == "--port") {
			out.port = parse_port(value);
		} else if (key == "--bind" && !value.empty()) {
			out.bind = value;
		} else if (key == "--poses") {
			out.poses = value;
		} else if (key == "--director") {
			out.director = value;
		} else if (key == "--netsim") {
			out.netsim = value;
		} else if (key == "--transport" && (value == "enet" || value == "ws")) {
			out.transport = value;
		} else {
			return false;
		}
	}
	return !out.roster.empty() && out.port >= 0;
}

bool read_roster(const Args &args, Roster &roster, std::string &err) {
	std::string text;
	if (!combat::read_text_file(args.roster, text, err)) {
		return false;
	}
	const json doc = json::parse(text, nullptr, false);
	const auto field = [&](const char *key) { return doc.is_object() ? doc.find(key) : doc.end(); };
	const auto raid_id = field("raid_id");
	const auto seed = field("seed");
	const auto level = field("level");
	const auto players = field("players");
	const auto floor = field("floor"); // #1479: optional
	const bool floor_ok = floor == doc.end() ||
			(floor->is_string() && floor->get<std::string>().size() <= net::kMaxPresetBytes &&
					net::valid_preset_id(floor->get<std::string>()));
	if (doc.is_discarded() || !doc.is_object() || doc.size() != (floor == doc.end() ? 4u : 5u) || !floor_ok ||
			raid_id == doc.end() ||
			!raid_id->is_number_unsigned() || raid_id->get<uint64_t>() > UINT32_MAX || seed == doc.end() ||
			!seed->is_number_unsigned() || seed->get<uint64_t>() > UINT32_MAX || level == doc.end() ||
			!level->is_string() || players == doc.end() || !players->is_array()) {
		err = args.roster + ": needs exactly \"raid_id\" and \"seed\" (unsigned 32-bit), \"level\" (a path from the "
							"repo root) and \"players\" (a list), and may name a \"floor\" (a preset id)";
		return false;
	}
	roster.raid_id = static_cast<uint32_t>(raid_id->get<uint64_t>());
	roster.seed = static_cast<uint32_t>(seed->get<uint64_t>());
	roster.level_file = level->get<std::string>();
	roster.floor = floor == doc.end() ? std::string() : floor->get<std::string>();
	if (!combat::read_pose_dir(args.poses, roster.texts, err) ||
			!combat::read_text_file(args.poses + "/../" + roster.level_file, roster.level, err)) {
		return false;
	}
	auto world = std::make_unique<combat::World>(); // for the names the loadouts give
	if (!load_raid_world(*world, roster.texts, roster.level, roster.seed, err) ||
			!read_roster_players(*players, *world, roster, err)) {
		return false;
	}
	if (!args.director.empty()) {
		combat::Script director;
		if (!combat::read_text_file(args.director, text, err) || !combat::parse_script(text, director, err)) {
			err = args.director + ": " + err;
			return false;
		}
		roster.director = director.world;
	}
	return true;
}

void print_line(const json &line) {
	std::printf("%s\n", line.dump().c_str());
	std::fflush(stdout);
}

// The lobby's fresh tickets on standard input (#689), read without blocking: what arrived, line by line, into the
// host. Stops at the end of the input (the lobby is gone, or no lobby: /dev/null).
class TicketLines {
public:
	void read(RaidHost &host) {
		pollfd in{STDIN_FILENO, POLLIN, 0};
		while (open_ && ::poll(&in, 1, 0) > 0) {
			char buffer[1024];
			const ssize_t got = ::read(STDIN_FILENO, buffer, sizeof(buffer));
			if (got <= 0) {
				open_ = false;
				break;
			}
			if (pending_.size() + static_cast<size_t>(got) > kMaxPendingTicketBytes) {
				std::fprintf(stderr, "combat_server: standard input ticket buffer exceeded 64 KiB; closing\n");
				pending_.clear();
				open_ = false;
				break;
			}
			pending_.append(buffer, static_cast<size_t>(got));
		}
		for (size_t end = pending_.find('\n'); end != std::string::npos; end = pending_.find('\n')) {
			const json line = json::parse(pending_.substr(0, end), nullptr, false);
			pending_.erase(0, end + 1);
			const auto ticket = line.is_object() ? line.find("ticket") : line.end();
			const auto name = line.is_object() ? line.find("name") : line.end();
			std::string err = "a line without a ticket and a name";
			if (ticket != line.end() && ticket->is_number_unsigned() && name != line.end() && name->is_string() &&
					host.reissue(name->get<std::string>(), ticket->get<uint64_t>(), err)) {
				continue;
			}
			std::fprintf(stderr, "combat_server: a ticket from standard input: %s\n", err.c_str());
		}
	}

private:
	std::string pending_;
	bool open_ = true;
};

// Steps the raid on the steady clock until every peer is let go after the end; 0, or 1 when the recording failed.
// Each fact goes to the raid log, then to the lobby (report_fact); a log line the disk refuses is reported on
// standard error and the raid goes on.
//
// RaidHost::tick paces the steps itself (it steps only the ticks its start time makes due), so the loop calls it
// about once a millisecond rather than once a tick (desync review H1). Polling only once a tick held every packet
// the step queued on ENet until the next tick's poll flushed it, and woke late on whatever the sleep overshot.
int run(RaidHost &host, Transport &base_transport, RaidLogFile &log) {
	constexpr auto kServiceInterval = std::chrono::milliseconds(1);
	int status = 0;
	TicketLines tickets;
	while (!host.finished() && !g_stop_requested) {
		tickets.read(host);
		host.tick();
		for (const RaidFact &f : host.take_facts()) {
			std::string err;
			if (!report_fact(log, host.world(), f, print_line, err)) {
				std::fprintf(stderr, "combat_server: the raid log: %s\n", err.c_str());
			}
			if (f.kind == RaidFact::Kind::kEnd && !f.error.empty()) {
				std::fprintf(stderr, "combat_server: the recording: %s\n", f.error.c_str());
				status = 1;
			}
		}
		for (const RaidNote &n : host.take_notes()) { // the raid log only: the lobby never sees a note
			std::string err;
			if (!log.append(raid_note_line(n), err)) {
				std::fprintf(stderr, "combat_server: the raid log: %s\n", err.c_str());
			}
		}
		std::this_thread::sleep_for(kServiceInterval);
	}
	std::vector<NetEvent> flush; // the disconnects go out
	base_transport.poll(flush);
	return status;
}

int fail(const std::string &message) {
	std::fprintf(stderr, "combat_server: %s\n", message.c_str());
	return 1;
}

// ---- The lobby (#684). ----

struct LobbyArgs {
	int64_t port = -1;
	std::string bind = "0.0.0.0";
	std::string saves;
	std::string poses = "poses";
	std::string join_code;
	std::string netsim;
	std::string transport = "enet"; // "enet" or "ws" (Epic 4B)
	int64_t queue_wait_s = 0; // optional override of net.json's lobby.queue_wait_s (1..3600)
	int64_t raid_port_first = 0; // optional override of net.json's raid_ports, so parallel test lobbies never share a port
	int64_t raid_port_last = 0;
	bool developer = false; // --mode developer (#1363)
	bool los_culling = false;
};

bool parse_lobby_args(int argc, char **argv, LobbyArgs &out) {
	for (int i = 2; i < argc; ++i) {
		const std::string key = argv[i];
		if (key == "--los-culling") {
			out.los_culling = true;
			continue;
		}
		if (i + 1 >= argc) {
			return false;
		}
		const std::string value = argv[++i];
		if (key == "--port") {
			out.port = parse_port(value);
		} else if (key == "--bind" && !value.empty()) {
			out.bind = value;
		} else if (key == "--saves") {
			out.saves = value;
		} else if (key == "--poses") {
			out.poses = value;
		} else if (key == "--join-code") {
			out.join_code = value;
		} else if (key == "--netsim") {
			out.netsim = value;
		} else if (key == "--transport" && (value == "enet" || value == "ws")) {
			out.transport = value;
		} else if (key == "--queue-wait") {
			const int64_t parsed = parse_port(value);
			if (parsed < 1 || parsed > 3600) {
				return false;
			}
			out.queue_wait_s = parsed;
		} else if (key == "--raid-ports") {
			const size_t colon = value.find(':');
			if (colon == std::string::npos) {
				return false;
			}
			out.raid_port_first = parse_port(value.substr(0, colon));
			out.raid_port_last = parse_port(value.substr(colon + 1));
			if (out.raid_port_first < 1 || out.raid_port_last < out.raid_port_first) {
				return false;
			}
		} else if (key == "--mode" && value == "developer") {
			out.developer = true;
		} else {
			return false;
		}
	}
	return !out.saves.empty() && out.port >= 0;
}

int64_t unix_now() {
	return std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

int64_t unix_now_ms() {
	using namespace std::chrono;
	return duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
}

void log_line(const std::string &line) {
	std::printf("%s %s\n", utc_text(unix_now()).c_str(), line.c_str());
	std::fflush(stdout);
}

// The lobby's saves, with a line a login.
class LoggedSaves final : public SaveStore {
public:
	explicit LoggedSaves(FileSaveStore &saves) :
			saves_(saves) {}
	bool verified_raider(std::string_view name) override { return saves_.verified_raider(name); }
	std::string ready_refusal(std::string_view name) override { return saves_.ready_refusal(name); }
	bool verify_token(std::string_view name, std::string_view token) override {
		return saves_.verify_token(name, token);
	}
	std::string open(std::string_view name) override {
		std::string summary = saves_.open(name);
		log_line("login " + std::string(name) + (summary.empty() ? " (the save could not be written)" : ""));
		return summary;
	}
	std::string set_choice(std::string_view name, std::string_view field, std::string_view value) override {
		std::string refused = saves_.set_choice(name, field, value);
		log_line("profile " + std::string(name) + " " + std::string(field) + " " + std::string(value) +
				(refused.empty() ? "" : " (refused: " + refused + ")"));
		return refused;
	}
	bool friends(std::string_view name, FriendLists &out) override { return saves_.friends(name, out); }
	bool set_friends(std::string_view name, const FriendLists &lists) override {
		const bool kept = saves_.set_friends(name, lists);
		log_line("friends " + std::string(name) + ": " + std::to_string(lists.friends.size()) + " friends, " +
				std::to_string(lists.requests_in.size()) + " asking, " + std::to_string(lists.requests_out.size()) +
				" asked" + (kept ? "" : " (the save could not be written)"));
		return kept;
	}
	std::string learn(std::string_view name, std::string_view node, bool learn) override {
		std::string refused = saves_.learn(name, node, learn);
		log_line(std::string(learn ? "learn " : "unlearn ") + std::string(name) + " " + std::string(node) +
				(refused.empty() ? "" : " (refused: " + refused + ")"));
		return refused;
	}
	std::string set_skill_bar(std::string_view name, const std::vector<std::string> &bar) override {
		std::string refused = saves_.set_skill_bar(name, bar);
		std::string slots;
		for (const std::string &slot : bar) {
			slots += (slots.empty() ? "" : ",") + slot;
		}
		log_line("skill_bar " + std::string(name) + " " + slots + (refused.empty() ? "" : " (refused: " + refused + ")"));
		return refused;
	}
	std::string skills(std::string_view name) override { return saves_.skills(name); }
	std::string take_result(std::string_view name) override { return saves_.take_result(name); }
	void note(std::string_view name, std::string_view op) override { saves_.note(name, op); }
	std::string market_view(std::string_view name, std::string &out) override { return saves_.market_view(name, out); }
	std::string account(std::string_view name, uint64_t rev, uint32_t rid, const AccountOp &op) override { // #1889
		std::string refused = saves_.account(name, rev, rid, op);
		log_line("account " + std::string(name) + " " + op.op + " " + op.args +
				(refused.empty() ? "" : " (refused: " + refused + ")"));
		return refused;
	}
	bool save_text(std::string_view name, uint64_t &rev, std::string &text) override {
		return saves_.save_text(name, rev, text);
	}

private:
	FileSaveStore &saves_;
};

class DrainingRaidStarter final : public RaidStarter {
public:
	DrainingRaidStarter(ProcessRaidStarter &inner, const volatile sig_atomic_t &draining) :
			inner_(inner), draining_(draining) {}

	void start(const RaidRequest &request) override {
		if (draining_ != 0) {
			RaidReport refused;
			refused.raid = request.raid;
			refused.kind = RaidReport::Kind::kEnd;
			refused.text = R"({"refused":"server_draining"})";
			refused_.push_back(std::move(refused));
			return;
		}
		inner_.start(request);
	}

	bool reissue(uint32_t raid, const std::string &name, uint16_t &port, uint64_t &ticket) override {
		return inner_.reissue(raid, name, port, ticket);
	}

	void poll(std::vector<RaidReport> &reports) override {
		if (!refused_.empty()) {
			reports.insert(reports.end(), refused_.begin(), refused_.end());
			refused_.clear();
		}
		inner_.poll(reports);
	}

private:
	ProcessRaidStarter &inner_;
	const volatile sig_atomic_t &draining_;
	std::vector<RaidReport> refused_;
};

void write_lobby_status(int64_t pid, bool draining, size_t active_raids, size_t online, bool los_culling) {
	std::error_code ec;
	std::filesystem::create_directories("state", ec);
	const json status{
		{"pid", pid},
		{"draining", draining},
		{"activeRaids", active_raids},
		{"online", online},
		{"losCulling", los_culling},
		{"updatedAt", unix_now()},
	};
	const std::string tmp = "state/lobby_status.json." + std::to_string(pid) + ".tmp";
	{
		FILE *f = std::fopen(tmp.c_str(), "wb");
		if (f) {
			const std::string body = status.dump() + "\n";
			std::fwrite(body.data(), 1, body.size(), f);
			std::fclose(f);
		}
	}
	std::filesystem::rename(tmp, "state/lobby_status.json", ec);
}

int run_lobby(const LobbyArgs &args, const char *argv0) {
	std::string err;
	LobbyConfig config;
	combat::PoseTexts texts;
	SaveRules rules;
	StarterConfig starter_config;
	const std::string net_json = args.poses + "/net.json";
	if (!load_lobby_config(net_json, config, err) || !combat::read_pose_dir(args.poses, texts, err) ||
			!load_save_rules(args.poses, rules, err) || !load_starter_config(net_json, starter_config, err)) {
		return fail(err);
	}
	if (args.raid_port_first > 0) {
		starter_config.first_port = static_cast<uint16_t>(args.raid_port_first);
		starter_config.last_port = static_cast<uint16_t>(args.raid_port_last);
	}
	config.join_code = args.join_code;
	config.developer = args.developer; // #1468: a ready's preset is the raid's map
	if (args.queue_wait_s > 0) {
		const uint32_t wait_s = static_cast<uint32_t>(args.queue_wait_s);
		config.queue_wait_s = wait_s;
		for (auto &[qid, rule] : config.queues) {
			(void)qid;
			rule.queue_wait_s = wait_s;
		}
	}
	FileSaveStore saves(args.saves, std::move(rules), unix_now);
	if (args.developer) {
		DevGrant grant;
		if (!load_dev_grant(args.poses, saves.rules(), grant, err)) {
			return fail(err);
		}
		saves.set_developer(std::move(grant));
	}
	saves.set_journal(Journal(kJournalDir, unix_now_ms));
	if (saves.rules().account.market.loaded && !saves.set_market(kMarketFile, err)) { // #1798
		return fail(err);
	}
	for (const std::string &name : saves.recover_market()) { // a market request's save that never reached its file
		log_line("market: " + name + "'s pending save written");
	}
	for (const std::string &name : saves.void_unsaved()) { // #1888: before the repair (journal.h)
		log_line("journal " + name + ": the last row never reached the save; void");
	}
	for (const Repaired &r : saves.repair(kRaidLogDir)) { // #1886: a result in the raid's log is settled from it
		log_line("save " + r.name + ": raid " + std::to_string(r.raid_id) +
				(r.settled ? ": settled from the raid log" : ": the kit in escrow given back") +
				(r.note.empty() ? "" : " (the log's result: " + r.note + ")"));
	}
	std::error_code ec;
	const std::filesystem::path self = std::filesystem::read_symlink("/proc/self/exe", ec);
	StarterSetup setup;
	setup.command = {ec ? std::string(argv0) : self.string(), "raid"};
	if (args.los_culling) {
		setup.command.push_back("--los-culling");
	}
	setup.poses_dir = args.poses;
	setup.netsim = args.netsim;
	setup.transport = args.transport;
	setup.bind_host = args.bind;
	setup.roster_dir = "rosters";
	setup.unix_now = unix_now;
	setup.log = log_line;
	ProcessRaidStarter starter(saves, std::move(starter_config), std::move(setup));
	DrainingRaidStarter draining_starter(starter, g_drain_requested);
	std::unique_ptr<EnetTransport> enet;
	std::unique_ptr<WsTransport> ws;
	Transport *base_transport = nullptr;
	uint16_t bound_port = 0;
	if (args.transport == "ws") {
		ws = std::make_unique<WsTransport>();
		if (!ws->available() || !ws->listen_on(args.bind, static_cast<uint16_t>(args.port))) {
			return fail("cannot listen (ws) on " + args.bind + ":" + std::to_string(args.port));
		}
		bound_port = ws->local_port();
		base_transport = ws.get();
	} else {
		enet = std::make_unique<EnetTransport>();
		if (!enet->available() || !enet->listen(static_cast<uint16_t>(args.port))) {
			return fail("cannot listen on port " + std::to_string(args.port));
		}
		bound_port = enet->local_port();
		base_transport = enet.get();
	}
	std::unique_ptr<NetSim> netsim;
	Transport *transport = base_transport;
	if (!args.netsim.empty()) {
		NetProfiles profiles;
		if (!load_net_profiles(net_json, profiles, err)) {
			return fail(err);
		}
		const std::optional<NetSimConfig> profile = NetSim::parse(args.netsim, profiles);
		if (!profile) {
			return fail("--netsim " + args.netsim + ": no such profile");
		}
		netsim = std::make_unique<NetSim>(*base_transport, *profile, static_cast<uint32_t>(unix_now()));
		transport = netsim.get();
	}
	LoggedSaves logged(saves);
	Lobby lobby(*transport, draining_starter, logged, config, texts);
	for (const char *pinned : kPinnedFiles) { // #1891: the account rules' data, which the hello pins
		std::string text;
		if (!combat::read_text_file(args.poses + "/" + pinned, text, err)) {
			return fail(err);
		}
		lobby.pin(pinned, text);
	}
	log_line("lobby (" + args.transport + ") on " + args.bind + ":" + std::to_string(bound_port) + ", saves in " + args.saves +
			(args.los_culling ? ", los_culling" : "") +
			(args.developer ? ", developer mode (never the public lobby)" : ""));
	const int64_t self_pid = static_cast<int64_t>(::getpid());
	bool drain_logged = false;
	size_t last_raids = SIZE_MAX;
	size_t last_online = SIZE_MAX;
	bool last_draining = false;
	int64_t last_status_s = 0;
	constexpr auto kPollEvery = std::chrono::milliseconds(5);
	while (!g_stop_requested) {
		lobby.update();
		const bool draining = g_drain_requested != 0;
		const size_t active_raids = starter.running();
		const size_t online = lobby.online();
		if (draining && !drain_logged) {
			drain_logged = true;
			log_line("lobby draining (SIGUSR1): refusing new raids, waiting for " + std::to_string(active_raids) + " active raid(s)");
		}
		const int64_t now_s = unix_now();
		if (draining != last_draining || active_raids != last_raids || online != last_online || now_s != last_status_s) {
			write_lobby_status(self_pid, draining, active_raids, online, args.los_culling);
			last_draining = draining;
			last_raids = active_raids;
			last_online = online;
			last_status_s = now_s;
		}
		if (draining && active_raids == 0) {
			log_line("lobby drain complete: 0 active raids remaining; exiting cleanly");
			break;
		}
		std::this_thread::sleep_for(kPollEvery);
	}
	if (g_stop_requested) {
		log_line("lobby shutting down; draining active raids");
		starter.shutdown();
	}
	std::filesystem::remove("state/lobby_status.json", ec);
	return 0;
}

} // namespace

int main(int argc, char **argv) {
	install_signal_handlers();
	if (argc >= 2 && std::strcmp(argv[1], "lobby") == 0) {
		LobbyArgs lobby_args;
		return parse_lobby_args(argc, argv, lobby_args) ? run_lobby(lobby_args, argv[0]) : usage();
	}
	Args args;
	if (!parse_args(argc, argv, args)) {
		return usage();
	}
	std::string err;
	Roster roster;
	RaidConfig config;
	if (!read_roster(args, roster, err) || !load_raid_config(args.poses + "/net.json", config, err)) {
		return fail(err);
	}
	config.los_culling = args.los_culling;
	std::unique_ptr<EnetTransport> enet;
	std::unique_ptr<WsTransport> ws;
	Transport *base_transport = nullptr;
	uint16_t bound_port = 0;
	if (args.transport == "ws") {
		ws = std::make_unique<WsTransport>();
		if (!ws->available() || !ws->listen_on(args.bind, static_cast<uint16_t>(args.port))) {
			return fail("cannot listen (ws) on " + args.bind + ":" + std::to_string(args.port));
		}
		bound_port = ws->local_port();
		base_transport = ws.get();
	} else {
		enet = std::make_unique<EnetTransport>();
		if (!enet->available() || !enet->listen(static_cast<uint16_t>(args.port))) {
			return fail("cannot listen on port " + std::to_string(args.port));
		}
		bound_port = enet->local_port();
		base_transport = enet.get();
	}
	std::unique_ptr<NetSim> netsim;
	Transport *transport = base_transport;
	if (!args.netsim.empty()) {
		NetProfiles profiles;
		if (!load_net_profiles(args.poses + "/net.json", profiles, err)) {
			return fail(err);
		}
		const std::optional<NetSimConfig> profile = NetSim::parse(args.netsim, profiles);
		if (!profile) {
			return fail("--netsim " + args.netsim + ": no such profile");
		}
		netsim = std::make_unique<NetSim>(*base_transport, *profile, roster.seed);
		transport = netsim.get();
	}
	std::error_code ec;
	std::filesystem::create_directories(kRecordingDir, ec);
	if (ec) {
		return fail(std::string("cannot make ") + kRecordingDir + ": " + ec.message());
	}
	RaidHost host(*transport, config);
	host.set_recording_dir(kRecordingDir);
	RaidLogFile log;
	if (!host.start(roster, err) || !log.open(kRaidLogDir, roster.raid_id, err) ||
			!log.append(raid_log_header(roster, host.world(), unix_now()), err)) {
		return fail(err);
	}
	print_line(json{{"ready", bound_port}});
	return run(host, *base_transport, log);
}
