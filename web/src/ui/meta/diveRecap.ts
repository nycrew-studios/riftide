/**
 * Dive · step 3 Dive (SPEC-0015 §3.3): recap rows (Party, Kit, Map, Contracts) that jump to their step or sub-view,
 * and the dive manifest ledger (map, risk bracket, gear score, kit warnings).
 */
import { heroPortraitUrl, itemArtUrl, mapArtUrl } from '../art';
import { kitReadiness } from './diveKit';
import { checksHtml, esc, imageTile, ledgerHtml, listHtml, rowHtml, tileHtml, type DiveCtx, type StepView } from './diveParts';
import { isSquadActivelyQueued } from './diveOnlinePanel';

/** One line for the online queue state, or '' offline. Also the Dive chip sub-line. */
export function queueStateLine(ctx: DiveCtx): string {
  const { snap, me } = ctx;
  if (snap.mode !== 'online') return '';
  if (isSquadActivelyQueued(snap.squad, snap.connectionStatus)) {
    return `Queued · ${Math.max(1, snap.queueSquads)} squad(s) · bot-fill ${snap.queueSecondsLeft}s`;
  }
  if (snap.squad.length > 0) {
    const ready = snap.squad.filter((m) => m.ready).length;
    return `Party ${ready}/${snap.squad.length} ready${me?.ready ? ' · you are ready' : ''}`;
  }
  return snap.queueSquads > 0 ? `${snap.queueSquads} squad(s) queued` : 'Not ready';
}

export function buildRecap(ctx: DiveCtx): StepView {
  const { snap, backend, mapDef, queueMode } = ctx;
  const cls = backend.catalog.classes[snap.save.classId];
  const weaponInst = snap.save.worn.weapon ?? null;
  const weaponDef = weaponInst ? backend.catalog.items.get(weaponInst.id) : null;
  const trios = queueMode === 'trios';
  const readyContracts = snap.mode === 'online' ? 0 : snap.contracts.filter((c) => c.completed && !c.claimed).length;
  const openContracts = snap.contracts.filter((c) => !c.completed && !c.claimed).length;
  const readiness = kitReadiness(snap, backend);
  const kitWarn = readiness.some((c) => c.tone !== 'ok');
  const kitBad = readiness.some((c) => c.tone === 'bad');
  const beltUsed = (['utility_1', 'utility_2', 'utility_3', 'utility_4'] as const).filter((s) => snap.save.worn[s]).length;
  const allies = trios ? Math.min(snap.botConfig.allyCount, 2) : 0;
  const rivals = snap.botConfig.rivalCount;
  const botLine = `${rivals} rival bot${rivals === 1 ? '' : 's'}`;
  const partyLine =
    snap.mode === 'online'
      ? `${esc(cls.label)} + ${Math.max(0, snap.squad.length - 1)} squadmate(s)${trios && snap.fillSquad ? ' · fill on dive' : ''}`
      : `${esc(cls.label)} · ${allies ? allies + (allies === 1 ? ' bot ally' : ' bot allies') : 'No allies'} · ${botLine}`;

  const verb = (t: string) => `<span class="rc-label hub-edit">${t} →</span>`;
  const rows = [
    rowHtml({ state: 'ok', tile: imageTile(heroPortraitUrl(snap.save.classId)), title: `Party · ${trios ? 'Trios' : 'Solos'}`, meta: partyLine, aside: verb('Edit'), attrs: 'data-dive-step="party"' }),
    rowHtml({
      state: kitBad ? 'short' : 'ok',
      tile: tileHtml(weaponDef, weaponInst, { cls: 'hub-rowtile', badge: kitWarn ? ['short', '!'] : undefined, label: 'Worn weapon' }),
      title: `Kit · ${snap.stats.riskGold.toLocaleString('en-US')} g at risk`,
      meta: kitWarn ? esc(readiness.find((c) => c.tone !== 'ok')?.text.replace(/&amp;/g, '&') ?? '') : `All gear has lives to spare · belt ${beltUsed}/4`,
      aside: verb('Check'),
      attrs: 'data-dive-sub="kit"',
    }),
    rowHtml({ state: 'ok', tile: imageTile(mapArtUrl(mapDef.id), 'hub-map-recap'), title: `Map · ${esc(mapDef.name)}`, meta: esc(mapDef.tierLabel), aside: verb('Change'), attrs: 'data-dive-step="map"' }),
    rowHtml({
      state: readyContracts > 0 ? 'ok' : 'locked',
      tile: `<span class="rc-tile hub-rowtile"><img class="rc-tile__art" src="${itemArtUrl('relic')}" alt="" draggable="false"></span>`,
      title: `Contracts · ${readyContracts > 0 ? `${readyContracts} ready to claim` : `${openContracts} open`}`,
      meta: snap.mode === 'online' ? 'The server pays completed contracts after each raid.' : readyContracts > 0 ? 'Claim your reward before you dive.' : 'Open contracts to accept or reroll them. Progress counts on settlement.',
      aside: verb('Open'),
      attrs: 'data-dive-sub="contracts"',
    }),
  ].join('');

  const queueLine = queueStateLine(ctx);
  const ledger = ledgerHtml({
    stamp: heroPortraitUrl(snap.save.classId),
    kicker: 'Dive manifest · check before you go',
    title: `${esc(cls.label)} → ${esc(mapDef.name)}`,
    body: `You risk items worth ${snap.stats.riskGold.toLocaleString('en-US')} g. Only Safe Pocket slot 1 protects valuables and consumables. You drop keys if you fall.`,
    facts: [
      ['Queue', snap.mode === 'online' ? esc(queueLine) : `${trios ? 'Trios' : 'Solos'} · ${botLine}`],
      ['Map', esc(`${mapDef.tierLabel}`)],
      ['Risk', `${snap.stats.riskBracket} bracket · gear score ${snap.stats.gearScore}`],
      ['Exits', esc(mapDef.extractNote)],
    ],
    after: `<hr class="rc-ledger__rule">${checksHtml(readiness)}`,
    flavour: 'Clear the monsters, close the rupture, bring it all home.',
  });
  return { list: listHtml('Dive recap', rows), ledger };
}
