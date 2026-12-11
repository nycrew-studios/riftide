// combat_core's event types and which of them reach the client, read from the C++ sources themselves so the harness
// can never drift from them: combat/events.h's EventType (in order, numbered from 0) and wasm/combat_wasm.cpp's
// map_event_type (core type -> the client's EV code; the rest are dropped at the bridge).
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

let cache: { names: string[]; forwarded: Map<string, number> } | null = null;

function load(): { names: string[]; forwarded: Map<string, number> } {
  if (cache) return cache;
  const header = fs.readFileSync(path.join(REPO_ROOT, 'combat_core/include/combat/events.h'), 'utf8');
  const body = header.slice(header.indexOf('enum EventType'), header.indexOf('EV_COUNT'));
  const names = [...body.matchAll(/^\s*EV_([A-Z0-9_]+)\s*(?:=\s*0\s*)?,/gm)].map((m) => m[1]);
  const bridge = fs.readFileSync(path.join(REPO_ROOT, 'wasm/combat_wasm.cpp'), 'utf8');
  const fn = bridge.slice(bridge.indexOf('int map_event_type('), bridge.indexOf('default:', bridge.indexOf('int map_event_type(')));
  const forwarded = new Map<string, number>();
  for (const m of fn.matchAll(/case combat::EV_([A-Z0-9_]+):\s*return (\d+);/g)) {
    forwarded.set(m[1], Number(m[2]));
  }
  cache = { names, forwarded };
  return cache;
}

/** combat_core's EventType names in enum order, upper case without EV_ ('MOVE_START', 'MOVE_UPGRADE', ...). */
export function coreEventNames(): string[] {
  return load().names;
}

/** Core event name -> the client's EV code, for the types the bridge forwards. */
export function forwardedEvents(): Map<string, number> {
  return load().forwarded;
}

/** Core event names the bridge drops (map_event_type returns -1). */
export function unforwardedEvents(): string[] {
  const f = load().forwarded;
  return load().names.filter((n) => !f.has(n));
}

/** The client's EV code for a core EventType number, undefined when the bridge drops it. */
export function clientEvOf(coreType: number): number | undefined {
  const name = load().names[coreType];
  return name === undefined ? undefined : load().forwarded.get(name);
}
