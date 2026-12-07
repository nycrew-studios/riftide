#!/usr/bin/env python3
"""
Procedural foley & combat SFX generator for Riftide Web.
Synthesizes crisp, non-harsh 16-bit PCM WAVs in memory/temp and encodes them
to compact Ogg Vorbis assets in web/public/sfx/*.ogg via /usr/bin/ffmpeg.
"""

import math
import os
import random
import struct
import subprocess
import tempfile
import wave
from pathlib import Path
from typing import Callable, List

SR = 44100
OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "sfx"
FFMPEG = "/usr/bin/ffmpeg"


def clamp(v: float, lo: float = -1.0, hi: float = 1.0) -> float:
    return lo if v < lo else hi if v > hi else v


def soft_limit(samples: List[float], gain: float = 0.88) -> List[float]:
    peak = max((abs(s) for s in samples), default=1e-6)
    norm = gain / max(peak, 1e-6)
    fade = min(int(0.004 * SR), len(samples) // 6)
    out = []
    n = len(samples)
    for i, s in enumerate(samples):
        v = math.tanh(s * norm * 1.15) / math.tanh(1.15)
        if i < fade:
            v *= i / max(1, fade)
        elif i >= n - fade:
            v *= (n - 1 - i) / max(1, fade)
        out.append(clamp(v * 0.94))
    return out


def make_noise(n: int, seed: int) -> List[float]:
    rng = random.Random(seed)
    return [rng.uniform(-1.0, 1.0) for _ in range(n)]


def lowpass(samples: List[float], cutoff_hz: float) -> List[float]:
    rc = 1.0 / (2.0 * math.pi * max(20.0, cutoff_hz))
    dt = 1.0 / SR
    a = dt / (rc + dt)
    out = [0.0] * len(samples)
    y = 0.0
    for i, x in enumerate(samples):
        y += a * (x - y)
        out[i] = y
    return out


def highpass(samples: List[float], cutoff_hz: float) -> List[float]:
    rc = 1.0 / (2.0 * math.pi * max(20.0, cutoff_hz))
    dt = 1.0 / SR
    a = rc / (rc + dt)
    out = [0.0] * len(samples)
    y = 0.0
    px = 0.0
    for i, x in enumerate(samples):
        y = a * (y + x - px)
        px = x
        out[i] = y
    return out


def bandpass(samples: List[float], lo_hz: float, hi_hz: float) -> List[float]:
    return lowpass(highpass(samples, lo_hz), hi_hz)


def env_exp(t: float, attack: float, decay: float) -> float:
    if t < attack:
        return t / max(1e-5, attack)
    return math.exp(-(t - attack) / max(1e-5, decay))


def synth_slash_light() -> List[float]:
    dur = 0.19
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 101), 650, 4200)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        u = t / dur
        # Crisp air whip + subtle steel whistle
        e = math.sin(math.pi * min(1.0, u / 0.85)) ** 1.6 if u < 0.85 else math.exp(-(u - 0.85) * 18)
        f = 950.0 * (0.45 + 0.9 * math.sin(u * math.pi))
        ph += 2.0 * math.pi * f / SR
        whistle = math.sin(ph) * 0.16 * env_exp(t, 0.025, 0.045)
        out[i] = noise[i] * e * 0.85 + whistle
    return soft_limit(out)


def synth_slash_heavy() -> List[float]:
    dur = 0.29
    n = int(dur * SR)
    lo_n = bandpass(make_noise(n, 102), 180, 1600)
    hi_n = bandpass(make_noise(n, 103), 1200, 4800)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        u = t / dur
        e = math.sin(math.pi * min(1.0, u)) ** 1.3
        f = 240.0 + 380.0 * math.exp(-t * 8.0)
        ph += 2.0 * math.pi * f / SR
        out[i] = lo_n[i] * e * 0.95 + hi_n[i] * e * 0.45 + math.sin(ph) * 0.35 * env_exp(t, 0.04, 0.09)
    return soft_limit(out)


def synth_impact_flesh() -> List[float]:
    dur = 0.17
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 104), 220, 2100)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        f = 155.0 * math.exp(-t * 22.0) + 52.0
        ph += 2.0 * math.pi * f / SR
        thud = math.sin(ph) * env_exp(t, 0.002, 0.042)
        slap = noise[i] * env_exp(t, 0.001, 0.028) * 0.72
        out[i] = thud * 0.85 + slap
    return soft_limit(out)


def synth_impact_heavy() -> List[float]:
    dur = 0.32
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 105), 140, 2600)
    out = [0.0] * n
    ph1 = 0.0
    ph2 = 0.0
    for i in range(n):
        t = i / SR
        f1 = 135.0 * math.exp(-t * 16.0) + 38.0
        f2 = 420.0 * math.exp(-t * 28.0) + 90.0
        ph1 += 2.0 * math.pi * f1 / SR
        ph2 += 2.0 * math.pi * f2 / SR
        sub = math.sin(ph1) * env_exp(t, 0.002, 0.095)
        punch = math.sin(ph2) * env_exp(t, 0.001, 0.032) * 0.45
        crunch = noise[i] * env_exp(t, 0.001, 0.055) * 0.78
        out[i] = sub + punch + crunch
    return soft_limit(out)


def synth_impact_armor() -> List[float]:
    dur = 0.24
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 106), 700, 4800)
    ratios = [1.0, 2.32, 3.85, 5.12]
    base = 490.0
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        ring = 0.0
        for idx, r in enumerate(ratios):
            ring += math.sin(2.0 * math.pi * base * r * t) * math.exp(-t * (14.0 + idx * 8.0)) / (1.0 + idx * 0.55)
        thud = math.sin(2.0 * math.pi * 120.0 * t) * env_exp(t, 0.001, 0.038) * 0.55
        out[i] = ring * 0.65 + thud + noise[i] * env_exp(t, 0.001, 0.025) * 0.48
    return soft_limit(out)


def synth_block_clang() -> List[float]:
    dur = 0.34
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 107), 1200, 6200)
    ratios = [1.0, 1.92, 2.76, 4.11, 5.43]
    base = 640.0
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        bell = 0.0
        for idx, r in enumerate(ratios):
            bell += math.sin(2.0 * math.pi * base * r * t) * math.exp(-t * (8.5 + idx * 6.5)) / (1.0 + idx * 0.5)
        out[i] = bell * 0.78 + noise[i] * env_exp(t, 0.001, 0.022) * 0.52
    return soft_limit(out)


def synth_guard_break() -> List[float]:
    dur = 0.44
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 108), 320, 5200)
    ratios = [1.0, 1.63, 2.89, 4.41]
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        f = 160.0 * math.exp(-t * 10.0) + 42.0
        ph += 2.0 * math.pi * f / SR
        boom = math.sin(ph) * env_exp(t, 0.002, 0.15)
        shatter = 0.0
        for idx, r in enumerate(ratios):
            shatter += math.sin(2.0 * math.pi * 520.0 * r * t) * math.exp(-t * (7.0 + idx * 5.0)) * 0.28
        crack = noise[i] * env_exp(t, 0.002, 0.09) * 0.82
        out[i] = boom * 0.95 + shatter + crack
    return soft_limit(out)


def synth_dodge_whoosh() -> List[float]:
    dur = 0.22
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 109), 280, 2200)
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        u = t / dur
        e = math.sin(u * math.pi) ** 1.4
        out[i] = noise[i] * e
    return soft_limit(out)


def synth_bow_twang() -> List[float]:
    dur = 0.26
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 110), 1400, 5200)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        f = 195.0 + 95.0 * math.exp(-t * 24.0)
        ph += 2.0 * math.pi * f / SR
        twang = (math.sin(ph) + 0.45 * math.sin(ph * 2.0) + 0.22 * math.sin(ph * 3.0)) * env_exp(t, 0.002, 0.085)
        zip_s = noise[i] * env_exp(t, 0.003, 0.032) * 0.45
        out[i] = twang * 0.72 + zip_s
    return soft_limit(out)


def synth_arrow_hit() -> List[float]:
    dur = 0.16
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 111), 600, 4200)
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        thump = math.sin(2.0 * math.pi * (240.0 * math.exp(-t * 28.0) + 80.0) * t) * env_exp(t, 0.001, 0.032)
        stick = noise[i] * env_exp(t, 0.001, 0.018) * 0.75
        out[i] = thump * 0.65 + stick
    return soft_limit(out)


def synth_firebolt_cast() -> List[float]:
    dur = 0.28
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 112), 450, 3600)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        u = t / dur
        f = 280.0 + 460.0 * (u ** 0.7)
        ph += 2.0 * math.pi * f / SR
        whoosh = noise[i] * (math.sin(u * math.pi) ** 1.1) * 0.75
        tone = math.sin(ph) * env_exp(t, 0.025, 0.095) * 0.42
        out[i] = whoosh + tone
    return soft_limit(out)


def synth_firebolt_boom() -> List[float]:
    dur = 0.45
    n = int(dur * SR)
    lo_n = lowpass(make_noise(n, 113), 850)
    hi_n = bandpass(make_noise(n, 114), 900, 3800)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        f = 115.0 * math.exp(-t * 9.0) + 34.0
        ph += 2.0 * math.pi * f / SR
        boom = math.sin(ph) * env_exp(t, 0.003, 0.16)
        roar = lo_n[i] * env_exp(t, 0.005, 0.18) * 0.95
        crackle = hi_n[i] * env_exp(t, 0.002, 0.08) * 0.5
        out[i] = boom + roar + crackle
    return soft_limit(out)


def synth_spell_nova() -> List[float]:
    dur = 0.56
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 115), 350, 4200)
    freqs = [293.66, 440.0, 587.33, 880.0]
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        f = 140.0 * math.exp(-t * 7.0) + 45.0
        ph += 2.0 * math.pi * f / SR
        sub = math.sin(ph) * env_exp(t, 0.008, 0.2) * 0.85
        shimmer = sum(math.sin(2.0 * math.pi * fr * t) for fr in freqs) * 0.14 * env_exp(t, 0.02, 0.24)
        burst = noise[i] * env_exp(t, 0.01, 0.16) * 0.65
        out[i] = sub + shimmer + burst
    return soft_limit(out)


def synth_footstep_stone() -> List[float]:
    dur = 0.11
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 116), 300, 2400)
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        tap = math.sin(2.0 * math.pi * 130.0 * t) * env_exp(t, 0.001, 0.018) * 0.5
        grit = noise[i] * env_exp(t, 0.002, 0.025) * 0.72
        out[i] = tap + grit
    return soft_limit(out, 0.75)


def synth_chest_open() -> List[float]:
    dur = 0.42
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 117), 300, 2200)
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        # Mechanical latch click + warm brass chime
        latch = noise[i] * env_exp(t, 0.002, 0.03) * 0.6
        chime = 0.0
        if t > 0.04:
            tc = t - 0.04
            chime = (
                math.sin(2.0 * math.pi * 523.25 * tc) * 0.45
                + math.sin(2.0 * math.pi * 659.25 * tc) * 0.35
                + math.sin(2.0 * math.pi * 783.99 * tc) * 0.28
            ) * env_exp(tc, 0.008, 0.16)
        out[i] = latch + chime
    return soft_limit(out)


def synth_loot_equip() -> List[float]:
    dur = 0.32
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 118), 900, 4800)
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        # Crisp metal buckle + ascending harmonic ring
        clink = math.sin(2.0 * math.pi * 880.0 * t) * env_exp(t, 0.002, 0.055) * 0.42
        shimmer = 0.0
        if t > 0.045:
            ts = t - 0.045
            shimmer = (
                math.sin(2.0 * math.pi * 1174.66 * ts) * 0.4
                + math.sin(2.0 * math.pi * 1567.98 * ts) * 0.28
            ) * env_exp(ts, 0.005, 0.11)
        out[i] = clink + shimmer + noise[i] * env_exp(t, 0.001, 0.025) * 0.35
    return soft_limit(out)


def synth_potion_drink() -> List[float]:
    dur = 0.42
    n = int(dur * SR)
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        # Soft bubbling gulp + gentle rising heal shimmer
        gulp = math.sin(2.0 * math.pi * (280.0 + 180.0 * math.sin(t * 28.0)) * t) * env_exp(t, 0.01, 0.11) * 0.32
        heal = (
            math.sin(2.0 * math.pi * (440.0 + t * 240.0) * t) * 0.32
            + math.sin(2.0 * math.pi * (660.0 + t * 320.0) * t) * 0.22
        ) * env_exp(max(0.0, t - 0.05), 0.02, 0.16)
        out[i] = gulp + heal
    return soft_limit(out)


def synth_tear_channel() -> List[float]:
    dur = 0.48
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 119), 260, 1800)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        u = t / dur
        f = 165.0 + 90.0 * u
        ph += 2.0 * math.pi * f / SR
        hum = (math.sin(ph) * 0.55 + math.sin(ph * 1.5) * 0.35 + math.sin(ph * 2.0) * 0.2) * math.sin(u * math.pi)
        air = noise[i] * math.sin(u * math.pi) * 0.25
        out[i] = hum + air
    return soft_limit(out)


def synth_tear_open() -> List[float]:
    dur = 0.62
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 120), 220, 3200)
    chord = [220.0, 329.63, 440.0, 659.25]
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        swell = sum(math.sin(2.0 * math.pi * f * t) for f in chord) * 0.22 * env_exp(t, 0.025, 0.26)
        boom = math.sin(2.0 * math.pi * (110.0 * math.exp(-t * 6.0) + 42.0) * t) * env_exp(t, 0.005, 0.22) * 0.65
        rush = noise[i] * env_exp(t, 0.015, 0.18) * 0.45
        out[i] = swell + boom + rush
    return soft_limit(out)


def synth_extract_success() -> List[float]:
    dur = 0.78
    n = int(dur * SR)
    notes = [(0.0, 392.0), (0.09, 493.88), (0.18, 587.33), (0.28, 783.99)]
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        v = 0.0
        for start, freq in notes:
            if t >= start:
                dt = t - start
                e = env_exp(dt, 0.008, 0.28)
                v += (math.sin(2.0 * math.pi * freq * dt) * 0.6 + math.sin(2.0 * math.pi * freq * 2.0 * dt) * 0.22) * e
        out[i] = v * 0.45
    return soft_limit(out)


def synth_boss_roar() -> List[float]:
    dur = 0.72
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 121), 160, 1400)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        u = t / dur
        # Deep resonant iron bell toll + low beast growl
        f = 92.0 * (1.0 - 0.28 * u) + 8.0 * math.sin(t * 36.0)
        ph += 2.0 * math.pi * f / SR
        growl = (math.sin(ph) * 0.65 + math.sin(ph * 2.0) * 0.35 + math.sin(ph * 3.0) * 0.2) * env_exp(t, 0.035, 0.28)
        bell = (math.sin(2.0 * math.pi * 196.0 * t) + 0.45 * math.sin(2.0 * math.pi * 412.0 * t)) * env_exp(t, 0.006, 0.32) * 0.35
        breath = noise[i] * env_exp(t, 0.04, 0.26) * 0.55
        out[i] = growl + bell + breath
    return soft_limit(out)


def synth_player_hurt() -> List[float]:
    dur = 0.24
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 122), 200, 1800)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        f = 185.0 * math.exp(-t * 14.0) + 65.0
        ph += 2.0 * math.pi * f / SR
        thud = math.sin(ph) * env_exp(t, 0.002, 0.075)
        scrape = noise[i] * env_exp(t, 0.002, 0.05) * 0.6
        out[i] = thud * 0.85 + scrape
    return soft_limit(out)


def synth_enemy_ko() -> List[float]:
    dur = 0.36
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 123), 180, 1900)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        f = 140.0 * math.exp(-t * 9.0) + 46.0
        ph += 2.0 * math.pi * f / SR
        drop = math.sin(ph) * env_exp(t, 0.003, 0.12)
        clatter = noise[i] * env_exp(max(0.0, t - 0.05), 0.005, 0.08) * 0.55 if t >= 0.05 else 0.0
        out[i] = drop * 0.8 + clatter
    return soft_limit(out)


def synth_ui_click() -> List[float]:
    dur = 0.065
    n = int(dur * SR)
    noise = bandpass(make_noise(n, 124), 1200, 5000)
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        pip = math.sin(2.0 * math.pi * 920.0 * t) * env_exp(t, 0.001, 0.015) * 0.55
        tick = noise[i] * env_exp(t, 0.001, 0.01) * 0.4
        out[i] = pip + tick
    return soft_limit(out, 0.72)


CUES: dict[str, Callable[[], List[float]]] = {
    "slash_light": synth_slash_light,
    "slash_heavy": synth_slash_heavy,
    "impact_flesh": synth_impact_flesh,
    "impact_heavy": synth_impact_heavy,
    "impact_armor": synth_impact_armor,
    "block_clang": synth_block_clang,
    "guard_break": synth_guard_break,
    "dodge_whoosh": synth_dodge_whoosh,
    "bow_twang": synth_bow_twang,
    "arrow_hit": synth_arrow_hit,
    "firebolt_cast": synth_firebolt_cast,
    "firebolt_boom": synth_firebolt_boom,
    "spell_nova": synth_spell_nova,
    "footstep_stone": synth_footstep_stone,
    "chest_open": synth_chest_open,
    "loot_equip": synth_loot_equip,
    "potion_drink": synth_potion_drink,
    "tear_channel": synth_tear_channel,
    "tear_open": synth_tear_open,
    "extract_success": synth_extract_success,
    "boss_roar": synth_boss_roar,
    "player_hurt": synth_player_hurt,
    "enemy_ko": synth_enemy_ko,
    "ui_click": synth_ui_click,
}


def write_wav(path: str, samples: List[float]) -> None:
    with wave.open(path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        pcm = struct.pack(f"<{len(samples)}h", *(int(clamp(s) * 32767) for s in samples))
        wf.writeframes(pcm)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    total_bytes = 0
    with tempfile.TemporaryDirectory() as tmp:
        for name, fn in CUES.items():
            samples = fn()
            wav_path = os.path.join(tmp, f"{name}.wav")
            ogg_path = OUT_DIR / f"{name}.ogg"
            write_wav(wav_path, samples)
            subprocess.run(
                [
                    FFMPEG,
                    "-y",
                    "-loglevel",
                    "error",
                    "-i",
                    wav_path,
                    "-c:a",
                    "libvorbis",
                    "-q:a",
                    "3",
                    str(ogg_path),
                ],
                check=True,
            )
            sz = ogg_path.stat().st_size
            total_bytes += sz
            print(f"  generated {ogg_path.name:22s} ({sz:6d} bytes)")

    print(f"Generated {len(CUES)} Ogg Vorbis cues -> {OUT_DIR} (total {total_bytes / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
