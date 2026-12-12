// Epic 9 Death-Only Durability Lives & direct Gold scrapping (net/durability.h):
// - Zero wear on combat or successful extraction.
// - Items start with 3 lives (T1..T3) or 4 lives (T4..T5); free starter gear (value 0) never wears.
// - Wearer elimination decrements 1 life; hitting 0 lives shatters directly into Gold scrap (not lootable).
// - Squadmate recovery preserves decremented lives without adding extraction wear.
// - Direct Gold scrapping replaces legacy repair decay.
#include "net/account.h"
#include "net/durability.h"
#include "net/market.h"
#include "net/raid_log_file.h"
#include "net/roster_players.h"
#include "net/saves.h"

#include "combat/raid.h"
#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

constexpr int64_t kStart = 1794524400; // 2026-11-12T23:00:00Z

struct Durability : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() /
				("combat_durability_test_" + std::to_string(getpid()) + "_" +
						::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		ASSERT_TRUE(rules.account.durability.loaded);
		store = std::make_unique<FileSaveStore>((dir / "saves").string(), rules, [] { return kStart; });
		ASSERT_TRUE(store->set_market((dir / "state" / "market.json").string(), err)) << err;
	}
	void TearDown() override { fs::remove_all(dir); }
	json read(const std::string &name) const {
		return json::parse(std::ifstream(dir / "saves" / (name + ".json")), nullptr, false);
	}
	void write(const std::string &name, const json &save) const {
		std::ofstream(dir / "saves" / (name + ".json")) << save.dump();
	}
	std::string op(const std::string &name, const std::string &what, const json &args) {
		return store->account(name, read(name)["rev"].get<uint64_t>(), ++rid, AccountOp{what, args.dump()});
	}
	uint32_t slot(const std::string &worn) const {
		const SaveField &f = rules.fields[rules.kit];
		return static_cast<uint32_t>(std::find(f.worn.begin(), f.worn.end(), worn) - f.worn.begin());
	}
	void make(const std::string &name, const json &sword_dur) {
		store->open(name);
		json save = read(name);
		save["gold"] = 10000;
		save["level"] = 10;
		save["verified_raider"] = 1;
		save["kit"]["worn"]["weapon"] = json{{"id", "arming_sword"}, {"fir", false}};
		if (!sword_dur.is_null()) {
			save["kit"]["worn"]["weapon"]["dur"] = sword_dur;
		}
		save["kit"]["worn"]["head"] = json{{"id", "ringmail_coif"}, {"fir", false}};
		save["kit"]["bag"] = json::array({json{{"id", "leather_cap"}, {"fir", false}}});
		write(name, save);
		store->open(name);
	}
	void raid(const std::string &name, uint32_t raid_id, const std::string &outcome,
			const std::vector<std::pair<std::string, json>> &home) {
		SavedKit kit;
		std::string err;
		ASSERT_TRUE(store->escrow(name, raid_id, kit, err)) << err;
		std::vector<HomeItem> items;
		uint32_t bag = 0;
		for (const auto &[where, item] : home) {
			const uint32_t at = where == "bag" ? static_cast<uint32_t>(combat::kWornSlots) + bag++ : slot(where);
			items.push_back({at, {item["id"].get<std::string>(), item.value("fir", false), 1, item.value("uid", 0u)}});
		}
		SettledXp xp;
		ASSERT_TRUE(store->settle(raid_id, ResultLine{name, outcome, 600, items, 0, "", {}}, xp, err)) << err;
	}

	void recover_sword(bool extractor_first, json home, int expected) {
		make("ana", json::array({3, 3}));
		make("bea", json());
		make("cy", json());
		const auto uid = read("ana")["kit"]["worn"]["weapon"]["uid"].get<uint32_t>();
		SavedKit kit;
		std::string err;
		for (const char *name : {"ana", "bea", "cy"}) {
			ASSERT_TRUE(store->escrow(name, 7, kit, err)) << err;
		}
		// Only Ana brought this UID into the raid. Cy carries it out in the bag.
		home["uid"] = uid;
		home["item"] = "arming_sword";
		home["slot"] = combat::kWornSlots;
		const json result{{"name", "cy"}, {"outcome", "extracted"}, {"tick", 600}, {"home", json::array({home})}};
		ResultLine extracted;
		ASSERT_TRUE(read_result_line(result.dump(), extracted));
		SettledXp xp;
		if (extractor_first) {
			ASSERT_TRUE(store->settle(7, extracted, xp, err)) << err;
		}
		for (const char *name : {"ana", "bea"}) {
			ASSERT_TRUE(store->settle(7, ResultLine{name, "died", 500, {}, 0, "", {}}, xp, err)) << err;
		}
		if (!extractor_first) {
			ASSERT_TRUE(store->settle(7, extracted, xp, err)) << err;
		}
		EXPECT_EQ(read("ana")["last_raid"]["lost_dur"][std::to_string(uid)], json::array({2, 3}));
		const json sword = read("cy")["stash"][0];
		ASSERT_EQ(sword["uid"], uid);
		EXPECT_EQ(sword["dur"], json::array({expected, 3}));
		EXPECT_EQ(sword["lives_remaining"], expected);
		EXPECT_EQ(sword["max_lives"], 3);
	}

	void start_world(int count, int lives, const json &bag = json::array());
	void act(int player, combat::RaidAction action, int ticks);
	void extract_and_settle(int survivor);
	std::unique_ptr<combat::World> world;
	Roster roster;
	fs::path dir;
	SaveRules rules;
	uint32_t rid = 0;
	std::unique_ptr<FileSaveStore> store;
};

TEST_F(Durability, ExtractionTakesZeroLivesWhileDeathDropsOneOrShatters) {
	make("ana", json::array({3, 3}));
	const json kit = read("ana")["kit"];
	raid("ana", 1, "extracted", {{"weapon", kit["worn"]["weapon"]}, {"head", kit["worn"]["head"]}, {"bag", kit["bag"][0]}});
	const json after_extract = read("ana");
	EXPECT_EQ(after_extract["kit"]["worn"]["weapon"]["dur"], json::array({3, 3})) << "0 wear on extract";
	EXPECT_FALSE(after_extract["stash"][0].contains("dur")) << "bag item takes 0 wear";
	EXPECT_FALSE(wears(rules.account.durability, "weapon", 0)) << "free starter never wears";

	// On death with 1 life remaining -> shatters into Gold scrap instead of dropping with lives > 0.
	make("bea", json::array({1, 3}));
	const json bea_sword = read("bea")["kit"]["worn"]["weapon"];
	const int64_t expected_shatter = (rules.account.items.at("arming_sword").value * 50) / 100;
	raid("bea", 2, "died", {});
	const json after_death = read("bea");
	EXPECT_EQ(after_death["last_raid"]["lost_dur"][std::to_string(bea_sword["uid"].get<uint32_t>())], json::array({0, 3}));
	EXPECT_EQ(after_death["last_raid"]["shatter_gold"], expected_shatter);
	EXPECT_EQ(after_death["gold"], 10000 + expected_shatter);
}

TEST_F(Durability, DirectGoldScrappingReplacesLegacyRepairDecay) {
	make("ana", json::array({2, 3}));
	EXPECT_EQ(op("ana", "repair", {{"vendor", "garran_flint"}, {"from", "worn:weapon"}}),
			"Gear has no repair decay — scrap unwanted gear for Gold.");
	const int64_t value = rules.account.items.at("arming_sword").value;
	const int64_t expected_scrap = scrap_gold_value(value, 2, 3, 1);
	ASSERT_EQ(op("ana", "scrap", {{"from", "worn:weapon"}}), "");
	const json ana = read("ana");
	EXPECT_TRUE(ana["kit"]["worn"]["weapon"].is_null());
	EXPECT_EQ(ana["gold"], 10000 + expected_scrap);
}

TEST_F(Durability, AShatteredWornItemRefusesTheReady) {
	make("ana", json::array({0, 3}));
	EXPECT_EQ(store->ready_refusal("ana"), "Arming sword is shattered (0 lives): scrap or replace it.");
	ASSERT_EQ(op("ana", "scrap", {{"from", "worn:weapon"}}), "");
	EXPECT_EQ(store->ready_refusal("ana"), "");
}

TEST_F(Durability, AListedItemPreservesLivesAcrossMarket) {
	make("ana", json());
	make("bea", json());
	json ana = read("ana");
	ana["stash"] = json::array({json{{"id", "arming_sword"}, {"fir", true}, {"extracted", true}, {"dur", json::array({2, 3})}}});
	write("ana", ana);
	store->open("ana");
	ASSERT_EQ(op("ana", "market_list", {{"from", "stash:0"}, {"price", 200}}), "");
	const uint64_t id = store->market()->listings.back().id;
	ASSERT_EQ(op("bea", "market_buy", {{"listing", id}, {"count", 1}, {"price_seen", 200}}), "");
	ASSERT_EQ(op("bea", "market_claim", json::object()), "");
	EXPECT_EQ(read("bea")["stash"][0]["dur"], json::array({2, 3}));
	EXPECT_TRUE(store->market()->durability.empty());
}

TEST_F(Durability, AnItemTakenFromFallenPlayerReflectsDeathLifeLoss) {
	make("ana", json::array({3, 3}));
	make("bea", json());
	const json sword = read("ana")["kit"]["worn"]["weapon"];
	SavedKit kit;
	std::string err;
	ASSERT_TRUE(store->escrow("ana", 7, kit, err)) << err;
	SettledXp xp;
	ASSERT_TRUE(store->settle(7, ResultLine{"ana", "died", 600, {}, 0, "", {}}, xp, err)) << err;
	EXPECT_EQ(read("ana")["last_raid"]["lost_dur"][std::to_string(sword["uid"].get<uint32_t>())], json::array({2, 3}));
	raid("bea", 7, "extracted", {{"weapon", sword}});
	EXPECT_EQ(read("bea")["kit"]["worn"]["weapon"]["dur"], json::array({2, 3})) << "keeps ana's post-death lives";
}

TEST_F(Durability, SecondWearerDeathCountsOnce) {
	recover_sword(false, {{"lives_remaining", 1}, {"max_lives", 3}}, 1);
}

TEST_F(Durability, SecondWearerDeathCountsOnceWhenExtractorSettlesFirst) {
	recover_sword(true, {{"lives_remaining", 1}, {"max_lives", 3}}, 1);
}

TEST_F(Durability, ASecondCarrierWhoNeverEquippedTheItemCostsNoLife) {
	recover_sword(false, {{"lives_remaining", 2}, {"max_lives", 3}}, 2);
}

TEST_F(Durability, HigherRaidCountCannotRestoreALostLife) {
	recover_sword(false, {{"lives_remaining", 3}, {"max_lives", 3}}, 2);
}

TEST_F(Durability, MissingRemainingLivesDoesNotShatterTheItem) {
	recover_sword(false, {{"max_lives", 3}}, 2);
}

void Durability::start_world(int count, int lives, const json &bag) {
	using namespace combat;
	world = std::make_unique<World>();
	std::string err, level;
	ASSERT_TRUE(load_pose_dir(*world, repo_dir::poses(), err)) << err;
	ASSERT_TRUE(read_text_file(repo_dir::repo() + "/netcode/tests/fixtures/levels/raid_test.json", level, err)) << err;
	ASSERT_TRUE(world->load_arena(level, err)) << err;
	const auto &slots = rules.fields[rules.kit].worn;
	json players = json::array();
	const char *names[] = {"ana", "bea", "cy"};
	for (int i = 0; i < count; ++i) {
		const char *name = names[i];
		make(name, json::array({i == 0 ? lives : 3, 3}));
		// The save-only fixture puts a cap in the safe slot. A real raid rejects armour there.
		json save = read(name);
		save["kit"]["bag"] = i == 0 ? bag : json::array();
		write(name, save);
		SavedKit kit;
		ASSERT_TRUE(store->escrow(name, 7, kit, err)) << err;
		// Stand beside seam 0, within loot reach of the previous wearer.
		players.push_back({{"name", name}, {"ticket", players.size() + 1u}, {"team", 1},
				{"at", {static_cast<int>(players.size()) - 1, -16, 0}}, {"loadout", roster_loadout(kit, slots)}});
	}
	ASSERT_TRUE(read_roster_players(players, *world, roster, err)) << err;
	for (int i = 0; i < count; ++i) {
		const auto &p = roster.players[i];
		ASSERT_EQ(world->spawn(p.kind, p.team, p.loadout, p.spot), i) << world->last_error();
	}
	ASSERT_TRUE(world->step());
}

void Durability::act(int player, combat::RaidAction action, int ticks) {
	ASSERT_TRUE(world->push_raid_action(world->tick() + 1, player, action));
	for (int t = 0; t < ticks; ++t) {
		ASSERT_TRUE(world->step()) << world->last_error();
	}
}

void Durability::extract_and_settle(int survivor) {
	using namespace combat;
	std::string err;
	const auto &raid = world->raid_state();
	const auto &seam = world->raid_data().rules.seam;
	ASSERT_EQ(seam.charge_ticks, 0);
	ASSERT_NO_FATAL_FAILURE(act(survivor, {RAID_TEAR, PLACE_NONE, 0, -1, 0}, seam.channel_ticks));
	ASSERT_EQ(raid.players[survivor].outcome, RAID_EXTRACTED);
	for (int i = 0; i <= survivor; ++i) {
		RaidFact fact;
		fact.player = i;
		fact.name = roster.players[i].name;
		fact.result.outcome = raid.players[i].outcome;
		if (i != survivor) fact.scrap_gold = raid.players[i].scrap_gold;
		fact.result.tick = raid.players[i].outcome_tick;
		ASSERT_TRUE(world->raid_result(i, fact.result.home));
		fact.xp = world->xp_result(i);
		fact.run_through = world->run_through(i);
		const auto line = raid_result_line(raid_result_json(*world, fact));
		ResultLine result;
		ASSERT_TRUE(read_result_line(printed_result(line).dump(), result));
		ASSERT_EQ(result.scrap_gold, fact.scrap_gold);
		SettledXp xp;
		ASSERT_TRUE(store->settle(7, result, xp, err)) << err;
	}
}

TEST(DurabilityLog, RefusesMalformedScrapInsteadOfEstimatingFromEscrow) {
	ResultLine result;
	for (const json &value : json::array({-1, 1.5, 2147483648LL, "10", nullptr})) {
		EXPECT_FALSE(read_result_line(json{{"name", "ana"}, {"outcome", "died"}, {"scrap_gold", value}}.dump(), result));
	}
}

TEST_F(Durability, PackedLastLifeSurvivesDeathAndRecovery) {
	using namespace combat;
	ASSERT_NO_FATAL_FAILURE(start_world(2, 1));
	const auto &owner = world->raid_state().players[0];
	const auto uid = owner.worn[WORN_WEAPON].uid;
	ASSERT_NE(uid, 0u);
	ASSERT_EQ(owner.worn[WORN_WEAPON].lives_remaining, 1);
	ASSERT_NO_FATAL_FAILURE(act(0, {RAID_UNEQUIP, PLACE_WORN, WORN_WEAPON}, 1));
	ASSERT_EQ(owner.bag[1].uid, uid);
	ASSERT_TRUE(world->despawn(0));
	ASSERT_EQ(owner.outcome, RAID_DIED);
	ASSERT_EQ(owner.scrap_gold, 0);
	ASSERT_NO_FATAL_FAILURE(act(1, {RAID_OPEN, PLACE_BODY, 0}, 400));
	ASSERT_NO_FATAL_FAILURE(act(1, {RAID_TAKE, PLACE_BODY, 0, kWornSlots + 1}, 1));
	ASSERT_EQ(world->raid_state().players[1].bag[1].uid, uid);
	ASSERT_NO_FATAL_FAILURE(extract_and_settle(1));
	const json recovered = read("bea")["stash"][0];
	ASSERT_EQ(recovered["uid"], uid);
	EXPECT_EQ(recovered["dur"], json::array({1, 3}));
	const json save = read("ana");
	EXPECT_EQ(save["last_raid"].value("shatter_gold", 0), 0);
	EXPECT_EQ(save["gold"], 10000);
}

TEST_F(Durability, EquippedLastLifeFromBagPaysSimulationScrapOnce) {
	using namespace combat;
	const json spare{{"id", "arming_sword"}, {"fir", false}, {"dur", {1, 3}}};
	ASSERT_NO_FATAL_FAILURE(start_world(2, 3, json::array({nullptr, spare})));
	const auto &owner = world->raid_state().players[0];
	const auto uid = owner.bag[1].uid;
	ASSERT_NE(uid, 0u);
	ASSERT_EQ(owner.bag[1].lives_remaining, 1);
	ASSERT_NO_FATAL_FAILURE(act(0, {RAID_EQUIP, PLACE_BAG, 1}, 1));
	ASSERT_EQ(owner.worn[WORN_WEAPON].uid, uid);
	ASSERT_TRUE(world->despawn(0));
	ASSERT_EQ(owner.outcome, RAID_DIED);
	ASSERT_EQ(owner.held[WORN_WEAPON].def, -1);
	const int scrap = owner.scrap_gold;
	ASSERT_GT(scrap, 0);
	ASSERT_NO_FATAL_FAILURE(extract_and_settle(1));
	const json save = read("ana");
	EXPECT_EQ(save["last_raid"]["shatter_gold"], scrap);
	EXPECT_EQ(save["gold"], 10000 + scrap);
	const json survivor = read("bea");
	EXPECT_FALSE(survivor["last_raid"].contains("shatter_gold"));
	int64_t expected_gold = 10000;
	for (const auto &reward : survivor["last_raid"].value("contracts", json::array())) {
		expected_gold += reward.at("gold").get<int64_t>();
	}
	EXPECT_EQ(survivor["gold"], expected_gold);
}

// #80. Follow one UID from the lobby through both bodies, the portal and the next raid's kit.
TEST_F(Durability, TwoDeathsThroughRaidLogAndNextEscrow) {
	using namespace combat;
	ASSERT_NO_FATAL_FAILURE(start_world(3, 3));
	std::string err;
	const auto &raid = world->raid_state();
	const auto uid = raid.players[0].worn[WORN_WEAPON].uid;
	ASSERT_NE(uid, 0u);
	ASSERT_EQ(raid.players[0].worn[WORN_WEAPON].lives_remaining, 3);
	for (int owner = 0; owner < 2; ++owner) {
		// A raid departure applies death wear and leaves a lootable body immediately.
		ASSERT_TRUE(world->despawn(owner));
		ASSERT_EQ(raid.players[owner].outcome, RAID_DIED);
		const int next = owner + 1;
		ASSERT_NO_FATAL_FAILURE(act(next, {RAID_OPEN, PLACE_BODY, owner}, 400));
		ASSERT_NO_FATAL_FAILURE(act(next, {RAID_TAKE, PLACE_BODY, owner, WORN_WEAPON}, 1));
		const auto &receiver = raid.players[next];
		ASSERT_EQ(receiver.bag[1].uid, uid);
		ASSERT_NO_FATAL_FAILURE(act(next, {RAID_EQUIP, PLACE_BAG, 1}, 1));
		ASSERT_EQ(receiver.worn[WORN_WEAPON].uid, uid);
		ASSERT_EQ(receiver.worn[WORN_WEAPON].lives_remaining, 2 - owner);
	}
	ASSERT_NO_FATAL_FAILURE(extract_and_settle(2));
	const json recovered = read("cy")["kit"]["worn"]["weapon"];
	ASSERT_EQ(recovered["uid"], uid);
	EXPECT_EQ(recovered["dur"], json::array({1, 3}));
	SavedKit next;
	ASSERT_TRUE(store->escrow("cy", 8, next, err)) << err;
	const auto &weapon = next.worn.at(slot("weapon"));
	ASSERT_TRUE(weapon);
	EXPECT_EQ(weapon->uid, uid);
	EXPECT_EQ(weapon->lives_remaining, 1);
	EXPECT_EQ(weapon->max_lives, 3);
}

} // namespace
} // namespace net
