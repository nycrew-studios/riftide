// The server's save fixtures (docs/agents/standards.md, Saves): every save format the lobby has written lies in
// game/tests/fixtures/saves/server/<version>/ as <name>.json, with expect.json beside it ({"<name>.json": {"<JSON
// pointer>": value}}). Each fixture is loaded through the real load path (FileSaveStore::open with poses/save.json's
// rules) and must load, not be moved aside, and hold the values its expect.json names. Every version up to today's has
// a folder: an old format's fixtures are never deleted.
#include "net/saves.h"

#include "repo_dir.h"

#include <gtest/gtest.h>

#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <string>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

constexpr int64_t kNow = 1796000000; // 2026-11-30, after every fixture was written

fs::path fixtures() {
	return fs::path(repo_dir::repo()) / "netcode" / "tests" / "fixtures" / "saves" / "server";
}

json read_json(const fs::path &path) {
	std::ifstream file(path);
	return json::parse(file, nullptr, false);
}

TEST(SaveFixtures, EveryServerSaveVersionHasFixtures) {
	SaveRules rules;
	std::string err;
	ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
	for (uint32_t v = 1; v <= rules.version; ++v) {
		const fs::path dir = fixtures() / std::to_string(v);
		EXPECT_TRUE(fs::is_regular_file(dir / "expect.json")) << "no fixtures for save version " << v << " in " << dir;
	}
}

TEST(SaveFixtures, EveryServerSaveLoadsWithItsValues) {
	SaveRules rules;
	std::string err;
	ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
	const fs::path tmp = fs::temp_directory_path() / ("combat_save_fixtures_" + std::to_string(getpid()));
	int loaded = 0;
	for (const auto &version : fs::directory_iterator(fixtures())) {
		const json expect = read_json(version.path() / "expect.json");
		ASSERT_TRUE(expect.is_object()) << version.path() / "expect.json";
		for (const auto &[file, values] : expect.items()) {
			SCOPED_TRACE(version.path().filename().string() + "/" + file);
			const std::string name = fs::path(file).stem().string();
			fs::remove_all(tmp);
			fs::create_directories(tmp);
			fs::copy_file(version.path() / file, tmp / file);
			FileSaveStore store(tmp.string(), rules, [] { return kNow; });
			const json save = json::parse(store.open(name), nullptr, false);
			ASSERT_TRUE(save.is_object()) << "it did not load";
			EXPECT_TRUE(fs::exists(tmp / file)) << "it was moved aside";
			for (const auto &[pointer, value] : values.items()) {
				const json::json_pointer at(pointer);
				ASSERT_TRUE(save.contains(at)) << pointer;
				EXPECT_EQ(save[at], value) << pointer;
			}
			++loaded;
		}
	}
	fs::remove_all(tmp);
	EXPECT_GT(loaded, 0);
}

} // namespace
} // namespace net
