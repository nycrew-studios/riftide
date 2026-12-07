// Where the repository is, found when a program runs and not when it is compiled (#1647). The tests and the CLIs used
// to take the checkout's absolute path as a -D definition, which made every worktree compile those files again:
// ccache hashes the definition. Now the path is an environment variable (ctest sets it) or the nearest folder above the
// executable, then above the working directory, that holds poses/actors.json.
#pragma once

#include <cstdlib>
#include <filesystem>
#include <string>
#include <system_error>

namespace repo_dir {

namespace fs = std::filesystem;

inline bool is_repo(const fs::path &dir) {
	std::error_code ec;
	return fs::exists(dir / "poses" / "actors.json", ec);
}

// The first folder at or above `from` that is the repository, or empty.
inline fs::path search_up(fs::path from) {
	for (int level = 0; level < 12 && !from.empty(); ++level) {
		if (is_repo(from)) {
			return from;
		}
		fs::path parent = from.parent_path();
		if (parent == from) {
			break;
		}
		from = parent;
	}
	return {};
}

// COMBAT_REPO_DIR (an out-of-tree build sets it), else above the executable (build/<x>/ is inside the checkout), else
// above the working directory (a cross-built binary run from the repo root), else ".".
inline const std::string &repo() {
	static const std::string dir = [] {
		if (const char *env = std::getenv("COMBAT_REPO_DIR"); env != nullptr && *env != '\0') {
			return std::string(env);
		}
		std::error_code ec;
		fs::path exe = fs::read_symlink("/proc/self/exe", ec);
		if (!ec) {
			if (fs::path found = search_up(exe.parent_path()); !found.empty()) {
				return found.string();
			}
		}
		fs::path cwd = fs::current_path(ec);
		if (!ec) {
			if (fs::path found = search_up(cwd); !found.empty()) {
				return found.string();
			}
		}
		return std::string(".");
	}();
	return dir;
}

inline const std::string &poses() {
	static const std::string dir = repo() + "/poses";
	return dir;
}

inline const std::string &scripts() {
	static const std::string dir = repo() + "/game/tests/scripts";
	return dir;
}

} // namespace repo_dir
