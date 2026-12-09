// The event ledger (#680, docs/architecture-online.md section 4, Events through a re-simulated tick): the client
// session's EventSink. The predicted world re-emits a tick's events every advance until the tick is confirmed (about
// 8 times at 80 ms); the ledger turns them into what the game plays: each event once, with an id and how late it is,
// and a retract when an event the game played did not happen.
//
// Each advance it takes the final events of the newly confirmed ticks, then the predicted events of every tick after,
// in that order (the timeline). An event's key is its type, actor, other, move, hazard and projectile: not its tick,
// its values or its frame data. Each timeline event is matched to an entry not yet matched this advance with the same
// key whose tick is within event_match_ticks of its own; the nearest wins (the older on a tie); a match moves the
// entry to the event's tick, so a hit that slid a tick is still the same hit.
// - An unmatched event is delivered with a fresh id and late = the present tick minus its tick, and enters the
//   ledger, when its type's policy is `predict` or it is final. A `confirmed`-policy event on a predicted tick is
//   held: it is delivered once its tick is confirmed, never retracted.
// - An entry matched by a final event is final: its event will not be emitted again, so it leaves the ledger.
// - An entry not matched this advance whose tick is event_match_ticks or more at or before the confirmed tick did
//   not happen: a retract carrying the original event and its id is delivered, and the entry leaves the ledger.
#pragma once

#include "net/client_session.h"

#include "combat/events.h"

#include <array>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace net {

enum class EventPolicy : uint8_t {
	kPredict,   // delivered as soon as it is on the timeline, retracted if the confirmed timeline lacks it
	kConfirmed, // delivered only once its tick is confirmed
};

// poses/net.json's "event_match_ticks" and "event_policy": every event type's policy, a player's KO apart.
struct EventConfig {
	uint32_t match_ticks = 0;
	std::array<EventPolicy, combat::EV_COUNT> policy{};
	EventPolicy player_ko = EventPolicy::kPredict; // EV_KO whose actor is a player
};
// "event_policy" maps "default", an event name (combat::event_name) or "player_ko" to "predict" or "confirmed";
// "default" is required, a name it does not know is refused.
bool parse_event_config(std::string_view json_text, EventConfig &out, std::string &error);
bool load_event_config(const std::string &path, EventConfig &out, std::string &error);

// One event for the game. A retract carries the event it takes back and that event's id.
struct DeliveredEvent {
	combat::Event event;
	uint64_t id = 0;
	uint64_t late = 0; // ticks between the event's tick and the present when it was delivered
	bool retract = false;
};

class EventLedger final : public EventSink {
public:
	explicit EventLedger(EventConfig config);

	void deliver(const SinkFrame &frame) override;
	// The events delivered since the last drain, in order.
	std::vector<DeliveredEvent> drain();

	size_t entries() const { return entries_.size(); }  // events delivered and not yet final or retracted
	uint64_t retracts() const { return retracts_; }      // retracts delivered so far

private:
	struct Entry {
		combat::Event event; // as delivered
		uint64_t id = 0;
		uint64_t tick = 0;   // where the timeline last had it
		bool matched = false; // this advance
	};

	EventPolicy policy(const combat::Event &e, const combat::State &state) const;
	// The unmatched entry with e's key nearest e's tick within match_ticks; entries_.size() when none.
	size_t find_match(const combat::Event &e) const;
	void take(const combat::Event &e, bool final, const SinkFrame &frame);
	void emit(const combat::Event &e, uint64_t id, uint64_t present, bool retract);

	EventConfig config_;
	std::vector<Entry> entries_; // in delivery order
	std::vector<DeliveredEvent> out_;
	uint64_t next_id_ = 1;
	uint64_t retracts_ = 0;
};

} // namespace net
