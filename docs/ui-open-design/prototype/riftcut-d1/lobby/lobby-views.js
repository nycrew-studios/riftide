/* Riftide · Riftcut lobby · view renderers. Each view returns
   { banner, tabs, list, aux, ledger, prompts, stats } as HTML strings; lobby.js places them. */
'use strict';
window.LobbyViews = (D, S) => {
  const fmt = (n) => n.toLocaleString('en-US');
  const ico = (id, cls = '') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const IMG = (n) => `${D.A}items/${n}.webp`;
  const hero = () => D.HEROES[S.hero];
  const station = (id) => S.stations.find((s) => s.id === id);
  const vaultCap = () => D.VAULT_CAP[station('vault').tier - 1];
  const pocketOpen = () => D.POCKET[Math.max(1, station('shrine').tier) - 1];
  const tradeTier = () => Math.max(1, station('trade').tier);

  /* ---------- shared pieces ---------- */
  function lives(cur, max, spentNow = 0) {
    let s = '';
    for (let i = 0; i < max; i++) s += `<i class="${i >= cur ? 'is-spent' : ''}${i >= cur - spentNow && i < cur ? ' lobby-life--lost' : ''}"></i>`;
    return `<span class="rc-lives${cur - spentNow <= 1 ? ' rc-lives--last' : ''}" aria-hidden="true">${s}</span>`;
  }
  /* Plate tile: pip TL · seal TR · lives BL · count BR · badge on the corner. */
  function tile(it, o = {}) {
    if (!it) return `<span class="rc-tile ${o.cls || ''} is-empty"${o.label ? ` role="img" aria-label="${o.label}"` : ''}></span>`;
    const art = it.icon ? `<img class="rc-tile__art" src="${D.A}${it.icon}" alt="">` : `<svg class="rc-tile__glyph lobby-glyph" aria-hidden="true"><use href="#i-${it.glyph}"/></svg>`;
    const seal = o.noSeal ? '' : it.ex === true ? '<span class="rc-tile__seal" title="Extracted"></span>' : it.ex === false ? '<span class="rc-tile__seal rc-tile__seal--none" title="Not Extracted"></span>' : '';
    const lv = it.max ? lives(o.livesNow ?? it.lives, it.max, o.spent || 0) : '';
    const badge = o.badge ? `<span class="rc-tile__badge rc-tile__badge--${o.badge[0]}" aria-hidden="true">${o.badge[1]}</span>` : '';
    return `<span class="rc-tile ${o.cls || ''}"${it.tier ? ` data-tier="${it.tier}"` : ''}${o.label ? ` role="img" aria-label="${o.label}"` : ''}>${art}${it.tier ? '<span class="rc-pip"></span>' : ''}${seal}${lv}${o.count ? `<span class="rc-tile__count">${o.count}</span>` : ''}${badge}</span>`;
  }
  function row(i, sel, st, tileHtml, title, meta, aside, extra = '') {
    return `<li><button class="rc-row rc-row--${st}" type="button" role="option" aria-selected="${i === sel}" data-sel="${i}" ${extra}>
      ${tileHtml}<span class="rc-row__main"><span class="rc-row__title">${title}</span><span class="rc-row__meta">${meta}</span></span>
      <span class="rc-row__aside">${aside}</span></button></li>`;
  }
  const list = (label, inner) => `<ul class="rc-list rc-list--rail lobby-rows" role="listbox" aria-label="${label}">${inner}<span class="rc-list__knob" aria-hidden="true"></span></ul>`;
  function chit(name, art, need, have, short) {
    const a = art ? `<img class="rc-cost__art" src="${IMG(art)}" alt="">` : '<span class="rc-cost__art rc-coin" aria-hidden="true"></span>';
    return `<div class="rc-cost${short ? ' is-short' : ''}"><span class="rc-cost__name">${name}</span>${a}<span class="rc-cost__need">${need}</span><span class="rc-cost__have">${have}</span></div>`;
  }
  const facts = (f) => `<dl class="rc-ledger__facts">${f.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
  function ledger(o) {
    return `<div class="rc-ledger__head"><span class="rc-ledger__stamp">${o.stamp ? `<img src="${o.stamp}" alt="">` : `<span class="lobby-stampglyph">${o.glyph ? ico(o.glyph) : ''}</span>`}</span>
      <div><div class="rc-ledger__kicker">${o.kicker}</div><h2 class="rc-ledger__title">${o.title}</h2></div></div>
      ${o.body ? `<p class="rc-ledger__body">${o.body}</p>` : ''}${o.mid || ''}
      ${o.facts ? `<hr class="rc-ledger__rule">${facts(o.facts)}` : ''}${o.after || ''}
      ${o.flavour ? `<p class="rc-ledger__flavour">${o.flavour}</p>` : ''}`;
  }
  const prompt = (key, verb, tone = '', attrs = '') => `<button class="rc-prompt${tone ? ' rc-prompt--' + tone : ''}" type="button" ${attrs}><span class="rc-key">${key}</span>${verb}</button>`;
  const paging = (a = 'Previous', b = 'Next') => `<div class="rc-prompts__group">${prompt('Q', a, 'paper', 'data-act="prev"')}${prompt('E', b, 'paper', 'data-act="next"')}</div>`;
  const back = (verb = 'Guildhall') => prompt('Esc', verb, '', 'data-act="back"');
  const bar = (v, cls, label, now, max) => `<div class="rc-bar rc-bar--sm ${cls}" style="--v:${Math.min(1, v).toFixed(3)}" role="meter" aria-label="${label}" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${now}"><i class="rc-bar__fill"></i></div>`;

  /* ---------- War table (Journey A) ---------- */
  function equipped() {
    const l = [['weapon', 'Weapon', hero().weapon]];
    D.ARMOUR_SLOTS.forEach(([k, label]) => l.push([k, label, S.armour[k]]));
    return l;
  }
  const atRisk = () => equipped().reduce((s, [, , it]) => s + (it ? it.value : 0), 0);
  function checks() {
    const c = [];
    equipped().forEach(([, label, it]) => {
      if (!it) c.push(['bad', `No ${label.toLowerCase()} equipped. Pick one in Vault & Kit.`]);
      else if (it.lives === 1) c.push(['warn', `${it.name}: last life. Shatters to gold if you fall.`]);
    });
    const empty = S.belt.filter((b) => !b).length;
    if (empty) c.push(['info', `${empty} of ${D.BELT} belt slots empty. Merchants sell Stims, Flares and Smoke.`]);
    c.push(['info', `Carry ${hero().carry.toFixed(1)} / 30 kg · light, full speed (sample).`]);
    return c;
  }
  const checkList = () => `<ul class="lobby-checks">${checks().map(([l, t]) => `<li class="is-${l}">${ico(l === 'info' ? 'info' : 'warn')}<span>${t}</span></li>`).join('')}</ul>`;
  const warTabs = () => [['hero', 'Delver'], ['loadout', 'Loadout'], ['map', 'Expedition']].map(([k, t]) => ({ k, t, on: S.tab === k }));
  function diveBtn() {
    const m = D.MAPS.find((x) => x.id === S.map);
    return `<a class="rc-btn rc-btn--primary rc-btn--lg lobby-dive${S.diveFocus ? ' is-spot' : ''}" id="diveBtn" href="../hud/index.html?step=deploy">
      <span class="rc-btn__stack"><span>Dive</span><span class="rc-btn__sub">${m.name} · ${S.queue === 'trios' ? 'Trios' + (S.fill ? ' · fill on' : '') : 'Solos'}</span></span></a>`;
  }
  function warPrompts() {
    return `${paging('Prev tab', 'Next tab')}<div class="rc-prompts__group">
      <a class="rc-prompt rc-prompt--paper" href="../inventory/index.html?from=lobby"><span class="rc-key">V</span>Vault &amp; Kit</a>${diveBtn()}</div>`;
  }

  function viewHero() {
    const h = hero();
    const picks = D.HERO_ORDER.map((id) => {
      const x = D.HEROES[id], on = id === S.hero;
      return `<button class="lobby-pick" type="button" data-hero="${id}" aria-pressed="${on}">
        <span class="rc-medallion rc-medallion--lg${on ? ' rc-medallion--self' : ''}"><img src="${D.A}${x.portrait}" alt=""><span class="rc-medallion__badge" aria-hidden="true">${x.mastery}</span></span>
        <span class="lobby-pick__text"><span class="lobby-pick__name">${x.name}</span><span class="lobby-pick__sub">Mastery ${x.mastery}</span></span></button>`;
    }).join('');
    const nx = D.XP_NEXT[h.mastery], w = h.weapon;
    return {
      list: `<div class="lobby-hero"><div class="lobby-picks" role="group" aria-label="Heroes">${picks}</div>
        <figure class="rc-cut lobby-heroart"><img src="${D.A}${h.art}" alt="${h.alt}"></figure></div>`,
      ledger: ledger({ stamp: D.A + h.portrait, kicker: 'Hero · one per class · one shared vault', title: h.name, body: h.role + '. Your worn kit, belt and mastery stay with this hero; the vault is shared by all three.',
        mid: `<div class="lobby-xp"><span class="rc-label">Mastery ${h.mastery} → ${h.mastery + 1}</span><span class="rc-num rc-num--ui">${h.xp} / ${nx} XP</span></div>${bar(h.xp / nx, 'rc-bar--teal', `${h.name} mastery XP`, h.xp, nx)}`,
        facts: [['Weapon', `${w.name} · T${w.tier} ${D.TIER_NAME[w.tier]} · ${w.lives}/${w.max} lives`], ['Switch', 'One click. Carried pack loot drops into the shared vault.'], ['Unlocks', 'Mastery 5 / 10 / 15: Armory sells Uncommon / Magic / Rare weapons']],
        flavour: h.flavour }),
    };
  }

  function viewLoadout() {
    const eq = equipped(), si = Math.max(0, eq.findIndex(([k]) => k === S.slot));
    const rows = eq.map(([k, label, it], i) => {
      if (!it) return row(i, si, 'short', tile(null, { cls: 'lobby-rowtile' }), `${label}: empty`, 'Pick one in Vault & Kit', '', `data-slot="${k}"`);
      const st = it.lives === 1 ? 'short' : 'ok';
      const meta = `${label} · T${it.tier} ${D.TIER_NAME[it.tier]} · ${it.lives}/${it.max} lives${it.ex ? ' · Extracted' : ''}`;
      return row(i, si, st, tile(it, { cls: 'lobby-rowtile', badge: it.lives === 1 ? ['short', '!'] : null }), it.name, meta,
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
        <div class="lobby-paperstats"><span><b class="rc-num">${fmt(atRisk())} g</b>gold at risk</span><span><b class="rc-num">${S.vaultCount}/${vaultCap()}</b>vault slots</span><span><b class="rc-num">${hero().carry.toFixed(1)} kg</b>carry · light</span></div>` })
      : ledger({ kicker: label, title: 'Empty slot', body: 'Raiding without it leaves that armour value at zero.' });
    return {
      list: list('Equipped weapon and armour', rows), ledger: led,
      aux: `<div class="lobby-kit"><div><div class="lobby-kit__head"><span class="rc-eyebrow">Tactical belt</span><span class="rc-label">${S.belt.filter(Boolean).length}/${D.BELT}</span></div><div class="lobby-cells">${belt}</div></div>
        <div><div class="lobby-kit__head"><span class="rc-eyebrow">Safe Pocket</span><span class="rc-label">${open}/3 open</span></div><div class="lobby-cells">${pocket}</div></div>
        <p class="lobby-note">Pocket: keys, valuables, consumables, quest items. No weapons or armour. A death save strips the Extracted tag.</p></div>`,
    };
  }

  function viewMap() {
    const m = D.MAPS.find((x) => x.id === S.map);
    const cards = D.MAPS.map((x) => {
      const locked = x.needMastery && hero().mastery < x.needMastery;
      const flag = locked ? `<span class="rc-tag rc-tag--muted">${ico('lock', 'lobby-tagicon')}Mastery ${x.needMastery}</span>` : x.storm ? `<span class="rc-tag rc-tag--coral">${ico('storm', 'lobby-tagicon')}Rift Storm</span>` : '';
      return `<button class="rc-cut lobby-map" type="button" data-map="${x.id}" aria-pressed="${S.map === x.id}"${locked ? ' aria-disabled="true"' : ''}>
        <span class="lobby-map__thumb"><img src="${D.A}${x.img}" alt="">${flag}</span>
        <span class="lobby-map__name">${x.name}</span><span class="lobby-map__meta">${x.risk} · ${x.loot} · ${x.rifts} Rifts</span></button>`;
    }).join('');
    const trios = S.queue === 'trios', h = hero();
    const squad = trios ? `<span class="rc-medallion rc-medallion--sm rc-medallion--self"><img src="${D.A}${h.portrait}" alt="You"></span><span class="rc-medallion rc-medallion--sm rc-medallion--ally"><img src="${D.A}heroes/archer_portrait.webp" alt="Sera, bot ally"></span><span class="rc-medallion rc-medallion--sm rc-medallion--open" title="${S.fill ? 'Fills on dive' : 'Empty'}"><span class="lobby-open">${S.fill ? '+' : '–'}</span></span>` : '<span class="rc-label">Solo · no squad</span>';
    const queue = `<div class="lobby-queue"><div class="rc-tabs" role="group" aria-label="Queue">
        <button class="rc-tab${!trios ? ' is-current' : ''}" type="button" data-queue="solos" aria-pressed="${!trios}"><span class="lobby-tab2"><b>Solos</b><small>12 raiders</small></span></button>
        <button class="rc-tab${trios ? ' is-current' : ''}" type="button" data-queue="trios" aria-pressed="${trios}"><span class="lobby-tab2"><b>Trios</b><small>4–5 squads of 3</small></span></button></div>
      <button class="lobby-switch" type="button" role="switch" data-fill aria-checked="${trios && S.fill}"${trios ? '' : ' disabled'}><span class="lobby-switch__track" aria-hidden="true"></span>Fill squad</button>
      <div class="lobby-squad" aria-label="Squad">${squad}</div></div>`;
    const portals = `${m.rifts} Rift portals. Each charges 60 s and is heard up to 180 m.`;
    const led = S.diveFocus ? ledger({ stamp: D.A + h.portrait, kicker: 'Dive manifest · check before you go', title: `${h.name} → ${m.name}`,
      body: `Everything you wear and carry is at risk. ${fmt(atRisk())} g of gear goes in; the Safe Pocket keeps ${pocketOpen()} item.`,
      facts: [['Queue', trios ? `Trios · 4–5 squads of 3${S.fill ? ' · fill on' : ''}` : 'Solos · 12 raiders'], ['Map', `${m.risk} · ${m.loot} loot`], ['Exits', portals], ['Belt', `${S.belt.filter(Boolean).length}/${D.BELT} filled`]],
      after: `<hr class="rc-ledger__rule">${checkList()}`, flavour: 'The portal shuts behind you. Bring it all home.' })
      : ledger({ stamp: D.A + m.img, kicker: `${m.risk} · ${m.loot} loot · ${m.rifts} Rifts`, title: m.name, body: m.body,
        facts: [['Exits', portals], ['Minimap', 'Portals are never marked. Follow the beacon and the sound.'], ...(m.storm ? [['Storm', 'Rift Storm path: loot one tier higher where it passes.']] : []), ...(m.needMastery ? [['Gate', `Mastery ${m.needMastery} with the hero you bring`]] : [])],
        flavour: m.flavour });
    return { list: `<div class="lobby-maps" role="group" aria-label="Expeditions">${cards}</div>`, aux: queue, ledger: led };
  }

  function war() {
    const v = S.tab === 'hero' ? viewHero() : S.tab === 'loadout' ? viewLoadout() : viewMap();
    return { banner: { title: 'War Table', sub: 'Pick a delver, check the kit, choose where to dive' }, tabs: warTabs(), ...v, prompts: warPrompts() };
  }

  /* ---------- Contracts (Journey C) ---------- */
  const CSTATE = { ok: ['ok', 'Available', 'new', '✦'], short: ['short', 'Missing a requirement', 'short', '✕'], done: ['maxed', 'Done', 'up', '✓'] };
  function contractList() { return D.CONTRACTS.filter((c) => S.ctab !== 'tracked' || S.tracked[c.id]); }
  function contracts() {
    const cl = contractList(), sel = Math.min(S.sel.contracts, Math.max(0, cl.length - 1));
    let i = -1;
    const rows = D.FACTIONS.map((f) => {
      const mine = cl.filter((c) => c.f === f.id);
      if (!mine.length) return '';
      return `<li class="lobby-group" role="presentation"><span class="lobby-group__stamp"><img src="${IMG(f.glyph)}" alt=""></span><span class="lobby-group__name">${f.name}</span><span class="lobby-group__remit">${f.remit}</span></li>` +
        mine.map((c) => {
          i++;
          const [st, word, b, g] = CSTATE[c.state];
          const meta = `${c.flash ? 'Flashpoint · ' : ''}${c.where} · ${c.state === 'done' ? 'done' : `${c.p}/${c.n}`}${S.accepted[c.id] ? ' · accepted' : ''}${S.tracked[c.id] ? ' · tracked' : ''}`;
          return row(i, sel, st, tile({ icon: `items/${c.art}.webp` }, { cls: 'lobby-rowtile', badge: [b, g] }), c.name, meta,
            `<span class="rc-num ${c.state === 'done' ? 'rc-gold' : c.state === 'short' ? 'rc-short' : 'rc-ok'}">+${fmt(c.reward[0][1])} g</span><span class="rc-label">${word}</span>`, `data-id="${c.id}"`);
        }).join('');
    }).join('');
    const c = cl[sel];
    const f = c && D.FACTIONS.find((x) => x.id === c.f);
    const verb = !c ? 'Accept contract' : c.state === 'done' ? 'Completed' : S.accepted[c.id] ? 'Accepted' : 'Accept contract';
    const tone = !c || c.state === 'done' || S.accepted[c.id] ? '' : c.state === 'short' ? 'coral' : 'teal';
    return {
      banner: { title: 'Contracts', sub: 'Four contacts · new work at dawn (sample)' },
      tabs: [{ k: 'all', t: 'Contacts', n: 4, on: S.ctab !== 'tracked' }, { k: 'tracked', t: 'Tracked', n: Object.keys(S.tracked).length, on: S.ctab === 'tracked' }],
      list: cl.length ? list('Contracts by contact', rows) : '<p class="lobby-empty">Nothing tracked yet. Track a contract to pin it to your raid HUD.</p>',
      ledger: c ? ledger({ stamp: IMG(c.art), kicker: `${f.name} · ${c.flash ? 'Flashpoint' : 'Contract'} · ${c.where}`, title: c.name, body: c.obj,
        facts: [['Rules', c.rule], ['Progress', c.state === 'done' ? '<span class="rc-ok">Complete</span>' : `${c.p} of ${c.n}${c.state === 'short' ? ' · <span class="rc-short">requirement missing</span>' : ''}`]],
        after: `<hr class="rc-ledger__rule"><div class="lobby-rewards"><div class="lobby-costs__head"><span class="rc-ledger__kicker">Reward · paid on extraction</span><span class="rc-tag rc-tag--muted lobby-sample">Sample rewards</span></div>
          <div class="rc-costs">${c.reward.map(([k, n, cap]) => (k === 'gold' ? chit('Gold', null, '+' + fmt(n), `purse ${fmt(S.gold)}`) : chit(cap, k, '+' + n, 'unlock'))).join('')}</div></div>`,
        flavour: c.flavour }) : '',
      prompts: `${paging()}<div class="rc-prompts__group">${prompt('Enter', verb, tone, `data-act="do"${!tone ? ' aria-disabled="true"' : ''}`)}${c && c.state !== 'done' ? prompt('T', S.tracked[c.id] ? 'Untrack' : 'Track', 'paper', 'data-act="track"') : ''}${back('Back')}</div>`,
    };
  }

  /* ---------- Sanctuary (keystone, full screen) ---------- */
  const ROMAN = ['0', 'I', 'II', 'III', 'IV'];
  const stShort = (s) => s.cost.some(([k, n]) => S.have[k] < n);
  const stState = (s) => (s.tier >= s.max ? 'maxed' : stShort(s) ? 'short' : 'ok');
  function sanctuary() {
    const sel = S.sel.sanctuary, s = S.stations[sel], st = stState(s);
    const rows = S.stations.map((x, i) => {
      const xs = stState(x);
      const tiers = Array.from({ length: x.max }, (_, t) => `<i class="${t < x.tier ? 'on' : t === x.tier ? 'next' : ''}"></i>`).join('');
      const meta = x.tier === 0 ? 'Not built' : `Tier ${ROMAN[x.tier]} of ${ROMAN[x.max]}`;
      const badge = xs === 'ok' ? ['up', '▲'] : xs === 'short' ? ['short', '✕'] : null;
      return row(i, sel, xs, tile({ icon: `items/${x.art}.webp` }, { cls: 'lobby-rowtile', badge }), x.name,
        `${meta} · ${xs === 'short' ? 'missing valuables' : xs === 'ok' ? (x.tier === 0 ? 'ready to build' : 'ready to upgrade') : 'complete'}`,
        `<span class="lobby-tiers" aria-label="${meta}">${tiers}</span><span class="rc-num ${xs === 'short' ? 'rc-short' : 'rc-gold'}">${fmt(x.cost[0][1])} g</span>`);
    }).join('');
    return {
      banner: { title: 'Sanctuary', sub: 'Six stations · kept through every Rift Cycle' },
      tabs: [{ k: 'stations', t: 'Stations', n: 6, on: true }, { k: 'scav', t: 'Scavengers', n: 0, on: false }],
      list: list('Sanctuary stations', rows),
      aux: `<div class="lobby-costs__head"><span class="rc-eyebrow">Upgrade cost</span><span class="rc-label">Gold + Found-in-Raid valuables</span><span class="rc-tag rc-tag--muted lobby-sample">Sample costs</span></div>
        <div class="rc-costs">${s.cost.map(([k, n]) => { const h = S.have[k], sh = h < n; return chit(D.VAL[k].name, D.VAL[k].art, fmt(n), `have ${fmt(h)}${sh ? ' · short ' + fmt(n - h) : ''}`, sh); }).join('')}</div>`,
      ledger: ledger({ stamp: IMG(s.art), kicker: `Station ${sel + 1} of 6 · ${s.tier === 0 ? 'not built' : 'tier ' + ROMAN[s.tier] + ' → ' + ROMAN[Math.min(s.tier + 1, s.max)]}`, title: s.name, body: s.body, facts: s.facts, flavour: s.flavour }),
      prompts: `${paging()}<div class="rc-prompts__group">${prompt('Enter', s.tier === 0 ? 'Build' : st === 'maxed' ? 'Complete' : 'Upgrade', st === 'ok' ? 'teal' : st === 'short' ? 'coral' : '', `data-act="do"${st === 'maxed' ? ' aria-disabled="true"' : ''}`)}${back()}</div>`,
    };
  }

  /* ---------- Market ---------- */
  function market() {
    const sell = S.mtab === 'sell', items = sell ? D.MINE : D.MARKET, sel = Math.min(S.sel.market, items.length - 1), it = items[sel];
    const slots = D.LISTINGS[tradeTier() - 1], tax = D.TAX[tradeTier() - 1], used = Object.keys(S.listed).length;
    const rows = items.map((x, i) => {
      const owned = S.bought[x.id] || S.listed[x.id];
      const st = sell ? (!x.ex ? 'short' : owned ? 'maxed' : 'ok') : owned ? 'maxed' : x.price > S.gold ? 'short' : 'ok';
      const meta = `${x.kind} · T${x.tier} ${D.TIER_NAME[x.tier]}${sell ? (x.ex ? ' · Extracted' : ' · no Extracted tag') : ' · listed ' + x.ago}`;
      const aside = sell && !x.ex ? '<span class="rc-label">can’t list</span>' : `<span class="rc-num ${st === 'short' ? 'rc-short' : 'rc-gold'}">${fmt(x.price)} g</span><span class="rc-label">${owned ? (sell ? 'listed' : 'in vault') : sell ? 'suggested' : 'price'}</span>`;
      return row(i, sel, st, tile({ ...x, ex: sell ? x.ex : true }, { cls: 'lobby-rowtile' }), x.name, meta, aside);
    }).join('');
    const net = Math.round(it.price * (1 - tax / 100));
    const verb = sell ? (S.listed[it.id] ? 'Listed' : 'List item') : S.bought[it.id] ? 'Bought' : 'Buy';
    const blocked = sell ? !it.ex || S.listed[it.id] || used >= slots : S.bought[it.id] || it.price > S.gold;
    return {
      banner: { title: 'Market', sub: 'Player trades · Extracted items only' },
      tabs: [{ k: 'buy', t: 'Buy', n: D.MARKET.length, on: !sell }, { k: 'sell', t: 'Sell', n: `${used}/${slots}`, on: sell }],
      list: list(sell ? 'Your items' : 'Listings', rows),
      aux: `<div class="lobby-costs__head"><span class="rc-eyebrow">${sell ? 'Listing' : 'Price'}</span><span class="rc-label">Trade Post tier ${ROMAN[tradeTier()]} · ${slots} slots · ${tax}% tax</span><span class="rc-tag rc-tag--muted lobby-sample">Sample prices</span></div>
        <div class="rc-costs">${sell ? chit('You receive', null, fmt(net), `after ${tax}% tax`) + chit('Slots', 'seal', `${used}/${slots}`, 'listings in use', used >= slots)
          : chit('Gold', null, fmt(it.price), `have ${fmt(S.gold)}${it.price > S.gold ? ' · short ' + fmt(it.price - S.gold) : ''}`, it.price > S.gold)}</div>`,
      ledger: ledger({ stamp: D.A + it.icon, kicker: `${it.kind} · T${it.tier} ${D.TIER_NAME[it.tier]}`, title: it.name,
        body: sell ? (it.ex ? 'Came home in your pack, so it keeps its <b>Extracted</b> tag and can be listed.' : 'Brought out of a raid in your Safe Pocket, so it lost its <b>Extracted</b> tag. It can never be listed.')
          : 'Carried out of a raid alive, so it keeps its <b>Extracted</b> tag. Buying it keeps the tag; wearing it into a raid does not.',
        facts: sell ? [['Price', `${fmt(it.price)} g → you get ${fmt(net)} g`], ['Tax', `${tax}% at Trade Post tier ${ROMAN[tradeTier()]} (15 → 10 → 6%)`], ['Slots', `${used} of ${slots} in use (2 → 5 → 10)`]]
          : [['Seller', `listed ${it.ago}`], ...(it.max ? [['Lives', `${it.lives} of ${it.max}`]] : []), ['Tag', '<span class="rc-ok">Extracted</span>'], ['Tax', `Paid by the seller (${tax}%)`]],
        flavour: sell ? 'The Broker reads every listing. He has not yet bought one.' : 'Somebody bled for this. Now it has a price.' }),
      prompts: `${paging()}<div class="rc-prompts__group">${prompt('Enter', verb, blocked ? (S.bought[it.id] || S.listed[it.id] ? '' : 'coral') : 'teal', `data-act="do"${S.bought[it.id] || S.listed[it.id] ? ' aria-disabled="true"' : ''}`)}${back('Back')}</div>`,
    };
  }

  /* ---------- Merchants ---------- */
  function merchants() {
    const armory = S.btab === 'armory', h = hero();
    const items = armory ? D.ARMORY.map((r) => ({ ...r, name: `${D.TIER_NAME[r.tier]} ${h.weapon.name.split(' ').pop()}`, icon: h.weapon.icon })) : D.CONSUMABLES;
    const sel = Math.min(S.sel.merchants, items.length - 1), it = items[sel];
    const rows = items.map((x, i) => {
      const locked = armory && h.mastery < x.need;
      const st = locked ? 'locked' : x.price > S.gold ? 'short' : 'ok';
      const meta = armory ? (locked ? `Needs ${h.name} Mastery ${x.need}` : `Requisition · Mastery ${x.need}`) : 'Belt consumable · unlocked at level 1';
      return row(i, sel, st, tile(x, { cls: 'lobby-rowtile', noSeal: true, badge: locked ? ['lock', '⬢'] : null }), x.name, meta,
        `<span class="rc-num ${st === 'ok' ? 'rc-gold' : 'rc-short'}">${fmt(x.price)} g</span><span class="rc-label">${locked ? 'locked' : 'each'}</span>`);
    }).join('');
    const belt = S.belt.map((b, i) => `<span class="rc-tilecell">${tile(b, { cls: 'rc-tile--sm', noSeal: true, count: b ? '×' + b.qty : '', label: `Belt ${i + 1}: ${b ? b.name : 'empty'}` })}<span class="rc-key rc-key--sm" aria-hidden="true">${i + 1}</span></span>`).join('');
    const locked = armory && h.mastery < it.need;
    return {
      banner: { title: 'Merchants', sub: 'Guildhall traders · prices are sample' },
      tabs: [{ k: 'apoth', t: 'Apothecary', n: 4, on: !armory }, { k: 'armory', t: 'Armory', n: 3, on: armory }],
      list: list(armory ? 'Armory requisitions' : 'Apothecary stock', rows),
      aux: `<div class="lobby-costs__head"><span class="rc-eyebrow">Price</span><span class="rc-label">${armory ? 'Baseline weapon, no perks' : 'Goes to your Tactical belt'}</span></div>
        <div class="lobby-buyrow"><div class="rc-costs">${chit('Gold', null, fmt(it.price), `have ${fmt(S.gold)}`, it.price > S.gold)}</div>${armory ? '' : `<div class="lobby-cells" aria-label="Tactical belt">${belt}</div>`}</div>`,
      ledger: ledger({ stamp: it.icon ? D.A + it.icon : null, glyph: it.glyph, kicker: armory ? `Armory · ${h.name} · T${it.tier}` : 'Apothecary · belt consumable', title: it.name,
        body: armory ? `A plain ${D.TIER_NAME[it.tier]} weapon for the ${h.name}: a reliable fallback, never a god-roll. Raids and the Market hold those.` : it.body,
        facts: armory ? [['Unlock', `${h.name} Mastery ${it.need} (you have ${h.mastery})`], ['Discount', 'Armory Bench tiers lower the price (value TBD)']]
          : [['Belt', `${D.BELT} slots shared by all four consumables · stacks of 5 (sample)`], ['Discount', 'Apothecary tier I · value TBD'], ['On death', 'Lost with the belt, unless in the Safe Pocket']],
        flavour: armory ? 'The Smith sells what she would carry herself. Nothing fancier.' : 'Corked, labelled, and only slightly warm.' }),
      prompts: `${paging()}<div class="rc-prompts__group">${prompt('Enter', 'Buy', locked || it.price > S.gold ? 'coral' : 'teal', 'data-act="do"')}${back('Back')}</div>`,
    };
  }

  function xpAfter(h, add) {
    let lvl = h.mastery, xp = h.xp + add;
    while (xp >= D.XP_NEXT[lvl]) { xp -= D.XP_NEXT[lvl]; lvl++; }
    return { lvl, xp, next: D.XP_NEXT[lvl] };
  }
  /* ---------- Settlement (Journey B) ---------- */
  function settle() {
    const ext = S.result === 'extracted', h = hero(), m = D.MAPS.find((x) => x.id === S.map) || D.MAPS[0];
    const kept = D.KEPT_XP[Math.max(1, station('shrine').tier) - 1];
    const xp = ext ? 620 : 250;
    const gear = equipped().filter(([, , it]) => it).map(([, label, it]) => {
      const after = ext ? it.lives : it.lives - 1;
      const cap = !ext && after <= 0 ? `<b class="rc-short">Shattered</b> · +${Math.round(it.value * 0.45)} g` : ext ? `${after}/${it.max} lives` : `−1 life · ${after}/${it.max}`;
      return `<span class="rc-tilecell lobby-cell">${tile(it, { livesNow: it.lives, spent: ext ? 0 : 1, cls: 'rc-tile--sm' })}<span class="rc-tilecell__cap lobby-cap"><b>${it.name}</b>${cap}</span></span>`;
    }).join('');
    const cell = (it, cap, o = {}) => `<span class="rc-tilecell lobby-cell">${tile(it, o)}<span class="rc-tilecell__cap lobby-cap"><b>${it.name}</b>${cap}</span></span>`;
    const total = D.HAUL.reduce((s, x) => s + x.value, 0);
    const pocketItem = S.pocket[0];
    const body = ext ? `
        <div class="lobby-sect"><span class="rc-ledger__kicker">Came home · ${D.HAUL.length} items · ${fmt(total)} g</span><div class="lobby-grid">${D.HAUL.map((x) => cell({ ...x, ex: true }, `${fmt(x.value)} g · Extracted`)).join('')}</div></div>
        <hr class="rc-ledger__rule"><div class="lobby-sect"><span class="rc-ledger__kicker">Gear · no lives lost</span><div class="lobby-grid">${gear}</div></div>`
      : `
        <div class="lobby-sect"><span class="rc-ledger__kicker">Kept · Safe Pocket</span><div class="lobby-grid">${pocketItem ? cell({ ...pocketItem, ex: false }, '<span class="rc-short">Extracted tag lost</span> · can’t be listed') : ''}</div></div>
        <hr class="rc-ledger__rule"><div class="lobby-sect"><span class="rc-ledger__kicker">Lost with your pack</span><div class="lobby-grid">${[D.HAUL[0], D.HAUL[1]].map((x) => cell(x, `${fmt(x.value)} g · <span class="rc-short">lost</span>`, { cls: 'is-lost' })).join('')}${S.belt.filter(Boolean).map((b) => cell(b, `×${b.qty} · <span class="rc-short">lost</span>`, { noSeal: true, count: '×' + b.qty, cls: 'is-lost' })).join('')}</div></div>
        <hr class="rc-ledger__rule"><div class="lobby-sect"><span class="rc-ledger__kicker">Gear · one life spent each</span><div class="lobby-grid">${gear}</div></div>`;
    const up = xpAfter(h, xp);
    const lvlTxt = up.lvl > h.mastery ? `Mastery ${h.mastery} → <b>${up.lvl}</b>` : `Mastery ${h.mastery}`;
    const unlock = up.lvl >= 5 && h.mastery < 5 ? '<span class="rc-tag rc-tag--teal lobby-unlock">Rupture Valley unlocked</span>' : '';
    return {
      banner: { title: ext ? 'Extracted' : 'Fallen', sub: `${m.name} · ${ext ? '13:42' : '09:18'} raid time`, tone: ext ? 'teal' : 'coral' },
      ledger: ledger({ stamp: D.A + h.portrait, kicker: ext ? `${h.name} came home through a Rift` : `${h.name} fell before reaching a Rift`, title: ext ? 'What came home' : 'What was lost',
        mid: body, after: `<hr class="rc-ledger__rule"><div class="lobby-xp"><span class="rc-label">${h.name} ${lvlTxt} · +${xp} XP${ext ? ' · extraction bonus' : ` · ${kept}% kept on death`}</span>${unlock}<span class="rc-num rc-num--ui">${up.xp} / ${up.next}</span></div>${bar(up.xp / up.next, ext ? 'rc-bar--teal' : 'rc-bar--ward', 'Mastery XP', up.xp, up.next)}`,
        flavour: ext ? 'The Warden stamps the ledger without looking up. That is how you know it went well.' : 'Taken down by Vesk Marrowhand · Ranger, rival trio (sample). Gear left in the raid is gone for good.' }),
      stats: [[ext ? fmt(total) + ' g' : '120 g', ext ? 'Haul value' : 'Kept value'], ['+' + xp, 'Mastery XP'], [ext ? '0' : String(equipped().filter(([, , it]) => it).length), 'Lives lost']]
        .map(([n, l]) => `<div class="rc-plate lobby-stat${!ext && l === 'Lives lost' ? ' rc-plate--coral' : ''}"><span class="rc-num">${n}</span><span class="rc-label">${l}</span></div>`).join(''),
      prompts: `<div class="rc-prompts__group"><span class="rc-label lobby-settle-note">New items land in the shared vault, flagged New.</span></div>
        <div class="rc-prompts__group"><button class="rc-btn rc-btn--primary rc-btn--lg" type="button" data-act="return" id="returnBtn"><span class="rc-key">Enter</span>Return to Guildhall</button></div>`,
    };
  }

  return { war, contracts, sanctuary, market, merchants, settle, equipped, vaultCap, stShort, contractList, fmt };
};
