"""Cue definitions for the Riftide combat SFX generator (tools/generate_combat_sfx.py).

One small synth function per cue (its docstring is the one-line recipe) and the
CUES table that assigns each cue a loudness category and master settings.
Every synth takes the cue name (it seeds that cue's noise) and returns a mono
float signal at sfx_dsp.SR before mastering / normalisation.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable

import numpy as np

from sfx_dsp import (
    A2, A3, A4, A5, C3, C5, C6, D2, D3, D4, D5, D6, F3, F4, F5, G2, G3, G4, G5,
    TAU,
    air,
    band_noise,
    bell,
    creak,
    env_ar,
    env_hump,
    env_swell,
    glide,
    grains,
    pluck,
    rng_for,
    tgrid,
    thump,
    tone,
)

# ---------------------------------------------------------------------------
# Knight (Swordmaster, 2H longsword) - airy cuts with a breathy in-key sheen
# ---------------------------------------------------------------------------


def synth_sword_swing_1(name: str) -> np.ndarray:
    """Light 1: quick high air cut, rise-then-fall, breathy A5->D6 sheen."""
    t = tgrid(0.22)
    cut = air(t, rng_for(name, 1), [(0.0, 800), (0.07, 2300), (0.20, 1300)], 0.8) * env_hump(t, 0.075, 0.028, 0.045)
    sheen = band_noise(t, glide(t, [(0.0, A5), (0.09, D6), (0.22, D6)]), 150.0, rng_for(name, 2)) * env_hump(t, 0.072, 0.025, 0.035)
    body = band_noise(t, 260.0, 240.0, rng_for(name, 3)) * env_hump(t, 0.06, 0.03, 0.05)
    return cut + 0.30 * sheen + 0.25 * body


def synth_sword_swing_2(name: str) -> np.ndarray:
    """Light 2: lower return cut, falling contour (1.5 kHz -> 450 Hz), A4->D4 sheen, more body."""
    t = tgrid(0.26)
    cut = air(t, rng_for(name, 1), [(0.0, 1500), (0.06, 1300), (0.22, 450)], 0.8) * env_hump(t, 0.105, 0.045, 0.056)
    sheen = band_noise(t, glide(t, [(0.0, A4), (0.06, A4), (0.2, D4)]), 110.0, rng_for(name, 2)) * env_hump(t, 0.11, 0.04, 0.05)
    body = band_noise(t, 200.0, 200.0, rng_for(name, 3)) * env_hump(t, 0.10, 0.045, 0.06)
    return cut + 0.30 * sheen + 0.45 * body


def synth_sword_swing_3(name: str) -> np.ndarray:
    """Light 3 finisher: longer slow-building rising cut, A4->A5 sheen, faint D5 ring."""
    t = tgrid(0.30)
    cut = air(t, rng_for(name, 1), [(0.0, 380), (0.12, 900), (0.20, 2400), (0.29, 1500)], 0.9) * env_hump(t, 0.19, 0.075, 0.038)
    sheen = band_noise(t, glide(t, [(0.0, A4), (0.2, A5), (0.30, A5)]), 150.0, rng_for(name, 2)) * env_hump(t, 0.18, 0.06, 0.04)
    body = band_noise(t, 240.0, 240.0, rng_for(name, 3)) * env_hump(t, 0.15, 0.07, 0.06)
    ring = bell(t, 0.195, D5, 0.07)
    return cut + 0.30 * sheen + 0.40 * body + 0.16 * ring


def synth_sword_heavy(name: str) -> np.ndarray:
    """Heavy: short gather (rising narrow air + low swell), then broad low whoosh."""
    t = tgrid(0.52)
    gather = air(t, rng_for(name, 1), [(0.0, 300), (0.16, 700), (0.52, 700)], 0.5) * env_hump(t, 0.125, 0.06, 0.03)
    weight = tone(t, glide(t, [(0.0, G2), (0.16, A2), (0.52, A2)])) * env_hump(t, 0.12, 0.06, 0.035)
    sweep = air(t, rng_for(name, 2), [(0.14, 320), (0.25, 1300), (0.46, 260)], 1.1) * env_hump(t, 0.255, 0.04, 0.09)
    sub = thump(t, 0.22, 98, 64, 0.075, attack=0.012)
    return 0.45 * gather + 0.30 * weight + sweep + 0.40 * sub


def synth_knight_dash(name: str) -> np.ndarray:
    """Dash: cloth flutter whoosh + two leather creak ticks + soft boot scuff."""
    t = tgrid(0.34)
    flutter = 1.0 + 0.35 * np.sin(TAU * 26.0 * t)
    cloth = air(t, rng_for(name, 1), [(0.0, 350), (0.10, 1000), (0.30, 380)], 1.2) * env_hump(t, 0.11, 0.045, 0.085) * flutter
    leather = np.zeros_like(t)
    for i, (centre, gain) in enumerate(((0.03, 0.9), (0.20, 0.55))):
        leather += band_noise(t, 520.0, 200.0, rng_for(name, 10 + i)) * env_hump(t, centre, 0.006, 0.009) * gain
    boot = thump(t, 0.008, 125, 78, 0.03) + 0.25 * band_noise(t, 1500.0, 1200.0, rng_for(name, 3)) * env_ar(t, 0.008, 0.004, 0.03)
    return cloth + 0.45 * leather + 0.50 * boot


def synth_knight_heavy_cleave(name: str) -> np.ndarray:
    """Cleave skills: downward cut (1.7 kHz -> 280 Hz) into a low body, with a ringing D4/A4 steel hum."""
    t = tgrid(0.62)
    ring_in = bell(t, 0.0, A4, 0.10, partials=((1.0, 1.0, 1.0), (2.0, 0.3, 0.5)), attack=0.03)
    sweep = air(t, rng_for(name, 2), [(0.04, 1700), (0.18, 1100), (0.42, 280)], 0.9) * env_hump(t, 0.19, 0.07, 0.10)
    hum = bell(t, 0.20, D4, 0.24, partials=((1.0, 1.0, 1.0), (1.5, 0.6, 0.85), (2.0, 0.35, 0.6), (3.0, 0.1, 0.35)), attack=0.012)
    sub = thump(t, 0.22, 104, 62, 0.09, attack=0.01)
    return 0.14 * ring_in + sweep + 0.50 * hum + 0.45 * sub


def synth_knight_leap_slam(name: str) -> np.ndarray:
    """Q (gap_closer): rising surge whoosh, then a rounded landing thump + soft debris."""
    t = tgrid(0.80)
    surge = air(t, rng_for(name, 1), [(0.0, 400), (0.26, 1700), (0.34, 900)], 0.9) * env_hump(t, 0.20, 0.10, 0.035)
    hit = thump(t, 0.28, 124, 62, 0.12, attack=0.008, drop=0.04)
    debris = band_noise(t, 420.0, 700.0, rng_for(name, 2)) * env_ar(t, 0.28, 0.010, 0.18)
    stone = bell(t, 0.285, D3, 0.16, partials=((1.0, 1.0, 1.0), (2.0, 0.35, 0.6)), attack=0.008)
    grit = grains(t, rng_for(name, 3), 9, 0.32, 0.60, 700, 1800, width=0.6)
    return 1.0 * surge + 0.45 * hit + 0.60 * debris + 0.24 * stone + 0.14 * grit


def synth_knight_judgement(name: str) -> np.ndarray:
    """E (zzz_sw_judgement): open-fifth swell, downward cut, earth slam with a low D toll."""
    t = tgrid(0.78)
    swell = (tone(t, D4) + 0.7 * tone(t, A4) + 0.4 * tone(t, D4 * 1.003)) * env_swell(t, 0.0, 0.19, 0.05)
    cut = air(t, rng_for(name, 1), [(0.06, 1500), (0.26, 350), (0.78, 350)], 1.0) * env_hump(t, 0.175, 0.05, 0.04)
    slam = thump(t, 0.24, 108, 60, 0.13, attack=0.008, drop=0.045)
    toll = bell(t, 0.245, D3, 0.34, partials=((1.0, 1.0, 1.0), (1.5, 0.45, 0.8), (2.0, 0.5, 0.7), (3.0, 0.14, 0.4)), attack=0.014)
    debris = band_noise(t, 380.0, 600.0, rng_for(name, 2)) * env_ar(t, 0.24, 0.010, 0.16)
    return 0.26 * swell + 0.85 * cut + 0.42 * slam + 0.50 * toll + 0.50 * debris


def synth_knight_whirlwind(name: str) -> np.ndarray:
    """R (spinning_attack): three revolving whooshes climbing in pitch over a low D3 hum."""
    t = tgrid(1.02)
    out = np.zeros_like(t)
    for i, (centre, top, gain) in enumerate(((0.15, 1500, 0.9), (0.42, 1700, 1.0), (0.69, 1900, 0.85))):
        pts = [(centre - 0.13, 450), (centre, top), (centre + 0.15, 420)]
        out += air(t, rng_for(name, i), pts, 1.0) * env_hump(t, centre, 0.06, 0.10) * gain
        edge = glide(t, [(centre - 0.12, G5), (centre, A5), (centre + 0.12, G5)])
        out += 0.20 * band_noise(t, edge, 120.0, rng_for(name, 20 + i)) * env_hump(t, centre, 0.045, 0.06)
    hum = band_noise(t, D3, 30.0, rng_for(name, 9)) * env_hump(t, 0.40, 0.22, 0.26)
    return out + 0.40 * hum


# ---------------------------------------------------------------------------
# Ranger (bow) - soft gut-string plucks, woody thup, a breath of arrow air
# ---------------------------------------------------------------------------


def _bow_release(t, name, salt, t0, note, tau, rolloff, air_pts, air_gain, air_tau, thup=(180, 118)):
    string = pluck(t, t0, note, tau, rolloff=rolloff)
    wood = thump(t, t0, thup[0], thup[1], 0.022, attack=0.003, drop=0.015)
    arrow = air(t, rng_for(name, salt), air_pts, 0.7) * env_ar(t, t0 + 0.012, 0.012, air_tau)
    return string + 0.50 * wood + air_gain * arrow


def synth_bow_shot_1(name: str) -> np.ndarray:
    """Bow light 1: D3 pluck, rising-then-settling arrow air."""
    t = tgrid(0.24)
    return _bow_release(t, name, 1, 0.0, D3, 0.055, 1.4, [(0.0, 1100), (0.06, 2600), (0.2, 1500)], 0.42, 0.05)


def synth_bow_shot_2(name: str) -> np.ndarray:
    """Bow light 2: F3 pluck, rounder and woodier, with a later falling air tail."""
    t = tgrid(0.26)
    base = _bow_release(t, name, 1, 0.0, F3, 0.068, 1.7, [(0.0, 2600), (0.08, 2300), (0.24, 1000)], 0.0, 0.055, thup=(150, 100))
    tail = air(t, rng_for(name, 2), [(0.0, 2600), (0.08, 2300), (0.24, 1000)], 0.6) * env_hump(t, 0.085, 0.03, 0.05)
    return base + 0.25 * thump(t, 0.0, 150, 100, 0.03, attack=0.004) + 0.40 * tail


def synth_bow_shot_3(name: str) -> np.ndarray:
    """Bow light 3: G3 pluck under more tension (brighter, octave ghost), faster air."""
    t = tgrid(0.28)
    base = _bow_release(t, name, 1, 0.0, G3, 0.05, 1.25, [(0.0, 1700), (0.05, 3400), (0.24, 1900)], 0.48, 0.06, thup=(196, 130))
    return base + 0.20 * pluck(t, 0.004, G4, 0.04, rolloff=1.8)


def synth_bow_power_shot(name: str) -> np.ndarray:
    """Heavy: bow-draw creak with rising tension, then a deep A2 release and bigger air."""
    t = tgrid(0.52)
    draw = creak(t, rng_for(name, 1), 0.0, 0.21, 230, 340)
    tension = tone(t, glide(t, [(0.0, A2), (0.2, A2 * 1.06), (0.52, A2 * 1.06)])) * env_hump(t, 0.15, 0.07, 0.025)
    release = _bow_release(t, name, 2, 0.215, A2, 0.11, 1.3, [(0.2, 900), (0.3, 2400), (0.5, 1000)], 0.55, 0.09, thup=(150, 90))
    octave = pluck(t, 0.215, A3, 0.07, rolloff=1.7)
    return 0.50 * draw + 0.16 * tension + release + 0.25 * octave


def synth_ranger_dash(name: str) -> np.ndarray:
    """Dash: light high airy step with leaf-rustle grains, almost no low end."""
    t = tgrid(0.30)
    breeze = air(t, rng_for(name, 1), [(0.0, 1000), (0.09, 2700), (0.27, 1300)], 1.0) * env_hump(t, 0.10, 0.04, 0.07)
    leaves = grains(t, rng_for(name, 2), 11, 0.03, 0.24, 2200, 4200, width=0.45)
    body = band_noise(t, 420.0, 300.0, rng_for(name, 3)) * env_hump(t, 0.09, 0.04, 0.06)
    return breeze + 0.34 * leaves + 0.20 * body


def synth_ranger_pierce_shot(name: str) -> np.ndarray:
    """Q (zz_bow_pierce): quick draw, firm D3+A3 pluck, focused falling air-lance."""
    t = tgrid(0.62)
    draw = creak(t, rng_for(name, 1), 0.0, 0.095, 260, 360, 30.0, 52.0)
    string = pluck(t, 0.10, A3, 0.09, rolloff=1.25) + 0.55 * pluck(t, 0.10, D3, 0.11, rolloff=1.5)
    wood = thump(t, 0.10, 170, 100, 0.03, attack=0.003, drop=0.02)
    lance = band_noise(t, glide(t, [(0.10, 2600), (0.50, 1100), (0.62, 1100)]), 260.0, rng_for(name, 2)) * env_ar(t, 0.105, 0.02, 0.22)
    wind = air(t, rng_for(name, 3), [(0.10, 1500), (0.2, 2800), (0.5, 1200)], 0.8) * env_ar(t, 0.11, 0.02, 0.19)
    return 0.36 * draw + 0.50 * string + 0.25 * wood + 0.75 * lance + 0.50 * wind


def synth_ranger_wind_leap(name: str) -> np.ndarray:
    """E (zz_bow_leap): upward gust with a breathy D5->A5 whistle and leaf grains."""
    t = tgrid(0.60)
    gust = air(t, rng_for(name, 1), [(0.0, 500), (0.30, 2300), (0.55, 1500)], 1.0) * env_hump(t, 0.23, 0.12, 0.15)
    whistle = band_noise(t, glide(t, [(0.05, D5), (0.35, A5), (0.6, A5)]), 90.0, rng_for(name, 2)) * env_hump(t, 0.21, 0.08, 0.10)
    leaves = grains(t, rng_for(name, 3), 15, 0.08, 0.50, 2000, 4000, width=0.45)
    return gust + 0.30 * whistle + 0.28 * leaves


def synth_ranger_barrage(name: str) -> np.ndarray:
    """R (zz_bow_barrage): three quick releases climbing D3 -> F3 -> A3 on a soft wind bed."""
    t = tgrid(0.95)
    out = np.zeros_like(t)
    for i, (t0, note) in enumerate(((0.03, D3), (0.25, F3), (0.47, A3))):
        pts = [(t0, 1200 + 200 * i), (t0 + 0.06, 2600 + 250 * i), (t0 + 0.2, 1400)]
        out += _bow_release(t, name, 1 + i, t0, note, 0.06, 1.35, pts, 0.42, 0.055)
    bed = air(t, rng_for(name, 9), [(0.0, 900), (0.4, 1500), (0.9, 900)], 0.7) * env_hump(t, 0.36, 0.2, 0.24)
    return out + 0.36 * bed


# ---------------------------------------------------------------------------
# Mage (staff) - glassy bell plucks on A4 / C5 / D5, breathy halos
# ---------------------------------------------------------------------------


def _cast(t, name, note, tau, second=0.30, halo_gain=0.14):
    chime = bell(t, 0.0, note, tau, partials=((1.0, 1.0, 1.0), (2.0, second, 0.55), (3.0, 0.10, 0.32)))
    mallet = band_noise(t, note * 2.6, note * 1.6, rng_for(name, 1)) * env_ar(t, 0.0, 0.004, 0.012)
    halo = band_noise(t, note * 2.0, 180.0, rng_for(name, 2)) * env_hump(t, 0.05, 0.03, 0.07)
    return chime + 0.14 * mallet + halo_gain * halo


def synth_cast_1(name: str) -> np.ndarray:
    """Staff light 1: A4 glass pluck with a soft mallet puff and octave halo."""
    return _cast(tgrid(0.28), name, A4, 0.075)


def synth_cast_2(name: str) -> np.ndarray:
    """Staff light 2: C5 glass pluck, a touch more octave partial."""
    return _cast(tgrid(0.28), name, C5, 0.070, second=0.40)


def synth_cast_3(name: str) -> np.ndarray:
    """Staff light 3: D5 glass pluck, longer ring, with a quiet A5 grace note."""
    t = tgrid(0.30)
    return _cast(t, name, D5, 0.085, second=0.34, halo_gain=0.16) + 0.26 * bell(t, 0.04, A5, 0.07)


def synth_mage_dash(name: str) -> np.ndarray:
    """Dash: quick upward D5->D6 shimmer gliss and two high glass pips (A5, D6)."""
    t = tgrid(0.32)
    gliss = band_noise(t, glide(t, [(0.0, D5), (0.10, D6), (0.32, D6)]), 120.0, rng_for(name, 1)) * env_hump(t, 0.06, 0.03, 0.04)
    pips = 0.8 * bell(t, 0.07, A5, 0.045) + bell(t, 0.12, D6, 0.065)
    puff = band_noise(t, 2000.0, 1600.0, rng_for(name, 2)) * env_hump(t, 0.07, 0.035, 0.05)
    return 0.55 * gliss + 0.75 * pips + 0.26 * puff


def synth_mage_arcane_lance(name: str) -> np.ndarray:
    """Staff heavy / lance skills: A4->D5 charge gliss, D5+A5 bell, falling beam air."""
    t = tgrid(0.62)
    charge = band_noise(t, glide(t, [(0.0, A4), (0.14, D5), (0.62, D5)]), 100.0, rng_for(name, 1)) * env_hump(t, 0.12, 0.06, 0.02)
    chime = bell(t, 0.15, D5, 0.16) + 0.55 * bell(t, 0.155, A5, 0.12)
    beam = band_noise(t, glide(t, [(0.15, 1900), (0.5, 800), (0.62, 800)]), 300.0, rng_for(name, 2)) * env_ar(t, 0.15, 0.015, 0.17)
    low = thump(t, 0.15, 140, 82, 0.05)
    return 0.45 * charge + 0.60 * chime + 0.70 * beam + 0.28 * low


def synth_mage_starfall(name: str) -> np.ndarray:
    """Q (wz_meteor): descending D6-C6-A5-G5-F5 chime cascade, soft impact, D4/A4/D5 bloom."""
    t = tgrid(1.00)
    cascade = np.zeros_like(t)
    for i, note in enumerate((D6, C6, A5, G5, F5)):
        cascade += bell(t, 0.06 * i, note, 0.08) * (0.55 + 0.05 * i)
    fall = air(t, rng_for(name, 1), [(0.0, 2600), (0.40, 700), (1.0, 700)], 0.7) * env_hump(t, 0.26, 0.15, 0.08)
    hit = thump(t, 0.40, 112, 60, 0.13, attack=0.008, drop=0.04)
    chord = bell(t, 0.405, D4, 0.28) + 0.7 * bell(t, 0.41, A4, 0.26) + 0.5 * bell(t, 0.415, D5, 0.22)
    bloom = air(t, rng_for(name, 2), [(0.40, 500), (0.5, 1500), (0.85, 600)], 1.0) * env_ar(t, 0.40, 0.02, 0.16)
    return 0.55 * cascade + 0.32 * fall + 0.60 * hit + 0.50 * chord + 0.55 * bloom


def synth_mage_astral_step(name: str) -> np.ndarray:
    """E (zzz_wz_step): rising D4/A4 vanish swell that cuts off, soft pop, A5+D6 re-entry chime."""
    t = tgrid(0.60)
    rise = np.exp((np.minimum(t, 0.20) - 0.20) / 0.07) * (0.5 + 0.5 * np.cos(math.pi * np.clip((t - 0.20) / 0.02, 0.0, 1.0)))
    vanish = (tone(t, D4) + 0.7 * tone(t, A4)) * rise
    warp = band_noise(t, glide(t, [(0.0, 400), (0.2, 1600), (0.6, 1600)]), 220.0, rng_for(name, 1)) * rise
    pop = thump(t, 0.23, 600, 300, 0.022, attack=0.003, drop=0.012)
    chime = bell(t, 0.235, A5, 0.14) + 0.8 * bell(t, 0.25, D6, 0.10)
    halo = air(t, rng_for(name, 2), [(0.23, 3000), (0.45, 1500), (0.6, 1500)], 0.6) * env_ar(t, 0.23, 0.01, 0.10)
    return 0.40 * vanish + 0.45 * warp + 0.45 * pop + 0.75 * chime + 0.24 * halo


def synth_mage_sanctuary_nova(name: str) -> np.ndarray:
    """R (wz_nova): slow D minor choir swell, then a warm bloom with D5/A5/D6 bells."""
    t = tgrid(1.08)
    choir = np.zeros_like(t)
    for i, (note, gain) in enumerate(((D4, 1.0), (A4, 0.8), (D5, 0.6), (F5, 0.4))):
        choir += gain * (tone(t, note) + 0.6 * tone(t, note * (1.0 + 0.0025 * (i + 1))))
    choir *= env_swell(t, 0.0, 0.30, 0.30)
    low = thump(t, 0.30, 100, 62, 0.14, attack=0.010, drop=0.05)
    bells = bell(t, 0.305, D5, 0.35) + 0.7 * bell(t, 0.315, A5, 0.30) + 0.45 * bell(t, 0.325, D6, 0.24)
    bloom = air(t, rng_for(name, 1), [(0.30, 600), (0.45, 2000), (0.95, 700)], 1.1) * env_ar(t, 0.30, 0.03, 0.34)
    return 0.34 * choir + 0.24 * low + 0.32 * bells + 0.62 * bloom


# ---------------------------------------------------------------------------
# Enemies + generic legacy swings (darker / duller than the hero cues)
# ---------------------------------------------------------------------------


def synth_enemy_swing_light(name: str) -> np.ndarray:
    """Enemy light: dull low air (220-560 Hz) with a soft body bump, no sheen."""
    t = tgrid(0.24)
    cut = air(t, rng_for(name, 1), [(0.0, 220), (0.09, 560), (0.22, 250)], 1.3) * env_hump(t, 0.092, 0.04, 0.06)
    body = tone(t, glide(t, [(0.0, 112), (0.24, 86)])) * env_hump(t, 0.085, 0.04, 0.05)
    return cut + 0.32 * body


def synth_enemy_swing_heavy(name: str) -> np.ndarray:
    """Enemy heavy: slow dark whoosh (180-520 Hz) over a low G2->D2 growl band."""
    t = tgrid(0.44)
    cut = air(t, rng_for(name, 1), [(0.0, 180), (0.2, 520), (0.42, 200)], 1.4) * env_hump(t, 0.20, 0.085, 0.10)
    growl = band_noise(t, glide(t, [(0.0, G2), (0.44, D2)]), 40.0, rng_for(name, 2)) * env_hump(t, 0.19, 0.09, 0.10)
    return cut + 0.55 * growl


def synth_slash_light(name: str) -> np.ndarray:
    """Generic light swing (non-class humanoids / fallback): plain mid air cut."""
    t = tgrid(0.20)
    cut = air(t, rng_for(name, 1), [(0.0, 550), (0.07, 1500), (0.18, 800)], 1.0) * env_hump(t, 0.07, 0.03, 0.045)
    body = band_noise(t, 240.0, 220.0, rng_for(name, 2)) * env_hump(t, 0.06, 0.03, 0.05)
    return cut + 0.40 * body


def synth_slash_heavy(name: str) -> np.ndarray:
    """Generic heavy swing: broad low-mid whoosh with a small sub bump."""
    t = tgrid(0.36)
    cut = air(t, rng_for(name, 1), [(0.0, 300), (0.15, 1000), (0.33, 320)], 1.1) * env_hump(t, 0.15, 0.06, 0.09)
    sub = thump(t, 0.12, 96, 66, 0.07, attack=0.012)
    return cut + 0.50 * sub


def synth_dodge_whoosh(name: str) -> np.ndarray:
    """Generic dodge: plain cloth whoosh with a gentle flutter."""
    t = tgrid(0.30)
    flutter = 1.0 + 0.25 * np.sin(TAU * 22.0 * t)
    cloth = air(t, rng_for(name, 1), [(0.0, 300), (0.10, 850), (0.28, 350)], 1.2) * env_hump(t, 0.11, 0.045, 0.08) * flutter
    return cloth + 0.2 * band_noise(t, 1300.0, 900.0, rng_for(name, 2)) * env_hump(t, 0.10, 0.04, 0.06)


def synth_bow_twang(name: str) -> np.ndarray:
    """Generic bow release (non-ranger archers): duller C3 pluck, little air."""
    t = tgrid(0.24)
    return _bow_release(t, name, 1, 0.0, C3, 0.06, 1.75, [(0.0, 900), (0.06, 1900), (0.2, 1100)], 0.28, 0.045, thup=(160, 105))


def synth_firebolt_cast(name: str) -> np.ndarray:
    """Generic spell cast (enemy flare, legacy fire spells): warm 'foomp' puff with a faint D4."""
    t = tgrid(0.30)
    puff = air(t, rng_for(name, 1), [(0.0, 280), (0.08, 900), (0.28, 350)], 1.2) * env_ar(t, 0.0, 0.03, 0.08)
    low = thump(t, 0.0, 132, 90, 0.05, attack=0.01)
    return puff + 0.42 * low + 0.16 * bell(t, 0.01, D4, 0.08)


# ---------------------------------------------------------------------------
# Hit / impact family - rounded thuds, muted metal, woody toks
# ---------------------------------------------------------------------------


def synth_impact_flesh(name: str) -> np.ndarray:
    """Light hit: soft padded thud (140->72 Hz) with a short low-mid puff."""
    t = tgrid(0.16)
    return thump(t, 0.0, 140, 72, 0.035) + 0.55 * band_noise(t, 620.0, 620.0, rng_for(name, 1)) * env_ar(t, 0.0, 0.004, 0.024)


def synth_impact_heavy(name: str) -> np.ndarray:
    """Heavy hit: deeper longer thud, low-mid body and a faint second bump."""
    t = tgrid(0.28)
    body = band_noise(t, 480.0, 560.0, rng_for(name, 1)) * env_ar(t, 0.0, 0.005, 0.05)
    return thump(t, 0.0, 118, 60, 0.075, drop=0.04) + 0.55 * body + 0.30 * thump(t, 0.07, 96, 64, 0.04, attack=0.008)


def synth_impact_armor(name: str) -> np.ndarray:
    """Armoured hit: muted D4 'tonk' (damped plate) over a thud and a soft tick."""
    t = tgrid(0.22)
    plate = bell(t, 0.0, D4, 0.05, partials=((1.0, 1.0, 1.0), (2.0, 0.55, 0.7), (3.0, 0.3, 0.5), (4.0, 0.12, 0.35)), detune_cents=9.0, attack=0.003)
    tick = band_noise(t, 1700.0, 1300.0, rng_for(name, 1)) * env_ar(t, 0.0, 0.003, 0.008)
    return 0.80 * plate + 0.70 * thump(t, 0.0, 150, 84, 0.03) + 0.30 * tick


def synth_arrow_hit(name: str) -> np.ndarray:
    """Arrow hit: woody 'tok' (damped G4 block) with a low thunk."""
    t = tgrid(0.14)
    tok = bell(t, 0.0, G4, 0.018, partials=((1.0, 1.0, 1.0), (2.0, 0.4, 0.6), (3.0, 0.15, 0.4)), detune_cents=0.0, attack=0.003)
    tick = band_noise(t, 1500.0, 1200.0, rng_for(name, 1)) * env_ar(t, 0.0, 0.003, 0.007)
    return tok + 0.80 * thump(t, 0.0, 200, 120, 0.022, attack=0.003) + 0.28 * tick


def synth_firebolt_boom(name: str) -> np.ndarray:
    """Magic hit: soft low bloom (falling warm air) with a faint D3."""
    t = tgrid(0.40)
    bloom = air(t, rng_for(name, 1), [(0.0, 1200), (0.12, 500), (0.4, 300)], 1.2) * env_ar(t, 0.0, 0.008, 0.11)
    return thump(t, 0.0, 100, 60, 0.10, attack=0.006, drop=0.04) + 0.55 * bloom + 0.20 * bell(t, 0.005, D3, 0.14, attack=0.008)


def synth_spell_nova(name: str) -> np.ndarray:
    """Hazard burst (meteor / nova / pillar landing): soft low bloom under a quiet D minor wash."""
    t = tgrid(0.42)
    bloom = air(t, rng_for(name, 1), [(0.0, 900), (0.10, 600), (0.42, 380)], 1.2) * env_ar(t, 0.0, 0.012, 0.13)
    wash = bell(t, 0.006, D3, 0.20, attack=0.010) + 0.7 * bell(t, 0.012, F3, 0.18, attack=0.010) + 0.6 * bell(t, 0.018, A3, 0.16, attack=0.010)
    return 0.85 * thump(t, 0.0, 104, 62, 0.11, attack=0.008, drop=0.045) + 0.60 * bloom + 0.34 * wash


def synth_block_clang(name: str) -> np.ndarray:
    """Block: rounded D4+A4 'dong' with quick-fading upper partials and a soft thump."""
    t = tgrid(0.30)
    dong = bell(t, 0.0, D4, 0.11, partials=((1.0, 1.0, 1.0), (1.5, 0.7, 0.8), (2.0, 0.4, 0.55), (3.0, 0.16, 0.3)), detune_cents=7.0, attack=0.003)
    tick = band_noise(t, 2000.0, 1500.0, rng_for(name, 1)) * env_ar(t, 0.0, 0.003, 0.007)
    return dong + 0.35 * thump(t, 0.0, 130, 80, 0.03) + 0.25 * tick


def synth_guard_break(name: str) -> np.ndarray:
    """Guard break: wooden crack, low boom and a falling A3->D3 tone."""
    t = tgrid(0.42)
    crack = band_noise(t, 1100.0, 1100.0, rng_for(name, 1)) * (env_ar(t, 0.0, 0.003, 0.016) + 0.6 * env_ar(t, 0.03, 0.003, 0.02))
    fall = tone(t, glide(t, [(0.0, A3), (0.22, D3), (0.42, D3)])) * env_ar(t, 0.0, 0.01, 0.12)
    wood = band_noise(t, 400.0, 400.0, rng_for(name, 2)) * env_ar(t, 0.0, 0.005, 0.06)
    return 0.85 * thump(t, 0.0, 112, 62, 0.11, drop=0.045) + 0.50 * crack + 0.45 * fall + 0.42 * wood


def synth_player_hurt(name: str) -> np.ndarray:
    """Hero hurt: muffled low thud with a short falling breathy band (dark, 2.6 kHz LP)."""
    t = tgrid(0.24)
    breath = band_noise(t, glide(t, [(0.0, 520), (0.2, 260), (0.24, 260)]), 260.0, rng_for(name, 1)) * env_ar(t, 0.008, 0.012, 0.055)
    cloth = band_noise(t, 420.0, 500.0, rng_for(name, 2)) * env_ar(t, 0.0, 0.004, 0.03)
    return thump(t, 0.0, 122, 64, 0.06) + 0.50 * breath + 0.45 * cloth


def synth_enemy_ko(name: str) -> np.ndarray:
    """KO: soft body thud, slump bump, and a quiet falling F4 -> D4 minor third."""
    t = tgrid(0.42)
    body = band_noise(t, 500.0, 600.0, rng_for(name, 1)) * env_ar(t, 0.0, 0.004, 0.035)
    slump = thump(t, 0.10, 100, 62, 0.05, attack=0.008) + 0.4 * band_noise(t, 700.0, 700.0, rng_for(name, 2)) * env_ar(t, 0.10, 0.006, 0.03)
    knell = bell(t, 0.02, F4, 0.09) + bell(t, 0.13, D4, 0.13)
    return 0.80 * thump(t, 0.0, 128, 62, 0.06) + 0.50 * body + 0.55 * slump + 0.32 * knell


def synth_footstep_stone(name: str) -> np.ndarray:
    """Footstep: tiny low tap with a soft mid scuff."""
    t = tgrid(0.10)
    scuff = band_noise(t, 620.0, 520.0, rng_for(name, 1)) * env_ar(t, 0.0, 0.004, 0.020)
    return 0.70 * thump(t, 0.0, 124, 82, 0.020, attack=0.004, drop=0.01) + 0.90 * scuff + 0.08 * grains(t, rng_for(name, 2), 3, 0.01, 0.06, 1200, 2200)


# ---------------------------------------------------------------------------
# Cue table
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Cue:
    name: str
    category: str
    synth: Callable[[str], np.ndarray]
    lp_hz: float = 6500.0
    wet: float = 0.10
    fade_out: float = 0.045


CUES: tuple[Cue, ...] = (
    # Knight
    Cue("sword_swing_1", "light", synth_sword_swing_1),
    Cue("sword_swing_2", "light", synth_sword_swing_2),
    Cue("sword_swing_3", "light", synth_sword_swing_3),
    Cue("sword_heavy", "heavy", synth_sword_heavy, lp_hz=5500.0),
    Cue("knight_dash", "heavy", synth_knight_dash, lp_hz=5000.0),
    Cue("knight_heavy_cleave", "skill", synth_knight_heavy_cleave, lp_hz=5500.0, fade_out=0.08),
    Cue("knight_leap_slam", "skill", synth_knight_leap_slam, lp_hz=5500.0, wet=0.12, fade_out=0.12),
    Cue("knight_judgement", "skill", synth_knight_judgement, lp_hz=5500.0, wet=0.12, fade_out=0.12),
    Cue("knight_whirlwind", "skill", synth_knight_whirlwind, lp_hz=5500.0, fade_out=0.15),
    # Ranger
    Cue("bow_shot_1", "light", synth_bow_shot_1),
    Cue("bow_shot_2", "light", synth_bow_shot_2),
    Cue("bow_shot_3", "light", synth_bow_shot_3),
    Cue("bow_power_shot", "heavy", synth_bow_power_shot, fade_out=0.07),
    Cue("ranger_dash", "heavy", synth_ranger_dash),
    Cue("ranger_pierce_shot", "skill", synth_ranger_pierce_shot, fade_out=0.10),
    Cue("ranger_wind_leap", "skill", synth_ranger_wind_leap, fade_out=0.10),
    Cue("ranger_barrage", "skill", synth_ranger_barrage, fade_out=0.15),
    # Mage
    Cue("cast_1", "light", synth_cast_1, wet=0.12, fade_out=0.06),
    Cue("cast_2", "light", synth_cast_2, wet=0.12, fade_out=0.06),
    Cue("cast_3", "light", synth_cast_3, wet=0.12, fade_out=0.07),
    Cue("mage_dash", "heavy", synth_mage_dash, wet=0.12, fade_out=0.07),
    Cue("mage_arcane_lance", "skill", synth_mage_arcane_lance, wet=0.12, fade_out=0.10),
    Cue("mage_starfall", "skill", synth_mage_starfall, wet=0.12, fade_out=0.18),
    Cue("mage_astral_step", "skill", synth_mage_astral_step, wet=0.12, fade_out=0.12),
    Cue("mage_sanctuary_nova", "skill", synth_mage_sanctuary_nova, wet=0.12, fade_out=0.20),
    # Enemies + generic legacy
    Cue("enemy_swing_light", "light", synth_enemy_swing_light, lp_hz=2000.0),
    Cue("enemy_swing_heavy", "heavy", synth_enemy_swing_heavy, lp_hz=2000.0, fade_out=0.07),
    Cue("slash_light", "light", synth_slash_light, lp_hz=5000.0),
    Cue("slash_heavy", "heavy", synth_slash_heavy, lp_hz=4500.0),
    Cue("dodge_whoosh", "heavy", synth_dodge_whoosh, lp_hz=4500.0),
    Cue("bow_twang", "light", synth_bow_twang, lp_hz=4500.0),
    Cue("firebolt_cast", "light", synth_firebolt_cast, lp_hz=4500.0),
    # Impacts
    Cue("impact_flesh", "impact", synth_impact_flesh, lp_hz=4000.0, wet=0.08, fade_out=0.03),
    Cue("impact_heavy", "impact", synth_impact_heavy, lp_hz=4000.0, wet=0.08),
    Cue("impact_armor", "impact", synth_impact_armor, lp_hz=5000.0, wet=0.08),
    Cue("arrow_hit", "impact", synth_arrow_hit, lp_hz=5000.0, wet=0.08, fade_out=0.03),
    Cue("firebolt_boom", "impact", synth_firebolt_boom, lp_hz=4000.0, wet=0.10, fade_out=0.08),
    Cue("spell_nova", "impact", synth_spell_nova, lp_hz=4000.0, wet=0.10, fade_out=0.09),
    Cue("block_clang", "impact", synth_block_clang, lp_hz=5000.0, wet=0.10, fade_out=0.06),
    Cue("guard_break", "impact", synth_guard_break, lp_hz=4500.0, wet=0.10, fade_out=0.08),
    Cue("player_hurt", "impact", synth_player_hurt, lp_hz=2600.0, wet=0.08),
    Cue("enemy_ko", "impact", synth_enemy_ko, lp_hz=4500.0, wet=0.10, fade_out=0.08),
    Cue("footstep_stone", "foley", synth_footstep_stone, lp_hz=3800.0, wet=0.06, fade_out=0.02),
)
