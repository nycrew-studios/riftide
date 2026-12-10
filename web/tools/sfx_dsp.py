"""DSP toolkit for the Riftide combat SFX generator (tools/generate_combat_sfx.py).

All vectorised numpy and deliberately gentle: no waveshaping (tanh / clipping)
anywhere, raised-cosine attacks of at least 3 ms, exponential releases, Gaussian
band-passed noise with a moving centre frequency for every whoosh, harmonic
partials on D minor pentatonic for every tonal layer.
"""

from __future__ import annotations

import math
import zlib
from typing import Sequence

import numpy as np

SR = 44100
SEED = 20261209
TAU = 2.0 * math.pi

# D minor pentatonic (equal temperament, A4 = 440 Hz).
D2, F2, G2, A2, C3 = 73.42, 87.31, 98.00, 110.00, 130.81
D3, F3, G3, A3, C4 = 146.83, 174.61, 196.00, 220.00, 261.63
D4, F4, G4, A4, C5 = 293.66, 349.23, 392.00, 440.00, 523.25
D5, F5, G5, A5, C6 = 587.33, 698.46, 783.99, 880.00, 1046.50
D6 = 1174.66


def rng_for(name: str, salt: int = 0) -> np.random.Generator:
    """Deterministic generator per cue name / layer."""
    return np.random.default_rng([SEED, zlib.crc32(name.encode("ascii")), salt])


def tgrid(dur: float) -> np.ndarray:
    return np.arange(int(round(dur * SR))) / SR


def env_ar(t: np.ndarray, t0: float, attack: float, decay: float) -> np.ndarray:
    """Raised-cosine attack (>= 3 ms) starting at t0, then exponential decay."""
    attack = max(0.003, attack)
    x = t - t0
    a = np.clip(x / attack, 0.0, 1.0)
    a = 0.5 - 0.5 * np.cos(math.pi * a)
    d = np.exp(-np.maximum(x - attack, 0.0) / max(1e-4, decay))
    return np.where(x < 0.0, 0.0, a * d)


def env_hump(t: np.ndarray, centre: float, up: float, down: float) -> np.ndarray:
    """Asymmetric Gaussian bump: `up` / `down` are the rise / fall sigmas (s)."""
    x = t - centre
    w = np.where(x < 0.0, up, down)
    return np.exp(-0.5 * (x / w) ** 2)


def env_swell(t: np.ndarray, t0: float, t1: float, release: float) -> np.ndarray:
    """Slow raised-cosine swell from t0 to t1, exponential release afterwards."""
    a = np.clip((t - t0) / max(1e-4, t1 - t0), 0.0, 1.0)
    a = 0.5 - 0.5 * np.cos(math.pi * a)
    return a * np.exp(-np.maximum(t - t1, 0.0) / max(1e-4, release))


def glide(t: np.ndarray, points: Sequence[tuple[float, float]]) -> np.ndarray:
    """Smooth log-frequency curve through (time, Hz) points (10 ms smoothing)."""
    ts = np.array([p[0] for p in points], dtype=float)
    fs = np.log(np.array([p[1] for p in points], dtype=float))
    f = np.interp(t, ts, fs)
    k = int(0.010 * SR) | 1
    pad = np.concatenate([np.full(k // 2, f[0]), f, np.full(k // 2, f[-1])])
    f = np.convolve(pad, np.hanning(k + 2)[1:-1] / np.hanning(k + 2)[1:-1].sum(), mode="valid")
    return np.exp(f)


def tone(t: np.ndarray, freq) -> np.ndarray:
    """Sine with a constant or time-varying frequency (phase-continuous)."""
    f = np.broadcast_to(np.asarray(freq, dtype=float), t.shape)
    return np.sin(TAU * np.cumsum(f) / SR)


def band_noise(t: np.ndarray, fc, bw, rng: np.random.Generator) -> np.ndarray:
    """Unit-RMS noise with a Gaussian spectrum centred on fc(t), 2-sigma width bw(t).

    Complex low-pass Gaussian noise is time-warped (so its bandwidth follows
    bw(t)) and heterodyned up to fc(t). The result has smooth spectral skirts
    and no energy far from the moving centre - the "air" of every whoosh.
    fc = 0 gives plain low-passed noise.
    """
    n = len(t)
    fc = np.broadcast_to(np.asarray(fc, dtype=float), (n,))
    bw = np.maximum(20.0, np.broadcast_to(np.asarray(bw, dtype=float), (n,)))
    ref_bw = 400.0
    warp = np.cumsum(bw / ref_bw)
    length = int(warp[-1]) + 16
    white = rng.standard_normal(length) + 1j * rng.standard_normal(length)
    freqs = np.fft.fftfreq(length, 1.0 / SR)
    base = np.fft.ifft(np.fft.fft(white) * np.exp(-0.5 * (freqs / (ref_bw / 2.0)) ** 2))
    base /= math.sqrt(float(np.mean(np.abs(base) ** 2)) / 2.0) + 1e-12
    grid = np.arange(length)
    re = np.interp(warp, grid, base.real)
    im = np.interp(warp, grid, base.imag)
    phase = TAU * np.cumsum(fc) / SR
    out = re * np.cos(phase) - im * np.sin(phase)
    return out / (math.sqrt(float(np.mean(out**2))) + 1e-12)


def air(t, rng, points, width=0.9):
    """Whoosh air: band noise following a frequency glide, bandwidth = width * fc."""
    fc = glide(t, points)
    return band_noise(t, fc, width * fc, rng)


def bell(t, t0, f0, tau, partials=((1.0, 1.0, 1.0), (2.0, 0.30, 0.55), (3.0, 0.10, 0.32)), detune_cents=4.0, attack=0.005):
    """Soft glassy bell / kalimba pluck: harmonic partials (ratio, amp, tau scale),
    each doubled by a slightly detuned copy for warmth. Partials above 6 kHz are skipped."""
    x = np.maximum(t - t0, 0.0)
    out = np.zeros_like(t)
    det = 2.0 ** (detune_cents / 1200.0)
    for ratio, amp, tau_scale in partials:
        f = f0 * ratio
        if f > 6000.0:
            continue
        e = env_ar(t, t0, attack, tau * tau_scale)
        out += amp * e * (np.sin(TAU * f * x) + 0.45 * np.sin(TAU * f * det * x + 1.3))
    return out / 1.45


def pluck(t, t0, f0, tau, rolloff=1.4, partial_count=14, attack=0.004):
    """Soft plucked gut string: harmonic series, amplitude 1/k^rolloff, upper
    partials decaying faster (so the note mellows as it rings)."""
    x = np.maximum(t - t0, 0.0)
    out = np.zeros_like(t)
    for k in range(1, partial_count + 1):
        f = f0 * k * math.sqrt(1.0 + 0.00012 * k * k)
        if f > 5200.0:
            break
        e = env_ar(t, t0, attack, tau / (1.0 + 0.55 * (k - 1)))
        out += e * np.sin(TAU * f * x + 1.7 * k * k) / (k**rolloff)
    return out


def thump(t, t0, f_start, f_end, tau, attack=0.004, drop=0.03):
    """Rounded low body hit: sine whose pitch settles from f_start to f_end."""
    x = np.maximum(t - t0, 0.0)
    f = f_end + (f_start - f_end) * np.exp(-x / drop)
    phase = TAU * np.cumsum(np.where(t >= t0, f, 0.0)) / SR
    return np.sin(phase) * env_ar(t, t0, attack, tau)


def grains(t, rng, count, t_lo, t_hi, f_lo, f_hi, width=0.5, dur_lo=0.008, dur_hi=0.020):
    """Sparse soft band-noise grains (leaf rustle, grit, debris)."""
    out = np.zeros_like(t)
    for _ in range(count):
        centre = rng.uniform(t_lo, t_hi)
        dur = rng.uniform(dur_lo, dur_hi)
        fc = math.exp(rng.uniform(math.log(f_lo), math.log(f_hi)))
        i0 = max(0, int((centre - dur / 2) * SR))
        i1 = min(len(t), i0 + int(dur * SR))
        if i1 - i0 < 16:
            continue
        seg = band_noise(t[i0:i1], fc, width * fc, rng)
        out[i0:i1] += seg * np.hanning(i1 - i0) * rng.uniform(0.4, 1.0)
    return out


def creak(t, rng, t0, t1, f0, f1, rate0=24.0, rate1=46.0):
    """Wooden bow-draw creak: narrow low band noise with an accelerating stick-slip pulse."""
    span = max(1e-3, t1 - t0)
    u = np.clip((t - t0) / span, 0.0, 1.0)
    fc = f0 * (f1 / f0) ** u
    rate = rate0 + (rate1 - rate0) * u
    slip = 0.5 + 0.5 * np.sin(TAU * np.cumsum(rate) / SR)
    env = np.sin(math.pi * u) ** 1.5 * (0.35 + 0.65 * slip**2)
    return band_noise(t, fc, 70.0, rng) * env


_ROOM_IR: np.ndarray | None = None


def room_ir() -> np.ndarray:
    """Shared small-room impulse: three early reflections + 45 ms diffuse tail."""
    global _ROOM_IR
    if _ROOM_IR is None:
        n = int(0.15 * SR)
        tt = np.arange(n) / SR
        rng = np.random.default_rng([SEED, 7])
        tail = rng.standard_normal(n) * np.exp(-tt / 0.045) * (tt > 0.006)
        freqs = np.fft.rfftfreq(n, 1.0 / SR)
        shape = (1.0 / np.sqrt(1.0 + (freqs / 2600.0) ** 4)) * ((freqs / 220.0) ** 2 / np.sqrt(1.0 + (freqs / 220.0) ** 4))
        tail = np.fft.irfft(np.fft.rfft(tail) * shape, n=n)
        for delay, gain in ((0.009, 0.55), (0.017, 0.38), (0.026, 0.26)):
            tail[int(delay * SR)] += gain * 6.0
        tail *= np.exp(-tt / 0.06)
        _ROOM_IR = tail / math.sqrt(float(np.sum(tail**2)))
    return _ROOM_IR


def master(sig: np.ndarray, lp_hz: float = 6500.0, wet: float = 0.10, fade_in: float = 0.004, fade_out: float = 0.045) -> np.ndarray:
    """Shared glue: room -> 60 Hz HP + gentle LP (zero-phase) -> master fades."""
    n = len(sig)
    if wet > 0.0:
        sig = sig + wet * np.convolve(sig, room_ir())[:n]
    pad = int(0.05 * SR)
    padded = np.concatenate([np.zeros(pad), sig, np.zeros(pad)])
    freqs = np.fft.rfftfreq(len(padded), 1.0 / SR)
    hp = (freqs / 60.0) ** 2 / np.sqrt(1.0 + (freqs / 60.0) ** 4)
    lp = 1.0 / np.sqrt(1.0 + (freqs / lp_hz) ** 4)
    guard = 1.0 / np.sqrt(1.0 + (freqs / 9500.0) ** 12)
    sig = np.fft.irfft(np.fft.rfft(padded) * hp * lp * guard, n=len(padded))[pad : pad + n]
    fi = max(int(0.003 * SR), int(fade_in * SR))
    fo = min(int(fade_out * SR), n // 2)
    sig = sig.copy()
    sig[:fi] *= 0.5 - 0.5 * np.cos(math.pi * np.arange(fi) / fi)
    sig[n - fo :] *= 0.5 + 0.5 * np.cos(math.pi * np.arange(fo) / fo)
    return sig


def db(x: float) -> float:
    return 20.0 * math.log10(max(x, 1e-12))


def lookahead_limit(sig: np.ndarray, ceiling: float, window_s: float = 0.010) -> np.ndarray:
    """Transparent peak control: a smooth gain envelope (min-filter + Hann
    smoothing), never a waveshaper. The 10 ms window spans a half cycle down to
    50 Hz, so low thumps are turned down as a whole instead of being reshaped
    within the cycle. Guarantees |out| <= ceiling."""
    w = int(window_s * SR) | 1
    need = np.minimum(1.0, ceiling / np.maximum(np.abs(sig), 1e-9))
    if float(need.min()) >= 1.0:
        return sig
    half = w // 2
    padded = np.concatenate([np.ones(half), need, np.ones(half)])
    windows = np.lib.stride_tricks.sliding_window_view(padded, w)
    floor = windows.min(axis=1)
    kernel = np.hanning(w + 2)[1:-1]
    kernel /= kernel.sum()
    padded = np.concatenate([np.full(half, floor[0]), floor, np.full(half, floor[-1])])
    gain = np.convolve(padded, kernel, mode="valid")
    return sig * np.minimum(gain, need)


def crest_db(sig: np.ndarray) -> float:
    return db(float(np.max(np.abs(sig)))) - db(math.sqrt(float(np.mean(sig**2))))


def loudness_normalise(sig: np.ndarray, rms_db: float, ceiling_db: float) -> np.ndarray:
    """Scale to an RMS level; shave peaks with the look-ahead gain envelope only
    when the cue's crest factor does not fit under the ceiling."""
    ceiling = 10.0 ** (ceiling_db / 20.0)
    want = 10.0 ** (rms_db / 20.0)
    out = sig
    for _ in range(8):
        out = out * (want / (math.sqrt(float(np.mean(out**2))) + 1e-12))
        if float(np.max(np.abs(out))) <= ceiling * 1.0005:
            break
        out = lookahead_limit(out, ceiling)
    return lookahead_limit(out, ceiling)
