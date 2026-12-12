// The lobby (#683, docs/architecture-online.md section 6): logins, squads by invite, ready, and the queue that
// starts a raid. It runs over any Transport, on that transport's Clock, on channel 0 only; a packet on channel 1, a
// malformed one, or anything before a welcome ends the connection. It starts no process and touches no file: a raid
// goes to a RaidStarter, a save to a SaveStore (#684 writes both for real; the tests use in-memory fakes).
//
// Squads: everyone is a squad of one and its leader. The leader invites (at most squad_size), the invited accepts
// or declines, anyone leaves; the oldest member leads when the leader leaves or drops. A squad whose members are all
// ready is queued. The raid starts when `squads` teams are queued, or queue_wait_s after the first squad was; an
// emptied queue resets the clock. Bot fill (#1019): a raid that starts on the timer short of `squads` teams asks the
// starter for bot squads of squad_size up to `squads` (RaidRequest::bot_squads), at bot_fill's level; a full queue
// starts at once with none. The teams go to the RaidStarter as teams 1 to n in queue order, their players are
// marked in that raid, and each gets raid_start {port, ticket} when the starter reports the raid ready. A result,
// or the raid's end, brings a player back. A player who drops in the lobby leaves their squad and is gone.
//
// Fill squad (#1378; Arc Raiders' "on, matchmaking adds randoms; off, you queue at your size"). It is the squad's
// choice, its leader's: each ready carries it and the lobby keeps the leader's. A queue's teams are its squads,
// oldest first, each fill-on squad joining the oldest fill-on team it fits in whole (at most squad_size players)
// and a fill-off squad alone. The teams are what the start counts and what the raid gets; the squads themselves are
// never merged, so after the raid each player is back in their own.
//
// Developer maps (#1468). A lobby started --mode developer (LobbyConfig::developer) takes the map a squad picked: each
// ready carries a preset (the game's raid.gd FLOORS id, "" for the server's level) and the lobby keeps the leader's,
// as with Fill squad. A raid's request carries the oldest queued squad's preset and takes only the squads queued on
// it (the view's queue counts those teams); the rest wait for the next. There a preset with anything but a-z, 0-9 and
// _ is refused ("preset") and the ready not taken. A normal lobby ignores the preset: every request's is "".
//
// Rejoining (#689, section 6's Disconnect). A player who drops in a raid stays marked in it. A hello with a name
// marked in a raid (after a drop, or replacing a connection still open) gets its welcome and at once raid_start
// {port, ticket} with a fresh ticket the starter hands the raid (RaidStarter::reissue); before the raid is ready its
// own ready report sends the first ticket instead.
//
// A raid's end (#1886). The starter settles a result into the save before it reports it, and the save keeps it as
// last_raid until it is shown (SaveStore::take_result). A player connected at their result (or the raid's end) gets
// raid_result, the result marked shown, then save {rev, rid 0, text} with the save after it. A player away gets
// nothing then: their next login, from this lobby or one started later on the same saves, gets raid_result right
// after the welcome, once, then save.
//
// Friends (#1269, src/lobby_friends.cpp). A player asks a name (friend_request); the asked accepts or declines; either
// removes the other later, and a remove also takes back a request still waiting. The lists (friends, requests_in,
// requests_out) are in each player's save, so a request reaches a player who is offline and waits for their next
// login; the lobby is the only writer. A request to a name nobody has logged in by is refused in words, as every
// friend refusal is (the client shows the text as it is). Asking someone who already asked you makes you friends.
// Each player gets `friends` (their friends with online and in-raid, both request lists) after their welcome, on
// every change to their lists and whenever a friend logs in, drops, enters a raid or comes back. Friend messages
// are taken in a raid too.
//
// Skills (#1575, net/skills.h). The server's save owns what a player has learned and binds: skill (learn or unlearn
// a node of the save's class) and skill_bar (the five slots' node ids: Q, E, R, then two empty) are checked by the
// SaveStore against the class tree's rules and written, refused in words otherwise, and never in a raid. Each player
// gets `skills` (class, learned nodes, bar, points free) after their welcome, after each change and after a profile
// change. A raid spawns each player with its save's locks, bar and learned nodes (skills_v2 step 7: the loadout's
// passives; FileSaveStore::raid_skills).
//
// Account requests (#1889, net/account.h, src/lobby_account.cpp). A player's account {rid, rev, op, args} goes to the
// SaveStore, which checks it against the save's rev and the op's rules and writes it with its journal row; the player
// gets save {rev, rid, text} with the save after it, or refused {about: account, text}. In a raid it is refused "In a
// raid." and the store is not asked. An account message is its own codec (encode_account); one that does not decode,
// or comes before the welcome, ends the connection as any malformed packet does. The market (#1799): market_query
// answers market {text: the view} or refused {about: market_query}; in a raid "In a raid.".
//
// A hello is checked in this order (#839): its content against the server's (check_hello), refused `version` for
// the protocol, core version or a state size and `data: <file>` for a content file; then its name, then its code.
#pragma once

#include "net/protocol.h"
#include "net/transport.h"

#include "combat/phase1_contract.h"

#include <map>
#include <set>
#include <string>
#include <string_view>
#include <vector>

namespace net {

// ---- The lobby. ----

struct QueueRule {
	uint32_t squad_size = 0;      // max players per team/squad (1 = Solos, 3 = Trios)
	uint32_t min_squads = 0;      // min teams required when bot_fill is disabled (0 = use squads)
	uint32_t squads = 0;          // target teams per raid (12 = Solos, 5 = Trios)
	uint32_t queue_wait_s = 0;    // timer limit before launching (0 = LobbyConfig::queue_wait_s)
	uint32_t raid_duration_s = 0; // target match duration in seconds (720..900 for macro queues)
	bool open_gear_entry = true;  // true = bypass gear brackets (Zero-to-Hero)
	bool fill_squad = false;      // whether random squad fill is supported
};

struct LevelPolicy {
	std::string tier;             // "frontier", "high_risk", or "legacy"
	std::string queue;            // key into LobbyConfig::queues (e.g. "macro_solos", "macro_trios")
	bool allow_bot_fill = true;   // Frontier allows off-peak bot-fill; High-Risk strictly refuses it
	bool verified_raider_required = false;
	bool open_gear_entry = true;
	std::string floor;            // normalized map id passed to roster/client
};

// poses/net.json's "lobby" object: required core fields plus optional Epic 11 queue/policy maps.
struct LobbyConfig {
	uint32_t squads = 0;       // queued squads that start a raid at once; also the most a raid takes
	uint32_t squad_size = 0;   // members a squad holds at most
	uint32_t queue_wait_s = 0; // a raid starts this long after the first squad was queued
	int32_t bot_fill = -1;     // "bot_fill": the BotLevel a short raid's bot squads play at; -1 when not enabled (#1019)
	std::string join_code;     // empty: none asked
	bool developer = false;    // combat_server lobby --mode developer (#1363), never net.json: presets are played (#1468)
	std::vector<std::string> public_levels; // named raid presets a normal lobby may queue alongside its default level
	// #2000, gear-score brackets: "brackets" {bounds, names, merge_s}. A squad's bracket is its highest member's kit
	// value's: the count of bounds at or under it. A raid takes squads of the first queued squad's bracket only, and
	// one more bracket each side for every merge_s the queue has waited. No bounds: one bracket for all.
	std::vector<int64_t> bracket_bounds;
	uint32_t bracket_merge_s = 0;
	bool open_gear_entry = false;
	std::map<std::string, QueueRule> queues;
	std::map<std::string, LevelPolicy> level_policies;
};
bool parse_lobby_config(std::string_view json_text, LobbyConfig &out, std::string &error);
bool load_lobby_config(const std::string &path, LobbyConfig &out, std::string &error);
bool resolve_queue_rule(const LobbyConfig &config, const std::string &preset, std::string &queue_id, QueueRule &out);
const LevelPolicy *resolve_level_policy(const LobbyConfig &config, const std::string &preset);
bool preset_allows_bot_fill(const LobbyConfig &config, const std::string &preset);
bool preset_uses_open_gear_entry(const LobbyConfig &config, const std::string &preset);

// A save's friends lists (#1269): names as the lobby canonicalised them, sorted.
struct FriendLists {
	std::vector<std::string> friends;
	std::vector<std::string> requests_in;  // who asked this player
	std::vector<std::string> requests_out; // whom this player asked
};

// One account request (#1889, net/account.h): its op ("move") and its arguments as JSON text (an object).
struct AccountOp {
	std::string op;
	std::string args;
};

// Loads or creates a player's save; the summary is JSON text the client shows (#684 owns the format).
class SaveStore {
public:
	virtual ~SaveStore() = default;
	// Per-account bearer token verification (optional; default true for in-memory test fakes).
	virtual bool verify_token(std::string_view /*name*/, std::string_view /*token*/) { return true; }
	virtual std::string open(std::string_view name) = 0;
	// The profile message (#874): sets a choice field of `name`'s save; "" when done, else the refusal's reason.
	virtual std::string set_choice(std::string_view name, std::string_view field, std::string_view value) = 0;
	// The friends lists of `name`'s save (#1269). False when there is no such save: nobody has logged in by `name`.
	virtual bool friends(std::string_view name, FriendLists &out) = 0;
	// Writes them into `name`'s save; false when there is no such save or it cannot be written.
	virtual bool set_friends(std::string_view name, const FriendLists &lists) = 0;
	// The skill messages (#1575): learn or unlearn a node ("" unlearns the path), set the bar; "" when done, else the
	// refusal in words. skills(): what the skills message carries, "" without a save (FileSaveStore's notes). A store
	// without skill trees (the lobby tests' fakes) refuses both and sends nothing.
	virtual std::string learn(std::string_view, std::string_view, bool) { return kNoSkillTrees; }
	virtual std::string set_skill_bar(std::string_view, const std::vector<std::string> &) { return kNoSkillTrees; }
	virtual std::string skills(std::string_view) { return {}; }
	// A raid's end (#1886): take_result gives the raid_result text of the save's last raid when it was never shown,
	// and marks it shown; "" when there is none. save_text gives the save's text, as the welcome carries it, and its
	// rev; false without a save. A store that keeps neither (the lobby tests' fakes) gives "" and false.
	virtual std::string take_result(std::string_view) { return {}; }
	virtual bool save_text(std::string_view, uint64_t &, std::string &) { return false; }
	// A row in the journal that changes no save (#1888, net/journal.h): `op` "ready" when a player turns ready on. The
	// lobby touches no file: FileSaveStore writes it, a store without a journal does nothing.
	virtual void note(std::string_view, std::string_view) {}
	// #2000: the gold value of `name`'s kit, worn and in the bag (what they risk); 0 without saves.
	virtual int64_t kit_value(std::string_view) { return 0; }
	// #1995: why `name` may not ready ("" when they may): a worn item broken. A store without saves never refuses.
	virtual std::string ready_refusal(std::string_view) { return {}; }
	virtual bool verified_raider(std::string_view name) = 0;
	// An account request (#1889, net/account.h) made against the save's `rev`: "" when done, else the refusal in
	// words. A store without the account rules (the lobby tests' fakes) refuses it.
	virtual std::string account(std::string_view, uint64_t, uint32_t, const AccountOp &) { return kNoAccount; }
	// The market's view for `name` as JSON text in `out` (#1799, net/market.h market_view): "" when given, else the
	// refusal in words (below the market's level, a developer). A store without a market refuses.
	virtual std::string market_view(std::string_view, std::string &) { return kNoMarket; }
	static constexpr const char *kNoSkillTrees = "This server keeps no skills.";
	static constexpr const char *kNoAccount = "This server keeps no stash.";
	static constexpr const char *kNoMarket = "This server has no market.";
};

struct RaidSquad {
	uint8_t team = 0; // 1 to n, in queue order
	std::vector<std::string> names;
};

struct RaidRequest {
	uint32_t raid = 0; // the lobby's id for it, from 1
	std::vector<RaidSquad> squads;
	std::string preset; // #1468: the map its squads picked on a developer lobby; "" the server's level
	// Bot fill (#1019): this many squads of bot_squad_size in-sim bots at bot_level, teams squads.size() + 1 on.
	uint32_t bot_squads = 0;
	uint32_t bot_squad_size = 0;
	int32_t bot_level = -1;
};

struct RaidTicket {
	std::string name;
	uint64_t ticket = 0;
};

// What a raid said, through its starter: ready (port and one ticket a player), a player's result, or its end
// (everyone still in it comes back with `text`; a raid that crashed ends too).
struct RaidReport {
	enum class Kind : uint8_t { kReady,
		kResult,
		kEnd };
	Kind kind = Kind::kEnd;
	uint32_t raid = 0;
	uint16_t port = 0;               // kReady
	std::vector<RaidTicket> tickets; // kReady
	std::string name;                // kResult
	std::string text;                // kResult, kEnd
};

class RaidStarter {
public:
	virtual ~RaidStarter() = default;
	virtual void start(const RaidRequest &request) = 0;
	// A fresh ticket for `name` in the lobby's raid `raid`, who logged in again (#689): the raid takes it, and the
	// player's old one stops working. False when that raid is not ready yet, has ended, or cannot be told.
	virtual bool reissue(uint32_t raid, const std::string &name, uint16_t &port, uint64_t &ticket) = 0;
	// Append what the raids reported since the last poll, oldest first.
	virtual void poll(std::vector<RaidReport> &reports) = 0;
};

// A peer that sends no hello within kHelloTimeoutMs of connecting is disconnected.
constexpr int64_t kHelloTimeoutMs = kPeerTimeoutMs;

class Lobby {
public:
	// `config` as parse_lobby_config leaves it (every number at least 1).
	// `texts`: the content this server runs; a client's hello must match it (check_hello) before its name and code
	// are looked at.
	Lobby(Transport &transport, RaidStarter &starter, SaveStore &saves, LobbyConfig config,
			const combat::PoseTexts &texts);

	// Take what arrived and what the raids reported, start a raid when one is due, send each player whose view
	// changed their new view.
	void update();

	// Pins a file beside the sim's in this server's hello (#1891, kPinnedFiles): a client's must hash the same.
	void pin(const std::string &name, std::string_view text) { pin_text(hello_, name, text); }

	size_t online() const { return by_peer_.size(); }
	// The raid `name` is in; 0 when in the lobby or unknown.
	uint32_t raid_of(std::string_view name) const;

private:
	struct Player {
		PeerId peer = kNoPeer; // kNoPeer: dropped while in a raid
		uint32_t squad = 0;
		bool ready = false;
		bool fill = false; // Fill squad as their last ready said it, kept while they lead (#1378)
		std::string preset; // the map their last ready picked; likewise (#1468)
		std::string class_id = "sword"; // active class id mirrored for squadmates
		uint32_t raid = 0;
		std::set<std::string> invites; // from whom
		FriendLists friends;           // their save's, read at login and kept in step with it (#1269)
	};

	void on_packet(PeerId peer, std::span<const uint8_t> bytes);
	void on_hello(PeerId peer, const LobbyMessage &hello);
	void rejoin(const std::string &name);
	void on_request(const std::string &name, const LobbyMessage &request);
	std::string invite(const std::string &name, std::string_view whom);
	std::string accept(const std::string &name, std::string_view from);
	// Friends (#1269, src/lobby_friends.cpp). Each verb returns "" or the refusal's words.
	std::string on_friend(const std::string &name, const LobbyMessage &request);
	std::string friend_request(const std::string &name, const std::string &whom);
	std::string friend_accept(const std::string &name, const std::string &from);
	void friend_decline(const std::string &name, const std::string &from);
	void friend_remove(const std::string &name, const std::string &whom);
	bool friends_of(const std::string &name, FriendLists &out);
	bool keep_friends(const std::string &name, const FriendLists &lists);
	void touch_friends(const std::string &name);
	FriendsView friends_view(const std::string &name) const;
	// The skill messages (#1575): "" or the refusal's words; send_skills sends `name` the save's skills.
	std::string on_skill(const std::string &name, const LobbyMessage &request);
	void send_skills(const std::string &name);
	void on_drop(PeerId peer);
	void kick(PeerId peer);
	void on_report(const RaidReport &report);
	void come_back(const std::string &name, const std::string &text);
	void send_save(const std::string &name, uint32_t rid = 0); // #1886: the save message; rid the request it answers
	void on_account(const std::string &name, const AccountMessage &request); // #1889
	void on_market_query(const std::string &name); // #1799: the market's view, or a refusal
	void forget(const std::string &name);

	void solo(const std::string &name);
	void join(const std::string &name, uint32_t squad);
	void leave(const std::string &name);
	void requeue(uint32_t squad);
	bool squad_has_access(uint32_t squad, const std::string &preset) const;
	bool fills(uint32_t squad) const;
	const std::string &preset_of(uint32_t squad) const; // its leader's (#1468)
	// The next raid's teams (#1378): indexes into queue_, each team's oldest first, the teams in queue order; only the
	// squads queued on the oldest one's preset (#1468).
	// #2000: `anchor` (an index into queue_) picks the map and the bracket: queue_[anchor]'s.
	std::vector<std::vector<size_t>> queued_teams(size_t anchor = 0) const;
	void start_due();

	void touch_squad(uint32_t squad);
	void flush();
	LobbyView view_of(const std::string &name, const std::vector<std::string> &online, uint32_t teams) const;
	void send(PeerId peer, const LobbyMessage &message);
	void turn_away(PeerId peer, std::string reason);

	Transport &transport_;
	RaidStarter &starter_;
	SaveStore &saves_;
	LobbyConfig config_;
	Hello hello_; // this server's: what check_hello compares a client's with

	std::map<PeerId, int64_t> waiting_;     // connected, no hello yet: since when (us)
	std::map<PeerId, std::string> by_peer_; // welcomed
	std::map<std::string, Player, std::less<>> players_;
	std::map<uint32_t, std::vector<std::string>> squads_; // members oldest first: [0] leads
	std::vector<std::pair<uint32_t, int64_t>> queue_;      // (squad, queued at us), oldest first
	std::map<uint32_t, int32_t> squad_bracket_;            // #2000: a queued squad's bracket, set when it is queued
	int32_t bracket_of(int64_t kit_value) const;
	int64_t queue_since_us_ = -1;                          // the clock: -1 when nothing is queued
	int64_t last_queue_tick_s_ = -1;                       // last integer second broadcast for queue countdown
	uint32_t next_squad_ = 1;
	uint32_t next_raid_ = 1;

	std::set<std::string> changed_; // players whose view changed
	bool all_changed_ = false;      // the online list or the queue changed: everyone's view did
	std::set<std::string> friends_changed_; // players whose friends message changed (#1269)
};

} // namespace net
