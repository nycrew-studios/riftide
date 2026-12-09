#include "net/enet_transport.h"

#include <enet/enet.h>

#include <string>

namespace net {

EnetTransport::EnetTransport() { initialized_ = enet_initialize() == 0; }

EnetTransport::~EnetTransport() {
	if (host_ != nullptr) {
		for (const auto &[id, peer] : peers_) {
			enet_peer_disconnect_now(peer, 0);
		}
		enet_host_destroy(host_);
	}
	if (initialized_) {
		enet_deinitialize();
	}
}

uint16_t EnetTransport::local_port() const { return host_ != nullptr ? host_->address.port : 0; }

bool EnetTransport::listen(uint16_t port) {
	if (!initialized_ || host_ != nullptr) {
		return false;
	}
	ENetAddress address{};
	address.host = ENET_HOST_ANY;
	address.port = port;
	host_ = enet_host_create(&address, kMaxEnetPeers, kChannels, 0, 0);
	return host_ != nullptr;
}

PeerId EnetTransport::adopt(ENetPeer *peer) {
	const PeerId id = next_peer_++;
	peer->data = reinterpret_cast<void *>(static_cast<uintptr_t>(id));
	enet_peer_timeout(peer, 0, kPatientTimeoutMs, kPatientTimeoutMs);
	peers_[id] = peer;
	return id;
}

ENetPeer *EnetTransport::find(PeerId peer) const {
	const auto it = peers_.find(peer);
	return it != peers_.end() ? it->second : nullptr;
}

PeerId EnetTransport::connect(std::string_view host, uint16_t port) {
	if (!initialized_ || port == 0) {
		return kNoPeer;
	}
	if (host_ == nullptr) {
		host_ = enet_host_create(nullptr, 1, kChannels, 0, 0);
		if (host_ == nullptr) {
			return kNoPeer;
		}
	}
	ENetAddress address{};
	if (enet_address_set_host(&address, std::string(host).c_str()) != 0) {
		return kNoPeer;
	}
	address.port = port;
	ENetPeer *peer = enet_host_connect(host_, &address, kChannels, 0);
	return peer != nullptr ? adopt(peer) : kNoPeer;
}

void EnetTransport::poll(std::vector<NetEvent> &events) {
	for (NetEvent &event : reported_) {
		events.push_back(std::move(event));
	}
	reported_.clear();
	if (host_ == nullptr) {
		return;
	}
	ENetEvent event;
	while (enet_host_service(host_, &event, 0) > 0) {
		NetEvent out;
		switch (event.type) {
			case ENET_EVENT_TYPE_CONNECT:
				out.kind = NetEvent::Kind::kConnected;
				// Our own connect already has an id; a peer that connected to us gets one now.
				out.peer = event.peer->data != nullptr ? static_cast<PeerId>(reinterpret_cast<uintptr_t>(event.peer->data)) : adopt(event.peer);
				break;
			case ENET_EVENT_TYPE_DISCONNECT:
				out.kind = NetEvent::Kind::kDisconnected;
				out.peer = static_cast<PeerId>(reinterpret_cast<uintptr_t>(event.peer->data));
				event.peer->data = nullptr;
				peers_.erase(out.peer);
				break;
			case ENET_EVENT_TYPE_RECEIVE:
				out.kind = NetEvent::Kind::kPacket;
				out.peer = static_cast<PeerId>(reinterpret_cast<uintptr_t>(event.peer->data));
				out.channel = event.channelID;
				out.bytes.assign(event.packet->data, event.packet->data + event.packet->dataLength);
				enet_packet_destroy(event.packet);
				break;
			case ENET_EVENT_TYPE_NONE:
				continue;
		}
		if (out.peer != kNoPeer) {
			events.push_back(std::move(out));
		}
	}
	enet_host_flush(host_);
}

bool EnetTransport::send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) {
	ENetPeer *target = find(peer);
	if (target == nullptr || channel >= kChannels || bytes.size() > kMaxPacketBytes) {
		return false;
	}
	// An unreliable packet past the MTU is sent in unreliable fragments: ENet's default would make them reliable.
	const enet_uint32 flags = channel == kChannelReliable ? ENET_PACKET_FLAG_RELIABLE : ENET_PACKET_FLAG_UNRELIABLE_FRAGMENT;
	ENetPacket *packet = enet_packet_create(bytes.data(), bytes.size(), flags);
	if (packet == nullptr) {
		return false;
	}
	if (enet_peer_send(target, channel, packet) != 0) {
		enet_packet_destroy(packet);
		return false;
	}
	return true;
}

int EnetTransport::rtt_ms(PeerId peer) const {
	const ENetPeer *target = find(peer);
	return target != nullptr ? static_cast<int>(target->roundTripTime) : -1;
}

bool EnetTransport::set_timeout_ms(PeerId peer, uint32_t ms) {
	ENetPeer *target = find(peer);
	if (target == nullptr || ms == 0) {
		return false;
	}
	// A limit of 0: the timeout is `ms` after the oldest unanswered reliable command, however many resends.
	enet_peer_timeout(target, 0, ms, ms);
	return true;
}

void EnetTransport::disconnect(PeerId peer) {
	ENetPeer *target = find(peer);
	if (target == nullptr) {
		return;
	}
	const bool handshaking = target->state >= ENET_PEER_STATE_CONNECTING && target->state <= ENET_PEER_STATE_CONNECTION_SUCCEEDED;
	// Later: reliable packets already sent (a lobby's refusal) go out first; enet_peer_disconnect would drop them.
	// A peer with nothing queued, or still handshaking, closes as enet_peer_disconnect does.
	enet_peer_disconnect_later(target, 0);
	if (handshaking) {
		// ENet resets a peer that has not finished connecting at once, with no event: report it ourselves.
		target->data = nullptr;
		peers_.erase(peer);
		NetEvent gone;
		gone.kind = NetEvent::Kind::kDisconnected;
		gone.peer = peer;
		reported_.push_back(std::move(gone));
	}
}

} // namespace net
