// The tempo (#495, poses/actors.json "tempo"): link() stretches every attack's
// and every reaction's frame data by 1 / tempo, rounded to whole frames with
// the windows' order kept; the dodge, jumps, hit-stop, cooldowns and charge
// thresholds stay. The other tests run at tempo 1
// (test_util.h); these set it.
#include "test_util.h"

#include <algorithm>

using namespace combat;
using namespace combat::test;

namespace {

std::function<void(json &)> at_tempo(double tempo) {
	return [=](json &a) { a["tempo"] = tempo; };
}

MoveDef authored(const World &w, const std::string &name) {
	const std::vector<MoveDef> &a = w.data().authored_moves;
	return *std::find_if(a.begin(), a.end(), [&](const MoveDef &m) { return m.name == name; });
}

std::vector<FrameWindow> windows(const MoveDef &m) {
	std::vector<FrameWindow> out{{1, m.startup}, {m.first_active(), m.last_active()}, m.invulnerable};
	for (const HitboxDef &h : m.hitboxes) {
		out.push_back(h.frames);
	}
	for (const RootMotionDef &r : m.root_motion) {
		out.push_back(r.frames);
	}
	for (const CancelDef &c : m.cancel) {
		out.push_back(c.frames);
	}
	for (const ArmorDef &a : m.armor) {
		out.push_back(a.frames);
	}
	if (m.steer.enabled) {
		out.push_back(m.steer.frames);
	}
	if (m.drop.enabled) {
		out.push_back(m.drop.frames);
	}
	return out;
}

} // namespace

TEST(Tempo, ThreeQuartersStretchesLightOneAndItsFlinch) {
	World w = make_custom_world({}, at_tempo(0.75), {"player", "dummy"});
	const MoveDef &l1 = move_def(w, "light_1");
	// The Rig v2 light_1 (#2039): boundaries 11 / 15 / 40 -> round(b * 4 / 3) = 15 / 20 / 53, the sandbox's frames.
	EXPECT_EQ(l1.startup, 15); // 11 / 4 / 25 -> 15 / 5 / 33
	EXPECT_EQ(l1.active, 5);
	EXPECT_EQ(l1.recovery, 33);
	ASSERT_EQ(l1.hitboxes.size(), 1u);
	EXPECT_EQ(l1.hitboxes[0].frames.first, 16); // f12-f15 -> f16-f20
	EXPECT_EQ(l1.hitboxes[0].frames.last, 20);
	EXPECT_EQ(l1.hitstop, authored(w, "light_1").hitstop);
	EXPECT_EQ(l1.cooldown_frames, authored(w, "light_1").cooldown_frames);
	EXPECT_EQ(reaction_def(w, "flinch").control_lost, 21); // 16 -> 21
	EXPECT_EQ(reaction_def(w, "flinch").hitstop, 3);
	EXPECT_EQ(reaction_def(w, "stagger").control_lost, 53); // 40 -> 53
	EXPECT_EQ(reaction_def(w, "knockdown").down_frames, 27); // 20 -> 27
	EXPECT_EQ(w.data().reactions.control.limit_frames, 180); // the control limit stays (#587; 180 since #2212)
	EXPECT_FLOAT_EQ(reaction_def(w, "flinch").knockback_m, 0.1f); // distances stay (the sword's 0.1 m, #1056)

	face_off(w, 1.0f);
	press(w, P, CMD_LIGHT);
	auto ev = steps(w, 26);
	const Event *hit = first(ev, EV_HIT);
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(hit->hit.frame, 16);
	EXPECT_EQ(hit->hit.startup, 15);
	EXPECT_EQ(hit->hit.stun, 21);
}

TEST(Tempo, EveryKindSlowsTheDodgeAndTheJumpDoNot) {
	World w = make_custom_world({}, at_tempo(0.75), {"player", "dummy"});
	const MoveDef &slash = move_def(w, "grunt_slash");
	EXPECT_EQ(slash.startup, authored(w, "grunt_slash").startup * 4 / 3); // the windup a third longer: 12 -> 16
	const MoveDef &elite = move_def(w, "grunt_elite_overhead");
	ASSERT_FALSE(elite.armor.empty());
	EXPECT_EQ(elite.armor[0].frames.last, elite.startup); // the armor still covers the whole windup
	for (const char *n : {"dodge", "jump"}) {
		const MoveDef &m = move_def(w, n);
		const MoveDef &a = authored(w, n);
		EXPECT_EQ(m.total(), a.total()) << n;
		EXPECT_EQ(m.startup, a.startup) << n;
		EXPECT_EQ(m.move_cancel, a.move_cancel) << n;
	}
	EXPECT_EQ(move_def(w, "dodge").total(), 35); // the Rig v2 sandbox's roll (#2039)
}

TEST(Tempo, TheBlockRisesSlower) {
	World w = make_custom_world({}, at_tempo(0.75), {"player", "dummy"});
	const GuardDef &g = move_def(w, "block").guard;
	const GuardDef &a = authored(w, "block").guard;
	EXPECT_EQ(g.from_frame, 1); // up from the press (#570): frame 1 stays frame 1
	EXPECT_EQ(g.hold_frame, 16); // frame 12 -> the first of its stretched span, the sandbox's raise (#2039)
	EXPECT_EQ(g.attack_cancel_from, 1);
	EXPECT_EQ(g.pushback_frames, 8); // 6 -> 8
	EXPECT_EQ(g.break_stagger_frames, 40); // 30 -> 40 (#2146; was 40 -> 53)
	const HealDef &h = move_def(w, "wz_nova").heal;
	EXPECT_GT(h.frame, authored(w, "wz_nova").heal.frame);
	EXPECT_EQ(h.cooldown_frames, authored(w, "wz_nova").heal.cooldown_frames);
	const ChargeDef &c = move_def(w, "heavy").charge;
	ASSERT_TRUE(c.enabled);
	EXPECT_EQ(c.levels.back().hold_frames, authored(w, "heavy").charge.levels.back().hold_frames); // thresholds stay
	EXPECT_LE(c.hold_frame, move_def(w, "heavy").startup);
}

TEST(Tempo, NoWindowCollapsesOrOverlapsAndOrderIsKept) {
	for (double tempo : {0.75, 0.5, 0.9}) {
		World w = make_custom_world({}, at_tempo(tempo), {"player"});
		for (const MoveDef &m : w.data().moves) {
			const std::vector<FrameWindow> a = windows(authored(w, m.name));
			const std::vector<FrameWindow> s = windows(m);
			ASSERT_EQ(a.size(), s.size()) << m.name;
			for (size_t i = 0; i < a.size(); ++i) {
				EXPECT_EQ(a[i].empty(), s[i].empty()) << m.name << " window " << i << " at tempo " << tempo;
				if (!s[i].empty()) {
					EXPECT_GE(s[i].length(), a[i].length()) << m.name << " window " << i;
					EXPECT_LE(s[i].last, m.total()) << m.name << " window " << i;
				}
				for (size_t j = 0; j < a.size(); ++j) {
					if (a[i].empty() || a[j].empty()) {
						continue;
					}
					// Disjoint stays disjoint, and which starts first stays.
					EXPECT_EQ(a[i].last < a[j].first, s[i].last < s[j].first) << m.name << " " << i << "/" << j;
					EXPECT_EQ(a[i].first <= a[j].first, s[i].first <= s[j].first) << m.name << " " << i << "/" << j;
				}
			}
		}
	}
}

TEST(Tempo, TheLightChainStaysATrueCombo) {
	// Guard Break (stagger: 40f control_lost) cancelled into light_1 stays a true combo at both tempo 1 and 0.75:
	// the tempo stretches attack windows and reaction control_lost together proportionally.
	for (double tempo : {1.0, 0.75}) {
		World w = make_custom_world({}, at_tempo(tempo), {"player"});
		const MoveDef &gb = move_def(w, "guard_break");
		const MoveDef &l1 = move_def(w, "light_1");
		int chain = 0;
		for (const CancelDef &c : gb.cancel) {
			if (c.into_mask & move_bit(move_id(w, "light_1"))) {
				chain = c.frames.first;
			}
		}
		ASSERT_GT(chain, 0) << "guard_break chains into light_1";
		const int gb_hit = gb.hitboxes[0].frames.first;
		const int l1_hit = chain + l1.hitboxes[0].frames.first - 1;
		EXPECT_LE(l1_hit - gb_hit, reaction_def(w, "stagger").control_lost) << "tempo " << tempo;
	}
}

namespace {

void tempo_one_is_the_authored_data_and_a_relink_never_scales_twice() {
	World one = make_custom_world({}, at_tempo(1.0), {"player"});
	for (const MoveDef &m : one.data().moves) {
		const MoveDef &a = authored(one, m.name);
		EXPECT_EQ(m.total(), a.total()) << m.name;
		EXPECT_EQ(m.move_cancel, a.move_cancel) << m.name;
	}
	EXPECT_EQ(reaction_def(one, "flinch").control_lost, 16);

	World w = make_custom_world({}, at_tempo(0.75), {"player"});
	std::string err;
	ASSERT_TRUE(w.load_moves(read_text(poses_path("moves/light_1.json")), err)) << err;
	json actors = authored_actors();
	actors["tempo"] = 0.75;
	ASSERT_TRUE(w.load_actors(actors.dump(), err)) << err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;
	EXPECT_EQ(move_def(w, "light_1").total(), 53); // the Rig v2 light_1's 40 frames (#2039) -> round(40 * 4 / 3)
	EXPECT_EQ(move_def(w, "light_2").total(), (authored(w, "light_2").total() * 4 + 1) / 3);
	EXPECT_EQ(reaction_def(w, "flinch").control_lost, 21); // round(16 * 4 / 3)
}

void tempo_it_is_validated_and_a_faster_one_that_loses_a_window_fails() {
	World w;
	std::string err;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	json actors = authored_actors();
	actors["tempo"] = 0.1;
	EXPECT_FALSE(w.load_actors(actors.dump(), err));
	actors["tempo"] = "slow";
	EXPECT_FALSE(w.load_actors(actors.dump(), err));

	// A one-frame startup before a one-frame active window rounds away at tempo 2.
	json m = probe_move("probe_tight", "flinch", 0);
	m["phases"] = json{{"startup", 1}, {"active", 1}, {"recovery", 0}};
	m["hitboxes"][0]["frames"] = json::array({2, 2});
	ASSERT_TRUE(w.load_moves(m.dump(), err)) << err;
	actors["tempo"] = 2.0;
	ASSERT_TRUE(w.load_actors(actors.dump(), err)) << err;
	EXPECT_FALSE(w.ensure_linked(err));
	EXPECT_NE(err.find("loses a window"), std::string::npos) << err;
}

} // namespace

// Tempo 1 is the authored data and a relink never scales twice; it is validated, and a faster one that loses a window fails.
TEST(Tempo, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("Tempo.OneIsTheAuthoredDataAndARelinkNeverScalesTwice");
		tempo_one_is_the_authored_data_and_a_relink_never_scales_twice();
	}
	{
		SCOPED_TRACE("Tempo.ItIsValidatedAndAFasterOneThatLosesAWindowFails");
		tempo_it_is_validated_and_a_faster_one_that_loses_a_window_fails();
	}
}

// #508: the stamina regen pause stretches with the tempo like the move frames: 36 at tempo 1, 48 at 0.75.
TEST(Tempo, TheStaminaRegenPauseStretchesWithTheTempo) {
	World one = make_custom_world({}, at_tempo(1.0), {"player"});
	EXPECT_EQ(one.data().kinds[actor(one, P).kind].stamina_regen_delay, 36);

	World w = make_custom_world({}, at_tempo(0.75), {"player"});
	EXPECT_EQ(w.data().kinds[actor(w, P).kind].stamina_regen_delay, 48);
	EXPECT_EQ(w.data().kinds[actor(w, P).kind].stamina_regen_per_s, one.data().kinds[actor(one, P).kind].stamina_regen_per_s)
			<< "the regen rate stays in real time";
}
