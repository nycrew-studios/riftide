// FileSaveStore's account requests (#1889): see net/saves.h, account. saves.cpp is past its size limit.
#include "net/saves.h"

#include "account_detail.h"
#include "saves_detail.h"

#include <cstdio>
#include <filesystem>
#include <nlohmann/json.hpp>
#ifndef _WIN32
#include <unistd.h>
#endif

namespace net {

using nlohmann::json;
using save_detail::Loaded;

std::string FileSaveStore::account(std::string_view name_view, uint64_t rev, uint32_t rid, const AccountOp &op) {
	const std::string name(name_view);
	json save;
	if (save_detail::load(*this, name, unix_now_(), save) != Loaded::kOk) {
		return "save";
	}
	if (!save["escrow"].is_null()) {
		return "In a raid.";
	}
	if (save_detail::save_rev(save) != rev) {
		return "stale";
	}
	JournalRow row;
	row.op = op.op;
	row.rid = rid;
	const std::string before = save.dump();
	std::string err;
	// #1798: what is due expires whatever the request's answer, and is written then (a refused request keeps it).
	const bool expired = market_ && op.op.starts_with("market_") && expire(rules_.account.market, *market_, unix_now_());
	const MarketState market_before = market_ ? *market_ : MarketState();
	AccountShared shared{market_.get(), unix_now_()};
	std::string refusal = account::apply(rules_, shared, save, op, row);
	const bool market_changed = market_ && !(*market_ == market_before);
	if (!refusal.empty() || (save.dump() == before && !market_changed)) {
		if (expired && !write_market(nullptr, err)) {
			std::fprintf(stderr, "saves: %s: %s\n", name.c_str(), err.c_str());
		}
		return refusal;
	}
	if (!market_changed) {
		if (!save_detail::write(*this, save, err, std::move(row))) {
			std::fprintf(stderr, "saves: %s: %s\n", name.c_str(), err.c_str());
			return "save";
		}
		return {};
	}
	// #1798: the row, then the market with the save pending, then the save (saves.h, set_market).
	row.name = name;
	row.rev = static_cast<int64_t>(save_detail::save_rev(save) + 1);
	const json pending{{"name", name}, {"rev", *row.rev}, {"save", save}};
	if ((journal_ && !journal_->append(row, err)) || !write_market(&pending, err)) {
		*market_ = market_before;
		if (journal_ && err.find("market") != std::string::npos) {
			std::string void_err;
			journal_->append(bare_row(name, "void", row.rev), void_err);
		}
		std::fprintf(stderr, "saves: %s: %s\n", name.c_str(), err.c_str());
		return "save";
	}
	if (!save_detail::write(*this, save, err)) {
		std::fprintf(stderr, "saves: %s: %s (the market holds it pending)\n", name.c_str(), err.c_str());
		return "save";
	}
	return {};
}

int64_t FileSaveStore::kit_value(std::string_view name_view) {
	json save;
	if (save_detail::load(*this, std::string(name_view), unix_now_(), save) != Loaded::kOk) {
		return 0;
	}
	const json &kit = save[save_detail::kit_field(rules_).name];
	int64_t total = 0;
	const auto add = [&](const json &item) {
		if (!item.is_object()) {
			return;
		}
		const auto facts = rules_.account.items.find(item["id"].get<std::string>());
		total += facts != rules_.account.items.end() ? facts->second.value * item.value("count", 1) : 0;
	};
	const json worn = kit.value("worn", json::object());
	for (const auto &[slot, item] : worn.items()) {
		add(item);
	}
	const json bag = kit.value("bag", json::array());
	for (const json &item : bag) {
		add(item);
	}
	return total;
}

bool FileSaveStore::write_market(const json *pending, std::string &err) const {
	json doc = market_json(*market_);
	if (pending != nullptr) {
		doc["pending"] = *pending;
	}
	const std::string text = doc.dump(1, '\t') + "\n";
	const std::string temporary = market_path_ + ".tmp";
	std::error_code ec;
	std::filesystem::create_directories(std::filesystem::path(market_path_).parent_path(), ec);
	std::FILE *file = std::fopen(temporary.c_str(), "wb");
	bool written = file != nullptr && std::fwrite(text.data(), 1, text.size(), file) == text.size() &&
			std::fflush(file) == 0;
#ifndef _WIN32
	written = written && fsync(fileno(file)) == 0;
#endif
	if (file == nullptr || std::fclose(file) != 0 || !written) {
		err = "cannot write the market " + temporary;
		return false;
	}
	std::filesystem::rename(temporary, market_path_, ec);
	if (ec) {
		err = "cannot rename the market " + temporary + ": " + ec.message();
		return false;
	}
	return true;
}

bool FileSaveStore::set_market(std::string path, std::string &err) {
	market_path_ = std::move(path);
	auto state = std::make_unique<MarketState>();
	std::string text;
	if (std::filesystem::exists(market_path_)) {
		std::FILE *file = std::fopen(market_path_.c_str(), "rb");
		if (file != nullptr) {
			char buffer[4096];
			for (size_t n; (n = std::fread(buffer, 1, sizeof buffer, file)) > 0;) {
				text.append(buffer, n);
			}
			std::fclose(file);
		}
		if (!read_market(json::parse(text, nullptr, false), *state)) {
			err = market_path_ + ": not a market";
			return false;
		}
	}
	market_ = std::move(state);
	return true;
}

std::string FileSaveStore::market_view(std::string_view name_view, std::string &out) {
	if (!market_) {
		return kNoMarket;
	}
	const std::string name(name_view);
	json save;
	if (save_detail::load(*this, name, unix_now_(), save) != Loaded::kOk) {
		return "save";
	}
	std::string refusal = account_detail::market_refusal(rules_, save);
	if (!refusal.empty()) {
		return refusal;
	}
	std::string err;
	if (expire(rules_.account.market, *market_, unix_now_()) && !write_market(nullptr, err)) {
		std::fprintf(stderr, "saves: %s: %s\n", name.c_str(), err.c_str());
	}
	out = net::market_view(rules_.account.market, *market_, name, unix_now_()).dump();
	return {};
}

std::vector<std::string> FileSaveStore::recover_market() {
	std::vector<std::string> out;
	if (!market_ || !std::filesystem::exists(market_path_)) {
		return out;
	}
	std::FILE *file = std::fopen(market_path_.c_str(), "rb");
	std::string text;
	if (file != nullptr) {
		char buffer[4096];
		for (size_t n; (n = std::fread(buffer, 1, sizeof buffer, file)) > 0;) {
			text.append(buffer, n);
		}
		std::fclose(file);
	}
	const json doc = json::parse(text, nullptr, false);
	const auto pending = doc.is_object() ? doc.find("pending") : doc.end();
	if (pending == doc.end() || !pending->is_object()) {
		return out;
	}
	const std::string name = pending->value("name", std::string());
	json current;
	const save_detail::Loaded loaded = save_detail::load(*this, name, unix_now_(), current);
	const int64_t have = loaded == Loaded::kOk ? static_cast<int64_t>(save_detail::save_rev(current)) : -1;
	std::string err;
	if (have < pending->value("rev", int64_t{0})) {
		json save = (*pending)["save"];
		if (save_detail::write(*this, save, err)) {
			out.push_back(name);
		} else {
			std::fprintf(stderr, "saves: %s: the market's pending save: %s\n", name.c_str(), err.c_str());
			return out;
		}
	}
	write_market(nullptr, err);
	return out;
}

} // namespace net
