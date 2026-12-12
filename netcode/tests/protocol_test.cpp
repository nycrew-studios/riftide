// The protocol's codecs (#676): every message round-trips, a cut packet is refused, the snapshot's and the hash's
// numbers are printed (run combat_net_tests --gtest_filter='Protocol*' to see them).
#include "net/protocol.h"

#include "net/messages.h"

#include "combat/command.h"
#include "combat/defs.h"

#include "bench_level.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <cstring>
#include <limits>
#include <memory>
#include <random>

namespace net {
namespace {

using combat::Real;

std::unique_ptr<combat::World> pose_world() {
	auto w = std::make_unique<combat::World>();
	std::string err;
	EXPECT_TRUE(combat::load_pose_dir(*w, repo_dir::poses(), err)) << err;
	return w;
}

int random_int(std::mt19937 &rng, int lo, int hi) { return std::uniform_int_distribution<int>(lo, hi)(rng); }

// A record whose fields each change with probability 1/3 from `prev`, as a player's input does.
InputRecord random_record(std::mt19937 &rng, const InputRecord &prev) {
	InputRecord r = prev;
	const auto changes = [&rng] { return random_int(rng, 0, 2) == 0; };
	r.tick = prev.tick + (changes() ? static_cast<uint64_t>(random_int(rng, 0, 40)) : 1);
	r.move_x = changes() ? static_cast<int8_t>(random_int(rng, -kMoveSteps, kMoveSteps)) : r.move_x;
	r.move_z = changes() ? static_cast<int8_t>(random_int(rng, -kMoveSteps, kMoveSteps)) : r.move_z;
	r.yaw = changes() ? static_cast<uint16_t>(random_int(rng, 0, 65535)) : r.yaw;
	r.pitch = changes() ? static_cast<int16_t>(random_int(rng, -kPitchSteps, kPitchSteps)) : r.pitch;
	r.has_aim_yaw = changes(); // #1067: an aim yaw apart from the yaw, as quantise() gives it
	r.aim_yaw = r.has_aim_yaw ? static_cast<uint16_t>(r.yaw + random_int(rng, 1, 65535)) : 0;
	const uint32_t all_commands = combat::CMD_COUNT == 32 ? 0xFFFFFFFFu : (1u << combat::CMD_COUNT) - 1u;
	r.commands = changes() ? std::uniform_int_distribution<uint32_t>(0, all_commands)(rng) : 0;
	r.has_raid_action = random_int(rng, 0, 9) == 0;
	r.raid_action = combat::RaidAction{};
	if (r.has_raid_action) {
		r.raid_action.op = random_int(rng, 0, combat::RAID_OP_COUNT - 1);
		r.raid_action.place = random_int(rng, combat::PLACE_NONE, combat::PLACE_COUNT - 1);
		r.raid_action.index = random_int(rng, 0, 95);
		r.raid_action.slot = random_int(rng, -1, 9);
		r.raid_action.seam = random_int(rng, -1, combat::kSeams - 1);
	}
	return r;
}

// The benchmark's world (combat_bench, #583): 16 players and 112 grunts on a 15-room generated floor, every grunt
// awake on its nearest player, then `ticks` ticks with the players walking.
std::unique_ptr<combat::World> bench_world(int ticks) {
	using namespace bench_level;
	constexpr int kActors = combat::kMaxActors;
	constexpr int kRooms = 15;
	constexpr int kPlayers = kActors / 8;
	constexpr int kGrunts = kActors - kPlayers;
	auto w = pose_world();
	const Level lv = make_level(kRooms, kPlayers, kGrunts, 1);
	std::string err;
	EXPECT_TRUE(w->load_arena(level_json(lv, kRooms, w->data().arena.gravity), err)) << err;
	for (int p = 0; p < kPlayers; ++p) {
		EXPECT_GE(w->spawn("player"), 0);
	}
	EXPECT_GE(w->spawn_level(), 0);
	auto start = std::make_unique<combat::State>(w->snapshot());
	for (int p = 0; p < kPlayers; ++p) {
		start->actors[p].pos.x = static_cast<Real>(lv.players[p].x);
		start->actors[p].pos.z = static_cast<Real>(lv.players[p].z);
	}
	for (int g = 0; g < kGrunts; ++g) {
		start->actors[kPlayers + g].wake = combat::WAKE_AWAKE;
		start->actors[kPlayers + g].leash_target = g % kPlayers;
	}
	w->restore(*start);
	for (int t = 1; t <= ticks; ++t) {
		for (int p = 0; p < kPlayers; ++p) {
			InputRecord r;
			r.tick = w->tick() + 1;
			r.actor = p;
			quantise(r, 0, -1, Real(p) * Real(0.4), 0);
			EXPECT_TRUE(apply(*w, r));
		}
		EXPECT_TRUE(w->step()) << w->last_error();
		w->drain_events();
	}
	return w;
}

int live_actors(const combat::State &s) {
	int n = 0;
	for (int i = 0; i < s.actor_count; ++i) {
		n += s.actors[i].active != 0 ? 1 : 0;
	}
	return n;
}

std::string with_crlf(const std::string &text) {
	std::string out;
	for (const char c : text) {
		out += c == '\n' ? "\r\n" : std::string(1, c);
	}
	return out;
}

} // namespace

// Every id round-trips, no other byte is one (the ids: net/messages.h's rows, #2084).
TEST(Protocol, EveryMessageIdRoundTrips) {
	std::vector<MessageId> ids;
	for (const MessageInfo &m : kMessages) {
		ids.push_back(m.id);
	}
	int known = 0;
	for (int byte = 0; byte < 256; ++byte) {
		ByteWriter w;
		w.write_u8(static_cast<uint8_t>(byte));
		ByteReader r(w.data());
		MessageId id{};
		known += read_id(r, id) ? 1 : 0;
	}
	EXPECT_EQ(known, static_cast<int>(ids.size()));
	for (const MessageId id : ids) {
		ByteWriter w;
		write_id(w, id);
		ByteReader r(w.data());
		MessageId out{};
		EXPECT_TRUE(read_id(r, out));
		EXPECT_EQ(out, id);
	}
}

// Done when: 10,000 random input records round-trip exactly.
TEST(Protocol, TenThousandRandomInputRecordsRoundTrip) {
	std::mt19937 rng(676);
	std::vector<InputRecord> last(combat::kMaxActors);
	size_t total = 0;
	while (total < 10000) {
		const uint64_t base = static_cast<uint64_t>(random_int(rng, 0, 1000000));
		std::vector<InputRecord> list(static_cast<size_t>(random_int(rng, 1, 64)));
		for (InputRecord &r : list) {
			const int actor = random_int(rng, 0, 20) == 0 ? random_int(rng, 0, combat::kMaxActors - 1) : random_int(rng, 0, 3);
			InputRecord prev = last[static_cast<size_t>(actor)];
			prev.tick = std::max(prev.tick, base);
			r = random_record(rng, prev);
			r.actor = actor;
			if (r.tick <= base || r.tick - base > kMaxRecordTicks) {
				r.tick = base + static_cast<uint64_t>(random_int(rng, 1, static_cast<int>(kMaxRecordTicks)));
			}
			last[static_cast<size_t>(actor)] = r;
		}
		ByteWriter w;
		ASSERT_TRUE(encode_inputs(list, base, w));
		ByteReader rd(w.data());
		std::vector<InputRecord> back;
		ASSERT_TRUE(decode_inputs(rd, base, back));
		EXPECT_TRUE(rd.done());
		ASSERT_EQ(back.size(), list.size());
		for (size_t i = 0; i < list.size(); ++i) {
			EXPECT_TRUE(back[i] == list[i]) << "record " << total + i;
			InputRecord again = list[i];
			const InputValues v = dequantise(list[i]);
			quantise(again, v.move_x, v.move_z, v.yaw, v.pitch, v.aim_yaw, v.has_aim_yaw);
			EXPECT_TRUE(again == list[i]) << "requantised record " << total + i;
		}
		total += list.size();
	}
}

TEST(Protocol, InputListsRefuseCutAndBadPackets) {
	std::mt19937 rng(1);
	std::vector<InputRecord> list;
	InputRecord prev;
	for (int i = 0; i < 8; ++i) {
		prev = random_record(rng, prev);
		prev.tick = static_cast<uint64_t>(i + 1);
		prev.has_raid_action = i == 3;
		list.push_back(prev);
	}
	ByteWriter w;
	ASSERT_TRUE(encode_inputs(list, 0, w));
	for (size_t keep = 0; keep < w.size(); ++keep) {
		ByteReader r(std::span<const uint8_t>(w.data().data(), keep));
		std::vector<InputRecord> out;
		EXPECT_FALSE(decode_inputs(r, 0, out)) << "kept " << keep;
	}
	// The first record cannot be "the previous record's actor"; an actor past kMaxActors is refused.
	const uint8_t same_actor_first[] = {1, 0x01};
	ByteReader a(same_actor_first);
	std::vector<InputRecord> out;
	EXPECT_FALSE(decode_inputs(a, 0, out));
	const uint8_t actor_too_big[] = {1, 0x02, 0x80, 0x01}; // actor 128, a varint
	ByteReader b(actor_too_big);
	EXPECT_FALSE(decode_inputs(b, 0, out));
	// The encoder refuses, writing nothing, every record the decoder would refuse.
	InputRecord good;
	good.tick = 1;
	std::vector<InputRecord> bad(8, good);
	bad[0].actor = combat::kMaxActors;
	bad[1].tick = 0;                   // not after the base
	bad[2].tick = kMaxRecordTicks + 1; // past the window
	bad[3].move_x = -128;              // a value quantise() never gives
	bad[4].commands = 1u << 31;        // past CMD_COUNT
	bad[5].has_raid_action = true;
	bad[5].raid_action.op = combat::RAID_OP_COUNT;
	bad[6].has_aim_yaw = true; // #1067: an aim yaw along the yaw, which quantise() never keeps
	bad[7].aim_yaw = 5;        // an aim yaw's steps without one
	for (const InputRecord &b : bad) {
		ByteWriter none;
		EXPECT_FALSE(encode_inputs(std::span<const InputRecord>(&b, 1), 0, none));
		EXPECT_EQ(none.size(), 0u);
	}
	ByteWriter one;
	EXPECT_TRUE(encode_inputs(std::span<const InputRecord>(&good, 1), 0, one));
}

// Done when: a list of 16 records where only yaw changes costs at most 3 bytes a record.
TEST(Protocol, AYawOnlyRecordCostsThreeBytes) {
	std::vector<InputRecord> list;
	InputRecord r;
	r.actor = 5;
	r.tick = 1001;
	quantise(r, Real(0.5), -1, Real(1.0), Real(0.2));
	size_t before = 0;
	for (int i = 0; i < 16; ++i) {
		list.push_back(r);
		ByteWriter w;
		ASSERT_TRUE(encode_inputs(list, 1000, w));
		if (i > 0) {
			EXPECT_LE(w.size() - before, 3u) << "record " << i;
		}
		before = w.size();
		r.tick += 1;
		r.yaw = static_cast<uint16_t>(r.yaw + 37);
	}
}

// Done when: a record applied to two worlds gives identical state bytes.
TEST(Protocol, ARecordAppliedToTwoWorldsGivesIdenticalState) {
	auto a = pose_world();
	auto b = pose_world();
	for (combat::World *w : {a.get(), b.get()}) {
		ASSERT_EQ(w->spawn("player"), 0);
		ASSERT_EQ(w->spawn("grunt"), 1);
	}
	std::mt19937 rng(2);
	InputRecord prev;
	for (int t = 1; t <= 240; ++t) {
		InputRecord r = random_record(rng, prev);
		r.tick = a->tick() + 1;
		r.actor = 0;
		r.has_raid_action = false;
		r.raid_action = combat::RaidAction{};
		r.commands &= random_int(rng, 0, 7) == 0 ? 0xFFFFFFFFu : 0u;
		ByteWriter w;
		ASSERT_TRUE(encode_inputs(std::span<const InputRecord>(&r, 1), prev.tick, w));
		ByteReader rd(w.data());
		std::vector<InputRecord> back;
		ASSERT_TRUE(decode_inputs(rd, prev.tick, back));
		EXPECT_TRUE(apply(*a, r));
		EXPECT_TRUE(apply(*b, back.at(0)));
		ASSERT_TRUE(a->step());
		ASSERT_TRUE(b->step());
		prev = r;
	}
	EXPECT_EQ(std::memcmp(&a->state(), &b->state(), sizeof(combat::State)), 0);
	EXPECT_EQ(std::memcmp(&a->raid_state(), &b->raid_state(), sizeof(combat::RaidState)), 0);
	EXPECT_EQ(a->checksum(), b->checksum());
}

// #1067: the aim yaw survives the wire: quantised, encoded, decoded and applied, the world aims along it and moves
// along the camera yaw; one along the camera yaw costs nothing (no second flag byte) and applies as none.
TEST(Protocol, TheAimYawSurvivesTheWire) {
	auto world = pose_world();
	ASSERT_EQ(world->spawn("player"), 0);
	InputRecord r;
	r.tick = 1;
	quantise(r, 0, -1, Real(0.0), Real(-0.1), Real(0.35), true);
	ASSERT_TRUE(r.has_aim_yaw);
	ByteWriter w;
	ASSERT_TRUE(encode_inputs(std::span<const InputRecord>(&r, 1), 0, w));
	ByteReader rd(w.data());
	std::vector<InputRecord> back;
	ASSERT_TRUE(decode_inputs(rd, 0, back));
	ASSERT_TRUE(back.at(0) == r);
	EXPECT_TRUE(apply(*world, back.at(0)));
	ASSERT_TRUE(world->step());
	const combat::ActorState &s = world->state().actors[0];
	EXPECT_NEAR(s.in_aim_yaw, 0.35f, 1e-4f) << "within a yaw step (2 pi / 65,536)";
	EXPECT_EQ(s.in_yaw, 0.0f);
	InputRecord along = r;
	quantise(along, 0, -1, Real(0.35), Real(-0.1), Real(0.35), true);
	EXPECT_FALSE(along.has_aim_yaw) << "an aim along the yaw is the same input as none";
	InputRecord none = r;
	none.has_aim_yaw = false;
	none.aim_yaw = 0;
	ByteWriter plain;
	ASSERT_TRUE(encode_inputs(std::span<const InputRecord>(&none, 1), 0, plain));
	EXPECT_EQ(plain.size() + 3, w.size()) << "the aim yaw costs its flag byte and its two steps, only when given";
}

TEST(Protocol, WorldRecordsRoundTripAndApply) {
	auto w = pose_world();
	auto direct = pose_world();
	for (combat::World *x : {w.get(), direct.get()}) {
		ASSERT_EQ(x->spawn("player"), 0);
		ASSERT_EQ(x->spawn("grunt"), 1);
	}
	combat::WorldCommand spawn;
	spawn.spawn.kind = "grunt";
	spawn.spawn.x = Real(3.25);
	spawn.spawn.z = Real(-4.5);
	spawn.spawn.yaw_deg = 90;
	spawn.spawn.hp_mult = Real(1.5);
	spawn.spawn.group = 2;
	combat::WorldCommand despawn;
	despawn.type = combat::WCMD_DESPAWN;
	despawn.actor = 1;
	std::vector<WorldRecord> list(2);
	ASSERT_TRUE(make_world_record(*w, 3, spawn, list[0]));
	ASSERT_TRUE(make_world_record(*w, 5, despawn, list[1]));
	combat::WorldCommand unknown = spawn;
	unknown.spawn.kind = "no_such_kind";
	WorldRecord ignored;
	EXPECT_FALSE(make_world_record(*w, 3, unknown, ignored));
	WorldRecord not_finite = list[0];
	not_finite.spawn.x = std::numeric_limits<Real>::quiet_NaN();
	WorldRecord no_actor = list[1];
	no_actor.actor = -1;
	for (const WorldRecord &bad : {not_finite, no_actor}) {
		ByteWriter none;
		EXPECT_FALSE(encode_world_records(std::span<const WorldRecord>(&bad, 1), none));
		EXPECT_EQ(none.size(), 0u);
	}

	ByteWriter bytes;
	ASSERT_TRUE(encode_world_records(list, bytes));
	ByteReader rd(bytes.data());
	std::vector<WorldRecord> back;
	ASSERT_TRUE(decode_world_records(rd, back));
	EXPECT_TRUE(rd.done());
	ASSERT_EQ(back.size(), 2u);
	EXPECT_TRUE(back[0] == list[0]);
	EXPECT_TRUE(back[1] == list[1]);
	for (size_t keep = 0; keep < bytes.size(); ++keep) {
		ByteReader cut(std::span<const uint8_t>(bytes.data().data(), keep));
		EXPECT_FALSE(decode_world_records(cut, back)) << "kept " << keep;
	}

	ByteReader again(bytes.data());
	ASSERT_TRUE(decode_world_records(again, back));
	for (const WorldRecord &r : back) {
		EXPECT_TRUE(apply(*w, r));
	}
	EXPECT_TRUE(direct->push_world_command(3, spawn));
	EXPECT_TRUE(direct->push_world_command(5, despawn));
	for (int t = 0; t < 10; ++t) {
		ASSERT_TRUE(w->step());
		ASSERT_TRUE(direct->step());
	}
	EXPECT_EQ(w->state().actor_count, 3);
	EXPECT_EQ(std::memcmp(&w->state(), &direct->state(), sizeof(combat::State)), 0);
}

// Done when: the snapshot of score_fight.json at tick 600 decodes to identical bytes.
TEST(Protocol, ScoreFightSnapshotAtTick600RoundTrips) {
	std::string text;
	std::string err;
	ASSERT_TRUE(combat::read_text_file(repo_dir::repo() + "/netcode/tests/fixtures/scripts/score_fight.json", text, err)) << err;
	combat::Script script;
	ASSERT_TRUE(combat::parse_script(text, script, err)) << err;
	auto w = pose_world();
	ASSERT_TRUE(combat::load_script_level(*w, script, repo_dir::repo(), err)) << err;
	ASSERT_TRUE(combat::spawn_script(*w, script, err)) << err;
	while (w->tick() < 600) {
		combat::apply_script_tick(*w, script, w->tick() + 1);
		ASSERT_TRUE(w->step()) << w->last_error();
	}
	// A looted monster body's drops (#951): a rolled body with one slot left.
	auto looted = std::make_unique<combat::DropsState>(w->drops_state());
	looted->ever = 1;
	looted->bodies[3].tick = 77;
	looted->bodies[3].items[1] = combat::ItemRef{5, 1, -1, 0};
	// A search under way (#1011): player 1 has chest 2 open, its slot 3 two ticks in, slots 0-2 revealed.
	auto searching = std::make_unique<combat::SearchState>(w->search_state());
	searching->ever = 1;
	searching->open[1] = combat::SearchOpen{combat::PLACE_CHEST, 2, 3, 2};
	searching->chest[1][2] = 3;
	combat::ObjectivesState objectives;
	objectives.on = 1;
	objectives.hold.rung = 1;
	objectives.ward.dead = 1;
	objectives.places[0].progress_ticks = 720;
	objectives.sigils[1].holder_slot = 1;
	objectives.sigils[1].where = combat::SIGIL_CARRIED;
	// SPEC-0003: a reconnect must retain the chosen channel duration, even for a stranger's full-length revive.
	auto rescue = w->down_snapshot();
	rescue.ever = 1;
	rescue.players[0].down = 1;
	rescue.players[0].reviver = 1;
	rescue.players[1].reviving = 0;
	rescue.players[1].channel_ticks = 83;
	rescue.stone_ticks[1] = 300;
	ByteWriter bytes;
	encode_snapshot(w->state(), w->raid_state(), rescue, *looted, *searching, bytes, nullptr, &objectives);
	auto state = std::make_unique<combat::State>();
	auto raid = std::make_unique<combat::RaidState>();
	combat::DownState down;
	auto drops = std::make_unique<combat::DropsState>();
	auto search = std::make_unique<combat::SearchState>();
	ByteReader rd(bytes.data());
	combat::ObjectivesState recovered;
	auto passives = std::make_unique<combat::PassiveState>(); // skills_v2 step 7: its presence word ends the bytes
	ASSERT_TRUE(decode_snapshot(rd, *state, *raid, down, *drops, *search, nullptr, &recovered, nullptr, nullptr, nullptr,
			nullptr, passives.get()));
	EXPECT_EQ(std::memcmp(&recovered, &objectives, sizeof(objectives)), 0);
	const auto before = state_hash(*state, *raid, down, *drops, *search, nullptr, &recovered);
	++recovered.places[0].progress_ticks;
	EXPECT_NE(before, state_hash(*state, *raid, down, *drops, *search, nullptr, &recovered));
	EXPECT_TRUE(rd.done());
	EXPECT_EQ(std::memcmp(state.get(), &w->state(), sizeof(combat::State)), 0);
	EXPECT_EQ(std::memcmp(raid.get(), &w->raid_state(), sizeof(combat::RaidState)), 0);
	EXPECT_EQ(std::memcmp(&down, &rescue, sizeof(combat::DownState)), 0);
	EXPECT_EQ(std::memcmp(drops.get(), looted.get(), sizeof(combat::DropsState)), 0);
	EXPECT_EQ(std::memcmp(search.get(), searching.get(), sizeof(combat::SearchState)), 0);

	// A cut snapshot is refused and leaves the target as it was.
	for (const size_t keep : {size_t(0), size_t(1), bytes.size() / 2, bytes.size() - 1}) {
		auto untouched = std::make_unique<combat::State>();
		combat::RaidState untouched_raid;
		combat::DownState untouched_down;
		auto untouched_drops = std::make_unique<combat::DropsState>();
		auto untouched_search = std::make_unique<combat::SearchState>();
		ByteReader cut(std::span<const uint8_t>(bytes.data().data(), keep));
		EXPECT_FALSE(decode_snapshot(cut, *untouched, untouched_raid, untouched_down, *untouched_drops,
				*untouched_search, nullptr, &recovered, nullptr, nullptr, nullptr, nullptr, passives.get()))
				<< "kept " << keep;
		EXPECT_EQ(untouched->tick, 0u);
		EXPECT_EQ(untouched_drops->ever, 0);
		EXPECT_EQ(untouched_search->ever, 0);
	}
}

// Done when: a 128-actor world built as combat_bench does encodes under 60 KB; the size and bytes per live actor.
TEST(Protocol, BenchWorldSnapshotIsUnder60KB) {
	auto w = bench_world(300);
	ByteWriter bytes;
	encode_snapshot(w->state(), w->raid_state(), w->down_state(), w->drops_state(), w->search_state(), bytes);
	const int live = live_actors(w->state());
	EXPECT_EQ(live, combat::kMaxActors);
	EXPECT_LT(bytes.size(), 60u * 1024u);
	auto state = std::make_unique<combat::State>();
	combat::RaidState raid;
	combat::DownState down;
	auto drops = std::make_unique<combat::DropsState>();
	auto search = std::make_unique<combat::SearchState>();
	ByteReader rd(bytes.data());
	ASSERT_TRUE(decode_snapshot(rd, *state, raid, down, *drops, *search));
	EXPECT_EQ(std::memcmp(state.get(), &w->state(), sizeof(combat::State)), 0);
}

// Done when: state_hash differs for a one-bit change anywhere before last_combat_tick, in RaidState or in DownState
// (#860), in DropsState once a drop has landed (#951) and in SearchState once a place has been opened (#1011), is
// unchanged by a change after last_combat_tick or in DropsState before a drop or SearchState before an open.
TEST(Protocol, StateHashSeesEveryWordBeforeThePresentationTail) {
	auto w = bench_world(60);
	auto state = std::make_unique<combat::State>(w->state());
	auto raid = std::make_unique<combat::RaidState>(w->raid_state());
	auto down = std::make_unique<combat::DownState>(w->down_state());
	auto drops = std::make_unique<combat::DropsState>(w->drops_state());
	auto search = std::make_unique<combat::SearchState>(w->search_state());
	ASSERT_EQ(drops->ever, 0);
	ASSERT_EQ(search->ever, 0);
	const uint64_t h = state_hash(*state, *raid, *down, *drops, *search);
	EXPECT_EQ(h, hash_drops(h, *drops)) << "no drop yet: DropsState is not in the hash";
	auto *s = reinterpret_cast<uint8_t *>(state.get());
	constexpr size_t kTail = offsetof(combat::State, last_combat_tick);
	for (size_t byte = 0; byte < sizeof(combat::State); byte += 4) {
		const uint8_t bit = static_cast<uint8_t>(1u << (byte / 4 % 8));
		s[byte + byte / 32 % 4] ^= bit;
		const bool differs = state_hash(*state, *raid, *down, *drops, *search) != h;
		s[byte + byte / 32 % 4] ^= bit;
		ASSERT_EQ(differs, byte < kTail) << "State byte " << byte;
	}
	auto *r = reinterpret_cast<uint8_t *>(raid.get());
	for (size_t byte = 0; byte < sizeof(combat::RaidState); byte += 4) {
		r[byte + 3] ^= 0x80;
		const bool differs = state_hash(*state, *raid, *down, *drops, *search) != h;
		r[byte + 3] ^= 0x80;
		ASSERT_TRUE(differs) << "RaidState byte " << byte;
	}
	auto *d = reinterpret_cast<uint8_t *>(down.get());
	for (size_t byte = 0; byte < sizeof(combat::DownState); byte += 4) { // its last word a zero-padded step
		d[byte] ^= 0x01;
		const bool differs = state_hash(*state, *raid, *down, *drops, *search) != h;
		d[byte] ^= 0x01;
		ASSERT_TRUE(differs) << "DownState byte " << byte;
	}
	EXPECT_EQ(state_hash(*state, *raid, *down, *drops, *search), h);
	auto *dr = reinterpret_cast<uint8_t *>(drops.get());
	for (size_t byte = 0; byte < offsetof(combat::DropsState, ever); byte += 4) { // before a drop: not in it
		dr[byte] ^= 0x01;
		const bool differs = state_hash(*state, *raid, *down, *drops, *search) != h;
		dr[byte] ^= 0x01;
		ASSERT_FALSE(differs) << "DropsState byte " << byte << " before a drop";
	}
	drops->ever = 1;
	const uint64_t landed = state_hash(*state, *raid, *down, *drops, *search);
	EXPECT_NE(landed, h);
	for (size_t byte = 0; byte < sizeof(combat::DropsState); byte += 4) { // once one landed: every word
		dr[byte] ^= 0x02;
		const bool differs = state_hash(*state, *raid, *down, *drops, *search) != landed;
		dr[byte] ^= 0x02;
		ASSERT_TRUE(differs) << "DropsState byte " << byte;
	}
	drops->ever = 0;
	auto *se = reinterpret_cast<uint8_t *>(search.get());
	for (size_t byte = 0; byte < offsetof(combat::SearchState, ever); byte += 4) { // before an open: not in it
		se[byte] ^= 0x01;
		const bool differs = state_hash(*state, *raid, *down, *drops, *search) != h;
		se[byte] ^= 0x01;
		ASSERT_FALSE(differs) << "SearchState byte " << byte << " before an open";
	}
	search->ever = 1;
	const uint64_t opened = state_hash(*state, *raid, *down, *drops, *search);
	EXPECT_NE(opened, h);
	for (size_t byte = 0; byte < sizeof(combat::SearchState); byte += 4) { // once opened: every word
		se[byte] ^= 0x02;
		const bool differs = state_hash(*state, *raid, *down, *drops, *search) != opened;
		se[byte] ^= 0x02;
		ASSERT_TRUE(differs) << "SearchState byte " << byte;
	}
	search->ever = 0;

	uint64_t sink = 0;
	for (int k = 0; k < 1000; ++k) {
		state->tick += 1;
		sink ^= state_hash(*state, *raid, *down, *drops, *search);
	}
	EXPECT_NE(sink, 0u);
}

TEST(Protocol, HelloRoundTripsAndNamesTheFirstDifference) {
	combat::PoseTexts texts;
	std::string err;
	ASSERT_TRUE(combat::read_pose_dir(repo_dir::poses(), texts, err)) << err;
	const Hello server = make_hello("", "", texts);
	const Hello client = make_hello("ada", "k3y", texts);
	EXPECT_EQ(check_hello(server, client), "");

	ByteWriter w;
	encode_hello(client, w);
	ByteReader rd(w.data());
	Hello back;
	ASSERT_TRUE(decode_hello(rd, back));
	EXPECT_TRUE(rd.done());
	EXPECT_TRUE(back == client);
	for (size_t keep = 0; keep < w.size(); keep += 7) {
		ByteReader cut(std::span<const uint8_t>(w.data().data(), keep));
		EXPECT_FALSE(decode_hello(cut, back)) << "kept " << keep;
	}

	// One changed number in one move file: refused, naming that file. A CRLF copy of every file: accepted.
	ASSERT_TRUE(texts.moves.count("light_1.json"));
	combat::PoseTexts changed = texts;
	std::string &move = changed.moves["light_1.json"];
	const size_t digit = move.find_first_of("123456789");
	ASSERT_NE(digit, std::string::npos);
	move[digit] = move[digit] == '9' ? '8' : static_cast<char>(move[digit] + 1);
	EXPECT_EQ(check_hello(server, make_hello("ada", "", changed)), "moves/light_1.json");

	combat::PoseTexts crlf = texts;
	for (auto &[name, text] : crlf.moves) {
		text = with_crlf(text);
	}
	crlf.reactions = with_crlf(crlf.reactions);
	crlf.actors = with_crlf(crlf.actors);
	crlf.rules = with_crlf(crlf.rules);
	for (std::optional<std::string> *t : {&crlf.sides, &crlf.items, &crlf.raid, &crlf.net}) {
		if (t->has_value()) {
			**t = with_crlf(**t);
		}
	}
	EXPECT_EQ(check_hello(server, make_hello("ada", "", crlf)), "");

	Hello other = client;
	other.protocol += 1;
	EXPECT_EQ(check_hello(server, other), "protocol");
	other = client;
	other.core_version += "x";
	EXPECT_EQ(check_hello(server, other), "core version");
	other = client;
	other.state_bytes -= 4;
	EXPECT_EQ(check_hello(server, other), "sizeof(State)");
	other = client;
	other.raid_state_bytes += 4;
	EXPECT_EQ(check_hello(server, other), "sizeof(RaidState)");
	other = client;
	other.content.pop_back();
	EXPECT_EQ(check_hello(server, other), server.content.back().name);
}

} // namespace net

namespace net {

// encode_raid_hello's body, written without its checks: what a bad peer could send.
static ByteWriter hand_raid_hello(const RaidHello &h) {
	const auto bytes = [](const std::string &s) {
		return std::span<const uint8_t>(reinterpret_cast<const uint8_t *>(s.data()), s.size());
	};
	ByteWriter w;
	w.write_varint(static_cast<uint64_t>(h.actor));
	w.write_varint(static_cast<uint64_t>(h.player_slot));
	w.write_u32(h.seed);
	w.write_varint(h.tick_rate);
	w.write_varint(h.level.size());
	w.write_bytes(bytes(h.level));
	w.write_varint(h.players.size());
	for (const RaidPlayer &p : h.players) {
		w.write_varint(static_cast<uint64_t>(p.actor));
		w.write_varint(static_cast<uint64_t>(p.slot));
		w.write_varint(static_cast<uint64_t>(p.team));
		w.write_varint(p.name.size());
		w.write_bytes(bytes(p.name));
	}
	w.write_varint(h.floor.size()); // #1479
	w.write_bytes(bytes(h.floor));
	return w;
}

TEST(Protocol, LargeRaidLevelRoundTripsInsideOneJoinPacket) {
	RaidHello hello{0, 0, 9, combat::kTickRate, {}, {}, {}};
	while (hello.level.size() < 2 * 1024 * 1024) {
		hello.level.append("[123.25,-22.5,30.25],");
	}
	ByteWriter packet;
	ASSERT_TRUE(encode_raid_hello(hello, packet));
	EXPECT_LT(packet.size(), 1024u * 1024u);
	ByteReader reader(packet.data());
	MessageId id;
	ASSERT_TRUE(read_id(reader, id));
	RaidHello decoded;
	ASSERT_TRUE(decode_raid_hello(reader, decoded));
	EXPECT_EQ(decoded.level, hello.level);
	hello.level.resize(kMaxLevelBytes + 1);
	ByteWriter oversized;
	EXPECT_FALSE(encode_raid_hello(hello, oversized));
	EXPECT_EQ(oversized.size(), 0u);
}

// The raid's hello carries the roster (#899): it round-trips whole, every cut packet is refused, and the encoder and
// the decoder refuse a name past 16 bytes, more than kMaxPlayers players, an actor out of range and a team outside
// 1 to kMaxSquad.
TEST(Protocol, RaidHelloRosterRoundTripsAndRefusesBadPlayers) {
	RaidHello h{1, 1, 9, combat::kTickRate, "{\"level\": 1}", {}, {}};
	h.players = {{0, 0, 1, "ana"}, {1, 1, 1, "bo"}, {2, 2, 2, "sixteen_bytes_xy"}};
	h.floor = "weeping_falls_generated"; // #1479: the preset the level is
	ByteWriter w;
	ASSERT_TRUE(encode_raid_hello(h, w));
	ByteReader r(w.data());
	MessageId id = MessageId::kHello;
	ASSERT_TRUE(read_id(r, id));
	EXPECT_EQ(id, MessageId::kJoined);
	RaidHello back;
	ASSERT_TRUE(decode_raid_hello(r, back));
	EXPECT_TRUE(back == h);
	ASSERT_EQ(back.players.size(), 3u);
	EXPECT_EQ(back.players[2].name, "sixteen_bytes_xy");
	EXPECT_EQ(back.players[2].team, 2);
	for (size_t cut = 1; cut < w.size(); ++cut) {
		ByteReader c(std::span<const uint8_t>(w.data()).first(cut));
		RaidHello out;
		EXPECT_TRUE(!read_id(c, id) || !decode_raid_hello(c, out)) << cut;
	}

	const ByteWriter good = hand_raid_hello(h); // the hand writer writes what the encoder does
	ByteReader gr(good.data());
	RaidHello gb;
	ASSERT_TRUE(decode_raid_hello(gr, gb));
	EXPECT_TRUE(gb == h);

	// Each bad player, refused by the encoder (nothing written) and, written by hand, by the decoder.
	const auto refused = [&h](const RaidPlayer &bad, const char *what) {
		RaidHello b = h;
		b.players.push_back(bad);
		ByteWriter none;
		EXPECT_FALSE(encode_raid_hello(b, none)) << what;
		EXPECT_EQ(none.size(), 0u) << what;
		const ByteWriter hand = hand_raid_hello(b);
		ByteReader hr(hand.data());
		RaidHello out;
		EXPECT_FALSE(decode_raid_hello(hr, out)) << what;
	};
	refused({3, 3, 1, "seventeen_bytes_x"}, "a name of 17 bytes");
	refused({combat::kMaxActors, 3, 1, "cy"}, "an actor out of range");
	refused({3, combat::kMaxPlayers, 1, "cy"}, "a slot out of range");
	refused({3, 3, 0, "cy"}, "team 0");
	refused({3, 3, combat::kMaxSquad + 1, "cy"}, "team 6");
	for (const std::string &bad : {std::string("Weeping-Falls"), std::string(kMaxPresetBytes + 1, 'a')}) {
		RaidHello b = h; // #1479: a floor that is no preset id
		b.floor = bad;
		ByteWriter none;
		EXPECT_FALSE(encode_raid_hello(b, none)) << bad;
		const ByteWriter hand = hand_raid_hello(b);
		ByteReader hr(hand.data());
		RaidHello out;
		EXPECT_FALSE(decode_raid_hello(hr, out)) << bad;
	}

	RaidHello full = h;
	full.players.clear();
	for (int i = 0; i <= combat::kMaxPlayers; ++i) {
		full.players.push_back({i, i % combat::kMaxPlayers, 1, "p" + std::to_string(i)});
	}
	ByteWriter none;
	EXPECT_FALSE(encode_raid_hello(full, none)); // kMaxPlayers + 1
	const ByteWriter too_many = hand_raid_hello(full);
	ByteReader tr(too_many.data());
	RaidHello tb;
	EXPECT_FALSE(decode_raid_hello(tr, tb));
	full.players.pop_back();
	ByteWriter fw;
	ASSERT_TRUE(encode_raid_hello(full, fw)); // kMaxPlayers exactly
	ByteReader fr(fw.data());
	RaidHello fb;
	ASSERT_TRUE(read_id(fr, id));
	ASSERT_TRUE(decode_raid_hello(fr, fb));
	EXPECT_TRUE(fb == full);
}

// #1886: the save message round-trips; a text past the welcome's limit is neither written nor read; a cut packet, a
// byte left over or another id is refused, and the lobby's decoder does not take it for one of its own.
TEST(Protocol, TheSaveMessageRoundTripsAndRefusesALongText) {
	SaveMessage m;
	m.rev = 41;
	m.rid = 0;
	m.text = R"({"name": "ana", "rev": 41, "stash": []})";
	std::vector<uint8_t> bytes;
	ASSERT_TRUE(encode_save(m, bytes));
	EXPECT_EQ(bytes[0], static_cast<uint8_t>(MessageId::kSave));
	SaveMessage out;
	ASSERT_TRUE(decode_save(bytes, out));
	EXPECT_EQ(out.rev, 41u);
	EXPECT_EQ(out.rid, 0u);
	EXPECT_EQ(out.text, m.text);
	m.rev = UINT64_MAX;
	m.rid = 7;
	m.text.assign(kMaxTextBytes, 'x');
	ASSERT_TRUE(encode_save(m, bytes));
	ASSERT_TRUE(decode_save(bytes, out));
	EXPECT_EQ(out.rev, UINT64_MAX);
	EXPECT_EQ(out.rid, 7u);
	EXPECT_EQ(out.text.size(), kMaxTextBytes);
	LobbyMessage lobby;
	EXPECT_FALSE(decode_lobby(bytes, lobby));
	for (size_t cut = 0; cut < 16; ++cut) {
		EXPECT_FALSE(decode_save(std::span<const uint8_t>(bytes.data(), cut), out)) << cut;
	}
	std::vector<uint8_t> longer = bytes;
	longer.push_back(0);
	EXPECT_FALSE(decode_save(longer, out));
	m.text.push_back('x');
	std::vector<uint8_t> none;
	EXPECT_FALSE(encode_save(m, none));
	EXPECT_TRUE(none.empty());
	// The same bytes by hand, one past the limit: refused on the way in too.
	ByteWriter w;
	write_id(w, MessageId::kSave);
	w.write_varint(1);
	w.write_u32(0);
	w.write_varint(m.text.size());
	w.write_bytes(std::span<const uint8_t>(reinterpret_cast<const uint8_t *>(m.text.data()), m.text.size()));
	EXPECT_FALSE(decode_save(w.data(), out));
	ByteWriter welcome;
	write_id(welcome, MessageId::kWelcome);
	EXPECT_FALSE(decode_save(welcome.data(), out));
}

// #1889: the account message round-trips; an op or args past its limit is neither written nor read; a cut packet, a
// byte left over or another id is refused, and the lobby's decoder does not take it for one of its own. A refusal may
// be about it.
TEST(Protocol, TheAccountMessageRoundTripsAndRefusesFieldsPastTheirLimits) {
	AccountMessage m{7, 41, "move", R"({"from": "stash:0", "to": "worn:weapon"})"};
	std::vector<uint8_t> bytes;
	ASSERT_TRUE(encode_account(m, bytes));
	EXPECT_EQ(bytes[0], static_cast<uint8_t>(MessageId::kAccount));
	AccountMessage out;
	ASSERT_TRUE(decode_account(bytes, out));
	EXPECT_EQ(out, m);
	m = AccountMessage{UINT32_MAX, UINT64_MAX, std::string(kMaxAccountOpBytes, 'o'), std::string(kMaxAccountArgsBytes, 'a')};
	ASSERT_TRUE(encode_account(m, bytes));
	ASSERT_TRUE(decode_account(bytes, out));
	EXPECT_EQ(out, m);
	LobbyMessage lobby;
	EXPECT_FALSE(decode_lobby(bytes, lobby));
	SaveMessage save;
	EXPECT_FALSE(decode_save(bytes, save));
	for (size_t cut = 0; cut < bytes.size(); ++cut) {
		EXPECT_FALSE(decode_account(std::span<const uint8_t>(bytes.data(), cut), out)) << cut;
	}
	std::vector<uint8_t> longer = bytes;
	longer.push_back(0);
	EXPECT_FALSE(decode_account(longer, out));
	for (const AccountMessage &past : {AccountMessage{1, 1, std::string(kMaxAccountOpBytes + 1, 'o'), "{}"},
				 AccountMessage{1, 1, "move", std::string(kMaxAccountArgsBytes + 1, 'a')}}) {
		std::vector<uint8_t> none;
		EXPECT_FALSE(encode_account(past, none));
		EXPECT_TRUE(none.empty());
		ByteWriter w; // the same bytes by hand: refused on the way in too
		write_id(w, MessageId::kAccount);
		w.write_u32(past.rid);
		w.write_varint(past.rev);
		for (const std::string *text : {&past.op, &past.args}) {
			w.write_varint(text->size());
			w.write_bytes(std::span<const uint8_t>(reinterpret_cast<const uint8_t *>(text->data()), text->size()));
		}
		EXPECT_FALSE(decode_account(w.data(), out));
	}
	ByteWriter welcome;
	write_id(welcome, MessageId::kWelcome);
	EXPECT_FALSE(decode_account(welcome.data(), out));
	LobbyMessage refused;
	refused.id = MessageId::kRefused;
	refused.about = MessageId::kAccount;
	refused.text = "stale";
	LobbyMessage back;
	ASSERT_TRUE(decode_lobby(encode_lobby(refused), back));
	EXPECT_EQ(back.about, MessageId::kAccount);
	EXPECT_EQ(back.text, "stale");
}

// #1799: the market's query and view round-trip; a text past its limit is neither written nor read; another id, a cut
// packet or a byte left over is refused; a refusal may be about the query.
TEST(Protocol, TheMarketMessagesRoundTripAndRefuseTextsPastTheirLimits) {
	std::vector<uint8_t> bytes;
	std::string out;
	ASSERT_TRUE(encode_market_text(MessageId::kMarketQuery, R"({"item": "gilded_seal"})", bytes));
	ASSERT_TRUE(decode_market_text(bytes, MessageId::kMarketQuery, out));
	EXPECT_EQ(out, R"({"item": "gilded_seal"})");
	EXPECT_FALSE(decode_market_text(bytes, MessageId::kMarket, out));
	EXPECT_FALSE(encode_market_text(MessageId::kMarketQuery, std::string(kMaxMarketQueryBytes + 1, 'x'), bytes));
	EXPECT_FALSE(encode_market_text(MessageId::kSave, "{}", bytes));
	const std::string view(kMaxTextBytes, 'v');
	ASSERT_TRUE(encode_market_text(MessageId::kMarket, view, bytes));
	ASSERT_TRUE(decode_market_text(bytes, MessageId::kMarket, out));
	EXPECT_EQ(out.size(), kMaxTextBytes);
	for (size_t cut = 0; cut < 4; ++cut) {
		EXPECT_FALSE(decode_market_text(std::span<const uint8_t>(bytes.data(), cut), MessageId::kMarket, out)) << cut;
	}
	bytes.push_back(0);
	EXPECT_FALSE(decode_market_text(bytes, MessageId::kMarket, out));
	LobbyMessage refused;
	refused.id = MessageId::kRefused;
	refused.about = MessageId::kMarketQuery;
	refused.text = "The market opens at level 10.";
	LobbyMessage back;
	ASSERT_TRUE(decode_lobby(encode_lobby(refused), back));
	EXPECT_EQ(back.about, MessageId::kMarketQuery);
}

} // namespace net
