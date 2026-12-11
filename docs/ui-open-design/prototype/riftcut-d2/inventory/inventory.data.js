/* Riftcut Ledger · Inventory / Loot — data + rules model.
   Same rules model as painted/inventory (round 2): belt = exactly 4 supply slots, Safe Pocket 1 open of 3
   (never weapons or armour), carry bands 15 / 24 / 30 kg, Vault tier II = 100 slots.
   Names, stats, values and flavour lines are SAMPLE data for the prototype. */
(() => {
'use strict';

const C = {
  CAP: 30,            // kg carry limit (GDD)
  SCALE: 36,          // carry track length in kg (30 + overweight zone)
  BANDS: [15, 24, 30],
  PACK_N: 20,
  VAULT_CAP: 100,     // Vault tier II (GDD ladder 60 → 100 → 150 → 220)
  ASSET: '../../assets/',
  CLOSE_HREF: '../hud/index.html?step=play',
  BACK_HREF: '../lobby/index.html?step=sanctuary',
  LAUNCHER_HREF: '../index.html',
  FRAME_DESK: '../../context/style/raid-clean-chest-1920.jpg',
  FRAME_TOUCH: '../../context/style/raid-clean-chest-844.jpg',
  REVEAL_MS: 620,
  LONGPRESS_MS: 350,
  HERO_CLASS: 'Swordmaster',
};
/* Static HUD kit bar replica under the raid screens (same kit as ../hud: LMB RMB Shift Q E R) */
const KIT = [
  { cap: 'LMB', img: 'items/sword.webp' }, { cap: 'RMB', img: 'skills/heavy_sword.webp' },
  { cap: 'Shift', img: 'skills/leaping_strike.webp', gap: true }, { cap: 'Q', img: 'skills/whirling_blade.webp', gap: true },
  { cap: 'E', img: 'skills/guard_break.webp', cd: 0.6, sec: 7 }, { cap: 'R', img: 'skills/sovereign_judgement.webp', ult: true },
];
/* Hub top nav: identical tabs + hrefs to ../lobby (label, short label for the touch row) */
const NAV = [
  ['dive', 'Dive', '../lobby/index.html?step=hero', 'Dive'], ['vault', 'Vault &amp; Kit', 'index.html?from=lobby', 'Vault'],
  ['class', 'Class', '../lobby/index.html?step=class', 'Class'], ['sanctuary', 'Sanctuary', '../lobby/index.html?step=sanctuary', 'Sanctum'],
  ['merchants', 'Merchants', '../lobby/index.html?step=merchants', 'Traders'], ['market', 'Market', '../lobby/index.html?step=market', 'Market'],
  ['store', 'Store', '../lobby/index.html?step=store', 'Store'], ['settings', 'Settings', '../lobby/index.html?step=settings', 'Settings'],
];
const TIERS = { 1: 'Common', 2: 'Uncommon', 3: 'Magic', 4: 'Rare', 5: 'Mythic' };
const SLOT_LABEL = { weapon: 'Weapon', helmet: 'Helmet', chest: 'Chest-piece', gloves: 'Gloves', boots: 'Boots' };
const KIND_LABEL = { weapon: 'Weapon', helmet: 'Helmet', chest: 'Chest-piece', gloves: 'Gloves', boots: 'Boots', consumable: 'Belt supply', valuable: 'Valuable', quest: 'Quest item' };
const GEAR = new Set(['weapon', 'helmet', 'chest', 'gloves', 'boots']);
const STAT_DIR = { 'Power': 1, 'Attack speed': 1, 'Reach (m)': 1, 'Armour': 1, 'Bulk': -1 };
const KEY_STAT = { weapon: 'Power', helmet: 'Armour', chest: 'Armour', gloves: 'Armour', boots: 'Armour' };

const DEFS = {
  longsword:  { name: 'Charter Longsword', icon: 'sword', tier: 1, kind: 'weapon', cls: 'Swordmaster', w: 3.6, v: 180, lives: 3, stats: { 'Power': 41, 'Attack speed': 1.0, 'Reach (m)': 2.4 }, fl: 'Issued with a charter number etched under the guard. Nobody has ever checked it.' },
  riftblade:  { name: 'Rift-forged Greatsword', icon: 'sword', tier: 5, kind: 'weapon', cls: 'Swordmaster', w: 7.2, v: 2400, lives: 4, stats: { 'Power': 64, 'Attack speed': 0.92, 'Reach (m)': 2.9 }, perks: ['Tidecleave: every third heavy swing sends out a rift wave', 'Lifedrinker: heal 4% of damage dealt'], fl: 'The edge hums at the pitch of an open rift. Sheathe it and the hum stays in your teeth.' },
  arming:     { name: 'Arming Sword', icon: 'sword', tier: 1, kind: 'weapon', cls: 'Swordmaster', w: 3.1, v: 150, lives: 3, stats: { 'Power': 38, 'Attack speed': 1.08, 'Reach (m)': 2.2 }, fl: 'Light enough to forget you are carrying it. Delvers who forget it rarely do so twice.' },
  glaive:     { name: 'Rimwatch Glaive', icon: 'spear', tier: 2, kind: 'weapon', cls: 'Swordmaster', w: 4.6, v: 330, lives: 3, stats: { 'Power': 44, 'Attack speed': 0.86, 'Reach (m)': 3.1 }, perks: ['Long guard: +10% reach on heavy swings'], fl: 'Rim wardens carry these to keep things at a polite distance.' },
  shortbow:   { name: "Delver's Shortbow", icon: 'bow', tier: 1, kind: 'weapon', cls: 'Ranger', w: 1.8, v: 160, lives: 3, stats: { 'Power': 33, 'Attack speed': 1.2, 'Reach (m)': 14 }, fl: 'Strung with gut from something that lived below the second ward.' },
  lampstaff:  { name: 'Lampwood Staff', icon: 'staff', tier: 1, kind: 'weapon', cls: 'Mage', w: 2.4, v: 170, lives: 3, stats: { 'Power': 36, 'Attack speed': 0.9, 'Reach (m)': 11 }, fl: 'Lampwood never quite stops glowing. Mages sleep with it under a blanket.' },
  pothelm:    { name: 'Pot Helm', icon: 'helm', tier: 1, kind: 'helmet', w: 1.8, v: 90, lives: 3, stats: { 'Armour': 8, 'Bulk': 1 }, fl: 'Dented in the shape of every lesson its owners refused to learn.' },
  hood:       { name: "Hunter's Hood", icon: 'hood', tier: 2, kind: 'helmet', w: 0.6, v: 240, lives: 3, stats: { 'Armour': 6, 'Bulk': 0 }, perks: ['Keen ear: footsteps show from 20% further away'], fl: 'Quiet cloth. You hear the rift breathe through it.' },
  hauberk:    { name: 'Scale Hauberk', icon: 'tunic', tier: 1, kind: 'chest', w: 5.2, v: 210, lives: 3, stats: { 'Armour': 22, 'Bulk': 3 }, fl: 'Every scale is stamped with a Sanctuary number, so the quartermaster can bill you for each one lost.' },
  cuirass:    { name: "Warden's Cuirass", icon: 'cuirass', tier: 3, kind: 'chest', w: 11.4, v: 620, lives: 3, stats: { 'Armour': 38, 'Bulk': 4 }, perks: ['Bulwark: take 8% less damage from behind'], fl: 'Cut for a warden twice your width. The straps remember him.' },
  tidegloves: { name: 'Tidecaller Gloves', icon: 'gloves', tier: 4, kind: 'gloves', w: 1.1, v: 1180, lives: 4, stats: { 'Armour': 9, 'Bulk': 0 }, perks: ['Riptide: +6% attack speed for 3 s after a dodge roll'], fl: 'Damp at the cuffs no matter how long they sit by the fire.' },
  ironhide:   { name: 'Ironhide Gloves', icon: 'gloves', tier: 1, kind: 'gloves', w: 0.9, v: 90, lives: 3, stats: { 'Armour': 5, 'Bulk': 1 }, fl: 'Stiff for the first dive, honest for every one after.' },
  tideboots:  { name: 'Tidewalker Boots', icon: 'boots', tier: 2, kind: 'boots', w: 1.4, v: 310, lives: 3, stats: { 'Armour': 7, 'Bulk': 1 }, perks: ['Out of combat: +4% move speed'], fl: 'Salt-white soles. They leave no prints on wet stone.' },
  potion:     { name: 'Healing Potion', icon: 'potion', tier: 1, kind: 'consumable', w: 0.3, v: 25, stack: 5, use: 'A 0.75 s drink (walk at half speed), then 300 HP over 5 s. A hit, attack or dodge cancels the drink and keeps the potion.', fl: 'Tastes of copper and pine. The Apothecary calls that a feature.' },
  flare:      { name: 'Vision Flare', icon: 'crate', tier: 1, kind: 'consumable', w: 0.3, v: 40, stack: 3, use: 'Lights a 12 m circle for 20 s and reveals hidden raiders.', fl: 'Crack the seal, count to two, and look away. Most people only skip one of those.' },
  chalice:    { name: 'Silver Chalice', icon: 'chalice', tier: 1, kind: 'valuable', w: 1.2, v: 140, stack: 2, use: 'Trade good. Sells at the Trade Post.', fl: 'Still sticky with whatever the last owner toasted.' },
  seal:       { name: 'Gilded Seal', icon: 'seal', tier: 2, kind: 'valuable', w: 0.4, v: 260, use: 'Trade good. Sells at the Trade Post.', fl: 'Pressed with the crest of a house that no longer has a door.' },
  gem:        { name: 'Marrow Shard', icon: 'gem', tier: 1, kind: 'valuable', w: 0.2, v: 60, stack: 10, use: 'Crafting material for Sanctuary upgrades.', fl: 'Warm to the touch, the way a stone should never be.' },
  band:       { name: 'Hale Band', icon: 'ring', tier: 2, kind: 'valuable', w: 0.1, v: 320, use: 'Trade good. Small and light: a good Safe Pocket pick.', fl: 'Engraved inside: "come back". Somebody did not.' },
  pendant:    { name: 'Hale Pendant', icon: 'necklace', tier: 2, kind: 'valuable', w: 0.2, v: 380, use: 'Trade good.', fl: 'The clasp is newer than the chain. Someone cared.' },
  key:        { name: 'Drowned Vault Key', icon: 'key', tier: 3, kind: 'quest', w: 0.1, v: 540, use: 'Quest item. Opens one sealed coffer in the Sunken Vault.', fl: 'The teeth are cut for a lock that is still under water.' },
  relic:      { name: 'Tide Relic', icon: 'relic', tier: 4, kind: 'valuable', w: 0.8, v: 1450, use: 'Rare trade good. Wanted by the Scout Roost.', fl: 'Hold it to your ear and you hear the rift tide turning.' },
};

let uidN = 0;
function make(def, o = {}) {
  const d = DEFS[def];
  return { uid: ++uidN, def, qty: o.qty || 1, lives: d.lives ? (o.lives ?? d.lives) : 0, ext: !!o.ext, isNew: !!o.isNew };
}
const freshChest = () => [make('chalice'), make('potion', { qty: 2 }), make('cuirass'), make('seal'), make('tidegloves'), make('riftblade')];
const pack = (o) => Object.assign(new Array(C.PACK_N).fill(null), o);

/* Raid model (journeys A + B share it, so loot taken in A shows up in B) */
const R = {
  equip: { weapon: make('longsword', { ext: true }), helmet: make('pothelm', { lives: 2, ext: true }), chest: make('hauberk', { ext: true }), gloves: null, boots: null },
  belt: [make('potion', { qty: 2, ext: true }), make('flare', { ext: true }), null, null],
  safe: [null, null, null], safeOpen: 1,
  pack: pack({ 0: make('band', { ext: true }), 1: make('gem', { qty: 2, ext: true }), 2: make('key'), 3: make('glaive', { ext: true }), 4: make('chalice', { qty: 2, ext: true }) }),
  chest: freshChest(),
  revealed: 0,
};
/* Hub model (journey C) */
const H = {
  equip: { weapon: make('longsword', { ext: true }), helmet: make('pothelm', { lives: 1, ext: true }), chest: make('hauberk', { ext: true }), gloves: null, boots: null },
  belt: [make('potion', { qty: 2, ext: true }), make('flare', { ext: true }), null, null],
  safe: [null, null, null], safeOpen: 1,
  pack: pack({}),
  vault: [
    make('tideboots', { ext: true, isNew: true }), make('relic', { ext: true, isNew: true }), make('key', { ext: true, isNew: true }), make('hood', { lives: 2, ext: true, isNew: true }),
    make('potion', { qty: 5, ext: true }), make('flare', { qty: 2, ext: true }), make('arming', { ext: true }), make('cuirass', { lives: 2, ext: true }),
    make('ironhide', { lives: 1, ext: true }), make('shortbow', { ext: true }), make('lampstaff', { ext: true }), make('gem', { qty: 4, ext: true }),
    make('pendant', { ext: true }), make('band', { ext: true }), make('seal', { ext: false }), make('chalice', { qty: 2, ext: true }),
    make('glaive', { ext: true }), make('tidegloves', { lives: 3, ext: false }),
  ],
};

/* ---------- rules (same model as round 2; `ctx` = { journey, m() }) ---------- */
const ctx = { journey: 'A' };
const M = () => (ctx.journey === 'C' ? H : R);
const classOk = (d) => d.kind !== 'weapon' || d.cls === C.HERO_CLASS;
const classMsg = (d) => `${d.name} is a ${d.cls} weapon. A Swordmaster can't wield it.`;
const MSG = {
  safeGear: "Weapons and armour can't go in the Safe Pocket",
  safeLocked: 'This pocket slot is locked. Unlock it at the Ward Shrine.',
  belt: 'Only belt supplies fit the Tactical Belt: potions, stims, flares, smoke',
};

function get(loc) {
  const [z, k] = loc.split(':');
  const m = M();
  if (z === 'equip') return m.equip[k] || null;
  if (!m[z] || k === 'new') return null;
  return m[z][+k] || null;
}
function set(loc, it) {
  const [z, k] = loc.split(':');
  const m = M();
  if (z === 'equip') { m.equip[k] = it; return; }
  if (z === 'vault' && k === 'new') { if (it) m.vault.push(it); return; }
  m[z][+k] = it;
}
const tidy = () => { H.vault = H.vault.filter(Boolean); };
const allCarried = (m) => [...Object.values(m.equip), ...m.belt, ...m.safe, ...m.pack].filter(Boolean);
const itemW = (it) => DEFS[it.def].w * it.qty;
const itemV = (it) => DEFS[it.def].v * it.qty;
const weight = () => allCarried(M()).reduce((s, it) => s + itemW(it), 0);
function band(w) {
  if (w > C.CAP) return { key: 'over', label: 'Overweight · 70% speed, no dodge roll' };
  if (w > 24) return { key: 'heavy', label: 'Heavy · 84% speed' };
  if (w > 15) return { key: 'medium', label: 'Medium · 92% speed' };
  return { key: 'light', label: 'Light · full speed' };
}
function risk() {
  const sum = (a) => a.filter(Boolean).reduce((s, it) => s + itemV(it), 0);
  const worn = sum(Object.values(H.equip)), belt = sum(H.belt), pk = sum(H.pack), kept = sum(H.safe);
  return { total: worn + belt + pk, worn, belt, pack: pk, kept };
}
/* better / worse than worn, by the slot's key stat (null = not comparable) */
function vsWorn(it) {
  const d = DEFS[it.def];
  if (!GEAR.has(d.kind) || !classOk(d)) return null;
  const w = M().equip[d.kind];
  if (!w) return 1;
  const s = KEY_STAT[d.kind];
  const diff = (d.stats[s] - DEFS[w.def].stats[s]) * (STAT_DIR[s] || 1);
  return diff > 0 ? 1 : diff < 0 ? -1 : 0;
}

function canPlace(it, to) {
  const [z, k] = to.split(':');
  const d = DEFS[it.def];
  const m = M();
  if (z === 'safe') {
    if (+k >= m.safeOpen) return MSG.safeLocked;
    if (GEAR.has(d.kind)) return MSG.safeGear;
    return true;
  }
  if (z === 'belt') return d.kind === 'consumable' ? true : MSG.belt;
  if (z === 'equip') {
    if (d.kind !== k) return `${d.name} doesn't fit the ${SLOT_LABEL[k]} slot`;
    if (!classOk(d)) return classMsg(d);
    return true;
  }
  if (z === 'chest') return ctx.journey === 'A' ? true : 'The coffer is out of reach';
  if (z === 'pack') return +k < C.PACK_N ? true : 'Pack is full';
  if (z === 'vault') return ctx.journey === 'C' ? true : 'The Vault is back in the Sanctuary';
  return "That item can't go there";
}
function stackDest(z, n, it) {
  const d = DEFS[it.def];
  if ((d.stack || 1) > 1) for (let i = 0; i < n; i++) { const b = M()[z][i]; if (b && b.def === it.def && b.qty + it.qty <= d.stack) return `${z}:${i}`; }
  for (let i = 0; i < n; i++) if (!M()[z][i]) return `${z}:${i}`;
  return null;
}
const beltDest = (it) => stackDest('belt', 4, it);
const packDest = (it) => stackDest('pack', C.PACK_N, it);
function safeDest() { const m = M(); for (let i = 0; i < m.safeOpen; i++) if (!m.safe[i]) return `safe:${i}`; return null; }

/* Where a quick-move (shift-click, right-click, tap) sends this item */
function autoDest(it, zone) {
  const d = DEFS[it.def];
  const gear = GEAR.has(d.kind);
  const ok = (to) => ({ to }), err = (e) => ({ err: e });
  if (ctx.journey === 'C' && zone !== 'vault') return ok('vault:new');
  if (zone === 'chest') {
    if (gear && !M().equip[d.kind] && classOk(d)) return ok(`equip:${d.kind}`);
    if (d.kind === 'consumable') { const b = beltDest(it); if (b) return ok(b); }
    const p = packDest(it); return p ? ok(p) : err('Your pack is full. Drop something or use the Safe Pocket.');
  }
  if (zone === 'vault' || zone === 'pack') {
    if (gear) return classOk(d) ? ok(`equip:${d.kind}`) : err(classMsg(d));
    if (d.kind === 'consumable') { const b = beltDest(it); if (b) return ok(b); if (zone === 'pack') return err('Tactical Belt is full'); }
    if (zone === 'pack') { const s = safeDest(); return s ? ok(s) : err('Safe Pocket is full. Unlock more slots at the Ward Shrine.'); }
    const p = packDest(it); return p ? ok(p) : err('Pack is full');
  }
  const p = packDest(it); return p ? ok(p) : err('Pack is full');
}
/* place(): mutate the model only; returns true or a refusal reason */
function place(from, to) {
  if (from === to) return true;
  const a = get(from);
  if (!a) return true;
  if (to.startsWith('vault')) { if (from.startsWith('vault')) return true; to = 'vault:new'; }
  const r = canPlace(a, to);
  if (r !== true) return r;
  const b = to === 'vault:new' ? null : get(to);
  if (b) {
    const d = DEFS[a.def];
    if (b.def === a.def && (d.stack || 1) > 1) {
      const room = d.stack - b.qty;
      if (room <= 0) return `That stack is full (${d.stack} max)`;
      const n = Math.min(room, a.qty); b.qty += n; a.qty -= n;
      if (a.qty <= 0) set(from, null);
    } else {
      const r2 = canPlace(b, from);
      if (r2 !== true) return `Can't swap: ${r2}`;
      set(to, a); set(from, b);
    }
  } else { set(to, a); set(from, null); }
  tidy();
  return true;
}
/* the one-line rule printed on the ledger for this item */
function ruleLine(d) {
  if (GEAR.has(d.kind)) return `Weapons and armour can't go in the Safe Pocket. If you fall wearing it, it loses one life.`;
  if (d.kind === 'consumable') return 'Fits the Tactical Belt (keys 1–4) or the Safe Pocket. Pocketed supplies survive a fall but lose the Extracted tag.';
  return 'Fits the Safe Pocket. It survives a fall there, but loses the Extracted tag and can no longer be listed.';
}

window.INV = { C, KIT, NAV, TIERS, SLOT_LABEL, KIND_LABEL, GEAR, STAT_DIR, DEFS, R, H, ctx, M, MSG, make, freshChest,
  classOk, classMsg, get, set, itemW, itemV, weight, band, risk, vsWorn, canPlace, beltDest, packDest, safeDest, autoDest, place, ruleLine };
})();
