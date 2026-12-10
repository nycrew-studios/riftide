"""Synthesize studio-quality layered Ogg Vorbis combat skill SFX for the 3 Base Heroes.

Creates 10 dedicated .ogg skill & heavy attack sound cues in web/public/sfx/:
  Knight (Sword & Shield / Swordmaster):
    - knight_heavy_cleave.ogg  (deep metallic whoosh + resonant steel cleave ring)
    - knight_leap_slam.ogg     (airborne wind rush + sub-bass seismic shockwave slam + stone crumble)
    - knight_whirlwind.ogg     (triple-pulse spinning steel vortex whooshes + harmonic blade hum)
  Ranger:
    - ranger_pierce_shot.ogg   (high-tension taut bowstring draw snap + supersonic whistling wind-lance)
    - ranger_wind_leap.ogg     (crisp aerodynamic gale gust + agile foliage flutter vault)
    - ranger_barrage.ogg       (rapid 3-arrow rhythmic bowstring volley + emerald wind shimmer)
  Mage:
    - mage_arcane_lance.ogg    (crystalline arcane charge chirp + piercing plasma beam zip)
    - mage_starfall.ogg        (celestial shimmering chime cascade + deep meteor bass impact)
    - mage_astral_step.ogg     (ethereal phase-shift spectral shimmer + reverse-envelope blink pop)
    - mage_sanctuary_nova.ogg  (harmonic choir-bell swell + explosive radiant arcane shockwave)

Uses pure numpy DSP (biquad filters, FM bells, Karplus-Strong plucks, shaped noise bursts,
sub-bass pitch envelopes, stereo widening & soft limiting) encoded via ffmpeg libvorbis.
"""

from __future__ import annotations

import math
import os
import subprocess
import tempfile
import wave

import numpy as np

SR = 44100
SFX_DIR = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "public", "sfx"))
RNG = np.random.default_rng(20261209)


def env_ad(t: np.ndarray, a: float, d: float) -> np.ndarray:
    e = np.where(t < a, t / max(1e-5, a), np.exp(-(t - a) / max(1e-5, d)))
    return np.clip(e, 0.0, 1.0)


def bandpass_fft(sig: np.ndarray, f_lo: float, f_hi: float) -> np.ndarray:
    spec = np.fft.rfft(sig)
    freqs = np.fft.rfftfreq(len(sig), 1.0 / SR)
    mask = np.exp(-0.5 * ((freqs - 0.5 * (f_lo + f_hi)) / max(30.0, 0.45 * (f_hi - f_lo))) ** 2)
    mask = np.where((freqs >= f_lo * 0.5) & (freqs <= f_hi * 1.8), mask, 0.0)
    return np.fft.irfft(spec * mask, n=len(sig))


def lowpass_fft(sig: np.ndarray, cutoff: float) -> np.ndarray:
    spec = np.fft.rfft(sig)
    freqs = np.fft.rfftfreq(len(sig), 1.0 / SR)
    mask = 1.0 / (1.0 + (freqs / max(20.0, cutoff)) ** 4)
    return np.fft.irfft(spec * mask, n=len(sig))


def highpass_fft(sig: np.ndarray, cutoff: float) -> np.ndarray:
    spec = np.fft.rfft(sig)
    freqs = np.fft.rfftfreq(len(sig), 1.0 / SR)
    mask = 1.0 / (1.0 + (max(20.0, cutoff) / np.maximum(1.0, freqs)) ** 4)
    return np.fft.irfft(spec * mask, n=len(sig))


def sweep_sine(t: np.ndarray, f0: float, f1: float, exp_curve: bool = True) -> np.ndarray:
    dur = float(t[-1]) if len(t) > 1 else 1.0
    u = t / max(1e-5, dur)
    if exp_curve and f0 > 0 and f1 > 0:
        f = f0 * (f1 / f0) ** u
    else:
        f = f0 + (f1 - f0) * u
    phase = 2.0 * math.pi * np.cumsum(f) / SR
    return np.sin(phase)


def soft_limit(sig: np.ndarray, peak: float = 0.92) -> np.ndarray:
    m = float(np.max(np.abs(sig)))
    if m > 1e-6:
        sig = sig / m
    sig = np.tanh(sig * 1.45) / math.tanh(1.45)
    return (sig * peak).astype(np.float32)


def write_ogg(name: str, mono_or_stereo: np.ndarray) -> None:
    os.makedirs(SFX_DIR, exist_ok=True)
    out_ogg = os.path.join(SFX_DIR, f"{name}.ogg")
    sig = soft_limit(mono_or_stereo)
    if sig.ndim == 1:
        # Subtle stereo width via short decorrelated 4ms delay
        d = int(0.004 * SR)
        r = np.roll(sig, d) * 0.96
        r[:d] = 0.0
        stereo = np.stack([sig, r], axis=1)
    else:
        stereo = sig
    # Fade edges cleanly
    fade = min(int(0.015 * SR), len(stereo) // 4)
    if fade > 1:
        stereo[-fade:] *= np.linspace(1.0, 0.0, fade)[:, None]

    pcm = np.clip(stereo * 32767.0, -32767, 32767).astype(np.int16)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
        wav_path = tf.name
    try:
        with wave.open(wav_path, "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(SR)
            wf.writeframes(pcm.tobytes())
        ffmpeg_bin = os.environ.get("FFMPEG_BIN", "ffmpeg")
        subprocess.run(
            [ffmpeg_bin, "-y", "-loglevel", "error", "-i", wav_path, "-c:a", "libvorbis", "-q:a", "4", out_ogg],
            check=True,
        )
    finally:
        if os.path.exists(wav_path):
            os.remove(wav_path)
    kb = os.path.getsize(out_ogg) / 1024.0
    print(f"[OK] {name}.ogg ({kb:.1f} KB)")


def synth_knight_heavy_cleave() -> np.ndarray:
    dur = 0.62
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    noise = RNG.standard_normal(len(t))
    whoosh = bandpass_fft(noise, 260, 1900) * env_ad(t, 0.09, 0.14) * 0.9
    sub = sweep_sine(t, 175, 48) * env_ad(t, 0.04, 0.18) * 1.15
    # Resonant steel blade ring
    ring = (
        np.sin(2 * math.pi * 680 * t + 1.8 * np.sin(2 * math.pi * 195 * t))
        + 0.5 * np.sin(2 * math.pi * 1490 * t)
    ) * env_ad(np.maximum(0, t - 0.06), 0.008, 0.22) * (t >= 0.06) * 0.48
    return whoosh + sub + ring


def synth_knight_leap_slam() -> np.ndarray:
    dur = 0.85
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    noise = RNG.standard_normal(len(t))
    # Pre-impact air rush (0..0.24s)
    rush = bandpass_fft(noise, 400, 2600) * np.exp(-((t - 0.14) / 0.08) ** 2) * 0.55
    # Seismic impact at t=0.22s
    ti = np.maximum(0.0, t - 0.22)
    mask = (t >= 0.22).astype(np.float32)
    sub = sweep_sine(ti, 140, 32) * env_ad(ti, 0.006, 0.26) * mask * 1.45
    crack = highpass_fft(noise, 900) * env_ad(ti, 0.003, 0.06) * mask * 0.85
    rubble = lowpass_fft(noise, 420) * env_ad(ti, 0.015, 0.28) * mask * 0.95
    metallic = np.sin(2 * math.pi * 410 * ti + 2.4 * np.sin(2 * math.pi * 128 * ti)) * env_ad(ti, 0.005, 0.20) * mask * 0.35
    return rush + sub + crack + rubble + metallic


def synth_knight_whirlwind() -> np.ndarray:
    dur = 1.05
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    noise = RNG.standard_normal(len(t))
    # 3 spinning blade whooshes
    pulses = np.zeros_like(t)
    for center, f_lo, f_hi in [(0.18, 320, 2200), (0.48, 380, 2600), (0.78, 300, 2100)]:
        env = np.exp(-((t - center) / 0.11) ** 2)
        pulses += bandpass_fft(noise, f_lo, f_hi) * env * 0.85
        pulses += np.sin(2 * math.pi * (520 + 240 * env) * t) * env * 0.22
    sub_spin = np.sin(2 * math.pi * (95 + 35 * np.sin(2 * math.pi * 3.2 * t)) * t) * env_ad(t, 0.06, 0.55) * 0.55
    return pulses + sub_spin


def synth_ranger_pierce_shot() -> np.ndarray:
    dur = 0.65
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    noise = RNG.standard_normal(len(t))
    # Taut bowstring harmonic pluck + supersonic piercing air-lance
    twang = (
        np.sin(2 * math.pi * 235 * t + 1.2 * np.sin(2 * math.pi * 470 * t))
        + 0.45 * np.sin(2 * math.pi * 705 * t)
    ) * env_ad(t, 0.004, 0.14) * 0.85
    zip_s = sweep_sine(t, 2800, 620) * env_ad(t, 0.015, 0.24) * 0.65
    air = bandpass_fft(noise, 1400, 5600) * env_ad(t, 0.012, 0.22) * 0.85
    punch = sweep_sine(t, 190, 58) * env_ad(t, 0.004, 0.08) * 0.70
    return twang + zip_s + air + punch


def synth_ranger_wind_leap() -> np.ndarray:
    dur = 0.62
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    noise = RNG.standard_normal(len(t))
    # Swirling aerodynamic upward gust + crisp leaf shimmer
    gust = bandpass_fft(noise, 500, 3200) * env_ad(t, 0.06, 0.20) * 0.95
    whistle = sweep_sine(t, 640, 1480) * np.exp(-((t - 0.16) / 0.11) ** 2) * 0.32
    flutter = highpass_fft(noise, 3400) * (0.5 + 0.5 * np.sin(2 * math.pi * 24 * t)) * env_ad(t, 0.04, 0.18) * 0.35
    return gust + whistle + flutter


def synth_ranger_barrage() -> np.ndarray:
    dur = 0.95
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    noise = RNG.standard_normal(len(t))
    out = np.zeros_like(t)
    for idx, start in enumerate([0.02, 0.24, 0.46]):
        ti = np.maximum(0.0, t - start)
        m = (t >= start).astype(np.float32)
        pitch = 1.0 + idx * 0.12
        twang = np.sin(2 * math.pi * 250 * pitch * ti) * env_ad(ti, 0.003, 0.09) * m * 0.65
        zip_a = bandpass_fft(noise, 1200 * pitch, 4800) * env_ad(ti, 0.008, 0.14) * m * 0.75
        chime = np.sin(2 * math.pi * 1320 * pitch * ti) * env_ad(ti, 0.005, 0.16) * m * 0.22
        out += twang + zip_a + chime
    return out


def synth_mage_arcane_lance() -> np.ndarray:
    dur = 0.60
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    noise = RNG.standard_normal(len(t))
    # Crystalline chime + piercing cyan energy beam
    beam = (
        sweep_sine(t, 1650, 420) * 0.65
        + sweep_sine(t, 3300, 980) * 0.30
    ) * env_ad(t, 0.012, 0.22)
    chime = (np.sin(2 * math.pi * 1760 * t) + 0.5 * np.sin(2 * math.pi * 2637 * t)) * env_ad(t, 0.005, 0.26) * 0.35
    sizzle = bandpass_fft(noise, 2200, 7500) * env_ad(t, 0.010, 0.18) * 0.45
    sub = sweep_sine(t, 160, 52) * env_ad(t, 0.005, 0.14) * 0.70
    return beam + chime + sizzle + sub


def synth_mage_starfall() -> np.ndarray:
    dur = 0.95
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    noise = RNG.standard_normal(len(t))
    # Celestial descending star chimes (0..0.32s) -> meteor boom at 0.28s
    star = (
        sweep_sine(t, 2900, 780) * np.exp(-((t - 0.14) / 0.11) ** 2) * 0.48
        + np.sin(2 * math.pi * 2093 * t) * np.exp(-((t - 0.08) / 0.08) ** 2) * 0.30
        + np.sin(2 * math.pi * 1568 * t) * np.exp(-((t - 0.18) / 0.09) ** 2) * 0.30
    )
    ti = np.maximum(0.0, t - 0.28)
    m = (t >= 0.28).astype(np.float32)
    boom = sweep_sine(ti, 155, 34) * env_ad(ti, 0.008, 0.30) * m * 1.35
    sparkle = bandpass_fft(noise, 1800, 6500) * env_ad(ti, 0.012, 0.32) * m * 0.65
    chord = (
        np.sin(2 * math.pi * 523.25 * ti)
        + 0.7 * np.sin(2 * math.pi * 783.99 * ti)
        + 0.5 * np.sin(2 * math.pi * 1046.5 * ti)
    ) * env_ad(ti, 0.015, 0.36) * m * 0.28
    return star + boom + sparkle + chord


def synth_mage_astral_step() -> np.ndarray:
    dur = 0.58
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    noise = RNG.standard_normal(len(t))
    # Reverse-shimmer phase vanish -> crisp crystalline re-appear chime
    whoosh = bandpass_fft(noise, 1200, 6200) * np.exp(-((t - 0.16) / 0.08) ** 2) * 0.65
    warp = sweep_sine(t, 380, 1850) * np.exp(-((t - 0.15) / 0.09) ** 2) * 0.55
    ti = np.maximum(0.0, t - 0.18)
    m = (t >= 0.18).astype(np.float32)
    pop = sweep_sine(ti, 920, 260) * env_ad(ti, 0.004, 0.09) * m * 0.75
    shimmer = (
        np.sin(2 * math.pi * 1318.5 * ti) + 0.6 * np.sin(2 * math.pi * 1975.5 * ti)
    ) * env_ad(ti, 0.008, 0.24) * m * 0.38
    return whoosh + warp + pop + shimmer


def synth_mage_sanctuary_nova() -> np.ndarray:
    dur = 1.10
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    noise = RNG.standard_normal(len(t))
    # Radiant harmonic swell (0..0.28s) -> massive arcane shockwave bloom
    swell = (
        np.sin(2 * math.pi * 440 * t)
        + 0.7 * np.sin(2 * math.pi * 659.25 * t)
        + 0.5 * np.sin(2 * math.pi * 880 * t)
    ) * np.exp(-((t - 0.22) / 0.12) ** 2) * 0.36
    ti = np.maximum(0.0, t - 0.26)
    m = (t >= 0.26).astype(np.float32)
    sub = sweep_sine(ti, 180, 36) * env_ad(ti, 0.008, 0.38) * m * 1.4
    nova_chord = (
        np.sin(2 * math.pi * 587.33 * ti)
        + 0.75 * np.sin(2 * math.pi * 880.0 * ti)
        + 0.6 * np.sin(2 * math.pi * 1174.66 * ti)
        + 0.45 * np.sin(2 * math.pi * 1760.0 * ti)
    ) * env_ad(ti, 0.012, 0.48) * m * 0.32
    air = bandpass_fft(noise, 900, 5800) * env_ad(ti, 0.010, 0.34) * m * 0.72
    return swell + sub + nova_chord + air


def main() -> None:
    cues = [
        ("knight_heavy_cleave", synth_knight_heavy_cleave()),
        ("knight_leap_slam", synth_knight_leap_slam()),
        ("knight_whirlwind", synth_knight_whirlwind()),
        ("ranger_pierce_shot", synth_ranger_pierce_shot()),
        ("ranger_wind_leap", synth_ranger_wind_leap()),
        ("ranger_barrage", synth_ranger_barrage()),
        ("mage_arcane_lance", synth_mage_arcane_lance()),
        ("mage_starfall", synth_mage_starfall()),
        ("mage_astral_step", synth_mage_astral_step()),
        ("mage_sanctuary_nova", synth_mage_sanctuary_nova()),
    ]
    for name, wav in cues:
        write_ogg(name, wav)


if __name__ == "__main__":
    main()
