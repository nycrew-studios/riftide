// Bot players' skills and the wizard bot (#1016, bots.h; docs/research/bot-players.md, section 3.2 "Fight" and "The
// wizard bot"). Every distance, weight and chance is poses/raid.json's bots block; commands are named by their ids
// (CMD_*), never by the moves a kind binds to them, so the sword and the wizard share the rules.
//
//   Skills    per attack due in reach, at skill_permille, a skill by its level's weight among those it can use now
//             (unlocked, off cooldown, its mana and stamina paid; easy weighs none). On hard also, once per guard it
//             sees up (it looks while free: reaction_ticks after it first saw it, in reach), at break_guard_permille the
//             kind's guard breaker (the skill whose move breaks a guard); and once per approach from beyond reach_m within gap_m, at
//             close_gap_permille the gap closer (SKILL_E).
//   Caster    a kind whose light fires a projectile (the wizard) fights from range: it walks at its target beyond
//             keep_max_m, backs away facing it inside keep_min_m and stands between. Its attacks are casts by weight
//             ("casts": the light and spells) or its skills (by the level's weight, SKILL_E aside), each only
//             within its cast_range_m. A cast aims the yaw and the pitch at the target's chest (aim_chest_m above its
//             feet; a ground-aimed one at its feet) plus an aim error drawn per cast, each up to aim_error_deg, and
//             holds that aim while the cast runs. Its light chain drops at chain_drop_permille as the sword's does,
//             and always inside keep_min_m.
//   Blink     a melee opponent inside blink_m: it surges away (SKILL_E, facing away, or facing it when the move goes
//             backward), then turns back to aim the surge's bolt. It blocks as the sword bot does (bots.cpp's answer
//             and defence; no parry since P2a).
//   Taps      a skill key whose move holds a charge (World::skill_hold_bits) is let go on the press's tick (P3a).
// Every draw comes from the bot's cast stream (BotCast::rng), so the fight's own draws (BotPlayer::rng) stay where they
// were; BotsState's cast tail joins raid_checksum() from the first skill, cast or blink a bot sends (cast_ever).
#include "combat/bots.h"

#include "combat/command.h"
#include "combat/world.h"

#include "internal.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

namespace combat {

using namespace detail;

namespace {

// A move whose root motion carries it backward in all (P3a, bot_blink).
bool moves_backward(const MoveDef &md) {
	Real forward = 0;
	for (const RootMotionDef &r : md.root_motion) {
		forward += r.forward;
	}
	return forward < 0;
}

int32_t cast_roll(BotCast &c) {
	return static_cast<int32_t>(bot_cast_next(c) % 1000u);
}

// A draw in [-1, 1], in thousandths.
Real cast_unit(BotCast &c) {
	return static_cast<Real>(static_cast<int32_t>(bot_cast_next(c) % 2001u) - 1000) / Real(1000);
}

bool binds_move(const ActorKindDef &kd, int cmd, int move) {
	const std::vector<int> &moves = kd.commands[cmd].moves;
	return move >= 0 && std::find(moves.begin(), moves.end(), move) != moves.end();
}

// The guard as the opponent shows it: its guard move between the raise and the hold.
bool guard_shown(const MoveDef &md, const ActorState &s) {
	return md.guard.enabled && s.move_frame >= md.guard.from_frame && s.move_frame <= md.guard.hold_frame;
}

const HazardDef *ground_hazard(const MoveDef &md) {
	for (const HazardDef &h : md.hazards) {
		if (h.aim_ground) {
			return &h;
		}
	}
	return nullptr;
}

} // namespace

bool World::bot_caster(const ActorState &s) const {
	for (const int m : data_.kinds[s.kind].commands[CMD_LIGHT].moves) {
		if (!data_.moves[m].projectiles.empty()) {
			return true;
		}
	}
	return false;
}

// Whether the bot may send this command for its first move now: unlocked, off cooldown, its mana and stamina paid.
bool World::bot_can_use(const ActorState &s, int cmd) const {
	const int m = bound_move(data_.kinds[s.kind], cmd);
	if (m < 0 || (skill_locked(s) & move_bit(m)) != 0 || s.cooldown[m] > 0 || !can_pay_mana(s, m)) {
		return false;
	}
	const MoveDef &md = data_.moves[m];
	return md.stamina_cost <= 0 || s.stamina >= md.stamina_cost;
}

// A press is a tap (P3a): a skill key that holds a charge is let go the same tick (the release applies after the
// press, so the move starts uncharged, a Piercing Arrow on Q fires at once).
void World::bot_tap(int i, PendingInput &in, int cmd) const {
	in.commands |= bit(cmd);
	if (skill_hold_bits(i, cmd) != 0) {
		in.commands |= bit(CMD_SKILL_RELEASE);
	}
}

// A melee skill: the move starts facing the target, as the fight's lights and heavies do.
void World::bot_press(int i, BotPlayer &b, PendingInput &in, int cmd) {
	const ActorState &s = state_.actors[i];
	const ActorState &ts = state_.actors[b.target];
	steer_toward(i, ts.pos.x, ts.pos.z);
	bot_tap(i, in, cmd);
	if (bot_guard_up(s)) {
		in.commands |= bit(CMD_GUARD_RELEASE);
	}
	b.attack_timer = bots_def_.levels[b.level].attack_every_ticks;
	b.whiff_rolled = 0;
	++bots_.cast[s.player_slot].casts;
	bots_.cast_ever = 1;
}

// Hard's two answers to what it sees, while it is free: the guard breaker into a raised guard, the gap closer to
// close. Each is rolled once (per guard, per approach) and only when its skill can be used; true when one was sent.
bool World::bot_skill_react(int i, BotPlayer &b, PendingInput &in, Real dist, uint64_t t) {
	const BotLevelDef &lv = bots_def_.levels[b.level];
	const ActorState &s = state_.actors[i];
	const ActorState &ts = state_.actors[b.target];
	BotCast &c = bots_.cast[s.player_slot];
	const int32_t now = static_cast<int32_t>(std::min<uint64_t>(t, INT32_MAX));
	if (ts.move >= 0 && guard_shown(data_.moves[ts.move], ts)) {
		if (c.guard_seen < 0) {
			c.guard_seen = now;
			c.guard_rolled = 0;
		}
	} else {
		c.guard_seen = -1;
	}
	if (lv.break_guard_permille > 0 && c.guard_seen >= 0 && c.guard_rolled == 0 && dist <= bots_def_.reach_m &&
			int64_t(now) >= int64_t(c.guard_seen) + lv.reaction_ticks) {
		int breaker = -1;
		for (const int cmd : kBotSkillCommands) {
			const int m = bound_move(data_.kinds[s.kind], cmd);
			if (m >= 0 && data_.moves[m].vs_guard == VsGuard::Break && bot_can_use(s, cmd)) {
				breaker = cmd;
				break;
			}
		}
		if (breaker >= 0) {
			c.guard_rolled = 1;
			if (cast_roll(c) < lv.break_guard_permille) {
				bot_press(i, b, in, breaker);
				return true;
			}
		}
	}
	if (dist <= bots_def_.reach_m) {
		c.gap_rolled = 0;
	} else if (lv.close_gap_permille > 0 && c.gap_rolled == 0 && dist <= bots_def_.gap_m && bot_can_use(s, CMD_SKILL_E)) {
		c.gap_rolled = 1;
		if (cast_roll(c) < lv.close_gap_permille) {
			bot_press(i, b, in, CMD_SKILL_E);
			return true;
		}
	}
	return false;
}

// Per attack due: at skill_permille a skill by the level's weight among those it can use now (a caster's only within
// their cast_range_m, and never its blink); -1 for none. No draw when no skill could be picked.
int World::bot_skill_pick(int i, BotPlayer &b, Real dist) {
	const BotLevelDef &lv = bots_def_.levels[b.level];
	const ActorState &s = state_.actors[i];
	if (lv.skill_permille <= 0) {
		return -1;
	}
	const bool caster = bot_caster(s);
	int32_t weight[kBotSkillCount] = {};
	int32_t total = 0;
	for (int k = 0; k < kBotSkillCount; ++k) {
		const int cmd = kBotSkillCommands[k];
		const bool in_range = !caster || (cmd != CMD_SKILL_E && dist <= bots_def_.cast_range_m[cmd]);
		weight[k] = in_range && bot_can_use(s, cmd) ? lv.skills[k] : 0;
		total += weight[k];
	}
	BotCast &c = bots_.cast[s.player_slot];
	if (total <= 0 || cast_roll(c) >= lv.skill_permille) {
		return -1;
	}
	int32_t r = static_cast<int32_t>(bot_cast_next(c) % static_cast<uint32_t>(total));
	for (int k = 0; k < kBotSkillCount; ++k) {
		if (r < weight[k]) {
			return kBotSkillCommands[k];
		}
		r -= weight[k];
	}
	return -1;
}

// The yaw and pitch at the target for `move`: its chest from the first projectile's height, or its feet from a
// ground-aimed hazard's, plus the running cast's aim error.
void World::bot_aim(int i, const BotPlayer &b, PendingInput &in, int move) const {
	const ActorState &s = state_.actors[i];
	const ActorState &ts = state_.actors[b.target];
	const BotCast &c = bots_.cast[s.player_slot];
	const Real dx = ts.pos.x - s.pos.x;
	const Real dz = ts.pos.z - s.pos.z;
	const Real dist = std::sqrt(dx * dx + dz * dz);
	const Real scale = data_.kinds[s.kind].scale;
	Real from_h = bots_def_.aim_chest_m;
	Real forward = 0;
	Real aim_h = bots_def_.aim_chest_m * data_.kinds[ts.kind].scale;
	if (move >= 0) {
		const MoveDef &md = data_.moves[move];
		if (const HazardDef *h = ground_hazard(md)) {
			from_h = h->from_height_m;
			aim_h = 0;
		} else if (!md.projectiles.empty()) {
			from_h = md.projectiles.front().from_height_m;
			forward = md.projectiles.front().from_forward_m * scale;
		}
	}
	const Real from_y = s.pos.y + ground_at(s.pos.x, s.pos.z) + from_h * scale;
	const Real to_y = ts.pos.y + ground_at(ts.pos.x, ts.pos.z) + aim_h;
	const Real run = std::max(dist - forward, Real(0.25));
	in.yaw = det_atan2(-dx, -dz) + c.yaw_err;
	in.pitch = std::clamp(det_atan2(to_y - from_y, run) + c.pitch_err, -kMaxPitch, kMaxPitch);
}

// A cast: a fresh aim error, the aim, the command.
void World::bot_cast_press(int i, BotPlayer &b, PendingInput &in, int cmd) {
	const ActorState &s = state_.actors[i];
	BotCast &c = bots_.cast[s.player_slot];
	const Real err = bots_def_.levels[b.level].aim_error_deg * kPi / Real(180);
	c.yaw_err = cast_unit(c) * err;
	c.pitch_err = cast_unit(c) * err;
	clear_path(state_.actors[i]);
	in.move_x = 0;
	in.move_z = 0;
	bot_aim(i, b, in, bound_move(data_.kinds[s.kind], cmd));
	bot_tap(i, in, cmd);
	if (bot_guard_up(s)) {
		in.commands |= bit(CMD_GUARD_RELEASE);
	}
	b.attack_timer = bots_def_.levels[b.level].attack_every_ticks;
	++c.casts;
	bots_.cast_ever = 1;
}

// A melee opponent inside blink_m and the blink ready: it surges away from it, facing away; the bolt the surge fires
// is aimed back at the target while the move runs (bot_cast_fight). A blink whose root motion goes backward (Astral
// Step, the Huntress's leap) keeps facing the target, which carries it away (8.7). True when it blinked.
bool World::bot_blink(int i, BotPlayer &b, PendingInput &in, Real dist) {
	const ActorState &s = state_.actors[i];
	const ActorState &ts = state_.actors[b.target];
	const ActorKindDef &tk = data_.kinds[ts.kind];
	const bool melee = tk.player ? !bot_caster(ts) : !tk.brain.keep;
	const int m = bound_move(data_.kinds[s.kind], CMD_SKILL_E);
	if (!melee || dist >= bots_def_.blink_m || m < 0 || !bot_can_use(s, CMD_SKILL_E) ||
			((allowed_now(i) & move_bit(m)) == 0 && !frees_this_tick(s))) {
		return false;
	}
	bot_cast_press(i, b, in, CMD_SKILL_E);
	if (!moves_backward(data_.moves[m])) {
		in.yaw = det_atan2(ts.pos.x - s.pos.x, ts.pos.z - s.pos.z); // straight away from it
	}
	in.pitch = 0;
	++bots_.cast[s.player_slot].blinks;
	return true;
}

// The caster's spacing while free: at its target beyond keep_max_m, backing away facing it inside keep_min_m (it keeps
// it in view), standing and facing it between.
void World::bot_keep(int i, const BotPlayer &b, PendingInput &in, Real dist) {
	const ActorState &ts = state_.actors[b.target];
	if (dist > bots_def_.keep_max_m) {
		brain_walk_to(i, ts.pos.x, ts.pos.z);
		return;
	}
	clear_path(state_.actors[i]);
	steer_toward(i, ts.pos.x, ts.pos.z);
	in.move_x = 0;
	in.move_z = dist < bots_def_.keep_min_m ? Real(1) : Real(0);
}

// The wizard bot's fight, after bots.cpp's answer and defence: aim, blink, the guard's release, the chain, spacing and
// casts.
void World::bot_cast_fight(int i, BotPlayer &b, PendingInput &in, Real dist, uint64_t t) {
	const BotLevelDef &lv = bots_def_.levels[b.level];
	const ActorState &s = state_.actors[i];
	const ActorState &ts = state_.actors[b.target];
	const ActorKindDef &kd = data_.kinds[s.kind];
	BotCast &c = bots_.cast[s.player_slot];
	const int32_t now = static_cast<int32_t>(std::min<uint64_t>(t, INT32_MAX));
	if (s.move != b.own_move) {
		b.own_move = s.move;
		b.chain_rolled = 0;
	}
	const bool casting = s.move >= 0 && data_.moves[s.move].facing == Facing::Aim;
	if (casting) { // the cast runs: its aim stays on the target
		clear_path(state_.actors[i]);
		in.move_x = 0;
		in.move_z = 0;
		bot_aim(i, b, in, s.move);
	}
	if (bot_blink(i, b, in, dist)) {
		return;
	}
	if (bot_guard_up(s)) {
		if (now < b.guard_until) {
			steer_toward(i, ts.pos.x, ts.pos.z);
			in.move_x = 0;
			in.move_z = 0;
			return;
		}
		in.commands |= bit(CMD_GUARD_RELEASE);
	}
	// A light of the chain past its last projectile: the next one, or the chain ends here (always inside keep_min_m:
	// it steps back instead).
	if (binds_move(kd, CMD_LIGHT, s.move) && s.move_frame > data_.moves[s.move].last_active() && b.chain_rolled == 0) {
		b.chain_rolled = 1;
		if (dist >= bots_def_.keep_min_m && dist <= bots_def_.cast_range_m[CMD_LIGHT] &&
				cast_roll(c) >= lv.chain_drop_permille) {
			bot_cast_press(i, b, in, CMD_LIGHT);
			return;
		}
	}
	if (!casting) {
		bot_keep(i, b, in, dist);
	}
	if (!frees_this_tick(s)) {
		return;
	}
	if (b.attack_timer > 0) {
		--b.attack_timer;
	}
	if (b.attack_timer > 0) {
		return;
	}
	int cmd = bot_skill_pick(i, b, dist);
	if (cmd < 0) {
		int32_t weight[kBotCastCount] = {};
		int32_t total = 0;
		for (int k = 0; k < kBotCastCount; ++k) {
			const int cc = kBotCastCommands[k];
			weight[k] = dist <= bots_def_.cast_range_m[cc] && bot_can_use(s, cc) ? bots_def_.cast_weight[cc] : 0;
			total += weight[k];
		}
		if (total <= 0) {
			return; // nothing in range it can pay for: it waits, its timer spent
		}
		int32_t r = static_cast<int32_t>(bot_cast_next(c) % static_cast<uint32_t>(total));
		for (int k = 0; k < kBotCastCount && cmd < 0; ++k) {
			cmd = r < weight[k] ? kBotCastCommands[k] : cmd;
			r -= weight[k];
		}
	}
	if (cmd >= 0) {
		bot_cast_press(i, b, in, cmd);
	}
}

} // namespace combat
