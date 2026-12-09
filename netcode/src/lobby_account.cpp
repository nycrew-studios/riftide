// The lobby's account requests (#1889) and the market's view (#1799): see net/lobby.h, Account requests. Beside lobby.cpp, as lobby_friends.cpp is.
#include "net/lobby.h"

namespace net {

void Lobby::on_account(const std::string &name, const AccountMessage &request) {
	const Player &player = players_.at(name);
	const std::string refusal = player.raid != 0
			? std::string("In a raid.")
			: saves_.account(name, request.rev, request.rid, AccountOp{request.op, request.args});
	if (refusal.empty()) {
		send_save(name, request.rid);
		return;
	}
	LobbyMessage refused;
	refused.id = MessageId::kRefused;
	refused.about = MessageId::kAccount;
	refused.text = refusal;
	send(player.peer, refused);
}

void Lobby::on_market_query(const std::string &name) {
	const Player &player = players_.at(name);
	std::string view;
	const std::string refusal = player.raid != 0 ? std::string("In a raid.") : saves_.market_view(name, view);
	std::vector<uint8_t> bytes;
	if (refusal.empty() && encode_market_text(MessageId::kMarket, view, bytes)) {
		transport_.send(player.peer, kChannelReliable, bytes);
		return;
	}
	LobbyMessage refused;
	refused.id = MessageId::kRefused;
	refused.about = MessageId::kMarketQuery;
	refused.text = refusal.empty() ? "save" : refusal;
	send(player.peer, refused);
}

} // namespace net
