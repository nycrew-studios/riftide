# SPEC-0021 — Whole-game quality review

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Riftide |
| Reviewers | Art and game design |
| Created | 2026-12-12 |
| GDD sections | §§1–9 |
| Tracking | Local player journey review |

## 1. Problem

The first art pass covered one dungeon. Players start in a gear list with no large view of their hero.
In a raid, two equipment messages can obscure the hero. The results screen labels starter gear as extracted.

## 2. References

Follow the [GDD](../gdd.md), [style bible](../../asset_pipeline/style_bible.md) and [mood board](../../asset_pipeline/riftide_asset_moodboard.html).
Keep the Sanctuary flow in SPEC-0015 and the readability requirements of SPEC-0018. Use the existing hero paintings and Riftcut controls.

## 3. Player experience and milestones

1. **First raid.** Show the current hero beside the kit on entry and return. Preserve Party, Map and Dive. Check all three heroes.
2. **Raid feedback.** Keep the centre clear on equip. Check settings against actual rendered effects. Distinguish retained kit from extracted goods.
3. **Recovery and replay.** Trace full Vault overflow, Safe Pocket capacity and key retention from the simulation through settlement. Check repeat queue size.
4. **World and combat.** Check all playable regions, class and enemy silhouettes, ability timing, audio cues, light and navigation at combat scale.
5. **Progression.** Verify class changes, Vault, contracts, traders, Market, Sanctuary and Store through a complete raid cycle.
6. **Release checks.** Verify online squad play, reconnects, accessibility, frame pacing, memory and input across supported hardware.

### Review record for 12 December 2026

| Milestone | Evidence | Remaining work |
|---|---|---|
| 1 | Captured the kit for all three heroes at 1920 × 1080, 1280 × 720 and 844 × 390. | Check the first raid with a new player. |
| 1 · Launch | Tested delayed and failed requests, keyboard retry and the touch hub. Reversed two map requests and checked the final raid. | Measure cold starts on a phone. Check slow connections and an interrupted update. |
| 1 · First drop | Tested a new profile, all three class briefs, changed keys, the touch queue and map, and pack controls. | Measure first extraction without help from a tester. Review the short card in Trios. |
| 2 | Checked equipment, graphics, hit numbers and both forced result screens. Verified ally portraits and health. Recovered an interrupted search on keyboard and touch. | Compare cues during a full raid. Check the other settings against the rendered game. |
| 3 · Save safety | Blocked storage, damaged JSON and a failed write all kept the previous local data. | Test restoration from a backup. The client cannot repair damaged data. |
| 3 | Tested a full Vault, partial stack capacity, reload and the offline Solo retry. Corrected slot and key warnings. Extracted in Sunken Vault with keyboard and touch input. Verified the saved loot after reload. | Resolve the Safe Pocket discrepancy in §8. Repeat with rival raiders and a full squad. |
| 4 | Traced 12 base attacks. Verified five charged arrows, delayed ground bursts and a nine-rival fog scene. Checked nameplate spacing at three sizes. | Check live PvP sight changes, sound, enemy variety and terrain across maps. Verify full combos with normal inputs. |
| 4 · Parish | Compared 15 views. The new environment uses 10 draws and 181,530 triangles. All six measured raid views submitted fewer triangles. | Measure GPU memory and frame time during movement on target phones. |
| 4 · Texture loading | Tested late and failed delivery at three sizes. The two desktop samples matched the original loaded art. | Check sustained failures and cold starts on a phone. |
| 4 · Local footsteps | Matched all 345 movement samples. Verified four ground sounds with three heroes. | Check audibility on a phone during combat and real network corrections. |
| 4 · Knockdown | Compared one heavy strike across 165 simulation ticks. Verified landing and recovery on seven standard rigs. | Check repeated hits on slopes and partial cover. |
| 4 · Combat timing | Compared eight scenes and four pairs of clips with game audio. Checked touch release and attack cancellation. | Check live squad combat under packet loss. Verify audio and input latency on a phone. |
| 4 · Enemy encounters | Checked the elite and Wretch in raids. Corrected attack poses, warnings, health and gear labels. | Check recognition in a moving squad on a phone. |
| 4 · Camp and Vault | Gate 7 verified seven painted boulders and two Sanctum columns. The rift boundary tracks the reported radius in all five states. | Check uneven terrain and capture the downed interaction in a live squad. |
| 4 · Valley, Reaches and Citadel | Compared 14 locations and replayed three routes. All 300 simulation samples matched. | Check the slow frame. Review route visibility in a full squad and on a phone. |
| 4 · Field gear | Compared the yard and Vault in 21 matched pairs. Verified visibility behind cover and four GLB exports. | Check the new models in full squads on target phones. |
| 5 · Local kit | Tested partial transfer failure, key warnings and blocked Shift-clicks. | Verified actual losses, scrap and return after a local death. Check online results after a disconnect. |
| 5 · Hero wardrobe | Inspected 12 looks. Verified an offline Store unlock, equip, reload and raid at three sizes. | Check GPU memory on a phone. Confirm the handling of local cosmetics for remote players. |
| 5 | Tracked two merchant rewards, a sale and an Armory upgrade through reload. Verified the Market, a hero change and a server restart with two local accounts. | Check a weekly reset and the long-term cost of repairs. |
| 5 · Online | Two clients shared one exit. One client received the lobby result first. The other received the simulation result first. | Repeat under packet loss and after a failed account write on a staging server. |
| 6 · Settings | Verified mute persistence, slider values and high contrast on the raid HUD. | Check actual device speakers, controller navigation and warning visibility on bright displays. |
| 6 · Connection | Interrupt a squad raid. Keep actor and kit. Return to Sanctuary after five refused connections. | Check real mobile networks and a disconnect after a scored fight. |
| 6 · Squad | Reproduced a missing down notification after a snapshot. Recovered it once with its original tick. | Keep the 90-tick latency limit. Check slow frames and packet loss separately. |
| 6 | A local two-account test covered squad entry and rejoin on Ubuntu. The touch captures use a desktop browser. | Test sustained sessions, accessibility and frame times on actual target devices. |

Expand the criteria before each later change. Separate specifications must define any new rules or feedback loops.

## 4. Rules and tunables

Keep current simulation values, gear records, controls and unlock conditions. Use each existing visual setting's saved value.
Keep the current camera, visibility rules, simulation event timing and sound triggers.
Use the simulation's active window for existing attack effects. Use the reported point and radius for ground impacts.
Use the local squad and current fog result for actor effects. A visible projectile or hazard can have a hidden owner.
Describe current pocket protection on the raid brief, kit and item details. Do not change storage or protection rules.
Use existing contract and task IDs for reward links. Only show a link for a completed objective with a known destination.
Open the existing list and select the matching row. Leave the claim to the player. Never grant a reward during navigation.
Preserve all existing costs, timers, requirements and claim limits. No new simulation tunables apply.

### Rescue and settings reliability

Preserve the simulation, sound assets, HUD layout and default colour palette. No new tunables apply.
Only an authoritative snapshot can recover a missed down event. Preserve the original tick and the visible participants.
Do not announce old downs when joining. Never reveal a hidden attacker through a recovered cue.
The saved mute and high contrast settings apply to the current raid, the next raid and the next session.

### Loot art and sound recovery

Keep the current palette, rarity colours, chest hinge, visibility mask and search indicators.
Use the existing two chest batches and one satchel batch. Keep map geometry and all item rules unchanged.
Retry missing sound files on the next explicit audio unlock. Do not replay expired events or reload successful sounds.
No new simulation tunables apply.

### Hero appearance

Follow SPEC-0016 §§3.3–3.4. Use the current catalogue, ownership rules and pricing. Keep online purchases closed. The offline sandbox grants a Store skin for free. Never spend gold. The preview uses the raid rig, standard class equipment and the same skin materials. The Sanctuary uses its own lights. Drag to turn the model. Left and Right turn it by 15 degrees with keyboard focus. Home restores its first view. Use one full turn as the range. Respect reduced motion. No simulation values change.

### Local losses

Read the final item records from the simulation at the first local death or timeout. Keep a copy for the owner until the next raid. Use the remaining durability and scrap that combat_core reports. Never apply wear a second time. Keep the existing home list for the Safe Pocket and all current XP inputs. Keep the lobby authoritative online. Leave the Ward and key decisions in SPEC-0031 open. No simulation values or events change.

### Local footsteps

Use the current walk and run animations. Read the local hero's rendered stride and position. Never use a sound to control a move.
Use the visible material at the local hero. Keep the existing stone recording. Derive soft ground, timber and iron variations locally.
Keep the existing 0.28 volume and voice limits. Use pitch variation within the original 14 percent. Add no downloads or simulation tunables.
Preserve the distance, timing, occlusion and privacy of other actors' sounds.

### Same-tab raid recovery

Follow the disconnect contract in `poses/net.json` and the server's `Lobby::rejoin`. The host keeps the disconnected actor in play.
A connection failure must never send quit, kill the hero, grant a reward or turn a request into an offline action.
Keep the five existing retry delays of 0.5, 1, 2, 3.5 and 5 seconds. Give the last request 5 seconds to receive a reply.
Allow 5 seconds for a replacement connection to receive the first ready snapshot. This uses the existing host silence interval.
The client stops automatic retries after five failed attempts. Keep the existing lobby connection when available.
Bind the new floor before restoring controls. Preserve the session's local counts, elapsed time and warnings when the same hero resumes the same raid.
Refresh the hero, inventory and visible actors from the snapshot. Do not reconstruct actions during the gap.
Keep all simulation, server, admission, payment and save rules unchanged.

### Online timing during slow frames

Use the existing 60 Hz fixed step. Give the online session one clock for animation frames and timer callbacks.
A visible timer may service a late display frame. Use a delay between 8 and 34 ms.
Do not step a second time for time that a previous callback already used.
Keep local stepping, the hidden 200 ms timer and its 2 s limit. During visible play, limit catch-up to 4 steps per callback.
When the online tab hides, clear controls even without a blur. Send neutral input with any necessary release edge.
Restore controls only in a visible, unpaused raid after recovery.
Do not submit extra commands to compensate for a stall. Do not infer hits or extend an opening.
Keep the server, event ledger, class rules and visibility checks unchanged.

## 5. Feel matrix

| Phase | Animation | Sound | Effects | Interface | Camera |
|---|---|---|---|---|---|
| Slow online frame | Read the latest tick | Use delivered cues | Keep the real event time | Keep current team visibility | Update on the next frame |
| Connection lost | Hold last snapshot | Stop local action cues | Clear old channel effects | Show the reconnect badge | Keep the last view |
| Same raid resumes | Use current snapshot | No repeated arrival cue | Refresh current effects | Keep raid counts and clear the badge | Follow the same hero |
| Automatic retries end | Existing hub view | Existing menu sound | Existing hub art | Show a connection error in Sanctuary | Existing hub view |
| Local stride | Existing walk or run | One soft contact per foot on the painted ground | No new effects | Unchanged | Existing raid view |
| Interrupted stride | Existing stop, dash or reaction | Stop local steps without a backlog | Existing effects | Unchanged | Existing raid view |
| Entry | Existing banner | Existing hub audio | Existing painting | Hero and kit together | Existing scene |
| Equip | Existing pose | Existing equip cue | Existing burst | One message | Existing raid view |
| Windup | Existing anticipation | Existing start cue | Visible enemy warning only | Existing action bar | Existing raid view |
| Attack input ends | Current move finishes under existing rules | No new attack cue | No new release without a shot | Existing controls | Existing raid view |
| Release a skill plate | Use the simulation charge | Existing shot cue | Follow release events | Remove the pressed state | Existing raid view |
| Draw | Current windup | Existing draw when available | No shot yet | Current kit | Existing raid view |
| Projectile group | Follow the reported release | One shot sound per group | One burst at the shooter | Current kit | Existing raid view |
| Recognise a foe | Keep the shared skeleton and contact points | Unchanged | Bronze mantle for elites and cool torn cloth for Wretches | No new gear labels | Existing view |
| Select a skin | Existing idle or still pose | Existing menu sound | Painted materials | Show the selected name and ownership | Full hero in the Sanctuary |
| Turn the hero | Drag or use the arrow keys | None | Existing light | Keep the row selected | Fixed framing |
| Equip a skin | Keep the current pose | Existing confirmation | Apply the selected palette | Update the equipped tile | Keep the current angle |
| Fallen in a local raid | Current fall | Current defeat cue | Existing painted backdrop | Separate kept items, dropped items and shattered equipment | Existing result view |
| Spectate after death | Existing ally pose | Existing audio | Existing visibility | Keep the original loss record until the result | Existing spectator camera |
| Enemy windup | Follow the authored action and contact times | Existing move cue | Keep visible attack warnings ahead of cosmetic pulses | Existing health and team information | Existing view |
| Damaged opponent | Existing recoil | Existing hit | Current damage cue | Keep health above the fading segment | Existing view |
| Boss encounter | Existing moves | Existing music | Existing attacks | Use the authored room and visible boss health | Current view |
| Read a rival | Existing movement | Unchanged | Preserve team colours | Separate team numbers from equipment tiers and avoid overlaps | Existing view |
| Flight | Current recovery | No repeat launch cue | Arrow or spell at the reported position | Existing kit | Existing raid view |
| Contact | Hold the authored strike pose | Existing contact cue | Current visible hit | Current hit numbers | Existing kick |
| Release | Current simulation frame | Existing cast cue | Class effect at release or ground burst | Existing cooldowns | Existing raid view |
| Recovery | Existing clip | Existing audio | Fade trails without a second release | Existing action bar | Existing raid view |
| Hit | Existing clips | Existing hit cue | Respect saved display options | Existing health bars | Existing raid view |
| Rift ready | Floating crystal | Existing rift cue | Fixed edge at the reported radius | Show the current control in reach | Existing raid view |
| Charge and extract | Existing channel | Existing charge and exit cues | Keep pulses inside the edge | Show time and interruption conditions | Existing raid view |
| Settlement | Existing reveal | Existing result cue | Existing backdrop | Accurate return tags | Existing scene |
| Review rewards | Existing banner | No new sound | Painted vendor and reward icons | Show the reward and its destination | Existing scene |
| Open an objective | Existing list selection | Existing return cue | Existing selection marker | Focus the matching task or contract | Existing hub |
| Claim | Existing list refresh | Existing hub cues | Existing state change | Show claimed status and next available work | Existing hub |
| Knockdown | Follow launch, landing and recovery on the standard rig | Current impact cue | Existing hit flash | Existing indicators | Existing hit response |
| Recover a missed down | Current down pose | One current down cue | Current down effects | Existing squad or self warning | Existing raid view |
| Mute | Unchanged | Stop or restore the existing mix | Unchanged | Show the saved state | Unchanged |
| High contrast | Unchanged | Unchanged | Unchanged | Stronger edges for raid information and settings | Unchanged |
| Return | Existing banner | Existing hub audio | Current hero | Kit check and recorded losses | Existing scene |
| Search and pickup | Existing lid movement | Existing search and pickup cues | Painted wood, iron and leather | Existing item list and colour cues | Unchanged |
| Audio recovery | Unchanged | Retry missing buffers on unlock | Unchanged | Preserve mute and gain | Unchanged |
| Yard approach | Unchanged | Unchanged | Natural ground beside the boulders | Existing route and fog | Unchanged |
| Kit change | Existing transition | Existing refusal cue | Unchanged | Preserve the kit when the Vault cannot accept all items | Unchanged |
| Pack shortcut | Existing item move | Existing cues | Existing slot highlight | Keep a visible key warning on touch. A failed Shift-click leaves the item in place. | Unchanged |
| Choose Dive | Current hero | Existing click | Existing map art | Show destination and queue on touch | Existing view |
| Read the brief | Existing transition | Unchanged | Selected hero and painted icons | Active controls and goal | Existing view |
| Confirm exit | Existing result | One success cue on extraction | Existing result painting | Existing ledger | Existing view |
| Down during a hold | Existing downed pose | Current down cue | Existing effects | Start Give up progress only for a fresh press | Existing view |
| Approach loot | Unchanged | Unchanged | Existing target highlight | Show the current interaction control. Keep the touch target at least 44 px high. | Unchanged |
| Active revive after a snapshot | Resume the kneel at its current tick | Existing start cue once | Existing ring with remaining time | Existing channel progress | Existing view |
| Load game | Wait for rigs | No new sound | Existing painted scene | Name the current step and offer retry on failure | Hold the covered view |
| Select a destination | Keep the hero | Existing click | Keep the preview | Show pending or failed load on the map selection screen | Change only to the selected destination |
| Local save failure | Keep the hero | No new sound | Keep the background | Show a warning in the hub until writes recover | Existing view |
| Cross the Frontier | Existing movement | Current cues | Painted ground and cover by region | Keep labels apart | Existing view |
| Enter the Citadel | Existing movement | Current cues | Keep the slate paving and add forged details | Same extraction compass | Existing view |

## 6. Acceptance criteria

1. **AC-1** — The first kit view shows the active hero and one Dive action. Check Gate 11 in `web/tests/visual.spec.ts` and the three launch sizes.
2. **AC-2** — One equipment message leaves the hero visible. Check Gate 6 in `web/tests/visual.spec.ts` on desktop and touch.
3. **AC-3** — Starter items without an extraction tag show as kept. Check Gate 11 and the settlement capture.
4. **AC-4** — Compare disabled and enabled damage numbers and bloom in the same encounter. Check the saved settings after reload in a browser.
5. **AC-5** — If storage fills on return, preserve remaining loot in legal bag slots as in `netcode/src/saves_settle.cpp`. Test full and partially full storage in the local settlement suite.
6. **AC-6** — After an offline Solo raid, Dive Again must keep the existing team size. Check both rosters in `web/tests/visual.spec.ts`.
7. **AC-7** — For the three base classes, check light, Q, E and R windup and release against the simulation. Test repeats, holds and interruption in `hollow.spec.ts` and the browser combat capture.
8. **AC-8** — Suppress hidden actor warnings and attacks. Use the viewer's team for colours. Retain independent hazards and projectiles. Check `hollow.spec.ts` and the fog capture.
9. **AC-9** — Show the first slot limit, key loss and risk of extra slots before entry. Check `deployVeil.spec.ts`, `itemSlot.spec.ts` and the kit captures.
10. **AC-10** — Keep nearby nameplates separate from each other and the rift markers. Preserve names, team, class and urgent status. Check the nine-rival scene at desktop and touch sizes in `visual.spec.ts`.
11. **AC-11** — In the Drowned Parish, use the existing painted floor reference. Distinguish standing masonry, shallow water, bridges and camp supplies at raid zoom. Preserve daylight and all routes. Check the landing, garden, Bell Court, terrace and overview in `parish.visual.ts`.
12. **AC-12** — Keep the Parish within 14 world draws and 400,000 triangles. Verify wall clearance and bridge coverage in `hollow.spec.ts`. Check the 50 draw limit with raiders present in `parish.visual.ts`.
13. **AC-13** — Each squad row shows the ally's existing class portrait and visible health fill. Check both against the roster in `parish.visual.ts` at all three sizes.
14. **AC-14** — An interrupted search with hidden items must distinguish those items from an empty chest. Show the existing retry path and the current interact key. Check partial and full reveals in `lootPanels.spec.ts`. Repeat the walk to the Gardener's Coffer with keyboard and touch input.
15. **AC-15** — Mark the simulation radius with a stationary edge in all five rift states. Keep the three mesh batches and existing sight rules. Check the bounds in `hollow.spec.ts` and inspect the Sunken Vault captures.
16. **AC-16** — Show the extract action only within the configured reach. Use the current control. Distinguish a single press from holding to give up. Check `actionBar.spec.ts` and the keyboard and touch captures. Match compass messages and the raid brief to the live rift stages.
17. **AC-17** — Show seven boulders in the Rupture Camp yard. Keep the two Sanctum columns, collision data and other themes. Check Gate 7 in `visual.spec.ts` and the yard captures.
18. **AC-18** — Play an offline Solo raid from the hub with keyboard and touch controls. Search a chest and extract. Check the saved items after reload. Use normal inputs and the normal clock for this browser check.
19. **AC-19** — When a rift opens near a time warning, keep both titles visible. Keep compass labels clear of the event feed. Keep the retry prompt below the hero and above the action bar. Check desktop and touch in the Sunken Vault captures.
20. **AC-20** — The event feed must distinguish a two-stage extraction attempt and reset from opening a rift. Use the reported charge time. On short screens, keep the newest entries visible. Check `epic11_hud_queues.spec.ts` and interrupt both Solo extractions by moving.

21. **AC-21** — Separate daily and weekly contracts from merchant tasks on settlement. Preserve their IDs. Name the destination and reward for completed work. Never link by title. Check the settlement tests in `deployVeil.spec.ts` and `epic5_meta.spec.ts`.
22. **AC-22** — A reward link opens the matching list, merchant or cadence and row without a claim. Enter activates the focused button. Preserve the usual Return, Vault and Dive Again paths. Check `hubLedgerTabs.spec.ts` and the Solo journey on desktop and touch.
23. **AC-23** — Distinguish contract vendors and task rewards with existing painted art. Mark merchants with unclaimed tasks. Show the next station benefit before purchase on touch. Check `contractsModel.spec.ts`, `merchantsModel.spec.ts`, `hubLedgerTabs.spec.ts` and Gate 11.
24. **AC-24** — After a normal extraction, claim two merchant rewards, sell the single extracted chalice, upgrade the Armory Bench and reload. Verify payment, items, one-time claims, station tier and next deployment in the offline browser journey.
25. **AC-25** — Credit a named monster objective only for the matching monster kind. Keep existing generic objectives. Test unmatched and mixed kills in `epic5_meta.spec.ts`.

26. **AC-26** — Only credit a rift opening to its owner. A full Vault must leave the Scout mission and all items unchanged when collection fails. Check the mission retry and save in `epic9_economy_roster.spec.ts`. Check actor ownership in the client event tests.
27. **AC-27** — An online raid must never apply its settlement to the offline save. Use the matching server result for returned items and earned XP. Verify death, extraction and delayed results in `epic9_economy_roster.spec.ts`. Preserve offline settlement. Ignore unrelated live messages. A saved login result can end a disconnected wait without a new loss.
28. **AC-28** — Online contracts and merchant tasks use the server save. The server pays them at settlement. Show paid, active and pending rewards. Never claim an offline reward from the online hub. Verify with `epic9_economy_roster.spec.ts`, `contractsModel.spec.ts` and `merchantsModel.spec.ts`.
29. **AC-29** — Offline Party and Dive must describe the configured rivals and the actual squad limit. Verify Solo and Trio labels in the AC-6 browser test. Keep saved bot preferences and launch rules unchanged.

30. **AC-30** — In `DownOnline`, stall a client for 90 ticks across a down. Recover the host event once. Verify an ordinary client and a late join. Check the four-client revive timeline in `multiplayer.feel.ts`.
31. **AC-31** — The mute key and Pause control each update the saved mute value once. Holding the key must not repeat the change. Keep both volume settings and the chosen mute state across settlement and reload. Check in `client_trace.feel.ts`.
32. **AC-32** — High contrast must affect the active raid HUD and settings selection. Keep warning colours and text readable. Preserve geometry and disable cleanly. Compare all three viewports in `visual.spec.ts`.

33. **AC-33** — Standard hero and enemy rigs must show the airborne, prone and rising poses at the simulation frames. Hold the pose during hitstop. Restore normal motion after recovery. Keep KO and revive clips. Check `animBlend.spec.ts` and controlled GLB renders.

34. **AC-34** — Recover from a failed sound request or decode on a later unlock. Share pending requests. Never replay a missed event or request files on every hit. Verify with `playtest_fixes.spec.ts`.
35. **AC-35** — Give a dropped pile a leather flap, strap and clasp. Preserve its ring, facing, ground contact and instance count. Check item drops in the Vault and the marker geometry in `hollow.spec.ts`.
36. **AC-36** — Distinguish the iron bands, wood panels, clasp and recessed lining of the dungeon chest. Retain the two batches, existing rarity tints and hinge. Check `hollow.spec.ts`, the raid draw budgets and matched open and closed views.

37. **AC-37** — Anchor the seven Rupture Camp boulders in the painted natural terrain. Keep the original slate routes and separate wall material. Verify Gate 7 in `visual.spec.ts` and inspect the yard at all three screen sizes.

38. **AC-38** — Refusing a local class change must preserve both heroes, the entire pack, Vault stacks and the next item ID. Save the new hero’s ability bar before notifying listeners. Reproduce a partial transfer and retry successfully in `epic5_meta.spec.ts`.
39. **AC-39** — Keep the current key loss rule visible on touch. Shift-click can equip or quick-move but must never drop an item. Preserve the explicit right-click drop and drag zone. Check `lootPanels.spec.ts` and inspect the touch satchel.

40. **AC-40** — Hide loose loot, body rings and active search halos when the camera actor cannot see them. Reuse the existing simulation sight query. Check hidden and visible markers in `hollow.spec.ts` and the Vault capture. Leave the loot in the simulation.

41. **AC-41** — Show USE on touch and the configured key on desktop for loot and the squad rescue banner. Keep the touch prompt at least 44 px high. Keep the loose satchel and south rift labels clear of the prompt at 844 × 390. Check the Bell Cache in `actionBar.spec.ts` and measure the search prompt in the Vault captures.

42. **AC-42** — Show only recorded losses after an offline death. Never imply that an empty report proves that all gear survived. Use the same kill statistic as the server report. Test empty and partial reports in `deployVeil.spec.ts`.

43. **AC-43** — The field orders and the corner card must teach the active controls for movement, combat, loot, rescue and extraction. Show the actual bag and interaction keys. Keep the desktop hint in sync after a rebind or scheme change. Check both views in `deployVeil.spec.ts` and at all three sizes in Chrome.
44. **AC-44** — Show the map and queue on the touch Dive screen before the player commits. Keep the existing flow and 44 px targets. Check the live selection and the first Dive in `visual.spec.ts`.
45. **AC-45** — Play the existing success cue once per successful exit, whichever result arrives first. Keep the original event association when available. Preserve mute and never play success on death. Check both delivery orders in `multiplayer.feel.ts` and the local cause in `client_trace.feel.ts`.
46. **AC-46** — Help players recognise the selected hero and the objective on the first drop. Use the current painted artwork and five field orders. Keep text readable on the ledger. Preserve the hold, dismissal, F1 and handover. Verify `deployVeil.spec.ts` and inspect `visual.spec.ts` captures on desktop and touch.

47. **AC-47** — A hold that started before a knockdown must never send Give up. Require a fresh press while downed. Preserve the dedicated hold button, release cancellation and rift tap. Use the existing hold duration. Verify an interrupted hold and a fresh attempt in `actionBar.spec.ts` and a downed client scenario.
48. **AC-48** — Pause and the loot drawer must show current key assignments. Do not show a desktop shortcut as a touch instruction. Check the controls in `kitBar.spec.ts` or `lootPanels.spec.ts` and Chrome.

49. **AC-49** — Display existing painted art while the game loads. Report a failed core request safely. Retry the same URL. Check delayed and failed startup in Chrome.
50. **AC-50** — Launch one local raid on the last selected map. Delay, reverse and fail map requests in Chrome. Check retry, Quick Dive and normal Dive. Test the request order in `mapSelection.spec.ts`.
51. **AC-51** — Keep the first frame fully equipped. Measure cold launches and first paint with the same map and browser settings in Chrome. Check floor geometry in `dungeonFloor.spec.ts`.
52. **AC-52** — Preserve an unreadable local save during startup. Test blocked storage and invalid data in `localSaveRecovery.spec.ts`. Keep the online profile separate. Warn players when progress is temporary. Test all three launch paths in `launch.visual.ts`.

53. **AC-53** — Restore a missed revive start from a confirmed snapshot only when the same channel remains active.
    Keep its original tick, participants, duration and stone indicator. Never replay a join, an ended channel or an earlier start.
    Test a stalled observer in `DownOnline` and both four-client revives in `multiplayer.feel.ts`.

54. **AC-54** — Distinguish outdoor yards, roads and groves from indoor paving in Rupture Valley and Rupture Reaches. Align the painted paths with the authored gates. Preserve hand-painted stone, collision and line of sight. Check `dungeonFloor.spec.ts` and Chrome.
55. **AC-55** — Give groves distinct natural cover, with a recognizable tree at each central tree site. Use only authored pillar footprints. Keep the cutaway, base contact and sight mask. Check `dungeonFloor.spec.ts` and Chrome.
56. **AC-56** — Show forged ground details and architectural landmarks in the fortress. Reserve emissive gold and cyan for existing cues. Check `dungeonFloor.spec.ts` and Chrome.
57. **AC-57** — Separate visible extraction labels on desktop and touch. Keep the centre clear, retain each destination and keep the marker direction. Check `compass.visual.ts`.
58. **AC-58** — Use the same light on direct entry and after map changes. Keep sight ranges, torch fog and hidden actors unchanged. Check `frontier.visual.ts`.

59. **AC-59** — On contact, show the authored attack pose before the local pause. Preserve knockdown, recovery and the duration of the pause. Test at 30, 60 and 120 frames per second in `animBlend.spec.ts`.
60. **AC-60** — For base Ranger and Mage projectile chains, issue one shot cue and one release effect per launch tick per actor and move. Include Piercing Arrow and heavy shots. Keep any draw separate from the release. An interrupted attack must not play a false release. Preserve the original mix, mute and sound range. Test with `combatSfx.spec.ts`, `hollow.spec.ts` and `chain.visual.ts`.
61. **AC-61** — Drive normal light chains with player controls. Check the order, timing, contact and release events in `chain.visual.ts`. Keep the existing class commands and simulation buffers.

62. **AC-62** — Send one light press per continuous attack. Let combat_core repeat while held. Release on Stop, loss of target, focus loss, control changes and Pause. Send pending releases on the first online paused tick or the first offline tick after resuming. Check `mobaControls.spec.ts` and `chain.visual.ts`.
63. **AC-63** — Preserve the current aim on a centred touch press. Release touch sticks on capture loss or cancellation. Track mouse buttons independently. Verify with `mobaControls.spec.ts` and `chain.visual.ts`.

64. **AC-64** — Show different silhouettes for arrows and spells. Keep the launch flash at the caster. Draw trails from visible projectile samples. Stop on contact or loss of sight. Preserve hostile colours and one batched draw. Verify with `hollow.spec.ts` and `chain.visual.ts`.
65. **AC-65** — Release a skill when the touch ends or loses capture. A desktop skill click sends a tap. Verify charge duration and release commands in `mobaControls.spec.ts` and `chain.visual.ts`.
66. **AC-66** — Distinguish grunt, grunt_elite and wretch by shape and paint. Keep the existing rig, equipment, movement, fog and collision. Use the same number of body draws. Verify in `revenants.spec.ts` and in raid captures.
67. **AC-67** — Match enemy attack poses to the authored motion. Include the Bellwarden slam, cleave, roar and Marrow Fall, the lamp swipe and the three Wretch contacts. Check the pose and windup in `animBlend.spec.ts`. Keep move data in the simulation.
68. **AC-68** — Preserve all visible hazard warnings when cosmetic effects fill the ring buffer. Check sixteen hazards and a final hostile fuse in `hollow.spec.ts`.
69. **AC-69** — Separate rival team numbers from equipment tiers. Keep visible labels clear of each other in a crowded fight. Measure the 44 m badge range from the viewed raider. Preserve sight rules. Check placement in `raidDensity.visual.ts` and inspect the fog captures.
70. **AC-70** — Draw the current health above the background and ghost bar. Keep the existing colours and ratios. Test the layers in `revenants.spec.ts` and check the boss in the browser.
71. **AC-71** — Show the boss bar in each authored Bellwarden room while the boss is alive and visible. Never reveal a hidden boss. Preserve the current feed and music. Check all seven maps in `kitBar.spec.ts` and the boss captures.

72. **AC-72** — Show the 3D hero in Class and Store. The Store shows the selected skin. Class shows the equipped skin or the focused tile. Preserve the painted fallback on load failure. Stop the preview when hidden. Check all three viewport sizes in `wardrobe.visual.ts`.
73. **AC-73** — Preview never equips a skin. Turn the model by drag and keyboard. Keep navigation, the empty shelf and the action prompts available. Test in `wardrobe.visual.ts`.
74. **AC-74** — Apply body and equipment colours separately. Restore the original material before each change. Newly attached equipment must inherit the skin. Verify in `epic7_skins_ui.spec.ts`. Inspect all 12 looks. On custom skins, colour the main cloth or plate with the catalogue palette. Keep the original painted shading, faces, leather, and default colours.
75. **AC-75** — Open a locked skin from Class, obtain it in the offline sandbox, return to Class, equip it and reload. Verify the same skin in a raid and unchanged gold. Check with keyboard and touch in `wardrobe.visual.ts`.

76. **AC-76** — Record the local owner's final held slots, shattered items and awarded scrap once. Preserve slot, quantity, item identity and remaining lives. Keep an empty record distinct from missing data. Clear the record before another level, raid or online session. Check a real defeat and timeout in the WASM tests.
77. **AC-77** — For a recorded local loss, clear worn slots and use the exact simulation scrap amount. Never charge wear on the starting kit or restore a consumed stack. Keep returned goods separate. Verify zero, partial stacks and reload in `wardParity.spec.ts`.
78. **AC-78** — The Fallen ledger shows what the player dropped, kept and shattered. Show the total value of the dropped stacks separately from the scrap payout. The complete report removes the missing-items warning. Preserve the earlier warning if no record exists. Preserve the online return status. Keep the paper still when a player scrolls to the last XP row. Check `deployVeil.spec.ts` and the local loss browser test at all three sizes.

79. **AC-79** — Replace the plain outer blocks with irregular rock ledges, moss and exposed strata. Keep a different silhouette for the bell tower, boats and foundations. Anchor boats with a wake at the waterline. Check the lilies, reeds and hanging moss at raid zoom. Retain every landing, bridge and route. Check the new shapes and the surface under the trees in `hollow.spec.ts`. Compare the shoreline, tower and overview in `parish.visual.ts` under the AC-12 budget. Use the existing materials. This work changes no controls, sounds, simulation rules, camera behaviour or timing.

80. **AC-80** — Submit only the needed range of the merged Parish stone and foliage meshes. Calculate the range separately for the camera and the sun. Keep every triangle that can intersect the frustum. Include the wind displacement. Keep the whole mesh available for overview and ray tests. Verify in `hollow.spec.ts` and compare six raid views in `parish.visual.ts`. Reduce the rendered triangle count below the earlier values without adding draws to the environment.

81. **AC-81** — Hold the Citadel floor and wall image requests during entry. Keep the floor readable while the images load. Keep a separate pattern for vertical masonry. Restore the original art on successful load. Preserve the temporary surfaces on an image failure. Verify the held frame against the loaded frame in `stoneLoading.visual.ts`. Use the existing texture objects. Keep the normal and roughness maps neutral until their images arrive. Do not delay deployment or change lighting or simulation timing.

82. **AC-82** — Match local footfalls to the standard rig's walk and run. Use a distance fallback only for models without a supported stride. Suppress false steps during displacement, idle, attacks, falls, spectator mode, pause and raid changes. Keep the existing muffled positional cue for other actors. Verify timing and lifecycle in `audio.spec.ts` and `client_trace.feel.ts`.
83. **AC-83** — Distinguish painted meadow, iron, Parish planks and stone under the local hero. Use the renderer's ground data. Preserve the stone recording and existing volume controls. Share one retrigger guard across all surfaces. Verify ground samples, output energy and voice limits in `audio.spec.ts`. Verify live movement and mute in `client_trace.feel.ts`.

84. **AC-84** — Preserve the retry count through a socket opening without a snapshot. Give the final request time to succeed. Cancel pending recovery on intentional disconnect, a result or a different session. Verify with fake timers in `online_client_session.spec.ts`.
85. **AC-85** — During a same-tab reconnect, send neutral input until the replacement snapshot and map are ready. Reject queued interactions. Preserve the same hero, squad, raid counters and elapsed time. Return to Sanctuary with an error if retries fail. Do not submit a quit or show a false settlement. Check `online_client_session.spec.ts` and `multiplayer.feel.ts`.
86. **AC-86** — Interrupt a real local squad raid. Hold replacement raid frames after the socket opens. Verify that recovery stays visible. Restore the connection and verify resumed movement, kit, team and partner progress. Exercise an interruption of the lobby as well. Check `multiplayer.feel.ts`.

87. **AC-87** — While the client restores a connection, replace the stale network badge with a persistent reconnect notice. In the online menu, state that the raid continues. Hide local Restart when it would quit an online raid. Keep the local menu unchanged. Verify online and interrupted menus in `multiplayer.feel.ts`. Verify the local menu in `visual.spec.ts`.

88. **AC-88** — Keep online steps close to 60 Hz when animation frames stop but timers and the connection still run. In `multiplayer.feel.ts`, withhold animation frames for 1.5 s. Check movement, host progress and one press. Measure at least 50 and at most 62 client advances per second.
89. **AC-89** — Count each time interval once. Check fast frames, delayed callbacks, hidden tabs, pause and online exit. Verify the clock with `online_client_session.spec.ts`.
90. **AC-90** — Repeat the existing four-client Ranger and Swordmaster tests in `multiplayer.feel.ts`. Keep the original hit, sight, timing and team checks. Document any losses that remain under slow software rendering.

91. **AC-91** — Use the actual map geometry for all eight destination images. In `mapArt.visual.ts`, check every image and its 1600 × 900 resolution. Check the selected map in the ledger, recap and first raid at three screen sizes.
92. **AC-92** — Show the destination while the map loads. In `launch.visual.ts`, hold the map request and check three destinations. Block one image and check the title and retry control.

## 7. Test plan

Use the repository impact plan and a combined pass. Review 1920 × 1080, 1280 × 720 and 844 × 390 touch captures.
Keep before and after images from the same player route. Identify runs that use debug state.

The local combat comparison uses the Sunken Vault and manual simulation steps. It pairs 36 captures by tick and move frame.
Three additional captures show delayed effects. The fog pair uses nine hard bots at tick 31.
The local comparison files are `build/art/combat.html`, `build/art/journey.html` and `build/art/compare.html`.
The browser tests reproduce the scenarios without those files.

Discard earlier loot benchmarks with `actionBar: false`. The search ended before the sample finished.
Use the same trace-driven bar and rendering backend on both builds for a performance comparison.

The local Parish gallery at `build/art/parish.html` uses the 15-player direct map start and test camera stops.
The two routes in `build/art/coffer.html` use the normal map picker and four offline players.
The hero walked from South Landing through South Causeway to Gardener's Rest.
Enemy hits interrupted the search. Both runs ended with the Silver Chalice and Smoke Vial in the pack.
The keyboard run reached tick 1276. The simulated touch run reached tick 1146. Neither run tested extraction.
The first deployment check missed movement within two display frames. The unchanged test passed on the focused rerun.
Verify the first simulation tick across refresh rates before closing that issue.

The local gallery at `build/art/escape.html` separates controlled comparisons from normal Solo runs.
The comparisons use manual ticks. The 24 updated views cover three screen sizes and eight positions or stages.
The normal runs use the map picker, a fresh offline Swordmaster and zero allied or rival bots.
Activate the Cloister Tear, search the Southeast Alcove Crate and return. Move during extraction, then tap once and stay still.
Each run earned 36 XP and returned a Marrow Shard and a Silver Chalice worth 180 g in total.
Count visible Vault slots before the raid and after reload. The hidden results panel can retain a second copy of each item label.
The local scripts `build/art/runSolo.cjs` and `build/art/checkMarkers.cjs` use a production build and headless Chrome.

### Rewards and saved progress

The review in `build/art/rewards.html` compares real results and matched hub screens.
The controls in `build/art/verifyRewards.cjs` use a fresh browser context for each run.
Both keyboard and simulated touch use the same offline route. The browser selects Solo again after reload.

1. Return from Sunken Vault with one shard and one chalice. Check the 180 g pack value and 36 XP.
2. Open Seren Vey from the results screen. Verify that the task still offers a claim.
3. Claim Seren Vey and Hob Tallow. Each task pays one Healing Potion and 3 reputation with that merchant.
4. Sell the single extracted chalice. Keep the two starter chalices. Verify the balance changes from 650 g to 710 g.
5. Upgrade the Armory Bench for 500 g. Reload and verify 210 g, 7 potions, 5 shards and 2 chalices.
6. Select the paid task again. Verify that both the balance and the items stay unchanged.
7. Enter the next raid from the recap. Check the number of players and the active simulation tick.

For the shared exit test, wait for both simulation clocks to advance before sending the interaction.
The loading screen can show the first snapshot at tick zero before the host accepts commands.
The server pays online contracts at settlement. The offline hub keeps its separate claim actions.

Both local routes reached South Gatehouse in Citadel Grounds with one player at tick 46.
The client selects Citadel Grounds on reload without a map parameter. The test selects Solo again.
The local logs in `build/art/` record the checks for this change.

| Record | Result |
|---|---|
| `rewards-check.log` | 695 tests passed in 37 files, including the full Vault retry and account separation tests. |
| `rewards-visual.log` | 33 headless checks passed. Reviewed 123 images at three screen sizes. |
| `rewards-feel.log` | Four browser tests passed for actions, exits, the cache and revives. |
| `rewards-mp-final.log` | Three multiplayer tests passed after the shared exit test started waiting for active ticks. |
| `rewards-route.log` | Both controls reached the next raid. Each paid task stayed closed on retry. |

The first multiplayer run missed the downed event on one client while other browser tests ran.
The four clients agreed on the repeat run. The next check isolated one way a snapshot can skip a downed event.

### Recovery and accessibility

Open `build/art/review.html` for nine local galleries, including the 42-model library.
The local gallery at `build/art/recovery.html` compares six combat frames and three HUD sizes.
The capture script at `build/art/checkRecovery.cjs` uses the standard Swordmaster in Sunken Vault.
A rival charges a heavy attack 1.65 m east of the hero. Both runs use manual simulation steps.
The strike deals 292 damage at tick 71. The hero enters the prone phase at tick 92 and resumes normal movement at tick 137.
All 165 tick checksums match. The animation follows the height of the actor through ground contact.
The HUD comparison uses a controlled downed state and the final 10 seconds of a raid.

The native regression delays one client by 90 ticks. Before the fix, that client received zero down notifications.
The updated client recovers a down only while it remains active in a confirmed snapshot.
It does not restore a down that ended during the gap. It does not replay an old down when joining.
All 341 network tests passed. Six replays matched the native and WebAssembly checksums.

All 36 visual checks and five client traces passed. The review covered 133 images.
The final landing adjustment also passed 31 animation tests and a fresh recording of the same strike.
The desktop frame capture used a GeForce RTX 3090 at 1280 × 720 with two loot panels open.
Across 600 frames, the median was 4.2 ms, the 95th percentile was 8.5 ms and the maximum was 58.2 ms.
This result covers one desktop configuration.

The first combined run had a shell script with Windows line endings in the Linux copy. The local gateway join also timed out.
The backup test passed after line ending conversion in the test copy. The unchanged gateway join passed on repeat.
One shared exit run reported zero starter potions. The repeat showed two.
One four-client run delivered the downed banner after 167 ticks. The required limit is below 90 ticks.
Keep both failures open for checks under load.

The independent hit trace change added a thirteenth event field during the review.
The new client build and the WebAssembly module use that format together.
All 789 tests in 49 files passed with the new format. Six replays still matched.
The Bell Cache start marker timed out once. The same encounter passed alone.

A four-client test also tried to revive a player while the rescuer was down.
The server refused all four attempts with `REFUSE_DOWNED`. This is the expected rule.
On the next run the rival saw tick 0 and then tick 1557. The script had already finished its fixed wait.
All four clients saw the same rescue. The observer saw the downed warning 136 ticks late.
See `build/art/rescue-ticks-slow.txt` and `build/art/rescue-windows-slow.json`.
The test now waits for an active tick and verifies both teammates move at least 3.5 m to either side of the victim.
The marker, latency and revive assertions remain unchanged.
The final run passed the shared exit, Bell Cache and four-client rescue tests together.
The victim saw the downed warning after 8 ticks. The teammates saw it after 14 and 57 ticks.
The rival received no squad warning. All four clients recorded the same 300-tick revive.
See `build/art/rescue-verified-mp.log`, `build/art/rescue-ticks.txt` and `build/art/rescue-windows.json`.
Run a sustained test on a slower device before closing the timing issue.

### Camp, loot and kit reliability

Use `build/art/review.html` for the game review. Open `build/art/field.html` to compare nine shots.
Open `build/art/field-gear.html` to rotate the models and change the lid angle.
The portable archive is `build/art/Riftide-Field-Kit.zip`.
The viewer exports three finishes of one chest and a satchel.
Each GLB contains its brush texture. The strongbox export keeps the open hinge.
The other chest exports keep the closed pose.

The controlled captures cover seven positions at 1920 × 1080, 1280 × 720 and 844 × 390.
All 21 pairs matched on tick, checksum, hero position and pile data.
The yard used 42 draws in both builds. Its triangle count rose from 107,428 to 109,430.
The supply chest and satchel used 37 draws in both builds. The frame gained 2,046 triangles.
Behind cover, draws fell from 37 to 34. The pile stayed in the simulation.
See `build/art/loot-before-stats.json` and `build/art/loot-after-stats.json`.
Other work changed the fog control in the HUD during these captures.
The captures use Chrome test controls. They do not measure physical phone performance.

One early Gate 6 run measured no box for Use. Its screenshot still showed the button.
The next three runs passed that check. The cause remains unknown.
A taller touch prompt then covered the satchel. Above the belt it leaves the satchel visible.
The final strongbox prompt measured 208.73 × 44 px at 844 × 390.
The test detected no overlap between the checked prompts, banners and rift labels.

The combined pass ran 747 tests in 39 files, 39 visual checks and seven client traces.
The Linux test copy used the local server. Windows ran headless Chrome.
The measurement checks passed for 25 game assets and 42 environment models.
See `build/art/outing-check.log`, `build/art/outing-visual.log` and `build/art/outing-feel.log`.
The last CSS change moved the prompt and south rift labels on wide touch screens.
See `build/art/dock-visual.log` for the additional layout checks.

A failed local hero change now leaves the whole kit and Vault intact.
A failed sound load can recover on the next unlock. It cannot replay a missed event.
The local loss report can omit loot that moved to the body before settlement.
The report labels this limit. Complete loss records still need a simulation or server receipt.

### First raid, rescue and return

Open `build/art/orders.html` for nine comparisons. The gallery uses separate runs.
The controls test assigned J to interaction, I to the pack, B to dodge and Z to the first skill.
After reload, both builds let J search and take the silver chalice and healing potion.
The old brief showed F and the old menu still showed Tab for the pack.
The new field orders, corner card, HUD, chest and Pause follow the bindings.
The test used Settings, then a test control to place the player beside the chest.

Touch now identifies the queue and map before Dive. Gate 11 changed Trios to Solos and selected Rupture Camp.
The field orders use the class portrait, a class item, the potion, the crate, the chalice and the emblem.
The card showed touch controls instead of F. Scrolling reached the last row with one and two allies.
At 844 × 390 the card ended at y = 257 px. The stick started at y = 265 px.
Two ally rows left 43 px for the scrolling list. Check that space with first-time players.
The brief kept the current five-second local countdown.

A press that began before a knockdown no longer starts Give up.
The browser held F through the knockdown, then tried a partial hold and a new full hold.
Only the last hold sent Give up. The simulation supplied the duration.
In the shared exit test, each browser ran its audio context. Each recorded one unmuted success cue.
The test delayed the lobby stream for one client and the simulation stream for the other.
The second result did not repeat the cue. This measures audio dispatch, not speaker output.

The scoped checks passed 732 tests in 38 files. All 43 tests in the brief suite also passed after the wording change.
The visual run passed 40 checks. The seven client traces passed. Review the logs in `build/art/orders-check.log` and `build/art/orders-visual.log`.
The 600-frame loot test at 1280 × 720 recorded 4.20 ms median and 4.30 ms at the 95th percentile.
That sample used Chrome with a GeForce RTX 3090. Check frame times on lower-end hardware separately.

The first Linux run passed the shared exit, Bell Cache and standard four-client rescue.
All four clients recorded a 300-tick revive. The warning took 74 ticks for the victim and 12 and 7 ticks for the allies.
The Healing Stone run missed the 30-second browser readiness limit. Other builds were running on the same host.
See `build/art/orders-mp.log` and `build/art/orders-rescue.txt`.
The same Healing Stone test passed alone with the original limits. All four clients recorded a 180-tick revive ending at tick 4923.
The downed player received the warning after 20 ticks. Allies received it after 6 and 36 ticks.
See `build/art/orders-stone.log` and `build/art/orders-stone-window.json`. Investigate startup under sustained load.

### Launch, map selection and local storage

The [comparison](../../build/art/launch.html) contains eight pairs of browser captures.
The [game review](../../build/art/review.html) links all ten reviews and the asset library.

- Delayed Vault response. The old client started Citadel Grounds at tick 1, then loaded the Vault at tick 0.
  The new client stayed in the hub at tick 0. It started the Vault at tick 1.
- Failed Vault request. The old client started Citadel Grounds. The new client showed a retry message.
  A second Dive opened the Vault. A later test reversed two requests and kept the Camp after the Vault arrived.
- Damaged test profile. The old client replaced eight characters with a fresh profile of 8,572 characters.
  The new client preserved all eight characters and warned that new progress was temporary.
- Rupture Reaches. The floor now uses 57,728 vertices for 14,432 tiles.
  The geometry uses 2,713,216 bytes of typed arrays, down from 3,810,048 bytes. Both versions draw 28,864 triangles.
  These figures exclude textures and driver memory.
- The initial Linux map check used a stale simulation binary. It rejected the new passives data.
  Rebuilt the binary in the test directory. All six maps passed the clearance and dash checks.
- The type size check rejected a title size without a minimum. Added a 36 px minimum.
  The local gateway then missed its 12 s raid entry limit once. Kept the limit and reduced concurrent test workers.
  All 760 tests passed in 43 files. See `build/art/launch-verified-check.log`.
- Chrome passed 45 visual checks and seven client trace checks. Reviewed 135 captures at 1920 × 1080, 1280 × 720 and 844 × 390.
  After the compact warning and title fix, all five launch browser tests passed again. The warning and the step buttons fit together.
  The touch tests use Chrome on a desktop. The 600-frame inventory run used an RTX 3090 at 1280 × 720.
  The median frame took 4.30 ms. The 95th percentile was 8.50 ms. See `build/art/launch-visual.log`.

#### Launch measurements

The first three timing pairs had different versions of the simulation and pose files.
Repeated the test with identical public assets. The local test used the production bundles and a separate browser context for each run.
The same Chrome process ran one warm-up per build, then four pairs in alternating order.
The viewport measured 1280 × 720. The download limit was 10 MB/s. The latency was 45 ms.
Both builds transferred 23,275,344 bytes of model data.

| Median | Previous build | Current build |
|---|---:|---:|
| First contentful paint | 1,184 ms | 178 ms |
| First animation frame with the game ready | 4,625.5 ms | 3,158 ms |

See [the eight measurements](../../build/art/launch-matched-times.json).
Readiness includes the first render and character preparation. It does not measure time to a finished online match.
The first content in the current build is the loading screen. These results cover local desktop Chrome only.

#### Four-client recovery

The second rescue run could start while the four clients from the first run still held browser contexts.
The test now closes each manual context after the scenario, including contexts that fail during entry.
One loaded run showed an ally warning 123 ticks after the event. A separate run missed the start on three clients.
The target and two observers saw the revival complete at tick 4,689. Only the healer saw the start at tick 4,510.
See [the delayed warning](../../build/art/launch-late.txt) and [the missing starts](../../build/art/launch-stone-under-load.json).
A later run exceeded the movement deadline as the scripted rival repeatedly passed the target.

The native reproduction stalled a client for 90 ticks before the start and again during the channel.
The original session delivered zero starts to that player. The fix restored one start from the confirmed state.
The other two players received one start each. The client and host states matched.
The recovery reads the active pair, start time, duration and item use. It changes no simulation rule.
It cannot restore a channel that started and ended entirely between snapshots.

- [Original regression](../../build/art/launch-rescue-origin.log) and [fixed regression](../../build/art/launch-rescue-fixed.log).
- [Combined checks](../../build/art/launch-rescue-check.log) passed 342 native tests, six maps and 861 browser logic and simulation tests in 51 files.
- The isolated tests used a consistent copy of the simulation while other features changed in the shared workspace.
  A new build from the shared source matched both browser runtime files byte for byte. The five launch checks passed on that build.
- The local Emscripten build warned about Binaryen 134. The toolchain expected 133. Both compilations completed.

All four [local multiplayer tests](../../build/art/launch-recovery-mp.log) passed in sequence in 3.1 minutes.
Each of the four clients recorded one start and the same completion tick for each revival.

| Test | Start tick | Completion tick | Duration |
|---|---:|---:|---:|
| [Standard](../../build/art/launch-recovery-standard.json) | 2,629 | 2,928 | 300 ticks |
| [Healing Stone](../../build/art/launch-recovery-stone.json) | 2,666 | 2,845 | 180 ticks |

The [Healing Stone trace](../../build/art/launch-recovery-summary.txt) shows the downed player received the prompt after 25 ticks.
The allies received it after 65 and 5 ticks. All stayed below 90 ticks. Repeat under sustained processor load.


### Outdoor routes and the Citadel

Compare [14 locations](../../build/art/frontier.html) or open the [portable review](../../build/art/Riftide-Frontier-Review.zip).
The [asset kit](../../build/art/frontier-kit/index.html) uses 7 GLB exports and 2 paintings.
The viewer uses studio lighting. The comparison uses the production game.
Grass replaces some paving at the edge of paths. The Citadel uses forged plates and bronze trim.
The wall courses use their own masonry texture.

The first pass repeated mirrored stones and pointed one path at a wall.
The final shader blends three patches from the painting.
The path generator reads the existing door positions.
The terrain test covers 196 different gates in the Valley and the Reaches.
The three maps retain all 528 authored cover sites.
Each ground field uses at most 609,408 bytes. Each map also loads one 1,254 × 1,254 px colour texture.

[Replay data](../../build/art/frontier-route.json) uses the same WASM for both client builds.
The test supplied movement input for 600 ticks on each map. It sampled every sixth tick.
All 300 pairs matched on tick, hero position and simulation checksum.
The test measured the middle 40% of both screen dimensions.
The touch run used Chrome on Windows.

| Route | Screen | Samples with overlapping rift labels | Samples with rift labels in the centre |
|---|---|---:|---:|
| Valley yard to chapel forecourt | 1280 × 720 | 29 → 0 | 0 → 0 |
| Reaches billet to first switchback | 844 × 390 | 0 → 0 | 95 → 0 |
| Citadel garrison to outer walk | 1920 × 1080 | 0 → 0 | 78 → 0 |

The first [scoped pass](../../build/art/frontier-check.log) passed 683 tests.
Chrome passed [49 visual checks](../../build/art/frontier-visual.log).
Another change added the Marked test after the first build.
The first client run missed that label. A fresh build passed [all 8 client traces](../../build/art/frontier-recheck-feel.log).
The final path adjustment passed [11 floor tests](../../build/art/frontier-path-test.log) and [7 browser checks](../../build/art/frontier-path-visual.log).

On the first Citadel run the 95th percentile frame interval rose from 8.4 to 12.5 ms.
[Four more runs](../../build/art/frontier-citadel-frame.json) measured 8.4 ms for both builds.
One frame in the updated client took 62.5 ms. The second updated run peaked at 16.7 ms.
The test used headless Chrome and a desktop GPU. Investigate the slow frame before setting a device budget.

### Combat timing on 12 December 2026

[Compare eight scenes](../../build/art/chain.html) or [download the clips and events](../../build/art/Riftide-Combat.zip).
The screenshots use fixed simulation steps in Sunken Vault. The recordings use the game clock.
Each clip includes the 3D view and the game audio. The separate HTML layer draws the HUD.
The builds include other team changes. Both runs produced the same launch ticks for the attacks below.

| Input | Previous result | Current result |
|---|---|---|
| Hold Light on Swordmaster | The pause could hold a windup pose. | Hold the strike on contact. The first three hits remain on ticks 12, 23 and 37. |
| Hold Light on Ranger | The sound started on ticks 6, 17, 27 and 39. | The sound follows the arrows on ticks 12, 22, 34 and 47. |
| Hold Light on Mage | The player heard the start of each cast. | Five bolts form four groups. The two bolts on tick 36 share a cue. |
| Charge Piercing Arrow | One sound on tick 6 | Draw on tick 6. Releases on ticks 57, 70, 80, 99 and 132. |
| Charge Arcane Lance | One sound on tick 6 | Draw on tick 6. Releases on ticks 22, 27, 34 and 44. |
| Pause after 10 ticks and resume | Eight attack starts in 75 ticks | One attack start. Stop and control changes also end the attack order. |
| Tap Piercing Arrow at 844 × 390 | First arrow on tick 57 | First arrow on tick 19. A hold of 45 ticks launches the first arrow on tick 56. |

Chrome emulated touch on Windows. A touch cancellation after 8 ticks also released the charge.
Compare the [previous touch events](../../build/art/swing-before-touch.json) with the [current events](../../build/art/swing-after-touch.json).
The client sends the existing release command. The simulation decides the shot timing.

The first run mixed an older WASM binary with a client that reads 29 fields per actor.
The client read several actors as player 0. The first run failed 42 tests, 18 browser checks and 5 client traces.
An isolated rebuild matched the refreshed workspace binary. Its SHA-256 starts with `3ddc7155582c`.
The [repeat run](../../build/art/chain2-check.log) passed 961 tests. All 20 native replays matched WASM and their expected checksums.
Chrome passed [62 visual checks](../../build/art/chain2-visual.log) and [10 client traces](../../build/art/chain2-feel.log).
At 1280 × 720, the 95th percentile frame interval was 4.3 ms over 600 frames with both loot panels open.
The previous Frontier run also measured 4.3 ms. Both used headless Chrome on an RTX 3090.

### Enemy encounters on 12 December 2026

- AC-66. The Ash Stalker, Stalker Elite and Wretch used one model for 54 of 72 Valley enemies. The elite now wears a brass crest and a red mantle. The Wretch wears a blue hood and torn cloth. Both use the existing rig. The lineup and North Bell Chapel each kept 48 draw calls.
- AC-67 and AC-68. The Wretch now shows all three strikes at ticks 13, 27 and 40. Marrow Fall now shows the overhead attack. The roar no longer shows a false strike. Cosmetic effects cannot take the slots for hostile warnings.
- AC-69 to AC-71. Gear labels use the viewed raider as the centre of the 44 m range. The health fill sits above the damage trail. The boss bar follows the visible boss in all seven map definitions.
- The scoped checks passed 748 tests in 37 files. The first browser pass found two missing desktop badges in 68 checks. After the fix, all 15 affected checks passed. Both client trace runs passed all 10 cases. After a further fix for overlap with the boss bar, all 12 display checks passed.
- We inspected desktop captures at 1920 × 1080 and 1280 × 720. We checked touch emulation at 844 × 390. All 35 paired simulation samples matched. These checks do not measure recognition time in a live squad or performance on a phone.
- Local evidence includes eight comparisons in `build/art/foes.html` and six animated enemies in `build/art/revenants.html`. The lineup uses staged positions. The 3D viewer uses studio lights. The offline archive is `build/art/Riftide-Revenants.zip`.

### Hero wardrobe on 12 December 2026

- AC-72 and AC-73. Class and Store share one preview with a separate pose. Both use the existing model cache and the standard class kit. The game keeps the painted portrait if it cannot load the model. The extra shelf and other tabs stop the preview.
- We examined all 12 looks and four angles per hero. We adjusted the framing to keep the complete model in view. We aligned the shadow with the boots. The touch layout keeps all four skin buttons on one row.
- AC-74. The Swordmaster body name previously matched the equipment filter. The attachment code could also apply a second tint over the first. We checked the shipped model names and all 12 material resets. The three default skins keep the original painted colours.
- AC-75. We followed Ashen Revenant from Class into the offline Store. We verified the gold balance after purchase and after reload. We returned to Class, equipped the skin and entered a raid after reload. The test checked the local hero skin ID. Online payments remain closed.
- The first browser run passed 71 of 72 cases. One keyboard test pressed Enter before launch released the controls. After we added a readiness check, all five affected cases passed. They covered 1920 × 1080, 1280 × 720, touch emulation at 844 × 390 and a blocked model download. All 11 client traces passed.
- The Linux run passed 800 checks across 40 files. This included two local accounts, a server restart and a mid-raid rejoin. The test plan now requests the server for the roster suite. GCC 15 rejected the release build of `ws_transport.cpp` with a free-nonheap-object warning. We used the existing local -O1 setting for that file. We used LF line endings on the gateway script in the Linux copy. No server source changed.
- The raid loop reads skin changes from the account subscription. It no longer builds a full account snapshot each frame for this purpose. In the 600-frame density run at 1280 × 720, the 95th percentile interval was 8.4 ms. This was a local desktop test with two browser workers.
- A separate touch test turned the model 166 degrees. The renderer kept two WebGL contexts for 24 Store, Class and Dive cycles. With reduced motion, the idle draw count stayed constant for 600 ms. No preview draws occurred after leaving the last tab. This does not measure total GPU memory.
- Local evidence includes `build/art/wardrobe.html`, `build/art/wardrobe-compare.html`, `build/art/look-touch-trace.json` and `build/art/Riftide-Wardrobe.zip`. The gallery contains still captures. The playable game supports rotation.

### Local defeat and return on 12 December 2026

- AC-76. The WASM bridge copies the local player's dropped slots and shatter events once after death. Spectating keeps the record. The bridge clears it before the next raid. The native simulation and the network protocol did not change.
- AC-77. The earlier report reconstructed the starter kit. It counted the discarded helmet and both potions. It missed the silver chalice and marrow shard. The new report shows 550 g dropped and 35 g protected. Five stored potions and one returned potion remained after reload.
- In another Sunken Vault raid, the Scale hauberk had one life. The old client paid 65 g. The simulation awarded 32 g. The new client paid 32 g once. The balance survived reload at all three sizes. The three dropped items had a value of 420 g.
- AC-78. We kept the existing art. The report separates drops, returns and scrap. The mobile paper stays behind the text during scrolling. We checked the XP bar at 844 × 390 and scrolled at 844 × 335.
- The tests used manual ticks in Chrome, test placement and a real rival attack. The display clock stayed at zero. These tests do not measure raid duration, physical touch latency or online settlement.
- The scoped run passed 1,009 tests, six map checks and 20 replay comparisons. We corrected shell line endings in the isolated Linux copy. We limited the run to eight CPU cores after a login test timeout.
- The first visual run passed 73 of 75 checks. Inventory navigation and Market scrolling failed. Both passed on repeat with the latest test files. All 13 client traces passed. After the final layout change, the Windows build and five relevant browser checks passed. We also verified the three armor payment cases again.
- Compare seven pairs in `build/art/loss.html`. Open `build/art/review.html` for the 16 review pages. See §8 for the unresolved protection rules.

### Drowned Parish shore on 12 December 2026

- AC-79. The Parish now uses broken rock shelves, wet stone, hanging moss, lilies and reeds. The tower carries a bronze bell. A line connects each boat to its post. The shoreline mask follows the hull and the rocks. The work keeps the authored landings, bridges, navigation and wall positions.
- AC-80. Stone and foliage use one draw each. The camera and sun select their own rows. We checked 31 camera views, 31 sun views and one overview. No omitted triangle bounds crossed a test frustum. The overview retained all 172,872 triangles in the two meshes.
- The complete environment uses 10 draws and 181,530 triangles. The earlier build used 10 draws and 141,366 triangles. The new index buffers use 2,074,464 bytes. The extra detail increases memory use. The draw ranges reduce submitted geometry at raid zoom.
- We used six fixed stops in separate offline raids with 15 players. Both runs used 1280 × 720 in Chrome. The counts include the other actors and render passes.

| Stop | Earlier triangles | Current triangles | Draws in both builds |
| --- | ---: | ---: | ---: |
| Apse | 353,305 | 323,771 | 35 |
| Lily Bridge | 369,303 | 346,246 | 38 |
| West Watch | 341,898 | 286,139 | 32 |
| Gardener's Rest | 366,328 | 322,525 | 38 |
| South Landing | 349,780 | 223,066 | 34 |
| Reedbank Landing | 366,123 | 321,456 | 36 |

- The scoped run passed 729 tests, six map checks and the 25 measurements in the main asset manifest. We corrected the test material type, triangle order across a row boundary and expected moss height before the repeat run.
- All 76 visual checks and 13 client traces passed. We inspected 188 captures. The browser simulated touch input. Triangle counts do not establish frame rate or thermal performance on target devices.
- The offline viewer exports six sample GLBs with the waterline at Y = 0 m. We imported them again with GLTFLoader. All six retained positions, normals, vertex colors and underwater geometry. The game supplies moving water and wind separately.
- Local evidence includes `build/art/shore.html`, `build/art/shore-library.html`, `build/art/Riftide-Parish.zip` and `build/art/shore-coverage.json`.
- Separate finding. The Citadel floor was nearly black in two revive captures. This map uses a different renderer. See AC-81 for the delayed texture checks.

### Citadel textures on 12 December 2026

- AC-81. We held four floor and wall requests. The earlier build failed all three sizes. Two floor samples both measured 13 on a scale from 0 to 255.
- The new build uses 7,662 bytes of preview data from seven original paintings. It keeps the floor and wall patterns separate. The game keeps the small painting if the download fails. It does not retry a failed request until a new load.
- On desktop the test waited for all four WebGL image uploads. The two samples measured 47 and 48 after loading. Both desktop sizes matched the earlier loaded floor at all 59,908 sampled pixels.
- At 1920 × 1080 the previews measured 45 and 46. At 1280 × 720 they measured 44 and 46. At 844 × 390 they measured 44 and 45 before and after the failed downloads.
- The same path supplies the meadow in Rupture Reaches. Two separate entry captures show the earlier black ground and the visible grass. Only the Citadel tests control image delivery.
- The scoped build, six map checks, 711 tests, TypeScript, 40 browser checks and 13 client traces passed. We inspected 123 captures and the Bell Cache frame. The browser checks cover loading, entry, revive, navigation and the main visual suite.
- Compare seven pairs in `build/art/stone.html`. Open `build/art/Models/index.html` to inspect the three model collections. The offline pack at `build/art/Riftide-52-Models.zip` includes all 52 GLBs and the viewers.

### Local stride and ground sound on 12 December 2026

- AC-82. We measured the sole height of the three standard hero models. Walk contacts occur near frames 0 and 13 in a 25-frame cycle. Run contacts occur near frames 3.65 and 13 in a 19-frame cycle. The controller reads the active animation after the mixer update. Alternative rigs without matching markers use 1.85 m of actual travel.
- The old build produced one false step at placement on each of three routes. The new build produced zero. The same 115 positions and speeds matched for each class across both builds. The tests sampled animation contacts at 30, 60 and 144 Hz. These are timing tests. They do not measure display performance.
- AC-83. We used the original stone recording for all four materials. Each audio context caches up to three derived samples. They share the same repeat limit and use one voice per contact. We did not change hidden movement or landing cues.
- Each earlier run produced six stone steps. Each new run produced ten contacts. The Swordmaster crossed from stone to planks after three steps. The Mage took four steps on iron between two sets of three stone steps. The Ranger took ten steps on grass. The hit near the middle of the run interrupted the gait.
- The material sampler uses the Parish bridge grid and the original frontier terrain field. The sampler ignores decorative grass along the edge of the path. The camp retains stone under the patches of painted dirt.
- We also held the S key and the simulated touch stick in two real-time Parish raids. Each run gave three stone steps and four wooden steps. No step followed input release. Pressing S while paused produced no steps.
- Compare the two builds in `build/art/footsteps.html` or extract `build/art/Riftide-Footsteps.zip`. The six clips replay the game's source buffers and pitch values at their simulation ticks. They exclude test placement and other sounds. They do not measure output latency or the final mix on speakers.
- The final run passed 904 tests, 79 visual checks and 17 client traces. We inspected 194 visual captures and four trace captures. We refreshed the isolated test copy after an earlier run used older WebAssembly and rescue code.

### Online raid recovery on 12 December 2026

- AC-84. The old client reset the retry count on socket open. It also cancelled the fifth request before the lobby could reply.
- AC-84. The new client keeps the count until it receives the expected actor and floor and sends the floor acknowledgment. A delayed ticket cannot reopen a cancelled recovery.
- AC-85. Before the change, an interrupted raid showed two false eliminations. The client also displayed an empty kit and an unrelated clock.
- AC-85. The new client keeps the last confirmed view, including fog and squad status. It clears input and holds actions until the correct raid is ready.
- AC-86. Two headless clients joined a Sunken Vault squad through a local lobby and gateway. The touch client used an 844 × 390 viewport. The other client used 1280 × 720.
- AC-86. Actor 0 kept item 2 on team 1 while the test held the replacement frames. The actor moved after the next command. Actor 1 continued to tick.
- AC-86. Both connections then closed together. The client restored the same actor again. The last outage refused five replacement sockets.
- AC-86. The first return frame compiled dungeon shaders before Sanctuary appeared. Skipping this covered draw made the connection error visible. The test checked the error and the absence of a new result.
- AC-87. The online menu kept its open state and showed that the raid continued. The local menu kept Restart. The interrupted menu showed the recovery state.
- The recorded hero had zero kills. This run does not prove that a nonzero local tally survives a later fight. It does not test a physical phone or a production server.
- We ran 79 visual checks and 17 single-client traces. We inspected 193 captures. After those checks, we skipped the first covered draw on return. The two-client test then checked that screen.
- Eight multiplayer scenarios passed across local runs. Linux software rendering passed the Market, exit, cache, two revive paths and interrupted raid cases.
- Windows Chrome used the same Linux lobby, server and web build. It passed the interrupted raid, Ranger, Swordmaster and standard revival cases.
- Open issue. The four-client software renderer missed a Ranger hit event and a Swordmaster opening window. The tests kept the same assertions. Investigate event delivery under slow rendering.

### 2026-12-12 — Online time and input

- AC-88. With animation frames stopped for 1.50 s, the old client sent no command and moved 0 m. The new client advanced 92 times in 1.52 s. The hero moved 8.30 m and sent one attack command.
- AC-89. Timer and frame callbacks share one clock. The tests covered a hidden tab, a return to the raid, and the release of movement keys.
- AC-90. We ran 1,026 checks, seven replay comparisons, 79 visual tests, 17 client traces and nine multiplayer cases. We reviewed 194 images.
- Two paired 600-frame hardware tests gave 95th percentile frame times of 8.4 ms and 12.5 ms. The prior build gave 8.4 ms and 12.7 ms. A separate busy run gave 24.8 ms.
- The four-client software test passed Ranger and the stopped-frame case. Swordmaster missed one opening. The nine multiplayer tests passed in Chrome with the local Linux server. We did not test a live server.

### 2026-12-12 — Map images and the first playable frame

- AC-91. We captured all eight playable worlds at 1600 × 900. The tool uses the game camera and checks the loaded map ID.
- AC-92. We held map requests at 1920 × 1080, 1280 × 720 and 844 × 390. We checked the selected image, the title and the retry control.
- The team can open `build/art/map-screens.html` for nine screen examples. The gallery uses local files.
- SPEC-0014 AC-2. A held key first moved the hero on display frame 3 or 5 at high refresh rates. The first playable frame now starts the fixed clock.
- The deployment test failed three times before the change. It passed three times after the change. The game did not advance during the hold.
- The integration build passed 668 scoped checks. All 33 visual cases passed across runs. The client trace passed after the fix.
- On the development snapshot, 815 scoped checks and 17 client traces passed. One charge sound test failed during the 85-case visual pass. It passed separately.
- The local test server used GCC 15 with release optimization at O2. O3 reported a warning in the unchanged WebSocket transport. We kept all warning checks.
- The map milestone reached main in `627cc84`. The other development records above describe separate work.

## 8. Open questions

Game design owns the difference between Safe Pocket upgrades in GDD §§5–6 and the single active slot in the simulation.
The kit shows the Ward Shrine capacity. In [raid_death](../../combat_core/src/raid.cpp), only the first slot protects items. Keys drop.
If the Vault is full and the upgraded capacity prevents a legal repack, the local client keeps the original raid positions.
An item can then appear in a slot that the simulation does not protect. Leave the simulation unchanged during this review.
Use separate records for unverified paths. A screenshot cannot prove network behaviour or physical phone performance.
The Parish starts with 15 players from a direct map link and 4 from the default offline hub.
The hub offers up to 6 rival bots. Check the intended defaults with game design before changing saved squad preferences.

## 9. Changelog

- 2026-12-12 — Start the player journey review. Keep the existing painted art direction.
- 2026-12-12 — Correct class timing, visible combat cues, label spacing and item loss instructions. Keep combat and inventory rules unchanged.
- 2026-12-12 — Restore the painted Parish paving. Add distinct masonry, water and camp details. Restore squad health fills and correct interrupted search text.
- 2026-12-12 — Show the group radius and the configured interaction reach. Distinguish opening, extraction and reset. Restore boulder cover in the camp yard.
- 2026-12-12 — Link raid results to rewards. Protect offline saves during online settlement. Show server payments and the selected offline roster.
- 2026-12-12 — Recover missed down notifications. Match the standard rig to the fall and landing. Preserve mute and high contrast across raids.
- 2026-12-12 — Add painted camp terrain and field gear. Correct loot visibility, touch prompts, loss wording, sound recovery and local hero changes.
- 2026-12-12 — Match deployment and Pause to the active controls. Protect interrupted rescues and play the extraction cue in both network orders.
- 2026-12-12 — Preserve the selected map and unreadable saves. Start loading rigs earlier. Reuse the painted citadel at launch. Reduce floor geometry storage.
- 2026-12-12 — Recover a missed active revival from a confirmed snapshot. Release browser sessions between multiplayer tests.
- 2026-12-12 — Connect outdoor paths to authored doors. Add trees, bells, iron frames and forged plates. Separate extraction labels.
- 2026-12-12 — Match projectiles and sound to the launch events. Release attack orders and touch charges. Hold the strike pose on contact.
- 2026-12-12 — Give the elite and Wretch distinct shapes. Match enemy poses to contacts. Keep health, warnings and badges visible.
- 2026-12-12 — Inspect the raid hero in Class and Store. Restore owned skins and keep the painted colours on equipment changes.
- 2026-12-12 — Record actual local drops. Use the simulation scrap award and keep long reports readable on touch screens.
- 2026-12-12 — Model the Parish shoreline and belfry. Limit camera and shadow draws to visible rows. Export six models.
- 2026-12-12 — Keep the original floor and wall paintings visible during slow deployment.
- 2026-12-12 — Match local footsteps to the hero animation and the existing ground materials.
- 2026-12-12 — Keep the squad view and local progress during a raid interruption. Return to Sanctuary if recovery fails.
- 2026-12-12 - Share the online clock between display frames and timers. Release movement keys when the tab loses focus.
- 2026-12-12 - Use game captures for selection, launch and deployment. Show the selected map at each step.
