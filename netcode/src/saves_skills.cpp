// FileSaveStore's skill rows (#1575; saves.h, net/skills.h): saves.cpp is past its size limit, so they are here; and
// the fit every load runs first (skills_v2 step 5, docs/research/skill-loadout.md 6.6): unknown ids dropped, the epoch.
#include "net/save_rows.h"
#include "net/saves.h"

#include "saves_detail.h"

#include "combat/skill_bar.h"

#include <algorithm>
#include <cstdio>

#include <nlohmann/json.hpp>

namespace net {

namespace {

using nlohmann::json;

constexpr const char *kSkillsField = save_rows::kSkills;
constexpr const char *kBarField = save_rows::kSkillBar;
constexpr const char *kXpField = save_rows::kXp;
constexpr const char *kPointsField = save_rows::kSkillPoints;
constexpr const char *kLevelField = save_rows::kLevel;
constexpr const char *kEpochField = save_rows::kSkillsEpoch;

std::string canonical_cls(std::string_view raw) {
	if (raw == "player" || raw == "sword" || raw == "swordmaster") return "sword";
	if (raw == "z_archer" || raw == "archer" || raw == "ranger") return "archer";
	if (raw == "wizard" || raw == "mage") return "wizard";
	return std::string(raw);
}

std::vector<std::string> strings_of(const json &save, const char *field) {
	std::vector<std::string> out;
	const auto it = save.find(field);
	if (it != save.end() && it->is_array()) {
		for (const json &v : *it) {
			out.push_back(v.is_string() ? v.get<std::string>() : std::string());
		}
	}
	return out;
}

// What the skill rules read of a save; a class or xp of the wrong type reads as none (fit_skills runs before the
// check). Its class is the one it plays (played_class, #2047: a parked class plays the first class outside a
// developer lobby).
SkillSave skill_save(const SaveRules &rules, const json &save, bool developer) {
	SkillSave out;
	const auto class_id = rules.classes ? save.find(rules.fields[*rules.classes].name) : save.end();
	if (class_id != save.end() && class_id->is_string()) {
		out.class_id = played_class(rules.skills, class_id->get<std::string>(), developer);
	}
	out.learned = strings_of(save, kSkillsField);
	const auto xp = save.find(kXpField);
	out.xp = xp != save.end() && xp->is_number_integer() ? xp->get<int64_t>() : 0;
	return out;
}

// The save's bar, padded or cut to the slots (a save.json without the row: all empty); an entry past Q, E and R (a
// bar saved before skills_v2 P3a) reads back empty, so the raid never spawns a bar the sim refuses.
std::vector<std::string> bar_of(const json &save) {
	std::vector<std::string> bar = strings_of(save, kBarField);
	bar.resize(static_cast<size_t>(combat::kSkillBarSlots));
	for (size_t i = static_cast<size_t>(combat::kActiveSlots); i < bar.size(); ++i) {
		bar[i].clear();
	}
	return bar;
}

// `save` with `skills` and `bar` written, and skill_points the points free after them.
void put(const SaveRules &rules, json &save, const SkillSave &skills, const std::vector<std::string> &bar) {
	save[kSkillsField] = skills.learned;
	save[kBarField] = bar;
	save[kPointsField] = skill_points_free(rules.skills, skills);
}

const SaveField *field_named(const SaveRules &rules, const char *name) {
	const auto it = std::find_if(rules.fields.begin(), rules.fields.end(), [name](const SaveField &f) {
		return f.name == name;
	});
	return it == rules.fields.end() ? nullptr : &*it;
}

// The skills list without an id its field does not know (a retired node) or a non-string; true when one went.
bool drop_unknown_skills(const SaveField &f, json &skills) {
	const size_t before = skills.size();
	json kept = json::array();
	for (const json &id : skills) {
		if (id.is_string() && f.ids.count(id.get<std::string>()) > 0) {
			kept.push_back(id);
		}
	}
	skills = std::move(kept);
	return skills.size() != before;
}

// The bar at its field's slots, each entry a known id, once, in Q, E or R, else "".
void fit_bar(const SaveField &f, json &bar) {
	json fitted = json::array();
	std::vector<std::string> seen;
	for (size_t i = 0; i < f.capacity; ++i) {
		const json &entry = i < bar.size() ? bar[i] : json();
		const std::string id = entry.is_string() ? entry.get<std::string>() : std::string();
		const bool keep = i < static_cast<size_t>(combat::kActiveSlots) && f.ids.count(id) > 0 &&
				std::find(seen.begin(), seen.end(), id) == seen.end();
		seen.push_back(keep ? id : std::string());
		fitted.push_back(seen.back());
	}
	bar = std::move(fitted);
}

} // namespace

bool save_detail::fit_skills(const SaveRules &rules, json &save, bool developer) {
	const SaveField *skills_field = field_named(rules, kSkillsField);
	const SaveField *bar_field = field_named(rules, kBarField);
	if (!save.is_object()) {
		return true;
	}
	const auto skills = save.find(kSkillsField);
	const bool has_skills = skills_field != nullptr && skills != save.end() && skills->is_array();
	bool changed = has_skills && drop_unknown_skills(*skills_field, *skills);
	const auto bar = save.find(kBarField);
	if (bar_field != nullptr && bar_field->capacity > 0 && bar != save.end() && bar->is_array()) {
		fit_bar(*bar_field, *bar);
	}
	const auto epoch = save.find(kEpochField);
	const int64_t at = epoch != save.end() && epoch->is_number_integer() ? epoch->get<int64_t>() : 0;
	if (at < rules.skills.skills_epoch) { // the trees were re-authored: every build goes, its points come back
		changed = true;
		if (has_skills) {
			*skills = json::array();
		}
		if (bar_field != nullptr) {
			save[kBarField] = json::parse(bar_field->default_json);
		}
		save[kEpochField] = rules.skills.skills_epoch;
	}
	if (changed && !rules.skills.trees.empty()) {
		save[kPointsField] = skill_points_free(rules.skills, skill_save(rules, save, developer));
	}
	return true;
}

// #1864: a raid's kept XP. The level is the one Progression.level_for gives offline; the points free follow it.
SettledXp save_detail::add_xp(const SaveRules &rules, json &save, int64_t kept, bool developer) {
	SkillSave skills = skill_save(rules, save, developer);
	SettledXp out;
	out.level_before = skill_level(rules.skills, skills.xp);
	skills.xp += std::max<int64_t>(kept, 0);
	out.level = skill_level(rules.skills, skills.xp);
	out.total = skills.xp;
	save[kXpField] = skills.xp;
	save[kLevelField] = out.level;
	save[kPointsField] = skill_points_free(rules.skills, skills);

	// Keep per-class profile & character mastery_xp synchronized for the active hero.
	const std::string cls_field = rules.classes ? rules.fields[*rules.classes].name : std::string("class");
	const std::string raw_cls = save.value(save_rows::kActiveClassId, save.value(cls_field, std::string("sword")));
	const std::string active_cls = canonical_cls(raw_cls.empty() ? std::string("sword") : raw_cls);
	if (!save.contains(save_rows::kClasses) || !save[save_rows::kClasses].is_object()) {
		save[save_rows::kClasses] = json::object();
	}
	json &classes = save[save_rows::kClasses];
	json cls_obj = classes.contains(active_cls) && classes[active_cls].is_object()
			? classes[active_cls]
			: json::object();
	const int64_t prev_mastery = cls_obj.value("mastery_xp", int64_t{0});
	cls_obj["level"] = out.level;
	cls_obj["xp"] = skills.xp;
	cls_obj["mastery_xp"] = std::max(skills.xp, prev_mastery + std::max<int64_t>(kept, 0));
	classes[active_cls] = std::move(cls_obj);
	return out;
}

std::string FileSaveStore::learn(std::string_view name, std::string_view node, bool learn) {
	return edit(name, [this, node, learn](std::string &text) {
		json save = json::parse(text);
		SkillSave skills = skill_save(rules_, save, developer());
		std::string refusal = change_skill(rules_.skills, skills, node, learn);
		if (!refusal.empty()) {
			return refusal;
		}
		put(rules_, save, skills, pruned_skill_bar(rules_.skills, skills, bar_of(save)));
		text = save.dump();
		return std::string();
	});
}

std::string FileSaveStore::set_skill_bar(std::string_view name, const std::vector<std::string> &bar) {
	return edit(name, [this, &bar](std::string &text) {
		json save = json::parse(text);
		const SkillSave skills = skill_save(rules_, save, developer());
		std::string refusal = check_skill_bar(rules_.skills, skills, bar);
		if (!refusal.empty()) {
			return refusal;
		}
		put(rules_, save, skills, bar);
		text = save.dump();
		return std::string();
	});
}

std::string FileSaveStore::skills(std::string_view name) {
	std::string out;
	edit(name, [this, &out](std::string &text) {
		const json save = json::parse(text);
		const SkillSave skills = skill_save(rules_, save, developer());
		out = json{{"class", skills.class_id}, {kSkillsField, skills.learned}, {kBarField, bar_of(save)},
				{kPointsField, skill_points_free(rules_.skills, skills)}}
					  .dump();
		return std::string();
	});
	return out;
}

bool FileSaveStore::raid_skills(const std::string &name, std::vector<std::string> &locks, std::vector<std::string> &bar,
		std::vector<std::string> &passives) {
	bool read = false;
	edit(name, [this, &locks, &bar, &passives, &read](std::string &text) {
		const json save = json::parse(text);
		const SkillSave skills = skill_save(rules_, save, developer());
		locks = locked_moves(rules_.skills, skills);
		bar = bar_moves(rules_.skills, skills, bar_of(save));
		passives = learned_nodes(rules_.skills, skills); // skills_v2 step 7
		read = true;
		return std::string();
	});
	return read;
}

std::string save_detail::choice_refusal(const FileSaveStore &store, const SaveField &f, std::string_view name, std::string_view value) {
	const std::string id(value);
	if (f.ids.count(id) == 0) {
		return "value";
	}
	if (f.kinds.empty() || store.developer() || store.rules().skills.parked.count(id) == 0) {
		return {};
	}
	std::fprintf(stderr, "saves: %.*s asked for the parked class %s: refused, plays %s (#2047)\n", static_cast<int>(name.size()), name.data(), id.c_str(), store.rules().skills.first_class.c_str());
	return "parked";
}

std::string save_detail::kept_choice(const FileSaveStore &store, const SaveField &f, const json &save, std::string_view value) {
	const SkillRules &rules = store.rules().skills;
	const auto saved = save.find(f.name);
	if (f.kinds.empty() || store.developer() || saved == save.end() || !saved->is_string() ||
			rules.parked.count(saved->get<std::string>()) == 0 || value != rules.first_class) {
		return std::string(value);
	}
	return saved->get<std::string>();
}

} // namespace net
