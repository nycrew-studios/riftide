// Client poses for downed, crawling, being revived, kneeling, getting up and drinking (src/actors/presentationPose.ts),
// and the sound cues the downed/revive presentation uses (SPEC-0001 AC-6). Pure: the clip lengths are the README's
// table (ticks at 60 Hz), and the rig check reads the shipped GLBs' clip names.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DOWN_BEING_REVIVED,
  DOWN_CRAWL,
  DOWN_FALL,
  DOWN_IDLE,
  DRINK_CLIP,
  GET_UP,
  presentationClip,
  type PresentationPose,
  REVIVE_KNEEL_IN,
  REVIVE_KNEEL_OUT,
  REVIVE_LOOP,
} from '../src/actors/presentationPose';
import { resolveFeedbackCueId, SFX_CUE_IDS } from '../src/feedback/sfxManifest';

/** The clips' lengths in sim ticks (asset_pipeline/cascadeur/README.md: seconds x 60). */
const LENGTH_TICKS: Record<string, number> = {
  [DOWN_FALL]: 48,
  [DOWN_IDLE]: 120,
  [DOWN_CRAWL]: 80,
  [DOWN_BEING_REVIVED]: 120,
  [REVIVE_KNEEL_IN]: 36,
  [REVIVE_LOOP]: 120,
  [REVIVE_KNEEL_OUT]: 30,
  [GET_UP]: 72,
  [DRINK_CLIP]: 36,
};
const lengths = (name: string) => LENGTH_TICKS[name] ?? null;
const NONE: PresentationPose = {
  downed: false,
  ticksDowned: 0,
  crawling: false,
  beingRevived: false,
  reviving: false,
  ticksReviving: 0,
  ticksKneelingOut: null,
  ticksGetUp: null,
};

/** Animation clip names inside a binary glTF (the JSON chunk's `animations[].name`). */
function glbClipNames(file: string): string[] {
  const buf = fs.readFileSync(file);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as { animations?: Array<{ name?: string }> };
  return (json.animations ?? []).map((a) => a.name ?? '');
}

describe('presentation poses', () => {
  it('a player going down falls once, then lies on the idle loop', () => {
    const down = { ...NONE, downed: true };
    expect(presentationClip({ ...down, ticksDowned: 0 }, lengths)).toEqual({ name: DOWN_FALL, tickLocked: false, loop: false });
    expect(presentationClip({ ...down, ticksDowned: 47 }, lengths)?.name).toBe(DOWN_FALL);
    expect(presentationClip({ ...down, ticksDowned: 48 }, lengths)).toEqual({ name: DOWN_IDLE, tickLocked: false, loop: true });
  });

  it('a downed player that moves crawls on the crawl loop, and lies still when it stops', () => {
    const down = { ...NONE, downed: true, ticksDowned: 200 };
    expect(presentationClip({ ...down, crawling: true }, lengths)).toEqual({ name: DOWN_CRAWL, tickLocked: false, loop: true });
    expect(presentationClip({ ...down, crawling: false }, lengths)?.name).toBe(DOWN_IDLE);
  });

  it('the one being revived lies on the being-revived loop', () => {
    expect(presentationClip({ ...NONE, downed: true, ticksDowned: 200, beingRevived: true }, lengths)).toEqual({
      name: DOWN_BEING_REVIVED,
      tickLocked: false,
      loop: true,
    });
  });

  it('a reviver kneels in once, then holds the channel loop', () => {
    expect(presentationClip({ ...NONE, reviving: true, ticksReviving: 0 }, lengths)).toEqual({
      name: REVIVE_KNEEL_IN,
      tickLocked: false,
      loop: false,
    });
    expect(presentationClip({ ...NONE, reviving: true, ticksReviving: 36 }, lengths)).toEqual({
      name: REVIVE_LOOP,
      tickLocked: false,
      loop: true,
    });
  });

  it('a reviver kneels out after the revive ends, then yields', () => {
    expect(presentationClip({ ...NONE, ticksKneelingOut: 0 }, lengths)?.name).toBe(REVIVE_KNEEL_OUT);
    expect(presentationClip({ ...NONE, ticksKneelingOut: 30 }, lengths)).toBeNull();
  });

  it('a revived player gets up once, then yields to the move-based choice', () => {
    expect(presentationClip({ ...NONE, ticksGetUp: 0 }, lengths)).toEqual({ name: GET_UP, tickLocked: false, loop: false });
    expect(presentationClip({ ...NONE, ticksGetUp: 72 }, lengths)).toBeNull();
  });

  it('yields to the move-based choice when there is no pose', () => {
    expect(presentationClip(NONE, lengths)).toBeNull();
  });

  it('skips a clip the rig lacks rather than playing a stand-in', () => {
    const none = () => null;
    expect(presentationClip({ ...NONE, downed: true }, none)).toBeNull();
    expect(presentationClip({ ...NONE, reviving: true }, none)).toBeNull();
    expect(presentationClip({ ...NONE, ticksGetUp: 0 }, none)).toBeNull();
  });

  it('the shipped character GLBs carry every clip the presentation asks for', () => {
    const dir = path.resolve(__dirname, '../public/models/actors');
    const rigs = ['knight_heroic', 'ranger_heroic', 'mage_heroic', 'knight', 'ranger', 'mage'];
    const needed = Object.keys(LENGTH_TICKS);
    for (const rig of rigs) {
      const clips = glbClipNames(path.join(dir, `${rig}.glb`));
      for (const name of needed) expect(clips, `${rig}.glb has no ${name}`).toContain(name);
    }
  });

  it('uses only sound cues the manifest declares (AC-6)', () => {
    // Feedback keys (cast_gather, knockdown, ...) resolve through FEEDBACK_CUE_MAP to a real manifest cue.
    for (const key of ['player_hurt', 'potion_drink', 'knockdown', 'cast_gather']) {
      expect(SFX_CUE_IDS, key).toContain(resolveFeedbackCueId(key));
    }
  });
});
