// The saves' journal rows (#1888; saves.h, set_journal; net/journal.h): the write that appends its row first, the
// rows a kit moving whole makes, the lobby's note and the start's void check. saves.cpp is past its size limit, so
// they are here.
#include "net/saves.h"

#include "net/protocol.h"
#include "saves_detail.h"

#include <algorithm>
#include <cstdio>
#include <filesystem>
#include <nlohmann/json.hpp>
#include <system_error>

namespace net {

using namespace save_detail;
using nlohmann::json;
namespace fs = std::filesystem;

bool save_detail::write(const FileSaveStore &store, json &save, std::string &err, JournalRow row) {
	Journal *journal = store.journal();
	if (journal == nullptr) {
		return write(store, save, err);
	}
	row.name = save["name"].get<std::string>();
	row.rev = static_cast<int64_t>(save_rev(save) + 1); // the rev write gives it
	if (!journal->append(row, err)) {
		return false;
	}
	if (write(store, save, err)) {
		return true;
	}
	std::string void_err; // the row's change never reached the disk (journal.h)
	journal->append(bare_row(row.name, "void", row.rev), void_err);
	return false;
}

JournalRow save_detail::kit_row(std::string op, uint32_t raid_id, const SaveField &f, const json &kit, int32_t d,
		const std::string &tag) {
	JournalRow row;
	row.op = std::move(op);
	row.raid = raid_id;
	for (const json &item : kit_items(f, kit)) {
		row.items.push_back(journal_item(item, d, tag));
	}
	return row;
}

JournalItem save_detail::journal_item(const json &item, int32_t d, const std::string &tag) {
	return {item["id"].get<std::string>(), item["count"].get<int32_t>(), item["fir"].get<bool>(), d, tag};
}

std::vector<std::string> save_detail::save_names(const std::string &dir) {
	std::vector<std::string> names;
	std::error_code ec;
	for (const fs::directory_entry &entry : fs::directory_iterator(dir, ec)) {
		const fs::path &path = entry.path();
		std::string name;
		if (path.extension() == ".json" && canonical_name(path.stem().string(), name) && name == path.stem().string()) {
			names.push_back(name);
		}
	}
	std::sort(names.begin(), names.end());
	return names;
}

void FileSaveStore::note(std::string_view name, std::string_view op) {
	std::string err;
	if (journal_ != nullptr && !journal_->append(bare_row(std::string(name), std::string(op)), err)) {
		std::fprintf(stderr, "journal: %s\n", err.c_str());
	}
}

std::vector<std::string> FileSaveStore::void_unsaved() {
	std::vector<std::string> voided;
	for (const std::string &name : journal_ != nullptr ? save_names(dir_) : std::vector<std::string>()) {
		json save;
		std::string err;
		if (load(*this, name, unix_now_(), save) != Loaded::kOk) {
			continue;
		}
		const std::optional<int64_t> rev = unsaved_rev(journal_->dir(), name, static_cast<int64_t>(save_rev(save)));
		if (rev && journal_->append(bare_row(name, "void", rev), err)) {
			voided.push_back(name);
		} else if (rev) {
			std::fprintf(stderr, "journal: %s\n", err.c_str());
		}
	}
	return voided;
}

} // namespace net
