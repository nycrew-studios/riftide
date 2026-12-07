// The benchmark's generated floor (#583), shared by combat_bench (bench_main.cpp) and the level index test (#596,
// tests/level_index_test.cpp): R rooms on a grid of 48 m cells, each with a rock outline open to its neighbours
// (about 40 wall segments) and 6 pillars, from a seed, as a level file's JSON.
#pragma once

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <string>
#include <utility>
#include <vector>

namespace bench_level {

constexpr double kCell = 48.0;        // a room's grid cell, as the Dungeon's rooms (poses/dungeon/rules.json notes)
constexpr double kHalf = kCell / 2;
constexpr double kOpeningHalf = 6.0;  // a 12 m opening at a side's middle, as poses/dungeon/rooms/crystal_hall.json
constexpr double kWallRadius = 0.3;   // "0.3 m rock lines" (rules.json paths notes)
constexpr double kInset = 2.4;        // the outline's distance inside the cell edge, jittered by kInsetJitter
constexpr double kInsetJitter = 0.6;
constexpr int kPillars = 6;

// xorshift32 for the level and the inputs (the sim's own rng is per actor and stays at the world's seed, 0).
struct Rng {
	uint32_t x;
	explicit Rng(uint32_t seed) :
			x(seed != 0 ? seed : 0x9E3779B9u) {}
	uint32_t next() {
		x ^= x << 13;
		x ^= x >> 17;
		x ^= x << 5;
		return x;
	}
	double unit() { return double(next() >> 8) * (1.0 / 16777216.0); } // [0, 1)
	double range(double a, double b) { return a + (b - a) * unit(); }
};

struct Point {
	double x;
	double z;
};

struct Wall {
	std::vector<Point> points;
	bool closed = false;
};

struct Spot {
	int room;
	double x;
	double z;
};

struct Level {
	int cols = 1;
	std::vector<Wall> walls;
	std::vector<Point> pillars;
	std::vector<double> pillar_radius;
	std::vector<Spot> grunts;
	std::vector<Spot> players;
};

inline Point room_centre(const Level &lv, int room) {
	return Point{(room % lv.cols) * kCell + kHalf, (room / lv.cols) * kCell + kHalf};
}

// A point on side `side` (0 north -z, 1 east +x, 2 south +z, 3 west -x) of the room centred on c, `t` metres
// along the side (clockwise, from -kHalf to kHalf) and `inset` metres inside the cell edge.
inline Point side_point(Point c, int side, double t, double inset) {
	switch (side) {
		case 0:
			return Point{c.x + t, c.z - kHalf + inset};
		case 1:
			return Point{c.x + kHalf - inset, c.z + t};
		case 2:
			return Point{c.x - t, c.z + kHalf - inset};
		default:
			return Point{c.x - kHalf + inset, c.z - t};
	}
}

// The room's rock outline, clockwise from its north-west, broken at every side that has a neighbour: there the
// wall runs out to the cell edge at +-kOpeningHalf, where the neighbour's outline meets it.
inline void add_outline(Level &lv, int room, int rooms, Rng &rng) {
	const int col = room % lv.cols;
	const int row = room / lv.cols;
	const bool open[4] = {
			row > 0,
			col + 1 < lv.cols && room + 1 < rooms,
			room + lv.cols < rooms,
			col > 0,
	};
	const Point c = room_centre(lv, room);
	std::vector<Wall> pieces(1);
	for (int side = 0; side < 4; ++side) {
		bool passed = false; // this side's opening is behind us
		for (int k = 0; k <= 10; ++k) {
			const double t = -20.0 + 4.0 * k;
			if (open[side] && std::fabs(t) < kOpeningHalf) {
				continue;
			}
			if (open[side] && t > 0 && !passed) {
				// The opening's near edge ends this piece, its far edge starts the next.
				pieces.back().points.push_back(side_point(c, side, -kOpeningHalf, 0));
				pieces.emplace_back();
				pieces.back().points.push_back(side_point(c, side, kOpeningHalf, 0));
				passed = true;
			}
			pieces.back().points.push_back(side_point(c, side, t, kInset + rng.range(-kInsetJitter, kInsetJitter)));
		}
	}
	if (pieces.size() == 1) {
		pieces[0].closed = true;
	} else {
		// The last piece runs on into the first across the north-west corner.
		Wall &first = pieces.front();
		Wall &last = pieces.back();
		last.points.insert(last.points.end(), first.points.begin(), first.points.end());
		first = std::move(last);
		pieces.pop_back();
	}
	for (Wall &w : pieces) {
		lv.walls.push_back(std::move(w));
	}
}

inline Level make_level(int rooms, int players, int grunts, uint32_t seed) {
	Level lv;
	Rng rng(seed);
	lv.cols = static_cast<int>(std::ceil(std::sqrt(double(rooms))));
	for (int r = 0; r < rooms; ++r) {
		add_outline(lv, r, rooms, rng);
		const Point c = room_centre(lv, r);
		for (int k = 0; k < kPillars; ++k) {
			const double a = (60.0 * k + rng.range(-10.0, 10.0)) * (3.14159265358979323846 / 180.0);
			const double d = rng.range(13.0, 16.0);
			lv.pillars.push_back(Point{c.x + d * std::sin(a), c.z + d * std::cos(a)});
			lv.pillar_radius.push_back(rng.range(0.8, 1.4));
		}
	}
	// Players: spread evenly over the rooms, at the room's centre (a little apart when rooms are fewer).
	for (int p = 0; p < players; ++p) {
		const int r = static_cast<int>((int64_t(p) * rooms) / players);
		const Point c = room_centre(lv, r);
		lv.players.push_back(Spot{r, c.x + 1.5 * (p % 4), c.z});
	}
	// Grunts: dealt round the rooms, each room's on rings 4 to 10 m round its centre (inside the pillars).
	for (int g = 0; g < grunts; ++g) {
		const int r = g % rooms;
		const int j = g / rooms;
		const int ring = (j / 8) % 4;
		const double a = (45.0 * (j % 8) + 7.5 * (j / 8)) * (3.14159265358979323846 / 180.0);
		const double d = 4.0 + 2.0 * ring;
		const Point c = room_centre(lv, r);
		lv.grunts.push_back(Spot{r, c.x + d * std::sin(a), c.z + d * std::cos(a)});
	}
	return lv;
}

inline void append(std::string &out, const char *fmt, double a, double b) {
	char buf[96];
	std::snprintf(buf, sizeof(buf), fmt, a, b);
	out += buf;
}

inline std::string level_json(const Level &lv, int rooms, double gravity) {
	std::string j = "{\"schema\":1,\"gravity_mps2\":";
	append(j, "%.3f", gravity, 0);
	j += ",\"walls\":[";
	for (size_t w = 0; w < lv.walls.size(); ++w) {
		j += w ? ",{\"points\":[" : "{\"points\":[";
		for (size_t k = 0; k < lv.walls[w].points.size(); ++k) {
			append(j, k ? ",[%.3f,%.3f]" : "[%.3f,%.3f]", lv.walls[w].points[k].x, lv.walls[w].points[k].z);
		}
		j += "],\"closed\":";
		j += lv.walls[w].closed ? "true" : "false";
		append(j, ",\"radius\":%.3f}", kWallRadius, 0);
	}
	j += "],\"pillars\":[";
	for (size_t p = 0; p < lv.pillars.size(); ++p) {
		append(j, p ? ",{\"x\":%.3f,\"z\":%.3f" : "{\"x\":%.3f,\"z\":%.3f", lv.pillars[p].x, lv.pillars[p].z);
		append(j, ",\"radius\":%.3f,\"blocks_hits\":true}", lv.pillar_radius[p], 0);
	}
	j += "],\"rooms\":[";
	for (int r = 0; r < rooms; ++r) {
		const Point c = room_centre(lv, r);
		j += r ? "," : "";
		j += "{\"id\":" + std::to_string(r) + ",\"role\":\"" + (r == 0 ? "start" : "fight") + "\",";
		append(j, "\"min\":[%.3f,%.3f],", c.x - kHalf, c.z - kHalf);
		append(j, "\"max\":[%.3f,%.3f]}", c.x + kHalf, c.z + kHalf);
	}
	const Point start = room_centre(lv, 0);
	append(j, "],\"player_start\":{\"x\":%.3f,\"z\":%.3f,\"yaw_deg\":0},\"spawns\":[", start.x, start.z);
	for (size_t g = 0; g < lv.grunts.size(); ++g) {
		append(j, g ? ",{\"kind\":\"grunt\",\"x\":%.3f,\"z\":%.3f" : "{\"kind\":\"grunt\",\"x\":%.3f,\"z\":%.3f",
				lv.grunts[g].x, lv.grunts[g].z);
		j += ",\"room\":" + std::to_string(lv.grunts[g].room) + ",\"no_leash\":true}";
	}
	j += "]}";
	return j;
}

} // namespace bench_level
