/** Every screen threshold. Percentages are fractions unless the name says otherwise. */
export const screenConfig = {
  universe: { minMarketCap: 300e6, maxFundamentalsAgeDays: 550, maxPriceAgeDays: 10 },
  scoring: {
    /** A miss earns partial credit, falling to zero at this relative distance from the threshold. */
    partialCreditRange: 0.5,
    bonusPoints: 5,
  },
  funnel: { minScore: 85, maxCandidates: 30 },
  /** Warns when EPS and net margin are both this many times their best of the earlier years. */
  profitJump: { years: 3, minTimes: 1.5 },
  graham: {
    minRevenue: 2e9,
    minCurrentRatio: 2,
    earningsYears: 10,
    dividendYears: 10, // Graham wanted 20; SEC data starts around 2007-2009
    minEpsGrowthRatio: 1.33,
    growthLookbackYears: 10,
    maxPe: 15,
    maxPb: 1.5,
    maxPeTimesPb: 22.5,
  },
  netnet: { maxPriceToNcav: 2 / 3 },
  lynch: {
    growthYears: 5,
    growthAverageYears: 3, // years averaged at each end of the growth period
    maxPeg: 1,
    minDividendAdjusted: 1.5,
    maxDebtToEquity: 0.5,
    maxInstitutionalOwnership: 0.5,
    shareCountYears: 3,
    category: {
      fastGrowth: 0.2,
      stalwartGrowth: 0.08,
      assetPlayPb: 1,
      cyclicalDrop: 0.25,
      cyclicalDrops: 2,
      turnaroundYears: 3,
    },
  },
  buffett: {
    years: 10,
    minRoe: 0.15,
    minRoeYears: 8,
    maxDebtToEquity: 0.5,
    maxDebtToNetIncome: 4,
    minGrossMargin: 0.4,
    maxGrossMarginStdDev: 0.05,
    minGrossMarginYears: 5,
    maxPriceToIntrinsic: 0.8,
    dcfYears: 10,
    maxGrowth: 0.1,
    minGrowth: -0.1,
    discountRate: 0.1,
    terminalGrowth: 0.025,
  },
};
export type ScreenConfig = typeof screenConfig;
