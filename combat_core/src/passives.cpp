// The passive module's runtime state (skills_v2 step 7, docs/research/skill-loadout.md 6.3-6.4, P4b-P4f; passives.h
// is the contract, passives_data.cpp loads the tables, passives_hooks.cpp holds the query hooks). Spawn places an
// actor's learned set beside its skill bar; the triggers (passive_note, from emit) fill a bank by the event tick's
// parity, and step_passives lands it one tick later, at one point. Nothing here runs while passives_.ever is 0, so no
// replay without a learned set moves. Integers and permille; actors in id order, nodes and mods in file order; nothing
// here allocates.
#include "combat/world.h"

#include "internal.h"

#include <algorithm>
#include <cstdint>
#include <string>

namespace combat {

using namespace detail;

namespace detail {

int32_t passive_clamp(int64_t sum, int32_t lo, int32_t hi) {
	return static_cast<int32_t>(std::min<int64_t>(hi, std::max<int64_t>(lo, sum)));
}

const PassiveTable *passive_live_table(const World &w, int actor) {
	if (w.passives_state().ever == 0 || !w.valid_actor(actor)) {
		return nullptr;
	}
	const PassiveActor &pa = w.passives_state().actors[actor];
	const std::vector<PassiveTable> &tables = w.passive_data().tables;
	if (pa.table < 0 || pa.table >= static_cast<int>(tables.size()) ||
			pa.generation != w.state().actors[actor].generation) {
		return nullptr;
	}
	return &tables[pa.table];
}

bool passive_node_live(const World &w, int actor, const PassiveTable &tb, int node) {
	const PassiveNodeDef &nd = tb.nodes[node];
	if (nd.type != PN_UPGRADE) {
		return true;
	}
	if (nd.parent < 0 || nd.parent >= static_cast<int>(tb.nodes.size()) || !w.skill_bar_active(actor)) {
		return false;
	}
	const int move = tb.nodes[nd.parent].move;
	const SkillBarActor &sb = w.skill_bar_state().actors[actor];
	return move >= 0 && std::find(std::begin(sb.moves), std::end(sb.moves), move) != std::end(sb.moves);
}

bool passive_moves_match(const PassiveModDef &m, int move) {
	return m.any_move || (move >= 0 && move < kMaxMoves && (m.moves & move_bit(move)) != 0);
}

int32_t passive_stacks_now(const PassiveActor &pa, const PassiveTable &tb, int counter, int64_t now) {
	if (counter < 0 || counter >= static_cast<int>(tb.counters.size()) || counter >= kMaxPassiveCounters) {
		return 0;
	}
	const int64_t v = int64_t(pa.stacks[counter]) + pa.bank[now & 1].stack_add[counter];
	return passive_clamp(v, 0, tb.counters[counter].cap);
}

bool passive_guarding(const World &w, const ActorState &s) {
	return s.move >= 0 && s.move < static_cast<int>(w.data().moves.size()) && w.data().moves[s.move].guard.enabled;
}

PassiveCtx passive_self_ctx(const World &w, int actor) {
	PassiveCtx c;
	c.self = actor;
	c.now = static_cast<int64_t>(w.state().tick) + 1;
	return c;
}

} // namespace detail

namespace {

int32_t clamp_tick(uint64_t t) {
	return static_cast<int32_t>(std::min<uint64_t>(t, INT32_MAX));
}

bool distance_test(const World &w, const PassiveCtx &c, int32_t mm, bool above) {
	if (!w.valid_actor(c.other)) {
		return false;
	}
	const ActorState &s = w.state().actors[c.self];
	const ActorState &o = w.state().actors[c.other];
	const Real dx = o.pos.x - s.pos.x;
	const Real dz = o.pos.z - s.pos.z;
	const Real d2 = dx * dx + dz * dz;
	const Real lim = Real(mm) * Real(0.001);
	return above ? d2 > lim * lim : d2 < lim * lim;
}

bool cond_holds(const World &w, const PassiveCtx &c, const PassiveActor &pa, const PassiveTable &tb,
		const PassiveCondDef &d) {
	const ActorState &s = w.state().actors[c.self];
	switch (d.kind) {
		case PC_SELF_HP_ABOVE:
			return int64_t(s.hp) * 1000 >= int64_t(d.value) * s.max_hp;
		case PC_SELF_HP_BELOW:
			return int64_t(s.hp) * 1000 < int64_t(d.value) * s.max_hp;
		case PC_SELF_MANA_ABOVE: {
			const Real pool = w.mana_max_of(c.self);
			return pool > 0 && s.mana * Real(1000) >= Real(d.value) * pool;
		}
		case PC_SELF_STAMINA_FULL:
			return s.stamina >= w.stamina_max_of(c.self);
		case PC_TARGET_HP_ABOVE:
			return c.pre != nullptr && c.pre->hp_permille >= d.value;
		case PC_TARGET_HP_BELOW:
			return c.pre != nullptr && c.pre->hp_permille < d.value;
		case PC_TARGET_IN_REACTION:
			return c.pre != nullptr && (c.pre->reaction_bits & d.value) != 0;
		case PC_TARGET_GUARDING:
			return c.pre != nullptr && c.pre->guarding != 0;
		case PC_FROM_BEHIND:
			return c.pre != nullptr && w.valid_actor(c.other) &&
					behind(w.state().actors[c.other], c.from_x, c.from_z, behind_cos(d.value));
		case PC_SELF_GUARDING:
			return passive_guarding(w, s);
		case PC_DISTANCE_ABOVE:
			return distance_test(w, c, d.value, true);
		case PC_DISTANCE_BELOW:
			return distance_test(w, c, d.value, false);
		case PC_IN_COMBAT:
			return w.in_combat(c.self);
		case PC_OUT_OF_COMBAT:
			return !w.in_combat(c.self);
		case PC_WITHIN_AFTER:
			return d.trigger >= 0 && d.trigger < PT_COUNT && pa.last_tick[d.trigger] >= 0 &&
					c.now - pa.last_tick[d.trigger] <= d.value;
		case PC_STACKS_AT_LEAST:
			return passive_stacks_now(pa, tb, d.counter, c.now) >= d.value;
		case PC_STACKS_BELOW:
			return passive_stacks_now(pa, tb, d.counter, c.now) < d.value;
		default:
			return false;
	}
}

// A triggered mod's effect into the bank; false when it found nothing to land on (a refund or cut whose scope holds no
// bound slot: a move not on the bar has no own slot).
bool land_in_bank(PassiveBank &bank, const PassiveTable &tb, const PassiveModDef &m, const SkillBarActor *bar,
		int move) {
	const bool counter_ok = m.counter >= 0 && m.counter < static_cast<int>(tb.counters.size()) &&
			m.counter < kMaxPassiveCounters;
	switch (m.effect) {
		case PE_COOLDOWN_REFUND:
		case PE_COOLDOWN_CUT: {
			bool landed = false;
			for (int slot = 0; slot < kActiveSlots && bar != nullptr; ++slot) {
				const int bound = bar->moves[slot];
				const bool hit = bound >= 0 &&
						(m.scope == PS_BAR || (m.scope == PS_OWN && bound == move) ||
								(m.scope == PS_OTHERS && bound != move));
				if (!hit) {
					continue;
				}
				int32_t &into = m.effect == PE_COOLDOWN_REFUND ? bank.refund_permille[slot] : bank.cut_ticks[slot];
				into = passive_clamp(int64_t(into) + m.value, 0, m.effect == PE_COOLDOWN_REFUND ? 1000 : INT32_MAX);
				landed = true;
			}
			return landed;
		}
		case PE_STAMINA_RESTORE:
			bank.stamina = passive_clamp(int64_t(bank.stamina) + m.value, 0, INT32_MAX);
			return true;
		case PE_MANA_RESTORE:
			bank.mana = passive_clamp(int64_t(bank.mana) + m.value, 0, INT32_MAX);
			return true;
		case PE_HEAL:
			bank.heal_permille = passive_clamp(int64_t(bank.heal_permille) + m.value, 0, 1000);
			return true;
		case PE_STACK_ADD:
			if (counter_ok) {
				bank.stack_add[m.counter] = passive_clamp(int64_t(bank.stack_add[m.counter]) + m.add, 0, INT32_MAX);
			}
			return counter_ok;
		case PE_STACK_CLEAR:
			if (counter_ok) {
				bank.stack_clear |= 1u << m.counter;
			}
			return counter_ok;
		default:
			return false;
	}
}

// One trigger for one actor holding a live learned set: its last tick of the trigger, then each live node's mods on
// it whose moves and conditions hold (and whose once_per_use has not fired this use) fill the bank of the event
// tick's parity. Writes only pa.
void fire_trigger(const World &w, StatusState &statuses, PassiveState &state, int actor, int trigger, int move, int other, uint64_t tick) {
	const PassiveTable *tb = passive_live_table(w, actor);
	if (tb == nullptr) {
		return;
	}
	PassiveActor &pa = state.actors[actor];
	pa.last_tick[trigger] = clamp_tick(tick);
	PassiveCtx c = passive_self_ctx(w, actor);
	c.other = other;
	c.now = static_cast<int64_t>(tick);
	const bool contact = w.valid_actor(other) && move == w.state().actors[actor].move;
	const bool fresh_contact = contact && !state.contacts[actor].test(other);
	bool record_contact = false;
	PassiveBank &bank = pa.bank[tick & 1];
	const SkillBarActor *bar = w.skill_bar_active(actor) ? &w.skill_bar_state().actors[actor] : nullptr;
	const int n = std::min(static_cast<int>(tb->nodes.size()), kMaxPassiveNodes);
	for (int k = 0; k < n; ++k) {
		if (!passive_learned(pa, k) || !passive_node_live(w, actor, *tb, k)) {
			continue;
		}
		const uint32_t once_bit = 1u << (k & 31);
		const bool used = (pa.once_used[k >> 5] & once_bit) != 0;
		for (const PassiveModDef &m : tb->nodes[k].mods) {
			if (m.on != trigger || !passive_moves_match(m, move) || (m.once_per_use && used) ||
					(m.once_per_target && !fresh_contact) ||
					!passive_conds_hold(w, c, *tb, m)) {
				continue;
			}
			if (m.effect == PE_APPLY_STATUS) {
				const auto type = static_cast<StatusType>(m.status_type);
				const int recipient = type == StatusType::Slow ? other : actor;
				if (!queue_status(statuses, w, recipient, actor, type, m.value, m.duration_ticks, tick)) {
					continue;
				}
			} else {
				if (!land_in_bank(bank, *tb, m, bar, move)) {
					continue;
				}
				bank.fired |= 1u << m.effect;
			}
			record_contact |= m.once_per_target;
			if (m.once_per_use) {
				pa.once_used[k >> 5] |= once_bit;
			}
		}
	}
	if (record_contact) {
		state.contacts_ever = 1;
		state.contacts[actor].set(other);
	}
}

// The start of a move (EV_MOVE_START, or EV_MOVE_UPGRADE with the new move): its once_per_use nodes may fire again,
// then the dodge and skill triggers.
void note_move_start(const World &w, StatusState &statuses, PassiveState &state, int actor, int move, uint64_t tick) {
	const PassiveTable *tb = passive_live_table(w, actor);
	if (tb == nullptr || move < 0 || move >= static_cast<int>(w.data().moves.size())) {
		return;
	}
	PassiveActor &pa = state.actors[actor];
	state.contacts[actor].clear();
	const int n = std::min(static_cast<int>(tb->nodes.size()), kMaxPassiveNodes);
	for (int k = 0; k < n; ++k) {
		for (const PassiveModDef &m : tb->nodes[k].mods) {
			if (m.once_per_use && passive_moves_match(m, move)) {
				pa.once_used[k >> 5] &= ~(1u << (k & 31));
			}
		}
	}
	if (w.data().moves[move].kind == MoveKind::Dodge) {
		fire_trigger(w, statuses, state, actor, PT_DODGE, move, -1, tick);
	}
	if ((w.data().kinds[w.state().actors[actor].kind].cls.skills_mask & move_bit(move)) != 0) {
		fire_trigger(w, statuses, state, actor, PT_SKILL, move, -1, tick);
	}
}

// The last tick's bank on a live actor (not KO'd): clears, then stack adds (refreshing a counter's duration), then
// per bar slot the refund and the cut, the restores up to the pools, and the heal unless down. Returns its fired bits
// less every effect that applied nothing (a clear of an empty counter, an add to a full one with no duration to
// refresh, a refund or cut of no cooldown, a restore to a full pool, a heal at full health or while down).
uint32_t land_bank(const World &w, int actor, ActorState &s, PassiveActor &pa, const PassiveTable &tb,
		const PassiveBank &b, uint64_t t) {
	uint32_t applied = 0;
	const auto mark = [&](int effect, bool did) { applied |= did ? 1u << effect : 0u; };
	const int counters = std::min(static_cast<int>(tb.counters.size()), kMaxPassiveCounters);
	for (int k = 0; k < counters; ++k) {
		if ((b.stack_clear & (1u << k)) != 0) {
			mark(PE_STACK_CLEAR, pa.stacks[k] != 0);
			pa.stacks[k] = 0;
			pa.expires[k] = 0;
		}
	}
	for (int k = 0; k < counters; ++k) {
		if (b.stack_add[k] > 0) {
			const int32_t before = pa.stacks[k];
			pa.stacks[k] = passive_clamp(int64_t(pa.stacks[k]) + b.stack_add[k], 0, tb.counters[k].cap);
			mark(PE_STACK_ADD, pa.stacks[k] != before || tb.counters[k].duration_ticks > 0);
			if (tb.counters[k].duration_ticks > 0) {
				pa.expires[k] = clamp_tick(t + static_cast<uint64_t>(tb.counters[k].duration_ticks));
			}
		}
	}
	if (w.skill_bar_active(actor)) {
		const SkillBarActor &sb = w.skill_bar_state().actors[actor];
		for (int slot = 0; slot < kActiveSlots; ++slot) {
			const int m = sb.moves[slot];
			if (m < 0 || m >= kMaxMoves) {
				continue;
			}
			int32_t &cd = s.cooldown[m];
			if (b.refund_permille[slot] > 0) {
				const int32_t cut = static_cast<int32_t>(int64_t(cd) * std::min(1000, b.refund_permille[slot]) / 1000);
				mark(PE_COOLDOWN_REFUND, cut > 0);
				cd -= cut;
			}
			if (b.cut_ticks[slot] > 0) {
				mark(PE_COOLDOWN_CUT, cd > 0);
				cd = passive_clamp(int64_t(cd) - b.cut_ticks[slot], 0, INT32_MAX);
			}
		}
	}
	if (b.stamina > 0) {
		const Real top = w.stamina_max_of(actor);
		mark(PE_STAMINA_RESTORE, s.stamina < top);
		s.stamina = s.stamina < top ? std::min(top, s.stamina + Real(b.stamina)) : s.stamina;
	}
	if (b.mana > 0) {
		const Real top = w.mana_max_of(actor);
		mark(PE_MANA_RESTORE, s.mana < top);
		s.mana = s.mana < top ? std::min(top, s.mana + Real(b.mana)) : s.mana;
	}
	if (b.heal_permille > 0 && !w.is_down(actor)) {
		const int64_t gain = int64_t(s.max_hp) * std::min(1000, b.heal_permille) / 1000;
		mark(PE_HEAL, gain > 0 && s.hp < s.max_hp);
		s.hp = s.hp < s.max_hp ? static_cast<int32_t>(std::min<int64_t>(s.max_hp, s.hp + gain)) : s.hp;
	}
	return b.fired & applied;
}

} // namespace

bool detail::passive_conds_hold(const World &w, const PassiveCtx &c, const PassiveTable &tb, const PassiveModDef &m) {
	const PassiveActor &pa = w.passives_state().actors[c.self];
	for (const PassiveCondDef &d : m.when) {
		if (!cond_holds(w, c, pa, tb, d)) {
			return false;
		}
	}
	return true;
}

// ---------------------------------------------------------------------------
// Spawn (P4b, H7-H9)

bool World::check_loadout_skills(int kind, const Loadout &loadout, std::string &err) const {
	return (!loadout.has_skill_bar || check_skill_bar(kind, loadout.skill_bar, err)) &&
			check_passives(kind, loadout, err);
}

void World::place_loadout_skills(int actor, const Loadout &loadout) {
	place_skill_bar(actor, loadout);
	place_passives(actor, loadout);
}

void World::clear_loadout_skills(int actor) {
	if (actor < 0 || actor >= kMaxActors) {
		return;
	}
	skill_bar_.actors[actor] = SkillBarActor{};
	passives_.actors[actor] = PassiveActor{};
	statuses_.actors[actor] = StatusActor{};
	passives_.contacts[actor].clear();
}

// A spawned learned set, however small, puts the module in play (ever), so its state joins the raid checksum and the
// snapshot from here on. A respawn keeps it; EV_RESPAWN clears its stacks and pending effects (passive_note).
void World::place_passives(int actor, const Loadout &loadout) {
	if (actor < 0 || actor >= kMaxActors) {
		return;
	}
	PassiveActor &pa = passives_.actors[actor];
	pa = PassiveActor{};
	if (!loadout.has_passives) {
		return;
	}
	pa.table = passive_data_.table_of(state_.actors[actor].kind);
	pa.generation = state_.actors[actor].generation;
	const int count = std::min(std::max(loadout.passive_count, 0), kMaxPassiveNodes);
	for (int k = 0; k < count; ++k) {
		const int node = loadout.passives[k];
		if (node >= 0 && node < kMaxPassiveNodes) {
			pa.learned[node >> 5] |= 1u << (node & 31);
		}
	}
	passives_.ever = 1;
}

// ---------------------------------------------------------------------------
// Triggers and the step (P4d-P4f, H1-H2)

void World::note_event(const Event &e) {
	note_xp(e);
	passive_note(e);
}

// emit's passive hook (H1): it mutates PassiveState inside emit, in emit order, and nothing else: it never writes
// ActorState and never emits, so it cannot recurse. A kill is the victim's first EV_DOWN or EV_KO of a life, credited
// to the event's other once (a downed-then-KO'd victim credits one kill); EV_RESPAWN starts a new life.
void World::passive_note(const Event &e) {
	if (passives_.ever == 0) {
		return;
	}
	const auto trigger = [&](int actor, int which, int move, int other) {
		if (actor >= 0 && actor < kMaxActors) {
			fire_trigger(*this, statuses_, passives_, actor, which, move, other, e.tick);
		}
	};
	const auto move_of = [&](int actor) { return valid_actor(actor) ? state_.actors[actor].move : -1; };
	switch (e.type) {
		case EV_MOVE_START:
		case EV_MOVE_UPGRADE: // the new move (e.move) starts in place of the old one
			if (e.actor >= 0 && e.actor < kMaxActors) {
				note_move_start(*this, statuses_, passives_, e.actor, e.move, e.tick);
			}
			break;
		case EV_EVADE:
			trigger(e.actor, PT_EVADE, move_of(e.actor), e.other);
			break;
		case EV_BLOCKED:
			trigger(e.actor, PT_BLOCK, move_of(e.actor), e.other);
			break;
		case EV_GUARD_BREAK:
			trigger(e.other, PT_GUARD_BREAK, e.move, e.actor);
			break;
		case EV_HIT:
			trigger(e.actor, PT_HIT_LANDED, e.move, e.other);
			trigger(e.other, PT_HIT_TAKEN, move_of(e.other), e.actor);
			break;
		case EV_DOWN:
		case EV_KO:
			if (e.other >= 0 && e.actor >= 0 && e.actor < kMaxActors && passives_.actors[e.actor].killed == 0) {
				passives_.actors[e.actor].killed = 1;
				trigger(e.other, PT_KILL, e.move, e.actor);
			}
			break;
		case EV_RESPAWN:
			if (e.actor >= 0 && e.actor < kMaxActors) {
				PassiveActor &pa = passives_.actors[e.actor];
				pa.killed = 0;
				pa.guard_save_ready = 0;
				statuses_.actors[e.actor] = StatusActor{};
				passives_.contacts[e.actor].clear();
				std::fill(std::begin(pa.once_used), std::end(pa.once_used), 0u);
				std::fill(std::begin(pa.stacks), std::end(pa.stacks), 0);
				std::fill(std::begin(pa.expires), std::end(pa.expires), 0);
				pa.bank[0] = PassiveBank{};
				pa.bank[1] = PassiveBank{};
			}
			break;
		default:
			break;
	}
}

void World::step_classes(uint64_t t) {
	step_archer(t);
	step_passives(t);
	step_statuses(t);
}

// The one point triggered effects land (H2), one tick after their event: per actor in id order, its expired counters
// end, then the last tick's bank lands (a KO'd actor's is dropped) and an EV_PASSIVE names what landed.
void World::step_passives(uint64_t t) {
	if (passives_.ever == 0) {
		return;
	}
	for (int i = 0; i < state_.actor_count; ++i) {
		const PassiveTable *tb = passive_live_table(*this, i);
		if (tb == nullptr) {
			continue;
		}
		PassiveActor &pa = passives_.actors[i];
		ActorState &s = state_.actors[i];
		for (int k = 0; k < kMaxPassiveCounters; ++k) {
			if (pa.expires[k] != 0 && static_cast<int64_t>(t) >= pa.expires[k]) {
				pa.stacks[k] = 0;
				pa.expires[k] = 0;
			}
		}
		PassiveBank &b = pa.bank[(t - 1) & 1];
		const uint32_t fired = s.ko ? 0u : land_bank(*this, i, s, pa, *tb, b, t);
		b = PassiveBank{};
		if (fired != 0) {
			emit(make_event(t, EV_PASSIVE, i, -1, -1, static_cast<int>(fired)));
		}
	}
}

int World::passive_stacks(int actor, int counter) const {
	const PassiveTable *tb = passive_live_table(*this, actor);
	if (tb == nullptr || counter < 0 || counter >= static_cast<int>(tb->counters.size()) ||
			counter >= kMaxPassiveCounters) {
		return 0;
	}
	return passives_.actors[actor].stacks[counter];
}

uint64_t World::passives_checksum() const {
	return fnv1a(&passives_, passives_.contacts_ever ? kPassiveStateSize : kPassiveStateCoreSize);
}

uint64_t World::fold_passives(uint64_t seed) const {
	return passives_.ever ? fnv1a(&passives_, passives_.contacts_ever ? kPassiveStateSize : kPassiveStateCoreSize, seed) : seed;
}

} // namespace combat
