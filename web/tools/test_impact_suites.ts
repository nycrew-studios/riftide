// Test-file names the impact resolver (test_impact.ts) schedules. Kept apart so test_impact.ts stays under 600 lines.
// Every `tests/**/*.spec.ts` must appear here or in the allowlist of tests/testImpact.spec.ts (no-orphans guard).

/** Vitest suites that load no WASM: they run with a plain `vitest run`. */
export const PURE_TESTS = {
  gdd: 'tests/gdd.spec.ts',
  impact: 'tests/testImpact.spec.ts',
  weaponGltf: 'tests/weaponGltf.spec.ts',
  audio: 'tests/audio.spec.ts',
  los: 'tests/losOcclusion.spec.ts',
  mapEditor: 'tests/mapEditor.spec.ts',
  phase1Contract: 'tests/phase1Contract.spec.ts',
  vaultParity: 'tests/vaultParity.spec.ts',
  wardParity: 'tests/wardParity.spec.ts',
  // Text-only: every client EV has a declared presentation (main.ts, src/trace, events.h, combat_wasm.cpp).
  feelCoverage: 'tests/feel/coverage.spec.ts',
  // Pure TS over sim / actor / UI / meta modules (none imports src/sim/wasmBridge).
  actorInterpolator: 'tests/actor_interpolator.spec.ts',
  animBlend: 'tests/animBlend.spec.ts',
  heroAnimation: 'tests/heroAnimation.spec.ts',
  skillFeedback: 'tests/skillFeedback.spec.ts',
  revenants: 'tests/revenants.spec.ts',
  combatSfx: 'tests/combatSfx.spec.ts',
  drinkFeedback: 'tests/drinkFeedback.spec.ts', // SPEC-0002: the drink's HUD and presentation helpers
  fullMap: 'tests/full_map.spec.ts',
  mapSelection: 'tests/mapSelection.spec.ts',
  localSaveRecovery: 'tests/localSaveRecovery.spec.ts',
  hollow: 'tests/hollow.spec.ts',
  dungeonFloor: 'tests/dungeonFloor.spec.ts',
  // Issue #66: bot squad layout per map (selected squad size), pure TS over the visual manifests.
  botRoster: 'tests/botRoster.spec.ts',
  mobaControls: 'tests/mobaControls.spec.ts',
  onlineClientSession: 'tests/online_client_session.spec.ts',
  playtestFixes: 'tests/playtest_fixes.spec.ts',
  spectate: 'tests/spectate.spec.ts',
  // Downed / revive / tonic client presentation (SPEC-0001 AC-2/3/4/5): pure modules, no WASM.
  presentationPose: 'tests/presentationPose.spec.ts',
  downedPresentation: 'tests/downedPresentation.spec.ts',
  // SPEC-0011: reads web/src/**/*.css, web/src/ui/riftcut/* and web/public/fonts/* as text.
  uiTokens: 'tests/uiTokens.spec.ts',
  // SPEC-0015: hub tab model, Dive flow state and the no-guild copy scan. Pure modules / text scans, no DOM.
  hubNav: 'tests/hubNav.spec.ts',
  diveFlow: 'tests/diveFlow.spec.ts',
  noGuildCopy: 'tests/noGuildCopy.spec.ts',
  // SPEC-0012: ItemSlot, item ledger, loadout names (happy-dom); reads UI sources as text.
  itemSlot: 'tests/itemSlot.spec.ts',
  // SPEC-0013: kit bar, 4-slot belt, raid-HUD split models (happy-dom); reads defs.h, input.ts and HUD CSS as text.
  kitBar: 'tests/kitBar.spec.ts',
  // SPEC-0017: action bar model + DOM, pinned refusal toasts, the reason table (happy-dom); reads poses-bundle.json.
  actionBar: 'tests/actionBar.spec.ts',
  refusalReasons: 'tests/refusalReasons.spec.ts',
  // SPEC-0018: raid loot panels, Take all planner and F key (happy-dom); reads web/src/ui/loot/* as text.
  lootPanels: 'tests/lootPanels.spec.ts',
  // SPEC-0014: deploy veil timing model, brief card and copy (happy-dom); reads the deploy CSS and kit tokens as text.
  deployVeil: 'tests/deployVeil.spec.ts',
  // SPEC-0016: ListLedger model, key filter, Sanctuary / Class / Store models. Pure TS over meta and ui modules.
  listLedger: 'tests/listLedger.spec.ts', // also reads web/public/poses-bundle.json (the meta catalog)
  listLedgerView: 'tests/listLedgerView.spec.ts', // happy-dom (devDependency): the view's key routing
  storeModel: 'tests/storeModel.spec.ts', // also reads web/public/poses-bundle.json
  merchantsModel: 'tests/merchantsModel.spec.ts', // Merchants, Market and Contracts models: pure TS, also read the meta catalog
  marketModel: 'tests/marketModel.spec.ts',
  contractsModel: 'tests/contractsModel.spec.ts',
  hubLedgerTabs: 'tests/hubLedgerTabs.spec.ts', // happy-dom: Merchants scrap confirm, Class skin focus, Market search
} as const;

// SPEC-0015 pure suites. `noGuildCopy` reads web/src (all .ts) and poses/*.json; `hubNav` reads `MetaSnapshot`.
// So they run for the visual UI, web-meta, wasm-bridge and combat-core (poses) areas.
export const SPEC_0015_PURE = [PURE_TESTS.hubNav, PURE_TESTS.diveFlow, PURE_TESTS.noGuildCopy] as const;

/** Pure suites that every `web-visual-ui` change runs (the Riftcut UI port adds its suites here, SPEC-0011..0018). */
export const WEB_UI_PURE_TESTS: readonly string[] = [
  PURE_TESTS.revenants, PURE_TESTS.mapSelection,
  PURE_TESTS.heroAnimation, PURE_TESTS.skillFeedback,
  PURE_TESTS.presentationPose, PURE_TESTS.downedPresentation, PURE_TESTS.uiTokens, PURE_TESTS.itemSlot, PURE_TESTS.kitBar, PURE_TESTS.deployVeil,
  PURE_TESTS.dungeonFloor, PURE_TESTS.actionBar, PURE_TESTS.refusalReasons, PURE_TESTS.lootPanels,
  ...SPEC_0015_PURE,
  PURE_TESTS.listLedger, PURE_TESTS.listLedgerView, PURE_TESTS.storeModel,
  PURE_TESTS.merchantsModel, PURE_TESTS.marketModel, PURE_TESTS.contractsModel, PURE_TESTS.hubLedgerTabs,
];

/** Vitest suites that load the WASM bridge, or spawn combat_server / gateway. */
export const WASM_TESTS = {
  wasm: 'tests/wasm.spec.ts',
  gameplay: 'tests/gameplay.spec.ts',
  mobaCombat: 'tests/mobaCombat.spec.ts',
  mapStructures: 'tests/mapStructures.spec.ts',
  epics1_2: 'tests/epics1_2.spec.ts',
  epics3_4: 'tests/epics3_4.spec.ts',
  epic5_meta: 'tests/epic5_meta.spec.ts',
  epic7_skins: 'tests/epic7_skins_ui.spec.ts',
  epic9_roster: 'tests/epic9_economy_roster.spec.ts',
  epic11_hud: 'tests/epic11_hud_queues.spec.ts',
  map: 'tests/map.spec.ts',
  raidPacing: 'tests/raidPacing.spec.ts',
  supabaseAuth: 'tests/supabase_auth.spec.ts',
  // Not pure: its drain case spawns build/net/combat_server, which only this job builds (needs_combat_server).
  epic10Gateway: 'tests/epic10_gateway_telemetry.spec.ts',
  // Headless sim scenarios (the cc_scn_* exports in wasm/scenario_wasm.cpp).
  feelDowned: 'tests/feel/downed.spec.ts',
  allyBots: 'tests/feel/allyBots.spec.ts',
  allyConfig: 'tests/feel/allyConfig.spec.ts',
  feelHeal: 'tests/feel/heal.spec.ts',
  feelReliquary: 'tests/feel/reliquary.spec.ts',
  teamCombat: 'tests/feel/teamCombat.spec.ts',
  teamCombatMage: 'tests/feel/teamCombatMage.spec.ts',
  teamCombatSword: 'tests/feel/teamCombatSword.spec.ts',
} as const;

// Feel-harness files whose change re-runs the multiplayer harness, beside the online/netcode/core graph.
export const FEEL_MP_FILES = [
  'web/tests/feel/multiplayer.feel.ts',
  'web/tests/feel/multiplayer_market.feel.ts',
  'web/tests/feel/onlineServer.ts',
  'web/tests/feel/trace.ts',
  'web/playwright.feel.config.ts',
];
