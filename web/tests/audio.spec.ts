import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FEEDBACK_CUE_MAP,
  resolveFeedbackCue,
  SFX_CUE_IDS,
  SFX_MANIFEST,
} from '../src/feedback/sfxManifest';

const REPO_ROOT = path.resolve(__dirname, '../..');
const WEB_ROOT = path.resolve(__dirname, '..');

describe('Gate 7: Audio & Feedback Manifest Validation', () => {
  it('resolves every SFX manifest entry to a valid non-empty Ogg Vorbis file', () => {
    expect(SFX_CUE_IDS.length).toBeGreaterThanOrEqual(20);
    let totalBytes = 0;

    for (const id of SFX_CUE_IDS) {
      const rel = SFX_MANIFEST[id];
      const fullPath = path.join(WEB_ROOT, 'public', rel);
      expect(fs.existsSync(fullPath), `Missing audio asset ${rel}`).toBe(true);
      const buf = fs.readFileSync(fullPath);
      expect(buf.length, `Empty audio asset ${rel}`).toBeGreaterThan(256);
      // Ogg magic bytes: "OggS"
      expect(buf.subarray(0, 4).toString('ascii'), `Invalid Ogg header in ${rel}`).toBe('OggS');
      totalBytes += buf.length;
    }

    // Budget: <= 2 MB total
    expect(totalBytes).toBeLessThanOrEqual(2 * 1024 * 1024);
  });

  it('maps every reaction & feedback cue key from poses/feedback.json to a valid Ogg asset', () => {
    const feedback = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'poses', 'feedback.json'), 'utf8')
    );

    const keysToValidate = new Set<string>(Object.keys(FEEDBACK_CUE_MAP));
    if (feedback.weight?.reactions) {
      for (const k of Object.keys(feedback.weight.reactions)) keysToValidate.add(k);
    }
    if (feedback.audio?.cues) {
      for (const k of Object.keys(feedback.audio.cues)) keysToValidate.add(k);
    }
    if (feedback.sounds) {
      for (const k of Object.keys(feedback.sounds)) keysToValidate.add(k);
    }

    for (const key of keysToValidate) {
      const assetRel = resolveFeedbackCue(key);
      expect(assetRel, `Unresolved cue key: ${key}`).toBeTruthy();
      const fullPath = path.join(WEB_ROOT, 'public', assetRel);
      expect(fs.existsSync(fullPath), `Resolved asset missing for ${key}: ${assetRel}`).toBe(true);
    }
  });
});

describe('Playtest: portal audio fades linearly with distance', () => {
  it('scales gain linearly to silence at max range with no loudness floor', async () => {
    const { linearFalloff } = await import('../src/feedback/sfxMix');
    expect(linearFalloff(0, 180)).toBe(1);
    expect(linearFalloff(90, 180)).toBeCloseTo(0.5, 6);
    expect(linearFalloff(171, 180)).toBeCloseTo(0.05, 6);
    expect(linearFalloff(180, 180)).toBe(0);
    expect(linearFalloff(250, 180)).toBe(0);
    // Equal distance steps lose equal gain: the curve is a straight line, not a floor-clamped ramp.
    const steps = [0, 30, 60, 90, 120, 150].map((d) => linearFalloff(d, 180));
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i - 1] - steps[i]).toBeCloseTo(30 / 180, 6);
    }
  });
});
