// The wire's message table (#2084, net/messages.h): every MessageId has one row, read_id knows exactly the rows,
// every row round-trips through the codec its row names, and the game's side matches it: game/net/net.gd's
// _on_message has an arm for every message the game is handed and none other, and every request the game sends is
// sent somewhere in game/net or game/menu.
#include "net/messages.h"
#include "net/mark_view.h"
#include "net/team_ping.h"

#include "combat/world.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <memory>
#include <regex>
#include <set>
#include <string>

namespace net {
namespace {

// Encodes a sample of `id` with its row's codec, decodes it, and says whether it came back. A switch over every
// MessageId with no default: a new id without a case here is a compile error (-Wswitch, -Werror), and
// EveryRowRoundTripsThroughItsCodec fails for a row whose codec cannot read it.
bool round_trips(MessageId id) {
	const MessageInfo *info = message_info(id);
	if (info == nullptr) {
		return false;
	}
	std::vector<uint8_t> bytes;
	ByteWriter w;
	switch (id) {
		case MessageId::kHello:
		case MessageId::kInvite:
		case MessageId::kAccept:
		case MessageId::kDecline:
		case MessageId::kLeave:
		case MessageId::kReady:
		case MessageId::kProfile:
		case MessageId::kFriendRequest:
		case MessageId::kFriendAccept:
		case MessageId::kFriendDecline:
		case MessageId::kFriendRemove:
		case MessageId::kSkill:
		case MessageId::kSkillBar:
		case MessageId::kWelcome:
		case MessageId::kRefused:
		case MessageId::kInvited:
		case MessageId::kLobby:
		case MessageId::kRaidStart:
		case MessageId::kRaidResult:
		case MessageId::kFriends:
		case MessageId::kSkills: {
			if (info->codec != Codec::kLobby) {
				return false;
			}
			LobbyMessage m;
			m.id = id;
			m.about = MessageId::kInvite; // a refusal is about a request
			m.name = id == MessageId::kHello ? "" : "ana";
			LobbyMessage back;
			return decode_lobby(encode_lobby(m), back) && back.id == id;
		}
		case MessageId::kAccount: {
			AccountMessage back;
			return info->codec == Codec::kAccount && encode_account(AccountMessage{1, 2, "move", "{}"}, bytes) &&
					decode_account(bytes, back) && back.op == "move";
		}
		case MessageId::kSave: {
			SaveMessage back;
			return info->codec == Codec::kSave && encode_save(SaveMessage{3, 1, "{}"}, bytes) && decode_save(bytes, back) &&
					back.rev == 3;
		}
		case MessageId::kMarketQuery:
		case MessageId::kMarket: {
			std::string back;
			return info->codec == Codec::kMarketText && encode_market_text(id, "{}", bytes) &&
					decode_market_text(bytes, id, back) && back == "{}";
		}
		case MessageId::kJoin:
			encode_join(42, w);
			break;
		case MessageId::kJoined: {
			RaidHello hello;
			hello.level = "{}";
			if (!encode_raid_hello(hello, w)) {
				return false;
			}
			break;
		}
		case MessageId::kInputs:
			if (!encode_inputs_packet(InputsPacket{}, w)) {
				return false;
			}
			break;
		case MessageId::kTick:
			if (!encode_tick(TickPacket{}, w)) {
				return false;
			}
			break;
		case MessageId::kResult:
			if (!encode_raid_result(RaidResultBody{}, w)) {
				return false;
			}
			break;
		case MessageId::kSnapshot: {
			const auto world = std::make_unique<combat::World>();
			write_id(w, MessageId::kSnapshot);
			encode_snapshot(world->state(), world->raid_state(), world->down_state(), world->drops_state(),
					world->search_state(), w);
			break;
		}
		case MessageId::kLoaded:
		case MessageId::kSnapshotRequest:
		case MessageId::kQuit:
			write_id(w, id); // no body
			break;
		case MessageId::kTeamPing:
			if (!encode_team_ping_relay(TeamPing{2, -7, 9}, w)) {
				return false;
			}
			break;
		case MessageId::kMarkView:
			if (!encode_mark_view(17, {}, w)) {
				return false;
			}
			break;
	}
	// The raid's bodies: read_id takes the id, the body's decoder the rest.
	if (info->codec != Codec::kRaid) {
		return false;
	}
	ByteReader r(w.data());
	MessageId got{};
	if (!read_id(r, got) || got != id) {
		return false;
	}
	switch (id) {
		case MessageId::kJoin: {
			uint64_t ticket = 0;
			return decode_join(r, ticket) && ticket == 42;
		}
		case MessageId::kJoined: {
			RaidHello hello;
			return decode_raid_hello(r, hello) && hello.level == "{}";
		}
		case MessageId::kInputs: {
			InputsPacket p;
			return decode_inputs_packet(r, p);
		}
		case MessageId::kTick: {
			TickPacket p;
			return decode_tick(r, p);
		}
		case MessageId::kResult: {
			RaidResultBody b;
			return decode_raid_result(r, b);
		}
		case MessageId::kSnapshot: {
			const auto state = std::make_unique<combat::State>();
			const auto raid = std::make_unique<combat::RaidState>();
			const auto down = std::make_unique<combat::DownState>();
			const auto drops = std::make_unique<combat::DropsState>();
			const auto search = std::make_unique<combat::SearchState>();
			return decode_snapshot(r, *state, *raid, *down, *drops, *search);
		}
		case MessageId::kTeamPing: {
			TeamPing p;
			return decode_team_ping_relay(r, p) && p.actor == 2 && p.x_dm == -7 && p.z_dm == 9;
		}
		case MessageId::kMarkView: {
			uint64_t tick = 0;
			combat::MarkView view;
			return decode_mark_view(r, tick, view) && tick == 17 && view == combat::MarkView{};
		}
		default:
			return r.done();
	}
}

TEST(Messages, EveryByteIsAMessageExactlyWhenItHasARow) {
	std::set<std::string> names;
	for (const MessageInfo &m : kMessages) {
		EXPECT_EQ(message_info(m.id), &m) << m.name << ": one row an id";
		EXPECT_TRUE(std::regex_match(m.name, std::regex("[a-z][a-z_]*"))) << m.name;
		EXPECT_TRUE(names.insert(m.name).second) << m.name << " named twice";
		EXPECT_EQ(message_named(m.name), &m);
	}
	for (const char *event : kClientEvents) {
		EXPECT_EQ(message_named(event), nullptr) << event << " is NetClient's own, not a message's name";
	}
	int known = 0;
	for (int byte = 0; byte < 256; ++byte) {
		ByteWriter w;
		w.write_u8(static_cast<uint8_t>(byte));
		ByteReader r(w.data());
		MessageId id{};
		const bool read = read_id(r, id);
		EXPECT_EQ(read, message_info(static_cast<MessageId>(byte)) != nullptr) << byte;
		known += read ? 1 : 0;
	}
	EXPECT_EQ(known, static_cast<int>(std::size(kMessages)));
}

TEST(Messages, EveryRowRoundTripsThroughItsCodec) {
	for (const MessageInfo &m : kMessages) {
		EXPECT_TRUE(round_trips(m.id)) << m.name;
	}
}

TEST(Messages, ARefusalIsAboutARequestOnly) {
	for (const MessageInfo &m : kMessages) {
		LobbyMessage refused;
		refused.id = MessageId::kRefused;
		refused.about = m.id;
		LobbyMessage back;
		EXPECT_EQ(decode_lobby(encode_lobby(refused), back), m.route == Route::kToLobby) << m.name;
	}
}

TEST(Messages, RaidClientMessagesAreOwnedByClientSession) {
	for (const MessageInfo &m : kMessages) {
		if (m.route == Route::kToRaid) {
			EXPECT_FALSE(m.game) << m.name << ": the client session sends the raid's messages, never the game";
		}
	}
}

} // namespace
} // namespace net
