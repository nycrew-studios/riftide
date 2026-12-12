// The raid host (#677), in virtual time on the test raid level (netcode/tests/fixtures/levels/raid_test.json): two clients
// through NetSim, each a minimal client that builds its world from the join snapshot, steps it from every tick
// packet's records, acks, and sends scripted input records. The recording replays the raid; every client matches
// the host's state hash on every tick, with 1 % and 5 % loss; late, foreign and silent clients. Run
// combat_net_tests --gtest_filter='RaidHost*' to see the measured packet sizes.
#include "net/raid_host.h"

#include "net/loop_transport.h"
#include "net/net_sim.h"

#include "combat/command.h"
#include "combat/raid.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <algorithm>
#include <cstdio>
#include <functional>
#include <memory>
#include <utility>

namespace net {
namespace {

constexpr uint16_t kRaidPort = 7400;
constexpr uint64_t kTicks = 600;
constexpr int64_t kFrameUs = 1000000 / combat::kTickRate;
constexpr uint64_t kLeadTicks = 8; // how far past the newest confirmed tick a test client stamps its records

const combat::PoseTexts &pose_texts() {
	static const combat::PoseTexts texts = [] {
		combat::PoseTexts t;
		std::string err;
		EXPECT_TRUE(combat::read_pose_dir(repo_dir::poses(), t, err)) << err;
		return t;
	}();
	return texts;
}

RaidConfig raid_config() {
	RaidConfig config;
	std::string err;
	EXPECT_TRUE(load_raid_config((repo_dir::poses() + "/net.json"), config, err)) << err;
	return config;
}

// Two players on two teams a step apart beside the chest, and one director spawn in the start room.
Roster test_roster() {
	Roster r;
	r.raid_id = 1;
	r.seed = 7;
	std::string err;
	EXPECT_TRUE(combat::read_text_file((repo_dir::repo() + "/netcode/tests/fixtures/levels/raid_test.json"), r.level, err)) << err;
	r.texts = pose_texts();
	r.players.push_back({"ana", 1, 101, {}, combat::SpawnSpot{0, -12, 0}});
	r.players.push_back({"bo", 2, 202, {}, combat::SpawnSpot{1.5, -12, 0}});
	combat::ScriptWorldEntry spawn;
	spawn.tick = 200;
	spawn.cmd.spawn.kind = "grunt";
	spawn.cmd.spawn.x = -6;
	spawn.cmd.spawn.z = 0;
	r.director.push_back(spawn);
	return r;
}

// A player's input on a tick: false for none.
using InputScript = std::function<bool(uint64_t tick, InputRecord &r)>;

// Ana walks east and west and swings; Bo opens the chest on tick 2 and stands until it takes the first item on tick 40
// (#1010: revealed on 37), then strafes and swings. A sword swing faces the aim's yaw (#1585): each aims along the
// keys it holds, as its swings faced before (#1726), so the two stay in reach.
bool ana(uint64_t tick, InputRecord &r) {
	const combat::Real x = (tick / 90) % 2 == 0 ? 1 : -1;
	const combat::Real yaw = combat::Real(1.5);
	quantise(r, x * combat::Real(0.6), 0, yaw, 0, yaw - x * combat::kPi / 2, true); // right of the camera, or left
	r.commands = tick % 40 == 0 ? 1u << combat::CMD_LIGHT : 0;
	r.order = {true, tick >= 40 && tick % 40 < 24 ? 1 : -1};
	return true;
}

bool bo(uint64_t tick, InputRecord &r) {
	const combat::Real z = tick <= 40 ? 0 : (tick / 60) % 2 == 0 ? combat::Real(0.5)
																 : combat::Real(-0.5); // #1010: in reach for the scan
	const combat::Real yaw = combat::Real(-1.5);
	quantise(r, 0, z, yaw, 0, z > 0 ? yaw + combat::kPi : yaw, true); // behind the camera, or along it
	r.commands = tick % 50 == 0 ? 1u << combat::CMD_LIGHT : 0;
	r.order = {true, tick >= 50 && tick % 50 < 30 ? 0 : -1};
	if (tick == 2 || tick == 40) { // #1010: open the chest, then take its first item once revealed (on 37)
		r.has_raid_action = true;
		r.raid_action.op = tick == 2 ? combat::RAID_OPEN : combat::RAID_TAKE;
		r.raid_action.place = combat::PLACE_CHEST;
		r.raid_action.index = 0;
	}
	return true;
}

struct TestClient {
	std::unique_ptr<LoopTransport> wire;
	std::unique_ptr<NetSim> sim;
	PeerId host = kNoPeer;
	uint64_t ticket = 0;
	InputScript script;
	bool dropped = false;
	bool mute = false; // sends nothing and drops tick packets
	RaidHello hello;
	std::unique_ptr<combat::World> world;
	uint64_t newest_confirmed = 0;
	int64_t next_send_us = 0;
	int snapshots = 0;
	int mismatches = 0;
	std::map<uint64_t, uint64_t> hashes; // tick -> state_hash after stepping it (or restoring a snapshot of it)
	std::vector<TickPacket> packets;

	Transport &transport() { return sim ? static_cast<Transport &>(*sim) : *wire; }

	void send_id(MessageId id) {
		ByteWriter w;
		write_id(w, id);
		EXPECT_TRUE(transport().send(host, kChannelReliable, w.data()));
	}

	void send_inputs(uint64_t ack, const std::vector<InputRecord> &records) {
		ByteWriter w;
		ASSERT_TRUE(encode_inputs_packet(InputsPacket{ack, records}, w));
		transport().send(host, kChannelUnreliable, w.data());
	}

	void pump(int64_t now_us) {
		std::vector<NetEvent> events;
		transport().poll(events);
		for (const NetEvent &e : events) {
			if (e.kind == NetEvent::Kind::kConnected) {
				ByteWriter w;
				encode_join(ticket, w);
				EXPECT_TRUE(transport().send(host, kChannelReliable, w.data()));
			} else if (e.kind == NetEvent::Kind::kDisconnected) {
				dropped = true;
			} else {
				on_packet(e);
			}
		}
		if (world && !mute && script && now_us >= next_send_us) {
			next_send_us = now_us + kFrameUs;
			const uint64_t ack = world->tick();
			const uint64_t present = std::max(newest_confirmed, ack) + kLeadTicks;
			std::vector<InputRecord> records;
			for (uint64_t t = std::max(ack + 1, present > 15 ? present - 15 : 1); t <= present; ++t) {
				InputRecord r;
				r.tick = t;
				r.actor = hello.actor;
				if (script(t, r)) {
					records.push_back(r);
				}
			}
			send_inputs(ack, records);
		}
	}

	void on_packet(const NetEvent &e) {
		ByteReader r(e.bytes);
		MessageId id = MessageId::kHello;
		ASSERT_TRUE(read_id(r, id));
		if (id == MessageId::kJoined) {
			ASSERT_TRUE(decode_raid_hello(r, hello));
			world = std::make_unique<combat::World>();
			std::string err;
			ASSERT_TRUE(load_raid_world(*world, pose_texts(), hello.level, hello.seed, err)) << err;
			send_id(MessageId::kLoaded);
		} else if (id == MessageId::kSnapshot) {
			auto state = std::make_unique<combat::State>();
			combat::RaidState raid;
			combat::DownState down;
			auto drops = std::make_unique<combat::DropsState>();
			auto search = std::make_unique<combat::SearchState>();
			ASSERT_TRUE(decode_snapshot(r, *state, raid, down, *drops, *search));
			world->clear_pending();
			world->restore(*state);
			world->raid_restore(raid);
			world->down_restore(down);
			world->drops_restore(*drops);
			world->search_restore(*search);
			hashes[world->tick()] = state_hash(*world);
			++snapshots;
		} else if (id == MessageId::kTick && !mute) {
			TickPacket p;
			ASSERT_TRUE(decode_tick(r, p));
			packets.push_back(p);
			follow(p);
		}
	}

	// Steps the confirmed world through the packet's ticks when the packet starts at or before it.
	void follow(const TickPacket &p) {
		newest_confirmed = std::max(newest_confirmed, p.confirmed_through);
		if (!world || p.base > world->tick()) {
			return;
		}
		while (world->tick() < p.confirmed_through) {
			const uint64_t t = world->tick() + 1;
			for (const WorldRecord &w : p.world) {
				EXPECT_TRUE(w.tick != t || apply(*world, w));
			}
			for (const InputRecord &in : p.records) {
				if (in.tick == t) {
					apply(*world, in);
				}
			}
			ASSERT_TRUE(world->step());
			world->drain_events();
			hashes[t] = state_hash(*world);
		}
		mismatches += static_cast<uint32_t>(hashes[p.confirmed_through]) == p.hash ? 0 : 1;
	}
};

struct Rig {
	explicit Rig(const std::string &netsim = {}, Roster r = test_roster()) :
			config(raid_config()), roster(std::move(r)) {
		if (!netsim.empty()) {
			NetProfiles profiles;
			std::string err;
			EXPECT_TRUE(load_net_profiles((repo_dir::poses() + "/net.json"), profiles, err)) << err;
			profile = NetSim::parse(netsim, profiles);
			EXPECT_TRUE(profile.has_value()) << netsim;
		}
		EXPECT_TRUE(server->listen(kRaidPort));
		std::string err;
		EXPECT_TRUE(host.start(roster, err)) << err;
	}

	TestClient &connect(uint64_t ticket, InputScript script) {
		auto c = std::make_unique<TestClient>();
		c->wire = network.endpoint();
		if (profile) {
			c->sim = std::make_unique<NetSim>(*c->wire, *profile, 77 + clients.size());
		}
		c->ticket = ticket;
		c->script = std::move(script);
		c->host = c->transport().connect("loop", kRaidPort);
		clients.push_back(std::move(c));
		return *clients.back();
	}

	void run_ms(int64_t ms) {
		for (int64_t i = 0; i < ms; ++i) {
			host.tick();
			for (auto &c : clients) {
				c->pump(clock.now_us());
			}
			clock.advance_ms(1);
		}
	}

	// Runs until every client has stepped `tick`, or `limit_ms` of virtual time.
	void run_until_clients_at(uint64_t tick, int64_t limit_ms) {
		for (int64_t ms = 0; ms < limit_ms; ++ms) {
			const bool done = std::all_of(clients.begin(), clients.end(),
					[tick](const auto &c) { return c->world && c->world->tick() >= tick; });
			if (done) {
				return;
			}
			run_ms(1);
		}
	}

	// Runs until the host has stepped `tick`.
	void run_until_host_at(uint64_t tick) {
		while (host.world().tick() < tick) {
			run_ms(1);
		}
	}

	VirtualClock clock;
	LoopNetwork network{clock};
	std::unique_ptr<LoopTransport> server = network.endpoint();
	RaidConfig config;
	Roster roster = test_roster();
	RaidHost host{*server, config};
	std::optional<NetSimConfig> profile;
	std::vector<std::unique_ptr<TestClient>> clients;
};

// Every tick the client stepped matches the host's hash on it, and it stepped every one of 1..last.
void expect_hashes_match(const Rig &rig, const TestClient &c, uint64_t first, uint64_t last) {
	EXPECT_EQ(c.mismatches, 0);
	int missing = 0;
	int differ = 0;
	for (uint64_t t = first; t <= last; ++t) {
		const auto it = c.hashes.find(t);
		missing += it == c.hashes.end() ? 1 : 0;
		differ += it != c.hashes.end() && it->second != rig.host.recording()[t].hash ? 1 : 0;
	}
	EXPECT_EQ(missing, 0) << "ticks " << first << " to " << last;
	EXPECT_EQ(differ, 0) << "ticks " << first << " to " << last;
}

void two_clients_play(const std::string &netsim) {
	Rig rig(netsim);
	TestClient &a = rig.connect(101, ana);
	TestClient &b = rig.connect(202, bo);
	rig.run_until_clients_at(kTicks, 30000);
	ASSERT_TRUE(a.world && b.world);
	ASSERT_GE(a.world->tick(), kTicks);
	ASSERT_GE(b.world->tick(), kTicks);
	expect_hashes_match(rig, a, 1, kTicks);
	expect_hashes_match(rig, b, 1, kTicks);
	EXPECT_EQ(a.snapshots, 1); // the join's: never a resync
	EXPECT_EQ(b.snapshots, 1);

	// The recording, replayed into a fresh world, is the host's world.
	auto replay = std::make_unique<combat::World>();
	std::string err;
	ASSERT_TRUE(start_raid_world(*replay, rig.roster, err)) << err;
	const auto &rec = rig.host.recording();
	size_t inputs = 0;
	for (uint64_t t = 1; t < rec.size(); ++t) {
		for (const WorldRecord &w : rec[t].world) {
			ASSERT_TRUE(apply(*replay, w));
		}
		for (const InputRecord &in : rec[t].inputs) {
			apply(*replay, in);
			++inputs;
		}
		ASSERT_TRUE(replay->step());
		ASSERT_EQ(state_hash(*replay), rec[t].hash) << "tick " << t;
	}
	EXPECT_EQ(replay->tick(), rig.host.world().tick());
	EXPECT_EQ(replay->checksum(), rig.host.world().checksum());
	EXPECT_EQ(replay->raid_checksum(), rig.host.world().raid_checksum());
	EXPECT_EQ(rec[200].world.size(), 1u);              // the director's spawn
	EXPECT_GT(inputs, (rec.size() - 1) * 3 / 2);        // nearly every tick holds both players' records
	EXPECT_NE(rig.host.world().raid_state().players[1].bag[1].def, -1); // Bo's take landed (#1999: past bag 0)
	const combat::State &st = rig.host.world().state();
	EXPECT_GT(st.actors[0].stats.hits_landed + st.actors[1].stats.hits_landed, 0); // they fight

	const RaidCounters &n = rig.host.counters();
	EXPECT_EQ(n.bad_packets, 0u);
	EXPECT_EQ(n.foreign, 0u);
}

// A rig on the plain loop transport with both clients joined and loaded and the host at tick 10; the clients
// send nothing on their own (no script): the test sends each packet.
struct QuietRig : Rig {
	QuietRig() {
		a = &connect(101, nullptr);
		b = &connect(202, nullptr);
		run_until_host_at(10);
	}
	TickPacket last_packet(const TestClient &c) const { return c.packets.back(); }
	TestClient *a = nullptr;
	TestClient *b = nullptr;
};

InputRecord record_for(int actor, uint64_t tick, uint32_t commands) {
	InputRecord r;
	r.tick = tick;
	r.actor = actor;
	quantise(r, 1, 0, 0, 0);
	r.commands = commands;
	r.order = {true, (commands & (1u << combat::CMD_LIGHT)) ? 1 - actor : -1};
	return r;
}

} // namespace

TEST(RaidHost, ConfigComesFromNetJson) {
	const RaidConfig c = raid_config();
	EXPECT_EQ(c.input_margin_ticks, 2u);
	EXPECT_EQ(c.late_max_ticks, 12u);
	EXPECT_EQ(c.load_timeout_s, 20u);
	EXPECT_EQ(c.resync_after_ticks, 64u);
	RaidConfig out;
	std::string err;
	EXPECT_FALSE(parse_raid_config(R"({"raid": {"input_margin_ticks": 2, "late_max_ticks": 6, "load_timeout_s": 20,
			"resync_after_ticks": 65}})",
			out, err));
	EXPECT_FALSE(parse_raid_config(R"({"raid": {"input_margin_ticks": 2, "late_max_ticks": 6, "load_timeout_s": 20,
			"resync_after_ticks": 64, "extra": 1}})",
			out, err));
}

TEST(RaidHost, TheRaidBodiesRoundTripAndRefuseBadBytes) {
	TickPacket p;
	p.confirmed_through = 100;
	p.base = 90;
	p.hash = 0xdeadbeef;
	p.margin = -3;
	p.records = {record_for(0, 91, 1), record_for(1, 91, 0), record_for(0, 100, 2)};
	p.early = {record_for(1, 103, 0)};
	ByteWriter w;
	ASSERT_TRUE(encode_tick(p, w));
	ByteReader r(w.data());
	MessageId id = MessageId::kHello;
	TickPacket back;
	ASSERT_TRUE(read_id(r, id));
	EXPECT_EQ(id, MessageId::kTick);
	ASSERT_TRUE(decode_tick(r, back));
	EXPECT_TRUE(back == p);
	for (size_t cut = 1; cut < w.size(); ++cut) { // every cut packet is refused
		ByteReader c(std::span<const uint8_t>(w.data()).first(cut));
		TickPacket out;
		EXPECT_TRUE(!read_id(c, id) || !decode_tick(c, out)) << cut;
	}
	TickPacket bad = p;
	bad.records.push_back(record_for(0, 101, 0)); // an applied record past confirmed_through
	ByteWriter none;
	EXPECT_FALSE(encode_tick(bad, none));
	bad = p;
	bad.base = 10; // a window past kInputRing
	EXPECT_FALSE(encode_tick(bad, none));
	EXPECT_EQ(none.size(), 0u);

	RaidHello h{3, 2, 7, combat::kTickRate, "{\"level\": 1}", {}, "test"};
	ByteWriter hw;
	ASSERT_TRUE(encode_raid_hello(h, hw));
	ByteReader hr(hw.data());
	RaidHello hb;
	ASSERT_TRUE(read_id(hr, id));
	ASSERT_TRUE(decode_raid_hello(hr, hb));
	EXPECT_TRUE(hb == h);
	h.player_slot = combat::kMaxPlayers;
	EXPECT_FALSE(encode_raid_hello(h, hw));
}

// The raid's hello carries the roster (#899): two clients of a roster of 3 players in 2 squads each get all 3, in
// roster order, with the roster's names, actors and teams, and their own actor and slot.
TEST(RaidHost, EveryHelloListsTheWholeRoster) {
	Roster three = test_roster();
	three.players.push_back({"cy", 1, 303, {}, combat::SpawnSpot{-1.5, -12, 0}});
	Rig rig({}, three);
	TestClient &a = rig.connect(101, nullptr);
	TestClient &c = rig.connect(303, nullptr);
	rig.run_until_host_at(10);
	ASSERT_TRUE(a.world && c.world);
	const std::vector<RaidPlayer> want = {{0, 0, 1, "ana"}, {1, 1, 2, "bo"}, {2, 2, 1, "cy"}};
	for (const TestClient *client : {&a, &c}) {
		ASSERT_EQ(client->hello.players.size(), want.size());
		for (size_t i = 0; i < want.size(); ++i) {
			EXPECT_TRUE(client->hello.players[i] == want[i]) << client->hello.players[i].name;
			EXPECT_EQ(client->hello.players[i].slot, rig.host.world().state().actors[i].player_slot);
		}
	}
	EXPECT_EQ(a.hello.actor, 0);
	EXPECT_EQ(c.hello.actor, 2);
	EXPECT_EQ(c.hello.player_slot, 2);
	EXPECT_EQ(rig.host.counters().bad_packets, 0u);
}

TEST(RaidHost, TwoClientsAt80msReplayAndMatchEveryTick) { two_clients_play("80"); }

TEST(RaidHost, TwoClientsAt5PercentLossMatchEveryTick) { two_clients_play("40,5,5"); }

TEST(RaidHost, JoinsNeedAnUnusedTicketAndStepsWaitForLoaded) {
	Rig rig("80");
	TestClient &stranger = rig.connect(999, nullptr);
	TestClient &a = rig.connect(101, ana);
	rig.run_ms(300);
	EXPECT_TRUE(stranger.dropped);
	EXPECT_FALSE(a.dropped);
	EXPECT_EQ(a.hello.actor, 0);
	EXPECT_EQ(a.snapshots, 1);
	TestClient &again = rig.connect(101, nullptr);
	rig.run_ms(300);
	EXPECT_TRUE(again.dropped);
	EXPECT_EQ(rig.host.counters().refused_tickets, 2u);
	// Bo never joins: nothing steps until 20 s after Ana's join.
	rig.run_ms(int64_t{rig.config.load_timeout_s} * 1000 - 1000);
	EXPECT_FALSE(rig.host.stepping());
	EXPECT_EQ(rig.host.world().tick(), 0u);
	rig.run_ms(1000);
	EXPECT_TRUE(rig.host.stepping());
	rig.run_ms(500);
	EXPECT_GT(rig.host.world().tick(), 20u);
	expect_hashes_match(rig, a, 1, a.world->tick());
	EXPECT_EQ(rig.host.counters().queue_full, 0u); // her inputs were taken while the raid waited
}

TEST(RaidHost, ASnapshotRequestIsAnsweredOnceAWindow) {
	QuietRig rig;
	rig.a->send_id(MessageId::kSnapshotRequest); // tick 10: within the join snapshot's window
	rig.run_ms(5);
	EXPECT_EQ(rig.a->snapshots, 1);
	rig.run_until_host_at(rig.config.resync_after_ticks);
	rig.a->send_id(MessageId::kSnapshotRequest);
	rig.a->send_id(MessageId::kSnapshotRequest);
	rig.run_ms(20);
	EXPECT_EQ(rig.a->snapshots, 2); // the join's and one answer
	expect_hashes_match(rig, *rig.a, 1, rig.a->world->tick());
}

TEST(RaidHost, ALateRecordLandsOnTheNextTickWithItsCommands) {
	QuietRig rig;
	const uint64_t s = rig.host.world().tick();
	const uint32_t light = 1u << combat::CMD_LIGHT;
	rig.a->send_inputs(s - 1, {record_for(0, s, light)}); // stamped for a tick already stepped: 1 late
	rig.run_until_host_at(s + 1);
	const auto &landed = rig.host.recording()[s + 1].inputs;
	ASSERT_EQ(landed.size(), 1u);
	EXPECT_EQ(landed[0].actor, 0);
	EXPECT_EQ(landed[0].commands, light);
	EXPECT_EQ(landed[0].order.target, 1);
	EXPECT_EQ(rig.host.counters().late_kept, 1u);
	rig.run_ms(5);
	const TickPacket p = rig.last_packet(*rig.a);
	EXPECT_TRUE(std::any_of(p.records.begin(), p.records.end(),
			[&](const InputRecord &r) { return r.tick == s + 1 && r.actor == 0 && r.commands == light; }));
	expect_hashes_match(rig, *rig.a, 1, rig.a->world->tick());
}

TEST(RaidHost, ARecordSevenTicksLateLosesItsCommands) {
	QuietRig rig;
	const uint64_t too_late = rig.config.late_max_ticks + 1;
	rig.run_until_host_at(too_late + 4);
	const uint64_t s = rig.host.world().tick();
	rig.a->send_inputs(s - too_late, {record_for(0, s - too_late + 1, 1u << combat::CMD_LIGHT)}); // lands on s + 1: past late_max_ticks
	rig.run_until_host_at(s + 1);
	const auto &landed = rig.host.recording()[s + 1].inputs;
	ASSERT_EQ(landed.size(), 1u);
	EXPECT_EQ(landed[0].commands, 0u);
	EXPECT_EQ(landed[0].order.target, -1);
	EXPECT_EQ(landed[0].move_x, kMoveSteps); // its move still lands
	EXPECT_EQ(rig.host.counters().late_dropped, 1u);
}

TEST(RaidHost, ALateRecordAddsItsCommandsToTheTicksOwnRecord) {
	QuietRig rig;
	const uint64_t s = rig.host.world().tick();
	InputRecord own = record_for(0, s + 1, 1u << combat::CMD_GUARD);
	quantise(own, 0, 1, 0, 0);
	rig.a->send_inputs(s - 1, {record_for(0, s, 1u << combat::CMD_LIGHT), own}); // the late one first
	rig.run_until_host_at(s + 1);
	const auto &landed = rig.host.recording()[s + 1].inputs;
	ASSERT_EQ(landed.size(), 1u);
	EXPECT_EQ(landed[0].commands, (1u << combat::CMD_LIGHT) | (1u << combat::CMD_GUARD));
	EXPECT_EQ(landed[0].move_z, kMoveSteps); // the tick's own move
	EXPECT_EQ(landed[0].move_x, 0);
}

TEST(RaidHost, ARecordForAnotherPlayersActorChangesNothing) {
	QuietRig rig;
	const uint64_t s = rig.host.world().tick();
	rig.a->send_inputs(s, {record_for(1, s + 1, 1u << combat::CMD_LIGHT), record_for(1, s + 2, 0)});
	rig.run_until_host_at(s + 3);
	for (uint64_t t = s + 1; t <= s + 3; ++t) {
		EXPECT_TRUE(rig.host.recording()[t].inputs.empty()) << t;
	}
	EXPECT_EQ(rig.host.counters().foreign, 2u);
}

TEST(RaidHost, EarlyRecordsAndTheMarginTravelInTheTickPacket) {
	QuietRig rig;
	const uint64_t s = rig.host.world().tick();
	rig.b->send_inputs(s, {record_for(1, s + 4, 0)});
	rig.run_until_host_at(s + 1);
	rig.run_ms(1);
	const TickPacket p = rig.last_packet(*rig.a);
	ASSERT_EQ(p.early.size(), 1u);
	EXPECT_EQ(p.early[0].tick, s + 4);
	EXPECT_EQ(rig.last_packet(*rig.b).margin, 4); // its newest record was stamped 4 ticks past the server's tick
	EXPECT_EQ(p.margin, 0);                        // Ana sent nothing
}

TEST(RaidHost, AClientSilentFor70TicksGetsASnapshotAndMatchesAgain) {
	Rig rig("80");
	TestClient &a = rig.connect(101, ana);
	TestClient &b = rig.connect(202, bo);
	rig.run_until_clients_at(200, 30000);
	b.mute = true;
	const uint64_t silent_from = rig.host.world().tick();
	rig.run_until_host_at(silent_from + 70);
	b.mute = false;
	rig.run_until_clients_at(400, 30000);
	EXPECT_EQ(a.snapshots, 1);
	EXPECT_EQ(b.snapshots, 2); // the join's and the resync's
	const auto resync = std::find_if(b.hashes.lower_bound(silent_from + 1), b.hashes.end(),
			[&](const auto &h) { return h.first > silent_from + 60; });
	ASSERT_NE(resync, b.hashes.end());
	expect_hashes_match(rig, b, resync->first, 400);
	expect_hashes_match(rig, a, 1, 400);
}

} // namespace net
