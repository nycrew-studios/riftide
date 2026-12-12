/* Riftide · In-raid HUD · Riftcut Ledger (round 3).
   Behaviour is round 2's (painted/hud) one-for-one: same steps, URL params, presenter, controls,
   anchors and stage scaling. Only the markup now uses the Riftcut kit (.rc-*). */
(() => {
'use strict';
/* ------------------------------------------------------------------ utils */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const stage = $('#stage');
const INV = '../inventory/index.html?from=hud';
const PACK = INV + '&view=pack';
const A = '../../assets/';
const VP = { desktop: { w: 1920, h: 1080 }, small: { w: 1280, h: 720 }, touch: { w: 844, h: 390 } };
const icon = (id) => `<svg aria-hidden="true"><use href="#i-${id}"/></svg>`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const say = (msg) => { const sr = $('#sr'); sr.textContent = ''; setTimeout(() => { sr.textContent = msg; }, 30); };
const restart = (el, cls) => { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
const key = (k, sm) => `<span class="rc-key${sm ? ' rc-key--sm' : ''}${k === 'LMB' || k === 'RMB' ? ' rc-key--mouse' : ''}">${k}</span>`;
/* ----------------------------------------------------- timeline + tweens */
let timers = [], tweens = [];
function at(ms, fn) { const id = setTimeout(fn, ms); timers.push(id); return id; }
function tween(dur, upd, done) { const t = { t0: performance.now(), dur, upd, done, dead: false }; tweens.push(t); return t; }
function killAll() { timers.forEach(clearTimeout); timers = []; tweens.forEach((t) => { t.dead = true; }); tweens = []; }
/* MAPS, KIT, BRIEF, item lists etc. live in hud.data.js */
/* ------------------------------------------------- anchors */
function anchor(k) {
  const m = MAPS[S.map];
  if (S.vp === 'desktop') return m.a1920[k].slice();
  const [ix, iy] = m.a844[k];
  if (S.vp === 'touch') return [ix, iy];
  const { w, h } = VP.small; const s = Math.max(w / 844, h / 390);
  const ox = (844 * s - w) / 2, oy = (390 * s - h) / 2;
  return [((ix / 100) * 844 * s - ox) / w * 100, ((iy / 100) * 390 * s - oy) / h * 100];
}
const S = {
  vp: 'desktop', map: 'sunken', step: 0, hp: 1000, max: 1000, ghost: null, stam: 100, cds: {}, chain: 0,
  belt: [{ name: 'Healing Potion', img: 'items/potion.webp', n: 3, tier: 1 }, null, null, null],
  drinking: false, downed: false, bleed: null, helpCalled: false, reviveTry: 0,
  raidEnd: 0, haul: 500, act: null, veilLifting: false, riftOpen: false, lastClock: ''
};
/* ------------------------------------------------------- world helpers */
function place(el, [x, y]) { el.style.left = x + '%'; el.style.top = y + '%'; }
function addMarker(html, pos, cls, layer = '#markers') {
  const el = document.createElement('div'); el.className = cls; el.innerHTML = html; place(el, pos);
  $(layer).append(el); return el;
}
function setFrame() {
  const m = MAPS[S.map]; const big = S.vp === 'desktop'; const img = $('#world-img');
  img.src = big ? m.img[1920] : m.img[844]; img.width = big ? 1920 : 844; img.height = big ? 1080 : 390;
  $('#map-name').textContent = m.name; $('#veil-title').textContent = m.title; $('#veil-art').src = A + m.art;
  $('#out-kicker').textContent = `${m.name} · 3 of 3 squad out · 11:02 left`;
  $('#recap-kicker').textContent = `${m.name} · raid over at 11:48`;
}
function buildPlates() {
  $('#plates').innerHTML = '';
  const sera = addMarker('<span class="hud-plate__name">Sera</span><div class="rc-bar rc-bar--ally" style="--v:.78"><i class="rc-bar__fill"></i></div>', anchor('sera'), 'hud-plate hud-plate--ally', '#plates');
  sera.id = 'plate-sera';
  const th = anchor('thrall');
  if (th[0] > 4 && th[0] < 96 && S.vp !== 'touch') { /* on touch it would sit under the player frame */
    addMarker('<span class="hud-plate__name">Drowned Thrall</span><div class="rc-bar rc-bar--enemy" style="--v:.6"><i class="rc-bar__fill"></i></div>', th, 'hud-plate hud-plate--enemy', '#plates').id = 'plate-thrall';
  }
}
function floatDmg(n) {
  const [x, y] = anchor('player');
  const el = addMarker('', [x + (Math.random() * 4 - 2), y - 8], 'hud-dmg'); el.textContent = '−' + n;
  setTimeout(() => el.remove(), 950);
}
const gon12 = (rx, ry, cx = 50, cy = 50) => Array.from({ length: 12 }, (_, i) => { const a = i * Math.PI / 6; return `${(cx + rx * Math.cos(a)).toFixed(1)},${(cy + ry * Math.sin(a)).toFixed(1)}`; }).join(' ');
/* ChannelRing: controller around the kit's .rc-ring (tag hangs above it) */
function channel({ pos, who, verb, dur, onDone, cls = 'rc-ring--extract' }) {
  const label = `${who} · ${verb}`;
  const pin = addMarker(`<span class="rc-tag ${RING_TAG[cls] || 'rc-tag--teal'}"></span>
    <div class="rc-ring ${cls}" style="--p:0" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
      <span class="rc-ring__center"><span class="rc-ring__time"></span><span class="rc-ring__label">sec</span></span></div>`, pos, 'hud-ringpin is-new');
  const ring = $('.rc-ring', pin), time = $('.rc-ring__time', pin), unit = $('.rc-ring__label', pin), lab = $('.rc-tag', pin);
  lab.textContent = label; ring.setAttribute('aria-label', label);
  const setP = (p) => { ring.style.setProperty('--p', p.toFixed(4)); ring.setAttribute('aria-valuenow', String(Math.round(p * 100))); };
  let tw = null;
  const ctl = {
    el: pin,
    run() {
      tw = tween(dur, (p) => { setP(p); time.textContent = ((1 - p) * dur / 1000).toFixed(1); },
        () => { pin.classList.add('is-done'); setTimeout(() => pin.remove(), 220); if (onDone) onDone(); });
    },
    interrupt(reason) {
      if (tw) tw.dead = true;
      restart(pin, 'is-interrupted'); time.textContent = '✕'; unit.textContent = '';
      lab.className = 'rc-tag rc-tag--coral'; lab.textContent = reason; say(reason);
    },
    setProgress(p, t, u = '') { setP(p); time.textContent = t; unit.textContent = u; },
    remove() { if (tw) tw.dead = true; pin.remove(); }
  };
  if (dur) ctl.run();
  return ctl;
}
/* EdgeArrow: on the screen edge, from the player toward an off-screen target */
let edges = [];
function addEdge({ target, tone = 'enemy', name, dist }) {
  const el = document.createElement('div'); el.className = 'hud-edge'; el.dataset.tone = tone;
  el.innerHTML = `<span class="hud-edge__chev">${icon('chev')}</span><span class="rc-tag ${tone === 'ally' ? 'rc-tag--emerald' : 'rc-tag--coral'}"></span>`;
  $('.rc-tag', el).textContent = `${name} · ${dist}`;
  $('#edges').append(el);
  const e = { el, target }; edges.push(e); placeEdge(e); return e;
}
function placeEdge(e) {
  const { w, h } = VP[S.vp];
  const inX = S.vp === 'touch' ? 140 : S.vp === 'small' ? 170 : 220;
  const inY = S.vp === 'touch' ? 70 : S.vp === 'small' ? 120 : 150;
  const p = anchor('player'); const ox = p[0] / 100 * w, oy = p[1] / 100 * h;
  const dx = e.target[0] / 100 * w - ox, dy = e.target[1] / 100 * h - oy;
  const ts = [];
  if (dx > 0) ts.push((w - inX - ox) / dx); if (dx < 0) ts.push((inX - ox) / dx);
  if (dy > 0) ts.push((h - inY - oy) / dy); if (dy < 0) ts.push((inY - oy) / dy);
  const t = Math.min(...ts.filter((v) => v > 0));
  e.el.style.left = (ox + dx * t) + 'px'; e.el.style.top = (oy + dy * t) + 'px';
  e.el.style.setProperty('--ang', (Math.atan2(dy, dx) * 180 / Math.PI) + 'deg');
}
const pulseEdge = (e) => restart(e.el, 'is-hit');
function killEdges() { $('#edges').innerHTML = ''; edges = []; }
/* Minimap ping (stage % → map units around the player's room). Never used for extraction. */
function mmPing(kind, [x, y]) {
  const p = anchor('player');
  const mx = Math.max(8, Math.min(192, 100 + (x - p[0]) * 1.1)), my = Math.max(8, Math.min(192, 114 + (y - p[1]) * 1.1));
  const c = PING_MM[kind];
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  g.innerHTML = `<polygon points="${mx},${my - 11} ${mx + 11},${my} ${mx},${my + 11} ${mx - 11},${my}" fill="none" stroke="${c}" stroke-width="2" opacity=".6"/><polygon points="${mx},${my - 6} ${mx + 6},${my} ${mx},${my + 6} ${mx - 6},${my}" fill="${c}" stroke="#0c0a12" stroke-width="2"/>`;
  $('#mm-pings').append(g); return g;
}
/* ------------------------------------------------------------- vitals */
function renderHP() {
  const p = S.hp / S.max; const bar = $('#hpbar');
  bar.style.setProperty('--v', p.toFixed(4)); bar.style.setProperty('--t', p.toFixed(4));
  bar.style.setProperty('--g', S.ghost == null ? 0 : (S.ghost / S.max).toFixed(4));
  $('#hpnum').textContent = `${Math.round(S.hp)} / ${S.max}`;
  bar.setAttribute('aria-valuenow', String(Math.round(S.hp)));
  const crit = p > 0 && p < 0.35;
  if (crit !== stage.classList.contains('is-critical')) { stage.classList.toggle('is-critical', crit); if (crit) say('Health critical'); }
  bar.classList.toggle('is-low', crit); $('#crit').hidden = !crit;
}
function setHP(v) { S.hp = Math.max(0, Math.min(S.max, v)); renderHP(); }
function renderStam() { const b = $('#stambar'); b.style.setProperty('--v', (S.stam / 100).toFixed(4)); b.setAttribute('aria-valuenow', String(Math.round(S.stam))); }
function damage(n) { if (S.downed) return; setHP(S.hp - n); floatDmg(n); restart(stage, 'is-hit'); if (S.hp <= 0) goDown(); }
function showRegen(amt) { $('#regen').hidden = false; $('#regen-amt').textContent = '+' + amt; }
function hideRegen() { $('#regen').hidden = true; }
/* --------------------------------------------------------- kit + belt */
function buildKit() {
  $('#kit').innerHTML = KIT.map((k) => {
    const a = k.key in ARC ? ARC[k.key] * Math.PI / 180 : 0;
    const ax = k.key in ARC ? (ARC_R * Math.cos(a)).toFixed(1) : 0, ay = k.key in ARC ? (ARC_R * Math.sin(a)).toFixed(1) : 0;
    return `<span class="hud-cell${k.gap ? ' hud-cell--gap' : ''}" style="--ax:${ax}px;--ay:${ay}px">
      <button class="rc-ability is-ready${k.ult ? ' rc-ability--ult' : ''}" type="button" data-ability="${k.key}" aria-label="${k.cap}: ${esc(k.name)}, ready">
        <img class="rc-ability__art" src="${A}${k.img}" alt="">
        ${k.key === 'lmb' ? '<span class="hud-chain" aria-hidden="true"><i class="is-on"></i><i></i><i></i></span>' : ''}
        <span class="rc-ability__cd" aria-hidden="true"></span><span class="rc-ability__sec" aria-hidden="true"></span>
      </button>${key(k.cap)}
      <span class="rc-cut hud-tip" aria-hidden="true"><span class="hud-tip__name">${esc(k.name)}</span><span class="hud-tip__meta">${k.cd ? 'Cooldown ' + k.cd + ' s' : '3-hit chain · no cooldown'}</span></span>
    </span>`;
  }).join('');
}
function renderBelt() {
  $('#belt').innerHTML = S.belt.map((it, i) => (it && it.n > 0
    ? `<span class="hud-cell"><button class="rc-tile rc-tile--dark" data-tier="${it.tier}" type="button" data-belt="${i}" aria-label="Belt ${i + 1}: ${esc(it.name)}, ${TIER[it.tier]}, ${it.n} left">
        <span class="hud-slot-fill" aria-hidden="true"></span><img class="rc-tile__art" src="${A}${it.img}" alt=""><span class="rc-pip"></span><span class="rc-tile__count">×${it.n}</span></button>${key(i + 1, true)}</span>`
    : `<span class="hud-cell"><button class="rc-tile rc-tile--dark is-empty" type="button" data-belt="${i}" aria-label="Belt ${i + 1}: empty"></button>${key(i + 1, true)}</span>`)).join('');
}
const abEl = (k) => $(`[data-ability="${k}"]`);
const slotEl = (i) => $(`[data-belt="${i}"]`);
/* Refusal: coral line + shake + the specific reason, pinned beside the control */
function refuse(el, msg) {
  if (!el) return;
  const cell = el.closest('.hud-cell') || el.parentElement;
  restart(el, 'is-refused');
  const old = $('.hud-refusal', cell); if (old) old.remove();
  const b = document.createElement('span'); b.className = 'hud-refusal'; b.setAttribute('role', 'status');
  b.innerHTML = `<span class="rc-toast rc-toast--refusal is-in"><span class="rc-toast__icon">${icon('hand')}</span><span class="rc-toast__title"></span></span>`;
  $('.rc-toast__title', b).textContent = msg;
  cell.classList.add('has-refusal'); cell.append(b); say(msg);
  setTimeout(() => b.classList.add('is-leaving'), 1800);
  setTimeout(() => { b.remove(); el.classList.remove('is-refused'); cell.classList.remove('has-refusal'); }, 2000);
}
function cast(k0) {
  const k = KIT.find((x) => x.key === k0); const el = abEl(k0);
  if (!k || !el) return;
  if (S.downed) { refuse(el, 'Can’t act while downed'); return; }
  const cd = S.cds[k0];
  if (cd) { const rem = Math.max(0, (cd.end - performance.now()) / 1000); refuse(el, `${k.name} ready in ${rem.toFixed(1)} s`); return; }
  if (k0 === 'shift' && S.stam < 25) { refuse(el, 'Not enough stamina'); return; }
  restart(el, 'is-cast');
  if (k0 === 'lmb') { S.chain = (S.chain + 1) % 3; $$('.hud-chain i', el).forEach((pip, i) => pip.classList.toggle('is-on', i <= S.chain)); return; }
  S.cds[k0] = { end: performance.now() + k.cd * 1000, dur: k.cd * 1000 };
  if (k0 === 'shift') { const s0 = S.stam - 25; S.stam = s0; renderStam(); tween(2400, (p) => { S.stam = s0 + 25 * p; renderStam(); }); }
}
function renderCooldowns(now) {
  KIT.forEach((k) => {
    const el = abEl(k.key); if (!el) return;
    const cd = S.cds[k.key]; const t = $('.rc-ability__sec', el);
    if (!cd) return;
    const rem = cd.end - now;
    if (rem <= 0) {
      delete S.cds[k.key]; el.style.setProperty('--cd', 0); t.textContent = '';
      el.classList.add('is-ready'); restart(el, 'is-burst');
      el.setAttribute('aria-label', `${k.cap}: ${k.name}, ready`);
      return;
    }
    el.classList.remove('is-ready');
    el.style.setProperty('--cd', (rem / cd.dur).toFixed(4));
    const txt = rem < 3000 ? (rem / 1000).toFixed(1) : String(Math.ceil(rem / 1000));
    if (t.textContent !== txt) { t.textContent = txt; el.setAttribute('aria-label', `${k.cap}: ${k.name}, ready in ${txt} s`); }
  });
}
function useBelt(i) {
  const el = slotEl(i); const it = S.belt[i];
  if (!it || it.n <= 0) { refuse(el, 'Empty slot · fill it from your satchel (I)'); return; }
  if (S.downed) { refuse(el, 'Can’t drink while downed'); return; }
  if (S.drinking) { refuse(el, 'Already drinking'); return; }
  if (S.hp >= S.max) { refuse(el, 'Already at full health'); return; }
  S.drinking = true; say('Drinking Healing Potion');
  channel({ pos: anchor('player'), who: 'You', verb: 'Drinking', dur: 1600, cls: 'hud-ring--drink' });
  tween(1600, (p) => { const s = slotEl(i); if (s) s.style.setProperty('--fill', p); }, () => {
    S.belt[i].n -= 1; renderBelt();
    const from = S.hp, to = Math.min(S.max, S.hp + 350);
    S.ghost = to; renderHP(); showRegen(to - from);
    tween(5000, (p) => { setHP(from + (to - from) * p); $('#regen-t').textContent = ((1 - p) * 5).toFixed(1) + ' s'; },
      () => { S.ghost = null; renderHP(); hideRegen(); S.drinking = false; say('Heal complete'); });
  });
}
/* --------------------------------------------------------- squad + feed */
function setMate(id, state, label) {
  const el = $(`[data-mate="${id}"]`);
  const txt = label || { ok: '', coming: 'Coming', reviving: 'Reviving you', pinged: 'Pinged', down: 'Downed' }[state] || '';
  const slot = $('[data-mate-state]', el);
  slot.innerHTML = txt ? `<span class="rc-tag ${state === 'down' ? 'rc-tag--coral' : 'rc-tag--emerald'}"></span>` : '';
  if (txt) slot.firstElementChild.textContent = txt;
  el.classList.toggle('is-down', state === 'down');
}
const setMateHP = (id, p) => $(`[data-mate="${id}"] [data-mate-bar]`).style.setProperty('--v', p);
function pushFeed(r, fresh = true) {
  const li = document.createElement('li'); li.className = 'rc-cut hud-feed__row' + (fresh ? ' is-new' : '');
  if (r.sys) { li.innerHTML = `${icon('sound')}<span class="hud-feed__sys"></span>`; $('.hud-feed__sys', li).textContent = r.sys; }
  else {
    li.innerHTML = `<span class="hud-feed__who is-${r.ak}"></span>${icon('skull')}<span class="hud-feed__who is-${r.bk}"></span>`;
    const w = $$('.hud-feed__who', li); w[0].textContent = r.a; w[1].textContent = r.b;
  }
  const feed = $('#feed'); feed.prepend(li);
  while (feed.children.length > 4) feed.lastElementChild.remove();
}
function resetFeed() { $('#feed').innerHTML = ''; FEED0.slice().reverse().forEach((r) => pushFeed(r, false)); }
/* ----------------------------------------------- brief (corner + veil) */
const keysOf = (b, sm) => `<span class="hud-keys">${b.listen ? `<span class="rc-tag rc-tag--teal">${icon('sound')}Listen</span>` : b.keys.map((k) => key(k, sm)).join('')}</span>`;
function buildBrief() {
  $('#brief-list').innerHTML = BRIEF.map((b) => `<li class="hud-brief__row">${keysOf(b, true)}<b>${b.title}</b><span>${b.text}</span></li>`).join('');
  $('#veil-brief').innerHTML = BRIEF.map((b) => `<li class="hud-orders__col">${keysOf(b)}<b>${b.title}</b><span class="hud-orders__text">${b.text}</span></li>`).join('');
}
function setBrief(state, force = false) {
  const el = $('#brief');
  if (state === 'open' && S.vp === 'touch' && !force) state = 'closed'; /* touch: folded unless asked */
  el.hidden = state === 'hidden';
  if (state !== 'hidden') { el.dataset.state = state; $('#brief-toggle').setAttribute('aria-expanded', String(state === 'open')); }
}
/* Outcome lists: kit row + paper tile; title colour = state */
function itemRow(o) {
  const lives = o.lives ? `<span class="rc-lives${o.lives[0] === 1 ? ' rc-lives--last' : ''}">${Array.from({ length: o.lives[1] }, (_, i) => `<i${i >= o.lives[0] ? ' class="is-spent"' : ''}></i>`).join('')}</span>` : '';
  const seal = o.seal === undefined ? '' : `<span class="rc-tile__seal${o.seal ? '' : ' rc-tile__seal--none'}"></span>`;
  return `<li><div class="rc-row rc-row--${o.st}">
    <span class="rc-tile" data-tier="${o.tier}"><img class="rc-tile__art" src="${A}${o.img}" alt=""><span class="rc-pip" role="img" aria-label="T${o.tier} ${TIER[o.tier]}"></span>${seal}${lives}${o.count ? `<span class="rc-tile__count">×${o.count}</span>` : ''}</span>
    <span class="rc-row__main"><span class="rc-row__title">${esc(o.name)}</span><span class="rc-row__meta"><span class="rc-tiername" data-tier="${o.tier}">T${o.tier} ${TIER[o.tier]}</span><span>${esc(o.kind)}</span>${o.tag || ''}</span></span>
    <span class="rc-row__aside"><span>${esc(o.v)}</span>${o.w ? `<small>${o.w}</small>` : ''}</span>
  </div></li>`;
}
function buildItems() {
  $('#out-items').innerHTML = OUT_ITEMS.map(itemRow).join('');
  $('#recap-lost').innerHTML = LOST_ITEMS.map(itemRow).join('');
  $('#recap-kept').innerHTML = KEPT_ITEMS.map(itemRow).join('');
  $('#dsrc').innerHTML = DSRC.map(([l, n, v, pve]) => `<li class="${pve ? 'is-pve' : ''}"><div class="rc-barhead"><span>${l}</span><b>${n}</b></div><div class="rc-bar rc-bar--enemy" style="--v:${v}"><i class="rc-bar__fill"></i></div></li>`).join('');
}
/* ------------------------------------------------- context action (F) */
function setAct(act) {
  S.act = act;
  const btn = $('#touch-act'); btn.hidden = !act; if (act) btn.textContent = act.short;
  $$('.hud-prompt').forEach((p) => p.remove());
  if (!act) return;
  const el = document.createElement(act.href ? 'a' : 'button');
  el.className = 'rc-plate hud-prompt is-interactive';
  if (act.href) el.href = act.href; else { el.type = 'button'; el.addEventListener('click', act.run); }
  el.innerHTML = `${key('F')}<span class="hud-prompt__verb"></span>`;
  $('.hud-prompt__verb', el).textContent = act.label;
  place(el, anchor(act.at)); $('#markers').append(el);
}
const CHEST_ACT = { label: 'Search vault chest', short: 'Search', at: 'chest', href: INV, run: () => { location.href = INV; } };
/* ----------------------------------------------------------- ping wheel */
function pingSpot(kind) {
  const p = anchor('player');
  return { enemy: anchor('thrall'), loot: anchor('chest'), go: [p[0] + 14, p[1] + 6], danger: [p[0] - 10, p[1] - 4] }[kind];
}
function openWheel(user = false) {
  if (S.downed) return;
  const w = $('#pingwheel'); place(w, anchor('player')); w.hidden = false;
  $$('.pw', w).forEach((b) => b.classList.remove('is-hot'));
  if (user) $('.pw', w).focus({ preventScroll: true });
}
function closeWheel() { $('#pingwheel').hidden = true; }
const pinHTML = (kind, label) => `<span class="rc-tag ${PING_TAG[kind]}">${esc(label)}</span><span class="rc-cut hud-ping__pin">${icon(kind)}</span><span class="hud-ping__stem"></span><span class="hud-ping__ground"></span>`;
function choosePing(kind, by = 'You') {
  closeWheel();
  const pos = pingSpot(kind);
  const m = addMarker(pinHTML(kind, `${PING_NAME[kind]} · ${by}`), pos, 'hud-ping'); m.dataset.kind = kind;
  const g = mmPing(kind, pos); say(`${PING_NAME[kind]} pinged`);
  at(8000, () => { m.remove(); g.remove(); });
}
/* --------------------------------------------------- downed + revive */
function goDown() {
  if (S.downed) return;
  S.downed = true; S.helpCalled = false; closeWheel(); setAct(null);
  stage.classList.add('is-downed'); stage.classList.remove('is-critical');
  setHP(0); $('#crit').hidden = true;
  $('#downed').hidden = false; $('#btn-help').setAttribute('aria-pressed', 'false'); $('#help-label').textContent = 'Call for help';
  const ring = channel({ pos: anchor('player'), who: 'You', verb: 'Bleeding out', dur: 0, cls: 'rc-ring--danger' });
  ring.setProgress(1, '30', 'sec');
  S.bleed = { left: 30, total: 30, paused: false, ring };
  say('Downed. Bleeding out in 30 seconds. Press C to call for help.');
}
function tickBleed(dt) {
  const b = S.bleed; if (!b || b.paused) return;
  b.left = Math.max(0, b.left - dt); const s = Math.ceil(b.left);
  b.ring.setProgress(b.left / b.total, String(s), 'sec'); $('#bleed-num').textContent = `${s} s`;
  if (b.left <= 0) die('bled');
}
function callHelp() {
  if (!S.downed || S.helpCalled) return;
  S.helpCalled = true;
  $('#btn-help').setAttribute('aria-pressed', 'true'); $('#help-label').textContent = 'Help called';
  const p = anchor('player');
  const m = addMarker(pinHTML('help', 'Help · You'), [p[0] + 7, p[1] - 4], 'hud-ping'); m.dataset.kind = 'help';
  mmPing('help', p); setMate('sera', 'coming'); say('Help called. Sera is coming.');
  at(1400, () => { m.remove(); startRevive(); });
}
function startRevive() {
  if (!S.downed) return;
  S.reviveTry += 1;
  S.bleed.paused = true; $('#bleed-cap').textContent = 'Paused · Sera is reviving you';
  S.bleed.ring.el.classList.add('is-dim'); setMate('sera', 'reviving');
  const ring = channel({ pos: anchor('sera'), who: 'Sera', verb: 'Reviving you', dur: 4000, onDone: revived, cls: 'rc-ring--revive' });
  if (S.reviveTry === 1) {
    at(1700, () => {
      ring.interrupt('Interrupted · Sera was hit');
      S.bleed.paused = false; S.bleed.ring.el.classList.remove('is-dim'); $('#bleed-cap').textContent = 'Bleeding out';
      setMate('sera', 'coming', 'Retrying');
      at(1400, () => { ring.remove(); startRevive(); });
    });
  }
}
function revived() {
  if (!S.downed) return;
  S.downed = false; if (S.bleed) S.bleed.ring.remove(); S.bleed = null;
  stage.classList.remove('is-downed'); $('#downed').hidden = true;
  setHP(300); setMate('sera', 'ok'); say('Revived by Sera');
}
function die(cause) {
  if (S.bleed) S.bleed.ring.remove(); S.bleed = null;
  $('#downed').hidden = true;
  $('#killer-blow').innerHTML = cause === 'gaveup' ? 'You gave up while downed · last hit: <b>Piercing Arrow</b>' : 'Last hit: <b>Piercing Arrow</b> from 22 m';
  at(cause === 'gaveup' ? 200 : 500, () => { killEdges(); $('#recap').hidden = false; $('#recap-continue').focus({ preventScroll: true }); });
}
function showOutro() { $('#outro').hidden = false; $('#out-continue').focus({ preventScroll: true }); }
/* Give up: hold-to-confirm (pointer or X) */
let hold = null;
function holdStart() {
  if (!S.downed || hold) return;
  const btn = $('#btn-giveup');
  hold = tween(1200, (p) => btn.style.setProperty('--hold', p), () => { hold = null; btn.style.setProperty('--hold', 0); S.downed = false; die('gaveup'); });
}
function holdEnd() { if (hold) { hold.dead = true; hold = null; } $('#btn-giveup').style.setProperty('--hold', 0); }
/* ------------------------------------------------------------ deploy */
function liftVeil() {
  if (S.veilLifting) return; S.veilLifting = true;
  const v = $('#veil'); v.classList.add('is-out');
  at(320, () => {
    v.hidden = true; v.classList.remove('is-out'); stage.classList.remove('is-deploying');
    setBrief('open'); restart($('#brief'), 'is-landing');
    setAct(CHEST_ACT); say('Deployed. The first raid brief is folded into the top-left corner.');
  });
}
/* ----------------------------------------------------------- extract */
function showBeacon() {
  const svg = (o) => `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon points="${gon12(46, 46)}" fill="none" stroke="#2ad1c6" stroke-width="4" vector-effect="non-scaling-stroke" opacity="${o}"/></svg>`;
  addMarker(svg(1) + svg(.9), anchor('portal'), 'hud-beacon', '#plates');
}
function openRift() {
  if (S.riftOpen) return; S.riftOpen = true; setAct(null);
  $('#xstrip').hidden = false; $('#xstrip-title').textContent = 'Rift tear charging'; $('#xstrip-sub').textContent = 'Loud: heard up to 180 m away';
  pushFeed({ sys: 'A rift tear is charging' }); say('Rift tear charging, 60 seconds. Loud: it can be heard up to 180 metres away.');
  tween(6000, (p) => { $('#xstrip-bar').style.setProperty('--v', p.toFixed(4)); $('#xstrip-t').textContent = Math.ceil(60 * (1 - p)) + ' s'; }, groupChannel);
}
function groupChannel() {
  addMarker(`<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon points="${gon12(48, 48)}" fill="rgba(42,209,198,.14)" stroke="#0c0a12" stroke-width="7" vector-effect="non-scaling-stroke"/><polygon points="${gon12(48, 48)}" fill="none" stroke="#8ff4ea" stroke-width="3" stroke-dasharray="10 6" vector-effect="non-scaling-stroke"/></svg>`, anchor('portal'), 'hud-xcircle', '#plates');
  $('#xstrip-title').textContent = 'Hold the circle'; $('#xstrip-t').textContent = '3/3';
  $('#xstrip-sub').textContent = 'Everyone within 3 m · stepping out resets it';
  $('#xstrip-bar').style.setProperty('--v', 1); say('Group extraction channel, 5 seconds');
  channel({ pos: anchor('portal'), who: 'Squad 3/3', verb: 'Extracting', dur: 5000, cls: 'rc-ring--extract', onDone: () => at(350, showOutro) });
}
/* ================================================================ STEPS */
const STEPS = [
  { id: 'deploy', j: 'A', label: 'Deploy', cap: '<b>Deploy veil.</b> The raid\'s one saturated plane: a teal shard banner with the map name over a ≥ 90 % scrim, a 12-facet countdown ring, and the First Raid Brief as guild field orders on ledger paper. When the count ends (or Drop now) the paper folds into the top-left corner.', run() {
      stage.classList.add('is-deploying'); setBrief('hidden'); S.veilLifting = false;
      $('#veil').hidden = false; $('#veil-num').textContent = '5'; $('#veil-ring').style.setProperty('--p', 1); restart($('#veil-banner'), 'is-slam');
      for (let i = 1; i <= 5; i++) at(i * 1000, () => { $('#veil-num').textContent = String(5 - i); $('#veil-ring').style.setProperty('--p', (5 - i) / 5); if (i === 5) liftVeil(); });
      at(100, () => $('#veil-skip').focus({ preventScroll: true }));
    } },
  { id: 'play', j: 'A', label: 'Settle in', cap: '<b>Normal play.</b> Kit LMB · RMB · Shift · Q · E · R on cut ability plates: conic cooldown and big seconds, brass rim and a burst when ready. 4-slot belt (keys 1–4), obsidian minimap (layout, squad, pings; no extraction marks), squad, kill feed. <b>I</b> / <b>Tab</b> (or F at the chest) opens the satchel.', run() {
      setBrief('open'); setAct(CHEST_ACT);
      at(1200, () => cast('q')); at(2200, () => cast('e'));
      at(3200, () => pushFeed({ a: 'Odile', ak: 'ally', b: 'Drowned Thrall', bk: 'pve' }));
      at(4200, () => cast('shift')); at(9000, () => setBrief('closed'));
    } },
  { id: 'refusal', j: 'A', label: 'Refusal', cap: '<b>Refusal feedback.</b> Belt 1 at full HP gets a coral outline, shakes, and “Already at full health” is pinned right above the slot. Click Belt 1, an empty slot, or Q while it cools to see each specific reason.', run() {
      setBrief('closed'); setAct(CHEST_ACT);
      at(900, () => useBelt(0)); at(2600, () => cast('q')); at(3600, () => cast('q'));
    } },
  { id: 'attack', j: 'B', label: 'Off-screen hit', cap: '<b>Damage direction + heartbeat.</b> A coral edge arrow points at the off-screen attacker and kicks on each hit; the HP bar keeps a pale damage trail. Under 35 % HP the vignette and HP bar beat and a Critical tag appears.', run() {
      setBrief('closed');
      const e = addEdge({ target: [-14, 34], name: 'Kestrel', dist: '22 m' });
      [[700, 190], [1500, 210], [2300, 190], [3100, 100]].forEach(([t, d]) => at(t, () => { damage(d); pulseEdge(e); }));
    } },
  { id: 'drink', j: 'B', label: 'Drink', cap: '<b>Heal over time.</b> Drinking fills the belt tile radially under an amber channel ring; then an emerald striped ghost shows the incoming heal and the bar fills toward it over 5 s, with a regen tag and countdown. Click Belt 1 to drink again.', run() {
      setBrief('closed'); setHP(310); at(900, () => useBelt(0));
    } },
  { id: 'ping', j: 'B', label: 'Ping', cap: '<b>Ping wheel.</b> Press <b>G</b> (or Ping on touch): Enemy · Loot · Go here · Danger on a faceted, ink-outlined wheel. Diamond pins land in the world and on the minimap; an ally’s off-screen ping gets an emerald edge arrow.', run() {
      setBrief('closed');
      at(700, () => { openWheel(); $('.pw--w').classList.add('is-hot'); });
      at(1700, () => choosePing('danger'));
      at(3000, () => {
        addEdge({ target: [112, 22], tone: 'ally', name: 'Enemy · Sera', dist: '24 m' });
        mmPing('enemy', [112, 22]); setMate('sera', 'pinged'); say('Sera pinged an enemy');
        at(2500, () => setMate('sera', 'ok'));
      });
    } },
  { id: 'downed', j: 'C', label: 'Downed + revive', cap: '<b>Downed.</b> Coral danger panel and coral bleed-out ring, Call for help (<b>C</b>) and hold-to-give-up (<b>X</b>). Sera revives you on an emerald ring; the first try is interrupted, shakes and says why.', run() {
      setBrief('closed'); setHP(260); at(600, () => damage(260)); at(2200, () => callHelp());
    } },
  { id: 'extract', j: 'C', label: 'Extract', cap: '<b>Extraction.</b> Find the tear by its beacon and its sound (never on the map), open it, survive the loud charge, heard up to 180 m (compressed ×10 here: 60 s → 6 s), then hold a 5 s group channel inside the 3 m circle. Success: the teal “Extracted” banner.', run() {
      setBrief('closed'); setHP(640); S.riftOpen = false; showBeacon();
      const th = $('#plate-thrall'); if (th) th.remove();
      setAct({ label: 'Open rift tear', short: 'Open', at: 'portal', run: openRift });
      at(1400, openRift);
    } },
  { id: 'fallen', j: 'C', label: 'Death recap', cap: '<b>Death recap.</b> Coral “Fallen” banner, who brought you down, damage by source, what you lost vs what the Safe Pocket kept (it loses its Extracted tag). Continue goes to the lobby settlement.', run() {
      setBrief('closed'); setHP(380);
      const e1 = addEdge({ target: [-14, 30], name: 'Kestrel', dist: '22 m' });
      const e2 = addEdge({ target: [42, 122], name: 'Rival Mage', dist: '9 m' });
      at(500, () => { damage(160); pulseEdge(e1); }); at(1100, () => { damage(120); pulseEdge(e2); });
      at(1700, () => { damage(100); pulseEdge(e1); }); at(3400, () => { S.downed = false; die('killed'); });
    } }
];
function resetAll() {
  killAll(); holdEnd();
  Object.assign(S, { hp: 1000, ghost: null, stam: 100, cds: {}, chain: 0, drinking: false, downed: false, bleed: null, helpCalled: false, reviveTry: 0, riftOpen: false, act: null });
  S.belt[0].n = 3;
  S.cds.r = { end: performance.now() + 0.62 * 48000, dur: 48000 };
  S.raidEnd = performance.now() + (12 * 60 + 41) * 1000;
  closeWheel(); hideRegen(); setAct(null);
  ['veil', 'outro', 'recap', 'downed', 'xstrip'].forEach((id) => { $('#' + id).hidden = true; });
  $('#bleed-cap').textContent = 'Bleeding out'; $('#bleed-num').textContent = '30 s';
  $('#xstrip-bar').style.setProperty('--v', 0);
  $('#markers').innerHTML = ''; killEdges(); $('#mm-pings').innerHTML = '';
  stage.classList.remove('is-downed', 'is-critical', 'is-deploying', 'is-hit');
  setFrame(); buildPlates();
  setMate('sera', 'ok'); setMate('odile', 'ok'); setMateHP('sera', 0.78); setMateHP('odile', 0.52);
  resetFeed(); buildKit(); renderBelt(); renderHP(); renderStam(); renderCooldowns(performance.now());
  $('#haul').textContent = S.haul + 'g';
}
function syncURL() {
  try {
    const u = new URL(location.href); u.searchParams.set('step', STEPS[S.step].id);
    if (S.vp !== 'desktop') u.searchParams.set('vp', S.vp); else u.searchParams.delete('vp');
    if (S.map !== 'sunken') u.searchParams.set('map', S.map); else u.searchParams.delete('map');
    history.replaceState(null, '', u);
  } catch (_) { /* sandboxed preview */ }
}
function go(i) {
  i = Math.max(0, Math.min(STEPS.length - 1, i));
  S.step = i; resetAll();
  const st = STEPS[i]; st.run();
  $('#caption').innerHTML = st.cap;
  $$('#rail [data-step]').forEach((b) => { if (+b.dataset.step === i) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
  syncURL();
}
/* ------------------------------------------------------- presenter */
function buildRail() {
  const groups = { A: 'A · Deploy', B: 'B · Fight', C: 'C · Crisis & end' };
  $('#rail').innerHTML = Object.entries(groups).map(([j, name]) => `<div class="pr__group"><span class="pr__j">${name}</span>
    ${STEPS.map((s, i) => (s.j === j ? `<button class="pbtn" type="button" data-step="${i}">${i + 1} ${s.label}</button>` : '')).join('')}</div>`).join('');
}
function setVP(vp, rerun = true) {
  if (!VP[vp]) vp = 'desktop';
  S.vp = vp; stage.dataset.vp = vp; stage.classList.toggle('rc-touch', vp === 'touch');
  $$('.pr__seg [data-vp]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vp === vp)));
  fit(); if (rerun) go(S.step);
}
function setMap(m, rerun = true) {
  if (!MAPS[m]) m = 'sunken';
  S.map = m; $$('.pr__seg [data-map]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.map === m)));
  if (rerun) go(S.step);
}
/* Scale the fixed-resolution stage to the space under the presenter bar: whole stage, never clipped */
function fit() {
  const vp = $('#viewport'); const { w, h } = VP[S.vp]; const cs = getComputedStyle(vp);
  const aw = Math.max(160, vp.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
  const ah = Math.max(90, vp.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom));
  const s = Math.min(aw / w, ah / h, S.vp === 'touch' ? 1.6 : 1.25);
  stage.style.transform = `scale(${s})`;
  const wrap = $('#stage-wrap'); wrap.style.width = Math.floor(w * s) + 'px'; wrap.style.height = Math.floor(h * s) + 'px';
}
/* --------------------------------------------------------------- loop */
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  for (const t of tweens.slice()) {
    if (t.dead) continue;
    const p = Math.min(1, (now - t.t0) / t.dur); t.upd(p, now);
    if (p >= 1 && !t.dead) { t.dead = true; if (t.done) t.done(); }
  }
  tweens = tweens.filter((t) => !t.dead);
  renderCooldowns(now); tickBleed(dt);
  const rem = Math.max(0, (S.raidEnd - now) / 1000);
  const txt = `${Math.floor(rem / 60)}:${String(Math.floor(rem % 60)).padStart(2, '0')}`;
  if (txt !== S.lastClock) { S.lastClock = txt; $('#clock').textContent = txt; }
  requestAnimationFrame(loop);
}
/* ------------------------------------------------------------- events */
function bind() {
  $('#rail').addEventListener('click', (e) => { const b = e.target.closest('[data-step]'); if (b) go(+b.dataset.step); });
  $('#prev').addEventListener('click', () => go(S.step - 1));
  $('#next').addEventListener('click', () => go(S.step + 1));
  $('#replay').addEventListener('click', () => go(S.step));
  $$('.pr__seg [data-vp]').forEach((b) => b.addEventListener('click', () => setVP(b.dataset.vp)));
  $$('.pr__seg [data-map]').forEach((b) => b.addEventListener('click', () => setMap(b.dataset.map)));
  window.addEventListener('resize', fit);
  if ('ResizeObserver' in window) new ResizeObserver(fit).observe($('#viewport'));
  stage.addEventListener('click', (e) => {
    const ab = e.target.closest('[data-ability]'); if (ab) { cast(ab.dataset.ability); return; }
    const sl = e.target.closest('[data-belt]'); if (sl) { useBelt(+sl.dataset.belt); return; }
    const pw = e.target.closest('[data-ping]'); if (pw) choosePing(pw.dataset.ping);
  });
  $('#world').addEventListener('click', () => { if (!S.downed) cast('lmb'); });
  $('#world').addEventListener('contextmenu', (e) => { e.preventDefault(); if (!S.downed) cast('rmb'); });
  $('#brief-toggle').addEventListener('click', () => setBrief($('#brief').dataset.state === 'open' ? 'closed' : 'open', true));
  $('#veil-skip').addEventListener('click', liftVeil);
  const toggleWheel = () => ($('#pingwheel').hidden ? openWheel(true) : closeWheel());
  $('#hint-ping').addEventListener('click', toggleWheel);
  $('#touch-ping').addEventListener('click', toggleWheel);
  $('#touch-act').addEventListener('click', () => { if (S.act) S.act.run(); });
  $('#btn-help').addEventListener('click', callHelp);
  const gu = $('#btn-giveup');
  gu.addEventListener('pointerdown', (e) => { e.preventDefault(); holdStart(); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => gu.addEventListener(ev, holdEnd));
  gu.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); holdStart(); } });
  gu.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') holdEnd(); });
  /* Virtual stick (touch) */
  const stick = $('#stick'), knob = $('#knob'); let sid = null;
  const moveKnob = (e) => {
    const r = stick.getBoundingClientRect(); const s = r.width / 116;
    let dx = (e.clientX - (r.left + r.width / 2)) / s, dy = (e.clientY - (r.top + r.height / 2)) / s;
    const d = Math.hypot(dx, dy), m = 34; if (d > m) { dx = dx / d * m; dy = dy / d * m; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  stick.addEventListener('pointerdown', (e) => { sid = e.pointerId; stick.setPointerCapture(sid); stick.classList.add('is-drag'); moveKnob(e); });
  stick.addEventListener('pointermove', (e) => { if (e.pointerId === sid) moveKnob(e); });
  const endStick = () => { sid = null; stick.classList.remove('is-drag'); knob.style.transform = ''; };
  stick.addEventListener('pointerup', endStick); stick.addEventListener('pointercancel', endStick);
  /* Keyboard */
  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const modalOpen = !$('#outro').hidden || !$('#recap').hidden;
    if (/^[1-9]$/.test(e.key)) { e.preventDefault(); go(+e.key - 1); return; }
    if (e.key === 'ArrowRight') { go(S.step + 1); return; }
    if (e.key === 'ArrowLeft') { go(S.step - 1); return; }
    const a = document.activeElement;
    const inGame = !a || a === document.body || (stage.contains(a) && !modalOpen && $('#veil').hidden);
    if (e.key === 'Tab' && !e.shiftKey) { if (inGame) { e.preventDefault(); location.href = PACK; } return; }
    if (modalOpen || e.repeat) return;
    if (e.key === 'Shift') { cast('shift'); return; }
    const k = e.key.toLowerCase();
    if (k === 'i') { if (inGame) location.href = PACK; }
    else if (k === 'q' || k === 'e' || k === 'r') cast(k);
    else if (k === 'g') toggleWheel();
    else if (k === 'escape') closeWheel();
    else if (k === 'f') { if (S.act) S.act.run(); }
    else if (k === 'c') callHelp();
    else if (k === 'x') holdStart();
    else if (k === ' ' && !$('#veil').hidden) { e.preventDefault(); liftVeil(); }
  });
  document.addEventListener('keyup', (e) => { if (e.key.toLowerCase() === 'x') holdEnd(); });
}
/* --------------------------------------------------------------- init */
function init() {
  buildBrief(); buildItems(); buildRail(); bind();
  let step = 0, vp = 'desktop', map = 'sunken';
  try {
    const q = new URLSearchParams(location.search);
    const idx = STEPS.findIndex((s) => s.id === q.get('step')); if (idx >= 0) step = idx;
    if (VP[q.get('vp')]) vp = q.get('vp');
    if (q.has('touch')) vp = 'touch';
    if (MAPS[q.get('map')]) map = q.get('map');
    if (q.has('bare')) document.body.classList.add('is-bare'); /* screenshot mode: hide the presenter bar */
  } catch (_) { /* ignore */ }
  S.step = step; setMap(map, false); setVP(vp, false); go(step);
  requestAnimationFrame(loop);
}
init();
})();
