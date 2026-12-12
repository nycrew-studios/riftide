// The raid's items (#601, raid.h): chests filled on the first tick, a loadout's items given at spawn, take and drop
// with the found-in-raid mark (#602), and equip, unequip, the stats worn items give and potions as the belt (#603).
// Take, drop, equip and unequip change RaidState; the stats and the belt they give are ActorState's.
//
// The rule (#602): on tick 1 each chest is filled from its loot table with the raid rng; a player spawns with its
// loadout's items, unmarked and owned by its player slot; a live player within loot_reach_m of a chest or a pile
// (centre to centre on the ground plane) takes one item into its first free bag slot, marked found in raid when the
// raid made it (owner -1) and keeping its own mark when a player brought it in (#1795: a handover never launders a
// bought item into a found one); a player drops an item from its bag or a worn slot onto the first pile within
// pile_merge_m of its feet with a free slot, else onto a new pile where it stands. Actions run in push order; chests
// and piles by index.
//
// The rule (#900): a dead player's body is a place too (body:n): a live player within loot_reach_m of it takes one
// item of its held record into its first free bag slot, the item keeping its mark and owner. A monster's body is one
// too once it has rolled its drops (#928, monster_drops.cpp): its drop slots, found in raid, owner -1.
//
// The rule (#603): what a raid player wears is what it fights with, and the potions in its bag are its belt. Equip
// moves a bag item into the worn slot its def names, the worn item it replaces into the freed bag slot (a swap);
// unequip moves a worn item into the first free bag slot; neither has reach or a time cost. A key (#1217) has no worn
// slot (slot none), so equip refuses it as it refuses a valuable, and a stack (#1353) is split before it is worn. After every item change of a player in a raid
// level (its spawn, a take, a drop, an equip, an unequip, a potion drunk) the sim derives damage_permille (the first
// set's weapon's, bare without one), armour_permille (#1335: the worn armour pieces' ratings
// added up, through gear_tiers.h's armour_permille_of; 1000 bare) and the tonic belt slot (the potions in its bag and its utility slots, a stack its count,
// #1353). A heal from a move on that belt slot (EV_HEAL) drinks one potion off the highest bag slot holding one. In a
// level without a raid, #591's loadout numbers stand. Stacks, split and merge: stacks.cpp (#1353).
#include "combat/perks.h"
#include "combat/stacks.h"
#include "combat/world.h"

#include "internal.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <iterator>
#include <string>
#include <string_view>
#include <vector>

namespace combat {

namespace {

const char *const kItemKindNames[ITEM_KIND_COUNT] = {"weapon", "armour", "potion", "valuable", "key", "gadget"};

// Preserve the order for consumption, including when the player moves a stone during a revive.
template <class Player>
auto find_revive_item(Player &player, int def, const ItemRef *skip = nullptr) -> decltype(&player.bag[0]) {
	if (def < 0) {
		return nullptr;
	}
	for (auto &item : player.bag) {
		if (&item != skip && item.def == def) {
			return &item;
		}
	}
	for (int i = WORN_UTILITY; i < kWornSlots; ++i) {
		auto &item = player.worn[i];
		if (&item != skip && item.def == def) {
			return &item;
		}
	}
	return nullptr;
}

} // namespace

bool carries_revive_item(const RaidPlayerState &player, int def) {
	return find_revive_item(player, def) != nullptr;
}

bool consume_revive_item(RaidPlayerState &player, int def) {
	if (ItemRef *item = find_revive_item(player, def)) {
		take_one(*item);
		return true;
	}
	return false;
}

int item_kind_from_name(std::string_view name) {
	for (int k = 0; k < ITEM_KIND_COUNT; ++k) {
		if (name == kItemKindNames[k]) {
			return k;
		}
	}
	return -1;
}

// #1217: a key is in no table, whatever its exclude says.
bool LootTableDef::eligible(const std::vector<ItemDef> &items, int def) const {
	return def >= 0 && def < static_cast<int>(items.size()) && items[def].kind != ITEM_KEY &&
			std::find(exclude.begin(), exclude.end(), def) == exclude.end();
}

bool parse_loot_draws(std::string_view text, const ItemsDef &items, LootTableDef &t, std::string &err) {
	const nlohmann::json draws = nlohmann::json::parse(text, nullptr, false);
	if (!draws.is_array() || draws.empty() || draws.size() > static_cast<size_t>(kMaxContainerSlots)) {
		err = "expected 1 to " + std::to_string(kMaxContainerSlots) + " lists of item ids";
		return false;
	}
	t.draws.clear();
	for (const nlohmann::json &draw : draws) {
		const std::string at = "draw " + std::to_string(t.draws.size()) + ": ";
		if (!draw.is_array() || draw.empty() || draw.size() > static_cast<size_t>(kMaxDrawItems)) {
			err = at + "expected 1 to " + std::to_string(kMaxDrawItems) + " item ids";
			return false;
		}
		std::vector<int> pool;
		for (const nlohmann::json &id : draw) {
			const int d = id.is_string() ? items.find(id.get<std::string>()) : -1;
			if (d < 0 || items.items[d].kind == ITEM_KEY) {
				err = at + "unknown item or a key: " + id.dump();
				return false;
			}
			pool.push_back(d);
		}
		t.draws.push_back(std::move(pool));
	}
	t.rolls = static_cast<int>(t.draws.size());
	return true;
}

int LootTableDef::eligible_count(const std::vector<ItemDef> &items) const {
	int count = 0;
	for (int d = 0; d < static_cast<int>(items.size()); ++d) {
		count += eligible(items, d) ? 1 : 0;
	}
	return count;
}

using namespace detail;

namespace {

// The belt slot the bag's potions fill (state.h: slot 0 is the tonics; drink_tonic's belt_slot).
constexpr int kPotionBelt = 0;

uint32_t raid_rng_next(uint32_t &x) {
	x ^= x << 13;
	x ^= x >> 17;
	x ^= x << 5;
	return x;
}

// A raid number from the tunables (the value in effect: poses/, the preset, the overrides) for one RaidRulesDef
// lacks a field for (raid.json's pile_merge_m); 0 when it is missing.
Real raid_number(const RaidData &d, const char *key) {
	for (const RaidTunable &t : d.tunables) {
		if (t.key == key) {
			return static_cast<Real>(t.value);
		}
	}
	return 0;
}

int first_free(const ItemRef *slots, int n) {
	for (int i = 0; i < n; ++i) {
		if (slots[i].def < 0) {
			return i;
		}
	}
	return -1;
}

// #1999: the bag's first free slot past the safe slot (a take or an unequip never fills it); -1 when none.
int first_free_bag(const ItemRef *bag, int n) {
	const int at = n > kSafeBagSlot + 1 ? first_free(bag + kSafeBagSlot + 1, n - kSafeBagSlot - 1) : -1;
	return at < 0 ? -1 : at + kSafeBagSlot + 1;
}

bool is_key(const std::vector<ItemDef> &defs, const ItemRef &r) {
	return r.def >= 0 && r.def < static_cast<int>(defs.size()) && defs[r.def].kind == ITEM_KEY;
}

// #1217: a key in any of the player's worn or bag slots.
bool holds_key(const std::vector<ItemDef> &defs, const RaidPlayerState &p) {
	return std::any_of(std::begin(p.worn), std::end(p.worn), [&](const ItemRef &r) { return is_key(defs, r); }) ||
			std::any_of(std::begin(p.bag), std::end(p.bag), [&](const ItemRef &r) { return is_key(defs, r); });
}

bool within(Real ax, Real az, Real bx, Real bz, Real r) {
	const Real dx = ax - bx;
	const Real dz = az - bz;
	return dx * dx + dz * dz <= r * r;
}

// A chest's items from its table: one item a draw from that draw's list (#1854), every item in file order, or `rolls`
// draws, each item weighted by its rarity's weight, the excluded ones and every key left out (parse_table checks the
// total is above 0).
void fill_from_table(ContainerState &c, const LootTableDef &table, const ItemsDef &items, int slots, uint32_t &rng) {
	const int n = static_cast<int>(items.items.size());
	if (!table.draws.empty()) {
		for (int k = 0; k < static_cast<int>(table.draws.size()) && k < slots; ++k) {
			const std::vector<int> &pool = table.draws[k];
			const int pick = static_cast<int>(raid_rng_next(rng) % static_cast<uint64_t>(pool.size()));
			const int16_t d = static_cast<int16_t>(pool[pick]);
			c.items[k] = ItemRef{d, 0, -1, 0};
			init_item_metadata(items.items[static_cast<size_t>(d)], c.items[k], &rng);
		}
		return;
	}
	if (table.every_item) {
		int slot = 0;
		for (int d = 0; d < n && slot < slots; ++d) {
			if (table.eligible(items.items, d)) {
				c.items[slot] = ItemRef{static_cast<int16_t>(d), 0, -1, 0};
				init_item_metadata(items.items[static_cast<size_t>(d)], c.items[slot], nullptr);
				++slot;
			}
		}
		return;
	}
	const auto weight = [&](int d) -> int64_t {
		return table.eligible(items.items, d) ? table.weight[items.items[d].rarity] : 0;
	};
	int64_t total = 0;
	for (int d = 0; d < n; ++d) {
		total += weight(d);
	}
	for (int roll = 0; roll < table.rolls && roll < slots && total > 0; ++roll) {
		int64_t pick = static_cast<int64_t>(raid_rng_next(rng) % static_cast<uint64_t>(total));
		for (int d = 0; d < n; ++d) {
			pick -= weight(d);
			if (pick < 0) {
				c.items[roll] = ItemRef{static_cast<int16_t>(d), 0, -1, 0};
				init_item_metadata(items.items[static_cast<size_t>(d)], c.items[roll], &rng);
				break;
			}
		}
	}
}

} // namespace

// ---------------------------------------------------------------------------
// The loadout's items (World::spawn)

bool World::check_loadout_items(const Loadout &loadout, const std::string &actor_class) {
	if (loadout.ward_tier != 0 && !valid_ward_tier(loadout.ward_tier)) {
		last_error_ = "spawn: invalid Ward Shrine tier";
		return false;
	}
	// #603: in a raid level a potion is the belt's tonic, so every potion heals what a heal move on its belt slot heals.
	if (raid_data_.ready && raid_data_.level.has_raid) {
		for (const MoveDef &m : data_.moves) {
			if (m.belt_slot != kPotionBelt || !m.heal.enabled) {
				continue;
			}
			for (const ItemDef &it : raid_data_.items.items) {
				if (it.kind == ITEM_POTION && it.heal != m.heal.amount) {
					last_error_ = "spawn: items.json's " + it.id + " heals " + std::to_string(it.heal) + " but " + m.name +
							", which drinks it, heals " + std::to_string(m.heal.amount) + " (#603: they must be equal)";
					return false;
				}
				if (it.kind == ITEM_POTION && it.heal_ticks != m.heal.ticks) { // SPEC-0002: and over the same ticks
					last_error_ = "spawn: items.json's " + it.id + " heals over " + std::to_string(it.heal_ticks) + " ticks but " +
							m.name + ", which drinks it, over " + std::to_string(m.heal.ticks) + " (SPEC-0002: they must be equal)";
					return false;
				}
			}
		}
	}
	bool any = false;
	for (int32_t d : loadout.worn) {
		any = any || d >= 0;
	}
	for (int32_t d : loadout.bag) {
		any = any || d >= 0;
	}
	if (!any) {
		return true;
	}
	if (!raid_data_.ready) {
		last_error_ = "spawn: a loadout's items need poses/items.json and poses/raid.json";
		return false;
	}
	const int n = static_cast<int>(raid_data_.items.items.size());
	for (int w = 0; w < kWornSlots; ++w) {
		const int32_t d = loadout.worn[w];
		if (d >= 0 && d < n && !raid_data_.items.items[d].available_to(actor_class)) {
			last_error_ = "spawn: class cannot equip " + raid_data_.items.items[d].id;
			return false;
		}
		if (d < -1 || d >= n || (d >= 0 && !worn_fits(raid_data_.items.items[d].slot, w))) {
			last_error_ = "spawn: a loadout's worn item " + std::to_string(d) + " does not go in worn slot " +
					std::to_string(w);
			return false;
		}
		if (d >= 0 && ((w >= WORN_UTILITY && !stack_fits(raid_data_.items, d, loadout.worn_count[w])) ||
						  (w < WORN_UTILITY && loadout.worn_count[w] > 1))) {
			last_error_ = "spawn: a loadout's worn item count in slot " + std::to_string(w) + " is more than its stack (#1353)";
			return false;
		}
	}
	for (int b = 0; b < kMaxBagSlots; ++b) {
		const int32_t d = loadout.bag[b];
		if (d >= 0 && d < n && objectives_.on && raid_data_.items.items[d].kind == ITEM_KEY) {
			last_error_ = "spawn: raid-only sigils must be found in the raid";
			return false;
		}
		if (d >= 0 && d < n && b == kSafeBagSlot && !safe_kind(raid_data_.items.items[d].kind)) {
			last_error_ = "spawn: safe pocket prohibits weapons and armor";
			return false;
		}
		if (d < -1 || d >= n || (d >= 0 && (b >= raid_data_.rules.bag_slots || !stack_fits(raid_data_.items, d, loadout.bag_count[b])))) {
			last_error_ = "spawn: a loadout's bag item " + std::to_string(d) + " in slot " + std::to_string(b) +
					" is unknown, past raid.json's bag_slots, or more than its stack (#1353)";
			return false;
		}
	}
	return true;
}

// Brought in: never marked found in raid (decisions.md, 2026-11-10), owned by the player slot that carried it.
void World::give_loadout_items(int player_slot, const Loadout &loadout) {
	RaidPlayerState &p = raid_.players[player_slot];
	p.ward_tier = loadout.ward_tier;
	raid_.hp_bonus[player_slot] = 0; // #1337
	const int8_t owner = static_cast<int8_t>(player_slot);
	const auto apply_meta = [&](ItemRef &ref, const ItemMetaOverride &meta) {
		if (ref.def < 0 || static_cast<size_t>(ref.def) >= raid_data_.items.items.size()) {
			return;
		}
		const ItemDef &def = raid_data_.items.items[static_cast<size_t>(ref.def)];
		if (meta.rarity > 0) {
			ref.rarity = meta.rarity;
		}
		if (meta.max_lives > 0) {
			ref.max_lives = meta.max_lives;
			ref.lives_remaining = meta.lives_remaining > 0 ? std::min(meta.lives_remaining, meta.max_lives) : meta.max_lives;
		} else if (meta.lives_remaining > 0 && def.default_lives > 0) {
			ref.max_lives = static_cast<uint8_t>(def.default_lives);
			ref.lives_remaining = std::min(meta.lives_remaining, ref.max_lives);
		}
		if (meta.mythic_passive_id > 0) {
			ref.mythic_passive_id = meta.mythic_passive_id;
		}
		for (int k = 0; k < 3; ++k) {
			ref.perks[k] = meta.perks[k];
		}
		init_item_metadata(def, ref, nullptr);
		ref.meta_flags = static_cast<uint8_t>(ITEM_META_BROUGHT_IN | (meta.extracted ? ITEM_META_EXTRACTED : 0));
	};
	for (int w = 0; w < kWornSlots; ++w) {
		p.worn[w] = loadout.worn[w] >= 0 ? stacked(ItemRef{static_cast<int16_t>(loadout.worn[w]), 0, owner, loadout.worn_uid[w]}, loadout.worn_count[w]) : ItemRef{};
		apply_meta(p.worn[w], loadout.worn_meta[w]);
	}
	for (int b = 0; b < kMaxBagSlots; ++b) {
		p.bag[b] = loadout.bag[b] >= 0 ? stacked(ItemRef{static_cast<int16_t>(loadout.bag[b]), 0, owner, loadout.bag_uid[b]}, loadout.bag_count[b]) : ItemRef{};
		apply_meta(p.bag[b], loadout.bag_meta[b]);
	}
	for (int i = 0; i < state_.actor_count; ++i) {
		if (state_.actors[i].active && state_.actors[i].player_slot == player_slot) {
			raid_stats(i);
		}
	}
}

void World::raid_stats(int actor) {
	ActorState &s = state_.actors[actor];
	if (!in_raid(s)) {
		return;
	}
	refresh_phase1_stats(actor);
	const RaidPlayerState &p = raid_.players[s.player_slot];
	const std::vector<ItemDef> &defs = raid_data_.items.items;
	const auto item = [&](const ItemRef &r) -> const ItemDef * {
		return r.def >= 0 && r.def < static_cast<int>(defs.size()) ? &defs[r.def] : nullptr;
	};
	const Loadout bare;
	const ItemRef &wref = p.worn[WORN_WEAPON];
	const ItemDef *weapon = item(wref);
	if (weapon != nullptr && !item_is_shattered(wref)) {
		const int32_t r = item_effective_rarity(wref, *weapon);
		s.damage_permille = (wref.rarity > 0)
				? phase1::rarity_base_permille(r)
				: (weapon->damage_permille != 1000 ? weapon->damage_permille : phase1::rarity_base_permille(r));
	} else {
		s.damage_permille = bare.damage_permille;
	}
	s.armour_permille = armour_permille_of(worn_armor_rating(raid_data_.items, p.worn));
	s.belt[kPotionBelt] = potions_carried(raid_data_.items, p, raid_data_.rules.bag_slots);
	accessory_pools(actor);
}

// ---------------------------------------------------------------------------
// Chests

// Each chest at its spot, filled from its table with the raid rng, seeded from the world seed and the chest's index
// (past every actor's stream), so a replay rolls the same. The raid made these items: no mark, owner -1.
void World::fill_chests() {
	const int slots = raid_data_.rules.container_slots;
	const int count = std::min(static_cast<int>(raid_data_.level.chests.size()), kMaxChests);
	for (int i = 0; i < count; ++i) {
		const RaidChestDef &def = raid_data_.level.chests[i];
		ContainerState &c = raid_.chests[i];
		c = ContainerState{};
		c.active = 1;
		c.x = def.spot.x;
		c.z = def.spot.z;
		raid_.rng = rng_seed(seed_, kMaxActors + i);
		// Reserve key slots before rolling. Placing a sigil must never overwrite a rolled item.
		int loot_slots = slots;
		for (const auto &origin : objectives_level_.sigils) {
			if (origin.chest == i && loot_slots > 0) {
				--loot_slots;
			}
		}
		if (def.table_id >= 0 && def.table_id < static_cast<int>(raid_data_.items.tables.size())) {
			fill_from_table(c, raid_data_.items.tables[def.table_id], raid_data_.items, loot_slots, raid_.rng);
		}
		for (ItemRef &r : c.items) {
			r.uid = r.def >= 0 ? mint_uid() : 0; // #1994: in chest order, then slot order
		}
	}
}

uint32_t World::mint_uid() {
	raid_.next_uid = raid_.next_uid + 1 < kRaidUid ? raid_.next_uid + 1 : 1; // 2^31 items a raid before it wraps
	return kRaidUid | raid_.next_uid;
}

// ---------------------------------------------------------------------------
// Take and drop

// Why the actor cannot move items now, or -1: out of the raid (no live player, extracted, the raid over), KO'd, or
// down (#836).
int World::raid_refusal(int actor) const {
	if (!valid_actor(actor) || state_.actors[actor].player_slot < 0 || raid_.raid_over != 0 ||
			raid_.players[state_.actors[actor].player_slot].outcome != RAID_RUNNING) {
		return REFUSE_OVER;
	}
	return state_.actors[actor].ko != 0 ? REFUSE_DEAD : is_down(actor) ? REFUSE_DOWNED
																	   : -1; // #836
}

// SPEC-0003 §4 rule 6: why the actor cannot move items now, or -1. raid_refusal's reasons, then busy while the actor
// channels a revive: the channel's healing stone (fixed on its start tick) stays in the inventory until the channel
// completes and uses it, or ends. Release (revive_stop) and every other channel end are not item moves, so they still run.
int World::raid_transfer_refusal(int actor) const {
	if (const int why = raid_refusal(actor); why >= 0) {
		return why;
	}
	return down_.players[state_.actors[actor].player_slot].reviving >= 0 ? REFUSE_BUSY : -1;
}

void World::raid_sort(int actor, uint64_t t) {
	if (const int why = raid_transfer_refusal(actor); why >= 0) {
		emit(make_event(t, EV_ITEM_REFUSED, actor, -1, -1, RAID_SORT, -1, -1, why));
		return;
	}
	auto &bag = raid_.players[state_.actors[actor].player_slot].bag;
	const auto &defs = raid_data_.items.items;
	// #1999: the safe slot stays where it is; the rest packs from slot 1
	std::stable_sort(bag + kSafeBagSlot + 1, bag + raid_data_.rules.bag_slots, [&](const ItemRef &a, const ItemRef &b) {
		if (a.def < 0 || b.def < 0) {
			return a.def >= 0 && b.def < 0;
		}
		const auto &left = defs[a.def];
		const auto &right = defs[b.def];
		if (left.kind != right.kind) {
			return left.kind < right.kind;
		}
		return left.tier != right.tier ? left.tier > right.tier : left.id < right.id;
	});
}

// A chest's, a pile's or a body's slots and where it lies (#900, #928): a dead player's body holds its held record
// (worn, then bag), a monster's its drop slots once rolled. False for no such place or an inactive one.
bool World::loot_place(int place, int index, LootPlace &out) {
	out = LootPlace{};
	ContainerState *c = nullptr;
	if (place == PLACE_CHEST && index >= 0 && index < kMaxChests) {
		c = &raid_.chests[index];
	} else if (place == PLACE_PILE && index >= 0 && index < kMaxPiles) {
		c = &raid_.piles[index];
	} else if (place == PLACE_BODY && index >= 0 && index < state_.body_count && index < kMaxBodies) {
		const BodyState &b = state_.bodies[index];
		if (b.active != 0 && b.player_slot >= 0 && b.player_slot < kMaxPlayers &&
				raid_.players[b.player_slot].outcome != RAID_RUNNING) {
			out = LootPlace{raid_.players[b.player_slot].held, kWornSlots + std::clamp(raid_data_.rules.bag_slots, 0, kMaxBagSlots),
					b.x, b.z, SEARCH_PLAYER_BODY};
		} else if (monster_loot(index) != nullptr) { // #928: a monster's body, its drop slots
			out = LootPlace{drops_.bodies[index].items, kDropSlots, b.x, b.z, SEARCH_MONSTER_BODY};
		}
	}
	if (c != nullptr && c->active != 0) {
		out = LootPlace{c->items, raid_data_.rules.container_slots, c->x, c->z, SEARCH_CHEST};
	}
	return out.items != nullptr;
}

// From chest:n, pile:n or body:n (#900); a.slot is the container's or the body's held slot (-1: its first item). Into
// the first free bag slot. A body is a dead player's, its held record worn then bag, or a monster's, its drop slots
// (#928), within loot_reach_m of where it lies. Anyone takes from it, squadmates too; its items keep their own
// mark and owner (what the dead brought in stays unmarked), as a chest's or a pile's do when a player brought them in;
// what the raid made (owner -1) is found in raid once taken (#1795). #1010: from a chest or a body only what the taker's search has revealed (search.cpp): an
// unrevealed slot is refused, empty or not, and its item is not named; -1 takes the first revealed item. #1217: a
// key is refused (one_sigil) while the taker carries one already: one Bell sigil per player.
void World::raid_take(int actor, const RaidAction &a, uint64_t t) {
	const auto refuse = [&](int why, int def) {
		emit(make_event(t, EV_ITEM_REFUSED, actor, -1, -1, RAID_TAKE, def, -1, why));
	};
	if (const int why = raid_transfer_refusal(actor); why >= 0) {
		refuse(why, -1);
		return;
	}
	LootPlace lp;
	if (!loot_place(a.place, a.index, lp)) {
		refuse(REFUSE_EMPTY, -1);
		return;
	}
	ItemRef *items = lp.items;
	const int slots = lp.slots;
	const Real x = lp.x;
	const Real z = lp.z;
	const ActorState &s = state_.actors[actor];
	if (!within(s.pos.x, s.pos.z, x, z, raid_data_.rules.loot_reach_m)) {
		refuse(REFUSE_REACH, -1);
		return;
	}
	if (locked_chest(a.place, a.index)) {
		refuse(REFUSE_LOCKED, -1);
		return;
	}
	const auto seen = [&](int k) { return search_revealed(s.player_slot, a.place, a.index, k); };
	int from = a.slot;
	if (from < 0) {
		bool any = false;
		for (int i = 0; i < slots && from < 0; ++i) {
			any = any || items[i].def >= 0;
			from = items[i].def >= 0 && seen(i) ? i : -1;
		}
		if (from < 0 && any) {
			refuse(REFUSE_UNREVEALED, -1);
			return;
		}
	} else if (from < slots && !seen(from)) {
		refuse(REFUSE_UNREVEALED, -1);
		return;
	}
	if (from < 0 || from >= slots || items[from].def < 0) {
		refuse(REFUSE_EMPTY, -1);
		return;
	}
	RaidPlayerState &p = raid_.players[s.player_slot];
	if (is_key(raid_data_.items.items, items[from]) && holds_key(raid_data_.items.items, p)) {
		refuse(REFUSE_ONE_SIGIL, items[from].def);
		return;
	}
	const int to = first_free_bag(p.bag, raid_data_.rules.bag_slots); // #1999: never the safe slot
	if (to < 0) {
		refuse(REFUSE_FULL, items[from].def);
		return;
	}
	ItemRef item = items[from];
	items[from] = ItemRef{};
	if (item.owner < 0 || (item.flags & ITEM_FOUND_IN_RAID) != 0) {
		item.flags |= ITEM_FOUND_IN_RAID;
		item.meta_flags |= ITEM_META_EXTRACTED; // #1795 / Epic 12: same-raid found loot keeps extracted=true
	} else if (item.owner != s.player_slot) {
		// Epic 12 Friend Sharing rule: Vault-brought gear dropped/shared to another player clears extracted=false.
		item.flags = static_cast<uint8_t>(item.flags & ~ITEM_FOUND_IN_RAID);
		item.meta_flags = static_cast<uint8_t>(item.meta_flags & ~ITEM_META_EXTRACTED);
	}
	p.bag[to] = item;
	Event e = make_event(t, EV_ITEM, actor, -1, -1, RAID_TAKE, item.def, -1,
			raid_item_detail(a.place, a.index, PLACE_BAG, to));
	e.x = x;
	e.z = z;
	if (a.place == PLACE_PILE &&
			std::all_of(items, items + kMaxContainerSlots, [](const ItemRef &r) { return r.def < 0; })) {
		raid_.piles[a.index] = ContainerState{}; // an emptied pile is gone: its slot is free for the next drop
	}
	emit(e);
	raid_stats(actor);
	// #1020: a chest's slot or a monster body's pays its XP once; a pile or a player's body pays nothing.
	const bool monster_body = lp.kind == SEARCH_MONSTER_BODY;
	xp_loot(actor, a.place == PLACE_CHEST || monster_body ? a.place : PLACE_NONE, a.index, from, item.def);
}

// From bag:n or worn:slot onto a pile at the actor's feet.
void World::raid_drop(int actor, const RaidAction &a, uint64_t t) {
	const auto refuse = [&](int why, int def) {
		emit(make_event(t, EV_ITEM_REFUSED, actor, -1, -1, RAID_DROP, def, -1, why));
	};
	if (const int why = raid_transfer_refusal(actor); why >= 0) {
		refuse(why, -1);
		return;
	}
	const ActorState &s = state_.actors[actor];
	RaidPlayerState &p = raid_.players[s.player_slot];
	ItemRef *src = nullptr;
	if (a.place == PLACE_BAG && a.index >= 0 && a.index < raid_data_.rules.bag_slots) {
		src = &p.bag[a.index];
	} else if (a.place == PLACE_WORN && a.index >= 0 && a.index < kWornSlots) {
		src = &p.worn[a.index];
	}
	if (src == nullptr || src->def < 0) {
		refuse(REFUSE_EMPTY, -1);
		return;
	}
	// A drop moves the entire slot. Keep one stone available for payment on the completion tick.
	const int slots = raid_data_.rules.container_slots;
	const Real merge = raid_number(raid_data_, "raid.pile_merge_m");
	int pile = -1;
	int to = -1;
	for (int i = 0; i < kMaxPiles && pile < 0; ++i) {
		const ContainerState &c = raid_.piles[i];
		const int f = c.active != 0 ? first_free(c.items, slots) : -1;
		if (f >= 0 && within(s.pos.x, s.pos.z, c.x, c.z, merge)) {
			pile = i;
			to = f;
		}
	}
	for (int i = 0; i < kMaxPiles && pile < 0; ++i) {
		if (raid_.piles[i].active == 0) {
			pile = i;
			to = 0;
			ContainerState &c = raid_.piles[i];
			c = ContainerState{};
			c.active = 1;
			c.x = s.pos.x;
			c.z = s.pos.z;
		}
	}
	if (pile < 0) {
		refuse(REFUSE_FULL, src->def);
		return;
	}
	ContainerState &c = raid_.piles[pile];
	c.items[to] = *src;
	*src = ItemRef{};
	Event e = make_event(t, EV_ITEM, actor, -1, -1, RAID_DROP, c.items[to].def, -1,
			raid_item_detail(a.place, a.index, PLACE_PILE, pile));
	e.x = c.x;
	e.z = c.z;
	emit(e);
	raid_stats(actor);
}

// ---------------------------------------------------------------------------
// Equip and unequip (#603)

// From bag:n into a worn slot of its def's group; what was worn there goes into bag n (a swap: equip needs no free slot).
// Two events when it swaps: the equip, then the unequip of what it replaced.
void World::raid_equip(int actor, const RaidAction &a, uint64_t t) {
	const auto refuse = [&](int why, int def) {
		emit(make_event(t, EV_ITEM_REFUSED, actor, -1, -1, RAID_EQUIP, def, -1, why));
	};
	if (const int why = raid_transfer_refusal(actor); why >= 0) {
		refuse(why, -1);
		return;
	}
	RaidPlayerState &p = raid_.players[state_.actors[actor].player_slot];
	const int n = a.index;
	if (a.place != PLACE_BAG || n < 0 || n >= raid_data_.rules.bag_slots || n >= kMaxBagSlots || p.bag[n].def < 0 ||
			p.bag[n].def >= static_cast<int>(raid_data_.items.items.size())) {
		refuse(REFUSE_EMPTY, -1);
		return;
	}
	const ItemDef &item = raid_data_.items.items[p.bag[n].def];
	const int group = item.slot;
	int slot = a.slot;
	const bool spare = group == WORN_UTILITY;
	for (int w = 0; spare && slot < 0 && w < kWornSlots; ++w) {
		if (worn_fits(group, w) && p.worn[w].def < 0) {
			slot = w;
		}
	}
	slot = slot < 0 ? group : slot;
	if (!worn_fits(group, slot) || item_is_shattered(p.bag[n]) || (group != WORN_UTILITY && item_count(p.bag[n]) > 1)) {
		refuse(REFUSE_WRONG_SLOT, p.bag[n].def);
		return;
	}
	if (!item.available_to(data_.kinds[state_.actors[actor].kind].equipment_class)) {
		refuse(REFUSE_WRONG_CLASS, p.bag[n].def);
		return;
	}
	const ItemRef was = p.worn[slot];
	p.worn[slot] = p.bag[n];
	p.bag[n] = was;
	emit(make_event(t, EV_ITEM, actor, -1, -1, RAID_EQUIP, p.worn[slot].def, -1,
			raid_item_detail(PLACE_BAG, n, PLACE_WORN, slot)));
	if (was.def >= 0) {
		emit(make_event(t, EV_ITEM, actor, -1, -1, RAID_UNEQUIP, was.def, -1,
				raid_item_detail(PLACE_WORN, slot, PLACE_BAG, n)));
	}
	raid_stats(actor);
}

// From worn:slot into bag a.slot when it names a free bag slot (the slot the item was dragged onto), else the first free
// bag slot past the safe slot. A weapon or armour aimed at the safe slot is refused REFUSE_SAFE_SLOT (SPEC-0018 §9).
void World::raid_unequip(int actor, const RaidAction &a, uint64_t t) {
	const auto refuse = [&](int why, int def) {
		emit(make_event(t, EV_ITEM_REFUSED, actor, -1, -1, RAID_UNEQUIP, def, -1, why));
	};
	if (const int why = raid_transfer_refusal(actor); why >= 0) {
		refuse(why, -1);
		return;
	}
	RaidPlayerState &p = raid_.players[state_.actors[actor].player_slot];
	if (a.place != PLACE_WORN || a.index < 0 || a.index >= kWornSlots || p.worn[a.index].def < 0) {
		refuse(REFUSE_EMPTY, -1);
		return;
	}
	const int def = p.worn[a.index].def;
	const int slots = raid_data_.rules.bag_slots;
	if (a.slot == kSafeBagSlot && (def >= static_cast<int>(raid_data_.items.items.size()) || !safe_kind(raid_data_.items.items[def].kind))) {
		refuse(REFUSE_SAFE_SLOT, def);
		return;
	}
	const bool aimed = a.slot >= 0 && a.slot < slots && a.slot < kMaxBagSlots && p.bag[a.slot].def < 0;
	const int to = aimed ? a.slot : first_free_bag(p.bag, slots); // #1999: never the safe slot unless aimed there
	if (to < 0) {
		refuse(REFUSE_FULL, def);
		return;
	}
	p.bag[to] = p.worn[a.index];
	p.worn[a.index] = ItemRef{};
	emit(make_event(t, EV_ITEM, actor, -1, -1, RAID_UNEQUIP, p.bag[to].def, -1,
			raid_item_detail(PLACE_WORN, a.index, PLACE_BAG, to)));
	raid_stats(actor);
}

// ---------------------------------------------------------------------------
// Potions (#603)

// #1499: move `move` drinks from the belt (a tonic, a potion) and the actor is at full health: the drink is refused
// (DROP_FULL_HEALTH on the press, nothing taken on the heal frame), so the potion stays on the belt. Everywhere, not
// only in a raid: the court's tonic follows the same rule.
bool World::belt_heal_full(const ActorState &s, int move) const {
	return belt_heal(move) && s.hp >= s.max_hp;
}

// Move `move` drinks from the belt (a tonic, a potion): SPEC-0017's DROP_BUSY and #1499's DROP_FULL_HEALTH.
bool World::belt_heal(int move) const {
	const MoveDef &md = data_.moves[move];
	return md.belt_slot >= 0 && md.heal.enabled;
}

// This tick's heals from a move on the potion belt slot (EV_HEAL, emitted earlier in the tick and still the tail of
// events_), in emission order: each drinks the potion in the highest bag slot holding one, then the belt is recounted.
// The heal has already taken one off the belt (World::heal), so the recount agrees with it.
void World::drink_potions(uint64_t t) {
	int heals[kMaxActors];
	int n = 0;
	for (auto e = events_.rbegin(); e != events_.rend() && e->tick == t; ++e) {
		if (e->type == EV_HEAL && n < kMaxActors && e->move >= 0 && e->move < static_cast<int>(data_.moves.size()) &&
				data_.moves[e->move].belt_slot == kPotionBelt) {
			heals[n++] = e->actor;
		}
	}
	const std::vector<ItemDef> &defs = raid_data_.items.items;
	for (int k = n - 1; k >= 0; --k) {
		const int actor = heals[k];
		if (!valid_actor(actor) || !in_raid(state_.actors[actor])) {
			continue;
		}
		RaidPlayerState &p = raid_.players[state_.actors[actor].player_slot];
		const auto potion = [&](const ItemRef &r) {
			return r.def >= 0 && r.def < static_cast<int>(defs.size()) && defs[r.def].kind == ITEM_POTION;
		};
		// The bag's first, from its highest slot; then the utility slots', from the last.
		bool drunk = false;
		for (int b = std::min(raid_data_.rules.bag_slots, kMaxBagSlots) - 1; b >= 0 && !drunk; --b) {
			if (potion(p.bag[b])) {
				take_one(p.bag[b]); // #1353: one off its stack
				drunk = true;
			}
		}
		for (int w = kWornSlots - 1; w >= WORN_UTILITY && !drunk; --w) {
			if (potion(p.worn[w])) {
				take_one(p.worn[w]);
				drunk = true;
			}
		}
		raid_stats(actor);
	}
}

// ---------------------------------------------------------------------------
// Step

void World::step_items(uint64_t t) {
	if (!raid_data_.level.has_raid || !raid_data_.ready) {
		return; // without a raid level nothing here acts (the actions are dropped unread)
	}
	if (t == 1) {
		fill_chests();
		place_sigils();
	}
	roll_drops(); // #928: the bodies made since the last tick, before this tick's takes
	drink_potions(t); // the heals ran earlier in this tick, before its actions

	// This tick's actions in push order (seq).
	int order[kRaidActionRing];
	int n = 0;
	for (int i = 0; i < kRaidActionRing; ++i) {
		if (raid_actions_[i].tick == t) {
			order[n++] = i;
		}
	}
	std::sort(order, order + n, [&](int x, int y) { return raid_actions_[x].seq < raid_actions_[y].seq; });
	for (int k = 0; k < n; ++k) {
		const PendingRaidAction &p = raid_actions_[order[k]];
		if (p.action.op == RAID_TAKE) {
			raid_take(p.actor, p.action, t);
		} else if (p.action.op == RAID_SORT) {
			raid_sort(p.actor, t);
		} else if (p.action.op == RAID_DROP) {
			raid_drop(p.actor, p.action, t);
		} else if (p.action.op == RAID_EQUIP) {
			raid_equip(p.actor, p.action, t);
		} else if (p.action.op == RAID_UNEQUIP) {
			raid_unequip(p.actor, p.action, t);
		} else if (p.action.op == RAID_OPEN) {
			search_open(p.actor, p.action, t); // #1010
		} else if (p.action.op == RAID_CLOSE) {
			search_close(p.actor, p.action, t);
		} else if (p.action.op == RAID_SPLIT || p.action.op == RAID_MERGE) {
			raid_stack(p.actor, p.action, t); // #1353 (stacks.cpp)
		} else if (p.action.op == RAID_USE_UTILITY) {
			raid_use_utility(p.actor, p.action, t);
		}
	}
	step_gadgets(t);
	step_search(t); // #1010: the scans, after this tick's opens, closes and takes
}

} // namespace combat
