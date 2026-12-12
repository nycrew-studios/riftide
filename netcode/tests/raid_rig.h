// The raid rig of the session tests (#678, #679, #680), in virtual time on the test raid level
// (netcode/tests/fixtures/levels/raid_test.json): a RaidHost and ClientSessions in one process over LoopTransport and NetSim,
// each client advanced once a rendered tick from a script, and the host's last 96 states (State, RaidState, DownState,
// DropsState, SearchState, BotsState, ArcherState, WanderState and StoreyState) to compare against.
#pragma once

#include "net/client_session.h"

#include "net/loop_transport.h"
#include "net/net_sim.h"

#include "combat/command.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <cstring>
#include <filesystem>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace net::testrig {

constexpr uint16_t kRaidPort = 7401;

inline const combat::PoseTexts &pose_texts() {
	static const combat::PoseTexts texts = [] {
		combat::PoseTexts t;
		std::string err;
		EXPECT_TRUE(combat::read_pose_dir(repo_dir::poses(), t, err)) << err;
		return t;
	}();
	return texts;
}

inline RaidConfig raid_config() {
	RaidConfig config;
	std::string err;
	EXPECT_TRUE(load_raid_config((repo_dir::poses() + "/net.json"), config, err)) << err;
	return config;
}

// Ana and Bo on two teams a step apart; the director spawns a grunt on tick 200 beside the level's monsters.
inline Roster test_roster() {
	Roster r;
	r.raid_id = 1;
	r.seed = 11;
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

// The running test's own directory under the temporary one, made if missing: ctest runs the tests in parallel
// processes, and two tests that dump a desync on the same tick must not share (or delete) one file.
inline std::string test_dir() {
	const testing::TestInfo *t = testing::UnitTest::GetInstance()->current_test_info();
	const std::string dir = testing::TempDir() + "combat_net_tests/" +
			(t != nullptr ? std::string(t->test_suite_name()) + "." + t->name() : std::string("no_test"));
	std::error_code ec;
	std::filesystem::create_directories(dir, ec);
	return dir;
}

// poses/net.json's "raid" and "client" (#679), states written to the test's own directory (test_dir).
inline ClientConfig client_config() {
	ClientConfig config;
	config.desync_dir = test_dir();
	std::string err;
	EXPECT_TRUE(load_client_config((repo_dir::poses() + "/net.json"), config, err)) << err;
	return config;
}

constexpr uint32_t bit(int command) { return 1u << command; }

// A player's input for the tick it is stamped with.
using Script = std::function<LocalInput(uint64_t tick)>;

// A click persists through wind-up. A single command bit without an order
// cannot start a basic, and clearing the order on the next tick cancels it.
inline Script attack_once(int target, uint64_t at) {
	return [target, at](uint64_t tick) {
		LocalInput in;
		in.order = {true, tick >= at && tick < at + 30 ? target : -1};
		in.commands = tick == at ? bit(combat::CMD_LIGHT) : 0;
		return in;
	};
}

// Alternate attack and reposition orders. Give each duel both movement and
// contact for the entire 30-second sync window, without ending the raid early.
inline LocalInput walk_and_swing_ana(uint64_t tick) {
	LocalInput in;
	in.move_x = (tick / 90) % 2 == 0 ? combat::Real(0.6) : combat::Real(-0.6);
	in.yaw = combat::Real(1.5);
	in.commands = tick % 180 == 40 ? bit(combat::CMD_LIGHT) : 0;
	in.order = {true, tick % 180 >= 40 && tick % 180 < 85 ? 1 : -1};
	return in;
}

inline LocalInput walk_and_swing_bo(uint64_t tick) {
	LocalInput in;
	in.move_z = (tick / 60) % 2 == 0 ? combat::Real(0.5) : combat::Real(-0.5);
	in.yaw = combat::Real(-1.5);
	in.commands = tick % 180 == 50 ? bit(combat::CMD_LIGHT) : 0;
	in.order = {true, tick % 180 >= 50 && tick % 180 < 95 ? 0 : -1};
	in.commands |= tick % 170 == 0 ? bit(combat::CMD_DODGE_BACK) : 0;
	return in;
}

// Stands still and presses `command` once, on `tick`.
inline Script press_once(int command, uint64_t at) {
	return [command, at](uint64_t tick) {
		LocalInput in;
		in.commands = tick == at ? bit(command) : 0;
		return in;
	};
}

// The pass-through sink: keeps the final events and the last advance's predicted ones, and hands the frame on to
// `forward` when set (the ledger's tests).
struct Recorder final : EventSink {
	void deliver(const SinkFrame &frame) override {
		final_events.insert(final_events.end(), frame.confirmed.begin(), frame.confirmed.end());
		last_predicted.assign(frame.predicted.begin(), frame.predicted.end());
		++advances;
		if (forward) {
			forward->deliver(frame);
		}
	}
	std::vector<combat::Event> final_events;
	std::vector<combat::Event> last_predicted;
	uint64_t advances = 0;
	EventSink *forward = nullptr;
};

// Between a client's session and its NetSim: flips the hash of the first tick packet confirming `at` or later.
class HashTamper final : public Transport {
public:
	HashTamper(Transport &inner, uint64_t at) :
			inner_(inner), at_(at) {}
	bool listen(uint16_t port) override { return inner_.listen(port); }
	PeerId connect(std::string_view host, uint16_t port) override { return inner_.connect(host, port); }
	void poll(std::vector<NetEvent> &events) override {
		const size_t from = events.size();
		inner_.poll(events);
		for (size_t i = from; i < events.size() && !done_; ++i) {
			ByteReader r(events[i].bytes);
			MessageId id = MessageId::kHello;
			TickPacket p;
			if (events[i].kind == NetEvent::Kind::kPacket && read_id(r, id) && id == MessageId::kTick &&
					decode_tick(r, p) && p.confirmed_through >= at_) {
				p.hash ^= 0x5a5a5a5au;
				ByteWriter w;
				ASSERT_TRUE(encode_tick(p, w));
				events[i].bytes = w.data();
				tampered_tick = p.confirmed_through;
				done_ = true;
			}
		}
	}
	bool send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) override {
		return inner_.send(peer, channel, bytes);
	}
	int rtt_ms(PeerId peer) const override { return inner_.rtt_ms(peer); }
	bool set_timeout_ms(PeerId peer, uint32_t ms) override { return inner_.set_timeout_ms(peer, ms); }
	void disconnect(PeerId peer) override { inner_.disconnect(peer); }
	const Clock &clock() const override { return inner_.clock(); }

	uint64_t tampered_tick = 0;

private:
	Transport &inner_;
	uint64_t at_;
	bool done_ = false;
};

// Puts a test's filter between a client's session and its route (#679).
using Wrap = std::function<std::unique_ptr<Transport>(Transport &route)>;

struct Player {
	std::unique_ptr<LoopTransport> wire;
	std::unique_ptr<NetSim> sim;
	std::unique_ptr<HashTamper> tamper;
	std::unique_ptr<Transport> filter;
	Recorder sink;
	std::unique_ptr<ClientSession> session;
	Script script;
	int64_t phase_us = 0; // when its frames start
	int64_t fast_ppm = 0; // how much faster than the host's its clock runs, in parts per million
	int64_t load_stall_us = 0; // once ready, its next frame (and its loaded) comes this much later (#881)
	int64_t loaded_stall_us = 0; // once its loaded has gone out, its next frame comes this much later (#870)
	bool catch_up = false; // after a stall, the frames it missed run back to back, as an engine's fixed step does (#870)
	bool loaded_first = false; // its loaded goes out before its frame's advance, as the game's Net before SimDriver (#907)
	int64_t frozen_until_us = 0; // a stall with catch_up: no frame before this
	uint64_t frames = 0;
	std::vector<int> steps; // what each advance stepped
	bool gone = false;      // cut off (#689): its session and socket are destroyed

	Transport &transport() {
		if (filter) {
			return *filter;
		}
		if (tamper) {
			return *tamper;
		}
		return sim ? static_cast<Transport &>(*sim) : *wire;
	}
};

struct HostCopy {
	combat::State state;
	combat::RaidState raid;
	combat::DownState down;
	combat::DropsState drops;
	combat::SearchState search;
	combat::BotsState bots;
	combat::ArcherState archer;
	combat::WanderState wander;
	combat::StoreyState storeys;
};

struct Rig {
	// `edit` changes the test roster before the host starts; `config` is the host's.
	explicit Rig(const std::string &netsim, const std::function<void(Roster &)> &edit = {},
			const RaidConfig &config = raid_config())
			: host(*server, config) {
		if (edit) {
			edit(roster);
		}
		std::string err;
		EXPECT_TRUE(load_net_profiles((repo_dir::poses() + "/net.json"), profiles, err)) << err;
		profile = NetSim::parse(netsim, profiles);
		EXPECT_TRUE(profile.has_value()) << netsim;
		EXPECT_TRUE(server->listen(kRaidPort));
		EXPECT_TRUE(host.start(roster, err)) << err;
	}

	Player &add(uint64_t ticket, Script script, int64_t phase_us, std::optional<uint64_t> tamper_at = {},
			const Wrap &wrap = {}) {
		auto p = std::make_unique<Player>();
		p->wire = network.endpoint();
		p->sim = std::make_unique<NetSim>(*p->wire, *profile, 91 + players.size());
		if (tamper_at) {
			p->tamper = std::make_unique<HashTamper>(*p->sim, *tamper_at);
		}
		if (wrap) { // over the tamper when there is one
			p->filter = wrap(p->tamper ? static_cast<Transport &>(*p->tamper) : *p->sim);
		}
		p->session = std::make_unique<ClientSession>(p->transport(), pose_texts(), client_config(), p->sink);
		EXPECT_TRUE(p->session->join("loop", kRaidPort, ticket));
		p->script = std::move(script);
		p->phase_us = phase_us;
		players.push_back(std::move(p));
		return *players.back();
	}

	// One millisecond: the host, then each client whose frame is due, then the byte-for-byte check.
	void run_ms() {
		const uint64_t before = host.world().tick();
		host.tick();
		if (host.world().tick() != before) {
			auto copy = std::make_unique<HostCopy>();
			copy->state = host.world().state();
			copy->raid = host.world().raid_state();
			copy->down = host.world().down_state();
			copy->drops = host.world().drops_state();
			copy->search = host.world().search_state();
			copy->bots = host.world().bots_state();
			copy->archer = host.world().archer_state();
			copy->wander = host.world().wander_state();
			copy->storeys = host.world().storey_state();
			host_copies[host.world().tick()] = std::move(copy);
			while (host_copies.size() > 96) {
				host_copies.erase(host_copies.begin());
			}
			if (on_host_tick) {
				on_host_tick(host.world().tick());
			}
		}
		const int64_t now = clock.now_us();
		for (size_t i = 0; i < players.size(); ++i) {
			Player &p = *players[i];
			if (p.gone) {
				continue;
			}
			const int64_t frame_us = static_cast<int64_t>(p.frames) * 1000000 * 1000000 / combat::kTickRate;
			const int64_t due = p.phase_us + frame_us / (1000000 + p.fast_ppm);
			if (now < due || now < p.frozen_until_us) {
				continue;
			}
			++p.frames;
			ClientSession &s = *p.session;
			if (p.loaded_first && s.ready()) {
				s.loaded();
			}
			p.steps.push_back(s.advance(p.script(s.present_tick() + 1)));
			if (p.load_stall_us > 0 && s.ready()) { // building the level stalls the main thread: no frame, no poll
				stall(p, now, p.load_stall_us);
				p.load_stall_us = 0;
			} else if (s.loaded() && p.loaded_stall_us > 0) { // the floor's first frames stall it again
				stall(p, now, p.loaded_stall_us);
				p.loaded_stall_us = 0;
			}
			compare(s);
			if (on_advance) {
				on_advance(i);
			}
		}
		clock.advance_ms(1);
	}

	// The player's game is gone (#689): its session and socket destroyed, which the host sees as a disconnect.
	void cut(size_t i) {
		Player &p = *players[i];
		p.session.reset();
		p.filter.reset();
		p.tamper.reset();
		p.sim.reset();
		p.wire.reset();
		p.gone = true;
	}

	// No frame for `us`; then the missed frames run a millisecond apart (catch_up) or are skipped.
	static void stall(Player &p, int64_t now, int64_t us) {
		if (p.catch_up) {
			p.frozen_until_us = now + us;
		} else {
			p.phase_us += us;
		}
	}

	void compare(const ClientSession &s) {
		const auto it = host_copies.find(s.confirmed_tick());
		if (!s.ready() || it == host_copies.end()) {
			return;
		}
		++compared;
		const auto *storeys = active_storeys(s.confirmed_world());
		const bool same = std::memcmp(&s.confirmed_world().state(), &it->second->state, sizeof(combat::State)) == 0 &&
				std::memcmp(&s.confirmed_world().raid_state(), &it->second->raid, sizeof(combat::RaidState)) == 0 &&
				std::memcmp(&s.confirmed_world().down_state(), &it->second->down, sizeof(combat::DownState)) == 0 &&
				std::memcmp(&s.confirmed_world().drops_state(), &it->second->drops, sizeof(combat::DropsState)) == 0 &&
				std::memcmp(&s.confirmed_world().search_state(), &it->second->search, sizeof(combat::SearchState)) == 0 &&
				std::memcmp(&s.confirmed_world().bots_state(), &it->second->bots, sizeof(combat::BotsState)) == 0 &&
				std::memcmp(&s.confirmed_world().archer_state(), &it->second->archer, sizeof(combat::ArcherState)) == 0 &&
				std::memcmp(&s.confirmed_world().wander_state(), &it->second->wander, sizeof(combat::WanderState)) == 0 &&
				(storeys == nullptr || std::memcmp(storeys, &it->second->storeys, sizeof(combat::StoreyState)) == 0);
		differ += same ? 0 : 1;
	}

	void run_until_host_at(uint64_t tick, int64_t limit_ms = 60000) {
		for (int64_t ms = 0; ms < limit_ms && host.world().tick() < tick; ++ms) {
			run_ms();
		}
	}

	void run_until_confirmed(uint64_t tick, int64_t limit_ms = 2000) {
		for (int64_t ms = 0; ms < limit_ms; ++ms) {
			bool done = true;
			for (const auto &p : players) {
				done = done && (p->gone || (p->session->ready() && p->session->confirmed_tick() >= tick));
			}
			if (done) {
				return;
			}
			run_ms();
		}
	}

	VirtualClock clock;
	LoopNetwork network{clock};
	std::unique_ptr<LoopTransport> server = network.endpoint();
	Roster roster = test_roster();
	RaidHost host;
	NetProfiles profiles;
	std::optional<NetSimConfig> profile;
	std::vector<std::unique_ptr<Player>> players;
	std::map<uint64_t, std::unique_ptr<HostCopy>> host_copies; // the host's last 96 ticks
	std::function<void(uint64_t)> on_host_tick;
	std::function<void(size_t)> on_advance;
	uint64_t compared = 0;
	uint64_t differ = 0;
};

} // namespace net::testrig
