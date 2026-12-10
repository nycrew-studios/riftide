// Phase 1 Epic 12 Tactical Belt MOBA Gadgets: Vision Flares (Fog-of-War reveal) & Smoke Vials (LOS occlusion).
#pragma once

#include "combat/raid.h"
#include "combat/types.h"

namespace combat {

constexpr Real kDefaultFlareRadiusM = Real(9.0);
constexpr int32_t kDefaultFlareDurationTicks = 600; // 10.0s @ 60Hz
constexpr Real kDefaultSmokeRadiusM = Real(5.0);
constexpr Real kSmokeCylinderHeightM = Real(3.5);
constexpr int32_t kDefaultSmokeDurationTicks = 480; // 8.0s @ 60Hz
constexpr Real kDefaultGadgetThrowDistM = Real(7.0);
constexpr int32_t kDefaultGadgetCooldownTicks = 60; // 1.0s @ 60Hz
constexpr int32_t kHasteStimDurationTicks = 240;    // 4.0s speed/stamina surge
constexpr int32_t kHasteStimStaminaRestore = 35;

// Deterministic XZ segment vs circle test: returns true if segment p0->p1 intersects circle (cx, cz, r),
// outputting t_enter in [0, 1] for the earliest contact point.
bool segment_hits_circle_xz(Real x0, Real z0, Real x1, Real z1, Real cx, Real cz, Real r, Real &t_enter);

} // namespace combat
