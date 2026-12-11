/**
 * Player Market rules the UI reads (GDD §8.2). Pure: no DOM, no state.
 * The Market screen shows these numbers and never computes one itself (AGENTS.md principle 1).
 */

/** Share over the vendor value that the Sell form suggests, in basis points (1.15×). */
export const MARKET_SUGGEST_BPS = 11_500;

/** The listing price the Sell form starts with: a little above the vendor value, never under `minPrice` or 10. */
export function suggestedPrice(value: number, minPrice: number): number {
  return Math.max(minPrice, 10, Math.round((value * MARKET_SUGGEST_BPS) / 10_000));
}
