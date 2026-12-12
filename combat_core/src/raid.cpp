// The raid module (#601, raid.h): its data loads, its input, its own state's checksum, and the raid's own step:
// the timer, death and the result (#605). Only RaidState changes, but for the KO the timer or a quit deals, which
// goes through the sim's KO as a hit's does, and only in a raid level: no combat checksum moves for the raid
// (decided 2026-11-11).
#include "combat/world.h"

#include "internal.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <iterator>

namespace combat {

using namespace detail;

namespace {

const char *const kRaidOpNames[RAID_OP_COUNT] = {"take", "drop", "equip", "unequip", "tear", "revive", "revive_stop", "open", "close", "interact", "split", "merge", "give_up", "sort", "use_utility", "execute"};
const char *const kRaidPlaceNames[PLACE_COUNT] = {"chest", "pile", "bag", "worn", "body"};
constexpr int kRaidPlaceSize[PLACE_COUNT] = {kMaxChests, kMaxPiles, kMaxBagSlots, kWornSlots, kMaxBodies};
const char *const kWornSlotNames[kWornSlots] = {"weapon", "head", "body", "hands", "feet", "utility_1", "utility_2", "utility_3", "utility_4"};
const char *const kRaidOutcomeNames[] = {"running", "extracted", "died", "timed_out"};
const char *const kSeamPhaseNames[] = {"dormant", "open", "shut", "charging"};
const char *const kItemRefusalNames[] = {"reach", "full", "empty", "wrong_slot", "dead", "over", "early", "busy", "shut", "downed", "not_down", "unrevealed", "locked", "key", "open", "one_sigil", "stack", "wrong_class", "safe_slot", "squadmate", "full_health", "no_revive_item"};
const char *const kChannelEndNames[] = {"done", "hit", "moved", "command", "reach", "ko"};

} // namespace

const char *raid_op_name(int op) {
	return (op >= 0 && op < RAID_OP_COUNT) ? kRaidOpNames[op] : "";
}

int raid_op_from_name(std::string_view name) {
	for (int op = 0; op < RAID_OP_COUNT; ++op) {
		if (name == kRaidOpNames[op]) {
			return op;
		}
	}
	return -1;
}

const char *worn_slot_name(int slot) {
	return (slot >= 0 && slot < kWornSlots) ? kWornSlotNames[slot] : "";
}

int worn_slot_from_name(std::string_view name) {
	if (name == "utility") {
		return WORN_UTILITY;
	}
	for (int slot = 0; slot < kWornSlots; ++slot) {
		if (name == kWornSlotNames[slot]) {
			return slot;
		}
	}
	return -1;
}

const char *raid_place_name(int place) {
	return (place >= 0 && place < PLACE_COUNT) ? kRaidPlaceNames[place] : "";
}

int raid_place_size(int place) {
	return (place >= 0 && place < PLACE_COUNT) ? kRaidPlaceSize[place] : 0;
}

bool raid_place_fits(int op, int place) {
	if (op == RAID_OPEN || op == RAID_CLOSE) {
		return place == PLACE_CHEST || place == PLACE_BODY; // #1010: what a search opens
	}
	if (op == RAID_SPLIT || op == RAID_MERGE) {
		return place == PLACE_BAG; // #1353: a stack splits and merges in the bag
	}
	return place != PLACE_BODY || op == RAID_TAKE;
}

int raid_take_slots(int place) {
	return place == PLACE_CHEST || place == PLACE_PILE ? kMaxContainerSlots
			: place == PLACE_BODY                      ? kHeldSlots
													   : kMaxBagSlots;
}

const char *raid_outcome_name(int outcome) {
	return (outcome >= RAID_RUNNING && outcome <= RAID_TIMED_OUT) ? kRaidOutcomeNames[outcome] : "";
}

const char *run_through_name(int why) {
	return why == RUN_THROUGH_TIME ? "time" : why == RUN_THROUGH_XP ? "xp"
																	: "";
}

const char *delver_body_name(int body) {
	return body == BODY_FEMALE ? "female" : body == BODY_MALE ? "male"
															  : "";
}

int delver_body_from_name(std::string_view name) {
	for (int b = 0; b < BODY_COUNT; ++b) {
		if (name == delver_body_name(b)) {
			return b;
		}
	}
	return -1;
}

const char *seam_phase_name(int phase) {
	return (phase >= SEAM_DORMANT && phase <= SEAM_CHARGING) ? kSeamPhaseNames[phase] : "";
}

const char *item_refusal_name(int refusal) {
	return (refusal >= REFUSE_REACH && refusal <= REFUSE_NO_REVIVE_ITEM) ? kItemRefusalNames[refusal] : "";
}

const char *channel_end_name(int end) {
	return (end >= CHANNEL_DONE && end <= CHANNEL_KO) ? kChannelEndNames[end] : "";
}

// ---------------------------------------------------------------------------
// Data

// A refusal the files alone do not cause is the override's (#651), whichever file loaded last: an override loaded
// before items.json or raid.json is checked only when that file comes, and its error still names the override file.
bool World::set_raid_data(RaidData &next, std::string &err) {
	if (!build_raid_data(next, err)) {
		if (!next.overrides_text.empty() && err.rfind("raid overrides", 0) != 0) {
			RaidData files = next;
			files.overrides_text.clear();
			std::string files_err;
			if (build_raid_data(files, files_err)) {
				err = "raid overrides: " + err;
			}
		}
		last_error_ = err;
		return false;
	}
	SearchDef search;
	if (!load_search_rules(next, search, err)) { // #1010: raid.json's search block, from the numbers in effect
		last_error_ = err;
		return false;
	}
	ObjectivesDef objectives;
	if (!load_objectives_rules(next, objectives, err)) { // #1209: raid.json's objectives block, from the numbers in effect
		last_error_ = err;
		return false;
	}
	DropsDef drops;
	if (!load_drop_rules(next, drops, err)) { // #928: items.json's drops block, against the items in effect
		last_error_ = err;
		return false;
	}
	BotsDef bots;
	if (!load_bot_rules(next, bots, err)) { // #1014: raid.json's bots block, from the numbers in effect
		last_error_ = err;
		return false;
	}
	BotKitsDef kits;
	if (!load_bot_kits(next, kits, err)) { // #1193: raid.json's bots.kits, against the items in effect
		last_error_ = err;
		return false;
	}
	raid_data_ = std::move(next);
	drops_def_ = std::move(drops);
	bots_def_ = bots;
	bot_kits_ = std::move(kits);
	search_def_ = search;
	objectives_def_ = objectives;
	return true;
}

bool World::load_items(std::string_view json, std::string &err) {
	RaidData next = raid_data_;
	next.items_text = std::string(json);
	return set_raid_data(next, err);
}

bool World::load_raid(std::string_view json, std::string &err) {
	RaidData next = raid_data_;
	next.raid_text = std::string(json);
	return set_raid_data(next, err);
}

bool World::load_raid_overrides(std::string_view json, std::string &err) {
	RaidData next = raid_data_;
	next.overrides_text = std::string(json);
	return set_raid_data(next, err);
}

bool World::reload_raid(std::string_view items, std::string_view raid, std::string_view overrides, std::string &err) {
	RaidData next = raid_data_;
	next.items_text = std::string(items);
	next.raid_text = std::string(raid);
	next.overrides_text = std::string(overrides);
	return set_raid_data(next, err);
}

// ---------------------------------------------------------------------------
// Input

bool World::push_raid_action(uint64_t tick, int actor, const RaidAction &a) {
	if (tick <= state_.tick || tick - state_.tick >= static_cast<uint64_t>(kInputRing)) {
		return false;
	}
	if (actor < 0 || actor >= kMaxActors || a.op < 0 || a.op >= RAID_OP_COUNT) {
		return false;
	}
	if (a.op == RAID_TEAR) {
		if (a.seam < 0 || a.seam >= kSeams) {
			return false;
		}
	} else if (a.op == RAID_REVIVE || a.op == RAID_EXECUTE) {
		if (a.index < 0 || a.index >= kMaxActors) {
			return false; // #836: the down actor
		}
	} else if (a.op == RAID_INTERACT) {
		if (a.index < 0 || a.index >= kMaxPlaces) {
			return false; // #1209: the objectives place
		}
	} else if (a.op == RAID_USE_UTILITY) {
		if ((a.place != PLACE_NONE && a.place != PLACE_WORN) || a.count < 0) {
			return false;
		}
		const bool belt_idx = a.index >= 0 && a.index < 4;
		const bool worn_idx = a.index >= WORN_UTILITY && a.index < WORN_SLOT_COUNT;
		if (!belt_idx && !worn_idx) {
			return false;
		}
	} else if (a.op != RAID_REVIVE_STOP && a.op != RAID_GIVE_UP && a.op != RAID_SORT) {
		const int slots = a.op == RAID_TAKE ? raid_take_slots(a.place) : kMaxBagSlots;
		if (a.place < 0 || a.place >= PLACE_COUNT || !raid_place_fits(a.op, a.place) || a.index < 0 ||
				a.index >= raid_place_size(a.place) || a.slot < -1 || a.slot >= slots) {
			return false;
		}
		if (a.count < 0 || a.count > kMaxStack || (a.count != 0 && a.op != RAID_SPLIT && a.op != RAID_MERGE)) {
			return false; // #1353: only a split or a merge names a count
		}
	}
	for (PendingRaidAction &p : raid_actions_) {
		if (p.tick == UINT64_MAX || p.tick <= state_.tick) {
			p.tick = tick;
			p.seq = raid_action_seq_++;
			p.actor = actor;
			p.action = a;
			return true;
		}
	}
	return false;
}

// The raid actions of tick t are spent once every raid step has seen them; an older one (a restore) goes too.
void World::drop_raid_actions(uint64_t t) {
	for (PendingRaidAction &p : raid_actions_) {
		if (p.tick != UINT64_MAX && p.tick <= t) {
			p = PendingRaidAction{};
		}
	}
}

// ---------------------------------------------------------------------------
// Step and state

// The raid's tick (#605), after items and seams: the timer starts on the raid's first tick; a player KO'd this
// tick dies (raid_death); on raid_tick_end every live player still inside is KO'd and times out, then the raid is
// over. Players in id order. Nothing happens in a level without a raid.
void World::step_raid(uint64_t t) {
	step_objectives(t); // #1209: first, before the timer and the deaths
	if (!raid_data_.ready || !raid_data_.level.has_raid) {
		return;
	}
	if (raid_.raid_tick_end == 0) {
		const uint64_t end = t - 1 + static_cast<uint64_t>(raid_data_.rules.timer_ticks);
		raid_.raid_tick_end = static_cast<int32_t>(std::min<uint64_t>(end, INT32_MAX));
	}
	for (int i = 0; i < state_.actor_count; ++i) {
		const ActorState &s = state_.actors[i];
		if (s.active && s.ko && in_raid(s) && raid_.players[s.player_slot].outcome == RAID_RUNNING) {
			raid_death(i, RAID_DIED, t);
		}
	}
	step_sigils(t); // items, extractions and deaths are now final for this tick
	if (raid_.raid_over || t < static_cast<uint64_t>(raid_.raid_tick_end)) {
		return;
	}
	for (int i = 0; i < state_.actor_count; ++i) {
		const ActorState &s = state_.actors[i];
		if (s.active && !s.ko && in_raid(s) && raid_.players[s.player_slot].outcome == RAID_RUNNING) {
			raid_ko(i, t);
			raid_death(i, RAID_TIMED_OUT, t);
		}
	}
	raid_.raid_over = 1;
	emit(make_event(t, EV_RAID_END, -1, -1, -1, static_cast<int32_t>(std::min<uint64_t>(t, INT32_MAX))));
}

bool World::in_raid(const ActorState &s) const {
	return raid_data_.ready && raid_data_.level.has_raid && s.player_slot >= 0 && s.player_slot < kMaxPlayers;
}

// A KO with no hit (#605: the timer, a quit; #981: a bleed-out, credited to `killer`, its downer): health 0 and the KO
// as take_damage makes it (buffer cleared, its hazards out, event ko with other `killer`, -1 for the timer or a quit), then the kind's death reaction unless it is already falling or down.
// It falls away from where it faces. No haul: a raid level has no descent. A down player (#836) gets down_out raid
// first, and is down no more.
void World::raid_ko(int i, uint64_t t, int killer) {
	if (is_down(i)) {
		end_down(i, DOWN_OUT_RAID, -1, t);
	}
	ActorState &s = state_.actors[i];
	s.hp = 0;
	s.ko = 1;
	s.ko_frames = 0;
	for (BufferedCommand &b : s.buffer) {
		b = BufferedCommand{};
	}
	clear_hazards_of(i);
	update_target_marks(i, EV_KO, t);
	emit(make_event(t, EV_KO, i, killer));
	const int reaction = data_.kinds[s.kind].death_reaction;
	if (reaction >= 0 && s.react_phase != RP_AIR && s.react_phase != RP_KD_AIR && s.react_phase != RP_DOWN) {
		begin_reaction(i, reaction, -s.face_x, -s.face_z);
	}
}

// A raid player's death (#605, decisions.md: "your body holds everything you carried, worn gear included"): its
// worn and bag slots move slot for slot into held (worn, then bag; marks and owners kept), both are emptied, its
// stats return to bare (an actor without a loadout's), and its outcome is set with the tick. Its body (#589,
// BodyState::player_slot) is joined to the record by the slot, and anyone may take from it (#900, body:n). Nothing is
// destroyed.
bool safe_kind(int item_kind) {
	// Frozen phase1_contract.h: weapons and armor strictly prohibited from Safe Pocket.
	return item_kind >= 0 && item_kind < ITEM_KIND_COUNT && item_kind != ITEM_WEAPON && item_kind != ITEM_ARMOUR;
}

int32_t World::apply_death_durability(int player_slot, int actor, uint64_t t) {
	if (player_slot < 0 || player_slot >= kMaxPlayers || !raid_data_.ready) {
		return 0;
	}
	RaidPlayerState &p = raid_.players[player_slot];
	const std::vector<ItemDef> &defs = raid_data_.items.items;
	int32_t total_scrap = 0;
	for (int w = 0; w < kWornSlots; ++w) {
		ItemRef &ref = p.worn[w];
		if (ref.def < 0 || static_cast<size_t>(ref.def) >= defs.size()) {
			continue;
		}
		const ItemDef &def = defs[ref.def];
		if (def.is_charter || ref.max_lives == 0) {
			continue;
		}
		if (ref.lives_remaining > phase1::kDeathLifeLoss) {
			ref.lives_remaining = static_cast<uint8_t>(ref.lives_remaining - phase1::kDeathLifeLoss);
		} else {
			const int32_t scrap = def.value > 0 ? std::max<int32_t>(1, def.value / 4) : 0;
			total_scrap += scrap;
			p.scrap_gold += scrap;
			if (actor >= 0) {
				emit(make_event(t, EV_ITEM_SHATTER, actor, -1, -1, ref.def, scrap, -1, w));
			}
			ref = ItemRef{};
		}
	}
	return total_scrap;
}

// #1999 + Epic 12: weapons/armor strictly prohibited from Safe Pocket; consumables/gadgets/valuables stay safe in
// bag[kSafeBagSlot]; Bell sigil keys drop on death. Before moving worn->held, apply -1 death durability life and
// shatter 0-life durable items to Gold scrap.
void World::raid_death(int i, int outcome, uint64_t t) {
	ActorState &s = state_.actors[i];
	RaidPlayerState &p = raid_.players[s.player_slot];
	apply_death_durability(s.player_slot, i, t);
	for (int w = 0; w < kWornSlots; ++w) {
		p.held[w] = p.worn[w];
		p.worn[w] = ItemRef{};
	}
	const std::vector<ItemDef> &defs = raid_data_.items.items;
	for (int b = 0; b < kMaxBagSlots; ++b) {
		const ItemRef r = p.bag[b];
		if (b == kSafeBagSlot && r.def >= 0 && r.def < static_cast<int>(defs.size()) &&
				defs[r.def].kind != ITEM_KEY && safe_kind(defs[r.def].kind)) {
			continue;
		}
		p.held[kWornSlots + b] = r;
		p.bag[b] = ItemRef{};
	}
	p.outcome = outcome;
	p.outcome_tick = static_cast<int32_t>(std::min<uint64_t>(t, INT32_MAX));
	const Loadout bare;
	s.damage_permille = bare.damage_permille;
	s.armour_permille = bare.armour_permille;
}

// #1796: an extraction under the raid time floor, else (while a floor counts XP) under the XP floor, is a Run Through.
int World::run_through(int player_slot) const {
	if (player_slot < 0 || player_slot >= kMaxPlayers || raid_.players[player_slot].outcome != RAID_EXTRACTED) {
		return RUN_THROUGH_NONE;
	}
	const RunThroughDef &rt = raid_data_.rules.run_through;
	if (raid_.players[player_slot].outcome_tick < rt.min_ticks) {
		return RUN_THROUGH_TIME;
	}
	if (progress_.ever != 0 && xp_result(player_slot).earned < rt.min_xp) {
		return RUN_THROUGH_XP;
	}
	return RUN_THROUGH_NONE;
}

// What an extracted player takes home: its worn and bag slots, slot for slot, minus every key (#1217: raid-only, a
// key vanishes at extraction), every mark cleared on a Run Through (#1796). Anyone else takes nothing home.
bool World::raid_result(int player_slot, ItemRef (&home)[kHeldSlots]) const {
	for (ItemRef &r : home) {
		r = ItemRef{};
	}
	if (player_slot < 0 || player_slot >= kMaxPlayers) {
		return false;
	}
	const RaidPlayerState &p = raid_.players[player_slot];
	if (p.outcome == RAID_EXTRACTED) {
		for (int w = 0; w < kWornSlots; ++w) {
			home[w] = p.worn[w];
		}
		for (int b = 0; b < kMaxBagSlots; ++b) {
			home[kWornSlots + b] = p.bag[b];
		}
	} else if (p.outcome != RAID_RUNNING) {
		home[kWornSlots + kSafeBagSlot] = p.bag[kSafeBagSlot]; // #1999: a death keeps the safe slot (raid_death)
	}
	const std::vector<ItemDef> &defs = raid_data_.items.items;
	const bool unmark = run_through(player_slot) != RUN_THROUGH_NONE;
	const bool extracted_alive = (p.outcome == RAID_EXTRACTED);
	for (ItemRef &r : home) {
		r = r.def >= 0 && r.def < static_cast<int>(defs.size()) && defs[r.def].kind == ITEM_KEY ? ItemRef{} : r;
		if (r.def >= 0) {
			if (!extracted_alive || unmark) {
				if (unmark) {
					r.flags = static_cast<uint8_t>(r.flags & ~ITEM_FOUND_IN_RAID); // the count bits stay (stacks.h)
				}
				r.meta_flags = static_cast<uint8_t>(r.meta_flags & ~ITEM_META_EXTRACTED);
			} else if ((r.flags & ITEM_FOUND_IN_RAID) != 0) {
				r.meta_flags |= ITEM_META_EXTRACTED;
			}
		}
	}
	return true;
}

uint64_t World::raid_checksum() const {
	// RaidState has no padding (raid.h), so hashing the bytes is well defined. Its player_body (#874) joins once a
	// player is not BODY_FEMALE, DownState (#836) once a player has gone down, DropsState (#928) once a monster
	// body has held an item, BotsState (#1014) once a bot has been set, SearchState (#1010) once a place has been
	// opened, ObjectivesState (#1209) on a level with objectives, and ProgressionState (#1020) once a floor
	// turned XP counting on, so a raid without any of them keeps the checksum it had before them.
	static_assert(offsetof(RaidState, hp_bonus) + sizeof(RaidState::hp_bonus) == offsetof(RaidState, gadgets) &&
					offsetof(RaidState, player_body) + sizeof(RaidState::player_body) == offsetof(RaidState, hp_bonus) &&
					offsetof(RaidState, gadgets) + sizeof(RaidState::gadgets) + sizeof(RaidState::gadgets_ever) +
									sizeof(RaidState::gadgets_reserved) ==
							sizeof(RaidState),
			"player_body, hp_bonus, gadgets (#Epic12) are RaidState's last members");
	uint64_t h = fnv1a(&raid_, offsetof(RaidState, player_body));
	if (std::any_of(std::begin(raid_.player_body), std::end(raid_.player_body), [](uint8_t b) { return b != BODY_FEMALE; })) {
		h = fnv1a(raid_.player_body, sizeof(raid_.player_body), h);
	}
	if (std::any_of(std::begin(raid_.hp_bonus), std::end(raid_.hp_bonus), [](int32_t b) { return b != 0; })) {
		h = fnv1a(raid_.hp_bonus, sizeof(raid_.hp_bonus), h); // #1337: once a health accessory or perk is worn
	}
	if (raid_.gadgets_ever != 0) {
		h = fnv1a(raid_.gadgets, sizeof(raid_.gadgets) + sizeof(raid_.gadgets_ever) + sizeof(raid_.gadgets_reserved), h);
	}
	if (down_.ever != 0) {
		// SPEC-0003: keep the original checksum for raids with no active stone channel.
		h = fnv1a(&down_, offsetof(DownState, stone_ticks), h);
		if (std::any_of(std::begin(down_.stone_ticks), std::end(down_.stone_ticks), [](int32_t n) { return n != 0; })) {
			h = fnv1a(down_.stone_ticks, sizeof(down_.stone_ticks), h);
		}
	}
	h = drops_.ever != 0 ? fnv1a(&drops_, sizeof(DropsState), h) : h;
	h = bots_.ever != 0 ? fnv1a(&bots_, kBotsRaidOffset, h) : h; // #1014: once a bot has been set
	if (bots_.raid_ever != 0) { // #1015: the raid loop's tail, once a bot has run it
		h = fnv1a(reinterpret_cast<const unsigned char *>(&bots_) + kBotsRaidOffset, kBotsCastOffset - kBotsRaidOffset, h);
	}
	if (bots_.cast_ever != 0) { // #1016: the skills and casts tail, once a bot has sent one
		h = fnv1a(reinterpret_cast<const unsigned char *>(&bots_) + kBotsCastOffset, kBotsStateSize - kBotsCastOffset, h);
	}
	h = search_.ever != 0 ? fnv1a(&search_, sizeof(SearchState), h) : h; // #1010: once a place has been opened
	if (objectives_.on != 0) { // #1209: on a level with an objectives block
		const uint64_t objectives = objectives_checksum();
		h = fnv1a(&objectives, sizeof(objectives), h);
	}
	h = progress_.ever != 0 ? fnv1a(&progress_, sizeof(ProgressionState), h) : h; // #1020: once counting is on
	h = skill_bar_.ever != 0 ? fnv1a(&skill_bar_, sizeof(SkillBarState), h) : h; // #1437: once a skill bar is set
	h = fold_passives(h);
	return wander_checksum(statuses_.ever != 0 ? fnv1a(&statuses_, sizeof(statuses_), h) : h); // terrain M32: once a monster has wandered
}

} // namespace combat
