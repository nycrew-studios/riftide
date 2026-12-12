#include "net/lobby.h"
#include "net/messages.h"

#include "net/bytes.h"

#include "combat/bots.h"

#include <algorithm>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <nlohmann/json.hpp>

namespace net {

namespace {

constexpr int64_t kMicrosPerSecond = 1000000;

bool ends_with(std::string_view value, std::string_view suffix) {
	return value.size() >= suffix.size() && value.substr(value.size() - suffix.size()) == suffix;
}

bool read_optional_bool(const nlohmann::json &obj, const char *key, bool fallback, bool &out) {
	const auto it = obj.find(key);
	if (it == obj.end()) {
		out = fallback;
		return true;
	}
	if (!it->is_boolean()) {
		return false;
	}
	out = it->get<bool>();
	return true;
}

bool read_optional_u32(const nlohmann::json &obj, const char *key, uint32_t low, uint32_t high, uint32_t fallback, uint32_t &out) {
	const auto it = obj.find(key);
	if (it == obj.end()) {
		out = fallback;
		return true;
	}
	if (!it->is_number_unsigned() || it->get<uint64_t>() < low || it->get<uint64_t>() > high) {
		return false;
	}
	out = static_cast<uint32_t>(it->get<uint64_t>());
	return true;
}

// "bot_fill": exactly {"enabled", "level"}; out is the level, or -1 when not enabled.
bool read_bot_fill(const nlohmann::json &lobby, int32_t &out) {
	const auto it = lobby.find("bot_fill");
	if (it == lobby.end() || !it->is_object() || it->size() != 2) {
		return false;
	}
	const auto enabled = it->find("enabled");
	const auto level = it->find("level");
	if (enabled == it->end() || !enabled->is_boolean() || level == it->end() || !level->is_string()) {
		return false;
	}
	const int parsed = combat::bot_level_from_name(level->get<std::string>());
	out = enabled->get<bool>() ? parsed : -1;
	return parsed >= 0;
}

bool read_config_field(const nlohmann::json &lobby, const char *key, uint32_t low, uint32_t high, uint32_t &out) {
	const auto it = lobby.find(key);
	if (it == lobby.end() || !it->is_number_unsigned() || it->get<uint64_t>() < low || it->get<uint64_t>() > high) {
		return false;
	}
	out = static_cast<uint32_t>(it->get<uint64_t>());
	return true;
}

} // namespace

bool parse_lobby_config(std::string_view json_text, LobbyConfig &out, std::string &error) {
	const nlohmann::json doc = nlohmann::json::parse(json_text, nullptr, false);
	const auto lobby = doc.is_object() ? doc.find("lobby") : doc.end();
	if (doc.is_discarded() || !doc.is_object() || lobby == doc.end() || !lobby->is_object()) {
		error = "net.json: no \"lobby\" object";
		return false;
	}
	for (const auto &[key, _] : lobby->items()) {
		if (key != "squads" && key != "squad_size" && key != "queue_wait_s" && key != "bot_fill" &&
				key != "brackets" && key != "open_gear_entry" && key != "queues" && key != "level_policies") {
			error = "net.json: unexpected key \"" + key + "\" in \"lobby\"";
			return false;
		}
	}
	LobbyConfig parsed;
	// squads is at most 64: a team is a byte, and 64 squads of 16 is far past a raid's 128 actors.
	if (!read_config_field(*lobby, "squads", 1, 64, parsed.squads) ||
			!read_config_field(*lobby, "squad_size", 1, 16, parsed.squad_size) ||
			!read_config_field(*lobby, "queue_wait_s", 1, 3600, parsed.queue_wait_s) ||
			!read_bot_fill(*lobby, parsed.bot_fill) ||
			!read_optional_bool(*lobby, "open_gear_entry", false, parsed.open_gear_entry)) {
		error = "net.json: \"lobby\" needs squads (1 to 64), squad_size (1 to 16), queue_wait_s (1 to 3600) "
				"and bot_fill {\"enabled\": true or false, \"level\": \"easy\", \"normal\" or \"hard\"}";
		return false;
	}
	if (const auto brackets = lobby->find("brackets"); brackets != lobby->end() && !brackets->is_null()) { // #2000
		const bool enabled = brackets->is_object() ? brackets->value("enabled", true) : true;
		if (brackets->is_object() && !brackets->contains("enabled")) {
			// legacy strict format
		} else if (brackets->is_object() && !brackets->at("enabled").is_boolean()) {
			error = "net.json: \"lobby\" brackets.enabled must be boolean";
			return false;
		}
		if (enabled) {
			const nlohmann::json bounds = brackets->value("bounds", nlohmann::json());
			const nlohmann::json names = brackets->value("names", nlohmann::json());
			const nlohmann::json merge = brackets->value("merge_s", nlohmann::json());
			bool ok = brackets->is_object() && bounds.is_array() && !bounds.empty() && names.is_array() &&
					names.size() == bounds.size() + 1 && merge.is_number_integer() && merge >= 1 && merge <= 3600;
			for (size_t i = 0; ok && i < bounds.size(); ++i) {
				ok = bounds[i].is_number_integer() && bounds[i] > 0 && (i == 0 || bounds[i] > bounds[i - 1]);
				parsed.bracket_bounds.push_back(ok ? bounds[i].get<int64_t>() : 0);
			}
			if (!ok) {
				error = "net.json: \"lobby\" brackets is {bounds: rising gold values, names: one more than bounds, "
						"merge_s: 1 to 3600}";
				return false;
			}
			parsed.bracket_merge_s = merge.get<uint32_t>();
		}
	}
	if (parsed.bot_fill >= 0 && parsed.squads * parsed.squad_size > combat::kMaxPlayers) {
		error = "net.json: \"lobby\" bot_fill needs squads * squad_size players at most " +
				std::to_string(combat::kMaxPlayers);
		return false;
	}
	if (const auto queues = lobby->find("queues"); queues != lobby->end()) {
		if (!queues->is_object()) {
			error = "net.json: \"lobby\" queues must be an object";
			return false;
		}
		for (const auto &[qname, qval] : queues->items()) {
			if (!qval.is_object()) {
				error = "net.json: queue \"" + qname + "\" must be an object";
				return false;
			}
			QueueRule rule;
			if (!read_config_field(qval, "squad_size", 1, 16, rule.squad_size) ||
					!read_config_field(qval, "squads", 1, 64, rule.squads) ||
					!read_optional_u32(qval, "min_squads", 1, rule.squads, rule.squads, rule.min_squads) ||
					!read_optional_u32(qval, "queue_wait_s", 1, 3600, parsed.queue_wait_s, rule.queue_wait_s) ||
					!read_optional_u32(qval, "raid_duration_s", combat::phase1::kRaidMinDurationS, combat::phase1::kRaidMaxDurationS, 0, rule.raid_duration_s) ||
					!read_optional_bool(qval, "open_gear_entry", true, rule.open_gear_entry) ||
					!read_optional_bool(qval, "fill_squad", rule.squad_size > 1, rule.fill_squad)) {
				error = "net.json: invalid queue \"" + qname + "\" settings";
				return false;
			}
			if (rule.squads * rule.squad_size > combat::phase1::kEngineMaxPlayers) {
				error = "net.json: queue \"" + qname + "\" exceeds engine max players (" +
						std::to_string(combat::phase1::kEngineMaxPlayers) + ")";
				return false;
			}
			parsed.queues[qname] = rule;
		}
	}
	if (const auto policies = lobby->find("level_policies"); policies != lobby->end()) {
		if (!policies->is_object()) {
			error = "net.json: \"lobby\" level_policies must be an object";
			return false;
		}
		for (const auto &[pname, pval] : policies->items()) {
			if (!pval.is_object()) {
				error = "net.json: level policy \"" + pname + "\" must be an object";
				return false;
			}
			LevelPolicy policy;
			const auto tier = pval.find("tier");
			if (tier == pval.end() || !tier->is_string()) {
				error = "net.json: level policy \"" + pname + "\" requires tier";
				return false;
			}
			policy.tier = tier->get<std::string>();
			if (policy.tier != "frontier" && policy.tier != "high_risk" && policy.tier != "legacy") {
				error = "net.json: level policy \"" + pname + "\" invalid tier \"" + policy.tier + "\"";
				return false;
			}
			if (const auto q = pval.find("queue"); q != pval.end()) {
				if (!q->is_string()) {
					error = "net.json: level policy \"" + pname + "\" queue must be a string";
					return false;
				}
				policy.queue = q->get<std::string>();
				if (!policy.queue.empty() && !parsed.queues.empty() && parsed.queues.count(policy.queue) == 0) {
					error = "net.json: level policy \"" + pname + "\" references unknown queue \"" + policy.queue + "\"";
					return false;
				}
			}
			if (!read_optional_bool(pval, "allow_bot_fill", policy.tier != "high_risk", policy.allow_bot_fill) ||
					!read_optional_bool(pval, "verified_raider_required", policy.tier == "high_risk", policy.verified_raider_required) ||
					!read_optional_bool(pval, "open_gear_entry", true, policy.open_gear_entry)) {
				error = "net.json: invalid boolean field in level policy \"" + pname + "\"";
				return false;
			}
			if (policy.tier == "high_risk" && policy.allow_bot_fill) {
				error = "net.json: high_risk level policy \"" + pname + "\" cannot enable allow_bot_fill";
				return false;
			}
			if (const auto fl = pval.find("floor"); fl != pval.end()) {
				if (!fl->is_string()) {
					error = "net.json: level policy \"" + pname + "\" floor must be a string";
					return false;
				}
				policy.floor = fl->get<std::string>();
			}
			parsed.level_policies[pname] = std::move(policy);
		}
	}
	if (const auto public_levels = doc.find("public_levels"); public_levels != doc.end()) {
		const auto levels = doc.find("levels");
		if (!public_levels->is_array() || levels == doc.end() || !levels->is_object()) {
			error = "net.json: public_levels must list presets from levels";
			return false;
		}
		for (const auto &value : *public_levels) {
			const std::string preset = value.is_string() ? value.get<std::string>() : std::string();
			if (preset.empty() || preset.size() > kMaxPresetBytes || !valid_preset_id(preset) || !levels->contains(preset) ||
					std::find(parsed.public_levels.begin(), parsed.public_levels.end(), preset) != parsed.public_levels.end()) {
				error = "net.json: public_levels must list distinct presets from levels";
				return false;
			}
			parsed.public_levels.push_back(preset);
		}
	}
	out.squads = parsed.squads; // the join code is the server's own, not the file's
	out.squad_size = parsed.squad_size;
	out.queue_wait_s = parsed.queue_wait_s;
	out.bot_fill = parsed.bot_fill;
	out.public_levels = std::move(parsed.public_levels);
	out.bracket_bounds = std::move(parsed.bracket_bounds);
	out.bracket_merge_s = parsed.bracket_merge_s;
	out.open_gear_entry = parsed.open_gear_entry;
	out.queues = std::move(parsed.queues);
	out.level_policies = std::move(parsed.level_policies);
	return true;
}

const LevelPolicy *resolve_level_policy(const LobbyConfig &config, const std::string &preset) {
	if (preset.empty()) {
		return nullptr;
	}
	const auto it = config.level_policies.find(preset);
	return it != config.level_policies.end() ? &it->second : nullptr;
}

bool resolve_queue_rule(const LobbyConfig &config, const std::string &preset, std::string &queue_id, QueueRule &out) {
	queue_id.clear();
	const LevelPolicy *policy = resolve_level_policy(config, preset);
	if (policy != nullptr && !policy->queue.empty()) {
		const auto qit = config.queues.find(policy->queue);
		if (qit != config.queues.end()) {
			queue_id = qit->first;
			out = qit->second;
			return true;
		}
	}
	if (ends_with(preset, "_solos")) {
		const auto qit = config.queues.find("macro_solos");
		if (qit != config.queues.end()) {
			queue_id = qit->first;
			out = qit->second;
			return true;
		}
	} else if (ends_with(preset, "_trios")) {
		const auto qit = config.queues.find("macro_trios");
		if (qit != config.queues.end()) {
			queue_id = qit->first;
			out = qit->second;
			return true;
		}
	}
	out.squad_size = config.squad_size;
	out.min_squads = config.squads;
	out.squads = config.squads;
	out.queue_wait_s = config.queue_wait_s;
	out.raid_duration_s = 0;
	out.open_gear_entry = config.open_gear_entry || config.bracket_bounds.empty();
	out.fill_squad = config.squad_size > 1;
	return false;
}

bool preset_allows_bot_fill(const LobbyConfig &config, const std::string &preset) {
	const LevelPolicy *policy = resolve_level_policy(config, preset);
	if (policy != nullptr) {
		return policy->tier != "high_risk" && policy->allow_bot_fill;
	}
	if (preset.rfind("obsidian_citadel", 0) == 0) {
		return false;
	}
	return true;
}

bool preset_uses_open_gear_entry(const LobbyConfig &config, const std::string &preset) {
	if (config.open_gear_entry || config.bracket_bounds.empty()) {
		return true;
	}
	const LevelPolicy *policy = resolve_level_policy(config, preset);
	if (policy != nullptr) {
		return policy->open_gear_entry;
	}
	std::string queue_id;
	QueueRule rule;
	if (resolve_queue_rule(config, preset, queue_id, rule)) {
		return rule.open_gear_entry;
	}
	return false;
}

bool load_lobby_config(const std::string &path, LobbyConfig &out, std::string &error) {
	std::ifstream file(path, std::ios::binary);
	if (!file) {
		error = "cannot read " + path;
		return false;
	}
	const std::string text((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
	return parse_lobby_config(text, out, error);
}

Lobby::Lobby(Transport &transport, RaidStarter &starter, SaveStore &saves, LobbyConfig config,
		const combat::PoseTexts &texts) :
		transport_(transport),
		starter_(starter),
		saves_(saves),
		config_(std::move(config)),
		hello_(make_hello({}, {}, texts)) {}

uint32_t Lobby::raid_of(std::string_view name) const {
	const auto it = players_.find(name);
	return it == players_.end() ? 0 : it->second.raid;
}

void Lobby::update() {
	std::vector<NetEvent> events;
	transport_.poll(events);
	for (const NetEvent &event : events) {
		switch (event.kind) {
			case NetEvent::Kind::kConnected:
				waiting_.emplace(event.peer, transport_.clock().now_us());
				break;
			case NetEvent::Kind::kDisconnected:
				on_drop(event.peer);
				break;
			case NetEvent::Kind::kPacket:
				if (event.channel != kChannelReliable) {
					kick(event.peer);
				} else {
					on_packet(event.peer, event.bytes);
				}
				break;
		}
	}
	const int64_t hello_by_us = transport_.clock().now_us() - kHelloTimeoutMs * 1000;
	std::vector<PeerId> silent;
	for (const auto &[peer, since_us] : waiting_) {
		if (since_us < hello_by_us) {
			silent.push_back(peer);
		}
	}
	for (const PeerId peer : silent) {
		kick(peer);
	}
	std::vector<RaidReport> reports;
	starter_.poll(reports);
	for (const RaidReport &report : reports) {
		on_report(report);
	}
	start_due();
	if (!queue_.empty()) {
		const int64_t now_s = transport_.clock().now_us() / kMicrosPerSecond;
		if (now_s != last_queue_tick_s_) {
			last_queue_tick_s_ = now_s;
			all_changed_ = true;
		}
	} else {
		last_queue_tick_s_ = -1;
	}
	flush();
}

void Lobby::on_packet(PeerId peer, std::span<const uint8_t> bytes) {
	if (!bytes.empty() && bytes[0] == static_cast<uint8_t>(MessageId::kMarketQuery)) { // #1799: its own codec
		std::string filters;
		const auto it = by_peer_.find(peer);
		if (!decode_market_text(bytes, MessageId::kMarketQuery, filters) || waiting_.count(peer) != 0) {
			kick(peer);
		} else if (it != by_peer_.end()) {
			on_market_query(it->second);
		}
		return;
	}
	if (!bytes.empty() && bytes[0] == static_cast<uint8_t>(MessageId::kAccount)) { // #1889: its own codec
		AccountMessage request;
		const auto it = by_peer_.find(peer);
		if (!decode_account(bytes, request) || waiting_.count(peer) != 0) {
			kick(peer);
		} else if (it != by_peer_.end()) {
			on_account(it->second, request);
		}
		return;
	}
	LobbyMessage message;
	if (!decode_lobby(bytes, message)) {
		kick(peer);
		return;
	}
	if (waiting_.count(peer) != 0) {
		if (message.id == MessageId::kHello) {
			on_hello(peer, message);
		} else {
			kick(peer);
		}
		return;
	}
	const auto it = by_peer_.find(peer);
	if (it == by_peer_.end()) {
		return; // already turned away or kicked
	}
	if (message.id == MessageId::kHello || message_info(message.id)->route != Route::kToLobby) {
		kick(peer); // a second hello, or a message only the lobby sends (net/messages.h)
		return;
	}
	const std::string name = it->second;
	on_request(name, message);
}

void Lobby::on_hello(PeerId peer, const LobbyMessage &hello) {
	waiting_.erase(peer);
	const std::string differs = check_hello(hello_, hello.hello);
	if (!differs.empty()) {
		const bool is_data = differs != "protocol" && differs != "core version" && differs != "sizeof(State)" &&
				differs != "sizeof(RaidState)";
		turn_away(peer, is_data ? "data: " + differs : "version");
		return;
	}
	std::string name;
	if (!canonical_name(hello.hello.name, name)) {
		turn_away(peer, "name");
		return;
	}
	const std::string_view raw_code = hello.hello.join_code;
	const size_t colon = raw_code.find(':');
	const std::string_view code_part = (colon == std::string_view::npos) ? raw_code : raw_code.substr(0, colon);
	const std::string_view token_part = (colon == std::string_view::npos) ? std::string_view{} : raw_code.substr(colon + 1);
	if (!config_.join_code.empty() && code_part != config_.join_code) {
		turn_away(peer, "code");
		return;
	}
	if (!saves_.verify_token(name, token_part)) {
		turn_away(peer, "auth");
		return;
	}
	const auto it = players_.find(name);
	if (it == players_.end()) {
		players_.emplace(name, Player{});
		solo(name);
	} else if (it->second.peer != kNoPeer) { // the new connection replaces the old one
		const PeerId old = it->second.peer;
		by_peer_.erase(old);
		turn_away(old, "replaced");
	}
	players_.at(name).peer = peer;
	by_peer_[peer] = name;
	LobbyMessage welcome;
	welcome.id = MessageId::kWelcome;
	welcome.name = name;
	welcome.text = saves_.open(name);
	send(peer, welcome);
	all_changed_ = true;
	Player &player = players_.at(name);
	if (!welcome.text.empty()) {
		const nlohmann::json doc = nlohmann::json::parse(welcome.text, nullptr, false);
		if (doc.is_object()) {
			if (doc.contains("active_class_id") && doc["active_class_id"].is_string()) {
				player.class_id = doc["active_class_id"].get<std::string>();
			} else if (doc.contains("class") && doc["class"].is_string()) {
				player.class_id = doc["class"].get<std::string>();
			}
		}
	}
	player.friends = {};
	saves_.friends(name, player.friends); // #1269: the save open() just wrote; without one, no friends
	friends_changed_.insert(name);
	send_skills(name); // #1575
	touch_friends(name);
	rejoin(name);
}

void Lobby::rejoin(const std::string &name) {
	const Player &player = players_.at(name);
	if (player.raid != 0) {
		LobbyMessage start;
		start.id = MessageId::kRaidStart;
		if (starter_.reissue(player.raid, name, start.port, start.ticket)) {
			send(player.peer, start);
		}
		return;
	}
	LobbyMessage result; // #1886: a result that came while they were away waits in the save
	result.id = MessageId::kRaidResult;
	result.text = saves_.take_result(name);
	if (!result.text.empty()) {
		send(player.peer, result);
		send_save(name);
	}
}

void Lobby::send_save(const std::string &name, uint32_t rid) {
	const Player &player = players_.at(name);
	SaveMessage save;
	save.rid = rid;
	std::vector<uint8_t> bytes;
	if (player.peer != kNoPeer && saves_.save_text(name, save.rev, save.text) && encode_save(save, bytes)) {
		transport_.send(player.peer, kChannelReliable, bytes);
	}
}

bool Lobby::squad_has_access(uint32_t squad, const std::string &preset) const {
	const LevelPolicy *policy = resolve_level_policy(config_, preset);
	if (!policy || !policy->verified_raider_required) {
		return true;
	}
	const auto &members = squads_.at(squad);
	return std::all_of(members.begin(), members.end(), [this](const std::string &member) {
		return saves_.verified_raider(member);
	});
}

void Lobby::on_request(const std::string &name, const LobbyMessage &request) {
	constexpr const char *kMapAccess = "Verified Raider status required for this map.";
	Player &player = players_.at(name);
	std::string refusal;
	if (request.id >= MessageId::kFriendRequest && request.id <= MessageId::kFriendRemove) { // #1269: in a raid too
		refusal = on_friend(name, request);
	} else if (request.id == MessageId::kProfile && request.name == "rejoin") {
		rejoin(name);
		return;
	} else if (player.raid != 0) {
		refusal = "in_raid";
	} else if (request.id == MessageId::kProfile && request.name == "preset") {
		const bool is_leader = squads_.at(player.squad).front() == name;
		const bool public_level = request.text.empty() ||
				std::find(config_.public_levels.begin(), config_.public_levels.end(), request.text) !=
						config_.public_levels.end();
		if (!is_leader) {
			refusal = "leader";
		} else if ((!request.text.empty() && !valid_preset_id(request.text)) || (!config_.developer && !public_level)) {
			refusal = "preset";
		} else if (player.ready && !squad_has_access(player.squad, request.text)) {
			refusal = kMapAccess;
		} else if (player.preset != request.text) {
			player.preset = request.text;
			touch_squad(player.squad);
			if (player.ready) {
				requeue(player.squad);
			}
		}
	} else if (request.id == MessageId::kInvite) {
		refusal = invite(name, request.name);
	} else if (request.id == MessageId::kAccept) {
		refusal = accept(name, request.name);
	} else if (request.id == MessageId::kDecline) {
		std::string from;
		if (canonical_name(request.name, from) && player.invites.erase(from) != 0) {
			changed_.insert(name);
		}
	} else if (request.id == MessageId::kLeave) {
		if (squads_.at(player.squad).size() > 1) {
			leave(name);
			solo(name);
		}
	} else if (request.id == MessageId::kReady && config_.developer && !valid_preset_id(request.preset)) {
		refusal = "preset"; // #1468
	} else if (request.id == MessageId::kReady && request.on && !saves_.ready_refusal(name).empty()) {
		refusal = saves_.ready_refusal(name); // #1995: a broken item never goes into a raid
	} else if (request.id == MessageId::kReady) {
		const bool public_level = std::find(config_.public_levels.begin(), config_.public_levels.end(), request.preset) !=
				config_.public_levels.end();
		const std::string preset = config_.developer || public_level ? request.preset : std::string();
		const std::string &effective_preset = squads_.at(player.squad).front() == name ? preset : preset_of(player.squad);
		std::string queue_id;
		QueueRule rule;
		resolve_queue_rule(config_, effective_preset, queue_id, rule);
		if (request.on && rule.squad_size > 0 && squads_.at(player.squad).size() > rule.squad_size) {
			refusal = "squad_size";
		} else if (request.on && !squad_has_access(player.squad, effective_preset)) {
			refusal = kMapAccess;
		} else {
			if (squads_.at(player.squad).front() == name && (player.fill != request.fill || player.preset != preset)) {
				player.fill = request.fill; // #1378: only the leader's choice counts
				player.preset = preset;
				all_changed_ = true;        // the squad's view shows it, and the queue's teams may change
			}
			if (request.on && !player.ready) {
				saves_.note(name, "ready"); // #1888: the journal's row
			}
			player.ready = request.on;
			touch_squad(player.squad);
			requeue(player.squad);
		}
	} else if (request.id == MessageId::kProfile) {
		refusal = saves_.set_choice(name, request.name, request.text); // #874, #1003: the next raid's roster reads it
		if (refusal.empty()) {
			if (request.name == "class" && !request.text.empty()) {
				player.class_id = request.text;
				touch_squad(player.squad);
			}
			send_skills(name); // #1575: a class has its own tree and points
			send_save(name);   // #1894: the write moved the save's rev, which the next account request names
		}
	} else if (request.id == MessageId::kSkill || request.id == MessageId::kSkillBar) {
		refusal = on_skill(name, request);
	}
	if (!refusal.empty()) {
		LobbyMessage refused;
		refused.id = MessageId::kRefused;
		refused.about = request.id;
		refused.text = std::move(refusal);
		send(player.peer, refused);
	}
}

// #1575: the skill messages, checked and written by the saves; the player hears the save's skills after a change.
std::string Lobby::on_skill(const std::string &name, const LobbyMessage &request) {
	std::string refusal;
	if (request.id == MessageId::kSkill) {
		refusal = request.text == "learn" || request.text == "unlearn"
				? saves_.learn(name, request.name, request.text == "learn")
				: "learn or unlearn";
	} else {
		std::vector<std::string> bar(1);
		for (const char c : request.text) {
			if (c == ',') {
				bar.emplace_back();
			} else {
				bar.back() += c;
			}
		}
		refusal = saves_.set_skill_bar(name, bar);
	}
	if (refusal.empty()) {
		send_skills(name);
		send_save(name); // #1894: as after a profile change
	}
	return refusal;
}

void Lobby::send_skills(const std::string &name) {
	LobbyMessage skills;
	skills.id = MessageId::kSkills;
	skills.text = saves_.skills(name);
	if (!skills.text.empty()) {
		send(players_.at(name).peer, skills);
	}
}

std::string Lobby::invite(const std::string &name, std::string_view whom) {
	const Player &me = players_.at(name);
	const std::vector<std::string> &squad = squads_.at(me.squad);
	std::string target;
	if (squad.front() != name) {
		return "leader";
	}
	const auto it = canonical_name(whom, target) ? players_.find(target) : players_.end();
	if (it == players_.end() || it->second.peer == kNoPeer) {
		return "offline";
	}
	if (target == name) {
		return "self";
	}
	if (it->second.raid != 0) {
		return "in_raid";
	}
	if (it->second.squad == me.squad) {
		return "member";
	}
	if (squad.size() >= config_.squad_size) {
		return "full";
	}
	it->second.invites.insert(name);
	changed_.insert(target);
	LobbyMessage invited;
	invited.id = MessageId::kInvited;
	invited.name = name;
	send(it->second.peer, invited);
	return {};
}

std::string Lobby::accept(const std::string &name, std::string_view from_text) {
	Player &me = players_.at(name);
	std::string from;
	if (!canonical_name(from_text, from) || me.invites.count(from) == 0) {
		return "invite";
	}
	const auto it = players_.find(from);
	if (it == players_.end() || it->second.peer == kNoPeer) {
		me.invites.erase(from);
		changed_.insert(name);
		return "offline";
	}
	const uint32_t squad = it->second.squad;
	const std::vector<std::string> &members = squads_.at(squad);
	if (members.front() != from) { // the invite was to the squad they led then
		me.invites.erase(from);
		changed_.insert(name);
		return "leader";
	}
	if (std::any_of(members.begin(), members.end(), [this](const std::string &m) { return players_.at(m).raid != 0; })) {
		return "in_raid";
	}
	if (squad != me.squad && members.size() >= config_.squad_size) {
		return "full";
	}
	me.invites.erase(from);
	changed_.insert(name);
	if (squad != me.squad) {
		leave(name);
		join(name, squad);
	}
	return {};
}

void Lobby::on_drop(PeerId peer) {
	waiting_.erase(peer);
	const auto it = by_peer_.find(peer);
	if (it == by_peer_.end()) {
		return;
	}
	const std::string name = it->second;
	by_peer_.erase(it);
	all_changed_ = true;
	Player &player = players_.at(name);
	player.peer = kNoPeer;
	touch_friends(name);
	if (player.raid == 0) {
		forget(name); // in a raid, the player stays marked in it (#689)
	}
}

void Lobby::kick(PeerId peer) {
	transport_.disconnect(peer);
	on_drop(peer);
}

void Lobby::on_report(const RaidReport &report) {
	if (report.kind == RaidReport::Kind::kReady) {
		for (const RaidTicket &ticket : report.tickets) {
			const auto it = players_.find(ticket.name);
			if (it != players_.end() && it->second.raid == report.raid && it->second.peer != kNoPeer) {
				LobbyMessage start;
				start.id = MessageId::kRaidStart;
				start.port = report.port;
				start.ticket = ticket.ticket;
				send(it->second.peer, start);
			}
		}
	} else if (report.kind == RaidReport::Kind::kResult) {
		const auto it = players_.find(report.name);
		if (it != players_.end() && it->second.raid == report.raid) {
			come_back(report.name, report.text);
		}
	} else {
		std::vector<std::string> inside;
		for (const auto &[name, player] : players_) {
			if (player.raid == report.raid) {
				inside.push_back(name);
			}
		}
		for (const std::string &name : inside) {
			come_back(name, report.text);
		}
	}
}

void Lobby::come_back(const std::string &name, const std::string &text) {
	Player &player = players_.at(name);
	player.raid = 0;
	player.ready = false;
	if (player.peer == kNoPeer) { // the result waits in their save for their next login (#1886)
		forget(name);
		return;
	}
	LobbyMessage result;
	result.id = MessageId::kRaidResult;
	result.text = text;
	send(player.peer, result);
	saves_.take_result(name); // shown now (#1886)
	send_save(name);
	send_skills(name); // #1864: the settle's XP may have raised the level, and the points free with it
	touch_squad(player.squad);
	touch_friends(name);
}

void Lobby::forget(const std::string &name) {
	leave(name);
	players_.erase(name);
	changed_.erase(name);
	friends_changed_.erase(name);
	for (auto &[other, player] : players_) {
		if (player.invites.erase(name) != 0) {
			changed_.insert(other);
		}
	}
}

void Lobby::solo(const std::string &name) {
	const uint32_t squad = next_squad_++;
	squads_[squad] = {name};
	Player &player = players_.at(name);
	player.squad = squad;
	player.ready = false;
	changed_.insert(name);
}

void Lobby::join(const std::string &name, uint32_t squad) {
	squads_.at(squad).push_back(name);
	Player &player = players_.at(name);
	player.squad = squad;
	player.ready = false;
	touch_squad(squad);
	requeue(squad);
}

void Lobby::leave(const std::string &name) {
	Player &player = players_.at(name);
	const uint32_t squad = player.squad;
	std::vector<std::string> &members = squads_.at(squad);
	const bool was_leader = members.front() == name;
	members.erase(std::find(members.begin(), members.end(), name));
	player.ready = false;
	changed_.insert(name);
	if (members.empty()) {
		squads_.erase(squad);
	} else {
		// Promotion restores the new leader's previous map, possibly a restricted one.
		if (was_leader && !squad_has_access(squad, preset_of(squad))) {
			for (const auto &member : members) {
				players_.at(member).ready = false;
			}
		}
		touch_squad(squad); // the oldest left is members[0], so leads
	}
	requeue(squad);
}

void Lobby::requeue(uint32_t squad) {
	const auto it = squads_.find(squad);
	const bool due = it != squads_.end() && std::all_of(it->second.begin(), it->second.end(), [this](const std::string &name) {
		const Player &player = players_.at(name);
		return player.ready && player.raid == 0;
	});
	const auto at = std::find_if(queue_.begin(), queue_.end(), [squad](const auto &q) { return q.first == squad; });
	if (due == (at != queue_.end())) {
		return;
	}
	if (due) {
		const int64_t now_us = transport_.clock().now_us();
		if (queue_.empty()) {
			queue_since_us_ = now_us;
		}
		queue_.emplace_back(squad, now_us);
		int32_t highest = 0; // #2000: the squad queues in its highest member's bracket
		for (const std::string &name : it->second) {
			highest = std::max(highest, bracket_of(saves_.kit_value(name)));
		}
		squad_bracket_[squad] = highest;
	} else {
		queue_.erase(at);
		squad_bracket_.erase(squad);
		if (queue_.empty()) {
			queue_since_us_ = -1; // an emptied queue resets the clock
		}
	}
	all_changed_ = true;
}

bool Lobby::fills(uint32_t squad) const {
	return players_.at(squads_.at(squad).front()).fill;
}

const std::string &Lobby::preset_of(uint32_t squad) const {
	return players_.at(squads_.at(squad).front()).preset;
}

int32_t Lobby::bracket_of(int64_t kit_value) const {
	int32_t bracket = 0;
	for (const int64_t bound : config_.bracket_bounds) {
		bracket += kit_value >= bound ? 1 : 0;
	}
	return bracket;
}

std::vector<std::vector<size_t>> Lobby::queued_teams(size_t anchor) const {
	std::vector<std::vector<size_t>> teams;
	if (anchor >= queue_.size()) {
		return teams;
	}
	std::vector<size_t> players; // per team
	std::vector<bool> open;      // per team: fill-on, so a fill-on squad may join it
	const std::string &anchor_preset = preset_of(queue_[anchor].first);
	std::string queue_id;
	QueueRule rule;
	resolve_queue_rule(config_, anchor_preset, queue_id, rule);
	const bool open_gear = preset_uses_open_gear_entry(config_, anchor_preset);
	const size_t max_team_size = rule.squad_size > 0 ? rule.squad_size : config_.squad_size;
	const bool allow_fill = rule.fill_squad && max_team_size > 1;
	// #2000: the first queued squad's bracket, widened by one each side for every merge_s the queue has waited
	const auto bracket = [this](uint32_t squad) {
		const auto it = squad_bracket_.find(squad);
		return it == squad_bracket_.end() ? 0 : it->second;
	};
	const int64_t waited_us = queue_.empty() ? 0 : transport_.clock().now_us() - queue_since_us_;
	const int64_t spread = config_.bracket_merge_s == 0
			? 0
			: waited_us / (static_cast<int64_t>(config_.bracket_merge_s) * kMicrosPerSecond);
	for (size_t i = anchor; i < queue_.size(); ++i) {
		const uint32_t squad = queue_[i].first;
		if (preset_of(squad) != anchor_preset) {
			continue; // #1468: another map's squad waits for its own raid
		}
		if (!open_gear && std::abs(bracket(squad) - bracket(queue_[anchor].first)) > spread) {
			continue; // #2000: another bracket waits for its own raid, or for the merge
		}
		const size_t size = squads_.at(squad).size();
		if (size > max_team_size) {
			continue;
		}
		const bool fill = allow_fill && fills(squad);
		size_t into = teams.size();
		for (size_t t = 0; fill && t < teams.size() && into == teams.size(); ++t) {
			if (open[t] && players[t] + size <= max_team_size) {
				into = t;
			}
		}
		if (into == teams.size()) {
			teams.emplace_back();
			players.push_back(0);
			open.push_back(fill);
		}
		teams[into].push_back(i);
		players[into] += size;
	}
	return teams;
}

void Lobby::start_due() {
	if (queue_.empty()) {
		return;
	}
	const int64_t now_us = transport_.clock().now_us();
	const auto evaluate_anchor = [this, now_us](size_t anchor_idx, std::vector<std::vector<size_t>> &out_teams,
										 std::string &out_qid, QueueRule &out_rule, bool &out_allow_bots, bool use_global_wait) -> bool {
		out_teams = queued_teams(anchor_idx);
		const std::string &preset = preset_of(queue_[anchor_idx].first);
		resolve_queue_rule(config_, preset, out_qid, out_rule);
		const uint32_t target_squads = out_rule.squads > 0 ? out_rule.squads : config_.squads;
		const uint32_t min_squads = out_rule.min_squads > 0 ? out_rule.min_squads : target_squads;
		const uint32_t wait_s = out_rule.queue_wait_s > 0 ? out_rule.queue_wait_s : config_.queue_wait_s;
		out_allow_bots = config_.bot_fill >= 0 && preset_allows_bot_fill(config_, preset);
		if (out_teams.size() >= target_squads) {
			return true;
		}
		const int64_t since_us = use_global_wait ? queue_since_us_ : queue_[anchor_idx].second;
		const bool waited = now_us - since_us >= static_cast<int64_t>(wait_s) * kMicrosPerSecond;
		if (!waited) {
			return false;
		}
		return out_allow_bots || out_teams.size() >= min_squads;
	};
	size_t anchor = 0;
	std::vector<std::vector<size_t>> teams;
	std::string queue_id;
	QueueRule rule;
	bool allow_bots = true;
	bool ready_to_start = evaluate_anchor(0, teams, queue_id, rule, allow_bots, true);
	// #2000: a full raid of a later squad's bracket/preset starts at once; also don't stall behind a held High-Risk wait.
	for (size_t a = 1; a < queue_.size(); ++a) {
		std::vector<std::vector<size_t>> other_teams;
		std::string other_qid;
		QueueRule other_rule;
		bool other_allow_bots = true;
		const bool other_ready = evaluate_anchor(a, other_teams, other_qid, other_rule, other_allow_bots, false);
		const uint32_t other_target = other_rule.squads > 0 ? other_rule.squads : config_.squads;
		if (other_teams.size() >= other_target || (!ready_to_start && other_ready)) {
			teams = std::move(other_teams);
			queue_id = std::move(other_qid);
			rule = other_rule;
			allow_bots = other_allow_bots;
			anchor = a;
			ready_to_start = true;
			if (teams.size() >= other_target) {
				break;
			}
		}
	}
	if (!ready_to_start || teams.empty()) {
		return;
	}
	const uint32_t target_squads = rule.squads > 0 ? rule.squads : config_.squads;
	const uint32_t max_team_size = rule.squad_size > 0 ? rule.squad_size : config_.squad_size;
	const size_t taking = std::min<size_t>(teams.size(), target_squads);
	RaidRequest request;
	request.raid = next_raid_++;
	request.preset = preset_of(queue_[anchor].first);
	if (taking < target_squads && allow_bots) { // only on Frontier/legacy queues when timer expires
		request.bot_squads = target_squads - static_cast<uint32_t>(taking);
		request.bot_squad_size = max_team_size;
		request.bot_level = config_.bot_fill;
	}
	std::vector<bool> taken(queue_.size(), false);
	for (size_t t = 0; t < taking; ++t) {
		RaidSquad squad;
		squad.team = static_cast<uint8_t>(t + 1); // squads is at most 64 (parse_lobby_config)
		for (const size_t i : teams[t]) {
			const std::vector<std::string> &members = squads_.at(queue_[i].first);
			squad.names.insert(squad.names.end(), members.begin(), members.end());
			taken[i] = true;
		}
		for (const std::string &name : squad.names) {
			Player &player = players_.at(name);
			player.raid = request.raid;
			player.ready = false;
			touch_friends(name);
		}
		request.squads.push_back(std::move(squad));
	}
	std::vector<std::pair<uint32_t, int64_t>> left;
	for (size_t i = 0; i < queue_.size(); ++i) {
		if (!taken[i]) {
			left.push_back(queue_[i]);
		} else {
			squad_bracket_.erase(queue_[i].first);
		}
	}
	queue_ = std::move(left);
	queue_since_us_ = queue_.empty() ? -1 : queue_.front().second; // those left wait from when the first of them was queued
	all_changed_ = true;
	starter_.start(request);
}

void Lobby::touch_squad(uint32_t squad) {
	for (const std::string &name : squads_.at(squad)) {
		changed_.insert(name);
	}
}

void Lobby::flush() {
	std::vector<std::string> online;
	for (const auto &[name, player] : players_) {
		if (player.peer != kNoPeer && online.size() < kMaxListed) {
			online.push_back(name);
		}
	}
	const uint32_t teams = static_cast<uint32_t>(queued_teams().size());
	for (const auto &[peer, name] : by_peer_) {
		if (all_changed_ || changed_.count(name) != 0) {
			LobbyMessage message;
			message.id = MessageId::kLobby;
			message.view = view_of(name, online, teams);
			send(peer, message);
		}
	}
	for (const std::string &name : friends_changed_) {
		const auto it = players_.find(name);
		if (it != players_.end() && it->second.peer != kNoPeer) {
			LobbyMessage message;
			message.id = MessageId::kFriends;
			message.friends = friends_view(name);
			send(it->second.peer, message);
		}
	}
	friends_changed_.clear();
	changed_.clear();
	all_changed_ = false;
}

LobbyView Lobby::view_of(const std::string &name, const std::vector<std::string> &online, uint32_t teams) const {
	const Player &player = players_.at(name);
	LobbyView view;
	view.you = name;
	const std::vector<std::string> &members = squads_.at(player.squad);
	for (size_t i = 0; i < members.size(); ++i) {
		const Player &mp = players_.at(members[i]);
		view.squad.push_back({members[i], mp.ready, i == 0, mp.class_id});
	}
	view.fill = fills(player.squad);
	view.preset = preset_of(player.squad);
	view.invites.assign(player.invites.begin(), player.invites.end());
	view.queue_squads = teams;
	if (!queue_.empty()) {
		size_t anchor = 0;
		bool squad_queued = false;
		for (const auto &[sq, _] : queue_) {
			if (sq == player.squad) {
				squad_queued = true;
				break;
			}
		}
		if (squad_queued) {
			for (size_t i = 0; i < queue_.size(); ++i) {
				if (preset_of(queue_[i].first) == view.preset) {
					anchor = i;
					break;
				}
			}
			view.queue_squads = static_cast<uint32_t>(queued_teams(anchor).size());
		}
		std::string qid;
		QueueRule rule;
		resolve_queue_rule(config_, preset_of(queue_[anchor].first), qid, rule);
		const uint32_t wait_s = rule.queue_wait_s > 0 ? rule.queue_wait_s : config_.queue_wait_s;
		const int64_t since_us = anchor == 0 ? queue_since_us_ : queue_[anchor].second;
		const int64_t left_us = since_us + static_cast<int64_t>(wait_s) * kMicrosPerSecond -
				transport_.clock().now_us();
		view.queue_seconds_left = left_us <= 0 ? 0 : static_cast<uint32_t>((left_us + kMicrosPerSecond - 1) / kMicrosPerSecond);
	}
	view.online = online;
	return view;
}

void Lobby::send(PeerId peer, const LobbyMessage &message) {
	// Keep the lobby alongside the raid socket while the client blocks building its floor (#1229).
	if (message.id == MessageId::kRaidStart || message.id == MessageId::kRaidResult) {
		transport_.set_timeout_ms(peer, message.id == MessageId::kRaidStart ? kLoadingTimeoutMs : kPatientTimeoutMs);
	}
	transport_.send(peer, kChannelReliable, encode_lobby(message));
}

void Lobby::turn_away(PeerId peer, std::string reason) {
	LobbyMessage refused;
	refused.id = MessageId::kRefused;
	refused.about = MessageId::kHello;
	refused.text = std::move(reason);
	send(peer, refused);
	transport_.disconnect(peer);
}

} // namespace net
