// SPEC-0017: the raid HUD's action bar and pinned refusal toasts as one piece `RaidHud` owns. It builds the bar in `#raid-actions`,
// the toast layer, and the stack model; `render` feeds the model from the HUD state once a frame.
import { buildConsumableBelt } from '../../sim/consumables';
import type { ActorSnapshot, BodyContainerInfo, ChestContainerInfo, HeroInventoryInfo, PlayerRosterEntry, RaidStatusInfo, SeamInfo } from '../../sim/types';
import { ActionBarView } from './actionBar';
import { ActionTracker, searchInput, type ActionTuning } from './actionModel';
import { RefusalToasts } from './refusalToast';

export interface RaidActionsOptions {
  touch: boolean;
  onGiveUpHold: (held: boolean) => void;
  onRefusalCue: () => void;
}

export interface RaidActionsFrame {
  playing: boolean;
  /** Spectating or out: no bars. */
  spectating: boolean;
  hero: ActorSnapshot | null;
  heroTeam: number;
  inventory: HeroInventoryInfo | null;
  raid: RaidStatusInfo | null;
  roster: readonly PlayerRosterEntry[];
  seams: readonly SeamInfo[];
  activeChest: ChestContainerInfo | null;
  activeBody: BodyContainerInfo | null;
  searchPlace: string;
  giveUpProgress: number;
}

export class RaidActions {
  readonly stack = new ActionTracker();
  readonly bar: ActionBarView;
  readonly toasts: RefusalToasts;
  private tuning: ActionTuning | null = null;

  constructor(root: HTMLElement, mount: HTMLElement, o: RaidActionsOptions) {
    this.bar = new ActionBarView(mount, {
      touch: o.touch,
      onGiveUpHold: o.onGiveUpHold,
      onLayout: (h) => root.style.setProperty('--hud-act-h', `${h}px`), // the interact prompt lifts above the bar
    });
    this.toasts = new RefusalToasts(root, mount, o.onRefusalCue);
  }

  /** The channel lengths the time text counts from; the bar stays empty until they are set. */
  setTuning(t: ActionTuning): void {
    this.tuning = t;
  }

  render(f: RaidActionsFrame): void {
    if (!this.tuning || f.spectating || !f.playing) {
      this.bar.render([], f.giveUpProgress);
      return;
    }
    const drinkSlot = buildConsumableBelt(f.inventory).find((b) => b && (b.kind === 'tonic' || b.kind === 'consumable'));
    const bars = this.stack.update(
      {
        heroId: f.hero?.id ?? -1,
        hero: f.hero,
        drinkItem: drinkSlot?.label ?? null,
        raid: f.raid,
        roster: f.roster,
        seams: f.seams,
        search: searchInput(f.searchPlace, f.activeChest ?? f.activeBody),
        reviverName: null,
        tuning: this.tuning,
        heroTeam: f.heroTeam,
      },
      performance.now(),
    );
    this.bar.render(bars, f.giveUpProgress);
  }
}
