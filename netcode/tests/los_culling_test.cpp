// Tests for server-side LOS culling (#24, GDD §8.3): zero coordinate/inventory leakage across walls,
// instant reveal on entering LOS, hearing radius (~14m), Vision Flare sphere reveals, Smoke Vial
// cylinder occlusion, teammate visibility, unopened chest / unsearched corpse redaction, and TickPacket flags.
#include "net/los_culling.h"

#include "net/loop_transport.h"
#include "net/protocol.h"
#include "net/raid_host.h"

#include "combat/command.h"
#include "combat/raid.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <algorithm>
#include <memory>
#include <string>
#include <vector>

namespace net {
namespace {

const combat::PoseTexts &pose_texts() {
	static const combat::PoseTexts texts = [] {
		combat::PoseTexts t;
		std::string err;
		EXPECT_TRUE(combat::read_pose_dir(repo_dir::poses(), t, err)) << err;
		return t;
	}();
	return texts;
}

RaidConfig base_raid_config() {
	RaidConfig cfg;
	std::string err;
	EXPECT_TRUE(load_raid_config(repo_dir::poses() + "/net.json", cfg, err)) << err;
	return cfg;
}

// Two 48m rooms separated by a solid wall at z = -24 on x in [-24, -6] and [6, 24] with a central doorway x in (-6, 6).
std::string culling_level_json() {
	return R"({
  "schema": 1,
  "gravity_mps2": 9.81,
  "rooms": [
    { "id": 0, "role": "start", "min": [-24, -24], "max": [24, 24] },
    { "id": 1, "role": "fight", "min": [-24, -72], "max": [24, -24] }
  ],
  "walls": [
    { "points": [[-24, -72], [24, -72], [24, 24], [-24, 24]], "closed": true, "radius": 0.3 },
    { "points": [[-24, -24], [-6, -24]], "closed": false, "radius": 0.3 },
    { "points": [[6, -24], [24, -24]], "closed": false, "radius": 0.3 }
  ],
  "player_start": { "x": 0, "z": -12, "yaw_deg": 0 },
  "raid": {
    "preset": "test",
    "seams": [
      { "x": 0, "z": -16, "yaw_deg": 0 },
      { "x": 0, "z": 20, "yaw_deg": 0 },
      { "x": 0, "z": -68, "yaw_deg": 180 }
    ],
    "chests": [
      { "x": -14, "z": -14, "yaw_deg": 0, "table": "all_items" }
    ]
  }
})";
}

struct CulledTestClient {
	std::unique_ptr<LoopTransport> wire;
	PeerId peer = kNoPeer;
	uint64_t ticket = 0;
	bool joined = false;
	bool has_snapshot = false;
	combat::State state{};
	combat::RaidState raid{};
	combat::DownState down{};
	combat::DropsState drops{};
	combat::SearchState search{};
	std::vector<TickPacket> ticks;
	uint64_t snapshots = 0;

	void send_join() {
		ByteWriter w;
		encode_join(ticket, w);
		ASSERT_TRUE(wire->send(peer, kChannelReliable, w.data()));
	}

	void send_loaded() {
		ByteWriter w;
		write_id(w, MessageId::kLoaded);
		ASSERT_TRUE(wire->send(peer, kChannelReliable, w.data()));
	}

	void send_input(uint64_t ack, const InputRecord &rec) {
		InputsPacket pkt;
		pkt.ack = ack;
		pkt.records.push_back(rec);
		ByteWriter w;
		ASSERT_TRUE(encode_inputs_packet(pkt, w));
		ASSERT_TRUE(wire->send(peer, kChannelUnreliable, w.data()));
	}

	void pump() {
		std::vector<NetEvent> events;
		wire->poll(events);
		for (const NetEvent &ev : events) {
			if (ev.kind == NetEvent::Kind::kConnected) {
				send_join();
				continue;
			}
			if (ev.kind != NetEvent::Kind::kPacket) {
				continue;
			}
			ByteReader r(ev.bytes);
			MessageId id = MessageId::kHello;
			ASSERT_TRUE(read_id(r, id));
			if (id == MessageId::kJoined) {
				RaidHello h;
				ASSERT_TRUE(decode_raid_hello(r, h));
				joined = true;
			} else if (id == MessageId::kSnapshot) {
				combat::BotsState bots;
				combat::ArcherState archer;
				combat::WanderState wander;
				combat::PassiveState passives;
				combat::StatusState statuses;
				ASSERT_TRUE(decode_snapshot(r, state, raid, down, drops, search, nullptr, nullptr, nullptr, &bots,
						&archer, &wander, &passives, &statuses));
				ASSERT_TRUE(r.done());
				has_snapshot = true;
				++snapshots;
			} else if (id == MessageId::kTick) {
				TickPacket p;
				ASSERT_TRUE(decode_tick(r, p));
				ticks.push_back(std::move(p));
			}
		}
	}
};

constexpr int64_t kFrameUs = 1000000 / combat::kTickRate;

void step_both(VirtualClock &clock, RaidHost &host, CulledTestClient &a, CulledTestClient &b) {
	clock.advance_us(kFrameUs);
	host.tick();
	a.pump();
	b.pump();
}

} // namespace

TEST(LosCulling, TickPacketCulledViewFlagBackwardCompatible) {
	TickPacket legacy;
	legacy.confirmed_through = 12;
	legacy.base = 10;
	legacy.hash = 0x12345678u;
	legacy.culled_view = false;
	ByteWriter wl;
	ASSERT_TRUE(encode_tick(legacy, wl));

	ByteReader rl(wl.data());
	MessageId id = MessageId::kHello;
	TickPacket decoded_legacy;
	ASSERT_TRUE(read_id(rl, id));
	EXPECT_EQ(id, MessageId::kTick);
	ASSERT_TRUE(decode_tick(rl, decoded_legacy));
	EXPECT_FALSE(decoded_legacy.culled_view);
	EXPECT_TRUE(decoded_legacy == legacy);

	TickPacket culled = legacy;
	culled.culled_view = true;
	culled.hash = 0;
	ByteWriter wc;
	ASSERT_TRUE(encode_tick(culled, wc));
	EXPECT_EQ(wc.size(), wl.size() + 1);

	ByteReader rc(wc.data());
	TickPacket decoded_culled;
	ASSERT_TRUE(read_id(rc, id));
	ASSERT_TRUE(decode_tick(rc, decoded_culled));
	EXPECT_TRUE(decoded_culled.culled_view);
	EXPECT_TRUE(decoded_culled == culled);

	// Unknown flag byte or zero flag byte must be rejected.
	std::vector<uint8_t> bad(wc.data().begin(), wc.data().end());
	ASSERT_FALSE(bad.empty());
	bad[bad.size() - 1] = 0x00;
	ByteReader rbad1(bad);
	ASSERT_TRUE(read_id(rbad1, id));
	EXPECT_FALSE(decode_tick(rbad1, decoded_culled));

	bad[bad.size() - 1] = 0x02;
	ByteReader rbad2(bad);
	ASSERT_TRUE(read_id(rbad2, id));
	EXPECT_FALSE(decode_tick(rbad2, decoded_culled));
}

TEST(LosCulling, HidesEnemiesAcrossWallsRevealsOnLosHearingAndFlare) {
	combat::World world;
	std::string err;
	ASSERT_TRUE(load_raid_world(world, pose_texts(), culling_level_json(), 17, err)) << err;

	// Actor 0 (viewer, team 1) south of solid wall segment [-24,-24]..[-6,-24].
	// Actor 1 (teammate, team 1) far north behind wall.
	// Actor 2 (enemy, team 2) north of solid wall at (-15, -42), distance 24m (>14m hearing).
	const int viewer = world.spawn("player", 1, combat::Loadout{}, combat::SpawnSpot{-15, -18, 0});
	const int mate = world.spawn("player", 1, combat::Loadout{}, combat::SpawnSpot{18, -60, 0});
	const int enemy = world.spawn("player", 2, combat::Loadout{}, combat::SpawnSpot{-15, -42, 0});
	ASSERT_EQ(viewer, 0);
	ASSERT_EQ(mate, 1);
	ASSERT_EQ(enemy, 2);

	LosCullingConfig cfg;
	PeerVisibility vis;
	compute_peer_visibility(world, viewer, cfg, vis);
	EXPECT_TRUE(vis.actors.test(viewer));
	EXPECT_TRUE(vis.actors.test(mate)) << "teammate always visible regardless of wall/distance";
	EXPECT_FALSE(vis.actors.test(enemy)) << "enemy behind solid wall beyond hearing radius must be hidden";

	// Redact snapshot: enemy actor coordinates, hp, and player gear must be zeroed.
	combat::State st = world.state();
	combat::RaidState rs = world.raid_state();
	combat::DownState ds = world.down_state();
	combat::DropsState dr = world.drops_state();
	combat::SearchState se = world.search_state();
	st.actors[mate].mark_target = enemy;
	st.actors[mate].innate_window_ticks = 120;
	st.actors[mate].innate_stacks = 2;
	redact_snapshot_for_peer(world, vis, cfg, st, rs, ds, dr, se);
	EXPECT_EQ(st.actors[mate].mark_target, -1);
	EXPECT_EQ(st.actors[mate].innate_window_ticks, 120);
	EXPECT_EQ(st.actors[mate].innate_stacks, 2);
	EXPECT_EQ(st.actors[enemy].active, 0);
	EXPECT_FLOAT_EQ(st.actors[enemy].pos.x, 0.0f);
	EXPECT_FLOAT_EQ(st.actors[enemy].pos.z, 0.0f);
	EXPECT_EQ(st.actors[enemy].hp, 0);
	EXPECT_EQ(st.actors[mate].active, 1);
	EXPECT_FLOAT_EQ(st.actors[mate].pos.x, 18.0f);

	// Moving enemy within 14m across the wall: stationary -> silent/hidden; moving -> heard (VIS_HEARING).
	combat::World near_world;
	ASSERT_TRUE(load_raid_world(near_world, pose_texts(), culling_level_json(), 19, err)) << err;
	ASSERT_EQ(near_world.spawn("player", 1, combat::Loadout{}, combat::SpawnSpot{-15, -19, 0}), 0);
	ASSERT_EQ(near_world.spawn("player", 2, combat::Loadout{}, combat::SpawnSpot{-15, -29, 0}), 1); // 10m across wall
	near_world.step();

	PeerVisibility near_vis;
	compute_peer_visibility(near_world, 0, cfg, near_vis);
	EXPECT_FALSE(near_vis.actors.test(1)) << "stationary enemy behind wall stays hidden even within 14m";

	// Enemy moves on next tick -> audible within 14m.
	ASSERT_TRUE(near_world.set_move_input(1, near_world.tick() + 1, 1, 0, 0));
	near_world.step();
	compute_peer_visibility(near_world, 0, cfg, near_vis);
	EXPECT_TRUE(near_vis.actors.test(1)) << "moving enemy within 14m across wall revealed by hearing";
	EXPECT_NE(near_vis.actor_reason[1] & VIS_HEARING, 0);

	// Vision Flare sphere reveals distant enemy behind wall.
	cfg.flares.push_back(FlareRevealZone{-15.0f, 1.0f, -42.0f, 8.0f, 1});
	PeerVisibility flare_vis;
	compute_peer_visibility(world, viewer, cfg, flare_vis);
	EXPECT_TRUE(flare_vis.actors.test(enemy));
	EXPECT_NE(flare_vis.actor_reason[enemy] & VIS_FLARE, 0);
	st = world.state();
	st.actors[mate].mark_target = enemy;
	redact_snapshot_for_peer(world, flare_vis, cfg, st, rs, ds, dr, se);
	EXPECT_EQ(st.actors[mate].mark_target, enemy);

	// Team-restricted flare for team 2 must NOT reveal enemy to team 1.
	cfg.flares[0].team = 2;
	compute_peer_visibility(world, viewer, cfg, flare_vis);
	EXPECT_FALSE(flare_vis.actors.test(enemy));
}

TEST(LosCulling, SmokeCylinderBlocksOpenLosAndSoloFfaCullsSameTeamBucket) {
	combat::World world;
	std::string err;
	ASSERT_TRUE(load_raid_world(world, pose_texts(), culling_level_json(), 23, err)) << err;

	// Both actors in open start room, 16m apart (>14m hearing radius), clear line of sight.
	const int a = world.spawn("player", 1, combat::Loadout{}, combat::SpawnSpot{-8, 0, 0});
	const int b = world.spawn("player", 2, combat::Loadout{}, combat::SpawnSpot{8, 0, 0});
	const int c = world.spawn("player", 1, combat::Loadout{}, combat::SpawnSpot{10, 0, 0});
	ASSERT_EQ(a, 0);
	ASSERT_EQ(b, 1);
	ASSERT_EQ(c, 2);

	LosCullingConfig cfg;
	PeerVisibility vis;
	compute_peer_visibility(world, a, cfg, vis);
	EXPECT_TRUE(vis.actors.test(b));
	EXPECT_TRUE(vis.actors.test(c));

	// Drop smoke cloud right between a and b at (0, 0) with radius 4m, height 3.5m.
	cfg.smokes.push_back(SmokeCloudZone{0.0f, 0.0f, 0.0f, 4.0f, 3.5f});
	compute_peer_visibility(world, a, cfg, vis);
	EXPECT_FALSE(vis.actors.test(b)) << "smoke cylinder must block visual LOS";
	EXPECT_TRUE(vis.actors.test(c)) << "teammate remains visible through smoke";

	// In Solos FFA mode, same team bucket (team 1) is no longer treated as teammate.
	cfg.solo_ffa = true;
	compute_peer_visibility(world, a, cfg, vis);
	EXPECT_FALSE(vis.actors.test(c)) << "solo_ffa must cull same-team-bucket opponents through smoke";

	// Flare overrides smoke occlusion.
	cfg.flares.push_back(FlareRevealZone{8.0f, 1.0f, 0.0f, 5.0f, 0});
	compute_peer_visibility(world, a, cfg, vis);
	EXPECT_TRUE(vis.actors.test(b));
}

TEST(LosCulling, RaidHostRedactsWallsChestsAndCorpsesUntilOpenedOrRevealed) {
	Roster roster;
	roster.raid_id = 91;
	roster.seed = 41;
	roster.level = culling_level_json();
	roster.texts = pose_texts();
	// Ana stands beside chest 0 at (-14, -14) behind solid wall [-24,-24]..[-6,-24].
	// Bo stands across solid wall at (-15, -42), 26m away (outside LOS and outside 14m hearing).
	roster.players.push_back({"ana", 1, 101, {}, combat::SpawnSpot{-14, -15.5f, 0}});
	roster.players.push_back({"bo", 2, 202, {}, combat::SpawnSpot{-15, -42, 0}});

	VirtualClock clock;
	LoopNetwork net_loop(clock);
	std::unique_ptr<LoopTransport> server_wire = net_loop.endpoint();
	RaidConfig cfg = base_raid_config();
	cfg.los_culling = true;
	RaidHost host(*server_wire, cfg);
	ASSERT_TRUE(server_wire->listen(7420));
	std::string err;
	ASSERT_TRUE(host.start(roster, err)) << err;

	auto ana_ptr = std::make_unique<CulledTestClient>();
	ana_ptr->wire = net_loop.endpoint();
	ana_ptr->ticket = 101;
	auto bo_ptr = std::make_unique<CulledTestClient>();
	bo_ptr->wire = net_loop.endpoint();
	bo_ptr->ticket = 202;
	CulledTestClient &ana = *ana_ptr;
	CulledTestClient &bo = *bo_ptr;
	ana.peer = ana.wire->connect("loop", 7420);
	bo.peer = bo.wire->connect("loop", 7420);
	ASSERT_NE(ana.peer, kNoPeer);
	ASSERT_NE(bo.peer, kNoPeer);

	for (int i = 0; i < 10 && (!ana.has_snapshot || !bo.has_snapshot); ++i) {
		step_both(clock, host, ana, bo);
	}
	ASSERT_TRUE(ana.joined && ana.has_snapshot);
	ASSERT_TRUE(bo.joined && bo.has_snapshot);

	// Initial culled snapshot (tick 0): Ana must NOT see Bo's coordinates or chest 0 items!
	EXPECT_EQ(ana.state.actors[1].active, 0);
	EXPECT_FLOAT_EQ(ana.state.actors[1].pos.x, 0.0f);
	EXPECT_FLOAT_EQ(ana.state.actors[1].pos.z, 0.0f);
	EXPECT_EQ(ana.raid.chests[0].items[0].def, -1) << "unopened chest items must be redacted";

	// Complete loading and step ticks across a full resync window while Bo moves behind the wall.
	ana.send_loaded();
	bo.send_loaded();
	for (uint32_t i = 0; i < cfg.resync_after_ticks + 4; ++i) {
		if (host.stepping()) {
			InputRecord rec;
			rec.tick = host.world().tick() + 2;
			rec.actor = 1;
			quantise(rec, 1.0f, 0.0f, 0.0f, 0.0f);
			bo.send_input(host.world().tick(), rec);
		}
		step_both(clock, host, ana, bo);
	}
	ASSERT_TRUE(host.stepping());
	ASSERT_EQ(host.world().raid_state().chests[0].active, 1);
	ASSERT_GE(host.world().raid_state().chests[0].items[0].def, 0);

	// The periodic resync snapshot sent across the 64-tick window keeps chest active=1 while items stay redacted.
	ASSERT_GE(ana.snapshots, 2u);
	EXPECT_EQ(ana.raid.chests[0].active, 1);
	EXPECT_EQ(ana.raid.chests[0].items[0].def, -1) << "unopened chest items must stay redacted across snapshot";
	EXPECT_EQ(ana.state.actors[1].active, 0);

	ASSERT_FALSE(ana.ticks.empty());
	EXPECT_TRUE(ana.ticks.back().culled_view);
	// None of Ana's TickPackets may contain Bo's InputRecords while occluded.
	for (const TickPacket &tp : ana.ticks) {
		for (const InputRecord &rec : tp.records) {
			EXPECT_NE(rec.actor, 1) << "occluded enemy InputRecord leaked in TickPacket";
		}
		for (const InputRecord &rec : tp.early) {
			EXPECT_NE(rec.actor, 1) << "occluded enemy early InputRecord leaked in TickPacket";
		}
	}
	EXPECT_GT(host.counters().culled_records, 0u);

	// Ana opens chest 0 within loot_reach_m -> chest items immediately reveal via snapshot!
	const uint64_t snaps_before_chest = ana.snapshots;
	{
		InputRecord open_cmd;
		open_cmd.tick = host.world().tick() + 1;
		open_cmd.actor = 0;
		open_cmd.has_raid_action = true;
		open_cmd.raid_action.op = combat::RAID_OPEN;
		open_cmd.raid_action.place = combat::PLACE_CHEST;
		open_cmd.raid_action.index = 0;
		ana.send_input(host.world().tick(), open_cmd);
	}
	for (int i = 0; i < 6 && ana.snapshots == snaps_before_chest; ++i) {
		step_both(clock, host, ana, bo);
	}
	EXPECT_GT(ana.snapshots, snaps_before_chest);
	EXPECT_GE(ana.raid.chests[0].items[0].def, 0) << "opened chest within reach must reveal items immediately";

	// Now trigger a Vision Flare on Bo's room -> Ana receives immediate reveal snapshot & Bo's coordinates.
	const uint64_t snaps_before_flare = ana.snapshots;
	host.set_vision_zones({FlareRevealZone{-15.0f, 1.0f, -42.0f, 8.0f, 1}}, {});
	for (int i = 0; i < 3; ++i) {
		InputRecord rec;
		rec.tick = host.world().tick() + 1;
		rec.actor = 1;
		quantise(rec, -1.0f, 0.0f, 0.0f, 0.0f);
		bo.send_input(host.world().tick(), rec);
		step_both(clock, host, ana, bo);
	}
	EXPECT_GT(ana.snapshots, snaps_before_flare);
	EXPECT_EQ(ana.state.actors[1].active, 1);
	EXPECT_LT(ana.state.actors[1].pos.z, -35.0f);
	bool saw_bo_record = false;
	for (const TickPacket &tp : ana.ticks) {
		for (const InputRecord &rec : tp.records) {
			if (rec.actor == 1) {
				saw_bo_record = true;
			}
		}
	}
	EXPECT_TRUE(saw_bo_record) << "revealed enemy InputRecords must flow to viewer";
}

TEST(LosCulling, RedactsUnsearchedPlayerCorpseHeldUntilOpenedWithinReach) {
	combat::World world;
	std::string err;
	ASSERT_TRUE(load_raid_world(world, pose_texts(), culling_level_json(), 31, err)) << err;
	// Give Bo a starter weapon/chest so Bo's body holds items upon death.
	combat::Loadout bo_kit;
	const int sword_def = world.raid_data().items.find("arming_sword");
	ASSERT_GE(sword_def, 0);
	bo_kit.worn[combat::WORN_WEAPON] = sword_def;

	const int ana = world.spawn("player", 1, combat::Loadout{}, combat::SpawnSpot{-2.0f, -12.0f, 0});
	const int bo = world.spawn("player", 2, bo_kit, combat::SpawnSpot{0.0f, -12.0f, 0});
	ASSERT_EQ(ana, 0);
	ASSERT_EQ(bo, 1);

	// Despawn Bo so Bo becomes a dead player body with held[] inventory at (0, -12).
	ASSERT_TRUE(world.despawn(bo));
	ASSERT_TRUE(world.step());
	ASSERT_EQ(world.state().body_count, 1);
	ASSERT_GE(world.raid_state().players[1].held[combat::WORN_WEAPON].def, 0);

	LosCullingConfig cfg;
	PeerVisibility vis;
	compute_peer_visibility(world, ana, cfg, vis);
	EXPECT_TRUE(vis.body_visible[0]) << "corpse in open room is visible";
	EXPECT_FALSE(vis.body_items_visible[0]) << "unsearched corpse loot must stay hidden";
	EXPECT_FALSE(vis.player_held_visible[1]);

	combat::State st = world.state();
	combat::RaidState rs = world.raid_state();
	combat::DownState ds = world.down_state();
	combat::DropsState dr = world.drops_state();
	combat::SearchState se = world.search_state();
	redact_snapshot_for_peer(world, vis, cfg, st, rs, ds, dr, se);
	EXPECT_EQ(rs.players[1].held[combat::WORN_WEAPON].def, -1) << "corpse held[] must be zeroed before search";

	// Ana opens body:0 within loot_reach_m (2.0m <= 2.5m).
	combat::RaidAction open_body;
	open_body.op = combat::RAID_OPEN;
	open_body.place = combat::PLACE_BODY;
	open_body.index = 0;
	ASSERT_TRUE(world.push_raid_action(world.tick() + 1, ana, open_body));
	ASSERT_TRUE(world.step());

	compute_peer_visibility(world, ana, cfg, vis);
	EXPECT_TRUE(vis.body_items_visible[0]);
	EXPECT_TRUE(vis.player_held_visible[1]);

	st = world.state();
	rs = world.raid_state();
	ds = world.down_state();
	dr = world.drops_state();
	se = world.search_state();
	redact_snapshot_for_peer(world, vis, cfg, st, rs, ds, dr, se);
	EXPECT_EQ(rs.players[1].held[combat::WORN_WEAPON].def, sword_def)
			<< "corpse held[] must reveal once opened within loot_reach_m";
}

TEST(LosCulling, DeadSpectatorInheritsLivingTeammateVisibility) {
	combat::World world;
	std::string err;
	ASSERT_TRUE(load_raid_world(world, pose_texts(), culling_level_json(), 19, err)) << err;

	const int dead_viewer = world.spawn("player", 1, combat::Loadout{}, combat::SpawnSpot{-18.0f, 18.0f, 0});
	const int living_mate = world.spawn("player", 1, combat::Loadout{}, combat::SpawnSpot{-15.0f, -42.0f, 0});
	const int visible_enemy = world.spawn("player", 2, combat::Loadout{}, combat::SpawnSpot{-15.0f, -54.0f, 0});
	const int hidden_enemy = world.spawn("player", 2, combat::Loadout{}, combat::SpawnSpot{18.0f, -20.0f, 0});
	ASSERT_EQ(dead_viewer, 0);
	ASSERT_EQ(living_mate, 1);
	ASSERT_EQ(visible_enemy, 2);
	ASSERT_EQ(hidden_enemy, 3);

	ASSERT_TRUE(world.despawn(dead_viewer));
	ASSERT_TRUE(world.step());

	LosCullingConfig cfg;
	PeerVisibility vis;
	compute_peer_visibility(world, dead_viewer, cfg, vis, 1);

	EXPECT_TRUE(vis.actors.test(living_mate));
	EXPECT_TRUE(vis.actors.test(visible_enemy))
			<< "dead spectator must inherit living squadmate's LOS onto nearby enemy";
	EXPECT_FALSE(vis.actors.test(hidden_enemy))
			<< "enemy hidden from living squadmate must stay culled for dead spectator";

	combat::State st = world.state();
	combat::RaidState rs = world.raid_state();
	combat::DownState ds = world.down_state();
	combat::DropsState dr = world.drops_state();
	combat::SearchState se = world.search_state();
	redact_snapshot_for_peer(world, vis, cfg, st, rs, ds, dr, se);
	EXPECT_EQ(st.actors[visible_enemy].active, 1);
	EXPECT_EQ(st.actors[hidden_enemy].active, 0);
}

TEST(LosCulling, PortalActivationBroadcastsChargingSnapshotAcrossWalls) {
	std::string level = culling_level_json();
	const std::string needle = "\"preset\": \"test\"";
	const size_t pos = level.find(needle);
	ASSERT_NE(pos, std::string::npos);
	level.replace(pos, needle.size(), "\"preset\": \"quick_raid\"");

	Roster roster;
	roster.raid_id = 93;
	roster.seed = 47;
	roster.level = level;
	roster.texts = pose_texts();
	// Ana stands beside seam 1 at (0, 20); Bo stands behind the solid wall at (-18, -42), out of LOS & >14m away.
	roster.players.push_back({"ana", 1, 101, {}, combat::SpawnSpot{0.0f, 18.5f, 0}});
	roster.players.push_back({"bo", 2, 202, {}, combat::SpawnSpot{-18.0f, -42.0f, 0}});

	VirtualClock clock;
	LoopNetwork net_loop(clock);
	std::unique_ptr<LoopTransport> server_wire = net_loop.endpoint();
	RaidConfig cfg = base_raid_config();
	cfg.los_culling = true;
	RaidHost host(*server_wire, cfg);
	ASSERT_TRUE(server_wire->listen(7422));
	std::string err;
	ASSERT_TRUE(host.start(roster, err)) << err;

	auto ana_ptr = std::make_unique<CulledTestClient>();
	ana_ptr->wire = net_loop.endpoint();
	ana_ptr->ticket = 101;
	auto bo_ptr = std::make_unique<CulledTestClient>();
	bo_ptr->wire = net_loop.endpoint();
	bo_ptr->ticket = 202;
	CulledTestClient &ana = *ana_ptr;
	CulledTestClient &bo = *bo_ptr;
	ana.peer = ana.wire->connect("loop", 7422);
	bo.peer = bo.wire->connect("loop", 7422);
	ASSERT_NE(ana.peer, kNoPeer);
	ASSERT_NE(bo.peer, kNoPeer);

	for (int i = 0; i < 10 && (!ana.has_snapshot || !bo.has_snapshot); ++i) {
		step_both(clock, host, ana, bo);
	}
	ASSERT_TRUE(ana.joined && ana.has_snapshot);
	ASSERT_TRUE(bo.joined && bo.has_snapshot);

	ana.send_loaded();
	bo.send_loaded();
	for (int i = 0; i < 10 && !host.stepping(); ++i) {
		step_both(clock, host, ana, bo);
	}
	ASSERT_TRUE(host.stepping());
	EXPECT_EQ(bo.raid.seams[1].phase, combat::SEAM_DORMANT);
	EXPECT_EQ(bo.state.actors[0].active, 0) << "Ana must start occluded from Bo behind the wall";

	const uint64_t bo_snaps_before = bo.snapshots;
	InputRecord tear_cmd;
	tear_cmd.tick = host.world().tick() + 1;
	tear_cmd.actor = 0;
	tear_cmd.has_raid_action = true;
	tear_cmd.raid_action.op = combat::RAID_TEAR;
	tear_cmd.raid_action.place = combat::PLACE_NONE;
	tear_cmd.raid_action.seam = 1;
	ana.send_input(host.world().tick(), tear_cmd);

	for (int i = 0; i < 10 && bo.snapshots == bo_snaps_before; ++i) {
		step_both(clock, host, ana, bo);
	}
	EXPECT_GT(bo.snapshots, bo_snaps_before) << "Bo must receive urgent snapshot when portal begins charging";
	EXPECT_EQ(bo.raid.seams[1].phase, combat::SEAM_CHARGING);
	EXPECT_EQ(bo.state.actors[0].active, 0) << "Ana must remain occluded even as seam 1 phase broadcasts";
}

// Desync review C4/C3: in culled mode the hash is off, so a client's drift (a ghost left running on latched
// inputs, a refused teammate take, a spawn in another slot) only ends when a snapshot lands. Peers that ack every
// tick never fall resync_after_ticks behind, so the host must still send each one a redacted snapshot at a steady
// cadence (about once a second).
TEST(LosCulling, AnAckingCulledPeerStillGetsAResyncSnapshotEverySecond) {
	Roster roster;
	roster.raid_id = 94;
	roster.seed = 53;
	roster.level = culling_level_json();
	roster.texts = pose_texts();
	roster.players.push_back({"ana", 1, 101, {}, combat::SpawnSpot{-14, -15.5f, 0}});
	roster.players.push_back({"bo", 2, 202, {}, combat::SpawnSpot{-15, -42, 0}});

	VirtualClock clock;
	LoopNetwork net_loop(clock);
	std::unique_ptr<LoopTransport> server_wire = net_loop.endpoint();
	RaidConfig cfg = base_raid_config();
	cfg.los_culling = true;
	RaidHost host(*server_wire, cfg);
	ASSERT_TRUE(server_wire->listen(7423));
	std::string err;
	ASSERT_TRUE(host.start(roster, err)) << err;

	auto ana_ptr = std::make_unique<CulledTestClient>();
	ana_ptr->wire = net_loop.endpoint();
	ana_ptr->ticket = 101;
	auto bo_ptr = std::make_unique<CulledTestClient>();
	bo_ptr->wire = net_loop.endpoint();
	bo_ptr->ticket = 202;
	CulledTestClient &ana = *ana_ptr;
	CulledTestClient &bo = *bo_ptr;
	ana.peer = ana.wire->connect("loop", 7423);
	bo.peer = bo.wire->connect("loop", 7423);
	for (int i = 0; i < 10 && (!ana.has_snapshot || !bo.has_snapshot); ++i) {
		step_both(clock, host, ana, bo);
	}
	ASSERT_TRUE(ana.has_snapshot && bo.has_snapshot);
	ana.send_loaded();
	bo.send_loaded();
	for (int i = 0; i < 10 && !host.stepping(); ++i) {
		step_both(clock, host, ana, bo);
	}
	ASSERT_TRUE(host.stepping());

	const uint64_t before = ana.snapshots;
	for (int i = 0; i < 150; ++i) {
		InputRecord idle_a;
		idle_a.tick = host.world().tick() + 2;
		idle_a.actor = 0;
		ana.send_input(host.world().tick(), idle_a);
		InputRecord idle_b;
		idle_b.tick = host.world().tick() + 2;
		idle_b.actor = 1;
		bo.send_input(host.world().tick(), idle_b);
		step_both(clock, host, ana, bo);
	}
	// 150 ticks = 2.5 s: at least two cadence snapshots, and not one per tick.
	EXPECT_GE(ana.snapshots - before, 2u);
	EXPECT_LE(ana.snapshots - before, 4u);
	EXPECT_EQ(ana.state.actors[1].active, 0) << "the cadence snapshot is still redacted";
}

// Desync review C2, closed by the culling hardening: in a culled raid the host runs every bot's brain and streams its
// inputs as records, so no snapshot needs to carry a brain. A visible bot keeps who it is; a hidden one, nothing.
TEST(LosCulling, AVisibleBotKeepsOnlyWhoItIsAndAHiddenOneNothing) {
	combat::World world;
	std::string err;
	ASSERT_TRUE(load_raid_world(world, pose_texts(), culling_level_json(), 19, err)) << err;
	const int ana = world.spawn("player", 1, combat::Loadout{}, combat::SpawnSpot{-15.0f, -42.0f, 0});
	const int seen_bot = world.spawn("player", 2, combat::Loadout{}, combat::SpawnSpot{-15.0f, -54.0f, 0});
	const int hidden_bot = world.spawn("player", 3, combat::Loadout{}, combat::SpawnSpot{18.0f, -20.0f, 0});
	ASSERT_TRUE(world.set_bot(seen_bot, 1));
	ASSERT_TRUE(world.set_bot(hidden_bot, 1));
	ASSERT_TRUE(world.step());
	const int seen_slot = world.state().actors[seen_bot].player_slot;
	const int hidden_slot = world.state().actors[hidden_bot].player_slot;
	ASSERT_NE(world.bots_state().players[seen_slot].bot, 0);
	ASSERT_NE(world.bots_state().players[hidden_slot].bot, 0);

	LosCullingConfig cfg;
	PeerVisibility vis;
	compute_peer_visibility(world, ana, cfg, vis, 1);
	ASSERT_TRUE(vis.actors.test(seen_bot));
	ASSERT_FALSE(vis.actors.test(hidden_bot));

	combat::State st = world.state();
	combat::RaidState rs = world.raid_state();
	combat::DownState ds = world.down_state();
	combat::DropsState dr = world.drops_state();
	combat::SearchState se = world.search_state();
	combat::BotsState bots = world.bots_state();
	redact_snapshot_for_peer(world, vis, cfg, st, rs, ds, dr, se, nullptr, &bots);
	// The host drives every bot in a culled raid: a peer gets who a visible bot is, never what its brain knows.
	EXPECT_NE(bots.players[seen_slot].bot, 0) << "the roster still tells a visible bot";
	EXPECT_EQ(bots.players[seen_slot].actor, seen_bot);
	EXPECT_EQ(bots.players[seen_slot].rng, 0u) << "a visible bot's brain is not the peer's";
	EXPECT_EQ(bots.players[seen_slot].target, -1);
	EXPECT_EQ(bots.raid[seen_slot].goal, combat::BOT_GOAL_NONE);
	EXPECT_EQ(bots.players[hidden_slot].bot, 0) << "a hidden bot is not even named";
}

// Desync review C4: a visible rival keeps its bag (its carry weight and potions are re-simulated), a hidden one does
// not; a teammate keeps its searches (its takes are re-simulated), a rival does not.
TEST(LosCulling, VisibleRivalsKeepTheirBagsAndTeammatesTheirSearches) {
	combat::World world;
	std::string err;
	ASSERT_TRUE(load_raid_world(world, pose_texts(), culling_level_json(), 19, err)) << err;
	const int ana = world.spawn("player", 1, combat::Loadout{}, combat::SpawnSpot{-15.0f, -42.0f, 0});
	const int cy = world.spawn("player", 1, combat::Loadout{}, combat::SpawnSpot{-14.0f, -43.0f, 0});
	const int seen = world.spawn("player", 2, combat::Loadout{}, combat::SpawnSpot{-15.0f, -54.0f, 0});
	const int hidden = world.spawn("player", 3, combat::Loadout{}, combat::SpawnSpot{18.0f, -20.0f, 0});
	ASSERT_TRUE(world.step());
	const auto slot = [&](int a) { return world.state().actors[a].player_slot; };

	LosCullingConfig cfg;
	PeerVisibility vis;
	compute_peer_visibility(world, ana, cfg, vis, 1);
	ASSERT_TRUE(vis.actors.test(seen));
	ASSERT_FALSE(vis.actors.test(hidden));

	combat::State st = world.state();
	combat::RaidState rs = world.raid_state();
	combat::DownState ds = world.down_state();
	combat::DropsState dr = world.drops_state();
	combat::SearchState se = world.search_state();
	for (int a : {cy, seen, hidden}) {
		rs.players[slot(a)].bag[0].def = 0;
		se.open[slot(a)] = combat::SearchOpen{combat::PLACE_CHEST, 0, -1, 0};
		se.chest[slot(a)][0] = 1;
	}
	redact_snapshot_for_peer(world, vis, cfg, st, rs, ds, dr, se);
	EXPECT_EQ(rs.players[slot(seen)].bag[0].def, 0) << "a visible rival's bag stays";
	EXPECT_EQ(rs.players[slot(hidden)].bag[0].def, -1) << "a hidden rival's bag is redacted";
	EXPECT_EQ(se.open[slot(cy)].place, combat::PLACE_CHEST) << "a teammate's open chest stays";
	EXPECT_EQ(se.chest[slot(cy)][0], 1);
	EXPECT_EQ(se.open[slot(seen)].place, combat::PLACE_NONE) << "a rival's searches are redacted";
	EXPECT_EQ(se.chest[slot(seen)][0], 0);
}

// Desync review M3: a projectile or hazard of a hidden owner coming into sight is a reveal (its own snapshot).
TEST(LosCulling, AProjectileOrHazardComingIntoSightIsAReveal) {
	PeerVisibility prev;
	PeerVisibility curr;
	EXPECT_FALSE(visibility_has_new_reveals(prev, curr));
	curr.projectile_visible[3] = true;
	EXPECT_TRUE(visibility_has_new_reveals(prev, curr));
	prev.projectile_visible[3] = true;
	EXPECT_FALSE(visibility_has_new_reveals(prev, curr)) << "still in sight: nothing new";
	curr.hazard_visible[1] = true;
	EXPECT_TRUE(visibility_has_new_reveals(prev, curr));
	EXPECT_FALSE(visibility_has_actor_losses(prev, curr)) << "a projectile leaving sight is no actor loss";
}

} // namespace net
