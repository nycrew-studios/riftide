// Emscripten C ABI bridge wrapping combat_core for Riftide Web.
// Compiled with -ffp-contract=off -fno-fast-math -fno-exceptions -DJSON_NOEXCEPTION.
#include "wasm_shared.h"

#include "net/order_input.h"

#include "combat/archer.h"
#include "combat/basic_attack.h"
#include "combat/bots.h"
#include "combat/defs.h"
#include "combat/downed.h"
#include "combat/events.h"
#include "combat/gadgets.h"
#include "combat/gear_tiers.h"
#include "combat/monster_drops.h"
#include "combat/perks.h"
#include "combat/raid.h"
#include "combat/replay.h"
#include "combat/search.h"
#include "combat/stacks.h"
#include "combat/state.h"
#include "combat/status.h"
#include "combat/weight.h"
#include "combat/world.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

namespace {

using nlohmann::json;

// Exact strides matching web/src/sim/types.ts
constexpr int kActorStride = 35; // 26–27: regen; 28–33: hurtbox and attack timing
constexpr int kProjStride = 10;
constexpr int kHazardStride = 9;
constexpr int kNovaStride = 5;
constexpr int kGadgetStride = 9;
constexpr int kEventStride = 13;
constexpr int kShapeStride = 14;
constexpr int kMaxEvents = 256;
constexpr int kMaxShapes = 512;

// Pre-allocated zero-copy flat buffers in WASM linear memory
float g_actors[combat::kMaxActors * kActorStride] = {};
int g_actor_count = 0;

float g_projs[combat::kMaxProjectiles * kProjStride] = {};
int g_proj_count = 0;

float g_hazards[combat::kMaxHazards * kHazardStride] = {};
int g_hazard_count = 0;

// SPEC-0022 AC-11. At most one preview per actor and one circle per live hazard.
float g_novas[(combat::kMaxActors + combat::kMaxHazards) * kNovaStride] = {};
int g_nova_count = 0;

float g_gadgets[combat::kMaxGadgets * kGadgetStride] = {};
int g_gadget_count = 0;

float g_events[kMaxEvents * kEventStride] = {};
int g_event_count = 0;

float g_shapes[kMaxShapes * kShapeStride] = {};
int g_shape_count = 0;

// Cached worlds so level load and raid reset are instant
combat::PoseTexts g_pose_texts;
std::string g_merchants_text;
bool g_poses_ready = false;

std::unique_ptr<combat::World> g_base_world;
std::unique_ptr<combat::World> g_level_world;
std::unique_ptr<combat::World> g_world;
combat::OpeningTracker g_openings;
const combat::World *g_online_world = nullptr;
const combat::World *g_confirmed_world = nullptr;

// Item id -> human-readable display name parsed from poses/items.json
std::unordered_map<std::string, std::string> g_item_display_names;

// Track hero player_slot from cc_start_raid or online ClientSession
int g_hero_actor_id = -1;
int g_hero_player_slot = -1;
// SPEC-0021 AC-76. The local owner's receipt is presentation data, outside the replay state.
json g_local_loss;

using RosterMeta = cc_wasm::RosterEntry;
std::vector<RosterMeta> g_roster;

// Every event of the last offline step, kept for the scenario ABI (scenario_wasm.cpp); moved in, never copied.
std::vector<combat::Event> g_last_events;

const combat::World *active_world() {
	return g_online_world != nullptr ? g_online_world : g_world.get();
}

const char *bot_goal_name(int goal) {
	switch (goal) {
		case combat::BOT_GOAL_ROAM:  return "roam";
		case combat::BOT_GOAL_LOOT:  return "loot";
		case combat::BOT_GOAL_LEAVE: return "extract";
		case combat::BOT_GOAL_CRAWL: return "crawl";
		case combat::BOT_GOAL_DRINK: return "heal";
		case combat::BOT_GOAL_RETREAT: return "retreat";
		case combat::BOT_GOAL_REVIVE: return "revive";
		case combat::BOT_GOAL_PROTECT: return "protect";
		case combat::BOT_GOAL_REGROUP: return "regroup";
		case combat::BOT_GOAL_FOLLOW: return "follow";
		default:                     return "fight";
	}
}

// Static string buffers returned across the C ABI
std::string g_last_error;
std::string g_checksum_str;
std::string g_json_buf;

// Maps combat_core EventType -> web/src/sim/types.ts EV constants (-1 = skip)
int map_event_type(int32_t t) {
	switch (t) {
		case combat::EV_MOVE_START:       return 0;
		case combat::EV_HIT:              return 1;
		case combat::EV_EVADE:            return 2;
		case combat::EV_DODGE_FAILED:     return 3;
		case combat::EV_COOLDOWN_BLOCKED: return 4;
		case combat::EV_KO:               return 5;
		case combat::EV_BLOCKED:          return 6;
		case combat::EV_GUARD_BREAK:      return 7;
		case combat::EV_HEAL:             return 8;
		case combat::EV_PHASE:            return 9;
		case combat::EV_HAZARD:           return 10;
		case combat::EV_HAZARD_BURST:     return 11;
		case combat::EV_MANA_BLOCKED:     return 12;
		case combat::EV_SPAWN:            return 13;
		case combat::EV_DESPAWN:          return 14;
		case combat::EV_BODY:             return 15;
		case combat::EV_ITEM:             return 16;
		case combat::EV_ITEM_REFUSED:     return 17;
		case combat::EV_SEAM_CHANNEL:     return 18;
		case combat::EV_SEAM_CHANNEL_END: return 19;
		case combat::EV_SEAM_OPEN:        return 20;
		case combat::EV_SEAM_SHUT:        return 21;
		case combat::EV_SEAM_READY:       return 22;
		case combat::EV_EXTRACT:          return 23;
		case combat::EV_RAID_END:         return 24;
		case combat::EV_PROJECTILE:       return 25;
		case combat::EV_PROJECTILE_END:   return 26;
		case combat::EV_DOWN:             return 27;
		case combat::EV_REVIVE:           return 28;
		case combat::EV_REVIVED:          return 29;
		case combat::EV_DOWN_OUT:         return 30;
		case combat::EV_SEARCH_OPEN:      return 31;
		case combat::EV_SEARCH_REVEAL:    return 32;
		case combat::EV_SEARCH_CLOSE:     return 33;
		case combat::EV_REVIVE_END:       return 34;
		case combat::EV_PASSIVE:          return 35;
		case combat::EV_GADGET:           return 36;
		case combat::EV_ITEM_SHATTER:     return 37;
		case combat::EV_SEAM_CHARGE:      return 38;
		case combat::EV_REGEN_TICK:       return 39; // SPEC-0002 (EV_REGEN_END stays here: the bars read the snapshot)
		case combat::EV_EXECUTE:          return 40; // SPEC-0001 AC-7: the finisher's channel starts
		case combat::EV_EXECUTE_END:      return 41; // SPEC-0001 AC-7: it ended (detail ReviveEnd; done: down_out follows)
		case combat::EV_COMMAND_DROPPED:  return 42; // SPEC-0017: refused presses (detail DropDetail) for the pinned toast
		case combat::EV_INTERACT_END:     return 43;
		case combat::EV_MARK:             return 44;
		case combat::EV_MARK_END:         return 45;
		default:                          return -1;
	}
}

const char *ui_item_kind(const combat::ItemDef &def) {
	switch (def.kind) {
		case combat::ITEM_WEAPON:   return "weapon";
		case combat::ITEM_ARMOUR:   return "armor";
		case combat::ITEM_POTION:   return "consumable";
		case combat::ITEM_GADGET:   return "gadget";
		case combat::ITEM_VALUABLE: return "valuable";
		case combat::ITEM_KEY:      return "key";
		default:                    return "unknown";
	}
}

const char *rarity_name_str(int rarity) {
	switch (rarity) {
		case combat::RARITY_UNCOMMON: return "uncommon";
		case combat::RARITY_MAGIC:    return "magic";
		case combat::RARITY_RARE:     return "rare";
		case combat::RARITY_MYTHIC:   return "mythic";
		default:                      return "common";
	}
}

std::string item_display_name(const std::string &id) {
	auto it = g_item_display_names.find(id);
	if (it != g_item_display_names.end() && !it->second.empty()) {
		return it->second;
	}
	return id;
}

json make_slot_json(int slot_idx, const combat::ItemRef &ref, const std::vector<combat::ItemDef> &defs, bool revealed) {
	if (!revealed || ref.def < 0 || ref.def >= static_cast<int>(defs.size())) {
		return json{
			{"slot", slot_idx},
			{"itemId", -1},
			{"name", ""},
			{"displayName", "???"},
			{"kind", "unknown"},
			{"wornSlot", ""},
			{"tier", 0},
			{"rarity", 0},
			{"rarityName", "common"},
			{"livesRemaining", 0},
			{"maxLives", 0},
			{"extracted", false},
			{"perks", json::array()},
			{"mythicPassiveId", 0},
			{"value", 0},
			{"count", 1},
			{"maxStack", 1},
			{"massG", 0},
			{"foundInRaid", false},
			{"uid", 0},
			{"revealed", false},
		};
	}
	const combat::ItemDef &d = defs[ref.def];
	const int eff_rarity = combat::item_effective_rarity(ref, d);
	return json{
		{"slot", slot_idx},
		{"itemId", static_cast<int>(ref.def)},
		{"name", d.id},
		{"displayName", item_display_name(d.id)},
		{"kind", ui_item_kind(d)},
		{"wornSlot", d.slot >= 0 ? combat::worn_slot_name(d.slot) : ""},
		{"tier", d.tier},
		{"rarity", eff_rarity},
		{"rarityName", rarity_name_str(eff_rarity)},
		{"livesRemaining", static_cast<int>(ref.lives_remaining)},
		{"maxLives", static_cast<int>(ref.max_lives)},
		{"extracted", (ref.meta_flags & combat::ITEM_META_EXTRACTED) != 0},
		{"perks", {static_cast<int>(ref.perks[0]), static_cast<int>(ref.perks[1]), static_cast<int>(ref.perks[2])}},
		{"mythicPassiveId", static_cast<int>(ref.mythic_passive_id)},
		{"value", d.value},
		{"count", combat::item_count(ref)},
		{"maxStack", std::max(1, d.stack)},
		{"massG", d.mass_g},
		{"foundInRaid", (ref.flags & combat::ITEM_FOUND_IN_RAID) != 0},
		{"uid", ref.uid},
		{"revealed", true},
	};
}

void write_shape(int actor_id, bool is_hurtbox, const combat::WorldShape &sh) {
	if (g_shape_count >= kMaxShapes) {
		return;
	}
	float *dst = g_shapes + g_shape_count * kShapeStride;
	dst[0] = static_cast<float>(actor_id);
	dst[1] = is_hurtbox ? 1.0f : 0.0f;
	dst[2] = static_cast<float>(static_cast<int>(sh.shape));
	dst[3] = sh.a.x;
	dst[4] = sh.a.y;
	dst[5] = sh.a.z;
	dst[6] = sh.b.x;
	dst[7] = sh.b.y;
	dst[8] = sh.b.z;
	dst[9] = sh.radius;
	dst[10] = sh.inner;
	dst[11] = sh.angle_from;
	dst[12] = sh.angle_to;
	dst[13] = sh.active ? 1.0f : 0.0f;
	++g_shape_count;
}

void write_nova(int owner, float x, float z, float radius, bool fuse) {
	float *dst = g_novas + g_nova_count++ * kNovaStride;
	dst[0] = static_cast<float>(owner);
	dst[1] = x;
	dst[2] = z;
	dst[3] = radius;
	dst[4] = fuse ? 1.0f : 0.0f;
}

void snapshot_buffers() {
	g_actor_count = 0;
	g_proj_count = 0;
	g_hazard_count = 0;
	g_nova_count = 0;
	g_gadget_count = 0;
	g_shape_count = 0;

	const combat::World *w = active_world();
	if (!w) {
		return;
	}

	const combat::State &st = w->state();
	const combat::GameData &gd = w->data();
	const int move_count = static_cast<int>(gd.moves.size());
	std::vector<combat::WorldShape> hit_shapes;

	// Actors + DebugShapes
	for (int i = 0; i < st.actor_count && i < combat::kMaxActors; ++i) {
		const combat::ActorState &a = st.actors[i];
		if (!a.active) {
			continue;
		}
		const bool hidden = w->hidden(i);
		float *dst = g_actors + g_actor_count * kActorStride;
		const bool has_move = a.move >= 0 && a.move < move_count;
		const combat::MoveDef *md = has_move ? &gd.moves[a.move] : nullptr;
		const float world_y = a.pos.y + w->ground_at(a.pos.x, a.pos.z);

		// Nova starts at the caster's feet. The live hazard takes over on its spawn frame.
		// Query the effective radius without allocating a hazard slot or changing the simulation.
		if (md && md->name == "wz_nova" && !md->hazards.empty() && a.move_frame < md->hazards.front().frame &&
				!a.ko && !w->is_down(i)) {
			combat::HazardState preview{};
			preview.owner = i;
			preview.move = a.move;
			preview.def = 0;
			write_nova(i, a.pos.x, a.pos.z, w->hazard_radius(preview), false);
		}

		dst[0] = static_cast<float>(i);
		dst[1] = static_cast<float>(a.kind);
		dst[2] = hidden ? 0.0f : 1.0f;
		dst[3] = static_cast<float>(a.team);
		dst[4] = static_cast<float>(a.hp);
		dst[5] = static_cast<float>(a.max_hp);
		dst[6] = a.ko ? 1.0f : 0.0f;
		dst[7] = a.pos.x;
		dst[8] = world_y;
		dst[9] = a.pos.z;
		dst[10] = a.face_x;
		dst[11] = a.face_z;
		dst[12] = static_cast<float>(a.move);
		dst[13] = static_cast<float>(a.move_frame);
		dst[14] = md ? static_cast<float>(md->total()) : 0.0f;
		dst[15] = md ? static_cast<float>(md->first_active()) : 0.0f;
		dst[16] = md ? static_cast<float>(md->last_active()) : 0.0f;
		dst[17] = static_cast<float>(a.held);
		dst[18] = a.stamina;
		dst[19] = a.mana;
		dst[20] = static_cast<float>(a.react_phase);
		dst[21] = static_cast<float>(a.react_frame);
		dst[22] = static_cast<float>(a.wake);
		dst[23] = a.walk_mps;
		int weapon_rarity = 0;
		int gear_rarity_max = 0;
		if (w->raid_data().ready && a.player_slot >= 0 && a.player_slot < combat::kMaxPlayers) {
			const auto &defs = w->raid_data().items.items;
			const combat::RaidPlayerState &rp = w->raid_state().players[a.player_slot];
			for (int ws = combat::WORN_WEAPON; ws <= combat::WORN_FEET; ++ws) {
				const combat::ItemRef &ref = rp.worn[ws];
				if (ref.def >= 0 && ref.def < static_cast<int>(defs.size())) {
					const int r = combat::item_effective_rarity(ref, defs[ref.def]);
					if (ws == combat::WORN_WEAPON) {
						weapon_rarity = r;
					}
					gear_rarity_max = std::max(gear_rarity_max, r);
				}
			}
		}
		dst[24] = static_cast<float>(weapon_rarity);
		dst[25] = static_cast<float>(gear_rarity_max);
		int32_t regen_hp = 0;
		int32_t regen_ticks = 0;
		w->regen_left(i, regen_hp, regen_ticks); // SPEC-0002 AC-8: the HP bar's ghost segment
		dst[26] = static_cast<float>(regen_hp);
		dst[27] = static_cast<float>(regen_ticks);
		const auto &kind = gd.kinds[a.kind];
		dst[28] = kind.hurt_radius;
		dst[29] = kind.hurt_height;
		const auto basic = combat::basic_profile(kind.name);
		dst[30] = basic.reach;
		dst[31] = a.basic_recovery;
		dst[32] = static_cast<float>(basic.interval);
		dst[33] = md && a.basic_target && a.move_frame < md->first_active()
				? static_cast<float>(basic.windup - (basic.interval - a.basic_recovery)) : 0;
		dst[34] = a.react_phase == combat::RP_NONE ? 0.0f : static_cast<float>(w->reaction_ticks_left(i));
		++g_actor_count;

		if (!hidden) {
			write_shape(i, true, w->hurtbox(i));
			w->hitboxes(i, hit_shapes);
			for (const combat::WorldShape &hs : hit_shapes) {
				write_shape(i, false, hs);
			}
		}
	}

	// Projectiles
	for (int i = 0; i < combat::kMaxProjectiles; ++i) {
		const combat::ProjectileState &pr = st.projectiles[i];
		if (!pr.active) {
			continue;
		}
		float radius = 0.15f;
		int proj_kind = 1; // 0 = arrow, 1 = arcane/magic, 2 = other
		if (pr.move >= 0 && pr.move < move_count) {
			const combat::MoveDef &md = gd.moves[pr.move];
			if (pr.def >= 0 && pr.def < static_cast<int>(md.projectiles.size())) {
				radius = md.projectiles[pr.def].radius;
			}
			if (md.scales_with == combat::POWER_ARROW) {
				proj_kind = 0;
			} else if (md.scales_with == combat::POWER_ARCANE) {
				proj_kind = 1;
			} else {
				proj_kind = 2;
			}
		}
		float *dst = g_projs + g_proj_count * kProjStride;
		dst[0] = static_cast<float>(i);
		dst[1] = static_cast<float>(pr.owner);
		dst[2] = static_cast<float>(pr.team);
		dst[3] = pr.pos.x;
		dst[4] = pr.pos.y;
		dst[5] = pr.pos.z;
		dst[6] = pr.vel.x;
		dst[7] = pr.vel.z;
		dst[8] = radius;
		dst[9] = static_cast<float>(proj_kind);
		++g_proj_count;
	}

	// Hazards
	for (int i = 0; i < combat::kMaxHazards; ++i) {
		const combat::HazardState &h = st.hazards[i];
		if (!h.active) {
			continue;
		}
		const int team = w->valid_actor(h.owner) ? st.actors[h.owner].team : 0;
		const float radius = w->hazard_radius(h);
		const float progress = h.fuse_total > 0
			? std::clamp(1.0f - static_cast<float>(h.fuse_left) / static_cast<float>(h.fuse_total), 0.0f, 1.0f)
			: 1.0f;
		float *dst = g_hazards + g_hazard_count * kHazardStride;
		dst[0] = static_cast<float>(i);
		dst[1] = static_cast<float>(h.owner);
		dst[2] = static_cast<float>(team);
		dst[3] = h.x;
		dst[4] = h.z;
		dst[5] = radius;
		dst[6] = 1.0f;
		dst[7] = progress;
		const bool nova = h.move >= 0 && h.move < move_count && gd.moves[h.move].name == "wz_nova";
		dst[8] = nova ? 1.0f : 0.0f;
		if (nova) {
			write_nova(h.owner, h.x, h.z, radius, true);
		}
		++g_hazard_count;
	}

	// Gadgets (Vision Flares & Smoke Vials)
	if (w->raid_data().ready) {
		const combat::RaidState &raid = w->raid_state();
		for (int i = 0; i < combat::kMaxGadgets; ++i) {
			const combat::GadgetZone &gz = raid.gadgets[i];
			if (!gz.active) {
				continue;
			}
			float *dst = g_gadgets + g_gadget_count * kGadgetStride;
			dst[0] = static_cast<float>(i);
			dst[1] = static_cast<float>(gz.owner_actor);
			dst[2] = static_cast<float>(gz.owner_team);
			dst[3] = static_cast<float>(gz.kind);
			dst[4] = gz.x;
			dst[5] = gz.z;
			dst[6] = gz.radius;
			dst[7] = static_cast<float>(gz.ticks_left);
			dst[8] = static_cast<float>(gz.ticks_total);
			++g_gadget_count;
		}
	}
}

void write_events_from(const combat::World &w, const std::vector<combat::Event> &events) {
	g_event_count = 0;
	const combat::State &st = w.state();
	const bool offline = g_online_world == nullptr && &w == g_world.get();
	for (const combat::Event &e : events) {
		if (g_event_count >= kMaxEvents) {
			break;
		}
		// SPEC-0022 AC-2/12. Raw mark events identify both actors. Online signals require
		// a separate sight check for each viewer and an anonymous flag for the target.
		const bool mark = e.type == combat::EV_MARK || e.type == combat::EV_MARK_END;
		if (mark && !offline) {
			continue;
		}
		const int mapped = map_event_type(e.type);
		if (mapped < 0) {
			continue;
		}
		float ex = e.x;
		float ez = e.z;
		if (!mark && ex == 0.0f && ez == 0.0f) {
			if (e.type == combat::EV_HIT && w.valid_actor(e.other)) {
				ex = st.actors[e.other].pos.x;
				ez = st.actors[e.other].pos.z;
			} else if (w.valid_actor(e.actor)) {
				ex = st.actors[e.actor].pos.x;
				ez = st.actors[e.actor].pos.z;
			}
		}
		float *dst = g_events + g_event_count * kEventStride;
		dst[0] = static_cast<float>(e.tick);
		dst[1] = static_cast<float>(mapped);
		dst[2] = static_cast<float>(e.actor);
		dst[3] = static_cast<float>(e.other);
		dst[4] = static_cast<float>(e.move);
		dst[5] = static_cast<float>(e.value);
		dst[6] = static_cast<float>(e.value2);
		dst[7] = static_cast<float>(e.reaction);
		dst[8] = static_cast<float>(e.detail);
		dst[9] = ex;
		dst[10] = ez;
		dst[11] = (e.type == combat::EV_HIT) ? static_cast<float>(e.value) : 0.0f;
		// #71. Keep the actual collision source, including hazard and projectile slot zero.
		dst[12] = e.type != combat::EV_HIT ? 0.0f : e.hazard >= 0 ? 3.0f : e.projectile >= 0 ? 2.0f : 1.0f;
		++g_event_count;
	}
}

// Freeze this before spectating. A teammate can remove stacks from held on later ticks.
// An empty array means the owner dropped nothing. A missing receipt means no settled local death.
void record_local_loss() {
	if (g_online_world || !g_local_loss.is_null() || g_hero_player_slot < 0 ||
			g_hero_player_slot >= combat::kMaxPlayers || !g_world->raid_data().ready) {
		return;
	}
	const auto &owner = g_world->raid_state().players[g_hero_player_slot];
	if (owner.outcome != combat::RAID_DIED && owner.outcome != combat::RAID_TIMED_OUT) {
		return;
	}
	const auto &defs = g_world->raid_data().items.items;
	json dropped = json::array();
	json shattered = json::array();
	for (int i = 0; i < combat::kHeldSlots; ++i) {
		const auto &ref = owner.held[i];
		if (ref.def >= 0 && ref.def < static_cast<int>(defs.size())) {
			dropped.push_back(make_slot_json(i, ref, defs, true));
		}
	}
	for (const auto &e : g_last_events) {
		if (e.actor == g_hero_actor_id && e.type == combat::EV_ITEM_SHATTER &&
				e.value >= 0 && e.value < static_cast<int>(defs.size())) {
			shattered.push_back(defs[e.value].id);
		}
	}
	g_local_loss = json{{"dropped", std::move(dropped)}, {"shattered", std::move(shattered)}};
}

void drain_events_to_buffer() {
	g_event_count = 0;
	g_last_events.clear();
	if (!g_world) {
		return;
	}
	g_last_events = g_world->drain_events();
	record_local_loss();
	g_openings.observe(*g_world, g_last_events);
	write_events_from(*g_world, g_last_events);
}

int resolve_player_slot(int actor_id) {
	const combat::World *w = active_world();
	if (!w) {
		return -1;
	}
	if (w->valid_actor(actor_id)) {
		const int slot = w->state().actors[actor_id].player_slot;
		if (slot >= 0 && slot < combat::kMaxPlayers) {
			return slot;
		}
	}
	if (actor_id == g_hero_actor_id && g_hero_player_slot >= 0 && g_hero_player_slot < combat::kMaxPlayers) {
		return g_hero_player_slot;
	}
	return -1;
}

int command_cooldown_ticks(int actor_id, int cmd) {
	const combat::World *w = active_world();
	if (!w || !w->valid_actor(actor_id)) {
		return 0;
	}
	const combat::ActorState &a = w->state().actors[actor_id];
	std::vector<std::string> names;
	w->actor_command_moves(actor_id, cmd, names);
	if (names.empty()) {
		return 0;
	}
	const auto &moves = w->data().moves;
	for (const std::string &name : names) {
		for (int m = 0; m < static_cast<int>(moves.size()) && m < combat::kMaxMoves; ++m) {
			if (moves[m].name == name) {
				return std::max(0, a.cooldown[m]);
			}
		}
	}
	return 0;
}

bool read_required_str(const json &obj, const char *key, std::string &out) {
	auto it = obj.find(key);
	if (it == obj.end() || !it->is_string()) {
		g_last_error = std::string("poses bundle missing string key \"") + key + "\"";
		return false;
	}
	out = it->get<std::string>();
	return true;
}

void read_optional_str(const json &obj, const char *key, std::optional<std::string> &out) {
	auto it = obj.find(key);
	if (it != obj.end() && it->is_string()) {
		out = it->get<std::string>();
	} else {
		out.reset();
	}
}

void parse_item_display_names(const std::string &items_text) {
	g_item_display_names.clear();
	const json root = json::parse(items_text, nullptr, false);
	if (root.is_discarded() || !root.is_object()) {
		return;
	}
	auto items_it = root.find("items");
	if (items_it == root.end() || !items_it->is_array()) {
		return;
	}
	for (const json &entry : *items_it) {
		if (!entry.is_object()) {
			continue;
		}
		auto id_it = entry.find("id");
		auto name_it = entry.find("name");
		if (id_it != entry.end() && id_it->is_string() && name_it != entry.end() && name_it->is_string()) {
			g_item_display_names[id_it->get<std::string>()] = name_it->get<std::string>();
		}
	}
}

} // namespace

namespace cc_wasm {

const combat::PoseTexts &pose_texts() { return g_pose_texts; }
const std::string &merchants_text() { return g_merchants_text; }
bool poses_initialized() { return g_poses_ready; }

void set_online_world(const combat::World *world, const combat::World *confirmed_world,
		int hero_actor_id, int hero_player_slot, const std::vector<RosterEntry> &roster) {
	// The scenario ABI must not retain the previous offline raid's raw events during an online session.
	g_last_events.clear();
	g_local_loss = nullptr;
	g_online_world = world;
	g_confirmed_world = confirmed_world;
	g_hero_actor_id = hero_actor_id;
	g_hero_player_slot = hero_player_slot;
	g_roster = roster;
}

void clear_online_world() {
	g_online_world = nullptr;
	g_confirmed_world = nullptr;
}

void snapshot_active_world() {
	snapshot_buffers();
}

void write_events_buffer(const combat::World &w, const std::vector<combat::Event> &events) {
	write_events_from(w, events);
}

void set_last_error(const std::string &err) {
	g_last_error = err;
}

combat::World *offline_world() {
	return g_online_world == nullptr ? g_world.get() : nullptr;
}

void offline_roster_add(const RosterEntry &entry) {
	g_roster.push_back(entry);
}

const std::vector<combat::Event> &last_offline_events() {
	return g_last_events;
}

void offline_refresh() {
	snapshot_buffers();
}

} // namespace cc_wasm

extern "C" {

CC_EXPORT const char *cc_last_error() {
	return g_last_error.c_str();
}

CC_EXPORT int cc_init_poses(const char *bundle_json) {
	g_last_error.clear();
	if (bundle_json == nullptr) {
		g_last_error = "bundle_json is null";
		return 0;
	}
	const json root = json::parse(bundle_json, nullptr, false);
	if (root.is_discarded() || !root.is_object()) {
		g_last_error = "invalid poses bundle JSON";
		return 0;
	}

	combat::PoseTexts texts;

	auto moves_it = root.find("moves");
	if (moves_it == root.end() || !moves_it->is_object()) {
		g_last_error = "poses bundle missing \"moves\" object";
		return 0;
	}
	for (auto it = moves_it->begin(); it != moves_it->end(); ++it) {
		if (it.value().is_string()) {
			texts.moves[it.key()] = it.value().get<std::string>();
		}
	}

	if (!read_required_str(root, "reactions", texts.reactions) ||
		!read_required_str(root, "actors", texts.actors) ||
		!read_required_str(root, "arena", texts.arena) ||
		!read_required_str(root, "rules", texts.rules)) {
		return 0;
	}

	read_optional_str(root, "sides", texts.sides);
	read_optional_str(root, "items", texts.items);
	read_optional_str(root, "raid", texts.raid);
	read_optional_str(root, "net", texts.net);
	read_optional_str(root, "progression", texts.progression);
	read_optional_str(root, "skill_rules", texts.skill_rules);
	read_optional_str(root, "classes", texts.classes);
	read_optional_str(root, "balance", texts.balance);

	auto skills_it = root.find("skills");
	if (skills_it != root.end() && skills_it->is_object()) {
		for (auto it = skills_it->begin(); it != skills_it->end(); ++it) {
			if (it.value().is_string()) {
				texts.skills[it.key()] = it.value().get<std::string>();
			}
		}
	}

	auto world = std::make_unique<combat::World>();
	std::string err;
	if (!combat::load_pose_texts(*world, texts, err)) {
		g_last_error = err;
		return 0;
	}

	if (texts.items.has_value()) {
		parse_item_display_names(*texts.items);
	} else {
		g_item_display_names.clear();
	}

	g_pose_texts = texts;
	g_merchants_text.clear();
	auto merch_it = root.find("merchants");
	if (merch_it != root.end() && merch_it->is_string()) {
		g_merchants_text = merch_it->get<std::string>();
	}
	g_poses_ready = true;
	g_online_world = nullptr;
	g_confirmed_world = nullptr;

	g_base_world = std::move(world);
	g_level_world = std::make_unique<combat::World>(*g_base_world);
	g_world = std::make_unique<combat::World>(*g_base_world);
	g_openings = {};
	g_local_loss = nullptr;
	g_hero_actor_id = -1;
	g_hero_player_slot = -1;
	g_roster.clear();
	g_event_count = 0;
	snapshot_buffers();
	return 1;
}

CC_EXPORT int cc_load_level(const char *arena_json) {
	g_last_error.clear();
	if (!g_base_world) {
		g_last_error = "cc_init_poses must be called before cc_load_level";
		return 0;
	}
	if (arena_json == nullptr) {
		g_last_error = "arena_json is null";
		return 0;
	}

	auto next = std::make_unique<combat::World>(*g_base_world);
	std::string err;
	if (!combat::load_level(*next, arena_json, err)) {
		g_last_error = err;
		return 0;
	}

	g_online_world = nullptr;
	g_confirmed_world = nullptr;
	g_level_world = std::make_unique<combat::World>(*next);
	g_world = std::move(next);
	g_openings = {};
	g_local_loss = nullptr;
	g_hero_actor_id = -1;
	g_hero_player_slot = -1;
	g_roster.clear();
	g_event_count = 0;
	snapshot_buffers();
	return 1;
}

int start_raid_internal(const char *class_kind, uint32_t seed, const char *bots_json, const char *loadout_json) {
	g_last_error.clear();
	if (!g_level_world) {
		g_last_error = "cc_init_poses must be called before cc_start_raid";
		return -1;
	}
	const std::string kind = (class_kind && class_kind[0] != '\0') ? std::string(class_kind) : std::string("player");

	g_online_world = nullptr;
	g_confirmed_world = nullptr;
	g_world = std::make_unique<combat::World>(*g_level_world);
	g_openings = {};
	g_local_loss = nullptr;
	g_world->set_seed(seed);
	g_roster.clear();

	combat::Loadout loadout;
	loadout.belt[0] = 2; // Non-raid fallback tonic count

	if (g_world->raid_data().ready) {
		const combat::ItemsDef &items = g_world->raid_data().items;
		auto set_worn = [&](int slot, const char *id) {
			if (id == nullptr || id[0] == '\0') {
				return;
			}
			const int def = items.find(id);
			if (def >= 0) {
				loadout.worn[slot] = def;
			}
		};

		auto apply_item_json = [&](const json &v, int32_t &out_def, int32_t &out_count, uint32_t &out_uid,
									 combat::ItemMetaOverride &out_meta) {
			if (v.is_string()) {
				const int def = items.find(v.get<std::string>());
				if (def >= 0) {
					out_def = def;
					out_count = 1;
				}
				return;
			}
			if (!v.is_object()) {
				return;
			}
			const std::string id = v.value("id", std::string());
			const int def = id.empty() ? -1 : items.find(id);
			if (def < 0) {
				return;
			}
			out_def = def;
			out_count = std::max(1, v.value("count", 1));
			if (v.contains("uid") && v["uid"].is_number_unsigned()) {
				out_uid = static_cast<uint32_t>(v["uid"].get<uint64_t>());
			}
			if (v.contains("rarity") && v["rarity"].is_number_integer()) {
				out_meta.rarity = static_cast<uint8_t>(std::clamp(v["rarity"].get<int>(), 0, 5));
			}
			if (v.contains("maxLives") && v["maxLives"].is_number_integer()) {
				out_meta.max_lives = static_cast<uint8_t>(std::clamp(v["maxLives"].get<int>(), 0, 4));
			}
			if (v.contains("livesRemaining") && v["livesRemaining"].is_number_integer()) {
				out_meta.lives_remaining = static_cast<uint8_t>(std::clamp(v["livesRemaining"].get<int>(), 0, 4));
			}
			if (v.contains("mythicPassiveId") && v["mythicPassiveId"].is_number_integer()) {
				out_meta.mythic_passive_id = static_cast<uint8_t>(std::clamp(v["mythicPassiveId"].get<int>(), 0, 3));
			}
			if (v.contains("extracted") && v["extracted"].is_boolean()) {
				out_meta.extracted = v["extracted"].get<bool>() ? 1 : 0;
			}
			if (v.contains("perks") && v["perks"].is_array()) {
				for (size_t pi = 0; pi < 3 && pi < v["perks"].size(); ++pi) {
					if (v["perks"][pi].is_number_integer()) {
						out_meta.perks[pi] = static_cast<uint8_t>(std::clamp(v["perks"][pi].get<int>(), 0, 255));
					}
				}
			}
		};

		const json custom = (loadout_json != nullptr && loadout_json[0] != '\0')
				? json::parse(loadout_json, nullptr, false)
				: json();
		const bool has_custom_worn = custom.is_object() && custom.contains("worn") && custom["worn"].is_object();
		const bool has_custom_bag = custom.is_object() && custom.contains("bag") && custom["bag"].is_array();
		if (custom.contains("ward_tier")) {
			const auto &tier = custom["ward_tier"];
			if (!tier.is_number_integer() || !combat::valid_ward_tier(tier.get<int64_t>())) {
				g_last_error = "Invalid Ward Shrine tier";
				return -1;
			}
			loadout.ward_tier = tier.get<int32_t>();
		}

		if (has_custom_worn) {
			for (const auto &[slot_name, item_val] : custom["worn"].items()) {
				const int s = combat::worn_slot_from_name(slot_name);
				if (s >= 0 && s < combat::kWornSlots) {
					apply_item_json(item_val, loadout.worn[s], loadout.worn_count[s], loadout.worn_uid[s],
							loadout.worn_meta[s]);
				}
			}
		} else {
			if (kind == "player") {
				// Epic 1/12: 2H Heavy Longsword Swordmaster — no shield
				set_worn(combat::WORN_WEAPON, "charter_longsword");
				set_worn(combat::WORN_HEAD, "iron_barbute");
				set_worn(combat::WORN_BODY, "wardens_brigandine");
			} else if (kind == "z_archer") {
				set_worn(combat::WORN_WEAPON, "archer_bow");
				set_worn(combat::WORN_HEAD, "archer_hood");
				set_worn(combat::WORN_BODY, "archer_outfit");
			} else if (kind == "wizard") {
				set_worn(combat::WORN_WEAPON, "wizard_staff");
				set_worn(combat::WORN_HEAD, "wizard_headpiece");
				set_worn(combat::WORN_BODY, "wizard_robes");
			}

			// Level-1 Tactical Belt utility gadgets (digits 1..4)
			set_worn(combat::WORN_UTILITY, "healing_potion");
			set_worn(combat::WORN_UTILITY_2, "vision_flare");
			set_worn(combat::WORN_UTILITY_3, "smoke_vial");
			set_worn(combat::WORN_UTILITY_4, "haste_stim");
		}

		if (has_custom_bag) {
			const int max_b = std::min(static_cast<int>(custom["bag"].size()), combat::kMaxBagSlots);
			for (int b = 0; b < max_b; ++b) {
				apply_item_json(custom["bag"][static_cast<size_t>(b)], loadout.bag[b], loadout.bag_count[b],
						loadout.bag_uid[b], loadout.bag_meta[b]);
			}
		} else {
			// Place 2 healing potions in bag slot 1 (leaving slot 0 open as the safe slot)
			const int potion_def = items.find("healing_potion");
			if (potion_def >= 0 && g_world->raid_data().rules.bag_slots > 1) {
				loadout.bag[1] = potion_def;
				loadout.bag_count[1] = 2;
			}
		}
	}

	std::optional<combat::SpawnSpot> spot;
	const combat::ArenaDef &arena = g_world->data().arena;
	if (arena.has_player_start) {
		spot = combat::SpawnSpot{arena.start_x, arena.start_z, arena.start_yaw_deg};
	} else if (g_world->raid_data().level.has_raid &&
			!g_world->raid_data().level.squad_starts.empty() &&
			!g_world->raid_data().level.squad_starts[0].empty()) {
		const combat::RaidSpotDef &rs = g_world->raid_data().level.squad_starts[0][0];
		spot = combat::SpawnSpot{rs.x, rs.z, rs.yaw_deg};
	}

	const int hero_id = g_world->spawn(kind, 1, loadout, spot);
	if (hero_id < 0) {
		g_last_error = g_world->last_error();
		return -1;
	}

	g_hero_actor_id = hero_id;
	g_hero_player_slot = g_world->state().actors[hero_id].player_slot;
	g_roster.push_back(RosterMeta{
		hero_id,
		g_hero_player_slot,
		1,
		false,
		"",
		kind,
		"YOU",
	});

	// Epic 2: Spawn allied bot squadmates & rival bot raiders before tick 1
	if (bots_json != nullptr && bots_json[0] != '\0') {
		const json parsed = json::parse(bots_json, nullptr, false);
		if (!parsed.is_discarded() && parsed.is_array()) {
			for (const json &entry : parsed) {
				if (!entry.is_object()) {
					continue;
				}
				const std::string b_kind = entry.value("kind", std::string("player"));
				const int b_team = std::max(1, entry.value("team", 2));
				const std::string b_lvl_name = entry.value("level", std::string("normal"));
				int b_lvl = combat::bot_level_from_name(b_lvl_name);
				if (b_lvl < 0) {
					b_lvl = combat::BOT_NORMAL;
				}
				const std::string b_name = entry.value("name", std::string("[BOT] Raider"));
				std::optional<combat::SpawnSpot> b_spot;
				if (entry.contains("x") && entry.contains("z") && entry["x"].is_number() && entry["z"].is_number()) {
					b_spot = combat::SpawnSpot{
						entry["x"].get<float>(),
						entry["z"].get<float>(),
						entry.value("yawDeg", 0.0f),
					};
				}

				combat::Loadout bot_loadout;
				bot_loadout.belt[0] = 2;
				const int bot_id = g_world->spawn(b_kind, b_team, bot_loadout, b_spot);
				if (bot_id < 0) {
					continue;
				}
				if (!g_world->set_bot(bot_id, b_lvl)) {
					g_world->despawn(bot_id);
					continue;
				}
				if (g_world->raid_data().ready) {
					g_world->give_bot_kit(bot_id);
				}
				g_roster.push_back(RosterMeta{
					bot_id,
					g_world->state().actors[bot_id].player_slot,
					b_team,
					true,
					combat::bot_level_name(b_lvl),
					b_kind,
					b_name,
				});
			}
		}
	}

	if (!arena.spawns.empty()) {
		if (g_world->spawn_level() < 0) {
			g_last_error = g_world->last_error();
			return -1;
		}
	}

	// Step tick 1 once so raid chests and bot kits settle cleanly
	if (g_world->raid_data().level.has_raid && g_world->tick() == 0) {
		g_world->step();
	}

	drain_events_to_buffer();
	snapshot_buffers();
	return hero_id;
}

CC_EXPORT int cc_start_raid_with_loadout(const char *class_kind, uint32_t seed, const char *bots_json, const char *loadout_json) {
	return start_raid_internal(class_kind, seed, bots_json, loadout_json);
}

CC_EXPORT int cc_start_raid_ex(const char *class_kind, uint32_t seed, const char *bots_json) {
	return start_raid_internal(class_kind, seed, bots_json, nullptr);
}

CC_EXPORT int cc_start_raid(const char *class_kind, uint32_t seed) {
	return start_raid_internal(class_kind, seed, "[]", nullptr);
}

CC_EXPORT void cc_set_input_and_step(int hero_id, float move_x, float move_z, float aim_yaw, uint32_t cmd_mask,
		int has_order, double target_id, int has_point, double aim_x, double aim_z) {
	if (!g_world) {
		return;
	}
	const uint64_t next_tick = g_world->tick() + 1;
	if (hero_id >= 0 && g_world->valid_actor(hero_id)) {
		// Top-down camera: camera_yaw = 0 so move_x/move_z map directly to world East/South (+X/+Z),
		// camera_pitch = 0 (level), aim_yaw = world aim yaw (det_atan2(-dx, -dz), 0 = -Z North).
		g_world->set_move_input(hero_id, next_tick, move_x, move_z, 0.0f, 0.0f, aim_yaw, true);
		const auto order = net::OrderInput::from_frame(has_order != 0, target_id, has_point != 0, aim_x, aim_z);
		if (order.enabled) {
			g_world->set_order_input(hero_id, next_tick, order.target, order.has_point, order.x, order.z);
		}
		for (int b = 0; b < combat::CMD_COUNT; ++b) {
			if ((cmd_mask & (1u << b)) != 0u) {
				g_world->push_command(hero_id, next_tick, b);
			}
		}
	}
	g_world->step();
	drain_events_to_buffer();
	snapshot_buffers();
}

CC_EXPORT int cc_push_raid_action(int actor_id, int op, int place, int index, int slot, int seam, int count) {
	if (!g_world) {
		return 0;
	}
	combat::RaidAction a;
	a.op = op;
	a.place = place;
	a.index = index;
	a.slot = slot;
	a.seam = seam;
	a.count = count;
	return g_world->push_raid_action(g_world->tick() + 1, actor_id, a) ? 1 : 0;
}

CC_EXPORT int cc_teleport_actor(int actor_id, float x, float z) {
	if (!g_world || !g_world->valid_actor(actor_id)) {
		return 0;
	}
	auto st = std::make_unique<combat::State>(g_world->state());
	st->actors[actor_id].pos.x = x;
	st->actors[actor_id].pos.z = z;
	st->actors[actor_id].pos.y = 0.0f;
	st->actors[actor_id].vel = combat::Vec3{};
	st->actors[actor_id].walk_mps = 0.0f;
	g_world->restore(*st);
	snapshot_buffers();
	return 1;
}

CC_EXPORT int cc_line_clear(float x0, float y0, float z0, float x1, float y1, float z1, float r) {
	const combat::World *w = active_world();
	if (!w) {
		return 0;
	}
	combat::Vec3 blocked{};
	return w->line_clear(x0, y0, z0, x1, y1, z1, r, blocked) ? 1 : 0;
}

CC_EXPORT int cc_sight_clear_with_gadgets(float x0, float y0, float z0, float x1, float y1, float z1, float r) {
	const combat::World *w = active_world();
	if (!w) {
		return 0;
	}
	combat::Vec3 blocked{};
	return w->sight_clear_with_gadgets(x0, y0, z0, x1, y1, z1, r, blocked) ? 1 : 0;
}

CC_EXPORT int cc_can_start_down_action(int actor, int target, int op) {
	const combat::World *w = active_world();
	return w && w->down_action_refusal(actor, target, op) < 0 ? 1 : 0;
}

CC_EXPORT int cc_signal_sight(int viewer, int target) {
	const combat::World *w = active_world();
	return w && w->signal_sight(viewer, target) ? 1 : 0;
}

CC_EXPORT int cc_actor_revealed_by_flare(int observer_team, int actor_id) {
	const combat::World *w = active_world();
	if (!w) {
		return 0;
	}
	return w->actor_revealed_by_flare(observer_team, actor_id) ? 1 : 0;
}

CC_EXPORT int cc_tick() {
	const combat::World *w = active_world();
	return w ? static_cast<int>(w->tick()) : 0;
}

CC_EXPORT const char *cc_checksum_hex() {
	const combat::World *w = active_world();
	if (!w) {
		g_checksum_str = "0000000000000000";
		return g_checksum_str.c_str();
	}
	g_checksum_str = combat::checksum_hex(w->checksum());
	return g_checksum_str.c_str();
}

CC_EXPORT float *cc_actors_ptr() { return g_actors; }
CC_EXPORT int cc_actor_count() { return g_actor_count; }

CC_EXPORT float *cc_projs_ptr() { return g_projs; }
CC_EXPORT int cc_proj_count() { return g_proj_count; }

CC_EXPORT float *cc_hazards_ptr() { return g_hazards; }
CC_EXPORT int cc_hazard_count() { return g_hazard_count; }

CC_EXPORT float *cc_novas_ptr() { return g_novas; }
CC_EXPORT int cc_nova_count() { return g_nova_count; }

CC_EXPORT float *cc_gadgets_ptr() { return g_gadgets; }
CC_EXPORT int cc_gadget_count() { return g_gadget_count; }

CC_EXPORT float *cc_events_ptr() { return g_events; }
CC_EXPORT int cc_event_count() { return g_event_count; }

CC_EXPORT float *cc_shapes_ptr() { return g_shapes; }
CC_EXPORT int cc_shape_count() { return g_shape_count; }

CC_EXPORT const char *cc_move_name(int move_id) {
	const combat::World *w = active_world();
	if (!w) {
		return "";
	}
	const auto &moves = w->data().moves;
	if (move_id < 0 || move_id >= static_cast<int>(moves.size())) {
		return "";
	}
	return moves[move_id].name.c_str();
}

CC_EXPORT const char *cc_kind_name(int kind_id) {
	const combat::World *w = active_world();
	if (!w) {
		return "";
	}
	const auto &kinds = w->data().kinds;
	if (kind_id < 0 || kind_id >= static_cast<int>(kinds.size())) {
		return "";
	}
	return kinds[kind_id].name.c_str();
}

CC_EXPORT const char *cc_seams_json() {
	const combat::World *w = active_world();
	if (!w || !w->raid_data().level.has_raid) {
		g_json_buf = "[]";
		return g_json_buf.c_str();
	}

	const combat::RaidLevelDef &level = w->raid_data().level;
	const combat::SeamDef &sdef = w->raid_data().rules.seam;
	const combat::RaidState &raid = w->raid_state();
	const combat::State &st = w->state();

	json arr = json::array();
	for (int n = 0; n < combat::kSeams; ++n) {
		const combat::SeamState &ss = raid.seams[n];
		int channeler = -1;
		float channel_progress = 0.0f;

		for (int i = 0; i < st.actor_count && i < combat::kMaxActors; ++i) {
			const combat::ActorState &a = st.actors[i];
			if (!a.active || a.player_slot < 0 || a.player_slot >= combat::kMaxPlayers) {
				continue;
			}
			const combat::RaidPlayerState &rp = raid.players[a.player_slot];
			if (rp.channel_seam == n) {
				channeler = i;
				channel_progress = sdef.channel_ticks > 0
					? std::clamp(static_cast<float>(rp.channel_ticks) / static_cast<float>(sdef.channel_ticks), 0.0f, 1.0f)
					: 1.0f;
				break;
			}
		}

		// Map combat::SeamPhase (0=DORMANT, 1=OPEN, 2=SHUT, 3=CHARGING) -> types.ts SEAM_STATE (0=DORMANT, 1=CHANNELING, 2=OPEN, 3=SHUT, 4=CHARGING)
		// Check channeler >= 0 BEFORE SEAM_OPEN so the 5s final extraction touch reports CHANNELING (1)!
		const bool two_stage = sdef.charge_ticks > 0;
		int ui_state = 0;
		int open_ticks_left = 0;
		int charge_ticks_left = 0;
		if (channeler >= 0) {
			ui_state = 1;
			if (ss.phase == combat::SEAM_OPEN) {
				open_ticks_left = ss.ticks_left;
			}
		} else if (ss.phase == combat::SEAM_CHARGING) {
			ui_state = 4;
			charge_ticks_left = ss.ticks_left;
		} else if (ss.phase == combat::SEAM_OPEN) {
			ui_state = 2;
			open_ticks_left = ss.ticks_left;
		} else if (ss.phase == combat::SEAM_SHUT) {
			ui_state = 3;
			open_ticks_left = ss.ticks_left;
		} else {
			ui_state = 0;
		}

		arr.push_back(json{
			{"index", n},
			{"x", level.seams[n].x},
			{"z", level.seams[n].z},
			{"state", ui_state},
			{"channelProgress", channel_progress},
			{"openTicksLeft", open_ticks_left},
			{"channeler", channeler},
			{"chargeTicksLeft", charge_ticks_left},
			{"chargeTicksTotal", sdef.charge_ticks},
			{"extractRadiusM", sdef.extract_radius_m},
			{"twoStage", two_stage},
		});
	}

	g_json_buf = arr.dump();
	return g_json_buf.c_str();
}

// SPEC-0034: expose only the local key and the public cache state. Use the
// confirmed timeline online so a predicted start cannot ring a false bell.
CC_EXPORT const char *cc_reliquary_json(int hero_id) {
	const combat::World *w = g_confirmed_world ? g_confirmed_world : active_world();
	if (!w || !w->objectives_state().on) return "null";
	const auto &places = w->objectives_level().places;
	const auto &rules = w->objectives_data();
	for (size_t i = 0; i < places.size(); ++i) {
		const auto &p = places[i];
		if (p.kind != combat::OBJECTIVE_RELIQUARY || p.boss_spawn < 0) continue;
		const auto &st = w->objectives_state().places[i];
		const int slot = resolve_player_slot(hero_id);
		const int toll = st.done ? st.completion_tick : st.last_toll_tick;
		const int marker = toll > 0 ? std::max(0, toll + rules.toll_marker_ticks - static_cast<int>(w->tick())) : 0;
		g_json_buf = json{
			{"chest", p.chest}, {"place", i}, {"x", p.x}, {"z", p.z},
			{"bossDefeated", st.boss_defeated}, {"hasKey", int(slot >= 0 && w->has_bell_sigil(slot))},
			{"done", st.done}, {"channeller", st.channeller}, {"progressTicks", st.progress_ticks},
			{"durationTicks", p.channel_ticks ? p.channel_ticks : rules.reliquary_channel_ticks},
			{"pauseTicks", st.pause_ticks}, {"markerTicks", marker}, {"tollTick", toll},
			{"reach", rules.interact_reach_m}
		}.dump();
		return g_json_buf.c_str();
	}
	return "null";
}

CC_EXPORT const char *cc_chest_json(int hero_id, int chest_idx) {
	const combat::World *w = active_world();
	if (!w || !w->raid_data().ready || chest_idx < 0 || chest_idx >= combat::kMaxChests) {
		g_json_buf = R"({"index":-1,"x":0,"z":0,"opened":false,"scanning":false,"scanningSlot":-1,"scanProgress":0,"slots":[]})";
		return g_json_buf.c_str();
	}

	const combat::RaidState &raid = w->raid_state();
	const combat::ContainerState &c = raid.chests[chest_idx];
	const combat::SearchState &search = w->search_state();
	const combat::SearchDef &sdef = w->search_data();
	const std::vector<combat::ItemDef> &defs = w->raid_data().items.items;
	const int container_slots = std::min(w->raid_data().rules.container_slots, combat::kMaxContainerSlots);
	const int player_slot = resolve_player_slot(hero_id);

	bool opened = false;
	bool scanning = false;
	int scanning_slot = -1;
	float scan_progress = 0.0f;
	if (player_slot >= 0) {
		const combat::SearchOpen &so = search.open[player_slot];
		const bool is_open_now = (so.place == combat::PLACE_CHEST && so.index == chest_idx);
		const uint8_t cursor = search.chest[player_slot][chest_idx];
		opened = is_open_now || cursor > 0;
		scanning = is_open_now && cursor != combat::kSearchDone;
		if (scanning) {
			scanning_slot = so.slot;
			const int total_f = sdef.loaded ? sdef.frames(combat::SEARCH_CHEST, so.slot < 0) : 36;
			scan_progress = total_f > 0 ? std::clamp(static_cast<float>(so.ticks) / static_cast<float>(total_f), 0.0f, 1.0f) : 1.0f;
		}
	}

	float cx = c.x;
	float cz = c.z;
	if (!c.active && chest_idx < static_cast<int>(w->raid_data().level.chests.size())) {
		cx = w->raid_data().level.chests[chest_idx].spot.x;
		cz = w->raid_data().level.chests[chest_idx].spot.z;
	}

	json slots = json::array();
	if (c.active) {
		for (int k = 0; k < container_slots; ++k) {
			if (c.items[k].def < 0) {
				continue;
			}
			const bool revealed = (player_slot >= 0)
				? w->search_revealed(player_slot, combat::PLACE_CHEST, chest_idx, k)
				: false;
			slots.push_back(make_slot_json(k, c.items[k], defs, revealed));
		}
	}

	json obj{
		{"index", chest_idx},
		{"x", cx},
		{"z", cz},
		{"opened", opened},
		{"scanning", scanning},
		{"scanningSlot", scanning_slot},
		{"scanProgress", scan_progress},
		{"slots", std::move(slots)},
	};
	g_json_buf = obj.dump();
	return g_json_buf.c_str();
}

CC_EXPORT const char *cc_inventory_json(int hero_id) {
	const combat::World *w = active_world();
	if (!w) {
		g_json_buf = R"({"worn":{},"wornItems":{},"bag":[],"bagSlots":50,"safeSlot":0,"potions":0,"damagePermille":1000,"armourPermille":1000,"haulValue":0,"carriedGrams":0,"weightLimitGrams":30000,"weightCapGrams":42000,"bulkPoints":0,"runPermille":1000,"walkPermille":1000,"staminaRegenPermille":1000,"encumbrance":"light"})";
		return g_json_buf.c_str();
	}

	const int player_slot = resolve_player_slot(hero_id);
	const bool valid = w->valid_actor(hero_id);
	const int damage_permille = valid ? w->state().actors[hero_id].damage_permille : 1000;
	const int armour_permille = valid ? w->state().actors[hero_id].armour_permille : 1000;

	json worn = json::object();
	json worn_items = json::object();
	json bag = json::array();
	int potions = valid ? w->state().actors[hero_id].belt[0] : 0;
	int haul_value = valid ? w->state().actors[hero_id].haul : 0;
	int bag_slots = 50;
	combat::CarryStats cs{};
	int32_t limit_g = 30000;
	int32_t cap_g = 42000;

	if (player_slot >= 0 && w->raid_data().ready) {
		const combat::RaidPlayerState &rp = w->raid_state().players[player_slot];
		const combat::ItemsDef &items_def = w->raid_data().items;
		const std::vector<combat::ItemDef> &defs = items_def.items;
		bag_slots = std::min(w->raid_data().rules.bag_slots, combat::kMaxBagSlots);
		limit_g = w->raid_data().rules.weight.limit_g;
		cap_g = w->raid_data().rules.weight.cap_g;
		// Match the host at settlement. Only the simulation decides which slots
		// and extraction marks survive. Live inspection must keep raid keys.
		combat::ItemRef home[combat::kHeldSlots];
		const bool settled = rp.outcome != combat::RAID_RUNNING && w->raid_result(player_slot, home);
		const auto *equipment = settled ? home : rp.worn;
		const auto *pack = settled ? home + combat::kWornSlots : rp.bag;
		cs = combat::carry_stats(w->raid_data(), equipment, pack);

		for (int wi = 0; wi < combat::kWornSlots; ++wi) {
			const combat::ItemRef &r = equipment[wi];
			if (r.def >= 0 && r.def < static_cast<int>(defs.size())) {
				const char *sname = combat::worn_slot_name(wi);
				worn[sname] = defs[r.def].id;
				worn_items[sname] = make_slot_json(wi, r, defs, true);
				haul_value += defs[r.def].value * combat::item_count(r);
			}
		}

		for (int b = 0; b < bag_slots; ++b) {
			const combat::ItemRef &r = pack[b];
			if (r.def >= 0 && r.def < static_cast<int>(defs.size())) {
				bag.push_back(make_slot_json(b, r, defs, true));
				haul_value += defs[r.def].value * combat::item_count(r);
			}
		}

		if (w->raid_data().level.has_raid) {
			potions = combat::potions_carried(items_def, rp, bag_slots);
		}
	}

	const char *enc = "light";
	if (limit_g > 0 && cs.carried_g > limit_g) {
		enc = "overweight";
	} else if (cs.bulk_points >= 5) {
		enc = "heavy";
	} else if (cs.bulk_points >= 3) {
		enc = "medium";
	}

	const int32_t scrap_gold = (player_slot >= 0 && w->raid_data().ready) ? w->raid_state().players[player_slot].scrap_gold : 0;
	json obj{
		{"worn", std::move(worn)},
		{"wornItems", std::move(worn_items)},
		{"bag", std::move(bag)},
		{"bagSlots", bag_slots},
		{"safeSlot", combat::kSafeBagSlot},
		{"potions", potions},
		{"scrapGold", scrap_gold},
		{"damagePermille", damage_permille},
		{"armourPermille", armour_permille},
		{"haulValue", haul_value},
		{"carriedGrams", cs.carried_g},
		{"weightLimitGrams", limit_g},
		{"weightCapGrams", cap_g},
		{"bulkPoints", cs.bulk_points},
		{"runPermille", cs.run_permille},
		{"walkPermille", cs.walk_permille},
		{"staminaRegenPermille", cs.stamina_regen_permille},
		{"encumbrance", enc},
	};
	if (!g_online_world && hero_id == g_hero_actor_id && player_slot == g_hero_player_slot && !g_local_loss.is_null()) {
		obj["localLoss"] = g_local_loss;
	}
	g_json_buf = obj.dump();
	return g_json_buf.c_str();
}

CC_EXPORT const char *cc_cooldowns_json(int actor_id) {
	const combat::World *w = active_world();
	const int utility_cd = (w && w->valid_actor(actor_id)) ? w->state().actors[actor_id].utility_cd_ticks : 0;
	json obj{
		{"q", command_cooldown_ticks(actor_id, combat::CMD_SKILL_Q)},
		{"w", command_cooldown_ticks(actor_id, combat::CMD_HEAVY)},
		{"e", command_cooldown_ticks(actor_id, combat::CMD_SKILL_E)},
		{"r", command_cooldown_ticks(actor_id, combat::CMD_SKILL_R)},
		{"tonic", command_cooldown_ticks(actor_id, combat::CMD_TONIC)},
		{"utility", utility_cd},
	};
	g_json_buf = obj.dump();
	return g_json_buf.c_str();
}

CC_EXPORT int cc_raid_outcome(int hero_id) {
	const combat::World *w = g_confirmed_world != nullptr ? g_confirmed_world : active_world();
	if (!w) {
		return 0;
	}
	const int player_slot = resolve_player_slot(hero_id);
	if (w->raid_data().level.has_raid && player_slot >= 0) {
		const int outcome = w->raid_state().players[player_slot].outcome;
		if (outcome == combat::RAID_EXTRACTED) {
			return 1;
		}
		if (outcome == combat::RAID_DIED || outcome == combat::RAID_TIMED_OUT) {
			return 2;
		}
	}
	if (w->valid_actor(hero_id) && w->state().actors[hero_id].ko) {
		return 2;
	}
	return 0;
}

CC_EXPORT const char *cc_players_json() {
	const combat::World *w = active_world();
	if (!w) {
		g_json_buf = "[]";
		return g_json_buf.c_str();
	}
	const combat::State &st = w->state();
	const bool raid_ready = w->raid_data().ready;
	const combat::RaidState &raid = w->raid_state();
	const combat::DownState &down = w->down_state();
	const combat::DownDef &ddef = w->raid_data().rules.down;
	const combat::BotsState &bots = w->bots_state();
	const combat::SearchState &search = w->search_state();

	json arr = json::array();
	for (const RosterMeta &rm : g_roster) {
		const bool valid = w->valid_actor(rm.actor_id);
		const combat::ActorState *a = valid ? &st.actors[rm.actor_id] : nullptr;
		const bool alive = valid && a->active && !a->ko;
		const bool downed = valid && w->is_down(rm.actor_id);
		bool extracted = false;
		float bleed_ratio = 0.0f;
		float revive_progress = 0.0f;
		bool revive_with_stone = false;
		float execute_progress = 0.0f; // SPEC-0001 AC-7: a rival's execute channel on this down player
		std::string weapon_id;
		int weapon_rarity = 0;
		int gear_rarity_max = 0;
		std::string goal = "fight";
		int looting_place = combat::PLACE_NONE;
		int looting_index = -1;

		if (raid_ready && rm.player_slot >= 0 && rm.player_slot < combat::kMaxPlayers) {
			const combat::RaidPlayerState &rp = raid.players[rm.player_slot];
			extracted = (rp.outcome == combat::RAID_EXTRACTED);
			const combat::SearchOpen &so = search.open[rm.player_slot];
			if (alive && !downed && (so.place == combat::PLACE_CHEST || so.place == combat::PLACE_BODY)) {
				looting_place = so.place;
				looting_index = so.index;
			}
			const combat::ItemRef &wref = rp.worn[combat::WORN_WEAPON];
			const auto &defs = w->raid_data().items.items;
			if (wref.def >= 0 && wref.def < static_cast<int>(defs.size())) {
				weapon_id = defs[wref.def].id;
				weapon_rarity = combat::item_effective_rarity(wref, defs[wref.def]);
			}
			for (int ws = combat::WORN_WEAPON; ws <= combat::WORN_FEET; ++ws) {
				const combat::ItemRef &ref = rp.worn[ws];
				if (ref.def >= 0 && ref.def < static_cast<int>(defs.size())) {
					gear_rarity_max = std::max(gear_rarity_max, combat::item_effective_rarity(ref, defs[ref.def]));
				}
			}
			if (rm.is_bot && bots.players[rm.player_slot].bot) {
				goal = bot_goal_name(bots.raid[rm.player_slot].goal);
			}
			if (downed && ddef.hp > 0 && ddef.bleed_ticks > 0) {
				const combat::DownPlayer &dp = down.players[rm.player_slot];
				const float max_pool = static_cast<float>(ddef.hp) * static_cast<float>(ddef.bleed_ticks);
				bleed_ratio = max_pool > 0.0f ? std::clamp(static_cast<float>(dp.pool) / max_pool, 0.0f, 1.0f) : 0.0f;
				if (dp.reviver >= 0 && dp.reviver < combat::kMaxPlayers && ddef.revive_ticks > 0) {
					revive_with_stone = down.stone_ticks[dp.reviver] > 0;
					revive_progress = std::clamp(
						static_cast<float>(down.players[dp.reviver].channel_ticks) / static_cast<float>(w->revive_duration_ticks(dp.reviver)),
						0.0f, 1.0f);
				}
				for (int k = 0; k < combat::kMaxPlayers && ddef.execute_ticks > 0; ++k) {
					if (down.players[k].executing == rm.player_slot) {
						execute_progress = std::clamp(static_cast<float>(down.players[k].channel_ticks) /
										static_cast<float>(ddef.execute_ticks), 0.0f, 1.0f);
					}
				}
			}
		}

		arr.push_back(json{
			{"actorId", rm.actor_id},
			{"playerSlot", rm.player_slot},
			{"name", rm.name},
			{"team", rm.team},
			{"isBot", rm.is_bot},
			{"botLevel", rm.bot_level},
			{"kind", rm.kind},
			{"weaponId", weapon_id},
			{"weaponRarity", weapon_rarity},
			{"gearRarityMax", gear_rarity_max},
			{"hp", a ? a->hp : 0},
			{"maxHp", a ? a->max_hp : 0},
			{"alive", alive},
			{"downed", downed},
			{"bleedRatio", bleed_ratio},
			{"reviveProgress", revive_progress},
			{"reviveWithStone", revive_with_stone},
			{"executeProgress", execute_progress},
			{"extracted", extracted},
			{"botGoal", goal},
			{"lootingPlace", looting_place},
			{"lootingIndex", looting_index},
			{"x", a ? a->pos.x : 0.0f},
			{"z", a ? a->pos.z : 0.0f},
		});
	}
	g_json_buf = arr.dump();
	return g_json_buf.c_str();
}

CC_EXPORT const char *cc_bodies_json(int hero_id) {
	const combat::World *w = active_world();
	if (!w || !w->raid_data().ready) {
		g_json_buf = "[]";
		return g_json_buf.c_str();
	}
	const combat::State &st = w->state();
	const combat::RaidState &raid = w->raid_state();
	const combat::DropsState &drops = w->drops_state();
	const combat::SearchState &search = w->search_state();
	const combat::SearchDef &sdef = w->search_data();
	const std::vector<combat::ItemDef> &defs = w->raid_data().items.items;
	const auto &kinds = w->data().kinds;
	const int hero_slot = resolve_player_slot(hero_id);

	json arr = json::array();
	for (int i = 0; i < st.body_count && i < combat::kMaxBodies; ++i) {
		const combat::BodyState &b = st.bodies[i];
		if (!b.active) {
			continue;
		}
		const bool is_player_body = (b.player_slot >= 0 && b.player_slot < combat::kMaxPlayers);
		std::string owner_name = "Slain Foe";
		if (is_player_body) {
			owner_name = "Fallen Raider";
			for (const RosterMeta &rm : g_roster) {
				if (rm.player_slot == b.player_slot) {
					owner_name = rm.name;
					break;
				}
			}
		} else if (b.kind >= 0 && b.kind < static_cast<int>(kinds.size())) {
			owner_name = kinds[b.kind].name;
			for (char &ch : owner_name) {
				if (ch == '_') ch = ' ';
			}
			if (!owner_name.empty() && owner_name[0] >= 'a' && owner_name[0] <= 'z') {
				owner_name[0] = static_cast<char>(owner_name[0] - 'a' + 'A');
			}
		}

		bool opened = false;
		bool scanning = false;
		int scanning_slot = -1;
		float scan_progress = 0.0f;
		if (hero_slot >= 0) {
			const combat::SearchOpen &so = search.open[hero_slot];
			const bool is_open_now = (so.place == combat::PLACE_BODY && so.index == i);
			const uint8_t cursor = search.body[hero_slot][i];
			opened = is_open_now || cursor > 0;
			scanning = is_open_now && cursor != combat::kSearchDone;
			if (scanning) {
				scanning_slot = so.slot;
				const int skind = is_player_body ? combat::SEARCH_PLAYER_BODY : combat::SEARCH_MONSTER_BODY;
				const int total_f = sdef.loaded ? sdef.frames(skind, so.slot < 0) : 36;
				scan_progress = total_f > 0 ? std::clamp(static_cast<float>(so.ticks) / static_cast<float>(total_f), 0.0f, 1.0f) : 1.0f;
			}
		}

		json slots = json::array();
		if (is_player_body) {
			const combat::RaidPlayerState &rp = raid.players[b.player_slot];
			for (int k = 0; k < combat::kHeldSlots; ++k) {
				if (rp.held[k].def < 0) {
					continue;
				}
				const bool revealed = (hero_slot >= 0)
					? w->search_revealed(hero_slot, combat::PLACE_BODY, i, k)
					: false;
				slots.push_back(make_slot_json(k, rp.held[k], defs, revealed));
			}
		} else {
			const combat::DropBody &db = drops.bodies[i];
			for (int k = 0; k < combat::kDropSlots; ++k) {
				if (db.items[k].def < 0) {
					continue;
				}
				const bool revealed = (hero_slot >= 0)
					? w->search_revealed(hero_slot, combat::PLACE_BODY, i, k)
					: false;
				slots.push_back(make_slot_json(k, db.items[k], defs, revealed));
			}
		}

		// Skip empty monster bodies so the HUD isn't cluttered by monsters that rolled no drops
		if (!is_player_body && slots.empty()) {
			continue;
		}

		arr.push_back(json{
			{"index", i},
			{"ownerSlot", b.player_slot},
			{"ownerName", owner_name},
			{"isMonster", !is_player_body},
			{"team", b.team},
			{"x", b.x},
			{"z", b.z},
			{"opened", opened},
			{"scanning", scanning},
			{"scanningSlot", scanning_slot},
			{"scanProgress", scan_progress},
			{"slots", std::move(slots)},
		});
	}
	g_json_buf = arr.dump();
	return g_json_buf.c_str();
}

CC_EXPORT const char *cc_piles_json() {
	const combat::World *w = active_world();
	if (!w || !w->raid_data().ready) {
		g_json_buf = "[]";
		return g_json_buf.c_str();
	}
	const combat::RaidState &raid = w->raid_state();
	const std::vector<combat::ItemDef> &defs = w->raid_data().items.items;
	const int container_slots = std::min(w->raid_data().rules.container_slots, combat::kMaxContainerSlots);

	json arr = json::array();
	for (int i = 0; i < combat::kMaxPiles; ++i) {
		const combat::ContainerState &p = raid.piles[i];
		if (!p.active) {
			continue;
		}
		json slots = json::array();
		for (int k = 0; k < container_slots; ++k) {
			if (p.items[k].def < 0) {
				continue;
			}
			slots.push_back(make_slot_json(k, p.items[k], defs, true));
		}
		if (slots.empty()) {
			continue;
		}
		arr.push_back(json{
			{"index", i},
			{"x", p.x},
			{"z", p.z},
			{"slots", std::move(slots)},
		});
	}
	g_json_buf = arr.dump();
	return g_json_buf.c_str();
}

CC_EXPORT const char *cc_raid_status_json(int hero_id) {
	const combat::World *w = active_world();
	if (!w) {
		g_json_buf = R"({"tick":0,"raidTickEnd":0,"raidTicksLeft":0,"firstTearTick":0,"raidOver":false,"heroDowned":false,"heroBleedRatio":0,"heroBleedSeconds":0,"heroBeingRevivedProgress":0,"heroRevivingSlot":-1,"heroRevivingProgress":0,"giveUpHoldTicks":90,"charging":false,"chargeLevel":0,"chargeProgress":0,"precisionStacks":0,"camoTicks":0,"innateStacks":0,"markTarget":-1,"markTicks":0,"bleedTicks":0,"spellbladeTicks":0,"phantomStepTicks":0,"stimHasteTicks":0,"statuses":[]})";
		return g_json_buf.c_str();
	}
	const combat::RaidState &raid = w->raid_state();
	const combat::RaidRulesDef &rules = w->raid_data().rules;
	const int64_t tick = static_cast<int64_t>(w->tick());
	const int64_t end_tick = raid.raid_tick_end > 0 ? raid.raid_tick_end : rules.timer_ticks;
	const int64_t ticks_left = std::max<int64_t>(0, end_tick - tick);

	bool hero_downed = false;
	bool has_stone = false, incoming_stone = false, outgoing_stone = false;
	int incoming_ticks = 0, outgoing_ticks = 0;
	float bleed_ratio = 0.0f;
	float bleed_secs = 0.0f;
	float being_revived_progress = 0.0f;
	int reviving_slot = -1;
	float reviving_progress = 0.0f;
	int executing_slot = -1;          // SPEC-0001 AC-7: the hero's execute channel
	float executing_progress = 0.0f;
	bool charging = false;
	int charge_level = 0;
	float charge_progress = 0.0f;
	int precision_stacks = 0;
	int camo_ticks = 0;
	int innate_stacks = 0;
	int mark_target = -1;
	int mark_ticks = 0;
	int bleed_ticks = 0;
	int spellblade_ticks = 0;
	int phantom_step_ticks = 0;
	int stim_haste_ticks = 0;
	json statuses = json::array();

	const int hero_slot = resolve_player_slot(hero_id);
	if (hero_slot >= 0 && hero_slot < combat::kMaxPlayers) {
		const combat::DownState &ds = w->down_state();
		const combat::DownDef &ddef = rules.down;
		const combat::DownPlayer &dp = ds.players[hero_slot];
		hero_downed = (dp.down != 0);
		has_stone = combat::carries_revive_item(raid.players[hero_slot], ddef.stranger_revive_item);
		outgoing_stone = ds.stone_ticks[hero_slot] > 0;
		outgoing_ticks = w->revive_duration_ticks(hero_slot);
		if (hero_downed && ddef.hp > 0 && ddef.bleed_ticks > 0) {
			const float max_pool = static_cast<float>(ddef.hp) * static_cast<float>(ddef.bleed_ticks);
			bleed_ratio = max_pool > 0.0f ? std::clamp(static_cast<float>(dp.pool) / max_pool, 0.0f, 1.0f) : 0.0f;
			bleed_secs = static_cast<float>(dp.pool) / (static_cast<float>(ddef.hp) * static_cast<float>(combat::kTickRate));
			if (dp.reviver >= 0 && dp.reviver < combat::kMaxPlayers && ddef.revive_ticks > 0) {
				incoming_ticks = w->revive_duration_ticks(dp.reviver);
				incoming_stone = ds.stone_ticks[dp.reviver] > 0;
				being_revived_progress = std::clamp(
					static_cast<float>(ds.players[dp.reviver].channel_ticks) / static_cast<float>(incoming_ticks),
					0.0f, 1.0f);
			}
		}
		if (dp.executing >= 0 && dp.executing < combat::kMaxPlayers && ddef.execute_ticks > 0) {
			executing_slot = dp.executing;
			executing_progress = std::clamp(
				static_cast<float>(dp.channel_ticks) / static_cast<float>(ddef.execute_ticks), 0.0f, 1.0f);
		}
		if (dp.reviving >= 0 && dp.reviving < combat::kMaxPlayers && ddef.revive_ticks > 0) {
			reviving_slot = dp.reviving;
			reviving_progress = std::clamp(
				static_cast<float>(dp.channel_ticks) / static_cast<float>(outgoing_ticks),
				0.0f, 1.0f);
		}
	}

	if (w->valid_actor(hero_id)) {
		const combat::ActorState &a = w->state().actors[hero_id];
		if (a.charging != 0 && a.move >= 0 && a.move < static_cast<int>(w->data().moves.size())) {
			const combat::MoveDef &md = w->data().moves[a.move];
			charging = true;
			charge_level = a.charge_level;
			const int max_f = std::max(1, md.charge.max_hold_frames);
			charge_progress = std::clamp(static_cast<float>(a.charge_frames) / static_cast<float>(max_f), 0.0f, 1.0f);
		}
		const combat::ArcherActorState &as = w->archer_state().actors[hero_id];
		if (as.generation == a.generation) {
			precision_stacks = as.precision_stacks;
			camo_ticks = as.camo_ticks;
		}
		innate_stacks = a.innate_stacks;
		mark_target = a.mark_target;
		mark_ticks = mark_target >= 0 ? a.innate_window_ticks : 0;
		bleed_ticks = a.bleed_ticks;
		spellblade_ticks = a.spellblade_ticks;
		phantom_step_ticks = a.phantom_step_ticks;
		stim_haste_ticks = a.stim_haste_ticks;
		const combat::StatusState &ss = w->status_state();
		if (ss.ever != 0) {
			const combat::StatusActor &sa = ss.actors[hero_id];
			const char *names[combat::kStatusTypes] = {"slow", "fortify"};
			for (int s = 0; s < combat::kStatusTypes; ++s) {
				if (sa.live[s].expires > w->tick()) {
					statuses.push_back(json{
						{"type", names[s]},
						{"permille", sa.live[s].permille},
						{"ticksLeft", static_cast<int>(sa.live[s].expires - w->tick())},
					});
				}
			}
		}
	}

	// SPEC-0022 AC-12/14. Online, never reconstruct another viewer's marks from prediction.
	combat::MarkView marks;
	if (g_online_world) {
		if (hero_id == g_hero_actor_id) {
			marks = cc_wasm::online_marks();
		}
		// The unfiltered personal timer is an offline diagnostic. Online signals
		// carry only the host-approved slots and the anonymous status of this viewer.
		mark_target = -1;
		mark_ticks = 0;
	} else {
		marks = combat::mark_view_for(*w, hero_id, false, [](int, int) { return true; }, &g_openings);
	}
	json visible = json::array();
	json openings = json::array();
	for (int slot = 0; slot < combat::kMaxPlayers; ++slot) {
		if (marks.expires[slot] > w->tick()) {
			visible.push_back({{"slot", slot}, {"expires", marks.expires[slot]}});
		}
		const auto &window = marks.openings[slot];
		if (window.start <= w->tick() && w->tick() < window.expires) {
			openings.push_back({{"slot", slot}, {"start", window.start}, {"expires", window.expires}});
		}
	}
	json obj{
		{"tick", tick},
		{"raidTickEnd", end_tick},
		{"marks", {{"marked", marks.marked}, {"targets", std::move(visible)}}},
		{"openings", std::move(openings)},
		{"raidTicksLeft", ticks_left},
		{"firstTearTick", rules.seam.first_tear_tick},
		{"raidOver", raid.raid_over != 0},
		{"heroDowned", hero_downed},
		{"heroHasHealingStone", has_stone},
		{"heroRevivingWithStone", outgoing_stone},
		{"heroBeingRevivedWithStone", incoming_stone},
		{"heroReviveTicksTotal", outgoing_ticks},
		{"heroBeingRevivedTicksTotal", incoming_ticks},
		{"heroBleedRatio", bleed_ratio},
		{"heroBleedSeconds", bleed_secs},
		{"heroBeingRevivedProgress", being_revived_progress},
		{"heroRevivingSlot", reviving_slot},
		{"heroRevivingProgress", reviving_progress},
		{"heroExecutingSlot", executing_slot},
		{"heroExecutingProgress", executing_progress},
		{"giveUpHoldTicks", w->raid_data().rules.down.give_up_hold_ticks}, // SPEC-0017 §8: down.give_up_hold_ticks
		{"charging", charging},
		{"chargeLevel", charge_level},
		{"chargeProgress", charge_progress},
		{"precisionStacks", precision_stacks},
		{"camoTicks", camo_ticks},
		{"innateStacks", innate_stacks},
		{"markTarget", mark_target},
		{"markTicks", mark_ticks},
		{"bleedTicks", bleed_ticks},
		{"spellbladeTicks", spellblade_ticks},
		{"phantomStepTicks", phantom_step_ticks},
		{"stimHasteTicks", stim_haste_ticks},
		{"statuses", std::move(statuses)},
	};
	g_json_buf = obj.dump();
	return g_json_buf.c_str();
}

CC_EXPORT const char *cc_run_replay(const char *script_json) {
	if (!g_base_world) {
		g_json_buf = json{{"tick", 0}, {"checksum", ""}, {"ok", false}, {"error", "poses not initialized"}}.dump();
		return g_json_buf.c_str();
	}
	if (script_json == nullptr) {
		g_json_buf = json{{"tick", 0}, {"checksum", ""}, {"ok", false}, {"error", "script_json is null"}}.dump();
		return g_json_buf.c_str();
	}

	combat::Script script;
	std::string err;
	if (!combat::parse_script(script_json, script, err)) {
		g_json_buf = json{{"tick", 0}, {"checksum", ""}, {"ok", false}, {"error", err}}.dump();
		return g_json_buf.c_str();
	}

	if (!script.level.empty() && !g_level_world) {
		g_json_buf = json{{"ok", false}, {"error", "load the replay arena first"}}.dump();
		return g_json_buf.c_str();
	}
	auto w = std::make_unique<combat::World>(script.level.empty() ? *g_base_world : *g_level_world);
	if (!combat::spawn_script(*w, script, err)) {
		g_json_buf = json{{"tick", 0}, {"checksum", ""}, {"ok", false}, {"error", err}}.dump();
		return g_json_buf.c_str();
	}

	while (w->tick() < script.ticks) {
		combat::apply_script_tick(*w, script, w->tick() + 1);
		if (!w->step()) {
			g_json_buf = json{
				{"tick", static_cast<uint64_t>(w->tick())},
				{"checksum", combat::checksum_hex(w->checksum())},
				{"ok", false},
				{"error", w->last_error()},
			}.dump();
			return g_json_buf.c_str();
		}
		w->drain_events();
	}

	const std::string hex = combat::checksum_hex(w->checksum());
	const bool ok = combat::verify_script_checksums(*w, script, err);
	json actors = json::array();
	for (int i = 0; i < w->state().actor_count && static_cast<size_t>(i) < script.spawn.size(); ++i) {
		const auto &actor = w->state().actors[i];
		actors.push_back({{"hp", actor.hp}, {"maxHp", actor.max_hp}, {"damageDealt", actor.stats.damage_dealt}});
	}
	// A departed actor no longer has its player slot. The progression ledger retains it.
	json rewards = json::array();
	for (int slot = 0; slot < combat::kMaxPlayers; ++slot) {
		const auto xp = w->xp_result(slot);
		if (xp.earned || xp.kept) {
			rewards.push_back({{"slot", slot}, {"earnedXp", xp.earned}, {"keptXp", xp.kept}});
		}
	}
	g_json_buf = json{
		{"rewards", std::move(rewards)},
		{"actors", std::move(actors)},
		{"tick", static_cast<uint64_t>(w->tick())},
		{"checksum", hex},
		{"ok", ok},
		{"error", err},
	}.dump();
	return g_json_buf.c_str();
}

} // extern "C"
