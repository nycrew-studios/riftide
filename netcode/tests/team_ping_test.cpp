// Team pings (playtest item 9, net/team_ping.h): the codecs refuse what is out of range, and in the session rig a
// ping reaches the sender's teammates only, never a rival or the sender, and never a world.
#include "raid_rig.h"

#include "net/raid_log_file.h"
#include "net/team_ping.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

namespace net {
namespace {

using namespace testrig;

TEST(TeamPing, TheCodecsRoundTripAndRefuseWhatIsOutOfRange) {
	ByteWriter w;
	ASSERT_TRUE(encode_team_ping_relay(TeamPing{3, -1234, 5678}, w));
	ByteReader r(w.data());
	MessageId id = MessageId::kHello;
	ASSERT_TRUE(read_id(r, id));
	EXPECT_EQ(id, MessageId::kTeamPing);
	TeamPing out;
	ASSERT_TRUE(decode_team_ping_relay(r, out));
	EXPECT_EQ(out.actor, 3);
	EXPECT_EQ(out.x_dm, -1234);
	EXPECT_EQ(out.z_dm, 5678);

	ByteWriter far;
	EXPECT_FALSE(encode_team_ping_request(TeamPing{-1, kTeamPingMaxDm + 1, 0}, far));
	EXPECT_EQ(far.size(), 0u);

	ByteWriter trailing;
	ASSERT_TRUE(encode_team_ping_request(TeamPing{-1, 10, 20}, trailing));
	std::vector<uint8_t> bytes = trailing.data();
	bytes.push_back(0);
	ByteReader tr(bytes);
	ASSERT_TRUE(read_id(tr, id));
	EXPECT_FALSE(decode_team_ping_request(tr, out));
}

// Ana and Cy squad 1, Bo squad 2, standing still.
void ping_roster(Roster &r) {
	std::string err;
	EXPECT_TRUE(combat::read_text_file(repo_dir::repo() + "/netcode/tests/fixtures/levels/raid_down.json", r.level, err))
			<< err;
	r.level_file = "netcode/tests/fixtures/levels/raid_down.json";
	r.players.clear();
	r.players.push_back({"ana", 1, 101, {}, combat::SpawnSpot{0, 0, 0}});
	r.players.push_back({"cy", 1, 202, {}, combat::SpawnSpot{4, combat::Real(1.5), 90}});
	r.players.push_back({"bo", 2, 303, {}, combat::SpawnSpot{0, combat::Real(-1.5), 180}});
	r.director.clear();
}

LocalInput stand(uint64_t) { return LocalInput{}; }

TEST(TeamPing, APingReachesTheSendersTeammatesOnly) {
	Rig rig("80", ping_roster);
	Player &ana = rig.add(101, stand, 0);
	Player &cy = rig.add(202, stand, 3000);
	Player &bo = rig.add(303, stand, 7000);
	rig.run_until_host_at(60, 40000);
	rig.run_until_confirmed(60);

	ASSERT_TRUE(ana.session->send_team_ping(-42, 315));
	EXPECT_FALSE(ana.session->send_team_ping(kTeamPingMaxDm + 1, 0));
	rig.run_until_host_at(90, 40000);
	rig.run_until_confirmed(90);

	const std::vector<TeamPing> cy_got = cy.session->take_team_pings();
	ASSERT_EQ(cy_got.size(), 1u);
	EXPECT_EQ(cy_got[0].actor, 0);
	EXPECT_EQ(cy_got[0].x_dm, -42);
	EXPECT_EQ(cy_got[0].z_dm, 315);
	EXPECT_TRUE(bo.session->take_team_pings().empty());
	EXPECT_TRUE(ana.session->take_team_pings().empty());
	EXPECT_TRUE(cy.session->take_team_pings().empty()); // taken once
	EXPECT_EQ(rig.host.counters().team_pings, 1u);
	EXPECT_EQ(rig.host.counters().bad_packets, 0u);
	const std::vector<RaidNote> notes = rig.host.take_notes(); // the pilot's log keeps the relayed ping
	ASSERT_EQ(notes.size(), 1u);
	EXPECT_EQ(notes[0].kind, RaidNote::Kind::kPing);
	EXPECT_EQ(notes[0].player, 0);
	EXPECT_EQ(notes[0].name, "ana");
	EXPECT_EQ(notes[0].team, 1);
	EXPECT_EQ(notes[0].x_dm, -42);
	EXPECT_EQ(notes[0].z_dm, 315);
	for (const Player *p : {&ana, &cy, &bo}) {
		EXPECT_EQ(p->session->counters().mismatches, 0u) << p->session->local_actor();
	}
}

TEST(TeamPing, PingsCloserTogetherThanTheGapAreDropped) {
	Rig rig("80", ping_roster);
	Player &ana = rig.add(101, stand, 0);
	Player &cy = rig.add(202, stand, 3000);
	rig.run_until_host_at(60, 40000);
	rig.run_until_confirmed(60);
	ASSERT_TRUE(ana.session->send_team_ping(1, 1));
	ASSERT_TRUE(ana.session->send_team_ping(2, 2)); // the same frame: under kTeamPingMinGapUs
	rig.run_until_host_at(90, 40000);
	rig.run_until_confirmed(90);
	EXPECT_EQ(cy.session->take_team_pings().size(), 1u);
	EXPECT_EQ(rig.host.counters().team_pings, 1u);
	EXPECT_EQ(rig.host.take_notes().size(), 1u); // a dropped ping is not logged
}

// The pilot's raid log lines (docs/playtests/squad-return-pilot): a note's line, coordinates on a ping only.
TEST(TeamPing, ANoteBecomesItsRaidLogLine) {
	const nlohmann::json ping = raid_note_line(RaidNote{RaidNote::Kind::kPing, 812, 2, "cy", 1, -42, 315});
	EXPECT_EQ(ping, (nlohmann::json{{"t", 812}, {"ev", "ping"}, {"actor", 2}, {"name", "cy"}, {"team", 1},
							{"x_dm", -42}, {"z_dm", 315}}));
	const nlohmann::json watch = raid_note_line(RaidNote{RaidNote::Kind::kWatchEnd, 900, 0, "ana", 1, 7, 7});
	EXPECT_EQ(watch, (nlohmann::json{{"t", 900}, {"ev", "watch_end"}, {"actor", 0}, {"name", "ana"}, {"team", 1}}));
	EXPECT_EQ(raid_note_line(RaidNote{RaidNote::Kind::kWatchStart, 1, 0, "a", 1, 0, 0})["ev"], "watch_start");
	EXPECT_EQ(raid_note_line(RaidNote{RaidNote::Kind::kDrop, 1, 0, "a", 1, 0, 0})["ev"], "drop");
	EXPECT_EQ(raid_note_line(RaidNote{RaidNote::Kind::kRejoin, 1, 0, "a", 1, 0, 0})["ev"], "rejoin");
}

} // namespace
} // namespace net
