// Phase 1 Epic 12 Tactical Belt MOBA Gadgets: Vision Flares, Smoke Vials, and Stims.
#include "combat/gadgets.h"

#include "combat/defs.h"
#include "combat/events.h"
#include "combat/state.h"
#include "combat/stacks.h"
#include "combat/world.h"
#include "internal.h"

#include <algorithm>
#include <cmath>

namespace combat {

using detail::make_event;

bool segment_hits_circle_xz(Real x0, Real z0, Real x1, Real z1, Real cx, Real cz, Real r, Real &t_enter) {
	const Real dx = x1 - x0;
	const Real dz = z1 - z0;
	const Real fx = x0 - cx;
	const Real fz = z0 - cz;
	const Real r2 = r * r;
	// Already starts inside circle.
	if (fx * fx + fz * fz <= r2) {
		t_enter = 0;
		return true;
	}
	const Real a = dx * dx + dz * dz;
	if (a <= Real(1e-9)) {
		return false;
	}
	const Real b = Real(2.0) * (fx * dx + fz * dz);
	const Real c = fx * fx + fz * fz - r2;
	const Real disc = b * b - Real(4.0) * a * c;
	if (disc < 0) {
		return false;
	}
	const Real sq = std::sqrt(disc);
	const Real t0 = (-b - sq) / (Real(2.0) * a);
	const Real t1 = (-b + sq) / (Real(2.0) * a);
	if (t1 < 0 || t0 > 1) {
		return false;
	}
	t_enter = std::clamp(t0, Real(0), Real(1));
	return true;
}

void World::step_gadgets(uint64_t /*t*/) {
	if (raid_.gadgets_ever == 0) {
		return;
	}
	for (int i = 0; i < kMaxGadgets; ++i) {
		GadgetZone &g = raid_.gadgets[i];
		if (g.active == 0) {
			continue;
		}
		if (g.ticks_left > 0) {
			--g.ticks_left;
		}
		if (g.ticks_left <= 0) {
			g = GadgetZone{};
		}
	}
}

bool World::in_smoke_cloud(Real x, Real y, Real z) const {
	if (raid_.gadgets_ever == 0) {
		return false;
	}
	for (int i = 0; i < kMaxGadgets; ++i) {
		const GadgetZone &g = raid_.gadgets[i];
		if (g.active == 0 || g.kind != GADGET_SMOKE_VIAL) {
			continue;
		}
		if (y < g.y - Real(0.5) || y > g.y + kSmokeCylinderHeightM) {
			continue;
		}
		const Real dx = x - g.x;
		const Real dz = z - g.z;
		if (dx * dx + dz * dz <= g.radius * g.radius) {
			return true;
		}
	}
	return false;
}

bool World::sight_clear_with_gadgets(
		Real x0, Real y0, Real z0, Real x1, Real y1, Real z1, Real r, Vec3 &blocked) const {
	if (!line_clear(x0, y0, z0, x1, y1, z1, r, blocked)) {
		return false;
	}
	if (raid_.gadgets_ever == 0) {
		return true;
	}
	Real best_t = Real(2.0);
	for (int i = 0; i < kMaxGadgets; ++i) {
		const GadgetZone &g = raid_.gadgets[i];
		if (g.active == 0 || g.kind != GADGET_SMOKE_VIAL) {
			continue;
		}
		// Reject if both endpoints are completely above or below the smoke cylinder.
		const Real y_lo = g.y - Real(0.5);
		const Real y_hi = g.y + kSmokeCylinderHeightM;
		if ((y0 < y_lo && y1 < y_lo) || (y0 > y_hi && y1 > y_hi)) {
			continue;
		}
		Real t_hit = 0;
		if (segment_hits_circle_xz(x0, z0, x1, z1, g.x, g.z, g.radius + r, t_hit)) {
			const Real y_at = y0 + (y1 - y0) * t_hit;
			if (y_at >= y_lo && y_at <= y_hi && t_hit < best_t) {
				best_t = t_hit;
			}
		}
	}
	if (best_t <= Real(1.0)) {
		blocked = Vec3{
				x0 + (x1 - x0) * best_t,
				y0 + (y1 - y0) * best_t,
				z0 + (z1 - z0) * best_t,
		};
		return false;
	}
	return true;
}

bool World::actor_revealed_by_flare(int observer_team, int target_actor) const {
	if (raid_.gadgets_ever == 0 || target_actor < 0 || target_actor >= state_.actor_count) {
		return false;
	}
	const ActorState &ts = state_.actors[target_actor];
	if (ts.active == 0 || ts.ko != 0 || hidden(target_actor)) {
		return false;
	}
	Vec3 tmp;
	for (int i = 0; i < kMaxGadgets; ++i) {
		const GadgetZone &g = raid_.gadgets[i];
		if (g.active == 0 || g.kind != GADGET_VISION_FLARE) {
			continue;
		}
		if (observer_team > 0 && g.owner_team != observer_team) {
			continue;
		}
		const Real dx = ts.pos.x - g.x;
		const Real dz = ts.pos.z - g.z;
		if (dx * dx + dz * dz > g.radius * g.radius) {
			continue;
		}
		// Vision Flare reveals when unobstructed by solid terrain walls (ignores Smoke!).
		if (line_clear(g.x, g.y + Real(0.9), g.z, ts.pos.x, ts.pos.y + Real(0.9), ts.pos.z, Real(0.05), tmp)) {
			return true;
		}
	}
	return false;
}

void World::raid_use_utility(int actor, const RaidAction &a, uint64_t t) {
	if (actor < 0 || actor >= state_.actor_count || !raid_data_.ready) {
		return;
	}
	ActorState &s = state_.actors[actor];
	if (s.active == 0 || s.ko != 0 || is_down(actor)) {
		return;
	}
	const int pslot = s.player_slot;
	if (pslot < 0 || pslot >= kMaxPlayers) {
		return;
	}
	if (s.utility_cd_ticks > 0) {
		emit(make_event(t, EV_ITEM_REFUSED, actor, -1, -1, RAID_USE_UTILITY, -1, -1, REFUSE_BUSY));
		return;
	}
	// Accept utility belt index 0..3 or WORN_UTILITY..WORN_UTILITY_4 (5..8).
	int worn_idx = -1;
	int belt_idx = -1;
	if (a.index >= 0 && a.index < 4) {
		belt_idx = a.index;
		worn_idx = WORN_UTILITY + a.index;
	} else if (a.index >= WORN_UTILITY && a.index < WORN_SLOT_COUNT) {
		worn_idx = a.index;
		belt_idx = a.index - WORN_UTILITY;
	}
	if (worn_idx < WORN_UTILITY || worn_idx >= WORN_SLOT_COUNT) {
		return;
	}
	RaidPlayerState &ps = raid_.players[pslot];
	ItemRef &slot = ps.worn[worn_idx];
	if (slot.def < 0 || static_cast<size_t>(slot.def) >= raid_data_.items.items.size()) {
		// SPEC-0017 §4: an empty belt slot is refused EMPTY (value2 -1: no item); an event only, no state change.
		// The client pins it to the belt tile it pressed (its own press memo).
		emit(make_event(t, EV_ITEM_REFUSED, actor, -1, -1, RAID_USE_UTILITY, -1, -1, REFUSE_EMPTY));
		return;
	}
	const ItemDef &def = raid_data_.items.items[slot.def];
	int gkind = def.gadget_kind;
	if (gkind == GADGET_NONE) {
		if (def.kind == ITEM_POTION && def.heal > 0) {
			gkind = GADGET_HEAL_POTION;
		} else {
			return;
		}
	}

	// Refuse healing potion at full HP (mirrors belt_heal_full).
	if (gkind == GADGET_HEAL_POTION && s.hp >= s.max_hp) { // SPEC-0017: its own reason, not REFUSE_BUSY
		emit(make_event(t, EV_ITEM_REFUSED, actor, -1, -1, RAID_USE_UTILITY, slot.def, -1, REFUSE_FULL_HEALTH));
		return;
	}

	// SPEC-0002 AC-6, one heal path: a potion starts the drink (drink_tonic, the TONIC key's move) as the belt key
	// does, buffered for the next tick. Nothing is taken here: the drink's heal frame drinks a potion off the belt
	// (World::heal, drink_potions), and a drink a hit or a cancel ends before it keeps the potion (AC-2).
	if (gkind == GADGET_HEAL_POTION) {
		if (effective_binding(actor, CMD_TONIC).moves.empty()) {
			emit(make_event(t, EV_ITEM_REFUSED, actor, -1, -1, RAID_USE_UTILITY, slot.def, -1, REFUSE_BUSY));
			return;
		}
		buffer_push(actor, CMD_TONIC, data_.kinds[s.kind].buffer_frames, t);
		return;
	}

	const int used_def = slot.def;
	take_one(slot);
	if (belt_idx >= 0 && belt_idx < kBeltSlots) {
		s.belt[belt_idx] = (slot.def >= 0) ? item_count(slot) : 0;
	}
	s.utility_cd_ticks = def.cooldown_ticks > 0 ? def.cooldown_ticks : kDefaultGadgetCooldownTicks;

	if (gkind == GADGET_HASTE_STIM) {
		const Real smax = stamina_max_of(actor);
		s.stamina = std::min(smax, s.stamina + Real(kHasteStimStaminaRestore));
		s.stim_haste_ticks = std::max(s.stim_haste_ticks, kHasteStimDurationTicks);
		Event e{};
		e.tick = t;
		e.type = EV_GADGET;
		e.actor = actor;
		e.value = GADGET_HASTE_STIM;
		e.value2 = used_def;
		e.detail = kHasteStimDurationTicks;
		e.x = static_cast<float>(s.pos.x);
		e.z = static_cast<float>(s.pos.z);
		emit(e);
		raid_stats(actor);
		return;
	}

	// Thrown Vision Flare or Smoke Vial: trace unobstructed throw path along facing vector.
	const Real radius = def.gadget_radius_cm > 0
			? Real(def.gadget_radius_cm) / Real(100.0)
			: (gkind == GADGET_VISION_FLARE ? kDefaultFlareRadiusM : kDefaultSmokeRadiusM);
	const int32_t duration = def.gadget_duration_ticks > 0
			? def.gadget_duration_ticks
			: (gkind == GADGET_VISION_FLARE ? kDefaultFlareDurationTicks : kDefaultSmokeDurationTicks);
	const Real throw_dist = (a.count > 0) ? std::clamp(Real(a.count) / Real(100.0), Real(0.5), kDefaultGadgetThrowDistM)
										  : kDefaultGadgetThrowDistM;
	const Real sx = s.pos.x;
	const Real sy = s.pos.y + Real(1.1);
	const Real sz = s.pos.z;
	Real tx = sx + s.face_x * throw_dist;
	Real tz = sz + s.face_z * throw_dist;
	Vec3 blocked;
	if (!line_clear(sx, sy, sz, tx, sy, tz, Real(0.2), blocked)) {
		tx = blocked.x - s.face_x * Real(0.25);
		tz = blocked.z - s.face_z * Real(0.25);
	}
	const Real ty = ground_at(tx, tz);

	// Allocate GadgetZone slot (free slot, or shortest remaining lifetime slot).
	int best_slot = 0;
	int best_ticks = raid_.gadgets[0].ticks_left;
	for (int i = 0; i < kMaxGadgets; ++i) {
		if (raid_.gadgets[i].active == 0) {
			best_slot = i;
			break;
		}
		if (raid_.gadgets[i].ticks_left < best_ticks) {
			best_ticks = raid_.gadgets[i].ticks_left;
			best_slot = i;
		}
	}
	GadgetZone &gz = raid_.gadgets[best_slot];
	gz.active = 1;
	gz.kind = gkind;
	gz.owner_actor = actor;
	gz.owner_team = s.team;
	gz.x = tx;
	gz.y = ty;
	gz.z = tz;
	gz.radius = radius;
	gz.ticks_left = duration;
	gz.ticks_total = duration;
	raid_.gadgets_ever = 1;

	Event e{};
	e.tick = t;
	e.type = EV_GADGET;
	e.actor = actor;
	e.value = gkind;
	e.value2 = best_slot;
	e.detail = duration;
	e.x = static_cast<float>(tx);
	e.z = static_cast<float>(tz);
	emit(e);
	raid_stats(actor);
}

} // namespace combat
