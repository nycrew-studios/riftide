// The save's named rows (#2081, net/save_rows.h): every row the server's code reaches by name is in
// poses/save.json with the kind the code reads, every merchants.json vendor has its rows through save.json's "per"
// rows, and a save.json that lacks one of them is refused at load.
#include "net/save_rows.h"
#include "net/saves.h"

#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <algorithm>
#include <nlohmann/json.hpp>
#include <set>
#include <string>

namespace net {
namespace {

using nlohmann::json;

json poses_json(const std::string &file) {
	std::string text;
	std::string err;
	EXPECT_TRUE(combat::read_text_file(repo_dir::poses() + "/" + file, text, err)) << err;
	return json::parse(text, nullptr, false);
}

std::set<std::string> vendors() {
	std::set<std::string> out;
	const json doc = poses_json(save_rows::kVendorsFile);
	for (const json &m : doc[save_rows::kVendorsKey]) {
		out.insert(m["id"].get<std::string>());
	}
	return out;
}

const SaveField *field(const SaveRules &rules, const std::string &name) {
	const auto it = std::find_if(rules.fields.begin(), rules.fields.end(), [&](const SaveField &f) {
		return f.name == name;
	});
	return it == rules.fields.end() ? nullptr : &*it;
}

// poses/save.json without the row named `name`, or with `instead` in its place.
json fields_with(const std::string &name, const json &instead = json()) {
	json doc = poses_json("save.json");
	json fields = json::array();
	for (const json &row : doc["fields"]) {
		if (row["name"] != name) {
			fields.push_back(row);
		} else if (!instead.is_null()) {
			fields.push_back(instead);
		}
	}
	doc["fields"] = fields;
	return doc;
}

TEST(SaveRows, EveryRowTheCodeNamesIsInTheTableWithItsKind) {
	SaveRules rules;
	std::string err;
	ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
	for (const save_rows::Row &row : save_rows::kRows) {
		const SaveField *f = field(rules, row.name);
		ASSERT_NE(f, nullptr) << row.name;
		EXPECT_EQ(f->kind, row.kind) << row.name;
	}
	for (const char *key : save_rows::kHeader) {
		EXPECT_EQ(field(rules, key), nullptr) << key << " is the header's, never a row";
	}
}

TEST(SaveRows, EveryVendorHasItsRowsFromMerchantsJson) {
	SaveRules rules;
	std::string err;
	ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
	const std::set<std::string> ids = vendors();
	ASSERT_FALSE(ids.empty());
	for (const char *prefix : save_rows::kVendorPrefixes) {
		std::set<std::string> rows;
		for (const SaveField &f : rules.fields) {
			if (f.name.starts_with(prefix)) {
				EXPECT_EQ(f.kind, SaveField::Kind::kInt) << f.name;
				EXPECT_EQ(f.default_json, "0") << f.name;
				rows.insert(f.name.substr(std::string(prefix).size()));
			}
		}
		EXPECT_EQ(rows, ids) << prefix << ": one row a merchants.json vendor, none other";
	}
	const json save_json = poses_json("save.json");
	for (const json &row : save_json["fields"]) {
		EXPECT_EQ(row["name"].get<std::string>().find("garran"), std::string::npos)
				<< "a vendor's rows come from merchants.json, never a hand-kept row: " << row["name"];
	}
}

TEST(SaveRows, ASaveJsonWithoutARowTheCodeNamesIsRefused) {
	for (const save_rows::Row &row : save_rows::kRows) {
		SaveRules rules;
		std::string err;
		ASSERT_TRUE(parse_save_rules(fields_with(row.name).dump(), repo_dir::poses(), rules, err)) << err;
		EXPECT_FALSE(check_named_rows(rules, repo_dir::poses(), err)) << row.name;
		EXPECT_NE(err.find(row.name), std::string::npos) << err;
	}
	SaveRules rules;
	std::string err;
	const json gold_list = {{"name", save_rows::kGold}, {"kind", "name_list"}, {"default", json::array()}};
	ASSERT_TRUE(parse_save_rules(fields_with(save_rows::kGold, gold_list).dump(), repo_dir::poses(), rules, err))
			<< err;
	EXPECT_FALSE(check_named_rows(rules, repo_dir::poses(), err)) << "gold as a name list";
	ASSERT_TRUE(parse_save_rules(fields_with("rep_{id}").dump(), repo_dir::poses(), rules, err)) << err;
	EXPECT_FALSE(check_named_rows(rules, repo_dir::poses(), err)) << "no rep rows";
	EXPECT_NE(err.find(save_rows::kRepPrefix), std::string::npos) << err;
}

TEST(SaveRows, APerRowIsOneRowAnIdAndRefusesWhatItCannotRead) {
	const json kit = poses_json("save.json")["fields"][2];
	ASSERT_EQ(kit["kind"], "kit");
	SaveRules rules;
	std::string err;
	const auto parse = [&](const json &per_row) {
		const json doc = {{"schema", 1}, {"version", 1}, {"fields", json::array({kit, per_row})}};
		rules = SaveRules{};
		return parse_save_rules(doc.dump(), repo_dir::poses(), rules, err);
	};
	const json slots = {{"file", "raid.json"}, {"key", "worn_slots"}}; // a list of names
	ASSERT_TRUE(parse(json{{"name", "dye_{id}"}, {"kind", "int"}, {"default", 3}, {"per", slots}})) << err;
	const json worn = poses_json("raid.json")["worn_slots"];
	ASSERT_EQ(rules.fields.size(), worn.size() + 1);
	for (size_t i = 0; i < worn.size(); ++i) {
		EXPECT_EQ(rules.fields[i + 1].name, "dye_" + worn[i].get<std::string>());
		EXPECT_EQ(rules.fields[i + 1].default_json, "3");
	}
	const json vendors_ref = {{"file", "merchants.json"}, {"key", "merchants"}}; // a list of {id}
	ASSERT_TRUE(parse(json{{"name", "x_{id}_y"}, {"kind", "int"}, {"default", 0}, {"per", vendors_ref}})) << err;
	EXPECT_EQ(rules.fields.size(), vendors().size() + 1);
	EXPECT_NE(field(rules, "x_hob_tallow_y"), nullptr);

	EXPECT_FALSE(parse(json{{"name", "x"}, {"kind", "int"}, {"default", 0}, {"per", vendors_ref}})) << "no {id}";
	EXPECT_FALSE(parse(json{{"name", "{id}{id}"}, {"kind", "int"}, {"default", 0}, {"per", vendors_ref}}));
	EXPECT_FALSE(parse(json{{"name", "x_{id}"}, {"kind", "int"}, {"default", 0}, {"per", {{"file", "merchants.json"}}}}));
	EXPECT_FALSE(parse(json{{"name", "x_{id}"}, {"kind", "int"}, {"default", 0},
			{"per", {{"file", "merchants.json"}, {"key", "nothing"}}}}))
			<< "a key the file lacks lists no ids";
	EXPECT_FALSE(parse(json{{"name", "x_{id}"}, {"kind", "int"}, {"default", 0},
			{"per", {{"file", "no_such.json"}, {"key", "merchants"}}}}));
	EXPECT_FALSE(parse(json{{"name", "{id}"}, {"kind", "int"}, {"default", 0},
			{"per", {{"file", "save.json"}, {"key", "fields"}}}}))
			<< "an entry without an id";
	EXPECT_FALSE(parse(json{{"name", "gold_{id}"}, {"kind", "int"}, {"default", 0}, {"per", vendors_ref}, {"x", 1}}))
			<< "an unknown key is still refused";
}

} // namespace
} // namespace net
