// The raid host (#677, docs/architecture-online.md sections 3, 6 and 7): one raid's server half over any Transport
// and its Clock. It starts the world from a roster, answers joins with the raid's hello and a snapshot, takes each
// client's input records, steps 60 times a second, logs what it applied, and sends every joined client a tick
// packet. No main and no socket of its own: the raid process (#681) and the tests own the transport and call
// tick().
//
// Inputs. The first record received for a tick wins (a copy of it is a duplicate). A record for a tick already
// stepped lands on the next tick the server steps; it keeps its commands and raid action when it is at most
// late_max_ticks late, else they are dropped and counted. A late record whose tick already holds the actor's own
// record adds its commands (and its raid action, when that record has none) to it. A record for another actor
// than the peer's own is dropped. The applied records are final: the recording replays the raid.
//
// The raid process (#681, sections 6 and 8). When the sim gives a player an outcome (extracted, died, timed out) the
// host sends that peer its result on channel 0, emits a Result fact and stops taking its records; the raid steps on.
// A peer that extracted or timed out is disconnected kResultLingerUs later. A dead one stays as a watcher (#927, #875)
// while its player spectates: its records are ignored, its acks still read, so its tick packets stay as small as a
// standing player's, until it leaves (its client's disconnect: NetClient.leave_raid) or the raid ends; a watcher
// that drops or goes silent is let go at once, with no grace (it has no actor left to stand). A peer's transport timeout is kPatientTimeoutMs until its join is taken,
// kLoadingTimeoutMs from then until its loaded (#890), then kPeerTimeoutMs (#881). A dropped player (the transport's
// disconnect, or kDropAfterUs without a packet) gets one record that zeroes its move and releases its held buttons (kReleaseCommands), then stands: anyone
// can hit, kill and loot it, an ordinary death. It stands until it rejoins or the raid ends, with no time limit
// (#1536, Pablo 2026-11-17); a player who has not joined when the raid starts stepping stands the same way, and may
// still join. So a raid whose live players are all out but holds a dropped player's actor runs on to its timer,
// which KOs whoever is inside. A player who leaves on purpose sends kQuit first: the host records a despawn world
// command on the next tick it steps, and the player dies and leaves a body (quitting counts as dying); a quit is
// never undone by a rejoin. On the sim's raid end, or once every player has a result, the host sends the last
// results, writes the recording (recording_script) and emits an End fact; then it only lets the peers go.
//
// Rejoining (#689, section 6's Disconnect). A player who logs in to the lobby again gets a fresh ticket, which the
// lobby hands the raid (reissue). A join with it, while the player still lives, replaces that player's peer (the old
// one is let go) and gets the raid's hello and the snapshot of the current tick: the actor never left the world. For
// a player whose result is out (killed while it stood, it quit, or the raid's timer ended it) the join gets that
// result instead and is let go kResultLingerUs later.
#pragma once

#include "net/los_culling.h"
#include "net/protocol.h"
#include "net/raid_counts.h"
#include "net/transport.h"

#include "combat/replay.h"
#include "combat/mark_view.h"
#include "combat/world.h"

#include <array>
#include <deque>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace net {

// poses/net.json's "raid" object: every key required, nothing else allowed.
struct RaidConfig {
	uint32_t input_margin_ticks = 0; // the client's aim (#679)
	uint32_t late_max_ticks = 0;     // a later record loses its commands
	uint32_t load_timeout_s = 0;     // wait for absent players; admitted floor loaders get the bounded transport window
	uint32_t resync_after_ticks = 0; // a client this many ticks behind gets a snapshot; at most kInputRing
	bool los_culling = false;        // server-side LOS/hearing/flare/loot culling (#24, GDD §8.3)
};
bool parse_raid_config(std::string_view json_text, RaidConfig &out, std::string &error);
bool load_raid_config(const std::string &path, RaidConfig &out, std::string &error);

// The raid's players and world, as the lobby writes them (#684). A player's actor is its index in `players`.
struct RosterPlayer {
	std::string name;
	int32_t team = 1; // 1 to kMaxSquad
	uint64_t ticket = 0;
	combat::Loadout loadout;
	std::optional<combat::SpawnSpot> spot; // none: the level's player start
	std::string kind = "player";           // the actor kind it spawns as: its class's (#1003)
	int32_t bot = -1; // a BotLevel (#1019): an in-sim bot with no connection (World::set_bot), counted as loaded and
					  // never quit for missing; -1: a person
	bool kit = false; // with bot: raid.json's bot kit for its kind in place of its loadout's items (World::give_bot_kit)
};

struct Roster {
	uint32_t raid_id = 0;
	uint32_t seed = 0;
	std::string level;      // the level's JSON text
	std::string level_file; // its path from the repo root, as the recording names it (a replay script's "level")
	std::string floor;      // the preset the level is (#1479): the hello names it; "" none
	combat::PoseTexts texts;
	std::vector<RosterPlayer> players;
	std::vector<combat::ScriptWorldEntry> director; // the director's world commands (#690), ticks from 1
};

// The one load of a networked world, server and client alike: the texts in the canonical order, the level, the
// seed. Nothing spawned.
bool load_raid_world(combat::World &world, const combat::PoseTexts &texts, std::string_view level, uint32_t seed,
		std::string &err);
// load_raid_world, XP counted on the roster's floor (raid_xp_floor; #1864), then every player at its spot on its team
// with its loadout in roster order (a bot made one as it spawns, as a replay script's spawn entry does), then the
// level's monsters: the world at tick 0. A bot with no spot
// (#1019, the lobby's fill) stands with its team in a room far from the player start: its squad's rank among the bot
// teams picks the room (rooms by distance, tunnels apart; round again past the last), the first point clear of rock
// from the room's centre out; no rooms: the level's player start. RaidHost::start keeps the spot for the recording.
bool start_raid_world(combat::World &world, const Roster &roster, std::string &err);
// The floor a raid counts XP on (#1864, World::set_xp_floor): the roster's preset, else "raid" (an id
// progression.json's floor_xp_permille does not name counts at the default). Without poses/progression.json the
// world counts nothing.
std::string raid_xp_floor(const Roster &roster);

// One stepped tick: the records applied, in the order applied, and the state hash after it.
struct TickLog {
	std::vector<WorldRecord> world;
	std::vector<InputRecord> inputs;
	uint64_t hash = 0;
};

struct RaidCounters {
	uint64_t late_kept = 0;       // records that landed late with their commands
	uint64_t late_dropped = 0;    // records that landed late without them, or were too old to land
	uint64_t duplicates = 0;      // a record for a tick this peer had already sent
	uint64_t foreign = 0;         // a record for an actor not the peer's own
	uint64_t too_early = 0;       // a record more than kInputRing ticks ahead
	uint64_t bad_packets = 0;     // undecodable, on the wrong channel, before a join, or after the peer was let go
	uint64_t refused_tickets = 0; // a join with an unknown or used ticket
	uint64_t rejoins = 0;         // a join that took a player back into the raid (#689)
	uint64_t late_results = 0;    // a join answered with the player's result (#689)
	uint64_t team_pings = 0;      // team pings relayed (each counted once, however many teammates)
	uint64_t quits = 0;           // a kQuit taken: a player left on purpose (#1536)
	uint64_t queue_full = 0;      // the oldest of kMaxQueuedInputs waiting input packets, dropped for a new one
	uint64_t not_applied = 0;     // records the world refused (the same refusal on every client)
	uint64_t unsent_ticks = 0;    // tick packets the codec or the transport refused
	uint64_t tick_packets = 0;
	uint64_t tick_bytes = 0;
	uint64_t snapshots = 0;
	uint64_t snapshot_bytes = 0;
	uint64_t culled_records = 0;   // input records withheld from peers outside LOS/hearing/flare
	uint64_t bot_records = 0;      // culled raid: bot inputs the host's brains chose, streamed as input records
	uint64_t view_hashes = 0;      // culled raid: tick packets that carried a view hash (net/view_hash.h)
	uint64_t reveal_snapshots = 0; // culled snapshots sent immediately on visibility reveal
};

constexpr int kMaxStepsPerCall = 4;       // tick() steps at most this many due ticks
constexpr size_t kPacketsPerTick = 4;     // input packets taken from a peer each tick
constexpr size_t kMaxQueuedInputs = 64;   // a peer's input packets waiting; a new one drops the oldest
constexpr uint64_t kMarginWindowTicks = 30; // the margin is the minimum over this many ticks
constexpr int64_t kDropAfterUs = int64_t{kPeerTimeoutMs} * 1000; // a stepping peer silent this long is dropped
constexpr int64_t kResultLingerUs = 2000000;  // a peer is disconnected this long after its result, but a dead one
// The buttons a dropped player lets go of.
constexpr uint32_t kReleaseCommands = (1u << combat::CMD_GUARD_RELEASE) | (1u << combat::CMD_LIGHT_RELEASE) |
		(1u << combat::CMD_SPRINT_RELEASE) | (1u << combat::CMD_SKILL_RELEASE);

// What one step cost on the machine's steady clock, when timing is on (the soak, #682). Nothing the world or a packet
// holds ever reads it.
struct StepCost {
	int64_t step_ns = 0;    // the inputs taken, the records applied, the world stepped and its events drained
	int64_t hash_ns = 0;    // state_hash
	int64_t packets_ns = 0; // the results and every peer's tick packet, built and sent
};

// What the raid tells its owner (the raid process prints each as a line for the lobby).
struct RaidFact {
	enum class Kind : uint8_t { kResult,
		kEnd };
	Kind kind = Kind::kResult;
	// kResult: whose (an index into the roster's players, and its name) and the body its peer was sent; and what it
	// did (#1902: the missions' counts, never sent to the peer) and its XP (World::xp_result; #1864: the lobby's settle
	// adds xp.kept to the save).
	int player = -1;
	std::string name;
	RaidResultBody result;
	RaidCounts counts;
	combat::XpResult xp;
	std::optional<int32_t> scrap_gold = std::nullopt; // Death payout for settlement, including zero.
	int32_t run_through = 0; // #1796: World::run_through (combat::RunThrough); its home already came unmarked
	// kEnd: the ticks stepped, and the recording's path ("" when none was written: no directory set, or err).
	uint64_t ticks = 0;
	std::string recording;
	std::string error;
};

// A fact that only the raid log keeps (pilot logging, docs/playtests/squad-return-pilot): never printed for the
// lobby, never in a world, a hash or a recording. kPing: a team ping the host relayed (x_dm, z_dm as sent). kWatchStart
// and kWatchEnd: a dead player's peer stays to watch (#927) after its result, and that peer is let go or drops.
// kDrop: a running player's connection is lost (RaidHost::drop). kRejoin: a player joins again with a reissued ticket.
struct RaidNote {
	enum class Kind : uint8_t { kPing,
		kWatchStart,
		kWatchEnd,
		kDrop,
		kRejoin };
	Kind kind = Kind::kPing;
	uint64_t tick = 0; // the world's tick when it happened
	int player = -1;   // an index into the roster's players
	std::string name;
	int32_t team = 0;
	int32_t x_dm = 0; // kPing only
	int32_t z_dm = 0;
};

class RaidHost {
public:
	// `config` as parse_raid_config leaves it.
	RaidHost(Transport &transport, RaidConfig config);
	~RaidHost();

	void set_los_culling(bool enabled) { config_.los_culling = enabled; }
	bool los_culling() const { return config_.los_culling; }
	void set_los_culling_config(const LosCullingConfig &cfg) { los_config_ = cfg; }
	const LosCullingConfig &los_culling_config() const { return los_config_; }
	void set_vision_zones(std::vector<FlareRevealZone> flares, std::vector<SmokeCloudZone> smokes) {
		los_config_.flares = std::move(flares);
		los_config_.smokes = std::move(smokes);
	}

	// Builds the world at tick 0 from `roster` (start_raid_world) and turns its director's commands into world
	// records. False, with err, on a second start, a world that refuses it, a ticket of 0 or one two players share,
	// a director tick of 0 or a command it cannot record. A join before the start is disconnected.
	bool start(const Roster &roster, std::string &err);
	// The lobby's fresh ticket for `name`, who logged in again (#689): the player's old ticket stops working and the
	// next join with this one takes the player back (or gets its result). False, with err, before start(), for a name
	// the roster does not hold, a ticket of 0, or one another player holds.
	bool reissue(std::string_view name, uint64_t ticket, std::string &err);
	// Takes what arrived, then steps every tick that is due on the transport's clock, at most kMaxStepsPerCall, once
	// every player has loaded or its bounded wait expires (see RaidConfig and kLoadingTimeoutMs). A
	// snapshot request is answered at most once every resync_after_ticks ticks. Then the process (#681): drops,
	// quits, results, the end; after the end it only lets the peers go.
	void tick();

	bool stepping() const { return start_us_ >= 0; }
	// The raid has ended: no more steps, results or inputs.
	bool ended() const { return ended_; }
	// Ended, and every peer let go: the process may exit.
	bool finished() const { return ended_ && peers_.empty(); }
	// Where the end writes recordings/<raid_id>.json's file; "" (the default) writes none.
	void set_recording_dir(std::string dir) { recording_dir_ = std::move(dir); }
	// The facts since the last call, oldest first.
	std::vector<RaidFact> take_facts();
	// The notes since the last call, oldest first: for the raid log only.
	std::vector<RaidNote> take_notes();
	// The raid so far as a replay script (poses/README.md): seed, level, the players' spawn entries (team, loadout,
	// at), every applied record as an input, world or raid entry, the tick count and both checksums. combat_replay
	// runs it to the host's checksum. False, with err, for a roster the script format cannot hold: no level_file, a
	// bag with a gap, a lock on a move id the data does not name.
	bool recording_script(std::string &out, std::string &err) const;
	const combat::World &world() const { return *world_; }
	// Index t: tick t's log; index 0 is tick 0, empty.
	const std::vector<TickLog> &recording() const { return recording_; }
	const RaidCounters &counters() const { return counters_; }
	// Times every step from now on (StepCost); take_step_costs() hands them over, oldest first.
	void set_timing(bool on) { timing_ = on; }
	std::vector<StepCost> take_step_costs();

private:
	struct Slot {
		InputRecord record;
		bool own = false; // the record was stamped for this tick, not moved here late
	};
	struct Peer {
		int player = -1; // -1: not joined
		bool loaded = false;
		uint64_t base = 0;                                 // its ack, or the last snapshot's tick: the higher
		std::deque<std::vector<uint8_t>> inputs;           // kInputs packets not taken yet
		std::set<uint64_t> received;                       // ticks it sent a record for, recent ones
		std::deque<std::pair<uint64_t, int32_t>> margins;  // (server tick, margin) of each packet with records
		uint64_t late = 0;                                 // its records that landed late, and of those
		uint64_t dropped = 0;                              // the ones without their commands or too old to land
		int64_t snapshot_tick = -1;                        // the tick of the last snapshot sent it; -1: none
		int64_t heard_us = 0;                              // its last packet, or its connection
		int64_t close_us = -1;                             // when it is let go; -1: not yet
		PeerVisibility last_visibility;                    // last LOS/hearing/flare/loot visibility sent (#24)
		bool has_visibility = false;
		uint64_t actor_vis_until[combat::kMaxActors] = {};
		uint64_t last_reveal_snap_tick = 0;
		bool view_change_pending = false; // a reveal or hide not yet carried by a snapshot (culled mode)
		std::array<uint8_t, combat::kSeams> last_seam_phase{};
		bool has_seam_phase = false;
		int64_t team_ping_us = -1; // its last team ping relayed
		combat::MarkView marks;
		bool watching = false;     // a dead player's peer that stays after its result (kWatchStart noted)
	};
	struct CulledSnapshotScratch;
	// A roster player's raid, beside its actor (the same index).
	struct Run {
		int32_t slot = -1;       // its player slot
		bool joined = false;     // a peer joined with its ticket
		bool done = false;       // its result is out
		uint64_t quit_tick = 0;  // it quit (#1536): the tick its despawn is recorded on unless it died first; 0: none
		InputRecord last;        // its last applied record: the release keeps its aim
		bool moved = false;      // it has one: a player that never sent a record has nothing to release
		RaidResultBody result;   // once done: what a later join is sent (#689)
	};

	void on_event(const NetEvent &event, int64_t now_us);
	void on_packet(PeerId id, Peer &peer, const NetEvent &event);
	void on_join(PeerId id, Peer &peer, ByteReader &r);
	void on_team_ping(Peer &peer, ByteReader &r, int64_t now_us);
	void send_late_result(PeerId id, Peer &peer, size_t player);
	void replace_peer(PeerId id, size_t player);
	void take_inputs(Peer &peer); // a watcher's acks only (#927)
	bool take_record(Peer &peer, InputRecord record); // true: taken (on time or late)
	void place(uint64_t tick, const InputRecord &record, bool own);
	bool start_due() const;
	void step_one();
	void send_ticks();
	void send_snapshot(PeerId id, Peer &peer, const PeerVisibility *precomputed_vis = nullptr);
	int32_t margin(const Peer &peer) const;
	// The process (#681).
	void drop(int player);
	void note(RaidNote::Kind kind, int player, int32_t x_dm = 0, int32_t z_dm = 0);
	void note_watch_end(const Peer &peer);
	void quit(int player);
	void forget_early(int player);
	void drop_silent(int64_t now_us);
	void let_go(int64_t now_us);
	// Each quit as a despawn record; `applied` gets the index in log.world of each one the world took.
	void push_quits(uint64_t tick, TickLog &log, std::vector<size_t> &applied);
	// Culled raid (culling hardening): the bots' brains run here, on the whole world, and their inputs go out as
	// records like a player's, so no client runs a brain on a world it only partly sees.
	void push_bot_inputs(TickLog &log);
	void send_results();
	void end();

	Transport &transport_;
	RaidConfig config_;
	Roster roster_;
	std::unique_ptr<combat::World> world_;
	std::vector<bool> ticket_used_; // by player
	std::vector<Run> runs_;         // by player
	std::map<uint64_t, std::vector<WorldRecord>> director_; // by tick
	std::map<PeerId, Peer> peers_;
	std::map<uint64_t, std::map<int32_t, Slot>> early_; // tick -> actor -> its record; ticks not stepped yet
	std::vector<combat::World::BotInput> bot_scratch_; // push_bot_inputs()'s, kept to reuse its storage
	std::vector<TickLog> recording_;
	RaidCounters counters_;
	int64_t first_join_us_ = -1;
	int64_t start_us_ = -1;    // when stepping started; -1 before
	uint64_t start_tick_ = 0;  // the tick it started from
	int64_t created_us_ = -1;  // start(): the load timeout runs from here while nobody has joined
	bool ended_ = false;
	std::string recording_dir_;
	std::vector<RaidFact> facts_;
	std::vector<RaidNote> notes_;
	RaidCounter counter_; // #1902: fed each step's events; reads the world, writes nothing
	combat::OpeningTracker openings_;
	bool timing_ = false;
	std::vector<StepCost> step_costs_;
	LosCullingConfig los_config_;
	std::unique_ptr<CulledSnapshotScratch> cull_scratch_;
};

} // namespace net
