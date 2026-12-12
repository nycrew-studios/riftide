// Top-left squad rows (one hex medallion, name, ally bar and state per squadmate) and the online telemetry pill.
import { CLASS_META, RAID_PLACE, type NetRaidStatus, type PlayerRosterEntry } from '../../sim/types';
import { playerClassToServer } from '../../meta/catalog';
import { heroPortraitUrl, UI_ART } from '../art';
import { el, setText } from './dom';

/** What a squadmate row says in its state tag (pure, for tests). */
export function squadState(a: PlayerRosterEntry): { text: string; tone: 'ok' | 'down' | 'dead' | 'loot' } {
  if (a.extracted) return { text: 'EXTRACTED', tone: 'ok' };
  if (!a.alive) return { text: 'FALLEN', tone: 'dead' };
  if (a.downed) return { text: 'DOWNED', tone: 'down' };
  if (a.lootingPlace === RAID_PLACE.CHEST || a.lootingPlace === RAID_PLACE.BODY) return { text: 'LOOTING', tone: 'loot' };
  return { text: `${Math.ceil(a.hp)} HP`, tone: 'ok' };
}

interface MateRow {
  row: HTMLElement;
  name: HTMLElement;
  stat: HTMLElement;
  fill: HTMLElement;
  lastPct: string;
  lastClass: string;
}

function rowClass(a: PlayerRosterEntry, tone: string): string {
  return `hud-mate squad-row${!a.alive ? ' dead' : a.downed ? ' downed is-down' : tone === 'loot' ? ' looting' : ''}`;
}

export class HudSquad {
  readonly element: HTMLElement;
  readonly netBadge: HTMLElement;
  private rows: MateRow[] = [];
  private lastIds = '';

  constructor() {
    this.element = el('div', 'hud-squad squad-panel hidden');
    this.netBadge = el('div', 'net-badge rc-tag rc-tag--muted hidden');
  }

  /** Allies of the hero's team, shown as rows. The rows are built when the roster changes; a 1 HP change only updates a bar and a tag in place. */
  render(allies: PlayerRosterEntry[]): void {
    this.element.classList.toggle('hidden', allies.length === 0);
    if (allies.length === 0) return;
    const ids = allies.map((a) => `${a.actorId}:${a.name}:${a.kind}`).join('|');
    if (ids !== this.lastIds) {
      this.lastIds = ids;
      this.rows = allies.map((a) => this.buildRow(a.kind));
      this.element.replaceChildren(...this.rows.map((r) => r.row));
    }
    allies.forEach((a, i) => this.updateRow(this.rows[i], a));
  }

  private buildRow(kind: string): MateRow {
    const row = el('div', 'hud-mate squad-row');
    const pt = el('span', 'rc-medallion rc-medallion--ally hud-mate__pt');
    const portrait = el('img');
    const cls = kind === 'player' || kind === 'z_archer' || kind === 'wizard' ? kind : null;
    portrait.src = cls ? heroPortraitUrl(playerClassToServer(cls)) : UI_ART.emblem;
    portrait.alt = cls ? CLASS_META[cls].title : '';
    portrait.draggable = false;
    pt.append(portrait);
    const body = el('div', 'hud-mate__body');
    const head = el('div', 'hud-mate__head');
    const stat = el('span', 'hud-mate__state squad-stat');
    const name = el('span', 'hud-mate__name squad-name');
    head.append(name, stat);
    const bar = el('div', 'rc-bar rc-bar--ally hud-bar');
    const track = el('div', 'hud-bar__track');
    const fill = el('div', 'bar-fill squad-fill');
    track.append(fill);
    bar.append(track);
    body.append(head, bar);
    row.append(pt, body);
    return { row, name, stat, fill, lastPct: '', lastClass: '' };
  }

  private updateRow(r: MateRow, a: PlayerRosterEntry): void {
    const st = squadState(a);
    setText(r.name, a.name);
    const cls = rowClass(a, st.tone);
    if (cls !== r.lastClass) {
      r.lastClass = cls;
      r.row.className = cls;
    }
    const statCls = `hud-mate__state squad-stat is-${st.tone}`;
    if (r.stat.className !== statCls) r.stat.className = statCls;
    setText(r.stat, st.text);
    const pct = `${(a.maxHp > 0 ? Math.max(0, Math.min(100, (a.hp / a.maxHp) * 100)) : 0).toFixed(1)}%`;
    if (pct !== r.lastPct) {
      r.lastPct = pct;
      r.fill.style.width = pct;
    }
  }

  /** Online telemetry pill (Epic 4C). */
  renderNet(net: NetRaidStatus | null | undefined, reconnecting = false): void {
    // Announce changes in connection state without reading every RTT and tick update.
    if (reconnecting !== this.netBadge.hasAttribute('role')) {
      if (reconnecting) this.netBadge.setAttribute('role', 'status');
      else this.netBadge.removeAttribute('role');
    }
    if (!reconnecting && !net?.active) {
      this.netBadge.classList.add('hidden');
      return;
    }
    this.netBadge.classList.remove('hidden');
    const warn = reconnecting || Boolean(net && (net.stalled || net.mismatches > 0));
    this.netBadge.classList.toggle('rc-tag--coral', warn);
    this.netBadge.classList.toggle('rc-tag--muted', !warn);
    if (reconnecting || !net) {
      setText(this.netBadge, 'Reconnecting…');
      return;
    }
    setText(
      this.netBadge,
      net.ready ? `ONLINE · ${net.rttMs}ms · T${net.confirmedTick}${net.stalled ? ' (SYNC)' : ''}` : 'ONLINE · CONNECTING TO RAID…',
    );
  }
}
