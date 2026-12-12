// The lobby's account requests (#1889, net/lobby.h, Account requests), on the real saves (FileSaveStore with a journal)
// in a temporary directory: a move answers save {rev + 1, the request's rid} and writes one journal row; a stale rev,
// an unknown op and a player in a raid are each refused in words about "account" and write nothing; a malformed
// account message, or one before the welcome, ends the connection. Clients reach the lobby over LoopTransport in
// virtual time; the raid starter only records. Its own file: lobby_test.cpp is past its size limit.
#include "net/journal.h"
#include "net/lobby.h"
#include "net/loop_transport.h"
#include "net/saves.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <memory>
#include <nlohmann/json.hpp>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

constexpr uint16_t kPort = 7312;
constexpr int64_t kSettleMs = 20;
constexpr int64_t kNow = 1794524400; // 2026-11-12T23:00:00Z

struct RecordingStarter final : RaidStarter {
	void start(const RaidRequest &request) override { started.push_back(request); }
	bool reissue(uint32_t, const std::string &, uint16_t &, uint64_t &) override { return false; }
	void poll(std::vector<RaidReport> &) override {}
	std::vector<RaidRequest> started;
};

struct Client {
	std::unique_ptr<LoopTransport> wire;
	PeerId lobby = kNoPeer;
	bool dropped = false;
	std::vector<LobbyMessage> got;
	std::vector<SaveMessage> saves;
	std::vector<std::string> markets; // #1799: each market view's text

	std::string refusal_about(MessageId about) const {
		for (auto it = got.rbegin(); it != got.rend(); ++it) {
			if (it->id == MessageId::kRefused && it->about == about) {
				return it->text;
			}
		}
		return {};
	}
	std::string refusal() const {
		for (auto it = got.rbegin(); it != got.rend(); ++it) {
			if (it->id == MessageId::kRefused) {
				EXPECT_EQ(it->about, MessageId::kAccount);
				return it->text;
			}
		}
		return {};
	}
};

struct LobbyAccount : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() / ("combat_lobby_account_test_" + std::to_string(getpid()) + "_" + ::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string error;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, error)) << error;
		ASSERT_TRUE(load_lobby_config((repo_dir::poses() + "/net.json"), config, error)) << error;
		ASSERT_TRUE(combat::read_pose_dir(repo_dir::poses(), texts, error)) << error;
		server = network.endpoint();
		ASSERT_TRUE(server->listen(kPort));
		saves = std::make_unique<FileSaveStore>((dir / "saves").string(), rules, [] { return kNow; });
		saves->set_journal(Journal((dir / "journal").string(), [] { return kNow * 1000; }));
		ASSERT_TRUE(saves->set_market((dir / "state" / "market.json").string(), error)) << error; // #1799
		lobby = std::make_unique<Lobby>(*server, starter, *saves, config, texts);
	}
	void TearDown() override { fs::remove_all(dir); }

	void run(int64_t ms = kSettleMs) {
		for (int64_t i = 0; i < ms; ++i) {
			lobby->update();
			for (auto &client : clients) {
				std::vector<NetEvent> events;
				client->wire->poll(events);
				for (const NetEvent &event : events) {
					client->dropped |= event.kind == NetEvent::Kind::kDisconnected;
					if (event.kind != NetEvent::Kind::kPacket) {
						continue;
					}
					SaveMessage save;
					LobbyMessage m;
					std::string view;
					if (decode_save(event.bytes, save)) {
						client->saves.push_back(save);
					} else if (decode_market_text(event.bytes, MessageId::kMarket, view)) {
						client->markets.push_back(view);
					} else if (decode_lobby(event.bytes, m)) {
						client->got.push_back(std::move(m));
					} else {
						ADD_FAILURE() << "a packet that is neither a save nor a lobby message";
					}
				}
			}
			clock.advance_ms(1);
		}
	}
	Client &connect() {
		auto client = std::make_unique<Client>();
		client->wire = network.endpoint();
		client->lobby = client->wire->connect("loop", kPort);
		clients.push_back(std::move(client));
		run();
		return *clients.back();
	}
	Client &login(const std::string &name) {
		Client &c = connect();
		LobbyMessage hello;
		hello.id = MessageId::kHello;
		hello.hello = make_hello(name, {}, texts);
		EXPECT_TRUE(c.wire->send(c.lobby, kChannelReliable, encode_lobby(hello)));
		run();
		return c;
	}
	void send_bytes(Client &c, const std::vector<uint8_t> &bytes) {
		c.got.clear();
		c.saves.clear();
		EXPECT_TRUE(c.wire->send(c.lobby, kChannelReliable, bytes));
		run();
	}
	void account(Client &c, uint32_t rid, uint64_t rev, const std::string &op, const json &args) {
		std::vector<uint8_t> bytes;
		ASSERT_TRUE(encode_account(AccountMessage{rid, rev, op, args.dump()}, bytes));
		send_bytes(c, bytes);
	}
	json read(const std::string &name) const {
		return json::parse(std::ifstream(dir / "saves" / (name + ".json")), nullptr, false);
	}
	void write(const std::string &name, const json &save) const {
		std::ofstream(dir / "saves" / (name + ".json")) << save.dump();
	}
	void set_verified(const std::string &name, bool verified) const {
		json save = read(name);
		save["verified_raider"] = verified ? 1 : 0;
		write(name, save);
	}
	void ready_on(Client &c, const std::string &preset) {
		LobbyMessage request;
		request.id = MessageId::kReady;
		request.on = true;
		request.preset = preset;
		send_bytes(c, encode_lobby(request));
	}
	void form_party(Client &ann, Client &bob) {
		LobbyMessage request;
		request.id = MessageId::kInvite;
		request.name = "bob";
		send_bytes(ann, encode_lobby(request));
		request.id = MessageId::kAccept;
		request.name = "ann";
		send_bytes(bob, encode_lobby(request));
		ASSERT_TRUE(bob.refusal_about(MessageId::kAccept).empty());
	}
	void expect_queued(const Client &c, const std::string &preset, size_t members) const {
		const auto view = std::find_if(c.got.rbegin(), c.got.rend(),
				[](const LobbyMessage &m) { return m.id == MessageId::kLobby; });
		ASSERT_NE(view, c.got.rend());
		EXPECT_EQ(view->view.preset, preset);
		EXPECT_EQ(view->view.queue_squads, 1u);
		ASSERT_EQ(view->view.squad.size(), members);
		for (const auto &member : view->view.squad) {
			EXPECT_TRUE(member.ready) << member.name;
		}
	}
	// `name`'s save with an arming sword in stash slot 0 and a fir Foundry blade in slot 1; its rev.
	uint64_t give_two(const std::string &name) const {
		json save = read(name);
		save["stash"] = json::array({{{"id", "arming_sword"}, {"fir", false}}, {{"id", "foundry_blade"}, {"fir", true}}});
		write(name, save);
		return save["rev"].get<uint64_t>();
	}
	std::vector<json> rows() const {
		std::vector<json> out;
		std::ifstream file(dir / "journal" / "2026-11-12.jsonl");
		for (std::string line; std::getline(file, line);) {
			const json row = json::parse(line, nullptr, false);
			if (row.contains("op") && row["op"] != "open") {
				out.push_back(row);
			}
		}
		return out;
	}

	fs::path dir;
	SaveRules rules;
	LobbyConfig config;
	combat::PoseTexts texts;
	VirtualClock clock;
	LoopNetwork network{clock};
	RecordingStarter starter;
	std::unique_ptr<LoopTransport> server;
	std::unique_ptr<FileSaveStore> saves;
	std::unique_ptr<Lobby> lobby;
	std::vector<std::unique_ptr<Client>> clients;
};

const json kSwap{{"from", "stash:0"}, {"to", "stash:1"}};

TEST_F(LobbyAccount, AMoveAnswersTheSaveWithItsRevAndRidAndOneJournalRow) {
	Client &ann = login("ann");
	const uint64_t rev = give_two("ann");
	account(ann, 7, rev, "move", kSwap);
	EXPECT_EQ(ann.refusal(), "");
	ASSERT_EQ(ann.saves.size(), 1u);
	EXPECT_EQ(ann.saves[0].rev, rev + 1);
	EXPECT_EQ(ann.saves[0].rid, 7u);
	const json save = read("ann");
	EXPECT_EQ(save["rev"], rev + 1);
	EXPECT_EQ(save["stash"][0]["id"], "foundry_blade");
	EXPECT_EQ(save["stash"][1]["id"], "arming_sword");
	EXPECT_EQ(json::parse(ann.saves[0].text, nullptr, false)["stash"], save["stash"]);
	const std::vector<json> journal = rows();
	ASSERT_EQ(journal.size(), 1u);
	EXPECT_EQ(journal[0]["op"], "move");
	EXPECT_EQ(journal[0]["rid"], 7);
	EXPECT_EQ(journal[0]["rev"], rev + 1);
	EXPECT_EQ(journal[0]["items"].size(), 4u);
}

TEST_F(LobbyAccount, AStaleRevAnUnknownOpAndARefusedMoveWriteNothing) {
	Client &ann = login("ann");
	const uint64_t rev = give_two("ann");
	const std::string before = read("ann").dump();
	account(ann, 1, rev + 1, "move", kSwap);
	EXPECT_EQ(ann.refusal(), "stale");
	account(ann, 2, rev, "melt", kSwap);
	EXPECT_EQ(ann.refusal(), account::kUnknownOp);
	account(ann, 3, rev, "move", json{{"from", "stash:0"}, {"to", "worn:head"}});
	EXPECT_EQ(ann.refusal(), "That does not go in the head slot.");
	account(ann, 4, rev, "move", json{{"from", "stash:9"}, {"to", "stash:0"}});
	EXPECT_EQ(ann.refusal(), "There is nothing there to move.");
	EXPECT_TRUE(ann.saves.empty());
	EXPECT_EQ(read("ann").dump(), before);
	EXPECT_TRUE(rows().empty());
	EXPECT_FALSE(ann.dropped);
}

TEST_F(LobbyAccount, NothingMovesInARaid) {
	Client &ann = login("ann");
	const uint64_t rev = give_two("ann");
	LobbyMessage ready;
	ready.id = MessageId::kReady;
	ready.on = true;
	EXPECT_TRUE(ann.wire->send(ann.lobby, kChannelReliable, encode_lobby(ready)));
	run(static_cast<int64_t>(config.queue_wait_s) * 1000 + kSettleMs);
	ASSERT_EQ(starter.started.size(), 1u);
	const std::string before = read("ann").dump();
	account(ann, 1, rev, "move", kSwap);
	EXPECT_EQ(ann.refusal(), "In a raid.");
	EXPECT_EQ(read("ann").dump(), before);
}

TEST_F(LobbyAccount, AnEscrowedSaveRefusesAMove) {
	Client &ann = login("ann");
	const uint64_t rev = give_two("ann");
	SavedKit kit;
	std::string err;
	ASSERT_TRUE(saves->escrow("ann", 5, kit, err)) << err;
	account(ann, 1, rev + 1, "move", kSwap);
	EXPECT_EQ(ann.refusal(), "In a raid.");
}

TEST_F(LobbyAccount, AMalformedAccountMessageOrOneBeforeTheWelcomeEndsTheConnection) {
	Client &ann = login("ann");
	ByteWriter w; // an op one byte past its limit, written by hand
	write_id(w, MessageId::kAccount);
	w.write_u32(1);
	w.write_varint(0);
	const std::string op(kMaxAccountOpBytes + 1, 'm');
	w.write_varint(op.size());
	w.write_bytes(std::span<const uint8_t>(reinterpret_cast<const uint8_t *>(op.data()), op.size()));
	w.write_varint(2);
	w.write_bytes(std::span<const uint8_t>(reinterpret_cast<const uint8_t *>("{}"), 2));
	send_bytes(ann, w.data());
	EXPECT_TRUE(ann.dropped);
	Client &early = connect();
	std::vector<uint8_t> bytes;
	ASSERT_TRUE(encode_account(AccountMessage{1, 0, "move", kSwap.dump()}, bytes));
	send_bytes(early, bytes);
	EXPECT_TRUE(early.dropped);
}

// #1891: a buy through the lobby answers the save with the gold spent and journals its gold, tagged sink:buy.
TEST_F(LobbyAccount, ABuyIsJournaledWithItsGold) {
	Client &ann = login("ann");
	const json before = read("ann");
	account(ann, 3, before["rev"].get<uint64_t>(), "buy", json{{"vendor", "hob_tallow"}, {"id", "healing_potion"}});
	EXPECT_EQ(ann.refusal(), "");
	ASSERT_EQ(ann.saves.size(), 1u);
	EXPECT_EQ(read("ann")["gold"], before["gold"].get<int64_t>() - 35);
	const std::vector<json> journal = rows();
	ASSERT_EQ(journal.size(), 1u);
	EXPECT_EQ(journal[0]["op"], "buy");
	EXPECT_EQ(journal[0]["gold"], json::array({{{"d", -35}, {"tag", "sink:buy:hob_tallow"}}}));
}

// #1891: merchants.json is pinned in the hello; a client whose merchants.json differs, or who sends none, is refused
// `data: merchants.json`; the same file is welcomed.
TEST_F(LobbyAccount, AHelloWithOtherPricesIsRefused) {
	lobby->pin("merchants.json", "{\"merchants\": []}");
	const auto hello_with = [this](const std::string &name, const char *merchants) {
		Client &c = connect();
		LobbyMessage hello;
		hello.id = MessageId::kHello;
		hello.hello = make_hello(name, {}, texts);
		if (merchants != nullptr) {
			pin_text(hello.hello, "merchants.json", merchants);
		}
		EXPECT_TRUE(c.wire->send(c.lobby, kChannelReliable, encode_lobby(hello)));
		run();
		const auto refused = std::find_if(c.got.begin(), c.got.end(),
				[](const LobbyMessage &m) { return m.id == MessageId::kRefused; });
		return refused == c.got.end() ? std::string() : refused->text;
	};
	EXPECT_EQ(hello_with("ann", "{\"merchants\": [{}]}"), "data: merchants.json");
	EXPECT_EQ(hello_with("bob", nullptr), "data: merchants.json");
	EXPECT_EQ(hello_with("cid", "{\"merchants\": []}"), "");
	EXPECT_EQ(hello_with("dee", "{\"merchants\": []}\r"), ""); // a CR is not hashed: CRLF and LF checkouts agree
	EXPECT_EQ(hello_with("eve", "{\"merchants\": []}\n"), "data: merchants.json");
}

// #25: the lobby must use the saved entitlement and the leader's map for the whole squad.
constexpr const char *kMapRefusal = "Verified Raider status required for this map.";

TEST_F(LobbyAccount, EveryHighRiskPresetRequiresVerifiedRaider) {
	Client &ann = login("ann");
	set_verified("ann", false);
	for (const char *preset : {"obsidian_citadel", "obsidian_citadel_solos", "obsidian_citadel_trios"}) {
		SCOPED_TRACE(preset);
		ready_on(ann, preset);
		EXPECT_EQ(ann.refusal_about(MessageId::kReady), kMapRefusal);
	}
	EXPECT_TRUE(rows().empty());
	set_verified("ann", true);
	ready_on(ann, "obsidian_citadel_solos");
	EXPECT_TRUE(ann.refusal_about(MessageId::kReady).empty());
	expect_queued(ann, "obsidian_citadel_solos", 1);
}

TEST_F(LobbyAccount, HighRiskChecksTheMemberEvenWhenTheyRequestFrontier) {
	Client &ann = login("ann");
	Client &bob = login("bob");
	form_party(ann, bob);
	set_verified("ann", true);
	set_verified("bob", false);
	ready_on(ann, "obsidian_citadel_trios");
	EXPECT_EQ(ann.refusal_about(MessageId::kReady), kMapRefusal);
	set_verified("bob", true);
	ready_on(ann, "obsidian_citadel_trios");
	ASSERT_TRUE(ann.refusal_about(MessageId::kReady).empty());
	set_verified("bob", false);
	ready_on(bob, "rupture_valley_trios");
	EXPECT_EQ(bob.refusal_about(MessageId::kReady), kMapRefusal);
	set_verified("bob", true);
	ready_on(bob, "rupture_valley_trios");
	expect_queued(bob, "obsidian_citadel_trios", 2);
}

TEST_F(LobbyAccount, MixedPartyCanQueueFrontierButCannotSwitchToHighRiskWhileReady) {
	Client &ann = login("ann");
	Client &bob = login("bob");
	form_party(ann, bob);
	set_verified("ann", true);
	set_verified("bob", false);
	ready_on(bob, "rupture_valley_trios");
	ready_on(ann, "rupture_valley_trios");
	expect_queued(ann, "rupture_valley_trios", 2);
	LobbyMessage change;
	change.id = MessageId::kProfile;
	change.name = "preset";
	change.text = "obsidian_citadel_trios";
	send_bytes(ann, encode_lobby(change));
	EXPECT_EQ(ann.refusal_about(MessageId::kProfile), kMapRefusal);
	ready_on(ann, "obsidian_citadel_trios");
	EXPECT_EQ(ann.refusal_about(MessageId::kReady), kMapRefusal);
	run(1100); // Wait for the next queue countdown broadcast.
	expect_queued(ann, "rupture_valley_trios", 2);
}

TEST_F(LobbyAccount, PromotionCannotRequeueAnUnverifiedMemberOnTheirPreviousHighRiskMap) {
	Client &ann = login("ann");
	Client &bob = login("bob");
	set_verified("bob", true);
	LobbyMessage change;
	change.id = MessageId::kProfile;
	change.name = "preset";
	change.text = "obsidian_citadel_trios";
	send_bytes(bob, encode_lobby(change));
	ASSERT_TRUE(bob.refusal_about(MessageId::kProfile).empty());
	form_party(ann, bob);
	set_verified("bob", false);
	ready_on(ann, "rupture_valley_trios");
	ready_on(bob, "rupture_valley_trios");
	expect_queued(bob, "rupture_valley_trios", 2);

	LobbyMessage leave;
	leave.id = MessageId::kLeave;
	send_bytes(ann, encode_lobby(leave));
	const auto view = std::find_if(bob.got.rbegin(), bob.got.rend(),
			[](const LobbyMessage &m) { return m.id == MessageId::kLobby; });
	ASSERT_NE(view, bob.got.rend());
	ASSERT_EQ(view->view.squad.size(), 1u);
	EXPECT_TRUE(view->view.squad.front().leader);
	EXPECT_FALSE(view->view.squad.front().ready);
	EXPECT_EQ(view->view.queue_squads, 0u);
}

// #1799: market_query answers the view (a listing made through an account request shows in it) or a refusal about
// market_query in words: below the market's level, and in a raid.
TEST_F(LobbyAccount, TheMarketQueryAnswersTheViewOrWhyNot) {
	Client &ann = login("ann");
	json unverified = read("ann");
	unverified["verified_raider"] = 0;
	write("ann", unverified);
	std::vector<uint8_t> query;
	ASSERT_TRUE(encode_market_text(MessageId::kMarketQuery, "", query));
	send_bytes(ann, query);
	EXPECT_EQ(ann.refusal_about(MessageId::kMarketQuery), "Verified Raider status required to use the Player Market.");
	json save = read("ann");
	save["verified_raider"] = 1;
	save["level"] = 10;
	save["stash"] = json::array({{{"id", "gilded_seal"}, {"fir", true}}});
	write("ann", save);
	account(ann, 1, save["rev"].get<uint64_t>(), "market_list", json{{"from", "stash:0"}, {"price", 300}});
	EXPECT_EQ(ann.refusal(), "");
	send_bytes(ann, query);
	ASSERT_EQ(ann.markets.size(), 1u);
	const json view = json::parse(ann.markets[0], nullptr, false);
	ASSERT_EQ(view["listings"].size(), 1u);
	EXPECT_EQ(view["listings"][0]["item"], "gilded_seal");
	EXPECT_TRUE(view["listings"][0]["own"].get<bool>());
	EXPECT_EQ(view["slots_used"], 1);
	LobbyMessage ready;
	ready.id = MessageId::kReady;
	ready.on = true;
	EXPECT_TRUE(ann.wire->send(ann.lobby, kChannelReliable, encode_lobby(ready)));
	run(static_cast<int64_t>(config.queue_wait_s) * 1000 + kSettleMs);
	ASSERT_EQ(starter.started.size(), 1u);
	send_bytes(ann, query);
	EXPECT_EQ(ann.refusal_about(MessageId::kMarketQuery), "In a raid.");
}

} // namespace
} // namespace net
