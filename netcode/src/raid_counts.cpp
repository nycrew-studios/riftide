// The raid's counts for the missions (#1902): see net/raid_counts.h.
#include "net/raid_counts.h"

#include "combat/raid.h"

#include <nlohmann/json.hpp>

namespace net {

RaidCounter::Seat RaidCounter::seat_of(const combat::World &world, int actor) const {
	if (actor < 0 || actor >= combat::kMaxActors) {
		return Seat{};
	}
	const combat::State &s = world.state();
	if (actor < s.actor_count && world.valid_actor(actor)) { // live: whoever holds the index now
		const combat::ActorState &a = s.actors[actor];
		return a.player_slot >= 0 && a.player_slot < combat::kMaxPlayers ? Seat{a.player_slot, a.team} : Seat{};
	}
	return seats_[static_cast<size_t>(actor)]; // freed in the step: the player it was
}

void RaidCounter::observe(const combat::World &world, const std::vector<combat::Event> &events) {
	const combat::State &s = world.state();
	const auto &kinds = world.data().kinds;
	for (const combat::Event &e : events) {
		const Seat victim = seat_of(world, e.actor);
		const size_t v = static_cast<size_t>(victim.slot);
		if (victim.slot >= 0 && (e.type == combat::EV_DOWN || (e.type == combat::EV_DOWN_OUT && e.other >= 0))) {
			downer_[v] = seat_of(world, e.other);
		} else if (victim.slot >= 0 && e.type == combat::EV_REVIVED) {
			downer_[v] = Seat{};
		} else if (e.type == combat::EV_KO) {
			Seat killer = seat_of(world, e.other);
			if (victim.slot >= 0 && e.other < 0) { // a quit or the timer while down: its downer, as XP pays (#981)
				killer = downer_[v];
			}
			const bool counts = killer.slot >= 0 && !out_[static_cast<size_t>(killer.slot)];
			if (victim.slot >= 0) {
				out_[v] = true; // its own death ends its counting, later in this tick too
				downer_[v] = Seat{};
				if (counts && killer.slot != victim.slot && killer.team != victim.team) {
					++counts_[static_cast<size_t>(killer.slot)].players;
				}
			} else if (counts && e.actor >= 0 && e.actor < s.actor_count && world.valid_actor(e.actor)) {
				const int kind = s.actors[e.actor].kind; // a KO'd monster stays an actor until its body, later
				if (kind >= 0 && static_cast<size_t>(kind) < kinds.size()) {
					++counts_[static_cast<size_t>(killer.slot)].kills[kinds[static_cast<size_t>(kind)].name];
				}
			}
		} else if (e.type == combat::EV_SEAM_OPEN && victim.slot >= 0 && !out_[v]) {
			++counts_[v].seams; // the event's actor is who tore it
		}
	}
	for (int p = 0; p < combat::kMaxPlayers; ++p) { // extracted, dead or timed out: closed for the ticks after
		if (world.raid_state().players[p].outcome != combat::RAID_RUNNING) {
			out_[static_cast<size_t>(p)] = true;
		}
	}
	for (int i = 0; i < combat::kMaxActors; ++i) { // a freed actor's index may be a monster's from now on
		const bool player = i < s.actor_count && world.valid_actor(i) && s.actors[i].player_slot >= 0 &&
				s.actors[i].player_slot < combat::kMaxPlayers;
		seats_[static_cast<size_t>(i)] = player ? Seat{s.actors[i].player_slot, s.actors[i].team} : Seat{};
	}
}

RaidCounts RaidCounter::counts(int player_slot) const {
	return player_slot >= 0 && player_slot < combat::kMaxPlayers ? counts_[static_cast<size_t>(player_slot)]
																 : RaidCounts{};
}

std::string counts_json(const RaidCounts &counts) {
	nlohmann::json out = nlohmann::json::object();
	for (const auto &[kind, n] : counts.kills) {
		if (n > 0) {
			out["kills"][kind] = n;
		}
	}
	if (counts.players > 0) {
		out["players"] = counts.players;
	}
	if (counts.seams > 0) {
		out["seams"] = counts.seams;
	}
	return out.dump();
}

} // namespace net
