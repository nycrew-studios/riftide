// Events: what happened this tick, for presentation, stats panels and tests.
// Events are output only; they are not part of State and are not checksummed.
#pragma once

#include <cstdint>

namespace combat {

enum EventType : int32_t {
	EV_MOVE_START = 0,  // actor, move
	EV_MOVE_UPGRADE,    // actor, move (new), value (old move)
	EV_HIT,             // actor attacker, other target, move, value damage, value2 hitstop, reaction, detail HitDetail,
						// plus the per-hit frame data below (HitFrameData)
	EV_EVADE,           // actor dodger, other attacker, move (attacker's)
	EV_DODGE_FAILED,    // actor, move, value stamina (rounded down)
	EV_COOLDOWN_BLOCKED,// actor, move, value frames left
	EV_CHARGE_LEVEL,    // actor, move, value level reached, value2 charge frames
	EV_CHARGE_RELEASE,  // actor, move, value level, value2 charge frames, detail 1 if auto-released
	EV_REACTION_END,    // actor (control returns)
	EV_LAND,            // actor, reaction
	EV_BOUNCE,          // actor, reaction
	EV_KO,              // actor, other (attacker; a down player's downer, #981): down for good (#208: no hurtbox)
	EV_FORCED_REACTION, // actor, reaction (debug input)
	EV_MOVE_CANCEL,     // actor, move, value frame: a held movement key ended the move (its move_cancel window)
	EV_COMMAND_DROPPED, // actor, value command, detail DropDetail; move, value2 move frame and reaction: what the
						// actor was doing (-1 / 0 / -1 when idle or free); other: the newer command that won
						// (DROP_SUPERSEDED only, else -1). A buffered press that never started anything (#100).
	EV_JUMP,            // actor, move: the feet leave the ground (value: horizontal speed in mm/s)
	EV_JUMP_LAND,       // actor, move: a jump touches down (value: ticks in the air)
	EV_RESPAWN,         // actor: back at its spawn point with full health, death.respawn_frames after its KO (#208)
	EV_PACK_WOKE,       // actor: the first of the pack to wake, other: the player who woke it, value: the room,
						// value2: the group (#191: a player entered the room, or the group's wake box)
	EV_LEASHED,         // actor: gives up and walks home (#191), value: the home room, detail LeashDetail
	EV_HAUL,            // actor: a player, other: the monster whose KO paid it, value: its share, value2: the health
						// its hits took off that monster (#198: the haul is split by contribution)
	EV_DESCENT_END,     // actor: a player (one event each, in id order), other: the player who reached the exit or
						// left (-1 when every player fell), value: the haul it keeps, value2: the haul it lost,
						// detail DescentOutcome (#198)
	EV_BLOCKED,         // actor: the blocker, other: the attacker, move (attacker's), value: the stamina it cost (rounded
						// up), value2: hitstop, reaction: -1 (#492: no damage, no reaction)
	EV_PARRIED,         // never sent since the parry went (P2a, docs/research/skill-loadout.md 8.2); the slot stays so
						// the later events keep their values
	EV_GUARD_BREAK,     // actor: the blocker, other: the attacker, move (attacker's), value2: hitstop, reaction: the
						// blocker's (the guard's break_reaction), value: its frames (#492; also a vs_guard "break" move, v1).
						// The three guard events' x / z: the point in front of the blocker where the blade met the guard
	EV_HEAL,            // actor, move: the heal's move, value: the health it gave (0 at max), value2: its amount (#493),
						// detail: its amount. A regen drink (SPEC-0002, heal.ticks > 1) gives nothing on this tick
						// (value 0) and commits value2 over the next heal.ticks ticks (EV_REGEN_TICK, EV_REGEN_END)
	EV_PHASE,           // actor: a monster whose health fell below its brain's next phase (v1), value: the phase
						// number (1..n); its transition move, if any, starts on its next free tick
	EV_HAZARD,          // actor: the owner, move: the move that spawned it, value: fuse ticks, value2: the hazard
						// slot, detail: radius in mm, x / z: the centre (v1: a delayed ground hit)
	EV_HAZARD_BURST,    // actor: the owner, move, value: players hit, value2: the slot, detail: radius in mm, x / z
	EV_MANA_BLOCKED,    // actor, move, value mana (rounded down): too little mana to start the move (v1)
	EV_CONTROL_LIMIT,   // actor: it reached the control limit (#587, ControlDef): unflinchable for value ticks
	EV_SPAWN,           // actor: a new actor in its slot (#589: spawn, spawn_level or a world command), value: its
						// generation, value2: its team
	EV_DESPAWN,         // actor: its slot is free (#589), value: the generation that left
	EV_BODY,            // actor: a KO'd actor settled into a body (#589, death.settle_frames), value: the body's index
						// in State::bodies; its despawn follows. x / z: where it lies
	EV_SPAWN_REFUSED,   // a world command's spawn changed nothing (#589): detail SpawnRefusal, value: the command's
						// index among this tick's world commands; x / z: the spot asked for
	// The raid (#601, raid.h): declared with the layout, emitted by the rules that follow (#602 to #605).
	EV_ITEM,            // actor: a player, value: RaidOp, value2: the item's def, detail: from and to (raid_item_detail)
	EV_ITEM_REFUSED,    // actor, value: RaidOp, value2: the item's def (-1 when none), detail ItemRefusal
	EV_SEAM_CHANNEL,    // actor: a player starts tearing, value: the seam
	EV_SEAM_CHANNEL_END,// actor, value: the seam, detail ChannelEnd
	EV_SEAM_OPEN,       // actor: who tore it, value: the seam, x / z: where it stands
	EV_SEAM_SHUT,       // value: the seam (open -> healed shut)
	EV_SEAM_READY,      // value: the seam (shut -> can be torn again)
	EV_EXTRACT,         // actor: a player leaves the raid with what it carries, value: the seam
	EV_RAID_END,        // the raid is over (every player out, or the timer), value: the tick
	// Projectiles (part 7, #593).
	EV_PROJECTILE,      // actor: the caster, move: its move, value: the projectile slot, value2: the move's projectiles
						// entry, x / z: where it starts
	EV_PROJECTILE_END,  // actor: the caster, other: the actor it met (-1 when none), move, value: the slot, detail
						// ProjectileEnd, x / z: where it ended
	EV_CHECKPOINT,      // actor, value index into the opt-in traversal checkpoint definitions; no healing
	// Downed and revive (#836, downed.h).
	EV_DOWN,            // actor: a player goes down, other: the attacker, value: the pool in ticks (down.bleed_ticks)
	EV_REVIVE,          // actor: reviver, other: down player, value: channel ticks, value2: uses a stone (0/1)
	EV_REVIVE_END,      // actor: the reviver, other: the down player, detail ReviveEnd
	EV_REVIVED,         // actor: the revived player stands, other: the reviver, value: its health
	EV_DOWN_OUT,        // actor: a down player dies, other: its downer (#981; -1 for raid), detail DownOut; ko follows
	EV_STOREY,          // actor: a player handed to another storey (#739), value: the storey, x / z: where it stands now
	// Searching (#1010, search.h).
	EV_SEARCH_OPEN,     // actor: a player opens a place, value: its RaidPlace, value2: its index
	EV_SEARCH_REVEAL,   // actor, value: the place, value2: its index, detail: the slot revealed (-1: an empty place's
						// scan ended, nothing here)
	EV_SEARCH_CLOSE,    // actor, value: the place, value2: its index, detail SearchEnd
	// The Weeping Falls objectives (#1209, objectives.h): declared with the layout, emitted by the rules that follow.
	EV_TOLL,            // the great bell (#1213): value TollKind, value2: the place (-1 when none), x / z: where it
						// tolls; at most one a place per toll_cooldown_ticks, same-tick tolls in place order
	EV_INTERACT,        // actor: a player starts channelling, value: the place (#1213)
	EV_INTERACT_END,    // actor, value: the place, detail ChannelEnd (#1213)
	EV_WARDED,          // actor: the warded boss, other: the attacker, move (the attacker's, -1 when none): the hit
						// took no damage (#1215)
	EV_WAKE,            // actor: the boss wakes, for good (#1215)
	EV_HOLD_DONE,       // the bell hold filled, value: its progress ticks, x / z: its centre (#1215)
	EV_SIGIL_RETURN,    // value: the sigil, value2: its chest, detail: its SigilWhere now (chest, or crumbled) (#1221)
	EV_SIGIL_PULSE,     // actor: the carrier, value: the sigil, x / z: where the carrier stands (#1221)
	EV_DOOR,            // actor: the player whose lever opened it (-1 when it closes), value: the door, detail
						// DoorPhase: its phase now (#1224)
	EV_GROUND_RESCUE,   // actor: put back on the ground it last stood on (#1277), value: the storey it fell on, x / z:
						// where it fell (sim plane), value2: the storey it is put back on
	EV_PASSIVE,         // actor, value: a bit per PassiveEffect that landed this tick (skills_v2 step 7, step_passives)
	EV_GADGET,          // actor, value: GadgetKind (1=flare, 2=smoke); p=position, q=duration_ticks (Epic 12)
	EV_ITEM_SHATTER,    // actor, value: item_def_index, v2: scrap_gold awarded when lives hit 0 (Epic 12)
	EV_SEAM_CHARGE,     // actor: who triggered it, value: the seam, x / z: where it stands (2-stage extraction charge)
	// Heal over time (SPEC-0002, regen.cpp): a belt drink with heal.ticks > 1 commits a regen on its heal frame.
	EV_REGEN_TICK,      // actor, move: the drink's, value: health still to come, value2: ticks left, detail: the dose.
						// Once a second of regen (kRegenTickEvery ticks), not every tick: the client interpolates
	EV_REGEN_END,       // actor, move: the drink's, value: health it never gave, detail RegenEnd
	// The execute finisher (SPEC-0001 AC-7, execute.cpp).
	EV_EXECUTE,         // actor: the executor starts, other: the down rival, value: the channel (down.execute_ticks)
	EV_EXECUTE_END,     // actor: the executor, other: the down rival, detail ReviveEnd (done: down_out finished follows)
	EV_MARK,            // SPEC-0022: actor Ranger, other target, value ticks left
	EV_MARK_END,        // actor Ranger, other target, detail MarkEnd
	EV_COUNT
};

enum MarkEnd : int32_t {
	MARK_EXPIRED = 0,
	MARK_REPLACED,
	MARK_TARGET_DOWN,
	MARK_TARGET_OUT
};

// How a projectile ended (#593): EV_PROJECTILE_END's detail.
enum ProjectileEnd : int32_t {
	PROJ_END_ROCK = 0, // a wall or a pillar that blocks hits
	PROJ_END_GROUND,   // the ground under it
	PROJ_END_EXPIRED,  // its lifetime ran out, or its caster's slot was freed or reused
	PROJ_END_ACTOR,    // it met an actor: a hit (EV_HIT, its projectile field) or a guard (blocked or broken)
};

// Why a raid action changed nothing (#601): EV_ITEM_REFUSED's detail.
enum ItemRefusal : int32_t {
	REFUSE_REACH = 0, // the container or the seam is out of reach
	REFUSE_FULL,      // no free slot where the item goes
	REFUSE_EMPTY,     // nothing in the slot it comes from
	REFUSE_WRONG_SLOT,// the item does not go in that worn slot
	REFUSE_DEAD,      // the actor is down
	REFUSE_OVER,      // the actor is out of the raid, or the raid is over
	// A tear's own (#604, seams.cpp):
	REFUSE_EARLY,     // the raid tick has not reached seam.first_tear_tick
	REFUSE_BUSY,      // the seam is open, someone is tearing it, or the actor is tearing one already
	REFUSE_SHUT,      // the seam is healed shut
	// #836 (downed.cpp):
	REFUSE_DOWNED,    // the actor is down: every raid action but a tear waits for its revive (#1088)
	REFUSE_NOT_DOWN,  // revive: the target is not a down squadmate
	// #1010 (search.cpp):
	REFUSE_UNREVEALED,// take: the slot is not revealed to the taker yet (value2 stays -1: the item is not named)
	// #1209 (objectives.h), for the rules that follow:
	REFUSE_LOCKED,    // the reliquary before its boss died, or its chest before it is unsealed (#1222)
	REFUSE_KEY,       // the reliquary: the actor carries no Bell sigil (#1222)
	REFUSE_OPEN,      // a lever: its door is open already (#1224)
	REFUSE_ONE_SIGIL, // take: the taker carries a Bell sigil already (#1221)
	REFUSE_STACK,     // split or merge (#1353): not one item, it does not stack, or the count does not fit
	REFUSE_WRONG_CLASS,
	REFUSE_SAFE_SLOT, // split (#1999): only a valuable or a key goes into the safe slot, bag 0
	REFUSE_SQUADMATE, // execute (SPEC-0001 AC-7): the down player is on the actor's own team
	REFUSE_FULL_HEALTH, // SPEC-0017: a healing potion used from a utility slot at full health; nothing is used
	REFUSE_NO_REVIVE_ITEM, // SPEC-0003: a stranger revive requires a carried stone
};

// How a tear's channel ended (#601): EV_SEAM_CHANNEL_END's detail.
enum ChannelEnd : int32_t {
	CHANNEL_DONE = 0, // the seam is torn open
	CHANNEL_HIT,      // any hit broke it
	CHANNEL_MOVED,    // the player moved
	CHANNEL_COMMAND,  // an attack, a dodge or another command
	CHANNEL_REACH,    // the player left the seam's reach
	CHANNEL_KO,       // the player went down
};

// How a regen ended (SPEC-0002): EV_REGEN_END's detail.
enum RegenEnd : int32_t {
	REGEN_DONE = 0,  // the whole dose was given (health above max_hp is lost, the dose still ends on schedule)
	REGEN_DOWNED,    // the actor went down or was KO'd: no further health
	REGEN_REPLACED,  // a second drink committed: its fresh dose replaces what was left (never stacks)
};

// EV_ITEM's detail: where the item came from and went, a RaidPlace and an index each (both below 256).
constexpr int32_t raid_item_detail(int from_place, int from_index, int to_place, int to_index) {
	return ((from_place & 0xff) << 24) | ((from_index & 0xff) << 16) | ((to_place & 0xff) << 8) | (to_index & 0xff);
}

// Why a world command's spawn was refused (#589): EV_SPAWN_REFUSED's detail.
enum SpawnRefusal : int32_t {
	SPAWN_NO_SLOT = 0,  // every actor slot is live
	SPAWN_UNKNOWN_KIND, // no such kind, or a player kind (a world spawn is a level monster)
	SPAWN_IN_ROCK,      // the spot is inside a wall or a pillar
	SPAWN_BAD_TEAM,     // the team is outside [0, kMaxSquad]
	SPAWN_BAD_ROOM,     // the room is not one of the level's rooms (nor -1, the room at the spot)
};

enum HitDetail : int32_t {
	HIT_NORMAL = 0, // the reaction starts
	HIT_JUGGLE,     // airborne target: lift and gravity, no new reaction
	HIT_ARMOR,      // the target's armor window, its kind's poise or its control limit (#587) ignored the reaction
	HIT_DOWN,       // target down, getting up or in a knockdown arc: damage only
	HIT_DOWNED,     // #836: a down player: its pool drains, no reaction, no knockback
};

enum LeashDetail : int32_t {
	LEASH_LOST_SIGHT = 0, // it has not seen its target for leash.lost_sight_frames (#1275)
	LEASH_RADIUS,         // it is more than leash.radius_m from its spawn point
};

// How a descent ended (#198): State::descent and EV_DESCENT_END's detail.
enum DescentOutcome : int32_t {
	DESCENT_RUNNING = 0, // not over (and always, in a level without an exit: the court)
	DESCENT_CLEARED,     // a live player stood inside the level's exit: everyone keeps the whole haul
	DESCENT_FELL,        // every player is down: each keeps 1 - haul.loss_on_fall of its haul, rounded down
	DESCENT_LEFT,        // a live player sent LEAVE: each keeps 1 - haul.loss_on_leave, rounded down
};

enum DropDetail : int32_t {
	DROP_EXPIRED = 0,   // the buffer ran out: no window opened for it in buffer_frames
	DROP_SUPERSEDED,    // a newer press started a move first (the latest press wins)
	DROP_EMPTY,         // #591: the move's belt slot holds none (a tonic with an empty belt)
	DROP_FULL,          // #699: the sequence queue holds kBufferSlots presses already; this one never joined it
	DROP_DOWNED,        // #836: the actor is down: every command is dropped
	DROP_FULL_HEALTH,   // #1499: a belt heal (a tonic, a potion) at full health: nothing starts, nothing is used
	DROP_BUSY,          // SPEC-0017: a belt heal pressed while a belt heal (the drink) runs: dropped at once, nothing used
};

// Frame data of one hit, for the training dummy's per-hit line (EV_HIT only).
// Frames are move frames (1-based, as in the move files). Advantage counts
// the ticks between the attacker and the target getting control back after
// the shared hit-stop: positive = the attacker acts first. With the target's
// hitstun L, the hit on attacker frame F and the attacker free again on frame
// A (the move's length + 1, or a cancel frame), advantage = L + 1 + F - A.
struct HitFrameData {
	int32_t frame = 0;      // attacker's move frame on the hit tick
	int32_t startup = 0;    // the move's phases
	int32_t active = 0;
	int32_t recovery = 0;
	int32_t held = 0;       // charge moves: frames held at the hold frame (adds to startup)
	int32_t level = -1;     // charge moves: the level index the hit used; -1 otherwise
	int32_t combo = 0;      // the target's combo count including this hit
	int32_t stun = -1;      // slide reactions: hitstun frames after hit-stop; -1 when there is no fixed
							// number (launch, knockdown, juggle, armor, down)
	int32_t advantage = 0;  // on hit, when the attacker's move runs out (valid when stun >= 0)
	int32_t cancel = 0;     // first frame after the hit with an open cancel window; 0 = none
	int32_t cancel_advantage = 0; // on hit when cancelling on that frame (valid when stun >= 0 and cancel > 0)
	int32_t move_cancel = 0;      // the move's move_cancel frame, when it comes after the hit; 0 = none
	int32_t move_cancel_advantage = 0; // on hit when walking out on that frame (valid when stun >= 0 and move_cancel > 0)
};

struct Event {
	uint64_t tick = 0;
	int32_t type = 0;
	int32_t actor = -1;
	int32_t other = -1;
	int32_t move = -1;
	int32_t value = 0;
	int32_t value2 = 0;
	int32_t reaction = -1;
	int32_t detail = 0;
	HitFrameData hit; // EV_HIT only
	int32_t hazard = -1; // EV_HIT from a hazard's burst: its slot; -1 for a hitbox's hit
	int32_t projectile = -1; // EV_HIT and EV_EVADE from a projectile (#593): its slot; -1 otherwise
	float x = 0;         // EV_HAZARD, EV_HAZARD_BURST: the hazard's centre; the guard events: the contact; EV_BODY,
						 // EV_SPAWN_REFUSED: the spot (world XZ, m)
	float z = 0;
};

const char *event_name(int type);
const char *mark_end_name(int detail);
const char *hit_detail_name(int detail);
const char *drop_detail_name(int detail);
const char *leash_detail_name(int detail);
const char *regen_end_name(int detail); // SPEC-0002: RegenEnd's names (done, downed, replaced)
const char *descent_outcome_name(int outcome);
const char *spawn_refusal_name(int refusal);
const char *item_refusal_name(int refusal);
const char *channel_end_name(int end);
const char *projectile_end_name(int end);

} // namespace combat
