# The netcode library (#675, docs/architecture-online.md): engine-free C++20, the vendored ENet, links
# combat_core. make net-test builds and runs combat_net_tests; make net-windows cross-builds the library with
# tools/windows/mingw-toolchain.cmake.
cmake_minimum_required(VERSION 3.20)
project(combat_net LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

cmake_path(SET COMBAT_REPO_DIR NORMALIZE "${CMAKE_CURRENT_SOURCE_DIR}/..")

# combat_core as built by make core-test, without its tests and tools: only what combat_net links is built.
set(COMBAT_TESTS OFF CACHE BOOL "" FORCE)
add_subdirectory("${COMBAT_REPO_DIR}/combat_core" combat_core EXCLUDE_FROM_ALL)

# ENet 1.3.18, unmodified (third_party/enet/LICENSE, docs/assets.md): built with its own warnings off.
set(ENET_DIR "${CMAKE_CURRENT_SOURCE_DIR}/third_party/enet")
add_library(enet STATIC
	${ENET_DIR}/callbacks.c
	${ENET_DIR}/compress.c
	${ENET_DIR}/host.c
	${ENET_DIR}/list.c
	${ENET_DIR}/packet.c
	${ENET_DIR}/peer.c
	${ENET_DIR}/protocol.c
	${ENET_DIR}/unix.c
	${ENET_DIR}/win32.c
)
target_include_directories(enet SYSTEM PUBLIC ${ENET_DIR}/include)
target_compile_options(enet PRIVATE -w)
if(WIN32)
	target_link_libraries(enet PUBLIC ws2_32 winmm)
else()
	# ENet's own configure step (its CMakeLists.txt): without these unix.c falls back to select, gethostbyname and
	# no MSG_TRUNC check on a datagram too long for the buffer.
	include(CheckFunctionExists)
	include(CheckStructHasMember)
	include(CheckTypeSize)
	foreach(fn fcntl poll getaddrinfo getnameinfo gethostbyname_r gethostbyaddr_r inet_pton inet_ntop)
		string(TOUPPER "HAS_${fn}" flag)
		check_function_exists(${fn} ${flag})
		if(${flag})
			target_compile_definitions(enet PRIVATE ${flag}=1)
		endif()
	endforeach()
	check_struct_has_member("struct msghdr" "msg_flags" "sys/types.h;sys/socket.h" HAS_MSGHDR_FLAGS)
	set(CMAKE_EXTRA_INCLUDE_FILES "sys/types.h" "sys/socket.h")
	check_type_size("socklen_t" HAS_SOCKLEN_T BUILTIN_TYPES_ONLY)
	unset(CMAKE_EXTRA_INCLUDE_FILES)
	foreach(flag HAS_MSGHDR_FLAGS HAS_SOCKLEN_T)
		if(${flag})
			target_compile_definitions(enet PRIVATE ${flag}=1)
		endif()
	endforeach()
endif()

add_library(combat_net STATIC
	src/account.cpp
	src/account_market.cpp
	src/account_stash.cpp
	src/account_trade.cpp
	src/bytes.cpp
	src/client_session.cpp
	src/enet_transport.cpp
	src/event_ledger.cpp
	src/journal.cpp
	src/lobby.cpp
	src/lobby_account.cpp
	src/lobby_friends.cpp
	src/loop_transport.cpp
	src/los_culling.cpp
	src/market.cpp
	src/loyalty.cpp
	src/account_barter.cpp
	src/durability.cpp
	src/account_repair.cpp
	src/account_contracts.cpp
	src/contracts.cpp
	src/saves_contracts.cpp
	src/account_stash_upgrade.cpp
	src/net_sim.cpp
	src/protocol.cpp
	src/protocol_drops.cpp
	src/protocol_passives.cpp
	src/protocol_quantise.cpp
	src/protocol_save.cpp
	src/raid_counts.cpp
	src/raid_host.cpp
	src/raid_log_file.cpp
	src/team_ping.cpp
	src/mark_view.cpp
	src/view_hash.cpp
	src/raid_result.cpp
	src/roster_players.cpp
	src/saves.cpp
	src/saves_account.cpp
	src/saves_journal.cpp
	src/saves_rules.cpp
	src/saves_settle.cpp
	src/saves_uids.cpp
	src/saves_skills.cpp
	src/skills.cpp
)
# The lobby's raid starter (#684) and POSIX WebSocket transport (#9): the server's platform only, never the MinGW build.
if(NOT WIN32)
	target_sources(combat_net PRIVATE src/raid_starter.cpp src/ws_transport.cpp)
endif()
target_include_directories(combat_net PUBLIC include)
target_include_directories(combat_net SYSTEM PRIVATE "${COMBAT_REPO_DIR}/combat_core/third_party")
target_compile_definitions(combat_net PRIVATE JSON_NOEXCEPTION)
# The sim's determinism flags (combat_core/CMakeLists.txt): prediction will run sim code from here.
target_compile_options(combat_net PRIVATE -ffp-contract=off -fno-fast-math -Wall -Wextra -Werror -fno-exceptions)
target_link_libraries(combat_net PUBLIC combat_core enet)

# The raid process (#681) and the lobby (#684): combat_server raid | lobby. make server builds it Release and static into build/server; the test
# build compiles it too.
option(COMBAT_SERVER_STATIC "Link combat_server statically (make server)" OFF)
add_executable(combat_server server/main.cpp)
target_link_libraries(combat_server PRIVATE combat_net)
target_include_directories(combat_server SYSTEM PRIVATE "${COMBAT_REPO_DIR}/combat_core/third_party")
target_compile_definitions(combat_server PRIVATE JSON_NOEXCEPTION)
target_compile_options(combat_server PRIVATE -ffp-contract=off -fno-fast-math -Wall -Wextra -Werror -fno-exceptions)
if(COMBAT_SERVER_STATIC)
	target_link_options(combat_server PRIVATE -static)
endif()

# net::Bot (#682): a ClientSession on a seeded input pattern. combat_bot (#684, #682) plays one through a lobby or
# straight into a raid; combat_net_soak (make net-soak) runs a raid of 15 in one process on a virtual clock.
add_library(combat_net_bot STATIC bot/bot.cpp)
target_include_directories(combat_net_bot PUBLIC bot)
target_link_libraries(combat_net_bot PUBLIC combat_net)
target_compile_options(combat_net_bot PRIVATE -ffp-contract=off -fno-fast-math -Wall -Wextra -Werror -fno-exceptions)

add_executable(combat_bot bot/main.cpp)
target_link_libraries(combat_bot PRIVATE combat_net_bot)
target_compile_options(combat_bot PRIVATE -ffp-contract=off -fno-fast-math -Wall -Wextra -Werror -fno-exceptions)
if(COMBAT_SERVER_STATIC)
	target_link_options(combat_bot PRIVATE -static)
endif()

# The soak's level is combat_bench's generated floor (combat_core/cli/bench_level.h).
add_executable(combat_net_soak soak/main.cpp)
target_link_libraries(combat_net_soak PRIVATE combat_net_bot)
target_include_directories(combat_net_soak PRIVATE "${COMBAT_REPO_DIR}/combat_core/cli")
target_include_directories(combat_net_soak SYSTEM PRIVATE "${COMBAT_REPO_DIR}/combat_core/third_party")
target_compile_definitions(combat_net_soak PRIVATE JSON_NOEXCEPTION)
target_compile_options(combat_net_soak PRIVATE -ffp-contract=off -fno-fast-math -Wall -Wextra -Werror -fno-exceptions)

# Macro-raid concurrency load soak (Epic 10, #24): 8-10+ simultaneous 12-15p raids with LOS culling active.
add_executable(combat_multi_soak soak/multi_main.cpp)
target_link_libraries(combat_multi_soak PRIVATE combat_net)
target_include_directories(combat_multi_soak SYSTEM PRIVATE "${COMBAT_REPO_DIR}/combat_core/third_party")
target_compile_definitions(combat_multi_soak PRIVATE JSON_NOEXCEPTION)
target_compile_options(combat_multi_soak PRIVATE -ffp-contract=off -fno-fast-math -Wall -Wextra -Werror -fno-exceptions)

option(COMBAT_NET_TESTS "Build the GoogleTest suite" ON)
if(NOT COMBAT_NET_TESTS)
	return()
endif()

find_package(GTest REQUIRED)
enable_testing()
file(GLOB COMBAT_NET_TEST_SOURCES CONFIGURE_DEPENDS tests/*.cpp)
if(WIN32)
	# Match the platform-specific sources in combat_net above. These fixtures
	# link the process raid starter (fork/wait) or require POSIX sockets.
	list(FILTER COMBAT_NET_TEST_SOURCES EXCLUDE REGEX "/(raid_starter|queues|saves|saves_skills|ws_transport)_test\\.cpp$")
endif()
add_executable(combat_net_tests ${COMBAT_NET_TEST_SOURCES})
target_link_libraries(combat_net_tests PRIVATE combat_net_bot GTest::gtest_main)
target_compile_options(combat_net_tests PRIVATE -ffp-contract=off -fno-fast-math -Wall -Wextra -Werror)
# The protocol test (#676) builds combat_bench's world from its generated level (combat_core/cli/bench_level.h).
target_include_directories(combat_net_tests PRIVATE "${COMBAT_REPO_DIR}/combat_core/cli")
# The saves test (#684) reads the JSON it wrote with the library's own nlohmann, built the same way.
target_include_directories(combat_net_tests SYSTEM PRIVATE "${COMBAT_REPO_DIR}/combat_core/third_party")
target_compile_definitions(combat_net_tests PRIVATE JSON_NOEXCEPTION)
# The tests find the repo when they run, not by a path compiled in (combat_core/cli/repo_dir.h, #1647).
include(GoogleTest)
gtest_discover_tests(combat_net_tests PROPERTIES ENVIRONMENT "COMBAT_REPO_DIR=${COMBAT_REPO_DIR}")
