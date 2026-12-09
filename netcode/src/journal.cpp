#include "net/journal.h"

#include "net/saves.h"

#include <cstdio>
#include <filesystem>
#include <nlohmann/json.hpp>
#include <system_error>
#ifndef _WIN32
#include <fcntl.h>
#include <unistd.h>
#endif

namespace net {

namespace {

using nlohmann::json;
using nlohmann::ordered_json;
namespace fs = std::filesystem;

constexpr std::string_view kHeader = "{\"journal\": 0}\n"; // the first line of every file: the format's version
constexpr std::string_view kExtension = ".jsonl";
constexpr std::string_view kVoidOp = "void";

bool check(const JournalRow &row, std::string &err) {
	if (row.name.empty() || row.op.empty()) {
		err = "a row needs a name and an op";
		return false;
	}
	for (const JournalGold &gold : row.gold) {
		if (gold.d == 0 || !(gold.tag.starts_with("source:") || gold.tag.starts_with("sink:"))) {
			err = "gold needs a d and a source: or sink: tag";
			return false;
		}
	}
	for (const JournalItem &item : row.items) {
		if (item.id.empty() || item.n < 1 || (item.d != 1 && item.d != -1) || item.tag.empty()) {
			err = "an item needs an id, n of 1 or more, d of +1 or -1 and a tag";
			return false;
		}
	}
	return true;
}

bool is_string(const json &object, const char *key) {
	const auto found = object.find(key);
	return found != object.end() && found->is_string();
}

// The whole file, or false when it cannot be read.
bool read_all(const std::string &path, std::string &out) {
	std::FILE *file = std::fopen(path.c_str(), "rb");
	if (file == nullptr) {
		return false;
	}
	char buffer[4096];
	size_t got = 0;
	while ((got = std::fread(buffer, 1, sizeof(buffer), file)) > 0) {
		out.append(buffer, got);
	}
	const bool ok = std::ferror(file) == 0;
	std::fclose(file);
	return ok;
}

// Cuts off a torn last line (a kill mid-append): the file then ends after its last newline.
bool cut_torn_tail(const std::string &path, std::string &err) {
	std::error_code ec;
	if (!fs::exists(path, ec)) {
		return true;
	}
	std::string text;
	if (!read_all(path, text)) {
		err = "cannot read " + path;
		return false;
	}
	if (text.empty() || text.back() == '\n') {
		return true;
	}
	const size_t last = text.rfind('\n');
	fs::resize_file(path, last == std::string::npos ? 0 : last + 1, ec);
	if (ec) {
		err = "cannot cut the torn line of " + path + ": " + ec.message();
		return false;
	}
	return true;
}

// The directory's entry for a new file on the disk too (POSIX; the file's own fsync does not cover it).
void sync_dir(const std::string &dir) {
#ifndef _WIN32
	const int fd = ::open(dir.c_str(), O_RDONLY);
	if (fd >= 0) {
		fsync(fd);
		::close(fd);
	}
#else
	(void)dir;
#endif
}

} // namespace

JournalRow bare_row(std::string name, std::string op, std::optional<int64_t> rev) {
	JournalRow row;
	row.name = std::move(name);
	row.op = std::move(op);
	row.rev = rev;
	return row;
}

std::string journal_line(const JournalRow &row, int64_t t) {
	ordered_json line;
	line["t"] = t;
	line["name"] = row.name;
	if (row.rev) {
		line["rev"] = *row.rev;
	}
	line["op"] = row.op;
	if (row.rid) {
		line["rid"] = *row.rid;
	}
	if (row.raid) {
		line["raid"] = *row.raid;
	}
	if (!row.gold.empty()) {
		ordered_json &gold = line["gold"] = ordered_json::array();
		for (const JournalGold &g : row.gold) {
			gold.push_back(ordered_json{{"d", g.d}, {"tag", g.tag}});
		}
	}
	if (!row.items.empty()) {
		ordered_json &items = line["items"] = ordered_json::array();
		for (const JournalItem &i : row.items) {
			items.push_back(ordered_json{{"id", i.id}, {"n", i.n}, {"fir", i.fir}, {"d", i.d}, {"tag", i.tag}});
		}
	}
	if (row.xp) {
		line["xp"] = *row.xp;
	}
	return line.dump();
}

Journal::Journal(std::string dir, std::function<int64_t()> unix_ms) :
		dir_(std::move(dir)),
		unix_ms_(std::move(unix_ms)) {}

std::string Journal::path_of(int64_t unix_ms) const {
	const int64_t unix_s = unix_ms >= 0 ? unix_ms / 1000 : (unix_ms - 999) / 1000;
	return dir_ + "/" + utc_text(unix_s).substr(0, 10) + std::string(kExtension);
}

bool Journal::append(const JournalRow &row, std::string &err) {
	if (!check(row, err)) {
		return false;
	}
	const int64_t t = unix_ms_();
	const std::string path = path_of(t);
	std::error_code ec;
	fs::create_directories(dir_, ec);
	if (path != checked_) {
		if (!cut_torn_tail(path, err)) {
			return false;
		}
		checked_ = path;
	}
	const bool fresh = !fs::exists(path, ec) || fs::file_size(path, ec) == 0;
	std::string text = fresh ? std::string(kHeader) : std::string();
	text += journal_line(row, t) + "\n";
	std::FILE *file = std::fopen(path.c_str(), "ab");
	bool written = file != nullptr && std::fwrite(text.data(), 1, text.size(), file) == text.size() &&
			std::fflush(file) == 0;
#ifndef _WIN32
	written = written && fsync(fileno(file)) == 0;
#endif
	if (file == nullptr || std::fclose(file) != 0 || !written) {
		checked_.clear(); // a short write may have torn the line: the next append cuts it off
		err = "cannot write " + path;
		return false;
	}
	if (fresh) {
		sync_dir(dir_);
	}
	return true;
}

std::optional<int64_t> unsaved_rev(const std::string &dir, std::string_view name, int64_t save_rev) {
	std::error_code ec;
	std::string newest;
	for (fs::directory_iterator it(dir, ec), end; !ec && it != end; it.increment(ec)) {
		const fs::path &path = it->path();
		// Only <YYYY-MM-DD>.jsonl: a date's name sorts in date order.
		const bool dated = path.stem().string().size() == 10 && path.extension() == kExtension;
		if (it->is_regular_file(ec) && dated && path.string() > newest) {
			newest = path.string();
		}
	}
	std::string text;
	if (newest.empty() || !read_all(newest, text)) {
		return std::nullopt;
	}
	std::optional<int64_t> rev;
	bool voided = false;
	size_t start = 0;
	while (start < text.size()) {
		size_t end = text.find('\n', start);
		if (end == std::string::npos) {
			end = text.size();
		}
		const json line = json::parse(std::string_view(text).substr(start, end - start), nullptr, false);
		start = end + 1;
		if (!line.is_object() || !is_string(line, "name") || line["name"].get<std::string>() != name) {
			continue;
		}
		const auto found = line.find("rev");
		rev = found != line.end() && found->is_number_integer() ? std::optional(found->get<int64_t>()) : std::nullopt;
		voided = is_string(line, "op") && line["op"].get<std::string>() == kVoidOp;
	}
	return rev && *rev > save_rev && !voided ? rev : std::nullopt;
}

} // namespace net
