// Top-left squad rows (one hex medallion, name, ally bar and state per squadmate) and the online telemetry pill.
import './hud.css';
import { RAID_PLACE, type NetRaidStatus, type PlayerRosterEntry } from '../../sim/types';
import { el } from './dom';

/** What a squadmate row says in its state tag (pure, for tests). */
export function squadState(a: PlayerRosterEntry): { text: string; tone: 'ok' | 'down' | 'dead' | 'loot' } {
  if (a.extracted) return { text: 'EXTRACTED', tone: 'ok' };
  if (!a.alive) return { text: 'FALLEN', tone: 'dead' };
  if (a.downed) return { text: 'DOWNED', tone: 'down' };
  if (a.lootingPlace === RAID_PLACE.CHEST || a.lootingPlace === RAID_PLACE.BODY) return { text: 'LOOTING', tone: 'loot' };
  return { text: `${Math.ceil(a.hp)} HP`, tone: 'ok' };
}

export class HudSquad {
  readonly element: HTMLElement;
  readonly netBadge: HTMLElement;
  private lastSig = '';

  constructor() {
    this.element = el('div', 'hud-squad squad-panel hidden');
    this.netBadge = el('div', 'net-badge rc-tag rc-tag--muted hidden');
  }

  /** Allies of the hero's team, shown as rows. Rebuilt only when a row's text or bar would change. */
  render(allies: PlayerRosterEntry[]): void {
    this.element.classList.toggle('hidden', allies.length === 0);
    if (allies.length === 0) return;
    const sig = allies
      .map((a) => `${a.actorId}:${Math.ceil(a.hp)}:${a.alive ? 1 : 0}:${a.downed ? 1 : 0}:${a.extracted ? 1 : 0}:${a.lootingPlace ?? -1}`)
      .join('|');
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    this.element.replaceChildren(
      ...allies.map((a) => {
        const st = squadState(a);
        const row = el('div', `hud-mate squad-row${!a.alive ? ' dead' : a.downed ? ' downed is-down' : st.tone === 'loot' ? ' looting' : ''}`);
        const pt = el('span', 'rc-medallion rc-medallion--ally hud-mate__pt');
        const body = el('div', 'hud-mate__body');
        const head = el('div', 'hud-mate__head');
        head.append(el('span', 'hud-mate__name squad-name', a.name), el('span', `hud-mate__state squad-stat is-${st.tone}`, st.text));
        const bar = el('div', 'rc-bar rc-bar--ally');
        const track = el('div', 'hud-bar__track');
        const fill = el('div', 'bar-fill squad-fill');
        const pct = a.maxHp > 0 ? Math.max(0, Math.min(100, (a.hp / a.maxHp) * 100)) : 0;
        fill.style.width = `${pct.toFixed(1)}%`;
        track.append(fill);
        bar.append(track);
        body.append(head, bar);
        row.append(pt, body);
        return row;
      }),
    );
  }

  /** Online telemetry pill (Epic 4C). */
  renderNet(net: NetRaidStatus | null | undefined): void {
    if (!net?.active) {
      this.netBadge.classList.add('hidden');
      return;
    }
    this.netBadge.classList.remove('hidden');
    const warn = net.stalled || net.mismatches > 0;
    this.netBadge.classList.toggle('rc-tag--coral', warn);
    this.netBadge.classList.toggle('rc-tag--muted', !warn);
    this.netBadge.textContent = net.ready
      ? `ONLINE · ${net.rttMs}ms · T${net.confirmedTick}${net.stalled ? ' (SYNC)' : ''}`
      : 'ONLINE · CONNECTING TO RAID…';
  }
}
