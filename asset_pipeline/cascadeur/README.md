# Cascadeur clips: downed / revive / drink (SPEC-0001, SPEC-0002)

**Status: merged.** All nine clips are keyed in `asset_pipeline/assets/char_swordmaster_ai/source/downed_revive.casc`,
exported to `downed_revive.fbx`, and appended to the six shipped actor GLBs (`knight/ranger/mage_heroic.glb` and
`knight/ranger/mage.glb`); every clip those GLBs had before is kept.

## Clips (names the client looks up)

| Clip | Loop | Frames @30 | Seconds |
|---|---|---|---|
| `Down_Fall` | no | 24 | 0.800 |
| `Down_Idle` | yes | 60 | 2.000 |
| `Down_Crawl` | yes | 40 | 1.333 |
| `Revive_Kneel_In` | no | 18 | 0.600 |
| `Revive_Loop` | yes | 60 | 2.000 |
| `Revive_Kneel_Out` | no | 15 | 0.500 |
| `Down_Being_Revived` | yes | 60 | 2.000 |
| `Get_Up` | no | 36 | 1.200 |
| `Drink` | no | 18 | 0.600 |

`Revive_Kneel_Out` is in SPEC-0001's sec. 3.2 and its sec. 5 feel matrix (revive done, and played fast on a revive cut).

Crawl cadence: `poses/raid.json` `down.crawl_speed_mps` = 0.45 m/s. One 40-frame cycle (1.333 s) drags the body
0.6 m, so 0.6 / 1.333 = 0.45 m/s and the clip plays at 1x. The root stays in place because the sim moves the actor.

## Files

- `poses.py`: key poses and clip timelines as auto-posing controller targets (pure numpy; `python3 poses.py`
  prints the layout and each key's lowest target height).
- `rest_controllers.json`: the rig's controller positions on frame 0, dumped from Cascadeur.
- `glb_to_fbx.py` (Blender): `knight_heroic.glb` to a rest-pose FBX, since Cascadeur's glTF loader has no script API.
- `rig_in_cascadeur.py` (in Cascadeur): imports that FBX and runs the Quick Rigging Tool's code without its dialog.
- `author_in_cascadeur.py` (in Cascadeur): keys every clip, solves it with AutoPosingTool, saves the `.casc` and
  exports the joints FBX.
- `run_in_cascadeur.py`: runs the three steps above through the script server (`127.0.0.1:8765`).
- `export_in_cascadeur.py` (in Cascadeur): no solve; sets the intervals to CLAMPED_BEZIER, saves the `.casc` and
  exports the joints FBX (`run_in_cascadeur.py --export-only`).
- `blender_dump_fbx.py` (Blender): samples the exported FBX into world-space joint matrices (glTF axes, metres);
  `frames[i]` is Cascadeur frame `i`.
- `merge_clips.py`: retargets the dump by bone name onto `knight_heroic`, `ranger_heroic`, `mage_heroic` (29-bone
  heroic rig, the client's default) and `knight`, `ranger`, `mage` (41-bone KayKit fallback): world-rotation delta
  plus bone-direction correction, hips offset scaled by the rig's hips height, then a per-frame ground fit (the hips
  move so the rig's lowest body vertex matches `knight_heroic`'s) and a cloak fit (heroic rigs). Bones the dump lacks (KayKit IK and roll
  controls) are pinned at rest. Appends with `gltf_anim.Glb.add_animation`; refuses existing names without
  `--replace`. Options: `--dump`, `--only`, `--out-dir`, `--backup-dir`, `--dry-run`, `--no-ground-fit`.
- `check_clips.py`: lists each GLB's clips (`--keep` JSON of names that must remain), the new clips' durations and,
  from the GLB's own skeleton, hips / head heights and the lowest skinned vertex per clip.
- `gltf_anim.py`: a numpy GLB reader and writer that appends animations and keeps every existing clip; `SkinMesh`
  skins a pose for ground checks.

## Regenerate (once finished)

```bash
python3 asset_pipeline/cascadeur/run_in_cascadeur.py                # re-solve + export (needs Cascadeur's server)
python3 asset_pipeline/cascadeur/run_in_cascadeur.py --export-only  # or: re-time + export the saved scene only
python3 asset_pipeline/cascadeur/merge_clips.py --backup-dir /tmp/glb_backup   # needs Blender for the dump
python3 asset_pipeline/cascadeur/check_clips.py web/public/models/actors/{knight,ranger,mage}{_heroic,}.glb
```

The GLBs already hold the clips: re-merging them needs `--replace` (the old clips' bytes stay as dead weight) or,
better, the pre-merge GLBs. `web/tools/optimize_kaykit.py` rebuilds `knight/ranger/mage.glb` with a fixed clip list
and drops these clips: run `merge_clips.py` again after it.

## Rig facts found while scripting

- The rigs the client loads are `web/public/models/actors/<class>_heroic.glb` (default "base" pack: 29 bones, with
  neck and clavicles). `knight/ranger/mage.glb` (41-bone KayKit, chibi proportions) are only the fallback or
  `?kaykit=1`. The asset_pipeline `char_*_01` lod0 rigs (18 bones) are not what the client loads.
- Quick rig: map `hand_l/r` to `wrist.l/r`. Mapping `weapon_l/r` to `handslot.l/r` breaks the rig build
  (`FrameConnection`), and the rig must be in rig mode first (`rig_mode.on.run_raw`).
- Only these points drive auto posing: `hips_MainPoint`, `neck_MainPoint`, `head_MainPoint`, the wrists' main,
  direction and additional points, the ankles and toes, and the `direction_controller_{pelvis,chest,head}` tool
  objects (`auto_posing (0)`). Chest, spine and "Additional" points ignore writes.
- One `Strategy` solve relaxes only part of the way to a far target. `author_in_cascadeur.py` re-solves until
  every point is within 0.5 cm (6 to 10 passes for a lying pose).
- A `Strategy` given a list of frames solved only the first 8 of them. The script now runs one strategy per frame,
  which is the run that crashed.

## Known issues

- Fixed: the hips translation looked lost in the FBX. It was exported (the hips' Lcl Translation is keyed), but
  Blender's FBX importer marks `hips` as connected to `root`, and Blender ignores pose location on connected bones.
  `blender_dump_fbx.py` now disconnects every bone before sampling.
- Fixed: plain BEZIER intervals overshot the standing-to-lying drops (hips 24 cm under the floor in
  `Down_Being_Revived`). Intervals are now CLAMPED_BEZIER.
- Fixed: Cascadeur's frame 0 is FBX frame 1, so the dump was one frame late.
- Fixed (authoring): the left leg sank about 15 cm into the floor when lying, and the cloak up to 0.27 m.
  `poses.py` now lies the pelvis at `DOWN_REST_Y` = 22 cm (was 17; the left shoulder and hip shells sank 5-6 cm),
  rolls -50 deg (was -55) and keeps the left leg nearly straight with the ankle at 18 cm and the foot pointed back,
  so the knee cannot fold into the floor (`lowerleg.l` joint +0.12 m in `Down_Idle`, was -0.05 m).
  `Down_Being_Revived` lies 3 cm higher (it rolls further). The cloak bones are not auto-posing controllers, so
  `merge_clips.py` swings them up per frame (cloak fit) on the heroic rigs. Still under the floor on
  `knight_heroic` (body, cloak excluded): `Down_Idle` -4.8 cm (left upper thigh at the hip), `Down_Being_Revived`
  -4.7 cm, `Down_Crawl` -11.3 cm (left forearm on its return swing), `Down_Fall` -10.6 cm and `Get_Up` -9.2 cm in
  transition frames.
- Open: the last solve left `wrist.l_AdditionalPoint` 16.8 cm off its target at frame 375 (`Get_Up`), a secondary
  hand-orientation controller.
- The KayKit rigs' hand-slot props (shield, sword, bow) go below the floor in the lying and kneeling clips.
- `RenderToFile.take_image` and `take_image_data` wrote nothing in this session, so poses could not be checked
  in-app (Blender renders of the merged GLBs were used instead).
- Cascadeur 2026.3 crashed twice. The first crash was in the Quick Rigging step on a second rig in the same process
  (last log line: `_flatten_qrt_twist_data`). The second was during `author_in_cascadeur.py` on the reopened scene,
  with one strategy per frame, before its first response. `run_in_cascadeur.py` now reopens the saved scene by
  default and rigs again only with `--rerig`.
