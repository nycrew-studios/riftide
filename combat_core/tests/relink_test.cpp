// Reloading data into a live world (#145, #146): ids the State holds keep
// meaning the same moves, reactions and kinds after a relink, and a world whose
// data does not link stops instead of ticking empty.
#include "test_util.h"

#include <cstring>
#include <map>
#include <set>

using namespace combat;
using namespace combat::test;

namespace {

json move_file(const std::string &name) {
	return json::parse(read_text(poses_path("moves/" + name + ".json")));
}

// What the live state refers to, by name.
struct Named {
	std::string kind;
	std::string move;
	int move_frame = 0;
	std::map<std::string, int> cooldowns;
	std::set<std::string> start_allowed;
	std::string reaction;
};

Named named(const World &w, int a) {
	const GameData &d = w.data();
	const ActorState &s = actor(w, a);
	Named n;
	n.kind = d.kinds[s.kind].name;
	n.move = s.move >= 0 ? d.moves[s.move].name : "";
	n.move_frame = s.move_frame;
	for (size_t m = 0; m < d.moves.size(); ++m) {
		if (s.cooldown[m] > 0) {
			n.cooldowns[d.moves[m].name] = s.cooldown[m];
		}
		if (start_allowed(s) & move_bit(m)) {
			n.start_allowed.insert(d.moves[m].name);
		}
	}
	n.reaction = s.react_phase != RP_NONE ? d.reactions.reactions[s.reaction].name : "";
	return n;
}

} // namespace

TEST(Relink, FirstLinkSortsByName) {
	World w = make_world();
	const GameData &d = w.data();
	for (size_t i = 1; i < d.moves.size(); ++i) {
		EXPECT_LT(d.moves[i - 1].name, d.moves[i].name);
	}
	for (size_t i = 1; i < d.reactions.reactions.size(); ++i) {
		EXPECT_LT(d.reactions.reactions[i - 1].name, d.reactions.reactions[i].name);
	}
	for (size_t i = 1; i < d.kinds.size(); ++i) {
		EXPECT_LT(d.kinds[i - 1].name, d.kinds[i].name);
	}
	ASSERT_EQ(d.move_ids.size(), d.moves.size());
	for (size_t i = 0; i < d.moves.size(); ++i) {
		EXPECT_EQ(d.move_ids[i], d.moves[i].name);
	}
}

TEST(Relink, ReloadMidFightKeepsLiveStateByName) {
	World w = make_world();
	face_off(w, 2);
	press(w, P, CMD_SKILL_Q); // gap_closer (Q since #2062): a cooldown, and start_allowed bits
	steps(w, 3);
	force(w, D, "knockdown");
	step1(w);
	const Named player = named(w, P);
	const Named dummy = named(w, D);
	ASSERT_EQ(player.move, "gap_closer");
	ASSERT_FALSE(player.cooldowns.empty());
	ASSERT_FALSE(player.start_allowed.empty());
	ASSERT_EQ(dummy.reaction, "knockdown");
	const size_t moves_before = w.data().moves.size();

	// A new move whose name sorts first, a changed move, and fresh reaction and
	// actor tables (replaced whole, same names).
	std::string err;
	ASSERT_TRUE(w.load_moves(probe_move("aaa_slash", "flinch", 0).dump(), err)) << err;
	json gap = move_file("gap_closer");
	gap["damage"] = 77;
	ASSERT_TRUE(w.load_moves(gap.dump(), err)) << err;
	ASSERT_TRUE(w.load_reactions(read_text(poses_path("reactions.json")), err)) << err;
	ASSERT_TRUE(w.load_actors(read_text(poses_path("actors.json")), err)) << err;
	ASSERT_FALSE(w.data().linked);

	ASSERT_TRUE(w.step()) << w.last_error(); // relinks
	ASSERT_TRUE(w.data().linked);
	EXPECT_EQ(w.data().moves.size(), moves_before + 1);
	EXPECT_EQ(move_id(w, "aaa_slash"), static_cast<int>(moves_before)) << "a new name takes the next id";
	EXPECT_EQ(move_def(w, "gap_closer").damage, 77) << "the changed move is in effect";

	const Named p2 = named(w, P);
	const Named d2 = named(w, D);
	EXPECT_EQ(p2.kind, player.kind);
	EXPECT_EQ(p2.move, "gap_closer");
	EXPECT_EQ(p2.move_frame, player.move_frame + 1);
	EXPECT_EQ(p2.start_allowed, player.start_allowed);
	ASSERT_EQ(p2.cooldowns.size(), player.cooldowns.size());
	for (const auto &[name, frames] : player.cooldowns) {
		ASSERT_TRUE(p2.cooldowns.count(name)) << name;
		EXPECT_EQ(p2.cooldowns.at(name), frames - 1) << name;
	}
	EXPECT_EQ(d2.kind, dummy.kind);
	EXPECT_EQ(d2.reaction, "knockdown");
	// Cancel masks and command bindings resolve to the same moves too.
	for (const CancelDef &c : move_def(w, "light_1").cancel) {
		for (const std::string &n : c.into_names) {
			EXPECT_TRUE(c.into_mask & move_bit(move_id(w, n.c_str()))) << n;
		}
	}
	EXPECT_EQ(w.data().kinds[actor(w, P).kind].commands[CMD_SKILL_Q].moves.at(0), move_id(w, "gap_closer"));
}

TEST(Relink, RemovingANameThatHasAnIdFails) {
	World w = make_world();
	json reactions = json::parse(read_text(poses_path("reactions.json")));
	reactions["reactions"].erase("launch");
	std::string err;
	ASSERT_TRUE(w.load_reactions(reactions.dump(), err)) << err;
	EXPECT_FALSE(w.ensure_linked(err));
	EXPECT_NE(err.find("reaction \"launch\" was removed"), std::string::npos) << err;
}

// #146: bad data stops the world; nothing ticks and no input is lost.
TEST(Relink, StepWhileUnlinkedKeepsTheTickAndTheInputs) {
	World w = make_world();
	steps(w, 5);
	const uint64_t tick = w.tick();
	const uint64_t sum = w.checksum();
	press(w, P, CMD_LIGHT); // for tick 6

	json bad = move_file("light_1");
	bad["cancel"] = json::array({json{{"frames", {10, 20}}, {"into", {"no_such_move"}}}});
	std::string err;
	ASSERT_TRUE(w.load_moves(bad.dump(), err)) << err; // names resolve at link time
	for (int i = 0; i < 3; ++i) {
		EXPECT_FALSE(w.step());
	}
	EXPECT_EQ(w.tick(), tick);
	EXPECT_EQ(w.checksum(), sum);
	EXPECT_TRUE(w.drain_events().empty());
	EXPECT_NE(w.last_error().find("unknown move \"no_such_move\""), std::string::npos) << w.last_error();

	ASSERT_TRUE(w.load_moves(move_file("light_1").dump(), err)) << err;
	ASSERT_TRUE(w.step()) << w.last_error();
	EXPECT_EQ(w.tick(), tick + 1);
	EXPECT_EQ(actor(w, P).move, move_id(w, "light_1")) << "the press queued while unlinked starts the move";
}

TEST(Relink, EmptyWorldTicksWithoutData) {
	World w;
	EXPECT_TRUE(w.step());
	EXPECT_EQ(w.tick(), 1u);
}
