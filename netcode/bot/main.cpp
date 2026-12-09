// combat_bot (#684: the lobby's flags; #682: a net::Bot, the soak's player, over ENet): one player that plays a raid
// with bot.h's seeded pattern, through a lobby or straight to a raid.
//
//   combat_bot --lobby host:port --name N [--auto-ready] [--poses dir] [--join-code C] [--seed S]
//   combat_bot --connect host:port --ticket T [--seed S] [--seconds N] [--poses dir] [--name N]
//
// --lobby logs in, readies when asked to (--auto-ready), joins the raid the lobby sends it to and plays until its
// result. --connect joins a combat_server raid with a roster ticket and plays until the raid lets it go, or for N
// seconds (make net-check-windows). One line a fact on standard output (welcome, refusal, raid start, result); the
// last is "<name>: left the raid at tick <t>, mismatches: <n>". Exits 0 once it has left the raid with no hash
// mismatch, 1 when the lobby or the raid turns it away or is lost or a hash disagreed, 2 on a bad command line.
#include "bot.h"

#include "net/enet_transport.h"
#include "net/protocol.h"

#include "combat/raid.h"
#include "combat/replay.h"

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>
#include <thread>

using namespace net;

namespace {

struct Args {
	std::string host;
	uint16_t port = 0;
	bool direct = false; // --connect: straight to a raid
	std::string name = "bot";
	bool auto_ready = false;
	std::string poses = "poses";
	std::string join_code;
	uint64_t ticket = 0;
	uint32_t seed = 1;
	uint64_t seconds = 0; // 0: until the raid lets it go
};

bool parse_address(const std::string &value, Args &out) {
	const size_t colon = value.rfind(':');
	const std::string port = colon == std::string::npos ? "" : value.substr(colon + 1);
	if (port.empty() || port.size() > 5 || port.find_first_not_of("0123456789") != std::string::npos ||
			std::stoi(port) > 65535) {
		return false;
	}
	out.host = value.substr(0, colon);
	out.port = static_cast<uint16_t>(std::stoi(port));
	return !out.host.empty() && out.port != 0;
}

bool parse_number(const std::string &value, uint64_t max, uint64_t &out) {
	char *end = nullptr;
	const unsigned long long n = std::strtoull(value.c_str(), &end, 10);
	if (value.empty() || *end != '\0' || value[0] == '-' || n > max) {
		return false;
	}
	out = n;
	return true;
}

bool parse_args(int argc, char **argv, Args &out) {
	bool lobby = false;
	bool named = false;
	for (int i = 1; i < argc; ++i) {
		const std::string key = argv[i];
		if (key == "--auto-ready") {
			out.auto_ready = true;
			continue;
		}
		if (i + 1 >= argc) {
			return false;
		}
		const std::string value = argv[++i];
		uint64_t n = 0;
		if (key == "--lobby" || key == "--connect") {
			if (lobby || out.direct || !parse_address(value, out)) {
				return false;
			}
			lobby = key == "--lobby";
			out.direct = key == "--connect";
		} else if (key == "--name") {
			out.name = value;
			named = true;
		} else if (key == "--poses") {
			out.poses = value;
		} else if (key == "--join-code") {
			out.join_code = value;
		} else if (key == "--ticket" && parse_number(value, UINT64_MAX, n) && n != 0) {
			out.ticket = n;
		} else if (key == "--seed" && parse_number(value, UINT32_MAX, n)) {
			out.seed = static_cast<uint32_t>(n);
		} else if (key == "--seconds" && parse_number(value, 86400, n)) {
			out.seconds = n;
		} else {
			return false;
		}
	}
	return lobby ? named && out.ticket == 0 && out.seconds == 0
				 : out.direct && out.ticket != 0 && !out.auto_ready && out.join_code.empty();
}

struct NoSink final : EventSink {
	void deliver(const SinkFrame &) override {}
};

void say(const Args &args, const std::string &line) {
	std::printf("%s: %s\n", args.name.c_str(), line.c_str());
	std::fflush(stdout);
}

void send(EnetTransport &wire, PeerId peer, const LobbyMessage &message) {
	wire.send(peer, kChannelReliable, encode_lobby(message));
}

// The raid's half: a bot on its own ENet host. Plays a 60 Hz frame on the steady clock each call.
struct Raid {
	EnetTransport wire;
	std::unique_ptr<Bot> bot;
};

// The last line, and the exit status: 0 with no mismatch.
int leave(const Args &args, const Raid &raid) {
	const ClientSession &s = raid.bot->session();
	const std::string tick = std::to_string(s.confirmed_tick());
	say(args, "left the raid at tick " + tick + ", mismatches: " + std::to_string(s.counters().mismatches));
	return s.counters().mismatches == 0 && s.ready() ? 0 : 1;
}

int run_direct(const Args &args, const combat::PoseTexts &texts, const ClientConfig &config) {
	NoSink sink;
	Raid raid;
	raid.bot = std::make_unique<Bot>(raid.wire, texts, config, sink, args.seed);
	if (!raid.wire.available() || !raid.bot->join(args.host, args.port, args.ticket)) {
		std::fprintf(stderr, "combat_bot: cannot reach %s:%u\n", args.host.c_str(), args.port);
		return 1;
	}
	constexpr auto kTick = std::chrono::microseconds(1000000 / combat::kTickRate);
	const auto start = std::chrono::steady_clock::now();
	const auto stop = start + std::chrono::seconds(args.seconds);
	auto next = start;
	bool said_ready = false;
	while (!raid.bot->session().dropped() && (args.seconds == 0 || std::chrono::steady_clock::now() < stop)) {
		raid.bot->advance();
		if (raid.bot->session().ready() && !said_ready) {
			say(args, "joined as actor " + std::to_string(raid.bot->session().local_actor()));
			said_ready = true;
		}
		next += kTick;
		std::this_thread::sleep_until(next);
	}
	return leave(args, raid);
}

int run_lobby(const Args &args, const combat::PoseTexts &texts, const ClientConfig &config) {
	EnetTransport lobby_wire;
	const PeerId lobby = lobby_wire.available() ? lobby_wire.connect(args.host, args.port) : kNoPeer;
	if (lobby == kNoPeer) {
		std::fprintf(stderr, "combat_bot: cannot reach %s:%u\n", args.host.c_str(), args.port);
		return 1;
	}
	NoSink sink;
	std::unique_ptr<Raid> raid;
	bool ready_sent = false;
	bool has_result = false;
	constexpr auto kTick = std::chrono::microseconds(1000000 / combat::kTickRate);
	auto next = std::chrono::steady_clock::now();
	while (!has_result || (raid && !raid->bot->session().dropped())) {
		std::vector<NetEvent> events;
		lobby_wire.poll(events);
		for (const NetEvent &event : events) {
			LobbyMessage in;
			if (event.kind == NetEvent::Kind::kConnected) {
				LobbyMessage hello;
				hello.id = MessageId::kHello;
				hello.hello = make_hello(args.name, args.join_code, texts);
				send(lobby_wire, lobby, hello);
			} else if (event.kind == NetEvent::Kind::kDisconnected) {
				say(args, "the lobby is gone");
				return 1;
			} else if (!decode_lobby(event.bytes, in)) {
				say(args, "an undecodable message from the lobby");
			} else if (in.id == MessageId::kWelcome) {
				say(args, "welcome " + in.name + ": " + in.text);
			} else if (in.id == MessageId::kRefused) {
				say(args, "refused: " + in.text);
				if (in.about == MessageId::kHello) {
					return 1;
				}
			} else if (in.id == MessageId::kLobby && args.auto_ready && !ready_sent) {
				LobbyMessage ready;
				ready.id = MessageId::kReady;
				ready.on = true;
				send(lobby_wire, lobby, ready);
				ready_sent = true;
				say(args, "ready");
			} else if (in.id == MessageId::kRaidStart && !raid) {
				say(args, "raid start on port " + std::to_string(in.port));
				raid = std::make_unique<Raid>();
				raid->bot = std::make_unique<Bot>(raid->wire, texts, config, sink, args.seed);
				if (!raid->bot->join(args.host, in.port, in.ticket)) {
					say(args, "cannot reach the raid");
					raid.reset();
				}
			} else if (in.id == MessageId::kRaidResult) {
				say(args, "raid result: " + in.text);
				has_result = true;
			}
		}
		if (raid && !raid->bot->session().dropped()) {
			raid->bot->advance();
		}
		next += kTick;
		std::this_thread::sleep_until(next);
	}
	return raid ? leave(args, *raid) : 0;
}

} // namespace

int main(int argc, char **argv) {
	Args args;
	if (!parse_args(argc, argv, args)) {
		std::fprintf(stderr, "usage: combat_bot --lobby host:port --name N [--auto-ready] [--poses dir] "
							 "[--join-code C] [--seed S]\n"
							 "       combat_bot --connect host:port --ticket T [--seed S] [--seconds N] [--poses dir] "
							 "[--name N]\n");
		return 2;
	}
	std::string err;
	combat::PoseTexts texts;
	ClientConfig config;
	if (!combat::read_pose_dir(args.poses, texts, err) || !load_client_config(args.poses + "/net.json", config, err)) {
		std::fprintf(stderr, "combat_bot: %s\n", err.c_str());
		return 1;
	}
	return args.direct ? run_direct(args, texts, config) : run_lobby(args, texts, config);
}
