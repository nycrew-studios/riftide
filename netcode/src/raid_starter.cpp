#include "net/raid_starter.h"
#include "net/save_rows.h"

#include "combat/bots.h"
#include "combat/replay.h"

#include <algorithm>
#include <arpa/inet.h>
#include <cerrno>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <fcntl.h>
#include <filesystem>
#include <fstream>
#include <netinet/in.h>
#include <nlohmann/json.hpp>
#include <signal.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <thread>
#include <unistd.h>

namespace net {

namespace {

using nlohmann::json;

constexpr double kRingRadiusM = 3.0; // the players' ring round the spawn without squad spots (#690 replaces it)
constexpr double kPi = 3.14159265358979323846;
constexpr int kMaxInheritedFd = 1024; // a child closes every descriptor from 3 below this before exec

json field(const json &object, const char *key) {
	return object.is_object() && object.contains(key) ? object[key] : json();
}

// The player kind's spawn: the level's player_start, else actors.json's player spawn. {x, z, yaw_deg}.
bool spawn_point(const std::string &poses_dir, const std::string &level_file, json &out, combat::RaidLevelDef &entries, std::string &err) {
	std::string text;
	if (!combat::read_text_file(poses_dir + "/../" + level_file, text, err)) {
		return false;
	}
	const json document = json::parse(text, nullptr, false);
	const auto scene = document.find("level");
	const json &level = scene != document.end() && scene->is_object() ? *scene : document;
	const auto raid = level.find("raid");
	if (raid != level.end() && raid->contains("squad_starts")) {
		// Read the sim's schema without serializing the terrain mesh a second time.
		std::string unused_arena;
		if (!combat::load_level_raid_json(entries, json{{"raid", *raid}}.dump(), unused_arena, err)) {
			return false;
		}
	}
	out = field(level, "player_start");
	if (out.is_null()) {
		if (!combat::read_text_file(poses_dir + "/actors.json", text, err)) {
			return false;
		}
		out = field(field(field(json::parse(text, nullptr, false), "kinds"), "player"), "spawn");
	}
	if (!field(out, "x").is_number() || !field(out, "z").is_number()) {
		err = level_file + ": no player_start, and actors.json no player spawn";
		return false;
	}
	return true;
}

json loadout_of(const SavedKit &kit, const std::vector<std::string> &worn_slots) {
	json worn = json::object();
	json bag = json::array();
	for (size_t i = 0; i < kit.worn.size() && i < worn_slots.size(); ++i) {
		if (kit.worn[i]) {
			worn[worn_slots[i]] = kit.worn[i]->id + (kit.worn[i]->count > 1 ? "*" + std::to_string(kit.worn[i]->count) : "");
		}
	}
	for (const auto &item : kit.bag) {
		if (item) {
			bag.push_back(item->id + (item->count > 1 ? "*" + std::to_string(item->count) : ""));
		}
	}
	json loadout{{"items", json{{"worn", worn}, {"bag", bag}}}};
	json worn_uids = json::object(); // #1994: the items' account uids, so the raid keeps them
	json bag_uids = json::array();
	for (size_t i = 0; i < kit.worn.size() && i < worn_slots.size(); ++i) {
		if (kit.worn[i] && kit.worn[i]->uid != 0) {
			worn_uids[worn_slots[i]] = kit.worn[i]->uid;
		}
	}
	for (const auto &item : kit.bag) {
		if (item) {
			bag_uids.push_back(item->uid);
		}
	}
	loadout["items"]["uids"] = json{{"worn", worn_uids}, {"bag", bag_uids}};
	if (!kit.belt.empty()) {
		loadout["belt"] = kit.belt;
	}
	return loadout;
}

double centimetres(double v) {
	return std::round(v * 100.0) / 100.0;
}

// The `count` bots of a raid seeded `seed` (#1019): plates "[BOT] <name>" from poses/raid/bot_names.json's list in
// order from a start the seed picks, as offline (RaidNames.bot_name), numbered past the list's end; each its class's
// actor kind by a draw from the seed (the save rules' classes, else the player kind).
struct BotSeat {
	std::string name;
	std::string kind;
};

std::vector<BotSeat> bot_seats(const std::string &poses_dir, const SaveRules &rules, uint32_t seed, size_t count) {
	std::string text;
	std::string err;
	const json names = combat::read_text_file(poses_dir + "/raid/bot_names.json", text, err)
			? field(json::parse(text, nullptr, false), "names")
			: json();
	std::vector<std::string> kinds;
	if (rules.classes) {
		for (const auto &[id, kind] : rules.fields[*rules.classes].kinds) {
			if (rules.skills.parked.count(id) == 0) {
				kinds.push_back(kind);
			}
		}
	}
	if (kinds.empty()) {
		kinds.push_back("player");
	}
	const size_t listed = names.is_array() ? names.size() : 0;
	uint32_t draw = seed != 0 ? seed : 0x9E3779B9u;
	std::vector<BotSeat> out;
	for (size_t k = 0; k < count; ++k) {
		std::string name = "Bot";
		if (listed > 0 && names[(seed + k) % listed].is_string()) {
			name = names[(seed + k) % listed].get<std::string>();
		}
		if (listed > 0 && k >= listed) {
			name += " " + std::to_string(k / listed + 1);
		}
		draw ^= draw << 13;
		draw ^= draw >> 17;
		draw ^= draw << 5;
		out.push_back({"[BOT] " + name, kinds[draw % kinds.size()]});
	}
	return out;
}

// The level a request plays and its floor (#1479): a preset's from the levels table (false: the table does not know
// it), else net.json's level and the preset naming that file ("" when none does).
std::string floor_name_of_preset(std::string_view preset) {
	constexpr std::string_view kSolos = "_solos";
	constexpr std::string_view kTrios = "_trios";
	if (preset.size() > kSolos.size() && preset.substr(preset.size() - kSolos.size()) == kSolos) {
		return std::string(preset.substr(0, preset.size() - kSolos.size()));
	}
	if (preset.size() > kTrios.size() && preset.substr(preset.size() - kTrios.size()) == kTrios) {
		return std::string(preset.substr(0, preset.size() - kTrios.size()));
	}
	return std::string(preset);
}

bool load_visual_solo_starts(const std::string &poses_dir, const std::string &level_file,
		std::vector<combat::RaidSpotDef> &out) {
	out.clear();
	constexpr std::string_view kArenaExt = ".arena.json";
	if (level_file.size() <= kArenaExt.size() ||
			level_file.substr(level_file.size() - kArenaExt.size()) != kArenaExt) {
		return false;
	}
	const std::string visual_file = level_file.substr(0, level_file.size() - kArenaExt.size()) + ".visual.json";
	std::string text;
	std::string err;
	if (!combat::read_text_file(poses_dir + "/../" + visual_file, text, err)) {
		return false;
	}
	const json doc = json::parse(text, nullptr, false);
	if (!doc.is_object() || !doc.contains("soloStarts") || !doc["soloStarts"].is_array()) {
		return false;
	}
	for (const json &s : doc["soloStarts"]) {
		if (s.is_object() && s.contains("x") && s.contains("z") && s["x"].is_number() && s["z"].is_number()) {
			combat::RaidSpotDef spot;
			spot.x = centimetres(s["x"].get<double>());
			spot.z = centimetres(s["z"].get<double>());
			spot.yaw_deg = s.contains("yawDeg") && s["yawDeg"].is_number()
					? static_cast<int32_t>(std::llround(s["yawDeg"].get<double>()))
					: 0;
			out.push_back(spot);
		}
	}
	return !out.empty();
}

bool level_of(const StarterConfig &config, const std::string &preset, std::string &level, std::string &floor) {
	if (!preset.empty()) {
		const auto it = config.levels.find(preset);
		if (it == config.levels.end()) {
			return false;
		}
		level = it->second;
		floor = floor_name_of_preset(preset);
		return true;
	}
	level = config.level;
	const auto named = std::find_if(config.levels.begin(), config.levels.end(), [&config](const auto &row) {
		return row.second == config.level && floor_name_of_preset(row.first) == row.first;
	});
	floor = named != config.levels.end() ? named->first : std::string();
	return true;
}

bool tcp_port_available(std::string_view bind_host, uint16_t port) {
	sockaddr_in addr{};
	addr.sin_family = AF_INET;
	addr.sin_port = htons(port);
	if (bind_host.empty() || bind_host == "0.0.0.0") {
		addr.sin_addr.s_addr = htonl(INADDR_ANY);
	} else if (bind_host == "localhost") {
		addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
	} else {
		const std::string host_str(bind_host);
		if (::inet_pton(AF_INET, host_str.c_str(), &addr.sin_addr) != 1) {
			return false;
		}
	}
	const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
	if (fd < 0) {
		return false;
	}
	int one = 1;
	::setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
	const bool ok = (::bind(fd, reinterpret_cast<sockaddr *>(&addr), sizeof(addr)) == 0);
	::close(fd);
	return ok;
}

} // namespace

bool load_starter_config(const std::string &net_json_path, StarterConfig &out, std::string &err) {
	std::string text;
	if (!combat::read_text_file(net_json_path, text, err)) {
		return false;
	}
	const json doc = json::parse(text, nullptr, false);
	const json level = field(doc, "level");
	const json ports = field(doc, "raid_ports");
	const json levels = field(doc, "levels");
	const auto port = [](const json &p) { return p.is_number_unsigned() && p.get<uint64_t>() >= 1 && p.get<uint64_t>() <= 65535; };
	if (!level.is_string() || level.get<std::string>().empty() || !ports.is_array() || ports.size() != 2 ||
			!port(ports[0]) || !port(ports[1]) || ports[0].get<uint64_t>() > ports[1].get<uint64_t>()) {
		err = net_json_path + ": needs \"level\" (a path from the repo root) and \"raid_ports\" [first, last]";
		return false;
	}
	if (!levels.is_object()) {
		err = net_json_path + ": needs \"levels\" (#1479: a raid preset -> a level path from the repo root)";
		return false;
	}
	out.levels.clear();
	for (const auto &[preset, path] : levels.items()) {
		if (preset.empty() || preset.size() > kMaxPresetBytes || !valid_preset_id(preset) || !path.is_string() ||
				path.get<std::string>().empty()) {
			err = net_json_path + ": levels: \"" + preset + "\" needs a preset id (a-z, 0-9, _) and a level path";
			return false;
		}
		out.levels[preset] = path.get<std::string>();
	}
	out.level = level.get<std::string>();
	out.first_port = static_cast<uint16_t>(ports[0].get<uint64_t>());
	out.last_port = static_cast<uint16_t>(ports[1].get<uint64_t>());
	return true;
}

ProcessRaidStarter::ProcessRaidStarter(FileSaveStore &saves, StarterConfig config, StarterSetup setup) :
		saves_(saves),
		config_(std::move(config)),
		setup_(std::move(setup)),
		tickets_(std::random_device{}()) {
	signal(SIGPIPE, SIG_IGN); // a write to a raid that just exited fails instead of ending the lobby (#689)
}

ProcessRaidStarter::~ProcessRaidStarter() {
	for (const Raid &raid : raids_) {
		if (raid.fd >= 0) {
			close(raid.fd);
		}
		if (raid.in_fd >= 0) {
			close(raid.in_fd);
		}
	}
}

uint64_t ProcessRaidStarter::new_ticket() {
	uint64_t ticket = 0;
	while (ticket == 0) {
		ticket = tickets_();
	}
	return ticket;
}

void ProcessRaidStarter::start(const RaidRequest &request) {
	std::string level;
	std::string floor;
	if (!level_of(config_, request.preset, level, floor)) {
		refuse(request, {}, "no server level for preset " + request.preset);
		return;
	}
	Raid raid;
	raid.lobby_raid = request.raid;
	for (uint32_t p = config_.first_port; p <= config_.last_port && raid.port == 0; ++p) {
		if (std::none_of(raids_.begin(), raids_.end(), [p](const Raid &r) { return r.port == p; }) &&
				(setup_.transport != "ws" || tcp_port_available(setup_.bind_host, static_cast<uint16_t>(p)))) {
			raid.port = static_cast<uint16_t>(p);
		}
	}
	if (raid.port == 0) {
		refuse(request, {}, "no free raid port");
		return;
	}
	const int64_t now_s = setup_.unix_now();
	raid.raid_id = std::max<uint32_t>(last_raid_id_ + 1, static_cast<uint32_t>(std::clamp<int64_t>(now_s, 1, UINT32_MAX)));
	last_raid_id_ = raid.raid_id;
	const uint32_t seed = static_cast<uint32_t>(now_s) * 2654435761u ^ raid.raid_id;

	json centre;
	combat::RaidLevelDef entries;
	std::string err;
	if (!spawn_point(setup_.poses_dir, level, centre, entries, err)) {
		refuse(request, {}, err);
		return;
	}
	LobbyConfig starter_policy;
	std::string policy_err;
	const bool has_policy_cfg = !setup_.poses_dir.empty() &&
			load_lobby_config(setup_.poses_dir + "/net.json", starter_policy, policy_err);
	const LevelPolicy *policy = has_policy_cfg ?
			resolve_level_policy(starter_policy, request.preset.empty() ? floor : request.preset) : nullptr;
	const bool high_risk_floor = floor == "obsidian_citadel" ||
			request.preset.rfind("obsidian_citadel", 0) == 0;
	const bool needs_verification = policy ? policy->verified_raider_required : high_risk_floor;
	size_t count = 0;
	for (const RaidSquad &squad : request.squads) {
		count += squad.names.size();
		if (needs_verification) {
			for (const std::string &name : squad.names) {
				if (!saves_.verified_raider(name)) {
					refuse(request, {}, "Verified Raider status required for this map.");
					return;
				}
			}
		}
	}
	const bool bots_allowed = !high_risk_floor && (!has_policy_cfg || preset_allows_bot_fill(starter_policy, request.preset));
	const uint32_t effective_bot_squads = bots_allowed ? request.bot_squads : 0;
	const uint32_t effective_bot_squad_size = bots_allowed ? request.bot_squad_size : 0;
	const size_t bots = size_t{effective_bot_squads} * effective_bot_squad_size;
	std::vector<std::string> escrowed;
	json players = json::array();
	for (const RaidSquad &squad : request.squads) {
		for (const std::string &name : squad.names) {
			SavedKit kit;
			if (!saves_.escrow(name, raid.raid_id, kit, err)) {
				refuse(request, escrowed, "save: " + err);
				return;
			}
			escrowed.push_back(name);
			const uint64_t ticket = new_ticket();
			raid.tickets.push_back({name, ticket});
			const double angle = 2.0 * kPi * static_cast<double>(players.size()) / static_cast<double>(count);
			const json at = json::array({centimetres(centre["x"].get<double>() + kRingRadiusM * std::sin(angle)),
					centimetres(centre["z"].get<double>() + kRingRadiusM * std::cos(angle)), field(centre, "yaw_deg").is_number() ? centre["yaw_deg"] : json(0)});
			json loadout = loadout_of(kit, saves_.rules().fields[saves_.rules().kit].worn);
			std::string no_body;
			const std::string body = saves_.choice(name, save_rows::kBody, no_body);
			if (!body.empty()) { // #874: the delver's body from the save; a save.json without the field: female
				loadout["body"] = body;
			}
			std::vector<std::string> locks; // #1575: the server's save decides, as Loadout.sim_loadout offline
			std::vector<std::string> bar;
			std::vector<std::string> passives; // skills_v2 step 7: every learned node of the class, actives too
			if (!saves_.raid_skills(name, locks, bar, passives)) {
				refuse(request, escrowed, "save: cannot read " + name + "'s skills");
				return;
			}
			const bool has_bound_bar = std::any_of(bar.begin(), bar.end(), [](const std::string &s) { return !s.empty(); });
			if (has_bound_bar) {
				if (!locks.empty()) {
					loadout["locks"] = locks;
				}
				loadout["skill_bar"] = bar;
			} else {
				// Fixed Level-1 MOBA Kits: omit all-empty skill_bar so Q/E/R never lock to -1, and lock parked moves only.
				std::vector<std::string> parked_locks;
				if (saves_.rules().classes) {
					std::string no_class_err;
					const std::string raw_class = saves_.choice(
							name, saves_.rules().fields[*saves_.rules().classes].name, no_class_err);
					const std::string class_id = played_class(saves_.rules().skills, raw_class, saves_.developer());
					const auto tree_it = saves_.rules().skills.trees.find(class_id);
					if (tree_it != saves_.rules().skills.trees.end()) {
						const ClassTree &tree = tree_it->second;
						for (const std::string &move : tree.parked_moves) {
							const bool is_base = std::find(tree.base_moves.begin(), tree.base_moves.end(), move) !=
									tree.base_moves.end();
							if (!is_base && std::find(parked_locks.begin(), parked_locks.end(), move) ==
									parked_locks.end()) {
								parked_locks.push_back(move);
							}
						}
					}
				}
				if (!parked_locks.empty()) {
					loadout["locks"] = parked_locks;
				}
			}
			loadout["passives"] = passives; // always, as offline's Loadout.sim_loadout: the sim checks the set at spawn
			players.push_back(json{{"name", name}, {"ticket", ticket}, {"team", squad.team}, {"loadout", loadout}, {"at", at},
					{"kind", saves_.actor_kind(name)}}); // #1003: the save's class's actor kind
		}
	}
	// #1019: bot squads after the people's teams, with no save, escrow or ticket the lobby hears of.
	const std::vector<BotSeat> seats = bots > 0
			? bot_seats(setup_.poses_dir, saves_.rules(), seed, bots)
			: std::vector<BotSeat>{};
	const std::string level_name = combat::bot_level_name(request.bot_level);
	if (bots > 0 && effective_bot_squad_size > 0) {
		for (size_t k = 0; k < seats.size(); ++k) { // no "at": the raid stands each squad in a far room (start_raid_world)
			players.push_back(json{{"name", seats[k].name}, {"ticket", new_ticket()},
					{"team", request.squads.size() + 1 + k / effective_bot_squad_size}, {"kind", seats[k].kind},
					{"bot", level_name}, {"kit", true}});
			raid.bots.insert(seats[k].name);
		}
	}
	std::vector<combat::RaidSpotDef> solo_starts;
	const bool all_solos = !request.squads.empty() && std::all_of(request.squads.begin(), request.squads.end(),
			[](const RaidSquad &sq) { return sq.names.size() == 1; });
	const bool is_solos_preset = request.preset.size() >= 6 &&
			request.preset.substr(request.preset.size() - 6) == "_solos";
	if ((is_solos_preset || (all_solos && request.squads.size() > entries.squad_starts.size())) &&
			load_visual_solo_starts(setup_.poses_dir, level, solo_starts) &&
			solo_starts.size() >= players.size()) {
		size_t solo_idx = 0;
		for (auto &player : players) {
			if (player.value("bot", "").empty()) {
				const auto &seat = solo_starts[solo_idx++];
				player["at"] = json::array({seat.x, seat.z, seat.yaw_deg});
			}
		}
	} else if (!entries.squad_starts.empty()) {
		std::vector<size_t> occupied(entries.squad_starts.size(), 0);
		for (auto &player : players) {
			const size_t raw_team = player.at("team").get<size_t>() - 1;
			const size_t slot_team = raw_team % occupied.size();
			if (entries.squad_starts[slot_team].empty()) {
				refuse(request, escrowed, "no authored squad seat for " + player.at("name").get<std::string>());
				return;
			}
			const size_t seat_idx = occupied[slot_team]++ % entries.squad_starts[slot_team].size();
			const auto &seat = entries.squad_starts[slot_team][seat_idx];
			player["at"] = json::array({seat.x, seat.z, seat.yaw_deg});
		}
	}
	json roster{{"raid_id", raid.raid_id}, {"seed", seed}, {"level", level}, {"players", players}};
	if (!floor.empty()) {
		roster["floor"] = floor; // #1479: the hello names it, so the client draws that floor
	}
	const std::string roster_path = setup_.roster_dir + "/" + std::to_string(raid.raid_id) + ".json";
	std::error_code ec;
	std::filesystem::create_directories(setup_.roster_dir, ec);
	std::ofstream file(roster_path, std::ios::binary | std::ios::trunc);
	file << roster.dump(1, '\t') << '\n';
	if (!file.flush()) {
		refuse(request, escrowed, "cannot write " + roster_path);
		return;
	}
	file.close();
	if (!spawn(raid, roster_path, err)) {
		refuse(request, escrowed, err);
		return;
	}
	std::string names;
	for (const RaidTicket &t : raid.tickets) {
		names += (names.empty() ? "" : ", ") + t.name;
	}
	setup_.log("raid " + std::to_string(raid.raid_id) + " start: " + (floor.empty() ? level : floor) + ", port " +
			std::to_string(raid.port) + ", seed " +
			std::to_string(seed) + ", " + names +
			(bots > 0 ? "; " + std::to_string(effective_bot_squads) + " bot squads (" + level_name + ")" : ""));
	raids_.push_back(std::move(raid));
}

bool ProcessRaidStarter::spawn(Raid &raid, const std::string &roster_path, std::string &err) {
	std::vector<std::string> args = setup_.command;
	args.insert(args.end(), {"--roster", roster_path, "--port", std::to_string(raid.port), "--poses", setup_.poses_dir});
	if (!setup_.netsim.empty()) {
		args.insert(args.end(), {"--netsim", setup_.netsim});
	}
	if (!setup_.transport.empty()) {
		args.insert(args.end(), {"--transport", setup_.transport});
	}
	if (!setup_.bind_host.empty()) {
		args.insert(args.end(), {"--bind", setup_.bind_host});
	}
	std::vector<char *> argv;
	for (std::string &a : args) {
		argv.push_back(a.data());
	}
	argv.push_back(nullptr);
	int pipe_fds[2];
	int in_fds[2];
	if (args.empty() || pipe2(pipe_fds, O_CLOEXEC) != 0) {
		err = "cannot make a pipe";
		return false;
	}
	if (pipe2(in_fds, O_CLOEXEC) != 0) {
		close(pipe_fds[0]);
		close(pipe_fds[1]);
		err = "cannot make a pipe";
		return false;
	}
	const pid_t pid = fork();
	if (pid == 0) { // the child: standard input and output on the pipes, nothing else of the lobby's held open
		dup2(in_fds[0], STDIN_FILENO);
		dup2(pipe_fds[1], STDOUT_FILENO);
		for (int fd = 3; fd < kMaxInheritedFd; ++fd) {
			close(fd);
		}
		execv(argv[0], argv.data());
		_exit(127);
	}
	close(pipe_fds[1]);
	close(in_fds[0]);
	if (pid < 0) {
		close(pipe_fds[0]);
		close(in_fds[1]);
		err = "cannot start " + args[0];
		return false;
	}
	fcntl(pipe_fds[0], F_SETFL, fcntl(pipe_fds[0], F_GETFL) | O_NONBLOCK);
	fcntl(in_fds[1], F_SETFL, fcntl(in_fds[1], F_GETFL) | O_NONBLOCK);
	raid.pid = pid;
	raid.fd = pipe_fds[0];
	raid.in_fd = in_fds[1];
	return true;
}

void ProcessRaidStarter::poll(std::vector<RaidReport> &reports) {
	reports.insert(reports.end(), refused_.begin(), refused_.end());
	refused_.clear();
	for (size_t i = 0; i < raids_.size();) {
		Raid &raid = raids_[i];
		int status = 0;
		const bool exited = waitpid(raid.pid, &status, WNOHANG) == raid.pid; // then the pipe holds all it will
		char buffer[4096];
		ssize_t got = 0;
		while ((got = read(raid.fd, buffer, sizeof(buffer))) > 0) {
			raid.pending.append(buffer, static_cast<size_t>(got));
		}
		for (size_t end = raid.pending.find('\n'); end != std::string::npos; end = raid.pending.find('\n')) {
			const std::string line = raid.pending.substr(0, end);
			raid.pending.erase(0, end + 1);
			on_line(raid, line, reports);
		}
		if (!exited) {
			++i;
			continue;
		}
		if (!raid.pending.empty()) {
			on_line(raid, raid.pending, reports);
		}
		finish(raid, status, reports);
		close(raid.fd);
		close(raid.in_fd);
		raids_.erase(raids_.begin() + static_cast<std::ptrdiff_t>(i));
	}
}

void ProcessRaidStarter::on_line(Raid &raid, const std::string &line, std::vector<RaidReport> &reports) {
	const json doc = json::parse(line, nullptr, false);
	const std::string id = "raid " + std::to_string(raid.raid_id);
	RaidReport report;
	report.raid = raid.lobby_raid;
	if (const json port = field(doc, "ready"); port.is_number_unsigned() && port.get<uint64_t>() <= 65535) {
		raid.ready = true;
		report.kind = RaidReport::Kind::kReady;
		report.port = static_cast<uint16_t>(port.get<uint64_t>());
		report.tickets = raid.tickets;
		reports.push_back(std::move(report));
	} else if (const json result = field(doc, "result"); field(result, "name").is_string()) {
		const std::string name = result["name"].get<std::string>();
		if (raid.bots.count(name) != 0) { // #1019: the bot fill's results go nowhere
			setup_.log(id + " result: " + name + " (a bot: no save, no report)");
			return;
		}
		ResultLine line;
		read_result_line(result.dump(), line); // the name is a string: it reads
		std::string err;
		SettledXp settled;
		const bool kept = saves_.settle(raid.raid_id, line, settled, err);
		if (!kept) {
			std::fprintf(stderr, "raid %u settle failed for %s: %s\n", raid.raid_id, name.c_str(), err.c_str());
		}
		json sent = result;
		if (kept) { // else the escrow is given back when the process exits
			raid.settled.insert(name);
			json &xp = sent["xp"];
			xp = xp.is_object() ? xp : json::object();
			xp["gained"] = line.xp_kept;
			xp["level_before"] = settled.level_before;
			xp["level"] = settled.level;
			xp["total"] = settled.total;
		}
		setup_.log(id + " result: " + name + " " + line.outcome + ", " + std::to_string(line.home.size()) +
				" items home, +" + std::to_string(line.xp_kept) + " XP" + (kept ? "" : " (not saved: " + err + ")"));
		report.kind = RaidReport::Kind::kResult;
		report.name = name;
		report.text = sent.dump(); // its "counts" (#1902) untouched: nothing reads them yet (#1903); its xp settled (#1864)
		reports.push_back(std::move(report));
	} else if (const json end = field(doc, "end"); end.is_object()) {
		raid.ended = true;
		setup_.log(id + " end: " + end.dump());
		report.kind = RaidReport::Kind::kEnd;
		report.text = end.dump();
		reports.push_back(std::move(report));
	}
}

bool ProcessRaidStarter::reissue(uint32_t lobby_raid, const std::string &name, uint16_t &port, uint64_t &ticket) {
	const auto raid = std::find_if(raids_.begin(), raids_.end(), [lobby_raid](const Raid &r) { return r.lobby_raid == lobby_raid; });
	if (raid == raids_.end() || !raid->ready || raid->ended) {
		return false;
	}
	const auto held = std::find_if(raid->tickets.begin(), raid->tickets.end(), [&name](const RaidTicket &t) { return t.name == name; });
	if (held == raid->tickets.end()) {
		return false;
	}
	const uint64_t fresh = new_ticket();
	const std::string line = json{{"ticket", fresh}, {"name", name}}.dump() + "\n";
	const std::string id = "raid " + std::to_string(raid->raid_id);
	if (write(raid->in_fd, line.data(), line.size()) != static_cast<ssize_t>(line.size())) {
		setup_.log(id + ": " + name + " logged in again, and the raid could not be told");
		return false;
	}
	held->ticket = fresh;
	port = raid->port;
	ticket = fresh;
	setup_.log(id + ": " + name + " logged in again: a fresh ticket, back to port " + std::to_string(raid->port));
	return true;
}

void ProcessRaidStarter::finish(Raid &raid, int status, std::vector<RaidReport> &reports) {
	const std::string id = "raid " + std::to_string(raid.raid_id);
	const int code = WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
	for (const RaidTicket &t : raid.tickets) {
		std::string err;
		if (raid.settled.count(t.name) == 0 && saves_.give_back(t.name, raid.raid_id, err)) {
			setup_.log(id + ": " + t.name + "'s kit given back");
		}
	}
	if (raid.ended) {
		if (!setup_.keep_rosters) {
			std::error_code ec;
			std::filesystem::remove(setup_.roster_dir + "/" + std::to_string(raid.raid_id) + ".json", ec);
		}
	} else {
		setup_.log(id + " end: the process exited " + std::to_string(code) + " without an end");
		RaidReport report;
		report.raid = raid.lobby_raid;
		report.kind = RaidReport::Kind::kEnd;
		report.text = json{{"crashed", code}}.dump();
		reports.push_back(std::move(report));
	}
}

void ProcessRaidStarter::shutdown() {
	for (const Raid &raid : raids_) {
		if (raid.pid > 0) {
			::kill(raid.pid, SIGTERM);
		}
	}
	const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(2);
	std::vector<RaidReport> reports;
	while (!raids_.empty() && std::chrono::steady_clock::now() < deadline) {
		reports.clear();
		poll(reports);
		if (!raids_.empty()) {
			std::this_thread::sleep_for(std::chrono::milliseconds(10));
		}
	}
	if (!raids_.empty()) {
		for (Raid &raid : raids_) {
			if (raid.pid > 0) {
				::kill(raid.pid, SIGKILL);
			}
			int status = 0;
			if (raid.pid > 0) {
				::waitpid(raid.pid, &status, 0);
			}
			reports.clear();
			finish(raid, status, reports);
			if (raid.fd >= 0) {
				close(raid.fd);
				raid.fd = -1;
			}
			if (raid.in_fd >= 0) {
				close(raid.in_fd);
				raid.in_fd = -1;
			}
		}
		raids_.clear();
	}
}

void ProcessRaidStarter::refuse(const RaidRequest &request, const std::vector<std::string> &escrowed,
		const std::string &why) {
	for (const std::string &name : escrowed) {
		std::string err;
		saves_.give_back(name, last_raid_id_, err);
	}
	setup_.log("raid for the lobby's raid " + std::to_string(request.raid) + " not started: " + why);
	RaidReport report;
	report.raid = request.raid;
	report.kind = RaidReport::Kind::kEnd;
	report.text = json{{"refused", why}}.dump();
	refused_.push_back(std::move(report));
}

} // namespace net
