// The raid host (#677): see net/raid_host.h.
#include "net/raid_host.h"
#include "net/team_ping.h"
#include "net/mark_view.h"
#include "net/view_hash.h"
#ifndef __EMSCRIPTEN__
#include "raid_host_objectives.h"
#endif

#include "combat/command.h"
#include "combat/defs.h"
#include "combat/gadgets.h"
#include "combat/recording.h"

#include <algorithm>
#include <chrono>
#include <fstream>
#include <iterator>
#include <map>
#include <nlohmann/json.hpp>

namespace net {

namespace {

bool read_config_field(const nlohmann::json &raid, const char *key, uint32_t lo, uint32_t hi, uint32_t &out) {
	const auto it = raid.find(key);
	if (it == raid.end() || !it->is_number_unsigned() || it->get<uint64_t>() < lo || it->get<uint64_t>() > hi) {
		return false;
	}
	out = static_cast<uint32_t>(it->get<uint64_t>());
	return true;
}

constexpr uint32_t kRing = combat::kInputRing;
constexpr uint64_t kUsPerSecond = 1000000;
constexpr uint64_t kRevealCoalesceTicks = 15; // a non-urgent reveal or hide waits at most this long for its snapshot
constexpr uint64_t kCulledResyncTicks = 60;   // culled mode: every peer gets a redacted snapshot at least this often

#ifndef __EMSCRIPTEN__
bool is_world_record_visible(
		const combat::World &world, const PeerVisibility &vis, const LosCullingConfig &cfg, const WorldRecord &wr) {
	if (wr.type == combat::WCMD_DESPAWN) {
		// Every peer gets every despawn (culling hardening): the actor has already left this tick's visibility, so a
		// test against it dropped the despawn of an actor the peer could see, which then lingered on as a ghost. A
		// hidden actor's slot is empty on the peer, where the despawn changes nothing.
		return true;
	}
	if (wr.type == combat::WCMD_SPAWN) {
		if (!cfg.solo_ffa && vis.viewer_team > 0 && wr.spawn.team == vis.viewer_team) {
			return true;
		}
		const combat::State &st = world.state();
		const int32_t limit = std::min(st.actor_count, combat::kMaxActors);
		std::vector<int> observers;
		if (vis.viewer_actor >= 0 && vis.viewer_actor < limit && st.actors[vis.viewer_actor].active &&
				st.actors[vis.viewer_actor].ko == 0) {
			observers.push_back(vis.viewer_actor);
		} else {
			if (!cfg.solo_ffa && vis.viewer_team > 0) {
				for (int i = 0; i < limit; ++i) {
					if (st.actors[i].active && st.actors[i].ko == 0 && st.actors[i].team == vis.viewer_team) {
						observers.push_back(i);
					}
				}
			}
			if (observers.empty() && vis.viewer_actor >= 0 && vis.viewer_actor < limit && st.actors[vis.viewer_actor].active) {
				observers.push_back(vis.viewer_actor);
			}
		}
		if (observers.empty()) {
			return false;
		}
		const combat::Vec3 target_pt{
				wr.spawn.x, world.ground_at(wr.spawn.x, wr.spawn.z) + cfg.eye_height_m, wr.spawn.z};
		for (const FlareRevealZone &flare : cfg.flares) {
			if (flare.radius_m > 0 && (flare.team == 0 || (!cfg.solo_ffa && flare.team == vis.viewer_team))) {
				const combat::Real dx = target_pt.x - flare.x;
				const combat::Real dy = target_pt.y - flare.y;
				const combat::Real dz = target_pt.z - flare.z;
				if (dx * dx + dy * dy + dz * dz <= flare.radius_m * flare.radius_m) {
					return true;
				}
			}
		}
		for (int obs : observers) {
			const combat::ActorState &viewer = st.actors[obs];
			const combat::Real dx = target_pt.x - viewer.pos.x;
			const combat::Real dz = target_pt.z - viewer.pos.z;
			if (cfg.max_sight_m > 0 && dx * dx + dz * dz > cfg.max_sight_m * cfg.max_sight_m) {
				continue;
			}
			const combat::Vec3 from{
					viewer.pos.x, world.ground_at(viewer.pos.x, viewer.pos.z) + viewer.pos.y + cfg.eye_height_m, viewer.pos.z};
			bool blocked_by_smoke = false;
			for (const SmokeCloudZone &smoke : cfg.smokes) {
				if (segment_hits_smoke_cylinder(from, target_pt, smoke)) {
					blocked_by_smoke = true;
					break;
				}
			}
			if (blocked_by_smoke) {
				continue;
			}
			combat::Vec3 blocked{};
			if (world.line_clear(from.x, from.y, from.z, target_pt.x, target_pt.y, target_pt.z, cfg.los_ray_radius_m, blocked)) {
				return true;
			}
		}
		return false;
	}
	return false;
}

void apply_actor_visibility_linger(const combat::World &world, uint64_t confirmed, const LosCullingConfig &eff_los,
		bool has_prev, const PeerVisibility &prev_vis, uint64_t (&actor_vis_until)[combat::kMaxActors],
		PeerVisibility &vis) {
	const combat::State &st = world.state();
	const int32_t limit = std::min(st.actor_count, combat::kMaxActors);
	const combat::Real linger_r = (eff_los.hearing_radius_m > 0 ? eff_los.hearing_radius_m : combat::Real(14.0)) +
			combat::Real(6.0);
	const combat::Real linger_r2 = linger_r * linger_r;
	std::vector<int> observers;
	if (vis.viewer_actor >= 0 && vis.viewer_actor < limit && st.actors[vis.viewer_actor].active &&
			st.actors[vis.viewer_actor].ko == 0) {
		observers.push_back(vis.viewer_actor);
	} else if (!eff_los.solo_ffa && vis.viewer_team > 0) {
		for (int idx = 0; idx < limit; ++idx) {
			if (st.actors[idx].active && st.actors[idx].ko == 0 && st.actors[idx].team == vis.viewer_team) {
				observers.push_back(idx);
			}
		}
	}
	const bool fallback_viewer =
			observers.empty() && vis.viewer_actor >= 0 && vis.viewer_actor < limit && st.actors[vis.viewer_actor].active != 0;
	for (int i = 0; i < limit; ++i) {
		const combat::ActorState &a = st.actors[i];
		if (!a.active || world.hidden(i) || a.player_slot >= 0) {
			actor_vis_until[i] = 0;
			continue;
		}
		if (vis.actors.test(i)) {
			actor_vis_until[i] = confirmed + 90;
		} else if (has_prev && prev_vis.actors.test(i) && actor_vis_until[i] > confirmed) {
			bool within = observers.empty() && !fallback_viewer;
			for (int obs : observers) {
				const combat::Real dx = a.pos.x - st.actors[obs].pos.x;
				const combat::Real dz = a.pos.z - st.actors[obs].pos.z;
				if ((dx * dx + dz * dz) <= linger_r2) {
					within = true;
					break;
				}
			}
			if (fallback_viewer) {
				const combat::Real dx = a.pos.x - st.actors[vis.viewer_actor].pos.x;
				const combat::Real dz = a.pos.z - st.actors[vis.viewer_actor].pos.z;
				within = (dx * dx + dz * dz) <= linger_r2;
			}
			if (within) {
				vis.actors.set(i);
				vis.actor_reason[i] |= VIS_HEARING;
			} else {
				actor_vis_until[i] = 0;
			}
		} else if (actor_vis_until[i] <= confirmed) {
			actor_vis_until[i] = 0;
		}
	}
}

bool is_urgent_reveal(const combat::World &world, const PeerVisibility &prev, const PeerVisibility &curr) {
	const combat::State &st = world.state();
	const int32_t limit = std::min(st.actor_count, combat::kMaxActors);
	for (int w = 0; w < combat::kActorMaskWords; ++w) {
		uint32_t added = curr.actors.words[w] & ~prev.actors.words[w];
		while (added != 0) {
			const int bit = __builtin_ctz(added);
			added &= added - 1;
			const int idx = w * 32 + bit;
			if (idx < limit && (st.actors[idx].player_slot >= 0 || (curr.actor_reason[idx] & VIS_FLARE) != 0)) {
				return true;
			}
		}
	}
	for (int c = 0; c < combat::kMaxChests; ++c) {
		if (curr.chest_items_visible[c] && !prev.chest_items_visible[c]) {
			return true;
		}
	}
	for (int b = 0; b < combat::kMaxBodies; ++b) {
		if ((curr.body_visible[b] && !prev.body_visible[b]) ||
				(curr.body_items_visible[b] && !prev.body_items_visible[b])) {
			return true;
		}
	}
	for (int p = 0; p < combat::kMaxPlayers; ++p) {
		if (curr.player_held_visible[p] && !prev.player_held_visible[p]) {
			return true;
		}
	}
	for (int i = 0; i < combat::kMaxPiles; ++i) {
		if (curr.pile_visible[i] && !prev.pile_visible[i]) {
			return true;
		}
	}
	return false;
}

LosCullingConfig effective_los_config(const combat::World &world, const LosCullingConfig &base) {
	const combat::RaidState &raid = world.raid_state();
	if (raid.gadgets_ever == 0) {
		return base;
	}
	LosCullingConfig eff = base;
	for (int i = 0; i < combat::kMaxGadgets; ++i) {
		const combat::GadgetZone &g = raid.gadgets[i];
		if (g.active == 0) {
			continue;
		}
		if (g.kind == combat::GADGET_VISION_FLARE) {
			eff.flares.push_back(FlareRevealZone{g.x, g.y, g.z, g.radius, g.owner_team});
		} else if (g.kind == combat::GADGET_SMOKE_VIAL) {
			eff.smokes.push_back(SmokeCloudZone{g.x, g.y, g.z, g.radius, combat::kSmokeCylinderHeightM});
		}
	}
	return eff;
}
#endif

} // namespace

struct RaidHost::CulledSnapshotScratch {
	combat::ObjectivesState previous_objectives;
	combat::State state;
	combat::RaidState raid;
	combat::DownState down;
	combat::DropsState drops;
	combat::SearchState search;
	combat::StoreyState storeys;
	combat::BotsState bots;
	combat::ArcherState archer;
	combat::WanderState wander;
	combat::StatusState statuses;
};

bool parse_raid_config(std::string_view json_text, RaidConfig &out, std::string &error) {
	const nlohmann::json doc = nlohmann::json::parse(json_text, nullptr, false);
	const auto raid = doc.is_object() ? doc.find("raid") : doc.end();
	if (doc.is_discarded() || !doc.is_object() || raid == doc.end() || !raid->is_object()) {
		error = "net.json: no \"raid\" object";
		return false;
	}
	RaidConfig parsed;
	if (raid->size() != 4 || !read_config_field(*raid, "input_margin_ticks", 0, kRing, parsed.input_margin_ticks) ||
			!read_config_field(*raid, "late_max_ticks", 0, kRing, parsed.late_max_ticks) ||
			!read_config_field(*raid, "load_timeout_s", 1, 3600, parsed.load_timeout_s) ||
			!read_config_field(*raid, "resync_after_ticks", 1, kRing, parsed.resync_after_ticks)) {
		error = "net.json: \"raid\" needs exactly input_margin_ticks and late_max_ticks (0 to 64), load_timeout_s "
				"(1 to 3600) and resync_after_ticks (1 to 64)";
		return false;
	}
	out = parsed;
	return true;
}

bool load_raid_config(const std::string &path, RaidConfig &out, std::string &error) {
	std::ifstream file(path, std::ios::binary);
	if (!file) {
		error = "cannot read " + path;
		return false;
	}
	const std::string text((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
	return parse_raid_config(text, out, error);
}

bool load_raid_world(combat::World &world, const combat::PoseTexts &texts, std::string_view level, uint32_t seed,
		std::string &err) {
	if (!combat::load_pose_texts(world, texts, err)) {
		return false;
	}
	if (!combat::load_level(world, level, err)) {
		err = "level: " + err;
		return false;
	}
	if (!world.ensure_linked(err)) {
		return false;
	}
	world.set_seed(seed);
	return true;
}

// The level's rooms, tunnels apart, farthest from the player start first (#1019).
std::vector<const combat::RoomDef *> far_rooms(const combat::World &world) {
	const combat::ArenaDef &arena = world.data().arena;
	std::vector<std::pair<combat::Real, const combat::RoomDef *>> far;
	for (const combat::RoomDef &room : arena.rooms) {
		if (room.role != combat::RoomRole::Tunnel) {
			const combat::Real dx = (room.min_x + room.max_x) / 2 - arena.start_x;
			const combat::Real dz = (room.min_z + room.max_z) / 2 - arena.start_z;
			far.emplace_back(dx * dx + dz * dz, &room);
		}
	}
	std::stable_sort(far.begin(), far.end(), [](const auto &a, const auto &b) { return a.first > b.first; });
	std::vector<const combat::RoomDef *> out;
	for (const auto &[d, room] : far) {
		out.push_back(room);
	}
	return out;
}

// A bot spawned in `room`: the room's centre, then rings kBotStepM apart, 8 points each, out to its smaller half
// side; the first point the world takes (clear of rock) with no actor within kBotGapM. -1 when none is.
int spawn_in_room(combat::World &world, const RosterPlayer &p, const combat::RoomDef &room) {
	constexpr combat::Real kBotStepM = 1.5;
	constexpr combat::Real kBotGapM = 1;
	constexpr combat::Real kDiagonal = combat::Real(0.70710678);
	constexpr combat::Real kDirections[8][2] = {{1, 0}, {kDiagonal, kDiagonal}, {0, 1}, {-kDiagonal, kDiagonal}, {-1, 0},
			{-kDiagonal, -kDiagonal}, {0, -1}, {kDiagonal, -kDiagonal}};
	const combat::Real cx = (room.min_x + room.max_x) / 2;
	const combat::Real cz = (room.min_z + room.max_z) / 2;
	const combat::Real reach = std::min(room.max_x - room.min_x, room.max_z - room.min_z) / 2;
	const auto try_at = [&](combat::Real x, combat::Real z) {
		const combat::State &s = world.state();
		for (int a = 0; a < s.actor_count; ++a) {
			const combat::Real dx = s.actors[a].pos.x - x;
			const combat::Real dz = s.actors[a].pos.z - z;
			if (s.actors[a].active && dx * dx + dz * dz < kBotGapM * kBotGapM) {
				return -1;
			}
		}
		return world.spawn(p.kind, p.team, p.loadout, combat::SpawnSpot{x, z, 0});
	};
	int id = try_at(cx, cz);
	for (combat::Real r = kBotStepM; id < 0 && r <= reach; r += kBotStepM) {
		for (size_t d = 0; d < 8 && id < 0; ++d) {
			id = try_at(cx + kDirections[d][0] * r, cz + kDirections[d][1] * r);
		}
	}
	return id;
}

std::string raid_xp_floor(const Roster &roster) {
	return roster.floor.empty() ? "raid" : roster.floor;
}

bool start_raid_world(combat::World &world, const Roster &roster, std::string &err) {
	if (!load_raid_world(world, roster.texts, roster.level, roster.seed, err)) {
		return false;
	}
	// #1864: before any spawn, where a replay script's "xp_floor" sets it, so the recording replays to its checksums.
	if (world.progression_data().loaded && !world.set_xp_floor(raid_xp_floor(roster), err)) {
		return false;
	}
	const std::vector<const combat::RoomDef *> rooms = far_rooms(world);
	std::map<int32_t, size_t> bot_teams; // a bot team's rank, in roster order
	for (size_t i = 0; i < roster.players.size(); ++i) {
		const RosterPlayer &p = roster.players[i];
		if (p.team < 1 || p.team > combat::kMaxSquad) {
			err = "player " + p.name + ": team " + std::to_string(p.team) + " is not 1 to 5";
			return false;
		}
		const bool placed = p.bot >= 0 && !p.spot && !rooms.empty();
		const size_t rank = placed ? bot_teams.emplace(p.team, bot_teams.size()).first->second : 0;
		const int id = placed ? spawn_in_room(world, p, *rooms[rank % rooms.size()])
							  : world.spawn(p.kind, p.team, p.loadout, p.spot);
		if (id != static_cast<int>(i)) {
			err = "player " + p.name + ": " + world.last_error();
			return false;
		}
		if (p.bot >= 0 && !world.set_bot(static_cast<int>(i), p.bot)) {
			err = "player " + p.name + ": bot level " + std::to_string(p.bot) + " refused (no bots block?)";
			return false;
		}
		if (p.bot >= 0 && p.kit && !world.give_bot_kit(static_cast<int>(i))) {
			err = "player " + p.name + ": " + world.last_error();
			return false;
		}
	}
	if (world.spawn_level() < 0) {
		err = "spawn_level: " + world.last_error();
		return false;
	}
	return true;
}

RaidHost::RaidHost(Transport &transport, RaidConfig config) :
		transport_(transport), config_(config) {}

RaidHost::~RaidHost() = default;

bool RaidHost::start(const Roster &roster, std::string &err) {
	if (world_) {
		err = "the raid has started";
		return false;
	}
	auto world = std::make_unique<combat::World>();
	if (!start_raid_world(*world, roster, err)) {
		return false;
	}
	if (!world->raid_data().ready || !world->raid_data().level.has_raid) {
		err = "the level has no \"raid\" block: nobody could leave, and the raid would never end";
		return false;
	}
	std::set<uint64_t> tickets;
	for (const RosterPlayer &p : roster.players) {
		if (p.ticket == 0 || !tickets.insert(p.ticket).second) {
			err = "player " + p.name + ": a ticket of 0 or one another player has";
			return false;
		}
	}
	std::map<uint64_t, std::vector<WorldRecord>> director;
	for (const combat::ScriptWorldEntry &e : roster.director) {
		WorldRecord r;
		if (e.tick == 0 || !make_world_record(*world, e.tick, e.cmd, r)) {
			err = "director: the command at tick " + std::to_string(e.tick) + " cannot be recorded";
			return false;
		}
		director[e.tick].push_back(r);
	}
	roster_ = roster;
	for (size_t i = 0; i < roster_.players.size(); ++i) { // where start_raid_world stood a bot: the recording's spot
		RosterPlayer &p = roster_.players[i];
		if (p.bot >= 0 && !p.spot) {
			const combat::ActorState &a = world->state().actors[i];
			p.spot = combat::SpawnSpot{a.pos.x, a.pos.z, 0};
		}
	}
#ifndef __EMSCRIPTEN__
	world->set_bots_external(config_.los_culling); // culled: the bots' brains run here only (push_bot_inputs)
#endif
	world_ = std::move(world);
	openings_ = {};
	director_ = std::move(director);
	ticket_used_.assign(roster.players.size(), false);
	runs_.assign(roster.players.size(), Run{});
	for (size_t i = 0; i < runs_.size(); ++i) {
		runs_[i].slot = world_->state().actors[i].player_slot;
	}
	created_us_ = transport_.clock().now_us();
	recording_.assign(1, TickLog{});
	recording_[0].hash = state_hash(*world_);
	return true;
}

void RaidHost::tick() {
	std::vector<NetEvent> events;
	transport_.poll(events);
	const int64_t now_us = transport_.clock().now_us();
	for (const NetEvent &e : events) {
		on_event(e, now_us);
	}
	if (!world_) {
		return;
	}
	let_go(now_us);
	if (ended_) {
		return;
	}
	if (!stepping()) {
		for (auto &[id, peer] : peers_) { // no tick paces them yet: take everything, so none waits for the start
			while (peer.player >= 0 && !peer.inputs.empty()) {
				take_inputs(peer);
			}
		}
		if (!start_due()) {
			return;
		}
		start_us_ = now_us;
		start_tick_ = world_->tick(); // a straggler's actor stands until it joins or the raid ends (#1536)
	}
	drop_silent(now_us);
	for (int i = 0; i < kMaxStepsPerCall && !ended_; ++i) {
		const uint64_t n = world_->tick() + 1 - start_tick_;
		if (start_us_ + static_cast<int64_t>(n * kUsPerSecond / combat::kTickRate) > now_us) {
			break;
		}
		step_one();
	}
}

void RaidHost::on_event(const NetEvent &event, int64_t now_us) {
	if (event.kind == NetEvent::Kind::kConnected) {
		Peer peer;
		peer.heard_us = now_us;
		peers_.emplace(event.peer, peer);
		return;
	}
	const auto it = peers_.find(event.peer);
	if (event.kind == NetEvent::Kind::kDisconnected) {
		if (it != peers_.end()) {
			if (it->second.player >= 0) {
				drop(it->second.player);
			}
			note_watch_end(it->second);
			peers_.erase(it);
		}
		return;
	}
	if (it == peers_.end()) {
		++counters_.bad_packets;
		return;
	}
	it->second.heard_us = now_us;
	on_packet(event.peer, it->second, event);
}

void RaidHost::on_packet(PeerId id, Peer &peer, const NetEvent &event) {
	ByteReader r(event.bytes);
	MessageId msg = MessageId::kHello;
	if (!read_id(r, msg)) {
		++counters_.bad_packets;
		return;
	}
	if (event.channel == kChannelUnreliable) {
		if (msg != MessageId::kInputs || peer.player < 0) {
			++counters_.bad_packets;
		} else {
			if (peer.inputs.size() >= kMaxQueuedInputs) { // the newest packet resends what the oldest held
				peer.inputs.pop_front();
				++counters_.queue_full;
			}
			peer.inputs.push_back(event.bytes);
		}
		return;
	}
	if (msg == MessageId::kJoin) {
		on_join(id, peer, r);
	} else if (msg == MessageId::kLoaded && peer.player >= 0 && r.done()) {
		peer.loaded = true;
		transport_.set_timeout_ms(id, kPeerTimeoutMs); // loading is over: silence counts again (#881)
	} else if (msg == MessageId::kQuit && peer.player >= 0 && r.done()) {
		quit(peer.player);
	} else if (msg == MessageId::kSnapshotRequest && peer.player >= 0 && r.done()) {
		// One a resync window: a request while the last snapshot may still be on its way is not answered again.
		if (peer.snapshot_tick < 0 ||
				world_->tick() >= static_cast<uint64_t>(peer.snapshot_tick) + config_.resync_after_ticks) {
			send_snapshot(id, peer);
		}
	} else if (msg == MessageId::kTeamPing && peer.player >= 0) {
		on_team_ping(peer, r, peer.heard_us);
	} else {
		++counters_.bad_packets;
	}
}

// Playtest item 9: relays a map ping to the sender's living or spectating teammates; presentation only, so nothing
// here touches the world. Free-for-all raids have no teammates, and pings closer together than kTeamPingMinGapUs drop.
void RaidHost::on_team_ping(Peer &peer, ByteReader &r, int64_t now_us) {
	TeamPing ping;
	if (!decode_team_ping_request(r, ping)) {
		++counters_.bad_packets;
		return;
	}
	if (los_config_.solo_ffa || (peer.team_ping_us >= 0 && now_us - peer.team_ping_us < kTeamPingMinGapUs)) {
		return;
	}
	peer.team_ping_us = now_us;
	const size_t sender = static_cast<size_t>(peer.player);
	if (sender >= roster_.players.size()) {
		return;
	}
	ping.actor = static_cast<int32_t>(sender);
	ByteWriter w;
	if (!encode_team_ping_relay(ping, w)) {
		return;
	}
	const int32_t team = roster_.players[sender].team;
	for (auto &[other_id, other] : peers_) {
		if (other.player < 0 || other.player == peer.player || other.close_us >= 0) {
			continue;
		}
		const size_t p = static_cast<size_t>(other.player);
		if (p < roster_.players.size() && roster_.players[p].team == team) {
			transport_.send(other_id, kChannelReliable, w.data());
		}
	}
	++counters_.team_pings;
	note(RaidNote::Kind::kPing, peer.player, ping.x_dm, ping.z_dm);
}

void RaidHost::on_join(PeerId id, Peer &peer, ByteReader &r) {
	uint64_t ticket = 0;
	if (peer.player >= 0 || !decode_join(r, ticket)) {
		++counters_.bad_packets;
		return;
	}
	if (!world_) { // not started: the client tries again
		transport_.disconnect(id);
		return;
	}
	const auto &players = roster_.players;
	const auto it = std::find_if(
			players.begin(), players.end(), [ticket](const RosterPlayer &p) { return p.ticket == ticket; });
	const size_t player = static_cast<size_t>(it - players.begin());
	if (it == players.end() || ticket_used_[player] || it->bot >= 0) { // a bot's actor is its brain's (#1019)
		++counters_.refused_tickets;
		transport_.disconnect(id);
		return;
	}
	if (runs_[player].done) {
		send_late_result(id, peer, player);
		return;
	}
	RaidHello hello;
	hello.actor = static_cast<int32_t>(player);
	hello.player_slot = world_->state().actors[player].player_slot;
	hello.seed = roster_.seed;
	hello.level = roster_.level;
	hello.floor = roster_.floor; // #1479: which floor the client draws
	for (size_t i = 0; i < players.size(); ++i) { // actor i is roster player i (start_raid_world)
		// The run's slot, not the actor's: a player who quit has left the world, and its actor holds none (#1536).
		hello.players.push_back(RaidPlayer{static_cast<int32_t>(i), runs_[i].slot, players[i].team, players[i].name});
	}
	ByteWriter w;
	if (!encode_raid_hello(hello, w)) {
		transport_.disconnect(id);
		return;
	}
	ticket_used_[player] = true;
	transport_.set_timeout_ms(id, kLoadingTimeoutMs); // the client builds the floor now (#890)
	if (runs_[player].joined) {
		replace_peer(id, player); // may drop the peer that still holds it: the drop line comes first
		note(RaidNote::Kind::kRejoin, static_cast<int>(player));
	}
	runs_[player].joined = true; // a quit already asked for stands (#1536): leaving is never undone
	peer.player = static_cast<int>(player);
	peer.base = world_->tick();
	if (first_join_us_ < 0) {
		first_join_us_ = transport_.clock().now_us();
	}
	transport_.send(id, kChannelReliable, w.data());
	send_snapshot(id, peer);
}

bool RaidHost::reissue(std::string_view name, uint64_t ticket, std::string &err) {
	const auto &players = roster_.players;
	const auto it = std::find_if(players.begin(), players.end(), [name](const RosterPlayer &p) { return p.name == name; });
	if (!world_ || it == players.end() || ticket == 0) {
		err = "no player " + std::string(name) + " in a started raid, or a ticket of 0";
		return false;
	}
	const size_t player = static_cast<size_t>(it - players.begin());
	for (size_t p = 0; p < players.size(); ++p) {
		if (p != player && players[p].ticket == ticket) {
			err = "the ticket is player " + players[p].name + "'s";
			return false;
		}
	}
	roster_.players[player].ticket = ticket;
	ticket_used_[player] = false;
	return true;
}

// #689: a join for a player whose result is out gets that result, not the raid, and is let go like a result's peer.
void RaidHost::send_late_result(PeerId id, Peer &peer, size_t player) {
	ticket_used_[player] = true;
	ByteWriter w;
	if (encode_raid_result(runs_[player].result, w)) {
		transport_.send(id, kChannelReliable, w.data());
	}
	const int64_t close_us = transport_.clock().now_us() + (ended_ ? 0 : kResultLingerUs); // after the end: at once
	peer.close_us = peer.close_us >= 0 ? std::min(peer.close_us, close_us) : close_us;
	++counters_.late_results;
}

// #689: the player is back on peer `id`. A peer that still holds it is let go as a dropped one would be (its release
// placed, its records not stepped yet forgotten): the new client sends its own from the snapshot on.
void RaidHost::replace_peer(PeerId id, size_t player) {
	bool held = false;
	for (auto it = peers_.begin(); it != peers_.end();) {
		if (it->first != id && it->second.player == static_cast<int>(player)) {
			transport_.disconnect(it->first);
			note_watch_end(it->second);
			it = peers_.erase(it);
			held = true;
		} else {
			++it;
		}
	}
	if (held) {
		drop(static_cast<int>(player));
	}
	++counters_.rejoins;
}

void RaidHost::take_inputs(Peer &peer) {
	const uint64_t stepped = world_->tick();
	for (size_t n = 0; n < kPacketsPerTick && !peer.inputs.empty(); ++n) {
		const std::vector<uint8_t> bytes = std::move(peer.inputs.front());
		peer.inputs.pop_front();
		ByteReader r(bytes);
		MessageId msg = MessageId::kHello;
		InputsPacket packet;
		if (!read_id(r, msg) || !decode_inputs_packet(r, packet)) {
			++counters_.bad_packets;
			continue;
		}
		peer.base = std::max(peer.base, std::min(packet.ack, stepped));
		const Run &run = runs_[static_cast<size_t>(peer.player)];
		if (run.done || run.quit_tick != 0) { // a watcher (#927), or a player quitting (#1536): its ack is all it says
			continue;
		}
		std::optional<uint64_t> newest;
		for (const InputRecord &record : packet.records) {
			if (take_record(peer, record)) {
				newest = std::max(newest.value_or(0), record.tick);
			}
		}
		if (newest) {
			const int64_t margin = static_cast<int64_t>(*newest) - static_cast<int64_t>(stepped);
			peer.margins.emplace_back(stepped, static_cast<int32_t>(margin)); // in [-kMaxRecordTicks, kInputRing]
		}
	}
}

bool RaidHost::take_record(Peer &peer, InputRecord record) {
	const uint64_t stepped = world_->tick();
	record.require_attack_order();
	if (record.actor != peer.player) {
		++counters_.foreign;
		return false;
	}
	if (record.tick > stepped + kRing) {
		++counters_.too_early;
		return false;
	}
	if (record.tick + kMaxRecordTicks <= stepped) { // too old to tell from a copy of one already taken
		++counters_.late_dropped;
		++peer.late;
		++peer.dropped;
		return false;
	}
	if (!peer.received.insert(record.tick).second) {
		++counters_.duplicates;
		return false;
	}
	while (*peer.received.begin() + kMaxRecordTicks <= stepped) {
		peer.received.erase(peer.received.begin());
	}
	if (record.tick > stepped) {
		place(record.tick, record, true);
		return true;
	}
	if (stepped + 1 - record.tick > config_.late_max_ticks) {
		record.commands = 0;
		record.order = OrderInput{record.order.enabled};
		record.has_raid_action = false;
		record.raid_action = combat::RaidAction{};
		++counters_.late_dropped;
		++peer.dropped;
	} else {
		++counters_.late_kept;
	}
	++peer.late;
	record.tick = stepped + 1;
	place(record.tick, record, false);
	return true;
}

void RaidHost::place(uint64_t tick, const InputRecord &record, bool own) {
	auto &slots = early_[tick];
	const auto it = slots.find(record.actor);
	if (it == slots.end()) {
		slots.emplace(record.actor, Slot{record, own});
		return;
	}
	// The record stamped for this tick keeps its move; a late one adds its commands, and its raid action when the
	// other has none. (Two records stamped for one tick never meet: the second is a duplicate.)
	Slot &slot = it->second;
	const bool replace = own && !slot.own;
	InputRecord merged = replace ? record : slot.record;
	const InputRecord &other = replace ? slot.record : record;
	merged.order = merged_order(merged.order, merged.commands, other.order, other.commands);
	merged.commands |= other.commands;
	merged.require_attack_order();
	if (!merged.has_raid_action && other.has_raid_action) {
		merged.has_raid_action = true;
		merged.raid_action = other.raid_action;
	}
	merged.tick = tick;
	slot = Slot{merged, slot.own || own};
}

bool RaidHost::start_due() const {
	size_t loaded = 0;
	bool building_floor = false;
	for (const auto &[id, peer] : peers_) {
		if (peer.player >= 0 && peer.close_us < 0) {
			loaded += peer.loaded ? 1 : 0;
			building_floor |= !peer.loaded;
		}
	}
	for (const RosterPlayer &p : roster_.players) { // a bot has no floor to build (#1019)
		loaded += p.bot >= 0 ? 1 : 0;
	}
	if (loaded == roster_.players.size()) {
		return true;
	}
	int64_t timeout_us = static_cast<int64_t>(config_.load_timeout_s) * static_cast<int64_t>(kUsPerSecond);
	if (building_floor) { // A ticketed player cannot control its actor until the client has built the floor.
		timeout_us = std::max(timeout_us, int64_t{kLoadingTimeoutMs} * 1000);
	}
	const int64_t from_us = first_join_us_ >= 0 ? first_join_us_ : created_us_; // nobody joined: from the start
	return transport_.clock().now_us() - from_us >= timeout_us;
}

void RaidHost::step_one() {
	using Steady = std::chrono::steady_clock;
	const Steady::time_point began = timing_ ? Steady::now() : Steady::time_point{};
	const uint64_t t = world_->tick() + 1;
	for (auto &[id, peer] : peers_) {
		if (peer.player >= 0) {
			take_inputs(peer);
		}
	}
	TickLog log;
	std::vector<size_t> applied; // the world records the world took, in its apply order
	if (const auto d = director_.find(t); d != director_.end()) {
		for (const WorldRecord &r : d->second) {
			if (apply(*world_, r)) {
				applied.push_back(log.world.size());
			} else {
				++counters_.not_applied;
			}
			log.world.push_back(r);
		}
		director_.erase(d);
	}
	push_quits(t, log, applied);
	if (const auto e = early_.find(t); e != early_.end()) {
		for (const auto &[actor, slot] : e->second) { // by actor: the order every client applies them in
			counters_.not_applied += apply(*world_, slot.record) ? 0 : 1;
			log.inputs.push_back(slot.record);
			if (static_cast<size_t>(actor) < runs_.size()) {
				runs_[static_cast<size_t>(actor)].last = slot.record;
				runs_[static_cast<size_t>(actor)].moved = true;
			}
		}
		early_.erase(e);
	}
	if (world_->bots_external()) {
		push_bot_inputs(log);
	}
	world_->step();
	// Each spawn's record names the slot and generation it got here: a culled peer's world cannot work them out.
	for (const combat::World::SpawnPlacement &pl : world_->spawn_placements()) {
		if (pl.index >= 0 && static_cast<size_t>(pl.index) < applied.size()) {
			WorldRecord &r = log.world[applied[static_cast<size_t>(pl.index)]];
			if (r.type == combat::WCMD_SPAWN) {
				r.spawn.slot = pl.slot;
				r.spawn.generation = pl.generation;
			}
		}
	}
	// Outcomes are read from the raid state (send_results), not from events; the counter only counts them (#1902).
	openings_.observe(*world_, world_->events());
	counter_.observe(*world_, world_->drain_events());
	const Steady::time_point stepped = timing_ ? Steady::now() : Steady::time_point{};
	log.hash = state_hash(*world_);
	const Steady::time_point hashed = timing_ ? Steady::now() : Steady::time_point{};
	recording_.push_back(std::move(log));
	send_results();
	send_ticks();
	if (timing_) {
		const auto ns = [](Steady::duration d) { return std::chrono::duration_cast<std::chrono::nanoseconds>(d).count(); };
		step_costs_.push_back(StepCost{ns(stepped - began), ns(hashed - stepped), ns(Steady::now() - hashed)});
	}
	const bool all_out = std::all_of(runs_.begin(), runs_.end(), [](const Run &r) { return r.done; });
	if (world_->raid_state().raid_over != 0 || all_out) {
		end();
	}
}

std::vector<StepCost> RaidHost::take_step_costs() {
	std::vector<StepCost> out;
	out.swap(step_costs_);
	return out;
}

void RaidHost::send_ticks() {
	const uint64_t confirmed = world_->tick();
#ifndef __EMSCRIPTEN__
	bool objectives_changed = false;
	if (config_.los_culling && cull_scratch_ && active_objectives(*world_)) {
		auto &previous = cull_scratch_->previous_objectives;
		objectives_changed = detail::objective_transition(previous, world_->objectives_state());
		previous = world_->objectives_state();
	}
#endif
	std::vector<InputRecord> early;
	for (const auto &[tick, slots] : early_) {
		for (const auto &[actor, slot] : slots) {
			early.push_back(slot.record);
		}
	}
	for (auto &[id, peer] : peers_) {
		if (peer.player < 0) {
			continue;
		}
		while (!peer.margins.empty() && peer.margins.front().first + kMarginWindowTicks <= confirmed) {
			peer.margins.pop_front();
		}
#ifndef __EMSCRIPTEN__
		PeerVisibility vis;
		bool use_culling = config_.los_culling;
		const LosCullingConfig eff_los = use_culling ? effective_los_config(*world_, los_config_) : LosCullingConfig{};
		// Absolute expiry makes an unchanged mark cost no packets between hits.
		if (peer.close_us < 0) {
			const auto marks = combat::mark_view_for(*world_, peer.player, los_config_.solo_ffa,
					[&](int viewer, int target) {
						return !use_culling || mark_visible(*world_, viewer, target, eff_los);
					}, &openings_);
			if (marks != peer.marks) {
				ByteWriter message;
				if (encode_mark_view(confirmed, marks, message) &&
						transport_.send(id, kChannelReliable, message.data())) {
					peer.marks = marks;
				}
			}
		}
		if (use_culling) {
			const int viewer_team = roster_.players[static_cast<size_t>(peer.player)].team;
			compute_peer_visibility(*world_, peer.player, eff_los, vis, viewer_team);
			apply_actor_visibility_linger(*world_, confirmed, eff_los, peer.has_visibility, peer.last_visibility,
					peer.actor_vis_until, vis);
			const bool has_new = !peer.has_visibility || visibility_has_new_reveals(peer.last_visibility, vis);
			const bool has_lost = peer.has_visibility && visibility_has_actor_losses(peer.last_visibility, vis);
			if (has_new || has_lost) {
				peer.view_change_pending = true; // until a snapshot carries it, even past the coalesce window
			}
			const bool urgent = !peer.has_visibility || (has_new && is_urgent_reveal(*world_, peer.last_visibility, vis));
			const bool seam_phase_changed = peer.has_seam_phase && [&] {
				const combat::RaidState &rs = world_->raid_state();
				for (int s = 0; s < combat::kSeams; ++s) {
					if (static_cast<uint8_t>(rs.seams[s].phase) != peer.last_seam_phase[static_cast<size_t>(s)]) {
						return true;
					}
				}
				return false;
			}();
			const bool coalesced_due = peer.view_change_pending &&
					(peer.last_reveal_snap_tick == 0 || confirmed >= peer.last_reveal_snap_tick + kRevealCoalesceTicks);
			// The hash is off in culled mode, so this cadence is what bounds any drift (desync review C4).
			const bool cadence_due = peer.snapshot_tick < 0 ||
					confirmed >= static_cast<uint64_t>(peer.snapshot_tick) + kCulledResyncTicks;
			if (urgent || seam_phase_changed || objectives_changed || coalesced_due || cadence_due ||
					confirmed - peer.base > config_.resync_after_ticks) {
				if (peer.view_change_pending && peer.has_visibility) {
					++counters_.reveal_snapshots;
					peer.last_reveal_snap_tick = confirmed;
				}
				send_snapshot(id, peer, &vis);
			} else {
				peer.last_visibility = vis;
				peer.has_visibility = true;
			}
		} else if (confirmed - peer.base > config_.resync_after_ticks) {
			send_snapshot(id, peer);
		}
#else
		const bool use_culling = false;
		if (confirmed - peer.base > config_.resync_after_ticks) {
			send_snapshot(id, peer);
		}
#endif
		TickPacket p;
		p.confirmed_through = confirmed;
		p.base = peer.base;
		p.culled_view = use_culling;
#ifndef __EMSCRIPTEN__
		// Culled, the view hash over what the peer sees; none while its view changes, as the peer's world has yet
		// to hear of it (the snapshot that carries it is pending).
		p.hash = !use_culling ? static_cast<uint32_t>(recording_.back().hash)
				: peer.view_change_pending ? 0u
										  : view_hash(world_->state(), &vis.actors);
		counters_.view_hashes += use_culling && p.hash != 0 ? 1 : 0;
#else
		p.hash = static_cast<uint32_t>(recording_.back().hash);
#endif
		const bool watcher_done = runs_[static_cast<size_t>(peer.player)].done;
		p.margin = watcher_done ? static_cast<int32_t>(config_.input_margin_ticks) : margin(peer);
		p.late_inputs = peer.late;
		p.dropped_inputs = peer.dropped;
		for (uint64_t t = peer.base + 1; t <= confirmed; ++t) {
			const TickLog &log = recording_[t];
#ifndef __EMSCRIPTEN__
			if (use_culling) {
				for (const WorldRecord &wr : log.world) {
					if (is_world_record_visible(*world_, vis, eff_los, wr)) {
						p.world.push_back(wr);
					}
				}
				for (const InputRecord &rec : log.inputs) {
					if (rec.actor == peer.player ||
							(rec.actor >= 0 && rec.actor < combat::kMaxActors && vis.actors.test(rec.actor))) {
						p.records.push_back(rec);
					} else {
						++counters_.culled_records;
					}
				}
			} else {
				p.world.insert(p.world.end(), log.world.begin(), log.world.end());
				p.records.insert(p.records.end(), log.inputs.begin(), log.inputs.end());
			}
#else
			p.world.insert(p.world.end(), log.world.begin(), log.world.end());
			p.records.insert(p.records.end(), log.inputs.begin(), log.inputs.end());
#endif
		}
#ifndef __EMSCRIPTEN__
		if (use_culling) {
			for (const InputRecord &rec : early) {
				if (rec.actor == peer.player ||
						(rec.actor >= 0 && rec.actor < combat::kMaxActors && vis.actors.test(rec.actor))) {
					p.early.push_back(rec);
				} else {
					++counters_.culled_records;
				}
			}
		} else {
			p.early = early;
		}
#else
		p.early = early;
#endif
		ByteWriter w;
		if (encode_tick(p, w) && transport_.send(id, kChannelUnreliable, w.data())) {
			++counters_.tick_packets;
			counters_.tick_bytes += w.size();
		} else {
			++counters_.unsent_ticks;
		}
	}
}

void RaidHost::send_snapshot(PeerId id, Peer &peer, const PeerVisibility *precomputed_vis) {
	ByteWriter w;
	PeerVisibility sent_vis;
	bool culled = false;
	write_id(w, MessageId::kSnapshot);
#ifndef __EMSCRIPTEN__
	if (config_.los_culling) {
		const LosCullingConfig eff_los = effective_los_config(*world_, los_config_);
		PeerVisibility vis;
		if (precomputed_vis != nullptr) {
			vis = *precomputed_vis;
		} else {
			const int viewer_team = roster_.players[static_cast<size_t>(peer.player)].team;
			compute_peer_visibility(*world_, peer.player, eff_los, vis, viewer_team);
		}
		if (!cull_scratch_) {
			cull_scratch_ = std::make_unique<CulledSnapshotScratch>();
		}
		CulledSnapshotScratch &sc = *cull_scratch_;
		sc.state = world_->state();
		sc.raid = world_->raid_state();
		sc.down = world_->down_state();
		sc.drops = world_->drops_state();
		sc.search = world_->search_state();
		const combat::StoreyState *st_ptr = active_storeys(*world_);
		const combat::BotsState *bt_ptr = &world_->bots_state();
		const combat::ArcherState *ar_ptr = &world_->archer_state();
		const combat::WanderState *wa_ptr = &world_->wander_state();
		const combat::StatusState *su_ptr = active_statuses(*world_);
		if (st_ptr) {
			sc.storeys = *st_ptr;
		}
		if (bt_ptr) {
			sc.bots = *bt_ptr;
		}
		if (ar_ptr) {
			sc.archer = *ar_ptr;
		}
		if (wa_ptr) {
			sc.wander = *wa_ptr;
		}
		if (su_ptr) {
			sc.statuses = *su_ptr;
		}
		redact_snapshot_for_peer(*world_, vis, eff_los, sc.state, sc.raid, sc.down, sc.drops, sc.search,
				st_ptr ? &sc.storeys : nullptr, bt_ptr ? &sc.bots : nullptr, ar_ptr ? &sc.archer : nullptr,
				wa_ptr ? &sc.wander : nullptr, su_ptr ? &sc.statuses : nullptr);
		const auto *objectives = active_objectives(*world_);
		combat::ObjectivesState redacted;
		if (objectives) {
			redacted = detail::peer_objectives(*objectives, world_->state(), vis);
		}
		encode_snapshot(sc.state, sc.raid, sc.down, sc.drops, sc.search, w,
				st_ptr ? &sc.storeys : nullptr, objectives ? &redacted : nullptr, active_skill_bar(*world_),
				bt_ptr ? &sc.bots : nullptr, ar_ptr ? &sc.archer : nullptr, wa_ptr ? &sc.wander : nullptr,
				active_passives(*world_), su_ptr ? &sc.statuses : nullptr);
		sent_vis = vis;
		culled = true;
	} else {
		encode_snapshot(world_->state(), world_->raid_state(), world_->down_state(), world_->drops_state(),
				world_->search_state(), w, active_storeys(*world_), active_objectives(*world_), active_skill_bar(*world_),
				&world_->bots_state(), &world_->archer_state(), &world_->wander_state(), active_passives(*world_), active_statuses(*world_));
	}
#else
	(void)precomputed_vis;
	encode_snapshot(world_->state(), world_->raid_state(), world_->down_state(), world_->drops_state(),
			world_->search_state(), w, active_storeys(*world_), active_objectives(*world_), active_skill_bar(*world_),
			&world_->bots_state(), &world_->archer_state(), &world_->wander_state(), active_passives(*world_), active_statuses(*world_));
#endif
	if (transport_.send(id, kChannelReliable, w.data())) {
		++counters_.snapshots;
		counters_.snapshot_bytes += w.size();
		peer.base = std::max(peer.base, world_->tick());
		peer.snapshot_tick = static_cast<int64_t>(world_->tick());
		const combat::RaidState &rs = world_->raid_state();
		for (int s = 0; s < combat::kSeams; ++s) {
			peer.last_seam_phase[static_cast<size_t>(s)] = static_cast<uint8_t>(rs.seams[s].phase);
		}
		peer.has_seam_phase = true;
		if (culled) { // only what reached the peer counts as seen (desync review C1)
			peer.last_visibility = sent_vis;
			peer.has_visibility = true;
			peer.view_change_pending = false;
		}
	}
}

int32_t RaidHost::margin(const Peer &peer) const {
	const auto least = std::min_element(peer.margins.begin(), peer.margins.end(),
			[](const auto &a, const auto &b) { return a.second < b.second; });
	return least == peer.margins.end() ? 0 : least->second; // within +-kMaxRecordTicks: take_record's window
}

// ---------------------------------------------------------------------------
// The raid process (#681): results, drops, the end.

std::vector<RaidFact> RaidHost::take_facts() {
	std::vector<RaidFact> out;
	out.swap(facts_);
	return out;
}

std::vector<RaidNote> RaidHost::take_notes() {
	std::vector<RaidNote> out;
	out.swap(notes_);
	return out;
}

void RaidHost::note(RaidNote::Kind kind, int player, int32_t x_dm, int32_t z_dm) {
	if (player < 0 || static_cast<size_t>(player) >= roster_.players.size()) {
		return;
	}
	const RosterPlayer &p = roster_.players[static_cast<size_t>(player)];
	notes_.push_back(RaidNote{kind, world_ ? world_->tick() : 0, player, p.name, p.team, x_dm, z_dm});
}

void RaidHost::note_watch_end(const Peer &peer) {
	if (peer.watching) {
		note(RaidNote::Kind::kWatchEnd, peer.player);
	}
}

// #1536: a dropped player stands until it rejoins or the raid ends; no quit is recorded for it.
void RaidHost::drop(int player) {
	const Run &run = runs_[static_cast<size_t>(player)];
	if (run.done || run.quit_tick != 0) { // a quitting player's despawn is its last word
		return;
	}
	note(RaidNote::Kind::kDrop, player);
	const uint64_t t = world_->tick() + 1;
	forget_early(player); // the release is its last record
	if (!run.moved) {
		return;
	}
	InputRecord release = run.last;
	release.tick = t;
	release.move_x = 0;
	release.move_z = 0;
	release.commands = kReleaseCommands;
	release.order = OrderInput{run.last.order.enabled}; // stand without reissuing the previous target or cast
	release.has_raid_action = false;
	release.raid_action = combat::RaidAction{};
	place(t, release, true);
}

// #1536: the player leaves on purpose. Its despawn is recorded on the next tick the host steps (the player dies and
// leaves a body, so the lobby gets died and never reissues a ticket); its records from now on are not taken.
void RaidHost::quit(int player) {
	Run &run = runs_[static_cast<size_t>(player)];
	if (run.done || run.quit_tick != 0) {
		return;
	}
	run.quit_tick = world_->tick() + 1;
	forget_early(player);
	++counters_.quits;
}

void RaidHost::forget_early(int player) {
	// Records not stepped yet, never confirmed by a tick packet: once its actor has left, its slot may hold another.
	for (auto &[tick, slots] : early_) {
		slots.erase(player);
	}
}

void RaidHost::drop_silent(int64_t now_us) {
	for (auto it = peers_.begin(); it != peers_.end();) {
		const Peer &peer = it->second;
		// Loading the level is not silence: it counts from the peer's loaded (its last packet) or the start.
		const int64_t since_us = std::max(peer.heard_us, start_us_);
		if (peer.player < 0 || !peer.loaded || peer.close_us >= 0 || now_us - since_us < kDropAfterUs) {
			++it;
			continue;
		}
		drop(peer.player);
		note_watch_end(peer);
		transport_.disconnect(it->first);
		it = peers_.erase(it);
	}
}

void RaidHost::let_go(int64_t now_us) {
	for (auto it = peers_.begin(); it != peers_.end();) {
		if (ended_ && it->second.close_us < 0) { // connected after the end: nothing to wait for
			it->second.close_us = now_us;
		}
		if (it->second.close_us >= 0 && now_us >= it->second.close_us) {
			note_watch_end(it->second);
			transport_.disconnect(it->first);
			it = peers_.erase(it);
		} else {
			++it;
		}
	}
}

void RaidHost::push_quits(uint64_t tick, TickLog &log, std::vector<size_t> &applied) {
	for (size_t p = 0; p < runs_.size(); ++p) {
		const Run &run = runs_[p];
		if (run.quit_tick != tick || run.done || world_->raid_state().players[run.slot].outcome != combat::RAID_RUNNING) {
			continue;
		}
		combat::WorldCommand quit;
		quit.type = combat::WCMD_DESPAWN;
		quit.actor = static_cast<int>(p);
		WorldRecord r;
		if (make_world_record(*world_, tick, quit, r)) {
			if (apply(*world_, r)) {
				applied.push_back(log.world.size());
			} else {
				++counters_.not_applied;
			}
			log.world.push_back(r);
		}
	}
}

void RaidHost::push_bot_inputs(TickLog &log) {
	world_->think_bots(bot_scratch_);
	const uint64_t t = world_->tick() + 1;
	for (const combat::World::BotInput &b : bot_scratch_) {
		InputRecord r;
		r.tick = t;
		r.actor = b.actor;
		// Quantised as a player's, and applied here as the record: the host steps exactly what the clients replay.
		quantise(r, b.move_x, b.move_z, b.yaw, b.pitch, b.aim_yaw, b.has_aim_yaw);
		r.commands = b.commands & kCommandMask;
		r.order = OrderInput{b.cursor.mode != 0, b.order_target, b.cursor.mode == 2, b.cursor.x, b.cursor.z};
		if (b.has_raid_action) {
			r.has_raid_action = true;
			r.raid_action = b.raid_action;
			ByteWriter probe;
			if (!encode_inputs(std::span<const InputRecord>(&r, 1), t - 1, probe)) { // a record cannot carry it
				r.has_raid_action = false;
				r.raid_action = combat::RaidAction{};
			}
		}
		counters_.not_applied += apply(*world_, r) ? 0 : 1;
		log.inputs.push_back(r);
		++counters_.bot_records;
	}
}

void RaidHost::send_results() {
	const int64_t close_us = transport_.clock().now_us() + kResultLingerUs;
	for (size_t p = 0; p < runs_.size(); ++p) {
		Run &run = runs_[p];
		const combat::RaidPlayerState &rp = world_->raid_state().players[run.slot];
		if (run.done || rp.outcome == combat::RAID_RUNNING) {
			continue;
		}
		run.done = true;
		run.quit_tick = 0;
		forget_early(static_cast<int>(p));
		RaidFact fact;
		fact.player = static_cast<int>(p);
		fact.name = roster_.players[p].name;
		fact.result.outcome = rp.outcome;
		if (rp.outcome != combat::RAID_EXTRACTED) {
			fact.scrap_gold = rp.scrap_gold;
		}
		fact.result.tick = static_cast<uint64_t>(std::max(rp.outcome_tick, 0));
		world_->raid_result(run.slot, fact.result.home);
		fact.counts = counter_.counts(run.slot);
		fact.xp = world_->xp_result(run.slot);
		fact.run_through = world_->run_through(run.slot);
		run.result = fact.result;
		ByteWriter w;
		const bool encoded = encode_raid_result(fact.result, w);
		for (auto &[id, peer] : peers_) {
			if (peer.player == static_cast<int>(p)) {
				if (encoded) {
					transport_.send(id, kChannelReliable, w.data());
				}
				if (rp.outcome != combat::RAID_DIED) { // a dead player watches until it leaves or the end (#927)
					peer.close_us = close_us;
				} else if (!peer.watching) {
					peer.watching = true;
					note(RaidNote::Kind::kWatchStart, static_cast<int>(p));
				}
			}
		}
		facts_.push_back(std::move(fact));
	}
}

void RaidHost::end() {
	ended_ = true;
	RaidFact fact;
	fact.kind = RaidFact::Kind::kEnd;
	fact.ticks = world_->tick();
	std::string text;
	if (!recording_dir_.empty() && recording_script(text, fact.error)) {
		const std::string path = recording_dir_ + "/" + std::to_string(roster_.raid_id) + ".json";
		std::ofstream file(path, std::ios::binary | std::ios::trunc);
		file << text;
		if (file.flush()) {
			fact.recording = path;
		} else {
			fact.error = "cannot write " + path;
		}
	}
	const int64_t close_us = transport_.clock().now_us() + kResultLingerUs; // the last results and ticks go out
	for (auto &[id, peer] : peers_) {
		peer.close_us = peer.close_us >= 0 ? std::min(peer.close_us, close_us) : close_us;
	}
	facts_.push_back(std::move(fact));
}

// ---------------------------------------------------------------------------
// The recording (#681): the raid as a replay script (poses/README.md). The writer is combat_core's (#854); this
// hands it what the host applied.

bool RaidHost::recording_script(std::string &out, std::string &err) const {
	if (!world_ || roster_.level_file.empty()) {
		err = "the recording needs a started raid with a level file";
		return false;
	}
	combat::Recording rec;
	rec.title = "Raid " + std::to_string(roster_.raid_id) + "'s recording (#681, combat_server raid)";
	rec.seed = roster_.seed;
	rec.level = roster_.level_file;
	rec.xp_floor = world_->progression_state().ever != 0 ? raid_xp_floor(roster_) : std::string();
	for (const RosterPlayer &p : roster_.players) {
		rec.players.push_back(combat::RecordingPlayer{p.name, p.team, p.loadout, p.spot, p.kind, p.bot, p.bot >= 0 && p.kit});
	}
	rec.bots_external = world_->bots_external();
	for (const TickLog &log : recording_) {
		for (const WorldRecord &r : log.world) {
			rec.world.push_back(combat::RecordingWorld{r.tick, r.type, r.kind, r.spawn, r.actor});
		}
		for (const InputRecord &r : log.inputs) {
			const InputValues v = dequantise(r);
			rec.inputs.push_back(combat::RecordingInput{r.tick, r.actor, v.move_x, v.move_z, v.yaw, v.pitch,
					r.commands, r.has_raid_action, r.raid_action, v.has_aim_yaw, v.aim_yaw,
					r.order.enabled, r.order.target, r.order.has_point, r.order.x, r.order.z});
		}
	}
	return combat::write_recording(*world_, rec, out, err);
}

} // namespace net
