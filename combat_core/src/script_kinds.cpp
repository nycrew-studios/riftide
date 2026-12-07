// A replay script's changes to the actor kinds (load_script_kinds, combat/replay.h): poses/actors.json reloaded with
// its "bind" (#593), "queue_sequence" (#699) and "kind_patch" (#1585).
#include "combat/replay.h"

#include "combat/balance.h"

#include <nlohmann/json.hpp>

#include <filesystem>

namespace combat {

using json = nlohmann::json;

bool load_script_kinds(World &world, const Script &script, const std::string &repo_root, std::string &err) {
	if (script.bind.empty() && script.queue_sequence.empty() && script.kind_patch.empty()) {
		return true;
	}
	std::string text;
	if (!read_pose_file((std::filesystem::path(repo_root) / "poses").string(), "actors.json", text, err)) {
		err = "bind: " + err;
		return false;
	}
	json actors = json::parse(text, nullptr, false, false);
	if (!actors.is_object() || !actors.contains("kinds") || !actors["kinds"].is_object()) {
		err = "bind: poses/actors.json has no kinds";
		return false;
	}
	for (const std::string &k : script.queue_sequence) { // #699
		if (!actors["kinds"].contains(k)) {
			err = "queue_sequence: unknown kind \"" + k + "\"";
			return false;
		}
		if (actors["kinds"][k].contains("base")) {
			err = "queue_sequence: kind \"" + k + "\" takes its input from its base kind (#214): name that one";
			return false;
		}
		actors["kinds"][k]["input"]["queue_sequence"] = true;
	}
	for (const ScriptBind &b : script.bind) {
		if (!actors["kinds"].contains(b.kind)) {
			err = "bind: unknown kind \"" + b.kind + "\"";
			return false;
		}
		actors["kinds"][b.kind]["commands"][b.command] = json{{"moves", json::array({b.move})}};
	}
	if (!script.kind_patch.empty()) { // #1585: each kind's object merged into its actors.json entry (RFC 7386)
		const json patch = json::parse(script.kind_patch, nullptr, false, false);
		for (auto k = patch.begin(); k != patch.end(); ++k) {
			if (!actors["kinds"].contains(k.key()) || !k->is_object()) {
				err = "kind_patch: \"" + k.key() + "\" is not a kind of poses/actors.json, or its patch not an object";
				return false;
			}
			actors["kinds"][k.key()].merge_patch(*k);
		}
	}
	if (!world.load_actors(actors.dump(), err)) {
		err = "bind: " + err;
		return false;
	}
	return true;
}

} // namespace combat
