// The passive module's query hooks (skills_v2 step 7, docs/research/skill-loadout.md 6.4, H3-H6, H10-H18): each sums
// one effect over the actor's live nodes' mods, clamps the sum by rules.json's caps and applies it once. Every hook
// returns today's number exactly while passives_.ever is 0, the actor holds no learned set, or the sum is 0, so no
// replay without a learned set moves. passives.cpp holds the spawn, the triggers and the step.
#include "combat/world.h"

#include "combat/perks.h"
#include "internal.h"

#include <algorithm>
#include <cstdint>

namespace combat {

using namespace detail;

namespace {

// Each mod of the actor's live nodes, in file order; f returns true to stop.
template <typename F>
void each_live_mod(const World &w, int actor, F &&f) {
	const PassiveTable *tb = passive_live_table(w, actor);
	if (tb == nullptr) {
		return;
	}
	const PassiveActor &pa = w.passives_state().actors[actor];
	const int n = std::min(static_cast<int>(tb->nodes.size()), kMaxPassiveNodes);
	for (int k = 0; k < n; ++k) {
		if (!passive_learned(pa, k) || !passive_node_live(w, actor, *tb, k)) {
			continue;
		}
		for (const PassiveModDef &m : tb->nodes[k].mods) {
			if (f(*tb, m)) {
				return;
			}
		}
	}
}

// A query mod's contribution: its value, times the counter's stacks when per_stack.
int64_t mod_value(const World &w, const PassiveCtx &c, const PassiveTable &tb, const PassiveModDef &m) {
	if (!m.per_stack) {
		return m.value;
	}
	return int64_t(m.value) * passive_stacks_now(w.passives_state().actors[c.self], tb, m.counter, c.now);
}

// Whether a query mod of `effect` applies here: no trigger, the move, the source and the scope (PS_NONE: any).
bool query_applies(const World &w, const PassiveCtx &c, const PassiveTable &tb, const PassiveModDef &m, int effect,
		int move, int source, int scope) {
	return m.on < 0 && m.effect == effect && passive_moves_match(m, move) && (m.sources & source) != 0 &&
			(scope == PS_NONE || m.scope == scope) && passive_conds_hold(w, c, tb, m);
}

// The summed value of one query effect over c.self's live mods (unclamped).
int64_t query_sum(const World &w, const PassiveCtx &c, int effect, int move, int source, int scope = PS_NONE) {
	int64_t sum = 0;
	each_live_mod(w, c.self, [&](const PassiveTable &tb, const PassiveModDef &m) {
		if (query_applies(w, c, tb, m, effect, move, source, scope)) {
			sum += mod_value(w, c, tb, m);
		}
		return false;
	});
	return sum;
}

// One query effect over the actor's own live mods (no target), summed and clamped to [lo, hi]: the shared step of
// the cooldown, cost, speed and reach hooks (6.4).
int32_t self_sum(const World &w, int actor, int effect, int move, int source, int32_t lo, int32_t hi) {
	return passive_clamp(query_sum(w, passive_self_ctx(w, actor), effect, move, source), lo, hi);
}

// A floored effect's range (damage taken, cooldowns, costs: 6.8 item 3): down to its floor, up to increase_cap.
int32_t floor_lo(int32_t floor_permille) {
	return floor_permille - 1000;
}

// The attacker's context for a hit: from_behind tests the attacker's own position for a blade, the HitPreAt's point
// for a projectile or a hazard (internal.h: their callers pass a HitPreAt).
PassiveCtx hit_ctx(const World &w, int attacker, int target, int source, const HitPre &pre) {
	PassiveCtx c = passive_self_ctx(w, attacker);
	c.other = target;
	c.pre = &pre;
	if (source == PSRC_MELEE) {
		c.from_x = w.state().actors[attacker].pos.x;
		c.from_z = w.state().actors[attacker].pos.z;
	} else {
		const HitPreAt &at = static_cast<const HitPreAt &>(pre);
		c.from_x = at.at_x;
		c.from_z = at.at_z;
	}
	return c;
}

// The frames a move's armour_frames cover: startup is frame 1 to the frame before its first hitbox frame, active its
// first to its last hitbox frame (the move's active frames when it has no hitbox).
bool armour_frame(const MoveDef &md, int frame, int32_t frames) {
	int first = md.first_active();
	int last = md.last_active();
	if (!md.hitboxes.empty()) {
		first = md.hitboxes.front().frames.first;
		last = md.hitboxes.front().frames.last;
		for (const HitboxDef &h : md.hitboxes) {
			first = std::min(first, h.frames.first);
			last = std::max(last, h.frames.last);
		}
	}
	return ((frames & kArmourStartup) != 0 && frame >= 1 && frame < first) ||
			((frames & kArmourActive) != 0 && frame >= first && frame <= last);
}

} // namespace

// H3 (and the HUD's cooldown_total): the move's cooldown_frames under the actor's cooldown mods.
int World::cooldown_frames_of(int actor, int move) const {
	if (move < 0 || move >= static_cast<int>(data_.moves.size())) {
		return 0;
	}
	const int base = data_.moves[move].cooldown_frames;
	if (base <= 0) {
		return 0;
	}
	int32_t cdr_permille = 0;
	if (valid_actor(actor)) {
		cdr_permille = std::min(state_.actors[actor].perk_cdr_permille, kMaxCdrPerkPermille);
	}
	if (passives_.ever == 0 && cdr_permille <= 0) {
		return base;
	}
	int32_t out = base;
	if (passives_.ever != 0) {
		const PassiveCaps &caps = passive_data_.caps;
		const int32_t sum = self_sum(*this, actor, PE_COOLDOWN, move, PSRC_ANY, floor_lo(caps.cooldown_floor_permille),
				caps.increase_cap_permille);
		if (sum != 0) {
			out = std::max(0, scale_permille(out, 1000 + sum));
		}
	}
	if (cdr_permille > 0) {
		out = std::max(1, out * (1000 - cdr_permille) / 1000);
	}
	return out;
}

// H5: the stamina a start of move checks and pays.
Real World::stamina_cost_of(int actor, int move) const {
	if (move < 0 || move >= static_cast<int>(data_.moves.size())) {
		return 0;
	}
	const Real base = data_.moves[move].stamina_cost;
	if (passives_.ever == 0) {
		return base;
	}
	const PassiveCaps &caps = passive_data_.caps;
	const int32_t sum =
			self_sum(*this, actor, PE_STAMINA_COST, move, PSRC_ANY, floor_lo(caps.cost_floor_permille), caps.increase_cap_permille);
	return scale_permille_real(base, 1000 + sum);
}

// H4: the mana a start of move checks and pays.
Real World::mana_cost_of(int actor, int move) const {
	if (move < 0 || move >= static_cast<int>(data_.moves.size())) {
		return 0;
	}
	const Real base = data_.moves[move].mana_cost;
	if (passives_.ever == 0) {
		return base;
	}
	const PassiveCaps &caps = passive_data_.caps;
	const int32_t sum =
			self_sum(*this, actor, PE_MANA_COST, move, PSRC_ANY, floor_lo(caps.cost_floor_permille), caps.increase_cap_permille);
	return scale_permille_real(base, 1000 + sum);
}

// H6: walk and run speed, the archer's camouflage haste times the actor's move_speed mods on its current move.
int World::move_speed_permille(int actor) const {
	int speed = archer_speed_permille(actor);
	if (!valid_actor(actor)) {
		return speed;
	}
	const ActorState &s = state_.actors[actor];
	const ActorKindDef &kd = data_.kinds[s.kind];
	int32_t p1_bonus = std::min(s.perk_move_speed_permille, phase1::kMaxMoveSpeedPerkPermille);
	if (s.post_dodge_speed_ticks > 0) {
		p1_bonus += std::min(s.perk_post_dodge_permille, phase1::kMaxPostDodgeSpeedPermille);
	}
	if (s.stim_haste_ticks > 0) {
		p1_bonus += 100;
	}
	if (has_mythic(s, phase1::MYTHIC_PHANTOM_STEP) && s.phantom_step_ticks > 0) {
		p1_bonus += kPhantomStepSpeedPermille;
	}
	if (kd.equipment_class == "archer" && s.innate_stacks > 0 && s.innate_window_ticks > 0) {
		p1_bonus += std::min(s.innate_stacks, data_.rules.innate.max_stacks) * 20;
	}
	if (p1_bonus != 0) {
		speed = scale_permille(speed, 1000 + p1_bonus);
	}
	if (passives_.ever != 0) {
		const int cap = passive_data_.caps.speed_bonus_permille;
		const int32_t sum = self_sum(*this, actor, PE_MOVE_SPEED, s.move, PSRC_ANY, -cap, cap);
		if (sum != 0) {
			speed = scale_permille(speed, 1000 + sum);
		}
	}
	return scale_permille(speed, status_permille(actor, StatusType::Slow));
}

// H10: the target before this tick's hits, for the target conditions.
HitPre World::hit_pre(int target) const {
	HitPre p;
	if (passives_.ever == 0 || !valid_actor(target)) {
		return p;
	}
	const ActorState &st = state_.actors[target];
	p.hp_permille = st.max_hp > 0 ? static_cast<int32_t>(int64_t(st.hp) * 1000 / st.max_hp) : 1000;
	if (st.react_phase == RP_SLIDE) {
		p.reaction_bits = kReactionBitSlide;
		const int sr = st.reaction;
		const int as = sr >= 0 ? data_.reactions.reactions[sr].counts_as : -1; // #2212: a stun counts as a stagger
		if (sr >= 0 && (data_.reactions.reactions[sr].name == "stagger" || (as >= 0 && data_.reactions.reactions[as].name == "stagger"))) {
			p.reaction_bits |= kReactionBitStagger;
		}
	} else if (st.react_phase == RP_AIR) {
		p.reaction_bits = kReactionBitAir;
	} else if (st.react_phase == RP_KD_AIR || st.react_phase == RP_DOWN || st.react_phase == RP_GETUP) {
		p.reaction_bits = kReactionBitDown;
	}
	p.guarding = passive_guarding(*this, st) ? 1 : 0;
	return p;
}

// H11: the first live reaction mod in file order that applies to the hit sets its reaction.
int World::passive_reaction(int attacker, int target, int move, int reaction, int source, const HitPre &pre) const {
	if (passives_.ever == 0 || !valid_actor(attacker)) {
		return reaction;
	}
	const PassiveCtx c = hit_ctx(*this, attacker, target, source, pre);
	int out = reaction;
	each_live_mod(*this, attacker, [&](const PassiveTable &tb, const PassiveModDef &m) {
		if (query_applies(*this, c, tb, m, PE_REACTION, move, source, PS_NONE)) {
			out = m.value;
			return true;
		}
		return false;
	});
	return out;
}

// H12: the hit's damage bonus. A mod with consume that applied takes its stacks at once (from the counter, then from
// this tick's pending adds), so the next hit of the tick reads the counter without them.
int World::passive_damage_permille(int attacker, int target, int move, int source, const HitPre &pre) {
	if (passives_.ever == 0 || !valid_actor(attacker)) {
		return 1000;
	}
	const PassiveCtx c = hit_ctx(*this, attacker, target, source, pre);
	int64_t sum = 0;
	int32_t take[kMaxPassiveCounters] = {};
	each_live_mod(*this, attacker, [&](const PassiveTable &tb, const PassiveModDef &m) {
		if (query_applies(*this, c, tb, m, PE_DAMAGE_BONUS, move, source, PS_NONE)) {
			sum += mod_value(*this, c, tb, m);
			if (m.consume > 0 && m.counter >= 0 && m.counter < kMaxPassiveCounters) {
				take[m.counter] = passive_clamp(int64_t(take[m.counter]) + m.consume, 0, INT32_MAX);
			}
		}
		return false;
	});
	PassiveActor &pa = passives_.actors[attacker];
	PassiveBank &pending = pa.bank[c.now & 1];
	for (int k = 0; k < kMaxPassiveCounters; ++k) {
		if (take[k] <= 0) {
			continue;
		}
		const int32_t from_stacks = std::min(take[k], pa.stacks[k]);
		pa.stacks[k] -= from_stacks;
		pending.stack_add[k] -= std::min(take[k] - from_stacks, std::max(pending.stack_add[k], 0));
		if (pa.stacks[k] == 0) {
			pa.expires[k] = 0;
		}
	}
	const int cap = passive_data_.caps.hit_damage_bonus_permille;
	return 1000 + passive_clamp(sum, -cap, cap);
}

// H13: the damage the target takes, after its armour: its own mods, tested against its own current move (the hit's
// move is not what the filter reads). Target conditions are false here: the target's own mods have no target.
int World::passive_taken_permille(int target, int attacker, int /*move*/, int source, const HitPre & /*pre*/) const {
	if (passives_.ever == 0 || !valid_actor(target)) {
		return 1000;
	}
	PassiveCtx c = passive_self_ctx(*this, target);
	c.other = attacker;
	const int32_t sum = passive_clamp(query_sum(*this, c, PE_DAMAGE_TAKEN, state_.actors[target].move, source),
			floor_lo(passive_data_.caps.damage_taken_floor_permille), passive_data_.caps.increase_cap_permille);
	return scale_permille(1000 + sum, status_permille(target, StatusType::Fortify));
}

// H14: the kind's poise, a move armour window ignoring the reaction, or a live armour_frames mod on the target's
// current move covering its frame and ignoring the reaction (the chains of hits.cpp, projectiles.cpp, hazards.cpp).
bool World::armoured(int target, int reaction) const {
	if (reaction < 0) {
		return false;
	}
	const ActorState &st = state_.actors[target];
	const ActorKindDef &kd = data_.kinds[st.kind];
	if ((kd.poise_mask & bit(reaction)) != 0) {
		return true;
	}
	// Swordmaster innate Relentless Poise: >= 2 pressure stacks shrugs light flinches.
	if (kd.equipment_class == "sword" && st.innate_stacks >= 2 &&
			static_cast<size_t>(reaction) < data_.reactions.reactions.size() &&
			data_.reactions.reactions[static_cast<size_t>(reaction)].name == "flinch") {
		return true;
	}
	if (st.move < 0) {
		return false;
	}
	const MoveDef &md = data_.moves[st.move];
	for (const ArmorDef &ar : md.armor) {
		if (ar.frames.contains(st.move_frame) && (ar.ignores_mask & bit(reaction))) {
			return true;
		}
	}
	if (passives_.ever == 0) {
		return false;
	}
	const PassiveCtx c = passive_self_ctx(*this, target);
	bool armour = false;
	each_live_mod(*this, target, [&](const PassiveTable &tb, const PassiveModDef &m) {
		armour = m.on < 0 && m.effect == PE_ARMOUR_FRAMES && passive_moves_match(m, st.move) &&
				(static_cast<uint32_t>(m.value) & bit(reaction)) != 0 && armour_frame(md, st.move_frame, m.frames) &&
				passive_conds_hold(*this, c, tb, m);
		return armour;
	});
	return armour;
}

// H15: the actor's kind's scale times move's reach_permille (blades only); move is its current move, or would_hit's
// hypothetical one, so the look-ahead sees the reach a passive gives.
Real World::reach_scale(int actor, int move) const {
	const Real k = data_.kinds[state_.actors[actor].kind].scale;
	if (passives_.ever == 0) {
		return k;
	}
	const int cap = passive_data_.caps.reach_bonus_permille;
	const int32_t sum = self_sum(*this, actor, PE_REACH, move, PSRC_MELEE, -cap, cap);
	return sum == 0 ? k : scale_permille_real(k, 1000 + sum);
}

// H17: the radius both the sim and its views use while a hazard is live.
Real World::hazard_radius(const HazardState &hz) const {
	if (hz.move < 0 || hz.move >= static_cast<int>(data_.moves.size()) || hz.def < 0 ||
			hz.def >= static_cast<int>(data_.moves[hz.move].hazards.size())) {
		return 0;
	}
	const HazardDef &hazard = data_.moves[hz.move].hazards[hz.def];
	const Real base = hazard.radius;
	if (passive_live_table(*this, hz.owner) == nullptr) {
		return base;
	}
	const int cap = passive_data_.caps.reach_bonus_permille;
	const int32_t sum = self_sum(*this, hz.owner, PE_REACH, hz.move, hazard_source(hazard), -cap, cap);
	return scale_permille_real(base, 1000 + sum);
}

// All root-motion consumers, including the hypothetical path used by would_hit, use this same scale.
Real World::root_motion_scale(int actor, int move) const {
	const Real base = data_.kinds[state_.actors[actor].kind].scale;
	if (passives_.ever == 0) {
		return base;
	}
	const int64_t mm = query_sum(*this, passive_self_ctx(*this, actor), PE_MOVE_DISTANCE, move, PSRC_ANY);
	if (mm == 0) {
		return base;
	}
	Real forward = 0;
	for (const RootMotionDef &root : data_.moves[move].root_motion) {
		forward += root.forward;
	}
	return forward > 0 ? base + Real(mm) / (Real(1000) * forward) : base;
}

int World::guard_stamina_regen_delay(int actor) const {
	const ActorState &s = state_.actors[actor];
	const int base = data_.kinds[s.kind].stamina_regen_delay;
	if (passives_.ever == 0) {
		return base;
	}
	const int64_t delta = query_sum(*this, passive_self_ctx(*this, actor), PE_REGEN_DELAY, s.move, PSRC_ANY);
	return passive_clamp(base + delta, 0, base);
}

Real World::save_guard(int actor, uint64_t tick) {
	PassiveActor &p = passives_.actors[actor];
	if (passives_.ever == 0 || tick < static_cast<uint64_t>(p.guard_save_ready)) {
		return 0;
	}
	const PassiveCtx context = passive_self_ctx(*this, actor);
	Real saved = 0;
	each_live_mod(*this, actor, [&](const PassiveTable &tb, const PassiveModDef &m) {
		if (!query_applies(*this, context, tb, m, PE_GUARD_SAVE, state_.actors[actor].move, PSRC_ANY, PS_NONE)) {
			return false;
		}
		p.guard_save_ready = static_cast<int32_t>(std::min<uint64_t>(tick + m.duration_ticks, INT32_MAX));
		saved = Real(m.value);
		return true;
	});
	return saved;
}

// H18: the gear's guard cost factor times the blocker's guard_cost mods (scope self, on its own current move) and the
// attacker's (scope target, on the attacking move), summed and floored at cost_floor_permille.
Real World::guard_cost_factor(int target, int attacker, int move) const {
	const Real base = Real(guard_cost_permille(target)) * Real(0.001);
	if (passives_.ever == 0) {
		return base;
	}
	int64_t sum = 0;
	if (valid_actor(target)) {
		PassiveCtx c = passive_self_ctx(*this, target);
		c.other = attacker;
		sum += query_sum(*this, c, PE_GUARD_COST, state_.actors[target].move, PSRC_ANY, PS_SELF);
	}
	if (valid_actor(attacker)) {
		const HitPre pre = hit_pre(target);
		const PassiveCtx c = hit_ctx(*this, attacker, target, PSRC_MELEE, pre);
		sum += query_sum(*this, c, PE_GUARD_COST, move, PSRC_ANY, PS_TARGET);
	}
	const int32_t clamped =
			passive_clamp(sum, floor_lo(passive_data_.caps.cost_floor_permille), passive_data_.caps.increase_cap_permille);
	return clamped == 0 ? base : scale_permille_real(base, 1000 + clamped);
}

} // namespace combat
