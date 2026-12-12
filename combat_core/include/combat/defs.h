// Read-only game data loaded from poses/ JSON (see poses/README.md). None of
// this is part of State: snapshots and checksums cover only what changes per
// tick, so data can be reloaded under a running state (M2a).
#pragma once

#include "combat/aggro.h"
#include "combat/archer.h"
#include "combat/command.h"
#include "combat/lunge.h"
#include "combat/pack_group.h"
#include "combat/steering.h"
#include "combat/types.h"
#include "combat/wander.h"

#include <cstdint>
#include <limits>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace combat {

// Belt slots per actor (#591, ActorState::belt): slot 0 holds the tonics.
constexpr int kBeltSlots = 4;

// The aim's pitch (#593, World::set_move_input): radians either side of level, where a camera can look.
constexpr Real kMaxPitch = Real(1.4);

// 1-based, inclusive frame range. Empty when last < first.
struct FrameWindow {
	int first = 1;
	int last = 0;
	bool contains(int f) const { return f >= first && f <= last; }
	bool empty() const { return last < first; }
	int length() const { return empty() ? 0 : last - first + 1; }
};

enum class Shape : int32_t { Capsule = 0,
	Sphere = 1,
	Arc = 2 };
enum class Ease : int32_t { Linear = 0,
	Out = 1,
	In = 2,
	InOut = 3 };
// How a move picks its facing when it starts (#98: the camera never turns the
// character). Input: the held movement direction (camera-relative), else the
// current facing. AwayFromInput: the opposite of the held direction (the
// backstep slash steps the way the key points and slashes the other way), else
// the current facing. Command: the command's own direction (dodges). Aim (#594,
// spells): the aim's yaw (in_aim_yaw, #1067), on the first frame and on each frame of the
// move's aim_frames: the one exception to #98, "the caster turns to the aim".
enum class Facing : int32_t { Input = 0,
	AwayFromInput = 1,
	Command = 2,
	Aim = 3 };
enum class MoveKind : int32_t { Attack = 0,
	Dodge = 1,
	Jump = 2,
	Guard = 3 };
// What a guard does with a move's hits (v1, a move's "vs_guard"). Block: a guard
// covering it blocks or parries it. Break: it breaks any guard it meets.
// Unblockable: it lands through a guard as a plain hit (#492's "unblockable": true reads as this).
enum class VsGuard : int32_t { Block = 0,
	Break = 1,
	Unblockable = 2 };
enum class ReactionType : int32_t { Slide = 0,
	Launch = 1,
	Knockdown = 2 };

struct HitboxDef {
	FrameWindow frames;
	Shape shape = Shape::Capsule;
	Vec3 a; // capsule end, or sphere centre; local [right, up, forward]
	Vec3 b; // capsule other end; an arc's axis is a..b (feet + [0, y_lo, 0] .. [0, y_hi, 0])
	Real radius = 0; // capsule and sphere radius; an arc's outer radius
	int group = 0;
	// #440: this hitbox's own reaction, over the move's and a charge level's; empty = theirs.
	std::string reaction_name;
	int reaction = -1;
	// Arc (#25): a ring sector around the actor's vertical axis, from `inner` to
	// `radius`, angles from the facing (degrees, positive to the right), over the
	// height band [y_lo, y_hi] above the feet. The edges' local [right, forward]
	// directions are filled by the loader with det_sin / det_cos.
	Real inner = 0;
	Real angle_from = 0;
	Real angle_to = 0;
	Real y_lo = 0;
	Real y_hi = 0;
	Real from_r = 0;
	Real from_f = 1;
	Real to_r = 0;
	Real to_f = 1;
};

struct RootMotionDef {
	FrameWindow frames;
	Real forward = 0;
	Real right = 0;
	Ease ease = Ease::Linear;
};

struct CancelDef {
	FrameWindow frames;
	std::vector<std::string> into_names;
	MoveMask into_mask = 0; // resolved move indices
};

// Startup steering (#70): inside `frames` the move turns toward the held
// direction (away from it for facing: away_from_input) by at most the cap per
// tick, then facing locks. Nothing held: no turn (#98). Ticks held at a
// charge's hold frame steer too.
struct SteerDef {
	bool enabled = false;
	FrameWindow frames;
	Real max_deg_per_frame = 0;
	Real cos_max = 1; // det_cos / det_sin of the cap, filled by the loader
	Real sin_max = 0;
};

// Momentum (#71): the walk or run speed of the tick before the move starts,
// times `fraction` and times how far the move's facing agrees with the walk
// (none when it points back), carries the actor forward over the move's first
// `frames` frames, decaying linearly to 0.
struct CarryDef {
	bool enabled = false;
	Real fraction = 0;
	int frames = 0;
};

// Jump (#96): the move's startup frames are the take-off on the ground, the
// feet leave on the first active frame at takeoff_mps (vertical), the actor
// flies under gravity_mps2 (#2039; 0: the arena's), the touchdown tick the first
// recovery frame (the landing). Active must equal the flight (checked at
// link). Horizontal: the walk speed of the tick before the jump, kept through
// take-off and flight, steered in the air toward the held direction by at most
// air_steer_mps2, and eased to 0 over the landing. A move with
// from_move_cancel may also start in any move's move_cancel window.
struct JumpDef {
	bool enabled = false;
	Real takeoff_mps = 0;
	Real air_steer_mps2 = 0;
	Real gravity_mps2 = 0; // #2039: the flight's own gravity (the Rig v2 jump's 19.5); 0 = arena.json's
	bool from_move_cancel = false;
	bool in_air = false; // double jump: launches upward from mid-air and preserves/redirects horizontal speed
};

// Drop (#294, the air slash): an attack started in the air comes down over
// `frames`, from the height it started at (ActorState::move_origin.y) to the
// floor along `ease`, touching down on the window's last frame; optional
// min_height_m / boost_m / lift_frames vault and hold in the air before falling.
struct DropDef {
	bool enabled = false;
	FrameWindow frames;
	Ease ease = Ease::Linear;
	Real min_height_m = 0;
	Real boost_m = 0;
	int lift_frames = 0;
};

struct ArmorDef {
	FrameWindow frames;
	std::vector<std::string> ignores_names;
	uint32_t ignores_mask = 0; // resolved reaction indices
};

struct ChargeLevelDef {
	std::string name;
	int hold_frames = 0;
	Real damage_mult = 1;
	int hitstop = 0;
	std::string reaction_name;
	int reaction = -1;
};

struct ChargeDef {
	bool enabled = false;
	bool hold_on_skill = false;
	int hold_frame = 0;
	int max_hold_frames = 0;
	std::vector<ChargeLevelDef> levels;
};

// Extra damage against a target already in a reaction (#132: the finisher on a
// staggered target), decided when the hit is gathered.
struct TargetBonusDef {
	bool enabled = false;
	std::string reaction_name;
	int reaction = -1;
	Real damage_mult = 1;
};

// Hazards (v1, a move's "hazards"): on move frame `frame` the move spawns
// `count` delayed ground hits round a centre: for a kind with a brain (a monster)
// its brain target, else the monster itself; for any other owner (a player's spell,
// #594) where its aim meets the ground when the hazard is ground-aimed
// (ground_aim in hazards.cpp), else the owner itself. Each sits at a distance rolled in [ring_min, ring_max]
// metres, the count spread evenly round the circle from a rolled start angle (no
// draw when ring_max is 0: all on the centre). Each bursts fuse_frames ticks later
// and hits every live actor the sides let its owner hit whose hurtbox reaches its
// circle (radius metres, never scaled by the kind) for damage x the owner's
// damage_mult, with `reaction` pushed out from the centre. Nothing homes.
struct HazardDef {
	int frame = 0;
	int count = 1;
	Real radius = 0;
	int fuse_frames = 0;
	int damage = 0;
	std::string reaction_name; // empty = none
	int reaction = -1;
	int hitstop = -1; // -1 = the reaction's
	Real ring_min = 0;
	Real ring_max = 0;
	// "aim": "ground" (#594): the centre is where the ray from from_height_m above the caster's feet (times the
	// kind's scale) along its aim (in_aim_yaw, in_pitch) meets the ground, at most aim_max_m from the caster in XZ,
	// pulled back to the near side of rock that blocks hits. aim_max_m and from_height_m are 0 unless aimed.
	bool aim_ground = false;
	Real aim_max_m = 0;
	Real from_height_m = 0;
};

// Projectiles (part 7, #593, a move's "projectiles"): on move frame `frame` the move spawns a projectile at
// from_height_m above the caster's feet and from_forward_m ahead of it (both times the kind's scale), flying at
// speed_mps along the caster's aim on that tick (in_aim_yaw and in_pitch), pulled down by `gravity` m/s^2 (0: a
// straight flight). It lives lifetime_frames ticks. Its swept path meets rock that blocks hits, the ground, and
// the hurtbox, widened by `radius`, of every actor the sides let its team hit (never its caster): rock and the
// ground end it; a dodge's i-frames let it through; a raised guard facing it takes it (block or break);
// otherwise it hits for damage (times the caster's multipliers, as a blade's hit) with `reaction`, pushed along
// its flight, and ends.
struct ProjectileDef {
	int frame = 0;
	Real speed_mps = 0;
	Real radius = 0;
	int lifetime_frames = 0;
	Real gravity = 0;
	int damage = 0;
	std::string reaction_name; // empty = none
	int reaction = -1;
	int hitstop = -1; // -1 = the reaction's
	Real from_height_m = 0;
	Real from_forward_m = 0;
	Real right_m = 0;
	Real yaw_deg = 0;
	Real pitch_deg = 0;
	int hit_group = -1;
	int pierce_count = 0;
};

// The guard (#492, kind "guard", its "guard" block): the move raises the guard
// over frames 1 .. from_frame - 1 and waits at hold_frame while the key that
// started it is held (HELD_GUARD, released by GUARD_RELEASE); then it
// plays out (the lowering). The guard is up on frames from_frame .. hold_frame
// and covers arc_deg around the facing. A hit there that is not unblockable
// does no damage and starts no reaction; it costs stamina_per_damage times its
// damage (no parry since P2a, docs/research/skill-loadout.md 8.2), pauses the regen,
// and slides the blocker pushback_m back over pushback_frames; a hit that would
// take the stamina below 0 (or any hit of a vs_guard "break" move, v1) breaks
// the guard into break_reaction lasting break_stagger_frames. Every number is frame data (round 52's tempo, #495).
// #570: an attack that lists the guard among its cancels starts it from its own frame attack_cancel_from (0 = only
// inside its cancel windows), and a reaction named in reaction_cancels starts it on the ground after the hit-stop.
struct GuardDef {
	bool enabled = false;
	int from_frame = 0;
	int hold_frame = 0;
	Real arc_deg = 0;
	Real cos_half = 0; // det_cos of half the arc, filled by the loader
	Real stamina_per_damage = 0;
	int chip_permille = 0; // of a blocked hit, still to health (the Assassin's dagger guard; 0 on a shield)
	Real pushback_m = 0;
	int pushback_frames = 0;
	std::string break_reaction_name;
	int break_reaction = -1;
	int break_stagger_frames = 0;
	int attack_cancel_from = 0;
	std::vector<std::string> reaction_cancel_names;
	uint32_t reaction_cancel_mask = 0; // resolved reaction indices
};

// The launcher's heal (#493, its "heal" block): on move frame `frame`, hit or
// miss, the attacker gets `amount` health back up to its max_hp when its own
// heal timer (ActorState::heal_cooldown, cooldown_frames, apart from the
// move's) is ready. With interrupt_on_damage, a damaging hit taken before that
// frame loses this swing's heal (the timer is not spent; the swing goes on).
// cooldown_frames 0 (v1's drink_tonic): no timer, the heal neither waits for
// nor starts the launcher's.
constexpr int kMaxRegenTicks = 3600;  // SPEC-0002 §4: heal.ticks and items.json stats.heal_ticks in [1, 3600]
constexpr int kMaxRegenDose = 100000; // and heal.amount, stats.heal in [1, 100000]
// ticks (SPEC-0002, optional, 1 to kMaxRegenTicks, default 1): over how many ticks the amount comes. 1 is the
// instant heal; above 1 only a belt move (a drink) may have it: its heal frame commits a regen (regen.cpp) that gives
// floor(amount * (k + 1) / ticks) - floor(amount * k / ticks) on the k-th tick after it. Real time: tempo leaves it.
struct HealDef {
	bool enabled = false;
	int amount = 0;
	int ticks = 1;
	int frame = 0;
	int cooldown_frames = 0;
	bool interrupt_on_damage = false;
};

struct MoveDef {
	int32_t scales_with = 0; // #1336: a PowerTag (gear_tiers.h): what gear power reaches this move's hits
	std::string name;
	MoveKind kind = MoveKind::Attack;
	int startup = 0;
	int active = 0;
	int recovery = 0;
	bool from_idle = false;
	Facing facing = Facing::Input;
	int damage = 0;
	std::string reaction_name; // empty = none
	int reaction = -1;
	int hitstop = -1; // -1 = use the reaction's
	TargetBonusDef target_bonus;
	int cooldown_frames = 0;
	Real stamina_cost = 0;
	FrameWindow invulnerable;
	std::vector<HitboxDef> hitboxes;
	std::vector<RootMotionDef> root_motion;
	std::vector<CancelDef> cancel;
	std::vector<ArmorDef> armor;
	ChargeDef charge;
	int move_cancel = 0; // first frame a held movement key ends the move and walks (#69); 0 = never
	SteerDef steer;
	CarryDef carry;
	JumpDef jump;
	DropDef drop;
	GuardDef guard;
	HealDef heal;
	std::vector<HazardDef> hazards;    // v1
	std::vector<ProjectileDef> projectiles; // part 7 (#593)
	// Facing::Aim (#594, "aim_frames"): the frames, besides the first, on which the actor turns to the camera's
	// yaw again (the release frame; a channel's active frames, so its hitboxes follow the camera). Empty = none.
	FrameWindow aim_frames;
	VsGuard vs_guard = VsGuard::Block; // v1; #492's "unblockable" is VsGuard::Unblockable
	Real mana_cost = 0;                // v1: paid at the start, like stamina_cost (the kind's "mana")
	// The belt (#591, "belt_slot"): the move starts only while the actor's belt holds one in this slot, and its heal
	// frame takes one; -1 = no belt.
	int belt_slot = -1;
	// Locomotion while casting ("cast_walk_permille"): 0 = planted/root-motion only; 1..1000 = thousandths of walk/run
	// speed moved along camera-relative WASD while keeping the move's facing (Facing::Aim strafes while aiming).
	int cast_walk_permille = 0;

	int total() const { return startup + active + recovery; }
	int first_active() const { return startup + 1; }
	int last_active() const { return startup + active; }
};

struct ReactionDef {
	std::string name;
	ReactionType type = ReactionType::Slide;
	int hitstop = 0;
	Real knockback_m = 0;
	int control_lost = 0;
	// Slide (#296): the frames the push takes, eased out from the end of the hit-stop;
	// 0 = the whole control_lost. 1..control_lost, slide reactions only.
	int knockback_frames = 0;
	// Launch (#96): rises to launch_height_m under the arena's gravity, holds
	// apex_hold_frames, falls; knockback_m is the horizontal distance of a whole
	// flight from the ground, flown at a constant speed until landing.
	Real launch_height_m = 0;
	int apex_hold_frames = 0;
	// Knockdown arc
	int arc_frames = 0;
	Real arc_height_m = 0;
	int bounces = 0;
	Real restitution = 0;
	// Launch and knockdown
	int down_frames = 0;
	int getup_frames = 0;
	// The get-up can't be hit (#587): while RP_GETUP the actor has no hurtbox for hits, hazards and projectiles
	// (no evade, no event). Launch and knockdown only; false when absent.
	bool getup_invulnerable = false;
	// #2212: a reaction that reads as another for the moves and passives that ask what a target is in (the stun
	// counts as a stagger for Reverse Stab's bonus and Opportunist); absent: only itself. Resolved at link.
	std::string counts_as_name;
	int counts_as = -1;
};

struct JuggleDef {
	Real lift_mps = 0;
	Real gravity_per_hit = 0;
	int max_lift_hits = 0;
};

// The control limit (#587, reactions.json "control"), for every actor. control_meter rises by 1 each tick the actor
// has no control (hit-stop ticks count) and falls by drain_per_tick, not below 0, each tick it has. At limit_frames
// the meter resets and the actor is unflinchable for immune_frames: hits deal damage and hit-stop as HIT_ARMOR and
// start no reaction, an airborne body takes no juggle lift, and a guard break's reaction is refused.
// Wall-clock ticks, not scaled by the tempo. limit_frames 0 (the block absent) turns the limit off.
struct ControlDef {
	int limit_frames = 0;
	int immune_frames = 0;
	int drain_per_tick = 0;
};

// Diminishing returns on crowd control (#2212, docs/design/skill-standard.md 5; New World's stun and root: research
// new-world-pve-combat.md 7.3): on one target, the casts whose hits start one of these reactions count from the first
// for window_frames wall-clock ticks. The first cast lands in full, the second with second_permille of its control,
// and from the refuse_from-th on they start nothing (damage and hit-stop, detail armor). One cast is one attacker and
// one move, so every hit of a multi-hit skill counts as its first did. Absent or null: off.
struct ReturnsDef {
	std::vector<std::string> reaction_names;
	uint32_t mask = 0; // resolved at link
	int window_frames = 0;
	int second_permille = 1000;
	int refuse_from = 0; // 0: off
};

struct ReactionTable {
	bool loaded = false;
	std::vector<ReactionDef> reactions; // in id order after link (GameData::reaction_ids)
	JuggleDef juggle;
	ControlDef control;
	ReturnsDef returns; // #2212
};

struct CommandBinding {
	std::vector<std::string> move_names;
	std::vector<int> moves; // resolved, priority order
	std::vector<std::string> upgrade_names;
	MoveMask upgrades_mask = 0;
	bool has_dir = false;
	Real dir_x = 0; // camera space, x right
	Real dir_z = 0; // camera space, z back
};

// One attack a brain may roll (#212): its command (resolved at link to the
// first of the kind's moves for it that starts from idle), its weight among all
// the brain's attacks, and the centre-to-centre distance band it is used in.
struct BrainAttackDef {
	std::string command_name;
	int command = -1; // resolved at link
	int move = -1;    // resolved at link: the move the command starts from idle
	int weight = 0;
	Real range_min = 0;
	Real range_max = 0;
};

// ActorState::brain_state (#212). Appended, never renumbered.
enum BrainState : int32_t {
	BRAIN_IDLE = 0,   // no target: stands still, sends nothing
	BRAIN_CHASE = 1,  // free, a target: runs at it and rolls attacks
	BRAIN_ATTACK = 2, // its move or a reaction is running: no commands
	BRAIN_SLEEP = 3,  // a level monster asleep (#191): stands still, sends nothing
	BRAIN_HOME = 4,   // a level monster that leashed (#191): walks to its spawn point, no commands
	BRAIN_WANDER = 5, // a level monster asleep on its wander route (terrain M32, wander.h): walks, sends no commands
};

// The monster brain (#212, poses/actors.json "brain"; absent = no brain): the
// nearest live player kind within sight_m is the target; it runs at it, rolls
// an attack every roll_every_frames free ticks beyond melee_m and every free
// tick within it, and waits out its moves. The states are code (brain.cpp).
// A brain phase (v1, the brain's "phases", in order): the first tick the
// actor's health is below hp_below x its max_hp it enters the phase (event
// phase), plays transition_move (if any) on its next free tick, and from then
// on rolls from the phase's attacks every roll_every_frames, its hits dealing
// damage_mult x more.
struct BrainPhaseDef {
	Real hp_below = 0;
	std::vector<BrainAttackDef> attacks;
	int total_weight = 0;
	int roll_every_frames = 0;
	std::string transition_move_name; // empty = none
	int transition_move = -1;          // resolved at link
	Real damage_mult = 1;
};

struct BrainDef {
	bool enabled = false;
	Real sight_m = 0;
	Real melee_m = 0;
	int roll_every_frames = 0;
	std::vector<BrainAttackDef> attacks;
	int total_weight = 0; // the attacks' weights summed, filled by the loader
	// Kiting (v1, "keep_m": [min, max]): a ranged kind backs straight away from
	// its target while closer than keep_min, walks at it only beyond keep_max,
	// and stands between; it rolls every roll_every_frames free ticks wherever it
	// is (every free tick within melee_m, as any brain).
	bool keep = false;
	Real keep_min = 0;
	Real keep_max = 0;
	std::vector<BrainPhaseDef> phases; // v1, by falling hp_below
};

// Travelling attacks drive the target (#478, poses/actors.json "travel_block";
// absent = off): while the kind runs one of these moves and its root motion
// steps forward, a body in its path stops it at contact along its facing
// (no sideways slide) before the move's first active frame, and from it gives
// way along the facing (separate_actors). Only mode "drive" exists.
// Reeling and downed bodies (#486, variant B; each absent = #478's rule):
// "reeling": "drive_standing" drives a body in RP_SLIDE from the move's first
// frame; "downed": {"pass": true} takes a lying body's (RP_DOWN) pushbox away
// against this player kind, and a body getting up under it is pushed out alone
// by at most getup_push_m per tick.
struct TravelBlockDef {
	bool enabled = false;
	std::vector<std::string> move_names;
	MoveMask moves_mask = 0; // resolved at link
	bool drive_standing = false;
	bool downed_pass = false;
	Real getup_push_m = 0; // > 0 when downed_pass
};

// The stagger limiter (#2147, poses/actors.json kinds.<kind>.stagger_limit; its numbers in poses/balance.json fighters;
// absent or null: none, so a kind whose base has one drops it with null). After `count` reactions from `reaction_names`
// land in a row, more of them start nothing for cooldown_frames ticks: the hit deals its damage and hit-stop with
// detail armor, as poise does. The run clears reset_frames ticks after the last hit taken. The reactions not listed
// (a skill's stagger, a push stagger, a knockdown, a launch) always land, still subject to poise, armour and the
// control limit, and never count. Wall-clock ticks, not scaled by the tempo, like the control limit.
struct StaggerLimitDef {
	int count = 0; // 0: no limiter
	std::vector<std::string> reaction_names;
	uint32_t mask = 0; // resolved reaction indices
	int cooldown_frames = 0;
	int reset_frames = 0;
};

// A player class (#1758, poses/actors.json kinds.<kind>.class; never inherited through base): `moves` only this kind
// may start, `skills` its skill bar may bind, `skill_cancels` the moves whose cancel windows open the bar's skills.
struct ClassDef {
	std::vector<std::string> move_names;
	std::vector<std::string> skill_names;
	std::vector<std::string> skill_cancel_names;
	MoveMask moves_mask = 0; // resolved at link
	MoveMask skills_mask = 0;
	MoveMask skill_cancels_mask = 0;
};

struct ActorKindDef {
	std::string name;
	std::string equipment_class;
	bool player = false;
	int max_hp = 0;
	bool infinite_hp = false;
	Real hurt_radius = 0; // hurtbox: what hits test against (#25: covers the body's silhouette)
	Real hurt_height = 0;
	Real push_radius = 0; // pushbox: body collision with actors and the arena (#25: split from the hurtbox)
	// Size and damage (#214, poses/actors.json "scale", "damage_mult"; 1 when
	// absent). The loader multiplies the hurtbox and pushbox by scale; the kind's
	// moves' hitboxes and root motion are multiplied where they apply (hits.cpp,
	// world.cpp). damage_mult multiplies the damage of every hit the kind lands.
	Real scale = 1;
	Real damage_mult = 1;
	// Poise (v1, poses/actors.json "poise": reaction names; absent = none): the kind never takes these
	// reactions; such hits deal damage and hit-stop with detail armor, as a move's armor window does, so a
	// light chain cannot hold a heavy or a boss in hitstun.
	std::vector<std::string> poise_names;
	uint32_t poise_mask = 0; // resolved reaction indices
	// Stagger (2026-11-30, poses/actors.json "stagger_permille", tuned in poses/balance.json; 1000 when absent): the
	// slide reactions (flinch, heavy flinch, push stagger, stagger, parried, guard broken) on this kind lose control
	// and slide for this share of the table's frames and metres; 0: they never land, the hit deals damage and
	// hit-stop and starts no reaction. Launches and knockdowns are untouched.
	int stagger_permille = 1000;
	// Shrug (2026-12-01, #2146, poses/actors.json "shrug": reaction names; absent = none): the kind takes these
	// reactions as damage and hit-stop only, detail normal and no reaction (stagger_permille 0, per reaction); unlike
	// poise the hit reads as a hit, not as armour. The player shrugs flinch and heavy flinch (New World's split).
	std::vector<std::string> shrug_names;
	uint32_t shrug_mask = 0; // resolved reaction indices
	Real run_speed = 0;  // full (run) speed in m/s, the default; keyboard input is always full magnitude
	Real walk_speed = 0; // full speed while walking is toggled on (WALK_TOGGLE, #174), <= run_speed
	// Movement weight (#155, poses/actors.json "movement"): walking speeds up at
	// accel_mps2 and slows (key released, or braking for a reversal) at
	// decel_mps2; while moving, the heading turns toward the held direction at
	// most turn_deg_per_s; a held direction more than reverse_deg from the
	// heading brakes to a stop first, then sets off the new way.
	Real accel_mps2 = 0;
	Real decel_mps2 = 0;
	Real turn_deg_per_s = 0;
	Real reverse_deg = 0;
	Real turn_cos = 1;     // derived: cos / sin of the turn per tick
	Real turn_sin = 0;
	Real reverse_cos = -1; // derived: cos(reverse_deg)
	// Sprint (#175, poses/actors.json "sprint"; absent = the kind cannot sprint):
	// with Shift + W held (HELD_SPRINT) and a direction held, walking speeds up
	// from run_speed to sprint_speed at sprint_accel_mps2 (below run_speed at
	// accel_mps2), drains sprint_stamina_per_s with no regeneration, drops to
	// the run at 0, and starts only with at least sprint_min_stamina.
	Real sprint_speed = 0; // 0 = no sprint
	Real sprint_accel_mps2 = 0;
	Real sprint_stamina_per_s = 0;
	Real sprint_min_stamina = 0;
	// The sprint lock after a hit (P6, #2149, poses/actors.json "hit_sprint_lock_frames", tuned in poses/balance.json;
	// 0 when absent: none): a hit that damages the actor ends its sprint as a reaction does (a Shift + W held is kept)
	// and the sprint cannot start for this many wall-clock ticks (hit-stop included, never stretched by the tempo).
	int hit_sprint_lock_frames = 0;
	Real stamina_max = 0;
	Real stamina_regen_per_s = 0;
	int stamina_regen_delay = 0;
	// Mana (v1, poses/actors.json "mana"; absent = none): spells pay MoveDef::mana_cost from it at the start;
	// it regenerates at mana_regen_per_s, mana_regen_delay ticks after the last payment.
	Real mana_max = 0;
	Real mana_regen_per_s = 0;
	int mana_regen_delay = 0;
	Real spawn_x = 0;
	Real spawn_z = 0;
	Real spawn_yaw_deg = 0;
	// Death (#208, poses/actors.json "death"; optional): the hit that KOs the
	// actor starts death_reaction (a knockdown) unless it is airborne or already
	// down; it lies down for good, and respawn_frames ticks after the KO it comes
	// back at its spawn point. 0 = never.
	std::string death_reaction_name = "knockdown";
	int death_reaction = -1; // resolved at link
	int respawn_frames = 0;
	// death.settle_frames (#589; optional, 0 = never): that many ticks after its KO, once its death reaction lies
	// down and stops moving, an actor that will not respawn becomes a body (State::bodies) and frees its slot.
	int settle_frames = 0;
	// The combat stance (#497, poses/actors.json "combat_stance_ticks"; optional, 0 = never): World::in_combat()
	// holds this many ticks after the actor's last attack or block start, or hit dealt, taken or blocked.
	// Presentation only reads it (the two-handed ready stance); it changes no hit.
	int combat_stance_ticks = 0;
	BrainDef brain;
	int buffer_frames = 0;
	// Ability queuing (#135): a press whose buffer life runs out while a move
	// runs is kept until the move lets it start (or ends). Off: the plain
	// buffer_frames buffer.
	bool queue_abilities = true;
	// The sequence queue (#699): with queue_abilities, presses made during a
	// move play in the order pressed instead of the latest one winning
	// (World::consume_sequence). Off: the latest press wins (#135).
	bool queue_sequence = false;
	// Hold to repeat (#157): while left mouse is held (LIGHT_HOLD) and nothing
	// waits in the buffer, the LIGHT command starts again at the first frame
	// the running move allows it (or from idle). Off: one light per press.
	bool hold_to_repeat = true;
	int chord_frames = 0;
	int double_tap_frames = 0;
	CommandBinding commands[CMD_COUNT];
	TravelBlockDef travel_block;
	LungeStopDef lunge_stop; // #1585
	ArcherDef archer;
	ClassDef cls;
	StaggerLimitDef stagger_limit; // #2147
	// A map structure has no rig, inputs, brain or pushbox. Its solid footprint
	// belongs to the level. Extend the capsule's straight side down to ground
	// so a low hit reaches even a very wide structure at its visible edge.
	bool structure = false;
	Real hurt_bottom() const { return structure ? Real(0) : hurt_radius; }
};

// The level (#187: poses/arena.json, or a Dungeon floor). Positions are world
// XZ in metres. Pushboxes collide with every wall segment and pillar; hits are
// blocked by the ones with blocks_hits (rock, big stalagmites, trunks); water is
// a closed wall that does not block hits.
struct PillarDef {
	Real x = 0;
	Real z = 0;
	Real radius = 0;
	bool blocks_hits = false; // the court's pillars block bodies only
	int team = -1; // >= 0: also a stationary, damageable structure
	int max_hp = 0;
};

// A polyline wall (a rock face, a cave outline, the rim of a pool), radius
// metres thick either side of its line; a closed one joins its last point to
// its first.
// A wall with no top: it stops a body at any height (a wall's "top_y" when the level gives none).
constexpr Real kWallNoTop = std::numeric_limits<Real>::infinity();

struct WallDef {
	int opens_on_defeat = -1; // level spawn index, or -1 for permanent masonry
	std::vector<Real> points; // x0, z0, x1, z1, ...
	bool closed = false;
	Real radius = 0;
	bool blocks_hits = true;
	// #1278: a low wall (a table's or a crate's sides, its top baked as ground): a body whose feet are at this world
	// height or over it passes (a jump onto it, a step off it). Monster paths and sight treat it as full height.
	Real top_y = kWallNoTop;
};

// One segment of a wall, filled by the loader: walls in file order, each
// wall's segments in point order (the closing one last).
struct WallSegment {
	Real ax = 0;
	Real az = 0;
	Real bx = 0;
	Real bz = 0;
	Real radius = 0;
	bool blocks_hits = true;
	bool keeper_gate = false;
	Real top_y = kWallNoTop; // WallDef::top_y
};

// A box of ground at a height (the level's "ground"): flat at `y`, or a ramp from `y` at its min side to `y_to`
// at its max side along `axis` (1 = x, 2 = z). Where boxes overlap the last in file order wins; outside every box
// the ground is at 0. Actors' pos.y is their height above the ground under them, so jumps, launches and landings
// work the same on every terrace; hit and push tests compare world heights (pos.y + ground). The ground never
// moves anyone: the level's walls keep bodies off the drops between terraces.
struct GroundTriangle {
	Vec3 a, b, c;
};

// Optional static single-surface terrain. Bins are derived at load, never combat snapshot state.
struct GroundMesh {
	Real cell_m = 0;
	int origin_x = 0, origin_z = 0, columns = 0, rows = 0;
	std::vector<GroundTriangle> triangles;
	std::vector<std::vector<int>> bins;
	bool height_at(Real x, Real z, Real &height) const;
};

struct GroundDef {
	Real min_x = 0;
	Real min_z = 0;
	Real max_x = 0;
	Real max_z = 0;
	Real y = 0;
	Real y_to = 0;
	int axis = 0; // 0 flat, 1 ramp along x, 2 ramp along z
};

enum class RoomRole { Start,
	Fight,
	Tunnel,
	Side,
	Exit };

// An axis-aligned room; ids are dense from 0 in file order.
struct RoomDef {
	RoomRole role = RoomRole::Fight;
	Real min_x = 0;
	Real min_z = 0;
	Real max_x = 0;
	Real max_z = 0;
};

// One monster a level lists (#191, the level's "spawns"; World::spawn_level()).
// It sleeps in `room` until a player enters that room, or the group's wake box
// when the group has one; then its whole group (the spawns with the same room
// and group) wakes.
struct LevelSpawnDef {
	std::string kind_name; // resolved by spawn_level()
	Real x = 0;
	Real z = 0;
	Real yaw_deg = 0;
	int room = 0;
	int group = 0;
	bool hidden = false;   // asleep: no hurtbox, no pushbox, not drawn
	bool no_leash = false; // never gives up, may leave its room
	Real hp_mult = 1;
	Real haul_mult = 1; // scales its kind's haul.per_kind (#198: the gilded Irregular)
	// The group's wake box, filled by the loader for every spawn of a group in
	// which one spawn sets `wake` (one box per group).
	bool has_wake = false;
	Real wake_min_x = 0;
	Real wake_min_z = 0;
	Real wake_max_x = 0;
	Real wake_max_z = 0;
	std::vector<WanderPoint> wander; // its route while it sleeps (terrain M32, wander.h); empty: it stands still
	int structure_pillar = -1; // derived after parsing, never part of a monster pack
};

struct ArenaDef {
	int keeper_spawn = -1; // all encounter gates in this level guard the same encounter
	uint32_t pack_seed = 0; // #2216: mixed into the grouped packs' draw (pack_group.h); the offline raid sets one
	bool room_wake = false; // #2216: a test level written for the room wake and the whole group (aggro.h)
	bool loaded = false;
	Real ring_radius = 0; // 0 = no ring
	Real gravity = 0; // m/s^2, for jumps, launches, juggles and falls (#96)
	std::vector<PillarDef> pillars;
	std::vector<WallDef> walls;
	std::vector<WallSegment> segments; // derived from walls
	bool blocks_hits = false;          // derived: some wall or pillar blocks hits
	std::vector<RoomDef> rooms;
	std::vector<GroundDef> grounds; // in file order (empty: flat ground at 0 everywhere)
	GroundMesh ground_mesh; // optional; covered mesh points take precedence over ground boxes
	// Player kinds spawn (and respawn) here instead of at actors.json's spawn point.
	bool has_player_start = false;
	Real start_x = 0;
	Real start_z = 0;
	Real start_yaw_deg = 0;
	// The way down: a live player inside it ends the descent `cleared` (#198). A level with an exit is a descent.
	bool has_exit = false;
	Real exit_min_x = 0;
	Real exit_min_z = 0;
	Real exit_max_x = 0;
	Real exit_max_z = 0;
	std::vector<LevelSpawnDef> spawns; // in file order

	// The first room in file order whose box holds (x, z), edges included; -1 for none.
	int room_at(Real x, Real z) const;
	// The ground's height at (x, z): the last ground box holding it, edges included; 0 outside every box.
	Real ground_at(Real x, Real z) const;
};

// The Dungeon's rules (#191, poses/dungeon/rules.json; World::load_rules).
// Leash (#1275): an awake level monster gives up when it has not seen its
// target for lost_sight_frames ticks in a row (sight: within sight_m, on its
// storey, no wall or rock that blocks hits on the line; re-tested every
// sight_every_ticks ticks), or when it is more than radius_m from its spawn
// point; it walks home and sleeps once within arrive_m of it. #198 adds its block.
struct LeashDef {
	int lost_sight_frames = 0;
	Real sight_m = 0;
	int sight_every_ticks = 0;
	Real radius_m = 0;
	Real arrive_m = 0;
};

// Paths (#194, rules.json "paths"; absent = monsters walk straight): the walk
// grid's cell size, how often a path is re-planned, how far past its room's
// edges a room-bound search reaches (through the room's openings), and how many
// path cells past the first step the waypoint walk looks at (#622).
struct PathsDef {
	bool enabled = false;
	Real cell_m = 0;
	int replan_frames = 0;
	Real opening_m = 0;
	int lookahead_cells = 0;
};

// The haul (#198, rules.json "haul"; absent = no haul and no loss): what a
// monster's KO in a descent pays, by kind name (a name no kind has is ignored;
// a kind it lacks pays 0), split among the players by contribution; and the
// share of each player's haul a fall or a LEAVE costs.
struct HaulDef {
	std::vector<std::pair<std::string, int>> per_kind; // sorted by name (the JSON object's order)
	Real loss_on_fall = 0;
	Real loss_on_leave = 0;

	int for_kind(std::string_view kind) const {
		for (const auto &k : per_kind) {
			if (k.first == kind) {
				return k.second;
			}
		}
		return 0;
	}
};

// SPEC-0022 AC-1. Legacy rules without the passives section retain the original values.
struct InnateDef {
	int window_ticks = 240;
	int max_stacks = 3;
	int mark_bonus_permille = 100;
};

struct RulesDef {
	bool loaded = false;
	InnateDef innate;
	LeashDef leash;
	PathsDef paths;
	HaulDef haul;
	WanderRulesDef wander; // terrain M32 (wander.h), rules.json "wander"; absent: nobody wanders
	PackSteerDef pack_steer; // #2207 (steering.h), rules.json "pack_steer"; absent: nobody steers
	PackGroupDef pack_group; // #2216 (pack_group.h), rules.json "pack_group"; absent: no pack is grouped
	AggroDef aggro; // #2216 (aggro.h), rules.json "aggro"; absent: rooms wake on entry, groups wake whole
	Real index_cell_m = 4; // the level index's cell (#596, rules.json "index_cell_m"; 4 when absent)
};

// Sides (#586, poses/sides.json): every actor has a team, 0 the Dungeon and 1 to kMaxSquad the squads (a solo
// player is a squad of one). Two actors' teams pick one row of this table, the one place a rule asks "may this
// affect that" (World::relation): hits (a hitbox or a hazard lands, evades and hit-stop included; false: the swing
// passes through), damage_mult (after every other multiplier), blocks_body (the pushboxes part) and brain_targets
// (a brain may pick the other as its target). Without the file the table is today's rules, these defaults.
constexpr int kMaxSquad = 32; // Matches kMaxPlayers for 12-player Solos or 5x3 Trios (Epic 12)

enum Relation {
	REL_SAME_SQUAD = 0,
	REL_OTHER_SQUAD,
	REL_SQUAD_DUNGEON,
	REL_DUNGEON_DUNGEON,
	REL_COUNT,
};

struct RelationDef {
	bool hits = false;
	Real damage_mult = 0;
	bool blocks_body = false;
	bool brain_targets = false;
};

struct SidesDef {
	bool loaded = false;
	RelationDef rows[REL_COUNT] = {
			{false, Real(0), false, false}, // same_squad
			{true, Real(1), true, false},   // other_squad
			{true, Real(1), true, true},    // squad_dungeon
			{false, Real(0), true, false},  // dungeon_dungeon
	};

	// The row two teams (each in [0, kMaxSquad]) pick.
	static int relation_of(int team_a, int team_b) {
		if (team_a == 0 && team_b == 0) {
			return REL_DUNGEON_DUNGEON;
		}
		if (team_a == 0 || team_b == 0) {
			return REL_SQUAD_DUNGEON;
		}
		return team_a == team_b ? REL_SAME_SQUAD : REL_OTHER_SQUAD;
	}
};

// Two level rooms whose boxes share an edge (#194): the cells either side of it,
// pairwise. Pair k is (a_cell + k * stride, b_cell + k * stride); a passage is
// open to a body when some pair has room for it on both sides.
struct RoomLink {
	int a = -1; // the lower room id
	int b = -1;
	int a_cell = 0;
	int b_cell = 0;
	int stride = 1;
	int count = 0;
};

// The walk grid (#194), built by link() from the level and rules.json's paths
// block: square cells of paths.cell_m over the level's rooms (or, with none,
// its ring, walls and pillars), row-major from (origin_x, origin_z). Cell (ix,
// iz) spans [origin + i * cell_m, origin + (i + 1) * cell_m). clear_mm is, per
// cell, the distance in millimetres from its centre to the nearest wall,
// pillar or ring surface, capped at kClearCapMm: a body of radius r fits there
// when clear_mm >= r in millimetres (rounded up). Read-only data, not State.
struct WalkGrid {
	static constexpr int kClearCapMm = 2000;
	bool built = false;
	Real origin_x = 0;
	Real origin_z = 0;
	Real cell_m = 0;
	int nx = 0;
	int nz = 0;
	std::vector<int16_t> clear_mm;
	std::vector<RoomLink> links; // in (a, b) order

	// The cell holding (x, z), or -1 off the grid.
	int cell_at(Real x, Real z) const;
	void centre(int cell, Real &x, Real &z) const;
};

// The level index (#596), built by link() from the level, the kinds and rules.index_cell_m: square cells of
// index_cell_m over the level's wall segments and pillars, row-major from (origin_x, origin_z) like the walk
// grid. An item is a wall segment (0 to segments - 1, in file order) or a pillar (segments + its index, in file
// order). Cell c lists, in item order, from items[cell_first[c]] to items[cell_first[c + 1]], every item whose
// reach box (its line or centre grown by its radius and a small margin) overlaps it; item_cells holds each item's
// cell box (ix0, iz0, ix1, iz1). A query visits only the cells it touches and tests the items the full scan
// would find touching, so every result is the full scan's, bit for bit (level.cpp). Not built (no rock, or a
// level too large for it): every query scans the whole level. Read-only data, not State.
struct LevelIndex {
	bool built = false;
	Real origin_x = 0;
	Real origin_z = 0;
	Real cell_m = 0;
	int nx = 0;
	int nz = 0;
	std::vector<int32_t> cell_first; // nx * nz + 1 offsets into items
	std::vector<int32_t> items;
	std::vector<int32_t> item_cells; // 4 per item
	// Per kind id: sweep_world's longest sub-step on this level (0 with no rock), built even when the grid is not.
	std::vector<Real> sweep_step;
	bool low_walls = false; // some wall has a top (#1278): collide_world needs the body's feet
};

struct GameData {
	std::vector<MoveDef> moves; // in id order after link; index = move id
	ReactionTable reactions;
	std::vector<ActorKindDef> kinds; // in id order after link
	// The tempo (#495, poses/actors.json "tempo", 1.0 when absent) in
	// thousandths: link() rebuilds `moves` and the reactions from the authored
	// copies below, every attack's and reaction's frame data stretched by
	// 1000 / tempo_permille (the dodge, jumps, hit-stop, cooldowns, charge
	// thresholds stay), so a relink never scales twice.
	int tempo_permille = 1000;
	std::vector<MoveDef> authored_moves; // as the move files give them, any order
	std::vector<ReactionDef> authored_reactions;
	// Id -> name, filled by the first link (sorted by name) and append-only
	// after it (#145): a relink keeps every id the live State stores (s.move,
	// cooldown[], masks, s.reaction, s.kind); new names take the next ids.
	std::vector<std::string> move_ids;
	std::vector<std::string> reaction_ids;
	std::vector<std::string> kind_ids;
	ArenaDef arena;
	RulesDef rules;
	SidesDef sides; // #586: poses/sides.json, today's rules when absent
	WalkGrid walk_grid; // derived from arena and rules.paths by link() (#194)
	LevelIndex level_index; // derived from arena, kinds and rules.index_cell_m by link() (#596)
	bool linked = false;
	MoveMask idle_mask = 0; // moves with from_idle
	MoveMask walk_out_mask = 0; // jump moves with from_move_cancel
	MoveMask air_mask = 0; // moves that carry a body in the air: a drop, or a jump from mid-air (in_air)
	MoveMask class_only_mask = 0; // every class's own moves (#1758): a kind starts only its own class's
	MoveMask loadout_skill_mask = 0; // class skills no command binds (#1437): only a skill bar starts them

	int find_move(std::string_view name) const;
	int find_reaction(std::string_view name) const;
	int find_kind(std::string_view name) const;
	// Orders by id (see move_ids), resolves every name reference and checks
	// limits. Fills err and returns false if anything is missing or dangling,
	// or a name that already has an id was removed.
	bool link(std::string &err);
};

} // namespace combat
