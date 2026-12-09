// A re-simulation's correction (#901, docs/architecture-online.md section 14), on the session rig (raid_rig.h): Bo
// dodges back while Ana stands still. Ana's prediction lacks the dodge until Bo's record reaches her; the advance it
// arrives in names Bo in corrections(), with where her last prediction drew him at its present less where the rebuild
// has him on that tick (the host's word on it). With nothing new arriving, corrections() is empty.
#include "raid_rig.h"

#include <gtest/gtest.h>

#include <cmath>
#include <map>

namespace net {
namespace {

using namespace testrig;

struct Drawn {
	uint64_t tick = 0;
	combat::Vec3 pos;
	double yaw = 0;
};

double yaw_of(const combat::ActorState &a) {
	return std::atan2(-static_cast<double>(a.face_x), -static_cast<double>(a.face_z));
}

TEST(Correction, AnotherPlayersLateDodgeIsTheDifferenceBetweenTwoPredictions) {
	constexpr uint64_t kT = 300; // past the director's spawn on tick 200
	Rig rig("80");
	rig.add(101, press_once(combat::CMD_LIGHT, 100000), 0);
	rig.add(202, press_once(combat::CMD_DODGE_BACK, kT), 7000);
	std::map<uint64_t, Drawn> host_bo; // the host's Bo, by tick
	rig.on_host_tick = [&](uint64_t tick) {
		const combat::ActorState &bo = rig.host.world().state().actors[1];
		host_bo[tick] = Drawn{tick, bo.pos, yaw_of(bo)};
	};
	struct Seen {
		Drawn drawn;   // Ana's last prediction's Bo, at its present
		Correction c;  // what the next advance named
	};
	std::vector<Seen> named;     // every advance that named Bo
	int quiet_advances = 0;      // advances in the quiet windows
	int quiet_with_any = 0;      // and those that named anyone
	bool named_ana = false;
	Drawn last;
	rig.on_advance = [&](size_t i) {
		if (i != 0) {
			return;
		}
		const ClientSession &s = *rig.players[0]->session;
		const uint64_t present = s.present_tick();
		const bool quiet = (present + 100 >= kT && present + 10 <= kT) || (present >= kT + 100 && present <= kT + 160);
		if (quiet && last.tick != 0) {
			++quiet_advances;
			quiet_with_any += s.corrections().empty() ? 0 : 1;
		}
		for (const Correction &c : s.corrections()) {
			named_ana = named_ana || c.actor == 0;
			if (c.actor == 1 && last.tick != 0) {
				named.push_back(Seen{last, c});
			}
		}
		const combat::ActorState &bo = s.world().state().actors[1];
		last = Drawn{s.world().tick(), bo.pos, yaw_of(bo)};
	};
	rig.run_until_host_at(kT + 170);

	EXPECT_GT(quiet_advances, 100);
	EXPECT_EQ(quiet_with_any, 0) << "nothing new arrived, nothing differs";
	EXPECT_FALSE(named_ana) << "Ana's own prediction never changes: she stands still and nothing reaches her";
	ASSERT_FALSE(named.empty()) << "the dodge's record reached Ana late and moved Bo";
	double largest_m = 0;
	for (const Seen &n : named) {
		const auto host = host_bo.find(n.drawn.tick);
		ASSERT_NE(host, host_bo.end()) << "tick " << n.drawn.tick;
		// The rebuild has the host's word on that tick: old minus new is the old drawing less the host's Bo.
		EXPECT_NEAR(n.c.dx, n.drawn.pos.x - host->second.pos.x, 1e-4) << "tick " << n.drawn.tick;
		EXPECT_NEAR(n.c.dy, n.drawn.pos.y - host->second.pos.y, 1e-4) << "tick " << n.drawn.tick;
		EXPECT_NEAR(n.c.dz, n.drawn.pos.z - host->second.pos.z, 1e-4) << "tick " << n.drawn.tick;
		EXPECT_NEAR(n.c.dyaw, std::remainder(n.drawn.yaw - host->second.yaw, 6.283185307179586), 1e-3)
				<< "tick " << n.drawn.tick;
		EXPECT_GE(n.drawn.tick, kT);
		largest_m = std::max(largest_m, std::hypot(double(n.c.dx), double(n.c.dz)));
	}
	EXPECT_GT(largest_m, 0.05) << "the blind window's dodge moved Bo more than 5 cm";
}

} // namespace
} // namespace net
