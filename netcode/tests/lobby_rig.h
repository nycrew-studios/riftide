// The lobby tests' rig (#683, moved out of lobby_test.cpp for #2000, which is past its size limit): every client reaches
// the lobby through NetSim on poses/net.json's profile 80, the raid starter and the saves are in-memory fakes.
#pragma once

#include "net/lobby.h"
#include "net/loop_transport.h"
#include "net/net_sim.h"
#include "net/saves.h"

#include "combat/bots.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <map>
#include <memory>
#include <nlohmann/json.hpp>
#include <unistd.h>

namespace net {
namespace {

constexpr uint16_t kLobbyPort = 7300;
constexpr int64_t kSettleMs = 200; // past a round trip on profile 80 (40 +-5 ms each way)

struct FakeStarter final : RaidStarter {
	explicit FakeStarter(const Clock &c) :
			clock(c) {}
	void start(const RaidRequest &request) override { started.emplace_back(clock.now_us() / 1000, request); }
	void poll(std::vector<RaidReport> &reports) override {
		for (const RaidReport &r : pending) {
			if (r.kind == RaidReport::Kind::kReady) {
				ready.emplace(r.raid, r.port);
			} else if (r.kind == RaidReport::Kind::kEnd) {
				ready.erase(r.raid);
			}
		}
		reports.insert(reports.end(), pending.begin(), pending.end());
		pending.clear();
	}
	// As the process starter: only a raid that reported ready and has not ended takes a fresh ticket.
	bool reissue(uint32_t raid, const std::string &name, uint16_t &port, uint64_t &ticket) override {
		const auto it = ready.find(raid);
		if (it == ready.end()) {
			return false;
		}
		port = it->second;
		ticket = 900 + reissued.size();
		reissued.emplace_back(raid, name);
		return true;
	}
	const Clock &clock;
	std::vector<std::pair<int64_t, RaidRequest>> started; // (ms, request)
	std::vector<RaidReport> pending;                      // reported at the lobby's next update
	std::map<uint32_t, uint16_t> ready;                   // raid -> port, from its ready report to its end
	std::vector<std::pair<uint32_t, std::string>> reissued; // (raid, name): 900 was the first ticket, 901 the next
};

struct FakeSaves final : SaveStore {
	std::string unverified;
	bool verified_raider(std::string_view name) override { return name != unverified; }
	std::string open(std::string_view name) override { return "{\"save\": \"" + std::string(name) + "\"}"; }
	// As FileSaveStore with poses/save.json: body is the one choice field, female or male (#874).
	std::string set_choice(std::string_view name, std::string_view field, std::string_view value) override {
		if (field != "body") {
			return "field";
		}
		if (value != "female" && value != "male") {
			return "value";
		}
		bodies[std::string(name)] = std::string(value);
		return {};
	}
	// No saves here, so no friends (#1269): friends_test.cpp runs them on the real store.
	bool friends(std::string_view, FriendLists &) override { return false; }
	bool set_friends(std::string_view, const FriendLists &) override { return false; }
	// #1886: a result the starter settled, kept until it is shown, as FileSaveStore's last_raid; no save text, so no
	// save message.
	std::string take_result(std::string_view name) override {
		const auto it = unshown.find(std::string(name));
		if (it == unshown.end()) {
			return {};
		}
		std::string text = it->second;
		unshown.erase(it);
		return text;
	}
	// #2000: a player's kit value, the lobby's bracket: 0 unless a test sets it.
	int64_t kit_value(std::string_view name) override {
		const auto it = kits.find(std::string(name));
		return it == kits.end() ? 0 : it->second;
	}
	std::map<std::string, std::string> bodies;
	std::map<std::string, std::string> unshown;
	std::map<std::string, int64_t> kits;
};

LobbyMessage message(MessageId id, std::string name = {}) {
	LobbyMessage m;
	m.id = id;
	m.name = std::move(name);
	return m;
}

LobbyMessage hello_message(const Hello &hello) {
	LobbyMessage m;
	m.id = MessageId::kHello;
	m.hello = hello;
	return m;
}

LobbyMessage ready(bool on, bool fill = false, std::string preset = {}) {
	LobbyMessage m = message(MessageId::kReady);
	m.on = on;
	m.fill = fill;
	m.preset = std::move(preset);
	return m;
}

struct Client {
	std::unique_ptr<LoopTransport> wire;
	std::unique_ptr<NetSim> sim;
	PeerId lobby = kNoPeer;
	bool connected = false;
	bool dropped = false;
	bool refused_before_drop = false; // the kRefused was in `got` when kDisconnected arrived (#859)
	bool stalled = false; // its main thread is stuck (a scene load, a slow disk): it does not poll
	std::vector<LobbyMessage> got; // a save message (#1886) is in it as its id and text, its rev in revs
	std::vector<uint64_t> revs;

	void send(const LobbyMessage &m) { EXPECT_TRUE(sim->send(lobby, kChannelReliable, encode_lobby(m))); }
	const LobbyMessage *last(MessageId id) const {
		const auto it = std::find_if(got.rbegin(), got.rend(), [id](const LobbyMessage &m) { return m.id == id; });
		return it == got.rend() ? nullptr : &*it;
	}
	std::vector<std::string> squad() const {
		std::vector<std::string> names;
		for (const SquadMember &member : last(MessageId::kLobby)->view.squad) {
			names.push_back(member.name + (member.leader ? "*" : "") + (member.ready ? "+" : ""));
		}
		return names;
	}
};

struct Rig {
	// `developer`: as combat_server lobby --mode developer (#1468: a ready's preset is played).
	// `store`: the saves the lobby uses (#1886: the real store); none, the fake.
	explicit Rig(std::string join_code = {}, bool developer = false, SaveStore *store = nullptr) {
		std::string error;
		NetProfiles profiles;
		EXPECT_TRUE(load_net_profiles((repo_dir::poses() + "/net.json"), profiles, error)) << error;
		EXPECT_TRUE(load_lobby_config((repo_dir::poses() + "/net.json"), config, error)) << error;
		EXPECT_TRUE(combat::read_pose_dir(repo_dir::poses(), texts, error)) << error;
		config.join_code = std::move(join_code);
		config.developer = developer;
		profile = NetSim::parse("80", profiles).value();
		EXPECT_TRUE(server->listen(kLobbyPort));
		lobby = std::make_unique<Lobby>(*server, starter, store != nullptr ? *store : saves, config, texts);
	}

	void run_ms(int64_t ms) {
		for (int64_t i = 0; i < ms; ++i) {
			lobby->update();
			for (auto &client : clients) {
				if (client->stalled) {
					continue;
				}
				std::vector<NetEvent> events;
				client->sim->poll(events);
				for (const NetEvent &event : events) {
					client->connected |= event.kind == NetEvent::Kind::kConnected;
					if (event.kind == NetEvent::Kind::kDisconnected) {
						client->dropped = true;
						client->refused_before_drop = client->last(MessageId::kRefused) != nullptr;
					}
					if (event.kind == NetEvent::Kind::kPacket) {
						LobbyMessage m;
						SaveMessage save;
						if (decode_save(event.bytes, save)) {
							m.id = MessageId::kSave;
							m.text = save.text;
							client->revs.push_back(save.rev);
							EXPECT_EQ(save.rid, 0u);
						} else {
							EXPECT_TRUE(decode_lobby(event.bytes, m));
						}
						client->got.push_back(std::move(m));
					}
				}
			}
			clock.advance_ms(1);
		}
	}

	// Connects a client; its first poll comes after `stall_ms` (#881).
	Client &connect(int64_t stall_ms = 0) {
		auto client = std::make_unique<Client>();
		client->wire = network.endpoint();
		client->sim = std::make_unique<NetSim>(*client->wire, profile, ++seeds);
		client->lobby = client->sim->connect("loop", kLobbyPort);
		client->stalled = true;
		clients.push_back(std::move(client));
		run_ms(stall_ms);
		clients.back()->stalled = false;
		run_ms(kSettleMs);
		EXPECT_TRUE(clients.back()->connected);
		return *clients.back();
	}

	Client &login(const std::string &name, const std::string &code = {}) {
		return login_with(make_hello(name, code, texts));
	}

	Client &login_with(const Hello &hello) {
		Client &c = connect();
		c.send(hello_message(hello));
		run_ms(kSettleMs);
		return c;
	}

	// a invites the others, they accept: one squad, a leads.
	void squad(Client &a, const std::vector<Client *> &others) {
		const std::string leader = a.last(MessageId::kWelcome)->name;
		for (Client *other : others) {
			a.send(message(MessageId::kInvite, other->last(MessageId::kWelcome)->name));
		}
		run_ms(kSettleMs);
		for (Client *other : others) { // one at a time: the oldest member is the first to accept
			other->send(message(MessageId::kAccept, leader));
			run_ms(kSettleMs);
		}
	}

	int64_t wait_ms() const { return int64_t{config.queue_wait_s} * 1000; }

	combat::PoseTexts texts;
	VirtualClock clock;
	LoopNetwork network{clock};
	std::unique_ptr<LoopTransport> server = network.endpoint();
	FakeStarter starter{clock};
	FakeSaves saves;
	LobbyConfig config;
	NetSimConfig profile;
	std::unique_ptr<Lobby> lobby;
	std::vector<std::unique_ptr<Client>> clients;
	uint64_t seeds = 1;
};

// #1378: Fill squad. The names of each team a raid request holds, in team order.
std::vector<std::vector<std::string>> teams_of(const RaidRequest &request) {
	std::vector<std::vector<std::string>> teams;
	for (size_t i = 0; i < request.squads.size(); ++i) {
		EXPECT_EQ(request.squads[i].team, i + 1);
		teams.push_back(request.squads[i].names);
	}
	return teams;
}

} // namespace
} // namespace net
