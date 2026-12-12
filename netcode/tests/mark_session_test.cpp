// SPEC-0022 AC-11, AC-12, AC-14. Each client reads only its own signals from real hits.
#include "raid_rig.h"

#include "repo_dir.h"

#include <gtest/gtest.h>

namespace net {
namespace {

using namespace testrig;

void mark_roster(Roster &r) {
	r.level_file = "netcode/tests/fixtures/levels/raid_down.json";
	std::string err;
	ASSERT_TRUE(combat::read_text_file(repo_dir::repo() + "/" + r.level_file, r.level, err)) << err;
	r.players = {
		{"ranger", 1, 101, {}, combat::SpawnSpot{0, 3, 0}, "z_archer"},
		{"ally", 1, 202, {}, combat::SpawnSpot{5, 0, 0}},
		{"target", 2, 303, {}, combat::SpawnSpot{0, 0, 0}},
		{"rival", 2, 404, {}, combat::SpawnSpot{-5, 0, 0}},
	};
	r.director.clear();
}

LocalInput stand(uint64_t) { return LocalInput{}; }

void advance_to(Rig &rig, uint64_t tick) {
	rig.run_until_host_at(tick);
	rig.run_until_confirmed(tick);
	for (const auto &p : rig.players) {
		EXPECT_GE(p->session->confirmed_tick(), tick);
	}
}

void expect_view(const Player &viewer, bool marked, int target_slot, uint64_t expiry) {
	SCOPED_TRACE(viewer.session->local_actor());
	const auto &view = viewer.session->mark_view();
	EXPECT_EQ(view.marked, marked);
	for (int slot = 0; slot < combat::kMaxPlayers; ++slot) {
		EXPECT_EQ(view.expires[slot], slot == target_slot ? expiry : 0u) << "player slot " << slot;
		EXPECT_EQ(view.openings[slot], combat::OpeningWindow{}) << "player slot " << slot;
	}
}

TEST(MarkSession, JudgementSharesTheSameWindowOnlyWithViewersOnTheCastingTeamWhoSeeTheTarget) {
	Rig rig("0,0,0", [](Roster &r) {
		mark_roster(r);
		r.players[0].name = "sword";
		r.players[0].kind = "player";
	});
	rig.host.set_los_culling(true);
	Player &owner = rig.add(101, press_once(combat::CMD_SKILL_E, 90), 0);
	Player &ally = rig.add(202, stand, 3000);
	rig.add(303, stand, 6000);
	rig.add(404, stand, 9000);
	const auto &world = rig.host.world();
	const int judgement = world.data().find_move("zzz_sw_judgement");
	ASSERT_GE(judgement, 0);
	rig.on_advance = [&](size_t i) {
		// Check every frame on the target and its squadmate, even while they can see one another.
		if (i >= 2) {
			EXPECT_EQ(rig.players[i]->session->mark_view(), combat::MarkView{}) << "viewer " << i;
		}
	};
	advance_to(rig, 134); // After the slam, blast and pillars.
	uint64_t start = 0;
	for (const auto &e : owner.sink.final_events) {
		if (e.type == combat::EV_HIT && e.actor == 0 && e.other == 2 && e.move == judgement &&
				e.detail == combat::HIT_NORMAL && e.reaction >= 0) {
			start = e.tick;
		}
	}
	ASSERT_GT(start, 0u);
	ASSERT_GT(world.reaction_ticks_left(2), 0);
	ASSERT_TRUE(world.signal_sight(3, 2));
	const int slot = world.state().actors[2].player_slot;
	ASSERT_GE(slot, 0);
	ASSERT_LT(slot, combat::kMaxPlayers);
	const uint64_t expiry = world.tick() + world.reaction_ticks_left(2);
	combat::MarkView visible;
	visible.openings[slot] = {start, expiry};
	const auto check = [&](bool owner_sees, bool ally_sees) {
		SCOPED_TRACE(world.tick());
		EXPECT_EQ(owner.session->mark_view(), owner_sees ? visible : combat::MarkView{});
		EXPECT_EQ(ally.session->mark_view(), ally_sees ? visible : combat::MarkView{});
	};
	check(true, true);
	rig.host.set_vision_zones({}, {SmokeCloudZone{5, 0, 0, 1}});
	advance_to(rig, world.tick() + 3);
	check(true, false);
	const auto &pos = world.state().actors[0].pos;
	rig.host.set_vision_zones({}, {SmokeCloudZone{pos.x, 0, pos.z, 0.5f}});
	advance_to(rig, world.tick() + 3);
	check(false, true);
	rig.host.set_vision_zones({}, {});
	advance_to(rig, world.tick() + 3);
	check(true, true);
	advance_to(rig, expiry + 1);
	EXPECT_EQ(world.reaction_ticks_left(2), 0);
	check(false, false);
}

TEST(MarkSession, EachViewerLosesAndRecoversSightBeforeTheOriginalExpiry) {
	Rig rig("80", mark_roster);
	rig.host.set_los_culling(true);
	Player &ranger = rig.add(101, [](uint64_t tick) {
		LocalInput in;
		if (tick == 90) {
			in.commands = bit(combat::CMD_LIGHT);
			in.order.enabled = true;
			in.order.target = 2;
		}
		return in;
	}, 0);
	Player &ally = rig.add(202, stand, 3000);
	Player &target = rig.add(303, stand, 6000);
	Player &rival = rig.add(404, stand, 9000);
	advance_to(rig, 140);
	const auto &world = rig.host.world();
	const auto &owner = world.state().actors[0];
	ASSERT_EQ(owner.mark_target, 2);
	ASSERT_GT(owner.innate_window_ticks, 0);
	const int slot = world.state().actors[2].player_slot;
	ASSERT_GE(slot, 0);
	const uint64_t expiry = world.tick() + owner.innate_window_ticks;
	// In Solos even actors that share a roster team cannot share a mark.
	const auto clear = [](int, int) { return true; };
	EXPECT_EQ(combat::mark_view_for(world, 1, true, clear), combat::MarkView{});
	EXPECT_EQ(combat::mark_view_for(world, 0, true, clear).expires[slot], expiry);
	EXPECT_TRUE(combat::mark_view_for(world, 2, true, clear).marked);
	const auto check = [&](bool owner_sees, bool ally_sees) {
		SCOPED_TRACE(world.tick());
		expect_view(ranger, false, slot, owner_sees ? expiry : 0);
		expect_view(ally, false, slot, ally_sees ? expiry : 0);
		// The target receives an anonymous flag. Its squadmate receives nothing even in clear sight.
		expect_view(target, owner_sees, slot, 0);
		expect_view(rival, false, slot, 0);
	};
	check(true, true);

	// Only the ally's sight line crosses this cloud.
	rig.host.set_vision_zones({}, {SmokeCloudZone{3, 0, 0, 1}});
	advance_to(rig, 180);
	check(true, false);

	// The ally can see the target again. Blocking the Ranger also removes the target's flag.
	rig.host.set_vision_zones({}, {SmokeCloudZone{0, 0, 2, 1}});
	advance_to(rig, 220);
	check(false, true);

	rig.host.set_vision_zones({}, {});
	advance_to(rig, 260);
	check(true, true);
	advance_to(rig, expiry + 30);
	EXPECT_EQ(world.state().actors[0].mark_target, -1);
	check(false, false);
}

} // namespace
} // namespace net
