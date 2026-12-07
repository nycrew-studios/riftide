// The canonical pose-data load and its content hashes (#673): poses/ read into named texts, loaded in one order,
// and hashed per file so a client and a server can compare the data they hold.
#include "combat/replay.h"

#include "combat/balance.h"

#include <filesystem>
#include <fstream>
#include <sstream>

namespace combat {

namespace {

// FNV-1a over the text with every '\r' skipped: CRLF and LF checkouts hash the same.
uint64_t text_hash(std::string_view text) {
	uint64_t h = fnv1a(text.data(), 0); // the empty text's hash: FNV's offset basis
	size_t from = 0;
	while (from < text.size()) {
		size_t cr = text.find('\r', from);
		if (cr == std::string_view::npos) {
			cr = text.size();
		}
		h = fnv1a(text.data() + from, cr - from, h);
		from = cr + 1;
	}
	return h;
}

// A word chained byte by byte, low byte first, so the hash does not depend on the host's byte order.
uint64_t chain_word(uint64_t h, uint64_t word) {
	unsigned char bytes[8];
	for (int i = 0; i < 8; ++i) {
		bytes[i] = static_cast<unsigned char>(word >> (8 * i));
	}
	return fnv1a(bytes, sizeof(bytes), h);
}

using Loader = bool (World::*)(std::string_view, std::string &);

bool load_part(World &world, const char *file, const std::string &text, Loader load, std::string &err) {
	if (!(world.*load)(text, err)) {
		if (err.rfind("raid overrides", 0) != 0) { // #651: an override's error stays under its own name
			err = std::string(file) + ": " + err;
		}
		return false;
	}
	return true;
}

bool read_part(const std::filesystem::path &root, const char *file, std::string &out, std::string &err) {
	if (!read_text_file((root / file).string(), out, err)) {
		err = std::string(file) + ": " + err;
		return false;
	}
	return true;
}

bool read_optional(const std::filesystem::path &root, const char *file, std::optional<std::string> &out,
		std::string &err) {
	std::error_code ec;
	if (!std::filesystem::exists(root / file, ec)) {
		out.reset();
		return true;
	}
	out.emplace();
	return read_part(root, file, *out, err);
}

// skills_v2 step 7: every class tree in skills/ (rules.json is read on its own); none when the folder is absent.
bool read_skills(const std::filesystem::path &root, PoseTexts &out, std::string &err) {
	namespace fs = std::filesystem;
	std::error_code ec;
	if (!fs::exists(root / "skills", ec)) {
		return true;
	}
	for (fs::directory_iterator it(root / "skills", ec), end; !ec && it != end; it.increment(ec)) {
		std::error_code type_ec;
		const std::string name = it->path().filename().string();
		if (it->is_regular_file(type_ec) && it->path().extension() == ".json" && name != "rules.json" &&
				!read_text_file(it->path().string(), out.skills[name], err)) {
			err = "skills/" + name + ": " + err;
			return false;
		}
	}
	if (ec) {
		err = "cannot list " + (root / "skills").string() + ": " + ec.message();
		return false;
	}
	return true;
}

} // namespace

bool read_text_file(const std::string &path, std::string &out, std::string &err) {
	std::ifstream f(std::filesystem::path(path), std::ios::binary);
	if (!f) {
		err = "cannot read " + path;
		return false;
	}
	std::ostringstream ss;
	ss << f.rdbuf();
	out = ss.str();
	return true;
}

bool read_pose_dir(const std::string &dir, PoseTexts &out, std::string &err) {
	namespace fs = std::filesystem;
	const fs::path root(dir);
	out = PoseTexts();
	std::error_code ec;
	for (fs::directory_iterator it(root / "moves", ec), end; !ec && it != end; it.increment(ec)) {
		std::error_code type_ec;
		if (it->is_regular_file(type_ec) && it->path().extension() == ".json") {
			const std::string name = it->path().filename().string();
			if (!read_text_file(it->path().string(), out.moves[name], err)) {
				err = name + ": " + err;
				return false;
			}
		}
	}
	if (ec) {
		err = "cannot list " + (root / "moves").string() + ": " + ec.message();
		return false;
	}
	return read_part(root, "reactions.json", out.reactions, err) && read_part(root, "actors.json", out.actors, err) &&
			read_part(root, "arena.json", out.arena, err) && read_part(root, "dungeon/rules.json", out.rules, err) &&
			read_optional(root, "sides.json", out.sides, err) && read_optional(root, "items.json", out.items, err) &&
			read_optional(root, "raid.json", out.raid, err) && read_optional(root, "net.json", out.net, err) &&
			read_optional(root, "progression.json", out.progression, err) && read_skills(root, out, err) &&
			read_optional(root, "skills/rules.json", out.skill_rules, err) &&
			read_optional(root, "expedition/classes.json", out.classes, err) &&
			read_optional(root, "balance.json", out.balance, err);
}

namespace {

// The texts with balance.json's numbers in them (#2078): every text the sim loads, the moves all there.
bool balanced(const PoseTexts &given, PoseTexts &out, std::string &err) {
	out = given;
	if (!out.balance) {
		return true;
	}
	std::vector<PoseFile> files;
	for (auto &[name, text] : out.moves) {
		files.push_back({"moves/" + name, &text});
	}
	for (auto &[name, text] : out.skills) {
		files.push_back({"skills/" + name, &text});
	}
	files.push_back({"reactions.json", &out.reactions});
	files.push_back({"actors.json", &out.actors});
	files.push_back({"arena.json", &out.arena});
	files.push_back({"dungeon/rules.json", &out.rules});
	for (auto [rel, text] : {std::pair{"sides.json", &out.sides}, {"items.json", &out.items}, {"raid.json", &out.raid},
				 {"net.json", &out.net}, {"progression.json", &out.progression}, {"skills/rules.json", &out.skill_rules},
				 {"expedition/classes.json", &out.classes}}) {
		if (*text) {
			files.push_back({rel, &**text});
		}
	}
	return apply_balance(*out.balance, files, true, err);
}

} // namespace

bool load_pose_texts(World &world, const PoseTexts &given, std::string &err) {
	world.set_balance(""); // the texts below have the numbers in already
	PoseTexts texts;
	if (!balanced(given, texts, err)) {
		return false;
	}
	for (const auto &[name, text] : texts.moves) { // std::map: by file name, as the directory was once sorted
		if (!world.load_moves(text, err)) {
			err = name + ": " + err;
			return false;
		}
	}
	if (!load_part(world, "reactions.json", texts.reactions, &World::load_reactions, err) ||
			!load_part(world, "actors.json", texts.actors, &World::load_actors, err) ||
			!load_part(world, "arena.json", texts.arena, &World::load_arena, err) ||
			!load_part(world, "dungeon/rules.json", texts.rules, &World::load_rules, err)) {
		return false;
	}
	// The sides (#586): without the file the sim keeps today's rules.
	if (texts.sides && !load_part(world, "sides.json", *texts.sides, &World::load_sides, err)) {
		return false;
	}
	if (!world.ensure_linked(err)) {
		return false;
	}
	// The raid's data (#601): its own module's, so it never touches the combat data linked above.
	if ((texts.items && !load_part(world, "items.json", *texts.items, &World::load_items, err)) ||
			(texts.raid && !load_part(world, "raid.json", *texts.raid, &World::load_raid, err)) ||
			(texts.progression && // #1020: counted only once a floor is set (World::set_xp_floor)
					!load_part(world, "progression.json", *texts.progression, &World::load_progression, err))) {
		return false;
	}
	// skills_v2 step 7: the passive module's trees, last (they link against the moves, reactions and kinds above);
	// its errors name their file. Without classes.json or skills/rules.json no kind has a tree.
	if (texts.classes && texts.skill_rules && !world.load_passives(*texts.classes, *texts.skill_rules, texts.skills, err)) {
		return false;
	}
	world.set_balance(given.balance ? *given.balance : std::string()); // #2078: a file loaded on its own gets them too
	return true;
}

bool load_pose_dir(World &world, const std::string &dir, std::string &err) {
	PoseTexts texts;
	return read_pose_dir(dir, texts, err) && load_pose_texts(world, texts, err);
}

std::vector<ContentHash> content_hashes(const PoseTexts &texts) {
	std::vector<ContentHash> out;
	out.reserve(texts.moves.size() + texts.skills.size() + 11);
	for (const auto &[name, text] : texts.moves) {
		out.push_back({"moves/" + name, text_hash(text)});
	}
	const auto optional = [](const std::optional<std::string> &t) { return text_hash(t ? *t : std::string()); };
	out.push_back({"reactions.json", text_hash(texts.reactions)});
	out.push_back({"actors.json", text_hash(texts.actors)});
	out.push_back({"dungeon/rules.json", text_hash(texts.rules)});
	out.push_back({"sides.json", optional(texts.sides)});
	out.push_back({"items.json", optional(texts.items)});
	out.push_back({"raid.json", optional(texts.raid)});
	out.push_back({"net.json", optional(texts.net)});
	out.push_back({"progression.json", optional(texts.progression)});
	for (const auto &[name, text] : texts.skills) { // skills_v2 step 7: the class trees by name, the rules, the classes
		out.push_back({"skills/" + name, text_hash(text)});
	}
	out.push_back({"skills/rules.json", optional(texts.skill_rules)});
	out.push_back({"expedition/classes.json", optional(texts.classes)});
	out.push_back({"balance.json", optional(texts.balance)}); // #2078
	return out;
}

uint64_t content_hash(const std::vector<ContentHash> &hashes) {
	const std::string_view version = World::version();
	uint64_t h = fnv1a(version.data(), version.size());
	h = chain_word(h, sizeof(State));
	h = chain_word(h, sizeof(RaidState));
	h = chain_word(h, hashes.size());
	for (const ContentHash &c : hashes) {
		h = chain_word(h, c.name.size());
		h = fnv1a(c.name.data(), c.name.size(), h);
		h = chain_word(h, c.hash);
	}
	return h;
}

} // namespace combat
