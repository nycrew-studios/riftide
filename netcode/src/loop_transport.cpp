#include "net/loop_transport.h"

#include <algorithm>

namespace net {

std::unique_ptr<LoopTransport> LoopNetwork::endpoint() { return std::unique_ptr<LoopTransport>(new LoopTransport(*this)); }

LoopTransport::~LoopTransport() {
	while (!links_.empty()) {
		disconnect(links_.begin()->first);
	}
	if (port_ != 0) {
		network_.listeners_.erase(port_);
	}
}

const Clock &LoopTransport::clock() const { return network_.clock(); }

bool LoopTransport::listen(uint16_t port) {
	if (port == 0 || port_ != 0 || network_.listeners_.contains(port)) {
		return false;
	}
	port_ = port;
	network_.listeners_[port] = this;
	return true;
}

PeerId LoopTransport::add_link(LoopTransport *remote, PeerId remote_peer, bool dialed) {
	const PeerId peer = next_peer_++;
	Link link;
	link.remote = remote;
	link.remote_peer = remote_peer;
	link.dialed = dialed;
	link.since_us = clock().now_us();
	links_[peer] = link;
	return peer;
}

void LoopTransport::report_connected(PeerId peer) {
	links_.at(peer).up = true;
	NetEvent connected;
	connected.kind = NetEvent::Kind::kConnected;
	connected.peer = peer;
	inbox_.push_back(std::move(connected));
}

PeerId LoopTransport::connect(std::string_view, uint16_t port) {
	const auto listener = network_.listeners_.find(port);
	if (listener == network_.listeners_.end() || listener->second == this) {
		return kNoPeer;
	}
	LoopTransport *server = listener->second;
	// Both ids are known before either link exists: each side's next id.
	const PeerId mine = next_peer_;
	const PeerId theirs = server->next_peer_;
	server->add_link(this, mine, false);
	const PeerId peer = add_link(server, theirs, true);
	NetEvent connected; // its first poll gives it, and from then it may send
	connected.kind = NetEvent::Kind::kConnected;
	connected.peer = peer;
	inbox_.push_back(std::move(connected));
	return peer;
}

void LoopTransport::expire(int64_t now_us) {
	for (auto it = links_.begin(); it != links_.end();) {
		const PeerId peer = it->first;
		const Link &link = it->second;
		++it; // disconnect() erases `peer` here and only touches the remote's links
		const int64_t timeout_us = int64_t{link.timeout_ms} * 1000;
		const int64_t mine_us = now_us - std::max(polled_us_, link.since_us);
		const int64_t theirs_us = now_us - std::max(link.remote->polled_us_, link.since_us);
		if (mine_us > timeout_us || theirs_us > timeout_us) {
			disconnect(peer);
		}
	}
}

void LoopTransport::poll(std::vector<NetEvent> &events) {
	const int64_t now_us = clock().now_us();
	expire(now_us);
	polled_us_ = now_us;
	for (auto &[peer, link] : links_) {
		if (link.dialed && !link.up) { // this poll answers the listener's handshake
			link.up = true;
			link.remote->report_connected(link.remote_peer);
		}
	}
	for (NetEvent &event : inbox_) {
		events.push_back(std::move(event));
	}
	inbox_.clear();
}

bool LoopTransport::send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) {
	const auto link = links_.find(peer);
	if (link == links_.end() || !link->second.up || channel >= kChannels || bytes.size() > kMaxPacketBytes) {
		return false;
	}
	NetEvent packet;
	packet.kind = NetEvent::Kind::kPacket;
	packet.peer = link->second.remote_peer;
	packet.channel = channel;
	packet.bytes.assign(bytes.begin(), bytes.end());
	link->second.remote->inbox_.push_back(std::move(packet));
	return true;
}

int LoopTransport::rtt_ms(PeerId peer) const { return links_.contains(peer) ? 0 : -1; }

bool LoopTransport::set_timeout_ms(PeerId peer, uint32_t ms) {
	const auto link = links_.find(peer);
	if (link == links_.end() || ms == 0) {
		return false;
	}
	link->second.timeout_ms = ms;
	return true;
}

void LoopTransport::drop_link(PeerId peer) {
	const auto link = links_.find(peer);
	const bool told = link->second.dialed || link->second.up; // a listener never told of the link hears nothing
	links_.erase(link);
	if (told) {
		NetEvent gone;
		gone.kind = NetEvent::Kind::kDisconnected;
		gone.peer = peer;
		inbox_.push_back(std::move(gone));
	}
}

void LoopTransport::disconnect(PeerId peer) {
	const auto link = links_.find(peer);
	if (link == links_.end()) {
		return;
	}
	const Link other = link->second;
	other.remote->drop_link(other.remote_peer);
	drop_link(peer);
}

} // namespace net
