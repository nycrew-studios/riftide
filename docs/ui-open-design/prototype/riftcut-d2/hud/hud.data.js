/* Riftide · In-raid HUD · Riftcut Ledger, design 2: sample data + static builders (loaded before hud.js).
   Top-level consts in classic scripts share the global lexical scope, so hud.js reads these directly.
   Names, numbers and item lists are sample data carried over from round 2. */
'use strict';
/* ------------------------------------------------- map frames + anchors */
/* Anchors are measured on each real frame, in % of that image. 1280×720 covers the
   844 frame, so its anchors go through the same cover crop the <img> uses. */
const MAPS = {
  sunken: {
    name: 'Sunken Vault', title: 'The Sunken Vault', art: 'maps/sunken_vault.webp',
    img: { 1920: '../../context/style/raid-clean-sunken_vault-1920.jpg', 844: '../../context/style/raid-clean-sunken_vault-844.jpg' },
    a1920: { player: [50, 51], sera: [43.5, 46], chest: [50, 34.5], portal: [73, 45], thrall: [22, 32] },
    a844: { player: [50.2, 50], sera: [43.2, 46], chest: [49.8, 30.5], portal: [72.9, 45], thrall: [22.5, 28] }
  },
  citadel: {
    name: 'Citadel Grounds', title: 'The Citadel Grounds', art: 'maps/citadel_grounds.webp',
    img: { 1920: '../../context/style/raid-clean-citadel_grounds-1920.jpg', 844: '../../context/style/raid-clean-citadel_grounds-844.jpg' },
    a1920: { player: [50, 50.5], sera: [63, 45], chest: [32.3, 53.5], portal: [50, 25], thrall: [5, 40] },
    a844: { player: [50.2, 50], sera: [63.7, 45], chest: [32.1, 54.5], portal: [49.9, 20], thrall: [4, 36] }
  }
};

/* ------------------------------------------------------------------ data */
const KIT = [
  { key: 'lmb', cap: 'LMB', name: 'Light chain', img: 'items/sword.webp', cd: 0 },
  { key: 'rmb', cap: 'RMB', name: 'Heavy Cleave', img: 'skills/heavy_sword.webp', cd: 4 },
  { key: 'shift', cap: 'Shift', name: 'Leaping Strike', img: 'skills/leaping_strike.webp', cd: 8, gap: true },
  { key: 'q', cap: 'Q', name: 'Whirling Blade', img: 'skills/whirling_blade.webp', cd: 10, gap: true },
  { key: 'e', cap: 'E', name: 'Guard Break', img: 'skills/guard_break.webp', cd: 7 },
  { key: 'r', cap: 'R', name: 'Sovereign Judgement', img: 'skills/sovereign_judgement.webp', cd: 48, ult: true }
];
const ARC = { rmb: 180, shift: 202.5, q: 225, e: 247.5, r: 270 }; /* touch thumb arc, degrees */
const ARC_R = 145;

const BRIEF = [
  { keys: ['LMB', 'RMB', 'Shift', 'Q', 'E', 'R'], title: 'Your kit', text: 'Light chain, heavy, leap, two skills and an ultimate. Set by your class.' },
  { keys: ['1', '2', '3', '4'], title: 'Tactical Belt', text: 'Four quick slots. A potion heals over 5 s.' },
  { keys: ['F'], title: 'Search & revive', text: 'Hold F at a chest, or over a downed squadmate.' },
  { keys: ['I', 'Tab'], title: 'Satchel & Safe Pocket', text: 'The pocket keeps keys, valuables and consumables if you fall. Never weapons or armour.' },
  { listen: true, title: 'Extraction', text: 'A rift tear hums. Follow the sound: tears are never on your map.' }
];
const FEED0 = [{ a: 'Odile', ak: 'ally', b: 'Hollow Warden', bk: 'pve' }, { a: 'Kestrel', ak: 'rival', b: 'Brannoch', bk: 'rival' }];
const PING_NAME = { enemy: 'Enemy', loot: 'Loot', go: 'Go here', danger: 'Danger', help: 'Help' };
const PING_TAG = { enemy: 'rc-tag--coral', loot: 'rc-tag--brass', go: 'rc-tag--emerald', danger: 'rc-tag--amber', help: 'rc-tag--emerald' };
const PING_MM = { enemy: '#ff745c', loot: '#e6b45a', go: '#4ec28c', danger: '#f3af65', help: '#4ec28c' };

const TIER = { 1: 'Common', 2: 'Uncommon', 3: 'Magic', 4: 'Rare', 5: 'Mythic' };
const T_EXT = '<span class="rc-tag rc-tag--teal">Extracted</span>';
const OUT_ITEMS = [
  { tier: 2, img: 'items/chalice.webp', name: 'Silver chalice', kind: 'Valuable', v: '180g', w: '0.6 kg', seal: true, st: 'ok', tag: T_EXT },
  { tier: 3, img: 'items/seal.webp', name: 'Gilded seal', kind: 'Valuable', v: '240g', w: '0.2 kg', seal: true, st: 'ok', tag: T_EXT },
  { tier: 1, img: 'items/potion.webp', name: 'Healing Potion', kind: 'Consumable', v: '40g each', w: '0.3 kg', seal: true, count: 2, st: 'ok', tag: T_EXT }
];
const T_LOST = '<span class="rc-tag rc-tag--coral">Lost</span>';
const LOST_ITEMS = [
  { tier: 1, img: 'items/sword.webp', name: 'Charter Longsword', kind: 'Weapon · lives 3 → 2', v: 'Dropped', lives: [2, 3], st: 'short', tag: T_LOST },
  { tier: 2, img: 'items/cuirass.webp', name: 'Scale hauberk', kind: 'Chest · lives 4 → 3', v: 'Dropped', lives: [3, 4], st: 'short', tag: T_LOST },
  { tier: 2, img: 'items/chalice.webp', name: 'Silver chalice', kind: 'Valuable · 180g', v: 'Dropped', st: 'short', tag: T_LOST }
];
const KEPT_ITEMS = [
  { tier: 3, img: 'items/seal.webp', name: 'Gilded seal', kind: 'Kept, but no longer tradeable', v: '240g', seal: false, st: 'maxed', tag: '<span class="rc-tag rc-tag--muted hud-tag--struck">Extracted</span>' }
];
const DSRC = [['Piercing Arrow · Kestrel', 412, 1], ['Bramble Snare · Kestrel', 236, .57], ['Arcane bolt · rival Mage', 220, .53], ['Drowned Thrall · claws', 132, .32, true]];

/* ------------------------------------------- outcome lists (Extracted / Fallen cards) */
const escD = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/* Outcome lists: kit row + paper tile; title colour = state */
function itemRow(o) {
  const lives = o.lives ? `<span class="rc-lives${o.lives[0] === 1 ? ' rc-lives--last' : ''}">${Array.from({ length: o.lives[1] }, (_, i) => `<i${i >= o.lives[0] ? ' class="is-spent"' : ''}></i>`).join('')}</span>` : '';
  const seal = o.seal === undefined ? '' : `<span class="rc-tile__seal${o.seal ? '' : ' rc-tile__seal--none'}"></span>`;
  return `<li><div class="rc-row rc-row--${o.st}">
    <span class="rc-tile" data-tier="${o.tier}"><img class="rc-tile__art" src="../../assets/${o.img}" alt=""><span class="rc-pip" role="img" aria-label="T${o.tier} ${TIER[o.tier]}"></span>${seal}${lives}${o.count ? `<span class="rc-tile__count">×${o.count}</span>` : ''}</span>
    <span class="rc-row__main"><span class="rc-row__title">${escD(o.name)}</span><span class="rc-row__meta"><span class="rc-tiername" data-tier="${o.tier}">T${o.tier} ${TIER[o.tier]}</span><span>${escD(o.kind)}</span>${o.tag || ''}</span></span>
    <span class="rc-row__aside"><span>${escD(o.v)}</span>${o.w ? `<small>${o.w}</small>` : ''}</span>
  </div></li>`;
}
function buildItems() {
  document.getElementById('out-items').innerHTML = OUT_ITEMS.map(itemRow).join('');
  document.getElementById('recap-lost').innerHTML = LOST_ITEMS.map(itemRow).join('');
  document.getElementById('recap-kept').innerHTML = KEPT_ITEMS.map(itemRow).join('');
  document.getElementById('dsrc').innerHTML = DSRC.map(([l, n, v, pve]) => `<li class="${pve ? 'is-pve' : ''}"><div class="rc-barhead"><span>${l}</span><b>${n}</b></div><div class="rc-bar rc-bar--enemy" style="--v:${v}"><i class="rc-bar__fill"></i></div></li>`).join('');
}

/* ------------------------------------------------------------- virtual stick (touch) */
function bindStick() {
  const stick = document.getElementById('stick'), knob = document.getElementById('knob'); let sid = null;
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
}
