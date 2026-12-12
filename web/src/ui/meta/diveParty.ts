/**
 * Dive · step 1 Party (SPEC-0015 §3.3): hero picks and art, queue and fill switch, squad slots,
 * worn-kit strip with Check kit, and the hero ledger. Online, the existing party panel sits beside the ledger.
 */
import { xpProgressInLevel } from '../../meta/rules';
import { getSkinById, resolveEquippedSkinId } from '../../meta/skinsCatalog';
import type { ServerClassId, SquadMemberView, WornSlotName } from '../../meta/types';
import { heroPortraitUrl, heroSplashUrl } from '../art';
import { UI_ICONS } from '../icons';
import { isSquadActivelyQueued, resolvePartyMemberStatus } from './diveOnlinePanel';
import { barHtml, esc, ledgerHtml, tileHtml, type DiveCtx, type StepView } from './diveParts';

export const HERO_ORDER: Array<{ id: ServerClassId; label: string }> = [
  { id: 'sword', label: 'Swordmaster' },
  { id: 'archer', label: 'Ranger' },
  { id: 'wizard', label: 'Mage' },
];
const STRIP_SLOTS: WornSlotName[] = ['weapon', 'head', 'body', 'hands', 'feet'];

function heroLevel(ctx: DiveCtx, id: ServerClassId): number {
  const { snap, backend } = ctx;
  const active = snap.save.classId === id;
  const profile = snap.save.classes?.[id];
  const rawXp = active ? snap.save.xp : (profile?.xp ?? 0);
  const derived = xpProgressInLevel(rawXp, backend.catalog.progression).level;
  return Math.max(derived, active ? snap.save.level : (profile?.level ?? 1));
}

function squadSlots(ctx: DiveCtx): string {
  const { snap, backend, queueMode } = ctx;
  const isOnline = snap.mode === 'online';
  const others = snap.squad.filter((m) => m.name !== snap.save.callsign);
  const squadQueued = isOnline && isSquadActivelyQueued(snap.squad, snap.connectionStatus);
  const self = `<div class="hub-slot"><span class="rc-medallion rc-medallion--sm rc-medallion--self"><img src="${heroPortraitUrl(snap.save.classId)}" alt=""></span><span class="hub-slot__txt"><b>You</b><small>${esc(backend.catalog.classes[snap.save.classId].label)}${queueMode === 'solos' ? ' · solo' : ''}</small></span></div>`;
  if (queueMode === 'solos') return `${self}<p class="hub-note">You enter alone. Switch to Trios to bring allies.</p>`;
  const fill = isOnline && snap.fillSquad && ctx.mapDef.allowBotFill !== false;
  const slot = (idx: number, mate?: SquadMemberView): string => {
    if (mate) {
      const st = isOnline ? resolvePartyMemberStatus(mate.ready, squadQueued, snap.connectionStatus) : null;
      const mateCls = mate.classId ? (backend.catalog.classes[mate.classId]?.label ?? 'Swordmaster') : '';
      return `<div class="hub-slot"><span class="rc-medallion rc-medallion--sm rc-medallion--ally"><img src="${heroPortraitUrl(mate.classId ?? 'sword')}" alt=""></span><span class="hub-slot__txt"><b>${mate.leader ? '★ ' : ''}${esc(mate.name)}</b><small>${esc(mateCls)}${st ? ` · ${st.label}` : ''}</small></span></div>`;
    }
    if (snap.mode === 'offline' && idx <= snap.botConfig.allyCount) {
      return `<div class="hub-slot"><span class="rc-medallion rc-medallion--sm rc-medallion--ally"><span class="hub-slot__bot">${UI_ICONS.botAlly(26)}</span></span><span class="hub-slot__txt"><b>Slot ${idx + 1}</b><small>Bot ally · ${snap.botConfig.difficulty}</small></span></div>`;
    }
    return `<div class="hub-slot is-open"><span class="rc-medallion rc-medallion--sm rc-medallion--open"><span class="hub-open">${fill ? '+' : '–'}</span></span><span class="hub-slot__txt"><b>Slot ${idx + 1} · open</b><small>${fill ? 'Fills on dive' : 'Stays empty'}</small></span></div>`;
  };
  return self + slot(1, others[0]) + slot(2, others[1]);
}

export function buildParty(ctx: DiveCtx): StepView {
  const { snap, backend, queueMode, mapDef, lockedByLeader } = ctx;
  const cid = snap.save.classId;
  const cls = backend.catalog.classes[cid];
  const xp = xpProgressInLevel(snap.save.xp, backend.catalog.progression);
  const weapon = snap.save.worn.weapon ? backend.catalog.items.get(snap.save.worn.weapon.id) : null;
  const skin = getSkinById(resolveEquippedSkinId(cid, snap.save.equippedSkins));

  const picks = HERO_ORDER.map((h) => {
    const on = h.id === cid;
    const wid = on ? snap.save.worn.weapon?.id : snap.save.classes?.[h.id]?.worn?.weapon?.id;
    const wname = wid ? (backend.catalog.items.get(wid)?.name ?? wid) : 'Free Charter Kit';
    return `<button class="hub-pick" type="button" data-hero="${h.id}" aria-pressed="${on}">
      <span class="rc-medallion rc-medallion--lg${on ? ' rc-medallion--self' : ''}"><img src="${heroPortraitUrl(h.id)}" alt=""><span class="rc-medallion__badge" aria-hidden="true">${heroLevel(ctx, h.id)}</span></span>
      <span class="hub-pick__text"><span class="hub-pick__name">${h.label}</span><span class="hub-pick__sub">Lv ${heroLevel(ctx, h.id)} · ${esc(wname)}</span></span></button>`;
  }).join('');

  const strip = STRIP_SLOTS.map((slot) => {
    const inst = snap.save.worn[slot] ?? null;
    const def = inst ? backend.catalog.items.get(inst.id) : null;
    const broken = snap.stats.brokenSlots.includes(slot);
    return `<button class="hub-wornbtn" type="button" data-dive-sub="kit" data-kit-slot="${slot}" aria-label="${slot}: ${inst ? esc(def?.name ?? inst.id) : 'empty'}">${tileHtml(def, inst, { cls: 'rc-tile--sm', badge: broken ? ['short', '!'] : undefined })}</button>`;
  }).join('');

  const isTrios = queueMode === 'trios';
  const allowFill = snap.mode === 'online' && isTrios && mapDef.allowBotFill !== false;
  const fillOn = allowFill && snap.fillSquad;
  const dis = lockedByLeader ? ' disabled' : '';
  const isOnline = snap.mode === 'online';
  const aux = `<div class="hub-party">
    <div class="hub-party__q"><div class="rc-tabs" role="group" aria-label="Queue">
      <button class="rc-tab${!isTrios ? ' is-current' : ''}" type="button" data-queue="solos" aria-pressed="${!isTrios}"${dis}><span class="hub-tab2"><b>Solos</b><small>No allies</small></span></button>
      <button class="rc-tab${isTrios ? ' is-current' : ''}" type="button" data-queue="trios" aria-pressed="${isTrios}"${dis}><span class="hub-tab2"><b>Trios</b><small>Up to 3 per squad</small></span></button></div>
      <button class="hub-switch" type="button" role="switch" data-fill aria-checked="${fillOn}"${allowFill && !lockedByLeader ? '' : ' disabled'} title="${!isOnline ? 'Choose bot allies on the Map tab.' : mapDef.allowBotFill === false ? 'High-risk map: no bot fill' : ''}"><span class="hub-switch__track" aria-hidden="true"></span>Fill squad</button></div>
    <div class="hub-squad" aria-label="Squad">${squadSlots(ctx)}</div>
    <div class="hub-kitstrip"><span class="rc-eyebrow">Worn kit</span><div class="hub-cells">${strip}</div>
      <button class="rc-btn rc-btn--sm" type="button" data-dive-sub="kit" id="dive-check-kit-btn">Check kit</button>
      <button class="rc-btn rc-btn--sm hub-secondary" type="button" id="dive-change-class-btn" data-act="class-overview">Class overview</button>
      ${isOnline || snap.squad.length > 1 ? '<button class="rc-btn rc-btn--sm hub-secondary" type="button" data-act="leave-squad">Leave squad</button>' : ''}</div></div>`;

  const nextXp = xp.isMax ? '' : `<span class="rc-num rc-num--ui">${xp.current} / ${xp.needed} XP</span>`;
  const ledger = ledgerHtml({
    stamp: heroPortraitUrl(cid),
    kicker: 'Hero · one per class · one shared vault',
    title: esc(cls.label),
    body: `${esc(cls.tagline)}. Your worn kit, belt and mastery stay with this hero; the vault is shared by all three.`,
    mid: `<div class="hub-xp"><span class="rc-label">${xp.isMax ? 'Level 20 · max' : `Level ${xp.level} → ${xp.level + 1}`}</span>${nextXp}</div>${barHtml(xp.pct / 100, 'rc-bar--teal', `${cls.label} XP`, xp.pct, 100)}`,
    facts: [
      ['Weapon', esc(weapon?.name ?? 'Free Charter Kit (0 g)')],
      ['Skin', esc(skin?.name ?? 'Charter Vanguard')],
      ['At risk', `Items worth ${snap.stats.riskGold.toLocaleString('en-US')} g · Only Safe Pocket slot 1 protects items.`],
      ['Switch', 'One click. Carried pack loot drops into the shared vault.'],
    ],
    flavour: esc(cls.blurb),
  });

  return {
    list: `<div class="hub-hero"><div class="hub-picks" role="group" aria-label="Heroes, one per class">${picks}</div>
      <figure class="rc-cut hub-heroart"><img src="${heroSplashUrl(cid)}" alt="${esc(cls.label)} in the Sanctuary" draggable="false"></figure></div>`,
    aux,
    ledger,
  };
}
