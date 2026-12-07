// poses/balance.json (#2078, docs/design/balance-file.md): the numbers a designer tunes, kept in one file and put
// back into the pose file they belong to when that file is read, so every loader below sees the JSON it always saw.
//
// A section names its place with "_into": "<file>[#<path>]", where {row} stands for a row's name. A section with
// {row} holds rows ({"light_1": {"damage": 42}}), one without holds fields ("timer_ticks": 72000). A field is a path
// below the place ("stamina.max", "hazards[0].damage", "items[id=arming_sword]"); keys starting with "_" are notes.
#pragma once

#include <string>
#include <string_view>
#include <vector>

namespace combat {

// One pose file's text, by its path inside poses/ ("moves/light_1.json", "actors.json").
struct PoseFile {
	std::string rel;
	std::string *text = nullptr;
	// A number the text already holds stays, instead of failing as a second copy: a file loaded on its own (a test's
	// edited copy, World::load_actors after a full load) may carry its numbers in already.
	bool given_wins = false;
};

// Puts balance.json's numbers into the files they name among `files` (each re-written as compact JSON when a number
// went in, left as it is otherwise). False, with err naming the key ("balance.json: moves.light_1.damage: ..."), on:
// balance text that does not parse or holds an object as a value, a place the file does not have, a number whose
// place in the file already holds a value (a second copy), and, when `every_move` is set (the files are every move
// the sim loads), a moves/{row}.json row with no such file. A file that does not parse is left for its loader.
bool apply_balance(std::string_view balance, const std::vector<PoseFile> &files, bool every_move, std::string &err);

// poses_dir/rel's text with poses_dir/balance.json's numbers in it (the file alone when there is no balance.json):
// the read for a pose file the C++ opens on its own rather than through load_pose_texts.
bool read_pose_file(const std::string &poses_dir, const std::string &rel, std::string &out, std::string &err);

} // namespace combat
