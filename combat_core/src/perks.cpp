// Phase 1 Epic 12 deterministic core perks, Mythic passives, rarity scaling, and innate class passives.
#include "combat/perks.h"

#include "combat/defs.h"
#include "combat/state.h"
#include "combat/world.h"
#include "internal.h"

#include <algorithm>

namespace combat {

int32_t item_effective_rarity(const ItemRef &ref, const ItemDef &def) {
	if (phase1::is_valid_rarity(ref.rarity)) {
		return ref.rarity;
	}
	if (phase1::is_valid_rarity(def.default_rarity)) {
		return def.default_rarity;
	}
	// Map 0-based legacy Rarity enum (0..4) to 1-based canonical rarity (1..5).
	const int32_t converted = def.rarity + 1;
	if (phase1::is_valid_rarity(converted)) {
		return converted;
	}
	return phase1::RARITY_COMMON;
}

void init_item_metadata(const ItemDef &def, ItemRef &ref, uint32_t *rng) {
	ref.rarity = static_cast<uint8_t>(item_effective_rarity(ref, def));
	if (ref.max_lives == 0 && def.default_lives > 0 && !def.is_charter) {
		ref.max_lives = static_cast<uint8_t>(def.default_lives);
		ref.lives_remaining = ref.max_lives;
	}
	if (ref.mythic_passive_id == 0 && phase1::rarity_has_mythic_passive(ref.rarity) &&
			phase1::is_valid_mythic_passive(def.mythic_passive_id)) {
		ref.mythic_passive_id = static_cast<uint8_t>(def.mythic_passive_id);
	}
	if ((ref.flags & ITEM_FOUND_IN_RAID) != 0) {
		ref.meta_flags |= ITEM_META_EXTRACTED;
	}
	if (rng != nullptr && !def.is_charter && (def.kind == ITEM_WEAPON || def.kind == ITEM_ARMOUR)) {
		const int32_t slots = phase1::rarity_perk_slots(ref.rarity);
		for (int p = 0; p < slots && p < phase1::kMaxPerksPerItem; ++p) {
			if (ref.perks[p] == 0) {
				uint32_t x = *rng;
				x ^= x << 13;
				x ^= x >> 17;
				x ^= x << 5;
				*rng = x != 0 ? x : 0x9E3779B9u;
				ref.perks[p] = static_cast<uint8_t>(1 + (*rng % static_cast<uint32_t>(phase1::kCorePerkCount)));
			}
		}
	}
}

int32_t perk_magnitude_for_rarity(int32_t perk_id, int32_t rarity_1_to_5) {
	if (!phase1::is_valid_core_perk(perk_id)) {
		return 0;
	}
	// Scale factor by rarity tier: Common=1 (unused since 0 slots), Uncommon=1, Magic=2, Rare=3, Mythic=4.
	const int32_t step = std::clamp(rarity_1_to_5 - 1, 1, 4);
	switch (perk_id) {
		case phase1::PERK_MAX_HEALTH: {
			static constexpr int32_t kVals[4] = {4, 6, 8, 10};
			return kVals[step - 1];
		}
		case phase1::PERK_ARMOR_RATING: {
			static constexpr int32_t kVals[4] = {40, 60, 85, 110};
			return kVals[step - 1];
		}
		case phase1::PERK_MOVE_SPEED: {
			static constexpr int32_t kVals[4] = {15, 22, 30, 35};
			return kVals[step - 1];
		}
		case phase1::PERK_STAMINA_MAX: {
			static constexpr int32_t kVals[4] = {5, 8, 11, 14};
			return kVals[step - 1];
		}
		case phase1::PERK_STAMINA_REGEN: {
			static constexpr int32_t kVals[4] = {80, 120, 160, 200};
			return kVals[step - 1];
		}
		case phase1::PERK_SKILL_COOLDOWN_PCT: {
			static constexpr int32_t kVals[4] = {30, 45, 60, 80};
			return kVals[step - 1];
		}
		case phase1::PERK_LIGHT_ATTACK_DAMAGE_PCT: {
			static constexpr int32_t kVals[4] = {25, 40, 55, 70};
			return kVals[step - 1];
		}
		case phase1::PERK_HEAVY_ATTACK_DAMAGE_PCT: {
			static constexpr int32_t kVals[4] = {30, 50, 70, 90};
			return kVals[step - 1];
		}
		case phase1::PERK_LIFE_ON_KILL: {
			static constexpr int32_t kVals[4] = {5, 8, 12, 15};
			return kVals[step - 1];
		}
		case phase1::PERK_MOVE_SPEED_AFTER_DODGE: {
			static constexpr int32_t kVals[4] = {35, 55, 80, 100};
			return kVals[step - 1];
		}
		default:
			return 0;
	}
}

PerkTotals compute_worn_perk_totals(const ItemsDef &items, const ItemRef *worn, int worn_count) {
	PerkTotals out;
	if (!worn || worn_count <= 0) {
		return out;
	}
	int32_t armor_sum = 0;
	int32_t armor_count = 0;
	const int limit = std::min(worn_count, static_cast<int>(WORN_FEET) + 1);
	for (int s = 0; s < limit; ++s) {
		const ItemRef &ref = worn[s];
		if (ref.def < 0 || static_cast<size_t>(ref.def) >= items.items.size() || item_is_shattered(ref)) {
			continue;
		}
		const ItemDef &def = items.items[ref.def];
		const int32_t rarity = item_effective_rarity(ref, def);
		const int32_t base_permille = phase1::rarity_base_permille(rarity);
		if (s == WORN_WEAPON) {
			out.rarity_weapon_permille = base_permille;
		} else if (worn_takes_armour(s)) {
			armor_sum += base_permille;
			++armor_count;
		}
		// Only evaluate up to rarity_perk_slots(rarity) deterministic perks per item.
		const int32_t max_slots = phase1::rarity_perk_slots(rarity);
		for (int p = 0; p < max_slots && p < phase1::kMaxPerksPerItem; ++p) {
			const int32_t pid = ref.perks[p];
			const int32_t val = perk_magnitude_for_rarity(pid, rarity);
			if (val <= 0) {
				continue;
			}
			switch (pid) {
				case phase1::PERK_MAX_HEALTH: out.max_health += val; break;
				case phase1::PERK_ARMOR_RATING: out.armor_rating += val; break;
				case phase1::PERK_MOVE_SPEED: out.move_speed_permille += val; break;
				case phase1::PERK_STAMINA_MAX: out.stamina_max += val; break;
				case phase1::PERK_STAMINA_REGEN: out.stamina_regen_centi += val; break;
				case phase1::PERK_SKILL_COOLDOWN_PCT: out.skill_cdr_permille += val; break;
				case phase1::PERK_LIGHT_ATTACK_DAMAGE_PCT: out.light_attack_permille += val; break;
				case phase1::PERK_HEAVY_ATTACK_DAMAGE_PCT: out.heavy_attack_permille += val; break;
				case phase1::PERK_LIFE_ON_KILL: out.life_on_kill += val; break;
				case phase1::PERK_MOVE_SPEED_AFTER_DODGE: out.post_dodge_speed_permille += val; break;
				default: break;
			}
		}
		if (phase1::rarity_has_mythic_passive(rarity)) {
			const int32_t mid = phase1::is_valid_mythic_passive(ref.mythic_passive_id) ? ref.mythic_passive_id : def.mythic_passive_id;
			if (phase1::is_valid_mythic_passive(mid)) {
				out.mythic_mask |= (1 << mid);
			}
		}
	}
	if (armor_count > 0) {
		out.rarity_armor_permille = armor_sum / armor_count;
	}
	// Enforce frozen Phase 1 stacking caps so stacked mobility never breaks melee engagements.
	out.move_speed_permille = std::min(out.move_speed_permille, phase1::kMaxMoveSpeedPerkPermille);
	out.post_dodge_speed_permille = std::min(out.post_dodge_speed_permille, phase1::kMaxPostDodgeSpeedPermille);
	out.skill_cdr_permille = std::min(out.skill_cdr_permille, kMaxCdrPerkPermille);
	out.light_attack_permille = std::min(out.light_attack_permille, kMaxLightDmgPerkPermille);
	out.heavy_attack_permille = std::min(out.heavy_attack_permille, kMaxHeavyDmgPerkPermille);
	return out;
}

void apply_perk_totals_to_actor(const PerkTotals &totals, ActorState &actor) {
	actor.perk_max_health = totals.max_health;
	actor.perk_armor_rating = totals.armor_rating;
	actor.perk_move_speed_permille = totals.move_speed_permille;
	actor.perk_stamina_max = totals.stamina_max;
	actor.perk_stamina_regen_centi = totals.stamina_regen_centi;
	actor.perk_cdr_permille = totals.skill_cdr_permille;
	actor.perk_light_dmg_permille = totals.light_attack_permille;
	actor.perk_heavy_dmg_permille = totals.heavy_attack_permille;
	actor.perk_life_on_kill = totals.life_on_kill;
	actor.perk_post_dodge_permille = totals.post_dodge_speed_permille;
	actor.mythic_mask = totals.mythic_mask;
}

bool has_mythic(const ActorState &actor, phase1::MythicPassiveId id) {
	return phase1::is_valid_mythic_passive(id) && ((actor.mythic_mask & (1 << id)) != 0);
}

void World::refresh_phase1_stats(int actor) {
	if (actor < 0 || actor >= state_.actor_count) {
		return;
	}
	ActorState &s = state_.actors[actor];
	if (s.active == 0) {
		return;
	}
	const int slot = s.player_slot;
	if (slot < 0 || slot >= kMaxPlayers || !raid_data_.ready) {
		return;
	}
	const PerkTotals totals = compute_worn_perk_totals(raid_data_.items, raid_.players[slot].worn, kWornSlots);
	apply_perk_totals_to_actor(totals, s);
}

void World::step_phase1_passives(uint64_t t) {
	for (int i = 0; i < state_.actor_count; ++i) {
		ActorState &s = state_.actors[i];
		if (s.active == 0 || s.ko != 0) {
			continue;
		}
		if (s.post_dodge_speed_ticks > 0) {
			--s.post_dodge_speed_ticks;
		}
		if (s.mythic_cd_ticks > 0) {
			--s.mythic_cd_ticks;
		}
		if (s.spellblade_ticks > 0) {
			--s.spellblade_ticks;
		}
		if (s.phantom_step_ticks > 0) {
			--s.phantom_step_ticks;
		}
		if (s.utility_cd_ticks > 0) {
			--s.utility_cd_ticks;
		}
		if (s.stim_haste_ticks > 0) {
			--s.stim_haste_ticks;
		}
		if (s.innate_window_ticks > 0) {
			--s.innate_window_ticks;
			if (s.innate_window_ticks == 0) {
				if (s.mark_target >= 0 && !is_down(s.mark_target)) {
					emit(detail::make_event(t, EV_MARK_END, i, s.mark_target, -1, 0, 0, -1, MARK_EXPIRED));
				}
				s.innate_stacks = 0;
				s.mark_target = -1;
			}
		}
		// Swordmaster innate bleed pressure tick.
		if (s.bleed_ticks > 0) {
			--s.bleed_ticks;
			if ((s.bleed_ticks % kBleedIntervalTicks) == 0 && s.hp > 0 && !is_down(i)) {
				const int attacker = (s.bleed_actor >= 0 && s.bleed_actor < state_.actor_count) ? s.bleed_actor : -1;
				take_damage(attacker, i, kBleedDamagePerTick, t);
			}
			if (s.bleed_ticks == 0) {
				s.bleed_actor = -1;
			}
		}
	}
}

bool World::phase1_evade_active(int actor) const {
	if (actor < 0 || actor >= state_.actor_count) {
		return false;
	}
	const ActorState &s = state_.actors[actor];
	// Phantom Step grants extra phasing evasion on the first 12 ticks of activation.
	return s.phantom_step_ticks > (kPhantomStepDurationTicks - 12);
}

int32_t World::phase1_attack_damage_permille(
		int attacker, int target, int move, bool is_melee, bool is_heavy_or_charge) {
	if (!valid_actor(attacker)) {
		return 1000;
	}
	ActorState &sa = state_.actors[attacker];
	const ActorKindDef &kd = data_.kinds[sa.kind];
	const MoveDef &md = data_.moves[move];
	int32_t bonus = 0;

	// Core Perks 7 & 8: Light / Heavy Attack Damage %.
	if (detail::binds_move(kd, CMD_LIGHT, move)) {
		bonus += sa.perk_light_dmg_permille;
	}
	if (is_heavy_or_charge || detail::binds_move(kd, CMD_GUARD, move)) {
		bonus += sa.perk_heavy_dmg_permille;
	}

	// Class Innate Passives (unlocked at Lv1).
	if (kd.equipment_class == "sword" && is_melee) {
		bonus += sa.innate_stacks * 50; // Relentless Poise & Pressure: up to +15%
	} else if (kd.equipment_class == "archer" && valid_actor(target) && sa.mark_target == target &&
			sa.innate_window_ticks > 0) {
		bonus += data_.rules.innate.mark_bonus_permille;
	} else if (kd.equipment_class == "wizard" && md.scales_with == POWER_ARCANE) {
		bonus += sa.innate_stacks * 60; // Arcane Resonance: up to +18%
	}

	// Mythic Passive 1: Spellblade (+25% bonus strike on next hit after ability/mobility).
	if (has_mythic(sa, phase1::MYTHIC_SPELLBLADE) && sa.spellblade_ticks > 0 &&
			(is_melee || md.scales_with != POWER_NONE)) {
		bonus += kSpellbladeBonusPermille;
		sa.spellblade_ticks = 0;
		sa.mythic_cd_ticks = kSpellbladeCooldownTicks;
	}

	// Mythic Passive 3: Rift Executioner (+25% vs targets <= 40% HP).
	if (has_mythic(sa, phase1::MYTHIC_RIFT_EXECUTIONER) && valid_actor(target)) {
		const ActorState &st = state_.actors[target];
		if (st.max_hp > 0 && static_cast<int64_t>(st.hp) * 1000 <= static_cast<int64_t>(st.max_hp) * kRiftExecThresholdPermille) {
			bonus += kRiftExecBonusPermille;
		}
	}

	return 1000 + bonus;
}

int32_t World::phase1_taken_permille(int target) const {
	if (!valid_actor(target)) {
		return 1000;
	}
	const ActorState &st = state_.actors[target];
	if (has_mythic(st, phase1::MYTHIC_PHANTOM_STEP) && st.phantom_step_ticks > 0) {
		return kPhantomStepDrPermille;
	}
	return 1000;
}

// SPEC-0022 AC-2. Down hides the signal without changing the Ranger's damage window.
// Clear references before a slot can be reused. The stacks and their timer belong to the owner.
void World::update_target_marks(int target, int transition, uint64_t t) {
	for (int i = 0; i < state_.actor_count; ++i) {
		ActorState &owner = state_.actors[i];
		if (!owner.active || owner.mark_target != target) {
			continue;
		}
		if (transition == EV_REVIVED) {
			if (!owner.ko) {
				emit(detail::make_event(t, EV_MARK, i, target, -1, owner.innate_window_ticks));
			}
			continue;
		}
		if (!owner.ko && (transition == EV_DOWN || !is_down(target))) {
			const int cause = transition == EV_DOWN ? MARK_TARGET_DOWN : MARK_TARGET_OUT;
			emit(detail::make_event(t, EV_MARK_END, i, target, -1, 0, 0, -1, cause));
		}
		if (transition != EV_DOWN) {
			owner.mark_target = -1;
		}
	}
}

void World::phase1_on_hit_landed(int attacker, int target, int move, bool is_melee, bool is_heavy_or_charge, uint64_t t) {
	if (!valid_actor(attacker) || !valid_actor(target) || move < 0 || move >= static_cast<int>(data_.moves.size())) {
		return;
	}
	ActorState &sa = state_.actors[attacker];
	ActorState &st = state_.actors[target];
	const ActorKindDef &kd = data_.kinds[sa.kind];
	const MoveDef &md = data_.moves[move];

	if (kd.equipment_class == "sword") {
		sa.innate_stacks = std::min(data_.rules.innate.max_stacks, sa.innate_stacks + 1);
		sa.innate_window_ticks = data_.rules.innate.window_ticks;
		// Heavy / Charged / Finisher / Skills apply Swordmaster bleed pressure.
		if (is_melee && (is_heavy_or_charge || detail::binds_move(kd, CMD_GUARD, move) ||
								   detail::binds_move(kd, CMD_SKILL_Q, move) ||
								   detail::binds_move(kd, CMD_SKILL_E, move) ||
								   detail::binds_move(kd, CMD_SKILL_R, move) || md.charge.enabled)) {
			st.bleed_ticks = kBleedDurationTicks;
			st.bleed_actor = attacker;
		}
	} else if (kd.equipment_class == "archer") {
		if (sa.mark_target >= 0 && sa.mark_target != target && !is_down(sa.mark_target)) {
			emit(detail::make_event(t, EV_MARK_END, attacker, sa.mark_target, -1, 0, 0, -1, MARK_REPLACED));
		}
		sa.mark_target = target;
		sa.innate_stacks = std::min(data_.rules.innate.max_stacks, sa.innate_stacks + 1);
		sa.innate_window_ticks = data_.rules.innate.window_ticks;
		if (!is_down(target)) {
			emit(detail::make_event(t, EV_MARK, attacker, target, -1, sa.innate_window_ticks));
		}
	} else if (kd.equipment_class == "wizard") {
		if (detail::binds_move(kd, CMD_LIGHT, move) && sa.innate_stacks > 0) {
			sa.mana = std::min(mana_max_of(attacker), sa.mana + Real(2));
		}
	}
}

void World::phase1_on_kill(int attacker, int target) {
	if (!valid_actor(attacker) || !valid_actor(target) || attacker == target || !relation(attacker, target).hits) {
		return;
	}
	ActorState &sa = state_.actors[attacker];
	if (sa.ko != 0 || is_down(attacker)) {
		return;
	}
	if (sa.perk_life_on_kill > 0 && sa.hp > 0) {
		sa.hp = std::min(sa.max_hp, sa.hp + sa.perk_life_on_kill);
	}
	if (has_mythic(sa, phase1::MYTHIC_RIFT_EXECUTIONER)) {
		sa.stamina = std::min(stamina_max_of(attacker), sa.stamina + Real(kRiftExecKillStamina));
		for (int m = 0; m < kMaxMoves; ++m) {
			if (sa.cooldown[m] > 0) {
				sa.cooldown[m] = std::max(0, sa.cooldown[m] - kRiftExecKillCdrTicks);
			}
		}
	}
}

} // namespace combat
