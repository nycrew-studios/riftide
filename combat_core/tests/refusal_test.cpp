// SPEC-0017 AC-5 (docs/specs/0017-action-bar-and-pinned-refusals.md §4): the sim names each refusal the action bar
// pins. A healing potion used from a utility slot at full health is EV_ITEM_REFUSED with REFUSE_FULL_HEALTH (it was
// REFUSE_BUSY), and a belt heal pressed while the drink runs is EV_COMMAND_DROPPED with DROP_BUSY on its press's tick
// (it waited in the buffer and ended as DROP_EXPIRED, or queued a second drink); the belt keeps its potion.
#include "test_util.h"

#include "combat/data.h"
#include "combat/stacks.h"

using namespace combat;
using namespace combat::test;

namespace {

constexpr int E = 1;        // a player of squad 2, far away
constexpr int kMaxHp = 850; // SPEC-0002's hero

json refusal_level() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"raid",
					{{"preset", "test"},
							{"seams", json::array({json{{"x", 0}, {"z", -30}}, json{{"x", 30}, {"z", 0}}, json{{"x", -30}, {"z", 0}}})}}},
	};
}

int potion_of(const World &w) {
	return w.raid_data().items.find("healing_potion");
}

// A raid level with P (squad 1, `potions` healing potions in utility slot 1, so on the belt) at the origin and E
// (squad 2) 20 m east; tick 1 run, its events drained.
World refusal_world(int potions, const char *weapon = nullptr) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(refusal_level().dump(), err)) << err;
	EXPECT_TRUE(w.ensure_linked(err)) << err;
	Loadout lo;
	lo.max_hp = kMaxHp;
	lo.worn[WORN_UTILITY] = potion_of(w);
	lo.worn_count[WORN_UTILITY] = potions;
	if (weapon) {
		lo.worn[WORN_WEAPON] = w.raid_data().items.find(weapon);
	}
	EXPECT_EQ(w.spawn("player", 1, lo), P) << w.last_error();
	EXPECT_EQ(w.spawn("player", 2), E) << w.last_error();
	place(w, P, 0, 0, 0, -1);
	place(w, E, 20, 0, 0, 1);
	steps(w, 1);
	w.drain_events();
	return w;
}

int drops(const std::vector<Event> &ev, int detail) {
	int n = 0;
	for (const Event &e : ev) {
		n += e.type == EV_COMMAND_DROPPED && e.actor == P && e.detail == detail;
	}
	return n;
}

} // namespace

TEST(Refusal, NamesOfTheNewValues) {
	EXPECT_STREQ(item_refusal_name(REFUSE_FULL_HEALTH), "full_health");
	EXPECT_STREQ(drop_detail_name(DROP_BUSY), "busy");
	EXPECT_STREQ(drop_detail_name(DROP_BUSY + 1), "");
	// Appended, so recorded replays keep their numbers (AC-11).
	EXPECT_EQ(REFUSE_FULL_HEALTH, REFUSE_SAFE_SLOT + 1);
	EXPECT_EQ(DROP_BUSY, DROP_FULL_HEALTH + 1);
}

TEST(Refusal, AC5_UtilityPotionAtFullHealthIsRefusedWithFullHealth) {
	World w = refusal_world(2);
	ASSERT_EQ(actor(w, P).hp, actor(w, P).max_hp);
	RaidAction use;
	use.op = RAID_USE_UTILITY;
	use.index = 0;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, P, use));
	const std::vector<Event> ev = steps(w, 40);
	ASSERT_EQ(count(ev, EV_ITEM_REFUSED, P), 1);
	const Event *r = first(ev, EV_ITEM_REFUSED, P);
	EXPECT_EQ(r->detail, REFUSE_FULL_HEALTH) << item_refusal_name(r->detail);
	EXPECT_EQ(r->value, RAID_USE_UTILITY);
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0);
	EXPECT_EQ(item_count(w.raid_state().players[0].worn[WORN_UTILITY]), 2) << "nothing is used";
}

TEST(Refusal, AC5_ABeltHealWhileDrinkingIsDroppedBusyOnItsTick) {
	World w = refusal_world(3);
	set_hp(w, P, 400);
	press(w, P, CMD_TONIC);
	std::vector<Event> ev = steps(w, 2);
	const int drink = move_id(w, "drink_tonic");
	ASSERT_NE(first(ev, EV_MOVE_START, P), nullptr);
	ASSERT_EQ(actor(w, P).move, drink);
	ASSERT_EQ(actor(w, P).belt[0], 3);

	press(w, P, CMD_TONIC); // the second press, mid-drink
	const uint64_t press_tick = w.tick() + 1;
	ev = step1(w);
	ASSERT_EQ(drops(ev, DROP_BUSY), 1) << "dropped on the press's tick, not buffered";
	const Event *d = first(ev, EV_COMMAND_DROPPED, P);
	EXPECT_EQ(d->tick, press_tick);
	EXPECT_EQ(d->value, CMD_TONIC);
	EXPECT_EQ(d->move, drink) << "the running move";
	EXPECT_EQ(actor(w, P).belt[0], 3) << "the belt count is unchanged";
	EXPECT_EQ(actor(w, P).move, drink) << "the first drink runs on";

	ev = steps(w, 120);
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0) << "no second drink queued behind the first";
	EXPECT_EQ(count(ev, EV_HEAL, P), 1) << "the first drink's commit only";
	EXPECT_EQ(drops(ev, DROP_EXPIRED), 0);
	EXPECT_EQ(actor(w, P).belt[0], 2) << "the first drink took one potion; the busy press took none";
}

TEST(Refusal, AC5_AfterTheDrinkEndsTheBeltHealStartsAgain) {
	World w = refusal_world(3);
	set_hp(w, P, 100);
	press(w, P, CMD_TONIC);
	steps(w, 2);
	const int drink = move_id(w, "drink_tonic");
	ASSERT_EQ(actor(w, P).move, drink);
	for (int i = 0; i < 600 && actor(w, P).move == drink; ++i) {
		step1(w);
	}
	ASSERT_NE(actor(w, P).move, drink) << "the drink ends within 10 s";
	press(w, P, CMD_TONIC);
	const std::vector<Event> ev = steps(w, 2);
	EXPECT_EQ(drops(ev, DROP_BUSY), 0) << "busy only while the drink move runs";
	const Event *s = first(ev, EV_MOVE_START, P);
	ASSERT_NE(s, nullptr);
	EXPECT_EQ(s->move, drink);
}

// Review finding: a utility-slot potion pushes CMD_TONIC, so used mid-drink it is dropped busy as the belt key is.
TEST(Refusal, AC5_AUtilityPotionWhileDrinkingIsDroppedBusy) {
	World w = refusal_world(3);
	set_hp(w, P, 400);
	press(w, P, CMD_TONIC);
	steps(w, 2);
	const int drink = move_id(w, "drink_tonic");
	ASSERT_EQ(actor(w, P).move, drink);
	RaidAction use;
	use.op = RAID_USE_UTILITY;
	use.index = 0;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, P, use));
	const std::vector<Event> ev = steps(w, 2);
	EXPECT_EQ(drops(ev, DROP_BUSY), 1);
	EXPECT_EQ(count(ev, EV_ITEM_REFUSED, P), 0);
	EXPECT_EQ(actor(w, P).belt[0], 3) << "the busy use takes no potion";
}

// SPEC-0017 §4 (review finding 5): an empty utility slot is refused with REFUSE_EMPTY and its belt index, not silence.
// An event only: the state checksum is the same as a world that got no action at all.
TEST(Refusal, AnEmptyUtilitySlotIsRefusedEmpty) {
	World w = refusal_world(2);
	World quiet = refusal_world(2);
	RaidAction use;
	use.op = RAID_USE_UTILITY;
	use.index = 2; // utility_3 is empty
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, P, use));
	const std::vector<Event> ev = steps(w, 2);
	steps(quiet, 2);
	ASSERT_EQ(count(ev, EV_ITEM_REFUSED, P), 1);
	const Event *r = first(ev, EV_ITEM_REFUSED, P);
	EXPECT_EQ(r->detail, REFUSE_EMPTY) << item_refusal_name(r->detail);
	EXPECT_EQ(r->value, RAID_USE_UTILITY);
	EXPECT_EQ(r->value2, -1) << "no item";
	EXPECT_EQ(w.checksum(), quiet.checksum()) << "no state change";
}

// SPEC-0018 §9 (review finding 1): a worn weapon dragged onto the Safe Pocket is an unequip aimed at bag 0, and the sim
// refuses it with REFUSE_SAFE_SLOT; the sword stays worn. Aimed at a free pack slot, it goes into that slot.
TEST(Refusal, AWornWeaponAimedAtTheSafePocketIsRefusedSafeSlot) {
	World w = refusal_world(2, "arming_sword");
	const int sword = w.raid_state().players[0].worn[WORN_WEAPON].def;
	ASSERT_GE(sword, 0);
	RaidAction un;
	un.op = RAID_UNEQUIP;
	un.place = PLACE_WORN;
	un.index = WORN_WEAPON;
	un.slot = kSafeBagSlot;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, P, un));
	std::vector<Event> ev = steps(w, 2);
	ASSERT_EQ(count(ev, EV_ITEM_REFUSED, P), 1);
	const Event *r = first(ev, EV_ITEM_REFUSED, P);
	EXPECT_EQ(r->detail, REFUSE_SAFE_SLOT) << item_refusal_name(r->detail);
	EXPECT_EQ(r->value, RAID_UNEQUIP);
	EXPECT_EQ(r->value2, sword);
	EXPECT_EQ(w.raid_state().players[0].worn[WORN_WEAPON].def, sword) << "still worn";
	EXPECT_LT(w.raid_state().players[0].bag[kSafeBagSlot].def, 0) << "the pocket stays empty";

	un.slot = 5;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, P, un));
	ev = steps(w, 2);
	EXPECT_EQ(count(ev, EV_ITEM_REFUSED, P), 0);
	EXPECT_EQ(w.raid_state().players[0].bag[5].def, sword) << "into the slot it was dropped on";
	EXPECT_LT(w.raid_state().players[0].worn[WORN_WEAPON].def, 0);
}
