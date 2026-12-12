import type { ActorSnapshot } from '../sim/types';
import type { CompiledVisualManifest } from './mapTypes';

interface ArenaPillar {
  x: number;
  z: number;
  radius: number;
  team?: number;
}

/** Bind existing visual sockets to their solid footprints, never to nearby scenery.
 * The simulation owns HP defaults, damage, side relations and the actual hitbox. */
export function arenaWithStructures(
  arenaJson: string,
  manifest: Pick<CompiledVisualManifest, 'structures'>
): string {
  if (!manifest.structures?.length) return arenaJson;
  const arena = JSON.parse(arenaJson) as { pillars?: ArenaPillar[] };
  const used = new Set<ArenaPillar>();
  for (const st of manifest.structures) {
    const matches = arena.pillars?.filter(
      (p) => p.x === st.x && p.z === st.z && p.radius === st.colliderRadius
    );
    if (matches?.length !== 1 || used.has(matches[0])) {
      throw new Error(`Structure "${st.label}" needs one matching pillar at (${st.x}, ${st.z})`);
    }
    const pillar = matches[0];
    used.add(pillar);
    // Existing manifests encode allegiance in the model variant. Explicit
    // simulation metadata, when supplied by a map, takes precedence.
    if (pillar.team === undefined) {
      if (st.kind.endsWith('_order')) pillar.team = 1;
      else if (st.kind.endsWith('_chaos')) pillar.team = 2;
      else throw new Error(`Missing team for structure "${st.label}"`);
    }
  }
  return JSON.stringify(arena);
}

export function isStructureActor(actor: Pick<ActorSnapshot, 'kind'>): boolean {
  return actor.kind.startsWith('structure:');
}
