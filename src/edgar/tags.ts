import type { Metric } from "../types.ts";

/**
 * us-gaap tags for each metric, best first. The first tag with a value for the
 * period wins. Derived fallbacks (e.g. liabilities) live in parse.ts.
 */
export const TAGS: Partial<Record<Metric, string[]>> = {
  revenue: [
    "Revenues",
    "RevenueFromContractWithCustomerExcludingAssessedTax",
    "SalesRevenueNet",
    "RevenueFromContractWithCustomerIncludingAssessedTax",
    "SalesRevenueGoodsNet",
    "SalesRevenueServicesNet",
  ],
  gross_profit: ["GrossProfit"],
  net_income: ["NetIncomeLoss", "NetIncomeLossAvailableToCommonStockholdersBasic", "ProfitLoss"],
  eps_diluted: ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic"],
  dividends_per_share: ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"],
  dividends_paid: ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends", "PaymentsOfOrdinaryDividends"],
  total_equity: ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
  total_assets: ["Assets", "LiabilitiesAndStockholdersEquity"],
  total_liabilities: ["Liabilities"],
  current_assets: ["AssetsCurrent"],
  current_liabilities: ["LiabilitiesCurrent"],
  inventory: [
    "InventoryNet",
    "InventoryFinishedGoodsNetOfReserves",
    "InventoryNetOfAllowancesCustomerAdvancesAndProgressBillings",
    "RetailRelatedInventoryMerchandise",
  ],
  lt_debt: [
    "LongTermDebtNoncurrent",
    "LongTermDebtAndCapitalLeaseObligations",
    "LongTermNotesPayable",
    "SeniorLongTermNotes",
    "ConvertibleLongTermNotesPayable",
    "ConvertibleDebtNoncurrent",
    "LongTermLineOfCredit",
    "OtherLongTermDebtNoncurrent",
  ],
  cfo: [
    "NetCashProvidedByUsedInOperatingActivities",
    "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
  ],
  capex: [
    "PaymentsToAcquirePropertyPlantAndEquipment",
    "PaymentsToAcquireProductiveAssets",
    "PaymentsToAcquireOtherPropertyPlantAndEquipment",
    "PaymentsForCapitalImprovements",
  ],
  shares_diluted: [
    "WeightedAverageNumberOfDilutedSharesOutstanding",
    "WeightedAverageNumberOfShareOutstandingBasicAndDiluted",
    "WeightedAverageNumberOfSharesOutstandingBasic",
  ],
};

export const COST_OF_REVENUE = [
  "CostOfRevenue",
  "CostOfGoodsAndServicesSold",
  "CostOfGoodsSold",
  "CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization",
];
export const EQUITY_WITH_NCI = "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest";
export const CASH = [
  "CashAndCashEquivalentsAtCarryingValue",
  "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
  "Cash",
];
export const SHORT_TERM_INVESTMENTS = [
  "ShortTermInvestments",
  "MarketableSecuritiesCurrent",
  "AvailableForSaleSecuritiesDebtSecuritiesCurrent",
  "AvailableForSaleSecuritiesCurrent",
];
/** Includes the current portion, which has to come off. */
export const TOTAL_LONG_TERM_DEBT = ["LongTermDebt", "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities"];
export const CURRENT_LONG_TERM_DEBT = ["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent"];
export const SHORT_TERM_BORROWINGS = ["ShortTermBorrowings", "CommercialPaper", "OtherShortTermBorrowings", "NotesPayableCurrent"];
/** A material amount under any matching tag means the company has debt we failed to identify. */
export const DEBT_EVIDENCE = /^(?!.*(Securities|Receivable|Unrealized|Investments|IssuanceCost)).*(LongTermDebt|DebtInstrumentCarrying|NotesPayable|SeniorNotes|LineOfCredit$|LongTermLineOfCredit|ConvertibleDebt|ConvertibleNotes|SecuredDebt|UnsecuredDebt|DebtAndCapitalLease|RepaymentsOf\w*Debt|InterestPaid)/;
