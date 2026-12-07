#include "combat/world.h"

#include <gtest/gtest.h>

#include <cmath>

using combat::State;
using combat::World;

TEST(World, StepAdvancesTick) {
	World w;
	EXPECT_EQ(w.state().tick, 0u);
	for (int i = 0; i < 60; ++i) {
		w.step();
	}
	EXPECT_EQ(w.state().tick, 60u);
}

TEST(World, ChecksumIsDeterministic) {
	World a, b;
	for (int i = 0; i < 1000; ++i) {
		a.step();
		b.step();
	}
	EXPECT_EQ(a.checksum(), b.checksum());
	b.step();
	EXPECT_NE(a.checksum(), b.checksum());
}

TEST(World, SnapshotRestoreRoundTrips) {
	World w;
	for (int i = 0; i < 10; ++i) {
		w.step();
	}
	State snap = w.snapshot();
	uint64_t before = w.checksum();
	for (int i = 0; i < 5; ++i) {
		w.step();
	}
	EXPECT_NE(w.checksum(), before);
	w.restore(snap);
	EXPECT_EQ(w.checksum(), before);
	EXPECT_EQ(w.state().tick, 10u);
}

TEST(Fnv1a, KnownVector) {
	// FNV-1a 64 of "a" is 0xaf63dc4c8601ec8c.
	EXPECT_EQ(combat::fnv1a("a", 1), 0xaf63dc4c8601ec8cULL);
}

TEST(DetMath, MatchesLibmClosely) {
	for (int i = -2000; i <= 2000; ++i) {
		const float x = static_cast<float>(i) * 0.005f;
		EXPECT_NEAR(combat::det_sin(x), std::sin(static_cast<double>(x)), 2e-6) << x;
		EXPECT_NEAR(combat::det_cos(x), std::cos(static_cast<double>(x)), 2e-6) << x;
	}
}

TEST(DetMath, ExactAtZeroSoYawZeroFacesMinusZ) {
	EXPECT_EQ(combat::det_cos(0.0f), 1.0f);
	EXPECT_EQ(combat::det_sin(0.0f), 0.0f);
}
