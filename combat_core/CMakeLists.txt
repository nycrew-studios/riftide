cmake_minimum_required(VERSION 3.20)
project(combat_core LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Determinism flags must match gdextension/SConstruct.
# Warnings are errors here (#309: the core and its tests build clean on gcc 15); the SCons build only warns.
add_compile_options(-ffp-contract=off -fno-fast-math -Wall -Wextra -Werror)
# godot-cpp builds without exceptions; the core is built the same way here.
add_compile_definitions(JSON_NOEXCEPTION)

# No target takes the checkout's path as a -D definition: ccache hashes it, so a second worktree would compile every such
# file again (#1647). Programs find the repo when they run (cli/repo_dir.h): COMBAT_REPO_DIR, which ctest sets below, or
# the folder above the executable that holds poses/.
cmake_path(SET COMBAT_REPO_DIR NORMALIZE "${CMAKE_CURRENT_SOURCE_DIR}/..")

add_library(combat_core STATIC
	src/archer.cpp
	src/balance.cpp
	src/bot_kit.cpp
	src/bots.cpp
	src/bots_cast.cpp
	src/bots_raid.cpp
	src/bots_external.cpp
	src/brain.cpp
	src/cast_walk.cpp
	src/common.cpp
	src/data.cpp
	src/downed.cpp
	src/gadgets.cpp
	src/geometry.cpp
	src/haul.cpp
	src/hazards.cpp
	src/hits.cpp
	src/interact.cpp
	src/items.cpp
	src/level.cpp
	src/lunge.cpp
	src/moba.cpp
	src/monster_drops.cpp
	src/objectives_data.cpp
	src/run_through.cpp
	src/passives.cpp
	src/passives_data.cpp
	src/passives_hooks.cpp
	src/perks.cpp
	src/status.cpp
	src/paths.cpp
	src/pill.cpp
	src/progression.cpp
	src/projectiles.cpp
	src/raid.cpp
	src/recording.cpp
	src/regen.cpp
	src/execute.cpp
	src/revive_item.cpp
	src/pose_texts.cpp
	src/reactions.cpp
	src/replay.cpp
	src/script_kinds.cpp
	src/script_world.cpp
	src/script_loadout.cpp
	src/reliquary.cpp
	src/sigils.cpp
	src/search.cpp
	src/stacks.cpp
	src/gear_tiers.cpp
	src/weight.cpp
	src/seams.cpp
	src/sight.cpp
	src/skill_bar.cpp
	src/steering.cpp
	src/pack_group.cpp
	src/aggro.cpp
	src/wander.cpp
	src/world.cpp
	src/world_commands.cpp
	src/storeys.cpp
	src/traversal.cpp
	src/ward.cpp
)
target_include_directories(combat_core PUBLIC include)
target_include_directories(combat_core SYSTEM PRIVATE third_party)
target_compile_options(combat_core PRIVATE -fno-exceptions)

add_executable(combat_replay cli/replay_main.cpp)
target_link_libraries(combat_replay PRIVATE combat_core)
target_compile_options(combat_replay PRIVATE -fno-exceptions)

# The sim benchmark (#583, make bench): N actors on a generated floor, microseconds a tick. make bench builds it in
# Release (build/bench); it prints the build type it was built with.
add_executable(combat_bench cli/bench_main.cpp)
target_link_libraries(combat_bench PRIVATE combat_core)
target_compile_options(combat_bench PRIVATE -fno-exceptions)
target_compile_definitions(combat_bench PRIVATE COMBAT_BUILD_TYPE="${CMAKE_BUILD_TYPE}")

# Tools that only need combat_replay (tools/feelcheck) configure with -DCOMBAT_TESTS=OFF, so they
# build where GoogleTest is not installed. make core-test keeps the default and requires it.
option(COMBAT_TESTS "Build the GoogleTest suite" ON)
if(NOT COMBAT_TESTS)
	return()
endif()

find_package(GTest REQUIRED)
enable_testing()
file(GLOB COMBAT_TEST_SOURCES CONFIGURE_DEPENDS tests/*.cpp)
add_executable(combat_core_tests ${COMBAT_TEST_SOURCES})
target_link_libraries(combat_core_tests PRIVATE combat_core GTest::gtest_main)
target_include_directories(combat_core_tests SYSTEM PRIVATE third_party)
target_include_directories(combat_core_tests PRIVATE cli)
# raid_reset_test.cpp runs combat_replay from beside the tests' executable as a cold process.
add_dependencies(combat_core_tests combat_replay)
# One ctest entry per gtest shard, not one process per test: every test that loads poses/ shares the process's one
# load (tests/test_util.h), and gtest deals the tests out round-robin, so the slow ones spread over the shards.
# ctest counts shards: each shard writes its cases to gtest/<shard>.xml, and make core-test counts the cases from them
# (tools/gtest_count.sh).
set(COMBAT_TEST_SHARDS 16)
math(EXPR COMBAT_LAST_SHARD "${COMBAT_TEST_SHARDS} - 1")
foreach(shard RANGE ${COMBAT_LAST_SHARD})
	add_test(NAME combat_core_tests_${shard} COMMAND combat_core_tests)
	set_tests_properties(combat_core_tests_${shard} PROPERTIES ENVIRONMENT
			"COMBAT_REPO_DIR=${COMBAT_REPO_DIR};GTEST_TOTAL_SHARDS=${COMBAT_TEST_SHARDS};GTEST_SHARD_INDEX=${shard};GTEST_OUTPUT=xml:${CMAKE_BINARY_DIR}/gtest/${shard}.xml")
endforeach()
