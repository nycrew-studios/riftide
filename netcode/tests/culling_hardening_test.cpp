// Culling hardening: the gaps server LOS culling left open, closed.
// - Bots: the host runs every bot's brain on its whole world and streams the inputs it chose as records, so a culled
//   client never runs a brain on a world it only partly sees (desync review C2's full fix).
// - Spawns: a spawn record names the slot and generation the host placed it in, so a culled world, whose lowest free
//   slot is not the host's, puts it where the host did.
// - Desync detection: a culled tick packet carries the view hash (net/view_hash.h) in place of the state hash.
#include "raid_rig.h"

#include "net/view_hash.h"

#include "combat/bots.h"
#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <memory>
#include <string>
#include <vector>

namespace net {
namespace {

using namespace testrig;

void bo_is_a_bot(Roster &r) {
	r.level_file = "netcode/tests/fixtures/levels/raid_test.json";
	r.players[1].bot = combat::BOT_NORMAL;
}

RaidConfig culled_config() {
	RaidConfig config = raid_config();
	config.los_culling = true;
	return config;
}

void expect_recording_replays(const RaidHost &host) {
	std::string text;
	std::string err;
	ASSERT_TRUE(host.recording_script(text, err)) << err;
	EXPECT_NE(text.find("\"bots_external\": true"), std::string::npos);
	combat::Script script;
	ASSERT_TRUE(combat::parse_script(text, script, err)) << err;
	EXPECT_TRUE(script.bots_external);
	auto world = std::make_unique<combat::World>();
	ASSERT_TRUE(combat::load_pose_dir(*world, repo_dir::poses(), err)) << err;
	ASSERT_TRUE(combat::load_script_level(*world, script, repo_dir::repo(), err)) << err;
	ASSERT_TRUE(combat::run_script(*world, script, err)) << err;
	EXPECT_EQ(world->checksum(), host.world().checksum());
	EXPECT_EQ(world->raid_checksum(), host.world().raid_checksum());
}

// Ana (a person) and Bo (a bot) side by side in the start room, culled: the host drives Bo through records, Ana's
// world follows them, the director's grunt lands in the host's slot, every view hash matches, and the recording
// replays the bot from its records to the host's checksums.
TEST(CullingHardening, ACulledRaidStreamsItsBotAndMatchesEveryViewHash) {
	Rig rig("80", bo_is_a_bot, culled_config());
	Player &ana = rig.add(101, walk_and_swing_ana, 0);
	const combat::World &host = rig.host.world();
	ASSERT_TRUE(host.is_bot(1));
	ASSERT_TRUE(host.bots_external());
	const combat::Vec3 bo_at_start = host.state().actors[1].pos;

	rig.run_until_host_at(600);
	rig.run_until_confirmed(600);

	const ClientSession &s = *ana.session;
	ASSERT_TRUE(s.ready());
	EXPECT_TRUE(s.confirmed_world().bots_external()) << "a culled client runs no bot brain";
	const combat::Vec3 bo = host.state().actors[1].pos;
	EXPECT_TRUE(bo.x != bo_at_start.x || bo.z != bo_at_start.z) << "the bot never moved";
	EXPECT_GT(rig.host.counters().bot_records, 300u);
	EXPECT_GT(rig.host.counters().view_hashes, 0u);
	EXPECT_GT(s.counters().hash_checks, 0u);
	EXPECT_EQ(s.counters().mismatches, 0u) << (s.log().empty() ? std::string() : s.log().front());
	// Ana sees Bo, so her Bo is the host's, moved only by the records.
	const combat::ActorState &her_bo = s.confirmed_world().state().actors[1];
	if (her_bo.active != 0 && host.tick() == s.confirmed_tick()) {
		EXPECT_EQ(her_bo.pos.x, bo.x);
		EXPECT_EQ(her_bo.pos.z, bo.z);
	}
	// The director's grunt (tick 200): wherever it stands for Ana, it is in the host's slot with the host's generation.
	bool found = false;
	for (const TickLog &log : rig.host.recording()) {
		for (const WorldRecord &r : log.world) {
			if (r.type == combat::WCMD_SPAWN) {
				found = true;
				EXPECT_GE(r.spawn.slot, 2) << "the host stamps its slot on the record";
				EXPECT_GE(r.spawn.generation, 0);
			}
		}
	}
	EXPECT_TRUE(found);
	expect_recording_replays(rig.host);
}

// A tampered view hash is a desync like a tampered state hash: one mismatch, one snapshot asked for.
TEST(CullingHardening, AWrongViewHashAsksForASnapshot) {
	Rig rig("80", bo_is_a_bot, culled_config());
	Player &ana = rig.add(101, walk_and_swing_ana, 0, 300);
	rig.run_until_host_at(500);
	rig.run_until_confirmed(500);
	const ClientSession &s = *ana.session;
	ASSERT_GT(ana.tamper->tampered_tick, 0u);
	EXPECT_EQ(s.counters().mismatches, 1u);
	EXPECT_GE(s.counters().resyncs, 1u);
	EXPECT_GT(s.counters().last_match_tick, ana.tamper->tampered_tick) << "the snapshot set it right";
}

combat::WorldSpawn grunt_at(combat::Real x, combat::Real z) {
	combat::WorldSpawn ws;
	ws.kind = "grunt";
	ws.x = x;
	ws.z = z;
	ws.flags = combat::LEVEL_HIDDEN; // asleep: it does not move, so the test reads only where it was put
	return ws;
}

// A spawn with the server's slot and generation lands there, over whatever the culled world held in that slot.
TEST(CullingHardening, ASpawnNamingItsSlotLandsThereOverAGhost) {
	const Roster roster = test_roster();
	combat::World world;
	std::string err;
	ASSERT_TRUE(load_raid_world(world, pose_texts(), roster.level, 11, err)) << err;
	const int ana = world.spawn("player", 1, combat::Loadout{}, combat::SpawnSpot{0, -12, 0});
	ASSERT_GE(ana, 0);
	ASSERT_TRUE(world.step());
	const int first_free = world.state().actor_count;

	combat::WorldCommand cmd;
	cmd.spawn = grunt_at(-6, 0);
	cmd.spawn.slot = first_free + 3; // the host's: past slots this world never saw filled
	cmd.spawn.generation = 4;
	ASSERT_TRUE(world.push_world_command(world.tick() + 1, cmd));
	ASSERT_TRUE(world.step());
	const combat::ActorState &g = world.state().actors[first_free + 3];
	EXPECT_EQ(g.active, 1);
	EXPECT_EQ(g.generation, 4);
	EXPECT_EQ(world.state().actor_count, first_free + 4);
	EXPECT_EQ(world.state().actors[first_free].active, 0) << "the free slots below stay free";
	ASSERT_EQ(world.spawn_placements().size(), 1u);
	EXPECT_EQ(world.spawn_placements()[0].slot, first_free + 3);

	// The host freed that slot while this world could not see it go, and placed another there: it gives way.
	combat::WorldCommand again;
	again.spawn = grunt_at(-4, 0);
	again.spawn.slot = first_free + 3;
	again.spawn.generation = 6;
	ASSERT_TRUE(world.push_world_command(world.tick() + 1, again));
	ASSERT_TRUE(world.step());
	EXPECT_EQ(world.state().actors[first_free + 3].generation, 6);
	EXPECT_NEAR(world.state().actors[first_free + 3].pos.x, -4.0f, 0.05f); // where this spawn stood, not the last

	// Without one, the lowest free slot and the slot's next generation, as ever.
	combat::WorldCommand plain;
	plain.spawn = grunt_at(-2, 0);
	ASSERT_TRUE(world.push_world_command(world.tick() + 1, plain));
	ASSERT_TRUE(world.step());
	ASSERT_EQ(world.spawn_placements().size(), 1u);
	EXPECT_EQ(world.spawn_placements()[0].slot, first_free);
}

TEST(CullingHardening, SpawnRecordsCarryTheirSlotOnTheWire) {
	WorldRecord a;
	a.tick = 9;
	a.type = combat::WCMD_SPAWN;
	a.kind = 3;
	a.spawn.x = 1.5f;
	a.spawn.slot = 41;
	a.spawn.generation = 2;
	WorldRecord b = a;
	b.tick = 10;
	b.spawn.slot = -1;
	b.spawn.generation = -1;
	const std::vector<WorldRecord> records{a, b};
	ByteWriter w;
	ASSERT_TRUE(encode_world_records(records, w));
	ByteReader r(w.data());
	std::vector<WorldRecord> out;
	ASSERT_TRUE(decode_world_records(r, out));
	ASSERT_EQ(out.size(), 2u);
	EXPECT_TRUE(out[0] == a);
	EXPECT_TRUE(out[1] == b);

	WorldRecord bad = a;
	bad.spawn.slot = combat::kMaxActors;
	ByteWriter wb;
	EXPECT_FALSE(encode_world_records(std::span<const WorldRecord>(&bad, 1), wb));
}

// The view hash reads what the sim makes of the actors a peer sees, never their brains, and is never 0.
TEST(CullingHardening, TheViewHashCoversWhatAPeerSeesAndNoBrain) {
	combat::State st{};
	st.actor_count = 3;
	for (int i = 0; i < 3; ++i) {
		st.actors[i].active = 1;
		st.actors[i].hp = 100;
		st.actors[i].pos = combat::Vec3{combat::Real(i), 0, 0};
	}
	const uint32_t all = view_hash(st);
	EXPECT_NE(all, 0u);
	combat::State brain = st;
	brain.actors[1].brain_plan = 7;
	brain.actors[1].brain_target = 2;
	EXPECT_EQ(view_hash(brain), all) << "a brain runs on the host only";
	combat::State moved = st;
	moved.actors[2].pos.x += 0.25f;
	EXPECT_NE(view_hash(moved), all);

	combat::ActorMask seen;
	seen.set(0);
	seen.set(1);
	combat::State hidden_gone = st; // the peer's world: actor 2 is hidden, so its slot is empty there
	hidden_gone.actors[2] = combat::ActorState{};
	EXPECT_EQ(view_hash(st, &seen), view_hash(hidden_gone)) << "the host's view of the peer is the peer's world";
	EXPECT_NE(view_hash(st), view_hash(hidden_gone)) << "a ghost differs";
}

} // namespace
} // namespace net
