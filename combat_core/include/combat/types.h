// Basic types, limits and deterministic math for combat_core.
// Floats sit behind Real so a fixed-point swap stays possible (plan 2.2).
#pragma once

#include "combat/phase1_contract.h"

#include <cmath>
#include <cstdint>

namespace combat {

using Real = float;

constexpr int kTickRate = 60;
constexpr Real kDt = Real(1) / Real(kTickRate);
constexpr Real kPi = Real(3.14159265358979323846);

// Fixed capacities keep State POD and its layout stable.
constexpr int kMaxActors = 128; // Up to 32 players + monsters in one raid; one ActorMask bit each
// Player slots (ActorState::player_slot): damage_from is indexed by them (#585). Raised to 32 per Phase 1 Epic 12
// (frozen phase1_contract.h::kEngineMaxPlayers); raid.h keeps it a multiple of 8.
constexpr int kMaxPlayers = phase1::kEngineMaxPlayers;
constexpr int kMaxMoves = 128; // the sim's move table keeps every name it has seen (#145): every class's moves together
constexpr int kMaxReactions = 16;
constexpr int kBufferSlots = 8;
constexpr int kMaxHitGroups = 4;
constexpr int kInputRing = 64; // pending inputs, indexed by tick % kInputRing
constexpr int kMaxHazards = 16; // live delayed ground hits (v1); a spawn with every slot taken is dropped
constexpr int kMaxProjectiles = 64; // live projectiles (#585: the layout for part 7, unused until then)
constexpr int kMaxBodies = 256; // bodies of the dead, kept for the whole raid (#585: the layout for part 5)

// A set of move indices (cancel targets, idle starts, upgrades, what a command could start now). State keeps one
// as kMoveMaskWords words of 32 bits, low first, so its layout keeps 4-byte fields.
__extension__ typedef unsigned __int128 MoveMask;
static_assert(kMaxMoves <= 128, "a MoveMask holds one bit per move");
constexpr int kMoveMaskWords = 4;
static_assert(kMoveMaskWords * 32 == 128, "the words hold the whole MoveMask");
constexpr MoveMask move_bit(int m) { return MoveMask(1) << m; }

constexpr MoveMask mask_from_words(const uint32_t (&w)[kMoveMaskWords]) {
	MoveMask m = 0;
	for (int i = kMoveMaskWords - 1; i >= 0; --i) {
		m = (m << 32) | w[i];
	}
	return m;
}

constexpr void mask_to_words(MoveMask m, uint32_t (&w)[kMoveMaskWords]) {
	for (int i = 0; i < kMoveMaskWords; ++i) {
		w[i] = static_cast<uint32_t>(m >> (32 * i));
	}
}

// A set of actor slots, one bit each (hit and evade masks, #585): words of 32 bits, low slots first, so the
// layout keeps 4-byte fields.
constexpr int kActorMaskWords = (kMaxActors + 31) / 32;
struct ActorMask {
	uint32_t words[kActorMaskWords] = {};

	bool test(int i) const { return (words[i >> 5] >> (i & 31)) & 1u; }
	void set(int i) { words[i >> 5] |= uint32_t(1) << (i & 31); }
	void clear() {
		for (uint32_t &w : words) {
			w = 0;
		}
	}
};

struct Vec3 {
	Real x = 0;
	Real y = 0;
	Real z = 0;
};

inline Vec3 operator+(Vec3 a, Vec3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
inline Vec3 operator-(Vec3 a, Vec3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
inline Vec3 operator*(Vec3 a, Real s) { return {a.x * s, a.y * s, a.z * s}; }
inline Real dot(Vec3 a, Vec3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
// std::sqrt is IEEE correctly rounded, so it is safe for determinism.
inline Real length(Vec3 a) { return std::sqrt(dot(a, a)); }

// Sine and cosine from a fixed polynomial using only + - * and floor, so the
// CMake build (-O0), the scons build (-O2) and any future server agree bit for
// bit. libm transcendentals may differ between builds and platforms.
Real det_sin(Real x);
Real det_cos(Real x);
// atan2 with + - * / and comparisons only (#208): radians in [-pi, pi], error
// under 2e-5 rad; 0 for (0, 0). A brain turns a direction (dx, dz) into a
// camera yaw with det_atan2(-dx, -dz) (yaw 0 looks down -Z).
Real det_atan2(Real y, Real x);

// Camera-space vector [x right, z back] rotated by a yaw (radians, Godot
// convention: yaw 0 looks down -Z) into world XZ.
inline void rotate_by_yaw(Real x, Real z, Real yaw, Real &out_x, Real &out_z) {
	const Real s = det_sin(yaw);
	const Real c = det_cos(yaw);
	out_x = x * c + z * s;
	out_z = z * c - x * s;
}

} // namespace combat
