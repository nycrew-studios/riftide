// Sim benchmark (#583, docs/architecture.md, Phase 1 part 0): microseconds a tick at N actors.
//   combat_bench [--actors N] [--rooms R] [--ticks T] [--seed S] [--poses DIR] [--json]
// Generates its own level (no Godot): R rooms on a grid of 48 m cells, each with a rock outline open to its
// neighbours (about 40 wall segments) and 6 pillars. One player per 8 actors, the rest grunts spread over the
// rooms, every grunt awake and hunting the player nearest it. The players play a fixed seeded pattern (walk,
// a light chain, a dodge), so the same arguments do the same work and end on the same checksum.
// Prints two lines (or, with --json, the same numbers as one JSON object):
//   bench: N actors, R rooms, T ticks: step median X us, p99 Y us; snapshot copy Z us; checksum W us; state B bytes;
//   build <type>; final checksum <hex>
//   paths (a tick, mean | over the slowest 1 % of ticks): straight lines, searches (by trigger: no plan, slot,
//   reached), room searches, area cells, cells visited, unreached searches, waypoint-walk lines; most
//   searches on one tick
//   rebuild (#622, docs/architecture-online.md section 5): the step mean, and every window of kRebuildTicks
//   consecutive steps summed (mean, median, p99 in ms): what a client pays to re-simulate them
// The path counters (#622, combat/path_stats.h) are the sim's own, per step: where the searches' time goes.
// Timing lives here only, never in combat_core/src.
#include "combat/command.h"
#include "combat/path_stats.h"
#include "combat/replay.h"
#include "combat/world.h"

#include "bench_level.h"
#include "repo_dir.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

#ifndef COMBAT_BUILD_TYPE
#define COMBAT_BUILD_TYPE "unknown"
#endif

namespace {

using namespace bench_level;

constexpr int kActorsPerPlayer = 8;
constexpr int kCycle = 240;           // a player's input pattern, in ticks
constexpr int kRepeats = 2000;        // snapshot and checksum timings: the mean over this many
constexpr int kRebuildTicks = 8;      // the predicted world's rebuild at 80 ms (docs/architecture-online.md, 5)

// Player p's input for tick t: walk a seeded heading, stop for a light chain, dodge back, walk the other way.
struct Pattern {
	Rng rng;
	int phase;
	double yaw = 0;
};

void player_input(combat::World &w, int actor, Pattern &pat, uint64_t t) {
	const int c = static_cast<int>((t + uint64_t(pat.phase)) % kCycle);
	if (c == 0 || t == 1) {
		pat.yaw = pat.rng.range(-3.14159265358979323846, 3.14159265358979323846);
	}
	if (c < 90) {
		w.set_move_input(actor, t, 0, -1, static_cast<combat::Real>(pat.yaw));
	} else if (c < 170) {
		w.set_move_input(actor, t, 0, 0, static_cast<combat::Real>(pat.yaw));
		if (c < 150 && (c - 90) % 15 == 0) {
			w.push_command(actor, t, combat::CMD_LIGHT);
		} else if (c == 160) {
			w.push_command(actor, t, combat::CMD_DODGE_BACK);
		}
	} else {
		w.set_move_input(actor, t, 0, -1, static_cast<combat::Real>(pat.yaw + 3.14159265358979323846));
	}
}

// The path counters as numbers, in the order they print.
constexpr int kStats = 10;
constexpr const char *kStatNames[kStats] = {"straight_lines", "searches", "by_no_plan", "by_slot",
		"by_reached", "room_searches", "area_cells", "cells_visited", "unreached", "walk_lines"};

void stat_row(const combat::PathStats &p, double *out) {
	const uint64_t v[kStats] = {p.straight_lines, p.searches, p.by_no_plan, p.by_slot,
			p.by_reached, p.room_searches, p.area_cells, p.cells_visited, p.unreached, p.walk_lines};
	for (int k = 0; k < kStats; ++k) {
		out[k] = double(v[k]);
	}
}

double percentile(std::vector<double> v, double q) {
	const size_t k = std::min(v.size() - 1, static_cast<size_t>(std::ceil(q * double(v.size()))) - 1);
	std::nth_element(v.begin(), v.begin() + static_cast<std::ptrdiff_t>(k), v.end());
	return v[k];
}

long arg_long(const char *s, long lo, long hi, bool &ok) {
	char *end = nullptr;
	const long v = std::strtol(s, &end, 10);
	ok = ok && end != s && *end == '\0' && v >= lo && v <= hi;
	return v;
}

int usage() {
	std::fprintf(stderr, "usage: combat_bench [--actors N] [--rooms R] [--ticks T] [--seed S] [--poses DIR] [--json]\n");
	return 2;
}

} // namespace

int main(int argc, char **argv) {
	long actors = 32;
	long rooms = 15;
	long ticks = 6000;
	long seed = 1;
	std::string poses = repo_dir::poses();
	bool json = false;
	bool ok = true;
	for (int i = 1; i < argc; ++i) {
		const bool has_value = i + 1 < argc;
		if (std::strcmp(argv[i], "--actors") == 0 && has_value) {
			actors = arg_long(argv[++i], 2, 1000000, ok);
		} else if (std::strcmp(argv[i], "--rooms") == 0 && has_value) {
			rooms = arg_long(argv[++i], 1, 400, ok);
		} else if (std::strcmp(argv[i], "--ticks") == 0 && has_value) {
			ticks = arg_long(argv[++i], 1, 100000000, ok);
		} else if (std::strcmp(argv[i], "--seed") == 0 && has_value) {
			seed = arg_long(argv[++i], 0, 0xFFFFFFFFL, ok);
		} else if (std::strcmp(argv[i], "--poses") == 0 && has_value) {
			poses = argv[++i];
		} else if (std::strcmp(argv[i], "--json") == 0) {
			json = true;
		} else {
			return usage();
		}
	}
	if (!ok) {
		return usage();
	}
	actors = std::min<long>(actors, combat::kMaxActors);
	const int players = std::max(1, static_cast<int>(actors) / kActorsPerPlayer);
	const int grunts = static_cast<int>(actors) - players;

	std::string err;
	combat::World w;
	if (!combat::load_pose_dir(w, poses, err)) {
		std::fprintf(stderr, "poses %s: %s\n", poses.c_str(), err.c_str());
		return 2;
	}
	const Level lv = make_level(static_cast<int>(rooms), players, grunts, static_cast<uint32_t>(seed));
	if (!w.load_arena(level_json(lv, static_cast<int>(rooms), w.data().arena.gravity), err)) {
		std::fprintf(stderr, "generated level: %s\n", err.c_str());
		return 2;
	}
	for (int p = 0; p < players; ++p) {
		if (w.spawn("player") < 0) {
			std::fprintf(stderr, "spawn player: %s\n", w.last_error().c_str());
			return 2;
		}
	}
	if (w.spawn_level() < 0) {
		std::fprintf(stderr, "spawn_level: %s\n", w.last_error().c_str());
		return 2;
	}
	// The players to their rooms, every grunt awake on the player nearest it (ties: the lower id).
	auto start = std::make_unique<combat::State>(w.snapshot());
	for (int p = 0; p < players; ++p) {
		start->actors[p].pos.x = static_cast<combat::Real>(lv.players[p].x);
		start->actors[p].pos.z = static_cast<combat::Real>(lv.players[p].z);
	}
	for (int g = 0; g < grunts; ++g) {
		combat::ActorState &s = start->actors[players + g];
		int best = 0;
		double best_d2 = 0;
		for (int p = 0; p < players; ++p) {
			const double dx = lv.players[p].x - lv.grunts[g].x;
			const double dz = lv.players[p].z - lv.grunts[g].z;
			const double d2 = dx * dx + dz * dz;
			if (p == 0 || d2 < best_d2) {
				best = p;
				best_d2 = d2;
			}
		}
		s.wake = combat::WAKE_AWAKE;
		s.leash_target = best;
	}
	w.restore(*start);

	std::vector<Pattern> patterns;
	for (int p = 0; p < players; ++p) {
		patterns.push_back(Pattern{Rng(static_cast<uint32_t>(seed) * 2654435761u + uint32_t(p) + 1u), (p * 37) % kCycle});
	}
	std::vector<double> step_us;
	step_us.reserve(static_cast<size_t>(ticks));
	std::vector<double> stats(static_cast<size_t>(ticks) * kStats); // kStats per tick
	combat::PathStats &path_stats = combat::path_stats();
	using Clock = std::chrono::steady_clock;
	for (long i = 0; i < ticks; ++i) {
		const uint64_t t = w.tick() + 1;
		for (int p = 0; p < players; ++p) {
			player_input(w, p, patterns[p], t);
		}
		path_stats = combat::PathStats{};
		const auto t0 = Clock::now();
		const bool stepped = w.step();
		const auto t1 = Clock::now();
		stat_row(path_stats, &stats[static_cast<size_t>(i) * kStats]);
		if (!stepped) {
			std::fprintf(stderr, "step at tick %llu: %s\n", static_cast<unsigned long long>(t), w.last_error().c_str());
			return 2;
		}
		w.drain_events();
		step_us.push_back(std::chrono::duration<double, std::micro>(t1 - t0).count());
	}
	const uint64_t final_checksum = w.checksum();

	// A snapshot copy and a checksum of the final state, each the mean over kRepeats.
	auto copy = std::make_unique<combat::State>();
	auto t0 = Clock::now();
	for (int k = 0; k < kRepeats; ++k) {
		*copy = w.snapshot();
		__asm__ __volatile__("" : : "r"(copy.get()) : "memory");
	}
	const double snapshot_us = std::chrono::duration<double, std::micro>(Clock::now() - t0).count() / kRepeats;
	uint64_t sink = 0;
	t0 = Clock::now();
	for (int k = 0; k < kRepeats; ++k) {
		sink ^= w.checksum();
		__asm__ __volatile__("" : "+r"(sink));
	}
	const double checksum_us = std::chrono::duration<double, std::micro>(Clock::now() - t0).count() / kRepeats;

	const int spawned = w.state().actor_count;
	const double median = percentile(step_us, 0.5);
	const double p99 = percentile(step_us, 0.99);
	const std::string hex = combat::checksum_hex(final_checksum);
	double step_mean = 0;
	for (const double us : step_us) {
		step_mean += us;
	}
	step_mean /= double(ticks);
	// Every window of kRebuildTicks consecutive steps, summed, in ms (one window when there are fewer ticks).
	std::vector<double> windows_ms;
	double window_us = 0;
	for (long i = 0; i < ticks; ++i) {
		window_us += step_us[static_cast<size_t>(i)];
		if (i >= kRebuildTicks) {
			window_us -= step_us[static_cast<size_t>(i - kRebuildTicks)];
		}
		if (i >= kRebuildTicks - 1 || i == ticks - 1) {
			windows_ms.push_back(window_us / 1000.0);
		}
	}
	double windows_mean = 0;
	for (const double ms : windows_ms) {
		windows_mean += ms;
	}
	windows_mean /= double(windows_ms.size());
	const double windows_median = percentile(windows_ms, 0.5);
	const double windows_p99 = percentile(windows_ms, 0.99);

	// The counters' mean a tick, over every tick and over the slowest 1 % (the ticks at or above the p99).
	double mean_all[kStats] = {};
	double mean_slow[kStats] = {};
	double most_searches = 0;
	long slow_ticks = 0;
	for (long i = 0; i < ticks; ++i) {
		const double *row = &stats[static_cast<size_t>(i) * kStats];
		const bool slow = step_us[static_cast<size_t>(i)] >= p99;
		slow_ticks += slow ? 1 : 0;
		most_searches = std::max(most_searches, row[1]);
		for (int k = 0; k < kStats; ++k) {
			mean_all[k] += row[k];
			mean_slow[k] += slow ? row[k] : 0;
		}
	}
	for (int k = 0; k < kStats; ++k) {
		mean_all[k] /= double(ticks);
		mean_slow[k] /= double(std::max(1L, slow_ticks));
	}
	if (json) {
		std::printf("{\"actors\":%d,\"players\":%d,\"rooms\":%ld,\"ticks\":%ld,\"seed\":%ld,\"step_median_us\":%.2f,"
					"\"step_p99_us\":%.2f,\"snapshot_us\":%.3f,\"checksum_us\":%.3f,\"state_bytes\":%zu,\"build\":\"%s\","
					"\"checksum\":\"%s\",\"paths\":{",
				spawned, players, rooms, ticks, seed, median, p99, snapshot_us, checksum_us, sizeof(combat::State),
				COMBAT_BUILD_TYPE, hex.c_str());
		for (int k = 0; k < kStats; ++k) {
			std::printf("\"%s\":[%.2f,%.2f],", kStatNames[k], mean_all[k], mean_slow[k]);
		}
		std::printf("\"most_searches\":%.0f},\"step_mean_us\":%.2f,\"rebuild_ms\":[%.3f,%.3f,%.3f]}\n", most_searches,
				step_mean, windows_mean, windows_median, windows_p99);
	} else {
		std::printf("bench: %d actors, %ld rooms, %ld ticks: step median %.2f us, p99 %.2f us; snapshot copy %.3f us; "
					"checksum %.3f us; state %zu bytes; build %s; final checksum %s\n",
				spawned, rooms, ticks, median, p99, snapshot_us, checksum_us, sizeof(combat::State), COMBAT_BUILD_TYPE,
				hex.c_str());
		std::printf("paths (a tick, mean | slowest 1 %%):");
		for (int k = 0; k < kStats; ++k) {
			std::printf(" %s %.2f | %.2f;", kStatNames[k], mean_all[k], mean_slow[k]);
		}
		std::printf(" most searches on one tick %.0f\n", most_searches);
		std::printf("rebuild: step mean %.2f us; %d ticks summed: mean %.3f ms, median %.3f ms, p99 %.3f ms\n", step_mean,
				kRebuildTicks, windows_mean, windows_median, windows_p99);
	}
	return 0;
}
