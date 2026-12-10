// The lobby's account requests (#1889) and the market's view (#1799): see net/lobby.h, Account requests. Beside lobby.cpp, as lobby_friends.cpp is.
#include "net/lobby.h"

#include <nlohmann/json.hpp>

namespace net {

namespace {

std::string normalize_squad_class_id(std::string_view raw) {
	if (raw == "player" || raw == "sword" || raw == "swordmaster") return "sword";
	if (raw == "z_archer" || raw == "archer" || raw == "ranger") return "archer";
	if (raw == "wizard" || raw == "mage") return "wizard";
	return std::string(raw);
}

} // namespace

void Lobby::on_account(const std::string &name, const AccountMessage &request) {
	Player &player = players_.at(name);
	const std::string refusal = player.raid != 0
			? std::string("In a raid.")
			: saves_.account(name, request.rev, request.rid, AccountOp{request.op, request.args});
	if (refusal.empty()) {
		if (request.op == "switch_hero") {
			const nlohmann::json args = nlohmann::json::parse(request.args, nullptr, false);
			if (args.is_object() && args.contains("class") && args["class"].is_string()) {
				player.class_id = normalize_squad_class_id(args["class"].get<std::string>());
				touch_squad(player.squad);
				send_skills(name);
			}
		}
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
