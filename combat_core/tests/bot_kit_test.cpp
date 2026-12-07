// A bot's kit (#1193, bot_kit.h): raid.json's bots.kits gives a bot of each player kind real items before the first
// tick, and its body holds every one of them once it dies, worn and bagged. The replay script bot_body_kit.json plays
// the death; its checksums are verified.
#include "repo_dir.h"
#include "script_checks.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

int item(const World &w, const char *id) {
	const int d = w.raid_data().items.find(id);
	EXPECT_GE(d, 0) << id;
	return d;
}

// Two players on game/tests/levels/raid_test.json: actor 0 a person (squad 1), actor 1 a sword bot (squad 2) with its
// kit when `kit` is set. Spawned, not stepped.
World duel(bool kit, std::string &err) {
	json s = {{"level", "game/tests/levels/raid_test.json"}, {"ticks", 1}, {"inputs", json::array()}};
	json bot = {{"kind", "player"}, {"team", 2}, {"at", {0, 15, 180}}, {"bot", "easy"}};
	if (kit) {
		bot["kit"] = true;
	}
	s["spawn"] = json::array({{{"kind", "player"}, {"team", 1}, {"at", {0, 18, 0}}}, bot});
	World w;
	Script sc;
	EXPECT_TRUE(parse_script(s.dump(), sc, err)) << err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(load_script_level(w, sc, repo_dir::repo(), err)) << err;
	spawn_script(w, sc, err);
	return w;
}

// poses/raid.json with bots.kits replaced by `kits`.
std::string raid_with_kits(const json &kits) {
	json raid = json::parse(read_text(poses_path("raid.json")));
	raid["bots"]["kits"] = kits;
	return raid.dump();
}

} // namespace

// Every player kind the classes play has a kit, and each kit's items are in the slots their defs name.
TEST(BotKit, EveryClassKindHasAKit) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	for (const char *kind : {"player", "wizard", "z_archer", "z_assassin", "z_spear"}) {
		const BotKitDef *kit = w.bot_kits().find(kind);
		ASSERT_NE(kit, nullptr) << kind;
		EXPECT_GE(kit->worn[WORN_WEAPON], 0) << kind << " has a weapon";
		EXPECT_FALSE(kit->bag.empty()) << kind;
	}
	EXPECT_EQ(w.bot_kits().find("grunt"), nullptr);
}

// The kit replaces what the bot brought, brought in (unmarked) and owned by its player slot, and its armour counts.
TEST(BotKit, GivenBeforeTheFirstTick) {
	std::string err;
	World w = duel(true, err);
	ASSERT_TRUE(err.empty()) << err;
	const int slot = actor(w, 1).player_slot;
	const RaidPlayerState &p = w.raid_state().players[slot];
	const BotKitDef *kit = w.bot_kits().find("player");
	ASSERT_NE(kit, nullptr);
	for (int s = 0; s < kWornSlots; ++s) {
		EXPECT_EQ(p.worn[s].def, kit->worn[s]) << worn_slot_name(s);
		if (p.worn[s].def >= 0) {
			EXPECT_EQ(p.worn[s].flags, 0);
			EXPECT_EQ(p.worn[s].owner, slot);
		}
	}
	for (size_t b = 0; b < kit->bag.size(); ++b) {
		EXPECT_EQ(p.bag[b].def, kit->bag[b]);
	}
	EXPECT_EQ(p.bag[kit->bag.size()].def, -1);
	EXPECT_EQ(p.worn[WORN_BODY].def, item(w, "wardens_brigandine"));
	EXPECT_LT(actor(w, 1).armour_permille, 1000) << "the warden pieces count (raid_stats)";
	// The person beside it is untouched, and a second give is refused once the raid has run a tick.
	EXPECT_EQ(w.raid_state().players[actor(w, 0).player_slot].worn[WORN_BODY].def, -1);
	steps(w, 1);
	EXPECT_FALSE(w.give_bot_kit(1));
	EXPECT_NE(w.last_error().find("before the first tick"), std::string::npos) << w.last_error();
}

// Without "kit" a bot keeps its loadout (so no script from before #1193 moves), and a person is never given one.
TEST(BotKit, OptInAndBotsOnly) {
	std::string err;
	World w = duel(false, err);
	ASSERT_TRUE(err.empty()) << err;
	EXPECT_EQ(w.raid_state().players[actor(w, 1).player_slot].worn[WORN_WEAPON].def, -1);
	EXPECT_FALSE(w.give_bot_kit(0)) << "a person";
	EXPECT_NE(w.last_error().find("not a bot"), std::string::npos) << w.last_error();
	EXPECT_FALSE(w.give_bot_kit(-1));
	EXPECT_FALSE(w.give_bot_kit(kMaxActors));
	EXPECT_TRUE(w.give_bot_kit(1));
}

// A "kit" on a spawn that is no bot is refused by the script parser.
TEST(BotKit, KitOnlyOnABot) {
	Script s;
	std::string err;
	const json script = {{"spawn", json::array({{{"kind", "player"}, {"kit", true}}})}, {"ticks", 1}};
	EXPECT_FALSE(parse_script(script.dump(), s, err));
	EXPECT_NE(err.find("kit"), std::string::npos) << err;
}

// A kit naming an unknown item, a slot its item does not fit, or an unknown slot is refused at load.
TEST(BotKit, BadKitsAreRefused) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_FALSE(w.load_raid(raid_with_kits({{"player", {{"worn", {{"weapon", "no_such_item"}}}}}}), err));
	EXPECT_NE(err.find("kits.player.worn.weapon"), std::string::npos) << err;
	EXPECT_FALSE(w.load_raid(raid_with_kits({{"player", {{"worn", {{"head", "charter_sword"}}}}}}), err));
	EXPECT_NE(err.find("not worn there"), std::string::npos) << err;
	EXPECT_FALSE(w.load_raid(raid_with_kits({{"player", {{"worn", {{"hat", "iron_barbute"}}}}}}), err));
	EXPECT_FALSE(w.load_raid(raid_with_kits({{"player", {{"bag", {"no_such_item"}}}}}), err));
	EXPECT_FALSE(w.load_raid(raid_with_kits({{"player", {{"cape", json::object()}}}}), err));
	EXPECT_NE(w.bot_kits().find("player"), nullptr) << "a refused file leaves the kits as they were";
}

// Done when (#1193): a bot with N worn + M bagged items dies; its body holds N + M, each still brought in and its own.
SCRIPT_CHECK(BotKit, TheBodyScript, "bot_body_kit.json") {
	const World &w = r.w;
	const int slot = actor(w, 1).player_slot;
	int worn = 0;
	int bagged = 0;
	for (const ItemRef &ref : w.raid_state().players[slot].worn) {
		worn += ref.def >= 0;
	}
	for (const ItemRef &ref : w.raid_state().players[slot].bag) {
		bagged += ref.def >= 0;
	}
	EXPECT_EQ(worn, 6);
	EXPECT_EQ(bagged, 2);
	r.run_to_end();
	const std::vector<Event> &ev = r.ev;
	const RaidPlayerState &p = w.raid_state().players[slot];
	EXPECT_EQ(p.outcome, RAID_DIED);
	ASSERT_NE(first(ev, EV_BODY, 1), nullptr);
	int held = 0;
	for (const ItemRef &ref : p.held) {
		held += ref.def >= 0;
		if (ref.def >= 0) {
			EXPECT_EQ(ref.owner, slot);
		}
	}
	EXPECT_EQ(held, worn + bagged);
	EXPECT_EQ(p.held[WORN_HEAD].def, item(w, "iron_barbute"));
	EXPECT_EQ(p.held[kWornSlots].def, item(w, "healing_potion"));
	EXPECT_EQ(p.held[kWornSlots + 1].def, item(w, "marrow_shard"));
	for (const ItemRef &ref : p.worn) {
		EXPECT_EQ(ref.def, -1) << "nothing stays worn";
	}
}
