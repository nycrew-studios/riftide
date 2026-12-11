// Reading the client feel trace (src/trace/feelTrace.ts) from Playwright: fetch it, filter it, write it out.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, TestInfo } from '@playwright/test';
import type { TraceEntry, TraceKind } from '../../src/trace/feelTrace';

export type { TraceEntry, TraceKind };

export const TRACE_OUT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'test-results', 'feel');

export async function waitForRiftide(page: Page): Promise<void> {
  await page.waitForFunction(() => Boolean(window.__riftide?.ready), undefined, { timeout: 30_000 });
  const hasTrace = await page.evaluate(() => Boolean(window.__riftideTrace));
  if (!hasTrace) throw new Error('window.__riftideTrace missing: open the page with ?trace=1');
}

export async function readTrace(page: Page): Promise<TraceEntry[]> {
  return page.evaluate(() => window.__riftideTrace!.entries());
}

/** Entries caused by the EV key `type` ('DOWN', 'REVIVED', ...), optionally on one kind. */
export function causedBy(entries: TraceEntry[], type: string, kind?: TraceKind): TraceEntry[] {
  return entries.filter((e) => e.cause?.type === type && (!kind || e.kind === kind));
}

export function ofKind(entries: TraceEntry[], kind: TraceKind, id?: string): TraceEntry[] {
  return entries.filter((e) => e.kind === kind && (id === undefined || e.id === id));
}

/** One line per entry: 'tick kind id [actor] <- CAUSE@tick'. */
export function describeTrace(entries: TraceEntry[]): string[] {
  return entries.map(
    (e) =>
      `${e.tick} ${e.kind} ${e.id}${e.actor !== undefined ? ` [${e.actor}]` : ''}` +
      (e.cause ? ` <- ${e.cause.type}@${e.cause.tick} ${e.cause.actor}>${e.cause.other}` : '')
  );
}

/** Writes the trace as JSON and text under test-results/feel/ and attaches it to the test. */
export async function saveTrace(info: TestInfo, name: string, entries: TraceEntry[]): Promise<void> {
  fs.mkdirSync(TRACE_OUT_DIR, { recursive: true });
  const json = path.join(TRACE_OUT_DIR, `${name}.json`);
  const txt = path.join(TRACE_OUT_DIR, `${name}.txt`);
  fs.writeFileSync(json, JSON.stringify(entries, null, 1));
  fs.writeFileSync(txt, describeTrace(entries).join('\n') + '\n');
  await info.attach(`${name}.json`, { path: json, contentType: 'application/json' });
}
