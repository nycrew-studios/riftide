import type { BotRaidConfig, PlayerClassId } from '../../sim/types';
import type { OnlinePanelActions } from '../onlinePanel';
import type { MetaBackend, MetaTabTarget } from '../../meta/types';
import type { GltfActorLibrary, HeroModelPack } from '../../actors/gltfActors';
import type { MapId } from '../../world/mapSwitcher';

export interface HudActions {
  onSelectClass: (classId: PlayerClassId, bots?: BotRaidConfig) => void;
  onBotConfigChange?: (config: BotRaidConfig) => void;
  onDiveAgain: () => void;
  onRestartRaid: () => void;
  onReturnToMenu: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onToggleControlScheme?: () => void;
  onUseConsumable?: (slotIndex: number) => void;
  onToggleCameraTuner?: () => void;
  onToggleBag: () => void;
  onInteract: () => void;
  /** The Give up button is held or released (pointer); the hold counts against the sim's `giveUpHoldTicks` in main. */
  onGiveUpHold?: (held: boolean) => void;
  onHelp?: () => void;
  /** The "nope" cue, once per pinned refusal toast. */
  onRefusalCue?: () => void;
  onSpectateCycle?: (delta: number) => void;
  onLeaveSpectate?: () => void;
  onTakeChestItem: (chestIdx: number, slot: number) => void;
  onTakeBodyItem?: (bodyIdx: number, slot: number) => void;
  onTakePileItem?: (pileIdx: number, slot: number) => void;
  onEquipBagSlot: (bagSlot: number, targetWornSlot?: number) => void;
  onUnequipWornSlot?: (wornSlotIdx: number, targetBagSlot?: number) => void;
  onDropBagSlot?: (bagSlot: number) => void;
  onDropWornSlot?: (wornSlotIdx: number) => void;
  onSplitBagSlot?: (bagSlot: number, targetSlot: number, count: number) => void;
  onMergeBagSlot?: (fromSlot: number, toSlot: number, count: number) => void;
  onSortBag?: () => void;
  onCloseChest: () => void;
  onMapChange?: (mapId: MapId) => void;
  onModelPackChange?: (pack: HeroModelPack) => void;
  initialMapId?: MapId;
  heroLibrary?: GltfActorLibrary;
  initialModelPack?: HeroModelPack;
  online?: OnlinePanelActions;
  defaultServerUrl?: string;
  autoOpenOnline?: boolean;
  metaBackend?: MetaBackend;
  onQuickDive?: (cid: PlayerClassId, mapId: MapId, bots: BotRaidConfig) => void;
  onToggleColliders?: () => void;
  onOpenMetaTab?: (tab: MetaTabTarget) => void;
  onTestAudio?: () => void;
}
