import {
  CLASS_META,
  CMD,
  type ActorSnapshot,
  type BodyContainerInfo,
  type BotDifficulty,
  type BotRaidConfig,
  type ChestContainerInfo,
  type HeroInventoryInfo,
  type PlayerClassId,
  type PlayerRosterEntry,
  type SeamInfo,
  SEAM_STATE,
} from '../sim/types';
import type { UnifiedInput } from '../sim/input';

export interface HudActions {
  onSelectClass: (classId: PlayerClassId) => void;
  onBotConfigChange?: (config: BotRaidConfig) => void;
  onDiveAgain: () => void;
  onRestartRaid: () => void;
  onReturnToMenu: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onToggleFog: () => void;
  onToggleCameraTuner?: () => void;
  onToggleBag: () => void;
  onInteract: () => void;
  onTakeChestItem: (chestIdx: number, slot: number) => void;
  onTakeBodyItem?: (bodyIdx: number, slot: number) => void;
  onEquipBagSlot: (bagSlot: number) => void;
  onCloseChest: () => void;
}

export interface HudState {
  phase: 'pick' | 'playing' | 'extracted' | 'fallen';
  paused: boolean;
  muted: boolean;
  classId: PlayerClassId;
  botConfig?: BotRaidConfig;
  players?: PlayerRosterEntry[];
  hero: ActorSnapshot | null;
  roomName: string;
  kills: number;
  haulValue: number;
  elapsedSec: number;
  torchFog: boolean;
  fogButtonLabel?: string;
  cameraTunerOpen?: boolean;
  cooldowns: { q: number; e: number; r: number; tonic: number };
  inventory: HeroInventoryInfo | null;
  activeChest: ChestContainerInfo | null;
  activeBody?: BodyContainerInfo | null;
  bagOpen: boolean;
  interactPrompt: string | null;
  bannerText: string | null;
  seams: SeamInfo[];
  bossAlive: boolean;
  bossHp: number;
  bossMaxHp: number;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class RaidHud {
  private readonly root: HTMLElement;
  private readonly actions: HudActions;
  private readonly input: UnifiedInput;

  // Screens
  private readonly pickerScreen: HTMLElement;
  private readonly pauseScreen: HTMLElement;
  private readonly pauseMuteBtn: HTMLButtonElement;
  private readonly outcomeScreen: HTMLElement;
  private readonly outcomeTitle: HTMLElement;
  private readonly outcomeSub: HTMLElement;
  private readonly outcomeStats: HTMLElement;
  private readonly outcomeItems: HTMLElement;

  // Raid HUD elements
  private readonly raidLayer: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly hpVal: HTMLElement;
  private readonly stamFill: HTMLElement;
  private readonly stamVal: HTMLElement;
  private readonly manaRow: HTMLElement;
  private readonly manaFill: HTMLElement;
  private readonly manaVal: HTMLElement;
  private readonly classBadge: HTMLElement;
  private readonly roomBadge: HTMLElement;
  private readonly gearStrip: HTMLElement;
  private readonly squadPanel: HTMLElement;
  private readonly botConfigButtons: Array<{
    group: 'ally' | 'rival' | 'diff';
    value: string | number;
    btn: HTMLButtonElement;
  }> = [];
  private botConfig: BotRaidConfig = { allyCount: 1, rivalCount: 2, difficulty: 'normal' };

  private readonly killsVal: HTMLElement;
  private readonly raidersBox: HTMLElement;
  private readonly raidersVal: HTMLElement;
  private readonly haulVal: HTMLElement;
  private readonly timerVal: HTMLElement;
  private readonly fogBtn: HTMLButtonElement;
  private readonly camBtn: HTMLButtonElement;

  private readonly bossBar: HTMLElement;
  private readonly bossFill: HTMLElement;
  private readonly bossHpText: HTMLElement;

  private readonly bannerEl: HTMLElement;
  private readonly promptEl: HTMLButtonElement;
  private readonly skillBar: HTMLElement;
  private readonly skillSlots: Record<'q' | 'e' | 'r' | 'tonic', { btn: HTMLElement; cd: HTMLElement; name: HTMLElement }>;

  private readonly lootDrawer: HTMLElement;
  private readonly lootTitle: HTMLElement;
  private readonly lootList: HTMLElement;
  private readonly touchLayer: HTMLElement;

  private lastLootSignature = '';
  private lastGearSignature = '';
  private lastSquadSignature = '';

  constructor(container: HTMLElement, input: UnifiedInput, actions: HudActions) {
    this.root = container;
    this.input = input;
    this.actions = actions;

    // 1. Class Picker Overlay
    this.pickerScreen = el('div', 'screen show', '');
    this.pickerScreen.id = 'picker-screen';
    const pickerCard = el('div', 'modal-card picker-card');
    pickerCard.append(
      el('div', 'eyebrow', 'THE SUNKEN VAULT · EXTRACTION SLICE'),
      el('h1', 'brand-title', 'RIFTIDE'),
      el(
        'p',
        'subtitle',
        'Choose your class. Armor boosts your stats while your look stays true for future Skins — only your weapon visibly changes. Battle monsters and rival bot raiders, then tear an extraction rift.'
      )
    );

    const grid = el('div', 'class-grid');
    (['player', 'z_archer', 'wizard'] as PlayerClassId[]).forEach((cid, i) => {
      const meta = CLASS_META[cid];
      const card = el('button', 'class-card');
      card.type = 'button';
      card.dataset.classId = cid;
      card.style.setProperty('--cls-color', meta.colorHex);
      card.innerHTML = `
        <div class="class-key">${i + 1}</div>
        <div class="class-name">${meta.title}</div>
        <div class="class-sub">${meta.subtitle}</div>
        <div class="class-weapon">${meta.weaponLabel} · RMB ${meta.heavyLabel}</div>
        <div class="class-skills"><span>Q</span> ${meta.skills.q} · <span>E</span> ${meta.skills.e} · <span>R</span> ${meta.skills.r}</div>
      `;
      card.addEventListener('click', () => this.actions.onSelectClass(cid));
      grid.append(card);
    });
    pickerCard.append(grid);

    // Epic 2: Bot Squadmates & Rival Bot Raiders practice bar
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

    pickerCard.append(
      el(
        'div',
        'picker-hint',
        this.input.isTouchMode
          ? 'Touch twin-stick enabled · Tap a class to enter the dungeon'
          : 'WASD Move · Mouse Aim · LMB Light · RMB Heavy · Q/E/R Skills · Shift Dodge · F Loot/Extract · Tab Gear'
      )
    );
    this.pickerScreen.append(pickerCard);

    // 2. Pause / Reset Menu Screen (Esc or Menu button)
    this.pauseScreen = el('div', 'screen');
    this.pauseScreen.id = 'pause-screen';
    const pauseCard = el('div', 'modal-card pause-card');
    pauseCard.append(
      el('div', 'eyebrow', 'THE SUNKEN VAULT · PAUSED'),
      el('h1', 'brand-title', 'MENU'),
      el('p', 'subtitle', 'Resume your delve, restart fresh with the same class, or return to the main menu to switch classes.')
    );
    const pauseBtns = el('div', 'pause-actions');
    const resumeBtn = el('button', 'action-btn', 'Resume (Esc)');
    resumeBtn.type = 'button';
    resumeBtn.id = 'pause-resume-btn';
    resumeBtn.addEventListener('click', () => this.actions.onTogglePause());

    const restartBtn = el('button', 'action-btn secondary', 'Restart Raid');
    restartBtn.type = 'button';
    restartBtn.id = 'pause-restart-btn';
    restartBtn.addEventListener('click', () => this.actions.onRestartRaid());

    const menuBtn = el('button', 'action-btn secondary', 'Main Menu / Change Class');
    menuBtn.type = 'button';
    menuBtn.id = 'pause-mainmenu-btn';
    menuBtn.addEventListener('click', () => this.actions.onReturnToMenu());

    this.pauseMuteBtn = el('button', 'pill-btn pause-mute-btn', 'Audio: ON (M)');
    this.pauseMuteBtn.type = 'button';
    this.pauseMuteBtn.addEventListener('click', () => this.actions.onToggleMute());

    pauseBtns.append(resumeBtn, restartBtn, menuBtn, this.pauseMuteBtn);
    pauseCard.append(
      pauseBtns,
      el('div', 'picker-hint', 'WASD Move · Mouse Aim · LMB Light · RMB Heavy · Q/E/R Skills · Shift Dodge · F Loot/Extract · Tab Gear')
    );
    this.pauseScreen.append(pauseCard);

    // 3. Outcome Screen (Extracted / Fallen)
    this.outcomeScreen = el('div', 'screen');
    this.outcomeScreen.id = 'outcome-screen';
    const outCard = el('div', 'modal-card outcome-card');
    this.outcomeTitle = el('h1', 'brand-title', 'EXTRACTED');
    this.outcomeSub = el('p', 'subtitle', '');
    this.outcomeStats = el('div', 'outcome-stats');
    this.outcomeItems = el('div', 'outcome-items');
    const diveBtn = el('button', 'action-btn', 'Dive Again');
    diveBtn.type = 'button';
    diveBtn.id = 'dive-again-btn';
    diveBtn.addEventListener('click', () => this.actions.onDiveAgain());
    outCard.append(this.outcomeTitle, this.outcomeSub, this.outcomeStats, this.outcomeItems, diveBtn);
    this.outcomeScreen.append(outCard);

    // 3. In-Raid HUD Layer
    this.raidLayer = el('div', `raid-hud${this.input.isTouchMode ? ' touch-mode' : ''}`);
    this.raidLayer.id = 'raid-hud';

    // Top-left vitals panel
    const topLeft = el('div', 'hud-panel hud-tl');
    const badgeRow = el('div', 'badge-row');
    this.classBadge = el('span', 'badge class-badge', 'Swordmaster');
    this.roomBadge = el('span', 'badge room-badge', 'Entry Vestibule');
    badgeRow.append(this.classBadge, this.roomBadge);

    const hpRow = this.makeBar('HP', 'hp-fill');
    this.hpFill = hpRow.fill;
    this.hpVal = hpRow.val;

    const stamRow = this.makeBar('STM', 'stam-fill');
    this.stamFill = stamRow.fill;
    this.stamVal = stamRow.val;

    const manaRow = this.makeBar('MNA', 'mana-fill');
    this.manaRow = manaRow.row;
    this.manaFill = manaRow.fill;
    this.manaVal = manaRow.val;

    this.gearStrip = el('div', 'gear-strip');
    this.squadPanel = el('div', 'squad-panel hidden');
    topLeft.append(badgeRow, hpRow.row, stamRow.row, manaRow.row, this.gearStrip, this.squadPanel);

    // Top-right raid stats panel
    const topRight = el('div', 'hud-panel hud-tr');
    const statsRow = el('div', 'stats-row');
    this.killsVal = this.makeStat(statsRow, 'Slain', '0');
    const raidersStat = el('div', 'stat-box hidden');
    raidersStat.append(el('span', 'stat-k', 'Rivals'));
    this.raidersVal = el('span', 'stat-v', '0');
    raidersStat.append(this.raidersVal);
    statsRow.append(raidersStat);
    this.raidersBox = raidersStat;
    this.haulVal = this.makeStat(statsRow, 'Haul', '0g');
    this.timerVal = this.makeStat(statsRow, 'Time', '0:00');
    this.fogBtn = el('button', 'pill-btn active', 'Torch');
    this.fogBtn.type = 'button';
    this.fogBtn.id = 'fog-toggle-btn';
    this.fogBtn.addEventListener('click', () => this.actions.onToggleFog());
    this.camBtn = el('button', 'pill-btn', 'Cam');
    this.camBtn.type = 'button';
    this.camBtn.id = 'cam-tuner-btn';
    this.camBtn.title = 'Camera Tuner (C)';
    this.camBtn.addEventListener('click', () => this.actions.onToggleCameraTuner?.());
    const bagBtn = el('button', 'pill-btn', 'Gear');
    bagBtn.type = 'button';
    bagBtn.id = 'bag-toggle-btn';
    bagBtn.addEventListener('click', () => this.actions.onToggleBag());
    const hudMenuBtn = el('button', 'pill-btn', 'Menu');
    hudMenuBtn.type = 'button';
    hudMenuBtn.id = 'hud-menu-btn';
    hudMenuBtn.addEventListener('click', () => this.actions.onTogglePause());
    const btnCol = el('div', 'tr-btns');
    btnCol.append(this.fogBtn, this.camBtn, bagBtn, hudMenuBtn);
    topRight.append(statsRow, btnCol);

    // Boss bar (top center)
    this.bossBar = el('div', 'boss-bar hidden');
    const bossHeader = el('div', 'boss-header');
    bossHeader.append(el('span', 'boss-name', 'BELLWARDEN · VAULT KEEPER'));
    this.bossHpText = el('span', 'boss-hp', '6000/6000');
    bossHeader.append(this.bossHpText);
    const bossTrack = el('div', 'boss-track');
    this.bossFill = el('div', 'boss-fill');
    bossTrack.append(this.bossFill);
    this.bossBar.append(bossHeader, bossTrack);

    // Banner & Interact prompt
    this.bannerEl = el('div', 'raid-banner');
    this.promptEl = el('button', 'interact-prompt hidden');
    this.promptEl.type = 'button';
    this.promptEl.addEventListener('click', () => this.actions.onInteract());

    // Bottom skill bar (Desktop)
    this.skillBar = el('div', 'skill-bar');
    const makeSkill = (key: string, label: string, onClick: () => void) => {
      const btn = el('button', 'skill-slot');
      btn.type = 'button';
      const k = el('span', 'sk-key', key);
      const name = el('span', 'sk-name', label);
      const cd = el('span', 'sk-cd', '');
      btn.append(k, name, cd);
      btn.addEventListener('click', onClick);
      this.skillBar.append(btn);
      return { btn, cd, name };
    };
    this.skillSlots = {
      q: makeSkill('Q', 'Skill Q', () => this.input.queueCmd(CMD.SKILL_Q)),
      e: makeSkill('E', 'Skill E', () => this.input.queueCmd(CMD.SKILL_E)),
      r: makeSkill('R', 'Skill R', () => this.input.queueCmd(CMD.SKILL_R)),
      tonic: makeSkill('H', 'Tonic', () => this.input.queueCmd(CMD.TONIC)),
    };

    // Loot & Gear Drawer
    this.lootDrawer = el('div', 'hud-panel loot-drawer hidden');
    const lootHeader = el('div', 'loot-header');
    this.lootTitle = el('span', 'loot-title', 'VAULT CHEST');
    const closeBtn = el('button', 'pill-btn', '×');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.actions.onCloseChest());
    lootHeader.append(this.lootTitle, closeBtn);
    this.lootList = el('div', 'loot-list');
    this.lootDrawer.append(lootHeader, this.lootList);

    // Touch controls layer
    this.touchLayer = this.buildTouchControls();

    this.raidLayer.append(
      topLeft,
      topRight,
      this.bossBar,
      this.bannerEl,
      this.promptEl,
      this.skillBar,
      this.lootDrawer,
      this.touchLayer
    );

    this.root.append(this.raidLayer, this.pickerScreen, this.pauseScreen, this.outcomeScreen);
  }

  private makeBar(label: string, fillClass: string) {
    const row = el('div', 'bar-row');
    const lbl = el('span', 'bar-lbl', label);
    const track = el('div', 'bar-track');
    const fill = el('div', `bar-fill ${fillClass}`);
    track.append(fill);
    const val = el('span', 'bar-val', '100/100');
    row.append(lbl, track, val);
    return { row, fill, val };
  }

  private makeStat(parent: HTMLElement, label: string, initial: string): HTMLElement {
    const box = el('div', 'stat-box');
    const k = el('span', 'stat-k', label);
    const v = el('span', 'stat-v', initial);
    box.append(k, v);
    parent.append(box);
    return v;
  }

  private buildTouchControls(): HTMLElement {
    const layer = el('div', 'touch-layer');
    layer.id = 'touch-controls';
    if (!this.input.isTouchMode) {
      layer.classList.add('hidden');
      return layer;
    }

    // Left virtual move joystick
    const movePad = el('div', 'stick-pad stick-left');
    const moveKnob = el('div', 'stick-knob');
    movePad.append(moveKnob);
    this.wireStick(movePad, moveKnob, (nx, nz) => this.input.setTouchMove(nx, nz));

    // Right action arc + attack pad
    const rightGroup = el('div', 'touch-right-group');

    const aimPad = el('div', 'stick-pad stick-right');
    const aimKnob = el('div', 'stick-knob aim-knob');
    aimKnob.textContent = 'ATK';
    aimPad.append(aimKnob);
    this.wireStick(
      aimPad,
      aimKnob,
      (nx, nz, active) => {
        this.input.setTouchAim(nx, nz, active);
        this.input.setTouchAttack(active);
      }
    );

    const arc = el('div', 'touch-arc');
    const addTouchBtn = (label: string, cls: string, onDown: () => void, onUp?: () => void) => {
      const b = el('button', `touch-btn ${cls}`, label);
      b.type = 'button';
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.classList.add('pressed');
        onDown();
      });
      b.addEventListener('pointerup', () => {
        b.classList.remove('pressed');
        onUp?.();
      });
      b.addEventListener('pointercancel', () => {
        b.classList.remove('pressed');
        onUp?.();
      });
      arc.append(b);
    };

    addTouchBtn('Q', 'tb-q', () => this.input.queueCmd(CMD.SKILL_Q));
    addTouchBtn('E', 'tb-e', () => this.input.queueCmd(CMD.SKILL_E));
    addTouchBtn('R', 'tb-r', () => this.input.queueCmd(CMD.SKILL_R));
    addTouchBtn('DASH', 'tb-dash', () => this.input.triggerDodge());
    addTouchBtn(
      'HVY',
      'tb-hvy',
      () => this.input.setTouchHeavy(true),
      () => this.input.setTouchHeavy(false)
    );
    addTouchBtn('USE', 'tb-use', () => this.actions.onInteract());

    rightGroup.append(arc, aimPad);
    layer.append(movePad, rightGroup);
    return layer;
  }

  private wireStick(
    pad: HTMLElement,
    knob: HTMLElement,
    cb: (nx: number, nz: number, active: boolean) => void
  ): void {
    let activeId: number | null = null;
    const maxR = 36;
    const update = (clientX: number, clientY: number) => {
      const rect = pad.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const d = Math.hypot(dx, dy);
      if (d > maxR) {
        dx = (dx / d) * maxR;
        dy = (dy / d) * maxR;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      cb(dx / maxR, dy / maxR, true);
    };
    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      activeId = e.pointerId;
      pad.setPointerCapture(e.pointerId);
      update(e.clientX, e.clientY);
    });
    pad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activeId) return;
      update(e.clientX, e.clientY);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== activeId) return;
      activeId = null;
      knob.style.transform = 'translate(0px, 0px)';
      cb(0, 0, false);
    };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', end);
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

  public setBotConfig(config: BotRaidConfig): void {
    this.botConfig = { ...config };
    this.syncBotConfigButtons();
  }

  render(s: HudState): void {
    if (s.botConfig) {
      const changed =
        s.botConfig.allyCount !== this.botConfig.allyCount ||
        s.botConfig.rivalCount !== this.botConfig.rivalCount ||
        s.botConfig.difficulty !== this.botConfig.difficulty;
      if (changed) {
        this.botConfig = { ...s.botConfig };
        this.syncBotConfigButtons();
      }
    }
    const showPick = s.phase === 'pick';
    const showOutcome = s.phase === 'extracted' || s.phase === 'fallen';
    const showPause = s.phase === 'playing' && s.paused;
    this.pickerScreen.classList.toggle('show', showPick);
    this.pauseScreen.classList.toggle('show', showPause);
    this.outcomeScreen.classList.toggle('show', showOutcome);
    this.raidLayer.classList.toggle('hidden', showPick);
    this.pauseMuteBtn.textContent = s.muted ? 'Audio: MUTED (M)' : 'Audio: ON (M)';
    this.pauseMuteBtn.classList.toggle('active', !s.muted);

    if (showOutcome) {
      const ok = s.phase === 'extracted';
      this.outcomeTitle.textContent = ok ? 'EXTRACTED' : 'FALLEN IN THE VAULT';
      this.outcomeTitle.className = `brand-title ${ok ? 'ok' : 'fail'}`;
      this.outcomeSub.textContent = ok
        ? 'You tore the rift and escaped the Sunken Vault with your haul.'
        : 'The Vault claimed your delve. Gear up and dive again.';
      const mins = Math.floor(s.elapsedSec / 60);
      const secs = Math.floor(s.elapsedSec % 60)
        .toString()
        .padStart(2, '0');
      this.outcomeStats.innerHTML = `
        <div><span>Class</span><strong>${CLASS_META[s.classId].title}</strong></div>
        <div><span>Haul Value</span><strong>${ok ? s.haulValue : 0}g</strong></div>
        <div><span>Slain</span><strong>${s.kills}</strong></div>
        <div><span>Time</span><strong>${mins}:${secs}</strong></div>
      `;
      const items = s.inventory?.bag ?? [];
      this.outcomeItems.innerHTML = ok
        ? items.length
          ? `<div class="haul-label">EXTRACTED LOOT</div>` +
            items.map((it) => `<span class="haul-chip">${it.displayName} (${it.value}g)</span>`).join('')
          : `<div class="haul-label">Escaped safely with equipped gear</div>`
        : `<div class="haul-label">Unsecured bag lost in the Sunken Vault</div>`;
      return;
    }

    const meta = CLASS_META[s.classId];
    this.classBadge.textContent = meta.title;
    this.classBadge.style.borderColor = meta.colorHex;
    this.roomBadge.textContent = s.roomName;

    if (s.hero) {
      const hpPct = Math.max(0, Math.min(100, (s.hero.hp / Math.max(1, s.hero.maxHp)) * 100));
      this.hpFill.style.width = `${hpPct.toFixed(1)}%`;
      this.hpVal.textContent = `${Math.ceil(s.hero.hp)}/${Math.ceil(s.hero.maxHp)}`;

      const stamPct = Math.max(0, Math.min(100, s.hero.stamina));
      this.stamFill.style.width = `${stamPct.toFixed(1)}%`;
      this.stamVal.textContent = `${Math.round(s.hero.stamina)}`;

      const usesMana = s.classId === 'wizard' || s.classId === 'z_archer';
      this.manaRow.classList.toggle('hidden', !usesMana);
      if (usesMana) {
        const maxMana = s.classId === 'wizard' ? 160 : 120;
        const manaPct = Math.max(0, Math.min(100, (s.hero.mana / maxMana) * 100));
        this.manaFill.style.width = `${manaPct.toFixed(1)}%`;
        this.manaVal.textContent = `${Math.round(s.hero.mana)}`;
      }
    }

    // Equipped weapon & tonics strip (Epic 1: weapon-only visuals; armor stats tracked in pack)
    if (s.inventory) {
      const w = s.inventory.worn;
      const sig = `${w.weapon ?? ''}|${s.inventory.potions}|${s.inventory.armourPermille}`;
      if (sig !== this.lastGearSignature) {
        this.lastGearSignature = sig;
        const pretty = (id?: string) => (id ? id.replace(/_/g, ' ') : '—');
        this.gearStrip.innerHTML = `
          <span class="gear-pill" title="Equipped Weapon (Visible 3D)">⚔ ${pretty(w.weapon)}</span>
          <span class="gear-pill" title="Tonics">🧪 ×${s.inventory.potions}</span>
        `;
      }
    }

    // Epic 2: Allied Squadmates panel + Rival Raiders alive counter
    const players = s.players ?? [];
    const allies = players.filter((p) => p.isBot && p.team === 1);
    const rivals = players.filter((p) => p.isBot && p.team >= 2);
    const rivalsAlive = rivals.filter((p) => p.alive && !p.extracted).length;
    this.raidersBox.classList.toggle('hidden', rivals.length === 0);
    if (rivals.length > 0) {
      this.raidersVal.textContent = `${rivalsAlive}/${rivals.length}`;
    }

    this.squadPanel.classList.toggle('hidden', allies.length === 0);
    if (allies.length > 0) {
      const squadSig = allies
        .map((a) => `${a.actorId}:${Math.ceil(a.hp)}:${a.alive ? 1 : 0}:${a.downed ? 1 : 0}:${a.extracted ? 1 : 0}`)
        .join('|');
      if (squadSig !== this.lastSquadSignature) {
        this.lastSquadSignature = squadSig;
        this.squadPanel.innerHTML = allies
          .map((a) => {
            const pct = a.maxHp > 0 ? Math.max(0, Math.min(100, (a.hp / a.maxHp) * 100)) : 0;
            const status = a.extracted
              ? 'EXTRACTED'
              : !a.alive
                ? 'FALLEN'
                : a.downed
                  ? 'DOWNED'
                  : `${Math.ceil(a.hp)} HP`;
            return `
              <div class="squad-row${!a.alive ? ' dead' : a.downed ? ' downed' : ''}">
                <span class="squad-name">${a.name}</span>
                <div class="squad-track"><div class="squad-fill" style="width:${pct.toFixed(1)}%"></div></div>
                <span class="squad-stat">${status}</span>
              </div>
            `;
          })
          .join('');
      }
    }

    this.killsVal.textContent = String(s.kills);
    this.haulVal.textContent = `${s.haulValue}g`;
    const mins = Math.floor(s.elapsedSec / 60);
    const secs = Math.floor(s.elapsedSec % 60)
      .toString()
      .padStart(2, '0');
    this.timerVal.textContent = `${mins}:${secs}`;
    this.fogBtn.classList.toggle('active', s.torchFog);
    this.fogBtn.textContent = s.fogButtonLabel ?? (s.torchFog ? 'Torch: ON' : 'Torch: OFF');
    this.camBtn.classList.toggle('active', Boolean(s.cameraTunerOpen));

    // Boss bar
    const showBoss = s.bossAlive && s.roomName === 'Vault Sanctum';
    this.bossBar.classList.toggle('hidden', !showBoss);
    if (showBoss) {
      const bpct = Math.max(0, Math.min(100, (s.bossHp / Math.max(1, s.bossMaxHp)) * 100));
      this.bossFill.style.width = `${bpct.toFixed(1)}%`;
      this.bossHpText.textContent = `${Math.ceil(s.bossHp)} / ${Math.ceil(s.bossMaxHp)}`;
    }

    // Skill bar labels & cooldowns
    this.skillSlots.q.name.textContent = meta.skills.q;
    this.skillSlots.e.name.textContent = meta.skills.e;
    this.skillSlots.r.name.textContent = meta.skills.r;
    this.skillSlots.tonic.name.textContent = `Tonic (${s.inventory?.potions ?? 0})`;
    const setCd = (slot: { btn: HTMLElement; cd: HTMLElement }, ticks: number) => {
      const onCd = ticks > 0;
      slot.btn.classList.toggle('on-cd', onCd);
      slot.cd.textContent = onCd ? `${(ticks / 60).toFixed(1)}s` : '';
    };
    setCd(this.skillSlots.q, s.cooldowns.q);
    setCd(this.skillSlots.e, s.cooldowns.e);
    setCd(this.skillSlots.r, s.cooldowns.r);
    setCd(this.skillSlots.tonic, s.cooldowns.tonic);

    // Banner
    if (s.bannerText) {
      this.bannerEl.textContent = s.bannerText;
      this.bannerEl.classList.add('show');
    } else {
      this.bannerEl.classList.remove('show');
    }

    // Extraction seam active channel status overrides prompt cleanly
    const channelingSeam = s.seams.find((sm) => sm.state === SEAM_STATE.CHANNELING);
    const openSeam = s.seams.find((sm) => sm.state === SEAM_STATE.OPEN);
    let prompt = s.interactPrompt;
    if (channelingSeam) {
      prompt = `TEARING EXTRACTION RIFT… ${Math.round(channelingSeam.channelProgress * 100)}%`;
    } else if (openSeam && !prompt) {
      prompt = `EXTRACTION RIFT OPEN · STEP INSIDE (${Math.ceil(openSeam.openTicksLeft / 60)}s)`;
    }
    this.promptEl.classList.toggle('hidden', !prompt);
    if (prompt) this.promptEl.textContent = prompt;

    // Loot / Bag drawer
    const showDrawer = Boolean(s.activeChest || s.activeBody || s.bagOpen);
    this.lootDrawer.classList.toggle('hidden', !showDrawer);
    if (showDrawer) {
      this.renderLootDrawer(s.activeChest, s.activeBody ?? null, s.inventory);
    }
  }

  private renderLootDrawer(
    chest: ChestContainerInfo | null,
    body: BodyContainerInfo | null,
    inv: HeroInventoryInfo | null
  ): void {
    const chestSig = chest
      ? `C:${chest.index}:${chest.scanning}:${chest.slots.map((x) => `${x.slot}-${x.itemId}-${x.revealed}`).join(',')}`
      : 'C:none';
    const bodySig = body
      ? `D:${body.index}:${body.scanning}:${body.slots.map((x) => `${x.slot}-${x.itemId}-${x.revealed}`).join(',')}`
      : 'D:none';
    const bagSig = inv
      ? `B:${inv.bag.map((x) => `${x.slot}-${x.itemId}-${x.count}`).join(',')}:${inv.worn.weapon ?? ''}:${inv.worn.head ?? ''}:${inv.worn.body ?? ''}`
      : 'B:none';
    const sig = `${chestSig}|${bodySig}|${bagSig}`;
    if (sig === this.lastLootSignature) return;
    this.lastLootSignature = sig;

    this.lootList.innerHTML = '';

    if (chest) {
      this.lootTitle.textContent = chest.scanning ? 'SEARCHING CHEST…' : 'VAULT CHEST';
      if (chest.slots.length === 0) {
        this.lootList.append(el('div', 'loot-empty', 'Chest is empty'));
      } else {
        for (const item of chest.slots) {
          const row = el('div', `loot-row tier-${Math.min(5, Math.max(1, item.tier))}`);
          if (!item.revealed) {
            row.innerHTML = `<span class="loot-name dim">Scanning item…</span>`;
          } else {
            const nameEl = el('span', 'loot-name', `${item.displayName} (${item.value}g)`);
            const takeBtn = el('button', 'pill-btn take-btn', 'Take');
            takeBtn.type = 'button';
            takeBtn.addEventListener('click', () => this.actions.onTakeChestItem(chest.index, item.slot));
            row.append(nameEl, takeBtn);
          }
          this.lootList.append(row);
        }
      }
    } else if (body) {
      this.lootTitle.textContent = body.scanning
        ? `SEARCHING ${body.ownerName.toUpperCase()}…`
        : `FALLEN RAIDER · ${body.ownerName.toUpperCase()}`;
      if (body.slots.length === 0) {
        this.lootList.append(el('div', 'loot-empty', 'Body has been picked clean'));
      } else {
        for (const item of body.slots) {
          const row = el('div', `loot-row tier-${Math.min(5, Math.max(1, item.tier))}`);
          if (!item.revealed) {
            row.innerHTML = `<span class="loot-name dim">Searching kit…</span>`;
          } else {
            const nameEl = el('span', 'loot-name', `${item.displayName} (${item.value}g)`);
            const takeBtn = el('button', 'pill-btn take-btn', 'Take');
            takeBtn.type = 'button';
            takeBtn.addEventListener('click', () => this.actions.onTakeBodyItem?.(body.index, item.slot));
            row.append(nameEl, takeBtn);
          }
          this.lootList.append(row);
        }
      }
    } else {
      this.lootTitle.textContent = 'DELVE PACK & LOADOUT';
    }

    if (inv && inv.bag.length > 0) {
      const divider = el('div', 'loot-subhead', 'PACK (WEAPON SWAPS 3D RIG · ARMOR BOOSTS STATS)');
      this.lootList.append(divider);
      for (const item of inv.bag) {
        const row = el('div', `loot-row tier-${Math.min(5, Math.max(1, item.tier))}`);
        const label = item.count > 1 ? `${item.displayName} ×${item.count}` : item.displayName;
        row.append(el('span', 'loot-name', `${label} · ${item.value}g`));
        if (item.wornSlot && item.wornSlot !== 'utility' && item.kind !== 'shield') {
          const eqBtn = el('button', 'pill-btn equip-btn', 'Equip');
          eqBtn.type = 'button';
          eqBtn.addEventListener('click', () => this.actions.onEquipBagSlot(item.slot));
          row.append(eqBtn);
        }
        this.lootList.append(row);
      }
    } else if (!chest && !body) {
      this.lootList.append(el('div', 'loot-empty', 'Pack empty — loot chests or fallen rival raiders'));
    }
  }
}
