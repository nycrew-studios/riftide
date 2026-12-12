// Bot players (#1014, epic #998; docs/research/bot-players.md, sections 3.1 to 3.3): a player-like brain that drives a
// player actor through the same pending input a person's keys fill (a move vector, a camera yaw and commands), so
// the sim's rules decide everything it does as for a person. The rules are bots.cpp's; every distance, chance and
// timer is poses/raid.json's `bots` block (the shared perception and fight numbers, and the three levels).
//
// Perception, never omniscience: a bot knows an actor of another side only while it is within sight_m, inside
// view_deg of its camera and no rock stands between (rock_between), or while it is in hit-stop within hear_m (a hit
// or a guard just landed: the bot heard the clash); it remembers the last place it knew it for memory_ticks and walks
// there. Reaction: when a known opponent starts an attack the bot notes the move and its start tick and may answer it
// only from start + reaction_ticks, reading its visible state (move, frame, charge), never its pending commands.
//
// BotsState is its own module state beside RaidState, DownState and DropsState: one entry per player slot, snapshot
// and restored apart (World::bots_snapshot, bots_restore), folded into raid_checksum() only once a bot has been set
// (ever), so no script without a bot moves any checksum. Each bot draws from its own rng, seeded from the world seed
// and its player slot through a stream past every actor's, chest's and monster body's (the drop rule's scheme), so a
// bot never moves another actor's draws.
//
// The raid loop (#1015, bots_raid.cpp): with no opponent known in a raid level the bot roams, loots, drinks, leaves
// by a seam, and crawls to one when down. Its per-bot state is BotsState's tail (BotRaid), folded into raid_checksum()
// only once a bot has run that loop (raid_ever), so a duel that never leaves the fight keeps its checksum.
//
// Skills and the wizard bot (#1016, bots_cast.cpp): skills by weight off cooldown (none on easy), on hard also the
// guard breaker into a raised guard and the gap closer to close; a caster bot (its kind's light fires a projectile)
// keeps between keep_min_m and keep_max_m, casts with the yaw and pitch at the target's chest plus a seeded aim error
// (aim_error_deg) and blinks away from a melee opponent inside blink_m. Its per-bot state is BotsState's last tail
// (BotCast), drawn from its own rng and folded into raid_checksum() only once a bot has sent a skill or a cast
// (cast_ever), so the scripts from before it keep their checksums.
#pragma once

#include "combat/command.h"
#include "combat/types.h"

#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <type_traits>

namespace combat {

struct RaidData;

// The three levels, poses/raid.json's bots.levels keys.
enum BotLevel : int32_t {
	BOT_EASY = 0,
	BOT_NORMAL,
	BOT_HARD,
	BOT_LEVEL_COUNT
};

const char *bot_level_name(int level);
int bot_level_from_name(std::string_view name); // -1 for an unknown name

// ---------------------------------------------------------------------------
// Data: poses/raid.json's `bots` block

// The skill commands a level weighs (#1016): BotLevelDef::skills[k] is the weight of kBotSkillCommands[k]. The three
// bar keys since skills_v2 P3a; a bot has no bar and presses its kind's Q/E/R bindings (docs/research/skill-loadout.md
// 8.7).
constexpr int kBotSkillCount = 3;
constexpr int kBotSkillCommands[kBotSkillCount] = {CMD_SKILL_Q, CMD_SKILL_E, CMD_SKILL_R};
// A caster's casts (#1016): "casts" weighs these; "cast_range_m" gives each, and each skill but SKILL_E, a range.
constexpr int kBotCastCount = 4; // no heavy (2026-11-26, docs/research/skill-loadout.md section 7)
constexpr int kBotCastCommands[kBotCastCount] = {CMD_LIGHT, CMD_SPELL_1, CMD_SPELL_2, CMD_SPELL_3};

// One level: behaviour only (no stat changes; the doc's section 3.3).
struct BotLevelDef {
	int32_t reaction_ticks = 0;      // an opponent's attack is answered from its start + this
	int32_t block_permille = 0;      // per answerable attack: it blocks
	int32_t dodge_permille = 0;      // per answerable attack it does not block: it dodges sideways
	int32_t attack_every_ticks = 0;  // the pause between its attacks while free and in reach
	int32_t chain_drop_permille = 0; // per light of a chain: it ends the chain there
	int32_t punish_permille = 0;     // a whiffed or blocked attack's recovery in reach: it attacks into it
	int32_t whiff_permille = 0;      // per attack due outside reach (within whiff_m): it swings anyway
	bool finish_downed = false;      // a downed enemy player is finished, or left
	// #1016 (bots_cast.cpp).
	int32_t skill_permille = 0;      // per attack due: a skill, by weight among those it can use now
	int32_t skills[kBotSkillCount] = {}; // the weights of kBotSkillCommands' skills
	int32_t break_guard_permille = 0; // a raised guard seen reaction_ticks ago in reach: the guard breaker into it
	int32_t close_gap_permille = 0;  // a melee bot's target beyond reach_m within gap_m: the gap closer (SKILL_E)
	Real aim_error_deg = 0;          // a cast's yaw and pitch are each off by up to this, drawn per cast
};

// SPEC-0023. Ally decisions share these settings across difficulty levels.
struct BotAllyDef {
	bool enabled = false;
	int32_t retreat_below_permille = 0;
	Real revive_seek_m = 0;
	Real revive_safe_m = 0;
	int32_t revive_clear_ticks = 0;
	Real revive_abort_m = 0;
	Real protect_m = 0;
	Real protect_radius_m = 0;
	int32_t protect_recent_ticks = 0;
	int32_t protect_below_permille = 0;
	Real follow_max_m = 0;
	Real rally_stand_m = 0;
	int32_t rally_ticks = 0;
	int32_t resume_after_ticks = 0;
	bool rival_squads = false;
};

struct BotsDef {
	bool loaded = false;         // the block came in with raid.json: World::set_bot needs it
	Real sight_m = 0;            // how far it sees
	Real view_deg = 0;           // its view cone round the camera yaw
	Real view_cos = 0;           // derived: the cone's half angle's cosine
	int32_t memory_ticks = 0;    // how long it goes on to the last place it knew a target
	Real hear_m = 0;             // a clash (an actor in hit-stop) this close is known whatever the view
	Real reach_m = 0;            // it stands and attacks at this centre distance
	Real whiff_m = 0;            // a whiff swings from no farther than this
	Real threat_m = 0;           // an attack started farther than this is not answered
	int32_t guard_hold_ticks = 0; // the guard stays up this long after the answered attack's last active frame
	// The raid loop (#1015, bots_raid.cpp).
	int32_t roam_room_ticks = 0;  // heading for one room this long, it picks the next
	Real roam_arrive_m = 0;       // this close to a room's centre, it picks the next
	int32_t loot_every_ticks = 0; // one take, or one tear, every this many ticks
	int32_t loot_min_value = 0;   // it takes a potion, or an item worth at least this; the best first
	Real loot_stand_m = 0;        // it walks to this close to a chest or a body (inside raid loot_reach_m)
	int32_t heal_below_permille = 0; // of its max health: below it, it drinks a tonic
	int32_t heal_safe_ticks = 0;     // once nothing has hit it for this long
	int32_t leave_below_permille = 0; // of its max health: below it, it leaves
	int32_t extract_after_ticks = 0;  // from this raid tick on, it leaves (as with a full bag)
	Real seam_stand_m = 0;        // it stands this close to a seam to tear it (inside seam.extract_radius_m)
	// Skills and the caster (#1016, bots_cast.cpp).
	Real gap_m = 0;               // a melee bot closes with the gap closer from no farther than this
	Real keep_min_m = 0;          // a caster backs away inside this, walks at its target beyond keep_max_m
	Real keep_max_m = 0;
	Real blink_m = 0;             // a melee opponent this close: a caster blinks away (SKILL_E)
	Real aim_chest_m = 0;         // a cast aims this high above the target's feet (a ground-aimed one at its feet)
	int32_t cast_weight[CMD_COUNT] = {}; // a caster's casts by weight (the light and spells: "casts")
	Real cast_range_m[CMD_COUNT] = {};   // the farthest a caster uses each cast and skill ("cast_range_m")
	BotLevelDef levels[BOT_LEVEL_COUNT];
	BotAllyDef ally;
};

// raid.json's `bots` block from data's raid text into out, with the numbers in effect (the level's preset and the
// overrides, through the tunables); false with err on a bad or missing block. Before raid.json loads out is empty.
bool load_bot_rules(const RaidData &data, BotsDef &out, std::string &err);

// ---------------------------------------------------------------------------
// State. As RaidState's: 4-byte fields, no padding, so raid_checksum() can hash the bytes.

// How a bot answers the attack it noted (BotPlayer::answer).
enum BotAnswer : int32_t {
	BOT_ANSWER_NONE = 0, // not rolled yet (the reaction delay has not passed)
	BOT_ANSWER_TAKE,     // takes it, or it was too late or no threat
	BOT_ANSWER_BLOCK,    // raises the guard at once, or keeps it up (no parry answer since P2a)
	BOT_ANSWER_DODGE_LEFT,  // dodges to its left so the hit lands in the dodge's i-frames
	BOT_ANSWER_DODGE_RIGHT, // to its right
	BOT_ANSWER_DONE,        // acted
};

// Per player slot (ActorState::player_slot). Ticks are sim ticks; -1 = none.
struct BotPlayer {
	int32_t bot = 0;            // 1 while the slot's actor is a bot
	int32_t level = 0;          // BotLevel
	int32_t actor = -1;         // its actor and that actor's generation: a freed or reused slot ends the bot
	int32_t generation = 0;
	uint32_t rng = 0;           // xorshift32, never 0
	int32_t target = -1;        // the opponent it knows (seen, heard or remembered)
	int32_t target_generation = 0;
	int32_t seen_tick = 0;      // the last tick it perceived the target
	Real last_x = 0;            // where it last perceived it
	Real last_z = 0;
	int32_t noted_move = -1;    // the target's attack it noted, its start tick and the frame it last showed
	int32_t noted_start = 0;
	int32_t noted_frame = 0;
	int32_t noted_hp = 0;       // the bot's health when it noted it: unchanged at the recovery = whiffed or blocked
	int32_t answer = BOT_ANSWER_NONE;
	int32_t punished = 0;       // 1 once the noted attack's recovery was rolled for a punish
	int32_t guard_until = 0;    // while its guard is up: the tick it lets go
	int32_t attack_timer = 0;   // free ticks in reach before its next attack
	int32_t own_move = -1;      // its own move last tick and whether that light was rolled for the chain's drop
	int32_t chain_rolled = 0;
	int32_t whiff_rolled = 0;   // 1 once this attack's whiff was rolled
	int32_t saved_goal = 0;     // SPEC-0023: the interrupted task. Its target remains in BotRaid.
};

// What the bot is about with no opponent known (#1015), for the tests and the view; recomputed every tick.
enum BotGoal : int32_t {
	BOT_GOAL_NONE = 0, // fighting, or not in a raid level
	BOT_GOAL_ROAM,     // to the next room
	BOT_GOAL_LOOT,     // to a chest or a body, taking
	BOT_GOAL_LEAVE,    // to a seam: tearing it, waiting for it, or stepping in
	BOT_GOAL_CRAWL,    // down: to the nearest seam
	BOT_GOAL_DRINK,    // a tonic
	BOT_GOAL_RETREAT,
	BOT_GOAL_REVIVE,
	BOT_GOAL_PROTECT,
	BOT_GOAL_REGROUP,
	BOT_GOAL_FOLLOW,
};

// The raid loop's part of a bot (#1015), per player slot. Ticks are sim ticks; -1 = none.
struct BotRaid {
	int32_t goal = BOT_GOAL_NONE;
	int32_t room = -1;      // the room it roams to
	int32_t room_ticks = 0; // ticks it has headed for it
	int32_t act_timer = 0;  // ticks to its next take or tear
	int32_t last_hp = 0;    // its health last tick, and the last tick it dropped (kept from the bot's first tick)
	int32_t hit_tick = 0;
	int32_t seam = -1;      // the seam it leaves by
	int32_t place = -1;     // the chest or body it loots: a RaidPlace (raid.h; -1 none) and its index
	int32_t index = -1;
	int32_t resume_ticks = 0; // SPEC-0023: calm ticks remaining before resuming the previous task
};

// The bot's draw (xorshift32 on BotPlayer::rng; bots.cpp and bots_raid.cpp).
inline uint32_t bot_next(BotPlayer &b) {
	uint32_t x = b.rng;
	x ^= x << 13;
	x ^= x >> 17;
	x ^= x << 5;
	b.rng = x;
	return x;
}

// The skills and casts part of a bot (#1016), per player slot. Ticks are sim ticks; -1 = none.
struct BotCast {
	uint32_t rng = 0;        // xorshift32 apart from BotPlayer::rng, never 0 once set
	Real yaw_err = 0;        // the running cast's aim error, radians, drawn when it was pressed
	Real pitch_err = 0;
	int32_t guard_seen = -1; // the tick it saw its target's guard go up; -1 while it is down
	int32_t guard_rolled = 0; // 1 once that guard was rolled for the guard breaker
	int32_t gap_rolled = 0;   // 1 once this approach was rolled for the gap closer (0 again in reach)
	int32_t blinks = 0;       // blinks pressed, for the tests
	int32_t casts = 0;        // skills and casts pressed, for the tests
};

// The bot's other draw (#1016, bots_cast.cpp): its own stream, so the fight's draws stay where they were.
inline uint32_t bot_cast_next(BotCast &c) {
	uint32_t x = c.rng;
	x ^= x << 13;
	x ^= x >> 17;
	x ^= x << 5;
	c.rng = x;
	return x;
}

struct BotsState {
	BotPlayer players[kMaxPlayers];
	int32_t ever = 0;     // 1 once a bot has been set: from then on the state is in raid_checksum()
	int32_t reserved = 0; // keeps the state a whole number of 8-byte words; always 0
	// #1015: hashed from here on only once raid_ever, so the checksums from before the raid loop stand.
	BotRaid raid[kMaxPlayers];
	int32_t raid_ever = 0; // 1 once a bot has run the raid loop (roamed, looted, left, crawled or drunk)
	int32_t raid_reserved = 0;
	// #1016: hashed from here on only once cast_ever, so the checksums from before skills and casts stand.
	BotCast cast[kMaxPlayers];
	int32_t cast_ever = 0; // 1 once a bot has sent a skill, a cast or a blink
	int32_t cast_reserved = 0;
};

static_assert(std::is_trivially_copyable_v<BotsState>, "BotsState must stay POD");
static_assert(sizeof(BotPlayer) == 88 && alignof(BotPlayer) == 4);
static_assert(sizeof(BotRaid) == 40 && alignof(BotRaid) == 4);
static_assert(sizeof(BotCast) == 32 && alignof(BotCast) == 4);
// #1014's part: 32 players of 88 (24 before Epic 12), the flag and its pad; it ends where the raid tail starts.
constexpr size_t kBotsRaidOffset = 2824;
// #1015's tail: 32 raid entries of 40, the raid flag and its pad; it ends where the cast tail starts.
constexpr size_t kBotsCastOffset = 4112;
// 5144: that, then 32 cast entries of 32 (3864 with 24 players), the cast flag and its pad. A layout change moves only the checksums of
// scripts with a bot.
constexpr size_t kBotsStateSize = 5144;
static_assert(offsetof(BotsState, raid) == kBotsRaidOffset, "BotsState's #1014 part changed");
static_assert(offsetof(BotsState, cast) == kBotsCastOffset, "BotsState's #1015 tail changed");
static_assert(sizeof(BotsState) == kBotsStateSize, "BotsState's layout changed: update kBotsStateSize deliberately");

} // namespace combat
