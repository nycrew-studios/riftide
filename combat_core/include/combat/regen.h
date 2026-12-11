// Heal over time (SPEC-0002, docs/specs/0002-heal-over-time-consumables.md; rules in regen.cpp).
//
// A drink (a belt move whose heal.ticks > 1) commits a regen on its heal frame: over the next heal.ticks ticks it
// gives heal.amount, floor(amount * (k + 1) / ticks) - floor(amount * k / ticks) on the k-th, so the sum is the amount
// exactly and no tick is ahead of the linear schedule. Damage does not stop it; going down or a KO ends it
// (REGEN_DOWNED); a second drink's fresh dose replaces what is left (REGEN_REPLACED), never adds to it.
//
// ActorState::regen holds it in 4 bytes (the old reserved_2, so the layout and every committed checksum without a
// drink stay): bits 0..15 the ticks given so far, bits 16..23 the drink's move id + 1; 0 is no regen. The dose and
// its length are the move's (heal.amount, heal.ticks), which items.json's potions must equal (#603, World::spawn).
#pragma once

#include <cstdint>

namespace combat {

constexpr int kRegenTickEvery = 60; // EV_REGEN_TICK once a second of regen, not every tick: the client interpolates

constexpr int32_t regen_pack(int move, int elapsed) {
	return static_cast<int32_t>((static_cast<uint32_t>(move + 1) & 0xffu) << 16 | (static_cast<uint32_t>(elapsed) & 0xffffu));
}
constexpr int regen_move(int32_t r) { return static_cast<int>((static_cast<uint32_t>(r) >> 16) & 0xffu) - 1; }
constexpr int regen_elapsed(int32_t r) { return static_cast<int>(static_cast<uint32_t>(r) & 0xffffu); }

// The health a dose has given after k of its ticks (floor; dose and ticks within kMaxRegenDose and kMaxRegenTicks).
constexpr int32_t regen_given(int32_t dose, int32_t ticks, int32_t k) {
	return static_cast<int32_t>(static_cast<int64_t>(dose) * k / ticks);
}

static_assert(regen_move(regen_pack(127, 3600)) == 127 && regen_elapsed(regen_pack(127, 3600)) == 3600);
static_assert(regen_pack(0, 0) != 0, "move 0 with nothing given yet is still a regen");
static_assert(regen_given(300, 300, 300) == 300 && regen_given(100, 300, 1) == 0 && regen_given(100, 300, 3) == 1);

} // namespace combat
