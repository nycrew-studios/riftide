#include "net/net_sim.h"

#include <algorithm>
#include <charconv>
#include <fstream>
#include <iterator>
#include <nlohmann/json.hpp>

namespace net {

namespace {

constexpr uint64_t kSeedWhenZero = 0x9e3779b97f4a7c15ull; // xorshift's state must not be 0

bool valid(const NetDirection &d) {
	return d.delay_ms <= kMaxNetDelayMs && d.jitter_ms <= d.delay_ms && d.loss_pct <= 100 && d.dup_pct <= 100;
}

bool read_field(const nlohmann::json &profile, const char *key, uint32_t &out) {
	const auto it = profile.find(key);
	if (it == profile.end() || !it->is_number_unsigned() || it->get<uint64_t>() > kMaxNetDelayMs) {
		return false;
	}
	out = static_cast<uint32_t>(it->get<uint64_t>());
	return true;
}

} // namespace

bool parse_net_profiles(std::string_view json_text, NetProfiles &out, std::string &error) {
	const nlohmann::json doc = nlohmann::json::parse(json_text, nullptr, false);
	if (doc.is_discarded() || !doc.is_object()) {
		error = "net.json: not a JSON object";
		return false;
	}
	for (const auto &[key, value] : doc.items()) {
		// lobby: parse_lobby_config; raid: parse_raid_config; level, raid_ports: #684; levels: #1479; event_*:
		// parse_event_config; client: parse_client_config; view: the game's views (#901, actor_view.gd)
		if (key != "schema" && key != "notes" && key != "profiles" && key != "lobby" && key != "raid" &&
				key != "level" && key != "levels" && key != "public_levels" && key != "raid_ports" && key != "event_match_ticks" &&
				key != "event_policy" && key != "client" && key != "view") {
			error = "net.json: unknown key \"" + key + "\"";
			return false;
		}
	}
	const auto schema = doc.find("schema");
	if (schema == doc.end() || *schema != 1) {
		error = "net.json: \"schema\" must be 1";
		return false;
	}
	const auto profiles = doc.find("profiles");
	if (profiles == doc.end() || !profiles->is_object() || profiles->empty()) {
		error = "net.json: no \"profiles\" object";
		return false;
	}
	NetProfiles parsed;
	for (const auto &[name, profile] : profiles->items()) {
		NetDirection d;
		const size_t keys = profile.is_object() ? profile.size() - profile.count("notes") : 0;
		if (keys != 4 || !read_field(profile, "delay_ms", d.delay_ms) ||
				!read_field(profile, "jitter_ms", d.jitter_ms) || !read_field(profile, "loss_pct", d.loss_pct) ||
				!read_field(profile, "dup_pct", d.dup_pct) || !valid(d)) {
			error = "net.json: profile \"" + name + "\" needs exactly delay_ms, jitter_ms (<= delay_ms), loss_pct and dup_pct (<= 100), and notes at most";
			return false;
		}
		parsed[name] = d;
	}
	out = std::move(parsed);
	return true;
}

bool load_net_profiles(const std::string &path, NetProfiles &out, std::string &error) {
	std::ifstream file(path, std::ios::binary);
	if (!file) {
		error = "cannot read " + path;
		return false;
	}
	const std::string text((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
	return parse_net_profiles(text, out, error);
}

NetSim::NetSim(Transport &inner, const NetSimConfig &config, uint64_t seed) :
		inner_(inner), config_(config), rng_(seed != 0 ? seed : kSeedWhenZero) {}

std::optional<NetSimConfig> NetSim::parse(std::string_view spec, const NetProfiles &profiles) {
	NetDirection d;
	if (const auto named = profiles.find(spec); named != profiles.end()) {
		d = named->second;
	} else {
		uint32_t *fields[] = {&d.delay_ms, &d.jitter_ms, &d.loss_pct, &d.dup_pct};
		int count = 0;
		const char *at = spec.data();
		const char *end = spec.data() + spec.size();
		while (count < 4) {
			const auto [next, ec] = std::from_chars(at, end, *fields[count]);
			if (ec != std::errc() || next == at) {
				return std::nullopt;
			}
			++count;
			at = next;
			if (at == end) {
				break;
			}
			if (*at != ',') {
				return std::nullopt;
			}
			++at;
		}
		if (at != end || count < 3) {
			return std::nullopt;
		}
	}
	if (!valid(d)) {
		return std::nullopt;
	}
	return NetSimConfig{d, d};
}

uint32_t NetSim::roll(uint32_t below) {
	// xorshift64 (Marsaglia 2003): the state is ours, so a seed gives one sequence on every platform.
	rng_ ^= rng_ << 13;
	rng_ ^= rng_ >> 7;
	rng_ ^= rng_ << 17;
	return below == 0 ? 0 : static_cast<uint32_t>(rng_ % below);
}

int64_t NetSim::release_us(const NetDirection &direction) {
	const int64_t jitter_ms = static_cast<int64_t>(roll(2 * direction.jitter_ms + 1)) - direction.jitter_ms;
	return clock().now_us() + (static_cast<int64_t>(direction.delay_ms) + jitter_ms) * 1000;
}

void NetSim::queue(Lane &lane, int64_t at_us, NetEvent event) {
	lane.last_any_us = std::max(lane.last_any_us, at_us);
	lane.queue.emplace(std::make_pair(at_us, arrivals_++), std::move(event));
}

void NetSim::hold(Lane &lane, const NetDirection &direction, NetEvent event) {
	if (event.kind != NetEvent::Kind::kPacket) {
		const int64_t at_us = std::max({release_us(direction), lane.last_ordered_us, lane.last_any_us});
		lane.last_ordered_us = lane.last_connection_us = at_us;
		queue(lane, at_us, std::move(event));
		return;
	}
	if (event.channel == kChannelReliable) {
		lane.last_ordered_us = std::max(release_us(direction), lane.last_ordered_us);
		queue(lane, lane.last_ordered_us, std::move(event));
		return;
	}
	if (roll(100) < direction.loss_pct) {
		return;
	}
	const int64_t at_us = std::max(release_us(direction), lane.last_connection_us);
	if (roll(100) < direction.dup_pct) {
		queue(lane, std::max(release_us(direction), lane.last_connection_us), event);
	}
	queue(lane, at_us, std::move(event));
}

bool NetSim::send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) {
	if (channel >= kChannels || bytes.size() > kMaxPacketBytes || !live_.contains(peer)) {
		return false;
	}
	NetEvent packet;
	packet.peer = peer;
	packet.channel = channel;
	packet.bytes.assign(bytes.begin(), bytes.end());
	hold(up_, config_.up, std::move(packet));
	return true;
}

void NetSim::disconnect(PeerId peer) {
	if (live_.erase(peer) == 0) {
		return;
	}
	NetEvent gone;
	gone.kind = NetEvent::Kind::kDisconnected;
	gone.peer = peer;
	hold(up_, config_.up, std::move(gone));
}

int NetSim::rtt_ms(PeerId peer) const {
	const int inner = inner_.rtt_ms(peer);
	return inner < 0 ? inner : inner + static_cast<int>(config_.up.delay_ms + config_.down.delay_ms);
}

void NetSim::poll(std::vector<NetEvent> &events) {
	const int64_t now_us = clock().now_us();
	while (!up_.queue.empty() && up_.queue.begin()->first.first <= now_us) {
		const NetEvent &event = up_.queue.begin()->second;
		if (event.kind == NetEvent::Kind::kDisconnected) {
			inner_.disconnect(event.peer);
		} else {
			inner_.send(event.peer, event.channel, event.bytes); // a peer gone meanwhile: the packet is dropped
		}
		up_.queue.erase(up_.queue.begin());
	}
	taken_.clear();
	inner_.poll(taken_);
	for (NetEvent &event : taken_) {
		hold(down_, config_.down, std::move(event));
	}
	while (!down_.queue.empty() && down_.queue.begin()->first.first <= now_us) {
		const NetEvent &event = down_.queue.begin()->second;
		if (event.kind == NetEvent::Kind::kConnected) {
			live_.insert(event.peer);
		} else if (event.kind == NetEvent::Kind::kDisconnected) {
			live_.erase(event.peer);
		}
		events.push_back(std::move(down_.queue.begin()->second));
		down_.queue.erase(down_.queue.begin());
	}
}

} // namespace net
