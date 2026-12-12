// Names, deterministic math and the checksum hash.
#include "combat/command.h"
#include "combat/events.h"
#include "combat/state.h"
#include "combat/types.h"
#include "combat/world.h"

#include <cmath>

namespace combat {

namespace {

const char *const kCommandNames[CMD_COUNT] = {
		"LIGHT",
		"GUARD",
		"GUARD_RELEASE",
		"SKILL_Q",
		"SKILL_E",
		"SKILL_R",
		"SKILL_SQ",
		"SKILL_SE",
		"SKILL_SR",
		"DODGE_LEFT",
		"DODGE_RIGHT",
		"DODGE_BACK",
		"DODGE_FORWARD",
		"BACKSTEP_SLASH",
		"JUMP",
		"LIGHT_HOLD",
		"LIGHT_RELEASE",
		"WALK_TOGGLE",
		"SPRINT_HOLD",
		"SPRINT_RELEASE",
		"LEAVE",
		"SKILL_RELEASE",
		"TONIC",
		"SPELL_1",
		"SPELL_2",
		"SPELL_3",
		"ROLL_LEFT",
		"ROLL_RIGHT",
		"ROLL_BACK",
		"ROLL_FORWARD",
		"JUMP_RELEASE",
};

const char *const kPhaseNames[PHASE_COUNT] = {
		"idle",
		"walk",
		"startup",
		"charge",
		"active",
		"recovery",
		"hitstun",
		"air",
		"down",
		"getup",
		"jump",
};

const char *const kEventNames[EV_COUNT] = {
		"move_start",
		"move_upgrade",
		"hit",
		"evade",
		"dodge_failed",
		"cooldown_blocked",
		"charge_level",
		"charge_release",
		"reaction_end",
		"land",
		"bounce",
		"ko",
		"forced_reaction",
		"move_cancel",
		"command_dropped",
		"jump",
		"jump_land",
		"respawn",
		"pack_woke",
		"leashed",
		"haul",
		"descent_end",
		"blocked",
		"parried",
		"guard_break",
		"heal",
		"phase",
		"hazard",
		"hazard_burst",
		"mana_blocked",
		"control_limit",
		"spawn",
		"despawn",
		"body",
		"spawn_refused",
		"item",
		"item_refused",
		"seam_channel",
		"seam_channel_end",
		"seam_open",
		"seam_shut",
		"seam_ready",
		"extract",
		"raid_end",
		"projectile",
		"projectile_end",
		"checkpoint",
		"down",
		"revive",
		"revive_end",
		"revived",
		"down_out",
		"storey",
		"search_open",
		"search_reveal",
		"search_close",
		"toll",
		"interact",
		"interact_end",
		"warded",
		"wake",
		"hold_done",
		"sigil_return",
		"sigil_pulse",
		"door",
		"ground_rescue",
		"passive",
		"gadget",
		"item_shatter",
		"seam_charge",
		"regen_tick",
		"regen_end",
		"execute",
		"execute_end",
		"mark",
		"mark_end",
};

const char *const kHitDetailNames[] = {"normal", "juggle", "armor", "down", "downed"};

const char *const kDropDetailNames[] = {"expired", "superseded", "empty", "full", "downed", "full_health", "busy"};

const char *const kLeashDetailNames[] = {"lost_sight", "radius"};

const char *const kDescentOutcomeNames[] = {"running", "cleared", "fell", "left"};

const char *const kSpawnRefusalNames[] = {"no_slot", "unknown_kind", "in_rock", "bad_team", "bad_room"};

const char *const kProjectileEndNames[] = {"rock", "ground", "expired", "actor"};

} // namespace

const char *command_name(int cmd) {
	return (cmd >= 0 && cmd < CMD_COUNT) ? kCommandNames[cmd] : "";
}

int command_from_name(std::string_view name) {
	if (name == "HEAVY") {
		return CMD_HEAVY;
	}
	if (name == "HEAVY_RELEASE") {
		return CMD_HEAVY_RELEASE;
	}
	for (int i = 0; i < CMD_COUNT; ++i) {
		if (name == kCommandNames[i]) {
			return i;
		}
	}
	return -1;
}

const char *drop_detail_name(int detail) {
	return (detail >= DROP_EXPIRED && detail <= DROP_BUSY) ? kDropDetailNames[detail] : "";
}

const char *regen_end_name(int detail) {
	static const char *const kNames[] = {"done", "downed", "replaced"}; // RegenEnd (SPEC-0002)
	return (detail >= REGEN_DONE && detail <= REGEN_REPLACED) ? kNames[detail] : "";
}

const char *leash_detail_name(int detail) {
	return (detail >= LEASH_LOST_SIGHT && detail <= LEASH_RADIUS) ? kLeashDetailNames[detail] : "";
}

const char *descent_outcome_name(int outcome) {
	return (outcome >= DESCENT_RUNNING && outcome <= DESCENT_LEFT) ? kDescentOutcomeNames[outcome] : "";
}

const char *spawn_refusal_name(int refusal) {
	return (refusal >= SPAWN_NO_SLOT && refusal <= SPAWN_BAD_ROOM) ? kSpawnRefusalNames[refusal] : "";
}

const char *projectile_end_name(int end) {
	return (end >= PROJ_END_ROCK && end <= PROJ_END_ACTOR) ? kProjectileEndNames[end] : "";
}

const char *phase_name(int phase) {
	return (phase >= 0 && phase < PHASE_COUNT) ? kPhaseNames[phase] : "";
}

const char *event_name(int type) {
	return (type >= 0 && type < EV_COUNT) ? kEventNames[type] : "";
}

const char *mark_end_name(int detail) {
	static constexpr const char *names[] = {"expired", "replaced", "target_down", "target_out"};
	return detail >= MARK_EXPIRED && detail <= MARK_TARGET_OUT ? names[detail] : "";
}

const char *hit_detail_name(int detail) {
	return (detail >= HIT_NORMAL && detail <= HIT_DOWNED) ? kHitDetailNames[detail] : "";
}

Real det_sin(Real x) {
	const Real two_pi = Real(6.28318530717958647692);
	const Real half_pi = Real(1.57079632679489661923);
	// Reduce to [-pi, pi], then fold to [-pi/2, pi/2] where the series is accurate.
	const Real k = std::floor(x / two_pi + Real(0.5));
	Real r = x - k * two_pi;
	if (r > half_pi) {
		r = kPi - r;
	} else if (r < -half_pi) {
		r = -kPi - r;
	}
	// Taylor series to r^11; truncation error < 6e-8 on [-pi/2, pi/2].
	const Real r2 = r * r;
	Real p = Real(-1.0 / 39916800.0);
	p = Real(1.0 / 362880.0) + r2 * p;
	p = Real(-1.0 / 5040.0) + r2 * p;
	p = Real(1.0 / 120.0) + r2 * p;
	p = Real(-1.0 / 6.0) + r2 * p;
	p = Real(1) + r2 * p;
	return r * p;
}

Real det_cos(Real x) {
	const Real two_pi = Real(6.28318530717958647692);
	const Real half_pi = Real(1.57079632679489661923);
	const Real k = std::floor(x / two_pi + Real(0.5));
	Real r = x - k * two_pi;
	// cos is even; fold |r| > pi/2 with cos(r) = -cos(pi - |r|).
	if (r < 0) {
		r = -r;
	}
	Real sign = Real(1);
	if (r > half_pi) {
		r = kPi - r;
		sign = Real(-1);
	}
	// Taylor series to r^12; exact at 0 so yaw 0 faces (0, -1) exactly.
	const Real r2 = r * r;
	Real p = Real(1.0 / 479001600.0);
	p = Real(-1.0 / 3628800.0) + r2 * p;
	p = Real(1.0 / 40320.0) + r2 * p;
	p = Real(-1.0 / 720.0) + r2 * p;
	p = Real(1.0 / 24.0) + r2 * p;
	p = Real(-0.5) + r2 * p;
	p = Real(1) + r2 * p;
	return sign * p;
}

Real det_atan2(Real y, Real x) {
	const Real half_pi = Real(1.57079632679489661923);
	const Real ax = x < 0 ? -x : x;
	const Real ay = y < 0 ? -y : y;
	if (ax == 0 && ay == 0) {
		return 0;
	}
	// atan on [0, 1] (Abramowitz and Stegun 4.4.47, error under 1e-5), folded out
	// to the octant, the half plane and the sign.
	const bool steep = ay > ax;
	const Real t = steep ? ax / ay : ay / ax;
	const Real t2 = t * t;
	Real p = Real(0.0208351);
	p = Real(-0.0851330) + t2 * p;
	p = Real(0.1801410) + t2 * p;
	p = Real(-0.3302995) + t2 * p;
	p = Real(0.9998660) + t2 * p;
	Real r = t * p;
	if (steep) {
		r = half_pi - r;
	}
	if (x < 0) {
		r = kPi - r;
	}
	return y < 0 ? -r : r;
}

uint64_t fnv1a(const void *data, size_t len, uint64_t seed) {
	const unsigned char *p = static_cast<const unsigned char *>(data);
	uint64_t h = seed;
	for (size_t i = 0; i < len; ++i) {
		h ^= p[i];
		h *= 1099511628211ULL;
	}
	return h;
}

const char *World::version() {
	return "0.2.0-m1b";
}

} // namespace combat
