// The raid process (#681) in virtual time: results, a dropped player, the raid's end and the recording. Each test
// runs a RaidHost on the loop transport with minimal clients (join, loaded, scripted records, results), then runs
// the host's recording through combat::run_script, as combat_replay does, and expects the host's checksums.
#include "net/raid_host.h"

#include "net/loop_transport.h"
#include "net/raid_log_file.h"

#include "combat/command.h"
#include "combat/raid.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <memory>
#include <nlohmann/json.hpp>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;

constexpr uint16_t kRaidPort = 7400;
constexpr int64_t kFrameUs = 1000000 / combat::kTickRate;
constexpr uint64_t kLeadTicks = 4; // how far past the newest confirmed tick a client stamps its records
constexpr const char *kTestLevel = "netcode/tests/fixtures/levels/raid_test.json"; // the test preset: a 3-minute raid
constexpr const char *kLootLevel = "netcode/tests/fixtures/levels/raid_loot.json"; // the normal preset, no monsters

const combat::PoseTexts &pose_texts() {
	static const combat::PoseTexts texts = [] {
		combat::PoseTexts t;
		std::string err;
		EXPECT_TRUE(combat::read_pose_dir(repo_dir::poses(), t, err)) << err;
		return t;
	}();
	return texts;
}

const combat::World &item_world() { // for item ids
	static const std::unique_ptr<combat::World> world = [] {
		auto w = std::make_unique<combat::World>();
		std::string err;
		EXPECT_TRUE(combat::load_pose_dir(*w, repo_dir::poses(), err)) << err;
		return w;
	}();
	return *world;
}

int16_t item(const char *id) {
	return static_cast<int16_t>(item_world().raid_data().items.find(id));
}

Roster roster_on(const char *level_file) {
	Roster r;
	r.raid_id = 9;
	r.seed = 11;
	r.level_file = level_file;
	std::string err;
	EXPECT_TRUE(combat::read_text_file(repo_dir::repo() + "/" + level_file, r.level, err)) << err;
	r.texts = pose_texts();
	return r;
}

// A player with the arming sword worn and a healing potion in bag slot 0.
RosterPlayer kitted(const char *name, int32_t team, uint64_t ticket, combat::SpawnSpot spot, int32_t max_hp) {
	RosterPlayer p{name, team, ticket, {}, spot};
	p.loadout.worn[combat::WORN_WEAPON] = item("arming_sword");
	p.loadout.bag[0] = item("healing_potion");
	p.loadout.max_hp = max_hp;
	return p;
}

using InputScript = std::function<void(uint64_t tick, InputRecord &r)>;

// A client: joins with its ticket, says loaded, sends its script's records for the ticks ahead of the newest
// confirmed one (acking that one), and keeps the results it is sent.
struct Client {
	std::unique_ptr<LoopTransport> wire;
	PeerId host = kNoPeer;
	uint64_t ticket = 0;
	InputScript script;
	RaidHello hello;
	bool joined = false;
	bool mute = false;    // sends nothing more
	bool dropped = false; // the host let it go
	uint64_t confirmed = 0;
	int64_t next_send_us = 0;
	std::vector<RaidResultBody> results;
	uint64_t ticks = 0;     // tick packets received
	size_t largest = 0;     // the largest tick packet's bytes (a test resets it)
	uint64_t widest = 0;    // the most ticks one packet carried, confirmed_through - base (a test resets it)

	void pump(int64_t now_us) {
		std::vector<NetEvent> events;
		wire->poll(events);
		for (const NetEvent &e : events) {
			if (e.kind == NetEvent::Kind::kConnected) {
				ByteWriter w;
				encode_join(ticket, w);
				wire->send(host, kChannelReliable, w.data());
			} else if (e.kind == NetEvent::Kind::kDisconnected) {
				dropped = true;
			} else {
				on_packet(e);
			}
		}
		if (!joined || mute || dropped || now_us < next_send_us) {
			return;
		}
		next_send_us = now_us + kFrameUs;
		InputsPacket p{confirmed, {}};
		for (uint64_t t = confirmed + 1; t <= confirmed + kLeadTicks; ++t) {
			InputRecord r;
			r.tick = t;
			r.actor = hello.actor;
			script(t, r);
			p.records.push_back(r);
		}
		ByteWriter w;
		ASSERT_TRUE(encode_inputs_packet(p, w));
		wire->send(host, kChannelUnreliable, w.data());
	}

	void on_packet(const NetEvent &e) {
		ByteReader r(e.bytes);
		MessageId id = MessageId::kHello;
		ASSERT_TRUE(read_id(r, id));
		if (id == MessageId::kJoined) {
			ASSERT_TRUE(decode_raid_hello(r, hello));
			joined = true;
			ByteWriter w;
			write_id(w, MessageId::kLoaded);
			wire->send(host, kChannelReliable, w.data());
		} else if (id == MessageId::kTick) {
			TickPacket p;
			ASSERT_TRUE(decode_tick(r, p));
			confirmed = std::max(confirmed, p.confirmed_through);
			++ticks;
			largest = std::max(largest, e.bytes.size());
			widest = std::max(widest, p.confirmed_through - p.base);
		} else if (id == MessageId::kResult) {
			RaidResultBody body;
			ASSERT_TRUE(decode_raid_result(r, body));
			results.push_back(body);
		}
	}
};

struct Rig {
	explicit Rig(const Roster &r) :
			roster(r) {
		std::string err;
		EXPECT_TRUE(load_raid_config((repo_dir::poses() + "/net.json"), config, err)) << err;
		EXPECT_TRUE(server->listen(kRaidPort));
		host = std::make_unique<RaidHost>(*server, config);
		EXPECT_TRUE(host->start(roster, err)) << err;
	}

	Client &connect(uint64_t ticket, InputScript script) {
		auto c = std::make_unique<Client>();
		c->wire = network.endpoint();
		c->ticket = ticket;
		c->script = std::move(script);
		c->host = c->wire->connect("loop", kRaidPort);
		clients.push_back(std::move(c));
		return *clients.back();
	}

	// One millisecond of virtual time: the host, then every client.
	void run_ms() {
		host->tick();
		for (RaidFact &f : host->take_facts()) {
			if (log != nullptr) {
				report(f);
			}
			facts.push_back(std::move(f));
		}
		for (auto &c : clients) {
			c->pump(clock.now_us());
		}
		clock.advance_ms(1);
	}

	// #1886: a fact through report_fact, as combat_server raid reports it; each line printed is kept, and whether the
	// log file already ended with a result's line when that result was printed.
	void report(const RaidFact &f) {
		std::string err;
		const auto print = [this](const json &line) {
			printed.push_back(line);
			if (line.contains("result")) {
				const std::vector<json> lines = log_lines();
				logged_first = logged_first && !lines.empty() && lines.back() == raid_result_line(line["result"]);
			}
		};
		EXPECT_TRUE(report_fact(*log, host->world(), f, print, err)) << err;
	}

	std::vector<json> log_lines() const {
		std::vector<json> lines;
		std::ifstream in(log->path());
		for (std::string text; std::getline(in, text);) {
			lines.push_back(json::parse(text, nullptr, false));
		}
		return lines;
	}

	// Runs until `done` holds or the host has stepped `limit` ticks.
	void run_until(const std::function<bool()> &done, uint64_t limit) {
		while (!done() && host->world().tick() < limit && !host->finished()) {
			run_ms();
		}
	}

	void run_to_tick(uint64_t tick) {
		run_until([&] { return host->world().tick() >= tick; }, tick);
	}

	const RaidFact *result_of(const std::string &name) const {
		const auto it = std::find_if(facts.begin(), facts.end(),
				[&](const RaidFact &f) { return f.kind == RaidFact::Kind::kResult && f.name == name; });
		return it == facts.end() ? nullptr : &*it;
	}

	// The recording through parse_script and run_script, as combat_replay runs it: the host's checksums.
	void expect_recording_replays() const {
		std::string text;
		std::string err;
		ASSERT_TRUE(host->recording_script(text, err)) << err;
		combat::Script script;
		ASSERT_TRUE(combat::parse_script(text, script, err)) << err;
		auto world = std::make_unique<combat::World>();
		ASSERT_TRUE(combat::load_pose_dir(*world, repo_dir::poses(), err)) << err;
		ASSERT_TRUE(combat::load_script_level(*world, script, repo_dir::repo(), err)) << err;
		ASSERT_TRUE(combat::run_script(*world, script, err)) << err;
		EXPECT_EQ(world->tick(), host->world().tick());
		EXPECT_EQ(world->checksum(), host->world().checksum());
		EXPECT_EQ(world->raid_checksum(), host->world().raid_checksum());
		EXPECT_TRUE(combat::verify_script_checksums(*world, script, err)) << err;
		EXPECT_EQ(host->counters().not_applied, 0u);
	}

	VirtualClock clock;
	LoopNetwork network{clock};
	std::unique_ptr<LoopTransport> server = network.endpoint();
	RaidConfig config;
	Roster roster;
	std::unique_ptr<RaidHost> host;
	std::vector<std::unique_ptr<Client>> clients;
	std::vector<RaidFact> facts;
	RaidLogFile *log = nullptr; // #1886: with one, every fact goes through report()
	std::vector<json> printed;
	bool logged_first = true;
};

// No world command but a despawn's: whether the host ever recorded a quit (#1536).
bool any_despawn(const RaidHost &host) {
	for (const TickLog &log : host.recording()) {
		for (const WorldRecord &r : log.world) {
			if (r.type == combat::WCMD_DESPAWN) {
				return true;
			}
		}
	}
	return false;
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

bool has_body(const combat::World &world, int32_t player_slot) {
	const combat::State &s = world.state();
	return std::any_of(s.bodies, s.bodies + s.body_count,
			[player_slot](const combat::BodyState &b) { return b.active != 0 && b.player_slot == player_slot; });
}

} // namespace

// #1536: the 5-minute grace is gone; the raid's config refuses a reconnect_grace_s as an unknown key.
TEST(RaidEnd, ConfigHasNoReconnectGrace) {
	RaidConfig c;
	std::string err;
	ASSERT_TRUE(load_raid_config((repo_dir::poses() + "/net.json"), c, err)) << err;
	EXPECT_FALSE(parse_raid_config(R"({"raid": {"input_margin_ticks": 2, "late_max_ticks": 6, "load_timeout_s": 20,
			"resync_after_ticks": 64, "reconnect_grace_s": 300}})",
			c, err));
}

TEST(RaidEnd, TheResultBodyRoundTripsAndRefusesBadBytes) {
	RaidResultBody b;
	b.outcome = combat::RAID_EXTRACTED;
	b.tick = 431;
	b.home[0] = combat::ItemRef{3, combat::ITEM_FOUND_IN_RAID, -1, 0};
	b.home[4] = combat::ItemRef{12, 0, 5, 0};
	ByteWriter w;
	ASSERT_TRUE(encode_raid_result(b, w));
	ByteReader r(w.data());
	MessageId id = MessageId::kHello;
	ASSERT_TRUE(read_id(r, id));
	EXPECT_EQ(id, MessageId::kResult);
	RaidResultBody out;
	ASSERT_TRUE(decode_raid_result(r, out));
	EXPECT_EQ(out, b);
	for (size_t cut = 1; cut < w.size(); ++cut) { // every cut packet is refused
		ByteReader c(std::span<const uint8_t>(w.data().data(), cut));
		MessageId cid = MessageId::kHello;
		EXPECT_FALSE(read_id(c, cid) && decode_raid_result(c, out)) << cut;
	}
	RaidResultBody bad = b;
	bad.outcome = combat::RAID_RUNNING;
	ByteWriter none;
	EXPECT_FALSE(encode_raid_result(bad, none));
	bad = b;
	bad.home[1].owner = combat::kMaxPlayers;
	EXPECT_FALSE(encode_raid_result(bad, none));
	EXPECT_EQ(none.size(), 0u);
}

// Ana tears seam 0 beside her and extracts about tick 400 with what she brought; Bo fights the test level's pack in
// the fight room and dies later. Two results, then the end, which comes once nobody is inside. #1886: every fact goes
// through the raid log as combat_server raid writes it; the checks on the log follow the raid's.
TEST(RaidEnd, OneExtractsTheOtherDiesThenTheRaidEnds) {
	Roster roster = roster_on(kTestLevel);
	roster.players.push_back(kitted("ana", 1, 101, {0, -14, 0}, 0)); // 2 m from seam 0: in tear reach, not in it
	roster.players.push_back(kitted("bo", 2, 202, {0, -31, 0}, 700)); // in the fight room, facing the pack
	Rig rig(roster);
	const std::filesystem::path dir =
			std::filesystem::temp_directory_path() / ("combat_raid_end_test_" + std::to_string(getpid()));
	std::filesystem::remove_all(dir);
	auto logFile = std::make_unique<RaidLogFile>();
	auto &log = *logFile;
	std::string err;
	ASSERT_TRUE(log.open((dir / "raids").string(), roster.raid_id, err)) << err;
	ASSERT_TRUE(log.append(raid_log_header(roster, rig.host->world(), 1794524400), err)) << err;
	EXPECT_EQ(log.path(), (dir / "raids" / "9.jsonl").string());
	rig.log = &log;
	Client &ana = rig.connect(101, [](uint64_t t, InputRecord &r) {
		quantise(r, 0, t >= 392 ? -1 : 0, 0, 0); // steps into the open seam (the tear opens on about tick 390)
		if (t == 90) {
			r.has_raid_action = true;
			r.raid_action.op = combat::RAID_TEAR;
			r.raid_action.seam = 0;
		}
	});
	Client &bo = rig.connect(202, [](uint64_t t, InputRecord &r) {
		quantise(r, 0, 0, 0, 0);
		// One basic on the first grunt every two seconds.
		r.commands = t % 120 == 40 ? 1u << combat::CMD_LIGHT : 0;
		r.order = {true, t % 120 >= 40 && t % 120 < 70 ? 2 : -1};
	});
	rig.run_until([&] { return rig.host->ended(); }, 6000);
	ASSERT_TRUE(rig.host->ended());

	ASSERT_EQ(rig.facts.size(), 3u);
	const RaidFact &a = rig.facts[0];
	const RaidFact &b = rig.facts[1];
	EXPECT_EQ(a.name, "ana");
	EXPECT_EQ(a.result.outcome, combat::RAID_EXTRACTED);
	EXPECT_FALSE(a.scrap_gold.has_value());
	EXPECT_GE(a.result.tick, 390u);
	EXPECT_LE(a.result.tick, 420u);
	EXPECT_EQ(a.result.home[combat::WORN_WEAPON].def, item("arming_sword"));
	EXPECT_EQ(a.result.home[combat::kWornSlots].def, item("healing_potion"));
	EXPECT_EQ(b.name, "bo");
	EXPECT_EQ(b.result.outcome, combat::RAID_DIED);
	EXPECT_EQ(b.scrap_gold, 0); // A death without shattering still overrides the legacy kit estimate.
	EXPECT_GT(b.result.tick, a.result.tick); // the raid stepped on after Ana left
	EXPECT_EQ(b.result.home[combat::WORN_WEAPON].def, -1); // nothing comes home from a death
	EXPECT_EQ(rig.facts[2].kind, RaidFact::Kind::kEnd);
	EXPECT_EQ(rig.facts[2].ticks, rig.host->world().tick());
	EXPECT_EQ(rig.host->world().tick(), b.result.tick); // ended on the tick the last one went
	EXPECT_GT(a.xp.extract, 0); // #1864: the raid counts, and an extraction pays its flat grant and bonus
	EXPECT_EQ(a.xp.kept, a.xp.earned + a.xp.extract + a.xp.bonus);
	EXPECT_EQ(b.xp.extract, 0);
	EXPECT_LE(b.xp.kept, b.xp.earned); // a death keeps a share

	// Each client was sent its own result, and is let go 2 s later.
	rig.run_until([&] { return rig.host->finished(); }, UINT64_MAX);
	rig.run_ms();
	ASSERT_EQ(ana.results.size(), 1u);
	EXPECT_EQ(ana.results[0], a.result);
	ASSERT_EQ(bo.results.size(), 1u);
	EXPECT_EQ(bo.results[0], b.result);
	EXPECT_TRUE(ana.dropped);
	EXPECT_TRUE(bo.dropped);
	EXPECT_TRUE(rig.host->finished());
	rig.expect_recording_replays();

	// The raid log: the header, a result line equal to each printed result, the end; each result on the file before
	// it was printed.
	const std::vector<json> lines = rig.log_lines();
	ASSERT_EQ(lines.size(), 4u);
	ASSERT_EQ(rig.printed.size(), 3u);
	EXPECT_TRUE(rig.logged_first);
	EXPECT_EQ(lines[0]["raid_log"], 0);
	EXPECT_EQ(lines[0]["raid_id"], 9);
	EXPECT_EQ(lines[0]["level"], kTestLevel);
	EXPECT_EQ(lines[0]["preset"], "test");
	EXPECT_EQ(lines[0]["timer_ticks"], rig.host->world().raid_data().rules.timer_ticks);
	EXPECT_EQ(lines[0]["seed"], 11);
	EXPECT_EQ(lines[0]["unix"], 1794524400);
	EXPECT_EQ(lines[0]["players"], json::parse(R"([{"actor": 0, "name": "ana", "team": 1, "bot": false},
			{"actor": 1, "name": "bo", "team": 2, "bot": false}])"));
	for (size_t i = 0; i < 2; ++i) {
		const json &result = rig.printed[i]["result"];
		EXPECT_EQ(lines[1 + i], raid_result_line(result));
		EXPECT_EQ(lines[1 + i]["ev"], "result");
		EXPECT_EQ(lines[1 + i]["t"], rig.facts[i].result.tick);
		EXPECT_EQ(result["actor"], i);
		EXPECT_EQ(result["name"], rig.facts[i].name);
	}
	EXPECT_EQ(rig.printed[0]["result"]["outcome"], "extracted");
	EXPECT_EQ(rig.printed[1]["result"]["outcome"], "died");
	EXPECT_EQ(lines[3], (json{{"t", rig.facts[2].ticks}, {"ev", "end"}, {"recording", ""}}));
	EXPECT_EQ(rig.printed[2], (json{{"end", json{{"ticks", rig.facts[2].ticks}, {"recording", ""}}}}));
	std::vector<json> results;
	ASSERT_TRUE(read_raid_results(log.path(), results));
	ASSERT_EQ(results.size(), 2u);
	EXPECT_EQ(results[0], rig.printed[0]["result"]);
	EXPECT_EQ(results[1], rig.printed[1]["result"]);
	rig.log = nullptr;
	logFile.reset(); // Windows cannot unlink an open raid log.
	std::filesystem::remove_all(dir);
}

// #1886: a log a crash cut mid-line still gives the results before the cut, as printed; no file reads false.
TEST(RaidEnd, ACutRaidLogGivesItsWholeResults) {
	const std::filesystem::path path =
			std::filesystem::temp_directory_path() / ("combat_raid_end_cut_" + std::to_string(getpid()) + ".jsonl");
	const json result = json::parse(R"({"actor": 1, "name": "bo", "outcome": "died", "tick": 812, "home": [],
			"xp": {"kept": 30}})");
	std::ofstream(path) << R"({"raid_log": 0, "raid_id": 4})" << "\n"
						<< raid_result_line(result).dump() << "\n"
						<< R"({"t": 900, "ev": "result", "name": "an)";
	std::vector<json> results;
	ASSERT_TRUE(read_raid_results(path.string(), results));
	ASSERT_EQ(results.size(), 1u);
	EXPECT_EQ(results[0], result);
	EXPECT_EQ(raid_result_line(result)["t"], 812);
	EXPECT_FALSE(raid_result_line(result).contains("tick"));
	std::filesystem::remove(path);
	EXPECT_FALSE(read_raid_results(path.string(), results));
}

// #1536: Ana walks, then her connection drops at tick 200: one release record, then she stands until the raid ends,
// on the test preset's 3-minute timer; a grunt the director spawns hits her (she has hp for the whole raid). No quit is
// ever recorded: the timer ends her, and the raid with her.
TEST(RaidEnd, ADroppedPlayerStandsUntilTheRaidEnds) {
	Roster roster = roster_on(kTestLevel);
	roster.players.push_back(kitted("ana", 1, 101, {0, 0, 0}, 1000000));
	combat::ScriptWorldEntry grunt;
	grunt.tick = 250;
	grunt.cmd.spawn.kind = "grunt";
	grunt.cmd.spawn.x = 3;
	grunt.cmd.spawn.z = 3;
	roster.director.push_back(grunt);
	Rig rig(roster);
	Client &ana = rig.connect(101, [](uint64_t, InputRecord &r) {
		quantise(r, combat::Real(0.3), 0, 1, 0);
		r.commands = 1u << combat::CMD_SPRINT_HOLD;
	});
	rig.run_to_tick(200);
	ana.wire->disconnect(ana.host);
	rig.run_to_tick(300);
	const uint64_t dropped = release_tick(*rig.host, 0);
	EXPECT_GE(dropped, 200u);
	EXPECT_LE(dropped, 202u);
	const std::vector<RaidNote> notes = rig.host->take_notes(); // the pilot's log: one drop line, hers
	ASSERT_EQ(notes.size(), 1u);
	EXPECT_EQ(notes[0].kind, RaidNote::Kind::kDrop);
	EXPECT_EQ(notes[0].player, 0);
	EXPECT_EQ(notes[0].name, "ana");
	EXPECT_GE(notes[0].tick, 200u);
	EXPECT_LE(notes[0].tick, 202u);
	const combat::ActorState &s = rig.host->world().state().actors[0];
	EXPECT_EQ(s.in_move_x, 0); // she stopped
	EXPECT_EQ(s.in_move_z, 0);
	const uint64_t end_tick = static_cast<uint64_t>(rig.host->world().raid_state().raid_tick_end);
	rig.run_to_tick(end_tick - 1);
	EXPECT_TRUE(rig.host->world().valid_actor(0)); // she stood the whole raid
	EXPECT_FALSE(s.ko);
	EXPECT_LT(s.hp, s.max_hp); // the grunt hit her
	EXPECT_TRUE(rig.facts.empty());
	rig.run_until([&] { return rig.host->ended(); }, end_tick + 10);
	ASSERT_TRUE(rig.host->ended());
	const combat::RaidPlayerState &p = rig.host->world().raid_state().players[0];
	EXPECT_EQ(p.outcome, combat::RAID_TIMED_OUT);
	EXPECT_EQ(p.outcome_tick, static_cast<int32_t>(end_tick));
	EXPECT_FALSE(any_despawn(*rig.host));
	ASSERT_EQ(rig.facts.size(), 2u); // her result, then the end
	EXPECT_EQ(rig.facts[0].result.outcome, combat::RAID_TIMED_OUT);
	EXPECT_EQ(rig.facts[1].kind, RaidFact::Kind::kEnd);
	EXPECT_TRUE(ana.results.empty()); // nobody to send it to
	rig.expect_recording_replays();
}

// Ana goes silent at tick 100 and is dropped 5 s later; Bo, beside her, kills her at about tick 500: an ordinary
// death with its result then, and a body that holds her items. No quit is recorded for her.
TEST(RaidEnd, ASilentPlayerIsDroppedAndAnotherPlayerKillsIt) {
	Roster roster = roster_on(kLootLevel);
	RosterPlayer ana_player = kitted("ana", 1, 101, {0, -1.4f, 180}, 1);
	ana_player.loadout.bag[1] = item("healing_potion"); // Safe Pocket keeps bag[0]; corpse holds bag[1].
	roster.players.push_back(std::move(ana_player));
	roster.players.push_back(kitted("bo", 2, 202, {0, 0, 0}, 0)); // facing north, at Ana
	Rig rig(roster);
	Client &ana = rig.connect(101, [](uint64_t, InputRecord &r) { quantise(r, 0, 0, 0, 0); });
	rig.connect(202, [](uint64_t t, InputRecord &r) {
		quantise(r, 0, 0, 0, 0);
		r.commands = t == 480 ? 1u << combat::CMD_LIGHT : 0;
		r.order = {true, t >= 480 && t < 510 ? 0 : -1};
	});
	rig.run_to_tick(100);
	ana.mute = true;
	rig.run_to_tick(470);
	EXPECT_TRUE(ana.dropped);
	const uint64_t dropped = release_tick(*rig.host, 0); // 5 s (300 ticks) after her last packet
	EXPECT_GE(dropped, 395u);
	EXPECT_LE(dropped, 410u);
	EXPECT_TRUE(rig.facts.empty());
	const uint64_t bleed = static_cast<uint64_t>(rig.host->world().raid_data().rules.down.bleed_ticks);
	rig.run_until([&] { return rig.result_of("ana") != nullptr; }, 480 + bleed + 60); // #926: she goes down first
	const RaidFact *a = rig.result_of("ana");
	ASSERT_NE(a, nullptr);
	EXPECT_EQ(a->result.outcome, combat::RAID_DIED);
	EXPECT_GE(a->result.tick, 480u);
	rig.run_until([&] { return has_body(rig.host->world(), 0); }, a->result.tick + 600);
	EXPECT_TRUE(has_body(rig.host->world(), 0));
	const combat::RaidPlayerState &p = rig.host->world().raid_state().players[0];
	EXPECT_EQ(p.held[combat::WORN_WEAPON].def, item("arming_sword"));
	EXPECT_EQ(p.bag[combat::kSafeBagSlot].def, item("healing_potion"));
	EXPECT_EQ(p.held[combat::kWornSlots + 1].def, item("healing_potion"));
	EXPECT_FALSE(rig.host->ended()); // Bo is still inside
	for (const TickLog &log : rig.host->recording()) {
		EXPECT_TRUE(log.world.empty()); // no quit: a drop never records one (#1536)
	}
	rig.expect_recording_replays();
}

// A player never joins: the raid starts after the load timeout and the straggler's actor stands until the raid's
// timer ends it (#1536: no grace), on the test preset's 3-minute raid.
TEST(RaidEnd, AStragglerStandsUntilTheRaidEnds) {
	Roster roster = roster_on(kTestLevel);
	roster.players.push_back(kitted("ana", 1, 101, {0, 0, 0}, 0));
	Rig rig(roster);
	rig.run_until([&] { return rig.host->stepping(); }, 1);
	EXPECT_GE(rig.clock.now_us(), int64_t{rig.config.load_timeout_s} * 1000000);
	rig.run_to_tick(1); // the timer is set on the raid's first step
	const uint64_t end_tick = static_cast<uint64_t>(rig.host->world().raid_state().raid_tick_end);
	rig.run_until([&] { return rig.host->ended(); }, end_tick + 10);
	ASSERT_EQ(rig.facts.size(), 2u);
	EXPECT_EQ(rig.facts[0].result.outcome, combat::RAID_TIMED_OUT);
	EXPECT_EQ(rig.facts[0].result.tick, end_tick);
	EXPECT_FALSE(any_despawn(*rig.host));
	rig.expect_recording_replays();
	// Ana turns up after the end: she is let go at once, and the process may exit.
	Client &late = rig.connect(101, [](uint64_t, InputRecord &) {});
	for (int ms = 0; ms < 10; ++ms) {
		rig.run_ms();
	}
	EXPECT_TRUE(late.dropped);
	EXPECT_FALSE(late.joined);
	EXPECT_TRUE(rig.host->finished());
}

// #927, #875: Bo kills Ana, alone on her squad, on the loot level (no monsters). Her peer stays as a watcher: her
// records are ignored, her acks read, so each tick packet she gets carries only the ticks since her ack, as a
// standing player's does. `bo_out` (null: never) is Bo's script's switch: he stops swinging once Ana is out.
struct Watch {
	Rig rig;
	Client *ana = nullptr;
	Client *bo = nullptr;
	const RaidFact *result = nullptr;
	uint64_t ticks_then = 0;

	Watch() :
			rig(roster()) {
		ana = &rig.connect(101, [](uint64_t t, InputRecord &r) {
			quantise(r, 0, 0, 0, 0);
			// From tick 200, once Bo has her down (#1056: her own sword chain would launch him out of reach): dropped
			// while she is down, ignored once she is out (no record of hers is applied).
			r.commands = t >= 200 ? 1u << combat::CMD_LIGHT : 0;
			r.order = {true, t >= 200 ? 1 : -1};
		});
		auto out = std::make_shared<bool>(false);
		bo = &rig.connect(202, [out](uint64_t t, InputRecord &r) {
			quantise(r, 0, 0, 0, 0);
			r.commands = !*out && t >= 100 && t % 20 == 0 ? 1u << combat::CMD_LIGHT : 0;
			r.order = {true, !*out && t >= 100 ? 0 : -1};
		});
		const uint64_t bleed = static_cast<uint64_t>(rig.host->world().raid_data().rules.down.bleed_ticks);
		rig.run_until([&] { return rig.result_of("ana") != nullptr; }, 100 + bleed + 60); // #926: down first
		result = rig.result_of("ana");
		*out = true;
		ticks_then = ana->ticks;
		ana->largest = 0;
		ana->widest = 0;
	}

	static Roster roster() {
		Roster r = roster_on(kLootLevel);
		r.players.push_back(kitted("ana", 1, 101, {0, -1.4f, 180}, 1));
		r.players.push_back(kitted("bo", 2, 202, {0, 0, 0}, 0)); // facing north, at Ana
		return r;
	}

	// Her watch so far: let go of by nobody, a tick packet each tick, each as narrow as a standing player's.
	void expect_watching(uint64_t ticks_on) const {
		EXPECT_FALSE(ana->dropped);
		EXPECT_GE(ana->ticks, ticks_then + ticks_on - 2);
		EXPECT_LE(ana->widest, 8u); // her ack moves: not up to resync_after_ticks (64) as before #875
		EXPECT_LT(ana->largest, 1500u);
		EXPECT_EQ(ana->results.size(), 1u);
	}
};

TEST(RaidEnd, ADeadPlayerWatchesUntilItLeaves) {
	Watch w;
	ASSERT_NE(w.result, nullptr);
	EXPECT_EQ(w.result->result.outcome, combat::RAID_DIED);
	const uint64_t out = w.result->result.tick;
	w.rig.run_to_tick(out + 4 * combat::kTickRate); // twice the 2 s a dead peer was let go after
	w.expect_watching(4 * combat::kTickRate);
	std::vector<RaidNote> notes = w.rig.host->take_notes(); // the pilot's spectate time starts with her result
	ASSERT_EQ(notes.size(), 1u);
	EXPECT_EQ(notes[0].kind, RaidNote::Kind::kWatchStart);
	EXPECT_EQ(notes[0].name, "ana");
	EXPECT_GE(notes[0].tick, out);
	for (uint64_t t = out + 1; t < w.rig.host->recording().size(); ++t) {
		for (const InputRecord &r : w.rig.host->recording()[t].inputs) {
			EXPECT_NE(r.actor, 0) << t; // none of her records after her result
		}
	}
	EXPECT_EQ(w.rig.host->counters().foreign, 0u);

	// She leaves: her client disconnects, and the host forgets her peer; the raid goes on for Bo.
	w.ana->wire->disconnect(w.ana->host);
	const uint64_t bo_ticks = w.bo->ticks;
	const uint64_t unsent = w.rig.host->counters().unsent_ticks;
	w.rig.run_to_tick(out + 5 * combat::kTickRate);
	EXPECT_FALSE(w.rig.host->ended());
	notes = w.rig.host->take_notes(); // and ends when she leaves; a watcher's leaving is no drop
	ASSERT_EQ(notes.size(), 1u);
	EXPECT_EQ(notes[0].kind, RaidNote::Kind::kWatchEnd);
	EXPECT_EQ(notes[0].name, "ana");
	EXPECT_EQ(w.rig.host->counters().unsent_ticks, unsent); // no tick packet for a peer that left
	EXPECT_GE(w.bo->ticks, bo_ticks + combat::kTickRate - 2);
	w.rig.expect_recording_replays();
}

// Ana watches until the raid ends: Bo leaves on purpose (#1536: his quit, then his disconnect), his despawn is
// recorded on the next tick and he dies, nobody is left inside, and then both peers are let go.
TEST(RaidEnd, ADeadPlayerWatchesUntilTheRaidEnds) {
	Watch w;
	ASSERT_NE(w.result, nullptr);
	w.rig.run_to_tick(w.result->result.tick + 60);
	ByteWriter quit;
	write_id(quit, MessageId::kQuit);
	w.bo->wire->send(w.bo->host, kChannelReliable, quit.data());
	w.bo->wire->disconnect(w.bo->host);
	const uint64_t left = w.rig.host->world().tick();
	w.rig.run_until([&] { return w.rig.host->ended(); }, left + 60);
	ASSERT_TRUE(w.rig.host->ended());
	EXPECT_EQ(w.rig.host->counters().quits, 1u);
	EXPECT_TRUE(any_despawn(*w.rig.host));
	w.expect_watching(w.rig.host->world().tick() - w.result->result.tick);
	ASSERT_EQ(w.rig.facts.size(), 3u); // her result, his, the end
	EXPECT_EQ(w.rig.facts[1].result.outcome, combat::RAID_DIED); // his quit
	EXPECT_LE(w.rig.facts[1].result.tick, left + 10);
	EXPECT_EQ(w.rig.facts[2].kind, RaidFact::Kind::kEnd);
	w.rig.run_until([&] { return w.rig.host->finished(); }, UINT64_MAX);
	EXPECT_TRUE(w.ana->dropped); // kResultLingerUs after the end
	std::vector<RaidNote> hers; // her watch, start to end
	for (const RaidNote &n : w.rig.host->take_notes()) {
		EXPECT_NE(n.kind, RaidNote::Kind::kDrop) << n.name; // his quit is no drop
		if (n.player == 0) {
			hers.push_back(n);
		}
	}
	ASSERT_EQ(hers.size(), 2u);
	EXPECT_EQ(hers[0].kind, RaidNote::Kind::kWatchStart);
	EXPECT_EQ(hers[1].kind, RaidNote::Kind::kWatchEnd);
	EXPECT_GE(hers[1].tick, hers[0].tick);
	EXPECT_EQ(w.ana->results.size(), 1u);
	w.rig.expect_recording_replays();
}

// #1902: the result's counts. Ana alone on the test level: two grunts and an elite spawn awake around her at tick 5
// (hp_mult 0.01: one light kills; damage_mult 0), she sweeps them with lights, then walks up to seam 0, tears it,
// and steps in. Her script reads the host's world to steer (a test's shortcut), memoised by tick so every copy of a
// record the client re-sends is the same.
TEST(RaidEnd, TheResultCountsKillsByKindAndSeamsTorn) {
	Roster roster = roster_on(kTestLevel);
	roster.players.push_back(kitted("ana", 1, 101, {0, -12, 0}, 100000));
	const std::pair<const char *, combat::Real> spawns[] = {{"grunt", -2}, {"grunt", 2}, {"grunt_elite", 0}};
	for (const auto &[kind, x] : spawns) {
		combat::ScriptWorldEntry e;
		e.tick = 5;
		e.cmd.spawn.kind = kind;
		e.cmd.spawn.x = x;
		e.cmd.spawn.z = x == 0 ? -9.5f : -12;
		e.cmd.spawn.hp_mult = combat::Real(0.01);
		e.cmd.spawn.damage_mult = 0;
		roster.director.push_back(e);
	}
	Rig rig(roster);
	constexpr combat::Real kSeamZ = -16; // raid_test.json's seam 0, at x 0
	auto memo = std::make_shared<std::map<uint64_t, InputRecord>>();
	auto tear = std::make_shared<uint64_t>(0); // the tick the tear was sent; 0: not yet
	rig.connect(101, [&rig, memo, tear](uint64_t t, InputRecord &r) {
		if (const auto m = memo->find(t); m != memo->end()) {
			r = m->second;
			return;
		}
		const combat::World &w = rig.host->world();
		quantise(r, 0, 0, 0, 0);
		if (!w.valid_actor(0)) { // she has left; the result is on its way
			return;
		}
		const combat::State &st = w.state();
		const combat::Vec3 at = st.actors[0].pos;
		// The nearest live monster within 8 m (the level's pack sleeps in the fight room, farther), else the seam.
		combat::Real tx = 0;
		combat::Real tz = kSeamZ;
		int target = -1;
		combat::Real best = 8;
		for (int i = 1; i < st.actor_count; ++i) {
			const combat::ActorState &m = st.actors[i];
			const combat::Real d = std::hypot(m.pos.x - at.x, m.pos.z - at.z);
			if (w.valid_actor(i) && m.ko == 0 && m.player_slot < 0 && d < best) {
				best = d;
				tx = m.pos.x;
				tz = m.pos.z;
				target = i;
			}
		}
		const combat::Real d = std::hypot(tx - at.x, tz - at.z);
		const combat::Real yaw = std::atan2(at.x - tx, at.z - tz); // Godot's yaw: 0 looks down -Z
		const bool open = w.raid_state().seams[0].phase == combat::SEAM_OPEN;
		quantise(r, 0, 0, yaw, 0);
		if (t < 20) {
			r.commands = 0; // the monsters spawn on tick 5
		} else if (target >= 0) {
			r.order = {true, target}; // chase and attack the nearest living monster
			r.commands = 1u << combat::CMD_LIGHT;
		} else if (*tear == 0 && d > 1.8f) {
			quantise(r, 0, -1, yaw, 0); // up to the seam
		} else if (*tear == 0) {
			*tear = t;
			r.has_raid_action = true;
			r.raid_action.op = combat::RAID_TEAR;
			r.raid_action.seam = 0;
		} else if (open && d > 0.2f) {
			quantise(r, 0, -1, yaw, 0); // into it
		}
		(*memo)[t] = r;
	});
	rig.run_until([&] { return rig.result_of("ana") != nullptr; }, 1500);
	const RaidFact *a = rig.result_of("ana");
	ASSERT_NE(a, nullptr);
	EXPECT_EQ(a->result.outcome, combat::RAID_EXTRACTED);
	RaidCounts want;
	want.kills = {{"grunt", 2}, {"grunt_elite", 1}};
	want.seams = 1;
	EXPECT_EQ(a->counts, want);
	EXPECT_EQ(counts_json(a->counts), R"({"kills":{"grunt":2,"grunt_elite":1},"seams":1})");
	rig.run_until([&] { return rig.host->ended(); }, a->result.tick + 10);
	rig.expect_recording_replays(); // the counter changed no state: the recording replays to the host's checksums
}

// #1902: Bo (team 2) downs and finishes Cy, whose squadmate Ana stands far off, on the loot level (no monsters); then
// Bo quits, which is a death. His result counts one player; Cy's and Ana's count nothing (a teammate is never one).
TEST(RaidEnd, TheResultCountsAPlayerOfAnotherTeam) {
	Roster roster = roster_on(kLootLevel);
	roster.players.push_back(kitted("ana", 1, 101, {12, 12, 0}, 0));
	roster.players.push_back(kitted("cy", 1, 303, {0, -1.4f, 180}, 1));
	roster.players.push_back(kitted("bo", 2, 202, {0, 0, 0}, 0)); // facing north, at Cy
	Rig rig(roster);
	Client &ana = rig.connect(101, [](uint64_t, InputRecord &r) { quantise(r, 0, 0, 0, 0); });
	rig.connect(303, [](uint64_t, InputRecord &r) { quantise(r, 0, 0, 0, 0); });
	auto out = std::make_shared<bool>(false);
	Client &bo = rig.connect(202, [out](uint64_t t, InputRecord &r) {
		quantise(r, 0, 0, 0, 0);
		r.commands = !*out && t >= 100 && t % 20 == 0 ? 1u << combat::CMD_LIGHT : 0;
		r.order = {true, !*out && t >= 100 ? 1 : -1}; // Cy, not her distant squadmate Ana
	});
	const uint64_t bleed = static_cast<uint64_t>(rig.host->world().raid_data().rules.down.bleed_ticks);
	rig.run_until([&] { return rig.result_of("cy") != nullptr; }, 100 + bleed + 60);
	ASSERT_NE(rig.result_of("cy"), nullptr);
	*out = true;
	const uint64_t cy_out = rig.host->world().tick();
	rig.run_to_tick(cy_out + 30);
	for (Client *c : {&bo, &ana}) {
		ByteWriter quit;
		write_id(quit, MessageId::kQuit);
		c->wire->send(c->host, kChannelReliable, quit.data());
	}
	rig.run_until([&] { return rig.host->ended(); }, cy_out + 120);
	const RaidFact *b = rig.result_of("bo");
	ASSERT_NE(b, nullptr);
	EXPECT_EQ(b->result.outcome, combat::RAID_DIED); // his quit
	RaidCounts one;
	one.players = 1;
	EXPECT_EQ(b->counts, one);
	EXPECT_EQ(counts_json(b->counts), R"({"players":1})");
	EXPECT_EQ(rig.result_of("cy")->counts, RaidCounts{});
	ASSERT_NE(rig.result_of("ana"), nullptr);
	EXPECT_EQ(counts_json(rig.result_of("ana")->counts), "{}");
	rig.expect_recording_replays();
}

// #1902: the counter on hand-made events over a started world (players 0 and 1 on teams 1 and 2, the test level's
// sleeping pack after them). A kill whose killer's own KO came first, in the same tick or an earlier one, is not
// counted; a teammate's KO is not a player; another team's is; a KO that names nobody goes to the downer.
TEST(RaidEnd, TheCounterSkipsKillsAfterTheKillersDeath) {
	Roster roster = roster_on(kTestLevel);
	roster.players.push_back(kitted("ana", 1, 101, {0, 0, 0}, 0));
	roster.players.push_back(kitted("bo", 2, 202, {4, 0, 0}, 0));
	roster.players.push_back(kitted("cy", 1, 303, {-4, 0, 0}, 0));
	combat::World world;
	std::string err;
	ASSERT_TRUE(start_raid_world(world, roster, err)) << err;
	const int monster = 3; // the pack's first
	ASSERT_TRUE(world.valid_actor(monster));
	ASSERT_LT(world.state().actors[monster].player_slot, 0);
	const std::string kind = world.data().kinds[static_cast<size_t>(world.state().actors[monster].kind)].name;
	const auto ev = [](int type, int actor, int other) {
		combat::Event e;
		e.type = type;
		e.actor = actor;
		e.other = other;
		return e;
	};
	const auto ko = [&ev](int actor, int other) { return ev(combat::EV_KO, actor, other); };
	RaidCounter counter;
	counter.observe(world, {ko(monster, 1), ko(2, 0), ko(0, 1), ko(monster, 0)}); // Ana dies, then "kills"
	counter.observe(world, {ko(monster, 0)});                                     // and again, a tick later
	const int ana = world.state().actors[0].player_slot;
	const int bo = world.state().actors[1].player_slot;
	EXPECT_EQ(counter.counts(ana), RaidCounts{}); // Cy is her teammate; her kill came after her own KO
	RaidCounts want;
	want.kills = {{kind, 1}};
	want.players = 1;
	EXPECT_EQ(counter.counts(bo), want);

	// A KO that names nobody (a quit: World::despawn_actor; the raid's timer) goes to the downer, as XP pays it,
	// unless the player was revived since.
	RaidCounter quits;
	quits.observe(world, {ev(combat::EV_DOWN, 2, 1), ev(combat::EV_REVIVED, 2, 0), ko(2, -1)}); // Cy: nobody's
	quits.observe(world, {ev(combat::EV_DOWN, 1, 0), ko(1, -1)});                              // Bo: Ana's
	EXPECT_EQ(quits.counts(bo), RaidCounts{});
	RaidCounts one;
	one.players = 1;
	EXPECT_EQ(quits.counts(ana), one);
	EXPECT_EQ(counter.counts(-1), RaidCounts{});
	EXPECT_EQ(counter.counts(combat::kMaxPlayers), RaidCounts{});
}

// #1864: the raid process counts XP on the roster's floor (else "raid"), and its recording names that floor as the
// script's "xp_floor", so a raid with a monster KO, whose raid_checksum() folds the progression state, replays
// through combat_replay to the host's checksums.
TEST(RaidEnd, ARaidCountsXpAndItsRecordingReplaysWithItsFloor) {
	Roster roster = roster_on(kTestLevel);
	roster.players.push_back(kitted("ana", 1, 101, {0, 0, 0}, 1000000)); // facing north, at the grunt
	combat::ScriptWorldEntry grunt;
	grunt.tick = 10;
	grunt.cmd.spawn.kind = "grunt";
	grunt.cmd.spawn.z = -1.4f;
	grunt.cmd.spawn.yaw_deg = 180;
	grunt.cmd.spawn.hp_mult = combat::Real(0.05); // a light or two downs it
	roster.director.push_back(grunt);
	Rig rig(roster);
	rig.connect(101, [](uint64_t t, InputRecord &r) {
		quantise(r, 0, 0, 0, 0);
		r.commands = t % 40 == 20 ? 1u << combat::CMD_LIGHT : 0;
		r.order = {true, t >= 20 ? 4 : -1}; // one player, three level spawns, then the director's grunt
	});
	const int32_t slot = rig.host->world().state().actors[0].player_slot;
	rig.run_until([&] { return rig.host->world().progression_state().players[slot].kills > 0; }, 1500);
	EXPECT_NE(rig.host->world().progression_state().ever, 0);
	ASSERT_GT(rig.host->world().progression_state().players[slot].kills, 0) << "ana never downed the grunt";
	std::string text;
	std::string err;
	ASSERT_TRUE(rig.host->recording_script(text, err)) << err;
	EXPECT_NE(text.find("\"xp_floor\": \"raid\""), std::string::npos);
	EXPECT_EQ(raid_xp_floor(roster), "raid");
	roster.floor = "throat";
	EXPECT_EQ(raid_xp_floor(roster), "throat");
	rig.expect_recording_replays();
}

TEST(RaidEnd, ALevelWithoutARaidIsRefused) {
	Roster roster = roster_on("poses/arena.json");
	roster.players.push_back(kitted("ana", 1, 101, {0, 0, 0}, 0));
	VirtualClock clock;
	LoopNetwork network{clock};
	auto server = network.endpoint();
	RaidConfig config;
	std::string err;
	ASSERT_TRUE(load_raid_config((repo_dir::poses() + "/net.json"), config, err)) << err;
	RaidHost host(*server, config);
	EXPECT_FALSE(host.start(roster, err));
	EXPECT_NE(err.find("raid"), std::string::npos) << err;
}

} // namespace net
