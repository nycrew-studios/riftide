#!/usr/bin/env python3
"""
Cohesive dark-fantasy procedural foley & combat SFX generator for Riftide.
Synthesizes warm, punchy 16-bit PCM WAVs with shared subterranean stone-chamber
early reflections, RBJ biquad filtering, pink noise, and Karplus-Strong physical
modeling, then encodes compact Ogg Vorbis assets in web/public/sfx/*.ogg.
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

# Shared D Dorian / D minor palette (Hz) for harmonic cohesion across all tonal cues
D2, A2 = 73.42, 110.00
D3, F3, A3 = 146.83, 174.61, 220.00
C4, D4, E4, F4, A4 = 261.63, 293.66, 329.63, 349.23, 440.00


def clamp(v: float, lo: float = -1.0, hi: float = 1.0) -> float:
    return lo if v < lo else hi if v > hi else v


def norm_peak(samples: List[float], target: float = 1.0) -> List[float]:
    peak = max((abs(s) for s in samples), default=0.0)
    if peak < 1e-7:
        return samples
    scale = target / peak
    return [s * scale for s in samples]


def env_exp(t: float, attack: float, decay: float) -> float:
    if t < 0.0:
        return 0.0
    if t < attack:
        return t / max(1e-5, attack)
    return math.exp(-(t - attack) / max(1e-5, decay))


def make_pink_noise(n: int, seed: int) -> List[float]:
    """Paul Kellet 7-stage IIR pink noise (-3 dB/octave), peak-normalized."""
    rng = random.Random(seed)
    b0 = b1 = b2 = b3 = b4 = b5 = b6 = 0.0
    out = [0.0] * n
    for i in range(n):
        w = rng.uniform(-1.0, 1.0)
        b0 = 0.99886 * b0 + w * 0.0555179
        b1 = 0.99332 * b1 + w * 0.0750759
        b2 = 0.96900 * b2 + w * 0.1538520
        b3 = 0.86650 * b3 + w * 0.3104856
        b4 = 0.55000 * b4 + w * 0.5329522
        b5 = -0.7616 * b5 - w * 0.0168980
        out[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362
        b6 = w * 0.115926
    return norm_peak(out, 1.0)


def make_crackle(n: int, seed: int, density: float = 0.0025, decay_ms: float = 2.4) -> List[float]:
    """Sparse organic micro-impulses for fire embers, stone grit, and leather creaks."""
    rng = random.Random(seed)
    out = [0.0] * n
    decay_k = math.exp(-1.0 / max(1.0, decay_ms * 0.001 * SR))
    state = 0.0
    for i in range(n):
        if rng.random() < density:
            state += rng.choice((-1.0, 1.0)) * (0.35 + 0.65 * rng.random())
        out[i] = state
        state *= decay_k
    return norm_peak(out, 1.0)


def _apply_biquad(samples: List[float], b0: float, b1: float, b2: float, a1: float, a2: float) -> List[float]:
    out = [0.0] * len(samples)
    z1 = 0.0
    z2 = 0.0
    for i, x in enumerate(samples):
        y = b0 * x + z1
        z1 = b1 * x - a1 * y + z2
        z2 = b2 * x - a2 * y
        out[i] = y
    return out


def biquad_lowpass(samples: List[float], cutoff_hz: float, q: float = 0.707) -> List[float]:
    fc = clamp(cutoff_hz, 20.0, SR * 0.45)
    w0 = 2.0 * math.pi * fc / SR
    cw, sw = math.cos(w0), math.sin(w0)
    alpha = sw / (2.0 * max(0.1, q))
    a0 = 1.0 + alpha
    return _apply_biquad(
        samples,
        (1.0 - cw) * 0.5 / a0,
        (1.0 - cw) / a0,
        (1.0 - cw) * 0.5 / a0,
        (-2.0 * cw) / a0,
        (1.0 - alpha) / a0,
    )


def biquad_highpass(samples: List[float], cutoff_hz: float, q: float = 0.707) -> List[float]:
    fc = clamp(cutoff_hz, 15.0, SR * 0.45)
    w0 = 2.0 * math.pi * fc / SR
    cw, sw = math.cos(w0), math.sin(w0)
    alpha = sw / (2.0 * max(0.1, q))
    a0 = 1.0 + alpha
    return _apply_biquad(
        samples,
        (1.0 + cw) * 0.5 / a0,
        -(1.0 + cw) / a0,
        (1.0 + cw) * 0.5 / a0,
        (-2.0 * cw) / a0,
        (1.0 - alpha) / a0,
    )


def biquad_bandpass(samples: List[float], center_hz: float, q: float = 1.2) -> List[float]:
    """Constant-0dB-peak-gain RBJ bandpass biquad."""
    fc = clamp(center_hz, 25.0, SR * 0.45)
    w0 = 2.0 * math.pi * fc / SR
    cw, sw = math.cos(w0), math.sin(w0)
    alpha = sw / (2.0 * max(0.15, q))
    a0 = 1.0 + alpha
    return _apply_biquad(samples, alpha / a0, 0.0, -alpha / a0, (-2.0 * cw) / a0, (1.0 - alpha) / a0)


def bp_pink(n: int, seed: int, center_hz: float, q: float = 1.1) -> List[float]:
    """Bandpassed pink noise normalized to unit peak so mix ratios stay predictable."""
    return norm_peak(biquad_bandpass(make_pink_noise(n, seed), center_hz, q), 1.0)


def swept_bandpass(samples: List[float], freq_fn: Callable[[float], float], q: float = 1.4) -> List[float]:
    """Time-varying RBJ bandpass filter for organic air whips, whooshes, and flame swells."""
    n = len(samples)
    out = [0.0] * n
    z1 = z2 = 0.0
    b0 = b2 = a1 = a2 = 0.0
    q_eff = max(0.2, q)
    inv_n = 1.0 / max(1, n - 1)
    for i, x in enumerate(samples):
        if (i & 3) == 0:
            fc = clamp(freq_fn(i * inv_n), 30.0, SR * 0.42)
            w0 = 2.0 * math.pi * fc / SR
            cw, sw = math.cos(w0), math.sin(w0)
            alpha = sw / (2.0 * q_eff)
            inv_a0 = 1.0 / (1.0 + alpha)
            b0 = alpha * inv_a0
            b2 = -b0
            a1 = (-2.0 * cw) * inv_a0
            a2 = (1.0 - alpha) * inv_a0
        y = b0 * x + z1
        z1 = -a1 * y + z2
        z2 = b2 * x - a2 * y
        out[i] = y
    return norm_peak(out, 1.0)


def swept_lowpass(samples: List[float], freq_fn: Callable[[float], float], q: float = 0.75) -> List[float]:
    """Time-varying RBJ lowpass filter for flame blooms and resonant swells."""
    n = len(samples)
    out = [0.0] * n
    z1 = z2 = 0.0
    b0 = b1 = b2 = a1 = a2 = 0.0
    q_eff = max(0.25, q)
    inv_n = 1.0 / max(1, n - 1)
    for i, x in enumerate(samples):
        if (i & 3) == 0:
            fc = clamp(freq_fn(i * inv_n), 40.0, SR * 0.42)
            w0 = 2.0 * math.pi * fc / SR
            cw, sw = math.cos(w0), math.sin(w0)
            alpha = sw / (2.0 * q_eff)
            inv_a0 = 1.0 / (1.0 + alpha)
            b1 = (1.0 - cw) * inv_a0
            b0 = b2 = 0.5 * b1
            a1 = (-2.0 * cw) * inv_a0
            a2 = (1.0 - alpha) * inv_a0
        y = b0 * x + z1
        z1 = b1 * x - a1 * y + z2
        z2 = b2 * x - a2 * y
        out[i] = y
    return norm_peak(out, 1.0)


def karplus_strong(
    n: int,
    freq_hz: float,
    seed: int,
    damping: float = 0.992,
    brightness: float = 0.42,
    excite_cutoff: float = 2800.0,
) -> List[float]:
    """Karplus-Strong plucked string / damped plate resonator, peak-normalized."""
    period = max(4, int(round(SR / max(30.0, freq_hz))))
    excite = biquad_lowpass(make_pink_noise(period + 16, seed), excite_cutoff, 0.7)
    ring = excite[8 : 8 + period]
    mean = sum(ring) / period
    ring = [v - mean for v in ring]
    out = [0.0] * n
    idx = 0
    prev = ring[-1]
    b = clamp(brightness, 0.05, 0.95)
    for i in range(n):
        cur = ring[idx]
        out[i] = cur
        filtered = damping * ((1.0 - b) * cur + b * prev)
        prev = cur
        ring[idx] = filtered
        idx += 1
        if idx >= period:
            idx = 0
    return norm_peak(out, 1.0)


def add_at(dst: List[float], src: List[float], offset_sec: float, gain: float = 1.0) -> None:
    start = int(offset_sec * SR)
    n_dst = len(dst)
    for i, s in enumerate(src):
        j = start + i
        if 0 <= j < n_dst:
            dst[j] += s * gain


def stone_chamber_reverb(samples: List[float], wet: float = 0.15) -> List[float]:
    """Shared subterranean stone-chamber early reflections (7ms, 16ms, 28ms)."""
    tail_pad = int(0.036 * SR)
    n = len(samples) + tail_pad
    dry = samples + [0.0] * tail_pad
    taps = (
        (int(0.007 * SR), 0.56),
        (int(0.016 * SR), 0.37),
        (int(0.028 * SR), 0.23),
    )
    ref = [0.0] * n
    for delay, amp in taps:
        for i in range(delay, n):
            ref[i] += dry[i - delay] * amp
    ref = biquad_lowpass(ref, 2800.0, 0.707)
    dry_mix = 1.0 - 0.35 * wet
    return [dry[i] * dry_mix + ref[i] * wet for i in range(n)]


def master_dungeon(
    samples: List[float],
    gain: float = 0.85,
    wet: float = 0.15,
    lpf_hz: float = 6500.0,
    drive: float = 1.32,
) -> List[float]:
    """Shared Riftide acoustic glue: DC cut -> stone reflections -> 6.5kHz warm roll-off -> analog soft clip."""
    sig = biquad_highpass(samples, 28.0, 0.707)
    sig = stone_chamber_reverb(sig, wet=wet)
    sig = biquad_lowpass(sig, lpf_hz, 0.707)

    n = len(sig)
    fade_in = min(int(0.0006 * SR), max(1, n // 32))
    fade_out = min(int(0.010 * SR), max(1, n // 6))
    for i in range(fade_in):
        sig[i] *= i / fade_in
    for i in range(n - fade_out, n):
        sig[i] *= (n - 1 - i) / fade_out

    peak = max((abs(s) for s in sig), default=1e-6)
    norm = gain / max(peak, 1e-6)
    inv_tanh = 1.0 / math.tanh(drive)
    return [clamp(math.tanh(s * norm * drive) * inv_tanh * 0.94, -0.95, 0.95) for s in sig]


# ---------------------------------------------------------------------------
# 24 Cohesive Dark-Fantasy Foley & Combat Cues
# ---------------------------------------------------------------------------


def synth_slash_light() -> List[float]:
    dur = 0.15
    n = int(dur * SR)
    whip = swept_bandpass(
        make_pink_noise(n, 101),
        lambda u: 380.0 + 1070.0 * (math.sin(math.pi * min(1.0, u / 0.88)) ** 1.15)
        if u < 0.42
        else 520.0 + 930.0 * math.exp(-(u - 0.42) * 4.5),
        q=1.7,
    )
    edge = bp_pink(n, 201, 2800.0, 1.5)
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        u = t / dur
        body_e = (math.sin(math.pi * u) ** 1.35) * math.exp(-u * 0.85)
        edge_e = env_exp(t - 0.026, 0.004, 0.014) if t >= 0.026 else 0.0
        out[i] = whip[i] * body_e * 0.95 + edge[i] * edge_e * 0.22
    return master_dungeon(out, gain=0.70, wet=0.14)


def synth_slash_heavy() -> List[float]:
    dur = 0.24
    n = int(dur * SR)
    cleave = swept_bandpass(
        make_pink_noise(n, 102),
        lambda u: 160.0 + 520.0 * (math.sin(math.pi * u) ** 1.15)
        if u < 0.45
        else 220.0 + 460.0 * math.exp(-(u - 0.45) * 4.2),
        q=1.35,
    )
    rush = swept_bandpass(
        make_pink_noise(n, 202),
        lambda u: 440.0 + 760.0 * math.sin(math.pi * u),
        q=1.25,
    )
    air_lo = norm_peak(biquad_lowpass(make_pink_noise(n, 302), 200.0, 0.8), 1.0)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        u = t / dur
        e = (math.sin(math.pi * u) ** 1.15) * (1.0 - 0.25 * u)
        ph += 2.0 * math.pi * (88.0 * math.exp(-t * 16.0) + 46.0) / SR
        thump = math.sin(ph) * env_exp(t - 0.032, 0.014, 0.040) * 0.24
        out[i] = cleave[i] * e * 0.95 + rush[i] * e * 0.42 + air_lo[i] * e * 0.36 + thump
    return master_dungeon(out, gain=0.78, wet=0.16)


def synth_impact_flesh() -> List[float]:
    dur = 0.13
    n = int(dur * SR)
    crack = bp_pink(n, 104, 1550.0, 0.85)
    wet_n = bp_pink(n, 204, 580.0, 0.95)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        ph += 2.0 * math.pi * (48.0 + 67.0 * math.exp(-t / 0.010)) / SR
        thud = math.tanh(math.sin(ph) * 1.45) * env_exp(t, 0.001, 0.022) * 0.68
        snap = crack[i] * env_exp(t, 0.0005, 0.0075) * 0.95
        tail = wet_n[i] * (env_exp(t, 0.002, 0.028) + 0.55 * env_exp(t - 0.013, 0.002, 0.022)) * 0.62
        out[i] = thud + snap + tail
    return master_dungeon(out, gain=0.90, wet=0.14, drive=1.55)


def synth_impact_heavy() -> List[float]:
    dur = 0.24
    n = int(dur * SR)
    crack = bp_pink(n, 105, 1850.0, 0.8)
    crunch = bp_pink(n, 205, 580.0, 0.85)
    out = [0.0] * n
    ph = ph_bite = 0.0
    for i in range(n):
        t = i / SR
        ph += 2.0 * math.pi * (38.0 + 67.0 * math.exp(-t / 0.018)) / SR
        ph_bite += 2.0 * math.pi * (120.0 + 250.0 * math.exp(-t / 0.008)) / SR
        sub = math.tanh(math.sin(ph) * 1.5) * env_exp(t, 0.0015, 0.064) * 0.72
        bite = math.sin(ph_bite) * env_exp(t, 0.0008, 0.015) * 0.34
        snap = crack[i] * env_exp(t, 0.0006, 0.011) * 0.95
        body = crunch[i] * (env_exp(t, 0.002, 0.055) + 0.65 * env_exp(t - 0.018, 0.003, 0.045)) * 0.78
        out[i] = sub + bite + snap + body
    return master_dungeon(out, gain=0.91, wet=0.16, drive=1.5)


def synth_impact_armor() -> List[float]:
    dur = 0.18
    n = int(dur * SR)
    ks1 = karplus_strong(n, D4, 106, damping=0.945, brightness=0.38, excite_cutoff=1500.0)
    ks2 = karplus_strong(n, 455.0, 206, damping=0.935, brightness=0.36, excite_cutoff=1500.0)
    clack = bp_pink(n, 306, 1450.0, 1.05)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        ph += 2.0 * math.pi * (62.0 + 78.0 * math.exp(-t / 0.012)) / SR
        thud = math.sin(ph) * env_exp(t, 0.001, 0.026) * 0.52
        plate = (ks1[i] * 0.68 + ks2[i] * 0.52) * env_exp(t, 0.001, 0.068)
        out[i] = thud + plate + clack[i] * env_exp(t, 0.0005, 0.010) * 0.72
    return master_dungeon(out, gain=0.84, wet=0.15, lpf_hz=4800.0)


def synth_block_clang() -> List[float]:
    dur = 0.24
    n = int(dur * SR)
    spark = bp_pink(n, 107, 2900.0, 1.15)
    grip_n = bp_pink(n, 207, 360.0, 1.3)
    modes = ((310.0, 0.78, 13.5), (585.0, 0.74, 19.5), (940.0, 0.56, 28.0), (1410.0, 0.28, 44.0))
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        ph += 2.0 * math.pi * (58.0 + 68.0 * math.exp(-t / 0.013)) / SR
        grip = math.sin(ph) * env_exp(t, 0.001, 0.022) * 0.36 + grip_n[i] * env_exp(t, 0.001, 0.024) * 0.38
        iron = sum(amp * math.sin(2.0 * math.pi * fr * t) * math.exp(-t * dec) for fr, amp, dec in modes) * 0.55
        out[i] = iron + grip + spark[i] * env_exp(t, 0.0004, 0.0065) * 0.88
    return master_dungeon(out, gain=0.86, wet=0.16, lpf_hz=5200.0)


def synth_guard_break() -> List[float]:
    dur = 0.36
    n = int(dur * SR)
    snap_n = bp_pink(n, 108, 1450.0, 0.85)
    wood_n = bp_pink(n, 208, 420.0, 1.2)
    out = [0.0] * n
    ph = ph_g1 = ph_g2 = 0.0
    for i in range(n):
        t = i / SR
        u = t / dur
        ph += 2.0 * math.pi * (36.0 + 74.0 * math.exp(-t / 0.026)) / SR
        ph_g1 += 2.0 * math.pi * (295.0 - 110.0 * (u ** 0.7)) / SR
        ph_g2 += 2.0 * math.pi * (465.0 - 155.0 * (u ** 0.7)) / SR
        boom = math.tanh(math.sin(ph) * 1.45) * env_exp(t, 0.002, 0.11) * 0.70
        crack = snap_n[i] * (env_exp(t, 0.0008, 0.018) + 0.82 * env_exp(t - 0.022, 0.001, 0.028)) * 0.92
        wood = wood_n[i] * env_exp(t, 0.002, 0.068) * 0.72
        groan = (math.sin(ph_g1) * 0.55 + math.sin(ph_g2) * 0.36) * env_exp(t - 0.012, 0.015, 0.145) * 0.48
        out[i] = boom + crack + wood + groan
    return master_dungeon(out, gain=0.90, wet=0.18, lpf_hz=4800.0, drive=1.45)


def synth_dodge_whoosh() -> List[float]:
    dur = 0.16
    n = int(dur * SR)
    cloak = swept_bandpass(
        make_pink_noise(n, 109),
        lambda u: 240.0 + 660.0 * math.sin(math.pi * u) if u < 0.5 else 280.0 + 620.0 * math.exp(-(u - 0.5) * 4.0),
        q=1.25,
    )
    rustle = bp_pink(n, 209, 1250.0, 1.3)
    out = [0.0] * n
    for i in range(n):
        u = i / max(1, n - 1)
        e = math.sin(math.pi * u) ** 1.35
        out[i] = cloak[i] * e * 0.95 + rustle[i] * e * 0.22
    return master_dungeon(out, gain=0.60, wet=0.13, lpf_hz=4600.0)


def synth_bow_twang() -> List[float]:
    dur = 0.18
    n = int(dur * SR)
    string = karplus_strong(n, D3, 110, damping=0.955, brightness=0.42, excite_cutoff=1850.0)
    wood_n = bp_pink(n, 210, 580.0, 1.35)
    zip_n = swept_bandpass(
        make_pink_noise(n, 310),
        lambda u: 1100.0 + 1700.0 * math.sin(math.pi * min(1.0, u * 1.4)),
        q=1.55,
    )
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        ph += 2.0 * math.pi * (95.0 + 95.0 * math.exp(-t / 0.008)) / SR
        pluck = string[i] * env_exp(t, 0.001, 0.056) * 0.88
        riser = math.sin(ph) * env_exp(t, 0.001, 0.013) * 0.36 + wood_n[i] * env_exp(t, 0.001, 0.015) * 0.54
        air_zip = zip_n[i] * env_exp(t - 0.012, 0.004, 0.036) * 0.48 if t >= 0.012 else 0.0
        out[i] = pluck + riser + air_zip
    return master_dungeon(out, gain=0.78, wet=0.14)


def synth_arrow_hit() -> List[float]:
    dur = 0.11
    n = int(dur * SR)
    snap = bp_pink(n, 111, 2000.0, 0.95)
    wood = bp_pink(n, 211, 520.0, 1.35)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        ph += 2.0 * math.pi * (65.0 + 115.0 * math.exp(-t / 0.009)) / SR
        thud = math.sin(ph) * env_exp(t, 0.0008, 0.016) * 0.56
        dry_snap = snap[i] * env_exp(t, 0.0005, 0.0055) * 0.98
        shaft = wood[i] * env_exp(t, 0.001, 0.019) * 0.62
        out[i] = thud + dry_snap + shaft
    return master_dungeon(out, gain=0.86, wet=0.12, drive=1.5)


def synth_firebolt_cast() -> List[float]:
    dur = 0.20
    n = int(dur * SR)
    whoosh = swept_bandpass(
        make_pink_noise(n, 112),
        lambda u: 220.0 + 880.0 * (math.sin(math.pi * min(1.0, u / 0.9)) ** 0.95)
        if u < 0.55
        else 420.0 + 680.0 * math.exp(-(u - 0.55) * 4.5),
        q=1.05,
    )
    puff = norm_peak(biquad_lowpass(make_pink_noise(n, 212), 340.0, 0.75), 1.0)
    embers = norm_peak(biquad_bandpass(make_crackle(n, 312, density=0.0036, decay_ms=2.2), 2300.0, 0.95), 1.0)
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        u = t / dur
        e = (math.sin(math.pi * u) ** 0.9) * math.exp(-u * 0.65)
        out[i] = whoosh[i] * e * 0.95 + puff[i] * env_exp(t, 0.012, 0.055) * 0.45 + embers[i] * e * 0.42
    return master_dungeon(out, gain=0.78, wet=0.16, lpf_hz=5600.0)


def synth_firebolt_boom() -> List[float]:
    dur = 0.34
    n = int(dur * SR)
    roar = swept_lowpass(
        make_pink_noise(n, 113),
        lambda u: 320.0 + 1500.0 * math.exp(-u * 3.4),
        q=0.8,
    )
    mid_blast = bp_pink(n, 313, 620.0, 0.85)
    embers = norm_peak(biquad_bandpass(make_crackle(n, 213, density=0.0040, decay_ms=2.8), 2100.0, 0.9), 1.0)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        ph += 2.0 * math.pi * (34.0 + 56.0 * math.exp(-t / 0.025)) / SR
        sub = math.tanh(math.sin(ph) * 1.45) * env_exp(t, 0.002, 0.105) * 0.70
        flame = roar[i] * env_exp(t, 0.005, 0.13) * 0.82 + mid_blast[i] * env_exp(t, 0.003, 0.095) * 0.68
        crackle = embers[i] * env_exp(t, 0.008, 0.13) * 0.52
        out[i] = sub + flame + crackle
    return master_dungeon(out, gain=0.90, wet=0.18, lpf_hz=5200.0, drive=1.45)


def synth_spell_nova() -> List[float]:
    dur = 0.42
    n = int(dur * SR)
    burst = swept_bandpass(
        make_pink_noise(n, 115),
        lambda u: 180.0 + 920.0 * (math.sin(math.pi * u) ** 0.85) * math.exp(-u * 1.3),
        q=1.0,
    )
    wash = [0.0] * n
    for idx, freq in enumerate((D3, F3, A3, D4)):
        ks = karplus_strong(n, freq, 215 + idx, damping=0.992, brightness=0.45, excite_cutoff=1700.0)
        add_at(wash, ks, idx * 0.010, 0.30)
    wash = norm_peak(biquad_lowpass(wash, 1850.0, 0.707), 1.0)

    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        ph += 2.0 * math.pi * (38.0 + 48.0 * math.exp(-t / 0.042)) / SR
        sub = math.tanh(math.sin(ph) * 1.35) * env_exp(t, 0.016, 0.14) * 0.62
        fire = burst[i] * env_exp(t, 0.010, 0.14) * 0.88
        arcane = wash[i] * env_exp(t, 0.025, 0.19) * 0.52
        out[i] = sub + fire + arcane
    return master_dungeon(out, gain=0.86, wet=0.18, lpf_hz=5400.0)


def synth_footstep_stone() -> List[float]:
    dur = 0.085
    n = int(dur * SR)
    sole = bp_pink(n, 116, 480.0, 1.05)
    grit = norm_peak(biquad_bandpass(make_crackle(n, 216, density=0.012, decay_ms=1.8), 2100.0, 1.05), 1.0)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        ph += 2.0 * math.pi * (62.0 + 55.0 * math.exp(-t / 0.007)) / SR
        heel = math.sin(ph) * env_exp(t, 0.001, 0.012) * 0.42
        boot = sole[i] * env_exp(t, 0.001, 0.018) * 0.78
        stone = grit[i] * env_exp(t, 0.0015, 0.022) * 0.42
        out[i] = heel + boot + stone
    return master_dungeon(out, gain=0.42, wet=0.12, lpf_hz=4200.0)


def synth_chest_open() -> List[float]:
    dur = 0.32
    n = int(dur * SR)
    latch_n = bp_pink(n, 117, 1550.0, 1.15)
    wood_n = bp_pink(n, 217, 420.0, 1.25)
    chord = [0.0] * n
    for idx, (off, freq, amp) in enumerate(((0.055, D3, 0.48), (0.068, A3, 0.44), (0.082, D4, 0.38))):
        ks = karplus_strong(int((dur - off) * SR), freq, 317 + idx, damping=0.992, brightness=0.45, excite_cutoff=2100.0)
        for j in range(len(ks)):
            ks[j] *= env_exp(j / SR, 0.006, 0.14)
        add_at(chord, ks, off, amp)
    chord = norm_peak(biquad_lowpass(chord, 2300.0, 0.707), 1.0)

    out = [0.0] * n
    ph_w = 0.0
    for i in range(n):
        t = i / SR
        latch = (
            math.sin(2.0 * math.pi * 280.0 * t) * env_exp(t, 0.0008, 0.015) * 0.38
            + latch_n[i] * env_exp(t, 0.0005, 0.012) * 0.65
        )
        tw = t - 0.032
        wood = 0.0
        if tw >= 0.0:
            ph_w += 2.0 * math.pi * (72.0 + 78.0 * math.exp(-tw / 0.012)) / SR
            wood = math.sin(ph_w) * env_exp(tw, 0.002, 0.024) * 0.40 + wood_n[i] * env_exp(tw, 0.004, 0.032) * 0.45
        out[i] = latch + wood + chord[i] * 0.72
    return master_dungeon(out, gain=0.76, wet=0.16, lpf_hz=4800.0)


def synth_loot_equip() -> List[float]:
    dur = 0.24
    n = int(dur * SR)
    snap_n = bp_pink(n, 118, 1950.0, 1.2)
    bronze = [0.0] * n
    for idx, (off, freq, amp) in enumerate(((0.026, D4, 0.52), (0.070, A4, 0.48))):
        ks = karplus_strong(int((dur - off) * SR), freq, 218 + idx, damping=0.991, brightness=0.45, excite_cutoff=2300.0)
        for j in range(len(ks)):
            ks[j] *= env_exp(j / SR, 0.004, 0.11)
        add_at(bronze, ks, off, amp)
    bronze = norm_peak(biquad_lowpass(bronze, 2600.0, 0.707), 1.0)

    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        ph += 2.0 * math.pi * (80.0 + 100.0 * math.exp(-t / 0.007)) / SR
        leather = math.sin(ph) * env_exp(t, 0.0008, 0.012) * 0.36
        buckle = snap_n[i] * env_exp(t, 0.0005, 0.009) * 0.68
        out[i] = leather + buckle + bronze[i] * 0.72
    return master_dungeon(out, gain=0.74, wet=0.15, lpf_hz=5000.0)


def synth_potion_drink() -> List[float]:
    dur = 0.28
    n = int(dur * SR)
    pop_n = bp_pink(n, 119, 1050.0, 1.15)
    chime = [0.0] * n
    for idx, (off, freq, amp) in enumerate(((0.032, D4, 0.42), (0.048, F4, 0.38), (0.066, A4, 0.36))):
        ks = karplus_strong(int((dur - off) * SR), freq, 219 + idx, damping=0.993, brightness=0.46, excite_cutoff=2000.0)
        for j in range(len(ks)):
            ks[j] *= env_exp(j / SR, 0.014, 0.13)
        add_at(chime, ks, off, amp)
    chime = norm_peak(biquad_lowpass(chime, 2300.0, 0.707), 1.0)

    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        f_cork = 185.0 + 155.0 * math.sin(math.pi * min(1.0, t / 0.018)) if t < 0.018 else 140.0
        ph += 2.0 * math.pi * f_cork / SR
        cork = math.sin(ph) * env_exp(t, 0.001, 0.011) * 0.46 + pop_n[i] * env_exp(t, 0.0006, 0.006) * 0.56
        out[i] = cork + chime[i] * 0.76
    return master_dungeon(out, gain=0.72, wet=0.15, lpf_hz=4600.0)


# SPEC-0002 feel matrix: the drink's commit chime, the interrupted drink's glass clink, the regen's quiet pulse.
def synth_potion_glow() -> List[float]:
    dur = 0.62
    n = int(dur * SR)
    bell = [0.0] * n
    for idx, (off, freq, amp) in enumerate(((0.0, D4 * 2.0, 0.40), (0.045, A4 * 2.0, 0.34), (0.095, F4 * 4.0, 0.22))):
        ks = karplus_strong(int((dur - off) * SR), freq, 431 + idx, damping=0.998, brightness=0.30, excite_cutoff=2600.0)
        for j in range(len(ks)):
            ks[j] *= env_exp(j / SR, 0.022, 0.34)
        add_at(bell, ks, off, amp)
    bell = norm_peak(biquad_lowpass(bell, 3400.0, 0.707), 1.0)
    air = bp_pink(n, 433, 5200.0, 0.8)
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        out[i] = bell[i] * 0.8 + air[i] * env_exp(t, 0.06, 0.18) * 0.08
    return master_dungeon(out, gain=0.6, wet=0.28, lpf_hz=6200.0)


def synth_potion_clink() -> List[float]:
    dur = 0.2
    n = int(dur * SR)
    glass = [0.0] * n
    for idx, (off, freq, amp) in enumerate(((0.0, 2380.0, 0.5), (0.012, 3170.0, 0.36))):
        ks = karplus_strong(int((dur - off) * SR), freq, 437 + idx, damping=0.996, brightness=0.62, excite_cutoff=7000.0)
        for j in range(len(ks)):
            ks[j] *= env_exp(j / SR, 0.0008, 0.06)
        add_at(glass, ks, off, amp)
    tick = bp_pink(n, 439, 4200.0, 1.4)
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        out[i] = glass[i] + tick[i] * env_exp(t, 0.0004, 0.004) * 0.4
    return master_dungeon(norm_peak(out, 1.0), gain=0.55, wet=0.14, lpf_hz=9000.0)


def synth_regen_shimmer() -> List[float]:
    dur = 0.7
    n = int(dur * SR)
    out = [0.0] * n
    ph1 = ph2 = 0.0
    for i in range(n):
        t = i / SR
        ph1 += 2.0 * math.pi * D4 / SR
        ph2 += 2.0 * math.pi * (A4 * 1.003) / SR
        swell = math.sin(math.pi * min(1.0, t / dur)) ** 2
        trem = 0.75 + 0.25 * math.sin(2.0 * math.pi * 5.0 * t)
        out[i] = (math.sin(ph1) * 0.5 + math.sin(ph2) * 0.35) * swell * trem
    return master_dungeon(out, gain=0.32, wet=0.3, lpf_hz=3000.0)


def synth_tear_channel() -> List[float]:
    dur = 0.40
    n = int(dur * SR)
    draft = swept_bandpass(
        make_pink_noise(n, 120),
        lambda u: 190.0 + 300.0 * math.sin(math.pi * u),
        q=1.15,
    )
    hum = [0.0] * n
    for i in range(n):
        t = i / SR
        u = t / dur
        swell = (math.sin(math.pi * u) ** 1.15) * (0.82 + 0.18 * math.sin(2.0 * math.pi * 3.5 * t))
        tone = (
            math.sin(2.0 * math.pi * D2 * t) * 0.55
            + math.sin(2.0 * math.pi * A2 * t) * 0.40
            + math.sin(2.0 * math.pi * D3 * t) * 0.24
        )
        hum[i] = math.tanh(tone * 1.25) * swell
    hum = norm_peak(biquad_lowpass(hum, 480.0, 0.75), 1.0)
    out = [hum[i] * 0.76 + draft[i] * (math.sin(math.pi * (i / max(1, n - 1))) ** 1.1) * 0.42 for i in range(n)]
    return master_dungeon(out, gain=0.52, wet=0.18, lpf_hz=3600.0)


def synth_tear_open() -> List[float]:
    dur = 0.52
    n = int(dur * SR)
    whoosh = swept_bandpass(
        make_pink_noise(n, 121),
        lambda u: 170.0 + 1020.0 * (math.sin(math.pi * min(1.0, u / 0.85)) ** 0.9) * math.exp(-u * 1.4),
        q=1.05,
    )
    bells = [0.0] * n
    for idx, (off, freq, amp) in enumerate(((0.025, D3, 0.46), (0.036, F3, 0.36), (0.048, A3, 0.40), (0.060, D4, 0.34))):
        ks = karplus_strong(int((dur - off) * SR), freq, 221 + idx, damping=0.995, brightness=0.45, excite_cutoff=2100.0)
        for j in range(len(ks)):
            ks[j] *= env_exp(j / SR, 0.008, 0.24)
        add_at(bells, ks, off, amp)
    bells = norm_peak(biquad_lowpass(bells, 2400.0, 0.707), 1.0)

    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        ph += 2.0 * math.pi * (42.0 + (D2 - 42.0) * math.exp(-t / 0.12)) / SR
        sub = math.tanh(math.sin(ph) * 1.35) * env_exp(t, 0.020, 0.19) * 0.62
        out[i] = sub + whoosh[i] * env_exp(t, 0.015, 0.17) * 0.86 + bells[i] * 0.72
    return master_dungeon(out, gain=0.86, wet=0.18, lpf_hz=5000.0)


def synth_extract_success() -> List[float]:
    dur = 0.68
    n = int(dur * SR)
    arp = (
        (0.000, D2, 0.34, 0.996),
        (0.000, D3, 0.50, 0.995),
        (0.075, A3, 0.48, 0.995),
        (0.150, D4, 0.48, 0.995),
        (0.225, E4, 0.44, 0.994),
        (0.300, A4, 0.50, 0.995),
    )
    out = [0.0] * n
    for idx, (off, freq, amp, damp) in enumerate(arp):
        rem = max(64, int((dur - off) * SR))
        ks = karplus_strong(rem, freq, 122 + idx, damping=damp, brightness=0.45, excite_cutoff=2600.0)
        for j in range(rem):
            ks[j] *= env_exp(j / SR, 0.004, 0.27)
        add_at(out, ks, off, amp)
    out = biquad_lowpass(out, 3600.0, 0.707)
    return master_dungeon(out, gain=0.82, wet=0.18, lpf_hz=5200.0)


def synth_boss_roar() -> List[float]:
    dur = 0.65
    n = int(dur * SR)
    roar_n = swept_bandpass(
        make_pink_noise(n, 123),
        lambda u: 160.0 + 420.0 * math.sin(math.pi * min(1.0, u / 0.9)) * math.exp(-u * 0.85),
        q=1.1,
    )
    clapper = bp_pink(n, 223, 1250.0, 1.0)
    # Iron Greatbell tuned to D2 + dark minor-bell partials (D3, F3, C4, 352Hz iron mode)
    bell_modes = (
        (D2, 0.75, 3.8),
        (D3, 0.64, 5.0),
        (F3, 0.48, 6.6),
        (C4, 0.36, 9.0),
        (352.0, 0.22, 13.5),
    )
    out = [0.0] * n
    ph_g = 0.0
    for i in range(n):
        t = i / SR
        u = t / dur
        bell = sum(amp * math.sin(2.0 * math.pi * fr * t) * math.exp(-t * dec) for fr, amp, dec in bell_modes)
        bell *= env_exp(t, 0.003, 0.46)
        strike = clapper[i] * env_exp(t, 0.001, 0.015) * 0.65
        ph_g += 2.0 * math.pi * (86.0 - 30.0 * u) / SR
        gravel = 0.66 + 0.34 * math.sin(2.0 * math.pi * 27.0 * t)
        beast_e = env_exp(t - 0.025, 0.080, 0.26) if t >= 0.025 else 0.0
        growl = math.tanh((math.sin(ph_g) * 0.65 + math.sin(ph_g * 2.0) * 0.38) * 1.45) * beast_e * gravel * 0.45
        breath = roar_n[i] * beast_e * gravel * 0.90
        out[i] = bell * 0.56 + strike + growl + breath
    return master_dungeon(out, gain=0.92, wet=0.18, lpf_hz=4400.0, drive=1.45)


def synth_player_hurt() -> List[float]:
    dur = 0.18
    n = int(dur * SR)
    cloth = bp_pink(n, 124, 480.0, 0.9)
    grunt_n = swept_bandpass(make_pink_noise(n, 224), lambda u: 220.0 - 100.0 * u, q=2.0)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        ph += 2.0 * math.pi * (42.0 + 53.0 * math.exp(-t / 0.015)) / SR
        thud = math.tanh(math.sin(ph) * 1.45) * env_exp(t, 0.0015, 0.045) * 0.78
        crunch = cloth[i] * env_exp(t, 0.001, 0.034) * 0.80
        grunt = grunt_n[i] * env_exp(t - 0.008, 0.010, 0.055) * 0.52 if t >= 0.008 else 0.0
        out[i] = thud + crunch + grunt
    return master_dungeon(out, gain=0.86, wet=0.14, lpf_hz=3400.0, drive=1.4)


def synth_enemy_ko() -> List[float]:
    dur = 0.28
    n = int(dur * SR)
    impact_n = bp_pink(n, 125, 1150.0, 0.9)
    rattle_n = bp_pink(n, 225, 1450.0, 1.05)
    ks_drop = karplus_strong(int(0.18 * SR), 285.0, 325, damping=0.94, brightness=0.38, excite_cutoff=1500.0)
    ks_bounce = karplus_strong(int(0.12 * SR), 370.0, 425, damping=0.92, brightness=0.36, excite_cutoff=1700.0)

    out = [0.0] * n
    ph1 = ph2 = 0.0
    for i in range(n):
        t = i / SR
        ph1 += 2.0 * math.pi * (44.0 + 66.0 * math.exp(-t / 0.015)) / SR
        hit = math.tanh(math.sin(ph1) * 1.4) * env_exp(t, 0.001, 0.036) * 0.65 + impact_n[i] * env_exp(t, 0.0008, 0.012) * 0.80
        t2 = t - 0.075
        slump = 0.0
        if t2 >= 0.0:
            ph2 += 2.0 * math.pi * (56.0 + 78.0 * math.exp(-t2 / 0.014)) / SR
            slump = math.sin(ph2) * env_exp(t2, 0.002, 0.032) * 0.42 + rattle_n[i] * env_exp(t2, 0.001, 0.022) * 0.56
        t3 = t - 0.145
        bounce = rattle_n[i] * env_exp(t3, 0.001, 0.018) * 0.38 if t3 >= 0.0 else 0.0
        out[i] = hit + slump + bounce
    add_at(out, ks_drop, 0.075, 0.48)
    add_at(out, ks_bounce, 0.145, 0.34)
    return master_dungeon(out, gain=0.84, wet=0.16, lpf_hz=4800.0)


def synth_ui_click() -> List[float]:
    dur = 0.045
    n = int(dur * SR)
    detent = bp_pink(n, 126, 1550.0, 1.2)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        t = i / SR
        ph += 2.0 * math.pi * (210.0 + 110.0 * math.exp(-t / 0.005)) / SR
        knock = math.sin(ph) * env_exp(t, 0.0005, 0.007) * 0.42
        click = detent[i] * env_exp(t, 0.0004, 0.005) * 0.95
        out[i] = knock + click
    return master_dungeon(out, gain=0.52, wet=0.12, lpf_hz=4400.0)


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
    "potion_glow": synth_potion_glow,
    "potion_clink": synth_potion_clink,
    "regen_shimmer": synth_regen_shimmer,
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
