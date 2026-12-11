/* Riftcut Ledger · Inventory / Loot — templates (pure HTML builders over the INV model).
   Kit classes are .rc-*; page classes are .inv-*. Depends on inventory.data.js. */
(() => {
'use strict';
const I = window.INV;
const { C, DEFS, TIERS, SLOT_LABEL, KIND_LABEL, GEAR, STAT_DIR, R, H } = I;

/* UI state shared with inventory.js */
const U = {
  journey: 'A', sel: null, guard: null, flash: null, sting: null, tab: 'gear', filter: 'all',
  touch: false, searching: false, lastDrop: null, riskDelta: 0, dock: null, pin: null, proto: false,
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kg = (n) => (Math.round(n * 10) / 10).toFixed(1);
const gold = (n) => `${Math.round(n).toLocaleString('en-US')} g`;
const num = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const art = (d) => `${C.ASSET}items/${d.icon}.webp`;

/* One 24 px line-glyph family (2 px stroke, bevel joins = faceted, like the kit) */
const G = {
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  lock: '<path d="M5 11h14v9H5z"/><path d="M8 11V8l4-3 4 3v3"/>',
  drop: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>',
  hand: '<path d="M7 12V6l2-1 2 1v5M11 11V4l2-1 2 1v7M15 11V6l2-1 2 1v8l-3 6H9l-4-5 1-2 2 1"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  info: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 11v5M12 7.5v.5"/>',
  steps: '<path d="M7 15l5-5 5 5M7 10l5-5 5 5"/>',
  pocket: '<path d="M5 5h14v7l-7 7-7-7z"/><path d="M9 9h6"/>',
  weapon: '<path d="M5 19L17 7M14 4h6v6M7 13l4 4M5 21l-2-2"/>',
  helmet: '<path d="M5 16l2-7 5-3 5 3 2 7v3H5z"/><path d="M10 19v-4h4v4"/>',
  chest: '<path d="M8 4h8l3 4v12H5V8z"/><path d="M12 8v12M8 4l4 4 4-4"/>',
  gloves: '<path d="M7 21v-7L5 10V7h2v3M7 10V4h2v6M9 9V3h3v6M12 9V4h2v6l2-2 2 1-4 6v6"/>',
  boots: '<path d="M8 3h5v10l6 3v4H5v-3l3-2z"/>',
  vial: '<path d="M10 3h4M10.5 3v5L6 18l2 3h8l2-3-4.5-10V3"/>',
  dot: '<path d="M12 9l3 3-3 3-3-3z"/>',
};
const icon = (n, cls = 'inv-ico') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="bevel" stroke-linecap="square" aria-hidden="true">${G[n] || G.dot}</svg>`;
const key = (k, cls = '') => `<span class="rc-key ${cls}" aria-hidden="true">${k}</span>`;

function livesHTML(it) {
  const max = DEFS[it.def].lives;
  let s = '';
  for (let i = 0; i < max; i++) s += `<i${i >= it.lives ? ' class="is-spent"' : ''}></i>`;
  return `<span class="rc-lives${it.lives === 1 ? ' rc-lives--last' : ''}" aria-hidden="true">${s}</span>`;
}
function ariaFor(it) {
  const d = DEFS[it.def];
  return `${d.name}, ${TIERS[d.tier]} tier ${d.tier}, ${KIND_LABEL[d.kind]}${d.lives ? `, ${it.lives} of ${d.lives} lives` : ''}${it.qty > 1 ? `, stack of ${it.qty}` : ''}${it.ext ? ', extracted' : (U.journey === 'C' ? ', not extracted' : '')}${it.isNew ? ', new' : ''}`;
}
/* tile interior: art + pip TL + seal TR + lives BL + count BR + badges straddling the top edge */
function tileInner(it, { badges = true } = {}) {
  const d = DEFS[it.def];
  const seal = it.ext ? '<span class="rc-tile__seal" aria-hidden="true"></span>'
    : (U.journey === 'C' ? '<span class="rc-tile__seal rc-tile__seal--none" aria-hidden="true"></span>' : '');
  const vs = badges ? I.vsWorn(it) : null;
  const b = badges ? [it.isNew ? '<span class="rc-tile__badge rc-tile__badge--new">✦</span>' : '', vs === 1 ? '<span class="rc-tile__badge rc-tile__badge--up">▲</span>' : ''].join('') : '';
  const burst = it.uid === U.flash && d.tier >= 4 ? '<i class="inv-burst" aria-hidden="true"></i>' : '';
  return `${burst}<img class="rc-tile__art" src="${art(d)}" alt="" draggable="false"><span class="rc-pip" aria-hidden="true"></span>${seal}${d.lives ? livesHTML(it) : ''}${it.qty > 1 ? `<span class="rc-tile__count" aria-hidden="true">×${it.qty}</span>` : ''}${b ? `<span class="inv-badges" aria-hidden="true">${b}</span>` : ''}`;
}
/* Item cell: the kit .rc-tile as a button. data-loc makes it a slot. */
function tileHTML(it, loc, o = {}) {
  const d = it ? DEFS[it.def] : null;
  const cls = ['rc-tile', 'inv-slot'];
  if (o.size) cls.push(`rc-tile--${o.size}`);
  if (!it) cls.push('is-empty');
  if (o.locked) cls.push('is-locked');
  if (U.sel === loc) cls.push('is-selected');
  if (U.sel && U.sel !== loc && !o.locked) { const s = I.get(U.sel); if (s && I.canPlace(s, loc) === true) cls.push('is-drop'); }
  if (it && it.uid === U.flash) cls.push('inv-reveal', d.tier >= 4 ? 'inv-reveal--rare' : '');
  if (U.dock === loc || U.pin === loc) cls.push('is-inspected');
  const label = it ? ariaFor(it) : (o.locked ? `${o.name}, locked` : `${o.name || 'Empty slot'}, empty`);
  const inner = it ? tileInner(it) : icon(o.locked ? 'lock' : (o.glyph || 'dot'), 'rc-tile__glyph');
  return `<button type="button" class="${cls.join(' ')}" data-loc="${loc}"${d ? ` data-tier="${d.tier}"` : ''} aria-label="${esc(label)}"${o.locked ? ' aria-disabled="true"' : ''}${U.sel === loc ? ' aria-pressed="true"' : ''}>${inner}</button>`;
}
const cellHTML = (it, loc, cap, o = {}) => `<div class="rc-tilecell">${tileHTML(it, loc, o)}${cap}</div>`;
const capHTML = (t) => `<span class="rc-tilecell__cap">${t}</span>`;

/* Coffer row: title colour = state (teal better than worn, coral can't carry / can't wield) */
function rowState(it) {
  const d = DEFS[it.def];
  if (!I.classOk(d)) return ['short', 'short', `${d.cls} only`];
  if (I.weight() + I.itemW(it) > C.CAP) return ['short', 'short', 'Over 30 kg if taken'];
  const v = I.vsWorn(it);
  if (v === 1) return ['ok', 'up', I.M().equip[d.kind] ? 'Better than worn' : 'Fills an empty slot'];
  if (v === -1) return ['', '', 'Weaker than worn'];
  return ['', '', KIND_LABEL[d.kind]];
}
function rowHTML(it, loc) {
  const d = DEFS[it.def];
  const [st, badge, why] = rowState(it);
  const g = { up: '▲', short: '✕' }[badge];
  const cls = ['rc-row', 'inv-slot', 'inv-row'];
  if (st) cls.push(`rc-row--${st}`);
  if (it.uid === U.flash) cls.push('inv-reveal', d.tier >= 4 ? 'inv-reveal--rare' : '');
  const sel = U.sel === loc || U.pin === loc;
  return `<li><button type="button" class="${cls.join(' ')}" data-loc="${loc}" data-tier="${d.tier}" aria-selected="${sel}" aria-label="${esc(ariaFor(it))}. ${esc(why)}">
    <span class="rc-tile inv-rowtile" data-tier="${d.tier}">${tileInner(it, { badges: false })}${g ? `<span class="rc-tile__badge rc-tile__badge--${badge}" aria-hidden="true">${g}</span>` : ''}</span>
    <span class="rc-row__main"><span class="rc-row__title">${esc(d.name)}</span><span class="rc-row__meta"><span class="rc-tiername">${TIERS[d.tier]}</span> · ${esc(why)}</span></span>
    <span class="rc-row__aside"><span class="rc-num rc-gold inv-row__v">${gold(I.itemV(it))}</span><span class="rc-num--ui inv-row__w">${kg(I.itemW(it))} kg</span></span>
  </button></li>`;
}
const skelRow = () => `<li><div class="rc-row inv-skel" aria-hidden="true"><span class="rc-tile inv-rowtile is-empty"><span class="inv-skel__q">?</span></span><span class="rc-row__main"><i class="inv-skel__bar"></i><i class="inv-skel__bar inv-skel__bar--s"></i></span><span></span></div></li>`;

/* ---------- Carry meter: kit bar + band ticks + overweight hatch + ghost preview ---------- */
function carryHTML() {
  const w = I.weight(), b = I.band(w);
  const at = (t) => (t / C.SCALE).toFixed(4);
  const ticks = C.BANDS.map((t) => `<i class="rc-bar__tick" style="--at:${at(t)}"></i>`).join('');
  const labels = C.BANDS.map((t) => `<span style="--at:${at(t)}">${t}</span>`).join('');
  return `<div class="inv-carry" data-band="${b.key}">
    <div class="rc-barhead"><span class="inv-carry__lab"><span class="rc-eyebrow">Carry</span><span class="inv-band">${b.label}</span></span><span class="inv-carry__num"><span class="rc-num">${kg(w)}</span> / ${C.CAP} kg <span class="inv-carry__ghost" data-carry-preview></span></span></div>
    <div class="rc-bar rc-bar--carry${b.key === 'light' ? '' : ` is-${b.key}`}" style="--v:${(Math.min(w, C.SCALE) / C.SCALE).toFixed(4)};--g:0" role="meter" aria-valuemin="0" aria-valuemax="${C.CAP}" aria-valuenow="${kg(w)}" aria-label="Carry weight ${kg(w)} of ${C.CAP} kilograms"><i class="rc-bar__ghost"></i><i class="rc-bar__fill"></i><i class="inv-overzone"></i>${ticks}</div>
    <div class="inv-ticklabels" aria-hidden="true">${labels}<span style="--at:1" class="inv-ticklabels__over">over</span></div>
  </div>`;
}

/* ---------- Raid: coffer column (banner + rows on the veiled scene) ---------- */
function cofferHTML() {
  return `<section class="inv-coffer" aria-labelledby="coffer-title">
    <div class="rc-banner rc-banner--teal is-slam inv-banner"><h1 class="rc-banner__title" id="coffer-title">Warden's coffer</h1><span class="rc-banner__sub">Pillar Hall · Sunken Vault</span><span class="rc-banner__shards" aria-hidden="true"><i class="rc-shard"></i><i class="rc-shard"></i><i class="rc-shard"></i></span></div>
    <div id="cofferBody" class="inv-coffer__body">${cofferBodyHTML()}</div>
  </section>`;
}
function cofferBodyHTML() {
  const total = R.chest.length, present = R.chest.filter(Boolean);
  const shown = R.chest.map((it, i) => ({ it, i })).filter(({ it, i }) => it && i < R.revealed);
  const value = shown.reduce((s, { it }) => s + I.itemV(it), 0), wt = shown.reduce((s, { it }) => s + I.itemW(it), 0);
  const st = U.sting ? R.chest.find((x) => x && x.uid === U.sting) : null;
  const sd = st ? DEFS[st.def] : null;
  const status = U.searching
    ? `<span class="inv-status__main">Searching · <b>${R.revealed} of ${total}</b></span><span class="inv-status__aside">Hold still: moving cancels</span>`
    : (present.length ? `<span class="inv-status__main"><b>${shown.length}</b> finds</span><span class="inv-status__aside"><span class="rc-num rc-gold">${gold(value)}</span></span>` : '<span class="inv-status__main">Searched</span>');
  const rows = R.chest.map((it, i) => (!it ? '' : i < R.revealed ? rowHTML(it, `chest:${i}`) : skelRow())).join('');
  const emptied = !U.searching && !present.length;
  return `<p class="inv-status rc-halo" aria-live="polite">${status}</p>
    ${sd ? `<p class="rc-cut inv-sting" data-tier="${sd.tier}"><span class="rc-pip" aria-hidden="true"></span><span>${TIERS[sd.tier]} find</span><b>${esc(sd.name)}</b></p>` : ''}
    ${emptied ? `<div class="rc-ledger inv-empty"><p class="rc-ledger__title">The coffer is empty</p><p class="rc-ledger__flavour">Everything is in your satchel. Close the bag before someone hears the lid.</p></div>`
      : `<ul class="rc-list rc-list--rail inv-list" aria-label="Coffer contents">${rows}</ul>`}
    ${U.guard ? guardHTML() : ''}
    ${emptied ? '' : `<button type="button" class="rc-btn rc-btn--primary rc-btn--block inv-takeall" data-act="take-all"${U.searching || !shown.length ? ' disabled' : ''}><span class="rc-btn__stack"><span>${U.searching ? 'Searching…' : 'Take all'}</span>${U.searching ? '' : `<span class="rc-btn__sub">${kg(wt)} kg · ${gold(value)}</span>`}</span>${U.searching ? '' : key('F', 'inv-btnkey')}</button>`}`;
}
function guardHTML() {
  const after = I.weight() + U.guard.add;
  return `<div class="rc-panel rc-panel--danger inv-guard" role="alertdialog" aria-labelledby="guard-t" aria-describedby="guard-d">
    <p class="inv-guard__t" id="guard-t">${icon('warn')}<span>This puts you over 30 kg</span></p>
    <p class="inv-guard__d" id="guard-d">Taking everything brings you to <b class="rc-num">${kg(after)} kg</b>. Overweight: 70% move speed and no dodge roll.</p>
    <div class="inv-guard__acts">
      <button type="button" class="rc-btn rc-btn--teal rc-btn--sm" data-act="take-fit">Take what fits</button>
      <button type="button" class="rc-btn rc-btn--danger rc-btn--sm" data-act="take-anyway">Take all anyway</button>
      <button type="button" class="rc-btn rc-btn--sm" data-act="guard-cancel">Cancel</button>
    </div>
  </div>`;
}

/* ---------- Satchel (raid) / Kit (hub) ---------- */
function satchelHTML(mode) {
  const m = I.M(), raid = mode === 'raid';
  const packN = m.pack.filter(Boolean).length;
  const tab = (id, label, count) => `<button type="button" class="rc-tab" role="tab" data-act="tab" data-tab="${id}" aria-selected="${U.tab === id}">${label}${count ? ` <span class="rc-tab__count">${count}</span>` : ''}</button>`;
  const pane = (id) => `inv-pane inv-pane--${id}${U.tab === id ? ' is-active' : ''}`;
  const order = ['weapon', 'helmet', 'chest', 'gloves', 'boots'];
  return `<header class="inv-sat__head">
      <span class="rc-medallion rc-medallion--sm rc-medallion--self"><img src="${C.ASSET}heroes/sword_portrait.webp" alt="Swordmaster portrait"></span>
      <div class="inv-sat__who"><h2 class="rc-title rc-title--sm" id="satchel-title">${raid ? (U.journey === 'B' ? 'Swordmaster' : 'Satchel') : 'Kit for the next dive'}</h2><span class="rc-label">${raid ? (U.journey === 'B' ? 'Raid in progress · Sunken Vault' : 'Swordmaster · raid in progress') : 'Swordmaster · leaves the Sanctuary with you'}</span></div>
      ${raid ? `<a class="rc-btn rc-btn--sm inv-close" href="${C.CLOSE_HREF}" data-close aria-label="Close satchel and return to the raid">${icon('close')}<span>Close</span>${key('Esc', 'rc-key--sm')}</a>` : ''}
    </header>
    ${carryHTML()}
    <div class="rc-tabs inv-sattabs" role="tablist" aria-label="Satchel sections">${tab('gear', '<span class="inv-t1">Gear</span><span class="inv-t2">Gear &amp; belt</span>')}${tab('belt', 'Belt &amp; pocket')}${tab('pack', 'Pack', `${packN}/${C.PACK_N}`)}</div>
    <div class="inv-sat__body">
      <section class="${pane('gear')}" aria-label="Worn gear"><h3 class="rc-eyebrow inv-sec">Worn · 1 weapon + 4 armour</h3>
        <div class="inv-worn">${order.map((k) => cellHTML(m.equip[k], `equip:${k}`, capHTML(SLOT_LABEL[k]), { name: SLOT_LABEL[k], glyph: k })).join('')}</div></section>
      <section class="${pane('belt')}" aria-label="Tactical Belt and Safe Pocket"><div class="inv-beltsafe">
        <div><h3 class="rc-eyebrow inv-sec">Tactical Belt</h3><div class="inv-slotrow">${m.belt.map((it, i) => cellHTML(it, `belt:${i}`, key(i + 1, 'rc-key--sm'), { name: `Belt slot ${i + 1}`, glyph: 'vial' })).join('')}</div></div>
        <div><h3 class="rc-eyebrow inv-sec">Safe Pocket</h3><div class="inv-slotrow">${m.safe.map((it, i) => cellHTML(it, `safe:${i}`, capHTML(i < m.safeOpen ? 'Kept' : `<span class="inv-c-long">Ward </span>Shrine ${i === 1 ? 'II' : 'III'}`), { name: `Safe Pocket slot ${i + 1}`, glyph: 'pocket', locked: i >= m.safeOpen })).join('')}</div></div>
      </div>
      <p class="inv-note">${icon('pocket')}<span>Keys, valuables, supplies and quest items survive a fall in the pocket, but lose the Extracted tag. Never weapons or armour.</span></p></section>
      <section class="${pane('pack')}" aria-label="Pack"><h3 class="rc-eyebrow inv-sec">Pack · ${packN}/${C.PACK_N}</h3>
        <div class="inv-pack">${m.pack.map((it, i) => tileHTML(it, `pack:${i}`, { size: 'sm', name: `Pack cell ${i + 1}` })).join('')}</div></section>
    </div>
    ${raid ? `<div class="inv-dropzone" data-drop="drop">${icon('drop')}<span>Drag here to drop it on the floor</span></div>` : ''}`;
}

/* ---------- Hub: gold at risk, vault ---------- */
function riskHTML() {
  const r = I.risk(), d = U.riskDelta;
  const last = Object.values(H.equip).filter((it) => it && DEFS[it.def].lives && it.lives === 1);
  return `<section class="rc-panel rc-panel--solid inv-risk" aria-label="Gold at risk">
    <div class="inv-risk__main"><span class="rc-eyebrow">Gold at risk</span><span class="rc-num inv-risk__num">${gold(r.total)}</span>${d ? `<span class="rc-num inv-risk__d ${d > 0 ? 'rc-short' : 'rc-ok'}">${d > 0 ? '▲ +' : '▼ −'}${gold(Math.abs(d))}</span>` : ''}</div>
    <div class="inv-risk__split"><span>Worn <b>${gold(r.worn)}</b></span><span>Belt <b>${gold(r.belt)}</b></span><span>Pack <b>${gold(r.pack)}</b></span><span>Pocket, kept <b>${gold(r.kept)}</b></span></div>
    ${last.map((it) => `<p class="inv-risk__warn">${icon('warn')}<span>${esc(DEFS[it.def].name)} is on its last life. Fall in it and it shatters to gold.</span></p>`).join('')}
  </section>`;
}
const FILTERS = [
  ['all', 'All', () => true],
  ['weapons', 'Weapons', (d) => d.kind === 'weapon'],
  ['armour', 'Armour', (d) => GEAR.has(d.kind) && d.kind !== 'weapon'],
  ['supplies', 'Supplies', (d) => d.kind === 'consumable'],
  ['valuables', 'Valuables', (d) => d.kind === 'valuable' || d.kind === 'quest'],
];
function vaultHTML() {
  const f = FILTERS.find((x) => x[0] === U.filter) || FILTERS[0];
  const items = H.vault.map((it, i) => ({ it, i })).filter(({ it }) => f[2](DEFS[it.def]));
  const tabs = FILTERS.map(([id, label, fn]) => `<button type="button" class="rc-tab" role="tab" data-act="filter" data-filter="${id}" aria-selected="${U.filter === id}">${label} <span class="rc-tab__count">${H.vault.filter((it) => fn(DEFS[it.def])).length}</span></button>`).join('');
  return `<section class="inv-vault" aria-label="Shared Vault">
    <div class="rc-tabs inv-vaulttabs" role="tablist" aria-label="Filter the Vault">${tabs}</div>
    <div class="inv-vaultgrid" data-loc="vault:new" aria-label="Vault items">
      ${items.length ? items.map(({ it, i }) => tileHTML(it, `vault:${i}`)).join('') : `<p class="inv-none rc-label">Nothing of that kind in the Vault yet.</p>`}
    </div>
    <dl class="inv-legend" aria-label="Tile legend">
      <div><dt>${[1, 2, 3, 4, 5].map((t) => `<span class="rc-pip" data-tier="${t}"></span>`).join('')}</dt><dd>Tier by colour + shape</dd></div>
      <div><dt><span class="rc-lives"><i></i><i></i><i class="is-spent"></i></span></dt><dd>Lives</dd></div>
      <div><dt><span class="inv-seal"></span></dt><dd>Extracted</dd></div>
      <div><dt><span class="inv-seal inv-seal--none"></span></dt><dd>Not extracted · can't be listed</dd></div>
      <div><dt><span class="inv-lbadge">▲</span></dt><dd>Beats worn</dd></div>
    </dl>
  </section>`;
}

/* ---------- Ledger (detail + compare vs worn) ---------- */
function ledgerHTML(loc, sheet) {
  const it = I.get(loc);
  if (!it) return '';
  const d = DEFS[it.def], zone = loc.split(':')[0];
  const cmp = GEAR.has(d.kind) && zone !== 'equip';
  const worn = cmp ? I.M().equip[d.kind] : null, wd = worn ? DEFS[worn.def] : null;
  let stats = '';
  if (d.stats) {
    const rows = Object.entries(d.stats).map(([k, v]) => {
      const wv = wd ? wd.stats[k] : null;
      let delta = '';
      if (wv != null) {
        const diff = (v - wv) * (STAT_DIR[k] || 1);
        delta = diff > 0 ? `<span class="rc-ok">▲ ${num(Math.abs(v - wv))}</span>` : diff < 0 ? `<span class="rc-short">▼ ${num(Math.abs(v - wv))}</span>` : '<span class="inv-eq">=</span>';
      }
      return `<tr><th scope="row">${k}</th><td>${num(v)}</td>${cmp ? `<td>${wv == null ? '—' : num(wv)}</td><td>${delta}</td>` : ''}</tr>`;
    }).join('');
    stats = `<table class="inv-stats">${cmp ? `<thead><tr><th></th><th>This</th><th>${worn ? 'Worn' : 'Slot'}</th><th></th></tr></thead>` : ''}<tbody>${rows}</tbody></table>`;
  }
  const vs = cmp ? `<p class="inv-vs">${worn ? `vs your worn ${esc(wd.name)} · ${TIERS[wd.tier]} · ${worn.lives}/${wd.lives} lives` : `Your ${SLOT_LABEL[d.kind]} slot is empty: any piece is an upgrade.`}</p>` : '';
  const addW = (zone === 'chest' || zone === 'vault') ? I.itemW(it) : 0;
  const after = I.weight() + addW, over = addW && after > C.CAP;
  const warn = !I.classOk(d) ? I.classMsg(d) : (d.lives && it.lives === 1 ? 'Last life. Fall wearing it and it shatters to gold.' : (over ? `Taking it puts you at ${kg(after)} kg: overweight.` : ''));
  const ext = it.ext ? '<span class="rc-tag rc-tag--teal">Extracted · Market-listable</span>' : `<span class="rc-tag rc-tag--muted">Not extracted${U.journey === 'C' ? " · can't be listed" : ' · extract to list'}</span>`;
  return `<div class="rc-ledger__head"><span class="rc-ledger__stamp"><img src="${art(d)}" alt=""></span>
      <div class="inv-lhead"><div class="rc-ledger__kicker">${KIND_LABEL[d.kind]}${d.cls ? ` · ${d.cls}` : ''}${it.qty > 1 ? ` · ×${it.qty}` : ''}</div><h2 class="rc-ledger__title">${esc(d.name)}</h2>
        <span class="inv-tierline"><span class="rc-tag inv-tierchip" data-tier="${d.tier}"><span class="rc-pip"></span>T${d.tier} ${TIERS[d.tier]}</span>${d.lives ? `<span class="inv-llives${it.lives === 1 ? ' is-last' : ''}">${livesHTML(it)} ${it.lives}/${d.lives} lives</span>` : ''}</span></div>
      ${sheet ? `<button type="button" class="rc-btn rc-btn--paper rc-btn--icon rc-btn--sm inv-x" data-act="sheet-close" aria-label="Close details">${icon('close')}</button>` : ''}</div>
    <div class="inv-ltags">${ext}${it.isNew ? '<span class="rc-tag rc-tag--amber">✦ New</span>' : ''}</div>
    ${sheet ? sheetActsHTML(loc) : ''}
    ${warn ? `<p class="inv-lwarn rc-short">${icon('warn')}<span>${esc(warn)}</span></p>` : ''}
    ${stats}${vs}
    ${d.perks ? `<ul class="inv-perks">${d.perks.map((p) => { const [a, b] = p.split(': '); return `<li><b>${esc(a)}</b>${b ? `: ${esc(b)}` : ''}</li>`; }).join('')}</ul>` : ''}
    ${d.use ? `<p class="rc-ledger__body inv-use">${esc(d.use)}</p>` : ''}
    <hr class="rc-ledger__rule">
    <p class="inv-rule">${icon(GEAR.has(d.kind) ? 'lock' : 'pocket')}<span>${esc(I.ruleLine(d))}</span></p>
    <dl class="rc-ledger__facts inv-lfacts"><dt>Weight</dt><dd><b>${kg(I.itemW(it))} kg</b>${addW ? ` <span class="${over ? 'rc-short' : ''}">→ carry ${kg(after)} kg</span>` : ''}</dd><dt>Value</dt><dd><b>${gold(I.itemV(it))}</b></dd></dl>
    <p class="rc-ledger__flavour">${esc(d.fl)}</p>`;
}
function sheetActsHTML(loc) {
  const it = I.get(loc), d = DEFS[it.def], z = loc.split(':')[0], hub = U.journey === 'C';
  const a = [];
  if (GEAR.has(d.kind) && z !== 'equip') a.push([`Equip · ${SLOT_LABEL[d.kind]}`, `equip:${d.kind}`]);
  if (d.kind === 'consumable' && z !== 'belt') a.push(['To belt', I.beltDest(it) || 'belt:0']);
  if (z !== 'safe' && !GEAR.has(d.kind)) a.push(['Safe Pocket', I.safeDest() || 'safe:0']);
  if (z !== 'pack') a.push(['To pack', I.packDest(it) || 'pack:0']);
  if (hub && z !== 'vault') a.push(['Back to Vault', 'vault:new']);
  return `<div class="inv-lacts">${a.map(([l, to], i) => `<button type="button" class="rc-btn ${i === 0 ? 'rc-btn--teal' : 'rc-btn--paper'} rc-btn--sm" data-act="sheet-move" data-to="${to}">${l}</button>`).join('')}${hub ? '' : '<button type="button" class="rc-btn rc-btn--danger rc-btn--sm" data-act="sheet-drop">Drop</button>'}</div>`;
}

/* ---------- Prompt footer: specific verbs per journey ---------- */
function promptsHTML() {
  const p = (act, k, verb, tone = '', dis = false) => `<button type="button" class="rc-prompt${tone ? ` rc-prompt--${tone}` : ''}" data-act="${act}"${dis ? ' aria-disabled="true"' : ''}>${k}${verb}</button>`;
  const sel = !!(U.sel || U.pin);
  const shiftClick = `<span class="inv-keys">${key('⇧', 'inv-k')}${key('Click', 'rc-key--mouse inv-k')}</span>`;
  const hover = key('Hover', 'rc-key--mouse inv-k');
  const left = `${p('quick', shiftClick, U.journey === 'C' ? 'Equip / store' : 'Quick move', 'paper')}${p('compare', hover, 'Compare', 'paper')}`;
  let right = '';
  if (U.journey === 'A') right += p('take-all', key('F', 'inv-k'), 'Take all', 'amber', U.searching);
  if (U.journey !== 'C') right += p('drop-sel', key('X', 'inv-k'), 'Drop', 'coral', !sel);
  right += U.journey === 'C' ? `<a class="rc-prompt" href="${C.BACK_HREF}">${key('Esc', 'inv-k')}Sanctuary</a>` : `<a class="rc-prompt" href="${C.CLOSE_HREF}" data-close>${key('Esc', 'inv-k')}Close</a>`;
  return `<footer class="rc-prompts inv-prompts"><div class="rc-prompts__group">${left}</div><div class="rc-prompts__group">${right}</div></footer>`;
}

/* ---------- Static HUD kit bar replica (raid): abilities + the live belt, non-interactive ---------- */
function kitbarHTML() {
  const ab = I.KIT.map((k) => `<span class="inv-kb__cell${k.gap ? ' inv-kb__cell--gap' : ''}"><span class="rc-ability${k.cd ? '' : ' is-ready'}${k.ult ? ' rc-ability--ult' : ''}"${k.cd ? ` style="--cd:${k.cd}"` : ''}><img class="rc-ability__art" src="${C.ASSET}${k.img}" alt="">${k.cd ? `<span class="rc-ability__cd"></span><span class="rc-ability__sec">${k.sec}</span>` : ''}</span>${key(k.cap, 'rc-key--sm')}</span>`).join('');
  const belt = R.belt.map((it, i) => { const d = it ? DEFS[it.def] : null; return `<span class="inv-kb__cell"><span class="rc-tile rc-tile--dark${it ? '' : ' is-empty'}"${d ? ` data-tier="${d.tier}"` : ''}>${d ? `<img class="rc-tile__art" src="${art(d)}" alt=""><span class="rc-pip"></span>${it.qty > 1 ? `<span class="rc-tile__count">×${it.qty}</span>` : ''}` : ''}</span>${key(i + 1, 'rc-key--sm')}</span>`; }).join('');
  return `<div class="inv-kb__kit">${ab}</div><div class="inv-kb__belt">${belt}</div>`;
}

/* ---------- Hub shell: the shared top nav (same tabs + hrefs as ../lobby) ---------- */
function topnavHTML() {
  const tabs = I.NAV.map(([id, label, href, short]) => `<a class="rc-tab rc-tab--nav${id === 'vault' ? ' is-current' : ''}" href="${href}" aria-label="${label}"${id === 'vault' ? ' aria-current="page"' : ''}><span class="inv-nav__full">${label}</span><span class="inv-nav__short" aria-hidden="true">${short}</span></a>`).join('');
  return `<header class="rc-topnav inv-topnav">
    <a class="rc-topnav__brand" href="${I.NAV[0][2]}"><img src="${C.ASSET}emblem.webp" alt=""><span class="rc-topnav__name">Riftide</span><span class="rc-topnav__where">Sanctuary</span></a>
    <nav class="rc-topnav__tabs" aria-label="Sanctuary">${tabs}</nav>
    <div class="rc-topnav__end"><span class="rc-tag rc-tag--muted inv-nav-off">Offline</span><span class="inv-callsign">delver_01</span><span class="rc-tag rc-tag--cobalt">Lv 4</span>
      <span class="rc-plate inv-navgold"><span class="rc-coin" aria-hidden="true"></span><span class="rc-num rc-gold">2,450</span><span class="inv-sr">gold</span></span>
      <button type="button" class="rc-btn rc-btn--sm inv-friends">Friends <span class="inv-friends__n">(0)</span></button></div>
  </header>`;
}

/* ---------- Screens ---------- */
function raidHTML() {
  const B = U.journey === 'B';
  return `<div class="inv-raid${B ? ' inv-raid--pack' : ''}">
    ${B ? '<div class="rc-banner rc-banner--teal is-slam inv-banner inv-banner--b"><h1 class="rc-banner__title">Satchel</h1><span class="rc-banner__sub">Belt · Safe Pocket · pack</span><span class="rc-banner__shards" aria-hidden="true"><i class="rc-shard"></i><i class="rc-shard"></i><i class="rc-shard"></i></span></div>' : cofferHTML()}
    <p class="rc-plate inv-threat" role="status">${icon('steps')}<span><b>Footsteps</b><span class="inv-threat__where"> · north-east, close</span></span></p>
    <div class="inv-satcol">
      <section class="rc-panel inv-sat" data-tab="${U.tab}" aria-labelledby="satchel-title">${satchelHTML('raid')}</section>
    </div>
    ${promptsHTML()}
  </div>`;
}
function hubHTML() {
  return `<div class="inv-hub">
    ${topnavHTML()}
    <header class="inv-hubhead">
      <div class="rc-banner is-slam inv-banner"><h1 class="rc-banner__title">Vault &amp; Kit</h1><span class="rc-banner__sub">Shared by all three heroes · Vault tier II</span><span class="rc-banner__shards" aria-hidden="true"><i class="rc-shard"></i><i class="rc-shard"></i><i class="rc-shard"></i></span></div>
    </header>
    <div class="inv-plates">
      <div class="rc-plate"><span class="rc-label">Vault</span><span class="rc-num">${H.vault.length}/${C.VAULT_CAP}</span></div>
    </div>
    ${vaultHTML()}
    <div class="inv-kitcol">${riskHTML()}<section class="rc-panel inv-sat inv-kit" data-tab="${U.tab}" aria-labelledby="satchel-title">${satchelHTML('hub')}</section></div>
    <article class="rc-ledger inv-dock" id="dock" aria-live="polite">${U.dock && I.get(U.dock) ? ledgerHTML(U.dock) : ''}</article>
    ${promptsHTML()}
  </div>`;
}

window.INVV = { U, esc, kg, gold, icon, key, tileHTML, kitbarHTML, cofferBodyHTML, raidHTML, hubHTML, ledgerHTML, promptsHTML, FILTERS };
})();
