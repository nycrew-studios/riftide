// The snapshot's PassiveState (skills_v2 step 7, protocol 29; docs/research/skill-loadout.md 6.6): a presence word,
// then its words once an actor has spawned with a learned set, before the skill bar. A round trip keeps it; a snapshot
// without it decodes as the default PassiveState (as the skill bar and the statuses do) and hashes as one with no
// passive block, statuses included; a presence word
// other than 0 or 1, or a present state whose ever is not 1, is refused.
#include "net/protocol.h"

#include <gtest/gtest.h>

#include <cstring>
#include <memory>
#include <vector>

namespace net {
namespace {

// The states a snapshot always carries, default-constructed (a world before any tick).
struct Snapshot {
	std::unique_ptr<combat::State> state = std::make_unique<combat::State>();
	std::unique_ptr<combat::RaidState> raid = std::make_unique<combat::RaidState>();
	std::unique_ptr<combat::DownState> down = std::make_unique<combat::DownState>();
	std::unique_ptr<combat::DropsState> drops = std::make_unique<combat::DropsState>();
	std::unique_ptr<combat::SearchState> search = std::make_unique<combat::SearchState>();

	std::vector<uint8_t> encode(const combat::PassiveState *passives, const combat::SkillBarState *bar = nullptr,
			const combat::StatusState *status = nullptr) const {
		ByteWriter w;
		encode_snapshot(*state, *raid, *down, *drops, *search, w, nullptr, nullptr, bar, nullptr, nullptr, nullptr,
				passives, status);
		return w.data();
	}
	bool decode(const std::vector<uint8_t> &bytes, combat::PassiveState *passives, combat::SkillBarState *bar = nullptr,
			combat::StatusState *status = nullptr) {
		ByteReader r(bytes);
		return decode_snapshot(r, *state, *raid, *down, *drops, *search, nullptr, nullptr, bar, nullptr, nullptr,
					   nullptr, passives, status) &&
				r.done();
	}
	uint64_t hash(const combat::PassiveState *passives) const {
		return state_hash(*state, *raid, *down, *drops, *search, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
				passives);
	}
};

// A learned set in play: two actors with nodes, stacks, a pending bank and a credited kill.
std::unique_ptr<combat::PassiveState> learned_set() {
	auto p = std::make_unique<combat::PassiveState>();
	p->ever = 1;
	combat::PassiveActor &a = p->actors[0];
	a.generation = 3;
	a.table = 0;
	a.learned[0] = 0x8000'0005u;
	a.learned[1] = 0x1u;
	a.once_used[0] = 0x4u;
	a.last_tick[combat::PT_HIT_LANDED] = 120;
	a.stacks[1] = 4;
	a.expires[1] = 420;
	a.bank[1].refund_permille[0] = 200;
	a.bank[1].stamina = 15;
	a.bank[1].stack_add[2] = 2;
	a.bank[1].fired = 1u << combat::PE_STACK_ADD;
	combat::PassiveActor &b = p->actors[combat::kMaxActors - 1];
	b.generation = 1;
	b.table = 2;
	b.killed = 1;
	return p;
}

TEST(PassivesProtocol, ARoundTripKeepsLiveAndPendingStatuses) {
	Snapshot sent;
	const auto passive = learned_set();
	passive->actors[0].guard_save_ready = 800;
	auto status = std::make_unique<combat::StatusState>();
	status->ever = 1;
	status->actors[1].live[0] = {30, 300, 0, 3, 0};
	status->actors[1].pending[1] = {60, 100, 1, 3, 0};
	status->actors[1].pending_tick = 17;
	const auto packet = sent.encode(passive.get(), nullptr, status.get());
	Snapshot copy;
	auto got_status = std::make_unique<combat::StatusState>();
	auto got_passive = std::make_unique<combat::PassiveState>();
	ASSERT_TRUE(copy.decode(packet, got_passive.get(), nullptr, got_status.get()));
	EXPECT_EQ(got_passive->actors[0].guard_save_ready, 800);
	EXPECT_EQ(std::memcmp(status.get(), got_status.get(), sizeof(*status)), 0);
	ASSERT_TRUE(copy.decode(sent.encode(passive.get()), got_passive.get(), nullptr, got_status.get()));
	EXPECT_EQ(got_status->ever, 0);
}

TEST(PassivesProtocol, ARoundTripKeepsPassiveState) {
	Snapshot s;
	const auto sent = learned_set();
	const std::vector<uint8_t> bytes = s.encode(sent.get());
	Snapshot got;
	auto passives = std::make_unique<combat::PassiveState>();
	ASSERT_TRUE(got.decode(bytes, passives.get()));
	EXPECT_EQ(std::memcmp(passives.get(), sent.get(), sizeof(combat::PassiveState)), 0);
	EXPECT_EQ(got.hash(passives.get()), s.hash(sent.get()));
	EXPECT_NE(s.hash(sent.get()), s.hash(nullptr)) << "a learned set in play joins the hash";
	passives->actors[0].stacks[1] = 3;
	EXPECT_NE(got.hash(passives.get()), s.hash(sent.get())) << "one stack less changes it";
	Snapshot skipped;
	ByteReader prefix(bytes);
	EXPECT_TRUE(decode_snapshot(prefix, *skipped.state, *skipped.raid, *skipped.down, *skipped.drops, *skipped.search))
			<< "a decoder given neither PassiveState nor a skill bar reads the prefix before them";
	EXPECT_FALSE(prefix.done());
}

// The passive block sits before the skill bar, whose tail the decoder finds by the end of the bytes.
TEST(PassivesProtocol, ThePassivesComeBeforeTheSkillBar) {
	Snapshot s;
	const auto sent = learned_set();
	auto bar = std::make_unique<combat::SkillBarState>();
	bar->ever = 1;
	bar->actors[0].active = 1;
	bar->actors[0].moves[0] = 7;
	Snapshot got;
	auto passives = std::make_unique<combat::PassiveState>();
	auto bar_back = std::make_unique<combat::SkillBarState>();
	ASSERT_TRUE(got.decode(s.encode(sent.get(), bar.get()), passives.get(), bar_back.get()));
	EXPECT_EQ(std::memcmp(passives.get(), sent.get(), sizeof(combat::PassiveState)), 0);
	EXPECT_EQ(std::memcmp(bar_back.get(), bar.get(), sizeof(combat::SkillBarState)), 0);
	auto no_passives = std::make_unique<combat::PassiveState>();
	ASSERT_TRUE(got.decode(s.encode(nullptr, bar.get()), no_passives.get(), bar_back.get()));
	EXPECT_EQ(no_passives->ever, 0);
	EXPECT_EQ(bar_back->actors[0].moves[0], 7) << "the bar still decodes after an absent passive block";
}

TEST(PassivesProtocol, ASnapshotWithoutPassivesDecodesAsNone) {
	Snapshot s;
	const std::vector<uint8_t> bytes = s.encode(nullptr);
	const auto unset = std::make_unique<combat::PassiveState>(); // ever 0: no learned set has spawned
	EXPECT_EQ(s.encode(unset.get()), bytes) << "a PassiveState whose ever is 0 is sent as none";
	auto held = learned_set();
	Snapshot got;
	ASSERT_TRUE(got.decode(bytes, held.get()));
	EXPECT_EQ(std::memcmp(held.get(), unset.get(), sizeof(combat::PassiveState)), 0) << "no stale learned set is kept";
	EXPECT_EQ(s.hash(unset.get()), s.hash(nullptr)) << "no passive block in the hash before a learned set spawns";
}

// Encode sends the statuses only with the passives; the hash reads them the same way (the #2069 review).
TEST(PassivesProtocol, StatusesWithoutPassivesNeitherTravelNorHash) {
	Snapshot s;
	auto status = std::make_unique<combat::StatusState>();
	status->ever = 1;
	status->actors[1].live[0] = {30, 300, 0, 3, 0};
	EXPECT_EQ(s.encode(nullptr, nullptr, status.get()), s.encode(nullptr)) << "no passives: no status block";
	EXPECT_EQ(hash_snapshot_tail(7, nullptr, nullptr, status.get()), hash_snapshot_tail(7, nullptr, nullptr, nullptr));
	const auto passive = learned_set();
	EXPECT_NE(hash_snapshot_tail(7, passive.get(), nullptr, status.get()),
			hash_snapshot_tail(7, passive.get(), nullptr, nullptr))
			<< "with the passives the statuses join the hash";
}

TEST(PassivesProtocol, AStatusPresenceWithoutPassivesIsRefused) {
	Snapshot s;
	std::vector<uint8_t> bytes = s.encode(nullptr);
	ASSERT_GE(bytes.size(), 4u);
	const size_t at = bytes.size() - 4; // no skill bar: the presence word ends the snapshot
	ASSERT_EQ(bytes[at] | bytes[at + 1] | bytes[at + 2] | bytes[at + 3], 0);
	bytes[at] = 2;
	auto held = learned_set();
	const auto before = learned_set();
	Snapshot got;
	got.state->tick = 99;
	EXPECT_FALSE(got.decode(bytes, held.get()));
	EXPECT_EQ(got.state->tick, 99u) << "a refused snapshot writes nothing";
	EXPECT_EQ(std::memcmp(held.get(), before.get(), sizeof(combat::PassiveState)), 0);
	Snapshot skipped;
	EXPECT_FALSE(skipped.decode(bytes, nullptr)) << "refused whether or not the caller takes PassiveState";
}

TEST(PassivesProtocol, APresentStateWhoseEverIsNotOneIsRefused) {
	Snapshot s;
	auto odd = learned_set();
	odd->ever = 2;
	auto held = std::make_unique<combat::PassiveState>();
	Snapshot got;
	EXPECT_FALSE(got.decode(s.encode(odd.get()), held.get()));
	EXPECT_EQ(held->ever, 0);
	const std::vector<uint8_t> cut = [&] {
		std::vector<uint8_t> b = s.encode(learned_set().get());
		b.resize(b.size() - 1);
		return b;
	}();
	EXPECT_FALSE(got.decode(cut, held.get())) << "a cut passive block";
	EXPECT_EQ(held->ever, 0);
}

} // namespace
} // namespace net
