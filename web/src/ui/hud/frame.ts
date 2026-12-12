// The player frame (bottom-left; top-left on touch): hex medallion, class name, HP with the SPEC-0002 regen ghost, stamina,
// mana for casters, buff chips and the carry line. Elements keep their old class names where a gate reads them
// (`.hp-fill`, `.hp-regen-ghost`, `.regen-pill`). Per-frame writes touch only `width` and `textContent`.
import { CLASS_META, type ActorSnapshot, type HeroInventoryInfo, type PlayerClassId, type RaidStatusInfo } from '../../sim/types';
import { UI_ICONS } from '../icons';
import { heroPortraitUrl } from '../art';
import { getSkinById, resolveEquippedSkinId } from '../../meta/skinsCatalog';
import { playerClassToServer } from '../../meta/catalog';
import type { ServerClassId } from '../../meta/types';
import { HeroHpBar } from '../hpBar';
import { el, setText } from './dom';

/** Max mana per caster class, for the mana bar's width (display only: the sim owns the real pool). */
const MANA_MAX: Partial<Record<PlayerClassId, number>> = { wizard: 160, z_archer: 120 };

interface BarParts {
  bar: HTMLElement;
  fill: HTMLElement;
}

function makeBar(kind: 'hp' | 'stam' | 'mana'): BarParts {
  const bar = el('div', `rc-bar hud-bar hud-bar--${kind}`);
  const track = el('div', 'hud-bar__track');
  const fill = el('div', `bar-fill ${kind}-fill`);
  track.append(fill);
  bar.append(track);
  return { bar, fill };
}

/** Buff / debuff chips for the active statuses: a pure function of the raid status, so it is easy to test. */
interface StatusChip {
  tone: 'buff' | 'debuff';
  text: string;
  id?: string;
}

export function statusChips(
  rs: Pick<RaidStatusInfo, 'precisionStacks' | 'camoTicks' | 'statuses' | 'marks'> | null | undefined,
  spectating = false,
): StatusChip[] {
  if (!rs) return [];
  const out: StatusChip[] = [];
  // SPEC-0022 AC-14. Only the viewer's anonymous flag can enable this tag.
  if (!spectating && rs.marks?.marked) out.push({ id: 'marked-status', tone: 'debuff', text: 'Marked' });
  if (rs.precisionStacks > 0) out.push({ tone: 'buff', text: `PRECISION ×${rs.precisionStacks}` });
  if (rs.camoTicks > 0) out.push({ tone: 'buff', text: `CAMO ${(rs.camoTicks / 60).toFixed(1)}s` });
  for (const st of rs.statuses) {
    out.push({ tone: st.type === 'slow' ? 'debuff' : 'buff', text: `${st.type.toUpperCase()} ${(st.ticksLeft / 60).toFixed(1)}s` });
  }
  return out;
}

export interface FrameRender {
  spectating: boolean;
  classId: PlayerClassId;
  roomName: string;
  hero: ActorSnapshot | null;
  inventory: HeroInventoryInfo | null;
  raidStatus: RaidStatusInfo | null | undefined;
  equippedSkins: Parameters<typeof resolveEquippedSkinId>[1] | undefined;
}

export class HudFrame {
  readonly element: HTMLElement;
  private readonly crest: HTMLElement;
  private readonly nameEl: HTMLElement;
  private readonly roomEl: HTMLElement;
  private readonly hpNum: HTMLElement;
  private readonly hp: HeroHpBar;
  private readonly stam: BarParts;
  private readonly mana: BarParts;
  private readonly statusPills: HTMLElement;
  private readonly gearStrip: HTMLElement;
  private lastCrestSig = '';
  private lastGearSig = '';
  private lastStatusSig = '';

  constructor() {
    this.element = el('div', 'hud-bl');
    const frame = el('div', 'hud-pframe');
    this.crest = el('div', 'rc-medallion rc-medallion--self hud-hero-crest');
    const body = el('div', 'hud-pframe__body');
    const top = el('div', 'hud-pframe__top');
    this.nameEl = el('h2', 'hud-pframe__name', 'Swordmaster');
    this.roomEl = el('span', 'hud-pframe__room', '');
    this.hpNum = el('span', 'hud-hpnum bar-val', '');
    top.append(this.nameEl, this.hpNum);
    const hp = makeBar('hp');
    this.hp = new HeroHpBar(hp.fill, this.hpNum, top);
    this.stam = makeBar('stam');
    this.mana = makeBar('mana');
    this.mana.bar.classList.add('hidden');
    this.statusPills = el('div', 'status-pills hidden');
    this.gearStrip = el('div', 'gear-strip');
    const foot = el('div', 'hud-pframe__foot');
    foot.append(this.gearStrip, this.roomEl);
    body.append(top, hp.bar, this.stam.bar, this.mana.bar, this.statusPills, foot);
    frame.append(this.crest, body);
    this.element.append(frame);
  }

  /** Downed look: the portrait greys (`.is-down`). */
  setDowned(downed: boolean): void {
    this.crest.classList.toggle('is-down', downed);
  }

  render(s: FrameRender): void {
    const meta = CLASS_META[s.classId];
    setText(this.nameEl, meta.title);
    setText(this.roomEl, s.roomName);
    const srvCls: ServerClassId = playerClassToServer(s.classId);
    const skinId = s.equippedSkins ? resolveEquippedSkinId(srvCls, s.equippedSkins) : '';
    const crestSig = `${srvCls}:${skinId}`;
    if (this.lastCrestSig !== crestSig) {
      this.lastCrestSig = crestSig;
      this.crest.innerHTML = `<img class="hud-hero-portrait" src="${heroPortraitUrl(srvCls)}" alt="" draggable="false" />`;
      const accent = skinId ? getSkinById(skinId)?.palette.accent : undefined;
      this.crest.style.setProperty('--rc-ring', accent ?? meta.colorHex);
    }

    if (s.hero) {
      this.hp.render(s.hero);
      const stamW = `${Math.max(0, Math.min(100, s.hero.stamina)).toFixed(1)}%`;
      if (this.stam.fill.style.width !== stamW) this.stam.fill.style.width = stamW;
      const maxMana = MANA_MAX[s.classId];
      this.mana.bar.classList.toggle('hidden', !maxMana);
      if (maxMana) {
        const manaW = `${Math.max(0, Math.min(100, (s.hero.mana / maxMana) * 100)).toFixed(1)}%`;
        if (this.mana.fill.style.width !== manaW) this.mana.fill.style.width = manaW;
      }
    }

    this.renderGear(s);
    this.renderStatus(s.raidStatus, s.spectating);
  }

  /** Weapon, tonics and the carry line. Rebuilt only when its text changes. */
  private renderGear(s: FrameRender): void {
    const inv = s.inventory;
    if (!inv) return;
    const enc = inv.encumbrance ?? 'light';
    const kg = ((inv.carriedGrams ?? 0) / 1000).toFixed(1);
    const weapon = inv.worn.weapon ?? '';
    const sig = `${weapon}|${enc}|${kg}`;
    if (sig === this.lastGearSig) return;
    this.lastGearSig = sig;
    const heavy = enc === 'overweight';
    const tip = heavy ? 'Overweight: slowed movement' : 'Carry weight';
    this.gearStrip.innerHTML = `<span class="gear-pill${heavy ? ' warn' : ''}" title="${tip}">${UI_ICONS.weight(14)} ${kg} kg${heavy ? ' · HEAVY' : ''}</span>`;
  }

  /** Active class passives and statuses by the HP bar (the innate passive stays here, not in the kit bar: SPEC-0013 §8). */
  private renderStatus(rs: RaidStatusInfo | null | undefined, spectating: boolean): void {
    const chips = statusChips(rs, spectating);
    // Rebuild only when the SET of statuses changes; a ticking countdown rewrites its text in place (10 times a second).
    const sig = chips.map((c) => `${c.tone}${c.text.replace(/ [\d.]+s$/, '')}`).join('|');
    if (sig !== this.lastStatusSig) {
      this.lastStatusSig = sig;
      this.statusPills.replaceChildren(
        ...chips.map((c) => {
          const chip = el('span', `status-pill rc-tag ${c.tone === 'buff' ? 'rc-tag--emerald' : 'rc-tag--coral'}`, c.text);
          if (c.id) chip.id = c.id;
          return chip;
        }),
      );
    } else {
      chips.forEach((c, i) => setText(this.statusPills.children[i] as HTMLElement, c.text));
    }
    this.statusPills.classList.toggle('hidden', chips.length === 0);
  }
}
