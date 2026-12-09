// The stash's account ops (#1890): put, quick, sort and free_kit. See net/account.h; the rules and words are
// game/raid/stash.gd's, which stays offline's until #1895.
#include "net/account.h"

#include "account_detail.h"
#include "saves_detail.h"

#include "combat/raid.h"
#include "combat/stacks.h"

#include <algorithm>
#include <tuple>

namespace net {

using account_detail::Location;
using nlohmann::json;

namespace {

// Stash.SORT_KINDS: an item of another kind sorts before them all (find's -1), as offline.
constexpr const char *kSortKinds[] = {"weapon", "armour", "potion", "valuable", "key"};

json with_count(const json &item, int32_t n) {
	json out = item;
	out.erase("count");
	if (n > 1) {
		out["count"] = n;
	}
	return out;
}

// The first empty slot of a stash or bag list of `capacity` (a list may be shorter: past its end is empty).
std::optional<size_t> first_free(const json &list, uint32_t capacity, size_t from = 0) {
	for (size_t i = from; i < capacity; ++i) {
		if (i >= list.size() || list[i].is_null()) {
			return i;
		}
	}
	return std::nullopt;
}

// Stash.quick_target: where the right-click on `at` sends its item ("" when nowhere).
std::string quick_target(const SaveRules &rules, json &save, const Location &at, const json &item) {
	const SaveField &kit = save_detail::kit_field(rules);
	if (at.kind != Location::Kind::kStash) {
		const std::optional<size_t> free = first_free(save[rules.fields[*rules.stash].name], stash_capacity(rules, save));
		return free ? "stash:" + std::to_string(*free) : "";
	}
	const auto made_for = kit.slot_of.find(item["id"].get<std::string>());
	const int group = account_detail::count_of(item) == 1 && made_for != kit.slot_of.end()
			? combat::worn_slot_from_name(made_for->second)
			: -1;
	const json &worn = save[kit.name]["worn"];
	std::string to;
	for (const std::string &slot : kit.worn) {
		if (combat::worn_fits(group, combat::worn_slot_from_name(slot)) &&
				(to.empty() || (!worn[to].is_null() && worn[slot].is_null()))) {
			to = slot;
		}
	}
	if (!to.empty()) {
		return "worn:" + to;
	}
	const std::optional<size_t> bag = first_free(save[kit.name]["bag"], kit.capacity, combat::kSafeBagSlot + 1); // #1999
	return bag ? "bag:" + std::to_string(*bag) : "";
}

std::string quick(const SaveRules &rules, json &save, const json &args, JournalRow &row) {
	const auto loc = args.find("loc");
	if (args.size() != 1 || loc == args.end() || !loc->is_string()) {
		return account::kBadArgs;
	}
	const std::optional<Location> at = account_detail::parse_location(rules, save, loc->get<std::string>());
	const json item = at ? account_detail::item_at(rules, save, *at) : json();
	if (item.is_null()) {
		return "There is nothing there to move.";
	}
	const std::string to = quick_target(rules, save, *at, item);
	if (!to.empty()) {
		return account_detail::move(rules, save, loc->get<std::string>(), to, row);
	}
	return at->kind == Location::Kind::kStash ? "Your bag is full." : "Your inventory is full.";
}

std::string sort(const SaveRules &rules, json &save, const json &args) {
	const auto container = args.find("container");
	if (args.size() != 1 || container == args.end() || (*container != "stash" && *container != "bag")) {
		return account::kBadArgs;
	}
	json &list = *container == "stash" ? save[rules.fields[*rules.stash].name] : save[save_detail::kit_field(rules).name]["bag"];
	const size_t first = *container == "bag" ? combat::kSafeBagSlot + 1 : 0; // #1999: the safe slot stays
	std::vector<std::tuple<int, int32_t, std::string, size_t>> order;
	for (size_t i = first; i < list.size(); ++i) {
		if (list[i].is_null()) {
			continue;
		}
		const std::string id = list[i]["id"].get<std::string>();
		const auto facts = rules.account.items.find(id);
		const std::string kind = facts != rules.account.items.end() ? facts->second.kind : "";
		const auto k = std::find(std::begin(kSortKinds), std::end(kSortKinds), kind);
		const int kind_at = k == std::end(kSortKinds) ? -1 : static_cast<int>(k - std::begin(kSortKinds));
		const int32_t tier = facts != rules.account.items.end() ? facts->second.tier : 0;
		order.emplace_back(kind_at, -tier, id, i);
	}
	std::sort(order.begin(), order.end());
	json sorted = json::array();
	for (size_t i = 0; i < first; ++i) {
		sorted.push_back(i < list.size() ? list[i] : json());
	}
	for (const auto &entry : order) {
		sorted.push_back(list[std::get<3>(entry)]);
	}
	list = std::move(sorted);
	return {};
}

std::string free_kit(const SaveRules &rules, json &save, const json &args, JournalRow &row) {
	if (!args.empty()) {
		return account::kBadArgs;
	}
	const SaveField &kit = save_detail::kit_field(rules);
	if (!save[kit.name]["worn"]["weapon"].is_null()) {
		return "You are already carrying a weapon.";
	}
	std::string starter;
	if (rules.classes) {
		const SaveField &classes = rules.fields[*rules.classes];
		const auto ids = classes.kits.find(save.value(classes.name, std::string()));
		for (const std::string &id : ids != classes.kits.end() ? ids->second : std::vector<std::string>()) {
			const auto slot = kit.slot_of.find(id);
			if (starter.empty() && slot != kit.slot_of.end() && slot->second == "weapon") {
				starter = id;
			}
		}
	}
	if (starter.empty()) {
		return "The Charter has no weapon for your class.";
	}
	const json weapon{{"id", starter}, {"fir", false}};
	save[kit.name]["worn"]["weapon"] = weapon;
	row.items.push_back(save_detail::journal_item(account_detail::listed(weapon), 1, "source:free_kit"));
	return {};
}

} // namespace

bool account_detail::same_item(const json &a, const json &b) {
	return a.is_object() && b.is_object() && a["id"] == b["id"] && a.value("fir", false) == b.value("fir", false);
}

int32_t account_detail::stack_of(const SaveRules &rules, const std::string &id) {
	const SaveField &kit = save_detail::kit_field(rules);
	const auto it = kit.stack_of.find(id);
	return it != kit.stack_of.end() ? std::max(it->second, 1) : 1;
}

std::string account_detail::put(const SaveRules &rules, json &save, const std::string &from_text,
		const std::string &to_text, int32_t want, JournalRow &row) {
	const std::optional<Location> from = parse_location(rules, save, from_text);
	const std::optional<Location> to = parse_location(rules, save, to_text);
	if (!from || !to) {
		return "There is no such slot.";
	}
	const json a = item_at(rules, save, *from);
	const json b = item_at(rules, save, *to);
	if (a.is_null()) {
		return "There is nothing there to move.";
	}
	if (from_text == to_text) {
		return {};
	}
	if (want == 0 && b.is_null()) {
		return move(rules, save, from_text, to_text, row);
	}
	if (!b.is_null() && !same_item(a, b)) {
		return "Those do not stack.";
	}
	const std::string id = a["id"].get<std::string>();
	const int moved = combat::stack_move(stack_of(rules, id), count_of(a), b.is_null() ? 0 : count_of(b), want);
	if (moved <= 0) {
		if (b.is_null()) {
			return "There are not that many.";
		}
		return stack_of(rules, id) > 1 ? "That stack is full." : "Those do not stack.";
	}
	std::string why = refusal(rules, save, with_count(a, moved), *to);
	if (!why.empty()) {
		return why;
	}
	json landed = with_count(a, (b.is_null() ? 0 : count_of(b)) + moved);
	landed.erase("uid"); // #1994: a merge keeps its target's uid, a whole move the item's; a split's part gets a new one
	const json *keeps = !b.is_null() ? &b : moved == count_of(a) ? &a
																 : nullptr;
	if (keeps != nullptr && keeps->contains("uid")) {
		landed["uid"] = (*keeps)["uid"];
	}
	put_at(rules, save, *to, landed);
	put_at(rules, save, *from, moved == count_of(a) ? json() : with_count(a, count_of(a) - moved));
	const json one_move = with_count(a, moved);
	row.items.push_back(save_detail::journal_item(listed(one_move), -1, "move"));
	row.items.push_back(save_detail::journal_item(listed(one_move), 1, "move"));
	return {};
}

std::string account_detail::stash_op(const SaveRules &rules, json &save, const std::string &op, const json &args,
		JournalRow &row) {
	if (op == "put") {
		const auto from = args.find("from");
		const auto to = args.find("to");
		const auto count = args.find("count");
		if (args.size() != 3 || from == args.end() || to == args.end() || count == args.end() || !from->is_string() ||
				!to->is_string() || !count->is_number_integer() || *count < 0 || *count > combat::kMaxStack) {
			return account::kBadArgs;
		}
		return put(rules, save, from->get<std::string>(), to->get<std::string>(), count->get<int32_t>(), row);
	}
	if (op == "quick") {
		return quick(rules, save, args, row);
	}
	if (op == "sort") {
		return sort(rules, save, args);
	}
	return free_kit(rules, save, args, row);
}

} // namespace net
