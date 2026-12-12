// The wire's messages in one table (#2084): every MessageId once, with its name, who sends it to whom, the codec
// that writes its body and whether the game sees it. read_id, decode_lobby, the lobby's check of what a player may
// send, and the game's client (gdextension/src/net_client.cpp: the "type" a message has in GDScript, what send()
// takes, a refusal's "about") read it; netcode/tests/messages_test.cpp checks each id against the enum, its codec and
// game/net/net.gd. A new message is a MessageId and a row here.
#pragma once

#include "net/protocol.h"

#include <cstdint>
#include <string_view>

namespace net {

enum class Route : uint8_t {
	kToLobby,   // a client's request to the lobby
	kFromLobby, // the lobby's answer or news to a client
	kToRaid,    // a client to its raid host
	kFromRaid,  // the raid host to a client
};

enum class Codec : uint8_t {
	kLobby,      // encode_lobby / decode_lobby (LobbyMessage)
	kSave,       // encode_save / decode_save (#1886)
	kAccount,    // encode_account / decode_account (#1889)
	kMarketText, // encode_market_text / decode_market_text (#1799)
	kRaid,       // the raid's own: encode_join, encode_raid_hello, encode_inputs_packet, ... (protocol.h)
};

struct MessageInfo {
	MessageId id;
	const char *name; // snake_case; GDScript's "type" for a message the game sees
	Route route;
	Codec codec;
	bool game; // NetClient hands it to the game ({type: name, ...}) or takes it from the game's send()
};

inline constexpr MessageInfo kMessages[] = {
		{MessageId::kHello, "hello", Route::kToLobby, Codec::kLobby, false}, // NetClient's connect_lobby sends it
		{MessageId::kInvite, "invite", Route::kToLobby, Codec::kLobby, true},
		{MessageId::kAccept, "accept", Route::kToLobby, Codec::kLobby, true},
		{MessageId::kDecline, "decline", Route::kToLobby, Codec::kLobby, true},
		{MessageId::kLeave, "leave", Route::kToLobby, Codec::kLobby, true},
		{MessageId::kReady, "ready", Route::kToLobby, Codec::kLobby, true},
		{MessageId::kProfile, "profile", Route::kToLobby, Codec::kLobby, true},
		{MessageId::kFriendRequest, "friend_request", Route::kToLobby, Codec::kLobby, true},
		{MessageId::kFriendAccept, "friend_accept", Route::kToLobby, Codec::kLobby, true},
		{MessageId::kFriendDecline, "friend_decline", Route::kToLobby, Codec::kLobby, true},
		{MessageId::kFriendRemove, "friend_remove", Route::kToLobby, Codec::kLobby, true},
		{MessageId::kSkill, "skill", Route::kToLobby, Codec::kLobby, true},
		{MessageId::kSkillBar, "skill_bar", Route::kToLobby, Codec::kLobby, true},
		{MessageId::kAccount, "account", Route::kToLobby, Codec::kAccount, true},
		{MessageId::kMarketQuery, "market_query", Route::kToLobby, Codec::kMarketText, true},
		{MessageId::kWelcome, "welcome", Route::kFromLobby, Codec::kLobby, true},
		{MessageId::kRefused, "refused", Route::kFromLobby, Codec::kLobby, true},
		{MessageId::kInvited, "invited", Route::kFromLobby, Codec::kLobby, true},
		{MessageId::kLobby, "lobby", Route::kFromLobby, Codec::kLobby, true},
		{MessageId::kRaidStart, "raid_start", Route::kFromLobby, Codec::kLobby, true},
		{MessageId::kRaidResult, "raid_result", Route::kFromLobby, Codec::kLobby, true},
		{MessageId::kFriends, "friends", Route::kFromLobby, Codec::kLobby, true},
		{MessageId::kSkills, "skills", Route::kFromLobby, Codec::kLobby, true},
		{MessageId::kSave, "save", Route::kFromLobby, Codec::kSave, true},
		{MessageId::kMarket, "market", Route::kFromLobby, Codec::kMarketText, true},
		{MessageId::kJoin, "join", Route::kToRaid, Codec::kRaid, false},
		{MessageId::kJoined, "joined", Route::kFromRaid, Codec::kRaid, false}, // the game gets NetClient's raid_joined
		{MessageId::kLoaded, "loaded", Route::kToRaid, Codec::kRaid, false},
		{MessageId::kInputs, "inputs", Route::kToRaid, Codec::kRaid, false},
		{MessageId::kTick, "tick", Route::kFromRaid, Codec::kRaid, false},
		{MessageId::kSnapshotRequest, "snapshot_request", Route::kToRaid, Codec::kRaid, false}, // either side sends it
		{MessageId::kSnapshot, "snapshot", Route::kFromRaid, Codec::kRaid, false},
		{MessageId::kResult, "result", Route::kFromRaid, Codec::kRaid, true},
		{MessageId::kQuit, "quit", Route::kToRaid, Codec::kRaid, false},
		{MessageId::kTeamPing, "team_ping", Route::kToRaid, Codec::kRaid, false}, // either side sends it
		{MessageId::kMarkView, "mark_view", Route::kFromRaid, Codec::kRaid, false},
};

// What NetClient's poll() hands the game beside the messages: its own news, never on the wire.
inline constexpr const char *kClientRaidJoined = "raid_joined"; // the raid's joined and its first snapshot are in
inline constexpr const char *kClientRaidLost = "raid_lost";     // the raid's connection dropped
inline constexpr const char *kClientLobbyLost = "lobby_lost";   // the lobby's connection dropped
inline constexpr const char *kClientEvents[] = {kClientRaidJoined, kClientRaidLost, kClientLobbyLost};

// The row of `id`; nullptr for a byte that names no message.
constexpr const MessageInfo *message_info(MessageId id) {
	for (const MessageInfo &m : kMessages) {
		if (m.id == id) {
			return &m;
		}
	}
	return nullptr;
}

// The row named `name`; nullptr for a name no message has.
constexpr const MessageInfo *message_named(std::string_view name) {
	for (const MessageInfo &m : kMessages) {
		if (name == m.name) {
			return &m;
		}
	}
	return nullptr;
}

// The name of `id`; "" for a byte that names no message.
constexpr const char *message_name(MessageId id) {
	const MessageInfo *m = message_info(id);
	return m == nullptr ? "" : m->name;
}

} // namespace net
