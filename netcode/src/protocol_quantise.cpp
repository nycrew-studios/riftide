// The input record's quantiser (#676; apart from protocol.cpp since #1067): see net/protocol.h, section 3 of
// docs/architecture-online.md.
#include "net/protocol.h"

#include <algorithm>
#include <cmath>

namespace net {

namespace {

using combat::Real;

// The one rounding helper of the quantiser: v to the nearest integer in [lo, hi]; 0 for a value that is not finite.
int64_t round_clamped(double v, int64_t lo, int64_t hi) {
	if (!std::isfinite(v)) {
		return 0;
	}
	return std::clamp<int64_t>(std::llround(std::clamp<double>(v, double(lo), double(hi))), lo, hi);
}

constexpr double kTau = 6.283185307179586476925;
constexpr int kYawSteps = 65536;
constexpr Real kYawStepRad = Real(kTau / kYawSteps); // a power-of-two division: exact before the narrowing

uint16_t yaw_steps(Real yaw) {
	const double turns = std::isfinite(double(yaw)) ? std::remainder(double(yaw), kTau) / kTau : 0;
	return static_cast<uint16_t>(round_clamped(turns * kYawSteps, -kYawSteps, kYawSteps) & 0xFFFF);
}

} // namespace

void quantise(InputRecord &r, Real move_x, Real move_z, Real yaw, Real pitch, Real aim_yaw, bool has_aim_yaw) {
	r.move_x = static_cast<int8_t>(round_clamped(double(move_x) * kMoveSteps, -kMoveSteps, kMoveSteps));
	r.move_z = static_cast<int8_t>(round_clamped(double(move_z) * kMoveSteps, -kMoveSteps, kMoveSteps));
	r.yaw = yaw_steps(yaw);
	r.has_aim_yaw = has_aim_yaw && yaw_steps(aim_yaw) != r.yaw; // #1067: one along the yaw is the same as none
	r.aim_yaw = r.has_aim_yaw ? yaw_steps(aim_yaw) : 0;
	r.pitch = static_cast<int16_t>(
			round_clamped(double(pitch) / double(combat::kMaxPitch) * kPitchSteps, -kPitchSteps, kPitchSteps));
}

InputValues dequantise(const InputRecord &r) {
	InputValues v;
	v.move_x = Real(r.move_x) / Real(kMoveSteps);
	v.move_z = Real(r.move_z) / Real(kMoveSteps);
	v.yaw = Real(static_cast<int16_t>(r.yaw)) * kYawStepRad;
	v.pitch = Real(r.pitch) * combat::kMaxPitch / Real(kPitchSteps);
	v.has_aim_yaw = r.has_aim_yaw;
	v.aim_yaw = Real(static_cast<int16_t>(r.aim_yaw)) * kYawStepRad;
	return v;
}

} // namespace net
