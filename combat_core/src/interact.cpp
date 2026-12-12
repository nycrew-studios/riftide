// The generic interact channel and the great bell's toll (#1213, objectives.h; docs/areas/dungeon-falls-objectives.md
// 6 and 20, its edge cases 25, 26, 30, 53, 54, 65 and 66).
//
// A live, standing player within objectives.interact_reach_m of a place of the level's raid.objectives block sends
// `interact` and channels it, standing still. A place has one channeller at a time: the first to start owns it, and
// several starts on one tick go to the lowest actor id, the others refused busy. A player channels one thing at a
// time (a place, a seam or a revive), and a downed one neither starts nor keeps a channel. The channel ends early on
// a movement input, a command on raid.json's channel_interrupts, a KO or going down, or leaving the reach; its
// actor's despawn (an extraction) clears it without an event, as a seam's does.
//   - A lever (OBJECTIVE_LEVER) runs lever_channel_ticks; a hit ends it, and a break starts its progress over.
//   - The reliquary (OBJECTIVE_RELIQUARY) runs reliquary_channel_ticks and pauses on a hit: each hit sets its pause to
//     hit_pause_ticks, the hit's own tick included, and progress waits while it runs. Its progress stays on the place
//     across breaks and channellers (D3).
// On its last tick a channel completes: the place's toll, then its kind's hook (lever_pulled, #1224;
// reliquary_unsealed, #1222). The bell tolls on a lever's completion, and on the reliquary's start and completion.
//
// emit_toll: at most one toll a place per toll_cooldown_ticks (a toll held back is not sent at all); a hold-done or a
// wake or unseal-completion toll is exempt and leaves the cooldown as it was. Every place toll comes from this file's place loop, so the
// tolls of one tick go out in place-id order.
//
// Each tick, first in step_objectives: this tick's interact actions sorted by actor id, then push order; a place index
// past the level's list refused reach; then each place in index order: its starts, then its channel. A channel's first
// tick is its start's, so a channel of N ticks completes on its start tick + N - 1 (a reliquary's when never paused).
// A hit is any EV_HIT on the channeller this tick (a hitbox's, a hazard's, a projectile's), damage or not. Distances
// are squared, in Real, on the ground plane; no rng. Completion spends the key in RaidState.
#include "combat/world.h"

#include "internal.h"

namespace combat {

using namespace detail;

namespace {

// Whether the actor stands within r of the place on the ground plane, edges included.
bool within(const ActorState &s, const ObjectivePlaceDef &place, Real r) {
	const Real dx = s.pos.x - place.x;
	const Real dz = s.pos.z - place.z;
	return dx * dx + dz * dz <= r * r;
}

// The place the actor channels, -1 for none.
int channelled_by(const ObjectivesState &st, int places, int actor) {
	for (int n = 0; n < places; ++n) {
		if (st.places[n].channeller == actor) {
			return n;
		}
	}
	return -1;
}

} // namespace

void World::step_interact(uint64_t t) {
	const ObjectivesDef &def = objectives_def_;
	const ObjectivesLevelDef &level = objectives_level_;
	const int places = static_cast<int>(level.places.size());

	// This tick's starts, by actor id then push order (edge cases 26, 66): the lowest id wins a contested place.
	const PendingRaidAction *starts[kRaidActionRing];
	int start_count = 0;
	for (const PendingRaidAction &p : raid_actions_) {
		if (p.tick == t && p.action.op == RAID_INTERACT) {
			starts[start_count++] = &p;
		}
	}
	for (int a = 1; a < start_count; ++a) {
		const PendingRaidAction *p = starts[a];
		int b = a;
		for (; b > 0 && (starts[b - 1]->actor > p->actor || (starts[b - 1]->actor == p->actor && starts[b - 1]->seq > p->seq)); --b) {
			starts[b] = starts[b - 1];
		}
		starts[b] = p;
	}
	const auto refuse = [&](int actor, int refusal) {
		emit(make_event(t, EV_ITEM_REFUSED, actor, -1, -1, RAID_INTERACT, -1, -1, refusal));
	};
	for (int k = 0; k < start_count; ++k) {
		if (starts[k]->action.index >= places) {
			refuse(starts[k]->actor, REFUSE_REACH); // no such place on this level
		}
	}

	bool toggled[kMaxDoors] = {};
	for (int n = 0; n < places; ++n) {
		const ObjectivePlaceDef &pd = level.places[n];
		ObjectivePlaceState &st = objectives_.places[n];
		const bool lever = pd.kind == OBJECTIVE_LEVER;
		const bool hinged = pd.kind == OBJECTIVE_HINGED_DOOR;

		// (1) Its starts. The first refusal that holds, in this order: over (not a player in the raid, or the raid is
		// over), dead, downed, reach, busy (the place is channelled, or the actor channels a place, a seam or a revive).
		for (int k = 0; k < start_count; ++k) {
			if (starts[k]->action.index != n) {
				continue;
			}
			const int i = starts[k]->actor;
			const ActorState &s = state_.actors[i];
			const int slot = s.player_slot;
			int refusal = -1;
			if (!s.active || slot < 0 || slot >= kMaxPlayers || raid_.raid_over ||
					raid_.players[slot].outcome != RAID_RUNNING) {
				refusal = REFUSE_OVER;
			} else if (s.ko) {
				refusal = REFUSE_DEAD;
			} else if (is_down(i)) {
				refusal = REFUSE_DOWNED;
			} else if (!within(s, pd, def.interact_reach_m)) {
				refusal = REFUSE_REACH;
			} else if (lever && objectives_.doors[pd.door].phase == DOOR_OPEN) {
				refusal = REFUSE_OPEN;
			} else if (pd.kind == OBJECTIVE_RELIQUARY && st.done) {
				refusal = REFUSE_OPEN;
			} else if (pd.kind == OBJECTIVE_RELIQUARY && !(pd.boss_spawn >= 0 ? st.boss_defeated : objectives_.ward.dead)) {
				refusal = REFUSE_LOCKED;
			} else if (pd.kind == OBJECTIVE_RELIQUARY && carried_sigil(slot) < 0) {
				refusal = REFUSE_KEY;
			} else if ((hinged && toggled[pd.door]) || st.channeller >= 0 || channelled_by(objectives_, places, i) >= 0 ||
					raid_.players[slot].channel_seam >= 0 || down_.players[slot].reviving >= 0 ||
					down_.players[slot].executing >= 0) {
				refusal = REFUSE_BUSY;
			}
			if (refusal >= 0) {
				refuse(i, refusal);
				continue;
			}
			if (hinged) {
				toggled[pd.door] = true;
				ObjectiveDoorState &door = objectives_.doors[pd.door];
				door.phase = door.phase == DOOR_OPEN ? DOOR_CLOSED : DOOR_OPEN;
				door.last_side = pd.side;
				clear_door_overlap(pd.door);
				emit(make_event(t, EV_DOOR, i, -1, -1, pd.door, 0, -1, door.phase));
				continue;
			}
			st.channeller = i;
			st.pause_ticks = 0;
			emit(make_event(t, EV_INTERACT, i, -1, -1, n));
			if (!lever) {
				emit_toll(n, TOLL_RELIQUARY, t);
			}
		}

		// (2) Its channel.
		if (st.channeller < 0) {
			continue;
		}
		const int i = st.channeller;
		const ActorState &s = state_.actors[i];
		const int slot = s.player_slot;
		if (!s.active || slot < 0 || slot >= kMaxPlayers || raid_.players[slot].outcome != RAID_RUNNING) {
			st.channeller = -1; // its actor is gone (extracted, or despawned from outside the raid): nothing is left to end
			st.pause_ticks = 0;
			st.progress_ticks = lever ? 0 : st.progress_ticks;
			continue;
		}
		bool hit = false;
		for (auto e = events_.rbegin(); e != events_.rend() && e->tick == t && !hit; ++e) {
			hit = e->type == EV_HIT && e->other == i;
		}
		const PendingInput &in = pending_[i][t % kInputRing];
		int end = -1;
		if (s.ko || is_down(i)) {
			end = CHANNEL_KO;
		} else if (lever && objectives_.doors[pd.door].phase == DOOR_OPEN) {
			end = CHANNEL_COMMAND;
		} else if (pd.kind == OBJECTIVE_RELIQUARY && carried_sigil(slot) < 0) {
			end = CHANNEL_COMMAND; // its key left the bag (e.g. a drop while channelling)
		} else if (hit && lever) {
			end = CHANNEL_HIT;
		} else if (s.in_move_x != 0 || s.in_move_z != 0) {
			end = CHANNEL_MOVED;
		} else if (in.tick == t && (in.commands & raid_data_.rules.channel_interrupts) != 0) {
			end = CHANNEL_COMMAND;
		} else if (!within(s, pd, def.interact_reach_m)) {
			end = CHANNEL_REACH;
		}
		if (end >= 0) {
			st.channeller = -1;
			st.pause_ticks = 0;
			st.progress_ticks = lever ? 0 : st.progress_ticks; // the reliquary keeps its progress (D3)
			emit(make_event(t, EV_INTERACT_END, i, -1, -1, n, 0, -1, end));
			continue;
		}
		if (hit) {
			st.pause_ticks = def.hit_pause_ticks; // the reliquary: refreshed by every hit (edge case 25)
		}
		if (st.pause_ticks > 0) {
			--st.pause_ticks;
			continue;
		}
		const int duration = pd.channel_ticks > 0 ? pd.channel_ticks : def.reliquary_channel_ticks;
		if (++st.progress_ticks < (lever ? def.lever_channel_ticks : duration)) {
			continue;
		}
		st.channeller = -1;
		st.progress_ticks = 0;
		emit(make_event(t, EV_INTERACT_END, i, -1, -1, n, 0, -1, CHANNEL_DONE));
		emit_toll(n, lever ? TOLL_LEVER : TOLL_UNSEALED, t);
		if (lever) {
			lever_pulled(n, i, t);
		} else {
			reliquary_unsealed(n, i, t);
		}
	}
}

bool World::emit_toll(int place, int kind, uint64_t t, Real x, Real z) {
	const bool exempt = kind == TOLL_HOLD_DONE || kind == TOLL_WAKE || kind == TOLL_UNSEALED;
	const bool at_place = place >= 0 && place < static_cast<int>(objectives_level_.places.size());
	if (at_place) {
		ObjectivePlaceState &st = objectives_.places[place];
		const int64_t since = static_cast<int64_t>(t) - st.last_toll_tick;
		if (!exempt && st.last_toll_tick != 0 && since < objectives_def_.toll_cooldown_ticks) {
			return false; // edge cases 30 and 53: at most one toll a place per toll_cooldown_ticks
		}
		st.last_toll_tick = exempt ? st.last_toll_tick : static_cast<int32_t>(t);
		x = objectives_level_.places[place].x;
		z = objectives_level_.places[place].z;
	}
	Event e = make_event(t, EV_TOLL, -1, -1, -1, kind, at_place ? place : -1);
	e.x = static_cast<float>(x);
	e.z = static_cast<float>(z);
	emit(e);
	return true;
}

// Door state is replayed with the rest of the raid objectives.
void World::lever_pulled(int place, int actor, uint64_t t) {
	const ObjectivePlaceDef &lever = objectives_level_.places[place];
	if (objectives_level_.doors[lever.door].portcullis_height_m <= 0) {
		return;
	}
	ObjectiveDoorState &door = objectives_.doors[lever.door];
	door.phase = DOOR_OPEN;
	door.ticks_left = objectives_def_.door_open_ticks;
	door.last_side = lever.side;
	emit(make_event(t, EV_DOOR, actor, -1, -1, lever.door, 0, -1, DOOR_OPEN));
}

} // namespace combat
