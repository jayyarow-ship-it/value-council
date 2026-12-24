/** How ideas are opened, closed and scored. No model is involved in any of it. */
export const scorecardConfig = {
  /** Every idea is compared with owning this fund instead. */
  benchmark: "SPY",
  /** Used when an idea names no downside line: get out this far below the entry price. */
  defaultStop: 0.25,
  horizons: [1, 3, 6, 12],
  /**
   * months: longest hold, or null for no limit.
   * gain: sell after this gain.
   * goodCase: sell at the analyst's good-case price.
   */
  exits: {
    graham: { months: 24, gain: 0.5, goodCase: false }, // close to the rule Graham published
    lynch: { months: 60, gain: null, goodCase: true },
    buffett: { months: null, gain: null, goodCase: false }, // a high price alone isn't a reason to sell
    chair: { months: 24, gain: null, goodCase: true },
    outside: { months: 12, gain: null, goodCase: false },
  },
  /** Fewer ideas than this say nothing about skill. */
  minIdeas: 20,
};
export type ScorecardConfig = typeof scorecardConfig;

export const weeklyConfig = {
  newStocks: 3,
  /** Hard limits in dollars, passed to the analysts and the chair. */
  analystSpend: 3,
  chairSpend: 1,
  /** Prices older than this can't put a stock on the refresh list. */
  maxPriceAgeDays: 60,
};
