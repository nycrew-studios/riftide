// SPEC-0017: the raid HUD's action bar and pinned refusal toasts as one piece `RaidHud` owns. It builds the bar in `#raid-actions`,
// the toast layer, and the stack model; `render` feeds the model from the HUD state once a frame.
import { buildConsumableBelt, lastBeltUseIndex } from '../../sim/consumables';
import type { ActorSnapshot, BodyContainerInfo, ChestContainerInfo, HeroInventoryInfo, PlayerRosterEntry, RaidStatusInfo, SeamInfo } from '../../sim/types';
import { ActionBarView } from './actionBar';
import { ActionTracker, searchInput, type ActionTuning } from './actionModel';
import { RefusalToasts } from './refusalToast';
import { ReviveOffer, type ReviveHold, type StrangerOffer } from './reviveOffer';

export interface RaidActionsOptions {
  touch: boolean;
  onGiveUpHold: (held: boolean) => void;
  onRefusalCue: () => void;
  /** The hold behind the stranger-revive prompt and the touch Revive button (SPEC-0003). */
  input: ReviveHold;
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
  /** SPEC-0003: the V prompt on a downed stranger, or null. */
  strangerPrompt?: StrangerOffer;
}

export class RaidActions {
  readonly stack = new ActionTracker();
  readonly bar: ActionBarView;
  readonly toasts: RefusalToasts;
  private tuning: ActionTuning | null = null;
  /** The name of the potion in the belt slot last used; kept when that drink takes the slot's last one. */
  private drinkLabel: string | null = null;
  private readonly offer: ReviveOffer;
  /** The label of the bound stranger-revive key, for its prompt and hint. */
  strangerKey = 'V';

  constructor(root: HTMLElement, mount: HTMLElement, o: RaidActionsOptions) {
    this.bar = new ActionBarView(mount, {
      touch: o.touch,
      onGiveUpHold: o.onGiveUpHold,
      onLayout: (h) => {
        root.style.setProperty('--hud-act-h', `${h}px`); // the interact prompt lifts above the bar
        this.toasts.relayout(); // and so do the pinned toasts over it
      },
    });
    this.toasts = new RefusalToasts(root, mount, o.onRefusalCue);
    this.offer = new ReviveOffer(root, o.input, o.touch);
  }

  /** The channel lengths the time text counts from; the bar stays empty until they are set. */
  setTuning(t: ActionTuning): void {
    this.tuning = t;
  }

  render(f: RaidActionsFrame): void {
    const idle = !this.tuning || f.spectating || !f.playing;
    const reviveButton = this.offer.render(f.strangerPrompt ?? null, idle || Boolean(f.raid?.heroDowned));
    if (idle || !this.tuning) {
      this.bar.render([], f.giveUpProgress);
      return;
    }
    // The drink names the item in the worn utility slot that was used (SPEC-0013: the belt is 1:1 with utility_1..4).
    const used = buildConsumableBelt(f.inventory)[lastBeltUseIndex()];
    if (used && used.kind !== 'empty') this.drinkLabel = used.label;
    const bars = this.stack.update(
      {
        heroId: f.hero?.id ?? -1,
        hero: f.hero,
        drinkItem: this.drinkLabel,
        raid: f.raid,
        roster: f.roster,
        seams: f.seams,
        search: searchInput(f.searchPlace, f.activeChest ?? f.activeBody),
        reviverName: null,
        tuning: this.tuning,
        heroTeam: f.heroTeam,
        strangerKey: this.strangerKey,
      },
      performance.now(),
    );
    this.bar.render(bars, f.giveUpProgress, reviveButton);
  }
}
