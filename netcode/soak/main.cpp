// combat_net_soak (#682, docs/architecture-online.md sections 3, 5, 8 and 9): a full raid in one process. One
// RaidHost and 20 net::Bots in 5 squads on the soak's level (raid_level.h: combat_bench's 15-room floor, 105 grunts,
// a raid block) over LoopTransport and a VirtualClock, every client behind a NetSim profile. It measures what the
// plan estimated and prints it; the time a call costs is timed on the machine's steady clock round the call, and
// nothing timed feeds back into the run, so the same arguments play the same raid.
//
//   combat_net_soak [--poses dir] [--level repo/relative.json] [--netsim 80|bad|d,j,l] [--ticks N] [--seed S] [--record file.json]
//                   [--clients N] [--in-sim-bots M]
//   combat_net_soak --write-level [--poses dir]
//
// In-sim bots (#1019, make net-soak-bots): --clients N keeps the first N players as net::Bot clients (default all 20)
// and --in-sim-bots M makes M more Normal in-sim bots (RosterPlayer::bot, the lobby fill's kind of bot) in whole squads
// after the clients' squads, at their squads' spots; they have no connection, so every client runs their brains, and
// the byte compare takes BotsState and ArcherState too. net::Bot stays the soak's network player.
//
// Exits 0 when every bot joined, the raid stepped N ticks (or ended) and no client's confirmed world ever
// disagreed with the host's (hash mismatches and a byte compare both 0); 1 otherwise; 2 on a bad command line.
// --record writes the host's recording (RaidHost::recording_script) at the end: game/tests/scripts/net_raid_20.json
// is the run at the defaults with --ticks 1800. --write-level writes the level from raid_level.h to its file.
#include "../bot/bot.h"
#include "meter.h"
#include "raid_level.h"

#include "net/event_ledger.h"
#include "net/loop_transport.h"
#include "net/net_sim.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <map>
#include <memory>
#include <string>
#include <vector>

using namespace net;

namespace {

constexpr uint16_t kRaidPort = 7401;
constexpr int64_t kFrameUs = 1000000 / combat::kTickRate;
constexpr int64_t kPhaseStepUs = 1109;      // client i's frames start i * this (mod a frame) in
constexpr uint64_t kHostCopies = 96;        // the host's last states kept for the byte compare
constexpr uint64_t kWireHeaderBytes = 40;   // a UDP datagram's IPv4 and UDP headers and ENet's, about, a packet
constexpr uint64_t kBlindBuckets = 256;     // the blind window's histogram, in ticks

struct Args {
	std::string poses = "poses";
	std::string level;
	std::string netsim = "80";
	uint64_t ticks = 10800;
	uint32_t seed = 7;
	std::string record;
	bool write_level = false;
	int clients = soak::kPlayers; // net::Bot clients, the roster's first players
	int in_sim_bots = 0;          // in-sim bots after them, from the next whole squad (#1019)
};

int usage() {
	std::fprintf(stderr, "usage: combat_net_soak [--poses dir] [--level repo/relative.json] [--netsim 80|bad|d,j,l] [--ticks N] [--seed S] "
						 "[--record file.json] [--clients N] [--in-sim-bots M]\n       combat_net_soak --write-level [--poses dir]\n"
						 "  1 <= N, and N's squads plus M players at most 20\n");
	return 2;
}

// The first player index of the squad after `clients` players' squads.
int bots_from(int clients) {
	return (clients + soak::kSquadSize - 1) / soak::kSquadSize * soak::kSquadSize;
}

bool parse_args(int argc, char **argv, Args &out) {
	for (int i = 1; i < argc; ++i) {
		const std::string key = argv[i];
		if (key == "--write-level") {
			out.write_level = true;
			continue;
		}
		if (i + 1 >= argc) {
			return false;
		}
		const std::string value = argv[++i];
		char *end = nullptr;
		if (key == "--poses") {
			out.poses = value;
		} else if (key == "--level") {
			out.level = value;
		} else if (key == "--netsim") {
			out.netsim = value;
		} else if (key == "--record") {
			out.record = value;
		} else if (key == "--ticks") {
			out.ticks = std::strtoull(value.c_str(), &end, 10);
			if (*end != '\0' || out.ticks == 0 || out.ticks > 1000000) {
				return false;
			}
		} else if (key == "--clients" || key == "--in-sim-bots") {
			const long n = std::strtol(value.c_str(), &end, 10);
			if (*end != '\0' || n < 0 || n > soak::kPlayers) {
				return false;
			}
			(key == "--clients" ? out.clients : out.in_sim_bots) = static_cast<int>(n);
		} else if (key == "--seed") {
			const unsigned long long seed = std::strtoull(value.c_str(), &end, 10);
			if (*end != '\0' || seed > UINT32_MAX) {
				return false;
			}
			out.seed = static_cast<uint32_t>(seed);
		} else {
			return false;
		}
	}
	return out.clients >= 1 && bots_from(out.clients) + out.in_sim_bots <= soak::kPlayers;
}

double percentile(std::vector<double> v, double q) {
	if (v.empty()) {
		return 0;
	}
	const size_t k = std::min(v.size() - 1, static_cast<size_t>(std::max(1.0, std::ceil(q * double(v.size())))) - 1);
	std::nth_element(v.begin(), v.begin() + static_cast<std::ptrdiff_t>(k), v.end());
	return v[k];
}

double mean(const std::vector<double> &v) {
	double sum = 0;
	for (double x : v) {
		sum += x;
	}
	return v.empty() ? 0 : sum / double(v.size());
}

// One bot and its route: the session behind a meter, behind the latency simulator, on a loop endpoint.
struct Client {
	std::unique_ptr<LoopTransport> wire;
	std::unique_ptr<NetSim> sim;
	std::unique_ptr<soak::Meter> meter;
	std::unique_ptr<EventLedger> ledger;
	std::unique_ptr<Bot> bot;
	int64_t phase_us = 0;
	uint64_t frames = 0;
	std::map<int32_t, uint64_t> seen; // another actor's newest record tick this client has heard of
	uint64_t delivered = 0;           // events the ledger delivered, retracts apart
	uint64_t retracts = 0;
};

struct HostCopy {
	combat::State state;
	combat::RaidState raid;
	combat::DownState down;
	combat::DropsState drops;
	combat::SearchState search;
	combat::BotsState bots;
	combat::ArcherState archer;
	combat::WanderState wander;
};

// What the run gathers.
struct Tally {
	std::vector<double> host_tick_us;   // a tick() call that stepped
	std::vector<double> advance_us;     // a bot's advance
	std::vector<double> window_ticks;   // the prediction window after each advance
	std::vector<double> resim_ticks;    // ticks re-simulated each advance
	std::vector<uint64_t> blind = std::vector<uint64_t>(kBlindBuckets); // ticks between a record's and the present
	uint64_t compared = 0;
	uint64_t differ = 0;
	int64_t first_second = -1; // the first whole second of stepping
	std::vector<int> standing; // by whole second of the clock: the players standing as it began
	size_t snapshot_tick0 = 0;
};

size_t snapshot_bytes(const combat::World &w) {
	ByteWriter bytes;
	encode_snapshot(w.state(), w.raid_state(), w.down_state(), w.drops_state(), w.search_state(), bytes,
			active_storeys(w), active_objectives(w), active_skill_bar(w), &w.bots_state(),
			&w.archer_state(), &w.wander_state(), active_passives(w));
	return bytes.size();
}

// The first sight of each other player's record for a tick: how far the present had gone past it (0: in time).
void sniff(Client &c, Tally &tally, const NetEvent &event) {
	ByteReader r(event.bytes);
	MessageId id = MessageId::kHello;
	TickPacket p;
	if (event.channel != kChannelUnreliable || !read_id(r, id) || id != MessageId::kTick || !decode_tick(r, p)) {
		return;
	}
	const ClientSession &s = c.bot->session();
	const uint64_t shown = s.present_tick() + 1; // the tick this advance takes the present to
	const auto look = [&](const InputRecord &rec) {
		uint64_t &newest = c.seen[rec.actor];
		if (rec.actor == s.local_actor() || rec.tick <= newest) {
			return;
		}
		newest = rec.tick;
		const uint64_t blind = shown > rec.tick ? shown - rec.tick : 0;
		++tally.blind[std::min<uint64_t>(blind, kBlindBuckets - 1)];
	};
	for (const InputRecord &rec : p.records) {
		look(rec);
	}
	for (const InputRecord &rec : p.early) {
		look(rec);
	}
}

struct Rates {
	double mean = 0;
	double worst = 0;
	double wire_mean = 0; // with kWireHeaderBytes a packet
};

// Bytes a second over the whole seconds [from, to) of every meter, in or out; with `full`, only the seconds all
// `players` stood through.
Rates rates(const std::vector<const soak::Meter *> &meters, int64_t from, int64_t to, bool in,
		const std::vector<int> *full = nullptr, int players = soak::kPlayers) {
	Rates out;
	double total = 0;
	double wire = 0;
	double seconds = 0;
	for (const soak::Meter *m : meters) {
		for (int64_t s = std::max<int64_t>(from, 0); s < to && s < static_cast<int64_t>(m->seconds().size()); ++s) {
			if (full && (static_cast<size_t>(s) + 1 >= full->size() || (*full)[static_cast<size_t>(s)] < players || (*full)[static_cast<size_t>(s) + 1] < players)) {
				continue;
			}
			const soak::Second &sec = m->seconds()[static_cast<size_t>(s)];
			const double bytes = double(in ? sec.bytes_in : sec.bytes_out);
			const double packets = double(in ? sec.packets_in : sec.packets_out);
			total += bytes;
			wire += bytes + packets * double(kWireHeaderBytes);
			seconds += 1;
			out.worst = std::max(out.worst, bytes);
		}
	}
	out.mean = seconds > 0 ? total / seconds : 0;
	out.wire_mean = seconds > 0 ? wire / seconds : 0;
	return out;
}

void print_blind(const std::vector<uint64_t> &h) {
	uint64_t n = 0;
	double sum = 0;
	for (size_t k = 0; k < h.size(); ++k) {
		n += h[k];
		sum += double(k) * double(h[k]);
	}
	const auto at = [&](double q) {
		uint64_t want = static_cast<uint64_t>(std::ceil(q * double(n)));
		for (size_t k = 0; k < h.size(); ++k) {
			if (h[k] >= want) {
				return k;
			}
			want -= h[k];
		}
		return h.size() - 1;
	};
	std::printf("blind window: mean %.2f ticks, median %zu, p99 %zu (another player's record: the present's tick "
				"minus its, when first heard; %llu records)\n",
			n ? sum / double(n) : 0.0, at(0.5), at(0.99), static_cast<unsigned long long>(n));
}

int write_level(const Args &args) {
	std::string err;
	combat::World world;
	if (!combat::load_pose_dir(world, args.poses, err)) {
		std::fprintf(stderr, "combat_net_soak: %s\n", err.c_str());
		return 1;
	}
	const std::string path = args.poses + "/../" + soak::kLevelFile;
	std::ofstream out(path, std::ios::binary);
	out << soak::raid_level_json(world.data().arena.gravity);
	if (!out) {
		std::fprintf(stderr, "combat_net_soak: cannot write %s\n", path.c_str());
		return 1;
	}
	std::printf("wrote %s\n", path.c_str());
	return 0;
}

} // namespace

int main(int argc, char **argv) {
	Args args;
	if (!parse_args(argc, argv, args)) {
		return usage();
	}
	if (args.write_level) {
		if (!args.level.empty()) {
			return usage();
		}
		return write_level(args);
	}
	std::string err;
	RaidConfig raid_config;
	ClientConfig client_config;
	EventConfig event_config;
	NetProfiles profiles;
	Roster roster;
	roster.level_file = args.level.empty() ? soak::kLevelFile : args.level;
	const std::string net_json = args.poses + "/net.json";
	if (!load_raid_config(net_json, raid_config, err) || !load_client_config(net_json, client_config, err) ||
			!load_event_config(net_json, event_config, err) || !load_net_profiles(net_json, profiles, err) ||
			!combat::read_pose_dir(args.poses, roster.texts, err) ||
			!combat::read_text_file(args.poses + "/../" + roster.level_file, roster.level, err)) {
		std::fprintf(stderr, "combat_net_soak: %s\n", err.c_str());
		return 1;
	}
	const std::optional<NetSimConfig> profile = NetSim::parse(args.netsim, profiles);
	if (!profile) {
		std::fprintf(stderr, "combat_net_soak: unknown --netsim %s\n", args.netsim.c_str());
		return 2;
	}
	roster.raid_id = 1;
	roster.seed = args.seed;
	soak::add_players(roster);
	{ // #1019: the clients, then the in-sim bots from the next whole squad; the players between them are dropped
		std::vector<RosterPlayer> kept(roster.players.begin(), roster.players.begin() + args.clients);
		for (int i = 0; i < args.in_sim_bots; ++i) {
			RosterPlayer bot = roster.players[static_cast<size_t>(bots_from(args.clients) + i)];
			bot.name = "[BOT] " + bot.name;
			bot.bot = combat::BOT_NORMAL;
			kept.push_back(bot);
		}
		roster.players = std::move(kept);
	}
	const int players = static_cast<int>(roster.players.size());
	if (!args.level.empty()) {
		const auto root = nlohmann::json::parse(roster.level, nullptr, false);
		const auto &level = root.contains("level") ? root.at("level") : root;
		if (!level.contains("player_start") || !level.at("player_start").contains("x") ||
				!level.at("player_start").contains("z")) {
			std::fprintf(stderr, "combat_net_soak: --level requires a player_start with x and z\n");
			return 1;
		}
		const auto &start = level.at("player_start");
		if (!start.at("x").is_number() || !start.at("z").is_number()) {
			std::fprintf(stderr, "combat_net_soak: player_start coordinates must be numbers\n");
			return 1;
		}
		const auto raid = level.find("raid");
		combat::RaidLevelDef entries;
		if (raid != level.end() && raid->contains("squad_starts")) {
			std::string unused_arena;
			if (!combat::load_level_raid_json(entries, nlohmann::json{{"raid", *raid}}.dump(), unused_arena, err)) {
				std::fprintf(stderr, "combat_net_soak: squad starts: %s\n", err.c_str());
				return 1;
			}
		}
		if (entries.squad_starts.empty()) {
			// Legacy custom raids use the lobby's 3 m spawn ring, centred on the selected level.
			for (size_t i = 0; i < roster.players.size(); ++i) {
				const double angle = 2.0 * combat::kPi * i / roster.players.size();
				roster.players[i].spot = combat::SpawnSpot{combat::Real(start.at("x").get<double>() + 3.0 * std::sin(angle)),
						combat::Real(start.at("z").get<double>() + 3.0 * std::cos(angle)), 0};
			}
		} else {
			std::vector<size_t> occupied(entries.squad_starts.size(), 0);
			for (RosterPlayer &player : roster.players) {
				const size_t team = static_cast<size_t>(player.team - 1);
				if (team >= occupied.size() || occupied[team] >= entries.squad_starts[team].size()) {
					std::fprintf(stderr, "combat_net_soak: no seat for team %d\n", player.team);
					return 1;
				}
				const auto &seat = entries.squad_starts[team][occupied[team]++];
				player.spot = combat::SpawnSpot{seat.x, seat.z, seat.yaw_deg};
			}
		}
	}

	VirtualClock clock;
	LoopNetwork network(clock);
	std::unique_ptr<LoopTransport> server_wire = network.endpoint();
	soak::Meter server(*server_wire);
	RaidHost host(server, raid_config);
	if (!server.listen(kRaidPort) || !host.start(roster, err)) {
		std::fprintf(stderr, "combat_net_soak: the host: %s\n", err.c_str());
		return 1;
	}
	host.set_timing(true);
	const int32_t actors = host.world().state().actor_count;
	Tally tally;
	tally.snapshot_tick0 = snapshot_bytes(host.world());

	std::vector<std::unique_ptr<Client>> clients;
	for (int i = 0; i < args.clients; ++i) {
		auto c = std::make_unique<Client>();
		const uint32_t salt = args.seed * 2654435761u + static_cast<uint32_t>(i) + 1u;
		c->wire = network.endpoint();
		c->sim = std::make_unique<NetSim>(*c->wire, *profile, salt);
		c->meter = std::make_unique<soak::Meter>(*c->sim);
		c->ledger = std::make_unique<EventLedger>(event_config);
		c->bot = std::make_unique<Bot>(*c->meter, roster.texts, client_config, *c->ledger, salt);
		c->phase_us = (int64_t{i} * kPhaseStepUs) % kFrameUs;
		Client *raw = c.get();
		c->meter->look = [raw, &tally](const NetEvent &e) { sniff(*raw, tally, e); };
		if (!c->bot->join("loop", kRaidPort, soak::kTicketBase + static_cast<uint64_t>(i))) {
			std::fprintf(stderr, "combat_net_soak: bot %d cannot join\n", i);
			return 1;
		}
		clients.push_back(std::move(c));
	}

	using Steady = std::chrono::steady_clock;
	const auto us_since = [](Steady::time_point t) {
		return std::chrono::duration<double, std::micro>(Steady::now() - t).count();
	};
	std::map<uint64_t, std::unique_ptr<HostCopy>> copies;
	const int64_t limit_us = static_cast<int64_t>(args.ticks + 60 * combat::kTickRate) * kFrameUs;
	const auto wall_start = Steady::now();
	const auto standing = [&] {
		int n = 0;
		for (int p = 0; p < players; ++p) {
			const combat::ActorState &a = host.world().state().actors[p];
			n += a.active != 0 && a.ko == 0 && a.hp > 0 ? 1 : 0;
		}
		return n;
	};
	while (host.world().tick() < args.ticks && !host.ended() && clock.now_us() < limit_us) {
		if (clock.now_us() % 1000000 == 0) {
			tally.standing.push_back(standing());
		}
		const uint64_t before = host.world().tick();
		const auto t0 = Steady::now();
		host.tick();
		if (host.world().tick() != before) {
			tally.host_tick_us.push_back(us_since(t0));
			if (tally.first_second < 0) {
				tally.first_second = clock.now_us() / 1000000 + 1;
			}
			auto copy = std::make_unique<HostCopy>();
			copy->state = host.world().state();
			copy->raid = host.world().raid_state();
			copy->down = host.world().down_state();
			copy->drops = host.world().drops_state();
			copy->search = host.world().search_state();
			copy->bots = host.world().bots_state();
			copy->archer = host.world().archer_state();
			copy->wander = host.world().wander_state();
			copies[host.world().tick()] = std::move(copy);
			while (copies.size() > kHostCopies) {
				copies.erase(copies.begin());
			}
		}
		for (auto &c : clients) {
			if (clock.now_us() < c->phase_us + static_cast<int64_t>(c->frames) * kFrameUs ||
					c->bot->session().dropped()) {
				continue;
			}
			++c->frames;
			const auto t1 = Steady::now();
			c->bot->advance();
			const double cost = us_since(t1);
			const ClientSession &s = c->bot->session();
			for (const DeliveredEvent &e : c->ledger->drain()) {
				(e.retract ? c->retracts : c->delivered) += 1;
			}
			if (!s.ready() || s.present_tick() == 0) {
				continue;
			}
			tally.advance_us.push_back(cost);
			tally.window_ticks.push_back(double(s.stats().window_ticks));
			tally.resim_ticks.push_back(double(s.stats().resimulated_ticks));
			const auto it = copies.find(s.confirmed_tick());
			if (it != copies.end()) {
				++tally.compared;
				const bool same =
						std::memcmp(&s.confirmed_world().state(), &it->second->state, sizeof(combat::State)) == 0 &&
						std::memcmp(&s.confirmed_world().raid_state(), &it->second->raid, sizeof(combat::RaidState)) == 0 &&
						std::memcmp(&s.confirmed_world().down_state(), &it->second->down, sizeof(combat::DownState)) == 0 &&
						std::memcmp(&s.confirmed_world().drops_state(), &it->second->drops, sizeof(combat::DropsState)) == 0 &&
						std::memcmp(&s.confirmed_world().search_state(), &it->second->search, sizeof(combat::SearchState)) == 0 &&
						std::memcmp(&s.confirmed_world().bots_state(), &it->second->bots, sizeof(combat::BotsState)) == 0 &&
						std::memcmp(&s.confirmed_world().archer_state(), &it->second->archer, sizeof(combat::ArcherState)) == 0 &&
						std::memcmp(&s.confirmed_world().wander_state(), &it->second->wander, sizeof(combat::WanderState)) == 0;
				tally.differ += same ? 0 : 1;
			}
		}
		clock.advance_ms(1);
	}
	const double wall_s = us_since(wall_start) / 1e6;

	// ---- The report. ----
	const uint64_t ticks = host.world().tick();
	const int64_t last_second = clock.now_us() / 1000000; // whole seconds only
	uint64_t mismatches = 0, joined = 0, live = 0, late = 0, dropped = 0, delivered = 0, retracts = 0;
	uint64_t takes = 0, tears = 0, stalls = 0, resyncs = 0;
	std::vector<const soak::Meter *> meters;
	for (const auto &c : clients) {
		const ClientSession &s = c->bot->session();
		mismatches += s.counters().mismatches;
		joined += s.ready() ? 1 : 0;
		const int32_t a = s.local_actor();
		live += a >= 0 && a < combat::kMaxActors && host.world().state().actors[a].ko == 0 &&
						host.world().state().actors[a].hp > 0
				? 1
				: 0;
		late += s.stats().late_inputs;
		dropped += s.stats().dropped_inputs;
		delivered += c->delivered;
		retracts += c->retracts;
		takes += c->bot->takes();
		tears += c->bot->tears();
		stalls += s.stats().stalls;
		resyncs += s.counters().resyncs;
		meters.push_back(c->meter.get());
	}
	std::vector<double> step, hash, packets, total;
	for (const StepCost &cost : host.take_step_costs()) {
		step.push_back(double(cost.step_ns) / 1000);
		hash.push_back(double(cost.hash_ns) / 1000);
		packets.push_back(double(cost.packets_ns) / 1000);
		total.push_back(double(cost.step_ns + cost.hash_ns + cost.packets_ns) / 1000);
	}
	const Rates down = rates(meters, tally.first_second, last_second, true);
	const Rates up = rates(meters, tally.first_second, last_second, false);
	const Rates server_out = rates({&server}, tally.first_second, last_second, false);
	const Rates server_in = rates({&server}, tally.first_second, last_second, true);
	const RaidCounters &hc = host.counters();
	tally.standing.push_back(standing()); // the end closes the last whole second
	const Rates full_down = rates(meters, tally.first_second, last_second, true, &tally.standing, players);
	const Rates full_up = rates(meters, tally.first_second, last_second, false, &tally.standing, players);
	const Rates full_out = rates({&server}, tally.first_second, last_second, false, &tally.standing, players);
	int64_t full_seconds = 0;
	for (int64_t s = std::max<int64_t>(tally.first_second, 0); s < last_second; ++s) {
		const size_t at = static_cast<size_t>(s);
		full_seconds += at + 1 < tally.standing.size() && tally.standing[at] == players &&
						tally.standing[at + 1] == players
				? 1
				: 0;
	}

	if (args.in_sim_bots > 0) {
		std::printf("soak: %d in-sim bots (Normal) beside the %d clients, from player %d on\n", args.in_sim_bots,
				args.clients, bots_from(args.clients));
	}
	std::printf("soak: netsim %s, seed %u: %d bots in %d squads, %d actors at tick 0, %llu ticks stepped in %.1f s "
				"(%llu bots joined, %llu standing at the end; %llu takes, %llu tears tried)\n",
			args.netsim.c_str(), args.seed, args.clients, (args.clients + soak::kSquadSize - 1) / soak::kSquadSize,
			actors, static_cast<unsigned long long>(ticks),
			wall_s, static_cast<unsigned long long>(joined), static_cast<unsigned long long>(live),
			static_cast<unsigned long long>(takes), static_cast<unsigned long long>(tears));
	std::printf("down a client: mean %.0f B/s (%.0f with UDP, IP and ENet headers), worst second %.0f B/s\n", down.mean,
			down.wire_mean, down.worst);
	std::printf("up a client: mean %.0f B/s (%.0f with headers), worst second %.0f B/s\n", up.mean, up.wire_mean,
			up.worst);
	std::printf("server: out %.0f B/s mean (%.0f with headers), worst second %.0f; in %.0f B/s mean (%.0f with "
				"headers), worst second %.0f\n",
			server_out.mean, server_out.wire_mean, server_out.worst, server_in.mean, server_in.wire_mean,
			server_in.worst);
	std::printf("standing every 30 s:");
	for (size_t at = 0; at < tally.standing.size(); at += 30) {
		std::printf(" %d", tally.standing[at]);
	}
	std::printf("\nall %d standing (%lld s): down a client mean %.0f B/s (%.0f with headers), worst second %.0f; up mean "
				"%.0f (%.0f with headers); server out mean %.0f B/s (%.0f with headers), worst second %.0f\n",
			players, static_cast<long long>(full_seconds), full_down.mean, full_down.wire_mean, full_down.worst,
			full_up.mean, full_up.wire_mean, full_out.mean, full_out.wire_mean, full_out.worst);
	std::printf("tick packet: mean %.0f B, largest %llu B (%llu sent)\n",
			server.unreliable_out ? double(server.unreliable_out_bytes) / double(server.unreliable_out) : 0.0,
			static_cast<unsigned long long>(server.largest_unreliable_out),
			static_cast<unsigned long long>(server.unreliable_out));
	std::printf("snapshot: %zu B at tick 0, %zu B at tick %llu; %llu sent, joins and resyncs (%llu B)\n", tally.snapshot_tick0,
			snapshot_bytes(host.world()), static_cast<unsigned long long>(ticks),
			static_cast<unsigned long long>(hc.snapshots), static_cast<unsigned long long>(hc.snapshot_bytes));
	print_blind(tally.blind);
	std::printf("prediction window: mean %.2f ticks, median %.0f, p99 %.0f, max %.0f; re-simulated an advance: mean %.2f "
				"ticks; %llu stalls, %llu resyncs\n",
			mean(tally.window_ticks), percentile(tally.window_ticks, 0.5), percentile(tally.window_ticks, 0.99),
			percentile(tally.window_ticks, 1.0), mean(tally.resim_ticks), static_cast<unsigned long long>(stalls),
			static_cast<unsigned long long>(resyncs));
	std::printf("host us a tick: step median %.1f p99 %.1f; hash median %.1f p99 %.1f; packets median %.1f p99 %.1f; "
				"all three median %.1f p99 %.1f; tick() median %.1f p99 %.1f\n",
			percentile(step, 0.5), percentile(step, 0.99), percentile(hash, 0.5), percentile(hash, 0.99),
			percentile(packets, 0.5), percentile(packets, 0.99), percentile(total, 0.5), percentile(total, 0.99),
			percentile(tally.host_tick_us, 0.5), percentile(tally.host_tick_us, 0.99));
	std::printf("bot us an advance: median %.1f, p99 %.1f, mean %.1f (%zu advances)\n", percentile(tally.advance_us, 0.5),
			percentile(tally.advance_us, 0.99), mean(tally.advance_us), tally.advance_us.size());
	std::printf("inputs: %llu late (%llu kept, %llu dropped at the host), %llu dropped; %llu re-sent copies\n",
			static_cast<unsigned long long>(late), static_cast<unsigned long long>(hc.late_kept),
			static_cast<unsigned long long>(hc.late_dropped), static_cast<unsigned long long>(dropped),
			static_cast<unsigned long long>(hc.duplicates));
	std::printf("events: %llu delivered, %llu retracts, %.2f retracts per 1,000\n",
			static_cast<unsigned long long>(delivered), static_cast<unsigned long long>(retracts),
			delivered ? 1000.0 * double(retracts) / double(delivered) : 0.0);
	std::printf("byte compare: %llu confirmed states compared, %llu differ\n",
			static_cast<unsigned long long>(tally.compared), static_cast<unsigned long long>(tally.differ));
	std::printf("mismatches: %llu\n", static_cast<unsigned long long>(mismatches));

	if (!args.record.empty()) {
		std::string script;
		const bool written = host.recording_script(script, err);
		// The host's notes line names the raid process; this one names the soak and how to make it again.
		const size_t notes = script.find("  \"notes\": ");
		const size_t notes_end = script.find('\n', notes);
		if (!written || notes == std::string::npos || notes_end == std::string::npos) {
			std::fprintf(stderr, "combat_net_soak: the recording: %s\n", written ? "no notes line" : err.c_str());
			return 1;
		}
		{
			const bool all = args.clients == soak::kPlayers && args.in_sim_bots == 0; // the committed recording's
			const std::string flags = all ? "" : " --clients " + std::to_string(args.clients) + " --in-sim-bots " + std::to_string(args.in_sim_bots);
			const std::string who = all ? "20 bots in 5 squads"
										: std::to_string(args.clients) + " bots and " + std::to_string(args.in_sim_bots) +
							" in-sim bots";
			const std::string text = "The soak's recording (#682, combat_net_soak; make net-soak SOAK_TICKS=" +
					std::to_string(ticks) + " SOAK_ARGS=\"--record " + args.record + flags + "\", netsim " +
					args.netsim + ", seed " + std::to_string(args.seed) + "): " + who + " and " + std::to_string(soak::kGrunts) + " grunts, " +
					std::to_string(ticks) + " ticks. Generated, never edited by hand. Actor i is player i.";
			script.replace(notes, notes_end - notes, "  \"notes\": " + nlohmann::json(text).dump() + ",");
		}
		std::ofstream out(args.record, std::ios::binary);
		if (!(out << script)) {
			std::fprintf(stderr, "combat_net_soak: the recording: cannot write %s\n", args.record.c_str());
			return 1;
		}
		std::printf("recording: %s, %llu ticks, checksum %s\n", args.record.c_str(),
				static_cast<unsigned long long>(ticks), combat::checksum_hex(host.world().checksum()).c_str());
	}
	const bool ran = ticks >= args.ticks || host.ended();
	return joined == clients.size() && ran && mismatches == 0 && tally.differ == 0 && tally.compared > 0 ? 0 : 1;
}
