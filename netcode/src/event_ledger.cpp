// The event ledger (#680): see net/event_ledger.h.
#include "net/event_ledger.h"

#include "combat/state.h"

#include <fstream>
#include <iterator>
#include <nlohmann/json.hpp>

namespace net {

namespace {

constexpr uint32_t kMaxMatchTicks = 30; // half a second either way: past that a slid event is another event

bool same_key(const combat::Event &a, const combat::Event &b) {
	return a.type == b.type && a.actor == b.actor && a.other == b.other && a.move == b.move && a.hazard == b.hazard &&
			a.projectile == b.projectile;
}

uint64_t distance(uint64_t a, uint64_t b) {
	return a > b ? a - b : b - a;
}

bool read_policy(const nlohmann::json &value, EventPolicy &out) {
	if (value == "predict") {
		out = EventPolicy::kPredict;
	} else if (value == "confirmed") {
		out = EventPolicy::kConfirmed;
	} else {
		return false;
	}
	return true;
}

} // namespace

bool parse_event_config(std::string_view json_text, EventConfig &out, std::string &error) {
	const nlohmann::json doc = nlohmann::json::parse(json_text, nullptr, false);
	if (doc.is_discarded() || !doc.is_object()) {
		error = "net.json: not a JSON object";
		return false;
	}
	const auto match = doc.find("event_match_ticks");
	if (match == doc.end() || !match->is_number_unsigned() || match->get<uint64_t>() > kMaxMatchTicks) {
		error = "net.json: \"event_match_ticks\" must be 0 to " + std::to_string(kMaxMatchTicks);
		return false;
	}
	const auto table = doc.find("event_policy");
	EventConfig parsed;
	parsed.match_ticks = static_cast<uint32_t>(match->get<uint64_t>());
	EventPolicy all = EventPolicy::kPredict;
	if (table == doc.end() || !table->is_object() || !table->contains("default") || !read_policy(table->at("default"), all)) {
		error = "net.json: \"event_policy\" needs \"default\": \"predict\" or \"confirmed\"";
		return false;
	}
	parsed.policy.fill(all);
	parsed.player_ko = all;
	for (const auto &[name, value] : table->items()) {
		int type = -1;
		for (int t = 0; t < combat::EV_COUNT && type < 0; ++t) {
			type = name == combat::event_name(t) ? t : -1;
		}
		EventPolicy p = all;
		if (!read_policy(value, p) || (type < 0 && name != "default" && name != "player_ko")) {
			error = "net.json: \"event_policy\": \"" + name + "\" needs an event name and predict or confirmed";
			return false;
		}
		if (type >= 0) {
			parsed.policy[static_cast<size_t>(type)] = p;
		} else if (name == "player_ko") {
			parsed.player_ko = p;
		}
	}
	out = parsed;
	return true;
}

bool load_event_config(const std::string &path, EventConfig &out, std::string &error) {
	std::ifstream file(path, std::ios::binary);
	if (!file) {
		error = "cannot read " + path;
		return false;
	}
	const std::string text((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
	return parse_event_config(text, out, error);
}

EventLedger::EventLedger(EventConfig config) :
		config_(config) {}

void EventLedger::deliver(const SinkFrame &frame) {
	for (Entry &e : entries_) {
		e.matched = false;
	}
	for (const combat::Event &e : frame.confirmed) {
		take(e, true, frame);
	}
	for (const combat::Event &e : frame.predicted) {
		take(e, false, frame);
	}
	// What the confirmed timeline lacked for match_ticks is retracted; the rest waits.
	std::vector<Entry> kept;
	kept.reserve(entries_.size());
	for (const Entry &e : entries_) {
		if (!e.matched && e.tick <= frame.skipped_through) {
			continue; // a snapshot replaced its tick: never confirmable, so it stays as played (final)
		}
		if (!e.matched && e.tick + config_.match_ticks <= frame.confirmed_tick) {
			emit(e.event, e.id, frame.present_tick, true);
			++retracts_;
		} else {
			kept.push_back(e);
		}
	}
	entries_ = std::move(kept);
}

std::vector<DeliveredEvent> EventLedger::drain() {
	std::vector<DeliveredEvent> out;
	out.swap(out_);
	return out;
}

EventPolicy EventLedger::policy(const combat::Event &e, const combat::State &state) const {
	if (e.type < 0 || e.type >= combat::EV_COUNT) {
		return EventPolicy::kConfirmed; // an event this build has no row for is never guessed at
	}
	const bool player = e.actor >= 0 && e.actor < combat::kMaxActors && state.actors[e.actor].player_slot >= 0;
	if (e.type == combat::EV_KO && player) {
		return config_.player_ko;
	}
	return config_.policy[static_cast<size_t>(e.type)];
}

size_t EventLedger::find_match(const combat::Event &e) const {
	size_t best = entries_.size();
	for (size_t i = 0; i < entries_.size(); ++i) {
		const Entry &c = entries_[i];
		if (c.matched || !same_key(c.event, e) || distance(c.tick, e.tick) > config_.match_ticks) {
			continue;
		}
		const bool nearer = best == entries_.size() || distance(c.tick, e.tick) < distance(entries_[best].tick, e.tick) ||
				(distance(c.tick, e.tick) == distance(entries_[best].tick, e.tick) && c.tick < entries_[best].tick);
		best = nearer ? i : best;
	}
	return best;
}

void EventLedger::take(const combat::Event &e, bool final, const SinkFrame &frame) {
	const size_t i = find_match(e);
	if (i < entries_.size()) {
		if (final) { // its tick is confirmed and its event will not come again
			entries_.erase(entries_.begin() + static_cast<std::ptrdiff_t>(i));
		} else {
			entries_[i].tick = e.tick;
			entries_[i].matched = true;
		}
		return;
	}
	if (!final && policy(e, frame.state) == EventPolicy::kConfirmed) {
		return; // held until its tick is confirmed
	}
	const uint64_t id = next_id_++;
	emit(e, id, frame.present_tick, false);
	if (!final) {
		entries_.push_back(Entry{e, id, e.tick, true});
	}
}

void EventLedger::emit(const combat::Event &e, uint64_t id, uint64_t present, bool retract) {
	out_.push_back(DeliveredEvent{e, id, present > e.tick ? present - e.tick : 0, retract});
}

} // namespace net
