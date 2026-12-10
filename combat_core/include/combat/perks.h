// Phase 1 Epic 12 deterministic core perks, Mythic passives, rarity scaling, and innate class passives.
// All perk stacking caps match frozen combat_core/include/combat/phase1_contract.h.
#pragma once

#include "combat/phase1_contract.h"
#include "combat/raid.h"

#include <cstdint>

namespace combat {

struct ActorState;

// Aggregated deterministic stats derived from equipped gear (weapon + 4 universal armor slots).
struct PerkTotals {
	int32_t max_health = 0;               // Perk 1: flat HP
	int32_t armor_rating = 0;             // Perk 2: additive armor rating (hundredths)
	int32_t move_speed_permille = 0;      // Perk 3: capped at phase1::kMaxMoveSpeedPerkPermille (80)
	int32_t stamina_max = 0;              // Perk 4: additive stamina max
	int32_t stamina_regen_centi = 0;      // Perk 5: additive stamina regen (hundredths/s)
	int32_t skill_cdr_permille = 0;       // Perk 6: skill/ability cooldown reduction (permille, capped <= 300)
	int32_t light_attack_permille = 0;    // Perk 7: light attack damage bonus (permille, capped <= 250)
	int32_t heavy_attack_permille = 0;    // Perk 8: heavy attack damage bonus (permille, capped <= 300)
	int32_t life_on_kill = 0;             // Perk 9: flat HP healed on KO/kill
	int32_t post_dodge_speed_permille = 0;// Perk 10: capped at phase1::kMaxPostDodgeSpeedPermille (120)
	int32_t mythic_mask = 0;              // bitmask of active MythicPassiveId (1<<1, 1<<2, 1<<3)
	int32_t rarity_weapon_permille = 1000;// rarity_base_permille(effective_rarity) of equipped weapon
	int32_t rarity_armor_permille = 1000; // average rarity multiplier of equipped armor pieces
};

// Maximum per-character stacking limits for non-mobility perks (prevent runaway stacking).
constexpr int32_t kMaxCdrPerkPermille = 300;
constexpr int32_t kMaxLightDmgPerkPermille = 250;
constexpr int32_t kMaxHeavyDmgPerkPermille = 300;

// Mythic tuning constants (60 Hz ticks).
constexpr int32_t kSpellbladeWindowTicks = 240;     // 4.0s empowered window after casting Q/E/R/Shift
constexpr int32_t kSpellbladeCooldownTicks = 90;    // 1.5s internal cooldown after consuming Spellblade strike
constexpr int32_t kSpellbladeBonusPermille = 250;   // +25% bonus strike damage
constexpr int32_t kPhantomStepDurationTicks = 45;   // 0.75s spectral evasion window on dodge/mobility
constexpr int32_t kPhantomStepStealthCutoff = 15;   // bot targeting lost while phantom_step_ticks > 15 (unless Flare reveals)
constexpr int32_t kPhantomStepDrPermille = 750;     // 25% damage reduction during initial phase window
constexpr int32_t kPhantomStepSpeedPermille = 80;   // +8% spectral burst haste during Phantom Step
constexpr int32_t kRiftExecThresholdPermille = 400; // triggers at <= 40% target HP
constexpr int32_t kRiftExecBonusPermille = 250;     // +25% execution damage
constexpr int32_t kRiftExecKillStamina = 15;        // +15 stamina restored on KO
constexpr int32_t kRiftExecKillCdrTicks = 90;       // -1.5s trimmed from active cooldowns on KO

// Innate passive constants (60 Hz ticks).
constexpr int32_t kInnateMaxStacks = 3;
constexpr int32_t kInnateWindowTicks = 240;         // 4.0s window
constexpr int32_t kBleedDurationTicks = 180;        // 3.0s bleed (Swordmaster innate)
constexpr int32_t kBleedIntervalTicks = 30;         // ticks every 0.5s
constexpr int32_t kBleedDamagePerTick = 3;          // 18 total bleed dmg over 3s

// Returns 1..5 canonical rarity for an item instance, falling back to ItemDef defaults.
int32_t item_effective_rarity(const ItemRef &ref, const ItemDef &def);

// Returns deterministic bonus magnitude for CorePerkId `perk_id` (1..10) at canonical rarity (1..5).
int32_t perk_magnitude_for_rarity(int32_t perk_id, int32_t rarity_1_to_5);

// Initializes ItemRef Phase 1 metadata (rarity, lives, mythic passive, and optional rolled perks) from ItemDef.
void init_item_metadata(const ItemDef &def, ItemRef &ref, uint32_t *rng = nullptr);

// Evaluates equipped gear across WORN_WEAPON..WORN_FEET, summing all active perks with strict caps.
PerkTotals compute_worn_perk_totals(const ItemsDef &items, const ItemRef *worn, int worn_count);

// Writes computed PerkTotals into ActorState's runtime perk/mythic fields.
void apply_perk_totals_to_actor(const PerkTotals &totals, ActorState &actor);

// Helpers queried by hits, projectiles, cooldowns, and movement.
bool has_mythic(const ActorState &actor, phase1::MythicPassiveId id);

} // namespace combat
