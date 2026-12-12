// Bot players (#1014, bots.h; docs/research/bot-players.md, sections 3.1 to 3.3; Pablo, 2026-11-14: "we need to add
// the ability for someone to spawn solo into a raid and face off against bot-players to test mechanisms").
//
// World::run_bots runs after the monster brains, bots in actor id order. Each live, standing bot decides from last
// tick's state and writes this tick's pending input, replacing any script input for its actor as run_brains does:
//   Perceive  the nearest actor of another side it sees (sight_m, view_deg round its camera yaw, no rock between) or
//             hears (in hit-stop within hear_m) becomes its target, the one it has stays while it perceives it; one it
//             no longer perceives is remembered for memory_ticks and it walks to the last place it knew it.
//   Note      a perceived target's attack (a move with hitboxes) is noted with the tick it was seen to start.
//   Answer    from that start + reaction_ticks, once per attack in threat_m, three draws: block, dodge and the
//             dodge's side. A block raises the guard at once (GUARD; no parry since P2a, docs/research/
//             skill-loadout.md 8.5); a guard already up stays up. A block against an attack that breaks or ignores
//             the guard is a dodge instead. Not blocking, it dodges sideways at dodge_permille, timed into the
//             dodge's i-frames, while its stamina pays.
//   Guard     held through the attack, then for guard_hold_ticks, then let go (GUARD_RELEASE).
//   Punish    once per noted attack, in its recovery (and reaction_ticks after its start): if it did not hurt the bot
//             and the bot is in reach, at punish_permille a light into it.
//   Fight     beyond reach_m it walks at the target (round rock, brain_walk_to); within, it stands facing it. While
//             free its attack timer counts down; at 0 it attacks in reach with a light (no heavy: 2026-11-26,
//             docs/research/skill-loadout.md section 7; attack_every_ticks to the next), or once per attack it may
//             whiff from within whiff_m (whiff_permille). A light of the chain past its active frames rolls once:
//             chain_drop_permille ends the chain, else the next light is pressed.
// A down enemy player is a target only when its level has finish_downed. With no opponent known in a raid level, and
// down, the raid loop decides instead (#1015, bots_raid.cpp); so does a tonic below heal_below_permille.
// Every draw comes from the bot's own rng (BotPlayer::rng), so no other rng moves; only BotsState, the bot's actor and
// its pending input change.
#include "combat/bots.h"

#include "combat/command.h"
#include "combat/perks.h"
#include "combat/world.h"

#include "internal.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <iterator>
#include <string>
#include <vector>

namespace combat {

using namespace detail;

namespace {

using nlohmann::json;

const char *const kBotLevelNames[BOT_LEVEL_COUNT] = {"easy", "normal", "hard"};

bool fail(std::string &err, const std::string &where, const std::string &what) {
	err = where + ": " + what;
	return false;
}

bool only_keys(const json &o, std::initializer_list<const char *> keys, const std::string &where, std::string &err) {
	if (!o.is_object()) {
		return fail(err, where, "expected an object");
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		if (std::none_of(keys.begin(), keys.end(), [&](const char *k) { return it.key() == k; })) {
			return fail(err, where, "unknown key \"" + it.key() + "\"");
		}
	}
	return true;
}

bool int_in(const json &o, const char *key, int32_t lo, int32_t hi, const std::string &where, int32_t &out,
		std::string &err) {
	const auto v = o.find(key);
	if (v == o.end() || !v->is_number() || std::floor(v->get<double>()) != v->get<double>() ||
			!(v->get<double>() >= lo && v->get<double>() <= hi)) {
		return fail(err, where + "." + key, "must be an integer in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]");
	}
	out = static_cast<int32_t>(v->get<double>());
	return true;
}

bool real_in(const json &o, const char *key, double lo, double hi, const std::string &where, Real &out,
		std::string &err) {
	const auto v = o.find(key);
	if (v == o.end() || !v->is_number() || !(v->get<double>() > lo && v->get<double>() <= hi)) {
		return fail(err, where + "." + key, "must be a number in (" + std::to_string(lo) + ", " + std::to_string(hi) + "]");
	}
	out = static_cast<Real>(v->get<double>());
	return true;
}

// An object of integers in [lo, hi] keyed by command names, every one of `cmds` present (#1016: skills, casts).
bool command_ints(const json &o, const char *key, const int *cmds, int n, int32_t lo, int32_t hi,
		const std::string &where, int32_t *out, std::string &err) {
	const auto v = o.find(key);
	if (v == o.end() || !v->is_object()) {
		return fail(err, where + "." + key, "must be an object of command names");
	}
	for (auto it = v->begin(); it != v->end(); ++it) {
		const int cmd = command_from_name(it.key());
		if (it.key() != "notes" && std::find(cmds, cmds + n, cmd) == cmds + n) {
			return fail(err, where + "." + key, "unknown key \"" + it.key() + "\"");
		}
	}
	for (int k = 0; k < n; ++k) {
		if (!int_in(*v, command_name(cmds[k]), lo, hi, where + "." + key, out[k], err)) {
			return false;
		}
	}
	return true;
}

// A caster's ranges (#1016): every cast and every skill but the blink (SKILL_E), in (0, 100] m.
bool cast_ranges(const json &o, const std::string &where, BotsDef &d, std::string &err) {
	const auto v = o.find("cast_range_m");
	if (v == o.end() || !v->is_object()) {
		return fail(err, where + ".cast_range_m", "must be an object of command names");
	}
	std::vector<int> cmds(kBotCastCommands, kBotCastCommands + kBotCastCount);
	std::copy_if(kBotSkillCommands, kBotSkillCommands + kBotSkillCount, std::back_inserter(cmds),
			[](int cmd) { return cmd != CMD_SKILL_E; });
	for (auto it = v->begin(); it != v->end(); ++it) {
		if (it.key() != "notes" && std::find(cmds.begin(), cmds.end(), command_from_name(it.key())) == cmds.end()) {
			return fail(err, where + ".cast_range_m", "unknown key \"" + it.key() + "\"");
		}
	}
	for (const int cmd : cmds) {
		if (!real_in(*v, command_name(cmd), 0, 100, where + ".cast_range_m", d.cast_range_m[cmd], err)) {
			return false;
		}
	}
	return true;
}

bool parse_level(const json &o, const std::string &where, BotLevelDef &out, std::string &err) {
	if (!only_keys(o, {"reaction_ticks", "block_permille", "dodge_permille", "attack_every_ticks", "chain_drop_permille", "punish_permille", "whiff_permille", "finish_downed", "skill_permille", "skills", "break_guard_permille", "close_gap_permille", "aim_error_deg", "notes"},
				where, err) ||
			!int_in(o, "reaction_ticks", 0, 600, where, out.reaction_ticks, err) ||
			!int_in(o, "block_permille", 0, 1000, where, out.block_permille, err) ||
			!int_in(o, "dodge_permille", 0, 1000, where, out.dodge_permille, err) ||
			!int_in(o, "attack_every_ticks", 1, 3600, where, out.attack_every_ticks, err) ||
			!int_in(o, "chain_drop_permille", 0, 1000, where, out.chain_drop_permille, err) ||
			!int_in(o, "punish_permille", 0, 1000, where, out.punish_permille, err) ||
			!int_in(o, "whiff_permille", 0, 1000, where, out.whiff_permille, err) ||
			!int_in(o, "skill_permille", 0, 1000, where, out.skill_permille, err) ||
			!command_ints(o, "skills", kBotSkillCommands, kBotSkillCount, 0, 1000, where, out.skills, err) ||
			!int_in(o, "break_guard_permille", 0, 1000, where, out.break_guard_permille, err) ||
			!int_in(o, "close_gap_permille", 0, 1000, where, out.close_gap_permille, err) ||
			!real_in(o, "aim_error_deg", -1, 90, where, out.aim_error_deg, err)) {
		return false;
	}
	if (out.aim_error_deg < 0) {
		return fail(err, where + ".aim_error_deg", "must be a number in [0, 90]");
	}
	const auto f = o.find("finish_downed");
	if (f == o.end() || !f->is_boolean()) {
		return fail(err, where + ".finish_downed", "must be true or false");
	}
	out.finish_downed = f->get<bool>();
	return true;
}

bool parse_ally(const json &o, BotAllyDef &a, std::string &err) {
	const std::string where = "raid.bots.ally";
	const auto flag = [&](const char *key, bool &out) {
		const auto v = o.find(key);
		if (v == o.end() || !v->is_boolean()) {
			return fail(err, where + "." + key, "must be true or false");
		}
		out = v->get<bool>();
		return true;
	};
	// Unlike the combat ranges, the ally ranges include their lower bound.
	const auto metres = [&](const char *key, double lo, double hi, Real &out) {
		const auto v = o.find(key);
		if (v == o.end() || !v->is_number() || !(v->get<double>() >= lo && v->get<double>() <= hi)) {
			return fail(err, where + "." + key, "must be a number in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]");
		}
		out = static_cast<Real>(v->get<double>());
		return true;
	};
	return only_keys(o, {"enabled", "retreat_below_permille", "revive_seek_m", "revive_safe_m", "revive_clear_ticks",
				"revive_abort_m", "protect_m", "protect_radius_m", "protect_recent_ticks", "protect_below_permille",
				"follow_max_m", "rally_stand_m", "rally_ticks", "resume_after_ticks", "rival_squads", "notes"}, where, err) &&
			flag("enabled", a.enabled) && flag("rival_squads", a.rival_squads) &&
			int_in(o, "retreat_below_permille", 0, 1000, where, a.retreat_below_permille, err) &&
			metres("revive_seek_m", 0, 60, a.revive_seek_m) &&
			metres("revive_safe_m", 0, 30, a.revive_safe_m) &&
			metres("revive_abort_m", 0, o["revive_safe_m"].get<double>(), a.revive_abort_m) &&
			int_in(o, "revive_clear_ticks", 0, 600, where, a.revive_clear_ticks, err) &&
			metres("protect_m", 0, 60, a.protect_m) &&
			metres("protect_radius_m", 0, 20, a.protect_radius_m) &&
			int_in(o, "protect_recent_ticks", 0, 600, where, a.protect_recent_ticks, err) &&
			int_in(o, "protect_below_permille", 0, 1000, where, a.protect_below_permille, err) &&
			metres("follow_max_m", 5, 100, a.follow_max_m) &&
			metres("rally_stand_m", 0.5, 10, a.rally_stand_m) &&
			int_in(o, "rally_ticks", 60, 3600, where, a.rally_ticks, err) &&
			int_in(o, "resume_after_ticks", 0, 1800, where, a.resume_after_ticks, err);
}

bool parse_bots(const json &o, BotsDef &out, std::string &err) {
	const std::string where = "raid.bots";
	BotsDef d;
	if (!only_keys(o, {"sight_m", "view_deg", "memory_ticks", "hear_m", "reach_m", "whiff_m", "threat_m", "guard_hold_ticks", "roam_room_ticks", "roam_arrive_m", "loot_every_ticks", "loot_min_value", "loot_stand_m", "heal_below_permille", "heal_safe_ticks", "leave_below_permille", "extract_after_ticks", "seam_stand_m", "gap_m", "keep_min_m", "keep_max_m", "blink_m", "aim_chest_m", "casts", "cast_range_m", "levels", "kits", "ally", "notes"},
				where, err) ||
			!real_in(o, "sight_m", 0, 1000, where, d.sight_m, err) || !real_in(o, "view_deg", 0, 360, where, d.view_deg, err) ||
			!int_in(o, "memory_ticks", 0, 36000, where, d.memory_ticks, err) ||
			!real_in(o, "hear_m", 0, 1000, where, d.hear_m, err) || !real_in(o, "reach_m", 0, 100, where, d.reach_m, err) ||
			!real_in(o, "whiff_m", 0, 100, where, d.whiff_m, err) || !real_in(o, "threat_m", 0, 100, where, d.threat_m, err) ||
			!int_in(o, "guard_hold_ticks", 0, 600, where, d.guard_hold_ticks, err) ||
			!int_in(o, "roam_room_ticks", 1, 216000, where, d.roam_room_ticks, err) ||
			!real_in(o, "roam_arrive_m", 0, 100, where, d.roam_arrive_m, err) ||
			!int_in(o, "loot_every_ticks", 1, 3600, where, d.loot_every_ticks, err) ||
			!int_in(o, "loot_min_value", 0, 1000000, where, d.loot_min_value, err) ||
			!real_in(o, "loot_stand_m", 0, 100, where, d.loot_stand_m, err) ||
			!int_in(o, "heal_below_permille", 0, 1000, where, d.heal_below_permille, err) ||
			!int_in(o, "heal_safe_ticks", 0, 36000, where, d.heal_safe_ticks, err) ||
			!int_in(o, "leave_below_permille", 0, 1000, where, d.leave_below_permille, err) ||
			!int_in(o, "extract_after_ticks", 0, 2160000, where, d.extract_after_ticks, err) ||
			!real_in(o, "seam_stand_m", 0, 100, where, d.seam_stand_m, err) ||
			!real_in(o, "gap_m", 0, 100, where, d.gap_m, err) || !real_in(o, "keep_min_m", 0, 100, where, d.keep_min_m, err) ||
			!real_in(o, "keep_max_m", 0, 100, where, d.keep_max_m, err) || !real_in(o, "blink_m", 0, 100, where, d.blink_m, err) ||
			!real_in(o, "aim_chest_m", 0, 10, where, d.aim_chest_m, err)) {
		return false;
	}
	const auto ally = o.find("ally");
	if (ally == o.end()) {
		return fail(err, where + ".ally", "missing");
	}
	if (!parse_ally(*ally, d.ally, err)) {
		return false;
	}
	int32_t casts[kBotCastCount] = {};
	if (!command_ints(o, "casts", kBotCastCommands, kBotCastCount, 0, 1000, where, casts, err) ||
			!cast_ranges(o, where, d, err)) {
		return false;
	}
	for (int k = 0; k < kBotCastCount; ++k) {
		d.cast_weight[kBotCastCommands[k]] = casts[k];
	}
	if (d.whiff_m < d.reach_m) {
		return fail(err, where + ".whiff_m", "must be at least reach_m");
	}
	if (d.gap_m < d.reach_m) {
		return fail(err, where + ".gap_m", "must be at least reach_m");
	}
	if (d.keep_max_m < d.keep_min_m) {
		return fail(err, where + ".keep_max_m", "must be at least keep_min_m");
	}
	const auto levels = o.find("levels");
	if (levels == o.end() || !only_keys(*levels, {"easy", "normal", "hard", "notes"}, where + ".levels", err)) {
		return levels == o.end() ? fail(err, where + ".levels", "missing") : false;
	}
	for (int l = 0; l < BOT_LEVEL_COUNT; ++l) {
		const auto lv = levels->find(kBotLevelNames[l]);
		if (lv == levels->end()) {
			return fail(err, where + ".levels", std::string("missing \"") + kBotLevelNames[l] + "\"");
		}
		if (!parse_level(*lv, where + ".levels." + kBotLevelNames[l], d.levels[l], err)) {
			return false;
		}
	}
	d.view_cos = det_cos(d.view_deg * Real(0.5) * kPi / Real(180));
	d.loaded = true;
	out = d;
	return true;
}

// A draw in [0, 1000): it passes a permille p when below it.
int32_t bot_roll(BotPlayer &b) {
	return static_cast<int32_t>(bot_next(b) % 1000u);
}

bool binds(const ActorKindDef &kd, int cmd, int move) {
	const std::vector<int> &moves = kd.commands[cmd].moves;
	return move >= 0 && std::find(moves.begin(), moves.end(), move) != moves.end();
}

} // namespace

const char *bot_level_name(int level) {
	return (level >= 0 && level < BOT_LEVEL_COUNT) ? kBotLevelNames[level] : "";
}

int bot_level_from_name(std::string_view name) {
	for (int l = 0; l < BOT_LEVEL_COUNT; ++l) {
		if (name == kBotLevelNames[l]) {
			return l;
		}
	}
	return -1;
}

// The file's block is checked as written, then the numbers in effect (the level's preset and the overrides, from
// the tunables raid.bots.*) are laid over it and checked again; the flags (finish_downed) are the file's.
bool load_bot_rules(const RaidData &data, BotsDef &out, std::string &err) {
	out = BotsDef{};
	if (data.raid_text.empty()) {
		return true;
	}
	const json root = json::parse(data.raid_text, nullptr, false);
	const auto bots = root.is_object() ? root.find("bots") : root.end();
	if (bots == root.end()) {
		err = "raid: missing \"bots\"";
		return false;
	}
	BotsDef check;
	if (!parse_bots(*bots, check, err)) {
		return false;
	}
	json effect = *bots;
	const std::string prefix = "raid.bots.";
	for (const RaidTunable &t : data.tunables) {
		if (t.key.rfind(prefix, 0) != 0) {
			continue;
		}
		std::string pointer = "/" + t.key.substr(prefix.size());
		std::replace(pointer.begin(), pointer.end(), '.', '/');
		effect[json::json_pointer(pointer)] = t.value;
	}
	if (!parse_bots(effect, out, err)) {
		return false;
	}
	// #1015: where it stands to take or tear must be inside the reach the raid's rules give.
	if (out.loot_stand_m > data.rules.loot_reach_m) {
		return fail(err, "raid.bots.loot_stand_m", "must be at most loot_reach_m");
	}
	if (out.seam_stand_m > data.rules.seam.extract_radius_m || out.seam_stand_m > data.rules.seam.reach_m) {
		return fail(err, "raid.bots.seam_stand_m", "must be at most seam.extract_radius_m and seam.reach_m");
	}
	return true;
}

// ---------------------------------------------------------------------------
// Setting a bot

bool World::set_bot(int actor, int level) {
	if (!valid_actor(actor) || level < 0 || level >= BOT_LEVEL_COUNT || !bots_def_.loaded) {
		return false;
	}
	const ActorState &s = state_.actors[actor];
	if (!s.active || s.ko || !data_.kinds[s.kind].player || s.player_slot < 0 || s.player_slot >= kMaxPlayers) {
		return false;
	}
	BotPlayer b;
	b.bot = 1;
	b.level = level;
	b.actor = actor;
	b.generation = s.generation;
	// The bot's stream: past every actor's, chest's and monster body's (monster_drops.cpp), by player slot.
	b.rng = mix32(rng_seed(seed_, kMaxActors + kMaxChests + kMaxBodies + s.player_slot));
	b.rng = b.rng != 0 ? b.rng : 0x9E3779B9u; // xorshift never leaves 0
	b.attack_timer = bots_def_.levels[level].attack_every_ticks; // its first attack waits as every later one
	bots_.players[s.player_slot] = b;
	BotRaid r;
	r.last_hp = s.hp;
	bots_.raid[s.player_slot] = r;
	// #1016: the casts' stream, past the bots' own.
	BotCast c;
	c.rng = mix32(rng_seed(seed_, kMaxActors + kMaxChests + kMaxBodies + kMaxPlayers + s.player_slot));
	c.rng = c.rng != 0 ? c.rng : 0x9E3779B9u;
	bots_.cast[s.player_slot] = c;
	bots_.ever = 1;
	return true;
}

bool World::is_bot(int actor) const {
	if (!valid_actor(actor)) {
		return false;
	}
	const ActorState &s = state_.actors[actor];
	if (!s.active || s.player_slot < 0 || s.player_slot >= kMaxPlayers) {
		return false;
	}
	const BotPlayer &b = bots_.players[s.player_slot];
	return b.bot != 0 && b.actor == actor && b.generation == s.generation;
}

// ---------------------------------------------------------------------------
// The tick

void World::run_bots(uint64_t t) {
	if (bots_.ever == 0 || (bots_external_ && bot_sink_ == nullptr)) { // external: only think_bots() runs them
		return;
	}
	for (int i = 0; i < state_.actor_count; ++i) {
		const ActorState &s = state_.actors[i];
		if (!s.active || s.player_slot < 0 || s.player_slot >= kMaxPlayers || bots_.players[s.player_slot].bot == 0) {
			continue;
		}
		BotPlayer &b = bots_.players[s.player_slot];
		if (b.actor != i || b.generation != s.generation) {
			b = BotPlayer{}; // its actor left and the slot went to another player: the bot is gone
			bots_.raid[s.player_slot] = BotRaid{};
			bots_.cast[s.player_slot] = BotCast{};
			continue;
		}
		BotRaid &r = bots_.raid[s.player_slot];
		if (s.hp < r.last_hp) {
			r.hit_tick = static_cast<int32_t>(std::min<uint64_t>(t, INT32_MAX)); // last tick's hit, seen now
		}
		r.last_hp = s.hp;
		const bool down = is_down(i);
		if (s.ko || (down && !in_raid(s))) {
			continue;
		}
		PendingInput *p = pending_for(i, t);
		if (p == nullptr) {
			continue;
		}
		if (bot_sink_ != nullptr) {
			BotInput in;
			in.actor = i;
			bot_sink_->push_back(in);
		}
		// The bot's input replaces any script input, as a brain's does.
		p->has_move = true;
		p->move_x = 0;
		p->move_z = 0;
		p->yaw = s.in_yaw;
		p->pitch = 0; // #1016: a cast aims it (bot_aim)
		p->commands = 0;
		p->forced_move = -1;
		if (down) {
			bool seen = false;
			if (bot_has_squad(i) && bot_support(i, b, r, *p, t, seen)) {
				continue;
			}
			bot_crawl(i, r); // #1015
			continue;
		}
		bot_tick(i, b, *p, t);
		// Raider bots choose their own intent, but their basics use the same
		// wind-up, target filtering and attack clock as a human's order.
		const bool pressing = (p->commands & bit(CMD_LIGHT)) != 0;
		const bool sustaining = s.move >= 0 && s.basic_target != 0;
		if (pressing || sustaining) {
			const bool locked = valid_actor(b.target) && state_.actors[b.target].generation == b.target_generation;
			set_order_input(i, t, locked ? b.target : -1, false, 0, 0);
		}
	}
}

void World::bot_tick(int i, BotPlayer &b, PendingInput &in, uint64_t t) {
	bool seen = bot_perceive(i, b, t);
	const ActorState &s = state_.actors[i];
	BotRaid &r = bots_.raid[s.player_slot];
	const bool squad = bot_has_squad(i);
	if (squad) {
		if (bot_support(i, b, r, in, t, seen)) return;
	} else {
		r.goal = BOT_GOAL_NONE;
	}
	if (!squad && bot_drink(i, r, in, t)) { // #1015: a tonic, whether or not it knows an opponent
		return;
	}
	if (b.target < 0 || !seen) {
		if (bot_guard_up(s)) {
			in.commands |= bit(CMD_GUARD_RELEASE);
		}
		if (b.target < 0) {
			if (in_raid(s)) {
				bot_raid(i, b, r, in, t); // #1015: roam, loot, leave
				return;
			}
			clear_path(state_.actors[i]);
			return;
		}
		// Remembered, not perceived: to the last place it knew it; there it looks behind it, its camera the other
		// way each tick (#1015: a target knocked over its head, or crawling off behind it, is found again).
		const Real dx = b.last_x - s.pos.x;
		const Real dz = b.last_z - s.pos.z;
		if (dx * dx + dz * dz > bots_def_.reach_m * bots_def_.reach_m) {
			brain_walk_to(i, b.last_x, b.last_z);
		} else {
			clear_path(state_.actors[i]);
			in.yaw = s.in_yaw + kPi;
		}
		return;
	}
	const ActorState &ts = state_.actors[b.target];
	bot_note(b, s, ts);
	const Real dx = ts.pos.x - s.pos.x;
	const Real dz = ts.pos.z - s.pos.z;
	const Real dist = std::sqrt(dx * dx + dz * dz);
	if (b.answer == BOT_ANSWER_NONE && b.noted_move >= 0 &&
			static_cast<int64_t>(t) >= int64_t(b.noted_start) + bots_def_.levels[b.level].reaction_ticks) {
		bot_answer(i, b, ts, dist);
	}
	if (bot_defend(i, b, in, t)) {
		return;
	}
	if (bot_caster(s)) {
		bot_cast_fight(i, b, in, dist, t); // #1016: the wizard bot
		return;
	}
	bot_fight(i, b, in, dist, t);
}

// Whether the actor perceives the other: in sight, inside the view cone round its camera yaw and no rock between,
// or in hit-stop within hear_m.
bool World::bot_perceives(int i, int j) const {
	const ActorState &s = state_.actors[i];
	const ActorState &o = state_.actors[j];
	const Real dx = o.pos.x - s.pos.x;
	const Real dz = o.pos.z - s.pos.z;
	const Real d2 = dx * dx + dz * dz;
	if (o.freeze > 0 && d2 <= bots_def_.hear_m * bots_def_.hear_m) {
		return true;
	}
	if (d2 > bots_def_.sight_m * bots_def_.sight_m) {
		return false;
	}
	// Friendly Vision Flare reveals targets inside radius when unobstructed by terrain walls (bypasses Smoke/Camo/Phantom Step).
	if (actor_revealed_by_flare(s.team, j)) {
		return true;
	}
	if (o.phantom_step_ticks > kPhantomStepStealthCutoff || camo_hides(i, j, bots_def_.sight_m)) {
		return false;
	}
	Real fx = 0;
	Real fz = -1;
	yaw_forward(s.in_yaw, fx, fz);
	Real ux = fx;
	Real uz = fz;
	normalize_xz(dx, dz, ux, uz); // on top of each other counts as in front
	if (ux * fx + uz * fz < bots_def_.view_cos) {
		return false;
	}
	if (raid_.gadgets_ever != 0) {
		Vec3 blocked;
		const Real sy = ground_at(s.pos.x, s.pos.z) + s.pos.y + Real(1.0);
		const Real oy = ground_at(o.pos.x, o.pos.z) + o.pos.y + Real(1.0);
		return sight_clear_with_gadgets(s.pos.x, sy, s.pos.z, o.pos.x, oy, o.pos.z, Real(0.05), blocked);
	}
	return !rock_between(s.pos, o.pos);
}

// A live actor of another side the bot may fight: never a hidden sleeper, nor any sleeping monster while it leaves a
// raid (#1015), and a down player only when its level finishes them.
bool World::bot_may_target(int i, int j, const BotLevelDef &lv) const {
	if (j == i || !valid_actor(j)) {
		return false;
	}
	const ActorState &o = state_.actors[j];
	if (data_.kinds[o.kind].structure) {
		return false; // raid bots cannot navigate to a solid pillar's centre
	}
	if (o.wake == WAKE_ASLEEP && in_raid(state_.actors[i]) && bot_leaving(i, state_.tick + 1)) {
		return false; // #1015: on its way out it lets sleeping monsters lie
	}
	return o.active && !o.ko && !concealed(o) && relation(i, j).hits && (lv.finish_downed || !is_down(j));
}

// Picks this tick's target; true when the bot perceives it now, false when it only remembers it (or has none).
bool World::bot_perceive(int i, BotPlayer &b, uint64_t t) {
	const BotLevelDef &lv = bots_def_.levels[b.level];
	const ActorState &s = state_.actors[i];
	const bool kept = b.target >= 0 && bot_may_target(i, b.target, lv) &&
			state_.actors[b.target].generation == b.target_generation;
	int pick = kept && bot_perceives(i, b.target) ? b.target : -1;
	if (pick < 0) {
		Real best_d2 = 0;
		for (int j = 0; j < state_.actor_count; ++j) {
			if (!bot_may_target(i, j, lv) || !bot_perceives(i, j)) {
				continue;
			}
			const Real dx = state_.actors[j].pos.x - s.pos.x;
			const Real dz = state_.actors[j].pos.z - s.pos.z;
			const Real d2 = dx * dx + dz * dz;
			if (pick >= 0 && d2 >= best_d2) {
				continue;
			}
			pick = j;
			best_d2 = d2;
		}
	}
	if (pick >= 0) {
		if (pick != b.target) {
			b.target = pick;
			b.target_generation = state_.actors[pick].generation;
			b.noted_move = -1;
			b.answer = BOT_ANSWER_NONE;
		}
		b.seen_tick = static_cast<int32_t>(std::min<uint64_t>(t, INT32_MAX));
		b.last_x = state_.actors[pick].pos.x;
		b.last_z = state_.actors[pick].pos.z;
		return true;
	}
	if (!kept || static_cast<int64_t>(t) - b.seen_tick > bots_def_.memory_ticks) {
		b.target = -1;
		b.noted_move = -1;
		b.answer = BOT_ANSWER_NONE;
	}
	return false;
}

// Notes the target's attack as it shows it: a new one when the move changed or its frame went back (a restart).
void World::bot_note(BotPlayer &b, const ActorState &s, const ActorState &ts) {
	if (ts.move < 0 || data_.moves[ts.move].hitboxes.empty()) {
		return;
	}
	if (ts.move != b.noted_move || ts.move_frame < b.noted_frame) {
		b.noted_move = ts.move;
		b.noted_start = static_cast<int32_t>(std::min<uint64_t>(state_.tick, INT32_MAX)); // the tick it was seen
		b.noted_hp = s.hp;
		b.answer = BOT_ANSWER_NONE;
		b.punished = 0;
	}
	b.noted_frame = ts.move_frame;
}

// Ticks from this tick to the noted attack's first active tick, as the target shows it (a charge held at its hold
// frame: the least it can be), and whether that attack is still to land (its move runs, not past its active frames).
int World::bot_ticks_to_hit(const BotPlayer &b, bool &pending) const {
	const ActorState &ts = state_.actors[b.target];
	pending = ts.move == b.noted_move && b.noted_move >= 0 && ts.move_frame <= data_.moves[ts.move].last_active();
	return pending ? data_.moves[ts.move].first_active() - ts.move_frame - 1 + ts.freeze : 0;
}

bool World::bot_guard_up(const ActorState & /*s*/) const {
	// GUARD blocking retired in Epic 12.
	return false;
}

// The answer to the noted attack, rolled once (three draws, whatever the outcome).
void World::bot_answer(int i, BotPlayer &b, const ActorState & /*ts*/, Real dist) {
	const BotLevelDef &lv = bots_def_.levels[b.level];
	const ActorState &s = state_.actors[i];
	const ActorKindDef &kd = data_.kinds[s.kind];
	const int32_t r_block = bot_roll(b);
	const int32_t r_dodge = bot_roll(b);
	const bool left = (bot_next(b) & 1u) != 0;
	b.answer = BOT_ANSWER_TAKE;
	bool pending = false;
	const int d = bot_ticks_to_hit(b, pending);
	if (!pending || dist > bots_def_.threat_m || s.hp < b.noted_hp) {
		return; // over, out of reach of a threat, or it already landed
	}
	// With GUARD retired, defensive block weight rolls convert cleanly to tactical evasion/dodge.
	const bool dodge = r_block < lv.block_permille || r_dodge < lv.dodge_permille;
	const int dm = bound_move(kd, CMD_DODGE_LEFT);
	if (!dodge || dm < 0 || data_.moves[dm].invulnerable.empty()) {
		return;
	}
	const MoveDef &dd = data_.moves[dm];
	if (d >= dd.invulnerable.first - 1 && (dd.stamina_cost <= 0 || s.stamina >= dd.stamina_cost)) {
		b.answer = left ? BOT_ANSWER_DODGE_LEFT : BOT_ANSWER_DODGE_RIGHT;
	}
}

// Carries out a block or dodge answer and holds a raised guard; true when that took this tick's input.
bool World::bot_defend(int i, BotPlayer &b, PendingInput &in, uint64_t t) {
	const ActorState &s = state_.actors[i];
	const ActorState &ts = state_.actors[b.target];
	bool pending = false;
	const int d = bot_ticks_to_hit(b, pending);
	const int32_t now = static_cast<int32_t>(std::min<uint64_t>(t, INT32_MAX));
	const bool live = pending && s.hp >= b.noted_hp; // still to land on the bot
	const auto face = [&]() {
		steer_toward(i, ts.pos.x, ts.pos.z);
		in.move_x = 0;
		in.move_z = 0;
	};
	if (live && bot_guard_up(s)) {
		const int to_end = data_.moves[ts.move].last_active() - ts.move_frame - 1 + ts.freeze;
		b.guard_until = std::max(b.guard_until, now + std::max(0, to_end) + bots_def_.guard_hold_ticks);
	}
	const bool raise = live && b.answer == BOT_ANSWER_BLOCK;
	if (raise) {
		face();
		if (!bot_guard_up(s)) {
			in.commands |= bit(CMD_GUARD);
		}
		const int to_end = data_.moves[ts.move].last_active() - ts.move_frame - 1 + ts.freeze;
		b.guard_until = now + std::max(0, to_end) + bots_def_.guard_hold_ticks;
		b.answer = BOT_ANSWER_DONE;
		return true;
	}
	const bool dodging = b.answer == BOT_ANSWER_DODGE_LEFT || b.answer == BOT_ANSWER_DODGE_RIGHT;
	if (dodging && live) {
		const MoveDef &dd = data_.moves[bound_move(data_.kinds[s.kind], CMD_DODGE_LEFT)];
		if (d < dd.invulnerable.first - 1) {
			b.answer = BOT_ANSWER_TAKE; // too late now
		} else if (ts.charging == 0 && d <= (dd.invulnerable.first + dd.invulnerable.last) / 2 - 1) {
			face();
			in.commands |= bit(b.answer == BOT_ANSWER_DODGE_LEFT ? CMD_DODGE_LEFT : CMD_DODGE_RIGHT);
			if (bot_guard_up(s)) {
				in.commands |= bit(CMD_GUARD_RELEASE);
			}
			b.answer = BOT_ANSWER_DONE;
			return true;
		}
	}
	return false;
}

// Spacing, attacks, chains, punishes and the guard's release.
void World::bot_fight(int i, BotPlayer &b, PendingInput &in, Real dist, uint64_t t) {
	const BotLevelDef &lv = bots_def_.levels[b.level];
	const ActorState &s = state_.actors[i];
	const ActorState &ts = state_.actors[b.target];
	const ActorKindDef &kd = data_.kinds[s.kind];
	const int32_t now = static_cast<int32_t>(std::min<uint64_t>(t, INT32_MAX));
	if (s.move != b.own_move) {
		b.own_move = s.move;
		b.chain_rolled = 0;
	}
	const auto attack = [&](int cmd) {
		steer_toward(i, ts.pos.x, ts.pos.z); // the move starts facing the target
		in.commands |= bit(cmd);
		b.attack_timer = lv.attack_every_ticks;
		b.whiff_rolled = 0;
	};
	// A light of the chain past its active frames: the next one, or the chain ends here.
	if (binds(kd, CMD_LIGHT, s.move) && s.move_frame > data_.moves[s.move].last_active() && b.chain_rolled == 0) {
		b.chain_rolled = 1;
		if (bot_roll(b) >= lv.chain_drop_permille) {
			attack(CMD_LIGHT);
			return;
		}
	}
	// A whiffed or blocked attack's recovery, seen reaction_ticks after its start.
	if (b.punished == 0 && b.noted_move >= 0 && ts.move == b.noted_move &&
			ts.move_frame > data_.moves[ts.move].last_active() &&
			static_cast<int64_t>(t) >= int64_t(b.noted_start) + lv.reaction_ticks) {
		b.punished = 1;
		if (bot_roll(b) < lv.punish_permille && s.hp >= b.noted_hp && dist <= bots_def_.reach_m) {
			attack(CMD_LIGHT);
			if (bot_guard_up(s)) {
				in.commands |= bit(CMD_GUARD_RELEASE);
			}
			return;
		}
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
	if (dist > bots_def_.reach_m) {
		brain_walk_to(i, ts.pos.x, ts.pos.z);
	} else {
		clear_path(state_.actors[i]);
		steer_toward(i, ts.pos.x, ts.pos.z);
		in.move_x = 0;
		in.move_z = 0;
	}
	if (!frees_this_tick(s)) {
		return;
	}
	if (bot_skill_react(i, b, in, dist, t)) { // #1016: the guard breaker into a guard, the gap closer to close
		return;
	}
	if (b.attack_timer > 0) {
		--b.attack_timer;
	}
	if (b.attack_timer > 0) {
		return;
	}
	if (dist <= bots_def_.reach_m) {
		const int skill = bot_skill_pick(i, b, dist); // #1016: a skill by weight, else light/heavy
		if (skill >= 0) {
			bot_press(i, b, in, skill);
			return;
		}
		// Occasional RMB Heavy commitment attack when off cooldown if bound and stamina permits.
		const int hm = bound_move(kd, CMD_GUARD);
		if (hm >= 0 && !data_.moves[hm].guard.enabled && bot_can_use(s, CMD_GUARD) && (bot_roll(b) < 250)) {
			bot_press(i, b, in, CMD_GUARD);
			return;
		}
		attack(CMD_LIGHT);
	} else if (dist <= bots_def_.whiff_m && b.whiff_rolled == 0) {
		b.whiff_rolled = 1;
		if (bot_roll(b) < lv.whiff_permille) {
			attack(CMD_LIGHT);
		}
	}
}

} // namespace combat
