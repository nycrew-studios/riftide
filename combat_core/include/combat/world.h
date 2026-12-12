// combat_core: the deterministic 60 Hz combat simulation.
// Rules (plan section 2.2): no Godot headers, no engine physics, no wall-clock
// time, fixed iteration order, POD state that can be copied for snapshots,
// floats behind the Real typedef and compiled with -ffp-contract=off.
//
// Tick order (plan section 3), once per World::step():
//   0a. world commands stamped with this tick, in push order (#589: a spawn)
//   0b. each actor's loadout inputs stamped with this tick (#591: set_locks, set_belt)
//   0. the level's monsters wake and leash (#191: actors from spawn_level(), in
//      id order, from last tick's positions); then brains (#212): each live
//      actor whose kind has a brain, in id order, decides from last tick's state
//      and writes this tick's input (brain.cpp; paths round rock, paths.cpp, #194)
//   1. inputs stamped with this tick: continuous input, commands into buffers
//   2. per actor in id order: KO'd -> count toward the respawn (#208); frozen ->
//      decrement and skip; KO'd -> only its death reaction and arena collision,
//      then, settled for death.settle_frames, it becomes a body and despawns (#589);
//      timers; reaction or move frame (charge hold); buffer consumption (cancels,
//      starts, chord upgrades), else a held light's repeat (#157); walking; root
//      motion or a jump's flight; buffer ageing; level collision (level.cpp)
//   3. actor separation, then hits gathered against pre-hit state (none through
//      rock, #187) and applied in order (damage, reaction, hit-stop, knockback,
//      juggle, stats, contribution and the haul a KO pays, #198, events); a raised
//      guard in front of the target takes a hit first (#492: block or break; no parry, P2a)
//   3b. move effects (v1, hazards.cpp): live hazards count down and burst on the
//      players in reach; then each actor whose move frame advanced spawns its
//      move's hazards for that frame
//   3c. projectiles (#593, projectiles.cpp): each live one, in slot order, flies one tick and meets rock, the
//      ground or an actor along its path; then each actor whose move frame advanced spawns its move's
//      projectiles for that frame, along its aim (in_aim_yaw, in_pitch) as it is on this tick
//   4. in a descent (a level with an exit, #198): whether it ended this tick,
//      cleared, fell or left. After it ends, steps 0 and 1 send and apply nothing.
//   5. the raid (#601, raid.h): items (items.cpp), seams (seams.cpp), then the raid itself (raid.cpp), each on the
//      raid actions stamped with this tick in push order; then those actions are dropped. Only RaidState changes,
//      but for the timer (#605): on raid_tick_end every live player still inside is KO'd, as a hit KOs. In a raid
//      level a player's KO is its death: it never respawns, and settles into a body holding what it carried.
//      Between the seams and the raid's own step, downed and revive (#836, downed.cpp): revives, their channels,
//      the bleed and squad-out; a squad player at 0 health goes down (take_damage) instead of dying while a
//      squadmate stands.
#pragma once

#include "combat/archer.h"
#include "combat/bot_kit.h"
#include "combat/bots.h"
#include "combat/command.h"
#include "combat/defs.h"
#include "combat/events.h"
#include "combat/geometry.h"
#include "combat/monster_drops.h"
#include "combat/objectives.h"
#include "combat/passives.h"
#include "combat/progression.h"
#include "combat/raid.h"
#include "combat/search.h"
#include "combat/skill_bar.h"
#include "combat/stacks.h" // #1353
#include "combat/state.h"
#include "combat/status.h" // skills_v2 step 7
#include "combat/traversal.h"
#include "combat/types.h"

#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace combat {

// A hit or hurt shape in world space, for gizmos and tests.
struct WorldShape {
	Shape shape = Shape::Capsule;
	Vec3 a;
	Vec3 b;
	Real radius = 0; // an arc's outer radius
	int group = 0;
	bool active = false; // hitbox: inside its frames; hurtbox: vulnerable
	// Arc only (#25): a..b is the actor's vertical axis from the band's bottom to
	// its top; the ring sector runs from `inner` to `radius`, from angle_from to
	// angle_to (degrees from `forward`, positive to the right). edge_from and
	// edge_to are the edges' local [right, 0, forward] unit directions.
	Real inner = 0;
	Real angle_from = 0;
	Real angle_to = 0;
	Vec3 forward;
	Vec3 edge_from;
	Vec3 edge_to;
};

// Whether a hitbox touches a hurtbox (a vertical capsule): the test resolve_hits
// makes, for gizmos and tests.
bool shapes_overlap(const WorldShape &hit, const WorldShape &hurt);

// A world command (#589): a tick-stamped input that belongs to no actor, recorded with the raid (a replay
// script's "world" list). The dungeon director's vocabulary, and the raid server's.
enum WorldCommandType : int32_t {
	WCMD_SPAWN = 0,   // a level monster at any tick (WorldSpawn)
	WCMD_DESPAWN = 1, // #674: World::despawn(actor) at its tick, a raid player's quit (#605); a slot not live: nothing
	WCMD_COUNT
};

// A level-monster spawn as a world command: kind (not a player kind), place and facing, team (0 the Dungeon, up to
// kMaxSquad), hp_mult as LevelSpawnDef's, damage_mult into ActorState::damage_permille, its pack (group) and home
// room (-1: the room at x, z), and LEVEL_* flags. It wakes at once at the nearest actor it may target unless
// LEVEL_HIDDEN; it never respawns.
struct WorldSpawn {
	std::string kind;
	Real x = 0;
	Real z = 0;
	Real yaw_deg = 0;
	int team = 0;
	Real hp_mult = 1;
	Real damage_mult = 1;
	int group = 0;
	int room = -1;
	int flags = 0;
	// The slot and generation the authority placed it in (culling hardening): -1 = the lowest free slot and the
	// slot's next generation, as offline. A culled client's world lacks the actors it cannot see, so its lowest free
	// slot is not the server's; the server's record names both, and whatever the client held there gives way.
	int slot = -1;
	int generation = -1;
};

struct WorldCommand {
	int type = WCMD_SPAWN;
	WorldSpawn spawn; // WCMD_SPAWN
	int actor = -1;   // WCMD_DESPAWN: the actor that leaves, in [0, kMaxActors)
};

// Where World::spawn puts an actor instead of its kind's spawn point (#674): a raid's spawn spots. A respawn still
// goes to the spawn point.
struct SpawnSpot {
	Real x = 0;
	Real z = 0;
	Real yaw_deg = 0;
};

// World commands pending at once (#589): a push with every entry taken is refused.
constexpr int kWorldCommandRing = 64;

struct ItemMetaOverride {
	uint8_t rarity = 0;            // 0=ItemDef default, else 1..5
	uint8_t lives_remaining = 0;   // 0..4 (when max_lives > 0)
	uint8_t max_lives = 0;         // 0=ItemDef default, else 3..4
	uint8_t mythic_passive_id = 0; // 0..3
	uint8_t perks[3] = {};         // 0=empty, 1..10
	uint8_t extracted = 0;         // 1 if Vault item preserves Extracted flag
};

// What an actor brings into the raid (#591): its gear's numbers, its skills and its belt. World::spawn puts it into
// the ActorState fields of the same names, and a respawn keeps it. The defaults are an actor without one.
struct Loadout {
	int32_t damage_permille = 1000; // every hit it lands, per mille (the blade: 1200)
	int32_t armour_permille = 1000; // every hit it takes, after the guard, per mille (800 takes 80 of 100)
	int32_t max_hp = 0;             // 0 = the kind's max_hp
	MoveMask locked = 0;            // retired in Epic 12: ignored for progression locks (all fixed MOBA kits unlocked at Lv1)
	int32_t belt[kBeltSlots] = {};  // counts per belt slot (slot 0..3: Tactical Belt counts)
	// The items it carries in (#602): item def ids (ItemsDef::items), -1 = none. A player lands with them in its
	// raid slots, unmarked and owned by its player slot (raid.h, ItemRef). Worn in WornSlot order; the bag from slot 0.
	int32_t worn[kWornSlots] = {-1, -1, -1, -1, -1, -1, -1, -1, -1};
	int32_t bag[kMaxBagSlots] = {-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1,
			-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1,
			-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1};
	int32_t body = BODY_FEMALE; // #874: the player's DelverBody (raid.h), kept in RaidState::player_body
	// #1353: how many of bag[b] / worn[w] the slot holds, a stack; 0 and 1 are one. At most its item's stack (items.json).
	int32_t bag_count[kMaxBagSlots] = {};
	int32_t worn_count[kWornSlots] = {};
	// #1994: the instance id of each item it brings (the save's; 0 none), worn and bag as above.
	uint32_t worn_uid[kWornSlots] = {};
	uint32_t bag_uid[kMaxBagSlots] = {};
	ItemMetaOverride worn_meta[kWornSlots] = {};
	ItemMetaOverride bag_meta[kMaxBagSlots] = {};
	bool has_skill_bar = false; // #1437: explicit skill bar (Q, E, R, then 2 empty slots; -1 = unbound)
	int32_t skill_bar[kSkillBarSlots] = {-1, -1, -1, -1, -1};
	// skills_v2 step 7 (passives.h): retained for API compatibility; Epic 12 locks Fixed MOBA Kits at Level 1.
	bool has_passives = false;
	int32_t passive_count = 0;
	int32_t passives[kMaxPassiveNodes] = {};
	int32_t ward_tier = 0; // SPEC-0031. Zero preserves the recording's original death XP rule.
};
static_assert(kWornSlots == 9 && kMaxBagSlots == 50, "Loadout::worn and Loadout::bag list one -1 per slot");

// An actor's locked moves (#591, ActorState::skill_locked: kMoveMaskWords words, low first).
inline MoveMask skill_locked(const ActorState &s) { return mask_from_words(s.skill_locked); }

inline void set_skill_locked(ActorState &s, MoveMask m) { mask_to_words(m, s.skill_locked); }

class World {
public:
	World();

	// Data (poses/ JSON text). Names link lazily on the next spawn() or step().
	bool load_moves(std::string_view json, std::string &err);
	bool load_reactions(std::string_view json, std::string &err);
	bool load_actors(std::string_view json, std::string &err);
	// poses/balance.json's text (#2078), kept by load_pose_texts once the texts it put the numbers into are loaded:
	// load_moves, load_reactions and load_actors then put the same numbers into a file loaded on its own (a test's
	// edited copy, one file reloaded). "" (the default, and while load_pose_texts loads) leaves a text as given.
	void set_balance(std::string text) { balance_ = std::move(text); }
	bool load_arena(std::string_view json, std::string &err);
	// poses/dungeon/rules.json (#191): the leash; spawn_level() needs it.
	bool load_rules(std::string_view json, std::string &err);
	// poses/sides.json (#586): the relation table; without it, today's rules (SidesDef's defaults).
	bool load_sides(std::string_view json, std::string &err);
	bool ensure_linked(std::string &err);
	const GameData &data() const { return data_; }
	const std::string &last_error() const { return last_error_; }

	// Adds an actor of a kind from actors.json at its spawn point; returns the
	// actor id or -1 (unknown kind, data not linked, every slot live, or a
	// player kind with all kMaxPlayers player slots taken, #585, or a team
	// outside [-1, kMaxSquad]). team (#586): 0 the Dungeon, 1 to kMaxSquad a
	// squad; -1 the kind's default, player kinds 1 and every other kind 0.
	// The slot is the lowest free one (#589): a slot freed by despawn() is
	// reused with its generation bumped, else the next above actor_count.
	// The loadout (#591) sets its damage, armour, max_hp, locks and belt; -1
	// also for a permille or a belt count below 0 or a max_hp below 0.
	// Its items (#602) fill a player's raid slots (worn and bag; empty where
	// it names none); -1 for an unknown item, a worn item in the wrong slot, a
	// bag item past raid.json's bag_slots, or items before the raid's data.
	// at (#674): the spot and facing instead of the spawn point; -1 for a spot
	// that is not finite or is inside rock, as a world spawn is refused.
	// Event spawn.
	int spawn(std::string_view kind, int team = -1, const Loadout &loadout = Loadout{},
			const std::optional<SpawnSpot> &at = std::nullopt);
	// Adds every monster the level lists (#191, the level's "spawns"), in file
	// order, asleep at its own spot, on team 0 (the Dungeon); call it after
	// spawning the players. Level monsters never respawn, whatever their kind's death.respawn_frames.
	// Returns how many it added, or -1 (and adds none): data not linked, no
	// rules loaded, an unknown or player kind, or too few free slots. Each takes the
	// lowest free slot, as spawn() does.
	int spawn_level();
	// Frees a live actor's slot (#589): its pending inputs and hazards are cleared, and every reference to it is
	// dropped (brains' targets, leash targets, hazards aimed at it, other actors' hit and evade masks, the
	// contribution a player slot gave). Event despawn. False for a slot that is not live.
	// A player still inside a raid (#605) that leaves this way has quit, and quitting counts as dying: it is KO'd
	// (event ko, no attacker), its items move to its held record and it becomes a body at once (event body).
	// Online it is never called directly: the server records a quit as a WCMD_DESPAWN world command (#674).
	bool despawn(int actor);
	// A world command for tick `tick`, in (tick(), tick() + kInputRing), as inputs are; applied at the start of that
	// tick before the brains, in push order. False outside the window, with all kWorldCommandRing entries taken,
	// or for an unknown type. A spawn that cannot happen is refused when it applies (event spawn_refused).
	bool push_world_command(uint64_t tick, const WorldCommand &cmd);
	// Where the last stepped tick's world spawns landed, in apply order: `index` is the spawn's place among that
	// tick's world commands (as spawn_refused's), then its slot and generation. The server stamps them on its records.
	struct SpawnPlacement {
		int index = 0;
		int slot = -1;
		int generation = 0;
	};
	const std::vector<SpawnPlacement> &spawn_placements() const { return spawn_placements_; }
	// The seed every actor's rng mixes with its id (#208; default 0), and the raid's chest rolls. Reseeds the
	// live actors and every later spawn. A replay script's "seed" sets it before any spawn (#674); the game uses 0.
	// It is not in the snapshot: a world that restores one sets the same seed first (the raid sends it at join).
	void set_seed(uint32_t seed);
	// Drops every pending input, world command and raid action (#674): a world about to restore() a snapshot
	// clears what it queued for ticks the snapshot already holds. restore and raid_restore keep pending ones.
	void clear_pending();

	// Inputs are stamped with the tick that consumes them, which must lie in
	// (tick(), tick() + kInputRing). Returns false otherwise. A later
	// set_move_input for the same tick replaces the earlier one. camera_pitch (#593): radians, 0 level, positive
	// up, clamped to +-kMaxPitch; with the aim yaw, the aim of a projectile and of a ground-aimed hazard (#594).
	// aim_yaw (#1067), when has_aim_yaw: the aim's yaw (projectiles, ground-aimed hazards, facing "aim"), apart from
	// camera_yaw (movement, the movement keys' facing, melee); without it the aim yaw is camera_yaw.
	bool set_move_input(int actor, uint64_t tick, Real move_x, Real move_z, Real camera_yaw, Real camera_pitch = 0,
			Real aim_yaw = 0, bool has_aim_yaw = false);
	bool set_order_input(int actor, uint64_t tick, int target, bool has_point, Real x, Real z);
	bool push_command(int actor, uint64_t tick, int command);
	// Debug input: start a reaction as if hit (no damage, no hit-stop).
	bool push_forced_reaction(int actor, uint64_t tick, int reaction);
	// The loadout's live half (#591), stamped like the inputs and applied at the start of that tick, before the
	// brains, also to a KO'd actor and after a descent's end: set_locks replaces the actor's whole locked mask (a
	// skill learned mid-raid); set_belt sets one slot's count (count >= 0, slot in [0, kBeltSlots)).
	bool set_locks(int actor, uint64_t tick, MoveMask locked);
	bool set_belt(int actor, uint64_t tick, int slot, int count);
	bool set_skill_bar(int actor, uint64_t tick, const int32_t (&bar)[kSkillBarSlots]);
	bool check_skill_bar(int kind, const int32_t (&bar)[kSkillBarSlots], std::string &err) const;
	bool is_bindable_skill(int kind, int move) const;
	bool skill_bar_active(int actor) const;
	void actor_command_moves(int actor, int cmd, std::vector<std::string> &out) const;
	// The held-skill bit (HELD_SKILL or 0) a press of cmd sets (P3a, skill_bar.cpp): Q always; E or R when the move it
	// starts holds a charge on its key (hold_on_skill). The reader sends SKILL_RELEASE on that key's release.
	int32_t skill_hold_bits(int actor, int cmd) const;

	// The passive module (skills_v2 step 7, passives.h; passives_data.cpp loads, passives.cpp runs). load_passives
	// takes classes.json, skills/rules.json and the class files by name in skills/ ("swordmaster.json"); after the
	// moves link (load_pose_texts calls it last). load_passive_tree replaces one kind's table with a test tree (the
	// scripts' "skill_tree"). Both refuse with err naming the file and node, keeping the data they had.
	bool load_passives(std::string_view classes_json, std::string_view rules_json,
			const std::map<std::string, std::string> &trees, std::string &err);
	bool load_passive_tree(std::string_view kind, std::string_view file, std::string_view text, std::string &err);
	const PassiveData &passive_data() const { return passive_data_; }
	// A node id's index in kind's table, -1 when the kind has none or the table no such node.
	int passive_node(int kind, std::string_view id) const;
	// Spawn's refusals for a loadout's learned set (has_passives); true without one.
	bool check_passives(int kind, const Loadout &loadout, std::string &err) const;
	// The cooldown a start of move gives actor now (H3): the move's cooldown_frames under its passives.
	int cooldown_frames_of(int actor, int move) const;
	// A counter's stacks (0 for none), for the HUD.
	int passive_stacks(int actor, int counter) const;
	uint64_t passives_checksum() const;
	uint64_t fold_passives(uint64_t seed) const;
	const StatusState &status_state() const { return statuses_; }
	void status_restore(const StatusState &s) { statuses_ = s; }
	Real hazard_radius(const HazardState &hazard) const;
	const PassiveState &passives_state() const { return passives_; }
	void passives_restore(const PassiveState &s) { passives_ = s; }

	// One tick. While the data does not link (a bad reload) and actors exist,
	// returns false and does nothing: the tick stays, pending inputs stay queued
	// for it, and the reason is in last_error() (#146). A world without actors
	// always ticks.
	bool step();

	uint64_t tick() const { return state_.tick; }
	const State &state() const { return state_; }
	State snapshot() const { return state_; }
	void restore(const State &s) { state_ = s; }
	uint64_t checksum() const;
	// SPEC-0002 (regen.cpp): the heal over time an actor's drink committed, its health still to come and ticks left;
	// false (both 0) when it has none.
	bool regen_left(int actor, int32_t &hp_left, int32_t &ticks_left) const;

	const std::vector<Event> &events() const { return events_; }
	std::vector<Event> drain_events();

	// Presentation queries; they never change state.
	bool valid_actor(int actor) const;
	// The sides table's row for two valid actors' teams (#586): the only place a rule maps a pair to one.
	const RelationDef &relation(int a, int b) const;
	int phase(int actor) const;
	MoveMask open_cancels(int actor) const; // moves a command could start right now
	int charge_level_now(int actor) const;  // level a release now would lock
	bool invulnerable(int actor) const;
	// A hidden level monster still asleep (#191): no hurtbox, no pushbox, not drawn.
	bool hidden(int actor) const;
	// The combat stance (#497): within the kind's combat_stance_ticks (poses/actors.json) of the actor's last
	// attack or block start, or hit dealt, taken or blocked; never while KO'd, asleep or walking home, and
	// never for a kind without the field. Presentation picks the relaxed or the ready stance from it.
	bool in_combat(int actor) const;
	void hitboxes(int actor, std::vector<WorldShape> &out) const;
	WorldShape hurtbox(int actor) const;
	// Whether `move`, started now by `actor` where it stands and faces, would touch another actor's hurtbox
	// (its radius widened by `slack`) on any of the move's active frames, each from where the move's own root
	// motion has carried the actor by then (#134, #532: the HUD crosshair's red). Every other actor with health
	// the sides let it hit (#586) counts, dodging or asleep, but not a hidden sleeper (#191) or a body getting
	// up unhittable (#587, #638); no steering, carry, rock or target movement meanwhile.
	bool would_hit(int actor, int move, Real slack) const;
	// The level's room (#187) whose box holds world point (x, z): the first in
	// file order, edges included; -1 for none.
	int room_at(Real x, Real z) const;
	// The level's ground height at world point (x, z) (ArenaDef::ground_at): actors stand at pos.y above it.
	Real ground_at(Real x, Real z) const;
	// Whether a ball of radius r flies clear from world point (x0, y0, z0) to (x1, y1, z1) (world heights, as
	// projectiles fly): the rock and ground test of a projectile's flight (sight.cpp, #1068). False with `blocked`
	// set to the first point the ball's centre stops at. Read-only: no state changes, no checksum moves.
	bool line_clear(Real x0, Real y0, Real z0, Real x1, Real y1, Real z1, Real r, Vec3 &blocked) const;
	// Phase 1 Epic 12 LOS check including Smoke Vial clouds: returns false with `blocked` at entry if occluded.
	bool sight_clear_with_gadgets(Real x0, Real y0, Real z0, Real x1, Real y1, Real z1, Real r, Vec3 &blocked) const;
	// Returns true when `target_actor` is inside an active Vision Flare thrown by `observer_team` unobstructed by terrain walls.
	bool actor_revealed_by_flare(int observer_team, int target_actor) const;
	// SPEC-0022 AC-3. Current sight for this viewer only, independent of network interest.
	bool signal_sight(int viewer, int target) const;
	// Ticks until EV_REACTION_END if nothing interrupts the current reaction, including hit-stop and get-up.
	// Returns zero for an inactive reaction, a downed player or a KO.
	int reaction_ticks_left(int actor) const;
	// Returns true if world position (x, y, z) lies inside any active Smoke Vial cylinder.
	bool in_smoke_cloud(Real x, Real y, Real z) const;
	const GadgetZone *gadget_zones() const { return raid_.gadgets; }
	// Phase 1 Epic 12: applies death-only -1 life durability to equipped durable gear, shatters 0-life items into scrap_gold.
	int32_t apply_death_durability(int player_slot, int actor, uint64_t t);

	// The raid (#601, raid.h): its data, its own state beside State with its own checksum, and its input.
	// poses/items.json and poses/raid.json: each load rebuilds the raid's data (build_raid_data, with the level's
	// "raid" block from load_arena) and keeps the old data on a failure. The raid's data never touches GameData.
	bool load_items(std::string_view json, std::string &err);
	bool load_raid(std::string_view json, std::string &err);
	// The override file over both (#623, offline sessions only): {"raid": {...}, "items": {...}}, the keys of
	// raid_tunables(); "" clears it. Its text is recorded in a replay (the script's "tuning").
	bool load_raid_overrides(std::string_view json, std::string &err);
	// Replace both sources and the override atomically; a failed reload preserves all prior raid data (#666).
	bool reload_raid(std::string_view items, std::string_view raid, std::string_view overrides, std::string &err);
	const RaidData &raid_data() const { return raid_data_; }
	// Every number of the raid with its key, the value in effect and the default from poses/ (#623).
	const std::vector<RaidTunable> &raid_tunables() const { return raid_data_.tunables; }
	// A raid action for `actor` at tick `tick`, in (tick(), tick() + kInputRing) as inputs are. False outside the
	// window, with all kRaidActionRing entries taken, for an actor id out of range, an unknown op, or a place, slot
	// or seam out of the layout. Recorded and dropped after its tick; no rule acts on it yet (#602 to #605).
	bool push_raid_action(uint64_t tick, int actor, const RaidAction &action);
	// The raid's own state (#601): copied apart from State, hashed apart from checksum(), so no combat checksum
	// moves for it.
	const RaidState &raid_state() const { return raid_; }
	RaidState raid_snapshot() const { return raid_; }
	void raid_restore(const RaidState &s) { raid_ = s; }
	uint64_t raid_checksum() const;
	// What a player slot takes home (#605): its worn then bag items, in held's order, as they were on its extract
	// tick when it extracted; none (every def -1) when it died or timed out, or is still inside. False for a slot
	// out of range.
	// #1796: on a Run Through (run_through) every home item comes with its found-in-raid mark cleared.
	bool raid_result(int player_slot, ItemRef (&home)[kHeldSlots]) const;
	// Why a player slot's extraction was a Run Through (RunThrough): RUN_THROUGH_NONE unless it extracted.
	int run_through(int player_slot) const;

	// Downed and revive (#836, downed.h): its own state beside RaidState, folded into raid_checksum() once a player
	// has gone down; snapshot and restored with the raid's (#674).
	const DownState &down_state() const { return down_; }
	DownState down_snapshot() const { return down_; }
	void down_restore(const DownState &s) { down_ = s; }
	// Whether the actor is a live player that is down (#836).
	bool is_down(int actor) const;
	// SPEC-0003 AC-11. A negative result permits a revive or finisher in the current state.
	int down_action_refusal(int actor, int target, int op) const;
	int revive_duration_ticks(int slot) const; // SPEC-0003: total for an active revive, 0 otherwise

	// Monster drops (#928, monster_drops.h): its own state beside RaidState, folded into raid_checksum() once a monster
	// body has held an item. The drop tables in effect are drops_data().
	const DropsState &drops_state() const { return drops_; }
	DropsState drops_snapshot() const { return drops_; }
	void drops_restore(const DropsState &s) { drops_ = s; }
	const DropsDef &drops_data() const { return drops_def_; }
	// The items a monster's body (body:n) holds, kDropSlots of them, or nullptr: no such body, a player's, or one not
	// rolled yet. What the view lists and a take takes from.
	const ItemRef *monster_loot(int body) const;

	// Bot players (#1014, bots.h): its own state beside RaidState, folded into raid_checksum() once a bot has been
	// set. set_bot makes a live player actor (any player kind) a bot of a BotLevel from tick() + 1 on, until its actor
	// leaves; false for a non-player, a KO'd or bad actor, a bad level, or before raid.json's bots block loaded.
	bool set_bot(int actor, int level);
	bool is_bot(int actor) const;
	// #1193 (bot_kit.h): the bot's kit from raid.json's bots.kits for its kind, in place of what it held, before the
	// first tick; false (with last_error()) for an actor that is not a bot in a raid level, a kind with no kit, or later.
	bool give_bot_kit(int actor);
	const BotKitsDef &bot_kits() const { return bot_kits_; }
	const BotsState &bots_state() const { return bots_; }
	BotsState bots_snapshot() const { return bots_; }
	void bots_restore(const BotsState &s) { bots_ = s; }
	const BotsDef &bots_data() const { return bots_def_; }
	// Server-driven bots (culling hardening, bots_external.cpp). With it on, step() runs no bot brain: a bot moves
	// only by the inputs pushed for it, like a remote player. The server, whose world sees everything, calls
	// think_bots() before each step to run the brains for tick() + 1 and gets each standing bot's input back,
	// taken out of the pending inputs so it can push them again as records (quantised) that every client replays.
	// A culled client never runs a brain that would read the world it cannot see. Not state: set it on every world.
	struct BotInput {
		int actor = -1;
		int order_target = -1;
		CastAim cursor{};
		Real move_x = 0;
		Real move_z = 0;
		Real yaw = 0;
		Real pitch = 0;
		bool has_aim_yaw = false;
		Real aim_yaw = 0;
		uint32_t commands = 0;
		bool has_raid_action = false; // the first raid action the brain chose this tick; it is not pushed
		RaidAction raid_action;
	};
	void set_bots_external(bool on) { bots_external_ = on; }
	bool bots_external() const { return bots_external_; }
	void think_bots(std::vector<BotInput> &out);
	// Progression (#1020, progression.h): poses/progression.json, the floor that turns counting on (before tick 1; false
	// with err without the data or after it), the counts, and a player slot's XP for its result.
	bool load_progression(std::string_view json, std::string &err);
	bool set_xp_floor(std::string_view floor, std::string &err);
	const ProgressionDef &progression_data() const { return progression_def_; }
	const ProgressionState &progression_state() const { return progress_; }
	ProgressionState progression_snapshot() const { return progress_; }
	void progression_restore(const ProgressionState &s) { progress_ = s; }
	XpResult xp_result(int player_slot) const;
	// Searching (#1010, search.h): its own state beside RaidState, folded into raid_checksum() once a player has opened a
	// place. search_revealed: whether a player slot sees the item in a place's slot (a pile's always; out of range
	// never). The scan numbers in effect are search_data().
	const SearchState &search_state() const { return search_; }
	SearchState search_snapshot() const { return search_; }
	void search_restore(const SearchState &s) { search_ = s; }
	const SearchDef &search_data() const { return search_def_; }
	bool search_revealed(int player_slot, int place, int index, int slot) const;
	// The Weeping Falls objectives (#1209, objectives.h): their own state beside RaidState, folded into raid_checksum()
	// while on (a level with an objectives block). The numbers in effect are objectives_data(); the level's places,
	// hold, ward, sigils, doors and chasms objectives_level().
	const ObjectivesState &objectives_state() const { return objectives_; }
	ObjectivesState objectives_snapshot() const { return objectives_; }
	void objectives_restore(const ObjectivesState &s) { objectives_ = s; }
	uint64_t objectives_checksum() const;
	const ObjectivesDef &objectives_data() const { return objectives_def_; }
	const ObjectivesLevelDef &objectives_level() const { return objectives_level_; }
	bool has_bell_sigil(int slot) const { return slot >= 0 && slot < kMaxPlayers && carried_sigil(slot) >= 0; }

	static const char *version();
	// Opt-in travel/checkpoint contract (#721); input applies at its sim tick, never in the client.
	bool load_traversal(std::string_view json, std::string &err);
	uint64_t traversal_checksum() const;
	const TraversalState &traversal_state() const { return traversal_; }
	bool traversal_restore(const TraversalState &snapshot);
	const TraversalDef &traversal_data() const { return traversal_def_; }
	// Storeys (#739, storeys.cpp): the traversal config's "storeys". Folded into traversal_checksum() when set.
	const StoreyState &storey_state() const { return storeys_; }
	bool storey_restore(const StoreyState &snapshot);
	// The pill (#terrain M2, pill.cpp): the traversal config's "pill". Folded into traversal_checksum() when set.
	const PillState &pill_state() const { return pill_; }
	// Wandering monsters (terrain M32, wander.cpp): folded into raid_checksum() from the first tick one wanders.
	const WanderState &wander_state() const { return wander_; }
	void wander_restore(const WanderState &s) { wander_ = s; }

	uint64_t archer_checksum() const;
	const ArcherState &archer_state() const { return archer_; }
	bool archer_restore(const ArcherState &snapshot);
	int archer_speed_permille(int actor) const;
	// #1334 (weight.cpp): carry's per mille of a raid player's ordinary movement (walk, or run and sprint) and of its
	// stamina recovery; 1000 outside a raid.
	int carry_speed_permille(int actor) const;
	int carry_regen_permille(int actor) const;
	// #1338 (gear_tiers.cpp): the per mille of a blocked hit's stamina cost a raid player pays, 1000 less the guard of
	// the shield in the secondary slot; 1000 outside a raid.
	int guard_cost_permille(int actor) const;
	// #1336 (gear_tiers.cpp): the gear power a hit of `move` by `actor` takes: its damage_permille, but in a raid only
	// when the move scales with what the weapon in hand powers (1000 otherwise).
	int power_permille(int actor, int move) const;
	// #1337 (gear_tiers.cpp): an actor's pools under its accessories (the kind's, outside a raid or without any):
	// max stamina, stamina regen a second (before #1334's bulk), max mana and mana regen a second.
	Real stamina_max_of(int actor) const;
	Real stamina_regen_of(int actor) const;
	Real mana_max_of(int actor) const;
	Real mana_regen_of(int actor) const;
	// raid_stats' part (#1337): max_hp gains its accessories' health (raid_.hp_bonus), and health, stamina and mana
	// clamp to their pools' new maxima; a larger pool keeps the current value.
	void accessory_pools(int actor);
	int archer_sight_permille(int actor) const;
	uint64_t skill_bar_checksum() const;
	const SkillBarState &skill_bar_state() const { return skill_bar_; }
	SkillBarState skill_bar_snapshot() const { return skill_bar_; }
	void skill_bar_restore(const SkillBarState &s) { skill_bar_ = s; }

private:
	struct PendingInput {
		uint64_t tick = UINT64_MAX;
		bool has_move = false;
		Real move_x = 0;
		Real move_z = 0;
		Real yaw = 0;
		Real pitch = 0; // #593
		bool has_aim_yaw = false; // #1067: else the aim's yaw is `yaw`
		Real aim_yaw = 0;
		bool has_order = false;
		int order_target = -1;
		bool basic_ready = false;
		CastAim cursor;
		uint32_t commands = 0;
		int forced_reaction = -1;
		int forced_move = -1; // a brain phase's transition move (v1): starts this tick, the actor being free
		bool has_locks = false; // #591: set_locks and set_belt for this tick
		MoveMask locks = 0;
		uint32_t belt_set = 0; // a bit per slot in belt
		int32_t belt[kBeltSlots] = {};
	};

	struct PendingSkillBar {
		uint64_t tick = UINT64_MAX;
		int actor = -1;
		int32_t moves[kSkillBarSlots] = {-1, -1, -1, -1, -1};
	};
	static constexpr int kPendingSkillBars = 16;

	// A hit gathered by resolve_hits before any hit applies (hits.cpp).
	struct PendingHit {
		int attacker;
		int target;
		int move;
		int charge_level;
		int frame;  // captured at gather time: a trade can reset the attacker before its hit applies
		int held;
		bool bonus; // the target was in the move's target_bonus reaction when the hit was gathered
		int hitbox_reaction; // the hitbox's own reaction (#440), -1 = the move's or the charge level's
		HitPre pre; // skills_v2 step 7 (H10): the target before this tick's hits, for passive conditions
	};

	// A world command waiting for its tick (#589): tick UINT64_MAX = a free entry; seq keeps push order.
	struct PendingWorldCommand {
		uint64_t tick = UINT64_MAX;
		uint64_t seq = 0;
		WorldCommand cmd;
	};

	// A raid action waiting for its tick (#601): tick UINT64_MAX = a free entry; seq keeps push order.
	struct PendingRaidAction {
		uint64_t tick = UINT64_MAX;
		uint64_t seq = 0;
		int actor = -1;
		RaidAction action;
	};

	PendingInput *pending_for(int actor, uint64_t tick);
	// Spawn and despawn (#589, world.cpp): the lowest free slot (-1: none), a fresh actor placed in it (its
	// generation bumped on reuse; event spawn), the slot freed at tick t, the world commands of tick t, a world
	// spawn, and a settled KO'd actor turned into a body.
	int free_slot() const;
	int free_slots() const;
	int place_actor(int slot, const ActorState &s, uint64_t t, int generation = -1);
	void despawn_at(int i, uint64_t t);
	bool despawn_actor(int actor, uint64_t t); // despawn() at tick t (#674: a WCMD_DESPAWN applies at its tick)
	void apply_world_commands(uint64_t t);
	void world_spawn(const WorldSpawn &ws, int index, uint64_t t);
	bool settled(const ActorState &s) const;
	void become_body(int i, uint64_t t);
	// The nearest live actor a fresh world spawn may target (#589, brain.cpp; ties: the lower id), or -1.
	int nearest_target(int actor) const;
	// The monster brain (#212, brain.cpp).
	void run_brains(uint64_t t);
	// The level's monsters (#191, brain.cpp): sleeping ones wake with their group,
	// awake ones give up and go home.
	void wake_and_leash(uint64_t t);
	int waking_player(int actor) const;
	bool sees(int actor, int target) const; // the leash's line of sight (#1275)
	bool camo_hides(int watcher, int target, Real sight_m) const; // Camouflage and Vanish (#1437, #1759)
	void wake_group(int actor, int player, uint64_t t);
	// The warded boss and the bell hold (#1215, ward.cpp): the level's ward spawn, warded while not awake (no damage,
	// never woken with its group); step_objectives' hold step, and the wake at the end of the tick it rings.
	bool ward_boss(int actor) const;
	bool warded(int actor) const;
	void step_ward(uint64_t t);
	void wake_ward(uint64_t t);
	void brain_tick(int i, PendingInput &in, uint64_t t);
	// Brain phases (v1, brain.cpp): enters every phase whose threshold the actor's health fell below.
	void check_phase(int i, uint64_t t);
	const std::vector<BrainAttackDef> &brain_attacks(const ActorState &s, int &total_weight, int &roll_every) const;
	Real phase_damage_mult(const ActorState &s) const;
	void brain_keep(int i, const ActorState &ts, Real dist, PendingInput &in);
	void brain_home(int i);
	int brain_pick_target(int actor) const;
	void steer_toward(int actor, Real x, Real z);
	// Paths (#194, paths.cpp): walks a free monster toward (x, z), round the level's rock.
	bool brain_walk_to(int i, Real x, Real z);
	// Pack steering (#2207, steering.cpp): a chasing monster's walk steps round its squadmates.
	void pack_steer(int i, PendingInput &in);
	// Grouped packs (#2216, pack_group.cpp): spawn_level's actors, a grouped pack's moved and its extras added.
	struct LevelPlacement {
		int spawn = -1; // its LevelSpawnDef
		int kind = -1;
		Real x = 0;
		Real z = 0;
		bool extra = false;   // added by its grouped pack
		bool grouped = false; // LEVEL_GROUPED
		bool pack = false;    // LEVEL_PACK (aggro.h)
	};
	bool level_plan(int slots, std::vector<LevelPlacement> &plan); // false: last_error_ says why
	int pack_group_leader(int i) const;
	// Own aggression (#2216, aggro.cpp): who wakes a sleeper, who wakes with it, and the clear packs at spawn_level.
	bool own_aggro() const;
	int aggro_waker(int i, uint64_t t) const;
	bool aggro_wakes_with(int actor, int k) const;
	void aggro_mark_packs(std::vector<LevelPlacement> &plan) const;
	bool brain_roll(int i, Real dist, PendingInput &in);
	bool frees_this_tick(const ActorState &s) const;
	// Marks tick t as the actor's last combat action (#497, State::last_combat_tick).
	void enter_combat(int actor, uint64_t t);
	void apply_inputs(uint64_t t);
	void apply_order(int i, PendingInput &p, uint64_t t);
	void ordered_basic(int i, const PendingInput &p, uint64_t t);
	void advance_basic_chain(ActorState &s, const MoveDef &md);
	bool in_follow_through(const ActorState &s) const;
	void impact_pause(ActorState &s, int reaction, int detail, int hitstop);
	bool try_buffered(int i, const BufferedCommand &b, bool &started, uint64_t t, bool chord = true);
	void heal_allies(int i, uint64_t t);
	void apply_loadout_inputs(uint64_t t); // #591: set_locks and set_belt
	void buffer_push(int i, int cmd, int frames, uint64_t t);
	void update_actor(int i, uint64_t t);
	void respawn(int i, uint64_t t);
	int free_player_slot() const;
	void advance_move(int i, uint64_t t);
	void release_charge(int i, uint64_t t, bool automatic);
	void heal(int i, uint64_t t);
	bool regen_outlasts(int i, int32_t dose) const; // SPEC-0002 refresh_max (regen.cpp)
	void start_regen(int i, int move, uint64_t t); // SPEC-0002 (regen.cpp)
	void step_regen(int i, uint64_t t);
	void end_regen(int i, int detail, uint64_t t);
	bool consume_buffer(int i, uint64_t t);
	bool consume_sequence(int i, uint64_t t); // #699: input.queue_sequence
	bool urgent_command(int i, int cmd) const;
	void hold_repeat(int i, uint64_t t);
	// chord = false: the command may not replace the running plain skill in place (#699: it was pressed before
	// that skill started, so it is the next skill of a sequence, not a Shift that arrived late).
	bool try_command(int i, int cmd, bool &started, uint64_t t, bool chord = true);
	MoveMask allowed_now(int i) const;
	CommandBinding effective_binding(int actor, int cmd) const;
	MoveMask skill_bar_cancels(int actor, MoveMask base_mask) const;
	void place_skill_bar(int actor, const Loadout &loadout);
	MoveMask guard_cancels(const ActorState &s, MoveMask listed) const; // #570
	bool pay_stamina(ActorState &s, int move, int replaced);
	bool can_pay_mana(const ActorState &s, int move) const;
	bool belt_heal_full(const ActorState &s, int move) const; // #1499 (items.cpp)
	bool belt_heal(int move) const;                            // SPEC-0017 (items.cpp)
	void pay_mana(ActorState &s, int move);
	void start_move(int i, int move, const CommandBinding &binding, MoveMask allowed, uint64_t t);
	void upgrade_move(int i, int move, const CommandBinding &binding, uint64_t t);
	void start_facing(const ActorState &s, const MoveDef &md, const CommandBinding &binding, Real &fx, Real &fz) const;
	void emit_dropped(int i, int cmd, int detail, int by, uint64_t t);
	bool held_facing(const ActorState &s, Facing facing, Real &fx, Real &fz) const;
	void steer(int i);
	bool move_cancel(int i, uint64_t t);
	void cast_walk(int i);
	void guard_walk(int i);
	void finish_cast_walk(int i, const MoveDef &md);
	void walk(int i);
	void apply_drop(int i);
	void apply_root_motion(int i);
	void fall_unsupported(int i);
	void stop_lunge(int i, Vec3 &d) const; // #1585: lunge.cpp
	void jump_motion(int i, uint64_t t);
	Vec3 root_motion_delta(const MoveDef &md, int frame, Real face_x, Real face_z, Real carry_mps, Real scale) const;
	void advance_reaction(int i, uint64_t t);
	void end_reaction(int i, uint64_t t);
	static void slide_knockback(ActorState &s);
	int step_reaction(ActorState &s) const;
	void collide_world(int i);
	void sweep_world(int i, Vec3 from);
	bool rock_between(Vec3 from, Vec3 to) const;
	void separate_actors();
	// Travelling attacks drive the target (#478).
	Real drive_step(int i) const;
	bool gives_way(int i) const;
	bool drive_pair(int x, int y, Real min_d);
	// Lying and getting-up bodies against a player (#486).
	bool passes_over(int x, int y) const;
	bool getup_pair(int x, int y, Real min_d);
	void resolve_hits(uint64_t t);
	// Move effects on frames (v1, hazards.cpp): hazards spawned, fused and burst.
	void move_effects(uint64_t t);
	void spawn_hazards(int i, const HazardDef &hd, int def, uint64_t t);
	void update_hazards(uint64_t t);
	void burst_hazard(int slot, uint64_t t);
	void clear_hazards_of(int owner);
	// Projectiles (#593, projectiles.cpp): flown, met and ended, then spawned.
	void projectile_effects(uint64_t t);
	void spawn_projectile(int i, const ProjectileDef &pd, int def, uint64_t t);
	void fly_projectile(int slot, uint64_t t);
	bool projectile_meets(int slot, int target, const Vec3 &at, uint64_t t);
	void end_projectile(int slot, int detail, int other, Vec3 at, uint64_t t);
	// Damage taken (shared by hitbox hits and hazard bursts): health, the contribution, and on a KO
	// the KO itself (buffer cleared, event ko, the haul). Returns true when this hit KO'd the target.
	bool take_damage(int attacker, int target, int damage, uint64_t t);
	// The target's guard (#492): true when it took the hit (blocked or broken). from (#593): a projectile's
	// position, taken as the attacker's; the far-away caster does not hold the hit-stop.
	bool guard_hit(int attacker, int target, int move, int damage, int hitstop, uint64_t t, const Vec3 *from = nullptr);
	void guard_chip(int attacker, int target, int chip, Real dir_x, Real dir_z, uint64_t t);
	// The haul and the descent end (#198, haul.cpp).
	void award_haul(int victim, uint64_t t);
	void check_descent(uint64_t t);
	void end_descent(int outcome, int by, uint64_t t);
	void begin_reaction(int target, int reaction, Real dir_x, Real dir_z);
	void juggle_hit(int target, int reaction, Real dir_x, Real dir_z);
	// actor: whose passives scale the reach (s is its state, or would_hit's look-ahead copy of it).
	WorldShape hitbox_world(int actor, const ActorState &s, const HitboxDef &h) const;
	void emit(const Event &e);
	// The raid's steps (#601: empty until #602 to #605), each in its own file, and the end of its actions' tick.
	void step_items(uint64_t t);
	// The raid's items (#602, items.cpp): a loadout's items checked against the raid's data (false with last_error_),
	// given to a player slot at spawn, and the rules of step_items.
	bool check_loadout_items(const Loadout &loadout, const std::string &actor_class);
	void give_loadout_items(int player_slot, const Loadout &loadout);
	uint32_t mint_uid(); // #1994: the raid's next uid, kRaidUid | n
	void fill_chests();
	void raid_take(int actor, const RaidAction &a, uint64_t t);
	void raid_drop(int actor, const RaidAction &a, uint64_t t);
	int raid_refusal(int actor) const;
	int raid_transfer_refusal(int actor) const; // SPEC-0003: raid_refusal, then busy while the actor revives
	void raid_sort(int actor, uint64_t tick);
	// #603 (items.cpp): equip and unequip, the stats and the belt a raid player's items give, and the potion a
	// belt heal drinks.
	void raid_equip(int actor, const RaidAction &a, uint64_t t);
	void raid_unequip(int actor, const RaidAction &a, uint64_t t);
	void raid_stats(int actor);
	void drink_potions(uint64_t t);
	// Phase 1 Epic 12 (gadgets.cpp & perks.cpp): Tactical Belt utility use, thrown Vision Flares / Smoke Vials, perks, mythics, innate passives.
	void raid_use_utility(int actor, const RaidAction &a, uint64_t t);
	void step_gadgets(uint64_t t);
	void refresh_phase1_stats(int actor);
	void step_phase1_passives(uint64_t t);
	bool phase1_evade_active(int actor) const;
	int32_t phase1_attack_damage_permille(int attacker, int target, int move, bool is_melee, bool is_heavy_or_charge);
	int32_t phase1_taken_permille(int target) const;
	void phase1_on_hit_landed(int attacker, int target, int move, bool is_melee, bool is_heavy_or_charge, uint64_t t);
	void update_target_marks(int target, int transition, uint64_t t);
	void phase1_on_kill(int attacker, int target);
	// #1353 (stacks.cpp): a split or a merge in the bag (RAID_SPLIT, RAID_MERGE).
	void raid_stack(int actor, const RaidAction &a, uint64_t t);
	void step_seams(uint64_t t);
	void step_raid(uint64_t t);
	void drop_raid_actions(uint64_t t);
	// The raid's death (#605, raid.cpp): whether actor s is a player in a raid level, a KO with no attacker (the
	// timer, a quit; a bleed-out credited to its downer, #981), and a raid player's death (its items into held, bare
	// stats, the outcome).
	bool in_raid(const ActorState &s) const;
	void raid_ko(int i, uint64_t t, int killer = -1);
	void raid_death(int i, int outcome, uint64_t t);
	bool set_raid_data(RaidData &next, std::string &err);
	// Downed and revive (#836, #926, downed.cpp): going down, a hit on a down player, its end, its input and its actor
	// step, and the step after the seams (revives, channels, the bleed).
	void go_down(int target, int attacker, uint64_t t);
	bool drain_down(int attacker, int target, int damage, uint64_t t);
	int down_killer(int target, int finisher) const; // #981: a down player's death is its downer's
	void end_down(int i, int out, int other, uint64_t t);
	void drop_down_commands(int i, uint32_t commands, uint64_t t);
	void update_down(int i, Vec3 from, uint64_t t);
	void end_revive(int slot, int actor, int end, uint64_t t);
	void revive_actions(uint64_t t);
	void step_down(uint64_t t);
	bool down_crawls(int i) const; // SPEC-0001 AC-8: this tick it crawls (and bleeds faster)
	// The execute finisher (SPEC-0001 AC-7, execute.cpp): its action, its channels after the revives', its end.
	void execute_action(int i, int target, uint64_t t);
	void step_execute(uint64_t t);
	void end_execute(int slot, int actor, int end, uint64_t t);
	// Monster drops (#928, monster_drops.cpp): each monster body not rolled yet rolls its kind's table.
	void roll_drops();
	// Bot players (#1014, bots.cpp): after the brains, each standing bot in actor id order writes its input.
	void run_bots(uint64_t t);
	void bot_raid_action(uint64_t t, int i, const RaidAction &a); // pushed, or kept for think_bots' caller
	void bot_tick(int i, BotPlayer &b, PendingInput &in, uint64_t t);
	bool bot_has_squad(int i) const;
	bool bot_support(int i, BotPlayer &b, BotRaid &r, PendingInput &in, uint64_t t, bool &seen);
	void bot_note_squad_hit(const Event &e);
	bool bot_perceives(int i, int j) const;
	bool bot_may_target(int i, int j, const BotLevelDef &lv) const;
	bool bot_perceive(int i, BotPlayer &b, uint64_t t);
	void bot_note(BotPlayer &b, const ActorState &s, const ActorState &ts);
	int bot_ticks_to_hit(const BotPlayer &b, bool &pending) const;
	bool bot_guard_up(const ActorState &s) const;
	void bot_answer(int i, BotPlayer &b, const ActorState &ts, Real dist);
	bool bot_defend(int i, BotPlayer &b, PendingInput &in, uint64_t t);
	void bot_fight(int i, BotPlayer &b, PendingInput &in, Real dist, uint64_t t);
	// The raid loop (#1015, bots_raid.cpp): drink, roam, loot, leave by a seam, crawl when down.
	bool bot_drink(int i, BotRaid &r, PendingInput &in, uint64_t t);
	void bot_raid(int i, BotPlayer &b, BotRaid &r, PendingInput &in, uint64_t t);
	void bot_crawl(int i, BotRaid &r);
	bool bot_leaving(int i, uint64_t t) const;
	bool bot_pull_lever(int i, BotRaid &r, PendingInput &in, uint64_t t);
	bool bot_loot(int i, BotRaid &r, PendingInput &in, uint64_t t);
	void bot_leave(int i, BotRaid &r, uint64_t t);
	void bot_roam(int i, BotPlayer &b, BotRaid &r);
	void bot_raid_walk_to(int i, Real x, Real z);
	int bot_best_item(int place, int index, Real &x, Real &z, bool rescue) const;
	int bot_nearest_seam(const ActorState &s, bool skip_shut) const;
	// Skills and the caster (#1016, bots_cast.cpp).
	bool bot_caster(const ActorState &s) const;
	bool bot_can_use(const ActorState &s, int cmd) const;
	void bot_tap(int i, PendingInput &in, int cmd) const;
	void bot_press(int i, BotPlayer &b, PendingInput &in, int cmd);
	bool bot_skill_react(int i, BotPlayer &b, PendingInput &in, Real dist, uint64_t t);
	int bot_skill_pick(int i, BotPlayer &b, Real dist);
	void bot_cast_fight(int i, BotPlayer &b, PendingInput &in, Real dist, uint64_t t);
	void bot_cast_press(int i, BotPlayer &b, PendingInput &in, int cmd);
	void bot_aim(int i, const BotPlayer &b, PendingInput &in, int move) const;
	bool bot_blink(int i, BotPlayer &b, PendingInput &in, Real dist);
	void bot_keep(int i, const BotPlayer &b, PendingInput &in, Real dist);
	// Progression (#1020, progression.cpp): emit's hook, raid_take's, and whether a player slot still earns.
	void note_xp(const Event &e);
	void xp_loot(int actor, int place, int index, int slot, int def);
	bool xp_earning(int slot) const;
	void xp_mark_finisher(ProgressionPlayer &v, int actor) const;
	// The places a take or a search reaches (items.cpp): a chest's, a pile's or a body's slots and where it lies; false
	// for none (no such place, an inactive one, a body not lootable).
	struct LootPlace {
		ItemRef *items = nullptr;
		int slots = 0;
		Real x = 0;
		Real z = 0;
		int kind = SEARCH_CHEST; // a SearchKind (piles: chest)
	};
	bool loot_place(int place, int index, LootPlace &out);
	// Searching (#1010, search.cpp): open and close (step_items' actions), and the scans after them.
	void search_open(int actor, const RaidAction &a, uint64_t t);
	void search_close(int actor, const RaidAction &a, uint64_t t);
	void step_search(uint64_t t);
	void end_search(int slot, int actor, int end, uint64_t t);
	uint8_t *search_cursor(int slot, int place, int index);
	// The objectives (#1209, objectives_data.cpp): load_arena's level block, kept only once load_level loaded the level
	// itself (#1213), and step_raid's first step.
	bool load_objectives_level(std::string_view json_text, std::string &err, const std::function<bool()> &load_level);
	void step_objectives(uint64_t t);
	// The interact channel and the great bell's toll (#1213, interact.cpp): step_objectives' first rule; a toll at a
	// place (place >= 0, at its spot) or at (x, z) (place -1), true when it went out; and the per-kind completion hooks,
	// with the lever hook reserved for doors (#1224).
	void step_interact(uint64_t t);
	bool emit_toll(int place, int kind, uint64_t t, Real x = 0, Real z = 0);
	void lever_pulled(int place, int actor, uint64_t t);
	void step_portcullises(uint64_t tick);
	bool door_wall(int index, WallSegment &wall) const;
	void clear_door_overlap(int index);
	bool terrain_path_touches(Vec3 from, Vec3 to, Real radius) const;
	Real enter_terrain_rock(const Vec3 &from, const Vec3 &delta, Real radius) const;
	bool allow_objective_spawn(bool player);
	bool locked_chest(int place, int index) const;
	int carried_sigil(int slot) const;
	void place_sigils();
	void step_sigils(uint64_t t);
	int return_sigil(int chest, int def);
	void reliquary_unsealed(int place, int actor, uint64_t t);

	State state_;
	TraversalState traversal_;
	TraversalDef traversal_def_;
	void finish_traversal(uint64_t tick);
	ArcherState archer_;
	SkillBarState skill_bar_; // #1437: per-actor 5-slot active skill bar bindings, beside state_
	StatusState statuses_;    // skills_v2 step 9: slow and fortify, beside the core state
	PassiveState passives_;   // skills_v2 step 7: the learned sets, counters and pending effects, beside skill_bar_
	PassiveData passive_data_; // skills_v2 step 7: the trees' node tables, rebuilt by load_passives
	// The passive hooks (passives.cpp; docs/research/skill-loadout.md 6.4). Each returns today's number exactly when
	// passives_.ever is 0 or its passive sum is 0. H1: emit's hook (note_xp, then passive_note, which writes only
	// passives_ and never emits); H2: step_archer, then step_passives; H7-H9: spawn's bar and learned set.
	void note_event(const Event &e);
	void passive_note(const Event &e);
	void step_classes(uint64_t t);
	void step_passives(uint64_t t);
	bool check_loadout_skills(int kind, const Loadout &loadout, std::string &err) const;
	void place_loadout_skills(int actor, const Loadout &loadout);
	void clear_loadout_skills(int actor);
	void place_passives(int actor, const Loadout &loadout);
	Real stamina_cost_of(int actor, int move) const;                 // H5
	Real mana_cost_of(int actor, int move) const;                    // H4
	int move_speed_permille(int actor) const;                        // H6: archer_speed_permille under passives
	HitPre hit_pre(int target) const;                                // H10
	int passive_reaction(int attacker, int target, int move, int reaction, int source, const HitPre &pre) const; // H11
	int passive_damage_permille(int attacker, int target, int move, int source, const HitPre &pre); // H12 (consumes)
	int passive_taken_permille(int target, int attacker, int move, int source, const HitPre &pre) const; // H13
	bool armoured(int target, int reaction) const;                   // H14: poise, the move's armour, passive armour
	// kind_reaction: also -1 for a reaction in the kind's shrug list (#2146).
	int kind_reaction(int target, int reaction) const;               // the kind's stagger_permille 0: no slide reaction
	bool stagger_limited(int target, int reaction) const;            // #2147: the kind's stagger limiter refuses it
	void count_stagger(int target, int reaction, int detail);        // #2147: a hit taken, after its reaction began
	// #2212: crowd control's diminishing returns (ReturnsDef): the hit's place among the casts on the target, the count
	// after its reaction began, and the second cast's shorter hold.
	// One cast is one attacker and the ActorState::casts of the move that landed the hit (a hazard's or projectile's
	// own cast), so every hit of one Sovereign Judgement keeps its slam's place and a recast takes the next.
	int cc_return_step(int target, int attacker, int cast, int reaction) const;
	void count_cc_return(int target, int attacker, int cast, int reaction, int detail);
	void shorten_reaction(int target, int permille);
	static constexpr int32_t cc_source(int attacker, int cast) { return (attacker + 1) | ((cast & 0x7FFF) << 16); }
	Real reach_scale(int actor, int move) const;                     // H15: the kind's scale under reach_permille
	void step_statuses(uint64_t tick);
	int status_permille(int actor, StatusType type) const;
	Real root_motion_scale(int actor, int move) const;
	int guard_stamina_regen_delay(int actor) const;
	Real save_guard(int actor, uint64_t tick);
	Real guard_cost_factor(int target, int attacker, int move) const; // H18: guard_cost_permille x passives
	PendingSkillBar pending_skill_bars_[kPendingSkillBars];
	void step_archer(uint64_t t);
	void archer_on_attack_start(int actor, int move = -1);
	int archer_projectile_bonus_permille(int owner, const Vec3 &at, uint64_t t);
	PillState pill_;
	bool pill_on(int i) const;                          // pill.cpp: a free player on a floor with a pill block
	void step_pill(int i, uint64_t t, const Vec3 &from); // pill.cpp: its tick, in place of moves and walking
	bool slide(int i);                                  // pill.cpp: a grounded pill on steep ground slides
	uint64_t pill_checksum(uint64_t sum) const;
	WanderState wander_;                         // terrain M32 (wander.h, wander.cpp): the wandering monsters
	bool wanders(int i) const;                   // a sleeping level monster with a wander route
	int wander_sighted(int i, uint64_t t) const; // the player it sees on its sight tick, or -1
	void wander_woke(int i);                     // woken: lets go of the walk mode
	void wander_next(int i, WanderActor &w, int count);
	void wander_tick(int i, PendingInput &in); // its sleeping tick: dwell or walk its route
	uint64_t wander_checksum(uint64_t sum) const;
	int archer_melee_bonus_permille(int attacker, int target); // #1759: backstab and the ambush out of Camouflage
	StoreyState storeys_;
	void step_storeys(uint64_t tick);
	bool lands(Real x, Real z, Real r, Real &ground) const; // storeys.cpp: a hand-over's footing (#1277)
	void rescue(uint64_t tick, int actor, Real &ground);    // storeys.cpp: the safety net (#1277)
	Real feet_m(int actor) const; // storeys.cpp: last tick's world height of the feet, for low walls (#1278)
	GameData data_;
	std::string last_error_;
	std::string balance_; // set_balance(): not state, never hashed
	PendingInput pending_[kMaxActors][kInputRing];
	PendingWorldCommand world_cmds_[kWorldCommandRing];
	uint64_t world_cmd_seq_ = 0;
	std::vector<Event> events_;
	std::vector<PendingHit> hits_; // resolve_hits' scratch list, kept to reuse its storage
	uint32_t seed_ = 0;
	RaidState raid_;      // #601: the raid module's state, beside state_
	DownState down_;      // #836: downed and revive, beside raid_
	DropsState drops_;    // #928: monster drops, beside raid_
	RaidData raid_data_;
	DropsDef drops_def_;  // #928: items.json's drops block, rebuilt with raid_data_
	BotsState bots_;      // #1014: bot players, beside raid_
	BotsDef bots_def_;    // #1014: raid.json's bots block, rebuilt with raid_data_
	BotKitsDef bot_kits_; // #1193: raid.json's bots.kits, rebuilt with raid_data_
	ProgressionState progress_;     // #1020: the XP counts, beside raid_
	ProgressionDef progression_def_; // #1020: poses/progression.json
	int32_t xp_floor_permille_ = 0;  // #1020: the floor's kill XP permille (set_xp_floor)
	SearchState search_;  // #1010: searching, beside raid_
	SearchDef search_def_; // #1010: raid.json's search block, rebuilt with raid_data_
	ObjectivesState objectives_;           // #1209: the objectives, beside raid_
	ObjectivesDef objectives_def_;         // #1209: raid.json's objectives block, rebuilt with raid_data_
	ObjectivesLevelDef objectives_level_;  // #1209: the level's raid.objectives block
	PendingRaidAction raid_actions_[kRaidActionRing];
	uint64_t raid_action_seq_ = 0;
	std::vector<SpawnPlacement> spawn_placements_; // the last tick's, see spawn_placements()
	bool bots_external_ = false;                   // set_bots_external()
	std::vector<BotInput> *bot_sink_ = nullptr;     // think_bots(): where run_bots reports each bot it drove
};

// FNV-1a over raw bytes; seed lets callers chain hashes.
uint64_t fnv1a(const void *data, size_t len, uint64_t seed = 0xcbf29ce484222325ULL);

} // namespace combat
