// Bot players in a raid (#1015, bots.h; docs/research/bot-players.md, section 3.2 "Look after itself" and "Raid
// loop"). The fight is bots.cpp's; this is what a bot does round it, through the same input a person sends (a move
// vector, a camera yaw, commands) and the raid actions a person's keys push (RAID_OPEN, RAID_TAKE, RAID_TEAR), so the
// raid's own rules (items.cpp, search.cpp, seams.cpp, downed.cpp) decide every search, take, tear, extraction and
// crawl as for a person.
//
//   Drink  below heal_below_permille of its max health, once nothing has hit it for heal_safe_ticks (its health has
//          not dropped), with a tonic on its belt, free and not tearing a seam: TONIC. While the drink runs it stands
//          still, so the heal lands. This holds with an opponent known too.
// With no opponent known (none seen, heard or remembered) in a raid level, each tick:
//   Loot   unless its health is below leave_below_permille: the nearest chest or body it sees (within sight_m, no
//          rock between; no view cone, it looks round) that holds an item it wants, while its bag has a free slot.
//          It wants a potion, or an item worth at least loot_min_value; of those, potions first, then the most
//          valuable, then the lowest slot. It walks to within loot_stand_m and, within the raid's loot_reach_m,
//          opens the place (RAID_OPEN, #1010) and takes that item once its search has revealed the slot, one action
//          every loot_every_ticks. It picks by what the place holds, revealed or not.
//   Leave  once extract_after_ticks have passed, its bag is full or its health is below leave_below_permille: to
//          the nearest seam not healed shut (straight line), to within seam_stand_m (inside seam.extract_radius_m, so
//          the opening takes it). Dormant and tearable: RAID_TEAR (again every loot_every_ticks while refused); while
//          the channel runs it stands and sends nothing; open: it is in reach and the seam step extracts it; early
//          (before seam.first_tear_tick): it waits there.
//   Roam   else to the centre of a room of the level, round rock (brain_walk_to): within roam_arrive_m of it, or after
//          roam_room_ticks heading for it, the next, drawn from its rng among the other rooms.
// Down (a raid level), it crawls toward the nearest seam, whatever its phase; an open one takes it as it takes a
// standing player. Every number is poses/raid.json's bots block; every draw is the bot's own rng. Only BotsState, the
// bot's actor (its path), its pending input and the raid actions it pushes change; BotsState's raid tail joins
// raid_checksum() from the first tick a bot runs any of this (BotsState::raid_ever).
#include "combat/bots.h"

#include "combat/world.h"

#include "internal.h"

#include <algorithm>
#include <array>
#include <cstdint>
#include <limits>

namespace combat {

using namespace detail;

namespace {

// Below permille of max health.
bool below(const ActorState &s, int32_t permille) {
	return int64_t(s.hp) * 1000 < int64_t(permille) * std::max<int64_t>(s.max_hp, 0);
}

bool near(const ActorState &s, Real x, Real z, Real r) {
	const Real dx = x - s.pos.x;
	const Real dz = z - s.pos.z;
	return dx * dx + dz * dz <= r * r;
}

int toward_storey(const StoreysDef &def, const ActorState &actor, int from, int target) {
	std::array<int, kMaxStoreys> hops;
	hops.fill(-1);
	std::array<int, kMaxStoreys> pending;
	pending[0] = target;
	hops[target] = 0;
	int end = 1;
	for (int i = 0; i < end && hops[from] < 0; ++i) {
		for (const StoreyZone &zone : def.zones) {
			const int source = def.storey_at(zone.min_x);
			if (zone.to == pending[i] && hops[source] < 0) {
				hops[source] = hops[zone.to] + 1;
				pending[end++] = source;
			}
		}
	}
	if (hops[from] < 0) {
		return -1;
	}
	int best = -1;
	Real best_d2 = std::numeric_limits<Real>::max();
	for (size_t i = 0; i < def.zones.size(); ++i) {
		const StoreyZone &zone = def.zones[i];
		if (def.storey_at(zone.min_x) != from || hops[zone.to] != hops[from] - 1) {
			continue;
		}
		const Vec3 &approach = def.bot_approaches[i];
		const Real dx = approach.x - actor.pos.x;
		const Real dz = approach.z - actor.pos.z;
		const Real d2 = dx * dx + dz * dz;
		if (d2 < best_d2) {
			best = static_cast<int>(i);
			best_d2 = d2;
		}
	}
	return best;
}

} // namespace

void World::bot_raid_walk_to(int i, Real x, Real z) {
	const StoreysDef &def = traversal_def_.storeys;
	if (!def.bot_approaches.empty()) {
		const ActorState &actor = state_.actors[i];
		const int from = def.storey_at(actor.pos.x);
		const int target = def.storey_at(x);
		if (from >= 0 && target >= 0 && from != target) {
			const int next = toward_storey(def, actor, from, target);
			if (next >= 0) {
				const StoreyZone &zone = def.zones[next];
				const Vec3 at{(zone.min_x + zone.max_x) * Real(0.5), 0, (zone.min_z + zone.max_z) * Real(0.5)};
				const Real radius = data_.kinds[actor.kind].push_radius;
				const Vec3 feet{actor.pos.x, 0, actor.pos.z};
				const Vec3 goal = terrain_path_touches(feet, at, radius) ? def.bot_approaches[next] : at;
				brain_walk_to(i, goal.x, goal.z);
				return;
			}
		}
	}
	brain_walk_to(i, x, z);
}

bool World::bot_drink(int i, BotRaid &r, PendingInput &in, uint64_t t) {
	const ActorState &s = state_.actors[i];
	const ActorKindDef &kd = data_.kinds[s.kind];
	const int tonic = bound_move(kd, CMD_TONIC);
	if (tonic < 0) {
		return false;
	}
	if (s.move == tonic && s.move_frame < data_.moves[tonic].total()) {
		clear_path(state_.actors[i]);
		in.move_x = 0; // still, so the heal lands
		in.move_z = 0;
		r.goal = BOT_GOAL_DRINK;
		return true;
	}
	if (s.regen != 0) {
		return false; // SPEC-0002: its last drink is still coming in; another would throw the rest away
	}
	const int belt = data_.moves[tonic].belt_slot;
	if (belt >= 0 && belt < kBeltSlots && s.belt[belt] <= 0) {
		return false;
	}
	if (!below(s, bots_def_.heal_below_permille) || int64_t(t) - r.hit_tick < bots_def_.heal_safe_ticks ||
			(in_raid(s) && raid_.players[s.player_slot].channel_seam >= 0) || !frees_this_tick(s)) {
		return false;
	}
	clear_path(state_.actors[i]);
	in.commands |= bit(CMD_TONIC);
	in.move_x = 0;
	in.move_z = 0;
	r.goal = BOT_GOAL_DRINK;
	bots_.raid_ever = 1;
	return true;
}

void World::bot_raid(int i, BotPlayer &b, BotRaid &r, PendingInput &in, uint64_t t) {
	bots_.raid_ever = 1;
	if (r.act_timer > 0) {
		--r.act_timer;
	}
	const ActorState &s = state_.actors[i];
	if (bot_pull_lever(i, r, in, t)) {
		return;
	}
	if (!below(s, bots_def_.leave_below_permille) && bot_loot(i, r, in, t)) {
		return;
	}
	r.place = -1;
	r.index = -1;
	if (bot_leaving(i, t)) {
		bot_leave(i, r, t);
		return;
	}
	bot_roam(i, b, r);
}

bool World::bot_pull_lever(int i, BotRaid &r, PendingInput &in, uint64_t t) {
	if (!objectives_.on || objectives_level_.doors.empty()) {
		return false;
	}
	const ActorState &s = state_.actors[i];
	const int places = static_cast<int>(objectives_level_.places.size());
	for (int n = 0; n < places; ++n) {
		if (objectives_.places[n].channeller == i) {
			clear_path(state_.actors[i]);
			in.move_x = 0;
			in.move_z = 0;
			r.goal = BOT_GOAL_LOOT;
			return true;
		}
	}
	constexpr Real kLeverNoticeM = Real(5.5);
	const Real max_d2 = kLeverNoticeM * kLeverNoticeM;
	int pick = -1;
	Real best_d2 = max_d2;
	for (int n = 0; n < places; ++n) {
		const ObjectivePlaceDef &pd = objectives_level_.places[n];
		if (pd.kind != OBJECTIVE_LEVER || pd.door < 0) {
			continue;
		}
		if (objectives_.doors[pd.door].phase != DOOR_CLOSED || objectives_.places[n].channeller >= 0) {
			continue;
		}
		const Real dx = pd.x - s.pos.x;
		const Real dz = pd.z - s.pos.z;
		const Real d2 = dx * dx + dz * dz;
		if (d2 <= best_d2 && !rock_between(s.pos, Vec3{pd.x, s.pos.y, pd.z})) {
			pick = n;
			best_d2 = d2;
		}
	}
	if (pick < 0) {
		return false;
	}
	const ObjectivePlaceDef &pd = objectives_level_.places[pick];
	r.goal = BOT_GOAL_LOOT;
	if (near(s, pd.x, pd.z, objectives_def_.interact_reach_m * Real(0.85))) {
		clear_path(state_.actors[i]);
		steer_toward(i, pd.x, pd.z);
		in.move_x = 0;
		in.move_z = 0;
		if (r.act_timer == 0) {
			RaidAction a;
			a.op = RAID_INTERACT;
			a.index = pick;
			bot_raid_action(t, i, a);
			r.act_timer = bots_def_.loot_every_ticks;
		}
	} else {
		bot_raid_walk_to(i, pd.x, pd.z);
	}
	return true;
}

void World::bot_crawl(int i, BotRaid &r) {
	bots_.raid_ever = 1;
	r.goal = BOT_GOAL_CRAWL;
	r.seam = bot_nearest_seam(state_.actors[i], false);
	if (r.seam < 0) {
		clear_path(state_.actors[i]);
		return;
	}
	const RaidSpotDef &spot = raid_data_.level.seams[r.seam];
	bot_raid_walk_to(i, spot.x, spot.z);
}

bool World::bot_leaving(int i, uint64_t t) const {
	const ActorState &s = state_.actors[i];
	if (below(s, bots_def_.leave_below_permille) || int64_t(t) >= bots_def_.extract_after_ticks) {
		return true;
	}
	const RaidPlayerState &p = raid_.players[s.player_slot];
	const int bag = std::clamp(raid_data_.rules.bag_slots, 0, kMaxBagSlots);
	return std::none_of(p.bag, p.bag + bag, [](const ItemRef &it) { return it.def < 0; });
}

// The slot of the item the bot wants most in a chest or a body (and where that lies), or -1: nothing it wants, or
// not a place it can take from. The places as raid_take reads them (items.cpp).
int World::bot_best_item(int place, int index, Real &x, Real &z, bool rescue) const {
	const ItemRef *items = nullptr;
	int slots = 0;
	if (place == PLACE_CHEST && index >= 0 && index < kMaxChests && raid_.chests[index].active != 0) {
		if (locked_chest(place, index)) {
			return -1;
		}
		const ContainerState &c = raid_.chests[index];
		items = c.items;
		slots = std::clamp(raid_data_.rules.container_slots, 0, kMaxContainerSlots);
		x = c.x;
		z = c.z;
	} else if (place == PLACE_BODY && index >= 0 && index < state_.body_count && index < kMaxBodies &&
			state_.bodies[index].active != 0) {
		const BodyState &body = state_.bodies[index];
		if (body.player_slot >= 0 && body.player_slot < kMaxPlayers &&
				raid_.players[body.player_slot].outcome != RAID_RUNNING) {
			items = raid_.players[body.player_slot].held;
			slots = kWornSlots + std::clamp(raid_data_.rules.bag_slots, 0, kMaxBagSlots);
		} else if (const ItemRef *drops = monster_loot(index); drops != nullptr) {
			items = drops;
			slots = kDropSlots;
		}
		x = body.x;
		z = body.z;
	}
	const std::vector<ItemDef> &defs = raid_data_.items.items;
	int best = -1;
	int64_t best_score = -1;
	for (int k = 0; items != nullptr && k < slots; ++k) {
		const int def = items[k].def;
		if (def < 0 || static_cast<size_t>(def) >= defs.size()) {
			continue;
		}
		const ItemDef &d = defs[static_cast<size_t>(def)];
		const int64_t score = d.kind == ITEM_POTION || (rescue && def == raid_data_.rules.down.stranger_revive_item)
				? std::numeric_limits<int64_t>::max()
				: d.value >= bots_def_.loot_min_value ? int64_t(d.value)
													  : int64_t(-1);
		if (score > best_score) {
			best = k;
			best_score = score;
		}
	}
	return best;
}

// The nearest chest or body it sees with an item it wants; walks there and takes. False when there is none (or its
// bag is full).
bool World::bot_loot(int i, BotRaid &r, PendingInput &in, uint64_t t) {
	const ActorState &s = state_.actors[i];
	const RaidPlayerState &p = raid_.players[s.player_slot];
	const int bag = std::clamp(raid_data_.rules.bag_slots, 0, kMaxBagSlots);
	if (std::none_of(p.bag, p.bag + bag, [](const ItemRef &it) { return it.def < 0; })) {
		return false;
	}
	int pick_place = -1;
	int pick_index = -1;
	int pick_slot = -1;
	Real pick_x = 0;
	Real pick_z = 0;
	Real best_d2 = 0;
	const Real sight2 = bots_def_.sight_m * bots_def_.sight_m;
	const bool rescue = bot_has_squad(i);
	if (rescue && bots_.players[s.player_slot].saved_goal == BOT_GOAL_LOOT &&
			r.place == PLACE_CHEST && r.index >= 0 && static_cast<size_t>(r.index) < raid_data_.level.chests.size()) {
		// SPEC-0023 AC-8. Remember the location, not the contents. A squadmate
		// could empty the chest while this bot is away on a rescue.
		const RaidSpotDef &spot = raid_data_.level.chests[r.index].spot;
		if (!near(s, spot.x, spot.z, bots_def_.sight_m) || rock_between(s.pos, Vec3{spot.x, s.pos.y, spot.z})) {
			r.goal = BOT_GOAL_LOOT;
			bot_raid_walk_to(i, spot.x, spot.z);
			return true;
		}
	}
	const auto consider = [&](int place, int index) {
		Real x = 0;
		Real z = 0;
		const int slot = bot_best_item(place, index, x, z, rescue);
		if (slot < 0) {
			return;
		}
		const Real dx = x - s.pos.x;
		const Real dz = z - s.pos.z;
		const Real d2 = dx * dx + dz * dz;
		if (d2 > sight2 || (pick_place >= 0 && d2 >= best_d2) || rock_between(s.pos, Vec3{x, s.pos.y, z})) {
			return;
		}
		pick_place = place;
		pick_index = index;
		pick_slot = slot;
		pick_x = x;
		pick_z = z;
		best_d2 = d2;
	};
	if (rescue && bots_.players[s.player_slot].saved_goal == BOT_GOAL_LOOT) {
		consider(r.place, r.index);
		if (pick_place < 0) bots_.players[s.player_slot].saved_goal = BOT_GOAL_NONE;
	}
	const bool returning = pick_place >= 0;
	for (int c = 0; !returning && c < kMaxChests; ++c) {
		consider(PLACE_CHEST, c);
	}
	for (int n = 0; !returning && n < state_.body_count && n < kMaxBodies; ++n) {
		consider(PLACE_BODY, n);
	}
	if (pick_place < 0) {
		return false;
	}
	r.goal = BOT_GOAL_LOOT;
	r.place = pick_place;
	r.index = pick_index;
	if (!near(s, pick_x, pick_z, bots_def_.loot_stand_m)) {
		bot_raid_walk_to(i, pick_x, pick_z);
	} else {
		clear_path(state_.actors[i]);
		steer_toward(i, pick_x, pick_z); // stands facing it
		in.move_x = 0;
		in.move_z = 0;
	}
	if (r.act_timer == 0 && near(s, pick_x, pick_z, raid_data_.rules.loot_reach_m)) {
		// #1010: it opens the place, then takes the item once its search has revealed that slot.
		const SearchOpen &o = search_.open[s.player_slot];
		const bool open = o.place == pick_place && o.index == pick_index;
		if (open && !search_revealed(s.player_slot, pick_place, pick_index, pick_slot)) {
			return true; // the scan runs: it stands and waits
		}
		RaidAction a;
		a.op = open ? RAID_TAKE : RAID_OPEN;
		a.place = pick_place;
		a.index = pick_index;
		a.slot = open ? pick_slot : -1;
		bot_raid_action(t, i, a);
		if (returning && open) bots_.players[s.player_slot].saved_goal = BOT_GOAL_NONE;
		r.act_timer = bots_def_.loot_every_ticks;
	}
	return true;
}

void World::bot_leave(int i, BotRaid &r, uint64_t t) {
	const ActorState &s = state_.actors[i];
	r.goal = BOT_GOAL_LEAVE;
	BotPlayer &bot = bots_.players[s.player_slot];
	const bool returning = bot.saved_goal == BOT_GOAL_LEAVE;
	if (!returning || r.seam < 0 || r.seam >= kSeams || raid_.seams[r.seam].phase == SEAM_SHUT) {
		r.seam = bot_nearest_seam(s, true);
		if (returning) bot.saved_goal = BOT_GOAL_NONE;
	}
	if (r.seam < 0) {
		clear_path(state_.actors[i]);
		return;
	}
	const RaidSpotDef &spot = raid_data_.level.seams[r.seam];
	if (raid_.players[s.player_slot].channel_seam >= 0) {
		if (returning) bot.saved_goal = BOT_GOAL_NONE;
		clear_path(state_.actors[i]); // tearing: stand and send nothing, so the channel runs
		return;
	}
	if (!near(s, spot.x, spot.z, bots_def_.seam_stand_m)) {
		bot_raid_walk_to(i, spot.x, spot.z);
		return;
	}
	clear_path(state_.actors[i]);
	const SeamState &seam = raid_.seams[r.seam];
	const bool two_stage = raid_data_.rules.seam.charge_ticks > 0;
	const bool ready_to_tear = seam.phase == SEAM_DORMANT || (two_stage && seam.phase == SEAM_OPEN);
	bool busy_channel = false;
	if (two_stage && seam.phase == SEAM_OPEN) {
		for (int p = 0; p < kMaxPlayers; ++p) {
			if (raid_.players[p].channel_seam == r.seam) {
				busy_channel = true;
				break;
			}
		}
	}
	if (ready_to_tear && !busy_channel && int64_t(t) >= raid_data_.rules.seam.first_tear_tick && r.act_timer == 0) {
		RaidAction a;
		a.op = RAID_TEAR;
		a.seam = r.seam;
		bot_raid_action(t, i, a);
		r.act_timer = bots_def_.loot_every_ticks;
	}
}

void World::bot_roam(int i, BotPlayer &b, BotRaid &r) {
	r.goal = BOT_GOAL_ROAM;
	const ActorState &s = state_.actors[i];
	const std::vector<RoomDef> &rooms = data_.arena.rooms;
	const int n = static_cast<int>(rooms.size());
	if (n == 0) {
		clear_path(state_.actors[i]);
		return;
	}
	const auto centre = [&](int k, Real &x, Real &z) {
		x = (rooms[static_cast<size_t>(k)].min_x + rooms[static_cast<size_t>(k)].max_x) * Real(0.5);
		z = (rooms[static_cast<size_t>(k)].min_z + rooms[static_cast<size_t>(k)].max_z) * Real(0.5);
	};
	Real x = 0;
	Real z = 0;
	bool pick = r.room < 0 || r.room >= n;
	if (!pick) {
		centre(r.room, x, z);
		r.room_ticks = std::min(r.room_ticks + 1, INT32_MAX - 1);
		pick = near(s, x, z, bots_def_.roam_arrive_m) || r.room_ticks >= bots_def_.roam_room_ticks;
	}
	if (pick) {
		const int from = (r.room >= 0 && r.room < n) ? r.room : room_at(s.pos.x, s.pos.z);
		if (n == 1) {
			r.room = 0;
		} else if (from < 0) {
			r.room = static_cast<int32_t>(bot_next(b) % static_cast<uint32_t>(n));
		} else {
			const int k = static_cast<int>(bot_next(b) % static_cast<uint32_t>(n - 1));
			r.room = k >= from ? k + 1 : k; // any room but the one it is in or came to
		}
		r.room_ticks = 0;
		centre(r.room, x, z);
	}
	bot_raid_walk_to(i, x, z);
}

// The nearest of the level's seams, straight line; skip_shut leaves out those healed shut unless all are.
int World::bot_nearest_seam(const ActorState &s, bool skip_shut) const {
	int best = -1;
	Real best_d2 = 0;
	for (int pass = 0; pass < 2 && best < 0; ++pass) {
		for (int n = 0; n < kSeams; ++n) {
			if (pass == 0 && skip_shut && raid_.seams[n].phase == SEAM_SHUT) {
				continue;
			}
			const Real dx = raid_data_.level.seams[n].x - s.pos.x;
			const Real dz = raid_data_.level.seams[n].z - s.pos.z;
			const Real d2 = dx * dx + dz * dz;
			if (best < 0 || d2 < best_d2) {
				best = n;
				best_d2 = d2;
			}
		}
	}
	return best;
}

} // namespace combat
