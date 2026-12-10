// Macro-raid concurrency load soak (Epic 10, #24):
// Simulates 8-10+ simultaneous 12-15 player raids (120+ concurrent players/bots across Solos & Trios)
// on macro maps with server-side LOS culling active, reporting 60 Hz tick duration percentiles
// (p50, p95 < 16.67ms, p99), CPU usage, RSS memory, and culling throughput.
#include "combat/phase1_contract.h"
#include "combat/command.h"
#include "combat/raid.h"

#include "net/loop_transport.h"
#include "net/los_culling.h"
#include "net/protocol.h"
#include "net/raid_host.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <memory>
#include <string>
#include <sys/resource.h>
#include <thread>
#include <vector>

using namespace net;

namespace {

constexpr int64_t kFrameUs = 1000000 / combat::kTickRate;
constexpr double kBudgetMs = 1000.0 / double(combat::kTickRate); // 16.6667 ms

struct Args {
	std::string poses = "poses";
	int raids = 10;
	uint64_t ticks = 600;
	int threads = 0; // 0 = match raids
	int peers_per_raid = 8;
	uint32_t seed = 42;
	bool los_culling = true;
	bool json_output = false;
};

int usage() {
	std::fprintf(stderr,
			"usage: combat_multi_soak [--poses dir] [--raids N] [--ticks T] [--threads K]\n"
			"                         [--peers-per-raid P] [--seed S] [--los-culling|--no-los-culling] [--json]\n");
	return 2;
}

bool parse_int(const char *s, int lo, int hi, int &out) {
	char *end = nullptr;
	const long v = std::strtol(s, &end, 10);
	if (*s == '\0' || *end != '\0' || v < lo || v > hi) {
		return false;
	}
	out = static_cast<int>(v);
	return true;
}

bool parse_args(int argc, char **argv, Args &out) {
	for (int i = 1; i < argc; ++i) {
		const std::string key = argv[i];
		if (key == "--los-culling") {
			out.los_culling = true;
			continue;
		}
		if (key == "--no-los-culling") {
			out.los_culling = false;
			continue;
		}
		if (key == "--json") {
			out.json_output = true;
			continue;
		}
		if (i + 1 >= argc) {
			return false;
		}
		const char *val = argv[++i];
		if (key == "--poses") {
			out.poses = val;
		} else if (key == "--raids") {
			if (!parse_int(val, 1, 64, out.raids)) return false;
		} else if (key == "--ticks") {
			int t = 0;
			if (!parse_int(val, 10, 200000, t)) return false;
			out.ticks = static_cast<uint64_t>(t);
		} else if (key == "--threads") {
			if (!parse_int(val, 1, 64, out.threads)) return false;
		} else if (key == "--peers-per-raid") {
			if (!parse_int(val, 1, combat::phase1::kSolosPlayers, out.peers_per_raid)) return false;
		} else if (key == "--seed") {
			char *end = nullptr;
			const unsigned long long s = std::strtoull(val, &end, 10);
			if (*val == '\0' || *end != '\0' || s > UINT32_MAX) return false;
			out.seed = static_cast<uint32_t>(s);
		} else {
			return false;
		}
	}
	if (out.threads <= 0) {
		out.threads = out.raids;
	}
	return true;
}

struct SnapshotScratch {
	combat::State state{};
	combat::RaidState raid{};
	combat::DownState down{};
	combat::DropsState drops{};
	combat::SearchState search{};
	combat::BotsState bots{};
	combat::ArcherState archer{};
	combat::WanderState wander{};
	combat::PassiveState passives{};
	combat::StatusState statuses{};
};

struct SoakPeer {
	std::unique_ptr<LoopTransport> wire;
	PeerId server_peer = kNoPeer;
	int actor = -1;
	uint64_t ticket = 0;
	bool joined = false;
	bool has_snapshot = false;
	bool loaded_sent = false;
	uint64_t newest_confirmed = 0;
	uint64_t tick_packets = 0;
	uint64_t snapshots = 0;
	uint64_t bad_packets = 0;
	uint64_t wrong_culled_flags = 0;
	uint64_t bytes_in = 0;

	void send_join() {
		ByteWriter w;
		encode_join(ticket, w);
		wire->send(server_peer, kChannelReliable, w.data());
	}

	void send_loaded() {
		if (loaded_sent || !joined || !has_snapshot) {
			return;
		}
		ByteWriter w;
		write_id(w, MessageId::kLoaded);
		if (wire->send(server_peer, kChannelReliable, w.data())) {
			loaded_sent = true;
		}
	}

	void send_input(uint64_t tick, uint32_t rng) {
		InputRecord rec;
		rec.tick = tick;
		rec.actor = actor;
		const float angle = float((rng % 360) * 0.01745329);
		quantise(rec, std::cos(angle) * 0.8f, std::sin(angle) * 0.8f, angle, 0.0f);
		if ((tick % 45) == static_cast<uint64_t>(actor % 17)) {
			rec.commands |= (1u << combat::CMD_LIGHT);
		} else if ((tick % 120) == static_cast<uint64_t>(actor % 23)) {
			rec.commands |= (1u << combat::CMD_DODGE_BACK);
		}
		InputsPacket pkt;
		pkt.ack = newest_confirmed;
		pkt.records.push_back(rec);
		ByteWriter w;
		if (encode_inputs_packet(pkt, w)) {
			wire->send(server_peer, kChannelUnreliable, w.data());
		}
	}

	void pump(bool expected_culled, SnapshotScratch &sc) {
		std::vector<NetEvent> events;
		wire->poll(events);
		for (const NetEvent &ev : events) {
			if (ev.kind == NetEvent::Kind::kConnected) {
				send_join();
				continue;
			}
			if (ev.kind != NetEvent::Kind::kPacket) {
				continue;
			}
			bytes_in += ev.bytes.size();
			ByteReader r(ev.bytes);
			MessageId id = MessageId::kHello;
			if (!read_id(r, id)) {
				++bad_packets;
				continue;
			}
			if (id == MessageId::kJoined) {
				RaidHello h;
				if (!decode_raid_hello(r, h)) {
					++bad_packets;
					continue;
				}
				actor = h.actor;
				joined = true;
			} else if (id == MessageId::kSnapshot) {
				if (!decode_snapshot(r, sc.state, sc.raid, sc.down, sc.drops, sc.search, nullptr, nullptr, nullptr,
							&sc.bots, &sc.archer, &sc.wander, &sc.passives, &sc.statuses) ||
						!r.done()) {
					++bad_packets;
					continue;
				}
				newest_confirmed = std::max(newest_confirmed, sc.state.tick);
				has_snapshot = true;
				++snapshots;
			} else if (id == MessageId::kTick) {
				TickPacket p;
				if (!decode_tick(r, p)) {
					++bad_packets;
					continue;
				}
				if (p.culled_view != expected_culled) {
					++wrong_culled_flags;
				}
				newest_confirmed = std::max(newest_confirmed, p.confirmed_through);
				++tick_packets;
			}
		}
		send_loaded();
	}
};

struct MapTemplate {
	std::string path;
	std::string level_json;
	std::vector<std::vector<combat::SpawnSpot>> squad_starts;
	std::vector<combat::SpawnSpot> solo_starts;
};

bool load_map_template(const std::string &repo_root, const std::string &rel_path, MapTemplate &out, std::string &err) {
	out.path = rel_path;
	if (!combat::read_text_file(repo_root + "/" + rel_path, out.level_json, err)) {
		return false;
	}
	const nlohmann::json doc = nlohmann::json::parse(out.level_json, nullptr, false);
	const auto raid = doc.is_object() ? doc.find("raid") : doc.end();
	if (doc.is_discarded() || raid == doc.end() || !raid->contains("squad_starts")) {
		err = rel_path + ": missing raid.squad_starts";
		return false;
	}
	for (const auto &sq : raid->at("squad_starts")) {
		std::vector<combat::SpawnSpot> seats;
		for (const auto &pt : sq) {
			seats.push_back(combat::SpawnSpot{
					pt.at("x").get<combat::Real>(),
					pt.at("z").get<combat::Real>(),
					pt.value("yaw_deg", combat::Real(0)),
			});
		}
		out.squad_starts.push_back(std::move(seats));
	}
	if (raid->contains("solo_starts") && raid->at("solo_starts").is_array()) {
		for (const auto &pt : raid->at("solo_starts")) {
			if (pt.is_object() && pt.contains("x") && pt.contains("z")) {
				out.solo_starts.push_back(combat::SpawnSpot{
						pt.at("x").get<combat::Real>(),
						pt.at("z").get<combat::Real>(),
						pt.value("yaw_deg", combat::Real(0)),
				});
			}
		}
	}
	if (out.squad_starts.empty()) {
		err = rel_path + ": raid.squad_starts is empty";
		return false;
	}
	return true;
}

struct RaidResult {
	bool ok = false;
	bool is_solo = false;
	int player_count = 0;
	int total_actors = 0;
	uint64_t ticks_stepped = 0;
	uint64_t tick_packets = 0;
	uint64_t snapshots = 0;
	uint64_t reveal_snapshots = 0;
	uint64_t culled_records = 0;
	uint64_t bad_packets = 0;
	uint64_t wrong_culled_flags = 0;
	uint64_t bytes_in = 0;
	std::vector<double> tick_ms;
	std::vector<double> sim_ms;
	std::vector<double> los_net_ms;
	std::string error;
};

struct BarrierGuard {
	std::atomic<int> &counter;
	bool signaled = false;
	~BarrierGuard() { signal(); }
	void signal() {
		if (!signaled) {
			signaled = true;
			counter.fetch_add(1, std::memory_order_release);
		}
	}
};

RaidResult run_single_raid(int raid_idx, const Args &args, const combat::PoseTexts &texts,
		const RaidConfig &base_cfg, const MapTemplate &map, std::atomic<int> &ready_barrier, int barrier_target) {
	BarrierGuard barrier_guard{ready_barrier};
	RaidResult res;
	res.is_solo = (raid_idx % 2 == 0);
	const int players = res.is_solo
			? combat::phase1::kSolosPlayers
			: combat::phase1::kTriosMaxSquads * combat::phase1::kTriosSquadSize; // 12 Solos, 15 Trios
	res.player_count = players;

	static constexpr const char *kClasses[] = {"player", "z_archer", "wizard"};
	Roster roster;
	roster.raid_id = static_cast<uint32_t>(raid_idx + 1);
	roster.seed = args.seed + static_cast<uint32_t>(raid_idx * 97);
	roster.level = map.level_json;
	roster.level_file = map.path;
	roster.texts = texts;

	const int peers_count = std::min(args.peers_per_raid, players);
	std::vector<size_t> seat_cursor(map.squad_starts.size(), 0);
	for (int p = 0; p < players; ++p) {
		const int team = res.is_solo ? (p % combat::kMaxSquad) + 1
									 : (p / combat::phase1::kTriosSquadSize) + 1;
		const size_t t_idx = static_cast<size_t>(team - 1);
		combat::SpawnSpot spot{};
		if (res.is_solo && !map.solo_starts.empty()) {
			spot = map.solo_starts[static_cast<size_t>(p) % map.solo_starts.size()];
		} else {
			const size_t s_idx = t_idx % map.squad_starts.size();
			const auto &seats = map.squad_starts[s_idx];
			spot = seats[seat_cursor[s_idx]++ % seats.size()];
		}

		RosterPlayer rp;
		rp.name = "r" + std::to_string(raid_idx) + "_p" + std::to_string(p);
		rp.team = team;
		rp.ticket = 10000ULL + static_cast<uint64_t>(raid_idx) * 100ULL + static_cast<uint64_t>(p);
		rp.kind = kClasses[p % 3];
		rp.spot = spot;
		if (p >= peers_count) {
			rp.bot = combat::BOT_NORMAL;
			rp.kit = true;
		}
		roster.players.push_back(std::move(rp));
	}

	VirtualClock clock;
	LoopNetwork net_loop(clock);
	std::unique_ptr<LoopTransport> server_wire = net_loop.endpoint();
	RaidConfig cfg = base_cfg;
	cfg.los_culling = args.los_culling;

	RaidHost host(*server_wire, cfg);
	LosCullingConfig los_cfg = host.los_culling_config();
	los_cfg.solo_ffa = res.is_solo;
	host.set_los_culling_config(los_cfg);

	const uint16_t port = static_cast<uint16_t>(7500 + raid_idx);
	if (!server_wire->listen(port) || !host.start(roster, res.error)) {
		return res;
	}
	host.set_timing(true);
	res.total_actors = host.world().state().actor_count;

	std::vector<SoakPeer> peers(static_cast<size_t>(peers_count));
	auto scratch = std::make_unique<SnapshotScratch>();
	for (int i = 0; i < peers_count; ++i) {
		peers[static_cast<size_t>(i)].wire = net_loop.endpoint();
		peers[static_cast<size_t>(i)].ticket = roster.players[static_cast<size_t>(i)].ticket;
		peers[static_cast<size_t>(i)].server_peer = peers[static_cast<size_t>(i)].wire->connect("loop", port);
		if (peers[static_cast<size_t>(i)].server_peer == kNoPeer) {
			res.error = "peer connect failed";
			return res;
		}
	}

	for (int i = 0; i < 30 && !host.stepping(); ++i) {
		clock.advance_us(kFrameUs);
		host.tick();
		for (SoakPeer &sp : peers) {
			sp.pump(args.los_culling, *scratch);
		}
	}
	if (!host.stepping()) {
		res.error = "host failed to enter stepping state";
		return res;
	}

	// Synchronize start across worker threads so concurrent raids contend simultaneously on real CPU cores.
	barrier_guard.signal();
	while (ready_barrier.load(std::memory_order_acquire) < barrier_target) {
		std::this_thread::yield();
	}

	res.tick_ms.reserve(static_cast<size_t>(args.ticks));
	res.sim_ms.reserve(static_cast<size_t>(args.ticks));
	res.los_net_ms.reserve(static_cast<size_t>(args.ticks));

	uint32_t rng = roster.seed ^ 0x9e3779b9u;
	for (uint64_t step = 0; step < args.ticks && !host.ended(); ++step) {
		const uint64_t next_tick = host.world().tick() + 1;
		for (SoakPeer &sp : peers) {
			rng ^= rng << 13;
			rng ^= rng >> 17;
			rng ^= rng << 5;
			sp.send_input(next_tick + 1, rng);
		}
		clock.advance_us(kFrameUs);
		host.tick();
		for (SoakPeer &sp : peers) {
			sp.pump(args.los_culling, *scratch);
		}
		for (const StepCost &cost : host.take_step_costs()) {
			const double sim = double(cost.step_ns + cost.hash_ns) / 1e6;
			const double net_los = double(cost.packets_ns) / 1e6;
			res.sim_ms.push_back(sim);
			res.los_net_ms.push_back(net_los);
			res.tick_ms.push_back(sim + net_los);
		}
		++res.ticks_stepped;
	}

	const RaidCounters &hc = host.counters();
	res.reveal_snapshots = hc.reveal_snapshots;
	res.culled_records = hc.culled_records;
	res.bad_packets = hc.bad_packets;
	for (const SoakPeer &sp : peers) {
		if (!sp.joined || !sp.has_snapshot) {
			res.error = "peer failed join/snapshot handshake";
			return res;
		}
		res.tick_packets += sp.tick_packets;
		res.snapshots += sp.snapshots;
		res.bad_packets += sp.bad_packets;
		res.wrong_culled_flags += sp.wrong_culled_flags;
		res.bytes_in += sp.bytes_in;
	}
	res.ok = (res.bad_packets == 0 && res.wrong_culled_flags == 0 && !res.tick_ms.empty());
	return res;
}

double percentile(std::vector<double> v, double q) {
	if (v.empty()) return 0.0;
	const size_t k = std::min(v.size() - 1, static_cast<size_t>(std::max(1.0, std::ceil(q * double(v.size())))) - 1);
	std::nth_element(v.begin(), v.begin() + static_cast<std::ptrdiff_t>(k), v.end());
	return v[k];
}

double read_rss_mb(const char *field) {
	std::ifstream f("/proc/self/status");
	std::string line;
	const std::string prefix = std::string(field) + ":";
	while (std::getline(f, line)) {
		if (line.rfind(prefix, 0) == 0) {
			long kb = 0;
			if (std::sscanf(line.c_str() + prefix.size(), "%ld", &kb) == 1) {
				return double(kb) / 1024.0;
			}
		}
	}
	return 0.0;
}

} // namespace

int main(int argc, char **argv) {
	Args args;
	if (!parse_args(argc, argv, args)) {
		return usage();
	}
	const std::string repo_root = args.poses + "/..";
	combat::PoseTexts texts;
	RaidConfig raid_cfg;
	MapTemplate valley;
	MapTemplate reaches;
	std::string err;
	if (!combat::read_pose_dir(args.poses, texts, err) ||
			!load_raid_config(args.poses + "/net.json", raid_cfg, err) ||
			!load_map_template(repo_root, "web/public/maps/rupture_valley.arena.json", valley, err) ||
			!load_map_template(repo_root, "web/public/maps/rupture_reaches.arena.json", reaches, err)) {
		std::fprintf(stderr, "combat_multi_soak: %s\n", err.c_str());
		return 1;
	}

	const auto wall_start = std::chrono::steady_clock::now();
	std::vector<RaidResult> results(static_cast<size_t>(args.raids));
	std::atomic<int> ready_barrier{0};
	std::atomic<int> next_raid{0};

	const int worker_count = std::min(args.threads, args.raids);
	std::vector<std::thread> workers;
	workers.reserve(static_cast<size_t>(worker_count));
	for (int t = 0; t < worker_count; ++t) {
		workers.emplace_back([&]() {
			while (true) {
				const int idx = next_raid.fetch_add(1, std::memory_order_relaxed);
				if (idx >= args.raids) break;
				const MapTemplate &map = (idx % 2 == 0) ? valley : reaches;
				results[static_cast<size_t>(idx)] =
						run_single_raid(idx, args, texts, raid_cfg, map, ready_barrier, worker_count);
			}
		});
	}
	for (std::thread &th : workers) {
		th.join();
	}
	const double wall_s = std::chrono::duration<double>(std::chrono::steady_clock::now() - wall_start).count();

	struct rusage ru{};
	::getrusage(RUSAGE_SELF, &ru);
	const double cpu_user_s = double(ru.ru_utime.tv_sec) + double(ru.ru_utime.tv_usec) / 1e6;
	const double cpu_sys_s = double(ru.ru_stime.tv_sec) + double(ru.ru_stime.tv_usec) / 1e6;
	const double rss_mb = read_rss_mb("VmRSS");
	const double peak_rss_mb = read_rss_mb("VmHWM");

	std::vector<double> all_tick_ms;
	std::vector<double> all_sim_ms;
	std::vector<double> all_los_net_ms;
	int solos = 0, trios = 0, total_players = 0, total_actors = 0;
	uint64_t total_ticks = 0, tick_packets = 0, snapshots = 0, reveal_snaps = 0, culled_recs = 0;
	uint64_t bad_packets = 0, wrong_flags = 0, bytes_in = 0;
	bool all_ok = true;

	for (size_t i = 0; i < results.size(); ++i) {
		const RaidResult &r = results[i];
		if (!r.ok) {
			all_ok = false;
			std::fprintf(stderr, "combat_multi_soak: raid %zu failed: %s\n", i, r.error.c_str());
		}
		if (r.is_solo) ++solos;
		else ++trios;
		total_players += r.player_count;
		total_actors += r.total_actors;
		total_ticks += r.ticks_stepped;
		tick_packets += r.tick_packets;
		snapshots += r.snapshots;
		reveal_snaps += r.reveal_snapshots;
		culled_recs += r.culled_records;
		bad_packets += r.bad_packets;
		wrong_flags += r.wrong_culled_flags;
		bytes_in += r.bytes_in;
		all_tick_ms.insert(all_tick_ms.end(), r.tick_ms.begin(), r.tick_ms.end());
		all_sim_ms.insert(all_sim_ms.end(), r.sim_ms.begin(), r.sim_ms.end());
		all_los_net_ms.insert(all_los_net_ms.end(), r.los_net_ms.begin(), r.los_net_ms.end());
	}

	const double p50 = percentile(all_tick_ms, 0.50);
	const double p95 = percentile(all_tick_ms, 0.95);
	const double p99 = percentile(all_tick_ms, 0.99);
	const double max_ms = all_tick_ms.empty() ? 0.0 : *std::max_element(all_tick_ms.begin(), all_tick_ms.end());
	const double sim_p95 = percentile(all_sim_ms, 0.95);
	const double los_p95 = percentile(all_los_net_ms, 0.95);
	const bool within_budget = p95 < kBudgetMs;
	const bool culling_active = !args.los_culling || culled_recs > 0;
	const bool passed = all_ok && within_budget && culling_active && bad_packets == 0 && wrong_flags == 0;

	if (args.json_output) {
		const nlohmann::json summary{
				{"passed", passed},
				{"raids", args.raids},
				{"solosRaids", solos},
				{"triosRaids", trios},
				{"losCulling", args.los_culling},
				{"concurrentPlayers", total_players},
				{"totalActors", total_actors},
				{"totalTicksStepped", total_ticks},
				{"wallSec", wall_s},
				{"cpuUserSec", cpu_user_s},
				{"cpuSysSec", cpu_sys_s},
				{"rssMb", rss_mb},
				{"peakRssMb", peak_rss_mb},
				{"tickMs", {{"p50", p50}, {"p95", p95}, {"p99", p99}, {"max", max_ms}, {"budgetMs", kBudgetMs}}},
				{"simP95Ms", sim_p95},
				{"losNetP95Ms", los_p95},
				{"tickPackets", tick_packets},
				{"snapshots", snapshots},
				{"revealSnapshots", reveal_snaps},
				{"culledRecords", culled_recs},
				{"badPackets", bad_packets},
				{"wrongCulledFlags", wrong_flags},
				{"bytesDelivered", bytes_in},
		};
		std::printf("%s\n", summary.dump().c_str());
	} else {
		std::printf(
				"combat_multi_soak: raids=%d (solos=%d trios=%d) players=%d actors=%d ticks=%llu los_culling=%s\n"
				"  tick duration (ms): p50=%.3f p95=%.3f (budget < %.2f) p99=%.3f max=%.3f | sim_p95=%.3f los_net_p95=%.3f\n"
				"  resources: wall=%.2fs cpu_user=%.2fs cpu_sys=%.2fs rss=%.1fMB peak_rss=%.1fMB\n"
				"  network/LOS: tick_pkts=%llu snapshots=%llu reveal_snaps=%llu culled_records=%llu bad=%llu wrong_flags=%llu\n"
				"  result: %s\n",
				args.raids, solos, trios, total_players, total_actors, static_cast<unsigned long long>(total_ticks),
				args.los_culling ? "on" : "off", p50, p95, kBudgetMs, p99, max_ms, sim_p95, los_p95, wall_s,
				cpu_user_s, cpu_sys_s, rss_mb, peak_rss_mb, static_cast<unsigned long long>(tick_packets),
				static_cast<unsigned long long>(snapshots), static_cast<unsigned long long>(reveal_snaps),
				static_cast<unsigned long long>(culled_recs), static_cast<unsigned long long>(bad_packets),
				static_cast<unsigned long long>(wrong_flags), passed ? "PASS" : "FAIL");
	}
	return passed ? 0 : 1;
}
