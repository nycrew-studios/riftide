// Replay runner: the agent's fastest test loop and the future server's seed.
//   combat_replay <script.json> [--poses DIR] [--dump-every N] [--events] [--warm OTHER.json]...
//     loads poses/ (and the script's level, #191), spawns the script's actors
//     (then the level's monsters), runs it to its "ticks", prints
//     the final checksum and FightStats, then on a raid level each player's raid result (#605);
//     exits 1 if "expect_checksum" mismatches.
//     --warm runs each OTHER script to its end first, in this process and a world of its own, and prints one
//     "warm" line for it: a server hosts raid after raid in one process, so the script's own output must not
//     change (raid_reset_test.cpp compares it with a cold run's).
//   combat_replay <ticks>    empty world, M1a smoke form.
#include "combat/replay.h"
#include "combat/stacks.h"
#include "combat/world.h"

#include "repo_dir.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

namespace {

bool all_digits(const char *s) {
	if (*s == '\0') {
		return false;
	}
	for (; *s; ++s) {
		if (*s < '0' || *s > '9') {
			return false;
		}
	}
	return true;
}

// Items in held's order (worn, then bag) as "weapon=arming_sword bag0=foundry_blade:fir" (the found-in-raid
// mark as ":fir"), empty slots left out; "-" for none.
std::string raid_items(const combat::World &w, const combat::ItemRef (&items)[combat::kHeldSlots]) {
	const std::vector<combat::ItemDef> &defs = w.raid_data().items.items;
	std::string out;
	for (int k = 0; k < combat::kHeldSlots; ++k) {
		const combat::ItemRef &r = items[k];
		if (r.def < 0 || r.def >= static_cast<int>(defs.size())) {
			continue;
		}
		out += out.empty() ? "" : " ";
		out += k < combat::kWornSlots ? combat::worn_slot_name(k) : "bag" + std::to_string(k - combat::kWornSlots);
		out += "=" + defs[r.def].id;
		out += (r.flags & combat::ITEM_FOUND_IN_RAID) ? ":fir" : "";
		out += combat::item_count(r) > 1 ? "x" + std::to_string(combat::item_count(r)) : ""; // #1353: a stack
	}
	return out.empty() ? "-" : out;
}

// The raid's result (#605): its end tick, then per player slot in the raid (a live actor holds it, or it has an
// outcome) the outcome and its tick, its body (#589, -1 = none), what it takes home and what its body holds.
void print_raid_result(const combat::World &w) {
	const combat::RaidState &raid = w.raid_state();
	const combat::State &st = w.state();
	std::printf("raid tick_end %d over %d\n", raid.raid_tick_end, raid.raid_over);
	for (int slot = 0; slot < combat::kMaxPlayers; ++slot) {
		const combat::RaidPlayerState &p = raid.players[slot];
		bool inside = p.outcome != combat::RAID_RUNNING;
		for (int i = 0; i < st.actor_count; ++i) {
			inside = inside || (st.actors[i].active && st.actors[i].player_slot == slot);
		}
		if (!inside) {
			continue;
		}
		int body = -1;
		for (int b = 0; b < st.body_count && b < combat::kMaxBodies; ++b) {
			if (st.bodies[b].active && st.bodies[b].player_slot == slot) {
				body = b;
			}
		}
		combat::ItemRef home[combat::kHeldSlots];
		w.raid_result(slot, home);
		std::printf("raid player %d outcome %s tick %d body %d home %s held %s\n", slot,
				combat::raid_outcome_name(p.outcome), p.outcome_tick, body, raid_items(w, home).c_str(),
				raid_items(w, p.held).c_str());
		if (const int why = w.run_through(slot); why != combat::RUN_THROUGH_NONE) { // #1796
			std::printf("raid player %d run_through %s\n", slot, combat::run_through_name(why));
		}
	}
	// #928: each monster body's drops, rolled or not, as "slot0=healing_potion:fir" ("-": it rolled nothing, or was
	// emptied).
	const std::vector<combat::ItemDef> &defs = w.raid_data().items.items;
	const std::vector<combat::ActorKindDef> &kinds = w.data().kinds;
	for (int b = 0; b < st.body_count && b < combat::kMaxBodies; ++b) {
		const combat::ItemRef *loot = w.monster_loot(b);
		if (loot == nullptr) {
			continue;
		}
		std::string items;
		for (int k = 0; k < combat::kDropSlots; ++k) {
			if (loot[k].def >= 0 && loot[k].def < static_cast<int>(defs.size())) {
				items += (items.empty() ? "slot" : " slot") + std::to_string(k) + "=" + defs[loot[k].def].id;
				items += (loot[k].flags & combat::ITEM_FOUND_IN_RAID) ? ":fir" : "";
			}
		}
		const int kind = st.bodies[b].kind;
		std::printf("raid body %d kind %s tick %d drops %s\n", b,
				kind >= 0 && kind < static_cast<int>(kinds.size()) ? kinds[kind].name.c_str() : "-", st.bodies[b].tick,
				items.empty() ? "-" : items.c_str());
	}
}

// One script, read from `path`, run to its end in a new world as main() runs its own: a raid before the next.
bool run_warm(const std::string &path, const std::string &poses, std::string &err) {
	std::ifstream f(path, std::ios::binary);
	if (!f) {
		err = "cannot read " + path;
		return false;
	}
	std::ostringstream ss;
	ss << f.rdbuf();
	combat::Script script;
	auto w = std::make_unique<combat::World>();
	if (!combat::parse_script(ss.str(), script, err) || !combat::load_pose_dir(*w, poses, err) ||
			!combat::load_script_level(*w, script, poses + "/..", err) || !combat::run_script(*w, script, err)) {
		err = path + ": " + err;
		return false;
	}
	std::printf("warm %s tick %llu checksum %s\n", path.c_str(), static_cast<unsigned long long>(w->tick()),
			combat::checksum_hex(w->checksum()).c_str());
	return true;
}

int usage() {
	std::fprintf(stderr, "usage: combat_replay <script.json> [--poses DIR] [--dump-every N] [--events] [--warm OTHER.json]...\n"
						 "       combat_replay <ticks>\n");
	return 2;
}

} // namespace

int main(int argc, char **argv) {
	if (argc < 2) {
		return usage();
	}
	if (all_digits(argv[1])) {
		const long ticks = std::strtol(argv[1], nullptr, 10);
		auto w_ptr = std::make_unique<combat::World>();
		combat::World &w = *w_ptr;
		for (long i = 0; i < ticks; ++i) {
			w.step();
		}
		std::printf("core %s tick %llu checksum %s\n", combat::World::version(),
				static_cast<unsigned long long>(w.tick()), combat::checksum_hex(w.checksum()).c_str());
		return 0;
	}

	std::string script_path = argv[1];
	std::string poses = repo_dir::poses();
	long dump_every = 0;
	bool print_events = false;
	std::vector<std::string> warm;
	for (int i = 2; i < argc; ++i) {
		if (std::strcmp(argv[i], "--poses") == 0 && i + 1 < argc) {
			poses = argv[++i];
		} else if (std::strcmp(argv[i], "--dump-every") == 0 && i + 1 < argc) {
			dump_every = std::strtol(argv[++i], nullptr, 10);
		} else if (std::strcmp(argv[i], "--events") == 0) {
			print_events = true;
		} else if (std::strcmp(argv[i], "--warm") == 0 && i + 1 < argc) {
			warm.emplace_back(argv[++i]);
		} else {
			return usage();
		}
	}

	for (const std::string &path : warm) {
		std::string err;
		if (!run_warm(path, poses, err)) {
			std::fprintf(stderr, "warm %s\n", err.c_str());
			return 2;
		}
	}

	std::ifstream f(script_path, std::ios::binary);
	if (!f) {
		std::fprintf(stderr, "cannot read %s\n", script_path.c_str());
		return 2;
	}
	std::ostringstream ss;
	ss << f.rdbuf();

	std::string err;
	combat::Script script;
	if (!combat::parse_script(ss.str(), script, err)) {
		std::fprintf(stderr, "%s\n", err.c_str());
		return 2;
	}
	auto w_ptr = std::make_unique<combat::World>();
	combat::World &w = *w_ptr;
	if (!combat::load_pose_dir(w, poses, err)) {
		std::fprintf(stderr, "poses %s: %s\n", poses.c_str(), err.c_str());
		return 2;
	}
	// A script's level (#191) is relative to the repo root: the poses directory's parent.
	if (!combat::load_script_level(w, script, poses + "/..", err)) {
		std::fprintf(stderr, "%s\n", err.c_str());
		return 2;
	}
	if (!combat::spawn_script(w, script, err)) { // the script's actors on their teams (#586), then the level's
		std::fprintf(stderr, "%s\n", err.c_str());
		return 2;
	}
	while (w.tick() < script.ticks) {
		combat::apply_script_tick(w, script, w.tick() + 1);
		if (!w.step()) {
			std::fprintf(stderr, "step at tick %llu: %s\n", static_cast<unsigned long long>(w.tick() + 1),
					w.last_error().c_str());
			return 2;
		}
		for (const combat::Event &e : w.drain_events()) {
			if (!print_events) {
				continue;
			}
			std::printf("event tick %llu %s actor %d other %d move %s value %d value2 %d reaction %s detail %s",
					static_cast<unsigned long long>(e.tick), combat::event_name(e.type), e.actor, e.other,
					(e.move >= 0 ? w.data().moves[e.move].name.c_str() : "-"), e.value, e.value2,
					(e.reaction >= 0 ? w.data().reactions.reactions[e.reaction].name.c_str() : "-"),
					e.type == combat::EV_COMMAND_DROPPED                                             ? combat::drop_detail_name(e.detail)
							: e.type == combat::EV_LEASHED                                           ? combat::leash_detail_name(e.detail)
							: e.type == combat::EV_DESCENT_END                                       ? combat::descent_outcome_name(e.detail)
							: e.type == combat::EV_SPAWN_REFUSED                                     ? combat::spawn_refusal_name(e.detail)
							: e.type == combat::EV_ITEM_REFUSED                                      ? combat::item_refusal_name(e.detail)
							: e.type == combat::EV_SEAM_CHANNEL_END                                  ? combat::channel_end_name(e.detail)
							: e.type == combat::EV_REVIVE_END || e.type == combat::EV_EXECUTE_END    ? combat::revive_end_name(e.detail)
							: e.type == combat::EV_DOWN_OUT                                          ? combat::down_out_name(e.detail)
							: e.type == combat::EV_SEARCH_CLOSE                                      ? combat::search_end_name(e.detail)
							: e.type == combat::EV_MARK_END                                          ? combat::mark_end_name(e.detail)
							: e.type == combat::EV_REGEN_END                                         ? combat::regen_end_name(e.detail)
							: e.type == combat::EV_SEARCH_REVEAL || e.type == combat::EV_SEARCH_OPEN ? "-"
																									 : combat::hit_detail_name(e.detail));
			if (e.type == combat::EV_COMMAND_DROPPED) {
				std::printf(" command %s by %s", combat::command_name(e.value),
						e.other >= 0 ? combat::command_name(e.other) : "-");
			}
			if (e.type == combat::EV_SEARCH_REVEAL) {
				std::printf(" slot %d", e.detail); // #1010: -1 = an empty place's scan ended
			}
			if (e.type == combat::EV_BODY || e.type == combat::EV_SPAWN_REFUSED) {
				std::printf(" x %.3f z %.3f", static_cast<double>(e.x), static_cast<double>(e.z)); // #589: the spot
			}
			if (e.type == combat::EV_HIT) {
				const combat::HitFrameData &h = e.hit;
				std::printf(" frame %d startup %d active %d recovery %d held %d level %d combo %d stun %d advantage %d"
							" cancel %d cancel_advantage %d move_cancel %d move_cancel_advantage %d",
						h.frame, h.startup, h.active, h.recovery, h.held, h.level, h.combo, h.stun, h.advantage, h.cancel,
						h.cancel_advantage, h.move_cancel, h.move_cancel_advantage);
			}
			std::printf("\n");
		}
		if (dump_every > 0 && w.tick() % static_cast<uint64_t>(dump_every) == 0) {
			std::printf("state %s\n", combat::state_json(w).c_str());
		}
	}
	const std::string hex = combat::checksum_hex(w.checksum());
	std::printf("core %s tick %llu checksum %s\n", combat::World::version(), static_cast<unsigned long long>(w.tick()),
			hex.c_str());
	std::printf("stats %s\n", combat::stats_json(w).c_str());
	if (!script.traversal.empty()) {
		std::printf("traversal checksum %s\n", combat::checksum_hex(w.traversal_checksum()).c_str());
	}
	if (w.raid_data().level.has_raid) {
		print_raid_result(w);
		std::printf("raid checksum %s\n", combat::checksum_hex(w.raid_checksum()).c_str());
	}
	for (int slot = 0; slot < combat::kMaxPlayers && !script.xp_floor.empty(); ++slot) { // #1020
		const combat::XpResult x = w.xp_result(slot);
		if (x.earned > 0 || x.kept > 0) {
			std::printf("xp player %d kills %d players %d loot %d earned %d extract %d bonus %d kept %d\n", slot, x.kills,
					x.players, x.loot, x.earned, x.extract, x.bonus, x.kept);
		}
	}
	if (!script.expect_checksum.empty()) {
		const bool ok = script.expect_checksum == hex;
		std::printf("expect %s %s\n", script.expect_checksum.c_str(), ok ? "ok" : "MISMATCH");
	}
	if (!script.expect_raid_checksum.empty()) {
		const bool ok = w.raid_data().level.has_raid && script.expect_raid_checksum == combat::checksum_hex(w.raid_checksum());
		std::printf("expect_raid %s %s\n", script.expect_raid_checksum.c_str(), ok ? "ok" : "MISMATCH");
	}
	if (!combat::verify_script_checksums(w, script, err)) {
		std::fprintf(stderr, "%s\n", err.c_str());
		return 1;
	}
	return 0;
}
