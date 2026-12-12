// The whole simulation state: POD, trivially copyable, no pointers.
// snapshot() and restore() are a copy, checksum() hashes the raw bytes up to
// State::last_combat_tick (presentation-only fields sit after it, #497).
//
// Layout rule: every field is a 4-byte type (int32_t, uint32_t, Real) or an
// array/struct of them, so no struct here can contain padding and the bytes
// are fully defined. Only State::tick is 8 bytes and it sits first, followed by
// an even number of 4-byte words. The static_asserts below enforce this; when
// you add a field, update kStateSize deliberately.
#pragma once

#include "combat/types.h"

#include <cstddef>
#include <cstdint>
#include <type_traits>

namespace combat {

// What presentation shows for an actor this tick.
enum Phase : int32_t {
	PHASE_IDLE = 0,
	PHASE_WALK,
	PHASE_STARTUP,
	PHASE_CHARGE,
	PHASE_ACTIVE,
	PHASE_RECOVERY,
	PHASE_HITSTUN,
	PHASE_AIR,
	PHASE_DOWN,
	PHASE_GETUP,
	PHASE_JUMP, // a jump move in the air (take-off frames are startup, landing frames recovery)
	PHASE_COUNT
};
const char *phase_name(int phase);

// Sub-states of a reaction (control is lost while not RP_NONE).
enum ReactPhase : int32_t {
	RP_NONE = 0,
	RP_SLIDE,   // flinch, heavy flinch, stagger: ease-out slide over control-lost frames
	RP_AIR,     // launched or juggled
	RP_KD_AIR,  // knockdown arc and its bounce
	RP_DOWN,    // lying after a knockdown or a launch landing
	RP_GETUP,
};

enum HeldBit : int32_t {
	HELD_GUARD = 1, // right mouse (GUARD .. GUARD_RELEASE): a guard move waits at its hold frame while set (P2a)
	HELD_LIGHT = 2, // left mouse: the light chain repeats (input.hold_to_repeat)
	HELD_WALK = 4,  // not a button: the walk/run mode WALK_TOGGLE flips (#174); set = walking at walk_speed_mps
	// The sprint (#175). SPRINT is Shift + W down (SPRINT_HOLD .. SPRINT_RELEASE).
	// SPRINTING: the sprint is on (walking at sprint.speed_mps, stamina draining,
	// no regeneration). SPRINT_SPENT: this hold is used up (the stamina ran out,
	// or was under sprint.min_stamina when it would have started; a move or a
	// reaction does not spend it, #217); a fresh SPRINT_HOLD clears it.
	HELD_SPRINT = 8,
	HELD_SPRINTING = 16,
	HELD_SPRINT_SPENT = 32,
	// A skill key held (#492, P3a): SKILL_Q sets it, and SKILL_E / SKILL_R when their move
	// holds a charge (World::skill_hold_bits); SKILL_RELEASE clears it; a hold_on_skill
	// charge holds while it is set (the guard holds on HELD_GUARD since P2a).
	HELD_SKILL = 64,
};

// Snapshot the cursor on the key press, not when a queued skill finally fires.
struct CastAim {
	int32_t mode = 0; // 0: legacy continuous aim, 1: locked bearing, 2: locked world point
	Real yaw = 0;
	Real x = 0;
	Real z = 0;
};

struct BufferedCommand {
	int32_t cmd = -1;        // Command, -1 = empty slot
	int32_t frames_left = 0; // consumable while > 0
	CastAim aim;
};

struct FightStats {
	int32_t damage_dealt = 0;
	int32_t damage_taken = 0;
	int32_t hits_landed = 0;
	int32_t hits_taken = 0;
	int32_t dodges = 0;        // dodges performed
	int32_t dodges_landed = 0; // attacks evaded inside i-frames (once per attack)
	int32_t dodges_failed = 0; // refused for stamina
	int32_t max_combo = 0;     // longest combo dealt
};

struct ActorState {
	int32_t active = 0;
	int32_t kind = -1;
	int32_t hp = 0;
	int32_t ko = 0;        // down for good (#208): no hurtbox, no pushbox, inputs ignored
	int32_t ko_frames = 0; // ticks since the KO; at the kind's death.respawn_frames the actor respawns

	Vec3 pos;        // feet, y up
	Real face_x = 0; // unit facing in XZ
	Real face_z = -1;

	// Continuous input; persists until the next set_move_input.
	Real in_move_x = 0;
	Real in_move_z = 0;
	Real in_yaw = 0;

	int32_t moved = 0;   // moved by walking, root motion or knockback this tick
	int32_t walking = 0; // locomotion this tick
	Real walk_mps = 0;   // speed walked this tick along the facing, 0 when not walking; the next tick's walk
						 // eases from it (#155) and the next move start reads it (#71)

	// Current move.
	int32_t move = -1;     // move index, -1 = none
	int32_t move_frame = 0; // 1-based, 0 when no move
	int32_t frame_advanced = 0; // the move frame changed or started this tick (gates root motion and hits)
	Vec3 move_origin;      // position when the move started (for chord upgrades)
	Real origin_face_x = 0; // facing before the move started (a skill that replaces a dodge, #98 + #100)
	Real origin_face_z = -1;
	// Moves that were allowed when this move started (for upgrades): a MoveMask as words, low first, so the
	// layout keeps 4-byte fields (start_allowed() / set_start_allowed() below).
	uint32_t start_allowed[kMoveMaskWords] = {};
	ActorMask hit_mask[kMaxHitGroups]; // targets already hit, per hitbox group
	ActorMask evade_mask;              // targets that evaded this move inside i-frames
	Real carry_mps = 0;      // walk (#71) or cancelled move (#256) speed carried into this move, over its carry frames

	// Buttons held and modes (HELD_* bits): GUARD / GUARD_RELEASE drive HELD_GUARD (P2a),
	// LIGHT_HOLD / LIGHT_RELEASE HELD_LIGHT (#157), WALK_TOGGLE HELD_WALK (#174), Shift + W the sprint's
	// three bits (#175), SKILL_Q/E/R / SKILL_RELEASE HELD_SKILL (#492, P3a).
	int32_t held = 0;
	// Charge.
	int32_t charging = 0;        // paused at the hold frame this tick
	int32_t charge_frames = 0;   // frames held at the hold frame
	int32_t charge_released = 0; // no further holding for this move
	int32_t charge_level = 0;    // level index locked at release

	// Timers.
	int32_t freeze = 0; // hit-stop frames left; a frozen actor only buffers input
	Real stamina = 0;
	int32_t stamina_delay = 0; // frames before regeneration resumes
	int32_t cooldown[kMaxMoves] = {};

	// Reaction.
	int32_t reaction = -1; // reaction index while control is lost
	int32_t react_phase = RP_NONE;
	int32_t react_frame = 0;
	int32_t react_len = 0;
	Real kb_dir_x = 0; // knockback slide plan
	Real kb_dir_z = 0;
	Real kb_dist = 0;
	int32_t kb_frame = 0;
	int32_t kb_len = 0;
	Vec3 vel;               // airborne velocity: launches, knockdown arcs, falls, and jump moves (whose x, z
							// also carry the run speed through take-off and landing)
	Real air_gravity = 0;   // base gravity for this airborne phase
	int32_t apex_hold = 0;  // launch apex hold frames left
	int32_t apex_pending = 0;
	int32_t juggle_hits = 0;
	int32_t bounces_left = 0;
	int32_t down_len = 0;
	int32_t getup_len = 0;
	int32_t combo = 0; // hits taken since control was last held

	BufferedCommand buffer[kBufferSlots]; // FIFO, compacted, oldest first
	FightStats stats;

	// Randomness and the monster brain (#208 adds them all at once so the brain, #212, changes no layout).
	uint32_t rng = 0;         // xorshift32 state (rng_next below), seeded by World::spawn; never 0; kept on respawn
	int32_t brain_state = 0;  // the brain's fields, all 0 at spawn and on respawn
	int32_t brain_timer = 0;
	int32_t brain_target = 0;
	// Its path (#194, paths.cpp), all 0 while it walks straight: the waypoint cell + 1 (0 = none), the target's
	// cell + 1 when that waypoint was planned, and 1 when parked (the target cannot be reached: it waits).
	int32_t brain_plan = 0;
	int32_t brain_step = 0;
	int32_t brain_aux = 0;

	// The Dungeon level (#191): what World::spawn_level() gave a monster, and its sleep and leash. An actor from
	// spawn() is not a level monster: wake WAKE_NONE, home_room, level_group and level_spawn -1, max_hp its kind's.
	int32_t max_hp = 0;        // the kind's max_hp times the spawn's hp_mult; spawn, respawn and the walk home heal to it
	int32_t level_flags = 0;   // LEVEL_* bits
	int32_t wake = 0;          // WakeState
	int32_t home_room = -1;    // the level room it sleeps in
	int32_t level_group = -1;  // its pack within home_room: the same room and group wake together
	int32_t level_spawn = -1;  // index into the level's spawns (its wake box)
	int32_t leash_target = -1; // the player who woke it (WAKE_AWAKE), else -1
	int32_t leash_frames = 0;  // ticks in a row it has not seen leash_target (#1275; 0 while it sees it)
	Real home_x = 0;           // its spawn point: the walk home ends here
	Real home_z = 0;

	// The haul (#198). damage_from[p]: the health the hits of the player in player_slot p took off this one (a
	// killing hit counts only the health it took; monsters earn no credit, #585); zeroed on respawn and when a level
	// monster heals at home. At its KO in a descent its haul is split among the players by these shares. haul: a
	// player's unbanked haul; haul_lost: what the descent's end took from it (fell, left).
	int32_t damage_from[kMaxPlayers] = {};
	int32_t haul = 0;
	int32_t haul_lost = 0;

	// Brain phases (v1, BrainDef::phases): the phase the brain is in (0 = its base attacks, k = phases[k - 1]),
	// and 1 while that phase's transition move waits for the actor's next free tick.
	int32_t brain_phase = 0;
	int32_t brain_pending = 0;

	// v1: mana (the kind's "mana"; spells pay MoveDef::mana_cost) and its regeneration delay, as stamina's.
	Real mana = 0;
	int32_t mana_delay = 0;

	// The guard (#492): ticks held at the guard move's hold frame (the raise's age is move_frame - 1 + this).
	// regen (SPEC-0002, regen.h) was reserved_2, the parry's re-arm countdown until P2a: the heal over time a drink
	// committed, packed in the same 4 bytes so the layout does not move (0: none). casts (the parry's window flag
	// until #2212): the moves this actor has started, wrapping at 0x8000; a hazard or projectile keeps the count of the
	// cast that made it, so crowd control's diminishing returns tell one cast's hits from a recast of the same move
	// (World::cc_source).
	int32_t guard_held = 0;
	int32_t casts = 0;
	int32_t regen = 0;
	// The launcher's heal (#493): its own timer, apart from cooldown[]; 1 when a damaging hit in this swing's
	// windup lost its heal.
	int32_t heal_cooldown = 0;
	int32_t heal_lost = 0;

	// Phase 1's fields (#585 adds them all at once, docs/architecture.md "Part 2: the layout, once"; parts 3 to 7
	// give them rules). No rule reads them yet. A respawn keeps team, player_slot and generation.
	int32_t team = 0;          // 0 the Dungeon, 1 to 5 squads; spawn gives player kinds 1, the rest 0 (part 3)
	int32_t player_slot = -1;  // a player kind's slot in [0, kMaxPlayers), the lowest free at spawn; else -1
	int32_t generation = 0;    // bumped when a freed slot is reused (part 5), so a stale reference can tell
	int32_t control_meter = 0; // the control limit (part 4): ticks without control, drained while in control
	int32_t control_immune = 0; // ticks left unflinchable after the limit (part 4)
	uint32_t skill_locked[kMoveMaskWords] = {}; // a MoveMask as words, low first: moves this actor may not start (part 6)
	int32_t damage_permille = 1000; // its loadout (part 6): damage dealt and damage taken, per mille
	int32_t armour_permille = 1000;
	int32_t belt[4] = {};      // tonics and the rest of the belt, counted by the sim (part 6)
	Real in_pitch = 0;         // the camera's pitch next to in_yaw, radians (part 7)
	// The aim's yaw (#1067): projectiles, ground-aimed hazards and facing "aim" moves take it with in_pitch, while
	// movement, the movement keys' facing and melee keep in_yaw. An input without one sets it to its yaw (bots,
	// brains and every older script); a spawn sets it to in_yaw.
	Real in_aim_yaw = 0;
	// The sprint lock after a hit (P6, #2149): wall-clock ticks left before the sprint may start again; a damaging
	// hit sets it to its kind's hit_sprint_lock_frames (lock_sprint, internal.h). 0 for a kind without one.
	int32_t sprint_lock = 0;
	// The stagger limiter (#2147, ActorKindDef::stagger_limit): the limited reactions landed in a row, the ticks left
	// refusing them, the ticks left until the run clears without a hit taken. All 0 on a kind without one.
	int32_t stagger_run = 0;
	int32_t stagger_refuse = 0;
	int32_t stagger_reset = 0;
	// Diminishing returns on crowd control (#2212, ReactionTable::returns): the casts counted in the window, the
	// wall-clock ticks left in it, and the first two casts as (attacker + 1) | (move + 1) << 16 (0: none). All 0
	// until such a hit lands.
	int32_t cc_casts = 0;
	int32_t cc_window = 0;
	int32_t cc_from[2] = {};
	// Phase 1 Epic 12 runtime stats & timers: 10 deterministic core perks, Mythic passives,
	// innate class passive pressure/stacks, and Tactical Belt gadget cooldown (22 x 4B = 88B).
	int32_t perk_max_health = 0;         // Perk 1: flat +Max Health bonus
	int32_t perk_armor_rating = 0;       // Perk 2: additive Armor Rating (hundredths)
	int32_t perk_move_speed_permille = 0;// Perk 3: +Move Speed, capped at kMaxMoveSpeedPerkPermille (80)
	int32_t perk_stamina_max = 0;        // Perk 4: additive +Max Stamina
	int32_t perk_stamina_regen_centi = 0;// Perk 5: additive +Stamina Regen (centi/s)
	int32_t perk_cdr_permille = 0;       // Perk 6: +Skill Cooldown Reduction (permille)
	int32_t perk_light_dmg_permille = 0; // Perk 7: +Light Attack Damage (permille)
	int32_t perk_heavy_dmg_permille = 0; // Perk 8: +Heavy Attack Damage (permille)
	int32_t perk_life_on_kill = 0;       // Perk 9: +Life on Kill (flat HP healed on KO)
	int32_t perk_post_dodge_permille = 0;// Perk 10: +Move Speed after Dodge, capped at kMaxPostDodgeSpeedPermille (120)
	int32_t post_dodge_speed_ticks = 0;  // remaining ticks for Perk 10 haste (max kMaxPostDodgeSpeedTicks = 90)
	int32_t mythic_mask = 0;             // bitmask of active MythicPassiveId (bits 1..3)
	int32_t mythic_cd_ticks = 0;         // internal cooldown ticks for Mythic passives
	int32_t spellblade_ticks = 0;        // remaining ticks for Mythic Spellblade empower after Q/E/R/Shift
	int32_t phantom_step_ticks = 0;      // remaining ticks for Mythic Phantom Step evade/haste window
	int32_t innate_stacks = 0;           // innate passive stacks (Swordmaster pressure / Ranger tempo / Mage resonance)
	int32_t innate_window_ticks = 0;     // ticks remaining before innate_stacks decay
	int32_t mark_target = -1;            // marked target actor index (-1 = none)
	int32_t bleed_ticks = 0;             // remaining bleed duration ticks (Swordmaster innate pressure)
	int32_t bleed_actor = -1;            // attacker actor index applying bleed (-1 = none)
	int32_t utility_cd_ticks = 0;        // shared cooldown ticks between Tactical Belt gadget uses
	int32_t stim_haste_ticks = 0;        // remaining ticks of Haste Stim speed boost (separate from Perk 10)
	CastAim cast_aim;
	int32_t basic_target = 0; // slot + 1; zero for skills and untargeted NPC moves
	int32_t basic_generation = 0;
	// One snapshot word. Only an actual release advances the authored chain.
	uint16_t basic_recovery = 0; // wall ticks, independent of animation/recovery cancels
	uint8_t basic_next = 0; // move index + 1, or zero for the grounded opener
	uint8_t basic_grace = 0; // remaining ticks to continue the sequence
};

// A delayed ground hit (v1, MoveDef::hazards): spawned by a move frame round its owner's brain target or where a
// player's aim meets the ground (#594), it bursts when its fuse runs out and hits every live actor the sides let
// its owner hit whose hurtbox reaches its circle (i-frames evade).
// A free slot is all zero (active 0), so a world without hazards keeps the same bytes.
struct HazardState {
	int32_t active = 0;
	int32_t owner = 0;     // the actor whose move spawned it
	int32_t move = 0;      // that move (its hazards entry `def`)
	int32_t def = 0;
	Real x = 0;            // centre, world XZ
	Real z = 0;
	int32_t fuse_left = 0; // ticks to the burst; it bursts on the tick this reaches 0
	int32_t fuse_total = 0;
	// flags is unused and always 0 (#594: nothing homes, and who a burst hits comes from the sides); cast: the
	// owner's ActorState::casts when it was spawned (#2212; the unused target until then); from_x / from_z: where the
	// owner stood when it was spawned.
	int32_t cast = 0;
	Real from_x = 0;
	Real from_z = 0;
	int32_t flags = 0;
};

// A projectile in flight (part 7; #585 adds the layout, unused until then). A free slot is all zero.
struct ProjectileState {
	int32_t active = 0;
	int32_t owner = 0;            // the actor whose move spawned it
	int32_t owner_generation = 0; // that actor's generation then: a reused slot is not its owner
	int32_t team = 0;
	int32_t move = 0;             // that move and its projectile entry
	int32_t def = 0;
	Vec3 pos;
	Vec3 vel;                     // metres a second
	int32_t ticks_left = 0;
	int32_t flags = 0;
	int32_t cast = 0;             // the owner's ActorState::casts when it was spawned (#2212)
	int32_t basic_target = 0;
	int32_t basic_generation = 0;
};

// What stays of a dead actor for the whole raid (part 5; #585 adds the layout, unused until #589): its kind,
// team, player slot, place and facing, and the tick it became a body, so its actor slot can be freed.
struct BodyState {
	int32_t active = 0;
	int32_t kind = 0;
	int32_t team = 0;
	int32_t player_slot = 0;
	Real x = 0;
	Real y = 0;
	Real z = 0;
	Real face_x = 0;
	Real face_z = 0;
	int32_t tick = 0;
};

// ActorState::wake (#191).
enum WakeState : int32_t {
	WAKE_NONE = 0,   // not a level monster (the court): always awake, never leashes
	WAKE_ASLEEP = 1, // stands still, its brain sends nothing; a player in its room (or its group's wake box) wakes it
	WAKE_AWAKE = 2,  // fights the player who woke it
	WAKE_HOME = 3,   // gave up: walks home, heals to max_hp on arrival and sleeps
};

// ActorState::level_flags (#191).
enum LevelFlag : int32_t {
	LEVEL_HIDDEN = 1,   // asleep: no hurtbox, no pushbox, not drawn (the ambush)
	LEVEL_NO_LEASH = 2, // never gives up and may leave its room (the hunter)
	LEVEL_GROUPED = 4,  // a member of a grouped pack (#2216, pack_group.h)
	LEVEL_PACK = 8,     // a member of a clear pack: it wakes with the rest (#2216, aggro.h)
};

struct State {
	uint64_t tick = 0;
	int32_t actor_count = 0; // the high-water mark: every slot below it was spawned; an inactive one is skipped
	int32_t descent = 0; // DescentOutcome (events.h, #198): 0 while the descent runs; after it ends, inputs are ignored
	ActorState actors[kMaxActors];
	HazardState hazards[kMaxHazards]; // v1
	ProjectileState projectiles[kMaxProjectiles]; // part 7 (#585: the layout only)
	BodyState bodies[kMaxBodies];                 // part 5 (#585: the layout only)
	int32_t body_count = 0; // bodies[] in use (part 5, #589)
	int32_t keeper_defeated = 0; // replicated with the raid: opens the level walls bound to its keeper
	// Presentation-only from here on: snapshot() and restore() copy it, checksum() stops before it, so it
	// changes no committed checksum. Nothing in the sim reads it back; it never changes a hit.
	// The combat stance (#497): per actor, the tick of its last attack or block start, or hit dealt, taken or
	// blocked (0 = never; ticks start at 1). World::in_combat() reads it against the kind's combat_stance_ticks.
	int32_t last_combat_tick[kMaxActors] = {};
};

static_assert(std::is_trivially_copyable_v<State>, "State must stay POD");
static_assert(sizeof(Vec3) == 3 * sizeof(Real));
static_assert(sizeof(FightStats) % 4 == 0 && alignof(ActorState) == 4);
static_assert(sizeof(ActorMask) == kActorMaskWords * 4 && alignof(ActorMask) == 4);
static_assert(sizeof(HazardState) == 48 && alignof(HazardState) == 4);
static_assert(sizeof(ProjectileState) == 68 && alignof(ProjectileState) == 4);
static_assert(sizeof(BodyState) == 40 && alignof(BodyState) == 4);
static_assert(sizeof(State) ==
				16 + kMaxActors * sizeof(ActorState) + kMaxHazards * sizeof(HazardState) +
						kMaxProjectiles * sizeof(ProjectileState) + kMaxBodies * sizeof(BodyState) + 8 +
						kMaxActors * sizeof(int32_t),
		"State must have no padding");
// 488: +32 for ko_frames, rng and the six brain fields (#208, for #212); 528: +40 for the level fields (#191);
// 664: +136 for damage_from, haul and haul_lost (#198); 672: +8 for aim_target and aim_step (#293);
// 664: -8, the aim removed (#390); 672: +8 for brain_phase and brain_pending (v1); 804: +128 for 64 cooldowns and
// +4 for start_allowed's high word (64 moves: v1's and the 9CG moveset's together); 816: +12 for mana, mana_delay
// and guard_frames (v1: the guard and the spells, with HazardState's 32 -> 48 for the aimed spells); 836: +20 for
// the parry counter's five fields (v1); 852 (dev merged into v1): -4 for v1's guard_frames, +20 for #492's
// guard_held, guard_parry and guard_rearm (reserved_1 and reserved_2 since P2a) and #493's heal_cooldown and
// heal_lost; 832: -20, the parry counter's
// five fields removed (#584: a prompt, an invulnerable chain and slow motion cannot exist in PvP); 884 (#585, the
// phase 1 layout): +60 for hit_mask and evade_mask as 128-bit ActorMasks, -64 for damage_from by 16 player slots,
// +56 for team, player_slot, generation, control_meter, control_immune, skill_locked, damage_permille,
// armour_permille, belt and in_pitch; 888: +4 for in_aim_yaw (#1067); 1160: +256 for 128 cooldowns and +16 for
// start_allowed's and skill_locked's two more words (128 moves: every class's moves together); 1192: +32 for damage_from
// by 24 player slots (M34: five squads of four); 1196: +4 for sprint_lock (P6, #2149); 1208: +12 for the stagger
// limiter's stagger_run, stagger_refuse and stagger_reset (#2147); 1224: +16 for crowd control's diminishing returns,
// cc_casts, cc_window and cc_from (#2212); 1344 (Phase 1 Epic 12): +32 for kMaxPlayers 24->32 + 88 for 22 runtime fields.
constexpr size_t kActorStateSize = 1344 + (kBufferSlots + 1) * sizeof(CastAim) + 12;
static_assert(sizeof(ActorState) == kActorStateSize,
		"ActorState changed size: update kActorStateSize deliberately and re-baseline committed checksums");

inline MoveMask start_allowed(const ActorState &s) { return mask_from_words(s.start_allowed); }

inline void set_start_allowed(ActorState &s, MoveMask m) { mask_to_words(m, s.start_allowed); }

// Per-actor randomness (#208): xorshift32, so a replay draws the same numbers.
// The seed mixes the world's seed (World::set_seed, 0 unless a test sets it)
// with the actor id; xorshift never leaves 0, so 0 is replaced.
constexpr uint32_t rng_seed(uint32_t world_seed, int actor) {
	const uint32_t x = world_seed ^ (0x9E3779B9u * static_cast<uint32_t>(actor + 1));
	return x != 0 ? x : 0x9E3779B9u;
}

inline uint32_t rng_next(ActorState &s) {
	uint32_t x = s.rng;
	x ^= x << 13;
	x ^= x >> 17;
	x ^= x << 5;
	s.rng = x;
	return x;
}

// [0, 1), 24 bits.
inline Real rng_unit(ActorState &s) {
	return Real(rng_next(s) >> 8) * Real(1.0 / 16777216.0);
}

// An integer in [a, b], both included; a, with no draw, when b <= a.
inline int32_t rng_range(ActorState &s, int32_t a, int32_t b) {
	if (b <= a) {
		return a;
	}
	const uint32_t span = static_cast<uint32_t>(b) - static_cast<uint32_t>(a) + 1u;
	const uint32_t x = rng_next(s);
	return static_cast<int32_t>(static_cast<uint32_t>(a) + (span == 0 ? x : x % span));
}

} // namespace combat
