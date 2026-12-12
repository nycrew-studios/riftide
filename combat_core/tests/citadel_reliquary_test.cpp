// SPEC-0034. Use the compiled arena so these tests exercise the Map Studio bindings.
#include "test_util.h"

namespace combat::test {
namespace {

class CitadelReliquary : public ::testing::Test {
protected:
	World w;
	int source = -1;
	int cache = -1;
	int key = -1;
	std::string arena;

	void SetUp() override {
		std::string err;
		ASSERT_TRUE(load_real_poses(w, err)) << err;
		arena = read_text(repo_dir::repo() + "/web/public/maps/citadel_grounds.arena.json");
		ASSERT_TRUE(w.load_arena(arena, err)) << err;
		ASSERT_EQ(w.objectives_level().places.size(), 1u);
		ASSERT_EQ(w.objectives_level().sigils.size(), 1u);
		ASSERT_EQ(w.raid_data().level.chests.size(), 10u);
		const auto &def = w.objectives_level().places[0];
		ASSERT_EQ(def.kind, OBJECTIVE_RELIQUARY);
		ASSERT_EQ(def.channel_ticks, 900);
		ASSERT_GE(def.boss_spawn, 0);
		cache = def.chest;
		source = w.objectives_level().sigils[0].chest;
		key = w.raid_data().items.find("bell_sigil_castle");
		ASSERT_GE(key, 0);
		ASSERT_NE(source, cache);
		ASSERT_EQ(w.spawn("player", 1), P);
		ASSERT_EQ(w.spawn("player", 2), D);
		place(w, D, 0, 29);
		step1(w);
	}

	std::vector<Event> act(int actor, int op, int where = PLACE_NONE, int index = 0, int slot = -1) {
		RaidAction a;
		a.op = op;
		a.place = where;
		a.index = index;
		a.slot = slot;
		EXPECT_TRUE(w.push_raid_action(w.tick() + 1, actor, a));
		return step1(w);
	}

	void approach(int actor, int chest) {
		const auto &c = w.raid_state().chests[chest];
		place(w, actor, c.x, c.z);
	}

	void pick() {
		approach(P, source);
		search_all(w, P, PLACE_CHEST, source);
		int slot = -1;
		const auto &chest = w.raid_state().chests[source];
		for (int i = 0; i < w.raid_data().rules.container_slots; ++i) {
			if (chest.items[i].def == key) {
				EXPECT_EQ(slot, -1);
				slot = i;
				EXPECT_NE(chest.items[i].uid, 0u);
			}
		}
		ASSERT_GT(slot, 0); // Normal loot precedes the one key.
		ASSERT_EQ(count(act(P, RAID_TAKE, PLACE_CHEST, source, slot), EV_ITEM), 1);
		ASSERT_TRUE(w.has_bell_sigil(0));
		approach(P, cache);
	}

	void defeat() {
		// Isolate the boss fight from other encounters. Spawn the boss at the map's designated index.
		const int boss = w.spawn("bellwarden");
		ASSERT_GE(boss, 0);
		auto s = w.snapshot();
		s.actors[boss].level_spawn = w.objectives_level().places[0].boss_spawn;
		s.actors[boss].hp = 1;
		w.restore(s);
		place(w, D, 0, -23);
		place(w, boss, 0, -25);
		press(w, D, CMD_LIGHT);
		const auto ev = steps(w, 120);
		ASSERT_EQ(count(ev, EV_KO, boss), 1);
		ASSERT_EQ(w.objectives_state().places[0].boss_defeated, 1);
		ASSERT_EQ(w.objectives_state().ward.dead, 0);
	}
};

TEST_F(CitadelReliquary, BotSkipsLockedCache) {
	approach(P, cache);
	ASSERT_TRUE(w.set_bot(P, BOT_NORMAL));
	step1(w);
	const auto &goal = w.bots_state().raid[0];
	ASSERT_EQ(goal.goal, BOT_GOAL_LOOT);
	ASSERT_EQ(goal.place, PLACE_CHEST);
	EXPECT_EQ(goal.index, 0); // Original Grand Hall chest, 6 m away.

	auto unlocked = w.objectives_snapshot();
	unlocked.places[0].done = 1;
	w.objectives_restore(unlocked);
	step1(w);
	ASSERT_EQ(goal.goal, BOT_GOAL_LOOT);
	ASSERT_EQ(goal.place, PLACE_CHEST);
	EXPECT_EQ(goal.index, cache);
}

TEST_F(CitadelReliquary, RivalKillAndSharedLoot) {
	pick();
	auto denied = act(P, RAID_INTERACT);
	ASSERT_NE(first(denied, EV_ITEM_REFUSED), nullptr);
	EXPECT_EQ(first(denied, EV_ITEM_REFUSED)->detail, REFUSE_LOCKED);
	EXPECT_EQ(count(act(P, RAID_OPEN, PLACE_CHEST, cache), EV_SEARCH_OPEN), 0);
	defeat();
	const auto begin = w.tick() + 1;
	ASSERT_EQ(count(act(P, RAID_INTERACT), EV_TOLL), 1);
	steps(w, 898);
	const auto &st = w.objectives_state().places[0];
	EXPECT_EQ(st.progress_ticks, 899);
	EXPECT_EQ(st.done, 0);
	EXPECT_TRUE(w.has_bell_sigil(0));
	EXPECT_EQ(count(step1(w), EV_TOLL), 1);
	EXPECT_EQ(st.last_toll_tick, static_cast<int>(begin));
	EXPECT_EQ(st.completion_tick, static_cast<int>(begin + 899));
	EXPECT_EQ(st.done, 1);
	EXPECT_FALSE(w.has_bell_sigil(0));
	EXPECT_EQ(w.objectives_state().sigils[0].where, SIGIL_CRUMBLED);
	approach(D, cache);
	EXPECT_EQ(count(search_all(w, D, PLACE_CHEST, cache), EV_SEARCH_OPEN), 1);
	EXPECT_EQ(count(act(D, RAID_TAKE, PLACE_CHEST, cache, 0), EV_ITEM), 1);
	EXPECT_EQ(count(act(D, RAID_TAKE, PLACE_CHEST, cache, 0), EV_ITEM), 0);
	EXPECT_EQ(count(steps(w, 1801), EV_SIGIL_RETURN), 0);
}

TEST_F(CitadelReliquary, BossFirstThenResume) {
	defeat();
	approach(P, cache);
	const auto denied = act(P, RAID_INTERACT);
	ASSERT_NE(first(denied, EV_ITEM_REFUSED), nullptr);
	EXPECT_EQ(first(denied, EV_ITEM_REFUSED)->detail, REFUSE_KEY);
	pick();
	ASSERT_EQ(count(act(P, RAID_INTERACT), EV_TOLL), 1);
	steps(w, 10);
	hold(w, P, 1, 0);
	step1(w);
	hold(w, P, 0, 0);
	const auto saved = w.objectives_snapshot();
	EXPECT_EQ(saved.places[0].channeller, -1);
	EXPECT_EQ(saved.places[0].progress_ticks, 11);
	const auto hash = w.objectives_checksum();
	w.objectives_restore(ObjectivesState{});
	EXPECT_NE(w.objectives_checksum(), hash);
	w.objectives_restore(saved);
	EXPECT_EQ(w.objectives_checksum(), hash);
	EXPECT_EQ(count(act(P, RAID_INTERACT), EV_TOLL), 0);
	EXPECT_EQ(w.objectives_state().places[0].progress_ticks, 12);
}

TEST_F(CitadelReliquary, ExtractionReturnsKey) {
	pick();
	auto raid = w.raid_snapshot();
	raid.players[0].outcome = RAID_EXTRACTED;
	w.raid_restore(raid);
	step1(w);
	EXPECT_FALSE(w.has_bell_sigil(0));
	EXPECT_EQ(w.objectives_state().sigils[0].where, SIGIL_GONE);
	EXPECT_EQ(count(steps(w, 1799), EV_SIGIL_RETURN), 0);
	EXPECT_EQ(count(step1(w), EV_SIGIL_RETURN), 1);
	EXPECT_EQ(w.objectives_state().sigils[0].where, SIGIL_CHEST);
}

TEST_F(CitadelReliquary, DroppedKeyStaysOnGround) {
	pick();
	ASSERT_EQ(count(act(P, RAID_DROP, PLACE_BAG, 1), EV_ITEM), 1);
	EXPECT_EQ(count(steps(w, 1801), EV_SIGIL_RETURN), 0);
	EXPECT_EQ(w.objectives_state().sigils[0].where, SIGIL_GROUND);
}

TEST_F(CitadelReliquary, DeathLeavesKeyForRival) {
	pick();
	ASSERT_TRUE(w.despawn(P)); // A player leaving a live raid dies and leaves a body.
	const auto events = w.drain_events();
	const auto *death = first(events, EV_BODY, P);
	ASSERT_NE(death, nullptr);
	const int body = death->value;
	EXPECT_EQ(count(steps(w, 1801), EV_SIGIL_RETURN), 0);
	EXPECT_EQ(w.objectives_state().sigils[0].where, SIGIL_GROUND);
	approach(D, cache);
	search_all(w, D, PLACE_BODY, body);
	EXPECT_EQ(count(act(D, RAID_TAKE, PLACE_BODY, body, kWornSlots + 1), EV_ITEM), 1);
	EXPECT_TRUE(w.has_bell_sigil(1));
}

TEST_F(CitadelReliquary, HiddenKeyDoesNotReturnOnClient) {
	auto raid = w.raid_snapshot();
	for (auto &item : raid.chests[source].items) {
		item = ItemRef{};
	}
	w.raid_restore(raid);
	auto state = w.objectives_snapshot();
	state.sigils[0].holder_slot = kHiddenSigilHolder;
	w.objectives_restore(state);
	EXPECT_EQ(count(steps(w, 1801), EV_SIGIL_RETURN), 0);
	EXPECT_EQ(w.objectives_state().sigils[0].where, SIGIL_CHEST);
}

TEST_F(CitadelReliquary, HitPausesProgressForSixtyTicks) {
	defeat();
	pick();
	const auto &c = w.raid_state().chests[cache];
	place(w, D, c.x, c.z + 1.8);
	ASSERT_EQ(count(act(P, RAID_INTERACT), EV_INTERACT), 1);
	press(w, D, CMD_LIGHT);
	const auto &st = w.objectives_state().places[0];
	for (int i = 0; i < 60 && !st.pause_ticks; ++i) {
		step1(w);
	}
	ASSERT_EQ(st.pause_ticks, 59);
	const int progress = st.progress_ticks;
	steps(w, 59);
	EXPECT_EQ(st.progress_ticks, progress);
	EXPECT_EQ(st.pause_ticks, 0);
	step1(w);
	EXPECT_EQ(st.progress_ticks, progress + 1);
}

TEST_F(CitadelReliquary, LimitsAndLateAdmission) {
	auto s = w.snapshot();
	s.tick = 28800;
	w.restore(s);
	EXPECT_GE(w.spawn("player", 3), 0);
	auto data = json::parse(arena);
	auto &binding = data["raid"]["objectives"]["places"][0];
	std::string err;
	for (const int duration : {0, 864001}) {
		binding["channel_ticks"] = duration;
		EXPECT_FALSE(w.load_arena(data.dump(), err));
	}
	binding["channel_ticks"] = 900;
	binding["boss_spawn"] = data["spawns"].size();
	EXPECT_FALSE(w.load_arena(data.dump(), err));
}

} // namespace
} // namespace combat::test
