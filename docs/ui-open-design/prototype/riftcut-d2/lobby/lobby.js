/* Riftide · Riftcut lobby (design 2) · state, top-nav shell, screen placement, events, presenter controls. */
'use strict';
(() => {
  const D = window.LOBBY_DATA;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- State ---------- */
  const S = {
    screen: 'dive', tab: 'hero', result: 'extracted', step: 0, vp: 'fit',
    hero: 'sword', slot: 'weapon', map: 'sunken_vault', queue: 'trios', fill: true, allies: 1, rivals: 2,
    gold: D.HAVE.gold, vaultCount: 12, newItems: 0,
    armour: clone(D.ARMOUR), belt: [{ ...D.CONSUMABLES[0], qty: 3 }, null, null, null],
    pocket: [{ name: 'Rusted vault key', icon: 'items/key.webp', tier: 1, ex: true }, null, null],
    stations: clone(D.STATIONS), have: { ...D.HAVE },
    sel: { contracts: 4, sanctuary: 0, market: 0, merchants: 0, store: 0, class: 0, settings: 0 }, ctab: 'all', mtab: 'buy', btab: 'apoth', stab: 'hero',
    owned: Object.fromEntries(D.SKINS.filter((k) => k.get === 'default' || k.get === 'owned').map((k) => [k.id, true])),
    skin: { sword: 'sword:crimson_oath', archer: 'archer:default', wizard: 'wizard:default' },
    accepted: {}, tracked: {}, bought: {}, listed: {}, applied: false,
  };
  Object.defineProperty(S.have, 'gold', { get: () => S.gold, set: (v) => { S.gold = v; }, enumerable: true });
  const V = window.LobbyViews(D, S);
  const VD = window.LobbyDive(D, S, V);
  const VC = window.LobbyClass(D, S, V);
  const $ = (id) => document.getElementById(id);
  const fmt = V.fmt;
  const HUB = ['contracts', 'class', 'sanctuary', 'market', 'merchants', 'store', 'settings'];
  const VIEW = { dive: () => VD.dive(), contracts: V.contracts, class: VC.classTab, settings: V.settings, sanctuary: V.sanctuary, market: V.market, merchants: V.merchants, store: VC.store, settle: V.settle };
  const DIVE_STEPS = ['hero', 'map', 'dive'];
  const LISTS = { class: () => D.HERO_ORDER.length, settings: () => V.settingsCount, contracts: () => V.contractList().length, sanctuary: () => S.stations.length, market: () => (S.mtab === 'sell' ? D.MINE : D.MARKET).length, merchants: () => (S.btab === 'armory' ? D.ARMORY : D.CONSUMABLES).length, store: VC.storeCount };

  /* ---------- Render ---------- */
  function banner(b) {
    return `<div class="rc-banner${b.tone ? ' rc-banner--' + b.tone : ''} is-slam"><h1 class="rc-banner__title">${b.title}</h1><span class="rc-banner__sub">${b.sub}</span>
      <span class="rc-banner__shards" aria-hidden="true"><i class="rc-shard"></i><i class="rc-shard"></i><i class="rc-shard"></i></span></div>`;
  }
  function tabs(t) {
    if (!t) return '';
    return `<div class="rc-tabs lobby-tabs" role="tablist" aria-label="Views">${t.map((x) => `<button class="rc-tab${x.on ? ' is-current' : ''}" type="button" role="tab" aria-selected="${x.on}" data-tab="${x.k}">${x.t}${x.n !== undefined ? ` <span class="rc-tab__count">${x.n}</span>` : ''}</button>`).join('')}</div>`;
  }
  let lastBanner = '';
  function render(opts = {}) {
    const app = $('app');
    const v = VIEW[S.screen]();
    app.dataset.screen = S.screen;
    app.dataset.tab = S.screen === 'dive' ? S.tab : '';
    app.classList.toggle('is-settle', S.screen === 'settle');
    const bkey = v.banner.title;
    $('head').innerHTML = (bkey === lastBanner ? banner(v.banner).replace(' is-slam', '') : banner(v.banner)) + (v.chips || tabs(v.tabs));
    lastBanner = bkey;
    $('list').innerHTML = v.list || '';
    $('aux').innerHTML = v.aux || '';
    $('aux').hidden = !v.aux;
    const led = $('ledger');
    led.innerHTML = v.ledger ? `<div class="lobby-ledger__in">${v.ledger}</div>` : '';
    led.classList.remove('is-swap'); void led.offsetWidth; led.classList.add('is-swap');
    $('stats').innerHTML = v.stats || '';
    $('stats').hidden = !v.stats;
    $('prompts').innerHTML = v.prompts || '';
    $('scene').className = 'lobby-scene' + (S.screen === 'settle' ? ` lobby-scene--${S.result}` : '');
    renderNav();
    placeKnob();
    requestAnimationFrame(markOverflow);
    if (opts.focus) focusMain(opts.focus);
  }
  function markOverflow() {
    [$('list'), document.querySelector('.lobby-ledger__in')].forEach((el) => {
      if (!el) return;
      const upd = () => { el.classList.toggle('is-overflow', el.scrollHeight > el.clientHeight + 2); el.classList.toggle('is-end', el.scrollTop + el.clientHeight >= el.scrollHeight - 2); };
      el.onscroll = upd; upd();
    });
  }
  function placeKnob() {
    const ul = document.querySelector('#list .rc-list'), cur = ul && ul.querySelector('[aria-selected="true"]'), k = ul && ul.querySelector('.rc-list__knob');
    if (!cur || !k) return;
    k.style.top = `${cur.parentElement.offsetTop + cur.offsetHeight / 2 - 9}px`;
    const box = $('list'), r = cur.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) cur.scrollIntoView({ block: 'nearest' });
  }
  /* Top nav (kit .rc-topnav): brand · tabs · Offline, callsign, level, gold, Friends. Contracts live under the Dive tab. */
  function renderNav() {
    const nav = $('nav'), cur = S.screen === 'contracts' ? 'dive' : S.screen, A = D.ACCOUNT;
    nav.hidden = S.screen === 'settle';
    const tabsHtml = D.NAV.map((n) => {
      const badge = n.id === 'vault' && S.newItems ? `<span class="rc-rail__badge" aria-label="${S.newItems} new">${S.newItems}</span>` : '';
      return `<a class="rc-tab rc-tab--nav" href="${n.href}" aria-label="${n.label}${badge ? `, ${S.newItems} new` : ''}"${n.id === 'vault' ? '' : ` data-go="${n.id}"`}${n.id === cur ? ' aria-current="page"' : ''} id="nav-${n.id}">
        <svg class="rc-tab__icon" aria-hidden="true"><use href="#i-${n.icon}"/></svg><span class="lobby-nav__full">${n.label}</span><span class="lobby-nav__short" aria-hidden="true">${n.short}</span>${badge}</a>`;
    }).join('');
    nav.innerHTML = `<a class="rc-topnav__brand" href="index.html?step=hero" data-go="dive"><img src="${D.A}emblem.webp" alt=""><span class="rc-topnav__name">Riftide</span><span class="rc-topnav__where">Sanctuary</span></a>
      <nav class="rc-topnav__tabs" aria-label="Sanctuary">${tabsHtml}</nav>
      <div class="rc-topnav__end"><span class="rc-tag rc-tag--muted lobby-nav__off">Offline</span><span class="lobby-nav__who">${A.callsign}</span><span class="rc-tag rc-tag--cobalt">Lv ${A.level}</span>
        <span class="rc-plate lobby-gold" aria-label="Gold ${fmt(S.gold)}"><span class="rc-coin" aria-hidden="true"></span><span class="rc-num">${fmt(S.gold)}</span></span>
        <button class="rc-btn rc-btn--sm lobby-friends" type="button" data-act="friends" aria-label="Friends, ${A.friends} online"><svg aria-hidden="true"><use href="#i-users"/></svg><span class="lobby-nav__full">Friends</span> (${A.friends})</button></div>`;
  }
  let booting = true;
  function focusMain(what) {
    if (booting) return;
    requestAnimationFrame(() => {
      let el = null;
      if (what === 'return') el = $('returnBtn');
      else if (what === 'dive') el = $('diveBtn');
      else if (what instanceof Element) el = what;
      else el = document.querySelector('#list [aria-selected="true"], #list [aria-pressed="true"]');
      if (el && el.isConnected) el.focus({ preventScroll: true });
    });
  }

  /* ---------- Navigation ---------- */
  let opener = null;
  function go(screen, o = {}) {
    if (screen !== S.screen && HUB.includes(screen)) opener = document.activeElement;
    if (screen !== S.screen) { clearTimeout(toastT); $('toast').innerHTML = ''; }
    if (screen === 'class' && S.screen !== 'class') S.sel.class = D.HERO_ORDER.indexOf(o.cls || S.hero);
    S.screen = screen;
    if (o.tab) S.tab = o.tab;
    render({ focus: o.focus || (screen === 'settle' ? 'return' : screen === 'dive' && S.tab === 'dive' ? 'dive' : 'list') });
    if (o.step !== undefined) S.step = o.step; else syncStep();
    renderSteps(); setURL();
  }
  function syncStep() {
    const id = S.screen === 'dive' ? S.tab : S.screen === 'settle' ? S.result : S.screen;
    const i = D.STEPS.findIndex((s) => s.id === id);
    if (i >= 0) S.step = i;
  }
  function back() {
    if (S.screen === 'settle') return;
    if (S.screen === 'dive') return S.tab === 'loadout' ? go('dive', { tab: 'hero' }) : undefined;
    go('dive', { focus: S.screen === 'contracts' ? opener : $('nav-dive') });
  }
  function move(d) {
    if (S.screen === 'dive') {
      if (S.tab === 'loadout') { const k = D.ARMOUR_SLOTS.map(([x]) => x); k.unshift('weapon'); S.slot = k[(k.indexOf(S.slot) + d + k.length) % k.length]; return render({ focus: 'list' }); }
      return go('dive', { tab: DIVE_STEPS[(DIVE_STEPS.indexOf(S.tab) + d + 3) % 3] });
    }
    if (!LISTS[S.screen]) return;
    const n = LISTS[S.screen]();
    S.sel[S.screen] = (S.sel[S.screen] + d + n) % n;
    render({ focus: 'list' });
  }

  /* ---------- Toast ---------- */
  let toastT = 0;
  function toast(kind, title, text) {
    const t = $('toast');
    const icon = kind === 'refusal' ? 'x' : 'check';
    t.innerHTML = `<div class="rc-toast rc-toast--${kind} is-in"><svg class="rc-toast__icon" aria-hidden="true"><use href="#i-${icon}"/></svg><span class="rc-toast__title">${title}</span><span class="rc-toast__text">${text}</span></div>`;
    clearTimeout(toastT);
    toastT = setTimeout(() => { const el = t.firstElementChild; if (el) { el.classList.add('is-leaving'); setTimeout(() => { t.innerHTML = ''; }, reduceMotion ? 0 : 180); } }, 3400);
  }
  function shake() { document.querySelectorAll('#aux .rc-cost.is-short').forEach((c) => { c.classList.remove('is-refused'); void c.offsetWidth; c.classList.add('is-refused'); }); }

  /* ---------- Actions (the screen's main verb) ---------- */
  function act() {
    const sc = S.screen;
    if (sc === 'contracts') {
      const c = V.contractList()[S.sel.contracts];
      if (!c || c.state === 'done' || S.accepted[c.id]) return;
      if (c.state === 'short') { shake(); return toast('refusal', 'Not yet', c.rule.replace(/<[^>]+>/g, '')); }
      S.accepted[c.id] = true; S.tracked[c.id] = true; render({ focus: 'list' });
      return toast('success', 'Contract accepted', `${c.name} is tracked on your raid HUD.`);
    }
    if (sc === 'sanctuary') {
      const s = S.stations[S.sel.sanctuary];
      if (s.tier >= s.max) return;
      if (V.stShort(s)) {
        const miss = s.cost.filter(([k, n]) => S.have[k] < n).map(([k, n]) => `${fmt(n - S.have[k])} ${D.VAL[k].name}`).join(', ');
        shake(); return toast('refusal', 'Not enough', `Missing ${miss}. Valuables must be Found-in-Raid.`);
      }
      s.cost.forEach(([k, n]) => { S.have[k] -= n; }); s.tier++;
      render({ focus: 'list' });
      return toast('success', `${s.name} · tier ${['0', 'I', 'II', 'III', 'IV'][s.tier]}`, 'Recorded in the Sanctuary ledger.');
    }
    if (sc === 'class') {
      const id = D.HERO_ORDER[S.sel.class];
      if (id === S.hero) return;
      S.hero = id; S.slot = 'weapon'; render({ focus: 'list' });
      return toast('success', `${D.HEROES[id].name} is your active hero`, 'Carried pack loot dropped into the shared vault.');
    }
    if (sc === 'market') {
      const sell = S.mtab === 'sell', it = (sell ? D.MINE : D.MARKET)[S.sel.market];
      if (sell) {
        const slots = D.LISTINGS[Math.max(1, S.stations.find((s) => s.id === 'trade').tier) - 1];
        if (S.listed[it.id]) return;
        if (!it.ex) return toast('refusal', 'Can’t list', 'Only items with the Extracted tag can go on the Market.');
        if (Object.keys(S.listed).length >= slots) return toast('refusal', 'No free slot', `Trade Post tier I holds ${slots} listings.`);
        S.listed[it.id] = true; render({ focus: 'list' });
        return toast('success', `${it.name} listed`, `${fmt(it.price)} g asking price.`);
      }
      if (S.bought[it.id]) return;
      if (it.price > S.gold) { shake(); return toast('refusal', 'Not enough gold', `Short ${fmt(it.price - S.gold)} g.`); }
      S.gold -= it.price; S.bought[it.id] = true; S.newItems++; S.vaultCount++;
      render({ focus: 'list' });
      return toast('success', `${it.name} bought`, 'It is in your vault, flagged New. It keeps its Extracted tag.');
    }
    if (sc === 'merchants') {
      const h = D.HEROES[S.hero];
      if (S.btab === 'armory') {
        const r = D.ARMORY[S.sel.merchants];
        if (h.mastery < r.need) { shake(); return toast('refusal', 'Locked', `Needs ${h.name} Mastery ${r.need}.`); }
        return;
      }
      const c = D.CONSUMABLES[S.sel.merchants];
      if (c.price > S.gold) { shake(); return toast('refusal', 'Not enough gold', `Short ${fmt(c.price - S.gold)} g.`); }
      const stack = S.belt.find((b) => b && b.id === c.id && b.qty < 5), free = S.belt.indexOf(null);
      if (!stack && free < 0) return toast('refusal', 'Belt is full', `All ${D.BELT} slots hold other consumables.`);
      S.gold -= c.price;
      if (stack) stack.qty++; else S.belt[free] = { ...c, qty: 1 };
      render({ focus: 'list' });
      return toast('success', `${c.name} added`, `Tactical belt slot ${stack ? S.belt.indexOf(stack) + 1 : free + 1}.`);
    }
    if (sc === 'store') { VC.storeAct(toast, goClass); return S.screen === 'store' ? render({ focus: 'list' }) : undefined; }
    if (sc === 'settle') return returnHome();
  }
  const goClass = (cls) => go('class', { cls });
  function returnHome() {
    let msg;
    if (!S.applied) {
      S.applied = true;
      if (S.result === 'extracted') { S.newItems += D.HAUL.length; S.vaultCount += D.HAUL.length; msg = `${D.HAUL.length} new items are in the vault, flagged New.`; }
      else {
        S.newItems += 1;
        const w = D.HEROES[S.hero].weapon; w.lives = Math.max(0, w.lives - 1);
        let scrap = 0;
        Object.keys(S.armour).forEach((k) => { const it = S.armour[k]; if (!it) return; it.lives--; if (it.lives <= 0) { scrap += Math.round(it.value * 0.45); S.armour[k] = null; } });
        S.gold += scrap; S.belt = [null, null, null, null];
        if (S.pocket[0]) S.pocket[0].ex = false;
        msg = `Your pocketed key is home without its Extracted tag.${scrap ? ` Shattered gear paid ${scrap} g.` : ''}`;
      }
    } else msg = 'Settlement already recorded.';
    go('dive', { tab: 'loadout', step: 1, focus: $('nav-dive') });
    toast('success', 'Welcome back to the Sanctuary', msg);
  }

  /* ---------- Events ---------- */
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button, a');
    if (!t || t.closest('#pres')) return;
    if (t.getAttribute('aria-disabled') === 'true' && !t.dataset.map) return;
    const d = t.dataset;
    if (d.go) { e.preventDefault(); return d.go === 'dive' ? go('dive', { tab: S.screen === 'dive' ? S.tab : 'hero', focus: t }) : go(d.go); }
    if (d.allies !== undefined || d.rivals !== undefined) { const k = d.allies !== undefined ? 'allies' : 'rivals'; S[k] = +d[k]; render(); return focusMain(document.querySelector(`[data-${k}="${S[k]}"]`)); }
    if (d.hero) { S.hero = d.hero; S.slot = 'weapon'; const m = D.MAPS.find((x) => x.id === S.map); if (m.needMastery && D.HEROES[S.hero].mastery < m.needMastery) S.map = 'sunken_vault'; render(); return focusMain(document.querySelector(`[data-hero="${S.hero}"]`)); }
    if (d.map) {
      if (t.getAttribute('aria-disabled') === 'true') { const m = D.MAPS.find((x) => x.id === d.map); return toast('refusal', 'Locked', `${m.name} needs Mastery ${m.needMastery} with the hero you bring.`); }
      S.map = d.map; render(); syncStep(); renderSteps(); setURL(); return focusMain(document.querySelector(`[data-map="${S.map}"]`));
    }
    if (d.queue) { S.queue = d.queue; render(); return focusMain(document.querySelector(`[data-queue="${S.queue}"]`)); }
    if (t.hasAttribute('data-fill')) { S.fill = !S.fill; render(); return focusMain(document.querySelector('[data-fill]')); }
    if (d.skin) {
      const k = D.SKINS.find((x) => x.id === d.skin);
      if (VC.owned(k)) {
        S.skin[k.cls] = k.id; render(); focusMain(document.querySelector(`[data-skin="${k.id}"]`));
        return toast('success', `${k.name} equipped`, `${D.HEROES[k.cls].name} · looks only, zero stats.`);
      }
      if (k.get === 'store') { S.stab = 'hero'; S.sel.store = VC.storeIndex(k.id); return go('store'); }
      return toast('brass', `${k.name} · earn only`, k.get === 'mastery' ? `Reach Class Mastery 20 with the ${D.HEROES[k.cls].name}. Never sold.` : 'A Seasonal Prestige milestone. Never sold.');
    }
    if (d.tab) {
      if (S.screen === 'dive') { if (d.slot) S.slot = d.slot; return go('dive', { tab: d.tab }); }
      if (S.screen === 'contracts') { S.ctab = d.tab; S.sel.contracts = 0; }
      else if (S.screen === 'market') { S.mtab = d.tab; S.sel.market = 0; }
      else if (S.screen === 'merchants') { S.btab = d.tab; S.sel.merchants = 0; }
      else if (S.screen === 'store') { S.stab = d.tab; S.sel.store = 0; }
      else return toast('brass', 'Scout Roost not built', 'Build it to send scavengers on 2 h / 8 h runs.');
      return render({ focus: 'list' });
    }
    if (d.sel !== undefined) {
      if (S.screen === 'dive') { S.slot = d.slot; return render({ focus: 'list' }); }
      S.sel[S.screen] = +d.sel; return render({ focus: 'list' });
    }
    switch (d.act) {
      case 'prev': return move(-1);
      case 'next': return move(1);
      case 'back': return back();
      case 'do': return act();
      case 'return': return returnHome();
      case 'equipin': { const k = VC.current(); return k && k.cls ? goClass(k.cls) : undefined; }
      case 'friends': return toast('brass', 'Friends (0)', 'Offline guest. Link an account to party up with friends online.');
      case 'track': {
        const c = V.contractList()[S.sel.contracts];
        if (!c) return;
        if (S.tracked[c.id]) delete S.tracked[c.id]; else S.tracked[c.id] = true;
        if (S.ctab === 'tracked') S.sel.contracts = 0;
        return render({ focus: 'list' });
      }
      default: break;
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key, inPres = e.target.closest && e.target.closest('#pres');
    if (/^[1-9]$/.test(k)) { e.preventDefault(); return goStep(+k - 1); }
    if (k === 'ArrowRight' && !inPres) { e.preventDefault(); return goStep(S.step + 1); }
    if (k === 'ArrowLeft' && !inPres) { e.preventDefault(); return goStep(S.step - 1); }
    if (k === 'Escape') { e.preventDefault(); if (!$('presBody').hidden) return togglePres(false); return back(); }
    if (inPres) return;
    const lower = k.toLowerCase();
    const listy = S.screen !== 'dive' || S.tab === 'loadout';
    if (lower === 'q' || (k === 'ArrowUp' && listy)) { e.preventDefault(); return move(-1); }
    if (lower === 'e' || (k === 'ArrowDown' && listy)) { e.preventDefault(); return move(1); }
    if (lower === 'c' && S.screen === 'dive') { e.preventDefault(); return go('contracts'); }
    if (lower === 't' && S.screen === 'contracts') { const b = document.querySelector('[data-act="track"]'); if (b) b.click(); return; }
    if (lower === 'v' && S.screen === 'dive') { location.href = '../inventory/index.html?from=lobby'; return; }
    if (k === 'Enter') {
      if (S.screen === 'settle') { e.preventDefault(); return returnHome(); }
      if (HUB.includes(S.screen) && e.target.closest('#list .rc-row, body') && (e.target === document.body || e.target.closest('.rc-row'))) { e.preventDefault(); return act(); }
    }
  });

  /* ---------- Presenter ---------- */
  function goStep(i) {
    const n = D.STEPS.length;
    S.step = (i + n) % n;
    const s = D.STEPS[S.step];
    if (s.id === 'extracted' || s.id === 'fallen') { S.result = s.id; S.applied = false; return go('settle', { step: S.step }); }
    if (HUB.includes(s.id)) return go(s.id, { step: S.step });
    return go('dive', { tab: s.id, step: S.step });
  }
  function renderSteps() {
    $('presSteps').innerHTML = D.STEPS.map((s, i) => `<li><button type="button" data-step="${i}"${i === S.step ? ' aria-current="step"' : ''}><span class="k">${i + 1}</span>${s.j} · ${s.label}</button></li>`).join('');
    const s = D.STEPS[S.step];
    $('presCaption').textContent = `${S.step + 1}/${D.STEPS.length} · ${s.j} · ${s.label}`;
  }
  function togglePres(open) {
    $('presBody').hidden = !open;
    $('presToggle').setAttribute('aria-expanded', String(open));
    if (!open) $('presToggle').focus();
  }
  $('presToggle').addEventListener('click', () => togglePres($('presBody').hidden));
  $('pres').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.step) goStep(+b.dataset.step);
    if (b.dataset.vp) setViewport(b.dataset.vp);
  });
  function setURL() {
    try {
      const q = new URLSearchParams();
      if (S.screen === 'settle') { q.set('step', 'settlement'); q.set('result', S.result); }
      else q.set('step', D.STEPS[S.step].id);
      if (S.vp !== 'fit') q.set('vp', S.vp);
      history.replaceState(null, '', `${location.pathname}?${q}`);
    } catch (err) { /* file:// sandbox: URL sync is optional */ }
  }

  /* ---------- Viewport: fit the window, or a fixed device scaled to fit ---------- */
  const VPS = { 1920: [1920, 1080], 1280: [1280, 720], touch: [844, 390] };
  function fit() {
    const app = $('app'), size = VPS[S.vp];
    if (!size) { app.style.cssText = ''; app.classList.remove('is-fixed'); return; }
    const [w, h] = size, k = Math.min(1, innerWidth / w, innerHeight / h);
    app.classList.add('is-fixed');
    app.style.width = `${w}px`; app.style.height = `${h}px`;
    app.style.transform = `translate(${Math.round((innerWidth - w * k) / 2)}px, ${Math.round((innerHeight - h * k) / 2)}px) scale(${k.toFixed(4)})`;
  }
  function setViewport(vp) {
    S.vp = VPS[vp] ? String(vp) : 'fit';
    const touch = S.vp === 'touch';
    document.body.classList.toggle('rc-touch', touch);
    $('app').classList.toggle('is-touch', touch);
    document.querySelectorAll('#pres [data-vp]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vp === S.vp)));
    fit(); setURL(); requestAnimationFrame(() => { placeKnob(); markOverflow(); });
  }
  addEventListener('resize', () => { fit(); placeKnob(); markOverflow(); });

  /* ---------- Init from ?step= &result= &vp= ---------- */
  const q = new URLSearchParams(location.search);
  const vpRaw = (q.get('vp') || (q.has('touch') ? 'touch' : 'fit')).toLowerCase();
  setViewport({ small: '1280', phone: 'touch', desktop: 'fit' }[vpRaw] || vpRaw);
  const step = (q.get('step') || 'hero').toLowerCase();
  if (step === 'settlement') goStep((q.get('result') || '').toLowerCase() === 'fallen' ? 5 : 4);
  else { const i = D.STEPS.findIndex((s) => s.id === step); goStep(i >= 0 ? i : 0); }
  booting = false;
})();
