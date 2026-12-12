// Server-side LOS & Fog-of-War culling implementation (#24, GDD §8.3).
#include "net/los_culling.h"

#include <algorithm>
#include <cmath>

namespace net {

namespace {

constexpr combat::Real kDefaultLootReachM = combat::Real(2.5);
constexpr combat::Real kReachEpsilonM = combat::Real(0.05);

inline combat::Real dist_sq_xz(combat::Real ax, combat::Real az, combat::Real bx, combat::Real bz) {
	const combat::Real dx = ax - bx;
	const combat::Real dz = az - bz;
	return dx * dx + dz * dz;
}

inline combat::Real dist_sq_3d(const combat::Vec3 &a, const combat::Vec3 &b) {
	const combat::Real dx = a.x - b.x;
	const combat::Real dy = a.y - b.y;
	const combat::Real dz = a.z - b.z;
	return dx * dx + dy * dy + dz * dz;
}

inline combat::Vec3 actor_eye_pos(const combat::World &world, const combat::ActorState &a, combat::Real eye_height_m) {
	return combat::Vec3{a.pos.x, world.ground_at(a.pos.x, a.pos.z) + a.pos.y + eye_height_m, a.pos.z};
}

inline bool is_teammate(const combat::ActorState &viewer, const combat::ActorState &other, const LosCullingConfig &cfg) {
	return !cfg.solo_ffa && viewer.team > 0 && other.team == viewer.team;
}

inline bool is_team_value_teammate(int32_t viewer_team, int32_t other_team, const LosCullingConfig &cfg) {
	return !cfg.solo_ffa && viewer_team > 0 && other_team == viewer_team;
}

bool point_in_flare(const combat::Vec3 &pt, int32_t viewer_team, const LosCullingConfig &cfg) {
	for (const FlareRevealZone &flare : cfg.flares) {
		if (flare.radius_m <= 0) {
			continue;
		}
		if (flare.team != 0 && (cfg.solo_ffa || flare.team != viewer_team)) {
			continue;
		}
		const combat::Vec3 center{flare.x, flare.y, flare.z};
		if (dist_sq_3d(pt, center) <= flare.radius_m * flare.radius_m) {
			return true;
		}
	}
	return false;
}

bool visual_los_clear(
		const combat::World &world, const combat::Vec3 &from, const combat::Vec3 &to, const LosCullingConfig &cfg) {
	if (cfg.max_sight_m > 0 && dist_sq_xz(from.x, from.z, to.x, to.z) > cfg.max_sight_m * cfg.max_sight_m) {
		return false;
	}
	for (const SmokeCloudZone &smoke : cfg.smokes) {
		if (segment_hits_smoke_cylinder(from, to, smoke)) {
			return false;
		}
	}
	combat::Vec3 blocked{};
	return world.line_clear(from.x, from.y, from.z, to.x, to.y, to.z, cfg.los_ray_radius_m, blocked);
}

int find_actor_for_slot(const combat::State &state, int32_t slot) {
	if (slot < 0 || slot >= combat::kMaxPlayers) {
		return -1;
	}
	const int32_t n = std::min(state.actor_count, combat::kMaxActors);
	for (int i = 0; i < n; ++i) {
		if (state.actors[i].active && state.actors[i].player_slot == slot) {
			return i;
		}
	}
	return -1;
}

} // namespace

bool segment_hits_smoke_cylinder(const combat::Vec3 &a, const combat::Vec3 &b, const SmokeCloudZone &smoke) {
	if (smoke.radius_m <= 0) {
		return false;
	}
	const combat::Real r2 = smoke.radius_m * smoke.radius_m;
	const combat::Real dx = b.x - a.x;
	const combat::Real dz = b.z - a.z;
	const combat::Real fx = a.x - smoke.x;
	const combat::Real fz = a.z - smoke.z;
	const combat::Real aa = dx * dx + dz * dz;

	combat::Real t_lo = 0;
	combat::Real t_hi = 1;
	if (aa < combat::Real(1e-8)) {
		if (fx * fx + fz * fz > r2) {
			return false;
		}
	} else {
		const combat::Real bb = 2 * (fx * dx + fz * dz);
		const combat::Real cc = fx * fx + fz * fz - r2;
		const combat::Real disc = bb * bb - 4 * aa * cc;
		if (disc < 0) {
			return false;
		}
		const combat::Real s = std::sqrt(disc);
		const combat::Real inv = combat::Real(0.5) / aa;
		const combat::Real t0 = (-bb - s) * inv;
		const combat::Real t1 = (-bb + s) * inv;
		t_lo = std::max(combat::Real(0), std::min(t0, t1));
		t_hi = std::min(combat::Real(1), std::max(t0, t1));
		if (t_lo > t_hi) {
			return false;
		}
	}

	if (smoke.height_m <= 0) {
		return true;
	}
	const combat::Real y0 = a.y + (b.y - a.y) * t_lo;
	const combat::Real y1 = a.y + (b.y - a.y) * t_hi;
	const combat::Real seg_y_min = std::min(y0, y1);
	const combat::Real seg_y_max = std::max(y0, y1);
	const combat::Real cyl_y_min = smoke.y - combat::Real(0.25);
	const combat::Real cyl_y_max = smoke.y + smoke.height_m;
	return seg_y_max >= cyl_y_min && seg_y_min <= cyl_y_max;
}

bool mark_visible(const combat::World &world, int viewer, int target, const LosCullingConfig &cfg) {
	if (!world.valid_actor(viewer) || !world.valid_actor(target)) {
		return false;
	}
	const auto &from = world.state().actors[viewer];
	const auto &to = world.state().actors[target];
	const auto eye = actor_eye_pos(world, to, cfg.eye_height_m);
	return point_in_flare(eye, from.team, cfg) || point_in_flare(actor_eye_pos(world, to, 0), from.team, cfg) ||
			visual_los_clear(world, actor_eye_pos(world, from, cfg.eye_height_m), eye, cfg);
}

bool actor_is_audible(const combat::World &world, int actor) {
	if (!world.valid_actor(actor)) {
		return false;
	}
	const combat::ActorState &a = world.state().actors[actor];
	if (!a.active || a.ko) {
		return false;
	}
	if (a.moved != 0 || a.walking != 0 || std::fabs(a.in_move_x) > combat::Real(0.05) ||
			std::fabs(a.in_move_z) > combat::Real(0.05)) {
		return true;
	}
	if (a.move >= 0 || a.charging != 0) {
		return true;
	}
	const int32_t slot = a.player_slot;
	if (slot >= 0 && slot < combat::kMaxPlayers) {
		if (world.raid_state().players[slot].channel_seam >= 0) {
			return true;
		}
		if (world.down_state().players[slot].reviving >= 0 || world.down_state().players[slot].executing >= 0) {
			return true;
		}
		if (world.search_state().open[slot].place != combat::PLACE_NONE) {
			return true;
		}
	}
	return false;
}

void compute_peer_visibility(const combat::World &world, int viewer_actor, const LosCullingConfig &cfg,
		PeerVisibility &out, int viewer_team_override) {
	out = PeerVisibility{};
	const combat::State &st = world.state();
	const int32_t actor_limit = std::min(st.actor_count, combat::kMaxActors);
	const bool viewer_valid = viewer_actor >= 0 && viewer_actor < actor_limit;
	const bool viewer_active = viewer_valid && st.actors[viewer_actor].active != 0;
	const bool viewer_alive = viewer_active && st.actors[viewer_actor].ko == 0;
	const int32_t effective_team = (viewer_active && st.actors[viewer_actor].team > 0)
			? st.actors[viewer_actor].team
			: (viewer_team_override > 0 ? viewer_team_override : 0);

	std::vector<int> observers;
	if (viewer_alive) {
		observers.push_back(viewer_actor);
	} else {
		if (!cfg.solo_ffa && effective_team > 0) {
			for (int i = 0; i < actor_limit; ++i) {
				if (st.actors[i].active != 0 && st.actors[i].ko == 0 && st.actors[i].team == effective_team) {
					observers.push_back(i);
				}
			}
		}
		if (observers.empty() && viewer_active) {
			observers.push_back(viewer_actor);
		}
	}
	if (observers.empty()) {
		return;
	}

	out.viewer_actor = viewer_actor;
	out.viewer_slot = viewer_active ? st.actors[viewer_actor].player_slot : -1;
	out.viewer_team = effective_team;

	std::vector<combat::Vec3> observer_eyes;
	observer_eyes.reserve(observers.size());
	for (int obs : observers) {
		observer_eyes.push_back(actor_eye_pos(world, st.actors[obs], cfg.eye_height_m));
	}
	const combat::Real hear_r2 = cfg.hearing_radius_m > 0 ? cfg.hearing_radius_m * cfg.hearing_radius_m : combat::Real(0);

	for (int i = 0; i < actor_limit; ++i) {
		const combat::ActorState &target = st.actors[i];
		if (!target.active) {
			continue;
		}
		if (i == viewer_actor) {
			out.actors.set(i);
			out.actor_reason[i] = VIS_SELF;
			continue;
		}
		if (is_team_value_teammate(effective_team, target.team, cfg)) {
			out.actors.set(i);
			out.actor_reason[i] = VIS_TEAMMATE;
			continue;
		}
		if (world.hidden(i)) {
			continue;
		}

		uint8_t reason = VIS_NONE;
		const combat::Vec3 target_eye = actor_eye_pos(world, target, cfg.eye_height_m);
		const combat::Vec3 target_feet{
				target.pos.x, world.ground_at(target.pos.x, target.pos.z) + target.pos.y, target.pos.z};
		if (point_in_flare(target_feet, effective_team, cfg) || point_in_flare(target_eye, effective_team, cfg)) {
			reason |= VIS_FLARE;
		}
		for (size_t oi = 0; oi < observers.size(); ++oi) {
			const combat::ActorState &obs_actor = st.actors[observers[oi]];
			if (cfg.hearing_radius_m > 0 &&
					dist_sq_xz(obs_actor.pos.x, obs_actor.pos.z, target.pos.x, target.pos.z) <= hear_r2 &&
					actor_is_audible(world, i)) {
				reason |= VIS_HEARING;
			}
			if (visual_los_clear(world, observer_eyes[oi], target_eye, cfg)) {
				reason |= VIS_LOS;
			}
		}

		if (reason != VIS_NONE) {
			out.actors.set(i);
			out.actor_reason[i] = reason;
		}
	}

	const combat::Real raw_reach = world.raid_data().rules.loot_reach_m;
	const combat::Real loot_reach = (raw_reach > 0 ? raw_reach : kDefaultLootReachM) + kReachEpsilonM;
	const combat::Real loot_r2 = loot_reach * loot_reach;

	const combat::RaidState &raid = world.raid_state();
	const combat::SearchState &search = world.search_state();
	const int32_t vslot = viewer_active ? out.viewer_slot : -1;

	// A chest's items are seen by whoever is in reach and has searched or opened it: the viewer, or a teammate, whose
	// takes the client re-simulates and would refuse from an emptied chest (desync review C4).
	std::vector<std::pair<int32_t, int32_t>> lookers; // (actor, player slot)
	if (viewer_active && vslot >= 0 && vslot < combat::kMaxPlayers) {
		lookers.emplace_back(viewer_actor, vslot);
	}
	if (!cfg.solo_ffa && effective_team > 0) {
		for (int p = 0; p < combat::kMaxPlayers; ++p) {
			const int a = p == vslot ? -1 : find_actor_for_slot(st, p);
			if (a >= 0 && st.actors[a].active && st.actors[a].ko == 0 && st.actors[a].team == effective_team) {
				lookers.emplace_back(a, p);
			}
		}
	}
	for (const auto &[looker, lslot] : lookers) {
		const combat::ActorState &who = st.actors[looker];
		for (int c = 0; c < combat::kMaxChests; ++c) {
			const combat::ContainerState &chest = raid.chests[c];
			if (chest.active == 0 || out.chest_items_visible[c]) {
				continue;
			}
			const bool in_reach = dist_sq_xz(who.pos.x, who.pos.z, chest.x, chest.z) <= loot_r2;
			const bool open_now = search.open[lslot].place == combat::PLACE_CHEST && search.open[lslot].index == c;
			const bool searched = search.chest[lslot][c] > 0;
			if (in_reach && (open_now || searched)) {
				out.chest_items_visible[c] = true;
			}
		}
	}

	const int32_t body_limit = std::min(st.body_count, combat::kMaxBodies);
	for (int b = 0; b < body_limit; ++b) {
		const combat::BodyState &body = st.bodies[b];
		if (body.active == 0) {
			continue;
		}
		const bool in_reach = viewer_active &&
				dist_sq_xz(st.actors[viewer_actor].pos.x, st.actors[viewer_actor].pos.z, body.x, body.z) <= loot_r2;
		const combat::Vec3 body_pos{body.x, world.ground_at(body.x, body.z) + combat::Real(0.5), body.z};
		bool visible = is_team_value_teammate(effective_team, body.team, cfg) || in_reach ||
				point_in_flare(body_pos, effective_team, cfg);
		if (!visible) {
			for (const combat::Vec3 &obs_eye : observer_eyes) {
				if (visual_los_clear(world, obs_eye, body_pos, cfg)) {
					visible = true;
					break;
				}
			}
		}
		if (visible) {
			out.body_visible[b] = true;
		}
		if (in_reach && vslot >= 0 && vslot < combat::kMaxPlayers) {
			const bool open_now = search.open[vslot].place == combat::PLACE_BODY && search.open[vslot].index == b;
			const bool searched = search.body_tick[b] == body.tick && search.body[vslot][b] > 0;
			if (open_now || searched) {
				out.body_items_visible[b] = true;
				if (body.player_slot >= 0 && body.player_slot < combat::kMaxPlayers) {
					out.player_held_visible[body.player_slot] = true;
				}
			}
		}
	}
	if (vslot >= 0 && vslot < combat::kMaxPlayers) {
		out.player_held_visible[vslot] = true;
	}

	for (int i = 0; i < combat::kMaxPiles; ++i) {
		const combat::ContainerState &pile = raid.piles[i];
		if (pile.active == 0) {
			continue;
		}
		const bool in_reach = viewer_active &&
				dist_sq_xz(st.actors[viewer_actor].pos.x, st.actors[viewer_actor].pos.z, pile.x, pile.z) <= loot_r2;
		const combat::Vec3 pile_pos{pile.x, world.ground_at(pile.x, pile.z) + combat::Real(0.4), pile.z};
		bool visible = in_reach || point_in_flare(pile_pos, effective_team, cfg);
		if (!visible) {
			for (const combat::Vec3 &obs_eye : observer_eyes) {
				if (visual_los_clear(world, obs_eye, pile_pos, cfg)) {
					visible = true;
					break;
				}
			}
		}
		if (visible) {
			out.pile_visible[i] = true;
		}
	}

	const auto seen_by_observers = [&](const combat::Vec3 &pt) {
		if (point_in_flare(pt, effective_team, cfg)) {
			return true;
		}
		for (const combat::Vec3 &obs_eye : observer_eyes) {
			if (visual_los_clear(world, obs_eye, pt, cfg)) {
				return true;
			}
		}
		return false;
	};
	const auto owner_hidden = [&](int32_t owner) {
		return owner < 0 || owner >= combat::kMaxActors || !out.actors.test(owner);
	};
	for (int k = 0; k < combat::kMaxProjectiles; ++k) {
		const combat::ProjectileState &pr = st.projectiles[k];
		if (pr.active != 0 && owner_hidden(pr.owner) && seen_by_observers(pr.pos)) {
			out.projectile_visible[k] = true;
		}
	}
	for (int k = 0; k < combat::kMaxHazards; ++k) {
		const combat::HazardState &hz = st.hazards[k];
		if (hz.active == 0 || !owner_hidden(hz.owner)) {
			continue;
		}
		const combat::Vec3 hz_pos{hz.x, world.ground_at(hz.x, hz.z) + combat::Real(0.5), hz.z};
		if (seen_by_observers(hz_pos)) {
			out.hazard_visible[k] = true;
		}
	}
}

bool visibility_has_actor_losses(const PeerVisibility &prev, const PeerVisibility &curr) {
	for (int w = 0; w < combat::kActorMaskWords; ++w) {
		if ((prev.actors.words[w] & ~curr.actors.words[w]) != 0) {
			return true;
		}
	}
	return false;
}

bool visibility_has_new_reveals(const PeerVisibility &prev, const PeerVisibility &curr) {
	for (int w = 0; w < combat::kActorMaskWords; ++w) {
		const uint32_t added = curr.actors.words[w] & ~prev.actors.words[w];
		if (added != 0) {
			return true;
		}
	}
	for (int c = 0; c < combat::kMaxChests; ++c) {
		if (curr.chest_items_visible[c] && !prev.chest_items_visible[c]) {
			return true;
		}
	}
	for (int b = 0; b < combat::kMaxBodies; ++b) {
		if ((curr.body_visible[b] && !prev.body_visible[b]) ||
				(curr.body_items_visible[b] && !prev.body_items_visible[b])) {
			return true;
		}
	}
	for (int p = 0; p < combat::kMaxPlayers; ++p) {
		if (curr.player_held_visible[p] && !prev.player_held_visible[p]) {
			return true;
		}
	}
	for (int i = 0; i < combat::kMaxPiles; ++i) {
		if (curr.pile_visible[i] && !prev.pile_visible[i]) {
			return true;
		}
	}
	for (int k = 0; k < combat::kMaxProjectiles; ++k) {
		if (curr.projectile_visible[k] && !prev.projectile_visible[k]) {
			return true;
		}
	}
	for (int k = 0; k < combat::kMaxHazards; ++k) {
		if (curr.hazard_visible[k] && !prev.hazard_visible[k]) {
			return true;
		}
	}
	return false;
}

void redact_snapshot_for_peer(const combat::World &world, const PeerVisibility &vis, const LosCullingConfig &cfg,
		combat::State &state, combat::RaidState &raid, combat::DownState &down, combat::DropsState &drops,
		combat::SearchState &search, combat::StoreyState *storeys, combat::BotsState *bots,
		combat::ArcherState *archer, combat::WanderState *wander, combat::StatusState *statuses) {
	const int32_t actor_limit = std::min(state.actor_count, combat::kMaxActors);
	std::vector<combat::Vec3> observer_eyes;
	const combat::State &world_st = world.state();
	const bool viewer_alive = vis.viewer_actor >= 0 && vis.viewer_actor < actor_limit &&
			world_st.actors[vis.viewer_actor].active != 0 && world_st.actors[vis.viewer_actor].ko == 0;
	if (viewer_alive) {
		observer_eyes.push_back(actor_eye_pos(world, world_st.actors[vis.viewer_actor], cfg.eye_height_m));
	} else {
		if (!cfg.solo_ffa && vis.viewer_team > 0) {
			for (int i = 0; i < actor_limit; ++i) {
				const combat::ActorState &a = world_st.actors[i];
				if (a.active != 0 && a.ko == 0 && a.team == vis.viewer_team) {
					observer_eyes.push_back(actor_eye_pos(world, a, cfg.eye_height_m));
				}
			}
		}
		if (observer_eyes.empty() && vis.viewer_actor >= 0 && vis.viewer_actor < actor_limit &&
				world_st.actors[vis.viewer_actor].active != 0) {
			observer_eyes.push_back(actor_eye_pos(world, world_st.actors[vis.viewer_actor], cfg.eye_height_m));
		}
	}

	const auto point_seen = [&](const combat::Vec3 &pt) {
		if (point_in_flare(pt, vis.viewer_team, cfg)) {
			return true;
		}
		for (const combat::Vec3 &eye : observer_eyes) {
			if (visual_los_clear(world, eye, pt, cfg)) {
				return true;
			}
		}
		return false;
	};

	for (int i = 0; i < actor_limit; ++i) {
		if (vis.actors.test(i)) {
			// SPEC-0022 AC-12. A visible Ranger must not identify a culled target.
			// Keep the independent passive timer and stacks on the snapshot copy.
			int32_t &target = state.actors[i].mark_target;
			if (target >= actor_limit || (target >= 0 && !vis.actors.test(target))) {
				target = -1;
			}
			continue;
		}
		state.actors[i] = combat::ActorState{};
		state.last_combat_tick[i] = 0;
		if (storeys) {
			storeys->actors[i] = combat::StoreyActor{};
		}
		if (archer) {
			archer->actors[i] = combat::ArcherActorState{};
		}
		if (wander) {
			wander->actors[i] = combat::WanderActor{};
		}
		if (statuses) {
			statuses->actors[i] = combat::StatusActor{};
		}
	}

	for (int k = 0; k < combat::kMaxProjectiles; ++k) {
		const combat::ProjectileState &pr = state.projectiles[k];
		if (pr.active == 0) {
			continue;
		}
		const bool owner_vis = pr.owner >= 0 && pr.owner < combat::kMaxActors && vis.actors.test(pr.owner);
		const bool pt_vis = !observer_eyes.empty() && point_seen(pr.pos);
		if (!owner_vis && !pt_vis) {
			state.projectiles[k] = combat::ProjectileState{};
		}
	}

	for (int k = 0; k < combat::kMaxHazards; ++k) {
		const combat::HazardState &hz = state.hazards[k];
		if (hz.active == 0) {
			continue;
		}
		const bool owner_vis = hz.owner >= 0 && hz.owner < combat::kMaxActors && vis.actors.test(hz.owner);
		const combat::Vec3 hz_pos{hz.x, world.ground_at(hz.x, hz.z) + combat::Real(0.5), hz.z};
		const bool pt_vis = !observer_eyes.empty() && point_seen(hz_pos);
		if (!owner_vis && !pt_vis) {
			state.hazards[k] = combat::HazardState{};
		}
	}

	for (int b = 0; b < combat::kMaxBodies; ++b) {
		if (!vis.body_visible[b]) {
			state.bodies[b] = combat::BodyState{};
			drops.bodies[b] = combat::DropBody{};
		} else if (!vis.body_items_visible[b]) {
			for (int s = 0; s < combat::kDropSlots; ++s) {
				drops.bodies[b].items[s] = combat::ItemRef{};
			}
		}
	}

	for (int p = 0; p < combat::kMaxPlayers; ++p) {
		if (p != vis.viewer_slot) {
			const int owner_actor = find_actor_for_slot(world.state(), p);
			const bool actor_visible = owner_actor >= 0 && vis.actors.test(owner_actor);
			const bool same_team = actor_visible &&
					is_team_value_teammate(vis.viewer_team, world.state().actors[owner_actor].team, cfg);

			if (!actor_visible) {
				std::fill_n(raid.players[p].worn, combat::kWornSlots, combat::ItemRef{});
				std::fill_n(raid.players[p].bag, combat::kMaxBagSlots, combat::ItemRef{});
				raid.players[p].channel_seam = -1;
				raid.players[p].channel_ticks = 0;
				down.players[p] = combat::DownPlayer{};
				down.stone_ticks[p] = 0;
			}
			// A visible rival keeps its bag: its carry weight sets its speed and its potions its heals, both of which
			// the client re-simulates (desync review C4).

			// The host runs every bot's brain in a culled raid and streams its inputs (culling hardening), so a peer
			// needs none of it, and its target, memory and goal would tell of what the peer cannot see. A visible bot
			// keeps only who it is (the roster reads it).
			if (bots) {
				const combat::BotPlayer who = bots->players[p];
				bots->players[p] = combat::BotPlayer{};
				if (actor_visible) {
					bots->players[p].bot = who.bot;
					bots->players[p].level = who.level;
					bots->players[p].actor = who.actor;
					bots->players[p].generation = who.generation;
				}
				bots->raid[p] = combat::BotRaid{};
				bots->cast[p] = combat::BotCast{};
			}

			if (!vis.player_held_visible[p]) {
				std::fill_n(raid.players[p].held, combat::kHeldSlots, combat::ItemRef{});
			}

			if (!same_team) { // a teammate's searches stay: its takes need them on the client too (C4)
				search.open[p] = combat::SearchOpen{};
				std::fill_n(search.chest[p], combat::kMaxChests, uint8_t{0});
				std::fill_n(search.body[p], combat::kMaxBodies, uint8_t{0});
			}
		}
	}

	for (int c = 0; c < combat::kMaxChests; ++c) {
		if (!vis.chest_items_visible[c]) {
			std::fill_n(raid.chests[c].items, combat::kMaxContainerSlots, combat::ItemRef{});
		}
	}

	for (int i = 0; i < combat::kMaxPiles; ++i) {
		if (!vis.pile_visible[i]) {
			raid.piles[i] = combat::ContainerState{};
		}
	}
}

} // namespace net
