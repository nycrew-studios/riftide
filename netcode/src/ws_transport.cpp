// RFC 6455 binary WebSocket implementation of net::Transport (Epic 4B, #9).
#include "net/ws_transport.h"

#include <arpa/inet.h>
#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <string>

namespace net {

namespace {

constexpr const char *kWsGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
constexpr size_t kMaxHttpHeaderBytes = 16 * 1024;
constexpr int64_t kPingIntervalUs = 500 * 1000; // 500 ms RTT / liveness ping

// Minimal RFC 3174 SHA-1 for RFC 6455 Sec-WebSocket-Accept (no external crypto dep).
std::array<uint8_t, 20> sha1(std::string_view input) {
	uint32_t h0 = 0x67452301u;
	uint32_t h1 = 0xEFCDAB89u;
	uint32_t h2 = 0x98BADCFEu;
	uint32_t h3 = 0x10325476u;
	uint32_t h4 = 0xC3D2E1F0u;

	const uint64_t bit_len = static_cast<uint64_t>(input.size()) * 8u;
	std::vector<uint8_t> msg(input.begin(), input.end());
	msg.push_back(0x80u);
	while ((msg.size() % 64u) != 56u) {
		msg.push_back(0x00u);
	}
	for (int i = 7; i >= 0; --i) {
		msg.push_back(static_cast<uint8_t>((bit_len >> (i * 8)) & 0xFFu));
	}

	auto rol = [](uint32_t v, unsigned bits) -> uint32_t {
		return (v << bits) | (v >> (32u - bits));
	};

	uint32_t w[80];
	for (size_t chunk = 0; chunk < msg.size(); chunk += 64u) {
		for (int i = 0; i < 16; ++i) {
			const size_t o = chunk + static_cast<size_t>(i) * 4u;
			w[i] = (uint32_t{msg[o]} << 24) | (uint32_t{msg[o + 1]} << 16) |
					(uint32_t{msg[o + 2]} << 8) | uint32_t{msg[o + 3]};
		}
		for (int i = 16; i < 80; ++i) {
			w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
		}
		uint32_t a = h0, b = h1, c = h2, d = h3, e = h4;
		for (int i = 0; i < 80; ++i) {
			uint32_t f = 0, k = 0;
			if (i < 20) {
				f = (b & c) | ((~b) & d);
				k = 0x5A827999u;
			} else if (i < 40) {
				f = b ^ c ^ d;
				k = 0x6ED9EBA1u;
			} else if (i < 60) {
				f = (b & c) | (b & d) | (c & d);
				k = 0x8F1BBCDCu;
			} else {
				f = b ^ c ^ d;
				k = 0xCA62C1D6u;
			}
			const uint32_t temp = rol(a, 5) + f + e + k + w[i];
			e = d;
			d = c;
			c = rol(b, 30);
			b = a;
			a = temp;
		}
		h0 += a;
		h1 += b;
		h2 += c;
		h3 += d;
		h4 += e;
	}

	std::array<uint8_t, 20> out{};
	const uint32_t hs[5] = {h0, h1, h2, h3, h4};
	for (int i = 0; i < 5; ++i) {
		out[i * 4 + 0] = static_cast<uint8_t>((hs[i] >> 24) & 0xFFu);
		out[i * 4 + 1] = static_cast<uint8_t>((hs[i] >> 16) & 0xFFu);
		out[i * 4 + 2] = static_cast<uint8_t>((hs[i] >> 8) & 0xFFu);
		out[i * 4 + 3] = static_cast<uint8_t>(hs[i] & 0xFFu);
	}
	return out;
}

std::string base64_encode(std::span<const uint8_t> data) {
	static constexpr char kTab[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
	std::string out;
	out.reserve(((data.size() + 2u) / 3u) * 4u);
	for (size_t i = 0; i < data.size(); i += 3u) {
		const uint32_t a = data[i];
		const uint32_t b = (i + 1u < data.size()) ? data[i + 1u] : 0u;
		const uint32_t c = (i + 2u < data.size()) ? data[i + 2u] : 0u;
		const uint32_t n = (a << 16) | (b << 8) | c;
		out.push_back(kTab[(n >> 18) & 0x3Fu]);
		out.push_back(kTab[(n >> 12) & 0x3Fu]);
		out.push_back((i + 1u < data.size()) ? kTab[(n >> 6) & 0x3Fu] : '=');
		out.push_back((i + 2u < data.size()) ? kTab[n & 0x3Fu] : '=');
	}
	return out;
}

std::string ws_accept_key(std::string_view client_key) {
	std::string combined;
	combined.reserve(client_key.size() + std::strlen(kWsGuid));
	combined.append(client_key);
	combined.append(kWsGuid);
	const auto digest = sha1(combined);
	return base64_encode(digest);
}

bool set_nonblocking_nodelay(int fd) {
	const int flags = ::fcntl(fd, F_GETFL, 0);
	if (flags < 0 || ::fcntl(fd, F_SETFL, flags | O_NONBLOCK) < 0) {
		return false;
	}
	int one = 1;
	::setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one));
	return true;
}

std::string lower_ascii(std::string_view s) {
	std::string out(s.size(), '\0');
	for (size_t i = 0; i < s.size(); ++i) {
		out[i] = static_cast<char>(std::tolower(static_cast<unsigned char>(s[i])));
	}
	return out;
}

std::string trim_ws(std::string_view s) {
	size_t a = 0;
	while (a < s.size() && (s[a] == ' ' || s[a] == '\t' || s[a] == '\r' || s[a] == '\n')) {
		++a;
	}
	size_t b = s.size();
	while (b > a && (s[b - 1] == ' ' || s[b - 1] == '\t' || s[b - 1] == '\r' || s[b - 1] == '\n')) {
		--b;
	}
	return std::string(s.substr(a, b - a));
}

bool find_header_value(std::string_view headers, std::string_view name_lower, std::string &value_out) {
	size_t pos = 0;
	while (pos < headers.size()) {
		size_t nl = headers.find("\r\n", pos);
		if (nl == std::string_view::npos) {
			nl = headers.size();
		}
		const std::string_view line = headers.substr(pos, nl - pos);
		const size_t colon = line.find(':');
		if (colon != std::string_view::npos) {
			if (lower_ascii(trim_ws(line.substr(0, colon))) == name_lower) {
				value_out = trim_ws(line.substr(colon + 1));
				return true;
			}
		}
		pos = nl + 2;
	}
	return false;
}

ssize_t send_nosig(int fd, const void *buf, size_t len) {
#ifdef MSG_NOSIGNAL
	return ::send(fd, buf, len, MSG_NOSIGNAL);
#else
	return ::send(fd, buf, len, 0);
#endif
}

uint32_t next_rng(uint32_t &state) {
	state ^= state << 13;
	state ^= state >> 17;
	state ^= state << 5;
	return state;
}

void write_u64_le(uint8_t *dst, uint64_t v) {
	for (int i = 0; i < 8; ++i) {
		dst[i] = static_cast<uint8_t>((v >> (i * 8)) & 0xFFu);
	}
}

uint64_t read_u64_le(const uint8_t *src) {
	uint64_t v = 0;
	for (int i = 0; i < 8; ++i) {
		v |= uint64_t{src[i]} << (i * 8);
	}
	return v;
}

} // namespace

WsTransport::WsTransport() = default;

WsTransport::~WsTransport() {
	for (auto &[id, p] : peers_) {
		if (p.fd >= 0) {
			::close(p.fd);
			p.fd = -1;
		}
	}
	peers_.clear();
	if (listen_fd_ >= 0) {
		::close(listen_fd_);
		listen_fd_ = -1;
	}
}

bool WsTransport::listen(uint16_t port) {
	return listen_on("0.0.0.0", port);
}

bool WsTransport::listen_on(std::string_view bind_host, uint16_t port) {
	if (is_open_) {
		return false;
	}
	sockaddr_in addr{};
	addr.sin_family = AF_INET;
	addr.sin_port = htons(port);
	if (bind_host.empty() || bind_host == "0.0.0.0") {
		addr.sin_addr.s_addr = htonl(INADDR_ANY);
	} else if (bind_host == "localhost") {
		addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
	} else {
		const std::string host_str(bind_host);
		if (::inet_pton(AF_INET, host_str.c_str(), &addr.sin_addr) != 1) {
			return false;
		}
	}
	const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
	if (fd < 0) {
		return false;
	}
	int one = 1;
	::setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
	if (!set_nonblocking_nodelay(fd)) {
		::close(fd);
		return false;
	}
	if (::bind(fd, reinterpret_cast<sockaddr *>(&addr), sizeof(addr)) < 0 || ::listen(fd, 128) < 0) {
		::close(fd);
		return false;
	}
	sockaddr_in bound{};
	socklen_t len = sizeof(bound);
	if (::getsockname(fd, reinterpret_cast<sockaddr *>(&bound), &len) == 0) {
		local_port_ = ntohs(bound.sin_port);
	} else {
		local_port_ = port;
	}
	listen_fd_ = fd;
	is_server_ = true;
	is_open_ = true;
	return true;
}

PeerId WsTransport::connect(std::string_view host, uint16_t port) {
	if (is_server_ || port == 0 || host.empty() || peers_.size() >= kMaxWsPeers) {
		return kNoPeer;
	}
	addrinfo hints{};
	hints.ai_family = AF_UNSPEC;
	hints.ai_socktype = SOCK_STREAM;
	addrinfo *res = nullptr;
	const std::string host_str(host);
	const std::string port_str = std::to_string(port);
	if (::getaddrinfo(host_str.c_str(), port_str.c_str(), &hints, &res) != 0 || res == nullptr) {
		return kNoPeer;
	}
	int fd = -1;
	bool in_progress = false;
	for (addrinfo *it = res; it != nullptr; it = it->ai_next) {
		fd = ::socket(it->ai_family, it->ai_socktype, it->ai_protocol);
		if (fd < 0) {
			continue;
		}
		if (!set_nonblocking_nodelay(fd)) {
			::close(fd);
			fd = -1;
			continue;
		}
		const int rc = ::connect(fd, it->ai_addr, it->ai_addrlen);
		if (rc == 0) {
			in_progress = false;
			break;
		}
		if (errno == EINPROGRESS) {
			in_progress = true;
			break;
		}
		::close(fd);
		fd = -1;
	}
	::freeaddrinfo(res);
	if (fd < 0) {
		return kNoPeer;
	}

	is_open_ = true;
	const PeerId id = next_peer_++;
	const int64_t now_us = clock_.now_us();

	Peer p;
	p.id = id;
	p.fd = fd;
	p.is_client = true;
	p.connect_host = host_str;
	p.connect_port = port;
	p.created_us = now_us;
	p.last_recv_us = now_us;
	p.last_ping_us = now_us;

	// Build client HTTP Upgrade request with random 16-byte Sec-WebSocket-Key.
	std::array<uint8_t, 16> nonce{};
	for (size_t i = 0; i < nonce.size(); i += 4) {
		const uint32_t r = next_rng(mask_rng_) ^ static_cast<uint32_t>(now_us + static_cast<int64_t>(id) * 131);
		nonce[i + 0] = static_cast<uint8_t>(r & 0xFFu);
		nonce[i + 1] = static_cast<uint8_t>((r >> 8) & 0xFFu);
		nonce[i + 2] = static_cast<uint8_t>((r >> 16) & 0xFFu);
		nonce[i + 3] = static_cast<uint8_t>((r >> 24) & 0xFFu);
	}
	const std::string key = base64_encode(nonce);
	p.expected_accept = ws_accept_key(key);
	const std::string req =
			"GET / HTTP/1.1\r\n"
			"Host: " + host_str + ":" + port_str + "\r\n"
			"Upgrade: websocket\r\n"
			"Connection: Upgrade\r\n"
			"Sec-WebSocket-Key: " + key + "\r\n"
			"Sec-WebSocket-Version: 13\r\n\r\n";
	p.out_reliable_bytes += req.size();
	p.out_reliable.push_back(OutFrame{kChannelReliable, std::vector<uint8_t>(req.begin(), req.end())});
	p.state = in_progress ? PeerState::kTcpConnecting : PeerState::kHandshake;

	peers_.emplace(id, std::move(p));
	return id;
}

void WsTransport::accept_new(int64_t now_us) {
	if (listen_fd_ < 0) {
		return;
	}
	int overflow_dropped = 0;
	while (true) {
		sockaddr_in addr{};
		socklen_t len = sizeof(addr);
		const int cfd = ::accept(listen_fd_, reinterpret_cast<sockaddr *>(&addr), &len);
		if (cfd < 0) {
			break;
		}
		if (peers_.size() >= kMaxWsPeers) {
			::close(cfd);
			if (++overflow_dropped >= 16) {
				break;
			}
			continue;
		}
		if (!set_nonblocking_nodelay(cfd)) {
			::close(cfd);
			continue;
		}
		const PeerId id = next_peer_++;
		Peer p;
		p.id = id;
		p.fd = cfd;
		p.is_client = false;
		p.state = PeerState::kHandshake;
		p.created_us = now_us;
		p.last_recv_us = now_us;
		p.last_ping_us = now_us;
		peers_.emplace(id, std::move(p));
	}
}

bool WsTransport::queue_ws_frame(Peer &p, uint8_t opcode, uint8_t channel,
		std::span<const uint8_t> payload, bool prefix_tag, uint8_t tag) {
	const size_t total_len = payload.size() + (prefix_tag ? 1u : 0u);
	std::vector<uint8_t> frame;
	frame.reserve(total_len + 14u);

	frame.push_back(static_cast<uint8_t>(0x80u | (opcode & 0x0Fu))); // FIN=1
	const uint8_t mask_bit = p.is_client ? 0x80u : 0x00u;
	if (total_len < 126u) {
		frame.push_back(static_cast<uint8_t>(mask_bit | total_len));
	} else if (total_len <= 0xFFFFu) {
		frame.push_back(static_cast<uint8_t>(mask_bit | 126u));
		frame.push_back(static_cast<uint8_t>((total_len >> 8) & 0xFFu));
		frame.push_back(static_cast<uint8_t>(total_len & 0xFFu));
	} else {
		frame.push_back(static_cast<uint8_t>(mask_bit | 127u));
		for (int i = 7; i >= 0; --i) {
			frame.push_back(static_cast<uint8_t>((static_cast<uint64_t>(total_len) >> (i * 8)) & 0xFFu));
		}
	}

	uint8_t mask[4] = {0, 0, 0, 0};
	if (p.is_client) {
		const uint32_t r = next_rng(mask_rng_);
		mask[0] = static_cast<uint8_t>(r & 0xFFu);
		mask[1] = static_cast<uint8_t>((r >> 8) & 0xFFu);
		mask[2] = static_cast<uint8_t>((r >> 16) & 0xFFu);
		mask[3] = static_cast<uint8_t>((r >> 24) & 0xFFu);
		frame.insert(frame.end(), mask, mask + 4);
	}

	size_t idx = 0;
	if (prefix_tag) {
		frame.push_back(static_cast<uint8_t>(tag ^ mask[idx & 3u]));
		++idx;
	}
	for (uint8_t b : payload) {
		frame.push_back(static_cast<uint8_t>(b ^ mask[idx & 3u]));
		++idx;
	}

	if (channel == kChannelUnreliable) {
		while (p.out_unreliable.size() >= kMaxWsPendingUnreliable) {
			p.out_unreliable.pop_front();
		}
		p.out_unreliable.push_back(OutFrame{channel, std::move(frame)});
		return true;
	}
	if (p.out_reliable_bytes + frame.size() > kMaxWsPendingReliableBytes) {
		p.overflowed = true;
		return false;
	}
	p.out_reliable_bytes += frame.size();
	p.out_reliable.push_back(OutFrame{channel, std::move(frame)});
	return true;
}

bool WsTransport::flush_outbound(Peer &p) {
	while (true) {
		if (p.active_out_off >= p.active_out.size()) {
			p.active_out.clear();
			p.active_out_off = 0;
			if (!p.out_reliable.empty()) {
				p.active_out = std::move(p.out_reliable.front().raw);
				p.out_reliable.pop_front();
				p.out_reliable_bytes = (p.out_reliable_bytes >= p.active_out.size())
						? (p.out_reliable_bytes - p.active_out.size())
						: 0;
			} else if (!p.out_unreliable.empty()) {
				p.active_out = std::move(p.out_unreliable.front().raw);
				p.out_unreliable.pop_front();
			} else {
				return true;
			}
		}
		const ssize_t sent = send_nosig(p.fd, p.active_out.data() + p.active_out_off,
				p.active_out.size() - p.active_out_off);
		if (sent > 0) {
			p.active_out_off += static_cast<size_t>(sent);
			continue;
		}
		if (sent < 0 && errno == EINTR) {
			continue;
		}
		if (sent < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
			return true;
		}
		return false; // broken pipe / reset
	}
}

bool WsTransport::handle_server_handshake(Peer &p, int64_t now_us, std::vector<NetEvent> &events) {
	const char *delim = "\r\n\r\n";
	const auto it = std::search(p.in_buf.begin(), p.in_buf.end(), delim, delim + 4);
	if (it == p.in_buf.end()) {
		return p.in_buf.size() <= kMaxHttpHeaderBytes;
	}
	const size_t header_end = static_cast<size_t>(it - p.in_buf.begin()) + 4u;
	const std::string_view headers(reinterpret_cast<const char *>(p.in_buf.data()), header_end);
	std::string key;
	if (!find_header_value(headers, "sec-websocket-key", key) || key.empty()) {
		return false;
	}
	const std::string accept = ws_accept_key(key);
	const std::string resp =
			"HTTP/1.1 101 Switching Protocols\r\n"
			"Upgrade: websocket\r\n"
			"Connection: Upgrade\r\n"
			"Sec-WebSocket-Accept: " + accept + "\r\n\r\n";
	p.out_reliable_bytes += resp.size();
	p.out_reliable.push_front(OutFrame{kChannelReliable, std::vector<uint8_t>(resp.begin(), resp.end())});
	p.in_buf.erase(p.in_buf.begin(), p.in_buf.begin() + static_cast<std::ptrdiff_t>(header_end));
	p.state = PeerState::kOpen;
	p.last_recv_us = now_us;
	p.last_ping_us = now_us;
	p.emitted_connected = true;
	events.push_back(NetEvent{NetEvent::Kind::kConnected, p.id, kChannelReliable, {}});
	return flush_outbound(p);
}

bool WsTransport::handle_client_handshake(Peer &p, int64_t now_us, std::vector<NetEvent> &events) {
	const char *delim = "\r\n\r\n";
	const auto it = std::search(p.in_buf.begin(), p.in_buf.end(), delim, delim + 4);
	if (it == p.in_buf.end()) {
		return p.in_buf.size() <= kMaxHttpHeaderBytes;
	}
	const size_t header_end = static_cast<size_t>(it - p.in_buf.begin()) + 4u;
	const std::string_view headers(reinterpret_cast<const char *>(p.in_buf.data()), header_end);
	if (headers.find(" 101 ") == std::string_view::npos) {
		return false;
	}
	std::string accept;
	if (!find_header_value(headers, "sec-websocket-accept", accept) || accept != p.expected_accept) {
		return false;
	}
	p.in_buf.erase(p.in_buf.begin(), p.in_buf.begin() + static_cast<std::ptrdiff_t>(header_end));
	p.state = PeerState::kOpen;
	p.last_recv_us = now_us;
	p.last_ping_us = now_us;
	p.emitted_connected = true;
	events.push_back(NetEvent{NetEvent::Kind::kConnected, p.id, kChannelReliable, {}});
	return true;
}

void WsTransport::handle_app_message(Peer &p, int64_t now_us, std::span<const uint8_t> msg, std::vector<NetEvent> &events) {
	if (msg.empty()) {
		return;
	}
	const uint8_t tag = msg[0];
	const std::span<const uint8_t> body = msg.subspan(1);
	if (tag == kWsTagReliable || tag == kWsTagUnreliable) {
		if (body.size() > kMaxPacketBytes) {
			return;
		}
		events.push_back(NetEvent{
				NetEvent::Kind::kPacket,
				p.id,
				tag == kWsTagReliable ? kChannelReliable : kChannelUnreliable,
				std::vector<uint8_t>(body.begin(), body.end()),
		});
	} else if (tag == kWsTagPing && body.size() == 8u) {
		queue_ws_frame(p, 0x02u, kChannelReliable, body, true, kWsTagPong);
	} else if (tag == kWsTagPong && body.size() == 8u) {
		const uint64_t sent_us = read_u64_le(body.data());
		if (static_cast<int64_t>(sent_us) <= now_us) {
			const int sample = static_cast<int>((now_us - static_cast<int64_t>(sent_us)) / 1000);
			p.rtt_ms = p.has_rtt ? (p.rtt_ms * 3 + sample) / 4 : sample;
			p.has_rtt = true;
		}
	}
}

bool WsTransport::parse_frames(Peer &p, int64_t now_us, std::vector<NetEvent> &events) {
	size_t consumed = 0;
	while (p.in_buf.size() - consumed >= 2u) {
		const uint8_t *d = p.in_buf.data() + consumed;
		const size_t avail = p.in_buf.size() - consumed;
		const bool fin = (d[0] & 0x80u) != 0;
		if ((d[0] & 0x70u) != 0) {
			return false; // RFC 6455: RSV1..3 must be 0 when no extension negotiated
		}
		const uint8_t opcode = static_cast<uint8_t>(d[0] & 0x0Fu);
		const bool masked = (d[1] & 0x80u) != 0;
		// RFC 6455 §5.1: client->server frames MUST be masked; server->client MUST NOT be masked.
		if (!p.is_client && !masked) {
			return false;
		}
		if (p.is_client && masked) {
			return false;
		}
		uint64_t len = d[1] & 0x7Fu;
		// RFC 6455 §5.5: control frames must not be fragmented and payload len <= 125.
		if ((opcode & 0x08u) != 0 && (!fin || len > 125u)) {
			return false;
		}
		size_t hdr = 2u;

		if (len == 126u) {
			if (avail < hdr + 2u) {
				break;
			}
			len = (uint64_t{d[2]} << 8) | uint64_t{d[3]};
			hdr += 2u;
		} else if (len == 127u) {
			if (avail < hdr + 8u) {
				break;
			}
			len = 0;
			for (int i = 0; i < 8; ++i) {
				len = (len << 8) | uint64_t{d[2 + i]};
			}
			hdr += 8u;
		}

		// Cap individual frame size to prevent OOM DoS (1 MiB + 1 byte channel tag)
		if (len > kMaxPacketBytes + 1u) {
			return false;
		}
		if (masked) {
			if (avail < hdr + 4u) {
				break;
			}
			hdr += 4u;
		}
		if (avail < hdr + len) {
			break;
		}

		std::vector<uint8_t> payload(static_cast<size_t>(len));
		if (len > 0) {
			const uint8_t *src = d + hdr;
			if (masked) {
				const uint8_t *mask = d + hdr - 4u;
				for (size_t i = 0; i < payload.size(); ++i) {
					payload[i] = static_cast<uint8_t>(src[i] ^ mask[i & 3u]);
				}
			} else {
				std::memcpy(payload.data(), src, payload.size());
			}
		}
		consumed += hdr + static_cast<size_t>(len);
		p.last_recv_us = now_us;

		if (opcode == 0x08u) { // Close
			if (!p.close_frame_queued) {
				p.close_frame_queued = true;
				queue_ws_frame(p, 0x08u, kChannelReliable, {}, false, 0);
				flush_outbound(p);
			}
			p.in_buf.erase(p.in_buf.begin(), p.in_buf.begin() + static_cast<std::ptrdiff_t>(consumed));
			return false;
		}
		if (opcode == 0x09u) { // RFC 6455 Ping -> reply Pong
			if (!queue_ws_frame(p, 0x0Au, kChannelReliable, payload, false, 0)) {
				return false;
			}
			continue;
		}
		if (opcode == 0x0Au) { // RFC 6455 Pong
			continue;
		}

		if (opcode == 0x00u) { // Continuation
			if (!p.in_frag || p.frag_buf.size() + payload.size() > kMaxPacketBytes + 1u) {
				return false;
			}
			p.frag_buf.insert(p.frag_buf.end(), payload.begin(), payload.end());
			if (fin) {
				if (p.frag_opcode == 0x02u) {
					handle_app_message(p, now_us, p.frag_buf, events);
				}
				p.frag_buf.clear();
				p.in_frag = false;
			}
		} else if (opcode == 0x01u) {
			// WsTransport is strictly binary RFC 6455; reject text frames cleanly.
			return false;
		} else if (opcode == 0x02u) {
			if (p.in_frag) {
				return false; // interleaved data frame before continuation finished
			}
			if (!fin) {
				p.in_frag = true;
				p.frag_opcode = opcode;
				p.frag_buf = std::move(payload);
			} else {
				handle_app_message(p, now_us, payload, events);
			}
		} else {
			return false;
		}
	}
	if (consumed > 0) {
		p.in_buf.erase(p.in_buf.begin(), p.in_buf.begin() + static_cast<std::ptrdiff_t>(consumed));
	}
	return !p.overflowed;
}

void WsTransport::close_peer(Peer &p, std::vector<NetEvent> &events) {
	if (p.fd >= 0) {
		::close(p.fd);
		p.fd = -1;
	}
	if (p.emitted_connected || p.is_client) {
		events.push_back(NetEvent{NetEvent::Kind::kDisconnected, p.id, kChannelReliable, {}});
	}
}

void WsTransport::service_peer(Peer &p, int64_t now_us, short revents, std::vector<NetEvent> &events, bool &remove) {
	remove = false;
	if (p.overflowed || (revents & POLLNVAL) != 0) {
		remove = true;
		return;
	}
	if (p.state == PeerState::kTcpConnecting) {
		if ((revents & (POLLOUT | POLLERR | POLLHUP)) != 0) {
			int so_err = 0;
			socklen_t slen = sizeof(so_err);
			if (::getsockopt(p.fd, SOL_SOCKET, SO_ERROR, &so_err, &slen) < 0 || so_err != 0) {
				remove = true;
				return;
			}
			p.state = PeerState::kHandshake;
			if (!flush_outbound(p)) {
				remove = true;
				return;
			}
		} else {
			const uint32_t limit_ms = p.is_client ? p.timeout_ms : kWsHandshakeTimeoutMs;
			if (now_us - p.created_us >= int64_t{limit_ms} * 1000) {
				remove = true;
			}
			return;
		}
	}

	const auto has_outbound = [&p]() {
		return p.active_out_off < p.active_out.size() || !p.out_reliable.empty() || !p.out_unreliable.empty();
	};

	// Flush outbound writes when socket is writable
	if ((revents & POLLOUT) != 0 && has_outbound()) {
		if (!flush_outbound(p)) {
			remove = true;
			return;
		}
	}

	// Read inbound bytes only when socket is readable / errored / hung up
	bool read_any = false;
	if ((revents & (POLLIN | POLLHUP | POLLERR)) != 0) {
		uint8_t tmp[16384];
		while (true) {
			const ssize_t got = ::recv(p.fd, tmp, sizeof(tmp), 0);
			if (got > 0) {
				if (p.in_buf.size() + static_cast<size_t>(got) > kMaxWsInBufBytes) {
					remove = true;
					return;
				}
				p.in_buf.insert(p.in_buf.end(), tmp, tmp + got);
				p.last_recv_us = now_us;
				read_any = true;
				continue;
			}
			if (got == 0) {
				// Peer closed TCP; process any buffered frames before closing
				if (p.state == PeerState::kOpen && !p.in_buf.empty()) {
					parse_frames(p, now_us, events);
				}
				remove = true;
				return;
			}
			if (errno == EINTR) {
				continue;
			}
			if (errno == EAGAIN || errno == EWOULDBLOCK) {
				break;
			}
			remove = true;
			return;
		}
	}

	bool queued_here = false;
	if (p.state == PeerState::kHandshake && (read_any || !p.in_buf.empty())) {
		const bool ok = p.is_client
				? handle_client_handshake(p, now_us, events)
				: handle_server_handshake(p, now_us, events);
		if (!ok) {
			remove = true;
			return;
		}
	}

	if (p.state == PeerState::kOpen) {
		if (!p.in_buf.empty()) {
			const size_t before_rel = p.out_reliable.size();
			if (!parse_frames(p, now_us, events)) {
				remove = true;
				return;
			}
			if (p.out_reliable.size() != before_rel) {
				queued_here = true;
			}
		}
		// Periodic binary ping for RTT & silence detection
		if (now_us - p.last_ping_us >= kPingIntervalUs) {
			p.last_ping_us = now_us;
			uint8_t ts[8];
			write_u64_le(ts, static_cast<uint64_t>(now_us));
			if (!queue_ws_frame(p, 0x02u, kChannelReliable, ts, true, kWsTagPing)) {
				remove = true;
				return;
			}
			queued_here = true;
		}
		if (p.overflowed) {
			remove = true;
			return;
		}
		if (queued_here && has_outbound()) {
			if (!flush_outbound(p)) {
				remove = true;
				return;
			}
		}
	} else if (p.state == PeerState::kClosing) {
		if (p.active_out_off >= p.active_out.size() && p.out_reliable.empty()) {
			remove = true;
			return;
		}
	}

	// Enforce handshake deadline (Slowloris guard) on server peers, or silence timeout
	if (!p.is_client && (p.state == PeerState::kHandshake || p.state == PeerState::kTcpConnecting)) {
		if (now_us - p.created_us >= int64_t{kWsHandshakeTimeoutMs} * 1000) {
			remove = true;
			return;
		}
	} else if (now_us - p.last_recv_us >= int64_t{p.timeout_ms} * 1000) {
		remove = true;
		return;
	}
}

void WsTransport::poll(std::vector<NetEvent> &events) {
	if (!pending_events_.empty()) {
		events.insert(events.end(), std::make_move_iterator(pending_events_.begin()),
				std::make_move_iterator(pending_events_.end()));
		pending_events_.clear();
	}
	const int64_t now_us = clock_.now_us();

	std::vector<pollfd> pfds;
	std::vector<PeerId> poll_peers;
	pfds.reserve(peers_.size() + (listen_fd_ >= 0 ? 1u : 0u));
	poll_peers.reserve(peers_.size());

	const bool has_listen = (listen_fd_ >= 0);
	if (has_listen) {
		pfds.push_back(pollfd{listen_fd_, POLLIN, 0});
	}
	for (const auto &[id, p] : peers_) {
		if (p.fd < 0) {
			continue;
		}
		short ev = 0;
		if (p.state == PeerState::kTcpConnecting) {
			ev = POLLOUT;
		} else {
			ev = POLLIN;
			if (p.active_out_off < p.active_out.size() || !p.out_reliable.empty() || !p.out_unreliable.empty()) {
				ev |= POLLOUT;
			}
		}
		pfds.push_back(pollfd{p.fd, ev, 0});
		poll_peers.push_back(id);
	}

	int pr = 0;
	if (!pfds.empty()) {
		pr = ::poll(pfds.data(), pfds.size(), 0);
	}

	if (has_listen && pr > 0 && (pfds[0].revents & POLLIN) != 0) {
		accept_new(now_us);
	}

	std::vector<PeerId> dead;
	const size_t offset = has_listen ? 1u : 0u;
	for (size_t i = 0; i < poll_peers.size(); ++i) {
		auto it = peers_.find(poll_peers[i]);
		if (it == peers_.end()) {
			continue;
		}
		const short revents = (pr > 0) ? pfds[offset + i].revents : 0;
		bool remove = false;
		service_peer(it->second, now_us, revents, events, remove);
		if (remove) {
			dead.push_back(it->first);
		}
	}
	for (PeerId id : dead) {
		auto it = peers_.find(id);
		if (it != peers_.end()) {
			close_peer(it->second, events);
			peers_.erase(it);
		}
	}
}

bool WsTransport::send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) {
	if (channel >= kChannels || bytes.size() > kMaxPacketBytes) {
		return false;
	}
	auto it = peers_.find(peer);
	if (it == peers_.end() || it->second.state == PeerState::kClosing || it->second.overflowed) {
		return false;
	}
	const uint8_t tag = (channel == kChannelReliable) ? kWsTagReliable : kWsTagUnreliable;
	if (!queue_ws_frame(it->second, 0x02u, channel, bytes, true, tag)) {
		return false;
	}
	if (it->second.state == PeerState::kOpen) {
		flush_outbound(it->second);
	}
	return true;
}

int WsTransport::rtt_ms(PeerId peer) const {
	auto it = peers_.find(peer);
	if (it == peers_.end()) {
		return -1;
	}
	return it->second.rtt_ms;
}

bool WsTransport::set_timeout_ms(PeerId peer, uint32_t ms) {
	if (ms == 0) {
		return false;
	}
	auto it = peers_.find(peer);
	if (it == peers_.end()) {
		return false;
	}
	it->second.timeout_ms = ms;
	return true;
}

void WsTransport::disconnect(PeerId peer) {
	auto it = peers_.find(peer);
	if (it == peers_.end()) {
		return;
	}
	Peer &p = it->second;
	if (p.state == PeerState::kClosing) {
		return;
	}
	p.out_unreliable.clear();
	if (p.state != PeerState::kOpen) {
		// Abandoned before handshake completed: close immediately and report disconnect on next poll.
		if (p.fd >= 0) {
			::close(p.fd);
			p.fd = -1;
		}
		if (p.emitted_connected || p.is_client) {
			pending_events_.push_back(NetEvent{NetEvent::Kind::kDisconnected, p.id, kChannelReliable, {}});
		}
		peers_.erase(it);
		return;
	}
	if (!p.close_frame_queued) {
		p.close_frame_queued = true;
		queue_ws_frame(p, 0x08u, kChannelReliable, {}, false, 0);
	}
	p.state = PeerState::kClosing;
	flush_outbound(p);
}

} // namespace net
