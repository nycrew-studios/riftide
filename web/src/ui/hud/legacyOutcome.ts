// The plain Extracted / Fallen card used when no `MetaBackend` supplies the settlement overlay (moved out of hud.ts to keep it under 600 lines).
import { CLASS_META } from '../../sim/types';
import { UI_ICONS } from '../icons';
import type { HudState } from '../hud';

export interface LegacyOutcomeEls {
  title: HTMLElement;
  sub: HTMLElement;
  stats: HTMLElement;
  items: HTMLElement;
}

export function renderLegacyOutcome(e: LegacyOutcomeEls, s: HudState): void {
  const ok = s.phase === 'extracted';
  e.title.textContent = ok ? 'EXTRACTED' : 'FALLEN IN THE VAULT';
  e.title.className = `brand-title ${ok ? 'ok' : 'fail'}`;
  e.sub.textContent = ok
    ? 'You tore the rift and escaped with your haul.'
    : 'The dungeon claimed your delve. Any valuable in your Safe Pocket (Slot 0) was recovered.';
  const mins = Math.floor(s.elapsedSec / 60);
  const secs = Math.floor(s.elapsedSec % 60)
    .toString()
    .padStart(2, '0');
  const safeItem = s.inventory?.bag.find((it) => it.slot === (s.inventory?.safeSlot ?? 0));
  const safeVal = safeItem && safeItem.kind === 'valuable' ? safeItem.value * safeItem.count : 0;
  e.stats.innerHTML = `
        <div><span>Class</span><strong>${CLASS_META[s.classId].title}</strong></div>
        <div><span>Haul Value</span><strong>${ok ? s.haulValue : safeVal}g</strong></div>
        <div><span>Slain</span><strong>${s.kills}</strong></div>
        <div><span>Time</span><strong>${mins}:${secs}</strong></div>
      `;
  const items = s.inventory?.bag ?? [];
  e.items.innerHTML = ok
    ? items.length
      ? `<div class="haul-label">EXTRACTED LOOT</div>` +
        items.map((it) => `<span class="haul-chip">${it.displayName}${it.count > 1 ? ` ×${it.count}` : ''} (${it.value}g)</span>`).join('')
      : `<div class="haul-label">Escaped safely with equipped gear</div>`
    : safeItem && safeItem.kind === 'valuable'
      ? `<div class="haul-label meta-head-with-ico">${UI_ICONS.lock(12)} SAFE POCKET RECOVERED</div><span class="haul-chip">${safeItem.displayName} (${safeItem.value}g)</span>`
      : `<div class="haul-label">Unsecured bag lost in the dungeon</div>`;
}
