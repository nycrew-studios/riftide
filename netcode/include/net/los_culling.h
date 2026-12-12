// Server-side Line-of-Sight (LOS) & Fog-of-War culling (#24, GDD §8.3).
// Computes per-peer visibility using World::line_clear(), hearing radius, Vision Flare
// reveal spheres, and Smoke Vial LOS-blocking cylinders, and redacts non-visible actors,
// unopened chests, and unsearched corpses from per-peer snapshots.
#pragma once

#include "combat/archer.h"
#include "combat/bots.h"
#include "combat/downed.h"
#include "combat/monster_drops.h"
#include "combat/phase1_contract.h"
#include "combat/raid.h"
#include "combat/search.h"
#include "combat/state.h"
#include "combat/status.h"
#include "combat/traversal.h"
#include "combat/wander.h"
#include "combat/world.h"

#include <cstdint>
#include <vector>

namespace net {

// Extensible Vision Flare sphere (Epic 12 gadget integration hook).
// team == 0 reveals to all peers; team > 0 reveals only to peers on that team.
struct FlareRevealZone {
	combat::Real x = 0;
	combat::Real y = 0;
	combat::Real z = 0;
	combat::Real radius_m = combat::Real(16.0);
	int32_t team = 0;
};

// Extensible Smoke Vial cylinder (Epic 12 gadget integration hook) blocking visual LOS rays.
struct SmokeCloudZone {
	combat::Real x = 0;
	combat::Real y = 0;
	combat::Real z = 0;
	combat::Real radius_m = combat::Real(4.5);
	combat::Real height_m = combat::Real(3.5);
};

struct LosCullingConfig {
	combat::Real max_sight_m = combat::Real(28.0);     // <= 0 disables range cap (wall/smoke LOS only)
	combat::Real hearing_radius_m = combat::Real(14.0); // ~14m hearing radius for moving/attacking/channeling actors
	combat::Real eye_height_m = combat::Real(1.25);
	combat::Real los_ray_radius_m = combat::Real(0.0);
	bool solo_ffa = false; // true in Solos queue so actors sharing a team bucket are not treated as teammates
	std::vector<FlareRevealZone> flares;
	std::vector<SmokeCloudZone> smokes;
};

enum VisibilityReason : uint8_t {
	VIS_NONE = 0,
	VIS_SELF = 1u << 0,
	VIS_TEAMMATE = 1u << 1,
	VIS_LOS = 1u << 2,
	VIS_HEARING = 1u << 3,
	VIS_FLARE = 1u << 4,
};

struct PeerVisibility {
	int32_t viewer_actor = -1;
	int32_t viewer_slot = -1;
	int32_t viewer_team = 0;
	combat::ActorMask actors;
	uint8_t actor_reason[combat::kMaxActors] = {};
	bool chest_items_visible[combat::kMaxChests] = {};
	bool body_visible[combat::kMaxBodies] = {};
	bool body_items_visible[combat::kMaxBodies] = {};
	bool player_held_visible[combat::kMaxPlayers] = {};
	bool pile_visible[combat::kMaxPiles] = {};
	// A projectile or hazard whose owner is hidden but which is itself in sight (desync review M3): the client cannot
	// simulate its spawn, so its appearance must bring a snapshot like any other reveal.
	bool projectile_visible[combat::kMaxProjectiles] = {};
	bool hazard_visible[combat::kMaxHazards] = {};
};

// True if segment [a, b] intersects the vertical cylinder [smoke.y, smoke.y + smoke.height_m] of radius smoke.radius_m.
bool segment_hits_smoke_cylinder(const combat::Vec3 &a, const combat::Vec3 &b, const SmokeCloudZone &smoke);

// True when an active non-KO actor is emitting audible actions (moving, attacking/casting, or channeling).
bool actor_is_audible(const combat::World &world, int actor);

// Additional presentation limit for a current mark. No hearing, spectator union or visibility linger.
bool mark_visible(const combat::World &world, int viewer, int target, const LosCullingConfig &cfg);

// Computes exact server-authoritative visibility for `viewer_actor`.
// When `!cfg.solo_ffa` and `viewer_actor` is KO'd or despawned, spectators inherit the union visibility of all living teammates.
void compute_peer_visibility(const combat::World &world, int viewer_actor, const LosCullingConfig &cfg,
		PeerVisibility &out, int viewer_team_override = -1);

// True if any actor, chest, body, corpse inventory, or ground pile transitioned from hidden -> visible.
bool visibility_has_new_reveals(const PeerVisibility &prev, const PeerVisibility &curr);
// True when an actor visible in `prev` is hidden in `curr`: its records stop, so the client must be told (a ghost
// otherwise keeps running on its latched inputs).
bool visibility_has_actor_losses(const PeerVisibility &prev, const PeerVisibility &curr);

// Redacts non-visible enemies, unopened chest inventories, unsearched corpse inventories, and non-visible drops/piles
// from mutable per-peer copies of the authoritative simulation states.
void redact_snapshot_for_peer(const combat::World &world, const PeerVisibility &vis, const LosCullingConfig &cfg,
		combat::State &state, combat::RaidState &raid, combat::DownState &down, combat::DropsState &drops,
		combat::SearchState &search, combat::StoreyState *storeys = nullptr, combat::BotsState *bots = nullptr,
		combat::ArcherState *archer = nullptr, combat::WanderState *wander = nullptr,
		combat::StatusState *statuses = nullptr);

} // namespace net
