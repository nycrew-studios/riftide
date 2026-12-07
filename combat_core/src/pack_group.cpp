// Grouped packs (pack_group.h, #2216): the rules block at load, the per-raid draw, and spawn_level's grouping of the
// drawn packs (more monsters, on a ring round the pack's centre).
#include "combat/pack_group.h"

#include "combat/world.h"

#include "internal.h"

#include <cmath>
#include <nlohmann/json.hpp>

namespace combat {
using namespace detail;

namespace {
const std::string kNone;

bool group_int(const nlohmann::json &o, const char *key, int &out, int lo, int hi, std::string &err) {
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number_integer() || it->get<int64_t>() < lo || it->get<int64_t>() > hi) {
		err = std::string("pack_group.") + key + " is an integer in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]";
		return false;
	}
	out = static_cast<int>(it->get<int64_t>());
	return true;
}

bool group_real(const nlohmann::json &o, const char *key, Real &out, Real lo, Real hi, std::string &err) {
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number() || !std::isfinite(it->get<double>()) || it->get<double>() < lo ||
			it->get<double>() > hi) {
		err = std::string("pack_group.") + key + " is a number in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]";
		return false;
	}
	out = it->get<Real>();
	return true;
}
} // namespace

bool parse_pack_group_json(const std::string &text, PackGroupDef &out, std::string &err) {
	const nlohmann::json o = nlohmann::json::parse(text, nullptr, false);
	if (o.is_discarded() || !o.is_object()) {
		err = "pack_group must be an object";
		return false;
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		const std::string &k = it.key();
		if (k != "share_permille" && k != "extra" && k != "spacing_m" && k != "separation_widths" && k != "adds" &&
				k != "notes") {
			err = "pack_group: unknown key " + k;
			return false;
		}
	}
	PackGroupDef d;
	if (!group_int(o, "share_permille", d.share_permille, 0, 1000, err) || !group_int(o, "extra", d.extra, 0, 8, err) ||
			!group_real(o, "spacing_m", d.spacing_m, Real(0.5), 8, err) ||
			!group_real(o, "separation_widths", d.separation_widths, Real(1.01), 10, err)) {
		return false;
	}
	const auto adds = o.find("adds");
	if (adds == o.end() || !adds->is_object()) {
		err = "pack_group.adds is an object: member kind -> the kind it adds";
		return false;
	}
	for (auto it = adds->begin(); it != adds->end(); ++it) {
		if (!it->is_string() || it->get<std::string>().empty()) {
			err = "pack_group.adds." + it.key() + " is a kind name";
			return false;
		}
		d.adds.emplace_back(it.key(), it->get<std::string>());
	}
	d.enabled = true;
	out = std::move(d);
	return true;
}

bool parse_pack_seed_json(const std::string &text, uint32_t &out, std::string &err) {
	const nlohmann::json v = nlohmann::json::parse(text, nullptr, false);
	if (v.is_discarded() || !v.is_number_unsigned() || v.get<uint64_t>() > 0xffffffffULL) {
		err = "arena: pack_seed must be an integer in [0, 4294967295]";
		return false;
	}
	out = static_cast<uint32_t>(v.get<uint64_t>());
	return true;
}

const std::string &pack_group_adds(const PackGroupDef &def, const std::string &kind) {
	for (const auto &[member, added] : def.adds) {
		if (member == kind) {
			return added;
		}
	}
	return kNone;
}

bool pack_group_drawn(const PackGroupDef &def, uint32_t world_seed, uint32_t pack_seed, int room, int group) {
	if (!def.enabled || def.share_permille <= 0) {
		return false;
	}
	const int32_t key[4] = {static_cast<int32_t>(world_seed), static_cast<int32_t>(pack_seed), room, group};
	const uint64_t h = fnv1a(key, sizeof(key), fnv1a("pack_group", 10));
	return static_cast<int>(h % 1000u) < def.share_permille;
}

// spawn_level's plan (pack_group.h): one entry per actor to place, the level's spawns in file order with a grouped
// pack's members moved to its ring, then each grouped pack's extras. False, with last_error_, when a spawn's kind or
// one pack_group adds is unknown or a player kind.
bool World::level_plan(int slots, std::vector<LevelPlacement> &plan) {
	const std::vector<LevelSpawnDef> &spawns = data_.arena.spawns;
	const PackGroupDef &pg = data_.rules.pack_group;
	const auto monster = [&](const std::string &kind, const std::string &where) {
		const int k = data_.find_kind(kind);
		if (k < 0 || data_.kinds[k].player) {
			last_error_ = "spawn_level: " + where + ": " + (k < 0 ? "unknown kind \"" : "a player kind \"") + kind + "\"";
		}
		return k >= 0 && !data_.kinds[k].player;
	};
	plan.clear();
	plan.reserve(spawns.size());
	for (size_t n = 0; n < spawns.size(); ++n) {
		if (!monster(spawns[n].kind_name, "spawns[" + std::to_string(n) + "]")) {
			return false;
		}
		plan.push_back(LevelPlacement{static_cast<int>(n), data_.find_kind(spawns[n].kind_name), spawns[n].x, spawns[n].z, false});
	}
	for (const auto &[member, added] : pg.adds) { // #2216: what a grouped pack adds
		if (!monster(added, "pack_group.adds." + member)) {
			return false;
		}
	}
	if (!pg.enabled || pg.share_permille <= 0) {
		return true;
	}
	int slots_left = slots - static_cast<int>(spawns.size());
	for (size_t first = 0; first < spawns.size(); ++first) {
		const int room = spawns[first].room;
		const int group = spawns[first].group;
		std::vector<int> members;
		bool open = true;
		for (size_t n = 0; n < spawns.size(); ++n) {
			if (spawns[n].room != room || spawns[n].group != group) {
				continue;
			}
			if (n < first) {
				open = false; // this pack was met at an earlier spawn
				break;
			}
			const LevelSpawnDef &sp = spawns[n];
			open = open && !sp.hidden && !sp.no_leash && sp.haul_mult == Real(1) &&
					static_cast<int>(n) != data_.arena.keeper_spawn && static_cast<int>(n) != objectives_level_.ward_spawn;
			members.push_back(static_cast<int>(n));
		}
		if (!open || members.empty() || !pack_group_drawn(pg, seed_, data_.arena.pack_seed, room, group)) {
			continue;
		}
		// The members, then the extras: each the kind its member adds, the members in turn.
		std::vector<LevelPlacement> pack;
		for (const int n : members) {
			pack.push_back(plan[n]);
		}
		for (int e = 0, turn = 0; e < pg.extra && slots_left > 0 && turn < pg.extra * static_cast<int>(members.size()); ++turn) {
			const int n = members[turn % members.size()];
			const std::string &added = pack_group_adds(pg, spawns[n].kind_name);
			if (added.empty()) {
				continue;
			}
			pack.push_back(LevelPlacement{n, data_.find_kind(added), spawns[n].x, spawns[n].z, true});
			++e;
			--slots_left;
		}
		// The centre: the members' mean, or the first member's spot when that stands in rock.
		Real cx = 0;
		Real cz = 0;
		for (const int n : members) {
			cx += spawns[n].x;
			cz += spawns[n].z;
		}
		cx /= Real(members.size());
		cz /= Real(members.size());
		const Real body_m = data_.kinds[pack[0].kind].push_radius;
		if (terrain_path_touches(Vec3{cx, 0, cz}, Vec3{cx, 0, cz}, body_m) || room_at(cx, cz) != room) {
			cx = spawns[members[0]].x;
			cz = spawns[members[0]].z;
		}
		// The ring: neighbours spacing_m apart (a chord), first spot north of the centre (-Z), clockwise from above.
		const int count = static_cast<int>(pack.size());
		const Real radius_m = count < 2 ? Real(0) : pg.spacing_m / (Real(2) * det_sin(kPi / Real(count)));
		for (int k = 0; k < count; ++k) {
			LevelPlacement &p = pack[k];
			const Real a = Real(2) * kPi * Real(k) / Real(count);
			const Real x = cx + radius_m * det_sin(a);
			const Real z = cz - radius_m * det_cos(a);
			const Real r = data_.kinds[p.kind].push_radius;
			if (terrain_path_touches(Vec3{cx, 0, cz}, Vec3{x, 0, z}, r) || room_at(x, z) != room) {
				p.kind = p.extra ? -1 : p.kind; // a member keeps its spawn; an extra is dropped
				continue;
			}
			p.x = x;
			p.z = z;
		}
		for (int k = 0; k < count; ++k) {
			LevelPlacement p = pack[k];
			p.grouped = true;
			if (!p.extra) {
				plan[p.spawn] = p;
			} else if (p.kind >= 0) {
				plan.push_back(p);
			}
		}
	}
	return true;
}

} // namespace combat
