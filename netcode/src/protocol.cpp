// The protocol's codecs (#676): see net/protocol.h.
#include "net/protocol.h"

#include "net/messages.h"

#include "snapshot_words.h"

#include "combat/command.h"
#include "combat/defs.h"
#include "net/transport.h"
#include <enet/enet.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstring>
#include <limits>
#include <memory>

namespace net {

static_assert(offsetof(combat::State, last_combat_tick) % 8 == 0 && sizeof(combat::RaidState) % 8 == 0,
		"state_hash reads 8 bytes a step (DownState's last 4 bytes as a zero-padded step)");

namespace {

using combat::Real;

// ---------------------------------------------------------------------------
// Fields.

// A signed varint read as an int32 in [lo, hi]; false outside it or when the reader failed.
bool read_int(ByteReader &r, int64_t lo, int64_t hi, int32_t &out) {
	const int64_t v = r.read_zigzag();
	if (!r.ok() || v < lo || v > hi) {
		return false;
	}
	out = static_cast<int32_t>(v);
	return true;
}

using words::read_count;

void write_string(ByteWriter &w, const std::string &s) {
	w.write_varint(s.size());
	w.write_bytes(std::span<const uint8_t>(reinterpret_cast<const uint8_t *>(s.data()), s.size()));
}

bool read_string(ByteReader &r, size_t max_bytes, std::string &out) {
	size_t n = 0;
	if (!read_count(r, max_bytes, n)) {
		return false;
	}
	const auto bytes = r.read_bytes(n);
	if (!r.ok()) {
		return false;
	}
	out.assign(reinterpret_cast<const char *>(bytes.data()), bytes.size());
	return true;
}

void write_real(ByteWriter &w, Real v) { w.write_u32(std::bit_cast<uint32_t>(v)); }
Real read_real(ByteReader &r) { return std::bit_cast<Real>(r.read_u32()); }

// ---------------------------------------------------------------------------
// Input records.

// The flag byte of an input record.
constexpr uint32_t IN_SAME_ACTOR = 1u << 0; // the previous record's actor
constexpr uint32_t IN_NEXT_TICK = 1u << 1;  // the tick after this actor's previous record
constexpr uint32_t IN_MOVE_X = 1u << 2;     // a field that changed since this actor's previous record
constexpr uint32_t IN_MOVE_Z = 1u << 3;
constexpr uint32_t IN_YAW = 1u << 4;
constexpr uint32_t IN_PITCH = 1u << 5;
constexpr uint32_t IN_COMMANDS = 1u << 6; // any command set: the mask follows as a varint
constexpr uint32_t IN_MORE = 1u << 7;     // a second flag byte follows: MORE_*, never 0
constexpr int kInputFlags = 8;
constexpr uint32_t MORE_RAID = 1u << 0; // a raid action follows
constexpr uint32_t MORE_AIM = 1u << 1;  // #1067: an aim yaw follows (u16, steps like the yaw)
constexpr uint32_t MORE_ORDER = 1u << 2; // u8 target + 1; zero means explicitly untargeted
constexpr uint32_t MORE_POINT = 1u << 3; // two world-space Real values, only with MORE_ORDER
constexpr int kMoreFlags = 4;
static_assert(combat::kMaxActors <= UINT8_MAX);

void write_raid_action(ByteWriter &w, const combat::RaidAction &a) {
	w.write_zigzag(a.op);
	w.write_zigzag(a.place);
	w.write_zigzag(a.index);
	w.write_zigzag(a.slot);
	w.write_zigzag(a.seam);
	w.write_zigzag(a.count); // #1353
}

constexpr int64_t kMinInt = std::numeric_limits<int32_t>::min();
constexpr int64_t kMaxInt = std::numeric_limits<int32_t>::max();

bool read_raid_action(ByteReader &r, combat::RaidAction &a) {
	return read_int(r, kMinInt, kMaxInt, a.op) && read_int(r, kMinInt, kMaxInt, a.place) &&
			read_int(r, kMinInt, kMaxInt, a.index) && read_int(r, kMinInt, kMaxInt, a.slot) &&
			read_int(r, kMinInt, kMaxInt, a.seam) && read_int(r, kMinInt, kMaxInt, a.count);
}

// Each field to the range push_raid_action can be asked about; it checks the level's layout itself.
bool valid_raid_action(const combat::RaidAction &a) {
	constexpr int kMaxIndex = 255;
	const int max_count = (a.op == combat::RAID_USE_UTILITY) ? 1000 : combat::kMaxStack;
	return a.op >= 0 && a.op < combat::RAID_OP_COUNT && a.place >= combat::PLACE_NONE &&
			a.place < combat::PLACE_COUNT && a.index >= 0 && a.index <= kMaxIndex && a.slot >= -1 &&
			a.slot <= kMaxIndex && a.seam >= -1 && a.seam < combat::kSeams && a.count >= 0 && a.count <= max_count;
}

// What both the encoder and the decoder accept: a record the other side would refuse is never written.
bool valid_record(const InputRecord &r, uint64_t base_tick) {
	return r.actor >= 0 && r.actor < combat::kMaxActors && r.tick > base_tick &&
			r.tick - base_tick <= kMaxRecordTicks && r.move_x >= -kMoveSteps && r.move_z >= -kMoveSteps &&
			r.pitch >= -kPitchSteps && (r.commands & ~kCommandMask) == 0 &&
			r.order.valid() && (!r.has_raid_action || valid_raid_action(r.raid_action)) &&
			(r.has_aim_yaw ? r.aim_yaw != r.yaw : r.aim_yaw == 0); // as quantise() gives it
}

bool same_raid_action(const combat::RaidAction &a, const combat::RaidAction &b) {
	return a.op == b.op && a.place == b.place && a.index == b.index && a.slot == b.slot && a.seam == b.seam && a.count == b.count;
}

// What a record's fields are compared against: this actor's previous record, or a default one at base_tick.
using DeltaBases = std::array<InputRecord, combat::kMaxActors>;

DeltaBases delta_bases(uint64_t base_tick) {
	DeltaBases bases;
	for (InputRecord &b : bases) {
		b.tick = base_tick;
	}
	return bases;
}

// What both world-record codecs accept: a known type, a kind under kMaxKinds, finite numbers, a despawned actor.
constexpr size_t kMaxKinds = 1 << 16;

bool valid_world_record(const WorldRecord &r) {
	const combat::WorldSpawn &s = r.spawn;
	if (r.type == combat::WCMD_SPAWN) {
		return r.kind >= 0 && static_cast<size_t>(r.kind) < kMaxKinds && std::isfinite(s.x) && std::isfinite(s.z) &&
				std::isfinite(s.yaw_deg) && std::isfinite(s.hp_mult) && std::isfinite(s.damage_mult) && s.slot >= -1 &&
				s.slot < combat::kMaxActors && s.generation >= -1;
	}
	return r.type == combat::WCMD_DESPAWN && r.actor >= 0 && r.actor < combat::kMaxActors;
}

} // namespace

// ---------------------------------------------------------------------------
// Message ids.

void write_id(ByteWriter &w, MessageId id) { w.write_u8(static_cast<uint8_t>(id)); }

bool read_id(ByteReader &r, MessageId &out) {
	const auto id = static_cast<MessageId>(r.read_u8());
	if (message_info(id) == nullptr) { // net/messages.h: one row a message
		return false;
	}
	out = id;
	return r.ok();
}

// ---------------------------------------------------------------------------
// Input records.

bool operator==(const InputRecord &a, const InputRecord &b) {
	return a.tick == b.tick && a.actor == b.actor && a.move_x == b.move_x && a.move_z == b.move_z && a.yaw == b.yaw &&
			a.pitch == b.pitch && a.has_aim_yaw == b.has_aim_yaw && a.aim_yaw == b.aim_yaw &&
			a.commands == b.commands && a.order == b.order && a.has_raid_action == b.has_raid_action &&
			(!a.has_raid_action || same_raid_action(a.raid_action, b.raid_action));
}

bool apply(combat::World &world, const InputRecord &r) {
	if ((r.commands & ~kCommandMask) != 0 || !r.order.valid()) {
		return false;
	}
	const InputValues v = dequantise(r);
	bool ok = world.set_move_input(r.actor, r.tick, v.move_x, v.move_z, v.yaw, v.pitch, v.aim_yaw, v.has_aim_yaw);
	if (r.order.enabled) {
		ok = world.set_order_input(r.actor, r.tick, r.order.target, r.order.has_point, r.order.x, r.order.z) && ok;
	}
	for (int cmd = 0; cmd < combat::CMD_COUNT; ++cmd) {
		if (r.commands & (1u << cmd)) {
			ok = world.push_command(r.actor, r.tick, cmd) && ok;
		}
	}
	if (r.has_raid_action) {
		ok = world.push_raid_action(r.tick, r.actor, r.raid_action) && ok;
	}
	return ok;
}

bool encode_inputs(std::span<const InputRecord> records, uint64_t base_tick, ByteWriter &w) {
	if (records.size() > kMaxInputRecords) {
		return false;
	}
	for (const InputRecord &r : records) {
		if (!valid_record(r, base_tick)) {
			return false;
		}
	}
	DeltaBases prev = delta_bases(base_tick);
	int last_actor = -1;
	w.write_varint(records.size());
	for (const InputRecord &r : records) {
		const InputRecord &p = prev[static_cast<size_t>(r.actor)];
		uint32_t flags = 0;
		flags |= r.actor == last_actor ? IN_SAME_ACTOR : 0;
		flags |= r.tick == p.tick + 1 ? IN_NEXT_TICK : 0;
		flags |= r.move_x != p.move_x ? IN_MOVE_X : 0;
		flags |= r.move_z != p.move_z ? IN_MOVE_Z : 0;
		flags |= r.yaw != p.yaw ? IN_YAW : 0;
		flags |= r.pitch != p.pitch ? IN_PITCH : 0;
		flags |= r.commands != 0 ? IN_COMMANDS : 0;
		const uint32_t more = (r.has_raid_action ? MORE_RAID : 0) | (r.has_aim_yaw ? MORE_AIM : 0) |
				(r.order.enabled ? MORE_ORDER : 0) | (r.order.has_point ? MORE_POINT : 0);
		flags |= more != 0 ? IN_MORE : 0;
		w.write_flags(flags, kInputFlags);
		if (!(flags & IN_SAME_ACTOR)) {
			w.write_varint(static_cast<uint64_t>(r.actor));
		}
		if (!(flags & IN_NEXT_TICK)) {
			w.write_zigzag(static_cast<int64_t>(r.tick - (p.tick + 1)));
		}
		if (flags & IN_MOVE_X) {
			w.write_u8(static_cast<uint8_t>(r.move_x));
		}
		if (flags & IN_MOVE_Z) {
			w.write_u8(static_cast<uint8_t>(r.move_z));
		}
		if (flags & IN_YAW) {
			w.write_u16(r.yaw);
		}
		if (flags & IN_PITCH) {
			w.write_u16(static_cast<uint16_t>(r.pitch));
		}
		if (flags & IN_COMMANDS) {
			w.write_varint(r.commands);
		}
		if (more != 0) {
			w.write_flags(more, kMoreFlags);
		}
		if (more & MORE_AIM) {
			w.write_u16(r.aim_yaw);
		}
		if (more & MORE_RAID) {
			write_raid_action(w, r.raid_action);
		}
		if (more & MORE_ORDER) {
			w.write_u8(static_cast<uint8_t>(r.order.target + 1));
		}
		if (more & MORE_POINT) {
			write_real(w, r.order.x);
			write_real(w, r.order.z);
		}
		prev[static_cast<size_t>(r.actor)] = r;
		last_actor = r.actor;
	}
	return true;
}

bool decode_inputs(ByteReader &rd, uint64_t base_tick, std::vector<InputRecord> &out) {
	size_t count = 0;
	if (!read_count(rd, kMaxInputRecords, count)) {
		return false;
	}
	DeltaBases prev = delta_bases(base_tick);
	std::vector<InputRecord> records;
	records.reserve(count);
	int32_t last_actor = -1;
	for (size_t i = 0; i < count; ++i) {
		const uint32_t flags = rd.read_flags(kInputFlags);
		int32_t actor = last_actor; // -1 before the first record: it cannot be the same actor
		if (!(flags & IN_SAME_ACTOR)) {
			size_t a = 0;
			if (!read_count(rd, combat::kMaxActors - 1, a)) {
				return false;
			}
			actor = static_cast<int32_t>(a);
		}
		if (actor < 0) {
			return false;
		}
		InputRecord r = prev[static_cast<size_t>(actor)];
		r.actor = actor;
		r.tick = r.tick + 1;
		if (!(flags & IN_NEXT_TICK)) {
			r.tick += static_cast<uint64_t>(rd.read_zigzag());
		}
		r.move_x = (flags & IN_MOVE_X) ? static_cast<int8_t>(rd.read_u8()) : r.move_x;
		r.move_z = (flags & IN_MOVE_Z) ? static_cast<int8_t>(rd.read_u8()) : r.move_z;
		r.yaw = (flags & IN_YAW) ? rd.read_u16() : r.yaw;
		r.pitch = (flags & IN_PITCH) ? static_cast<int16_t>(rd.read_u16()) : r.pitch;
		r.commands = 0;
		if (flags & IN_COMMANDS) {
			const uint64_t commands = rd.read_varint();
			if (commands > UINT32_MAX) {
				return false;
			}
			r.commands = static_cast<uint32_t>(commands);
		}
		const uint32_t more = (flags & IN_MORE) ? rd.read_flags(kMoreFlags) : 0;
		if ((flags & IN_MORE) && more == 0) {
			return false;
		}
		r.has_aim_yaw = (more & MORE_AIM) != 0;
		r.aim_yaw = r.has_aim_yaw ? rd.read_u16() : 0;
		r.has_raid_action = (more & MORE_RAID) != 0;
		r.raid_action = combat::RaidAction{};
		if (r.has_raid_action && !read_raid_action(rd, r.raid_action)) {
			return false;
		}
		r.order = OrderInput{}; // optional per tick, never inherited from this actor's delta base
		r.order.enabled = (more & MORE_ORDER) != 0;
		if (r.order.enabled) {
			r.order.target = static_cast<int32_t>(rd.read_u8()) - 1;
		}
		r.order.has_point = (more & MORE_POINT) != 0;
		if (r.order.has_point) {
			r.order.x = read_real(rd);
			r.order.z = read_real(rd);
		}
		if (!rd.ok() || !valid_record(r, base_tick)) {
			return false;
		}
		prev[static_cast<size_t>(actor)] = r;
		last_actor = actor;
		records.push_back(r);
	}
	out = std::move(records);
	return true;
}

// ---------------------------------------------------------------------------
// World records.

bool operator==(const WorldRecord &a, const WorldRecord &b) {
	const combat::WorldSpawn &s = a.spawn;
	const combat::WorldSpawn &t = b.spawn;
	return a.tick == b.tick && a.type == b.type && a.kind == b.kind && a.actor == b.actor && s.kind == t.kind &&
			s.x == t.x && s.z == t.z && s.yaw_deg == t.yaw_deg && s.team == t.team && s.hp_mult == t.hp_mult &&
			s.damage_mult == t.damage_mult && s.group == t.group && s.room == t.room && s.flags == t.flags &&
			s.slot == t.slot && s.generation == t.generation;
}

bool make_world_record(const combat::World &world, uint64_t tick, const combat::WorldCommand &cmd, WorldRecord &out) {
	WorldRecord r;
	r.tick = tick;
	r.type = cmd.type;
	if (cmd.type == combat::WCMD_SPAWN) {
		r.kind = world.data().find_kind(cmd.spawn.kind);
		if (r.kind < 0) {
			return false;
		}
		r.spawn = cmd.spawn;
		r.spawn.kind.clear();
	} else if (cmd.type == combat::WCMD_DESPAWN) {
		r.actor = cmd.actor;
	} else {
		return false;
	}
	out = r;
	return true;
}

bool apply(combat::World &world, const WorldRecord &r) {
	combat::WorldCommand cmd;
	cmd.type = r.type;
	if (r.type == combat::WCMD_SPAWN) {
		const auto &kinds = world.data().kinds;
		if (r.kind < 0 || static_cast<size_t>(r.kind) >= kinds.size()) {
			return false;
		}
		cmd.spawn = r.spawn;
		cmd.spawn.kind = kinds[static_cast<size_t>(r.kind)].name;
	} else {
		cmd.actor = r.actor;
	}
	return world.push_world_command(r.tick, cmd);
}

bool encode_world_records(std::span<const WorldRecord> records, ByteWriter &w) {
	if (records.size() > kMaxWorldRecords) {
		return false;
	}
	for (const WorldRecord &r : records) {
		if (!valid_world_record(r)) {
			return false;
		}
	}
	w.write_varint(records.size());
	for (const WorldRecord &r : records) {
		w.write_varint(r.tick);
		w.write_u8(static_cast<uint8_t>(r.type));
		if (r.type == combat::WCMD_SPAWN) {
			const combat::WorldSpawn &s = r.spawn;
			w.write_varint(static_cast<uint64_t>(r.kind));
			write_real(w, s.x);
			write_real(w, s.z);
			write_real(w, s.yaw_deg);
			w.write_zigzag(s.team);
			write_real(w, s.hp_mult);
			write_real(w, s.damage_mult);
			w.write_zigzag(s.group);
			w.write_zigzag(s.room);
			w.write_zigzag(s.flags);
			w.write_zigzag(s.slot);       // the server's (culling hardening), -1 = the lowest free one
			w.write_zigzag(s.generation); // likewise, -1 = the slot's next
		} else {
			w.write_zigzag(r.actor);
		}
	}
	return true;
}

bool decode_world_records(ByteReader &rd, std::vector<WorldRecord> &out) {
	size_t count = 0;
	if (!read_count(rd, kMaxWorldRecords, count)) {
		return false;
	}
	std::vector<WorldRecord> records(count);
	for (WorldRecord &r : records) {
		r.tick = rd.read_varint();
		r.type = rd.read_u8();
		if (r.type == combat::WCMD_SPAWN) {
			combat::WorldSpawn &s = r.spawn;
			size_t kind = 0;
			if (!read_count(rd, kMaxKinds - 1, kind)) {
				return false;
			}
			r.kind = static_cast<int32_t>(kind);
			s.x = read_real(rd);
			s.z = read_real(rd);
			s.yaw_deg = read_real(rd);
			if (!read_int(rd, kMinInt, kMaxInt, s.team)) {
				return false;
			}
			s.hp_mult = read_real(rd);
			s.damage_mult = read_real(rd);
			if (!read_int(rd, kMinInt, kMaxInt, s.group) || !read_int(rd, kMinInt, kMaxInt, s.room) ||
					!read_int(rd, kMinInt, kMaxInt, s.flags) || !read_int(rd, -1, combat::kMaxActors - 1, s.slot) ||
					!read_int(rd, -1, kMaxInt, s.generation)) {
				return false;
			}
		} else if (r.type == combat::WCMD_DESPAWN) {
			if (!read_int(rd, 0, combat::kMaxActors - 1, r.actor)) {
				return false;
			}
		} else {
			return false;
		}
		if (!rd.ok() || !valid_world_record(r)) {
			return false;
		}
	}
	out = std::move(records);
	return true;
}

// ---------------------------------------------------------------------------
// The snapshot, the state hash.

void encode_snapshot(const combat::State &state, const combat::RaidState &raid, const combat::DownState &down,
		const combat::DropsState &drops, const combat::SearchState &search, ByteWriter &w,
		const combat::StoreyState *storeys, const combat::ObjectivesState *objectives,
		const combat::SkillBarState *skill_bar, const combat::BotsState *bots, const combat::ArcherState *archer, const combat::WanderState *wander, const combat::PassiveState *passives, const combat::StatusState *statuses) {
	words::encode_words(state, w);
	words::encode_words(raid, w);
	words::encode_words(down, w);
	encode_drops(drops, w);
	encode_search(search, w);
	if (storeys) {
		words::encode_words(*storeys, w);
	}
	if (objectives) {
		words::encode_words(*objectives, w);
	}
	if (bots) {
		encode_bots(*bots, w);
	}
	if (archer) {
		words::encode_words(*archer, w);
	}
	if (wander) {
		words::encode_words(*wander, w);
	}
	encode_snapshot_tail(passives, skill_bar, w, statuses);
}

bool decode_snapshot(ByteReader &r, combat::State &state, combat::RaidState &raid, combat::DownState &down,
		combat::DropsState &drops, combat::SearchState &search, combat::StoreyState *storeys,
		combat::ObjectivesState *objectives, combat::SkillBarState *skill_bar, combat::BotsState *bots,
		combat::ArcherState *archer, combat::WanderState *wander, combat::PassiveState *passives, combat::StatusState *statuses) {
	auto s = std::make_unique<combat::State>();
	combat::RaidState rs;
	combat::StoreyState st;
	combat::ObjectivesState os;
	combat::DownState ds;
	auto dr = std::make_unique<combat::DropsState>();
	auto se = std::make_unique<combat::SearchState>();
	auto bs = std::make_unique<combat::BotsState>();
	auto ar = std::make_unique<combat::ArcherState>();
	auto wa = wander ? std::make_unique<combat::WanderState>() : nullptr;
	if (!words::decode_words(r, *s) || !words::decode_words(r, rs) || !words::decode_words(r, ds) ||
			!decode_drops(r, *dr) || !decode_search(r, *se) || (storeys && !words::decode_words(r, st)) ||
			(objectives && (!words::decode_words(r, os) || os.on != 1)) || (bots && !decode_bots(r, *bs)) ||
			(archer && !words::decode_words(r, *ar)) ||
			(wa && (!words::decode_words(r, *wa) || (wa->ever != 0 && wa->ever != 1))) ||
			!decode_snapshot_tail(r, passives, skill_bar, statuses)) {
		return false;
	}
	if (storeys) {
		*storeys = st;
	}
	if (objectives) {
		*objectives = os;
	}
	if (bots) {
		*bots = *bs;
	}
	if (archer) {
		*archer = *ar;
	}
	if (wander) {
		*wander = *wa;
	}
	state = *s;
	raid = rs;
	down = ds;
	drops = *dr;
	search = *se;
	return true;
}

uint64_t state_hash(const combat::State &state, const combat::RaidState &raid, const combat::DownState &down,
		const combat::DropsState &drops, const combat::SearchState &search, const combat::StoreyState *storeys,
		const combat::ObjectivesState *objectives, const combat::SkillBarState *skill_bar,
		const combat::BotsState *bots, const combat::ArcherState *archer, const combat::WanderState *wander, const combat::PassiveState *passives, const combat::StatusState *statuses) {
	uint64_t h = words::hash_words(words::kHashSeed, &state, offsetof(combat::State, last_combat_tick));
	h = words::hash_words(h, &raid, sizeof(raid));
	h = hash_search(hash_drops(words::hash_words(h, &down, sizeof(down)), drops), search);
	if (storeys) {
		h = words::hash_words(h, storeys, sizeof(*storeys));
	}
	if (objectives) {
		h = words::hash_words(h, objectives, sizeof(*objectives));
	}
	if (bots) {
		h = hash_bots(h, *bots);
	}
	if (archer) {
		h = words::hash_words(h, archer, sizeof(*archer));
	}
	if (wander && wander->ever != 0) {
		h = words::hash_words(h, wander, sizeof(*wander));
	}
	return hash_snapshot_tail(h, passives, skill_bar, statuses);
}

uint64_t state_hash(const combat::World &world) {
	return state_hash(world.state(), world.raid_state(), world.down_state(), world.drops_state(), world.search_state(),
			active_storeys(world), active_objectives(world), active_skill_bar(world), &world.bots_state(),
			&world.archer_state(), &world.wander_state(), active_passives(world), active_statuses(world));
}

// ---------------------------------------------------------------------------
// The raid's bodies.

namespace {

constexpr uint32_t kMaxTickRate = 1000;
constexpr size_t kCompressedLevel = kRawLevelLimit + 1;
constexpr size_t kWireLevelLimit = kMaxPacketBytes - 4096; // room for every player name and the hello fields

using RangeCoder = std::unique_ptr<void, decltype(&enet_range_coder_destroy)>;

bool write_level(ByteWriter &w, const std::string &level) {
	if (level.size() <= kRawLevelLimit) {
		write_string(w, level);
		return true;
	}
	RangeCoder coder(enet_range_coder_create(), enet_range_coder_destroy);
	ENetBuffer input{};
	input.data = const_cast<char *>(level.data());
	input.dataLength = level.size();
	std::vector<uint8_t> compressed(kWireLevelLimit);
	const size_t n = enet_range_coder_compress(coder.get(), &input, 1, level.size(), compressed.data(), compressed.size());
	if (!n) {
		return false;
	}
	w.write_varint(kCompressedLevel);
	w.write_varint(level.size());
	w.write_varint(n);
	w.write_bytes(std::span(compressed).first(n));
	return true;
}

bool read_level(ByteReader &r, std::string &out) {
	size_t tag = 0;
	if (!read_count(r, kCompressedLevel, tag)) {
		return false;
	}
	if (tag != kCompressedLevel) {
		const auto bytes = r.read_bytes(tag);
		if (!r.ok()) {
			return false;
		}
		out.assign(reinterpret_cast<const char *>(bytes.data()), bytes.size());
		return true;
	}
	size_t original = 0, packed = 0;
	if (!read_count(r, kMaxLevelBytes, original) || original <= kRawLevelLimit ||
			!read_count(r, kWireLevelLimit, packed) || packed == 0) {
		return false;
	}
	const auto bytes = r.read_bytes(packed);
	if (!r.ok()) {
		return false;
	}
	RangeCoder coder(enet_range_coder_create(), enet_range_coder_destroy);
	out.resize(original);
	return enet_range_coder_decompress(coder.get(), bytes.data(), packed,
				   reinterpret_cast<uint8_t *>(out.data()), original) == original;
}

bool valid_raid_player(const RaidPlayer &p) {
	return p.actor >= 0 && p.actor < combat::kMaxActors && p.slot >= 0 && p.slot < combat::kMaxPlayers && p.team >= 1 &&
			p.team <= combat::kMaxSquad && p.name.size() <= kMaxNameBytes;
}

bool valid_raid_hello(const RaidHello &h) {
	return h.actor >= 0 && h.actor < combat::kMaxActors && h.player_slot >= 0 && h.player_slot < combat::kMaxPlayers &&
			h.tick_rate >= 1 && h.tick_rate <= kMaxTickRate && h.level.size() <= kMaxLevelBytes &&
			h.players.size() <= static_cast<size_t>(combat::kMaxPlayers) &&
			std::all_of(h.players.begin(), h.players.end(), valid_raid_player) && h.floor.size() <= kMaxPresetBytes &&
			valid_preset_id(h.floor);
}

// The roster after the level: a count, then each player's actor, slot, team and name.
bool read_raid_players(ByteReader &r, std::vector<RaidPlayer> &out) {
	size_t count = 0;
	if (!read_count(r, combat::kMaxPlayers, count)) {
		return false;
	}
	out.resize(count);
	for (RaidPlayer &p : out) {
		size_t actor = 0;
		size_t slot = 0;
		size_t team = 0;
		if (!read_count(r, combat::kMaxActors - 1, actor) || !read_count(r, combat::kMaxPlayers - 1, slot) ||
				!read_count(r, combat::kMaxSquad, team) || team < 1 || !read_string(r, kMaxNameBytes, p.name)) {
			return false;
		}
		p.actor = static_cast<int32_t>(actor);
		p.slot = static_cast<int32_t>(slot);
		p.team = static_cast<int32_t>(team);
	}
	return true;
}

// What encode_inputs and encode_world_records do not check against base alone: every applied record lies in
// (base, confirmed_through], every early one after it, and the window is at most kInputRing.
bool valid_tick_packet(const TickPacket &p) {
	if (p.base > p.confirmed_through || p.confirmed_through - p.base > static_cast<uint64_t>(combat::kInputRing) ||
			p.dropped_inputs > p.late_inputs) {
		return false;
	}
	const auto applied = [&p](uint64_t tick) { return tick > p.base && tick <= p.confirmed_through; };
	return std::all_of(p.world.begin(), p.world.end(), [&](const WorldRecord &r) { return applied(r.tick); }) &&
			std::all_of(p.records.begin(), p.records.end(), [&](const InputRecord &r) { return applied(r.tick); }) &&
			std::all_of(p.early.begin(), p.early.end(),
					[&p](const InputRecord &r) { return r.tick > p.confirmed_through; });
}

} // namespace

void encode_join(uint64_t ticket, ByteWriter &w) {
	write_id(w, MessageId::kJoin);
	w.write_u64(ticket);
}

bool decode_join(ByteReader &r, uint64_t &ticket) {
	const uint64_t t = r.read_u64();
	if (!r.done()) {
		return false;
	}
	ticket = t;
	return true;
}

bool operator==(const RaidPlayer &a, const RaidPlayer &b) {
	return a.actor == b.actor && a.slot == b.slot && a.team == b.team && a.name == b.name;
}

bool operator==(const RaidHello &a, const RaidHello &b) {
	return a.actor == b.actor && a.player_slot == b.player_slot && a.seed == b.seed && a.tick_rate == b.tick_rate &&
			a.level == b.level && a.players == b.players && a.floor == b.floor;
}

bool valid_preset_id(std::string_view id) {
	return std::all_of(
			id.begin(), id.end(), [](char c) { return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_'; });
}

bool encode_raid_hello(const RaidHello &h, ByteWriter &w) {
	if (!valid_raid_hello(h)) {
		return false;
	}
	ByteWriter level;
	if (!write_level(level, h.level)) {
		return false;
	}
	write_id(w, MessageId::kJoined);
	w.write_varint(static_cast<uint64_t>(h.actor));
	w.write_varint(static_cast<uint64_t>(h.player_slot));
	w.write_u32(h.seed);
	w.write_varint(h.tick_rate);
	w.write_bytes(level.data());
	w.write_varint(h.players.size());
	for (const RaidPlayer &p : h.players) {
		w.write_varint(static_cast<uint64_t>(p.actor));
		w.write_varint(static_cast<uint64_t>(p.slot));
		w.write_varint(static_cast<uint64_t>(p.team));
		write_string(w, p.name);
	}
	write_string(w, h.floor); // #1479
	return true;
}

bool decode_raid_hello(ByteReader &r, RaidHello &out) {
	RaidHello h;
	size_t actor = 0;
	size_t slot = 0;
	size_t rate = 0;
	if (!read_count(r, combat::kMaxActors - 1, actor) || !read_count(r, combat::kMaxPlayers - 1, slot)) {
		return false;
	}
	h.actor = static_cast<int32_t>(actor);
	h.player_slot = static_cast<int32_t>(slot);
	h.seed = r.read_u32();
	if (!read_count(r, kMaxTickRate, rate) || !read_level(r, h.level) || !read_raid_players(r, h.players) ||
			!read_string(r, kMaxPresetBytes, h.floor) || !r.done()) {
		return false;
	}
	h.tick_rate = static_cast<uint32_t>(rate);
	if (!valid_raid_hello(h)) {
		return false;
	}
	out = std::move(h);
	return true;
}

bool encode_inputs_packet(const InputsPacket &p, ByteWriter &w) {
	ByteWriter body;
	if (!encode_inputs(p.records, p.ack, body)) {
		return false;
	}
	write_id(w, MessageId::kInputs);
	w.write_varint(p.ack);
	w.write_bytes(body.data());
	return true;
}

bool decode_inputs_packet(ByteReader &r, InputsPacket &out) {
	InputsPacket p;
	p.ack = r.read_varint();
	if (!r.ok() || !decode_inputs(r, p.ack, p.records) || !r.done()) {
		return false;
	}
	out = std::move(p);
	return true;
}

bool operator==(const TickPacket &a, const TickPacket &b) {
	return a.confirmed_through == b.confirmed_through && a.base == b.base && a.hash == b.hash &&
			a.margin == b.margin && a.late_inputs == b.late_inputs && a.dropped_inputs == b.dropped_inputs &&
			a.world == b.world && a.records == b.records && a.early == b.early &&
			a.culled_view == b.culled_view;
}

bool encode_tick(const TickPacket &p, ByteWriter &w) {
	ByteWriter body;
	if (!valid_tick_packet(p) || !encode_world_records(p.world, body) || !encode_inputs(p.records, p.base, body) ||
			!encode_inputs(p.early, p.base, body)) {
		return false;
	}
	write_id(w, MessageId::kTick);
	w.write_varint(p.confirmed_through);
	w.write_varint(p.confirmed_through - p.base);
	w.write_u32(p.hash);
	w.write_zigzag(p.margin);
	w.write_varint(p.late_inputs);
	w.write_varint(p.dropped_inputs);
	w.write_bytes(body.data());
	if (p.culled_view) {
		w.write_u8(kTickFlagCulledView);
	}
	return true;
}

bool decode_tick(ByteReader &r, TickPacket &out) {
	TickPacket p;
	p.confirmed_through = r.read_varint();
	size_t window = 0;
	if (!r.ok() || !read_count(r, combat::kInputRing, window) || window > p.confirmed_through) {
		return false;
	}
	p.base = p.confirmed_through - window;
	p.hash = r.read_u32();
	if (!read_int(r, kMinInt, kMaxInt, p.margin)) {
		return false;
	}
	p.late_inputs = r.read_varint();
	p.dropped_inputs = r.read_varint();
	if (!r.ok() || !decode_world_records(r, p.world) ||
			!decode_inputs(r, p.base, p.records) || !decode_inputs(r, p.base, p.early)) {
		return false;
	}
	if (!r.done()) {
		const uint8_t flags = r.read_u8();
		if (!r.ok() || flags != kTickFlagCulledView || !r.done()) {
			return false;
		}
		p.culled_view = true;
	}
	if (!valid_tick_packet(p)) {
		return false;
	}
	out = std::move(p);
	return true;
}

// ---------------------------------------------------------------------------
// Hello.

bool operator==(const Hello &a, const Hello &b) {
	if (a.content.size() != b.content.size()) {
		return false;
	}
	for (size_t i = 0; i < a.content.size(); ++i) {
		if (a.content[i].name != b.content[i].name || a.content[i].hash != b.content[i].hash) {
			return false;
		}
	}
	return a.protocol == b.protocol && a.core_version == b.core_version && a.state_bytes == b.state_bytes &&
			a.raid_state_bytes == b.raid_state_bytes && a.name == b.name && a.join_code == b.join_code;
}

Hello make_hello(const std::string &name, const std::string &join_code, const combat::PoseTexts &texts) {
	Hello h;
	h.core_version = combat::World::version();
	h.state_bytes = sizeof(combat::State);
	h.raid_state_bytes = sizeof(combat::RaidState);
	h.name = name;
	h.join_code = join_code;
	h.content = combat::content_hashes(texts);
	return h;
}

void encode_hello(const Hello &h, ByteWriter &w) {
	w.write_u32(h.protocol);
	write_string(w, h.core_version);
	w.write_u32(h.state_bytes);
	w.write_u32(h.raid_state_bytes);
	write_string(w, h.name);
	write_string(w, h.join_code);
	w.write_varint(h.content.size());
	for (const combat::ContentHash &c : h.content) {
		write_string(w, c.name);
		w.write_u64(c.hash);
	}
}

bool decode_hello(ByteReader &r, Hello &out) {
	Hello h;
	h.protocol = r.read_u32();
	if (!read_string(r, kMaxHelloWordBytes, h.core_version)) {
		return false;
	}
	h.state_bytes = r.read_u32();
	h.raid_state_bytes = r.read_u32();
	size_t files = 0;
	if (!read_string(r, kMaxHelloWordBytes, h.name) || !read_string(r, kMaxHelloWordBytes, h.join_code) ||
			!read_count(r, kMaxHelloFiles, files)) {
		return false;
	}
	h.content.resize(files);
	for (combat::ContentHash &c : h.content) {
		if (!read_string(r, kMaxHelloFileBytes, c.name)) {
			return false;
		}
		c.hash = r.read_u64();
	}
	if (!r.ok()) {
		return false;
	}
	out = std::move(h);
	return true;
}

std::string check_hello(const Hello &mine, const Hello &theirs) {
	if (mine.protocol != theirs.protocol) {
		return "protocol";
	}
	if (mine.core_version != theirs.core_version) {
		return "core version";
	}
	if (mine.state_bytes != theirs.state_bytes) {
		return "sizeof(State)";
	}
	if (mine.raid_state_bytes != theirs.raid_state_bytes) {
		return "sizeof(RaidState)";
	}
	const size_t n = std::max(mine.content.size(), theirs.content.size());
	for (size_t i = 0; i < n; ++i) {
		if (i >= mine.content.size()) {
			return theirs.content[i].name;
		}
		if (i >= theirs.content.size() || mine.content[i].name != theirs.content[i].name ||
				mine.content[i].hash != theirs.content[i].hash) {
			return mine.content[i].name;
		}
	}
	return "";
}

// ---------------------------------------------------------------------------
// The lobby's messages.

namespace {

constexpr uint8_t kMemberReady = 1;
constexpr uint8_t kMemberLeader = 2;
constexpr uint8_t kReadyOn = 1;
constexpr uint8_t kReadyFill = 2; // #1378
constexpr uint8_t kFriendOnline = 1;
constexpr uint8_t kFriendInRaid = 2;

// A message decode_lobby reads (the others have their own codecs), and one a refusal may be about: a client's request.
bool is_lobby_id(MessageId id) {
	return message_info(id) != nullptr && message_info(id)->codec == Codec::kLobby;
}
bool is_request_id(MessageId id) {
	return message_info(id) != nullptr && message_info(id)->route == Route::kToLobby;
}

void write_names(ByteWriter &w, const std::vector<std::string> &names) {
	w.write_varint(names.size());
	for (const std::string &name : names) {
		write_string(w, name);
	}
}

bool read_names(ByteReader &r, std::vector<std::string> &out, size_t most = kMaxListed) {
	size_t count = 0;
	if (!read_count(r, most, count)) {
		return false;
	}
	out.resize(count);
	for (std::string &name : out) {
		if (!read_string(r, kMaxNameBytes, name)) {
			return false;
		}
	}
	return true;
}

void write_view(ByteWriter &w, const LobbyView &view) {
	write_string(w, view.you);
	w.write_varint(view.squad.size());
	for (const SquadMember &member : view.squad) {
		write_string(w, member.name);
		w.write_u8(static_cast<uint8_t>((member.ready ? kMemberReady : 0) | (member.leader ? kMemberLeader : 0)));
		write_string(w, member.class_id);
	}
	w.write_u8(view.fill ? 1 : 0);
	write_names(w, view.invites);
	w.write_varint(view.queue_squads);
	w.write_varint(view.queue_seconds_left);
	write_names(w, view.online);
	write_string(w, view.preset);
}

bool read_view(ByteReader &r, LobbyView &view) {
	size_t members = 0;
	if (!read_string(r, kMaxNameBytes, view.you) || !read_count(r, kMaxListed, members)) {
		return false;
	}
	view.squad.resize(members);
	for (SquadMember &member : view.squad) {
		if (!read_string(r, kMaxNameBytes, member.name)) {
			return false;
		}
		const uint8_t flags = r.read_u8();
		if (flags > (kMemberReady | kMemberLeader)) {
			return false;
		}
		member.ready = (flags & kMemberReady) != 0;
		member.leader = (flags & kMemberLeader) != 0;
		if (!read_string(r, kMaxPresetBytes, member.class_id)) {
			return false;
		}
	}
	const uint8_t fill = r.read_u8();
	if (fill > 1) {
		return false;
	}
	view.fill = fill == 1;
	if (!read_names(r, view.invites)) {
		return false;
	}
	const uint64_t squads = r.read_varint();
	const uint64_t seconds = r.read_varint();
	if (squads > kMaxListed || seconds > UINT32_MAX) {
		return false;
	}
	view.queue_squads = static_cast<uint32_t>(squads);
	view.queue_seconds_left = static_cast<uint32_t>(seconds);
	return read_names(r, view.online) && read_string(r, kMaxPresetBytes, view.preset);
}

void write_friends(ByteWriter &w, const FriendsView &friends) {
	w.write_varint(friends.list.size());
	for (const FriendEntry &f : friends.list) {
		write_string(w, f.name);
		w.write_u8(static_cast<uint8_t>((f.online ? kFriendOnline : 0) | (f.online && f.in_raid ? kFriendInRaid : 0)));
	}
	write_names(w, friends.requests_in);
	write_names(w, friends.requests_out);
}

bool read_friends(ByteReader &r, FriendsView &friends) {
	size_t count = 0;
	if (!read_count(r, kMaxFriends, count)) {
		return false;
	}
	friends.list.resize(count);
	for (FriendEntry &f : friends.list) {
		if (!read_string(r, kMaxNameBytes, f.name)) {
			return false;
		}
		const uint8_t flags = r.read_u8();
		if (flags > (kFriendOnline | kFriendInRaid) || flags == kFriendInRaid) { // in a raid only while online
			return false;
		}
		f.online = (flags & kFriendOnline) != 0;
		f.in_raid = (flags & kFriendInRaid) != 0;
	}
	return read_names(r, friends.requests_in, kMaxFriends) && read_names(r, friends.requests_out, kMaxFriends);
}

} // namespace

std::vector<uint8_t> encode_lobby(const LobbyMessage &m) {
	ByteWriter w;
	write_id(w, m.id);
	switch (m.id) {
		case MessageId::kHello:
			encode_hello(m.hello, w);
			break;
		case MessageId::kInvite:
		case MessageId::kAccept:
		case MessageId::kDecline:
		case MessageId::kInvited:
		case MessageId::kFriendRequest:
		case MessageId::kFriendAccept:
		case MessageId::kFriendDecline:
		case MessageId::kFriendRemove:
			write_string(w, m.name);
			break;
		case MessageId::kReady:
			w.write_u8(static_cast<uint8_t>((m.on ? kReadyOn : 0) | (m.fill ? kReadyFill : 0)));
			write_string(w, m.preset); // #1468
			break;
		case MessageId::kProfile:
		case MessageId::kSkill:
		case MessageId::kWelcome:
			write_string(w, m.name);
			write_string(w, m.text);
			break;
		case MessageId::kRefused:
			write_id(w, m.about);
			write_string(w, m.text);
			break;
		case MessageId::kLobby:
			write_view(w, m.view);
			break;
		case MessageId::kRaidStart:
			w.write_u16(m.port);
			w.write_u64(m.ticket);
			break;
		case MessageId::kRaidResult:
		case MessageId::kSkillBar:
		case MessageId::kSkills:
			write_string(w, m.text);
			break;
		case MessageId::kFriends:
			write_friends(w, m.friends);
			break;
		default: // kLeave, and the raid's ids: nothing travels
			break;
	}
	return w.data();
}

bool decode_lobby(std::span<const uint8_t> bytes, LobbyMessage &out) {
	ByteReader r(bytes);
	LobbyMessage m;
	if (!read_id(r, m.id) || !is_lobby_id(m.id)) {
		return false;
	}
	bool ok = true;
	switch (m.id) {
		case MessageId::kHello:
			ok = decode_hello(r, m.hello);
			break;
		case MessageId::kInvite:
		case MessageId::kAccept:
		case MessageId::kDecline:
		case MessageId::kInvited:
		case MessageId::kFriendRequest:
		case MessageId::kFriendAccept:
		case MessageId::kFriendDecline:
		case MessageId::kFriendRemove:
			ok = read_string(r, kMaxHelloWordBytes, m.name);
			break;
		case MessageId::kReady: {
			const uint8_t flags = r.read_u8();
			ok = flags <= (kReadyOn | kReadyFill) && read_string(r, kMaxPresetBytes, m.preset);
			m.on = (flags & kReadyOn) != 0;
			m.fill = (flags & kReadyFill) != 0;
			break;
		}
		case MessageId::kProfile:
		case MessageId::kSkill:
			ok = read_string(r, kMaxHelloWordBytes, m.name) && read_string(r, kMaxHelloWordBytes, m.text);
			break;
		case MessageId::kWelcome:
			ok = read_string(r, kMaxNameBytes, m.name) && read_string(r, kMaxTextBytes, m.text);
			break;
		case MessageId::kRefused:
			ok = read_id(r, m.about) && is_request_id(m.about) && read_string(r, kMaxTextBytes, m.text);
			break;
		case MessageId::kLobby:
			ok = read_view(r, m.view);
			break;
		case MessageId::kRaidStart:
			m.port = r.read_u16();
			m.ticket = r.read_u64();
			break;
		case MessageId::kRaidResult:
		case MessageId::kSkillBar:
		case MessageId::kSkills:
			ok = read_string(r, kMaxTextBytes, m.text);
			break;
		case MessageId::kFriends:
			ok = read_friends(r, m.friends);
			break;
		default: // kLeave
			break;
	}
	if (!ok || !r.done()) {
		return false;
	}
	out = std::move(m);
	return true;
}

bool canonical_name(std::string_view name, std::string &out) {
	if (name.size() < kMinNameBytes || name.size() > kMaxNameBytes) {
		return false;
	}
	std::string lower(name);
	for (char &c : lower) {
		if (c >= 'A' && c <= 'Z') {
			c = static_cast<char>(c - 'A' + 'a');
		}
		if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) {
			return false;
		}
	}
	out = std::move(lower);
	return true;
}

} // namespace net
