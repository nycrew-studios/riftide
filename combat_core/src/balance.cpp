// poses/balance.json put into the pose files it names (#2078; combat/balance.h).
#include "combat/balance.h"

#include "combat/replay.h"

#include <nlohmann/json.hpp>

#include <filesystem>

namespace combat {

namespace {

using ojson = nlohmann::ordered_json; // a file keeps its key order when its numbers go back in

constexpr std::string_view kRow = "{row}";

// One step of a path: a key, a list index ("[2]") or the list element whose field equals a value ("[id=x]").
struct Step {
	std::string key;
	bool index = false;
	size_t at = 0;
	std::string match_key;
	std::string match_value;
};

bool parse_path(std::string_view path, std::vector<Step> &out) {
	out.clear();
	size_t i = 0;
	while (i < path.size()) {
		if (path[i] == '[') {
			const size_t close = path.find(']', i);
			if (close == std::string_view::npos || close == i + 1) {
				return false;
			}
			const std::string_view inner = path.substr(i + 1, close - i - 1);
			Step s;
			const size_t eq = inner.find('=');
			if (eq == std::string_view::npos) {
				s.index = true;
				for (char c : inner) {
					if (c < '0' || c > '9') {
						return false;
					}
					s.at = s.at * 10 + static_cast<size_t>(c - '0');
				}
			} else {
				s.match_key = std::string(inner.substr(0, eq));
				s.match_value = std::string(inner.substr(eq + 1));
			}
			out.push_back(s);
			i = close + 1;
			if (i < path.size() && path[i] == '.') {
				++i;
			}
			continue;
		}
		size_t end = i;
		while (end < path.size() && path[end] != '.' && path[end] != '[') {
			++end;
		}
		if (end == i) {
			return false;
		}
		Step s;
		s.key = std::string(path.substr(i, end - i));
		out.push_back(s);
		i = end < path.size() && path[end] == '.' ? end + 1 : end;
	}
	return true;
}

// The node `s` names below `node`; nullptr when there is none. With `create`, a missing key becomes an empty object.
ojson *step_into(ojson &node, const Step &s, bool create) {
	if (s.index) {
		return node.is_array() && s.at < node.size() ? &node[s.at] : nullptr;
	}
	if (!s.match_key.empty()) {
		if (!node.is_array()) {
			return nullptr;
		}
		for (ojson &e : node) {
			const auto f = e.is_object() ? e.find(s.match_key) : e.end();
			if (e.is_object() && f != e.end() && f->is_string() && f->get<std::string>() == s.match_value) {
				return &e;
			}
		}
		return nullptr;
	}
	if (!node.is_object()) {
		return nullptr;
	}
	const auto f = node.find(s.key);
	if (f != node.end()) {
		return &*f;
	}
	return create ? &(node[s.key] = ojson::object()) : nullptr;
}

std::string replaced(std::string text, const std::string &row) {
	for (size_t at = text.find(kRow); at != std::string::npos; at = text.find(kRow, at + row.size())) {
		text.replace(at, kRow.size(), row);
	}
	return text;
}

bool number_like(const ojson &v) {
	if (v.is_array()) {
		for (const ojson &e : v) {
			if (!e.is_number()) {
				return false;
			}
		}
		return true;
	}
	return v.is_number() || v.is_null() || v.is_boolean();
}

bool fail(std::string &err, const std::string &key, const std::string &why) {
	err = "balance.json: " + key + ": " + why;
	return false;
}

// Whether the steps (all but the last) lead somewhere in `node`, creating only plain keys: false when a missing part
// would need an array element (a file loaded on its own that has no such array, so its number has no place).
bool reachable(ojson &node, const std::vector<Step> &steps) {
	ojson *at = &node;
	for (size_t i = 0; i + 1 < steps.size(); ++i) {
		ojson *next = step_into(*at, steps[i], false);
		if (next == nullptr) {
			for (size_t j = i; j + 1 < steps.size(); ++j) {
				if (steps[j].index || !steps[j].match_key.empty()) {
					return false;
				}
			}
			return at->is_object();
		}
		at = next;
	}
	return true;
}

// One file's parsed text, parsed on the first number that goes into it.
struct Target {
	PoseFile file;
	ojson doc;
	bool parsed = false;
	bool bad = false; // does not parse: left for its own loader to report
};

// Puts `fields` (a row, or a section without rows) at `base` in `t`.
bool put(Target &t, const std::string &base, const ojson &fields, const std::string &key_prefix, std::string &err) {
	if (!t.parsed) {
		t.parsed = true;
		t.doc = ojson::parse(*t.file.text, nullptr, false);
		t.bad = t.doc.is_discarded();
	}
	if (t.bad) {
		return true;
	}
	std::vector<Step> steps;
	if (!parse_path(base, steps)) {
		return fail(err, key_prefix, "\"" + base + "\" is not a path");
	}
	ojson *at = &t.doc;
	for (const Step &s : steps) {
		at = step_into(*at, s, false);
		if (at == nullptr) {
			// A file loaded on its own may have dropped the place on purpose (a test without a section).
			return t.file.given_wins || fail(err, key_prefix, t.file.rel + " has no \"" + base + "\"");
		}
	}
	for (const auto &[field, value] : fields.items()) {
		if (field.rfind('_', 0) == 0) {
			continue; // a note
		}
		const std::string key = key_prefix + "." + field;
		if (!number_like(value)) {
			return fail(err, key, "a value is a number, null, true, false or a list of numbers");
		}
		if (!parse_path(field, steps) || steps.empty() || steps.back().key.empty()) {
			return fail(err, key, "\"" + field + "\" is not a path that ends in a key");
		}
		ojson *node = at;
		if (t.file.given_wins && !reachable(*node, steps)) {
			continue; // a path into what such a file dropped (an array it no longer has)
		}
		for (size_t i = 0; i + 1 < steps.size() && node != nullptr; ++i) {
			node = step_into(*node, steps[i], true);
		}
		if (node == nullptr) {
			return fail(err, key, t.file.rel + " has no \"" + field + "\"");
		}
		if (!node->is_object()) {
			return fail(err, key, t.file.rel + " has no object for \"" + field + "\"");
		}
		if (node->contains(steps.back().key)) {
			if (t.file.given_wins) {
				continue;
			}
			return fail(err, key, "a second copy: " + t.file.rel + " holds \"" + field + "\" too (remove it there)");
		}
		(*node)[steps.back().key] = value;
	}
	return true;
}

Target *target_of(std::vector<Target> &targets, const std::string &rel) {
	for (Target &t : targets) {
		if (t.file.rel == rel) {
			return &t;
		}
	}
	return nullptr;
}

} // namespace

bool apply_balance(std::string_view balance, const std::vector<PoseFile> &files, bool every_move, std::string &err) {
	const ojson doc = ojson::parse(balance, nullptr, false);
	if (doc.is_discarded() || !doc.is_object()) {
		err = "balance.json: does not parse as a JSON object";
		return false;
	}
	std::vector<Target> targets;
	targets.reserve(files.size());
	for (const PoseFile &f : files) {
		targets.push_back(Target{f, ojson(), false, false});
	}
	for (const auto &[name, section] : doc.items()) {
		if (name.rfind('_', 0) == 0 || name == "schema") {
			continue;
		}
		const auto into = section.is_object() ? section.find("_into") : section.end();
		if (!section.is_object() || into == section.end() || !into->is_string()) {
			return fail(err, name, "a section is an object with \"_into\": \"<file>[#<path>]\"");
		}
		const std::string place = into->get<std::string>();
		const size_t hash = place.find('#');
		const std::string file = place.substr(0, hash);
		const std::string base = hash == std::string::npos ? std::string() : place.substr(hash + 1);
		if (place.find(kRow) == std::string::npos) {
			Target *t = target_of(targets, file);
			if (t != nullptr && !put(*t, base, section, name, err)) {
				return false;
			}
			continue;
		}
		for (const auto &[row, fields] : section.items()) {
			if (row.rfind('_', 0) == 0) {
				continue;
			}
			const std::string key = name + "." + row;
			if (!fields.is_object()) {
				return fail(err, key, "a row is an object of fields");
			}
			const std::string rel = replaced(file, row);
			Target *t = target_of(targets, rel);
			if (t == nullptr && every_move && rel.rfind("moves/", 0) == 0) {
				return fail(err, key, "no file " + rel);
			}
			if (t != nullptr && !put(*t, replaced(base, row), fields, key, err)) {
				return false;
			}
		}
	}
	for (Target &t : targets) {
		if (t.parsed && !t.bad) {
			*t.file.text = t.doc.dump();
		}
	}
	return true;
}

bool read_pose_file(const std::string &poses_dir, const std::string &rel, std::string &out, std::string &err) {
	const std::filesystem::path dir(poses_dir);
	if (!read_text_file((dir / rel).string(), out, err)) {
		return false;
	}
	std::error_code ec;
	if (!std::filesystem::exists(dir / "balance.json", ec)) {
		return true;
	}
	std::string balance;
	return read_text_file((dir / "balance.json").string(), balance, err) &&
			apply_balance(balance, {PoseFile{rel, &out}}, false, err);
}

} // namespace combat
