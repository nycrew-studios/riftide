// The raid's seams (#604, raid.h): tearing one open, its channel, open and shut, and per-player extraction.
//
// Torn seams (decisions.md, 2026-11-10): a level's three seams are known to all. A live player within seam.reach_m
// of a dormant seam sends `tear` and channels for seam.channel_ticks, standing still; any hit on it, its KO, a
// movement input, a command on raid.json's channel_interrupts (#660: choosing to do something; a key release, a hold
// or the walk flip is not) or leaving the reach ends the channel early and the seam stays dormant. On the
// channel's last tick the seam opens for seam.open_ticks: every live player in the raid within
// seam.extract_radius_m of it, any squad, down or standing (#926), leaves the raid (outcome extracted, its actor despawned, its items kept in
// its player record for the result, #605). Then the seam is healed shut for seam.shut_ticks and dormant again.
// Every number is raid.json's (with the level's preset and the overrides); none is here.
//
// Each tick, after items and before the raid's own step: (1) the seams' clocks, in index order: open -> shut, shut
// -> dormant; (2) this tick's tear actions in push order; (3) the channels, seams in index order; (4) extraction,
// seams in index order, then players by slot. A channel's first tick is the one its tear lands on, so a channel of
// N ticks opens on its start tick + N - 1, and an open seam takes players from its opening tick to the tick before
// it shuts. Distances are squared, in Real, on the ground plane; no rng.
//
// Only RaidState changes, plus the despawn of an extracted actor and a down extractor's DownState entry cleared: no combat checksum moves on a level without a
// raid block, and the raid's own checksum carries the rest.
#include "combat/world.h"

#include "internal.h"

#include <nlohmann/json.hpp>

#include <string>

namespace combat {

using namespace detail;

namespace {

// Whether the actor stands within r of the spot on the ground plane, edges included.
bool within(const ActorState &s, const RaidSpotDef &spot, Real r) {
	const Real dx = s.pos.x - spot.x;
	const Real dz = s.pos.z - spot.z;
	return dx * dx + dz * dz <= r * r;
}

// A `channel_interrupts` list (#660): known command names, each once, as a mask of command bits.
bool parse_interrupts(const nlohmann::json &o, const std::string &where, uint32_t &out, std::string &err) {
	if (!o.is_array()) {
		err = where + ": expected a list of command names";
		return false;
	}
	uint32_t mask = 0;
	for (const nlohmann::json &e : o) {
		const int cmd = e.is_string() ? command_from_name(e.get<std::string>()) : -1;
		if (cmd < 0) {
			err = where + ": unknown command " + e.dump() + " (command.h's names)";
			return false;
		}
		if ((mask & bit(cmd)) != 0) {
			err = where + ": " + e.dump() + " is listed twice";
			return false;
		}
		mask |= bit(cmd);
	}
	out = mask;
	return true;
}

} // namespace

// The file's list and every preset's are checked; the level's preset's list, when it has one, is the one in effect
// (a preset replaces a list, as merge_into does). Overrides hold numbers only, so none changes it.
bool load_channel_interrupts(RaidData &data, std::string &err) {
	if (data.raid_text.empty()) {
		return true;
	}
	const nlohmann::json root = nlohmann::json::parse(data.raid_text, nullptr, false);
	const auto list = root.find("channel_interrupts");
	if (list == root.end()) {
		err = "raid: missing \"channel_interrupts\"";
		return false;
	}
	uint32_t mask = 0;
	if (!parse_interrupts(*list, "raid.channel_interrupts", mask, err)) {
		return false;
	}
	if (const auto presets = root.find("presets"); presets != root.end() && presets->is_object()) {
		for (auto it = presets->begin(); it != presets->end(); ++it) {
			const auto pl = it->find("channel_interrupts");
			uint32_t preset_mask = 0;
			if (pl != it->end() && !parse_interrupts(*pl, "raid.presets." + it.key() + ".channel_interrupts", preset_mask, err)) {
				return false;
			}
			if (pl != it->end() && data.level.has_raid && it.key() == data.level.preset) {
				mask = preset_mask;
			}
		}
	}
	data.rules.channel_interrupts = mask;
	return true;
}

void World::step_seams(uint64_t t) {
	if (!raid_data_.ready || !raid_data_.level.has_raid) {
		return; // without a raid block a tear is recorded and ignored, as before #604
	}
	const SeamDef &def = raid_data_.rules.seam;
	const RaidLevelDef &level = raid_data_.level;
	const bool two_stage = def.charge_ticks > 0;

	// Each player slot's live actor this tick (-1: none).
	int actor_of[kMaxPlayers];
	for (int &a : actor_of) {
		a = -1;
	}
	for (int i = 0; i < state_.actor_count; ++i) {
		const ActorState &s = state_.actors[i];
		if (s.active && s.player_slot >= 0 && s.player_slot < kMaxPlayers) {
			actor_of[s.player_slot] = i;
		}
	}

	const auto channeler_on = [&](int n) {
		for (int p = 0; p < kMaxPlayers; ++p) {
			if (raid_.players[p].channel_seam == n) {
				return p;
			}
		}
		return -1;
	};

	const auto extract_in_circle = [&](int n) {
		if (raid_.raid_over) {
			return;
		}
		for (int slot = 0; slot < kMaxPlayers; ++slot) {
			const int i = actor_of[slot];
			RaidPlayerState &rp = raid_.players[slot];
			if (i < 0 || state_.actors[i].ko || rp.outcome != RAID_RUNNING ||
					!within(state_.actors[i], level.seams[n], def.extract_radius_m)) {
				continue;
			}
			if (is_down(i)) {
				update_target_marks(i, EV_EXTRACT, t);
				down_.players[slot] = DownPlayer{}; // #926: it crawled into the light; a reviver's channel ends gone
			}
			rp.outcome = RAID_EXTRACTED;
			rp.outcome_tick = static_cast<int32_t>(t);
			rp.channel_seam = -1; // a tear of another seam ends with it: the player has left
			rp.channel_ticks = 0;
			emit(make_event(t, EV_EXTRACT, i, -1, -1, n));
			despawn_at(i, t); // no body: it left
			actor_of[slot] = -1;
		}
	};

	// (1) The clocks.
	for (int n = 0; n < kSeams; ++n) {
		SeamState &seam = raid_.seams[n];
		if (seam.phase == SEAM_CHARGING) {
			if (--seam.ticks_left <= 0) {
				seam.phase = SEAM_OPEN;
				seam.ticks_left = def.open_ticks;
				const int owner_actor = (seam.opened_by >= 0 && seam.opened_by < kMaxPlayers) ? actor_of[seam.opened_by] : -1;
				Event e = make_event(t, EV_SEAM_OPEN, owner_actor, -1, -1, n);
				e.x = static_cast<float>(level.seams[n].x);
				e.z = static_cast<float>(level.seams[n].z);
				emit(e);
			}
		} else if (seam.phase == SEAM_OPEN) {
			if (two_stage && seam.ticks_left <= 1 && channeler_on(n) >= 0) {
				seam.ticks_left = 1; // let an active 5s extraction channel finish or break before shutting
			} else if (--seam.ticks_left <= 0) {
				seam.phase = SEAM_SHUT;
				seam.ticks_left = def.shut_ticks;
				emit(make_event(t, EV_SEAM_SHUT, -1, -1, -1, n));
			}
		} else if (seam.phase == SEAM_SHUT) {
			if (--seam.ticks_left <= 0) {
				seam.phase = SEAM_DORMANT;
				seam.ticks_left = 0;
				seam.opened_by = -1;
				emit(make_event(t, EV_SEAM_READY, -1, -1, -1, n));
			}
		}
	}

	// (2) The tears of this tick. The first refusal that holds, in this order: over (not a player in the raid, or
	// the raid is over), dead, reach, early, shut, busy (a revive running too). A down player tears as a standing
	// one does (#1088; Pablo, 2026-11-14: "only tear a seam and eventually open doors").
	const PendingRaidAction *tears[kRaidActionRing];
	int tear_count = 0;
	for (const PendingRaidAction &p : raid_actions_) {
		if (p.tick == t && p.action.op == RAID_TEAR) {
			tears[tear_count++] = &p;
		}
	}
	for (int a = 1; a < tear_count; ++a) { // push order (seq); the ring's order is its free slots'
		const PendingRaidAction *p = tears[a];
		int b = a;
		for (; b > 0 && tears[b - 1]->seq > p->seq; --b) {
			tears[b] = tears[b - 1];
		}
		tears[b] = p;
	}
	for (int k = 0; k < tear_count; ++k) {
		const int i = tears[k]->actor;
		const int n = tears[k]->action.seam;
		const ActorState &s = state_.actors[i];
		const int slot = s.player_slot;
		const SeamState &seam = raid_.seams[n];
		int refusal = -1;
		if (!s.active || slot < 0 || slot >= kMaxPlayers || raid_.raid_over ||
				raid_.players[slot].outcome != RAID_RUNNING) {
			refusal = REFUSE_OVER;
		} else if (s.ko) {
			refusal = REFUSE_DEAD;
		} else if (!within(s, level.seams[n], def.reach_m)) {
			refusal = REFUSE_REACH;
		} else if (static_cast<int64_t>(t) < def.first_tear_tick) {
			refusal = REFUSE_EARLY;
		} else if (seam.phase == SEAM_SHUT) {
			refusal = REFUSE_SHUT;
		} else if (seam.phase == SEAM_CHARGING) {
			refusal = REFUSE_BUSY;
		} else if ((!two_stage && seam.phase == SEAM_OPEN) || raid_.players[slot].channel_seam >= 0 ||
				down_.players[slot].reviving >= 0 || down_.players[slot].executing >= 0) { // #836: a reviver (or an executor) tears nothing
			refusal = REFUSE_BUSY;
		} else if (channeler_on(n) >= 0) {
			refusal = REFUSE_BUSY;
		}
		if (refusal >= 0) {
			emit(make_event(t, EV_ITEM_REFUSED, i, -1, -1, RAID_TEAR, -1, -1, refusal));
			continue;
		}
		if (two_stage && seam.phase == SEAM_DORMANT) {
			SeamState &mut_seam = raid_.seams[n];
			mut_seam.phase = SEAM_CHARGING;
			mut_seam.ticks_left = def.charge_ticks;
			mut_seam.opened_by = slot;
			Event e = make_event(t, EV_SEAM_CHARGE, i, -1, -1, n);
			e.x = static_cast<float>(level.seams[n].x);
			e.z = static_cast<float>(level.seams[n].z);
			emit(e);
		} else {
			raid_.players[slot].channel_seam = n;
			raid_.players[slot].channel_ticks = 0;
			emit(make_event(t, EV_SEAM_CHANNEL, i, -1, -1, n));
		}
	}

	// (3) The channels. A hit is any EV_HIT on the channeller this tick (a hitbox's, a hazard's), damage or not;
	// they are the tail of events_, all stamped t.
	for (int n = 0; n < kSeams; ++n) {
		const int slot = channeler_on(n);
		if (slot < 0) {
			continue;
		}
		RaidPlayerState &rp = raid_.players[slot];
		const int i = actor_of[slot];
		if (i < 0) {
			// Its actor is gone without a KO (a despawn from outside the raid): nothing is left to end.
			rp.channel_seam = -1;
			rp.channel_ticks = 0;
			continue;
		}
		const ActorState &s = state_.actors[i];
		bool hit = false;
		for (auto e = events_.rbegin(); e != events_.rend() && e->tick == t && !hit; ++e) {
			hit = e->type == EV_HIT && e->other == i;
		}
		const PendingInput &in = pending_[i][t % kInputRing];
		int end = -1;
		if (s.ko) {
			end = CHANNEL_KO;
		} else if (hit) {
			end = CHANNEL_HIT;
		} else if (s.in_move_x != 0 || s.in_move_z != 0) {
			end = CHANNEL_MOVED;
		} else if (in.tick == t && (in.commands & raid_data_.rules.channel_interrupts) != 0) {
			end = CHANNEL_COMMAND;
		} else if (!within(s, level.seams[n], def.reach_m) || (two_stage && raid_.seams[n].phase != SEAM_OPEN)) {
			end = CHANNEL_REACH;
		}
		if (end < 0 && ++rp.channel_ticks < def.channel_ticks) {
			continue;
		}
		rp.channel_seam = -1;
		rp.channel_ticks = 0;
		emit(make_event(t, EV_SEAM_CHANNEL_END, i, -1, -1, n, 0, -1, end < 0 ? CHANNEL_DONE : end));
		if (end >= 0) {
			continue; // if dormant stays dormant; if stabilized two-stage stays stabilized so someone can retry
		}
		if (two_stage) {
			extract_in_circle(n);
			SeamState &seam = raid_.seams[n];
			seam.phase = SEAM_SHUT;
			seam.ticks_left = def.shut_ticks;
			emit(make_event(t, EV_SEAM_SHUT, -1, -1, -1, n));
		} else {
			SeamState &seam = raid_.seams[n];
			seam.phase = SEAM_OPEN;
			seam.ticks_left = def.open_ticks;
			seam.opened_by = slot;
			Event e = make_event(t, EV_SEAM_OPEN, i, -1, -1, n);
			e.x = static_cast<float>(level.seams[n].x);
			e.z = static_cast<float>(level.seams[n].z);
			emit(e);
		}
	}

	// (4) Extraction: legacy 1-stage portals auto-extract anyone inside an open seam. Two-stage portals only extract on
	// completing the stabilized 5s channel above.
	if (!two_stage) {
		for (int n = 0; n < kSeams; ++n) {
			if (raid_.seams[n].phase == SEAM_OPEN) {
				extract_in_circle(n);
			}
		}
	}
}

} // namespace combat
