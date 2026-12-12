// The protocol's codecs (#676, docs/architecture-online.md section 3): what the bytes of netcode/ mean. Pure
// functions over ByteWriter and ByteReader; no transport, no clock.
//
// - Message ids: one enum for the lobby's and the raid's messages; a packet starts with one (write_id, read_id).
// - InputRecord: one actor's quantised input for one tick. The client quantises before it feeds its own world, and
//   client and server both feed a world through apply(), so both push identical floats.
// - WorldRecord: a world command (a spawn, its kind an index into the linked kinds, or a despawn) at a tick.
// - The snapshot: State, RaidState, DownState (#860), DropsState (#951) and SearchState (#1011) as 4-byte words XORed
//   with default-constructed ones, zero runs as counts.
// - state_hash: 64 bits over State up to last_combat_tick, all of RaidState and DownState, DropsState once a drop
//   has landed and SearchState once a place has been opened.
// - Hello: the first message a client sends; check_hello names the first thing that differs.
// - The lobby's messages (#683, #839): LobbyMessage, encode_lobby, decode_lobby, canonical_name.
//
// Every decoder is the line a peer's packet crosses: it range-checks each field before it narrows it and returns
// false (the caller drops the packet) on the first one out of range, or when the reader fails. Each encoder
// refuses what its decoder would. The snapshot is the exception: see encode_snapshot.
#pragma once

#include "net/bytes.h"
#include "net/order_input.h"

#include "combat/archer.h"
#include "combat/bots.h"
#include "combat/command.h"
#include "combat/downed.h"
#include "combat/monster_drops.h"
#include "combat/raid.h"
#include "combat/replay.h"
#include "combat/search.h"
#include "combat/state.h"
#include "combat/world.h"

#include <cstdint>
#include <memory>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace net {

// Bumped on any change to a message's bytes; a hello with another version is refused.
// 2: the tick packet's late and dropped counts (#679). 3: the snapshot and the hash carry DownState (#860).
// 4: the raid's hello carries the roster (#899). 5: the lobby's profile message, and RaidState's player_body (#874).
// 6: the snapshot and the hash carry DropsState (#951). 7: the profile message names its field (#1003: body, class).
// 8: the snapshot and the hash carry SearchState (#1011), and the input record's raid action may be open or close.
// 9: the input record's aim yaw (#1067: its flag byte's top bit is a second flag byte, with the raid action's bit),
// and ActorState's in_aim_yaw in the snapshot and the hash. 10: StoreyActor's last stood spot (#1277, the safety net)
// in the snapshot and the hash. 11: the lobby's friends messages (#1269).
// 12 added stack counts to raid actions on dev; the playtest v12 added objectives to snapshots and hashes.
// 13 includes both changes. Reject either incompatible v12 peer before decoding its payload.
// 14: the lobby's ready carries Fill squad and its view the squad's (#1378). 15: the ready carries the map picked, a
// raid preset (#1468), and the snapshot BotsState (#1019, landed beside it unbumped). 16: the raid's quit message
// (#1536): a client that leaves on purpose says so before it closes. 17: the input record's raid action may be give_up
// (#1501). 18: the raid's hello names its floor (#1479: the preset a developer lobby started it on). 19: the lobby's
// skill messages (#1575): learn, skill_bar and skills.
// 20: the raid input record accepts a bag sort. Older hosts cannot apply it. 21: 24 player slots (M34, squads of
// four): the snapshot's and the hash's ActorState, DownState, SearchState and the raid's player arrays grow.
// 22 includes the wandering monsters' state in the snapshot and hash. 23: the lobby's save message (#1886).
// 24: the lobby's account message (#1889). 25: the market's query and view messages (#1799). 26: every item's
// instance id (#1994): ItemRef is 8 bytes, so the snapshot's RaidState and DropsState grow, and the result body
// carries each item's uid. 27: command bits 1 and 2 are GUARD and GUARD_RELEASE (skills_v2 step 2: were HEAVY_PRESS
// and HEAVY_RELEASE), the guard holds on HELD_GUARD, and the parry is gone. 28: the bar's commands are Q, E, R (slots
// 3-4 always empty), a bar actor's SKILL_SQ/SE/SR and SPELL_1-3 start nothing, command 21 is SKILL_RELEASE (was
// SKILL_Q_RELEASE: HELD_SKILL is also set by E or R when that slot's move holds a charge), and a raid spawns each
// player with its save's bar, empty slots too (P3a0; skills_v2 step 4). 29: the snapshot carries PassiveState (a
// presence word, then its words when an actor has spawned with a learned set) before the skill bar, and the hash folds
// it in once set; a raid spawns each player with its save's learned nodes (skills_v2 step 7). 31: Swordmaster statuses
// and Immovable. 32: the snapshot's and the hash's ActorState grows to 1208 bytes for the sprint lock (#2149) and the
// stagger limiter (#2147). 33: Epic 12 fixed MOBA kits, 32 players, 9 worn slots, 16-byte ItemRef (rarity/lives/perks/mythic), gadgets in RaidState.
// 34: the raid's team ping (net/team_ping.h), either way.
// 35: culling hardening: a spawn record names the server's slot and generation; a culled tick packet's hash is the
// view hash (net/view_hash.h), 0 while the view is changing; bots in a culled raid arrive as input records.
// 36: SPEC-0001 AC-7: DownPlayer::executing grows DownState to 1028 bytes, and the raid action op 15 is `execute`
// (an older host cannot apply it, as v17's give_up and v20's sort).
// 37: a belt-heal press while a drink runs is dropped at once (DROP_BUSY, SPEC-0017) instead of buffered, and a
// full-HP utility potion is refused with REFUSE_FULL_HEALTH: the same inputs give a different sim result.
// 38: input records include the target and cast point. Snapshots include buffered aim,
// basic attack timing, the next move, and projectile target generations.
// 39: SPEC-0034: per-place boss defeat and completion tick.
// 40: SPEC-0003: fixed stone channel durations in DownState, carried item check and consumption.
// 41: SPEC-0022 AC-12: reliable viewer-specific mark signals.
// 42: SPEC-0022 AC-11: append visible Swordmaster openings to each mark view.
constexpr uint32_t kProtocolVersion = 42;
static_assert(combat::kObjectivesStateSize == 616, "ObjectivesState changed: bump kProtocolVersion");
// The DownState layout version 3 carries: a change to it changes the snapshot's bytes and the hash, so it bumps
// kProtocolVersion and this together.
constexpr size_t kProtocolDownStateBytes = 1156; // 1028 through version 38
static_assert(sizeof(combat::DownState) == kProtocolDownStateBytes, "DownState changed: bump kProtocolVersion");
// The DropsState layout version 6 carries, likewise.
constexpr size_t kProtocolDropsStateBytes = 17416; // 9224 to version 32 (8-byte ItemRef)
static_assert(combat::kDropsStateSize == kProtocolDropsStateBytes, "DropsState changed: bump kProtocolVersion");
// The SearchState layout version 8 carries, likewise.
constexpr size_t kProtocolSearchStateBytes = 10760; // 8328 to version 32 (24 player slots)
static_assert(combat::kSearchStateSize == kProtocolSearchStateBytes, "SearchState changed: bump kProtocolVersion");
// The StoreyState layout version 10 carries, likewise.
constexpr size_t kProtocolStoreyStateBytes = 40 * combat::kMaxActors;
static_assert(sizeof(combat::StoreyState) == kProtocolStoreyStateBytes, "StoreyState changed: bump kProtocolVersion");
// The PassiveState layout version 29 carries (skills_v2 step 7), likewise.
constexpr size_t kProtocolPassiveStateBytes = 30728;
constexpr size_t kProtocolStatusStateBytes = 13320;
static_assert(combat::kStatusStateSize == kProtocolStatusStateBytes, "StatusState changed: bump kProtocolVersion");
static_assert(combat::kPassiveStateSize == kProtocolPassiveStateBytes, "PassiveState changed: bump kProtocolVersion");

enum class MessageId : uint8_t {
	// The lobby (#683, #839): the bodies are in the lobby section at the end of this file. kHello carries this
	// file's Hello on the lobby port and the raid's.
	kHello = 1,
	kInvite = 2,
	kAccept = 3,
	kDecline = 4,
	kLeave = 5,
	kReady = 6,
	kProfile = 7, // #874, #1003: the player's delver body or class, kept in their save
	// Friends (#1269): ask a name, answer a request, remove a friend (or take a request back).
	kFriendRequest = 8,
	kFriendAccept = 9,
	kFriendDecline = 10,
	kFriendRemove = 11,
	// The skill trees (#1575, net/skills.h): learn or unlearn a node of the save's class, set the skill bar.
	kSkill = 12,
	kSkillBar = 13,
	kAccount = 14, // #1889: an account request (AccountMessage, protocol_save.cpp)
	kMarketQuery = 15, // #1799: the market's view, asked for (MarketText, protocol_save.cpp)
	kWelcome = 16,
	kRefused = 17, // the refused message's id and the reason (the lobby's: name, code, version, data: <file>, ...)
	kInvited = 18,
	kLobby = 19,
	kRaidStart = 20,
	kRaidResult = 21,
	kFriends = 22, // #1269: the player's friends and requests, at login and on every change
	kSkills = 23,  // #1575: the save's class, skills, skill bar and points free, at login and on every change
	kSave = 24,    // #1886: the save after a change (SaveMessage, protocol_save.cpp)
	kMarket = 25,  // #1799: the market's view for this player (MarketText, protocol_save.cpp)
	// The raid (#677 onwards: the bodies of all but the snapshot's).
	kJoin = 40,            // client: its ticket
	kJoined = 41,          // server: seed, level text, actor and player slot, then a kSnapshot
	kLoaded = 42,          // client: the level is built
	kInputs = 43,          // client, unreliable: its ack and its input records
	kTick = 44,            // server, unreliable: confirmed_through, records, early records, hash, margin
	kSnapshotRequest = 45, // either side, after a hash mismatch or 64 unacknowledged ticks
	kSnapshot = 46,        // server: encode_snapshot's bytes
	kResult = 47,          // server: what came home
	kQuit = 48,            // client, empty: it leaves on purpose; the host records its quit (#1536)
	kTeamPing = 49,        // either way: a map location marked for the squad (net/team_ping.h)
	kMarkView = 50,        // server: replace visible marks, openings and anonymous target flag
};

void write_id(ByteWriter &w, MessageId id);
// False for a byte that names no message (the reader then holds nothing useful).
bool read_id(ByteReader &r, MessageId &out);

// ---------------------------------------------------------------------------
// Input records.

// The quantisation steps (section 3): move in 1/127, yaw in 2 pi / 65,536, pitch in kMaxPitch / 32,767.
constexpr int kMoveSteps = 127;
constexpr int kPitchSteps = 32767;
// The command bits a record may carry: one per combat::Command.
constexpr uint32_t kCommandMask = (combat::CMD_COUNT == 32) ? 0xFFFFFFFFu : ((1u << combat::CMD_COUNT) - 1u);

struct InputRecord {
	uint64_t tick = 0;
	int32_t actor = 0; // [0, kMaxActors)
	int8_t move_x = 0; // [-127, 127] steps of 1/127
	int8_t move_z = 0;
	uint16_t yaw = 0;   // steps of 2 pi / 65,536; read as signed, so it applies in [-pi, pi)
	int16_t pitch = 0;  // [-32767, 32767] steps of kMaxPitch / 32,767
	bool has_aim_yaw = false; // #1067: an aim yaw apart from the yaw, only when its steps differ from the yaw's
	uint16_t aim_yaw = 0;     // steps like yaw; 0 without one
	uint32_t commands = 0; // a bit per combat::Command
	bool has_raid_action = false;
	combat::RaidAction raid_action; // default-constructed when has_raid_action is false
	OrderInput order{};

	// Raw, untargeted attacks remain available to offline replay scripts only.
	// Keep prediction and the host's accepted input identical.
	void require_attack_order() {
		if (!order.enabled) {
			commands &= ~((1u << combat::CMD_LIGHT) | (1u << combat::CMD_LIGHT_HOLD) |
					(1u << combat::CMD_BACKSTEP_SLASH));
		}
	}
};

bool operator==(const InputRecord &a, const InputRecord &b);

// The values apply() pushes.
struct InputValues {
	combat::Real move_x = 0;
	combat::Real move_z = 0;
	combat::Real yaw = 0;
	combat::Real pitch = 0;
	combat::Real aim_yaw = 0; // #1067
	bool has_aim_yaw = false;
};

// Sets the record's move, yaw and pitch from raw input: move clamped to [-1, 1], yaw any angle, pitch clamped to
// +-kMaxPitch; the aim yaw (#1067) like the yaw, kept only when its steps differ from the yaw's.
// quantise(dequantise(r)) leaves r's fields as they were.
void quantise(InputRecord &r, combat::Real move_x, combat::Real move_z, combat::Real yaw, combat::Real pitch,
		combat::Real aim_yaw = 0, bool has_aim_yaw = false);
InputValues dequantise(const InputRecord &r);

// Pushes the record into the world at its tick: set_move_input with the dequantised values, optional
// set_order_input, push_command per set bit (lowest first), push_raid_action. False on any refusal.
bool apply(combat::World &world, const InputRecord &r);

// Records are written as deltas: one flag byte each, then only what changed since the previous record of the same
// actor (for its first record in the list: a default record at base_tick). Commands are written as a varint when
// any is set. base_tick is the packet's (the ack); the lists of one packet share it, and every record's tick lies in
// (base_tick, base_tick + kMaxRecordTicks]. The encoder writes nothing and returns false for a list the decoder
// would refuse: more than kMaxInputRecords, or a record out of range (actor, tick, a field quantise() never gives,
// a command past CMD_COUNT, a raid action field outside its enum or past 255).
constexpr size_t kMaxInputRecords = 2560; // 64 ticks of 32 players (kMaxPlayers), and the early records
constexpr uint64_t kMaxRecordTicks = 2 * combat::kInputRing; // the unacknowledged ticks and the early records
bool encode_inputs(std::span<const InputRecord> records, uint64_t base_tick, ByteWriter &w);
bool decode_inputs(ByteReader &r, uint64_t base_tick, std::vector<InputRecord> &out);

// ---------------------------------------------------------------------------
// World records.

struct WorldRecord {
	uint64_t tick = 0;
	int32_t type = combat::WCMD_SPAWN;
	int32_t kind = 0; // WCMD_SPAWN: an index into the linked kinds (GameData::kinds)
	combat::WorldSpawn spawn; // WCMD_SPAWN, with an empty kind: apply() names it
	int32_t actor = -1;       // WCMD_DESPAWN
};

bool operator==(const WorldRecord &a, const WorldRecord &b);

// A world command as a record; false for a type it does not know or a kind the world has not linked.
bool make_world_record(const combat::World &world, uint64_t tick, const combat::WorldCommand &cmd, WorldRecord &out);
// push_world_command with the kind named; false for a kind index out of range or a refused push.
bool apply(combat::World &world, const WorldRecord &r);

// Nothing written, false, for a list the decoder would refuse: more than kMaxWorldRecords, an unknown type, a kind
// index past 65,535, a number that is not finite, a despawned actor out of range.
constexpr size_t kMaxWorldRecords = 1024;
bool encode_world_records(std::span<const WorldRecord> records, ByteWriter &w);
bool decode_world_records(ByteReader &r, std::vector<WorldRecord> &out);

// ---------------------------------------------------------------------------
// The snapshot, the state hash.

// The five states whole, the presentation-only tail of State included: the world's, the raid's, downed and revive's
// (#860), the monster drops' (#951) and the searches' (#1011), so a client that joins or resyncs after a down, a looted
// monster body or a search holds it. The decoder writes only on success. It checks the bytes' framing, not the states' fields: a snapshot only ever
// comes from the server, whose state the client takes whole anyway. `bots` (#1019): BotsState's words, before the
// skill bar's, whenever the caller passes it (the host and the client always do), so a client that joins, rejoins
// or resyncs runs the same bot brains as the host; like storeys and objectives, both ends must agree on it. `archer`
// (#1019, the fill's archer bots; a person's archer alike): ArcherState's words after the bots', on the same terms, so
// an archer's camouflage and precision stacks survive a resync. WanderState follows for the monsters' route timers and points.
// `passives` (skills_v2 step 7): always a presence word just before the skill bar (encode_snapshot_tail), whatever the
// caller passes (the host passes none until a learned set has spawned), then PassiveState's words when it is set; a
// decoder given neither passives nor a skill bar stops before the word (a prefix, as without storeys or bots), and a
// snapshot without the words leaves the caller's PassiveState untouched.
void encode_snapshot(const combat::State &state, const combat::RaidState &raid, const combat::DownState &down,
		const combat::DropsState &drops, const combat::SearchState &search, ByteWriter &w,
		const combat::StoreyState *storeys = nullptr, const combat::ObjectivesState *objectives = nullptr,
		const combat::SkillBarState *skill_bar = nullptr, const combat::BotsState *bots = nullptr,
		const combat::ArcherState *archer = nullptr, const combat::WanderState *wander = nullptr,
		const combat::PassiveState *passives = nullptr, const combat::StatusState *statuses = nullptr);
bool decode_snapshot(ByteReader &r, combat::State &state, combat::RaidState &raid, combat::DownState &down,
		combat::DropsState &drops, combat::SearchState &search, combat::StoreyState *storeys = nullptr,
		combat::ObjectivesState *objectives = nullptr, combat::SkillBarState *skill_bar = nullptr,
		combat::BotsState *bots = nullptr, combat::ArcherState *archer = nullptr, combat::WanderState *wander = nullptr,
		combat::PassiveState *passives = nullptr, combat::StatusState *statuses = nullptr);

inline const combat::ObjectivesState *active_objectives(const combat::World &world) {
	return world.objectives_state().on ? &world.objectives_state() : nullptr;
}

inline const combat::SkillBarState *active_skill_bar(const combat::World &world) {
	return world.skill_bar_state().ever ? &world.skill_bar_state() : nullptr;
}

// skills_v2 step 7: the learned sets, once an actor has spawned with one.
inline const combat::PassiveState *active_passives(const combat::World &world) {
	return world.passives_state().ever ? &world.passives_state() : nullptr;
}

// A baked multi-storey raid also snapshots the last ground and downward speed for rejoin and prediction.
inline const combat::StatusState *active_statuses(const combat::World &world) {
	return world.status_state().ever ? &world.status_state() : nullptr;
}

inline const combat::StoreyState *active_storeys(const combat::World &world) {
	return world.traversal_data().storeys.count > 1 ? &world.storey_state() : nullptr;
}

// 64 bits, 8 bytes a step (xor, multiply, xor-shift: one changed word always changes it), over State up to
// last_combat_tick, all of RaidState and DownState, then hash_drops and hash_search. DownState is in it always, not only once a
// player has gone down as in World::raid_checksum(): the hash is the wire's, never a committed checksum, and a client
// whose world missed a down must disagree from that tick on. The tick packet carries its low 32 bits. `bots` is
// folded in (hash_bots) once a bot has been set, as World::raid_checksum() does; `archer` always (#1019).
// `wander` joins the hash once a monster has wandered. `passives` (skills_v2 step 7) joins it, before the skill bar,
// once an actor has spawned with a learned set (hash_snapshot_tail), so a raid without one hashes as before version 29.
uint64_t state_hash(const combat::State &state, const combat::RaidState &raid, const combat::DownState &down,
		const combat::DropsState &drops, const combat::SearchState &search,
		const combat::StoreyState *storeys = nullptr, const combat::ObjectivesState *objectives = nullptr,
		const combat::SkillBarState *skill_bar = nullptr, const combat::BotsState *bots = nullptr,
		const combat::ArcherState *archer = nullptr, const combat::WanderState *wander = nullptr,
		const combat::PassiveState *passives = nullptr, const combat::StatusState *statuses = nullptr);
// The same over a world's states (World::state(), raid_state(), down_state(), drops_state(), search_state(),
// active_storeys(world) on a multi-storey level, bots_state(), archer_state() and active_passives(world)).
uint64_t state_hash(const combat::World &world);

// DropsState's part of the snapshot and the hash (#951, protocol_drops.cpp): its words as the other states', and
// hash_drops folds it into h only once a drop has landed (DropsState::ever), as World::raid_checksum() does, so the
// hash of a raid before its first monster drop, and its per-tick cost, stay as they were. decode_drops writes only on
// success.
void encode_drops(const combat::DropsState &drops, ByteWriter &w);
bool decode_drops(ByteReader &r, combat::DropsState &drops);
uint64_t hash_drops(uint64_t h, const combat::DropsState &drops);
// SearchState's part (#1011, protocol_drops.cpp), likewise: hash_search folds it in only once a player has opened a
// place (SearchState::ever), as World::raid_checksum() does. Each player's scan is in it: every client steps every
// player's search, so a client that missed another's open must disagree too; the game shows only its own.
void encode_search(const combat::SearchState &search, ByteWriter &w);
bool decode_search(ByteReader &r, combat::SearchState &search);
uint64_t hash_search(uint64_t h, const combat::SearchState &search);
// BotsState's part (#1019, protocol_drops.cpp), likewise: hash_bots folds it in only once a bot has been set
// (BotsState::ever). Every client steps every bot's brain, so a client that missed a bot's draw must disagree.
void encode_bots(const combat::BotsState &bots, ByteWriter &w);
bool decode_bots(ByteReader &r, combat::BotsState &bots);
uint64_t hash_bots(uint64_t h, const combat::BotsState &bots);
// The tail starts with a bit mask of the passive and status blocks. The skill bar follows the present blocks.
// Statuses require passives, which are their only source. A decoder with no tail destinations reads the prefix.
// Hash the states in wire order, skipping absent blocks.
void encode_snapshot_tail(const combat::PassiveState *passives, const combat::SkillBarState *skill_bar, ByteWriter &w, const combat::StatusState *statuses);
bool decode_snapshot_tail(ByteReader &r, combat::PassiveState *passives, combat::SkillBarState *skill_bar, combat::StatusState *statuses);
uint64_t hash_snapshot_tail(uint64_t h, const combat::PassiveState *passives, const combat::SkillBarState *skill_bar, const combat::StatusState *statuses);

// ---------------------------------------------------------------------------
// Hello.

// What decode_hello reads at most; the lobby checks a name's and a code's rules (#683).
constexpr size_t kMaxHelloWordBytes = 64; // the core version, the name, the join code
constexpr size_t kMaxHelloFiles = 512;
constexpr size_t kMaxHelloFileBytes = 128; // a content file's name

struct Hello {
	uint32_t protocol = kProtocolVersion;
	std::string core_version;
	uint32_t state_bytes = 0;
	uint32_t raid_state_bytes = 0;
	std::string name;
	std::string join_code;
	std::vector<combat::ContentHash> content; // combat::content_hashes' order
};

bool operator==(const Hello &a, const Hello &b);

// This build's hello: kProtocolVersion, World::version(), the two sizes and the texts' content hashes.
Hello make_hello(const std::string &name, const std::string &join_code, const combat::PoseTexts &texts);

void encode_hello(const Hello &h, ByteWriter &w);
bool decode_hello(ByteReader &r, Hello &out);

// Empty when the two builds match; else the first item that differs: "protocol", "core version",
// "sizeof(State)", "sizeof(RaidState)", or a content file's name ("moves/light_1.json"). Name and join code are
// the client's, never compared.
std::string check_hello(const Hello &mine, const Hello &theirs);

// ---------------------------------------------------------------------------
// The raid's bodies (#677). Each encoder writes the message id, then the body; each decoder reads the body after
// read_id has taken the id, and refuses a body with bytes left over. kLoaded and kSnapshotRequest have no body;
// kSnapshot's is encode_snapshot's.

constexpr size_t kRawLevelLimit = 512 * 1024; // existing uncompressed kJoined encoding
constexpr size_t kMaxLevelBytes = 8 * 1024 * 1024; // uncompressed size bound for a baked raid

void encode_join(uint64_t ticket, ByteWriter &w);
bool decode_join(ByteReader &r, uint64_t &ticket);

// A login name's length (#683): canonical_name's rule, and the longest name a raid's hello carries.
constexpr size_t kMinNameBytes = 3;
constexpr size_t kMaxNameBytes = 16;

// One player of the raid's roster (#899, docs/architecture-online.md section 14): which actor is whom, for the
// names a client shows. Names never enter the sim.
struct RaidPlayer {
	int32_t actor = 0; // [0, kMaxActors)
	int32_t slot = 0;  // [0, kMaxPlayers)
	int32_t team = 1;  // [1, kMaxSquad]
	std::string name;  // as the lobby canonicalised it, at most kMaxNameBytes
};

bool operator==(const RaidPlayer &a, const RaidPlayer &b);

// kJoined: who the joining client plays, how to build the world the snapshot that follows lands in, the roster's
// players in roster order, and the floor (#1479): the raid preset whose level it is (poses/net.json's levels), so the
// client draws that floor; "" for a level no preset names (a test's).
struct RaidHello {
	int32_t actor = 0;       // [0, kMaxActors)
	int32_t player_slot = 0; // [0, kMaxPlayers)
	uint32_t seed = 0;
	uint32_t tick_rate = combat::kTickRate;
	std::string level; // the level's JSON text, at most kMaxLevelBytes
	std::vector<RaidPlayer> players; // at most kMaxPlayers
	std::string floor; // a preset id (valid_preset_id), at most kMaxPresetBytes; "" none (#1479)
};

// A preset's id (#1468, #1479): a-z, 0-9 and _ only, as raid.gd FLOORS' ids; "" too.
bool valid_preset_id(std::string_view id);

bool operator==(const RaidHello &a, const RaidHello &b);
// Nothing written, false, for a field the decoder would refuse: an actor, slot or team out of range, more than
// kMaxPlayers players, a name past kMaxNameBytes, a floor that is no preset id.
bool encode_raid_hello(const RaidHello &h, ByteWriter &w);
bool decode_raid_hello(ByteReader &r, RaidHello &out);

// kInputs, client to server: its ack (the newest tick its confirmed world has stepped) and its records, every one
// for a tick after the ack.
struct InputsPacket {
	uint64_t ack = 0;
	std::vector<InputRecord> records;
};

bool encode_inputs_packet(const InputsPacket &p, ByteWriter &w);
bool decode_inputs_packet(ByteReader &r, InputsPacket &out);

// kTick, server to client (section 3): every record the server applied on the ticks (base, confirmed_through], the
// early records (received for ticks after confirmed_through, not applied yet), the low 32 bits of state_hash after
// confirmed_through, and the client's margin and late and dropped records (section 7). base is the client's ack, or the tick of the last
// snapshot the server sent it; confirmed_through - base is at most kInputRing.
constexpr uint8_t kTickFlagCulledView = 1u << 0;

struct TickPacket {
	uint64_t confirmed_through = 0;
	uint64_t base = 0;
	uint32_t hash = 0;
	int32_t margin = 0; // ticks; negative when the client's newest record arrived late
	uint64_t late_inputs = 0;    // the client's records applied after their tick, so far (#679)
	uint64_t dropped_inputs = 0; // of those, the ones that lost their commands or were too old to land
	std::vector<WorldRecord> world;   // ticks in (base, confirmed_through]
	std::vector<InputRecord> records; // ticks in (base, confirmed_through], in applied order
	std::vector<InputRecord> early;   // ticks after confirmed_through, at most base + kMaxRecordTicks
	bool culled_view = false;         // server LOS culling active: peer view omits occluded actors/chests
};

bool operator==(const TickPacket &a, const TickPacket &b);
// Nothing written, false, for a packet the decoder would refuse.
bool encode_tick(const TickPacket &p, ByteWriter &w);
bool decode_tick(ByteReader &r, TickPacket &out);

// kResult, server to client on channel 0 (#681): the player's outcome (a combat::RaidOutcome, never running), the
// tick the sim set it on, and what came home (World::raid_result: worn then bag; every def -1 unless extracted).
struct RaidResultBody {
	int32_t outcome = combat::RAID_DIED;
	uint64_t tick = 0;
	combat::ItemRef home[combat::kHeldSlots];
};

bool operator==(const RaidResultBody &a, const RaidResultBody &b);
// Nothing written, false, for a body the decoder would refuse: an outcome of running or past timed out, an item def
// outside [-1, kMaxItemDefs), an owner outside [-1, kMaxPlayers).
bool encode_raid_result(const RaidResultBody &body, ByteWriter &w);
bool decode_raid_result(ByteReader &r, RaidResultBody &out);

// ---------------------------------------------------------------------------
// The lobby's messages (#683, #839).

constexpr size_t kMaxTextBytes = 1 << 16; // a save summary, a refusal, a raid result
constexpr size_t kMaxListed = 4096;       // names in one list
constexpr size_t kMaxFriends = 200;       // #1269: friends a player has, and requests waiting each way
constexpr size_t kMaxPresetBytes = 64;    // #1468: a ready's map, a raid preset's id

struct SquadMember {
	std::string name;
	bool ready = false;
	bool leader = false;
	std::string class_id;
};

// What one player sees: their squad (oldest first, the leader first of all), the invites they hold, the queue.
struct LobbyView {
	std::string you;
	std::vector<SquadMember> squad;
	bool fill = false; // the squad's Fill squad (#1378): its leader's, from their last ready
	std::vector<std::string> invites;
	uint32_t queue_squads = 0; // raid teams queued: fill-on squads merged as the start would (#1378)
	uint32_t queue_seconds_left = 0; // 0 when nothing is queued
	std::vector<std::string> online; // by name, the first kMaxListed
	std::string preset; // leader's currently selected map/queue preset
};

// A player's friends (#1269): each with whether they are logged in now and, when they are, in a raid; the requests
// waiting for this player's answer and the ones they sent. Names sorted.
struct FriendEntry {
	std::string name;
	bool online = false;
	bool in_raid = false; // only with online
};

struct FriendsView {
	std::vector<FriendEntry> list;
	std::vector<std::string> requests_in;
	std::vector<std::string> requests_out;
};

// One message; `id` says which fields travel:
//   kHello: hello (name and join code in it)       kInvite, kAccept, kDecline, kInvited: name (whom, whose, from whom)
//   kLeave: nothing
//   kReady: on, fill (#1378: Fill squad), preset (#1468: the map picked, "" the server's level); the lobby reads the
//   leader's, and a preset only on a lobby started --mode developer
//   kProfile: name (the save's choice field: "body", #874, or "class", #1003), text (its value: "female", "wizard")
//   kWelcome: name (as the lobby knows it), text (the save's summary)
//   kRefused: about (the refused message), text (the reason: name, code, version, data: <file>, full, ...)
//   kLobby: view                                   kRaidStart: port, ticket          kRaidResult: text
//   kFriendRequest, kFriendAccept, kFriendDecline, kFriendRemove: name (whom)        kFriends: friends
//   kSkill: name (a node id; "" with unlearn: the whole path), text ("learn" or "unlearn")
//   kSkillBar: text (the bar's 5 node ids joined by ",", "" an empty slot; only Q, E, R, the first 3, may hold one)
//   kSkills: text (JSON: {class, skills, skill_bar, skill_points}, FileSaveStore::skills)
struct LobbyMessage {
	MessageId id = MessageId::kLeave;
	Hello hello;
	std::string name;
	std::string text;
	MessageId about = MessageId::kHello;
	bool on = false;
	bool fill = false;
	std::string preset;
	uint16_t port = 0;
	uint64_t ticket = 0;
	LobbyView view;
	FriendsView friends;
};

// False for an id that is not a lobby message (a raid's too), a string or list past its limit, a short packet or
// bytes left over. A hello's content is read as decode_hello does.
std::vector<uint8_t> encode_lobby(const LobbyMessage &message);
bool decode_lobby(std::span<const uint8_t> bytes, LobbyMessage &out);

// Files the hello pins beside the sim's (#1891): data the server's account rules read and the world does not load, so
// a client with other prices is refused `data: <file>` as for a sim file. pin_text appends `name`'s hash of `text`
// (the sim's per-file hash: CR skipped) to `hello`'s content, after the sim's files, in kPinnedFiles order.
inline constexpr const char *kPinnedFiles[] = {"merchants.json"};
void pin_text(Hello &hello, const std::string &name, std::string_view text);

// The save message (#1886, docs/architecture-progression.md section 1.6), lobby to client: the save after a committed
// change, as the welcome carries it. rev: the save's counter after the change; rid: the client's request it answers,
// 0 after a raid's end. Its own encoder, not encode_lobby's: false from encode_save for a text past kMaxTextBytes (the
// welcome's limit), from decode_save for another id, such a text, a short packet or bytes left over.
struct SaveMessage {
	uint64_t rev = 0;
	uint32_t rid = 0;
	std::string text;
};
bool encode_save(const SaveMessage &message, std::vector<uint8_t> &out);
bool decode_save(std::span<const uint8_t> bytes, SaveMessage &out);

// The account message (#1889, docs/architecture-progression.md section 1.6), client to lobby: one request against the
// save's `rev`. rid: the client's id for it, which the save message answering it carries; op: the request's name
// ("move"), at most kMaxAccountOpBytes; args: its arguments as JSON text, at most kMaxAccountArgsBytes. Its own
// encoder: false from encode_account for an op or args past its limit, from decode_account for another id, such a
// field, a short packet or bytes left over.
constexpr size_t kMaxAccountOpBytes = 16;
constexpr size_t kMaxAccountArgsBytes = 256;
struct AccountMessage {
	uint32_t rid = 0;
	uint64_t rev = 0;
	std::string op;
	std::string args;
};
bool operator==(const AccountMessage &a, const AccountMessage &b);
bool encode_account(const AccountMessage &message, std::vector<uint8_t> &out);
bool decode_account(std::span<const uint8_t> bytes, AccountMessage &out);

// The market's messages (#1799): market_query (client to lobby: `text` its filters as JSON, at most
// kMaxMarketQueryBytes, "" for none) and market (lobby to client: `text` the view, net/market.h market_view, at most
// kMaxTextBytes). A list, buy, cancel or claim is an account request (AccountMessage: market_list, ...). Each its own
// codec: false for another id, a text past its limit, a short packet or bytes left over.
constexpr size_t kMaxMarketQueryBytes = 256;
bool encode_market_text(MessageId id, const std::string &text, std::vector<uint8_t> &out);
bool decode_market_text(std::span<const uint8_t> bytes, MessageId id, std::string &out);

// A login name, lower-cased: 3 to 16 of a-z 0-9 _ -. False for anything else.
bool canonical_name(std::string_view name, std::string &out);

} // namespace net
