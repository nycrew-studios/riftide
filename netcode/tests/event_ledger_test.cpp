// The event ledger (#680): direct tests that feed it frames by hand, and the raid rig (raid_rig.h: a host and two
// sessions in virtual time at profile 80) with a ledger behind each session. Each hit plays once over the ~8
// re-simulations of its tick, another player's hit arrives late, a dodge the swinger could not see retracts the hit,
// a player's KO waits for its tick to be confirmed, and over 1,800 ticks what each client keeps is what the host did.
#include "net/event_ledger.h"

#include "raid_rig.h"

#include "combat/state.h"
#include "repo_dir.h"

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include <algorithm>
#include <map>
#include <memory>
#include <tuple>

namespace net {
namespace {

using namespace testrig;

EventConfig event_config() {
	EventConfig config;
	std::string err;
	EXPECT_TRUE(load_event_config((repo_dir::poses() + "/net.json"), config, err)) << err;
	return config;
}

combat::Event make_event(int type, uint64_t tick, int actor, int other = -1, int move = -1) {
	combat::Event e;
	e.type = type;
	e.tick = tick;
	e.actor = actor;
	e.other = other;
	e.move = move;
	return e;
}

// A ledger fed by hand. Actor 1 is a player, the rest are not.
struct Feed {
	Feed() { state->actors[1].player_slot = 1; }

	std::vector<DeliveredEvent> advance(const std::vector<combat::Event> &confirmed,
			const std::vector<combat::Event> &predicted, uint64_t confirmed_tick, uint64_t present_tick) {
		ledger.deliver(SinkFrame{confirmed, predicted, confirmed_tick, present_tick, *state});
		std::vector<DeliveredEvent> out = ledger.drain();
		all.insert(all.end(), out.begin(), out.end());
		return out;
	}

	std::unique_ptr<combat::State> state = std::make_unique<combat::State>();
	EventLedger ledger{event_config()};
	std::vector<DeliveredEvent> all;
};

constexpr int kMove = 7;

TEST(EventLedger, NetJsonHoldsTheMatchWindowAndThePolicyTable) {
	const EventConfig c = event_config();
	EXPECT_EQ(c.match_ticks, 3u);
	EXPECT_EQ(c.player_ko, EventPolicy::kConfirmed);
	EXPECT_EQ(c.policy[combat::EV_KO], EventPolicy::kPredict); // a monster's
	for (int type : {combat::EV_BODY, combat::EV_ITEM, combat::EV_ITEM_REFUSED, combat::EV_EXTRACT,
				 combat::EV_SEAM_OPEN, combat::EV_SEAM_SHUT, combat::EV_SEAM_READY, combat::EV_RAID_END,
				 combat::EV_SPAWN, combat::EV_DESPAWN}) {
		EXPECT_EQ(c.policy[type], EventPolicy::kConfirmed) << combat::event_name(type);
	}
	for (int type : {combat::EV_HIT, combat::EV_EVADE, combat::EV_BLOCKED, combat::EV_PARRIED, combat::EV_MOVE_START}) {
		EXPECT_EQ(c.policy[type], EventPolicy::kPredict) << combat::event_name(type);
	}
	EventConfig out;
	std::string err;
	EXPECT_FALSE(parse_event_config(R"({"event_match_ticks": 3, "event_policy": {"hit": "predict"}})", out, err));
	EXPECT_FALSE(parse_event_config(
			R"({"event_match_ticks": 3, "event_policy": {"default": "predict", "hitt": "confirmed"}})", out, err));
	EXPECT_NE(err.find("hitt"), std::string::npos);
	EXPECT_FALSE(parse_event_config(
			R"({"event_match_ticks": 3, "event_policy": {"default": "predict", "hit": "later"}})", out, err));
	EXPECT_FALSE(parse_event_config(R"({"event_match_ticks": -1, "event_policy": {"default": "predict"}})", out, err));
	EXPECT_TRUE(parse_event_config(R"({"event_match_ticks": 0, "event_policy": {"default": "confirmed"}})", out, err));
	EXPECT_EQ(out.policy[combat::EV_HIT], EventPolicy::kConfirmed);
}

namespace {

void event_ledger_a_hit_re_emitted_every_advance_is_delivered_once_and_then_is_final() {
	Feed f;
	const combat::Event hit = make_event(combat::EV_HIT, 100, 0, 1, kMove);
	for (uint64_t present = 100; present < 108; ++present) {
		f.advance({}, {hit}, present - 8, present);
	}
	EXPECT_EQ(f.ledger.entries(), 1u);
	f.advance({hit}, {}, 100, 108);
	for (uint64_t c = 101; c < 120; ++c) {
		f.advance({}, {}, c, c + 8);
	}
	ASSERT_EQ(f.all.size(), 1u);
	EXPECT_EQ(f.all[0].id, 1u);
	EXPECT_EQ(f.all[0].late, 0u);
	EXPECT_FALSE(f.all[0].retract);
	EXPECT_EQ(f.ledger.entries(), 0u);
}

void event_ledger_a_hit_that_slides_a_tick_is_the_same_hit() {
	Feed f;
	f.advance({}, {make_event(combat::EV_HIT, 100, 0, 1, kMove)}, 92, 100);
	const combat::Event slid = make_event(combat::EV_HIT, 101, 0, 1, kMove); // a late input moved it
	for (uint64_t present = 101; present < 109; ++present) {
		f.advance({}, {slid}, present - 8, present);
	}
	f.advance({slid}, {}, 101, 109);
	for (uint64_t c = 102; c < 120; ++c) {
		f.advance({}, {}, c, c + 8);
	}
	ASSERT_EQ(f.all.size(), 1u);
	EXPECT_EQ(f.all[0].event.tick, 100u);
	EXPECT_EQ(f.ledger.retracts(), 0u);
}

void event_ledger_a_hit_the_confirmed_timeline_lacks_is_retracted_with_its_id() {
	Feed f;
	const combat::Event hit = make_event(combat::EV_HIT, 100, 0, 1, kMove);
	const combat::Event evade = make_event(combat::EV_EVADE, 100, 1, 0, kMove);
	for (uint64_t present = 100; present < 104; ++present) {
		f.advance({}, {hit}, present - 8, present);
	}
	for (uint64_t present = 104; present < 108; ++present) { // the dodge's record arrived
		f.advance({}, {evade}, present - 8, present);
	}
	f.advance({evade}, {}, 100, 108);
	f.advance({}, {}, 101, 109);
	f.advance({}, {}, 102, 110);
	EXPECT_EQ(f.all.size(), 2u); // the hit and the evade; the hit's tick could still slide
	const std::vector<DeliveredEvent> out = f.advance({}, {}, 103, 111);
	ASSERT_EQ(out.size(), 1u);
	EXPECT_TRUE(out[0].retract);
	EXPECT_EQ(out[0].id, f.all[0].id);
	EXPECT_EQ(out[0].event.type, combat::EV_HIT);
	EXPECT_EQ(f.all[1].event.type, combat::EV_EVADE);
	EXPECT_EQ(f.all[1].late, 4u);
	EXPECT_EQ(f.ledger.entries(), 0u);
}

void event_ledger_a_players_ko_waits_for_its_tick_and_a_monsters_does_not() {
	Feed f;
	const combat::Event player_ko = make_event(combat::EV_KO, 100, 1, 0);
	const combat::Event monster_ko = make_event(combat::EV_KO, 100, 5, 0);
	const combat::Event body = make_event(combat::EV_BODY, 101, 5);
	for (uint64_t present = 101; present < 109; ++present) {
		f.advance({}, {player_ko, monster_ko, body}, present - 9, present);
	}
	ASSERT_EQ(f.all.size(), 1u);
	EXPECT_EQ(f.all[0].event.actor, 5);
	f.advance({player_ko, monster_ko}, {body}, 100, 109);
	ASSERT_EQ(f.all.size(), 2u);
	EXPECT_EQ(f.all[1].event.actor, 1);
	EXPECT_EQ(f.all[1].late, 9u);
	f.advance({body}, {}, 101, 110);
	for (uint64_t c = 102; c < 120; ++c) {
		f.advance({}, {}, c, c + 8);
	}
	ASSERT_EQ(f.all.size(), 3u);
	EXPECT_EQ(f.all[2].event.type, combat::EV_BODY);
	EXPECT_EQ(f.ledger.retracts(), 0u);
}

void event_ledger_two_hits_of_one_key_each_match_the_nearest() {
	Feed f;
	f.advance({}, {make_event(combat::EV_HIT, 100, 0, 1, kMove), make_event(combat::EV_HIT, 102, 0, 1, kMove)}, 92, 102);
	f.advance({}, {make_event(combat::EV_HIT, 101, 0, 1, kMove), make_event(combat::EV_HIT, 103, 0, 1, kMove)}, 93, 103);
	f.advance({make_event(combat::EV_HIT, 101, 0, 1, kMove)}, {make_event(combat::EV_HIT, 103, 0, 1, kMove)}, 101, 104);
	f.advance({make_event(combat::EV_HIT, 103, 0, 1, kMove)}, {}, 103, 105);
	for (uint64_t c = 104; c < 120; ++c) {
		f.advance({}, {}, c, c + 8);
	}
	EXPECT_EQ(f.all.size(), 2u);
	EXPECT_EQ(f.ledger.retracts(), 0u);
}

} // namespace

// The ledger on hand-made timelines: a re-emitted hit is delivered once and then final, a hit that slides a tick is the same hit, one the confirmed timeline lacks is retracted with its id, a player's KO waits for its tick and a monster's does not, two hits of one key each match the nearest.
// Desync review H3: a mid-raid snapshot (a culled reveal or the cadence resync) moves the confirmed world from C
// straight to T. Ticks C+1..T are never stepped, so a hit predicted on one of them can never be matched; it is kept
// as played, not retracted (a retract undoes a real kill's counter in the game).
TEST(EventLedger, AHitOnTicksASnapshotSkippedIsKeptNotRetracted) {
	Feed f;
	const combat::Event hit = make_event(combat::EV_HIT, 12, 2, 3, kMove);
	ASSERT_EQ(f.advance({}, {hit}, 10, 14).size(), 1u);
	f.ledger.deliver(SinkFrame{{}, {}, 40, 44, *f.state, 40});
	const std::vector<DeliveredEvent> out = f.ledger.drain();
	EXPECT_TRUE(out.empty()) << "nothing is retracted for ticks the snapshot skipped";
	EXPECT_EQ(f.ledger.entries(), 0u) << "and the entry is final";
	EXPECT_EQ(f.ledger.retracts(), 0u);
}

TEST(EventLedger, HitsAndKosAreDeliveredOnceRetractedOrFinal) {
	{
		SCOPED_TRACE("EventLedger.AHitReEmittedEveryAdvanceIsDeliveredOnceAndThenIsFinal");
		event_ledger_a_hit_re_emitted_every_advance_is_delivered_once_and_then_is_final();
	}
	{
		SCOPED_TRACE("EventLedger.AHitThatSlidesATickIsTheSameHit");
		event_ledger_a_hit_that_slides_a_tick_is_the_same_hit();
	}
	{
		SCOPED_TRACE("EventLedger.AHitTheConfirmedTimelineLacksIsRetractedWithItsId");
		event_ledger_a_hit_the_confirmed_timeline_lacks_is_retracted_with_its_id();
	}
	{
		SCOPED_TRACE("EventLedger.APlayersKoWaitsForItsTickAndAMonstersDoesNot");
		event_ledger_a_players_ko_waits_for_its_tick_and_a_monsters_does_not();
	}
	{
		SCOPED_TRACE("EventLedger.TwoHitsOfOneKeyEachMatchTheNearest");
		event_ledger_two_hits_of_one_key_each_match_the_nearest();
	}
}

// The rig with a ledger behind each session: what each game received, and when.
struct Received {
	DeliveredEvent d;
	uint64_t confirmed = 0; // the session's confirmed tick at the advance it was drained on
};

struct LedgerRig {
	explicit LedgerRig(const std::function<void(Roster &)> &edit = {}) :
			rig("80", edit) {
		rig.on_advance = [this](size_t i) {
			for (const DeliveredEvent &d : ledgers[i]->drain()) {
				received[i].push_back(Received{d, rig.players[i]->session->confirmed_tick()});
			}
		};
	}

	Player &add(uint64_t ticket, Script script, int64_t phase_us) {
		Player &p = rig.add(ticket, std::move(script), phase_us);
		ledgers.push_back(std::make_unique<EventLedger>(event_config()));
		received.emplace_back();
		p.sink.forward = ledgers.back().get();
		return p;
	}

	// What player i received of `type` from `actor` on `other`, retracts apart.
	std::vector<Received> of(size_t i, int type, int actor, int other, bool retract = false) const {
		std::vector<Received> out;
		for (const Received &r : received[i]) {
			if (r.d.event.type == type && r.d.event.actor == actor && r.d.event.other == other && r.d.retract == retract) {
				out.push_back(r);
			}
		}
		return out;
	}

	size_t retracts(size_t i) const {
		return static_cast<size_t>(std::count_if(received[i].begin(), received[i].end(),
				[](const Received &r) { return r.d.retract; }));
	}

	Rig rig;
	std::vector<std::unique_ptr<EventLedger>> ledgers;
	std::vector<std::vector<Received>> received;
};

// The host's events, ticks 1 to `through`, from its recording replayed on a fresh world.
std::vector<combat::Event> host_events(const Rig &rig, uint64_t through) {
	auto world = std::make_unique<combat::World>();
	std::string err;
	EXPECT_TRUE(start_raid_world(*world, rig.roster, err)) << err;
	world->drain_events();
	std::vector<combat::Event> out;
	const std::vector<TickLog> &rec = rig.host.recording();
	for (uint64_t t = 1; t <= through && t < rec.size(); ++t) {
		for (const WorldRecord &w : rec[t].world) {
			apply(*world, w);
		}
		for (const InputRecord &in : rec[t].inputs) {
			apply(*world, in);
		}
		EXPECT_TRUE(world->step());
		const std::vector<combat::Event> events = world->drain_events();
		out.insert(out.end(), events.begin(), events.end());
	}
	return out;
}

constexpr uint64_t kPress = 150;

// Bo 1.5 m in front of Ana (both face -z from the level's start), where her light reaches.
void bo_in_front(Roster &r) {
	r.players[1].spot = combat::SpawnSpot{0, -13.5, 0};
}

// Presses `command` on each tick of `at`.
Script presses(int command, std::vector<uint64_t> at) {
	return [command, at](uint64_t tick) {
		LocalInput in;
		in.commands = std::find(at.begin(), at.end(), tick) != at.end() ? bit(command) : 0;
		return in;
	};
}

Script still() {
	return press_once(combat::CMD_LIGHT, 1000000);
}

TEST(EventLedgerRaid, AnasHitOnAMonsterPlaysOnceOnHerOwnTick) {
	int32_t grunt = -1;
	LedgerRig lr([](Roster &r) {
		r.players[1].spot = combat::SpawnSpot{12, -12, 0}; // Bo out of the way
		r.director[0].tick = kPress - 5;                    // the grunt in front of Ana, just before the swing
		r.director[0].cmd.spawn.x = 0;
		r.director[0].cmd.spawn.z = -13.5;
	});
	lr.add(101, presses(combat::CMD_LIGHT, {kPress}), 0);
	lr.add(202, still(), 7000);
	lr.rig.run_until_host_at(kPress + 60);
	lr.rig.run_until_confirmed(kPress + 60);
	for (const combat::Event &e : host_events(lr.rig, kPress + 60)) {
		grunt = e.type == combat::EV_SPAWN ? e.actor : grunt;
	}
	ASSERT_GE(grunt, 2);
	const std::vector<Received> hits = lr.of(0, combat::EV_HIT, 0, grunt);
	ASSERT_EQ(hits.size(), 1u);
	EXPECT_EQ(hits[0].d.late, 0u);
	EXPECT_EQ(lr.retracts(0), 0u);
	EXPECT_EQ(lr.of(1, combat::EV_HIT, 0, grunt).size(), 1u);
}

// The sim's own linked numbers for a move (poses/moves/<name>.json at the actors' tempo), so a retuned sword moves
// these tests with it: ticks from the press to light_1's hit, and a move's length.
const combat::MoveDef &move_def(const LedgerRig &lr, const char *name) {
	const combat::GameData &data = lr.rig.host.world().data();
	const int id = data.find_move(name);
	EXPECT_GE(id, 0) << name;
	return data.moves[static_cast<size_t>(id)];
}

// light_1 lands on its first active frame, counted from the tick after the press.
uint64_t light_hit_ticks(const LedgerRig &lr) {
	return static_cast<uint64_t>(move_def(lr, "light_1").first_active() - 1);
}

// Bo learns of Ana's press after the blind window: her swing's start reaches him 4 to 8 ticks late. light_1's
// windup outlasts that window, so the hit itself is on Bo's timeline before his present reaches it.
TEST(EventLedgerRaid, AnasHitOnAStillBoPlaysOnceForEachAndHerSwingReachesBoLate) {
	LedgerRig lr(bo_in_front);
	const uint64_t kLightHitTicks = light_hit_ticks(lr);
	lr.add(101, presses(combat::CMD_LIGHT, {kPress}), 0);
	lr.add(202, still(), 7000);
	lr.rig.run_until_host_at(kPress + 60);
	lr.rig.run_until_confirmed(kPress + 60);
	const std::vector<Received> on_ana = lr.of(0, combat::EV_HIT, 0, 1);
	const std::vector<Received> on_bo = lr.of(1, combat::EV_HIT, 0, 1);
	const std::vector<Received> swing_on_bo = lr.of(1, combat::EV_MOVE_START, 0, -1);
	ASSERT_EQ(on_ana.size(), 1u);
	ASSERT_EQ(on_bo.size(), 1u);
	ASSERT_EQ(swing_on_bo.size(), 1u);
	EXPECT_EQ(on_ana[0].d.event.tick, kPress + kLightHitTicks);
	EXPECT_EQ(on_ana[0].d.late, 0u);
	EXPECT_EQ(swing_on_bo[0].d.event.tick, kPress);
	EXPECT_GE(swing_on_bo[0].d.late, 4u);
	EXPECT_LE(swing_on_bo[0].d.late, 8u);
	EXPECT_EQ(on_bo[0].d.late, swing_on_bo[0].d.late > kLightHitTicks ? swing_on_bo[0].d.late - kLightHitTicks : 0);
	EXPECT_EQ(lr.retracts(0) + lr.retracts(1), 0u);
}

TEST(EventLedgerRaid, BosDodgeInsideTheBlindWindowRetractsTheHitAnaSaw) {
	LedgerRig lr(bo_in_front);
	const uint64_t kLightHitTicks = light_hit_ticks(lr);
	lr.add(101, presses(combat::CMD_LIGHT, {kPress}), 0);
	// Bo's dodge is invulnerable from its frame invulnerable.first (counted from the press tick, #1726), so it is
	// pressed to cover the hit's tick exactly: Ana cannot see it in time.
	const uint64_t kDodgeAt = kPress + kLightHitTicks + 1 - static_cast<uint64_t>(move_def(lr, "dodge").invulnerable.first);
	lr.add(202, press_once(combat::CMD_DODGE_BACK, kDodgeAt), 7000);
	lr.rig.run_until_host_at(kPress + 60);
	lr.rig.run_until_confirmed(kPress + 60);
	const std::vector<Received> hits = lr.of(0, combat::EV_HIT, 0, 1);
	const std::vector<Received> retracted = lr.of(0, combat::EV_HIT, 0, 1, true);
	ASSERT_EQ(hits.size(), 1u);
	ASSERT_EQ(retracted.size(), 1u);
	EXPECT_EQ(retracted[0].d.id, hits[0].d.id);
	const uint64_t delay = (retracted[0].d.late + retracted[0].d.event.tick) - (hits[0].d.late + hits[0].d.event.tick);
	EXPECT_LE(delay, 12u); // presents between the hit and its retract
	EXPECT_EQ(lr.of(0, combat::EV_EVADE, 1, 0).size(), 1u);
	EXPECT_TRUE(lr.of(1, combat::EV_HIT, 0, 1).empty());
	EXPECT_EQ(lr.retracts(1), 0u);
}

TEST(EventLedgerRaid, BosKoPlaysOnceOnlyAfterItsTickIsConfirmed) {
	// light_1, light_2, light_3 (140 damage), then a pause past light_3's end: the next press starts light_1 again,
	// never light_4, whose launch would put Bo out of her reach (#1056). Ana downs him about tick 974 and finishes
	// him about 1261. No director grunt: its staggers would break her chains and carry the two apart.
	LedgerRig lr([](Roster &r) {
		bo_in_front(r);
		r.director.clear();
	});
	// The pause after light_3 is its length plus a grace past which a press starts light_1 again.
	constexpr uint64_t kGap = 30;
	constexpr uint64_t kChainGrace = 20;
	const uint64_t period = 2 * kGap + static_cast<uint64_t>(move_def(lr, "light_3").total()) + kChainGrace;
	std::vector<uint64_t> swings;
	for (uint64_t t = kPress; t < 1500; t += period) {
		for (const uint64_t at : {t, t + kGap, t + 2 * kGap}) {
			swings.push_back(at);
		}
	}
	lr.add(101, presses(combat::CMD_LIGHT, swings), 0);
	lr.add(202, still(), 7000);
	// #926: Bo goes down first and lies out of her reach; his KO is the bleed-out's (other -1) or her finish.
	const uint64_t until = 1500 + static_cast<uint64_t>(lr.rig.host.world().raid_data().rules.down.bleed_ticks);
	lr.rig.run_until_host_at(until);
	lr.rig.run_until_confirmed(until);
	uint64_t ko_tick = 0;
	int ko_other = -2;
	for (const combat::Event &e : host_events(lr.rig, until)) {
		if (e.type == combat::EV_KO && e.actor == 1 && ko_tick == 0) {
			ko_tick = e.tick;
			ko_other = e.other;
		}
	}
	ASSERT_GT(ko_tick, 0u) << "Bo was never KO'd";
	for (size_t i = 0; i < 2; ++i) {
		const std::vector<Received> kos = lr.of(i, combat::EV_KO, 1, ko_other);
		ASSERT_EQ(kos.size(), 1u) << "player " << i;
		EXPECT_EQ(kos[0].d.event.tick, ko_tick);
		EXPECT_GE(kos[0].confirmed, ko_tick);
		EXPECT_GT(kos[0].d.late, 0u);
	}
}

using Key = std::tuple<int32_t, int32_t, int32_t, int32_t, int32_t, int32_t>;

Key key_of(const combat::Event &e) {
	return {e.type, e.actor, e.other, e.move, e.hazard, e.projectile};
}

TEST(EventLedgerRaid, Over1800TicksWhatEachClientKeepsIsWhatTheHostDid) {
	constexpr uint64_t kThrough = 1790;
	LedgerRig lr;
	lr.add(101, walk_and_swing_ana, 0);
	lr.add(202, walk_and_swing_bo, 7000);
	lr.rig.run_until_host_at(1800);
	lr.rig.run_until_confirmed(1800);
	std::map<Key, int> host;
	for (const combat::Event &e : host_events(lr.rig, kThrough)) {
		++host[key_of(e)];
	}
	ASSERT_GT(host.size(), 10u);
	for (size_t i = 0; i < 2; ++i) {
		std::map<uint64_t, combat::Event> kept; // by id
		for (const Received &r : lr.received[i]) {
			if (!r.d.retract) {
				EXPECT_TRUE(kept.emplace(r.d.id, r.d.event).second);
			} else {
				EXPECT_EQ(kept.erase(r.d.id), 1u); // a retract follows its event, once
			}
		}
		std::map<Key, int> client;
		for (const auto &[id, e] : kept) {
			client[key_of(e)] += e.tick >= 1 && e.tick <= kThrough ? 1 : 0;
		}
		std::erase_if(client, [](const auto &kv) { return kv.second == 0; });
		EXPECT_EQ(client, host) << "player " << i;
	}
}

} // namespace
} // namespace net
