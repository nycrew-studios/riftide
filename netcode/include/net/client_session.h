// The client session (#678, docs/architecture-online.md section 4): one player's half of a raid over any Transport
// and its Clock. It joins with a ticket, builds two worlds from the raid's hello and snapshot, and each rendered
// tick (advance) steps the *confirmed* world through the ticks the host has stepped, checks the host's state hash,
// sends the local input, and rebuilds the *predicted* world from the confirmed one up to its own present. The
// predicted world is the one the game shows (#685).
//
// Records. The host's tick packets carry every record it applied on the ticks this client has not acknowledged,
// and the early records it holds for later ticks. They are filed by tick in a ring of kRecordRing ticks after the
// confirmed tick. A tick is *complete* once a packet has covered it: its records are the host's word and final.
// The predicted world takes a complete tick's records whole, else the early records, and for the local actor its
// own input history where the host has no record of it yet.
//
// Time (#679, section 7): the present starts at the newest confirmed tick + the round trip + the input margin + a
// frame's wait when the first tick packet arrives. Then each advance steps it 0, 1 or 2 ticks, steered by
// the margin the host reports, so the client's inputs keep arriving input_margin_ticks early whatever the two
// clocks and the route do; it stops max_span_ticks past the confirmed tick (stalled) until the host is heard again.
// After a stall the engine catches up frames back to back (#870). Until the margin shows a start-over's lead, the
// present keeps that lead over the newest confirmed tick, with input_margin_ticks of slack, however fast the frames
// come; a margin more than kShedOverTicks over the aim is shed whole, the present holding while the host steps the
// excess. The starting lead takes no round trip longer than the span leaves room for (ENet's estimate reads a
// stall as a round trip for seconds after it), and an advance that steps none sends only to answer a tick packet.
//
// Corrections (#901, section 14): the rebuild compares every actor at the tick the last advance's prediction ended on
// (its present) with what that prediction held there. The difference, old minus new, is how far the view would jump;
// the game's views absorb it over a few ticks. Only two predictions of one tick are compared, so a fast dodge is never
// one; nothing new arrived, nothing differs. Presentation only: neither world reads it.
#pragma once

#include "net/protocol.h"
#include "net/raid_host.h"
#include "net/stats.h"
#include "net/team_ping.h"
#include "net/transport.h"

#include "combat/events.h"
#include "combat/mark_view.h"
#include "combat/replay.h"
#include "combat/world.h"

#include <array>
#include <map>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace net {

constexpr uint64_t kRecordRing = 128;       // ticks after the confirmed one whose records are filed
constexpr size_t kMaxSentRecords = 16;      // input records in one packet up (section 3)
constexpr uint64_t kCorrectionAdvances = 15; // at most one skipped or doubled tick this many advances (section 7)
constexpr uint64_t kFrameWaitTicks = 1;      // the starting lead's allowance for the frame an input waits to be sent
constexpr int32_t kShedOverTicks = 4;        // a margin more than this over input_margin_ticks is shed whole (#870)
constexpr combat::Real kCorrectionMinM = combat::Real(0.001);      // smaller moves are no correction (#901)
constexpr combat::Real kCorrectionMinRad = combat::Real(0.0017453); // and smaller turns: 0.1 degree

struct ClientConfig {
	RaidConfig raid;                 // poses/net.json's "raid": input_margin_ticks, resync_after_ticks
	uint32_t max_span_ticks = 0;     // poses/net.json's "client": the present stops this far past the confirmed tick
	uint32_t input_delay_ticks = 0;  // and section 5's lever: local inputs are stamped this many ticks after the present
	std::string desync_dir;          // where desync_<tick>.bin is written; empty: not written
};

// poses/net.json's "raid" and "client" (exactly max_span_ticks, 1 to 64, and input_delay_ticks, 0 to 16) into
// `out`, keeping its desync_dir. False, with `error`, for anything missing, extra or out of range.
bool parse_client_config(std::string_view json_text, ClientConfig &out, std::string &error);
bool load_client_config(const std::string &path, ClientConfig &out, std::string &error);

// One rendered tick's local input, raw: advance() quantises it.
struct LocalInput {
	combat::Real move_x = 0;
	combat::Real move_z = 0;
	combat::Real yaw = 0;
	combat::Real pitch = 0;
	combat::Real aim_yaw = 0; // #1067: when has_aim_yaw, the aim's yaw apart from yaw
	bool has_aim_yaw = false;
	uint32_t commands = 0; // a bit per combat::Command
	std::optional<combat::RaidAction> raid_action;
	OrderInput order{};
};

// What advance() hands on, once an advance: the events of the confirmed ticks it stepped (final, never re-emitted),
// the predicted world's events for every tick from the confirmed one + 1 to the present (re-emitted every advance
// until confirmed), both ticks, and the predicted world's state. The ledger (#680) turns them into what the game plays.
struct SinkFrame {
	std::span<const combat::Event> confirmed;
	std::span<const combat::Event> predicted;
	uint64_t confirmed_tick = 0;
	uint64_t present_tick = 0;
	const combat::State &state; // the predicted world after this advance
	// A snapshot replaced the confirmed world up to this tick since the last frame (0: none). Ticks at or before it
	// were never stepped, so an event predicted there can neither match nor be retracted (desync review H3).
	uint64_t skipped_through = 0;
};

class EventSink {
public:
	virtual ~EventSink() = default;
	virtual void deliver(const SinkFrame &frame) = 0;
};

// One actor's correction (#901): where the last prediction had it at its present tick, less where the rebuild has it
// on that tick, in metres; dyaw the same for its facing (radians, the view's yaw: 0 faces -Z), wrapped to +-pi.
struct Correction {
	int32_t actor = -1;
	combat::Real dx = 0;
	combat::Real dy = 0;
	combat::Real dz = 0;
	combat::Real dyaw = 0;
};

// A tick whose state hash disagreed with the host's.
struct Desync {
	uint64_t tick = 0;
	uint32_t ours = 0;
	uint32_t host = 0;
};

struct ClientCounters {
	uint64_t tick_packets = 0;
	uint64_t bad_packets = 0;    // undecodable, or unexpected on its channel
	uint64_t stale_records = 0;  // early records past the ring
	uint64_t hash_checks = 0;
	uint64_t mismatches = 0;     // one a desync: checks pause until the snapshot it asked for
	uint64_t last_match_tick = 0; // the newest confirmed tick whose hash matched the host's
	uint64_t resyncs = 0;        // snapshot requests sent
	uint64_t snapshots = 0;      // snapshots taken, the join's included
	uint64_t unsent_inputs = 0;  // input packets the codec or the transport refused
	uint64_t refused_actions = 0; // local raid actions the host would refuse, dropped before they were sent
	uint64_t predicted_steps = 0;
};

class ClientSession {
public:
	// `texts` are this client's own data, loaded in the canonical order for both worlds. `sink` outlives the session.
	ClientSession(Transport &transport, combat::PoseTexts texts, ClientConfig config, EventSink &sink);

	// Starts connecting; the join goes out when the connection is up. False when already joining or the transport
	// refuses. One join a session: after dropped() a new session joins again (#689).
	bool join(std::string_view host, uint16_t port, uint64_t ticket);
	// Tells the host the level is built, and the host's connection drops after kPeerTimeoutMs of silence from now on
	// (kLoadingTimeoutMs from the join's snapshot until then, #881, #890). It first reads the packets that came while
	// the level was built, under the loading timeout (#907). False before ready(), when sent already, after dropped(),
	// or when the transport refuses.
	bool loaded();
	// The player leaves on purpose (#1536): tells the host, which records its quit (it dies), then closes the
	// connection once that is delivered. The session is over: dropped() from now on. False before the raid's hello,
	// after dropped(), or when the transport refuses.
	bool quit();
	// Marks a map location for the squad (net/team_ping.h): the host relays it to the teammates. False before the
	// raid's hello, after dropped(), for a spot out of range, or when the transport refuses.
	bool send_team_ping(int32_t x_dm, int32_t z_dm);
	// The teammates' pings since the last call, oldest first (at most kMaxQueuedTeamPings are kept).
	std::vector<TeamPing> take_team_pings();
	// SPEC-0022 AC-12. Only the host supplies the viewer's signals. Neither simulation world consumes them.
	combat::MarkView mark_view() const;
	// Once a rendered tick: section 4's five steps. Before ready() it only reads packets; after dropped(), nothing.
	// Returns the ticks the present stepped: 0 (stalled, or shedding lead: `input`'s commands and raid action wait
	// for the next tick stamped), 1, or 2 (gaining it: the second tick takes `input` without them). The start, by the first tick packet or a snapshot at or
	// past the present, puts the present where section 7 says and counts as 1.
	int advance(const LocalInput &input);

	// Both worlds are built and hold the join's snapshot.
	bool ready() const { return ready_; }
	bool dropped() const { return dropped_; }
	const combat::World &world() const { return *predicted_; } // the predicted world
	const combat::World &confirmed_world() const { return *confirmed_; }
	int32_t local_actor() const { return hello_.actor; }
	const RaidHello &hello() const { return hello_; } // the raid's hello: the roster's players (#899)
	uint64_t present_tick() const { return present_; } // 0 until the first tick packet
	uint64_t confirmed_tick() const { return confirmed_->tick(); }
	// The present is max_span_ticks past the confirmed tick: it steps none until the host is heard.
	bool stalled() const { return stalled_; }
	bool is_dead_spectator() const;
	const NetStats &stats() const { return stats_; }
	const ClientCounters &counters() const { return counters_; }
	const std::vector<Desync> &desyncs() const { return desyncs_; }
	// One line a fact worth keeping: each desync with both hashes and where its state was written.
	const std::vector<std::string> &log() const { return log_; }
	// The last advance's corrections, by actor: the actors active in both predictions that moved more than
	// kCorrectionMinM or turned more than kCorrectionMinRad. Empty when nothing new arrived, before the first
	// prediction, and when the confirmed world passed the last present (a snapshot: the view snaps by its size).
	const std::vector<Correction> &corrections() const { return corrections_; }

private:
	struct TickSlot {
		uint64_t tick = 0;
		bool complete = false; // a tick packet covered it: world and inputs are what the host applied
		bool has_hash = false;
		bool view = false;     // a culled raid's: the view hash (net/view_hash.h), not the state hash
		uint32_t hash = 0;     // the host's, after stepping it
		std::vector<WorldRecord> world;
		std::vector<InputRecord> inputs;      // in applied order
		std::map<int32_t, InputRecord> early; // by actor, until complete
	};

	TickSlot &slot(uint64_t tick);              // the ring's slot for `tick`, emptied when it held another
	const TickSlot *find(uint64_t tick) const; // null when the ring holds nothing for `tick`
	void read_packets();
	void on_packet(const NetEvent &event);
	void on_joined(ByteReader &r);
	void on_snapshot(ByteReader &r);
	void file(const TickPacket &packet);
	void step_confirmed(std::vector<combat::Event> &final_events);
	void check_hash(const TickSlot &s);
	int steer();
	void stamp(const LocalInput &input, uint64_t tick, bool with_commands);
	void send_inputs();
	bool send(uint8_t channel, std::span<const uint8_t> bytes); // counted in the stats
	void roll_rates();
	uint64_t rtt_ticks() const;
	uint64_t clock_rtt_ticks() const; // rtt_ticks, at most what max_span_ticks leaves the lead room for (#870)
	void hold(uint64_t lead, uint64_t until); // the lead to keep until the margin shows it (#870)
	uint64_t tick_digest(uint64_t t, const TickSlot *s, const InputRecord *local) const;
	uint64_t tick_digest_for(uint64_t t) const;
	void step_predicted(std::vector<combat::Event> &predicted);
	void measure(const combat::State &rebuilt); // corrections_ from drawn_ and the rebuild at drawn_tick_
	void keep_drawn(const combat::State &present); // drawn_ from the prediction just built
	void request_snapshot();
	bool send_id(MessageId id);

	Transport &transport_;
	combat::PoseTexts texts_;
	ClientConfig config_;
	EventSink &sink_;
	PeerId host_ = kNoPeer;
	uint64_t ticket_ = 0;
	bool joined_ = false; // the raid's hello arrived and both worlds are loaded
	bool ready_ = false;  // and the join's snapshot is in them
	bool loaded_sent_ = false;
	bool dropped_ = false;
	RaidHello hello_;
	std::unique_ptr<combat::World> confirmed_;
	std::unique_ptr<combat::World> predicted_;
	std::array<TickSlot, kRecordRing> ring_;
	std::map<uint64_t, InputRecord> history_; // the local actor's records the host has not confirmed, by tick
	uint64_t newest_confirmed_ = 0;           // the newest confirmed_through of any tick packet
	uint64_t snapshot_skipped_through_ = 0;   // a mid-raid snapshot replaced the confirmed world to here (H3)
	uint64_t present_ = 0;
	uint64_t advances_ = 0;
	uint64_t last_tick_packet_ = 0;  // the advance the newest tick packet arrived in
	uint64_t answered_packets_ = 0;  // counters_.tick_packets at the last inputs sent
	int64_t sent_us_ = 0;            // the clock at the last inputs sent
	uint64_t asked_ = 0;             // the advance the last snapshot request went out in; 0: none
	uint32_t carried_commands_ = 0;  // a skipped or stalled frame's commands, for the next tick stamped
	OrderInput carried_order_{};
	std::optional<combat::RaidAction> carried_action_;
	uint64_t next_correction_ = 0;   // the first advance a skip or a double may happen in
	// #870, in the host's ticks (newest_confirmed_), which an engine catching up frames does not hurry:
	uint64_t shed_until_ = 0;  // a far margin's shed: the present holds until the newest confirmed tick is here
	uint64_t next_shed_ = 0;   // the first a far margin may be shed again: the margin shows the last shed
	uint64_t quiet_until_ = 0; // until here the margin reads the lead before a start-over or shed: no correction,
	uint64_t lead_cap_ = 0;    // and the present at most this far past the newest confirmed tick
	int32_t margin_ = 0;             // the newest tick packet's
	bool stalled_ = false;
	const SteadyClock *steady_ = nullptr; // the transport's clock when it is one: the re-simulation is timed
	struct Rates {
		int64_t second = 0;
		uint64_t bytes_in = 0, bytes_out = 0, packets_in = 0, packets_out = 0;
	} rates_;
	NetStats stats_;
	struct Resync {
		uint64_t advance = 0;   // when it was asked
		uint64_t confirmed = 0; // the confirmed tick then: an older snapshot is no answer
	};
	std::optional<Resync> resync_; // a snapshot asked for and not arrived; asked again after resync_after_ticks
	struct DrawnActor {
		int32_t active = 0;
		combat::Vec3 pos;
		combat::Real face_x = 0;
		combat::Real face_z = 0;
	};
	std::vector<DrawnActor> drawn_; // the last prediction's actors at its present, drawn_tick_ (#901)
	uint64_t drawn_tick_ = 0;       // 0: none yet
	std::vector<Correction> corrections_;
	ClientCounters counters_;
	std::vector<Desync> desyncs_;
	std::vector<std::string> log_;
	std::vector<TeamPing> team_pings_;
	combat::MarkView mark_view_;
	uint64_t mark_view_tick_ = 0;
	bool predicted_dirty_ = true;
	std::array<uint64_t, kRecordRing> pred_tick_num_{};
	std::array<uint64_t, kRecordRing> pred_tick_hash_{};
};

} // namespace net
