// Squad recovery (docs/specs/0025-squad-equipment-return.md §2; the return system was rejected 2026-12-12, so this is
// the intended behaviour): pins what the save store does when a squadmate carries a fallen owner's item out. Two cases:
// - one death: the carrier gets the owner's item with the same uid, one life lost, Market-ineligible, and no save
//   holds a second item with that uid (SPEC-0025 F6);
// - a second wearer's death in the same raid (SPEC-0025 bug R1): the sim reports 1 life left, the settle restores
//   the owner's recorded loss (2 lives). TODO(#80): the settle should keep the sim's 1 life.
#include "net/saves.h"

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
constexpr uint32_t kRaid = 7;

// How many item objects with this uid the saves directory holds, anywhere in each save.
size_t copies(const json &v, uint32_t uid) {
	size_t n = 0;
	if (v.is_object()) {
		const auto it = v.find("uid");
		if (it != v.end() && it->is_number_unsigned() && it->get<uint64_t>() == uid && v.contains("id")) {
			++n;
		}
		for (const auto &[key, child] : v.items()) {
			n += copies(child, uid);
		}
	} else if (v.is_array()) {
		for (const json &child : v) {
			n += copies(child, uid);
		}
	}
	return n;
}

struct SquadRecovery : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() /
				("combat_squad_recovery_test_" + std::to_string(getpid()) + "_" +
						::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		store = std::make_unique<FileSaveStore>((dir / "saves").string(), rules, [] { return kStart; });
	}
	void TearDown() override { fs::remove_all(dir); }
	json read(const std::string &name) const {
		return json::parse(std::ifstream(dir / "saves" / (name + ".json")), nullptr, false);
	}
	void write(const std::string &name, const json &save) const {
		std::ofstream(dir / "saves" / (name + ".json")) << save.dump();
	}
	uint32_t weapon_slot() const {
		const SaveField &f = rules.fields[rules.kit];
		return static_cast<uint32_t>(std::find(f.worn.begin(), f.worn.end(), "weapon") - f.worn.begin());
	}
	// A save whose worn weapon is an Arming sword with `dur` ([lives, max]), or no weapon when dur is null.
	void make(const std::string &name, const json &dur) {
		store->open(name);
		json save = read(name);
		save["kit"]["worn"]["weapon"] = nullptr;
		if (!dur.is_null()) {
			save["kit"]["worn"]["weapon"] = json{{"id", "arming_sword"}, {"fir", false}, {"dur", dur}};
		}
		write(name, save);
		store->open(name);
	}
	void escrow(const std::string &name) {
		SavedKit kit;
		std::string err;
		ASSERT_TRUE(store->escrow(name, kRaid, kit, err)) << err;
	}
	void settle(const std::string &name, const std::string &outcome, std::vector<HomeItem> home) {
		SettledXp xp;
		std::string err;
		ASSERT_TRUE(store->settle(kRaid, ResultLine{name, outcome, 600, std::move(home), 0, "", {}}, xp, err)) << err;
	}
	// The owner's sword as the sim reports it in a carrier's result line: brought in by another slot, so not found
	// in raid and not Extracted (items.cpp raid_take), with the lives the sim counted.
	HomeItem carried(uint32_t uid, uint8_t lives) const {
		SavedItem item{"arming_sword", false, 1, uid};
		item.max_lives = 3;
		item.lives_remaining = lives;
		item.has_extracted = true;
		item.extracted = false;
		return HomeItem{weapon_slot(), item};
	}
	size_t copies_in_saves(uint32_t uid) const {
		size_t n = 0;
		for (const std::string name : {"ana", "bea", "cy"}) {
			if (fs::exists(dir / "saves" / (name + ".json"))) {
				n += copies(read(name), uid);
			}
		}
		return n;
	}

	fs::path dir;
	SaveRules rules;
	std::unique_ptr<FileSaveStore> store;
};

TEST_F(SquadRecovery, CarrierGetsTheOwnersItemWithOneDeathLoss) {
	make("ana", json::array({3, 3}));
	make("bea", json());
	const uint32_t uid = read("ana")["kit"]["worn"]["weapon"]["uid"].get<uint32_t>();
	escrow("ana");
	escrow("bea");
	settle("ana", "died", {}); // the owner settles first: its result goes out on its death tick (raid_host.cpp)
	settle("bea", "extracted", {carried(uid, 2)});

	const json bea = read("bea");
	const json &sword = bea["kit"]["worn"]["weapon"];
	ASSERT_TRUE(sword.is_object());
	EXPECT_EQ(sword["uid"], uid) << "same item identity";
	EXPECT_EQ(sword["dur"], json::array({2, 3})) << "one life lost, once";
	EXPECT_EQ(sword.value("extracted", true), false) << "brought gear stays off the Market";
	EXPECT_FALSE(sword.contains("recovered_from")) << "no owner link: a hand-back is up to the players";
	EXPECT_TRUE(read("ana")["kit"]["worn"]["weapon"].is_null()) << "the owner no longer holds it";
	EXPECT_EQ(copies_in_saves(uid), 1u) << "no extra item";
}

TEST_F(SquadRecovery, SecondWearerDeathIsNotCountedToday) {
	make("ana", json::array({3, 3}));
	make("bea", json());
	make("cy", json());
	const uint32_t uid = read("ana")["kit"]["worn"]["weapon"]["uid"].get<uint32_t>();
	escrow("ana");
	escrow("bea");
	escrow("cy");
	settle("ana", "died", {}); // Ana dies wearing it: 3 -> 2
	settle("bea", "died", {}); // Bea equips it and dies: the sim takes 2 -> 1; Bea's escrow never held it
	settle("cy", "extracted", {carried(uid, 1)}); // Cy carries it out: the sim reports 1 life

	const json cy = read("cy");
	const json &sword = cy["kit"]["worn"]["weapon"];
	ASSERT_TRUE(sword.is_object());
	EXPECT_EQ(sword["uid"], uid);
	// TODO(#80): expect [1, 3]. Today the settle reads Ana's last_raid.lost_dur and restores a life.
	EXPECT_EQ(sword["dur"], json::array({2, 3}));
	EXPECT_EQ(copies_in_saves(uid), 1u);
}

} // namespace
} // namespace net
