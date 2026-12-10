// World commands (#589, #674): pushed for a tick, applied at its start before the brains, in push order; and
// clear_pending, which drops every queued input before a restore. Moved out of world.cpp, which is past its size
// limit (docs/agents/standards.md).
#include "combat/world.h"

#include <algorithm>
#include <cmath>

namespace combat {

bool World::push_world_command(uint64_t tick, const WorldCommand &cmd) {
	if (tick <= state_.tick || tick - state_.tick >= static_cast<uint64_t>(kInputRing)) {
		return false;
	}
	if (cmd.type != WCMD_SPAWN && cmd.type != WCMD_DESPAWN) {
		return false;
	}
	if (cmd.type == WCMD_DESPAWN && (cmd.actor < 0 || cmd.actor >= kMaxActors)) {
		return false;
	}
	const WorldSpawn &ws = cmd.spawn;
	if (cmd.type == WCMD_SPAWN &&
			(!std::isfinite(ws.x) || !std::isfinite(ws.z) || !std::isfinite(ws.yaw_deg) || !(ws.hp_mult > 0) ||
					!(ws.hp_mult <= Real(1000)) || !(ws.damage_mult >= 0) || !(ws.damage_mult <= Real(1000)) ||
					(ws.flags & ~(LEVEL_HIDDEN | LEVEL_NO_LEASH)) != 0 || ws.room < -1)) {
		return false;
	}
	for (PendingWorldCommand &p : world_cmds_) {
		if (p.tick == UINT64_MAX || p.tick <= state_.tick) {
			p.tick = tick;
			p.seq = world_cmd_seq_++;
			p.cmd = cmd;
			return true;
		}
	}
	return false;
}

// The world commands stamped t, in push order. After the descent's end (#198) a spawn is dropped unapplied; a despawn
// still applies, as World::despawn does (a player can always leave).
void World::apply_world_commands(uint64_t t) {
	spawn_placements_.clear();
	int order[kWorldCommandRing];
	int n = 0;
	for (int k = 0; k < kWorldCommandRing; ++k) {
		PendingWorldCommand &p = world_cmds_[k];
		if (p.tick == t) {
			order[n++] = k;
		} else if (p.tick < t) {
			p = PendingWorldCommand{}; // stamped for a tick that has passed (a restore): never applied
		}
	}
	std::sort(order, order + n, [&](int a, int b) { return world_cmds_[a].seq < world_cmds_[b].seq; });
	for (int c = 0; c < n; ++c) {
		PendingWorldCommand &p = world_cmds_[order[c]];
		if (state_.descent == DESCENT_RUNNING && p.cmd.type == WCMD_SPAWN) {
			world_spawn(p.cmd.spawn, c, t);
		} else if (p.cmd.type == WCMD_DESPAWN) {
			despawn_actor(p.cmd.actor, t); // #674: a slot that is not live stays as it is
		}
		p = PendingWorldCommand{};
	}
}

void World::clear_pending() {
	for (PendingInput(&ring)[kInputRing] : pending_) {
		for (PendingInput &p : ring) {
			p = PendingInput{};
		}
	}
	for (PendingWorldCommand &p : world_cmds_) {
		p = PendingWorldCommand{};
	}
	for (PendingRaidAction &p : raid_actions_) {
		p = PendingRaidAction{};
	}
	for (PendingSkillBar &p : pending_skill_bars_) {
		p = PendingSkillBar{};
	}
}

} // namespace combat
