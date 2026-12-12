#pragma once

#include "combat/objectives.h"
#include "net/los_culling.h"

namespace net::detail {

// A culled client cannot infer a hidden kill, bell or key transfer from input records.
// Compare transitions once per host tick. Progress and countdowns use the normal snapshot cadence.
inline bool objective_transition(const combat::ObjectivesState &before, const combat::ObjectivesState &after) {
	for (int i = 0; i < combat::kMaxPlaces; ++i) {
		const auto &a = before.places[i];
		const auto &b = after.places[i];
		if (a.boss_defeated != b.boss_defeated || a.last_toll_tick != b.last_toll_tick ||
				a.completion_tick != b.completion_tick || a.done != b.done || a.channeller != b.channeller) {
			return true;
		}
	}
	for (int i = 0; i < combat::kMaxSigils; ++i) {
		if (before.sigils[i].where != after.sigils[i].where ||
				before.sigils[i].holder_slot != after.sigils[i].holder_slot) {
			return true;
		}
	}
	return false;
}

// Preserve public timing and boss credit, never a reference to an actor outside the peer's view.
inline combat::ObjectivesState peer_objectives(const combat::ObjectivesState &source,
		const combat::State &state, const PeerVisibility &vis) {
	auto out = source;
	const auto visible = [&](int i) {
		return i >= 0 && i < state.actor_count && state.actors[i].active && vis.actors.test(i);
	};
	const auto visible_slot = [&](int slot) {
		if (slot < 0) return false;
		if (slot == vis.viewer_slot) return true;
		for (int i = 0; i < state.actor_count; ++i) {
			if (visible(i) && state.actors[i].player_slot == slot) return true;
		}
		return false;
	};
	for (auto &place : out.places) {
		if (!visible(place.channeller)) place.channeller = -1;
	}
	if (!visible(out.ward.actor)) {
		out.ward.actor = -1;
		out.ward.generation = 0;
	}
	if (!visible_slot(out.carry.holder_slot)) out.carry.holder_slot = -1;
	for (auto &key : out.sigils) {
		// A redacted chest, body, pile or bag may still contain the key. The client must not
		// schedule another one merely because the inventory was absent from its snapshot.
		if (key.where != combat::SIGIL_CRUMBLED && !visible_slot(key.holder_slot)) {
			key.holder_slot = combat::kHiddenSigilHolder;
		}
	}
	return out;
}

} // namespace net::detail
