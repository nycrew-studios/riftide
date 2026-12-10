import {
  apothecaryDiscountBps,
  armoryBenchDiscountBps,
  armoryBenchScrapBps,
  hideoutStationUpgradeCost,
  tradePostRulesForTier,
  wardShrineDeathXpPermille,
  wardShrineSafePocketSlots,
  xpProgressInLevel,
} from '../../meta/rules';
import {
  HIDEOUT_STATION_ORDER,
  type HideoutStationId,
  type MetaBackend,
  type MetaSnapshot,
} from '../../meta/types';
import { buildHeroSwitcherBar } from './heroSwitcher';

const STATION_LABELS: Record<HideoutStationId, string> = {
  vault: '1. Vault',
  ward_shrine: '2. Ward Shrine',
  armory_bench: '3. Armory Bench',
  trade_post: '4. Trade Post',
  apothecary: '5. Apothecary',
  scout_roost: '6. Scout Roost',
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Sanctuary Hideout (6 Permanent Account Stations) & Fixed MOBA Ability Kit View.
 * Replaces legacy Skill Tree navigation cleanly per GDD v1.1 §3.2 & §6.2.
 */
export class SanctuaryTabView {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;

  constructor(backend: MetaBackend) {
    this.backend = backend;
    this.element = el('div', 'meta-page meta-sanctuary-page');
  }

  render(snap: MetaSnapshot): void {
    this.element.innerHTML = '';

    const topStrip = el('div', 'sanctuary-header-card meta-card');
    topStrip.append(
      el('div', 'meta-card-head', 'PERMANENT SANCTUARY HIDEOUT (SEASON-PROOF · ZERO PVP STAT CREEP)'),
      el(
        'p',
        'online-dim',
        `Active Season: ${snap.save.seasonId} · Prestige Rank: ${snap.save.prestigeRank} · Safe Pocket: ${snap.save.safePocketSlots} slot(s)`
      ),
      buildHeroSwitcherBar(this.backend, snap)
    );
    this.element.append(topStrip);

    const mainSplit = el('div', 'sanctuary-split');

    // Left: Fixed MOBA Kit for the Active Hero (no skill tree point clutter)
    const tree = this.backend.catalog.skillTrees[snap.save.classId];
    const clsMeta = this.backend.catalog.classes[snap.save.classId];
    const kitCard = el('div', 'meta-card sanctuary-kit-card');
    kitCard.append(
      el('div', 'meta-card-head', `${clsMeta.label.toUpperCase()} — FIXED MOBA ABILITY KIT`),
      el('p', 'online-dim', tree.summary || clsMeta.blurb)
    );

    const movesList = el('div', 'sanctuary-moves-list');
    for (const m of tree.root.moves) {
      const row = el('div', 'sanctuary-move-row');
      row.innerHTML = `<span class="smr-key">${m.key}</span><div class="smr-body"><strong>${m.name}</strong><small>${m.text}</small></div>`;
      movesList.append(row);
    }
    const xp = xpProgressInLevel(snap.save.xp, this.backend.catalog.progression);
    const masteryLv = Math.max(xp.level, snap.save.level);
    const masteryText = xp.isMax
      ? `Fixed Kit Active · Class Mastery Lv ${masteryLv}/20 (${snap.save.xp} XP · MAX) unlocks Merchant Rare Requisitions & Mastery Skins.`
      : `Fixed Kit Active · Class Mastery Lv ${masteryLv}/20 (${xp.current}/${xp.needed} XP to Lv ${masteryLv + 1}) unlocks Merchant Rare Requisitions (Lv 5/10/15) & Mastery Skins.`;
    const coreNote = el('div', 'sanctuary-kit-note', masteryText);
    const masteryBar = el('div', 'hh-xp-bar');
    masteryBar.innerHTML = `<div style="width:${xp.pct}%"></div>`;
    kitCard.append(movesList, coreNote, masteryBar);

    // Right: Permanent 6-Station Hideout Grid
    const stationsCard = el('div', 'meta-card sanctuary-stations-card');
    stationsCard.append(el('div', 'meta-card-head', '6 SANCTUARY STATIONS (PERMANENT PROGRESSION)'));
    const grid = el('div', 'sanctuary-grid');

    for (const sid of HIDEOUT_STATION_ORDER) {
      const tier = Math.max(1, Math.min(3, snap.save.hideoutStations?.[sid] ?? 1));
      const box = el('div', 'sanctuary-station-card');
      const pips = [1, 2, 3]
        .map((n) => `<span class="station-pip${n <= tier ? ' filled' : ''}"></span>`)
        .join('');

      box.innerHTML = `
        <div class="ssc-head">
          <strong>${STATION_LABELS[sid]}</strong>
          <span class="ssc-tier">Tier ${tier}/3 <span class="station-pips">${pips}</span></span>
        </div>
        <div class="ssc-benefit">${this.describeStation(sid, tier, snap)}</div>
      `;

      if (sid === 'scout_roost') {
        const dispatchRow = el('div', 'ssc-actions');
        const dispatch = snap.save.scoutDispatch;
        if (dispatch?.active) {
          const ready = Date.now() >= dispatch.completesAtMs;
          const claimBtn = el('button', `pill-btn${ready ? ' active' : ''}`, ready ? 'Claim Supplies' : 'Scouts Deployed…');
          claimBtn.type = 'button';
          claimBtn.addEventListener('click', () => this.backend.claimScoutMission());
          dispatchRow.append(claimBtn);
        } else {
          const d2 = el('button', 'pill-btn mini-btn', 'Dispatch 2h');
          d2.type = 'button';
          d2.addEventListener('click', () => this.backend.dispatchScoutMission(2));
          const d8 = el('button', 'pill-btn mini-btn', 'Dispatch 8h');
          d8.type = 'button';
          d8.addEventListener('click', () => this.backend.dispatchScoutMission(8));
          dispatchRow.append(d2, d8);
        }
        box.append(dispatchRow);
      }

      if (tier < 3) {
        const cost = hideoutStationUpgradeCost(sid, tier + 1);
        const upBtn = el('button', 'pill-btn active ssc-up-btn', `Upgrade Tier ${tier + 1} (${cost}g)`);
        upBtn.type = 'button';
        upBtn.dataset.upgradeStation = sid;
        upBtn.addEventListener('click', () => this.backend.upgradeHideoutStation(sid));
        box.append(upBtn);
      } else {
        box.append(el('div', 'ssc-max', '✓ Max Tier'));
      }
      grid.append(box);
    }

    stationsCard.append(grid);
    mainSplit.append(kitCard, stationsCard);
    this.element.append(mainSplit);
  }

  private describeStation(sid: HideoutStationId, tier: number, snap: MetaSnapshot): string {
    switch (sid) {
      case 'vault':
        return `Shared Vault Capacity: ${snap.stashCapacity} slots across all Heroes.`;
      case 'ward_shrine':
        return `Safe Pocket: ${wardShrineSafePocketSlots(tier)} slot(s) · Kept XP on death: ${Math.round(
          wardShrineDeathXpPermille(tier) / 10
        )}%.`;
      case 'armory_bench':
        return `Direct Gold Scrap: ${Math.round(armoryBenchScrapBps(tier) / 100)}% · Weapon Req Discount: ${Math.round(
          armoryBenchDiscountBps(tier) / 100
        )}%.`;
      case 'trade_post': {
        const tp = tradePostRulesForTier(this.backend.catalog, tier);
        return `Market Cap: ${tp.listingSlots} listings · Sale Tax: ${Math.round(tp.taxBps / 100)}%.`;
      }
      case 'apothecary':
        return `Potions, Vision Flares & Smoke Vials discount: ${Math.round(
          apothecaryDiscountBps(tier) / 100
        )}%.`;
      case 'scout_roost':
        return `2h / 8h passive scavenger dispatches returning non-Market consumables & curios.`;
    }
  }
}
