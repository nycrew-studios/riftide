export const SFX_MANIFEST = {
  slash_light: 'sfx/slash_light.ogg',
  slash_heavy: 'sfx/slash_heavy.ogg',
  impact_flesh: 'sfx/impact_flesh.ogg',
  impact_heavy: 'sfx/impact_heavy.ogg',
  impact_armor: 'sfx/impact_armor.ogg',
  block_clang: 'sfx/block_clang.ogg',
  guard_break: 'sfx/guard_break.ogg',
  dodge_whoosh: 'sfx/dodge_whoosh.ogg',
  bow_twang: 'sfx/bow_twang.ogg',
  arrow_hit: 'sfx/arrow_hit.ogg',
  firebolt_cast: 'sfx/firebolt_cast.ogg',
  firebolt_boom: 'sfx/firebolt_boom.ogg',
  spell_nova: 'sfx/spell_nova.ogg',
  footstep_stone: 'sfx/footstep_stone.ogg',
  chest_open: 'sfx/chest_open.ogg',
  loot_equip: 'sfx/loot_equip.ogg',
  potion_drink: 'sfx/potion_drink.ogg',
  tear_channel: 'sfx/tear_channel.ogg',
  tear_open: 'sfx/tear_open.ogg',
  extract_success: 'sfx/extract_success.ogg',
  boss_roar: 'sfx/boss_roar.ogg',
  player_hurt: 'sfx/player_hurt.ogg',
  enemy_ko: 'sfx/enemy_ko.ogg',
  ui_click: 'sfx/ui_click.ogg',
} as const;

export type SfxCueId = keyof typeof SFX_MANIFEST;

export const SFX_CUE_IDS: readonly SfxCueId[] = Object.keys(SFX_MANIFEST) as SfxCueId[];

/**
 * Maps every reaction, sound name, audio event, and UI cue from poses/feedback.json
 * to a canonical SfxCueId in SFX_MANIFEST.
 */
export const FEEDBACK_CUE_MAP: Record<string, SfxCueId> = {
  // Reactions (poses/feedback.json weight.reactions)
  flinch: 'impact_flesh',
  heavy_flinch: 'impact_heavy',
  stagger: 'impact_heavy',
  stun: 'guard_break',
  launch: 'impact_heavy',
  push_stagger: 'impact_heavy',
  knockdown: 'enemy_ko',

  // Hit layers & damage details
  hit_light: 'impact_flesh',
  hit_heavy: 'impact_heavy',
  hit_full: 'impact_heavy',
  normal: 'impact_flesh',
  armor: 'impact_armor',
  juggle: 'impact_flesh',
  down: 'impact_flesh',
  blocked: 'block_clang',
  block: 'block_clang',
  guard_break: 'guard_break',

  // Swings, windups & movement events (poses/feedback.json audio.events & audio.moves)
  swing_light: 'slash_light',
  swing_heavy: 'slash_heavy',
  swing_start: 'slash_light',
  spin_start: 'slash_heavy',
  windup: 'slash_heavy',
  grunt_windup_light: 'slash_light',
  grunt_windup_heavy: 'slash_heavy',
  grunt_windup_lunge: 'dodge_whoosh',
  telegraph: 'boss_roar',
  dodge: 'dodge_whoosh',
  dodge_start: 'dodge_whoosh',
  dodge_failed: 'ui_click',
  dash: 'dodge_whoosh',
  leap: 'slash_heavy',
  hop: 'dodge_whoosh',
  takeoff: 'dodge_whoosh',
  jump_land: 'footstep_stone',
  touchdown: 'footstep_stone',
  body_fall: 'enemy_ko',
  land: 'footstep_stone',
  guard_up: 'block_clang',
  footstep: 'footstep_stone',
  footfall_heavy: 'impact_heavy',
  cooldown_blocked: 'ui_click',
  voice_attack: 'slash_light',
  voice_heavy: 'slash_heavy',
  voice_female_attack: 'slash_light',
  voice_female_heavy: 'slash_heavy',

  // Spells & charges
  cast_gather: 'tear_channel',
  cast_release: 'firebolt_cast',
  cast_end: 'spell_nova',
  charge: 'tear_channel',
  charge_level: 'tear_channel',
  charge_loop: 'tear_channel',
  hazard_fuse: 'firebolt_cast',
  breath_open: 'spell_nova',
  heal: 'potion_drink',

  // UI cues (poses/feedback.json ui_cues.kinds)
  hover: 'ui_click',
  confirm: 'ui_click',
  back: 'ui_click',
  toggle: 'ui_click',
  buy: 'loot_equip',
  sell: 'loot_equip',
  equip: 'loot_equip',
  error: 'ui_click',
  ui_hover: 'ui_click',
  ui_confirm: 'ui_click',
  ui_back: 'ui_click',
  ui_click: 'ui_click',
  ui_buy: 'loot_equip',
  ui_sell: 'loot_equip',
  ui_equip: 'loot_equip',
  ui_error: 'ui_click',
};

/**
 * Resolves ANY feedback key, move name, reaction, or direct cue ID to a valid
 * relative `.ogg` asset path in SFX_MANIFEST (never returns an invalid path).
 */
export function resolveFeedbackCueId(key: string): SfxCueId {
  const k = (key || '').trim().toLowerCase();
  if (k in SFX_MANIFEST) return k as SfxCueId;
  if (k in FEEDBACK_CUE_MAP) return FEEDBACK_CUE_MAP[k];

  // Pattern-based resolution for combat_core move names & raid events
  if (k.includes('bell_roar') || k.includes('bell_toll') || k.includes('boss')) return 'boss_roar';
  if (k.includes('bell_') || k.includes('bulwark_') || k.includes('guard_break')) return 'slash_heavy';
  if (k.includes('bow') || k.includes('scatter') || k.includes('barrage') || k.includes('pierce')) return 'bow_twang';
  if (k.includes('arrow')) return 'arrow_hit';
  if (k.includes('meteor') || k.includes('nova') || k.includes('pillar') || k.includes('supernova')) return 'spell_nova';
  if (k.includes('ember') || k.includes('fire') || k.includes('flare') || k.includes('staff') || k.includes('wz_')) return 'firebolt_cast';
  if (k.includes('boom') || k.includes('burst') || k.includes('explod')) return 'firebolt_boom';
  if (k.includes('dodge') || k.includes('roll') || k.includes('blink') || k.includes('step') || k.includes('leap') || k.includes('vault')) return 'dodge_whoosh';
  if (k.includes('block') || k.includes('guard')) return 'block_clang';
  if (k.includes('tonic') || k.includes('potion') || k.includes('heal')) return 'potion_drink';
  if (k.includes('chest') || k.includes('search')) return 'chest_open';
  if (k.includes('equip') || k.includes('loot')) return 'loot_equip';
  if (k.includes('tear_open') || k.includes('seam_open')) return 'tear_open';
  if (k.includes('tear') || k.includes('seam') || k.includes('channel')) return 'tear_channel';
  if (k.includes('extract')) return 'extract_success';
  if (k.includes('hurt')) return 'player_hurt';
  if (k.includes('ko') || k.includes('death') || k.includes('kill')) return 'enemy_ko';
  if (k.includes('heavy') || k.includes('spin') || k.includes('finisher') || k.includes('overhead') || k.includes('slam') || k.includes('light_3')) return 'slash_heavy';
  if (k.includes('light') || k.includes('slash') || k.includes('claw') || k.includes('rake') || k.includes('grunt')) return 'slash_light';
  if (k.includes('foot') || k.includes('walk') || k.includes('step')) return 'footstep_stone';

  return 'ui_click';
}

export function resolveFeedbackCue(key: string): string {
  return SFX_MANIFEST[resolveFeedbackCueId(key)];
}
