/**
 * Dive · step 2 Map (SPEC-0015 §3.3): map cards and the map ledger, replacing the old map picker modal.
 * Offline, sandbox Trio allies (0–2), rivals (0/2/4/6) and skill sit under the cards. A non-leader sees the leader's pick.
 */
import { MAP_DEFS } from '../../meta/types';
import type { BotDifficulty } from '../../sim/types';
import { mapArtUrl } from '../art';
import { esc, ledgerHtml, type DiveCtx, type StepView } from './diveParts';
import { hubIcon } from './hubIcons';

const ALLIES = [0, 1, 2];
const RIVALS = [0, 2, 4, 6];
const SKILLS: BotDifficulty[] = ['easy', 'normal', 'hard'];

function seg(label: string, key: string, opts: ReadonlyArray<number | string>, cur: number | string): string {
  const buttons = opts
    .map((n) => `<button class="rc-tab" type="button" data-${key}="${n}" aria-pressed="${n === cur}">${typeof n === 'string' ? n[0].toUpperCase() + n.slice(1) : n}</button>`)
    .join('');
  return `<div class="hub-seg"><span class="rc-eyebrow">${label}</span><div class="rc-tabs" role="group" aria-label="${label}">${buttons}</div></div>`;
}

export function buildMapStep(ctx: DiveCtx): StepView {
  const { snap, mapDef, lockedByLeader } = ctx;
  const cards = MAP_DEFS.map((m) => {
    const flag = m.verifiedRaiderRequired
      ? `<span class="rc-tag rc-tag--brass">${hubIcon('check', 'hub-tagicon')}Verified Raider</span>`
      : m.highRisk
        ? `<span class="rc-tag rc-tag--coral">${hubIcon('storm', 'hub-tagicon')}High risk</span>`
        : '';
    const selected = m.id === mapDef.id;
    return `<button class="rc-cut hub-map dive-map-card" type="button" data-map="${m.id}" data-map-id="${m.id}" aria-pressed="${selected}"${lockedByLeader ? ' aria-disabled="true"' : ''}>
      <span class="hub-map__thumb"><img src="${mapArtUrl(m.id)}" alt="" draggable="false" fetchpriority="${selected ? 'high' : 'auto'}" onerror="this.style.visibility='hidden'">${flag}</span>
      <span class="hub-map__name">${esc(m.name)}</span><span class="hub-map__meta">${esc(m.tierLabel)}</span></button>`;
  }).join('');

  const bots =
    snap.mode === 'offline'
      ? `<div class="hub-bots">${seg('Trio allies', 'allies', ALLIES, Math.min(2, snap.botConfig.allyCount))}${seg('Rival bots', 'rivals', RIVALS, snap.botConfig.rivalCount)}${seg('Skill', 'skill', SKILLS, snap.botConfig.difficulty)}<p class="hub-note">Solo raids exclude allies. Rival bots use the selected difficulty.</p></div>`
      : lockedByLeader
        ? '<p class="hub-note">The party leader picks the map. You see their choice here.</p>'
        : '';

  const ledger = ledgerHtml({
    stamp: mapArtUrl(mapDef.id),
    kicker: esc(mapDef.tierLabel),
    title: esc(mapDef.name),
    body: esc(mapDef.description),
    facts: [
      ['Place', esc(mapDef.subtitle)],
      ['Exits', esc(mapDef.extractNote)],
      ['Gear', esc(mapDef.recommendedGear)],
      ...(mapDef.verifiedRaiderRequired ? ([['Gate', 'Verified Raider: sign in to queue online']] as Array<[string, string]>) : []),
      ...(mapDef.allowBotFill === false ? ([['Fill', 'No bot fill on this map']] as Array<[string, string]>) : []),
    ],
  });
  return { list: `<div class="hub-maps" role="group" aria-label="Maps">${cards}</div>`, aux: bots, ledger };
}
