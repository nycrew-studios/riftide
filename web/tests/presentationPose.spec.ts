// Client poses for downed, get-up and reviving actors (src/actors/presentationPose.ts), and the sound cues the
// downed/revive presentation uses (SPEC-0001 AC-6). Pure: reads the rig GLBs' clip names, no browser, no WASM.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DOWNED_CLIP,
  DRINK_CLIP,
  GET_UP_CLIP,
  presentationClip,
  REVIVE_CHANNEL_CLIP,
} from '../src/actors/presentationPose';
import { resolveFeedbackCueId, SFX_CUE_IDS } from '../src/feedback/sfxManifest';

const all = () => true;
const none = () => false;

/** Animation clip names inside a binary glTF (the JSON chunk's `animations[].name`). */
function glbClipNames(file: string): string[] {
  const buf = fs.readFileSync(file);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as { animations?: Array<{ name?: string }> };
  return (json.animations ?? []).map((a) => a.name ?? '');
}

describe('presentation poses', () => {
  it('a downed hero lies on Death_A and holds it (not looping)', () => {
    expect(presentationClip({ downed: true, reviving: false, getUp: false }, all)).toEqual({
      name: 'Death_A',
      tickLocked: false,
      loop: false,
    });
  });

  it('a reviver kneels into a looping channel', () => {
    expect(presentationClip({ downed: false, reviving: true, getUp: false }, all)).toEqual({
      name: 'Spellcast_Long',
      tickLocked: false,
      loop: true,
    });
  });

  it('a revived hero stands up on the idle loop', () => {
    expect(presentationClip({ downed: false, reviving: false, getUp: true }, all)).toEqual({
      name: 'Idle',
      tickLocked: false,
      loop: true,
    });
  });

  it('yields to the move-based choice when there is no pose', () => {
    expect(presentationClip({ downed: false, reviving: false, getUp: false }, all)).toBeNull();
  });

  it('yields when the rig lacks the channel or get-up clip', () => {
    expect(presentationClip({ downed: false, reviving: true, getUp: false }, none)).toBeNull();
    expect(presentationClip({ downed: false, reviving: false, getUp: true }, none)).toBeNull();
  });

  it('uses only clips the character rigs really contain', () => {
    const rigs = ['char_knight_01', 'char_ranger_01', 'char_mage_01', 'char_swordmaster_ai'];
    for (const rig of rigs) {
      const clips = glbClipNames(path.resolve(__dirname, '../../asset_pipeline/assets', rig, 'runtime/lod0.glb'));
      for (const name of [DOWNED_CLIP, REVIVE_CHANNEL_CLIP, DRINK_CLIP, GET_UP_CLIP]) {
        expect(clips, `${rig} has no ${name}`).toContain(name);
      }
    }
  });

  it('uses only sound cues the manifest declares (AC-6)', () => {
    // Feedback keys (cast_gather, knockdown, ...) resolve through FEEDBACK_CUE_MAP to a real manifest cue.
    for (const key of ['player_hurt', 'potion_drink', 'knockdown', 'cast_gather']) {
      expect(SFX_CUE_IDS, key).toContain(resolveFeedbackCueId(key));
    }
  });
});
