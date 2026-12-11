/* Riftide · Riftcut lobby · sample data.
   GDD facts are marked "GDD"; everything else (names, gold, values, timers, costs) is SAMPLE. */
'use strict';
window.LOBBY_DATA = (() => {
  const A = '../../assets/';
  const TIER_NAME = { 1: 'Common', 2: 'Uncommon', 3: 'Magic', 4: 'Rare', 5: 'Mythic' };
  const VAULT_CAP = [60, 100, 150, 220];        // GDD §6.2: Vault 60 → 100 → 150 → 220 slots
  const POCKET = [1, 2, 3];                      // GDD §6.2: Ward Shrine → Safe Pocket 1 → 2 → 3
  const KEPT_XP = [40, 48, 55];                  // GDD §6.2: kept XP on death 40 → 48 → 55 %
  const LISTINGS = [2, 5, 10];                   // GDD §6.2: Trade Post listing slots
  const TAX = [15, 10, 6];                       // GDD §6.2: Market tax %
  const BELT = 4;                                // GDD: Tactical belt = 4 slots
  const XP_NEXT = [0, 200, 300, 380, 450, 600, 760, 920, 1100]; // sample curve

  const HEROES = {
    sword: { id: 'sword', name: 'Swordmaster', role: 'Greatsword · holds the front line', art: 'heroes/sword.webp', portrait: 'heroes/sword_portrait.webp',
      alt: 'The Swordmaster, hooded, a long blade lowered at his side', mastery: 4, xp: 310, carry: 14.2,
      flavour: 'He counts his steps into the Rift and never counts them out.',
      weapon: { name: 'Charter greatsword', icon: 'items/sword.webp', tier: 2, lives: 3, max: 3, value: 180, ex: false } },
    archer: { id: 'archer', name: 'Ranger', role: 'Shortbow · skirmishes from cover', art: 'heroes/archer.webp', portrait: 'heroes/archer_portrait.webp',
      alt: 'The Ranger drawing a shortbow, hood up', mastery: 2, xp: 120, carry: 9.8,
      flavour: 'Every arrow she loses in the Rift, she writes off in red ink.',
      weapon: { name: "Delver's shortbow", icon: 'items/bow.webp', tier: 1, lives: 3, max: 3, value: 90, ex: false } },
    wizard: { id: 'wizard', name: 'Mage', role: 'Lampwood staff · controls the field', art: 'heroes/wizard.webp', portrait: 'heroes/wizard_portrait.webp',
      alt: 'The Mage raising a crystal-topped staff, a flame in the other hand', mastery: 1, xp: 40, carry: 8.6,
      flavour: 'The lamp on her staff burns brighter the closer the Rift tears.',
      weapon: { name: 'Lampwood staff', icon: 'items/staff.webp', tier: 1, lives: 2, max: 3, value: 90, ex: true } },
  };
  const HERO_ORDER = ['sword', 'archer', 'wizard'];
  const ARMOUR_SLOTS = [['helmet', 'Helmet'], ['chest', 'Chest-piece'], ['gloves', 'Gloves'], ['boots', 'Boots']];
  const ARMOUR = {
    helmet: { name: 'Pot helm', icon: 'items/helm.webp', tier: 1, lives: 2, max: 3, value: 60, ex: true },
    chest: { name: 'Scale hauberk', icon: 'items/cuirass.webp', tier: 2, lives: 3, max: 3, value: 150, ex: true },
    gloves: { name: 'Ward-stitched gloves', icon: 'items/gloves.webp', tier: 3, lives: 4, max: 4, value: 210, ex: true },
    boots: { name: 'Worn trail boots', icon: 'items/boots.webp', tier: 1, lives: 1, max: 3, value: 40, ex: false },
  };

  /* GDD: extraction portals are heard up to 180 m and are never marked on the minimap. */
  const MAPS = [
    { id: 'sunken_vault', name: 'Sunken Vault', img: 'maps/sunken_vault.webp', risk: 'Frontier', loot: 'T1–T3', rifts: 3,
      body: 'Flooded archive halls under the old charter house. Short sightlines, many doors, steady fights.', flavour: 'The water remembers every delver who drowned in it.' },
    { id: 'citadel_grounds', name: 'Citadel Grounds', img: 'maps/citadel_grounds.webp', risk: 'Frontier', loot: 'T1–T3', rifts: 3,
      body: 'Open courtyards and broken walls around a ruined keep. Long lanes reward bows and flares.', flavour: 'Somebody still lights the gate lamps. Nobody has seen who.' },
    { id: 'rupture_reaches', name: 'Rupture Reaches', img: 'maps/rupture_reaches.webp', risk: 'High-Risk', loot: 'T3–T5', rifts: 2, storm: true,
      body: 'Coral-lit chasms where the Rupture breaks the ground open. Fewer portals, richer chests, no bots.', flavour: 'The Broker pays double for anything that glows red.' },
    { id: 'rupture_valley', name: 'Rupture Valley', img: 'maps/rupture_valley.webp', risk: 'High-Risk', loot: 'T3–T5', rifts: 2, storm: true, needMastery: 5,
      body: 'A drowned valley where Rupture Revenants gather. Unlocks at Mastery 5 for the hero you bring.', flavour: 'The valley floor was a market once. It still keeps its prices.' },
  ];

  /* GDD belt consumables. Only the potion has art; the rest show a line glyph. */
  const CONSUMABLES = [
    { id: 'heal', name: 'Healing potion', icon: 'items/potion.webp', tier: 1, price: 45, body: 'Restores health over 3 seconds. Drinking slows you; a hit cancels the rest.' },
    { id: 'stim', name: 'Stim tonic', glyph: 'vial', tier: 1, price: 60, body: 'A burst of stamina and haste for a short sprint between cover.' },
    { id: 'flare', name: 'Vision flare', glyph: 'flare', tier: 1, price: 50, body: 'Lights up the Fog of War around where it lands, for you and your squad.' },
    { id: 'smoke', name: 'Smoke vial', glyph: 'smoke', tier: 1, price: 55, body: 'Breaks line of sight. Cover a revive or the last seconds of an extract.' },
  ];
  /* GDD §6.1: baseline Uncommon / Magic / Rare weapons unlock at Mastery 5 / 10 / 15 for that class. */
  const ARMORY = [
    { id: 'req2', tier: 2, need: 5, price: 420 }, { id: 'req3', tier: 3, need: 10, price: 980 }, { id: 'req4', tier: 4, need: 15, price: 2100 },
  ];

  /* GDD §6.3 faction contacts. Contract names, objectives and rewards are original sample copy. */
  const FACTIONS = [
    { id: 'warden', name: 'The Charter Warden', remit: 'Order · Vault & Ward Shrine', glyph: 'seal' },
    { id: 'smith', name: 'The Foundry Smith', remit: 'Weapons · Armory Bench · boss hunts', glyph: 'shield' },
    { id: 'scholar', name: 'The Rift Scholar', remit: 'Anomalies · Apothecary · dungeon keys', glyph: 'gem' },
    { id: 'broker', name: 'The Black-Market Broker', remit: 'Trade Post · bounties · heists', glyph: 'necklace' },
  ];
  const CONTRACTS = [
    { id: 'shelves', f: 'warden', name: 'Count the Drowned Shelves', art: 'crate', state: 'ok', where: 'Sunken Vault', p: 0, n: 3,
      obj: 'Extract from the <b>Sunken Vault</b> carrying <b>3 valuables</b> from its archive shelves.',
      rule: 'Valuables must come home in your pack and keep their <b>Extracted</b> tag. Pocket-saved items do not count.',
      flavour: 'The Warden wants the shelves counted, not emptied. She will settle for emptied.',
      reward: [['gold', 400], ['relic', 1, 'Sanctuary relic']] },
    { id: 'tithe', f: 'warden', name: "The Wardens' Tithe", art: 'seal', state: 'short', where: 'Any map', p: 1, n: 2,
      obj: 'Hand in <b>2 Warden Seals</b> carrying the Extracted tag.',
      rule: 'You hold 2 seals, but one came home in your Safe Pocket and lost its tag. <b>Short 1 Extracted seal.</b>',
      flavour: 'A seal kept by a dead delver is just wax.',
      reward: [['gold', 250], ['key', 1, 'Vault key']] },
    { id: 'quench', f: 'smith', name: 'Quench the Old Blade', art: 'sword', state: 'done', where: 'Citadel Grounds', p: 1, n: 1,
      obj: 'Break a Revenant blade-bearer at the Citadel gate and bring its hilt home.',
      rule: 'Done. Reward paid into your purse.',
      flavour: 'The Smith hums when she works. She hummed for an hour over that hilt.',
      reward: [['gold', 300]] },
    { id: 'belliron', f: 'smith', name: 'Bell-Iron for the Forge', art: 'shield', state: 'ok', where: 'Citadel Grounds', p: 0, n: 1,
      obj: 'Defeat the <b>keyed boss</b> in the Citadel undercroft and extract with a bar of <b>Bell-iron</b>.',
      rule: 'Needs a Boss Sigil to open the undercroft door. The Bell-iron must keep its <b>Extracted</b> tag.',
      flavour: 'Iron that has rung once will not forget the note.',
      reward: [['gold', 600], ['cloak', 1, 'Smith skin']] },
    { id: 'altar', f: 'scholar', name: 'The Sunken Bell Altar', art: 'relic', state: 'ok', where: 'Sunken Vault', p: 0, n: 1, flash: true,
      obj: 'Activate the <b>Sunken Bell Altar</b>, survive the <b>20 s acoustic wave</b>, and extract alive with the <b>Resonant Core</b>.',
      rule: 'The wave is heard across the map. The Core is extract-required: it must keep its <b>Extracted</b> tag, so it cannot be saved in the Safe Pocket.',
      flavour: '"Ring it once," the Scholar said, "and listen to who answers."',
      reward: [['gold', 500], ['key', 1, 'Boss key'], ['potion', 1, 'Stock unlock']] },
    { id: 'lamps', f: 'scholar', name: 'Lamplight Anomaly', art: 'gem', state: 'done', where: 'Citadel Grounds', p: 3, n: 3,
      obj: 'Read three rift-scarred inscriptions under the gate lamps.',
      rule: 'Done. The Scholar added the rubbings to her ledger.',
      flavour: 'Three lamps, three lines, one sentence she will not read aloud.',
      reward: [['gold', 200]] },
    { id: 'quiet', f: 'broker', name: 'A Quiet Ledger', art: 'necklace', state: 'ok', where: 'Sanctuary', p: 0, n: 1,
      obj: 'List <b>1 Extracted item</b> on the Player Market.',
      rule: 'Uses one of your Trade Post listing slots (2 at tier I). Market tax is 15%.',
      flavour: 'The Broker keeps two ledgers. This goes in the first.',
      reward: [['gold', 150]] },
    { id: 'heist', f: 'broker', name: 'Heist at the Reaches', art: 'chalice', state: 'short', where: 'Rupture Reaches', p: 0, n: 1,
      obj: 'Crack the sealed counting-house in the <b>Rupture Reaches</b> and extract with its strongbox.',
      rule: 'Needs a <b>Boss Sigil</b> (you have none) and a High-Risk dive. The strongbox is extract-required.',
      flavour: 'Nobody asks whose counting-house it was. Nobody would answer.',
      reward: [['gold', 900], ['seal', 1, 'Boss sigil']] },
  ];

  /* Sanctuary: identical to riftcut/shared/keystone.html (GDD §6.2 tiers; SAMPLE costs). */
  const VAL = { gold: { name: 'Gold', art: null }, chalice: { name: 'Drowned Chalice', art: 'chalice' }, seal: { name: 'Warden Seal', art: 'seal' }, gem: { name: 'Rift Shard', art: 'gem' }, relic: { name: 'Sunken Bell', art: 'relic' }, necklace: { name: 'Pearl Torc', art: 'necklace' }, key: { name: 'Key', art: 'key' }, cloak: { name: 'Skin', art: 'cloak' }, potion: { name: 'Stock', art: 'potion' } };
  const HAVE = { gold: 2450, chalice: 3, seal: 1, gem: 0, relic: 2, necklace: 1 };
  const STATIONS = [
    { id: 'vault', name: 'The Vault', art: 'crate', tier: 2, max: 4, body: 'Expands the <b>Shared Vault</b> every hero draws from. Tier III raises it from <b>100 to 150 slots</b>.',
      facts: [['Ladder', '60 → 100 → 150 → 220 slots'], ['Kept', 'Station tier is permanent. Vault gear resets each Rift Cycle.']],
      flavour: 'The Charter Warden counts every shelf twice and trusts neither count.', cost: [['gold', 1800], ['chalice', 2], ['seal', 1]] },
    { id: 'shrine', name: 'Ward Shrine', art: 'seal', tier: 1, max: 3, body: 'Expands the <b>Safe Pocket</b> from 1 to <b>2 slots</b> and keeps more XP when you fall (40% → <b>48%</b>). The pocket holds keys, valuables, consumables and quest items, never weapons or armour.',
      facts: [['Pocket', '1 → 2 → 3 slots'], ['Kept XP', '40% → 48% → 55%'], ['Catch', 'Items saved by the pocket lose the Extracted tag.']],
      flavour: 'What the shrine keeps, the Market will not buy.', cost: [['gold', 2900], ['relic', 1], ['gem', 1]] },
    { id: 'armory', name: 'Armory Bench', art: 'shield', tier: 1, max: 3, body: 'Raises the <b>gold scrap return</b> on gear you break down, and discounts Armory Merchant requisitions.',
      facts: [['Effect', 'Better scrap return · requisition discount'], ['Numbers', 'Placeholder: the GDD has no values yet.']],
      flavour: 'The Foundry Smith pays in coin for what the Rift left in pieces.', cost: [['gold', 1200], ['necklace', 1]] },
    { id: 'trade', name: 'Trade Post', art: 'necklace', tier: 1, max: 3, body: 'More concurrent <b>Player Market listings</b> (2 → <b>5</b>) and a lower Market tax (15% → <b>10%</b>). Only Extracted items can be listed.',
      facts: [['Listings', '2 → 5 → 10'], ['Tax', '15% → 10% → 6%']],
      flavour: 'The Broker keeps two ledgers. You will only ever see the first.', cost: [['gold', 3200], ['chalice', 2], ['gem', 2]] },
    { id: 'apoth', name: 'Apothecary', art: 'potion', tier: 1, max: 3, body: 'Discounts <b>Healing Potions, Stims, Vision Flares and Smoke Vials</b>. All four are unlocked at level 1 for every player.',
      facts: [['Effect', 'Belt-consumable discount'], ['Numbers', 'Placeholder: the GDD has no values yet.']],
      flavour: 'The Rift Scholar labels every vial. Most labels are true.', cost: [['gold', 950], ['relic', 1]] },
    { id: 'roost', name: 'Scout Roost', art: 'quiver', tier: 0, max: 3, body: 'Not built. Sends <b>NPC scavengers</b> out on real-time 2 h / 8 h runs; they return non-Market consumables and Sanctuary curios.',
      facts: [['Runs', '2 h · 8 h timers'], ['Returns', 'Consumables · upgrade curios (not Market-listable)']],
      flavour: 'Somebody has to walk the rim while you sleep.', cost: [['gold', 1500], ['seal', 2]] },
  ];

  /* Player Market: Extracted items only (GDD). */
  const MARKET = [
    { id: 'm1', name: 'Hale band', icon: 'items/ring.webp', tier: 2, price: 410, ago: '2 h ago', kind: 'Ring' },
    { id: 'm2', name: 'Bellwarden shield', icon: 'items/shield.webp', tier: 4, price: 1650, ago: '25 min ago', kind: 'Off-hand', lives: 3, max: 4 },
    { id: 'm3', name: 'Marrow shard', icon: 'items/gem.webp', tier: 3, price: 820, ago: '6 h ago', kind: 'Valuable' },
    { id: 'm4', name: 'Reliquary charm', icon: 'items/relic.webp', tier: 5, price: 4800, ago: '1 d ago', kind: 'Valuable' },
    { id: 'm5', name: 'Drowned chalice', icon: 'items/chalice.webp', tier: 1, price: 140, ago: '40 min ago', kind: 'Valuable' },
  ];
  const MINE = [
    { id: 's1', name: 'Scale hauberk', icon: 'items/cuirass.webp', tier: 2, price: 320, kind: 'Chest-piece', ex: true, lives: 3, max: 3 },
    { id: 's2', name: 'Pearl torc', icon: 'items/necklace.webp', tier: 2, price: 360, kind: 'Valuable', ex: true },
    { id: 's3', name: 'Rusted vault key', icon: 'items/key.webp', tier: 1, price: 0, kind: 'Key', ex: false },
  ];

  const HAUL = [
    { name: 'Silver chalice', icon: 'items/chalice.webp', tier: 1, value: 120 },
    { name: 'Hale pendant', icon: 'items/necklace.webp', tier: 2, value: 340 },
    { name: 'Marrow shard', icon: 'items/gem.webp', tier: 3, value: 610 },
    { name: 'Gilded seal', icon: 'items/seal.webp', tier: 2, value: 280 },
  ];

  const STEPS = [
    { id: 'hero', label: 'Party · hero & squad', j: 'A' }, { id: 'loadout', label: 'Party · check kit', j: 'A' },
    { id: 'map', label: 'Pick the map', j: 'A' }, { id: 'dive', label: 'Ready to dive', j: 'A' },
    { id: 'extracted', label: 'Settlement · extracted', j: 'B' }, { id: 'fallen', label: 'Settlement · fallen', j: 'B' },
    { id: 'contracts', label: 'Contracts', j: 'C' }, { id: 'sanctuary', label: 'Sanctuary', j: 'C' }, { id: 'market', label: 'Market', j: 'C' },
    { id: 'merchants', label: 'Merchants', j: 'C' }, { id: 'class', label: 'Class mastery', j: 'D' }, { id: 'settings', label: 'Settings (stub)', j: 'D' },
  ];
  /* Design 2 hub shell: top-nav tabs (the current game's flow). Hrefs are shared with the inventory flow; keep them identical. */
  const NAV = [
    { id: 'dive', label: 'Dive', short: 'Dive', icon: 'dive', href: 'index.html?step=hero' },
    { id: 'vault', label: 'Vault & Kit', short: 'Vault', icon: 'vault', href: '../inventory/index.html?from=lobby' },
    { id: 'class', label: 'Class', short: 'Class', icon: 'class', href: '?step=class' },
    { id: 'sanctuary', label: 'Sanctuary', short: 'Sanctum', icon: 'hearth', href: '?step=sanctuary' },
    { id: 'merchants', label: 'Merchants', short: 'Traders', icon: 'bag', href: '?step=merchants' },
    { id: 'market', label: 'Market', short: 'Market', icon: 'scales', href: '?step=market' },
    { id: 'settings', label: 'Settings', short: 'Settings', icon: 'gear', href: '?step=settings' },
  ];
  /* GDD §3.4 (planned): per-class passive & stat tree; branch themes are the GDD's own examples. No node values exist yet. */
  const TREES = {
    sword: [['Frontline poise', 'bruised frontline poise'], ['Stamina sustain', 'stamina sustain']],
    archer: [['Quiver tempo', 'quiver tempo'], ['Dodge recovery', 'dodge recovery']],
    wizard: [['Mana weave', 'mana weave'], ['Hazard burn', 'hazard burn']],
  };
  /* GDD §6.1 class level unlock track */
  const UNLOCKS = [[5, 'Armory sells baseline Uncommon weapons for this class'], [10, 'Armory sells baseline Magic weapons'], [15, 'Armory sells baseline Rare weapons'],
    [20, 'Class Mastery skin + Mastery weapon skin · overflow XP becomes Champion Mastery Ranks']];
  const ACCOUNT = { callsign: 'delver_01', level: 4, friends: 0, gearScore: 183 }; // SAMPLE
  const ALLIES = [0, 1, 2, 3];   // offline sandbox bot allies
  const RIVALS = [0, 2, 4, 6];   // offline rival bots

  return { A, TIER_NAME, VAULT_CAP, POCKET, KEPT_XP, LISTINGS, TAX, BELT, XP_NEXT, HEROES, HERO_ORDER, ARMOUR_SLOTS, ARMOUR, MAPS,
    CONSUMABLES, ARMORY, FACTIONS, CONTRACTS, VAL, HAVE, STATIONS, MARKET, MINE, HAUL, STEPS, NAV, ACCOUNT, ALLIES, RIVALS, TREES, UNLOCKS };
})();
