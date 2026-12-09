// load_save_rules: poses/save.json's fields and what the save's rules read beside them, the skill trees (#1575) and
// the account's words (#1889); save.json's "per" rows and the check that it holds every row the code names
// (#2081, net/save_rows.h). Its own file: saves.cpp is past its size limit.
#include "net/saves.h"

#include "net/save_rows.h"
#include "saves_detail.h"

#include "combat/replay.h"

#include <algorithm>
#include <nlohmann/json.hpp>

namespace net {

namespace {

using nlohmann::json;

bool read_poses_json(const std::string &poses_dir, const std::string &file, json &out, std::string &err) {
	std::string text;
	if (!combat::read_text_file(poses_dir + "/" + file, text, err)) {
		return false;
	}
	out = json::parse(text, nullptr, false);
	if (out.is_discarded()) {
		err = file + ": not JSON";
		return false;
	}
	return true;
}

// The ids of a {file, key} list of ids or of {id}: each a non-empty string, at least one.
bool per_ids(const json &ref, const std::string &poses_dir, std::vector<std::string> &out, std::string &err) {
	const auto file = ref.is_object() ? ref.find("file") : ref.end();
	const auto key = ref.is_object() ? ref.find("key") : ref.end();
	if (ref.size() != 2 || file == ref.end() || !file->is_string() || key == ref.end() || !key->is_string()) {
		err = "per is {file, key}";
		return false;
	}
	json doc;
	if (!read_poses_json(poses_dir, file->get<std::string>(), doc, err)) {
		return false;
	}
	const auto list = doc.is_object() ? doc.find(key->get<std::string>()) : doc.end();
	for (const json &entry : list != doc.end() && list->is_array() ? *list : json::array()) {
		const json id = entry.is_object() ? entry.value("id", json()) : entry;
		if (!id.is_string() || id.get<std::string>().empty()) {
			err = "per: an entry of " + file->get<std::string>() + "'s " + key->get<std::string>() + " has no id";
			return false;
		}
		out.push_back(id.get<std::string>());
	}
	if (out.empty()) {
		err = "per: " + file->get<std::string>() + " lists no " + key->get<std::string>();
		return false;
	}
	return true;
}

const SaveField *field_named(const SaveRules &rules, const std::string &name) {
	const auto it = std::find_if(rules.fields.begin(), rules.fields.end(), [&name](const SaveField &f) {
		return f.name == name;
	});
	return it == rules.fields.end() ? nullptr : &*it;
}

bool has_row(const SaveRules &rules, const std::string &name, SaveField::Kind kind, std::string &err) {
	const SaveField *f = field_named(rules, name);
	if (f == nullptr || f->kind != kind) {
		err = "save.json: the server's code reads a row " + name + (f == nullptr ? " it lacks" : " of another kind") +
				" (net/save_rows.h)";
		return false;
	}
	return true;
}

} // namespace

bool save_detail::expand_per_rows(const json &fields, const std::string &poses_dir, json &out, std::string &err) {
	const std::string per_id = save_rows::kPerId;
	out = json::array();
	for (const json &row : fields) {
		const auto per = row.is_object() ? row.find("per") : row.end();
		if (per == row.end()) {
			out.push_back(row);
			continue;
		}
		const std::string name = row.value("name", json()).is_string() ? row["name"].get<std::string>() : "";
		const size_t at = name.find(per_id);
		std::vector<std::string> ids;
		if (at == std::string::npos || name.find(per_id, at + 1) != std::string::npos) {
			err = "save.json: a per row's name holds " + per_id + " once: \"" + name + "\"";
			return false;
		}
		if (!per_ids(*per, poses_dir, ids, err)) {
			err = "save.json: field " + name + ": " + err;
			return false;
		}
		for (const std::string &id : ids) {
			json one = row;
			one.erase("per");
			one["name"] = name.substr(0, at) + id + name.substr(at + per_id.size());
			out.push_back(std::move(one));
		}
	}
	return true;
}

bool check_named_rows(const SaveRules &rules, const std::string &poses_dir, std::string &err) {
	for (const save_rows::Row &row : save_rows::kRows) {
		if (!has_row(rules, row.name, row.kind, err)) {
			return false;
		}
	}
	std::vector<std::string> vendors;
	if (!per_ids(json{{"file", save_rows::kVendorsFile}, {"key", save_rows::kVendorsKey}}, poses_dir, vendors, err)) {
		return false;
	}
	for (const std::string &vendor : vendors) {
		for (const char *prefix : save_rows::kVendorPrefixes) {
			if (!has_row(rules, prefix + vendor, SaveField::Kind::kInt, err)) {
				return false;
			}
		}
	}
	return true;
}

bool load_save_rules(const std::string &poses_dir, SaveRules &out, std::string &err) {
	std::string text;
	return combat::read_text_file(poses_dir + "/save.json", text, err) && parse_save_rules(text, poses_dir, out, err) &&
			check_named_rows(out, poses_dir, err) && load_skill_rules(poses_dir, out.skills, err) &&
			load_account_rules(poses_dir, out.account, err);
}

} // namespace net
