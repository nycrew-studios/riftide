# Feel harness

The feel harness checks *what happens* and *what the player is shown* without anyone holding a controller. It has three layers:

| Layer | What it checks | Where | How to run |
|---|---|---|---|
| **Sim scenarios** | The rules: ticks, damage, credits, interrupts | `web/tests/feel/*.spec.ts` over `Scenario` (`web/tests/feel/scenario.ts`) | `cd web && npx vitest run tests/feel/` |
| **Client feedback trace** | What one client presents for each sim event: clips, sounds, VFX, HUD, prompts, banners, float texts | `web/src/trace/*`, `web/tests/feel/client_trace.feel.ts` | `cd web && npm run build && npm run test:feel` |
| **Multiplayer harness** | Compare raid events across clients. Verify Market delivery, tax and guest access in separate browser sessions. | `web/tests/feel/multiplayer.feel.ts` and `web/tests/feel/multiplayer_market.feel.ts`, `web/tests/feel/onlineServer.ts` | `make net-build && cd web && npm run build && npm run test:feel:mp` |

[test-impact-map.md](../test-impact-map.md) lists when each layer runs on its own (`make test-changed`). Both Playwright layers run locally only, like the visual suite.

---

## 1. Writing a sim scenario

`Scenario.create()` loads a raid level (default `citadel_grounds`) and starts a raid with one hero (`s.hero`). It steps the deterministic WASM sim one tick at a time. Players added with `s.spawn()` have **no bot brain**: they act only on what the script tells them. They come from the test-only `cc_scn_*` exports in `wasm/scenario_wasm.cpp`.

Each tick, every sim event lands in `s.timeline` as `{tick, type, actor, other, detail, value, value2, ev?}`. This includes events the client never sees. `type` is combat_core's event name (`down`, `revive_end`, `heal`, …). `ev` is set only when `wasm/combat_wasm.cpp` forwards the event to the client.

```ts
import { Scenario, TICKS_PER_SECOND, yawTo } from './scenario';
import { CMD } from '../../src/sim/types';

it('a revive finishes on start + revive_ticks - 1', async () => {
  const s = await Scenario.create();
  const a = s.hero;
  const h = s.actor(a);
  const b = s.spawn('player', { team: 1, at: [h.x + 8, h.z] });  // squadmate
  const r = s.spawn('player', { team: 2, at: [h.x - 8, h.z] });  // rival
  s.knockDown(a, r);                                             // r swings until a is down
  s.place(r, h.x - 20, h.z).place(b, s.actor(a).x + 1.5, s.actor(a).z);

  s.revive(b, a);                       // raid action, rides the next tick
  const start = s.waitFor('revive', { actor: b }).tick;
  s.hold(b, { aimYaw: yawTo(s.actor(b), s.actor(a)) });
  const done = s.waitFor('revived', { actor: a }, 6 * TICKS_PER_SECOND);
  expect(done.tick).toBe(start + 299);
});
```

Inputs:

| Call | Effect |
|---|---|
| `hold(id, {moveX, moveZ, aimYaw, mask})` / `hold(id, null)` | Input that stays on every tick until it is changed |
| `press(id, ...CMD.X)` | Commands for the next tick only (`CMD.LIGHT`, `CMD.TONIC`, …) |
| `act(id, RAID_OP.X, {place, index, slot, seam, count})` | A raid action for the next tick |
| `revive`, `reviveStop`, `execute`, `giveUp`, `drinkTonic`, `useUtility(id, beltSlot)` | Shorthands for the above (`reviveStop` also ends an `execute`) |
| `place(id, x, z)`, `setHp(id, hp)` | Direct set-up |
| `giveItem(id, itemId, count?, beltSlot?)` | Puts items in the raid inventory: the first free bag slot, or utility slot `beltSlot` (0 to 3) (SPEC-0003) |
| `knockDown(victim, attacker)` | Sets the victim to 1 HP, puts the attacker 1.5 m away, and swings until `down` |

Reading the result:

| Call | Returns |
|---|---|
| `step(n)` | The events of those ticks |
| `stepUntil(pred, max)` | The tick the predicate became true on; throws on timeout |
| `waitFor(type, filter?, max)` | The first matching event from now on; throws with the recent timeline on timeout |
| `events(type?, filter?)`, `first(type, filter?)` | Search the whole timeline |
| `down(id)` | `DownInfo`: down state, a reviver's `reviveChannelTicks` and `reviveStone` (SPEC-0003), plus the rules (`bleedTicks`, `crawlSpeedMps`, `reviveTicks`, `reviveReachM`, `executeTicks`, `crawlBleedPermille`, `strangerReviveItem`, …) |
| `items(id)`, `itemCount(id, itemId)` | The raid inventory (bag and worn slots in use), and the count of 1 item (SPEC-0003) |
| `describe(fromTick, types?)` | Readable lines for failure messages |

**Adding a SPEC acceptance criterion.** Reuse the fixtures in `downed.spec.ts` (`downedSquad()`) or `heal.spec.ts`, and each AC becomes one `it` with one or two expectations. Pin values against `s.down(a).rules` rather than literals when the AC is "per balance.json". Put a test that pins *today's* behaviour that the spec will change behind `// TODO(SPEC-000N)`, so the PR that changes it flips the expectation.

---

## 2. Reading a client trace

Each `HIT` cause includes the move ID in `move` and the collision source in `hitSource` (hitbox, projectile or hazard).
The multiplayer test writes `web/test-results/feel/mp-rescue-window.json` for [issue #71](rescue-window.md).
Each client records its own hits, down, revive attempts, interruptions and completion.
A missing hit has a null value. The first response measures the actual start of a revive.

Load the client with **`?trace=1`** and it records everything it presents in `window.__riftideTrace`. Without the flag, every hook is a single `if (feelTrace.on)` and costs nothing in production.

```js
__riftideTrace.entries()   // [{seq, tick, kind, id, actor?, cause, data}]
__riftideTrace.events()    // every sim event the client processed: {tick, ev, type, actor, other, detail, value}
__riftideTrace.since(seq)  // entries after seq
__riftideTrace.clear()
```

An entry's `kind` is one of:

| kind | id | data |
|---|---|---|
| `anim` | Clip name (glTF) or `rig:<key>` | `{from}` |
| `sound` | Cue id (`portal_beacon:<mode>` for the beacon) | `{volume, priority, played, muted}` and, for world sounds, `{x, z, listenerDist, atten}`. Out-of-range world sounds are `{played: false, inaudible: true}` |
| `vfx` | `impact_burst:<tier>`, `camera_kick`, `hit_flash`, `hitstop:<tier>`, `shockwave_ring`, `gear_swap_burst`, `class_skill:<move>`, `textured:<kind>`, `revive_ring` (the revive channel's ring, per revive in view) | Position, strength, size |
| `banner` | Banner text | `{duration}` |
| `hud` / `prompt` | `action_bar` / `interact_prompt` / `refusal_toast` | `{value}`: the new state (`null` when hidden). `action_bar` is each bar as `id:state:fill:title`, joined by ` \| ` (SPEC-0017); `refusal_toast` is one entry per pinned toast, `{value}` its text |
| `float` | Float text | `{kind, x, z}` |

`cause` is the sim event being processed when the entry was made. If none was, it is that actor's latest event within the last 2 ticks. `cause.tick` minus `entry.tick` is the presentation lag: online it is usually 5–25 ticks.

**In a Playwright test** (`web/tests/feel/trace.ts`):

```ts
await page.goto('/?map=citadel_grounds&trace=1');
await waitForRiftide(page);
// … drive with window.__riftide.setManualStep(true) / stepTicks(n, cmd) / scriptInput / raidAction / scenario()
const trace = await readTrace(page);
causedBy(trace, 'DOWN', 'banner');                // what DOWN put on screen
ofKind(trace, 'sound', 'player_hurt');
await saveTrace(info, 'my-case', trace);          // web/test-results/feel/my-case.{json,txt} + test attachment
```

In the client, `window.__riftide.scenario()` returns the same `ScenarioAbi` as Node (spawn scripted players, set HP, place them). It works only with `?trace=1`, offline. Steps are deterministic: `setManualStep(true)`, then `stepTicks(n)`.

**Event coverage.** `web/src/trace/eventPresentation.ts` declares, for every client `EV`, which channels present it (`anim`, `sound`, `vfx`, `banner`, `hud`, `float`), or marks it `silent` with a reason. `tests/feel/coverage.spec.ts` fails when:

- `processEvents` in `main.ts` handles an EV differently than declared;
- an EV is added without a declaration;
- combat_core gains an event that is neither forwarded nor listed in `UNFORWARDED_EVENTS`.

A gap the specs will fill is `silent` with `TODO(SPEC-000N)`: when you give it a presentation, change the declaration in the same PR.

---

## 3. Running the multiplayer harness

```bash
make net-build                # build/net/combat_server
cd web && npm run build       # the harness serves web/dist through the real gateway
npm run test:feel:mp
```

`startOnlineServer()` (`onlineServer.ts`) creates a scratch `riftide-feel-*` dir under the OS temp dir. In it, it:

- copies `poses/` and patches `net.json` (squad size, short queue wait, no bot fill, raid ports);
- builds a "calm" copy of the level, with no monster spawns and the squad starts a few metres apart;
- starts `combat_server lobby` and `deploy/riftide-gateway.mjs` on 6 free ports in 40000–60000, so nothing is shared with a dev server. It never touches `data/`.

Set `FEEL_KEEP_SERVER=1` to keep the dir for inspection.

The Bell Cache test uses two opposing players on a temporary Citadel Grounds map.
The fixture places the encounter near the cache and gives the Bellwarden 1 HP.
The rival defeats the boss. The key carrier unlocks the cache.
Both clients must receive the marker and both bell cues. The rival must take a revealed item.

The revive test opens four browser contexts:

- **alpha, bravo and charlie** are one squad;
- **delta** is a rival.

Delta walks to alpha (steering over the map's walk grid) and downs it. Bravo walks to alpha and holds the revive, retrying if it is interrupted or refused. Charlie watches. Then the test checks that:

- every client's timeline of alpha's `DOWN / REVIVE / REVIVE_END / REVIVED` events is identical;
- each client presented the expected banners and floats: the downed client, its squad and the rival each get different ones;
- banners and floats lag less than 90 ticks.

Outputs go to `web/test-results/feel/`: `mp-summary.txt` and per-client `mp-<name>.{json,txt}`.

`FEEL_DEBUG=1` prints the steering trail. Repeated ticks mean the test read the same frame more than once.
The driver reduces movement input near the target. It checks the distance again at least 12 ticks after requesting a stop.
The browser contexts use half the normal pixel density to reduce rendering work. The CSS viewport stays at 640 × 360.

`PLAYWRIGHT_CHROMIUM=/path/to/chrome` overrides the browser. Otherwise it uses `/usr/bin/chromium`, then the newest Playwright download.

To add a multiplayer AC, add steps after the revive (or a new `test` that reuses `openPeer`, `walkTo` and `until`). Compare `__riftideTrace.events()` across peers for the "same truth" part and `entries()` for the "what each saw" part.
