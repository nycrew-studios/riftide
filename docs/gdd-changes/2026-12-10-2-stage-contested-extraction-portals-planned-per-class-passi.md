### 2026-12-10 — 2-Stage Contested Extraction Portals & Planned Per-Class Passive/Stat Skill Trees (Sections 1, 2, 3.2, 3.4, 6.1, 7.2 & 10.1)
#### 1. 2-Stage Contested Extraction Portals — *Arc Raiders* Style (Sections 2, 7.2 & 10.1)
- **Before:** Extraction seams used a single 5-second touch channel on a dormant seam to open it for 20 seconds (`open_ticks = 1200`), after which any player walking within `1.5m` extracted automatically without a pre-stabilization alert window.
- **After:** Extraction portals now run a **2-stage contested sequence**: (1) triggering a dormant portal starts a **60-second stabilization charge** (`charge_ticks = 3600`) that emits a loud positional alert (`sound_m = 180m`, minimap ping) and intense vertical beacon glow so nearby raiders can contest; (2) once stabilized (`SEAM_OPEN`), a raider must touch/channel the portal for **5 seconds** (`channel_ticks = 300`, interruptible) to simultaneously extract **every live player (standing or downed) inside the `3.0m` area circle**, then collapse the portal into cooldown.
- **Why:** Makes extractions far more tense, readable, and rewarding for PvP skirmishes and coordinated squad escapes, while ensuring an entire Trio fits inside the extraction circle together.

#### 2. Per-Class Passive & Stat Skill Trees [Planned Concept] (Sections 1, 3.2, 3.4, 6.1 & 10.1)
- **Before:** Skill trees of any kind were marked permanently retired (`No Skill Trees`).
- **After:** Clarified that **Active MOBA Ability Kits (`LMB / RMB / Shift / Q / E / R`) remain 100% fixed and unlocked from Level 1**, while introducing a **planned Per-Class Passive & Stat Skill Tree** (§3.4) unlocked with Class Mastery and bounded by strict PvP stat ceilings (no uncapped move speed or hidden active skills) with free Sanctuary respecs.
- **Why:** Restores rewarding long-term class identity and subtle build customization for repeat raiders without breaking Level 1 PvP parity or MOBA opponent silhouette readability.
