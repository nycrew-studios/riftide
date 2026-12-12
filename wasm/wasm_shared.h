// Shared internal bridge between combat_wasm.cpp (offline/sim snapshot ABI)
// and net_wasm.cpp (Epic 4C ClientSession, EventLedger & Lobby codecs).
#pragma once

#include "combat/events.h"
#include "combat/mark_view.h"
#include "combat/replay.h"
#include "combat/world.h"

#include <cstddef>
#include <string>
#include <vector>

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#define CC_EXPORT EMSCRIPTEN_KEEPALIVE
#else
#define CC_EXPORT
#endif

namespace cc_wasm {

combat::MarkView online_marks();

struct RosterEntry {
	int actor_id = -1;
	int player_slot = -1;
	int team = 1;
	bool is_bot = false;
	std::string bot_level;
	std::string kind;
	std::string name;
};

// Stored by cc_init_poses for net::make_hello, net::pin_text, and net::ClientSession.
const combat::PoseTexts &pose_texts();
const std::string &merchants_text();
bool poses_initialized();

// Active world pointer: points to ClientSession::world() when online raid is active, else offline g_world.
// `confirmed_world` points to ClientSession::confirmed_world() for authoritative outcomes.
void set_online_world(const combat::World *world, const combat::World *confirmed_world,
		int hero_actor_id, int hero_player_slot, const std::vector<RosterEntry> &roster);
void clear_online_world();

// Refresh flat float buffers (actors, projectiles, hazards, shapes) from active world,
// and write events from an explicit list (e.g. EventLedger drained events).
void snapshot_active_world();
void write_events_buffer(const combat::World &w, const std::vector<combat::Event> &events);
void set_last_error(const std::string &err);

// Test-only scenario hooks (scenario_wasm.cpp, docs/testing/feel-harness.md): the offline world (null online or
// before a raid), a roster entry for a player the scenario spawned, every event of the last offline step (named and
// unforwarded ones too, before map_event_type), and the flat buffers refreshed after a scenario's own state change.
combat::World *offline_world();
void offline_roster_add(const RosterEntry &entry);
const std::vector<combat::Event> &last_offline_events();
void offline_refresh();

} // namespace cc_wasm
