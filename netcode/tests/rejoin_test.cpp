// Rejoining (#689, #1536, docs/architecture-online.md section 6's Disconnect), in virtual time: the raid rig's
// ClientSessions on profile 80, on the loot test level (the normal preset: a 20-minute raid) or the test level (the
// test preset: 3 minutes). A player's game is cut off at tick 300; the lobby's fresh ticket (RaidHost::reissue) and a
// new session take it back at any time while the raid runs, or get its result. A player who leaves on purpose
// (ClientSession::quit, the game's leave confirm) dies and is never taken back.
#include "raid_rig.h"

#include "combat/raid.h"
#include "combat/stacks.h"
#include "repo_dir.h"

#include <algorithm>

namespace net {
namespace {

using testrig::Player;
using testrig::Rig;

constexpr const char *kLootLevel = "netcode/tests/fixtures/levels/raid_loot.json";
constexpr const char *kTestLevel = "netcode/tests/fixtures/levels/raid_test.json"; // the test preset: a 3-minute raid
constexpr uint64_t kCutTick = 300;
constexpr uint64_t kAnaTicket = 101;
constexpr uint64_t kFreshTicket = 303;

LocalInput stand(uint64_t) {
	return LocalInput{};
}

// The loot level (or `level`), no director: Ana at the start and Bo 4 m south, or (`facing`) Bo at the start and Ana
// 1.4 m in front of him with 1 health.
std::function<void(Roster &)> on_loot_level(bool facing, const char *level = kLootLevel) {
	return [facing, level](Roster &r) {
		std::string err;
		r.level_file = level;
		EXPECT_TRUE(combat::read_text_file(repo_dir::repo() + "/" + level, r.level, err)) << err;
		r.director.clear();
		r.players[0].spot = facing ? combat::SpawnSpot{0, -1.4f, 180} : combat::SpawnSpot{0, 0, 0};
		r.players[1].spot = facing ? combat::SpawnSpot{0, 0, 0} : combat::SpawnSpot{0, 4, 0};
		if (facing) {
			r.players[0].loadout.max_hp = 1;
		}
	};
}

// Between a session and its route: keeps the raid's results (kResult), which a session does not read, as the game's
// NetClient does (gdextension/src/net_client.cpp, ResultTap), and whether the host let the session go.
class ResultTap final : public Transport {
public:
	explicit ResultTap(Transport &inner) :
			inner_(inner) {}
	bool listen(uint16_t port) override { return inner_.listen(port); }
	PeerId connect(std::string_view host, uint16_t port) override { return inner_.connect(host, port); }
	void poll(std::vector<NetEvent> &events) override {
		std::vector<NetEvent> got;
		inner_.poll(got);
		for (NetEvent &e : got) {
			ByteReader r(e.bytes);
			MessageId id = MessageId::kHello;
			RaidResultBody body;
			if (e.kind == NetEvent::Kind::kPacket && e.channel == kChannelReliable && read_id(r, id) &&
					id == MessageId::kResult) {
				EXPECT_TRUE(decode_raid_result(r, body));
				results.push_back(body);
				continue;
			}
			let_go |= e.kind == NetEvent::Kind::kDisconnected;
			events.push_back(std::move(e));
		}
	}
	bool send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) override {
		return inner_.send(peer, channel, bytes);
	}
	int rtt_ms(PeerId peer) const override { return inner_.rtt_ms(peer); }
	bool set_timeout_ms(PeerId peer, uint32_t ms) override { return inner_.set_timeout_ms(peer, ms); }
	void disconnect(PeerId peer) override { inner_.disconnect(peer); }
	const Clock &clock() const override { return inner_.clock(); }

	std::vector<RaidResultBody> results;
	bool let_go = false;

private:
	Transport &inner_;
};

// Adds a player joining with `ticket` whose results a ResultTap keeps; `tap` points at it.
Player &add_tapped(Rig &rig, uint64_t ticket, testrig::Script script, ResultTap *&tap) {
	return rig.add(ticket, std::move(script), rig.clock.now_us(), {}, [&tap](Transport &route) {
		auto t = std::make_unique<ResultTap>(route);
		tap = t.get();
		return std::unique_ptr<Transport>(std::move(t));
	});
}

// The tick of the host's release record for `actor` (its move zeroed, its buttons let go); 0 for none.
uint64_t release_tick(const RaidHost &host, int actor) {
	const auto &rec = host.recording();
	for (uint64_t t = 1; t < rec.size(); ++t) {
		for (const InputRecord &r : rec[t].inputs) {
			if (r.actor == actor && r.commands == kReleaseCommands && r.move_x == 0 && r.move_z == 0) {
				return t;
			}
		}
	}
	return 0;
}

// The players' actors alive in `world`: actors of a player kind (a player slot), active.
int players_in(const combat::World &world) {
	int n = 0;
	for (int a = 0; a < world.state().actor_count; ++a) {
		n += world.valid_actor(a) && world.state().actors[a].player_slot >= 0 ? 1 : 0;
	}
	return n;
}

// The host's recording through parse_script and run_script, as combat_replay runs it: the host's checksums.
void expect_recording_replays(const RaidHost &host) {
	std::string text;
	std::string err;
	ASSERT_TRUE(host.recording_script(text, err)) << err;
	combat::Script script;
	ASSERT_TRUE(combat::parse_script(text, script, err)) << err;
	auto world = std::make_unique<combat::World>();
	ASSERT_TRUE(combat::load_pose_dir(*world, repo_dir::poses(), err)) << err;
	ASSERT_TRUE(combat::load_script_level(*world, script, repo_dir::repo(), err)) << err;
	ASSERT_TRUE(combat::run_script(*world, script, err)) << err;
	EXPECT_EQ(world->tick(), host.world().tick());
	EXPECT_EQ(world->checksum(), host.world().checksum());
	EXPECT_EQ(world->raid_checksum(), host.world().raid_checksum());
	EXPECT_TRUE(combat::verify_script_checksums(*world, script, err)) << err;
	EXPECT_EQ(host.counters().not_applied, 0u);
}

// Whether the host recorded a quit (a despawn world command) for `actor`.
bool quit_recorded(const RaidHost &host, int actor) {
	for (const TickLog &log : host.recording()) {
		for (const WorldRecord &r : log.world) {
			if (r.type == combat::WCMD_DESPAWN && r.actor == actor) {
				return true;
			}
		}
	}
	return false;
}

// A fresh ticket for Ana and a session that joins with it, run until the host lets it go: what the join got.
ResultTap &rejoin_for_result(Rig &rig, Player *&back) {
	std::string err;
	EXPECT_TRUE(rig.host.reissue("ana", kFreshTicket, err)) << err;
	ResultTap *tap = nullptr;
	back = &add_tapped(rig, kFreshTicket, stand, tap);
	for (int ms = 0; ms < 3000 && !tap->let_go; ++ms) {
		rig.run_ms();
	}
	return *tap;
}

} // namespace

TEST(Rejoin, APotionStackSurvivesInitialLoadingAndAFreshSession) {
	Rig rig("80", [](Roster &r) {
		on_loot_level(false)(r);
		auto world = std::make_unique<combat::World>();
		std::string err;
		ASSERT_TRUE(combat::load_pose_dir(*world, repo_dir::poses(), err)) << err;
		r.players[0].loadout.bag[0] = world->raid_data().items.find("healing_potion");
		r.players[0].loadout.bag_count[0] = 5;
	});
	Player &first = rig.add(kAnaTicket, stand, 0);
	rig.add(202, stand, 7000);
	rig.run_until_host_at(kCutTick);
	ASSERT_TRUE(first.session->ready());
	EXPECT_EQ(combat::item_count(first.session->world().raid_state().players[0].bag[0]), 5);
	rig.cut(0);
	rig.run_until_host_at(900);
	std::string err;
	ASSERT_TRUE(rig.host.reissue("ana", kFreshTicket, err)) << err;
	Player &back = rig.add(kFreshTicket, stand, rig.clock.now_us());
	rig.run_until_confirmed(1200, 20000);
	ASSERT_TRUE(back.session->ready());
	EXPECT_EQ(combat::item_count(back.session->world().raid_state().players[0].bag[0]), 5);
	EXPECT_EQ(combat::item_count(rig.host.world().raid_state().players[0].bag[0]), 5);
	EXPECT_GT(back.session->counters().hash_checks, 100u);
	EXPECT_EQ(back.session->counters().mismatches, 0u);
	EXPECT_EQ(back.session->counters().resyncs, 0u);
}

// Ana's game is cut off at tick 300 and back at tick 900 with the lobby's fresh ticket: her actor stood in the world
// all along, the new session joins as her actor and matches the host from its first tick packet on, and the
// recording (her release, her two sessions' records) replays to the host's checksums.
TEST(Rejoin, ACutClientBackAtTick900MatchesTheHostAndKeepsItsActor) {
	Rig rig("80", on_loot_level(false));
	rig.add(kAnaTicket, testrig::walk_and_swing_ana, 0);
	rig.add(202, testrig::walk_and_swing_bo, 7000);
	rig.run_until_host_at(kCutTick);
	const int actors = rig.host.world().state().actor_count;
	rig.cut(0);
	bool stood = true;
	rig.on_host_tick = [&](uint64_t) {
		stood = stood && rig.host.world().valid_actor(0) &&
				rig.host.world().raid_state().players[0].outcome == combat::RAID_RUNNING;
	};
	rig.run_until_host_at(900);
	EXPECT_TRUE(stood);
	const uint64_t released = release_tick(rig.host, 0);
	EXPECT_GE(released, kCutTick);
	EXPECT_LE(released, kCutTick + 10);

	std::string err;
	EXPECT_FALSE(rig.host.reissue("ana", 202, err)); // Bo's
	EXPECT_FALSE(rig.host.reissue("cat", kFreshTicket, err));
	ASSERT_TRUE(rig.host.reissue("ana", kFreshTicket, err)) << err;
	rig.differ = 0;
	rig.compared = 0;
	Player &back = rig.add(kFreshTicket, testrig::walk_and_swing_ana, rig.clock.now_us());
	const uint64_t back_at = rig.host.world().tick();
	rig.run_until_confirmed(back_at + 600, 20000);
	rig.on_host_tick = {};

	ASSERT_TRUE(back.session->ready());
	EXPECT_EQ(back.session->local_actor(), 0);
	ASSERT_EQ(back.session->hello().players.size(), 2u); // the rejoin's hello carries the roster too (#899)
	EXPECT_EQ(back.session->hello().players[0].name, "ana");
	EXPECT_EQ(back.session->hello().players[1].actor, 1);
	EXPECT_TRUE(stood); // to the end: she was never let go of
	const ClientCounters &c = back.session->counters();
	EXPECT_GT(c.hash_checks, 500u);
	EXPECT_EQ(c.mismatches, 0u);
	EXPECT_EQ(c.resyncs, 0u);
	EXPECT_GE(c.snapshots, 1u); // the join's, of the tick it joined on
	EXPECT_GT(rig.compared, 0u);
	EXPECT_EQ(rig.differ, 0u);
	EXPECT_EQ(rig.host.counters().rejoins, 1u);
	const std::vector<RaidNote> notes = rig.host.take_notes(); // the pilot's log: her drop, then her rejoin
	ASSERT_EQ(notes.size(), 2u);
	EXPECT_EQ(notes[0].kind, RaidNote::Kind::kDrop);
	EXPECT_EQ(notes[0].name, "ana");
	EXPECT_EQ(notes[1].kind, RaidNote::Kind::kRejoin);
	EXPECT_EQ(notes[1].name, "ana");
	EXPECT_LT(notes[0].tick, notes[1].tick);
	EXPECT_EQ(rig.host.world().state().actor_count, actors); // nothing was spawned for her
	EXPECT_EQ(rig.host.world().raid_state().players[0].outcome, combat::RAID_RUNNING);
	expect_recording_replays(rig.host);
}

// #1536, Done when: Ana's game is cut off at tick 300 and back 10 minutes later, at tick 300 + 36,000, past the old
// 5-minute grace: her actor stood all along with no quit, and the new session joins as her actor and matches the host.
TEST(Rejoin, CutAtTick300AndBackTenMinutesLaterMatchesTheHost) {
	constexpr uint64_t kAwayTicks = 10 * 60 * combat::kTickRate;
	Rig rig("80", on_loot_level(false));
	rig.add(kAnaTicket, stand, 0);
	rig.add(202, stand, 7000);
	rig.run_until_host_at(kCutTick);
	rig.cut(0);
	rig.run_until_host_at(kCutTick + kAwayTicks, static_cast<int64_t>(kCutTick + kAwayTicks) * 1000 / 60 + 5000);
	ASSERT_GE(rig.host.world().tick(), kCutTick + kAwayTicks);
	EXPECT_TRUE(rig.host.world().valid_actor(0));
	EXPECT_EQ(rig.host.world().raid_state().players[0].outcome, combat::RAID_RUNNING);
	EXPECT_FALSE(quit_recorded(rig.host, 0));

	std::string err;
	ASSERT_TRUE(rig.host.reissue("ana", kFreshTicket, err)) << err;
	rig.differ = 0;
	rig.compared = 0;
	Player &back = rig.add(kFreshTicket, stand, rig.clock.now_us());
	const uint64_t back_at = rig.host.world().tick();
	rig.run_until_confirmed(back_at + 600, 20000);
	ASSERT_TRUE(back.session->ready());
	EXPECT_EQ(back.session->local_actor(), 0);
	const ClientCounters &c = back.session->counters();
	EXPECT_GT(c.hash_checks, 500u);
	EXPECT_EQ(c.mismatches, 0u);
	EXPECT_EQ(c.resyncs, 0u);
	EXPECT_GT(rig.compared, 0u);
	EXPECT_EQ(rig.differ, 0u);
	EXPECT_EQ(rig.host.counters().rejoins, 1u);
	EXPECT_EQ(rig.host.world().raid_state().players[0].outcome, combat::RAID_RUNNING);
	expect_recording_replays(rig.host);
}

// #1536: Ana's game is cut off at tick 300 on the test preset's 3-minute raid and she is not back before the timer
// ends it: her body stood to the end and the timer ended her, no quit. Her result goes out as the raid's fact, which
// the lobby keeps and sends as raid_result at her next login (lobby_test's ADroppedPlayerIsSentBackAtAnyTime...); the
// raid process exits once its peers are let go, so a join after the end gets nothing from the raid: it is let go.
TEST(Rejoin, BackAfterTheRaidEndedGetsItsResultFromTheLobby) {
	Rig rig("80", on_loot_level(false, kTestLevel));
	rig.add(kAnaTicket, stand, 0);
	rig.add(202, stand, 7000);
	rig.run_until_host_at(kCutTick);
	rig.cut(0);
	const uint64_t end_tick = static_cast<uint64_t>(rig.host.world().raid_state().raid_tick_end);
	rig.run_until_host_at(end_tick, static_cast<int64_t>(end_tick) * 1000 / 60 + 5000);
	ASSERT_TRUE(rig.host.ended());
	const combat::RaidPlayerState &ana = rig.host.world().raid_state().players[0];
	EXPECT_EQ(ana.outcome, combat::RAID_TIMED_OUT);
	EXPECT_EQ(ana.outcome_tick, static_cast<int32_t>(end_tick));
	EXPECT_FALSE(quit_recorded(rig.host, 0));
	const std::vector<RaidFact> facts = rig.host.take_facts();
	const auto hers = std::find_if(facts.begin(), facts.end(),
			[](const RaidFact &f) { return f.kind == RaidFact::Kind::kResult && f.name == "ana"; });
	ASSERT_NE(hers, facts.end()); // what the lobby keeps for her
	EXPECT_EQ(hers->result.outcome, combat::RAID_TIMED_OUT);
	EXPECT_EQ(facts.back().kind, RaidFact::Kind::kEnd);

	Player *back = nullptr;
	ResultTap &tap = rejoin_for_result(rig, back);
	EXPECT_TRUE(tap.let_go);
	EXPECT_FALSE(back->session->ready()); // no hello: the raid is over
	EXPECT_EQ(rig.host.counters().rejoins, 0u);
}

// #1536: Ana leaves on purpose at tick 300 (the game's leave confirm: ClientSession::quit, delivered by the socket
// that outlives the session, as NetClient's does): the host records her despawn on the next tick it steps, she dies
// and leaves a body, the lobby is told died, and a login after that gets died, never the raid.
TEST(Rejoin, LeftThroughTheConfirmGetsDiedAndNoRejoin) {
	Rig rig("80", on_loot_level(false));
	Player &left = rig.add(kAnaTicket, stand, 0);
	rig.add(202, stand, 7000);
	rig.run_until_host_at(kCutTick);
	ASSERT_TRUE(left.session->quit());
	EXPECT_TRUE(left.session->dropped());
	EXPECT_FALSE(left.session->quit()); // once
	const uint64_t quit_at = rig.host.world().tick();
	std::vector<NetEvent> closing;
	const combat::RaidPlayerState &ana = rig.host.world().raid_state().players[0];
	for (int ms = 0; ms < 2000 && ana.outcome == combat::RAID_RUNNING; ++ms) {
		left.transport().poll(closing);
		rig.run_ms();
	}
	EXPECT_EQ(ana.outcome, combat::RAID_DIED);
	EXPECT_GT(ana.outcome_tick, static_cast<int32_t>(quit_at));
	EXPECT_LE(ana.outcome_tick, static_cast<int32_t>(quit_at + 30)); // the quit's way over 80 ms, then one tick
	EXPECT_TRUE(quit_recorded(rig.host, 0));
	EXPECT_EQ(rig.host.counters().quits, 1u);
	const std::vector<RaidFact> facts = rig.host.take_facts();
	ASSERT_EQ(facts.size(), 1u); // what the lobby is told: died, so it never reissues a ticket
	EXPECT_EQ(facts[0].name, "ana");
	EXPECT_EQ(facts[0].result.outcome, combat::RAID_DIED);
	EXPECT_FALSE(rig.host.ended()); // Bo is still inside

	Player *back = nullptr;
	ResultTap &tap = rejoin_for_result(rig, back);
	ASSERT_EQ(tap.results.size(), 1u);
	EXPECT_EQ(tap.results[0].outcome, combat::RAID_DIED);
	EXPECT_FALSE(back->session->ready());
	EXPECT_EQ(rig.host.counters().rejoins, 0u);
	expect_recording_replays(rig.host);
}

// #1536: Ana quits at tick 300 and leaves a body; Bo's game is cut off at tick 600 and back at tick 900. The snapshot
// the rejoin gets holds the quitter's body and despawned actor: Bo joins from it and matches the host.
TEST(Rejoin, BackIntoARaidSomeoneQuitMatchesTheHost) {
	Rig rig("80", on_loot_level(false));
	Player &left = rig.add(kAnaTicket, stand, 0);
	rig.add(202, stand, 7000);
	rig.run_until_host_at(kCutTick);
	ASSERT_TRUE(left.session->quit());
	std::vector<NetEvent> closing;
	const combat::RaidPlayerState &ana = rig.host.world().raid_state().players[0];
	for (int ms = 0; ms < 2000 && ana.outcome == combat::RAID_RUNNING; ++ms) {
		left.transport().poll(closing);
		rig.run_ms();
	}
	ASSERT_EQ(ana.outcome, combat::RAID_DIED);
	rig.run_until_host_at(600);
	rig.cut(1);
	rig.run_until_host_at(900);
	std::string err;
	ASSERT_TRUE(rig.host.reissue("bo", kFreshTicket, err)) << err;
	Player &back = rig.add(kFreshTicket, stand, rig.clock.now_us());
	const uint64_t back_at = rig.host.world().tick();
	for (int ms = 0; ms < 20000 && !back.session->dropped() &&
			!(back.session->ready() && back.session->confirmed_tick() >= back_at + 300);
			++ms) {
		left.transport().poll(closing);
		rig.run_ms();
	}
	EXPECT_FALSE(back.session->dropped());
	ASSERT_TRUE(back.session->ready());
	EXPECT_EQ(back.session->local_actor(), 1);
	EXPECT_EQ(back.session->counters().mismatches, 0u);
	EXPECT_EQ(rig.host.counters().rejoins, 1u);
}

// Ana's game is cut off at tick 300; Bo downs her where she stands at tick 600 and she bleeds out (#926); she is
// back 300 ticks after and gets died. Bo's client never saw a second actor for her.
TEST(Rejoin, KilledWhileAwayAndBackAtTick900GetsDied) {
	Rig rig("80", on_loot_level(true));
	rig.add(kAnaTicket, stand, 0);
	rig.add(202, testrig::press_once(combat::CMD_LIGHT, 600), 7000);
	int most_seen = 0;
	rig.on_advance = [&](size_t i) {
		if (i == 1) {
			const ClientSession &bo = *rig.players[1]->session;
			most_seen = std::max({most_seen, players_in(bo.world()), players_in(bo.confirmed_world())});
		}
	};
	rig.run_until_host_at(kCutTick);
	rig.cut(0);
	const uint64_t back_at = 900 + static_cast<uint64_t>(rig.host.world().raid_data().rules.down.bleed_ticks);
	rig.run_until_host_at(back_at, static_cast<int64_t>(back_at) * 1000 / 60 + 5000); // past the 60 s default
	const combat::RaidPlayerState &ana = rig.host.world().raid_state().players[0];
	ASSERT_EQ(ana.outcome, combat::RAID_DIED);
	EXPECT_GE(ana.outcome_tick, 600);

	std::string err;
	ASSERT_TRUE(rig.host.reissue("ana", kFreshTicket, err)) << err;
	ResultTap *tap = nullptr;
	Player &back = add_tapped(rig, kFreshTicket, stand, tap);
	for (int ms = 0; ms < 3000 && !tap->let_go; ++ms) {
		rig.run_ms();
	}
	ASSERT_EQ(tap->results.size(), 1u);
	EXPECT_EQ(tap->results[0].outcome, combat::RAID_DIED);
	EXPECT_EQ(tap->results[0].tick, static_cast<uint64_t>(ana.outcome_tick));
	EXPECT_FALSE(back.session->ready());
	EXPECT_TRUE(tap->let_go);
	EXPECT_EQ(most_seen, 2); // Ana and Bo, never a third
	expect_recording_replays(rig.host);
}

} // namespace net
