# Practice ally tests for issue #72

12 December 2026 · [SPEC-0023](../specs/0023-practice-ally-bots.md) · Draft from [PR #82](https://github.com/nycrew-studios/riftide/pull/82)

The game keeps `bots.ally.enabled` and `rival_squads` off.
The test harness enables the ally rules in an isolated copy.
An ally with this setting can collect a healing stone even below the usual minimum loot value.
The bot uses the same revive and interruption rules as a person.

## Evidence

The [14 decision tests](../../web/tests/feel/allyBots.spec.ts) use the production bot launcher.
The [18 settings tests](../../web/tests/feel/allyConfig.spec.ts) check the loader.

| Criteria | Result |
| --- | --- |
| AC-1 and AC-10 | A disabled ally and a solo rival kept their usual goals. Only an enabled ally followed a teammate beyond 25 m. Map access remains open. |
| AC-2 | The bot reached a teammate from 15 m within 600 ticks. The revive took 180 ticks with a stone and 300 without one. |
| AC-3 | The bot fought a visible rival 5 m from the teammate before starting the revive. |
| AC-4 | The bot stopped for a nearby rival. It kept its stone and used it on the successful retry. |
| AC-5 | A rival behind rock caused no delay. |
| AC-6 and AC-8 | The bot returned after protecting a teammate. Two more cases took it beyond 20 m for a revive. It returned to the original chest or chose another after seeing the empty chest. |
| AC-7 | The bot moved away from a visible rival toward a standing teammate. |
| AC-9 | All 7 practice recordings matched their stored combat and raid checksums. Each ran twice in native code and once in WASM. |
| AC-13 | A downed bot crawled toward a teammate 10 m away and stopped within 2 m. At 40 m it chose the seam. |

The [interrupted rescue replay](../../replays/bot_ally_interrupted_rescue.json) starts the revive on tick 125.
The bot stops on tick 298 and downs the new threat on tick 328.
It starts again on tick 352 and completes on tick 651.
The [safe rescue replay](../../replays/bot_ally_safe_rescue.json) uses a stone from tick 125 through 304.

Run `node wasm/verify_determinism.mjs` with matching native, WASM and pose builds.
Both replay runners use [the same settings](../../wasm/replay_groups.mjs).
Running a practice script directly with the default poses would test the disabled behavior.

## Return after a rescue

The [loot search](../../combat_core/src/bots_raid.cpp) remembers the chest location during a rescue.
It checks the contents again when sight returns. In one case, a second player took the last 2 items during the revive.
In the other case, those items stayed in the chest. Both cases put another chest closer to the bot.
The previous build moved 0.447 m sideways toward the closer chest in the first 8 ticks after resuming.
The current build moved less than 0.1 m sideways in both cases. It went toward the remembered chest.
It took the next item from the closer chest only when the original chest was empty.

## Remaining work

- AC-10 needs a decision about the local Obsidian Citadel launcher. The online map disallows bot fill. The offline launcher still accepts bots.
- AC-11 needs the deterministic team rally action from #69. The existing position ping only reaches clients.
- AC-12 needs 4 practice raids with new players and 2 allies. Automated scenarios do not measure player understanding.
- AC-14 waits for that playtest before enabling rival squad behavior.
