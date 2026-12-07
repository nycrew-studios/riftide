// Full-state snapshot, restore and checksum.
#include "test_util.h"

#include <cstring>

using namespace combat;
using namespace combat::test;

namespace {

void run_ticks(World &w, const Script &s, uint64_t until) {
	while (w.tick() < until) {
		apply_script_tick(w, s, w.tick() + 1);
		w.step();
		w.drain_events();
	}
}

} // namespace

TEST(Snapshot, RoundTripMidCombatReplaysIdentically) {
	const Script s = load_script("m1b_combo.json");
	World w = make_world();
	run_ticks(w, s, 240); // mid grounded combo (New World SwS): reacting dummy, active combat state
	ASSERT_NE(actor(w, D).react_phase, RP_NONE);
	const State snap = w.snapshot();
	const uint64_t at_snap = w.checksum();
	run_ticks(w, s, 400);
	const uint64_t later = w.checksum();
	w.restore(snap);
	EXPECT_EQ(w.checksum(), at_snap);
	EXPECT_EQ(w.tick(), 240u);
	run_ticks(w, s, 400);
	EXPECT_EQ(w.checksum(), later);
}

TEST(Snapshot, RestoresIntoAFreshWorldAsBytes) {
	const Script s = load_script("m1b_combo.json");
	World a = make_world();
	run_ticks(a, s, 260);
	// What the GDExtension does: copy State into a byte array and back.
	std::vector<unsigned char> bytes(sizeof(State));
	const State snap = a.snapshot();
	std::memcpy(bytes.data(), &snap, sizeof(State));

	World b = make_world({}); // same data, no actors yet
	State restored;
	std::memcpy(&restored, bytes.data(), sizeof(State));
	b.restore(restored);
	EXPECT_EQ(b.checksum(), a.checksum());
	run_ticks(a, s, 700);
	run_ticks(b, s, 700);
	EXPECT_EQ(b.checksum(), a.checksum());
}

TEST(Snapshot, ChecksumSeesEveryActorAndField) {
	World w = make_world();
	const uint64_t base = w.checksum();
	State s = w.snapshot();
	s.actors[D].stats.max_combo = 1;
	w.restore(s);
	EXPECT_NE(w.checksum(), base);
	s = w.snapshot();
	s.actors[D].stats.max_combo = 0;
	s.actors[P].buffer[kBufferSlots - 1].frames_left = 1;
	w.restore(s);
	EXPECT_NE(w.checksum(), base);
	s.actors[P].buffer[kBufferSlots - 1].frames_left = 0;
	w.restore(s);
	EXPECT_EQ(w.checksum(), base);
}

TEST(Snapshot, PendingInputsReplayAfterARollback) {
	// Inputs are stored per tick outside State, so restoring to an earlier tick
	// and stepping again re-applies them (the rollback re-simulation path).
	World w = make_world();
	face_off(w, 1.2f);
	const State snap = w.snapshot();
	for (uint64_t t = 1; t <= 20; ++t) {
		w.set_move_input(P, t, 0, 0, 0);
	}
	w.push_command(P, 3, CMD_LIGHT);
	w.push_command(P, 12, CMD_LIGHT);
	steps(w, 20);
	const uint64_t expect = w.checksum();
	w.restore(snap);
	steps(w, 20);
	EXPECT_EQ(w.checksum(), expect);
}
