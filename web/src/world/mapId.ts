// Launch resolves the same map as the world loader before Three.js is available.
const titles = {
  summoners_rift: "SUMMONER'S RIFT",
  citadel_grounds: 'CITADEL GROUNDS',
  citadel_grounds_2: 'THE DROWNED PARISH',
  sunken_vault: 'THE SUNKEN VAULT',
  rupture_camp: 'THE RUPTURE CAMP',
  rupture_valley: 'RUPTURE VALLEY',
  rupture_reaches: 'RUPTURE REACHES',
  frostveil: 'FROSTVEIL',
  obsidian_citadel: 'OBSIDIAN CITADEL',
};

export type MapId = keyof typeof titles | (string & {});

export function isBuiltInMap(id: MapId): id is keyof typeof titles {
  return Object.hasOwn(titles, id);
}

export function normalizeMapId(raw?: string | null): MapId {
  const s = (raw ?? '').trim().toLowerCase().replace(/_(solos|trios)$/, '');
  if (s === 'sunken_vault' || s.includes('sunken_vault')) return 'sunken_vault';
  if (s === 'rupture_camp' || s.includes('rupture_camp')) return 'rupture_camp';
  if (s === 'rupture_valley' || s.startsWith('rupture_valley')) return 'rupture_valley';
  if (s === 'rupture_reaches' || s.startsWith('rupture_reaches')) return 'rupture_reaches';
  if (s === 'obsidian_citadel' || s.startsWith('obsidian_citadel')) return 'obsidian_citadel';
  if (s === 'citadel_grounds_2' || s.includes('citadel_grounds_2') || s.includes('citadel2')) {
    return 'citadel_grounds_2';
  }
  if (s === 'citadel_grounds' || s.includes('citadel_grounds')) return 'citadel_grounds';
  if (s === 'summoners_rift' || s.includes('summoners_rift')) return 'summoners_rift';
  if (s && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(s)) return s;
  return 'citadel_grounds';
}

export function getMapTitle(mapId: MapId): string {
  return isBuiltInMap(mapId) ? titles[mapId] : mapId.replace(/[_-]+/g, ' ').toUpperCase();
}
