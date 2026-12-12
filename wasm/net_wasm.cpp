// Emscripten C ABI bridge for Epic 4C (#10): net::ClientSession, net::EventLedger,
// BridgeTransport, and Lobby/Account/Save/Market codecs compiled directly into combat_core.wasm.
#include "bridge_transport.h"
#include "wasm_shared.h"

#include "net/client_session.h"
#include "net/event_ledger.h"
#include "net/messages.h"
#include "net/protocol.h"
#include "net/team_ping.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace {

using nlohmann::json;

net::BridgeTransport g_bridge;
std::unique_ptr<net::EventLedger> g_ledger;
std::unique_ptr<net::ClientSession> g_session;
bool g_synced_roster = false;
// Desync review M4: with LOS culling, players hidden at the join's snapshot are inactive there, so the roster read
// "player" / not-a-bot for them. Re-read it whenever a later snapshot lands, keeping what was last seen of an actor
// that is hidden at that moment.
uint64_t g_roster_snapshots = 0;
std::map<int, std::pair<std::string, bool>> g_roster_seen; // actor -> (kind name, is_bot), last seen active

net::BridgeOutbound g_cur_out;
std::vector<uint8_t> g_codec_buf;
std::string g_net_json_buf;
uint64_t g_last_retracts = 0;

bool parse_u64_str(const char *s, uint64_t &out) {
	if (s == nullptr || s[0] == '\0') {
		return false;
	}
	uint64_t val = 0;
	for (const char *p = s; *p != '\0'; ++p) {
		if (*p < '0' || *p > '9') {
			return false;
		}
		const uint64_t d = static_cast<uint64_t>(*p - '0');
		if (val > (UINT64_MAX - d) / 10u) {
			return false;
		}
		val = val * 10u + d;
	}
	out = val;
	return true;
}

void sync_online_world_binding() {
	if (!g_session || !g_session->ready()) {
		return;
	}
	const combat::World &w = g_session->world();
	const combat::State &st = w.state();
	const auto &kinds = w.data().kinds;
	const net::RaidHello &h = g_session->hello();
	std::vector<cc_wasm::RosterEntry> roster;
	roster.reserve(h.players.size());
	for (const net::RaidPlayer &rp : h.players) {
		std::string kind_name = "player";
		bool is_bot = false;
		const auto seen = g_roster_seen.find(rp.actor);
		if (seen != g_roster_seen.end()) {
			kind_name = seen->second.first;
			is_bot = seen->second.second;
		}
		if (rp.actor >= 0 && rp.actor < st.actor_count && st.actors[rp.actor].active) {
			const int k = st.actors[rp.actor].kind;
			if (k >= 0 && k < static_cast<int>(kinds.size())) {
				kind_name = kinds[k].name;
			}
			if (rp.slot >= 0 && rp.slot < combat::kMaxPlayers) {
				is_bot = is_bot || w.bots_state().players[rp.slot].bot != 0;
			}
			g_roster_seen[rp.actor] = {kind_name, is_bot};
		}
		roster.push_back(cc_wasm::RosterEntry{
				rp.actor,
				rp.slot,
				rp.team,
				is_bot,
				is_bot ? "normal" : "",
				kind_name,
				rp.name,
		});
	}
	cc_wasm::set_online_world(&w, &g_session->confirmed_world(), h.actor, h.player_slot, roster);
	g_synced_roster = true;
	g_roster_snapshots = g_session->counters().snapshots;
}

} // namespace

combat::MarkView cc_wasm::online_marks() {
	return g_session ? g_session->mark_view() : combat::MarkView{};
}

extern "C" {

// ---- BridgeTransport host hooks ----

CC_EXPORT void cc_net_set_time_us(double now_us) {
	if (now_us >= 0.0) {
		g_bridge.set_time_us(static_cast<int64_t>(now_us));
	}
}

CC_EXPORT void cc_net_on_connected(int peer_id) {
	g_bridge.on_connected(static_cast<net::PeerId>(peer_id));
}

CC_EXPORT void cc_net_on_disconnected(int peer_id) {
	g_bridge.on_disconnected(static_cast<net::PeerId>(peer_id));
}

CC_EXPORT void cc_net_on_packet(int peer_id, int channel, const uint8_t *data, int len) {
	if (data == nullptr || len < 0 || channel < 0 || channel >= net::kChannels) {
		return;
	}
	g_bridge.on_packet(
			static_cast<net::PeerId>(peer_id),
			static_cast<uint8_t>(channel),
			std::span<const uint8_t>(data, static_cast<size_t>(len)));
}

CC_EXPORT void cc_net_set_rtt_ms(int peer_id, int rtt_ms) {
	g_bridge.set_rtt_ms(static_cast<net::PeerId>(peer_id), rtt_ms);
}

CC_EXPORT int cc_net_pop_outbound() {
	if (!g_bridge.pop_outbound(g_cur_out)) {
		g_cur_out = net::BridgeOutbound{};
		return 0;
	}
	return 1;
}

CC_EXPORT int cc_net_out_peer() { return static_cast<int>(g_cur_out.peer); }
CC_EXPORT int cc_net_out_channel() { return static_cast<int>(g_cur_out.channel); }
CC_EXPORT int cc_net_out_disconnect() { return g_cur_out.disconnect ? 1 : 0; }
CC_EXPORT const uint8_t *cc_net_out_ptr() { return g_cur_out.bytes.empty() ? nullptr : g_cur_out.bytes.data(); }
CC_EXPORT int cc_net_out_len() { return static_cast<int>(g_cur_out.bytes.size()); }

// ---- Lobby / Account / Save / Market Codecs ----

CC_EXPORT const uint8_t *cc_net_codec_ptr() {
	return g_codec_buf.empty() ? nullptr : g_codec_buf.data();
}

CC_EXPORT int cc_net_encode_hello(const char *name, const char *join_code) {
	g_codec_buf.clear();
	if (!cc_wasm::poses_initialized()) {
		cc_wasm::set_last_error("cc_init_poses must be called before cc_net_encode_hello");
		return 0;
	}
	net::LobbyMessage msg;
	msg.id = net::MessageId::kHello;
	msg.hello = net::make_hello(
			name ? std::string(name) : std::string(),
			join_code ? std::string(join_code) : std::string(),
			cc_wasm::pose_texts());
	// Pin merchants.json in kPinnedFiles order so lobby check_hello matches combat_server bit-for-bit.
	if (!cc_wasm::merchants_text().empty()) {
		for (const char *pinned : net::kPinnedFiles) {
			if (std::strcmp(pinned, "merchants.json") == 0) {
				net::pin_text(msg.hello, pinned, cc_wasm::merchants_text());
			}
		}
	}
	g_codec_buf = net::encode_lobby(msg);
	return static_cast<int>(g_codec_buf.size());
}

CC_EXPORT int cc_net_encode_lobby_json(const char *msg_json) {
	g_codec_buf.clear();
	if (msg_json == nullptr) {
		return 0;
	}
	const json doc = json::parse(msg_json, nullptr, false);
	if (doc.is_discarded() || !doc.is_object()) {
		cc_wasm::set_last_error("invalid lobby request JSON");
		return 0;
	}
	const std::string type = doc.value("type", std::string());
	const net::MessageInfo *info = net::message_named(type);
	if (info == nullptr || info->route != net::Route::kToLobby) {
		cc_wasm::set_last_error("unknown lobby request type: " + type);
		return 0;
	}

	if (info->codec == net::Codec::kAccount) {
		net::AccountMessage am;
		am.rid = doc.value("rid", uint32_t{0});
		am.rev = doc.value("rev", uint64_t{0});
		am.op = doc.value("op", std::string());
		if (doc.contains("args") && doc["args"].is_string()) {
			am.args = doc["args"].get<std::string>();
		} else if (doc.contains("args") && doc["args"].is_object()) {
			am.args = doc["args"].dump();
		} else {
			am.args = "{}";
		}
		if (!net::encode_account(am, g_codec_buf)) {
			g_codec_buf.clear();
			return 0;
		}
		return static_cast<int>(g_codec_buf.size());
	}

	if (info->codec == net::Codec::kMarketText) {
		const std::string query = doc.value("text", std::string());
		if (!net::encode_market_text(info->id, query, g_codec_buf)) {
			g_codec_buf.clear();
			return 0;
		}
		return static_cast<int>(g_codec_buf.size());
	}

	net::LobbyMessage m;
	m.id = info->id;
	m.name = doc.value("name", std::string());
	m.text = doc.value("text", std::string());
	m.on = doc.value("on", false);
	m.fill = doc.value("fill", false);
	m.preset = doc.value("preset", std::string());
	g_codec_buf = net::encode_lobby(m);
	return static_cast<int>(g_codec_buf.size());
}

CC_EXPORT const char *cc_net_decode_lobby_msg(const uint8_t *data, int len) {
	if (data == nullptr || len <= 0) {
		g_net_json_buf = R"({"error":"empty packet"})";
		return g_net_json_buf.c_str();
	}
	const std::span<const uint8_t> span(data, static_cast<size_t>(len));
	net::ByteReader r(span);
	net::MessageId id{};
	if (!net::read_id(r, id)) {
		g_net_json_buf = R"({"error":"unknown message id"})";
		return g_net_json_buf.c_str();
	}
	const net::MessageInfo *info = net::message_info(id);
	if (info == nullptr) {
		g_net_json_buf = R"({"error":"unregistered message id"})";
		return g_net_json_buf.c_str();
	}

	if (info->codec == net::Codec::kSave) {
		net::SaveMessage sm;
		if (!net::decode_save(span, sm)) {
			g_net_json_buf = R"({"error":"bad save message"})";
			return g_net_json_buf.c_str();
		}
		g_net_json_buf = json{
				{"type", info->name},
				{"rev", sm.rev},
				{"rid", sm.rid},
				{"text", sm.text},
		}.dump();
		return g_net_json_buf.c_str();
	}

	if (info->codec == net::Codec::kMarketText) {
		std::string text;
		if (!net::decode_market_text(span, id, text)) {
			g_net_json_buf = R"({"error":"bad market message"})";
			return g_net_json_buf.c_str();
		}
		g_net_json_buf = json{{"type", info->name}, {"text", text}}.dump();
		return g_net_json_buf.c_str();
	}

	net::LobbyMessage m;
	if (!net::decode_lobby(span, m)) {
		g_net_json_buf = R"({"error":"bad lobby message"})";
		return g_net_json_buf.c_str();
	}

	json out{{"type", info->name}};
	switch (m.id) {
		case net::MessageId::kWelcome:
			out["name"] = m.name;
			out["text"] = m.text;
			break;
		case net::MessageId::kRefused:
			out["about"] = net::message_name(m.about);
			out["text"] = m.text;
			break;
		case net::MessageId::kInvited:
			out["name"] = m.name;
			break;
		case net::MessageId::kLobby: {
			json squad = json::array();
			for (const net::SquadMember &sm : m.view.squad) {
				squad.push_back(json{{"name", sm.name}, {"ready", sm.ready}, {"leader", sm.leader}, {"classId", sm.class_id}});
			}
			out["you"] = m.view.you;
			out["squad"] = std::move(squad);
			out["fill"] = m.view.fill;
			out["invites"] = m.view.invites;
			out["queueSquads"] = m.view.queue_squads;
			out["queueSecondsLeft"] = m.view.queue_seconds_left;
			out["online"] = m.view.online;
			out["preset"] = m.view.preset;
			break;
		}
		case net::MessageId::kRaidStart:
			out["port"] = m.port;
			out["ticket"] = std::to_string(m.ticket); // lossless 64-bit string
			break;
		case net::MessageId::kRaidResult:
		case net::MessageId::kSkills:
			out["text"] = m.text;
			break;
		case net::MessageId::kFriends: {
			json list = json::array();
			for (const net::FriendEntry &fe : m.friends.list) {
				list.push_back(json{{"name", fe.name}, {"online", fe.online}, {"inRaid", fe.in_raid}});
			}
			out["list"] = std::move(list);
			out["requestsIn"] = m.friends.requests_in;
			out["requestsOut"] = m.friends.requests_out;
			break;
		}
		default:
			break;
	}
	g_net_json_buf = out.dump();
	return g_net_json_buf.c_str();
}

// ---- Online Raid Session (net::ClientSession + net::EventLedger) ----

CC_EXPORT int cc_net_raid_join(const char *host, int port, const char *ticket_str) {
	if (!cc_wasm::poses_initialized() || !cc_wasm::pose_texts().net.has_value()) {
		cc_wasm::set_last_error("poses/net.json not loaded in poses bundle");
		return 0;
	}
	uint64_t ticket = 0;
	if (!parse_u64_str(ticket_str, ticket) || port <= 0 || port > 65535 || host == nullptr || host[0] == '\0') {
		cc_wasm::set_last_error("invalid host, port, or ticket");
		return 0;
	}

	net::ClientConfig ccfg;
	net::EventConfig ecfg;
	std::string err;
	const std::string &net_json = *cc_wasm::pose_texts().net;
	if (!net::parse_client_config(net_json, ccfg, err) || !net::parse_event_config(net_json, ecfg, err)) {
		cc_wasm::set_last_error(err);
		return 0;
	}

	cc_wasm::clear_online_world();
	g_session.reset();
	g_ledger.reset();
	g_bridge.reset();
	g_synced_roster = false;
	g_roster_snapshots = 0;
	g_roster_seen.clear();
	g_last_retracts = 0;

	g_ledger = std::make_unique<net::EventLedger>(ecfg);
	g_session = std::make_unique<net::ClientSession>(g_bridge, cc_wasm::pose_texts(), ccfg, *g_ledger);
	if (!g_session->join(host, static_cast<uint16_t>(port), ticket)) {
		cc_wasm::set_last_error("ClientSession::join refused");
		g_session.reset();
		g_ledger.reset();
		return 0;
	}
	return 1; // BridgeTransport assigns PeerId 1 after reset()
}

CC_EXPORT int cc_net_raid_loaded() {
	if (!g_session) {
		return 0;
	}
	return g_session->loaded() ? 1 : 0;
}

CC_EXPORT int cc_net_raid_quit() {
	if (!g_session) {
		return 0;
	}
	return g_session->quit() ? 1 : 0;
}

CC_EXPORT void cc_net_raid_close() {
	cc_wasm::clear_online_world();
	g_session.reset();
	g_ledger.reset();
	g_bridge.reset();
	g_synced_roster = false;
	g_roster_snapshots = 0;
	g_roster_seen.clear();
}

// Playtest item 9: a map location marked for the squad, in metres (net/team_ping.h carries decimetres).
CC_EXPORT int cc_net_raid_team_ping(float x_m, float z_m) {
	if (!g_session || !(x_m == x_m) || !(z_m == z_m)) {
		return 0;
	}
	const float lim = static_cast<float>(net::kTeamPingMaxDm) / 10.0f;
	if (x_m < -lim || x_m > lim || z_m < -lim || z_m > lim) {
		return 0;
	}
	const auto dm = [](float m) { return static_cast<int32_t>(m >= 0 ? m * 10.0f + 0.5f : m * 10.0f - 0.5f); };
	return g_session->send_team_ping(dm(x_m), dm(z_m)) ? 1 : 0;
}

// The teammates' pings since the last call: [{"actor","x","z"}] in metres.
CC_EXPORT const char *cc_net_raid_team_pings_json() {
	json out = json::array();
	if (g_session) {
		for (const net::TeamPing &p : g_session->take_team_pings()) {
			out.push_back({{"actor", p.actor}, {"x", p.x_dm / 10.0}, {"z", p.z_dm / 10.0}});
		}
	}
	g_net_json_buf = out.dump();
	return g_net_json_buf.c_str();
}

CC_EXPORT int cc_net_raid_advance(
		float move_x,
		float move_z,
		float aim_yaw,
		uint32_t cmd_mask,
		int has_raid_action,
		int op,
		int place,
		int index,
		int slot,
		int seam,
		int count,
		int has_order,
		double target_id,
		int has_point,
		double aim_x,
		double aim_z) {
	if (!g_session || !g_ledger) {
		return 0;
	}
	net::LocalInput in;
	in.move_x = move_x;
	in.move_z = move_z;
	in.yaw = 0.0f;
	in.pitch = 0.0f;
	in.aim_yaw = aim_yaw;
	in.has_aim_yaw = true;
	in.commands = cmd_mask;
	in.order = net::OrderInput::from_frame(has_order != 0, target_id, has_point != 0, aim_x, aim_z);
	if (has_raid_action != 0) {
		combat::RaidAction ra;
		ra.op = op;
		ra.place = place;
		ra.index = index;
		ra.slot = slot;
		ra.seam = seam;
		ra.count = count;
		in.raid_action = ra;
	}

	const int stepped = g_session->advance(in);
	if (g_session->ready()) {
		if (!g_synced_roster || g_session->counters().snapshots != g_roster_snapshots) {
			sync_online_world_binding();
		}
		const std::vector<net::DeliveredEvent> delivered = g_ledger->drain();
		std::vector<combat::Event> events;
		events.reserve(delivered.size());
		for (const net::DeliveredEvent &de : delivered) {
			if (!de.retract) {
				events.push_back(de.event);
			} else if (de.event.type == combat::EV_KO) {
				combat::Event ev = de.event;
				ev.detail = -999;
				events.push_back(ev);
			}
		}
		g_last_retracts = g_ledger->retracts();
		cc_wasm::write_events_buffer(g_session->world(), events);
		cc_wasm::snapshot_active_world();
	}
	return stepped;
}

CC_EXPORT const char *cc_net_raid_status_json() {
	if (!g_session) {
		g_net_json_buf = R"({"active":false,"ready":false,"dropped":false,"stalled":false,"localActor":-1,"presentTick":0,"confirmedTick":0,"floor":"","rttMs":0,"mismatches":0,"resyncs":0,"snapshots":0,"retracts":0,"corrections":[],"players":[]})";
		return g_net_json_buf.c_str();
	}
	json corr = json::array();
	for (const net::Correction &c : g_session->corrections()) {
		corr.push_back(json{{"actor", c.actor}, {"dx", c.dx}, {"dy", c.dy}, {"dz", c.dz}, {"dyaw", c.dyaw}});
	}
	json players = json::array();
	for (const net::RaidPlayer &rp : g_session->hello().players) {
		players.push_back(json{{"actor", rp.actor}, {"slot", rp.slot}, {"team", rp.team}, {"name", rp.name}});
	}
	json out{
			{"active", true},
			{"ready", g_session->ready()},
			{"dropped", g_session->dropped()},
			{"stalled", g_session->stalled()},
			{"localActor", g_session->ready() ? g_session->local_actor() : -1},
			{"presentTick", g_session->present_tick()},
			{"confirmedTick", g_session->ready() ? g_session->confirmed_tick() : 0},
			{"floor", g_session->hello().floor},
			{"rttMs", std::max(0, g_bridge.rtt_ms(1))},
			{"rttTicks", g_session->stats().rtt_ticks},
			{"marginTicks", g_session->stats().margin_ticks},
			{"windowTicks", g_session->stats().window_ticks},
			{"mismatches", g_session->counters().mismatches},
			{"resyncs", g_session->counters().resyncs},
			{"snapshots", g_session->counters().snapshots},
			{"retracts", g_last_retracts},
			{"corrections", std::move(corr)},
			{"players", std::move(players)},
	};
	g_net_json_buf = out.dump();
	return g_net_json_buf.c_str();
}

} // extern "C"
