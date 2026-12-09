// The lobby's friends (#1269), on the real saves (FileSaveStore, poses/save.json) in a temporary directory: a request,
// its accept, a decline, a remove, a request taken back, the refusals' words, who is online and in a raid, a request
// to a player who is offline, and the lists kept across a lobby restart. Clients reach the lobby over LoopTransport
// in virtual time; the raid starter starts nothing.
#include "net/lobby.h"
#include "net/loop_transport.h"
#include "net/saves.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <filesystem>
#include <memory>
#include <unistd.h>

namespace net {
namespace {

namespace fs = std::filesystem;

constexpr uint16_t kPort = 7310;
constexpr int64_t kSettleMs = 20;

struct QuietStarter final : RaidStarter {
	void start(const RaidRequest &request) override { started.push_back(request); }
	bool reissue(uint32_t, const std::string &, uint16_t &, uint64_t &) override { return false; }
	void poll(std::vector<RaidReport> &reports) override {
		reports.insert(reports.end(), pending.begin(), pending.end());
		pending.clear();
	}
	std::vector<RaidRequest> started;
	std::vector<RaidReport> pending;
};

struct Client {
	std::unique_ptr<LoopTransport> wire;
	PeerId lobby = kNoPeer;
	std::vector<LobbyMessage> got;

	const LobbyMessage *last(MessageId id) const {
		for (auto it = got.rbegin(); it != got.rend(); ++it) {
			if (it->id == id) {
				return &*it;
			}
		}
		return nullptr;
	}
	// The last friends message as words: "bob:online cat:raid dan:offline | in: eve | out: fay".
	std::string friends() const {
		const LobbyMessage *m = last(MessageId::kFriends);
		if (m == nullptr) {
			return "none";
		}
		std::string out;
		for (const FriendEntry &f : m->friends.list) {
			out += f.name + (f.in_raid ? ":raid " : (f.online ? ":online " : ":offline "));
		}
		out += "| in:";
		for (const std::string &n : m->friends.requests_in) {
			out += " " + n;
		}
		out += " | out:";
		for (const std::string &n : m->friends.requests_out) {
			out += " " + n;
		}
		return out;
	}
	std::string refusal() const {
		const LobbyMessage *m = last(MessageId::kRefused);
		return m == nullptr ? std::string() : m->text;
	}
};

struct Friends : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() / ("combat_friends_test_" + std::to_string(getpid()) + "_" + ::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string error;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, error)) << error;
		ASSERT_TRUE(load_lobby_config((repo_dir::poses() + "/net.json"), config, error)) << error;
		ASSERT_TRUE(combat::read_pose_dir(repo_dir::poses(), texts, error)) << error;
		start_lobby();
	}
	void TearDown() override { fs::remove_all(dir); }

	// A lobby process's life: its listener, its saves' store and the lobby, on the saves directory that stays.
	void start_lobby() {
		server = network.endpoint();
		ASSERT_TRUE(server->listen(kPort));
		saves = std::make_unique<FileSaveStore>(dir.string(), rules, [] { return int64_t{1794524400}; });
		lobby = std::make_unique<Lobby>(*server, starter, *saves, config, texts);
	}
	void stop_lobby() {
		lobby.reset();
		saves.reset();
		server.reset();
		clients.clear();
	}

	void run(int64_t ms = kSettleMs) {
		for (int64_t i = 0; i < ms; ++i) {
			lobby->update();
			for (auto &client : clients) {
				std::vector<NetEvent> events;
				client->wire->poll(events);
				for (const NetEvent &event : events) {
					SaveMessage save; // #1886: the save after a raid's end; these tests read the lobby's own messages
					if (event.kind == NetEvent::Kind::kPacket && !decode_save(event.bytes, save)) {
						LobbyMessage m;
						EXPECT_TRUE(decode_lobby(event.bytes, m));
						client->got.push_back(std::move(m));
					}
				}
			}
			clock.advance_ms(1);
		}
	}

	Client &login(const std::string &name) {
		auto client = std::make_unique<Client>();
		client->wire = network.endpoint();
		client->lobby = client->wire->connect("loop", kPort);
		clients.push_back(std::move(client));
		Client &c = *clients.back();
		run();
		LobbyMessage hello;
		hello.id = MessageId::kHello;
		hello.hello = make_hello(name, {}, texts);
		send(c, hello);
		EXPECT_NE(c.last(MessageId::kWelcome), nullptr) << name;
		return c;
	}
	void logout(Client &c) {
		c.wire->disconnect(c.lobby);
		run();
	}
	void send(Client &c, const LobbyMessage &m) {
		EXPECT_TRUE(c.wire->send(c.lobby, kChannelReliable, encode_lobby(m)));
		run();
	}
	void say(Client &c, MessageId id, const std::string &name) {
		LobbyMessage m;
		m.id = id;
		m.name = name;
		send(c, m);
	}

	fs::path dir;
	SaveRules rules;
	LobbyConfig config;
	combat::PoseTexts texts;
	VirtualClock clock;
	LoopNetwork network{clock};
	QuietStarter starter;
	std::unique_ptr<LoopTransport> server;
	std::unique_ptr<FileSaveStore> saves;
	std::unique_ptr<Lobby> lobby;
	std::vector<std::unique_ptr<Client>> clients;
};

TEST_F(Friends, ARequestAcceptedMakesFriendsBothWays) {
	Client &ann = login("ann");
	Client &bob = login("bob");
	EXPECT_EQ(ann.friends(), "| in: | out:"); // at login: nobody yet
	say(ann, MessageId::kFriendRequest, "Bob"); // names are case-blind
	EXPECT_EQ(ann.friends(), "| in: | out: bob");
	EXPECT_EQ(bob.friends(), "| in: ann | out:");
	say(bob, MessageId::kFriendAccept, "ann");
	EXPECT_EQ(ann.friends(), "bob:online | in: | out:");
	EXPECT_EQ(bob.friends(), "ann:online | in: | out:");
	EXPECT_EQ(ann.refusal(), "");
	EXPECT_EQ(bob.refusal(), "");
}

TEST_F(Friends, RefusalsComeInWords) {
	Client &ann = login("ann");
	Client &bob = login("bob");
	say(ann, MessageId::kFriendRequest, "zed");
	EXPECT_EQ(ann.refusal(), "No player is named zed.");
	EXPECT_EQ(ann.last(MessageId::kRefused)->about, MessageId::kFriendRequest);
	EXPECT_FALSE(fs::exists(dir / "zed.json")); // a request never starts a save
	say(ann, MessageId::kFriendRequest, "no spaces");
	EXPECT_EQ(ann.refusal(), "That is not a player's name: 3 to 16 letters, digits, _ or -.");
	say(ann, MessageId::kFriendRequest, "ann");
	EXPECT_EQ(ann.refusal(), "You cannot add yourself.");
	say(ann, MessageId::kFriendAccept, "bob");
	EXPECT_EQ(ann.refusal(), "bob has not asked to be your friend.");
	say(ann, MessageId::kFriendRequest, "bob");
	say(ann, MessageId::kFriendRequest, "bob");
	EXPECT_EQ(ann.refusal(), "You already asked bob.");
	say(bob, MessageId::kFriendAccept, "ann");
	say(ann, MessageId::kFriendRequest, "bob");
	EXPECT_EQ(ann.refusal(), "bob is already your friend.");
	EXPECT_EQ(ann.friends(), "bob:online | in: | out:");
}

TEST_F(Friends, ADeclineARemoveAndARequestTakenBack) {
	Client &ann = login("ann");
	Client &bob = login("bob");
	say(ann, MessageId::kFriendRequest, "bob");
	say(bob, MessageId::kFriendDecline, "ann");
	EXPECT_EQ(ann.friends(), "| in: | out:");
	EXPECT_EQ(bob.friends(), "| in: | out:");

	say(ann, MessageId::kFriendRequest, "bob"); // a remove takes a waiting request back
	say(ann, MessageId::kFriendRemove, "bob");
	EXPECT_EQ(ann.friends(), "| in: | out:");
	EXPECT_EQ(bob.friends(), "| in: | out:");

	say(ann, MessageId::kFriendRequest, "bob"); // each asking the other is a yes
	say(bob, MessageId::kFriendRequest, "ann");
	EXPECT_EQ(ann.friends(), "bob:online | in: | out:");
	EXPECT_EQ(bob.friends(), "ann:online | in: | out:");
	say(bob, MessageId::kFriendRemove, "ann");
	EXPECT_EQ(ann.friends(), "| in: | out:");
	EXPECT_EQ(bob.friends(), "| in: | out:");
	EXPECT_EQ(ann.refusal(), "");
	EXPECT_EQ(bob.refusal(), "");
}

TEST_F(Friends, AFriendIsOnlineInARaidOrOffline) {
	Client &ann = login("ann");
	Client &bob = login("bob");
	say(ann, MessageId::kFriendRequest, "bob");
	say(bob, MessageId::kFriendAccept, "ann");

	LobbyMessage ready;
	ready.id = MessageId::kReady;
	ready.on = true;
	send(bob, ready);
	run(int64_t{config.queue_wait_s} * 1000); // the queue's wait: bob's squad of one starts alone
	ASSERT_EQ(starter.started.size(), 1u);
	EXPECT_EQ(ann.friends(), "bob:raid | in: | out:");
	say(bob, MessageId::kFriendRemove, "zed"); // a friend message is taken in a raid: nothing to remove, no refusal
	EXPECT_EQ(bob.refusal(), "");

	RaidReport end;
	end.kind = RaidReport::Kind::kEnd;
	end.raid = starter.started[0].raid;
	starter.pending.push_back(end);
	run();
	EXPECT_EQ(ann.friends(), "bob:online | in: | out:");

	logout(bob);
	EXPECT_EQ(ann.friends(), "bob:offline | in: | out:");
	Client &bob_again = login("bob");
	EXPECT_EQ(ann.friends(), "bob:online | in: | out:");
	EXPECT_EQ(bob_again.friends(), "ann:online | in: | out:");
}

TEST_F(Friends, ARequestWaitsForAnOfflinePlayerAndTheListsOutliveTheLobby) {
	{
		Client &bob = login("bob"); // bob has a save, and is away when ann asks
		logout(bob);
		Client &ann = login("ann");
		Client &cat = login("cat");
		say(ann, MessageId::kFriendRequest, "bob");
		say(ann, MessageId::kFriendRequest, "cat");
		say(cat, MessageId::kFriendAccept, "ann");
		EXPECT_EQ(ann.friends(), "cat:online | in: | out: bob");
	}
	stop_lobby();
	start_lobby();
	Client &bob = login("bob");
	EXPECT_EQ(bob.friends(), "| in: ann | out:");
	say(bob, MessageId::kFriendAccept, "ann"); // ann is offline now: her save takes it
	EXPECT_EQ(bob.friends(), "ann:offline | in: | out:");
	Client &ann = login("ann");
	EXPECT_EQ(ann.friends(), "bob:online cat:offline | in: | out:");
	EXPECT_EQ(bob.friends(), "ann:online | in: | out:");

	stop_lobby();
	start_lobby();
	Client &cat = login("cat");
	EXPECT_EQ(cat.friends(), "ann:offline | in: | out:");
}

TEST_F(Friends, ASaveFromBeforeFriendsGainsTheListsAndABadListIsRefused) {
	Client &ann = login("ann");
	FriendLists lists;
	ASSERT_TRUE(saves->friends("ann", lists));
	EXPECT_TRUE(lists.friends.empty());
	EXPECT_FALSE(saves->friends("zed", lists)); // no save by that name
	lists.friends = {"cat", "bob"}; // not sorted
	EXPECT_FALSE(saves->set_friends("ann", lists));
	lists.friends = {"Bob"}; // not as the lobby writes a name
	EXPECT_FALSE(saves->set_friends("ann", lists));
	lists.friends = {"bob", "cat"};
	EXPECT_TRUE(saves->set_friends("ann", lists));
	EXPECT_FALSE(saves->set_friends("zed", lists));
	FriendLists back;
	ASSERT_TRUE(saves->friends("ann", back));
	EXPECT_EQ(back.friends, lists.friends);
	EXPECT_EQ(ann.refusal(), "");
}

} // namespace
} // namespace net
