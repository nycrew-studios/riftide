// The legacy class picker (the fallback screen when no `MetaBackend` is supplied): class cards, map and model-pack pills, bot
// config pills and the online panel. Moved out of `hud.ts` unchanged; the Sanctuary hub (`ui/meta/*`) replaces it in the
// main build.
import { CLASS_META, type BotDifficulty, type BotRaidConfig, type PlayerClassId } from '../../sim/types';
import type { UnifiedInput } from '../../sim/input';
import { OnlineLobbyPanel } from '../onlinePanel';
import type { OnlineLobbyState } from '../../sim/onlineClient';
import type { HeroModelPack } from '../../actors/gltfActors';
import { getMapTitle, type MapId } from '../../world/mapSwitcher';
import type { HudActions } from '../hud';
import { el, setText } from './dom';

export class LegacyPicker {
  readonly pickerScreen: HTMLElement;
  readonly onlinePanel: OnlineLobbyPanel | null;
  private readonly pickerEyebrow: HTMLElement | null = null;
  private readonly classModelTags: Partial<Record<PlayerClassId, HTMLElement>> = {};
  private readonly mapButtons: Array<{ id: MapId; btn: HTMLButtonElement }> = [];
  private readonly modelPackButtons: Array<{ pack: HeroModelPack; btn: HTMLButtonElement }> = [];
  private readonly botConfigButtons: Array<{
    group: 'ally' | 'rival' | 'diff';
    value: string | number;
    btn: HTMLButtonElement;
  }> = [];
  private botConfig: BotRaidConfig = { allyCount: 1, rivalCount: 2, difficulty: 'normal' };
  private activeMapId: MapId;
  private activeModelPack: HeroModelPack;

  constructor(
    private readonly actions: HudActions,
    private readonly input: UnifiedInput,
    activeMapId: MapId,
    activeModelPack: HeroModelPack,
  ) {
    this.activeMapId = activeMapId;
    this.activeModelPack = activeModelPack;
    // 1. Legacy Class Picker Overlay (fallback when metaBackend is not supplied)
    this.pickerScreen = el('div', 'screen show', '');
    this.pickerScreen.id = 'picker-screen';
    const pickerCard = el('div', 'modal-card picker-card');
    this.pickerEyebrow = el('div', 'eyebrow', `${getMapTitle(this.activeMapId)} · EXTRACTION SLICE`);
    pickerCard.append(
      this.pickerEyebrow,
      el('h1', 'brand-title', 'RIFTIDE'),
      el(
        'p',
        'subtitle',
        'Choose your arena, hero models, and class. Battle monsters and rival bot raiders, then tear an extraction rift.'
      )
    );

    const grid = el('div', 'class-grid');
    const modelTags: Partial<Record<PlayerClassId, HTMLElement>> = {};
    (['player', 'z_archer', 'wizard'] as PlayerClassId[]).forEach((cid, i) => {
      const meta = CLASS_META[cid];
      const card = el('button', 'class-card');
      card.type = 'button';
      card.dataset.classId = cid;
      card.title = meta.blurb;
      card.style.setProperty('--cls-color', meta.colorHex);
      card.innerHTML = `
        <div class="class-key">${i + 1}</div>
        <div class="class-name">${meta.title}</div>
        <div class="class-sub">${meta.subtitle}</div>
        <div class="class-weapon">${meta.weaponLabel}</div>
        <div class="class-skills"><span>Q</span> ${meta.skills.q} · <span>W</span> ${meta.heavyLabel} · <span>E</span> ${meta.skills.e} · <span>R</span> ${meta.skills.r}</div>
      `;
      const tag = el('div', 'class-sub', '');
      tag.dataset.modelTag = cid;
      card.append(tag);
      modelTags[cid] = tag;
      card.addEventListener('click', () => this.actions.onSelectClass(cid));
      grid.append(card);
    });
    this.classModelTags = modelTags;
    pickerCard.append(grid);

    // Map & Character Model Pack selector bar
    const arenaModelBar = el('div', 'bot-config-bar');
    arenaModelBar.id = 'arena-model-bar';

    const mapWrap = el('div', 'bot-group');
    mapWrap.append(el('span', 'bot-group-lbl', 'Map'));
    const mapRow = el('div', 'bot-pill-row');
    const MAP_OPTIONS: Array<{ id: MapId; text: string }> = [
      { id: 'sunken_bazaar', text: 'The Sunken Bazaar' },
      { id: 'frostfall_crossing', text: 'Frostfall Crossing' },
      { id: 'ironworks', text: 'The Ironworks' },
      { id: 'summoners_rift', text: "Summoner's Rift" },
      { id: 'citadel_grounds', text: 'Citadel Grounds' },
      { id: 'citadel_grounds_2', text: 'The Drowned Parish' },
      { id: 'frostveil', text: 'Frostveil' },
      { id: 'sunken_vault', text: 'Sunken Vault' },
      { id: 'rupture_camp', text: 'Rupture Camp' },
    ];
    for (const opt of MAP_OPTIONS) {
      const b = el('button', 'pill-btn bot-opt-btn', opt.text);
      b.type = 'button';
      b.dataset.mapOption = opt.id;
      b.addEventListener('click', () => {
        if (this.activeMapId === opt.id) return;
        this.activeMapId = opt.id;
        this.syncArenaModelButtons();
        this.actions.onMapChange?.(opt.id);
      });
      this.mapButtons.push({ id: opt.id, btn: b });
      mapRow.append(b);
    }
    mapWrap.append(mapRow);
    arenaModelBar.append(mapWrap);

    const modelWrap = el('div', 'bot-group');
    modelWrap.append(el('span', 'bot-group-lbl', 'Models'));
    const modelRow = el('div', 'bot-pill-row');
    const MODEL_OPTIONS: Array<{ pack: HeroModelPack; text: string }> = [
      { pack: 'league', text: 'League (Riven · Caitlyn · Veigar)' },
      { pack: 'base', text: 'Base Heroes (3 Original)' },
    ];
    for (const opt of MODEL_OPTIONS) {
      const b = el('button', 'pill-btn bot-opt-btn', opt.text);
      b.type = 'button';
      b.dataset.modelPack = opt.pack;
      b.addEventListener('click', () => {
        if (this.activeModelPack === opt.pack) return;
        this.activeModelPack = opt.pack;
        this.syncArenaModelButtons();
        this.actions.onModelPackChange?.(opt.pack);
      });
      this.modelPackButtons.push({ pack: opt.pack, btn: b });
      modelRow.append(b);
    }
    modelWrap.append(modelRow);
    arenaModelBar.append(modelWrap);

    this.syncArenaModelButtons();
    pickerCard.append(arenaModelBar);

    const botBar = el('div', 'bot-config-bar');
    const addBotGroup = (
      label: string,
      group: 'ally' | 'rival' | 'diff',
      opts: Array<{ text: string; value: string | number }>
    ) => {
      const wrap = el('div', 'bot-group');
      wrap.append(el('span', 'bot-group-lbl', label));
      const row = el('div', 'bot-pill-row');
      for (const opt of opts) {
        const b = el('button', 'pill-btn bot-opt-btn', opt.text);
        b.type = 'button';
        b.dataset.botGroup = group;
        b.dataset.botVal = String(opt.value);
        b.addEventListener('click', () => {
          if (group === 'ally') this.botConfig = { ...this.botConfig, allyCount: Number(opt.value) };
          if (group === 'rival') this.botConfig = { ...this.botConfig, rivalCount: Number(opt.value) };
          if (group === 'diff') this.botConfig = { ...this.botConfig, difficulty: opt.value as BotDifficulty };
          this.syncBotConfigButtons();
          this.actions.onBotConfigChange?.({ ...this.botConfig });
        });
        this.botConfigButtons.push({ group, value: opt.value, btn: b });
        row.append(b);
      }
      wrap.append(row);
      botBar.append(wrap);
    };
    addBotGroup('Squadmates', 'ally', [
      { text: '0', value: 0 },
      { text: '1', value: 1 },
      { text: '2', value: 2 },
      { text: '3', value: 3 },
    ]);
    addBotGroup('Rival Bots', 'rival', [
      { text: '0', value: 0 },
      { text: '2', value: 2 },
      { text: '4', value: 4 },
      { text: '6', value: 6 },
    ]);
    addBotGroup('Bot Skill', 'diff', [
      { text: 'Easy', value: 'easy' },
      { text: 'Normal', value: 'normal' },
      { text: 'Hard', value: 'hard' },
    ]);
    this.syncBotConfigButtons();
    pickerCard.append(botBar);

    if (actions.online) {
      this.onlinePanel = new OnlineLobbyPanel(
        pickerCard,
        actions.defaultServerUrl ?? 'ws://localhost:8080/ws/lobby',
        Boolean(actions.autoOpenOnline),
        actions.online
      );
    } else {
      this.onlinePanel = null;
    }

    pickerCard.append(
      el(
        'div',
        'picker-hint',
        this.input.isTouchMode
          ? 'Touch twin-stick enabled · Tap a class to enter the dungeon'
          : 'MOBA: RMB Move / Attack · Q W E R Skills · WASD mode: LMB Attack · RMB Heavy · Q E R Skills'
      )
    );
    this.pickerScreen.append(pickerCard);
  }

  private syncArenaModelButtons(): void {
    if (this.pickerEyebrow) {
      setText(this.pickerEyebrow, `${getMapTitle(this.activeMapId)} · EXTRACTION SLICE`);
    }
    for (const item of this.mapButtons) {
      item.btn.classList.toggle('active', item.id === this.activeMapId);
    }
    for (const item of this.modelPackButtons) {
      item.btn.classList.toggle('active', item.pack === this.activeModelPack);
    }
    const isLeague = this.activeModelPack === 'league';
    if (this.classModelTags.player) {
      setText(this.classModelTags.player, isLeague ? 'Model: Sentinel Riven (LoL)' : 'Model: Base Knight (Original)');
    }
    if (this.classModelTags.z_archer) {
      setText(this.classModelTags.z_archer, isLeague ? 'Model: Caitlyn (LoL)' : 'Model: Base Ranger (Original)');
    }
    if (this.classModelTags.wizard) {
      setText(this.classModelTags.wizard, isLeague ? 'Model: Final Boss Veigar (LoL)' : 'Model: Base Mage (Original)');
    }
  }

  private syncBotConfigButtons(): void {
    for (const item of this.botConfigButtons) {
      const active =
        (item.group === 'ally' && item.value === this.botConfig.allyCount) ||
        (item.group === 'rival' && item.value === this.botConfig.rivalCount) ||
        (item.group === 'diff' && item.value === this.botConfig.difficulty);
      item.btn.classList.toggle('active', active);
    }
  }

  setBotConfig(config: BotRaidConfig): void {
    this.botConfig = { ...config };
    this.syncBotConfigButtons();
  }

  /** Follows the state the game reports: the picked map, model pack and bot config, and the online lobby. */
  render(s: { mapId?: MapId; modelPack?: HeroModelPack; botConfig?: BotRaidConfig; onlineLobby?: OnlineLobbyState | null }, show: boolean): void {
    if (s.mapId && s.mapId !== this.activeMapId) {
      this.activeMapId = s.mapId;
      this.syncArenaModelButtons();
    }
    if (s.modelPack && s.modelPack !== this.activeModelPack) {
      this.activeModelPack = s.modelPack;
      this.syncArenaModelButtons();
    }
    if (s.botConfig) {
      const c = s.botConfig;
      if (c.allyCount !== this.botConfig.allyCount || c.rivalCount !== this.botConfig.rivalCount || c.difficulty !== this.botConfig.difficulty) {
        this.botConfig = { ...c };
        this.syncBotConfigButtons();
      }
    }
    this.pickerScreen.classList.toggle('show', show);
    if (this.onlinePanel && s.onlineLobby) this.onlinePanel.render(s.onlineLobby);
  }
}
