// Per-actor active skill bar validation, resolution and cancel opening (#1437); Q, E, R since skills_v2 P3a.
#include "combat/world.h"

#include "internal.h"

#include <string>

namespace combat {

bool World::is_bindable_skill(int kind, int move) const {
	if (kind < 0 || kind >= static_cast<int>(data_.kinds.size()) || move < 0 ||
			move >= static_cast<int>(data_.moves.size())) {
		return false;
	}
	const ActorKindDef &kd = data_.kinds[kind];
	return kd.player && (kd.cls.skills_mask & move_bit(move)) != 0;
}

bool World::check_skill_bar(int kind, const int32_t (&bar)[kSkillBarSlots], std::string &err) const {
	if (kind < 0 || kind >= static_cast<int>(data_.kinds.size()) || !data_.kinds[kind].player) {
		err = "spawn: skill_bar is only allowed on player kinds (#1437)";
		return false;
	}
	for (int s = 0; s < kSkillBarSlots; ++s) {
		const int m = bar[s];
		if (m == -1) {
			continue;
		}
		if (s >= kActiveSlots) {
			err = "spawn: skill_bar[" + std::to_string(s) + "] is past the 3 active slots (Q, E, R)";
			return false;
		}
		if (m < 0 || m >= static_cast<int>(data_.moves.size())) {
			err = "spawn: skill_bar[" + std::to_string(s) + "] move index out of range";
			return false;
		}
		if (!is_bindable_skill(kind, m)) {
			err = "spawn: move \"" + data_.moves[m].name + "\" cannot be bound on kind \"" + data_.kinds[kind].name +
					"\" (#1437)";
			return false;
		}
		for (int prev = 0; prev < s; ++prev) {
			if (bar[prev] == m) {
				err = "spawn: move \"" + data_.moves[m].name + "\" is bound to multiple skill_bar slots (#1437)";
				return false;
			}
		}
	}
	return true;
}

void World::place_skill_bar(int actor, const Loadout &loadout) {
	if (actor < 0 || actor >= kMaxActors) {
		return;
	}
	SkillBarActor &sb = skill_bar_.actors[actor];
	sb = SkillBarActor{};
	if (!loadout.has_skill_bar) {
		return;
	}
	sb.active = 1;
	sb.generation = state_.actors[actor].generation;
	for (int s = 0; s < kSkillBarSlots; ++s) {
		sb.moves[s] = loadout.skill_bar[s];
	}
	skill_bar_.ever = 1;
}

bool World::set_skill_bar(int actor, uint64_t tick, const int32_t (&bar)[kSkillBarSlots]) {
	if (!valid_actor(actor) || tick <= state_.tick || tick - state_.tick >= static_cast<uint64_t>(kInputRing)) {
		return false;
	}
	std::string err;
	if (!check_skill_bar(state_.actors[actor].kind, bar, err)) {
		last_error_ = err;
		return false;
	}
	int free_idx = -1;
	for (int k = 0; k < kPendingSkillBars; ++k) {
		PendingSkillBar &p = pending_skill_bars_[k];
		if (p.tick == tick && p.actor == actor) {
			for (int s = 0; s < kSkillBarSlots; ++s) {
				p.moves[s] = bar[s];
			}
			return true;
		}
		if (free_idx < 0 && (p.tick == UINT64_MAX || p.tick <= state_.tick)) {
			free_idx = k;
		}
	}
	if (free_idx < 0) {
		return false;
	}
	PendingSkillBar &dst = pending_skill_bars_[free_idx];
	dst.tick = tick;
	dst.actor = actor;
	for (int s = 0; s < kSkillBarSlots; ++s) {
		dst.moves[s] = bar[s];
	}
	return true;
}

bool World::skill_bar_active(int actor) const {
	if (!valid_actor(actor)) {
		return false;
	}
	const SkillBarActor &sb = skill_bar_.actors[actor];
	return sb.active != 0 && sb.generation == state_.actors[actor].generation;
}

uint64_t World::skill_bar_checksum() const {
	return fnv1a(&skill_bar_, sizeof(skill_bar_));
}

CommandBinding World::effective_binding(int actor, int cmd) const {
	if (cmd < 0 || cmd >= CMD_COUNT || actor < 0 || actor >= kMaxActors || !state_.actors[actor].active) {
		return CommandBinding{};
	}
	const ActorKindDef &kd = data_.kinds[state_.actors[actor].kind];
	if (!skill_bar_active(actor)) {
		return kd.commands[cmd];
	}
	if (is_retired_bar_cmd(cmd)) {
		return CommandBinding{};
	}
	const int slot = skill_bar_slot_of(cmd);
	if (slot < 0) {
		return kd.commands[cmd];
	}
	const SkillBarActor &sb = skill_bar_.actors[actor];
	const int m = sb.moves[slot];
	if (m < 0 || m >= static_cast<int>(data_.moves.size())) {
		return CommandBinding{};
	}
	CommandBinding b;
	b.moves.push_back(m);
	b.move_names.push_back(data_.moves[m].name);
	return b;
}

MoveMask World::skill_bar_cancels(int actor, MoveMask base_mask) const {
	if (!skill_bar_active(actor)) {
		return base_mask & ~data_.loadout_skill_mask;
	}
	const ActorState &s = state_.actors[actor];
	if ((base_mask & data_.kinds[s.kind].cls.skill_cancels_mask) != 0) {
		const SkillBarActor &sb = skill_bar_.actors[actor];
		for (int slot = 0; slot < kSkillBarSlots; ++slot) {
			const int m = sb.moves[slot];
			if (m >= 0 && m < static_cast<int>(data_.moves.size()) && (data_.idle_mask & move_bit(m)) != 0) {
				base_mask |= move_bit(m);
			}
		}
	}
	return base_mask;
}

void World::actor_command_moves(int actor, int cmd, std::vector<std::string> &out) const {
	out.clear();
	if (!valid_actor(actor) || cmd < 0 || cmd >= CMD_COUNT) {
		return;
	}
	const CommandBinding b = effective_binding(actor, cmd);
	out = b.move_names;
}

// The held-skill bit a press sets (skills_v2 P3a, the charge on any slot): for an actor without a bar, Q always, as
// before the bar moved to Q/E/R, so monster and legacy scripts keep their checksums; for a bar actor, and for E or R,
// only when the move the key starts holds a charge on its key, so one key's release never lets another key's charge go.
int32_t World::skill_hold_bits(int actor, int cmd) const {
	if ((cmd != CMD_SKILL_Q && cmd != CMD_SKILL_E && cmd != CMD_SKILL_R) || !valid_actor(actor)) {
		return 0;
	}
	if (cmd == CMD_SKILL_Q && !skill_bar_active(actor)) {
		return HELD_SKILL;
	}
	const auto holds = [this](int m) {
		return m >= 0 && m < static_cast<int>(data_.moves.size()) && data_.moves[m].charge.enabled &&
				data_.moves[m].charge.hold_on_skill;
	};
	if (skill_bar_active(actor)) {
		return holds(skill_bar_.actors[actor].moves[skill_bar_slot_of(cmd)]) ? HELD_SKILL : 0;
	}
	for (const int m : data_.kinds[state_.actors[actor].kind].commands[cmd].moves) {
		if (holds(m)) {
			return HELD_SKILL;
		}
	}
	return 0;
}

} // namespace combat
