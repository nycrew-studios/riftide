import type { MetaCatalog, MetaSnapshot } from './types';

type OnlineGoals = Pick<MetaSnapshot, 'contracts' | 'tasks' | 'rerollUsedToday'>;

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** SPEC-0021 AC-28. Read the server draw and payment state from save.contracts (netcode/src/contracts.cpp). */
export function readOnlineGoals(raw: unknown, catalog: MetaCatalog): OnlineGoals {
  const goals: OnlineGoals = { contracts: [], tasks: {}, rerollUsedToday: false };
  if (!record(raw)) return goals;
  goals.rerollUsedToday = count(raw.day) && raw.rerolled === raw.day;

  for (const cadence of ['daily', 'weekly'] as const) {
    const rows = raw[cadence];
    if (!Array.isArray(rows)) continue;
    const pool = cadence === 'daily' ? catalog.dailyContracts : catalog.weeklyContracts;
    rows.forEach((row, slot) => {
      if (!record(row) || !count(row.i) || !count(row.n) || typeof row.paid !== 'boolean') return;
      const def = pool[row.i];
      if (!def) return;
      // Rerolls address the original daily slot, even if a different row was unreadable.
      goals.contracts.push({
        def, slot, accepted: true, progress: Math.min(row.n, def.n),
        completed: row.paid || row.n >= def.n, claimed: row.paid,
      });
    });
  }

  if (!record(raw.tasks)) return goals;
  for (const [vendor, chain] of Object.entries(catalog.vendorTasks)) {
    const row = raw.tasks[vendor];
    if (!record(row) || !count(row.step) || row.step > chain.length || !count(row.n)) continue;
    const { step, n } = row;
    // A full Vault can leave the current step complete but unpaid. Only payment advances the step.
    goals.tasks[vendor] = chain.map((def, index) => {
      const progress = index < step ? def.n : index === step ? Math.min(n, def.n) : 0;
      return {
        def, progress, unlocked: index <= step, accepted: index <= step,
        completed: progress >= def.n, claimed: index < step,
      };
    });
  }
  return goals;
}
