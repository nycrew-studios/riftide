// Monster drops online (#951, after #928): the snapshot, the state hash and the client's restore carry DropsState.
// In the session rig (raid_rig.h) at 80 ms on the test raid level with world seed 23, as raid_monster_loot.json: Ana
// KOs an elite (one light, hp_mult 0.01) whose body rolls the elite table, whose first line always lands one item in
// drop slot 0. She walks to the body and takes that slot twice. The first take goes out while her inputs are muted
// (Mute), so it reaches the host past late_max_ticks and the host drops its action: her predicted world took the
// item, and once the take's tick is confirmed the item is back in the body in her view, re-predicted from the
// confirmed DropsState. The second take lands. Cy, her squadmate, joins only after it: the join's snapshot holds the
// looted body, so its slot stays empty in Cy's worlds and is never rolled again. Every client's confirmed world equals
// the host's (State, RaidState, DownState and DropsState) byte for byte on every advance and matches its hash.
#include "raid_rig.h"

#include "combat/monster_drops.h"
#include "combat/raid.h"

#include <gtest/gtest.h>

namespace net {
namespace {

using namespace testrig;

constexpr uint64_t kSwing = 10;         // light_1 KOs the elite; its body rolls about 180 ticks later
constexpr uint64_t kWalkFrom = 400;     // Ana walks north to the body (raid_monster_loot.json's walk)
constexpr uint64_t kWalkTo = 440;
constexpr uint64_t kOpen = 450;         // #1010: the body opened; its slot 0 revealed on 485
constexpr uint64_t kRefusedTake = 500;  // muted: the host drops its action
constexpr uint64_t kMuteBefore = 12;    // Ana's inputs are muted while the host is within these ticks of the take
constexpr uint64_t kMuteAfter = 24;     // past late_max_ticks (6): the take arrives too late to keep its action
constexpr uint64_t kSettled = kRefusedTake + 40; // the refused take's tick confirmed: Ana's view holds the item again
constexpr uint64_t kTake = 600;         // the take that lands
constexpr uint64_t kJoinAfter = 660;    // Cy joins once the host is here
constexpr uint64_t kRunTo = 900;

// Ana (max_hp 100000: the fight never downs her) facing north, Cy her squadmate 3 m east; the director's elite 1.5 m
// north of Ana, facing her, awake on tick 5.
void drops_roster(Roster &r) {
	r.seed = 23;
	combat::Loadout tough;
	tough.max_hp = 100000;
	r.players.clear();
	r.players.push_back({"ana", 1, 101, tough, combat::SpawnSpot{0, -12, 0}});
	r.players.push_back({"cy", 1, 202, {}, combat::SpawnSpot{3, -12, 0}});
	r.director.clear();
	combat::ScriptWorldEntry elite;
	elite.tick = 5;
	elite.cmd.spawn.kind = "grunt_elite";
	elite.cmd.spawn.x = 0;
	elite.cmd.spawn.z = combat::Real(-13.5);
	elite.cmd.spawn.yaw_deg = 180;
	elite.cmd.spawn.hp_mult = combat::Real(0.01);
	r.director.push_back(elite);
}

LocalInput stand(uint64_t) { return LocalInput{}; }

// Body 0's drop slot 0, taken.
combat::RaidAction take_slot0() {
	combat::RaidAction take;
	take.op = combat::RAID_TAKE;
	take.place = combat::PLACE_BODY;
	take.index = 0;
	take.slot = 0;
	return take;
}

LocalInput ana_loots(uint64_t tick) {
	// Director's elite follows Ana, Cy and the three sleeping level spawns.
	LocalInput in = attack_once(5, kSwing)(tick);
	in.move_z = tick >= kWalkFrom && tick < kWalkTo ? combat::Real(-1) : combat::Real(0);
	if (tick == kOpen) {
		in.raid_action = take_slot0();
		in.raid_action->op = combat::RAID_OPEN; // #1010: slot 0 is revealed item_frames later, before either take
	}
	if (tick == kRefusedTake || tick == kTake) {
		in.raid_action = take_slot0();
	}
	return in;
}

// Between Ana's session and her route: drops what she sends unreliably (her inputs) while `muted` holds.
class Mute final : public Transport {
public:
	Mute(Transport &inner, std::function<bool()> muted) :
			inner_(inner), muted_(std::move(muted)) {}
	bool listen(uint16_t port) override { return inner_.listen(port); }
	PeerId connect(std::string_view host, uint16_t port) override { return inner_.connect(host, port); }
	void poll(std::vector<NetEvent> &events) override { inner_.poll(events); }
	bool send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) override {
		if (channel == kChannelUnreliable && muted_()) {
			++dropped;
			return true;
		}
		return inner_.send(peer, channel, bytes);
	}
	int rtt_ms(PeerId peer) const override { return inner_.rtt_ms(peer); }
	bool set_timeout_ms(PeerId peer, uint32_t ms) override { return inner_.set_timeout_ms(peer, ms); }
	void disconnect(PeerId peer) override { inner_.disconnect(peer); }
	const Clock &clock() const override { return inner_.clock(); }

	uint64_t dropped = 0;

private:
	Transport &inner_;
	std::function<bool()> muted_;
};

const combat::ItemRef &slot0(const combat::World &world) { return world.drops_state().bodies[0].items[0]; }

TEST(DropsOnline, ARefusedTakeComesBackAndALateJoinerSeesTheLootedBody) {
	Rig rig("80", drops_roster);
	Mute *mute = nullptr;
	Player &ana = rig.add(101, ana_loots, 0, {}, [&](Transport &route) {
		auto m = std::make_unique<Mute>(route, [&rig] {
			const uint64_t t = rig.host.world().tick();
			return t + kMuteBefore >= kRefusedTake && t <= kRefusedTake + kMuteAfter;
		});
		mute = m.get();
		return m;
	});
	int16_t rolled = -1;          // what the elite's body rolled into slot 0, on the host
	int16_t before_take = -1;     // slot 0 on the host the tick before the take that lands
	rig.on_host_tick = [&](uint64_t tick) {
		const combat::World &host = rig.host.world();
		rolled = rolled < 0 && host.drops_state().bodies[0].tick != 0 ? slot0(host).def : rolled;
		before_take = tick == kTake - 1 ? slot0(host).def : before_take;
	};
	uint64_t predicted_took = 0; // Ana's advances with the item gone in her view, not yet in the confirmed world
	uint64_t came_back = 0;      // and after the refused take's tick is confirmed, with it back in the body
	bool cy_first = true;
	uint64_t cy_first_confirmed = 0;
	uint64_t cy_checks = 0;
	rig.on_advance = [&](size_t i) {
		const ClientSession &s = *rig.players[i]->session;
		if (!s.ready()) {
			return;
		}
		const combat::World &confirmed = s.confirmed_world();
		const combat::World &predicted = s.world();
		if (i == 0) {
			if (s.confirmed_tick() < kRefusedTake && s.present_tick() > kRefusedTake && slot0(confirmed).def >= 0 &&
					slot0(predicted).def < 0) {
				++predicted_took;
			}
			if (s.confirmed_tick() >= kSettled && s.present_tick() < kTake) {
				++came_back;
				EXPECT_GE(slot0(confirmed).def, 0) << "tick " << s.confirmed_tick();
				EXPECT_EQ(slot0(predicted).def, slot0(confirmed).def) << "tick " << s.confirmed_tick();
			}
			return;
		}
		if (cy_first) { // the join's snapshot already holds the looted body
			cy_first = false;
			cy_first_confirmed = s.confirmed_tick();
			EXPECT_EQ(confirmed.drops_state().ever, 1);
		}
		++cy_checks;
		for (const combat::World *w : {&confirmed, &predicted}) {
			EXPECT_NE(w->drops_state().bodies[0].tick, 0) << "tick " << s.confirmed_tick();
			EXPECT_LT(slot0(*w).def, 0) << "tick " << s.confirmed_tick();
		}
	};
	// Cy's join waits out the load timeout: the host steps Ana, and Cy's actor stands.
	rig.run_until_host_at(kJoinAfter, 40000);
	ASSERT_GE(rolled, 0) << "the elite's body never rolled its first line";
	EXPECT_EQ(before_take, rolled) << "the refused take reached the host";
	EXPECT_LT(slot0(rig.host.world()).def, 0) << "the second take never landed";

	Player &cy = rig.add(202, stand, rig.clock.now_us());
	rig.run_until_host_at(kRunTo);
	rig.run_until_confirmed(kRunTo);

	ASSERT_NE(mute, nullptr);
	EXPECT_GT(mute->dropped, 0u);
	EXPECT_GT(predicted_took, 0u) << "Ana's view never took the item ahead of the host";
	EXPECT_GT(came_back, 20u);
	EXPECT_GT(cy_first_confirmed, kTake);
	EXPECT_GT(cy_checks, 100u);
	const combat::World &host = rig.host.world();
	EXPECT_EQ(host.raid_state().players[0].bag[1].def, rolled); // #1999: a take goes past bag 0
	for (const Player *p : {&ana, &cy}) {
		const ClientSession &s = *p->session;
		EXPECT_TRUE(s.ready());
		EXPECT_GE(s.confirmed_tick(), kRunTo);
		EXPECT_EQ(s.counters().mismatches, 0u) << s.local_actor();
		EXPECT_EQ(s.counters().resyncs, 0u) << s.local_actor();
		EXPECT_EQ(s.counters().snapshots, 1u) << s.local_actor(); // the join's
		EXPECT_GE(s.counters().last_match_tick, kTake) << s.local_actor();
		EXPECT_TRUE(s.log().empty()) << s.local_actor();
	}
	EXPECT_EQ(rig.differ, 0u);
	EXPECT_GT(rig.compared, 2u * (kRunTo - kJoinAfter) * 9 / 10);
}

} // namespace
} // namespace net
