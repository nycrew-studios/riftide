// The tick: inputs, buffers, moves, charge, walking, root motion.
// Reactions live in reactions.cpp, hit detection in hits.cpp, the level
// (collision with rock, water and the ring; rooms) in level.cpp.
#include "combat/world.h"

#include "combat/balance.h"
#include "combat/basic_attack.h"
#include "combat/data.h"
#include "combat/perks.h"
#include "internal.h"

#include <algorithm>
#include <cmath>
#include <string>
#include <utility>

#include <nlohmann/json.hpp>

namespace combat {

using namespace detail;

namespace {

// A new move (or an upgrade into one) hits every target afresh and starts uncharged; a held skill key holds a hold_on_skill charge.
void reset_move_hits_and_charge(ActorState &s, const MoveDef &md) {
	for (ActorMask &h : s.hit_mask) {
		h.clear();
	}
	s.evade_mask.clear();
	s.charging = 0;
	s.charge_frames = 0;
	s.charge_level = 0;
	const int hold_bits = md.charge.hold_on_skill ? HELD_SKILL : HELD_GUARD;
	s.charge_released = (md.charge.enabled && (s.held & hold_bits)) ? 0 : 1;
}

void trigger_phase1_on_move_start(ActorState &s, const ActorKindDef &kd, const MoveDef &md, int move, const InnateDef &innate) {
	const bool is_mobility = md.kind == MoveKind::Dodge || md.name == "arcane_step" ||
			md.name == "backstep" || md.name == "quick_step";
	const bool is_ability = is_mobility || md.mana_cost > 0 || md.cooldown_frames >= 60 ||
			detail::binds_move(kd, CMD_SKILL_Q, move) || detail::binds_move(kd, CMD_SKILL_E, move) ||
			detail::binds_move(kd, CMD_SKILL_R, move);
	if (is_mobility) {
		if (s.perk_post_dodge_permille > 0) {
			s.post_dodge_speed_ticks = phase1::kMaxPostDodgeSpeedTicks;
		}
		if (has_mythic(s, phase1::MYTHIC_PHANTOM_STEP)) {
			s.phantom_step_ticks = kPhantomStepDurationTicks;
		}
	}
	if (is_ability) {
		if (has_mythic(s, phase1::MYTHIC_SPELLBLADE) && s.mythic_cd_ticks == 0) {
			s.spellblade_ticks = kSpellbladeWindowTicks;
		}
		if (kd.equipment_class == "wizard" && (md.mana_cost > 0 || md.scales_with == POWER_ARCANE) &&
				!detail::binds_move(kd, CMD_LIGHT, move)) {
			s.innate_stacks = std::min(innate.max_stacks, s.innate_stacks + 1);
			s.innate_window_ticks = innate.window_ticks;
		}
	}
}

// A fresh actor of kind k at its spawn point, as spawn() and a respawn (#208)
// make it. Player kinds start at the level's player_start when it has one (#187).
ActorState spawn_state(const ActorKindDef &kd, int k, const ArenaDef &arena) {
	const bool start = kd.player && arena.has_player_start;
	ActorState s;
	s.active = 1;
	s.kind = k;
	s.hp = kd.max_hp;
	s.pos = start ? Vec3{arena.start_x, 0, arena.start_z} : Vec3{kd.spawn_x, 0, kd.spawn_z};
	spawn_yaw(s, start ? arena.start_yaw_deg : kd.spawn_yaw_deg);
	s.stamina = kd.stamina_max;
	s.mana = kd.mana_max;
	s.max_hp = kd.max_hp;
	s.team = kd.player ? 1 : 0; // the default sides (#586): the players one squad, everything else the Dungeon
	return s;
}

// An actor's rng seed (#208): the world's seed and its slot, and from a reused slot's second occupant on (#589) its
// generation too, so a slot's next actor draws a new stream; generation 0 is today's seed.
uint32_t actor_seed(uint32_t world_seed, int slot, int32_t generation) {
	return rng_seed(world_seed ^ (0x85EBCA6Bu * static_cast<uint32_t>(generation)), slot);
}

// The frame a move's blade first cuts (#478): the earliest first frame of its
// hitboxes, or the first active frame when it has none.
int first_hit_frame(const MoveDef &md) {
	if (md.hitboxes.empty()) {
		return md.first_active();
	}
	int f = md.hitboxes[0].frames.first;
	for (const HitboxDef &h : md.hitboxes) {
		f = std::min(f, h.frames.first);
	}
	return f;
}

// A raid number in effect (poses/, the preset, the overrides) through the tunables, `def` when the raid data has none
// (items.json not loaded, or without that key).
int raid_int(const RaidData &d, const char *key, int def) {
	for (const RaidTunable &t : d.tunables) {
		if (t.key == key) {
			return static_cast<int>(t.value);
		}
	}
	return def;
}

} // namespace

World::World() = default;

// ---------------------------------------------------------------------------
// Data

namespace {

// json with balance.json's numbers in it, as poses/<rel> (#2078); `json` itself when there is no balance text. A move
// file's place is moves/<its "move">.json; a text that does not parse is left for its loader to refuse.
bool with_balance(const std::string &balance, std::string rel, std::string_view json, std::string &out,
		std::string &err) {
	out = std::string(json);
	if (balance.empty()) {
		return true;
	}
	if (rel.empty()) {
		const auto doc = nlohmann::json::parse(out, nullptr, false);
		if (doc.is_discarded() || !doc.is_object() || !doc.contains("move") || !doc["move"].is_string()) {
			return true;
		}
		rel = "moves/" + doc["move"].get<std::string>() + ".json";
	}
	return apply_balance(balance, {PoseFile{rel, &out, true}}, false, err);
}

} // namespace

bool World::load_moves(std::string_view json, std::string &err) {
	std::string text;
	const bool ok = with_balance(balance_, "", json, text, err) && load_moves_json(data_, text, err);
	if (!ok) {
		last_error_ = err;
	}
	return ok;
}

bool World::load_reactions(std::string_view json, std::string &err) {
	std::string text;
	const bool ok = with_balance(balance_, "reactions.json", json, text, err) && load_reactions_json(data_, text, err);
	if (!ok) {
		last_error_ = err;
	}
	return ok;
}

bool World::load_actors(std::string_view json, std::string &err) {
	std::string text;
	const bool ok = with_balance(balance_, "actors.json", json, text, err) && load_actors_json(data_, text, err);
	if (!ok) {
		last_error_ = err;
	}
	return ok;
}

bool World::load_arena(std::string_view json, std::string &err) {
	// The level's raid block (#601) goes to the raid's data; a level without one loads as it is.
	RaidData raid = raid_data_;
	std::string arena_text;
	if (!load_level_raid_json(raid.level, json, arena_text, err) || !build_raid_data(raid, err)) {
		last_error_ = err;
		return false;
	}
	const bool ok = load_objectives_level(json, err, [&] { return load_arena_json(data_, arena_text.empty() ? json : std::string_view(arena_text), err); });
	if (!ok) {
		last_error_ = err;
		return false;
	}
	raid_data_ = std::move(raid);
	state_.keeper_defeated = 0;
	traversal_def_ = TraversalDef{}; // a new level cannot inherit checkpoint state
	traversal_ = TraversalState{};
	storeys_ = StoreyState{};
	for (HazardState &hz : state_.hazards) {
		hz = HazardState{}; // v1: a new level starts without the old one's hazards
	}
	return true;
}

bool World::load_rules(std::string_view json, std::string &err) {
	std::string text;
	const bool ok = with_balance(balance_, "dungeon/rules.json", json, text, err) && load_rules_json(data_, text, err);
	if (!ok) {
		last_error_ = err;
	}
	return ok;
}

bool World::load_sides(std::string_view json, std::string &err) {
	const bool ok = load_sides_json(data_, json, err);
	if (!ok) {
		last_error_ = err;
	}
	return ok;
}

bool World::ensure_linked(std::string &err) {
	if (data_.linked) {
		return true;
	}
	if (!data_.link(err)) {
		last_error_ = err;
		return false;
	}
	return true;
}

static_assert(sizeof(ActorState::belt) == sizeof(int32_t) * kBeltSlots, "kBeltSlots matches ActorState::belt");

int World::spawn(std::string_view kind, int team, const Loadout &loadout, const std::optional<SpawnSpot> &at) {
	std::string err;
	if (!ensure_linked(err)) {
		return -1;
	}
	const int k = data_.find_kind(kind);
	if (k < 0) {
		last_error_ = "spawn: unknown kind \"" + std::string(kind) + "\"";
		return -1;
	}
	if (team < -1 || team > kMaxSquad) {
		last_error_ = "spawn: team " + std::to_string(team) + " is not in [0, " + std::to_string(kMaxSquad) + "]";
		return -1;
	}
	bool belt_ok = true;
	for (int32_t n : loadout.belt) {
		belt_ok = belt_ok && n >= 0;
	}
	if (loadout.max_hp < 0 || !belt_ok) {
		last_error_ = "spawn: a loadout's max_hp and belt counts must be >= 0";
		return -1;
	}
	if (loadout.body < 0 || loadout.body >= BODY_COUNT) {
		last_error_ = "spawn: a loadout's body must be a DelverBody (#874)";
		return -1;
	}
	// The permille range (#651): poses/items.json's loadout_permille, the value in effect (an override's too).
	const int lo = raid_int(raid_data_, "items.loadout_permille.min", kLoadoutPermilleMin);
	const int hi = raid_int(raid_data_, "items.loadout_permille.max", kLoadoutPermilleMax);
	for (const auto &[name, v] : {std::pair<const char *, int32_t>{"damage_permille", loadout.damage_permille},
				 std::pair<const char *, int32_t>{"armour_permille", loadout.armour_permille}}) {
		if (v < lo || v > hi) {
			last_error_ = std::string("spawn: a loadout's ") + name + " " + std::to_string(v) + " is not in [" +
					std::to_string(lo) + ", " + std::to_string(hi) + "] (poses/items.json loadout_permille)";
			return -1;
		}
	}
	if (!allow_objective_spawn(data_.kinds[k].player) || !check_loadout_items(loadout, data_.kinds[k].equipment_class) ||
			!check_loadout_skills(k, loadout, last_error_)) { // skills_v2 step 7 (H7): the bar and the learned set
		return -1;
	}
	if (at && (!std::isfinite(at->x) || !std::isfinite(at->z) || !std::isfinite(at->yaw_deg) || terrain_path_touches(Vec3{at->x, 0, at->z}, Vec3{at->x, 0, at->z}, 0))) {
		last_error_ = "spawn: the spot is not finite or is inside rock (#674)";
		return -1;
	}
	const int id = free_slot();
	if (id < 0) {
		last_error_ = "spawn: kMaxActors reached";
		return -1;
	}
	int slot = -1;
	if (data_.kinds[k].player) {
		slot = free_player_slot();
		if (slot < 0) {
			last_error_ = "spawn: kMaxPlayers reached";
			return -1;
		}
	}
	ActorState s = spawn_state(data_.kinds[k], k, data_.arena);
	if (at) { // #674: a raid's spawn spot
		s.pos = Vec3{at->x, 0, at->z};
		spawn_yaw(s, at->yaw_deg);
	}
	s.player_slot = slot;
	if (team >= 0) {
		s.team = team; // #586; else the kind's default (spawn_state)
	}
	// The loadout (#591): its gear's numbers, its locks and its belt.
	s.damage_permille = loadout.damage_permille;
	s.armour_permille = loadout.armour_permille;
	if (loadout.max_hp > 0) {
		s.max_hp = loadout.max_hp;
		s.hp = loadout.max_hp;
	}
	// Skill-tree progression locks retired in Epic 12: Level-1 Fixed MOBA Kits 100% unlocked.
	set_skill_locked(s, 0);
	for (int b = 0; b < kBeltSlots; ++b) {
		s.belt[b] = loadout.belt[b];
	}
	const int placed = place_actor(id, s, state_.tick);
	if (placed >= 0) {
		place_loadout_skills(placed, loadout); // skills_v2 step 7 (H8)
	}
	if (placed >= 0 && slot >= 0) {
		raid_.player_body[slot] = static_cast<uint8_t>(loadout.body); // #874
		give_loadout_items(slot, loadout); // #602: RaidState only
	}
	return placed;
}

int World::spawn_level() {
	std::string err;
	if (!ensure_linked(err)) {
		return -1;
	}
	const std::vector<LevelSpawnDef> &spawns = data_.arena.spawns;
	if (spawns.empty()) {
		return 0;
	}
	if (!data_.rules.loaded) {
		last_error_ = "spawn_level: no rules loaded (poses/dungeon/rules.json)";
		return -1;
	}
	if (static_cast<int>(spawns.size()) > free_slots()) {
		last_error_ = "spawn_level: " + std::to_string(spawns.size()) + " spawns would pass kMaxActors";
		return -1;
	}
	std::vector<LevelPlacement> plan; // the spawns, a grouped pack's on its ring, then its extras (pack_group.h)
	if (!level_plan(free_slots(), plan)) {
		return -1;
	}
	aggro_mark_packs(plan);
	for (const LevelPlacement &p : plan) {
		const LevelSpawnDef &sp = spawns[p.spawn];
		const ActorKindDef &kd = data_.kinds[p.kind];
		ActorState s = spawn_state(kd, p.kind, data_.arena);
		s.pos = Vec3{p.x, 0, p.z};
		spawn_yaw(s, sp.yaw_deg);
		const Real hp = std::min(Real(kd.max_hp) * sp.hp_mult + Real(0.5), Real(1e9));
		s.max_hp = std::max(1, static_cast<int32_t>(std::floor(hp)));
		s.hp = s.max_hp;
		s.level_flags = (sp.hidden ? LEVEL_HIDDEN : 0) | (sp.no_leash ? LEVEL_NO_LEASH : 0) | (p.grouped ? LEVEL_GROUPED : 0) | (p.pack ? LEVEL_PACK : 0);
		s.wake = WAKE_ASLEEP;
		s.home_room = sp.room;
		s.level_group = sp.group;
		s.level_spawn = static_cast<int32_t>(p.spawn);
		s.home_x = p.x;
		s.home_z = p.z;
		if (sp.structure_pillar >= 0) {
			const PillarDef &pillar = data_.arena.pillars[sp.structure_pillar];
			s.team = pillar.team;
			s.hp = s.max_hp = pillar.max_hp;
			s.wake = WAKE_NONE;
		}
		place_actor(free_slot(), s, state_.tick);
	}
	return static_cast<int>(plan.size());
}

// ---------------------------------------------------------------------------
// Spawn and despawn during a raid (#589)

// The lowest free slot: one despawn() freed below actor_count, else the next above it; -1 when every slot is live.
int World::free_slot() const {
	for (int i = 0; i < state_.actor_count; ++i) {
		if (!state_.actors[i].active) {
			return i;
		}
	}
	return state_.actor_count < kMaxActors ? state_.actor_count : -1;
}

int World::free_slots() const {
	int n = kMaxActors - state_.actor_count;
	for (int i = 0; i < state_.actor_count; ++i) {
		n += state_.actors[i].active ? 0 : 1;
	}
	return n;
}

// Puts a fresh actor into a free slot: a reused slot bumps the generation it kept, a new one raises actor_count.
// Its rng is seeded from the slot and generation, its inputs are cleared and it is out of combat. Event spawn.
// A generation >= 0 is the authority's (WorldSpawn::generation): taken as it is.
int World::place_actor(int slot, const ActorState &fresh, uint64_t t, int generation) {
	ActorState s = fresh;
	s.generation = 0;
	if (slot < state_.actor_count) {
		const int32_t g = state_.actors[slot].generation;
		s.generation = g < INT32_MAX ? g + 1 : 0;
	} else {
		state_.actor_count = slot + 1;
	}
	if (generation >= 0) {
		s.generation = generation;
	}
	s.rng = actor_seed(seed_, slot, s.generation);
	state_.actors[slot] = s;
	state_.last_combat_tick[slot] = 0;
	for (PendingInput &p : pending_[slot]) {
		p = PendingInput{};
	}
	emit(make_event(t, EV_SPAWN, slot, -1, -1, s.generation, s.team));
	return slot;
}

bool World::despawn(int actor) {
	return despawn_actor(actor, state_.tick);
}

bool World::despawn_actor(int actor, uint64_t t) {
	if (!valid_actor(actor)) {
		return false;
	}
	const ActorState &s = state_.actors[actor];
	const int32_t outcome = in_raid(s) ? raid_.players[s.player_slot].outcome : RAID_EXTRACTED;
	if (outcome == RAID_RUNNING || (outcome != RAID_EXTRACTED && s.ko)) {
		// A raid player quitting (#605) dies where it stands; it, or one already dead, leaves its body at once,
		// holding what it carried.
		if (outcome == RAID_RUNNING) {
			if (!s.ko) {
				raid_ko(actor, t);
			}
			raid_death(actor, RAID_DIED, t);
		}
		become_body(actor, t);
		return true;
	}
	despawn_at(actor, t);
	return true;
}

// The slot goes inactive, keeping only its generation; whatever pointed at it lets go now, so an actor spawned
// into it later starts with no target, leash, hit or evade against it.
void World::despawn_at(int i, uint64_t t) {
	update_target_marks(i, EV_DESPAWN, t);
	const int32_t generation = state_.actors[i].generation;
	const int32_t pslot = state_.actors[i].player_slot;
	clear_hazards_of(i);
	const uint32_t bit_off = ~(uint32_t(1) << (i & 31));
	for (int j = 0; j < state_.actor_count; ++j) {
		ActorState &o = state_.actors[j];
		if (j == i || !o.active) {
			continue;
		}
		if (o.brain_target == i) {
			o.brain_target = -1;
			clear_path(o);
		}
		if (o.leash_target == i) {
			o.leash_target = -1; // counts as gone, as a KO'd one does: the pack gives up after leash.lost_sight_frames
		}
		for (ActorMask &m : o.hit_mask) {
			m.words[i >> 5] &= bit_off;
		}
		o.evade_mask.words[i >> 5] &= bit_off;
		if (pslot >= 0 && pslot < kMaxPlayers) {
			o.damage_from[pslot] = 0; // the next player in this player slot earns none of it
		}
	}
	ActorState freed;
	freed.active = 0;
	freed.generation = generation;
	state_.actors[i] = freed;
	state_.last_combat_tick[i] = 0;
	clear_loadout_skills(i); // skills_v2 step 7 (H9): the bar and the learned set
	for (PendingInput &p : pending_[i]) {
		p = PendingInput{};
	}
	emit(make_event(t, EV_DESPAWN, i, -1, -1, generation));
}

// A level monster at any tick: as spawn_level() makes one from a LevelSpawnDef, with the command's team and
// damage, and awake at once at the nearest actor it may target unless hidden (with none, it sleeps until the
// room wakes it). A refusal changes nothing in the state.
void World::world_spawn(const WorldSpawn &ws, int index, uint64_t t) {
	int refusal = -1;
	const int k = data_.linked ? data_.find_kind(ws.kind) : -1;
	const bool placed = ws.slot >= 0; // the server's slot (culling hardening): whatever this world held there gives way
	const int id = placed ? (ws.slot < kMaxActors ? ws.slot : -1) : free_slot();
	if (k < 0 || data_.kinds[k].player) {
		refusal = SPAWN_UNKNOWN_KIND;
	} else if (ws.team < 0 || ws.team > kMaxSquad) {
		refusal = SPAWN_BAD_TEAM;
	} else if (ws.room >= static_cast<int>(data_.arena.rooms.size())) {
		refusal = SPAWN_BAD_ROOM;
	} else if (id < 0) {
		refusal = SPAWN_NO_SLOT;
	} else if (terrain_path_touches(Vec3{ws.x, 0, ws.z}, Vec3{ws.x, 0, ws.z}, 0)) {
		refusal = SPAWN_IN_ROCK;
	}
	if (refusal >= 0) {
		Event e = make_event(t, EV_SPAWN_REFUSED, -1, -1, -1, index, 0, -1, refusal);
		e.x = static_cast<float>(ws.x);
		e.z = static_cast<float>(ws.z);
		emit(e);
		return;
	}
	if (placed && id < state_.actor_count && state_.actors[id].active) {
		despawn_at(id, t); // an actor the server freed while this view could not see it go
	}
	const ActorKindDef &kd = data_.kinds[k];
	ActorState s = spawn_state(kd, k, data_.arena);
	s.pos = Vec3{ws.x, 0, ws.z};
	spawn_yaw(s, ws.yaw_deg);
	const Real hp = std::min(Real(kd.max_hp) * ws.hp_mult + Real(0.5), Real(1e9));
	s.max_hp = std::max(1, static_cast<int32_t>(std::floor(hp)));
	s.hp = s.max_hp;
	s.damage_permille = static_cast<int32_t>(std::floor(ws.damage_mult * Real(1000) + Real(0.5)));
	s.team = ws.team;
	s.level_flags = ws.flags;
	s.wake = WAKE_ASLEEP;
	s.home_room = ws.room >= 0 ? ws.room : room_at(ws.x, ws.z);
	s.level_group = ws.group;
	s.level_spawn = -1;
	s.home_x = ws.x;
	s.home_z = ws.z;
	place_actor(id, s, t, placed ? ws.generation : -1);
	spawn_placements_.push_back(SpawnPlacement{index, id, state_.actors[id].generation});
	if (!(ws.flags & LEVEL_HIDDEN)) {
		const int target = nearest_target(id);
		if (target >= 0) {
			ActorState &m = state_.actors[id];
			m.wake = WAKE_AWAKE;
			m.leash_target = target;
			m.leash_frames = 0;
		}
	}
}

// The KO has stopped moving and hit-stop has ended.
bool World::settled(const ActorState &s) const {
	return s.freeze == 0 && !s.moved && s.pos.y <= 0 && (s.react_phase == RP_DOWN || s.react_phase == RP_NONE);
}

// A KO becomes a body (#589). Reuse the oldest monster body if full; if all bodies are players', leave the KO in place.
void World::become_body(int i, uint64_t t) {
	const ActorState &s = state_.actors[i];
	int b = -1;
	if (state_.body_count < kMaxBodies) {
		b = state_.body_count++;
	} else {
		for (int k = 0; k < kMaxBodies; ++k) {
			const BodyState &o = state_.bodies[k];
			if (o.player_slot < 0 && (b < 0 || o.tick < state_.bodies[b].tick)) {
				b = k;
			}
		}
		if (b < 0) {
			return;
		}
	}
	BodyState &body = state_.bodies[b];
	body.active = 1;
	body.kind = s.kind;
	body.team = s.team;
	body.player_slot = s.player_slot;
	body.x = s.pos.x;
	body.y = s.pos.y;
	body.z = s.pos.z;
	body.face_x = s.face_x;
	body.face_z = s.face_z;
	body.tick = static_cast<int32_t>(std::min<uint64_t>(t, INT32_MAX));
	if (ward_boss(i)) {
		drops_.bodies[b] = DropBody{body.tick, {}}; // already rolled, empty: its loot is in the reliquary
	}
	Event e = make_event(t, EV_BODY, i, -1, -1, b);
	e.x = static_cast<float>(s.pos.x);
	e.z = static_cast<float>(s.pos.z);
	emit(e);
	despawn_at(i, t);
}

// Actor slots may be reused, but a completed raid participant's record belongs to that participant until the
// world ends (#655): its result, brought-in item ownership and body all refer to this player slot.
int World::free_player_slot() const {
	bool taken[kMaxPlayers] = {};
	if (raid_data_.level.has_raid) {
		for (int p = 0; p < kMaxPlayers; ++p) {
			taken[p] = raid_.players[p].outcome != RAID_RUNNING;
		}
	}
	for (int i = 0; i < state_.actor_count; ++i) {
		const ActorState &s = state_.actors[i];
		if (s.active && s.player_slot >= 0 && s.player_slot < kMaxPlayers) {
			taken[s.player_slot] = true;
		}
	}
	for (int p = 0; p < kMaxPlayers; ++p) {
		if (!taken[p]) {
			return p;
		}
	}
	return -1;
}

void World::set_seed(uint32_t seed) {
	seed_ = seed;
	for (int i = 0; i < state_.actor_count; ++i) {
		if (state_.actors[i].active) {
			state_.actors[i].rng = actor_seed(seed_, i, state_.actors[i].generation);
		}
	}
}

// ---------------------------------------------------------------------------
// Inputs

const RelationDef &World::relation(int a, int b) const {
	return data_.sides.rows[SidesDef::relation_of(state_.actors[a].team, state_.actors[b].team)];
}

bool World::valid_actor(int actor) const {
	return actor >= 0 && actor < state_.actor_count && state_.actors[actor].active;
}

World::PendingInput *World::pending_for(int actor, uint64_t tick) {
	if (!valid_actor(actor) || tick <= state_.tick || tick - state_.tick >= static_cast<uint64_t>(kInputRing)) {
		return nullptr;
	}
	PendingInput &p = pending_[actor][tick % kInputRing];
	if (p.tick != tick) {
		p = PendingInput{};
		p.tick = tick;
	}
	return &p;
}

bool World::set_move_input(int actor, uint64_t tick, Real move_x, Real move_z, Real camera_yaw, Real camera_pitch,
		Real aim_yaw, bool has_aim_yaw) {
	PendingInput *p = pending_for(actor, tick);
	if (p == nullptr) {
		return false;
	}
	p->has_move = true;
	p->move_x = move_x;
	p->move_z = move_z;
	p->yaw = camera_yaw;
	p->pitch = std::min(kMaxPitch, std::max(-kMaxPitch, camera_pitch)); // #593
	p->has_aim_yaw = has_aim_yaw; // #1067
	p->aim_yaw = has_aim_yaw ? aim_yaw : Real(0);
	return true;
}

bool World::push_command(int actor, uint64_t tick, int command) {
	if (command < 0 || command >= CMD_COUNT) {
		return false;
	}
	PendingInput *p = pending_for(actor, tick);
	if (p == nullptr) {
		return false;
	}
	p->commands |= bit(command);
	return true;
}

bool World::push_forced_reaction(int actor, uint64_t tick, int reaction) {
	if (reaction < 0 || reaction >= static_cast<int>(data_.reactions.reactions.size())) {
		return false;
	}
	PendingInput *p = pending_for(actor, tick);
	if (p == nullptr) {
		return false;
	}
	p->forced_reaction = reaction;
	return true;
}

bool World::set_locks(int actor, uint64_t tick, MoveMask locked) {
	PendingInput *p = pending_for(actor, tick);
	if (p == nullptr) {
		return false;
	}
	p->has_locks = true;
	p->locks = locked;
	return true;
}

bool World::set_belt(int actor, uint64_t tick, int slot, int count) {
	if (slot < 0 || slot >= kBeltSlots || count < 0) {
		return false;
	}
	PendingInput *p = pending_for(actor, tick);
	if (p == nullptr) {
		return false;
	}
	p->belt_set |= bit(slot);
	p->belt[slot] = count;
	return true;
}

// The loadout's inputs (#591): not control, so a KO'd actor takes them too, and they apply after a descent's end.
void World::apply_loadout_inputs(uint64_t t) {
	for (PendingSkillBar &ps : pending_skill_bars_) {
		if (ps.tick == t && valid_actor(ps.actor)) {
			Loadout sb;
			sb.has_skill_bar = true;
			std::copy(std::begin(ps.moves), std::end(ps.moves), std::begin(sb.skill_bar));
			place_skill_bar(ps.actor, sb);
		}
		if (ps.tick <= t) {
			ps = PendingSkillBar{};
		}
	}
	for (int i = 0; i < state_.actor_count; ++i) {
		ActorState &s = state_.actors[i];
		const PendingInput &p = pending_[i][t % kInputRing];
		if (!s.active || p.tick != t) {
			continue;
		}
		if (p.has_locks) {
			// Legacy skill-tree progression locks retired in Epic 12.
		}
		for (int b = 0; b < kBeltSlots; ++b) {
			if (p.belt_set & bit(b)) {
				s.belt[b] = p.belt[b];
			}
		}
	}
}

void World::buffer_push(int i, int cmd, int frames, uint64_t t) {
	ActorState &s = state_.actors[i];
	const BufferedCommand press{cmd, frames, pending_[i][t % kInputRing].cursor};
	const ActorKindDef &kd = data_.kinds[s.kind];
	int n = 0;
	while (n < kBufferSlots && s.buffer[n].cmd >= 0) {
		++n;
	}
	if (kd.queue_abilities && kd.queue_sequence) {
		// Sequence queue (#699): renew duplicate tail instead of queueing mashing twice.
		if (n > 0 && s.buffer[n - 1].cmd == cmd) {
			s.buffer[n - 1] = press;
			return;
		}
		// Chord upgrade while waiting (#100): Shift arriving within chord_frames replaces its plain press.
		if (n > 0 && frames - s.buffer[n - 1].frames_left <= kd.chord_frames) {
			MoveMask last = 0;
			for (int m : effective_binding(i, s.buffer[n - 1].cmd).moves) {
				last |= move_bit(m);
			}
			if (effective_binding(i, cmd).upgrades_mask & last) {
				emit_dropped(i, s.buffer[n - 1].cmd, DROP_SUPERSEDED, cmd, t);
				s.buffer[n - 1] = press;
				return;
			}
		}
		if (n == kBufferSlots) {
			emit_dropped(i, cmd, DROP_FULL, -1, t);
			return;
		}
	}
	if (n == kBufferSlots) {
		// Full: drop the oldest.
		for (int j = 1; j < kBufferSlots; ++j) {
			s.buffer[j - 1] = s.buffer[j];
		}
		n = kBufferSlots - 1;
	}
	s.buffer[n] = press;
}

void World::apply_inputs(uint64_t t) {
	for (int i = 0; i < state_.actor_count; ++i) {
		ActorState &s = state_.actors[i];
		if (!s.active) {
			continue;
		}
		PendingInput &p = pending_[i][t % kInputRing];
		if (p.tick != t || s.ko || state_.descent != DESCENT_RUNNING) {
			// A KO'd actor ignores every input until it respawns (#208); everyone does after the descent's end (#198).
			continue;
		}
		if (p.has_order && !is_down(i)) apply_order(i, p, t);
		if (p.has_move) {
			s.in_move_x = p.move_x;
			s.in_move_z = p.move_z;
			s.in_yaw = p.yaw;
			s.in_pitch = p.pitch; // #593: the aim's pitch
			s.in_aim_yaw = p.has_aim_yaw ? p.aim_yaw : p.yaw; // #1067: the aim's yaw, else the camera's
		}
		if (is_down(i)) {
			drop_down_commands(i, p.commands, t); // #836: down, it only crawls
			continue;
		}
		if (p.forced_reaction >= 0 && p.forced_reaction < static_cast<int>(data_.reactions.reactions.size())) {
			begin_reaction(i, p.forced_reaction, -s.face_x, -s.face_z);
			emit(make_event(t, EV_FORCED_REACTION, i, -1, -1, 0, 0, p.forced_reaction));
		}
		const ActorKindDef &kd = data_.kinds[s.kind];
		for (int c = 0; c < CMD_COUNT; ++c) {
			if (!(p.commands & bit(c))) {
				continue;
			}
			if (c == CMD_GUARD_RELEASE) {
				s.held &= ~HELD_GUARD; // not buffered: right mouse is up, releases a held heavy charge (or lowers guard)
				if (s.move >= 0 && data_.moves[s.move].charge.enabled && !data_.moves[s.move].charge.hold_on_skill && !s.charge_released) {
					release_charge(i, t, false);
				}
				continue;
			}
			if (c == CMD_LIGHT_HOLD || c == CMD_LIGHT_RELEASE) {
				// Not buffered (#157): left mouse is down or up. The press itself
				// arrives as LIGHT (or BACKSTEP_SLASH) on the same tick. Both on
				// one tick (enum order: hold first) leave it up: a click.
				if (c == CMD_LIGHT_HOLD) {
					s.held |= HELD_LIGHT;
				} else {
					s.held &= ~HELD_LIGHT;
				}
				continue;
			}
			if (c == CMD_WALK_TOGGLE) {
				// Not buffered (#174): flips the mode; the walking that follows
				// eases to the new top speed under the usual rules.
				s.held ^= HELD_WALK;
				continue;
			}
			if (c == CMD_SPRINT_HOLD || c == CMD_SPRINT_RELEASE) {
				// Not buffered (#175): Shift + W down or up. A hold is a fresh
				// press (it clears a spent one); the sprint itself starts in
				// walk(). Both on one tick (enum order: hold first) leave it up.
				if (c == CMD_SPRINT_HOLD) {
					s.held |= HELD_SPRINT;
					s.held &= ~HELD_SPRINT_SPENT;
				} else {
					end_sprint(s, kd, false);
					s.held &= ~(HELD_SPRINT | HELD_SPRINT_SPENT);
				}
				continue;
			}
			if (c == CMD_LEAVE || c == CMD_JUMP_RELEASE) {
				continue; // not buffered: check_descent() reads LEAVE (#198), a pill JUMP_RELEASE (pill.cpp)
			}
			if (c == CMD_SKILL_RELEASE) {
				// Not buffered (#492): a skill key is up; releases a held skill's charge.
				s.held &= ~HELD_SKILL;
				if (s.move >= 0 && data_.moves[s.move].charge.enabled && data_.moves[s.move].charge.hold_on_skill && !s.charge_released) {
					release_charge(i, t, false);
				}
				continue;
			}
			if (c == CMD_GUARD) {
				s.held |= HELD_GUARD;
			}
			s.held |= skill_hold_bits(i, c);
			buffer_push(i, c, kd.buffer_frames, t);
		}
	}
}

// ---------------------------------------------------------------------------
// Step

bool World::step() {
	// An empty world (no actors, M1a) ticks without data: it has no state or
	// inputs to lose, and nothing below reads the data.
	std::string err;
	if (!ensure_linked(err) && state_.actor_count > 0) {
		return false;
	}
	const uint64_t t = state_.tick + 1;
	apply_world_commands(t); // #589: before the brains, so a monster spawned now decides this tick
	apply_loadout_inputs(t); // #591
	if (state_.descent == DESCENT_RUNNING) {
		run_brains(t); // after the descent's end (#198) nothing decides anything
		run_bots(t);   // #1014: bot players, after the monsters, in actor id order
	}
	apply_inputs(t);
	step_classes(t); // skills_v2 step 7 (H2): the archer, then the passives' effects of the last tick
	for (int i = 0; i < state_.actor_count; ++i) {
		update_actor(i, t);
	}
	separate_actors();
	resolve_hits(t);
	move_effects(t);
	projectile_effects(t); // #593
	check_descent(t);
	step_items(t); // #601: the raid's steps, on RaidState only
	step_seams(t);
	step_down(t); // #836
	step_raid(t);
	drop_raid_actions(t);
	step_storeys(t);
	finish_traversal(t);
	state_.tick = t;
	return true;
}

void World::update_actor(int i, uint64_t t) {
	ActorState &s = state_.actors[i];
	if (!s.active) {
		return;
	}
	s.frame_advanced = 0;
	s.walking = 0;
	s.moved = 0;
	if (s.basic_recovery > 0) --s.basic_recovery;
	if (s.basic_grace && --s.basic_grace == 0) s.basic_next = 0;
	const Vec3 from = s.pos; // the tick's move is swept from here (#224)
	const ActorKindDef &kd = data_.kinds[s.kind];
	// KO'd (#208): the clock to the respawn runs through hit-stop too, so the
	// actor is back on tick KO + respawn_frames. Level monsters stay down (#191),
	// and so does a player in a raid (#605): its KO is its death.
	const bool respawns = kd.respawn_frames > 0 && s.wake == WAKE_NONE && !in_raid(s);
	step_regen(i, t); // SPEC-0002: wall-clock, before a KO or a down returns; it ends the regen there
	if (s.ko) {
		if (s.ko_frames < INT32_MAX) {
			++s.ko_frames;
		}
		if (respawns && s.ko_frames >= kd.respawn_frames) {
			respawn(i, t);
			return;
		}
	}
	// The control limit (#587, ControlDef): wall-clock ticks, hit-stop included, read before this tick's
	// reaction advances. A KO'd body lies in its death reaction for good and is left out.
	const ControlDef &cl = data_.reactions.control;
	if (!s.ko && !is_down(i) && cl.limit_frames > 0) { // #836: lying down is not a reaction the limit counts
		if (s.control_immune > 0) {
			--s.control_immune;
		}
		if (s.react_phase != RP_NONE) {
			if (++s.control_meter >= cl.limit_frames) {
				s.control_meter = 0;
				s.control_immune = cl.immune_frames;
				emit(make_event(t, EV_CONTROL_LIMIT, i, -1, -1, cl.immune_frames));
			}
		} else {
			s.control_meter = std::max(0, s.control_meter - cl.drain_per_tick);
		}
	}
	// The sprint lock after a hit (P6, #2149): wall-clock ticks, hit-stop included.
	if (s.sprint_lock > 0) {
		--s.sprint_lock;
	}
	// The stagger limiter (#2147): wall-clock ticks, hit-stop included; the run clears once reset_frames pass without
	// a hit taken. A kind without a limiter never sets these.
	if (s.stagger_refuse > 0) {
		--s.stagger_refuse;
	}
	// Crowd control's diminishing returns (#2212): wall-clock ticks; the window closes and forgets its casts.
	if (s.cc_window > 0 && --s.cc_window == 0) {
		s.cc_casts = 0;
		s.cc_from[0] = 0;
		s.cc_from[1] = 0;
	}
	if (s.stagger_reset > 0 && --s.stagger_reset == 0) {
		s.stagger_run = 0;
	}
	// Hit-stop: time stops for this actor. Input still lands in the buffer
	// (apply_inputs), and the buffer does not age.
	if (s.freeze > 0) {
		--s.freeze;
		s.walk_mps = 0;
		return;
	}
	if (s.ko) {
		// The body follows its death reaction and lies down (RP_DOWN does not end
		// while KO'd): no cooldowns, no stamina, no buffer, no walking. One that
		// will not respawn and has lain still settle_frames after its KO becomes a
		// body and frees its slot (#589).
		if (s.react_phase != RP_NONE) {
			advance_reaction(i, t);
		}
		sweep_world(i, from);
		if (kd.settle_frames > 0 && !respawns && s.ko_frames >= kd.settle_frames && settled(s)) {
			become_body(i, t);
		}
		return;
	}
	for (int m = 0; m < kMaxMoves; ++m) {
		if (s.cooldown[m] > 0) {
			--s.cooldown[m];
		}
	}
	if (s.heal_cooldown > 0) {
		--s.heal_cooldown;
	}
	if ((s.held & HELD_SPRINTING) && kd.sprint_stamina_per_s > 0) {
		// No regeneration while a sprint drains (#175); end_sprint() restarts the delay. A free sprint (New
		// World's default sprint, Hiran 2026-11-16) regenerates as the run does.
	} else if (s.stamina_delay > 0) {
		--s.stamina_delay;
	} else if (s.stamina < stamina_max_of(i)) { // #1337
		s.stamina = std::min(stamina_max_of(i), s.stamina + stamina_regen_of(i) * kDt * (Real(carry_regen_permille(i)) * Real(0.001))); // #1334, #1337
	}
	if (s.mana_delay > 0) {
		--s.mana_delay;
	} else if (s.mana < mana_max_of(i)) { // #1337
		s.mana = std::min(mana_max_of(i), s.mana + mana_regen_of(i) * kDt);
	}

	if (is_down(i) || pill_on(i)) {
		is_down(i) ? update_down(i, from, t) : step_pill(i, t, from); // #836: it lies, or crawls; or a pill (pill.cpp)
		return;
	}
	const bool in_move_at_start = s.move >= 0;
	// A running jump flies before the buffer is read, so a press waiting for the
	// touchdown (a dodge) starts on landing frame 1.
	bool jumped = false;
	if (s.react_phase != RP_NONE) {
		advance_reaction(i, t);
	} else if (s.move >= 0) {
		advance_move(i, t);
		if (s.move >= 0 && data_.moves[s.move].jump.enabled) {
			jump_motion(i, t);
			jumped = true;
		}
	}
	// #570: a light reaction cancels into a guard (start_move ends it); only that move can start from it.
	const bool reaction_cancelled = s.react_phase != RP_NONE && allowed_now(i) != 0 && consume_buffer(i, t);
	if (s.react_phase == RP_NONE) {
		const PendingInput &p = pending_[i][t % kInputRing];
		if (p.tick == t && p.forced_move >= 0 && s.move < 0 && p.forced_move < static_cast<int>(data_.moves.size())) {
			// A brain phase's transition move (v1): it takes the free tick, nothing else starts.
			start_move(i, p.forced_move, CommandBinding{}, 0, t);
			s.brain_pending = 0;
		} else if (!reaction_cancelled && !consume_buffer(i, t)) {
			if (p.tick == t && p.has_order) ordered_basic(i, p, t);
			else hold_repeat(i, t);
		}
		if (s.move >= 0) {
			steer(i);
			move_cancel(i, t);
		}
		if (s.move < 0) {
			walk(i);
		} else if (data_.moves[s.move].jump.enabled) {
			if (!jumped) {
				jump_motion(i, t); // a jump that started this tick
			}
		} else if (s.frame_advanced) {
			apply_drop(i);
			apply_root_motion(i);
			cast_walk(i);
		} else if (s.charging && s.cast_aim.mode) {
			// Holding a pose pauses its animation, not its strafe.
			cast_walk(i);
		}
		fall_unsupported(i);
	}

	// Age the buffer: a command pushed for tick T is usable on T .. T + life - 1.
	// Ability queuing (#135): while a move (including a jump) runs or on the tick
	// it ended, a command whose life is over stays queued until the move or landing
	// lets it start. With queue_abilities off, every command uses the plain
	// buffer_frames (10f = 0.167 s) input buffer.
	const bool keep_queued = kd.queue_abilities && (s.move >= 0 || in_move_at_start);
	int w = 0;
	for (int r = 0; r < kBufferSlots && s.buffer[r].cmd >= 0; ++r) {
		BufferedCommand b = s.buffer[r];
		if (--b.frames_left > 0 || keep_queued) {
			s.buffer[w++] = b;
		} else {
			emit_dropped(i, b.cmd, DROP_EXPIRED, -1, t);
		}
	}
	for (int r = w; r < kBufferSlots; ++r) {
		s.buffer[r] = BufferedCommand{};
	}
	if (!s.walking) {
		s.walk_mps = 0;
	}
	sweep_world(i, from);
}

void World::advance_move(int i, uint64_t t) {
	ActorState &s = state_.actors[i];
	const MoveDef &md = data_.moves[s.move];
	if (s.basic_target && s.move_frame < md.first_active()) {
		// Stretch only anticipation. Advance through every authored contact
		// frame once; a held pose cannot spawn an extra projectile or hit.
		const BasicProfile kit = basic_profile(data_.kinds[s.kind].name);
		const int elapsed = kit.interval - s.basic_recovery;
		if (elapsed * md.startup < s.move_frame * kit.windup) return;
	}
	if (md.charge.enabled && !s.charge_released && s.move_frame == md.charge.hold_frame) {
		// Holding: the move waits at the hold frame and the charge grows.
		s.charging = 1;
		++s.charge_frames;
		for (size_t k = 1; k < md.charge.levels.size(); ++k) {
			if (s.charge_frames == md.charge.levels[k].hold_frames) {
				emit(make_event(t, EV_CHARGE_LEVEL, i, -1, s.move, static_cast<int32_t>(k), s.charge_frames));
			}
		}
		if (s.charge_frames >= md.charge.max_hold_frames) {
			release_charge(i, t, true);
		}
		return;
	}
	s.charging = 0;
	if (md.jump.enabled && s.pos.y > 0 && s.move_frame >= md.last_active()) {
		return; // still flying on the last air frame: wait for the touchdown (jump_motion)
	}
	++s.move_frame;
	s.frame_advanced = 1;
	if (s.basic_target && s.move_frame == md.first_active()) advance_basic_chain(s, md);
	if (s.move_frame > md.total()) {
		finish_cast_walk(i, md);
		s.move = -1;
		s.move_frame = 0;
		s.frame_advanced = 0;
		s.carry_mps = 0;
		s.vel = Vec3{};
		return;
	}
	if (md.facing == Facing::Aim && md.aim_frames.contains(s.move_frame)) {
		yaw_forward(s.in_aim_yaw, s.face_x, s.face_z); // the caster turns to the aim (#594), before this tick's hits
	}
	if (md.heal.enabled && s.move_frame == md.heal.frame) {
		heal(i, t);
	}
}

// The heal (#493) on its frame, hit or miss: health back up to max_hp, when
// its own timer is ready and no damaging hit in the windup lost it.
void World::heal(int i, uint64_t t) {
	ActorState &s = state_.actors[i];
	const HealDef &hd = data_.moves[s.move].heal;
	// A heal without a timer (v1's tonic, cooldown_frames 0) neither waits for nor starts the launcher's.
	if (s.heal_lost || (hd.cooldown_frames > 0 && s.heal_cooldown > 0)) {
		return;
	}
	// #591: a belt move's heal takes one from its slot; with none left (set_belt emptied it mid-drink) no heal.
	// #1499: nor at full health (another heal filled it mid-drink): the potion stays on the belt.
	// SPEC-0002 refresh_max: a running regen with more left than this dose keeps running and the potion stays.
	if (hd.ticks > 1 && regen_outlasts(i, hd.amount)) {
		return;
	}
	const int slot = data_.moves[s.move].belt_slot;
	if (slot >= 0) {
		if (s.belt[slot] <= 0 || belt_heal_full(s, s.move)) {
			return;
		}
		--s.belt[slot];
	}
	if (hd.cooldown_frames > 0) {
		s.heal_cooldown = hd.cooldown_frames;
	}
	if (hd.ticks > 1) { // SPEC-0002: a drink commits its heal over time (regen.cpp); nothing comes on this tick
		start_regen(i, s.move, t);
		emit(make_event(t, EV_HEAL, i, -1, s.move, 0, hd.amount, -1, hd.amount));
		return;
	}
	const int32_t before = s.hp;
	s.hp = std::min(s.max_hp, s.hp + hd.amount);
	emit(make_event(t, EV_HEAL, i, -1, s.move, s.hp - before, hd.amount, -1, hd.amount));
	heal_allies(i, t);
}

void World::release_charge(int i, uint64_t t, bool automatic) {
	ActorState &s = state_.actors[i];
	const MoveDef &md = data_.moves[s.move];
	s.charge_released = 1;
	s.charging = 0;
	int level = 0;
	for (size_t k = 0; k < md.charge.levels.size(); ++k) {
		if (s.charge_frames >= md.charge.levels[k].hold_frames) {
			level = static_cast<int>(k);
		}
	}
	s.charge_level = level;
	emit(make_event(t, EV_CHARGE_RELEASE, i, -1, s.move, level, s.charge_frames, -1, automatic ? 1 : 0));
}

// The stagger limiter (#2147, StaggerLimitDef): whether the target's kind refuses this reaction now, its cooldown
// running. The hit chains (hits.cpp, hazards.cpp, projectiles.cpp) test it beside armoured(): detail armor.
bool World::stagger_limited(int target, int reaction) const {
	if (reaction < 0) {
		return false;
	}
	const ActorState &st = state_.actors[target];
	const StaggerLimitDef &sl = data_.kinds[st.kind].stagger_limit;
	return sl.count > 0 && st.stagger_refuse > 0 && (sl.mask & bit(reaction)) != 0;
}

// A hit taken by `target` (after the guard; its detail and reaction final, the reaction begun): restarts the reset
// clock, and a limited reaction that began counts toward the run; the count-th starts the cooldown.
void World::count_stagger(int target, int reaction, int detail) {
	ActorState &st = state_.actors[target];
	const StaggerLimitDef &sl = data_.kinds[st.kind].stagger_limit;
	if (sl.count <= 0) {
		return;
	}
	st.stagger_reset = sl.reset_frames;
	if (detail != HIT_NORMAL || reaction < 0 || (sl.mask & bit(reaction)) == 0) {
		return;
	}
	if (++st.stagger_run >= sl.count) {
		st.stagger_run = 0;
		st.stagger_refuse = sl.cooldown_frames;
	}
}

// Crowd control's diminishing returns (#2212, ReturnsDef): which cast this hit is on `target` in the open window, 1
// for the first, 2 for the second, 3 for any later one; 0 when the reaction is not one the returns count or they are
// off. A hit from a cast already counted (the same attacker and ActorState::casts) is that cast's place again.
int World::cc_return_step(int target, int attacker, int cast, int reaction) const {
	const ReturnsDef &rd = data_.reactions.returns;
	if (rd.refuse_from <= 0 || reaction < 0 || (rd.mask & bit(reaction)) == 0) {
		return 0;
	}
	const ActorState &st = state_.actors[target];
	const int32_t from = cc_source(attacker, cast);
	for (int i = 0; i < 2; ++i) {
		if (st.cc_from[i] != 0 && st.cc_from[i] == from) {
			return i + 1;
		}
	}
	return std::min(3, st.cc_casts + 1);
}

// A counted reaction that began on `target` (its detail normal): a new cast takes the next place and the first opens
// the window; the first two are remembered so their later hits keep their place.
void World::count_cc_return(int target, int attacker, int cast, int reaction, int detail) {
	const ReturnsDef &rd = data_.reactions.returns;
	if (rd.refuse_from <= 0 || detail != HIT_NORMAL || reaction < 0 || (rd.mask & bit(reaction)) == 0) {
		return;
	}
	ActorState &st = state_.actors[target];
	const int32_t from = cc_source(attacker, cast);
	if (st.cc_from[0] == from || st.cc_from[1] == from) {
		return;
	}
	if (st.cc_casts == 0) {
		st.cc_window = rd.window_frames;
	}
	if (st.cc_casts < 2) {
		st.cc_from[st.cc_casts] = from;
	}
	st.cc_casts = std::min(st.cc_casts + 1, 3);
}

// Back at the spawn point as spawn() made it (#208), keeping the fight's stats,
// the rng stream, the haul (#198), who it is (team, player slot, generation,
// #585) and its loadout (#591: damage, armour, max_hp, locks, what is left on
// its belt); the damage it took is forgotten. Inputs stamped for later ticks
// still apply.
void World::respawn(int i, uint64_t t) {
	ActorState &s = state_.actors[i];
	ActorState fresh = spawn_state(data_.kinds[s.kind], s.kind, data_.arena);
	fresh.stats = s.stats;
	fresh.rng = s.rng;
	fresh.haul = s.haul;
	fresh.haul_lost = s.haul_lost;
	fresh.team = s.team;
	fresh.player_slot = s.player_slot;
	fresh.generation = s.generation;
	fresh.damage_permille = s.damage_permille;
	fresh.armour_permille = s.armour_permille;
	fresh.max_hp = s.max_hp;
	fresh.hp = s.max_hp;
	fresh.perk_max_health = s.perk_max_health;
	fresh.perk_armor_rating = s.perk_armor_rating;
	fresh.perk_move_speed_permille = s.perk_move_speed_permille;
	fresh.perk_stamina_max = s.perk_stamina_max;
	fresh.perk_stamina_regen_centi = s.perk_stamina_regen_centi;
	fresh.perk_cdr_permille = s.perk_cdr_permille;
	fresh.perk_light_dmg_permille = s.perk_light_dmg_permille;
	fresh.perk_heavy_dmg_permille = s.perk_heavy_dmg_permille;
	fresh.perk_life_on_kill = s.perk_life_on_kill;
	fresh.perk_post_dodge_permille = s.perk_post_dodge_permille;
	fresh.mythic_mask = s.mythic_mask;
	set_skill_locked(fresh, 0);
	for (int b = 0; b < kBeltSlots; ++b) {
		fresh.belt[b] = s.belt[b];
	}
	s = fresh;
	clear_hazards_of(i);
	state_.last_combat_tick[i] = 0; // back out of combat
	emit(make_event(t, EV_RESPAWN, i));
}

// ---------------------------------------------------------------------------
// Commands

// The guards (#570) a light reaction or an attack opens outside the cancel windows: from a reaction the guard
// lists in reaction_cancels, on the ground (the hit-stop comes first: a frozen actor reads no buffer); from an
// attack that lists the guard in any of its cancels (`listed`), on its frames attack_cancel_from on.
MoveMask World::guard_cancels(const ActorState & /*s*/, MoveMask /*listed*/) const {
	// GUARD blocking & shield cancels retired in Epic 12.
	return 0;
}

MoveMask World::allowed_now(int i) const {
	const ActorState &s = state_.actors[i];
	// In the air only a move that carries the body starts; a ground move waits in the buffer for the landing.
	const MoveMask open = ~skill_locked(s) & ~(data_.class_only_mask & ~data_.kinds[s.kind].cls.moves_mask) &
			(s.pos.y > 0 ? data_.air_mask : ~MoveMask(0));
	if (s.react_phase != RP_NONE) {
		return skill_bar_cancels(i, guard_cancels(s, 0)) & open;
	}
	if (s.move < 0 || in_follow_through(s) ||
			(s.basic_target && s.move_frame < data_.moves[s.move].first_active())) {
		return skill_bar_cancels(i, data_.idle_mask) & open;
	}
	const MoveDef &md = data_.moves[s.move];
	MoveMask mask = 0, listed = 0;
	for (const CancelDef &c : md.cancel) {
		listed |= c.into_mask;
		if (c.frames.contains(s.move_frame)) {
			mask |= c.into_mask;
		}
	}
	mask |= guard_cancels(s, listed);
	// A jump can start wherever walking out can (#96): the move_cancel window.
	if (md.move_cancel > 0 && s.move_frame >= md.move_cancel && !s.charging) {
		mask |= data_.walk_out_mask;
	}
	return skill_bar_cancels(i, mask) & open;
}

// Newest press first: when two presses wait, the latest one wins and every
// older press is dropped once it starts a move. Presses that arrived on the
// same tick (same frames_left; the buffer ages uniformly) are tried in buffer
// order and survive each other, so one of them can start next tick.
// Returns true when a command started a move this tick.
bool World::consume_buffer(int i, uint64_t t) {
	ActorState &s = state_.actors[i];
	const ActorKindDef &kd = data_.kinds[s.kind];
	if (kd.queue_abilities && kd.queue_sequence) {
		return consume_sequence(i, t);
	}
	int order[kBufferSlots];
	int n = 0;
	while (n < kBufferSlots && s.buffer[n].cmd >= 0) {
		order[n] = n;
		++n;
	}
	if (n == 0) {
		return false;
	}
	std::stable_sort(order, order + n,
			[&](int a, int b) { return s.buffer[a].frames_left > s.buffer[b].frames_left; });
	bool used[kBufferSlots] = {};
	bool started = false;
	for (int k = 0; k < n; ++k) {
		const int j = order[k];
		const bool was_started = started;
		if (!try_buffered(i, s.buffer[j], started, t)) {
			continue;
		}
		used[j] = true;
		if (started && !was_started) {
			const int age = s.buffer[j].frames_left;
			for (int o = 0; o < n; ++o) {
				if (s.buffer[o].frames_left < age) {
					if (!used[o]) {
						emit_dropped(i, s.buffer[o].cmd, DROP_SUPERSEDED, s.buffer[j].cmd, t);
					}
					used[o] = true; // an older press lost to this one
				}
			}
		}
	}
	int w = 0;
	for (int r = 0; r < n; ++r) {
		if (!used[r]) {
			s.buffer[w++] = s.buffer[r];
		}
	}
	for (int r = w; r < kBufferSlots; ++r) {
		s.buffer[r] = BufferedCommand{};
	}
	return started;
}

// A command that does not wait its turn in the sequence queue: one that can
// start a dodge or raise a guard.
bool World::urgent_command(int i, int cmd) const {
	for (int m : effective_binding(i, cmd).moves) {
		const MoveDef &md = data_.moves[m];
		if (md.kind == MoveKind::Dodge || md.guard.enabled) {
			return true;
		}
	}
	return false;
}

// The sequence queue (#699, input.queue_sequence): the presses that wait play
// in the order pressed. The buffer is oldest first; its first press is the
// head. While a move runs only the head may start, at the first frame the move
// lets it (or on the tick the move ends), and the presses behind it stay
// queued: nothing is superseded. A head that is refused (cooldown, mana,
// stamina, an empty belt slot) is used up and the next press is tried on the
// same tick. Standing, the queue does not block: the oldest press that can
// start does, and one that cannot ages out as in the plain buffer. A queued
// Shift skill is the next skill, not a chord: it does not replace the plain
// skill that started ahead of it (see chord below and buffer_push). A defensive
// press (urgent_command) is tried before the others wherever it sits; when it
// starts its move, every older press is dropped (DROP_SUPERSEDED): a dodge is
// the way out of a sequence. Returns true when a command started a move.
bool World::consume_sequence(int i, uint64_t t) {
	ActorState &s = state_.actors[i];
	int n = 0;
	while (n < kBufferSlots && s.buffer[n].cmd >= 0) {
		++n;
	}
	if (n == 0) {
		return false;
	}
	const ActorKindDef &kd = data_.kinds[s.kind];
	const bool in_move = s.move >= 0;
	// A queued Shift skill replaces the running plain skill in place (the chord
	// upgrade) only when it was pressed after that skill started: a press's age
	// is buffer_frames - frames_left, the move's is move_frame - 1.
	auto chord = [&](int j) { return kd.buffer_frames - s.buffer[j].frames_left < s.move_frame; };
	bool used[kBufferSlots] = {};
	bool started = false;
	for (int j = 0; j < n && !started; ++j) {
		const int cmd = s.buffer[j].cmd;
		if (!urgent_command(i, cmd) || !try_buffered(i, s.buffer[j], started, t, chord(j))) {
			continue;
		}
		used[j] = true;
		if (started) {
			for (int o = 0; o < j; ++o) {
				if (!used[o]) {
					emit_dropped(i, s.buffer[o].cmd, DROP_SUPERSEDED, cmd, t);
					used[o] = true;
				}
			}
		}
	}
	for (int j = 0; j < n; ++j) {
		if (used[j]) {
			continue;
		}
		if (try_buffered(i, s.buffer[j], started, t, chord(j))) {
			used[j] = true;
		} else if (in_move || started) {
			break; // the head waits for its frame (or for next tick: one start per tick); no one passes it
		}
	}
	int w = 0;
	for (int r = 0; r < n; ++r) {
		if (!used[r]) {
			s.buffer[w++] = s.buffer[r];
		}
	}
	for (int r = w; r < kBufferSlots; ++r) {
		s.buffer[r] = BufferedCommand{};
	}
	return started;
}

// Hold to repeat (#157): with left mouse held, the light chain goes on by
// itself, each light at the first frame the running move lets LIGHT start
// (exactly where a press queued during the move would fire), or at once from
// idle. A press always beats the hold: nothing repeats while any command waits
// in the buffer, so a skill, the heavy or a dodge pressed during the chain
// comes out first and the chain resumes after it. A blocked light (cooldown,
// stamina) waits silently instead of refusing every tick.
void World::hold_repeat(int i, uint64_t t) {
	ActorState &s = state_.actors[i];
	const ActorKindDef &kd = data_.kinds[s.kind];
	if (!kd.hold_to_repeat || !(s.held & HELD_LIGHT) || s.buffer[0].cmd >= 0) {
		return;
	}
	const CommandBinding &b = kd.commands[CMD_LIGHT];
	const MoveMask allowed = allowed_now(i);
	for (int m : b.moves) {
		if (!(allowed & move_bit(m))) {
			continue;
		}
		const Real cost = stamina_cost_of(i, m); // skills_v2 step 7 (H5)
		if (s.cooldown[m] > 0 || (cost > 0 && s.stamina < cost)) {
			return;
		}
		start_move(i, m, b, allowed, t);
		return;
	}
}

// v1: mana, checked before the stamina and paid after it, so a refusal changes nothing.
bool World::can_pay_mana(const ActorState &s, int move) const {
	const Real cost = mana_cost_of(static_cast<int>(&s - state_.actors), move); // skills_v2 step 7 (H4)
	return cost <= 0 || s.mana >= cost;
}

void World::pay_mana(ActorState &s, int move) {
	const Real cost = mana_cost_of(static_cast<int>(&s - state_.actors), move); // skills_v2 step 7 (H4)
	if (cost > 0) {
		s.mana -= cost;
		s.mana_delay = data_.kinds[s.kind].mana_regen_delay;
	}
}

// Returns true when the command is used up (started, upgraded or refused).
bool World::try_command(int i, int cmd, bool &started, uint64_t t, bool chord) {
	ActorState &s = state_.actors[i];
	const ActorKindDef &kd = data_.kinds[s.kind];
	const CommandBinding b = effective_binding(i, cmd);
	if (b.moves.empty()) {
		return true; // this kind has no use for the command
	}
	auto refuse = [&](int m, int type) {
		emit(make_event(t, type, i, -1, m,
				type == EV_COOLDOWN_BLOCKED       ? s.cooldown[m]
						: type == EV_MANA_BLOCKED ? static_cast<int32_t>(s.mana)
												  : static_cast<int32_t>(s.stamina)));
	};
	// SPEC-0017: a belt heal pressed while a belt heal (the drink) runs is dropped at once (DROP_BUSY), not
	// buffered behind it; nothing starts and the belt keeps its potion.
	if (s.move >= 0 && belt_heal(s.move)) {
		for (int m : b.moves) {
			if (belt_heal(m)) {
				emit_dropped(i, cmd, DROP_BUSY, -1, t);
				return true;
			}
		}
	}
	// #591: a belt move with none left in its slot is used up as a drop (DROP_EMPTY).
	auto belt_empty = [&](int m) {
		const int slot = data_.moves[m].belt_slot;
		return slot >= 0 && s.belt[slot] <= 0;
	};
	auto refuse_stamina = [&](int m) {
		if (data_.moves[m].kind == MoveKind::Dodge) {
			++s.stats.dodges_failed;
		}
		refuse(m, EV_DODGE_FAILED);
	};

	// Chord upgrade: a Shift skill arriving just after its plain skill started
	// replaces it in place (GDD: Q together with or just before Shift).
	if (chord && b.upgrades_mask != 0 && s.move >= 0 && (b.upgrades_mask & move_bit(s.move)) &&
			s.move_frame <= kd.chord_frames + 1) {
		for (int m : b.moves) {
			if (!(start_allowed(s) & move_bit(m))) {
				continue;
			}
			if (belt_empty(m)) {
				emit_dropped(i, cmd, DROP_EMPTY, -1, t);
				return true;
			}
			if (belt_heal_full(s, m)) { // #1499: the potion stays on the belt
				emit_dropped(i, cmd, DROP_FULL_HEALTH, -1, t);
				return true;
			}
			if (s.cooldown[m] > 0) {
				refuse(m, EV_COOLDOWN_BLOCKED);
				return true;
			}
			if (!can_pay_mana(s, m)) {
				refuse(m, EV_MANA_BLOCKED);
				return true;
			}
			if (!pay_stamina(s, m, s.move)) {
				refuse_stamina(m); // the plain skill keeps running
				return true;
			}
			pay_mana(s, m);
			upgrade_move(i, m, b, t);
			return true;
		}
	}
	if (started) {
		return false; // one move start per tick; keep it buffered
	}
	MoveMask allowed = allowed_now(i);
	if (cmd == CMD_LIGHT && s.basic_next && pending_[i][t % kInputRing].has_order && s.pos.y <= 0) {
		const MoveMask next = move_bit(s.basic_next - 1);
		// The same grounded opener must be available. A chain never opens a
		// cancel window, unlocks a skill, or advances merely because of a click.
		for (int base : b.moves) {
			if (data_.moves[base].from_idle && (allowed & move_bit(base)) && !(skill_locked(s) & next)) {
				allowed = next;
				break;
			}
		}
	}
	for (int m : b.moves) {
		if (!(allowed & move_bit(m))) {
			continue;
		}
		if (belt_empty(m)) {
			emit_dropped(i, cmd, DROP_EMPTY, -1, t);
			return true;
		}
		if (belt_heal_full(s, m)) { // #1499: the potion stays on the belt
			emit_dropped(i, cmd, DROP_FULL_HEALTH, -1, t);
			return true;
		}
		if (s.cooldown[m] > 0) {
			refuse(m, EV_COOLDOWN_BLOCKED);
			return true;
		}
		if (!can_pay_mana(s, m)) {
			refuse(m, EV_MANA_BLOCKED);
			return true;
		}
		if (!pay_stamina(s, m, -1)) {
			refuse_stamina(m);
			return true;
		}
		pay_mana(s, m);
		start_move(i, m, b, allowed, t);
		started = true;
		return true;
	}
	return false;
}

// The facing a move takes when it starts. Only movement keys turn the
// character (#98, #390): with none held the move keeps the current facing,
// whatever the camera does, and no attack turns toward an enemy; dodges take
// the command's direction. The exception (#594): a move that faces the aim
// (spells, and the player's sword attacks since #1585) takes the aim's yaw
// (in_aim_yaw, #1067).
void World::start_facing(const ActorState &s, const MoveDef &md, const CommandBinding &binding, Real &fx,
		Real &fz) const {
	fx = s.face_x;
	fz = s.face_z;
	if (s.cast_aim.mode || md.facing == Facing::Aim) {
		yaw_forward(s.in_aim_yaw, fx, fz);
	} else if (md.facing == Facing::Command && binding.has_dir) {
		Real wx = 0;
		Real wz = 0;
		rotate_by_yaw(binding.dir_x, binding.dir_z, s.in_yaw, wx, wz);
		normalize_xz(wx, wz, fx, fz);
	} else if (md.facing != Facing::Command) {
		held_facing(s, md.facing, fx, fz);
	}
}

void World::emit_dropped(int i, int cmd, int detail, int by, uint64_t t) {
	const ActorState &s = state_.actors[i];
	emit(make_event(t, EV_COMMAND_DROPPED, i, by, s.move, cmd, s.move_frame,
			s.react_phase != RP_NONE ? s.reaction : -1, detail));
}

// Stamina for a move that starts (replaced = -1) or replaces a move in place
// (a chord upgrade), in one place (#147). The replaced move never really
// happened: its cost comes back and the regen delay it set is cleared. Then
// the new move's cost is checked and paid, restarting the delay. Returns false
// and changes nothing when the actor cannot pay.
bool World::pay_stamina(ActorState &s, int move, int replaced) {
	const ActorKindDef &kd = data_.kinds[s.kind];
	const Real refund = replaced >= 0 ? stamina_cost_of(static_cast<int>(&s - state_.actors), replaced) : 0; // H5
	const Real cost = stamina_cost_of(static_cast<int>(&s - state_.actors), move); // skills_v2 step 7 (H5)
	const Real available = refund > 0 ? std::min(stamina_max_of(static_cast<int>(&s - state_.actors)), s.stamina + refund) : s.stamina; // #1337
	if (cost > 0 && available < cost) {
		return false;
	}
	s.stamina = available;
	if (refund > 0) {
		s.stamina_delay = 0;
	}
	if (cost > 0) {
		s.stamina -= cost;
		s.stamina_delay = kd.stamina_regen_delay;
	}
	return true;
}

void World::start_move(int i, int move, const CommandBinding &binding, MoveMask allowed, uint64_t t) {
	ActorState &s = state_.actors[i];
	if (s.basic_target && s.move >= 0 && s.move_frame < data_.moves[s.move].first_active()) {
		emit(make_event(t, EV_MOVE_CANCEL, i, -1, s.move, s.move_frame));
		s.basic_recovery = 0;
		s.cooldown[s.move] = 0;
	}
	s.basic_target = s.basic_generation = 0;
	const MoveDef &md = data_.moves[move];
	if (s.react_phase != RP_NONE) {
		end_reaction(i, t); // #570: a light reaction cancelled into a guard (guard_cancels): its slide is cut
	}

	// Facing is sampled at the first frame; steer() may turn it further during startup.
	Real fx = 0;
	Real fz = 0;
	start_facing(s, md, binding, fx, fz);
	// A jump keeps last tick's walk velocity; an air jump preserves/redirects flight velocity.
	const Vec3 prev_vel = s.vel;
	s.vel = Vec3{};
	if (md.jump.enabled && s.walk_mps > 0) {
		s.vel = Vec3{s.face_x * s.walk_mps, 0, s.face_z * s.walk_mps};
	} else if (md.jump.enabled && md.jump.in_air) {
		air_jump_velocity(s, data_.kinds[s.kind], prev_vel);
	}
	// Momentum (#71): last tick's walk carries along the new facing, as far as
	// the two agree (walking faces the walk direction). A move cancelled into
	// this one (#256) carries the step its root motion (and its own carry) takes
	// on the frame it reached this tick, which it never plays, the same way.
	Real carried = 0;
	if (md.carry.enabled && s.move >= 0 && s.frame_advanced) {
		const Vec3 d = root_motion_delta(data_.moves[s.move], s.move_frame, s.face_x, s.face_z, s.carry_mps,
				root_motion_scale(i, s.move));
		const Real along = (d.x * fx + d.z * fz) / kDt;
		if (along > 0) {
			carried = along * md.carry.fraction;
		}
	}
	s.carry_mps = carried;
	if (md.carry.enabled && s.move < 0 && s.walk_mps > 0) {
		const Real agree = s.face_x * fx + s.face_z * fz;
		if (agree > 0) {
			s.carry_mps = s.walk_mps * md.carry.fraction * agree;
		}
	}
	s.origin_face_x = s.face_x;
	s.origin_face_z = s.face_z;
	s.face_x = fx;
	s.face_z = fz;
	// Any move ends the sprint (#175); a Shift + W held through the move sprints
	// again on the first free tick, under walk()'s usual rules (#217).
	end_sprint(s, data_.kinds[s.kind], false);

	s.move = move;
	s.move_frame = 1;
	s.frame_advanced = 1;
	s.casts = (s.casts + 1) & 0x7FFF; // #2212: a new cast for crowd control's diminishing returns
	s.move_origin = s.pos;
	set_start_allowed(s, allowed);
	reset_move_hits_and_charge(s, md);
	s.cooldown[move] = cooldown_frames_of(i, move); // skills_v2 step 7 (H3)
	if (md.kind == MoveKind::Dodge) {
		++s.stats.dodges;
	}
	if (md.kind == MoveKind::Attack) {
		archer_on_attack_start(i, move);
	}
	if (md.kind == MoveKind::Attack || md.kind == MoveKind::Guard) {
		enter_combat(i, t); // the combat stance (#497): an attack or a block, not a dodge or a jump
	}
	s.heal_lost = 0;
	trigger_phase1_on_move_start(s, data_.kinds[s.kind], md, move, data_.rules.innate);

	emit(make_event(t, EV_MOVE_START, i, -1, move));
}

void World::upgrade_move(int i, int move, const CommandBinding &binding, uint64_t t) {
	ActorState &s = state_.actors[i];
	const int old = s.move;
	const MoveDef &md = data_.moves[move];
	const MoveDef &od = data_.moves[old];
	s.cooldown[old] = 0; // refund: the plain skill never really happened
	if (od.kind == MoveKind::Dodge) {
		// Shift + Q/E/R with a direction held (#100): Shift completed the dodge a
		// frame or two before the skill key. The dodge never happened: its
		// stamina came back (pay_stamina) and the skill faces as if it had started first.
		--s.stats.dodges;
		// The facing before the dodge turned the character (#98: no key held keeps it).
		s.face_x = s.origin_face_x;
		s.face_z = s.origin_face_z;
		Real fx = 0;
		Real fz = 0;
		start_facing(s, md, binding, fx, fz);
		s.face_x = fx;
		s.face_z = fz;
	}
	s.move = move;
	s.cooldown[move] = cooldown_frames_of(i, move); // skills_v2 step 7 (H3)
	if (md.kind == MoveKind::Attack) {
		archer_on_attack_start(i, move);
	}
	if (md.kind == MoveKind::Attack || md.kind == MoveKind::Guard) {
		enter_combat(i, t); // a dodge upgraded into a skill (#100) starts the combat stance too (#497)
	}
	// Replay the new move's root motion for the frames already shown, from the
	// start position; the current frame's step is applied after this call.
	const int done = s.frame_advanced ? s.move_frame - 1 : s.move_frame;
	Vec3 p = s.move_origin;
	for (int f = 1; f <= done; ++f) {
		p = p + root_motion_delta(md, f, s.face_x, s.face_z, s.carry_mps, root_motion_scale(i, move));
	}
	s.pos.x = p.x;
	s.pos.z = p.z;
	reset_move_hits_and_charge(s, md);
	trigger_phase1_on_move_start(s, data_.kinds[s.kind], md, move, data_.rules.innate);

	emit(make_event(t, EV_MOVE_UPGRADE, i, -1, move, old));
}

// ---------------------------------------------------------------------------
// Movement

// The facing the held movement keys ask for (camera-relative: W is away from
// the camera), reversed for away_from_input moves. False, and fx/fz untouched,
// when no key is held.
bool World::held_facing(const ActorState &s, Facing facing, Real &fx, Real &fz) const {
	Real wx = 0;
	Real wz = 0;
	rotate_by_yaw(s.in_move_x, s.in_move_z, s.in_yaw, wx, wz);
	if (wx * wx + wz * wz <= kMoveDeadZone * kMoveDeadZone) {
		return false;
	}
	if (facing == Facing::AwayFromInput) {
		wx = -wx;
		wz = -wz;
	}
	return normalize_xz(wx, wz, fx, fz);
}

// Startup steering (#70): turn toward the held direction (away from it for
// away_from_input moves) by at most the move's cap this tick. Nothing held:
// no turn; the camera never steers (#98, #390). Command-facing moves (dodges) never steer. Runs every unfrozen tick inside
// the window, so a charge held at its hold frame keeps steering.
void World::steer(int i) {
	ActorState &s = state_.actors[i];
	if (s.cast_aim.mode) return;
	const MoveDef &md = data_.moves[s.move];
	const SteerDef &st = md.steer;
	if (!st.enabled || !st.frames.contains(s.move_frame) || md.facing == Facing::Command) {
		return;
	}
	Real tx = 0;
	Real tz = 0;
	if (!held_facing(s, md.facing, tx, tz)) {
		return; // nothing held: keep the facing
	}
	const Real fx = s.face_x;
	const Real fz = s.face_z;
	const Real dot = fx * tx + fz * tz;
	if (dot >= st.cos_max) {
		s.face_x = tx; // within this tick's cap
		s.face_z = tz;
		return;
	}
	// Turn by the cap toward the target; straight behind turns counter-clockwise.
	const Real cross = fx * tz - fz * tx;
	const Real sn = cross < 0 ? -st.sin_max : st.sin_max;
	const Real nx = fx * st.cos_max - fz * sn;
	const Real nz = fx * sn + fz * st.cos_max;
	normalize_xz(nx, nz, s.face_x, s.face_z);
}

// Walking with weight (#155) and sprint (#175).
void World::walk(int i) {
	ActorState &s = state_.actors[i];
	const ActorKindDef &kd = data_.kinds[s.kind];
	constexpr Real kSpeedEps = Real(0.001); // m/s: closer than this to the goal counts as there
	const Real acc = kd.accel_mps2 * kDt;
	const Real dec = kd.decel_mps2 * kDt;
	Real v = s.walk_mps;
	Real wx = 0;
	Real wz = 0;
	rotate_by_yaw(s.in_move_x, s.in_move_z, s.in_yaw, wx, wz);
	const Real l2 = wx * wx + wz * wz;
	const PendingInput &order = pending_[i][(state_.tick + 1) % kInputRing];
	const bool direct = order.tick == state_.tick + 1 && order.has_order;
	if (l2 <= kMoveDeadZone * kMoveDeadZone) {
		end_sprint(s, kd, false); // nothing to sprint along; the hold stays and sprints when a key is held again
	} else if ((s.held & HELD_SPRINT) && !(s.held & (HELD_SPRINTING | HELD_SPRINT_SPENT)) &&
			s.sprint_lock == 0) { // P6 (#2149): locked after a damaging hit; the hold waits, unspent
		if (kd.sprint_speed > 0 && s.stamina >= kd.sprint_min_stamina) {
			s.held |= HELD_SPRINTING;
		} else {
			s.held |= HELD_SPRINT_SPENT; // refused: too little stamina (or no sprint); press again
		}
	}
	const bool sprinting = (s.held & HELD_SPRINTING) != 0;
	Real target = 0;
	if (l2 <= kMoveDeadZone * kMoveDeadZone) {
		// Released: slow down along the facing.
		v = !direct && v - dec > kSpeedEps ? v - dec : Real(0);
	} else {
		const Real l = std::sqrt(l2);
		const Real dx = wx / l;
		const Real dz = wz / l;
		const Real haste = Real(move_speed_permille(i)) * Real(0.001) * (Real(carry_speed_permille(i)) * Real(0.001)); // #1334
		target = full_speed(s, kd) * haste * (l > Real(1) ? Real(1) : l);
		bool turn = direct || v <= 0;
		if (!turn) {
			const Real c = s.face_x * dx + s.face_z * dz;
			if (c < kd.reverse_cos) {
				// Reversal: brake along the old heading; turn once stopped.
				if (v - dec > kSpeedEps) {
					v -= dec;
					target = -1; // keep braking this tick
				} else {
					v = 0;
					turn = true;
				}
			} else if (c >= kd.turn_cos) {
				s.face_x = dx;
				s.face_z = dz;
			} else {
				// Turn toward the held direction by the per-tick cap.
				const Real side = s.face_x * dz - s.face_z * dx >= 0 ? kd.turn_sin : -kd.turn_sin;
				const Real nx = s.face_x * kd.turn_cos - s.face_z * side;
				const Real nz = s.face_x * side + s.face_z * kd.turn_cos;
				normalize_xz(nx, nz, s.face_x, s.face_z);
			}
		}
		if (turn) {
			s.face_x = dx;
			s.face_z = dz;
		}
		if (target >= 0) {
			if (direct && !sprinting) {
				v = target; // turn and move on the order tick, including after a release
			} else if (v < target) {
				if (!sprinting || v < kd.run_speed - kSpeedEps) {
					// Up to the target; while sprinting, up to the run first.
					const Real cap = sprinting ? std::min(target, kd.run_speed) : target;
					v = v + acc >= cap - kSpeedEps ? cap : v + acc;
				} else {
					const Real sacc = kd.sprint_accel_mps2 * kDt; // then the sprint builds up (#175)
					v = v + sacc >= target - kSpeedEps ? target : v + sacc;
				}
			} else {
				v = v - dec <= target + kSpeedEps ? target : v - dec;
			}
		}
	}
	if (sprinting && kd.sprint_stamina_per_s > 0) {
		s.stamina -= kd.sprint_stamina_per_s * kDt;
		if (s.stamina <= 0) {
			s.stamina = 0;
			end_sprint(s, kd, true); // out of stamina: the run from the next tick, a fresh press to sprint again
		}
	}
	if (v <= 0) {
		if (direct) s.walk_mps = 0;
		return;
	}
	const Real step = v * kDt;
	s.pos.x += s.face_x * step;
	s.pos.z += s.face_z * step;
	s.walk_mps = v;
	s.walking = 1;
	s.moved = 1;
}

// Jump (#96), every unfrozen tick of a jump move: run speed over the take-off
// frames, the flight from the first active frame (vertical under the jump's
// gravity, horizontal steered toward the held direction), and the touchdown,
// which makes this tick the first landing (recovery) frame; over the landing
// the horizontal speed eases to 0.
void World::jump_motion(int i, uint64_t t) {
	ActorState &s = state_.actors[i];
	const MoveDef &md = data_.moves[s.move];
	const bool takeoff = s.frame_advanced && s.move_frame == md.first_active() && (s.pos.y <= 0 || md.jump.in_air);
	if (takeoff) {
		s.vel.y = md.jump.takeoff_mps;
		emit(make_event(t, EV_JUMP, i, -1, s.move,
				static_cast<int32_t>(std::sqrt(s.vel.x * s.vel.x + s.vel.z * s.vel.z) * Real(1000) + Real(0.5))));
	}
	if (takeoff || (s.pos.y > 0 && s.move_frame >= md.first_active())) {
		// Air steering: toward the held direction at the mode's speed, at most air_steer_mps2. A walk toggle
		// in the air does not brake the jump (#174 review): the target never drops below the speed it
		// flies at, up to the run, or the sprint for a kind that has one (a sprint jump keeps its speed,
		// #175; the jump itself ended the sprint).
		Real wx = 0;
		Real wz = 0;
		rotate_by_yaw(s.in_move_x, s.in_move_z, s.in_yaw, wx, wz);
		const Real l2 = wx * wx + wz * wz;
		if (l2 > kMoveDeadZone * kMoveDeadZone && md.jump.air_steer_mps2 > 0) {
			const Real l = std::sqrt(l2);
			const ActorKindDef &kd = data_.kinds[s.kind];
			const Real flying =
					std::min(std::sqrt(s.vel.x * s.vel.x + s.vel.z * s.vel.z), std::max(kd.run_speed, kd.sprint_speed));
			const Real speed = std::max(full_speed(s, kd), flying) * (l > Real(1) ? Real(1) : l);
			const Real dx = wx / l * speed - s.vel.x;
			const Real dz = wz / l * speed - s.vel.z;
			const Real d = std::sqrt(dx * dx + dz * dz);
			const Real cap = md.jump.air_steer_mps2 * kDt;
			const Real k = d > cap ? cap / d : Real(1);
			s.vel.x += dx * k;
			s.vel.z += dz * k;
		}
		s.pos.x += s.vel.x * kDt;
		s.pos.z += s.vel.z * kDt;
		integrate_vertical(s, jump_gravity(md.jump, data_.arena.gravity));
		if (touched_ground(s)) {
			const int air = takeoff ? 1 : s.move_frame - md.startup + 1;
			s.pos.y = 0;
			s.vel.y = 0;
			s.move_frame = md.last_active() + 1;
			s.frame_advanced = 1;
			emit(make_event(t, EV_JUMP_LAND, i, -1, s.move, air));
		}
	} else if (s.move_frame > md.last_active()) {
		// Landing frame k (the touchdown was k = 1): linear decay to 0 after the last one.
		const int k = s.move_frame - md.last_active();
		const Real f = Real(md.recovery - k + 1) / Real(md.recovery);
		s.pos.x += s.vel.x * kDt * f;
		s.pos.z += s.vel.z * kDt * f;
	} else {
		s.pos.x += s.vel.x * kDt;
		s.pos.z += s.vel.z * kDt;
	}
	if (s.vel.x != 0 || s.vel.z != 0) {
		s.moved = 1;
	}
}

// #214: the kind's scale lengthens its moves' root motion; the carry is a
// speed, and speeds do not scale.
Vec3 World::root_motion_delta(const MoveDef &md, int frame, Real face_x, Real face_z, Real carry_mps, Real scale) const {
	Vec3 d;
	if (carry_mps > 0 && frame <= md.carry.frames) {
		// Linear decay: full carried speed on frame 1, 0 after the last carry frame.
		const Real step = carry_mps * kDt * Real(md.carry.frames - frame + 1) / Real(md.carry.frames);
		d.x += face_x * step;
		d.z += face_z * step;
	}
	for (const RootMotionDef &rm : md.root_motion) {
		if (!rm.frames.contains(frame)) {
			continue;
		}
		const Real frac = ease_step(rm.ease, frame - rm.frames.first + 1, rm.frames.length()) * scale;
		// right = (-face_z, face_x) for a Y-up world where forward is (face_x, face_z)
		d.x += (face_x * rm.forward - face_z * rm.right) * frac;
		d.z += (face_z * rm.forward + face_x * rm.right) * frac;
	}
	return d;
}

// Drop (#294): on frame k of the drop's n frames the body is at the height the
// move started at (move_origin.y) times 1 - ease(k / n), on the floor from the
// last one. vel.y is this tick's fall, so a slide reaction taken mid-drop keeps
// falling from it (reactions.cpp).
void World::apply_drop(int i) {
	ActorState &s = state_.actors[i];
	const MoveDef &md = data_.moves[s.move];
	if (!md.drop.enabled || s.move_origin.y <= 0 || !md.drop.frames.contains(s.move_frame)) {
		return;
	}
	const Real y = drop_height(md, s.move_origin.y, s.move_frame);
	s.vel.y = s.move_frame >= md.drop.frames.last ? Real(0) : (y - s.pos.y) / kDt;
	s.pos.y = y;
	s.moved = 1;
}

// A body in the air that nothing carries falls under the arena's gravity and lands: idle, walking, or in a move with
// no flight of its own. A jump's flight, a drop's window, a reaction and a storey's fall carry it themselves.
void World::fall_unsupported(int i) {
	ActorState &s = state_.actors[i];
	if (s.pos.y <= 0 || s.react_phase != RP_NONE || storeys_.actors[i].falling != 0) {
		return;
	}
	if (s.move >= 0) {
		const MoveDef &md = data_.moves[s.move];
		if (md.jump.enabled || (md.drop.enabled && s.move_origin.y > 0 && s.move_frame <= md.drop.frames.last)) {
			return;
		}
	}
	integrate_vertical(s, data_.arena.gravity);
	s.moved = 1;
	if (touched_ground(s)) {
		s.pos.y = 0;
		s.vel.y = 0;
	}
}

void World::apply_root_motion(int i) {
	ActorState &s = state_.actors[i];
	Vec3 d = root_motion_delta(data_.moves[s.move], s.move_frame, s.face_x, s.face_z, s.carry_mps, root_motion_scale(i, s.move));
	stop_lunge(i, d); // #1585: a kind's lunge_stop
	if (d.x != 0 || d.z != 0) {
		s.pos.x += d.x;
		s.pos.z += d.z;
		s.moved = 1;
	}
}

// Travelling attacks drive the target (#478): actor i drives this tick when its
// kind's travel_block lists the running move, the move frame advanced and the
// tick's step (root motion plus carry, as apply_root_motion took it) goes
// forward. Returns that forward part; 0 or less = it does not drive.
Real World::drive_step(int i) const {
	const ActorState &s = state_.actors[i];
	const ActorKindDef &kd = data_.kinds[s.kind];
	if (!kd.travel_block.enabled || s.move < 0 || !s.frame_advanced || s.react_phase != RP_NONE ||
			!(kd.travel_block.moves_mask & move_bit(s.move))) {
		return 0;
	}
	const Vec3 d = root_motion_delta(data_.moves[s.move], s.move_frame, s.face_x, s.face_z, s.carry_mps, root_motion_scale(i, s.move));
	return d.x * s.face_x + d.z * s.face_z;
}

// #478: a body a travelling attack may drive: on the ground, not airborne in a
// launch or a knockdown arc, and not inside an armor window of its own move.
bool World::gives_way(int i) const {
	const ActorState &s = state_.actors[i];
	if (s.pos.y > 0 || s.react_phase == RP_AIR || s.react_phase == RP_KD_AIR) {
		return false;
	}
	if (s.move >= 0) {
		for (const ArmorDef &ar : data_.moves[s.move].armor) {
			if (ar.frames.contains(s.move_frame)) {
				return false;
			}
		}
	}
	return true;
}

// #478: actor x drives into y, their pushboxes overlapping (closer than min_d).
// Only when x drives, the pair may hit (the sides, #586) and y is in x's
// path (ahead along x's facing, sideways offset under min_d); false otherwise,
// and separate_actors resolves the pair as before. Before the move's first
// active frame, or against a body that does not give way, x stops at contact
// along its own facing (no sideways slide). From it, y gives way along x's
// facing by exactly the overlap, and x keeps its whole step; if the world holds
// y back (a pillar, the ring), x takes the rest back along its facing. With
// "reeling": "drive_standing" (#486) a body reeling on its feet (RP_SLIDE)
// gives way from the move's first frame.
bool World::drive_pair(int x, int y, Real min_d) {
	ActorState &sx = state_.actors[x];
	ActorState &sy = state_.actors[y];
	if (!relation(x, y).hits || !(drive_step(x) > 0)) {
		return false;
	}
	const Real fx = sx.face_x;
	const Real fz = sx.face_z;
	const Real dx = sy.pos.x - sx.pos.x;
	const Real dz = sy.pos.z - sx.pos.z;
	const Real along = dx * fx + dz * fz;
	const Real perp = dz * fx - dx * fz; // along right = (-fz, fx)
	if (!(along > 0) || std::abs(perp) >= min_d) {
		return false; // side contact: radial, as before
	}
	const Real gap = std::sqrt(min_d * min_d - perp * perp) - along;
	const bool reeling = data_.kinds[sx.kind].travel_block.drive_standing && sy.react_phase == RP_SLIDE;
	if ((sx.move_frame >= first_hit_frame(data_.moves[sx.move]) || reeling) && gives_way(y)) {
		sy.pos.x += fx * gap;
		sy.pos.z += fz * gap;
		collide_world(y);
		const Real ex = sy.pos.x - sx.pos.x;
		const Real ez = sy.pos.z - sx.pos.z;
		const Real held = min_d - Real(1e-4);
		if (ex * ex + ez * ez < held * held) {
			const Real a2 = ex * fx + ez * fz;
			const Real p2 = ez * fx - ex * fz;
			if (std::abs(p2) < min_d) {
				const Real back = std::sqrt(min_d * min_d - p2 * p2) - a2;
				sx.pos.x -= fx * back;
				sx.pos.z -= fz * back;
				collide_world(x);
			}
		}
		return true;
	}
	sx.pos.x -= fx * gap;
	sx.pos.z -= fz * gap;
	collide_world(x);
	return true;
}

// #486: x lies in a knockdown (RP_DOWN) and y is a player whose kind's
// travel_block has "downed": {"pass": true}: the pair has no pushbox, as
// against a KO'd body, so the player steps over the lying body.
bool World::passes_over(int x, int y) const {
	const ActorState &sx = state_.actors[x];
	const ActorKindDef &ky = data_.kinds[state_.actors[y].kind];
	return sx.react_phase == RP_DOWN && ky.player && ky.travel_block.downed_pass;
}

// #486: x gets up (RP_GETUP) overlapping y, a player whose kind's travel_block
// passes over lying bodies (the player stood on it): x alone moves out along
// the line between the centres, by at most getup_push_m this tick, so the pair
// parts over the get-up instead of popping apart in one tick. False otherwise.
bool World::getup_pair(int x, int y, Real min_d) {
	ActorState &sx = state_.actors[x];
	const ActorState &sy = state_.actors[y];
	const ActorKindDef &ky = data_.kinds[sy.kind];
	if (sx.react_phase != RP_GETUP || !ky.player || !ky.travel_block.downed_pass) {
		return false;
	}
	Real dx = sx.pos.x - sy.pos.x;
	Real dz = sx.pos.z - sy.pos.z;
	Real d = std::sqrt(dx * dx + dz * dz);
	if (d < Real(1e-6)) {
		dx = 1;
		dz = 0;
		d = 1;
	}
	const Real push = std::min(min_d - d, ky.travel_block.getup_push_m);
	sx.pos.x += dx / d * push;
	sx.pos.z += dz / d * push;
	collide_world(x);
	return true;
}

// Pushbox separation in XZ for actors whose vertical extents overlap (an
// airborne target does not push the attacker under it). A player may step over
// a lying body and push one getting up under it out slowly (#486). A travelling
// attack stops at or drives a body in its path (drive_pair, #478). Otherwise an
// actor that moved this tick is pushed out alone, or both give way equally.
void World::separate_actors() {
	for (int i = 0; i < state_.actor_count; ++i) {
		for (int j = i + 1; j < state_.actor_count; ++j) {
			ActorState &a = state_.actors[i];
			ActorState &b = state_.actors[j];
			if (!a.active || !b.active || a.ko || b.ko || concealed(a) || concealed(b)) {
				continue; // a KO'd body (#208) or a hidden sleeper (#191) has no pushbox
			}
			if (!relation(i, j).blocks_body) {
				continue; // squadmates pass through each other (#586)
			}
			if (passes_over(i, j) || passes_over(j, i)) {
				continue;
			}
			// The XZ distance first (#596): most pairs are far apart, and it is cheaper than the ground's height.
			const ActorKindDef &ka = data_.kinds[a.kind];
			const ActorKindDef &kb = data_.kinds[b.kind];
			if (ka.structure || kb.structure) continue;
			Real dx = b.pos.x - a.pos.x;
			Real dz = b.pos.z - a.pos.z;
			const Real min_d = ka.push_radius + kb.push_radius;
			const Real d2 = dx * dx + dz * dz;
			if (d2 >= min_d * min_d) {
				continue;
			}
			const Real ay = a.pos.y + data_.arena.ground_at(a.pos.x, a.pos.z);
			const Real by = b.pos.y + data_.arena.ground_at(b.pos.x, b.pos.z);
			if (!(ay < by + kb.hurt_height && by < ay + ka.hurt_height)) {
				continue;
			}
			if (getup_pair(i, j, min_d) || getup_pair(j, i, min_d) || drive_pair(i, j, min_d) ||
					drive_pair(j, i, min_d)) {
				continue;
			}
			Real d = std::sqrt(d2);
			if (d < Real(1e-6)) {
				dx = 1;
				dz = 0;
				d = 1;
			}
			const Real nx = dx / d;
			const Real nz = dz / d;
			const Real push = min_d - d;
			Real wa = Real(0.5);
			Real wb = Real(0.5);
			if (a.moved && !b.moved) {
				wa = 1;
				wb = 0;
			} else if (b.moved && !a.moved) {
				wa = 0;
				wb = 1;
			}
			a.pos.x -= nx * push * wa;
			a.pos.z -= nz * push * wa;
			b.pos.x += nx * push * wb;
			b.pos.z += nz * push * wb;
			collide_world(i);
			collide_world(j);
		}
	}
}

// ---------------------------------------------------------------------------
// State and queries

uint64_t World::checksum() const {
	// State has no padding (see state.h), so hashing the bytes is well defined. The presentation-only
	// tail (last_combat_tick, #497) stays out: the same bytes as before it existed.
	return fnv1a(&state_, offsetof(State, last_combat_tick));
}

bool World::in_combat(int actor) const {
	if (!valid_actor(actor)) {
		return false;
	}
	const ActorState &s = state_.actors[actor];
	const int32_t last = state_.last_combat_tick[actor];
	const int window = data_.kinds[s.kind].combat_stance_ticks;
	// A level monster asleep or walking home is out of combat whatever its last hit (#497 Q17).
	if (s.ko || last <= 0 || window <= 0 || s.wake == WAKE_ASLEEP || s.wake == WAKE_HOME) {
		return false;
	}
	return std::max(state_.tick, uint64_t(last)) - uint64_t(last) < uint64_t(window); // mid-step: no unsigned wrap
}

void World::enter_combat(int actor, uint64_t t) {
	state_.last_combat_tick[actor] = static_cast<int32_t>(std::min<uint64_t>(t, INT32_MAX));
}

std::vector<Event> World::drain_events() {
	std::vector<Event> out;
	out.swap(events_);
	return out;
}

void World::emit(const Event &e) {
	if (e.type == EV_HIT && bots_def_.ally.enabled && bots_.ever) {
		bot_note_squad_hit(e);
	}
	note_event(e); // #1020's XP, then skills_v2 step 7's passive triggers (H1), in emit order; neither emits
	if (events_.size() >= kMaxQueuedEvents) {
		events_.erase(events_.begin(), events_.begin() + static_cast<long>(kMaxQueuedEvents / 2));
	}
	events_.push_back(e);
}

int World::phase(int actor) const {
	if (!valid_actor(actor)) {
		return PHASE_IDLE;
	}
	const ActorState &s = state_.actors[actor];
	switch (s.react_phase) {
		case RP_SLIDE:
			return PHASE_HITSTUN;
		case RP_AIR:
		case RP_KD_AIR:
			return PHASE_AIR;
		case RP_DOWN:
			return PHASE_DOWN;
		case RP_GETUP:
			return PHASE_GETUP;
		default:
			break;
	}
	if (s.move >= 0) {
		const MoveDef &md = data_.moves[s.move];
		if (s.charging) {
			return PHASE_CHARGE;
		}
		if (s.move_frame <= md.startup) {
			return PHASE_STARTUP;
		}
		if (md.jump.enabled && s.move_frame <= md.last_active()) {
			return PHASE_JUMP;
		}
		if (s.move_frame <= md.startup + md.active) {
			return PHASE_ACTIVE;
		}
		return PHASE_RECOVERY;
	}
	return s.walking ? PHASE_WALK : PHASE_IDLE;
}

MoveMask World::open_cancels(int actor) const {
	return valid_actor(actor) ? allowed_now(actor) : 0;
}

int World::charge_level_now(int actor) const {
	if (!valid_actor(actor)) {
		return 0;
	}
	const ActorState &s = state_.actors[actor];
	if (s.move < 0 || !data_.moves[s.move].charge.enabled) {
		return 0;
	}
	if (s.charge_released) {
		return s.charge_level;
	}
	const ChargeDef &c = data_.moves[s.move].charge;
	int level = 0;
	for (size_t k = 0; k < c.levels.size(); ++k) {
		if (s.charge_frames >= c.levels[k].hold_frames) {
			level = static_cast<int>(k);
		}
	}
	return level;
}

bool World::hidden(int actor) const {
	return valid_actor(actor) && !state_.actors[actor].ko && concealed(state_.actors[actor]);
}

bool World::invulnerable(int actor) const {
	if (!valid_actor(actor)) {
		return false;
	}
	const ActorState &s = state_.actors[actor];
	return s.move >= 0 && data_.moves[s.move].invulnerable.contains(s.move_frame);
}

} // namespace combat
