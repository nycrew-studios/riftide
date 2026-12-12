// Server-driven bots (culling hardening): the server runs the bot brains on its whole world and streams what they
// chose as input records, so a culled client, whose world lacks what its player cannot see, never runs a brain.
#include "combat/world.h"

namespace combat {

void World::think_bots(std::vector<BotInput> &out) {
	out.clear();
	if (state_.descent != DESCENT_RUNNING) { // as step(): after the descent's end nothing decides anything
		return;
	}
	const uint64_t t = state_.tick + 1;
	bot_sink_ = &out;
	run_bots(t);
	bot_sink_ = nullptr;
	for (BotInput &b : out) {
		PendingInput *p = pending_for(b.actor, t);
		if (p == nullptr) {
			continue;
		}
		b.move_x = p->move_x;
		b.move_z = p->move_z;
		b.yaw = p->yaw;
		b.pitch = p->pitch;
		b.has_aim_yaw = p->has_aim_yaw;
		b.aim_yaw = p->aim_yaw;
		b.commands = p->commands;
		b.order_target = p->order_target;
		b.cursor = p->cursor;
		// Taken back out: the caller pushes the input again, as every client will.
		p->has_order = false;
		p->order_target = -1;
		p->cursor = {};
		p->has_move = false;
		p->move_x = 0;
		p->move_z = 0;
		p->pitch = 0;
		p->has_aim_yaw = false;
		p->aim_yaw = 0;
		p->commands = 0;
	}
}

void World::bot_raid_action(uint64_t t, int i, const RaidAction &a) {
	if (bot_sink_ == nullptr) {
		push_raid_action(t, i, a);
		return;
	}
	for (auto it = bot_sink_->rbegin(); it != bot_sink_->rend(); ++it) {
		if (it->actor == i) {
			if (!it->has_raid_action) { // one a tick: an input record carries one
				it->has_raid_action = true;
				it->raid_action = a;
			}
			return;
		}
	}
}

} // namespace combat
