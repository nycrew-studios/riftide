/* Riftcut Ledger · Inventory / Loot — controller: render, search, feedback, input, boot.
   Depends on inventory.data.js (INV: model + rules) and inventory.view.js (INVV: templates). */
(() => {
'use strict';
const I = window.INV, V = window.INVV;
const { C, DEFS, R, H } = I;
const { U, esc, kg, icon } = V;

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const stage = $('#stage'), app = $('#app'), detail = $('#detail'), pinEl = $('#refusal'), toastEl = $('#toast'), live = $('#live'), proto = $('#proto');
const worldRing = $('#worldRing'), searchAct = $('#searchAct'), kitbar = $('#kitbar');
let actHideT = null;
const SLOT_SEL = '.inv-slot[data-loc]';
const announce = (m) => { live.textContent = ''; requestAnimationFrame(() => { live.textContent = m; }); };
const docked = () => U.journey === 'C' && !U.touch;
const FORCE = { refuse: false, toast: false };

/* ============================================================ Render */
function render() {
  const ae = document.activeElement;
  const focusLoc = ae && ae.dataset ? ae.dataset.loc : null;
  const fa = ae && ae.dataset ? ae.dataset.act : null;
  const focusKey = fa === 'tab' ? `[data-tab="${ae.dataset.tab}"]` : fa === 'filter' ? `[data-filter="${ae.dataset.filter}"]` : fa ? `[data-act="${fa}"]` : null;
  hideDetail(true);
  I.ctx.journey = U.journey;
  stage.dataset.journey = U.journey; stage.classList.toggle('rc-raid', U.journey !== 'C'); /* raid density: see-through chrome in the raid only */
  if (U.journey === 'C' && (!U.dock || !I.get(U.dock))) U.dock = H.vault.length ? 'vault:0' : null;
  app.innerHTML = U.journey === 'C' ? V.hubHTML() : V.raidHTML();
  if (U.journey !== 'C') kitbar.innerHTML = V.kitbarHTML();
  syncRings();
  if (focusLoc) app.querySelector(`[data-loc="${focusLoc}"]`)?.focus({ preventScroll: true });
  else if (focusKey) app.querySelector(focusKey)?.focus({ preventScroll: true });
  if (U.guard) app.querySelector('[data-act="take-fit"]')?.focus();
  if (U.pin && I.get(U.pin)) showDetail(U.pin, U.touch, true);
  setTimeout(() => { U.flash = null; }, 60);
  renderRail();
}
function renderCoffer() {
  const el = $('#cofferBody');
  if (el) el.innerHTML = V.cofferBodyHTML();
  const fp = app.querySelector('.rc-prompt[data-act="take-all"]');
  if (fp) fp.setAttribute('aria-disabled', String(U.searching));
  setTimeout(() => { U.flash = null; }, 60);
}

/* ============================================================ Search: faceted ring + tile reveal (T4/T5 sting) */
let searchT = null;
function startSearch() {
  clearInterval(searchT);
  R.revealed = 0; U.searching = true; U.sting = null; U.guard = null;
  if (U.journey === 'A') render();
  searchT = setInterval(() => {
    R.revealed++;
    const it = R.chest[R.revealed - 1];
    if (it) { U.flash = it.uid; U.sting = DEFS[it.def].tier >= 4 ? it.uid : U.sting; if (DEFS[it.def].tier >= 4) stingRing(); }
    if (R.revealed >= R.chest.length) { clearInterval(searchT); U.searching = false; }
    if (U.journey === 'A') renderCoffer();
    syncRings();
  }, C.REVEAL_MS);
}
/* T4/T5 sting pulses the action bar (and the small world marker), never a centre-screen circle */
function stingRing() { [worldRing, searchAct].forEach((el) => { el.classList.remove('is-sting'); void el.offsetWidth; el.classList.add('is-sting'); }); }
function syncRings() {
  const n = R.chest.length, p = n ? Math.min(1, R.revealed / n) : 1, done = !U.searching && p >= 1;
  worldRing.style.setProperty('--p', p.toFixed(3)); worldRing.classList.toggle('is-done', done);
  $('#worldRingLabel').textContent = done ? 'Searched' : 'Coffer';
  // action bar above the kit bar: shown while searching, flashes "Searched" on completion, then clears
  searchAct.style.setProperty('--p', p.toFixed(3));
  searchAct.classList.toggle('is-done', done);
  $('#searchActLabel').textContent = done ? 'Searched' : 'Searching';
  $('#searchActTime').textContent = `${Math.min(R.revealed, n)}/${n}`;
  clearTimeout(actHideT);
  if (U.searching) { if (searchAct.hidden) { searchAct.hidden = false; searchAct.classList.add('is-in'); } }
  else if (!searchAct.hidden) actHideT = setTimeout(() => { searchAct.hidden = true; searchAct.classList.remove('is-in'); }, 1400);
}

/* ============================================================ Ledger detail: docked (hub desktop) · floating (raid) · sheet (touch) */
let detailLoc = null;
function showDetail(loc, sheet = false, pinned = false) {
  if (!I.get(loc)) return;
  if (docked() && !sheet) {
    U.dock = loc;
    const dock = $('#dock');
    dock.classList.remove('is-swap'); void dock.offsetWidth; dock.classList.add('is-swap');
    dock.innerHTML = V.ledgerHTML(loc);
    $$('.is-inspected', app).forEach((e) => e.classList.remove('is-inspected'));
    app.querySelector(`[data-loc="${loc}"]`)?.classList.add('is-inspected');
    ghostFor(loc);
    return;
  }
  detailLoc = loc;
  detail.innerHTML = V.ledgerHTML(loc, sheet);
  detail.classList.toggle('inv-detail--sheet', sheet);
  detail.setAttribute('role', sheet ? 'dialog' : 'tooltip');
  detail.hidden = false;
  detail.classList.remove('is-swap'); void detail.offsetWidth; detail.classList.add('is-swap');
  ghostFor(loc);
  if (sheet) { detail.style.left = ''; detail.style.top = ''; detail.querySelector('[data-act]')?.focus(); return; }
  const el = app.querySelector(`[data-loc="${loc}"]`);
  if (!el) return;
  // float outside the panel the item lives in, so the panel and the coffer stay readable
  const box = el.closest('.inv-sat, .inv-coffer, .inv-vault') || el;
  const r = el.getBoundingClientRect(), pr = box.getBoundingClientRect(), s = stage.getBoundingClientRect();
  const tw = detail.offsetWidth, th = detail.offsetHeight;
  let x = pr.right - s.left + 16;
  if (box.classList.contains('inv-sat') || x + tw > s.width - 12) x = pr.left - s.left - tw - 16;
  x = Math.max(12, Math.min(x, s.width - tw - 12));
  const y = Math.max(12, Math.min(r.top - s.top - 20, s.height - th - 70));
  detail.style.left = `${x}px`; detail.style.top = `${y}px`;
  if (pinned) detail.classList.add('is-pinned');
}
function hideDetail(keepPin) {
  detail.hidden = true; detail.classList.remove('is-pinned'); detailLoc = null; setGhost(0);
  if (!keepPin) U.pin = null;
}
function ghostFor(loc) {
  const z = loc.split(':')[0];
  setGhost(z === 'chest' || z === 'vault' ? I.itemW(I.get(loc)) : 0);
}
function setGhost(add) {
  const bar = app.querySelector('.inv-carry .rc-bar'), p = app.querySelector('[data-carry-preview]');
  if (!bar) return;
  bar.style.setProperty('--g', add > 0 ? (Math.min(I.weight() + add, C.SCALE) / C.SCALE).toFixed(4) : 0);
  if (p) { p.textContent = add > 0 ? `→ ${kg(I.weight() + add)}` : ''; p.classList.toggle('rc-short', I.weight() + add > C.CAP); }
}

/* ============================================================ Refusal: slot .is-refused + pinned toast with the exact rule */
let refT = null;
const ZONE_T = { safe: 'Safe Pocket', belt: 'Tactical Belt', equip: 'Worn gear', pack: 'Pack', chest: 'Coffer', vault: 'Vault' };
function refuse(loc, msg) {
  const el = loc ? app.querySelector(`[data-loc="${loc}"]`) : null;
  if (el) { el.classList.remove('is-refused'); void el.offsetWidth; el.classList.add('is-refused'); if (!FORCE.refuse) setTimeout(() => el.classList.remove('is-refused'), 1600); }
  const title = loc ? `${ZONE_T[loc.split(':')[0]] || 'Not here'} refused` : 'Nothing selected';
  pinEl.innerHTML = `<div class="rc-toast rc-toast--refusal is-in">${icon('hand', 'rc-toast__icon')}<span class="rc-toast__title">${esc(title)}</span><span class="rc-toast__text">${esc(/[.!?]$/.test(msg) ? msg : `${msg}.`)}</span></div><i class="inv-pin__arrow" aria-hidden="true"></i>`;
  pinEl.hidden = false;
  const s = stage.getBoundingClientRect();
  const r = el ? el.getBoundingClientRect() : { left: s.left + s.width / 2 - 160, right: s.left + s.width / 2 + 160, top: s.top + s.height / 2, bottom: s.top + s.height / 2 };
  const w = pinEl.offsetWidth, h = pinEl.offsetHeight;
  // prefer beside the slot (left), then below; arrow points at the slot
  let x = r.left - s.left - w - 16, y = (r.top + r.bottom) / 2 - s.top - h / 2, side = 'right';
  if (x < 8) { x = Math.min(Math.max(8, r.left - s.left - 12), s.width - w - 8); y = r.bottom - s.top + 14; side = 'top'; }
  if (y + h > s.height - 8) { y = r.top - s.top - h - 14; side = side === 'top' ? 'bottom' : side; }
  y = Math.max(8, y);
  pinEl.style.left = `${x}px`; pinEl.style.top = `${y}px`;
  pinEl.dataset.side = side;
  const ax = side === 'right' ? 0 : Math.min(Math.max(16, (r.left + r.right) / 2 - s.left - x), w - 16);
  const ay = side === 'right' ? Math.min(Math.max(14, (r.top + r.bottom) / 2 - s.top - y), h - 14) : 0;
  pinEl.style.setProperty('--ax', `${ax}px`); pinEl.style.setProperty('--ay', `${ay}px`);
  clearTimeout(refT);
  if (!FORCE.refuse) refT = setTimeout(() => { pinEl.hidden = true; }, 3200);
  announce(msg);
}
let toastT = null;
function toast(msg, act, kind = 'brass') {
  toastEl.innerHTML = `<div class="rc-toast rc-toast--${kind} is-in">${icon(kind === 'refusal' ? 'warn' : kind === 'success' ? 'check' : 'info', 'rc-toast__icon')}<span class="rc-toast__title">${kind === 'refusal' ? 'Overweight' : kind === 'success' ? 'Loot taken' : 'Dropped'}</span><span class="rc-toast__text">${esc(msg)}</span>${act ? `<button type="button" class="rc-btn rc-btn--sm inv-undo" data-act="${act}">Undo</button>` : ''}</div>`;
  toastEl.hidden = false;
  clearTimeout(toastT); if (!FORCE.toast) toastT = setTimeout(() => { toastEl.hidden = true; }, 4200);
}

/* ============================================================ Actions */
function zoneName(loc) {
  const [z, k] = loc.split(':');
  return { pack: 'the pack', belt: 'the Tactical Belt', safe: 'the Safe Pocket', chest: 'the coffer', vault: 'the Vault', equip: `the ${I.SLOT_LABEL[k]} slot` }[z] || z;
}
function move(from, to) {
  const it = I.get(from);
  const wasOver = I.weight() > C.CAP;
  const before = U.journey === 'C' ? I.risk().total : 0;
  const r = I.place(from, to);
  U.sel = null; U.pin = null;
  if (r === true) {
    if (U.journey === 'C') { U.riskDelta = I.risk().total - before; if (to.startsWith('equip') || from.startsWith('equip')) U.dock = to.startsWith('vault') ? null : to; }
    render();
    if (!wasOver && I.weight() > C.CAP) toast('70% move speed and no dodge roll until you shed weight.', null, 'refusal');
    if (it) announce(`${DEFS[it.def].name} moved to ${zoneName(to)}.`);
    return true;
  }
  render();
  refuse(to.startsWith('vault') ? from : to, r);
  return false;
}
function quickMove(loc) {
  const it = I.get(loc);
  if (!it) return;
  const res = I.autoDest(it, loc.split(':')[0]);
  if (res.err) { refuse(loc, res.err); return; }
  move(loc, res.to);
}
function dropItem(loc) {
  const it = I.get(loc);
  if (!it || U.journey === 'C') return;
  I.set(loc, null);
  U.lastDrop = { it, loc }; U.sel = null; U.pin = null;
  render();
  toast(`${DEFS[it.def].name} is on the floor beside you.`, 'undo-drop', 'brass');
}
function takeAll(fitOnly) {
  const idx = R.chest.map((it, i) => (it && i < R.revealed ? i : -1)).filter((i) => i >= 0);
  if (fitOnly) idx.sort((a, b) => (DEFS[R.chest[b].def].v / DEFS[R.chest[b].def].w) - (DEFS[R.chest[a].def].v / DEFS[R.chest[a].def].w));
  let taken = 0; const left = [];
  idx.forEach((i) => {
    const it = R.chest[i];
    if (!it) return;
    if (fitOnly && I.weight() + I.itemW(it) > C.CAP) { left.push(DEFS[it.def].name); return; }
    const res = I.autoDest(it, 'chest');
    if (res.err || I.place(`chest:${i}`, res.to) !== true) { left.push(DEFS[it.def].name); return; }
    taken++;
  });
  U.guard = null; U.sting = null;
  render();
  toast(`Took ${taken} item${taken === 1 ? '' : 's'}${left.length ? `. Left in the coffer: ${left.join(', ')}` : ''}.`, null, 'success');
}
function handleAct(act, el) {
  const focusLoc = () => U.sel || U.pin || (document.activeElement?.closest?.(SLOT_SEL)?.dataset.loc) || (docked() ? U.dock : null);
  switch (act) {
    case 'take-all': {
      if (U.searching || U.journey !== 'A') return;
      const add = R.chest.reduce((s, it, i) => s + (it && i < R.revealed ? I.itemW(it) : 0), 0);
      if (!add) return;
      if (I.weight() + add > C.CAP) { U.guard = { add }; renderCoffer(); app.querySelector('[data-act="take-fit"]')?.focus(); } else takeAll(false);
      break;
    }
    case 'take-anyway': takeAll(false); break;
    case 'take-fit': takeAll(true); break;
    case 'guard-cancel': U.guard = null; renderCoffer(); app.querySelector('[data-act="take-all"]')?.focus(); break;
    case 'drop-sel': { const l = focusLoc(); if (!l || !I.get(l)) { refuse('', 'Select an item first, then drop it'); return; } dropItem(l); break; }
    case 'quick': { const l = focusLoc(); if (l && I.get(l)) quickMove(l); else refuse('', 'Select an item first, then quick-move it'); break; }
    case 'compare': { const l = focusLoc(); if (l && I.get(l)) { U.pin = l; showDetail(l, U.touch, true); } else refuse('', 'Hover or select an item to compare it'); break; }
    case 'undo-drop': {
      const d = U.lastDrop; if (!d) return;
      const to = I.get(d.loc) ? I.packDest(d.it) : d.loc;
      if (to) I.set(to, d.it);
      U.lastDrop = null; toastEl.hidden = true; render(); break;
    }
    case 'tab': U.tab = el.dataset.tab; render(); app.querySelector(`[data-tab="${U.tab}"]`)?.focus(); break;
    case 'filter': U.filter = el.dataset.filter; U.dock = null; render(); app.querySelector(`[data-filter="${U.filter}"]`)?.focus(); break;
    case 'sheet-move': { const from = detailLoc; hideDetail(); if (from) move(from, el.dataset.to); break; }
    case 'sheet-drop': { const from = detailLoc; hideDetail(); if (from) dropItem(from); break; }
    case 'sheet-close': { const from = detailLoc; hideDetail(); if (from) app.querySelector(`[data-loc="${from}"]`)?.focus({ preventScroll: true }); break; }
    default: break;
  }
}

/* ============================================================ Input: click / shift-click / right-click / drag / long-press 350 ms / keys */
let lastPT = 'mouse', drag = null, lpT = null, longPressed = false, suppressClick = false, hoverEl = null, hoverT = null;
stage.addEventListener('pointerdown', (e) => {
  lastPT = e.pointerType || 'mouse';
  if (e.target.closest('[data-close]')) return;
  if (e.button > 0) return;
  const slot = e.target.closest(SLOT_SEL);
  if (!slot || !I.get(slot.dataset.loc)) return;
  drag = { from: slot.dataset.loc, x: e.clientX, y: e.clientY, active: false, slot };
  longPressed = false;
  if (lastPT !== 'mouse') {
    clearTimeout(lpT);
    lpT = setTimeout(() => { if (drag && !drag.active) { longPressed = true; const s = drag.slot; drag = null; showDetail(s.dataset.loc, true); } }, C.LONGPRESS_MS);
  }
});
window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.active) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
    clearTimeout(lpT);
    if (lastPT !== 'mouse' && drag.slot.classList.contains('rc-row')) { drag = null; return; } // let the list scroll
    startDrag();
  }
  drag.ghost.style.transform = `translate(${e.clientX - 32}px, ${e.clientY - 32}px)`;
  const over = document.elementFromPoint(e.clientX, e.clientY);
  const tgt = over ? over.closest('[data-loc], [data-drop]') : null;
  if (tgt !== drag.over) {
    if (drag.over) drag.over.classList.remove('is-drop', 'inv-drop-no', 'is-hot');
    drag.over = tgt;
    if (tgt) {
      const ok = tgt.dataset.drop ? U.journey !== 'C' : I.canPlace(I.get(drag.from), tgt.dataset.loc) === true;
      tgt.classList.add(ok ? 'is-hot' : 'inv-drop-no');
    }
  }
});
function startDrag() {
  drag.active = true;
  hideDetail();
  const d = DEFS[I.get(drag.from).def];
  const g = document.createElement('div');
  g.className = 'rc-tile inv-dragghost'; g.dataset.tier = d.tier; g.setAttribute('aria-hidden', 'true');
  g.innerHTML = `<img class="rc-tile__art" src="${C.ASSET}items/${d.icon}.webp" alt=""><span class="rc-pip"></span>`;
  document.body.appendChild(g);
  drag.ghost = g;
  drag.slot.classList.add('is-dragging');
  const it = I.get(drag.from);
  $$(SLOT_SEL, app).forEach((el) => { if (el !== drag.slot && !el.classList.contains('is-locked') && I.canPlace(it, el.dataset.loc) === true) el.classList.add('is-drop'); });
}
function endDrag(x, y, commit) {
  const d = drag; drag = null;
  d.ghost?.remove();
  $$('.is-drop, .inv-drop-no, .is-hot, .is-dragging', app).forEach((el) => el.classList.remove('is-drop', 'inv-drop-no', 'is-hot', 'is-dragging'));
  if (!commit) return;
  const over = document.elementFromPoint(x, y);
  const tgt = over ? over.closest('[data-loc], [data-drop]') : null;
  if (!tgt) return;
  if (tgt.dataset.drop) { dropItem(d.from); return; }
  move(d.from, tgt.dataset.loc);
}
window.addEventListener('pointerup', (e) => {
  clearTimeout(lpT);
  if (!drag) return;
  if (drag.active) { endDrag(e.clientX, e.clientY, true); suppressClick = true; setTimeout(() => { suppressClick = false; }, 0); } else drag = null;
});
window.addEventListener('pointercancel', () => { clearTimeout(lpT); if (drag && drag.active) endDrag(0, 0, false); drag = null; });

stage.addEventListener('click', (e) => {
  if (suppressClick) return;
  if (longPressed) { longPressed = false; return; }
  const act = e.target.closest('[data-act]');
  if (act) { if (act.getAttribute('aria-disabled') === 'true' && !['drop-sel', 'quick', 'compare'].includes(act.dataset.act)) return; handleAct(act.dataset.act, act); return; }
  const slot = e.target.closest(SLOT_SEL);
  if (!slot) return;
  const loc = slot.dataset.loc;
  if (slot.getAttribute('aria-disabled') === 'true') {
    if (U.sel) { const from = U.sel; U.sel = null; render(); refuse(loc, I.canPlace(I.get(from), loc)); }
    else refuse(loc, I.MSG.safeLocked);
    return;
  }
  const isTouch = lastPT !== 'mouse' && e.detail !== 0;
  if ((e.shiftKey || isTouch) && !U.sel) { quickMove(loc); return; }
  if (U.sel) { if (U.sel === loc) { U.sel = null; render(); return; } move(U.sel, loc); return; }
  if (I.get(loc)) { U.sel = loc; U.pin = null; render(); announce(`${DEFS[I.get(loc).def].name} picked up. Choose a slot, or press Escape to cancel.`); }
});
stage.addEventListener('contextmenu', (e) => {
  const slot = e.target.closest(SLOT_SEL);
  if (!slot) return;
  e.preventDefault();
  if (I.get(slot.dataset.loc)) quickMove(slot.dataset.loc);
});
stage.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse' || (drag && drag.active)) return;
  const s = e.target.closest(SLOT_SEL);
  if (!s || s === hoverEl) return;
  hoverEl = s; clearTimeout(hoverT);
  hoverT = setTimeout(() => { if (hoverEl === s && s.isConnected && I.get(s.dataset.loc)) showDetail(s.dataset.loc); }, 140);
});
stage.addEventListener('pointerout', (e) => {
  const s = e.target.closest(SLOT_SEL);
  if (s && !s.contains(e.relatedTarget)) { hoverEl = null; clearTimeout(hoverT); if (!docked() && !U.pin && !detail.classList.contains('inv-detail--sheet')) hideDetail(); }
});
stage.addEventListener('focusin', (e) => {
  const s = e.target.closest && e.target.closest(SLOT_SEL);
  if (s && s.matches(':focus-visible') && I.get(s.dataset.loc) && !detail.classList.contains('inv-detail--sheet')) showDetail(s.dataset.loc);
});
stage.addEventListener('focusout', (e) => {
  const s = e.target.closest && e.target.closest(SLOT_SEL);
  if (s && !docked() && !U.pin && !detail.classList.contains('inv-detail--sheet')) hideDetail();
});
document.addEventListener('keydown', (e) => {
  if (e.key === '`') { U.proto = !U.proto; renderRail(); return; }
  const slot = document.activeElement?.closest ? document.activeElement.closest(SLOT_SEL) : null;
  if (e.key === 'Enter' && e.shiftKey && slot) { e.preventDefault(); quickMove(slot.dataset.loc); return; }
  if ((e.key === 'f' || e.key === 'F') && U.journey === 'A' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); handleAct('take-all'); return; }
  if ((e.key === 'x' || e.key === 'X' || e.key === 'Delete') && U.journey !== 'C') {
    const loc = U.sel || (slot && slot.dataset.loc);
    if (loc && I.get(loc)) { e.preventDefault(); dropItem(loc); }
    return;
  }
  if (e.key === 'Escape') {
    if (!detail.hidden) { const from = detailLoc; hideDetail(); if (from) app.querySelector(`[data-loc="${from}"]`)?.focus({ preventScroll: true }); return; }
    if (U.guard) { U.guard = null; renderCoffer(); return; }
    if (U.sel) { U.sel = null; render(); announce('Cancelled.'); return; }
    window.location.href = U.journey === 'C' ? C.BACK_HREF : C.CLOSE_HREF;
  }
});

/* ============================================================ Presenter rail (not game UI): toggle with the ` key or the chip */
function renderRail() {
  const j = U.journey, t = U.touch;
  const b = (k, v, label, on) => `<button type="button" data-proto="${k}" data-v="${v}" aria-pressed="${on}">${label}</button>`;
  proto.classList.toggle('is-open', U.proto);
  proto.innerHTML = `<button type="button" class="inv-proto__chip" data-proto="toggle" aria-expanded="${U.proto}">${U.proto ? 'hide' : 'proto'}</button>${U.proto ? `
    <a href="${C.LAUNCHER_HREF}">Launcher</a>
    ${b('j', 'A', 'A · Coffer', j === 'A')}${b('j', 'B', 'B · Satchel', j === 'B')}${b('j', 'C', 'C · Vault &amp; Kit', j === 'C')}
    ${b('view', 'desk', 'Desktop', !t)}${b('view', 'touch', '844×390', t)}
    ${j === 'A' ? '<button type="button" data-proto="replay">Replay search</button>' : ''}` : ''}`;
}
function setURL() {
  try {
    const p = new URLSearchParams();
    p.set('from', U.journey === 'C' ? 'lobby' : 'hud');
    if (U.journey === 'B') p.set('view', 'pack');
    if (U.touch) p.set('device', 'touch');
    history.replaceState(null, '', `?${p.toString()}`);
  } catch (err) { /* sandboxed preview */ }
}
function syncFrame() {
  $('#raidFrame').src = U.touch ? C.FRAME_TOUCH : C.FRAME_DESK;
  document.body.classList.toggle('rc-touch', U.touch);
  document.body.classList.toggle('inv-touch', U.touch);
}
function setJourney(j) {
  U.journey = j; U.sel = null; U.guard = null; U.pin = null; U.tab = j === 'B' ? 'belt' : 'gear';
  pinEl.hidden = true; toastEl.hidden = true;
  render(); setURL();
  if (j === 'A' && R.revealed === 0) setTimeout(startSearch, 400);
}
proto.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-proto]');
  if (!btn) return;
  const k = btn.dataset.proto;
  if (k === 'toggle') { U.proto = !U.proto; renderRail(); return; }
  if (k === 'j') { setJourney(btn.dataset.v); return; }
  if (k === 'view') { U.touch = btn.dataset.v === 'touch'; syncFrame(); render(); setURL(); return; }
  if (k === 'replay') { R.chest = I.freshChest(); startSearch(); }
});

/* ============================================================ Boot
   ?from=hud (A coffer) · ?from=hud&view=pack (B satchel) · ?from=lobby (C Vault & Kit) · &device=touch (844×390)
   Screenshot/state params (documented in DESIGN_NOTES): &revealed=N · &inspect=<loc> · &refuse=safe|belt · &guard=1 · &filter=<id> · &tab=<id> · &proto=1 */
let q;
try { q = new URLSearchParams(window.location.search); } catch (err) { q = new URLSearchParams(); }
U.journey = q.get('from') === 'lobby' ? 'C' : (q.get('view') === 'pack' ? 'B' : 'A');
U.touch = q.get('device') === 'touch';
U.tab = q.get('tab') || (U.journey === 'B' ? 'belt' : 'gear');
U.filter = q.get('filter') || 'all';
U.proto = q.get('proto') === '1';
I.ctx.journey = U.journey;
syncFrame();
const rev = q.get('revealed');
if (U.journey === 'A' && rev != null) {
  R.revealed = Math.min(+rev, R.chest.length);
  U.searching = R.revealed < R.chest.length;
  const last = R.chest[R.revealed - 1];
  if (last && DEFS[last.def].tier >= 4) { U.sting = last.uid; U.flash = q.get('flash') === '1' ? last.uid : null; }
}
if (q.get('inspect')) { if (U.journey === 'C' && !U.touch) U.dock = q.get('inspect'); else U.pin = q.get('inspect'); }
render();
if (U.journey === 'A' && rev == null) setTimeout(startSearch, 500);
if (q.get('guard') === '1' && U.journey === 'A') handleAct('take-all');
const rf = q.get('refuse');
if (rf) {
  FORCE.refuse = true;
  if (rf === 'safe') setTimeout(() => move('equip:weapon', 'safe:0'), 450);
  if (rf === 'belt') setTimeout(() => move('pack:0', 'belt:2'), 450);
}
})();
