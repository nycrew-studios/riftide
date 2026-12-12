# SPEC-0021 — Squad pings and ally ultimate readiness

| Field | Value |
|---|---|
| Status | Draft. Pablo must approve §8 before implementation. |
| Owner | Tactical feedback |
| Reviewers | Pablo, input, HUD and netcode owners |
| Created | 2026-12-11 |
| GDD sections | [§3.2–3.3 and §7](../gdd.md) |
| Tracking | [#69](https://github.com/nycrew-studios/riftide/issues/69) · P1 |

## 1. Problem

The downed banner asks the player to call the squad. The action bar offers only Give up.
A standing player must open the full map to mark a location.
A squad cannot see when an ally's ultimate cooldown ends.

### Code audit at `8d15f1b`

- [SPEC-0001 §3.1](0001-downed-and-revive-feel.md) specifies Hold G for Help. [SPEC-0017 §3 and §8](0017-action-bar-and-pinned-refusals.md) defer that button and mention a standing wheel.
- `web/src/meta/settingsStore.ts` binds Interact to F, Map to M and Mute to N. Neither `KeybindMap` nor `web/src/sim/input.ts` supplies a ping action or wheel.
- `web/src/ui/hud/actionBar.ts` prints F. `web/src/main.ts` counts the actual Interact hold or button hold. A downed Interact press can also attempt a nearby portal.
- `web/src/ui/fullMap.ts` converts a click to metres. `sendSquadPing` draws locally and plays `ui_click` before any network result.
- `web/src/ui/minimap.ts` keeps 16 pings for 4 s each. Both maps share this list. The receive path discards the sender when drawing.
- `netcode/include/net/team_ping.h` carries only a point and the relay sender. `RaidHost::on_team_ping` excludes the sender and rivals. It rejects free-for-all raids.
- The host checks no downed or spectator state in that handler. It can relay to squad spectators. There is no acceptance receipt.
- `web/src/ui/hud/squad.ts` shows HP or status. The client requests `getCooldowns(heroId)` for the local kit. Squad rows have no ultimate field.

## 2. References

Use the Apex Legends rescue request from SPEC-0001.
Use distinct verbs from the review's [League communication reference](https://www.leagueoflegends.com/en-au/news/dev/dev-preseason-2023-how-it-landed/).
Omit free text and enemy tracking. A location can express an order without confirming that an enemy exists.

## 3. Player-facing behaviour

These controls and delivery rules are proposals.
Keep Map and its click or tap action. Keep the maps free of automatic raid information.
Support both `moba` and `wasd` with the same rebindable Ping action.

| Intent | Desktop | Touch and keyboard alternative | Meaning and marker |
|---|---|---|---|
| Map | M, then click | Tap minimap, then map | Existing spot on both maps |
| Focus | Tap G over ground or a visible rival | Select Focus, then select a point | Crosshair at the chosen point |
| Danger | Hold G, choose up, release | Choose Danger, then a point | Triangle at the risk |
| Cover | Hold G, choose right, release | Choose Cover, then a point | Shield at the place to protect |
| Retreat | Hold G, choose down, release | Choose Retreat, then a point | Double arrow at the destination |
| Acknowledge | Tap G over a live squad marker | Activate its acknowledgement button | Check beside the original order |
| Help | Hold G while downed | Hold the separate Help button | Cross at the sender's position |
| Give up | Hold Interact, default F | Hold the existing Give up button | Existing surrender action |

### Input and cancellation

- Freeze the ground point on Ping press. The left wheel sector selects Focus. Releasing in the centre cancels.
- For touch, open a labelled menu with a Ping button. Consume the next ground tap. Never issue an attack or movement from that tap.
- For keyboard access, offer focusable intent buttons and a point cursor. Use arrows to move it and Enter to send. Escape cancels.
- Keep the world running. Suppress only the inputs used by the menu. Never queue a skill, attack, interaction or movement from a selection.
- Ignore repeat key events and text entry. Cancel on loss of focus, pointer cancellation, map opening, pause, state change or disconnect.
- Read key labels from current bindings. Preserve existing saved bindings. If G already has an action, leave Ping unbound and offer rebinding.
- Use separate labelled controls of at least 44×44 CSS pixels. Keep both accessible when Being revived appears above Downed.
- Give each button a distinct accessible name. Announce accepted orders once in a polite live region. Never announce each cooldown tick.
- A downed player never opens the wheel. A fresh Help hold sends once. Release before the threshold cancels.
- Help never advances Give up, sends `RAID_OP.TEAR` or changes the revive. Require a fresh press after a state change.
- If the two holds overlap, cancel both. Require release before either can start again. Keep the existing Interact portal decision outside this change.
- The downed keyboard and touch buttons show separate progress. Do not advertise Help in Solos or without a squad recipient.

### Squad and sight

Show a typed ping at a fixed world point and on both maps.
Replace an off-screen world marker with a matching direction arrow at the viewport edge.
Apply [SPEC-0034](0034-crowded-fight-visibility.md) to avoid collisions with threats, controls and ally status.
Use a shape, verb and sender name. Acknowledge with a check and the ally's name.
A second ally can acknowledge independently. Never restart the original timer.

A Focus press on a visible rival samples the ground once.
Never transmit a target ID. Never follow a rival, attach a name, update a marker from movement or confirm a hit.
Remove any local target highlight immediately on sight loss. Keep only the original player-selected point until expiry.
A point in fog gives the same response on empty and occupied ground.
Help uses the sender's confirmed position at acceptance. The existing squad row tracks the ally separately.

| State | Send | Receive |
|---|---|---|
| Standing squad member | Map, 4 orders and acknowledgement | Own receipt and squad messages |
| Downed squad member | Map and Help | Squad messages and receipts |
| Fallen squad member watching an ally | None | Read-only squad view while authorized |
| Extracted, disconnected or unaffiliated spectator | None | None |
| Member of another squad | Own squad only | Own squad only |
| Solo | Local map spot only | No squad messages or readiness |
| Offline squad practice | Local preview only | No invented bot acknowledgement |

Keep the local map spot in Solos. Hide squad actions and readiness there.
Offer a per-sender mute and a squad mute for the current raid.
Mute removes that sender's ping visuals, sounds, pending notices and acknowledgements.
Do not hide automatic distress or readiness. Never replay muted messages after unmute.
Global audio mute leaves the visual messages intact. Avoid flashing and camera motion.

### Ultimate readiness

Show `R ready` with a filled symbol when a standing ally's confirmed ultimate cooldown reaches zero.
Show `R 8 s` with an outlined symbol for 8 s remaining. Round positive fractions up.
Use `R ?` when data is unavailable or stale. Hide the field while downed, fallen, extracted or disconnected.
Keep the HP and action state visible. Readiness means cooldown only. It does not promise enough mana or permission to cast.
Use the slot label R independently of the observer's key binding. Give the symbol the accessible name “Ultimate cooldown”.

## 4. Rules & tunables (sim)

No new combat command, sim event, target rule, bot order or change to the world hash.
Keep pings outside combat recordings. Only the current Give up action enters the sim.
Use 60 ticks/s for raid time. Use host monotonic time for message rate limits.

| File and key | Default | Bounds |
|---|---|---|
| `poses/raid.json` · `down.give_up_hold_ticks` | 90 ticks (1.5 s) | Existing parser, 1–864000 ticks. Unchanged. |
| `netcode/include/net/team_ping.h` · `kTeamPingMinGapUs` | 250000 µs (0.25 s) | Keep as the minimum gap |
| Same · `kTeamPingMaxDm`, `kMaxQueuedTeamPings` | ±100000 dm per axis, 32 messages | Keep as hard limits |
| New `web/src/ui/hud/pingModel.ts` · `wheelTicks` | 12 ticks (0.2 s) | 9–18 ticks (0.15–0.3 s) |
| Same · `helpTicks` | 24 ticks (0.4 s) | 15–45 ticks (0.25–0.75 s) |
| New host policy in `netcode/include/net/team_ping.h` · `orderTicks` | 240 ticks (4 s), same as map | 180–360 ticks (3–6 s) |
| Same · `helpExpiryTicks` | 360 ticks (6 s) | 240–480 ticks (4–8 s) |
| Same · `maxOrders`, `windowUs` | 3 orders in 3000000 µs (3 s) | 2–4 orders in 2–5 s |
| Same · `helpGapUs` | 5000000 µs (5 s) | 3–8 s |
| New `pingModel.ts` · `receiptTimeoutTicks` | 120 ticks (2 s) | 60–300 ticks (1–5 s) |

### Delivery contract

Preserve reliable `kTeamPing = 49` for ordinary map spots.
The codec rejects trailing bytes. Do not append fields to that message.
Propose a separate negotiated reliable message for typed pings, receipts and clear events.
Use the existing path through `netcode/src/client_session.cpp`, `wasm/net_wasm.cpp`, `web/src/sim/wasmBridge.ts` and `web/src/sim/onlineClient.ts`.
Older peers retain map access. Disable unsupported actions and show unavailable readiness.

| Trigger | Request or source | Host and client action |
|---|---|---|
| Map click | Existing `x_dm,z_dm` | Keep local echo and teammate relay. No extra typed echo. |
| Focus, Danger, Cover, Retreat | `nonce,kind,x_dm,z_dm` | Validate point. Send the accepted order to other eligible squad members. Return its ID to the sender. |
| Help | `nonce,kind=help` | Verify the sender is downed. Derive the point on the host. Reject supplied coordinates. |
| Acknowledge | `nonce,kind=ack,parentId` | Require a live typed order from a different squadmate. Relay the check to that squad once per ally and order. |
| Accepted order | Host supplies `raidId,id,sender,kind,x_dm,z_dm,issuedTick,expiresTick` | Draw once. Use the accepted point and expiry in the sender's receipt too. |
| Acknowledgement relay | `raidId,parentId,sender,issuedTick` | Update the matching live marker. Ignore unknown, duplicate or expired parents. Never acknowledge an acknowledgement. |
| Refusal / timeout | Sender-only `nonce,status`, lost connection or receipt timeout | Clear pending state. Show a local unavailable or rate-limit hint. Never claim delivery. |
| Expiry or removal | `confirmedTick >= expiresTick` or host `clear(id)` | Remove the marker, arrows, checks and queued sounds on all surfaces. |
| `EV_REVIVED`, `EV_DOWN_OUT`, `EV_KO`, `EV_EXTRACT` | Affected actor and confirmed roster state | Remove Help when the downed state ends. Clear all sender orders on departure or death. |
| Ally cooldown changes | Confirmed `CMD_SKILL_R` cooldown ticks and validity | Update the squad row. Never start a timer from `EV_MOVE_START` or infer readiness from a missing actor. |

- Resolve sender and team from the authenticated raid peer. Require an active raid, a loaded peer, a positive team and an eligible roster state.
- Check each recipient independently. Reject Solos even if team numbers match. Validate message kind, coordinate bounds, map bounds and parent ownership.
- Never accept a client sender, team, lifetime or readiness value. Do not distinguish hidden targets in refusal messages.
- Apply the minimum gap across all sends. Count Map and the 4 orders together in a sliding window. Help has a separate allowance.
- Measure receipt timeout from local submission. Never retry automatically. A host receipt confirms acceptance only.
- Ignore late receipts after expiry. Match each receipt to its raid and nonce before changing the sender's marker.
- Limit acknowledgements to once per parent per ally. Drop excess traffic without queuing it. Keep limits across reconnects within the raid.
- Deduplicate by raid, sender and nonce. Keep the latest live typed order per sender plus a separate Help marker. Clear replaced orders.
- Clear outgoing and incoming state on disconnect, raid change or loss of squad membership. Discard expired deliveries. Never replay old pings on reconnect.
- Keep the last mute choice on reconnect within the raid. Restore readiness only from a fresh confirmed update.

**Readiness data gap.** `wasm/combat_wasm.cpp` resolves `actor_command_moves` and reads the first matching move's cooldown.
It also returns zero for an invalid actor or missing move. `getCooldowns(actorId).r` alone cannot distinguish those states.
Use a new validity flag and confirmed tick on a squad-only update from the host.
Send the initial state, changes and a fresh snapshot after reconnect. Mark stalled or dropped data unknown immediately.
Use the sim's effective command binding. At this revision, `poses/actors.json` maps R as follows.

| Class | Move |
|---|---|
| Swordmaster | `spinning_attack` |
| Ranger | `zz_bow_barrage` |
| Mage | `wz_nova` |

Never use saved skill choices or a second cooldown table. Never publish ally readiness to rivals.

### Sound and trace

Use [SPEC-0036](0036-rescue-extraction-and-danger-audio.md) for priority and suppression.
Propose new private samples `ping_focus`, `ping_danger`, `ping_cover`, `ping_retreat`, `ping_help` and `ping_ack`.
Play once on accepted delivery or receipt. No world falloff applies. No rival hears them.
Preserve the existing map click. Keep cooldown updates silent.
Trace `hud`, `vfx` and `sound` with message ID, sender, intent, phase and expiry under `?trace=1`.
Use no synthetic combat cause. Check network delivery separately from presentation.

## 5. Feel matrix

| Phase | Animation, self / others | SFX, audience | VFX | HUD | Camera / haptics |
|---|---|---|---|---|---|
| Select / cancel | Continue current poses | Silent | Local point preview / clear | Labelled wheel / close | Unchanged |
| Map | Continue current poses | Existing local click | Map spot | Both maps | Unchanged |
| Focus / Cover / Retreat | Continue current poses | Distinct private C cue | Crosshair / shield / double arrow | Verb, sender, edge direction | Unchanged |
| Danger | Continue current poses | Private B warning | Triangle | Danger and direction | Unchanged |
| Help hold / send | Keep crawl or revive pose | Silent hold / private B call | Cross | Separate progress and sender | Unchanged |
| Give up | Keep existing downed pose | No ping | Existing hold fill | Independent danger button | Unchanged |
| Acknowledge | Continue current poses | Private C tick | Check on marker | Ally name and check | Unchanged |
| Cooldown / ready | Keep current poses | Silent | No world effect | Outline and time / filled symbol | Unchanged |
| Reject / expire / mute | Continue current poses | Silent | Remove marker | Local reason on rejection only | Unchanged |

## 6. Acceptance criteria

1. **AC-1** — Given either control scheme, when a player issues all 4 orders, then the map stays closed and combat input stays unchanged. Verify touch and keyboard alternatives in `web/tests/mobaControls.spec.ts` and `web/tests/feel/client_trace.feel.ts`.
2. **AC-2** — Given a downed player, when Help reaches 24 ticks, then send once without Give up or portal interaction. Verify cancellation at 23 ticks and independent Give up at 90 ticks. Extend `web/tests/actionBar.spec.ts` and `web/tests/downed.visual.ts`.
3. **AC-3** — Given a saved G binding, when settings migrate, then preserve it. Verify remapped labels, map click, expiry and shared map coordinates in `web/tests/full_map.spec.ts`.
4. **AC-4** — Given alpha and 2 allies against delta, when alpha sends an order, then each ally receives it once. Delta receives no packet. Verify acknowledgement, mute and expiry in `netcode/tests/team_ping_test.cpp` and `web/tests/feel/multiplayer.feel.ts`.
5. **AC-5** — Given duplicate, malformed, stale or excessive requests, when the host validates them, then enforce §4. Verify the gap at 249999 and 250000 µs, the fourth order, Help allowance and reconnect in `netcode/tests/team_ping_test.cpp`.
6. **AC-6** — Given a Focus point, when the rival moves behind smoke, then keep only the fixed point. Verify markers, edge arrows, team swaps, spectator restrictions and Solos in `web/tests/feel/multiplayer.feel.ts`.
7. **AC-7** — Given each class, when its R cooldown changes, then both allies see the confirmed value. Verify missing data, down, revive, disconnect, extraction and rival exclusion in `web/tests/feel/multiplayer.feel.ts` and `netcode/tests/raid_host_test.cpp`.

## 7. Test plan

This draft needs 0 builds and 0 tests.
After approval, combine input, HUD, netcode, WASM, audio, trace and visual checks with the 2 P0 specs.
Extend the existing 4-client harness. Its scripted combat path alone cannot prove real key handling.

1. Join alpha, bravo and charlie as a trio against delta. Disable voice. Keep the full map closed.
2. Issue each order with real controls. Move delta behind smoke. Acknowledge from bravo and mute alpha on charlie.
3. Down alpha. Use Help near a portal. Cancel one hold and complete the next. Revive alpha and verify removal.
4. Cast each ultimate. Compare both allies' rows with confirmed ticks. Disconnect, reconnect, spectate and repeat in Solos.
5. Repeat on both desktop schemes and touch. Inspect 1920×1080, 1280×720 and 844×390 with `?touch=1` on mobile.

## 8. Out of scope / open questions

Leave prompt validity with #65. Keep bot behaviour, voice chat, class kits and portal interactions outside this spec.

- [x] **Coordinator trial decision, 2026-12-12.** Use G if available. Hold for 0.2 s to open the wheel or 0.4 s for Help while downed. Cancel both conflicting holds.
- [x] **Coordinator trial decision, 2026-12-12.** Keep the last visible point. Give spectators read access only. Use the proposed mute and rate limits.
- [x] **Coordinator trial decision, 2026-12-12.** Show confirmed ultimate cooldown readiness. Show unknown when the client lacks data.
- [ ] **Netcode owner** — Confirm protocol negotiation, receipt timeout and the confirmed cooldown source.

## 9. Changelog

- 2026-12-11 — Draft from #69 and the input, map, network and cooldown audit.
