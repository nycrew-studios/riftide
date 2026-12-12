// The recording writer (#854): a committed raid script, played, recorded and parsed again replays to the checksums
// it was recorded with, and the written text carries every entry the world applied.
#include "combat/recording.h"

#include "repo_dir.h"
#include "test_util.h"

#include <algorithm>

namespace combat::test {
namespace {

// A script's inputs as the writer takes them: every field filled, an entry without "move", "yaw" or "pitch"
// keeping the actor's last (apply_script_tick).
std::vector<RecordingInput> inputs_of(const Script &s) {
	std::vector<RecordingInput> out;
	RecordingInput last[kMaxActors];
	for (const ScriptEntry &e : s.entries) {
		RecordingInput &r = last[e.actor];
		r.tick = e.tick;
		r.actor = e.actor;
		r.commands = e.commands;
		r.has_raid_action = false;
		if (e.has_move) {
			r.move_x = e.move_x;
			r.move_z = e.move_z;
		}
		if (e.has_yaw) {
			r.yaw = e.yaw;
		}
		if (e.has_pitch) {
			r.pitch = e.pitch;
		}
		r.has_aim_yaw = e.has_aim_yaw; // #1067: none means the yaw, so it is never kept from the last entry
		r.aim_yaw = e.aim_yaw;
		out.push_back(r);
	}
	// A raid action rides on its actor's current continuous input (move/yaw/pitch at that tick), not zeroes.
	for (const ScriptRaidEntry &a : s.raid) {
		RecordingInput r;
		r.tick = a.tick;
		r.actor = a.actor;
		for (const ScriptEntry &e : s.entries) {
			if (e.actor != a.actor || e.tick > a.tick) {
				continue;
			}
			if (e.has_move) {
				r.move_x = e.move_x;
				r.move_z = e.move_z;
			}
			if (e.has_yaw) {
				r.yaw = e.yaw;
			}
			if (e.has_pitch) {
				r.pitch = e.pitch;
			}
		}
		r.has_raid_action = true;
		r.raid_action = a.action;
		out.push_back(r);
	}
	return out;
}

bool recording_of(const World &w, const Script &s, Recording &rec, std::string &err) {
	rec.title = "recording_test";
	rec.seed = s.seed;
	rec.level = s.level;
	for (size_t i = 0; i < s.spawn.size(); ++i) {
		RecordingPlayer p;
		p.team = std::max(s.spawn_team[i], 1); // the host's teams start at 1
		if (!resolve_script_loadout(w, s.spawn_loadout[i], p.loadout, err)) {
			return false;
		}
		p.spot = s.spawn_at[i];
		rec.players.push_back(p);
	}
	rec.inputs = inputs_of(s);
	const auto &kinds = w.data().kinds;
	for (const ScriptWorldEntry &e : s.world) {
		RecordingWorld r{e.tick, e.cmd.type, -1, e.cmd.spawn, e.cmd.actor};
		for (size_t k = 0; k < kinds.size(); ++k) {
			if (kinds[k].name == e.cmd.spawn.kind) {
				r.kind = static_cast<int>(k);
			}
		}
		rec.world.push_back(r);
	}
	return true;
}

// The script played to its end in a fresh world.
World played(const Script &s) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(load_script_level(w, s, repo_dir::repo(), err)) << err;
	EXPECT_TRUE(run_script(w, s, err)) << err;
	return w;
}

} // namespace

// raid_down_monster.json stands in for raid_down_revive.json since #1056: a recording carries neither a script's
// tuning nor a spawn's worn items, and the down scripts now down their player with a (tuned) worn blade.
TEST(Recording, ARecordedRaidReplaysToItsChecksums) {
	for (const char *name : {"raid_down_monster.json", "raid_seam.json", "raid_quit.json", "raid_equip.json",
				 "raid_loot.json", "raid_die.json", "net_raid_20.json"}) {
		SCOPED_TRACE(name);
		const Script original = load_script(name);
		const World w = played(original);
		Recording rec;
		std::string err;
		ASSERT_TRUE(recording_of(w, original, rec, err)) << err;
		std::string text;
		ASSERT_TRUE(write_recording(w, rec, text, err)) << err;

		Script back;
		ASSERT_TRUE(parse_script(text, back, err)) << err;
		EXPECT_EQ(back.ticks, w.tick());
		EXPECT_EQ(back.expect_checksum, checksum_hex(w.checksum()));
		EXPECT_EQ(back.expect_raid_checksum, checksum_hex(w.raid_checksum()));
		EXPECT_EQ(back.entries.size(), original.entries.size() + original.raid.size())
				<< "a raid action rides on its actor's input, as the host applies it";
		EXPECT_EQ(back.raid.size(), original.raid.size());
		EXPECT_EQ(back.world.size(), original.world.size());
		const World again = played(back);
		EXPECT_TRUE(verify_script_checksums(again, back, err)) << err;
		EXPECT_EQ(again.checksum(), w.checksum());
		EXPECT_EQ(again.raid_checksum(), w.raid_checksum());
	}
}

// #1067: an input's aim yaw is written as "aim_yaw" and parsed back; an input without one writes none.
TEST(Recording, TheAimYawSurvivesTheRecording) {
	const Script original = load_script("raid_quit.json");
	const World w = played(original);
	Recording rec;
	std::string err;
	ASSERT_TRUE(recording_of(w, original, rec, err)) << err;
	ASSERT_GE(rec.inputs.size(), 2u);
	rec.inputs[0].has_aim_yaw = true;
	rec.inputs[0].aim_yaw = Real(0.25);
	rec.inputs[1].has_aim_yaw = false;
	std::string text;
	ASSERT_TRUE(write_recording(w, rec, text, err)) << err;
	Script back;
	ASSERT_TRUE(parse_script(text, back, err)) << err;
	const auto at = [&back](const RecordingInput &r) {
		return std::find_if(back.entries.begin(), back.entries.end(),
				[&r](const ScriptEntry &e) { return e.tick == r.tick && e.actor == r.actor; });
	};
	const auto first = at(rec.inputs[0]);
	ASSERT_NE(first, back.entries.end());
	EXPECT_TRUE(first->has_aim_yaw);
	EXPECT_FLOAT_EQ(first->aim_yaw, Real(0.25));
	const auto second = at(rec.inputs[1]);
	ASSERT_NE(second, back.entries.end());
	EXPECT_FALSE(second->has_aim_yaw);
}

TEST(Recording, HandsSlotSurvivesRecordingRoundTrip) {
	Script original;
	std::string err;
	ASSERT_TRUE(parse_script(R"({
		"level": "game/tests/levels/raid_loot.json", "ticks": 12, "inputs": [],
		"spawn": [{"kind":"player", "loadout":{"items":{"worn":{"hands":"wardens_gauntlets"}}}}],
		"raid": [{"tick":2, "actor":0, "op":"unequip", "from":"worn:hands"},
		         {"tick":4, "actor":0, "op":"equip", "from":"bag:0"}]
	})",
			original, err))
			<< err;
	const World w = played(original);
	Recording rec;
	ASSERT_TRUE(recording_of(w, original, rec, err)) << err;
	std::string text;
	ASSERT_TRUE(write_recording(w, rec, text, err)) << err;
	EXPECT_NE(text.find("worn:hands"), std::string::npos);
	Script back;
	ASSERT_TRUE(parse_script(text, back, err)) << err;
	ASSERT_EQ(back.spawn_loadout.size(), original.spawn_loadout.size());
	EXPECT_EQ(back.spawn_loadout[0].worn_items[WORN_HANDS], "wardens_gauntlets");
	ASSERT_EQ(back.raid.size(), original.raid.size());
	const World again = played(back);
	EXPECT_TRUE(verify_script_checksums(again, back, err)) << err;
	EXPECT_EQ(again.raid_checksum(), w.raid_checksum());
}

TEST(Recording, EveryRaidOpHasAnEntry) {
	const Script original = load_script("raid_down_revive.json");
	const World w = played(original);
	Recording rec;
	std::string err;
	ASSERT_TRUE(recording_of(w, original, rec, err)) << err;
	for (const RaidAction &a : {RaidAction{RAID_REVIVE, PLACE_NONE, 2, -1, -1}, RaidAction{RAID_REVIVE_STOP}, RaidAction{RAID_GIVE_UP}}) {
		RecordingInput r;
		r.tick = 5;
		r.has_raid_action = true;
		r.raid_action = a;
		rec.inputs.push_back(r);
	}
	std::string text;
	ASSERT_TRUE(write_recording(w, rec, text, err)) << err;
	Script back;
	ASSERT_TRUE(parse_script(text, back, err)) << err;
	ASSERT_EQ(back.raid.size(), original.raid.size() + 3) << "a revive, a revive_stop and a give_up are named, not dropped";
	const auto revive = std::find_if(back.raid.begin(), back.raid.end(),
			[](const ScriptRaidEntry &e) { return e.tick == 5 && e.action.op == RAID_REVIVE; });
	ASSERT_NE(revive, back.raid.end());
	EXPECT_EQ(revive->action.index, 2);
}

TEST(Recording, LeavesOutWhatTheWorldRefused) {
	const Script original = load_script("raid_seam.json");
	const World w = played(original);
	Recording rec;
	std::string err;
	ASSERT_TRUE(recording_of(w, original, rec, err)) << err;
	const size_t raid = original.raid.size();
	RecordingInput bad;
	bad.tick = 9;
	bad.has_raid_action = true;
	bad.raid_action = RaidAction{RAID_TEAR, PLACE_NONE, 0, -1, kSeams};
	rec.inputs.push_back(bad);
	bad.raid_action = RaidAction{RAID_OP_COUNT};
	rec.inputs.push_back(bad);
	bad.raid_action = RaidAction{RAID_TAKE, PLACE_BAG, kMaxBagSlots, -1, -1};
	rec.inputs.push_back(bad);
	rec.world.push_back(RecordingWorld{4, WCMD_SPAWN, 9999, WorldSpawn{}, -1});
	std::string text;
	ASSERT_TRUE(write_recording(w, rec, text, err)) << err;
	Script back;
	ASSERT_TRUE(parse_script(text, back, err)) << err;
	EXPECT_EQ(back.raid.size(), raid);
	EXPECT_EQ(back.world.size(), original.world.size());
	EXPECT_EQ(back.entries.size(), original.entries.size() + original.raid.size() + 3) << "the inputs of the refused actions stay";
}

// SPEC-0030 AC-2. The first packed weapon must never slide into the empty Safe Pocket.
TEST(Recording, LoadoutAttributesAndEmptySlotsSurviveReplay) {
	Script original;
	std::string err;
	ASSERT_TRUE(parse_script(R"({
		"level":"netcode/tests/fixtures/levels/raid_loot.json", "ticks":12, "inputs":[],
		"spawn":[{"kind":"player","team":1,"loadout":{"items":{
			"worn":{"weapon":"fieldwork_longsword"},
			"bag":[null,"arming_sword",null,"healing_potion*2",null],
			"uids":{"worn":{"weapon":12},"bag":[0,13,0,14,0]},
			"meta":{
				"worn":{"weapon":{"rarity":5,"max_lives":3,"lives_remaining":1,
					"perks":[1,2,7],"mythic_passive_id":3,"extracted":true}},
				"bag":[{},{"rarity":4,"max_lives":4,"lives_remaining":2,"perks":[9,0,10]}, {},{},{}]
			}
		}}}]
	})", original, err)) << err;
	const World w = played(original);
	const auto &player = w.raid_state().players[0];
	const ItemRef &weapon = player.worn[WORN_WEAPON];
	EXPECT_EQ(weapon.uid, 12u);
	EXPECT_EQ(weapon.lives_remaining, 1);
	EXPECT_EQ(weapon.max_lives, 3);
	EXPECT_EQ(weapon.rarity, 5);
	EXPECT_EQ(weapon.perks[2], 7);
	EXPECT_EQ(weapon.mythic_passive_id, 3);
	EXPECT_NE(weapon.meta_flags & ITEM_META_EXTRACTED, 0);
	EXPECT_EQ(weapon.flags & ITEM_FOUND_IN_RAID, 0);
	EXPECT_EQ(player.bag[0].def, -1);
	EXPECT_EQ(player.bag[1].uid, 13u);
	EXPECT_EQ(player.bag[1].meta_flags & ITEM_META_EXTRACTED, 0);
	EXPECT_EQ(player.bag[2].def, -1);
	EXPECT_EQ(player.bag[3].uid, 14u);

	Recording rec;
	ASSERT_TRUE(recording_of(w, original, rec, err)) << err;
	std::string text;
	ASSERT_TRUE(write_recording(w, rec, text, err)) << err;
	Script back;
	ASSERT_TRUE(parse_script(text, back, err)) << err;
	ASSERT_EQ(back.spawn_loadout.size(), 1u);
	const auto &saved = back.spawn_loadout[0];
	ASSERT_EQ(saved.bag_items.size(), 4u);
	EXPECT_TRUE(saved.bag_items[0].empty());
	EXPECT_TRUE(saved.bag_items[2].empty());
	EXPECT_EQ(saved.bag_items[3], "healing_potion*2");
	EXPECT_EQ(saved.loadout.bag_meta[1].rarity, 4);
	EXPECT_EQ(saved.loadout.bag_meta[1].max_lives, 4);
	EXPECT_EQ(saved.loadout.bag_meta[1].lives_remaining, 2);
	EXPECT_EQ(saved.loadout.bag_meta[1].perks[2], 10);
	const World again = played(back);
	EXPECT_TRUE(verify_script_checksums(again, back, err)) << err;
}

TEST(Recording, LoadoutAttributesRejectBrokenItemsAndOrphanData) {
	const auto parse = [](const json &items, std::string &err) {
		Script s;
		json doc = json::parse(R"({"spawn":[{"kind":"player"}],"ticks":1,"inputs":[]})");
		doc["spawn"][0]["loadout"]["items"] = items;
		return parse_script(doc.dump(), s, err);
	};
	json items{{"worn", {{"weapon", "fieldwork_longsword"}}}, {"bag", json::array({nullptr, "arming_sword"})}};
	std::string err;
	ASSERT_TRUE(parse(items, err)) << err; // Old scripts omit the entire metadata section.
	for (const char *bad : {R"({"rarity":0})", R"({"rarity":6})", R"({"rarity":257})", R"({"rarity":1.5})",
				 R"({"perks":[1,2]})", R"({"perks":[1,2,-1]})", R"({"perks":[1,2,11]})", R"({"mythic_passive_id":4})",
				 R"({"max_lives":3})", R"({"lives_remaining":1})", R"({"max_lives":3,"lives_remaining":0})",
				 R"({"max_lives":3,"lives_remaining":4})", R"({"max_lives":40,"lives_remaining":3})",
				 R"({"extracted":1})", R"({"unknown":true})", "null"}) {
		items["meta"]["worn"]["weapon"] = json::parse(bad);
		EXPECT_FALSE(parse(items, err)) << bad;
		EXPECT_NE(err.find("meta.worn.weapon"), std::string::npos) << err;
	}
	for (const char *bad : {R"({"worn":{"head":{}}})", R"({"worn":{"unknown":{}}})", R"({"bag":[{}]})",
				 R"({"bag":[{}, {}, {}]})", R"({"bag":[{"extracted":false}, {}]})", R"({"other":{}})"}) {
		items["meta"] = json::parse(bad);
		EXPECT_FALSE(parse(items, err)) << bad;
	}
	items.erase("meta");
	items["uids"]["bag"] = json::array({88, 89});
	EXPECT_FALSE(parse(items, err));
	EXPECT_NE(err.find("uids.bag[0]"), std::string::npos) << err;
}

// SPEC-0031 AC-4. An empty kit still carries its tier. Old scripts omit it.
TEST(Recording, WardTiersSurviveReplayWithoutItems) {
	Script original;
	std::string err;
	ASSERT_TRUE(parse_script(R"({
		"level":"netcode/tests/fixtures/levels/raid_loot.json", "ticks":12, "inputs":[],
		"spawn":[
			{"kind":"player","team":1,"at":[0,0,0]},
			{"kind":"player","team":2,"at":[3,0,0],"loadout":{"ward_tier":1}},
			{"kind":"player","team":3,"at":[6,0,0],"loadout":{"ward_tier":2}},
			{"kind":"player","team":4,"at":[9,0,0],"loadout":{"ward_tier":3}}
		]
	})", original, err)) << err;
	const World w = played(original);
	Recording rec;
	ASSERT_TRUE(recording_of(w, original, rec, err)) << err;
	std::string text;
	ASSERT_TRUE(write_recording(w, rec, text, err)) << err;
	const json doc = json::parse(text, nullptr, false);
	ASSERT_FALSE(doc.is_discarded());
	EXPECT_FALSE(doc.at("spawn").at(0).at("loadout").contains("ward_tier"));
	Script back;
	ASSERT_TRUE(parse_script(text, back, err)) << err;
	ASSERT_EQ(back.spawn_loadout.size(), 4u);
	const World again = played(back);
	for (int i = 0; i <= 3; ++i) {
		EXPECT_EQ(w.raid_state().players[i].ward_tier, i);
		EXPECT_EQ(back.spawn_loadout[i].loadout.ward_tier, i);
		EXPECT_EQ(again.raid_state().players[i].ward_tier, i);
	}
	EXPECT_TRUE(verify_script_checksums(again, back, err)) << err;
	rec.players[0].loadout.ward_tier = 4;
	EXPECT_FALSE(write_recording(w, rec, text, err));
	EXPECT_NE(err.find("ward_tier"), std::string::npos) << err;
}

TEST(Recording, WardTierRejectsInvalidExplicitValues) {
	json doc = json::parse(R"({"spawn":[{"kind":"player"}],"ticks":1,"inputs":[]})");
	const json invalid = json::array({-1, 0, 4, 4294967297ULL, UINT64_MAX, 1.0, 1.5, "2", true, nullptr, json::array(), json::object()});
	for (const auto &bad : invalid) {
		Script s;
		std::string err;
		doc["spawn"][0]["loadout"]["ward_tier"] = bad;
		EXPECT_FALSE(parse_script(doc.dump(), s, err)) << bad;
		EXPECT_NE(err.find("loadout.ward_tier"), std::string::npos) << err;
	}
}

TEST(Recording, RefusesWhatTheFormatCannotName) {
	const Script original = load_script("raid_seam.json");
	const World w = played(original);
	Recording rec;
	std::string err;
	ASSERT_TRUE(recording_of(w, original, rec, err)) << err;
	std::string text;

	Recording no_level = rec;
	no_level.level.clear();
	EXPECT_FALSE(write_recording(w, no_level, text, err));
	EXPECT_NE(err.find("level"), std::string::npos) << err;

	Recording item = rec;
	item.players[0].loadout.worn[WORN_WEAPON] = 9999;
	EXPECT_FALSE(write_recording(w, item, text, err));
	EXPECT_NE(err.find("9999"), std::string::npos) << err;
}

} // namespace combat::test
