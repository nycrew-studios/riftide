// The lobby (#683), in virtual time: every client reaches the lobby through NetSim on poses/net.json's profile 80,
// the raid starter and the saves are in-memory fakes. Logins and refusals, squads by invite, the queue's clock, a
// raid's start, results and end, and drops in and out of a raid. A developer lobby's welcome (#1363) runs on the real
// saves in a temporary directory.
#include "net/lobby.h"
#include "net/loop_transport.h"
#include "net/net_sim.h"
#include "net/saves.h"

#include "combat/balance.h"
#include "combat/bots.h"
#include "lobby_rig.h"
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

// #1363: the save a lobby welcomes `name` with, on the real saves (poses/save.json) in a fresh directory, as JSON; with
// `developer`, the lobby combat_server lobby --mode developer runs (its store has the grant).
nlohmann::json welcome_save(const std::string &name, bool developer) {
	namespace fs = std::filesystem;
	const fs::path dir = fs::temp_directory_path() /
			("combat_lobby_dev_test_" + std::to_string(getpid()) + "_" + name + (developer ? "_developer" : "_normal"));
	fs::remove_all(dir);
	std::string error;
	SaveRules rules;
	LobbyConfig config;
	combat::PoseTexts texts;
	EXPECT_TRUE(load_save_rules(repo_dir::poses(), rules, error)) << error;
	EXPECT_TRUE(load_lobby_config((repo_dir::poses() + "/net.json"), config, error)) << error;
	EXPECT_TRUE(combat::read_pose_dir(repo_dir::poses(), texts, error)) << error;
	FileSaveStore saves(dir.string(), rules, [] { return int64_t{1794524400}; });
	if (developer) {
		DevGrant grant;
		EXPECT_TRUE(load_dev_grant(repo_dir::poses(), saves.rules(), grant, error)) << error;
		saves.set_developer(std::move(grant));
	}
	VirtualClock clock;
	LoopNetwork network{clock};
	std::unique_ptr<LoopTransport> server = network.endpoint();
	EXPECT_TRUE(server->listen(kLobbyPort));
	FakeStarter starter{clock};
	std::string text;
	{
		Lobby lobby(*server, starter, saves, config, texts);
		std::unique_ptr<LoopTransport> wire = network.endpoint();
		const PeerId peer = wire->connect("loop", kLobbyPort);
		const auto run = [&](int64_t ms) {
			for (int64_t i = 0; i < ms; ++i) {
				lobby.update();
				std::vector<NetEvent> events;
				wire->poll(events);
				for (const NetEvent &event : events) {
					LobbyMessage m;
					if (event.kind == NetEvent::Kind::kPacket && decode_lobby(event.bytes, m) &&
							m.id == MessageId::kWelcome) {
						text = m.text;
					}
				}
				clock.advance_ms(1);
			}
		};
		run(kSettleMs);
		EXPECT_TRUE(wire->send(peer, kChannelReliable, encode_lobby(hello_message(make_hello(name, {}, texts)))));
		run(kSettleMs);
	}
	fs::remove_all(dir);
	return nlohmann::json::parse(text, nullptr, false);
}

namespace {

// #1363 (Pablo, 2026-11-16: "Dev mode should not work on servers unless explicitly setup with mode=developer"): a
// lobby without --mode developer welcomes dev-mode with a normal save and no mode; with it, the save says "mode":
// "developer" (game/dev_mode.gd SERVER_KEY) and has the grant, and another name gets the mode but no grant.
void lobby_only_a_developer_lobby_welcomes_with_the_mode_and_dev_modes_grant() {
	const nlohmann::json dev = nlohmann::json::parse(std::ifstream((repo_dir::poses() + "/dev_mode.json")), nullptr, false);
	std::string items_text; // #2078: with poses/balance.json's numbers in it
	std::string items_err;
	ASSERT_TRUE(combat::read_pose_file(repo_dir::poses(), "items.json", items_text, items_err)) << items_err;
	const nlohmann::json items = nlohmann::json::parse(items_text, nullptr, false);
	const nlohmann::json normal = welcome_save("dev-mode", false);
	ASSERT_TRUE(normal.is_object()) << "no welcome";
	EXPECT_FALSE(normal.contains("mode"));
	EXPECT_EQ(normal["gold"], items["starting_gold"]);
	EXPECT_EQ(normal["level"], 1);
	EXPECT_EQ(normal["stash"], nlohmann::json::array());
	const nlohmann::json developer = welcome_save("dev-mode", true);
	ASSERT_TRUE(developer.is_object()) << "no welcome";
	EXPECT_EQ(developer["mode"], "developer");
	EXPECT_EQ(developer["gold"], dev["gold"]);
	EXPECT_GT(developer["level"].get<int64_t>(), 1);
	EXPECT_FALSE(developer["stash"].empty());
	const nlohmann::json other = welcome_save("ana", true);
	ASSERT_TRUE(other.is_object()) << "no welcome";
	EXPECT_EQ(other["mode"], "developer");
	EXPECT_EQ(other["gold"], items["starting_gold"]);
}

// #1468: on a lobby started --mode developer a raid plays its oldest squad's preset, the leader's pick (a member's
// does not count), and takes only the squads queued on it: another map's squad gets the next raid. A preset with
// anything but a-z, 0-9 and _ is refused and the ready not taken. A normal lobby ignores an unlisted pick.
void lobby_a_developer_lobby_starts_the_picked_preset_and_a_normal_lobby_keeps_its_map() {
	Rig developer({}, true);
	Client &a = developer.login("ann");
	Client &b = developer.login("bob");
	Client &c = developer.login("cat");
	Client &d = developer.login("dan");
	developer.squad(a, {&b});
	b.send(ready(true, false, "weeping_falls")); // a member's pick is not the squad's
	developer.run_ms(kSettleMs);
	a.send(ready(true, false, "test"));
	developer.run_ms(kSettleMs);
	c.send(ready(true, false, "weeping_falls_generated"));
	d.send(ready(true, false, "../levels/x"));
	developer.run_ms(kSettleMs);
	ASSERT_NE(d.last(MessageId::kRefused), nullptr);
	EXPECT_EQ(d.last(MessageId::kRefused)->about, MessageId::kReady);
	EXPECT_EQ(d.last(MessageId::kRefused)->text, "preset");
	EXPECT_EQ(d.squad(), (std::vector<std::string>{"dan*"})); // not ready
	EXPECT_EQ(a.last(MessageId::kLobby)->view.queue_squads, 1u); // the next raid's teams: cat's map waits
	developer.run_ms(developer.wait_ms());
	ASSERT_EQ(developer.starter.started.size(), 2u);
	EXPECT_EQ(developer.starter.started[0].second.preset, "test");
	EXPECT_EQ(teams_of(developer.starter.started[0].second), (std::vector<std::vector<std::string>>{{"ann", "bob"}}));
	EXPECT_EQ(developer.starter.started[1].second.preset, "weeping_falls_generated");
	EXPECT_EQ(teams_of(developer.starter.started[1].second), (std::vector<std::vector<std::string>>{{"cat"}}));

	Rig normal;
	Client &e = normal.login("eve");
	e.send(ready(true, false, "test"));
	normal.run_ms(kSettleMs + normal.wait_ms());
	ASSERT_EQ(normal.starter.started.size(), 1u);
	EXPECT_EQ(normal.starter.started[0].second.preset, ""); // the server's level
	EXPECT_EQ(teams_of(normal.starter.started[0].second), (std::vector<std::vector<std::string>>{{"eve"}}));
}

void lobby_a_normal_lobby_queues_an_offered_preset_separately_from_the_default_map() {
	Rig rig;
	Client &a = rig.login("ann");
	Client &b = rig.login("bob");
	a.send(ready(true, false, "citadel_grounds"));
	rig.run_ms(kSettleMs);
	b.send(ready(true, false, ""));
	rig.run_ms(kSettleMs + rig.wait_ms());
	ASSERT_EQ(rig.starter.started.size(), 2u);
	EXPECT_EQ(rig.starter.started[0].second.preset, "citadel_grounds");
	EXPECT_EQ(teams_of(rig.starter.started[0].second), (std::vector<std::vector<std::string>>{{"ann"}}));
	EXPECT_TRUE(rig.starter.started[1].second.preset.empty());
	EXPECT_EQ(teams_of(rig.starter.started[1].second), (std::vector<std::vector<std::string>>{{"bob"}}));
}

} // namespace

// Only a developer lobby welcomes with the mode and grants dev modes, starts the picked preset; a normal lobby keeps its map and queues an offered preset apart.
TEST(Lobby, TheDeveloperLobbyAndPresets) {
	{
		SCOPED_TRACE("Lobby.OnlyADeveloperLobbyWelcomesWithTheModeAndDevModesGrant");
		lobby_only_a_developer_lobby_welcomes_with_the_mode_and_dev_modes_grant();
	}
	{
		SCOPED_TRACE("Lobby.ADeveloperLobbyStartsThePickedPresetAndANormalLobbyKeepsItsMap");
		lobby_a_developer_lobby_starts_the_picked_preset_and_a_normal_lobby_keeps_its_map();
	}
	{
		SCOPED_TRACE("Lobby.ANormalLobbyQueuesAnOfferedPresetSeparatelyFromTheDefaultMap");
		lobby_a_normal_lobby_queues_an_offered_preset_separately_from_the_default_map();
	}
}

namespace {

void lobby_config_comes_from_net_json() {
	LobbyConfig config;
	std::string error;
	ASSERT_TRUE(load_lobby_config((repo_dir::poses() + "/net.json"), config, error)) << error;
	EXPECT_FALSE(parse_lobby_config(R"({"lobby": {"squads": 5, "squad_size": 3}})", config, error));
	EXPECT_FALSE(parse_lobby_config(R"({"lobby": {"squads": 5, "squad_size": 3, "queue_wait_s": 60, "x": 1}})", config, error));
	EXPECT_FALSE(parse_lobby_config(R"({"lobby": {"squads": 0, "squad_size": 3, "queue_wait_s": 60}})", config, error));
	// #1019: Pablo's ruling (2026-11-15), a 5-minute queue and the bot fill on at Normal.
	EXPECT_EQ(config.queue_wait_s, 300u);
	EXPECT_EQ(config.bot_fill, combat::BOT_NORMAL);
	const auto fill = [&](const std::string &bot_fill) {
		return parse_lobby_config(R"({"lobby": {"squads": 5, "squad_size": 3, "queue_wait_s": 300, "bot_fill": )" +
						bot_fill + "}}",
				config, error);
	};
	ASSERT_TRUE(fill(R"({"enabled": false, "level": "hard"})")) << error;
	EXPECT_EQ(config.bot_fill, -1);
	ASSERT_TRUE(fill(R"({"enabled": true, "level": "hard"})")) << error;
	EXPECT_EQ(config.bot_fill, combat::BOT_HARD);
	EXPECT_FALSE(fill(R"({"enabled": true, "level": "brutal"})"));
	EXPECT_FALSE(fill(R"({"enabled": false, "level": "brutal"})"));
	EXPECT_FALSE(fill(R"({"enabled": 1, "level": "normal"})"));
	EXPECT_FALSE(fill(R"({"enabled": true})"));
	EXPECT_FALSE(fill(R"({"enabled": true, "level": "normal", "x": 1})"));
	EXPECT_FALSE(parse_lobby_config(R"({"lobby": {"squads": 9, "squad_size": 4, "queue_wait_s": 300, "bot_fill": )"
									R"({"enabled": true, "level": "normal"}}})",
			config, error)); // 36 players: past kMaxPlayers (32)
	NetProfiles profiles;
	EXPECT_TRUE(load_net_profiles((repo_dir::poses() + "/net.json"), profiles, error)) << error;
}

void lobby_every_message_round_trips() {
	std::vector<LobbyMessage> all;
	all.push_back(hello_message(make_hello("ann", "secret", {})));
	all.push_back(message(MessageId::kInvite, "bob"));
	all.push_back(message(MessageId::kAccept, "ann"));
	all.push_back(message(MessageId::kDecline, "ann"));
	all.push_back(message(MessageId::kLeave));
	all.push_back(ready(true));
	all.push_back(ready(false, true)); // #1378: Fill squad travels apart from on
	all.push_back(ready(true, true));
	all.push_back(ready(true, false, "weeping_falls_generated")); // #1468: the map picked
	LobbyMessage profile = message(MessageId::kProfile, "body"); // #874, #1003: the field, then its value
	profile.text = "male";
	all.push_back(profile);
	LobbyMessage welcome = message(MessageId::kWelcome, "ann");
	welcome.text = "{}";
	all.push_back(welcome);
	LobbyMessage refused = message(MessageId::kRefused);
	refused.about = MessageId::kInvite;
	refused.text = "full";
	all.push_back(refused);
	all.push_back(message(MessageId::kInvited, "ann"));
	LobbyMessage view = message(MessageId::kLobby);
	view.view = {"bob", {{"ann", true, true, "sword"}, {"bob", false, false, "wizard"}}, true, {"cat"}, 2, 41,
			{"ann", "bob", "cat"}, "rupture_valley_trios"};
	all.push_back(view);
	LobbyMessage start = message(MessageId::kRaidStart);
	start.port = 7400;
	start.ticket = 0x0123456789abcdefull;
	all.push_back(start);
	LobbyMessage result = message(MessageId::kRaidResult);
	result.text = "{\"extracted\": true}";
	all.push_back(result);
	for (const MessageId id : {MessageId::kFriendRequest, MessageId::kFriendAccept, MessageId::kFriendDecline,
				 MessageId::kFriendRemove}) { // #1269
		all.push_back(message(id, "bob"));
	}
	LobbyMessage friends = message(MessageId::kFriends);
	friends.friends = {{{"ann", true, true}, {"bob", true, false}, {"cat", false, false}}, {"dan"}, {"eve", "fay"}};
	all.push_back(friends);

	for (const LobbyMessage &m : all) {
		const std::vector<uint8_t> bytes = encode_lobby(m);
		LobbyMessage back;
		ASSERT_TRUE(decode_lobby(bytes, back)) << static_cast<int>(m.id);
		EXPECT_EQ(encode_lobby(back), bytes);
		EXPECT_FALSE(decode_lobby(std::span(bytes).first(bytes.size() - 1), back)) << static_cast<int>(m.id);
		std::vector<uint8_t> longer = bytes;
		longer.push_back(0);
		EXPECT_FALSE(decode_lobby(longer, back)) << static_cast<int>(m.id);
	}
	const uint8_t unknown[] = {99};
	LobbyMessage back;
	EXPECT_FALSE(decode_lobby(unknown, back));
	const uint8_t ready_past_its_flags[] = {static_cast<uint8_t>(MessageId::kReady), 4};
	EXPECT_FALSE(decode_lobby(ready_past_its_flags, back));
	const std::vector<uint8_t> ready_both = encode_lobby(ready(true, true));
	ASSERT_TRUE(decode_lobby(ready_both, back));
	EXPECT_TRUE(back.on);
	EXPECT_TRUE(back.fill);
	EXPECT_FALSE(decode_lobby(encode_lobby(ready(true, false, std::string(kMaxPresetBytes + 1, 'a'))), back));
}

void lobby_names_are_case_blind() {
	std::string name;
	EXPECT_TRUE(canonical_name("Ann_-9", name));
	EXPECT_EQ(name, "ann_-9");
	EXPECT_FALSE(canonical_name("an", name));
	EXPECT_FALSE(canonical_name("seventeen_letters", name));
	EXPECT_FALSE(canonical_name("ann bob", name));
	EXPECT_FALSE(canonical_name("anné", name));
}

// #839: the hello's content is checked before the name and the code.
void lobby_hello_content_is_checked() {
	Rig rig("open-sesame");
	const auto refused_with = [](const Client &c) {
		const LobbyMessage *refused = c.last(MessageId::kRefused);
		EXPECT_NE(refused, nullptr);
		EXPECT_EQ(c.last(MessageId::kWelcome), nullptr);
		EXPECT_TRUE(c.dropped);
		return refused == nullptr ? std::string() : refused->text;
	};

	combat::PoseTexts changed = rig.texts;
	std::string &move = changed.moves.begin()->second;
	const std::string file = "moves/" + changed.moves.begin()->first;
	const size_t digit = move.find_first_of("123456789");
	ASSERT_NE(digit, std::string::npos);
	move[digit] = move[digit] == '9' ? '8' : static_cast<char>(move[digit] + 1);
	EXPECT_EQ(refused_with(rig.login_with(make_hello("ann", "open-sesame", changed))), "data: " + file);
	// The content is checked first: a bad name and a bad code behind it do not change the answer.
	EXPECT_EQ(refused_with(rig.login_with(make_hello("an", "closed", changed))), "data: " + file);

	Hello other = make_hello("bob", "open-sesame", rig.texts);
	other.protocol += 1;
	EXPECT_EQ(refused_with(rig.login_with(other)), "version");
	other = make_hello("bob", "closed", rig.texts);
	other.core_version += "x";
	EXPECT_EQ(refused_with(rig.login_with(other)), "version");
	EXPECT_EQ(rig.lobby->online(), 0u);

	combat::PoseTexts crlf = rig.texts; // a CRLF copy of the data logs in
	const auto with_crlf = [](std::string &text) {
		std::string out;
		for (const char c : text) {
			out += c == '\n' ? "\r\n" : std::string(1, c);
		}
		text = std::move(out);
	};
	for (auto &[name, text] : crlf.moves) {
		with_crlf(text);
	}
	with_crlf(crlf.reactions);
	with_crlf(crlf.actors);
	with_crlf(crlf.rules);
	for (std::optional<std::string> *text : {&crlf.sides, &crlf.items, &crlf.raid, &crlf.net}) {
		if (text->has_value()) {
			with_crlf(**text);
		}
	}
	Client &ok = rig.login_with(make_hello("cat", "open-sesame", crlf));
	ASSERT_NE(ok.last(MessageId::kWelcome), nullptr);
	EXPECT_EQ(ok.last(MessageId::kWelcome)->name, "cat");
	EXPECT_FALSE(ok.dropped);
	EXPECT_EQ(rig.lobby->online(), 1u);
}

} // namespace

// net.json's lobby config, every message round-trips, names are case-blind, a hello's content is checked.
TEST(Lobby, ConfigMessagesNamesAndHellos) {
	{
		SCOPED_TRACE("Lobby.ConfigComesFromNetJson");
		lobby_config_comes_from_net_json();
	}
	{
		SCOPED_TRACE("Lobby.EveryMessageRoundTrips");
		lobby_every_message_round_trips();
	}
	{
		SCOPED_TRACE("Lobby.NamesAreCaseBlind");
		lobby_names_are_case_blind();
	}
	{
		SCOPED_TRACE("Lobby.HelloContentIsChecked");
		lobby_hello_content_is_checked();
	}
}

TEST(Lobby, ASquadOfFourByInvite) {
	Rig rig;
	ASSERT_EQ(rig.config.squad_size, 4u) << "squads of 1 to 4 (2026-11-22): a fifth invite is refused full";
	Client &a = rig.login("Ann");
	Client &b = rig.login("bob");
	Client &c = rig.login("cat");
	Client &d = rig.login("dan");
	Client &e = rig.login("eve");
	ASSERT_NE(a.last(MessageId::kWelcome), nullptr);
	EXPECT_EQ(a.last(MessageId::kWelcome)->name, "ann");
	EXPECT_EQ(a.last(MessageId::kWelcome)->text, "{\"save\": \"ann\"}");
	EXPECT_EQ(a.last(MessageId::kLobby)->view.online, (std::vector<std::string>{"ann", "bob", "cat", "dan", "eve"}));
	EXPECT_EQ(a.squad(), std::vector<std::string>{"ann*"});

	b.send(message(MessageId::kInvite, "ann")); // only a leader invites; bob leads his own squad of one
	a.send(message(MessageId::kInvite, "bob"));
	a.send(message(MessageId::kInvite, "CAT"));
	a.send(message(MessageId::kInvite, "dan"));
	rig.run_ms(kSettleMs);
	ASSERT_NE(b.last(MessageId::kInvited), nullptr);
	EXPECT_EQ(b.last(MessageId::kInvited)->name, "ann");
	EXPECT_EQ(b.last(MessageId::kLobby)->view.invites, std::vector<std::string>{"ann"});
	EXPECT_EQ(a.last(MessageId::kInvited)->name, "bob");

	b.send(message(MessageId::kAccept, "ann"));
	rig.run_ms(kSettleMs);
	c.send(message(MessageId::kAccept, "ann"));
	rig.run_ms(kSettleMs);
	d.send(message(MessageId::kAccept, "ann"));
	rig.run_ms(kSettleMs);
	EXPECT_EQ(a.squad(), (std::vector<std::string>{"ann*", "bob", "cat", "dan"}));
	EXPECT_EQ(d.squad(), (std::vector<std::string>{"ann*", "bob", "cat", "dan"}));
	EXPECT_TRUE(b.last(MessageId::kLobby)->view.invites.empty());
	a.send(message(MessageId::kAccept, "bob")); // bob invited ann while he led alone; he leads nothing now
	rig.run_ms(kSettleMs);
	EXPECT_EQ(a.last(MessageId::kRefused)->text, "leader");
	EXPECT_TRUE(a.last(MessageId::kLobby)->view.invites.empty());

	b.send(message(MessageId::kInvite, "eve"));
	a.send(message(MessageId::kInvite, "eve"));
	rig.run_ms(kSettleMs);
	EXPECT_EQ(b.last(MessageId::kRefused)->text, "leader");
	ASSERT_NE(a.last(MessageId::kRefused), nullptr);
	EXPECT_EQ(a.last(MessageId::kRefused)->about, MessageId::kInvite);
	EXPECT_EQ(a.last(MessageId::kRefused)->text, "full");
	EXPECT_EQ(e.last(MessageId::kInvited), nullptr);

	a.send(message(MessageId::kLeave));
	rig.run_ms(kSettleMs);
	EXPECT_EQ(b.squad(), (std::vector<std::string>{"bob*", "cat", "dan"}));
	EXPECT_EQ(a.squad(), std::vector<std::string>{"ann*"});

	// One in the lobby who drops leaves the squad and the online list.
	c.sim->disconnect(c.lobby);
	rig.run_ms(kSettleMs);
	EXPECT_EQ(b.squad(), (std::vector<std::string>{"bob*", "dan"}));
	EXPECT_EQ(b.last(MessageId::kLobby)->view.online, (std::vector<std::string>{"ann", "bob", "dan", "eve"}));
	EXPECT_EQ(rig.lobby->online(), 4u);
}

namespace {

void lobby_one_squad_starts_after_the_wait() {
	Rig rig;
	Client &a = rig.login("ann");
	Client &b = rig.login("bob");
	Client &c = rig.login("cat");
	rig.squad(a, {&b, &c});
	b.send(ready(true));
	c.send(ready(true));
	rig.run_ms(kSettleMs);
	EXPECT_EQ(a.squad(), (std::vector<std::string>{"ann*", "bob+", "cat+"}));
	EXPECT_EQ(a.last(MessageId::kLobby)->view.queue_squads, 0u);

	const int64_t sent_ms = rig.clock.now_us() / 1000;
	a.send(ready(true));
	rig.run_ms(kSettleMs);
	EXPECT_EQ(a.last(MessageId::kLobby)->view.queue_squads, 1u);
	EXPECT_EQ(a.last(MessageId::kLobby)->view.queue_seconds_left, rig.config.queue_wait_s);
	rig.run_ms(rig.wait_ms() - 1000);
	EXPECT_TRUE(rig.starter.started.empty());
	rig.run_ms(1000);
	ASSERT_EQ(rig.starter.started.size(), 1u);
	const auto &[at_ms, request] = rig.starter.started[0];
	EXPECT_GE(at_ms - sent_ms, rig.wait_ms() + 35); // queued when the ready arrived, 40 +-5 ms after it was sent
	EXPECT_LE(at_ms - sent_ms, rig.wait_ms() + 50);
	EXPECT_EQ(request.raid, 1u);
	ASSERT_EQ(request.squads.size(), 1u);
	EXPECT_EQ(request.squads[0].team, 1);
	EXPECT_EQ(request.squads[0].names, (std::vector<std::string>{"ann", "bob", "cat"}));
	EXPECT_EQ(rig.lobby->raid_of("bob"), 1u);
	rig.run_ms(kSettleMs);
	EXPECT_EQ(a.squad(), (std::vector<std::string>{"ann*", "bob", "cat"}));
	EXPECT_EQ(a.last(MessageId::kLobby)->view.queue_squads, 0u);

	b.send(ready(true)); // nothing is asked of a player in a raid
	rig.run_ms(kSettleMs);
	EXPECT_EQ(b.last(MessageId::kRefused)->text, "in_raid");

	RaidReport raid_ready;
	raid_ready.kind = RaidReport::Kind::kReady;
	raid_ready.raid = 1;
	raid_ready.port = 7400;
	raid_ready.tickets = {{"ann", 11}, {"bob", 12}, {"cat", 13}};
	rig.starter.pending.push_back(raid_ready);
	rig.run_ms(kSettleMs);
	for (const auto &[client, ticket] : {std::pair{&a, 11u}, {&b, 12u}, {&c, 13u}}) {
		ASSERT_NE(client->last(MessageId::kRaidStart), nullptr);
		EXPECT_EQ(client->last(MessageId::kRaidStart)->port, 7400);
		EXPECT_EQ(client->last(MessageId::kRaidStart)->ticket, ticket);
	}

	// The real Falls floor can stall a client for 83 s. The raid and lobby sockets both survive its load (#1229).
	ASSERT_TRUE(a.sim->set_timeout_ms(a.lobby, kLoadingTimeoutMs));
	a.stalled = true;
	rig.run_ms(83000);
	a.stalled = false;
	rig.run_ms(kSettleMs);
	EXPECT_FALSE(a.dropped);
	EXPECT_EQ(rig.lobby->online(), 3u);

	// cat drops in the raid and stays in it; ann extracts; the raid ends with bob inside.
	c.sim->disconnect(c.lobby);
	rig.run_ms(kSettleMs);
	EXPECT_EQ(rig.lobby->raid_of("cat"), 1u);
	EXPECT_EQ(a.squad(), (std::vector<std::string>{"ann*", "bob", "cat"}));
	RaidReport result;
	result.kind = RaidReport::Kind::kResult;
	result.raid = 1;
	result.name = "ann";
	result.text = "{\"extracted\": true}";
	rig.starter.pending.push_back(result);
	rig.run_ms(kSettleMs);
	EXPECT_EQ(a.last(MessageId::kRaidResult)->text, "{\"extracted\": true}");
	EXPECT_EQ(rig.lobby->raid_of("ann"), 0u);
	EXPECT_EQ(rig.lobby->raid_of("bob"), 1u);
	RaidReport end;
	end.kind = RaidReport::Kind::kEnd;
	end.raid = 1;
	end.text = "{\"timer\": true}";
	rig.starter.pending.push_back(end);
	rig.run_ms(kSettleMs);
	EXPECT_EQ(b.last(MessageId::kRaidResult)->text, "{\"timer\": true}");
	EXPECT_EQ(rig.lobby->raid_of("bob"), 0u);
	EXPECT_EQ(rig.lobby->raid_of("cat"), 0u);
	EXPECT_EQ(a.squad(), (std::vector<std::string>{"ann*", "bob"})); // cat, offline, is gone
}

void lobby_five_squads_start_at_once() {
	Rig rig;
	std::vector<Client *> players;
	std::vector<std::string> expected;
	for (uint32_t i = 0; i < rig.config.squads; ++i) {
		expected.push_back("player" + std::to_string(i + 1));
		players.push_back(&rig.login(expected.back()));
	}
	const int64_t sent_ms = rig.clock.now_us() / 1000;
	for (Client *player : players) {
		player->send(ready(true));
	}
	rig.run_ms(kSettleMs);
	ASSERT_EQ(rig.starter.started.size(), 1u);
	const auto &[at_ms, request] = rig.starter.started[0];
	EXPECT_LE(at_ms - sent_ms, 50);
	ASSERT_EQ(request.squads.size(), rig.config.squads);
	std::vector<std::string> names;
	for (size_t i = 0; i < request.squads.size(); ++i) {
		EXPECT_EQ(request.squads[i].team, i + 1);
		ASSERT_EQ(request.squads[i].names.size(), 1u);
		names.push_back(request.squads[i].names[0]);
	}
	std::sort(names.begin(), names.end());
	std::sort(expected.begin(), expected.end());
	EXPECT_EQ(names, expected);
	EXPECT_EQ(request.bot_squads, 0u); // a full queue: no bots (#1019)
}

// #1019's Done when: a solo player who queues alone gets a raid at 300 s with 4 Normal bot squads (of 4: squads of 1
// to 4, 2026-11-22).
void lobby_a_solo_queued_alone_gets_four_normal_bot_squads_at_the_wait() {
	Rig rig;
	Client &a = rig.login("ann");
	a.send(ready(true));
	rig.run_ms(kSettleMs);
	ASSERT_EQ(rig.wait_ms(), 300000);
	rig.run_ms(rig.wait_ms() - 1000);
	EXPECT_TRUE(rig.starter.started.empty());
	rig.run_ms(1000);
	ASSERT_EQ(rig.starter.started.size(), 1u);
	const RaidRequest &request = rig.starter.started[0].second;
	ASSERT_EQ(request.squads.size(), 1u);
	EXPECT_EQ(request.squads[0].names, std::vector<std::string>{"ann"});
	EXPECT_EQ(request.bot_squads, 4u);
	EXPECT_EQ(request.bot_squad_size, 4u);
	EXPECT_EQ(request.bot_level, combat::BOT_NORMAL);
}

void lobby_unreadying_a_second_before_stops_the_start() {
	Rig rig;
	Client &a = rig.login("ann");
	a.send(ready(true));
	rig.run_ms(rig.wait_ms() - 1000);
	a.send(ready(false));
	rig.run_ms(3 * 1000);
	EXPECT_TRUE(rig.starter.started.empty());
	EXPECT_EQ(a.last(MessageId::kLobby)->view.queue_squads, 0u);

	a.send(ready(true)); // the emptied queue's clock starts again
	rig.run_ms(rig.wait_ms() - 1000);
	EXPECT_TRUE(rig.starter.started.empty());
	rig.run_ms(1000 + kSettleMs);
	EXPECT_EQ(rig.starter.started.size(), 1u);
}

} // namespace

// One squad starts after the wait, five at once, a solo alone gets four bot squads, unreadying a second before stops the start.
TEST(Lobby, SquadsStart) {
	{
		SCOPED_TRACE("Lobby.OneSquadStartsAfterTheWait");
		lobby_one_squad_starts_after_the_wait();
	}
	{
		SCOPED_TRACE("Lobby.FiveSquadsStartAtOnce");
		lobby_five_squads_start_at_once();
	}
	{
		SCOPED_TRACE("Lobby.ASoloQueuedAloneGetsFourNormalBotSquadsAtTheWait");
		lobby_a_solo_queued_alone_gets_four_normal_bot_squads_at_the_wait();
	}
	{
		SCOPED_TRACE("Lobby.UnreadyingASecondBeforeStopsTheStart");
		lobby_unreadying_a_second_before_stops_the_start();
	}
}

namespace {

// Two solos with Fill squad on queue into one team; a third with it off stays alone. The queue counts teams, and
// after the raid each is back in their own squad.
void lobby_fill_squad_merges_two_solos_and_leaves_a_fill_off_solo_alone() {
	Rig rig;
	Client &a = rig.login("ann");
	Client &b = rig.login("bob");
	Client &c = rig.login("cat");
	a.send(ready(true, true));
	rig.run_ms(kSettleMs);
	EXPECT_TRUE(a.last(MessageId::kLobby)->view.fill);
	EXPECT_FALSE(b.last(MessageId::kLobby)->view.fill);
	b.send(ready(true, true));
	c.send(ready(true, false));
	rig.run_ms(kSettleMs);
	EXPECT_EQ(a.last(MessageId::kLobby)->view.queue_squads, 2u); // ann and bob are one team
	rig.run_ms(rig.wait_ms());
	ASSERT_EQ(rig.starter.started.size(), 1u);
	EXPECT_EQ(teams_of(rig.starter.started[0].second),
			(std::vector<std::vector<std::string>>{{"ann", "bob"}, {"cat"}}));
	EXPECT_EQ(rig.starter.started[0].second.bot_squads, 3u); // the fill-on squads merge first, bots fill the rest (#1019)
	rig.run_ms(kSettleMs);
	EXPECT_EQ(a.squad(), (std::vector<std::string>{"ann*"})); // the merge was for that raid only
	EXPECT_EQ(b.squad(), (std::vector<std::string>{"bob*"}));
}

// A fill-on trio takes a fill-on solo (4, squad_size); a fill-on trio and duo stay two teams (3 + 2 is over 4). Only
// the leader's switch counts, and squads are never split.
void lobby_fill_squad_makes_teams_of_at_most_squad_size_from_whole_squads() {
	Rig rig;
	ASSERT_EQ(rig.config.squad_size, 4u);
	Client &a = rig.login("ann");
	Client &b = rig.login("bob");
	Client &c = rig.login("cat");
	Client &d = rig.login("dan");
	Client &e = rig.login("eve");
	Client &f = rig.login("fay");
	rig.squad(a, {&b, &c});
	rig.squad(d, {&e});
	b.send(ready(true, false)); // a member's choice is not the squad's
	c.send(ready(true, false));
	rig.run_ms(kSettleMs);
	a.send(ready(true, true));
	rig.run_ms(kSettleMs);
	EXPECT_TRUE(b.last(MessageId::kLobby)->view.fill);
	e.send(ready(true, true));
	rig.run_ms(kSettleMs);
	d.send(ready(true, true));
	rig.run_ms(kSettleMs);
	f.send(ready(true, true));
	rig.run_ms(kSettleMs);
	EXPECT_EQ(f.last(MessageId::kLobby)->view.queue_squads, 2u);
	rig.run_ms(rig.wait_ms());
	ASSERT_EQ(rig.starter.started.size(), 1u);
	EXPECT_EQ(teams_of(rig.starter.started[0].second),
			(std::vector<std::vector<std::string>>{{"ann", "bob", "cat", "fay"}, {"dan", "eve"}}));
}

// Merging comes before the start's count: five fill-on solos are two teams, not the five squads that start a raid
// at once, so they wait for the clock.
void lobby_fill_squad_counts_teams_for_the_start() {
	Rig rig;
	std::vector<Client *> players;
	for (uint32_t i = 0; i < rig.config.squads; ++i) {
		players.push_back(&rig.login("player" + std::to_string(i + 1)));
	}
	for (Client *player : players) {
		player->send(ready(true, true));
	}
	rig.run_ms(kSettleMs);
	EXPECT_TRUE(rig.starter.started.empty());
	EXPECT_EQ(players[0]->last(MessageId::kLobby)->view.queue_squads, 2u); // 4 + 1 (squads is 5, squad_size 4)
	rig.run_ms(rig.wait_ms());
	ASSERT_EQ(rig.starter.started.size(), 1u);
	const std::vector<std::vector<std::string>> teams = teams_of(rig.starter.started[0].second);
	ASSERT_EQ(teams.size(), 2u);
	EXPECT_EQ(teams[0].size(), 4u);
	EXPECT_EQ(teams[1].size(), 1u);
}

} // namespace

// Fill squad: two solos merge and a fill-off solo stays alone, teams of at most the squad size from whole squads, teams counted for the start.
TEST(Lobby, FillSquad) {
	{
		SCOPED_TRACE("Lobby.FillSquadMergesTwoSolosAndLeavesAFillOffSoloAlone");
		lobby_fill_squad_merges_two_solos_and_leaves_a_fill_off_solo_alone();
	}
	{
		SCOPED_TRACE("Lobby.FillSquadMakesTeamsOfAtMostSquadSizeFromWholeSquads");
		lobby_fill_squad_makes_teams_of_at_most_squad_size_from_whole_squads();
	}
	{
		SCOPED_TRACE("Lobby.FillSquadCountsTeamsForTheStart");
		lobby_fill_squad_counts_teams_for_the_start();
	}
}

namespace {

// #859: each of the four refusals reaches the client, then the disconnect.
void lobby_every_refusal_reaches_the_client_before_the_disconnect() {
	Rig rig("open-sesame");
	combat::PoseTexts changed = rig.texts;
	std::string &move = changed.moves.begin()->second;
	const size_t digit = move.find_first_of("123456789");
	ASSERT_NE(digit, std::string::npos);
	move[digit] = move[digit] == '9' ? '8' : static_cast<char>(move[digit] + 1);
	Hello other_version = make_hello("bob", "open-sesame", rig.texts);
	other_version.protocol += 1;

	const std::vector<std::pair<Client *, std::string>> refused = {
			{&rig.login("an", "open-sesame"), "name"},
			{&rig.login("ann", "closed"), "code"},
			{&rig.login_with(other_version), "version"},
			{&rig.login_with(make_hello("cat", "open-sesame", changed)), "data: moves/" + changed.moves.begin()->first},
	};
	for (const auto &[client, reason] : refused) {
		ASSERT_NE(client->last(MessageId::kRefused), nullptr) << reason;
		EXPECT_EQ(client->last(MessageId::kRefused)->about, MessageId::kHello);
		EXPECT_EQ(client->last(MessageId::kRefused)->text, reason);
		EXPECT_TRUE(client->refused_before_drop) << reason;
		EXPECT_TRUE(client->dropped) << reason;
	}
	EXPECT_EQ(rig.lobby->online(), 0u);
}

void lobby_refusals_and_a_second_login() {
	Rig rig("open-sesame");
	Client &bad_name = rig.login("an", "open-sesame");
	Client &bad_code = rig.login("ann", "closed");
	for (const auto &[client, reason] : {std::pair{&bad_name, "name"}, {&bad_code, "code"}}) {
		ASSERT_NE(client->last(MessageId::kRefused), nullptr);
		EXPECT_EQ(client->last(MessageId::kRefused)->about, MessageId::kHello);
		EXPECT_EQ(client->last(MessageId::kRefused)->text, reason);
		EXPECT_TRUE(client->dropped);
		EXPECT_EQ(client->last(MessageId::kWelcome), nullptr);
	}
	EXPECT_EQ(rig.lobby->online(), 0u);
	Client &silent = rig.connect(); // never says hello
	rig.run_ms(kHelloTimeoutMs + kSettleMs);
	EXPECT_TRUE(silent.dropped);

	Client &first = rig.login("ann", "open-sesame");
	EXPECT_NE(first.last(MessageId::kWelcome), nullptr);
	Client &second = rig.login("ANN", "open-sesame");
	EXPECT_EQ(second.last(MessageId::kWelcome)->name, "ann");
	EXPECT_EQ(first.last(MessageId::kRefused)->text, "replaced");
	EXPECT_TRUE(first.dropped);
	EXPECT_FALSE(second.dropped);
	EXPECT_EQ(rig.lobby->online(), 1u);
	EXPECT_EQ(second.last(MessageId::kLobby)->view.online, std::vector<std::string>{"ann"});

	second.send(message(MessageId::kWelcome, "ann")); // a message only the lobby sends ends the connection
	rig.run_ms(kSettleMs);
	EXPECT_TRUE(second.dropped);
	EXPECT_EQ(rig.lobby->online(), 0u);
}

} // namespace

// Every refusal reaches the client before the disconnect; the refusals and a second login.
TEST(Lobby, RefusalsReachTheClient) {
	{
		SCOPED_TRACE("Lobby.EveryRefusalReachesTheClientBeforeTheDisconnect");
		lobby_every_refusal_reaches_the_client_before_the_disconnect();
	}
	{
		SCOPED_TRACE("Lobby.RefusalsAndASecondLogin");
		lobby_refusals_and_a_second_login();
	}
}

// #881: a client whose main thread stalls 12 s right after its connect (the Windows game reading poses/ over
// \\wsl.localhost), and again once logged in (loading the raid's floor), keeps its lobby connection.
TEST(Lobby, AClientStalled12sAfterItsConnectAndAfterItsLoginStaysLoggedIn) {
	Rig rig;
	Client &ana = rig.connect(12000);
	EXPECT_FALSE(ana.dropped);
	ana.send(hello_message(make_hello("ana", {}, rig.texts)));
	rig.run_ms(kSettleMs);
	ASSERT_NE(ana.last(MessageId::kWelcome), nullptr);
	EXPECT_EQ(rig.lobby->online(), 1u);

	ana.stalled = true;
	rig.run_ms(12000);
	ana.stalled = false;
	rig.run_ms(kSettleMs);
	EXPECT_FALSE(ana.dropped);
	EXPECT_EQ(rig.lobby->online(), 1u);
	ana.send(ready(true)); // the lobby still answers it
	rig.run_ms(kSettleMs);
	EXPECT_EQ(ana.squad(), std::vector<std::string>{"ana*+"});
	ana.send(ready(false));
	rig.run_ms(kSettleMs);

	// Past kPatientTimeoutMs the connection is gone at both ends.
	ana.stalled = true;
	rig.run_ms(kPatientTimeoutMs + kSettleMs);
	EXPECT_EQ(rig.lobby->online(), 0u);
	ana.stalled = false;
	rig.run_ms(kSettleMs);
	EXPECT_TRUE(ana.dropped);
}

// #874: the profile message sets the delver's body in the save; a value that is not a body is refused and changes
// nothing, and in a raid the profile waits for the lobby.
TEST(Lobby, AProfileSetsTheBodyInTheSave) {
	Rig rig;
	Client &ana = rig.login("ana");
	LobbyMessage profile = message(MessageId::kProfile, "body");
	profile.text = "male";
	ana.send(profile);
	rig.run_ms(kSettleMs);
	EXPECT_EQ(rig.saves.bodies["ana"], "male");
	EXPECT_EQ(ana.last(MessageId::kRefused), nullptr);
	profile.text = "robot";
	ana.send(profile);
	rig.run_ms(kSettleMs);
	ASSERT_NE(ana.last(MessageId::kRefused), nullptr);
	EXPECT_EQ(ana.last(MessageId::kRefused)->about, MessageId::kProfile);
	EXPECT_EQ(ana.last(MessageId::kRefused)->text, "value");
	EXPECT_EQ(rig.saves.bodies["ana"], "male");
	EXPECT_FALSE(ana.dropped) << "a refused profile is not a kick";
}

} // namespace
} // namespace net

namespace net {
namespace {

// The ids of what `c` was sent, in order, from message `from` on.
std::vector<MessageId> ids_from(const Client &c, size_t from) {
	std::vector<MessageId> out;
	for (size_t i = from; i < c.got.size(); ++i) {
		if (c.got[i].id != MessageId::kLobby && c.got[i].id != MessageId::kFriends) { // views come with every change
			out.push_back(c.got[i].id);
		}
	}
	return out;
}

} // namespace

namespace {

// #689: ann drops in her raid and logs in again: before the raid is ready its ready report sends the first ticket to
// the new connection; once it is, a login gets its welcome and at once raid_start with a fresh ticket, also when the
// login replaces a connection still open. A result that comes while she is away arrives after her next welcome.
void lobby_a_dropped_player_logs_in_again_and_is_sent_back_to_its_raid() {
	Rig rig;
	Client &a = rig.login("ann");
	a.send(ready(true));
	rig.run_ms(kSettleMs + rig.wait_ms());
	ASSERT_EQ(rig.starter.started.size(), 1u);
	EXPECT_EQ(rig.lobby->raid_of("ann"), 1u);

	a.sim->disconnect(a.lobby); // before the raid is ready: nothing to reissue yet
	rig.run_ms(kSettleMs);
	Client &a2 = rig.login("ann");
	EXPECT_EQ(ids_from(a2, 0), (std::vector<MessageId>{MessageId::kWelcome}));
	RaidReport raid_ready;
	raid_ready.kind = RaidReport::Kind::kReady;
	raid_ready.raid = 1;
	raid_ready.port = 7400;
	raid_ready.tickets = {{"ann", 11}};
	rig.starter.pending.push_back(raid_ready);
	rig.run_ms(kSettleMs);
	ASSERT_NE(a2.last(MessageId::kRaidStart), nullptr);
	EXPECT_EQ(a2.last(MessageId::kRaidStart)->ticket, 11u);
	EXPECT_TRUE(rig.starter.reissued.empty());

	a2.sim->disconnect(a2.lobby); // in the raid: the login gets a fresh ticket at once
	rig.run_ms(kSettleMs);
	EXPECT_EQ(rig.lobby->raid_of("ann"), 1u);
	Client &a3 = rig.login("ann");
	EXPECT_EQ(ids_from(a3, 0), (std::vector<MessageId>{MessageId::kWelcome, MessageId::kRaidStart}));
	EXPECT_EQ(a3.last(MessageId::kRaidStart)->port, 7400);
	EXPECT_EQ(a3.last(MessageId::kRaidStart)->ticket, 900u);
	ASSERT_EQ(rig.starter.reissued.size(), 1u);
	EXPECT_EQ(rig.starter.reissued[0], (std::pair<uint32_t, std::string>{1, "ann"}));

	Client &a4 = rig.login("ann"); // a login replacing a connection still open
	EXPECT_EQ(a3.last(MessageId::kRefused)->text, "replaced");
	EXPECT_EQ(ids_from(a4, 0), (std::vector<MessageId>{MessageId::kWelcome, MessageId::kRaidStart}));
	EXPECT_EQ(a4.last(MessageId::kRaidStart)->ticket, 901u);

	a4.sim->disconnect(a4.lobby); // killed while she stood: the result comes while she is away
	rig.run_ms(kSettleMs);
	RaidReport died;
	died.kind = RaidReport::Kind::kResult;
	died.raid = 1;
	died.name = "ann";
	died.text = "{\"outcome\": \"died\"}";
	rig.saves.unshown["ann"] = died.text; // #1886: the starter settled it into her save before it reported
	rig.starter.pending.push_back(died);
	rig.run_ms(kSettleMs);
	EXPECT_EQ(rig.lobby->raid_of("ann"), 0u);
	Client &a5 = rig.login("ann");
	EXPECT_EQ(ids_from(a5, 0), (std::vector<MessageId>{MessageId::kWelcome, MessageId::kRaidResult}));
	EXPECT_EQ(a5.last(MessageId::kRaidResult)->text, "{\"outcome\": \"died\"}");
	EXPECT_EQ(rig.starter.reissued.size(), 2u);
	Client &a6 = rig.login("ann"); // told once
	EXPECT_EQ(ids_from(a6, 0), (std::vector<MessageId>{MessageId::kWelcome}));
}

// #1536: a dropped player stays in its raid with no time limit: ann logs in again 10 minutes after she dropped and is
// sent back (a fresh ticket); once the raid has ended (its end with her still inside, no result of hers settled:
// #1886), her next login is a plain welcome.
void lobby_a_dropped_player_is_sent_back_at_any_time_until_the_raid_ends() {
	Rig rig;
	Client &a = rig.login("ann");
	a.send(ready(true));
	rig.run_ms(kSettleMs + rig.wait_ms());
	ASSERT_EQ(rig.starter.started.size(), 1u);
	RaidReport raid_ready;
	raid_ready.kind = RaidReport::Kind::kReady;
	raid_ready.raid = 1;
	raid_ready.port = 7400;
	raid_ready.tickets = {{"ann", 11}};
	rig.starter.pending.push_back(raid_ready);
	rig.run_ms(kSettleMs);
	a.sim->disconnect(a.lobby);
	rig.run_ms(10 * 60 * 1000);
	EXPECT_EQ(rig.lobby->raid_of("ann"), 1u);
	Client &back = rig.login("ann");
	EXPECT_EQ(ids_from(back, 0), (std::vector<MessageId>{MessageId::kWelcome, MessageId::kRaidStart}));
	back.sim->disconnect(back.lobby);
	rig.run_ms(kSettleMs);

	RaidReport end;
	end.kind = RaidReport::Kind::kEnd;
	end.raid = 1;
	end.text = "{\"outcome\": \"timed_out\"}";
	rig.starter.pending.push_back(end);
	rig.run_ms(kSettleMs);
	EXPECT_EQ(rig.lobby->raid_of("ann"), 0u);
	Client &after = rig.login("ann"); // #1886: an end with no result of hers settled nothing, so nothing waits
	EXPECT_EQ(ids_from(after, 0), (std::vector<MessageId>{MessageId::kWelcome}));
	EXPECT_EQ(rig.starter.reissued.size(), 1u);
}

} // namespace

// A dropped player logs in again and is sent back to its raid, at any time until the raid ends.
TEST(Lobby, DroppedPlayersAreSentBack) {
	{
		SCOPED_TRACE("Lobby.ADroppedPlayerLogsInAgainAndIsSentBackToItsRaid");
		lobby_a_dropped_player_logs_in_again_and_is_sent_back_to_its_raid();
	}
	{
		SCOPED_TRACE("Lobby.ADroppedPlayerIsSentBackAtAnyTimeUntilTheRaidEnds");
		lobby_a_dropped_player_is_sent_back_at_any_time_until_the_raid_ends();
	}
}

// #1886: results wait in the save, not the lobby. ann is away when her death is settled: a lobby rebuilt on the same
// saves sends her raid_result right after her next welcome, then save, and the login after that nothing. bob is
// connected at his extraction: raid_result, then save with the rev his file holds, past his welcome's.
TEST(Lobby, AResultWaitsInTheSaveAcrossALobbyRestartAndAConnectedPlayerGetsTheSave) {
	namespace fs = std::filesystem;
	const fs::path dir = fs::temp_directory_path() / ("combat_lobby_result_test_" + std::to_string(getpid()));
	fs::remove_all(dir);
	SaveRules rules;
	std::string err;
	ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
	const auto now = [] { return int64_t{1794524400}; };
	const auto file = [&dir](const std::string &name) {
		return nlohmann::json::parse(std::ifstream(dir / (name + ".json")), nullptr, false);
	};
	// As the starter: the kit to escrow for raid 77 at the start, then the result settled before it is reported.
	const auto settle_and_report = [&](FileSaveStore &saves, Rig &rig, const std::string &name, const char *outcome) {
		SettledXp xp;
		std::string why;
		EXPECT_TRUE(saves.settle(77, ResultLine{name, outcome, 600, {}, 25, "", {}}, xp, why)) << why;
		RaidReport report;
		report.kind = RaidReport::Kind::kResult;
		report.raid = 1;
		report.name = name;
		report.text = std::string("{\"outcome\": \"") + outcome + "\"}";
		rig.starter.pending.push_back(report);
		rig.run_ms(kSettleMs);
	};
	{
		FileSaveStore saves(dir.string(), rules, now);
		Rig rig({}, false, &saves);
		Client &a = rig.login("ann");
		Client &b = rig.login("bob");
		a.send(ready(true));
		b.send(ready(true));
		rig.run_ms(kSettleMs + rig.wait_ms());
		ASSERT_EQ(rig.starter.started.size(), 1u);
		ASSERT_EQ(rig.lobby->raid_of("ann"), 1u);
		ASSERT_EQ(rig.lobby->raid_of("bob"), 1u);
		SavedKit kit;
		ASSERT_TRUE(saves.escrow("ann", 77, kit, err)) << err;
		ASSERT_TRUE(saves.escrow("bob", 77, kit, err)) << err;
		a.sim->disconnect(a.lobby);
		rig.run_ms(kSettleMs);
		settle_and_report(saves, rig, "ann", "died");
		EXPECT_EQ(rig.lobby->raid_of("ann"), 0u);
		EXPECT_EQ(file("ann")["last_raid"]["shown"], false);

		const size_t from = b.got.size();
		const uint64_t welcome_rev = nlohmann::json::parse(b.last(MessageId::kWelcome)->text)["rev"].get<uint64_t>();
		settle_and_report(saves, rig, "bob", "extracted");
		EXPECT_EQ(ids_from(b, from), (std::vector<MessageId>{MessageId::kRaidResult, MessageId::kSave, MessageId::kSkills}));
		EXPECT_EQ(b.last(MessageId::kRaidResult)->text, "{\"outcome\": \"extracted\"}");
		ASSERT_FALSE(b.revs.empty());
		EXPECT_EQ(b.revs.back(), file("bob")["rev"].get<uint64_t>());
		EXPECT_GT(b.revs.back(), welcome_rev);
		const nlohmann::json sent = nlohmann::json::parse(b.last(MessageId::kSave)->text);
		EXPECT_EQ(sent["last_raid"]["outcome"], "extracted");
		EXPECT_EQ(sent["last_raid"]["shown"], true);
		EXPECT_TRUE(sent["escrow"].is_null());
	}
	{
		FileSaveStore saves(dir.string(), rules, now); // the lobby starts again on the same saves
		Rig rig({}, false, &saves);
		Client &a = rig.login("ann");
		EXPECT_EQ(ids_from(a, 0),
				(std::vector<MessageId>{MessageId::kWelcome, MessageId::kSkills, MessageId::kRaidResult, MessageId::kSave}));
		const nlohmann::json result = nlohmann::json::parse(a.last(MessageId::kRaidResult)->text);
		EXPECT_EQ(result["outcome"], "died");
		EXPECT_EQ(result["tick"], 600);
		EXPECT_EQ(result["xp"]["gained"], 25);
		EXPECT_EQ(result["home"], nlohmann::json::array());
		ASSERT_EQ(a.revs.size(), 1u);
		EXPECT_EQ(a.revs[0], file("ann")["rev"].get<uint64_t>());
		EXPECT_EQ(file("ann")["last_raid"]["shown"], true);
		Client &again = rig.login("ann"); // told once
		EXPECT_EQ(ids_from(again, 0), (std::vector<MessageId>{MessageId::kWelcome, MessageId::kSkills}));
	}
	fs::remove_all(dir);
}

TEST(Lobby, SquadClassPresetAndLiveQueueCountdownBroadcast) {
	namespace fs = std::filesystem;
	const fs::path dir = fs::temp_directory_path() / ("combat_lobby_class_preset_test_" + std::to_string(getpid()));
	fs::remove_all(dir);
	SaveRules rules;
	std::string err;
	ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
	{
		FileSaveStore saves(dir.string(), rules, [] { return int64_t{1794524400}; });
		Rig rig({}, false, &saves);
		Client &a = rig.login("ann");
		Client &b = rig.login("bob");
		rig.squad(a, {&b});

		// Teammate changing class broadcasts live in kLobby to squadmates.
		LobbyMessage cls = message(MessageId::kProfile, "class");
		cls.text = "wizard";
		b.send(cls);
		rig.run_ms(kSettleMs);
		const LobbyMessage *a_lobby = a.last(MessageId::kLobby);
		ASSERT_NE(a_lobby, nullptr);
		ASSERT_EQ(a_lobby->view.squad.size(), 2u);
		EXPECT_EQ(a_lobby->view.squad[1].name, "bob");
		EXPECT_EQ(a_lobby->view.squad[1].class_id, "wizard");

		// Only the party leader may change the squad preset; non-leader attempt is refused.
		LobbyMessage preset = message(MessageId::kProfile, "preset");
		preset.text = "sunken_vault";
		b.send(preset);
		rig.run_ms(kSettleMs);
		ASSERT_NE(b.last(MessageId::kRefused), nullptr);
		EXPECT_EQ(b.last(MessageId::kRefused)->about, MessageId::kProfile);
		EXPECT_EQ(b.last(MessageId::kRefused)->text, "leader");
		EXPECT_TRUE(a.last(MessageId::kLobby)->view.preset.empty());

		// Leader preset update broadcasts to both leader and squadmate.
		a.send(preset);
		rig.run_ms(kSettleMs);
		EXPECT_EQ(a.last(MessageId::kLobby)->view.preset, "sunken_vault");
		EXPECT_EQ(b.last(MessageId::kLobby)->view.preset, "sunken_vault");

		// Queuing broadcasts live per-second queue_seconds_left countdown updates.
		b.send(ready(true, true, "sunken_vault_trios"));
		rig.run_ms(kSettleMs);
		const size_t before_idx = a.got.size();
		a.send(ready(true, true, "sunken_vault_trios"));
		rig.run_ms(3200);
		std::vector<uint32_t> countdowns;
		for (size_t i = before_idx; i < a.got.size(); ++i) {
			if (a.got[i].id == MessageId::kLobby && a.got[i].view.queue_squads > 0) {
				const uint32_t sec = a.got[i].view.queue_seconds_left;
				if (countdowns.empty() || countdowns.back() != sec) {
					countdowns.push_back(sec);
				}
			}
		}
		ASSERT_GE(countdowns.size(), 3u) << "expected per-second countdown ticks while queued";
		EXPECT_GT(countdowns[0], countdowns[1]);
		EXPECT_GT(countdowns[1], countdowns[2]);
	}
	fs::remove_all(dir);
}

} // namespace net
