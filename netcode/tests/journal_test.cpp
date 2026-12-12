// The journal (#1888, net/journal.h): a row's line and the keys it leaves out, rows in order across a date change on
// the test's clock, a row that fails its checks writes nothing, a file torn by a kill mid-line keeps every whole line,
// and the start's void check: a name whose last row in the newest file is ahead of its save, and no other.
#include "net/journal.h"

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include <filesystem>
#include <fstream>
#include <string>
#include <unistd.h>
#include <vector>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

constexpr int64_t kLastMsOfDay = 1794527999900; // 2026-11-12T23:59:59.900Z
constexpr int64_t kNextDayMs = 1794528000100;   // 2026-11-13T00:00:00.100Z

struct JournalTest : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() / ("combat_journal_test_" + std::to_string(getpid()) + "_" + ::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
	}
	void TearDown() override { fs::remove_all(dir); }

	Journal journal() const {
		return Journal(dir.string(), [this] { return now_ms; });
	}
	std::vector<std::string> lines(const std::string &date) const {
		std::ifstream file(dir / (date + ".jsonl"));
		std::vector<std::string> out;
		for (std::string line; std::getline(file, line);) {
			out.push_back(line);
		}
		return out;
	}
	void write_raw(const std::string &date, const std::string &text) const {
		fs::create_directories(dir);
		std::ofstream(dir / (date + ".jsonl"), std::ios::binary) << text;
	}
	static JournalRow row(const std::string &name, int64_t rev, const std::string &op) {
		JournalRow r;
		r.name = name;
		r.rev = rev;
		r.op = op;
		return r;
	}

	fs::path dir;
	int64_t now_ms = kLastMsOfDay;
};

TEST_F(JournalTest, LineKeepsTheOrderAndLeavesOutWhatHasNothingToSay) {
	EXPECT_EQ(journal_line(row("ana", 3, "open"), 12), R"({"t":12,"name":"ana","rev":3,"op":"open"})");

	JournalRow full = row("ana", 4, "settle");
	full.rid = 7;
	full.raid = 2;
	full.gold.push_back({125, "source:sale:hob"});
	full.items.push_back({"gilded_seal", 1, true, -1, "sale"});
	full.xp = 120;
	EXPECT_EQ(journal_line(full, 12),
			R"({"t":12,"name":"ana","rev":4,"op":"settle","rid":7,"raid":2,"gold":[{"d":125,"tag":"source:sale:hob"}],)"
			R"("items":[{"id":"gilded_seal","n":1,"fir":true,"d":-1,"tag":"sale"}],"xp":120})");

	JournalRow ready;
	ready.name = "ana";
	ready.op = "ready";
	EXPECT_EQ(journal_line(ready, 12), R"({"t":12,"name":"ana","op":"ready"})");
}

TEST_F(JournalTest, RowsAppendInOrderAcrossADateChange) {
	Journal j = journal();
	std::string err;
	ASSERT_TRUE(j.append(row("ana", 1, "open"), err)) << err;
	now_ms += 50;
	ASSERT_TRUE(j.append(row("bob", 1, "open"), err)) << err;
	now_ms = kNextDayMs;
	ASSERT_TRUE(j.append(row("ana", 2, "escrow"), err)) << err;

	const std::vector<std::string> first = lines("2026-11-12");
	ASSERT_EQ(first.size(), 3u);
	EXPECT_EQ(first[0], R"({"journal": 0})");
	EXPECT_EQ(first[1], journal_line(row("ana", 1, "open"), kLastMsOfDay));
	EXPECT_EQ(first[2], journal_line(row("bob", 1, "open"), kLastMsOfDay + 50));
	const std::vector<std::string> second = lines("2026-11-13");
	ASSERT_EQ(second.size(), 2u);
	EXPECT_EQ(second[0], R"({"journal": 0})");
	EXPECT_EQ(second[1], journal_line(row("ana", 2, "escrow"), kNextDayMs));
	EXPECT_EQ(std::filesystem::path(j.path_of(kNextDayMs)), dir / "2026-11-13.jsonl");
}

TEST_F(JournalTest, ARowThatFailsItsChecksWritesNothing) {
	Journal j = journal();
	std::string err;
	JournalRow bad_item = row("ana", 2, "escrow");
	bad_item.items.push_back({"sword", 1, false, 2, "escrow"});
	EXPECT_FALSE(j.append(bad_item, err));
	JournalRow bad_gold = row("ana", 2, "sell");
	bad_gold.gold.push_back({10, "sale"});
	EXPECT_FALSE(j.append(bad_gold, err));
	EXPECT_FALSE(j.append(row("", 2, "open"), err));
	EXPECT_FALSE(j.append(row("ana", 2, ""), err));
	EXPECT_FALSE(fs::exists(dir / "2026-11-12.jsonl"));
}

TEST_F(JournalTest, AFileTornMidLineKeepsEveryWholeLine) {
	const std::string whole = journal_line(row("ana", 1, "open"), 5);
	write_raw("2026-11-12", "{\"journal\": 0}\n" + whole + "\n{\"t\":9,\"name\":\"an");
	Journal j = journal(); // a new process, after the kill
	std::string err;
	ASSERT_TRUE(j.append(row("ana", 2, "escrow"), err)) << err;

	const std::vector<std::string> after = lines("2026-11-12");
	ASSERT_EQ(after.size(), 3u);
	EXPECT_EQ(after[0], R"({"journal": 0})");
	EXPECT_EQ(after[1], whole);
	EXPECT_EQ(after[2], journal_line(row("ana", 2, "escrow"), kLastMsOfDay));
	for (const std::string &line : after) {
		EXPECT_TRUE(json::parse(line, nullptr, false).is_object()) << line;
	}

	// Torn inside the header itself: the file starts again from it.
	write_raw("2026-11-13", "{\"jour");
	now_ms = kNextDayMs;
	ASSERT_TRUE(j.append(row("bob", 1, "open"), err)) << err;
	EXPECT_EQ(lines("2026-11-13"),
			(std::vector<std::string>{R"({"journal": 0})", journal_line(row("bob", 1, "open"), kNextDayMs)}));
}

TEST_F(JournalTest, AVoidRowIsWrittenForANameAheadOfItsSaveAndNoOther) {
	// An older file: dan's row there is not the newest file's, so it is never checked.
	write_raw("2026-11-11", "{\"journal\": 0}\n" + journal_line(row("dan", 9, "escrow"), 1) + "\n");
	Journal j = journal();
	std::string err;
	JournalRow ready;
	ready.name = "eve";
	ready.op = "ready";
	for (const JournalRow &r : {row("ana", 3, "open"), row("ana", 4, "escrow"), row("bob", 7, "settle"),
				 row("cid", 2, "escrow"), row("cid", 2, "void"), ready}) {
		ASSERT_TRUE(j.append(r, err)) << err;
	}

	// The saves as the disk has them: ana's escrow (rev 4) never reached it.
	const std::vector<std::pair<std::string, int64_t>> saves = {
			{"ana", 3}, {"bob", 7}, {"cid", 1}, {"dan", 1}, {"eve", 0}, {"fay", 0}};
	std::vector<std::string> voided;
	for (const auto &[name, rev] : saves) {
		if (const std::optional<int64_t> unsaved = unsaved_rev(dir.string(), name, rev)) {
			JournalRow v;
			v.name = name;
			v.rev = *unsaved;
			v.op = "void";
			ASSERT_TRUE(j.append(v, err)) << err;
			voided.push_back(name);
		}
	}
	EXPECT_EQ(voided, std::vector<std::string>{"ana"});
	EXPECT_EQ(lines("2026-11-12").back(), journal_line(row("ana", 4, "void"), kLastMsOfDay));
	// The void row ends it: the next start writes no second one.
	EXPECT_EQ(unsaved_rev(dir.string(), "ana", 3), std::nullopt);
	EXPECT_EQ(unsaved_rev((dir / "missing").string(), "ana", 0), std::nullopt);
}

} // namespace
} // namespace net
