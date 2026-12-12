#pragma once

#include "combat/world.h"

#include <algorithm>
#include <array>
#include <cstdint>
#include <span>

namespace combat {

struct OpeningWindow {
	uint64_t start = 0;
	uint64_t expires = 0;
	bool operator==(const OpeningWindow &) const = default;
};

// SPEC-0022 AC-11/12/14. One viewer's display state. Never include owner identities or positions.
struct MarkView {
	bool marked = false;
	std::array<uint64_t, kMaxPlayers> expires{}; // target player slot -> absolute expiry tick
	std::array<OpeningWindow, kMaxPlayers> openings{};
	bool operator==(const MarkView &) const = default;
};

// Observe events once per authoritative tick. This presentation history never changes the world or its checksum.
class OpeningTracker {
	struct Source {
		int owner = -1;
		int owner_generation = 0;
		int target_generation = 0;
		OpeningWindow window;
	};
	std::array<Source, kMaxActors> sources_{};

public:
	void observe(const World &world, std::span<const Event> events) {
		const auto &actors = world.state().actors;
		const auto &moves = world.data().moves;
		for (const Event &e : events) {
			if (e.type == EV_HIT) {
				// Armor and hit-stop alone never start a window. A juggle can change the current flight.
				if (!world.valid_actor(e.other) || e.reaction < 0 ||
						(e.detail != HIT_NORMAL && e.detail != HIT_JUGGLE)) {
					continue;
				}
				auto &source = sources_[e.other];
				const bool judgement = e.move >= 0 && e.move < static_cast<int>(moves.size()) &&
						moves[e.move].name == "zzz_sw_judgement";
				if (e.detail == HIT_JUGGLE &&
						world.data().reactions.reactions[e.reaction].type != ReactionType::Knockdown) {
					continue;
				}
				source = {};
				if (judgement && world.valid_actor(e.actor) && actors[e.other].player_slot >= 0) {
					source = {e.actor, actors[e.actor].generation, actors[e.other].generation, {e.tick, 0}};
				}
			} else if (e.actor >= 0 && e.actor < kMaxActors &&
					(e.type == EV_REACTION_END || e.type == EV_FORCED_REACTION || e.type == EV_GUARD_BREAK ||
					e.type == EV_KO || e.type == EV_DOWN || e.type == EV_DESPAWN || e.type == EV_EXTRACT ||
					e.type == EV_RESPAWN || e.type == EV_SPAWN)) {
				sources_[e.actor] = {};
			}
		}
		for (int target = 0; target < kMaxActors; ++target) {
			auto &source = sources_[target];
			if (source.owner < 0) continue;
			const int left = world.reaction_ticks_left(target);
			if (left == 0 || !world.valid_actor(source.owner) || actors[source.owner].ko ||
					actors[source.owner].generation != source.owner_generation ||
					actors[target].generation != source.target_generation) {
				source = {};
			} else {
				source.window.expires = world.tick() + static_cast<uint64_t>(left);
			}
		}
	}

	template <class Include>
	void collect(MarkView &view, const World &world, Include include) const {
		for (int i = 0; i < world.state().actor_count; ++i) {
			const auto &source = sources_[i];
			const int slot = world.state().actors[i].player_slot;
			if (source.owner >= 0 && slot >= 0 && slot < kMaxPlayers && include(source.owner, i)) {
				view.openings[slot] = source.window;
			}
		}
	}
};

// The transport may further restrict sight to its visual audience. Hearing never grants a mark.
template <class Visible>
MarkView mark_view_for(const World &world, int viewer, bool solo, Visible visible, const OpeningTracker *openings = nullptr) {
	MarkView view;
	const State &state = world.state();
	const auto standing = [&](int id) {
		if (!world.valid_actor(id) || world.is_down(id)) {
			return false;
		}
		const ActorState &actor = state.actors[id];
		return !actor.ko && actor.player_slot >= 0 && actor.player_slot < kMaxPlayers;
	};
	if (!standing(viewer)) {
		return view;
	}
	const int team = state.actors[viewer].team;
	if (openings) {
		openings->collect(view, world, [&](int owner, int target) {
			return standing(owner) && standing(target) && viewer != target &&
					(viewer == owner || (!solo && team > 0 && team == state.actors[owner].team)) &&
					(solo || state.actors[owner].team != state.actors[target].team) &&
					world.signal_sight(viewer, target) && visible(viewer, target);
		});
	}
	for (int i = 0; i < state.actor_count; ++i) {
		const ActorState &owner = state.actors[i];
		const int target = owner.mark_target;
		if (target < 0 || owner.innate_window_ticks <= 0 || !standing(i) || !standing(target)) {
			continue;
		}
		const ActorState &rival = state.actors[target];
		if (target == i || (!solo && owner.team == rival.team)) {
			continue;
		}
		if (viewer == target) {
			view.marked |= world.signal_sight(i, target) && visible(i, target);
			continue;
		}
		if (viewer != i && (solo || team <= 0 || owner.team != team)) {
			continue;
		}
		if (world.signal_sight(viewer, target) && visible(viewer, target)) {
			auto &until = view.expires[rival.player_slot];
			until = std::max(until, world.tick() + static_cast<uint64_t>(owner.innate_window_ticks));
		}
	}
	return view;
}

} // namespace combat
