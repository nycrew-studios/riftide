# SPEC-0027 — Squad signals and Help

| Field | Value |
|---|---|
| Status | Draft. The gameplay owner approved a dedicated Help button, a separate key and held F for Give up. |
| Owner | Gameplay |
| Reviewers | Input, HUD and multiplayer leads |
| Created | 2026-12-12 |
| GDD sections | §3.3 and §7 |
| Tracking | [#69](https://github.com/nycrew-studios/riftide/issues/69), dependency for #72 |

## 1. Problem

A downed player has a Give up button. Asking for help requires opening the map and marking the correct spot.

## 2. References

SPEC-0017 §8 defers G until Help exists. The current game uses F or a pointer hold for Give up.
Keep the full-map click action in `web/src/ui/fullMap.ts`. Use the team relay in `netcode/src/raid_host.cpp`.

## 3. Player-facing behaviour

**First local slice.** While downed, press G once or tap Help to mark your location. Holding G never repeats. Holding F still gives up.
The sender sees the ordinary team marker. Connected teammates see that marker on both maps. The marker stays at the requested position.
Practice shows the marker locally. Bots do not promise a response. Disable Help without a teammate. Spectators cannot request help.
Use both WASD and click movement. Ignore text entry, pause, map overlays and repeated key events.
If another action uses G, keep that binding. Hide the G hint and use the Help button instead.
Show the current Interact key for Give up. The default key is F.
Both map and Help requests share the host's minimum interval online. Ask the player to retry an early Help request.
An early request creates no marker and starts no Help repeat delay. The sender sees local submission, not delivery confirmation.
The local Help delay starts on submission. Replacing a marker cannot shorten the delay. A new raid clears it.

**Proposed next slice.** Standing players hold G or the touch signal control and release over Focus, Danger, Cover or Retreat.
Cancel in the centre. A tap on a visible squad signal acknowledges it once. A muted sender cannot trigger a sound or marker.
Show a static world marker and an edge chevron outside the camera. Never attach the marker to a hidden target.
Remove hostile direction on loss of sight. Only show ultimate readiness from authoritative teammate state. Unknown readiness stays blank.
Spectators can read their own team's signals. Clear signals when the raid ends or the sender disconnects. Solos have no team signals.

## 4. Rules and tunables

The first slice sends a normal location ping. No new simulation event or network field is necessary.
The host determines the sender and the recipients. Server code drops free-for-all pings.
Typed signals, acknowledgement and readiness need a separately reviewed protocol update.

### Proposed protocol for review

Keep the current map request intact. The host assigns the sender from the connection.
Use a separate request for each of the following actions.

| Request | Input | Host response |
|---|---|---|
| Focus | Point under the cursor or touch | Mark the point to attack. Send no target identifier. |
| Danger | Point | Warn the squad to avoid this point. |
| Cover | Point | Ask the squad to protect this point. |
| Retreat | Point | Ask the squad to withdraw to this point. |
| Help | No location | Check the downed state. Use the current position of the sender. |
| Acknowledge | Signal identifier | Accept once per living teammate per active signal. Reject self and rival acknowledgements. |

The host supplies a raid-local identifier and the expiry tick. Reject new signals from spectators, disconnected players and Solo players.
Use the existing team relay audience. Reject acknowledgements after expiry or disconnect. Acknowledgements never extend the signal.
Discard a muted sender's signals before adding them to the display queue. Remove that sender's active markers on mute.
Clear the local queue on raid change. A reconnect must not restore expired signals.
Show a location as a player report. Never use an actor outside current sight to update a point or a direction.
Send ultimate readiness only to the same squad. Clear it on disconnect. Do not estimate cooldowns in the client.

### Practice rally dependency

The current `kTeamPing` relay never enters the simulation or replay. It cannot direct a bot.
Keep Help, map clicks and acknowledgements separate from any movement order.
SPEC-0023 AC-11 needs a distinct simulation command with a squad source, point and start tick.
Restrict the command to practice until a review confirms who can read its coordinates in online replays and inputs.
Use the 600-tick order and 3 m arrival radius from SPEC-0023. The marker lifetime and order lifetime are independent.
Survival, rescue, protection and combat retain priority.

| Setting | Source | Default | Bounds |
|---|---|---|---|
| Give up | `poses/raid.json` · down.give_up_hold_ticks | 90 ticks (1.5 s) | Existing rule |
| Ping lifetime | `web/src/ui/minimap.ts` · duration | 4 s (240 ticks at 60 Hz) | Existing presentation time |
| Host minimum gap | `netcode/include/net/team_ping.h` · kTeamPingMinGapUs | 250000 µs (0.25 s) | Existing host floor |
| Help repeat gap | Client proposal | 4 s (240 ticks) | 1–8 s |
| Proposed typed signal lifetime | Host | 240 ticks | 60–480 ticks |
| Proposed typed request interval | Host, shared with map and acknowledgement | 250 ms | 250–1000 ms |

## 5. Feel matrix

| Phase | Animation | Sound | Visual effect | HUD | Camera and haptics |
|---|---|---|---|---|---|
| Downed | Keep crawl | Existing down cue | Keep distress ring | Help beside Give up | Unchanged |
| Send Help | No action lock | No new audio | Static squad ping | Sender sees the location | Unchanged |
| Receive | No change | No new audio | Team marker | Full map and minimap | Unchanged |
| Select or cancel | Keep control | Silent | Proposed wheel | Highlight selection | Unchanged |
| Acknowledge | No change | Proposed quiet click for squad | Check mark | Sender sees one confirmation | Unchanged |
| Expiry | No change | Silent | Remove marker | Clear prompt on recovery | Unchanged |

## 6. Acceptance criteria

1. **AC-1** — Given a downed teammate, G or Help sends one ping without changing F progress. Verify `actionBar.spec.ts`, `downed.visual.ts` and `multiplayer.feel.ts`.
   Verify the remapped Interact key and a Help request within 250 ms of a map ping in `actionBar.spec.ts`.
2. **AC-2** — Given two allies and a rival, only the sender and allies see the location. Verify `full_map.spec.ts` and `multiplayer.feel.ts`.
3. **AC-3** — Given a signal, expiry, mute, disconnect and acknowledgement remove or silence it correctly. Extend `full_map.spec.ts` and the TeamPing server suite.
4. **AC-4** — Given a visible rival, sight loss removes the direction cue. Solos and spectators cannot send Help. Verify the browser trace under both control schemes.
5. **AC-5** — Verify all 4 standing actions without opening the map in `multiplayer.feel.ts`. Check touch and keyboard cancellation in `full_map.spec.ts`.
6. **AC-6** — Check ready, spent and disconnected states for 2 allies and 1 rival in `multiplayer.feel.ts`. Only allies see readiness.
7. **AC-7** — Verify that a Help or map ping cannot move a bot in `allyBots.spec.ts`. Test an explicit rally with `bot_ally_rally.json`.

## 7. Test plan

1. Down Alpha in the existing four-client test. Press G without opening the map. Repeat on touch.
2. Check Bravo and Charlie receive the ping. Check Delta receives none.
3. Revive Alpha. Confirm Help disappears. Test Give up separately.
4. Test the proposed standing signals after protocol review. Include a muted teammate and a reconnect.

## 8. Open questions

- [ ] Input lead — Confirm tap G for the trial. Existing bindings take priority.
- [ ] Multiplayer lead — Review the typed signal payload, acknowledgement and readiness fields.
- [ ] HUD lead — Approve marker lifetime, mute controls and touch wheel placement.
- [ ] Gameplay lead — Select a separate practice rally control or defer rally. Confirm the marker duration during an order.

## 9. Changelog

- 2026-12-12 — AC-1 checks G during an F hold, keyboard release on Give up and the touch Help button.

- 2026-12-12 — Separated the approved Help control from the proposed standing signals.
