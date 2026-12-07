// Searching (#1010, search.cpp): a chest or a body opens at once within loot_reach_m and reveals its items one at a
// time in slot order, item_frames each; an empty place scans empty_frames; only a revealed slot can be taken; a close
// (the action, a hit, a command on channel_interrupts, the reach, a switch) keeps what was revealed and drops the item
// being scanned; each player scans on its own. The replay script raid_search.json plays the chest, the body closed by
// a hit and the empty body; its checksums are verified.
#include "script_checks.h"
#include "test_util.h"

#include <cstring>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int Q = 1; // a second player (squad 2)

// The player starts at (0, 0); chest 0 (all_items: item d in slot d, 13 items) at (1.5, 0); chest 1 (chest_common,
// two rolls) at (-1.5, 0).
json search_level() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"player_start", {{"x", 0}, {"z", 0}, {"yaw_deg", 0}}},
			{"raid",
					{{"preset", "normal"},
							{"seams", json::array({json{{"x", 0}, {"z", -20}}, json{{"x", 20}, {"z", 0}}, json{{"x", -20}, {"z", 0}}})},
							{"chests", json::array({json{{"x", 1.5}, {"z", 0}, {"table", "all_items"}}, json{{"x", -1.5}, {"z", 0}, {"table", "chest_common"}}})}}},
	};
}

// Two players (P squad 1, Q squad 2, both at the start: in reach of both chests), tick 1 run (the chests fill), its
// events drained. overrides: a raid override file, "" for none.
World search_world(const std::string &overrides = "") {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(search_level().dump(), err)) << err;
	if (!overrides.empty()) {
		EXPECT_TRUE(w.load_raid_overrides(overrides, err)) << err;
	}
	EXPECT_EQ(w.spawn("player", 1), P) << w.last_error();
	EXPECT_EQ(w.spawn("player", 2), Q) << w.last_error();
	steps(w, 1);
	w.drain_events();
	return w;
}

RaidAction action(int op, int place, int index, int slot = -1) {
	RaidAction a;
	a.op = op;
	a.place = place;
	a.index = index;
	a.slot = slot;
	return a;
}

std::vector<Event> act(World &w, int actor, const RaidAction &a) {
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, actor, a));
	return step1(w);
}

int refusal(const std::vector<Event> &ev, int actor) {
	const Event *e = first(ev, EV_ITEM_REFUSED, actor);
	return e != nullptr ? e->detail : -1;
}

// The reveals' slots in ev for actor, in order.
std::vector<int> reveals(const std::vector<Event> &ev, int actor) {
	std::vector<int> out;
	for (const Event &e : ev) {
		if (e.type == EV_SEARCH_REVEAL && e.actor == actor) {
			out.push_back(e.detail);
		}
	}
	return out;
}

int item_frames(const World &w) {
	return w.search_data().item_frames;
}

} // namespace

namespace {

void search_the_data_is_raid_jsons_search_block() {
	const World w = search_world();
	const SearchDef &d = w.search_data();
	ASSERT_TRUE(d.loaded);
	EXPECT_EQ(d.item_frames, 36) << "0.6 s at 60 Hz (provisional, #1010)";
	EXPECT_EQ(d.empty_frames, 36);
	for (int k = 0; k < SEARCH_KIND_COUNT; ++k) {
		EXPECT_EQ(d.kind_permille[k], 1000);
	}
	EXPECT_EQ(sizeof(SearchState), kSearchStateSize);
	// A tunable like every raid number; kind_permille scales, rounded half up, never below one frame.
	const World tuned = search_world(R"({"raid": {"search": {"item_frames": 10, "kind_permille": {"chest": 250}}}})");
	EXPECT_EQ(tuned.search_data().item_frames, 10);
	EXPECT_EQ(tuned.search_data().frames(SEARCH_CHEST, false), 3); // 2.5 rounds up
	EXPECT_EQ(tuned.search_data().frames(SEARCH_PLAYER_BODY, false), 10);
	EXPECT_EQ(tuned.search_data().frames(SEARCH_CHEST, true), 9);
	SearchDef one;
	one.item_frames = 1;
	one.kind_permille[SEARCH_CHEST] = 1;
	EXPECT_EQ(one.frames(SEARCH_CHEST, false), 1);
}

void search_a_bad_block_is_refused() {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json raid = json::parse(read_text(poses_path("raid.json")));
	for (const char *bad : {"item_frames", "empty_frames"}) {
		json b = raid;
		b["search"][bad] = 0;
		EXPECT_FALSE(w.load_raid(b.dump(), err)) << bad;
		EXPECT_NE(err.find(bad), std::string::npos) << err;
	}
	json unknown = raid;
	unknown["search"]["per_item_s"] = 1;
	EXPECT_FALSE(w.load_raid(unknown.dump(), err));
	json kind = raid;
	kind["search"]["kind_permille"].erase("player_body");
	EXPECT_FALSE(w.load_raid(kind.dump(), err));
	EXPECT_NE(err.find("player_body"), std::string::npos) << err;
	json missing = raid;
	missing.erase("search");
	EXPECT_FALSE(w.load_raid(missing.dump(), err));
	EXPECT_TRUE(w.load_raid(raid.dump(), err)) << err;
	EXPECT_EQ(w.search_data().item_frames, 36) << "a refused load keeps the rules it had";
}

} // namespace

// raid.json's search block, and a bad one refused.
TEST(Search, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("Search.TheDataIsRaidJsonsSearchBlock");
		search_the_data_is_raid_jsons_search_block();
	}
	{
		SCOPED_TRACE("Search.ABadBlockIsRefused");
		search_a_bad_block_is_refused();
	}
}

TEST(Search, TheInputIsAChestOrABody) {
	World w = search_world();
	for (const int place : {PLACE_CHEST, PLACE_BODY}) {
		EXPECT_TRUE(w.push_raid_action(w.tick() + 1, P, action(RAID_OPEN, place, 0)));
		EXPECT_TRUE(w.push_raid_action(w.tick() + 1, P, action(RAID_CLOSE, place, 0)));
	}
	for (const int place : {PLACE_PILE, PLACE_BAG, PLACE_WORN, PLACE_NONE}) {
		EXPECT_FALSE(w.push_raid_action(w.tick() + 1, P, action(RAID_OPEN, place, 0))) << place;
	}
	EXPECT_FALSE(w.push_raid_action(w.tick() + 1, P, action(RAID_OPEN, PLACE_CHEST, kMaxChests)));
	EXPECT_FALSE(w.push_raid_action(w.tick() + 1, P, action(RAID_OPEN, PLACE_BODY, kMaxBodies)));
	EXPECT_STREQ(raid_op_name(RAID_OPEN), "open");
	EXPECT_STREQ(raid_op_name(RAID_CLOSE), "close");
	EXPECT_STREQ(event_name(EV_SEARCH_REVEAL), "search_reveal");
	EXPECT_STREQ(search_end_name(SEARCH_SWITCH), "switch");
	EXPECT_STREQ(search_end_name(SEARCH_SWITCH + 1), "");
}

TEST(Search, ItemsAreRevealedOneByOneAndOnlyARevealedOneIsTaken) {
	World w = search_world();
	const uint64_t raid_before = w.raid_checksum();
	EXPECT_EQ(refusal(act(w, P, action(RAID_TAKE, PLACE_CHEST, 0, 0)), P), REFUSE_UNREVEALED) << "never opened";
	EXPECT_EQ(w.raid_checksum(), raid_before) << "no open: the search is not in the checksum";
	std::vector<Event> ev = act(w, P, action(RAID_OPEN, PLACE_CHEST, 0));
	const uint64_t opened = w.tick();
	const Event *open = first(ev, EV_SEARCH_OPEN, P);
	ASSERT_NE(open, nullptr);
	EXPECT_EQ(open->value, PLACE_CHEST);
	EXPECT_EQ(open->value2, 0);
	EXPECT_NE(w.raid_checksum(), raid_before);
	ev = steps(w, item_frames(w) - 2);
	EXPECT_TRUE(reveals(ev, P).empty());
	const Event *hidden = first(act(w, P, action(RAID_TAKE, PLACE_CHEST, 0, 0)), EV_ITEM_REFUSED, P);
	ASSERT_NE(hidden, nullptr) << "slot 0 is revealed at the end of this tick, after its actions";
	EXPECT_EQ(hidden->detail, REFUSE_UNREVEALED);
	EXPECT_EQ(hidden->value2, -1) << "the refusal never names the item";
	EXPECT_EQ(w.tick(), opened + item_frames(w) - 1);
	EXPECT_TRUE(w.search_revealed(0, PLACE_CHEST, 0, 0));
	EXPECT_FALSE(w.search_revealed(0, PLACE_CHEST, 0, 1));
	// Slot 0's take, then slot 1's reveal item_frames later; slot 5 still waits.
	ASSERT_NE(first(act(w, P, action(RAID_TAKE, PLACE_CHEST, 0, 0)), EV_ITEM, P), nullptr);
	EXPECT_EQ(refusal(act(w, P, action(RAID_TAKE, PLACE_CHEST, 0, 5)), P), REFUSE_UNREVEALED);
	ev = steps(w, item_frames(w) - 2);
	EXPECT_EQ(reveals(ev, P), std::vector<int>{1});
	// -1 takes the first revealed item: slot 1.
	ev = act(w, P, action(RAID_TAKE, PLACE_CHEST, 0));
	ASSERT_NE(first(ev, EV_ITEM, P), nullptr);
	EXPECT_EQ(first(ev, EV_ITEM, P)->value2, 1);
	// The rest: 11 more items, one each item_frames, then the place is done; it stays open.
	ev = steps(w, 11 * item_frames(w));
	EXPECT_EQ(reveals(ev, P), (std::vector<int>{2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12}));
	EXPECT_EQ(w.search_state().chest[0][0], kSearchDone);
	EXPECT_EQ(w.search_state().open[0].place, PLACE_CHEST);
	EXPECT_TRUE(w.search_revealed(0, PLACE_CHEST, 0, kMaxContainerSlots - 1));
	EXPECT_TRUE(reveals(steps(w, 100), P).empty());
	// A pile needs no scan.
	EXPECT_TRUE(w.search_revealed(0, PLACE_PILE, 0, 0));
	EXPECT_FALSE(w.search_revealed(kMaxPlayers, PLACE_CHEST, 0, 0));
}

TEST(Search, EachPlayerScansOnItsOwn) {
	World w = search_world();
	act(w, P, action(RAID_OPEN, PLACE_CHEST, 0));
	steps(w, 3 * item_frames(w));
	EXPECT_TRUE(w.search_revealed(0, PLACE_CHEST, 0, 2));
	EXPECT_FALSE(w.search_revealed(1, PLACE_CHEST, 0, 0)) << "Q never opened it";
	EXPECT_EQ(refusal(act(w, Q, action(RAID_TAKE, PLACE_CHEST, 0, 0)), Q), REFUSE_UNREVEALED);
	// Q opens it too; P takes slot 1 while Q scans it: Q's reveal skips the emptied slot and starts on slot 2 afresh.
	act(w, Q, action(RAID_OPEN, PLACE_CHEST, 0));
	steps(w, item_frames(w) + 4); // Q's slot 0 revealed, slot 1 under way
	ASSERT_NE(first(act(w, P, action(RAID_TAKE, PLACE_CHEST, 0, 1)), EV_ITEM, P), nullptr);
	const std::vector<Event> ev = steps(w, item_frames(w));
	EXPECT_EQ(reveals(ev, Q), std::vector<int>{2}) << "slot 2's reveal ran a whole item_frames";
	EXPECT_FALSE(w.search_revealed(1, PLACE_CHEST, 0, 3));
}

TEST(Search, AClosedSearchKeepsWhatWasRevealedAndDropsTheItemUnderWay) {
	World w = search_world();
	act(w, P, action(RAID_OPEN, PLACE_CHEST, 0));
	steps(w, 2 * item_frames(w) + 10); // slots 0 and 1, 11 ticks into slot 2
	// A close of another place does nothing; the place's own close closes it.
	EXPECT_EQ(count(act(w, P, action(RAID_CLOSE, PLACE_CHEST, 1)), EV_SEARCH_CLOSE), 0);
	const Event *closed = first(act(w, P, action(RAID_CLOSE, PLACE_CHEST, 0)), EV_SEARCH_CLOSE, P);
	ASSERT_NE(closed, nullptr);
	EXPECT_EQ(closed->detail, SEARCH_CLOSED);
	EXPECT_TRUE(reveals(steps(w, 200), P).empty()) << "closed: no scan";
	EXPECT_TRUE(w.search_revealed(0, PLACE_CHEST, 0, 1));
	EXPECT_FALSE(w.search_revealed(0, PLACE_CHEST, 0, 2));
	// Reopened: slot 2 again from 0, a whole item_frames.
	act(w, P, action(RAID_OPEN, PLACE_CHEST, 0));
	std::vector<Event> ev = steps(w, item_frames(w) - 2);
	EXPECT_TRUE(reveals(ev, P).empty());
	EXPECT_EQ(reveals(step1(w), P), std::vector<int>{2});
	// Opening another place switches: the first closes.
	ev = act(w, P, action(RAID_OPEN, PLACE_CHEST, 1));
	ASSERT_NE(first(ev, EV_SEARCH_CLOSE, P), nullptr);
	EXPECT_EQ(first(ev, EV_SEARCH_CLOSE, P)->detail, SEARCH_SWITCH);
	EXPECT_EQ(first(ev, EV_SEARCH_OPEN, P)->value2, 1);
	EXPECT_EQ(count(act(w, P, action(RAID_OPEN, PLACE_CHEST, 1)), EV_SEARCH_OPEN), 0) << "open already: nothing";
}

TEST(Search, ACommandOrTheReachClosesIt) {
	World w = search_world();
	act(w, P, action(RAID_OPEN, PLACE_CHEST, 0));
	press(w, P, CMD_LIGHT); // on channel_interrupts: an attack
	const Event *e = first(step1(w), EV_SEARCH_CLOSE, P);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->detail, SEARCH_COMMAND);
	steps(w, 60);
	act(w, P, action(RAID_OPEN, PLACE_CHEST, 0));
	hold(w, P, 0, 1); // walk south, out of the chest's 2.5 m
	const std::vector<Event> ev = steps(w, 120);
	e = first(ev, EV_SEARCH_CLOSE, P);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->detail, SEARCH_REACH);
	EXPECT_GT(dist_xz(actor(w, P), Real(1.5), 0), w.raid_data().rules.loot_reach_m);
	EXPECT_EQ(refusal(act(w, P, action(RAID_OPEN, PLACE_CHEST, 0)), P), REFUSE_REACH);
	EXPECT_EQ(refusal(act(w, P, action(RAID_OPEN, PLACE_BODY, 0)), P), REFUSE_EMPTY) << "no body yet";
}

TEST(Search, AnEmptyPlaceScansThenShowsNothing) {
	World w = search_world();
	// Q quits with nothing: body 0, empty.
	ASSERT_TRUE(w.despawn(Q));
	step1(w);
	ASSERT_EQ(w.state().body_count, 1);
	act(w, P, action(RAID_OPEN, PLACE_BODY, 0));
	std::vector<Event> ev = steps(w, w.search_data().empty_frames - 2);
	EXPECT_TRUE(reveals(ev, P).empty());
	EXPECT_EQ(reveals(step1(w), P), std::vector<int>{-1}) << "nothing here";
	EXPECT_EQ(w.search_state().body[0][0], kSearchDone);
	EXPECT_EQ(refusal(act(w, P, action(RAID_TAKE, PLACE_BODY, 0)), P), REFUSE_EMPTY);
}

TEST(Search, SnapshotAndRestore) {
	World w = search_world();
	act(w, P, action(RAID_OPEN, PLACE_CHEST, 0));
	steps(w, 50);
	const SearchState mid = w.search_snapshot();
	const uint64_t raid_mid = w.raid_checksum();
	const RaidState raid = w.raid_snapshot();
	const State state = w.snapshot();
	steps(w, 100);
	World again = w;
	w.restore(state);
	w.raid_restore(raid);
	w.search_restore(mid);
	EXPECT_EQ(w.raid_checksum(), raid_mid);
	steps(w, 100);
	EXPECT_EQ(std::memcmp(&w.search_state(), &again.search_state(), sizeof(SearchState)), 0);
	EXPECT_EQ(w.raid_checksum(), again.raid_checksum());
}

namespace {

std::vector<int> close_ends(const std::vector<Event> &ev) {
	std::vector<int> ends;
	for (const Event &e : of_type(ev, EV_SEARCH_CLOSE)) {
		ends.push_back(e.detail);
	}
	return ends;
}

} // namespace

// The script: the chest scanned in full and two items taken, the body closed by a hit halfway and finished, the
// empty body.
SCRIPT_CHECK(Search, Script, "raid_search.json") {
	r.run_to_end();
	const std::vector<Event> &ev = r.ev;
	// A body's held slots: its worn slots, then its bag (bag slot n is held slot kWornSlots + n).
	EXPECT_EQ(reveals(ev, 0), (std::vector<int>{0, 1, 2, 0, 1, kWornSlots, kWornSlots + 1, -1}));
	EXPECT_EQ(count(ev, EV_ITEM, 0), 2);
	EXPECT_EQ(count(ev, EV_ITEM_REFUSED, 0), 2);
	EXPECT_EQ(close_ends(ev), (std::vector<int>{SEARCH_SWITCH, SEARCH_HIT, SEARCH_SWITCH, SEARCH_CLOSED}));
	EXPECT_EQ(count(ev, EV_HIT), 1);
}

// #1196: a body searched to its end, walked away from (the reach closes it) and searched again opens at once: no
// reveal, its items taken the next tick. Another player's first search of it still takes the hold.
SCRIPT_CHECK(Search, ABodyYouSearchedOpensAtOnce, "raid_search_again.json") {
	r.run_to_end();
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	EXPECT_EQ(reveals(ev, 0), (std::vector<int>{0, 1, kWornSlots, kWornSlots + 1})) << "the first search only";
	EXPECT_EQ(close_ends(ev), std::vector<int>{SEARCH_REACH});
	const std::vector<Event> opens = of_type(ev, EV_SEARCH_OPEN);
	ASSERT_EQ(opens.size(), 3u);
	EXPECT_EQ(opens[1].actor, 0);
	const Event *take = first(ev, EV_ITEM, 0);
	ASSERT_NE(take, nullptr) << "the second search's take lands";
	EXPECT_EQ(take->tick, opens[1].tick + 1) << "the tick after the open: no hold";
	EXPECT_EQ(count(ev, EV_ITEM_REFUSED, 0), 0);
	// Actor 2: refused unrevealed right after its open, slot 0 revealed a whole reveal after it.
	EXPECT_EQ(opens[2].actor, 2);
	EXPECT_EQ(refusal(ev, 2), REFUSE_UNREVEALED);
	std::vector<uint64_t> other;
	for (const Event &e : of_type(ev, EV_SEARCH_REVEAL)) {
		if (e.actor == 2) {
			other.push_back(e.tick);
		}
	}
	ASSERT_FALSE(other.empty());
	const uint64_t hold = static_cast<uint64_t>(w.search_data().frames(SEARCH_PLAYER_BODY, false));
	EXPECT_EQ(other[0], opens[2].tick + hold - 1) << "a player's body's item_frames, the open tick counting";
	EXPECT_EQ(count(ev, EV_ITEM, 2), 1);
	EXPECT_EQ(count(ev, EV_HIT), 0);
}
