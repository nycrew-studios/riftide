#!/usr/bin/env python3
"""Riftide combat SFX palette generator (soft / warm / rounded, Death's Door-like).

Regenerates every combat cue in ``web/public/sfx`` as mono 44.1 kHz Ogg Vorbis:
per-class light-chain steps, heavies, dashes, Q/E/R skills, enemy swings, the
generic legacy swings and the whole hit / impact family (43 cues).

Not generated here (still produced by tools/generate_sfx.py and trimmed at
runtime in src/feedback/sfxMix.ts): ui_click, chest_open, loot_equip,
potion_drink, tear_channel, tear_open, extract_success, boss_roar.

Usage (PowerShell)::

    $env:FFMPEG_BIN = "C:\\path\\to\\ffmpeg.exe"
    cd web; python tools/generate_combat_sfx.py            # generate + verify all
    python tools/generate_combat_sfx.py --only cast_1,cast_2   # subset
    python tools/generate_combat_sfx.py --measure public/sfx   # measure only

Sound-design rules enforced here (the generator exits non-zero if a rule fails):

* No waveshaping anywhere (no tanh / hard clip). Peaks are controlled by a
  look-ahead gain envelope only when a cue's crest factor needs it.
* Every layer has a raised-cosine attack of >= 3 ms and an exponential release;
  the whole cue gets a master fade in / out, so files start and end at zero.
* Whooshes are Gaussian band-passed noise whose centre frequency moves over
  time (heterodyned low-pass noise) - never raw white noise.
* Master chain: 60 Hz high-pass, gentle 12 dB/oct low-pass (<= 6.5 kHz), one
  shared short room impulse so every cue sits in the same small space.
* Tonal material uses D minor pentatonic (D F G A C) only; partials are
  harmonic (octaves / fifths) with a few cents of detune for warmth.
* Loudness is normalised by RMS, not peak, and is verified on the DECODED .ogg:

      category   RMS target   peak ceiling   duration
      light      -24 dBFS     -9 dBFS        0.18 - 0.32 s
      heavy      -22 dBFS     -7 dBFS        0.30 - 0.55 s   (heavies, dashes)
      skill      -20 dBFS     -6 dBFS        <= 1.10 s
      impact     -21 dBFS     -5 dBFS        <= 0.45 s
      foley      -28 dBFS     -12 dBFS       <= 0.15 s       (footstep)

Everything is deterministic: each layer draws from a generator seeded by the
cue name, and ffmpeg runs with bitexact flags.

Layout: ``sfx_dsp.py`` is the DSP toolkit (band noise, bells, plucks, room,
master chain, normaliser); ``combat_sfx_cues.py`` holds one small synth function
per cue plus the cue table; this file encodes, measures and verifies.
"""

from __future__ import annotations

import argparse
import math
import os
import re
import subprocess
import sys
import tempfile
import time
import wave
from dataclasses import dataclass

import numpy as np

from combat_sfx_cues import CUES, Cue
from sfx_dsp import SR, crest_db, db, loudness_normalise, master

SFX_DIR = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "public", "sfx"))


# ---------------------------------------------------------------------------
# Loudness targets
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Target:
    rms_db: float
    peak_db: float
    min_dur: float
    max_dur: float


TARGETS = {
    "light": Target(-24.0, -9.0, 0.18, 0.32),
    "heavy": Target(-22.0, -7.0, 0.30, 0.55),
    "skill": Target(-20.0, -6.0, 0.30, 1.10),
    "impact": Target(-21.0, -5.0, 0.08, 0.45),
    "foley": Target(-28.0, -12.0, 0.05, 0.15),
}
RMS_TOLERANCE_DB = 1.0
MAX_HF_FRACTION = 0.02  # energy above 8 kHz
MAX_RUMBLE_FRACTION = 0.10  # energy below 60 Hz
MAX_EDGE_AMPLITUDE = 0.002  # first / last decoded samples (no clicks)
LEAD_PAD_S = 0.002  # digital silence before the fade-in (room for codec pre-echo)
TAIL_PAD_S = 0.012  # digital silence appended after the fade-out


# ---------------------------------------------------------------------------
# Encode / decode / measure
# ---------------------------------------------------------------------------


def ffmpeg_bin() -> str:
    return os.environ.get("FFMPEG_BIN", "ffmpeg")


def encode_ogg(sig: np.ndarray, out_path: str) -> None:
    pcm = np.clip(np.round(sig * 32767.0), -32767, 32767).astype("<i2")
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
        wav_path = tf.name
    try:
        with wave.open(wav_path, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(SR)
            wf.writeframes(pcm.tobytes())
        subprocess.run(
            [
                ffmpeg_bin(), "-y", "-loglevel", "error", "-i", wav_path,
                "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact",
                "-c:a", "libvorbis", "-q:a", "5", "-ar", str(SR), "-ac", "1", out_path,
            ],
            check=True,
        )
    finally:
        if os.path.exists(wav_path):
            os.remove(wav_path)


def install(tmp_path: str, out_path: str) -> None:
    """Move a finished .ogg into place. Skips the write when the bytes are unchanged and
    retries briefly if another process (dev server, virus scanner) holds the file."""
    with open(tmp_path, "rb") as f:
        new_bytes = f.read()
    if os.path.exists(out_path):
        with open(out_path, "rb") as f:
            if f.read() == new_bytes:
                os.remove(tmp_path)
                return
    for attempt in range(20):
        try:
            os.replace(tmp_path, out_path)
            return
        except OSError:
            if attempt == 19:
                raise
            time.sleep(0.25)


def decode_audio(path: str) -> tuple[np.ndarray, int]:
    """Decode any audio file with ffmpeg -> (float32 array [frames, channels], sample rate)."""
    probe = subprocess.run([ffmpeg_bin(), "-hide_banner", "-i", path], capture_output=True, text=True, errors="replace")
    m = re.search(r"Audio: \w+.*?, (\d+) Hz, (mono|stereo)", probe.stderr)
    if not m:
        raise RuntimeError(f"cannot probe {path}: {probe.stderr[-400:]}")
    rate = int(m.group(1))
    channels = 1 if m.group(2) == "mono" else 2
    raw = subprocess.run(
        [ffmpeg_bin(), "-loglevel", "error", "-i", path, "-f", "f32le", "-acodec", "pcm_f32le", "-"],
        capture_output=True,
        check=True,
    ).stdout
    data = np.frombuffer(raw, dtype="<f4").astype(np.float64)
    return data.reshape(-1, channels), rate


def measure(path: str) -> dict:
    """Duration, peak / RMS (dBFS, all channels), spectral centroid and band energy shares."""
    data, rate = decode_audio(path)
    mono = data.mean(axis=1)
    power = np.abs(np.fft.rfft(mono)) ** 2
    freqs = np.fft.rfftfreq(len(mono), 1.0 / rate)
    total = float(power.sum()) + 1e-30
    edge = 3  # the very first / last decoded samples must sit at (near) zero
    return {
        "name": os.path.splitext(os.path.basename(path))[0],
        "dur": len(mono) / rate,
        "peak_db": db(float(np.max(np.abs(data)))),
        "rms_db": db(math.sqrt(float(np.mean(data**2)))),
        "centroid": float((freqs * power).sum() / total),
        "hf": float(power[freqs >= 8000.0].sum() / total),
        "rumble": float(power[freqs < 60.0].sum() / total),
        "edge": float(max(np.max(np.abs(data[:edge])), np.max(np.abs(data[-edge:])))),
        "channels": data.shape[1],
        "bytes": os.path.getsize(path),
    }


def print_table(rows: list[dict], extra: dict[str, dict] | None = None) -> None:
    """Columns: decoded duration, peak / RMS dBFS, spectral centroid, energy share above
    8 kHz and below 60 Hz, channels, file size, and (when generating) the pre-limiter
    crest factor plus how many dB of crest the look-ahead gain envelope removed."""
    print(f"{'cue':22s} {'cat':7s} {'dur s':>6s} {'peak dB':>8s} {'rms dB':>7s} {'centroid':>9s} {'>8k %':>7s} {'<60 %':>6s} {'ch':>2s} {'bytes':>6s} {'crest':>6s} {'GR dB':>6s}")
    for r in rows:
        x = (extra or {}).get(r["name"], {})
        crest = f"{x['crest']:6.1f}" if "crest" in x else f"{'-':>6s}"
        gr = f"{x['gr']:6.2f}" if "gr" in x else f"{'-':>6s}"
        print(
            f"{r['name']:22s} {x.get('category', '-'):7s} {r['dur']:6.3f} {r['peak_db']:8.2f} {r['rms_db']:7.2f} "
            f"{r['centroid']:9.0f} {100.0 * r['hf']:7.3f} {100.0 * r['rumble']:6.2f} {r['channels']:2d} {r['bytes']:6d} {crest} {gr}"
        )


def check(cue: Cue, m: dict) -> list[str]:
    tgt = TARGETS[cue.category]
    problems = []
    if not (tgt.min_dur - 0.02 <= m["dur"] <= tgt.max_dur + 0.02):
        problems.append(f"duration {m['dur']:.3f}s outside {tgt.min_dur}-{tgt.max_dur}s")
    if m["peak_db"] > tgt.peak_db:
        problems.append(f"peak {m['peak_db']:.2f} dBFS above {tgt.peak_db}")
    if abs(m["rms_db"] - tgt.rms_db) > RMS_TOLERANCE_DB:
        problems.append(f"rms {m['rms_db']:.2f} dBFS not within {RMS_TOLERANCE_DB} dB of {tgt.rms_db}")
    if m["hf"] > MAX_HF_FRACTION:
        problems.append(f"{100 * m['hf']:.2f}% of energy above 8 kHz")
    if m["rumble"] > MAX_RUMBLE_FRACTION:
        problems.append(f"{100 * m['rumble']:.1f}% of energy below 60 Hz")
    if m["edge"] > MAX_EDGE_AMPLITUDE:
        problems.append(f"edge sample {m['edge']:.4f} (click risk)")
    return problems


def build(cue: Cue, out_dir: str) -> tuple[dict, dict, list[str]]:
    """Synthesise, master, normalise, encode, then re-measure the DECODED .ogg and
    nudge RMS gain / limiter ceiling until the decoded file is in range."""
    tgt = TARGETS[cue.category]
    dry = master(cue.synth(cue.name), lp_hz=cue.lp_hz, wet=cue.wet, fade_out=cue.fade_out)
    # Silent guard bands: the codec smears a little pre-echo before fast onsets and
    # may trim the last few milliseconds.
    dry = np.concatenate([np.zeros(int(LEAD_PAD_S * SR)), dry, np.zeros(int(TAIL_PAD_S * SR))])
    out_path = os.path.join(out_dir, f"{cue.name}.ogg")
    tmp_path = os.path.join(tempfile.gettempdir(), f"riftide_sfx_{os.getpid()}_{cue.name}.ogg")
    rms_db = tgt.rms_db
    ceiling_db = tgt.peak_db - 0.8  # headroom for Vorbis overshoot
    m: dict = {}
    sig = dry
    for _ in range(6):
        sig = loudness_normalise(dry, rms_db, ceiling_db)
        encode_ogg(sig, tmp_path)
        m = measure(tmp_path)
        rms_err = m["rms_db"] - tgt.rms_db
        over = m["peak_db"] - (tgt.peak_db - 0.15)
        if abs(rms_err) <= 0.25 and over <= 0.0:
            break
        if over > 0.0:
            ceiling_db -= over + 0.1
        rms_db -= rms_err
    install(tmp_path, out_path)
    m["name"] = cue.name
    info = {"category": cue.category, "crest": crest_db(dry), "gr": max(0.0, crest_db(dry) - crest_db(sig))}
    return m, info, check(cue, m)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--only", default="", help="comma-separated cue names to (re)generate")
    ap.add_argument("--out", default=SFX_DIR, help="output directory (default web/public/sfx)")
    ap.add_argument("--measure", default="", help="only measure every .ogg in this directory and exit")
    args = ap.parse_args()

    if args.measure:
        files = sorted(f for f in os.listdir(args.measure) if f.endswith(".ogg"))
        cats = {c.name: {"category": c.category} for c in CUES}
        print_table([measure(os.path.join(args.measure, f)) for f in files], cats)
        return 0

    wanted = {s.strip() for s in args.only.split(",") if s.strip()}
    unknown = wanted - {c.name for c in CUES}
    if unknown:
        print(f"unknown cue(s): {sorted(unknown)}", file=sys.stderr)
        return 2
    os.makedirs(args.out, exist_ok=True)
    rows, extra, failures = [], {}, []
    for cue in CUES:
        if wanted and cue.name not in wanted:
            continue
        m, info, problems = build(cue, args.out)
        rows.append(m)
        extra[cue.name] = info
        for p in problems:
            failures.append(f"{cue.name}: {p}")
    print_table(rows, extra)
    print(f"\n{len(rows)} cues written to {args.out} ({sum(r['bytes'] for r in rows) / 1024.0:.1f} KB)")
    if failures:
        print("\nRULE VIOLATIONS:", file=sys.stderr)
        for f in failures:
            print(f"  - {f}", file=sys.stderr)
        return 1
    print("All cues within loudness / duration / spectrum / click limits.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
