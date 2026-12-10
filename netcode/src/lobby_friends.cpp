// The lobby's friends (#1269, docs/architecture-online.md section 6; the rules are in net/lobby.h's header). The
// lists live in the saves: a player who is here has theirs in Player::friends, kept in step with the save on every
// write; anyone else's is read from and written to their save. A change writes the other player's save first and
// this player's second, so a save that cannot be written refuses the verb with this player's lists untouched.
#include "net/lobby.h"

#include <algorithm>

namespace net {

namespace {

bool holds(const std::vector<std::string> &names, const std::string &name) {
	return std::binary_search(names.begin(), names.end(), name);
}

void put(std::vector<std::string> &names, const std::string &name) {
	const auto at = std::lower_bound(names.begin(), names.end(), name);
	if (at == names.end() || *at != name) {
		names.insert(at, name);
	}
}

bool take(std::vector<std::string> &names, const std::string &name) {
	const auto at = std::lower_bound(names.begin(), names.end(), name);
	if (at == names.end() || *at != name) {
		return false;
	}
	names.erase(at);
	return true;
}

const char *const kNotSaved = "The friends list could not be saved.";

} // namespace

std::string Lobby::on_friend(const std::string &name, const LobbyMessage &request) {
	std::string other;
	if (!canonical_name(request.name, other)) {
		return "That is not a player's name: 3 to 16 letters, digits, _ or -.";
	}
	if (request.id == MessageId::kFriendRequest) {
		return friend_request(name, other);
	}
	if (request.id == MessageId::kFriendAccept) {
		return friend_accept(name, other);
	}
	if (request.id == MessageId::kFriendDecline) {
		friend_decline(name, other);
	} else {
		friend_remove(name, other);
	}
	return {};
}

std::string Lobby::friend_request(const std::string &name, const std::string &whom) {
	FriendLists mine = players_.at(name).friends;
	FriendLists theirs;
	if (whom == name) {
		return "You cannot add yourself.";
	}
	if (holds(mine.friends, whom)) {
		return whom + " is already your friend.";
	}
	if (holds(mine.requests_in, whom)) { // they asked first: this is the yes
		return friend_accept(name, whom);
	}
	if (holds(mine.requests_out, whom)) {
		return "You already asked " + whom + ".";
	}
	if (!friends_of(whom, theirs)) {
		return "No player is named " + whom + ".";
	}
	if (mine.friends.size() + mine.requests_out.size() >= kMaxFriends) {
		return "Your friends list is full.";
	}
	if (theirs.requests_in.size() >= kMaxFriends) {
		return whom + " has too many requests waiting.";
	}
	put(theirs.requests_in, name);
	put(mine.requests_out, whom);
	return keep_friends(whom, theirs) && keep_friends(name, mine) ? std::string() : kNotSaved;
}

std::string Lobby::friend_accept(const std::string &name, const std::string &from) {
	FriendLists mine = players_.at(name).friends;
	FriendLists theirs;
	if (!holds(mine.requests_in, from)) {
		return from + " has not asked to be your friend.";
	}
	if (!friends_of(from, theirs)) { // their save is gone: the request with it
		take(mine.requests_in, from);
		keep_friends(name, mine);
		return "No player is named " + from + ".";
	}
	if (mine.friends.size() >= kMaxFriends) {
		return "Your friends list is full.";
	}
	if (theirs.friends.size() >= kMaxFriends) {
		return from + "'s friends list is full.";
	}
	take(mine.requests_in, from);
	take(mine.requests_out, from);
	take(theirs.requests_out, name);
	take(theirs.requests_in, name);
	put(mine.friends, from);
	put(theirs.friends, name);
	return keep_friends(from, theirs) && keep_friends(name, mine) ? std::string() : kNotSaved;
}

void Lobby::friend_decline(const std::string &name, const std::string &from) {
	FriendLists mine = players_.at(name).friends;
	FriendLists theirs;
	if (!take(mine.requests_in, from)) {
		return;
	}
	if (friends_of(from, theirs) && take(theirs.requests_out, name)) {
		keep_friends(from, theirs);
	}
	keep_friends(name, mine);
}

void Lobby::friend_remove(const std::string &name, const std::string &whom) {
	FriendLists mine = players_.at(name).friends;
	FriendLists theirs;
	const bool was_friend = take(mine.friends, whom);
	const bool had_asked = take(mine.requests_out, whom);
	if (!was_friend && !had_asked) {
		return;
	}
	if (friends_of(whom, theirs)) {
		const bool unfriended = take(theirs.friends, name);
		const bool unasked = take(theirs.requests_in, name);
		if (unfriended || unasked) {
			keep_friends(whom, theirs);
		}
	}
	keep_friends(name, mine);
}

bool Lobby::friends_of(const std::string &name, FriendLists &out) {
	const auto it = players_.find(name);
	if (it != players_.end()) {
		out = it->second.friends;
		return true;
	}
	return saves_.friends(name, out);
}

bool Lobby::keep_friends(const std::string &name, const FriendLists &lists) {
	if (!saves_.set_friends(name, lists)) {
		return false;
	}
	const auto it = players_.find(name);
	if (it != players_.end()) {
		it->second.friends = lists;
		friends_changed_.insert(name);
		if (it->second.peer != kNoPeer && it->second.raid == 0) {
			send_save(name); // Keep client saveRev in sync with set_friends() write (#1894).
		}
	}
	return true;
}

// `name` logged in, dropped, entered a raid or came back: each friend who is here sees it.
void Lobby::touch_friends(const std::string &name) {
	for (const std::string &f : players_.at(name).friends.friends) {
		if (players_.count(f) != 0) {
			friends_changed_.insert(f);
		}
	}
}

FriendsView Lobby::friends_view(const std::string &name) const {
	const FriendLists &lists = players_.at(name).friends;
	FriendsView view;
	for (const std::string &f : lists.friends) {
		const auto it = players_.find(f);
		const bool online = it != players_.end() && it->second.peer != kNoPeer;
		view.list.push_back({f, online, online && it->second.raid != 0});
	}
	view.requests_in = lists.requests_in;
	view.requests_out = lists.requests_out;
	return view;
}

} // namespace net
