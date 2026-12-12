import type { PersistedMetaBlob } from './localSettlement';
import { WORN_SLOT_ORDER } from './types';

// combat/raid.h: each new raid mints its own IDs above this boundary.
export const FIRST_RAID_UID = 0x80000000;

function storedItems({ save, marketMailbox }: PersistedMetaBlob) {
  return [
    ...Object.values(save.worn), ...save.bag, ...save.stash,
    ...Object.values(save.classes).flatMap(hero => Object.values(hero.worn ?? {})),
    ...marketMailbox.map(entry => entry.item),
  ];
}

/** A legacy save can have a stale counter. Skip occupied IDs even after wrapping. */
export function allocateLocalUid(state: PersistedMetaBlob): number {
  const used = new Set(storedItems(state).map(it => it?.uid));
  let uid = Number.isInteger(state.nextUid) && state.nextUid > 0 ? state.nextUid : 0;
  do {
    uid = uid + 1 < FIRST_RAID_UID ? uid + 1 : 1;
  } while (used.has(uid));
  state.nextUid = uid;
  return uid;
}

/** Older builds persisted raid IDs when a player extracted with newly equipped loot. */
export function repairLocalRaidUids(state: PersistedMetaBlob): void {
  const { save } = state;
  const active = save.classes[save.activeClassId]?.worn;
  for (const slot of WORN_SLOT_ORDER) {
    const item = save.worn[slot];
    if (!item?.uid || item.uid < FIRST_RAID_UID) continue;
    const mirror = active?.[slot];
    const oldUid = item.uid;
    item.uid = allocateLocalUid(state);
    if (mirror?.id === item.id && mirror.uid === oldUid) mirror.uid = item.uid;
  }
  for (const item of storedItems(state)) {
    if (item?.uid && item.uid >= FIRST_RAID_UID) item.uid = allocateLocalUid(state);
  }
}

export type LocalSaveStatus = 'available' | 'unavailable' | 'unreadable' | 'write-failed';

export function browserStorage(): Storage | null {
  try {
    // Even accessing the property can throw when the browser blocks storage.
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function item(value: unknown): boolean {
  return value === null || (record(value) && typeof value.id === 'string' && Number.isFinite(value.count));
}

function worn(value: unknown): boolean {
  return value === undefined || (record(value) && Object.values(value).every(item));
}

/** SPEC-0021 AC-52. Missing legacy fields get defaults. A damaged container must never become an empty one. */
export function readableLocalSave(data: Partial<PersistedMetaBlob>): data is Partial<PersistedMetaBlob> & Pick<PersistedMetaBlob, 'save'> {
  const save = data?.save;
  if (!save || !Number.isFinite(save.gold)) return false;
  if (save.callsign !== undefined && typeof save.callsign !== 'string') return false;
  for (const value of [save.xp, save.level, save.skillPoints, save.stashUpgrades, save.safePocketSlots,
    save.prestigeRank, save.rev, data.nextUid, data.marketNextId]) {
    if (value !== undefined && !Number.isFinite(value)) return false;
  }
  for (const id of [save.classId, save.activeClassId]) {
    if (id !== undefined && id !== 'sword' && id !== 'archer' && id !== 'wizard') return false;
  }
  for (const slots of [save.bag, save.stash]) {
    if (slots !== undefined && (!Array.isArray(slots) || !slots.every(item))) return false;
  }
  if (!worn(save.worn)) return false;
  for (const group of [save.classes, save.hideoutStations, save.spent, save.rep, save.equippedSkins,
    data.dailyOverrideIds, data.contractState, data.taskState, data.settings, data.botConfig]) {
    if (group !== undefined && !record(group)) return false;
  }
  for (const profile of Object.values(save.classes ?? {})) {
    if (!record(profile) || !worn(profile.worn)) return false;
  }
  for (const list of [save.skills, save.skillBar, save.unlockedSkins, data.friendRequestsIn, data.friendRequestsOut]) {
    if (list !== undefined && (!Array.isArray(list) || !list.every(value => typeof value === 'string'))) return false;
  }
  for (const list of [data.friends, data.marketListings, data.marketMailbox]) {
    if (list !== undefined && (!Array.isArray(list) || !list.every(record))) return false;
  }
  const keys = data.settings?.keybinds;
  if (keys !== undefined && (!record(keys) || !Object.values(keys).every(value => typeof value === 'string'))) {
    return false;
  }
  return true;
}
