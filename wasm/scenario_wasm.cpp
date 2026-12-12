// Test-only scenario ABI (docs/testing/feel-harness.md): what web/src/sim/scenarioAbi.ts needs to script a squad
// over the offline world without a human or a bot brain. It adds no rule: players spawn through World::spawn, inputs
// and commands go through the same pending-input queue as cc_set_input_and_step, and a health write goes through
// snapshot/restore like cc_teleport_actor. The game never calls these; tests and the ?trace=1 client hook do.
#include "wasm_shared.h"

#include "combat/command.h"
#include "combat/downed.h"
#include "combat/events.h"
#include "combat/raid.h"
#include "combat/stacks.h"
#include "combat/state.h"
#include "combat/world.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>

namespace {

using nlohmann::json;

std::string g_scn_json;

} // namespace

extern "C" {

// A player of `kind` on `team` at (x, z) facing yaw_deg, driven only by cc_scn_queue_input (no bot brain). with_kit:
// the bots' raid kit (World::give_bot_kit) when the level is a raid. Returns its actor id, -1 when refused.
CC_EXPORT int cc_scn_spawn_player(const char *kind, int team, float x, float z, float yaw_deg, int with_kit) {
	combat::World *w = cc_wasm::offline_world();
	if (w == nullptr || kind == nullptr) {
		cc_wasm::set_last_error("cc_scn_spawn_player: no offline raid");
		return -1;
	}
	combat::Loadout loadout;
	loadout.belt[0] = 2; // as cc_start_raid's fallback tonic count
	const int id = w->spawn(kind, team, loadout, combat::SpawnSpot{x, z, yaw_deg});
	if (id < 0) {
		cc_wasm::set_last_error(w->last_error());
		return -1;
	}
	if (with_kit != 0 && w->raid_data().ready) {
		w->give_bot_kit(id);
	}
	const int slot = w->state().actors[id].player_slot;
	cc_wasm::offline_roster_add(cc_wasm::RosterEntry{id, slot, team, false, "", kind, "P" + std::to_string(slot)});
	w->drain_events(); // the spawn's own events belong to the setup, as in downed_test.cpp's down_world
	cc_wasm::offline_refresh();
	return id;
}

// Move, aim and the commands in cmd_mask (bit = combat::Command) for `actor` on the next tick. Several actors may be
// queued before one cc_set_input_and_step(-1, ...) steps them together.
CC_EXPORT int cc_scn_queue_input(int actor, float move_x, float move_z, float aim_yaw, uint32_t cmd_mask) {
	combat::World *w = cc_wasm::offline_world();
	if (w == nullptr || !w->valid_actor(actor)) {
		return 0;
	}
	const uint64_t next_tick = w->tick() + 1;
	w->set_move_input(actor, next_tick, move_x, move_z, 0.0f, 0.0f, aim_yaw, true);
	for (int b = 0; b < combat::CMD_COUNT; ++b) {
		if ((cmd_mask & (1u << b)) != 0u) {
			w->push_command(actor, next_tick, b);
		}
	}
	return 1;
}

// Sets an actor's health (test setup only, as combat_core/tests/test_util.h set_hp).
CC_EXPORT int cc_scn_set_hp(int actor, int hp) {
	combat::World *w = cc_wasm::offline_world();
	if (w == nullptr || !w->valid_actor(actor)) {
		return 0;
	}
	auto st = std::make_unique<combat::State>(w->state());
	st->actors[actor].hp = hp;
	w->restore(*st);
	cc_wasm::offline_refresh();
	return 1;
}

// SPEC-0003 test setup: puts `count` of item `item_id` (items.json) in `actor`'s raid inventory, through
// raid_snapshot/raid_restore as cc_scn_set_hp does through restore. slot -1: the first free bag slot after the safe
// slot; 0..3: the utility slot utility_1..utility_4 (replacing what it held). The item is the raid's (owner -1, not
// found in raid). Returns 1, or 0 for no raid, no such actor or item, a count outside 1..its stack, or no free slot.
CC_EXPORT int cc_scn_give_item(int actor, const char *item_id, int count, int slot) {
	combat::World *w = cc_wasm::offline_world();
	if (w == nullptr || item_id == nullptr || !w->valid_actor(actor) || !w->raid_data().ready) {
		cc_wasm::set_last_error("cc_scn_give_item: no offline raid or no such actor");
		return 0;
	}
	const int pslot = w->state().actors[actor].player_slot;
	const int def = w->raid_data().items.find(item_id);
	if (pslot < 0 || pslot >= combat::kMaxPlayers || def < 0 || !combat::stack_fits(w->raid_data().items, def, count) ||
			count < 1 || slot < -1 || slot > 3) {
		cc_wasm::set_last_error(std::string("cc_scn_give_item: bad player, item, count or slot for ") + item_id);
		return 0;
	}
	auto raid = std::make_unique<combat::RaidState>(w->raid_snapshot());
	combat::RaidPlayerState &p = raid->players[pslot];
	combat::ItemRef *at = nullptr;
	if (slot >= 0) {
		at = &p.worn[combat::WORN_UTILITY + slot];
	} else {
		const int bag = std::min(w->raid_data().rules.bag_slots, combat::kMaxBagSlots);
		for (int b = combat::kSafeBagSlot + 1; b < bag && at == nullptr; ++b) {
			at = p.bag[b].def < 0 ? &p.bag[b] : nullptr;
		}
	}
	if (at == nullptr) {
		cc_wasm::set_last_error("cc_scn_give_item: no free bag slot");
		return 0;
	}
	*at = combat::stacked(combat::ItemRef{static_cast<int16_t>(def), 0, -1, 0}, count);
	w->raid_restore(*raid);
	cc_wasm::offline_refresh();
	return 1;
}

// SPEC-0003: an actor's raid inventory, {"bag": [{"slot", "id", "count"}], "worn": [{"slot", "id", "count"}]} for
// every slot in use (worn slot numbers are combat::WornSlot: utility_1 is 5), {} when it is no raid player.
CC_EXPORT const char *cc_scn_items_json(int actor) {
	const combat::World *w = cc_wasm::offline_world();
	json out = json::object();
	if (w != nullptr && w->valid_actor(actor) && w->raid_data().ready) {
		const int pslot = w->state().actors[actor].player_slot;
		if (pslot >= 0 && pslot < combat::kMaxPlayers) {
			const combat::RaidPlayerState &p = w->raid_state().players[pslot];
			const auto &defs = w->raid_data().items.items;
			const auto list = [&](const combat::ItemRef *refs, int n) {
				json a = json::array();
				for (int k = 0; k < n; ++k) {
					if (refs[k].def >= 0 && refs[k].def < static_cast<int>(defs.size())) {
						a.push_back(json{{"slot", k}, {"id", defs[refs[k].def].id}, {"count", combat::item_count(refs[k])}});
					}
				}
				return a;
			};
			out = json{{"bag", list(p.bag, combat::kMaxBagSlots)}, {"worn", list(p.worn, combat::kWornSlots)}};
		}
	}
	g_scn_json = out.dump();
	return g_scn_json.c_str();
}

// Every event of the last offline step, forwarded to the client or not, with combat_core's names.
CC_EXPORT const char *cc_scn_events_json() {
	json out = json::array();
	for (const combat::Event &e : cc_wasm::last_offline_events()) {
		out.push_back(json{
				{"tick", static_cast<uint64_t>(e.tick)},
				{"type", e.type},
				{"name", combat::event_name(e.type)},
				{"actor", e.actor},
				{"other", e.other},
				{"move", e.move},
				{"value", e.value},
				{"value2", e.value2},
				{"reaction", e.reaction},
				{"detail", e.detail},
				{"x", e.x},
				{"z", e.z},
		});
	}
	g_scn_json = out.dump();
	return g_scn_json.c_str();
}

// An actor's DownState entry (downed.h), {"player": false} when it is no player.
CC_EXPORT const char *cc_scn_down_json(int actor) {
	const combat::World *w = cc_wasm::offline_world();
	json out = json{{"player", false}};
	if (w != nullptr && w->valid_actor(actor)) {
		const int slot = w->state().actors[actor].player_slot;
		if (slot >= 0 && slot < combat::kMaxPlayers) {
			const combat::DownPlayer &d = w->down_state().players[slot];
			const combat::DownDef &dd = w->raid_data().rules.down;
			out = json{
					{"player", true},
					{"slot", slot},
					{"down", d.down != 0},
					{"pool", d.pool},
					{"reviverSlot", d.reviver},
					{"revivingSlot", d.reviving},
					{"executingSlot", d.executing},
					{"channelTicks", d.channel_ticks},
					{"downer", d.downer},
					{"downTick", d.down_tick},
					{"reviveChannelTicks", w->down_state().channels[slot].ticks}, // SPEC-0003: as a reviver, 0 = none
					{"reviveStone", w->down_state().channels[slot].stone},
					{"rules",
							{{"bleedTicks", dd.bleed_ticks},
									{"hp", dd.hp},
									{"crawlSpeedMps", dd.crawl_speed_mps},
									{"reviveTicks", dd.revive_ticks},
									{"reviveReachM", dd.revive_reach_m},
									{"reviveHpPermille", dd.revive_hp_permille},
									{"executeTicks", dd.execute_ticks},
									{"crawlBleedPermille", dd.crawl_bleed_permille},
									{"strangerReviveItem", dd.stranger_revive_item >= 0 &&
															dd.stranger_revive_item < static_cast<int>(w->raid_data().items.items.size())
													? json(w->raid_data().items.items[dd.stranger_revive_item].id)
													: json(nullptr)}}},
			};
		}
	}
	g_scn_json = out.dump();
	return g_scn_json.c_str();
}

} // extern "C"
