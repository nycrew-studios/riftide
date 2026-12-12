// The client session (#678): see net/client_session.h.
#include "net/client_session.h"

#include "combat/command.h"
#include "net/mark_view.h"
#include "net/view_hash.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <nlohmann/json.hpp>

namespace net {

namespace {

constexpr int64_t kUsPerSecond = 1000000;
constexpr double kTwoPi = 6.283185307179586;

bool read_client_field(const nlohmann::json &client, const char *key, uint32_t lo, uint32_t hi, uint32_t &out) {
	const auto it = client.find(key);
	if (it == client.end() || !it->is_number_unsigned() || it->get<uint64_t>() < lo || it->get<uint64_t>() > hi) {
		return false;
	}
	out = static_cast<uint32_t>(it->get<uint64_t>());
	return true;
}

// SPEC-0021 AC-30. A mid-raid snapshot can replace a whole run of tick packets.
// A down that is still active carries its original tick and source. Recover
// that notification from the final snapshot of this poll, never from prediction.
void recover_active_rescues(const combat::World &world, uint64_t previous, std::vector<combat::Event> &out) {
	const auto &state = world.state();
	const auto &down = world.down_state();
	for (int i = 0; i < state.actor_count; ++i) {
		const auto &actor = state.actors[i];
		if (!actor.active || actor.player_slot < 0 || actor.player_slot >= combat::kMaxPlayers) {
			continue;
		}
		const auto &player = down.players[actor.player_slot];
		if (!player.down || player.down_tick <= 0) {
			continue;
		}
		const auto tick = static_cast<uint64_t>(player.down_tick);
		if (tick <= previous || tick > state.tick) {
			continue;
		}
		combat::Event event;
		event.tick = tick;
		event.type = combat::EV_DOWN;
		event.actor = i;
		event.other = world.valid_actor(player.downer) ? player.downer : -1;
		event.value = world.raid_data().rules.down.bleed_ticks;
		out.push_back(event);
	}
	// SPEC-0021 AC-53. The simulation counts the first tick on the same
	// step that emits EV_REVIVE. Only restore an active, reciprocal pair.
	// Never infer an interrupted or completed action from a later health value.
	for (int i = 0; i < state.actor_count; ++i) {
		const auto &actor = state.actors[i];
		const int slot = actor.player_slot;
		if (!actor.active || slot < 0 || slot >= combat::kMaxPlayers) {
			continue;
		}
		const auto &source = down.players[slot];
		const int target = source.reviving;
		if (target < 0 || target >= combat::kMaxPlayers || !down.players[target].down ||
				down.players[target].reviver != slot || source.channel_ticks <= 0) {
			continue;
		}
		const int duration = world.revive_duration_ticks(slot);
		const auto elapsed = static_cast<uint64_t>(source.channel_ticks);
		if (source.channel_ticks >= duration || elapsed > state.tick) {
			continue;
		}
		const auto start = state.tick - elapsed + 1;
		if (start <= previous) {
			continue;
		}
		for (int j = 0; j < state.actor_count; ++j) {
			if (!state.actors[j].active || state.actors[j].player_slot != target) {
				continue;
			}
			combat::Event event;
			event.tick = start;
			event.type = combat::EV_REVIVE;
			event.actor = i;
			event.other = j;
			event.value = duration;
			event.value2 = down.stone_ticks[slot] > 0 ? 1 : 0;
			out.push_back(event);
			break;
		}
	}
	// Preserve actor order on simultaneous downs and present them before revive starts.
	std::stable_sort(out.begin(), out.end(), [](const auto &a, const auto &b) { return a.tick < b.tick; });
}

// The view's yaw of a facing (gdextension's actor_facing): 0 faces -Z. Presentation only, so libm is fine.
double facing_yaw(combat::Real face_x, combat::Real face_z) {
	return std::atan2(-static_cast<double>(face_x), -static_cast<double>(face_z));
}

} // namespace

bool parse_client_config(std::string_view json_text, ClientConfig &out, std::string &error) {
	ClientConfig parsed = out;
	if (!parse_raid_config(json_text, parsed.raid, error)) {
		return false;
	}
	const nlohmann::json doc = nlohmann::json::parse(json_text, nullptr, false); // an object: parse_raid_config read it
	const auto client = doc.find("client");
	if (client == doc.end() || !client->is_object() || client->size() != 2 ||
			!read_client_field(*client, "max_span_ticks", 1, combat::kInputRing, parsed.max_span_ticks) ||
			!read_client_field(*client, "input_delay_ticks", 0, 16, parsed.input_delay_ticks) ||
			parsed.max_span_ticks + parsed.input_delay_ticks > combat::kInputRing) { // the host's early window
		error = "net.json: \"client\" needs exactly max_span_ticks (1 to 64) and input_delay_ticks (0 to 16), "
				"together at most 64";
		return false;
	}
	out = parsed;
	return true;
}

bool load_client_config(const std::string &path, ClientConfig &out, std::string &error) {
	std::ifstream file(path, std::ios::binary);
	if (!file) {
		error = "cannot read " + path;
		return false;
	}
	const std::string text((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
	return parse_client_config(text, out, error);
}

ClientSession::ClientSession(Transport &transport, combat::PoseTexts texts, ClientConfig config, EventSink &sink) :
		transport_(transport),
		texts_(std::move(texts)),
		config_(std::move(config)),
		sink_(sink),
		confirmed_(std::make_unique<combat::World>()),
		predicted_(std::make_unique<combat::World>()),
		steady_(dynamic_cast<const SteadyClock *>(&transport.clock())) {}

bool ClientSession::join(std::string_view host, uint16_t port, uint64_t ticket) {
	if (host_ != kNoPeer) {
		return false;
	}
	host_ = transport_.connect(host, port);
	ticket_ = ticket;
	return host_ != kNoPeer;
}

bool ClientSession::quit() {
	if (!joined_ || dropped_ || !send_id(MessageId::kQuit)) {
		return false;
	}
	transport_.disconnect(host_); // after the quit: the transport delivers what was sent first
	dropped_ = true;
	mark_view_ = {};
	return true;
}

bool ClientSession::send_team_ping(int32_t x_dm, int32_t z_dm) {
	ByteWriter w;
	if (!joined_ || dropped_ || !encode_team_ping_request(TeamPing{-1, x_dm, z_dm}, w)) {
		return false;
	}
	return send(kChannelReliable, w.data());
}

std::vector<TeamPing> ClientSession::take_team_pings() {
	std::vector<TeamPing> out;
	out.swap(team_pings_);
	return out;
}

combat::MarkView ClientSession::mark_view() const {
	const int slot = hello_.player_slot;
	if (!ready_ || dropped_ || slot < 0 || slot >= combat::kMaxPlayers ||
			confirmed_->raid_state().players[slot].outcome != combat::RAID_RUNNING ||
			confirmed_->down_state().players[slot].down) {
		return {};
	}
	combat::MarkView view = mark_view_;
	for (uint64_t &expiry : view.expires) {
		if (expiry <= confirmed_tick()) {
			expiry = 0;
		}
	}
	for (auto &window : view.openings) {
		if (window.expires <= confirmed_tick()) {
			window = {};
		}
	}
	return view;
}

bool ClientSession::loaded() {
	if (!ready_ || loaded_sent_) {
		return false;
	}
	// A stall since the last poll (building the floor) must not count against the short timeout: ENet checks it before
	// it reads the acks that waited through the stall, and would drop a connection that is fine (#907).
	read_packets();
	if (dropped_ || !send_id(MessageId::kLoaded)) {
		return false;
	}
	loaded_sent_ = true;
	transport_.set_timeout_ms(host_, kPeerTimeoutMs); // loading is over: silence counts again (#881)
	return true;
}

int ClientSession::advance(const LocalInput &input) {
	++advances_;
	corrections_.clear();
	roll_rates();
	const bool was_ready = ready_;
	const uint64_t previous = confirmed_tick();
	read_packets();
	if (!ready_ || dropped_) {
		return 0;
	}
	// 2. The confirmed world, through every tick the host has covered.
	std::vector<combat::Event> final_events;
	if (was_ready && snapshot_skipped_through_ > previous) {
		recover_active_rescues(*confirmed_, previous, final_events);
	}
	step_confirmed(final_events);
	// 3. The present, and this frame's input on each tick it stepped.
	const int steps = steer();
	if (steps == 2) {
		stamp(input, present_ - 1, true);
		stamp(input, present_, false);
	} else if (steps == 1) {
		stamp(input, present_, true);
	} else if (present_ > 0 && !is_dead_spectator()) { // a skipped or stalled frame: its commands go on the next tick stamped
		carried_order_ = merged_order(input.order, input.commands, carried_order_, carried_commands_);
		carried_commands_ |= input.commands;
		carried_action_ = input.raid_action ? input.raid_action : carried_action_;
	}
	// A snapshot when a gap no tick packet will fill opened, when the stepping host has been silent
	// resync_after_ticks advances (then once a second), or when the last request went unanswered as long.
	const uint64_t window = config_.raid.resync_after_ticks;
	const bool gap = newest_confirmed_ > confirmed_tick() + window;
	const bool silent = counters_.tick_packets > 0 && advances_ >= last_tick_packet_ + window;
	const bool unanswered = resync_ && advances_ >= resync_->advance + window;
	if (silent ? asked_ == 0 || advances_ >= asked_ + combat::kTickRate : unanswered || (gap && !resync_)) {
		request_snapshot();
	}
	// An advance that stepped none sends only to answer a new tick packet, or a tick after the last send: an engine
	// catching up a stall (#870) would fill the host's queue (kPacketsPerTick a tick of kMaxQueuedInputs) with
	// packets saying nothing new, and the margins the host reads from them would lag the lead by as much.
	const int64_t now_us = transport_.clock().now_us();
	if (present_ > 0 && (steps > 0 || counters_.tick_packets != answered_packets_ || now_us - sent_us_ >= kUsPerSecond / combat::kTickRate)) {
		answered_packets_ = counters_.tick_packets;
		sent_us_ = now_us;
		send_inputs();
	}
	// 4. The predicted world, rebuilt from the confirmed one. 5. Both event lists to the sink.
	std::vector<combat::Event> predicted;
	const uint64_t steps_before = counters_.predicted_steps;
	const int64_t started_us = steady_ ? steady_->now_us() : 0;
	step_predicted(predicted);
	stats_.resimulated_us = steady_ ? steady_->now_us() - started_us : -1;
	stats_.resimulated_ticks = counters_.predicted_steps - steps_before;
	stats_.rtt_ticks = static_cast<int32_t>(rtt_ticks());
	stats_.margin_ticks = margin_;
	stats_.lead_ticks = static_cast<int64_t>(present_) - static_cast<int64_t>(newest_confirmed_ + clock_rtt_ticks() / 2);
	stats_.window_ticks = present_ > confirmed_tick() ? present_ - confirmed_tick() : 0;
	stats_.mismatches = counters_.mismatches;
	sink_.deliver(SinkFrame{final_events, predicted, confirmed_tick(), present_, predicted_->state(), snapshot_skipped_through_});
	snapshot_skipped_through_ = 0;
	return steps;
}

bool ClientSession::is_dead_spectator() const {
	return ready_ && confirmed_ && hello_.player_slot >= 0 && hello_.player_slot < combat::kMaxPlayers &&
			confirmed_->raid_state().players[hello_.player_slot].outcome == combat::RAID_DIED;
}

int ClientSession::steer() {
	const uint64_t confirmed = confirmed_tick();
	if (is_dead_spectator()) {
		// Dead spectators drain any existing lead monotonically, then lock 1:1 to confirmed server ticks.
		if (present_ < confirmed) {
			present_ = confirmed;
		}
		stalled_ = false;
		shed_until_ = 0;
		next_shed_ = confirmed;
		return 0;
	}
	if (present_ <= confirmed) { // the first tick packet, or a snapshot at or past the present: start over
		if (newest_confirmed_ == 0) {
			return 0;
		}
		const uint64_t rtt = clock_rtt_ticks();
		const uint64_t lead = rtt + config_.raid.input_margin_ticks + kFrameWaitTicks;
		present_ = newest_confirmed_ + lead;
		next_correction_ = advances_ + kMarginWindowTicks + rtt; // the host's margin holds the old lead
		hold(lead, newest_confirmed_ + kMarginWindowTicks + rtt);
		shed_until_ = 0;
		next_shed_ = newest_confirmed_ + rtt + 2 * kFrameWaitTicks; // no shed on a margin from before the start-over
		stalled_ = false;
		return 1;
	}
	const uint64_t room = confirmed + config_.max_span_ticks > present_ ? confirmed + config_.max_span_ticks - present_ : 0;
	stats_.stalls += room == 0 && !stalled_ ? 1 : 0;
	stalled_ = room == 0;
	if (stalled_) {
		return 0;
	}
	int steps = 1;
	const int32_t aim = static_cast<int32_t>(config_.raid.input_margin_ticks);
	// A margin far over the aim is the present run ahead, never the old lead a start-over or a double waits out (that
	// reads low). It is shed whole: the present holds while the host steps the excess.
	// The excess is at most the lead over the newest confirmed tick less a starting lead's margin and frame's wait.
	const uint64_t lead = present_ > newest_confirmed_ ? present_ - newest_confirmed_ : 0;
	const uint64_t floor_lead = config_.raid.input_margin_ticks + kFrameWaitTicks;
	if (newest_confirmed_ >= next_shed_ && margin_ > aim + kShedOverTicks && lead > floor_lead) {
		const uint64_t excess = std::min(static_cast<uint64_t>(margin_ - aim), lead - floor_lead);
		shed_until_ = newest_confirmed_ + excess;
		next_shed_ = shed_until_ + clock_rtt_ticks() + 2 * kFrameWaitTicks; // a round trip on, the margin shows it
		hold(lead - excess, next_shed_);
	}
	if (newest_confirmed_ < shed_until_) {
		steps = 0;
		++stats_.skipped;
	} else if (newest_confirmed_ < quiet_until_) {
		// The margin still reads the lead before the last start-over or shed: no correction from it, and the present
		// keeps that lead (with the margin's slack), however fast the frames come.
		steps = present_ < newest_confirmed_ + lead_cap_ ? 1 : 0;
		stats_.skipped += steps == 0 ? 1 : 0;
	} else if (advances_ >= next_correction_ && margin_ > aim + 2) {
		steps = 0;
		next_correction_ = advances_ + kCorrectionAdvances; // a skip shows a round trip later
		++stats_.skipped;
	} else if (advances_ >= next_correction_ && margin_ < aim - 1 && room >= 2) {
		steps = 2;
		// A double shows only once the host's lowest margin of the last kMarginWindowTicks is gone.
		next_correction_ = advances_ + std::max(kCorrectionAdvances, kMarginWindowTicks + clock_rtt_ticks());
		++stats_.doubled;
	}
	present_ += static_cast<uint64_t>(steps);
	return steps;
}

uint64_t ClientSession::rtt_ticks() const {
	const int rtt_ms = std::max(transport_.rtt_ms(host_), 0);
	return (static_cast<uint64_t>(rtt_ms) * combat::kTickRate + 999) / 1000;
}

void ClientSession::hold(uint64_t lead, uint64_t until) {
	lead_cap_ = lead + config_.raid.input_margin_ticks;
	quiet_until_ = until;
}

uint64_t ClientSession::clock_rtt_ticks() const {
	// The span less the lead's own margin, the frame's wait and the margin again for room: a longer route stalls
	// anyway, and a longer reading is a stall ENet still counts as a round trip.
	const uint64_t lead = 2 * uint64_t{config_.raid.input_margin_ticks} + kFrameWaitTicks;
	return std::min(rtt_ticks(), config_.max_span_ticks > lead ? config_.max_span_ticks - lead : 0);
}

void ClientSession::roll_rates() {
	const int64_t second = transport_.clock().now_us() / kUsPerSecond;
	if (second == rates_.second) {
		return;
	}
	const bool last = second == rates_.second + 1; // the second just ended; else a silent one came between
	stats_.bytes_in_per_s = last ? rates_.bytes_in : 0;
	stats_.bytes_out_per_s = last ? rates_.bytes_out : 0;
	stats_.packets_in_per_s = last ? rates_.packets_in : 0;
	stats_.packets_out_per_s = last ? rates_.packets_out : 0;
	rates_ = Rates{};
	rates_.second = second;
}

bool ClientSession::send(uint8_t channel, std::span<const uint8_t> bytes) {
	if (!transport_.send(host_, channel, bytes)) {
		return false;
	}
	++rates_.packets_out;
	rates_.bytes_out += bytes.size();
	return true;
}

ClientSession::TickSlot &ClientSession::slot(uint64_t tick) {
	TickSlot &s = ring_[tick % kRecordRing];
	if (s.tick != tick) {
		s = TickSlot{};
		s.tick = tick;
	}
	return s;
}

const ClientSession::TickSlot *ClientSession::find(uint64_t tick) const {
	const TickSlot &s = ring_[tick % kRecordRing];
	return s.tick == tick ? &s : nullptr;
}

void ClientSession::read_packets() {
	std::vector<NetEvent> events;
	transport_.poll(events);
	for (const NetEvent &e : events) {
		if (e.peer != host_) {
			++counters_.bad_packets;
		} else if (e.kind == NetEvent::Kind::kConnected) {
			ByteWriter w;
			encode_join(ticket_, w);
			send(kChannelReliable, w.data());
		} else if (e.kind == NetEvent::Kind::kDisconnected) {
			dropped_ = true;
			mark_view_ = {};
		} else {
			++rates_.packets_in;
			rates_.bytes_in += e.bytes.size();
			on_packet(e);
		}
	}
}

void ClientSession::on_packet(const NetEvent &event) {
	ByteReader r(event.bytes);
	MessageId id = MessageId::kHello;
	if (!read_id(r, id)) {
		++counters_.bad_packets;
		return;
	}
	if (event.channel == kChannelUnreliable) {
		TickPacket p;
		if (id != MessageId::kTick || !decode_tick(r, p)) {
			++counters_.bad_packets;
			return;
		}
		++counters_.tick_packets;
		last_tick_packet_ = advances_;
		file(p);
	} else if (id == MessageId::kJoined && !joined_) {
		on_joined(r);
	} else if (id == MessageId::kSnapshot && joined_) {
		on_snapshot(r);
	} else if (id == MessageId::kResult && joined_) {
		// Server result packets arrive on lobby/close; ignore cleanly if also seen on raid WS.
	} else if (id == MessageId::kMarkView && event.channel == kChannelReliable && joined_ && !dropped_) {
		uint64_t tick = 0;
		combat::MarkView view;
		if (!decode_mark_view(r, tick, view)) {
			++counters_.bad_packets;
		} else if (tick >= mark_view_tick_) {
			// The reliable stream orders replacements within one host tick. An empty view clears all signals.
			mark_view_tick_ = tick;
			mark_view_ = view;
		}
	} else if (id == MessageId::kTeamPing && joined_) {
		TeamPing ping;
		if (!decode_team_ping_relay(r, ping)) {
			++counters_.bad_packets;
		} else {
			if (team_pings_.size() >= kMaxQueuedTeamPings) {
				team_pings_.erase(team_pings_.begin());
			}
			team_pings_.push_back(ping);
		}
	} else {
		++counters_.bad_packets;
	}
}

void ClientSession::on_joined(ByteReader &r) {
	RaidHello hello;
	if (!decode_raid_hello(r, hello)) {
		++counters_.bad_packets;
		return;
	}
	// Each world a fresh canonical load: move and reaction ids follow the load order.
	auto confirmed = std::make_unique<combat::World>();
	auto predicted = std::make_unique<combat::World>();
	std::string err;
	if (!load_raid_world(*confirmed, texts_, hello.level, hello.seed, err) ||
			!load_raid_world(*predicted, texts_, hello.level, hello.seed, err)) {
		log_.push_back("join: " + err);
		transport_.disconnect(host_);
		return;
	}
	hello_ = hello;
	confirmed_ = std::move(confirmed);
	predicted_ = std::move(predicted);
	joined_ = true;
	predicted_dirty_ = true;
	pred_tick_num_.fill(0);
	pred_tick_hash_.fill(0);
}

void ClientSession::on_snapshot(ByteReader &r) {
	auto state = std::make_unique<combat::State>();
	auto raid = std::make_unique<combat::RaidState>();
	auto down = std::make_unique<combat::DownState>();
	auto drops = std::make_unique<combat::DropsState>();
	auto search = std::make_unique<combat::SearchState>();
	combat::StoreyState storeys;
	const bool has_storeys = active_storeys(*confirmed_) != nullptr;
	combat::ObjectivesState objectives;
	const bool has_objectives = active_objectives(*confirmed_) != nullptr;
	auto skill_bar = std::make_unique<combat::SkillBarState>();
	auto bots = std::make_unique<combat::BotsState>();
	auto archer = std::make_unique<combat::ArcherState>();
	auto wander = std::make_unique<combat::WanderState>();
	auto statuses = std::make_unique<combat::StatusState>();
	auto passives = std::make_unique<combat::PassiveState>(); // skills_v2 step 7: stays empty without the host's
	if (!decode_snapshot(r, *state, *raid, *down, *drops, *search, has_storeys ? &storeys : nullptr,
				has_objectives ? &objectives : nullptr, skill_bar.get(), bots.get(), archer.get(), wander.get(),
				passives.get(), statuses.get()) ||
			!r.done()) {
		++counters_.bad_packets;
		return;
	}
	// One no newer than the confirmed world says nothing the tick packets have not, unless the world is wrong; then
	// one taken before the request is no answer to it.
	const uint64_t floor_tick = resync_ ? resync_->confirmed : confirmed_tick() + 1;
	if (ready_ && state->tick < floor_tick) {
		return;
	}
	if (has_storeys && !confirmed_->storey_restore(storeys)) {
		++counters_.bad_packets;
		return;
	}
	if (has_storeys) {
		predicted_->storey_restore(storeys);
	}
	for (combat::World *w : {confirmed_.get(), predicted_.get()}) {
		w->clear_pending();
		w->restore(*state);
		w->raid_restore(*raid);
		w->down_restore(*down);   // #860: a join or a resync after a down holds it
		w->drops_restore(*drops); // #951: and a looted monster body stays looted, never rolled again
		w->search_restore(*search); // #1011: and what each player has open and has revealed
		if (has_objectives) {
			w->objectives_restore(objectives);
		}
		w->skill_bar_restore(*skill_bar);
		w->status_restore(*statuses);
		w->passives_restore(*passives); // skills_v2 step 7: the learned sets, their stacks and pending effects
		w->bots_restore(*bots); // #1019: and every bot brain, its draws and its raid loop where the host's are
		w->archer_restore(*archer); // #1019: and every archer's camouflage and precision
		w->wander_restore(*wander);
	}
	if (ready_) { // mid-raid: ticks up to this one are replaced, never stepped (desync review H3)
		snapshot_skipped_through_ = std::max(snapshot_skipped_through_, state->tick);
	}
	if (!ready_) { // the join's snapshot: the game builds the floor before its loaded (#890)
		transport_.set_timeout_ms(host_, kLoadingTimeoutMs);
	}
	ready_ = true;
	resync_.reset();
	newest_confirmed_ = std::max(newest_confirmed_, state->tick);
	++counters_.snapshots;
	predicted_dirty_ = true;
	pred_tick_num_.fill(0);
	pred_tick_hash_.fill(0);
}

void ClientSession::file(const TickPacket &p) {
	if (p.culled_view != confirmed_->bots_external()) { // a culled raid's bots move by the host's records only
		confirmed_->set_bots_external(p.culled_view);
		predicted_->set_bots_external(p.culled_view);
		predicted_dirty_ = true;
	}
	if (p.confirmed_through >= newest_confirmed_) { // the newest packet's word on the margin and the counts
		margin_ = p.margin;
		stats_.late_inputs = std::max(stats_.late_inputs, p.late_inputs);
		stats_.dropped_inputs = std::max(stats_.dropped_inputs, p.dropped_inputs);
	}
	newest_confirmed_ = std::max(newest_confirmed_, p.confirmed_through);
	const uint64_t lo = confirmed_tick();
	const uint64_t hi = lo + kRecordRing;
	// The ticks (base, confirmed_through] this packet completes: every record the host applied on them.
	const uint64_t first = std::max(p.base, lo) + 1;
	const uint64_t last = std::min(p.confirmed_through, hi);
	std::vector<bool> fresh(last >= first ? last - first + 1 : 0, false);
	for (uint64_t t = first; t <= last; ++t) {
		TickSlot &s = slot(t);
		if (!s.complete) {
			s.complete = true;
			s.world.clear();
			s.inputs.clear();
			s.early.clear();
			fresh[t - first] = true;
		}
	}
	const auto filed = [&](uint64_t t) { return t >= first && t <= last && fresh[t - first]; };
	for (const WorldRecord &w : p.world) {
		if (filed(w.tick)) {
			slot(w.tick).world.push_back(w);
		}
	}
	for (const InputRecord &in : p.records) {
		if (filed(in.tick)) {
			slot(in.tick).inputs.push_back(in);
		}
	}
	// Culled, the hash is the view hash, and 0 while the view changes (a snapshot is on its way).
	if ((!p.culled_view || p.hash != 0) && p.confirmed_through > lo && p.confirmed_through <= hi) {
		TickSlot &s = slot(p.confirmed_through);
		if (!s.has_hash) {
			s.has_hash = true;
			s.view = p.culled_view;
			s.hash = p.hash;
		}
	}
	const uint64_t pred_tick = predicted_->tick();
	for (uint64_t t = first; t <= last; ++t) {
		if (fresh[t - first] && t <= pred_tick) {
			const uint64_t idx = t % kRecordRing;
			if (pred_tick_num_[idx] != t || pred_tick_hash_[idx] != tick_digest_for(t)) {
				predicted_dirty_ = true;
				break;
			}
		}
	}
	for (const InputRecord &in : p.early) {
		if (in.tick <= lo || in.tick > hi) {
			++counters_.stale_records;
		} else if (TickSlot &s = slot(in.tick); !s.complete) {
			const auto prev = s.early.find(in.actor);
			const bool changed = (prev == s.early.end()) || !(prev->second == in);
			s.early[in.actor] = in;
			if (changed && in.tick <= pred_tick) {
				predicted_dirty_ = true;
			}
		}
	}
}

void ClientSession::step_confirmed(std::vector<combat::Event> &final_events) {
	const uint64_t pred_tick = predicted_->tick();
	for (const TickSlot *s = find(confirmed_tick() + 1); s && s->complete; s = find(confirmed_tick() + 1)) {
		const uint64_t t = confirmed_tick() + 1;
		if (t <= pred_tick) {
			const uint64_t idx = t % kRecordRing;
			const uint64_t dig = tick_digest(t, s, nullptr);
			if (pred_tick_num_[idx] != t || pred_tick_hash_[idx] != dig) {
				predicted_dirty_ = true;
			}
		}
		for (const WorldRecord &w : s->world) {
			apply(*confirmed_, w); // a refusal is the host's too: the same world refuses the same record
		}
		for (const InputRecord &in : s->inputs) {
			apply(*confirmed_, in);
		}
		if (!confirmed_->step()) { // data that does not link: nothing more can step
			break;
		}
		const std::vector<combat::Event> events = confirmed_->drain_events();
		final_events.insert(final_events.end(), events.begin(), events.end());
		if (s->has_hash) {
			check_hash(*s);
		}
	}
	history_.erase(history_.begin(), history_.upper_bound(confirmed_tick()));
}

void ClientSession::check_hash(const TickSlot &s) {
	if (resync_) { // the world is already known wrong: one desync, one snapshot
		return;
	}
	++counters_.hash_checks;
	const combat::World &world = *confirmed_;
	const uint32_t ours = s.view ? view_hash(world.state()) : static_cast<uint32_t>(state_hash(world));
	if (ours == s.hash) {
		counters_.last_match_tick = s.tick;
		return;
	}
	++counters_.mismatches;
	ring_[s.tick % kRecordRing].has_hash = false; // a re-step from an older snapshot does not count it twice
	desyncs_.push_back(Desync{s.tick, ours, s.hash});
	char line[160];
	std::snprintf(line, sizeof(line), "desync at tick %llu: ours %08x, host %08x",
			static_cast<unsigned long long>(s.tick), ours, s.hash);
	std::string entry = line;
	if (!config_.desync_dir.empty()) {
		const std::string path = config_.desync_dir + "/desync_" + std::to_string(s.tick) + ".bin";
		ByteWriter w;
		encode_snapshot(world.state(), world.raid_state(), world.down_state(), world.drops_state(),
				world.search_state(), w, active_storeys(world), active_objectives(world), active_skill_bar(world),
				&world.bots_state(), &world.archer_state(), &world.wander_state(), active_passives(world), active_statuses(world));
		std::ofstream out(path, std::ios::binary);
		out.write(reinterpret_cast<const char *>(w.data().data()), static_cast<std::streamsize>(w.size()));
		entry += out ? "; state in " + path : "; cannot write " + path;
	}
	log_.push_back(entry);
	request_snapshot();
}

void ClientSession::request_snapshot() {
	send_id(MessageId::kSnapshotRequest);
	resync_ = Resync{advances_, confirmed_tick()};
	asked_ = advances_;
	++counters_.resyncs;
}

void ClientSession::stamp(const LocalInput &input, uint64_t tick, bool with_commands) {
	InputRecord r;
	r.tick = tick + config_.input_delay_ticks;
	r.actor = hello_.actor;
	quantise(r, input.move_x, input.move_z, input.yaw, input.pitch, input.aim_yaw, input.has_aim_yaw);
	const std::optional<combat::RaidAction> action = input.raid_action ? input.raid_action : carried_action_;
	r.commands = with_commands ? (input.commands | carried_commands_) & kCommandMask : 0; // the bits a record may carry
	r.order = with_commands ? merged_order(input.order, input.commands, carried_order_, carried_commands_) : input.order;
	if (!r.order.valid()) {
		r.order = OrderInput{r.order.enabled}; // keep invalid local data out of prediction and retransmission
	}
	r.require_attack_order();
	if (action && with_commands) {
		r.has_raid_action = true;
		r.raid_action = *action;
		ByteWriter probe;
		if (!encode_inputs(std::span<const InputRecord>(&r, 1), r.tick - 1, probe)) { // the host would refuse it
			r.has_raid_action = false;
			r.raid_action = combat::RaidAction{};
			++counters_.refused_actions;
		}
	}
	if (with_commands) {
		carried_commands_ = 0;
		carried_order_ = {};
		carried_action_.reset();
	}
	if (r.tick <= predicted_->tick()) {
		const auto prev = history_.find(r.tick);
		if (prev == history_.end() || !(prev->second == r)) {
			predicted_dirty_ = true;
		}
	}
	history_[r.tick] = r;
	while (history_.size() > kRecordRing) {
		history_.erase(history_.begin());
	}
}

void ClientSession::send_inputs() {
	// The ack, and the newest records the host has no word on yet: neither applied nor held early.
	InputsPacket packet;
	packet.ack = confirmed_tick();
	for (auto it = history_.rbegin(); it != history_.rend() && packet.records.size() < kMaxSentRecords; ++it) {
		const TickSlot *s = find(it->first);
		const bool known = s && (s->complete || s->early.count(hello_.actor) > 0);
		if (!known && it->first > packet.ack && it->first <= packet.ack + kMaxRecordTicks) {
			packet.records.push_back(it->second);
		}
	}
	std::reverse(packet.records.begin(), packet.records.end());
	ByteWriter w;
	if (!encode_inputs_packet(packet, w) || !send(kChannelUnreliable, w.data())) {
		++counters_.unsent_inputs;
	}
}

namespace {

inline uint64_t fnv_mix_u64(uint64_t h, uint64_t v) {
	for (int i = 0; i < 8; ++i) {
		h ^= static_cast<uint8_t>(v & 0xFFu);
		h *= 1099511628211ull;
		v >>= 8;
	}
	return h;
}

inline uint64_t fnv_mix_bytes(uint64_t h, const void *data, size_t n) {
	const auto *p = static_cast<const uint8_t *>(data);
	for (size_t i = 0; i < n; ++i) {
		h ^= p[i];
		h *= 1099511628211ull;
	}
	return h;
}

uint64_t mix_input_record(uint64_t h, const InputRecord &r) {
	h = fnv_mix_u64(h, r.tick);
	h = fnv_mix_u64(h, static_cast<uint64_t>(r.actor));
	h = fnv_mix_u64(h, static_cast<uint64_t>(static_cast<uint8_t>(r.move_x)));
	h = fnv_mix_u64(h, static_cast<uint64_t>(static_cast<uint8_t>(r.move_z)));
	h = fnv_mix_u64(h, r.yaw);
	h = fnv_mix_u64(h, static_cast<uint64_t>(static_cast<uint16_t>(r.pitch)));
	h = fnv_mix_u64(h, r.has_aim_yaw ? 1u : 0u);
	h = fnv_mix_u64(h, r.aim_yaw);
	h = fnv_mix_u64(h, r.commands);
	h = fnv_mix_u64(h, r.has_raid_action ? 1u : 0u);
	if (r.has_raid_action) {
		h = fnv_mix_u64(h, static_cast<uint64_t>(r.raid_action.op));
		h = fnv_mix_u64(h, static_cast<uint64_t>(r.raid_action.place));
		h = fnv_mix_u64(h, static_cast<uint64_t>(r.raid_action.index));
		h = fnv_mix_u64(h, static_cast<uint64_t>(r.raid_action.slot));
		h = fnv_mix_u64(h, static_cast<uint64_t>(r.raid_action.seam));
		h = fnv_mix_u64(h, static_cast<uint64_t>(r.raid_action.count));
	}
	return h;
}

uint64_t mix_world_record(uint64_t h, const WorldRecord &w) {
	h = fnv_mix_u64(h, 0x9e3779b97f4a7c15ull);
	h = fnv_mix_u64(h, w.tick);
	h = fnv_mix_u64(h, static_cast<uint64_t>(w.type));
	h = fnv_mix_u64(h, static_cast<uint64_t>(w.kind));
	h = fnv_mix_u64(h, static_cast<uint64_t>(w.actor));
	if (w.type == combat::WCMD_SPAWN) {
		h = fnv_mix_bytes(h, &w.spawn.x, sizeof(w.spawn.x));
		h = fnv_mix_bytes(h, &w.spawn.z, sizeof(w.spawn.z));
		h = fnv_mix_bytes(h, &w.spawn.yaw_deg, sizeof(w.spawn.yaw_deg));
		h = fnv_mix_u64(h, static_cast<uint64_t>(w.spawn.team));
		h = fnv_mix_u64(h, static_cast<uint64_t>(w.spawn.slot));
		h = fnv_mix_u64(h, static_cast<uint64_t>(w.spawn.generation));
		h = fnv_mix_bytes(h, w.spawn.kind.data(), w.spawn.kind.size());
	}
	return h;
}

} // namespace

uint64_t ClientSession::tick_digest(uint64_t t, const TickSlot *s, const InputRecord *local) const {
	uint64_t h = 14695981039346656037ull;
	h = fnv_mix_u64(h, t);
	if (s && s->complete) {
		for (const WorldRecord &w : s->world) {
			h = mix_world_record(h, w);
		}
		for (const InputRecord &in : s->inputs) {
			h = mix_input_record(h, in);
		}
		return h;
	}
	if (s) {
		for (const auto &[actor, in] : s->early) {
			if (local && actor > hello_.actor) {
				h = mix_input_record(h, *local);
				local = nullptr;
			}
			h = mix_input_record(h, in);
		}
	}
	if (local) {
		h = mix_input_record(h, *local);
	}
	return h;
}

uint64_t ClientSession::tick_digest_for(uint64_t t) const {
	const TickSlot *s = find(t);
	if (s && s->complete) {
		return tick_digest(t, s, nullptr);
	}
	const auto own = history_.find(t);
	const InputRecord *local = own != history_.end() && !(s && s->early.count(hello_.actor) > 0)
			? &own->second
			: nullptr;
	return tick_digest(t, s, local);
}

void ClientSession::step_predicted(std::vector<combat::Event> &predicted) {
	const uint64_t last = std::min(present_, confirmed_tick() + kRecordRing); // no records or history past the ring
	if (!predicted_dirty_ && predicted_->tick() >= confirmed_tick() && predicted_->tick() <= last) {
		corrections_.clear();
		for (uint64_t t = predicted_->tick() + 1; t <= last; ++t) {
			const TickSlot *s = find(t);
			uint64_t dig = 0;
			if (s && s->complete) {
				for (const WorldRecord &w : s->world) {
					apply(*predicted_, w);
				}
				for (const InputRecord &in : s->inputs) {
					apply(*predicted_, in);
				}
				dig = tick_digest(t, s, nullptr);
			} else {
				const auto own = history_.find(t);
				const InputRecord *local = own != history_.end() && !(s && s->early.count(hello_.actor) > 0)
						? &own->second
						: nullptr;
				dig = tick_digest(t, s, local);
				if (s) {
					for (const auto &[actor, in] : s->early) {
						if (local && actor > hello_.actor) {
							apply(*predicted_, *local);
							local = nullptr;
						}
						apply(*predicted_, in);
					}
				}
				if (local) {
					apply(*predicted_, *local);
				}
			}
			if (!predicted_->step()) {
				predicted_dirty_ = true;
				break;
			}
			const uint64_t idx = t % kRecordRing;
			pred_tick_num_[idx] = t;
			pred_tick_hash_[idx] = dig;
			const std::vector<combat::Event> events = predicted_->drain_events();
			predicted.insert(predicted.end(), events.begin(), events.end());
			++counters_.predicted_steps;
		}
		if (!predicted_dirty_) {
			keep_drawn(predicted_->state());
			return;
		}
	}

	corrections_.clear();
	predicted_->clear_pending();
	predicted_->restore(confirmed_->state());
	if (const auto *storeys = active_storeys(*confirmed_)) {
		predicted_->storey_restore(*storeys);
	}
	predicted_->raid_restore(confirmed_->raid_state());
	predicted_->down_restore(confirmed_->down_state()); // #860: re-predicts across a down from the confirmed one
	predicted_->drops_restore(confirmed_->drops_state()); // #951: a refused predicted take puts the item back
	predicted_->search_restore(confirmed_->search_state()); // #1011: a scan re-predicts from the confirmed one
	predicted_->objectives_restore(confirmed_->objectives_state());
	predicted_->skill_bar_restore(confirmed_->skill_bar_state());
	predicted_->status_restore(confirmed_->status_state());
	predicted_->passives_restore(confirmed_->passives_state()); // skills_v2 step 7: stacks re-predict from confirmed
	predicted_->bots_restore(confirmed_->bots_state()); // #1019: a bot's brain re-predicts from the confirmed one
	predicted_->archer_restore(confirmed_->archer_state());
	predicted_->wander_restore(confirmed_->wander_state());
	if (drawn_tick_ != 0 && predicted_->tick() == drawn_tick_ && !is_dead_spectator()) {
		measure(predicted_->state());
	}
	for (uint64_t t = confirmed_tick() + 1; t <= last; ++t) {
		const TickSlot *s = find(t);
		uint64_t dig = 0;
		if (s && s->complete) { // the host's word on every actor (past a gap the confirmed world waits at)
			for (const WorldRecord &w : s->world) {
				apply(*predicted_, w);
			}
			for (const InputRecord &in : s->inputs) {
				apply(*predicted_, in);
			}
			dig = tick_digest(t, s, nullptr);
		} else { // the early records by actor, the local history in its place where the host has none
			const auto own = history_.find(t);
			const InputRecord *local = own != history_.end() && !(s && s->early.count(hello_.actor) > 0)
					? &own->second
					: nullptr;
			dig = tick_digest(t, s, local);
			if (s) {
				for (const auto &[actor, in] : s->early) {
					if (local && actor > hello_.actor) {
						apply(*predicted_, *local);
						local = nullptr;
					}
					apply(*predicted_, in);
				}
			}
			if (local) {
				apply(*predicted_, *local);
			}
		}
		if (!predicted_->step()) {
			break;
		}
		const uint64_t idx = t % kRecordRing;
		pred_tick_num_[idx] = t;
		pred_tick_hash_[idx] = dig;
		const std::vector<combat::Event> events = predicted_->drain_events();
		predicted.insert(predicted.end(), events.begin(), events.end());
		++counters_.predicted_steps;
		if (predicted_->tick() == drawn_tick_) {
			measure(predicted_->state());
		}
	}
	predicted_dirty_ = false;
	keep_drawn(predicted_->state());
}

void ClientSession::measure(const combat::State &rebuilt) {
	corrections_.clear();
	const int32_t n = std::min<int32_t>(rebuilt.actor_count, static_cast<int32_t>(drawn_.size()));
	for (int32_t i = 0; i < n; ++i) {
		const DrawnActor &old = drawn_[static_cast<size_t>(i)];
		const combat::ActorState &now = rebuilt.actors[i];
		if (!old.active || !now.active) { // a spawn or a despawn is no correction: the view starts or stops
			continue;
		}
		Correction c;
		c.actor = i;
		c.dx = old.pos.x - now.pos.x;
		c.dy = old.pos.y - now.pos.y;
		c.dz = old.pos.z - now.pos.z;
		double dyaw = facing_yaw(old.face_x, old.face_z) - facing_yaw(now.face_x, now.face_z);
		dyaw = std::remainder(dyaw, kTwoPi);
		c.dyaw = static_cast<combat::Real>(dyaw);
		const combat::Real moved_sq = c.dx * c.dx + c.dy * c.dy + c.dz * c.dz;
		if (moved_sq > kCorrectionMinM * kCorrectionMinM || std::fabs(c.dyaw) > kCorrectionMinRad) {
			corrections_.push_back(c);
		}
	}
}

void ClientSession::keep_drawn(const combat::State &present) {
	drawn_.resize(static_cast<size_t>(std::clamp<int32_t>(present.actor_count, 0, combat::kMaxActors)));
	for (size_t i = 0; i < drawn_.size(); ++i) {
		const combat::ActorState &a = present.actors[i];
		drawn_[i] = DrawnActor{a.active, a.pos, a.face_x, a.face_z};
	}
	drawn_tick_ = present.tick;
}

bool ClientSession::send_id(MessageId id) {
	ByteWriter w;
	write_id(w, id);
	return send(kChannelReliable, w.data());
}

} // namespace net
