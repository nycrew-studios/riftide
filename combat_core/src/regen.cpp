// Heal over time (SPEC-0002, regen.h): a drink's heal frame commits a regen, update_actor gives it tick by tick.
#include "combat/world.h"

#include "combat/data.h"
#include "combat/regen.h"
#include "internal.h"

#include <algorithm>

namespace combat {

using namespace detail;

namespace {

// The regen's drink, or nullptr when it has none (no regen, or a data reload dropped the move or its heal).
const MoveDef *regen_drink(const GameData &data, int32_t regen) {
	const int m = regen_move(regen);
	if (regen == 0 || m < 0 || m >= static_cast<int>(data.moves.size()) || !data.moves[m].heal.enabled) {
		return nullptr;
	}
	return &data.moves[m];
}

} // namespace

bool World::regen_left(int actor, int32_t &hp_left, int32_t &ticks_left) const {
	hp_left = 0;
	ticks_left = 0;
	if (!valid_actor(actor)) {
		return false;
	}
	const int32_t regen = state_.actors[actor].regen;
	const MoveDef *md = regen_drink(data_, regen);
	if (md == nullptr) {
		return false;
	}
	const HealDef &hd = md->heal;
	const int32_t k = std::min(regen_elapsed(regen), hd.ticks);
	hp_left = hd.amount - regen_given(hd.amount, hd.ticks, k);
	ticks_left = hd.ticks - k;
	return true;
}

void World::end_regen(int i, int detail, uint64_t t) {
	ActorState &s = state_.actors[i];
	int32_t hp_left = 0;
	int32_t ticks_left = 0;
	regen_left(i, hp_left, ticks_left);
	emit(make_event(t, EV_REGEN_END, i, -1, regen_move(s.regen), hp_left, ticks_left, -1, detail));
	s.regen = 0;
}

// raid.json's regen.stack "refresh_max": true when the running regen has more HP left than a fresh `dose` would give.
// World::heal then refuses the drink before the potion is taken, so the larger dose runs on and nothing is wasted.
// With every potion one dose (#603) this is never true today; it guards a second potion tier.
bool World::regen_outlasts(int i, int32_t dose) const {
	int32_t hp_left = 0;
	int32_t ticks_left = 0;
	return regen_left(i, hp_left, ticks_left) && hp_left > dose;
}

// The heal frame of a drink with heal.ticks > 1 (World::heal): the dose starts on the next tick and replaces any
// running regen (the timer restarts): 120 left and a 300 drink make 300 over heal.ticks, not 420.
void World::start_regen(int i, int move, uint64_t t) {
	ActorState &s = state_.actors[i];
	if (s.regen != 0) {
		end_regen(i, REGEN_REPLACED, t);
	}
	s.regen = regen_pack(move, 0);
}

// Once a tick from update_actor, wall-clock (hit-stop included, as the statuses): the next share of the dose, up to
// max_hp. Damage never stops it; down or KO'd ends it with nothing more given.
void World::step_regen(int i, uint64_t t) {
	ActorState &s = state_.actors[i];
	if (s.regen == 0) {
		return;
	}
	const MoveDef *md = regen_drink(data_, s.regen);
	if (md == nullptr) {
		s.regen = 0;
		return;
	}
	if (s.ko || is_down(i)) {
		end_regen(i, REGEN_DOWNED, t);
		return;
	}
	const HealDef &hd = md->heal;
	const int32_t k = regen_elapsed(s.regen);
	if (k < hd.ticks) {
		const int32_t gain = regen_given(hd.amount, hd.ticks, k + 1) - regen_given(hd.amount, hd.ticks, k);
		s.hp = std::min(s.max_hp, s.hp + gain);
		s.regen = regen_pack(regen_move(s.regen), k + 1);
	}
	if (k + 1 >= hd.ticks) {
		end_regen(i, REGEN_DONE, t);
	} else if ((k + 1) % kRegenTickEvery == 0) {
		int32_t hp_left = 0;
		int32_t ticks_left = 0;
		regen_left(i, hp_left, ticks_left);
		emit(make_event(t, EV_REGEN_TICK, i, -1, regen_move(s.regen), hp_left, ticks_left, -1, hd.amount));
	}
}

} // namespace combat
