cmake_minimum_required(VERSION 3.20)
project(combat_core_wasm LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Determinism flags matching combat_core/CMakeLists.txt & netcode/CMakeLists.txt
add_compile_options(-ffp-contract=off -fno-fast-math -fno-exceptions -O2)
add_compile_definitions(JSON_NOEXCEPTION)

set(COMBAT_CORE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../combat_core")
set(NETCODE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../netcode")
set(WEB_WASM_OUT_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../web/public/wasm")

set(COMBAT_CORE_SOURCES
	"${COMBAT_CORE_DIR}/src/archer.cpp"
	"${COMBAT_CORE_DIR}/src/balance.cpp"
	"${COMBAT_CORE_DIR}/src/bot_kit.cpp"
	"${COMBAT_CORE_DIR}/src/bots.cpp"
	"${COMBAT_CORE_DIR}/src/bots_cast.cpp"
	"${COMBAT_CORE_DIR}/src/bots_raid.cpp"
	"${COMBAT_CORE_DIR}/src/bots_ally.cpp"
	"${COMBAT_CORE_DIR}/src/bots_external.cpp"
	"${COMBAT_CORE_DIR}/src/brain.cpp"
	"${COMBAT_CORE_DIR}/src/cast_walk.cpp"
	"${COMBAT_CORE_DIR}/src/common.cpp"
	"${COMBAT_CORE_DIR}/src/data.cpp"
	"${COMBAT_CORE_DIR}/src/downed.cpp"
	"${COMBAT_CORE_DIR}/src/gadgets.cpp"
	"${COMBAT_CORE_DIR}/src/geometry.cpp"
	"${COMBAT_CORE_DIR}/src/haul.cpp"
	"${COMBAT_CORE_DIR}/src/hazards.cpp"
	"${COMBAT_CORE_DIR}/src/hits.cpp"
	"${COMBAT_CORE_DIR}/src/interact.cpp"
	"${COMBAT_CORE_DIR}/src/items.cpp"
	"${COMBAT_CORE_DIR}/src/level.cpp"
	"${COMBAT_CORE_DIR}/src/lunge.cpp"
	"${COMBAT_CORE_DIR}/src/monster_drops.cpp"
	"${COMBAT_CORE_DIR}/src/objectives_data.cpp"
	"${COMBAT_CORE_DIR}/src/run_through.cpp"
	"${COMBAT_CORE_DIR}/src/passives.cpp"
	"${COMBAT_CORE_DIR}/src/passives_data.cpp"
	"${COMBAT_CORE_DIR}/src/passives_hooks.cpp"
	"${COMBAT_CORE_DIR}/src/perks.cpp"
	"${COMBAT_CORE_DIR}/src/status.cpp"
	"${COMBAT_CORE_DIR}/src/moba.cpp"
	"${COMBAT_CORE_DIR}/src/paths.cpp"
	"${COMBAT_CORE_DIR}/src/pill.cpp"
	"${COMBAT_CORE_DIR}/src/progression.cpp"
	"${COMBAT_CORE_DIR}/src/projectiles.cpp"
	"${COMBAT_CORE_DIR}/src/raid.cpp"
	"${COMBAT_CORE_DIR}/src/recording.cpp"
	"${COMBAT_CORE_DIR}/src/regen.cpp"
	"${COMBAT_CORE_DIR}/src/execute.cpp"
	"${COMBAT_CORE_DIR}/src/pose_texts.cpp"
	"${COMBAT_CORE_DIR}/src/reactions.cpp"
	"${COMBAT_CORE_DIR}/src/replay.cpp"
	"${COMBAT_CORE_DIR}/src/script_kinds.cpp"
	"${COMBAT_CORE_DIR}/src/script_world.cpp"
	"${COMBAT_CORE_DIR}/src/script_loadout.cpp"
	"${COMBAT_CORE_DIR}/src/reliquary.cpp"
	"${COMBAT_CORE_DIR}/src/sigils.cpp"
	"${COMBAT_CORE_DIR}/src/search.cpp"
	"${COMBAT_CORE_DIR}/src/stacks.cpp"
	"${COMBAT_CORE_DIR}/src/gear_tiers.cpp"
	"${COMBAT_CORE_DIR}/src/weight.cpp"
	"${COMBAT_CORE_DIR}/src/seams.cpp"
	"${COMBAT_CORE_DIR}/src/sight.cpp"
	"${COMBAT_CORE_DIR}/src/skill_bar.cpp"
	"${COMBAT_CORE_DIR}/src/steering.cpp"
	"${COMBAT_CORE_DIR}/src/pack_group.cpp"
	"${COMBAT_CORE_DIR}/src/aggro.cpp"
	"${COMBAT_CORE_DIR}/src/wander.cpp"
	"${COMBAT_CORE_DIR}/src/world.cpp"
	"${COMBAT_CORE_DIR}/src/world_commands.cpp"
	"${COMBAT_CORE_DIR}/src/storeys.cpp"
	"${COMBAT_CORE_DIR}/src/traversal.cpp"
	"${COMBAT_CORE_DIR}/src/ward.cpp"
)

# Engine-free client netcode subset (Epic 4C: ClientSession, EventLedger, Protocol, Lobby/Account/Save codecs)
set(NETCODE_WASM_SOURCES
	"${NETCODE_DIR}/src/bytes.cpp"
	"${NETCODE_DIR}/src/client_session.cpp"
	"${NETCODE_DIR}/src/event_ledger.cpp"
	"${NETCODE_DIR}/src/protocol.cpp"
	"${NETCODE_DIR}/src/protocol_drops.cpp"
	"${NETCODE_DIR}/src/protocol_passives.cpp"
	"${NETCODE_DIR}/src/protocol_quantise.cpp"
	"${NETCODE_DIR}/src/protocol_save.cpp"
	"${NETCODE_DIR}/src/raid_counts.cpp"
	"${NETCODE_DIR}/src/raid_host.cpp"
	"${NETCODE_DIR}/src/raid_result.cpp"
	"${NETCODE_DIR}/src/roster_players.cpp"
	"${NETCODE_DIR}/src/team_ping.cpp"
	"${NETCODE_DIR}/src/mark_view.cpp"
	"${NETCODE_DIR}/src/view_hash.cpp"
	"${NETCODE_DIR}/third_party/enet/compress.c"
	"${NETCODE_DIR}/third_party/enet/callbacks.c"
)

add_executable(combat_core
	${COMBAT_CORE_SOURCES}
	${NETCODE_WASM_SOURCES}
	"${CMAKE_CURRENT_SOURCE_DIR}/combat_wasm.cpp"
	"${CMAKE_CURRENT_SOURCE_DIR}/net_wasm.cpp"
	"${CMAKE_CURRENT_SOURCE_DIR}/scenario_wasm.cpp"
)

target_include_directories(combat_core PRIVATE
	"${COMBAT_CORE_DIR}/include"
	"${NETCODE_DIR}/include"
	"${CMAKE_CURRENT_SOURCE_DIR}"
)
target_include_directories(combat_core SYSTEM PRIVATE
	"${COMBAT_CORE_DIR}/third_party"
	"${NETCODE_DIR}/third_party/enet/include"
)

set_target_properties(combat_core PROPERTIES
	SUFFIX ".js"
)

set(EXPORTED_FUNCS
	"_malloc,_free,_cc_init_poses,_cc_last_error,_cc_load_level,_cc_start_raid,_cc_start_raid_ex,_cc_start_raid_with_loadout,_cc_set_input_and_step,_cc_push_raid_action,_cc_teleport_actor,_cc_line_clear,_cc_tick,_cc_checksum_hex,_cc_actors_ptr,_cc_actor_count,_cc_projs_ptr,_cc_proj_count,_cc_hazards_ptr,_cc_hazard_count,_cc_events_ptr,_cc_event_count,_cc_shapes_ptr,_cc_shape_count,_cc_move_name,_cc_kind_name,_cc_seams_json,_cc_chest_json,_cc_inventory_json,_cc_cooldowns_json,_cc_raid_outcome,_cc_players_json,_cc_bodies_json,_cc_piles_json,_cc_raid_status_json,_cc_run_replay,_cc_net_set_time_us,_cc_net_on_connected,_cc_net_on_disconnected,_cc_net_on_packet,_cc_net_set_rtt_ms,_cc_net_pop_outbound,_cc_net_out_peer,_cc_net_out_channel,_cc_net_out_disconnect,_cc_net_out_ptr,_cc_net_out_len,_cc_net_codec_ptr,_cc_net_encode_hello,_cc_net_encode_lobby_json,_cc_net_decode_lobby_msg,_cc_net_raid_join,_cc_net_raid_loaded,_cc_net_raid_quit,_cc_net_raid_close,_cc_net_raid_advance,_cc_net_raid_status_json,_cc_net_raid_team_ping,_cc_net_raid_team_pings_json,_cc_scn_spawn_player,_cc_scn_queue_input,_cc_scn_set_hp,_cc_scn_events_json,_cc_scn_down_json"
)

string(APPEND EXPORTED_FUNCS ",_cc_reliquary_json")
string(APPEND EXPORTED_FUNCS ",_cc_novas_ptr,_cc_nova_count")

set(EXPORTED_RUNTIME
	"HEAPF32,HEAP32,HEAPU8,UTF8ToString,stringToUTF8,lengthBytesUTF8"
)

target_link_options(combat_core PRIVATE
	-sMODULARIZE=1
	-sEXPORT_ES6=1
	-sEXPORT_NAME=createCombatCore
	-sENVIRONMENT=web,node
	-sALLOW_MEMORY_GROWTH=1
	-sINITIAL_MEMORY=33554432
	-sSTACK_SIZE=1048576
	"-sEXPORTED_RUNTIME_METHODS=${EXPORTED_RUNTIME}"
	"-sEXPORTED_FUNCTIONS=${EXPORTED_FUNCS}"
)

add_custom_command(TARGET combat_core POST_BUILD
	COMMAND ${CMAKE_COMMAND} -E make_directory "${WEB_WASM_OUT_DIR}"
	COMMAND ${CMAKE_COMMAND} -E copy_if_different "$<TARGET_FILE_DIR:combat_core>/combat_core.js" "${WEB_WASM_OUT_DIR}/combat_core.js"
	COMMAND ${CMAKE_COMMAND} -E copy_if_different "$<TARGET_FILE_DIR:combat_core>/combat_core.wasm" "${WEB_WASM_OUT_DIR}/combat_core.wasm"
	COMMENT "Copying combat_core.js and combat_core.wasm to web/public/wasm/"
)
