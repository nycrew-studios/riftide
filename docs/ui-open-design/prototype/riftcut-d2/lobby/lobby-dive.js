/* Riftide · Riftcut lobby (design 2) · Dive tab views.
   The flow is three steps: 1 Party (hero, squad, kit check) → 2 Map → 3 Dive. Each view returns
   { banner, chips, list, aux, ledger, prompts } as HTML strings; lobby.js places them in the list + ledger frame. */
'use strict';
window.LobbyDive = (D, S, V) => {
  const { fmt, ico, tile, row, list, ledger, prompt, paging, bar, hero, equipped, atRisk, checkList, pocketOpen } = V;
  const map = () => D.MAPS.find((x) => x.id === S.map);
  const trios = () => S.queue === 'trios';

  /* ---------- Step chips: the flow made obvious ---------- */
  const STEP = { hero: 0, loadout: 0, map: 1, dive: 2 };
  function chips() {
    const at = STEP[S.tab], m = map(), h = hero();
    const c = [['hero', 'Party', `${h.name} · ${trios() ? 'Trios' : 'Solos'}`], ['map', 'Map', m.name], ['dive', 'Dive', 'Check & go']];
    return `<ol class="lobby-steps" aria-label="Dive steps">${c.map(([k, t, sub], i) => `<li><button class="rc-tab lobby-step${i === at ? ' is-current' : ''}${i < at ? ' is-done' : ''}" type="button" data-tab="${k}"${i === at ? ' aria-current="step"' : ''}>
      <span class="lobby-step__n" aria-hidden="true">${i < at ? ico('check') : i + 1}</span><span class="lobby-step__txt"><b>${t}</b><small>${sub}</small></span></button></li>`).join('<li class="lobby-steps__link" aria-hidden="true"></li>')}</ol>`;
  }
  function diveBtn() {
    const m = map();
    return `<a class="rc-btn rc-btn--primary rc-btn--lg lobby-dive${S.tab === 'dive' ? ' is-spot' : ''}" id="diveBtn" href="../hud/index.html?step=deploy">
      <span class="rc-btn__stack"><span>Dive</span><span class="rc-btn__sub">${m.name} · ${trios() ? 'Trios' + (S.fill ? ' · fill on' : '') : 'Solos'}</span></span></a>`;
  }
  function prompts(backVerb) {
    const left = backVerb ? `<div class="rc-prompts__group">${prompt('Esc', backVerb, '', 'data-act="back"')}</div>` : paging('Prev step', 'Next step');
    return `${left}<div class="rc-prompts__group">${prompt('C', 'Contracts', 'paper', 'data-go="contracts"')}
      <a class="rc-prompt rc-prompt--paper lobby-pv" href="../inventory/index.html?from=lobby"><span class="rc-key">V</span>Vault &amp; Kit</a>${diveBtn()}</div>`;
  }
  const banner = { title: 'Dive', sub: 'Party up, pick the rupture, dive' };

  /* ---------- 1 · Party: hero + squad + kit summary ---------- */
  function squadSlots() {
    const h = hero(), t = trios();
    const slot = (med, name, sub, cls = '') => `<div class="lobby-slot${cls}">${med}<span class="lobby-slot__txt"><b>${name}</b><small>${sub}</small></span></div>`;
    if (!t) return slot(`<span class="rc-medallion rc-medallion--sm rc-medallion--self"><img src="${D.A}${h.portrait}" alt=""></span>`, 'You', `${h.name} · solo`) +
      '<p class="lobby-note">Solos: 12 raiders, no squad. Switch to Trios to bring allies.</p>';
    return slot(`<span class="rc-medallion rc-medallion--sm rc-medallion--self"><img src="${D.A}${h.portrait}" alt=""></span>`, 'You', h.name) +
      slot(`<span class="rc-medallion rc-medallion--sm rc-medallion--ally"><img src="${D.A}heroes/archer_portrait.webp" alt=""></span>`, 'Slot 2 · Sera', 'Bot ally · normal') +
      slot(`<span class="rc-medallion rc-medallion--sm rc-medallion--open"><span class="lobby-open">${S.fill ? '+' : '–'}</span></span>`, 'Slot 3 · open', S.fill ? 'Fills on dive' : 'Stays empty', ' is-open');
  }
  function party() {
    const h = hero(), t = trios();
    const picks = D.HERO_ORDER.map((id) => {
      const x = D.HEROES[id], on = id === S.hero;
      return `<button class="lobby-pick" type="button" data-hero="${id}" aria-pressed="${on}">
        <span class="rc-medallion rc-medallion--lg${on ? ' rc-medallion--self' : ''}"><img src="${D.A}${x.portrait}" alt=""><span class="rc-medallion__badge" aria-hidden="true">${x.mastery}</span></span>
        <span class="lobby-pick__text"><span class="lobby-pick__name">${x.name}</span><span class="lobby-pick__sub">Mastery ${x.mastery} · ${x.weapon.name}</span></span></button>`;
    }).join('');
    const worn = equipped().map(([k, label, it]) => `<button class="lobby-wornbtn" type="button" data-tab="loadout" data-slot="${k}" aria-label="${label}: ${it ? it.name + ', ' + it.lives + ' of ' + it.max + ' lives' : 'empty'}">${tile(it, { cls: 'rc-tile--sm', badge: it && it.lives === 1 ? ['short', '!'] : null })}</button>`).join('');
    const nx = D.XP_NEXT[h.mastery], w = h.weapon;
    return {
      list: `<div class="lobby-hero"><div class="lobby-picks" role="group" aria-label="Heroes · one per class">${picks}</div>
        <figure class="rc-cut lobby-heroart"><img src="${D.A}${h.art}" alt="${h.alt}"></figure></div>`,
      aux: `<div class="lobby-party">
        <div class="lobby-party__q"><div class="rc-tabs" role="group" aria-label="Queue">
          <button class="rc-tab${!t ? ' is-current' : ''}" type="button" data-queue="solos" aria-pressed="${!t}"><span class="lobby-tab2"><b>Solos</b><small>12 raiders</small></span></button>
          <button class="rc-tab${t ? ' is-current' : ''}" type="button" data-queue="trios" aria-pressed="${t}"><span class="lobby-tab2"><b>Trios</b><small>4–5 squads of 3</small></span></button></div>
          <button class="lobby-switch" type="button" role="switch" data-fill aria-checked="${t && S.fill}"${t ? '' : ' disabled'}><span class="lobby-switch__track" aria-hidden="true"></span>Fill squad</button></div>
        <div class="lobby-squad" aria-label="Squad">${squadSlots()}</div>
        <div class="lobby-kitstrip"><span class="rc-eyebrow">Worn kit</span><div class="lobby-cells">${worn}</div>
          <button class="rc-btn rc-btn--sm" type="button" data-tab="loadout">Check kit</button></div></div>`,
      ledger: ledger({ stamp: D.A + h.portrait, kicker: 'Hero · one per class · one shared vault', title: h.name, body: h.role + '. Your worn kit, belt and mastery stay with this hero; the vault is shared by all three.',
        mid: `<div class="lobby-xp"><span class="rc-label">Mastery ${h.mastery} → ${h.mastery + 1} of 20</span><span class="rc-num rc-num--ui">${h.xp} / ${nx} XP</span></div>${bar(h.xp / nx, 'rc-bar--teal', `${h.name} mastery XP`, h.xp, nx)}`,
        facts: [['Weapon', `${w.name} · T${w.tier} ${D.TIER_NAME[w.tier]} · ${w.lives}/${w.max} lives`], ['At risk', `${fmt(atRisk())} g of worn gear · Safe Pocket keeps ${pocketOpen()}`], ['Switch', 'One click. Carried pack loot drops into the shared vault.']],
        flavour: h.flavour }),
    };
  }

  /* ---------- 1b · Party: kit check (worn rows + belt + Safe Pocket) ---------- */
  function loadout() {
    const eq = equipped(), si = Math.max(0, eq.findIndex(([k]) => k === S.slot));
    const rows = eq.map(([k, label, it], i) => {
      if (!it) return row(i, si, 'short', tile(null, { cls: 'lobby-rowtile' }), `${label}: empty`, 'Pick one in Vault & Kit', '', `data-slot="${k}"`);
      const meta = `${label} · T${it.tier} ${D.TIER_NAME[it.tier]} · ${it.lives}/${it.max} lives${it.ex ? ' · Extracted' : ''}`;
      return row(i, si, it.lives === 1 ? 'short' : 'ok', tile(it, { cls: 'lobby-rowtile', badge: it.lives === 1 ? ['short', '!'] : null }), it.name, meta,
        `<span class="rc-num rc-gold">${fmt(it.value)} g</span><span class="rc-label">at risk</span>`, `data-slot="${k}"`);
    }).join('');
    const belt = S.belt.map((b, i) => `<span class="rc-tilecell">${tile(b, { cls: 'rc-tile--sm', noSeal: true, count: b ? '×' + b.qty : '', label: `Belt ${i + 1}: ${b ? b.name + ' ×' + b.qty : 'empty'}` })}<span class="rc-key rc-key--sm" aria-hidden="true">${i + 1}</span></span>`).join('');
    const open = pocketOpen();
    const pocket = [0, 1, 2].map((i) => {
      if (i >= open) return `<span class="rc-tilecell"><span class="rc-tile rc-tile--sm is-locked" role="img" aria-label="Pocket ${i + 1}: locked, Ward Shrine tier ${i + 1}">${ico('lock', 'rc-tile__glyph')}</span><span class="rc-tilecell__cap">Ward ${['I', 'II', 'III'][i]}</span></span>`;
      const p = S.pocket[i];
      return `<span class="rc-tilecell">${tile(p, { cls: 'rc-tile--sm', label: `Pocket ${i + 1}: ${p ? p.name : 'open'}` })}<span class="rc-tilecell__cap">${p ? 'Key' : 'Open'}</span></span>`;
    }).join('');
    const [, label, it] = eq[si];
    const led = it ? ledger({ stamp: D.A + it.icon, kicker: `${label} · T${it.tier} ${D.TIER_NAME[it.tier]}`, title: it.name,
      body: it.lives === 1 ? 'On its <b>last life</b>. If you fall wearing it, it shatters into gold scrap.' : `Loses one life each time you fall wearing it. ${it.max - it.lives ? `${it.max - it.lives} already spent.` : 'No lives spent yet.'}`,
      facts: [['Lives', `${it.lives} of ${it.max}`], ['Market', it.ex ? '<span class="rc-ok">Extracted</span>: can be listed' : '<span class="rc-short">Not Extracted</span>: cannot be listed'], ['At risk', `${fmt(it.value)} g if you fall`]],
      after: `<hr class="rc-ledger__rule"><div class="lobby-ready"><span class="rc-ledger__kicker">Readiness</span>${checkList()}</div>
        <div class="lobby-paperstats"><span><b class="rc-num">${fmt(atRisk())} g</b>gold at risk</span><span><b class="rc-num">${S.vaultCount}/${V.vaultCap()}</b>vault slots</span><span><b class="rc-num">${hero().carry.toFixed(1)} kg</b>carry · light</span></div>` })
      : ledger({ kicker: label, title: 'Empty slot', body: 'Raiding without it leaves that armour value at zero.' });
    return {
      list: list('Worn weapon and armour', rows), ledger: led,
      aux: `<div class="lobby-kit"><div><div class="lobby-kit__head"><span class="rc-eyebrow">Tactical belt</span><span class="rc-label">${S.belt.filter(Boolean).length}/${D.BELT}</span></div><div class="lobby-cells">${belt}</div></div>
        <div><div class="lobby-kit__head"><span class="rc-eyebrow">Safe Pocket</span><span class="rc-label">${open}/3 open</span></div><div class="lobby-cells">${pocket}</div></div>
        <p class="lobby-note">Pocket: keys, valuables, consumables, quest items. No weapons or armour. A death save strips the Extracted tag.</p></div>`,
      back: 'Back to party',
    };
  }

  /* ---------- 2 · Map ---------- */
  function seg(label, key, opts, cur) {
    return `<div class="lobby-seg"><span class="rc-eyebrow">${label}</span><div class="rc-tabs" role="group" aria-label="${label}">${opts.map((n) => `<button class="rc-tab" type="button" data-${key}="${n}" aria-pressed="${n === cur}">${n}</button>`).join('')}</div></div>`;
  }
  function mapStep() {
    const m = map(), h = hero();
    const cards = D.MAPS.map((x) => {
      const locked = x.needMastery && h.mastery < x.needMastery;
      const flag = locked ? `<span class="rc-tag rc-tag--muted">${ico('lock', 'lobby-tagicon')}Mastery ${x.needMastery}</span>` : x.storm ? `<span class="rc-tag rc-tag--coral">${ico('storm', 'lobby-tagicon')}Rift Storm</span>` : '';
      return `<button class="rc-cut lobby-map" type="button" data-map="${x.id}" aria-pressed="${S.map === x.id}"${locked ? ' aria-disabled="true"' : ''}>
        <span class="lobby-map__thumb"><img src="${D.A}${x.img}" alt="">${flag}</span>
        <span class="lobby-map__name">${x.name}</span><span class="lobby-map__meta">${x.risk} · ${x.loot} · ${x.rifts} Rifts</span></button>`;
    }).join('');
    const portals = `${m.rifts} Rift portals. Each charges 60 s and is heard up to 180 m.`;
    return {
      list: `<div class="lobby-maps" role="group" aria-label="Ruptures">${cards}</div>`,
      aux: `<div class="lobby-bots">${seg('Bot allies', 'allies', D.ALLIES, S.allies)}${seg('Rival bots', 'rivals', D.RIVALS, S.rivals)}<p class="lobby-note">Offline sandbox only. Online raids fill with real raiders.</p></div>`,
      ledger: ledger({ stamp: D.A + m.img, kicker: `${m.risk} · ${m.loot} loot · ${m.rifts} Rifts`, title: m.name, body: m.body,
        facts: [['Exits', portals], ['Minimap', 'Portals are never marked. Follow the beacon and the sound.'], ...(m.storm ? [['Storm', 'Rift Storm path: loot one tier higher where it passes.']] : []), ...(m.needMastery ? [['Gate', `Mastery ${m.needMastery} with the hero you bring`]] : [])],
        flavour: m.flavour }),
    };
  }

  /* ---------- 3 · Dive: recap rows + manifest ---------- */
  function ready() {
    const h = hero(), m = map(), t = trios();
    const last = equipped().filter(([, , it]) => it && it.lives === 1).length;
    const tracked = D.CONTRACTS.filter((c) => S.tracked[c.id] || S.accepted[c.id]);
    const recap = [
      ['hero', 'ok', tile({ icon: h.portrait }, { cls: 'lobby-rowtile lobby-portrait' }), `Party · ${t ? 'Trios' : 'Solos'}`, t ? `${h.name} + Sera (bot) + ${S.fill ? 'fill on dive' : 'empty slot'}` : `${h.name} · 12 raiders, no squad`, 'Edit'],
      ['loadout', last ? 'short' : 'ok', tile(h.weapon, { cls: 'lobby-rowtile', badge: last ? ['short', '!'] : null }), `Kit · ${fmt(atRisk())} g at risk`, last ? `${last} item on its last life · belt ${S.belt.filter(Boolean).length}/${D.BELT}` : `All gear has lives to spare · belt ${S.belt.filter(Boolean).length}/${D.BELT}`, 'Check'],
      ['map', 'ok', tile({ icon: m.img }, { cls: 'lobby-rowtile lobby-portrait' }), `Map · ${m.name}`, `${m.risk} · ${m.loot} · ${m.rifts} Rifts${S.allies || S.rivals ? ` · bots ${S.allies}/${S.rivals}` : ''}`, 'Change'],
      ['contracts', tracked.length ? 'ok' : 'locked', tile({ icon: 'items/relic.webp' }, { cls: 'lobby-rowtile' }), `Contracts · ${tracked.length} tracked`, tracked.length ? tracked.map((c) => c.name).join(' · ') : 'None tracked. Open contracts to pin one to your raid HUD.', 'Open'],
    ].map(([k, st, tl, title, meta, verb], i) => row(i, -1, st, tl, title, meta, `<span class="rc-label lobby-edit">${verb} →</span>`, k === 'contracts' ? 'data-go="contracts"' : `data-tab="${k}"`)).join('');
    return {
      list: list('Dive recap', recap),
      ledger: ledger({ stamp: D.A + h.portrait, kicker: 'Dive manifest · check before you go', title: `${h.name} → ${m.name}`,
        body: `Everything you wear and carry is at risk. ${fmt(atRisk())} g of gear goes in; the Safe Pocket keeps ${pocketOpen()} item.`,
        facts: [['Queue', t ? `Trios · 4–5 squads of 3${S.fill ? ' · fill on' : ''}` : 'Solos · 12 raiders'], ['Map', `${m.risk} · ${m.loot} loot`], ['Exits', `${m.rifts} Rift portals · heard up to 180 m, never marked`], ['Belt', `${S.belt.filter(Boolean).length}/${D.BELT} filled`]],
        after: `<hr class="rc-ledger__rule">${checkList()}`, flavour: 'Clear the monsters, close the rupture, bring it all home.' }),
    };
  }

  function dive() {
    const v = S.tab === 'loadout' ? loadout() : S.tab === 'map' ? mapStep() : S.tab === 'dive' ? ready() : party();
    return { banner, chips: chips(), ...v, prompts: prompts(v.back) };
  }
  return { dive };
};
