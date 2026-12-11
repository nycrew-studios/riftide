/* Riftide · Riftcut lobby (design 2) · Class tab (Class Mastery 1 → 20 + hero skins) and Store tab (GDD §8.2 Cosmetic Shop).
   Skins are zero-stat cosmetics: picked in Class, bought in the Store. Mastery and prestige skins are earn-only, never for sale.
   Prices: the GDD sets none, so the Store shows a placeholder premium price, never gold. */
'use strict';
window.LobbyClass = (D, S, V) => {
  const { ico, tile, row, list, ledger, prompt, paging, back, bar } = V;
  const RAR = (k) => D.RARITY[k.rarity];
  const heroName = (id) => (D.HEROES[id] ? D.HEROES[id].name : '');
  const owned = (k) => !!S.owned[k.id];
  const earnOnly = (k) => k.get === 'mastery' || k.get === 'prestige';
  const HOW = { store: 'In the Store', mastery: 'Class Lv 20 mastery · earn only', prestige: 'Season prestige · earn only' };
  const how = (k) => (owned(k) ? (S.skin[k.cls] === k.id ? 'Equipped' : 'Owned') : HOW[k.get]);

  /* Skin tile: the hero portrait, washed with the skin's palette (colour blend) and a two-colour swatch. */
  function skinTile(k, o = {}) {
    const tint = k.rarity === 'standard' ? '' : `<span class="lobby-skin__tint" style="--tint:${k.tint}" aria-hidden="true"></span>`;
    const sw = `<span class="lobby-skin__sw" aria-hidden="true"><i style="background:${k.tint}"></i><i style="background:${k.accent}"></i></span>`;
    const badge = o.badge ? `<span class="rc-tile__badge rc-tile__badge--${o.badge[0]}" aria-hidden="true">${o.badge[1]}</span>` : '';
    const tag = o.tag || 'span';
    return `<${tag} class="rc-tile lobby-portrait lobby-skintile ${o.cls || ''}${o.locked ? ' is-locked' : ''}" data-tier="${RAR(k)[1]}"${o.attrs || ''}>
      <img class="rc-tile__art" src="${D.A}${D.HEROES[k.cls].portrait}" alt="">${tint}${sw}<span class="rc-pip"></span>${badge}</${tag}>`;
  }

  /* ---------- Class tab: roster + Class Mastery 1 → 20 (GDD §6.1) + skins for the selected hero ---------- */
  function classTab() {
    const sel = S.sel.class, h = D.HEROES[D.HERO_ORDER[sel]], nx = D.XP_NEXT[h.mastery];
    const rows = D.HERO_ORDER.map((id, i) => {
      const x = D.HEROES[id], on = id === S.hero, sk = D.SKINS.find((k) => k.id === S.skin[id]);
      return row(i, sel, on ? 'ok' : 'maxed', tile({ icon: x.portrait }, { cls: 'lobby-rowtile lobby-portrait', badge: on ? ['new', '★'] : null }), x.name,
        `${x.role} · ${x.xp} / ${D.XP_NEXT[x.mastery]} XP · ${sk.name}${on ? ' · active hero' : ''}`,
        `<span class="rc-num rc-gold">${x.mastery}<small class="lobby-of">/20</small></span><span class="rc-label">Mastery</span>`);
    }).join('');
    const track = D.UNLOCKS.map(([lv, t]) => `<li class="${h.mastery >= lv ? 'is-done' : ''}">${ico(h.mastery >= lv ? 'check' : 'lock')}<b>Lv ${lv}</b><span>${t}</span></li>`).join('');
    const mine = D.SKINS.filter((k) => k.cls === h.id), worn = mine.find((k) => k.id === S.skin[h.id]);
    const cells = mine.map((k) => {
      const have = owned(k), on = S.skin[h.id] === k.id;
      const label = `${k.name}, ${RAR(k)[0]} skin: ${have ? (on ? 'equipped' : 'owned, select to equip') : HOW[k.get]}`;
      const badge = on ? ['up', '✓'] : have ? null : ['lock', '⬢'];
      const attrs = ` type="button" data-skin="${k.id}" aria-label="${label}"${have ? ` aria-pressed="${on}"` : ''}`;
      return `<span class="rc-tilecell lobby-skin${on ? ' is-on' : ''}">${skinTile(k, { tag: 'button', attrs, badge, locked: earnOnly(k) && !have })}
        <span class="rc-tilecell__cap lobby-skin__cap"><b>${k.name}</b><span class="lobby-skin__how lobby-skin__how--${have ? (on ? 'on' : 'have') : k.get}">${how(k)}</span></span></span>`;
    }).join('');
    const ownedN = mine.filter(owned).length;
    const active = h.id === S.hero;
    return {
      banner: { title: 'Class', sub: 'Class Mastery 1 → 20 · permanent, never resets' },
      list: list('Classes', rows),
      aux: `<div class="lobby-costs__head"><span class="rc-eyebrow">Skins · ${h.name}</span><span class="rc-label lobby-skins__rule">Looks only · zero stats</span>
          <span class="rc-tag rc-tag--muted lobby-sample">${ownedN} of ${mine.length} owned</span></div>
        <span class="lobby-skins__worn">Equipped: <b>${worn.name}</b></span>
        <div class="lobby-skins" role="group" aria-label="${h.name} skins">${cells}</div>`,
      ledger: ledger({ stamp: D.A + h.portrait, kicker: `Class Mastery · ${h.mastery} of 20`, title: h.name,
        body: `${h.role}. Mastery unlocks gear access and cosmetics, never raw stats over a level 1 raider.`,
        mid: `<div class="lobby-xp"><span class="rc-label">Mastery ${h.mastery} → ${h.mastery + 1}</span><span class="rc-num rc-num--ui">${h.xp} / ${nx} XP</span></div>${bar(h.xp / nx, 'rc-bar--teal', `${h.name} mastery XP`, h.xp, nx)}`,
        facts: [['Abilities', 'LMB · RMB · Shift · Q · E · R are fixed from level 1'], ['XP from', 'Monster KOs, takedowns, first-time loot, extraction bonus · part kept on death'],
          ['Skin', `${worn.name} · ${worn.title} · cosmetic, zero stats`]],
        after: `<hr class="rc-ledger__rule"><span class="rc-ledger__kicker">Unlock track</span><ul class="lobby-track">${track}</ul>`, flavour: h.flavour }),
      prompts: `${paging('Prev class', 'Next class')}<div class="rc-prompts__group">${prompt('Enter', active ? 'Active hero' : 'Make active', active ? '' : 'teal', `data-act="do"${active ? ' aria-disabled="true"' : ''}`)}${back()}</div>`,
    };
  }

  /* ---------- Store tab (GDD §8.2 Cosmetic Shop): hero skins | weapon skins + VFX packs ---------- */
  const GET_ORDER = { store: 0, owned: 1, mastery: 2 };
  const heroItems = () => D.HERO_ORDER.flatMap((c) => D.SKINS.filter((k) => k.cls === c && k.get !== 'default' && k.get !== 'prestige')
    .sort((a, b) => GET_ORDER[a.get] - GET_ORDER[b.get]));
  const storeItems = () => (S.stab === 'extra' ? D.STORE_EXTRA : heroItems());
  const storeIndex = (id) => heroItems().findIndex((k) => k.id === id);
  const stState = (k) => (earnOnly(k) ? 'locked' : owned(k) ? 'maxed' : 'ok');
  const PRICE = '<span class="rc-tag rc-tag--paper lobby-price">— · price TBD</span>';
  const aside = (k) => (earnOnly(k) ? '<span class="rc-tag rc-tag--muted lobby-price">Earn in game</span>' : owned(k) ? '<span class="rc-label">Owned · equip in Class</span>' : PRICE);
  const extraTile = (k) => tile({ icon: k.icon, glyph: k.glyph, tier: k.tier }, { cls: 'lobby-rowtile', noSeal: true, badge: owned(k) ? ['up', '✓'] : null });
  const priceChit = (k) => `<div class="rc-cost lobby-premium${owned(k) || earnOnly(k) ? ' is-short' : ''}"><span class="rc-cost__name">Price</span><span class="rc-cost__art lobby-premium__art" aria-hidden="true">${ico('store')}</span>
    <span class="rc-cost__need">${earnOnly(k) ? '✕' : owned(k) ? '✓' : '—'}</span><span class="rc-cost__have">${earnOnly(k) ? 'not for sale' : owned(k) ? 'owned' : 'price TBD'}</span></div>`;
  function store() {
    const extra = S.stab === 'extra', items = storeItems(), sel = Math.min(S.sel.store, items.length - 1), k = items[sel];
    let rows = '';
    if (extra) rows = items.map((x, i) => row(i, sel, stState(x), extraTile(x), x.name, `${x.title} · ${D.RARITY[x.tier >= 4 ? 'relic' : 'artisan'][0]}`, aside(x))).join('');
    else {
      let i = -1;
      rows = D.HERO_ORDER.map((c) => {
        const mine = items.filter((x) => x.cls === c), h = D.HEROES[c];
        return `<li class="lobby-group" role="presentation"><span class="lobby-group__stamp"><img src="${D.A}${h.portrait}" alt=""></span><span class="lobby-group__name">${h.name}</span>
          <span class="lobby-group__remit">${D.SKINS.filter((x) => x.cls === c && owned(x)).length} of ${D.SKINS.filter((x) => x.cls === c).length} owned</span></li>` +
          mine.map((x) => { i++; const st = stState(x);
            return row(i, sel, st, skinTile(x, { cls: 'lobby-rowtile', locked: st === 'locked', badge: st === 'maxed' ? ['up', '✓'] : st === 'locked' ? ['lock', '⬢'] : null }),
              x.name, `${RAR(x)[0]} · ${x.title}`, aside(x));
          }).join('');
      }).join('');
    }
    const st = stState(k), heroSkin = !extra;
    const art = heroSkin ? `<img src="${D.A}${D.HEROES[k.cls].art}" alt="${D.HEROES[k.cls].alt}">${k.rarity === 'standard' ? '' : `<span class="lobby-skin__tint" style="--tint:${k.tint}" aria-hidden="true"></span>`}`
      : k.icon ? `<img class="lobby-preview__item" src="${D.A}${k.icon}" alt="">` : `<span class="lobby-preview__glyph">${ico(k.glyph)}</span>`;
    const preview = `<div class="lobby-preview"><figure class="lobby-preview__fig${heroSkin ? '' : ' is-item'}">${art}</figure>
      <div class="lobby-preview__txt"><p class="rc-ledger__body">${k.lore}</p>${heroSkin ? `<span class="lobby-skin__sw lobby-skin__sw--lg" aria-hidden="true"><i style="background:${k.tint}"></i><i style="background:${k.accent}"></i></span>
        <span class="rc-label">Palette preview · the 3D tint is final</span>` : ''}</div></div>`;
    const getIt = earnOnly(k) ? (k.get === 'mastery' ? `Reach Class Mastery 20 with the ${heroName(k.cls)}. Earn only, never sold.` : 'Seasonal Prestige milestone. Earn only, never sold.')
      : owned(k) ? 'In your wardrobe' : 'Cosmetic Shop · one-time unlock';
    const verb = earnOnly(k) ? 'Earn in game' : owned(k) ? (heroSkin ? 'Equip in Class' : 'Owned') : 'Buy';
    const doAttrs = earnOnly(k) || (owned(k) && !heroSkin) ? 'data-act="do" aria-disabled="true"' : 'data-act="do"';
    return {
      banner: { title: 'Store', sub: 'Cosmetics only · never gold, gear or power' },
      tabs: [{ k: 'hero', t: 'Hero skins', n: heroItems().length, on: !extra }, { k: 'extra', t: 'Weapon skins & VFX', n: D.STORE_EXTRA.length, on: extra }],
      list: list(extra ? 'Weapon skins and VFX packs' : 'Hero skins by class', rows),
      aux: `<div class="lobby-costs__head"><span class="rc-eyebrow">Price</span><span class="rc-label">Not set in the GDD · placeholder</span><span class="rc-tag rc-tag--muted lobby-sample">Sample catalog</span></div>
        <div class="lobby-buyrow"><div class="rc-costs">${priceChit(k)}</div><p class="lobby-note lobby-store__rule">Cosmetic only. Riftide never sells gold, gear, Safe Pocket slots or power (GDD §8.2).</p></div>`,
      ledger: ledger({ stamp: heroSkin ? D.A + D.HEROES[k.cls].portrait : null, glyph: heroSkin ? null : 'store',
        kicker: heroSkin ? `Hero skin · ${heroName(k.cls)} · ${RAR(k)[0]}` : `${k.kind === 'vfx' ? 'VFX pack' : 'Weapon skin'} · cosmetic`, title: k.name, mid: preview,
        facts: [['Look', k.title], ['Stats', 'None. Looks only: same hitboxes, sounds and silhouette'], ['Get it', getIt]],
        after: owned(k) && heroSkin ? `<hr class="rc-ledger__rule"><button class="rc-btn rc-btn--sm rc-btn--teal" type="button" data-act="equipin">Owned · equip in Class</button>` : '' }),
      prompts: `${paging()}<div class="rc-prompts__group">${prompt('Enter', verb, st === 'ok' ? 'teal' : st === 'maxed' && heroSkin ? 'teal' : '', doAttrs)}${back()}</div>`,
    };
  }
  /* Enter on the Store: buy (prototype: just mark it owned), jump to Class to equip, or refuse earn-only. */
  function storeAct(toast, goClass) {
    const k = storeItems()[Math.min(S.sel.store, storeItems().length - 1)];
    if (earnOnly(k)) return toast('brass', 'Earn only', k.get === 'mastery' ? `Reach Class Mastery 20 with the ${heroName(k.cls)}.` : 'A Seasonal Prestige milestone.');
    if (owned(k)) return k.cls && S.stab !== 'extra' ? goClass(k.cls) : undefined;
    S.owned[k.id] = true;
    return toast('success', `${k.name} unlocked`, S.stab === 'extra' ? 'Cosmetic only. It applies in every raid.' : `Cosmetic only. Equip it on the ${heroName(k.cls)} in the Class tab.`);
  }
  const storeCount = () => storeItems().length;
  const current = () => storeItems()[Math.min(S.sel.store, storeItems().length - 1)];

  return { classTab, store, storeAct, storeCount, storeIndex, current, earnOnly, owned };
};
