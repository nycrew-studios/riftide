// Downed and revive (#836, #926, downed.h; Pablo, 2026-11-12: "death in a squad: allow revives similar to arc
// raiders"; 2026-11-13: everyone goes down, solo too).
//
// In a raid level every player at 0 health goes down instead of dying: solo, last standing or not. Down, it falls through its kind's death reaction and lies without the get-up; from the end of
// the down phase it may crawl at down.crawl_speed_mps. Its commands are dropped (DROP_DOWNED) and its raid actions
// refused (REFUSE_DOWNED), but a tear (#1088, seams.cpp). Its pool of down.hp health bleeds empty over down.bleed_ticks; an enemy hit drains it by
// the damage after armour, with no reaction and no knockback (HIT_DOWNED). An empty pool is its KO: down_out
// finished (a hit emptied it) or bled_out, then ko, then raid_death in this tick's step_raid. The kill is the downer's
// (#981, Pablo 2026-11-15): down_out's other and the ko's attacker are the actor whose hit put it down, a monster too,
// whoever lands the finishing hit; finished or bled_out is only the cause. Monsters leave it
// alone: never their target (brain.cpp), and their swings pass it (hits.cpp); a player's hit, a hazard or projectile
// already on its way, or a swing landing on the tick it went down drains it. Inside
// an open seam's extract_radius_m it extracts as a standing player does (seams.cpp), and is down no more.
//
// A standing ally in reach sends revive with F. A stranger uses V and needs a stone (SPEC-0003).
// A carried stone shortens only the ally channel. It is spent on success. The reviver stands
// still, as a tear does (seams.cpp): a channel of N ticks finishes on its start tick + N - 1, and ends early on
// revive_stop, a hit on the reviver, a movement input, a command on raid.json's channel_interrupts (#660), leaving the reach, the reviver down or KO'd, or
// the target gone. While a channel runs the target's bleed pauses and its crawl is ignored. The revived player
// stands with max_hp x down.revive_hp_permille / 1000 through its knockdown's get-up. With nobody to revive it, it
// crawls until it is finished, bleeds out on its own pool or gives up: `give_up` (#1501) is down_out gave_up, then ko, then
// raid_death in this tick's step_raid, the kill its downer's as for a bleed-out; a revive on it ends gone. The game holds
// F for down.give_up_hold_ticks before it sends the action: the sim acts on the action alone. No squad-out (#926):
// down_out squad_out is never emitted; its name stays so the others do not move.
//
// A standing rival may finish it instead (SPEC-0001 AC-7, execute.cpp): `execute` channels down.execute_ticks under the
// revive's interrupts, and done is down_out finished, credited to its downer. Crawling bleeds down.crawl_bleed_permille
// of the pool's hp a tick instead of hp (SPEC-0001 AC-8).
//
// Each tick, after items and seams and before step_raid: (1) this tick's revive, execute, revive_stop and give_up in
// push order; (2) the channels, reviving players by slot, then executing ones; (3) the bleed, down players in actor order.
// Distances are squared, in Real, on the ground plane; the pool is integer points; no rng.
#include "combat/world.h"

#include "internal.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <iterator>
#include <limits>
#include <string>

namespace combat {

using namespace detail;

namespace {

const char *const kReviveEndNames[] = {"done", "released", "hit", "moved", "command", "reach", "down", "gone"};
const char *const kDownOutNames[] = {"finished", "bled_out", "squad_out", "raid", "gave_up"};
// The down block's numbers and their bounds.
struct DownKey {
	const char *key;
	double lo;
	double hi;
	bool integer;
	const char *bounds; // as the error prints them
};
constexpr int kMaxDownTicks = 60 * 60 * 60 * 4; // four hours of ticks: a bound, as data.cpp's kMaxRaidTicks
const DownKey kDownKeys[] = {
		{"bleed_ticks", 1, kMaxDownTicks, true, "an integer in [1, 864000]"},
		{"hp", 1, 100000, true, "an integer in [1, 100000]"},
		{"crawl_speed_mps", 0, 10, false, "in [0, 10]"},
		{"revive_ticks", 1, kMaxDownTicks, true, "an integer in [1, 864000]"},
		{"revive_reach_m", 0.01, 100, false, "in [0.01, 100]"},
		{"revive_hp_permille", 1, 1000, true, "an integer in [1, 1000]"},
		{"give_up_hold_ticks", 1, kMaxDownTicks, true, "an integer in [1, 864000]"}, // #1501: the game's hold, read as a tunable
		{"execute_ticks", 1, kMaxDownTicks, true, "an integer in [1, 864000]"},       // SPEC-0001 AC-7: the finisher's channel
		{"crawl_bleed_permille", 1000, 5000, true, "an integer in [1000, 5000]"},     // SPEC-0001 AC-8: crawling bleeds faster
};

bool within(const ActorState &a, const ActorState &b, Real r) {
	const Real dx = a.pos.x - b.pos.x;
	const Real dz = a.pos.z - b.pos.z;
	return dx * dx + dz * dz <= r * r;
}

// A `down` block: each number within its bounds, and the pool's points in 32 bits.
// `partial` (a preset's own block): keys may be missing.
bool parse_down(const nlohmann::json &o, const std::string &where, bool partial, DownDef &out, std::string &err) {
	if (!o.is_object()) {
		err = where + ": expected an object";
		return false;
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		const bool known = it.key() == "notes" || it.key() == "stranger_revive_item" ||
				std::any_of(std::begin(kDownKeys), std::end(kDownKeys), [&](const DownKey &k) { return it.key() == k.key; });
		if (!known) {
			err = where + ": unknown key \"" + it.key() + "\"";
			return false;
		}
	}
	double v[std::size(kDownKeys)] = {};
	for (size_t k = 0; k < std::size(kDownKeys); ++k) {
		const DownKey &dk = kDownKeys[k];
		const auto f = o.find(dk.key);
		if (f == o.end()) {
			if (partial) {
				continue;
			}
			err = where + ": missing \"" + dk.key + "\"";
			return false;
		}
		v[k] = f->is_number() ? f->get<double>() : -1;
		if (!f->is_number() || !(v[k] >= dk.lo && v[k] <= dk.hi) || (dk.integer && std::floor(v[k]) != v[k])) {
			err = where + "." + dk.key + ": must be " + dk.bounds;
			return false;
		}
	}
	if (partial) {
		return true;
	}
	if (v[1] * v[0] > double(std::numeric_limits<int32_t>::max())) {
		err = where + ": hp x bleed_ticks (the pool's points) must fit in 32 bits";
		return false;
	}
	out.bleed_ticks = static_cast<int32_t>(v[0]);
	out.hp = static_cast<int32_t>(v[1]);
	out.crawl_speed_mps = static_cast<Real>(v[2]);
	out.revive_ticks = static_cast<int32_t>(v[3]);
	out.revive_reach_m = static_cast<Real>(v[4]);
	out.revive_hp_permille = static_cast<int32_t>(v[5]);
	out.give_up_hold_ticks = static_cast<int32_t>(v[6]);
	out.execute_ticks = static_cast<int32_t>(v[7]);
	out.crawl_bleed_permille = static_cast<int32_t>(v[8]);
	return true;
}

// The gate is an item ID, so the numeric raid tunables do not carry it. Resolve it after applying the preset.
bool resolve_revive_item(const nlohmann::json &block, const std::string &where, const RaidData &data,
		DownDef &out, std::string &err) {
	out.stranger_revive_item = -1;
	const auto item = block.find("stranger_revive_item");
	if (item == block.end() || item->is_null()) {
		return true;
	}
	if (!item->is_string() || item->get_ref<const std::string &>().empty()) {
		err = where + ".stranger_revive_item: expected an item id or null";
		return false;
	}
	if (!data.ready) {
		return true; // Items may load after raid.json.
	}
	const int def = data.items.find(item->get_ref<const std::string &>());
	if (def < 0 || data.items.items[def].revive_ticks_squadmate <= 0) {
		err = where + ".stranger_revive_item: expected a revive item from items.json";
		return false;
	}
	out.stranger_revive_item = def;
	return true;
}

} // namespace

const char *revive_end_name(int end) {
	return (end >= REVIVE_DONE && end <= REVIVE_GONE) ? kReviveEndNames[end] : "";
}

const char *down_out_name(int out) {
	return (out >= DOWN_OUT_FINISHED && out <= DOWN_OUT_GAVE_UP) ? kDownOutNames[out] : "";
}

// raid.json's `down` block (#836): the file's, every preset's over it (as every preset must give valid rules), then
// the numbers in effect (the level's preset and the overrides) from the tunables into data.rules.down.
bool load_down_rules(RaidData &data, std::string &err) {
	if (data.raid_text.empty()) {
		return true;
	}
	const nlohmann::json root = nlohmann::json::parse(data.raid_text, nullptr, false);
	const auto down = root.find("down");
	if (down == root.end()) {
		err = "raid: missing \"down\"";
		return false;
	}
	DownDef check;
	if (!parse_down(*down, "raid.down", false, check, err) ||
			!resolve_revive_item(*down, "raid.down", data, check, err)) {
		return false;
	}
	data.rules.down.stranger_revive_item = check.stranger_revive_item;
	if (const auto presets = root.find("presets"); presets != root.end() && presets->is_object()) {
		for (auto it = presets->begin(); it != presets->end(); ++it) {
			const auto pd = it->find("down");
			if (pd == it->end()) {
				continue;
			}
			const std::string where = "raid.presets." + it.key() + ".down";
			nlohmann::json merged = *down;
			if (!parse_down(*pd, where, true, check, err)) {
				return false;
			}
			merged.update(*pd);
			if (!parse_down(merged, where, false, check, err) || !resolve_revive_item(merged, where, data, check, err)) {
				return false;
			}
			if (data.level.has_raid && data.level.preset == it.key()) {
				data.rules.down.stranger_revive_item = check.stranger_revive_item;
			}
		}
	}
	nlohmann::json effect = nlohmann::json::object();
	for (const RaidTunable &t : data.tunables) {
		if (t.key.rfind("raid.down.", 0) == 0) {
			effect[t.key.substr(10)] = t.value;
		}
	}
	return parse_down(effect, "raid.down", false, data.rules.down, err);
}

// ---------------------------------------------------------------------------
// Who is down

bool World::is_down(int actor) const {
	if (actor < 0 || actor >= state_.actor_count) {
		return false;
	}
	const ActorState &s = state_.actors[actor];
	return s.active && s.player_slot >= 0 && s.player_slot < kMaxPlayers && down_.players[s.player_slot].down != 0;
}

int World::revive_duration_ticks(int slot) const {
	if (slot < 0 || slot >= kMaxPlayers || down_.players[slot].reviving < 0) {
		return 0;
	}
	return down_.stone_ticks[slot] > 0 ? down_.stone_ticks[slot] : raid_data_.rules.down.revive_ticks;
}

// ---------------------------------------------------------------------------
// Down, drained, out

// The hit that brought it to 0 (take_damage): its pool fills, its move, buffer, holds and hazards end, and its
// control meter resets; its own revive, if any, ends in step_down (REVIVE_DOWN). The caller starts the kind's death
// reaction, as for a KO.
void World::go_down(int target, int attacker, uint64_t t) {
	ActorState &s = state_.actors[target];
	const DownDef &dd = raid_data_.rules.down;
	DownPlayer &d = down_.players[s.player_slot];
	d.down = 1;
	d.pool = dd.hp * dd.bleed_ticks;
	d.reviver = -1;
	d.downer = attacker;
	d.down_tick = static_cast<int32_t>(std::min<uint64_t>(t, INT32_MAX));
	down_.ever = 1;
	s.hp = 0;
	s.move = -1;
	s.move_frame = 0;
	s.frame_advanced = 0;
	s.charging = 0;
	s.guard_held = 0;
	end_sprint(s, data_.kinds[s.kind], false);
	s.held &= HELD_WALK; // the walk mode stays; every button is let go
	for (BufferedCommand &b : s.buffer) {
		b = BufferedCommand{};
	}
	s.control_meter = 0;
	s.control_immune = 0;
	s.stagger_run = 0; // #2147: the stagger limiter starts again
	s.cc_casts = 0; // #2212: and crowd control's diminishing returns
	s.cc_window = 0;
	s.cc_from[0] = 0;
	s.cc_from[1] = 0;
	s.stagger_refuse = 0;
	s.stagger_reset = 0;
	clear_hazards_of(target);
	emit(make_event(t, EV_DOWN, target, attacker, -1, dd.bleed_ticks));
	update_target_marks(target, EV_DOWN, t);
}

// The actor a down player's death is credited to (#981): its downer, else (never in play: every down has one) the
// finisher.
int World::down_killer(int target, int finisher) const {
	const int downer = down_.players[state_.actors[target].player_slot].downer;
	return downer >= 0 ? downer : finisher;
}

// A hit on a down player: its pool loses damage x bleed_ticks. True when that emptied it (down_out finished, the
// down cleared): the caller KOs it, credited to down_killer.
bool World::drain_down(int attacker, int target, int damage, uint64_t t) {
	DownPlayer &d = down_.players[state_.actors[target].player_slot];
	const int64_t cost = int64_t(std::max(damage, 0)) * raid_data_.rules.down.bleed_ticks;
	d.pool = static_cast<int32_t>(std::max<int64_t>(0, int64_t(d.pool) - cost));
	if (d.pool > 0) {
		return false;
	}
	end_down(target, DOWN_OUT_FINISHED, down_killer(target, attacker), t);
	return true;
}

// Event down_out and the down cleared; the KO is the caller's. A revive on it ends in step_down (REVIVE_GONE).
void World::end_down(int i, int out, int other, uint64_t t) {
	update_target_marks(i, EV_DOWN_OUT, t);
	DownPlayer &d = down_.players[state_.actors[i].player_slot];
	d.down = 0;
	d.pool = 0;
	d.reviver = -1;
	d.downer = -1;
	d.down_tick = 0;
	emit(make_event(t, EV_DOWN_OUT, i, other, -1, 0, 0, -1, out));
}

// ---------------------------------------------------------------------------
// The actor step's down branch (update_actor) and its input

// Every command of a down player's input is dropped (#836): attacks, skills, the guard, dodges, the jump, the tonic,
// and the buttons' holds and releases.
void World::drop_down_commands(int i, uint32_t commands, uint64_t t) {
	for (int c = 0; c < CMD_COUNT; ++c) {
		if (commands & bit(c)) {
			emit_dropped(i, c, DROP_DOWNED, -1, t);
		}
	}
}

// Whether down actor i crawls this tick (SPEC-0001 AC-8): it lies at the end of its down phase, no revive channels
// on it, and its held direction is past the dead zone. update_down moves it when this holds before its reaction step,
// and the bleed charges down.crawl_bleed_permille when it holds after it. The two differ only on the tick the fall
// ends with a direction held, or a revive is cut with one held: that tick bleeds the crawl rate with no step
// (accepted: 150 points of a 1,080,000 pool, and no state is kept between the two).
bool World::down_crawls(int i) const {
	const ActorState &s = state_.actors[i];
	const bool lying = s.react_phase == RP_NONE || (s.react_phase == RP_DOWN && s.react_frame >= s.react_len);
	if (!lying || down_.players[s.player_slot].reviver >= 0) {
		return false;
	}
	Real wx = 0;
	Real wz = 0;
	rotate_by_yaw(s.in_move_x, s.in_move_z, s.in_yaw, wx, wz);
	return wx * wx + wz * wz > kMoveDeadZone * kMoveDeadZone;
}

// After the clocks and regeneration: its reaction runs until it lies at the end of the down phase, and then holds
// there (no get-up); from then on, unless a revive channels on it, it crawls along the held direction at
// down.crawl_speed_mps, turning at its kind's rate. No walking, sprint or buffer.
void World::update_down(int i, Vec3 from, uint64_t t) {
	ActorState &s = state_.actors[i];
	const bool lying = s.react_phase == RP_NONE || (s.react_phase == RP_DOWN && s.react_frame >= s.react_len);
	s.walk_mps = 0;
	if (!lying) {
		advance_reaction(i, t);
	} else if (down_crawls(i)) {
		const ActorKindDef &kd = data_.kinds[s.kind];
		Real wx = 0;
		Real wz = 0;
		rotate_by_yaw(s.in_move_x, s.in_move_z, s.in_yaw, wx, wz);
		const Real l2 = wx * wx + wz * wz;
		const Real l = std::sqrt(l2);
		const Real dx = wx / l;
		const Real dz = wz / l;
		if (s.face_x * dx + s.face_z * dz >= kd.turn_cos) {
			s.face_x = dx;
			s.face_z = dz;
		} else {
			const Real side = s.face_x * dz - s.face_z * dx >= 0 ? kd.turn_sin : -kd.turn_sin;
			const Real nx = s.face_x * kd.turn_cos - s.face_z * side;
			const Real nz = s.face_x * side + s.face_z * kd.turn_cos;
			normalize_xz(nx, nz, s.face_x, s.face_z);
		}
		const Real step = raid_data_.rules.down.crawl_speed_mps * std::min(l, Real(1)) * kDt;
		s.pos.x += s.face_x * step;
		s.pos.z += s.face_z * step;
		s.moved = 1;
	}
	sweep_world(i, from);
}

// ---------------------------------------------------------------------------
// The step

// Ends slot's revive (both sides cleared) with event revive_end; on REVIVE_DONE its target stands.
void World::end_revive(int slot, int actor, int end, uint64_t t) {
	DownPlayer &r = down_.players[slot];
	const int tslot = r.reviving;
	int target = -1;
	for (int j = 0; j < state_.actor_count && target < 0; ++j) {
		if (state_.actors[j].active && state_.actors[j].player_slot == tslot) {
			target = j;
		}
	}
	if (end == REVIVE_DONE && down_.stone_ticks[slot] > 0) {
		// The last stone is reserved while channeling. Fail closed if a restored inventory lacks it.
		if (consume_revive_item(raid_.players[slot], raid_data_.rules.down.stranger_revive_item)) {
			raid_stats(actor);
		} else {
			end = REVIVE_GONE;
		}
	}
	down_.stone_ticks[slot] = 0;
	r.reviving = -1;
	r.channel_ticks = 0;
	if (down_.players[tslot].reviver == slot) {
		down_.players[tslot].reviver = -1;
	}
	if (actor >= 0) {
		emit(make_event(t, EV_REVIVE_END, actor, target, -1, 0, 0, -1, end));
	}
	if (end != REVIVE_DONE) {
		return;
	}
	// Revived: up through the knockdown's get-up (unhittable, reactions.json), then control.
	ActorState &s = state_.actors[target];
	DownPlayer &d = down_.players[tslot];
	d = DownPlayer{};
	s.hp = std::max(1, scale_permille(s.max_hp, raid_data_.rules.down.revive_hp_permille));
	s.control_meter = 0;
	s.control_immune = 0;
	s.stagger_run = 0; // #2147: the stagger limiter starts again
	s.cc_casts = 0; // #2212: and crowd control's diminishing returns
	s.cc_window = 0;
	s.cc_from[0] = 0;
	s.cc_from[1] = 0;
	s.stagger_refuse = 0;
	s.stagger_reset = 0;
	if (s.react_phase == RP_DOWN) {
		s.react_phase = RP_GETUP;
		s.react_frame = 0;
		s.react_len = s.getup_len;
	}
	emit(make_event(t, EV_REVIVED, target, actor, -1, s.hp));
	update_target_marks(target, EV_REVIVED, t);
}

// The prompt and the action use the same checks. Keep the refusal order stable for replays.
int World::down_action_refusal(int i, int ti, int op) const {
	if (!raid_data_.ready || !raid_data_.level.has_raid || i < 0 || i >= state_.actor_count ||
			(op != RAID_REVIVE && op != RAID_EXECUTE)) {
		return REFUSE_OVER;
	}
	const ActorState &s = state_.actors[i];
	const int slot = s.player_slot;
	if (!s.active || slot < 0 || slot >= kMaxPlayers || raid_.raid_over || raid_.players[slot].outcome != RAID_RUNNING) {
		return REFUSE_OVER;
	}
	if (s.ko) return REFUSE_DEAD;
	if (is_down(i)) return REFUSE_DOWNED;
	if (ti == i || !is_down(ti)) return REFUSE_NOT_DOWN;
	const ActorState &target = state_.actors[ti];
	const bool ally = target.team == s.team;
	if (op == RAID_EXECUTE && ally) return REFUSE_SQUADMATE;
	const DownDef &dd = raid_data_.rules.down;
	if (!within(s, target, dd.revive_reach_m)) return REFUSE_REACH;
	const int item = dd.stranger_revive_item;
	if (op == RAID_REVIVE && !ally && item >= 0 && !carries_revive_item(raid_.players[slot], item)) {
		return REFUSE_NO_REVIVE_ITEM;
	}
	if (down_.players[slot].reviving >= 0 || down_.players[slot].executing >= 0 ||
			raid_.players[slot].channel_seam >= 0 || s.move >= 0 ||
			s.react_phase != RP_NONE || down_.players[target.player_slot].reviver >= 0) {
		return REFUSE_BUSY;
	}
	// Only a second finisher conflicts. A rescuer can still race an existing finisher.
	if (op == RAID_EXECUTE) {
		for (int k = 0; k < kMaxPlayers; ++k) {
			if (down_.players[k].executing == target.player_slot) return REFUSE_BUSY;
		}
	}
	return -1;
}

// This tick's revive actions in push order (1): the first refusal that holds, in this order: over (not a player in
// the raid, or the raid is over), dead (KO'd), downed, not_down (the target is itself or not down), reach, busy
// (the actor revives or tears already, is in a move or a reaction, so not standing still, or the target has a
// reviver). revive_stop ends the actor's channel, if any. give_up (#1501) is refused over, dead or not_down (the actor
// stands); else the actor dies here.
void World::revive_actions(uint64_t t) {
	const PendingRaidAction *acts[kRaidActionRing];
	int n = 0;
	for (const PendingRaidAction &p : raid_actions_) {
		if (p.tick == t && (p.action.op == RAID_REVIVE || p.action.op == RAID_REVIVE_STOP || p.action.op == RAID_GIVE_UP ||
								   p.action.op == RAID_EXECUTE)) {
			acts[n++] = &p;
		}
	}
	std::sort(acts, acts + n, [](const PendingRaidAction *x, const PendingRaidAction *y) { return x->seq < y->seq; });
	const DownDef &dd = raid_data_.rules.down;
	for (int k = 0; k < n; ++k) {
		const int i = acts[k]->actor;
		const ActorState &s = state_.actors[i];
		const int slot = s.player_slot;
		const bool player = s.active && slot >= 0 && slot < kMaxPlayers;
		if (acts[k]->action.op == RAID_REVIVE_STOP) { // F released: it ends the actor's revive or execute
			if (player && down_.players[slot].reviving >= 0) {
				end_revive(slot, i, REVIVE_RELEASED, t);
			} else if (player && down_.players[slot].executing >= 0) {
				end_execute(slot, i, REVIVE_RELEASED, t);
			}
			continue;
		}
		if (acts[k]->action.op == RAID_EXECUTE) {
			execute_action(i, acts[k]->action.index, t);
			continue;
		}
		if (acts[k]->action.op == RAID_GIVE_UP) {
			const int why = !player || raid_.raid_over || raid_.players[slot].outcome != RAID_RUNNING ? REFUSE_OVER
					: s.ko                                                                            ? REFUSE_DEAD
					: !is_down(i)                                                                     ? REFUSE_NOT_DOWN
																									  : -1;
			if (why >= 0) {
				emit(make_event(t, EV_ITEM_REFUSED, i, -1, -1, RAID_GIVE_UP, -1, -1, why));
				continue;
			}
			const int killer = down_killer(i, -1); // #981: the downer, as for a bleed-out
			end_down(i, DOWN_OUT_GAVE_UP, killer, t);
			raid_ko(i, t, killer);
			continue;
		}
		const int ti = acts[k]->action.index;
		const int refusal = down_action_refusal(i, ti, RAID_REVIVE);
		if (refusal >= 0) {
			emit(make_event(t, EV_ITEM_REFUSED, i, -1, -1, RAID_REVIVE, -1, -1, refusal));
			continue;
		}
		const int tslot = state_.actors[ti].player_slot;
		const int item = dd.stranger_revive_item;
		const bool stone = item >= 0 && carries_revive_item(raid_.players[slot], item);
		const int duration = stone && state_.actors[ti].team == s.team
				? raid_data_.items.items[item].revive_ticks_squadmate : dd.revive_ticks;
		down_.stone_ticks[slot] = stone ? duration : 0;
		down_.players[slot].reviving = tslot;
		down_.players[slot].channel_ticks = 0;
		down_.players[tslot].reviver = slot;
		emit(make_event(t, EV_REVIVE, i, ti, -1, duration, stone ? 1 : 0));
	}
}

void World::step_down(uint64_t t) {
	if (!raid_data_.ready || !raid_data_.level.has_raid) {
		return; // a revive outside a raid level is recorded and ignored
	}
	const DownDef &dd = raid_data_.rules.down;
	revive_actions(t);

	// (2) The channels, by the reviver's slot. A hit is any EV_HIT on the reviver this tick: the tail of events_.
	for (int slot = 0; slot < kMaxPlayers; ++slot) {
		DownPlayer &r = down_.players[slot];
		if (r.reviving < 0) {
			continue;
		}
		int i = -1;
		int ti = -1;
		for (int j = 0; j < state_.actor_count; ++j) {
			const ActorState &o = state_.actors[j];
			i = (o.active && o.player_slot == slot) ? j : i;
			ti = (o.active && o.player_slot == r.reviving) ? j : ti;
		}
		if (i < 0) {
			end_revive(slot, -1, REVIVE_GONE, t); // the reviver left without a KO (it extracted): nothing to tell
			continue;
		}
		const ActorState &s = state_.actors[i];
		bool hit = false;
		for (auto e = events_.rbegin(); e != events_.rend() && e->tick == t && !hit; ++e) {
			hit = e->type == EV_HIT && e->other == i;
		}
		const PendingInput &in = pending_[i][t % kInputRing];
		int end = -1;
		if (s.ko || is_down(i)) {
			end = REVIVE_DOWN;
		} else if (ti < 0 || !is_down(ti) || down_.players[r.reviving].reviver != slot) {
			end = REVIVE_GONE;
		} else if (hit) {
			end = REVIVE_HIT;
		} else if (s.in_move_x != 0 || s.in_move_z != 0) {
			end = REVIVE_MOVED;
		} else if (in.tick == t && (in.commands & raid_data_.rules.channel_interrupts) != 0) {
			end = REVIVE_COMMAND;
		} else if (!within(s, state_.actors[ti], dd.revive_reach_m)) {
			end = REVIVE_REACH;
		}
		if (end < 0 && ++r.channel_ticks < revive_duration_ticks(slot)) {
			continue;
		}
		end_revive(slot, i, end < 0 ? REVIVE_DONE : end, t);
	}

	step_execute(t); // (2b) the execute channels (SPEC-0001 AC-7, execute.cpp), by the executor's slot

	// (3) The bleed: paused while revived, and not on the tick it went down (a fresh pool lasts bleed_ticks ticks). A
	// crawling player bleeds down.crawl_bleed_permille of hp a tick (SPEC-0001 AC-8: Arc Raiders' "don't scoot").
	for (int i = 0; i < state_.actor_count; ++i) {
		if (!is_down(i)) {
			continue;
		}
		DownPlayer &d = down_.players[state_.actors[i].player_slot];
		if (d.reviver >= 0 || static_cast<uint64_t>(d.down_tick) == t) {
			continue;
		}
		const int32_t bleed = down_crawls(i) ? scale_permille(dd.hp, dd.crawl_bleed_permille) : dd.hp;
		d.pool = std::max(0, d.pool - bleed);
		if (d.pool == 0) {
			const int killer = down_killer(i, -1); // #981: the downer, as for a finish
			end_down(i, DOWN_OUT_BLED_OUT, killer, t);
			raid_ko(i, t, killer);
		}
	}
}

} // namespace combat
