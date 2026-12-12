# Squad return pilot: results sheet

Template. Fill it in after the session. Keep player data pseudonymous (`P01` to `P24`, squads `S1` to `S8`). Procedure: [facilitator-guide.md](facilitator-guide.md). One row for each squad run goes in a copy of [results-template.csv](results-template.csv).

## 0. Session record

| Field | Value |
|---|---|
| Date | |
| Facilitator | |
| Current build (`C`) commit | |
| Revised build (`R`) commit | |
| Candidates in `R` (#70, #71, #73, #77) | |
| Map | |
| Bot squads in each raid, and bot level | |
| Fixed kit | |
| Server recordings folder | |
| Measures not measured (M1, M9, M16 if their log lines fail the test pass) | |

## 1. Squads

| Squad | Lobby | Type (friend / new) | Players | Classes, raid 1 | Intact after raid 4 (yes / no) | Notes |
|---|---|---|---|---|---|---|
| S1 | 1 | friend | P01 P02 P03 | | | |
| S2 | 1 | friend | P04 P05 P06 | | | |
| S3 | 1 | new | P07 P08 P09 | | | |
| S4 | 1 | new | P10 P11 P12 | | | |
| S5 | 2 | friend | P13 P14 P15 | | | |
| S6 | 2 | friend | P16 P17 P18 | | | |
| S7 | 2 | new | P19 P20 P21 | | | |
| S8 | 2 | new | P22 P23 P24 | | | |

## 2. Raw counts for each squad run

Copy the CSV totals here. Column names match [results-template.csv](results-template.csv) and the measures M1 to M14 of the guide.

| Squad | Raid | Build | Voice | Bot squads | M1 focus after ping | M2 interrupts (human / bot rival) | M3 safe revives | M4 rescue chances | M5 escaped after down | M6 recovered items | M7 solo survival | M8 first contact (s) | M8 first down (s) | M9 spectate (s) | M10 empty portal wait (s) | M11 last result → queue (s) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| S1 | 1 | C | V | | | | | | | | | | | | | |
| … | | | | | | | | | | | | | | | | |

## 3. Player answers

### 3.1 Understanding check (M14)

| Player | Before raid 1 (correct / wrong) | After raid 4 (correct / wrong) | Answer as written |
|---|---|---|---|
| P01 | | | |

Key for the clip: (write the correct defensive action before the session).

Totals: before raid 1 ___ / 24. After raid 4 ___ / 24. Proposed target: 20 / 24 after raid 4.

### 3.2 Private questions after each raid

| Player | Raid | "Which teammate changed the result, and how?" | "What will your squad do differently next time?" | Mentions a team action (yes / no) | Mentions only damage or loot (yes / no) |
|---|---|---|---|---|---|
| P01 | 1 | | | | |

### 3.3 Bot question (M15, after the 7-day window, before the players learn the answer)

Ask: "Did you think any opponents were bots? Which ones, and why?"

| Player | Thought some opponents were bots (yes / no) | Named callsigns | Correct names | Reason as said |
|---|---|---|---|---|
| P01 | | | | |

Totals: players who named at least 1 bot correctly ___ / 24. Players who named a person as a bot ___ / 24.

## 4. Return measures

### 4.1 Fifth raid (M12)

| Squad | Lobby | Last build | Intact | Decision (accepted / partial / declined) | Time to decide (s) | Notes |
|---|---|---|---|---|---|---|
| S1 | 1 | R | | | | |
| S2 | 1 | R | | | | |
| S3 | 1 | R | | | | |
| S4 | 1 | R | | | | |
| S5 | 2 | C | | | | |
| S6 | 2 | C | | | | |
| S7 | 2 | C | | | | |
| S8 | 2 | C | | | | |

Totals: intact squads that accepted ___ / ___ intact. Lobby 1 ___ / 4. Lobby 2 ___ / 4. Friend squads ___ / 4. New squads ___ / 4.

Proposed pilot target: 6 of 8 intact squads accept.

### 4.2 Regroup within 7 days (M13)

| Squad | Queued together again within 7 days (yes / no / not measured) | Days to first regroup | Source |
|---|---|---|---|
| S1 | | | raid log headers |

No player was contacted for this check.

## 5. Limitations

Keep every line that applies. Add others.

- 8 squads and 32 squad runs are a small sample. The results show a direction only.
- 7 days is not long-term retention. Do not report it as retention.
- The fifth raid comes after `R` in lobby 1 and after `C` in lobby 2. The last build and the lobby are confounded.
- A learning effect remains: players know the map better in raids 3 and 4.
- Friend squads can talk outside the game. The "no voice" condition does not stop that between raids.
- The fixed kit removes the normal gear loss, so the cost of death is lower than in real play.
- The facilitator's presence can change how players behave.
- Measures marked "not measured" in §0 are missing.
- Bot squads are rivals. Their skill changes the difficulty of every raid. Keep the bot level and count fixed, and report it.
- A player who suspects bots can play differently against them.

## 6. Decision record

| Field | Value |
|---|---|
| Result against the proposed target | |
| Strongest observation (with the count) | |
| Weakest area (with the count) | |
| Decision taken | |
| Decided by | |
| Date | |
| Feeds | SPEC-0026 status, [#79 audit](../../audits/progression-gear-power-parity.md) §6 |
